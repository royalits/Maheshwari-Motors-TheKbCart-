// Extract blue pen ink from a photographed signature without changing its strokes.
export const blueInkOpacity = (red, green, blue) =>
  Math.max(0, Math.min(255, Math.round((blue - Math.max(red, green) - 5) * 14)));

export const removeSignaturePaper = (dataUrl) => {
  if (!/^data:image\/jpe?g[;,]/i.test(dataUrl || "") ||
    typeof Image === "undefined" ||
    typeof document === "undefined") {
    return Promise.resolve(dataUrl);
  }

  return new Promise((resolve) => {
    const image = new Image();
    image.onerror = () => resolve(dataUrl);
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        let inkPixels = 0;

        for (let index = 0; index < pixels.data.length; index += 4) {
          const opacity = blueInkOpacity(
            pixels.data[index],
            pixels.data[index + 1],
            pixels.data[index + 2],
          );
          if (opacity > 80) inkPixels += 1;
          pixels.data[index] = 22;
          pixels.data[index + 1] = 27;
          pixels.data[index + 2] = 78;
          pixels.data[index + 3] = Math.round(
            (pixels.data[index + 3] * opacity) / 255,
          );
        }

        // Leave black-ink and other signatures untouched if blue ink is absent.
        if (inkPixels < Math.max(20, canvas.width * canvas.height * 0.0002)) {
          resolve(dataUrl);
          return;
        }
        context.putImageData(pixels, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch (error) {
        console.error("Failed to prepare signature image:", error);
        resolve(dataUrl);
      }
    };
    image.src = dataUrl;
  });
};
