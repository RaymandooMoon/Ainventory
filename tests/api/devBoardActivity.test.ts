// [UPM-OPS-06] Private development activity, through the real Worker router.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { BoardActivity } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';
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
  const activity = async () => ((await (await get(200)).json()) as { activity: BoardActivity }).activity;
  return { post, env, data, get, activity, reads: () => reads };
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
    { seq: 0 }, { runId: 'run_0001' },
    ...[null, 12345678, 'short01', 'a'.repeat(41), 'run.0001'].map(runId => ({ runId, seq: 0 })),
    ...[null, '1', -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map(seq => ({ runId: 'run_0001', seq })),
    { pr: 0 }, { pr: -1 }, { pr: 1.5 }, { extra: true }, { label: '<>' }, { atIso: 'yesterday' }, { atIso: '2026-02-30T00:00:00Z' },
  ]) assert.equal((await f.post({ ...start, ...patch })).status, 400);
  assert.equal((await f.post({ engine: 'board', action: 'waiting', needsYou: Array(6).fill('검토') })).status, 400);
  assert.equal(f.reads(), 0);
});

test('[UPM-OPS-06] stale sequences and finished runs are acknowledged without rewriting activity', async () => {
  const f = fixture();
  const run = { ...start, runId: 'Run_01-a', seq: 0 };
  const ignored = async (event: object) => {
    const before = f.data.get('activity:OpenCode');
    const response = await f.post(event);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, ignored: true });
    assert.equal(f.data.get('activity:OpenCode'), before);
  };
  assert.equal((await f.post(run)).status, 200);
  await ignored(run);
  assert.equal((await f.post({ ...run, phase: 'heartbeat', seq: 2 })).status, 200);
  await ignored({ ...run, phase: 'end', ok: true, seq: 1 });
  assert.equal((await f.post({ ...run, phase: 'end', ok: true, seq: 3 })).status, 200);
  await ignored({ ...run, phase: 'heartbeat', seq: 4 });
  assert.equal((await f.activity()).actors.OpenCode?.action, 'idle');
  const otherEngine = await f.post({ ...run, engine: 'Gemini' });
  assert.deepEqual(await otherEngine.json(), { ok: true });
  const nextRun = await f.post({ ...run, runId: 'b'.repeat(40) });
  assert.deepEqual(await nextRun.json(), { ok: true });
  assert.equal((await f.post(start)).status, 200);
  await ignored(run);
  const actor = (await f.activity()).actors.OpenCode!;
  assert.equal(actor.action, 'writing');
  assert.equal('endedRunIds' in actor, false);
});

test('[UPM-OPS-06] a newer run can only be replaced by another run\'s start, not by its late events', async () => {
  const f = fixture();
  assert.equal((await f.post({ ...start, runId: 'run-old-1', seq: 0 })).status, 200);
  assert.equal((await f.post({ ...start, label: '리뷰 수정', runId: 'run-new-1', seq: 0 })).status, 200);
  for (const late of [
    { ...start, runId: 'run-old-1', seq: 1, phase: 'heartbeat' },
    { ...start, runId: 'run-old-1', seq: 2, phase: 'end', ok: true },
  ]) {
    const response = await f.post(late);
    assert.deepEqual(await response.json(), { ok: true, ignored: true });
  }
  const actor = (await f.activity()).actors.OpenCode!;
  assert.equal(actor.label, '리뷰 수정');
  assert.equal(actor.action, 'writing');
});

test('[UPM-OPS-06] replaying a board event cannot restore cleared decisions', async () => {
  const f = fixture();
  const event = { engine: 'board', action: 'waiting', needsYou: ['검토'], runId: 'board-01', seq: 0 };
  assert.equal((await f.post(event)).status, 200);
  assert.equal((await f.post({ ...event, needsYou: [], seq: 1 })).status, 200);
  const replay = await f.post(event);
  assert.deepEqual(await replay.json(), { ok: true, ignored: true });
  assert.deepEqual((await f.activity()).needsYou, []);
});

test('[UPM-OPS-06] each engine remembers only its 20 most recently finished runs', async () => {
  const f = fixture();
  const ids = Array.from({ length: 21 }, (_, i) => `finished-${i}`);
  for (const runId of ids) {
    assert.equal((await f.post({ ...start, runId, seq: 0 })).status, 200);
    assert.equal((await f.post({ ...start, runId, seq: 1, phase: 'end', ok: true })).status, 200);
  }
  const saved = f.data.get('activity:OpenCode') as { lastRunId: string; lastSeq: number; endedRunIds: string[] };
  assert.equal(saved.lastRunId, ids.at(-1));
  assert.equal(saved.lastSeq, 1);
  assert.deepEqual(saved.endedRunIds, ids.slice(1));
});

test('[UPM-OPS-06] start, heartbeat, board replacement and end preserve other actors and use server time', async () => {
  const f = fixture();
  const before = Date.now();
  assert.equal((await f.post({ ...start, label: '코드\u0000 작성' })).status, 200);
  const initial = await f.activity();
  const actor = initial.actors.OpenCode!;
  assert.equal(actor.label, start.label);
  assert.ok(Date.parse(actor.lastSeenIso) >= before);
  assert.equal(initial.writtenAtIso, actor.lastSeenIso);
  assert.ok(Date.parse(actor.sinceIso) >= before - 86_400_000);
  await f.post({ ...start, phase: 'heartbeat', atIso: new Date().toISOString() });
  assert.equal((await f.activity()).actors.OpenCode?.sinceIso, actor.sinceIso);
  await f.post({ ...start, engine: 'Gemini' });
  for (const needsYou of [['검토'], ['결정']]) {
    assert.equal((await f.post({ engine: 'board', action: 'waiting', needsYou })).status, 200);
  }
  assert.equal((await f.post({ ...start, phase: 'end', label: '작성 끝', ok: false })).status, 200);
  const combined = await f.activity();
  const done = combined.actors.OpenCode!;
  assert.equal(done.action, 'idle');
  assert.deepEqual([done.label, done.task, done.pr], ['', '', null]);
  assert.deepEqual(done.lastDone, { label: '작성 끝', task: start.task, pr: 154, ok: false, atIso: done.lastSeenIso });
  assert.equal(combined.actors.Gemini?.action, 'writing');
  assert.deepEqual(combined.needsYou, ['결정']);
  await f.post(start);
  assert.deepEqual((await f.activity()).actors.OpenCode?.lastDone, done.lastDone);
  await f.post({ engine: 'board', action: 'waiting', needsYou: [] });
  assert.deepEqual((await f.activity()).needsYou, []);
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
  const raw = f.data.get('activity:OpenCode') as object;
  Object.assign(raw, { unknown: true });
  const board = await (await f.get(200)).json() as { activity: { actors: { OpenCode: object } }; claude: object };
  assert.ok(board.claude);
  assert.equal('unknown' in board.activity.actors.OpenCode, false);
  assert.equal('task' in board.activity.actors.OpenCode, true);
});

test('[UPM-OPS-06] future clocks cannot extend live work and KV read failures never erase other actors', async () => {
  const f = fixture();
  const result = await f.post({ ...start, atIso: '2099-01-01T00:00:00Z' }, undefined, 'application/json; charset=utf-8');
  assert.equal(result.status, 200);
  assert.equal(result.headers.has('access-control-allow-origin'), false);
  const saved = f.data.get('activity:OpenCode');
  const actor = (await f.activity()).actors.OpenCode!;
  assert.equal(actor.sinceIso, actor.lastSeenIso);
  f.env.DEV_BOARD_KV.get = async () => { throw new Error(); };
  assert.equal((await f.post({ ...start, engine: 'Astra' })).status, 503);
  assert.equal(f.data.get('activity:OpenCode'), saved);
  const board = await (await f.get(200)).json() as { activity: unknown };
  assert.equal(board.activity, null);
});

test('[UPM-OPS-06] concurrent writers with stale reads cannot overwrite another engine or board clear', async () => {
  const f = fixture();
  const get = f.env.DEV_BOARD_KV.get;
  f.env.DEV_BOARD_KV.get = async () => null;
  const responses = await Promise.all([
    f.post({ ...start, phase: 'end', ok: true }),
    f.post({ ...start, engine: 'Dot', pr: null }),
    f.post({ engine: 'board', action: 'waiting', needsYou: ['검토'] }),
  ]);
  assert.ok(responses.every(response => response.status === 200));
  assert.deepEqual([...f.data.keys()].sort(), ['activity:Dot', 'activity:OpenCode', 'activity:board']);
  f.env.DEV_BOARD_KV.get = get;
  const combined = await f.activity();
  assert.deepEqual(combined.needsYou, ['검토']);
  assert.equal(combined.actors.Dot?.pr, null);
  await f.post({ engine: 'board', action: 'waiting', needsYou: [] });
  await f.post({ ...start, engine: 'Dot', phase: 'heartbeat' });
  const cleared = await f.activity();
  assert.deepEqual(cleared.needsYou, []);
  assert.equal(cleared.actors.OpenCode?.lastDone?.ok, true);
});

test('[UPM-OPS-06] actor events never renew expired decisions', async t => {
  const f = fixture();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await f.post({ engine: 'board', action: 'waiting', needsYou: ['검토'] });
  const decisionTime = new Date(now).toISOString();
  now += 600001;
  await f.post(start);
  const activity = await f.activity();
  assert.equal(activity.writtenAtIso, new Date(now).toISOString());
  assert.equal(activity.needsYouAtIso, decisionTime);
  assert.deepEqual(activity.needsYou, []);
});

test('[UPM-OPS-06] stale and idle actors start a new clamped duration on heartbeat', async t => {
  const f = fixture();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await f.post(start);
  now += 600001;
  await f.post({ ...start, phase: 'heartbeat' });
  assert.equal((await f.activity()).actors.OpenCode?.sinceIso, new Date(now - 86_400_000).toISOString());
  await f.post({ ...start, action: 'idle' });
  const atIso = new Date(now).toISOString();
  await f.post({ ...start, phase: 'heartbeat', atIso });
  assert.equal((await f.activity()).actors.OpenCode?.sinceIso, atIso);
});
