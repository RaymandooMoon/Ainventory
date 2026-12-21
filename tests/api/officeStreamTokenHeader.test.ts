// [UPM-OPS-06] Office read tokens travel only in headers: a token in the stream URL is ignored; the stream opens on a single-use ticket (masterplan G5)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

const READ_TOKEN = ['office', 'read', 'header', 'only'].join('-');

async function start() {
  const app = express();
  app.use('/api/office-platform/v1', createOfficePlatformRouter({ readToken: READ_TOKEN, apiKey: ['k', 'test'].join('-') } as never));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, base: `http://127.0.0.1:${port}/api/office-platform/v1` };
}

test('[UPM-OPS-06] /stream refuses a read token in the query string; a header-issued ticket opens it exactly once', async () => {
  const { server, base } = await start();
  try {
    const inUrl = await fetch(`${base}/tenants/invtry-hq/stream?token=${READ_TOKEN}`);
    assert.equal(inUrl.status, 401, 'a token in the URL must not open the stream');
    await inUrl.body?.cancel();

    assert.equal((await fetch(`${base}/tenants/invtry-hq/stream-ticket`, { method: 'POST' })).status, 401, 'tickets need the read token');
    const issued = await fetch(`${base}/tenants/invtry-hq/stream-ticket`, { method: 'POST', headers: { 'x-office-read-token': READ_TOKEN } });
    assert.equal(issued.status, 200);
    assert.equal(issued.headers.get('cache-control'), 'no-store');
    const { ticket } = (await issued.json()) as { ticket: string };
    assert.equal(ticket.includes(READ_TOKEN), false);

    const wrongTenant = await fetch(`${base}/tenants/acme-ai-studio/stream?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(wrongTenant.status, 401, 'a ticket only opens its own tenant');
    assert.equal(((await wrongTenant.json()) as { error: string }).error, 'TICKET_WRONG_TENANT');

    const ctrl = new AbortController();
    const first = await fetch(`${base}/tenants/invtry-hq/stream?ticket=${encodeURIComponent(ticket)}`, { signal: ctrl.signal });
    assert.equal(first.status, 200);
    assert.ok(first.headers.get('content-type')?.includes('text/event-stream'));
    const chunk = await first.body!.getReader().read();
    assert.match(new TextDecoder().decode(chunk.value), /event: connected/);
    ctrl.abort();

    const replay = await fetch(`${base}/tenants/invtry-hq/stream?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(replay.status, 401, 'a ticket found in a log is already spent');
    assert.equal(((await replay.json()) as { error: string }).error, 'TICKET_REUSED');
    const forged = await fetch(`${base}/tenants/invtry-hq/stream?ticket=${encodeURIComponent(ticket.slice(0, -2) + 'xx')}`);
    assert.equal(forged.status, 401);
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});

test('[UPM-OPS-06] stream tickets expire after 60 seconds', async () => {
  const { createOfficeStreamTickets } = await import('../../server/officeStreamTicket.js');
  let now = 1_000_000;
  const tickets = createOfficeStreamTickets(Buffer.alloc(32, 7), { now: () => now });
  const t = tickets.issue('invtry-hq') as string;
  now += 60_001;
  assert.equal(tickets.redeem(t, 'invtry-hq'), 'TICKET_EXPIRED');
  const other = createOfficeStreamTickets(Buffer.alloc(32, 8), { now: () => now });
  assert.equal(other.redeem(tickets.issue('invtry-hq') as string, 'invtry-hq'), 'TICKET_BAD_SIGNATURE', 'another key cannot accept it');
});

test('[UPM-OPS-06] /state ignores ?token= too, so no read route takes a URL token', async () => {
  const { server, base } = await start();
  try {
    const inUrl = await fetch(`${base}/tenants/invtry-hq/state?token=${READ_TOKEN}`);
    assert.equal(inUrl.status, 401);
    const inHeader = await fetch(`${base}/tenants/invtry-hq/state`, { headers: { 'x-office-read-token': READ_TOKEN } });
    assert.equal(inHeader.status, 200);
  } finally {
    server.close();
  }
});
