import {
  normalizeWardrobeCategoryKey,
  type WardrobeCategoryKey,
} from '../contracts/carbonDesignContract.ts';

export type SeasonKey = 'spring' | 'summer' | 'autumn' | 'winter';

export interface CompositionGarmentLike {
  category?: string | null;
  seasons?: readonly (string | null | undefined)[] | null;
}

export interface CategoryCompositionResult {
  counts: Record<WardrobeCategoryKey, number>;
  shares: Record<WardrobeCategoryKey, number>;
  total: number;
}

export interface SeasonCompositionResult {
  counts: Record<SeasonKey, number>;
  shares: Record<SeasonKey, number>;
  mentions: number;
  unknown: number;
  total: number;
}

const ALL_SEASON_RE = /사계절|4\s*계절|\ball[\s-]*seasons?\b/i;

export const SEASON_DEFS: ReadonlyArray<{
  key: SeasonKey;
  ko: string;
  en: string;
  matchRe: RegExp;
  guidePct: number;
}> = [
  { key: 'spring', ko: '봄', en: 'Spring', matchRe: /봄|spring/i, guidePct: 28 },
  { key: 'summer', ko: '여름', en: 'Summer', matchRe: /여름|summer/i, guidePct: 22 },
  { key: 'autumn', ko: '가을', en: 'Autumn', matchRe: /가을|autumn|fall/i, guidePct: 30 },
  { key: 'winter', ko: '겨울', en: 'Winter', matchRe: /겨울|winter/i, guidePct: 20 },
];

function toPct(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0;
}

function toGarmentList(
  garments: readonly (CompositionGarmentLike | null | undefined)[] | null | undefined
): CompositionGarmentLike[] {
  if (!Array.isArray(garments)) return [];
  return garments.filter((g): g is CompositionGarmentLike => Boolean(g && typeof g === 'object'));
}

/**
 * Counts garments by portfolio category. Jewelry maps to `accessory` via normalizeWardrobeCategoryKey.
 */
export function countWardrobeByCategory(
  garments: readonly (CompositionGarmentLike | null | undefined)[] | null | undefined
): CategoryCompositionResult {
  const list = toGarmentList(garments);
  const counts: Record<WardrobeCategoryKey, number> = {
    top: 0,
    bottom: 0,
    outer: 0,
    shoes: 0,
    accessory: 0,
  };

  for (const garment of list) {
    const key = normalizeWardrobeCategoryKey(garment.category);
    counts[key] += 1;
  }

  const total = list.length;
  return {
    counts,
    shares: {
      top: toPct(counts.top, total),
      bottom: toPct(counts.bottom, total),
      outer: toPct(counts.outer, total),
      shoes: toPct(counts.shoes, total),
      accessory: toPct(counts.accessory, total),
    },
    total,
  };
}

/**
 * Counts season mentions across garments. All-season tags count once for each of the four seasons.
 * Garments with no recognized season tag are counted as `unknown` instead of being assumed to belong
 * to spring and autumn. Shares use `mentions` as the denominator.
 */
export function countWardrobeBySeason(
  garments: readonly (CompositionGarmentLike | null | undefined)[] | null | undefined
): SeasonCompositionResult {
  const list = toGarmentList(garments);
  const counts: Record<SeasonKey, number> = {
    spring: 0,
    summer: 0,
    autumn: 0,
    winter: 0,
  };
  let unknown = 0;

  for (const garment of list) {
    const rawSeasons = Array.isArray(garment.seasons) ? garment.seasons : [];
    const joined = rawSeasons.filter((s): s is string => typeof s === 'string').join(' ');
    let matched = false;
    if (joined.trim().length > 0) {
      const isAllSeason = ALL_SEASON_RE.test(joined);
      for (const sDef of SEASON_DEFS) {
        if (isAllSeason || sDef.matchRe.test(joined)) {
          counts[sDef.key] += 1;
          matched = true;
        }
      }
    }
    if (!matched) {
      unknown += 1;
    }
  }

  const mentions = counts.spring + counts.summer + counts.autumn + counts.winter;
  return {
    counts,
    shares: {
      spring: toPct(counts.spring, mentions),
      summer: toPct(counts.summer, mentions),
      autumn: toPct(counts.autumn, mentions),
      winter: toPct(counts.winter, mentions),
    },
    mentions,
    unknown,
    total: list.length,
  };
}
