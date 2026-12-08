import { describe, expect, it, vi } from "vitest";
import {
  hasCompletePrintableBill,
  isBookContact,
  loadImageDataUrl,
  resolveLdBalanceAmount,
} from "../invoicePrint";

describe("invoicePrint helpers", () => {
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
