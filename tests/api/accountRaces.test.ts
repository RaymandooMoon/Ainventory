import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-account-races-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'races.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod, { resolveOrCreateGoogleUser }] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/googleOAuthService.js'),
]);
const db = dbMod.default as any;

describe('API: requests that overlap a password change or an account deletion', () => {
  let baseUrl = '';
  let server: any = null;
  let seq = 0;

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter({ outboxDir: path.join(tmpDir, 'outbox') }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    dbMod.closeAndFlushDatabase?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function makeMember(password = 'First-Passw0rd!') {
    seq += 1;
    const username = `race_${seq}`;
    const verifiedAt = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, closet_name,
           verified_at, verification_hash, height_cm, weight_kg, gender, age_group, profile_completed)
         VALUES (?, ?, ?, 'Race', 'member', ?, '내 옷장', ?, 'v', 170, 60, 'female', '20s', 1)`
      )
      .run(username, `${username}@example.com`, dbMod.hashPassword(password), `closet_${username}`, verifiedAt);
    const row = await db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    const token = crypto.randomBytes(32).toString('hex');
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(token, row.id, new Date(Date.now() + 3_600_000).toISOString());
    return { row, token, password };
  }

  async function call(
    method: string,
    url: string,
    token: string | null,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(extraHeaders || {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, setCookie: res.headers.get('set-cookie'), json: (await res.json()) as any };
  }

  const expectedSessionRef = (rawToken: string) =>
    crypto
      .createHash('sha256')
      .update(`ainventory-session-ref-v1:${rawToken}`, 'utf8')
      .digest('hex')
      .slice(0, 16);

  /** Runs `then` once, right after the n-th read whose SQL matches. */
  function afterRead(match: (sql: string) => boolean, then: () => Promise<void>, nth = 1) {
    const original = db.prepare;
    let seen = 0;
    db.prepare = function patched(sql: string) {
      const statement = original.call(db, sql);
      if (!match(sql)) return statement;
      return new Proxy(statement, {
        get(target, key) {
          if (key !== 'get') return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
          return async (...args: unknown[]) => {
            const row = await target.get(...args);
            seen += 1;
            if (seen === nth) {
              db.prepare = original;
              await then();
            }
            return row;
          };
        },
      });
    };
    return () => {
      db.prepare = original;
    };
  }

  const sessionsOf = async (id: number) =>
    Number((await db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(id)).n);

  it('gives no session when the password changed after the login check', async () => {
    const { row, password } = await makeMember();
    const restore = afterRead(
      (sql) => sql === 'SELECT * FROM users WHERE id = ?',
      async () => {
        await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(dbMod.hashPassword('Second-Passw0rd!'), row.id);
        await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
      }
    );
    const res = await call('POST', '/auth/login', null, { username: row.username, password });
    restore();
    assert.equal(res.status, 401);
    assert.equal(await sessionsOf(row.id), 0);
    const again = await call('POST', '/auth/login', null, { username: row.username, password: 'Second-Passw0rd!' });
    assert.equal(again.status, 200);
  });

  it('refuses the second of two password changes made with the same old password', async () => {
    const { row, token, password } = await makeMember();
    const restore = afterRead(
      (sql) => sql === 'SELECT id, username, password_hash, role FROM users WHERE id = ?',
      async () => {
        await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(dbMod.hashPassword('Other-Passw0rd!'), row.id);
      }
    );
    const res = await call('POST', '/auth/password', token, {
      currentPassword: password,
      newPassword: 'Third-Passw0rd!',
    });
    restore();
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'INVALID_CURRENT_PASSWORD');
    assert.equal((await call('POST', '/auth/login', null, { username: row.username, password: 'Other-Passw0rd!' })).status, 200);
  });

  it('does not write profile settings for an account that is gone', async () => {
    const { row } = await makeMember();
    await db.prepare('DELETE FROM users WHERE id = ?').run(row.id);
    assert.equal(await dbMod.saveServerProfileConfig({ userId: row.id, handedness: 'left' }), null);
    const left = await db.prepare('SELECT COUNT(*) AS n FROM profile_configs WHERE user_id = ?').get(row.id);
    assert.equal(Number(left.n), 0);
  });

  it('does not make a new account for a late Google answer of a deleted one', async () => {
    const deps = { hashPassword: dbMod.hashPassword, computeVerificationHash: () => 'v', assignUserRole: async () => {} };
    const claims = { sub: 'late-google-sub', email: 'late-google@example.com', email_verified: true, name: 'Late' };
    const gone = await resolveOrCreateGoogleUser(db, claims, { ...deps, mustExist: true } as never);
    assert.equal(gone.ok, false);
    assert.equal(gone.code, 'ACCOUNT_GONE');
    assert.equal(await db.prepare('SELECT id FROM users WHERE email = ?').get(claims.email), undefined);
    const fresh = await resolveOrCreateGoogleUser(db, claims, deps as never);
    assert.equal(fresh.ok, true);
  });

  it('keeps a finished guide finished when an older step save arrives late', async () => {
    const { row, token } = await makeMember();
    assert.equal((await call('POST', '/auth/onboarding/complete', token, {})).status, 200);
    await call('PATCH', '/auth/onboarding', token, { currentStep: 'photo_capture', status: 'in_progress' });
    const after = await db.prepare('SELECT onboarding_status, onboarding_step FROM users WHERE id = ?').get(row.id);
    assert.equal(after.onboarding_status, 'completed');
    assert.equal(after.onboarding_step, 'first_tryon');
  });

  it('removes sign-up and reset codes together with the account', async () => {
    const { row, token } = await makeMember();
    await db
      .prepare("INSERT INTO email_otp_codes (email, code_hash, expires_at, created_at) VALUES (?, 'x', ?, datetime('now'))")
      .run(row.email, new Date(Date.now() + 60_000).toISOString());
    const res = await call('DELETE', '/auth/account', token, {
      confirmPermanentDelete: true,
      expectedMemberId: Number(row.id),
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const codes = await db.prepare('SELECT COUNT(*) AS n FROM email_otp_codes WHERE email = ?').get(row.email);
    assert.equal(Number(codes.n), 0);
  });

  it('returns sessionRef and lets logout with sessionRef end only the matching session', async () => {
    const { row, token, password } = await makeMember();
    const login = await call('POST', '/auth/login', null, { username: row.username, password });
    assert.equal(login.status, 200);
    const loginToken = String(login.json.token);
    const loginRef = expectedSessionRef(loginToken);
    assert.equal(login.json.sessionRef, loginRef);

    const me = await call('GET', '/auth/me', loginToken);
    assert.equal(me.status, 200);
    assert.equal(me.json.sessionRef, loginRef);
    assert.ok(Number(me.json.sessionAgeSec) >= 0 && Number(me.json.sessionAgeSec) < 60);

    const oldRef = expectedSessionRef(token);
    assert.notEqual(oldRef, loginRef);

    // Wrong sessionRef via cookie leaves the newer session and cookie intact.
    const wrong = await call(
      'POST',
      '/auth/logout',
      null,
      { sessionRef: oldRef },
      { cookie: `ainventory_token=${encodeURIComponent(loginToken)}` }
    );
    assert.equal(wrong.status, 200);
    assert.deepEqual(wrong.json, { ok: true, skipped: true });
    assert.equal(wrong.setCookie, null);
    assert.equal((await call('GET', '/auth/me', loginToken)).status, 200);

    // String sessionRef with no token skips clearing the cookie.
    const missingToken = await call('POST', '/auth/logout', null, { sessionRef: oldRef });
    assert.equal(missingToken.status, 200);
    assert.deepEqual(missingToken.json, { ok: true, skipped: true });
    assert.equal(missingToken.setCookie, null);

    // Right sessionRef deletes the matching session and clears the cookie.
    const right = await call(
      'POST',
      '/auth/logout',
      null,
      { sessionRef: loginRef },
      { cookie: `ainventory_token=${encodeURIComponent(loginToken)}` }
    );
    assert.equal(right.status, 200);
    assert.deepEqual(right.json, { ok: true });
    assert.match(String(right.setCookie || ''), /Max-Age=0/);
    assert.equal((await call('GET', '/auth/me', loginToken)).status, 401);

    // Without sessionRef, logout deletes the session and clears the cookie as before.
    const legacy = await call('POST', '/auth/logout', token, {});
    assert.equal(legacy.status, 200);
    assert.deepEqual(legacy.json, { ok: true });
    assert.match(String(legacy.setCookie || ''), /Max-Age=0/);
    assert.equal((await call('GET', '/auth/me', token)).status, 401);
  });

  it('keeps untouched fields across two profile saves with different fields', async () => {
    const { row, token } = await makeMember();
    const first = await call('POST', '/auth/profile', token, {
      expectedMemberId: Number(row.id),
      height_cm: 181,
      age_group: '30s',
    });
    assert.equal(first.status, 200, JSON.stringify(first.json));

    const second = await call('POST', '/auth/profile', token, {
      expectedMemberId: Number(row.id),
      personal_color: 'winter_cool',
      handedness: 'left',
    });
    assert.equal(second.status, 200, JSON.stringify(second.json));

    const stored = await db
      .prepare('SELECT height_cm, weight_kg, gender, age_group, personal_color, skin_tone_hex, handedness FROM users WHERE id = ?')
      .get(row.id);
    assert.equal(stored.height_cm, 181);
    assert.equal(stored.weight_kg, 60);
    assert.equal(stored.gender, 'female');
    assert.equal(stored.age_group, '30s');
    assert.equal(stored.personal_color, 'winter_cool');
    assert.equal(stored.skin_tone_hex, null);
    assert.equal(stored.handedness, 'left');
  });
});
