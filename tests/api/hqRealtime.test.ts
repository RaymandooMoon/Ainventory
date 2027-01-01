// [UPM-HQ-03] WebSocket tickets from /api/hq/v1 and signed event publishing to the realtime worker
import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { HQ_REALTIME_TICKET_TTL_MS, verifyHqRealtimeEvent, verifyHqRealtimeTicket } from '../../src/shared/hqRealtimeTicket.js';
import { createHqRealtimePublisher } from '../../server/hq/hqRealtime.js';
import { ensureHqSchema } from '../../server/hq/hqSchema.js';
import { MEMBER_CONNECTION_ENDS_MS, closeRememberedConnections, closeRememberedRooms, rememberMemberToClose } from '../../server/hq/hqRoomClosures.js';
import { SOCKET_MAX_AGE_MS } from '../../workers/hq-realtime/src/workspaceRoom.js';
import { HQ_TEST_ENV, deleteOwnAccount, hqClient, listenHq, mcpClient, startHqServer, toolCall } from './hqTestHarness.ts';

const KEY = 's'.repeat(40);
const LOOK = { body: 'skin-2', outfit: 'hoodie', hair: 'curly', accessory: 'headphones' };
const RT_ENV = { ...HQ_TEST_ENV, HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ORIGIN: 'https://rt.example' };

function recordingFetch() {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response('{}', { status: 202 });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

test('[UPM-HQ-03] a member gets a 60s ticket for their own workspace, sent as a subprotocol not a URL', async () => {
  const hq = await startHqServer(RT_ENV);
  try {
    const call = hqClient(hq.base);
    const login = await call('POST', '/auth/mock', { subject: 'owner' });
    const wsId = login.json.workspace.id;
    const res = await call('POST', `/workspaces/${wsId}/ws-ticket`, {});
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.json.url, 'wss://rt.example/ws');
    assert.deepEqual(res.json.protocols, ['hq.v1', `ticket.${res.json.ticket}`]);
    assert.equal(res.json.url.includes(res.json.ticket), false);
    const verdict = await verifyHqRealtimeTicket(KEY, res.json.ticket);
    assert.equal(verdict.ok, true);
    assert.equal(verdict.claims?.workspaceId, wsId);
    assert.equal(verdict.claims?.userId, login.json.user.id);
    assert.equal(verdict.claims?.role, 'owner');

    const intruder = hqClient(hq.base);
    await intruder('POST', '/auth/mock', { subject: 'intruder' });
    assert.equal((await intruder('POST', `/workspaces/${wsId}/ws-ticket`, {})).status, 404);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-03] without a usable signing key or origin the ticket route says realtime is off (200, no 503) and issues no ticket', async () => {
  for (const env of [HQ_TEST_ENV, { ...RT_ENV, HQ_DO_INTERNAL_SIGNING_KEY: 'short' }, { ...RT_ENV, HQ_REALTIME_ORIGIN: 'ftp://x' }]) {
    const hq = await startHqServer(env);
    try {
      const call = hqClient(hq.base);
      const wsId = (await call('POST', '/auth/mock', { subject: 'owner' })).json.workspace.id;
      const res = await call('POST', `/workspaces/${wsId}/ws-ticket`, {});
      assert.equal(res.status, 200);
      assert.deepEqual(res.json, { ok: true, realtime: false, reason: 'HQ_REALTIME_DISABLED', fallback: 'poll' });
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const intruder = hqClient(hq.base);
      await intruder('POST', '/auth/mock', { subject: 'intruder' });
      assert.equal((await intruder('POST', `/workspaces/${wsId}/ws-ticket`, {})).status, 404, 'membership is still checked first');
    } finally {
      await hq.close();
    }
  }
});

test('[UPM-HQ-03] the publisher signs events for the worker and never throws', async () => {
  const { calls, fetchImpl } = recordingFetch();
  const publish = createHqRealtimePublisher({ env: RT_ENV, fetchImpl });
  assert.equal(await publish('ws1', 'approval.created', { approvalId: 'a1' }), true);
  const { url, init } = calls[0];
  assert.equal(url, 'https://rt.example/internal/workspaces/ws1/events');
  const headers = init.headers as Record<string, string>;
  const verdict = await verifyHqRealtimeEvent(KEY, {
    timestamp: Number(headers['x-hq-timestamp']),
    workspaceId: 'ws1',
    body: String(init.body),
    signature: headers['x-hq-signature'],
  });
  assert.equal(verdict, 'OK');
  assert.equal(JSON.parse(String(init.body)).type, 'approval.created');

  const off = createHqRealtimePublisher({ env: HQ_TEST_ENV, fetchImpl });
  assert.equal(await off('ws1', 'approval.created', {}), false);
  assert.equal(calls.length, 1);
  const failing = createHqRealtimePublisher({ env: RT_ENV, fetchImpl: (async () => { throw new Error('down'); }) as unknown as typeof fetch, logger: { warn() {} } });
  assert.equal(await failing('ws1', 'usage.updated', {}), false);
  assert.equal(await createHqRealtimePublisher({ env: RT_ENV, fetchImpl })('ws1', 'shell.exec', {}), false);
});

test('[UPM-HQ-03] MCP tool calls and owner decisions publish realtime events', async () => {
  const { calls, fetchImpl } = recordingFetch();
  const hq = await startHqServer(RT_ENV, { fetchImpl });
  try {
    const call = hqClient(hq.base);
    const wsId = (await call('POST', '/auth/mock', { subject: 'owner' })).json.workspace.id;
    const agent = (await call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Claude', toolKind: 'claude' })).json.agent;
    const token = (await call('POST', `/workspaces/${wsId}/agents/${agent.id}/token`, {})).json.token;
    const mcp = mcpClient(hq.base, token);
    await mcp('tools/call', toolCall('office_choose_appearance', { appearance: { body: 'skin-1', outfit: 'nope', hair: 'curly', accessory: 'none' }, reason: 'x' }));
    await mcp('tools/call', toolCall('office_choose_appearance', { appearance: LOOK, reason: 'Calm and focused' }));
    await call('POST', `/workspaces/${wsId}/agents/${agent.id}/appearance/accept`, {});
    const approval = (await mcp('tools/call', toolCall('office_request_approval', { title: 'Deploy', detail: 'v2' }))).json.result.structuredContent.approval;
    await mcp('tools/call', toolCall('office_report_usage', { tokensIn: 5, tokensOut: 1 }));
    await mcp('tools/call', toolCall('office_set_status', { status: 'blocked', note: 'Waiting on CI' }));
    await call('POST', `/workspaces/${wsId}/approvals/${approval.id}/decision`, { decision: 'approved' });
    await new Promise((r) => setTimeout(r, 20));
    const types = calls.map((c) => JSON.parse(String(c.init.body)).type);
    assert.deepEqual(types, ['agent.created', 'appearance.proposed', 'appearance.accepted', 'approval.created', 'usage.updated', 'agent.status', 'approval.decided'], 'a failed tool call publishes nothing');
    const status = calls.map((c) => JSON.parse(String(c.init.body))).find((e) => e.type === 'agent.status');
    assert.deepEqual(status.data, { agentId: agent.id, status: 'blocked' }, 'the free-text note stays out of realtime events');
    assert.ok(calls.every((c) => c.init.redirect === 'error'), 'signed calls never follow redirects');
    assert.ok(calls.every((c) => c.url === `https://rt.example/internal/workspaces/${wsId}/events`));
    const bodies = calls.map((c) => String(c.init.body)).join('');
    assert.equal(bodies.includes(token), false, 'agent tokens never leave in events');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-03] a viewer also gets a ticket carrying the viewer role', async () => {
  const hq = await startHqServer(RT_ENV);
  try {
    const owner = hqClient(hq.base);
    const wsId = (await owner('POST', '/auth/mock', { subject: 'owner' })).json.workspace.id;
    const viewer = hqClient(hq.base);
    const viewerId = (await viewer('POST', '/auth/mock', { subject: 'viewer' })).json.user.id;
    await hq.db
      .prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run(wsId, viewerId, 'viewer', new Date().toISOString());
    const res = await viewer('POST', `/workspaces/${wsId}/ws-ticket`, {});
    assert.equal(res.status, 201);
    assert.equal((await verifyHqRealtimeTicket(KEY, res.json.ticket)).claims?.role, 'viewer');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-03] deleting an account closes the rooms of its own offices and only its own sockets elsewhere', async () => {
  const { calls, fetchImpl } = recordingFetch();
  const hq = await startHqServer(RT_ENV, { fetchImpl });
  try {
    const call = hqClient(hq.base);
    const login = await call('POST', '/auth/mock', { subject: 'leaver' });
    const wsId = login.json.workspace.id;
    const otherId = (await hqClient(hq.base)('POST', '/auth/mock', { subject: 'stays' })).json.workspace.id;
    await hq.db.prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(otherId, login.json.user.id, 'member', new Date().toISOString());
    assert.equal((await deleteOwnAccount(call)).status, 200);
    await new Promise((r) => setTimeout(r, 20));
    const sentTo = (id: string) => calls.filter((c) => c.url === `https://rt.example/internal/workspaces/${id}/revoke`).map((c) => JSON.parse(String(c.init.body)));
    assert.deepEqual(sentTo(wsId), [{ closeRoom: true }]);
    assert.deepEqual(sentTo(otherId), [{ userId: login.json.user.id }]);
    const revoke = calls.find((c) => c.url.includes(wsId));
    const headers = revoke!.init.headers as Record<string, string>;
    const verdict = await verifyHqRealtimeEvent(KEY, {
      timestamp: Number(headers['x-hq-timestamp']),
      workspaceId: wsId,
      body: String(revoke!.init.body),
      signature: headers['x-hq-signature'],
      scope: 'revoke',
    });
    assert.equal(verdict, 'OK');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-03] a room that could not be closed is tried again until the worker answers', async () => {
  let up = false;
  const closes: string[] = [];
  const fetchImpl = async (url: unknown, init: { body: string }) => {
    if (JSON.parse(init.body).closeRoom) closes.push(String(url));
    return new Response('{}', { status: up ? 200 : 503 });
  };
  const hq = await startHqServer(RT_ENV, { fetchImpl: fetchImpl as never });
  try {
    const call = hqClient(hq.base);
    const wsId = (await call('POST', '/auth/mock', { subject: 'leaver' })).json.workspace.id;
    assert.equal((await deleteOwnAccount(call)).status, 200, 'the deletion does not wait for the worker');
    await new Promise((r) => setTimeout(r, 20));
    const left = async () => (await hq.db.prepare('SELECT * FROM hq_room_closures').all()).map((row: { workspace_id: string }) => row.workspace_id);
    const publish = createHqRealtimePublisher({ env: RT_ENV, fetchImpl: fetchImpl as never, logger: { warn() {} } });
    assert.deepEqual(await left(), [wsId]);
    await assert.rejects(closeRememberedRooms(hq.db, publish), { code: 'HQ_ROOM_CLOSE_FAILED' });
    assert.deepEqual(await left(), [wsId]);
    up = true;
    assert.deepEqual(await closeRememberedRooms(hq.db, publish), { closedRooms: 1 });
    assert.deepEqual(await left(), []);
    assert.deepEqual(closes, Array(3).fill(`https://rt.example/internal/workspaces/${wsId}/revoke`));
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-03] while realtime is switched off, rooms to close wait and a failure on record stays one', async () => {
  const cron = { OPS_CRON_TOKEN: 'cron-'.repeat(8) };
  const down = (async () => new Response('{}', { status: 503 })) as unknown as typeof fetch;
  const on = await startHqServer({ ...RT_ENV, ...cron }, { fetchImpl: down });
  const off = await listenHq(on.db, { ...HQ_TEST_ENV, ...cron }, down);
  const pass = async (base: string) =>
    (await fetch(`${base}/internal/maintenance`, {
      method: 'POST', headers: { authorization: `Bearer ${cron.OPS_CRON_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ tasks: ['rooms'] }),
    })).json() as Promise<Record<string, any>>;
  try {
    const leave = async (base: string, subject: string) => {
      const call = hqClient(base);
      const id = (await call('POST', '/auth/mock', { subject })).json.workspace.id;
      assert.equal((await deleteOwnAccount(call)).status, 200);
      await new Promise((r) => setTimeout(r, 20));
      return id;
    };
    const first = await leave(on.base, 'one');
    const failed = await pass(on.base);
    assert.deepEqual([failed.ok, failed.rooms.error], [false, 'HQ_ROOM_CLOSE_FAILED']);
    const second = await leave(off.base, 'two');
    const held = await pass(off.base);
    assert.deepEqual([held.ok, held.rooms, held.alerts], [true, undefined, []]);
    assert.ok((await on.db.prepare("SELECT failing_since FROM hq_maintenance_state WHERE task = 'rooms'").get()).failing_since);
    const left = (await on.db.prepare('SELECT workspace_id FROM hq_room_closures').all()).map((row: { workspace_id: string }) => row.workspace_id);
    assert.deepEqual(left.sort(), [first, second].sort(), 'an office deleted while realtime is off may still have a room from before');
  } finally {
    await off.close();
    await on.close();
  }
});

test('[UPM-HQ-03] a room closed at once, or an office deleted before realtime was ever on, leaves nothing to try again', async () => {
  for (const env of [RT_ENV, HQ_TEST_ENV]) {
    const hq = await startHqServer(env, { fetchImpl: recordingFetch().fetchImpl });
    try {
      const call = hqClient(hq.base);
      await call('POST', '/auth/mock', { subject: 'leaver' });
      assert.equal((await deleteOwnAccount(call)).status, 200);
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(await hq.db.prepare('SELECT * FROM hq_room_closures').all(), []);
    } finally {
      await hq.close();
    }
  }
});

test('[UPM-HQ-03] a member who left is disconnected from other offices later when the worker did not answer at once', async () => {
  let up = false;
  const sent: string[] = [];
  const fetchImpl = (async (url: string, init: { body: string }) => {
    if (JSON.parse(init.body).userId) sent.push(`${url} ${JSON.parse(init.body).userId}`);
    return new Response('{}', { status: up ? 200 : 503 });
  }) as unknown as typeof fetch;
  const hq = await startHqServer(RT_ENV, { fetchImpl });
  try {
    const host = (await hqClient(hq.base)('POST', '/auth/mock', { subject: 'stays' })).json.workspace.id;
    const leave = async (subject: string) => {
      const call = hqClient(hq.base);
      const { user } = (await call('POST', '/auth/mock', { subject })).json;
      await hq.db.prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(host, user.id, 'viewer', new Date().toISOString());
      assert.equal((await deleteOwnAccount(call)).status, 200, 'the deletion does not wait for the worker');
      await new Promise((r) => setTimeout(r, 20));
      return user.id as string;
    };
    const left = async () => (await hq.db.prepare('SELECT workspace_id, user_id FROM hq_member_closures ORDER BY user_id').all()).map((row: Record<string, string>) => [row.workspace_id, row.user_id]);
    const publish = createHqRealtimePublisher({ env: RT_ENV, fetchImpl, logger: { warn() {} } });
    const [one, two] = [await leave('one'), await leave('two')].sort();
    assert.deepEqual(await left(), [[host, one], [host, two]]);
    sent.length = 0;
    await assert.rejects(closeRememberedConnections(hq.db, publish), { code: 'HQ_ROOM_CLOSE_FAILED' });
    assert.equal((await left()).length, 2);
    up = true;
    assert.deepEqual(await closeRememberedConnections(hq.db, publish), { closedRooms: 2, closedMembers: 2 });
    assert.deepEqual(await left(), []);
    assert.deepEqual(sent.sort(), [one, one, two, two].map((id) => `https://rt.example/internal/workspaces/${host}/revoke ${id}`));
    await leave('three');
    assert.deepEqual(await left(), [], 'closed at once: nothing is kept');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-03] the id of a member who left is kept no longer than their connections can last, also while realtime is off', async () => {
  assert.ok(MEMBER_CONNECTION_ENDS_MS >= SOCKET_MAX_AGE_MS + HQ_REALTIME_TICKET_TTL_MS);
  const cron = { OPS_CRON_TOKEN: 'cron-'.repeat(8) };
  const down = (async () => new Response('{}', { status: 503 })) as unknown as typeof fetch;
  const on = await startHqServer({ ...RT_ENV, ...cron }, { fetchImpl: down });
  const off = await listenHq(on.db, { ...HQ_TEST_ENV, ...cron }, down);
  try {
    await ensureHqSchema(on.db);
    const now = new Date();
    const ids = async () => (await on.db.prepare('SELECT user_id FROM hq_member_closures').all()).map((row: Record<string, string>) => row.user_id);
    await rememberMemberToClose(on.db, ['ws_x'], 'usr_old', true, new Date(now.getTime() - MEMBER_CONNECTION_ENDS_MS));
    await rememberMemberToClose(on.db, ['ws_x'], 'usr_new', true, now);
    await rememberMemberToClose(on.db, ['ws_x'], 'usr_never', false, now);
    const res = await fetch(`${off.base}/internal/maintenance`, {
      method: 'POST', headers: { authorization: `Bearer ${cron.OPS_CRON_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ tasks: ['rooms'] }),
    });
    assert.deepEqual([res.status, ((await res.json()) as Record<string, unknown>).rooms], [200, undefined]);
    assert.deepEqual(await ids(), ['usr_new']);
    const calls: string[] = [];
    const publish = { closeRoom: async () => true, revokeUser: async (_ws: string, id: string) => calls.push(id) > 99 };
    await closeRememberedConnections(on.db, publish, new Date(now.getTime() + MEMBER_CONNECTION_ENDS_MS));
    assert.deepEqual([await ids(), calls], [[], []]);
  } finally {
    await off.close();
    await on.close();
  }
});

test('[UPM-HQ-03] plain http realtime origins are refused on a production runtime', async () => {
  const { resolveHqRealtimeConfig } = await import('../../server/hq/hqRealtime.js');
  assert.equal(resolveHqRealtimeConfig({ ...RT_ENV, HQ_REALTIME_ORIGIN: 'http://rt.example', NODE_ENV: 'production' }), null);
  assert.equal(resolveHqRealtimeConfig({ ...RT_ENV, HQ_REALTIME_ORIGIN: 'http://127.0.0.1:8787' })?.socketUrl, 'ws://127.0.0.1:8787/ws');
});

test('[UPM-HQ-03] logout targets the ticket session in every workspace even when the worker is down', { timeout: 5000 }, async () => {
  const { calls, fetchImpl } = recordingFetch();
  let finishLogout!: () => void;
  const logoutDone = new Promise<void>(resolve => { finishLogout = resolve; });
  let sentBoth!: () => void;
  const sent = new Promise<void>(resolve => { sentBoth = resolve; });
  const hq = await startHqServer(RT_ENV, { fetchImpl: async (...args) => {
    await fetchImpl(...args);
    if (calls.length === 2) sentBoth();
    await logoutDone;
    throw new Error('offline');
  } });
  try {
    const call = hqClient(hq.base);
    const login = await call('POST', '/auth/mock', { subject: 'owner' });
    const first = login.json.workspace.id;
    const second = (await call('POST', '/workspaces', {})).json.workspace.id;
    const row = await hq.db.prepare('SELECT token_hash FROM hq_sessions').get();
    const sessionTag = createHash('sha256').update(row.token_hash).digest('hex').slice(0, 32);
    const ticket = (await call('POST', `/workspaces/${first}/ws-ticket`, {})).json.ticket;
    assert.equal((await verifyHqRealtimeTicket(KEY, ticket)).claims?.sessionTag, sessionTag);
    const other = hqClient(hq.base);
    await other('POST', '/auth/mock', { subject: 'owner' });
    assert.equal((await call('POST', '/auth/logout', {})).status, 200);
    finishLogout();
    await sent;
    assert.equal((await other('GET', '/me')).status, 200);
    assert.ok(!await hq.db.prepare('SELECT 1 FROM hq_sessions WHERE token_hash = ?').get(row.token_hash));
    assert.equal(calls.length, 2);
    for (const workspaceId of [first, second]) {
      const revoke = calls.find(c => c.url === `https://rt.example/internal/workspaces/${workspaceId}/revoke`)!;
      const headers = revoke.init.headers as Record<string, string>;
      const body = String(revoke.init.body);
      assert.deepEqual(JSON.parse(body), { sessionUserId: login.json.user.id, sessionTag });
      assert.ok(revoke.init.signal);
      assert.equal(await verifyHqRealtimeEvent(KEY, {
        timestamp: Number(headers['x-hq-timestamp']), workspaceId, body, signature: headers['x-hq-signature'], scope: 'revoke',
      }), 'OK');
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-03] an old worker can refuse a session revoke without a user-wide retry', async () => {
  const warnings: unknown[][] = [];
  const bodies: string[] = [];
  const publish = createHqRealtimePublisher({
    env: RT_ENV,
    logger: { warn: (...args) => warnings.push(args) },
    fetchImpl: async (_, init) => {
      bodies.push(String(init?.body));
      return new Response(null, { status: 400 });
    },
  });
  assert.equal(await publish.revokeSession('ws1', 'u1', 'a'.repeat(32)), false);
  assert.equal(bodies.length, 1);
  assert.equal('userId' in JSON.parse(bodies[0]), false);
  assert.deepEqual(warnings, []);
});

test('[UPM-HQ-03] a worker that cannot close a room still closes the sockets of the owner who left', async () => {
  const bodies: unknown[] = [];
  const fetchImpl = async (_url: unknown, init: { body: string }) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return new Response('{}', { status: body.closeRoom ? 400 : 200 });
  };
  const publish = createHqRealtimePublisher({ env: RT_ENV, fetchImpl: fetchImpl as never, logger: { warn() {} } });
  assert.equal(await publish.closeRoom('ws1', 'usr_1'), false, 'the room itself is still open, so it is tried again');
  assert.deepEqual(bodies, [{ closeRoom: true }, { userId: 'usr_1' }]);
});
