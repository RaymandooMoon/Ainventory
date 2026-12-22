import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-partner-api-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-partner-api.db');
process.env.PARTNER_API_ENABLED = 'true';
process.env.SANDBOX_COST_KRW = '150';
delete process.env.PARTNER_SANDBOX_LIVE_AI;
delete process.env.PARTNER_GARMENT_HOSTS;

const [{ default: express }, { createApiRouter }, dbMod, keysMod, sdkMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/partnerApi/keys.js'),
  import('../../sdk/partner-vton/index.mjs'),
]);

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const FORBIDDEN_MEMBER_RESPONSE_KEYS = new Set([
  'email',
  'username',
  'userId',
  'user_id',
  'displayName',
  'display_name',
  'heightCm',
  'height_cm',
  'weightKg',
  'weight_kg',
  'chestCm',
  'waistCm',
  'hipCm',
  'skinToneHex',
  'skin_tone_hex',
  'personalColor',
  'personal_color',
  'closet',
  'closetOwner',
  'closet_owner',
  'defaultCloset',
  'garments',
  'wardrobe',
  'portrait',
  'portraitDataUrl',
  'faceDataUrl',
  'keyHash',
  'key_hash',
]);

function collectObjectKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (!value || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const item of value) collectObjectKeys(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out.add(k);
    collectObjectKeys(v, out);
  }
  return out;
}

function assertNoMemberDataInResponse(payload: unknown, label: string) {
  const keys = collectObjectKeys(payload);
  for (const forbidden of FORBIDDEN_MEMBER_RESPONSE_KEYS) {
    assert.equal(keys.has(forbidden), false, `Forbidden member field '${forbidden}' in ${label}`);
  }
}

describe('Brand VTON Partner API (/api/partner/v1) — sandbox integration tests', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const capturedLogs: string[] = [];
  const issuedPlaintextKeys: string[] = [];

  const origStdoutWrite = process.stdout.write;
  const origStderrWrite = process.stderr.write;
  const origConsoleLog = console.log;
  const origConsoleInfo = console.info;
  const origConsoleWarn = console.warn;
  const origConsoleError = console.error;

  const db = dbMod.default;

  async function partnerFetch(
    method: string,
    endpointPath: string,
    bearerKey?: string,
    body?: unknown
  ) {
    const headers: Record<string, string> = {};
    if (bearerKey !== undefined) headers.Authorization = `Bearer ${bearerKey}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api/partner/v1${endpointPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, headers: res.headers, json };
  }

  async function issueTestKey(opts: {
    partnerName: string;
    perMinuteLimit?: number;
    monthlyCallLimit?: number;
    monthlyCostCapKrw?: number;
  }) {
    const issued = await keysMod.issuePartnerKey(db, opts);
    issuedPlaintextKeys.push(issued.key);
    return issued;
  }

  before(async () => {
    const captureArgs = (args: unknown[]) => {
      capturedLogs.push(
        args
          .map((a) =>
            typeof a === 'string' ? a : Buffer.isBuffer(a) ? a.toString('utf8') : String(a)
          )
          .join(' ')
      );
    };

    process.stdout.write = (function patchedStdout(this: NodeJS.WriteStream, ...args: unknown[]) {
      captureArgs([args[0]]);
      return (origStdoutWrite as (...a: unknown[]) => boolean).apply(this, args);
    }) as typeof process.stdout.write;
    process.stderr.write = (function patchedStderr(this: NodeJS.WriteStream, ...args: unknown[]) {
      captureArgs([args[0]]);
      return (origStderrWrite as (...a: unknown[]) => boolean).apply(this, args);
    }) as typeof process.stderr.write;
    console.log = (...args: unknown[]) => {
      captureArgs(args);
      origConsoleLog(...args);
    };
    console.info = (...args: unknown[]) => {
      captureArgs(args);
      origConsoleInfo(...args);
    };
    console.warn = (...args: unknown[]) => {
      captureArgs(args);
      origConsoleWarn(...args);
    };
    console.error = (...args: unknown[]) => {
      captureArgs(args);
      origConsoleError(...args);
    };

    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
    console.log = origConsoleLog;
    console.info = origConsoleInfo;
    console.warn = origConsoleWarn;
    console.error = origConsoleError;
    delete process.env.PARTNER_API_ENABLED;
    delete process.env.PARTNER_SANDBOX_LIVE_AI;
    delete process.env.PARTNER_GARMENT_HOSTS;
    delete process.env.SANDBOX_COST_KRW;
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns 404 for every endpoint when PARTNER_API_ENABLED is off', async () => {
    const issued = await issueTestKey({ partnerName: 'Gate Test Partner' });
    process.env.PARTNER_API_ENABLED = 'false';
    try {
      const m = await partnerFetch('GET', '/sandbox/mannequins', issued.key);
      const t = await partnerFetch('POST', '/sandbox/tryon', issued.key, {
        mannequinId: 'sbx_mannequin_photoreal_m',
        garment: { base64: TINY_PNG_BASE64, category: 'top' },
      });
      const u = await partnerFetch('GET', '/usage', issued.key);
      assert.equal(m.status, 404);
      assert.equal(t.status, 404);
      assert.equal(u.status, 404);
    } finally {
      process.env.PARTNER_API_ENABLED = 'true';
    }
  });

  it('rejects missing, malformed, unknown, revoked, and live-mode keys with uniform 401 without detail', async () => {
    const missing = await partnerFetch('GET', '/sandbox/mannequins');
    assert.equal(missing.status, 401);
    assert.deepEqual(missing.json, { error: 'UNAUTHORIZED' });

    const bad = await partnerFetch('GET', '/sandbox/mannequins', keysMod.generateSandboxApiKey());
    assert.equal(bad.status, 401);
    assert.deepEqual(bad.json, { error: 'UNAUTHORIZED' });

    const fakeLive = `invtry_live_${'Z'.repeat(32)}`;
    const liveRes = await partnerFetch('GET', '/sandbox/mannequins', fakeLive);
    assert.equal(liveRes.status, 401);
    assert.deepEqual(liveRes.json, { error: 'UNAUTHORIZED' });

    await assert.rejects(
      () => keysMod.issuePartnerKey(db, { partnerName: 'Live Refused', mode: 'live' }),
      /sandbox/i
    );

    const issued = await issueTestKey({ partnerName: 'Revoke Test Partner' });
    const okBefore = await partnerFetch('GET', '/sandbox/mannequins', issued.key);
    assert.equal(okBefore.status, 200);

    await keysMod.revokePartnerKey(db, issued.record.id);
    const afterRevoke = await partnerFetch('GET', '/sandbox/mannequins', issued.key);
    assert.equal(afterRevoke.status, 401);
    assert.deepEqual(afterRevoke.json, { error: 'UNAUTHORIZED' });

    // No HTTP route can create keys
    const active = await issueTestKey({ partnerName: 'No Key Route Partner' });
    const noKeyRoute = await partnerFetch('POST', '/keys', active.key, { partnerName: 'X' });
    assert.equal(noKeyRoute.status, 404);
  });

  it('returns fixed sample mannequins and simulated tryon result with zero member data fields', async () => {
    const issued = await issueTestKey({
      partnerName: 'Simulated Tryon Partner',
      perMinuteLimit: 20,
      monthlyCallLimit: 50,
      monthlyCostCapKrw: 50_000,
    });

    const mRes = await partnerFetch(
      'GET',
      '/sandbox/mannequins?do_not_log_qs=sentinel999',
      issued.key
    );
    assert.equal(mRes.status, 200);
    assert.equal(mRes.json.sandbox, true);
    const mannequins = mRes.json.mannequins as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(mannequins) && mannequins.length >= 3);
    for (const m of mannequins) {
      assert.match(String(m.imageUrl || ''), /^\/seed\//);
    }
    assertNoMemberDataInResponse(mRes.json, 'GET /sandbox/mannequins');

    // Image URLs are refused outright: the server never fetches a partner-supplied address
    const disallowedUrl = await partnerFetch('POST', '/sandbox/tryon', issued.key, {
      mannequinId: mannequins[0].id,
      garment: { imageUrl: 'https://cdn.partner.example/top.webp', category: 'top' },
    });
    assert.equal(disallowedUrl.status, 400);
    assert.equal(disallowedUrl.json.error, 'IMAGE_URL_NOT_SUPPORTED_YET');

    // Rejects bad category, >60 brand/sku, and oversized >4MB base64 without consuming usage
    const badCat = await partnerFetch('POST', '/sandbox/tryon', issued.key, {
      mannequinId: mannequins[0].id,
      garment: { base64: TINY_PNG_BASE64, category: 'not_a_vton_slot' },
    });
    assert.equal(badCat.status, 400);

    const longBrand = await partnerFetch('POST', '/sandbox/tryon', issued.key, {
      mannequinId: mannequins[0].id,
      garment: { base64: TINY_PNG_BASE64, category: 'top', brand: 'B'.repeat(61) },
    });
    assert.equal(longBrand.status, 400);

    const oversizedPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(4 * 1024 * 1024 + 64),
    ]).toString('base64');
    const tooLarge = await partnerFetch('POST', '/sandbox/tryon', issued.key, {
      mannequinId: mannequins[0].id,
      garment: { base64: oversizedPng, category: 'top' },
    });
    assert.equal(tooLarge.status, 400);

    // Valid base64 tryon -> deterministic simulated showcase result
    const tryon = await partnerFetch('POST', '/sandbox/tryon', issued.key, {
      mannequinId: mannequins[0].id,
      garment: {
        base64: TINY_PNG_BASE64,
        category: 'top',
        brand: 'Atelier Sample',
        sku: 'SKU-001',
      },
    });
    assert.equal(tryon.status, 200);
    assert.equal(tryon.json.sandbox, true);
    assert.equal(tryon.json.simulated, true);
    assert.match(String(tryon.json.requestId || ''), /^req_[a-f0-9]{24}$/);
    assert.match(String(tryon.json.imageUrl || ''), /^\/seed\/vton-showcase-/);
    const usageObj = tryon.json.usage as Record<string, unknown>;
    assert.equal(usageObj.calls, 1);
    assert.equal(usageObj.costKrw, 150);
    assertNoMemberDataInResponse(tryon.json, 'POST /sandbox/tryon');

    // Even with a host allowlist set, URLs stay refused and nothing is fetched
    process.env.PARTNER_GARMENT_HOSTS = 'cdn.brand.example';
    try {
      const urlStill = await partnerFetch('POST', '/sandbox/tryon', issued.key, {
        mannequinId: mannequins[1].id,
        garment: { imageUrl: 'https://cdn.brand.example/item.webp', category: 'outer' },
      });
      assert.equal(urlStill.status, 400);
      assert.equal(urlStill.json.error, 'IMAGE_URL_NOT_SUPPORTED_YET');
    } finally {
      delete process.env.PARTNER_GARMENT_HOSTS;
    }
    // A second accepted call, by base64, so the usage counters below see two calls
    const second = await partnerFetch('POST', '/sandbox/tryon', issued.key, {
      mannequinId: mannequins[1].id,
      garment: { base64: TINY_PNG_BASE64, category: 'outer' },
    });
    assert.equal(second.status, 200);

    // GET /usage returns only this key's counters and limits
    const usageRes = await partnerFetch('GET', '/usage', issued.key);
    assert.equal(usageRes.status, 200);
    assert.equal((usageRes.json.usage as Record<string, unknown>).calls, 2);
    assert.equal((usageRes.json.usage as Record<string, unknown>).costKrw, 300);
    assert.equal((usageRes.json.limits as Record<string, unknown>).monthlyCallLimit, 50);
    assertNoMemberDataInResponse(usageRes.json, 'GET /usage');
  });

  it('enforces per-minute 429 with Retry-After header', async () => {
    const issued = await issueTestKey({
      partnerName: 'RPM Limit Partner',
      perMinuteLimit: 2,
      monthlyCallLimit: 100,
      monthlyCostCapKrw: 100_000,
    });
    const payload = {
      mannequinId: 'sbx_mannequin_photoreal_m',
      garment: { base64: TINY_PNG_BASE64, category: 'top' },
    };
    assert.equal((await partnerFetch('POST', '/sandbox/tryon', issued.key, payload)).status, 200);
    assert.equal((await partnerFetch('POST', '/sandbox/tryon', issued.key, payload)).status, 200);
    const third = await partnerFetch('POST', '/sandbox/tryon', issued.key, payload);
    assert.equal(third.status, 429);
    const retryAfter = Number(third.headers.get('retry-after'));
    assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60);
  });

  it('enforces monthly call limit and KRW cost cap with 402 MONTHLY_CAP_REACHED', async () => {
    const payload = {
      mannequinId: 'sbx_mannequin_stylized_u',
      garment: { base64: TINY_PNG_BASE64, category: 'bottom' },
    };

    // 1. Call limit cap
    const callKey = await issueTestKey({
      partnerName: 'Call Cap Partner',
      perMinuteLimit: 20,
      monthlyCallLimit: 2,
      monthlyCostCapKrw: 100_000,
    });
    assert.equal((await partnerFetch('POST', '/sandbox/tryon', callKey.key, payload)).status, 200);
    assert.equal((await partnerFetch('POST', '/sandbox/tryon', callKey.key, payload)).status, 200);
    const overCalls = await partnerFetch('POST', '/sandbox/tryon', callKey.key, payload);
    assert.equal(overCalls.status, 402);
    assert.equal(overCalls.json.error, 'MONTHLY_CAP_REACHED');

    const callUsage = await partnerFetch('GET', '/usage', callKey.key);
    assert.equal((callUsage.json.usage as Record<string, unknown>).calls, 2);

    // 2. Monthly KRW cost cap (SANDBOX_COST_KRW = 150, cap = 250 -> 2nd call refuses)
    const costKey = await issueTestKey({
      partnerName: 'Cost Cap Partner',
      perMinuteLimit: 20,
      monthlyCallLimit: 100,
      monthlyCostCapKrw: 250,
    });
    assert.equal((await partnerFetch('POST', '/sandbox/tryon', costKey.key, payload)).status, 200);
    const overCost = await partnerFetch('POST', '/sandbox/tryon', costKey.key, payload);
    assert.equal(overCost.status, 402);
    assert.equal(overCost.json.error, 'MONTHLY_CAP_REACHED');

    const costUsage = await partnerFetch('GET', '/usage', costKey.key);
    assert.equal((costUsage.json.usage as Record<string, unknown>).calls, 1);
    assert.equal((costUsage.json.usage as Record<string, unknown>).costKrw, 150);
  });

  it('works end-to-end via the zero-dependency sdk/partner-vton client', async () => {
    const issued = await issueTestKey({
      partnerName: 'SDK E2E Partner',
      perMinuteLimit: 20,
      monthlyCallLimit: 20,
      monthlyCostCapKrw: 20_000,
    });
    const sbxKey = issued.key;
    const client = sdkMod.createPartnerVtonClient({ baseUrl, apiKey: sbxKey });

    const list = await client.listMannequins();
    assert.ok(Array.isArray(list.mannequins) && list.mannequins.length >= 3);

    const result = await client.tryOn({
      mannequinId: list.mannequins[0].id,
      garment: { base64: TINY_PNG_BASE64, category: 'top', brand: 'SDK Brand', sku: 'SDK-1' },
    });
    assert.equal(result.sandbox, true);
    assert.equal(result.simulated, true);

    const usage = await client.usage();
    assert.equal(usage.usage.calls, 1);
  });

  it('logs only requestId, keyPrefix, statusCode, durationMs and NEVER logs keys, images, or query strings', () => {
    const allLogs = capturedLogs.join('\n');
    const auditLines = allLogs
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('{') && line.includes('"partner_api_request"'));

    assert.ok(auditLines.length >= 5, 'expected structured partner_api_request log lines');
    for (const line of auditLines) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      assert.deepEqual(
        Object.keys(parsed).sort(),
        ['durationMs', 'keyPrefix', 'requestId', 'statusCode', 'type']
      );
      assert.match(String(parsed.requestId || ''), /^req_[a-f0-9]{24}$/);
      if (parsed.keyPrefix !== null) {
        assert.equal(String(parsed.keyPrefix).length, 8);
      }
    }

    assert.ok(issuedPlaintextKeys.length >= 5);
    for (const key of issuedPlaintextKeys) {
      assert.equal(allLogs.includes(key), false, 'full partner key must never appear in logs');
      const secretSuffix = key.slice('invtry_sbx_'.length);
      assert.equal(allLogs.includes(secretSuffix), false, 'partner key secret must never appear in logs');
    }
    assert.equal(allLogs.includes(TINY_PNG_BASE64), false, 'image base64 must never appear in logs');
    assert.equal(allLogs.includes('do_not_log_qs'), false, 'query strings must never appear in logs');
    assert.equal(allLogs.includes('secretqs'), false, 'garment URL query strings must never appear in logs');
  });
});
