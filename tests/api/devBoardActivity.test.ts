// [UPM-OPS-06] Private development activity, through the real Worker router.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { BoardActivity } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';
import { isDevBoardDto } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';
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
    const body = await refused.json() as object;
    assert.equal('activity' in body, false);
    assert.equal('lines' in body, false);
    assert.equal('speakersWithLines' in body, false);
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
  assert.deepEqual([...f.data.keys()].sort(), [
    'activity:Dot', 'activity:OpenCode', 'activity:board', 'lines:Forge:Dot', 'lines:Forge:OpenCode',
  ]);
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

type Line = { text: string; atIso: string; task?: string };
type History = { lines: Line[] };

test('[UPM-OPS-06] only accepted work starts and ends speak, using the original action and server clock', async () => {
  const f = fixture();
  const run = { ...start, runId: 'speech-01', seq: 0 };
  const send = async (patch: object) => assert.equal((await f.post({ ...run, ...patch })).status, 200);
  await send({});
  const atIso = (await f.activity()).actors.OpenCode!.lastSeenIso;
  await send({});
  await send({ phase: 'heartbeat', seq: 1 });
  await send({ phase: 'end', seq: 2, ok: true });
  const forge = (f.data.get('lines:Forge:OpenCode') as History).lines;
  assert.equal(forge.length, 2);
  assert.deepEqual(forge[1], { text: "OpenCode가 '날씨 3단계' 코드 작성을 시작했어요", task: start.task, atIso });
  assert.equal(forge[0].text, "OpenCode가 '날씨 3단계' 코드 작성을 마쳤어요");
  const dot = { engine: 'Dot', role: 'mirror', action: 'reviewing', task: '첫 화면' };
  await send(dot);
  await send({ ...dot, phase: 'end', seq: 1, ok: false });
  assert.deepEqual((f.data.get('lines:Mirror:Dot') as History).lines.map(l => l.text),
    ["Dot이 '첫 화면' 리뷰 중 멈췄어요", "Dot이 '첫 화면' 리뷰를 시작했어요"]);
  await send({ engine: 'Gemini', role: 'design', action: 'designing', phase: 'end', ok: true });
  assert.equal((f.data.get('lines:Prism:Gemini') as History).lines[0].text, "Gemini가 '날씨 3단계' 시안 작업을 마쳤어요");
  await send({ engine: 'Claude', role: 'anchor' });
  await send({ engine: 'Claude', role: 'anchor', phase: 'end', seq: 1, ok: true });
  assert.equal(f.data.has('lines:Anchor'), false);
});

test('[UPM-OPS-06] two engines on the same character use separate keys and merge on read, and line write failures never fail activity', async () => {
  const f = fixture();
  assert.equal((await f.post({ ...start, engine: 'OpenCode', role: 'forge', task: '작업 하나' })).status, 200);
  assert.equal((await f.post({ ...start, engine: 'Claude', role: 'forge', task: '작업 둘' })).status, 200);
  assert.equal((f.data.get('lines:Forge:OpenCode') as History).lines.length, 1);
  assert.equal((f.data.get('lines:Forge:Claude') as History).lines.length, 1);
  const board = await (await f.get(200)).json() as { lines: (Line & { speaker: string })[]; speakersWithLines: string[] };
  assert.equal(board.lines.length, 2);
  assert.ok(board.lines.every(l => l.speaker === 'Forge'));
  assert.deepEqual(board.lines.map(l => l.task).sort(), ['작업 둘', '작업 하나']);
  assert.deepEqual(board.speakersWithLines, ['Forge']);

  const put = f.env.DEV_BOARD_KV.put;
  f.env.DEV_BOARD_KV.put = async (key: string, body: string) => {
    if (key.startsWith('lines:')) throw new Error('line write failed');
    return put(key, body);
  };
  const res = await f.post({ ...start, engine: 'Astra', role: 'forge', task: '실패 무시' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal((await f.activity()).actors.Astra?.task, '실패 무시');
  assert.equal(f.data.has('lines:Forge:Astra'), false);
});

test('[UPM-OPS-06] speaker history keeps the newest 20 per key, keeps the newest line of each speaker within 40 lines, and reports speakersWithLines even when pushed out', async () => {
  const f = fixture();
  for (let i = 0; i < 22; i++) await f.post({ ...start, task: '작업 ' + i });
  const stored = (f.data.get('lines:Forge:OpenCode') as History).lines;
  assert.equal(stored.length, 20);
  assert.equal(stored[0].task, '작업 21');
  assert.equal(stored[19].task, '작업 2');
  f.data.set('lines:Anchor', { lines: [{ text: '오래된 한마디', atIso: '2020-01-01T00:00:00.000Z' }] });
  for (const [j, [key, name]] of [
    ['lines:Mirror:Dot', 'Mirror'],
    ['lines:Prism:Gemini', 'Prism'],
    ['lines:Unknown:Claude', 'Unknown'],
  ].entries()) {
    f.data.set(key, { lines: Array.from({ length: 20 }, (_, i) => ({
      text: name, atIso: new Date(1700000000000 + i * 10 + j).toISOString(),
    })) });
  }
  const { lines, speakersWithLines } = await (await f.get(200)).json() as {
    lines: (Line & { speaker: string })[]; speakersWithLines: string[];
  };
  // The page accepts at most 40 lines, so the merge never sends more.
  assert.equal(lines.length, 40);
  // Anchor's only line is older than everything else, yet its newest line is kept.
  assert.equal(lines.filter(l => l.speaker === 'Anchor').length, 1);
  assert.equal(lines.at(-1)?.speaker, 'Anchor');
  assert.deepEqual(speakersWithLines, ['Anchor', 'Forge', 'Mirror', 'Prism']);
  assert.equal(isDevBoardDto({
    ok: true, generatedAtIso: new Date().toISOString(),
    github: { repos: [] }, approvals: { items: [] }, lines, speakersWithLines,
  }), true, 'the page accepts the merged lines');
  const newest40 = lines;
  assert.ok(newest40.every((l, i) => !i || l.atIso <= newest40[i - 1].atIso));
});

test('[UPM-OPS-06] Anchor lines stay verbatim with newlines and full length while invalid entries are dropped', async () => {
  const f = fixture();
  const atIso = '2026-12-22T01:00:00.000Z';
  const verbatim = '<b>첫 줄\n둘째 줄</b> ' + '가'.repeat(150);
  f.data.set('lines:Anchor', { lines: [
    null, 123, 'str', [], { atIso, text: '\n' }, { atIso, text: 1 }, { atIso: 'bad', text: 'invalid' },
    { atIso, text: 'bad', speaker: 'Fake' }, { atIso, text: 'wrong', speaker: 'Forge' },
    { atIso, text: verbatim, task: '나'.repeat(61), extra: true },
  ] });
  const get = f.env.DEV_BOARD_KV.get;
  f.env.DEV_BOARD_KV.get = async key => {
    if (key === 'lines:Prism:Gemini') throw new Error('unavailable');
    return get(key);
  };
  assert.deepEqual((await (await f.get(200)).json() as History).lines, [
    { speaker: 'Anchor', text: verbatim, atIso, task: '나'.repeat(60) },
  ]);
});

test('[UPM-OPS-06] templates put Korean particles on the verb noun for all work verbs, while idle and waiting stay silent', async () => {
  const f = fixture();
  const post = async (patch: object) => assert.equal((await f.post({ ...start, ...patch })).status, 200);
  await post({ engine: 'Astra', role: 'forge', action: 'fixing', task: '작업 1' });
  await post({ engine: 'Astra', role: 'forge', action: 'fixing', task: '작업 1', phase: 'end', ok: true });
  await post({ engine: 'Claude', role: 'forge', action: 'deploying', task: '작업 0' });
  await post({ engine: 'Claude', role: 'forge', action: 'deploying', task: '작업 0', phase: 'end', ok: true });
  await post({ engine: 'Dot', role: 'mirror', action: 'checking', task: '작업 2' });
  await post({ engine: 'Dot', role: 'mirror', action: 'checking', task: '작업 2', phase: 'end', ok: true });
  await post({ engine: 'Dot', role: 'mirror', action: 'reviewing', task: '첫 화면', phase: 'end', ok: true });
  await post({ engine: 'Gemini', role: 'design', action: 'designing', task: '작업 9' });
  await post({ engine: 'OpenCode', role: 'forge', action: 'idle', task: '날씨 3단계' });
  await post({ engine: 'OpenCode', role: 'forge', action: 'waiting', task: '날씨 3단계' });
  assert.deepEqual((f.data.get('lines:Forge:Claude') as History).lines.map(l => l.text), [
    "Claude가 '작업 0' 배포를 마쳤어요",
    "Claude가 '작업 0' 배포를 시작했어요",
  ]);
  assert.deepEqual((f.data.get('lines:Forge:Astra') as History).lines.map(l => l.text), [
    "Astra가 '작업 1' 리뷰 수정을 마쳤어요",
    "Astra가 '작업 1' 리뷰 수정을 시작했어요",
  ]);
  assert.deepEqual((f.data.get('lines:Mirror:Dot') as History).lines.map(l => l.text), [
    "Dot이 '첫 화면' 리뷰를 마쳤어요",
    "Dot이 '작업 2' 검사를 마쳤어요",
    "Dot이 '작업 2' 검사를 시작했어요",
  ]);
  assert.deepEqual((f.data.get('lines:Prism:Gemini') as History).lines.map(l => l.text), [
    "Gemini가 '작업 9' 시안 작업을 시작했어요",
  ]);
});
