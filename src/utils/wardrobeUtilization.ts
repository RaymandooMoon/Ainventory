export interface GarmentWearLike {
  id?: number | string | null;
  wear_count?: number | string | null;
}

export interface WardrobeUtilizationMetrics {
  totalCount: number;
  wornCount: number;
  unwornCount: number;
  utilizationPct: number;
}

/**
 * Same wear rule used by StatsView: a garment counts as worn when numeric wear_count > 0.
 */
export function isGarmentWorn(garment: GarmentWearLike | null | undefined): boolean {
  if (!garment || typeof garment !== 'object') return false;
  return (Number(garment.wear_count) || 0) > 0;
}

/**
 * Shared wardrobe utilization calculation used by StatsView, FirstGuideBar, and standaloneFallback.
 */
export function computeWardrobeUtilization(
  garments: readonly (GarmentWearLike | null | undefined)[] | null | undefined
): WardrobeUtilizationMetrics {
  const list = Array.isArray(garments)
    ? garments.filter((g): g is GarmentWearLike => Boolean(g && typeof g === 'object'))
    : [];
  const totalCount = list.length;
  const wornCount = list.filter(isGarmentWorn).length;
  const unwornCount = Math.max(0, totalCount - wornCount);
  const utilizationPct = totalCount > 0 ? Math.round((wornCount / totalCount) * 100) : 0;
  return {
    totalCount,
    wornCount,
    unwornCount,
    utilizationPct,
  };
}

export function sumGarmentWearCounts(
  garments: readonly (GarmentWearLike | null | undefined)[] | null | undefined
): number {
  if (!Array.isArray(garments)) return 0;
  let total = 0;
  for (const garment of garments) {
    if (!garment || typeof garment !== 'object') continue;
    const count = Number(garment.wear_count) || 0;
    if (count > 0) total += count;
  }
  return total;
}
