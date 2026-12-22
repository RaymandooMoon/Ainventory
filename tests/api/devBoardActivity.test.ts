// [UPM-OPS-06] Private development activity, through the real Worker router.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createWorkerHandler } from '../../worker/index.js';
import { DEV_BOARD_PATH } from '../../worker/devBoardTasks.js';

const url = 'https://ainvtry.com' + DEV_BOARD_PATH;
const start = {
  engine: 'OpenCode', role: 'forge', action: 'writing', phase: 'start',
  label: '코드 작성', task: '날씨 3단계', pr: 154, atIso: '2020-01-01T00:00:00Z',
};

function fixture() {
  const value = randomUUID();
  const data = new Map<string, unknown>();
  let reads = 0;
  const env = {
    DEV_BOARD_INGEST_TOKEN_SHA256: createHash('sha256').update(value).digest('hex'),
    DEV_BOARD_KV: {
      get: async (key: string) => { reads++; return data.get(key) ?? null; },
      put: async (key: string, body: string) => { data.set(key, JSON.parse(body)); },
    },
  };
  const worker = createWorkerHandler(async () => Response.json({ ok: false }, { status: 502 }));
  const post = (event: unknown, auth: string = value, type = 'application/json', method = 'POST') =>
    worker.fetch(new Request(url + '/activity', {
      method, headers: { 'content-type': type, ...(auth && { authorization: 'Bearer ' + auth }), origin: 'https://ainvtry.com' },
      body: method === 'POST' ? JSON.stringify(event) : undefined,
    }), env);
  const get = (status: number) => createWorkerHandler(async () => Response.json({ ok: status === 200 }, { status }))
    .fetch(new Request(url, { headers: { 'user-agent': 'Mozilla/5.0' } }), env);
  return { post, env, data, get, reads: () => reads };
}

test('[UPM-OPS-06] ingest fails closed before KV, without CORS or error details', async () => {
  const f = fixture();
  for (const auth of ['', randomUUID()]) {
    const response = await f.post(start, auth);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { ok: false });
    assert.equal(response.headers.has('access-control-allow-origin'), false);
  }
  const options = await f.post(null, undefined, undefined, 'OPTIONS');
  assert.equal(options.status, 405);
  assert.equal(options.headers.has('access-control-allow-origin'), false);
  f.env.DEV_BOARD_INGEST_TOKEN_SHA256 = '';
  assert.equal((await f.post(start)).status, 503);
  assert.equal(f.reads(), 0);
});

test('[UPM-OPS-06] ingest limits bytes, fields, phases and Korean titles before storage', async () => {
  const f = fixture();
  assert.equal((await f.post(start, undefined, 'text/plain')).status, 415);
  assert.equal((await f.post('가'.repeat(2800))).status, 413);
  for (const patch of [
    { engine: 'other' }, { role: 'other' }, { action: 'other' }, { phase: 'other' },
    { ok: true }, { phase: 'end' }, { label: '가'.repeat(49) }, { task: '나'.repeat(61) },
    { pr: 1.5 }, { extra: true }, { label: '<>' }, { atIso: 'yesterday' }, { atIso: '2026-02-30T00:00:00Z' },
  ]) assert.equal((await f.post({ ...start, ...patch })).status, 400);
  assert.equal((await f.post({ engine: 'board', action: 'waiting', needsYou: Array(6).fill('검토') })).status, 400);
  assert.equal(f.reads(), 0);
});

test('[UPM-OPS-06] start, heartbeat, board replacement and end preserve other actors and use server time', async () => {
  const f = fixture();
  const before = Date.now();
  const saved = () => (f.data.get('activity') as import('../../src/dev-hq/exec-slice/devLiveBoardModel.ts').BoardActivity);
  assert.equal((await f.post({ ...start, label: '코드\u0000 작성' })).status, 200);
  const actor = saved().actors.OpenCode!;
  assert.equal(actor.label, start.label);
  assert.ok(Date.parse(actor.lastSeenIso) >= before);
  assert.equal(saved().writtenAtIso, actor.lastSeenIso);
  assert.ok(Date.parse(actor.sinceIso) >= before - 86_400_000);
  await f.post({ ...start, phase: 'heartbeat', atIso: new Date().toISOString() });
  assert.equal(saved().actors.OpenCode?.sinceIso, actor.sinceIso);
  await f.post({ ...start, engine: 'Gemini' });
  for (const needsYou of [['검토'], ['결정']]) {
    assert.equal((await f.post({ engine: 'board', action: 'waiting', needsYou })).status, 200);
  }
  assert.equal((await f.post({ ...start, phase: 'end', label: '작성 끝', ok: false })).status, 200);
  const done = saved().actors.OpenCode!;
  assert.equal(done.action, 'idle');
  assert.deepEqual([done.label, done.task, done.pr], ['', '', null]);
  assert.deepEqual(done.lastDone, { label: '작성 끝', task: start.task, pr: 154, ok: false, atIso: done.lastSeenIso });
  assert.equal(saved().actors.Gemini?.action, 'writing');
  assert.deepEqual(saved().needsYou, ['결정']);
  await f.post(start);
  assert.deepEqual(saved().actors.OpenCode?.lastDone, done.lastDone);
  await f.post({ engine: 'board', action: 'waiting', needsYou: [] });
  assert.deepEqual(saved().needsYou, []);
});

test('[UPM-OPS-06] only a successful board GET reads and exposes normalized activity', async () => {
  const f = fixture();
  await f.post(start);
  const before = f.reads();
  for (const status of [401, 403, 503]) {
    const refused = await f.get(status);
    assert.equal(refused.status, status);
    assert.equal('activity' in (await refused.json() as object), false);
  }
  assert.equal(f.reads(), before);
  const raw = f.data.get('activity') as { actors: { OpenCode: object } };
  Object.assign(raw.actors.OpenCode, { unknown: true });
  const board = await (await f.get(200)).json() as { activity: typeof raw; claude: object };
  assert.ok(board.claude);
  assert.equal('unknown' in board.activity.actors.OpenCode, false);
  assert.equal('task' in board.activity.actors.OpenCode, true);
});

test('[UPM-OPS-06] future clocks cannot extend live work and KV read failures never erase other actors', async () => {
  const f = fixture();
  const result = await f.post({ ...start, atIso: '2099-01-01T00:00:00Z' }, undefined, 'application/json; charset=utf-8');
  assert.equal(result.status, 200);
  assert.equal(result.headers.has('access-control-allow-origin'), false);
  const saved = f.data.get('activity') as { actors: { OpenCode: { sinceIso: string; lastSeenIso: string } } };
  assert.equal(saved.actors.OpenCode.sinceIso, saved.actors.OpenCode.lastSeenIso);
  f.env.DEV_BOARD_KV.get = async () => { throw new Error(); };
  assert.equal((await f.post({ ...start, engine: 'Astra' })).status, 503);
  assert.equal(f.data.get('activity'), saved);
  const board = await (await f.get(200)).json() as { activity: unknown };
  assert.equal(board.activity, null);
});
