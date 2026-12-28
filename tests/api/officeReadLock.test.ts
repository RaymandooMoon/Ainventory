// [UPM-OPS-06] /dev office read lock: production reads need the chairman session or the view-only link token
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { resolveOfficeReadToken } from '../../server/officeReadLock.js';

const BASE = 'b'.repeat(40);
const PROD = { NODE_ENV: 'production', OAUTH_STATE_SECRET: BASE, APP_PUBLIC_ORIGIN: 'https://ainvtry.com' };
const derived = crypto.createHmac('sha256', BASE).update('office-read-token.v1').digest('hex');

test('[UPM-OPS-06] the read token: explicit wins, production derives one, local stays open, and it can be switched off', () => {
  assert.equal(resolveOfficeReadToken({ OFFICE_PLATFORM_READ_TOKEN: 'explicit' }), 'explicit');
  assert.equal(resolveOfficeReadToken(PROD), derived);
  assert.equal(resolveOfficeReadToken({ K_SERVICE: 'ainventory-api', OAUTH_STATE_SECRET: BASE }), derived, 'Cloud Run counts as production');
  assert.equal(resolveOfficeReadToken({ OAUTH_STATE_SECRET: BASE }), '', 'local and test runs stay open');
  assert.equal(resolveOfficeReadToken({ ...PROD, OFFICE_PLATFORM_READ_LOCK: 'off' }), '');
  assert.equal(resolveOfficeReadToken({ NODE_ENV: 'production', OAUTH_STATE_SECRET: 'short' }), '', 'no usable base secret, no derived token');
  assert.equal(derived.includes(BASE), false);
});

async function start() {
  const app = express();
  app.use(
    '/api/office-platform/v1',
    createOfficePlatformRouter({
      env: PROD,
      apiKey: ['k', 'prod', 'test'].join('-'),
      hmacSecret: ['h', 'prod', 'test'].join('-'),
      resolveOperatorSession: async (req: { headers?: Record<string, string> }) => ({ ok: req.headers?.['x-test-chairman'] === '1' }),
    } as never)
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}/api/office-platform/v1`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('[UPM-OPS-06] in production anonymous reads are refused; the chairman session and the link token read; the link never opens private rooms', async () => {
  const office = await start();
  try {
    assert.equal((await fetch(`${office.base}/tenants/invtry-hq/state`)).status, 401);
    const anonStream = await fetch(`${office.base}/tenants/invtry-hq/stream`);
    assert.equal(anonStream.status, 401);
    await anonStream.body?.cancel();
    assert.equal((await fetch(`${office.base}/tenants/invtry-hq/state`, { headers: { 'x-test-chairman': '1' } })).status, 200);
    assert.equal((await fetch(`${office.base}/tenants/invtry-hq/state`, { headers: { 'x-office-read-token': derived } })).status, 200);

    assert.equal((await fetch(`${office.base}/tenants/invtry-hq/read-link`)).status, 403, 'only the chairman gets the link');
    assert.equal((await fetch(`${office.base}/tenants/invtry-hq/read-link`, { headers: { 'x-office-read-token': derived } })).status, 403, 'a link holder cannot mint links');
    const link = await fetch(`${office.base}/tenants/invtry-hq/read-link`, { headers: { 'x-test-chairman': '1' } });
    assert.equal(link.status, 200);
    assert.equal(link.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await link.json(), { ok: true, locked: true, url: `https://ainvtry.com/dev#token=${derived}` });

    const talk = await fetch(`${office.base}/tenants/invtry-hq/ain-talk/messages`, { headers: { 'x-office-read-token': derived } });
    const talkJson = (await talk.json()) as { chairmanAuthenticated: boolean; messages: Array<{ roomId: string; isPrivate?: boolean }> };
    assert.equal(talkJson.chairmanAuthenticated, false);
    assert.equal(talkJson.messages.some((m) => m.isPrivate || m.roomId === 'ceo-dm'), false, 'view-only link keeps private rooms closed');
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] a view-only link opens the office it was made for and no other', async () => {
  const office = await start();
  const read = (tenant: string, token: string) =>
    fetch(`${office.base}/tenants/${tenant}/state`, { headers: { 'x-office-read-token': token } }).then((r) => r.status);
  const linkToken = async (tenant: string) => {
    const link = await fetch(`${office.base}/tenants/${tenant}/read-link`, { headers: { 'x-test-chairman': '1' } });
    const url = new URL(((await link.json()) as { url: string }).url);
    assert.equal(url.search, `?tenant=${tenant}`, 'the token is not in the part that a server logs');
    return new URLSearchParams(url.hash.slice(1)).get('token') || '';
  };
  try {
    const [first, second] = [await linkToken('first-co'), await linkToken('second-co')];
    const guessed = crypto.createHmac('sha256', derived).update('office-read-token.tenant.first-co').digest('hex');
    assert.equal(await read('first-co', guessed), 401, 'our own link does not tell the others');
    assert.deepEqual([await read('first-co', first), await read('second-co', second)], [200, 200]);
    assert.deepEqual([await read('second-co', first), await read('invtry-hq', first), await read('first-co', derived)], [401, 401, 401]);
  } finally {
    await office.close();
  }
});
