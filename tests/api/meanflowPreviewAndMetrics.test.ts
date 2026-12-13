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

const [{ default: express }, { createApiRouter }, { createVtonRouter }, { resolveMeanflowPreviewConfig }, dbMod] =
  await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/vtonRouter.js'),
    import('../../server/meanflowPreviewAdapter.js'),
    import('../../server/db.js'),
  ]);

describe('[UPM-STUDIO-02] MeanFlow Phase 0/2 API Integration: /api/vton/preview, /api/vton/metrics & /status', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let userToken = '';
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
    app.use(express.json({ limit: '5mb' }));
    app.use(
      '/api/vton',
      createVtonRouter({
        db: dbMod.default,
        meanflowPreviewConfig: previewConfig,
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

    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'meanflow-tester@ainvtry.test' }),
    });
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'meanflow-tester@ainvtry.test',
        code: String(otpBody.devPreviewCode || otpBody.code || ''),
        password: 'Password123!',
        displayName: 'MeanFlow Tester',
        gender: 'male',
      }),
    });
    const regBody = (await regRes.json()) as { token: string };
    userToken = regBody.token;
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

  it('serves POST /api/vton/preview via MeanFlow canary, falls back to Gemini Fast Preview on timeout, and enforces VESFlow modesty lock', async () => {
    failMeanflowNext = false;
    const okRes = await fetch(`${baseUrl}/api/vton/preview`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        slots: { top: { id: 1, name: 'Camel Coat' } },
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
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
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
  });

  it('guards GET /api/vton/metrics for authenticated users and reports persisted Phase 0 telemetry', async () => {
    const unauth = await fetch(`${baseUrl}/api/vton/metrics`, {
      headers: { 'X-Demo-Mode': 'sample' },
    });
    assert.equal(unauth.status, 401);

    const authRes = await fetch(`${baseUrl}/api/vton/metrics?windowDays=30`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(authRes.status, 200);
    const body = (await authRes.json()) as {
      ok: boolean;
      metrics: {
        totalPreviewCalls: number;
        providers: Record<string, number>;
        phase1Ready: boolean;
      };
    };
    assert.equal(body.ok, true);
    assert.ok(body.metrics.totalPreviewCalls >= 2);
    assert.ok((body.metrics.providers['meanflow-preview'] || 0) >= 1);
    assert.ok((body.metrics.providers['gemini-fast-preview'] || 0) >= 1);
    assert.equal(body.metrics.phase1Ready, false);
  });
});
