/**
 * Pure cost-per-wear helper shared across server (Node ESM) and client (Vite/React).
 * Returns a rounded integer when both price > 0 and wearCount > 0, else null.
 *
 * @param {number | string | null | undefined} price
 * @param {number | string | null | undefined} wearCount
 * @returns {number | null}
 */
export function costPerWear(price, wearCount) {
  if (typeof price === 'boolean' || typeof wearCount === 'boolean') {
    return null;
  }
  const numericPrice = Number(price);
  const numericWears = Number(wearCount);
  if (!Number.isFinite(numericPrice) || !Number.isFinite(numericWears)) {
    return null;
  }
  if (numericPrice <= 0 || numericWears <= 0) {
    return null;
  }
  return Math.round(numericPrice / numericWears);
}
