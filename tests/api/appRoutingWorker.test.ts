import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createWorkerHandler } from '../../worker/index.js';

function createMockAssetsBinding() {
  const seenPaths: string[] = [];
  return {
    seenPaths,
    ASSETS: {
      async fetch(req: Request): Promise<Response> {
        const url = new URL(req.url);
        seenPaths.push(url.pathname);
        // Emulate Cloudflare Static Assets auto-trailing-slash 307 if `/app/index.html` is requested directly
        if (url.pathname === '/app/index.html') {
          return new Response(null, {
            status: 307,
            headers: { Location: '/app/' },
          });
        }
        if (url.pathname === '/app/') {
          return new Response('<!doctype html><title>iNVTRY App</title>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        if (url.pathname === '/app.html') {
          return new Response(null, {
            status: 307,
            headers: { Location: '/app' },
          });
        }
        if (url.pathname === '/studio-embed/') {
          return new Response('<!doctype html><title>iNVTRY Live Embed</title>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response('Not Found', { status: 404 });
      },
    },
  };
}

describe('Cloudflare Worker — ainvtry.com/app SPA, OAuth Reverse Proxy & Sandboxed /uploads', () => {
  it('redirects www.ainvtry.com/app* to canonical apex https://ainvtry.com/app* with 301', async () => {
    const worker = createWorkerHandler();
    const res = await worker.fetch(
      new Request('https://www.ainvtry.com/app/closet?tab=top'),
      {}
    );
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), 'https://ainvtry.com/app/closet?tab=top');
  });

  it('serves /app, /app/, /app/login, /app/closet, /app/item/42 with 200 OK, zero 307 loop, and hardened headers', async () => {
    const worker = createWorkerHandler();
    const mock = createMockAssetsBinding();

    for (const path of ['/app', '/app/', '/app/login', '/app/closet', '/app/item/42']) {
      const res = await worker.fetch(
        new Request(`https://ainvtry.com${path}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605.1.15' },
        }),
        { ASSETS: mock.ASSETS }
      );
      assert.equal(res.status, 200, `expected 200 for ${path}`);
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      assert.equal(res.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');
      assert.match(res.headers.get('x-robots-tag') || '', /noindex/i);
      assert.match(res.headers.get('content-security-policy') || '', /accounts\.google\.com\/gsi/);
      assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    }

    assert.ok(
      mock.seenPaths.every((p) => p === '/app/'),
      `must always request /app/ from ASSETS to prevent 307 loop, got: ${mock.seenPaths.join(', ')}`
    );
  });

  it('keeps /app.html marketing Live Studio embed at 200 OK without 307 redirect and blocks AI scrapers on /app', async () => {
    const worker = createWorkerHandler();
    const mock = createMockAssetsBinding();

    const embedRes = await worker.fetch(
      new Request('https://ainvtry.com/app.html?embed=1', {
        headers: { 'User-Agent': 'Mozilla/5.0 AppleWebKit/537.36' },
      }),
      { ASSETS: mock.ASSETS }
    );
    assert.equal(embedRes.status, 200);
    assert.equal(embedRes.headers.get('x-frame-options'), null);
    assert.match(
      embedRes.headers.get('content-security-policy') || '',
      /frame-ancestors 'self' https:\/\/ainvtry\.com https:\/\/www\.ainvtry\.com/
    );
    assert.match(await embedRes.text(), /Live Embed/);
    assert.equal(mock.seenPaths[0], '/studio-embed/');

    const botRes = await worker.fetch(
      new Request('https://ainvtry.com/app/login', {
        headers: { 'User-Agent': 'GPTBot/1.0' },
      }),
      { ASSETS: mock.ASSETS }
    );
    assert.equal(botRes.status, 403);
  });

  it('proxies OAuth /api/auth/google/* with redirect:manual, X-Forwarded-* headers, and multiple Set-Cookie headers intact', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      capturedUrl = String(input);
      capturedInit = init;
      const headers = new Headers();
      headers.set('Location', '/app?auth_result=google_new');
      headers.append(
        'Set-Cookie',
        'ainv_google_oauth=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0; Secure'
      );
      headers.append(
        'Set-Cookie',
        'ainventory_token=tok_abc123; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure'
      );
      return new Response(null, { status: 302, headers });
    };

    const worker = createWorkerHandler(mockFetch as typeof fetch);
    const res = await worker.fetch(
      new Request('https://ainvtry.com/api/auth/google/callback?code=c1&state=s1', {
        headers: {
          Cookie: 'ainv_google_oauth=goa1.signed.val',
          'cf-connecting-ip': '203.0.113.42',
        },
      }),
      { API_UPSTREAM_ORIGIN: 'https://ainventory-api-seoul.run.app' }
    );

    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/app?auth_result=google_new');
    assert.equal(
      capturedUrl,
      'https://ainventory-api-seoul.run.app/api/auth/google/callback?code=c1&state=s1'
    );
    assert.equal(capturedInit?.redirect, 'manual');

    const sentHeaders = new Headers(capturedInit?.headers);
    assert.equal(sentHeaders.get('x-forwarded-for'), '203.0.113.42');
    assert.equal(sentHeaders.get('x-forwarded-proto'), 'https');
    assert.equal(sentHeaders.get('x-forwarded-host'), 'ainvtry.com');
    assert.equal(sentHeaders.get('cookie'), 'ainv_google_oauth=goa1.signed.val');

    const resHeaders = res.headers as Headers & { getSetCookie?: () => string[] };
    const setCookies = typeof resHeaders.getSetCookie === 'function' ? resHeaders.getSetCookie() : [];
    assert.equal(setCookies.length, 2);
    assert.ok(setCookies.some((c) => c.startsWith('ainv_google_oauth=')));
    assert.ok(setCookies.some((c) => c.startsWith('ainventory_token=tok_abc123')));
  });

  it('proxies /uploads/* with cookie/auth forwarding and sandbox CSP while rejecting non-GET mutations', async () => {
    let forwardedCookie = '';
    const mockFetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      forwardedCookie = new Headers(init?.headers).get('cookie') || '';
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'Content-Type': 'image/webp' },
      });
    };

    const worker = createWorkerHandler(mockFetch as typeof fetch);

    const getRes = await worker.fetch(
      new Request('https://ainvtry.com/uploads/closet_user_123.webp', {
        headers: { Cookie: 'ainventory_token=tok_img_1' },
      }),
      { API_UPSTREAM_ORIGIN: 'https://ainventory-api-seoul.run.app' }
    );
    assert.equal(getRes.status, 200);
    assert.equal(forwardedCookie, 'ainventory_token=tok_img_1');
    assert.equal(getRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    assert.equal(getRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(getRes.headers.get('x-robots-tag') || '', /noindex/i);

    const postRes = await worker.fetch(
      new Request('https://ainvtry.com/uploads/evil.html', { method: 'POST', body: '<script>' }),
      { API_UPSTREAM_ORIGIN: 'https://ainventory-api-seoul.run.app' }
    );
    assert.equal(postRes.status, 405);
  });

  it('[UPM-HQ-06] forwards x-hq-request CSRF header on /api/hq/* routes and allows configured HQ_REALTIME_ORIGIN wss in CSP', async () => {
    let seenHqHeader: string | null = null;
    let seenOtherHeader: string | null = null;
    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.includes('/api/hq/')) {
        seenHqHeader = headers.get('x-hq-request');
      } else {
        seenOtherHeader = headers.get('x-hq-request');
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const worker = createWorkerHandler(mockFetch as typeof fetch);

    const hqRes = await worker.fetch(
      new Request('https://ainvtry.com/api/hq/v1/workspaces/ws1/ws-ticket', {
        method: 'POST',
        headers: {
          Cookie: '__Host-hq_session=sess_1',
          'x-hq-request': '1',
          'content-type': 'application/json',
        },
        body: '{}',
      }),
      { API_UPSTREAM_ORIGIN: 'https://ainventory-api-seoul.run.app' }
    );
    assert.equal(hqRes.status, 200);
    assert.equal(seenHqHeader, '1');

    await worker.fetch(
      new Request('https://ainvtry.com/api/build-info', {
        headers: { 'x-hq-request': '1' },
      }),
      { API_UPSTREAM_ORIGIN: 'https://ainventory-api-seoul.run.app' }
    );
    assert.equal(seenOtherHeader, null);

    const devRes = await worker.fetch(
      new Request('https://ainvtry.com/dev'),
      {
        ASSETS: {
          fetch: async () => new Response('<!doctype html><html><body>dev</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }),
        },
        HQ_REALTIME_ORIGIN: 'https://ainvtry-hq-realtime-preview.example.workers.dev',
      }
    );
    assert.equal(devRes.status, 200);
    const csp = devRes.headers.get('content-security-policy') || '';
    assert.match(csp, /connect-src[^;]*wss:\/\/ainvtry-hq-realtime-preview\.example\.workers\.dev/);
  });

  it('configures wrangler.jsonc with not_found_handling="none" so missing static assets reach the Worker 404/nosniff guard', () => {
    const wranglerPath = path.resolve(process.cwd(), 'wrangler.jsonc');
    const raw = fs.readFileSync(wranglerPath, 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const config = JSON.parse(raw) as {
      assets?: {
        not_found_handling?: string;
        run_worker_first?: string[];
      };
    };

    assert.equal(config.assets?.not_found_handling, 'none');
    assert.ok(config.assets?.run_worker_first?.includes('/assets/*'));
    assert.ok(config.assets?.run_worker_first?.includes('!/assets/parallax/*'));
    assert.equal(
      config.assets?.run_worker_first?.includes('!/assets/aistudio/*'),
      false,
      'deleted public/assets/aistudio directory must not keep a stale run_worker_first exclusion'
    );
  });

  it('returns 404 Asset Not Found with nosniff and no-store for missing static assets regardless of Accept header', async () => {
    const worker = createWorkerHandler();
    const browserHeaders = {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    // Case 1: Cloudflare not_found_handling="none" returns 404 from ASSETS.fetch
    const notFoundAssets = {
      fetch: async (req: Request) => {
        const { pathname } = new URL(req.url);
        if (pathname === '/assets/parallax/hero-atelier-l0.webp') {
          return new Response(new Uint8Array([82, 73, 70, 70]), {
            status: 200,
            headers: { 'Content-Type': 'image/webp' },
          });
        }
        return new Response('Not Found', { status: 404 });
      },
    };

    for (const missingPath of [
      '/assets/parallax/does-not-exist.webp',
      '/assets/aistudio/Screenshot_20261211_111045_Chrome_45b741e5.jpg',
      '/missing-image.png',
    ]) {
      const res = await worker.fetch(
        new Request(`https://ainvtry.com${missingPath}`, { headers: browserHeaders }),
        { ASSETS: notFoundAssets }
      );
      assert.equal(res.status, 404, `expected 404 for ${missingPath}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(await res.text(), 'Asset Not Found');
    }

    // Existing static asset passes through intact
    const existingRes = await worker.fetch(
      new Request('https://ainvtry.com/assets/parallax/hero-atelier-l0.webp', {
        headers: browserHeaders,
      }),
      { ASSETS: notFoundAssets }
    );
    assert.equal(existingRes.status, 200);
    assert.equal(existingRes.headers.get('content-type'), 'image/webp');

    // Case 2: Defensive guard if ASSETS.fetch ever returns 200 text/html for an asset path
    const spaFallbackAssets = {
      fetch: async () =>
        new Response('<!doctype html><title>SPA</title>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    };
    const guardedRes = await worker.fetch(
      new Request('https://ainvtry.com/assets/parallax/missing.webp', { headers: browserHeaders }),
      { ASSETS: spaFallbackAssets }
    );
    assert.equal(guardedRes.status, 404);
    assert.equal(guardedRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(guardedRes.headers.get('cache-control'), 'no-store');
  });

  it('falls back to landing SPA only for browser HTML navigation on unknown non-asset paths', async () => {
    const worker = createWorkerHandler();
    const seenPaths: string[] = [];
    const assets = {
      fetch: async (req: Request) => {
        const { pathname } = new URL(req.url);
        seenPaths.push(pathname);
        if (pathname === '/') {
          return new Response('<!doctype html><title>iNVTRY</title>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response('Not Found', { status: 404 });
      },
    };

    const htmlNavRes = await worker.fetch(
      new Request('https://ainvtry.com/story/preview', {
        headers: {
          'User-Agent': 'Mozilla/5.0 AppleWebKit/537.36',
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
      }),
      { ASSETS: assets }
    );
    assert.equal(htmlNavRes.status, 200);
    assert.match(await htmlNavRes.text(), /iNVTRY/);
    assert.equal(htmlNavRes.headers.get('x-robots-tag'), 'noai, noimageai');
    assert.deepEqual(seenPaths, ['/story/preview', '/']);

    const nonHtmlRes = await worker.fetch(
      new Request('https://ainvtry.com/story/preview', {
        headers: {
          'User-Agent': 'Mozilla/5.0 AppleWebKit/537.36',
          Accept: 'application/json',
        },
      }),
      { ASSETS: assets }
    );
    assert.equal(nonHtmlRes.status, 404);
    assert.equal(nonHtmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(nonHtmlRes.headers.get('cache-control'), 'no-store');
  });

  it('forwards x-dev-hq-worker-token and office-platform headers only on /api/office-platform/ routes', async () => {
    const seenHeaders: Array<{ url: string; workerTok: string | null; officeKey: string | null }> = [];
    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const hdrs = new Headers(init?.headers);
      seenHeaders.push({
        url: String(input),
        workerTok: hdrs.get('x-dev-hq-worker-token'),
        officeKey: hdrs.get('x-office-api-key'),
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const worker = createWorkerHandler(mockFetch as typeof fetch);

    const workerHdrVal = ['w', 'edge', '01'].join('-');
    const officeHdrVal = ['o', 'edge', '01'].join('-');
    const allowedRes = await worker.fetch(
      new Request('https://ainvtry.com/api/office-platform/v1/tenants/invtry-hq/worker/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-dev-hq-worker-token': workerHdrVal,
          'x-office-api-key': officeHdrVal,
        },
        body: JSON.stringify({ workerId: 'w-edge-test' }),
      }),
      { API_UPSTREAM_ORIGIN: 'https://api.example.test' }
    );
    assert.equal(allowedRes.status, 200);
    assert.equal(seenHeaders[0]?.workerTok, workerHdrVal);
    assert.equal(seenHeaders[0]?.officeKey, officeHdrVal);

    const strippedRes = await worker.fetch(
      new Request('https://ainvtry.com/api/build-info', {
        method: 'GET',
        headers: {
          'x-dev-hq-worker-token': workerHdrVal,
          'x-office-api-key': officeHdrVal,
        },
      }),
      { API_UPSTREAM_ORIGIN: 'https://api.example.test' }
    );
    assert.equal(strippedRes.status, 200);
    assert.equal(seenHeaders[1]?.workerTok, null, 'Must not forward worker token to non-office-platform API routes');
    assert.equal(seenHeaders[1]?.officeKey, null, 'Must not forward office key to non-office-platform API routes');
  });
});


it('waits longer than the server for a photo analysis and keeps 45 s for the other AI answers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  const run = async (path: string, ms: number) => {
    const handler = createWorkerHandler((async (_url: unknown, init?: RequestInit) => {
      return await new Promise<Response>((resolve, reject) => {
        const answer = setTimeout(() => resolve(Response.json({ ok: true })), 60_000);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(answer);
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    }) as typeof fetch);
    const pending = handler.fetch(
      new Request(`https://ainvtry.com${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      { API_UPSTREAM_ORIGIN: 'https://api.example.test' } as never,
      { waitUntil() {}, passThroughOnException() {} } as never
    );
    await flush();
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(ms);
    return (await pending).status;
  };
  assert.equal(await run('/api/garments/vision-analyze', 60_000), 200);
  assert.equal(await run('/api/garments/order-ingest', 60_000), 200);
  assert.equal(await run('/api/garments/outfit-ingest', 60_000), 200);
  assert.equal(await run('/api/shopping/analyze', 45_000), 504);
});

it('passes the replay key and a five MiB picture envelope through both preview routes', async () => {
  const body = JSON.stringify({ image: 'A'.repeat(Math.ceil(5 * 1024 * 1024 * 4 / 3)) });
  for (const path of ['outfit-ingest', 'order-ingest']) {
    const handler = createWorkerHandler((async (_url: unknown, init?: RequestInit) => {
      assert.equal(new Headers(init?.headers).get('x-idempotency-key'), 'preview-1');
      assert.equal((await new Response(init?.body).text()).length, body.length);
      return Response.json({ ok: true });
    }) as typeof fetch);
    const response = await handler.fetch(
      new Request('https://example.test/api/garments/' + path, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-idempotency-key': 'preview-1' }, body,
      }),
      { API_UPSTREAM_ORIGIN: 'https://api.example.test' } as never
    );
    assert.equal(response.status, 200);
  }
});
