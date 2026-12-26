// [UPM-OPS-06] a view-only read token never opens private rooms; project files and CBT reports belong to invtry-hq only
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { verifyHqRealtimeTicket } from '../../src/shared/hqRealtimeTicket.js';
import { isPrivateWorkerJob } from '../../server/officePrivateItems.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { buildExecutiveProjectFocus } from '../../server/realProjectTelemetryService.js';

const READ = ['read', 'explicit'].join('-');
const API = ['k', 'prod', 'test'].join('-');
const ISSUED_READ = ['off', 'read', 'tenant'].join('_');
const ISSUED_API = ['off', 'live', 'tenant'].join('_');
const REPORT = 'closet photo upload stops';
const sha = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

/** Rows the router reads: one private and one public message per tenant, one CBT report, one tenant with issued keys. */
function fakeDb() {
  const state = JSON.stringify({
    ainTalkMessages: [
      { id: 1, roomId: 'ceo-dm', bodyKo: 'private note', isPrivate: true },
      { id: 2, roomId: 'all-hands', bodyKo: 'public note', isPrivate: false, fromPublicOnly: true },
      // An answer from before the mark may have been written with private notes at hand.
      { id: 4, roomId: 'product', senderKind: 'employee', bodyKo: 'private note repeated', isPrivate: false },
      { id: 3, roomId: 'finance', bodyKo: 'note from before the mark' },
    ],
    approvals: [{ id: 'apr_1', title: 'own approval', status: 'pending', isPrivate: false }],
  });
  return {
    exec: async () => {},
    prepare: (sql: string) => ({
      run: async () => ({ changes: 1 }),
      get: async (tenantId: string) => {
        if (/FROM office_platform_tenants/.test(sql)) return { state_json: state, updated_at: '2026-01-01T00:00:00.000Z' };
        if (/FROM office_platform_packs/.test(sql) && tenantId === 'issued-co') {
          return { tenant_id: tenantId, pack_json: '{}', api_key_hash: sha(ISSUED_API), read_token_hash: sha(ISSUED_READ), updated_at: '2026-01-01' };
        }
        return undefined;
      },
      all: async () =>
        /cbt_feedback_reports/.test(sql)
          ? [{ id: 7, category: 'bug', severity: 'p0_crash', message: REPORT, route: '/closet', status: 'new', open_count: 1, p0_count: 1 }]
          : [],
    }),
  };
}

async function start(options: Record<string, unknown> = {}) {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/office-platform/v1',
    createOfficePlatformRouter({ db: fakeDb(), failClosedInProduction: true, apiKey: API, ...options } as never)
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}/api/office-platform/v1/tenants`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

type Talk = { chairmanAuthenticated: boolean; messages: Array<{ roomId: string }> };

test('[UPM-OPS-06] a read token set by the operator or issued to a tenant reads the office but never its private rooms', async () => {
  const office = await start({ env: { OFFICE_PLATFORM_READ_TOKEN: READ } });
  const talk = async (tenant: string, token: string) => {
    const res = await fetch(`${office.base}/${tenant}/ain-talk/messages`, { headers: { 'x-office-read-token': token } });
    assert.equal(res.status, 200);
    return (await res.json()) as Talk;
  };
  try {
    for (const [tenant, token] of [['invtry-hq', READ], ['issued-co', ISSUED_READ]] as const) {
      const viewer = await talk(tenant, token);
      assert.equal(viewer.chairmanAuthenticated, false, tenant);
      assert.deepEqual(viewer.messages.map((m) => m.roomId), ['all-hands'], tenant);
    }
    for (const [tenant, token] of [['invtry-hq', API], ['issued-co', ISSUED_API]] as const) {
      const keyHolder = await talk(tenant, token);
      assert.deepEqual(keyHolder.messages.map((m) => m.roomId), ['ceo-dm', 'all-hands', 'product', 'finance'], `${tenant}: a write key still reads them`);
    }
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] another company gets no project files, checklist or CBT reports, and unread numbers are null', async () => {
  const office = await start({ apiKey: '', env: {}, failClosedInProduction: false });
  try {
    const own = await (await fetch(`${office.base}/invtry-hq/project/snapshot`)).json();
    assert.equal(own.snapshot.project.name, 'ainventory');
    assert.equal(own.snapshot.cbt.recentOpen[0].summary, REPORT);
    assert.equal((await fetch(`${office.base}/invtry-hq/project/file?path=package.json`)).status, 200);

    const res = await fetch(`${office.base}/other-co/project/snapshot?refresh=1`);
    const text = await res.text();
    const { snapshot } = JSON.parse(text);
    assert.equal(res.status, 200);
    assert.equal(snapshot.linked, false);
    for (const part of ['workspace', 'secrets', 'stitch', 'upm', 'cbt']) assert.equal(snapshot[part].available, false, part);
    assert.equal(snapshot.workspace.totalTrackedFiles, null);
    assert.equal(snapshot.secrets.readinessPct, null);
    assert.equal(snapshot.cbt.openCount, null);
    assert.deepEqual([snapshot.workspace.recentFiles, snapshot.secrets.pendingP0Items, snapshot.cbt.recentOpen], [[], [], []]);
    assert.equal(snapshot.liveOps.pendingApprovalsCount, 1, 'its own approval queue stays visible');
    assert.equal(text.includes(REPORT), false);
    assert.equal(/ainventory|officePlatformRouter|PRODUCTION_SECRETS/i.test(JSON.stringify(snapshot)), false);

    const file = await fetch(`${office.base}/other-co/project/file?path=package.json`);
    assert.equal(file.status, 404);
    const fileJson = (await file.json()) as { code: string; content?: string };
    assert.equal(fileJson.code, 'PROJECT_NOT_LINKED');
    assert.equal(fileJson.content, undefined);
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] AI executives of another company get no project data in their prompts', async () => {
  const prompts: string[] = [];
  const office = await start({
    apiKey: '',
    failClosedInProduction: false,
    env: {},
    getGeminiClient: () => ({
      models: {
        generateContent: async (req: { contents?: string }) => {
          prompts.push(String(req?.contents || ''));
          return { text: JSON.stringify({ action: 'WORK_FOCUS', replyKo: '확인 전이에요.', replyEn: 'Not checked.', moveAction: 'NONE' }) };
        },
      },
    }),
  });
  const post = (route: string, body: unknown) =>
    fetch(`${office.base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    for (const tenant of ['invtry-hq', 'other-co']) {
      assert.equal((await post(`${tenant}/agents/exec-cto/think`, {})).status, 200, tenant);
      assert.ok((await post(`${tenant}/ain-talk/messages`, { roomId: 'all-hands', body: '현황 알려줘' })).ok, tenant);
    }
    assert.equal(prompts.length, 4);
    const [ownThink, ownTalk, otherThink, otherTalk] = prompts;
    for (const own of [ownThink, ownTalk]) assert.match(own, /: ainventory v/);
    for (const other of [otherThink, otherTalk]) {
      assert.match(other, /연결된 프로젝트 자료 없음/);
      assert.match(other, /결재 대기 1건/);
      assert.equal(/ainventory v|최근 수정|준비율/.test(other.split('의미 있는 동작 원칙')[0]), false);
    }
  } finally {
    await office.close();
  }
});

type Office = Awaited<ReturnType<typeof start>>;
const viewer = { 'x-office-read-token': READ };
const operator = { 'x-office-api-key': API };
/** Every list a reader of the office can fetch, as one text. */
async function readAll(office: Office, headers: Record<string, string>) {
  const texts = await Promise.all(
    ['state', 'commands?includeAcked=true', 'project/snapshot', 'integrations', 'worker/status'].map(async (route) => {
      const res = await fetch(`${office.base}/invtry-hq/${route}`, { headers });
      assert.equal(res.status, 200, route);
      return res.text();
    })
  );
  return texts.join('\n');
}

/** Opens the live stream the way the page does: header token → ticket → stream. */
async function openStream(office: Office, headers: Record<string, string>) {
  const { ticket } = (await (await fetch(`${office.base}/invtry-hq/stream-ticket`, { method: 'POST', headers })).json()) as { ticket: string };
  const stop = new AbortController();
  const res = await fetch(`${office.base}/invtry-hq/stream?ticket=${encodeURIComponent(ticket)}`, { signal: stop.signal });
  assert.equal(res.status, 200);
  const seen = { text: '' };
  const done = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) seen.text += decoder.decode(chunk, { stream: true });
  })().catch(() => {});
  return {
    async until(text: string) {
      for (let i = 0; i < 100 && !seen.text.includes(text); i += 1) await new Promise((r) => setTimeout(r, 20));
      assert.ok(seen.text.includes(text), `the stream carries ${text}`);
      return seen.text;
    },
    close: () => { stop.abort(); return done; },
  };
}

const PRIVATE_TRACE = /HUSHED|ceo-dm|finance/;

test('[UPM-OPS-06] a private AIN Talk answer reaches full readers only, on every list, the stream and the realtime room', async () => {
  const key = 't'.repeat(40);
  const published: Array<{ url: string; body: string }> = [];
  const prompts: Array<{ word: string; prompt: string }> = [];
  const office = await start({
    db: null,
    env: { OFFICE_PLATFORM_READ_TOKEN: READ, HQ_DO_INTERNAL_SIGNING_KEY: key, HQ_REALTIME_ORIGIN: 'https://rt.example' },
    fetchImpl: async (url: string, init: RequestInit) => {
      published.push({ url: String(url), body: String(init?.body) });
      return new Response('{}', { status: 202 });
    },
    getGeminiClient: () => ({
      models: {
        generateContent: async (req: { contents?: string }) => {
          const prompt = String(req?.contents || '');
          const word = prompt.includes('"ceo-dm" 대화방') ? 'HUSHED' : 'OPEN';
          prompts.push({ word, prompt });
          return {
            text: JSON.stringify({
              replyKo: `${word} 답`, replyEn: `${word} reply`, moveAction: 'WORK_FOCUS', projectArea: 'codebase',
              targetRef: `${word} ref`, meaningKo: `${word} 이유`, enqueueCommand: `${word} 지시`,
            }),
          };
        },
      },
    }),
  });
  const post = async (route: string, body: unknown) => {
    const res = await fetch(`${office.base}/invtry-hq/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...operator }, body: JSON.stringify(body),
    });
    assert.ok(res.ok, `${route}: ${res.status}`);
    return (await res.json()) as { queuedCommand: { id: string } };
  };
  const streams = [await openStream(office, viewer), await openStream(office, operator)];
  try {
    for (const roomId of ['ceo-dm', 'all-hands']) {
      const { queuedCommand } = await post('ain-talk/messages', { roomId, body: '진행해 줘' });
      await post(`commands/${queuedCommand.id}/ack`, { status: 'completed', summary: `${roomId === 'ceo-dm' ? 'HUSHED' : 'OPEN'} 결과` });
    }
    // The CEO answered in the private room first; everything it says in public after that is written without it.
    await post('agents/exec-ceo/think', {});
    await post('commands', { agentId: 'exec-ceo', note: 'OPEN 지시 확인', awaitBrief: true });
    const publicPrompts = prompts.filter((p) => p.word === 'OPEN');
    assert.equal(publicPrompts.length, 3, 'public room, own decision, first brief');
    for (const { prompt } of publicPrompts) assert.doesNotMatch(prompt, PRIVATE_TRACE);
    await post('ain-talk/messages', { roomId: 'ceo-dm', body: '이어서' });
    const { prompt: privatePrompt } = prompts[prompts.length - 1];
    assert.match(privatePrompt.split('나의 최근 사옥 내')[1].split('\n')[0], /HUSHED 이유/, 'in the private room the CEO still remembers');
    assert.match(privatePrompt.split('동작 모니터 로그]')[1], /HUSHED 이유/);

    const forViewer = await readAll(office, viewer);
    assert.doesNotMatch(forViewer, PRIVATE_TRACE);
    const forOperator = await readAll(office, operator);
    for (const text of ['이유', '지시', '답', '결과']) {
      assert.ok(forViewer.includes(`OPEN ${text}`), `a public room stays visible: ${text}`);
      assert.ok(forOperator.includes(`HUSHED ${text}`), `a full reader still sees: ${text}`);
    }
    assert.match(forOperator, /ceo-dm · WORK_FOCUS/);

    const [viewerFrames, operatorFrames] = await Promise.all(streams.map((s) => s.until('OPEN 결과')));
    assert.doesNotMatch(viewerFrames, PRIVATE_TRACE);
    for (const text of ['이유', '지시', '결과']) assert.ok(operatorFrames.includes(`HUSHED ${text}`), text);

    const sentTo = (room: string) => published.filter((p) => p.url.includes(`/workspaces/${room}/`)).map((p) => p.body).join('\n');
    assert.match(sentTo('officeview2_invtry-hq'), /OPEN 결과/);
    assert.doesNotMatch(sentTo('officeview2_invtry-hq'), PRIVATE_TRACE);
    assert.match(sentTo('officeprivate_invtry-hq'), /HUSHED 결과/);
    assert.equal(sentTo('office_invtry-hq'), '', 'the old room, which replays old events in full, gets nothing');
    for (const [headers, room] of [[viewer, 'officeview2_invtry-hq'], [operator, 'officeprivate_invtry-hq']] as const) {
      const { ticket } = (await (await fetch(`${office.base}/invtry-hq/ws-ticket`, { method: 'POST', headers })).json()) as { ticket: string };
      assert.equal((await verifyHqRealtimeTicket(key, ticket)).claims?.workspaceId, room);
    }
  } finally {
    await Promise.all(streams.map((s) => s.close()));
    await office.close();
  }
});

test('[UPM-OPS-06] a view-only reader gets only items marked public; every unmarked item from before stays with full readers', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-private-'));
  const now = '2026-01-01T00:00:00.000Z';
  fs.writeFileSync(path.join(dataDir, 'tenant-invtry-hq.json'), JSON.stringify({
    events: [
      { id: 'e1', sourceApp: 'ain-talk', title: 'HUSHED 이유' },
      { id: 'e2', sourceApp: 'antigravity', title: 'HUSHED 결과', summary: '명령 cmd_talk_1 (completed)' },
      { id: 'e3', sourceApp: 'github', title: 'OPEN event', isPrivate: false },
      { id: 'e4', sourceApp: 'github', title: 'HUSHED unmarked' },
      { id: 'e5', sourceApp: 'github', title: 'HUSHED by room', isPrivate: false, roomId: 'audit' },
    ],
    commands: [
      { id: 'cmd_talk_1', kind: 'ain-talk', note: 'HUSHED 지시', aiBrief: 'HUSHED 답', status: 'pending', createdAtIso: now },
      { id: 'cmd_2', kind: 'message', note: 'OPEN command', status: 'pending', createdAtIso: now, isPrivate: false },
    ],
    approvals: [
      { id: 'apr_1', agentId: 'exec-cto', sourceApp: 'oauth-worker', actionType: 'standard', title: 'HUSHED 승인', status: 'pending' },
      { id: 'apr_2', agentId: 'exec-cto', sourceApp: 'github', actionType: 'github_merge', title: 'OPEN approval', status: 'pending', isPrivate: false },
    ],
    activityLog: [
      { id: 'a1', source: 'ain-talk', targetZone: 'desk', meaningKo: 'HUSHED 이유' },
      { id: 'a2', source: 'vm-session', targetZone: 'finance', meaningKo: '비공개 VM 세션 완료' },
      { id: 'a3', source: 'brain', targetZone: 'window', meaningKo: 'OPEN activity', isPrivate: false },
    ],
    audit: [
      { id: 'u1', actor: 'ain-talk:exec-ceo', detail: '[gemini] ceo-dm · NONE' },
      { id: 'u2', actor: 'ai-runtime:exec-cto', detail: 'cmd_talk_1: HUSHED 결과' },
      { id: 'u3', actor: 'live-probe', detail: 'OPEN audit', isPrivate: false },
    ],
  }));
  const office = await start({ db: null, dataDir, env: { OFFICE_PLATFORM_READ_TOKEN: READ } });
  try {
    const forViewer = await readAll(office, viewer);
    assert.doesNotMatch(forViewer, PRIVATE_TRACE);
    for (const text of ['OPEN event', 'OPEN command', 'OPEN approval', 'OPEN activity', 'OPEN audit']) {
      assert.ok(forViewer.includes(text), text);
    }
    const forOperator = await readAll(office, operator);
    for (const text of ['HUSHED 이유', 'HUSHED 결과', 'HUSHED 지시', 'HUSHED 승인', 'HUSHED unmarked', 'HUSHED by room', 'finance', 'ceo-dm']) assert.ok(forOperator.includes(text), text);

    // Deciding a private approval writes its title into a command, an audit line and the connection card.
    const decided = await fetch(`${office.base}/invtry-hq/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...operator },
      body: JSON.stringify({ kind: 'reject', approvalId: 'apr_1' }),
    });
    assert.equal(decided.status, 200);
    assert.doesNotMatch(await readAll(office, viewer), PRIVATE_TRACE);
    assert.match(await readAll(office, operator), /HUSHED 승인 — /);
  } finally {
    await office.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

/** One tenant file on disk, so a test can start from cards and items stored earlier. */
function storedOffice(state: Record<string, unknown>) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-stored-'));
  fs.writeFileSync(path.join(dataDir, 'tenant-invtry-hq.json'), JSON.stringify(state));
  return { dataDir, remove: () => fs.rmSync(dataDir, { recursive: true, force: true }) };
}
const send = (office: Office, route: string, body: unknown, headers: Record<string, string> = operator) =>
  fetch(`${office.base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('[UPM-OPS-06] a connection card shows a view-only reader states and counts, never words or links', async () => {
  const stored = storedOffice({
    integrations: {
      antigravity: { status: 'ok', connection: 'ok', summary: 'HUSHED old result', metric: 'HUSHED metric', waitingCount: 2, externalUrl: 'https://example.com/HUSHED' },
    },
    commands: [{ id: 'cmd_1', agentId: 'exec-cto', kind: 'message', note: 'n', status: 'pending', isPrivate: true }],
  });
  const office = await start({
    db: null,
    dataDir: stored.dataDir,
    env: { OFFICE_PLATFORM_READ_TOKEN: READ },
    fetchImpl: async () => new Response('[]', { status: 200 }),
  });
  const live = await openStream(office, viewer);
  try {
    const first = await readAll(office, viewer);
    assert.doesNotMatch(first, PRIVATE_TRACE);
    assert.match(first, /"waitingCount":2/, 'the count stays');
    assert.match(await readAll(office, operator), /HUSHED old result/);

    assert.equal((await send(office, 'invtry-hq/commands/cmd_1/ack', { status: 'completed', summary: 'HUSHED private result' })).status, 200);
    const card = async (headers: Record<string, string>) =>
      ((await (await fetch(`${office.base}/invtry-hq/integrations`, { headers })).json()) as { integrations: Record<string, { externalUrl: string | null; summary: string }> }).integrations;
    assert.equal((await card(operator)).antigravity.externalUrl, null, 'a private result leaves no earlier link behind');

    await send(office, 'invtry-hq/adapters/agent-tool', { source: 'antigravity', title: 'HUSHED task', metric: 'HUSHED step', externalUrl: 'https://example.com/HUSHED', phase: 'HEARTBEAT' });
    assert.match((await card(operator)).antigravity.summary, /HUSHED/);
    const probed = await send(office, 'invtry-hq/telemetry/live-probe', {}, viewer);
    assert.equal(probed.status, 200);
    assert.doesNotMatch(await probed.text(), PRIVATE_TRACE);
    // A run title or an address from the probe is not for everyone either.
    assert.deepEqual([(await card(viewer)).github.summary, (await card(viewer)).github.externalUrl], ['연결 확인 전 / Not checked', null]);
    assert.match((await card(operator)).github.summary, /PR 0건/);
    assert.doesNotMatch(await live.until('연결 확인 전'), PRIVATE_TRACE);
  } finally {
    await live.close();
    await office.close();
    stored.remove();
  }
});

test('[UPM-OPS-06] everything the office stores says whether it is private, and a tester\'s words are', async () => {
  // Same rows as fakeDb, but it keeps the office state the router writes.
  const base = fakeDb();
  let saved = { state_json: '{}', updated_at: 'none' };
  const db = {
    exec: base.exec,
    prepare: (sql: string) => {
      const row = base.prepare(sql);
      if (!/office_platform_tenants/.test(sql)) return row;
      return {
        ...row,
        get: async () => saved,
        run: async (json: string, stamp: string) => {
          saved = { state_json: json, updated_at: stamp };
          return { changes: 1 };
        },
      };
    },
  };
  const office = await start({
    db,
    env: { OFFICE_PLATFORM_READ_TOKEN: READ },
    fetchImpl: async (url: string) =>
      new Response(JSON.stringify(String(url).includes('/pulls') ? [{ number: 5, title: 'HUSHED pull', html_url: 'https://github.com/a/b/pull/5' }] : {}), { status: 200 }),
    getGeminiClient: () => ({ models: { generateContent: async () => ({ text: JSON.stringify({ action: 'WINDOW', thought: 'OPEN thought' }) }) } }),
  });
  try {
    for (const [route, body] of [
      ['events', { title: 'HUSHED report', action: 'WORKING', requiresApproval: true }],
      ['commands', { note: '/goal OPEN goal', awaitBrief: true }],
      ['agents/exec-cto/think', {}],
      ['test-signal', {}],
      ['sync-live-approvals', {}],
      ['telemetry/live-probe', {}],
    ] as const) assert.ok((await send(office, `invtry-hq/${route}`, body)).ok, route);
    const state = async (headers: Record<string, string>) => (await (await fetch(`${office.base}/invtry-hq/state`, { headers })).json()) as Record<string, Array<Record<string, unknown>>>;
    const full = await state(operator);
    for (const list of ['events', 'approvals', 'activityLog', 'audit']) {
      assert.ok(full[list].length > 0, list);
      for (const item of full[list]) assert.equal(typeof item.isPrivate, 'boolean', `${list}: ${JSON.stringify(item)}`);
    }
    assert.ok(JSON.stringify(full).includes(REPORT));
    const seen = JSON.stringify(await state(viewer));
    for (const text of ['OPEN goal', 'OPEN thought', '작업 소식']) assert.ok(seen.includes(text), text);
    // A connector's report shows as motion only, and a synced pull request not at all.
    assert.doesNotMatch(seen, /HUSHED/);
    assert.match(JSON.stringify(full), /HUSHED report.*HUSHED pull|HUSHED pull.*HUSHED report/);
    assert.equal(seen.includes(REPORT), false);
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] a view-only reader gets project counts without report texts, secret names or crash texts', async () => {
  const worker = 'w'.repeat(24);
  const office = await start({ env: { OFFICE_PLATFORM_READ_TOKEN: READ }, workerToken: worker });
  try {
    await send(office, 'invtry-hq/worker/heartbeat', { workerId: 'w', lastCrash: { reason: 'exit', message: 'HUSHED command line' } }, { 'x-dev-hq-worker-token': worker });
    const snapshot = async (headers: Record<string, string>) =>
      ((await (await fetch(`${office.base}/invtry-hq/project/snapshot`, { headers })).json()) as { snapshot: any }).snapshot;
    const [seen, full] = [await snapshot(viewer), await snapshot(operator)];
    assert.equal(full.cbt.recentOpen[0].summary, REPORT);
    const { cbt, secrets } = seen;
    assert.deepEqual([cbt.openCount, cbt.p0Count, cbt.recentOpen], [full.cbt.openCount, full.cbt.p0Count, []]);
    assert.deepEqual([secrets.pendingP0Count, secrets.readinessPct, secrets.pendingP0Items], [full.secrets.pendingP0Count, full.secrets.readinessPct, []]);
    for (const { key } of full.secrets.pendingP0Items) assert.equal(JSON.stringify(seen).includes(key), false, key);

    const file = (headers: Record<string, string>, name: string) => fetch(`${office.base}/invtry-hq/project/file?path=${encodeURIComponent(name)}`, { headers });
    for (const name of ['docs/PRODUCTION_SECRETS_CHECKLIST.json', '/docs//./PRODUCTION_SECRETS_CHECKLIST.json']) assert.equal((await file(viewer, name)).status, 403, name);
    assert.equal((await file(operator, 'docs/PRODUCTION_SECRETS_CHECKLIST.json')).status, 200);
    assert.equal((await file(viewer, 'package.json')).status, 200);

    assert.doesNotMatch(await readAll(office, viewer), PRIVATE_TRACE);
    assert.match(await (await fetch(`${office.base}/invtry-hq/worker/status`, { headers: operator })).text(), /HUSHED command line/);
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] a count of missing secrets without names never reads as all registered', async () => {
  const focus = buildExecutiveProjectFocus({ snapshot: { secrets: { pendingP0Count: 2, pendingP0Items: [] } } });
  assert.match(focus['exec-ceo'].briefKo, /P0 미등록 2건: 항목 이름 비공개/);
  assert.equal(focus['exec-ceo'].focusArea, 'secrets');
});

test('[UPM-OPS-06] a configured read token keeps private rooms closed outside production too', async () => {
  const office = await start({ failClosedInProduction: false, env: { OFFICE_PLATFORM_READ_TOKEN: READ } });
  try {
    const talk = (await (await fetch(`${office.base}/invtry-hq/ain-talk/messages`, { headers: viewer })).json()) as Talk;
    assert.equal(talk.chairmanAuthenticated, false);
    assert.deepEqual(talk.messages.map((m) => m.roomId), ['all-hands']);
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] a company\'s own view-only key stays view-only on an office without a global read key', async () => {
  const office = await start({ failClosedInProduction: false, apiKey: '', env: {} });
  try {
    for (const [token, rooms] of [[ISSUED_READ, 1], [ISSUED_API, 4]] as const) {
      const talk = (await (await fetch(`${office.base}/issued-co/ain-talk/messages`, { headers: { 'x-office-read-token': token } })).json()) as Talk;
      assert.equal(talk.messages.length, rooms);
    }
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] what a worker says is public only for a job that was given public notes only', () => {
  assert.equal(isPrivateWorkerJob({ roomId: 'product', payload: { publicInputsOnly: true } }), false);
  assert.equal(isPrivateWorkerJob({ roomId: 'audit', payload: { publicInputsOnly: true } }), true);
  for (const payload of [undefined, {}, { publicInputsOnly: false }]) assert.equal(isPrivateWorkerJob({ roomId: 'product', payload }), true);
});

test('[UPM-OPS-06] our GitHub token reads our own repository only', async () => {
  const calls: Array<{ url: string; auth: boolean }> = [];
  const office = await start({
    env: { OFFICE_PLATFORM_READ_TOKEN: READ, GITHUB_TOKEN: ['t', 'only'].join('-') },
    githubRepo: 'own/repo',
    fetchImpl: async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), auth: 'Authorization' in ((init?.headers || {}) as object) });
      return new Response('[]', { status: 200 });
    },
  });
  try {
    for (const route of ['telemetry/live-probe', 'sync-live-approvals']) {
      for (const [tenant, repo, auth] of [['invtry-hq', undefined, true], ['invtry-hq', 'else/private', false], ['other-co', 'own/repo', false], ['other-co', 'else/private', false]] as const) {
        calls.length = 0;
        assert.equal((await send(office, `${tenant}/${route}`, repo ? { githubRepo: repo } : {})).status, 200);
        const toGithub = calls.filter((c) => /github/.test(c.url));
        assert.ok(toGithub.length > 0, `${tenant} ${repo} ${route}`);
        for (const call of toGithub) assert.equal(call.auth, auth, `${tenant} ${call.url}`);
      }
    }
  } finally {
    await office.close();
  }
});
