// Password reset request/confirm routes: OTP lifecycle, guards, and session revocation
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-pwreset-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'pwreset.db');
process.env.NODE_ENV = 'test';
delete process.env.RESEND_API_KEY;

const [{ default: express }, dbMod, { registerAuthPasswordResetRoutes }, { ensureCbtGateTables }] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/routes/authPasswordResetRoutes.js'),
  import('../../server/cbtGateService.js'),
]);
const db = dbMod.default;

interface Json {
  [k: string]: unknown;
}

describe('auth password reset routes', () => {
  let baseUrl = '';
  let server: import('node:http').Server | null = null;
  let rateAllowed = true;
  const rateBuckets = new Map<string, unknown>();
  const deps = {
    checkRateLimit: () => (rateAllowed ? { allowed: true } : { allowed: false, retryAfterSec: 30 }),
    rateBuckets,
    isDevOtpPreviewAllowed: () => true,
    mailerOptions: { env: { NODE_ENV: 'test' }, outboxDir: path.join(tmpDir, 'outbox') },
    limits: { MAX_DISPATCH_PER_WINDOW: 5, MAX_AUTH_ATTEMPTS_PER_WINDOW: 10, MIN_PASSWORD_LEN: 8, MAX_PASSWORD_LEN: 128 },
  };

  const post = async (p: string, body: Json) => {
    const res = await fetch(`${baseUrl}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Json };
  };

  const addUser = async (username: string, email: string, role = 'member') => {
    await db
      .prepare('INSERT INTO users (username, email, password_hash, display_name, role) VALUES (?, ?, ?, ?, ?)')
      .run(username, email, dbMod.hashPassword('old-password-1'), username, role);
    const row = (await db.prepare('SELECT id FROM users WHERE username = ?').get(username)) as { id: number };
    return row.id;
  };

  before(async () => {
    await dbMod.initDb();
    await ensureCbtGateTables(db);
    const app = express();
    app.use(express.json());
    const router = express.Router();
    registerAuthPasswordResetRoutes(router, deps);
    app.use('/api', router);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server!.once('listening', r));
    baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api`;
  });

  after(() => {
    server?.close();
    dbMod.closeAndFlushDatabase();
  });

  it('rejects an invalid email with 400 INVALID_EMAIL', async () => {
    const res = await post('/auth/password-reset/request', { email: 'not-an-email' });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'INVALID_EMAIL');
  });

  it('answers ok for unknown emails without issuing a code (no account enumeration)', async () => {
    const res = await post('/auth/password-reset/request', { email: 'nobody@example.com' });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.devOtpCode, undefined);
  });

  it('resets the password with a valid code, revokes sessions, and blocks code reuse', async () => {
    const userId = await addUser('reset_user', 'reset@example.com');
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run('sess-reset-1', userId, new Date(Date.now() + 3_600_000).toISOString());
    rateBuckets.set('login:127.0.0.1:reset@example.com', { n: 3 });

    const req = await post('/auth/password-reset/request', { email: 'Reset@Example.com', lang: 'en' });
    assert.equal(req.status, 200);
    const code = String(req.json.devOtpCode);
    assert.match(code, /^\d{6}$/);

    const cooldown = await post('/auth/password-reset/request', { email: 'reset@example.com' });
    assert.equal(cooldown.status, 429);
    assert.equal(cooldown.json.code, 'RESEND_COOLDOWN');

    const shortPw = await post('/auth/password-reset/confirm', { email: 'reset@example.com', code, newPassword: 'short' });
    assert.equal(shortPw.status, 400);
    assert.equal(shortPw.json.code, 'INVALID_NEW_PASSWORD');

    const ok = await post('/auth/password-reset/confirm', { email: 'reset@example.com', code, newPassword: 'brand-new-pass-9' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.sessionsRevoked, true);
    const sessions = (await db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(userId)) as { n: number };
    assert.equal(Number(sessions.n), 0);
    const user = (await db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId)) as { password_hash: string };
    assert.equal(dbMod.verifyPassword('brand-new-pass-9', user.password_hash), true);
    assert.equal(rateBuckets.has('login:127.0.0.1:reset@example.com'), false);

    const reuse = await post('/auth/password-reset/confirm', { email: 'reset@example.com', code, newPassword: 'another-pass-99' });
    assert.notEqual(reuse.status, 200);
  });

  it('counts wrong codes down and requires code + email', async () => {
    await addUser('wrong_code_user', 'wrong@example.com');
    const req = await post('/auth/password-reset/request', { email: 'wrong@example.com' });
    const code = String(req.json.devOtpCode);
    const wrong = code === '000000' ? '111111' : '000000';

    const missing = await post('/auth/password-reset/confirm', { email: 'wrong@example.com', newPassword: 'valid-pass-123' });
    assert.equal(missing.json.code, 'RESET_CODE_REQUIRED');

    const bad = await post('/auth/password-reset/confirm', { email: 'wrong@example.com', code: wrong, newPassword: 'valid-pass-123' });
    assert.equal(bad.status, 400);
    assert.equal(typeof bad.json.remainingAttempts, 'number');
  });

  it('never issues reset codes for the locked site demo account', async () => {
    await addUser('site_demo_like', 'demo@example.com', 'site_demo');
    const req = await post('/auth/password-reset/request', { email: 'demo@example.com' });
    assert.equal(req.status, 200);
    assert.equal(req.json.devOtpCode, undefined);
  });

  it('returns 429 when the IP rate limit is exhausted', async () => {
    rateAllowed = false;
    try {
      const req = await post('/auth/password-reset/request', { email: 'rate@example.com' });
      assert.equal(req.status, 429);
      assert.equal(req.json.code, 'RATE_LIMITED');
      const confirm = await post('/auth/password-reset/confirm', { email: 'rate@example.com', code: '123456', newPassword: 'valid-pass-123' });
      assert.equal(confirm.status, 429);
    } finally {
      rateAllowed = true;
    }
  });
});
