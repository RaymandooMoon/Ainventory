// UPM-ACCT-01 — Email-verification link tokens and codes on the users row are stored hashed
// (store decision S4, 2026-12-22); rows written before the change still verify.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-verify-hash-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'verify-hash.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod, secrets] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/verificationSecrets.js'),
]);

const db = dbMod.default;

type UserRow = { id: number; verification_token: string | null; verification_code: string | null; verified_at: string | null };

describe('API: email-verification secrets are stored hashed', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  const post = (url: string, body: unknown) =>
    fetch(`${baseUrl}/api${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const userRow = async (username: string) =>
    (await db.prepare('SELECT * FROM users WHERE username = ?').get(username)) as UserRow;

  async function register(username: string) {
    const res = await post('/auth/register', {
      username,
      email: `${username}@example.com`,
      password: 'StrongPassword123!',
      displayName: username,
    });
    assert.equal(res.status, 201);
    return (await res.json()) as { verificationToken: string; verificationCode: string };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter({ outboxDir: path.join(tmpDir, 'outbox') }));
    await new Promise<void>((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
        resolve();
      });
      server = listener;
    });
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof dbMod.closeAndFlushDatabase === 'function') dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stores hashes, never the raw link token or code, and the link still verifies', async () => {
    const reg = await register('hashlink');
    const row = await userRow('hashlink');
    assert.equal(row.verification_token, secrets.hashVerificationToken(reg.verificationToken));
    assert.equal(row.verification_code, secrets.hashVerificationCode('hashlink', reg.verificationCode));
    assert.notEqual(row.verification_token, reg.verificationToken);
    const otp = (await db.prepare('SELECT payload_json FROM email_otp_codes WHERE email = ?').get('hashlink@example.com')) as {
      payload_json: string;
    };
    assert.ok(!otp.payload_json.includes(reg.verificationToken), 'the link token is not kept in the OTP payload');

    const info = await fetch(`${baseUrl}/api/auth/verify-info?token=${reg.verificationToken}`);
    assert.equal(info.status, 200);
    assert.equal((await post('/auth/verify-email', { token: 'wrong-token' })).status, 404);
    assert.equal((await post('/auth/verify-email', { token: reg.verificationToken })).status, 200);
    assert.ok((await userRow('hashlink')).verified_at);
  });

  it('verifies the 6-digit code against the hashed users-row code when no OTP row is left', async () => {
    const reg = await register('hashcode');
    await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run('hashcode@example.com');
    const wrong = reg.verificationCode === '123456' ? '654321' : '123456';
    assert.equal((await post('/auth/verify-email', { identifier: 'hashcode', code: wrong })).status, 400);
    assert.equal((await post('/auth/verify-email', { identifier: 'hashcode', code: reg.verificationCode })).status, 200);
  });

  it('still accepts a link token and code issued before the deploy (raw values in the row)', async () => {
    await register('legacyrow');
    const nowIso = new Date().toISOString();
    await db
      .prepare('UPDATE users SET verification_token = ?, verification_code = ?, verify_last_sent_at = ?, verify_fail_count = 0 WHERE username = ?')
      .run('legacy-raw-token-1234567890', '246810', nowIso, 'legacyrow');
    await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run('legacyrow@example.com');
    assert.equal((await fetch(`${baseUrl}/api/auth/verify-info?token=legacy-raw-token-1234567890`)).status, 200);
    assert.equal((await post('/auth/verify-email', { identifier: 'legacyrow', code: '246810' })).status, 200);
  });

  it('verifies a link token issued before the deploy through verify-email', async () => {
    await register('legacylink');
    await db
      .prepare('UPDATE users SET verification_token = ?, verify_last_sent_at = ? WHERE username = ?')
      .run('legacy-raw-link-token-0987654321', new Date().toISOString(), 'legacylink');
    assert.equal((await post('/auth/verify-email', { token: 'legacy-raw-link-token-0987654321' })).status, 200);
    assert.ok((await userRow('legacylink')).verified_at);
  });

  it('after a resend, the old link stops working and the new one verifies', async () => {
    const first = await register('resendlink');
    await db
      .prepare('UPDATE users SET verify_last_sent_at = ? WHERE username = ?')
      .run(new Date(Date.now() - 5 * 60_000).toISOString(), 'resendlink');
    const resendRes = await post('/auth/resend-verification', { identifier: 'resendlink' });
    assert.equal(resendRes.status, 200);
    const resent = (await resendRes.json()) as { verification: { token: string } };
    assert.notEqual(resent.verification.token, first.verificationToken);
    assert.equal((await userRow('resendlink')).verification_token, secrets.hashVerificationToken(resent.verification.token));
    assert.equal((await post('/auth/verify-email', { token: first.verificationToken })).status, 404);
    assert.equal((await post('/auth/verify-email', { token: resent.verification.token })).status, 200);
  });

  it("rejects one account's code for another account, and empty input", async () => {
    const a = await register('crossa');
    await register('crossb');
    for (const email of ['crossa@example.com', 'crossb@example.com']) {
      await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run(email);
    }
    assert.equal((await post('/auth/verify-email', { identifier: 'crossb', code: a.verificationCode })).status, 400);
    assert.equal((await userRow('crossb')).verified_at, null);
    assert.equal((await post('/auth/verify-email', {})).status, 400);
    assert.equal((await post('/auth/verify-email', { token: '   ' })).status, 400);
    assert.equal((await post('/auth/verify-email', { identifier: 'crossa', code: '' })).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/auth/verify-info`)).status, 400);
    assert.equal((await userRow('crossa')).verified_at, null);
  });
});
