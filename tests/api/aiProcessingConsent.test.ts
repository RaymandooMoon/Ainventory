import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-ai-consent-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'ai-consent.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, { createVtonRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/vtonRouter.js'),
  import('../../server/db.js'),
]);

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/**
 * App Store 5.1.2(i): a signed-in user's photo / body profile reaches Google Gemini only after
 * a one-time consent stored in users.ai_processing_consent_at (POST /api/auth/ai-consent).
 */
describe('AI processing consent (Gemini) — endpoint, VTON 428 gate, onboarding demo reset', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let synthCalls = 0;

  async function registerUser(email: string): Promise<{ id: number; token: string }> {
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
        displayName: 'Consent Tester',
        gender: 'female',
      }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as { token: string; user: { id: number } };
    return { id: body.user.id, token: body.token };
  }

  function postConsent(token: string | null, payload: unknown) {
    return fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : { 'X-Demo-Mode': 'sample' }),
      },
      body: JSON.stringify(payload),
    });
  }

  function postVton(route: string, token: string | null) {
    return fetch(`${baseUrl}/api/vton/${route}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : { 'X-Demo-Mode': 'sample' }),
      },
      body: JSON.stringify({
        closet: token ? undefined : 'sample',
        portraitDataUrl: TINY_PNG,
        profile: { heightCm: 165, weightKg: 52 },
        slots: { top: { id: 1, name: 'Tee', category: 'top', image_url: TINY_PNG } },
      }),
    });
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use(
      '/api/vton',
      createVtonRouter({
        db: dbMod.default,
        synthesizeVtonLookImpl: async () => {
          synthCalls += 1;
          return { ok: true, provider: 'mock-consent-vton', imageUrl: TINY_PNG };
        },
      })
    );
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    await dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('grants and withdraws consent; refuses sample guests and bad payloads', async () => {
    const user = await registerUser('consent-endpoint@example.com');

    const me0 = await (
      await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${user.token}` } })
    ).json();
    assert.equal(me0.user.aiProcessingConsentAt, null);

    assert.equal((await postConsent(null, { granted: true })).status, 401);
    const bad = await postConsent(user.token, { granted: 'yes' });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, 'INVALID_CONSENT_PAYLOAD');

    const grantRes = await postConsent(user.token, { granted: true });
    assert.equal(grantRes.status, 200);
    const grant = await grantRes.json();
    assert.equal(grant.ok, true);
    assert.ok(!Number.isNaN(Date.parse(grant.aiProcessingConsentAt)));
    assert.equal(grant.user.aiProcessingConsentAt, grant.aiProcessingConsentAt);

    const withdrawRes = await postConsent(user.token, { granted: false });
    assert.equal(withdrawRes.status, 200);
    const withdraw = await withdrawRes.json();
    assert.equal(withdraw.aiProcessingConsentAt, null);
    assert.equal(withdraw.user.aiProcessingConsentAt, null);
  });

  it('refuses the realistic try-on (synthesize, jobs, preview) with 428 until the member agrees', async () => {
    const user = await registerUser('consent-vton@example.com');
    const callsBefore = synthCalls;

    for (const route of ['synthesize', 'jobs', 'preview']) {
      const res = await postVton(route, user.token);
      assert.equal(res.status, 428, `${route} must require consent`);
      const body = await res.json();
      assert.equal(body.code, 'AI_CONSENT_REQUIRED');
    }
    assert.equal(synthCalls, callsBefore, 'nothing may reach the Gemini synthesizer');

    const quotaRes = await fetch(`${baseUrl}/api/auth/quota`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const quota = await quotaRes.json();
    assert.equal(quota.vton.used, 0, 'a refusal must not consume AI quota');

    assert.equal((await postConsent(user.token, { granted: true })).status, 200);
    const okRes = await postVton('synthesize', user.token);
    assert.equal(okRes.status, 200);
    assert.equal(synthCalls, callsBefore + 1);

    // Withdrawing closes the gate again.
    assert.equal((await postConsent(user.token, { granted: false })).status, 200);
    assert.equal((await postVton('synthesize', user.token)).status, 428);
  });

  it('keeps the public sample demo working: sample guests are not consent-gated', async () => {
    const res = await postVton('synthesize', null);
    assert.equal(res.status, 200);
  });

  it('starts every onboarding demo visitor without consent so each one sees the consent screen', async () => {
    const first = await fetch(`${baseUrl}/api/auth/onboarding-demo`, { method: 'POST' });
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.user.aiProcessingConsentAt, null);

    assert.equal((await postConsent(firstBody.token, { granted: true })).status, 200);

    const second = await fetch(`${baseUrl}/api/auth/onboarding-demo`, { method: 'POST' });
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.equal(secondBody.user.aiProcessingConsentAt, null);
  });
});
