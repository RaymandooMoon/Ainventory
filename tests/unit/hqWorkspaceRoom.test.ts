// [UPM-HQ-03] WorkspaceRoom Durable Object + hq-realtime worker router (no deploy; runtime faked)
import { createHmac } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { HQ_REALTIME_TICKET_TTL_MS, signHqRealtimeEvent, signHqRealtimeTicket, verifyHqRealtimeTicket } from '../../src/shared/hqRealtimeTicket.js';
import { createOfficeRealtimeBridge, officeRoomId, toOfficeRealtimeEvent } from '../../server/officeRealtimeBridge.js';
import { openOfficeLiveStream, roomFrameToSse } from '../../src/dev-hq/exec-slice/officeLiveStream.ts';
import { handleRealtimeRequest } from '../../workers/hq-realtime/src/router.js';
import { FakeSocket, fakeNamespace, installFakeRuntime } from './hqRealtimeFakes.ts';

const KEY = 'k'.repeat(40);
const ORIGIN = 'https://hq.ainvtry.com';

function setup(extra: Record<string, string> = {}) {
  const servers = installFakeRuntime();
  const env: Record<string, unknown> = { HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ALLOWED_ORIGINS: ORIGIN, ...extra };
  const ns = fakeNamespace(env);
  env.WORKSPACE_ROOM = ns;
  return { env, ns, servers };
}

async function connect(env: Record<string, unknown>, ticket: string, init: { origin?: string; protocols?: string[] } = {}) {
  const headers: Record<string, string> = {
    upgrade: 'websocket',
    'sec-websocket-protocol': (init.protocols ?? ['hq.v1', `ticket.${ticket}`]).join(', '),
  };
  headers.origin = init.origin ?? ORIGIN;
  return handleRealtimeRequest(new Request('https://rt.example/ws', { headers }), env as any);
}

function internalRequest(path: string, body: string, headers: Record<string, string>) {
  return new Request(`https://rt.example${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), ...headers },
    body,
  });
}

async function signed(env: Record<string, unknown>, workspaceId: string, payload: unknown, opts: { timestamp?: number; key?: string; scope?: 'event' | 'revoke' } = {}) {
  const body = JSON.stringify(payload);
  const timestamp = opts.timestamp ?? Date.now();
  const scope = opts.scope ?? 'event';
  const signature = await signHqRealtimeEvent(opts.key ?? KEY, { timestamp, workspaceId, body, scope });
  const path = `/internal/workspaces/${workspaceId}/${scope === 'event' ? 'events' : 'revoke'}`;
  return handleRealtimeRequest(internalRequest(path, body, { 'x-hq-timestamp': String(timestamp), 'x-hq-signature': signature }), env as any);
}

const publish = (env: Record<string, unknown>, workspaceId: string, event: unknown, opts: { timestamp?: number; key?: string } = {}) =>
  signed(env, workspaceId, event, opts);

const ticketFor = (workspaceId: string, role = 'owner') => signHqRealtimeTicket(KEY, { workspaceId, userId: 'u1', role });
const evt = (id: string, type = 'approval.created') => ({ id, type, data: { n: id } });

test('[UPM-HQ-03] a valid ticket opens a socket on its workspace room and receives a hello with the backlog', async () => {
  const { env, ns, servers } = setup();
  assert.equal((await publish(env, 'ws1', evt('e1'))).status, 202);
  const res = await connect(env, await ticketFor('ws1'));
  assert.equal(res.headers.get('x-test-upgrade'), '1');
  assert.equal(res.headers.get('sec-websocket-protocol'), 'hq.v1');
  const server = servers.at(-1)!;
  assert.equal(server.sent[0].kind, 'hello');
  assert.deepEqual(server.sent[0].events.map((e: any) => e.id), ['e1']);
  assert.equal(ns.rooms.has('ws1'), true);
  assert.equal(server.deserializeAttachment().role, 'owner');
});

test('[UPM-HQ-03] tickets are single use, and bad or missing tickets never reach a room', async () => {
  const { env, ns } = setup();
  const ticket = await ticketFor('ws1');
  await connect(env, ticket);
  const reused = await connect(env, ticket);
  assert.equal(reused.status, 401);
  assert.equal((await reused.json()).error, 'TICKET_REUSED');
  assert.equal((await connect(env, 'nope.nope')).status, 401);
  assert.equal((await connect(env, ticket, { protocols: ['hq.v1'] })).status, 401);
  const plain = await handleRealtimeRequest(new Request('https://rt.example/ws'), env as any);
  assert.equal(plain.status, 426);
  assert.deepEqual([...ns.rooms.keys()], ['ws1']);
});

test('[UPM-HQ-03] the ticket is never accepted from the URL query', async () => {
  const { env } = setup();
  const ticket = await ticketFor('ws1');
  const res = await handleRealtimeRequest(
    new Request(`https://rt.example/ws?ticket=${ticket}`, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': 'hq.v1', origin: ORIGIN } }),
    env as any,
  );
  assert.equal(res.status, 401);
});

test('[UPM-HQ-03] published events fan out only to sockets of the same workspace', async () => {
  const { env, servers } = setup();
  await connect(env, await ticketFor('ws1'));
  const a = servers.at(-1)!;
  await connect(env, await ticketFor('ws2'));
  const b = servers.at(-1)!;
  assert.equal((await publish(env, 'ws1', evt('e1'))).status, 202);
  assert.deepEqual(a.sent.filter((m) => m.kind === 'event').map((m) => m.event.id), ['e1']);
  assert.equal(b.sent.filter((m) => m.kind === 'event').length, 0);
});

test('[UPM-HQ-03] the room keeps only the latest 200 events and ignores duplicate ids', async () => {
  const { env, ns } = setup();
  for (let i = 0; i < 205; i += 1) {
    if (i > 0 && i % 100 === 0) ns.rooms.get('ws1')!.state.storage.sql.exec('DELETE FROM rate_window');
    await publish(env, 'ws1', evt(`e${i}`));
  }
  const dup = await publish(env, 'ws1', evt('e204'));
  assert.equal(dup.status, 200);
  assert.equal(((await dup.json()) as { duplicate: boolean }).duplicate, true);
  const rows = ns.rooms.get('ws1')!.state.storage.sql.exec('SELECT id FROM events ORDER BY seq').toArray();
  assert.equal(rows.length, 200);
  assert.equal(rows[0].id, 'e5');
});

test('[UPM-HQ-03] publishing is limited to 120 events per minute per workspace', { timeout: 20_000 }, async () => {
  const { env } = setup();
  const statuses: number[] = [];
  for (let i = 0; i < 122; i += 1) statuses.push((await publish(env, 'ws1', evt(`r${i}`))).status);
  assert.equal(statuses.filter((s) => s === 202).length, 120);
  assert.equal(statuses.at(-1), 429);
  assert.equal((await publish(env, 'ws2', evt('other'))).status, 202, 'another workspace has its own budget');
});

test('[UPM-HQ-03] unsigned, stale, cross-workspace or invalid server events are refused', async () => {
  const { env, ns } = setup();
  assert.equal((await publish(env, 'ws1', evt('e1'), { key: 'z'.repeat(40) })).status, 401);
  assert.equal((await publish(env, 'ws1', evt('e1'), { timestamp: Date.now() - 10 * 60_000 })).status, 401);
  assert.equal((await publish(env, 'ws1', { id: 'x', type: 'shell.exec', data: {} })).status, 400);
  const body = JSON.stringify(evt('e1'));
  const timestamp = Date.now();
  const signature = await signHqRealtimeEvent(KEY, { timestamp, workspaceId: 'ws1', body });
  const replayed = await handleRealtimeRequest(
    internalRequest('/internal/workspaces/ws2/events', body, { 'x-hq-timestamp': String(timestamp), 'x-hq-signature': signature }),
    env as any,
  );
  assert.equal(replayed.status, 401);
  assert.equal(ns.rooms.size, 0, 'nothing invalid reached a room');
});

test('[UPM-HQ-03] socket messages: ping, resume after a sequence, size and rate limits', async () => {
  const { env, ns, servers } = setup();
  for (const id of ['e1', 'e2', 'e3']) await publish(env, 'ws1', evt(id));
  await connect(env, await ticketFor('ws1'));
  const server = servers.at(-1)!;
  const room = ns.rooms.get('ws1')!.room;
  const firstSeq = server.sent[0].events[0].seq;
  await room.webSocketMessage(server as any, JSON.stringify({ kind: 'ping' }));
  assert.equal(server.sent.at(-1).kind, 'pong');
  await room.webSocketMessage(server as any, JSON.stringify({ kind: 'resume', after: firstSeq }));
  assert.deepEqual(server.sent.at(-1).events.map((e: any) => e.id), ['e2', 'e3']);
  await room.webSocketMessage(server as any, 'not json');
  assert.equal(server.sent.at(-1).error, 'BAD_MESSAGE');
  const big = new FakeSocket();
  big.serializeAttachment(server.deserializeAttachment());
  await room.webSocketMessage(big as any, 'x'.repeat(5000));
  assert.equal(big.closed?.code, 1009);
  for (let i = 0; i < 125; i += 1) await room.webSocketMessage(server as any, JSON.stringify({ kind: 'ping' }));
  assert.equal(server.closed?.code, 1008);
});

test('[UPM-HQ-03] origins must be listed (fails closed when empty), and a missing key disables the worker', async () => {
  const { env } = setup();
  assert.equal((await connect(env, await ticketFor('ws1'), { origin: 'https://evil.example' })).status, 403);
  const open = setup({ HQ_REALTIME_ALLOWED_ORIGINS: '' });
  assert.equal((await connect(open.env, await ticketFor('ws1'))).status, 403);
  assert.equal((await connect(env, await ticketFor('ws1'), { origin: 'https://hq.ainvtry.com' })).headers.get('x-test-upgrade'), '1');
  const off = setup({ HQ_DO_INTERNAL_SIGNING_KEY: 'short' });
  assert.equal((await connect(off.env, 'a.b')).status, 503);
  const health = await handleRealtimeRequest(new Request('https://rt.example/health'), env as any);
  assert.deepEqual((await health.json()) as unknown, { ok: true, configured: true });
  const offHealth = await handleRealtimeRequest(new Request('https://rt.example/health'), off.env as any);
  assert.deepEqual((await offHealth.json()) as unknown, { ok: true, configured: false }, 'a missing key is visible on /health');
  assert.equal((await handleRealtimeRequest(new Request('https://rt.example/else'), env as any)).status, 404);
});

test('[UPM-HQ-03] a revoked user loses every socket in that workspace; others stay connected', async () => {
  const { env, servers } = setup();
  await connect(env, await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'usr_gone', role: 'member' }));
  const gone = servers.at(-1)!;
  await connect(env, await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'usr_stay', role: 'owner' }));
  const stay = servers.at(-1)!;
  const res = await signed(env, 'ws1', { userId: 'usr_gone' }, { scope: 'revoke' });
  assert.equal(res.status, 200);
  assert.equal(gone.closed?.code, 4003);
  assert.equal(stay.closed, null);
  assert.equal((await signed(env, 'ws1', { userId: 'usr_stay' })).status, 400, 'an event signature cannot revoke');
  assert.equal((await signed(env, 'ws1', { userId: '../x' }, { scope: 'revoke' })).status, 400);
});

test('[UPM-HQ-03] a full room refuses new sockets without burning the ticket', async () => {
  const { env } = setup();
  for (let i = 0; i < 50; i += 1) await connect(env, await ticketFor('ws1'));
  const ticket = await ticketFor('ws1');
  const full = await connect(env, ticket);
  assert.equal(full.status, 503);
  assert.equal(((await full.json()) as { error: string }).error, 'ROOM_FULL');
});

test('[UPM-HQ-03] sockets older than ten minutes must renew; resume has its own 6/min budget', async () => {
  const { env, ns, servers } = setup();
  await publish(env, 'ws1', evt('e1'));
  await connect(env, await ticketFor('ws1'));
  const server = servers.at(-1)!;
  const room = ns.rooms.get('ws1')!.room;
  for (let i = 0; i < 7; i += 1) await room.webSocketMessage(server as any, JSON.stringify({ kind: 'resume', after: 0 }));
  assert.deepEqual(server.sent.slice(-2).map((m) => m.kind ?? m.error), ['resume', 'error']);
  assert.equal(server.sent.at(-1).error, 'RESUME_LIMITED');
  server.serializeAttachment({ ...server.deserializeAttachment(), connectedAt: Date.now() - 11 * 60_000 });
  await room.webSocketMessage(server as any, JSON.stringify({ kind: 'ping' }));
  assert.equal(server.closed?.code, 4001);
});

test('[UPM-HQ-03] an event never goes to a socket whose ten minutes are over, even when its page sends nothing', async () => {
  const { env, servers } = setup();
  await connect(env, await ticketFor('ws_1'));
  await connect(env, await ticketFor('ws_1'));
  const [old, fresh] = servers;
  old.serializeAttachment({ ...old.deserializeAttachment(), connectedAt: Date.now() - 11 * 60_000 });
  await publish(env, 'ws_1', { id: 'evt_1', type: 'office.event', at: new Date().toISOString(), data: {} });
  assert.equal(old.closed?.code, 4001);
  assert.equal(old.sent.some((m) => m.kind === 'event'), false);
  assert.equal(fresh.sent.some((m) => m.kind === 'event'), true);
});

test('[UPM-HQ-03] a replayed event id is ignored without using a rate slot, even after the buffer rotates', async () => {
  const { env, ns } = setup();
  await publish(env, 'ws1', evt('first'));
  ns.rooms.get('ws1')!.state.storage.sql.exec('DELETE FROM events');
  for (let i = 0; i < 130; i += 1) {
    const res = await publish(env, 'ws1', evt('first'));
    assert.equal(res.status, 200);
  }
  assert.equal((await publish(env, 'ws1', evt('second'))).status, 202);
});

test('[UPM-HQ-03] internal calls without fresh signed headers or a length are refused before the body is read', async () => {
  const { env } = setup();
  const body = JSON.stringify(evt('e1'));
  assert.equal((await handleRealtimeRequest(internalRequest('/internal/workspaces/ws1/events', body, {}), env as any)).status, 401);
  const timestamp = Date.now();
  const signature = await signHqRealtimeEvent(KEY, { timestamp, workspaceId: 'ws1', body });
  const noLength = new Request('https://rt.example/internal/workspaces/ws1/events', {
    method: 'POST',
    headers: { 'x-hq-timestamp': String(timestamp), 'x-hq-signature': signature },
    body,
  });
  assert.equal((await handleRealtimeRequest(noLength, env as any)).status, 411);
  const huge = internalRequest('/internal/workspaces/ws1/events', body, { 'x-hq-timestamp': String(timestamp), 'x-hq-signature': signature, 'content-length': '100000' });
  assert.equal((await handleRealtimeRequest(huge, env as any)).status, 413);
});

test('[UPM-HQ-03] client message size is measured in bytes', async () => {
  const { env, ns, servers } = setup();
  await connect(env, await ticketFor('ws1'));
  const server = servers.at(-1)!;
  await ns.rooms.get('ws1')!.room.webSocketMessage(server as any, '한'.repeat(400));
  assert.equal(server.closed?.code, 1009, '400 Hangul characters are 1200 bytes');
});

test('[UPM-HQ-03] office SSE names map to room types; unknown, private or oversized payloads become content-free nudges', () => {
  assert.deepEqual(toOfficeRealtimeEvent('invtry-hq', 'approval_update', { id: 'a1' }), {
    roomId: 'officeview2_invtry-hq',
    type: 'office.approval',
    data: { id: 'a1' },
  });
  assert.deepEqual(toOfficeRealtimeEvent('invtry-hq', 'ain_talk_message', { body: 'private room text' }), {
    roomId: 'officeview2_invtry-hq',
    type: 'office.nudge',
    data: { kind: 'ain_talk_message' },
  });
  const big = toOfficeRealtimeEvent('invtry-hq', 'office_event', { title: 'x'.repeat(5000) });
  assert.deepEqual(big, {
    roomId: 'officeview2_invtry-hq',
    type: 'office.nudge',
    data: { kind: 'office_event', tooLarge: true },
  });
  assert.equal(toOfficeRealtimeEvent('../evil', 'office_event', {}), null);
  assert.equal(officeRoomId('acme'), 'officeview2_acme');
});

test('[UPM-HQ-03] the office bridge is a no-op when realtime is off and signs viewer tickets for the office room when on', async () => {
  const sent: unknown[] = [];
  const publisher = async (workspaceId: string, type: string, data: object) => {
    sent.push([workspaceId, type, data]);
    return true;
  };
  const off = createOfficeRealtimeBridge({ env: {}, publisher });
  assert.equal(off.isConfigured(), false);
  assert.equal(await off.publish('invtry-hq', 'office_event', { id: 'e' }), false);
  assert.equal(await off.issueTicket('invtry-hq'), null);
  assert.equal(sent.length, 0);

  const on = createOfficeRealtimeBridge({
    env: { HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ORIGIN: 'https://rt.example' },
    publisher,
  });
  assert.equal(await on.publish('invtry-hq', 'command_update', { id: 'c1' }), true);
  assert.deepEqual(sent[0], ['officeview2_invtry-hq', 'office.command', { id: 'c1' }]);
  const issued = await on.issueTicket('invtry-hq');
  assert.ok(issued);
  assert.equal(issued.url, 'wss://rt.example/ws');
  assert.equal(issued.protocols[0], 'hq.v1');
  const verdict = await verifyHqRealtimeTicket(KEY, issued.ticket);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.claims?.workspaceId, 'officeview2_invtry-hq');
  assert.equal(verdict.claims?.role, 'viewer');
});

test('[UPM-HQ-03] roomFrameToSse skips hello replays, pings, junk and HQ workspace events', () => {
  assert.deepEqual(roomFrameToSse('{"kind":"hello","events":[{"type":"office.event","data":{}}]}'), []);
  assert.deepEqual(roomFrameToSse('{"kind":"pong"}'), []);
  assert.deepEqual(roomFrameToSse('not json'), []);
  assert.deepEqual(
    roomFrameToSse('{"kind":"event","event":{"type":"approval.created","data":{}}}'),
    [],
    'HQ workspace types are not office events'
  );
  assert.deepEqual(
    roomFrameToSse('{"kind":"event","event":{"type":"office.nudge","data":{"kind":"x"}}}'),
    [['office_nudge', '{"kind":"x"}']]
  );
});

class FakeWs {
  static last: FakeWs | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  sent: string[] = [];
  url: string;
  protocols: string[];
  constructor(url: string, protocols: string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeWs.last = this;
    setTimeout(() => this.onopen?.(), 1);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {}
}

test('[UPM-HQ-03] the page uses the room when a ticket is issued (ticket never in URL) and falls back to SSE when realtime is off', async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const ticketOn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: init?.headers as Record<string, string> });
    return new Response(
      JSON.stringify({ ok: true, realtime: true, url: 'wss://rt.example/ws', protocols: ['hq.v1', 'ticket.t'] }),
      { status: 201 }
    );
  }) as typeof fetch;
  const got: string[] = [];
  const live = openOfficeLiveStream(
    'invtry-hq',
    { 'x-office-read-token': 'r' },
    { fetchImpl: ticketOn, WebSocketImpl: FakeWs as never, retryMs: [60_000] }
  );
  live.addEventListener('connected', () => got.push('connected'));
  live.addEventListener('approval_update', (m) => got.push(`approval:${m.data}`));
  await new Promise((r) => setTimeout(r, 20));
  FakeWs.last!.onmessage?.({
    data: JSON.stringify({ kind: 'event', event: { type: 'office.approval', data: { id: 'a9' } } }),
  });
  live.close();
  assert.deepEqual(got, ['connected', 'approval:{"id":"a9"}']);
  assert.equal(calls[0].url, '/api/office-platform/v1/tenants/invtry-hq/ws-ticket');
  assert.equal(calls[0].headers['x-office-read-token'], 'r');
  assert.deepEqual(FakeWs.last!.protocols, ['hq.v1', 'ticket.t']);
  assert.equal(FakeWs.last!.url.includes('ticket'), false, 'the ticket is not in the socket URL');

  const seen: string[] = [];
  const offFetch = (async (url: string | URL | Request) => {
    const target = String(url);
    seen.push(target);
    if (target.endsWith('/ws-ticket')) {
      return new Response(JSON.stringify({ ok: true, realtime: false }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, ticket: 'st1' }), { status: 200 });
  }) as typeof fetch;
  const sources: string[] = [];
  class Src {
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(url: string) {
      sources.push(url);
    }
    addEventListener() {}
    close() {}
  }
  const fallback = openOfficeLiveStream(
    'invtry-hq',
    { 'x-office-read-token': 'r' },
    { fetchImpl: offFetch, WebSocketImpl: FakeWs as never, EventSourceImpl: Src as never, retryMs: [60_000] }
  );
  await new Promise((r) => setTimeout(r, 20));
  fallback.close();
  assert.deepEqual(seen, [
    '/api/office-platform/v1/tenants/invtry-hq/ws-ticket',
    '/api/office-platform/v1/tenants/invtry-hq/stream-ticket',
  ]);
  assert.deepEqual(sources, ['/api/office-platform/v1/tenants/invtry-hq/stream?ticket=st1']);
});

test('[UPM-HQ-03] logout renews only this user’s matching sockets, including multiple tabs', async () => {
  const { env, servers } = setup();
  const sessionTag = 'a'.repeat(32);
  const subject = { workspaceId: 'ws1', userId: 'u1', role: 'owner', sessionTag };
  for (const device of [subject, subject, { ...subject, sessionTag: 'b'.repeat(32) }, { ...subject, userId: 'u2' }]) {
    await connect(env, await signHqRealtimeTicket(KEY, device));
  }
  await connect(env, await ticketFor('ws1'));
  const res = await signed(env, 'ws1', { sessionUserId: 'u1', sessionTag }, { scope: 'revoke' });
  assert.deepEqual(await res.json(), { ok: true, closed: 2 });
  assert.deepEqual(servers.map(s => s.closed?.code), [4001, 4001, undefined, undefined, undefined]);
});

test('[UPM-HQ-03] the room itself refuses a ticket that ran out on the way', async () => {
  const { ns } = setup();
  ns.get({ name: 'ws1' });
  const claims = { workspaceId: 'ws1', userId: 'u1', role: 'owner', jti: 'j'.repeat(20), exp: Date.now() - 1 };
  const url = new URL('https://room/connect');
  const res = ns.rooms.get('ws1')!.room.connect(new Request(url, { headers: { 'x-hq-claims': JSON.stringify(claims) } }), url);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'TICKET_EXPIRED' });
});

test('[UPM-HQ-03] sign-out blocks an unused ticket only for that user and session', async () => {
  const { env, servers } = setup();
  const sessionTag = 'a'.repeat(32);
  const subject = { workspaceId: 'ws1', userId: 'u1', role: 'owner', sessionTag };
  const ticket = await signHqRealtimeTicket(KEY, subject);
  await signed(env, 'ws1', { sessionUserId: 'u1', sessionTag }, { scope: 'revoke' });
  const denied = await connect(env, ticket);
  assert.equal(denied.status, 401);
  assert.deepEqual(await denied.json(), { error: 'SESSION_REVOKED' });
  assert.equal(servers.length, 0);
  for (const device of [{ ...subject, sessionTag: 'b'.repeat(32) }, { ...subject, userId: 'u2' }, { ...subject, sessionTag: undefined }]) {
    assert.equal((await connect(env, await signHqRealtimeTicket(KEY, device))).headers.get('x-test-upgrade'), '1');
  }
});

test('[UPM-HQ-03] the room removes expired session revocations on use', async (t) => {
  const { env, ns } = setup();
  const start = Date.now();
  const clock = t.mock.method(Date, 'now', () => start);
  const sessionTag = 'a'.repeat(32);
  await signed(env, 'ws1', { sessionUserId: 'u1', sessionTag }, { scope: 'revoke' });
  const sql = ns.rooms.get('ws1')!.state.storage.sql;
  const count = () => sql.exec('SELECT COUNT(*) AS n FROM revoked_sessions').one().n;
  clock.mock.mockImplementation(() => start + HQ_REALTIME_TICKET_TTL_MS + 1);
  await connect(env, await ticketFor('ws1'));
  assert.equal(count(), 1);
  clock.mock.mockImplementation(() => start + HQ_REALTIME_TICKET_TTL_MS + 10_000);
  await connect(env, await ticketFor('ws1'));
  assert.equal(count(), 0);
});

test('[UPM-HQ-03] malformed session tags cannot become a user-wide revoke', async () => {
  const { env, servers, ns } = setup();
  await connect(env, await ticketFor('ws1'));
  for (const sessionTag of ['', null, 'g'.repeat(32), 'a'.repeat(33)]) {
    const body = { userId: 'u1', sessionTag };
    assert.equal((await signed(env, 'ws1', body, { scope: 'revoke' })).status, 400);
    assert.equal(ns.rooms.get('ws1')!.room.revoke(body).status, 400);
  }
  assert.equal((await signed(env, 'ws1', { sessionUserId: 'u1' }, { scope: 'revoke' })).status, 400);
  assert.equal(servers[0].closed, null);
});

test('[UPM-HQ-03] signing and verification both reject a malformed session tag', async () => {
  const subject = { workspaceId: 'ws1', userId: 'u1', role: 'owner', sessionTag: 'bad' };
  await assert.rejects(signHqRealtimeTicket(KEY, subject));
  const [encoded] = (await ticketFor('ws1')).split('.');
  const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString());
  const body = Buffer.from(JSON.stringify({ ...claims, sessionTag: null })).toString('base64url');
  const signature = createHmac('sha256', KEY).update('hq.ticket.v1:' + body).digest('base64url');
  assert.equal((await connect(setup().env, body + '.' + signature)).status, 401);
});

test('[UPM-HQ-03] user-wide revoke blocks pre-issued unused tickets with or without a session tag', async () => {
  const { env, servers } = setup();
  const plainTicket = await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'u_deleted', role: 'member' });
  const taggedTicket = await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'u_deleted', role: 'member', sessionTag: 'c'.repeat(32) });
  await signed(env, 'ws1', { userId: 'u_deleted' }, { scope: 'revoke' });
  for (const ticket of [plainTicket, taggedTicket]) {
    const denied = await connect(env, ticket);
    assert.equal(denied.status, 401);
    assert.deepEqual(await denied.json(), { error: 'SESSION_REVOKED' });
  }
  assert.equal(servers.length, 0);
  const other = await connect(env, await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'u_other', role: 'owner' }));
  assert.equal(other.headers.get('x-test-upgrade'), '1');
});

test('[UPM-HQ-03] a closed room drops every socket and event, and stays closed for tickets and events still on their way', async () => {
  const { env, ns, servers } = setup();
  await publish(env, 'ws1', evt('e1'));
  await connect(env, await ticketFor('ws1', 'member'));
  const member = servers.at(-1)!;
  const late = await ticketFor('ws1', 'member');
  assert.equal((await signed(env, 'ws1', { closeRoom: true })).status, 400, 'an event signature cannot close a room');
  assert.equal(servers.at(-1)!.closed, null);
  for (let i = 0; i < 2; i += 1) assert.equal((await signed(env, 'ws1', { closeRoom: true }, { scope: 'revoke' })).status, 200);
  assert.equal(member.closed?.code, 4003);
  assert.deepEqual(ns.rooms.get('ws1')!.room.eventsAfter(0), []);
  const refused = await connect(env, late);
  assert.equal(refused.status, 401);
  assert.equal(((await refused.json()) as { error: string }).error, 'ROOM_CLOSED');
  assert.equal((await publish(env, 'ws1', evt('e2'))).status, 410);
  assert.deepEqual(ns.rooms.get('ws1')!.room.eventsAfter(0), []);
  assert.equal((await publish(env, 'ws2', evt('e3'))).status, 202, 'other rooms stay open');
});
