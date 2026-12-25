// [UPM-HQ-01][UPM-HQ-02][UPM-HQ-03] HQ abuse guard, entitlements, realtime rooms & usage collectors
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decideHqSignup, isDisposableEmail, resolveHqSignupPolicy, scoreHqSignup } from '../../server/hq/hqAbuseGuard.js';
import {
  HQ_BETA_DEFAULTS,
  canAddAgent,
  consumeAppearanceRechoose,
  defaultEntitlementsForPlan,
  evaluateAppearanceChange,
} from '../../server/hq/hqEntitlements.js';
import { hasWorkspaceRole, hqClientIpKey, resolveHqClientIp } from '../../server/hq/hqHttp.js';
import { isHqEnabled, isHqMockAuthAllowed } from '../../server/hq/hqConfig.js';
import { appendReturningIdIfNeeded, createDatabaseAdapter } from '../../server/dbAdapter.js';
import { HQ_TABLES } from '../../server/hq/hqSchema.js';
import { resolveHqRealtimeConfig } from '../../server/hq/hqRealtime.js';
import {
  createOfficeRealtimeBridge,
  officeRoomId,
  toOfficeRealtimeEvent,
} from '../../server/officeRealtimeBridge.js';
import { openOfficeLiveStream, roomFrameToSse } from '../../src/dev-hq/exec-slice/officeLiveStream.ts';
import {
  HQ_REALTIME_TICKET_TTL_MS,
  isHqRealtimeKeyUsable,
  normalizeHqRealtimeEvent,
  signHqRealtimeEvent,
  signHqRealtimeTicket,
  verifyHqRealtimeEvent,
  verifyHqRealtimeTicket,
} from '../../src/shared/hqRealtimeTicket.js';
import { handleRealtimeRequest } from '../../workers/hq-realtime/src/router.js';
import { FakeSocket, fakeNamespace, installFakeRuntime } from './hqRealtimeFakes.ts';
import { collectOpenAiUsage, parseOpenAiCompletionsUsage, parseOpenAiCosts } from '../../server/hq/usageCollectors/openaiUsage.js';
import { collectAnthropicUsage, parseAnthropicCost, parseAnthropicUsage } from '../../server/hq/usageCollectors/anthropicUsage.js';
import { runHqUsageCollection } from '../../server/hq/usageCollectors/runUsageCollection.js';
import { saveHqConnector } from '../../server/hq/hqConnectors.js';
import { listHqUsage } from '../../server/hq/hqUsage.js';
const KEY = 'k'.repeat(40);
const OTHER_KEY = 'o'.repeat(40);
const ORIGIN = 'https://hq.ainvtry.com';
const NOW = 1_800_000_000_000;
const evt = (id: string, type = 'approval.created') => ({ id, type, data: { n: id } });
function setup(extra: Record<string, string> = {}) {
  const servers = installFakeRuntime();
  const env: Record<string, unknown> = { HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ALLOWED_ORIGINS: ORIGIN, ...extra };
  const ns = fakeNamespace(env);
  env.WORKSPACE_ROOM = ns;
  return { env, ns, servers };
}
const connect = (env: Record<string, unknown>, ticket: string, init: { origin?: string; protocols?: string[]; query?: string } = {}) =>
  handleRealtimeRequest(new Request(`https://rt.example/ws${init.query ?? ''}`, {
    headers: {
      upgrade: 'websocket',
      origin: init.origin ?? ORIGIN,
      'sec-websocket-protocol': (init.protocols ?? ['hq.v1', `ticket.${ticket}`]).join(', '),
    },
  }), env as any);
const internalRequest = (p: string, body: string, headers: Record<string, string>) =>
  new Request(`https://rt.example${p}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), ...headers }, body,
  });
async function signed(
  env: Record<string, unknown>,
  ws: string,
  payload: unknown,
  opts: { timestamp?: number; key?: string; scope?: 'event' | 'revoke' } = {}
) {
  const body = JSON.stringify(payload);
  const timestamp = opts.timestamp ?? Date.now();
  const scope = opts.scope ?? 'event';
  const sig = await signHqRealtimeEvent(opts.key ?? KEY, { timestamp, workspaceId: ws, body, scope });
  const endpoint = `/internal/workspaces/${ws}/${scope === 'event' ? 'events' : 'revoke'}`;
  const req = internalRequest(endpoint, body, { 'x-hq-timestamp': String(timestamp), 'x-hq-signature': sig });
  return handleRealtimeRequest(req, env as any);
}
const publish = (env: Record<string, unknown>, ws: string, event: unknown, opts: { timestamp?: number; key?: string } = {}) =>
  signed(env, ws, event, opts);
const ticketFor = (ws: string, userId = 'u1', role = 'owner') => signHqRealtimeTicket(KEY, { workspaceId: ws, userId, role });
async function withCollectorDb(fn: (db: any) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-col-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'c.db') });
  try {
    await fn(handle.db);
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
test('[UPM-HQ-01] always lets existing users back in, even while signups are paused', () => {
  const cases: Array<[boolean, number, Record<string, string>, string]> = [
    [false, 0, { HQ_SIGNUPS_PAUSED: '1', HQ_SIGNUP_RISK_BLOCK: '1' }, 'allow'],
    [true, 100, { HQ_SIGNUPS_PAUSED: '1' }, 'paused'],
    [true, 100, { HQ_SIGNUPS_PAUSED: 'true' }, 'allow'],
    [true, 10, { HQ_SIGNUP_RISK_BLOCK: '1' }, 'review'],
    [true, 50, { HQ_SIGNUP_RISK_BLOCK: '1' }, 'allow'],
  ];
  for (const [isNewUser, score, env, want] of cases) assert.equal(decideHqSignup({ isNewUser, score }, resolveHqSignupPolicy(env)), want);
});
test('[UPM-HQ-01] scores signup risk, floors at zero, and matches disposable domains without lookalikes', () => {
  const now = new Date('2026-12-12T00:00:00.000Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
  assert.deepEqual(
    scoreHqSignup({ provider: 'github', email: 'dev@example.com', accountCreatedAt: daysAgo(900) }, now),
    { score: 100, reasons: [] }
  );
  assert.deepEqual(
    scoreHqSignup({ provider: 'github', email: null, accountCreatedAt: daysAgo(900) }, now),
    { score: 60, reasons: ['NO_VERIFIED_EMAIL'] }
  );
  assert.deepEqual(
    scoreHqSignup({ provider: 'google', email: 'x@Mailinator.com' }, now),
    { score: 40, reasons: ['DISPOSABLE_EMAIL'] }
  );
  assert.deepEqual(
    scoreHqSignup({ provider: 'github', email: 'a@b.dev', accountCreatedAt: daysAgo(2) }, now),
    { score: 60, reasons: ['NEW_ACCOUNT'] }
  );
  assert.deepEqual(
    scoreHqSignup({ provider: 'github', email: 'a@b.dev', accountCreatedAt: daysAgo(20) }, now),
    { score: 80, reasons: ['YOUNG_ACCOUNT'] }
  );
  assert.equal(scoreHqSignup({ provider: 'github', email: 'x@yopmail.com', accountCreatedAt: daysAgo(1) }, now).score, 0);
  assert.ok(scoreHqSignup({ provider: 'github', email: null, accountCreatedAt: daysAgo(0) }, now).score >= 0);
  assert.deepEqual(
    scoreHqSignup({ provider: 'github', email: 'a@b.dev', accountCreatedAt: 'not a date' }, now),
    { score: 100, reasons: [] }
  );
  assert.deepEqual([
    isDisposableEmail('a@mailinator.com'), isDisposableEmail('a@eu.mailinator.com'),
    isDisposableEmail('a@notmailinator.com'), isDisposableEmail('no-at-sign'), isDisposableEmail(null),
  ], [true, true, false, false, false]);
});
test('[UPM-HQ-01] keeps IPv4, unwraps IPv4-mapped IPv6 and buckets IPv6 by /64', () => {
  const cases: Array<[string | undefined, string]> = [
    ['203.0.113.7', '203.0.113.7'], ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:abcd:12:1:2:3:4', '2001:db8:abcd:12::/64'], ['2001:db8:abcd:12::99', '2001:db8:abcd:12::/64'],
    ['2001:DB8::1', '2001:db8:0:0::/64'], ['fe80::1%eth0', 'fe80:0:0:0::/64'], ['::1', '0:0:0:0::/64'], [undefined, 'unknown'],
  ];
  for (const [ip, want] of cases) assert.equal(hqClientIpKey(ip), want);
});
test('[UPM-HQ-01] resolveHqClientIp reads from the right and falls back to req.ip on missing or invalid hops', () => {
  const req = (xff: string | undefined, ip = '198.51.100.9') => ({ ip, headers: xff === undefined ? {} : { 'x-forwarded-for': xff } });
  const cases: Array<[string | undefined, Record<string, string>, string]> = [
    ['203.0.113.7, 104.16.0.1', {}, '198.51.100.9'],
    ['203.0.113.7, 104.16.0.1', { HQ_CLIENT_IP_HOPS: 'abc' }, '198.51.100.9'],
    ['203.0.113.7, 104.16.0.1', { HQ_CLIENT_IP_HOPS: '0' }, '198.51.100.9'],
    ['203.0.113.7, 104.16.0.1', { HQ_CLIENT_IP_HOPS: '2' }, '203.0.113.7'],
    ['spoof, 203.0.113.7, 104.16.0.1', { HQ_CLIENT_IP_HOPS: '2' }, '203.0.113.7'],
    ['104.16.0.1', { HQ_CLIENT_IP_HOPS: '2' }, '198.51.100.9'],
    [undefined, { HQ_CLIENT_IP_HOPS: '2' }, '198.51.100.9'],
    [' , 104.16.0.1', { HQ_CLIENT_IP_HOPS: '2' }, '198.51.100.9'],
  ];
  for (const [xff, env, want] of cases) assert.equal(resolveHqClientIp(req(xff), env), want);
});
test('[UPM-HQ-01] entitlements enforce beta defaults, agent cap, one free re-choice, and non-mutation', () => {
  assert.deepEqual(
    { ...HQ_BETA_DEFAULTS },
    {
      plan: 'beta_free',
      maxAgents: 6,
      appearanceChange: false,
      appearanceRechooseRemaining: 1,
      geminiBriefDaily: 5,
      retentionDays: 7,
    }
  );
  assert.ok(Object.isFrozen(HQ_BETA_DEFAULTS));
  assert.equal(defaultEntitlementsForPlan('paid').appearanceChange, true);
  assert.equal(defaultEntitlementsForPlan('unknown-plan').plan, 'beta_free');
  const ent = defaultEntitlementsForPlan('beta_free');
  assert.deepEqual([0, 5, 6, Number.NaN, -1].map((n) => canAddAgent(ent, n)), [true, true, false, false, false]);
  assert.deepEqual(
    evaluateAppearanceChange(ent, { hasAppearance: false }),
    { allowed: true, consumesRechoose: false, reason: 'FIRST_CHOICE' }
  );
  assert.deepEqual(
    evaluateAppearanceChange(ent, { hasAppearance: true }),
    { allowed: true, consumesRechoose: true, reason: 'BETA_RECHOOSE' }
  );
  const after = consumeAppearanceRechoose(ent);
  assert.deepEqual([after.appearanceRechooseRemaining, ent.appearanceRechooseRemaining], [0, 1]);
  assert.deepEqual(
    evaluateAppearanceChange(after, { hasAppearance: true }),
    { allowed: false, consumesRechoose: false, reason: 'APPEARANCE_LOCKED' }
  );
  assert.equal(consumeAppearanceRechoose(after).appearanceRechooseRemaining, 0);
  assert.deepEqual(
    evaluateAppearanceChange(defaultEntitlementsForPlan('paid'), { hasAppearance: true }),
    { allowed: true, consumesRechoose: false, reason: 'PLAN_ALLOWS_CHANGE' }
  );
});
test('[UPM-HQ-01] HQ is off by default and mock auth never runs in production', () => {
  assert.deepEqual([isHqEnabled({}), isHqEnabled({ HQ_ENABLED: '1' }), isHqEnabled({ HQ_ENABLED: 'true' })], [false, true, false]);
  assert.deepEqual(
    [
      isHqMockAuthAllowed({ HQ_AUTH_MOCK: '1' }),
      isHqMockAuthAllowed({ HQ_AUTH_MOCK: '1', NODE_ENV: 'production' }),
      isHqMockAuthAllowed({ HQ_AUTH_MOCK: '1', K_SERVICE: 'a' }),
    ],
    [true, false, false]
  );
});
test('[UPM-HQ-01] PostgreSQL inserts into hq_* tables never append RETURNING id', () => {
  for (const table of HQ_TABLES) {
    const sql = `INSERT INTO ${table} (a) VALUES ($1)`;
    assert.equal(appendReturningIdIfNeeded(sql), sql, table);
  }
});
test('[UPM-HQ-01] only owners and admins may change a workspace', () => {
  const results = ['owner', 'admin', 'viewer', null].map((role) =>
    hasWorkspaceRole(role ? { role } : null, ['owner', 'admin'])
  );
  assert.deepEqual(results, [true, true, false, false]);
});
test('[UPM-HQ-03] tickets validate claims, reject expiry/forgery/overlong lifetime/short keys, and bind event signatures', async () => {
  const ticket = await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'u1', role: 'owner' }, NOW);
  assert.match(ticket, /^[A-Za-z0-9_.-]+$/);
  const ok = await verifyHqRealtimeTicket(KEY, ticket, NOW + 1000);
  assert.ok(ok.ok);
  assert.deepEqual(
    [ok.claims.workspaceId, ok.claims.userId, ok.claims.role, ok.claims.exp],
    ['ws1', 'u1', 'owner', NOW + HQ_REALTIME_TICKET_TTL_MS]
  );
  assert.match(ok.claims.jti, /^[A-Za-z0-9_-]{16,}$/);
  const [body, sig] = ticket.split('.');
  const forgedPayload = { v: 1, ws: 'ws2', sub: 'u1', role: 'owner', jti: 'x'.repeat(22), exp: NOW + 1000 };
  const forged = `${Buffer.from(JSON.stringify(forgedPayload)).toString('base64url')}.${sig}`;
  assert.equal((await verifyHqRealtimeTicket(KEY, ticket, NOW + HQ_REALTIME_TICKET_TTL_MS + 1)).reason, 'TICKET_EXPIRED');
  assert.equal((await verifyHqRealtimeTicket(OTHER_KEY, ticket, NOW)).reason, 'TICKET_BAD_SIGNATURE');
  assert.equal((await verifyHqRealtimeTicket(KEY, forged, NOW)).reason, 'TICKET_BAD_SIGNATURE');
  for (const bad of ['', 'abc', 'a.b.c', '.', `${body}.`, 'x'.repeat(5000)]) {
    assert.equal((await verifyHqRealtimeTicket(KEY, bad, NOW)).ok, false);
  }
  const overlong = await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'u1', role: 'owner' }, NOW + 10 * 60_000);
  assert.equal((await verifyHqRealtimeTicket(KEY, overlong, NOW)).reason, 'TICKET_LIFETIME_TOO_LONG');
  assert.deepEqual([isHqRealtimeKeyUsable(undefined), isHqRealtimeKeyUsable('short'), isHqRealtimeKeyUsable(KEY)], [false, false, true]);
  await assert.rejects(() => signHqRealtimeTicket('short', { workspaceId: 'ws1', userId: 'u1', role: 'owner' }, NOW));
  assert.equal((await verifyHqRealtimeTicket('short', 'a.b', NOW)).reason, 'TICKET_KEY_UNUSABLE');
  const evBody = JSON.stringify({ id: 'e1', type: 'approval.created', data: { approvalId: 'a1' } });
  const evSig = await signHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body: evBody });
  assert.deepEqual([
    await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body: evBody, signature: evSig }, NOW + 1000),
    await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws2', body: evBody, signature: evSig }, NOW),
    await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body: `${evBody} `, signature: evSig }, NOW),
    await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body: evBody, signature: evSig }, NOW + 6 * 60_000),
    await verifyHqRealtimeEvent(KEY, { timestamp: Number.NaN, workspaceId: 'ws1', body: evBody, signature: evSig }, NOW),
  ], ['OK', 'EVENT_BAD_SIGNATURE', 'EVENT_BAD_SIGNATURE', 'EVENT_STALE', 'EVENT_STALE']);
  assert.equal(normalizeHqRealtimeEvent({ id: 'e1', type: 'usage.updated', at: '2026-12-10T00:00:00.000Z', data: { tokens: 5 } }).ok, true);
  const badEvents = [
    { id: 'e1', type: 'shell.exec', data: {} },
    { id: '', type: 'usage.updated', data: {} },
    { id: 'e1', type: 'usage.updated', data: 'str' },
    { id: 'e1', type: 'usage.updated', data: { blob: 'x'.repeat(5000) } },
    null,
  ];
  for (const bad of badEvents) {
    assert.equal(normalizeHqRealtimeEvent(bad).ok, false);
  }
});
test('[UPM-HQ-03] an event signature cannot be reused for a revoke call, and unknown scopes are refused', async () => {
  const body = JSON.stringify({ userId: 'u1' });
  const evSig = await signHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body });
  const rvSig = await signHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, scope: 'revoke' });
  assert.equal(
    await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, signature: evSig, scope: 'revoke' }, NOW),
    'EVENT_BAD_SIGNATURE'
  );
  assert.equal(
    await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, signature: rvSig, scope: 'revoke' }, NOW),
    'OK'
  );
  await assert.rejects(() => signHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, scope: 'admin' }));
});
test('[UPM-HQ-03] tickets are single use, never accepted from the URL query, and bad tickets never touch a room', async () => {
  const { env, ns, servers } = setup();
  const ticket = await ticketFor('ws1');
  assert.equal((await connect(env, ticket, { query: `?ticket=${ticket}`, protocols: ['hq.v1'] })).status, 401);
  const ok = await connect(env, ticket);
  assert.deepEqual(
    [ok.headers.get('x-test-upgrade'), ok.headers.get('sec-websocket-protocol'), servers.at(-1)!.deserializeAttachment().role],
    ['1', 'hq.v1', 'owner']
  );
  const reused = await connect(env, ticket);
  assert.deepEqual([reused.status, (await reused.json()).error], [401, 'TICKET_REUSED']);
  assert.equal((await connect(env, 'nope.nope')).status, 401);
  assert.equal((await handleRealtimeRequest(new Request('https://rt.example/ws'), env as any)).status, 426);
  assert.deepEqual([...ns.rooms.keys()], ['ws1']);
});
test('[UPM-HQ-03] origins must be listed (fails closed when empty), and a missing key disables the worker', async () => {
  const { env } = setup();
  const ticket = await ticketFor('ws1');
  assert.equal((await connect(env, ticket, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await connect(setup({ HQ_REALTIME_ALLOWED_ORIGINS: '' }).env, ticket)).status, 403);
  assert.equal((await connect(env, ticket)).headers.get('x-test-upgrade'), '1');
  const off = setup({ HQ_DO_INTERNAL_SIGNING_KEY: 'short' });
  assert.equal((await connect(off.env, 'a.b')).status, 503);
  const healthRes = await handleRealtimeRequest(new Request('https://rt.example/health'), env as any);
  assert.deepEqual(await healthRes.json(), { ok: true, configured: true });
  const offHealthRes = await handleRealtimeRequest(new Request('https://rt.example/health'), off.env as any);
  assert.deepEqual(await offHealthRes.json(), { ok: true, configured: false });
  assert.equal((await handleRealtimeRequest(new Request('https://rt.example/else'), env as any)).status, 404);
});
test('[UPM-HQ-03] isolates workspaces, refuses bad signed calls/headers/lengths, and caps room buffer at 200', async () => {
  const { env, ns, servers } = setup();
  const body = JSON.stringify(evt('e1'));
  const ts = Date.now();
  const sig = await signHqRealtimeEvent(KEY, { timestamp: ts, workspaceId: 'ws1', body });
  assert.equal((await handleRealtimeRequest(internalRequest('/internal/workspaces/ws1/events', body, {}), env as any)).status, 401);
  const noLengthReq = new Request('https://rt.example/internal/workspaces/ws1/events', {
    method: 'POST',
    headers: { 'x-hq-timestamp': String(ts), 'x-hq-signature': sig },
    body,
  });
  assert.equal((await handleRealtimeRequest(noLengthReq, env as any)).status, 411);
  const hugeReq = internalRequest('/internal/workspaces/ws1/events', body, {
    'x-hq-timestamp': String(ts),
    'x-hq-signature': sig,
    'content-length': '100000',
  });
  assert.equal((await handleRealtimeRequest(hugeReq, env as any)).status, 413);
  assert.equal((await publish(env, 'ws1', evt('e1'), { key: 'z'.repeat(40) })).status, 401);
  assert.equal((await publish(env, 'ws1', evt('e1'), { timestamp: Date.now() - 10 * 60_000 })).status, 401);
  assert.equal((await publish(env, 'ws1', { id: 'x', type: 'shell.exec', data: {} })).status, 400);
  const crossWsReq = internalRequest('/internal/workspaces/ws2/events', body, {
    'x-hq-timestamp': String(ts),
    'x-hq-signature': sig,
  });
  assert.equal((await handleRealtimeRequest(crossWsReq, env as any)).status, 401);
  assert.equal(ns.rooms.size, 0);
  await connect(env, await ticketFor('ws1'));
  const a = servers.at(-1)!;
  await connect(env, await ticketFor('ws2'));
  const b = servers.at(-1)!;
  assert.equal((await publish(env, 'ws1', evt('iso'))).status, 202);
  assert.deepEqual(
    [a.sent.filter((m) => m.kind === 'event').map((m) => m.event.id), b.sent.filter((m) => m.kind === 'event').length],
    [['iso'], 0]
  );
  for (let i = 0; i < 205; i += 1) {
    if (i > 0 && i % 100 === 0) ns.rooms.get('ws3')?.state.storage.sql.exec('DELETE FROM rate_window');
    await publish(env, 'ws3', evt(`e${i}`));
  }
  const dup = await publish(env, 'ws3', evt('e204'));
  assert.deepEqual([dup.status, ((await dup.json()) as { duplicate: boolean }).duplicate], [200, true]);
  const rows = ns.rooms.get('ws3')!.state.storage.sql.exec('SELECT id FROM events ORDER BY seq').toArray();
  assert.deepEqual([rows.length, rows[0].id], [200, 'e5']);
});
test('[UPM-HQ-03] revokes only the target user, rejects event-scoped revoke and path-traversal userId', async () => {
  const { env, servers } = setup();
  await connect(env, await ticketFor('ws1', 'usr_gone', 'member'));
  const gone = servers.at(-1)!;
  await connect(env, await ticketFor('ws1', 'usr_stay', 'owner'));
  const stay = servers.at(-1)!;
  assert.equal((await signed(env, 'ws1', { userId: 'usr_gone' }, { scope: 'revoke' })).status, 200);
  assert.deepEqual([gone.closed?.code, stay.closed], [4003, null]);
  assert.equal((await signed(env, 'ws1', { userId: 'usr_stay' })).status, 400);
  assert.equal((await signed(env, 'ws1', { userId: '../x' }, { scope: 'revoke' })).status, 400);
});
test(
  '[UPM-HQ-03] enforces publish 120/min, message byte/rate limits, resume 6/min, and 1-hour socket renewal',
  { timeout: 20_000 },
  async () => {
  const { env, ns, servers } = setup();
  const statuses: number[] = [];
  for (let i = 0; i < 122; i += 1) statuses.push((await publish(env, 'ws1', evt(`r${i}`))).status);
  assert.deepEqual(
    [statuses.filter((s) => s === 202).length, statuses.at(-1), (await publish(env, 'ws2', evt('other'))).status],
    [120, 429, 202]
  );
  await connect(env, await ticketFor('ws1'));
  const server = servers.at(-1)!;
  const room = ns.rooms.get('ws1')!.room;
  await room.webSocketMessage(server as any, 'not json');
  assert.equal(server.sent.at(-1).error, 'BAD_MESSAGE');
  const hangul = new FakeSocket();
  hangul.serializeAttachment(server.deserializeAttachment());
  await room.webSocketMessage(hangul as any, '한'.repeat(400));
  assert.equal(hangul.closed?.code, 1009);
  const big = new FakeSocket();
  big.serializeAttachment(server.deserializeAttachment());
  await room.webSocketMessage(big as any, 'x'.repeat(5000));
  assert.equal(big.closed?.code, 1009);
  for (let i = 0; i < 7; i += 1) await room.webSocketMessage(server as any, JSON.stringify({ kind: 'resume', after: 0 }));
  assert.equal(server.sent.at(-1).error, 'RESUME_LIMITED');
  for (let i = 0; i < 125; i += 1) await room.webSocketMessage(server as any, JSON.stringify({ kind: 'ping' }));
  assert.equal(server.closed?.code, 1008);
  const old = new FakeSocket();
  old.serializeAttachment({ ...server.deserializeAttachment(), connectedAt: Date.now() - 61 * 60_000 });
  await room.webSocketMessage(old as any, JSON.stringify({ kind: 'ping' }));
  assert.equal(old.closed?.code, 4001);
});
test('[UPM-HQ-03] a full room refuses new sockets without burning the ticket', async () => {
  const { env, servers } = setup();
  for (let i = 0; i < 50; i += 1) await connect(env, await ticketFor('ws1'));
  const spared = await ticketFor('ws1');
  const full = await connect(env, spared);
  assert.deepEqual([full.status, await full.json()], [503, { error: 'ROOM_FULL' }]);
  servers[0].close(1000, 'bye');
  assert.equal((await connect(env, spared)).headers.get('x-test-upgrade'), '1');
});
test('[UPM-HQ-03] a replayed event id is ignored without using a rate slot, even after the buffer rotates', async () => {
  const { env, ns } = setup();
  await publish(env, 'ws1', evt('first'));
  ns.rooms.get('ws1')!.state.storage.sql.exec('DELETE FROM events');
  for (let i = 0; i < 130; i += 1) assert.equal((await publish(env, 'ws1', evt('first'))).status, 200);
  assert.equal((await publish(env, 'ws1', evt('second'))).status, 202);
});
test('[UPM-HQ-02] usage collectors parse costs safely, send keys only in allowed headers, and mask 401 errors', async () => {
  const day1 = Date.UTC(2026, 11, 9) / 1000;
  const openAiCompletionsInput = {
    data: [{
      start_time: day1,
      results: [
        { input_tokens: 10, output_tokens: 3 },
        { input_tokens: 5, output_tokens: 2 },
      ],
    }],
  };
  const openAiCompletionsResult = parseOpenAiCompletionsUsage(openAiCompletionsInput);
  const expectedOpenAiCompletions = [{ day: '2026-12-09', tokensIn: 15, tokensOut: 5 }];
  assert.deepEqual(openAiCompletionsResult, expectedOpenAiCompletions);

  const openAiCostsInput = {
    data: [{
      start_time: day1,
      results: [{ amount: { value: 0.25, currency: 'usd' } }, { amount: { value: 0.5 } }],
    }],
  };
  const openAiCostsResult = parseOpenAiCosts(openAiCostsInput);
  const expectedOpenAiCosts = [{ day: '2026-12-09', costUsd: 0.75 }];
  assert.deepEqual(openAiCostsResult, expectedOpenAiCosts);

  const emptyOpenAiCostsInput = {};
  const emptyOpenAiCostsResult = parseOpenAiCosts(emptyOpenAiCostsInput);
  const expectedEmptyOpenAiCosts: unknown[] = [];
  assert.deepEqual(emptyOpenAiCostsResult, expectedEmptyOpenAiCosts);

  const anthropicUsageInput = {
    data: [{
      starting_at: '2026-12-09T00:00:00Z',
      results: [{
        uncached_input_tokens: 100,
        cache_read_input_tokens: 20,
        cache_creation: { ephemeral_5m_input_tokens: 5, ephemeral_1h_input_tokens: 1 },
        output_tokens: 30,
      }],
    }],
  };
  const anthropicUsageResult = parseAnthropicUsage(anthropicUsageInput);
  const expectedAnthropicUsage = [{ day: '2026-12-09', tokensIn: 126, tokensOut: 30 }];
  assert.deepEqual(anthropicUsageResult, expectedAnthropicUsage);

  const anthropicCostInput = {
    data: [{
      starting_at: '2026-12-09T00:00:00Z',
      results: [{ amount: '123.45', currency: 'USD' }],
    }],
  };
  const anthropicCostResult = parseAnthropicCost(anthropicCostInput);
  const expectedAnthropicCost = [{ day: '2026-12-09', costUsd: 1.2345 }];
  assert.deepEqual(anthropicCostResult, expectedAnthropicCost);
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const fake = async (url: string, init: { headers: Record<string, string> }) => {
    seen.push({ url, headers: init.headers });
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const now = new Date(Date.UTC(2026, 11, 10));
  await collectOpenAiUsage({ adminKey: 'k-openai', days: 2, now, fetchImpl: fake as never });
  await collectAnthropicUsage({ adminKey: 'k-anthropic', days: 2, now, fetchImpl: fake as never });
  assert.ok(seen.every((s) =>
    s.url.startsWith('https://api.openai.com/v1/organization/')
      || s.url.startsWith('https://api.anthropic.com/v1/organizations/')
  ));
  assert.equal(seen.filter((s) => s.headers.Authorization === 'Bearer k-openai').length, 2);
  assert.equal(seen.filter((s) => s.headers['x-api-key'] === 'k-anthropic').length, 2);
  assert.ok(seen.every((s) => !s.url.includes('k-openai') && !s.url.includes('k-anthropic')));
  await assert.rejects(
    collectOpenAiUsage({ adminKey: 'bad', now, fetchImpl: (async () => new Response('{}', { status: 401 })) as never }),
    (err: { code?: string; message: string }) => err.code === 'COLLECTOR_AUTH_REJECTED' && !err.message.includes('bad'),
  );
});
test('[UPM-HQ-02] collection isolates failures, replaces daily totals, skips wrong encryption keys, and isolates tenants', async () => {
  await withCollectorDb(async (db) => {
    const env = { HQ_CREDENTIAL_ENC_KEY: 'b'.repeat(64), NODE_ENV: 'test' };
    await saveHqConnector(db, 'ws_a', { provider: 'openai', adminKey: ['sk', 'admin', 'X'.repeat(30)].join('-') }, env);
    await saveHqConnector(db, 'ws_b', { provider: 'anthropic', adminKey: ['sk', 'ant', 'admin01', 'Y'.repeat(30)].join('-') }, env);
    const now = new Date(Date.UTC(2026, 11, 10, 6));
    const collectors = {
      openai: async () => [{ day: '2026-12-09', tokensIn: 7, tokensOut: 3, costUsd: 0.5, errors: 0 }],
      anthropic: async () => { throw Object.assign(new Error('nope'), { code: 'COLLECTOR_AUTH_REJECTED' }); },
    };
    const summary = await runHqUsageCollection(db, { env, now, collectors: collectors as never });
    assert.deepEqual(
      [summary.connectors, summary.rows, summary.failures.map((f: { code: string }) => f.code)],
      [2, 1, ['COLLECTOR_AUTH_REJECTED']]
    );
    await runHqUsageCollection(db, { env, now, collectors: collectors as never });
    const rows = await listHqUsage(db, 'ws_a', 7, now);
    assert.deepEqual(
      rows.map((r: { agentId: string; source: string; tokensIn: number }) => [r.agentId, r.source, r.tokensIn]),
      [['connector:openai', 'openai', 7]]
    );
    const wrongKeySummary = await runHqUsageCollection(db, {
      env: { ...env, HQ_CREDENTIAL_ENC_KEY: 'c'.repeat(64) },
      now,
      collectors: collectors as never,
    });
    assert.equal(wrongKeySummary.connectors, 0);
  });
  await withCollectorDb(async (db) => {
    const env = { HQ_CREDENTIAL_ENC_KEY: 'd'.repeat(64), NODE_ENV: 'test' };
    await saveHqConnector(db, 'ws_a', { provider: 'openai', adminKey: ['sk', 'admin', 'A'.repeat(30)].join('-') }, env);
    await saveHqConnector(db, 'ws_b', { provider: 'openai', adminKey: ['sk', 'admin', 'B'.repeat(30)].join('-') }, env);
    const now = new Date(Date.UTC(2026, 11, 10, 6));
    const collectors = {
      openai: async ({ adminKey }: { adminKey: string }) => [
        { day: '2026-12-09', tokensIn: adminKey.endsWith('A') ? 1 : 2, tokensOut: 0, costUsd: 0, errors: 0 },
      ],
    };
    await runHqUsageCollection(db, { env, now, collectors: collectors as never });
    const [a, b] = [await listHqUsage(db, 'ws_a', 7, now), await listHqUsage(db, 'ws_b', 7, now)];
    assert.deepEqual([a.length, a[0].tokensIn, b.length, b[0].tokensIn], [1, 1, 1, 2]);
  });
});

test('[UPM-HQ-03] office SSE names map to room types; unknown, private or oversized payloads become content-free nudges', () => {
  const approvalEvent = toOfficeRealtimeEvent('invtry-hq', 'approval_update', { id: 'a1' });
  assert.deepEqual(approvalEvent, {
    roomId: 'office_invtry-hq',
    type: 'office.approval',
    data: { id: 'a1' },
  });

  const privateMessage = toOfficeRealtimeEvent('invtry-hq', 'ain_talk_message', { body: 'private room text' });
  assert.deepEqual(privateMessage, {
    roomId: 'office_invtry-hq',
    type: 'office.nudge',
    data: { kind: 'ain_talk_message' },
  });
  assert.equal(JSON.stringify(privateMessage).includes('private room text'), false);

  const bigEvent = toOfficeRealtimeEvent('invtry-hq', 'office_event', { title: 'x'.repeat(5000) });
  assert.deepEqual(bigEvent, {
    roomId: 'office_invtry-hq',
    type: 'office.nudge',
    data: { kind: 'office_event', tooLarge: true },
  });

  assert.equal(toOfficeRealtimeEvent('../evil', 'office_event', {}), null);
  assert.equal(officeRoomId('acme'), 'office_acme');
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
  assert.deepEqual(sent[0], ['office_invtry-hq', 'office.command', { id: 'c1' }]);
  const issued = await on.issueTicket('invtry-hq');
  assert.ok(issued);
  assert.equal(issued.url, 'wss://rt.example/ws');
  assert.equal(issued.protocols[0], 'hq.v1');
  const verdict = await verifyHqRealtimeTicket(KEY, issued.ticket);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.claims?.workspaceId, 'office_invtry-hq');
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

class FakeOfficeWs {
  static last: FakeOfficeWs | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  sent: string[] = [];
  url: string;
  protocols: string[];
  openTimer: ReturnType<typeof setTimeout>;
  closed = false;
  constructor(url: string, protocols: string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeOfficeWs.last = this;
    this.openTimer = setTimeout(() => {
      if (!this.closed) this.onopen?.();
    }, 1);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
    clearTimeout(this.openTimer);
  }
}

test(
  '[UPM-HQ-03] the page uses the room when a ticket is issued (ticket never in URL), '
    + 'reconnects after drop, and falls back to SSE when realtime is off',
  async () => {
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
      { fetchImpl: ticketOn, WebSocketImpl: FakeOfficeWs as never, retryMs: [5] }
    );
    live.addEventListener('connected', () => got.push('connected'));
    live.addEventListener('approval_update', (m) => got.push(`approval:${m.data}`));
    live.addEventListener('office_nudge', (m) => got.push(`nudge:${m.data}`));
    await new Promise((r) => setTimeout(r, 20));
    const firstSocket = FakeOfficeWs.last!;
    firstSocket.onmessage?.({
      data: JSON.stringify({ kind: 'event', event: { type: 'office.approval', data: { id: 'a9' } } }),
    });
    assert.deepEqual(got, ['connected', 'approval:{"id":"a9"}']);
    assert.equal(calls[0].url, '/api/office-platform/v1/tenants/invtry-hq/ws-ticket');
    assert.equal(calls[0].headers['x-office-read-token'], 'r');
    assert.deepEqual(firstSocket.protocols, ['hq.v1', 'ticket.t']);
    assert.equal(firstSocket.url.includes('ticket'), false, 'the ticket is not in the socket URL');

    firstSocket.onclose?.({ code: 1006 });
    await new Promise((r) => setTimeout(r, 30));
    live.close();
    assert.equal(calls.length, 2);
    assert.equal(got.includes('nudge:{"kind":"reconnected"}'), true);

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
    class FakeOfficeSse {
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
      { fetchImpl: offFetch, WebSocketImpl: FakeOfficeWs as never, EventSourceImpl: FakeOfficeSse as never, retryMs: [60_000] }
    );
    await new Promise((r) => setTimeout(r, 20));
    fallback.close();
    assert.deepEqual(seen, [
      '/api/office-platform/v1/tenants/invtry-hq/ws-ticket',
      '/api/office-platform/v1/tenants/invtry-hq/stream-ticket',
    ]);
    assert.deepEqual(sources, ['/api/office-platform/v1/tenants/invtry-hq/stream?ticket=st1']);
  }
);

test('[UPM-HQ-03] Wrangler never assigns the signing key in configuration', () => {
  const wranglerToml = fs.readFileSync(
    new URL('../../workers/hq-realtime/wrangler.toml', import.meta.url),
    'utf8'
  );
  assert.equal(/^[^#\n]*\bHQ_DO_INTERNAL_SIGNING_KEY\b["']?\s*=/m.test(wranglerToml), false);
});

test('[UPM-HQ-03] only confirmed manual runs deploy with the shared GitHub secret', () => {
  const workflow = fs.readFileSync(
    new URL('../../.github/workflows/deploy-hq-realtime-production.yml', import.meta.url),
    'utf8'
  );
  const triggers = workflow.split(/^(?=\S)/m).filter((block) => block.startsWith('on:'));
  assert.equal(triggers.length, 1);
  assert.deepEqual(triggers[0]?.match(/^  \S.*$/gm), ['  workflow_dispatch:']);
  assert.doesNotMatch(workflow, /^\s*(push|schedule|workflow_run):/m);
  assert.match(workflow, /inputs\.confirm/);
  assert.match(workflow, /"\$CONFIRM" != "deploy-production"/);
  assert.doesNotMatch(workflow, /openssl\s+rand/);
  assert.match(workflow, /secrets\.HQ_DO_INTERNAL_SIGNING_KEY/);
  const prodConfig = resolveHqRealtimeConfig({
    NODE_ENV: 'production',
    HQ_DO_INTERNAL_SIGNING_KEY: KEY,
    HQ_REALTIME_ORIGIN: 'https://hq-realtime.ainvtry.com',
  });
  assert.equal(prodConfig?.socketUrl, 'wss://hq-realtime.ainvtry.com/ws');
});
