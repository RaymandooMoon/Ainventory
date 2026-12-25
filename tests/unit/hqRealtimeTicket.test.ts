// [UPM-HQ-03] One-time 60s WebSocket tickets and signed server→room events (shared by server and worker)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HQ_REALTIME_TICKET_TTL_MS,
  isHqRealtimeKeyUsable,
  normalizeHqRealtimeEvent,
  signHqRealtimeEvent,
  signHqRealtimeTicket,
  verifyHqRealtimeEvent,
  verifyHqRealtimeTicket,
} from '../../src/shared/hqRealtimeTicket.js';

const KEY = 'k'.repeat(40);
const OTHER = 'o'.repeat(40);
const NOW = 1_800_000_000_000;

test('[UPM-HQ-03] a ticket verifies once within 60 seconds and carries workspace, user and role', async () => {
  const ticket = await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'u1', role: 'owner' }, NOW);
  const ok = await verifyHqRealtimeTicket(KEY, ticket, NOW + 1000);
  assert.equal(ok.ok, true);
  assert.equal(ok.claims?.workspaceId, 'ws1');
  assert.equal(ok.claims?.userId, 'u1');
  assert.equal(ok.claims?.role, 'owner');
  assert.match(ok.claims?.jti ?? '', /^[A-Za-z0-9_-]{16,}$/);
  assert.equal(ok.claims?.exp, NOW + HQ_REALTIME_TICKET_TTL_MS);
  assert.match(ticket, /^[A-Za-z0-9_.-]+$/, 'ticket must be a valid WebSocket subprotocol token');
});

test('[UPM-HQ-03] expired, tampered, wrong-key and malformed tickets are rejected', async () => {
  const ticket = await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'u1', role: 'viewer' }, NOW);
  assert.equal((await verifyHqRealtimeTicket(KEY, ticket, NOW + HQ_REALTIME_TICKET_TTL_MS + 1)).reason, 'TICKET_EXPIRED');
  assert.equal((await verifyHqRealtimeTicket(OTHER, ticket, NOW)).reason, 'TICKET_BAD_SIGNATURE');
  const [body, sig] = ticket.split('.');
  const forged = `${Buffer.from(JSON.stringify({ v: 1, ws: 'ws2', sub: 'u1', role: 'owner', jti: 'x'.repeat(22), exp: NOW + 1000 })).toString('base64url')}.${sig}`;
  assert.equal((await verifyHqRealtimeTicket(KEY, forged, NOW)).reason, 'TICKET_BAD_SIGNATURE');
  assert.equal(body.length > 0, true);
  for (const bad of ['', 'abc', 'a.b.c', '.', `${body}.`, 'x'.repeat(5000)]) {
    assert.equal((await verifyHqRealtimeTicket(KEY, bad, NOW)).ok, false, bad.slice(0, 10));
  }
});

test('[UPM-HQ-03] a ticket whose lifetime exceeds 60 seconds is rejected even if signed', async () => {
  const ticket = await signHqRealtimeTicket(KEY, { workspaceId: 'ws1', userId: 'u1', role: 'owner' }, NOW + 10 * 60_000);
  assert.equal((await verifyHqRealtimeTicket(KEY, ticket, NOW)).reason, 'TICKET_LIFETIME_TOO_LONG');
});

test('[UPM-HQ-03] short or missing keys are unusable and signing refuses them', async () => {
  assert.equal(isHqRealtimeKeyUsable(undefined), false);
  assert.equal(isHqRealtimeKeyUsable('short'), false);
  assert.equal(isHqRealtimeKeyUsable(KEY), true);
  await assert.rejects(() => signHqRealtimeTicket('short', { workspaceId: 'ws1', userId: 'u1', role: 'owner' }, NOW));
  assert.equal((await verifyHqRealtimeTicket('short', 'a.b', NOW)).reason, 'TICKET_KEY_UNUSABLE');
});

test('[UPM-HQ-03] server events are bound to timestamp, workspace and body', async () => {
  const body = JSON.stringify({ id: 'e1', type: 'approval.created', data: { approvalId: 'a1' } });
  const signature = await signHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body });
  assert.equal(await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, signature }, NOW + 1000), 'OK');
  assert.equal(await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws2', body, signature }, NOW), 'EVENT_BAD_SIGNATURE');
  assert.equal(await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body: `${body} `, signature }, NOW), 'EVENT_BAD_SIGNATURE');
  assert.equal(await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, signature }, NOW + 6 * 60_000), 'EVENT_STALE');
  assert.equal(await verifyHqRealtimeEvent(KEY, { timestamp: Number.NaN, workspaceId: 'ws1', body, signature }, NOW), 'EVENT_STALE');
});

test('[UPM-HQ-03] event normalization keeps known types and small payloads only', () => {
  const good = normalizeHqRealtimeEvent({ id: 'e1', type: 'usage.updated', at: '2026-12-10T00:00:00.000Z', data: { tokens: 5 } });
  assert.deepEqual(good, { ok: true, event: { id: 'e1', type: 'usage.updated', at: '2026-12-10T00:00:00.000Z', data: { tokens: 5 } } });
  assert.equal(normalizeHqRealtimeEvent({ id: 'e1', type: 'shell.exec', data: {} }).ok, false);
  assert.equal(normalizeHqRealtimeEvent({ id: '', type: 'usage.updated', data: {} }).ok, false);
  assert.equal(normalizeHqRealtimeEvent({ id: 'e1', type: 'usage.updated', data: 'str' }).ok, false);
  assert.equal(normalizeHqRealtimeEvent({ id: 'e1', type: 'usage.updated', data: { blob: 'x'.repeat(5000) } }).ok, false);
  assert.equal(normalizeHqRealtimeEvent(null).ok, false);
});

test('[UPM-HQ-03] an event signature cannot be reused for a revoke call, and unknown scopes are refused', async () => {
  const body = JSON.stringify({ userId: 'u1' });
  const signature = await signHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body });
  assert.equal(await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, signature, scope: 'revoke' }, NOW), 'EVENT_BAD_SIGNATURE');
  const revoke = await signHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, scope: 'revoke' });
  assert.equal(await verifyHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, signature: revoke, scope: 'revoke' }, NOW), 'OK');
  await assert.rejects(() => signHqRealtimeEvent(KEY, { timestamp: NOW, workspaceId: 'ws1', body, scope: 'admin' }));
});
