/**
 * Symmetrically round a numeric value to 2 decimal places (paise precision).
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
 * First rounds to 2 decimals so IEEE-754 float noise (e.g. 100.49999999999999)
 * does not cause an unexpected 1-rupee discrepancy.
 */
export const roundNetAmount = (value) => {
  const num = round2(value);
  if (num === 0) return 0;
  return Math.sign(num) * Math.round(Math.abs(num));
};
