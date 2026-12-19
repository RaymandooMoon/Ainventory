/**
 * src/shared/garmentColorSearch.ts
 * ---------------------------------------------------------------------------
 * Pure ESM color-family classifier, colorway compatibility guard, and
 * bilingual synonym-aware garment search matcher shared between client
 * Wardrobe/OutfitStudio search filters and server official product lookup.
 */
import type { GarmentRecord } from '../types/records.ts';

const COLOR_FAMILY_ALIASES = Object.freeze({
  black: [
    '제트블랙',
    '제트 블랙',
    '매트블랙',
    '매트 블랙',
    '검은색',
    '검정색',
    '까만색',
    '블랙',
    '검정',
    '까망',
    '흑색',
    '오닉스',
    'jet black',
    'matte black',
    'pitch black',
    'black',
    'obsidian',
    'onyx',
    'noir',
  ],
  white: [
    '오프화이트',
    '오프 화이트',
    '아이보리 화이트',
    '화이트',
    '아이보리',
    '크림색',
    '하얀색',
    '흰색',
    '하양',
    '백색',
    '순백',
    '크림',
    '에크루',
    '스노우',
    'off-white',
    'off white',
    'ivory white',
    'white',
    'ivory',
    'cream',
    'ecru',
    'snow',
    'chalk',
    'alabaster',
  ],
  gray: [
    '다크그레이',
    '다크 그레이',
    '라이트그레이',
    '라이트 그레이',
    '헤더그레이',
    '멜란지그레이',
    '차콜그레이',
    '차콜 그레이',
    '차콜',
    '그레이',
    '회색',
    '먹색',
    '쥐색',
    '멜란지',
    '슬레이트',
    '그라파이트',
    '실버',
    '은색',
    'dark gray',
    'dark grey',
    'light gray',
    'light grey',
    'charcoal',
    'graphite',
    'melange',
    'heather',
    'slate',
    'gray',
    'grey',
    'ash',
    'silver',
  ],
  navy: [
    '다크네이비',
    '다크 네이비',
    '미드나잇 블루',
    '네이비',
    '남색',
    '곤색',
    '인디고',
    '미드나잇',
    'dark navy',
    'midnight blue',
    'navy',
    'indigo',
    'midnight',
    'marine',
  ],
  blue: [
    '스카이블루',
    '스카이 블루',
    '로얄블루',
    '코발트블루',
    '파란색',
    '하늘색',
    '파랑',
    '블루',
    '소라색',
    '소라',
    '코발트',
    '연청',
    '중청',
    '진청',
    '청색',
    'sky blue',
    'royal blue',
    'cobalt blue',
    'light blue',
    'blue',
    'cobalt',
    'azure',
    'cyan',
  ],
  brown: [
    '다크브라운',
    '다크 브라운',
    '초콜릿 브라운',
    '갈색',
    '밤색',
    '브라운',
    '에스프레소',
    '초콜릿',
    '초코',
    '코코아',
    '카멜',
    '모카',
    '코냑',
    '토프',
    'dark brown',
    'chocolate',
    'espresso',
    'chestnut',
    'walnut',
    'brown',
    'cocoa',
    'camel',
    'mocha',
    'cognac',
    'taupe',
    'tan',
  ],
  beige: [
    '크림베이지',
    '연베이지',
    '누드 베이지',
    '누드베이지',
    '베이지',
    '오트밀',
    '샌드',
    '스톤',
    '누드',
    '스킨',
    '샴페인',
    'warm beige',
    'nude beige',
    'beige',
    'oatmeal',
    'sand',
    'stone',
    'nude',
    'champagne',
    'khaki beige',
  ],
  green: [
    '다크그린',
    '포레스트그린',
    '올리브그린',
    '초록색',
    '연두색',
    '초록',
    '녹색',
    '그린',
    '올리브',
    '카키',
    '민트',
    '세이지',
    '포레스트',
    '에메랄드',
    '국방색',
    'forest green',
    'olive green',
    'dark green',
    'emerald',
    'green',
    'olive',
    'khaki',
    'mint',
    'sage',
    'moss',
  ],
  red: [
    '빨간색',
    '붉은색',
    '빨강',
    '레드',
    '버건디',
    '와인',
    '크림슨',
    '마룬',
    '스칼렛',
    '다홍',
    'burgundy',
    'crimson',
    'scarlet',
    'maroon',
    'wine',
    'ruby',
    'red',
  ],
  pink: [
    '분홍색',
    '분홍',
    '핑크',
    '로즈',
    '코랄',
    '살구색',
    '살구',
    '피치',
    '마젠타',
    'magenta',
    'blush',
    'coral',
    'peach',
    'pink',
    'rose',
  ],
  orange: [
    '주황색',
    '주황',
    '오렌지',
    '테라코타',
    '러스트',
    'terracotta',
    'orange',
    'amber',
    'rust',
  ],
  yellow: [
    '노란색',
    '노랑',
    '옐로우',
    '옐로',
    '머스타드',
    '머스터드',
    '레몬',
    '버터',
    '골드',
    '금색',
    'mustard',
    'yellow',
    'butter',
    'lemon',
    'gold',
  ],
  purple: [
    '보라색',
    '연보라',
    '보라',
    '퍼플',
    '라벤더',
    '바이올렛',
    '플럼',
    '라일락',
    'lavender',
    'violet',
    'purple',
    'lilac',
    'plum',
  ],
});

const SORTED_COLOR_ALIAS_ENTRIES = Object.entries(COLOR_FAMILY_ALIASES)
  .flatMap(([family, aliases]) =>
    aliases.map((alias) => ({
      family,
      alias: alias.toLowerCase(),
      isAscii: /^[a-z0-9\s-]+$/i.test(alias),
    }))
  )
  .sort((a, b) => b.alias.length - a.alias.length);

const EXACT_COLOR_TOKEN_MAP = new Map();
for (const { family, alias } of SORTED_COLOR_ALIAS_ENTRIES) {
  const compact = alias.replace(/[\s_-]+/g, '');
  if (!EXACT_COLOR_TOKEN_MAP.has(alias)) EXACT_COLOR_TOKEN_MAP.set(alias, family);
  if (!EXACT_COLOR_TOKEN_MAP.has(compact)) EXACT_COLOR_TOKEN_MAP.set(compact, family);
}

const COLOR_FAMILY_ENGLISH_LABELS = Object.freeze({
  black: 'Black',
  white: 'White',
  gray: 'Gray',
  navy: 'Navy',
  blue: 'Blue',
  brown: 'Brown',
  beige: 'Beige',
  green: 'Green',
  red: 'Red',
  pink: 'Pink',
  orange: 'Orange',
  yellow: 'Yellow',
  purple: 'Purple',
});

const COMPATIBLE_COLOR_FAMILIES = Object.freeze({
  black: new Set(['black']),
  white: new Set(['white', 'beige']),
  gray: new Set(['gray']),
  navy: new Set(['navy', 'blue']),
  blue: new Set(['blue', 'navy']),
  brown: new Set(['brown', 'beige', 'orange']),
  beige: new Set(['beige', 'white', 'brown']),
  green: new Set(['green']),
  red: new Set(['red', 'pink']),
  pink: new Set(['pink', 'red']),
  orange: new Set(['orange', 'brown', 'yellow']),
  yellow: new Set(['yellow', 'orange', 'beige']),
  purple: new Set(['purple', 'pink']),
});

const GARMENT_SYNONYM_GROUPS = Object.freeze([
  [
    '목폴라',
    '폴라티',
    '폴라넥',
    '폴라',
    '터틀넥',
    '터틀',
    '하이넥',
    '모크넥',
    '반폴라',
    '하프넥',
    'turtleneck',
    'turtle',
    'mock',
    'mock neck',
    'high neck',
    'rollneck',
  ],
  ['맨투맨', '스웨트셔츠', '스웻셔츠', 'sweatshirt'],
  ['후드티', '후드', '후디', 'hoodie', 'hood'],
  ['반팔티', '반팔', '티셔츠', '라운드티', '라운드넥', '크루넥', 'tshirt', 't-shirt', 'tee', 'crew'],
  ['브이넥', 'v넥', 'v-neck', 'vneck'],
  ['니트', '스웨터', '풀오버', 'knit', 'sweater', 'pullover'],
  ['가디건', '카디건', 'cardigan'],
  ['셔츠', '남방', '와이셔츠', '옥스포드', 'shirt', 'oxford'],
  ['청바지', '데님', '진', 'jeans', 'denim'],
  ['슬랙스', '정장바지', '트라우저', 'slacks', 'trousers', 'dress pants'],
  ['면바지', '치노팬츠', '치노', 'chinos', 'chino'],
  ['트레이닝', '조거', '스웻팬츠', '스웨트팬츠', '추리닝', 'jogger', 'sweatpants', 'track pants'],
  ['반바지', '쇼츠', '숏팬츠', 'shorts'],
  ['자켓', '재킷', '점퍼', '블루종', 'jacket', 'blouson', 'jumper'],
  ['블레이저', '마이', 'blazer'],
  ['코트', '트렌치', '오버코트', 'coat', 'trench', 'overcoat'],
  ['패딩', '다운', '푸퍼', 'padding', 'down', 'puffer'],
  ['운동화', '스니커즈', '러닝화', 'sneakers', 'trainers'],
  ['구두', '로퍼', '더비', 'loafer', 'derby', 'dress shoes'],
  ['부츠', '워커', 'boots'],
  ['가방', '백', '토트백', '크로스백', '숄더백', '백팩', 'bag', 'tote', 'crossbody', 'backpack'],
  ['원피스', '드레스', 'onepiece', 'dress'],
  ['치마', '스커트', 'skirt'],
  ['양말', '삭스', 'socks'],
  ['속옷', '언더웨어', '팬티', '드로즈', '박서', 'underwear', 'boxer', 'briefs'],
]);

function escapeRegExp(str: string) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsAlias(textLower: string, alias: string, isAscii: boolean) {
  if (!textLower || !alias) return false;
  if (isAscii) {
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(alias)}(?:$|[^a-z0-9])`, 'i');
    return re.test(textLower);
  }
  return textLower.includes(alias);
}

/**
 * Classifies a 6-digit hex color string into a canonical apparel color family.
 * @param {string | null | undefined} hex
 * @returns {string | null}
 */
export function classifyColorFromHex(hex: string|null|undefined): string|null {
  const raw = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return null;
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));

  let h = 0;
  if (delta > 0) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;

  if (l <= 0.14) {
    if (s >= 0.35 && h >= 195 && h <= 255) return 'navy';
    return 'black';
  }
  if (s <= 0.13 || delta <= 0.085) {
    if (l <= 0.22) return 'black';
    if (l >= 0.85) return 'white';
    return 'gray';
  }
  if (l >= 0.89 && s <= 0.45 && h >= 20 && h <= 65) {
    return 'white';
  }
  if (l >= 0.72 && s <= 0.42 && h >= 20 && h <= 58) {
    return 'beige';
  }
  if (h >= 195 && h <= 255) {
    return l <= 0.32 ? 'navy' : 'blue';
  }
  if (h >= 70 && h <= 170) return 'green';
  if (h > 170 && h < 195) return 'blue';
  if (h >= 255 && h <= 305) return 'purple';
  if (h > 305 && h <= 345) return l <= 0.36 ? 'red' : 'pink';
  if (h >= 12 && h < 45) {
    if (l <= 0.48) return 'brown';
    return s >= 0.55 ? 'orange' : 'beige';
  }
  if (h >= 45 && h < 70) {
    if (l <= 0.42) return 'brown';
    return s >= 0.45 ? 'yellow' : 'beige';
  }
  if (l >= 0.68) return 'pink';
  return 'red';
}

/**
 * Classifies a garment's primary color family from its explicit color name
 * (preferred) or hex fallback.
 * @param {string | null | undefined} colorName
 * @param {string | null | undefined} [colorHex]
 * @returns {string | null}
 */
export function classifyColorFamily(colorName: string|null|undefined, colorHex: string|null|undefined = ''): string|null {
  const lower = String(colorName || '').trim().toLowerCase();
  if (lower) {
    for (const { family, alias, isAscii } of SORTED_COLOR_ALIAS_ENTRIES) {
      if (containsAlias(lower, alias, isAscii)) {
        return family;
      }
    }
  }
  return classifyColorFromHex(colorHex);
}

/**
 * Extracts a color family if the given text (e.g. a product title) clearly
 * names a color. Returns null if no color word is present.
 * @param {string | null | undefined} text
 * @returns {string | null}
 */
export function detectColorFamilyInText(text: string|null|undefined): string|null {
  const lower = String(text || '').trim().toLowerCase();
  if (!lower) return null;
  for (const { family, alias, isAscii } of SORTED_COLOR_ALIAS_ENTRIES) {
    if (containsAlias(lower, alias, isAscii)) {
      return family;
    }
  }
  return null;
}

/**
 * Checks whether a candidate colorway is compatible with the expected garment
 * color family. Prevents black-vs-white or opposite-colorway mismatches during
 * official product search.
 * @param {string | null | undefined} expectedFamily
 * @param {string | null | undefined} candidateFamily
 * @param {{ candidateText?: string }} [options]
 * @returns {boolean}
 */
export function areColorFamiliesCompatible(expectedFamily: string|null|undefined, candidateFamily: string|null|undefined, options: { candidateText?: string; } = {}): boolean {
  const expected = String(expectedFamily || '').trim().toLowerCase();
  const candidate = String(candidateFamily || '').trim().toLowerCase();
  if (!expected || !candidate) return true;
  if (expected === candidate) return true;

  const allowed = (COMPATIBLE_COLOR_FAMILIES as Readonly<Record<string, ReadonlySet<string>>>)[expected];
  if (allowed && allowed.has(candidate)) return true;

  // Allow charcoal/dark-gray labels only when searching for black (never white/ivory)
  if (expected === 'black' && candidate === 'gray') {
    const candidateText = String(options?.candidateText || '').toLowerCase();
    if (/차콜|먹색|다크\s*그레이|charcoal|dark\s*gr[ae]y|graphite|onyx/i.test(candidateText)) {
      return true;
    }
  }
  return false;
}

/**
 * Appends color keyword to an official web search seed when not already present,
 * ensuring multi-colorway SKUs resolve to the garment's actual colorway.
 * @param {string} searchSeed
 * @param {string | null | undefined} colorName
 * @returns {string}
 */
export function ensureColorInSearchSeed(searchSeed: string, colorName: string|null|undefined): string {
  const seed = String(searchSeed || '').trim();
  const cleanColor = String(colorName || '').trim();
  if (!seed || !cleanColor) return seed;

  const expectedFamily = classifyColorFamily(cleanColor);
  if (!expectedFamily) {
    return seed.toLowerCase().includes(cleanColor.toLowerCase())
      ? seed
      : `${seed} ${cleanColor}`.trim().slice(0, 180);
  }

  const seedFamily = detectColorFamilyInText(seed);
  if (seedFamily === expectedFamily) {
    return seed;
  }

  const enLabel = (COLOR_FAMILY_ENGLISH_LABELS as Readonly<Record<string, string>>)[expectedFamily] || '';
  const hasHangulSeed = /[\uAC00-\uD7A3]/.test(seed);
  const colorToken = hasHangulSeed ? cleanColor : enLabel || cleanColor;
  return `${seed} ${colorToken}`.trim().slice(0, 180);
}

/**
 * Strips common Korean particle suffixes from a single search token
 * (e.g. "검은색의", "목폴라가" -> "검은색", "목폴라") for color-token detection.
 */
function stripTrailingKoreanColorSuffix(token: string) {
  return String(token || '')
    .trim()
    .toLowerCase()
    .replace(/(?:계열|컬러|색상|색감)$/i, '');
}

/**
 * Resolves a single search token to a canonical color family if the token itself
 * represents a color word (e.g. "검은색", "블랙", "black", "흰색", "화이트").
 * @param {string} rawToken
 * @returns {string | null}
 */
export function resolveColorQueryToken(rawToken: string): string|null {
  const token = String(rawToken || '').trim().toLowerCase();
  if (!token) return null;
  const compact = token.replace(/[\s_-]+/g, '');
  if (EXACT_COLOR_TOKEN_MAP.has(token)) return EXACT_COLOR_TOKEN_MAP.get(token);
  if (EXACT_COLOR_TOKEN_MAP.has(compact)) return EXACT_COLOR_TOKEN_MAP.get(compact);

  const stripped = stripTrailingKoreanColorSuffix(compact);
  if (stripped && stripped !== compact && EXACT_COLOR_TOKEN_MAP.has(stripped)) {
    return EXACT_COLOR_TOKEN_MAP.get(stripped);
  }
  return null;
}

function expandGarmentSynonyms(token: string) {
  const lower = String(token || '').trim().toLowerCase();
  if (!lower) return [];
  const expanded = new Set([lower]);
  for (const group of GARMENT_SYNONYM_GROUPS) {
    if (group.some((term) => term === lower || (lower.length >= 2 && term.includes(lower)))) {
      for (const term of group) expanded.add(term);
    }
  }
  return Array.from(expanded);
}

function parseDetailsNeckline(garment: GarmentRecord) {
  if (!garment) return '';
  if (garment.garment_details && typeof garment.garment_details === 'object') {
    return String(garment.garment_details.neckline || '');
  }
  if (typeof garment.garment_details_json === 'string' && garment.garment_details_json.trim()) {
    try {
      const parsed = JSON.parse(garment.garment_details_json);
      return String(parsed?.neckline || '');
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * Evaluates whether a garment matches a user's search query in WardrobeView or
 * OutfitStudioView.
 *
 * Key guarantees:
 * - Multi-word Korean/English queries ("검은색 목폴라", "black turtleneck") use
 *   per-token AND matching with apparel synonym expansion (목폴라 <-> 터틀넥/turtle).
 * - Explicit color tokens strictly check the garment's PRIMARY color (`color_name`
 *   + `color_hex`), preventing a white garment from matching a black search query.
 *
 * @param {Record<string, any>} garment
 * @param {string} rawQuery
 * @param {{ localizedName?: string, localizedBrand?: string, localizedColor?: string }} [localized]
 * @returns {boolean}
 */
export function matchesGarmentSearchQuery(garment: Record<string,any>, rawQuery: string, localized: { localizedName?: string; localizedBrand?: string; localizedColor?: string; } = {}): boolean {
  const cleanQuery = String(rawQuery || '').trim().toLowerCase();
  if (!cleanQuery) return true;
  if (!garment || typeof garment !== 'object') return false;

  const tokens = cleanQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const garmentColorFamily =
    classifyColorFamily(garment.color_name, garment.color_hex) ||
    detectColorFamilyInText(garment.name);
  const rawColorText = [garment.color_name, localized.localizedColor]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const nonColorHaystack = [
    garment.name,
    garment.name_en,
    localized.localizedName,
    garment.brand,
    localized.localizedBrand,
    garment.subcategory,
    garment.category,
    garment.fabric,
    garment.memo,
    garment.notes,
    garment.owner_display_name,
    parseDetailsNeckline(garment),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const fullHaystack = `${nonColorHaystack} ${rawColorText}`.trim();

  for (const token of tokens) {
    const tokenColorFamily = resolveColorQueryToken(token);
    if (tokenColorFamily) {
      // Strict primary-color matching: never surface white items when querying black
      if (garmentColorFamily) {
        if (garmentColorFamily === tokenColorFamily) {
          continue;
        }
        // Only allow exact substring match inside the garment's own color_name field
        if (rawColorText.includes(token)) {
          continue;
        }
        return false;
      }
      if (!rawColorText.includes(token)) {
        return false;
      }
      continue;
    }

    const synonyms = expandGarmentSynonyms(token);
    const matched = synonyms.some((syn) => fullHaystack.includes(syn));
    if (!matched) {
      return false;
    }
  }

  return true;
}
