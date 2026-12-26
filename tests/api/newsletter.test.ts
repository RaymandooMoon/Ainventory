import { createWorkerHandler, resetWorkerRateLimitsForTests } from '../../worker/index.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-newsletter-test-'));
const isolatedDbPath = path.join(tmpDir, 'test-newsletter.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod, nlNotifyMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/newsletterNotifications.js'),
]);

describe('Official Site Newsletter API Double Opt-In & Security Lifecycle', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';

  before(async () => {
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

    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminBody = (await adminLoginRes.json()) as { token?: string };
    adminToken = String(adminBody.token || '');
    assert.ok(adminToken.length > 10);
  });

  after(async () => {
    delete process.env.ALLOW_DEV_OTP_PREVIEW;
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('checks sync credentials before edge delivery without subscribing the address', async (t) => {
    const secret = crypto.randomUUID();
    const mailConfig = { RESEND_API_KEY: crypto.randomUUID() };
    const previous = process.env.NEWSLETTER_SYNC_SECRET;
    process.env.NEWSLETTER_SYNC_SECRET = secret;
    t.after(() => {
      if (previous === undefined) delete process.env.NEWSLETTER_SYNC_SECRET;
      else process.env.NEWSLETTER_SYNC_SECRET = previous;
    });
    let sent = 0;
    const worker = createWorkerHandler(async (url, init) => {
      if (String(url).endsWith('/sync-verified')) return fetch(baseUrl + '/api/newsletter/sync-verified', init);
      sent++;
      return Response.json({ id: 'ok' });
    });
    const email = 'probe@example.com';
    const subscribe = (syncSecret: string) => worker.fetch(new Request('https://ainvtry.com/api/newsletter/subscribe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, consent: true }),
    }), { ...mailConfig, NEWSLETTER_SYNC_SECRET: syncSecret });
    assert.equal((await subscribe(secret + '-wrong')).status, 503);
    assert.equal(sent, 0);
    const signup = await subscribe(secret);
    assert.equal(signup.status, 202);
    assert.equal(sent, 1);
    assert.ok(!await dbMod.default.prepare('SELECT id FROM newsletter_subscribers WHERE email = ?').get(email));

    // An opt-out on another device revokes an earlier challenge, even in a fresh worker.
    await dbMod.default.prepare(
      "INSERT INTO newsletter_subscribers (email, status, unsubscribed_at) VALUES (?, 'unsubscribed', datetime('now'))"
    ).run(email);
    t.after(async () => {
      await dbMod.default.prepare('DELETE FROM newsletter_subscribers WHERE email = ?').run(email);
    });
    const resend = async (challengeToken: string) => {
      resetWorkerRateLimitsForTests();
      const response = await worker.fetch(new Request('https://ainvtry.com/api/newsletter/resend', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, challengeToken }),
      }), { ...mailConfig, NEWSLETTER_SYNC_SECRET: secret });
      assert.equal(response.status, 202);
      return response.json();
    };
    const revoked = await resend((await signup.json()).challengeToken);
    assert.equal(sent, 1);
    const fresh = await subscribe(secret);
    assert.equal(fresh.status, 202);
    const renewed = await resend((await fresh.json()).challengeToken);
    assert.equal(sent, 3);
    assert.deepEqual(Object.keys(revoked).sort(), Object.keys(renewed).sort());
    assert.equal(revoked.status, renewed.status);
  });

  it('requires 6-digit OTP or magic-link verification before activating subscription, enforces cooldown, and supports unsubscribe + verified resubscribe', async () => {
    // Step 1: Subscribe issues 202 pending_verification
    const subRes = await fetch(`${baseUrl}/api/newsletter/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: '  Reader@Ainvtry.com ',
        consent: true,
        lang: 'ko',
        source: 'site_modal',
      }),
    });
    assert.equal(subRes.status, 202);
    const subBody = (await subRes.json()) as {
      ok: boolean;
      status: string;
      email: string;
      expiresInSec: number;
      cooldownSec: number;
      devPreviewCode?: string;
      devVerifyToken?: string;
    };
    assert.equal(subBody.ok, true);
    assert.equal(subBody.status, 'pending_verification');
    assert.equal(subBody.email, 'reader@ainvtry.com');
    assert.equal(subBody.expiresInSec, 600);
    assert.equal(subBody.cooldownSec, 60);
    assert.match(String(subBody.devPreviewCode || ''), /^\d{6}$/);
    assert.ok((subBody.devVerifyToken || '').length >= 32);

    // An immediate resend is held back by the cooldown, and the answer does not say so.
    const cooldownRes = await fetch(`${baseUrl}/api/newsletter/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reader@ainvtry.com' }),
    });
    assert.equal(cooldownRes.status, 202);
    const cooldownBody = (await cooldownRes.json()) as { status: string; devPreviewCode?: string };
    assert.equal(cooldownBody.status, 'pending_verification');
    assert.equal(cooldownBody.devPreviewCode, undefined);

    // Wrong 6-digit code is rejected with remainingAttempts
    const wrongCode = subBody.devPreviewCode === '000000' ? '111111' : '000000';
    const wrongRes = await fetch(`${baseUrl}/api/newsletter/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reader@ainvtry.com', code: wrongCode }),
    });
    assert.equal(wrongRes.status, 400);
    const wrongBody = (await wrongRes.json()) as { code: string; remainingAttempts: number };
    assert.equal(wrongBody.code, 'INVALID_CODE');
    assert.equal(wrongBody.remainingAttempts, 4);

    // Admin list shows pendingCount = 1, activeCount = 0 before verification
    const pendingListRes = await fetch(`${baseUrl}/api/admin/newsletter/subscribers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(pendingListRes.status, 200);
    const pendingList = (await pendingListRes.json()) as {
      total: number;
      activeCount: number;
      pendingCount: number;
    };
    assert.equal(pendingList.total, 1);
    assert.equal(pendingList.activeCount, 0);
    assert.equal(pendingList.pendingCount, 1);

    // Step 2: Correct 6-digit code activates subscription
    const verifyRes = await fetch(`${baseUrl}/api/newsletter/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reader@ainvtry.com', code: subBody.devPreviewCode }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = (await verifyRes.json()) as {
      ok: boolean;
      status: string;
      verified: boolean;
      email: string;
    };
    assert.equal(verifyBody.ok, true);
    assert.equal(verifyBody.status, 'subscribed');
    assert.equal(verifyBody.verified, true);
    assert.equal(verifyBody.email, 'reader@ainvtry.com');

    // Duplicate subscribe after verification returns idempotent 200 already_subscribed
    const dupRes = await fetch(`${baseUrl}/api/newsletter/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'reader@ainvtry.com',
        consent: true,
        lang: 'en',
        source: 'site_about',
      }),
    });
    assert.equal(dupRes.status, 200);
    const dupBody = (await dupRes.json()) as { ok: boolean; status: string };
    assert.equal(dupBody.ok, true);
    assert.equal(dupBody.status, 'already_subscribed');

    // Email-only unsubscribe does not remove the subscriber without a signed link or matching session
    const unsignedUnsubRes = await fetch(`${baseUrl}/api/newsletter/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reader@ainvtry.com' }),
    });
    assert.equal(unsignedUnsubRes.status, 200);
    assert.equal(((await unsignedUnsubRes.json()) as { status: string }).status, 'link_required');

    // GET redirects to the confirmation flow without mutating subscription state
    const readerSig = nlNotifyMod.signNewsletterUnsubscribe(
      'reader@ainvtry.com',
      nlNotifyMod.resolveNewsletterUnsubSecret(process.env)
    );
    const getUnsubRes = await fetch(
      `${baseUrl}/api/newsletter/unsubscribe?email=${encodeURIComponent('reader@ainvtry.com')}&sig=${readerSig}`,
      { redirect: 'manual' }
    );
    assert.equal(getUnsubRes.status, 302);
    const redirectLocation = String(getUnsubRes.headers.get('location') || '');
    assert.ok(redirectLocation.includes('nl_unsubscribe=1'));
    assert.ok(redirectLocation.includes(`sig=${readerSig}`));
    assert.equal(
      (
        (await dbMod.default
          .prepare('SELECT status FROM newsletter_subscribers WHERE email = ?')
          .get('reader@ainvtry.com')) as { status: string }
      ).status,
      'subscribed'
    );

    // Unsubscribe cleanly using RFC 8058 One-Click POST with the signed query parameters
    const unsubRes = await fetch(
      `${baseUrl}/api/newsletter/unsubscribe?email=${encodeURIComponent('reader@ainvtry.com')}&sig=${readerSig}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      }
    );
    assert.equal(unsubRes.status, 200);
    assert.equal(((await unsubRes.json()) as { status: string }).status, 'unsubscribed');

    // Clear verification_sent_at in DB to test immediate resubscribe via one-click link token
    dbMod.default
      .prepare('UPDATE newsletter_subscribers SET verification_sent_at = NULL WHERE email = ?')
      .run('reader@ainvtry.com');

    const resubReq = await fetch(`${baseUrl}/api/newsletter/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'reader@ainvtry.com',
        consent: true,
        lang: 'ko',
        source: 'site_footer',
      }),
    });
    assert.equal(resubReq.status, 202);
    const resubChallenge = (await resubReq.json()) as { devVerifyToken?: string };
    assert.ok(resubChallenge.devVerifyToken);

    const tokenVerifyRes = await fetch(`${baseUrl}/api/newsletter/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'reader@ainvtry.com',
        token: resubChallenge.devVerifyToken,
      }),
    });
    assert.equal(tokenVerifyRes.status, 200);
    const tokenVerifyBody = (await tokenVerifyRes.json()) as {
      ok: boolean;
      status: string;
      verified: boolean;
      resubscribed?: boolean;
    };
    assert.equal(tokenVerifyBody.ok, true);
    assert.equal(tokenVerifyBody.status, 'subscribed');
    assert.equal(tokenVerifyBody.verified, true);
    assert.equal(tokenVerifyBody.resubscribed, true);
  });

  it('rejects invalid inputs, enforces fail-closed 503 when email delivery is unconfigured in production, and supports admin PATCH/DELETE', async () => {
    const invalidEmails = [
      '',
      'not-an-email',
      'bad@domain',
      'injected@example.com\r\nBcc:victim@example.com',
      "admin' OR '1'='1@example.com",
      `${'a'.repeat(250)}@example.com`,
    ];

    for (const badEmail of invalidEmails) {
      const res = await fetch(`${baseUrl}/api/newsletter/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: badEmail, consent: true }),
      });
      assert.equal(res.status, 400, `Expected 400 for invalid email: ${badEmail}`);
    }

    const noConsentRes = await fetch(`${baseUrl}/api/newsletter/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'noconsent@example.com', consent: false }),
    });
    assert.equal(noConsentRes.status, 400);

    // Honeypot filled -> silently acknowledged, NOT stored in DB
    const botRes = await fetch(`${baseUrl}/api/newsletter/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'bot@spam.example',
        consent: true,
        website: 'https://spam.example',
      }),
    });
    assert.equal(botRes.status, 200);

    // Fail-closed check: without ALLOW_DEV_OTP_PREVIEW and without RESEND_API_KEY -> 503
    const prevDevPreview = process.env.ALLOW_DEV_OTP_PREVIEW;
    delete process.env.ALLOW_DEV_OTP_PREVIEW;
    try {
      const failClosedRes = await fetch(`${baseUrl}/api/newsletter/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'strictprod@ainvtry.com', consent: true }),
      });
      assert.equal(failClosedRes.status, 503);
      const failClosedBody = (await failClosedRes.json()) as { code: string };
      assert.equal(failClosedBody.code, 'EMAIL_DELIVERY_NOT_CONFIGURED');
    } finally {
      process.env.ALLOW_DEV_OTP_PREVIEW = prevDevPreview;
    }

    // Admin list verifies unauthenticated callers blocked & strictprod/bot were never saved
    const unauthList = await fetch(`${baseUrl}/api/admin/newsletter/subscribers`);
    assert.equal(unauthList.status, 401);

    const adminList = await fetch(`${baseUrl}/api/admin/newsletter/subscribers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminList.status, 200);
    const listBody = (await adminList.json()) as {
      total: number;
      activeCount: number;
      pendingCount: number;
      unsubscribedCount: number;
      subscribers: Array<{ id: number; email: string; status: string; verified_at: string | null }>;
    };
    assert.equal(listBody.total, 1);
    assert.equal(listBody.activeCount, 1);
    assert.equal(listBody.pendingCount, 0);
    assert.equal(listBody.unsubscribedCount, 0);
    assert.equal(listBody.subscribers[0]?.email, 'reader@ainvtry.com');
    assert.ok(listBody.subscribers[0]?.verified_at);

    // Health endpoint reports verificationRequired: true
    const healthRes = await fetch(`${baseUrl}/api/newsletter/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as {
      ok: boolean;
      storage: string;
      verificationRequired: boolean;
    };
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.storage, 'sqlite');
    assert.equal(healthBody.verificationRequired, true);

    // Admin PATCH & DELETE lifecycle
    const subId = listBody.subscribers[0]?.id;
    assert.ok(Number.isInteger(subId) && subId > 0);

    const patchUnsub = await fetch(`${baseUrl}/api/admin/newsletter/subscribers/${subId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'unsubscribed' }),
    });
    assert.equal(patchUnsub.status, 200);

    const delRes = await fetch(`${baseUrl}/api/admin/newsletter/subscribers/${subId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delRes.status, 200);
    const delAgain = await fetch(`${baseUrl}/api/admin/newsletter/subscribers/${subId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delAgain.status, 404);
  });

  it('builds localized verification emails and dispatches Resend welcome/founder + SSRF-safe webhook notifications', async () => {
    const {
      buildVerificationEmailPayload,
      dispatchNewsletterNotifications,
      escapeHtml,
      resolveSafeWebhookUrl,
      sendNewsletterVerificationEmail,
    } = await import('../../server/newsletterNotifications.js');

    assert.equal(escapeHtml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
    assert.equal(resolveSafeWebhookUrl('http://hooks.slack.com/x'), null);
    assert.equal(resolveSafeWebhookUrl('https://169.254.169.254/latest'), null);

    const verifyPayload = buildVerificationEmailPayload({
      email: 'member@example.com',
      lang: 'ko',
      code: '482910',
      verifyUrl: 'https://ainvtry.com/?nl_verify=abc123&email=mbo88%40naver.com',
      fromEmail: undefined,
      replyToEmail: undefined,
    });
    assert.ok(verifyPayload.subject.includes('482910'));
    assert.ok(verifyPayload.html.includes('482 910'));
    assert.ok(verifyPayload.html.includes('nl_verify=abc123'));

    const sentRequests: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      sentRequests.push({
        url: String(input),
        body: String(init?.body || ''),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      });
      return new Response(JSON.stringify({ id: 'mock_1' }), { status: 200 });
    };

    const verifyMail = await sendNewsletterVerificationEmail(
      {
        email: 'member@example.com',
        lang: 'ko',
        code: '482910',
        verifyUrl: 'https://ainvtry.com/?nl_verify=abc123&email=mbo88%40naver.com',
      },
      { RESEND_API_KEY: ['stub', 'mail', 'token'].join('-') },
      fakeFetch
    );
    assert.equal(verifyMail.sent, true);

    const summary = await dispatchNewsletterNotifications(
      {
        type: 'subscribed',
        email: 'member@example.com',
        lang: 'ko',
        source: 'site_about',
        resubscribed: false,
        storage: 'sqlite',
      },
      {
        RESEND_API_KEY: ['stub', 'mail', 'token'].join('-'),
        NEWSLETTER_NOTIFY_EMAIL: 'raymond@ainvtry.com',
        NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3',
        NEWSLETTER_WEBHOOK_SECRET: ['stub', 'hook', 'sig'].join('-'),
      },
      fakeFetch
    );

    assert.equal(summary.welcomeSent, true);
    assert.equal(summary.founderAlertSent, true);
    assert.equal(summary.webhookSent, true);
    assert.equal(
      sentRequests.find((r) => r.url.includes('hooks.slack.com'))?.headers['x-ainvtry-webhook-secret'],
      'stub-hook-sig'
    );
    const welcomeReq = sentRequests.find((r) => {
      if (!r.url.includes('api.resend.com')) return false;
      const body = JSON.parse(r.body) as { to?: string[]; subject?: string };
      return body.to?.[0] === 'member@example.com' && String(body.subject || '').includes('완료');
    });
    assert.ok(welcomeReq, 'Expected welcome email payload');
    const welcomeBody = JSON.parse(welcomeReq.body) as {
      html: string;
      text: string;
      headers?: Record<string, string>;
    };
    assert.equal(welcomeBody.headers?.['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.match(String(welcomeBody.headers?.['List-Unsubscribe'] || ''), /\/api\/newsletter\/unsubscribe\?email=.*&sig=[a-f0-9]{64}>/i);
    assert.match(welcomeBody.text, /nl_unsubscribe=1&email=.*&sig=[a-f0-9]{64}/i);
    assert.ok(!welcomeBody.text.includes('ts='));
    assert.ok(!welcomeBody.html.includes('소통 탭에서 즉시 수신 거부'));
  });

  it('restricts resend to pending signups with neutral responses and keeps unsubscribe idempotent', async (t) => {
    const [{ registerNewsletterRoutes }, cryptoMod] = await Promise.all([
      import('../../server/routes/newsletterRoutes.js'),
      import('node:crypto'),
    ]);

    const prevResendKey = process.env.RESEND_API_KEY;
    const prevWebhookUrl = process.env.NEWSLETTER_WEBHOOK_URL;
    process.env.RESEND_API_KEY = ['stub', 'resend', 'privacy', '01'].join('-');
    process.env.NEWSLETTER_WEBHOOK_URL = 'https://hooks.slack.com/services/T1/B2/C3';

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ id: `mock_${calls.length}` }), { status: 200 });
    };

    const localBuckets = new Map<string, unknown>();
    const isolatedApp = express();
    isolatedApp.use(express.json());
    const isolatedRouter = express.Router();
    let mailLimitReached = false;
    registerNewsletterRoutes(isolatedRouter, {
      checkRateLimit: (key: string) => ({ allowed: !(mailLimitReached && key.startsWith('newsletter:otp:')), remaining: 99, retryAfterSec: 30 }),
      MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW: 30,
      peekRateLimitBlocked: () => ({ blocked: false, retryAfterSec: 0 }),
      timingSafeStringEquals: (a: string, b: string) => {
        const bufA = Buffer.from(a, 'utf8');
        const bufB = Buffer.from(b, 'utf8');
        return bufA.length > 0 && bufA.length === bufB.length && cryptoMod.timingSafeEqual(bufA, bufB);
      },
      rateBuckets: localBuckets,
      isDevOtpPreviewAllowed: () => false,
      options: { newsletterFetchImpl: fakeFetch },
    });
    isolatedApp.use('/api', isolatedRouter);

    let isolatedServer: ReturnType<typeof isolatedApp.listen> | null = null;
    let isolatedUrl = '';
    await new Promise<void>((resolve) => {
      const srv = isolatedApp.listen(0, '127.0.0.1', () => {
        const addr = srv.address() as AddressInfo;
        isolatedUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
      isolatedServer = srv;
    });

    const neverEmail = 'never-asked-privacy@example.com';
    const subscribedEmail = 'already-sub-privacy@example.com';
    const unsubEmail = 'unsub-privacy@example.com';
    const repeatUnsubEmail = 'repeat-unsub-privacy@example.com';

    t.after(async () => {
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevWebhookUrl === undefined) delete process.env.NEWSLETTER_WEBHOOK_URL;
      else process.env.NEWSLETTER_WEBHOOK_URL = prevWebhookUrl;
      for (const addr of [neverEmail, subscribedEmail, unsubEmail, repeatUnsubEmail]) {
        await dbMod.default.prepare('DELETE FROM newsletter_subscribers WHERE email = ?').run(addr);
      }
      if (isolatedServer) {
        await new Promise<void>((resolve) => isolatedServer?.close(() => resolve()));
      }
    });

    await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at, updated_at)
         VALUES (?, 'ko', 'site_footer', 'subscribed', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`
      )
      .run(subscribedEmail);
    await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at, unsubscribed_at, updated_at)
         VALUES (?, 'ko', 'site_about', 'unsubscribed', '2026-01-01 00:00:00', '2026-01-02 00:00:00', '2026-01-02 00:00:00')`
      )
      .run(unsubEmail);
    await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at)
         VALUES (?, 'ko', 'site_modal', 'subscribed', '2026-01-01 00:00:00')`
      )
      .run(repeatUnsubEmail);

    const postJson = async (pathname: string, payload: Record<string, unknown>) => {
      const res = await fetch(`${isolatedUrl}${pathname}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const stripEmail = (body: Record<string, unknown>) => {
      const copy = { ...body };
      delete copy.email;
      return copy;
    };

    // 1. Non-pending resend (never asked, subscribed, unsubscribed) sends nothing, mutates nothing, returns identical neutral payload
    const neverRes = await postJson('/api/newsletter/resend', { email: neverEmail });
    const subResendRes = await postJson('/api/newsletter/resend', {
      email: subscribedEmail,
      lang: 'en',
      source: 'site_about',
    });
    const unsubResendRes = await postJson('/api/newsletter/resend', { email: unsubEmail });

    assert.equal(neverRes.status, 202);
    assert.equal(subResendRes.status, 202);
    assert.equal(unsubResendRes.status, 202);
    assert.deepEqual(stripEmail(subResendRes.body), stripEmail(neverRes.body));
    assert.deepEqual(stripEmail(unsubResendRes.body), stripEmail(neverRes.body));
    assert.equal(calls.length, 0);

    assert.equal(
      await dbMod.default.prepare('SELECT id FROM newsletter_subscribers WHERE email = ?').get(neverEmail),
      undefined
    );
    const subRow = (await dbMod.default
      .prepare('SELECT status, lang, source, updated_at FROM newsletter_subscribers WHERE email = ?')
      .get(subscribedEmail)) as { status: string; lang: string; source: string; updated_at: string };
    assert.deepEqual({ ...subRow }, {
      status: 'subscribed',
      lang: 'ko',
      source: 'site_footer',
      updated_at: '2026-01-01 00:00:00',
    });
    const unsubRow = (await dbMod.default
      .prepare('SELECT status, unsubscribed_at, updated_at FROM newsletter_subscribers WHERE email = ?')
      .get(unsubEmail)) as { status: string; unsubscribed_at: string; updated_at: string };
    assert.deepEqual({ ...unsubRow }, {
      status: 'unsubscribed',
      unsubscribed_at: '2026-01-02 00:00:00',
      updated_at: '2026-01-02 00:00:00',
    });

    // Normal signup form still lets an unsubscribed address re-enter pending and resend after cooldown
    const resubForm = await postJson('/api/newsletter/subscribe', {
      email: unsubEmail,
      consent: true,
      lang: 'ko',
      source: 'site_footer',
    });
    assert.equal(resubForm.status, 202);
    assert.equal(calls.filter((c) => c.url.includes('api.resend.com')).length, 1);

    await dbMod.default
      .prepare('UPDATE newsletter_subscribers SET verification_sent_at = NULL WHERE email = ?')
      .run(unsubEmail);
    const pendingResend = await postJson('/api/newsletter/resend', { email: unsubEmail });
    assert.equal(pendingResend.status, 202);
    assert.deepEqual(stripEmail(pendingResend.body), stripEmail(neverRes.body));
    assert.equal(calls.filter((c) => c.url.includes('api.resend.com')).length, 2);
    // Inside the cooldown, and for an old pending row without consent: same answer, no mail.
    const cooling = await postJson('/api/newsletter/resend', { email: unsubEmail });
    assert.equal(cooling.status, 202);
    assert.deepEqual(stripEmail(cooling.body), stripEmail(neverRes.body));
    await dbMod.default
      .prepare("UPDATE newsletter_subscribers SET verification_sent_at = NULL, consent_at = '' WHERE email = ?")
      .run(unsubEmail);
    const noConsent = await postJson('/api/newsletter/resend', { email: unsubEmail });
    assert.equal(noConsent.status, 202);
    assert.deepEqual(stripEmail(noConsent.body), stripEmail(neverRes.body));
    assert.equal(calls.filter((c) => c.url.includes('api.resend.com')).length, 2);
    // The mail limit comes before the lookup: every address is refused alike.
    mailLimitReached = true;
    const refused = [];
    for (const email of [neverEmail, subscribedEmail, unsubEmail]) refused.push(await postJson('/api/newsletter/resend', { email }));
    assert.deepEqual(refused.map((r) => [r.status, r.body.code]), Array(3).fill([429, 'RATE_LIMITED']));
    mailLimitReached = false;

    // 2. Unsigned unsubscribe only sends a neutral confirmation response without mutating or firing webhooks
    const unsignedRepeat = await postJson('/api/newsletter/unsubscribe', { email: repeatUnsubEmail });
    assert.equal(unsignedRepeat.status, 202);
    assert.equal(unsignedRepeat.body.status, 'confirmation_requested');
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(calls.filter((c) => c.url.includes('hooks.slack.com')).length, 0);

    // Signed repeated unsubscribe leaves timestamps untouched and notifies the operator only once
    const repeatSig = nlNotifyMod.signNewsletterUnsubscribe(
      repeatUnsubEmail,
      nlNotifyMod.resolveNewsletterUnsubSecret(process.env)
    );
    const firstUnsub = await postJson('/api/newsletter/unsubscribe', {
      email: repeatUnsubEmail,
      sig: repeatSig,
    });
    assert.equal(firstUnsub.status, 200);
    assert.deepEqual(firstUnsub.body, { ok: true, status: 'unsubscribed' });
    await new Promise((resolve) => setTimeout(resolve, 35));
    const webhookCountAfterFirst = calls.filter((c) => c.url.includes('hooks.slack.com')).length;
    assert.equal(webhookCountAfterFirst, 1);

    await dbMod.default
      .prepare(
        `UPDATE newsletter_subscribers
         SET unsubscribed_at = '2026-01-03 00:00:00', updated_at = '2026-01-03 00:00:00'
         WHERE email = ?`
      )
      .run(repeatUnsubEmail);

    const secondUnsub = await postJson('/api/newsletter/unsubscribe', {
      email: repeatUnsubEmail,
      sig: repeatSig,
    });
    assert.equal(secondUnsub.status, 200);
    assert.deepEqual(secondUnsub.body, { ok: true, status: 'unsubscribed' });
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(calls.filter((c) => c.url.includes('hooks.slack.com')).length, 1);

    // A worker without a store must leave delivery to the same conditional update.
    const proxy = createWorkerHandler((url, init) =>
      String(url).endsWith('/unsubscribe')
        ? fetch(isolatedUrl + '/api/newsletter/unsubscribe', init)
        : fakeFetch(url, init)
    );
    const signed = nlNotifyMod.signNewsletterUnsubscribe(
      subscribedEmail, nlNotifyMod.resolveNewsletterUnsubSecret(process.env)
    );
    for (let press = 0; press < 2; press++) {
      const response = await proxy.fetch(new Request('https://ainvtry.com/api/newsletter/unsubscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: subscribedEmail, sig: signed }),
      }), { NEWSLETTER_WEBHOOK_URL: process.env.NEWSLETTER_WEBHOOK_URL });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), firstUnsub.body);
      assert.equal(calls.filter((c) => c.url.includes('hooks.slack.com')).length, 2);
    }

    const repeatRow = (await dbMod.default
      .prepare('SELECT status, unsubscribed_at, updated_at FROM newsletter_subscribers WHERE email = ?')
      .get(repeatUnsubEmail)) as { status: string; unsubscribed_at: string; updated_at: string };
    assert.deepEqual({ ...repeatRow }, {
      status: 'unsubscribed',
      unsubscribed_at: '2026-01-03 00:00:00',
      updated_at: '2026-01-03 00:00:00',
    });
  });

  it('claims newsletter challenge atomically before sending, releases on send failure, and logs only status on P0 alert failure', async (t) => {
    const [{ registerNewsletterRoutes }, { createFeedbackReport, ensureCbtFeedbackTable }, cryptoMod] =
      await Promise.all([
        import('../../server/routes/newsletterRoutes.js'),
        import('../../server/cbtFeedbackService.js'),
        import('node:crypto'),
      ]);

    const prevResendKey = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = ['stub', 'resend', 'race', '01'].join('-');

    let mailStatus = 200;
    let mailDelayMs = 25;
    const sentMails: Array<{ to: string; code: string }> = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as { to?: string[]; subject?: string };
      const recipient = Array.isArray(body.to) ? String(body.to[0] || '') : '';
      const code = String(body.subject || '').match(/(\d{6})/)?.[1] || '';
      sentMails.push({ to: recipient, code });
      if (mailDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, mailDelayMs));
      }
      if (mailStatus >= 400) {
        return new Response(JSON.stringify({ message: 'provider failure' }), { status: mailStatus });
      }
      return new Response(JSON.stringify({ id: `mock_race_${sentMails.length}` }), { status: mailStatus });
    };

    const isolatedApp = express();
    isolatedApp.use(express.json());
    const isolatedRouter = express.Router();
    let whileComparing: (() => void) | null = null;
    registerNewsletterRoutes(isolatedRouter, {
      checkRateLimit: () => ({ allowed: true, remaining: 99, retryAfterSec: 0 }),
      MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW: 30,
      peekRateLimitBlocked: () => ({ blocked: false, retryAfterSec: 0 }),
      timingSafeStringEquals: (a: string, b: string) => {
        whileComparing?.();
        const bufA = Buffer.from(a, 'utf8');
        const bufB = Buffer.from(b, 'utf8');
        return bufA.length > 0 && bufA.length === bufB.length && cryptoMod.timingSafeEqual(bufA, bufB);
      },
      rateBuckets: new Map<string, unknown>(),
      isDevOtpPreviewAllowed: () => false,
      options: { newsletterFetchImpl: fakeFetch },
    });
    isolatedApp.use('/api', isolatedRouter);

    let isolatedServer: ReturnType<typeof isolatedApp.listen> | null = null;
    let isolatedUrl = '';
    await new Promise<void>((resolve) => {
      const srv = isolatedApp.listen(0, '127.0.0.1', () => {
        const addr = srv.address() as AddressInfo;
        isolatedUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
      isolatedServer = srv;
    });

    const parallelNewEmail = 'parallel-new@example.com';
    const parallelUnsubEmail = 'parallel-unsub@example.com';
    const parallelPendingEmail = 'parallel-pending@example.com';
    const failNewEmail = 'fail-new@example.com';
    const failUnsubEmail = 'fail-unsub@example.com';
    const prevConsoleError = console.error;
    let createdFeedbackId = 0;

    t.after(async () => {
      console.error = prevConsoleError;
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      for (const addr of [
        parallelNewEmail,
        parallelUnsubEmail,
        parallelPendingEmail,
        failNewEmail,
        failUnsubEmail,
      ]) {
        await dbMod.default.prepare('DELETE FROM newsletter_subscribers WHERE email = ?').run(addr);
      }
      if (createdFeedbackId > 0) {
        await dbMod.default.prepare('DELETE FROM cbt_feedback_reports WHERE id = ?').run(createdFeedbackId);
      }
      if (isolatedServer) {
        await new Promise<void>((resolve) => isolatedServer?.close(() => resolve()));
      }
    });

    const postJson = async (pathname: string, payload: Record<string, unknown>) => {
      const res = await fetch(`${isolatedUrl}${pathname}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };

    // 1a. Two parallel sign-ups for a brand-new address send one mail and its code stays valid
    const [newA, newB] = await Promise.all([
      postJson('/api/newsletter/subscribe', { email: parallelNewEmail, consent: true }),
      postJson('/api/newsletter/subscribe', { email: parallelNewEmail, consent: true }),
    ]);
    assert.deepEqual([newA.status, newB.status].sort((a, b) => a - b), [202, 429]);
    const newLoser = newA.status === 429 ? newA : newB;
    assert.equal(newLoser.body.code, 'RESEND_COOLDOWN');
    const newMails = sentMails.filter((m) => m.to === parallelNewEmail);
    assert.equal(newMails.length, 1);
    assert.match(newMails[0].code, /^\d{6}$/);

    const verifyNew = await postJson('/api/newsletter/verify', {
      email: parallelNewEmail,
      code: newMails[0].code,
    });
    assert.equal(verifyNew.status, 200);
    assert.equal(verifyNew.body.status, 'subscribed');

    // 1b. Two parallel sign-ups for an existing unsubscribed address send only one mail
    await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verification_sent_at)
         VALUES (?, 'ko', 'site_footer', 'unsubscribed', NULL)`
      )
      .run(parallelUnsubEmail);
    const [unsubA, unsubB] = await Promise.all([
      postJson('/api/newsletter/subscribe', { email: parallelUnsubEmail, consent: true }),
      postJson('/api/newsletter/subscribe', { email: parallelUnsubEmail, consent: true }),
    ]);
    assert.deepEqual([unsubA.status, unsubB.status].sort((a, b) => a - b), [202, 429]);
    assert.equal(sentMails.filter((m) => m.to === parallelUnsubEmail).length, 1);

    // 1c. Two parallel resends for a pending address send only one mail and its code verifies
    await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verification_sent_at)
         VALUES (?, 'ko', 'site_modal', 'pending', NULL)`
      )
      .run(parallelPendingEmail);
    const [resendA, resendB] = await Promise.all([
      postJson('/api/newsletter/resend', { email: parallelPendingEmail }),
      postJson('/api/newsletter/resend', { email: parallelPendingEmail }),
    ]);
    assert.deepEqual([resendA.status, resendB.status], [202, 202]);
    assert.deepEqual(resendA.body, resendB.body);
    const pendingMails = sentMails.filter((m) => m.to === parallelPendingEmail);
    assert.equal(pendingMails.length, 1);
    // An unsubscribe that lands while the code is being checked wins: the address stays unsubscribed.
    const setStatus = (status: string) =>
      dbMod.default
        .prepare('UPDATE newsletter_subscribers SET status = ? WHERE email = ?')
        .run(status, parallelPendingEmail);
    whileComparing = () => {
      whileComparing = null;
      void setStatus('unsubscribed');
    };
    const overtaken = await postJson('/api/newsletter/verify', {
      email: parallelPendingEmail,
      code: pendingMails[0].code,
    });
    assert.equal(overtaken.status, 400);
    const overtakenRow = (await dbMod.default
      .prepare('SELECT status FROM newsletter_subscribers WHERE email = ?')
      .get(parallelPendingEmail)) as { status: string };
    assert.equal(overtakenRow.status, 'unsubscribed');
    await setStatus('pending');

    const verifyPending = await postJson('/api/newsletter/verify', {
      email: parallelPendingEmail,
      code: pendingMails[0].code,
    });
    assert.equal(verifyPending.status, 200);

    // 1d. Failed send releases claim for both new and existing rows so retry works immediately
    mailStatus = 500;
    mailDelayMs = 0;
    const failedNew = await postJson('/api/newsletter/subscribe', { email: failNewEmail, consent: true });
    assert.equal(failedNew.status, 502);
    assert.equal(failedNew.body.code, 'EMAIL_SEND_FAILED');
    assert.equal(
      await dbMod.default.prepare('SELECT id FROM newsletter_subscribers WHERE email = ?').get(failNewEmail),
      undefined
    );

    mailStatus = 200;
    const retriedNew = await postJson('/api/newsletter/subscribe', { email: failNewEmail, consent: true });
    assert.equal(retriedNew.status, 202);

    await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verification_sent_at, updated_at)
         VALUES (?, 'ko', 'site_about', 'unsubscribed', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`
      )
      .run(failUnsubEmail);
    mailStatus = 500;
    const failedExisting = await postJson('/api/newsletter/subscribe', { email: failUnsubEmail, consent: true });
    assert.equal(failedExisting.status, 502);
    const restoredRow = (await dbMod.default
      .prepare('SELECT status, verification_sent_at FROM newsletter_subscribers WHERE email = ?')
      .get(failUnsubEmail)) as { status: string; verification_sent_at: string };
    assert.deepEqual({ ...restoredRow }, {
      status: 'unsubscribed',
      verification_sent_at: '2026-01-01 00:00:00',
    });

    // 2. P0 crash alert mail failure logs only HTTP status, never raw mail provider body or reporter address
    await ensureCbtFeedbackTable(dbMod.default);
    const loggedCalls: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      loggedCalls.push(args);
    };
    const reporterEmail = 'reporter-secret@example.com';
    const created = await createFeedbackReport(
      dbMod.default,
      null,
      {
        category: 'crash',
        message: 'Crash alert log scrubbing test',
        userEmail: reporterEmail,
      },
      {
        publicOrigin: 'https://ainvtry.com',
        mailOptions: {
          env: {
            NODE_ENV: 'production',
            RESEND_API_KEY: ['stub', 'alert', 'key', '01'].join('-'),
          },
          fetchImpl: async () =>
            new Response(
              JSON.stringify({ message: `Invalid reply_to: ${reporterEmail} rejected` }),
              { status: 422 }
            ),
        },
      }
    );
    assert.equal(created.ok, true);
    createdFeedbackId = Number((created as { id?: number }).id || 0);
    await new Promise((resolve) => setTimeout(resolve, 40));

    const alertLog = loggedCalls.find(
      (args) => String(args[0] || '').includes('[CBT Feedback] Immediate P0 alert delivery failed:')
    );
    assert.ok(alertLog, 'Expected P0 alert failure log line');
    assert.equal(alertLog[1], 422);
    const logBlob = loggedCalls.map((args) => args.map(String).join(' ')).join('\n');
    assert.ok(!logBlob.includes(reporterEmail));
    assert.ok(!logBlob.includes('Invalid reply_to'));
    assert.ok(!logBlob.includes('RESEND_HTTP_422'));
  });
});
