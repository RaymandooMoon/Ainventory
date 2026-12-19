/**
 * High-Resolution Editorial Starter Wardrobe Catalog & 6-Style Preset Curator
 * Covers the full spectrum from Business Casual & Formal Office to Minimal Daily,
 * Relaxed Casual, Urban Street, and Hip-Hop — using crisp 640x800 RGBA studio WebP
 * packshots (`starter-*.webp`, `layer-*.webp`, `st-*.webp`) with zero low-res smudges.
 */
import { LAYERED_10_CATALOG } from './layered10Catalog.ts';
import { LUXURY_STREET_CATALOG } from './luxuryStreetCatalog.ts';

export const STARTER_STYLE_PRESETS = Object.freeze([
  {
    key: 'business_casual',
    ko: '비즈니스 캐주얼',
    en: 'Business Casual',
    shortKo: '출근 · 스마트 데일리',
    shortEn: 'Smart Office & Daily',
    descKo: '블레이저와 셔츠, 울 슬랙스로 출근부터 모임까지 단정하게 입기 좋아요.',
    descEn: 'Tailored blazer, clean shirt, and wool slacks for workdays and dinners.',
    swatches: ['#6B7078', '#F2EFE9', '#2E3138'],
  },
  {
    key: 'formal_office',
    ko: '포멀 · 오피스',
    en: 'Formal Office',
    shortKo: '정장 · 격식 자리',
    shortEn: 'Tailored Suiting',
    descKo: '네이비 블레이저와 셔츠, 로퍼로 단정한 격식 룩을 갖춰요.',
    descEn: 'Midnight navy tailoring, crisp shirts, and calfskin loafers for formal settings.',
    swatches: ['#1D273B', '#F4F3EF', '#1A1A1D'],
  },
  {
    key: 'minimal_daily',
    ko: '미니멀 데일리',
    en: 'Minimal Daily',
    shortKo: '무채색 · 깔끔한 핏',
    shortEn: 'Clean Monochrome',
    descKo: '트렌치 코트와 캐시미어 니트, 와이드 슬랙스로 깔끔한 일상 룩을 꾸려요.',
    descEn: 'Clean coat, brushed cashmere knit, and wide wool trousers for everyday wear.',
    swatches: ['#C3AE92', '#D8CBB8', '#33363C'],
  },
  {
    key: 'relaxed_casual',
    ko: '편한 캐주얼',
    en: 'Relaxed Casual',
    shortKo: '주말 · 데님과 니트',
    shortEn: 'Weekend Denim & Knit',
    descKo: '트러커 자켓, 헤비 맨투맨, 셀비지 데님과 스니커즈로 편안하게 입기 좋아요.',
    descEn: 'Trucker jacket, heavyweight sweatshirt, selvedge denim, and court sneakers.',
    swatches: ['#2E4A6F', '#E2DCD0', '#70543E'],
  },
  {
    key: 'urban_street',
    ko: '어반 스트릿',
    en: 'Urban Street',
    shortKo: '오버핏 · 카고 · 러너',
    shortEn: 'Oversized & Cargo',
    descKo: 'MA-1 보머 자켓, 박시 티셔츠, 립스탑 카고 팬츠와 청키 러너 조합이에요.',
    descEn: 'Oversized bomber, boxy tee, ripstop cargos, and chunky runners.',
    swatches: ['#16171A', '#3D4148', '#5B634B'],
  },
  {
    key: 'hiphop',
    ko: '힙합',
    en: 'Hip-Hop',
    shortKo: '바시티 · 배기 · 하이탑',
    shortEn: 'Varsity, Baggy & High-Tops',
    descKo: '바시티 자켓과 오버핏 후드, 배기 데님, 워크 부츠로 존재감을 살려요.',
    descEn: 'Varsity jacket, heavy oversized hoodie, baggy denim, and chunky boots.',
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
    brand: 'THEORY',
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
    brand: 'SUITSUPPLY',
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
    brand: 'LEMAIRE',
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
    brand: 'COS',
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
    brand: 'SUNSPEL',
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
    brand: 'AURALEE',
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
    brand: 'TOTEME',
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
    brand: 'THEORY',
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
    brand: 'A.P.C.',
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
    brand: 'COS',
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
    brand: 'SUITSUPPLY',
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
    brand: 'LEMAIRE',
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
    brand: 'COMMON PROJECTS',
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
    brand: 'ALDEN',
    price: 490000,
    image_url: '/seed/starter-black-penny-loafers.webp',
  },
]);

export const STARTER_HD_NATIVE_HEX_MAP = Object.freeze(
  STARTER_HD_GARMENTS.reduce((acc, item) => {
    acc[item.image_url] = item.color_hex;
    return acc;
  }, {} as Record<string, string>)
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
export function normalizeStarterStyleKey(rawStyle: string|null|undefined): 'business_casual'|'formal_office'|'minimal_daily'|'relaxed_casual'|'urban_street'|'hiphop' {
  const token = String(rawStyle || '').trim().toLowerCase();
  return (STYLE_ALIAS_MAP as Readonly<Record<string, ReturnType<typeof normalizeStarterStyleKey>>>)[token] || 'business_casual';
}

export function getStarterStyleMeta(rawStyle: unknown) {
  const key = normalizeStarterStyleKey(rawStyle == null ? null : String(rawStyle));
  return STARTER_STYLE_PRESETS.find((s) => s.key === key) || STARTER_STYLE_PRESETS[0];
}

function isWarmTone(personalColor: string) {
  const pc = String(personalColor || '').toLowerCase();
  return pc.startsWith('spring') || pc.startsWith('autumn');
}

/**
 * Curated 6-piece capsule recipes per style (always 1 outer, 2 top, 2 bottom, 1 shoes)
 * adapted for gender (`male` | `female`) and warm vs cool personal-color undertone.
 */
function resolveStyleRecipeKeys(styleKey: string, gender: string, warm: boolean) {
  const isFemale = gender === 'female';

  switch (styleKey) {
    case 'formal_office':
      if (isFemale) {
        return [
          warm ? 'starter_grey_wool_blazer' : 'starter_navy_tailored_blazer',
          'starter_ivory_silk_blouse',
          'starter_white_poplin_shirt',
          'starter_charcoal_pleated_skirt',
          'starter_navy_dress_slacks',
          'starter_black_penny_loafers',
        ];
      }
      return [
        warm ? 'starter_grey_wool_blazer' : 'starter_navy_tailored_blazer',
        'starter_white_poplin_shirt',
        'layer_03_charcoal_mock',
        'starter_charcoal_slacks',
        'starter_navy_dress_slacks',
        'starter_black_penny_loafers',
      ];

    case 'minimal_daily':
      if (isFemale) {
        return [
          warm ? 'starter_beige_trench_coat' : 'layer_07_slate_blazer',
          'starter_oatmeal_cashmere_knit',
          'starter_ivory_silk_blouse',
          'starter_stone_wide_trousers',
          'starter_charcoal_slacks',
          'starter_white_court_sneakers',
        ];
      }
      return [
        warm ? 'layer_09_camel_overcoat' : 'layer_10_navy_chesterfield',
        'starter_oatmeal_cashmere_knit',
        'layer_01_white_tee',
        'starter_charcoal_slacks',
        'starter_stone_wide_trousers',
        'starter_white_court_sneakers',
      ];

    case 'relaxed_casual':
      return [
        warm ? 'st_09_cognac_suede_trucker' : 'st_06_black_denim_jacket',
        'st_15_cream_sweatshirt',
        warm ? 'starter_oatmeal_cashmere_knit' : 'starter_navy_pique_polo',
        'starter_selvedge_denim',
        warm ? 'st_30_sand_loose_denim' : 'st_28_olive_nylon_jogger',
        warm ? 'st_38_cream_court_sneakers' : 'starter_white_court_sneakers',
      ];

    case 'urban_street':
      return [
        warm ? 'st_05_navy_windbreaker' : 'st_01_black_bomber',
        'st_14_charcoal_sweatshirt',
        warm ? 'st_18_sand_oversized_tee' : 'st_16_black_boxy_tee',
        warm ? 'st_23_stone_parachute_cargo' : 'st_22_charcoal_ripstop_cargo',
        'st_29_grey_baggy_denim',
        warm ? 'st_40_ivory_web_sneakers' : 'st_31_black_chunky_runner',
      ];

    case 'hiphop':
      return [
        warm ? 'st_02_burgundy_varsity' : 'st_03_olive_puffer',
        warm ? 'st_13_burgundy_wide_hoodie' : 'st_11_black_heavy_hoodie',
        warm ? 'st_18_sand_oversized_tee' : 'st_16_black_boxy_tee',
        warm ? 'st_23_stone_parachute_cargo' : 'st_21_black_bauhaus_cargo',
        'st_29_grey_baggy_denim',
        warm ? 'st_36_wheat_nubuck_boots' : 'st_33_black_geobasket',
      ];

    case 'business_casual':
    default:
      if (isFemale) {
        return [
          warm ? 'starter_beige_trench_coat' : 'starter_grey_wool_blazer',
          'starter_ivory_silk_blouse',
          'starter_oatmeal_cashmere_knit',
          'starter_charcoal_slacks',
          'starter_charcoal_pleated_skirt',
          'starter_black_penny_loafers',
        ];
      }
      return [
        warm ? 'starter_grey_wool_blazer' : 'starter_navy_tailored_blazer',
        'starter_white_poplin_shirt',
        warm ? 'starter_oatmeal_cashmere_knit' : 'layer_02_sky_oxford',
        'starter_charcoal_slacks',
        warm ? 'starter_stone_wide_trousers' : 'starter_selvedge_denim',
        warm ? 'starter_white_court_sneakers' : 'starter_black_penny_loafers',
      ];
  }
}

/**
 * Curates a balanced 6-piece editorial starter capsule (1 outer, 2 top, 2 bottom, 1 shoes)
 * matched to chosen style preset, gender, and personal color tone.
 */
export function selectStarterCapsuleByStyle({
  style = 'business_casual',
  personalColor = 'autumn_warm',
  gender = 'male',
  ageGroup = '30s',
} = {}) {
  void ageGroup;
  const resolvedStyle = normalizeStarterStyleKey(style);
  const warm = isWarmTone(personalColor);
  const keys = resolveStyleRecipeKeys(resolvedStyle, gender, warm);

  const items = [];
  const seen = new Set();
  for (const key of keys) {
    const item = HD_POOL_BY_KEY.get(key);
    if (!item || seen.has(item.key)) continue;
    seen.add(item.key);
    items.push({ ...item, starter_style: resolvedStyle });
  }
  return items;
}
