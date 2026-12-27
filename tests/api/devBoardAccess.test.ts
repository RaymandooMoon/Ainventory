// [UPM-OPS-06] the /dev development board stays behind the office read lock, at the API and at the edge
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { maskEmail, resolveDevBoardReader } from '../../server/devBoardAccess.js';
import { createWorkerHandler } from '../../worker/index.js';
import { DEV_BOARD_PATH, normalizeDevBoardSnapshot } from '../../worker/devBoardTasks.js';

async function start(env: Record<string, string>, resolveBoardReader?: unknown) {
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
    resolveBoardReader,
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

for (const [mode, lock] of [['production', 'on'], ['production', 'off'], ['development', 'off']]) {
  test(`[UPM-OPS-06] ${mode} refuses the board without a chairman session (office lock ${lock})`, async () => {
    const office = await start({ NODE_ENV: mode, OAUTH_STATE_SECRET: 'b'.repeat(40), OFFICE_PLATFORM_READ_LOCK: lock });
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

test('[UPM-OPS-06] only the chairman account Google verified opens the board; others are told why', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-board-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 'b.db') });
  await db.exec('CREATE TABLE user_identities (user_id INTEGER, provider TEXT, provider_sub TEXT, provider_email TEXT, email_verified INTEGER)');
  const link = db.prepare('INSERT INTO user_identities VALUES (?, ?, ?, ?, ?)');
  await link.run(1, 'google', 's1', 'Chair@corp.test', 1);
  await link.run(2, 'google', 's2', 'someone@mail.test', 1);
  await link.run(4, 'google', 's4', 'chair@corp.test', 0);
  await link.run(5, 'apple', 's5', 'chair@corp.test', 1);
  // Google sign-in creates members, so none of these has the admin role.
  const users: Record<string, { id: number; email: string | null; role: string }> = {
    chairman: { id: 1, email: 'chair@corp.test', role: 'member' },
    someone: { id: 2, email: 'someone@mail.test', role: 'member' },
    typedAddress: { id: 3, email: 'chair@corp.test', role: 'member' },
    unverified: { id: 4, email: 'chair@corp.test', role: 'member' },
    apple: { id: 5, email: 'chair@corp.test', role: 'member' },
    noEmail: { id: 6, email: null, role: 'site_demo' },
  };
  const env = { CHAIRMAN_EMAIL: 'chair@corp.test' };
  const office = await start({ NODE_ENV: 'production', OAUTH_STATE_SECRET: 'b'.repeat(40) }, (req: never) =>
    resolveDevBoardReader(req, { db, env, resolveOptionalSessionUser: async (r) => users[r.headers['x-test-user']] ?? null }));
  const ask = async (user?: string) => {
    const res = await fetch(`${office.url}/invtry-hq/dev-board`, { headers: user ? { 'x-test-user': user } : {} });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  try {
    for (const user of ['someone', 'typedAddress', 'unverified', 'apple', 'chairman']) {
      const check = await fetch(new URL('../page-opens', office.url + '/'), {
        headers: { 'x-test-user': user, 'x-test-chairman': '1' }, // even a verified operator needs the owner account
      });
      assert.equal(check.status, user === 'chairman' ? 204 : 403);
      assert.equal(check.headers.get('X-Page-Owner'), user === 'chairman' ? 'verified' : null);
      assert.match(check.headers.get('Cache-Control')!, /no-store/);
    }
    const refused = { ok: false, error: 'CHAIRMAN_SESSION_REQUIRED' };
    assert.deepEqual(await ask(), { status: 401, body: { ...refused, reason: 'NOT_SIGNED_IN', account: null } });
    assert.deepEqual(await ask('someone'), { status: 403, body: { ...refused, reason: 'NOT_CHAIRMAN_ACCOUNT', account: 'so***@mail.test' } });
    for (const user of ['typedAddress', 'unverified', 'apple']) assert.equal((await ask(user)).status, 403, user);
    assert.equal((await ask('noEmail')).body.account, null);
    assert.equal(office.calls(), 0, 'a refused account does not trigger GitHub reads');
    const chairman = await ask('chairman');
    assert.equal(chairman.status, 200);
    assert.equal('github' in chairman.body, true);
  } finally {
    await office.close();
    closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const broken = await start({ NODE_ENV: 'production', OAUTH_STATE_SECRET: 'b'.repeat(40) }, async () => { throw new Error('db down'); });
  try {
    const res = await fetch(`${broken.url}/invtry-hq/dev-board`);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { ok: false, error: 'BOARD_READER_CHECK_FAILED' }, 'a failed lookup stays closed');
    assert.equal(broken.calls(), 0);
  } finally {
    await broken.close();
  }
  assert.equal(maskEmail('ab@x.test'), 'a***@x.test');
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
