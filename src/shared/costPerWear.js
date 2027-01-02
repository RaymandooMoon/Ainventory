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

/**
 * Computes the rounded mean of (price / wear_count) across garments with
 * finite numeric price > 0 and wear_count > 0. Ignores booleans and invalid entries.
 *
 * @param {readonly ({ price?: unknown, wear_count?: unknown } | null | undefined)[] | null | undefined} garments
 * @returns {{ average: number, count: number }}
 */
export function averageCostPerWear(garments) {
  if (!Array.isArray(garments) || garments.length === 0) {
    return { average: 0, count: 0 };
  }
  let sum = 0;
  let count = 0;
  for (const garment of garments) {
    if (!garment || typeof garment !== 'object') continue;
    const price = garment.price;
    const wearCount = garment.wear_count;
    if (typeof price === 'boolean' || typeof wearCount === 'boolean') continue;
    const numericPrice = Number(price);
    const numericWears = Number(wearCount);
    if (!Number.isFinite(numericPrice) || !Number.isFinite(numericWears)) continue;
    if (numericPrice <= 0 || numericWears <= 0) continue;
    sum += numericPrice / numericWears;
    count += 1;
  }
  return {
    average: count > 0 ? Math.round(sum / count) : 0,
    count,
  };
}
