/**
 * Symmetrically round a numeric value to 2 decimal places (paise precision),
 * matching backend calculation precision so line totals stay consistent.
 */
export const round2 = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return 0;
  return (
    (Math.sign(num) * Math.round((Math.abs(num) + Number.EPSILON) * 100)) / 100
  );
};

/**
 * Standard accounting round-off to the nearest rupee (.01-.49 down, .50-.99 up).
 * First normalizes to 2 decimals so binary float noise never bumps the net amount by 1 rupee.
 */
export const roundNetAmount = (value) => {
  const num = round2(value);
  if (num === 0) return 0;
  return Math.sign(num) * Math.round(Math.abs(num));
};

/** Use the label default only when the item has no discount value yet. */
export const resolveItemFlatDiscount = (enteredDiscount, defaultDiscount = 0) => {
  if (enteredDiscount === undefined || enteredDiscount === null) {
    const fallback = Number(defaultDiscount);
    return Number.isFinite(fallback) ? fallback : 0;
  }
  const amount = Number(enteredDiscount);
  return Number.isFinite(amount) ? amount : 0;
};

/**
 * Compute per-line billing amounts to 2 decimal places, keeping discounts,
 * taxable value, GST, and line total aligned with backend challan/bill services.
 */
export const calculateLineItemAmounts = ({
  pcs = 1,
  rate = 0,
  disPercent = 0,
  spDis = 0,
  dis3 = 0,
  itemDiscount = 0,
  itemDis2 = 0,
  gstPercent = 0,
  itemType = 1,
} = {}) => {
  const grossRaw = pcs * rate;
  const discountSign = grossRaw < 0 ? -1 : 1;
  const afterDiscount = grossRaw - (grossRaw * disPercent) / 100;
  const afterSpecialDiscount = afterDiscount - (afterDiscount * spDis) / 100;
  const signedFlatDiscount = discountSign * dis3;
  const afterFlatDiscount = afterSpecialDiscount - signedFlatDiscount;
  const afterItemDiscount =
    afterFlatDiscount - (afterFlatDiscount * itemDiscount) / 100;
  const taxableRaw = afterItemDiscount - (afterItemDiscount * itemDis2) / 100;

  const grossAmount = round2(grossRaw);
  const discountAmount = round2(grossRaw - afterDiscount);
  const totalDiscount = round2(grossRaw - taxableRaw);
  const taxableAmount = round2(taxableRaw);
  const gstAmount = round2(
    itemType === 1 ? (taxableAmount * gstPercent) / 100 : 0,
  );
  const amount = round2(taxableAmount + gstAmount);

  return {
    grossAmount,
    discountAmount,
    totalDiscount,
    taxableAmount,
    gstAmount,
    amount,
  };
};

/**
 * Validate signed adjustment rows (allowing minus qty or minus rate individually,
 * while preventing double negatives and negative net totals).
 */
export const validateAdjustmentLines = (items = [], detailsMap = {}, netAmount = 0) => {
  for (const rowId of items) {
    const details = detailsMap[rowId] || {};
    const pcs = Number(details.pcs);
    const rate = Number(details.rate);
    if (Number.isFinite(pcs) && pcs === 0) {
      return "PCS cannot be zero";
    }
    if (Number.isFinite(pcs) && Number.isFinite(rate) && pcs < 0 && rate < 0) {
      return "Qty and Rate cannot both be negative on the same row";
    }
  }
  if (Number(netAmount) < 0) {
    return "Net Amount cannot be negative";
  }
  return "";
};
