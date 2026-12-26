// [UPM-OPS-06] createApiRouter preserves exact rawBody for /office-platform/v1 HMAC verification
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-rawbody-api-'));
const prevEnv = {
  AINVENTORY_DB_PATH: process.env.AINVENTORY_DB_PATH,
  DATABASE_URL: process.env.DATABASE_URL,
  NODE_ENV: process.env.NODE_ENV,
  OFFICE_PLATFORM_API_KEY: process.env.OFFICE_PLATFORM_API_KEY,
  OFFICE_PLATFORM_HMAC_SECRET: process.env.OFFICE_PLATFORM_HMAC_SECRET,
  GITHUB_WEBHOOK_SECRET: process.env.GITHUB_WEBHOOK_SECRET,
  OFFICE_PLATFORM_DISABLE_LIVE_PROBE: process.env.OFFICE_PLATFORM_DISABLE_LIVE_PROBE,
};

const apiKey = crypto.randomBytes(12).toString('hex');
const hmacSecret = crypto.randomBytes(16).toString('hex');
const ghSecret = crypto.randomBytes(16).toString('hex');

process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'rawbody.db');
delete process.env.DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.OFFICE_PLATFORM_API_KEY = apiKey;
process.env.OFFICE_PLATFORM_HMAC_SECRET = hmacSecret;
process.env.GITHUB_WEBHOOK_SECRET = ghSecret;
process.env.OFFICE_PLATFORM_DISABLE_LIVE_PROBE = '1';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
let baseUrl = '';

before(async () => {
  const app = express();
  app.use('/api', createApiRouter());
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server?.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}/api/office-platform/v1`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  }
  dbMod.closeAndFlushDatabase?.();
  for (const [key, value] of Object.entries(prevEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('[UPM-OPS-06] createApiRouter preserves rawBody for x-hub-signature-256 and x-office-signature', async () => {
  // Pretty-printed JSON guarantees re-serialized JSON.stringify(req.body) would fail HMAC verification.
  const ghRaw = JSON.stringify(
    {
      action: 'opened',
      repository: { full_name: 'RaymandooMoon/Ainventory' },
      pull_request: {
        number: 12,
        title: 'Raw body check',
        html_url: 'https://github.com/RaymandooMoon/Ainventory/pull/12',
        user: { login: 'tester' },
      },
    },
    null,
    2
  );
  const ghSig = `sha256=${crypto.createHmac('sha256', ghSecret).update(ghRaw).digest('hex')}`;

  const ghOk = await fetch(`${baseUrl}/tenants/invtry-hq/adapters/github`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-github-event': 'pull_request', 'x-hub-signature-256': ghSig },
    body: ghRaw,
  });
  assert.equal(ghOk.status, 202);

  const ghBad = await fetch(`${baseUrl}/tenants/invtry-hq/adapters/github`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-github-event': 'pull_request',
      'x-hub-signature-256': `sha256=${'0'.repeat(64)}`,
    },
    body: ghRaw,
  });
  assert.equal(ghBad.status, 401);

  const evRaw = JSON.stringify({ agentId: 'exec-cto', action: 'WORKING', title: 'Signed event' }, null, 2);
  const evSig = `sha256=${crypto.createHmac('sha256', hmacSecret).update(evRaw).digest('hex')}`;

  const evOk = await fetch(`${baseUrl}/tenants/invtry-hq/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey, 'x-office-signature': evSig },
    body: evRaw,
  });
  assert.equal(evOk.status, 202);

  const evBad = await fetch(`${baseUrl}/tenants/invtry-hq/events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-office-api-key': apiKey,
      'x-office-signature': `sha256=${'f'.repeat(64)}`,
    },
    body: evRaw,
  });
  assert.equal(evBad.status, 401);
});

test('[UPM-OPS-06] a signature covers the exact bytes sent, also when they are not valid UTF-8', async () => {
  const evRaw = Buffer.concat([
    Buffer.from('{"agentId":"exec-cto","action":"WORKING","title":"Signed '),
    Buffer.from([0xff, 0xfe]),
    Buffer.from('"}'),
  ]);
  const send = (signedBytes: Buffer) =>
    fetch(`${baseUrl}/tenants/invtry-hq/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-office-api-key': apiKey,
        'x-office-signature': `sha256=${crypto.createHmac('sha256', hmacSecret).update(signedBytes).digest('hex')}`,
      },
      body: evRaw,
    });
  assert.equal((await send(evRaw)).status, 202);
  assert.equal((await send(Buffer.from(evRaw.toString('utf8')))).status, 401);
});
