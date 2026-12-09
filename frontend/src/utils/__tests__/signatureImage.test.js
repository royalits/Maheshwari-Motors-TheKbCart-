import { describe, expect, it, vi } from "vitest";
import { blueInkOpacity, removeSignaturePaper } from "../signatureImage";

describe("signature background extraction", () => {
  it("removes grey paper and shadows while retaining blue pen strokes", () => {
    expect(blueInkOpacity(148, 149, 144)).toBe(0);
    expect(blueInkOpacity(111, 111, 109)).toBe(0);
    expect(blueInkOpacity(30, 35, 78)).toBe(255);
    expect(blueInkOpacity(90, 92, 105)).toBeGreaterThan(0);
    expect(blueInkOpacity(90, 92, 105)).toBeLessThan(255);
  });

  it("produces transparent PNG pixels for a photographed blue signature", async () => {
    const pixels = new Uint8ClampedArray(40 * 4);
    for (let index = 0; index < 40; index += 1) {
      pixels.set(index < 10 ? [148, 149, 144, 255] : [30, 35, 78, 255], index * 4);
    }
    const context = {
      drawImage: vi.fn(),
      getImageData: () => ({ data: pixels }),
      putImageData: vi.fn(),
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toDataURL: () => "data:image/png;base64,CLEAN",
    };
    const originalImage = globalThis.Image;
    const createElement = vi.spyOn(document, "createElement").mockReturnValue(canvas);
    globalThis.Image = class {
      naturalWidth = 40;
      naturalHeight = 1;
      set src(_) {
        this.onload?.();
      }
    };

    try {
      expect(await removeSignaturePaper("data:image/jpeg;base64,PHOTO")).toBe(
        "data:image/png;base64,CLEAN",
      );
      expect(pixels[3]).toBe(0);
      expect(pixels[10 * 4 + 3]).toBe(255);
      expect(context.putImageData).toHaveBeenCalledTimes(1);
    } finally {
      createElement.mockRestore();
      globalThis.Image = originalImage;
    }
  });
});
