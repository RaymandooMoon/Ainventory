import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, describe, it } from 'node:test';
import { encodeRgbaToPngDataUrl } from '../../server/vtonQcMiddleware.js';
import type { NextFunction, Request, Response } from 'express';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-p0-sec-storage-'));
const isolatedDbPath = path.join(tmpRoot, 'p0-test.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;

const [
  { default: express },
  {
    QUOTA_WINDOW_MS,
    checkAndConsumeAiQuota,
    ensureAiQuotaTable,
    getAiUsageDailySummary,
  },
  { createDatabaseAdapter, createPostgresAdapterFromPool },
  { createStorageAdapter },
  { createGcsUploadHandler },
  { createVtonRouter },
  {
    LOCAL_VTON_CACHE_TTL_MS,
    sweepLocalVtonDiskCache,
    synthesizeVtonLook,
  },
  { mountOnboardingRoutes },
  {
    DEFAULT_GEMINI_GARMENT_LOOKUP_MODEL,
    DEFAULT_GEMINI_GARMENT_VISION_MODEL,
    DEFAULT_GEMINI_STUDIO_CUTOUT_MODEL,
    resolveGarmentLookupModel,
    resolveGarmentVisionModel,
    resolveStudioCutoutModel,
  },
  { createCorsMiddleware, parseAllowedOrigins },
  dbMod,
] = await Promise.all([
  import('express'),
  import('../../server/aiQuotaService.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/storageAdapter.js'),
  import('../../server/start.js'),
  import('../../server/vtonRouter.js'),
  import('../../server/vtonService.js'),
  import('../../server/onboardingRoutes.js'),
  import('../../server/garmentVisionService.js'),
  import('../../server/cors.js'),
  import('../../server/db.js'),
]);

const TINY_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

after(async () => {
  if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
    (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

async function startTempServer(app: ReturnType<typeof express>) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('P0 #1 — server/aiQuotaService.js (DB-Backed Daily AI Quota & Summary)', () => {
  it('enforces per-feature 24h quotas, multi-unit deduction, admin bypass, and daily summary', async () => {
    const quotaDbPath = path.join(tmpRoot, 'quota-unit.db');
    const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: quotaDbPath });
    const prevVtonLimit = process.env.CBT_DAILY_VTON_LIMIT;
    const prevVisionLimit = process.env.CBT_DAILY_VISION_LIMIT;

    try {
      process.env.CBT_DAILY_VTON_LIMIT = '3';
      process.env.CBT_DAILY_VISION_LIMIT = '2';

      await ensureAiQuotaTable(db);
      const nowMs = Date.UTC(2026, 4, 15, 12, 0, 0);

      // 1) Old entry (>24h ago) must not count toward current window
      const staleIso = new Date(nowMs - QUOTA_WINDOW_MS - 60_000).toISOString();
      await db
        .prepare(
          `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
           VALUES (?, ?, ?, 'ok', NULL, ?)`
        )
        .run('u100', 'vton_synthesize', 10, staleIso);

      // 2) Single VTON (1 unit) + 360° VTON (2 units) = 3 units (at cap)
      const q1 = await checkAndConsumeAiQuota(db, {
        userId: 'u100',
        role: 'member',
        feature: 'vton_synthesize',
        units: 1,
        nowMs,
      });
      assert.equal(q1.allowed, true);
      assert.equal(q1.used, 1);
      assert.equal(q1.limit, 3);
      assert.equal(q1.remaining, 2);

      const q2 = await checkAndConsumeAiQuota(db, {
        userId: 'u100',
        role: 'member',
        feature: 'vton_synthesize',
        units: 2,
        nowMs: nowMs + 1000,
      });
      assert.equal(q2.allowed, true);
      assert.equal(q2.used, 3);
      assert.equal(q2.remaining, 0);

      // 3) Exceeding cap is rejected without mutating usage
      const q3 = await checkAndConsumeAiQuota(db, {
        userId: 'u100',
        role: 'member',
        feature: 'vton_synthesize',
        units: 1,
        nowMs: nowMs + 2000,
      });
      assert.equal(q3.allowed, false);
      assert.equal(q3.used, 3);
      assert.equal(q3.limit, 3);
      assert.equal(q3.remaining, 0);
      assert.ok(Date.parse(q3.resetAtIso) > nowMs);

      // 4) Admin bypasses cap while still logging usage
      for (let i = 0; i < 4; i += 1) {
        const adminQuota = await checkAndConsumeAiQuota(db, {
          userId: 'admin_1',
          role: 'admin',
          feature: 'garment_vision',
          units: 1,
          nowMs: nowMs + 3000 + i * 1000,
        });
        assert.equal(adminQuota.allowed, true);
        assert.equal(adminQuota.limit, 2);
        assert.equal(adminQuota.used, i + 1);
      }

      // 5) Daily summary aggregates only entries >= sinceIso across users/features
      const summary = await getAiUsageDailySummary(db, {
        sinceIso: new Date(nowMs - 60_000).toISOString(),
      });
      assert.equal(summary.totalCalls, 6); // 2 vton calls + 4 admin vision calls
      assert.equal(summary.totalUnits, 7); // (1 + 2) + 4
      assert.equal(summary.uniqueUsers, 2);
      assert.deepEqual(summary.byFeature.vton_synthesize, { calls: 2, units: 3 });
      assert.deepEqual(summary.byFeature.garment_vision, { calls: 4, units: 4 });
    } finally {
      if (prevVtonLimit === undefined) delete process.env.CBT_DAILY_VTON_LIMIT;
      else process.env.CBT_DAILY_VTON_LIMIT = prevVtonLimit;
      if (prevVisionLimit === undefined) delete process.env.CBT_DAILY_VISION_LIMIT;
      else process.env.CBT_DAILY_VISION_LIMIT = prevVisionLimit;
      closeAndFlush();
    }
  });

  it('translates ai_usage_logs DDL & DML cleanly for PostgreSQL via dbAdapter', async () => {
    const executedSql: string[] = [];
    const mockClient = {
      async query(sql: string) {
        executedSql.push(sql);
        if (/SELECT\s+COALESCE/i.test(sql)) {
          return { rows: [{ used_units: 0, oldest_created_at: null }], rowCount: 1 };
        }
        if (/^INSERT\s+INTO\s+ai_usage_logs/i.test(sql.trim())) {
          return { rows: [{ id: 1 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const mockPool = {
      async query(sql: string) {
        return mockClient.query(sql);
      },
      async connect() {
        return mockClient;
      },
      async end() {},
    };

    const { db } = createPostgresAdapterFromPool(mockPool);
    await ensureAiQuotaTable(db);
    const res = await checkAndConsumeAiQuota(db, {
      userId: 'pg_user_1',
      role: 'member',
      feature: 'vton_synthesize',
      units: 1,
    });
    assert.equal(res.allowed, true);
    assert.ok(
      executedSql.some((s) => /SERIAL PRIMARY KEY/i.test(s) && /ai_usage_logs/i.test(s)),
      'Expected PostgreSQL SERIAL PRIMARY KEY translation for ai_usage_logs'
    );
    assert.ok(
      executedSql.some((s) => /INSERT INTO ai_usage_logs[\s\S]+RETURNING id/i.test(s)),
      'Expected PostgreSQL RETURNING id on INSERT INTO ai_usage_logs'
    );
    assert.ok(
      executedSql.some((s) => /\$1/.test(s) && !/\?/.test(s)),
      'Expected positional $1 placeholders for PostgreSQL'
    );
  });
});

describe('P0 #2 — server/start.js GCS Upload Serving Contract (Raw Binary Buffer)', () => {
  it('destructures { buffer, contentType } from storage.readUploadBuffer and serves raw bytes on GET and empty body on HEAD', async () => {
    const gcsTestDbPath = path.join(tmpRoot, 'gcs-upload-test.db');
    const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: gcsTestDbPath });

    await db.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT, default_closet TEXT);
      CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER, expires_at TEXT);
      CREATE TABLE garments (id INTEGER PRIMARY KEY AUTOINCREMENT, closet_owner TEXT, image_url TEXT, back_image_url TEXT, original_front_url TEXT);
      CREATE TABLE shopping_checks (id INTEGER PRIMARY KEY AUTOINCREMENT, closet_owner TEXT, image_url TEXT, picture_released INTEGER NOT NULL DEFAULT 0);
    `);

    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    await db
      .prepare('INSERT INTO users (id, role, default_closet) VALUES (1, ?, ?)')
      .run('member', 'closet_u1');
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, 1, ?)')
      .run('valid-gcs-session-token', futureIso);
    await db
      .prepare('INSERT INTO garments (closet_owner, image_url) VALUES (?, ?)')
      .run('closet_u1', '/uploads/closet_u1-coat.webp');
    await db
      .prepare('INSERT INTO garments (closet_owner, image_url) VALUES (?, ?)')
      .run('closet_other', '/uploads/closet_other-secret.webp');

    const rawWebpBytes = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
      0x20, 0x01, 0x02, 0x03, 0x04,
    ]);
    const savedObjects = new Map<string, Buffer>([
      ['test-private/uploads/closet_u1-coat.webp', rawWebpBytes],
      ['test-private/uploads/closet_other-secret.webp', Buffer.from('secret-bytes')],
    ]);

    const mockGcsClient = {
      bucket(bucketName: string) {
        return {
          file(objectName: string) {
            const key = `${bucketName}/${objectName}`;
            return {
              async exists() {
                return [savedObjects.has(key)];
              },
              async download() {
                return [savedObjects.get(key)];
              },
            };
          },
        };
      },
    };

    const gcsStorage = createStorageAdapter({
      privateBucket: 'test-private',
      storageClient: mockGcsClient,
    });
    assert.equal(gcsStorage.mode, 'gcs');

    const app = express();
    app.use(
      '/uploads',
      createGcsUploadHandler({
        db,
        storage: gcsStorage,
        getAuthorizedClosets: async (_d: unknown, session: { default_closet: string }) => ({
          realClosets: [session.default_closet],
          sharedClosets: [],
          wishlistCloset: null,
          allReadable: [session.default_closet],
          allWritable: [session.default_closet],
        }),
      })
    );

    const srv = await startTempServer(app);
    try {
      // 1) Unauthenticated -> 401
      const unauthRes = await fetch(`${srv.baseUrl}/uploads/closet_u1-coat.webp`);
      assert.equal(unauthRes.status, 401);

      // 2) Cross-tenant garment -> 404
      const otherRes = await fetch(`${srv.baseUrl}/uploads/closet_other-secret.webp`, {
        headers: { Authorization: 'Bearer valid-gcs-session-token' },
      });
      assert.equal(otherRes.status, 404);

      // 3) Authorized GET -> raw binary WebP bytes with accurate Content-Type & Content-Length (NOT JSON!)
      const getRes = await fetch(`${srv.baseUrl}/uploads/closet_u1-coat.webp`, {
        headers: { Authorization: 'Bearer valid-gcs-session-token' },
      });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get('content-type'), 'image/webp');
      assert.equal(getRes.headers.get('content-length'), String(rawWebpBytes.length));
      const bodyBuf = Buffer.from(await getRes.arrayBuffer());
      assert.deepEqual(bodyBuf, rawWebpBytes);

      // 4) Authorized HEAD -> 200 with Content-Length and empty body
      const headRes = await fetch(`${srv.baseUrl}/uploads/closet_u1-coat.webp`, {
        method: 'HEAD',
        headers: { Authorization: 'Bearer valid-gcs-session-token' },
      });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get('content-type'), 'image/webp');
      assert.equal(headRes.headers.get('content-length'), String(rawWebpBytes.length));
      const headBuf = Buffer.from(await headRes.arrayBuffer());
      assert.equal(headBuf.length, 0);

      // 5) Missing object in GCS even if DB row exists -> 404
      savedObjects.delete('test-private/uploads/closet_u1-coat.webp');
      const missingRes = await fetch(`${srv.baseUrl}/uploads/closet_u1-coat.webp`, {
        headers: { Authorization: 'Bearer valid-gcs-session-token' },
      });
      assert.equal(missingRes.status, 404);
    } finally {
      await srv.close();
      closeAndFlush();
    }
  });
});

// The smallest picture the server takes for a real one: 64x64.
const REAL_PNG_DATA_URL = encodeRgbaToPngDataUrl(
  64,
  64,
  new Uint8ClampedArray(64 * 64 * 4).fill(255)
);

describe('P0 #3 — server/vtonRouter.js Sample Spend Hole Closure & Daily Quota', () => {
  it('blocks unauthenticated X-Demo-Mode: sample from invoking live paid Gemini VTON and enforces daily quota for authenticated users', async () => {
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAllowMock = process.env.VTON_ALLOW_MOCK_SAMPLE;
    const prevDailyLimit = process.env.CBT_DAILY_VTON_LIMIT;

    let synthSpyCalls = 0;
    const mockSynthesize = async (params: Record<string, unknown>) => {
      synthSpyCalls += 1;
      const base = {
        ok: true,
        cached: false,
        mode: '2d-vton',
        layout: params.turnaroundSheet ? 'turnaround_4x2' : 'single',
        viewAngleDeg: 0,
      };
      // A run without an AI picture gives the try back, so only members' runs return one here.
      return params.isSampleGuest
        ? { ...base, provider: 'flatlay-fallback', model: null, geminiUsed: false, compositeImageUrl: null, fallbackReason: 'mock_stub' }
        : { ...base, provider: 'gemini-vton', model: 'test', geminiUsed: true, compositeImageUrl: REAL_PNG_DATA_URL };
    };

    // Provision a regular member, a premium member, and an admin in isolated default DB
    const db = dbMod.default;
    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    const memberToken = `tok_member_${crypto.randomBytes(8).toString('hex')}`;
    const premiumToken = `tok_prem_${crypto.randomBytes(8).toString('hex')}`;
    const adminToken = `tok_admin_${crypto.randomBytes(8).toString('hex')}`;

    const memberInsert = await db
      .prepare(
        `INSERT INTO users (username, password_hash, display_name, role, default_closet, subscription_tier, ai_processing_consent_at)
         VALUES (?, 'hash', 'Quota Member', 'member', 'closet_quota_member', 'free', '2026-12-21T00:00:00.000Z')`
      )
      .run(`quota_member_${Date.now()}`);
    const premiumInsert = await db
      .prepare(
        `INSERT INTO users (username, password_hash, display_name, role, default_closet, subscription_tier, ai_processing_consent_at)
         VALUES (?, 'hash', 'Quota Premium', 'member', 'closet_quota_prem', 'premium', '2026-12-21T00:00:00.000Z')`
      )
      .run(`quota_prem_${Date.now()}`);
    const adminUser = (await db
      .prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)
      .get()) as { id: number };
    // Admins go through the same AI-processing consent gate as members.
    await db
      .prepare('UPDATE users SET ai_processing_consent_at = ? WHERE id = ?')
      .run('2026-12-21T00:00:00.000Z', adminUser.id);

    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(memberToken, memberInsert.lastInsertRowid, futureIso);
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(premiumToken, premiumInsert.lastInsertRowid, futureIso);
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(adminToken, adminUser.id, futureIso);

    const appLive = express();
    appLive.use('/api/vton', createVtonRouter());
    const liveSrv = await startTempServer(appLive);

    const appGuardedSpy = express();
    appGuardedSpy.use(
      '/api/vton',
      createVtonRouter({
        synthesizeVtonLookImpl: mockSynthesize,
        enforceSampleAuthGate: true,
      })
    );
    const spySrv = await startTempServer(appGuardedSpy);

    try {
      // 1) When GEMINI_API_KEY is configured, unauthenticated X-Demo-Mode: sample MUST be blocked with 401
      delete process.env.VTON_ALLOW_MOCK_SAMPLE;
      process.env.NODE_ENV = 'development';
      const mockGeminiFixture = ['unit', 'gemini', 'security', 'fixture'].join('-');
      process.env.GEMINI_API_KEY = mockGeminiFixture;

      const blockedLiveRes = await fetch(`${liveSrv.baseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Mode': 'sample',
        },
        body: JSON.stringify({ slots: { top: { name: '셔츠', category: 'top' } } }),
      });
      assert.equal(blockedLiveRes.status, 401);
      const blockedLiveBody = (await blockedLiveRes.json()) as {
        error?: string;
        message?: string;
      };
      assert.equal(blockedLiveBody.error, 'AUTH_REQUIRED_FOR_VTON');
      assert.equal(blockedLiveBody.message, '로그인 후 AI 피팅을 이용할 수 있습니다.');

      // 2) Spy synthesizer is NEVER invoked when X-Demo-Mode: sample is blocked
      synthSpyCalls = 0;
      const blockedSpyRes = await fetch(`${spySrv.baseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Mode': 'sample',
        },
        body: JSON.stringify({ slots: { top: { name: '셔츠', category: 'top' } } }),
      });
      assert.equal(blockedSpyRes.status, 401);
      assert.equal(synthSpyCalls, 0);

      // 3) In production, even VTON_ALLOW_MOCK_SAMPLE=true cannot bypass auth gate
      process.env.NODE_ENV = 'production';
      process.env.VTON_ALLOW_MOCK_SAMPLE = 'true';
      const prodBlockedRes = await fetch(`${liveSrv.baseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Mode': 'sample',
        },
        body: JSON.stringify({ slots: { top: { name: '셔츠', category: 'top' } } }),
      });
      assert.equal(prodBlockedRes.status, 401);

      // 4) In non-production with VTON_ALLOW_MOCK_SAMPLE=true, mock sample synthesis is permitted
      process.env.NODE_ENV = 'development';
      process.env.VTON_ALLOW_MOCK_SAMPLE = 'true';
      const allowedMockRes = await fetch(`${spySrv.baseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Mode': 'sample',
        },
        body: JSON.stringify({ slots: { top: { name: '셔츠', category: 'top' } } }),
      });
      assert.equal(allowedMockRes.status, 200);
      assert.equal(synthSpyCalls, 1);

      // 5) Direct synthesizeVtonLook defense-in-depth never invokes live Gemini for sample guests
      delete process.env.VTON_ALLOW_MOCK_SAMPLE;
      const directRes = (await synthesizeVtonLook({
        isSampleGuest: true,
        isAuthenticated: false,
        slots: { top: { name: '화이트 셔츠', category: 'top', color_hex: '#FFFFFF' } },
      })) as { geminiUsed?: boolean; provider?: string; fallbackReason?: string };
      assert.equal(directRes.geminiUsed, false);
      assert.equal(directRes.provider, 'flatlay-fallback');
      assert.equal(directRes.fallbackReason, 'auth_required_for_vton');

      // 6) Daily VTON quota enforcement: limit=2 -> 2 single calls OK, 3rd returns 429 DAILY_VTON_QUOTA_EXCEEDED
      process.env.CBT_DAILY_VTON_LIMIT = '2';
      for (let i = 0; i < 2; i += 1) {
        const okRes = await fetch(`${spySrv.baseUrl}/api/vton/synthesize`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${memberToken}`,
          },
          body: JSON.stringify({ slots: { top: { name: '셔츠', category: 'top' } } }),
        });
        assert.equal(okRes.status, 200);
      }

      const overQuotaRes = await fetch(`${spySrv.baseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({ slots: { top: { name: '셔츠', category: 'top' } } }),
      });
      assert.equal(overQuotaRes.status, 429);
      const overQuotaBody = (await overQuotaRes.json()) as {
        error?: string;
        used?: number;
        limit?: number;
        remaining?: number;
        period?: string;
        resetAtIso?: string;
        message?: string;
      };
      assert.equal(overQuotaBody.error, 'DAILY_VTON_QUOTA_EXCEEDED');
      assert.equal(overQuotaBody.used, 2);
      assert.equal(overQuotaBody.limit, 2);
      assert.equal(overQuotaBody.remaining, 0);
      assert.ok(overQuotaBody.resetAtIso && Number.isFinite(Date.parse(overQuotaBody.resetAtIso)));
      const expectedResetText = new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(Date.parse(overQuotaBody.resetAtIso)));
      const expectedWindowLabel = overQuotaBody.period === 'monthly' ? '최근 30일' : '최근 24시간';
      assert.equal(
        overQuotaBody.message,
        `${expectedWindowLabel} AI 피팅 이용 한도에 도달했어요. ${expectedResetText}부터 다시 이용할 수 있어요.`
      );

      // 7) Unified 360° 4x2 turnaround consumes 1 unit per call (2 calls OK under limit=2, 3rd returns 429)
      for (let i = 0; i < 2; i += 1) {
        const res360 = await fetch(`${spySrv.baseUrl}/api/vton/synthesize`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${premiumToken}`,
          },
          body: JSON.stringify({
            turnaroundSheet: true,
            turnaroundLayout: 'turnaround_4x2',
            slots: { top: { name: '셔츠', category: 'top' } },
          }),
        });
        assert.equal(res360.status, 200);
      }

      const third360OverQuotaRes = await fetch(`${spySrv.baseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${premiumToken}`,
        },
        body: JSON.stringify({
          turnaroundSheet: true,
          turnaroundLayout: 'turnaround_4x2',
          slots: { top: { name: '셔츠', category: 'top' } },
        }),
      });
      assert.equal(third360OverQuotaRes.status, 429);

      // 8) Admin bypasses daily quota cap
      for (let i = 0; i < 3; i += 1) {
        const adminRes = await fetch(`${spySrv.baseUrl}/api/vton/synthesize`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ slots: { top: { name: '셔츠', category: 'top' } } }),
        });
        assert.equal(adminRes.status, 200);
      }
    } finally {
      if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGeminiKey;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevAllowMock === undefined) delete process.env.VTON_ALLOW_MOCK_SAMPLE;
      else process.env.VTON_ALLOW_MOCK_SAMPLE = prevAllowMock;
      if (prevDailyLimit === undefined) delete process.env.CBT_DAILY_VTON_LIMIT;
      else process.env.CBT_DAILY_VTON_LIMIT = prevDailyLimit;
      await liveSrv.close();
      await spySrv.close();
    }
  });
});

describe('P0 #4 — server/onboardingRoutes.js Photo Vision Rate Limit & Daily Quota', () => {
  it('enforces DB daily onboarding_vision quota and per-user/IP rate limit returning HTTP 429', async () => {
    const onboardingDbPath = path.join(tmpRoot, 'onboarding-quota.db');
    const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: onboardingDbPath });
    await db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT,
        role TEXT,
        gender TEXT,
        gender_locked INTEGER DEFAULT 0,
        age_group TEXT,
        age INTEGER,
        ai_processing_consent_at TEXT
      );
    `);
    // Consented member: the Gemini pre-analysis (and its quota) only runs with AI-processing consent.
    await db
      .prepare('INSERT INTO users (id, username, role, ai_processing_consent_at) VALUES (1, ?, ?, ?)')
      .run('onboard_user', 'member', '2026-12-21T00:00:00.000Z');

    const prevLimit = process.env.CBT_DAILY_ONBOARDING_LIMIT;
    process.env.CBT_DAILY_ONBOARDING_LIMIT = '2';

    const app = express();
    app.use(express.json());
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
      resolveAuthorizedClosets: () => ({ ok: true, primaryCloset: 'closet_1' }),
      resolveManifestSlotAndGlb: () => ({ slotKey: 'top', baseGlb: 'top.glb', physicsPreset: 'cotton' }),
      parseGarmentRow: (r: unknown) => r,
      onboardingPhotoAnalyzer: async () => ({
        gender: 'male',
        ageGroup: '30s',
        estimatedHeightCm: 175,
        estimatedWeightKg: 72,
        estimatedBodyFatPct: 16,
        inbodyType: 'balanced',
        photoScope: 'upper_body',
        confidence: 'high',
      }),
      photoRateMax: 4,
    });
    app.use('/api', router);

    const srv = await startTempServer(app);
    try {
      // Invalid payload -> 400 and should NOT consume daily DB quota
      const badRes = await fetch(`${srv.baseUrl}/api/auth/onboarding/analyze-photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: 'invalid' }),
      });
      assert.equal(badRes.status, 400);

      // 1st & 2nd valid requests -> 200
      for (let i = 0; i < 2; i += 1) {
        const okRes = await fetch(`${srv.baseUrl}/api/auth/onboarding/analyze-photo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageDataUrl: TINY_JPEG_DATA_URL }),
        });
        assert.equal(okRes.status, 200);
      }

      // 3rd valid request -> 429 DAILY_ONBOARDING_QUOTA_EXCEEDED
      const quotaRes = await fetch(`${srv.baseUrl}/api/auth/onboarding/analyze-photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: TINY_JPEG_DATA_URL }),
      });
      assert.equal(quotaRes.status, 429);
      const quotaBody = (await quotaRes.json()) as { error?: string; used?: number; limit?: number };
      assert.equal(quotaBody.error, 'DAILY_ONBOARDING_QUOTA_EXCEEDED');
      assert.equal(quotaBody.used, 2);
      assert.equal(quotaBody.limit, 2);

      // 5th total request (exceeds photoRateMax=4) -> 429 RATE_LIMITED with Retry-After
      const rateRes = await fetch(`${srv.baseUrl}/api/auth/onboarding/analyze-photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: TINY_JPEG_DATA_URL }),
      });
      assert.equal(rateRes.status, 429);
      assert.ok(Number(rateRes.headers.get('retry-after')) >= 1);
      const rateBody = (await rateRes.json()) as { error?: string };
      assert.equal(rateBody.error, 'RATE_LIMITED');
    } finally {
      if (prevLimit === undefined) delete process.env.CBT_DAILY_ONBOARDING_LIMIT;
      else process.env.CBT_DAILY_ONBOARDING_LIMIT = prevLimit;
      await srv.close();
      closeAndFlush();
    }
  });
});

describe('P0 #5 — server/vtonService.js 24h Local Disk Cache TTL Eviction', () => {
  it('sweeps expired cache files older than 24h by mtimeMs while preserving fresh entries', () => {
    assert.equal(LOCAL_VTON_CACHE_TTL_MS, 24 * 60 * 60 * 1000);

    const cacheDir = path.join(tmpRoot, 'vton-ttl-cache');
    fs.mkdirSync(cacheDir, { recursive: true });

    const expiredKey = `combo-${'a'.repeat(64)}`;
    const freshKey = `combo-${'b'.repeat(64)}`;
    const expiredPath = path.join(cacheDir, `${expiredKey}.json`);
    const freshPath = path.join(cacheDir, `${freshKey}.json`);

    const nowMs = Date.now();
    const expiredTime = new Date(nowMs - LOCAL_VTON_CACHE_TTL_MS - 10 * 60 * 1000);
    const freshTime = new Date(nowMs - 60 * 1000);

    fs.writeFileSync(
      expiredPath,
      JSON.stringify({ cacheKey: expiredKey, dataUrl: 'data:image/png;base64,AA==' })
    );
    fs.writeFileSync(
      freshPath,
      JSON.stringify({ cacheKey: freshKey, dataUrl: 'data:image/png;base64,BB==' })
    );
    fs.utimesSync(expiredPath, expiredTime, expiredTime);
    fs.utimesSync(freshPath, freshTime, freshTime);

    const result = sweepLocalVtonDiskCache({
      cacheDir,
      ttlMs: LOCAL_VTON_CACHE_TTL_MS,
      nowMs,
      maxEntries: 120,
    });

    assert.equal(result.removedExpired, 1);
    assert.equal(result.removedOverflow, 0);
    assert.equal(result.remaining, 1);
    assert.equal(fs.existsSync(expiredPath), false);
    assert.equal(fs.existsSync(freshPath), true);
  });
});

describe('P0 #6 — server/garmentVisionService.js Env-Overridable Model IDs', () => {
  it('defaults to existing models and honors GEMINI_*_MODEL env overrides', () => {
    const prevVision = process.env.GEMINI_GARMENT_VISION_MODEL;
    const prevLookup = process.env.GEMINI_GARMENT_LOOKUP_MODEL;
    const prevCutout = process.env.GEMINI_STUDIO_CUTOUT_MODEL;

    try {
      delete process.env.GEMINI_GARMENT_VISION_MODEL;
      delete process.env.GEMINI_GARMENT_LOOKUP_MODEL;
      delete process.env.GEMINI_STUDIO_CUTOUT_MODEL;

      assert.equal(resolveGarmentVisionModel(), DEFAULT_GEMINI_GARMENT_VISION_MODEL);
      assert.equal(resolveGarmentLookupModel(), DEFAULT_GEMINI_GARMENT_LOOKUP_MODEL);
      assert.equal(resolveStudioCutoutModel(), DEFAULT_GEMINI_STUDIO_CUTOUT_MODEL);

      process.env.GEMINI_GARMENT_VISION_MODEL = 'gemini-2.5-pro';
      process.env.GEMINI_GARMENT_LOOKUP_MODEL = 'gemini-2.5-flash';
      process.env.GEMINI_STUDIO_CUTOUT_MODEL = 'gemini-3.1-flash-image-preview';

      assert.equal(resolveGarmentVisionModel(), 'gemini-2.5-pro');
      assert.equal(resolveGarmentLookupModel(), 'gemini-2.5-flash');
      assert.equal(resolveStudioCutoutModel(), 'gemini-3.1-flash-image-preview');
    } finally {
      if (prevVision === undefined) delete process.env.GEMINI_GARMENT_VISION_MODEL;
      else process.env.GEMINI_GARMENT_VISION_MODEL = prevVision;
      if (prevLookup === undefined) delete process.env.GEMINI_GARMENT_LOOKUP_MODEL;
      else process.env.GEMINI_GARMENT_LOOKUP_MODEL = prevLookup;
      if (prevCutout === undefined) delete process.env.GEMINI_STUDIO_CUTOUT_MODEL;
      else process.env.GEMINI_STUDIO_CUTOUT_MODEL = prevCutout;
    }
  });
});

describe('P0 #7 — server/cors.js Capacitor Mobile Origins & Cloud Run Workflow Hardening', () => {
  it('allows https://localhost, http://localhost, and capacitor://localhost while rejecting null and untrusted schemes', async () => {
    const parsed = parseAllowedOrigins(
      'https://ainvtry.com, https://localhost, http://localhost, capacitor://localhost, capacitor://evil.example, null, javascript:alert(1)'
    );
    assert.deepEqual(Array.from(parsed), [
      'https://ainvtry.com',
      'https://localhost',
      'http://localhost',
      'capacitor://localhost',
    ]);
    assert.equal(parsed.has('null'), false);

    const app = express();
    app.use(
      '/api',
      createCorsMiddleware({
        allowedOrigins: 'https://ainvtry.com,https://localhost,capacitor://localhost',
      })
    );
    app.get('/api/ping', (_req, res) => res.json({ ok: true }));
    const srv = await startTempServer(app);

    try {
      for (const allowedOrigin of ['https://localhost', 'capacitor://localhost']) {
        const res = await fetch(`${srv.baseUrl}/api/ping`, {
          headers: { Origin: allowedOrigin },
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('access-control-allow-origin'), allowedOrigin);
      }

      for (const blockedOrigin of ['null', 'https://evil.example', 'capacitor://evil.example']) {
        const res = await fetch(`${srv.baseUrl}/api/ping`, {
          headers: { Origin: blockedOrigin },
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('access-control-allow-origin'), null);
      }
    } finally {
      await srv.close();
    }
  });

  it('hardens .github/workflows/deploy-cloud-run.yml with SEED_DEMO_DATA=false and https://localhost CORS origin', () => {
    const workflowPath = path.resolve(
      process.cwd(),
      '.github',
      'workflows',
      'deploy-cloud-run.yml'
    );
    const content = fs.readFileSync(workflowPath, 'utf8');
    assert.match(content, /SEED_DEMO_DATA=false/);
    assert.doesNotMatch(content, /SEED_DEMO_DATA=true/);
    assert.match(content, /CORS_ALLOWED_ORIGINS=[^|\n]*https:\/\/localhost/);
  });
});
