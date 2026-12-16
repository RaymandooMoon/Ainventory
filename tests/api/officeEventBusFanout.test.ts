// [UPM-OPS-06] Two server instances share SSE events through the LISTEN/NOTIFY bus
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { createOfficeEventBus } from '../../server/officeEventBus.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { createServerLogger } from '../../server/serverLogger.js';
import { createFakePgNotifyHub, waitFor } from '../helpers/fakePgNotifyHub.ts';

function start(routerOptions: Record<string, unknown>): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use('/api/office-platform/v1', createOfficePlatformRouter(routerOptions));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/api/office-platform/v1` });
    });
  });
}

function openSse(url: string): { frames: string[]; close: () => void } {
  const frames: string[] = [];
  const req = http.get(url, (res) => {
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => frames.push(chunk));
  });
  req.on('error', () => {});
  return { frames, close: () => req.destroy() };
}

async function post(url: string, body: unknown, headers: Record<string, string>) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return (await res.json()) as Record<string, unknown>;
}

test('[UPM-OPS-06] EventBus fan-out: a command claimed on instance B reaches an SSE client on instance A', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-fanout-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: path.join(tmp, 'fanout.sqlite'), forceSqlJs: true });
  const hub = createFakePgNotifyHub();
  const quiet = createServerLogger('test', { sink: () => {} });
  const busA = createOfficeEventBus({ pool: hub.createPool(), db, instanceId: 'A', logger: quiet });
  const busB = createOfficeEventBus({ pool: hub.createPool(), db, instanceId: 'B', logger: quiet });
  await waitFor(() => hub.listenerCount() === 2);

  const workerToken = crypto.randomBytes(24).toString('hex');
  const common = {
    db,
    workerToken,
    failClosedInProduction: false,
    logger: quiet,
    resolveOperatorSession: async (req: { headers?: Record<string, string> }) => ({ ok: req.headers?.['x-test-chairman'] === '1', actor: 'chairman' }),
  };
  const A = await start({ ...common, eventBus: busA });
  const B = await start({ ...common, eventBus: busB });
  const chairman = { 'x-test-chairman': '1' };
  const worker = { 'x-dev-hq-worker-token': workerToken };
  const sse = openSse(`${A.baseUrl}/tenants/invtry-hq/stream`);

  try {
    await waitFor(() => sse.frames.join('').includes('event: connected'));
    await post(`${B.baseUrl}/tenants/invtry-hq/worker/heartbeat`, { workerId: 'vm-1', hostLabel: 'VM' }, worker);
    const put = await fetch(`${B.baseUrl}/tenants/invtry-hq/agent-brains/dept-cto-stitch`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...chairman },
      body: JSON.stringify({ modelId: 'opencode:gemini-4-neon' }),
    });
    assert.equal(put.status, 200);

    const sent = await post(`${B.baseUrl}/tenants/invtry-hq/commands`, { kind: 'message', agentId: 'dept-cto-stitch', note: '시안 정합성 확인' }, chairman);
    const cmd = sent.command as { id: string };
    await post(`${B.baseUrl}/tenants/invtry-hq/worker/claim`, { workerId: 'vm-1' }, worker);

    await waitFor(() => {
      const text = sse.frames.join('');
      return text.includes('event: command_update') && text.includes(cmd.id) && text.includes('"status":"running"');
    });

    // Instance A's cached store is marked dirty, so its next read reflects B's change
    const stateA = (await (await fetch(`${A.baseUrl}/tenants/invtry-hq/state`)).json()) as { commands: Array<{ id: string; status: string }> };
    assert.equal(stateA.commands.find((c) => c.id === cmd.id)?.status, 'running');
  } finally {
    sse.close();
    A.server.close();
    B.server.close();
    await busA.close();
    await busB.close();
    closeAndFlush();
  }
});
