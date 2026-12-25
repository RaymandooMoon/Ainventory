import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { resolveSafeWebhookUrl } from '../../server/newsletterNotifications.js';
import { createWorkerHandler, resetWorkerRateLimitsForTests, resolveSafeHttpsUrl } from '../../worker/index.js';
import * as h from '../helpers/edgeWorkerHarness.ts';

const nlPost = (a: string, b: object) => h.postJson(`${h.ORIGIN}/api/newsletter/${a}`, b, { 'cf-connecting-ip': '203.0.113.1' });

describe('Newsletter API, edge guards, stream overflow & APPLE 10 leaderboard', () => {
  let api: Awaited<ReturnType<typeof h.startIsolatedApiServer>>;
  before(async () => { api = await h.startIsolatedApiServer(); });
  after(() => api.close());
  beforeEach(() => resetWorkerRateLimitsForTests());

  it('checks sync credentials before edge delivery', async (t) => {
    const secret = 'test-only-sync-secret';
    const prev = process.env.NEWSLETTER_SYNC_SECRET;
    process.env.NEWSLETTER_SYNC_SECRET = secret;
    t.after(() => {
      if (prev === undefined) delete process.env.NEWSLETTER_SYNC_SECRET;
      else process.env.NEWSLETTER_SYNC_SECRET = prev;
    });
    let sent = 0;
    const w = createWorkerHandler(async (url, init) => {
      if (String(url).endsWith('/sync-verified')) return fetch(`${api.baseUrl}/api/newsletter/sync-verified`, init);
      sent += 1;
      return h.jsonRes({ id: 'ok' });
    });
    const sub = (s: string) =>
      w.fetch(nlPost('subscribe', { email: 'probe@example.com', consent: true }), { RESEND_API_KEY: 'stub', NEWSLETTER_SYNC_SECRET: s });
    assert.equal((await sub(`${secret}-wrong`)).status, 503);
    assert.equal(sent, 0);
    assert.equal((await sub(secret)).status, 202);
    assert.equal(sent, 1);
    assert.equal(await api.db.prepare('SELECT id FROM newsletter_subscribers WHERE email = ?').get('probe@example.com'), undefined);
  });

  it('enforces SSRF checks and APPLE 10 <=100 score rejection', async () => {
    for (const [url, expected] of [
      ['http://hooks.slack.com/x', null],
      ['https://127.0.0.1/hook', null],
      ['https://169.254.169.254/latest/meta-data/', null],
      ['https://hooks.slack.com/services/T1/B2/C3', 'https://hooks.slack.com/services/T1/B2/C3'],
    ] as const) {
      assert.equal(resolveSafeWebhookUrl(url), expected, url);
      assert.equal(resolveSafeHttpsUrl(url), expected, url);
    }
    const post = (body: object) => fetch(`${api.baseUrl}/api/minigame/leaderboard`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const bad = await post({ mode: 'classic', playerName: 'T', score: 100 });
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as { code: string }).code, 'SCORE_BELOW_THRESHOLD');
    const ok = await post({ mode: 'classic', playerName: '  <b>King</b>  ', score: 101, allClear: true });
    assert.equal(ok.status, 201);
    assert.equal(((await ok.json()) as { entry: { playerName: string } }).entry.playerName, 'bKing/b');
    const list = (await (await fetch(`${api.baseUrl}/api/minigame/leaderboard`)).json()) as {
      ok: boolean;
      classic: unknown[];
      fever: unknown[];
    };
    assert.equal(list.ok, true);
    assert.ok(list.classic.length <= 5 && list.fever.length <= 5);
  });

  it('rejects stale D1 verification when a new challenge replaces the original', async (t) => {
    const d1 = h.createFakeD1();
    t.after(() => d1.db.close());
    const env = { NEWSLETTER_DB: d1, RESEND_API_KEY: 'test-mail' };
    let code = '';
    const w = createWorkerHandler(async (_, init) => {
      code = h.extractCodeAndToken(String(init?.body)).code;
      return h.jsonRes({});
    });
    assert.equal((await w.fetch(nlPost('subscribe', { email: 'race@example.com', consent: true }), env)).status, 202);
    const origPrepare = d1.prepare;
    d1.prepare = (sql: string) => {
      if (sql.includes("SET status = 'subscribed'")) d1.db.exec("UPDATE newsletter_subscribers SET verification_token_hash = 'replacement'");
      return origPrepare(sql);
    };
    assert.equal((await w.fetch(nlPost('verify', { email: 'race@example.com', code }), env)).status, 400);
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers').get()?.status, 'pending');
  });

  it('restores unsubscribe status after failed delivery and preserves 502 if cleanup fails', async (t) => {
    const d1 = h.createFakeD1();
    t.after(() => d1.db.close());
    const env = { NEWSLETTER_DB: d1, RESEND_API_KEY: 'test-mail' };
    const w = createWorkerHandler(async () => h.jsonRes({}, 500));
    const sub = () => w.fetch(nlPost('subscribe', { email: 'retry@example.com', consent: true }), env);
    assert.equal((await sub()).status, 502);
    d1.db.exec("UPDATE newsletter_subscribers SET status = 'unsubscribed'");
    assert.equal((await sub()).status, 502);
    assert.equal(d1.db.prepare('SELECT status FROM newsletter_subscribers').get()?.status, 'unsubscribed');
    d1.db.exec("CREATE TRIGGER fail_cleanup BEFORE UPDATE ON newsletter_subscribers WHEN NEW.verification_token_hash IS NULL BEGIN SELECT RAISE(ABORT, 'fail'); END");
    const r = await sub();
    assert.equal(r.status, 502);
    assert.equal(((await r.json()) as { code: string }).code, 'EMAIL_SEND_FAILED');
  });

  it('returns 503 without sending mail when KV cannot save the challenge', async () => {
    let sent = false;
    const kv = { ...h.createFakeKv(), async put() { throw new Error('write failed'); } };
    const r = await createWorkerHandler(async () => { sent = true; return h.jsonRes({}); })
      .fetch(nlPost('subscribe', { email: 'w@example.com', consent: true }), { NEWSLETTER_KV: kv, RESEND_API_KEY: 'stub' });
    assert.equal(r.status, 503);
    assert.equal(((await r.json()) as { code: string }).code, 'NEWSLETTER_STORAGE_FAILED');
    assert.equal(sent, false);
  });

  it('does not notify on upstream unsubscribe failure', async () => {
    const calls: string[] = [];
    const wait = h.createWaitUntilCollector();
    const r = await createWorkerHandler(async (u) => { calls.push(String(u)); return h.jsonRes({ ok: false }, 429); })
      .fetch(nlPost('unsubscribe', { email: 'u@example.com' }), { NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3' }, wait.ctx);
    await wait.flush();
    assert.equal(r.status, 429);
    assert.equal(((await r.json()) as { ok: boolean }).ok, false);
    assert.equal(calls.length, 1);
  });

  it('cancels a resolved upstream response after streamed overflow', async () => {
    let canceled = false;
    const r = await createWorkerHandler(async (_, init) => {
      assert.ok(init?.body instanceof ReadableStream);
      await assert.rejects(init.body.pipeTo(new WritableStream()));
      return new Response(new ReadableStream({ cancel() { canceled = true; } }));
    }).fetch(new Request(`${h.ORIGIN}/api/other`, { method: 'POST', body: new Uint8Array(10 * 1024 * 1024 + 1) }), {});
    assert.equal(r.status, 413);
    assert.equal(canceled, true);
  });

  it('enforces Express newsletter double opt-in, cooldown, input/consent checks, fail-closed 503, and admin auth/DELETE', async () => {
    const login = await fetch(`${api.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(login.status, 200);
    const adminToken = String(((await login.json()) as { token?: string }).token || '');
    assert.ok(adminToken.length > 10);

    const apiPost = (route: string, body: object) => fetch(`${api.baseUrl}/api/newsletter/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });

    const sub = await apiPost('subscribe', { email: '  Reader@Ainvtry.com ', consent: true, lang: 'ko', source: 'site_modal' });
    assert.equal(sub.status, 202);
    const subBody = (await sub.json()) as {
      ok: boolean;
      status: string;
      email: string;
      expiresInSec: number;
      cooldownSec: number;
      devPreviewCode?: string;
      devVerifyToken?: string;
    };
    assert.equal(subBody.status, 'pending_verification');
    assert.equal(subBody.email, 'reader@ainvtry.com');
    assert.equal(subBody.expiresInSec, 600);
    assert.equal(subBody.cooldownSec, 60);
    assert.match(String(subBody.devPreviewCode || ''), /^\d{6}$/);
    assert.ok((subBody.devVerifyToken || '').length >= 32);

    const cooldown = await apiPost('resend', { email: 'reader@ainvtry.com' });
    assert.equal(cooldown.status, 429);
    const cooldownBody = (await cooldown.json()) as { code: string; retryAfterSec: number };
    assert.equal(cooldownBody.code, 'RESEND_COOLDOWN');
    assert.ok(cooldownBody.retryAfterSec >= 1);

    const wrongCode = subBody.devPreviewCode === '000000' ? '111111' : '000000';
    const wrong = await apiPost('verify', { email: 'reader@ainvtry.com', code: wrongCode });
    assert.equal(wrong.status, 400);
    assert.deepEqual(
      { code: ((await wrong.clone().json()) as { code: string }).code, rem: ((await wrong.json()) as { remainingAttempts: number }).remainingAttempts },
      { code: 'INVALID_CODE', rem: 4 }
    );

    const unauthList = await fetch(`${api.baseUrl}/api/admin/newsletter/subscribers`);
    assert.equal(unauthList.status, 401);
    const pendingList = (await (await fetch(`${api.baseUrl}/api/admin/newsletter/subscribers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json()) as { total: number; activeCount: number; pendingCount: number };
    assert.equal(pendingList.total, 1);
    assert.equal(pendingList.activeCount, 0);
    assert.equal(pendingList.pendingCount, 1);

    const verified = await apiPost('verify', { email: 'reader@ainvtry.com', code: subBody.devPreviewCode });
    assert.equal(verified.status, 200);
    assert.equal(((await verified.json()) as { status: string }).status, 'subscribed');

    const dup = await apiPost('subscribe', { email: 'reader@ainvtry.com', consent: true, lang: 'en', source: 'site_about' });
    assert.equal(dup.status, 200);
    assert.equal(((await dup.json()) as { status: string }).status, 'already_subscribed');

    assert.equal((await apiPost('unsubscribe', { email: 'reader@ainvtry.com' })).status, 200);
    await api.db.prepare('UPDATE newsletter_subscribers SET verification_sent_at = NULL WHERE email = ?').run('reader@ainvtry.com');
    const resub = await apiPost('subscribe', { email: 'reader@ainvtry.com', consent: true, lang: 'ko', source: 'site_footer' });
    assert.equal(resub.status, 202);
    const resubToken = ((await resub.json()) as { devVerifyToken?: string }).devVerifyToken;
    const resubVerify = await apiPost('verify', { email: 'reader@ainvtry.com', token: resubToken });
    assert.equal(resubVerify.status, 200);
    assert.equal(((await resubVerify.json()) as { resubscribed?: boolean }).resubscribed, true);

    for (const badEmail of [
      '',
      'not-an-email',
      'bad@domain',
      'injected@example.com\r\nBcc:victim@example.com',
      "admin' OR '1'='1@example.com",
      `${'a'.repeat(250)}@example.com`,
    ]) {
      assert.equal((await apiPost('subscribe', { email: badEmail, consent: true })).status, 400, badEmail);
    }
    assert.equal((await apiPost('subscribe', { email: 'noconsent@example.com', consent: false })).status, 400);
    assert.equal((await apiPost('subscribe', { email: 'bot@spam.example', consent: true, website: 'https://spam.example' })).status, 200);

    const prevPreview = process.env.ALLOW_DEV_OTP_PREVIEW;
    delete process.env.ALLOW_DEV_OTP_PREVIEW;
    try {
      const closed = await apiPost('subscribe', { email: 'strictprod@ainvtry.com', consent: true });
      assert.equal(closed.status, 503);
      assert.equal(((await closed.json()) as { code: string }).code, 'EMAIL_DELIVERY_NOT_CONFIGURED');
    } finally {
      process.env.ALLOW_DEV_OTP_PREVIEW = prevPreview;
    }

    const listBody = (await (await fetch(`${api.baseUrl}/api/admin/newsletter/subscribers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json()) as {
      total: number;
      activeCount: number;
      pendingCount: number;
      unsubscribedCount: number;
      subscribers: Array<{ id: number; email: string; verified_at: string | null }>;
    };
    assert.equal(listBody.total, 1);
    assert.equal(listBody.activeCount, 1);
    assert.equal(listBody.pendingCount, 0);
    assert.equal(listBody.unsubscribedCount, 0);
    assert.equal(listBody.subscribers[0]?.email, 'reader@ainvtry.com');
    assert.ok(listBody.subscribers[0]?.verified_at);

    const health = (await (await fetch(`${api.baseUrl}/api/newsletter/health`)).json()) as {
      ok: boolean;
      storage: string;
      verificationRequired: boolean;
    };
    assert.deepEqual([health.ok, health.storage, health.verificationRequired], [true, 'sqlite', true]);

    const subId = listBody.subscribers[0].id;
    const patch = await fetch(`${api.baseUrl}/api/admin/newsletter/subscribers/${subId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'unsubscribed' }),
    });
    assert.equal(patch.status, 200);
    assert.equal((await fetch(`${api.baseUrl}/api/admin/newsletter/subscribers/${subId}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` },
    })).status, 200);
    assert.equal((await fetch(`${api.baseUrl}/api/admin/newsletter/subscribers/${subId}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` },
    })).status, 404);
  });

  it('escapes verification email HTML and attaches webhook secret', async () => {
    const {
      buildVerificationEmailPayload,
      dispatchNewsletterNotifications,
      escapeHtml,
      sendNewsletterVerificationEmail,
    } = await import('../../server/newsletterNotifications.js');
    assert.equal(escapeHtml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
    const payload = buildVerificationEmailPayload({
      email: 'reader@example.com',
      lang: 'ko',
      code: '482910',
      verifyUrl: 'https://ainvtry.com/?nl_verify=abc123&email=reader%40example.com',
      fromEmail: undefined,
      replyToEmail: undefined,
    });
    assert.ok(payload.subject.includes('482910'));
    assert.ok(payload.html.includes('482 910') && payload.html.includes('nl_verify=abc123'));

    const sent: Array<{ url: string; headers: Record<string, string> }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      sent.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()) });
      return h.jsonRes({ id: 'mock_1' });
    };
    const mailToken = ['stub', 'mail', 'token'].join('-');
    const hookSig = ['stub', 'hook', 'sig'].join('-');
    assert.equal((await sendNewsletterVerificationEmail(
      { email: 'reader@example.com', lang: 'ko', code: '482910', verifyUrl: 'https://ainvtry.com/?nl_verify=abc123&email=reader%40example.com' },
      { RESEND_API_KEY: mailToken },
      fakeFetch
    )).sent, true);
    const summary = await dispatchNewsletterNotifications(
      { type: 'subscribed', email: 'reader@example.com', lang: 'ko', source: 'site_about', resubscribed: false, storage: 'sqlite' },
      {
        RESEND_API_KEY: mailToken,
        NEWSLETTER_NOTIFY_EMAIL: 'raymond@ainvtry.com',
        NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3',
        NEWSLETTER_WEBHOOK_SECRET: hookSig,
      },
      fakeFetch
    );
    assert.deepEqual(summary, { welcomeSent: true, founderAlertSent: true, webhookSent: true });
    assert.equal(sent.find((r) => r.url.includes('hooks.slack.com'))?.headers['x-ainvtry-webhook-secret'], hookSig);
  });

  it('guards edge CORS preflight, health secret redaction, input/size/honeypot limits, and unusable sync secrets', async () => {
    let calls = 0;
    const w = createWorkerHandler(async () => { calls += 1; return h.jsonRes({}); });

    const preflight = await w.fetch(
      new Request(`${h.ORIGIN}/api/newsletter/subscribe`, { method: 'OPTIONS', headers: { Origin: h.ORIGIN } }),
      {}
    );
    assert.equal(preflight.status, 204);
    assert.equal(await preflight.text(), '');
    assert.equal(preflight.headers.get('access-control-allow-origin'), h.ORIGIN);

    const mockKey = ['stub', 'never', 'echoed'].join('-');
    const healthText = await (await w.fetch(
      h.getReq(`${h.ORIGIN}/api/newsletter/health`),
      { RESEND_API_KEY: mockKey, NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3' }
    )).text();
    assert.equal(healthText.includes(mockKey), false);
    const healthJson = JSON.parse(healthText) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.verificationRequired, true);
    assert.equal(healthJson.storage, 'edge_hmac');
    assert.equal(healthJson.emailConfigured, true);
    assert.equal(healthJson.webhookConfigured, true);

    assert.equal((await w.fetch(h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'bad\r\nBcc:x@y.com', consent: true }, { 'cf-connecting-ip': '203.0.113.10' }), {})).status, 400);
    assert.equal((await w.fetch(h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'a@b.com', consent: true, pad: 'x'.repeat(9000) }, { 'cf-connecting-ip': '203.0.113.11' }), {})).status, 413);
    assert.equal((await w.fetch(h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'bot@spam.test', consent: true, website: 'https://spam.test' }, { 'cf-connecting-ip': '203.0.113.12' }), {})).status, 200);
    for (const badSecret of ['', '   too-short       ']) {
      const r = await w.fetch(
        h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'edge@example.com', consent: true }, { 'cf-connecting-ip': '203.0.113.13' }),
        { RESEND_API_KEY: 'stub', NEWSLETTER_SYNC_SECRET: badSecret }
      );
      assert.equal(r.status, 503);
      assert.equal(((await r.json()) as { code: string }).code, 'NEWSLETTER_STORAGE_FAILED');
    }
    assert.equal(calls, 0);
  });

  it('requires sync persistence for Edge HMAC double opt-in and blocks code leaks, tampering, and replay', async () => {
    let syncOk = false;
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const w = createWorkerHandler(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/sync-verified') && JSON.parse(String(init?.body)).checkOnly) {
        return h.jsonRes({ ok: true, status: 'ready' });
      }
      calls.push({ url: u, headers: Object.fromEntries(new Headers(init?.headers).entries()), body: String(init?.body || '') });
      if (u.endsWith('/sync-verified')) return h.jsonRes({ ok: syncOk, status: syncOk ? 'subscribed' : 'failed' });
      return h.jsonRes({ id: 'resend_ok' });
    });
    const hookSecret = ['stub', 'hook', '999'].join('-');
    const env = {
      RESEND_API_KEY: ['stub', 'edge', 'resend'].join('-'),
      NEWSLETTER_SYNC_SECRET: 'test-only-sync-secret',
      NEWSLETTER_NOTIFY_EMAIL: 'raymond@ainvtry.com',
      NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3',
      NEWSLETTER_WEBHOOK_SECRET: hookSecret,
    };
    const subRes = await w.fetch(
      h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'Reader@Example.com', consent: true, lang: 'ko', source: 'site_about' }, { 'cf-connecting-ip': '203.0.113.21' }),
      env
    );
    assert.equal(subRes.status, 202);
    const subBody = (await subRes.json()) as { storage: string; challengeToken: string };
    assert.equal(subBody.storage, 'edge_hmac');
    assert.ok(subBody.challengeToken.startsWith('nlc1.'));
    const { code, token } = h.extractCodeAndToken(calls[0].body);
    assert.equal(subBody.challengeToken.includes(code), false);

    const postVerify = (body: object, e: Record<string, unknown> = env, ctx?: { waitUntil: (p: Promise<unknown>) => void }) =>
      w.fetch(h.postJson(`${h.ORIGIN}/api/newsletter/verify`, body, { 'cf-connecting-ip': '203.0.113.21' }), e, ctx);
    assert.equal((await postVerify({ email: 'reader@example.com', code: code === '000000' ? '111111' : '000000', challengeToken: subBody.challengeToken })).status, 400);
    const badTok = subBody.challengeToken.endsWith('ffff')
      ? `${subBody.challengeToken.slice(0, -4)}0000`
      : `${subBody.challengeToken.slice(0, -4)}ffff`;
    assert.equal((await postVerify({ email: 'reader@example.com', code, challengeToken: badTok })).status, 400);
    assert.equal((await postVerify({ email: 'reader@example.com', code, challengeToken: subBody.challengeToken }, { ...env, NEWSLETTER_SYNC_SECRET: '' })).status, 503);
    assert.equal((await postVerify({ email: 'reader@example.com', code, challengeToken: subBody.challengeToken })).status, 503);
    assert.equal(calls.length, 2);

    syncOk = true;
    const wait = h.createWaitUntilCollector();
    const okRes = await postVerify({ email: 'reader@example.com', code, challengeToken: subBody.challengeToken }, env, wait.ctx);
    await wait.flush();
    assert.equal(okRes.status, 200);
    assert.equal(((await okRes.json()) as { status: string }).status, 'subscribed');
    assert.equal(calls.filter((c) => c.url === 'https://api.resend.com/emails').length, 3);
    assert.equal(calls.find((c) => c.url.includes('hooks.slack.com'))?.headers['x-ainvtry-webhook-secret'], hookSecret);

    const replay = await postVerify({ email: 'reader@example.com', token });
    assert.equal(replay.status, 200);
    assert.equal(((await replay.json()) as { status: string }).status, 'already_subscribed');
    assert.equal(calls.filter((c) => c.url === 'https://api.resend.com/emails').length, 3);
  });

  it('fails closed on D1 without mail key, saves before delivery, and clears failed challenges', async (t) => {
    const d1 = h.createFakeD1();
    t.after(() => d1.db.close());
    const env = { NEWSLETTER_DB: d1, RESEND_API_KEY: ['stub', 'd1', 'mail'].join('-') };
    let code = '';
    const wOk = createWorkerHandler(async (_, init) => {
      code = h.extractCodeAndToken(String(init?.body)).code;
      return h.jsonRes({ id: 'ok' });
    });
    const noKey = await wOk.fetch(
      h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'd1user@ainvtry.com', consent: true }, { 'cf-connecting-ip': '203.0.113.31' }),
      { NEWSLETTER_DB: d1 }
    );
    assert.equal(noKey.status, 503);
    assert.equal(((await noKey.json()) as { code: string }).code, 'EMAIL_DELIVERY_NOT_CONFIGURED');

    assert.equal((await wOk.fetch(
      h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'd1user@ainvtry.com', consent: true }, { 'cf-connecting-ip': '203.0.113.32' }),
      env
    )).status, 202);
    assert.equal(d1.db.prepare("SELECT status FROM newsletter_subscribers WHERE email = 'd1user@ainvtry.com'").get()?.status, 'pending');
    const wait = h.createWaitUntilCollector();
    assert.equal((await wOk.fetch(
      h.postJson(`${h.ORIGIN}/api/newsletter/verify`, { email: 'd1user@ainvtry.com', code }, { 'cf-connecting-ip': '203.0.113.32' }),
      env,
      wait.ctx
    )).status, 200);
    await wait.flush();
    assert.equal(d1.db.prepare("SELECT status FROM newsletter_subscribers WHERE email = 'd1user@ainvtry.com'").get()?.status, 'subscribed');

    let sent = 0;
    const wFail = createWorkerHandler(async () => {
      if (d1.db.prepare("SELECT verification_code_hash FROM newsletter_subscribers WHERE email = 'mail@example.com'").get()?.verification_code_hash) {
        sent += 1;
      }
      return h.jsonRes({}, 500);
    });
    const subFail = () => wFail.fetch(
      h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'mail@example.com', consent: true }, { 'cf-connecting-ip': '203.0.113.33' }),
      env
    );
    assert.equal((await subFail()).status, 502);
    assert.equal(sent, 1);
    const cleared = d1.db.prepare("SELECT verification_code_hash, verification_token_hash FROM newsletter_subscribers WHERE email = 'mail@example.com'").get();
    assert.equal(cleared?.verification_code_hash, null);
    assert.equal(cleared?.verification_token_hash, null);
    d1.db.exec("CREATE TRIGGER fail BEFORE UPDATE ON newsletter_subscribers BEGIN SELECT RAISE(ABORT, 'failed'); END");
    assert.equal((await subFail()).status, 503);
    assert.equal(sent, 1);
  });

  it('saves KV before delivery, invalidates failed mail for retry, and verifies one-click KV link', async () => {
    const kv = h.createFakeKv();
    const env = { NEWSLETTER_KV: kv, RESEND_API_KEY: 'stub' };
    const email = 'retry@example.com';
    const key = `newsletter:sub:${email}`;
    let pending = false;
    let token = '';
    const w = createWorkerHandler(async (_, init) => {
      if (token) return h.jsonRes({ id: 'ok' });
      pending = Boolean(((await kv.get(key, 'json')) as { verification_token_hash?: string } | null)?.verification_token_hash);
      token = h.extractCodeAndToken(String(init?.body)).token;
      return h.jsonRes({}, 400);
    });
    const sub = await w.fetch(h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email, consent: true }, { 'cf-connecting-ip': '203.0.113.40' }), env);
    assert.equal(sub.status, 502);
    assert.equal(((await sub.json()) as { code: string }).code, 'EMAIL_SEND_FAILED');
    assert.equal(pending, true);
    assert.equal((await w.fetch(h.postJson(`${h.ORIGIN}/api/newsletter/verify`, { email, token }, { 'cf-connecting-ip': '203.0.113.40' }), env)).status, 400);
    assert.equal((await w.fetch(h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email, consent: true }, { 'cf-connecting-ip': '203.0.113.40' }), env)).status, 202);

    const kv2 = h.createFakeKv();
    let linkToken = '';
    const wKv = createWorkerHandler(async (_, init) => {
      linkToken = h.extractCodeAndToken(String(init?.body)).token;
      return h.jsonRes({ id: 'ok' });
    });
    const env2 = { NEWSLETTER_KV: kv2, RESEND_API_KEY: ['stub', 'kv', 'mail'].join('-') };
    assert.equal((await wKv.fetch(
      h.postJson(`${h.ORIGIN}/api/newsletter/subscribe`, { email: 'kvuser@ainvtry.com', consent: true, lang: 'ko', source: 'site_hero' }, { 'cf-connecting-ip': '203.0.113.41' }),
      env2
    )).status, 202);
    const wait = h.createWaitUntilCollector();
    assert.equal((await wKv.fetch(
      h.postJson(`${h.ORIGIN}/api/newsletter/verify`, { email: 'kvuser@ainvtry.com', token: linkToken }, { 'cf-connecting-ip': '203.0.113.41' }),
      env2,
      wait.ctx
    )).status, 200);
    await wait.flush();
    const stored = JSON.parse(kv2.store.get('newsletter:sub:kvuser@ainvtry.com') || '{}') as { status?: string; verified_at?: string };
    assert.equal(stored.status, 'subscribed');
    assert.ok(stored.verified_at);
  });

  it('enforces declared, streamed, and per-route API proxy byte limits', async () => {
    let calls = 0;
    const w = createWorkerHandler(async (_, init) => {
      calls += 1;
      assert.ok(init?.body instanceof ReadableStream);
      await init.body.pipeTo(new WritableStream());
      return h.jsonRes({});
    });
    const post = (route: string, bytes: number, length?: string) => w.fetch(
      new Request(`${h.ORIGIN}/api/${route}`, {
        method: 'POST',
        body: new Uint8Array(bytes),
        headers: length ? { 'content-length': length } : {},
      }),
      {}
    );
    const mb = 1024 * 1024;
    assert.equal((await post('other', 1, String(11 * mb))).status, 413);
    assert.equal(calls, 0);
    const chunks = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(10 * mb));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    const streamedInit: RequestInit & { duplex: 'half' } = { method: 'POST', body: chunks, duplex: 'half' };
    assert.equal((await w.fetch(new Request(`${h.ORIGIN}/api/other`, streamedInit), {})).status, 413);
    assert.equal((await post('other', 10 * mb)).status, 200);
    assert.equal((await post('capture-proof/verify', 11 * mb)).status, 200);
    assert.equal((await post('garments', 11 * mb)).status, 200);
    assert.equal((await post('authenticity/submissions', 11 * mb)).status, 200);
    assert.equal((await post('vton/jobs', 15 * mb + 1)).status, 413);
  });

  it('retries first 503 cold start once when proxying newsletter subscribe and verify upstream', async () => {
    const email = 'reader@example.com';
    let subAttempts = 0;
    const worker = createWorkerHandler(async (url) => {
      const target = String(url);
      if (target.includes('/api/newsletter/subscribe')) {
        subAttempts += 1;
        if (subAttempts === 1) return new Response('Waking Up', { status: 503 });
        return h.jsonRes(
          { ok: true, status: 'pending_verification', email, expiresInSec: 600, cooldownSec: 60 },
          202
        );
      }
      if (target.includes('/api/newsletter/verify')) {
        return h.jsonRes({ ok: true, status: 'subscribed', verified: true, email }, 200);
      }
      return h.jsonRes({ ok: true });
    });

    const subRes = await worker.fetch(
      h.postJson(
        `${h.ORIGIN}/api/newsletter/subscribe`,
        { email, consent: true },
        { 'cf-connecting-ip': '203.0.113.51' }
      ),
      {}
    );
    assert.equal(subAttempts, 2);
    assert.equal(subRes.status, 202);
    const subBody = (await subRes.json()) as { status: string; email: string };
    assert.equal(subBody.status, 'pending_verification');
    assert.equal(subBody.email, email);

    const verRes = await worker.fetch(
      h.postJson(
        `${h.ORIGIN}/api/newsletter/verify`,
        { email, code: '123456' },
        { 'cf-connecting-ip': '203.0.113.51' }
      ),
      {}
    );
    assert.equal(verRes.status, 200);
    const verBody = (await verRes.json()) as { status: string; verified: boolean; email: string };
    assert.equal(verBody.status, 'subscribed');
    assert.equal(verBody.verified, true);
    assert.equal(verBody.email, email);
  });
});
