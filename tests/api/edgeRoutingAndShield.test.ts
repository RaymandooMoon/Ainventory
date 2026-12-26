import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import { createCorsMiddleware, parseAllowedOrigins } from '../../server/cors.js';
import * as wMod from '../../worker/index.js';
import * as h from '../helpers/edgeWorkerHarness.ts';

const HTML_HDR = { 'User-Agent': h.BROWSER_UA, Accept: 'text/html' };

describe('Edge routing, proxies, CORS & investor shield', () => {
  let srv: Awaited<ReturnType<typeof h.startExpressApp>>;
  before(async () => {
    const app = express();
    app.use('/api', createCorsMiddleware({ allowedOrigins: 'https://raymandoomoon.github.io, bad' }));
    app.get('/api/vton/status', (_req, res) => { res.status(200).json({ ok: true }); });
    srv = await h.startExpressApp(app);
  });
  after(() => srv.close());
  beforeEach(() => wMod.resetWorkerRateLimitsForTests());

  it('redirects www->apex, avoids /app* 307 loops, and returns 404 nosniff/no-store', async () => {
    const assets = h.createFakeAssets();
    const w = wMod.createWorkerHandler();
    const redir = await w.fetch(h.getReq('https://www.ainvtry.com/app/closet?tab=top'), {});
    assert.equal(redir.status, 301);
    assert.equal(redir.headers.get('location'), `${h.ORIGIN}/app/closet?tab=top`);

    for (const p of ['/app', '/app/', '/app/login', '/app/closet', '/app/item/42']) {
      const r = await w.fetch(h.getReq(`${h.ORIGIN}${p}`, { 'User-Agent': h.BROWSER_UA }), { ASSETS: assets });
      assert.equal(r.status, 200, p);
      assert.equal(r.headers.get('x-frame-options'), 'DENY');
      assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      assert.equal(r.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');
      assert.match(r.headers.get('x-robots-tag') || '', /noindex/i);
      const csp = r.headers.get('content-security-policy') || '';
      assert.match(csp, /accounts\.google\.com\/gsi/);
      assert.match(csp, /frame-ancestors 'none'/);
    }
    assert.deepEqual(assets.seenPaths, ['/app/', '/app/', '/app/', '/app/', '/app/']);

    const embedAssets = h.createFakeAssets();
    const embed = await w.fetch(h.getReq(`${h.ORIGIN}/app.html?embed=1`, { 'User-Agent': h.BROWSER_UA }), { ASSETS: embedAssets });
    assert.equal(embed.status, 200);
    assert.equal(embed.headers.get('x-frame-options'), null);
    assert.match(
      embed.headers.get('content-security-policy') || '',
      /frame-ancestors 'self' https:\/\/ainvtry\.com https:\/\/www\.ainvtry\.com/
    );
    assert.match(await embed.text(), /Live Embed/);
    assert.deepEqual(embedAssets.seenPaths, ['/studio-embed/']);
    assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/app/login`, { 'User-Agent': 'GPTBot/1.0' }), { ASSETS: embedAssets })).status, 403);
    assert.equal(embedAssets.seenPaths.length, 1);

    const miss = await w.fetch(h.getReq(`${h.ORIGIN}/assets/parallax/missing.webp`, HTML_HDR), { ASSETS: assets });
    assert.equal(miss.status, 404);
    assert.equal(miss.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(miss.headers.get('cache-control'), 'no-store');
    assert.equal(await miss.text(), 'Asset Not Found');

    const htmlFallbackAssets = {
      fetch: async () => new Response('<!doctype html><title>SPA</title>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    };
    const guarded = await w.fetch(h.getReq(`${h.ORIGIN}/assets/parallax/missing.webp`, HTML_HDR), { ASSETS: htmlFallbackAssets });
    assert.equal(guarded.status, 404);
    assert.equal(guarded.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(guarded.headers.get('cache-control'), 'no-store');

    const spaAssets = h.createFakeAssets();
    const htmlNav = await w.fetch(h.getReq(`${h.ORIGIN}/story/preview`, HTML_HDR), { ASSETS: spaAssets });
    assert.equal(htmlNav.status, 200);
    assert.equal(htmlNav.headers.get('x-robots-tag'), 'noai, noimageai');
    assert.deepEqual(spaAssets.seenPaths, ['/story/preview', '/']);
    const jsonNav = await w.fetch(h.getReq(`${h.ORIGIN}/story/preview`, { 'User-Agent': h.BROWSER_UA, Accept: 'application/json' }), { ASSETS: spaAssets });
    assert.equal(jsonNav.status, 404);
    assert.equal(jsonNav.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(jsonNav.headers.get('cache-control'), 'no-store');
    assert.deepEqual(spaAssets.seenPaths, ['/story/preview', '/', '/story/preview']);

    const wranglerRaw = fs.readFileSync(path.resolve(import.meta.dirname, '../../wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const wranglerCfg = JSON.parse(wranglerRaw) as { assets?: { not_found_handling?: string; run_worker_first?: string[] } };
    assert.equal(wranglerCfg.assets?.not_found_handling, 'none');
    assert.ok(wranglerCfg.assets?.run_worker_first?.includes('/assets/*'));
    assert.ok(wranglerCfg.assets?.run_worker_first?.includes('!/assets/parallax/*'));
    assert.ok(wranglerCfg.assets?.run_worker_first?.includes('/sitemap.xml'));
    assert.equal(wranglerCfg.assets?.run_worker_first?.includes('!/assets/aistudio/*'), false);
  });

  it('returns 404 Asset Not Found for missing parallax, aistudio, and root images while serving real image 200', async () => {
    const assets = h.createFakeAssets();
    const worker = wMod.createWorkerHandler();
    const missingPaths = [
      '/assets/parallax/does-not-exist.webp',
      '/assets/aistudio/Screenshot_20261211_111045_Chrome_45b741e5.jpg',
      '/missing-image.png',
    ];

    for (const missingPath of missingPaths) {
      const res = await worker.fetch(h.getReq(`${h.ORIGIN}${missingPath}`, HTML_HDR), { ASSETS: assets });
      assert.equal(res.status, 404, `expected 404 for ${missingPath}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(await res.text(), 'Asset Not Found');
    }

    const existingRes = await worker.fetch(
      h.getReq(`${h.ORIGIN}/assets/parallax/hero-atelier-l0.webp`, HTML_HDR),
      { ASSETS: assets }
    );
    assert.equal(existingRes.status, 200);
    assert.equal(existingRes.headers.get('content-type'), 'image/webp');
  });

  it('[UPM-HQ-06] proxies OAuth redirect:manual, sandboxes /uploads, and scopes x-hq-request and office-platform headers', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const w = wMod.createWorkerHandler(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes('/api/auth/google/callback')) {
        const hdrs = new Headers({ Location: '/app?auth_result=google_new' });
        hdrs.append('Set-Cookie', 'ainv_google_oauth=; Path=/; HttpOnly; Max-Age=0; Secure');
        hdrs.append('Set-Cookie', 'ainventory_token=tok_1; Path=/; HttpOnly; Secure');
        return new Response(null, { status: 302, headers: hdrs });
      }
      if (url.includes('/uploads/')) return new Response('img', { headers: { 'Content-Type': 'image/webp' } });
      return h.jsonRes({ ok: true });
    });
    const env = { API_UPSTREAM_ORIGIN: 'https://api.example.test' };
    const oauth = await w.fetch(
      h.getReq(`${h.ORIGIN}/api/auth/google/callback?code=c&state=s`, { Cookie: 'a=1', 'cf-connecting-ip': '203.0.113.42' }),
      env
    );
    assert.equal(oauth.status, 302);
    assert.equal(oauth.headers.get('location'), '/app?auth_result=google_new');
    assert.equal(calls[0].url, 'https://api.example.test/api/auth/google/callback?code=c&state=s');
    assert.equal(calls[0].init?.redirect, 'manual');
    const oauthFwd = new Headers(calls[0].init?.headers);
    assert.equal(oauthFwd.get('x-forwarded-for'), '203.0.113.42');
    assert.equal(oauthFwd.get('x-forwarded-proto'), 'https');
    assert.equal(oauthFwd.get('x-forwarded-host'), 'ainvtry.com');
    assert.equal(oauthFwd.get('cookie'), 'a=1');
    const setCookies = h.getSetCookies(oauth);
    assert.equal(setCookies.length, 2);
    assert.ok(setCookies.some((c) => c.startsWith('ainv_google_oauth=')));
    assert.ok(setCookies.some((c) => c.startsWith('ainventory_token=tok_1')));

    const img = await w.fetch(h.getReq(`${h.ORIGIN}/uploads/u.webp`, { Cookie: 't=1' }), env);
    assert.equal(new Headers(calls[1].init?.headers).get('cookie'), 't=1');
    assert.equal(img.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
    assert.match(img.headers.get('x-robots-tag') || '', /noindex/i);
    assert.equal((await w.fetch(new Request(`${h.ORIGIN}/uploads/x.html`, { method: 'POST' }), env)).status, 405);

    const workerHdrVal = ['w', 'edge', '01'].join('-');
    const officeHdrVal = ['o', 'edge', '01'].join('-');
    await w.fetch(h.postJson(`${h.ORIGIN}/api/hq/v1/workspaces/w/ws-ticket`, {}, { 'x-hq-request': '1' }), env);
    await w.fetch(
      h.postJson(
        `${h.ORIGIN}/api/office-platform/v1/tenants/invtry-hq/worker/heartbeat`,
        { workerId: 'w-edge-test' },
        { 'x-dev-hq-worker-token': workerHdrVal, 'x-office-api-key': officeHdrVal }
      ),
      env
    );
    await w.fetch(
      h.getReq(`${h.ORIGIN}/api/build-info`, {
        'x-hq-request': '1',
        'x-dev-hq-worker-token': workerHdrVal,
        'x-office-api-key': officeHdrVal,
      }),
      env
    );
    assert.equal(new Headers(calls[2].init?.headers).get('x-hq-request'), '1');
    assert.equal(new Headers(calls[3].init?.headers).get('x-dev-hq-worker-token'), workerHdrVal);
    assert.equal(new Headers(calls[3].init?.headers).get('x-office-api-key'), officeHdrVal);
    const stripped = new Headers(calls[4].init?.headers);
    assert.equal(stripped.get('x-hq-request'), null);
    assert.equal(stripped.get('x-dev-hq-worker-token'), null);
    assert.equal(stripped.get('x-office-api-key'), null);

    const devRes = await w.fetch(h.getReq(`${h.ORIGIN}/dev`), {
      ASSETS: h.createFakeAssets(),
      HQ_REALTIME_ORIGIN: 'https://ainvtry-hq-realtime-preview.example.workers.dev',
    });
    assert.equal(devRes.status, 200);
    assert.match(
      devRes.headers.get('content-security-policy') || '',
      /connect-src[^;]*wss:\/\/ainvtry-hq-realtime-preview\.example\.workers\.dev/
    );
  });

  it('blocks untrusted CORS origins from ACAO', async () => {
    const allowed = 'https://raymandoomoon.github.io';
    assert.deepEqual(
      [...parseAllowedOrigins(`${allowed}/sub, http://localhost:3000/, javascript:x, , ftp://bad.example`)],
      [allowed, 'http://localhost:3000']
    );
    for (const [method, origin, status, acao] of [
      ['OPTIONS', allowed, 204, allowed],
      ['GET', allowed, 200, allowed],
      ['GET', 'https://evil.example', 200, null],
      ['OPTIONS', 'https://evil.example', 204, null],
    ] as Array<[string, string, number, string | null]>) {
      const r = await fetch(`${srv.baseUrl}/api/vton/status`, {
        method,
        headers: method === 'OPTIONS'
          ? {
            Origin: origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'authorization, content-type, x-demo-mode, x-profile-key',
          }
          : { Origin: origin },
      });
      assert.equal(r.status, status);
      assert.equal(r.headers.get('access-control-allow-origin'), acao);
      assert.equal(r.headers.get('access-control-allow-credentials'), null);
      assert.equal(r.headers.get('vary'), 'Origin');
      if (method === 'OPTIONS' && acao === allowed) {
        const allowHdrs = (r.headers.get('access-control-allow-headers') || '').toLowerCase();
        for (const reqHdr of ['authorization', 'x-demo-mode', 'x-profile-key']) {
          assert.ok(allowHdrs.includes(reqHdr), `missing ${reqHdr}`);
        }
      }
    }
  });

  it('blocks AI scrapers, serves /sitemap.xml (404 /sitemap_index.xml), lets Googlebot fetch bundles, and fails closed on IR gate', async () => {
    for (const ua of [
      'GPTBot/1.2',
      'ChatGPT-User/1.0',
      'ClaudeBot/1.0; +claudebot@anthropic.com',
      'PerplexityBot/1.0',
      'Google-Extended',
      'python-requests/2.32.3',
      'curl/8.5.0',
      'Go-http-client/2.0',
    ]) {
      assert.equal(wMod.isBlockedAiScraper(ua), true, ua);
    }
    for (const ua of [h.BROWSER_UA, 'facebookexternalhit/1.1', 'kakaotalk-scrap/1.0', 'Slackbot-LinkExpanding 1.0']) {
      assert.equal(wMod.isBlockedAiScraper(ua), false, ua);
    }

    const assets = h.createFakeAssets();
    const notifications: Array<{ url: string; body: string }> = [];
    const w = wMod.createWorkerHandler(async (url, init) => {
      notifications.push({ url: String(url), body: String(init?.body || '') });
      return h.jsonRes({ id: 'msg_1' });
    });
    const passcode = ['vc', 'ir', 'gate', '2026'].join('-');
    const adminSecret = ['ir', 'log', 'admin', 'key'].join('-');

    const blockedRoot = await w.fetch(h.getReq(`${h.ORIGIN}/`, { 'User-Agent': 'GPTBot/1.2' }), { ASSETS: assets });
    assert.equal(blockedRoot.status, 403);
    assert.match(blockedRoot.headers.get('x-robots-tag') || '', /noai/i);
    assert.equal(assets.seenPaths.length, 0);

    const blockedIr = await w.fetch(
      h.getReq(`${h.ORIGIN}/ir/`, { 'User-Agent': 'GPTBot/1.2' }),
      { ASSETS: assets, IR_ACCESS_PASSCODE: passcode }
    );
    assert.equal(blockedIr.status, 403);
    assert.equal(assets.seenPaths.length, 0);

    const browserRoot = await w.fetch(h.getReq(`${h.ORIGIN}/`, { 'User-Agent': h.BROWSER_UA }), { ASSETS: assets });
    assert.equal(browserRoot.status, 200);
    assert.match(browserRoot.headers.get('x-robots-tag') || '', /noai/);
    assert.match(browserRoot.headers.get('vary') || '', /User-Agent/);

    for (const searchUa of ['OAI-SearchBot/1.0', 'ChatGPT-User/1.0', 'PerplexityBot/1.0']) {
      const statuses: number[] = [];
      for (const p of ['/', '/robots.txt', '/ir/', '/app', '/assets/index-abc.js', '/privacy/']) {
        statuses.push((await w.fetch(h.getReq(`${h.ORIGIN}${p}`, { 'User-Agent': searchUa }), { ASSETS: assets, IR_ACCESS_PASSCODE: passcode })).status);
      }
      assert.deepEqual(statuses, [200, 200, 403, 403, 403, 403], searchUa);
    }

    for (const verifierUa of ['Google-Extended', 'python-requests/2.32.3', 'Go-http-client/2.0', 'curl/8.5.0']) {
      assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/`, { 'User-Agent': verifierUa }), { ASSETS: assets })).status, 200, verifierUa);
      assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/ir/`, { 'User-Agent': verifierUa }), { ASSETS: assets, IR_ACCESS_PASSCODE: passcode })).status, 403, verifierUa);
      assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/app`, { 'User-Agent': verifierUa }), { ASSETS: assets })).status, 403, verifierUa);
    }

    const sitemap = await w.fetch(h.getReq(`${h.ORIGIN}/sitemap.xml`, { 'User-Agent': h.BROWSER_UA }), { ASSETS: assets });
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type') || '', /xml/i);
    assert.match(sitemap.headers.get('x-robots-tag') || '', /noai/i);
    assert.doesNotMatch(sitemap.headers.get('x-robots-tag') || '', /noindex/i);
    assert.match(sitemap.headers.get('vary') || '', /User-Agent/i);
    for (const botUa of ['GPTBot/1.2', 'Google-Extended', 'curl/8.5.0']) {
      assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/sitemap.xml`, { 'User-Agent': botUa }), { ASSETS: assets })).status, 403, botUa);
    }
    const sitemapIndex = await w.fetch(h.getReq(`${h.ORIGIN}/sitemap_index.xml`, { 'User-Agent': h.BROWSER_UA }), { ASSETS: assets });
    assert.equal(sitemapIndex.status, 404);
    assert.match(sitemapIndex.headers.get('x-robots-tag') || '', /noindex/);

    const bundleAssets = h.createFakeAssets();
    const googlebotUa = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
    const inspectionUa = 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)';
    for (const [hdrs, ok, status] of [
      [{ 'User-Agent': h.BROWSER_UA }, false, 403],
      [{ 'User-Agent': h.BROWSER_UA, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'script' }, true, 200],
      [{ 'User-Agent': h.BROWSER_UA, Referer: `${h.ORIGIN}/` }, true, 200],
      [{ 'User-Agent': googlebotUa }, true, 200],
      [{ 'User-Agent': inspectionUa }, true, 200],
      [{ 'User-Agent': 'GoogleOther' }, false, 403],
      [{ 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; GoogleOther)', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'script' }, false, 403],
      [{ 'User-Agent': 'Google-Extended' }, false, 403],
      [{ 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; Google-Extended)' }, false, 403],
      [{ 'User-Agent': 'GPTBot/1.2' }, false, 403],
      [{ 'User-Agent': 'curl/8.5.0' }, false, 403],
    ] as Array<[Record<string, string>, boolean, number]>) {
      const req = h.getReq(`${h.ORIGIN}/assets/main-deadbeef.js`, hdrs);
      assert.equal(wMod.isAuthorizedBrowserBundleFetch(req), ok, hdrs['User-Agent']);
      const seenBefore = bundleAssets.seenPaths.length;
      const res = await w.fetch(req, { ASSETS: bundleAssets });
      assert.equal(res.status, status, hdrs['User-Agent']);
      if (status === 403) assert.equal(bundleAssets.seenPaths.length, seenBefore, hdrs['User-Agent']);
      if (hdrs['Sec-Fetch-Dest'] === 'script' && status === 200) {
        assert.match(res.headers.get('x-robots-tag') || '', /noindex.*noai/);
        assert.match(res.headers.get('vary') || '', /Sec-Fetch-Dest/);
      }
    }
    const irAssetsCountBefore = bundleAssets.seenPaths.length;
    const googlebotIr = await w.fetch(
      h.getReq(`${h.ORIGIN}/ir/`, { 'User-Agent': googlebotUa }),
      { ASSETS: bundleAssets, IR_ACCESS_PASSCODE: passcode }
    );
    assert.equal(googlebotIr.status, 401);
    assert.equal(bundleAssets.seenPaths.length, irAssetsCountBefore);

    const irAssets = h.createFakeAssets();
    const uncfgIr = await w.fetch(h.getReq(`${h.ORIGIN}/ir/?lang=en&theme=light`, HTML_HDR), { ASSETS: irAssets });
    assert.equal(uncfgIr.status, 401);
    assert.equal(uncfgIr.headers.get('x-frame-options'), 'DENY');
    assert.match(uncfgIr.headers.get('x-robots-tag') || '', /noindex, nofollow, noarchive/);
    assert.doesNotMatch(await uncfgIr.text(), /CONFIDENTIAL IR DECK/);
    assert.equal(irAssets.seenPaths.length, 0);
    assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/ir/ir-deck.js`, { 'User-Agent': h.BROWSER_UA }), { ASSETS: irAssets })).status, 401);
    assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/api/investor/brief?lang=ko`, { 'User-Agent': h.BROWSER_UA }), { ASSETS: irAssets })).status, 401);

    const uncfg = await w.fetch(h.postJson(`${h.ORIGIN}/api/investor/unlock`, { passcode: 'x' }, { 'User-Agent': h.BROWSER_UA }), { ASSETS: irAssets });
    assert.equal(uncfg.status, 503);
    assert.equal(((await uncfg.json()) as { code: string }).code, 'GATE_NOT_CONFIGURED');

    const kv = h.createFakeKv();
    const env = {
      ASSETS: irAssets,
      IR_ACCESS_PASSCODE: passcode,
      IR_ADMIN_SECRET: adminSecret,
      NEWSLETTER_KV: kv,
      NEWSLETTER_WEBHOOK_URL: 'https://hooks.slack.com/services/T1/B2/C3',
    };
    const gateKo = await w.fetch(h.getReq(`${h.ORIGIN}/ir/?lang=ko`, HTML_HDR), env);
    assert.equal(gateKo.status, 401);
    const gateKoHtml = await gateKo.text();
    assert.match(gateKoHtml, /Google에서 오셨다면/);
    assert.match(gateKoHtml, /24장/);
    assert.match(gateKoHtml, /데이터룸 열람 기록 목적으로만 수집/);
    const gateEn = await w.fetch(h.getReq(`${h.ORIGIN}/ir/?lang=en`, HTML_HDR), env);
    assert.equal(gateEn.status, 401);
    const gateEnHtml = await gateEn.text();
    assert.match(gateEnHtml, /Visiting from Google\?/);
    assert.match(gateEnHtml, /24-slide/);
    assert.match(gateEnHtml, /never shared with third parties/);

    const brute: number[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const req = h.postJson(`${h.ORIGIN}/api/investor/unlock`, { passcode: `b-${i}` }, { 'User-Agent': h.BROWSER_UA, 'cf-connecting-ip': '198.51.100.77' });
      brute.push((await w.fetch(req, env)).status);
    }
    assert.deepEqual(brute, [401, 401, 401, 401, 429]);
    const lockedCorrect = await w.fetch(
      h.postJson(`${h.ORIGIN}/api/investor/unlock`, { passcode }, { 'User-Agent': h.BROWSER_UA, 'cf-connecting-ip': '198.51.100.77' }),
      env
    );
    assert.equal(lockedCorrect.status, 429);
    assert.ok(Number(lockedCorrect.headers.get('retry-after')) > 0);

    const wait = h.createWaitUntilCollector();
    const unlockRes = await w.fetch(
      h.postJson(
        `${h.ORIGIN}/api/investor/unlock`,
        { passcode, label: 'Google', path: '/ir/' },
        { 'User-Agent': h.BROWSER_UA, 'cf-connecting-ip': '203.0.113.55', 'cf-ipcountry': 'US' }
      ),
      env,
      wait.ctx
    );
    assert.equal(unlockRes.status, 200);
    const setCookie = unlockRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /^invtry_ir_session=irv1\./);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=Lax/);
    await wait.flush();
    assert.equal(notifications.length, 1);
    assert.match(notifications[0].body, /Google/);
    assert.equal(notifications[0].body.includes(passcode), false);

    const cookiePair = setCookie.split(';')[0];
    const statusRes = await w.fetch(h.getReq(`${h.ORIGIN}/api/investor/status`, { 'User-Agent': h.BROWSER_UA, Cookie: cookiePair }), env);
    assert.deepEqual(await statusRes.json(), { ok: true, unlocked: true, configured: true });

    const briefRes = await w.fetch(h.getReq(`${h.ORIGIN}/api/investor/brief?lang=ko`, { 'User-Agent': h.BROWSER_UA, Cookie: cookiePair }), env);
    assert.equal(briefRes.status, 200);
    assert.match(briefRes.headers.get('cache-control') || '', /private, no-store/);
    const briefJson = (await briefRes.json()) as {
      ok: boolean;
      brief: { businessModel: { marginValue: string }; revenuePillars: Array<{ mechanism: string }> };
    };
    assert.equal(briefJson.ok, true);
    assert.equal(briefJson.brief.businessModel.marginValue, '원가 통제');
    assert.match(briefJson.brief.revenuePillars[0].mechanism, /단가 협의 중/);
    assert.doesNotMatch(JSON.stringify(briefJson), /70%\+|무제한|\[TBD\]|₩0/);

    const irOk = await w.fetch(
      h.getReq(`${h.ORIGIN}/ir/`, { 'User-Agent': h.BROWSER_UA, Cookie: cookiePair, 'cf-ipcountry': 'US' }),
      env,
      wait.ctx
    );
    assert.equal(irOk.status, 200);
    assert.match(irOk.headers.get('cache-control') || '', /private, no-store/);
    assert.match(irOk.headers.get('x-robots-tag') || '', /noindex, nofollow, noarchive/);
    assert.match(await irOk.text(), /CONFIDENTIAL IR DECK/);
    await wait.flush();

    const tamperedCookie = cookiePair.endsWith('0000')
      ? `${cookiePair.slice(0, -4)}ffff`
      : `${cookiePair.slice(0, -4)}0000`;
    assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/ir/`, { 'User-Agent': h.BROWSER_UA, Cookie: tamperedCookie }), env)).status, 401);

    const logoutRes = await w.fetch(
      new Request(`${h.ORIGIN}/api/investor/logout`, { method: 'POST', headers: { 'User-Agent': h.BROWSER_UA, Cookie: cookiePair } }),
      env
    );
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('set-cookie') || '', /Max-Age=0/);

    assert.equal((await w.fetch(h.getReq(`${h.ORIGIN}/api/investor/logs`, { 'User-Agent': h.BROWSER_UA }), env)).status, 401);
    const logsRes = await w.fetch(
      h.getReq(`${h.ORIGIN}/api/investor/logs?limit=10`, { 'User-Agent': h.BROWSER_UA, Authorization: `Bearer ${adminSecret}` }),
      env
    );
    assert.equal(logsRes.status, 200);
    const logsBody = (await logsRes.json()) as {
      ok: boolean;
      source: string;
      logs: Array<{ event: string; label: string; googleReviewer: boolean }>;
    };
    assert.equal(logsBody.ok, true);
    assert.equal(logsBody.source, 'kv');
    assert.ok(logsBody.logs.length >= 2);
    assert.equal(logsBody.logs[0].event, 'investor.data_room_viewed');
    assert.equal(logsBody.logs[0].googleReviewer, true);
    assert.equal(logsBody.logs[1].event, 'investor.data_room_unlocked');
    assert.equal(logsBody.logs[1].googleReviewer, true);
  });
});
