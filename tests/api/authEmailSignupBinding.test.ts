// UPM-AUTH-01 — API regression tests for email OTP signup binding (C-01), atomic consume (H-09) & tx recheck (H-10)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-email-signup-binding-'));
const isolatedDbPath = path.join(tmpDir, 'signup-binding.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

describe('API: Email OTP Signup Binding (C-01), Atomic Consume (H-09) & Race Protection (H-10)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  async function requestOtp(email: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { devOtpCode?: string; devPreviewCode?: string };
    const code = String(body.devOtpCode || body.devPreviewCode || '');
    assert.match(code, /^\d{6}$/);
    return code;
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter({ outboxDir: isolatedOutboxDir }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    delete process.env.CBT_INVITE_GATE_ENABLED;
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects register-email without code or with wrong code even after verify-email-code succeeds (C-01)', async () => {
    const email = 'c01_binding@example.com';
    const code = await requestOtp(email);

    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code }),
    });
    assert.equal(verifyRes.status, 200);

    // 1) Missing code must be rejected with 400 (no email-only bypass)
    const missingCodeRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: 'ValidPassword123!',
        displayName: 'NoCodeAttacker',
        gender: 'male',
      }),
    });
    assert.equal(missingCodeRes.status, 400);
    const missingBody = (await missingCodeRes.json()) as { code?: string };
    assert.equal(missingBody.code, 'OTP_REQUIRED');

    // 2) Wrong code must be rejected with 400 even though email was pre-verified
    const wrongCode = code === '000000' ? '111111' : '000000';
    const wrongCodeRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: wrongCode,
        password: 'ValidPassword123!',
        displayName: 'WrongCodeAttacker',
        gender: 'male',
      }),
    });
    assert.equal(wrongCodeRes.status, 400);
    const wrongBody = (await wrongCodeRes.json()) as { code?: string };
    assert.equal(wrongBody.code, 'OTP_MISMATCH');

    // 3) Matching code completes signup (201) and atomically consumes OTP
    const okRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'ValidPassword123!',
        displayName: 'LegitUser',
        gender: 'female',
      }),
    });
    assert.equal(okRes.status, 201);
    const start = await dbMod.default.prepare(`
      SELECT a.used FROM vision_start_allowances a JOIN users u ON u.id = a.user_id
      WHERE u.email = ?
    `).get(email);
    assert.equal(start?.used, 0);

    // 4) Replay of consumed OTP must be rejected
    const replayRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'ValidPassword123!',
        displayName: 'ReplayUser',
        gender: 'female',
      }),
    });
    assert.equal(replayRes.status, 400);
  });

  it('allows at most one signup under concurrent register-email submissions with the same OTP (H-09/H-10)', async () => {
    const email = 'h09_concurrent_signup@example.com';
    const code = await requestOtp(email);

    const payload = JSON.stringify({
      email,
      code,
      password: 'ConcurrentPass123!',
      displayName: 'RaceTester',
      gender: 'male',
    });

    const responses = await Promise.all([
      fetch(`${baseUrl}/api/auth/register-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      }),
      fetch(`${baseUrl}/api/auth/register-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      }),
      fetch(`${baseUrl}/api/auth/register-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      }),
    ]);

    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    assert.equal(
      statuses.filter((s) => s === 201).length,
      1,
      `Expected exactly one 201 signup, got statuses=${JSON.stringify(statuses)}`
    );
    const userCountRow = await dbMod.default
      .prepare('SELECT COUNT(*) AS cnt FROM users WHERE lower(email) = ?')
      .get(email);
    assert.equal(Number(userCountRow?.cnt || 0), 1);
  });

  it('preserves OTP when CBT invite gate rejects signup so user can retry with valid invite', async () => {
    process.env.CBT_INVITE_GATE_ENABLED = 'true';
    const email = 'cbt_retry_otp@example.com';
    const code = await requestOtp(email);

    const deniedRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'RetryPassword123!',
        displayName: 'InviteRetry',
        gender: 'male',
        inviteCode: 'INVALID-INVITE-CODE',
      }),
    });
    assert.equal(deniedRes.status, 403);

    // OTP row must still exist because signup did not succeed
    const remainingOtp = await dbMod.default
      .prepare('SELECT email FROM email_otp_codes WHERE email = ?')
      .get(email);
    assert.ok(remainingOtp, 'OTP must remain intact after CBT invite rejection');

    // Disabling gate lets the same valid OTP finish registration
    delete process.env.CBT_INVITE_GATE_ENABLED;
    const retryRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'RetryPassword123!',
        displayName: 'InviteRetry',
        gender: 'male',
      }),
    });
    assert.equal(retryRes.status, 201);
  });

  it('blocks register-email with 429 once preotpfail threshold is exceeded (C-01)', async () => {
    const email = 'c01_bruteforce@example.com';
    const code = await requestOtp(email);
    const wrongCode = code === '123456' ? '654321' : '123456';

    for (let i = 0; i < 5; i += 1) {
      await fetch(`${baseUrl}/api/auth/verify-email-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: wrongCode }),
      });
    }

    const blockedRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'ValidPassword123!',
        displayName: 'BlockedAfterFails',
        gender: 'male',
      }),
    });
    assert.equal(blockedRes.status, 429);
    const blockedBody = (await blockedRes.json()) as { code?: string };
    assert.equal(blockedBody.code, 'OTP_ATTEMPTS_EXCEEDED');
  });
});
