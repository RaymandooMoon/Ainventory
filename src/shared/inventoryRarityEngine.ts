/**
 * src/shared/inventoryRarityEngine.ts
 * ---------------------------------------------------------------------------
 * Inflation-proof Diablo II-inspired Atelier Inventory Rarity & Authentic Frame
 * engine shared by server (Node ESM) and frontend (Vite/React).
 *
 * Uses 3 inflation-invariant axes:
 *  1. Brand Heritage Tier (S: Luxury Maison / A: Designer & Contemporary / B: Standard)
 *  2. Category-Relative Price Percentile (P50 / P75 / P95 from dynamic category benchmarks)
 *  3. Verification & Wear Mastery (Live Possession, Authenticity Guard, Set Synergy, Crafted Mastery)
 */
import type { GarmentRecord } from '../types/records.ts';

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
  readonly isAuthenticated: boolean;
  readonly isPossessionVerified: boolean;
  readonly brandTier: BrandHeritageTier;
  readonly benchmarkCategory: string;
  readonly pricePercentileBand: PricePercentileBand;
  readonly setGroupKey: string | null;
  readonly setOwnedCount: number;
  readonly hasMastery: boolean;
  readonly tokens: InventoryGradeVisualTokens;
}


export const INVENTORY_GRADE_ORDER: readonly InventoryGradeKey[] = Object.freeze([
  'normal',
  'magic',
  'rare',
  'set',
  'unique',
  'crafted',
]);

export const INVENTORY_GRADE_TOKENS: Readonly<Record<InventoryGradeKey, InventoryGradeVisualTokens>> = Object.freeze({
  normal: Object.freeze({
    key: 'normal',
    labelKo: '노멀',
    labelEn: 'Normal',
    badgeKo: '',
    badgeEn: '',
    nameColorDark: '#F5F5F7',
    nameColorLight: '#1D1D1F',
    borderDark: 'rgba(245, 245, 247, 0.14)',
    borderLight: 'rgba(29, 29, 31, 0.08)',
    cssClass: 'inv-grade-normal',
  }),
  magic: Object.freeze({
    key: 'magic',
    labelKo: '매직 · 실물 인증',
    labelEn: 'Magic · Verified Own',
    badgeKo: '실물 인증',
    badgeEn: 'Verified',
    nameColorDark: '#60A5FA',
    nameColorLight: '#2563EB',
    borderDark: 'rgba(96, 165, 250, 0.55)',
    borderLight: 'rgba(37, 99, 235, 0.42)',
    cssClass: 'inv-grade-magic',
  }),
  rare: Object.freeze({
    key: 'rare',
    labelKo: '레어 · 정품 인증',
    labelEn: 'Rare · Authenticated',
    badgeKo: '정품 인증',
    badgeEn: 'Authentic',
    nameColorDark: '#FACC15',
    nameColorLight: '#B45309',
    borderDark: 'rgba(250, 204, 21, 0.65)',
    borderLight: 'rgba(180, 83, 9, 0.48)',
    cssClass: 'inv-grade-rare',
  }),
  set: Object.freeze({
    key: 'set',
    labelKo: '세트 · 메종 시너지',
    labelEn: 'Set · Maison Synergy',
    badgeKo: '세트 정품',
    badgeEn: 'Set Authentic',
    nameColorDark: '#4ADE80',
    nameColorLight: '#15803D',
    borderDark: 'rgba(74, 222, 128, 0.68)',
    borderLight: 'rgba(21, 128, 61, 0.48)',
    cssClass: 'inv-grade-set',
  }),
  unique: Object.freeze({
    key: 'unique',
    labelKo: '유니크 · 오뜨 정품',
    labelEn: 'Unique · Haute Authentic',
    badgeKo: '유니크 정품',
    badgeEn: 'Unique Authentic',
    nameColorDark: '#D8B27A',
    nameColorLight: '#9A723A',
    borderDark: 'rgba(216, 178, 122, 0.78)',
    borderLight: 'rgba(154, 114, 58, 0.62)',
    cssClass: 'inv-grade-unique',
  }),
  crafted: Object.freeze({
    key: 'crafted',
    labelKo: '룬워드 · 아카이브 마스터피스',
    labelEn: 'Crafted · Archival Masterpiece',
    badgeKo: '아카이브',
    badgeEn: 'Archival',
    nameColorDark: '#FB923C',
    nameColorLight: '#C2410C',
    borderDark: 'rgba(251, 146, 60, 0.78)',
    borderLight: 'rgba(194, 65, 12, 0.58)',
    cssClass: 'inv-grade-crafted',
  }),
});

/**
 * Currency-invariant brand heritage tiers (English + Korean aliases).
 */
const TIER_S_BRAND_ALIASES = new Set([
  'hermes', 'hermès', '에르메스',
  'chanel', '샤넬',
  'louis vuitton', '루이비통', '루이 비통',
  'dior', 'christian dior', '디올',
  'prada', '프라다',
  'bottega veneta', '보테가베네타', '보테가 베네타',
  'loro piana', '로로피아나', '로로 피아나',
  'brunello cucinelli', '브루넬로쿠치넬리', '브루넬로 쿠치넬리',
  'the row', '더로우', '더 로우',
  'goyard', '고야드',
  'rolex', '롤렉스', '로렉스',
  'patek philippe', '파텍필립', '파텍 필립',
  'audemars piguet', '오데마피게',
  'cartier', '까르띠에',
  'van cleef & arpels', 'van cleef', '반클리프', '반클리프아펠',
  'bulgari', 'bvlgari', '불가리',
  'tiffany & co', 'tiffany', '티파니',
  'chrome hearts', '크롬하츠',
  'saint laurent', 'ysl', '생로랑', '입생로랑',
  'celine', 'céline', '셀린느', '셀린',
  'loewe', '로에베',
  'thom browne', '톰브라운', '톰 브라운',
  'moncler', '몽클레르', '몽클레어',
  'balenciaga', '발렌시아가',
  'gucci', '구찌',
  'fendi', '펜디',
  'miu miu', '미우미우',
  'max mara', '막스마라',
  'zegna', 'ermenegildo zegna', '제냐',
  'tom ford', '톰포드', '톰 포드',
  'burberry', '버버리',
  'valentino', '발렌티노',
  'givenchy', '지방시',
  'maison margiela', '메종마르지엘라', '마르지엘라',
  'rick owens', '릭오웬스',
  'berluti', '벨루티',
  'delvaux', '델보',
  'moynat', '모이나',
  'valextra', '발렉스트라',
  'omega', '오메가',
  'iwc', 'jaeger-lecoultre', '예거르쿨트르',
]);

const TIER_A_BRAND_ALIASES = new Set([
  'stone island', '스톤아일랜드',
  'acne studios', 'acne', '아크네', '아크네스튜디오',
  'ami', 'ami paris', '아미',
  'maison kitsune', 'maison kitsuné', '메종키츠네',
  'a.p.c.', 'apc', '아페쎄',
  'our legacy', '아워레가시',
  'lemaire', '르메르',
  'toteme', 'totême', '토템',
  'wooyoungmi', '우영미',
  'solid homme', '솔리드옴므',
  'juun.j', '준지',
  'andersson bell', '앤더슨벨',
  'sandro', '산드로',
  'maje', '마쥬',
  'theory', '띠어리',
  'barbour', '바버',
  'arcteryx', "arc'teryx", '아크테릭스',
  'cp company', 'c.p. company', '씨피컴퍼니',
  'comme des garcons', 'comme des garçons', '꼼데가르송',
  'issey miyake', '이세이미야케',
  'sacai', '사카이',
  'visvim', '비즈빔',
  'kapital', '캐피탈',
  'jacquemus', '자크뮈스',
  'j.w. anderson', 'jw anderson',
  'dries van noten', '드리스반노튼',
  'jil sander', '질샌더',
  'marni', '마르니',
  'kenzo', '겐조',
  'canada goose', '캐나다구스',
  'mackage', '맥케이지',
  'polo ralph lauren', 'ralph lauren', '폴로', '랄프로렌', '폴로 랄프로렌',
  'golden goose', '골든구스',
  'autry', '오트리',
  'salomon', '살로몬',
  'new balance made', '미즈노',
  'porter', '포터', '요시다포터',
  'tumi', '투미',
  'rimowa', '리모와',
  'gentle monster', '젠틀몬스터',
]);

/**
 * Initial category-relative price distribution benchmarks (KRW baseline).
 * Designed to be dynamically refreshed from `category_price_benchmarks` in DB
 * so inflation and currency drift never break percentile tiering.
 */
export const DEFAULT_CATEGORY_PRICE_BENCHMARKS: Readonly<Record<string, CategoryPriceBenchmark>> = Object.freeze({
  outer: Object.freeze({ p50: 260000, p75: 680000, p95: 1800000 }),
  top: Object.freeze({ p50: 85000, p75: 240000, p95: 720000 }),
  bottom: Object.freeze({ p50: 95000, p75: 250000, p95: 680000 }),
  dress: Object.freeze({ p50: 140000, p75: 380000, p95: 1100000 }),
  shoes: Object.freeze({ p50: 160000, p75: 420000, p95: 1150000 }),
  bag: Object.freeze({ p50: 240000, p75: 780000, p95: 2400000 }),
  accessory: Object.freeze({ p50: 65000, p75: 210000, p95: 620000 }),
  jewelry: Object.freeze({ p50: 120000, p75: 480000, p95: 1900000 }),
  underwear: Object.freeze({ p50: 32000, p75: 75000, p95: 180000 }),
});

const LIMITED_EDITION_PATTERN =
  /\b(limited|edition|archive|vintage|collab|collaboration|bespoke|numbered|capsule)\b|리미티드|한정판|아카이브|빈티지|콜라보|비스포크|시리얼/i;

const CANONICAL_BRAND_ALIAS_MAP = Object.freeze({
  'hermès': 'hermes', '에르메스': 'hermes',
  '샤넬': 'chanel',
  '루이비통': 'louis vuitton', '루이 비통': 'louis vuitton',
  'christian dior': 'dior', '디올': 'dior',
  '프라다': 'prada',
  '보테가베네타': 'bottega veneta', '보테가 베네타': 'bottega veneta',
  '로로피아나': 'loro piana', '로로 피아나': 'loro piana',
  '브루넬로쿠치넬리': 'brunello cucinelli', '브루넬로 쿠치넬리': 'brunello cucinelli',
  '더로우': 'the row', '더 로우': 'the row',
  '고야드': 'goyard',
  'ysl': 'saint laurent', '생로랑': 'saint laurent', '입생로랑': 'saint laurent',
  'céline': 'celine', '셀린느': 'celine', '셀린': 'celine',
  '로에베': 'loewe',
  '톰브라운': 'thom browne', '톰 브라운': 'thom browne',
  '몽클레르': 'moncler', '몽클레어': 'moncler',
  '발렌시아가': 'balenciaga',
  '구찌': 'gucci',
  '펜디': 'fendi',
  '미우미우': 'miu miu',
  '막스마라': 'max mara',
  '메종마르지엘라': 'maison margiela', '마르지엘라': 'maison margiela',
  '스톤아일랜드': 'stone island',
  'acne': 'acne studios', '아크네': 'acne studios', '아크네스튜디오': 'acne studios',
  'ami paris': 'ami', '아미': 'ami',
  'maison kitsuné': 'maison kitsune', '메종키츠네': 'maison kitsune',
  'apc': 'a.p.c.', '아페쎄': 'a.p.c.',
  '아워레가시': 'our legacy',
  '르메르': 'lemaire',
  'totême': 'toteme', '토템': 'toteme',
  '우영미': 'wooyoungmi',
  '솔리드옴므': 'solid homme',
  '준지': 'juun.j',
  '띠어리': 'theory',
  '바버': 'barbour',
  "arc'teryx": 'arcteryx', '아크테릭스': 'arcteryx',
  'comme des garçons': 'comme des garcons', '꼼데가르송': 'comme des garcons',
  '이세이미야케': 'issey miyake',
  '사카이': 'sacai',
  '질샌더': 'jil sander',
  '마르니': 'marni',
});

export function normalizeBrandKey(rawBrand: string | null | undefined): string {
  const cleaned = String(rawBrand || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return (CANONICAL_BRAND_ALIAS_MAP as Readonly<Record<string, string>>)[cleaned] || cleaned;
}

/**
 * Resolve currency-invariant Brand Heritage Tier ('S' | 'A' | 'B').
 * @param {string | null | undefined} brand
 * @returns {'S' | 'A' | 'B'}
 */
export function resolveBrandHeritageTier(brand: string | null | undefined): BrandHeritageTier {
  const key = normalizeBrandKey(brand);
  if (!key) return 'B';
  if (TIER_S_BRAND_ALIASES.has(key)) return 'S';
  if (TIER_A_BRAND_ALIASES.has(key)) return 'A';
  for (const alias of TIER_S_BRAND_ALIASES) {
    if (alias.length >= 4 && key.includes(alias)) return 'S';
  }
  for (const alias of TIER_A_BRAND_ALIASES) {
    if (alias.length >= 4 && key.includes(alias)) return 'A';
  }
  return 'B';
}

/**
 * Normalize garment category to benchmark key (supports bag subcategory under accessory).
 */
export function resolveBenchmarkCategoryKey(garment: Record<string, unknown> | null | undefined): string {
  const cat = String(garment?.category || '').trim().toLowerCase();
  const sub = String(garment?.subcategory || '').trim().toLowerCase();
  const slot = String(garment?.slot_key || '').trim().toLowerCase();
  if (
    cat === 'bag' ||
    slot === 'acc_bag' ||
    ['bag', 'tote', 'crossbody', 'briefcase', 'backpack', 'messenger', 'clutch', 'duffel', 'hobo'].includes(sub)
  ) {
    return 'bag';
  }
  if (DEFAULT_CATEGORY_PRICE_BENCHMARKS[cat]) return cat;
  return 'top';
}

/**
 * Evaluate category-relative price percentile band without hardcoded global KRW cutoffs.
 * @param {string} categoryKey
 * @param {number} price
 * @param {Record<string, { p50: number; p75: number; p95: number }>} [benchmarks]
 * @returns {'p95' | 'p75' | 'p50' | 'base'}
 */
export function resolveCategoryPricePercentileBand(
  categoryKey: string,
  price: number,
  benchmarks: Record<string, CategoryPriceBenchmark> = DEFAULT_CATEGORY_PRICE_BENCHMARKS
): PricePercentileBand {
  const numericPrice = Number(price || 0);
  if (!Number.isFinite(numericPrice) || numericPrice <= 0) return 'base';
  const ref =
    (benchmarks && benchmarks[categoryKey]) ||
    DEFAULT_CATEGORY_PRICE_BENCHMARKS[categoryKey] ||
    DEFAULT_CATEGORY_PRICE_BENCHMARKS.top;
  if (numericPrice >= Number(ref.p95 || Infinity)) return 'p95';
  if (numericPrice >= Number(ref.p75 || Infinity)) return 'p75';
  if (numericPrice >= Number(ref.p50 || Infinity)) return 'p50';
  return 'base';
}

function computeDaysOwned(garment: GarmentRecord | null | undefined, nowMs = Date.now()) {
  const dateStr = String(garment?.purchase_date || garment?.created_at || '').trim();
  if (!dateStr) return 0;
  const parsed = Date.parse(dateStr);
  if (!Number.isFinite(parsed) || parsed > nowMs) return 0;
  return Math.floor((nowMs - parsed) / (24 * 60 * 60 * 1000));
}

function computeSetSynergyCount(garment: GarmentRecord | null | undefined, allClosetGarments: ReadonlyArray<GarmentRecord>, { extendedSeasonSet = false } = {}) {
  const brandKey = normalizeBrandKey(garment?.brand);
  if (!brandKey) return { setGroupKey: null, setOwnedCount: 0 };
  const list = Array.isArray(allClosetGarments) ? allClosetGarments : [];
  let count = 0;
  for (const item of list) {
    if (!item || String(item.authenticity_status || '').toLowerCase() !== 'authentic') continue;
    const itemBrand = normalizeBrandKey(item.brand);
    if (itemBrand === brandKey) {
      count += 1;
    }
  }
  if (count >= 2) {
    return { setGroupKey: `brand:${brandKey}`, setOwnedCount: count };
  }
  if (extendedSeasonSet && garment?.style_mood) {
    const mood = String(garment.style_mood).trim().toLowerCase();
    let moodCount = 0;
    for (const item of list) {
      if (!item || String(item.authenticity_status || '').toLowerCase() !== 'authentic') continue;
      if (String(item.style_mood || '').trim().toLowerCase() === mood) {
        moodCount += 1;
      }
    }
    if (moodCount >= 3) {
      return { setGroupKey: `capsule:${mood}`, setOwnedCount: moodCount };
    }
  }
  return { setGroupKey: `brand:${brandKey}`, setOwnedCount: count };
}

/**
 * Pure Diablo II-inspired inventory rarity calculator.
 *
 * @param {Record<string, any>} garment
 * @param {Array<Record<string, any>>} [allClosetGarments]
 * @param {{
 *   benchmarks?: Record<string, { p50: number; p75: number; p95: number }>;
 *   activePerks?: { runewordForging?: boolean; setResonance?: boolean };
 *   nowMs?: number;
 * }} [options]
 */
export function computeGarmentInventoryGrade(
  garment: Record<string, unknown> | null | undefined,
  allClosetGarments: ReadonlyArray<Record<string, unknown>> = [],
  options: {
    benchmarks?: Record<string, CategoryPriceBenchmark>;
    activePerks?: { runewordForging?: boolean; setResonance?: boolean };
    nowMs?: number;
  } = {}
): ComputedGarmentInventoryGrade {
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const benchmarks = options.benchmarks || DEFAULT_CATEGORY_PRICE_BENCHMARKS;
  const activePerks = options.activePerks || {};

  const brandTier = resolveBrandHeritageTier(garment?.brand == null ? null : String(garment.brand));
  const benchmarkCategory = resolveBenchmarkCategoryKey(garment);
  const pricePercentileBand = resolveCategoryPricePercentileBand(
    benchmarkCategory,
    Number(garment?.price || 0),
    benchmarks
  );
  const isLimitedEdition = LIMITED_EDITION_PATTERN.test(
    `${garment?.name || ''} ${garment?.notes || ''} ${garment?.product_code || ''}`
  );

  const authStatus = String(garment?.authenticity_status || 'unverified').trim().toLowerCase();
  const isAuthenticated = authStatus === 'authentic';
  const isPossessionVerified = Boolean(Number(garment?.possession_verified || 0)) || isAuthenticated;
  const isOfficialLocked = Boolean(Number(garment?.official_locked || 0));
  const wearCount = Math.max(0, Number(garment?.wear_count || 0));
  const daysOwned = computeDaysOwned(garment, nowMs);
  const hasMastery = wearCount >= 20 || daysOwned >= 365;

  const { setGroupKey, setOwnedCount } = computeSetSynergyCount(garment, allClosetGarments, {
    extendedSeasonSet: Boolean(activePerks.setResonance),
  });

  const potentialTier =
    brandTier === 'S' || pricePercentileBand === 'p95' || isLimitedEdition
      ? 'unique'
      : brandTier === 'A' || pricePercentileBand === 'p75'
        ? 'rare'
        : 'normal';

  const isUnidentified = !isAuthenticated && potentialTier !== 'normal';

  let tier: InventoryGradeKey = 'normal';
  if (isAuthenticated) {
    const canForgeCrafted =
      isOfficialLocked &&
      hasMastery &&
      (Boolean(activePerks.runewordForging) || Boolean(String(garment?.custom_rune_note || '').trim()));
    if (canForgeCrafted) {
      tier = 'crafted';
    } else if (brandTier === 'S' || pricePercentileBand === 'p95' || isLimitedEdition) {
      tier = 'unique';
    } else if (setOwnedCount >= 2) {
      tier = 'set';
    } else {
      tier = 'rare';
    }
  } else if (isPossessionVerified) {
    tier = 'magic';
  }

  return {
    tier,
    potentialTier,
    isUnidentified,
    isAuthenticated,
    isPossessionVerified,
    brandTier,
    benchmarkCategory,
    pricePercentileBand,
    setGroupKey,
    setOwnedCount,
    hasMastery,
    tokens: INVENTORY_GRADE_TOKENS[tier] || INVENTORY_GRADE_TOKENS.normal,
  };
}
