import crypto from 'node:crypto';
import fs from 'node:fs';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCESSORY_JEWELRY_BY_SUBCATEGORY,
  inferBagCarrySpec,
  resolveManifestSlotAndGlb,
} from '../src/shared/garmentTaxonomy.js';
import { LAYERED_10_CATALOG } from '../src/shared/layered10Catalog.js';
import { LUXURY_STREET_CATALOG } from '../src/shared/luxuryStreetCatalog.js';
import { refreshSampleClosetBrandsAndArtwork } from './sampleClosetRefresh.js';
import { isSampleGarmentUnworn } from '../src/shared/sampleWearRule.js';
import { SEASONAL_120_CATALOG } from '../src/shared/seasonal120Catalog.js';
import { createDatabaseAdapter } from './dbAdapter.js';
import {
  SITE_DEMO_ROLE_CODE,
  SITE_DEMO_USERNAME,
  assignUserRole,
  ensureRbacSchemaAndSeeds,
} from './rbac.js';
import { ensureClosetSchemaAndBackfill } from './closetService.js';
import {
  deleteGarmentLifeEventsForClosets,
  ensureGarmentLifeEventTable,
} from './garmentLifeEventService.js';
import { ensureGarmentChangeTable } from './garmentChangeHistoryService.js';
import { ensurePickupTables } from './pickupService.js';
import { createStorageAdapter } from './storageAdapter.js';
import {
  generateStatisticalWardrobeForUser,
  getStudioSeedImageForGarment,
  seedWardrobeBenchmarks,
} from './wardrobeStatsAndGenerator.js';

const SITE_DEMO_LOCKED_HASH = '!locked_site_demo_secret_unset!';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const OUTBOX_DIR = path.join(DATA_DIR, 'outbox');
export const DB_PATH = process.env.AINVENTORY_DB_PATH
  ? path.resolve(process.env.AINVENTORY_DB_PATH)
  : path.join(DATA_DIR, 'ainventory.db');

const MAX_PASSWORD_LENGTH = 256;

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(OUTBOX_DIR, { recursive: true });

export const storage = createStorageAdapter({
  uploadsDir: UPLOADS_DIR,
  vtonCacheDir: path.join(DATA_DIR, 'vton-cache'),
  privateBucket: process.env.GCS_PRIVATE_BUCKET || '',
  scratchBucket: process.env.GCS_SCRATCH_BUCKET || '',
});

const { db, driver, dialect, closeAndFlush } = await createDatabaseAdapter({
  databaseUrl: process.env.DATABASE_URL || '',
  dbPath: DB_PATH,
  forceSqlJs: Boolean(process.env.FORCE_SQLJS),
});

export const SQLITE_DRIVER = driver;
export const DB_DIALECT = dialect;
export function closeAndFlushDatabase() {
  closeAndFlush();
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const raw = typeof password === 'string' ? password : String(password ?? '');
  if (!raw || raw.length > MAX_PASSWORD_LENGTH) {
    throw new RangeError(`Password must be between 1 and ${MAX_PASSWORD_LENGTH} characters`);
  }
  const hash = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

const scryptAsync = promisify(crypto.scrypt);

function parsePasswordHash(password, stored) {
  if (typeof password !== 'string' || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return false;
  }
  if (!stored || typeof stored !== 'string' || !stored.includes(':')) {
    return false;
  }
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHash] = parts;
  if (!salt || !originalHash || originalHash.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(originalHash)) {
    return false;
  }
  return { salt, expected: Buffer.from(originalHash, 'hex') };
}

function matchesPasswordHash(actual, expected) {
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function verifyPassword(password, stored) {
  const parsed = parsePasswordHash(password, stored);
  if (!parsed) return false;
  return matchesPasswordHash(crypto.scryptSync(password, parsed.salt, 64), parsed.expected);
}

export async function verifyPasswordAsync(password, stored) {
  const parsed = parsePasswordHash(password, stored);
  if (!parsed) return false;
  return matchesPasswordHash(await scryptAsync(password, parsed.salt, 64), parsed.expected);
}

export function computeVerificationHash(username, email, verifiedAt) {
  return crypto
    .createHash('sha256')
    .update(`ainventory-verify:${username}:${email || ''}:${verifiedAt}`)
    .digest('hex');
}

function shouldSeedDemoAccounts(forceReset = false) {
  return (
    Boolean(forceReset) ||
    process.env.NODE_ENV !== 'production' ||
    process.env.SEED_DEMO_DATA === 'true'
  );
}

const SUBCATEGORY_MATERIAL_SEED_ALIASES = Object.freeze({
  umbrella: ['umbrella'],
  watch: ['watch'],
  gloves: ['gloves', 'leather_gloves', 'mittens'],
  eyewear: ['eyewear', 'sunglasses', 'glasses'],
  headwear: ['headwear', 'cap', 'hat', 'beanie', 'beret', 'bucket_hat'],
  neckwear: ['neckwear', 'scarf', 'muffler', 'tie', 'necktie'],
  belt: ['belt'],
  bag: ['bag', 'tote', 'crossbody', 'briefcase', 'backpack', 'messenger', 'clutch', 'duffel', 'hobo'],
  tote: ['tote'],
  briefcase: ['briefcase'],
  backpack: ['backpack'],
  messenger: ['messenger'],
  clutch: ['clutch'],
  duffel: ['duffel'],
  hobo: ['hobo'],
  earring: ['earring'],
  necklace: ['necklace'],
  bracelet: ['bracelet'],
  ring: ['ring'],
  brooch: ['brooch'],
});

/**
 * Requirement #6: Whenever any newly created category or body-part sub-slot
 * has zero existing items in a closet, automatically seed 5 studio items
 * differentiated by material (leather, fabric, wool, cashmere, gold, silver, bronze, etc.).
 */
export async function ensureNewSubcategoryMaterialSeeds(closetOwner = 'sample') {
  if (!closetOwner || closetOwner === 'all') return 0;

  const existingRows = await db
    .prepare('SELECT category, subcategory, image_url FROM garments WHERE closet_owner = ?')
    .all(closetOwner);
  const existingUrls = new Set(existingRows.map((r) => r.image_url));

  const today = new Date();
  const fmtDate = (daysAgo) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const insertSeed = db.prepare(`
    INSERT INTO garments (
      closet_owner, name, category, subcategory, color_name, color_hex,
      seasons, min_temp, max_temp, water_resistant, formality,
      brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
      fabric, slot_key, base_glb, physics_preset, custom_texture, has_strap, bag_carry_style
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, '샘플 체험용 캡슐 아틀리에 아이템', ?, ?, ?, ?, 0, ?, ?)
  `);

  let insertedCount = 0;
  const isDemoCloset =
    closetOwner === 'sample' || closetOwner === 'husband' || closetOwner === 'wife';

  for (const [subKey, items] of Object.entries(ACCESSORY_JEWELRY_BY_SUBCATEGORY)) {
    if (!Array.isArray(items) || items.length === 0) continue;
    const targetCategory = items[0].category; // 'accessory' or 'jewelry'
    const aliases = SUBCATEGORY_MATERIAL_SEED_ALIASES[subKey] || [subKey];
    const matchingExisting = existingRows.filter(
      (r) => r.category === targetCategory && aliases.includes(String(r.subcategory || ''))
    );
    if (!isDemoCloset && matchingExisting.length > 0) continue;

    for (const item of items) {
      if (existingUrls.has(item.image_url)) continue;
      const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
      const bagSpec = inferBagCarrySpec(item);
      const wearCount = ((item.idOffset * 3) % 16) + 1;
      const lastWornDate = fmtDate(((item.idOffset * 2) % 24) + 1);
      const isFav = item.idOffset % 5 === 1 ? 1 : 0;
      await insertSeed.run(
        closetOwner,
        item.name,
        item.category,
        item.subcategory,
        item.color_name,
        item.color_hex,
        JSON.stringify(item.seasons),
        item.min_temp,
        item.max_temp,
        item.water_resistant ? 1 : 0,
        item.formality,
        item.brand,
        item.price,
        wearCount,
        lastWornDate,
        isFav,
        item.image_url,
        item.fabric,
        spec.slotKey,
        spec.baseGlb,
        spec.physicsPreset,
        bagSpec.isBag ? (bagSpec.has_strap ? 1 : 0) : null,
        bagSpec.isBag ? bagSpec.bag_carry_style : null
      );
      existingUrls.add(item.image_url);
      insertedCount += 1;
    }
  }
  return insertedCount;
}

export async function ensureLayered10Seeds(closetOwner = 'sample') {
  if (!closetOwner || closetOwner === 'all') return 0;

  const existingRows = await db
    .prepare('SELECT image_url FROM garments WHERE closet_owner = ?')
    .all(closetOwner);
  const existingUrls = new Set(existingRows.map((r) => r.image_url));

  const today = new Date();
  const fmtDate = (daysAgo) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const insertSeed = db.prepare(`
    INSERT INTO garments (
      closet_owner, name, category, subcategory, color_name, color_hex,
      seasons, min_temp, max_temp, water_resistant, formality,
      brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
      fabric, slot_key, base_glb, physics_preset, custom_texture
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, '샘플 체험용 캡슐 아틀리에 아이템', ?, ?, ?, ?, 0)
  `);

  let insertedCount = 0;
  for (const item of LAYERED_10_CATALOG) {
    if (existingUrls.has(item.image_url)) continue;
    const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
    const wearCount = ((item.idOffset * 3) % 14) + 2;
    const lastWornDate = fmtDate(((item.idOffset * 2) % 20) + 1);
    const isFav = item.idOffset % 3 === 1 ? 1 : 0;
    await insertSeed.run(
      closetOwner,
      item.name,
      item.category,
      item.subcategory,
      item.color_name,
      item.color_hex,
      JSON.stringify(item.seasons),
      item.min_temp,
      item.max_temp,
      item.water_resistant ? 1 : 0,
      item.formality,
      item.brand,
      item.price,
      wearCount,
      lastWornDate,
      isFav,
      item.image_url,
      item.fabric,
      item.slot_key || spec.slotKey,
      spec.baseGlb,
      spec.physicsPreset
    );
    existingUrls.add(item.image_url);
    insertedCount += 1;
  }
  return insertedCount;
}

export async function ensureLuxuryStreetSeeds(closetOwner = 'sample') {
  if (!closetOwner || closetOwner === 'all') return 0;

  const existingRows = await db
    .prepare('SELECT image_url FROM garments WHERE closet_owner = ?')
    .all(closetOwner);
  const existingUrls = new Set(existingRows.map((r) => r.image_url));

  const today = new Date();
  const fmtDate = (daysAgo) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const insertSeed = db.prepare(`
    INSERT INTO garments (
      closet_owner, name, category, subcategory, color_name, color_hex,
      seasons, min_temp, max_temp, water_resistant, formality,
      brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
      fabric, slot_key, base_glb, physics_preset, custom_texture
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, '럭셔리 스트릿 · 힙합 캐주얼 캡슐 아이템', ?, ?, ?, ?, 0)
  `);

  let insertedCount = 0;
  for (const item of LUXURY_STREET_CATALOG) {
    if (existingUrls.has(item.image_url)) continue;
    const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
    const wearCount = ((item.idOffset * 3) % 16) + 2;
    const lastWornDate = fmtDate(((item.idOffset * 2) % 24) + 1);
    const isFav = item.idOffset % 5 === 1 ? 1 : 0;
    await insertSeed.run(
      closetOwner,
      item.name,
      item.category,
      item.subcategory,
      item.color_name,
      item.color_hex,
      JSON.stringify(item.seasons),
      item.min_temp,
      item.max_temp,
      item.water_resistant ? 1 : 0,
      item.formality,
      item.brand,
      item.price,
      wearCount,
      lastWornDate,
      isFav,
      item.image_url,
      item.fabric,
      item.slot_key || spec.slotKey,
      spec.baseGlb,
      spec.physicsPreset
    );
    existingUrls.add(item.image_url);
    insertedCount += 1;
  }
  return insertedCount;
}

const UNDERWEAR_SOCKS_SEED_CATALOG = Object.freeze([
  {
    idOffset: 901,
    name: '힙합 로고 밴드 블랙 드로즈 언더웨어',
    category: 'underwear',
    subcategory: 'boxer_briefs',
    color_name: '블랙',
    color_hex: '#161618',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 38,
    water_resistant: false,
    formality: 1,
    brand: 'QUELLANE',
    price: 42000,
    image_url: '/seed/studio-hiphop-boxer-briefs.webp',
    fabric: 'cotton',
    slot_key: 'underwear',
    notes: '힙합 새깅 팬츠 스타일링에 최적화된 와이드 화이트 로고 밴드 남성 드로즈',
    garment_details_json: JSON.stringify({
      target_gender: 'male',
      underwear_style: 'boxer_briefs',
      seam_profile: 'band_waist',
      waistband_visible: true,
      thickness: 'medium',
      fit: 'slim',
    }),
  },
  {
    idOffset: 902,
    name: '네이비 체크 우븐 코튼 트렁크 복서',
    category: 'underwear',
    subcategory: 'woven_boxers',
    color_name: '네이비/레드 체크',
    color_hex: '#1F304D',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 38,
    water_resistant: false,
    formality: 1,
    brand: 'CORVASSE',
    price: 38000,
    image_url: '/seed/studio-check-boxers.webp',
    fabric: 'cotton',
    slot_key: 'underwear',
    notes: '스트릿·힙합 배기 데님 새깅 연출에 포인트가 되는 클래식 체크 우븐 트렁크',
    garment_details_json: JSON.stringify({
      target_gender: 'male',
      underwear_style: 'woven_boxers',
      seam_profile: 'textured',
      waistband_visible: true,
      thickness: 'medium',
      fit: 'relaxed',
    }),
  },
  {
    idOffset: 903,
    name: '누드 베이지 심리스 노라인 이너웨어 세트',
    category: 'underwear',
    subcategory: 'seamless_underwear',
    color_name: '누드 베이지',
    color_hex: '#D6B8A3',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 38,
    water_resistant: false,
    formality: 2,
    brand: 'QUELLANE',
    price: 64000,
    image_url: '/seed/studio-seamless-nude-set.webp',
    fabric: 'microfiber',
    slot_key: 'underwear',
    notes: '얇은 화이트 원피스·린넨 슬립 착용 시 속옷선(VPL)과 비침을 최소화하는 레이저컷 심리스',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      underwear_style: 'seamless',
      seam_profile: 'seamless',
      thickness: 'thin',
      fit: 'slim',
    }),
  },
  {
    idOffset: 904,
    name: '제트 블랙 레이스 브라렛 & 브리프 세트',
    category: 'underwear',
    subcategory: 'lace_underwear',
    color_name: '블랙',
    color_hex: '#141417',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 38,
    water_resistant: false,
    formality: 2,
    brand: 'QUELLANE',
    price: 89000,
    image_url: '/seed/studio-black-lace-set.webp',
    fabric: 'lace',
    slot_key: 'underwear',
    notes: '밝고 얇은 원피스/실크 스커트 착용 시 비침 및 레이스 라인(VPL) 시뮬레이션 확인용 블랙 레이스 세트',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      underwear_style: 'lace',
      seam_profile: 'lace',
      thickness: 'thin',
      fit: 'slim',
    }),
  },
  {
    idOffset: 905,
    name: '화이트 더블 스트라이프 스트릿 크루 삭스',
    category: 'socks',
    subcategory: 'street_crew_socks',
    color_name: '화이트/블랙',
    color_hex: '#F3F3F5',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -5,
    max_temp: 34,
    water_resistant: false,
    formality: 1,
    brand: 'VANTEMOOR',
    price: 22000,
    image_url: '/seed/studio-street-crew-socks.webp',
    fabric: 'cotton',
    slot_key: 'socks',
    notes: '스니커즈·쇼츠·새깅 스트릿 코디와 매치하는 골지 화이트 스트라이프 크루 삭스',
    garment_details_json: JSON.stringify({
      target_gender: 'unisex',
      sock_height: 'crew',
      thickness: 'medium',
      fit: 'regular',
    }),
  },
  {
    idOffset: 906,
    name: '차콜 블랙 시어 나일론 드레스 크루 삭스',
    category: 'socks',
    subcategory: 'sheer_socks',
    color_name: '차콜 블랙',
    color_hex: '#222226',
    seasons: ['spring', 'summer', 'fall'],
    min_temp: 4,
    max_temp: 30,
    water_resistant: false,
    formality: 3,
    brand: 'QUELLANE',
    price: 28000,
    image_url: '/seed/studio-sheer-dress-socks.webp',
    fabric: 'nylon',
    slot_key: 'socks',
    notes: '로퍼·메리제인·드레스 슈즈에 은은한 시어 텍스처를 더하는 드레스 삭스',
    garment_details_json: JSON.stringify({
      target_gender: 'unisex',
      sock_height: 'crew',
      opacity_level: 'sheer',
      thickness: 'thin',
      fit: 'slim',
    }),
  },
  {
    idOffset: 907,
    name: '화이트 시어 린넨 썸머 슬립 원피스',
    category: 'dress',
    subcategory: 'dress',
    color_name: '아이보리 화이트',
    color_hex: '#F6F5F0',
    seasons: ['spring', 'summer'],
    min_temp: 18,
    max_temp: 36,
    water_resistant: false,
    formality: 3,
    brand: 'CORVASSE',
    price: 265000,
    image_url: '/seed/s4-summer-dress-linen.webp',
    fabric: 'linen',
    slot_key: 'onepiece',
    notes: '얇은 화이트 린넨 원단으로 언더웨어 컬러·라인(VPL) 비침 시뮬레이션 테스트에 적합한 썸머 원피스',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      thickness: 'thin',
      opacity_level: 'semi_sheer',
      fit: 'slim',
      length_profile: 'midi',
    }),
  },
  {
    idOffset: 908,
    name: '누드 실리콘 심리스 누브라',
    category: 'underwear',
    subcategory: 'nubra',
    color_name: '누드 베이지',
    color_hex: '#D8BDA8',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 38,
    water_resistant: false,
    formality: 2,
    brand: 'QUELLANE',
    price: 49000,
    image_url: '/seed/studio-nubra.webp',
    fabric: 'silicone',
    slot_key: 'underwear',
    notes: '오프숄더·슬립·백리스 원피스 착용 시 어깨끈과 등 밴드 노출을 없애주는 스킨톤 스트랩리스 접착 누브라',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      underwear_style: 'nubra',
      seam_profile: 'seamless',
      strapless: true,
      backless: true,
      thickness: 'thin',
      fit: 'slim',
    }),
  },
  {
    idOffset: 909,
    name: '제트 블랙 레이저컷 심리스 T팬티',
    category: 'underwear',
    subcategory: 'thong_underwear',
    color_name: '블랙',
    color_hex: '#1B1B1E',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 38,
    water_resistant: false,
    formality: 2,
    brand: 'QUELLANE',
    price: 34000,
    image_url: '/seed/studio-thong.webp',
    fabric: 'microfiber',
    slot_key: 'underwear',
    notes: '타이트한 스커트·슬립 원피스·레깅스 착용 시 힙 속옷선(VPL)을 완벽히 없애는 레이저컷 T팬티',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      underwear_style: 'thong',
      seam_profile: 'seamless',
      vpl_free: true,
      thickness: 'thin',
      fit: 'slim',
    }),
  },
]);

export async function ensureUnderwearAndSocksSeeds(closetOwner = 'sample') {
  if (!closetOwner || closetOwner === 'all') return 0;

  // Auto-upgrade any previously seeded .jpg studio underwear/socks URLs to transparent .webp
  await db.prepare(
    `UPDATE garments
     SET image_url = REPLACE(image_url, '.jpg', '.webp')
     WHERE closet_owner = ?
       AND image_url IN (
         '/seed/studio-hiphop-boxer-briefs.jpg',
         '/seed/studio-check-boxers.jpg',
         '/seed/studio-seamless-nude-set.jpg',
         '/seed/studio-black-lace-set.jpg',
         '/seed/studio-street-crew-socks.jpg',
         '/seed/studio-sheer-dress-socks.jpg'
       )`
  ).run(closetOwner);

  const existingRows = await db
    .prepare('SELECT name, image_url FROM garments WHERE closet_owner = ?')
    .all(closetOwner);
  const existingNames = new Set(existingRows.map((r) => String(r.name || '').trim()));
  const existingUrls = new Set(existingRows.map((r) => String(r.image_url || '').trim()));

  const today = new Date();
  const fmtDate = (daysAgo) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const insertSeed = db.prepare(`
    INSERT INTO garments (
      closet_owner, name, category, subcategory, color_name, color_hex,
      seasons, min_temp, max_temp, water_resistant, formality,
      brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
      fabric, slot_key, base_glb, physics_preset, custom_texture, garment_details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  let insertedCount = 0;
  for (const item of UNDERWEAR_SOCKS_SEED_CATALOG) {
    // For the sheer white dress which reuses an existing webp image, dedupe by name;
    // for the 6 studio underwear/socks items, dedupe by image_url OR name.
    const isDressShare = item.category === 'dress';
    if (existingNames.has(item.name)) continue;
    if (!isDressShare && existingUrls.has(item.image_url)) continue;

    const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
    const wearCount = ((item.idOffset * 3) % 12) + 2;
    const lastWornDate = fmtDate(((item.idOffset * 2) % 20) + 1);
    const isFav = item.idOffset === 901 || item.idOffset === 903 ? 1 : 0;
    await insertSeed.run(
      closetOwner,
      item.name,
      item.category,
      item.subcategory,
      item.color_name,
      item.color_hex,
      JSON.stringify(item.seasons),
      item.min_temp,
      item.max_temp,
      item.water_resistant ? 1 : 0,
      item.formality,
      item.brand,
      item.price,
      wearCount,
      lastWornDate,
      isFav,
      item.image_url,
      item.notes,
      item.fabric,
      item.slot_key || spec.slotKey,
      spec.baseGlb,
      spec.physicsPreset,
      item.garment_details_json
    );
    existingNames.add(item.name);
    existingUrls.add(item.image_url);
    insertedCount += 1;
  }
  return insertedCount;
}

const CYBER_DEMO_LOOK_SEEDS = [
  {
    idOffset: 921,
    name: '블랙 크롭 레더 모토 라이더 자켓',
    category: 'outer',
    subcategory: 'leather_jacket',
    color_name: '블랙',
    color_hex: '#141418',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -2,
    max_temp: 20,
    water_resistant: true,
    formality: 2,
    brand: 'CORVASSE',
    price: 1680000,
    image_url: '/seed/cyber-black-moto-jacket.webp',
    fabric: 'leather',
    slot_key: 'outer',
    notes: '실버 크롬 지퍼와 크롭 실루엣의 매트 블랙 카프스킨 모토 라이더 자켓',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      fit: 'cropped',
      length_profile: 'cropped',
      hardware: 'silver_chrome',
    }),
  },
  {
    idOffset: 922,
    name: '블랙 플리츠 미니 스커트',
    category: 'bottom',
    subcategory: 'skirt',
    color_name: '블랙',
    color_hex: '#121216',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -4,
    max_temp: 28,
    water_resistant: false,
    formality: 2,
    brand: 'AUMERRE',
    price: 920000,
    image_url: '/seed/cyber-black-pleated-skirt.webp',
    fabric: 'wool',
    slot_key: 'bottom',
    notes: '하이웨이스트 구조적 나이프 플리츠 라인의 제트 블랙 울 트윌 미니 스커트',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      fit: 'tailored',
      length_profile: 'mini',
    }),
  },
  {
    idOffset: 926,
    name: '블랙 버클 벨티드 플리츠 미니 스커트',
    category: 'bottom',
    subcategory: 'skirt',
    color_name: '블랙',
    color_hex: '#101015',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -4,
    max_temp: 28,
    water_resistant: false,
    formality: 2,
    brand: 'AUMERRE',
    price: 1180000,
    image_url: '/seed/cyber-black-belted-pleated-skirt.webp',
    fabric: 'wool',
    slot_key: 'bottom',
    notes: '건메탈 핀 버클 레더 벨트와 날렵한 나이프 플리츠가 결합된 제트 블랙 미니 스커트',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      fit: 'tailored',
      length_profile: 'mini',
    }),
  },
  {
    idOffset: 923,
    name: '블랙 시어 싸이하이 스타킹',
    category: 'socks',
    subcategory: 'sheer_socks',
    color_name: '블랙',
    color_hex: '#18181D',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -5,
    max_temp: 26,
    water_resistant: false,
    formality: 2,
    brand: 'QUELLANE',
    price: 68000,
    image_url: '/seed/cyber-black-sheer-stockings.webp',
    fabric: 'nylon',
    slot_key: 'socks',
    notes: '매트 블랙 웰트 밴드와 30데니어 시어 텍스처의 싸이하이 오버니 스타킹',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      sock_height: 'thigh_high',
      opacity_level: 'sheer',
      thickness: 'thin',
      fit: 'slim',
    }),
  },
  {
    idOffset: 927,
    name: '블랙 시어 더블밴드 오버니 스타킹',
    category: 'socks',
    subcategory: 'sheer_socks',
    color_name: '블랙',
    color_hex: '#16161C',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -5,
    max_temp: 26,
    water_resistant: false,
    formality: 2,
    brand: 'QUELLANE',
    price: 54000,
    image_url: '/seed/cyber-black-overknee-stockings.webp',
    fabric: 'nylon',
    slot_key: 'socks',
    notes: '더블 웰트 커프와 40데니어 세미 시어 블랙 니트 텍스처의 오버니 스타킹',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      sock_height: 'over_knee',
      opacity_level: 'semi_sheer',
      thickness: 'thin',
      fit: 'slim',
    }),
  },
  {
    idOffset: 924,
    name: '블랙 청키 러그솔 레이스업 컴뱃 부츠',
    category: 'shoes',
    subcategory: 'boots',
    color_name: '블랙',
    color_hex: '#141418',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 22,
    water_resistant: true,
    formality: 2,
    brand: 'AUMERRE',
    price: 1550000,
    image_url: '/seed/cyber-black-combat-boots.webp',
    fabric: 'leather',
    slot_key: 'shoes',
    notes: '청키 러그솔 플랫폼과 미드카프 레이스업 실루엣의 매트 블랙 레더 컴뱃 부츠',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      shaft_height: 'mid_calf',
      sole_profile: 'chunky_lug',
    }),
  },
  {
    idOffset: 928,
    name: '블랙 플랫폼 레이스업 미드카프 워커 부츠',
    category: 'shoes',
    subcategory: 'boots',
    color_name: '블랙',
    color_hex: '#121216',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 22,
    water_resistant: true,
    formality: 2,
    brand: 'VANTEMOOR',
    price: 1720000,
    image_url: '/seed/cyber-black-platform-walker-boots.webp',
    fabric: 'leather',
    slot_key: 'shoes',
    notes: '볼드 플랫폼 트랙솔과 하이 샤프트 레이스업 디테일의 옵시디언 카프스킨 워커 부츠',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      shaft_height: 'mid_calf',
      sole_profile: 'chunky_lug',
    }),
  },
  {
    idOffset: 925,
    name: '925 실버 레이어드 체인 초커 목걸이',
    category: 'jewelry',
    subcategory: 'necklace',
    color_name: '실버',
    color_hex: '#D6DBE2',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -15,
    max_temp: 38,
    water_resistant: true,
    formality: 2,
    brand: 'CORVASSE',
    price: 640000,
    image_url: '/seed/cyber-silver-chain-choker.webp',
    fabric: 'metal',
    slot_key: 'jwl_neck',
    notes: '925 스털링 실버 더블 레이어드 체인 실루엣의 미니멀 초커 네크리스',
    garment_details_json: JSON.stringify({
      target_gender: 'female',
      metal_finish: 'sterling_silver',
    }),
  },
];

export async function ensureCyberDemoLookSeeds(closetOwner = 'sample') {
  const existingRows = await db
    .prepare('SELECT name, image_url FROM garments WHERE closet_owner = ?')
    .all(closetOwner);
  const existingNames = new Set(existingRows.map((r) => String(r.name || '')));
  const existingUrls = new Set(existingRows.map((r) => String(r.image_url || '')));

  const today = new Date();
  const fmtDate = (daysAgo) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const insertSeed = db.prepare(`
    INSERT INTO garments (
      closet_owner, name, category, subcategory, color_name, color_hex,
      seasons, min_temp, max_temp, water_resistant, formality,
      brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
      fabric, slot_key, base_glb, physics_preset, custom_texture, garment_details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  let insertedCount = 0;
  for (const item of CYBER_DEMO_LOOK_SEEDS) {
    if (existingNames.has(item.name) || existingUrls.has(item.image_url)) continue;
    const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
    await insertSeed.run(
      closetOwner,
      item.name,
      item.category,
      item.subcategory,
      item.color_name,
      item.color_hex,
      JSON.stringify(item.seasons),
      item.min_temp,
      item.max_temp,
      item.water_resistant ? 1 : 0,
      item.formality,
      item.brand,
      item.price,
      14,
      fmtDate(1),
      item.image_url,
      item.notes,
      item.fabric,
      item.slot_key || spec.slotKey,
      spec.baseGlb,
      spec.physicsPreset,
      item.garment_details_json
    );
    existingNames.add(item.name);
    existingUrls.add(item.image_url);
    insertedCount += 1;
  }
  return insertedCount;
}

/**
 * Idempotently marks sample closet garments selected by `isSampleGarmentUnworn`
 * as unworn (`wear_count = 0`, `last_worn_date = NULL`). Never inserts, deletes,
 * or modifies any other `closet_owner`.
 */
export async function ensureSampleUnwornSeeds(targetDb = db) {
  const rows = await targetDb
    .prepare(
      "SELECT id, image_url, wear_count, last_worn_date FROM garments WHERE closet_owner = 'sample'"
    )
    .all();

  const updateStmt = targetDb.prepare(
    "UPDATE garments SET wear_count = 0, last_worn_date = NULL WHERE id = ? AND closet_owner = 'sample'"
  );

  let updatedCount = 0;
  for (const row of rows) {
    if (!isSampleGarmentUnworn(row.image_url)) continue;
    const alreadyUnworn =
      row.wear_count !== null &&
      row.wear_count !== undefined &&
      row.wear_count !== '' &&
      Number(row.wear_count) === 0 &&
      (row.last_worn_date === null || row.last_worn_date === undefined);
    if (alreadyUnworn) continue;

    const result = await updateStmt.run(row.id);
    updatedCount += Number(result?.changes || 0);
  }
  return updatedCount;
}

async function ensureSampleClosetSeeded() {
  const sampleCount = Number(
    (await db.prepare("SELECT COUNT(*) as cnt FROM garments WHERE closet_owner = 'sample'").get())
      ?.cnt || 0
  );
  const legacyNonWebp = Number(
    (
      await db
        .prepare(
          "SELECT COUNT(*) as cnt FROM garments WHERE closet_owner = 'sample' AND image_url NOT LIKE '/seed/%.webp' AND image_url NOT LIKE '/seed/studio-%'"
        )
        .get()
    )?.cnt || 0
  );
  if (sampleCount >= 120 && legacyNonWebp === 0) {
    await ensureNewSubcategoryMaterialSeeds('sample');
    await ensureLayered10Seeds('sample');
    await ensureLuxuryStreetSeeds('sample');
    await ensureUnderwearAndSocksSeeds('sample');
    await ensureCyberDemoLookSeeds('sample');
    await ensureSampleUnwornSeeds();
    return;
  }

  await db.prepare("DELETE FROM garments WHERE closet_owner = 'sample'").run();

  const today = new Date();
  const fmtDate = (daysAgo) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const insertSample = db.prepare(`
    INSERT INTO garments (
      closet_owner, name, category, subcategory, color_name, color_hex,
      seasons, min_temp, max_temp, water_resistant, formality,
      brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
      fabric, slot_key, base_glb, physics_preset, custom_texture
    ) VALUES ('sample', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, '샘플 체험용 캡슐 아틀리에 아이템', ?, ?, ?, ?, 0)
  `);

  for (const item of SEASONAL_120_CATALOG) {
    const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
    const wearCount = ((item.idOffset * 3) % 24) + 2;
    const lastWornDate = fmtDate(((item.idOffset * 2) % 28) + 1);
    const isFav = item.idOffset % 4 === 1 ? 1 : 0;
    await insertSample.run(
      item.name,
      item.category,
      item.subcategory,
      item.color_name,
      item.color_hex,
      JSON.stringify(item.seasons),
      item.min_temp,
      item.max_temp,
      item.water_resistant ? 1 : 0,
      item.formality,
      item.brand,
      item.price,
      wearCount,
      lastWornDate,
      isFav,
      item.image_url,
      item.fabric,
      spec.slotKey,
      spec.baseGlb,
      spec.physicsPreset
    );
  }

  await ensureNewSubcategoryMaterialSeeds('sample');
  await ensureLayered10Seeds('sample');
  await ensureLuxuryStreetSeeds('sample');
  await ensureUnderwearAndSocksSeeds('sample');
  await ensureCyberDemoLookSeeds('sample');
  await ensureSampleUnwornSeeds();
}

async function ensureSeasonalHighlightsForDemoClosets() {
  const today = new Date();
  const fmtDate = (daysAgo) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const insertDemoSeasonal = db.prepare(`
    INSERT INTO garments (
      closet_owner, name, category, subcategory, color_name, color_hex,
      seasons, min_temp, max_temp, water_resistant, formality,
      brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
      fabric, slot_key, base_glb, physics_preset, custom_texture
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, '샘플 체험용 캡슐 아틀리에 아이템', ?, ?, ?, ?, 0)
  `);

  const femininePrioritySubs = new Set([
    'dress',
    'onepiece',
    'skirt',
    'blouse',
    'heels',
    'swimsuit',
    'bikini',
  ]);

  for (const owner of ['husband', 'wife']) {
    const existingSeasonalCnt = Number(
      (
        await db
          .prepare(
            "SELECT COUNT(*) as cnt FROM garments WHERE closet_owner = ? AND image_url LIKE '/seed/s4-%'"
          )
          .get(owner)
      )?.cnt || 0
    );
    if (existingSeasonalCnt >= 48) continue;

    const existingUrlRows = await db
      .prepare('SELECT image_url FROM garments WHERE closet_owner = ?')
      .all(owner);
    const existingUrls = new Set(existingUrlRows.map((r) => r.image_url));

    for (const item of SEASONAL_120_CATALOG) {
      if (existingUrls.has(item.image_url)) continue;
      const isFemSub = femininePrioritySubs.has(item.subcategory);
      const shouldInclude =
        owner === 'wife'
          ? isFemSub || item.idOffset % 2 === 0
          : !isFemSub &&
            (item.idOffset % 2 === 1 || item.category === 'shoes' || item.category === 'outer');
      if (!shouldInclude) continue;

      const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
      const wearCount = ((item.idOffset * 5) % 18) + 2;
      const lastWornDate = fmtDate(((item.idOffset * 3) % 25) + 1);
      const isFav = item.idOffset % 6 === 1 ? 1 : 0;
      await insertDemoSeasonal.run(
        owner,
        item.name,
        item.category,
        item.subcategory,
        item.color_name,
        item.color_hex,
        JSON.stringify(item.seasons),
        item.min_temp,
        item.max_temp,
        item.water_resistant ? 1 : 0,
        item.formality,
        item.brand,
        item.price,
        wearCount,
        lastWornDate,
        isFav,
        item.image_url,
        item.fabric,
        spec.slotKey,
        spec.baseGlb,
        spec.physicsPreset
      );
      existingUrls.add(item.image_url);
    }
  }

  await ensureNewSubcategoryMaterialSeeds('husband');
  await ensureNewSubcategoryMaterialSeeds('wife');
  await ensureLayered10Seeds('husband');
  await ensureLayered10Seeds('wife');
  await ensureLuxuryStreetSeeds('husband');
  await ensureLuxuryStreetSeeds('wife');
  await ensureUnderwearAndSocksSeeds('husband');
  await ensureUnderwearAndSocksSeeds('wife');
}

export async function initDb() {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      email TEXT DEFAULT NULL,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      default_closet TEXT NOT NULL DEFAULT 'husband',
      closet_name TEXT DEFAULT NULL,
      verification_token TEXT DEFAULT NULL,
      verification_code TEXT DEFAULT NULL,
      verified_at TEXT DEFAULT NULL,
      verification_hash TEXT DEFAULT NULL,
      age_group TEXT DEFAULT NULL,
      age INTEGER DEFAULT NULL,
      height_cm REAL DEFAULT NULL,
      weight_kg REAL DEFAULT NULL,
      gender TEXT DEFAULT NULL,
      personal_color TEXT DEFAULT NULL,
      skin_tone_hex TEXT DEFAULT NULL,
      skin_undertone_lab TEXT DEFAULT NULL,
      profile_completed INTEGER NOT NULL DEFAULT 0,
      gender_locked INTEGER NOT NULL DEFAULT 0,
      onboarding_status TEXT NOT NULL DEFAULT 'not_started',
      onboarding_step TEXT NOT NULL DEFAULT 'photo_capture',
      onboarding_steps_json TEXT NOT NULL DEFAULT '{}',
      onboarding_completed_at TEXT DEFAULT NULL,
      body_shape TEXT DEFAULT NULL,
      body_fat_pct REAL DEFAULT NULL,
      chest_cm REAL DEFAULT NULL,
      waist_cm REAL DEFAULT NULL,
      hip_cm REAL DEFAULT NULL,
      head_cm REAL DEFAULT NULL,
      apple_sub TEXT DEFAULT NULL,
      handedness TEXT NOT NULL DEFAULT 'right',
      auth_provider TEXT NOT NULL DEFAULT 'email',
      verify_last_sent_at TEXT DEFAULT NULL,
      verify_send_count INTEGER NOT NULL DEFAULT 0,
      verify_fail_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_identities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      provider TEXT NOT NULL,
      provider_sub TEXT NOT NULL,
      provider_email TEXT DEFAULT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      refresh_token_enc TEXT DEFAULT NULL,
      linked_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(provider, provider_sub),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_identities_user ON user_identities(user_id);

    CREATE TABLE IF NOT EXISTS vision_start_allowances (
      user_id INTEGER PRIMARY KEY,
      used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profile_configs (
      profile_key TEXT PRIMARY KEY,
      user_id INTEGER DEFAULT NULL,
      handedness TEXT NOT NULL DEFAULT 'right',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS garments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_owner TEXT NOT NULL DEFAULT 'husband',
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      subcategory TEXT NOT NULL,
      color_name TEXT NOT NULL,
      color_hex TEXT NOT NULL,
      seasons TEXT NOT NULL DEFAULT '["봄","가을"]',
      min_temp INTEGER NOT NULL DEFAULT 10,
      max_temp INTEGER NOT NULL DEFAULT 22,
      water_resistant INTEGER NOT NULL DEFAULT 0,
      formality TEXT NOT NULL DEFAULT 'smart',
      brand TEXT DEFAULT '',
      size TEXT NOT NULL DEFAULT '',
      price INTEGER NOT NULL DEFAULT 0,
      wear_count INTEGER NOT NULL DEFAULT 0,
      last_worn_date TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL,
      notes TEXT DEFAULT '',
      fabric TEXT NOT NULL DEFAULT 'cotton',
      slot_key TEXT DEFAULT NULL,
      base_glb TEXT DEFAULT NULL,
      physics_preset TEXT NOT NULL DEFAULT 'rigid_fitted',
      custom_texture INTEGER NOT NULL DEFAULT 0,
      has_strap INTEGER DEFAULT NULL,
      bag_carry_style TEXT DEFAULT NULL,
      back_image_url TEXT DEFAULT NULL,
      original_front_url TEXT DEFAULT NULL,
      fit TEXT DEFAULT '',
      texture_feel TEXT DEFAULT '',
      material_composition TEXT DEFAULT '',
      thickness TEXT DEFAULT 'medium',
      style_mood TEXT DEFAULT 'minimal',
      purchase_date TEXT DEFAULT '',
      purchase_store TEXT DEFAULT '',
      product_code TEXT DEFAULT '',
      care_tip TEXT DEFAULT '',
      fit_note TEXT DEFAULT '',
      garment_details_json TEXT DEFAULT '{}',
      official_source_url TEXT DEFAULT '',
      cutout_source TEXT DEFAULT 'local',
      acquisition_type TEXT NOT NULL DEFAULT 'existing',
      official_locked INTEGER NOT NULL DEFAULT 0,
      barcode TEXT DEFAULT '',
      official_measurements_json TEXT DEFAULT '{}',
      locked_fields_json TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS outfits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_owner TEXT NOT NULL DEFAULT 'husband',
      title TEXT NOT NULL,
      occasion TEXT NOT NULL DEFAULT '데일리',
      season TEXT NOT NULL DEFAULT '봄/가을',
      item_ids TEXT NOT NULL,
      memo TEXT DEFAULT '',
      wear_count INTEGER NOT NULL DEFAULT 0,
      last_worn_date TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wear_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_owner TEXT NOT NULL DEFAULT 'husband',
      worn_date TEXT NOT NULL,
      outfit_id INTEGER DEFAULT NULL,
      item_ids TEXT NOT NULL,
      counted_wears TEXT DEFAULT NULL,
      weather_summary TEXT DEFAULT '',
      temp_c INTEGER DEFAULT NULL,
      note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'worn',
      change_mark TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wear_credits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      garment_id INTEGER DEFAULT NULL,
      outfit_id INTEGER DEFAULT NULL,
      worn_date TEXT NOT NULL,
      credit_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK ((garment_id IS NOT NULL AND outfit_id IS NULL) OR (garment_id IS NULL AND outfit_id IS NOT NULL)),
      FOREIGN KEY (garment_id) REFERENCES garments(id) ON DELETE CASCADE,
      FOREIGN KEY (outfit_id) REFERENCES outfits(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS shopping_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_owner TEXT NOT NULL DEFAULT 'husband',
      image_url TEXT NOT NULL,
      candidate_name TEXT NOT NULL,
      category TEXT NOT NULL,
      subcategory TEXT NOT NULL,
      color_name TEXT NOT NULL,
      color_hex TEXT NOT NULL,
      price INTEGER NOT NULL DEFAULT 0,
      verdict TEXT NOT NULL,
      similar_count INTEGER NOT NULL DEFAULT 0,
      max_similarity INTEGER NOT NULL DEFAULT 0,
      decision TEXT NOT NULL DEFAULT 'undecided',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS packing_lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_owner TEXT NOT NULL DEFAULT 'husband',
      title TEXT NOT NULL,
      destination TEXT NOT NULL DEFAULT '도쿄',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      climate TEXT NOT NULL DEFAULT 'mild',
      items_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      lang TEXT NOT NULL DEFAULT 'ko',
      source TEXT NOT NULL DEFAULT 'site_footer',
      status TEXT NOT NULL DEFAULT 'pending',
      consent_at TEXT NOT NULL DEFAULT (datetime('now')),
      verified_at TEXT DEFAULT NULL,
      verification_code_hash TEXT DEFAULT NULL,
      verification_token_hash TEXT DEFAULT NULL,
      verification_expires_at TEXT DEFAULT NULL,
      verification_sent_at TEXT DEFAULT NULL,
      verification_fail_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      unsubscribed_at TEXT DEFAULT NULL,
      reconfirm_requested_at TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_outfit_director_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cache_key TEXT NOT NULL UNIQUE,
      closet_owner TEXT NOT NULL,
      target_date TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      provider_used TEXT NOT NULL DEFAULT 'ensemble_fallback',
      model_used TEXT NOT NULL DEFAULT 'ensemble-v1',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const alterStatements = [
    'ALTER TABLE users ADD COLUMN email TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN closet_name TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN verification_token TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN verification_code TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN verified_at TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN verification_hash TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN age_group TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN age INTEGER DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN height_cm REAL DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN weight_kg REAL DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN gender TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN personal_color TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN skin_tone_hex TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN skin_undertone_lab TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN profile_completed INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN gender_locked INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE users ADD COLUMN onboarding_status TEXT NOT NULL DEFAULT 'not_started'",
    "ALTER TABLE users ADD COLUMN onboarding_step TEXT NOT NULL DEFAULT 'identity_body'",
    "ALTER TABLE users ADD COLUMN onboarding_steps_json TEXT NOT NULL DEFAULT '{}'",
    'ALTER TABLE users ADD COLUMN onboarding_completed_at TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN body_shape TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN body_fat_pct REAL DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN chest_cm REAL DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN waist_cm REAL DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN hip_cm REAL DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN head_cm REAL DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN apple_sub TEXT DEFAULT NULL',
    "ALTER TABLE users ADD COLUMN handedness TEXT NOT NULL DEFAULT 'right'",
    "ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'email'",
    'ALTER TABLE users ADD COLUMN verify_last_sent_at TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN verify_send_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN verify_fail_count INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE users ADD COLUMN subscription_tier TEXT NOT NULL DEFAULT 'free'",
    'ALTER TABLE users ADD COLUMN subscription_source TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN subscription_expires_at TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN premium_upgraded_at TEXT DEFAULT NULL',
    'ALTER TABLE users ADD COLUMN ai_processing_consent_at TEXT DEFAULT NULL',
    'ALTER TABLE user_identities ADD COLUMN refresh_token_enc TEXT DEFAULT NULL',
    "ALTER TABLE garments ADD COLUMN size TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN fabric TEXT NOT NULL DEFAULT 'cotton'",
    'ALTER TABLE garments ADD COLUMN slot_key TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN base_glb TEXT DEFAULT NULL',
    "ALTER TABLE garments ADD COLUMN physics_preset TEXT NOT NULL DEFAULT 'rigid_fitted'",
    'ALTER TABLE garments ADD COLUMN custom_texture INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE garments ADD COLUMN has_strap INTEGER DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN bag_carry_style TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN back_image_url TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN original_front_url TEXT DEFAULT NULL',
    "ALTER TABLE garments ADD COLUMN fit TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN texture_feel TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN material_composition TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN thickness TEXT DEFAULT 'medium'",
    "ALTER TABLE garments ADD COLUMN style_mood TEXT DEFAULT 'minimal'",
    "ALTER TABLE garments ADD COLUMN purchase_date TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN purchase_store TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN product_code TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN care_tip TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN fit_note TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN garment_details_json TEXT DEFAULT '{}'",
    "ALTER TABLE garments ADD COLUMN official_source_url TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN cutout_source TEXT DEFAULT 'local'",
    "ALTER TABLE garments ADD COLUMN acquisition_type TEXT NOT NULL DEFAULT 'existing'",
    'ALTER TABLE garments ADD COLUMN official_locked INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE garments ADD COLUMN barcode TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN official_measurements_json TEXT DEFAULT '{}'",
    'ALTER TABLE garments ADD COLUMN locked_fields_json TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN possession_verified INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE garments ADD COLUMN possession_proof_id TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN possession_verified_at TEXT DEFAULT NULL',
    "ALTER TABLE garments ADD COLUMN ownership_proof_method TEXT NOT NULL DEFAULT 'none'",
    'ALTER TABLE garments ADD COLUMN receipt_image_url TEXT DEFAULT NULL',
    'ALTER TABLE shopping_checks ADD COLUMN picture_released INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE shopping_checks ADD COLUMN was_bought INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE shopping_checks ADD COLUMN added_garment_id INTEGER DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN receipt_verified_at TEXT DEFAULT NULL',
    "ALTER TABLE garments ADD COLUMN receipt_meta_json TEXT DEFAULT '{}'",
    "ALTER TABLE garments ADD COLUMN authenticity_status TEXT NOT NULL DEFAULT 'unverified'",
    'ALTER TABLE garments ADD COLUMN authenticity_partner TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN authenticity_submission_id INTEGER DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN authenticity_verified_at TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN authenticity_certified_json TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN authenticity_edited_at TEXT DEFAULT NULL',
    "ALTER TABLE garments ADD COLUMN inventory_grade TEXT NOT NULL DEFAULT 'normal'",
    "ALTER TABLE garments ADD COLUMN custom_rune_note TEXT DEFAULT ''",
    "ALTER TABLE wear_logs ADD COLUMN status TEXT NOT NULL DEFAULT 'worn'",
    'ALTER TABLE wear_logs ADD COLUMN counted_wears TEXT DEFAULT NULL',
    "ALTER TABLE wear_logs ADD COLUMN change_mark TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE newsletter_subscribers ADD COLUMN verified_at TEXT DEFAULT NULL',
    'ALTER TABLE newsletter_subscribers ADD COLUMN verification_code_hash TEXT DEFAULT NULL',
    'ALTER TABLE newsletter_subscribers ADD COLUMN verification_token_hash TEXT DEFAULT NULL',
    'ALTER TABLE newsletter_subscribers ADD COLUMN verification_expires_at TEXT DEFAULT NULL',
    'ALTER TABLE newsletter_subscribers ADD COLUMN verification_sent_at TEXT DEFAULT NULL',
    'ALTER TABLE newsletter_subscribers ADD COLUMN verification_fail_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE newsletter_subscribers ADD COLUMN reconfirm_requested_at TEXT DEFAULT NULL',
  ];

  const REQUIRED_AUTH_EDIT_ALTERS = new Set([
    'ALTER TABLE garments ADD COLUMN authenticity_certified_json TEXT DEFAULT NULL',
    'ALTER TABLE garments ADD COLUMN authenticity_edited_at TEXT DEFAULT NULL',
  ]);
  for (const stmt of alterStatements) {
    if (REQUIRED_AUTH_EDIT_ALTERS.has(stmt)) {
      await applyRequiredAlterAllowingDuplicate(db, stmt);
      continue;
    }
    try {
      await db.exec(stmt);
    } catch {
      // Column already exists
    }
  }
  await verifyGarmentAuthenticityEditColumns(db);

  // Core query-path indexes (SQLite + PostgreSQL compatible, idempotent on startup)
  const coreIndexStatements = [
    'CREATE INDEX IF NOT EXISTS idx_garments_closet_owner ON garments (closet_owner)',
    'CREATE INDEX IF NOT EXISTS idx_outfits_closet_owner ON outfits (closet_owner)',
    'CREATE INDEX IF NOT EXISTS idx_wear_logs_closet_date ON wear_logs (closet_owner, worn_date)',
    'CREATE INDEX IF NOT EXISTS idx_wear_credits_garment ON wear_credits (garment_id)',
    'CREATE INDEX IF NOT EXISTS idx_wear_credits_outfit ON wear_credits (outfit_id)',
    'CREATE INDEX IF NOT EXISTS idx_shopping_checks_closet_decision ON shopping_checks (closet_owner, decision)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at)',
    'CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)',
    'CREATE INDEX IF NOT EXISTS idx_daily_director_closet_date ON daily_outfit_director_cache (closet_owner, target_date)',
  ];
  for (const stmt of coreIndexStatements) {
    try {
      await db.exec(stmt);
    } catch {
      // Ignore if index already exists or backend rejects duplicate DDL
    }
  }

  // Idempotent backfill of legacy users.apple_sub rows into normalized user_identities table
  try {
    await db.exec(`
      INSERT OR IGNORE INTO user_identities (user_id, provider, provider_sub, provider_email, email_verified)
      SELECT id, auth_provider, apple_sub, email, 1
      FROM users
      WHERE apple_sub IS NOT NULL AND apple_sub != '' AND auth_provider IN ('google', 'apple');
    `);
  } catch {
    // ignore backfill warning
  }

  // Sweep expired sessions on startup
  try {
    await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  } catch {
    // ignore session sweep error
  }

  await seedWardrobeBenchmarks(db);
  await seedIfEmpty();

  // Ensure signature 3D Jiggle Physics items (Briefcase, Shopper Tote, Fringed Muffler) exist on demo closets
  if (shouldSeedDemoAccounts(false)) {
    try {
      const ensureSignatureItem = async (owner, category, subcat, fabric, rowArgs) => {
        const found = await db
          .prepare('SELECT id FROM garments WHERE closet_owner = ? AND subcategory = ? LIMIT 1')
          .get(owner, subcat);
        if (!found) {
          const spec = resolveManifestSlotAndGlb(category, subcat);
          await db.prepare(`
            INSERT INTO garments (
              closet_owner, name, category, subcategory, color_name, color_hex,
              seasons, min_temp, max_temp, water_resistant, formality,
              brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
              fabric, slot_key, base_glb, physics_preset, custom_texture
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?, ?, ?, ?, 0)
          `).run(...rowArgs, fabric, spec.slotKey, spec.baseGlb, spec.physicsPreset);
        }
      };
      const todayStr = new Date().toISOString().slice(0, 10);
      await ensureSignatureItem('husband', 'accessory', 'briefcase', 'leather', [
        'husband',
        '이탈리안 풀그레인 레더 서류가방',
        'accessory',
        'briefcase',
        '브라운',
        '#5C3A24',
        JSON.stringify(['봄', '여름', '가을', '겨울']),
        -10,
        35,
        1,
        'formal',
        'AUMERRE',
        490000,
        15,
        todayStr,
        '/seed/studio-briefcase.jpg',
        '이탈리안 풀그레인 레더 비스포크 서류가방',
      ]);
      await ensureSignatureItem('wife', 'accessory', 'tote', 'leather', [
        'wife',
        '페블 레더 쇼퍼 토트백',
        'accessory',
        'tote',
        '카멜',
        '#A87948',
        JSON.stringify(['봄', '여름', '가을', '겨울']),
        -10,
        35,
        1,
        'smart',
        'AUMERRE',
        420000,
        18,
        todayStr,
        '/seed/studio-tote.jpg',
        '데일리로 들기 좋은 미니멀 페블 레더 쇼퍼 토트백',
      ]);
      await ensureSignatureItem('husband', 'neckwear', 'scarf', 'wool', [
        'husband',
        '퓨어 캐시미어 프린지 머플러',
        'neckwear',
        'scarf',
        '카멜',
        '#B58E63',
        JSON.stringify(['가을', '겨울']),
        -12,
        11,
        0,
        'smart',
        'HALVENNE',
        240000,
        9,
        todayStr,
        '/seed/studio-muffler.jpg',
        '부드럽고 자연스럽게 떨어지는 퓨어 캐시미어 프린지 머플러',
      ]);
    } catch {
      // ignore migration error
    }
  }

  // One-time migration: replace any SVG or blacklisted store-terracotta-cardigan.jpg garment images with studio packshots
  try {
    const legacyGarments = await db
      .prepare(
        "SELECT id, category, subcategory FROM garments WHERE image_url LIKE 'data:image/svg+xml%' OR image_url = '/seed/store-terracotta-cardigan.jpg'"
      )
      .all();
    if (legacyGarments.length > 0) {
      const updateImg = db.prepare('UPDATE garments SET image_url = ? WHERE id = ?');
      for (const g of legacyGarments) {
        await updateImg.run(getStudioSeedImageForGarment(g.category, g.subcategory), g.id);
      }
    }
    const glbFixes = [
      ['outer_padding', 'outer_jacket', 'drape_wind_garment'],
      ['bottom_chinos', 'bottom_slacks', 'drape_wind_garment'],
      ['dress_knit', 'dress_onepiece', 'hem_sway_skirt'],
      ['gloves_leather', 'gloves_short', 'rigid_fitted'],
      ['underwear_camisole', 'underwear_top', 'rigid_fitted'],
    ];
    const updateGlbStmt = db.prepare(
      'UPDATE garments SET base_glb = ?, physics_preset = ? WHERE base_glb = ?'
    );
    for (const [legacyGlb, nextGlb, nextPreset] of glbFixes) {
      await updateGlbStmt.run(nextGlb, nextPreset, legacyGlb);
    }

    // Backfill has_strap and bag_carry_style for all existing bag rows missing explicit metadata
    const bagCandidates = await db
      .prepare(
        "SELECT id, name, category, subcategory, notes, has_strap, bag_carry_style FROM garments WHERE (has_strap IS NULL OR bag_carry_style IS NULL) AND (category IN ('accessory', 'bag') OR subcategory IN ('bag', 'tote', 'briefcase', 'backpack', 'messenger', 'clutch', 'duffel', 'hobo'))"
      )
      .all();
    if (bagCandidates.length > 0) {
      const updateBagMeta = db.prepare(
        'UPDATE garments SET has_strap = ?, bag_carry_style = ? WHERE id = ?'
      );
      for (const row of bagCandidates) {
        const bagSpec = inferBagCarrySpec(row);
        if (bagSpec.isBag) {
          await updateBagMeta.run(bagSpec.has_strap ? 1 : 0, bagSpec.bag_carry_style, row.id);
        }
      }
    }
  } catch {
    // ignore migration error
  }

  await ensureRbacSchemaAndSeeds(db);
  await ensureClosetSchemaAndBackfill(db);
  await ensurePickupTables(db);

  // Wave 4: Multi-instance safe schema migration ledger (guarded by pg_advisory_xact_lock inside transaction)
  const recordBaselineMigrations = async (targetDb) => {
    if (DB_DIALECT === 'postgres') {
      try {
        await targetDb.prepare('SELECT pg_advisory_xact_lock(88421001)').get();
      } catch {
        // Non-fatal if advisory lock is unavailable
      }
    }
    await ensureGarmentLifeEventTable(targetDb);
    await ensureGarmentChangeTable(targetDb);
    await targetDb.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
    const baselineMigrations = [
      ['20261201_001_wave1_indexes', 'Wave 1 core SQLite/Postgres lookup indexes'],
      ['20261201_002_wave2_growth_sync', 'Wave 2 product_events, user_economy_state & laundry_basket_items'],
      ['20261201_003_wave3_vton_billing', 'Wave 3 vton_jobs, subscriptions & payment_events'],
      ['20261201_004_wave4_push_scale', 'Wave 4 push_subscriptions, notification_prefs & rate_limit_buckets'],
      ['20261222_005_pickup_requests', 'Doorstep pickup requests & consent tables'],
      ['20261224_006_garment_life_events', 'Garment wash and repair life event history'],
      ['20270102_007_garment_changes', 'Garment change history'],
    ];
    const nowIso = new Date().toISOString();
    const recordMigration = targetDb.prepare(
      `INSERT OR IGNORE INTO schema_migrations (version, description, applied_at)
       VALUES (?, ?, ?)`
    );
    for (const [ver, desc] of baselineMigrations) {
      await recordMigration.run(ver, desc, nowIso);
    }
  };
  if (typeof db.transaction === 'function') {
    await db.transaction(recordBaselineMigrations);
  } else {
    await recordBaselineMigrations(db);
  }
}

/**
 * Ensures the dedicated read-only 'site_demo' account exists and is mapped to the
 * 'site_demo' RBAC role. Its password is read strictly from `process.env.SITE_DEMO_PASSWORD`
 * (server-side secret). When unset, the stored password_hash is a non-matchable sentinel
 * so direct password login remains locked while POST /api/auth/site-demo issues a
 * short-lived RBAC-scoped session.
 */
export async function ensureSiteDemoAccount() {
  const nowIso = new Date().toISOString();
  const email = 'site-demo@ainvtry.com';
  const vHash = computeVerificationHash(SITE_DEMO_USERNAME, email, nowIso);
  const rawSecret =
    typeof process.env.SITE_DEMO_PASSWORD === 'string'
      ? process.env.SITE_DEMO_PASSWORD.trim()
      : '';
  const desiredPasswordHash =
    rawSecret.length > 0 ? hashPassword(rawSecret) : SITE_DEMO_LOCKED_HASH;

  const existing = await db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(SITE_DEMO_USERNAME);

  let userId = 0;
  if (!existing) {
    const inserted = await db
      .prepare(`
        INSERT INTO users (
          username, email, password_hash, display_name, role, auth_provider,
          default_closet, closet_name, verified_at, verification_hash,
          age_group, age, height_cm, weight_kg, gender, personal_color,
          skin_tone_hex, profile_completed, onboarding_status, body_shape, handedness
        ) VALUES (?, ?, ?, ?, ?, 'site_demo', 'sample', ?, ?, ?, '20s', 23, 170, 52, 'female', 'winter_cool', '#F2DFD3', 1, 'completed', 'standard_balanced', 'right')
      `)
      .run(
        SITE_DEMO_USERNAME,
        email,
        desiredPasswordHash,
        '사이트 데모',
        SITE_DEMO_ROLE_CODE,
        '사이트 데모 옷장',
        nowIso,
        vHash
      );
    userId = Number(inserted?.lastInsertRowid || 0);
  } else {
    userId = Number(existing.id);
    // Sync password hash strictly with process.env.SITE_DEMO_PASSWORD (or lock if unset)
    const shouldUpdateHash =
      rawSecret.length > 0
        ? !verifyPassword(rawSecret, existing.password_hash)
        : existing.password_hash !== SITE_DEMO_LOCKED_HASH;
    const isLegacyMaleDemoProfile =
      existing.gender !== 'female' &&
      Number(existing.height_cm || 0) === 174 &&
      Number(existing.weight_kg || 0) === 66;

    if (
      shouldUpdateHash ||
      existing.default_closet !== 'sample' ||
      existing.role !== SITE_DEMO_ROLE_CODE ||
      !existing.verified_at ||
      !existing.verification_hash ||
      existing.onboarding_status !== 'completed' ||
      isLegacyMaleDemoProfile
    ) {
      await db.prepare(`
        UPDATE users
        SET password_hash = ?,
            role = ?,
            default_closet = 'sample',
            closet_name = COALESCE(closet_name, '사이트 데모 옷장'),
            verified_at = COALESCE(verified_at, ?),
            verification_hash = COALESCE(verification_hash, ?),
            age_group = CASE WHEN ? = 1 THEN '20s' ELSE age_group END,
            age = CASE WHEN ? = 1 THEN 23 ELSE age END,
            height_cm = CASE WHEN ? = 1 THEN 170 ELSE height_cm END,
            weight_kg = CASE WHEN ? = 1 THEN 52 ELSE weight_kg END,
            gender = CASE WHEN ? = 1 THEN 'female' ELSE gender END,
            personal_color = CASE WHEN ? = 1 THEN 'winter_cool' ELSE personal_color END,
            skin_tone_hex = CASE WHEN ? = 1 THEN '#F2DFD3' ELSE skin_tone_hex END,
            profile_completed = 1,
            onboarding_status = 'completed'
        WHERE id = ?
      `).run(
        shouldUpdateHash ? desiredPasswordHash : existing.password_hash,
        SITE_DEMO_ROLE_CODE,
        nowIso,
        vHash,
        isLegacyMaleDemoProfile ? 1 : 0,
        isLegacyMaleDemoProfile ? 1 : 0,
        isLegacyMaleDemoProfile ? 1 : 0,
        isLegacyMaleDemoProfile ? 1 : 0,
        isLegacyMaleDemoProfile ? 1 : 0,
        isLegacyMaleDemoProfile ? 1 : 0,
        isLegacyMaleDemoProfile ? 1 : 0,
        userId
      );
    }
  }

  if (userId > 0) {
    await assignUserRole(db, userId, SITE_DEMO_ROLE_CODE);
  }
  return db.prepare('SELECT * FROM users WHERE username = ?').get(SITE_DEMO_USERNAME);
}

export async function seedIfEmpty(forceReset = false) {
  await db.transaction(async () => {
    if (forceReset) {
      // Never wipe real users' personal closets; only reset demo/sample closets!
      await deleteGarmentLifeEventsForClosets(db, ['husband', 'wife', 'sample']);
      await db.exec(`
        DELETE FROM shopping_checks WHERE closet_owner IN ('husband', 'wife', 'sample');
        DELETE FROM wear_logs WHERE closet_owner IN ('husband', 'wife', 'sample');
        DELETE FROM outfits WHERE closet_owner IN ('husband', 'wife', 'sample');
        DELETE FROM packing_lists WHERE closet_owner IN ('husband', 'wife', 'sample');
        DELETE FROM garments WHERE closet_owner IN ('husband', 'wife', 'sample');
      `);
    }

    // Always keep the isolated 'sample' closet populated for read-only Sample Demo mode
    await ensureSampleClosetSeeded();

    // Idempotent surgical cleanup: remove accidentally auto-seeded material accessories, luxury
    // street seeds, and studio underwear/socks from personal member closets while strictly preserving
    // user uploads, `[starter_capsule]` onboarding items, and manual sample imports.
    await db
      .prepare(`
        DELETE FROM garments
        WHERE closet_owner NOT IN ('sample', 'husband', 'wife')
          AND COALESCE(notes, '') NOT LIKE '[starter_capsule]%'
          AND COALESCE(notes, '') != '샘플 캡슐에서 가져온 아이템'
          AND (
            notes IN (
              '샘플 체험용 캡슐 아틀리에 아이템',
              '럭셔리 스트릿 · 힙합 캐주얼 캡슐 아이템',
              '얇고 은은하게 비치는 화이트 실크-코튼 슬립 원피스 — 착용한 속옷 색상과 실루엣의 자연스러운 비침 시뮬레이션용',
              '힙합 새깅 팬츠 스타일링에 최적화된 와이드 화이트 로고 밴드 남성 드로즈',
              '스트릿·힙합 배기 데님 새깅 연출에 포인트가 되는 클래식 체크 우븐 트렁크',
              '얇은 화이트 원피스·린넨 슬립 착용 시 속옷선(VPL)과 비침을 최소화하는 레이저컷 심리스',
              '밝고 얇은 원피스/실크 스커트 착용 시 비침 및 레이스 라인(VPL) 시뮬레이션 확인용 블랙 레이스 세트',
              '스니커즈·쇼츠·새깅 스트릿 코디와 매치하는 골지 화이트 스트라이프 크루 삭스',
              '로퍼·메리제인·드레스 슈즈에 은은한 시어 텍스처를 더하는 드레스 삭스',
              '얇은 화이트 린넨 원단으로 언더웨어 컬러·라인(VPL) 비침 시뮬레이션 테스트에 적합한 썸머 원피스',
              '오프숄더·슬립·백리스 원피스 착용 시 어깨끈과 등 밴드 노출을 없애주는 스킨톤 스트랩리스 접착 누브라',
              '타이트한 스커트·슬립 원피스·레깅스 착용 시 힙 속옷선(VPL)을 완벽히 없애는 레이저컷 T팬티'
            )
            OR image_url IN (
              '/seed/studio-hiphop-boxer-briefs.webp',
              '/seed/studio-check-boxers.webp',
              '/seed/studio-seamless-nude-set.webp',
              '/seed/studio-black-lace-set.webp',
              '/seed/studio-street-crew-socks.webp',
              '/seed/studio-sheer-dress-socks.webp',
              '/seed/studio-nubra.webp',
              '/seed/studio-thong.webp'
            )
          )
      `)
      .run();

    await refreshSampleClosetBrandsAndArtwork(db);

    // Always ensure RBAC tables/mappings and the dedicated 'site_demo' user exist.
    // Its password is stored exclusively in process.env.SITE_DEMO_PASSWORD (server secret).
    // When SITE_DEMO_PASSWORD is unset, direct password login stays locked (non-matchable sentinel hash),
    // while POST /api/auth/site-demo issues a short-lived RBAC-scoped demo session.
    await ensureRbacSchemaAndSeeds(db);
    await ensureSiteDemoAccount();

    if (!shouldSeedDemoAccounts(forceReset)) {
      return;
    }

    const nowIso = new Date().toISOString();
    const ensureDefaultUser = async ({
      username,
      password,
      displayName,
      role,
      defaultCloset,
      closetName,
      email,
      ageGroup,
      age,
      heightCm,
      weightKg,
      gender,
      personalColor,
      skinToneHex,
      bodyShape,
      bodyFatPct,
      chestCm,
      waistCm,
      hipCm,
      headCm,
    }) => {
      const existing = await db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      const vHash = computeVerificationHash(username, email, nowIso);
      if (!existing) {
        const inserted = await db.prepare(`
          INSERT INTO users (
            username, email, password_hash, display_name, role, default_closet, closet_name,
            verified_at, verification_hash, age_group, age, height_cm, weight_kg, gender,
            personal_color, skin_tone_hex, profile_completed, onboarding_status,
            body_shape, body_fat_pct, chest_cm, waist_cm, hip_cm, head_cm
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'completed', ?, ?, ?, ?, ?, ?)
        `).run(
          username,
          email,
          hashPassword(password),
          displayName,
          role,
          defaultCloset,
          closetName,
          nowIso,
          vHash,
          ageGroup,
          age,
          heightCm,
          weightKg,
          gender,
          personalColor,
          skinToneHex,
          bodyShape,
          bodyFatPct,
          chestCm,
          waistCm,
          hipCm,
          headCm
        );
        const insertedId = Number(inserted?.lastInsertRowid || 0);
        if (insertedId > 0) {
          await assignUserRole(db, insertedId, role);
        }
      } else if (
        !existing.verified_at ||
        !existing.verification_hash ||
        !existing.profile_completed ||
        !existing.personal_color ||
        existing.onboarding_status !== 'completed'
      ) {
        await db.prepare(`
          UPDATE users
          SET email = COALESCE(email, ?),
              closet_name = COALESCE(closet_name, ?),
              verified_at = COALESCE(verified_at, ?),
              verification_hash = COALESCE(verification_hash, ?),
              age_group = COALESCE(age_group, ?),
              age = COALESCE(age, ?),
              height_cm = COALESCE(height_cm, ?),
              weight_kg = COALESCE(weight_kg, ?),
              gender = COALESCE(gender, ?),
              personal_color = COALESCE(personal_color, ?),
              skin_tone_hex = COALESCE(skin_tone_hex, ?),
              profile_completed = 1,
              onboarding_status = 'completed',
              body_shape = COALESCE(body_shape, ?),
              body_fat_pct = COALESCE(body_fat_pct, ?),
              chest_cm = COALESCE(chest_cm, ?),
              waist_cm = COALESCE(waist_cm, ?),
              hip_cm = COALESCE(hip_cm, ?),
              head_cm = COALESCE(head_cm, ?)
          WHERE id = ?
        `).run(
          email,
          closetName,
          nowIso,
          vHash,
          ageGroup,
          age,
          heightCm,
          weightKg,
          gender,
          personalColor,
          skinToneHex,
          bodyShape,
          bodyFatPct,
          chestCm,
          waistCm,
          hipCm,
          headCm,
          existing.id
        );
      }
    };

    await ensureDefaultUser({
      username: 'admin',
      password: process.env.ADMIN_INITIAL_PASSWORD || 'admin',
      displayName: '관리자 (남편)',
      role: 'admin',
      defaultCloset: 'husband',
      closetName: '남편의 사이버 아틀리에',
      email: 'admin@ainventory.kr',
      ageGroup: '30s',
      age: 34,
      heightCm: 178,
      weightKg: 73,
      gender: 'male',
      personalColor: 'autumn_warm',
      skinToneHex: '#DEC2A7',
      bodyShape: 'upper_developed',
      bodyFatPct: 14.8,
      chestCm: 102,
      waistCm: 79,
      hipCm: 96,
      headCm: 57.5,
    });

    await ensureDefaultUser({
      username: 'husband',
      password: 'husband1234',
      displayName: '남편',
      role: 'member',
      defaultCloset: 'husband',
      closetName: '남편의 사이버 아틀리에',
      email: 'husband@ainventory.kr',
      ageGroup: '30s',
      age: 34,
      heightCm: 178,
      weightKg: 73,
      gender: 'male',
      personalColor: 'autumn_warm',
      skinToneHex: '#DEC2A7',
      bodyShape: 'upper_developed',
      bodyFatPct: 14.8,
      chestCm: 102,
      waistCm: 79,
      hipCm: 96,
      headCm: 57.5,
    });

    await ensureDefaultUser({
      username: 'wife',
      password: 'wife1234',
      displayName: '아내',
      role: 'member',
      defaultCloset: 'wife',
      closetName: '아내의 시그니처 옷장',
      email: 'wife@ainventory.kr',
      ageGroup: '30s',
      age: 32,
      heightCm: 165,
      weightKg: 53,
      gender: 'female',
      personalColor: 'spring_warm',
      skinToneHex: '#ECD3BE',
      bodyShape: 'standard_balanced',
      bodyFatPct: 21.5,
      chestCm: 86,
      waistCm: 65,
      hipCm: 92,
      headCm: 54.8,
    });

    const demoGarmentCount = Number(
      (
        await db
          .prepare("SELECT COUNT(*) as cnt FROM garments WHERE closet_owner IN ('husband', 'wife')")
          .get()
      )?.cnt || 0
    );
    if (demoGarmentCount > 0) {
      // Ensure all wear slots exist for husband and wife so 3D inventory is fully populated
      const husbandSlots = Number(
        (
          await db
            .prepare("SELECT COUNT(DISTINCT category) as c FROM garments WHERE closet_owner = 'husband'")
            .get()
        )?.c || 0
      );
      if (husbandSlots < 8) {
        await generateStatisticalWardrobeForUser(db, 'husband', {
          age_group: '30s',
          gender: 'male',
          personal_color: 'autumn_warm',
        });
      }
      const wifeSlots = Number(
        (
          await db
            .prepare("SELECT COUNT(DISTINCT category) as c FROM garments WHERE closet_owner = 'wife'")
            .get()
        )?.c || 0
      );
      if (wifeSlots < 8) {
        await generateStatisticalWardrobeForUser(db, 'wife', {
          age_group: '30s',
          gender: 'female',
          personal_color: 'spring_warm',
        });
      }
      await ensureSeasonalHighlightsForDemoClosets();
      return;
    }

    const insertGarment = db.prepare(`
      INSERT INTO garments (
        closet_owner, name, category, subcategory, color_name, color_hex,
        seasons, min_temp, max_temp, water_resistant, formality,
        brand, price, wear_count, last_worn_date, status, is_favorite, image_url, notes,
        fabric, slot_key, base_glb, physics_preset, custom_texture
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `);

    const today = new Date();
    const fmtDate = (daysAgo) => {
      const d = new Date(today);
      d.setDate(d.getDate() - daysAgo);
      return d.toISOString().slice(0, 10);
    };

    const seedGarments = [
      // 남편 옷장 (husband) core signature items (indices 0..9)
      [
        'husband', '발수 코튼 싱글 맥 트렌치코트', 'outer', 'trench', '베이지', '#C4B193',
        JSON.stringify(['봄', '가을']), 7, 18, 1, 'smart',
        'HALVENNE', 290000, 14, fmtDate(4), 'active', 1, '/seed/beige-trench.jpg',
        '간절기 출근 및 비 오는 날 주력 아우터 (생활 발수 코팅)', 'gabardine',
      ],
      [
        'husband', '테일러드 싱글 울 블레이저', 'outer', 'blazer', '블랙', '#1E1F22',
        JSON.stringify(['봄', '가을', '겨울']), 5, 19, 0, 'formal',
        'HALVENNE', 350000, 9, fmtDate(9), 'active', 1, '/seed/black-blazer.jpg',
        '미팅 및 주말 레스토랑 외출용 미니멀 블레이저', 'wool',
      ],
      [
        'husband', '파인 메리노 울 크루넥 니트', 'top', 'knit', '네이비', '#1C2538',
        JSON.stringify(['봄', '가을', '겨울']), 4, 18, 0, 'smart',
        'HALVENNE', 135000, 16, fmtDate(2), 'active', 1, '/seed/navy-knit.jpg',
        '단품으로도 셔츠 레이어드용으로도 가장 손이 자주 가는 기본 니트', 'knit',
      ],
      [
        'husband', '캐시미어 블렌드 라운드 스웨터', 'top', 'knit', '네이비', '#222E46',
        JSON.stringify(['가을', '겨울']), 0, 15, 0, 'casual',
        'HALVENNE', 59900, 1, fmtDate(180), 'active', 0, '/seed/navy-knit.jpg',
        '작년 세일 때 중복 구매해서 옷장 서랍에 잠자고 있는 니트', 'knit',
      ],
      [
        'husband', '크리스프 코튼 옥스포드 셔츠', 'top', 'shirt', '화이트', '#F2F1EC',
        JSON.stringify(['봄', '여름', '가을', '겨울']), 8, 26, 0, 'smart',
        'CORVASSE', 189000, 24, fmtDate(5), 'active', 1, '/seed/white-shirt.jpg',
        '사계절 내내 입는 에센셜 옥스포드 셔츠', 'cotton',
      ],
      [
        'husband', '오트밀 캐시미어 터틀넥 니트', 'top', 'knit', '크림', '#DDD3C2',
        JSON.stringify(['가을', '겨울']), -5, 13, 0, 'smart',
        'HALVENNE', 129000, 6, fmtDate(14), 'active', 0, '/seed/cream-knit.jpg',
        '추운 날 블레이저나 코트 이너로 착용', 'knit',
      ],
      [
        'husband', '울 블렌드 원턱 와이드 슬랙스', 'bottom', 'slacks', '차콜', '#35383E',
        JSON.stringify(['봄', '가을', '겨울']), 2, 22, 0, 'smart',
        'HALVENNE', 175000, 19, fmtDate(2), 'active', 1, '/seed/charcoal-slacks.jpg',
        '구김이 적고 실루엣이 깔끔한 주력 슬랙스', 'wool',
      ],
      [
        'husband', '셀비지 스트레이트 인디고 데님', 'bottom', 'denim', '인디고', '#284064',
        JSON.stringify(['봄', '여름', '가을', '겨울']), 3, 26, 1, 'casual',
        'CORVASSE', 159000, 27, fmtDate(1), 'active', 1, '/seed/indigo-denim.jpg',
        '주말 데일리 착용률 1위 청바지', 'denim',
      ],
      [
        'husband', '미니멀 화이트 스웨이드 코트 스니커즈', 'shoes', 'sneakers', '화이트', '#EAE7E1',
        JSON.stringify(['봄', '여름', '가을', '겨울']), 0, 32, 0, 'casual',
        'BRISAULT', 248000, 31, fmtDate(1), 'active', 1, '/seed/white-sneakers.jpg',
        '앞코 스웨이드 소재라 비 오는 날은 피하는 편', 'leather',
      ],
      [
        'husband', '클래식 스무스 레더 페니 로퍼', 'shoes', 'loafers', '블랙', '#1A1A1C',
        JSON.stringify(['봄', '여름', '가을', '겨울']), 0, 28, 1, 'formal',
        'BRISAULT', 318000, 12, fmtDate(5), 'active', 1, '/seed/black-loafers.jpg',
        '비 오는 날이나 포멀 출근룩에 든든한 가죽 로퍼', 'leather',
      ],

      // 와이프 옷장 (wife) core signature items (indices 10..15)
      [
        'wife', '경량 올리브 퀼팅 라이너 자켓', 'outer', 'jacket', '카키/올리브', '#7D836D',
        JSON.stringify(['봄', '가을']), 6, 18, 1, 'casual',
        'HALVENNE', 195000, 11, fmtDate(3), 'active', 1, '/seed/olive-jacket.jpg',
        '가볍고 따뜻해서 산책 및 주말 마실용으로 최고', 'nylon',
      ],
      [
        'wife', '클래식 벨티드 맥 코트', 'outer', 'trench', '베이지', '#C4B193',
        JSON.stringify(['봄', '가을']), 8, 19, 1, 'smart',
        'HALVENNE', 320000, 8, fmtDate(7), 'active', 1, '/seed/beige-trench.jpg',
        '남편 맥코트와 시밀러룩으로 입기 좋은 베이지 코트', 'gabardine',
      ],
      [
        'wife', '소프트 캐시미어 터틀넥 풀오버', 'top', 'knit', '크림', '#DDD3C2',
        JSON.stringify(['가을', '겨울']), -3, 15, 0, 'smart',
        'HALVENNE', 260000, 10, fmtDate(4), 'active', 1, '/seed/cream-knit.jpg',
        '목 따가움 없는 포근한 오트밀 크림 니트', 'knit',
      ],
      [
        'wife', '릴랙스핏 포플린 화이트 셔츠', 'top', 'shirt', '화이트', '#F2F1EC',
        JSON.stringify(['봄', '여름', '가을']), 12, 27, 0, 'smart',
        'HALVENNE', 135000, 15, fmtDate(6), 'active', 1, '/seed/white-shirt.jpg',
        '단독 및 니트 레이어드 활용도 높은 셔츠', 'cotton',
      ],
      [
        'wife', '하이웨이스트 울 와이드 팬츠', 'bottom', 'slacks', '차콜', '#35383E',
        JSON.stringify(['봄', '가을', '겨울']), 2, 21, 0, 'smart',
        'HALVENNE', 190000, 14, fmtDate(3), 'active', 1, '/seed/charcoal-slacks.jpg',
        '다리가 길어 보이는 차콜 와이드 슬랙스', 'wool',
      ],
      [
        'wife', '클린 화이트 레더 스니커즈', 'shoes', 'sneakers', '화이트', '#EAE7E1',
        JSON.stringify(['봄', '여름', '가을', '겨울']), 0, 32, 0, 'casual',
        'BRISAULT', 210000, 22, fmtDate(3), 'active', 1, '/seed/white-sneakers.jpg',
        '어디에나 잘 어울리는 데일리 스니커즈', 'leather',
      ],
    ];

    const insertedIds = [];
    for (const g of seedGarments) {
      const category = g[2];
      const subcategory = g[3];
      const spec = resolveManifestSlotAndGlb(category, subcategory);
      const res = await insertGarment.run(...g, spec.slotKey, spec.baseGlb, spec.physicsPreset);
      insertedIds.push(Number(res.lastInsertRowid));
    }

    // Also populate all 11 wear slots for husband and wife based on age/personal color benchmarks
    await generateStatisticalWardrobeForUser(db, 'husband', {
      age_group: '30s',
      gender: 'male',
      personal_color: 'autumn_warm',
    });
    await generateStatisticalWardrobeForUser(db, 'wife', {
      age_group: '30s',
      gender: 'female',
      personal_color: 'spring_warm',
    });
    await ensureSeasonalHighlightsForDemoClosets();

    const commuteItemIds = [insertedIds[0], insertedIds[4], insertedIds[6], insertedIds[9]].filter(Boolean);
    const weekendNavyIds = [insertedIds[2], insertedIds[7], insertedIds[8]].filter(Boolean);
    const casualCafeIds = [insertedIds[4], insertedIds[7], insertedIds[8]].filter(Boolean);
    const wifeWalkIds = [insertedIds[10], insertedIds[12], insertedIds[14], insertedIds[15]].filter(Boolean);

    // Seed initial outfits for husband & wife using actual inserted row IDs
    const insertOutfit = db.prepare(`
      INSERT INTO outfits (closet_owner, title, occasion, season, item_ids, memo, wear_count, last_worn_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const outfit1Id = Number(
      (
        await insertOutfit.run(
          'husband',
          '단정한 간절기 트렌치 출근룩',
          '출근룩',
          '봄/가을',
          JSON.stringify(commuteItemIds),
          '일교차 큰 날 실패 없는 베이지 트렌치 + 화이트 셔츠 + 차콜 슬랙스 조합',
          5,
          fmtDate(5)
        )
      ).lastInsertRowid
    );
    const outfit2Id = Number(
      (
        await insertOutfit.run(
          'husband',
          '주말 미니멀 네이비 & 데님',
          '주말 데이트',
          '봄/가을',
          JSON.stringify(weekendNavyIds),
          '깔끔하고 편안한 주말 브런치 코디',
          8,
          fmtDate(2)
        )
      ).lastInsertRowid
    );
    const outfit3Id = Number(
      (
        await insertOutfit.run(
          'wife',
          '어텀 올리브 & 크림 산책룩',
          '주말 데이트',
          '봄/가을',
          JSON.stringify(wifeWalkIds),
          '올리브 퀼팅 자켓에 포근한 크림 니트 매치',
          4,
          fmtDate(3)
        )
      ).lastInsertRowid
    );

    // Seed recent OOTD wear logs referencing actual inserted garment & outfit IDs
    const insertLog = db.prepare(`
      INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, weather_summary, temp_c, note, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'worn')
    `);
    await insertLog.run('husband', fmtDate(1), null, JSON.stringify(casualCafeIds), '맑음', 15, '가볍게 동네 카페 외출');
    await insertLog.run('husband', fmtDate(2), outfit2Id, JSON.stringify(weekendNavyIds), '구름 조금', 13, '아내와 성수동 쇼핑 데이트');
    await insertLog.run('husband', fmtDate(5), outfit1Id, JSON.stringify(commuteItemIds), '비 조금', 11, '발수 트렌치코트 덕분에 쾌적했던 출근길');
    await insertLog.run('wife', fmtDate(3), outfit3Id, JSON.stringify(wifeWalkIds), '맑음', 14, '올림픽공원 산책 코디');

    // Seed 1 sample past shopping check showing mindful savings
    await db.prepare(`
      INSERT INTO shopping_checks (
        closet_owner, image_url, candidate_name, category, subcategory,
        color_name, color_hex, price, verdict, similar_count, max_similarity, decision
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'husband',
      '/seed/store-navy-sweater.jpg',
      '매장 촬영 · 다크 네이비 크루넥 니트',
      'top',
      'knit',
      '네이비',
      '#1E273B',
      89000,
      'skip',
      2,
      94,
      'passed'
    );
  });
}

const VALID_LEFT_HANDED_VALUES = new Set([
  'left',
  'left-handed',
  'left_handed',
  'lefthanded',
  'l',
  '왼손',
  '왼손잡이',
]);

const VALID_RIGHT_HANDED_VALUES = new Set([
  'right',
  'right-handed',
  'right_handed',
  'righthanded',
  'r',
  '오른손',
  '오른손잡이',
]);

export function isValidHandednessInput(raw) {
  if (typeof raw !== 'string') return false;
  const token = raw.trim().toLowerCase();
  return VALID_LEFT_HANDED_VALUES.has(token) || VALID_RIGHT_HANDED_VALUES.has(token);
}

export function normalizeHandednessConfig(raw, fallback = 'right') {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const token = String(raw).trim().toLowerCase();
  if (VALID_LEFT_HANDED_VALUES.has(token)) return 'left';
  if (VALID_RIGHT_HANDED_VALUES.has(token)) return 'right';
  return fallback;
}

/**
 * @param {{ userId?: number | null; profileKey?: string | null }} [params]
 */
export function resolveProfileConfigKey({ userId = null, profileKey = null } = {}) {
  const numericUserId = Number(userId);
  if (Number.isInteger(numericUserId) && numericUserId > 0) {
    return `user:${numericUserId}`;
  }
  const cleanedKey = String(profileKey ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_:-]/g, '')
    .slice(0, 64);
  if (!cleanedKey) return 'default';
  if (/^user:/i.test(cleanedKey)) {
    return `guest:${cleanedKey}`.slice(0, 64);
  }
  return cleanedKey;
}

export async function getServerProfileConfig({ userId = null, profileKey = null } = {}) {
  const numericUserId =
    Number.isInteger(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;
  const resolvedKey = resolveProfileConfigKey({ userId: numericUserId, profileKey });

  let configRow = null;
  try {
    configRow = await db
      .prepare('SELECT profile_key, user_id, handedness, updated_at FROM profile_configs WHERE profile_key = ?')
      .get(resolvedKey);
  } catch {
    configRow = null;
  }

  let userRow = null;
  if (numericUserId) {
    try {
      userRow = await db.prepare('SELECT id, handedness FROM users WHERE id = ?').get(numericUserId);
    } catch {
      userRow = null;
    }
  }

  // If guest session also supplied a client profileKey before/alongside login, check fallback row if user row not yet customized
  let guestConfigRow = null;
  if (numericUserId && !configRow && profileKey) {
    const guestKey = resolveProfileConfigKey({ userId: null, profileKey });
    if (guestKey && guestKey !== resolvedKey) {
      try {
        guestConfigRow = await db
          .prepare('SELECT profile_key, user_id, handedness, updated_at FROM profile_configs WHERE profile_key = ?')
          .get(guestKey);
      } catch {
        guestConfigRow = null;
      }
    }
  }

  const activeRow = configRow || guestConfigRow;
  const rawHandedness = activeRow?.handedness ?? userRow?.handedness ?? 'right';
  const handedness = normalizeHandednessConfig(rawHandedness, 'right');
  const hasStoredRecord = Boolean(configRow || guestConfigRow || userRow?.handedness);

  return {
    profileKey: resolvedKey,
    userId: numericUserId,
    handedness,
    handednessLabel: handedness === 'left' ? 'left-handed' : 'right-handed',
    bagCarrySide: handedness === 'left' ? 'right' : 'left',
    mirrorBagAsset: handedness === 'left',
    hasStoredRecord,
    updatedAt: activeRow?.updatedAt ?? activeRow?.updated_at ?? null,
  };
}

export async function saveServerProfileConfig({
  userId = null,
  profileKey = null,
  handedness = 'right',
  skipUsersUpdate = false,
} = {}) {
  const numericUserId =
    Number.isInteger(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;
  const resolvedKey = resolveProfileConfigKey({ userId: numericUserId, profileKey });
  const normalizedHandedness = normalizeHandednessConfig(handedness, 'right');
  const nowIso = new Date().toISOString();

  const saved = await db.transaction(async () => {
    // Canonical lock order: always acquire row lock on `users` BEFORE `profile_configs`
    // so concurrent `PUT /api/profile/config` and `POST /api/auth/profile` never AB/BA deadlock on PostgreSQL.
    if (numericUserId && !skipUsersUpdate) {
      const updated = await db.prepare('UPDATE users SET handedness = ? WHERE id = ?').run(
        normalizedHandedness,
        numericUserId
      );
      // The account was deleted meanwhile; its settings must not come back.
      if (Number(updated?.changes ?? 0) === 0) return false;
    }

    const keysToUpsert = [resolvedKey];
    if (numericUserId && profileKey) {
      const guestKey = resolveProfileConfigKey({ userId: null, profileKey });
      if (guestKey && guestKey !== resolvedKey) {
        keysToUpsert.push(guestKey);
      }
    }
    keysToUpsert.sort();

    for (const key of keysToUpsert) {
      await db.prepare(
        `INSERT INTO profile_configs (profile_key, user_id, handedness, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(profile_key) DO UPDATE SET
           user_id = COALESCE(excluded.user_id, profile_configs.user_id),
           handedness = excluded.handedness,
           updated_at = excluded.updated_at`
      ).run(key, numericUserId, normalizedHandedness, nowIso);
    }
    return true;
  });
  if (!saved) return null;

  return getServerProfileConfig({ userId: numericUserId, profileKey });
}

/**
 * Runs a required ALTER TABLE statement, ignoring only duplicate-column errors.
 *
 * @param {any} targetDb
 * @param {string} stmt
 */
export async function applyRequiredAlterAllowingDuplicate(targetDb, stmt) {
  try {
    await targetDb.exec(stmt);
  } catch (err) {
    if (!/duplicate column|already exists/i.test(String(err?.message))) {
      throw new Error(
        `Failed to apply required garments column migration (${stmt}): ${err?.message || err}`,
        { cause: err }
      );
    }
  }
}

/**
 * Confirms both authenticity edit tracking columns exist on garments before serving traffic.
 *
 * @param {any} [targetDb]
 */
export async function verifyGarmentAuthenticityEditColumns(targetDb = db) {
  try {
    await targetDb
      .prepare('SELECT authenticity_certified_json, authenticity_edited_at FROM garments LIMIT 0')
      .all();
  } catch (err) {
    throw new Error(
      `garments table is missing required authenticity edit columns (authenticity_certified_json, authenticity_edited_at): ${err?.message || err}`,
      { cause: err }
    );
  }
}

export default db;
