import { describe, expect, it, vi } from "vitest";
import { jsPDF } from "jspdf";
import {
  drawFittedInvoiceNumber,
  hasCompletePrintableBill,
  isBookContact,
  loadImageDataUrl,
  openPendingPrintWindow,
  resolveBillItemRemark,
  resolveLdBalanceAmount,
  showPdfPrintPreview,
} from "../invoicePrint";

describe("invoicePrint helpers", () => {
  it("prints an edited remark and falls back to the item name for older bills", () => {
    expect(resolveBillItemRemark("  Custom line description  ", "Master item")).toBe(
      "Custom line description",
    );
    expect(resolveBillItemRemark("", "Master item")).toBe("Master item");
    expect(resolveBillItemRemark(null, "Master item")).toBe("Master item");
    expect(resolveBillItemRemark("   ", "  Master item  ")).toBe("Master item");
  });

  it("prints the full invoice number with leading zeros inside both PDF detail widths", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    doc.setFont("times", "bold");
    doc.setFontSize(9.5);
    const printText = vi.spyOn(doc, "text").mockImplementation(() => doc);

    for (const [value, width] of [
      ["Invoice No.: O000857/2026-27-IMPORT", 41],
      ["Invoice No : O000857/2026-27-IMPORT (26-27)", 104],
    ]) {
      let drawnWidth = 0;
      printText.mockImplementation((text) => {
        drawnWidth = doc.getTextWidth(text);
        return doc;
      });
      drawFittedInvoiceNumber(doc, value, 10, 20, width);
      expect(printText).toHaveBeenLastCalledWith(value, 10, 20);
      expect(drawnWidth).toBeLessThanOrEqual(width);
      expect(doc.getFontSize()).toBe(9.5);
    }
  });

  it("identifies book/cashbook contacts cleanly", () => {
    expect(isBookContact({ type: "book", name: "CASHBOOK" })).toBe(true);
    expect(isBookContact({ name: "cashbook" })).toBe(true);
    expect(isBookContact({ name: "BANKBOOK" })).toBe(true);
    expect(isBookContact({ type: "party", name: "KALPATRU AUTO SALES" })).toBe(false);
  });

  it("detects when bill.raw from BillList already contains populated items and HSN refs", () => {
    expect(
      hasCompletePrintableBill({
        contact_id: { _id: "c1", name: "Party" },
        challan_ids: [
          {
            _id: "ch1",
            items: [{ item_id: { _id: "i1", item_name: "Item 1", hsn_id: null } }],
          },
        ],
      }),
    ).toBe(true);

    expect(
      hasCompletePrintableBill({
        contact_id: { _id: "c1", name: "Party" },
        challan_ids: [
          {
            _id: "ch1",
            items: [{ item_id: { _id: "i1", item_name: "Item 1" } }],
          },
        ],
      }),
    ).toBe(false);

    expect(
      hasCompletePrintableBill({
        contact_id: "c1",
        challan_ids: [{ items: [] }],
      }),
    ).toBe(false);
  });

  it("caches and deduplicates signature fetches across repeated print clicks", async () => {
    const apiClient = {
      get: vi.fn().mockRejectedValue(new Error("no signature endpoint in test")),
    };
    const url = "data:image/png;base64,AAA";
    expect(await loadImageDataUrl(apiClient, url, "GST")).toBe(url);
    expect(apiClient.get).not.toHaveBeenCalled();

    const originalFileReader = globalThis.FileReader;
    globalThis.FileReader = class {
      readAsDataURL() {
        this.result = "data:image/png;base64,CACHED";
        this.onloadend?.();
      }
    };
    const mockClient = {
      get: vi.fn().mockResolvedValue({ data: new Blob(["png"]) }),
    };

    try {
      const [first, second] = await Promise.all([
        loadImageDataUrl(mockClient, "https://example.com/sig-a.png", "GST"),
        loadImageDataUrl(mockClient, "https://example.com/sig-a.png", "GST"),
      ]);
      const third = await loadImageDataUrl(
        mockClient,
        "https://example.com/sig-a.png",
        "GST",
      );
      expect(first).toBe("data:image/png;base64,CACHED");
      expect(second).toBe("data:image/png;base64,CACHED");
      expect(third).toBe("data:image/png;base64,CACHED");
      expect(mockClient.get).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.FileReader = originalFileReader;
    }
  });

  it("loads and caches the media proxy signature when the private endpoint fails", async () => {
    const originalFileReader = globalThis.FileReader;
    const originalImage = globalThis.Image;
    globalThis.Image = class {
      set src(_) {
        this.onerror?.();
      }
    };
    globalThis.FileReader = class {
      readAsDataURL() {
        this.result = "data:image/jpeg;base64,PROXY";
        this.onloadend?.();
      }
    };
    const apiClient = {
      get: vi.fn(async (path) => {
        if (path === "/auth/signature") throw new Error("S3 access denied");
        return { data: new Blob(["jpeg"], { type: "image/jpeg" }) };
      }),
    };

    try {
      const src = "https://example.com/users/signatures/proxy-test.jpeg";
      expect(await loadImageDataUrl(apiClient, src, "GST")).toBe(
        "data:image/jpeg;base64,PROXY",
      );
      expect(await loadImageDataUrl(apiClient, src, "GST")).toBe(
        "data:image/jpeg;base64,PROXY",
      );
      expect(apiClient.get.mock.calls.map(([path]) => path)).toEqual([
        "/auth/signature",
        "/media/signatures/proxy-test.jpeg",
      ]);
    } finally {
      globalThis.FileReader = originalFileReader;
      globalThis.Image = originalImage;
    }
  });

  it("reuses a tab opened during the print click", () => {
    const popup = {
      closed: false,
      document: { title: "", body: { innerHTML: "" } },
      location: { replace: vi.fn() },
      focus: vi.fn(),
    };
    const open = vi.spyOn(window, "open").mockReturnValue(popup);
    const doc = { autoPrint: vi.fn(), output: vi.fn(() => "blob:invoice") };

    try {
      const pending = openPendingPrintWindow();
      expect(showPdfPrintPreview(doc, { previewWindow: pending })).toBe(popup);
      expect(open).toHaveBeenCalledTimes(1);
      expect(popup.location.replace).toHaveBeenCalledWith("blob:invoice");
    } finally {
      open.mockRestore();
    }
  });

  it("reports a blocked popup so the caller can download the PDF", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const onPopupBlocked = vi.fn();
    const doc = { autoPrint: vi.fn(), output: vi.fn(() => "blob:invoice") };

    try {
      expect(showPdfPrintPreview(doc, { onPopupBlocked })).toBeNull();
      expect(onPopupBlocked).toHaveBeenCalledOnce();
    } finally {
      open.mockRestore();
    }
  });

  it("skips outstanding summary HTTP lookup when skipLookup is true", async () => {
    const apiClient = { get: vi.fn() };
    const result = await resolveLdBalanceAmount({
      apiClient,
      contactId: "c1",
      currentAmount: 500,
      skipLookup: true,
    });
    expect(result).toBe(500);
    expect(apiClient.get).not.toHaveBeenCalled();
  });
});
