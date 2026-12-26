// [UPM-HQ-03] /dev office on the Durable Object layer: SSE broadcasts map to room events, the room accepts them,
// and the page falls back to ticketed SSE when realtime is off
import test from 'node:test';
import assert from 'node:assert/strict';
import { signHqRealtimeEvent, signHqRealtimeTicket, verifyHqRealtimeTicket } from '../../src/shared/hqRealtimeTicket.js';
import { createOfficeRealtimeBridge, officeRoomId, toOfficeRealtimeEvent } from '../../server/officeRealtimeBridge.js';
import { handleRealtimeRequest } from '../../workers/hq-realtime/src/router.js';
import { openOfficeLiveStream, roomFrameToSse } from '../../src/dev-hq/exec-slice/officeLiveStream.ts';
import { fakeNamespace, installFakeRuntime } from './hqRealtimeFakes.ts';

const KEY = 'o'.repeat(40);
const ON = { HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ORIGIN: 'https://rt.example' };

test('[UPM-HQ-03] office SSE names map to room types; unknown, private or oversized payloads become content-free nudges', () => {
  assert.deepEqual(toOfficeRealtimeEvent('invtry-hq', 'approval_update', { id: 'a1' }), { roomId: 'officeview2_invtry-hq', type: 'office.approval', data: { id: 'a1' } });
  assert.deepEqual(toOfficeRealtimeEvent('invtry-hq', 'ain_talk_message', { body: 'private room text' }), {
    roomId: 'officeview2_invtry-hq',
    type: 'office.nudge',
    data: { kind: 'ain_talk_message' },
  });
  const big = toOfficeRealtimeEvent('invtry-hq', 'office_event', { title: 'x'.repeat(5000) });
  assert.deepEqual(big, { roomId: 'officeview2_invtry-hq', type: 'office.nudge', data: { kind: 'office_event', tooLarge: true } });
  assert.equal(toOfficeRealtimeEvent('../evil', 'office_event', {}), null);
  assert.equal(officeRoomId('acme'), 'officeview2_acme');
});

test('[UPM-HQ-03] the bridge is a no-op when realtime is off and signs viewer tickets for the office room when on', async () => {
  const sent: unknown[] = [];
  const publisher = async (...args: unknown[]) => {
    sent.push(args);
    return true;
  };
  const off = createOfficeRealtimeBridge({ env: {}, publisher });
  assert.equal(off.isConfigured(), false);
  assert.equal(await off.publish('invtry-hq', 'office_event', { id: 'e' }), false);
  assert.equal(await off.issueTicket('invtry-hq'), null);
  assert.equal(sent.length, 0);

  const on = createOfficeRealtimeBridge({ env: ON, publisher });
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

test('[UPM-HQ-03] the worker room accepts an office event and pushes it to a connected /dev socket', async () => {
  const servers = installFakeRuntime();
  const env: Record<string, unknown> = { HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ALLOWED_ORIGINS: 'https://hq.ainvtry.com,https://ainvtry.com' };
  env.WORKSPACE_ROOM = fakeNamespace(env);
  const ticket = await signHqRealtimeTicket(KEY, { workspaceId: 'officeview2_invtry-hq', userId: 'office-reader', role: 'viewer' });
  const res = await handleRealtimeRequest(
    new Request('https://rt.example/ws', { headers: { upgrade: 'websocket', origin: 'https://ainvtry.com', 'sec-websocket-protocol': `hq.v1, ticket.${ticket}` } }),
    env as any
  );
  assert.equal(res.headers.get('x-test-upgrade'), '1');
  const socket = servers.at(-1)!;

  const body = JSON.stringify({ id: 'evt_1', type: 'office.event', data: { title: 'PR merged' } });
  const timestamp = Date.now();
  const signature = await signHqRealtimeEvent(KEY, { timestamp, workspaceId: 'officeview2_invtry-hq', body, scope: 'event' });
  const published = await handleRealtimeRequest(
    new Request('https://rt.example/internal/workspaces/officeview2_invtry-hq/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), 'x-hq-timestamp': String(timestamp), 'x-hq-signature': signature },
      body,
    }),
    env as any
  );
  assert.equal(published.status, 202);
  const frame = socket.sent.find((m: any) => m.kind === 'event');
  assert.equal(frame.event.type, 'office.event');
  assert.deepEqual(roomFrameToSse(JSON.stringify(frame)), [['office_event', '{"title":"PR merged"}']]);
});

test('[UPM-HQ-03] roomFrameToSse skips hello replays, pings and junk', () => {
  assert.deepEqual(roomFrameToSse('{"kind":"hello","events":[{"type":"office.event","data":{}}]}'), []);
  assert.deepEqual(roomFrameToSse('{"kind":"pong"}'), []);
  assert.deepEqual(roomFrameToSse('not json'), []);
  assert.deepEqual(roomFrameToSse('{"kind":"event","event":{"type":"approval.created","data":{}}}'), [], 'HQ workspace types are not office events');
  assert.deepEqual(roomFrameToSse('{"kind":"event","event":{"type":"office.nudge","data":{"kind":"x"}}}'), [['office_nudge', '{"kind":"x"}']]);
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

/** A fixed pause is too short on a busy machine, and a failure here leaves a retry timer running. */
async function until(done: () => boolean) {
  for (let i = 0; i < 500 && !done(); i += 1) await new Promise((r) => setTimeout(r, 10));
}

test('[UPM-HQ-03] the page uses the room when a ticket is issued (token only in headers) and SSE when realtime is off', async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const ticketOn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    return new Response(JSON.stringify({ ok: true, realtime: true, url: 'wss://rt.example/ws', protocols: ['hq.v1', 'ticket.t'] }), { status: 201 });
  }) as unknown as typeof fetch;
  const got: string[] = [];
  const live = openOfficeLiveStream('invtry-hq', { 'x-office-read-token': 'r' }, { fetchImpl: ticketOn, WebSocketImpl: FakeWs as never, retryMs: [60_000] });
  live.addEventListener('connected', () => got.push('connected'));
  live.addEventListener('approval_update', (m) => got.push(`approval:${m.data}`));
  await until(() => got.includes('connected'));
  FakeWs.last!.onmessage?.({ data: JSON.stringify({ kind: 'event', event: { type: 'office.approval', data: { id: 'a9' } } }) });
  live.close();
  assert.deepEqual(got, ['connected', 'approval:{"id":"a9"}']);
  assert.equal(calls[0].url, '/api/office-platform/v1/tenants/invtry-hq/ws-ticket');
  assert.equal(calls[0].headers['x-office-read-token'], 'r');
  assert.deepEqual(FakeWs.last!.protocols, ['hq.v1', 'ticket.t']);
  assert.equal(FakeWs.last!.url.includes('ticket'), false, 'the ticket is not in the socket URL');

  const seen: string[] = [];
  const offFetch = (async (url: string) => {
    seen.push(String(url));
    if (String(url).endsWith('/ws-ticket')) return new Response(JSON.stringify({ ok: true, realtime: false }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, ticket: 'st1' }), { status: 200 });
  }) as unknown as typeof fetch;
  const sources: string[] = [];
  class Src {
    onopen = null;
    onerror = null;
    constructor(url: string) {
      sources.push(url);
    }
    addEventListener() {}
    close() {}
  }
  const fallback = openOfficeLiveStream('invtry-hq', { 'x-office-read-token': 'r' }, { fetchImpl: offFetch, WebSocketImpl: FakeWs as never, EventSourceImpl: Src as never, retryMs: [60_000] });
  await until(() => sources.length > 0);
  fallback.close();
  assert.deepEqual(seen, ['/api/office-platform/v1/tenants/invtry-hq/ws-ticket', '/api/office-platform/v1/tenants/invtry-hq/stream-ticket']);
  assert.deepEqual(sources, ['/api/office-platform/v1/tenants/invtry-hq/stream?ticket=st1']);
});
