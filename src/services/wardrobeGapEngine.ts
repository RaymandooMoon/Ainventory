import {
  type GarmentRecord,
  type WardrobeCategoryKey,
  normalizeWardrobeCategoryKey,
} from '../contracts/carbonDesignContract.ts';

export interface AffiliateSearchLink {
  id: 'musinsa' | '29cm' | 'ssg' | 'brand_search';
  labelKo: string;
  labelEn: string;
  url: string;
}

export interface MatchedOwnedItemSummary {
  id?: number;
  name: string;
  category: WardrobeCategoryKey;
  wearCount: number;
  imageUrl?: string | null;
}

export interface WardrobeGapRecommendation {
  key: string;
  titleKo: string;
  titleEn: string;
  category: WardrobeCategoryKey;
  subcategory: string;
  colorNameKo: string;
  colorNameEn: string;
  colorHex: string;
  fabric: string;
  seasons: string[];
  reasonKo: string;
  reasonEn: string;
  unlockOutfitsCount: number;
  estimatedPriceKrw: number;
  estimatedCpwKrw: number;
  priorityScore: number;
  matchedOwnedItems: MatchedOwnedItemSummary[];
  affiliateLinks: AffiliateSearchLink[];
}

export const ALLOWED_AFFILIATE_STORE_HOSTS: ReadonlySet<string> = new Set([
  'www.musinsa.com',
  'search.29cm.co.kr',
  'www.ssg.com',
  'www.google.com',
]);

const ALLOWED_AFFILIATE_HOST_PATHS: Readonly<Record<string, readonly string[]>> = Object.freeze(
  Object.assign(Object.create(null), {
    'www.musinsa.com': ['/search/goods'],
    'search.29cm.co.kr': ['/'],
    'www.ssg.com': ['/search.ssg'],
    'www.google.com': ['/search'],
  })
);

function hasControlChar(input: string): boolean {
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Strict fail-closed validator for Gap Affiliate external store links.
 * Permits only HTTPS URLs targeting Ainventory's allowlisted partner search domains
 * and exact search paths (blocks Google `/url` open redirector, credentials,
 * control characters, and non-standard ports).
 */
export function isSafeAffiliateStoreUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  if (hasControlChar(rawUrl)) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_AFFILIATE_STORE_HOSTS.has(host)) return false;
    const allowedPaths = Object.prototype.hasOwnProperty.call(ALLOWED_AFFILIATE_HOST_PATHS, host)
      ? ALLOWED_AFFILIATE_HOST_PATHS[host]
      : null;
    if (!allowedPaths || !allowedPaths.includes(parsed.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function buildAffiliateSearchLinks(queryKo: string, queryEn: string): AffiliateSearchLink[] {
  const qKo = encodeURIComponent(String(queryKo || '').trim());
  const qEn = encodeURIComponent(String(queryEn || queryKo || '').trim());
  return [
    {
      id: 'musinsa',
      labelKo: '무신사',
      labelEn: 'Musinsa',
      url: `https://www.musinsa.com/search/goods?keyword=${qKo}&utm_source=ainvtry&utm_medium=gap_engine`,
    },
    {
      id: '29cm',
      labelKo: '29CM',
      labelEn: '29CM',
      url: `https://search.29cm.co.kr/?keyword=${qKo}&utm_source=ainvtry&utm_medium=gap_engine`,
    },
    {
      id: 'ssg',
      labelKo: 'SSG',
      labelEn: 'SSG',
      url: `https://www.ssg.com/search.ssg?query=${qKo}&utm_source=ainvtry&utm_medium=gap_engine`,
    },
    {
      id: 'brand_search',
      labelKo: '브랜드 검색',
      labelEn: 'Web Search',
      url: `https://www.google.com/search?q=${qEn}+official`,
    },
  ];
}

interface EssentialBlueprint {
  key: string;
  titleKo: string;
  titleEn: string;
  category: WardrobeCategoryKey;
  subcategory: string;
  matchKeywords: string[];
  colorNameKo: string;
  colorNameEn: string;
  colorHex: string;
  fabric: string;
  seasons: string[];
  estimatedPriceKrw: number;
  baseWeight: number;
  reasonKo: (counts: Record<WardrobeCategoryKey, number>) => string;
  reasonEn: (counts: Record<WardrobeCategoryKey, number>) => string;
}

const CAPSULE_ESSENTIALS: readonly EssentialBlueprint[] = [
  {
    key: 'neutral_loafers',
    titleKo: '블랙 레더 로퍼',
    titleEn: 'Black Leather Loafers',
    category: 'shoes',
    subcategory: 'loafers',
    matchKeywords: ['로퍼', 'loafer', '더비', 'derby', '구두', 'dress'],
    colorNameKo: '블랙',
    colorNameEn: 'Black',
    colorHex: '#1D1D1F',
    fabric: 'Leather',
    seasons: ['봄', '가을', '겨울'],
    estimatedPriceKrw: 149000,
    baseWeight: 95,
    reasonKo: (c) =>
      c.shoes === 0
        ? '보유 중인 신발이 없어 포멀·캐주얼 코디 마무리가 비어 있어요.'
        : '출근룩과 단정한 약속 코디에 두루 어울리는 신발이 부족해요.',
    reasonEn: (c) =>
      c.shoes === 0
        ? 'Your closet has no footwear yet to finish daily outfits.'
        : 'Adds a polished neutral shoe option for work and smart-casual looks.',
  },
  {
    key: 'minimal_white_sneakers',
    titleKo: '화이트 미니멀 스니커즈',
    titleEn: 'White Minimal Sneakers',
    category: 'shoes',
    subcategory: 'sneakers',
    matchKeywords: ['스니커즈', 'sneaker', '운동화', 'runner', '트레이너'],
    colorNameKo: '화이트',
    colorNameEn: 'White',
    colorHex: '#F3F3F1',
    fabric: 'Leather',
    seasons: ['봄', '여름', '가을'],
    estimatedPriceKrw: 119000,
    baseWeight: 90,
    reasonKo: () => '데님·슬랙스·니트 어디에나 가볍게 신는 데일리 스니커즈가 없어요.',
    reasonEn: () => 'Covers everyday casual pairings with denim, trousers, and knits.',
  },
  {
    key: 'charcoal_wool_blazer',
    titleKo: '차콜 싱글 울 블레이저',
    titleEn: 'Charcoal Single Wool Blazer',
    category: 'outer',
    subcategory: 'blazer',
    matchKeywords: ['블레이저', 'blazer', '자켓', '재킷', 'jacket', '수트'],
    colorNameKo: '차콜',
    colorNameEn: 'Charcoal',
    colorHex: '#35373B',
    fabric: 'Wool',
    seasons: ['봄', '가을', '겨울'],
    estimatedPriceKrw: 189000,
    baseWeight: 92,
    reasonKo: (c) =>
      c.outer === 0
        ? '간절기 아우터가 없어 보유한 상·하의 조합을 계절에 맞게 확장하기 어려워요.'
        : '단정한 모임이나 출근 때 겹쳐 입을 뉴트럴 블레이저가 비어 있어요.',
    reasonEn: (c) =>
      c.outer === 0
        ? 'No transitional outerwear yet to layer over your existing tops and bottoms.'
        : 'Adds a clean structured layer for office and evening styling.',
  },
  {
    key: 'tailored_charcoal_slacks',
    titleKo: '차콜 와이드 울 슬랙스',
    titleEn: 'Charcoal Wide Wool Trousers',
    category: 'bottom',
    subcategory: 'slacks',
    matchKeywords: ['슬랙스', 'slacks', 'trouser', '트라우저', '팬츠', '바지'],
    colorNameKo: '차콜',
    colorNameEn: 'Charcoal',
    colorHex: '#3A3B3E',
    fabric: 'Wool',
    seasons: ['봄', '가을', '겨울'],
    estimatedPriceKrw: 89000,
    baseWeight: 88,
    reasonKo: (c) =>
      `보유 상의 ${c.top}벌 대비 단정한 기본 하의가 부족해 매칭 폭이 좁아요.`,
    reasonEn: (c) =>
      `Balances your ${c.top} tops with an easy-to-pair neutral tailored bottom.`,
  },
  {
    key: 'crisp_white_oxford_shirt',
    titleKo: '화이트 코튼 옥스포드 셔츠',
    titleEn: 'Crisp White Cotton Shirt',
    category: 'top',
    subcategory: 'shirt',
    matchKeywords: ['셔츠', 'shirt', '블라우스', 'blouse', '옥스포드'],
    colorNameKo: '화이트',
    colorNameEn: 'White',
    colorHex: '#FAFAFA',
    fabric: 'Cotton',
    seasons: ['봄', '여름', '가을', '겨울'],
    estimatedPriceKrw: 69000,
    baseWeight: 84,
    reasonKo: () => '단독 착용부터 니트·아우터 이너 레이어링까지 가장 활용도가 높아요.',
    reasonEn: () => 'Works standalone or layered under knits and jackets year-round.',
  },
  {
    key: 'classic_trench_coat',
    titleKo: '스톤 베이지 발마칸 코트',
    titleEn: 'Stone Beige Balmacaan Coat',
    category: 'outer',
    subcategory: 'coat',
    matchKeywords: ['코트', 'coat', '트렌치', 'trench', '발마칸', '맥코트'],
    colorNameKo: '베이지',
    colorNameEn: 'Beige',
    colorHex: '#CFC4B2',
    fabric: 'Cotton',
    seasons: ['봄', '가을', '겨울'],
    estimatedPriceKrw: 249000,
    baseWeight: 82,
    reasonKo: () => '어두운 하의·이너 위에 톤 대비를 만들어 주는 밝은 롱 아우터가 없어요.',
    reasonEn: () => 'Adds bright tonal contrast over dark everyday tops and bottoms.',
  },
  {
    key: 'minimal_leather_crossbody',
    titleKo: '블랙 미니멀 레더 토트백',
    titleEn: 'Minimal Black Leather Tote',
    category: 'accessory',
    subcategory: 'bag',
    matchKeywords: ['가방', 'bag', '토트', 'tote', '크로스', 'crossbody', '백팩'],
    colorNameKo: '블랙',
    colorNameEn: 'Black',
    colorHex: '#1F1F22',
    fabric: 'Leather',
    seasons: ['봄', '여름', '가을', '겨울'],
    estimatedPriceKrw: 159000,
    baseWeight: 78,
    reasonKo: () => '전체 코디 실루엣을 정돈해 줄 기본 데일리 가방이 아직 없어요.',
    reasonEn: () => 'Anchors everyday silhouettes with a clean monochrome carry-all.',
  },
];

function garmentMatchesBlueprint(garment: Partial<GarmentRecord>, blueprint: EssentialBlueprint): boolean {
  const cat = normalizeWardrobeCategoryKey(garment.category);
  if (cat !== blueprint.category) return false;
  const hay = [garment.name, garment.name_en, garment.subcategory, garment.brand]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return blueprint.matchKeywords.some((kw) => hay.includes(kw.toLowerCase()));
}

function estimateUnlockedOutfits(
  category: WardrobeCategoryKey,
  counts: Record<WardrobeCategoryKey, number>
): number {
  const tops = Math.max(1, counts.top);
  const bottoms = Math.max(1, counts.bottom);
  const outers = Math.max(1, counts.outer);
  if (category === 'shoes') return Math.min(24, Math.max(4, tops * bottoms));
  if (category === 'outer') return Math.min(20, Math.max(4, tops * bottoms));
  if (category === 'bottom') return Math.min(18, Math.max(3, tops * Math.min(3, outers + 1)));
  if (category === 'top') return Math.min(18, Math.max(3, bottoms * Math.min(3, outers + 1)));
  return Math.min(14, Math.max(3, Math.round((tops + bottoms) * 1.4)));
}

function pickComplementaryOwnedItems(
  garments: Array<Partial<GarmentRecord>>,
  targetCategory: WardrobeCategoryKey
): MatchedOwnedItemSummary[] {
  const priorityByCat: Record<WardrobeCategoryKey, WardrobeCategoryKey[]> = {
    outer: ['top', 'bottom', 'shoes'],
    top: ['bottom', 'outer', 'shoes'],
    bottom: ['top', 'outer', 'shoes'],
    shoes: ['bottom', 'top', 'outer'],
    accessory: ['outer', 'top', 'bottom'],
  };
  const order = priorityByCat[targetCategory] || ['top', 'bottom', 'shoes'];
  const picked: MatchedOwnedItemSummary[] = [];
  const usedIds = new Set<string>();

  for (const cat of order) {
    const match = garments
      .filter((g) => normalizeWardrobeCategoryKey(g.category) === cat && g.name)
      .sort((a, b) => (Number(b.wear_count) || 0) - (Number(a.wear_count) || 0))[0];
    if (match) {
      const key = `${match.id ?? match.name}`;
      if (!usedIds.has(key)) {
        usedIds.add(key);
        picked.push({
          id: typeof match.id === 'number' ? match.id : undefined,
          name: String(match.name),
          category: cat,
          wearCount: Math.max(0, Number(match.wear_count) || 0),
          imageUrl: match.image_url || null,
        });
      }
    }
    if (picked.length >= 3) break;
  }

  return picked;
}

/**
 * Analyzes an owned wardrobe to find the highest-leverage missing capsule
 * pieces (0 duplicates) ranked by outfit unlock count and category balance.
 */
export function analyzeWardrobeGaps(
  garments: Array<Partial<GarmentRecord>> = [],
  limit = 3
): WardrobeGapRecommendation[] {
  const list = Array.isArray(garments) ? garments : [];
  const counts: Record<WardrobeCategoryKey, number> = {
    top: 0,
    bottom: 0,
    outer: 0,
    shoes: 0,
    accessory: 0,
  };

  for (const g of list) {
    const k = normalizeWardrobeCategoryKey(g.category);
    if (Object.hasOwn(counts, k)) counts[k] += 1;
  }

  const recommendations: WardrobeGapRecommendation[] = [];

  for (const bp of CAPSULE_ESSENTIALS) {
    // Strictly zero duplicates: skip if the closet already has a matching essential
    if (list.some((g) => garmentMatchesBlueprint(g, bp))) {
      continue;
    }

    const catCount = counts[bp.category] || 0;
    const shortageBoost = catCount === 0 ? 30 : catCount === 1 ? 15 : 0;
    const unlockOutfitsCount = estimateUnlockedOutfits(bp.category, counts);
    const priorityScore = bp.baseWeight + shortageBoost + unlockOutfitsCount;

    recommendations.push({
      key: bp.key,
      titleKo: bp.titleKo,
      titleEn: bp.titleEn,
      category: bp.category,
      subcategory: bp.subcategory,
      colorNameKo: bp.colorNameKo,
      colorNameEn: bp.colorNameEn,
      colorHex: bp.colorHex,
      fabric: bp.fabric,
      seasons: bp.seasons,
      reasonKo: bp.reasonKo(counts),
      reasonEn: bp.reasonEn(counts),
      unlockOutfitsCount,
      estimatedPriceKrw: bp.estimatedPriceKrw,
      estimatedCpwKrw: Math.round(bp.estimatedPriceKrw / 40),
      priorityScore,
      matchedOwnedItems: pickComplementaryOwnedItems(list, bp.category),
      affiliateLinks: buildAffiliateSearchLinks(bp.titleKo, bp.titleEn),
    });
  }

  return recommendations
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, Math.max(1, limit));
}

export interface GapRecommendationFilterOptions {
  readonly budget?: 'all' | 'under100k' | 'under200k' | 'signature';
  readonly focus?: 'all' | 'tone' | 'silhouette';
  readonly skinToneSeason?: string | null;
  readonly bodyBuild?: string | null;
}

const WARM_TONE_RE = /warm|spring|autumn|봄|가을|웜/i;
const COOL_TONE_RE = /cool|summer|winter|여름|겨울|쿨/i;

function scoreToneAlignment(rec: WardrobeGapRecommendation, skinToneSeason?: string | null): number {
  const tone = String(skinToneSeason || '');
  const color = `${rec.colorNameKo} ${rec.colorNameEn}`.toLowerCase();
  if (WARM_TONE_RE.test(tone)) {
    return /beige|베이지|camel|brown|ivory|아이보리/.test(color) ? 24 : /charcoal|차콜|white|화이트/.test(color) ? 10 : 4;
  }
  if (COOL_TONE_RE.test(tone)) {
    return /black|블랙|charcoal|차콜|white|화이트|navy/.test(color) ? 24 : 6;
  }
  return /black|charcoal|white|beige/.test(color) ? 14 : 8;
}

function scoreSilhouetteAlignment(rec: WardrobeGapRecommendation, bodyBuild?: string | null): number {
  const build = String(bodyBuild || '').trim().toLowerCase();
  if (/slim|tall|슬림|마른/.test(build)) {
    return rec.category === 'outer' || rec.category === 'bottom' ? 24 : 8;
  }
  if (/upper_developed|muscular|athletic|broad|상체|탄탄|머슬|근육|어깨/.test(build)) {
    return rec.category === 'bottom' || rec.category === 'shoes' ? 24 : 10;
  }
  if (/lower_developed|curvy|하체|볼륨/.test(build)) {
    return rec.category === 'outer' || rec.category === 'top' ? 24 : 10;
  }
  if (/standard_balanced|balanced|표준/.test(build)) {
    return rec.category === 'outer' || rec.category === 'shoes' ? 18 : 12;
  }
  return rec.category === 'outer' || rec.category === 'shoes' ? 16 : 10;
}

/**
 * Deterministically filters and ranks WardrobeGapRecommendations by budget tier,
 * personal-color tone affinity, or body-silhouette priority (₩0 LLM cost).
 * When no recommendation matches a strict budget tier, falls back cleanly by
 * closest price distance without letting priority score overwrite price proximity.
 */
export function filterWardrobeGapRecommendations(
  recommendations: ReadonlyArray<WardrobeGapRecommendation>,
  options: GapRecommendationFilterOptions = {}
): WardrobeGapRecommendation[] {
  const list = Array.isArray(recommendations) ? [...recommendations] : [];
  if (list.length === 0) return [];

  const budget = options.budget || 'all';
  const focus = options.focus || 'all';

  let filtered = list;
  let fallbackPriceMode: 'asc' | 'desc' | null = null;
  if (budget === 'under100k') {
    const exact = list.filter((r) => r.estimatedPriceKrw <= 100000);
    if (exact.length > 0) filtered = exact;
    else fallbackPriceMode = 'asc';
  } else if (budget === 'under200k') {
    const exact = list.filter((r) => r.estimatedPriceKrw <= 200000);
    if (exact.length > 0) filtered = exact;
    else fallbackPriceMode = 'asc';
  } else if (budget === 'signature') {
    const exact = list.filter((r) => r.estimatedPriceKrw >= 150000);
    if (exact.length > 0) filtered = exact;
    else fallbackPriceMode = 'desc';
  }

  const scoreOf = (rec: WardrobeGapRecommendation): number => {
    const bonus =
      focus === 'tone'
        ? scoreToneAlignment(rec, options.skinToneSeason)
        : focus === 'silhouette'
          ? scoreSilhouetteAlignment(rec, options.bodyBuild)
          : 0;
    return rec.priorityScore + bonus;
  };

  return [...filtered].sort((a, b) => {
    if (fallbackPriceMode === 'asc' && a.estimatedPriceKrw !== b.estimatedPriceKrw) {
      return a.estimatedPriceKrw - b.estimatedPriceKrw;
    }
    if (fallbackPriceMode === 'desc' && a.estimatedPriceKrw !== b.estimatedPriceKrw) {
      return b.estimatedPriceKrw - a.estimatedPriceKrw;
    }
    return scoreOf(b) - scoreOf(a);
  });
}
