// [UPM-OPS-06] Office read tokens travel only in headers: a token in the stream URL is ignored (masterplan G5)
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

test('[UPM-OPS-06] /stream refuses a read token in the query string and accepts it in the header', async () => {
  const { server, base } = await start();
  try {
    const inUrl = await fetch(`${base}/tenants/invtry-hq/stream?token=${READ_TOKEN}`);
    assert.equal(inUrl.status, 401, 'a token in the URL must not open the stream');
    await inUrl.body?.cancel();

    const ctrl = new AbortController();
    const inHeader = await fetch(`${base}/tenants/invtry-hq/stream`, { headers: { 'x-office-read-token': READ_TOKEN }, signal: ctrl.signal });
    assert.equal(inHeader.status, 200);
    assert.ok(inHeader.headers.get('content-type')?.includes('text/event-stream'));
    const first = await inHeader.body!.getReader().read();
    assert.match(new TextDecoder().decode(first.value), /event: connected/);
    ctrl.abort();
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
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
