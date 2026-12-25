import type { AddressInfo } from 'node:net';
import type { Express, NextFunction, Request, Response } from 'express';
import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';
import type { OutfitExplanationData } from '../../src/components/studio/OutfitExplanationPopup.tsx';

export const TINY_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

export async function startTempServer(app: Express) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export async function withEnv<T>(
  overrides: Record<string, string | undefined>,
  fn: () => T | Promise<T>
): Promise<T> {
  const prev = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(overrides)) {
    prev.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of prev.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

export function createMockPgPool(
  onQuery: (sql: string) => { rows: unknown[]; rowCount: number }
) {
  const seenSql: string[] = [];
  const client = {
    async query(sql: string) {
      seenSql.push(sql);
      return onQuery(sql);
    },
    release() {},
  };
  return {
    seenSql,
    pool: {
      query: (sql: string) => client.query(sql),
      connect: async () => client,
      end: async () => {},
    },
  };
}

export async function setupGcsUploadEnv(dbPath: string, objects: Map<string, Buffer>) {
  const [{ default: express }, { createDatabaseAdapter }, { createStorageAdapter }, { createGcsUploadHandler }] =
    await Promise.all([
      import('express'),
      import('../../server/dbAdapter.js'),
      import('../../server/storageAdapter.js'),
      import('../../server/start.js'),
    ]);
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath });
  await db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT, default_closet TEXT);
    CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER, expires_at TEXT);
    CREATE TABLE garments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, closet_owner TEXT,
      image_url TEXT, back_image_url TEXT, original_front_url TEXT
    );
    CREATE TABLE shopping_checks (id INTEGER PRIMARY KEY AUTOINCREMENT, closet_owner TEXT, image_url TEXT);
  `);
  const expiresAt = new Date(Date.now() + 3600_000).toISOString();
  await db.prepare('INSERT INTO users (id, role, default_closet) VALUES (1, ?, ?)').run('member', 'closet_u1');
  await db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, 1, ?)').run('tok-gcs', expiresAt);
  await db
    .prepare('INSERT INTO garments (closet_owner, image_url) VALUES (?, ?), (?, ?)')
    .run('closet_u1', '/uploads/u1.webp', 'closet_other', '/uploads/other.webp');

  const storage = createStorageAdapter({
    privateBucket: 'test-private',
    storageClient: {
      bucket: (name: string) => ({
        file: (objectName: string) => {
          const key = `${name}/${objectName}`;
          return {
            exists: async () => [objects.has(key)],
            download: async () => [objects.get(key)],
          };
        },
      }),
    },
  });
  const app = express().use(
    '/uploads',
    createGcsUploadHandler({
      db,
      storage,
      getAuthorizedClosets: async (_d: unknown, s: { default_closet: string }) => ({
        realClosets: [s.default_closet],
        sharedClosets: [],
        wishlistCloset: null,
        allReadable: [s.default_closet],
        allWritable: [s.default_closet],
      }),
    })
  );
  return { app, closeAndFlush };
}

export async function setupOnboardingApp(dbPath: string) {
  const [{ default: express }, { createDatabaseAdapter }, { mountOnboardingRoutes }] =
    await Promise.all([
      import('express'),
      import('../../server/dbAdapter.js'),
      import('../../server/onboardingRoutes.js'),
    ]);
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath });
  await db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, role TEXT, gender TEXT,
      gender_locked INTEGER DEFAULT 0, age_group TEXT, age INTEGER, ai_processing_consent_at TEXT
    );
  `);
  await db
    .prepare('INSERT INTO users (id, username, role, ai_processing_consent_at) VALUES (1, ?, ?, ?)')
    .run('onboard', 'member', '2026-12-21T00:00:00.000Z');
  const router = express.Router();
  mountOnboardingRoutes(router, {
    db,
    saveServerProfileConfig: async () => {},
    formatUserPayload: async (u: unknown) => u,
    requireStrictUserAuth: (
      req: Request & { user?: { id: number; role: string } },
      _res: Response,
      next: NextFunction
    ) => {
      req.user = { id: 1, role: 'member' };
      next();
    },
    requirePermission: () => (_req: Request, _res: Response, next: NextFunction) => next(),
    resolveAuthorizedClosets: () => ({ ok: true, primaryCloset: 'c1' }),
    resolveManifestSlotAndGlb: () => ({ slotKey: 'top', baseGlb: 'top.glb', physicsPreset: 'cotton' }),
    parseGarmentRow: (r: unknown) => r,
    photoRateMax: 4,
    onboardingPhotoAnalyzer: async () => ({
      gender: 'male', ageGroup: '30s', estimatedHeightCm: 175, estimatedWeightKg: 72,
      estimatedBodyFatPct: 16, inbodyType: 'balanced', photoScope: 'upper_body', confidence: 'high',
    }),
  });
  return { app: express().use(express.json()).use('/api', router), closeAndFlush };
}

export async function seedVtonUsers(
  db: { prepare: (sql: string) => { run: (...args: unknown[]) => Promise<{ lastInsertRowid: number | bigint }>; get: () => Promise<unknown> } },
  tokens: { member: string; premium: string; admin: string }
) {
  const expiresAt = new Date(Date.now() + 3600_000).toISOString();
  const stamp = Date.now();
  const insertUser = async (username: string, closet: string, tier: string, token: string) => {
    const ins = await db
      .prepare(
        `INSERT INTO users (username, password_hash, display_name, role, default_closet, subscription_tier, ai_processing_consent_at)
         VALUES (?, 'hash', ?, 'member', ?, ?, '2026-12-21T00:00:00.000Z')`
      )
      .run(username, username, closet, tier);
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(token, ins.lastInsertRowid, expiresAt);
  };
  await insertUser(`qm_${stamp}`, 'c_qm', 'free', tokens.member);
  await insertUser(`qp_${stamp}`, 'c_qp', 'premium', tokens.premium);
  const admin = (await db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get()) as { id: number };
  await db.prepare('UPDATE users SET ai_processing_consent_at = ? WHERE id = ?').run('2026-12-21T00:00:00.000Z', admin.id);
  await db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(tokens.admin, admin.id, expiresAt);
}

export function makeStubVtonResult(turnaroundSheet: unknown) {
  return {
    ok: true,
    cached: false,
    mode: '2d-vton',
    provider: 'flatlay-fallback',
    model: null,
    geminiUsed: false,
    layout: turnaroundSheet ? 'turnaround_4x2' : 'single',
    viewAngleDeg: 0,
    compositeImageUrl: null,
    fallbackReason: 'mock',
  };
}

export function makeGarment(
  overrides: Partial<GarmentRecord> & { id: number; name: string; category: string }
): GarmentRecord {
  return {
    closet_owner: 'sample',
    subcategory: 'knit',
    color_name: '차콜',
    color_hex: '#36383B',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 5,
    max_temp: 22,
    water_resistant: 0,
    formality: 'smart',
    brand: 'Ainventory',
    price: 90000,
    wear_count: 0,
    status: 'active',
    is_favorite: 0,
    image_url: '/seed/charcoal-knit.webp',
    ...overrides,
  };
}

export const SAMPLE_CLOSET: GarmentRecord[] = [
  makeGarment({ id: 101, name: '차콜 메리노 크루넥 니트', category: 'top', subcategory: 'knit', color_name: '차콜', color_hex: '#36383B', fabric: 'wool', min_temp: 0, max_temp: 16, wear_count: 0, image_url: '/seed/charcoal-knit.webp' }),
  makeGarment({ id: 102, name: '아이보리 코튼 옥스포드 셔츠', category: 'top', subcategory: 'shirt', color_name: '아이보리', color_hex: '#F4F1EA', fabric: 'cotton', min_temp: 10, max_temp: 28, wear_count: 2, image_url: '/seed/ivory-shirt.webp' }),
  makeGarment({ id: 103, name: '스톤 베이지 발마칸 코트', category: 'outer', subcategory: 'coat', color_name: '베이지', color_hex: '#CFC4B2', fabric: 'cotton', water_resistant: 1, min_temp: 4, max_temp: 18, wear_count: 5, image_url: '/seed/beige-coat.webp' }),
  makeGarment({ id: 104, name: '차콜 와이드 울 슬랙스', category: 'bottom', subcategory: 'slacks', color_name: '차콜', color_hex: '#383A3E', fabric: 'wool', min_temp: 2, max_temp: 18, wear_count: 12, image_url: '/seed/charcoal-slacks.webp' }),
  makeGarment({ id: 105, name: '블랙 레더 방수 로퍼', category: 'shoes', subcategory: 'loafers', color_name: '블랙', color_hex: '#1C1C1E', fabric: 'leather', water_resistant: 1, wear_count: 4, image_url: '/seed/black-loafer.webp' }),
  makeGarment({ id: 106, name: '베이지 스웨이드 스니커즈', category: 'shoes', subcategory: 'sneakers', color_name: '베이지', color_hex: '#D2C6B2', fabric: 'suede', water_resistant: 0, wear_count: 16, image_url: '/seed/suede-sneakers.webp' }),
  makeGarment({ id: 107, name: '화이트 린넨 와이드 팬츠', category: 'bottom', subcategory: 'pants', color_name: '화이트', color_hex: '#F8F8F6', fabric: 'linen', min_temp: 20, max_temp: 34, wear_count: 1, image_url: '/seed/white-linen.webp' }),
  makeGarment({ id: 108, name: '블랙 헤비 덕다운 패딩', category: 'outer', subcategory: 'puffer', color_name: '블랙', color_hex: '#18181A', fabric: 'down', min_temp: -10, max_temp: 8, wear_count: 1, image_url: '/seed/black-puffer.webp' }),
  makeGarment({ id: 109, name: '네이비 린넨 반팔 셔츠', category: 'top', subcategory: 'shirt', color_name: '네이비', color_hex: '#1F2A44', fabric: 'linen', min_temp: 22, max_temp: 35, wear_count: 1, image_url: '/seed/navy-linen-shirt.webp' }),
  makeGarment({ id: 110, name: '블랙 미디 원피스', category: 'onepiece', subcategory: 'dress', color_name: '블랙', color_hex: '#1C1C1E', fabric: 'cotton', wear_count: 1, image_url: '/seed/black-dress.webp' }),
  makeGarment({ id: 111, name: '네이비 원피스 수영복', category: 'onepiece', subcategory: 'swimwear', color_name: '네이비', color_hex: '#1D2940', fabric: 'nylon', wear_count: 0, image_url: '/seed/navy-swim.webp' }),
  makeGarment({ id: 112, name: '아카이브 울 재킷', category: 'outer', subcategory: 'jacket', color_name: '블랙', color_hex: '#1A1A1A', fabric: 'wool', status: 'archived', min_temp: -5, max_temp: 10, wear_count: 0, image_url: '/seed/archived-jacket.webp' }),
  makeGarment({ id: 113, name: '블랙 레더 토트백', category: 'accessory', subcategory: 'bag', color_name: '블랙', color_hex: '#1C1C1E', fabric: 'leather', wear_count: 3, image_url: '/seed/black-bag.webp' }),
  makeGarment({ id: 114, name: '화이트 리브드 양말', category: 'socks', subcategory: 'socks', color_name: '화이트', color_hex: '#F6F6F4', fabric: 'cotton', wear_count: 2, image_url: '/seed/white-socks.webp' }),
];

export const PACKING_GARMENTS = [
  { id: 1, status: 'active', name: '린넨 셔츠', category: 'top', min_temp: 20, max_temp: 30, image_url: '/seed/1.webp' },
  { id: 2, status: 'active', name: '메리노 니트', category: 'top', min_temp: 6, max_temp: 14, image_url: '/seed/2.webp' },
  { id: 3, status: 'active', name: '방수 트렌치', category: 'outer', min_temp: 8, max_temp: 18, water_resistant: true, image_url: '/seed/3.webp' },
];

export function makeLookData(itemReasons: OutfitExplanationData['itemReasons']): OutfitExplanationData {
  return {
    lookNumber: 1, slotNumber: 1, slotTagKo: '추천', slotTagEn: 'Pick',
    styleKey: 'minimal_daily', styleLabelKo: '미니멀 데일리', styleLabelEn: 'Minimal Daily',
    title: '데일리 출근 코디', isCustomEdited: false,
    overallSummaryKo: '균형 잡힌 데일리 조합이에요.', overallSummaryEn: 'Balanced daily look.',
    highlights: [], itemReasons,
  };
}

export function makeItemReason(
  slotKey: string, garmentId: number, name: string, colorName: string, colorHex: string
): OutfitExplanationData['itemReasons'][number] {
  return {
    slotKey, slotLabelKo: slotKey, slotLabelEn: slotKey.toUpperCase(), garmentId,
    name, nameEn: name, imageUrl: '/seed/item.webp', colorName, colorHex,
    brand: '', isUserPicked: false, reasonKo: name, reasonEn: name,
  };
}
