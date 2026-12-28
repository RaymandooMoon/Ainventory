// [UPM-OPS-06] Private visit records
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkerHandler } from '../../worker/index.js';

const path = '/api/office-platform/v1/page-opens';
const html = '{{CEO_EMPLOYER_KO}} {{CEO_EMPLOYER_EN}}';
const headers = {
  'User-Agent': 'Example Mobile/123',
  Cookie: 'other=ignored; ainventory_token=private',
  'CF-Connecting-IP': '192.0.2.1',
  Referer: 'https://News.example.com:8080/private?x=secret',
};

function setup(enabled = true, upstream: typeof fetch = async () => new Response(null, { status: 403 })) {
  const worker = createWorkerHandler(upstream, enabled);
  const tasks: Promise<unknown>[] = [];
  const writes: unknown[][] = [];
  const env = {
    ASSETS: { fetch: async () => new Response(html, { headers: { 'Content-Type': 'text/html' } }) },
    DEV_BOARD_KV: {
      get: async (): Promise<unknown> => ({ CEO_EMPLOYER_KO: '예시', CEO_EMPLOYER_EN: 'Example' }),
      put: async (...args: unknown[]) => { writes.push(args); },
      list: async (_options: unknown): Promise<unknown> => { throw Error('unavailable'); },
    },
  };
  function visit(route: string, init: RequestInit = {}, verifiedBot = false) {
    const req = Object.assign(new Request('https://example.test' + route, { headers, ...init }),
      { cf: { country: 'KR', botManagement: { verifiedBot } } });
    return worker.fetch(req, env, { waitUntil: p => tasks.push(p) });
  }
  return { visit, tasks, writes, env };
}

test('only normalized fields are stored, with unique per-open keys and absolute expiry', async () => {
  const { visit, writes, tasks } = setup();
  await visit('/?source=linkedin&email=private');
  await visit('/ceo/?source=private', { headers: { ...headers, 'User-Agent': 'Desktop', Referer: 'https://192.0.2.1/' } });
  await visit('/index.html', { headers: { ...headers, Referer: 'https://bad_host.example/' } });
  await Promise.all(tasks);
  assert.equal(writes.length, 3);
  assert.equal(new Set(writes.map(w => w[0])).size, 3);
  for (const [i, write] of writes.entries()) {
    const [key, , options] = write;
    const time = (options as {metadata: {time: number}}).metadata.time;
    assert.ok(Math.abs(Date.now() - time) < 5000);
    assert.match(String(key), /^opens:\d+:[0-9a-f-]{36}$/);
    assert.deepEqual(write, [key, '', { expiration: Math.floor(time / 1000) + 90 * 86400, metadata: {
      time, page: i === 1 ? 'intro' : 'home', country: 'KR', referrer: i ? null : 'example.com',
      device: i === 1 ? 'PC' : 'phone', source: ['linkedin', 'other', null][i],
    } }]);
  }
});

test('referrers retain only the ICANN registrable domain, including on private hosts', async () => {
  for (const [host, expected] of [
    ['user-123.example.com', 'example.com'],
    ['user-123.news.example.co.uk.', 'example.co.uk'],
    ['user-123.github.io', 'github.io'],
    ['user-123.bücher.de', 'xn--bcher-kva.de'],
    ['192.0.2.1', null],
    ['[2001:db8::1]', null],
    ['user-123.example.invalid', null],
    ['co.uk', null],
    ['localhost', null],
    ['bad_host.example.com', null],
  ] as const) {
    const { visit, tasks, writes } = setup();
    await visit('/', { headers: { ...headers, Referer: 'https://' + host + '/user-123?id=user-123' } });
    await Promise.all(tasks);
    assert.equal(writes.length, 1);
    assert.doesNotMatch(JSON.stringify(writes), /user-123/);
    assert.equal((writes[0][2] as { metadata: { referrer: string | null } }).metadata.referrer, expected, host);
  }
});

test('default off, bots, prefetch, non-pages, redirects and failed renders schedule nothing', async () => {
  const off = setup(false);
  await createWorkerHandler().fetch(new Request('https://example.test/', { headers }), off.env,
    { waitUntil: () => assert.fail() });
  assert.equal(off.writes.length, 0);
  await off.visit('/ceo/');
  assert.equal(off.tasks.length, 0);
  const { visit, tasks, env } = setup();
  for (const route of ['/ceo', '/ceo/index.html', '/privacy/', '/ceo/img/icon.png', '/other']) await visit(route);
  for (const route of ['/', '/ceo/']) {
    for (const method of ['HEAD', 'POST']) await visit(route, { method });
    await visit(route, {}, true);
    await visit(route, { headers: { 'User-Agent': 'Googlebot' } });
    await visit(route, { headers: { ...headers, 'Sec-Purpose': 'prefetch' } });
  }
  env.DEV_BOARD_KV.get = async () => null;
  assert.equal((await visit('/ceo/')).status, 503);
  for (const status of [301, 304, 404, 503]) {
    env.ASSETS.fetch = async () => new Response(null, { status });
    await visit('/');
    await visit('/fallback', { headers: { ...headers, Accept: 'text/html' } });
  }
  env.ASSETS.fetch = async () => new Response('text');
  await visit('/');
  assert.equal(tasks.length, 0);
});

test('writes never hold up a page or propagate failure', { timeout: 1500 }, async () => {
  const { env, visit, tasks } = setup();
  env.DEV_BOARD_KV.put = () => { throw Error(); };
  assert.equal(await (await visit('/')).text(), html);
  env.DEV_BOARD_KV.put = async () => { throw Error(); };
  assert.equal((await visit('/ceo/')).status, 200);
  await Promise.all(tasks);
  env.DEV_BOARD_KV.put = () => new Promise(() => {});
  assert.equal((await visit('/')).status, 200);
  assert.equal(tasks.length, 3);
});

test('only a positive owner check permits a bounded, private list', async () => {
  let auth = new Response('unexpected success');
  const { env, visit } = setup(true, async (input, init) => {
    assert.equal(new URL(String(input)).search, '');
    assert.equal(new Headers(init?.headers).get('Cookie'), 'ainventory_token=private');
    return auth;
  });
  let reads = 0;
  env.DEV_BOARD_KV.list = async options => {
    reads++;
    assert.deepEqual(options, { prefix: 'opens:', limit: 100, cursor: 'next' });
    const row = { time: Date.now(), page: 'home' };
    return { keys: [{ name: 'opens:1', metadata: row, expiration: Date.now()/1000 + 100 },
      { name: 'opens:2', metadata: row, expiration: 1 }], list_complete: true };
  };
  for (const status of [200, 204, 302, 401, 403, 503]) {
    auth = new Response(null, { status });
    const response = await visit(path);
    assert.ok(response.status >= 400);
    assert.match(response.headers.get('Cache-Control')!, /no-store/);
    assert.match(response.headers.get('X-Robots-Tag')!, /noindex/);
  }
  assert.equal(reads, 0);
  auth = new Response(null, { status: 204, headers: { 'X-Page-Owner': 'verified' } });
  assert.equal((await visit(path, { headers: { 'X-Page-Owner': 'verified' } })).status, 403);
  assert.equal((await visit(path, { method: 'POST' })).status, 405);
  const result = await visit(path + '?cursor=next');
  assert.equal(result.status, 200);
  assert.match(result.headers.get('Cache-Control')!, /no-store/);
  assert.match(result.headers.get('X-Robots-Tag')!, /noindex/);
  assert.equal((await result.json()).count, 1);
  assert.equal(reads, 1);
});
