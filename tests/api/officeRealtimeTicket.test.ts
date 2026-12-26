// [UPM-HQ-03] /dev office ws-ticket: same read check as /stream, 200 { realtime:false } when off (never 503), 201 viewer ticket when on
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { verifyHqRealtimeTicket } from '../../src/shared/hqRealtimeTicket.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

const READ = ['office', 'ticket', 'read'].join('-');
const KEY = 't'.repeat(40);

async function start(env: Record<string, string>) {
  const published: Array<[string, string]> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    published.push([String(url), String(init.body)]);
    return new Response('{}', { status: 202 });
  }) as unknown as typeof fetch;
  const app = express();
  app.use('/api/office-platform/v1', createOfficePlatformRouter({ readToken: READ, apiKey: ['a', 'k'].join('-'), env, fetchImpl } as never));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}/api/office-platform/v1`, published, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('[UPM-HQ-03] office ws-ticket without realtime config answers 200 realtime:false, and still checks the read token', async () => {
  const office = await start({});
  try {
    const anon = await fetch(`${office.base}/tenants/invtry-hq/ws-ticket`, { method: 'POST' });
    assert.equal(anon.status, 401);
    const res = await fetch(`${office.base}/tenants/invtry-hq/ws-ticket`, { method: 'POST', headers: { 'x-office-read-token': READ } });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, realtime: false, reason: 'REALTIME_DISABLED', fallback: 'sse' });
    assert.equal(res.headers.get('cache-control'), 'no-store');
  } finally {
    await office.close();
  }
});

test('[UPM-HQ-03] with realtime on, office events go to the office room and readers get a viewer ticket', async () => {
  const office = await start({ HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ORIGIN: 'https://rt.example', GITHUB_TOKEN: '' });
  try {
    const res = await fetch(`${office.base}/tenants/invtry-hq/ws-ticket`, { method: 'POST', headers: { 'x-office-read-token': READ } });
    assert.equal(res.status, 201);
    const json = (await res.json()) as { ticket: string; url: string; protocols: string[]; realtime: boolean };
    assert.equal(json.realtime, true);
    assert.equal(json.url, 'wss://rt.example/ws');
    const verdict = await verifyHqRealtimeTicket(KEY, json.ticket);
    assert.equal(verdict.claims?.workspaceId, 'officeview2_invtry-hq');

    const ev = await fetch(`${office.base}/tenants/invtry-hq/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-office-api-key': ['a', 'k'].join('-') },
      body: JSON.stringify({ agentId: 'exec-cto', action: 'WORKING', title: 'Building' }),
    });
    assert.equal(ev.status, 202);
    await new Promise((r) => setTimeout(r, 50));
    const toRoom = office.published.filter(([url]) => url === 'https://rt.example/internal/workspaces/officeview2_invtry-hq/events');
    assert.ok(toRoom.length >= 1, 'the office event reached the Durable Object room');
    assert.equal(JSON.parse(toRoom[0][1]).type, 'office.event');
  } finally {
    await office.close();
  }
});
