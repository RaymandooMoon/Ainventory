// [UPM-OPS-06] Cross-instance office event bus (Postgres LISTEN/NOTIFY fan-out)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { createOfficeEventBus, decodeBusPayload, encodeBusMessage } from '../../server/officeEventBus.js';
import { createServerLogger } from '../../server/serverLogger.js';
import { createFakePgNotifyHub, waitFor } from '../helpers/fakePgNotifyHub.ts';

const quietLogger = createServerLogger('test', { sink: () => {} });

test('encode/decode keep small messages inline and reject malformed payloads', () => {
  const msg = { origin: 'a', tenantId: 't', event: 'command_update', payload: { id: 1 } };
  const inline = encodeBusMessage(msg);
  assert.ok(inline);
  assert.deepEqual(decodeBusPayload(inline), { message: msg });
  assert.equal(encodeBusMessage({ ...msg, payload: 'x'.repeat(9000) }), null);
  assert.equal(decodeBusPayload('not json'), null);
  assert.deepEqual(decodeBusPayload('{"ref":"evo_1","origin":"b"}'), { ref: 'evo_1', origin: 'b' });
});

test('local-only bus (no pool) never publishes and reports distributed=false', async () => {
  const bus = createOfficeEventBus({ logger: quietLogger });
  assert.equal(bus.distributed, false);
  assert.deepEqual(await bus.publish('t', 'e', {}), { ok: true, distributed: false });
});

test('events reach other instances but never echo back to the publisher', async () => {
  const hub = createFakePgNotifyHub();
  const a = createOfficeEventBus({ pool: hub.createPool(), instanceId: 'A', logger: quietLogger });
  const b = createOfficeEventBus({ pool: hub.createPool(), instanceId: 'B', logger: quietLogger });
  await waitFor(() => hub.listenerCount() === 2);
  const gotA: unknown[] = [];
  const gotB: unknown[] = [];
  a.subscribe((m) => gotA.push(m));
  b.subscribe((m) => gotB.push(m));

  const res = await a.publish('invtry-hq', 'command_update', { id: 'cmd_1', status: 'running' });
  assert.equal(res.via, 'notify');
  await waitFor(() => gotB.length === 1);
  assert.deepEqual(gotB[0], { origin: 'A', tenantId: 'invtry-hq', event: 'command_update', payload: { id: 'cmd_1', status: 'running' } });
  assert.equal(gotA.length, 0);
  await a.close();
  await b.close();
  assert.equal(hub.listenerCount(), 0);
});

test('large events travel through the outbox table', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-bus-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: path.join(tmp, 'bus.sqlite'), forceSqlJs: true });
  const hub = createFakePgNotifyHub();
  const a = createOfficeEventBus({ pool: hub.createPool(), db, instanceId: 'A', logger: quietLogger });
  const b = createOfficeEventBus({ pool: hub.createPool(), db, instanceId: 'B', logger: quietLogger });
  await waitFor(() => hub.listenerCount() === 2);
  const got: Array<{ payload: { body: string } }> = [];
  b.subscribe((m) => got.push(m as { payload: { body: string } }));

  const big = 'x'.repeat(20_000);
  const res = await a.publish('invtry-hq', 'ain_talk_message', { body: big });
  assert.equal(res.via, 'outbox');
  await waitFor(() => got.length === 1);
  assert.equal(got[0].payload.body.length, 20_000);
  assert.ok(hub.notifications.every((n) => Buffer.byteLength(n.payload) < 8000));
  await a.close();
  await b.close();
  closeAndFlush();
});

test('a handler that throws does not stop other handlers', async () => {
  const hub = createFakePgNotifyHub();
  const warnings: string[] = [];
  const logger = createServerLogger('test', { sink: (_sev, line) => warnings.push(line) });
  const a = createOfficeEventBus({ pool: hub.createPool(), instanceId: 'A', logger: quietLogger });
  const b = createOfficeEventBus({ pool: hub.createPool(), instanceId: 'B', logger });
  await waitFor(() => hub.listenerCount() === 2);
  const got: unknown[] = [];
  b.subscribe(() => {
    throw new Error('boom');
  });
  b.subscribe((m) => got.push(m));
  await a.publish('t', 'e', {});
  await waitFor(() => got.length === 1);
  assert.ok(warnings.some((w) => w.includes('handler_failed') && w.includes('boom')));
  await a.close();
  await b.close();
});
