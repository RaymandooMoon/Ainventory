import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { ACCESSORY_JEWELRY_CATALOG } from '../../src/shared/accessoryJewelryCatalog.js';
import { LAYERED_10_CATALOG } from '../../src/shared/layered10Catalog.js';
import { LUXURY_STREET_CATALOG } from '../../src/shared/luxuryStreetCatalog.js';
import { SEASONAL_120_CATALOG } from '../../src/shared/seasonal120Catalog.js';
import { STARTER_HD_GARMENTS } from '../../src/shared/starterStyleCatalog.js';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

export const HANGUL_REGEX = /[\uAC00-\uD7A3\u3131-\u318E]/;

export const FORBIDDEN_COPY_REGEX =
  /혁신적|압도적|차세대|누끼|파편화된|원천\s*차단|seamless|revolutionary|effortlessly|delve|tapestry/i;

export const readRepoFile = (relPath: string): string =>
  fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');

export function createSqliteAsyncAdapter() {
  const raw = new DatabaseSync(':memory:');
  return {
    dialect: 'sqlite',
    async exec(sql: string) {
      raw.exec(sql);
    },
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      return {
        async get(...params: SQLInputValue[]) {
          return stmt.get(...params);
        },
        async all(...params: SQLInputValue[]) {
          return stmt.all(...params);
        },
        async run(...params: SQLInputValue[]) {
          return stmt.run(...params);
        },
      };
    },
    close() {
      raw.close();
    },
  };
}

export function makeGarment(overrides: Record<string, any> = {}) {
  return {
    id: 1,
    name: '테스트 아이템',
    name_en: 'Test Item',
    category: 'top',
    subcategory: 'sweater',
    fabric: 'cotton',
    color_name: '네이비',
    color_hex: '#1E3A5F',
    min_temp: 0,
    max_temp: 20,
    water_resistant: 0,
    formality: 'casual',
    style_mood: 'casual',
    fit: 'regular',
    thickness: 'medium',
    brand: 'Ainventory',
    wear_count: 1,
    status: 'active',
    ...overrides,
  };
}

export const WHITE_SHIRT = {
  id: 101,
  name: '화이트 옥스퍼드 셔츠',
  category: 'top',
  subcategory: 'shirt',
  colorName: 'white',
  colorHex: '#F7F7F5',
  fabric: 'cotton',
};

export const CHARCOAL_PANTS = {
  id: 202,
  name: '차콜 와이드 코듀로이 팬츠',
  category: 'bottom',
  subcategory: 'trousers',
  colorName: 'charcoal',
  colorHex: '#3B3D42',
  fabric: 'corduroy',
};

export const WHITE_SNEAKERS = {
  id: 303,
  name: '화이트 레더 스니커즈',
  category: 'shoes',
  subcategory: 'sneakers',
  colorName: 'white',
  colorHex: '#F5F5F7',
  fabric: 'leather',
};

export const NAVY_BLAZER = {
  id: 404,
  name: '네이비 울 블레이저',
  category: 'outer',
  subcategory: 'blazer',
  colorName: 'navy',
  colorHex: '#1F2A44',
  fabric: 'wool',
};

export const EXPLANATION_SLOTS = {
  outer: {
    id: 101,
    name: '블랙 숏 패딩',
    name_en: 'Black Short Puffer',
    category: 'outer',
    color_name: '블랙',
    color_hex: '#1c1c1e',
    fabric: 'down',
    season: '겨울',
    fit: 'relaxed',
    water_resistant: 1,
    wear_count: 2,
  },
  top: {
    id: 102,
    name: '아이보리 울 니트',
    name_en: 'Ivory Wool Knit',
    category: 'top',
    color_name: '아이보리',
    color_hex: '#f5f2eb',
    fabric: 'wool',
    season: '겨울',
    fit: 'regular',
    wear_count: 1,
  },
  bottom: {
    id: 103,
    name: '차콜 와이드 슬랙스',
    name_en: 'Charcoal Wide Slacks',
    category: 'bottom',
    color_name: '차콜',
    color_hex: '#3f3f46',
    fabric: 'wool',
    season: '겨울',
    fit: 'wide',
    wear_count: 4,
  },
  shoes: {
    id: 104,
    name: '블랙 레더 더비',
    name_en: 'Black Leather Derby',
    category: 'shoes',
    color_name: '블랙',
    color_hex: '#18181b',
    fabric: 'leather',
    season: '사계절',
    wear_count: 3,
  },
};

export const COLD_WEATHER = {
  avgTemp: 2,
  tempMin: -2,
  tempMax: 6,
  isRainy: false,
  isSnowy: false,
  isWindy: true,
  precipProb: 10,
};

export function buildColdwaveCloset() {
  return [
    makeGarment({ id: 101, name: '구스다운 헤비 롱 패딩', name_en: 'Heavy Goose Down Long Padding', category: 'outer', subcategory: 'long_padding', slot_key: 'outer', fabric: 'down', color_name: '블랙', color_hex: '#16171A', min_temp: -25, max_temp: 4, thickness: 'thick' }),
    makeGarment({ id: 102, name: '카멜 트렌치 코트', category: 'outer', subcategory: 'trench_coat', slot_key: 'outer', color_name: '카멜', color_hex: '#C19A6B', min_temp: 6, max_temp: 18, thickness: 'thin' }),
    makeGarment({ id: 103, name: '라이트 윈드브레이커', category: 'outer', subcategory: 'windbreaker', slot_key: 'outer', fabric: 'nylon', color_name: '그레이', color_hex: '#7A7E85', min_temp: 8, max_temp: 20, thickness: 'thin' }),
    makeGarment({ id: 104, name: '린넨 블레이저', category: 'outer', subcategory: 'blazer', slot_key: 'outer_mid', fabric: 'linen', color_name: '베이지', color_hex: '#D4C3A3', min_temp: 12, max_temp: 24, thickness: 'thin' }),
    makeGarment({ id: 201, name: '아이보리 캐시미어 터틀넥', category: 'top', subcategory: 'turtleneck', color_name: '아이보리', color_hex: '#F3EEE5', fabric: 'cashmere', min_temp: -22, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 202, name: '헤더 그레이 헤비 니트', category: 'top', subcategory: 'sweater', color_name: '그레이', color_hex: '#92969E', fabric: 'wool', min_temp: -22, max_temp: 12, thickness: 'thick' }),
    makeGarment({ id: 203, name: '버건디 헤비웨이트 후드', category: 'top', subcategory: 'hoodie', color_name: '버건디', color_hex: '#5E202B', fabric: 'fleece', min_temp: -22, max_temp: 14, thickness: 'thick' }),
    makeGarment({ id: 204, name: '오트밀 울 브이넥 스웨터', category: 'top', subcategory: 'sweater', color_name: '오트밀', color_hex: '#DDD2C0', fabric: 'wool', min_temp: -22, max_temp: 12, thickness: 'thick' }),
    makeGarment({ id: 301, name: '다크 인디고 셀비지 데님', category: 'bottom', subcategory: 'jeans', color_name: '인디고', color_hex: '#22314A', fabric: 'denim', min_temp: -22, max_temp: 18, thickness: 'thick' }),
    makeGarment({ id: 302, name: '차콜 울 플란넬 슬랙스', category: 'bottom', subcategory: 'slacks', color_name: '차콜', color_hex: '#36393F', fabric: 'wool', min_temp: -22, max_temp: 15, thickness: 'thick' }),
    makeGarment({ id: 303, name: '올리브 헤비 카고 팬츠', category: 'bottom', subcategory: 'cargo', color_name: '올리브', color_hex: '#4F5741', min_temp: -22, max_temp: 16, thickness: 'thick' }),
    makeGarment({ id: 304, name: '에크루 코듀로이 와이드 팬츠', category: 'bottom', subcategory: 'chino', color_name: '아이보리', color_hex: '#E6DEC8', fabric: 'corduroy', min_temp: -22, max_temp: 15, thickness: 'thick' }),
    makeGarment({ id: 401, name: '블랙 첼시 워커 부츠', category: 'shoes', subcategory: 'chelsea_boots', color_name: '블랙', color_hex: '#191A1D', fabric: 'leather', min_temp: -25, max_temp: 16, thickness: 'thick' }),
    makeGarment({ id: 402, name: '탄 누벅 워크 부츠', category: 'shoes', subcategory: 'combat_boots', color_name: '브라운', color_hex: '#8C6239', fabric: 'leather', min_temp: -25, max_temp: 16, thickness: 'thick' }),
    makeGarment({ id: 403, name: '그레이 스웨이드 러너 스니커즈', category: 'shoes', subcategory: 'sneakers', color_name: '그레이', color_hex: '#7C8088', fabric: 'suede', min_temp: -20, max_temp: 22 }),
    makeGarment({ id: 501, name: '블랙 나일론 슬링백', category: 'accessory', subcategory: 'crossbody', color_name: '블랙', color_hex: '#1B1C20', min_temp: -30, max_temp: 35 }),
    makeGarment({ id: 502, name: '올리브 캔버스 토트백', category: 'accessory', subcategory: 'tote', color_name: '올리브', color_hex: '#555E47', min_temp: -30, max_temp: 35 }),
    makeGarment({ id: 601, name: '차콜 울 리브드 비니', category: 'headwear', subcategory: 'beanie', color_name: '차콜', color_hex: '#313338', min_temp: -25, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 602, name: '네이비 캐시미어 비니', category: 'headwear', subcategory: 'beanie', color_name: '네이비', color_hex: '#1F2C44', min_temp: -25, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 701, name: '그레이 울 머플러', category: 'neckwear', subcategory: 'scarf', color_name: '그레이', color_hex: '#8C9096', min_temp: -25, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 702, name: '버건디 니트 넥워머', category: 'neckwear', subcategory: 'scarf', color_name: '버건디', color_hex: '#64242F', min_temp: -25, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 801, name: '블랙 레더 장갑', category: 'gloves', subcategory: 'leather_gloves', color_name: '블랙', color_hex: '#191A1D', min_temp: -25, max_temp: 6, thickness: 'thick' }),
    makeGarment({ id: 802, name: '차콜 울 장갑', category: 'gloves', subcategory: 'gloves', color_name: '차콜', color_hex: '#34363C', min_temp: -25, max_temp: 6, thickness: 'thick' }),
    makeGarment({ id: 901, name: '화이트 두꺼운 울 양말', category: 'socks', subcategory: 'socks', color_name: '화이트', color_hex: '#F2F2F2', min_temp: -25, max_temp: 15, thickness: 'thick' }),
    makeGarment({ id: 902, name: '차콜 립 울 양말', category: 'socks', subcategory: 'socks', color_name: '차콜', color_hex: '#3A3C42', min_temp: -25, max_temp: 15, thickness: 'thick' }),
    makeGarment({ id: 951, name: '블랙 히트텍 이너', category: 'underwear', subcategory: 'thermal', color_name: '블랙', color_hex: '#1A1B1E', min_temp: -25, max_temp: 10 }),
    makeGarment({ id: 952, name: '그레이 히트텍 이너', category: 'underwear', subcategory: 'thermal', color_name: '그레이', color_hex: '#777B82', min_temp: -25, max_temp: 10 }),
  ];
}

export function makeDirectorCandidates(prefix: 'C' | 'D', baseItemId: number) {
  return [1, 2, 3, 4].map((idx) => {
    const outer = { id: baseItemId + idx, name: `Outer ${idx}`, color_name: '블랙', fabric: 'nylon', wear_count: idx };
    const top = { id: baseItemId + 10 + idx, name: `Top ${idx}`, color_name: '아이보리', fabric: 'cotton', wear_count: idx };
    const bottom = { id: baseItemId + 20 + idx, name: `Bottom ${idx}`, color_name: '차콜', fabric: 'denim', wear_count: idx };
    return {
      candidateId: `${prefix}${idx}`,
      lookId: prefix === 'C' ? 'commute' : 'daily',
      presetKey: prefix === 'C' ? 'street' : 'hiphop',
      coreSig: `${outer.id}-${top.id}`,
      fullSig: `${outer.id}-${top.id}-${bottom.id}`,
      ensembleScore: 95 - idx * 2,
      avgWear: idx,
      items: [outer, top, bottom],
      loadoutBySlot: { outer, top, bottom },
    };
  });
}

export function extractDbSeedKoreanStrings() {
  const source = readRepoFile('server/db.js');
  const extractField = (field: string) =>
    [...source.matchAll(new RegExp(`\\b${field}:\\s*(['"])((?:\\\\.|(?!\\1).)*)\\1`, 'g'))].map((m) => m[2]);
  const tuples = [
    ...source.matchAll(
      /\[\s*'(?:husband|wife|sample)'\s*,\s*'([^']+)'\s*,\s*'[^']+'\s*,\s*'[^']+'\s*,\s*'([^']+)'\s*,\s*'#[0-9A-Fa-f]{6}'[\s\S]*?'\/seed\/[^']+'\s*,\s*'([^']+)'\s*,/g
    ),
  ];
  const uniqueKo = (vals: string[]) => [...new Set(vals.map((v) => v.trim()).filter((v) => HANGUL_REGEX.test(v)))];
  return {
    names: uniqueKo([...extractField('name'), ...tuples.map((t) => t[1])]),
    colors: uniqueKo([...extractField('color_name'), ...tuples.map((t) => t[2])]),
    notes: uniqueKo([...extractField('notes'), ...tuples.map((t) => t[3])]),
  };
}

export const SEEDED_CATALOG_GARMENTS = [
  ...STARTER_HD_GARMENTS,
  ...LAYERED_10_CATALOG,
  ...LUXURY_STREET_CATALOG,
  ...SEASONAL_120_CATALOG,
  ...ACCESSORY_JEWELRY_CATALOG,
];

export const STANDALONE_SAMPLE_URLS = [
  '/seed/cyber-black-moto-jacket.webp',
  '/seed/cyber-black-belted-pleated-skirt.webp',
  '/seed/cyber-black-pleated-skirt.webp',
  '/seed/cyber-black-sheer-stockings.webp',
  '/seed/cyber-black-overknee-stockings.webp',
  '/seed/cyber-black-combat-boots.webp',
  '/seed/cyber-black-platform-walker-boots.webp',
  '/seed/cyber-silver-chain-choker.webp',
  ...SEASONAL_120_CATALOG.map((i) => i.image_url),
  ...ACCESSORY_JEWELRY_CATALOG.map((i) => i.image_url),
  ...LAYERED_10_CATALOG.map((i) => i.image_url),
  ...LUXURY_STREET_CATALOG.map((i) => i.image_url),
];

export const SERVER_SAMPLE_URLS = [
  ...STANDALONE_SAMPLE_URLS,
  '/seed/studio-hiphop-boxer-briefs.webp',
  '/seed/studio-check-boxers.webp',
  '/seed/studio-seamless-nude-set.webp',
  '/seed/studio-black-lace-set.webp',
  '/seed/studio-street-crew-socks.webp',
  '/seed/studio-sheer-dress-socks.webp',
  '/seed/s4-summer-dress-linen.webp',
  '/seed/studio-nubra.webp',
  '/seed/studio-thong.webp',
];
