import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-ai-consent-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'ai-consent.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [
  { default: express },
  { createApiRouter },
  { createVtonRouter },
  { mountOnboardingRoutes },
  dbMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/vtonRouter.js'),
  import('../../server/onboardingRoutes.js'),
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
  let onboardingAnalyzerCalls = 0;
  let nextOnboardingAnalyzerResult: Record<string, unknown> | null = null;
  let nextOnboardingAnalyzerError: Error | null = null;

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
    app.use(
      '/api',
      createApiRouter({
        onboardingPhotoAnalyzer: async () => {
          onboardingAnalyzerCalls += 1;
          if (nextOnboardingAnalyzerError) {
            const err = nextOnboardingAnalyzerError;
            nextOnboardingAnalyzerError = null;
            throw err;
          }
          return nextOnboardingAnalyzerResult;
        },
      })
    );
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

    const me0Res = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.match(String(me0Res.headers.get('cache-control') || ''), /no-store/);
    const me0 = await me0Res.json();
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

    const meAfterWithdraw = await (
      await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${user.token}` } })
    ).json();
    assert.equal(meAfterWithdraw.user.aiProcessingConsentAt, null);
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

  it('gates onboarding photo height/weight estimation by consent, requires full_body, preserves gender/age on rejection, and persists edited values', async () => {
    const user = await registerUser('consent-onboarding-body@example.com');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    };
    const analyzePhoto = (extraBody: Record<string, unknown> = {}) =>
      fetch(`${baseUrl}/api/auth/onboarding/analyze-photo`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ imageDataUrl: TINY_PNG, ...extraBody }),
      });

    // 1. No DB consent (even with forged request flags) -> analyzer is never called and bodyEstimate is null.
    const callsBefore = onboardingAnalyzerCalls;
    nextOnboardingAnalyzerResult = {
      gender: 'female',
      ageGroup: '20s',
      heightCm: 166,
      weightKg: 55,
      photoScope: 'full_body',
      confidence: 0.88,
    };
    const noConsentRes = await analyzePhoto({
      consent: true,
      aiConsent: true,
      aiProcessingConsent: true,
      hintGender: 'female',
      hintAgeGroup: '40s',
    });
    assert.equal(noConsentRes.status, 200);
    const noConsentBody = await noConsentRes.json();
    assert.equal(onboardingAnalyzerCalls, callsBefore, 'no consent must never invoke vision analyzer');
    assert.equal(noConsentBody.analyzedByAi, false);
    assert.equal(noConsentBody.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(noConsentBody.storedOnServer, false);
    assert.equal(noConsentBody.bodyEstimate, null);
    assert.equal(noConsentBody.estimate.heightCm, null);
    assert.equal(noConsentBody.estimate.weightKg, null);
    assert.equal(noConsentBody.estimate.gender, 'female');
    assert.equal(noConsentBody.estimate.ageGroup, '40s');

    // 2. Grant consent -> valid full-body estimate returns bounded { heightCm, weightKg, confidence }.
    assert.equal((await postConsent(user.token, { granted: true })).status, 200);
    const validRes = await analyzePhoto();
    assert.equal(validRes.status, 200);
    const validBody = await validRes.json();
    assert.equal(onboardingAnalyzerCalls, callsBefore + 1);
    assert.equal(validBody.analyzedByAi, true);
    assert.equal(validBody.storedOnServer, false);
    assert.deepEqual(validBody.bodyEstimate, { heightCm: 166, weightKg: 55, confidence: 0.88 });
    assert.equal(validBody.estimate.heightCm, 166);
    assert.equal(validBody.estimate.weightKg, 55);

    // Verify the earlier unconsented call did not consume onboarding_vision quota.
    const usageRow = (await dbMod.default
      .prepare("SELECT COUNT(*) AS n FROM ai_usage_logs WHERE user_id = ? AND feature = 'onboarding_vision'")
      .get(String(user.id))) as { n: number };
    assert.equal(Number(usageRow.n), 1);

    // 3. Passport/ID headshot (face_only) -> null and keeps member's gender/ageGroup.
    nextOnboardingAnalyzerResult = {
      gender: 'male',
      ageGroup: '50s',
      heightCm: 165,
      weightKg: 54,
      photoScope: 'face_only',
      confidence: 0.8,
    };
    const headshotBody = await (await analyzePhoto({ hintGender: 'female', hintAgeGroup: '40s' })).json();
    assert.equal(headshotBody.bodyEstimate, null);
    assert.equal(headshotBody.estimate.heightCm, null);
    assert.equal(headshotBody.estimate.weightKg, null);
    assert.equal(headshotBody.estimate.gender, 'female');
    assert.equal(headshotBody.estimate.ageGroup, '40s');

    // 3b. Upper-body photo -> null (full_body required) and keeps member's gender/ageGroup.
    nextOnboardingAnalyzerResult = {
      gender: 'male',
      ageGroup: '50s',
      heightCm: 171,
      weightKg: 62,
      photoScope: 'upper_body',
      confidence: 0.88,
    };
    const upperBody = await (await analyzePhoto({ hintGender: 'female', hintAgeGroup: '40s' })).json();
    assert.equal(upperBody.bodyEstimate, null);
    assert.equal(upperBody.estimate.photoScope, 'upper_body');
    assert.equal(upperBody.estimate.heightCm, null);
    assert.equal(upperBody.estimate.weightKg, null);
    assert.equal(upperBody.estimate.gender, 'female');
    assert.equal(upperBody.estimate.ageGroup, '40s');

    // 4. Low confidence -> null and keeps member's gender/ageGroup.
    nextOnboardingAnalyzerResult = {
      gender: 'male',
      ageGroup: '50s',
      heightCm: 165,
      weightKg: 54,
      photoScope: 'full_body',
      confidence: 0.35,
    };
    const lowConfBody = await (await analyzePhoto({ hintGender: 'female', hintAgeGroup: '40s' })).json();
    assert.equal(lowConfBody.bodyEstimate, null);
    assert.equal(lowConfBody.estimate.heightCm, null);
    assert.equal(lowConfBody.estimate.gender, 'female');
    assert.equal(lowConfBody.estimate.ageGroup, '40s');

    // 4b. Sub-threshold confidence (0.599) must be compared before rounding so it does not pass.
    nextOnboardingAnalyzerResult = {
      heightCm: 165,
      weightKg: 54,
      photoScope: 'full_body',
      confidence: 0.599,
    };
    const edgeConfBody = await (await analyzePhoto()).json();
    assert.equal(edgeConfBody.bodyEstimate, null);
    assert.equal(edgeConfBody.estimate.confidence, 'low');
    assert.equal(edgeConfBody.estimate.confidenceScore, 0.599);

    // 4c. Missing photoScope must not bypass the visibility check and keeps member's gender/ageGroup.
    nextOnboardingAnalyzerResult = {
      gender: 'male',
      ageGroup: '50s',
      heightCm: 165,
      weightKg: 54,
      confidence: 0.9,
    };
    const missingScopeBody = await (await analyzePhoto({ hintGender: 'female', hintAgeGroup: '40s' })).json();
    assert.equal(missingScopeBody.bodyEstimate, null);
    assert.equal(missingScopeBody.estimate.photoScope, 'face_only');
    assert.equal(missingScopeBody.estimate.gender, 'female');
    assert.equal(missingScopeBody.estimate.ageGroup, '40s');

    // 5. Out-of-bounds height (>220) or weight (<30) -> null and keeps member's gender/ageGroup.
    nextOnboardingAnalyzerResult = {
      gender: 'male',
      ageGroup: '50s',
      heightCm: 260,
      weightKg: 54,
      photoScope: 'full_body',
      confidence: 0.9,
    };
    const highHeightBody = await (await analyzePhoto({ hintGender: 'female', hintAgeGroup: '40s' })).json();
    assert.equal(highHeightBody.bodyEstimate, null);
    assert.equal(highHeightBody.estimate.gender, 'female');
    assert.equal(highHeightBody.estimate.ageGroup, '40s');

    nextOnboardingAnalyzerResult = {
      heightCm: 170,
      weightKg: 18,
      photoScope: 'full_body',
      confidence: 0.9,
    };
    assert.equal((await (await analyzePhoto()).json()).bodyEstimate, null);

    // 5b. Analyzer errors containing raw Base64 image bytes are redacted before logging.
    const rawBase64 = TINY_PNG.split(',')[1] || '';
    assert.ok(rawBase64.length >= 32);
    nextOnboardingAnalyzerError = new Error(
      `Upstream rejected {"inlineData":{"data":"${rawBase64}"}}`
    );
    const warnLines: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnLines.push(args.map((a) => String(a)).join(' '));
    };
    let errBody: { analyzedByAi: boolean; bodyEstimate: unknown };
    try {
      const errRes = await analyzePhoto();
      assert.equal(errRes.status, 200);
      errBody = await errRes.json();
    } finally {
      console.warn = origWarn;
    }
    assert.equal(errBody.analyzedByAi, false);
    assert.equal(errBody.bodyEstimate, null);
    assert.match(warnLines.join('\n'), /\[redacted-base64\]/);
    assert.equal(warnLines.join('\n').includes(rawBase64), false);

    // 6. Member edits prefilled height/weight and saves via PATCH /api/auth/onboarding (up to 200 kg).
    const editRes = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        currentStep: 'closet_seed',
        gender: 'female',
        ageGroup: '20s',
        heightCm: 169,
        weightKg: 59,
        stepsPatch: { photo_capture: 'photo', identity_body: true },
      }),
    });
    assert.equal(editRes.status, 200);
    const editBody = await editRes.json();
    assert.equal(editBody.user.heightCm, 169);
    assert.equal(editBody.user.weightKg, 59);
  });

  it('re-checks AI consent from the database right before calling Gemini and skips + refunds quota if withdrawn mid-request', async () => {
    const raceUser = await registerUser('consent-race-withdraw@example.com');
    assert.equal((await postConsent(raceUser.token, { granted: true })).status, 200);

    let withdrawnDuringQuota = false;
    let raceAnalyzerCalls = 0;
    const baseDb = dbMod.default;
    const racingDb = {
      dialect: baseDb.dialect,
      exec: (sql: string) => baseDb.exec(sql),
      prepare: (sql: string) => baseDb.prepare(sql),
      transaction: async <T>(work: (txDb: typeof baseDb) => Promise<T>): Promise<T> => {
        const result = (await baseDb.transaction(work)) as T;
        if (!withdrawnDuringQuota) {
          withdrawnDuringQuota = true;
          await baseDb
            .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
            .run(raceUser.id);
        }
        return result;
      },
    };

    const raceApp = express();
    raceApp.use(express.json({ limit: '5mb' }));
    const raceRouter = express.Router();
    mountOnboardingRoutes(raceRouter, {
      db: racingDb,
      saveServerProfileConfig: async () => {},
      formatUserPayload: async (u: unknown) => u,
      requireStrictUserAuth: (
        req: Request & { user?: { id: number; role: string } },
        _res: Response,
        next: NextFunction
      ) => {
        req.user = { id: raceUser.id, role: 'member' };
        next();
      },
      requirePermission: () => (_req: Request, _res: Response, next: NextFunction) => next(),
      resolveAuthorizedClosets: () => ({ ok: true, primaryCloset: `closet_${raceUser.id}` }),
      resolveManifestSlotAndGlb: () => ({ slotKey: 'top', baseGlb: 'top.glb', physicsPreset: 'cotton' }),
      parseGarmentRow: (r: unknown) => r,
      onboardingPhotoAnalyzer: async () => {
        raceAnalyzerCalls += 1;
        return {
          gender: 'male',
          ageGroup: '20s',
          heightCm: 175,
          weightKg: 70,
          photoScope: 'full_body',
          confidence: 0.9,
        };
      },
    });
    raceApp.use('/api', raceRouter);

    const raceServer = raceApp.listen(0, '127.0.0.1');
    if (!raceServer.listening) {
      await new Promise<void>((resolve) => raceServer.once('listening', () => resolve()));
    }
    const raceBaseUrl = `http://127.0.0.1:${(raceServer.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${raceBaseUrl}/api/auth/onboarding/analyze-photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl: TINY_PNG,
          consent: true,
          aiConsent: true,
          hintGender: 'female',
          hintAgeGroup: '40s',
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(withdrawnDuringQuota, true);
      assert.equal(raceAnalyzerCalls, 0, 'withdrawn DB consent before Gemini call must block analyzer');
      assert.equal(body.analyzedByAi, false);
      assert.equal(body.aiSkippedReason, 'AI_CONSENT_REQUIRED');
      assert.equal(body.bodyEstimate, null);
      assert.equal(body.estimate.heightCm, null);
      assert.equal(body.estimate.weightKg, null);
      assert.equal(body.estimate.gender, 'female');
      assert.equal(body.estimate.ageGroup, '40s');

      const netUsageRow = (await baseDb
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS net_units
           FROM ai_usage_logs
           WHERE user_id = ? AND feature = 'onboarding_vision'`
        )
        .get(String(raceUser.id))) as { net_units: number };
      assert.equal(Number(netUsageRow.net_units), 0, 'quota consumed before withdrawal must be refunded');
    } finally {
      await new Promise<void>((resolve) => raceServer.close(() => resolve()));
    }
  });
});
