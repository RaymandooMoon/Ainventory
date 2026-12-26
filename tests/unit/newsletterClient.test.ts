import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  getNewsletterErrorMessage,
  readPendingNewsletterVerification,
  writePendingNewsletterVerification,
  resendNewsletterVerification,
  resolveNewsletterEndpoints,
  subscribeToNewsletter,
  unsubscribeFromNewsletter,
  verifyNewsletterEmail,
  type NewsletterErrorCopy,
} from '../../src/site/newsletterClient.ts';
import { buildNewsletterSubscribersCsv, sanitizeCsvCell } from '../../src/utils/newsletterCsv.ts';

describe('Newsletter Client Double Opt-In Resilience, CSV Export & Cloudflare Worker Config Contract', () => {
  it('configures wrangler.jsonc with Worker entry point and /api/* run_worker_first routing', () => {
    const wranglerPath = path.resolve(process.cwd(), 'wrangler.jsonc');
    const raw = fs.readFileSync(wranglerPath, 'utf8');
    const stripped = raw.replace(/^\s*\/\/.*$/gm, '');
    const config = JSON.parse(stripped) as {
      main?: string;
      assets?: {
        directory?: string;
        binding?: string;
        run_worker_first?: string[];
      };
      vars?: Record<string, string>;
    };

    assert.equal(config.main, 'worker/index.js');
    assert.equal(config.assets?.directory, './dist-site');
    assert.equal(config.assets?.binding, 'ASSETS');
    assert.ok(config.assets?.run_worker_first?.includes('/api/*'));
    assert.equal(
      config.vars?.API_UPSTREAM_ORIGIN,
      'https://ainventory-api-2xrmog66nq-du.a.run.app'
    );
  });

  it('attaches automatic Seoul Cloud Run production API fallback for subscribe, verify, resend, and unsubscribe on hosted domains', () => {
    const prod = resolveNewsletterEndpoints({}, 'ainvtry.com');
    assert.equal(prod.isStaticOnly, false);
    assert.deepEqual(prod.subscribeUrls, [
      '/api/newsletter/subscribe',
      'https://ainventory-api-2xrmog66nq-du.a.run.app/api/newsletter/subscribe',
    ]);
    assert.deepEqual(prod.verifyUrls, [
      '/api/newsletter/verify',
      'https://ainventory-api-2xrmog66nq-du.a.run.app/api/newsletter/verify',
    ]);
    assert.deepEqual(prod.resendUrls, [
      '/api/newsletter/resend',
      'https://ainventory-api-2xrmog66nq-du.a.run.app/api/newsletter/resend',
    ]);

    const local = resolveNewsletterEndpoints({}, 'localhost');
    assert.deepEqual(local.subscribeUrls, ['/api/newsletter/subscribe']);
    assert.deepEqual(local.verifyUrls, ['/api/newsletter/verify']);
  });

  it('can reopen a recently expired challenge to request a new code without extending verification', (t) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    let saved: string | null = null;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage: {
      getItem: () => saved,
      setItem: (_key: string, value: string) => { saved = value; },
      removeItem: () => { saved = null; },
    } } });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
      else Reflect.deleteProperty(globalThis, 'window');
    });
    const pending = {
      email: 'pending@example.com', lang: 'ko', source: 'site_modal', cooldownUntil: 0,
      expiresAt: Date.now() - 1000, challengeToken: crypto.randomUUID(),
    } as const;
    writePendingNewsletterVerification(pending);
    assert.equal(readPendingNewsletterVerification()?.expiresAt, pending.expiresAt);
    writePendingNewsletterVerification({ ...pending, expiresAt: Date.now() - 601_000 });
    assert.equal(readPendingNewsletterVerification(), null);
  });

  it('passes the pending challenge from the open form to the resend request', async () => {
    const challengeToken = crypto.randomUUID();
    const email = 'pending@example.com';
    const bodies: unknown[] = [];
    await resendNewsletterVerification({ email, lang: 'en', source: 'site_modal', challengeToken }, {
      hostnameOverride: 'localhost',
      fetchImpl: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({ ok: true, status: 'pending_verification', email }, { status: 202 });
      },
    });
    assert.deepEqual(bodies, [{ email, lang: 'en', source: 'site_modal', challengeToken }]);
  });

  it('completes 2-step subscribe (pending_verification) -> verifyNewsletterEmail with hosted fallback', async () => {
    const visitedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      visitedUrls.push(url);
      if (url === '/api/newsletter/subscribe') {
        return new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      if (url.endsWith('/newsletter/subscribe')) {
        return new Response(
          JSON.stringify({
            ok: true,
            status: 'pending_verification',
            email: 'member@example.com',
            expiresInSec: 600,
            cooldownSec: 60,
            challengeToken: 'nlc1.mock.sig',
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/newsletter/verify')) {
        return new Response(
          JSON.stringify({
            ok: true,
            status: 'subscribed',
            verified: true,
            email: 'member@example.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const step1 = await subscribeToNewsletter(
      { email: 'member@example.com', consent: true, lang: 'ko', source: 'site_about' },
      { fetchImpl: mockFetch, envOverride: {}, hostnameOverride: 'ainvtry.com', timeoutMs: 3000 }
    );
    assert.equal(step1.ok, true);
    if (step1.ok) {
      assert.equal(step1.status, 'pending_verification');
      if (step1.status === 'pending_verification') {
        assert.equal(step1.challengeToken, 'nlc1.mock.sig');
      }
    }

    const step2 = await verifyNewsletterEmail(
      { email: 'member@example.com', code: '482910', challengeToken: 'nlc1.mock.sig', lang: 'ko' },
      { fetchImpl: mockFetch, envOverride: {}, hostnameOverride: 'ainvtry.com', timeoutMs: 3000 }
    );
    assert.equal(step2.ok, true);
    if (step2.ok) {
      assert.equal(step2.status, 'subscribed');
      assert.equal(step2.email, 'member@example.com');
    }
    assert.ok(
      visitedUrls.includes('https://ainventory-api-2xrmog66nq-du.a.run.app/api/newsletter/subscribe')
    );
  });

  it('propagates EMAIL_DELIVERY_NOT_CONFIGURED cleanly without silently falling back to offline_saved', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          ok: false,
          code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
          error: 'RESEND_API_KEY required',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );

    const res = await subscribeToNewsletter(
      { email: 'member@example.com', consent: true, lang: 'ko', source: 'site_modal' },
      { fetchImpl: mockFetch, envOverride: {}, hostnameOverride: 'ainvtry.com', timeoutMs: 3000 }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, 'EMAIL_DELIVERY_NOT_CONFIGURED');
    }
  });

  it('sanitizes spreadsheet formula-injection cells and emits verified_at + UTF-8 BOM in CSV exports', () => {
    assert.equal(sanitizeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
    assert.equal(sanitizeCsvCell('+1+1'), "'+1+1");
    assert.equal(sanitizeCsvCell('-2+3'), "'-2+3");
    assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");

    const csv = buildNewsletterSubscribersCsv([
      {
        id: 7,
        email: 'member@example.com',
        status: 'subscribed',
        lang: 'ko',
        source: 'site_about',
        verified_at: '2026-11-26 09:47:10',
        created_at: '2026-11-26 09:46:48',
        updated_at: '2026-11-26 09:47:10',
        unsubscribed_at: null,
      },
      {
        id: 8,
        email: '=HYPERLINK("https://evil.test","click")',
        status: 'pending',
        lang: 'en',
        source: 'site_footer',
        verified_at: null,
        created_at: '2026-11-26 10:00:00',
        updated_at: '2026-11-26 10:00:00',
        unsubscribed_at: null,
      },
    ]);

    assert.ok(
      csv.startsWith(
        '\uFEFFid,email,status,lang,source,verified_at,created_at,updated_at,unsubscribed_at\r\n'
      )
    );
    assert.ok(csv.includes('7,member@example.com,subscribed,ko,site_about,2026-11-26 09:47:10'));
    assert.ok(csv.includes(`8,"'=HYPERLINK(""https://evil.test"",""click"")",pending,en,site_footer`));
  });

  it('treats HTTP 5xx JSON and non-JSON responses as failures without fallback retry or offline_saved', async () => {
    const withMockStorage = async (
      run: (writes: Array<[string, string]>) => Promise<void>
    ): Promise<void> => {
      const writes: Array<[string, string]> = [];
      const store = new Map<string, string>();
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: {
          localStorage: {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => {
              writes.push([key, value]);
              store.set(key, value);
            },
            removeItem: (key: string) => {
              store.delete(key);
            },
          },
          sessionStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
          },
        },
      });
      try {
        await run(writes);
      } finally {
        if (descriptor) {
          Object.defineProperty(globalThis, 'window', descriptor);
        } else {
          Reflect.deleteProperty(globalThis, 'window');
        }
      }
    };

    await withMockStorage(async (writes) => {
      const calls: string[] = [];
      const storageFailedFetch: typeof fetch = async (input) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ ok: false, code: 'NEWSLETTER_STORAGE_FAILED' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const storageRes = await subscribeToNewsletter(
        { email: 'member@example.com', consent: true, lang: 'ko', source: 'site_modal' },
        { fetchImpl: storageFailedFetch, envOverride: {}, hostnameOverride: 'ainvtry.com', timeoutMs: 3000 }
      );
      assert.equal(storageRes.ok, false);
      if (!storageRes.ok) assert.equal(storageRes.code, 'NEWSLETTER_STORAGE_FAILED');
      assert.equal(calls.length, 1);
      assert.equal(writes.length, 0);

      const gatewayCalls: string[] = [];
      const gatewayHtmlFetch: typeof fetch = async (input) => {
        gatewayCalls.push(String(input));
        return new Response('<html>502 Bad Gateway</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        });
      };

      const gatewayRes = await subscribeToNewsletter(
        { email: 'member@example.com', consent: true, lang: 'en', source: 'site_modal' },
        { fetchImpl: gatewayHtmlFetch, envOverride: {}, hostnameOverride: 'ainvtry.com', timeoutMs: 3000 }
      );
      assert.equal(gatewayRes.ok, false);
      if (!gatewayRes.ok) assert.equal(gatewayRes.code, 'SERVER_ERROR');
      assert.equal(gatewayCalls.length, 1);
      assert.equal(writes.length, 0);

      const genericJsonCalls: string[] = [];
      const genericJson500Fetch: typeof fetch = async (input) => {
        genericJsonCalls.push(String(input));
        return new Response(JSON.stringify({ ok: false }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const json500Res = await subscribeToNewsletter(
        { email: 'member@example.com', consent: true, lang: 'ko', source: 'site_modal' },
        { fetchImpl: genericJson500Fetch, envOverride: {}, hostnameOverride: 'ainvtry.com', timeoutMs: 3000 }
      );
      assert.equal(json500Res.ok, false);
      if (!json500Res.ok) assert.equal(json500Res.code, 'SERVER_ERROR');
      assert.equal(genericJsonCalls.length, 1);
      assert.equal(writes.length, 0);

      const htmlOnlyRes = await subscribeToNewsletter(
        { email: 'member@example.com', consent: true, lang: 'en', source: 'site_modal' },
        {
          fetchImpl: async () =>
            new Response('<!doctype html><html></html>', {
              status: 200,
              headers: { 'Content-Type': 'text/html' },
            }),
          envOverride: {},
          hostnameOverride: 'ainvtry.com',
          timeoutMs: 3000,
        }
      );
      assert.equal(htmlOnlyRes.ok, false);
      if (!htmlOnlyRes.ok) assert.equal(htmlOnlyRes.code, 'SERVER_ERROR');
      assert.equal(writes.length, 0);

      const offlineRes = await subscribeToNewsletter(
        { email: 'member@example.com', consent: true, lang: 'ko', source: 'site_modal' },
        {
          fetchImpl: async () => {
            throw new TypeError('Failed to fetch');
          },
          envOverride: {},
          hostnameOverride: 'ainvtry.com',
          timeoutMs: 3000,
        }
      );
      assert.equal(offlineRes.ok, true);
      if (offlineRes.ok) assert.equal(offlineRes.status, 'offline_saved');
      assert.equal(writes.length, 1);
    });
  });

  it('maps newsletter failure codes to specific bilingual messages without mislabeling non-network errors', () => {
    const koCopy: NewsletterErrorCopy = {
      invalidEmailError: '올바른 이메일 주소를 입력해 주세요.',
      consentRequiredError: '이메일 수신 및 개인정보 수집 동의에 체크해 주세요.',
      rateLimitedError: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      deliveryNotConfiguredError: '인증 메일 발송 서버(RESEND_API_KEY)가 아직 설정되지 않았습니다.',
      resendCooldownTemplate: '{sec}초 후 재발송 가능',
      genericError: '요청 처리 중 문제가 발생했습니다.',
    };
    const enCopy: NewsletterErrorCopy = {
      invalidEmailError: 'Please enter a valid email address.',
      consentRequiredError: 'Please confirm email update consent before subscribing.',
      rateLimitedError: 'Too many requests. Please try again in a few minutes.',
      deliveryNotConfiguredError: 'Email verification delivery (RESEND_API_KEY) is not configured yet.',
      resendCooldownTemplate: 'Resend in {sec}s',
      genericError: 'Could not complete your request. Please try again.',
    };

    assert.equal(getNewsletterErrorMessage({ code: 'RATE_LIMITED' }, 'en', enCopy), enCopy.rateLimitedError);
    assert.equal(
      getNewsletterErrorMessage({ code: 'RESEND_COOLDOWN', retryAfterSec: 42, error: '한글 오류' }, 'en', enCopy),
      'Resend in 42s'
    );
    assert.equal(
      getNewsletterErrorMessage({ code: 'RESEND_COOLDOWN', retryAfterSec: 42, error: '42초 후 재시도해 주세요.' }, 'ko', koCopy),
      '42초 후 재시도해 주세요.'
    );
    assert.equal(
      getNewsletterErrorMessage({ code: 'EMAIL_DELIVERY_NOT_CONFIGURED' }, 'en', enCopy),
      enCopy.deliveryNotConfiguredError
    );
    assert.ok(getNewsletterErrorMessage({ code: 'EMAIL_SEND_FAILED', error: '한글' }, 'en', enCopy).includes('not saved'));
    assert.ok(getNewsletterErrorMessage({ code: 'EMAIL_SEND_FAILED' }, 'ko', koCopy).includes('저장되지 않았어요'));
    assert.ok(getNewsletterErrorMessage({ code: 'NEWSLETTER_STORAGE_FAILED' }, 'ko', koCopy).includes('저장되지 않았어요'));
    assert.ok(getNewsletterErrorMessage({ code: 'NEWSLETTER_STORAGE_FAILED' }, 'en', enCopy).includes('not saved'));
    assert.ok(getNewsletterErrorMessage({ code: 'UPSTREAM_UNAVAILABLE', error: '한글' }, 'en', enCopy).includes('not saved'));
    assert.ok(getNewsletterErrorMessage({ code: 'SERVER_ERROR' }, 'ko', koCopy).includes('저장되지 않았어요'));
  });

  it('says saved, subscribed or unsubscribed only when that really happened', async () => {
    const email = 'reader@example.com';
    const options = (reply: unknown) => ({
      hostnameOverride: 'ainvtry.com',
      fetchImpl: (async () => {
        if (reply === 'offline') throw new TypeError('Network down');
        return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
    });
    const params = { email, consent: true, lang: 'ko', source: 'site_modal' } as const;
    const failed = { ok: false, code: 'SERVER_ERROR' };
    for (const reply of [{ ok: true }, { ok: true, status: 'ready' }]) {
      assert.deepEqual(await subscribeToNewsletter(params, options(reply)), failed);
      assert.deepEqual(await verifyNewsletterEmail({ email, code: '123456' }, options(reply)), failed);
      assert.deepEqual(await resendNewsletterVerification(params, options(reply)), failed);
      assert.deepEqual(await unsubscribeFromNewsletter(email, options(reply)), failed);
    }
    assert.equal((await unsubscribeFromNewsletter(email, options({ ok: true, status: 'unsubscribed' }))).ok, true);

    // The first address is out of reach and the second one says no: that is a no, not a saved address.
    for (const [status, body] of [[401, { ok: false }], [403, { ok: false }], [200, { ok: false }]] as const) {
      let call = 0;
      const refused = await subscribeToNewsletter(params, {
        hostnameOverride: 'ainvtry.com',
        fetchImpl: (async () => {
          call += 1;
          if (call === 1) throw new TypeError('Network down');
          return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
        }) as typeof fetch,
      });
      assert.deepEqual(refused, failed, String(status));
      assert.equal(call, 2);
    }

    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const storage = (setItem: () => void) => ({ getItem: () => null, setItem, removeItem: () => {} });
    const saveWith = async (setItem: () => void) => {
      Object.defineProperty(globalThis, 'window', {
        configurable: true, writable: true, value: { localStorage: storage(setItem), sessionStorage: storage(() => {}) },
      });
      try {
        return await subscribeToNewsletter(params, options('offline'));
      } finally {
        if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
        else delete (globalThis as { window?: unknown }).window;
      }
    };
    assert.deepEqual(await saveWith(() => {}), { ok: true, status: 'offline_saved', email });
    // A page without a server only clears this device, and says so; what could not be cleared is a failure.
    const removeWith = async (removeItem: () => void) => {
      const kept = { getItem: () => null, setItem: () => {}, removeItem };
      Object.defineProperty(globalThis, 'window', {
        configurable: true, writable: true, value: { localStorage: kept, sessionStorage: kept },
      });
      try {
        return await unsubscribeFromNewsletter(email, { hostnameOverride: 'example.github.io', envOverride: { VITE_STATIC_STANDALONE: '1' } });
      } finally {
        if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
        else delete (globalThis as { window?: unknown }).window;
      }
    };
    assert.deepEqual(await removeWith(() => {}), { ok: true, status: 'device_only' });
    assert.deepEqual(await removeWith(() => { throw new Error('SecurityError'); }), { ok: false, code: 'DEVICE_STORAGE_FAILED' });
    assert.deepEqual(await saveWith(() => { throw new Error('QuotaExceededError'); }), { ok: false, code: 'DEVICE_STORAGE_FAILED' });
  });
});
