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
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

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
      { id: 2, roomId: 'all-hands', bodyKo: 'public note', isPrivate: false },
    ],
    approvals: [{ id: 'apr_1', title: 'own approval', status: 'pending' }],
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
      assert.deepEqual(keyHolder.messages.map((m) => m.roomId), ['ceo-dm', 'all-hands'], `${tenant}: a write key still reads them`);
    }
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] another company gets no project files, checklist or CBT reports, and unread numbers are null', async () => {
  const office = await start({ apiKey: '', env: {} });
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
          const word = String(req?.contents || '').includes('"ceo-dm" 대화방') ? 'HUSHED' : 'OPEN';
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
    assert.match(sentTo('office_invtry-hq'), /OPEN 결과/);
    assert.doesNotMatch(sentTo('office_invtry-hq'), PRIVATE_TRACE);
    assert.match(sentTo('officeprivate_invtry-hq'), /HUSHED 결과/);
    for (const [headers, room] of [[viewer, 'office_invtry-hq'], [operator, 'officeprivate_invtry-hq']] as const) {
      const { ticket } = (await (await fetch(`${office.base}/invtry-hq/ws-ticket`, { method: 'POST', headers })).json()) as { ticket: string };
      assert.equal((await verifyHqRealtimeTicket(key, ticket)).claims?.workspaceId, room);
    }
  } finally {
    await Promise.all(streams.map((s) => s.close()));
    await office.close();
  }
});

test('[UPM-OPS-06] unmarked items from before are kept from view-only readers when AIN Talk or a worker approval made them', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-private-'));
  const now = '2026-01-01T00:00:00.000Z';
  fs.writeFileSync(path.join(dataDir, 'tenant-invtry-hq.json'), JSON.stringify({
    events: [
      { id: 'e1', sourceApp: 'ain-talk', title: 'HUSHED 이유' },
      { id: 'e2', sourceApp: 'antigravity', title: 'HUSHED 결과', summary: '명령 cmd_talk_1 (completed)' },
      { id: 'e3', sourceApp: 'github', title: 'OPEN event' },
      { id: 'e4', sourceApp: 'oauth-worker', title: '비공개 작업 진행 (job_1)' },
    ],
    commands: [
      { id: 'cmd_talk_1', kind: 'ain-talk', note: 'HUSHED 지시', aiBrief: 'HUSHED 답', status: 'pending', createdAtIso: now },
      { id: 'cmd_2', kind: 'message', note: 'OPEN command', status: 'pending', createdAtIso: now },
    ],
    approvals: [
      { id: 'apr_1', agentId: 'exec-cto', sourceApp: 'oauth-worker', actionType: 'standard', title: 'HUSHED 승인', status: 'pending' },
      { id: 'apr_2', agentId: 'exec-cto', sourceApp: 'github', actionType: 'github_merge', title: 'OPEN approval', status: 'pending' },
    ],
    activityLog: [
      { id: 'a1', source: 'ain-talk', targetZone: 'desk', meaningKo: 'HUSHED 이유' },
      { id: 'a2', source: 'vm-session', targetZone: 'finance', meaningKo: '비공개 VM 세션 완료' },
      { id: 'a3', source: 'brain', targetZone: 'window', meaningKo: 'OPEN activity' },
    ],
    audit: [
      { id: 'u1', actor: 'ain-talk:exec-ceo', detail: '[gemini] ceo-dm · NONE' },
      { id: 'u2', actor: 'ai-runtime:exec-cto', detail: 'cmd_talk_1: HUSHED 결과' },
      { id: 'u3', actor: 'live-probe', detail: 'OPEN audit' },
    ],
  }));
  const office = await start({ db: null, dataDir, env: { OFFICE_PLATFORM_READ_TOKEN: READ } });
  try {
    const forViewer = await readAll(office, viewer);
    assert.doesNotMatch(forViewer, PRIVATE_TRACE);
    for (const text of ['OPEN event', 'OPEN command', 'OPEN approval', 'OPEN activity', 'OPEN audit', '비공개 작업 진행', '비공개 VM 세션 완료']) {
      assert.ok(forViewer.includes(text), text);
    }
    const forOperator = await readAll(office, operator);
    for (const text of ['HUSHED 이유', 'HUSHED 결과', 'HUSHED 지시', 'HUSHED 승인', 'finance', 'ceo-dm']) assert.ok(forOperator.includes(text), text);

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
