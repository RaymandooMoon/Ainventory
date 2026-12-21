import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-meanflow-api-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'meanflow-api.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [
  { default: express },
  { createApiRouter },
  { createVtonRouter },
  { resolveMeanflowPreviewConfig },
  { VTON_TELEMETRY_FEATURES },
  { assignUserRole },
  dbMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/vtonRouter.js'),
  import('../../server/meanflowPreviewAdapter.js'),
  import('../../server/vtonTelemetryService.js'),
  import('../../server/rbac.js'),
  import('../../server/db.js'),
]);

async function registerTestUser(baseUrl: string, email: string, displayName: string) {
  const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
  const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      code: String(otpBody.devPreviewCode || otpBody.code || ''),
      password: 'Password123!',
      displayName,
      gender: 'male',
    }),
  });
  const reg = (await regRes.json()) as { token: string; user?: { id: number } };
  // Try-on/preview send body data to Gemini: these members have agreed (POST /api/auth/ai-consent).
  const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` },
    body: JSON.stringify({ granted: true }),
  });
  assert.equal(consentRes.status, 200);
  return reg;
}

describe('[UPM-STUDIO-02] MeanFlow Phase 0/2 API Integration & Security Hardening', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let memberToken = '';
  let adminToken = '';
  let demoToken = '';
  let failMeanflowNext = false;

  before(async () => {
    await dbMod.initDb();
    const previewConfig = resolveMeanflowPreviewConfig({
      MEANFLOW_PREVIEW_ENABLED: '1',
      MEANFLOW_PREVIEW_URL: 'https://gpu.ainvtry.example/predict',
      MEANFLOW_PREVIEW_CANARY_PCT: '100',
      MEANFLOW_PREVIEW_NFE: '4',
      MEANFLOW_PREVIEW_TIMEOUT_MS: '1500',
    });

    const app = express();
    app.use(
      '/api/vton',
      createVtonRouter({
        db: dbMod.default,
        maxDailyPreviewsPerUser: 2,
        meanflowPreviewConfig: previewConfig,
        synthesizeVtonLookImpl: async () => ({
          ok: true,
          provider: 'gemini-vton',
          imageUrl: 'data:image/webp;base64,FINAL360',
          latencyMs: 3200,
        }),
        meanflowFetchImpl: async () => {
          if (failMeanflowNext) {
            const err = new Error('Simulated cold start abort');
            err.name = 'AbortError';
            throw err;
          }
          return new Response(
            JSON.stringify({
              imageUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
              nfe: 4,
              model: 'meanflow-fastgen-4nfe',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
        geminiFastPreviewImpl: async () => ({
          ok: true,
          imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          model: 'gemini-3.1-flash-lite-image',
        }),
      })
    );
    app.use('/api', createApiRouter());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const memberReg = await registerTestUser(baseUrl, 'meanflow-member@ainvtry.test', 'Member User');
    memberToken = memberReg.token;

    const adminReg = await registerTestUser(baseUrl, 'meanflow-admin@ainvtry.test', 'Admin User');
    adminToken = adminReg.token;
    const adminRow = await dbMod.default
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('meanflow-admin@ainvtry.test');
    await assignUserRole(dbMod.default, adminRow.id, 'admin');

    const demoReg = await registerTestUser(baseUrl, 'meanflow-demo@ainvtry.test', 'Demo User');
    demoToken = demoReg.token;
    const demoRow = await dbMod.default
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('meanflow-demo@ainvtry.test');
    await assignUserRole(dbMod.default, demoRow.id, 'site_demo');
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exposes non-secret meanflow capability flags on GET /api/vton/status', async () => {
    const res = await fetch(`${baseUrl}/api/vton/status`, {
      headers: { 'X-Demo-Mode': 'sample' },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      meanflow?: { previewConfigured: boolean; previewCanaryPct: number; previewNfe: number };
    };
    assert.equal(body.ok, true);
    assert.equal(body.meanflow?.previewConfigured, true);
    assert.equal(body.meanflow?.previewCanaryPct, 100);
    assert.equal(body.meanflow?.previewNfe, 4);
  });

  it('blocks unauthenticated sample guest (401) and site_demo role (403) on POST /api/vton/preview', async () => {
    const guestRes = await fetch(`${baseUrl}/api/vton/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-Mode': 'sample' },
      body: JSON.stringify({ slots: { top: { id: 1, name: 'Coat' } } }),
    });
    assert.equal(guestRes.status, 401);

    const demoRes = await fetch(`${baseUrl}/api/vton/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${demoToken}` },
      body: JSON.stringify({ slots: { top: { id: 1, name: 'Coat' } } }),
    });
    assert.equal(demoRes.status, 403);
  });

  it('serves POST /api/vton/preview with canary, fallback, modesty lock, and enforces per-user daily cap', async () => {
    failMeanflowNext = false;
    const okRes = await fetch(`${baseUrl}/api/vton/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({
        slots: { top: { id: 1, name: '브라운 울 코트' } },
        profile: { heightCm: 176, portraitDataUrl: 'data:image/jpeg;base64,SENSITIVE_PII' },
        nfe: 4,
      }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      ok: boolean;
      provider: string;
      tier: string;
      safetyMode: string;
      nfe: number;
    };
    assert.equal(okBody.ok, true);
    assert.equal(okBody.provider, 'meanflow-preview');
    assert.equal(okBody.tier, 'fast-preview');
    assert.equal(okBody.safetyMode, 'standard');
    assert.equal(okBody.nfe, 4);

    failMeanflowNext = true;
    const fallbackRes = await fetch(`${baseUrl}/api/vton/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({
        slots: { underwear: { id: 2, name: 'Cotton Underwear' } },
      }),
    });
    assert.equal(fallbackRes.status, 200);
    const fallbackBody = (await fallbackRes.json()) as {
      ok: boolean;
      provider: string;
      safetyMode: string;
      fallbackReason: string;
    };
    assert.equal(fallbackBody.ok, true);
    assert.equal(fallbackBody.provider, 'gemini-fast-preview');
    assert.equal(fallbackBody.safetyMode, 'editorial_modesty_lock');
    assert.equal(fallbackBody.fallbackReason, 'meanflow_coldstart_timeout');

    // 3rd preview call for same member hits maxDailyPreviewsPerUser=2
    const cappedRes = await fetch(`${baseUrl}/api/vton/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ slots: { top: { id: 3, name: 'Oxford Shirt' } } }),
    });
    assert.equal(cappedRes.status, 429);
    const cappedBody = (await cappedRes.json()) as { code: string };
    assert.equal(cappedBody.code, 'DAILY_PREVIEW_QUOTA_EXCEEDED');
  });

  it('records finalize telemetry on POST /api/vton/jobs completion and restricts GET /api/vton/metrics strictly to admins', async () => {
    const jobRes = await fetch(`${baseUrl}/api/vton/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ slots: { top: { id: 1, name: 'Camel Coat' } } }),
    });
    assert.equal(jobRes.status, 202);
    const jobCreate = (await jobRes.json()) as { job: { id: string } };
    let jobStatus = 'queued';
    for (let i = 0; i < 30 && jobStatus !== 'completed' && jobStatus !== 'failed'; i += 1) {
      await new Promise((r) => setTimeout(r, 30));
      const poll = await fetch(`${baseUrl}/api/vton/jobs/${jobCreate.job.id}`, {
        headers: { Authorization: `Bearer ${memberToken}` },
      });
      const pollBody = (await poll.json()) as { job: { status: string } };
      jobStatus = pollBody.job.status;
    }
    assert.equal(jobStatus, 'completed');

    // Unauthenticated guest -> 401
    const unauth = await fetch(`${baseUrl}/api/vton/metrics`, {
      headers: { 'X-Demo-Mode': 'sample' },
    });
    assert.equal(unauth.status, 401);

    // Regular member -> 403 ADMIN_REQUIRED
    const memberDenied = await fetch(`${baseUrl}/api/vton/metrics`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(memberDenied.status, 403);
    const deniedBody = (await memberDenied.json()) as { code: string };
    assert.equal(deniedBody.code, 'ADMIN_REQUIRED');

    // Admin -> 200 with both preview & finalize counts from isolated telemetry feature keys
    const adminRes = await fetch(`${baseUrl}/api/vton/metrics?windowDays=30`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRes.status, 200);
    const body = (await adminRes.json()) as {
      ok: boolean;
      metrics: {
        totalPreviewCalls: number;
        totalFinalizeCalls: number;
        providers: Record<string, number>;
        phase1Ready: boolean;
      };
    };
    assert.equal(body.ok, true);
    assert.ok(body.metrics.totalPreviewCalls >= 2);
    assert.ok(body.metrics.totalFinalizeCalls >= 1);
    assert.ok((body.metrics.providers['meanflow-preview'] || 0) >= 1);
    assert.ok((body.metrics.providers['gemini-fast-preview'] || 0) >= 1);
    assert.ok((body.metrics.providers['gemini-vton'] || 0) >= 1);
    assert.equal(body.metrics.phase1Ready, false);

    // Verify telemetry rows never reuse quota feature 'vton_synthesize'
    const telemetryRows = await dbMod.default
      .prepare("SELECT feature FROM ai_usage_logs WHERE status = 'telemetry'")
      .all();
    assert.ok(telemetryRows.length >= 3);
    for (const row of telemetryRows) {
      assert.notEqual(row.feature, 'vton_synthesize');
      assert.ok(
        row.feature === VTON_TELEMETRY_FEATURES.preview ||
          row.feature === VTON_TELEMETRY_FEATURES.finalize
      );
    }
  });
});
