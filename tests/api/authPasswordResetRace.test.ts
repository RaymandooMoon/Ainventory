// UPM-AUTH-01 — API regression tests for atomic password reset confirmation & session revocation (H-09)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-pw-reset-race-'));
const isolatedDbPath = path.join(tmpDir, 'pw-reset-race.db');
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

describe('API: Password Reset Atomic Consumption & Session Revocation (H-09)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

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
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects a login when the password changes after the initial lookup', async (t) => {
    const db = dbMod.default;
    const username = 'stale_login';
    const password = 'InitialPassword123!';
    await db.prepare(
      'INSERT INTO users (username, password_hash, display_name, verified_at, verification_hash) VALUES (?, ?, ?, ?, ?)'
    ).run(username, dbMod.hashPassword(password), username, new Date().toISOString(), 'verified');

    const prepare = db.prepare.bind(db);
    t.mock.method(db, 'prepare', (sql: string) => {
      const statement = prepare(sql);
      if (sql.includes('FROM users WHERE username = ? OR lower(email)')) {
        const get = statement.get.bind(statement);
        statement.get = async (...args: string[]) => {
          const snapshot = await get(...args);
          await prepare('UPDATE users SET password_hash = ? WHERE username = ?')
            .run(dbMod.hashPassword('ChangedPassword123!'), username);
          return snapshot;
        };
      }
      return statement;
    });

    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.' });
  });

  it('allows only one concurrent password-reset/confirm to succeed and revokes all active sessions', async () => {
    const email = 'reset_race_member@example.com';

    // 1. Register user
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const otpBody = (await otpRes.json()) as { devOtpCode?: string };
    const otpCode = String(otpBody.devOtpCode || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: otpCode,
        password: 'InitialPassword123!',
        displayName: 'ResetRaceUser',
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const { token: session1 } = (await regRes.json()) as { token: string };

    // Create a second active session to verify full session revocation
    const login2Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: email, password: 'InitialPassword123!' }),
    });
    assert.equal(login2Res.status, 200);
    const { token: session2 } = (await login2Res.json()) as { token: string };

    // 2. Request password reset code
    const reqRes = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    assert.equal(reqRes.status, 200);
    const reqBody = (await reqRes.json()) as { devOtpCode?: string };
    const resetCode = String(reqBody.devOtpCode || '');
    assert.match(resetCode, /^\d{6}$/);

    // 3. Fire two concurrent confirm calls with the same reset code
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          code: resetCode,
          newPassword: 'WinnerPasswordA1!',
        }),
      }),
      fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          code: resetCode,
          newPassword: 'WinnerPasswordB2!',
        }),
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 400]);

    // 4. Both pre-existing sessions must be revoked
    const [me1, me2] = await Promise.all([
      fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${session1}` } }),
      fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${session2}` } }),
    ]);
    assert.equal(me1.status, 401);
    assert.equal(me2.status, 401);

    // 5. Reset token row must be deleted
    const leftover = await dbMod.default
      .prepare('SELECT email FROM password_reset_tokens WHERE email = ?')
      .get(email);
    assert.equal(leftover, undefined);
  });
});
