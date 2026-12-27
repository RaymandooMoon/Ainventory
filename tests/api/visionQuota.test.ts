import { hashSessionToken } from '../../server/sessionTokenStore.js';
import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-vision-quota-'));
const dbFile = path.join(tmpDir, 'vision-quota.db');
process.env.AINVENTORY_DB_PATH = dbFile;

const dbMod = await import('../../server/db.js');
const { default: db, initDb, closeAndFlushDatabase } = dbMod;
const { ensureBillingTables } = await import('../../server/billingService.js');
const { ensureCbtGateTables } = await import('../../server/cbtGateService.js');
const {
  ensureAiQuotaTable,
  reserveAiQuotaSlot,
  settleAiQuotaSlot,
  sweepExpiredAiUsageRows,
  getUserAiQuotaSnapshot,
  PENDING_QUOTA_TTL_MS,
} = await import('../../server/aiQuotaService.js');
const { GARMENT_VISION_TIMEOUT_MS } = await import('../../server/garmentVisionService.js');
const { registerGarmentIngestRoutes } = await import('../../server/routes/garmentIngestRoutes.js');
const { registerBillingAndAccountRoutes } = await import('../../server/billingAndAccountRouter.js');
const { registerAuthAccountProfileRoutes } = await import('../../server/routes/authAccountProfileRoutes.js');
const { ONBOARDING_DEMO_QUOTA_POOL } = await import('../../server/onboardingDemoAccount.js');
const { buildWishlistClosetKey } = await import('../../server/closetService.js');

const PAYMENT_PUSH_RE = /결제|구독|업그레이드|유료|\bPro\b|\bpay\b|\bupgrade\b|\bsubscribe\b|\bpricing\b/i;

type VisionStub = (args: Record<string, unknown>) => Promise<Record<string, unknown>>;

let currentAnalyzeStub: VisionStub = async () => ({
  category: 'top',
  subcategory: 'knit',
  name_ko: '니트',
  missing_fields: [],
});

interface TestUser {
  id: number;
  username: string;
  email: string;
  role: string;
  auth_provider: string;
  default_closet: string;
  subscription_tier: string;
  subscription_source: string | null;
  subscription_expires_at: string | null;
  ai_processing_consent_at: string;
}

const usersByToken = new Map<string, TestUser>();
let server: http.Server;
let baseUrl = '';
let nextUserSeq = 1;

async function ensureUserColumns(): Promise<void> {
  const columns = [
    ['subscription_tier', "TEXT NOT NULL DEFAULT 'free'"],
    ['subscription_source', 'TEXT DEFAULT NULL'],
    ['premium_upgraded_at', 'TEXT DEFAULT NULL'],
    ['subscription_expires_at', 'TEXT DEFAULT NULL'],
    ['ai_processing_consent_at', 'TEXT DEFAULT NULL'],
  ] as const;
  for (const [col, def] of columns) {
    try {
      await db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def}`);
    } catch {
      // Column already exists.
    }
  }
}

async function createTestUser(opts: {
  username?: string;
  role?: string;
  authProvider?: string;
  subscriptionTier?: string;
  subscriptionSource?: string | null;
  subscriptionExpiresAt?: string | null;
  consent?: boolean;
} = {}): Promise<{ token: string; user: TestUser }> {
  const seq = nextUserSeq++;
  const username = opts.username || `vq_user_${seq}`;
  const email = `${username}@example.invalid`;
  const role = opts.role || 'member';
  const authProvider = opts.authProvider || 'email';
  const defaultCloset = `closet_${username}`;
  const consentAt = opts.consent === false ? '' : new Date().toISOString();
  const subscriptionTier = opts.subscriptionTier || 'free';
  const subscriptionSource = opts.subscriptionSource ?? null;
  const subscriptionExpiresAt = opts.subscriptionExpiresAt ?? null;
  const nowIso = new Date().toISOString();

  const inserted = await db
    .prepare(
      `INSERT INTO users (
         username, email, password_hash, display_name, role, auth_provider,
         default_closet, closet_name, verified_at, verification_hash,
         subscription_tier, subscription_source, subscription_expires_at,
         ai_processing_consent_at, created_at
       ) VALUES (?, ?, 'hash', ?, ?, ?, ?, ?, ?, 'vhash', ?, ?, ?, ?, ?)`
    )
    .run(
      username,
      email,
      username,
      role,
      authProvider,
      defaultCloset,
      `${username} closet`,
      nowIso,
      subscriptionTier,
      subscriptionSource,
      subscriptionExpiresAt,
      consentAt || null,
      nowIso
    );
  const id = Number(inserted.lastInsertRowid);
  const token = `tok_${username}_${seq}`;
  const user: TestUser = {
    id,
    username,
    email,
    role,
    auth_provider: authProvider,
    default_closet: defaultCloset,
    subscription_tier: subscriptionTier,
    subscription_source: subscriptionSource,
    subscription_expires_at: subscriptionExpiresAt,
    ai_processing_consent_at: consentAt,
  };
  // The closure transaction verifies the session again after acquiring the user lock.
  await db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashSessionToken(token), id, new Date(Date.now() + 3_600_000).toISOString());
  usersByToken.set(token, user);
  return { token, user };
}

async function seedUsageRows(
  userId: string,
  count: number,
  createdAtIso: string,
  status = 'ok'
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await db
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
         VALUES (?, 'garment_vision', 1, ?, NULL, ?)`
      )
      .run(userId, status, createdAtIso);
  }
}

async function callApi(
  method: string,
  urlPath: string,
  token: string,
  opts: { body?: Record<string, unknown>; headers?: Record<string, string> } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

before(async () => {
  await initDb();
  await ensureUserColumns();
  await ensureBillingTables(db);
  await ensureCbtGateTables(db);
  await ensureAiQuotaTable(db);

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  const router = express.Router();

  const requireStrictUserAuth: express.RequestHandler = (req, res, next) => {
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const userRow = usersByToken.get(token);
    if (!userRow) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const r = req as express.Request & {
      user?: Record<string, unknown>;
      userRow?: Record<string, unknown>;
      token?: string;
    };
    r.userRow = { ...userRow };
    r.user = {
      id: userRow.id,
      username: userRow.username,
      email: userRow.email,
      role: userRow.role,
      authProvider: userRow.auth_provider,
      defaultCloset: userRow.default_closet,
    };
    r.token = token;
    next();
  };

  const allowAll: express.RequestHandler = (_req, _res, next) => next();

  registerGarmentIngestRoutes(router, {
    db,
    requireStrictUserAuth,
    requirePermission: () => allowAll,
    resolveAuthorizedClosets: () => ({ ok: true, closets: [], primaryCloset: 'sample' }),
    SAMPLE_CAPSULE_CATALOG: [],
    LEGACY_SAMPLE_KEY_ALIASES: {},
    parseGarmentRow: (row: unknown) => row,
    checkRateLimit: () => ({ allowed: true, retryAfterSec: 0 }),
    MAX_GARMENT_WRITES_PER_WINDOW: 1000,
    analyzeGarmentPhotosImpl: (args: Record<string, unknown>) => currentAnalyzeStub(args),
  });

  const timeoutRouter = express.Router();
  registerGarmentIngestRoutes(timeoutRouter, {
    db,
    requireStrictUserAuth,
    requirePermission: () => allowAll,
    resolveAuthorizedClosets: () => ({ ok: true, closets: [], primaryCloset: 'sample' }),
    SAMPLE_CAPSULE_CATALOG: [],
    LEGACY_SAMPLE_KEY_ALIASES: {},
    parseGarmentRow: (row: unknown) => row,
    checkRateLimit: () => ({ allowed: true, retryAfterSec: 0 }),
    MAX_GARMENT_WRITES_PER_WINDOW: 1000,
    visionTimeoutMs: 40,
    analyzeGarmentPhotosImpl: (args: Record<string, unknown>) => currentAnalyzeStub(args),
  });
  app.use('/api-timeout', timeoutRouter);

  registerBillingAndAccountRoutes(router, {
    db,
    requireStrictUserAuth,
    formatUserPayload: async (u: unknown) => u,
    buildWishlistClosetKey,
    buildClosetInClause: (closets: string[], col: string) => ({
      clause: `${col} IN (${closets.map(() => '?').join(', ')})`,
      params: closets,
    }),
    safeParseJsonArray: (raw: unknown, fallback: unknown[] = []) => {
      if (typeof raw !== 'string') return fallback;
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : fallback;
      } catch {
        return fallback;
      }
    },
  });

  registerAuthAccountProfileRoutes(router, {
    requireStrictUserAuth,
    requirePermission: () => allowAll,
    clearSessionCookie: () => {},
    formatUserPayload: async (u: unknown) => u,
    canWriteClosetOwner: () => true,
    unlinkUploadIfUnreferenced: async () => {},
    checkRateLimit: () => ({ allowed: true, retryAfterSec: 0 }),
    limits: { MAX_WARDROBE_REGEN_PER_WINDOW: 10, MAX_ANALYTICS_READS_PER_WINDOW: 100, MAX_GARMENT_WRITES_PER_WINDOW: 100 },
    rateBuckets: new Map(),
    sanitizeOwnerPrefix: (v: string) => v,
    sanitizeSafeSlug: (v: string) => v,
  });

  app.use('/api', router);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => {
    if (!server) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
  try {
    await closeAndFlushDatabase();
  } catch {
    // ignore close error in temp teardown
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('garment vision quota API', () => {
  it('counts 1 per garment regardless of image count, decrements /auth/quota, and stores no image/garment data', async () => {
    const { token, user } = await createTestUser();
    currentAnalyzeStub = async () => ({
      category: 'outer',
      name_ko: '트렌치 코트',
      missing_fields: [],
    });

    const beforeQuota = await callApi('GET', '/api/auth/quota', token);
    assert.equal(beforeQuota.status, 200);
    const beforeVision = beforeQuota.json.vision as { used: number; limit: number; remaining: number };
    assert.equal(beforeVision.used, 0);
    assert.equal(beforeVision.limit, 15);
    assert.equal(beforeVision.remaining, 15);

    const analyzeRes = await callApi('POST', '/api/garments/vision-analyze', token, {
      body: {
        front_image: 'data:image/webp;base64,SECRET_FRONT_PHOTO',
        back_image: 'data:image/webp;base64,SECRET_BACK_PHOTO',
        tag_images: ['data:image/webp;base64,SECRET_TAG_1', 'data:image/webp;base64,SECRET_TAG_2'],
        lang: 'ko',
      },
    });
    assert.equal(analyzeRes.status, 200);
    const quotaAfter = analyzeRes.json.quota as { used: number; remaining: number };
    assert.equal(quotaAfter.used, 1);
    assert.equal(quotaAfter.remaining, 14);

    const afterQuota = await callApi('GET', '/api/auth/quota', token);
    const afterVision = afterQuota.json.vision as { used: number; remaining: number };
    assert.equal(afterVision.used, 1);
    assert.equal(afterVision.remaining, 14);

    const rows = await db
      .prepare('SELECT user_id, feature, units, status, meta_json FROM ai_usage_logs WHERE user_id = ?')
      .all(String(user.id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'ok');
    assert.equal(rows[0].units, 1);
    assert.equal(rows[0].meta_json, null);
    assert.equal(JSON.stringify(rows[0]).includes('SECRET_'), false);
    assert.equal(JSON.stringify(rows[0]).includes('트렌치'), false);
  });

  it('releases failed, refused, or timed-out analyses so they count as 0', async () => {
    const { token, user } = await createTestUser();
    currentAnalyzeStub = async () => {
      throw Object.assign(new Error('upstream timeout'), { status: 504 });
    };

    const failRes = await callApi('POST', '/api/garments/vision-analyze', token, {
      body: { front_image: 'data:image/webp;base64,AAAA', lang: 'ko' },
    });
    assert.equal(failRes.status, 504);

    const quotaRes = await callApi('GET', '/api/auth/quota', token);
    const vision = quotaRes.json.vision as { used: number; remaining: number; refunded: number };
    assert.equal(vision.used, 0);
    assert.equal(vision.remaining, 15);
    assert.equal(vision.refunded, 0);

    const rows = await db
      .prepare('SELECT status FROM ai_usage_logs WHERE user_id = ?')
      .all(String(user.id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'released');
  });

  it('enforces Free 15/24h window and returns exact 429 body without payment-push wording', async () => {
    const { token, user } = await createTestUser();
    const olderThan24h = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    const within24h = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    await seedUsageRows(String(user.id), 3, olderThan24h, 'ok');
    await seedUsageRows(String(user.id), 15, within24h, 'ok');

    const overRes = await callApi('POST', '/api/garments/vision-analyze', token, {
      body: { front_image: 'data:image/webp;base64,BBBB', lang: 'ko' },
    });
    assert.equal(overRes.status, 429);
    assert.equal(overRes.json.code, 'VISION_QUOTA_EXCEEDED');
    assert.equal(overRes.json.limit, 15);
    assert.equal(overRes.json.used, 15);
    assert.equal(overRes.json.remaining, 0);
    assert.equal(overRes.json.period, 'daily');
    assert.equal(overRes.json.tier, 'free');
    assert.equal(typeof overRes.json.resetAtIso, 'string');
    const koMsg = String(overRes.json.message || '');
    const enMsg = String(overRes.json.messageEn || '');
    assert.match(koMsg, /^최근 24시간에 옷 사진 자동 분석 15회를 모두 썼어요\./);
    assert.match(koMsg, /이후에 다시 할 수 있고, 지금은 직접 적어서 등록할 수 있어요\.$/);
    assert.match(enMsg, /15 automatic garment photo analyses in the last 24 hours/);
    assert.doesNotMatch(koMsg, PAYMENT_PUSH_RE);
    assert.doesNotMatch(enMsg, PAYMENT_PUSH_RE);
  });

  it('enforces Pro 300/30d window for paid, cbt_free, special, and bypasses cap for admin', async () => {
    const futureIso = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString();
    const cbtUser = await createTestUser({
      subscriptionTier: 'premium',
      subscriptionSource: 'cbt_free',
      subscriptionExpiresAt: futureIso,
    });
    const olderThan30d = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    const within30d = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    await seedUsageRows(String(cbtUser.user.id), 2, olderThan30d, 'ok');
    await seedUsageRows(String(cbtUser.user.id), 300, within30d, 'ok');

    const proOver = await callApi('POST', '/api/garments/vision-analyze', cbtUser.token, {
      body: { front_image: 'data:image/webp;base64,CCCC', lang: 'en' },
    });
    assert.equal(proOver.status, 429);
    assert.equal(proOver.json.code, 'VISION_QUOTA_EXCEEDED');
    assert.equal(proOver.json.limit, 300);
    assert.equal(proOver.json.used, 300);
    assert.equal(proOver.json.period, 'monthly');
    assert.equal(proOver.json.tier, 'pro');
    assert.match(String(proOver.json.message || ''), /최근 30일에 옷 사진 자동 분석 300회를 모두 썼어요\./);
    assert.match(String(proOver.json.error || ''), /last 30 days/);
    assert.doesNotMatch(String(proOver.json.message || ''), PAYMENT_PUSH_RE);

    const adminUser = await createTestUser({ role: 'admin' });
    await seedUsageRows(String(adminUser.user.id), 310, within30d, 'ok');
    currentAnalyzeStub = async () => ({ category: 'top', missing_fields: [] });
    const adminRes = await callApi('POST', '/api/garments/vision-analyze', adminUser.token, {
      body: { front_image: 'data:image/webp;base64,DDDD', lang: 'ko' },
    });
    assert.equal(adminRes.status, 200);

    const paidUser = await createTestUser({ subscriptionTier: 'free' });
    await db
      .prepare(
        `INSERT INTO subscriptions (user_id, plan_key, billing_cycle, provider, order_id, status, amount_krw, current_period_start, current_period_end)
         VALUES (?, 'pro_monthly', 'monthly', 'toss_portone', 'ord_paid_vq_1', 'active', 6900, ?, ?)`
      )
      .run(paidUser.user.id, new Date(Date.now() - 86_400_000).toISOString(), futureIso);
    const paidQuota = await callApi('GET', '/api/auth/quota', paidUser.token);
    assert.equal((paidQuota.json.vision as { limit: number; period: string }).limit, 300);
    assert.equal((paidQuota.json.vision as { limit: number; period: string }).period, 'monthly');

    const specialUser = await createTestUser({
      subscriptionTier: 'premium',
      subscriptionSource: 'promo',
      subscriptionExpiresAt: futureIso,
    });
    const specialQuota = await callApi('GET', '/api/auth/quota', specialUser.token);
    assert.equal((specialQuota.json.vision as { limit: number; period: string }).limit, 300);
    assert.equal((specialQuota.json.vision as { limit: number; period: string }).period, 'monthly');
  });

  it('allows only one of two concurrent calls to take the last remaining slot', async () => {
    const { token, user } = await createTestUser();
    const recentIso = new Date(Date.now() - 60_000).toISOString();
    await seedUsageRows(String(user.id), 14, recentIso, 'ok');

    let releaseFirst!: () => void;
    let markFirstEntered!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstEntered = new Promise<void>((resolve) => {
      markFirstEntered = resolve;
    });
    let started = 0;
    currentAnalyzeStub = async () => {
      started += 1;
      if (started === 1) markFirstEntered();
      await gate;
      return { category: 'bottom', missing_fields: [] };
    };

    const req1 = callApi('POST', '/api/garments/vision-analyze', token, {
      body: { front_image: 'data:image/webp;base64,CONC1', lang: 'ko' },
    });
    const req2 = callApi('POST', '/api/garments/vision-analyze', token, {
      body: { front_image: 'data:image/webp;base64,CONC2', lang: 'ko' },
    });
    await firstEntered;
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseFirst();

    const [res1, res2] = await Promise.all([req1, req2]);
    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 429]);
    assert.equal(started, 1);

    const quotaRes = await callApi('GET', '/api/auth/quota', token);
    const vision = quotaRes.json.vision as { used: number; remaining: number };
    assert.equal(vision.used, 15);
    assert.equal(vision.remaining, 0);
  });

  it('ties request ids to picture hashes, allows 2 free repeats, and counts from the 3rd repeat on', async () => {
    const { token, user } = await createTestUser();
    const recentIso = new Date(Date.now() - 60_000).toISOString();
    await seedUsageRows(String(user.id), 10, recentIso, 'ok');
    currentAnalyzeStub = async () => ({ category: 'shoes', missing_fields: [] });

    // Initial call counts (10 -> 11).
    const first = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'vision-key-abc-123' },
      body: {
        front_image: 'data:image/webp;base64,KEY1_SECRET_FRONT',
        back_image: 'data:image/webp;base64,KEY1_SECRET_BACK',
        tag_images: ['data:image/webp;base64,KEY1_SECRET_TAG'],
        lang: 'ko',
      },
    });
    assert.equal(first.status, 200);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 11);

    // Same key with different pictures counts as a new analysis (11 -> 12).
    const otherPictures = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'vision-key-abc-123' },
      body: {
        front_image: 'data:image/webp;base64,OTHER_SECRET_FRONT',
        back_image: 'data:image/webp;base64,KEY1_SECRET_BACK',
        tag_images: ['data:image/webp;base64,KEY1_SECRET_TAG'],
        lang: 'ko',
      },
    });
    assert.equal(otherPictures.status, 200);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 12);

    // Same key with same pictures: 1st and 2nd repeats run without counting (stays 12).
    const sameBody = {
      front_image: 'data:image/webp;base64,KEY1_SECRET_FRONT',
      back_image: 'data:image/webp;base64,KEY1_SECRET_BACK',
      tag_images: ['data:image/webp;base64,KEY1_SECRET_TAG'],
      lang: 'ko',
    };
    const repeat1 = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'vision-key-abc-123' },
      body: sameBody,
    });
    const repeat2 = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'vision-key-abc-123' },
      body: sameBody,
    });
    assert.equal(repeat1.status, 200);
    assert.equal(repeat2.status, 200);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 12);

    // 3rd repeat counts (12 -> 13) and 4th repeat also counts (13 -> 14).
    const repeat3 = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'vision-key-abc-123' },
      body: sameBody,
    });
    const repeat4 = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'vision-key-abc-123' },
      body: sameBody,
    });
    assert.equal(repeat3.status, 200);
    assert.equal(repeat4.status, 200);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 14);

    // Reservation rows store only the SHA-256 hex digest, never the picture data or raw key.
    const resRows = await db
      .prepare('SELECT request_key FROM ai_quota_reservations WHERE user_id = ?')
      .all(String(user.id));
    assert.equal(resRows.length, 2);
    for (const row of resRows) {
      const key = String(row.request_key || '');
      assert.equal(key.includes('SECRET_'), false);
      assert.equal(key.includes('vision-key-abc-123'), false);
      const parts = key.split('|');
      assert.equal(parts.length, 3);
      assert.match(parts[2], /^[a-f0-9]{64}$/);
    }

    // Move reservation past 10 minutes while at 15/15 -> new cycle is blocked with 429.
    await seedUsageRows(String(user.id), 1, recentIso, 'ok');
    const elevenMinAgo = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    await db
      .prepare('UPDATE ai_quota_reservations SET created_at = ?, updated_at = ? WHERE user_id = ?')
      .run(elevenMinAgo, elevenMinAgo, String(user.id));

    const expiredKey = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'vision-key-abc-123' },
      body: sameBody,
    });
    assert.equal(expiredKey.status, 429);
  });

  it('returns 409 ANALYSIS_IN_PROGRESS without a second AI call when the same key and pictures are running', async () => {
    const { token } = await createTestUser();
    let releaseFirst!: () => void;
    let markEntered!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    let calls = 0;
    currentAnalyzeStub = async () => {
      calls += 1;
      if (calls === 1) markEntered();
      await gate;
      return { category: 'top', missing_fields: [] };
    };
    const body = { front_image: 'data:image/webp;base64,INPROG', lang: 'ko' };
    const firstPromise = callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'in-progress-key-1' },
      body,
    });
    await entered;
    const second = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'in-progress-key-1' },
      body,
    });
    releaseFirst();
    const first = await firstPromise;

    assert.equal(first.status, 200);
    assert.equal(second.status, 409);
    assert.equal(second.json.code, 'ANALYSIS_IN_PROGRESS');
    assert.equal(calls, 1);
  });

  it('keeps repeat count across release and re-reservation, and counts success after failure', async () => {
    const { token, user } = await createTestUser();
    const keyHeaders = { 'X-Idempotency-Key': 'survive-release-key-1' };
    const body = { front_image: 'data:image/webp;base64,RETRY_SURVIVE', lang: 'ko' };

    // Original fails -> 0 counted.
    currentAnalyzeStub = async () => {
      throw Object.assign(new Error('fail'), { status: 502 });
    };
    assert.equal((await callApi('POST', '/api/garments/vision-analyze', token, { headers: keyHeaders, body })).status, 502);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 0);

    // Retry after failure succeeds -> 1 counted.
    currentAnalyzeStub = async () => ({ category: 'top', missing_fields: [] });
    assert.equal((await callApi('POST', '/api/garments/vision-analyze', token, { headers: keyHeaders, body })).status, 200);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 1);

    // Two free repeats after success -> still 1 counted.
    assert.equal((await callApi('POST', '/api/garments/vision-analyze', token, { headers: keyHeaders, body })).status, 200);
    assert.equal((await callApi('POST', '/api/garments/vision-analyze', token, { headers: keyHeaders, body })).status, 200);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 1);

    // 3rd repeat fails and releases -> replay_count stays 2 so 4th repeat MUST still count.
    currentAnalyzeStub = async () => {
      throw Object.assign(new Error('fail again'), { status: 503 });
    };
    assert.equal((await callApi('POST', '/api/garments/vision-analyze', token, { headers: keyHeaders, body })).status, 503);
    const resRow = await db
      .prepare('SELECT replay_count, status FROM ai_quota_reservations WHERE user_id = ?')
      .get(String(user.id));
    assert.equal(Number(resRow.replay_count), 2);
    assert.equal(resRow.status, 'released');

    currentAnalyzeStub = async () => ({ category: 'top', missing_fields: [] });
    assert.equal((await callApi('POST', '/api/garments/vision-analyze', token, { headers: keyHeaders, body })).status, 200);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 2);
  });

  it('frees unsettled pending slots after 5 minutes, counts late success even 1 over limit, and reports pending reset time', async () => {
    const { user } = await createTestUser();
    const t0 = Date.now();
    await seedUsageRows(String(user.id), 14, new Date(t0 - 60 * 60 * 1000).toISOString(), 'ok');
    const slot = await reserveAiQuotaSlot(db, {
      userId: user.id,
      subscriptionTier: 'free',
      feature: 'garment_vision',
      units: 1,
      requestId: 'stale-pending-1',
      nowMs: t0,
    });
    assert.equal(slot.allowed, true);
    assert.equal(slot.used, 15);

    // Full only because of the active pending slot -> reset time is t0 + 5 minutes.
    const blockedByPending = await reserveAiQuotaSlot(db, {
      userId: user.id,
      subscriptionTier: 'free',
      feature: 'garment_vision',
      units: 1,
      requestId: 'other-key-blocked',
      nowMs: t0 + 10_000,
    });
    assert.equal(blockedByPending.allowed, false);
    assert.equal(blockedByPending.resetAtIso, new Date(t0 + PENDING_QUOTA_TTL_MS).toISOString());

    const afterFourMin = await getUserAiQuotaSnapshot(db, {
      userId: user.id,
      subscriptionTier: 'free',
      nowMs: t0 + 4 * 60 * 1000,
    });
    assert.equal(afterFourMin.vision.used, 15);
    assert.equal(afterFourMin.vision.resetAtIso, new Date(t0 + PENDING_QUOTA_TTL_MS).toISOString());

    const afterSixMin = await getUserAiQuotaSnapshot(db, {
      userId: user.id,
      subscriptionTier: 'free',
      nowMs: t0 + 6 * 60 * 1000,
    });
    assert.equal(afterSixMin.vision.used, 14);

    // Another call takes the 15th slot after expiry; the late success still settles (16/15).
    const replacement = await reserveAiQuotaSlot(db, {
      userId: user.id,
      subscriptionTier: 'free',
      feature: 'garment_vision',
      units: 1,
      requestId: 'replacement-key',
      nowMs: t0 + 6 * 60 * 1000,
    });
    assert.equal(replacement.allowed, true);
    await settleAiQuotaSlot(db, {
      userId: user.id,
      subscriptionTier: 'free',
      feature: 'garment_vision',
      usageLogId: replacement.usageLogId,
      requestId: 'replacement-key',
      reservedAtIso: replacement.reservedAtIso,
      nowMs: t0 + 6 * 60 * 1000 + 1000,
    });

    const lateSettle = await settleAiQuotaSlot(db, {
      userId: user.id,
      subscriptionTier: 'free',
      feature: 'garment_vision',
      usageLogId: slot.usageLogId,
      requestId: 'stale-pending-1',
      reservedAtIso: slot.reservedAtIso,
      nowMs: t0 + 6 * 60 * 1000 + 2000,
    });
    assert.equal(lateSettle.settled, true);
    assert.equal(lateSettle.used, 16);
  });

  it('aborts hung vision calls at timeout without counting (4-minute production default)', async () => {
    assert.equal(GARMENT_VISION_TIMEOUT_MS, 100 * 1000);
    const { token } = await createTestUser();
    let aborted = false;
    currentAnalyzeStub = async (args) =>
      new Promise((_resolve, reject) => {
        const signal = args.signal as AbortSignal | undefined;
        signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('aborted'));
        });
      });

    const res = await fetch(`${baseUrl}/api-timeout/garments/vision-analyze`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ front_image: 'data:image/webp;base64,HANG', lang: 'ko' }),
    });
    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(res.status, 504);
    assert.equal(json.code, 'VISION_ANALYSIS_TIMEOUT');
    assert.equal(aborted, true);
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 0);
  });

  it('keeps own wishlist garment ids in export and hides unreadable packing items like GET /packing-lists', async () => {
    const { token, user } = await createTestUser();
    const other = await createTestUser();
    const wishKey = buildWishlistClosetKey(user.id) as string;
    const nowIso = new Date().toISOString();

    const insertGarment = async (closetOwner: string, ownerId: number, name: string, img: string) => {
      const r = await db
        .prepare(
          `INSERT INTO garments (
             closet_owner, owner_user_id, name, category, subcategory, color_name, color_hex,
             seasons, min_temp, max_temp, water_resistant, formality,
             brand, price, wear_count, status, image_url, notes,
             fabric, slot_key, base_glb, physics_preset, custom_texture, created_at
           ) VALUES (?, ?, ?, 'top', 'shirt', 'white', '#FFFFFF', '[]', 10, 25, 0, 'smart',
                     'Brand', 10000, 0, 'active', ?, '', 'cotton', 'top', 'top_shirt', 'drape', 0, ?)`
        )
        .run(closetOwner, ownerId, name, img, nowIso);
      return Number(r.lastInsertRowid);
    };
    const ownWishId = await insertGarment(wishKey, user.id, 'My Wish Shirt', '/seed/wish.webp');
    const foreignId = await insertGarment(other.user.default_closet, other.user.id, 'Secret Coat', '/uploads/secret.webp');

    await db
      .prepare("INSERT INTO outfits (closet_owner, title, occasion, season, item_ids, memo) VALUES (?, 'Wish Look', 'daily', 'all', ?, '')")
      .run(wishKey, JSON.stringify([ownWishId, foreignId]));
    await db
      .prepare("INSERT INTO wear_logs (closet_owner, worn_date, item_ids, status, counted_wears) VALUES (?, '2026-12-20', ?, 'worn', ?)")
      .run(user.default_closet, JSON.stringify([ownWishId, foreignId]), JSON.stringify([{ g: ownWishId, d: '2026-12-20' }, { g: foreignId, d: '2026-12-20' }]));
    await db
      .prepare("INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json) VALUES (?, 'Trip', 'Seoul', '2026-12-28', '2026-12-29', 'cold', ?)")
      .run(
        user.default_closet,
        JSON.stringify([
          { key: `g-${ownWishId}`, garment_id: ownWishId, name: 'My Wish Shirt', category: 'top', image_url: '/seed/wish.webp', qty: 1 },
          { key: `g-${foreignId}`, garment_id: foreignId, name: 'Secret Coat', category: 'outer', image_url: '/uploads/secret.webp', qty: 1 },
          { key: 'item-plain', garment_id: null, name: 'Toothbrush', qty: 1 },
        ])
      );

    const exported = await callApi('GET', '/api/account/export', token);
    assert.equal(exported.status, 200);
    const backup = exported.json.backup as {
      outfits: Array<{ item_ids: number[]; hidden_item_count?: number }>;
      wearLogs: Array<{ item_ids: number[]; hidden_item_count?: number }>;
      packingLists: Array<{ items_json: string; items: Array<Record<string, unknown>>; missing_item_count?: number }>;
    };
    assert.deepEqual(backup.outfits[0].item_ids, [ownWishId]);
    assert.equal(backup.outfits[0].hidden_item_count, 1);
    assert.deepEqual(backup.wearLogs[0].item_ids, [ownWishId]);
    assert.equal(backup.wearLogs[0].hidden_item_count, 1);

    const list = backup.packingLists[0];
    assert.equal(list.missing_item_count, 1);
    assert.equal(list.items.length, 2);
    assert.equal(list.items_json.includes('Secret Coat'), false);
    assert.equal(list.items_json.includes('secret.webp'), false);
    assert.equal(list.items_json.includes(String(foreignId)), false);
    assert.deepEqual(JSON.parse(list.items_json), list.items);
    assert.equal(list.items[0].garment_id, ownWishId);
    assert.equal(list.items[1].name, 'Toothbrush');
  });

  it('keeps the shared pool limit for onboarding demo visitor accounts', async () => {
    const visitor1 = await createTestUser({
      username: 'onboarding_demo_v_0123456789abcdef',
      authProvider: 'onboarding_demo',
    });
    const visitor2 = await createTestUser({
      username: 'onboarding_demo_v_fedcba9876543210',
      authProvider: 'onboarding_demo',
    });
    await db
      .prepare("DELETE FROM ai_usage_logs WHERE user_id = ? AND feature = 'garment_vision'")
      .run(ONBOARDING_DEMO_QUOTA_POOL);

    const recentIso = new Date(Date.now() - 30_000).toISOString();
    await seedUsageRows(ONBOARDING_DEMO_QUOTA_POOL, 14, recentIso, 'ok');
    currentAnalyzeStub = async () => ({ category: 'top', missing_fields: [] });

    const okRes = await callApi('POST', '/api/garments/vision-analyze', visitor1.token, {
      body: { front_image: 'data:image/webp;base64,DEMO1', lang: 'ko' },
    });
    assert.equal(okRes.status, 200);

    const blockedRes = await callApi('POST', '/api/garments/vision-analyze', visitor2.token, {
      body: { front_image: 'data:image/webp;base64,DEMO2', lang: 'ko' },
    });
    assert.equal(blockedRes.status, 429);
    assert.equal(blockedRes.json.code, 'VISION_QUOTA_EXCEEDED');
  });

  it('sweeps only garment_vision rows older than 40 days and keeps vton and telemetry rows', async () => {
    const { user } = await createTestUser();
    const nowMs = Date.now();
    const oldIso = new Date(nowMs - 41 * 24 * 60 * 60 * 1000).toISOString();
    const freshIso = new Date(nowMs - 39 * 24 * 60 * 60 * 1000).toISOString();

    await seedUsageRows(String(user.id), 1, oldIso, 'ok');
    await seedUsageRows(String(user.id), 1, freshIso, 'ok');
    await db
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
         VALUES (?, 'vton_synthesize', 1, 'ok', NULL, ?)`
      )
      .run(String(user.id), oldIso);
    await db
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
         VALUES (?, 'vton_finalize_telemetry', 0, 'telemetry', '{}', ?)`
      )
      .run(String(user.id), oldIso);
    await db
      .prepare(
        `INSERT INTO ai_quota_reservations (request_key, user_id, feature, units, status, created_at, updated_at)
         VALUES (?, ?, 'garment_vision', 1, 'consumed', ?, ?)`
      )
      .run(`${user.id}|garment_vision|old-res`, String(user.id), oldIso, oldIso);
    await db
      .prepare(
        `INSERT INTO ai_quota_reservations (request_key, user_id, feature, units, status, created_at, updated_at)
         VALUES (?, ?, 'garment_vision', 1, 'consumed', ?, ?)`
      )
      .run(`${user.id}|garment_vision|fresh-res`, String(user.id), freshIso, freshIso);
    await db
      .prepare(
        `INSERT INTO ai_quota_reservations (request_key, user_id, feature, units, status, created_at, updated_at)
         VALUES (?, ?, 'vton_synthesize', 1, 'consumed', ?, ?)`
      )
      .run(`${user.id}|vton_synthesize|old-vton`, String(user.id), oldIso, oldIso);

    const swept = await sweepExpiredAiUsageRows(db, nowMs, 40);
    assert.ok(swept.deletedUsageRows >= 1);
    assert.ok(swept.deletedReservations >= 1);

    const remainingUsage = await db
      .prepare('SELECT feature, status, created_at FROM ai_usage_logs WHERE user_id = ? ORDER BY feature, created_at')
      .all(String(user.id));
    assert.deepEqual(
      remainingUsage.map((r: { feature: string; status: string; created_at: string }) => [
        r.feature,
        r.status,
        r.created_at,
      ]),
      [
        ['garment_vision', 'ok', freshIso],
        ['vton_finalize_telemetry', 'telemetry', oldIso],
        ['vton_synthesize', 'ok', oldIso],
      ]
    );

    const remainingRes = await db
      .prepare('SELECT feature, created_at FROM ai_quota_reservations WHERE user_id = ? ORDER BY feature, created_at')
      .all(String(user.id));
    assert.deepEqual(
      remainingRes.map((r: { feature: string; created_at: string }) => [r.feature, r.created_at]),
      [
        ['garment_vision', freshIso],
        ['vton_synthesize', oldIso],
      ]
    );
  });

  it('aborts, releases, and counts 0 when the client disconnects before analysis ends', async () => {
    const { token, user } = await createTestUser();
    let markEntered!: () => void;
    let markAborted!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const abortedPromise = new Promise<void>((resolve) => {
      markAborted = resolve;
    });
    let aborted = false;
    currentAnalyzeStub = async (args) =>
      new Promise((_resolve, reject) => {
        const signal = args.signal as AbortSignal | undefined;
        signal?.addEventListener('abort', () => {
          aborted = true;
          markAborted();
          reject(new Error('aborted'));
        });
        markEntered();
      });

    const parsed = new URL(`${baseUrl}/api/garments/vision-analyze`);
    const body = JSON.stringify({ front_image: 'data:image/webp;base64,GONE1', lang: 'ko' });
    const req = http.request({
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'X-Idempotency-Key': 'client-gone-key-1',
      },
    });
    req.on('error', () => {
      // Expected after req.destroy() simulates client disconnect.
    });
    req.write(body);
    req.end();

    await entered;
    req.destroy();
    await abortedPromise;

    let usageRow: { status?: string } | undefined;
    let resRow: { status?: string } | undefined;
    for (let i = 0; i < 100; i += 1) {
      usageRow = (await db
        .prepare("SELECT status FROM ai_usage_logs WHERE user_id = ? AND feature = 'garment_vision'")
        .get(String(user.id))) as { status?: string } | undefined;
      resRow = (await db
        .prepare("SELECT status FROM ai_quota_reservations WHERE user_id = ? AND feature = 'garment_vision'")
        .get(String(user.id))) as { status?: string } | undefined;
      if (usageRow?.status === 'released' && resRow?.status === 'released') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.equal(aborted, true);
    assert.equal(usageRow?.status, 'released');
    assert.equal(resRow?.status, 'released');
    assert.equal(((await callApi('GET', '/api/auth/quota', token)).json.vision as { used: number }).used, 0);
  });

  it('writes no rows when the account is deleted while analysis runs or before reserve', async () => {
    const { token, user } = await createTestUser();
    let markEntered!: () => void;
    let releaseAnalysis!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseAnalysis = resolve;
    });
    currentAnalyzeStub = async () => {
      markEntered();
      await gate;
      return { category: 'top', missing_fields: [] };
    };

    const firstPromise = callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'delete-mid-run-1' },
      body: { front_image: 'data:image/webp;base64,DELMID', lang: 'ko' },
    });
    await entered;

    const delRes = await callApi('DELETE', '/api/auth/account', token, {
      body: await deletionBody(baseUrl, token),
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.purged, true);

    releaseAnalysis();
    const firstRes = await firstPromise;
    assert.equal(firstRes.status, 401);
    assert.equal(firstRes.json.error, '정식 로그인 계정에서만 사용할 수 있는 기능입니다.');

    const usageAfterSettle = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE user_id = ?')
      .get(String(user.id))) as { cnt?: number } | undefined;
    const resAfterSettle = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_quota_reservations WHERE user_id = ?')
      .get(String(user.id))) as { cnt?: number } | undefined;
    assert.equal(Number(usageAfterSettle?.cnt ?? 0), 0);
    assert.equal(Number(resAfterSettle?.cnt ?? 0), 0);

    const lateReserve = await reserveAiQuotaSlot(db, {
      userId: user.id,
      subscriptionTier: 'free',
      feature: 'garment_vision',
      units: 1,
      requestId: 'after-delete-1',
    });
    assert.equal(lateReserve.allowed, false);
    assert.equal(lateReserve.userDeleted, true);

    const lateRoute = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'after-delete-route-1' },
      body: { front_image: 'data:image/webp;base64,DELAFTER', lang: 'ko' },
    });
    // The member's AI consent went with the account, so the consent check answers first.
    assert.equal(lateRoute.status, 428);

    const usageAfterRoute = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE user_id = ?')
      .get(String(user.id))) as { cnt?: number } | undefined;
    const resAfterRoute = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_quota_reservations WHERE user_id = ?')
      .get(String(user.id))) as { cnt?: number } | undefined;
    assert.equal(Number(usageAfterRoute?.cnt ?? 0), 0);
    assert.equal(Number(resAfterRoute?.cnt ?? 0), 0);
  });

  it('removes ai_usage_logs and ai_quota_reservations rows when an account is deleted', async () => {
    const { token, user } = await createTestUser();
    currentAnalyzeStub = async () => ({ category: 'top', missing_fields: [] });

    const analyzeRes = await callApi('POST', '/api/garments/vision-analyze', token, {
      headers: { 'X-Idempotency-Key': 'delete-me-key-1' },
      body: { front_image: 'data:image/webp;base64,DEL1', lang: 'ko' },
    });
    assert.equal(analyzeRes.status, 200);

    const delRes = await callApi('DELETE', '/api/auth/account', token, {
      body: await deletionBody(baseUrl, token),
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.purged, true);

    const usageLeft = await db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE user_id = ?')
      .get(String(user.id));
    const resLeft = await db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_quota_reservations WHERE user_id = ?')
      .get(String(user.id));
    assert.equal(Number(usageLeft?.cnt ?? 0), 0);
    assert.equal(Number(resLeft?.cnt ?? 0), 0);
  });
});
