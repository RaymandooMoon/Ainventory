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

  it('NL1: blocks manual admin approval, sends confirmation mail for pending and requested unsubscribed rows, enforces limits and 503, and verifies unsubscribed confirmation links', async (t) => {
    const [{ registerNewsletterRoutes }, { createNewsletterSupport }, { registerAdminCoreRoutes }, { resolveNewsletterUnsubSecret, signNewsletterUnsubscribe }, cryptoMod] =
      await Promise.all([
        import('../../server/routes/newsletterRoutes.js'),
        import('../../server/routes/newsletterSupport.js'),
        import('../../server/routes/adminCoreRoutes.js'),
        import('../../server/newsletterNotifications.js'),
        import('node:crypto'),
      ]);

    const prevResendKey = process.env.RESEND_API_KEY;
    const prevDevPreview = process.env.ALLOW_DEV_OTP_PREVIEW;
    delete process.env.RESEND_API_KEY;
    process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

    let nextFetchStatus = 200;
    const sentPayloads: Array<{ to?: string[]; subject?: string; text?: string; html?: string }> = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      if (nextFetchStatus !== 200) {
        return new Response(JSON.stringify({ message: 'simulated mail failure' }), { status: nextFetchStatus });
      }
      sentPayloads.push(JSON.parse(String(init?.body || '{}')) as {
        to?: string[];
        subject?: string;
        text?: string;
        html?: string;
      });
      return new Response(JSON.stringify({ id: `mock_nl1_${sentPayloads.length}` }), { status: 200 });
    };

    const localBuckets = new Map<string, { windowStart: number; count: number; lastAt: number; windowMs: number }>();
    const localRateLimit = (bucketKey: string, maxCount: number) => {
      const now = Date.now();
      const entry = localBuckets.get(bucketKey);
      if (!entry || now - entry.windowStart > 600_000) {
        localBuckets.set(bucketKey, { windowStart: now, count: 1, lastAt: now, windowMs: 600_000 });
        return { allowed: true, remaining: maxCount - 1, retryAfterSec: 0 };
      }
      if (entry.count >= maxCount) {
        return { allowed: false, remaining: 0, retryAfterSec: 60 };
      }
      entry.count += 1;
      entry.lastAt = now;
      return { allowed: true, remaining: maxCount - entry.count, retryAfterSec: 0 };
    };
    const support = createNewsletterSupport({
      options: { newsletterFetchImpl: fakeFetch },
      checkRateLimit: localRateLimit,
      isDevOtpPreviewAllowed: () => process.env.ALLOW_DEV_OTP_PREVIEW === 'true',
      rateBuckets: localBuckets,
    });

    const isolatedApp = express();
    isolatedApp.use(express.json());
    const isolatedRouter = express.Router();
    registerNewsletterRoutes(isolatedRouter, {
      checkRateLimit: localRateLimit,
      MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW: 30,
      peekRateLimitBlocked: () => ({ blocked: false, retryAfterSec: 0 }),
      timingSafeStringEquals: (a: string, b: string) => {
        const bufA = Buffer.from(a, 'utf8');
        const bufB = Buffer.from(b, 'utf8');
        return bufA.length > 0 && bufA.length === bufB.length && cryptoMod.timingSafeEqual(bufA, bufB);
      },
      rateBuckets: localBuckets,
      isDevOtpPreviewAllowed: () => process.env.ALLOW_DEV_OTP_PREVIEW === 'true',
      options: { newsletterFetchImpl: fakeFetch },
      newsletterSupport: support,
    });
    registerAdminCoreRoutes(isolatedRouter, {
      requireStrictUserAuth: (
        req: { headers: Record<string, unknown> },
        res: { status: (code: number) => { json: (body: unknown) => unknown } },
        next: () => void
      ) => {
        if (!req.headers['x-test-role']) {
          return res.status(401).json({ error: 'auth required' });
        }
        next();
      },
      requireAdmin: (
        req: { headers: Record<string, unknown> },
        res: { status: (code: number) => { json: (body: unknown) => unknown } },
        next: () => void
      ) => {
        if (req.headers['x-test-role'] !== 'admin') {
          return res.status(403).json({ error: 'admin required' });
        }
        next();
      },
      requirePermission:
        () => (_req: unknown, _res: unknown, next: () => void) => next(),
      sanitizeSafeSlug: (raw: unknown) => String(raw || '').trim(),
      newsletterSupport: support,
      limits: { MIN_PASSWORD_LEN: 6, MAX_PASSWORD_LEN: 128 },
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

    const pendingEmail = 'nl1-pending@example.com';
    const unsubEmail = 'nl1-unsub@example.com';
    const subscribedEmail = 'nl1-subscribed@example.com';
    const limitEmail = 'nl1-limit@example.com';
    const futureUnsubEmail = 'nl1-future-unsub@example.com';
    const raceUnsubEmail = 'nl1-race-unsub@example.com';

    t.after(async () => {
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevDevPreview === undefined) delete process.env.ALLOW_DEV_OTP_PREVIEW;
      else process.env.ALLOW_DEV_OTP_PREVIEW = prevDevPreview;
      for (const addr of [pendingEmail, unsubEmail, subscribedEmail, limitEmail, futureUnsubEmail, raceUnsubEmail]) {
        await dbMod.default.prepare('DELETE FROM newsletter_subscribers WHERE email = ?').run(addr);
      }
      if (isolatedServer) {
        await new Promise<void>((resolve) => isolatedServer?.close(() => resolve()));
      }
    });

    const pendingIns = await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, consent_at)
         VALUES (?, 'ko', 'site_modal', 'pending', '2026-01-01 00:00:00')`
      )
      .run(pendingEmail);
    const pendingId = Number(pendingIns.lastInsertRowid);

    const unsubIns = await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at, unsubscribed_at, consent_at)
         VALUES (?, 'en', 'site_footer', 'unsubscribed', '2026-01-01 00:00:00', '2026-01-05 00:00:00', '2026-01-01 00:00:00')`
      )
      .run(unsubEmail);
    const unsubId = Number(unsubIns.lastInsertRowid);

    const subIns = await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at)
         VALUES (?, 'ko', 'site_modal', 'subscribed', '2026-01-01 00:00:00')`
      )
      .run(subscribedEmail);
    const subId = Number(subIns.lastInsertRowid);

    const limitIns = await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, consent_at)
         VALUES (?, 'ko', 'site_modal', 'pending', '2026-01-01 00:00:00')`
      )
      .run(limitEmail);
    const limitId = Number(limitIns.lastInsertRowid);

    const futureUnsubIns = await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at, unsubscribed_at, consent_at)
         VALUES (?, 'ko', 'site_footer', 'unsubscribed', '2026-01-01 00:00:00', '2099-01-01 00:00:00', '2026-01-01 00:00:00')`
      )
      .run(futureUnsubEmail);
    const futureUnsubId = Number(futureUnsubIns.lastInsertRowid);

    const raceUnsubIns = await dbMod.default
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at, unsubscribed_at, consent_at)
         VALUES (?, 'ko', 'site_footer', 'unsubscribed', '2026-01-01 00:00:00', '2026-01-05 00:00:00', '2026-01-01 00:00:00')`
      )
      .run(raceUnsubEmail);
    const raceUnsubId = Number(raceUnsubIns.lastInsertRowid);

    const callJson = async (
      method: string,
      pathname: string,
      payload?: Record<string, unknown>,
      role?: string
    ) => {
      const headers: Record<string, string> = {};
      if (payload !== undefined) headers['Content-Type'] = 'application/json';
      if (role) headers['x-test-role'] = role;
      const res = await fetch(`${isolatedUrl}${pathname}`, {
        method,
        headers,
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      return {
        status: res.status,
        headers: res.headers,
        body: (await res.json()) as Record<string, unknown>,
      };
    };

    // Auth guard matches neighbours.
    assert.equal(
      (await callJson('POST', `/api/admin/newsletter/subscribers/${pendingId}/send-confirmation`, {})).status,
      401
    );
    assert.equal(
      (await callJson('POST', `/api/admin/newsletter/subscribers/${pendingId}/send-confirmation`, {}, 'member')).status,
      403
    );

    // PATCH only accepts unsubscribed; subscribed returns 409 and changes nothing.
    for (const targetId of [pendingId, unsubId]) {
      const blocked = await callJson(
        'PATCH',
        `/api/admin/newsletter/subscribers/${targetId}`,
        { status: 'subscribed' },
        'admin'
      );
      assert.equal(blocked.status, 409);
      assert.equal(blocked.body.code, 'NEWSLETTER_CONFIRMATION_REQUIRED');
    }
    const invalidPatch = await callJson(
      'PATCH',
      `/api/admin/newsletter/subscribers/${pendingId}`,
      { status: 'pending' },
      'admin'
    );
    assert.equal(invalidPatch.status, 400);
    assert.equal(invalidPatch.body.code, 'INVALID_STATUS');

    // Missing RESEND_API_KEY returns 503 and changes nothing even with ALLOW_DEV_OTP_PREVIEW=true.
    const unconfRes = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${pendingId}/send-confirmation`,
      {},
      'admin'
    );
    assert.equal(unconfRes.status, 503);
    assert.equal(unconfRes.body.code, 'EMAIL_DELIVERY_NOT_CONFIGURED');
    const pendingUntouched = (await dbMod.default
      .prepare('SELECT status, verification_sent_at, verification_token_hash FROM newsletter_subscribers WHERE id = ?')
      .get(pendingId)) as { status: string; verification_sent_at: string | null; verification_token_hash: string | null };
    assert.deepEqual({ ...pendingUntouched }, {
      status: 'pending',
      verification_sent_at: null,
      verification_token_hash: null,
    });

    process.env.RESEND_API_KEY = ['stub', 'nl1', 'mail', '01'].join('-');

    // Subscribed row returns 409 and sends no mail.
    const alreadySubRes = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${subId}/send-confirmation`,
      { requestedByPerson: true },
      'admin'
    );
    assert.equal(alreadySubRes.status, 409);
    assert.equal(sentPayloads.length, 0);

    // Unsubscribed row without requestedByPerson === true returns 400 REQUEST_NOT_CONFIRMED.
    for (const body of [{}, { requestedByPerson: false }, { requestedByPerson: 'true' }]) {
      const missingConfirm = await callJson(
        'POST',
        `/api/admin/newsletter/subscribers/${unsubId}/send-confirmation`,
        body,
        'admin'
      );
      assert.equal(missingConfirm.status, 400);
      assert.equal(missingConfirm.body.code, 'REQUEST_NOT_CONFIRMED');
    }
    assert.equal(sentPayloads.length, 0);

    // Pending row sends confirmation without changing status or leaking preview tokens.
    const pendingSend = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${pendingId}/send-confirmation`,
      {},
      'admin'
    );
    assert.equal(pendingSend.status, 202);
    assert.equal(pendingSend.body.status, 'pending');
    assert.equal(pendingSend.body.devPreviewCode, undefined);
    assert.equal(pendingSend.body.devVerifyToken, undefined);
    assert.equal(sentPayloads.length, 1);

    // Cooldown returns 429 with Retry-After and sends no second mail.
    const coolingSend = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${pendingId}/send-confirmation`,
      {},
      'admin'
    );
    assert.equal(coolingSend.status, 429);
    assert.equal(coolingSend.body.code, 'RESEND_COOLDOWN');
    assert.ok(coolingSend.headers.get('retry-after'));
    assert.equal(sentPayloads.length, 1);

    // Per-address 5/window limit holds even after clearing cooldown.
    for (let i = 0; i < 5; i += 1) {
      await dbMod.default
        .prepare('UPDATE newsletter_subscribers SET verification_sent_at = NULL WHERE id = ?')
        .run(limitId);
      const okSend = await callJson(
        'POST',
        `/api/admin/newsletter/subscribers/${limitId}/send-confirmation`,
        {},
        'admin'
      );
      assert.equal(okSend.status, 202);
    }
    await dbMod.default
      .prepare('UPDATE newsletter_subscribers SET verification_sent_at = NULL WHERE id = ?')
      .run(limitId);
    const overLimit = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${limitId}/send-confirmation`,
      {},
      'admin'
    );
    assert.equal(overLimit.status, 429);
    assert.equal(overLimit.body.code, 'RATE_LIMITED');
    assert.ok(overLimit.headers.get('retry-after'));

    // Unsubscribed row with requestedByPerson: true sends confirmation only and stays unsubscribed.
    const beforeUnsubCount = sentPayloads.length;
    const unsubSend = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${unsubId}/send-confirmation`,
      { requestedByPerson: true },
      'admin'
    );
    assert.equal(unsubSend.status, 202);
    assert.equal(unsubSend.body.status, 'unsubscribed');
    assert.equal(unsubSend.body.devPreviewCode, undefined);
    assert.equal(unsubSend.body.devVerifyToken, undefined);
    assert.equal(typeof unsubSend.body.reconfirm_requested_at, 'string');
    assert.ok(
      Date.parse(String(unsubSend.body.reconfirm_requested_at)) > Date.parse('2026-01-05T00:00:00Z')
    );
    assert.equal(sentPayloads.length, beforeUnsubCount + 1);

    const listAfterUnsubSend = await callJson('GET', '/api/admin/newsletter/subscribers', undefined, 'admin');
    assert.equal(listAfterUnsubSend.status, 200);
    const listedUnsub = (
      listAfterUnsubSend.body.subscribers as Array<{ id: number; reconfirm_requested_at: string | null }>
    ).find((s) => Number(s.id) === unsubId);
    assert.equal(listedUnsub?.reconfirm_requested_at, unsubSend.body.reconfirm_requested_at);

    const confirmationMail = sentPayloads[sentPayloads.length - 1];
    assert.deepEqual(confirmationMail.to, [unsubEmail]);
    assert.match(String(confirmationMail.subject || ''), /verification code/i);
    assert.ok(!String(confirmationMail.subject || '').includes('Welcome'));
    assert.ok(!String(confirmationMail.html || '').includes('You are on the list'));
    const tokenMatch = String(confirmationMail.text || '').match(/nl_verify=([a-f0-9]+)/i);
    assert.ok(tokenMatch?.[1], 'Expected verification token link in confirmation email');

    const stillUnsub = (await dbMod.default
      .prepare('SELECT status, unsubscribed_at, reconfirm_requested_at FROM newsletter_subscribers WHERE id = ?')
      .get(unsubId)) as {
      status: string;
      unsubscribed_at: string | null;
      reconfirm_requested_at: string | null;
    };
    assert.equal(stillUnsub.status, 'unsubscribed');
    assert.equal(stillUnsub.unsubscribed_at, '2026-01-05 00:00:00');
    assert.equal(stillUnsub.reconfirm_requested_at, unsubSend.body.reconfirm_requested_at);

    // Public verify accepts the unsubscribed row's confirmation token, marks subscribed, and clears unsubscribed_at.
    const verifyRes = await callJson('POST', '/api/newsletter/verify', {
      email: unsubEmail,
      token: tokenMatch[1],
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.status, 'subscribed');
    assert.equal(verifyRes.body.verified, true);
    assert.equal(verifyRes.body.resubscribed, true);

    const verifiedRow = (await dbMod.default
      .prepare('SELECT status, unsubscribed_at, verified_at, reconfirm_requested_at FROM newsletter_subscribers WHERE id = ?')
      .get(unsubId)) as {
      status: string;
      unsubscribed_at: string | null;
      verified_at: string | null;
      reconfirm_requested_at: string | null;
    };
    assert.equal(verifiedRow.status, 'subscribed');
    assert.equal(verifiedRow.unsubscribed_at, null);
    assert.ok(verifiedRow.verified_at);
    assert.equal(verifiedRow.reconfirm_requested_at, unsubSend.body.reconfirm_requested_at);

    // MV2.3: unsubscribing again via signed public endpoint clears reconfirm_requested_at.
    const unsubSecret = resolveNewsletterUnsubSecret(process.env);
    const unsubSig = signNewsletterUnsubscribe(unsubEmail, unsubSecret);
    const publicUnsubRes = await callJson('POST', '/api/newsletter/unsubscribe', {
      email: unsubEmail,
      sig: unsubSig,
    });
    assert.equal(publicUnsubRes.status, 200);
    const reUnsubRow = (await dbMod.default
      .prepare('SELECT status, reconfirm_requested_at FROM newsletter_subscribers WHERE id = ?')
      .get(unsubId)) as { status: string; reconfirm_requested_at: string | null };
    assert.equal(reUnsubRow.status, 'unsubscribed');
    assert.equal(reUnsubRow.reconfirm_requested_at, null);

    // MV2.3: unsubscribed_at newer than or equal to request time refuses sending and writes nothing.
    const beforeFutureCount = sentPayloads.length;
    const futureRefused = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${futureUnsubId}/send-confirmation`,
      { requestedByPerson: true },
      'admin'
    );
    assert.equal(futureRefused.status, 409);
    assert.equal(futureRefused.body.code, 'RECONFIRM_NOT_NEWER_THAN_UNSUBSCRIBE');
    assert.equal(sentPayloads.length, beforeFutureCount);
    const futureRow = (await dbMod.default
      .prepare('SELECT reconfirm_requested_at FROM newsletter_subscribers WHERE id = ?')
      .get(futureUnsubId)) as { reconfirm_requested_at: string | null };
    assert.equal(futureRow.reconfirm_requested_at, null);

    // MV2.3: concurrent requests send at most one mail for one request.
    const beforeRaceCount = sentPayloads.length;
    const [raceResA, raceResB] = await Promise.all([
      callJson(
        'POST',
        `/api/admin/newsletter/subscribers/${raceUnsubId}/send-confirmation`,
        { requestedByPerson: true },
        'admin'
      ),
      callJson(
        'POST',
        `/api/admin/newsletter/subscribers/${raceUnsubId}/send-confirmation`,
        { requestedByPerson: true },
        'admin'
      ),
    ]);
    const raceStatuses = [raceResA.status, raceResB.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [202, 429]);
    const raceWin = [raceResA, raceResB].find((r) => r.status === 202);
    const raceLose = [raceResA, raceResB].find((r) => r.status === 429);
    assert.equal(raceLose?.body.code, 'RESEND_COOLDOWN');
    assert.equal(sentPayloads.length, beforeRaceCount + 1);
    const firstReconfirmAt = String(raceWin?.body.reconfirm_requested_at || '');
    assert.ok(firstReconfirmAt);

    // MV2.3: after cooldown, sending again requires a new requestedByPerson confirmation, and failed send restores prior timestamp.
    await dbMod.default
      .prepare('UPDATE newsletter_subscribers SET verification_sent_at = NULL WHERE id = ?')
      .run(raceUnsubId);
    const noNewReq = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${raceUnsubId}/send-confirmation`,
      {},
      'admin'
    );
    assert.equal(noNewReq.status, 400);
    assert.equal(noNewReq.body.code, 'REQUEST_NOT_CONFIRMED');
    assert.equal(sentPayloads.length, beforeRaceCount + 1);

    nextFetchStatus = 500;
    const failedSend = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${raceUnsubId}/send-confirmation`,
      { requestedByPerson: true },
      'admin'
    );
    nextFetchStatus = 200;
    assert.equal(failedSend.status, 502);
    assert.equal(failedSend.body.code, 'EMAIL_SEND_FAILED');
    const afterFailedRow = (await dbMod.default
      .prepare('SELECT reconfirm_requested_at FROM newsletter_subscribers WHERE id = ?')
      .get(raceUnsubId)) as { reconfirm_requested_at: string | null };
    assert.equal(afterFailedRow.reconfirm_requested_at, firstReconfirmAt);

    // Wait 2ms so the new request timestamp is distinct, then verify old unsubscribe link cancels waiting confirmation.
    await new Promise((resolve) => setTimeout(resolve, 2));
    const secondSend = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${raceUnsubId}/send-confirmation`,
      { requestedByPerson: true },
      'admin'
    );
    assert.equal(secondSend.status, 202);
    assert.equal(sentPayloads.length, beforeRaceCount + 2);
    assert.ok(String(secondSend.body.reconfirm_requested_at || '') > firstReconfirmAt);
    const raceMail1 = sentPayloads[sentPayloads.length - 1];
    const raceToken1 = String(raceMail1.text || '').match(/nl_verify=([a-f0-9]+)/i)?.[1];
    assert.ok(raceToken1, 'Expected verification token link in reconfirmation email');

    const raceUnsubSig = signNewsletterUnsubscribe(raceUnsubEmail, unsubSecret);
    const oldLinkUnsubRes = await callJson('POST', '/api/newsletter/unsubscribe', {
      email: raceUnsubEmail,
      sig: raceUnsubSig,
    });
    assert.equal(oldLinkUnsubRes.status, 200);
    const clearedByOldLink = (await dbMod.default
      .prepare(
        `SELECT status, verification_code_hash, verification_token_hash, verification_expires_at, reconfirm_requested_at
         FROM newsletter_subscribers WHERE id = ?`
      )
      .get(raceUnsubId)) as {
      status: string;
      verification_code_hash: string | null;
      verification_token_hash: string | null;
      verification_expires_at: string | null;
      reconfirm_requested_at: string | null;
    };
    assert.deepEqual({ ...clearedByOldLink }, {
      status: 'unsubscribed',
      verification_code_hash: null,
      verification_token_hash: null,
      verification_expires_at: null,
      reconfirm_requested_at: null,
    });
    const refusedVerifyAfterOldUnsub = await callJson('POST', '/api/newsletter/verify', {
      email: raceUnsubEmail,
      token: raceToken1,
    });
    assert.equal(refusedVerifyAfterOldUnsub.status, 400);
    assert.equal(refusedVerifyAfterOldUnsub.body.code, 'NO_PENDING_VERIFICATION');

    // Admin unsubscribe on an already-unsubscribed row with a waiting confirmation also clears it and blocks verify.
    await dbMod.default
      .prepare('UPDATE newsletter_subscribers SET verification_sent_at = NULL WHERE id = ?')
      .run(raceUnsubId);
    const thirdSend = await callJson(
      'POST',
      `/api/admin/newsletter/subscribers/${raceUnsubId}/send-confirmation`,
      { requestedByPerson: true },
      'admin'
    );
    assert.equal(thirdSend.status, 202);
    const raceToken2 = String(sentPayloads[sentPayloads.length - 1].text || '').match(/nl_verify=([a-f0-9]+)/i)?.[1];
    assert.ok(raceToken2, 'Expected verification token link in third reconfirmation email');

    const adminUnsubRes = await callJson(
      'PATCH',
      `/api/admin/newsletter/subscribers/${raceUnsubId}`,
      { status: 'unsubscribed' },
      'admin'
    );
    assert.equal(adminUnsubRes.status, 200);
    assert.equal((adminUnsubRes.body.subscriber as { reconfirm_requested_at: string | null }).reconfirm_requested_at, null);
    const afterAdminUnsub = (await dbMod.default
      .prepare(
        `SELECT status, verification_code_hash, verification_token_hash, verification_expires_at, reconfirm_requested_at
         FROM newsletter_subscribers WHERE id = ?`
      )
      .get(raceUnsubId)) as {
      status: string;
      verification_code_hash: string | null;
      verification_token_hash: string | null;
      verification_expires_at: string | null;
      reconfirm_requested_at: string | null;
    };
    assert.deepEqual({ ...afterAdminUnsub }, {
      status: 'unsubscribed',
      verification_code_hash: null,
      verification_token_hash: null,
      verification_expires_at: null,
      reconfirm_requested_at: null,
    });
    const refusedVerifyAfterAdminUnsub = await callJson('POST', '/api/newsletter/verify', {
      email: raceUnsubEmail,
      token: raceToken2,
    });
    assert.equal(refusedVerifyAfterAdminUnsub.status, 400);
    assert.equal(refusedVerifyAfterAdminUnsub.body.code, 'NO_PENDING_VERIFICATION');
  });

  it('MV6: keeps the row unsubscribed when confirm and unsubscribe race in either order', async (t) => {
    const [{ registerNewsletterRoutes }, { createNewsletterSupport }, cryptoMod] =
      await Promise.all([
        import('../../server/routes/newsletterRoutes.js'),
        import('../../server/routes/newsletterSupport.js'),
        import('node:crypto'),
      ]);

    const prevResendKey = process.env.RESEND_API_KEY;
    const prevWebhookUrl = process.env.NEWSLETTER_WEBHOOK_URL;
    delete process.env.RESEND_API_KEY;
    process.env.NEWSLETTER_WEBHOOK_URL = 'https://hooks.slack.com/services/T1/B2/C3';

    const webhookCalls: Array<{ event?: string; email?: string }> = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      try {
        webhookCalls.push(JSON.parse(String(init?.body || '{}')) as { event?: string; email?: string });
      } catch {
        webhookCalls.push({});
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const localBuckets = new Map<string, unknown>();
    const support = createNewsletterSupport({
      options: { newsletterFetchImpl: fakeFetch },
      checkRateLimit: () => ({ allowed: true, remaining: 99, retryAfterSec: 0 }),
      isDevOtpPreviewAllowed: () => false,
      rateBuckets: localBuckets,
    });

    const isolatedApp = express();
    isolatedApp.use(express.json());
    const isolatedRouter = express.Router();
    registerNewsletterRoutes(isolatedRouter, {
      checkRateLimit: () => ({ allowed: true, remaining: 99, retryAfterSec: 0 }),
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
      newsletterSupport: support,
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

    const mutableDb = dbMod.default as unknown as {
      prepare: (sql: string) => {
        get: (...args: unknown[]) => Promise<unknown>;
        all: (...args: unknown[]) => Promise<unknown[]>;
        run: (...args: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
      };
      transaction: <T>(fn: (tx: typeof dbMod.default) => Promise<T>) => Promise<T>;
    };
    const origPrepare = mutableDb.prepare.bind(mutableDb);
    const origTransaction = mutableDb.transaction.bind(mutableDb);
    let inTxDepth = 0;
    let onVerifyUpdate: (() => Promise<void>) | null = null;
    let onUnsubStart: (() => Promise<void>) | null = null;
    let countUnsubUpdates = false;
    let unsubUpdateCount = 0;

    mutableDb.transaction = (async (fn: (tx: typeof dbMod.default) => Promise<unknown>) => {
      if (onUnsubStart) {
        const hook = onUnsubStart;
        onUnsubStart = null;
        await hook();
      }
      inTxDepth += 1;
      try {
        return await origTransaction(fn);
      } finally {
        inTxDepth -= 1;
      }
    }) as typeof mutableDb.transaction;

    mutableDb.prepare = (sql: string) => {
      const stmt = origPrepare(sql);
      if (countUnsubUpdates && inTxDepth > 0 && /UPDATE\s+newsletter_subscribers/i.test(sql)) {
        unsubUpdateCount += 1;
      }
      if (onVerifyUpdate && /SET\s+status\s*=\s*'subscribed'/i.test(sql)) {
        return {
          ...stmt,
          run: async (...args: unknown[]) => {
            const hook = onVerifyUpdate;
            onVerifyUpdate = null;
            if (hook) await hook();
            return stmt.run(...args);
          },
        };
      }
      return stmt;
    };

    const unsubFirstEmail = 'mv6-unsub-first@example.com';
    const confirmFirstEmail = 'mv6-confirm-first@example.com';
    const parallelEmail = 'mv6-parallel@example.com';
    const unsubSecret = nlNotifyMod.resolveNewsletterUnsubSecret(process.env);

    t.after(async () => {
      mutableDb.prepare = origPrepare;
      mutableDb.transaction = origTransaction;
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevWebhookUrl === undefined) delete process.env.NEWSLETTER_WEBHOOK_URL;
      else process.env.NEWSLETTER_WEBHOOK_URL = prevWebhookUrl;
      for (const email of [unsubFirstEmail, confirmFirstEmail, parallelEmail]) {
        await origPrepare('DELETE FROM newsletter_subscribers WHERE email = ?').run(email);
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

    const seedWaitingUnsub = async (email: string) => {
      const code = '654321';
      const token = cryptoMod.randomBytes(24).toString('hex');
      const expiresIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      await origPrepare(
        `INSERT INTO newsletter_subscribers (
           email, lang, source, status, consent_at, verified_at, unsubscribed_at,
           reconfirm_requested_at, verification_code_hash, verification_token_hash,
           verification_expires_at, verification_sent_at, verification_fail_count
         ) VALUES (?, 'ko', 'site_footer', 'unsubscribed', '2026-01-01 00:00:00',
                   '2026-01-01 00:00:00', '2026-01-05 00:00:00', '2026-02-01T00:00:00.000Z',
                   ?, ?, ?, NULL, 0)`
      ).run(
        email,
        support.hashNewsletterSecret(email, code),
        support.hashNewsletterSecret(email, token),
        expiresIso
      );
      return { code, token, sig: nlNotifyMod.signNewsletterUnsubscribe(email, unsubSecret) };
    };

    const readState = async (email: string) =>
      (await origPrepare(
        `SELECT status, unsubscribed_at, verification_code_hash, verification_token_hash,
                verification_expires_at, reconfirm_requested_at
         FROM newsletter_subscribers WHERE email = ?`
      ).get(email)) as {
        status: string;
        unsubscribed_at: string | null;
        verification_code_hash: string | null;
        verification_token_hash: string | null;
        verification_expires_at: string | null;
        reconfirm_requested_at: string | null;
      };

    const unsubNoticeCount = (email: string) =>
      webhookCalls.filter((c) => c.event === 'newsletter.unsubscribed' && c.email === email).length;

    // 1. Unsubscribe finishes with 200 while confirm is paused between SELECT and UPDATE.
    const s1 = await seedWaitingUnsub(unsubFirstEmail);
    const unsubResults1: Array<{ status: number; body: Record<string, unknown> }> = [];
    onVerifyUpdate = async () => {
      countUnsubUpdates = true;
      unsubUpdateCount = 0;
      try {
        unsubResults1.push(
          await postJson('/api/newsletter/unsubscribe', {
            email: unsubFirstEmail,
            sig: s1.sig,
          })
        );
      } finally {
        countUnsubUpdates = false;
      }
    };
    const verifyRes1 = await postJson('/api/newsletter/verify', {
      email: unsubFirstEmail,
      code: s1.code,
    });
    const unsubRes1 = unsubResults1[0];
    assert.ok(unsubRes1);
    assert.equal(unsubRes1.status, 200);
    assert.deepEqual(unsubRes1.body, { ok: true, status: 'unsubscribed' });
    assert.equal(unsubUpdateCount, 1);
    assert.equal(verifyRes1.status, 400);
    assert.equal(verifyRes1.body.code, 'NO_PENDING_VERIFICATION');
    assert.deepEqual({ ...(await readState(unsubFirstEmail)) }, {
      status: 'unsubscribed',
      unsubscribed_at: '2026-01-05 00:00:00',
      verification_code_hash: null,
      verification_token_hash: null,
      verification_expires_at: null,
      reconfirm_requested_at: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(unsubNoticeCount(unsubFirstEmail), 0);

    // 2. Confirm finishes with 200 first while unsubscribe is in flight; unsubscribe answers 200 later.
    const s2 = await seedWaitingUnsub(confirmFirstEmail);
    let resolveConfirmDone!: () => void;
    const confirmDone = new Promise<void>((resolve) => {
      resolveConfirmDone = resolve;
    });
    const order: string[] = [];
    countUnsubUpdates = true;
    unsubUpdateCount = 0;
    onUnsubStart = async () => {
      await confirmDone;
    };
    const unsubPromise2 = postJson('/api/newsletter/unsubscribe', {
      email: confirmFirstEmail,
      sig: s2.sig,
    }).then((r) => {
      order.push('unsub');
      return r;
    });
    const verifyPromise2 = postJson('/api/newsletter/verify', {
      email: confirmFirstEmail,
      code: s2.code,
    })
      .then((r) => {
        order.push('confirm');
        return r;
      })
      .finally(resolveConfirmDone);
    const [verifyRes2, unsubRes2] = await Promise.all([verifyPromise2, unsubPromise2]);
    countUnsubUpdates = false;
    assert.deepEqual(order, ['confirm', 'unsub']);
    assert.equal(verifyRes2.status, 200);
    assert.equal(verifyRes2.body.status, 'subscribed');
    assert.equal(unsubRes2.status, 200);
    assert.deepEqual(unsubRes2.body, { ok: true, status: 'unsubscribed' });
    assert.equal(unsubUpdateCount, 1);
    const state2 = await readState(confirmFirstEmail);
    assert.equal(state2.status, 'unsubscribed');
    assert.ok(state2.unsubscribed_at && state2.unsubscribed_at !== '2026-01-05 00:00:00');
    assert.equal(state2.verification_code_hash, null);
    assert.equal(state2.verification_token_hash, null);
    assert.equal(state2.verification_expires_at, null);
    assert.equal(state2.reconfirm_requested_at, null);
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(unsubNoticeCount(confirmFirstEmail), 1);

    // 3. Unhooked concurrent confirm and unsubscribe always end unsubscribed with no waiting code.
    const s3 = await seedWaitingUnsub(parallelEmail);
    const [verifyRes3, unsubRes3] = await Promise.all([
      postJson('/api/newsletter/verify', { email: parallelEmail, token: s3.token }),
      postJson('/api/newsletter/unsubscribe', { email: parallelEmail, sig: s3.sig }),
    ]);
    assert.equal(unsubRes3.status, 200);
    assert.deepEqual(unsubRes3.body, { ok: true, status: 'unsubscribed' });
    assert.ok(verifyRes3.status === 200 || verifyRes3.status === 400);
    const state3 = await readState(parallelEmail);
    assert.equal(state3.status, 'unsubscribed');
    assert.ok(state3.unsubscribed_at);
    assert.equal(state3.verification_code_hash, null);
    assert.equal(state3.verification_token_hash, null);
    assert.equal(state3.verification_expires_at, null);
    assert.equal(state3.reconfirm_requested_at, null);
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(unsubNoticeCount(parallelEmail), verifyRes3.status === 200 ? 1 : 0);
  });
});
