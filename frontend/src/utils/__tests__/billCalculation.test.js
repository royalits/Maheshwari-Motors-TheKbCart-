import { describe, expect, it } from "vitest";
import {
  round2,
  roundNetAmount,
  calculateLineItemAmounts,
} from "../billCalculation";

describe("billCalculation", () => {
  it("rounds net amount using standard accounting nearest-rupee rules instead of ceiling", () => {
    expect(roundNetAmount(100.01)).toBe(100);
    expect(roundNetAmount(100.1)).toBe(100);
    expect(roundNetAmount(100.49)).toBe(100);
    expect(roundNetAmount(100.5)).toBe(101);
    expect(roundNetAmount(100.99)).toBe(101);
    expect(roundNetAmount(100.49999999999999)).toBe(101);
    expect(roundNetAmount(0)).toBe(0);
    expect(roundNetAmount(-100.4)).toBe(-100);
    expect(roundNetAmount(-100.6)).toBe(-101);
  });

  it("preserves 2-decimal paise precision per line item so multi-item totals do not drift by 1 rupee", () => {
    // 3 identical items with taxable 100.40 and no GST:
    // Old integer rounding per row produced 100 + 100 + 100 = 300.
    // Exact sum is 301.20 -> rounds to 301.
    const item = calculateLineItemAmounts({
      pcs: 1,
      rate: 100.4,
      gstPercent: 0,
      itemType: 0,
    });
    expect(item.taxableAmount).toBe(100.4);
    expect(item.amount).toBe(100.4);
    expect(roundNetAmount(item.amount * 3)).toBe(301);
  });

  it("matches backend 2-decimal GST calculation", () => {
    const line = calculateLineItemAmounts({
      pcs: 1,
      rate: 100,
      disPercent: 5.5,
      gstPercent: 18,
      itemType: 1,
    });
    expect(line.taxableAmount).toBe(94.5);
    expect(line.gstAmount).toBe(round2((94.5 * 18) / 100));
    expect(line.gstAmount).toBe(17.01);
    expect(line.amount).toBe(111.51);
    expect(roundNetAmount(line.amount)).toBe(112);
  });
});
