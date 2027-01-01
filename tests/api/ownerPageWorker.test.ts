// [UPM-OPS-06] the owner's private page opens with the /dev board's own lock, and with nothing else
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeAppReturnTo } from '../../server/googleOAuthService.js';
import { createWorkerHandler } from '../../worker/index.js';
import { DEV_BOARD_PATH } from '../../worker/devBoardTasks.js';
import { normalizeOwnerPage, OWNER_PAGE_DATA_PATH, OWNER_PAGE_KV_KEY } from '../../worker/ownerPage.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const ORIGIN = 'https://ainvtry.com';
const SESSION = ['ainventory_token', 'owner-session'].join('=');
const STORED = { title: 'Sample', css: 'p{margin:0}', body: '<p id="x"></p>', script: 'x.textContent=PAGE_DATA.word', data: { word: 'stored-secret-word' }, note: 'dropped' };

/** A worker whose API knows one session, with a count of what reached KV and the API. */
function site(stored: unknown = STORED, api?: () => Response) {
  const seen = { kv: [] as string[], api: [] as string[] };
  const handler = createWorkerHandler((async (input: string, init: RequestInit) => {
    const url = new URL(input);
    seen.api.push(`${init.method} ${url.pathname}${url.search}`);
    if (api) return api();
    const cookie = new Headers(init.headers).get('cookie');
    if (cookie === SESSION) return Response.json({ ok: true, github: {} });
    return Response.json(
      { ok: false, error: 'CHAIRMAN_SESSION_REQUIRED', reason: 'NOT_SIGNED_IN', account: null },
      { status: cookie ? 403 : 401 }
    );
  }) as never);
  const env = {
    ASSETS: { fetch: async () => new Response('home page', { headers: { 'Content-Type': 'text/html' } }) },
    DEV_BOARD_KV: {
      get: async (key: string) => {
        seen.kv.push(key);
        if (stored instanceof Error) throw stored;
        return stored;
      },
    },
  };
  const ask = (pathname: string, headers: Record<string, string> = {}, method = 'GET') =>
    handler.fetch(new Request(ORIGIN + pathname, { method, headers: { 'user-agent': 'Mozilla/5.0', ...headers } }), env as never);
  return { ask, seen };
}

function assertPrivateHeaders(res: Response) {
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(res.headers.get('x-robots-tag') ?? '', /noindex, nofollow/);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
}

test('[UPM-OPS-06] the page itself is the same neutral sign-in notice for everyone', async () => {
  const { ask, seen } = site();
  const strip = (html: string) => html.replace(/nonce="[^"]+"/g, '');
  const pages: string[] = [];
  for (const [address, headers] of [['/team', {}], ['/team/', {}], ['/team', { cookie: SESSION }]] as const) {
    const res = await ask(address, headers);
    const html = await res.text();
    assert.equal(res.status, 200);
    assertPrivateHeaders(res);
    assert.match(html, /<meta name="robots" content="noindex, nofollow/);
    assert.match(html, /<title>iNVTRY<\/title>/);
    assert.equal(html.includes('stored-secret-word'), false);
    pages.push(strip(html));
  }
  assert.equal(new Set(pages).size, 1);
  assert.deepEqual(seen, { kv: [], api: [] }, 'the page answer reads nothing');
  assert.equal((await ask('/team', {}, 'POST')).status, 405);
  assert.equal(await (await ask('/team', {}, 'HEAD')).text(), '');
});

test('[UPM-OPS-06] only code with this answer\'s nonce runs, and the stored page gets no access to the site', async () => {
  const { ask } = site();
  const [first, second] = [await ask('/team'), await ask('/team')];
  const policy = first.headers.get('content-security-policy') ?? '';
  const nonce = policy.match(/script-src 'nonce-([^']+)';/)?.[1] ?? '';
  assert.ok(nonce.length >= 22);
  assert.equal((second.headers.get('content-security-policy') ?? '').includes(nonce), false);
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.doesNotMatch(policy, /script-src[^;]*unsafe|https?:/);
  const html = await first.text();
  assert.deepEqual([...html.matchAll(/^<script[^>]*>/gm)].map((m) => m[0]), [`<script nonce="${nonce}">`]);
  assert.ok(html.includes("setAttribute('sandbox','allow-scripts')"));
  assert.equal(html.includes('allow-same-origin'), false);
});

test('[UPM-OPS-06] without the owner\'s session the data address gives the refusal and nothing else', async () => {
  for (const [headers, status] of [
    [{}, 401],
    [{ cookie: 'ainventory_token=someone-else' }, 403],
    [{ 'x-office-read-token': 'view-link', authorization: 'Bearer wrong' }, 401],
  ] as const) {
    const { ask, seen } = site();
    const res = await ask(OWNER_PAGE_DATA_PATH, headers);
    assert.equal(res.status, status);
    assertPrivateHeaders(res);
    assert.deepEqual(await res.json(), { ok: false, error: 'CHAIRMAN_SESSION_REQUIRED' });
    assert.deepEqual(seen, { kv: [], api: [`GET ${DEV_BOARD_PATH}`] }, 'a refused visitor never reaches KV');

    const missing = await site(null).ask(OWNER_PAGE_DATA_PATH, headers);
    assert.equal(missing.status, status, 'a stranger cannot tell whether anything is stored');
  }
});

test('[UPM-OPS-06] the board\'s other keys are not passed on, so only a signed-in session opens it', async () => {
  const passed: string[][] = [];
  const handler = createWorkerHandler((async (_input: string, init: RequestInit) => {
    passed.push([...new Headers(init.headers).keys()]);
    return Response.json({ ok: false }, { status: 401 });
  }) as never);
  const keys = ['authorization', 'x-chairman-token', 'x-dev-hq-worker-token', 'x-office-api-key', 'x-office-read-token'];
  const res = await handler.fetch(
    new Request(ORIGIN + OWNER_PAGE_DATA_PATH, { headers: { 'user-agent': 'Mozilla/5.0', cookie: SESSION, ...Object.fromEntries(keys.map((k) => [k, 'value'])) } }),
    {} as never
  );
  assert.equal(res.status, 401);
  assert.equal(passed.length, 1);
  assert.ok(passed[0].includes('cookie'));
  for (const key of keys) assert.equal(passed[0].includes(key), false, key);
});

test('[UPM-OPS-06] anything but a clear yes from the API stays closed', async () => {
  const answers: Array<() => Response> = [
    () => Response.json({ ok: false, error: 'BOARD_READER_CHECK_FAILED' }, { status: 503 }),
    () => new Response(null, { status: 302, headers: { Location: '/login' } }),
    () => Response.json({ ok: false }),
    () => new Response('<html>maintenance</html>'),
    () => new Response(null, { status: 204 }),
    () => { throw new Error('network'); },
  ];
  for (const answer of answers) {
    const { ask, seen } = site(STORED, answer);
    const res = await ask(OWNER_PAGE_DATA_PATH, { cookie: SESSION });
    assert.equal(res.status, 503);
    assertPrivateHeaders(res);
    assert.equal((await res.text()).includes('stored-secret-word'), false);
    assert.deepEqual(seen.kv, []);
  }
});

test('[UPM-OPS-06] the owner gets the stored page, and a plain 404 while there is none', async () => {
  const { ask, seen } = site();
  const res = await ask(`${OWNER_PAGE_DATA_PATH}?refresh=1`, { cookie: SESSION });
  assert.equal(res.status, 200);
  assertPrivateHeaders(res);
  const { note, ...page } = STORED;
  assert.equal(note, 'dropped');
  assert.deepEqual(await res.json(), { ok: true, page });
  assert.deepEqual(seen, { kv: [OWNER_PAGE_KV_KEY], api: [`GET ${DEV_BOARD_PATH}`] });
  assert.equal((await ask(OWNER_PAGE_DATA_PATH, { cookie: SESSION }, 'POST')).status, 405);

  for (const stored of [null, {}, { ...STORED, script: 1 }, { ...STORED, data: null }, new Error('kv')]) {
    const none = await site(stored).ask(OWNER_PAGE_DATA_PATH, { cookie: SESSION });
    assert.equal(none.status, 404);
    assertPrivateHeaders(none);
    assert.deepEqual(await none.json(), { ok: false, error: 'NOT_FOUND' });
  }
  assert.equal(normalizeOwnerPage(undefined), null);
});

test('[UPM-OPS-06] sign-in comes back to the page, on one origin', async () => {
  const { ask, seen } = site();
  const html = await (await ask('/team')).text();
  assert.ok(html.includes('href="/api/auth/google/start?returnTo=%2Fdev%2Fteam"'));
  assert.equal(sanitizeAppReturnTo('/dev/team'), '/dev/team', 'the sign-in accepts this path as it is');
  const back = await ask('/dev/team?auth_result=google_ok');
  assert.equal(back.status, 302);
  assert.equal(back.headers.get('location'), '/team');
  assertPrivateHeaders(back);
  assert.deepEqual(seen.api, []);
  const www = await createWorkerHandler().fetch(new Request('https://www.ainvtry.com/team'), {} as never);
  assert.equal(www.headers.get('location'), 'https://ainvtry.com/team');
});

test('[UPM-OPS-06] the worker answers the page, and no public file announces it', () => {
  const wrangler = fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8');
  for (const route of ['"/team"', '"/team/"', '"/dev/*"', '"/api/*"']) assert.ok(wrangler.includes(route), route);
  for (const file of ['site/public/sitemap.xml', 'site/public/robots.txt', 'site/public/_headers', 'site/index.html']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /\/team\b|owner-page/, file);
  }
});
