import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { beforeEach, describe, it } from 'node:test';
import { dispatchNewsletterNotifications } from '../../server/newsletterNotifications.js';
import {
  createWorkerHandler,
  resetWorkerRateLimitsForTests,
  resolveSafeHttpsUrl,
} from '../../worker/index.js';

interface RecordedFetch {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

function createWaitUntilCollector() {
  const pending: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil(promise: Promise<unknown>) {
        pending.push(Promise.resolve(promise));
      },
    },
    async flush() {
      await Promise.allSettled(pending);
    },
  };
}

function createFakeD1() {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    prepare(sql: string) {
      const query = db.prepare(sql);
      let args: SQLInputValue[] = [];
      return {
        bind(...params: SQLInputValue[]) {
          args = params;
          return this;
        },
        async first() { return query.get(...args); },
        async run() { return { success: true, meta: query.run(...args) }; },
      };
    },
  };
}

function newsletterPost(action: string, body: object) {
  return new Request('https://ainvtry.com/api/newsletter/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

function createFakeKv() {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string, type?: string) {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function extractCodeAndLinkFromResendBody(bodyJson: string): { code: string; token: string } {
  const parsed = JSON.parse(bodyJson) as { text?: string; html?: string; subject?: string };
  const codeMatch = String(parsed.subject || parsed.text || '').match(/\b(\d{6})\b/);
  const tokenMatch = String(parsed.text || parsed.html || '').match(/nl_verify=([^&\s"']+)/);
  assert.ok(codeMatch?.[1], `Could not find 6-digit code in Resend email: ${bodyJson}`);
  assert.ok(tokenMatch?.[1], `Could not find nl_verify token in Resend email: ${bodyJson}`);
  return {
    code: codeMatch[1],
    token: decodeURIComponent(tokenMatch[1]),
  };
}

describe('Cloudflare Worker Edge Newsletter Double Opt-In API (worker/index.js)', () => {
  beforeEach(() => {
    resetWorkerRateLimitsForTests();
  });

  it('enforces strict CORS preflight with null 204 body and reports accurate health readiness', async () => {
    const worker = createWorkerHandler(async () => makeJsonResponse({ ok: true }));

    const allowed = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'OPTIONS',
        headers: { Origin: 'https://ainvtry.com' },
      }),
      {}
    );
    assert.equal(allowed.status, 204);
    assert.equal(await allowed.text(), '');
    assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), 'https://ainvtry.com');

    const mockToken = ['stub', 'never', 'echoed'].join('-');
    const health = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/health'),
      {
        RESEND_API_KEY: mockToken,
        NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3',
      }
    );
    const rawText = await health.text();
    assert.ok(!rawText.includes(mockToken));
    const json = JSON.parse(rawText) as Record<string, unknown>;
    assert.equal(json.ok, true);
    assert.equal(json.verificationRequired, true);
    assert.equal(json.storage, 'edge_hmac');
    assert.equal(json.emailConfigured, true);
    assert.equal(json.webhookConfigured, true);
  });

  it('validates inputs, rejects oversized payloads, drops honeypot bots, and enforces SSRF checks', async () => {
    assert.equal(resolveSafeHttpsUrl('http://hooks.slack.com/x'), null);
    assert.equal(resolveSafeHttpsUrl('https://127.0.0.1/hook'), null);
    assert.equal(resolveSafeHttpsUrl('https://169.254.169.254/latest/meta-data/'), null);
    assert.ok(resolveSafeHttpsUrl('https://hooks.slack.com/services/T/B/X'));

    const calls: RecordedFetch[] = [];
    const worker = createWorkerHandler(async (url, init) => {
      calls.push({
        url: String(url),
        method: String(init?.method || 'GET'),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: String(init?.body || ''),
      });
      return makeJsonResponse({ ok: true, status: 'pending_verification' }, 202);
    });

    const badEmail = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({ email: 'bad\r\nBcc:x@y.com', consent: true }),
      }),
      {}
    );
    assert.equal(badEmail.status, 400);

    const oversized = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.11' },
        body: JSON.stringify({ email: 'a@b.com', consent: true, pad: 'x'.repeat(9000) }),
      }),
      {}
    );
    assert.equal(oversized.status, 413);

    const bot = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.12' },
        body: JSON.stringify({ email: 'bot@spam.test', consent: true, website: 'https://spam.test' }),
      }),
      {}
    );
    assert.equal(bot.status, 200);
    assert.equal(calls.length, 0);
  });

  for (const storage of ['d1', 'kv']) {
    it(`only resends a consented pending signup in ${storage}, without exposing status or cooldown`, async (t) => {
      const d1 = createFakeD1();
      t.after(() => d1.db.close());
      const kv = createFakeKv();
      const env = {
        RESEND_API_KEY: crypto.randomUUID(),
        ...(storage === 'd1' ? { NEWSLETTER_DB: d1 } : { NEWSLETTER_KV: kv }),
      };
      const email = 'pending@example.com';
      const key = 'newsletter:sub:' + email;
      const read = () => storage === 'd1'
        ? d1.db.prepare('SELECT * FROM newsletter_subscribers WHERE email = ?').get(email)
        : JSON.parse(kv.store.get(key) ?? 'null');
      const setState = (status: string, consent: string, sent: string | null) => {
        if (storage === 'd1') {
          d1.db.prepare('UPDATE newsletter_subscribers SET status = ?, consent_at = ?, verification_sent_at = ?')
            .run(status, consent, sent);
        } else {
          kv.store.set(key, JSON.stringify({ ...read(), status, consent_at: consent, verification_sent_at: sent }));
        }
      };
      let delivered = 0;
      const worker = createWorkerHandler(async () => {
        delivered++;
        return makeJsonResponse({ id: delivered });
      });
      const request = async (action = 'resend') => {
        resetWorkerRateLimitsForTests();
        const res = await worker.fetch(newsletterPost(action, { email, consent: true }), env);
        assert.equal(res.status, 202);
        assert.equal(res.headers.get('Retry-After'), null);
        return res.json();
      };
      const neutral = await request();
      assert.equal(neutral.status, 'pending_verification');
      assert.ok(!read());
      assert.equal(delivered, 0);
      await request('subscribe');
      const now = new Date().toISOString();
      const consent = '2026-01-01T00:00:00.000Z';
      for (const status of ['subscribed', 'unsubscribed', 'pending']) {
        setState(status, status === 'pending' ? '' : consent, status === 'pending' ? null : now);
        const before = read();
        assert.deepEqual(await request(), neutral);
        assert.deepEqual(read(), before);
        assert.equal(delivered, 1);
      }
      setState('unsubscribed', consent, null);
      await request('subscribe');
      assert.equal(read().status, 'pending');
      assert.equal(delivered, 2);
      setState('pending', consent, null);
      assert.deepEqual(await request(), neutral);
      assert.equal(read().consent_at, consent);
      assert.equal(delivered, 3);
      assert.deepEqual(await request(), neutral);
      assert.equal(delivered, 3);
    });
  }

  it('requires a recent matching signed challenge for stateless resends, even during cooldown', async (t) => {
    const now = Date.now();
    t.mock.timers.enable({ apis: ['Date'], now });
    const env = { RESEND_API_KEY: crypto.randomUUID(), NEWSLETTER_SYNC_SECRET: crypto.randomUUID() };
    const email = 'challenge@example.com';
    const mails: string[] = [];
    const worker = createWorkerHandler(async (url, init) => {
      if (String(url).endsWith('/sync-verified')) {
        return makeJsonResponse({ ok: true, status: JSON.parse(String(init?.body)).checkOnly ? 'ready' : 'subscribed' });
      }
      mails.push(String(init?.body));
      return makeJsonResponse({ id: mails.length });
    });
    const request = async (action: string, address: string, challengeToken?: string) => {
      const res = await worker.fetch(newsletterPost(action, { email: address, challengeToken, consent: true }), env);
      assert.equal(res.status, 202);
      assert.equal(res.headers.get('Retry-After'), null);
      const data = await res.json();
      assert.equal(data.status, 'pending_verification');
      return data.challengeToken;
    };
    const original = await request('subscribe', email);
    const neutral = await request('resend', email);
    await request('resend', email, original + 'x');
    await request('resend', 'other@example.com', original);
    assert.equal(mails.length, 1);
    t.mock.timers.setTime(now + 601_000);
    await request('resend', email, neutral);
    assert.equal(mails.length, 1);
    const expired = await worker.fetch(newsletterPost('verify', {
      email, code: extractCodeAndLinkFromResendBody(mails[0]!).code, challengeToken: original,
    }), env);
    assert.equal((await expired.json()).code, 'OTP_EXPIRED');
    const next = await request('resend', email, original);
    assert.equal(mails.length, 2);
    const { code } = extractCodeAndLinkFromResendBody(mails[1]!);
    const wait = createWaitUntilCollector();
    const verified = await worker.fetch(newsletterPost('verify', { email, code, challengeToken: next }), env, wait.ctx);
    assert.equal(verified.status, 200);
    await wait.flush();
    const count = mails.length;
    t.mock.timers.setTime(now + 700_000);
    await request('resend', email, next);
    t.mock.timers.setTime(now + 86_400_000);
    await request('resend', email, original);
    assert.equal(mails.length, count);
  });

  it('blocks edge mail without a usable sync secret', async () => {
    let calls = 0;
    const worker = createWorkerHandler(async () => {
      calls++;
      return makeJsonResponse({});
    });
    for (const secret of ['', '   too-short       ']) {
      const response = await worker.fetch(newsletterPost('subscribe', { email: 'edge@example.com', consent: true }),
        { RESEND_API_KEY: crypto.randomUUID(), NEWSLETTER_SYNC_SECRET: secret });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).code, 'NEWSLETTER_STORAGE_FAILED');
    }
    assert.equal(calls, 0);
  });

  it('requires successful persistence for Edge HMAC Double Opt-In via 6-digit OTP AND one-click magic link without D1/KV', async () => {
    let syncOk = false;
    const calls: RecordedFetch[] = [];
    const worker = createWorkerHandler(async (url, init) => {
      if (String(url).endsWith('/sync-verified') && JSON.parse(String(init?.body)).checkOnly) {
        return makeJsonResponse({ ok: true, status: 'ready' });
      }
      calls.push({
        url: String(url),
        method: String(init?.method || 'GET'),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: String(init?.body || ''),
      });
      if (String(url).endsWith('/sync-verified')) {
        return makeJsonResponse({ ok: syncOk, status: syncOk ? 'subscribed' : 'failed' });
      }
      return makeJsonResponse({ id: 'resend_ok' }, 200);
    });

    const env = {
      RESEND_API_KEY: ['stub', 'edge', 'resend'].join('-'),
      NEWSLETTER_SYNC_SECRET: 'test-only-sync-secret',
      NEWSLETTER_NOTIFY_EMAIL: 'raymond@ainvtry.com',
      NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3',
      NEWSLETTER_WEBHOOK_SECRET: ['stub', 'hook', '999'].join('-'),
    };

    const subRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.21' },
        body: JSON.stringify({ email: 'MEMBER@Example.com', consent: true, lang: 'ko', source: 'site_about' }),
      }),
      env
    );
    assert.equal(subRes.status, 202);
    const subBody = (await subRes.json()) as {
      ok: boolean;
      status: string;
      storage: string;
      challengeToken: string;
    };
    assert.equal(subBody.ok, true);
    assert.equal(subBody.status, 'pending_verification');
    assert.equal(subBody.storage, 'edge_hmac');
    assert.ok(subBody.challengeToken.startsWith('nlc1.'));

    // Extract code & one-click token from the actual verification email sent to Resend
    assert.equal(calls.length, 1);
    const { code, token } = extractCodeAndLinkFromResendBody(calls[0]!.body);
    // Challenge token MUST NOT expose plaintext 6-digit code
    assert.ok(!subBody.challengeToken.includes(code));

    // Wrong code is rejected
    const badVerify = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.21' },
        body: JSON.stringify({
          email: 'member@example.com',
          code: code === '000000' ? '111111' : '000000',
          challengeToken: subBody.challengeToken,
        }),
      }),
      env
    );
    assert.equal(badVerify.status, 400);

    // Tampered challenge token is rejected
    const tampered = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.21' },
        body: JSON.stringify({
          email: 'member@example.com',
          code,
          challengeToken: `${subBody.challengeToken.slice(0, -4)}ffff`,
        }),
      }),
      env
    );
    assert.equal(tampered.status, 400);

    const verify = () => newsletterPost('verify', {
      email: 'member@example.com', code, challengeToken: subBody.challengeToken,
    });
    assert.equal((await worker.fetch(verify(), { ...env, NEWSLETTER_SYNC_SECRET: '' })).status, 503);
    assert.equal((await worker.fetch(verify(), env)).status, 503);
    assert.equal(calls.length, 2);
    syncOk = true;

    // Correct code succeeds & triggers Welcome + Founder Alert + Webhook
    const wait = createWaitUntilCollector();
    const okVerify = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.21' },
        body: JSON.stringify({
          email: 'member@example.com',
          code,
          challengeToken: subBody.challengeToken,
        }),
      }),
      env,
      wait.ctx
    );
    await wait.flush();
    assert.equal(okVerify.status, 200);
    const okBody = (await okVerify.json()) as { ok: boolean; status: string; verified: boolean };
    assert.equal(okBody.ok, true);
    assert.equal(okBody.status, 'subscribed');
    assert.equal(okBody.verified, true);

    const resendCalls = calls.filter((c) => c.url === 'https://api.resend.com/emails');
    assert.equal(resendCalls.length, 3); // 1 verification + 1 welcome + 1 founder alert
    const welcomePayload = JSON.parse(resendCalls[1]!.body) as {
      text: string;
      headers?: Record<string, string>;
    };
    assert.equal(welcomePayload.headers?.['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.match(String(welcomePayload.headers?.['List-Unsubscribe'] || ''), /sig=[a-f0-9]{64}>/i);
    assert.match(welcomePayload.text, /nl_unsubscribe=1&email=.*&sig=[a-f0-9]{64}/i);
    const webhookCalls = calls.filter((c) => c.url.includes('hooks.slack.com'));
    assert.equal(webhookCalls.length, 1);
    assert.equal(webhookCalls[0]?.headers['x-ainvtry-webhook-secret'], 'stub-hook-999');

    // Replaying the same one-click link token returns idempotent already_subscribed without re-sending emails
    const replayRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.21' },
        body: JSON.stringify({ email: 'member@example.com', token }),
      }),
      env
    );
    assert.equal(replayRes.status, 200);
    assert.equal(((await replayRes.json()) as { status: string }).status, 'already_subscribed');
    assert.equal(calls.filter((c) => c.url === 'https://api.resend.com/emails').length, 3);
  });

  it('completes D1 Double Opt-In lifecycle and blocks unverified setup when RESEND_API_KEY is missing', async (t) => {
    const d1 = createFakeD1();
    t.after(() => d1.db.close());
    const calls: RecordedFetch[] = [];
    const worker = createWorkerHandler(async (url, init) => {
      calls.push({
        url: String(url),
        method: String(init?.method || 'GET'),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: String(init?.body || ''),
      });
      return makeJsonResponse({ id: 'ok' }, 200);
    });

    // Fail-closed 503 if D1 bound without RESEND_API_KEY
    const noKeyRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.31' },
        body: JSON.stringify({ email: 'd1user@ainvtry.com', consent: true }),
      }),
      { NEWSLETTER_DB: d1 }
    );
    assert.equal(noKeyRes.status, 503);
    assert.equal(((await noKeyRes.json()) as { code: string }).code, 'EMAIL_DELIVERY_NOT_CONFIGURED');

    const env = {
      NEWSLETTER_DB: d1,
      RESEND_API_KEY: ['stub', 'd1', 'mail'].join('-'),
    };
    const subRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.32' },
        body: JSON.stringify({ email: 'd1user@ainvtry.com', consent: true, lang: 'en', source: 'site_footer' }),
      }),
      env
    );
    assert.equal(subRes.status, 202);
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers').get()?.status, 'pending');

    const { code } = extractCodeAndLinkFromResendBody(calls[0]!.body);
    const wait = createWaitUntilCollector();
    const verRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.32' },
        body: JSON.stringify({ email: 'd1user@ainvtry.com', code }),
      }),
      env,
      wait.ctx
    );
    await wait.flush();
    assert.equal(verRes.status, 200);
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers').get()?.status, 'subscribed');
  });

  it('does not notify on upstream unsubscribe failure', async () => {
    const calls: string[] = [];
    const worker = createWorkerHandler(async (url) => {
      calls.push(String(url));
      return makeJsonResponse({ ok: false }, 429);
    });
    const wait = createWaitUntilCollector();
    const response = await worker.fetch(newsletterPost('unsubscribe', { email: 'user@example.com' }),
      { NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3' }, wait.ctx);
    await wait.flush();
    assert.equal(calls.length, 1);
    assert.equal(response.status, 429);
    assert.equal((await response.json()).ok, false);
  });

  it('requires a valid signed link or upstream session check for edge unsubscribe and supports RFC 8058 One-Click', async (t) => {
    const d1 = createFakeD1();
    t.after(() => d1.db.close());
    const email = 'edge-unsub@example.com';
    const unknownEmail = 'edge-unknown@example.com';
    const secret = 'worker-unsub-signing-secret-1234';
    const sign = (addr: string, purpose = 'newsletter_unsubscribe') =>
      crypto
        .createHmac('sha256', secret)
        .update(`ainvtry-nl-unsub-v2:${purpose}:${addr}`)
        .digest('hex');

    d1.db.exec(`
      CREATE TABLE IF NOT EXISTS newsletter_subscribers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        lang TEXT NOT NULL DEFAULT 'ko',
        source TEXT NOT NULL DEFAULT 'site_about',
        status TEXT NOT NULL DEFAULT 'pending',
        consent_at TEXT NOT NULL DEFAULT (datetime('now')),
        verified_at TEXT DEFAULT NULL,
        verification_code_hash TEXT DEFAULT NULL,
        verification_token_hash TEXT DEFAULT NULL,
        verification_expires_at TEXT DEFAULT NULL,
        verification_sent_at TEXT DEFAULT NULL,
        verification_fail_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        unsubscribed_at TEXT DEFAULT NULL
      );
    `);
    d1.db
      .prepare("INSERT INTO newsletter_subscribers (email, lang, status) VALUES (?, 'ko', 'subscribed')")
      .run(email);

    const calls: RecordedFetch[] = [];
    const worker = createWorkerHandler(async (url, init) => {
      calls.push({
        url: String(url),
        method: String(init?.method || 'GET'),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: String(init?.body || ''),
      });
      if (String(url).includes('/api/newsletter/unsubscribe')) {
        const headers = new Headers(init?.headers);
        const hasAuth = Boolean(headers.get('authorization'));
        if (hasAuth && !headers.has('x-newsletter-notify-handled')) {
          await dispatchNewsletterNotifications({ type: 'unsubscribed', email, storage: 'express' },
            { NEWSLETTER_WEBHOOK_URL: d1Env.NEWSLETTER_WEBHOOK_URL }, async (target, options) => {
              calls.push({ url: String(target), method: 'POST', headers: {}, body: String(options?.body) });
              return makeJsonResponse({ ok: true });
            });
        }
        return makeJsonResponse(
          hasAuth ? { ok: true, status: 'unsubscribed' } : { ok: true, status: 'link_required' },
          200
        );
      }
      return makeJsonResponse({ id: 'resend_ok' }, 200);
    });

    const d1Env = {
      NEWSLETTER_DB: d1,
      NEWSLETTER_UNSUBSCRIBE_SECRET: secret,
      RESEND_API_KEY: ['stub', 'edge', 'unsub'].join('-'),
      NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3',
    };

    // 1. Unauthenticated email-only request returns identical neutral 202 and sends mail only to subscriber
    const wait1 = createWaitUntilCollector();
    const unkRes = await worker.fetch(newsletterPost('unsubscribe', { email: unknownEmail }), d1Env, wait1.ctx);
    const subRes = await worker.fetch(newsletterPost('unsubscribe', { email }), d1Env, wait1.ctx);
    await wait1.flush();
    assert.equal(unkRes.status, 202);
    assert.equal(subRes.status, 202);
    const unkJson = (await unkRes.json()) as { message?: string };
    assert.deepEqual(await subRes.json(), unkJson);
    assert.equal(
      unkJson.message,
      '요청을 받았어요. 이 주소로 소식을 받고 있다면 확인 메일이 갑니다. 몇 분 안에 오지 않으면 다시 눌러 주세요.'
    );
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers WHERE email = ?').get(email)?.status, 'subscribed');
    assert.equal(calls.filter((c) => c.url.includes('hooks.slack.com')).length, 0);
    const confirmMail = calls.find((c) => c.url === 'https://api.resend.com/emails');
    assert.ok(confirmMail, 'Expected confirmation email for active subscriber');
    const confirmBody = JSON.parse(confirmMail.body) as {
      to: string[];
      text: string;
      headers?: Record<string, string>;
    };
    assert.deepEqual(confirmBody.to, [email]);
    assert.equal(confirmBody.headers?.['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.ok(confirmBody.text.includes(`sig=${sign(email)}`));

    // 2. Invalid / wrong-purpose signature returns 401 without mutating D1
    const badSigRes = await worker.fetch(
      newsletterPost('unsubscribe', { email, sig: sign(email, 'other_purpose') }),
      d1Env
    );
    assert.equal(badSigRes.status, 401);
    assert.equal(((await badSigRes.json()) as { code: string }).code, 'INVALID_UNSUBSCRIBE_SIGNATURE');
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers WHERE email = ?').get(email)?.status, 'subscribed');

    // 3. Valid RFC 8058 One-Click POST unsubscribes, mirrors sig to upstream, and fires webhook once
    const wait2 = createWaitUntilCollector();
    const oneClickRes = await worker.fetch(
      new Request(`https://ainvtry.com/api/newsletter/unsubscribe?email=${encodeURIComponent(email)}&sig=${sign(email)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      }),
      d1Env,
      wait2.ctx
    );
    await wait2.flush();
    assert.equal(oneClickRes.status, 200);
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers WHERE email = ?').get(email)?.status, 'unsubscribed');
    const mirrorCall = calls.find((c) => c.url.includes('/api/newsletter/unsubscribe'));
    assert.ok(mirrorCall);
    assert.equal((JSON.parse(mirrorCall.body) as { sig?: string }).sig, sign(email));
    assert.equal(calls.filter((c) => c.url.includes('hooks.slack.com')).length, 1);

    // 3b. Multipart/form-data One-Click POST is accepted on D1 worker
    d1.db.prepare("UPDATE newsletter_subscribers SET status = 'subscribed' WHERE email = ?").run(email);
    const wait2b = createWaitUntilCollector();
    const multiForm = new FormData();
    multiForm.set('List-Unsubscribe', 'One-Click');
    const multipartRes = await worker.fetch(
      new Request(`https://ainvtry.com/api/newsletter/unsubscribe?email=${encodeURIComponent(email)}&sig=${sign(email)}`, {
        method: 'POST',
        body: multiForm,
      }),
      d1Env,
      wait2b.ctx
    );
    await wait2b.flush();
    assert.equal(multipartRes.status, 200);
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers WHERE email = ?').get(email)?.status, 'unsubscribed');
    assert.equal(calls.filter((c) => c.url.includes('hooks.slack.com')).length, 2);

    // 4. Without D1/KV: Authorization header is forwarded to upstream Express and webhook fires only on unsubscribed
    const wait3 = createWaitUntilCollector();
    const authRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer member-session-token',
        },
        body: JSON.stringify({ email }),
      }),
      { NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3' },
      wait3.ctx
    );
    await wait3.flush();
    assert.equal(authRes.status, 200);
    assert.equal(((await authRes.json()) as { status: string }).status, 'unsubscribed');
    assert.equal(calls.at(-2)?.headers.authorization, 'Bearer member-session-token');
    assert.equal(calls.at(-2)?.headers['x-newsletter-notify-handled'], undefined);
    assert.equal(calls.filter((c) => c.url.includes('hooks.slack.com')).length, 3);

    // 5. Without D1/KV and no auth: neutral confirmation_requested does NOT fire webhook
    const wait4 = createWaitUntilCollector();
    const neutralWorker = createWorkerHandler(async (url) => {
      if (String(url).includes('/api/newsletter/unsubscribe')) {
        return makeJsonResponse({ ok: true, status: 'confirmation_requested' }, 202);
      }
      throw new Error(`Unexpected call: ${url}`);
    });
    const neutralRes = await neutralWorker.fetch(
      newsletterPost('unsubscribe', { email }),
      { NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3' },
      wait4.ctx
    );
    await wait4.flush();
    assert.equal(neutralRes.status, 202);
    assert.equal(((await neutralRes.json()) as { status: string }).status, 'confirmation_requested');

    // 6. Without D1/KV, worker does NOT verify signatures locally even when a secret is set; it forwards and returns server's 401/200 verbatim
    let upstreamStatus = 401;
    let upstreamForwardedSig = '';
    const proxyOnlyWorker = createWorkerHandler(async (url, init) => {
      if (String(url).includes('/api/newsletter/unsubscribe')) {
        upstreamForwardedSig = String((JSON.parse(String(init?.body || '{}')) as { sig?: string }).sig || '');
        return makeJsonResponse(
          upstreamStatus === 401
            ? { ok: false, code: 'INVALID_UNSUBSCRIBE_SIGNATURE' }
            : { ok: true, status: 'unsubscribed' },
          upstreamStatus
        );
      }
      throw new Error(`Unexpected call: ${url}`);
    });
    const wrongWorkerSecretEnv = {
      NEWSLETTER_UNSUBSCRIBE_SECRET: 'different-worker-secret-not-server',
    };
    const forwarded401 = await proxyOnlyWorker.fetch(
      newsletterPost('unsubscribe', { email, sig: 'a'.repeat(64) }),
      wrongWorkerSecretEnv
    );
    assert.equal(forwarded401.status, 401);
    assert.equal(upstreamForwardedSig, 'a'.repeat(64));

    upstreamStatus = 200;
    const forwarded200 = await proxyOnlyWorker.fetch(
      newsletterPost('unsubscribe', { email, sig: sign(email) }),
      wrongWorkerSecretEnv
    );
    assert.equal(forwarded200.status, 200);
    assert.equal(upstreamForwardedSig, sign(email));
  });

  it('rejects stale D1 verification when a new challenge replaces the original', async (t) => {
    const d1 = createFakeD1();
    t.after(() => d1.db.close());
    const email = 'race@example.com';
    const env = { NEWSLETTER_DB: d1, RESEND_API_KEY: crypto.randomUUID() };
    let code = '';
    const worker = createWorkerHandler(async (_, init) => {
      code = extractCodeAndLinkFromResendBody(String(init?.body)).code;
      return makeJsonResponse({});
    });
    assert.equal((await worker.fetch(newsletterPost('subscribe', { email, consent: true }), env)).status, 202);
    const prepare = d1.prepare;
    d1.prepare = (sql) => {
      if (sql.includes("SET status = 'subscribed'")) {
        d1.db.exec("UPDATE newsletter_subscribers SET verification_token_hash = 'replacement'");
      }
      return prepare(sql);
    };
    assert.equal((await worker.fetch(newsletterPost('verify', { email, code }), env)).status, 400);
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers').get()?.status, 'pending');
  });

  it('stores D1 challenges before delivery and clears failed deliveries for retry', async (t) => {
    const d1 = createFakeD1();
    t.after(() => d1.db.close());
    const env = { NEWSLETTER_DB: d1, RESEND_API_KEY: crypto.randomUUID() };
    const subscribe = () => newsletterPost('subscribe', { email: 'mail@example.com', consent: true });
    let sent = 0;
    const worker = createWorkerHandler(async () => {
      if (d1.db.prepare('SELECT verification_code_hash FROM newsletter_subscribers').get()?.verification_code_hash) sent++;
      return makeJsonResponse({}, 500);
    });
    assert.equal((await worker.fetch(subscribe(), env)).status, 502);
    assert.equal(sent, 1);
    const row = d1.db.prepare('SELECT * FROM newsletter_subscribers').get();
    assert.equal(row?.verification_code_hash, null);
    assert.equal(row?.verification_token_hash, null);
    d1.db.exec("CREATE TRIGGER fail BEFORE UPDATE ON newsletter_subscribers BEGIN SELECT RAISE(ABORT, 'failed'); END");
    assert.equal((await worker.fetch(subscribe(), env)).status, 503);
    assert.equal(sent, 1);
  });

  it('restores unsubscribe status after failed delivery and preserves 502 if cleanup fails', async (t) => {
    const d1 = createFakeD1();
    t.after(() => d1.db.close());
    const env = { NEWSLETTER_DB: d1, RESEND_API_KEY: crypto.randomUUID() };
    const worker = createWorkerHandler(async () => makeJsonResponse({}, 500));
    const subscribe = () => worker.fetch(newsletterPost('subscribe', { email: 'retry@example.com', consent: true }), env);
    assert.equal((await subscribe()).status, 502);
    d1.db.exec("UPDATE newsletter_subscribers SET status = 'unsubscribed'");
    assert.equal((await subscribe()).status, 502);
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers').get()?.status, 'unsubscribed');
    d1.db.exec(`CREATE TRIGGER fail_cleanup BEFORE UPDATE ON newsletter_subscribers
      WHEN NEW.verification_token_hash IS NULL BEGIN SELECT RAISE(ABORT, 'failed'); END`);
    const response = await subscribe();
    assert.equal(response.status, 502);
    assert.equal((await response.json()).code, 'EMAIL_SEND_FAILED');
  });

  it('cancels a resolved upstream response after streamed overflow', async () => {
    let canceled = false;
    const worker = createWorkerHandler(async (_, init) => {
      assert.ok(init?.body instanceof ReadableStream);
      await assert.rejects(init.body.pipeTo(new WritableStream()));
      return new Response(new ReadableStream({ cancel() { canceled = true; } }));
    });
    const response = await worker.fetch(new Request('https://ainvtry.com/api/other', {
      method: 'POST', body: new Uint8Array(10 * 1024 * 1024 + 1),
    }), {});
    assert.equal(response.status, 413);
    assert.equal(canceled, true);
  });

  it('streams API bodies with declared and actual byte limits', async () => {
    let calls = 0;
    const worker = createWorkerHandler(async (_, init) => {
      calls++;
      assert.ok(init?.body instanceof ReadableStream);
      await init.body.pipeTo(new WritableStream());
      return makeJsonResponse({});
    });
    const post = (route: string, bytes: number, length?: string) => worker.fetch(
      new Request('https://ainvtry.com/api/' + route, {
        method: 'POST', body: new Uint8Array(bytes),
        headers: length ? { 'content-length': length } : {},
      }), {});
    const mb = 1024 * 1024;
    assert.equal((await post('other', 1, String(11 * mb))).status, 413);
    assert.equal(calls, 0);
    const chunks = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(10 * mb));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    const init = { method: 'POST', body: chunks, duplex: 'half' };
    const streamed = await worker.fetch(new Request('https://ainvtry.com/api/other', init), {});
    assert.equal(streamed.status, 413);
    assert.equal((await post('other', 10 * mb)).status, 200);
    assert.equal((await post('capture-proof/verify', 11 * mb)).status, 200);
    assert.equal((await post('garments', 11 * mb)).status, 200);
    assert.equal((await post('authenticity/submissions', 11 * mb)).status, 200);
    assert.equal((await post('vton/jobs', 15 * mb + 1)).status, 413);
  });

  it('returns 503 without sending mail when KV cannot save the challenge', async () => {
    let sent = false;
    const worker = createWorkerHandler(async () => {
      sent = true;
      return makeJsonResponse({});
    });
    const kv = { ...createFakeKv(), async put() { throw new Error('write failed'); } };
    const res = await worker.fetch(newsletterPost('subscribe', { email: 'write@example.com', consent: true }),
      { NEWSLETTER_KV: kv, RESEND_API_KEY: crypto.randomUUID() });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'NEWSLETTER_STORAGE_FAILED');
    assert.equal(sent, false);
  });

  it('saves KV before delivery and invalidates failed mail for immediate retry', async () => {
    const kv = createFakeKv();
    const email = 'retry@example.com';
    const key = 'newsletter:sub:' + email;
    const env = { NEWSLETTER_KV: kv, RESEND_API_KEY: crypto.randomUUID() };
    let pending = false;
    let token = '';
    const worker = createWorkerHandler(async (_, init) => {
      if (token) return makeJsonResponse({ id: 'ok' });
      pending = Boolean((await kv.get(key, 'json'))?.verification_token_hash);
      token = extractCodeAndLinkFromResendBody(String(init?.body)).token;
      return makeJsonResponse({}, 400);
    });
    const subscribe = () => worker.fetch(newsletterPost('subscribe', { email, consent: true }), env);
    const res = await subscribe();
    assert.equal(res.status, 502);
    assert.equal((await res.json()).code, 'EMAIL_SEND_FAILED');
    assert.ok(pending);
    assert.equal((await worker.fetch(newsletterPost('verify', { email, token }), env)).status, 400);
    assert.equal((await subscribe()).status, 202);
  });

  it('completes KV Double Opt-In via one-click verification link token', async () => {
    const kv = createFakeKv();
    const calls: RecordedFetch[] = [];
    const worker = createWorkerHandler(async (url, init) => {
      calls.push({
        url: String(url),
        method: String(init?.method || 'GET'),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: String(init?.body || ''),
      });
      return makeJsonResponse({ id: 'ok' }, 200);
    });

    const env = {
      NEWSLETTER_KV: kv,
      RESEND_API_KEY: ['stub', 'kv', 'mail'].join('-'),
    };
    const subRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.41' },
        body: JSON.stringify({ email: 'kvuser@ainvtry.com', consent: true, lang: 'ko', source: 'site_hero' }),
      }),
      env
    );
    assert.equal(subRes.status, 202);
    const { token } = extractCodeAndLinkFromResendBody(calls[0]!.body);

    const wait = createWaitUntilCollector();
    const verRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.41' },
        body: JSON.stringify({ email: 'kvuser@ainvtry.com', token }),
      }),
      env,
      wait.ctx
    );
    await wait.flush();
    assert.equal(verRes.status, 200);
    const stored = JSON.parse(kv.store.get('newsletter:sub:kvuser@ainvtry.com') || '{}') as {
      status?: string;
      verified_at?: string;
    };
    assert.equal(stored.status, 'subscribed');
    assert.ok(stored.verified_at);
  });

  it('proxies subscribe & verify transparently to Render upstream with cold-start retry when RESEND_API_KEY lives on Render', async () => {
    let subAttempts = 0;
    const worker = createWorkerHandler(async (url) => {
      if (String(url).includes('/api/newsletter/subscribe')) {
        subAttempts += 1;
        if (subAttempts === 1) return new Response('Waking Up', { status: 503 });
        return makeJsonResponse(
          { ok: true, status: 'pending_verification', email: 'member@example.com', expiresInSec: 600, cooldownSec: 60 },
          202
        );
      }
      if (String(url).includes('/api/newsletter/verify')) {
        return makeJsonResponse({ ok: true, status: 'subscribed', verified: true, email: 'member@example.com' }, 200);
      }
      return makeJsonResponse({ ok: true });
    });

    const sub = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.51' },
        body: JSON.stringify({ email: 'member@example.com', consent: true }),
      }),
      {}
    );
    assert.equal(subAttempts, 2);
    assert.equal(sub.status, 202);

    const ver = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.51' },
        body: JSON.stringify({ email: 'member@example.com', code: '123456' }),
      }),
      {}
    );
    assert.equal(ver.status, 200);
    assert.equal(((await ver.json()) as { status: string }).status, 'subscribed');
  });

  it('passes non-/api/* requests directly through to Cloudflare ASSETS binding', async () => {
    let assetCalled = false;
    const worker = createWorkerHandler(async () => makeJsonResponse({ ok: true }));
    const res = await worker.fetch(new Request('https://ainvtry.com/'), {
      ASSETS: {
        async fetch() {
          assetCalled = true;
          return new Response('<html>ainvtry</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        },
      },
    });
    assert.equal(assetCalled, true);
    assert.equal(res.status, 200);
  });
});
