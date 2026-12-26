import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  type CoreApiContext,
  type TestUser,
  startCoreApiServer,
} from '../helpers/coreApi.ts';

const savedDailyLimit = process.env.CBT_DAILY_VTON_LIMIT;
delete process.env.CBT_DAILY_VTON_LIMIT;

let validSheetUrl = '';
let synthCalls = 0;
let synthImpl: (params: Record<string, any>) => Promise<Record<string, any>> = async () => ({
  ok: true,
  provider: 'gemini-vton',
  geminiUsed: true,
  model: 'gemini-nano-banana-3',
  layout: 'turnaround_4x2',
  viewAngleDeg: 0,
  compositeImageUrl: validSheetUrl,
});

describe('core fitting API order and error boundaries', () => {
  let ctx: CoreApiContext;
  let alice: TestUser;
  let bob: TestUser;
  let noConsent: TestUser;
  let siteDemoToken = '';
  let createConsentError: () => Error;

  before(async () => {
    ctx = await startCoreApiServer({
      vtonRouterOptions: {
        enforceSampleAuthGate: true,
        synthesizeVtonLookImpl: async (params: Record<string, any>) => {
          synthCalls += 1;
          return synthImpl(params);
        },
      },
    });
    const [consentMod, qcMod] = await Promise.all([
      import('../../server/aiProcessingConsent.js'),
      import('../../server/vtonQcMiddleware.js'),
    ]);
    createConsentError = () => consentMod.createAiConsentRequiredError();
    validSheetUrl = qcMod.encodeRgbaToPngDataUrl(64, 64, new Uint8ClampedArray(64 * 64 * 4));
    alice = await ctx.registerUser('fit-alice@example.com', 'FitAlice');
    bob = await ctx.registerUser('fit-bob@example.com', 'FitBob');
    noConsent = await ctx.registerUser('fit-noconsent@example.com', 'NoConsent');
    await ctx.grantAiConsent(alice.token);
    await ctx.grantAiConsent(bob.token);
    siteDemoToken = await ctx.loginSiteDemo();
  });

  after(async () => {
    if (savedDailyLimit === undefined) delete process.env.CBT_DAILY_VTON_LIMIT;
    else process.env.CBT_DAILY_VTON_LIMIT = savedDailyLimit;
    await ctx.close();
  });

  it('20. checks 401, 403, and 428 before reading malformed JSON bodies on /synthesize, /jobs, and /preview', async () => {
    synthCalls = 0;
    const cases: Array<{
      name: string;
      token?: string;
      headers?: Record<string, string>;
      status: number;
      code?: string;
    }> = [
      { name: 'anonymous', status: 401 },
      { name: 'sample guest', headers: { 'X-Demo-Mode': 'sample' }, status: 401, code: 'AUTH_REQUIRED_FOR_VTON' },
      { name: 'site_demo role', token: siteDemoToken, status: 403, code: 'PERMISSION_DENIED' },
      { name: 'missing consent', token: noConsent.token, status: 428, code: 'AI_CONSENT_REQUIRED' },
      { name: 'consented member reaches parser', token: alice.token, status: 400 },
    ];
    for (const route of ['/api/vton/synthesize', '/api/vton/jobs', '/api/vton/preview']) {
      for (const tc of cases) {
        const res = await ctx.rawRequest('POST', route, {
          token: tc.token,
          headers: tc.headers,
          rawBody: '{not valid json',
        });
        assert.equal(res.status, tc.status, `${route} ${tc.name}`);
        // The queued route answers a guest with a plain 401 and no code.
        if (tc.code && !(route.endsWith('/jobs') && tc.name === 'sample guest')) assert.equal(res.body.code, tc.code, `${route} ${tc.name}`);
      }
    }
    assert.equal(synthCalls, 0);
    const quota = await ctx.request('GET', '/api/auth/quota', { token: noConsent.token });
    assert.equal(quota.body.vton.used, 0);
  });

  it('20. checks 400 body/param errors and 403 closet scope before quota and provider on /synthesize and /jobs', async () => {
    synthCalls = 0;
    const cases: Array<{
      name: string;
      query?: string;
      body: unknown;
      status: number;
    }> = [
      { name: 'array body', body: [], status: 400 },
      { name: 'unsupported mode', body: { mode: 'hologram' }, status: 400 },
      { name: 'non-string mode', body: { mode: 123 }, status: 400 },
      { name: 'non-numeric viewAngleDeg', body: { viewAngleDeg: 'abc' }, status: 400 },
      { name: 'boolean viewAngleDeg', body: { viewAngleDeg: true }, status: 400 },
      { name: 'object viewAngleDeg', body: { viewAngleDeg: {} }, status: 400 },
      { name: 'other member closet', body: { closet: bob.defaultCloset }, status: 403 },
      { name: 'all closet denied for member', body: { closet: 'all' }, status: 403 },
      { name: 'other member closetOwner', body: { closetOwner: bob.defaultCloset }, status: 403 },
      { name: 'other member closet_owner', body: { closet_owner: bob.defaultCloset }, status: 403 },
      { name: 'other member query closet', query: `?closet=${encodeURIComponent(bob.defaultCloset)}`, body: {}, status: 403 },
    ];

    for (const route of ['/api/vton/synthesize', '/api/vton/jobs']) {
      for (const tc of cases) {
        const res = await ctx.request('POST', `${route}${tc.query ?? ''}`, {
          token: alice.token,
          body: tc.body,
        });
        assert.equal(res.status, tc.status, `fresh ${route} ${tc.name}`);
      }
    }
    assert.equal(synthCalls, 0);
    assert.equal((await ctx.request('GET', '/api/auth/quota', { token: alice.token })).body.vton.used, 0);

    for (let i = 0; i < 3; i += 1) {
      const okRes = await ctx.request('POST', '/api/vton/synthesize', {
        token: alice.token,
        body: { closet: '', slots: { top: { id: 1, name: 'Tee', category: 'top' } } },
      });
      assert.equal(okRes.status, 200);
    }
    const capped = await ctx.request('POST', '/api/vton/synthesize', { token: alice.token, body: {} });
    assert.equal(capped.status, 429);
    assert.equal(capped.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');

    const callsAtCap = synthCalls;
    for (const route of ['/api/vton/synthesize', '/api/vton/jobs']) {
      for (const tc of cases) {
        const res = await ctx.request('POST', `${route}${tc.query ?? ''}`, {
          token: alice.token,
          body: tc.body,
        });
        assert.equal(res.status, tc.status, `exhausted ${route} ${tc.name}`);
      }
    }
    assert.equal(synthCalls, callsAtCap);
  });

  it('18. returns flatlay-fallback in one attempt on no-image failure and returns 428 with refund on consent withdrawal', async () => {
    synthCalls = 0;
    synthImpl = async () => ({
      ok: true,
      provider: 'flatlay-fallback',
      geminiUsed: false,
      compositeImageUrl: null,
      fallbackReason: 'gemini_empty_image_part',
    });
    const fb = await ctx.request('POST', '/api/vton/synthesize', {
      token: bob.token,
      body: { slots: { top: { id: 1, name: 'Tee', category: 'top' } } },
    });
    assert.equal(fb.status, 200);
    assert.equal(fb.body.provider, 'flatlay-fallback');
    assert.equal(fb.body.geminiUsed, false);
    assert.equal(fb.body.fallbackReason, 'gemini_empty_image_part');
    assert.equal(fb.body.qcStatus, 'skipped_fallback');
    assert.equal(fb.body.qcAttempts, 1);
    assert.equal(synthCalls, 1);

    const quotaBeforeConsentErr = (await ctx.request('GET', '/api/auth/quota', { token: bob.token })).body.vton.used;
    synthImpl = async () => {
      throw createConsentError();
    };
    const consentErr = await ctx.request('POST', '/api/vton/synthesize', {
      token: bob.token,
      body: { slots: { top: { id: 1, name: 'Tee', category: 'top' } } },
    });
    assert.equal(consentErr.status, 428);
    assert.equal(consentErr.body.code, 'AI_CONSENT_REQUIRED');
    const quotaAfterConsentErr = (await ctx.request('GET', '/api/auth/quota', { token: bob.token })).body.vton.used;
    assert.equal(quotaAfterConsentErr, quotaBeforeConsentErr);
  });

  it('limits fitting to sample after revocation, even for a shared closet owner', async () => {
    const member = noConsent;
    await ctx.grantAiConsent(member.token);
    const shared = await ctx.request('POST', '/api/closets', {
      token: member.token, body: { name: 'Shared fitting' },
    });
    assert.equal(shared.status, 201);
    const auth = { token: member.token };
    const closets = [member.defaultCloset, shared.body.closet.closetKey];
    const status = (closet: string) => ctx.request('GET', '/api/vton/status?closet=' + closet, auth);
    for (const closet of closets) assert.equal((await status(closet)).status, 200);
    await ctx.db.prepare(`INSERT INTO user_permission_overrides (user_id, permission_code, effect)
      VALUES (?, 'closet:read_own', 'deny')`).run(member.id);
    const original = synthImpl;
    try {
      for (const closet of closets) assert.equal((await status(closet)).status, 403);
      assert.equal((await status('sample')).status, 200);
      for (const closet of closets) {
        const res = await ctx.request('POST', '/api/vton/synthesize', { ...auth, body: { closet } });
        assert.equal(res.status, 403);
      }
      let readable: string[] | undefined;
      synthImpl = async params => {
        readable = params.authorizedClosets;
        return { ok: true, provider: 'flatlay-fallback', geminiUsed: false, compositeImageUrl: null };
      };
      const unscoped = await ctx.request('POST', '/api/vton/synthesize', {
        ...auth, body: { slots: { top: { name: 'Shirt', category: 'top' } } },
      });
      assert.equal(unscoped.status, 200);
      assert.deepEqual(readable, ['sample']);
    } finally {
      synthImpl = original;
      await ctx.db.prepare("DELETE FROM user_permission_overrides WHERE user_id = ? AND permission_code = 'closet:read_own'").run(member.id);
    }
  });
});
