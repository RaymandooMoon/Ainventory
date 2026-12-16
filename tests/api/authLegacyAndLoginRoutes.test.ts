// Legacy register / verify / login / site-demo routes: happy paths, guards, and OTP failure branches
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-login-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'login.db');
process.env.NODE_ENV = 'test';
delete process.env.RESEND_API_KEY;
delete process.env.CBT_INVITE_GATE_ENABLED;

const [{ default: express }, dbMod, { registerAuthLegacyAndLoginRoutes }, { ensureCbtGateTables }] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/routes/authLegacyAndLoginRoutes.js'),
  import('../../server/cbtGateService.js'),
]);
const db = dbMod.default;

type Json = Record<string, any>;

describe('auth legacy register / verify / login routes', () => {
  let baseUrl = '';
  let server: import('node:http').Server | null = null;
  let allow = true;
  const blocked = new Set<string>();
  const rateBuckets = new Map<string, unknown>();
  const issued: string[] = [];
  const deps = {
    checkRateLimit: () => (allow ? { allowed: true, remaining: 4 } : { allowed: false, retryAfterSec: 30 }),
    checkDistributedRateLimit: async () => (allow ? { allowed: true, remaining: 4 } : { allowed: false, retryAfterSec: 30 }),
    peekRateLimitBlocked: (key: string) => ({ blocked: blocked.has(key), retryAfterSec: 60 }),
    rateBuckets,
    timingSafeStringEquals: (a: string, b: string) => a === b,
    sanitizeSafeSlug: (raw: string, fallback: string) => String(raw || '').toLowerCase().replace(/[^a-z0-9_]/g, '') || fallback,
    isDevOtpPreviewAllowed: () => true,
    extractInviteCode: () => '',
    mailerOptions: { env: { NODE_ENV: 'test' }, outboxDir: path.join(tmpDir, 'outbox') },
    issueUserSession: async (_req: unknown, _res: unknown, user: { username: string }) => {
      const token = `sess_${user.username}_${issued.length}`;
      issued.push(token);
      return token;
    },
    formatUserPayload: async (u: { username: string; email: string }) => ({ username: u.username, email: u.email }),
    limits: {
      MAX_DISPATCH_PER_WINDOW: 5,
      MAX_VERIFY_FAILS_PER_WINDOW: 3,
      MAX_AUTH_ATTEMPTS_PER_WINDOW: 10,
      MIN_PASSWORD_LEN: 8,
      MAX_PASSWORD_LEN: 128,
      OTP_TTL_MS: 10 * 60 * 1000,
      RESEND_COOLDOWN_MS: 60 * 1000,
    },
  };

  const call = async (method: string, p: string, body?: Json) => {
    const res = await fetch(`${baseUrl}${p}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as Json };
  };
  const post = (p: string, body: Json) => call('POST', p, body);

  const register = (username: string, email: string) =>
    post('/auth/register', { username, email, password: 'register-pass-1', displayName: username });

  before(async () => {
    await dbMod.initDb();
    await ensureCbtGateTables(db);
    const app = express();
    app.use(express.json());
    const router = express.Router();
    registerAuthLegacyAndLoginRoutes(router, deps);
    app.use('/api', router);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server!.once('listening', r));
    baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api`;
  });

  after(() => {
    server?.close();
    dbMod.closeAndFlushDatabase();
  });

  it('validates register input', async () => {
    assert.equal((await post('/auth/register', { username: 'a', email: 'x@y.com', password: 'register-pass-1' })).status, 400);
    assert.equal((await post('/auth/register', { username: 'okname', email: 'bad', password: 'register-pass-1' })).status, 400);
    assert.equal((await post('/auth/register', { username: 'okname', email: 'ok@y.com', password: 'short' })).status, 400);
  });

  it('registers, blocks login until verified, verifies by code, then logs in', async () => {
    const reg = await register('alice', 'alice@example.com');
    assert.equal(reg.status, 201);
    const code = String(reg.json.devOtpCode);

    assert.equal((await register('alice', 'other@example.com')).status, 409);
    assert.equal((await register('alice2', 'alice@example.com')).status, 409);

    const unverified = await post('/auth/login', { username: 'alice', password: 'register-pass-1' });
    assert.equal(unverified.status, 403);
    assert.equal(unverified.json.code, 'EMAIL_NOT_VERIFIED');

    const verified = await post('/auth/verify-email', { identifier: 'alice@example.com', code, issueSession: true });
    assert.equal(verified.status, 200);
    assert.match(String(verified.json.sessionToken), /^sess_alice/);
    assert.ok(verified.json.verificationHash);

    const wrongPw = await post('/auth/login', { username: 'alice', password: 'nope-nope-1' });
    assert.equal(wrongPw.status, 401);
    const unknown = await post('/auth/login', { username: 'ghost', password: 'nope-nope-1' });
    assert.equal(unknown.status, 401);

    const ok = await post('/auth/login', { username: 'ALICE@example.com', password: 'register-pass-1' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.user.username, 'alice');

    const resendVerified = await post('/auth/resend-verification', { identifier: 'alice' });
    assert.equal(resendVerified.status, 400);
  });

  it('verifies by token and exposes verify-info before and after', async () => {
    const reg = await register('bob', 'bob@example.com');
    const token = String(reg.json.verificationToken);

    assert.equal((await call('GET', '/auth/verify-info')).status, 400);
    assert.equal((await call('GET', '/auth/verify-info?token=nope')).status, 404);
    const info = await call('GET', `/auth/verify-info?token=${token}`);
    assert.equal(info.json.alreadyVerified, false);

    const done = await post('/auth/verify-email', { token });
    assert.equal(done.status, 200);
    assert.equal(done.json.sessionToken, null);

    assert.equal((await post('/auth/verify-email', { token: 'bad-token' })).status, 404);
    assert.equal((await post('/auth/verify-email', {})).status, 400);
  });

  it('rejects an expired verification token', async () => {
    const reg = await register('carol', 'carol@example.com');
    const token = String(reg.json.verificationToken);
    await db
      .prepare('UPDATE users SET verify_last_sent_at = ? WHERE username = ?')
      .run(new Date(Date.now() - 60 * 60 * 1000).toISOString(), 'carol');
    const info = await call('GET', `/auth/verify-info?token=${token}`);
    assert.equal(info.json.code, 'OTP_EXPIRED');
    const res = await post('/auth/verify-email', { token });
    assert.equal(res.json.code, 'OTP_EXPIRED');
  });

  it('enforces resend cooldown, then resends with a masked email for username lookups', async () => {
    await register('dave', 'dave@example.com');
    const cooling = await post('/auth/resend-verification', { identifier: 'dave' });
    assert.equal(cooling.status, 429);
    assert.equal(cooling.json.code, 'RESEND_COOLDOWN');

    await db
      .prepare('UPDATE users SET verify_last_sent_at = ? WHERE username = ?')
      .run(new Date(Date.now() - 5 * 60 * 1000).toISOString(), 'dave');
    const resent = await post('/auth/resend-verification', { identifier: 'dave' });
    assert.equal(resent.status, 200);
    assert.equal(resent.json.user.email, 'da***@example.com');
    assert.match(String(resent.json.devOtpCode), /^\d{6}$/);

    assert.equal((await post('/auth/resend-verification', {})).status, 400);
    assert.equal((await post('/auth/resend-verification', { identifier: 'nobody' })).status, 404);
  });

  it('counts wrong codes on the legacy path and locks after the limit', async () => {
    await register('erin', 'erin@example.com');
    // Drop the DB OTP row to exercise the legacy users.verification_code path
    await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run('erin@example.com');

    const first = await post('/auth/verify-email', { identifier: 'erin', code: '000000' });
    assert.equal(first.status, 400);
    assert.equal(first.json.code, 'OTP_MISMATCH');
    assert.equal(first.json.remainingAttempts, 2);
    await post('/auth/verify-email', { identifier: 'erin', code: '000000' });
    await post('/auth/verify-email', { identifier: 'erin', code: '000000' });
    const locked = await post('/auth/verify-email', { identifier: 'erin', code: '000000' });
    assert.equal(locked.status, 429);
    assert.equal(locked.json.code, 'OTP_ATTEMPTS_EXCEEDED');

    assert.equal((await post('/auth/verify-email', { identifier: 'nobody', code: '123456' })).status, 404);
  });

  it('honours an in-memory OTP block and the DB OTP mismatch path', async () => {
    const reg = await register('frank', 'frank@example.com');
    const code = String(reg.json.devOtpCode);
    const wrong = code === '111111' ? '222222' : '111111';
    const mismatch = await post('/auth/verify-email', { identifier: 'frank', code: wrong });
    assert.equal(mismatch.status, 400);

    const user = (await db.prepare('SELECT id FROM users WHERE username = ?').get('frank')) as { id: number };
    blocked.add(`otpfail:${user.id}`);
    const res = await post('/auth/verify-email', { identifier: 'frank', code });
    assert.equal(res.status, 429);
    blocked.clear();
  });

  it('returns 429 on every route when rate limited', async () => {
    allow = false;
    try {
      assert.equal((await register('gina', 'gina@example.com')).status, 429);
      assert.equal((await post('/auth/resend-verification', { identifier: 'gina' })).status, 429);
      assert.equal((await post('/auth/verify-email', { token: 'x' })).status, 429);
      assert.equal((await post('/auth/login', { username: 'gina', password: 'x' })).status, 429);
      assert.equal((await post('/auth/site-demo', {})).status, 429);
    } finally {
      allow = true;
    }
  });

  it('issues a short-lived site demo session', async () => {
    const res = await post('/auth/site-demo', { embed: true });
    assert.equal(res.status, 200);
    assert.ok(res.json.token);
  });
});
