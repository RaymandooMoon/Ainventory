export type InventoryGradeKey = 'normal' | 'magic' | 'rare' | 'set' | 'unique' | 'crafted';
export type BrandHeritageTier = 'S' | 'A' | 'B';
export type PricePercentileBand = 'p95' | 'p75' | 'p50' | 'base';

export interface InventoryGradeVisualTokens {
  readonly key: InventoryGradeKey;
  readonly labelKo: string;
  readonly labelEn: string;
  readonly badgeKo: string;
  readonly badgeEn: string;
  readonly nameColorDark: string;
  readonly nameColorLight: string;
  readonly borderDark: string;
  readonly borderLight: string;
  readonly cssClass: string;
}

export interface CategoryPriceBenchmark {
  readonly p50: number;
  readonly p75: number;
  readonly p95: number;
}

export interface ComputedGarmentInventoryGrade {
  readonly tier: InventoryGradeKey;
  readonly potentialTier: 'normal' | 'rare' | 'unique';
  readonly isUnidentified: boolean;
  readonly isSampleItem: boolean;
  readonly isAuthenticated: boolean;
  readonly isAuthenticityEdited: boolean;
  readonly authenticityEditedAt: string | null;
  readonly isPossessionVerified: boolean;
  readonly brandTier: BrandHeritageTier;
  readonly benchmarkCategory: string;
  readonly pricePercentileBand: PricePercentileBand;
  readonly setGroupKey: string | null;
  readonly setOwnedCount: number;
  readonly hasMastery: boolean;
  readonly tokens: InventoryGradeVisualTokens;
}

export const INVENTORY_GRADE_ORDER: readonly InventoryGradeKey[];
export const INVENTORY_GRADE_TOKENS: Readonly<Record<InventoryGradeKey, InventoryGradeVisualTokens>>;
export const DEFAULT_CATEGORY_PRICE_BENCHMARKS: Readonly<Record<string, CategoryPriceBenchmark>>;

export function normalizeBrandKey(rawBrand: string | null | undefined): string;
export function resolveBrandHeritageTier(brand: string | null | undefined): BrandHeritageTier;
export function resolveBenchmarkCategoryKey(garment: Record<string, unknown> | null | undefined): string;
export function resolveCategoryPricePercentileBand(
  categoryKey: string,
  price: number,
  benchmarks?: Record<string, CategoryPriceBenchmark>
): PricePercentileBand;
export function computeGarmentInventoryGrade(
  garment: Record<string, unknown> | null | undefined,
  allClosetGarments?: ReadonlyArray<Record<string, unknown>>,
  options?: {
    benchmarks?: Record<string, CategoryPriceBenchmark>;
    activePerks?: { runewordForging?: boolean; setResonance?: boolean };
    nowMs?: number;
  }
): ComputedGarmentInventoryGrade;

export function isSampleOrStarterGarment(garment: unknown): boolean;
