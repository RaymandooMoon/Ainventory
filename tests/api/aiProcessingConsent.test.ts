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

  it('fails a queued VTON job without calling the provider and refunds quota when consent is withdrawn after 202', async () => {
    const user = await registerUser('consent-job-withdraw-after-202@example.com');
    assert.equal((await postConsent(user.token, { granted: true })).status, 200);

    let releaseExecutor: () => void = () => {};
    const executorGate = new Promise<void>((resolve) => {
      releaseExecutor = resolve;
    });
    let providerCalls = 0;

    const baseDb = dbMod.default;
    const gatedDb = {
      dialect: baseDb.dialect,
      exec: (sql: string) => baseDb.exec(sql),
      get: (sql: string, ...args: unknown[]) => baseDb.get(sql, ...args),
      all: (sql: string, ...args: unknown[]) => baseDb.all(sql, ...args),
      run: (sql: string, ...args: unknown[]) => baseDb.run(sql, ...args),
      transaction: <T>(work: (txDb: typeof baseDb) => Promise<T>) => baseDb.transaction(work),
      prepare: (sql: string) => {
        const stmt = baseDb.prepare(sql);
        if (sql.includes('UPDATE vton_jobs')) {
          return {
            get: (...args: unknown[]) => stmt.get(...args),
            all: (...args: unknown[]) => stmt.all(...args),
            run: async (...args: unknown[]) => {
              // 202 응답 뒤 실행기가 돌기 전에 동의를 철회할 수 있게 running 전환을 잠시 멈춘다.
              if (args[0] === 'running') {
                await executorGate;
              }
              return stmt.run(...args);
            },
          };
        }
        return stmt;
      },
    };

    const jobApp = express();
    jobApp.use(express.json({ limit: '5mb' }));
    jobApp.use(
      '/api/vton',
      createVtonRouter({
        db: gatedDb,
        synthesizeVtonLookImpl: async () => {
          providerCalls += 1;
          return { ok: true, provider: 'mock-job-vton', imageUrl: TINY_PNG };
        },
      })
    );

    const jobServer = jobApp.listen(0, '127.0.0.1');
    if (!jobServer.listening) {
      await new Promise<void>((resolve) => jobServer.once('listening', () => resolve()));
    }
    const jobBaseUrl = `http://127.0.0.1:${(jobServer.address() as AddressInfo).port}`;
    try {
      const enqueueRes = await fetch(`${jobBaseUrl}/api/vton/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          portraitDataUrl: TINY_PNG,
          profile: { heightCm: 165, weightKg: 52 },
          slots: { top: { id: 1, name: 'Tee', category: 'top', image_url: TINY_PNG } },
        }),
      });
      assert.equal(enqueueRes.status, 202);
      const enqueueBody = (await enqueueRes.json()) as { ok: boolean; job: { id: string } };
      assert.equal(enqueueBody.ok, true);
      const jobId = enqueueBody.job.id;
      assert.ok(jobId);

      // 202 응답 뒤 실행기가 시작하기 전에 회원이 동의를 철회한다.
      assert.equal((await postConsent(user.token, { granted: false })).status, 200);
      releaseExecutor();

      let finalJob: {
        status: string;
        errorMessage: string | null;
        quotaRefunded: boolean;
      } | null = null;
      for (let i = 0; i < 50; i += 1) {
        const pollRes = await fetch(`${jobBaseUrl}/api/vton/jobs/${jobId}`, {
          headers: { Authorization: `Bearer ${user.token}` },
        });
        assert.equal(pollRes.status, 200);
        const pollBody = (await pollRes.json()) as {
          job: { status: string; errorMessage: string | null; quotaRefunded: boolean };
        };
        if (pollBody.job.status === 'failed' || pollBody.job.status === 'completed') {
          finalJob = pollBody.job;
          break;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      }

      assert.ok(finalJob, 'job must reach a terminal state');
      assert.equal(providerCalls, 0, 'provider stub must not be called after consent withdrawal');
      assert.equal(finalJob.status, 'failed');
      assert.equal(finalJob.errorMessage, 'AI_CONSENT_REQUIRED');
      assert.equal(finalJob.quotaRefunded, true);

      const quotaRes = await fetch(`${baseUrl}/api/auth/quota`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      const quota = (await quotaRes.json()) as { vton: { used: number } };
      assert.equal(quota.vton.used, 0, 'quota consumed for the cancelled job must be refunded');
    } finally {
      releaseExecutor();
      await new Promise<void>((resolve) => jobServer.close(() => resolve()));
    }
  });

  it('stops the second QC retry attempt and returns 428 when consent is withdrawn between attempts', async () => {
    const user = await registerUser('consent-qc-retry-withdraw@example.com');
    assert.equal((await postConsent(user.token, { granted: true })).status, 200);

    let attemptCalls = 0;
    const retryApp = express();
    retryApp.use(express.json({ limit: '5mb' }));
    retryApp.use(
      '/api/vton',
      createVtonRouter({
        db: dbMod.default,
        maxQcAttempts: 3,
        synthesizeVtonLookImpl: async () => {
          attemptCalls += 1;
          if (attemptCalls === 1) {
            // 첫 번째 시도 후 다음 재시도 전에 회원이 AI 처리 동의를 철회한다.
            assert.equal((await postConsent(user.token, { granted: false })).status, 200);
          }
          // QC 검증이 실패해 재시도로 넘어가도록 잘못된 이미지 데이터 URL을 반환한다.
          return {
            ok: true,
            cached: false,
            provider: 'gemini-vton',
            geminiUsed: true,
            layout: 'single',
            viewAngleDeg: 0,
            compositeImageUrl: 'data:image/png;base64,invalid',
          };
        },
      })
    );

    const retryServer = retryApp.listen(0, '127.0.0.1');
    if (!retryServer.listening) {
      await new Promise<void>((resolve) => retryServer.once('listening', () => resolve()));
    }
    const retryBaseUrl = `http://127.0.0.1:${(retryServer.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${retryBaseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          turnaroundSheet: true,
          portraitDataUrl: TINY_PNG,
          profile: { heightCm: 165, weightKg: 52 },
          slots: { top: { id: 1, name: 'Tee', category: 'top', image_url: TINY_PNG } },
        }),
      });
      assert.equal(res.status, 428);
      assert.match(String(res.headers.get('cache-control') || ''), /no-store/);
      const body = (await res.json()) as { code?: string };
      assert.equal(body.code, 'AI_CONSENT_REQUIRED');
      assert.equal(attemptCalls, 1, 'second attempt must stop when consent was withdrawn');

      const quotaRes = await fetch(`${baseUrl}/api/auth/quota`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      const quota = (await quotaRes.json()) as { vton: { used: number } };
      assert.equal(quota.vton.used, 0, 'synchronous refusal must refund the consumed quota');
    } finally {
      await new Promise<void>((resolve) => retryServer.close(() => resolve()));
    }
  });

  it('re-checks live consent before calling preview providers and calls no provider after withdrawal', async () => {
    const user = await registerUser('consent-preview-withdraw@example.com');
    assert.equal((await postConsent(user.token, { granted: true })).status, 200);

    let withdrawOnNextSessionLookup = true;
    let withdrawDuringMeanflow = false;
    let meanflowCalls = 0;
    let geminiPreviewCalls = 0;
    const baseDb = dbMod.default;
    const previewDb = {
      dialect: baseDb.dialect,
      exec: (sql: string) => baseDb.exec(sql),
      get: (sql: string, ...args: unknown[]) => baseDb.get(sql, ...args),
      all: (sql: string, ...args: unknown[]) => baseDb.all(sql, ...args),
      run: (sql: string, ...args: unknown[]) => baseDb.run(sql, ...args),
      transaction: <T>(work: (txDb: typeof baseDb) => Promise<T>) => baseDb.transaction(work),
      prepare: (sql: string) => {
        const stmt = baseDb.prepare(sql);
        if (sql.includes('FROM sessions s')) {
          return {
            get: async (...args: unknown[]) => {
              const row = await stmt.get(...args);
              // 세션 조회 직후, 프리뷰 제공자 호출 전에 동의를 철회하는 경쟁 상황을 만든다.
              if (withdrawOnNextSessionLookup && row) {
                withdrawOnNextSessionLookup = false;
                await baseDb
                  .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
                  .run(user.id);
              }
              return row;
            },
            all: (...args: unknown[]) => stmt.all(...args),
            run: (...args: unknown[]) => stmt.run(...args),
          };
        }
        return stmt;
      },
    };

    const previewApp = express();
    previewApp.use(
      '/api/vton',
      createVtonRouter({
        db: previewDb,
        meanflowPreviewConfig: {
          enabled: true,
          configured: true,
          url: 'https://preview.example.test/v1/tryon',
          apiKey: '',
          timeoutMs: 1500,
          nfe: 4,
          canaryPct: 100,
        },
        meanflowFetchImpl: async () => {
          meanflowCalls += 1;
          if (withdrawDuringMeanflow) {
            withdrawDuringMeanflow = false;
            await baseDb
              .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
              .run(user.id);
            return new Response(JSON.stringify({ error: 'temporary_failure' }), { status: 503 });
          }
          return new Response(JSON.stringify({ imageUrl: TINY_PNG }), { status: 200 });
        },
        geminiFastPreviewImpl: async () => {
          geminiPreviewCalls += 1;
          return { ok: true, imageUrl: TINY_PNG };
        },
      })
    );

    const previewServer = previewApp.listen(0, '127.0.0.1');
    if (!previewServer.listening) {
      await new Promise<void>((resolve) => previewServer.once('listening', () => resolve()));
    }
    const previewBaseUrl = `http://127.0.0.1:${(previewServer.address() as AddressInfo).port}`;
    try {
      // 1) 세션 확인 뒤 제공자 호출 직전에 동의가 철회되면 어떤 프리뷰 제공자도 호출하지 않는다.
      const resMidWithdraw = await fetch(`${previewBaseUrl}/api/vton/preview`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          profile: { heightCm: 165, weightKg: 52 },
          slots: { top: { id: 1, name: 'Tee', category: 'top' } },
        }),
      });
      assert.equal(resMidWithdraw.status, 428);
      assert.match(String(resMidWithdraw.headers.get('cache-control') || ''), /no-store/);
      assert.equal((await resMidWithdraw.json()).code, 'AI_CONSENT_REQUIRED');
      assert.equal(meanflowCalls, 0, 'MeanFlow must not be called after withdrawal');
      assert.equal(geminiPreviewCalls, 0, 'Gemini preview must not be called after withdrawal');

      // 2) MeanFlow 실패 후 Gemini 폴백 직전에 동의가 철회되면 Gemini 폴백을 호출하지 않는다.
      assert.equal((await postConsent(user.token, { granted: true })).status, 200);
      withdrawDuringMeanflow = true;
      const resFallbackWithdraw = await fetch(`${previewBaseUrl}/api/vton/preview`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          profile: { heightCm: 165, weightKg: 52 },
          slots: { top: { id: 1, name: 'Tee', category: 'top' } },
        }),
      });
      assert.equal(resFallbackWithdraw.status, 428);
      assert.equal((await resFallbackWithdraw.json()).code, 'AI_CONSENT_REQUIRED');
      assert.equal(meanflowCalls, 1);
      assert.equal(geminiPreviewCalls, 0, 'Gemini fallback must not run after withdrawal');
    } finally {
      await new Promise<void>((resolve) => previewServer.close(() => resolve()));
    }
  });

  it('refunds synchronous VTON quota once and only once when consent is withdrawn mid-request', async () => {
    const user = await registerUser('consent-sync-refund-once@example.com');
    assert.equal((await postConsent(user.token, { granted: true })).status, 200);

    // 그림을 만들어 이미 쓴 1회가 남아 있는 상태에서 시작한다.
    const { checkAndConsumeAiQuota } = await import('../../server/aiQuotaService.js');
    const prior = await checkAndConsumeAiQuota(dbMod.default, {
      userId: String(user.id),
      feature: 'vton_synthesize',
    });
    assert.equal(prior.allowed, true);

    let syncAttempts = 0;
    const syncApp = express();
    syncApp.use(express.json({ limit: '5mb' }));
    syncApp.use(
      '/api/vton',
      createVtonRouter({
        db: dbMod.default,
        maxQcAttempts: 3,
        synthesizeVtonLookImpl: async () => {
          syncAttempts += 1;
          if (syncAttempts === 1) {
            // 1차 시도 후 재시도 직전에 동의를 철회한다.
            assert.equal((await postConsent(user.token, { granted: false })).status, 200);
          }
          return {
            ok: true,
            cached: false,
            provider: 'gemini-vton',
            geminiUsed: true,
            layout: 'single',
            viewAngleDeg: 0,
            compositeImageUrl: 'data:image/png;base64,invalid',
          };
        },
      })
    );

    const syncServer = syncApp.listen(0, '127.0.0.1');
    if (!syncServer.listening) {
      await new Promise<void>((resolve) => syncServer.once('listening', () => resolve()));
    }
    const syncBaseUrl = `http://127.0.0.1:${(syncServer.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${syncBaseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          turnaroundSheet: true,
          portraitDataUrl: TINY_PNG,
          profile: { heightCm: 165, weightKg: 52 },
          slots: { top: { id: 1, name: 'Tee', category: 'top', image_url: TINY_PNG } },
        }),
      });
      assert.equal(res.status, 428);
      assert.match(String(res.headers.get('cache-control') || ''), /no-store/);
      assert.equal((await res.json()).code, 'AI_CONSENT_REQUIRED');
      assert.equal(syncAttempts, 1);

      // 기존 성공 1회는 유지되고, 철회로 중단된 이번 1회만 정확히 1번 환불되어야 한다.
      const quotaRes = await fetch(`${baseUrl}/api/auth/quota`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      const quota = (await quotaRes.json()) as { vton: { used: number; refunded: number } };
      assert.equal(quota.vton.used, 1, 'prior successful turn stays used; refused turn is returned');
      assert.equal(quota.vton.refunded, 1, 'refused turn must be refunded once and only once');

      const usageSummary = (await dbMod.default
        .prepare(
          `SELECT
             SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS ok_rows,
             SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) AS refund_rows,
             COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS net_units
           FROM ai_usage_logs
           WHERE user_id = ? AND feature = 'vton_synthesize'`
        )
        .get(String(user.id))) as { ok_rows: number; refund_rows: number; net_units: number };
      assert.equal(Number(usageSummary.ok_rows), 2);
      assert.equal(Number(usageSummary.refund_rows), 1);
      assert.equal(Number(usageSummary.net_units), 1);
    } finally {
      await new Promise<void>((resolve) => syncServer.close(() => resolve()));
    }
  });

  it('skips synthesis and refunds quota once when the member disconnects during quota charge', async () => {
    const user = await registerUser('disconnect-during-charge@example.com');
    assert.equal((await postConsent(user.token, { granted: true })).status, 200);

    const baseDb = dbMod.default;
    const clientAbort = new AbortController();
    let providerCalls = 0;
    let pausedOnce = false;
    let closeSeen = false;
    let destroyedAtClose = false;
    let releaseAfterClose: () => void = () => {};
    const waitForClose = new Promise<void>((resolve) => {
      releaseAfterClose = resolve;
    });

    const chargeDisconnectDb = {
      dialect: baseDb.dialect,
      exec: (sql: string) => baseDb.exec(sql),
      get: (sql: string, ...args: unknown[]) => baseDb.get(sql, ...args),
      all: (sql: string, ...args: unknown[]) => baseDb.all(sql, ...args),
      run: (sql: string, ...args: unknown[]) => baseDb.run(sql, ...args),
      prepare: (sql: string) => baseDb.prepare(sql),
      transaction: async <T>(work: (txDb: typeof baseDb) => Promise<T>): Promise<T> => {
        const result = (await baseDb.transaction(work)) as T;
        if (
          !pausedOnce &&
          result &&
          typeof result === 'object' &&
          'allowed' in result &&
          (result as { allowed?: unknown }).allowed === true
        ) {
          // 할당량 차감이 끝난 직후, QC 미들웨어가 close 리스너를 달기 전에 연결을 끊는다.
          pausedOnce = true;
          clientAbort.abort();
          const timer = setTimeout(() => releaseAfterClose(), 2000);
          await waitForClose;
          clearTimeout(timer);
        }
        return result;
      },
    };

    const disconnectApp = express();
    disconnectApp.use((_req, res, next) => {
      res.once('close', () => {
        closeSeen = true;
        destroyedAtClose = Boolean(res.destroyed);
        releaseAfterClose();
      });
      next();
    });
    disconnectApp.use(
      '/api/vton',
      createVtonRouter({
        db: chargeDisconnectDb,
        maxQcAttempts: 1,
        synthesizeVtonLookImpl: async () => {
          providerCalls += 1;
          return { ok: true, provider: 'gemini-vton', geminiUsed: true, compositeImageUrl: TINY_PNG };
        },
      })
    );

    const disconnectServer = disconnectApp.listen(0, '127.0.0.1');
    if (!disconnectServer.listening) {
      await new Promise<void>((resolve) => disconnectServer.once('listening', () => resolve()));
    }
    const disconnectBaseUrl = `http://127.0.0.1:${(disconnectServer.address() as AddressInfo).port}`;
    try {
      await fetch(`${disconnectBaseUrl}/api/vton/synthesize`, {
        method: 'POST',
        signal: clientAbort.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          turnaroundSheet: true,
          turnaroundLayout: 'turnaround_4x2',
          portraitDataUrl: TINY_PNG,
          profile: { heightCm: 165, weightKg: 52 },
          slots: { top: { id: 1, name: 'Tee', category: 'top', image_url: TINY_PNG } },
        }),
      }).catch(() => null);

      let usageSummary = { ok_rows: 0, refund_rows: 0, net_units: 0 };
      for (let i = 0; i < 40; i += 1) {
        const row = (await baseDb
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END), 0) AS ok_rows,
               COALESCE(SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END), 0) AS refund_rows,
               COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS net_units
             FROM ai_usage_logs
             WHERE user_id = ? AND feature = 'vton_synthesize'`
          )
          .get(String(user.id))) as { ok_rows: number; refund_rows: number; net_units: number };
        usageSummary = {
          ok_rows: Number(row.ok_rows),
          refund_rows: Number(row.refund_rows),
          net_units: Number(row.net_units),
        };
        if (usageSummary.refund_rows >= 1) break;
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 40));

      assert.equal(pausedOnce, true);
      assert.equal(closeSeen, true);
      assert.equal(destroyedAtClose, true);
      assert.equal(providerCalls, 0, 'provider must not be called when client disconnected during charge');
      assert.equal(usageSummary.ok_rows, 1);
      assert.equal(usageSummary.refund_rows, 1);
      assert.equal(usageSummary.net_units, 0);
    } finally {
      releaseAfterClose();
      await new Promise<void>((resolve) => disconnectServer.close(() => resolve()));
    }
  });

  it('checks disconnect before sending the final answer and never refunds twice', async () => {
    const { encodeRgbaToPngDataUrl } = await import('../../server/vtonQcMiddleware.js');
    const valid64Png = encodeRgbaToPngDataUrl(64, 64, new Uint8ClampedArray(64 * 64 * 4));
    const baseDb = dbMod.default;

    const runCase = async (email: string, resultFactory: () => Record<string, unknown>) => {
      const user = await registerUser(email);
      assert.equal((await postConsent(user.token, { granted: true })).status, 200);
      let sendAttempts = 0;

      const finalApp = express();
      finalApp.use((_req, res, next) => {
        const origJson = res.json.bind(res);
        res.json = ((body: unknown) => {
          sendAttempts += 1;
          return origJson(body);
        }) as typeof res.json;

        let storedResult: unknown = undefined;
        let destroyedOnce = false;
        Object.defineProperty(res.locals, 'vtonResult', {
          configurable: true,
          enumerable: true,
          get() {
            return storedResult;
          },
          set(val: unknown) {
            storedResult = val;
            if (!destroyedOnce) {
              destroyedOnce = true;
              // 최종 핸들러가 응답을 보내기 직전에 연결이 끊어진 상황을 재현한다.
              res.destroy();
            }
          },
        });
        next();
      });
      finalApp.use(
        '/api/vton',
        createVtonRouter({
          db: baseDb,
          maxQcAttempts: 1,
          synthesizeVtonLookImpl: async () => resultFactory(),
        })
      );

      const finalServer = finalApp.listen(0, '127.0.0.1');
      if (!finalServer.listening) {
        await new Promise<void>((resolve) => finalServer.once('listening', () => resolve()));
      }
      const finalBaseUrl = `http://127.0.0.1:${(finalServer.address() as AddressInfo).port}`;
      try {
        await fetch(`${finalBaseUrl}/api/vton/synthesize`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({
            turnaroundSheet: true,
            turnaroundLayout: 'turnaround_4x2',
            portraitDataUrl: TINY_PNG,
            profile: { heightCm: 165, weightKg: 52 },
            slots: { top: { id: 1, name: 'Tee', category: 'top', image_url: TINY_PNG } },
          }),
        }).catch(() => null);

        let usageSummary = { ok_rows: 0, refund_rows: 0, net_units: 0 };
        for (let i = 0; i < 40; i += 1) {
          const row = (await baseDb
            .prepare(
              `SELECT
                 COALESCE(SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END), 0) AS ok_rows,
                 COALESCE(SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END), 0) AS refund_rows,
                 COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS net_units
               FROM ai_usage_logs
               WHERE user_id = ? AND feature = 'vton_synthesize'`
            )
            .get(String(user.id))) as { ok_rows: number; refund_rows: number; net_units: number };
          usageSummary = {
            ok_rows: Number(row.ok_rows),
            refund_rows: Number(row.refund_rows),
            net_units: Number(row.net_units),
          };
          if (usageSummary.refund_rows >= 1) break;
          await new Promise<void>((resolve) => setTimeout(resolve, 25));
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 40));

        assert.equal(sendAttempts, 0, `${email}: must not send response to disconnected client`);
        assert.equal(usageSummary.ok_rows, 1, `${email}: exactly one charge`);
        assert.equal(usageSummary.refund_rows, 1, `${email}: refunded once and never twice`);
        assert.equal(usageSummary.net_units, 0, `${email}: net quota usage returns to zero`);
      } finally {
        await new Promise<void>((resolve) => finalServer.close(() => resolve()));
      }
    };

    await runCase('disconnect-before-send-ok@example.com', () => ({
      ok: true,
      cached: false,
      provider: 'gemini-vton',
      geminiUsed: true,
      layout: 'turnaround_4x2',
      viewAngleDeg: 0,
      compositeImageUrl: valid64Png,
    }));

    await runCase('disconnect-before-send-fallback@example.com', () => ({
      ok: true,
      cached: false,
      provider: 'flatlay-fallback',
      geminiUsed: false,
      layout: 'turnaround_4x2',
      viewAngleDeg: 0,
      compositeImageUrl: null,
      fallbackReason: 'gemini_timeout',
    }));
  });
});
