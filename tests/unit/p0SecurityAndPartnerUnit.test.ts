import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  TINY_JPEG_DATA_URL, createMockPgPool, makeStubVtonResult, seedVtonUsers,
  setupGcsUploadEnv, setupOnboardingApp, startTempServer, withEnv,
} from '../helpers/aiUnitHelpers.ts';
import { TINY_PNG_B64 } from '../helpers/b17UnitSetup.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-p0-partner-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpRoot, 'p0-test.db');

const [
  { default: express }, quotaMod,
  { appendReturningIdIfNeeded, createDatabaseAdapter, createPostgresAdapterFromPool, translateSqlForPostgres },
  { createVtonRouter }, vtonMod, visionMod, { createCorsMiddleware, parseAllowedOrigins },
  credMod, authReg, partnerKeysMod, partnerMeteringMod, partnerSandboxMod, partnerRoutesMod,
  { parsePartnerKeyCliArgs, runPartnerKeyCli }, { PartnerVtonError, createPartnerVtonClient },
  { createWorkerHandler }, dbMod, antiSpoofMod,
] = await Promise.all([
  import('express'), import('../../server/aiQuotaService.js'), import('../../server/dbAdapter.js'),
  import('../../server/vtonRouter.js'), import('../../server/vtonService.js'),
  import('../../server/garmentVisionService.js'), import('../../server/cors.js'),
  import('../../server/aiCredentialService.js'), import('../../server/authenticity/partnerRegistry.js'),
  import('../../server/partnerApi/keys.js'), import('../../server/partnerApi/metering.js'),
  import('../../server/partnerApi/sandboxTryOn.js'), import('../../server/partnerApi/routes.js'),
  import('../../scripts/partner-api-keys.mjs'), import('../../sdk/partner-vton/index.mjs'),
  import('../../worker/index.js'), import('../../server/db.js'),
  import('../../server/possessionAntiSpoofService.js'),
]);

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0X8AAAAASUVORK5CYII=';
const SAMPLE_PNG_BUFFER = Buffer.from(SAMPLE_PNG_DATA_URL.split(',')[1], 'base64');

after(() => {
  if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
    (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('P0 Security, Partner Isolation, Crypto & Authenticity Guards', () => {
  it('P0 #1 — server/aiQuotaService.js daily quota, admin bypass, summary & PG SQL', async () => {
    const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: path.join(tmpRoot, 'quota.db') });
    try {
      await withEnv({ CBT_DAILY_VTON_LIMIT: '3', CBT_DAILY_VISION_LIMIT: '2' }, async () => {
        await quotaMod.ensureAiQuotaTable(db);
        const nowMs = Date.UTC(2026, 4, 15, 12, 0, 0);
        const staleIso = new Date(nowMs - quotaMod.QUOTA_WINDOW_MS - 60_000).toISOString();
        await db.prepare(
          "INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at) VALUES (?, ?, ?, 'ok', NULL, ?)"
        ).run('u100', 'vton_synthesize', 10, staleIso);
        const q1 = await quotaMod.checkAndConsumeAiQuota(db, {
          userId: 'u100', role: 'member', feature: 'vton_synthesize', units: 1, nowMs,
        });
        const q2 = await quotaMod.checkAndConsumeAiQuota(db, {
          userId: 'u100', role: 'member', feature: 'vton_synthesize', units: 2, nowMs: nowMs + 1000,
        });
        const q3 = await quotaMod.checkAndConsumeAiQuota(db, {
          userId: 'u100', role: 'member', feature: 'vton_synthesize', units: 1, nowMs: nowMs + 2000,
        });
        assert.deepEqual([q1.allowed, q1.used, q2.allowed, q2.used, q3.allowed, q3.used], [true, 1, true, 3, false, 3]);
        assert.equal(Date.parse(q3.resetAtIso) > nowMs, true);
        for (let i = 0; i < 4; i += 1) {
          const aq = await quotaMod.checkAndConsumeAiQuota(db, {
            userId: 'admin_1', role: 'admin', feature: 'garment_vision', units: 1, nowMs: nowMs + 3000 + i * 1000,
          });
          assert.deepEqual([aq.allowed, aq.used], [true, i + 1]);
        }
        const sum = await quotaMod.getAiUsageDailySummary(db, { sinceIso: new Date(nowMs - 60_000).toISOString() });
        assert.deepEqual([sum.totalCalls, sum.totalUnits, sum.uniqueUsers], [6, 7, 2]);
      });
    } finally {
      closeAndFlush();
    }
    const pg = createMockPgPool((sql) =>
      /SELECT\s+COALESCE/i.test(sql) ? { rows: [{ used_units: 0, oldest_created_at: null }], rowCount: 1 }
        : /^INSERT\s+INTO\s+ai_usage_logs/i.test(sql.trim()) ? { rows: [{ id: 1 }], rowCount: 1 }
          : { rows: [], rowCount: 0 }
    );
    const { db: pgDb } = createPostgresAdapterFromPool(pg.pool);
    await quotaMod.ensureAiQuotaTable(pgDb);
    const pgQuota = await quotaMod.checkAndConsumeAiQuota(pgDb, {
      userId: 'pg_1', role: 'member', feature: 'vton_synthesize', units: 1,
    });
    assert.equal(pgQuota.allowed, true);
    assert.deepEqual([
      pg.seenSql.some((s) => /SERIAL PRIMARY KEY/i.test(s) && /ai_usage_logs/i.test(s)),
      pg.seenSql.some((s) => /INSERT INTO ai_usage_logs[\s\S]+RETURNING id/i.test(s)),
      pg.seenSql.some((s) => /\$1/.test(s) && !/\?/.test(s)),
    ], [true, true, true]);
  });

  it('P0 #2 — server/start.js GCS Upload Serving Contract (Raw Binary Buffer)', async () => {
    const rawWebp = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
    const objects = new Map([['test-private/uploads/u1.webp', rawWebp], ['test-private/uploads/other.webp', Buffer.from('x')]]);
    const { app, closeAndFlush } = await setupGcsUploadEnv(path.join(tmpRoot, 'gcs.db'), objects);
    const srv = await startTempServer(app);
    try {
      const auth = { Authorization: 'Bearer tok-gcs' };
      assert.equal((await fetch(`${srv.baseUrl}/uploads/u1.webp`)).status, 401);
      assert.equal((await fetch(`${srv.baseUrl}/uploads/other.webp`, { headers: auth })).status, 404);
      const getRes = await fetch(`${srv.baseUrl}/uploads/u1.webp`, { headers: auth });
      assert.deepEqual(
        [getRes.status, getRes.headers.get('content-type'), getRes.headers.get('content-length')],
        [200, 'image/webp', String(rawWebp.length)]
      );
      assert.deepEqual(Buffer.from(await getRes.arrayBuffer()), rawWebp);
      const headRes = await fetch(`${srv.baseUrl}/uploads/u1.webp`, { method: 'HEAD', headers: auth });
      assert.deepEqual([headRes.status, (await headRes.arrayBuffer()).byteLength], [200, 0]);
      objects.delete('test-private/uploads/u1.webp');
      assert.equal((await fetch(`${srv.baseUrl}/uploads/u1.webp`, { headers: auth })).status, 404);
    } finally {
      await srv.close();
      closeAndFlush();
    }
  });

  it(
    'P0 #3 — server/vtonRouter.js Sample Spend Hole Closure & Daily Quota: '
      + 'blocks unauthenticated X-Demo-Mode: sample from invoking live paid Gemini VTON',
    async () => {
    let calls = 0;
    const toks = {
      member: `tok_m_${crypto.randomBytes(6).toString('hex')}`,
      premium: `tok_p_${crypto.randomBytes(6).toString('hex')}`,
      admin: `tok_a_${crypto.randomBytes(6).toString('hex')}`,
    };
    await seedVtonUsers(dbMod.default, toks);
    const liveSrv = await startTempServer(express().use('/api/vton', createVtonRouter()));
    const spySrv = await startTempServer(express().use('/api/vton', createVtonRouter({
      enforceSampleAuthGate: true,
      synthesizeVtonLookImpl: async (p: Record<string, unknown>) => {
        calls += 1;
        const stub = makeStubVtonResult(p.turnaroundSheet);
        // A run without an AI picture gives the daily try back, so only members' runs return one here.
        return p.isSampleGuest
          ? stub
          : { ...stub, provider: 'gemini-vton', geminiUsed: true, compositeImageUrl: 'data:image/png;base64,invalid' };
      },
    })));
    const post = (base: string, headers: Record<string, string>, extra: Record<string, unknown> = {}) =>
      fetch(`${base}/api/vton/synthesize`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ slots: { top: { name: '셔츠', category: 'top' } }, ...extra }),
      });
    try {
      const env = {
        GEMINI_API_KEY: 'unit-fixture',
        NODE_ENV: 'development',
        VTON_ALLOW_MOCK_SAMPLE: undefined,
        CBT_DAILY_VTON_LIMIT: '2',
      };
      await withEnv(env, async () => {
        const sampleHeaders = { 'X-Demo-Mode': 'sample' };
        const blockedRes = await post(liveSrv.baseUrl, sampleHeaders);
        const blockedBody = (await blockedRes.json()) as { error?: string };
        assert.equal(blockedRes.status, 401);
        assert.equal(blockedBody.error, 'AUTH_REQUIRED_FOR_VTON');

        const spyBlockedRes = await post(spySrv.baseUrl, sampleHeaders);
        assert.equal(spyBlockedRes.status, 401);
        assert.equal(calls, 0);

        const directInput = {
          isSampleGuest: true,
          isAuthenticated: false,
          slots: { top: { name: '셔츠', category: 'top', color_hex: '#FFF' } },
        };
        const directRes = (await vtonMod.synthesizeVtonLook(directInput)) as {
          geminiUsed?: boolean;
          provider?: string;
          fallbackReason?: string;
        };
        assert.equal(directRes.geminiUsed, false);
        assert.equal(directRes.provider, 'flatlay-fallback');
        assert.equal(directRes.fallbackReason, 'auth_required_for_vton');

        const mHdr = { Authorization: `Bearer ${toks.member}` };
        const pHdr = { Authorization: `Bearer ${toks.premium}` };
        const aHdr = { Authorization: `Bearer ${toks.admin}` };
        const turn = { turnaroundSheet: true, turnaroundLayout: 'turnaround_4x2' };

        const memberFirst = await post(spySrv.baseUrl, mHdr);
        const memberSecond = await post(spySrv.baseUrl, mHdr);
        const memberOverQuota = await post(spySrv.baseUrl, mHdr);
        assert.equal(memberFirst.status, 200);
        assert.equal(memberSecond.status, 200);
        assert.equal(memberOverQuota.status, 429);

        const overQuotaBody = (await memberOverQuota.json()) as {
          error?: string;
          used?: number;
          limit?: number;
          remaining?: number;
          resetAtIso?: string;
          message?: string;
        };
        const expectedQuotaError = 'DAILY_VTON_QUOTA_EXCEEDED';
        const expectedQuotaMessage =
          '오늘 AI 피팅 이용 한도에 도달했습니다. 내일 다시 이용해 주세요.';
        assert.equal(overQuotaBody.error, expectedQuotaError);
        assert.equal(overQuotaBody.used, 2);
        assert.equal(overQuotaBody.limit, 2);
        assert.equal(overQuotaBody.remaining, 0);
        const resetAtMs = overQuotaBody.resetAtIso ? Date.parse(overQuotaBody.resetAtIso) : NaN;
        assert.equal(Number.isFinite(resetAtMs), true);
        assert.equal(overQuotaBody.message, expectedQuotaMessage);

        const premiumFirst = await post(spySrv.baseUrl, pHdr, turn);
        const premiumSecond = await post(spySrv.baseUrl, pHdr, turn);
        const premiumOverQuota = await post(spySrv.baseUrl, pHdr, turn);
        assert.equal(premiumFirst.status, 200);
        assert.equal(premiumSecond.status, 200);
        assert.equal(premiumOverQuota.status, 429);

        const adminFirst = await post(spySrv.baseUrl, aHdr);
        const adminSecond = await post(spySrv.baseUrl, aHdr);
        const adminThird = await post(spySrv.baseUrl, aHdr);
        assert.equal(adminFirst.status, 200);
        assert.equal(adminSecond.status, 200);
        assert.equal(adminThird.status, 200);
      });
      await withEnv({ GEMINI_API_KEY: 'unit-fixture', NODE_ENV: 'production', VTON_ALLOW_MOCK_SAMPLE: 'true' }, async () => {
        assert.equal((await post(liveSrv.baseUrl, { 'X-Demo-Mode': 'sample' })).status, 401);
      });
      await withEnv({ GEMINI_API_KEY: 'unit-fixture', NODE_ENV: 'development', VTON_ALLOW_MOCK_SAMPLE: 'true' }, async () => {
        assert.equal((await post(spySrv.baseUrl, { 'X-Demo-Mode': 'sample' })).status, 200);
      });
    } finally {
      await liveSrv.close();
      await spySrv.close();
    }
  });

  it('P0 #4 — server/onboardingRoutes.js Photo Vision Rate Limit & Daily Quota', async () => {
    const { app, closeAndFlush } = await setupOnboardingApp(path.join(tmpRoot, 'onboard.db'));
    const srv = await startTempServer(app);
    try {
      await withEnv({ CBT_DAILY_ONBOARDING_LIMIT: '2' }, async () => {
        const send = (imageDataUrl: string) => fetch(`${srv.baseUrl}/api/auth/onboarding/analyze-photo`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageDataUrl }),
        });
        assert.deepEqual(
          [(await send('invalid')).status, (await send(TINY_JPEG_DATA_URL)).status, (await send(TINY_JPEG_DATA_URL)).status],
          [400, 200, 200]
        );
        const q = await send(TINY_JPEG_DATA_URL);
        assert.deepEqual([q.status, ((await q.json()) as { error?: string }).error], [429, 'DAILY_ONBOARDING_QUOTA_EXCEEDED']);
        const rl = await send(TINY_JPEG_DATA_URL);
        assert.deepEqual(
          [rl.status, Number(rl.headers.get('retry-after')) >= 1, ((await rl.json()) as { error?: string }).error],
          [429, true, 'RATE_LIMITED']
        );
      });
    } finally {
      await srv.close();
      closeAndFlush();
    }
  });

  it('P0 #5 — server/vtonService.js 24h Local Disk Cache TTL Eviction', () => {
    assert.equal(vtonMod.LOCAL_VTON_CACHE_TTL_MS, 86_400_000);
    const dir = path.join(tmpRoot, 'vton-cache');
    fs.mkdirSync(dir, { recursive: true });
    const oldFile = path.join(dir, `combo-${'a'.repeat(64)}.json`);
    const freshFile = path.join(dir, `combo-${'b'.repeat(64)}.json`);
    const nowMs = Date.now();
    for (const [f, age] of [[oldFile, 87_000_000], [freshFile, 60_000]] as const) {
      fs.writeFileSync(f, '{}');
      fs.utimesSync(f, new Date(nowMs - age), new Date(nowMs - age));
    }
    const res = vtonMod.sweepLocalVtonDiskCache({ cacheDir: dir, ttlMs: 86_400_000, nowMs, maxEntries: 120 });
    assert.deepEqual(res, { removedExpired: 1, removedOverflow: 0, remaining: 1 });
    assert.deepEqual([fs.existsSync(oldFile), fs.existsSync(freshFile)], [false, true]);
  });

  it('P0 #6 — server/garmentVisionService.js Env-Overridable Model IDs', async () => {
    const read = () => [
      visionMod.resolveGarmentVisionModel(),
      visionMod.resolveGarmentLookupModel(),
      visionMod.resolveStudioCutoutModel(),
    ];
    await withEnv(
      {
        GEMINI_GARMENT_VISION_MODEL: undefined,
        GEMINI_GARMENT_LOOKUP_MODEL: undefined,
        GEMINI_STUDIO_CUTOUT_MODEL: undefined,
      },
      () => {
        assert.deepEqual(read(), [
          visionMod.DEFAULT_GEMINI_GARMENT_VISION_MODEL,
          visionMod.DEFAULT_GEMINI_GARMENT_LOOKUP_MODEL,
          visionMod.DEFAULT_GEMINI_STUDIO_CUTOUT_MODEL,
        ]);
      }
    );
    await withEnv({ GEMINI_GARMENT_VISION_MODEL: 'm-v', GEMINI_GARMENT_LOOKUP_MODEL: 'm-l', GEMINI_STUDIO_CUTOUT_MODEL: 'm-c' }, () => {
      assert.deepEqual(read(), ['m-v', 'm-l', 'm-c']);
    });
  });

  it('P0 #7 — server/cors.js Capacitor Mobile Origins & Cloud Run Workflow Hardening', async () => {
    const raw =
      'https://ainvtry.com, https://localhost, http://localhost, '
      + 'capacitor://localhost, capacitor://evil.example, null, javascript:alert(1)';
    assert.deepEqual(
      Array.from(parseAllowedOrigins(raw)),
      ['https://ainvtry.com', 'https://localhost', 'http://localhost', 'capacitor://localhost']
    );
    const app = express()
      .use('/api', createCorsMiddleware({ allowedOrigins: 'https://ainvtry.com,https://localhost,capacitor://localhost' }))
      .get('/api/ping', (_req, res) => res.json({ ok: true }));
    const srv = await startTempServer(app);
    try {
      const originCases = [
        ['https://localhost', 'https://localhost'],
        ['capacitor://localhost', 'capacitor://localhost'],
        ['null', null],
        ['https://evil.example', null],
      ] as const;
      for (const [origin, exp] of originCases) {
        const res = await fetch(`${srv.baseUrl}/api/ping`, { headers: { Origin: origin } });
        assert.equal(res.headers.get('access-control-allow-origin'), exp, origin);
      }
    } finally {
      await srv.close();
    }
    const wf = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/deploy-cloud-run.yml'), 'utf8');
    assert.deepEqual(
      [/SEED_DEMO_DATA=false/.test(wf), /SEED_DEMO_DATA=true/.test(wf), /CORS_ALLOWED_ORIGINS=[^|\n]*https:\/\/localhost/.test(wf)],
      [true, false, true]
    );
  });

  it('server/partnerApi/* imports nothing from member, garment, wardrobe, or user services and never touches member tables', () => {
    const dir = path.join(REPO_ROOT, 'server/partnerApi');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
    const badImport = new RegExp(
      '(?:member|user|garment|closet|auth|session|onboarding|wardrobe|outfit|shopping|'
        + 'calendar|childProfile|rbac|billing|profileConfig|vton/slots|vton/synthesize|\\.\\./db\\.js)',
      'i'
    );
    const goodImport = /^(?:node:|express$|\.\/|\.\.\/vton\/(?:constants|profile|compositeLook|config|gemini|packshot)\.js$)/;
    const badTable = new RegExp(
      '\\b(?:FROM|JOIN|INTO|UPDATE)\\s+(?:users|garments|closets|closet_members|sessions|'
        + 'user_identities|outfits|wear_logs|child_profiles|profile_configs|shopping_checks|packing_lists)\\b',
      'i'
    );
    assert.equal(files.length >= 3, true);
    for (const f of files) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g), ...src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)]) {
        assert.equal(!badImport.test(m[1]) && goodImport.test(m[1]), true, `${f}: ${m[1]}`);
      }
      assert.equal(badTable.test(src), false, f);
    }
  });

  it('encrypts and decrypts OpenRouter keys with AES-256-GCM and rejects tampered ciphertext or wrong key', () => {
    const env = { NODE_ENV: 'production', AI_CREDENTIAL_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
    const secret = ['sk', 'or', 'v1', 'unit', 'test', '9988776655'].join('-');
    const sealed = credMod.encryptCredentialSecret(secret, env);
    assert.equal(!sealed.includes(secret) && credMod.decryptCredentialSecret(sealed, env) === secret, true);
    const wrongKeyEnv = { ...env, AI_CREDENTIAL_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
    assert.equal(credMod.decryptCredentialSecret(sealed, wrongKeyEnv), null);
    const tampered = JSON.parse(sealed);
    tampered.tag = Buffer.alloc(16, 0xaa).toString('base64url');
    assert.equal(credMod.decryptCredentialSecret(JSON.stringify(tampered), env), null);
    assert.throws(() => credMod.encryptCredentialSecret(secret, { NODE_ENV: 'production' }), /AI_CREDENTIAL_ENCRYPTION_KEY/);
    assert.throws(
      () => credMod.encryptCredentialSecret(secret, { K_SERVICE: 'api', AI_CREDENTIAL_ENCRYPTION_KEY: 'short' }),
      /at least 32/
    );
    const aad = credMod.encryptCredentialSecret(secret, env, 'user:42:openrouter');
    assert.deepEqual(
      [
        credMod.decryptCredentialSecret(aad, env, 'user:42:openrouter'),
        credMod.decryptCredentialSecret(aad, env, 'user:99:openrouter'),
        credMod.decryptCredentialSecret(aad, env),
      ],
      [secret, null, null]
    );
  });

  it('blocks SSRF / private IPv4 / bracketed IPv6 / IPv4-mapped IPv6 / non-HTTPS partner URLs', () => {
    const blocked = [
      'http://api.legitgrails.com/v1/orders', 'https://127.0.0.1/orders', 'https://127.0.0.2/orders',
      'https://0.0.0.0/orders', 'https://100.64.0.1/orders', 'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.5/internal', 'https://localhost./orders', 'https://[::1]/orders',
      'https://[::ffff:127.0.0.1]/orders', 'https://[::ffff:169.254.169.254]/latest/meta-data',
      'https://[fd00::1]/orders', 'https://[fe80::1]/orders', 'https://user:pass@api.partner.com/v1',
      'https://api.partner.com/v1#frag',
    ];
    for (const url of blocked) assert.equal(authReg.resolveSafePartnerHttpsUrl(url), null, url);
    assert.equal(authReg.resolveSafePartnerHttpsUrl('https://api.legitgrails.com/v1/orders'), 'https://api.legitgrails.com/v1/orders');
  });

  it('strictly disables sandbox verdict simulation in production runtimes', () => {
    const cases: Array<[Record<string, string>, boolean]> = [
      [{ NODE_ENV: 'production', ALLOW_SANDBOX_AUTH_SIMULATION: 'true' }, false],
      [{ K_SERVICE: 'ainventory-api', ALLOW_SANDBOX_AUTH_SIMULATION: 'true' }, false],
      [{ RENDER: 'true', ALLOW_SANDBOX_AUTH_SIMULATION: 'true' }, false],
      [{ NODE_ENV: 'development' }, false],
      [{ NODE_ENV: 'development', ALLOW_SANDBOX_AUTH_SIMULATION: 'true' }, true],
      [{ NODE_ENV: 'test' }, true],
    ];
    for (const [env, exp] of cases) assert.equal(authReg.isSandboxSimulationAllowed(env), exp);
  });

  it('verifies HMAC-SHA256 webhook signatures strictly and fails closed', () => {
    const secret = ['phase3', 'webhook', 'test', 'signing', 'secret'].join('-');
    const body = Buffer.from(JSON.stringify({ order_id: 'ord_1', verdict: 'authentic' }), 'utf8');
    const sig = crypto.createHmac('sha256', secret).update(body).digest('hex');
    assert.equal(authReg.verifyPartnerWebhookSignature('legitgrails', body, sig, {}), false);
    assert.equal(
      authReg.verifyPartnerWebhookSignature('legitgrails', Buffer.alloc(0), sig, { LEGITGRAILS_WEBHOOK_SECRET: secret }),
      false
    );
    assert.equal(
      authReg.verifyPartnerWebhookSignature('legitgrails', body, `sha256=${sig}`, { LEGITGRAILS_WEBHOOK_SECRET: secret }),
      true
    );
    assert.equal(
      authReg.verifyPartnerWebhookSignature(
        'legitgrails',
        Buffer.from('{"tampered":true}'),
        sig,
        { LEGITGRAILS_WEBHOOK_SECRET: secret }
      ),
      false
    );
  });

  it('generates, hashes, constant-time compares, DB-protects, and CLI-manages sandbox-only partner keys', async () => {
    const k1 = partnerKeysMod.generateSandboxApiKey();
    const k2 = partnerKeysMod.generateSandboxApiKey();
    assert.match(k1, /^invtry_sbx_[A-Za-z0-9_-]{32}$/);
    assert.notEqual(k1, k2);
    assert.equal(partnerKeysMod.extractKeyPrefix(k1), 'invtry_s');
    assert.deepEqual([
      partnerKeysMod.isValidSandboxKeyFormat(k1),
      partnerKeysMod.isValidSandboxKeyFormat(`invtry_live_${'A'.repeat(32)}`),
      partnerKeysMod.isValidSandboxKeyFormat('invtry_sbx_short'),
    ], [true, false, false]);
    const h1 = partnerKeysMod.hashPartnerApiKey(k1);
    const h2 = partnerKeysMod.hashPartnerApiKey(k2);
    assert.deepEqual([
      /^[0-9a-f]{64}$/.test(h1),
      h1 === partnerKeysMod.hashPartnerApiKey(k1),
      partnerKeysMod.constantTimeHashEquals(h1, h1),
      partnerKeysMod.constantTimeHashEquals(h1, h2),
      partnerKeysMod.constantTimeHashEquals(h1, 'not-a-hash'),
      partnerKeysMod.constantTimeHashEquals(h1, h1.slice(0, 62)),
    ], [true, true, true, false, false, false]);
    assert.equal(parsePartnerKeyCliArgs(['issue', '--partner', 'X', '--mode', 'live']).ok, false);

    const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: path.join(tmpRoot, 'partner-keys.db') });
    try {
      const issued = await partnerKeysMod.issuePartnerKey(db, {
        partnerName: 'Atelier Sandbox', perMinuteLimit: 5, monthlyCallLimit: 50, monthlyCostCapKrw: 10_000,
      });
      const rawRow = (await db.prepare('SELECT * FROM partner_api_keys WHERE id = ?').get(issued.record.id)) as Record<string, unknown>;
      assert.deepEqual(
        [rawRow.key_hash, JSON.stringify(rawRow).includes(issued.key)],
        [partnerKeysMod.hashPartnerApiKey(issued.key), false]
      );
      await assert.rejects(() =>
        db.prepare(
          'INSERT INTO partner_api_keys '
            + '(id, partner_name, key_prefix, key_hash, mode, per_minute_limit, monthly_call_limit, monthly_cost_cap_krw, status) '
            + "VALUES (?, ?, ?, ?, 'live', 5, 50, 10000, 'active')"
        ).run('pak_bad_live', 'Bad', 'invtry_l', partnerKeysMod.hashPartnerApiKey(`invtry_live_${'B'.repeat(32)}`))
      );
      const authed = await partnerKeysMod.authenticatePartnerKey(db, issued.key);
      assert.ok(authed);
      assert.deepEqual([authed.id, 'key_hash' in (authed as Record<string, unknown>)], [issued.record.id, false]);
      const fakeKey = partnerKeysMod.generateSandboxApiKey();
      const fakeLiveDb = {
        exec: async () => {},
        prepare: () => ({
          all: async () => [{
            id: 'pak_mock_live', partner_name: 'Mock Live', key_prefix: partnerKeysMod.extractKeyPrefix(fakeKey),
            key_hash: partnerKeysMod.hashPartnerApiKey(fakeKey), mode: 'live',
            per_minute_limit: 10, monthly_call_limit: 100, monthly_cost_cap_krw: 10000,
            status: 'active', created_at: '2026-12-22T00:00:00.000Z', revoked_at: null,
          }],
        }),
      };
      assert.equal(await partnerKeysMod.authenticatePartnerKey(fakeLiveDb, fakeKey), null);
      const listed = (await partnerKeysMod.listPartnerKeys(db)) as Array<{ id: string }>;
      assert.deepEqual([listed.some((k) => k.id === issued.record.id), JSON.stringify(listed).includes(issued.key)], [true, false]);

      let out = '';
      let err = '';
      const res = await runPartnerKeyCli(
        ['issue', '--partner', 'CLI Brand', '--per-minute', '4', '--monthly-calls', '20', '--cost-cap-krw', '3000'],
        { db, stdout: { write: (s: string) => { out += s; } }, stderr: { write: (s: string) => { err += s; } } }
      );
      const keyMatches = out.match(/invtry_sbx_[A-Za-z0-9_-]{32}/g) || [];
      const idMatch = out.match(/id:\s+(pak_[a-f0-9-]+)/);
      assert.deepEqual([res.exitCode, err, keyMatches.length], [0, '', 1]);
      assert.ok(idMatch);
      let listOut = '';
      const listRes = await runPartnerKeyCli(['list'], {
        db,
        stdout: { write: (s: string) => { listOut += s; } },
        stderr: { write: () => {} },
      });
      assert.equal(listRes.exitCode, 0);
      assert.deepEqual([listOut.includes(String(idMatch[1])), listOut.includes(String(keyMatches[0]))], [true, false]);
      let revOut = '';
      const revRes = await runPartnerKeyCli(['revoke', '--id', String(idMatch[1])], {
        db,
        stdout: { write: (s: string) => { revOut += s; } },
        stderr: { write: () => {} },
      });
      assert.equal(revRes.exitCode, 0);
      assert.equal(revOut.includes('Revoked'), true);
    } finally {
      closeAndFlush();
    }
  });

  it('enforces partner metering math, per-minute isolation, concurrent SQLite caps, and PG advisory-lock SQL', async () => {
    const def = partnerMeteringMod.DEFAULT_SANDBOX_COST_KRW;
    assert.deepEqual([
      partnerMeteringMod.resolveSandboxCostKrw({}),
      partnerMeteringMod.resolveSandboxCostKrw({ SANDBOX_COST_KRW: '250' }),
      partnerMeteringMod.resolveSandboxCostKrw({ SANDBOX_COST_KRW: '0' }),
      partnerMeteringMod.resolveSandboxCostKrw({ SANDBOX_COST_KRW: '-5' }),
      partnerMeteringMod.resolveSandboxCostKrw({ SANDBOX_COST_KRW: 'abc' }),
    ], [def, 250, 0, def, def]);
    assert.equal(
      partnerMeteringMod.evaluateMonthlyCap({
        currentCalls: 1, currentCostKrw: 150, costKrwDelta: 150, monthlyCallLimit: 2, monthlyCostCapKrw: 300,
      }).allowed,
      true
    );
    assert.equal(
      partnerMeteringMod.evaluateMonthlyCap({
        currentCalls: 2, currentCostKrw: 300, costKrwDelta: 150, monthlyCallLimit: 2, monthlyCostCapKrw: 10_000,
      }).error,
      'MONTHLY_CAP_REACHED'
    );
    assert.equal(
      partnerMeteringMod.evaluateMonthlyCap({
        currentCalls: 1, currentCostKrw: 200, costKrwDelta: 150, monthlyCallLimit: 100, monthlyCostCapKrw: 300,
      }).error,
      'MONTHLY_CAP_REACHED'
    );

    const limiter = partnerMeteringMod.createPerMinuteLimiter({ windowMs: 60_000 });
    assert.deepEqual([limiter.consume('k1', 2, 10_000).allowed, limiter.consume('k1', 2, 25_000).allowed], [true, true]);
    const blocked = limiter.consume('k1', 2, 30_000);
    assert.deepEqual(
      [blocked.allowed, blocked.retryAfterSec, limiter.consume('k2', 2, 30_000).allowed, limiter.consume('k1', 2, 70_000).allowed],
      [false, 40, true, true]
    );

    const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: path.join(tmpRoot, 'partner-meter.db') });
    try {
      const burst = (await Promise.all(Array.from({ length: 8 }, () =>
        partnerMeteringMod.reservePartnerUsage(db, {
          keyId: 'pak_burst_1', month: '2026-12', costKrwDelta: 150, monthlyCallLimit: 3, monthlyCostCapKrw: 10_000,
        })
      ))) as Array<{ allowed: boolean; error?: string }>;
      assert.deepEqual([
        burst.filter((r) => r.allowed).length,
        burst.filter((r) => !r.allowed && r.error === 'MONTHLY_CAP_REACHED').length,
      ], [3, 5]);
      await partnerMeteringMod.releasePartnerUsageReservation(db, {
        keyId: 'pak_burst_1', month: '2026-12', callsDelta: 10, costKrwDelta: 9999,
      });
      const after = await partnerMeteringMod.getPartnerMonthlyUsage(db, {
        keyId: 'pak_burst_1', month: '2026-12', monthlyCallLimit: 3, monthlyCostCapKrw: 10_000,
      });
      assert.deepEqual([after.calls, after.costKrw], [0, 0]);

      const issued = await partnerKeysMod.issuePartnerKey(db, {
        partnerName: 'Live Mock Partner', perMinuteLimit: 10, monthlyCallLimit: 10, monthlyCostCapKrw: 5000,
      });
      let nextShouldFail = false;
      const auditLogs: string[] = [];
      const app = express().use('/api/partner/v1', partnerRoutesMod.createPartnerApiRouter({
        db,
        env: { PARTNER_API_ENABLED: 'true', PARTNER_SANDBOX_LIVE_AI: 'true', SANDBOX_COST_KRW: '150' },
        logger: (line: string) => auditLogs.push(line),
        liveTryOnImpl: async () => nextShouldFail
          ? { ok: false, imageBase64: null, mimeType: null, reason: 'gemini_api_key_not_configured', refundable: true }
          : { ok: true, imageBase64: TINY_PNG_B64, mimeType: 'image/png', reason: null, refundable: false },
      }));
      const srv = await startTempServer(app);
      try {
        const headers = { Authorization: `Bearer ${issued.key}`, 'Content-Type': 'application/json' };
        const body = JSON.stringify({ mannequinId: 'sbx_mannequin_photoreal_m', garment: { base64: TINY_PNG_B64, category: 'top' } });
        assert.equal((await fetch(`${srv.baseUrl}/api/partner/v1/sandbox/tryon`, { method: 'POST', headers, body })).status, 200);
        nextShouldFail = true;
        assert.equal((await fetch(`${srv.baseUrl}/api/partner/v1/sandbox/tryon`, { method: 'POST', headers, body })).status, 503);
        const usage = await partnerMeteringMod.getPartnerMonthlyUsage(db, {
          keyId: issued.record.id, monthlyCallLimit: 10, monthlyCostCapKrw: 5000,
        });
        assert.deepEqual([usage.calls, usage.costKrw, auditLogs.some((l) => l.includes(issued.key))], [1, 150, false]);
      } finally {
        await srv.close();
      }
    } finally {
      closeAndFlush();
    }

    const insertKeySql = translateSqlForPostgres('INSERT INTO partner_api_keys (id, partner_name) VALUES (?, ?)');
    assert.equal(appendReturningIdIfNeeded(insertKeySql), insertKeySql);
    const insertUsageSql = translateSqlForPostgres(
      'INSERT OR IGNORE INTO partner_api_usage (key_id, month, calls, cost_krw) VALUES (?, ?, 0, 0)'
    );
    assert.equal(
      appendReturningIdIfNeeded(insertUsageSql),
      'INSERT INTO partner_api_usage (key_id, month, calls, cost_krw) VALUES ($1, $2, 0, 0) ON CONFLICT DO NOTHING'
    );
    const pg = createMockPgPool((sql) =>
      sql.includes('UPDATE partner_api_usage') ? { rows: [], rowCount: 1 }
        : sql.includes('SELECT calls, cost_krw') ? { rows: [{ calls: 1, cost_krw: 150 }], rowCount: 1 }
          : { rows: [], rowCount: 0 }
    );
    const { db: pgDb } = createPostgresAdapterFromPool(pg.pool);
    const pgReserve = await partnerMeteringMod.reservePartnerUsage(pgDb, {
      keyId: 'pak_pg_1', month: '2026-12', costKrwDelta: 150, monthlyCallLimit: 10, monthlyCostCapKrw: 5000,
    });
    assert.equal(pgReserve.allowed, true);
    assert.deepEqual([
      pg.seenSql.some((q) => q.includes('pg_advisory_xact_lock')),
      pg.seenSql.some((q) => q.includes('ON CONFLICT DO NOTHING') && !q.includes('RETURNING id')),
      pg.seenSql.some((q) => q.includes('AND calls + $5 <= $6') && q.includes('AND cost_krw + $7 <= $8')),
    ], [true, true, true]);
  });

  it('enforces partner garment SSRF host allowlist, 4 MB base64 cap, and SDK error redaction', async () => {
    const env = { PARTNER_GARMENT_HOSTS: 'cdn.brand.kr,*.assets.brand.kr,*' };
    const urlChecks: Array<[string, Record<string, string>, boolean]> = [
      ['https://cdn.brand.kr/a.webp', {}, false],
      ['https://cdn.brand.kr/a.webp', env, true],
      ['https://img.assets.brand.kr/a.webp', env, true],
      ['http://cdn.brand.kr/a.webp', env, false],
      ['https://evil.example/a.webp', env, false],
      ['https://127.0.0.1/a.webp', { PARTNER_GARMENT_HOSTS: '127.0.0.1' }, false],
      ['https://169.254.169.254/latest', { PARTNER_GARMENT_HOSTS: '169.254.169.254' }, false],
    ];
    for (const [url, e, ok] of urlChecks) assert.equal(partnerSandboxMod.validatePartnerGarmentImageUrl(url, e).ok, ok, url);
    assert.equal(partnerSandboxMod.decodePartnerGarmentBase64(TINY_PNG_B64).ok, true);
    assert.equal(partnerSandboxMod.decodePartnerGarmentBase64(Buffer.from('not-an-image').toString('base64')).ok, false);
    const oversized = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(4 * 1024 * 1024 + 32),
    ]).toString('base64');
    assert.equal(partnerSandboxMod.decodePartnerGarmentBase64(oversized).error, 'GARMENT_IMAGE_TOO_LARGE');

    const sbxKey = partnerKeysMod.generateSandboxApiKey();
    const seenAuth: string[] = [];
    const client = createPartnerVtonClient({
      baseUrl: 'https://api.ainvtry.com/', apiKey: sbxKey,
      fetchImpl: (async (url: string, init?: RequestInit) => {
        seenAuth.push(String(((init?.headers || {}) as Record<string, string>).Authorization || ''));
        if (url.endsWith('/sandbox/tryon')) {
          return new Response(JSON.stringify({ error: 'MONTHLY_CAP_REACHED', requestId: 'req_2' }), { status: 402 });
        }
        return new Response(JSON.stringify({ requestId: 'req_1', sandbox: true, mannequins: [], month: '2026-12' }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    assert.equal((await client.listMannequins()).sandbox, true);
    assert.equal((await client.usage()).month, '2026-12');
    await assert.rejects(
      () => client.tryOn({ mannequinId: 'sbx_mannequin_photoreal_m', garment: { base64: TINY_PNG_B64, category: 'top' } }),
      (err: unknown) =>
        err instanceof PartnerVtonError
        && err.status === 402
        && err.code === 'MONTHLY_CAP_REACHED'
        && !err.message.includes(sbxKey)
    );
    assert.equal(seenAuth.length === 3 && seenAuth.every((a) => a === `Bearer ${sbxKey}`), true);
  });

  it('masks API keys, computes RFC 7636 PKCE S256, caps AI credits, and strips cookies in Worker MCP proxy', async () => {
    const syntheticKey = ['sk', 'or', 'v1', 'secretmiddlevalue', '7890'].join('-');
    const masked = credMod.maskApiKeyPrefix(syntheticKey);
    assert.deepEqual(
      [masked.includes('secretmiddlevalue'), masked.endsWith('7890'), credMod.maskApiKeyPrefix('short')],
      [false, true, '****']
    );
    assert.equal(
      credMod.computePkceS256Challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
    );
    assert.deepEqual(
      [
        credMod.resolveMonthlyCreditAllowance({
          subscriptionTier: 'free', role: 'member', bonusMonthlyAiCredits: 0, env: {},
        }).totalAllowance,
        credMod.resolveMonthlyCreditAllowance({
          subscriptionTier: 'premium', role: 'member', bonusMonthlyAiCredits: 20, env: {},
        }).totalAllowance,
        credMod.resolveMonthlyCreditAllowance({
          subscriptionTier: 'pro', role: 'member', bonusMonthlyAiCredits: 20, env: { PRO_MONTHLY_AI_CREDITS: '300' },
        }).totalAllowance,
      ],
      [10, 220, 320]
    );

    const seen: Array<{ url: string; mcpProto: string | null; cookie: string | null }> = [];
    const worker = createWorkerHandler((async (input: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers || {});
      seen.push({ url: String(input), mcpProto: h.get('mcp-protocol-version'), cookie: h.get('cookie') });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-03-26' },
      });
    }) as typeof fetch);
    const wEnv = { API_UPSTREAM_ORIGIN: 'https://api.ainvtry-test.com' };
    const wk = await worker.fetch(
      new Request('https://ainvtry.com/.well-known/oauth-protected-resource', { headers: { 'User-Agent': 'ChatGPT-User/1.0' } }),
      wEnv
    );
    assert.deepEqual(
      [wk.status, wk.headers.get('Access-Control-Expose-Headers')],
      [200, 'WWW-Authenticate, MCP-Protocol-Version, Mcp-Session-Id']
    );
    const mcp = await worker.fetch(new Request('https://ainvtry.com/mcp', {
      method: 'POST',
      headers: {
        'User-Agent': 'ClaudeBot/1.0', 'Content-Type': 'application/json', Authorization: 'Bearer demo_token',
        Cookie: 'ainventory_token=should_not_forward', 'MCP-Protocol-Version': '2025-03-26',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    }), wEnv);
    assert.deepEqual(
      [mcp.status, seen[1]?.url, seen[1]?.mcpProto, seen[1]?.cookie],
      [200, 'https://api.ainvtry-test.com/mcp', '2025-03-26', null]
    );
    const scrapeRes = await worker.fetch(
      new Request('https://ainvtry.com/mcp/scrape', { headers: { 'User-Agent': 'ClaudeBot/1.0' } }),
      wEnv
    );
    assert.equal(scrapeRes.status, 403);
    const pre = await worker.fetch(
      new Request('https://ainvtry.com/mcp', { method: 'OPTIONS', headers: { Origin: 'https://chatgpt.com' } }),
      wEnv
    );
    assert.deepEqual([pre.status, /MCP-Protocol-Version/i.test(pre.headers.get('Access-Control-Allow-Headers') || '')], [204, true]);
    const tok = await worker.fetch(new Request('https://ainvtry.com/oauth/token', {
      method: 'POST', headers: { 'User-Agent': 'GPTBot/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code&code=abc',
    }), wEnv);
    assert.deepEqual([tok.status, seen[2]?.url], [200, 'https://api.ainvtry-test.com/oauth/token']);
  });

  it('gates domestic authenticity partner, computes credits/discounts, and keeps resubmit regression wired', () => {
    const defPartners = authReg.listAuthenticityPartners({});
    assert.deepEqual(
      [defPartners[0].id, defPartners[0].mode, defPartners[1].id, defPartners[1].available],
      ['legitgrails', 'sandbox', 'kr_atelier_partner', false]
    );
    const livePartners = authReg.listAuthenticityPartners({
      LEGITGRAILS_API_KEY: ['synthetic', 'lg', 'unit', 'token'].join('-'),
      KR_AUTH_PARTNER_ENABLED: '1',
      KR_AUTH_PARTNER_API_URL: 'https://api.kr-partner.example/v1/orders',
      KR_AUTH_PARTNER_API_KEY: ['synthetic', 'kr', 'unit', 'token'].join('-'),
    });
    assert.deepEqual([livePartners[0].mode, livePartners[1].available, livePartners[1].mode], ['live', true, 'live']);

    const proStd = authReg.computeAuthenticityPricing({
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      proCreditsRemaining: 1,
      hasMasterAppraiserPerk: false,
      env: {},
    });
    assert.deepEqual([proStd.finalPriceKrw, proStd.paymentMethod], [0, 'pro_monthly_credit']);
    const expDisc = authReg.computeAuthenticityPricing({
      partnerId: 'legitgrails',
      turnaroundTier: 'express',
      useProCredit: false,
      proCreditsRemaining: 0,
      hasMasterAppraiserPerk: true,
      env: {},
    });
    assert.deepEqual(
      [expDisc.basePriceKrw, expDisc.discountKrw, expDisc.finalPriceKrw, expDisc.perkApplied],
      [29000, 5800, 23200, 'archivist_master_appraiser']
    );

    const sheet = fs.readFileSync(path.join(REPO_ROOT, 'src/components/authenticity/AuthenticityCertificateSheet.tsx'), 'utf8');
    const result = sheet.slice(sheet.indexOf("submission.status !== 'authentic'"), sheet.indexOf('data-auth-cert-verified'));
    assert.match(result, /onClick=\{onResubmit\}>\s*\{tx\(lang, '다시 신청', 'Submit again'\)/);
    const detail = fs.readFileSync(path.join(REPO_ROOT, 'src/components/ItemDetailSheet.jsx'), 'utf8');
    assert.match(detail, /onResubmit=\{\(\) => \{\s*setAuthCertOpen\(false\);\s*setAuthGuardOpen\(true\);/);
  });

  it('evaluateLiveMotionHeuristics flags static screen replays, too-fast captures, and accepts real 3D camera movement', () => {
    const staticCheck = antiSpoofMod.evaluateLiveMotionHeuristics({
      motionDelta: 0.0005,
      divergence: 0.004,
      motionTelemetry: {
        pixelDelta: 0.001,
        dx: 0,
        dy: 0,
        scaleRatio: 1,
        gyroDelta: 0,
        durationMs: 450,
      },
    });
    assert.equal(staticCheck.isSpoof, true);
    assert.equal(staticCheck.reason, 'static_frame_detected');
    assert.ok(staticCheck.signals.includes('zero_pixel_motion'));

    const tooFastCheck = antiSpoofMod.evaluateLiveMotionHeuristics({
      motionDelta: 0.2,
      divergence: 0.2,
      motionTelemetry: {
        pixelDelta: 0.12,
        dx: 0.04,
        dy: 0.01,
        scaleRatio: 1.02,
        gyroDelta: 6.5,
        durationMs: 40,
      },
    });
    assert.equal(tooFastCheck.isSpoof, true);
    assert.equal(tooFastCheck.reason, 'burst_interval_too_short');
    assert.ok(tooFastCheck.signals.includes('instant_burst_injection'));

    const realCheck = antiSpoofMod.evaluateLiveMotionHeuristics({
      motionDelta: 0.14,
      divergence: 0.22,
      motionTelemetry: {
        pixelDelta: 0.09,
        dx: 0.03,
        dy: -0.01,
        scaleRatio: 1.04,
        gyroDelta: 8.2,
        durationMs: 460,
      },
    });
    assert.equal(realCheck.isSpoof, false);
    assert.deepEqual(realCheck.signals, []);
  });

  it('createGeminiAntiSpoofChecker blocks high-confidence screen replay or catalog screenshots from Gemini Vision', async () => {
    const syntheticKey = ['unit', 'mock', 'vision', 'token'].join('-');
    const checker = antiSpoofMod.createGeminiAntiSpoofChecker({
      env: { GEMINI_API_KEY: syntheticKey },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        isSpoof: true,
                        reason: 'screen_replay_detected',
                        confidence: 94,
                        signals: ['lcd_moire', 'monitor_bezel'],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });

    const outcome = await checker({
      frameA: { mime: 'image/png', buffer: SAMPLE_PNG_BUFFER },
      frameB: { mime: 'image/png', buffer: SAMPLE_PNG_BUFFER },
      purpose: 'closet_register',
      motionDelta: 0.12,
      divergence: 0.25,
      motionTelemetry: { pixelDelta: 0.09, dx: 0.02, dy: 0.01, scaleRatio: 1.02, gyroDelta: 5.5, durationMs: 450 },
    });
    assert.equal(outcome.isSpoof, true);
    assert.equal(outcome.reason, 'screen_replay_detected');
    assert.ok(outcome.signals.includes('lcd_moire'));
  });

  it(
    'validateAndInspectReceipt validates image magic bytes, reports honest refund limitation, '
      + 'and blocks non-receipt photos when Vision rejects',
    async () => {
      const invalidRes = await antiSpoofMod.validateAndInspectReceipt({
        receiptImageData: 'data:text/plain;base64,aGVsbG8=',
        env: {},
      });
      assert.equal(invalidRes.ok, false);
      assert.equal(invalidRes.code, 'INVALID_RECEIPT_IMAGE');

      const basicOk = await antiSpoofMod.validateAndInspectReceipt({
        receiptImageData: SAMPLE_PNG_DATA_URL,
        env: {},
      });
      assert.equal(basicOk.ok, true);
      assert.equal(basicOk.meta?.refundTrackingAvailable, false);
      assert.equal(basicOk.meta?.inspectionMode, 'magic_bytes_only');
      assert.match(basicOk.meta?.refundNoticeKo ?? '', /환불/);
      assert.match(basicOk.meta?.refundNoticeEn ?? '', /refund/i);

      const syntheticKey = ['unit', 'mock', 'receipt', 'token'].join('-');
      const visionReject = await antiSpoofMod.validateAndInspectReceipt({
        receiptImageData: SAMPLE_PNG_DATA_URL,
        env: { GEMINI_API_KEY: syntheticKey },
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          isLikelyReceipt: false,
                          confidence: 95,
                          storeName: '',
                          purchaseDate: '',
                          totalAmountKrw: null,
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      });
      assert.equal(visionReject.ok, false);
      assert.equal(visionReject.code, 'INVALID_RECEIPT_IMAGE');
      assert.equal(visionReject.status, 422);
    }
  );
});
