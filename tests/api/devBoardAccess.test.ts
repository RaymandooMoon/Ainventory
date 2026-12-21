// [UPM-OPS-06] the /dev development board stays behind the office read lock, at the API and at the edge
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { createWorkerHandler } from '../../worker/index.js';
import { DEV_BOARD_PATH, normalizeDevBoardSnapshot } from '../../worker/devBoardTasks.js';

async function start(env: Record<string, string>) {
  const app = express();
  let githubCalls = 0;
  app.use('/api/office-platform/v1', createOfficePlatformRouter({
    env,
    apiKey: ['k', 'board', 'test'].join('-'),
    hmacSecret: ['h', 'board', 'test'].join('-'),
    fetchImpl: async () => {
      githubCalls += 1;
      return new Response('[]', { status: 200 });
    },
    resolveOperatorSession: async (req: { headers?: Record<string, string> }) => ({ ok: req.headers?.['x-test-chairman'] === '1' }),
  } as never));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/api/office-platform/v1/tenants`,
    calls: () => githubCalls,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

for (const lock of ['on', 'off']) {
  test(`[UPM-OPS-06] production refuses the board without a chairman session (office lock ${lock})`, async () => {
    const office = await start({ NODE_ENV: 'production', OAUTH_STATE_SECRET: 'b'.repeat(40), OFFICE_PLATFORM_READ_LOCK: lock });
    try {
      const anon = await fetch(`${office.url}/invtry-hq/dev-board`);
      assert.equal(anon.status, 401);
      assert.equal('github' in ((await anon.json()) as object), false);
      const viewLink = crypto.createHmac('sha256', 'b'.repeat(40)).update('office-read-token.v1').digest('hex');
      const guest = await fetch(`${office.url}/invtry-hq/dev-board`, { headers: { 'x-office-read-token': viewLink } });
      assert.equal(guest.status, 401, 'the view-only share link does not open the board');
      assert.equal(office.calls(), 0, 'a refused visitor does not trigger GitHub reads');
      const chairman = await fetch(`${office.url}/invtry-hq/dev-board`, { headers: { 'x-test-chairman': '1' } });
      assert.equal(chairman.status, 200);
      assert.equal(chairman.headers.get('cache-control'), 'no-store');
      const body = (await chairman.json()) as { ok: boolean; approvals: { count: number } };
      assert.equal(body.ok, true);
      assert.equal((await fetch(`${office.url}/other-co/dev-board`, { headers: { 'x-test-chairman': '1' } })).status, 404);
    } finally {
      await office.close();
    }
  });
}

test('[UPM-OPS-06] an explicitly set read token does not open the board either', async () => {
  const token = ['explicit', 'read', 'link'].join('-');
  const office = await start({ NODE_ENV: 'production', OFFICE_PLATFORM_READ_TOKEN: token });
  try {
    assert.equal((await fetch(`${office.url}/invtry-hq/state`, { headers: { 'x-office-read-token': token } })).status, 200);
    assert.equal((await fetch(`${office.url}/invtry-hq/dev-board`, { headers: { 'x-office-read-token': token } })).status, 401);
    assert.equal(office.calls(), 0);
  } finally {
    await office.close();
  }
});

const snapshot = { writtenAtIso: '2026-12-21T21:00:00Z', tasks: [{ title: 'Private task', state: 'working', step: 's', secretField: 'x' }], engines: [] };

function edge(upstream: Response, kv: unknown) {
  const worker = createWorkerHandler((async () => upstream) as never);
  return worker.fetch(new Request(`https://ainvtry.com${DEV_BOARD_PATH}`, { headers: { 'user-agent': 'Mozilla/5.0' } }), { DEV_BOARD_KV: kv } as never);
}

test('[UPM-OPS-06] the edge adds Claude tasks only after the API let the reader in', async () => {
  let reads = 0;
  const kv = { get: async () => { reads += 1; return snapshot; } };
  const refused = await edge(Response.json({ ok: false }, { status: 401 }), kv);
  assert.equal(refused.status, 401);
  assert.equal((await refused.text()).includes('Private task'), false);
  assert.equal(reads, 0);

  const allowed = await edge(Response.json({ ok: true, github: {} }), kv);
  const body = (await allowed.json()) as { claude: { status: string; tasks: Array<Record<string, unknown>> } };
  assert.equal(body.claude.status, 'ok');
  assert.equal(body.claude.tasks[0].title, 'Private task');
  assert.equal('secretField' in body.claude.tasks[0], false, 'unknown fields are dropped');

  const unbound = (await (await edge(Response.json({ ok: true }), undefined)).json()) as { claude: { status: string } };
  assert.equal(unbound.claude.status, 'not_connected');
  const broken = (await (await edge(Response.json({ ok: true }), { get: async () => { throw new Error('kv'); } })).json()) as { claude: { status: string } };
  assert.equal(broken.claude.status, 'unreadable');
});

test('[UPM-OPS-06] a snapshot without a written time is refused, and odd numbers become unknown', () => {
  assert.equal(normalizeDevBoardSnapshot({ tasks: [] }).status, 'invalid');
  const ok = normalizeDevBoardSnapshot({ ...snapshot, engines: [{ name: 'Gemini', fiveHourLeftPct: 140, weeklyLeftPct: 82.4 }] });
  assert.equal(ok.engines[0].fiveHourLeftPct, null);
  assert.equal(ok.engines[0].weeklyLeftPct, 82);
});
