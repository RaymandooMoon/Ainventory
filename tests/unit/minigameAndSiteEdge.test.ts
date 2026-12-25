import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WebGLRenderer } from 'three';
import { readRepo } from '../helpers/repo.ts';
import * as fb from '../../src/minigame/fruitBoxEngine.ts';
import * as fbs from '../../src/minigame/fruitBoxStorage.ts';
import { createWorkerHandler, resetWorkerRateLimitsForTests } from '../../worker/index.js';
import {
  resolveNewsletterEndpoints,
  subscribeToNewsletter,
  verifyNewsletterEmail,
} from '../../src/site/newsletterClient.ts';
import { buildNewsletterSubscribersCsv, sanitizeCsvCell } from '../../src/utils/newsletterCsv.ts';
import { waitForBasePrograms } from '../../src/utils/programReadiness.ts';
import { importSceneChunk } from '../../src/utils/lazyWithChunkRetry.ts';
import { runSnowGroups } from '../../src/site/snow/snowStart.ts';
import { createStartLog, debugStartEnabled } from '../../src/site/startLog.ts';

const flush = () => new Promise<void>((r) => setImmediate(r));
const placeReq = (method = 'GET', cf?: Record<string, unknown>, headers?: Record<string, string>) => {
  const req = new Request('https://ainvtry.com/api/site/place', { method, headers });
  return cf === undefined ? req : Object.defineProperty(req, 'cf', { value: cf, configurable: true });
};

test('fruitBoxEngine repeat-clear guard, score limits, and fruitBoxStorage sanitization & validation', async () => {
  const classic = fb.createFruitBoxGame({ mode: 'classic', seed: 42 });
  const hint = fb.findHintMove(classic.cells, classic.cols, classic.rows)!;
  const r1 = fb.applyClearSelection(classic, hint.rect, 10_000);
  const repeat = fb.applyClearSelection(r1.state, hint.rect, 11_000);
  assert.deepEqual(
    [r1.cleared, classic.score, repeat.cleared, repeat.pointsAwarded, repeat.state.score],
    [true, 0, false, 0, r1.state.score]
  );
  const bad = fb.applyClearSelection(classic, { x1: 0, y1: 0, x2: 0.9, y2: 0.9 }, 11_000);
  assert.deepEqual([bad.cleared, bad.pointsAwarded], [false, 0]);
  const clearedEval = fb.evaluateSelectionRect(r1.state.cells, hint.rect);
  assert.deepEqual([clearedEval.sum, clearedEval.selectedIds.length], [0, 0]);
  assert.deepEqual([fb.isLeaderboardEligible(100), fb.isLeaderboardEligible(fb.LEADERBOARD_MIN_SCORE)], [false, true]);
  const pen = fb.applyHintPenalty({ ...r1.state, score: 25, combo: 4, feverMeter: 0.9, isFeverActive: true });
  assert.deepEqual(
    [pen.pointsDeducted, pen.comboLost, pen.state.score, pen.state.combo, pen.state.isFeverActive, pen.state.feverMeter],
    [fb.HINT_PENALTY_POINTS, 4, 25 - fb.HINT_PENALTY_POINTS, 0, false, 0]
  );
  const floor = fb.applyHintPenalty({ ...pen.state, score: 4 });
  assert.deepEqual([floor.state.score, floor.pointsDeducted], [0, 4]);
  assert.equal(fbs.sanitizePlayerName('  <Ace>  Player  '), 'Ace Player');
  const entries: fbs.LeaderboardEntry[] = [
    { id: 'low', mode: 'classic', playerName: 'Low', score: 100, maxCombo: 2, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:00:00Z', source: 'local' },
    { id: '1', mode: 'classic', playerName: 'P1', score: 150, maxCombo: 4, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:01:00Z', source: 'online' },
    { id: '2', mode: 'classic', playerName: 'P2', score: 220, maxCombo: 8, allClear: true, clearTimeMs: 80000, createdAt: '2026-01-01T00:02:00Z', source: 'online' },
    { id: '3', mode: 'classic', playerName: 'P3', score: 180, maxCombo: 5, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:03:00Z', source: 'online' },
    { id: '4', mode: 'classic', playerName: 'P4', score: 130, maxCombo: 3, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:04:00Z', source: 'online' },
    { id: '5', mode: 'classic', playerName: 'P5', score: 120, maxCombo: 3, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:05:00Z', source: 'online' },
    { id: '6', mode: 'classic', playerName: 'P6', score: 110, maxCombo: 2, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:06:00Z', source: 'online' },
  ];
  const top5 = fbs.sortAndTrimLeaderboard(entries);
  assert.deepEqual([top5.length, top5.map((e) => e.id), top5[0].allClear], [5, ['2', '3', '1', '4', '5'], true]);
  const baseSub = { mode: 'classic' as const, maxCombo: 2, allClear: false, clearTimeMs: null };
  for (const [input, msg] of [
    [{ ...baseSub, playerName: '   ', score: 150, lang: 'en' as const }, 'Please enter a nickname.'],
    [{ ...baseSub, playerName: 'Alice', score: 80, lang: 'en' as const }, 'Only scores of 101 or higher can be submitted.'],
    [{ ...baseSub, playerName: 'Alice', score: 80 }, '100점 초과(101점 이상)만 등록할 수 있습니다.'],
  ] as const) {
    const sub = await fbs.submitLeaderboardScore(input);
    assert.deepEqual([sub.ok, sub.error], [false, msg]);
  }
  for (const [raw, expected] of [
    ['neon3d', 'neon3d'],
    ['paper2d', 'paper2d'],
    ['original2d', 'paper2d'],
  ] as const) {
    assert.equal(fbs.normalizeVisualStyle(raw), expected);
  }
});
test('routes /minigame and /minigame/ to /minigame/ without Cloudflare index.html 307 loops while blocking AI scrapers', async () => {
  resetWorkerRateLimitsForTests();
  const seen: string[] = [];
  const assets = {
    async fetch(r: Request) {
      const p = new URL(r.url).pathname;
      seen.push(p);
      return p === '/minigame/index.html' ? new Response(null, { status: 307, headers: { Location: '/minigame/' } }) : new Response('ok');
    },
  };
  const worker = createWorkerHandler(async () => new Response('{}'));
  assert.equal((await worker.fetch(new Request('https://ainvtry.com/minigame', { headers: { 'User-Agent': 'GPTBot/1.2' } }), { ASSETS: assets })).status, 403);
  const ok1 = await worker.fetch(new Request('https://ainvtry.com/minigame', { headers: { 'User-Agent': 'Chrome/131' } }), { ASSETS: assets });
  const ok2 = await worker.fetch(new Request('https://ainvtry.com/minigame/', { headers: { 'User-Agent': 'Chrome/131' } }), { ASSETS: assets });
  assert.deepEqual([ok1.status, ok2.status, seen], [200, 200, ['/minigame/', '/minigame/']]);
  assert.match(ok1.headers.get('X-Robots-Tag') ?? '', /noai/i);
  assert.match(ok2.headers.get('X-Robots-Tag') ?? '', /noai/i);
});
test('/api/site/place rounds coords, caps strings, nulls invalid coords, sets no-store, and rejects POST', async () => {
  let upstreamCalled = false;
  const worker = createWorkerHandler(async () => { upstreamCalled = true; return new Response('unexpected', { status: 500 }); });
  const r = await worker.fetch(
    placeReq('GET', { latitude: '37.5665', longitude: '126.9780', city: `  ${'A'.repeat(95)}  `, region: '  Seoul  ', country: ' KR ' }),
    {}
  );
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('content-type') ?? '', /application\/json/);
  assert.deepEqual(await r.json(), { latitude: 37.6, longitude: 127, city: 'A'.repeat(80), region: 'Seoul', country: 'KR' });
  const neg = (await (await worker.fetch(placeReq('GET', { latitude: '-0.01', longitude: 0 }), {})).json()) as Record<string, unknown>;
  assert.deepEqual([Object.is(neg.latitude, 0), Object.is(neg.longitude, 0)], [true, true]);
  const nulls = { latitude: null, longitude: null, city: null, region: null, country: null };
  for (const cf of [undefined, { latitude: '   ', longitude: '', city: '   ', region: '', country: ' ' }]) {
    const empty = await worker.fetch(placeReq('GET', cf), {});
    assert.deepEqual([empty.status, empty.headers.get('cache-control'), await empty.json()], [200, 'no-store', nulls]);
  }
  for (const cf of [
    { latitude: '37.5665' }, { longitude: '126.978' }, { latitude: '90.1', longitude: '126.978' },
    { latitude: '-90.1', longitude: '126.978' }, { latitude: '37.5', longitude: '180.1' },
    { latitude: '37.5', longitude: '-180.1' }, { latitude: 'NaN', longitude: '126.978' },
    { latitude: '37.5', longitude: 'Infinity' }, { latitude: '37.5abc', longitude: '126.978' },
  ]) {
    const bad = await worker.fetch(placeReq('GET', cf), {});
    const body = (await bad.json()) as Record<string, unknown>;
    assert.deepEqual([bad.status, body.latitude, body.longitude], [200, null, null]);
  }
  assert.deepEqual(await (await worker.fetch(placeReq('GET', { latitude: '-90', longitude: '180' }), {})).json(), { ...nulls, latitude: -90, longitude: 180 });
  const post = await worker.fetch(placeReq('POST'), {});
  assert.deepEqual([post.status, post.headers.get('cache-control'), post.headers.get('allow'), upstreamCalled], [405, 'no-store', 'GET', false]);
});
test('omits IP address, postal code, ASN, and any other extra fields', async () => {
  const worker = createWorkerHandler(async () => new Response('unexpected', { status: 500 }));
  const cf = {
    latitude: '37.5665', longitude: '126.9780', city: 'Seoul', region: 'Seoul', country: 'KR',
    postalCode: '04524', asn: 4766, asOrganization: 'Example ISP', clientIp: '203.0.113.42', ip: '203.0.113.42',
  };
  const res = await worker.fetch(
    placeReq('GET', cf, { 'cf-connecting-ip': '203.0.113.42', 'x-forwarded-for': '203.0.113.42' }),
    {}
  );
  assert.deepEqual([res.status, res.headers.get('cache-control')], [200, 'no-store']);
  const raw = await res.text();
  for (const banned of ['203.0.113.42', '04524', '4766', 'postalCode', 'asn', 'Example ISP', 'clientIp']) {
    assert.equal(raw.includes(banned), false);
  }
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['city', 'country', 'latitude', 'longitude', 'region']);
});
test('ensures src/site/useLiveLocalContext.ts uses /api/site/place and never mentions geojs', () => {
  const src = readRepo('src/site/useLiveLocalContext.ts');
  assert.doesNotMatch(src, /geojs/i);
  assert.match(src, /\/api\/site\/place/);
});
test('configures wrangler.jsonc /api/* routing and completes hosted double opt-in fallback', async () => {
  const cfg = JSON.parse(readRepo('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, '')) as {
    main?: string;
    assets?: { directory?: string; binding?: string; run_worker_first?: string[] };
    vars?: Record<string, string>;
  };
  assert.deepEqual(
    [cfg.main, cfg.assets?.directory, cfg.assets?.binding, Boolean(cfg.assets?.run_worker_first?.includes('/api/*')), cfg.vars?.API_UPSTREAM_ORIGIN],
    ['worker/index.js', './dist-site', 'ASSETS', true, 'https://ainventory-api-2xrmog66nq-du.a.run.app']
  );
  const origin = 'https://ainventory-api-2xrmog66nq-du.a.run.app';
  const prod = resolveNewsletterEndpoints({}, 'ainvtry.com');
  assert.deepEqual(
    [prod.isStaticOnly, prod.subscribeUrls, prod.verifyUrls, prod.resendUrls],
    [
      false,
      ['/api/newsletter/subscribe', `${origin}/api/newsletter/subscribe`],
      ['/api/newsletter/verify', `${origin}/api/newsletter/verify`],
      ['/api/newsletter/resend', `${origin}/api/newsletter/resend`],
    ]
  );
  const local = resolveNewsletterEndpoints({}, 'localhost');
  assert.deepEqual([local.subscribeUrls, local.verifyUrls], [['/api/newsletter/subscribe'], ['/api/newsletter/verify']]);
  const visited: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    visited.push(url);
    if (url === '/api/newsletter/subscribe') return new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    if (url.endsWith('/newsletter/subscribe')) {
      return new Response(
        JSON.stringify({ ok: true, status: 'pending_verification', email: 'a@b.test', expiresInSec: 600, cooldownSec: 60, challengeToken: 'nlc1.mock.sig' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/newsletter/verify')) {
      return new Response(JSON.stringify({ ok: true, status: 'subscribed', verified: true, email: 'a@b.test' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('Not Found', { status: 404 });
  };
  const opts = { fetchImpl, envOverride: {}, hostnameOverride: 'ainvtry.com', timeoutMs: 3000 };
  const s1 = await subscribeToNewsletter({ email: 'a@b.test', consent: true, lang: 'ko', source: 'site_about' }, opts);
  assert.equal(s1.ok && s1.status === 'pending_verification' && s1.challengeToken, 'nlc1.mock.sig');
  const s2 = await verifyNewsletterEmail({ email: 'a@b.test', code: '482910', challengeToken: 'nlc1.mock.sig', lang: 'ko' }, opts);
  assert.deepEqual(s2.ok ? [s2.status, s2.email] : null, ['subscribed', 'a@b.test']);
  assert.equal(visited.includes(`${origin}/api/newsletter/subscribe`), true);
});
test('propagates EMAIL_DELIVERY_NOT_CONFIGURED cleanly without silently falling back to offline_saved', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ ok: false, code: 'EMAIL_DELIVERY_NOT_CONFIGURED' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  const res = await subscribeToNewsletter({ email: 'a@b.test', consent: true, lang: 'ko', source: 'site_modal' }, { fetchImpl, envOverride: {}, hostnameOverride: 'ainvtry.com' });
  assert.deepEqual(res.ok ? null : [res.ok, res.code], [false, 'EMAIL_DELIVERY_NOT_CONFIGURED']);
});
test('sanitizes spreadsheet formula-injection cells and emits verified_at + UTF-8 BOM in CSV exports', () => {
  assert.deepEqual(['=CMD("calc")', '+1+1', '-2+3', '@SUM(A1:A2)'].map(sanitizeCsvCell), [`"'=CMD(""calc"")"`, "'+1+1", "'-2+3", "'@SUM(A1:A2)"]);
  const csv = buildNewsletterSubscribersCsv([
    { id: 7, email: 'member@example.test', status: 'subscribed', lang: 'ko', source: 'site_about', verified_at: '2026-11-26 09:47:10', created_at: '2026-11-26 09:46:48', updated_at: '2026-11-26 09:47:10', unsubscribed_at: null },
    { id: 8, email: '=HYPERLINK("https://evil.test","click")', status: 'pending', lang: 'en', source: 'site_footer', verified_at: null, created_at: '2026-11-26 10:00:00', updated_at: '2026-11-26 10:00:00', unsubscribed_at: null },
  ]);
  assert.equal(csv.startsWith('\uFEFFid,email,status,lang,source,verified_at,created_at,updated_at,unsubscribed_at\r\n'), true);
  assert.equal(csv.includes('7,member@example.test,subscribed,ko,site_about,2026-11-26 09:47:10'), true);
  assert.equal(csv.includes(`8,"'=HYPERLINK(""https://evil.test"",""click"")",pending,en,site_footer`), true);
});
test('stops at the first or total snow compile deadline even if a group never resolves', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const pending = () => new Promise<void>(() => {});
  const signal = new AbortController().signal;
  const first = runSnowGroups([pending], signal);
  let timedOut = false;
  void first.catch(() => { timedOut = true; });
  t.mock.timers.tick(7999);
  await flush();
  assert.equal(timedOut, false);
  t.mock.timers.tick(1);
  await assert.rejects(first, /compile over budget/);
  let calls = 0;
  const total = runSnowGroups([async () => { calls += 1; now = 7000; }, pending, async () => { calls += 1; }], signal);
  await flush();
  t.mock.timers.tick(20);
  await flush();
  timedOut = false;
  void total.catch(() => { timedOut = true; });
  t.mock.timers.tick(37999);
  await flush();
  assert.equal(timedOut, false);
  t.mock.timers.tick(1);
  await assert.rejects(total, /compile over budget/);
  assert.equal(calls, 1);
});
test('records navigation-relative marks once, only for debug, and replaces stale reasons', () => {
  assert.deepEqual([debugStartEnabled('?debug=1'), debugStartEnabled('?debug3d=1'), debugStartEnabled('?debug=0')], [true, true, false]);
  const off = createStartLog(false);
  off.mark('paint', 10);
  assert.equal(off.format(), '');
  const log = createStartLog(true);
  log.mark('paint', 100.6);
  log.mark('paint', 180);
  log.mark('snow2D', 520);
  log.reason('snow', 'page hidden');
  assert.match(log.format(), /page hidden/);
  log.reason('snow', 'context lost');
  assert.match(log.format(), /paint 101.*snow2D 520/);
  assert.match(log.format(), /context lost/);
  assert.doesNotMatch(log.format(), /180|page hidden/);
});
test('wraps homepage weather textures and hides dead weather WebGL canvases', () => {
  const names = [...readRepo('src/styles/weatherGlassSurface.css').matchAll(/^\s*--wg-([a-z-]+-svg(?:-dark|-light)?):/gm)].map((m) => m[1]);
  const site = readRepo('src/site/styles/tokensAndShell.css');
  assert.equal(names.length >= 9, true);
  for (const name of names) {
    assert.equal(site.includes(`--site-${name}: var(--wg-${name});`), true, name);
    assert.equal(site.includes(`--wg-${name}: -webkit-cross-fade(var(--site-${name}), var(--site-${name}), 100%);`), true, name);
  }
  const overlay = readRepo('src/components/ui/WeatherGlassThreeOverlay.tsx');
  assert.match(overlay, /bootGl\.isContextLost\(\) \|\| isSoftwareWebGlContext\(bootGl\)\) \{\s*hideDeadCanvas\(canvas, true\);/);
  assert.match(overlay, /const onContextLost = [^}]*hideDeadCanvas\(canvas, true\);/);
  assert.match(overlay, /const onContextRestored = [^}]*hideDeadCanvas\(canvas, false\);/);
});
test('ignores a stranded base pass at 6s, then waits only for GPU completion before checking link status', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let complete = false;
  const queries: number[] = [];
  const gl = {
    LINK_STATUS: 2,
    isContextLost: () => false,
    getExtension: () => ({ COMPLETION_STATUS_KHR: 1 }),
    getProgramParameter: (_: unknown, k: number) => { queries.push(k); return complete; },
  };
  const renderer = { info: { programs: [{ program: {} }] }, getContext: () => gl } as unknown as WebGLRenderer;
  const ready = waitForBasePrograms(renderer, [new Promise(() => {})], performance.now(), () => false);
  t.mock.timers.tick(5800);
  await flush();
  assert.equal(queries.length, 0);
  t.mock.timers.tick(200);
  await flush();
  assert.deepEqual(queries, [1]);
  complete = true;
  t.mock.timers.tick(16);
  await ready;
  assert.deepEqual(queries, [1, 1, 2]);
});
test('retries a broken scene import exactly once after one second', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const chunk = importSceneChunk(async () => { calls += 1; throw new Error('chunk failed'); });
  await flush();
  t.mock.timers.tick(999);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await assert.rejects(chunk, /chunk failed/);
  assert.equal(calls, 2);
});
