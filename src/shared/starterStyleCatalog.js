/**
 * High-Resolution Editorial Starter Wardrobe Catalog & 6-Style Preset Curator
 * Covers the full spectrum from Business Casual & Formal Office to Minimal Daily,
 * Relaxed Casual, Urban Street, and Hip-Hop — using crisp 640x800 RGBA studio WebP
 * packshots (`starter-*.webp`, `layer-*.webp`, `st-*.webp`) with zero low-res smudges.
 */
import { BODY_LIMITS } from './bodyLimits.js';
import { LAYERED_10_CATALOG } from './layered10Catalog.js';
import { LUXURY_STREET_CATALOG } from './luxuryStreetCatalog.js';

export const STARTER_STYLE_PRESETS = Object.freeze([
  {
    key: 'business_casual',
    ko: '비즈니스 캐주얼',
    en: 'Business Casual',
    shortKo: '출근 · 스마트 데일리',
    shortEn: 'Smart Office & Daily',
    descKo: '블레이저나 코트에 셔츠·블라우스와 울 슬랙스를 맞춰 출근부터 모임까지 단정하게 입어요.',
    descEn: 'A blazer or coat with a shirt or blouse and wool slacks for workdays and dinners.',
    swatches: ['#6B7078', '#F2EFE9', '#2E3138'],
  },
  {
    key: 'formal_office',
    ko: '포멀 · 오피스',
    en: 'Formal Office',
    shortKo: '정장 · 격식 자리',
    shortEn: 'Tailored Suiting',
    descKo: '블레이저와 셔츠, 드레스 슬랙스와 로퍼로 단정한 격식 룩을 갖춰요.',
    descEn: 'Tailored blazer, crisp shirt, dress slacks, and calfskin loafers for formal settings.',
    swatches: ['#1D273B', '#F4F3EF', '#1A1A1D'],
  },
  {
    key: 'minimal_daily',
    ko: '미니멀 데일리',
    en: 'Minimal Daily',
    shortKo: '무채색 · 깔끔한 핏',
    shortEn: 'Clean Monochrome',
    descKo: '코트나 블레이저에 캐시미어 니트와 와이드 슬랙스로 깔끔한 일상 룩을 꾸려요.',
    descEn: 'A coat or blazer, brushed cashmere knit, and wide wool trousers for everyday wear.',
    swatches: ['#C3AE92', '#D8CBB8', '#33363C'],
  },
  {
    key: 'relaxed_casual',
    ko: '편한 캐주얼',
    en: 'Relaxed Casual',
    shortKo: '주말 · 데님과 니트',
    shortEn: 'Weekend Denim & Knit',
    descKo: '트러커 자켓, 헤비 맨투맨, 데님과 스니커즈로 편안하게 입기 좋아요.',
    descEn: 'Trucker jacket, heavyweight sweatshirt, denim, and sneakers.',
    swatches: ['#2E4A6F', '#E2DCD0', '#70543E'],
  },
  {
    key: 'urban_street',
    ko: '어반 스트릿',
    en: 'Urban Street',
    shortKo: '오버핏 · 카고 · 러너',
    shortEn: 'Oversized & Cargo',
    descKo: '나일론 아우터, 오버핏 티셔츠, 카고 팬츠와 청키 스니커즈 조합이에요.',
    descEn: 'Nylon outerwear, oversized tee, cargo pants, and chunky sneakers.',
    swatches: ['#16171A', '#3D4148', '#5B634B'],
  },
  {
    key: 'hiphop',
    ko: '힙합',
    en: 'Hip-Hop',
    shortKo: '바시티 · 배기 · 하이탑',
    shortEn: 'Varsity, Baggy & High-Tops',
    descKo: '바시티 자켓이나 푸퍼에 오버핏 후드와 배기 데님으로 존재감을 살려요.',
    descEn: 'A varsity jacket or puffer with a heavy oversized hoodie and baggy denim.',
    swatches: ['#591D26', '#18191C', '#B88D56'],
  },
]);

export const STARTER_HD_GARMENTS = Object.freeze([
  {
    key: 'starter_grey_wool_blazer',
    idOffset: 901,
    name: '도브 그레이 이탈리안 울 싱글 블레이저',
    name_en: 'Dove Grey Italian Wool Single Blazer',
    category: 'outer',
    subcategory: 'blazer',
    slot_key: 'outer',
    fabric: 'wool',
    color_name: '그레이',
    color_hex: '#7C7F85',
    primary_season: '봄',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 6,
    max_temp: 20,
    water_resistant: false,
    formality: 'smart',
    brand: 'HALVENNE',
    price: 420000,
    image_url: '/seed/starter-grey-wool-blazer.webp',
  },
  {
    key: 'starter_navy_tailored_blazer',
    idOffset: 902,
    name: '미드나잇 네이비 테일러드 울 수트 블레이저',
    name_en: 'Midnight Navy Tailored Wool Suit Blazer',
    category: 'outer',
    subcategory: 'blazer',
    slot_key: 'outer',
    fabric: 'wool',
    color_name: '네이비',
    color_hex: '#1E283D',
    primary_season: '가을',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 5,
    max_temp: 20,
    water_resistant: false,
    formality: 'formal',
    brand: 'HALVENNE',
    price: 460000,
    image_url: '/seed/starter-navy-tailored-blazer.webp',
  },
  {
    key: 'starter_beige_trench_coat',
    idOffset: 903,
    name: '스톤 베이지 개버딘 싱글 트렌치 코트',
    name_en: 'Stone Beige Gabardine Single Trench Coat',
    category: 'outer',
    subcategory: 'trench',
    slot_key: 'outer',
    fabric: 'gabardine',
    color_name: '베이지',
    color_hex: '#C4AF92',
    primary_season: '봄',
    seasons: ['봄', '가을'],
    min_temp: 7,
    max_temp: 19,
    water_resistant: true,
    formality: 'smart',
    brand: 'HALVENNE',
    price: 540000,
    image_url: '/seed/starter-beige-trench-coat.webp',
  },
  {
    key: 'starter_white_poplin_shirt',
    idOffset: 904,
    name: '화이트 이집트 코튼 포플린 드레스 셔츠',
    name_en: 'White Egyptian Cotton Poplin Dress Shirt',
    category: 'top',
    subcategory: 'shirt',
    slot_key: 'top',
    fabric: 'cotton',
    color_name: '화이트',
    color_hex: '#F2EFE9',
    primary_season: '봄',
    seasons: ['봄', '여름', '가을', '겨울'],
    min_temp: 8,
    max_temp: 27,
    water_resistant: false,
    formality: 'formal',
    brand: 'HALVENNE',
    price: 135000,
    image_url: '/seed/starter-white-poplin-shirt.webp',
  },
  {
    key: 'starter_navy_pique_polo',
    idOffset: 905,
    name: '미드나잇 네이비 파인 피케 폴로 셔츠',
    name_en: 'Midnight Navy Fine Cotton Pique Polo',
    category: 'top',
    subcategory: 'polo',
    slot_key: 'top',
    fabric: 'cotton',
    color_name: '네이비',
    color_hex: '#202B42',
    primary_season: '여름',
    seasons: ['봄', '여름', '가을'],
    min_temp: 16,
    max_temp: 33,
    water_resistant: false,
    formality: 'smart',
    brand: 'HALVENNE',
    price: 165000,
    image_url: '/seed/starter-navy-pique-polo.webp',
  },
  {
    key: 'starter_oatmeal_cashmere_knit',
    idOffset: 906,
    name: '오트밀 브러시드 캐시미어 크루넥 니트',
    name_en: 'Oatmeal Brushed Cashmere Crewneck Knit',
    category: 'top',
    subcategory: 'knit',
    slot_key: 'top',
    fabric: 'cashmere',
    color_name: '베이지',
    color_hex: '#C6B6A1',
    primary_season: '가을',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 0,
    max_temp: 19,
    water_resistant: false,
    formality: 'smart',
    brand: 'HALVENNE',
    price: 340000,
    image_url: '/seed/starter-oatmeal-cashmere-knit.webp',
  },
  {
    key: 'starter_ivory_silk_blouse',
    idOffset: 907,
    name: '아이보리 멀버리 실크 드레이프 블라우스',
    name_en: 'Ivory Mulberry Silk Draped Blouse',
    category: 'top',
    subcategory: 'blouse',
    slot_key: 'top',
    fabric: 'silk',
    color_name: '아이보리',
    color_hex: '#F2EBD9',
    primary_season: '봄',
    seasons: ['봄', '여름', '가을'],
    min_temp: 10,
    max_temp: 27,
    water_resistant: false,
    formality: 'formal',
    brand: 'HALVENNE',
    price: 295000,
    image_url: '/seed/starter-ivory-silk-blouse.webp',
  },
  {
    key: 'starter_charcoal_slacks',
    idOffset: 908,
    name: '차콜 울 원턱 테일러드 드레스 슬랙스',
    name_en: 'Charcoal Wool Single-Pleat Dress Slacks',
    category: 'bottom',
    subcategory: 'slacks',
    slot_key: 'bottom',
    fabric: 'wool',
    color_name: '차콜',
    color_hex: '#3B3D42',
    primary_season: '가을',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 2,
    max_temp: 23,
    water_resistant: false,
    formality: 'formal',
    brand: 'HALVENNE',
    price: 235000,
    image_url: '/seed/starter-charcoal-slacks.webp',
  },
  {
    key: 'starter_selvedge_denim',
    idOffset: 909,
    name: '인디고 재패니즈 셀비지 스트레이트 데님',
    name_en: 'Indigo Japanese Selvedge Straight Denim',
    category: 'bottom',
    subcategory: 'denim',
    slot_key: 'bottom',
    fabric: 'denim',
    color_name: '인디고',
    color_hex: '#46668B',
    primary_season: '봄',
    seasons: ['봄', '여름', '가을', '겨울'],
    min_temp: 3,
    max_temp: 26,
    water_resistant: false,
    formality: 'casual',
    brand: 'HALVENNE',
    price: 260000,
    image_url: '/seed/starter-selvedge-denim.webp',
  },
  {
    key: 'starter_charcoal_pleated_skirt',
    idOffset: 910,
    name: '차콜 파인 울 플리츠 미디 스커트',
    name_en: 'Charcoal Fine Wool Pleated Midi Skirt',
    category: 'bottom',
    subcategory: 'midi_skirt',
    slot_key: 'bottom',
    fabric: 'wool',
    color_name: '차콜',
    color_hex: '#393B40',
    primary_season: '가을',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 3,
    max_temp: 22,
    water_resistant: false,
    formality: 'formal',
    brand: 'HALVENNE',
    price: 195000,
    image_url: '/seed/starter-charcoal-pleated-skirt.webp',
  },
  {
    key: 'starter_navy_dress_slacks',
    idOffset: 913,
    name: '미드나잇 네이비 울 원턱 드레스 슬랙스',
    name_en: 'Midnight Navy Wool Single-Pleat Dress Slacks',
    category: 'bottom',
    subcategory: 'slacks',
    slot_key: 'bottom',
    fabric: 'wool',
    color_name: '네이비',
    color_hex: '#1E273B',
    primary_season: '가을',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 2,
    max_temp: 23,
    water_resistant: false,
    formality: 'formal',
    brand: 'HALVENNE',
    price: 245000,
    image_url: '/seed/starter-navy-dress-slacks.webp',
  },
  {
    key: 'starter_stone_wide_trousers',
    idOffset: 914,
    name: '스톤 베이지 울 투턱 와이드 트라우저',
    name_en: 'Stone Beige Wool Double-Pleat Wide Trousers',
    category: 'bottom',
    subcategory: 'slacks',
    slot_key: 'bottom',
    fabric: 'wool',
    color_name: '베이지',
    color_hex: '#C4AD8D',
    primary_season: '봄',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 4,
    max_temp: 24,
    water_resistant: false,
    formality: 'smart',
    brand: 'HALVENNE',
    price: 310000,
    image_url: '/seed/starter-stone-wide-trousers.webp',
  },
  {
    key: 'starter_white_court_sneakers',
    idOffset: 911,
    name: '오프화이트 풀그레인 레더 코트 스니커즈',
    name_en: 'Off-White Full-Grain Leather Court Sneakers',
    category: 'shoes',
    subcategory: 'sneakers',
    slot_key: 'shoes',
    fabric: 'leather',
    color_name: '화이트',
    color_hex: '#E8E5DD',
    primary_season: '봄',
    seasons: ['봄', '여름', '가을'],
    min_temp: 2,
    max_temp: 30,
    water_resistant: true,
    formality: 'casual',
    brand: 'HALVENNE',
    price: 390000,
    image_url: '/seed/starter-white-court-sneakers.webp',
  },
  {
    key: 'starter_black_penny_loafers',
    idOffset: 912,
    name: '블랙 카프스킨 굿이어웰트 페니 로퍼',
    name_en: 'Black Calfskin Goodyear-Welted Penny Loafers',
    category: 'shoes',
    subcategory: 'loafers',
    slot_key: 'shoes',
    fabric: 'leather',
    color_name: '블랙',
    color_hex: '#19191B',
    primary_season: '가을',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 0,
    max_temp: 26,
    water_resistant: true,
    formality: 'formal',
    brand: 'BRISAULT',
    price: 490000,
    image_url: '/seed/starter-black-penny-loafers.webp',
  },
]);

export const STARTER_HD_NATIVE_HEX_MAP = Object.freeze(
  STARTER_HD_GARMENTS.reduce((acc, item) => {
    acc[item.image_url] = item.color_hex;
    return acc;
  }, {})
);

// Unified high-res studio pool (all 640x800 / 512x640 / 768x768 editorial packshots)
const HD_POOL_BY_KEY = new Map();
for (const item of [...STARTER_HD_GARMENTS, ...LAYERED_10_CATALOG, ...LUXURY_STREET_CATALOG]) {
  HD_POOL_BY_KEY.set(item.key, item);
}

const STYLE_ALIAS_MAP = Object.freeze({
  business_casual: 'business_casual',
  business: 'business_casual',
  smart: 'business_casual',
  formal_office: 'formal_office',
  formal: 'formal_office',
  office: 'formal_office',
  minimal_daily: 'minimal_daily',
  minimal: 'minimal_daily',
  daily: 'minimal_daily',
  relaxed_casual: 'relaxed_casual',
  casual: 'relaxed_casual',
  amekaji: 'relaxed_casual',
  urban_street: 'urban_street',
  street: 'urban_street',
  hiphop: 'hiphop',
  'hip-hop': 'hiphop',
  hip_hop: 'hiphop',
});

/**
 * @param {string | null | undefined} rawStyle
 * @returns {'business_casual' | 'formal_office' | 'minimal_daily' | 'relaxed_casual' | 'urban_street' | 'hiphop'}
 */
export function normalizeStarterStyleKey(rawStyle) {
  const token = String(rawStyle || '').trim().toLowerCase();
  return STYLE_ALIAS_MAP[token] || 'business_casual';
}

export function getStarterStyleMeta(rawStyle) {
  const key = normalizeStarterStyleKey(rawStyle);
  return STARTER_STYLE_PRESETS.find((s) => s.key === key) || STARTER_STYLE_PRESETS[0];
}

function isWarmTone(personalColor) {
  const pc = normalizedLabel(personalColor);
  return pc.startsWith('spring') || pc.startsWith('autumn');
}

/**
 * @typedef {object} StarterCapsuleOptions
 * @property {string} [style]
 * @property {string} [personalColor]
 * @property {string} [gender]
 * @property {unknown} [ageGroup]
 * @property {unknown} [heightCm] Height in centimeters (BODY_LIMITS.heightCm).
 * @property {unknown} [weightKg] Weight in kilograms (BODY_LIMITS.weightKg).
 * @property {unknown} [bodyShape] Canonical InBody shape, taking precedence over BMI.
 */

const FRAME_BY_SHAPE = new Map([
  ['ectomorph_thin', 'slim'],
  ['standard_balanced', 'balanced'],
  ['muscular_athletic', 'athletic'],
  ['plus_curvy', 'soft'],
  ['skinny_fat', 'balanced'],
  ['upper_developed', 'athletic'],
  ['lower_developed', 'balanced'],
]);

function normalizedLabel(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function starterMeasurement(value, min, max) {
  const number = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(number) && number >= min && number <= max ? Number(number.toFixed(1)) : null;
}

/** @param {StarterCapsuleOptions} [options] */
export function resolveStarterProfileBuckets({
  gender,
  ageGroup,
  heightCm,
  weightKg,
  bodyShape,
} = {}) {
  const female = normalizedLabel(gender) === 'female';
  const height = starterMeasurement(heightCm, BODY_LIMITS.heightCm.min, BODY_LIMITS.heightCm.max);
  const weight = starterMeasurement(weightKg, BODY_LIMITS.weightKg.min, BODY_LIMITS.weightKg.max);
  let frame = FRAME_BY_SHAPE.get(normalizedLabel(bodyShape));
  if (!frame && height && weight) {
    const bmi = (weight * 10000) / (height * height);
    if (bmi < 19) frame = 'slim';
    else if (bmi >= 27) frame = 'soft';
    else if (!female && bmi >= 23.5) frame = 'athletic';
  }

  let heightBucket = 'regular';
  if (height && height < (female ? 157 : 167)) heightBucket = 'petite';
  if (height && height >= (female ? 168 : 180)) heightBucket = 'tall';
  // Mirror normalizeOnboardingAgeGroup without importing the capsule wrapper.
  const age = normalizedLabel(ageGroup);
  let ageBucket = 'mid';
  if (['under_10', '10s', '20s'].includes(age)) ageBucket = 'young';
  if (['50s', '60s', '70s', '80s', '90s_plus'].includes(age)) ageBucket = 'mature';
  return { frame: frame || 'balanced', heightBucket, ageBucket };
}

function hashProfile(seed) {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  }
  return (hash ^ (hash >>> 16)) >>> 0;
}

// The first key is the original slot default. Only matching alternatives compete.
function slot(fallback, ...alternatives) {
  return { fallback, alternatives: alternatives.filter(Boolean) };
}

function refinedRecipe(style, { female, warm, short, long, athletic, soft, young, mature }) {
  const formal = style === 'formal_office';
  const minimal = style === 'minimal_daily';
  const blazer = warm ? 'starter_grey_wool_blazer' : 'starter_navy_tailored_blazer';
  const coat = warm ? 'layer_09_camel_overcoat' : 'layer_10_navy_chesterfield';
  const trench = 'starter_beige_trench_coat';
  const slate = 'layer_07_slate_blazer';
  const shirt = 'starter_white_poplin_shirt';
  const blouse = 'starter_ivory_silk_blouse';
  const knit = 'starter_oatmeal_cashmere_knit';
  const mock = 'layer_03_charcoal_mock';
  const cardigan = warm ? 'layer_04_oatmeal_cardigan' : mock;
  const oxford = 'layer_02_sky_oxford';
  const wide = 'starter_stone_wide_trousers';
  const charcoal = 'starter_charcoal_slacks';
  const navy = 'starter_navy_dress_slacks';
  const skirt = 'starter_charcoal_pleated_skirt';
  const denim = 'starter_selvedge_denim';
  const loafers = 'starter_black_penny_loafers';
  const sneakers = 'starter_white_court_sneakers';

  let outer = blazer;
  if (minimal) outer = female ? (warm ? trench : slate) : coat;
  else if (!formal && female) outer = warm ? trench : 'starter_grey_wool_blazer';
  const outerSlot = slot(
    outer,
    long && coat,
    long && warm && trench,
    !long && (short || athletic) && blazer,
    !long && (short || athletic) && !warm && slate,
    short && !formal && !athletic && warm && 'layer_08_espresso_blouson'
  );

  if (formal) {
    return {
      outer: outerSlot,
      top1: slot(female ? blouse : shirt),
      top2: slot(female ? shirt : mock, mature && (warm ? knit : mock), young && oxford),
      bottom1: slot(female ? skirt : charcoal, soft && (warm ? wide : charcoal), athletic && charcoal),
      bottom2: slot(navy),
      shoes: slot(loafers),
    };
  }

  const secondBottom = female ? skirt : warm ? wide : denim;
  const keepWidePair = minimal && soft && warm;
  return {
    outer: outerSlot,
    top1: minimal
      ? slot(knit, !warm && mock, soft && warm && 'layer_04_oatmeal_cardigan')
      : slot(
          female ? blouse : shirt,
          female && !warm && oxford,
          young && 'starter_navy_pique_polo'
        ),
    top2: minimal
      ? slot(female ? blouse : 'layer_01_white_tee', mature && shirt, young && 'layer_01_white_tee')
      : slot(
          female || warm ? knit : oxford,
          mature && cardigan,
          soft && (warm ? 'layer_04_oatmeal_cardigan' : 'starter_navy_pique_polo'),
          !warm && !soft && mock
        ),
    bottom1: slot(
      minimal && female && (!soft || warm) ? wide : charcoal,
      soft && warm && !minimal && wide,
      athletic && charcoal
    ),
    bottom2: soft && !warm ? slot(navy) : slot(
      minimal ? (female ? charcoal : wide) : secondBottom,
      young && !keepWidePair && denim,
      !young && !keepWidePair && (mature || soft || short || athletic) && navy,
      female && mature && skirt
    ),
    shoes: slot(
      minimal || (!female && warm) ? sneakers : loafers,
      young && sneakers,
      mature && loafers
    ),
  };
}

function relaxedRecipe({ warm, short, long, athletic, soft, young, mature }) {
  const trucker = warm ? 'st_09_cognac_suede_trucker' : 'st_06_black_denim_jacket';
  return {
    outer: slot(
      trucker,
      long && (warm ? 'starter_beige_trench_coat' : 'st_04_charcoal_parka'),
      !long && athletic && (warm ? 'st_02_burgundy_varsity' : 'st_01_black_bomber'),
      short && warm && 'layer_08_espresso_blouson',
      short && trucker
    ),
    top1: slot(
      'st_15_cream_sweatshirt',
      young && 'layer_01_white_tee',
      !warm && 'st_14_charcoal_sweatshirt',
      soft && warm && 'st_18_sand_oversized_tee'
    ),
    top2: slot(
      warm ? 'starter_oatmeal_cashmere_knit' : 'starter_navy_pique_polo',
      mature && (warm ? 'layer_04_oatmeal_cardigan' : 'st_20_navy_mohair_cardigan')
    ),
    bottom1: slot('starter_selvedge_denim'),
    bottom2: slot(
      warm ? 'st_30_sand_loose_denim' : 'st_27_navy_fleece_jogger',
      (soft || long) && (warm ? 'st_30_sand_loose_denim' : 'st_29_grey_baggy_denim'),
      short && (warm ? 'st_28_olive_nylon_jogger' : 'st_27_navy_fleece_jogger'),
      young && !soft && (warm ? 'st_23_stone_parachute_cargo' : 'st_22_charcoal_ripstop_cargo')
    ),
    shoes: slot(
      warm ? 'st_38_cream_court_sneakers' : 'starter_white_court_sneakers',
      young && (warm ? 'st_38_cream_court_sneakers' : 'st_31_black_chunky_runner'),
      mature && 'starter_black_penny_loafers'
    ),
  };
}

function streetRecipe(hiphop, { warm, short, long, athletic, soft, young, mature }) {
  const varsity = 'st_02_burgundy_varsity';
  const bomber = 'st_01_black_bomber';
  const hoodie = warm ? 'st_13_burgundy_wide_hoodie' : 'st_11_black_heavy_hoodie';
  const sweat = warm ? 'st_15_cream_sweatshirt' : 'st_14_charcoal_sweatshirt';
  const cargo = warm ? 'st_23_stone_parachute_cargo' : 'st_21_black_bauhaus_cargo';
  const denim = warm ? 'st_30_sand_loose_denim' : 'st_29_grey_baggy_denim';
  return {
    outer: slot(
      hiphop ? (warm ? varsity : 'st_03_olive_puffer') : warm ? 'st_05_navy_windbreaker' : bomber,
      long && 'st_04_charcoal_parka',
      long && warm && 'st_08_forest_overshirt',
      !long && (athletic || short) && (warm ? varsity : bomber),
      short && !athletic && (warm ? 'st_09_cognac_suede_trucker' : 'st_06_black_denim_jacket')
    ),
    top1: slot(
      hiphop ? hoodie : 'st_14_charcoal_sweatshirt',
      young && hoodie,
      young && warm && 'st_12_sage_boxy_hoodie',
      (soft || mature) && sweat,
      mature && !warm && 'st_20_navy_mohair_cardigan'
    ),
    top2: slot(
      warm ? 'st_18_sand_oversized_tee' : 'st_16_black_boxy_tee',
      !hiphop && young && 'layer_01_white_tee'
    ),
    bottom1: slot(
      hiphop || warm ? cargo : 'st_22_charcoal_ripstop_cargo',
      soft && cargo,
      !warm && (soft || young) && 'st_24_navy_renylon_cargo',
      short && (warm ? 'st_28_olive_nylon_jogger' : 'st_27_navy_fleece_jogger')
    ),
    bottom2: slot(
      'st_29_grey_baggy_denim',
      (soft || long || warm) && denim,
      (athletic || mature) && 'starter_selvedge_denim'
    ),
    shoes: slot(
      hiphop
        ? warm
          ? 'st_39_charcoal_combat_boots'
          : 'st_37_black_chunky_chelsea'
        : warm
          ? 'st_38_cream_court_sneakers'
          : 'st_31_black_chunky_runner',
      young && (warm ? 'st_38_cream_court_sneakers' : 'st_31_black_chunky_runner'),
      young && (warm ? 'st_39_charcoal_combat_boots' : 'st_31_black_chunky_runner'),
      mature && (warm ? 'st_39_charcoal_combat_boots' : 'st_37_black_chunky_chelsea')
    ),
  };
}

/** Curate one outer, two tops, two bottoms and shoes.
 * @param {StarterCapsuleOptions} [options]
 */
export function selectStarterCapsuleByStyle(options = {}) {
  const gender = normalizedLabel(options.gender) === 'female' ? 'female' : 'male';
  const { personalColor = 'autumn_warm' } = options;
  const style = normalizeStarterStyleKey(options.style);
  const warm = isWarmTone(personalColor);
  const { frame, heightBucket, ageBucket } = resolveStarterProfileBuckets(options);
  const long =
    frame === 'soft' ||
    heightBucket === 'tall' ||
    (ageBucket === 'mature' && heightBucket !== 'petite' && frame === 'balanced');
  const profile = {
    female: gender === 'female',
    warm,
    long,
    short: !long && (frame === 'slim' || heightBucket === 'petite'),
    athletic: frame === 'athletic',
    soft: frame === 'soft',
    young: ageBucket === 'young',
    mature: ageBucket === 'mature',
  };
  const recipe =
    style === 'relaxed_casual'
      ? relaxedRecipe(profile)
      : style === 'urban_street' || style === 'hiphop'
        ? streetRecipe(style === 'hiphop', profile)
        : refinedRecipe(style, profile);
  const seed = [style, gender, warm, frame, heightBucket, ageBucket].join('|');
  const useDefaults = frame === 'balanced' && heightBucket === 'regular' && ageBucket === 'mid';
  const seen = new Set();
  const casual = ['relaxed_casual', 'urban_street', 'hiphop'].includes(style);
  return Object.entries(recipe).flatMap(([name, { fallback, alternatives }]) => {
    const category = name.replace(/[12]$/, '');
    const available = (key) => {
      const item = HD_POOL_BY_KEY.get(key);
      return item?.category === category && !seen.has(key) &&
        (profile.female || !item.subcategory.includes('skirt'));
    };
    const choices = useDefaults ? [] : alternatives.filter(available);
    const index = hashProfile(seed + '|' + name) % (choices.length || 1);
    const key = choices[index] ?? (available(fallback) ? fallback : alternatives.find(available));
    const item = HD_POOL_BY_KEY.get(key) ?? [...HD_POOL_BY_KEY.values()].find((candidate) => {
      if (!available(candidate.key)) return false;
      if (casual) return candidate.formality === 'casual';
      if (style === 'minimal_daily') return candidate.formality !== 'formal';
      return candidate.formality !== 'casual';
    });
    if (!item) return [];
    seen.add(item.key);
    return { ...item, starter_style: style };
  });
}
