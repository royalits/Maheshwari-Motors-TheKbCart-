import { getResponseData } from "../services/apiUtils";
import { removeSignaturePaper } from "./signatureImage";

const signatureDataUrlCache = new Map();
const signaturePendingRequests = new Map();

export const isBookContact = (contact = {}) =>
  Boolean(
    contact &&
      (String(contact.type || "").toLowerCase() === "book" ||
        ["CASHBOOK", "BANKBOOK"].includes(
          String(contact.name || "").trim().toUpperCase(),
        )),
  );

const normalizeStateName = (val) =>
  String(val || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

const extractTwoDigitCode = (stateCode, gstin) => {
  const raw = String(stateCode || "").trim();
  if (/^\d{2}$/.test(raw)) return raw;
  const g = String(gstin || "").trim();
  return /^\d{2}/.test(g) ? g.slice(0, 2) : "";
};

export const resolveGstTaxSplit = ({
  isGstBill = true,
  taxTotal = 0,
  contact = null,
  partyState = "",
  partyStateCode = "",
  partyGstin = "",
  firmState = "",
  firmStateCode = "",
  firmGstin = "",
} = {}) => {
  if (!isGstBill) {
    return {
      isInterState: false,
      sgstAmount: 0,
      cgstAmount: 0,
      igstAmount: taxTotal,
    };
  }

  if (isBookContact(contact)) {
    return {
      isInterState: false,
      sgstAmount: taxTotal / 2,
      cgstAmount: taxTotal / 2,
      igstAmount: 0,
    };
  }

  const pCode = extractTwoDigitCode(partyStateCode, partyGstin);
  const fCode = extractTwoDigitCode(firmStateCode, firmGstin) || "24";
  const pState = normalizeStateName(partyState);
  const fState = normalizeStateName(firmState) || (fCode === "24" ? "gujarat" : "");

  let isInterState = false;
  if (pCode && fCode) {
    isInterState = pCode !== fCode;
  } else if (pState && fState) {
    isInterState = pState !== fState;
  }

  return isInterState
    ? {
        isInterState: true,
        sgstAmount: 0,
        cgstAmount: 0,
        igstAmount: taxTotal,
      }
    : {
        isInterState: false,
        sgstAmount: taxTotal / 2,
        cgstAmount: taxTotal / 2,
        igstAmount: 0,
      };
};

export const resolveBillItemRemark = (remark, itemName) =>
  String(remark ?? "").trim() || String(itemName ?? "").trim() || "Item";

export const hasCompletePrintableBill = (billRaw = {}) => {
  if (!billRaw || typeof billRaw !== "object") return false;
  const challans = Array.isArray(billRaw.challan_ids)
    ? billRaw.challan_ids.filter(Boolean)
    : [];
  if (challans.length === 0) return false;
  if (!billRaw.contact_id || typeof billRaw.contact_id !== "object") {
    return false;
  }
  return challans.every(
    (challan) =>
      typeof challan === "object" &&
      Array.isArray(challan.items) &&
      challan.items.every(
        (line) =>
          !line?.item_id ||
          (typeof line.item_id === "object" &&
            ("item_name" in line.item_id || "name" in line.item_id) &&
            "hsn_id" in line.item_id),
      ),
  );
};

// Keep the complete invoice number inside its printed detail box.
export const drawFittedInvoiceNumber = (doc, value, x, y, maxWidth) => {
  const text = String(value ?? "");
  const originalFontSize = doc.getFontSize();
  const textWidth = doc.getTextWidth(text);

  try {
    if (textWidth > maxWidth && maxWidth > 0) {
      doc.setFontSize(originalFontSize * (maxWidth - 0.5) / textWidth);
    }
    doc.text(text, x, y);
  } finally {
    doc.setFontSize(originalFontSize);
  }
};

export const loadImageDataUrl = async (apiClient, src, firmType) => {
  const imageSrc = String(src || "").trim();
  if (!imageSrc) return "";
  if (imageSrc.startsWith("data:image")) {
    return removeSignaturePaper(imageSrc);
  }

  const cacheKey = `${firmType || "default"}:${imageSrc}`;
  if (signatureDataUrlCache.has(cacheKey)) {
    return signatureDataUrlCache.get(cacheKey);
  }
  if (signaturePendingRequests.has(cacheKey)) {
    return signaturePendingRequests.get(cacheKey);
  }

  const readBlobAsDataUrl = (blob) =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ""));
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });

  const requestPromise = (async () => {
    try {
      const params = {};
      if (firmType) params.firmType = firmType;
      const response = await apiClient.get("/auth/signature", {
        params,
        responseType: "blob",
      });
      const dataUrl = await removeSignaturePaper(
        await readBlobAsDataUrl(response.data),
      );
      if (dataUrl) {
        signatureDataUrlCache.set(cacheKey, dataUrl);
        return dataUrl;
      }
    } catch {
      // Fall back to media proxy or direct image loading.
    }

    const sigMatch = imageSrc.match(/\/users\/signatures\/([^/?#]+)/i);
    if (sigMatch?.[1]) {
      try {
        const response = await apiClient.get(`/media/signatures/${sigMatch[1]}`, {
          responseType: "blob",
        });
        const dataUrl = await removeSignaturePaper(
          await readBlobAsDataUrl(response.data),
        );
        if (dataUrl) {
          signatureDataUrlCache.set(cacheKey, dataUrl);
          return dataUrl;
        }
      } catch {
        // Fall back to direct image loading.
      }
    }

    const fallbackUrl = await new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          canvas.getContext("2d").drawImage(image, 0, 0);
          resolve(canvas.toDataURL("image/png"));
        } catch {
          resolve("");
        }
      };
      image.onerror = () => resolve("");
      image.src = imageSrc;
    });

    if (fallbackUrl) {
      const preparedUrl = await removeSignaturePaper(fallbackUrl);
      signatureDataUrlCache.set(cacheKey, preparedUrl);
      return preparedUrl;
    }
    return fallbackUrl;
  })();

  signaturePendingRequests.set(cacheKey, requestPromise);
  try {
    return await requestPromise;
  } finally {
    signaturePendingRequests.delete(cacheKey);
  }
};

export const preloadSignatureDataUrl = (apiClient, src, firmType) => {
  const imageSrc = String(src || "").trim();
  if (!imageSrc || !apiClient) return;
  loadImageDataUrl(apiClient, imageSrc, firmType).catch(() => {});
};

export const resolveLdBalanceAmount = async ({
  apiClient,
  contactId,
  currentAmount,
  skipLookup = false,
  addCurrentIfUnsaved = false,
  summaryResponse = undefined,
}) => {
  const amount = Number(currentAmount) || 0;
  if (skipLookup || !contactId) {
    return Math.max(0, Math.round(amount));
  }

  try {
    const response =
      summaryResponse !== undefined
        ? summaryResponse
        : await apiClient.get(`/outstanding/${contactId}/summary`, {
            skipCache: true,
          });
    const summary = getResponseData(response) || {};
    const parsedDue = Number(summary.total_due);
    if (Number.isFinite(parsedDue)) {
      const existingDue = Math.max(0, parsedDue);
      const totalDue = addCurrentIfUnsaved ? existingDue + amount : existingDue;
      return Math.max(0, Math.round(totalDue));
    }
    return Math.max(0, Math.round(amount));
  } catch (error) {
    console.error("Failed to resolve LD balance:", error);
    return Math.max(0, Math.round(amount));
  }
};

export const openPendingPrintWindow = () => {
  try {
    const win = window.open("", "_blank");
    if (win && win.document) {
      win.document.title = "Preparing Print...";
      win.document.body.innerHTML =
        '<div style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;color:#374151;">Preparing print preview...</div>';
    }
    return win;
  } catch {
    return null;
  }
};

export const showPdfPrintPreview = (
  doc,
  { previewWindow = null, onPopupBlocked, autoPrint = true } = {},
) => {
  if (autoPrint) {
    doc.autoPrint();
  }
  const previewUrl = doc.output("bloburl");

  if (previewWindow && !previewWindow.closed) {
    previewWindow.location.replace(previewUrl);
    previewWindow.focus?.();
    return previewWindow;
  }

  const opened = window.open(previewUrl, "_blank");
  if (!opened) {
    onPopupBlocked?.();
  }
  return opened;
};
