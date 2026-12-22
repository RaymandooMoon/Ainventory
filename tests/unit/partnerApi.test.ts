import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import {
  appendReturningIdIfNeeded,
  createDatabaseAdapter,
  createPostgresAdapterFromPool,
  translateSqlForPostgres,
} from '../../server/dbAdapter.js';
import {
  authenticatePartnerKey,
  constantTimeHashEquals,
  extractKeyPrefix,
  generateSandboxApiKey,
  hashPartnerApiKey,
  isValidSandboxKeyFormat,
  issuePartnerKey,
  listPartnerKeys,
  revokePartnerKey,
} from '../../server/partnerApi/keys.js';
import {
  DEFAULT_SANDBOX_COST_KRW,
  createPerMinuteLimiter,
  currentUtcMonth,
  evaluateMonthlyCap,
  getPartnerMonthlyUsage,
  releasePartnerUsageReservation,
  reservePartnerUsage,
  resolveSandboxCostKrw,
} from '../../server/partnerApi/metering.js';
import { parsePartnerKeyCliArgs, runPartnerKeyCli } from '../../scripts/partner-api-keys.mjs';
import { PartnerVtonError, createPartnerVtonClient } from '../../sdk/partner-vton/index.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-partner-unit-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'vton-env.db');

const [sandboxMod, dbMod] = await Promise.all([
  import('../../server/partnerApi/sandboxTryOn.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Partner VTON Sandbox API — keys, metering, isolation & SDK unit tests', () => {
  let testDb: Awaited<ReturnType<typeof createDatabaseAdapter>>['db'];
  let closeTestDb: () => void = () => {};

  before(async () => {
    const created = await createDatabaseAdapter({ dbPath: path.join(tmpDir, 'partner.db') });
    testDb = created.db;
    closeTestDb = created.closeAndFlush;
  });

  after(() => {
    closeTestDb();
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates sandbox-format keys, hashes deterministically, and compares hashes in constant time', () => {
    const k1 = generateSandboxApiKey();
    const k2 = generateSandboxApiKey();
    assert.match(k1, /^invtry_sbx_[A-Za-z0-9_-]{32}$/);
    assert.notEqual(k1, k2);
    assert.equal(extractKeyPrefix(k1), 'invtry_s');
    assert.equal(extractKeyPrefix(k1).length, 8);
    assert.equal(isValidSandboxKeyFormat(k1), true);
    assert.equal(isValidSandboxKeyFormat(`invtry_live_${'A'.repeat(32)}`), false);
    assert.equal(isValidSandboxKeyFormat('invtry_sbx_short'), false);

    const h1 = hashPartnerApiKey(k1);
    const h2 = hashPartnerApiKey(k2);
    assert.match(h1, /^[0-9a-f]{64}$/);
    assert.equal(h1, hashPartnerApiKey(k1));
    assert.notEqual(h1, h2);
    assert.equal(constantTimeHashEquals(h1, h1), true);
    assert.equal(constantTimeHashEquals(h1, h2), false);
    assert.equal(constantTimeHashEquals(h1, 'not-a-hash'), false);
    assert.equal(constantTimeHashEquals(h1, h1.slice(0, 62)), false);
  });

  it('stores only prefix + SHA-256 hash in DB, rejects live mode everywhere, and supports revoke', async () => {
    await assert.rejects(
      () =>
        issuePartnerKey(testDb, {
          partnerName: 'Forbidden Live Partner',
          mode: 'live',
          perMinuteLimit: 10,
          monthlyCallLimit: 100,
          monthlyCostCapKrw: 50_000,
        }),
      /sandbox/i
    );

    const issued = await issuePartnerKey(testDb, {
      partnerName: 'Atelier Sandbox',
      perMinuteLimit: 5,
      monthlyCallLimit: 50,
      monthlyCostCapKrw: 10_000,
    });
    assert.match(issued.key, /^invtry_sbx_[A-Za-z0-9_-]{32}$/);
    assert.equal(issued.record.mode, 'sandbox');
    assert.equal(issued.record.keyPrefix, 'invtry_s');

    // Raw key must NEVER appear in the stored DB row
    const rawRow = (await testDb
      .prepare('SELECT * FROM partner_api_keys WHERE id = ?')
      .get(issued.record.id)) as Record<string, unknown>;
    assert.equal(rawRow.key_hash, hashPartnerApiKey(issued.key));
    assert.equal(JSON.stringify(rawRow).includes(issued.key), false);

    // DB CHECK constraint also blocks raw SQL live-mode inserts
    await assert.rejects(() =>
      testDb
        .prepare(
          `INSERT INTO partner_api_keys (id, partner_name, key_prefix, key_hash, mode, per_minute_limit, monthly_call_limit, monthly_cost_cap_krw, status)
           VALUES (?, ?, ?, ?, 'live', 5, 50, 10000, 'active')`
        )
        .run('pak_bad_live', 'Bad', 'invtry_l', hashPartnerApiKey(`invtry_live_${'B'.repeat(32)}`))
    );

    const authed = await authenticatePartnerKey(testDb, issued.key);
    assert.ok(authed);
    assert.equal(authed.id, issued.record.id);
    assert.equal('key_hash' in (authed as Record<string, unknown>), false);

    // Even if a mock DB returns a row with mode='live', authenticatePartnerKey refuses it
    const fakeKey = generateSandboxApiKey();
    const fakeLiveRowDb = {
      exec: async () => {},
      prepare: () => ({
        all: async () => [
          {
            id: 'pak_mock_live',
            partner_name: 'Mock Live',
            key_prefix: extractKeyPrefix(fakeKey),
            key_hash: hashPartnerApiKey(fakeKey),
            mode: 'live',
            per_minute_limit: 10,
            monthly_call_limit: 100,
            monthly_cost_cap_krw: 10000,
            status: 'active',
            created_at: '2026-12-22T00:00:00.000Z',
            revoked_at: null,
          },
        ],
      }),
    };
    assert.equal(await authenticatePartnerKey(fakeLiveRowDb, fakeKey), null);

    const revoked = await revokePartnerKey(testDb, issued.record.id);
    assert.equal(revoked.ok, true);
    assert.equal(revoked.record?.status, 'revoked');
    assert.equal(await authenticatePartnerKey(testDb, issued.key), null);

    const listed = await listPartnerKeys(testDb);
    assert.ok(listed.some((k: any) => k.id === issued.record.id));
    assert.equal(JSON.stringify(listed).includes(issued.key), false);
  });

  it('CLI prints issued key exactly once to stdout, rejects live mode, and lists/revokes cleanly', async () => {
    assert.equal(parsePartnerKeyCliArgs(['issue', '--partner', 'X', '--mode', 'live']).ok, false);

    let out = '';
    let err = '';
    const io = {
      db: testDb,
      stdout: { write: (s: string) => { out += s; } },
      stderr: { write: (s: string) => { err += s; } },
    };

    const res = await runPartnerKeyCli(
      ['issue', '--partner', 'CLI Brand', '--per-minute', '4', '--monthly-calls', '20', '--cost-cap-krw', '3000'],
      io
    );
    assert.equal(res.exitCode, 0);
    assert.equal(err, '');
    const keyMatches = out.match(/invtry_sbx_[A-Za-z0-9_-]{32}/g) || [];
    assert.equal(keyMatches.length, 1, 'issued key must appear exactly once in stdout');
    const idMatch = out.match(/id:\s+(pak_[a-f0-9-]+)/);
    assert.ok(idMatch);

    let listOut = '';
    const listRes = await runPartnerKeyCli(['list'], {
      db: testDb,
      stdout: { write: (s: string) => { listOut += s; } },
      stderr: { write: () => {} },
    });
    assert.equal(listRes.exitCode, 0);
    assert.ok(listOut.includes(idMatch[1]));
    assert.equal(listOut.includes(keyMatches[0]), false);

    let revOut = '';
    const revRes = await runPartnerKeyCli(['revoke', '--id', idMatch[1]], {
      db: testDb,
      stdout: { write: (s: string) => { revOut += s; } },
      stderr: { write: () => {} },
    });
    assert.equal(revRes.exitCode, 0);
    assert.ok(revOut.includes('Revoked'));
  });

  it('computes metering math, sliding per-minute windows, and atomic SQLite caps under concurrency', async () => {
    assert.equal(resolveSandboxCostKrw({}), DEFAULT_SANDBOX_COST_KRW);
    assert.equal(resolveSandboxCostKrw({ SANDBOX_COST_KRW: '250' }), 250);
    assert.equal(resolveSandboxCostKrw({ SANDBOX_COST_KRW: '0' }), 0);
    assert.equal(resolveSandboxCostKrw({ SANDBOX_COST_KRW: '-5' }), DEFAULT_SANDBOX_COST_KRW);
    assert.equal(resolveSandboxCostKrw({ SANDBOX_COST_KRW: 'abc' }), DEFAULT_SANDBOX_COST_KRW);
    assert.match(currentUtcMonth(Date.UTC(2026, 11, 22)), /^2026-12$/);

    const capOk = evaluateMonthlyCap({
      currentCalls: 1,
      currentCostKrw: 150,
      costKrwDelta: 150,
      monthlyCallLimit: 2,
      monthlyCostCapKrw: 300,
    });
    assert.equal(capOk.allowed, true);
    assert.equal(capOk.calls, 2);
    assert.equal(capOk.costKrw, 300);
    assert.equal(
      evaluateMonthlyCap({
        currentCalls: 2,
        currentCostKrw: 300,
        costKrwDelta: 150,
        monthlyCallLimit: 2,
        monthlyCostCapKrw: 10_000,
      }).error,
      'MONTHLY_CAP_REACHED'
    );
    assert.equal(
      evaluateMonthlyCap({
        currentCalls: 1,
        currentCostKrw: 200,
        costKrwDelta: 150,
        monthlyCallLimit: 100,
        monthlyCostCapKrw: 300,
      }).error,
      'MONTHLY_CAP_REACHED'
    );

    const limiter = createPerMinuteLimiter({ windowMs: 60_000 });
    assert.equal(limiter.consume('k1', 2, 10_000).allowed, true);
    assert.equal(limiter.consume('k1', 2, 25_000).allowed, true);
    const blocked = limiter.consume('k1', 2, 30_000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSec, 40);
    assert.equal(limiter.consume('k2', 2, 30_000).allowed, true);
    assert.equal(limiter.consume('k1', 2, 70_000).allowed, true);

    // Atomic concurrency burst: 8 concurrent attempts against monthlyCallLimit = 3
    const burst = await Promise.all(
      Array.from({ length: 8 }, () =>
        reservePartnerUsage(testDb, {
          keyId: 'pak_burst_1',
          month: '2026-12',
          costKrwDelta: 150,
          monthlyCallLimit: 3,
          monthlyCostCapKrw: 10_000,
        })
      )
    );
    assert.equal(burst.filter((r) => r.allowed).length, 3);
    assert.equal(burst.filter((r) => !r.allowed && r.error === 'MONTHLY_CAP_REACHED').length, 5);

    const snap = await getPartnerMonthlyUsage(testDb, {
      keyId: 'pak_burst_1',
      month: '2026-12',
      monthlyCallLimit: 3,
      monthlyCostCapKrw: 10_000,
    });
    assert.equal(snap.calls, 3);
    assert.equal(snap.costKrw, 450);

    // Release clamps safely at 0
    await releasePartnerUsageReservation(testDb, {
      keyId: 'pak_burst_1',
      month: '2026-12',
      callsDelta: 10,
      costKrwDelta: 9999,
    });
    const afterRelease = await getPartnerMonthlyUsage(testDb, {
      keyId: 'pak_burst_1',
      month: '2026-12',
      monthlyCallLimit: 3,
      monthlyCostCapKrw: 10_000,
    });
    assert.equal(afterRelease.calls, 0);
    assert.equal(afterRelease.costKrw, 0);
  });

  it('executes Postgres-compatible atomic reservation SQL without appending RETURNING id', async () => {
    const insertKeySql = translateSqlForPostgres(
      'INSERT INTO partner_api_keys (id, partner_name) VALUES (?, ?)'
    );
    assert.equal(appendReturningIdIfNeeded(insertKeySql), insertKeySql);

    const insertUsageSql = translateSqlForPostgres(
      'INSERT OR IGNORE INTO partner_api_usage (key_id, month, calls, cost_krw) VALUES (?, ?, 0, 0)'
    );
    assert.equal(
      appendReturningIdIfNeeded(insertUsageSql),
      'INSERT INTO partner_api_usage (key_id, month, calls, cost_krw) VALUES ($1, $2, 0, 0) ON CONFLICT DO NOTHING'
    );

    const seenQueries: string[] = [];
    const mockClient = {
      async query(sql: string) {
        seenQueries.push(sql);
        if (sql.includes('UPDATE partner_api_usage')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT calls, cost_krw')) return { rows: [{ calls: 1, cost_krw: 150 }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const { db: pgDb } = createPostgresAdapterFromPool({
      connect: async () => mockClient,
      query: async (sql: string) => mockClient.query(sql),
      end: async () => {},
    });

    const pgRes = await reservePartnerUsage(pgDb, {
      keyId: 'pak_pg_1',
      month: '2026-12',
      costKrwDelta: 150,
      monthlyCallLimit: 10,
      monthlyCostCapKrw: 5000,
    });
    assert.equal(pgRes.allowed, true);
    assert.ok(seenQueries.some((q) => q.includes('pg_advisory_xact_lock')));
    assert.ok(seenQueries.some((q) => q.includes('ON CONFLICT DO NOTHING') && !q.includes('RETURNING id')));
    assert.ok(seenQueries.some((q) => q.includes('AND calls + $5 <= $6') && q.includes('AND cost_krw + $7 <= $8')));
  });

  it('enforces PARTNER_GARMENT_HOSTS allowlist, HTTPS-only, SSRF blocking, and 4 MB base64 limits', () => {
    assert.equal(
      sandboxMod.validatePartnerGarmentImageUrl('https://cdn.brand.kr/a.webp', {}).ok,
      false
    );
    const env = { PARTNER_GARMENT_HOSTS: 'cdn.brand.kr,*.assets.brand.kr,*' };
    assert.equal(sandboxMod.validatePartnerGarmentImageUrl('https://cdn.brand.kr/a.webp', env).ok, true);
    assert.equal(sandboxMod.validatePartnerGarmentImageUrl('https://img.assets.brand.kr/a.webp', env).ok, true);
    assert.equal(sandboxMod.validatePartnerGarmentImageUrl('http://cdn.brand.kr/a.webp', env).ok, false);
    assert.equal(sandboxMod.validatePartnerGarmentImageUrl('https://evil.example/a.webp', env).ok, false);
    assert.equal(sandboxMod.validatePartnerGarmentImageUrl('https://127.0.0.1/a.webp', { PARTNER_GARMENT_HOSTS: '127.0.0.1' }).ok, false);
    assert.equal(sandboxMod.validatePartnerGarmentImageUrl('https://169.254.169.254/latest', { PARTNER_GARMENT_HOSTS: '169.254.169.254' }).ok, false);

    assert.equal(sandboxMod.decodePartnerGarmentBase64(TINY_PNG_BASE64).ok, true);
    assert.equal(sandboxMod.decodePartnerGarmentBase64(Buffer.from('not-an-image').toString('base64')).ok, false);
    const oversized = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(4 * 1024 * 1024 + 32),
    ]).toString('base64');
    assert.equal(sandboxMod.decodePartnerGarmentBase64(oversized).error, 'GARMENT_IMAGE_TOO_LARGE');
  });

  it('server/partnerApi/* imports nothing from member, garment, wardrobe, or user services and never touches member tables', () => {
    const partnerDir = path.join(REPO_ROOT, 'server', 'partnerApi');
    const entries = fs.readdirSync(partnerDir).filter((f) => f.endsWith('.js'));
    assert.ok(entries.length >= 3);

    const forbiddenImportRe =
      /(?:member|user|garment|closet|auth|session|onboarding|wardrobe|outfit|shopping|calendar|childProfile|rbac|billing|profileConfig|vton\/slots|vton\/synthesize|\.\.\/db\.js)/i;
    const allowedImportRe =
      /^(?:node:|express$|\.\/|\.\.\/vton\/(?:constants|profile|compositeLook|config|gemini|packshot)\.js$)/;
    const forbiddenTableSqlRe =
      /\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:users|garments|closets|closet_members|sessions|user_identities|outfits|wear_logs|child_profiles|profile_configs|shopping_checks|packing_lists)\b/i;

    for (const file of entries) {
      const src = fs.readFileSync(path.join(partnerDir, file), 'utf8');
      const staticImports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
      const dynamicImports = [...src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
      for (const spec of [...staticImports, ...dynamicImports]) {
        assert.equal(
          forbiddenImportRe.test(spec),
          false,
          `Forbidden member/garment/user import in server/partnerApi/${file}: ${spec}`
        );
        assert.equal(
          allowedImportRe.test(spec),
          true,
          `Unexpected import in server/partnerApi/${file}: ${spec}`
        );
      }
      assert.equal(
        forbiddenTableSqlRe.test(src),
        false,
        `Forbidden member/wardrobe table reference in server/partnerApi/${file}`
      );
    }
  });

  it('client SDK calls listMannequins, tryOn, and usage and never leaks key in errors', async () => {
    const calls: Array<{ url: string; method: string; auth: string }> = [];
    const sbxKey = generateSandboxApiKey();
    const mockFetch = (async (url: string, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      calls.push({ url, method: String(init?.method || 'GET'), auth: headers.Authorization || '' });
      if (url.endsWith('/sandbox/mannequins')) {
        return new Response(JSON.stringify({ requestId: 'req_1', sandbox: true, mannequins: [] }), { status: 200 });
      }
      if (url.endsWith('/sandbox/tryon')) {
        return new Response(JSON.stringify({ error: 'MONTHLY_CAP_REACHED', requestId: 'req_2' }), { status: 402 });
      }
      return new Response(JSON.stringify({ requestId: 'req_3', sandbox: true, month: '2026-12' }), { status: 200 });
    }) as unknown as typeof fetch;

    const client = createPartnerVtonClient({
      baseUrl: 'https://api.ainvtry.com/',
      apiKey: sbxKey,
      fetchImpl: mockFetch,
    });

    const m = await client.listMannequins();
    assert.equal(m.sandbox, true);
    const u = await client.usage();
    assert.equal(u.month, '2026-12');

    await assert.rejects(
      () =>
        client.tryOn({
          mannequinId: 'sbx_mannequin_photoreal_m',
          garment: { base64: TINY_PNG_BASE64, category: 'top' },
        }),
      (err: unknown) => {
        assert.ok(err instanceof PartnerVtonError);
        assert.equal(err.status, 402);
        assert.equal(err.code, 'MONTHLY_CAP_REACHED');
        assert.equal(err.message.includes(sbxKey), false);
        return true;
      }
    );
    assert.equal(calls.length, 3);
    assert.ok(calls.every((c) => c.auth === `Bearer ${sbxKey}`));
  });

  it('runs injected live VTON pipeline when PARTNER_SANDBOX_LIVE_AI=true and refunds refundable 503', async () => {
    const [{ default: express }, { createPartnerApiRouter }] = await Promise.all([
      import('express'),
      import('../../server/partnerApi/routes.js'),
    ]);
    const issued = await issuePartnerKey(testDb, {
      partnerName: 'Live Mock Partner',
      perMinuteLimit: 10,
      monthlyCallLimit: 10,
      monthlyCostCapKrw: 5000,
    });
    let nextShouldFail = false;
    const auditLogs: string[] = [];
    const app = express();
    app.use(
      '/api/partner/v1',
      createPartnerApiRouter({
        db: testDb,
        env: {
          PARTNER_API_ENABLED: 'true',
          PARTNER_SANDBOX_LIVE_AI: 'true',
          SANDBOX_COST_KRW: '150',
        },
        logger: (line: string) => auditLogs.push(line),
        liveTryOnImpl: async () =>
          nextShouldFail
            ? { ok: false, imageBase64: null, mimeType: null, reason: 'gemini_api_key_not_configured', refundable: true }
            : { ok: true, imageBase64: TINY_PNG_BASE64, mimeType: 'image/png', reason: null, refundable: false },
      })
    );
    let srv!: ReturnType<typeof app.listen>;
    await new Promise<void>((resolve) => {
      srv = app.listen(0, '127.0.0.1', () => resolve());
    });
    try {
      const addr = srv.address() as AddressInfo;
      const url = `http://127.0.0.1:${addr.port}/api/partner/v1/sandbox/tryon`;
      const headers = { Authorization: `Bearer ${issued.key}`, 'Content-Type': 'application/json' };
      const body = JSON.stringify({
        mannequinId: 'sbx_mannequin_photoreal_m',
        garment: { base64: TINY_PNG_BASE64, category: 'top' },
      });
      const okRes = await fetch(url, { method: 'POST', headers, body });
      const okJson = (await okRes.json()) as Record<string, unknown>;
      assert.equal(okRes.status, 200);
      assert.equal(okJson.sandbox, true);
      assert.equal(okJson.simulated, false);
      assert.equal(okJson.imageBase64, TINY_PNG_BASE64);
      assert.equal(okJson.mimeType, 'image/png');

      nextShouldFail = true;
      const failRes = await fetch(url, { method: 'POST', headers, body });
      assert.equal(failRes.status, 503);
      const afterUsage = await getPartnerMonthlyUsage(testDb, {
        keyId: issued.record.id,
        monthlyCallLimit: 10,
        monthlyCostCapKrw: 5000,
      });
      assert.equal(afterUsage.calls, 1, 'refundable 503 must release reserved call');
      assert.equal(afterUsage.costKrw, 150);
      assert.ok(auditLogs.length >= 2);
      assert.equal(auditLogs.some((l) => l.includes(issued.key)), false);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
