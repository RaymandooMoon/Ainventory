// UPM-ACCT-04 — Store-review decisions (2026-12-21): hashed session tokens, shared onboarding
// demo cannot be deleted (reset instead), paid authenticity orders kept 5 years without the
// person, and Apple token revocation on deletion.
import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-store-decisions-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'store-decisions.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.GCS_SCRATCH_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.APPLE_TEAM_ID;

const [{ default: express }, { createApiRouter }, dbMod, sessionStore, retention, authenticity] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/sessionTokenStore.js'),
  import('../../server/authenticity/paymentOrderRetention.js'),
  import('../../server/authenticity/authenticityService.js'),
]);

const db = dbMod.default;

describe('API: store-review decisions (sessions, shared demo, payment retention)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  async function registerMember(email: string) {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const code = String(((await otpRes.json()) as { devOtpCode?: string }).devOtpCode || '');
    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, password: 'Password123!', displayName: 'Member', gender: 'female' }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as { token: string; user: { id: number } };
    return { id: body.user.id, token: body.token };
  }

  const me = (token: string) => fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  const deleteAccount = async (token: string, sharedDemo = false) =>
    fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(sharedDemo ? { confirmPermanentDelete: true } : await deletionBody(baseUrl, token)),
    });

  before(async () => {
    await dbMod.initDb();
    await authenticity.ensureAuthenticityTables(db);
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

  it('stores only a hash of new session tokens, still accepts legacy raw rows, and logs out either', async () => {
    const member = await registerMember('session_hash@example.com');
    const rawRow = await db.prepare('SELECT token FROM sessions WHERE token = ?').get(member.token);
    assert.equal(rawRow, undefined, 'raw token must not be stored');
    const hashedRow = (await db
      .prepare('SELECT user_id FROM sessions WHERE token = ?')
      .get(sessionStore.hashSessionToken(member.token))) as { user_id: number } | undefined;
    assert.equal(Number(hashedRow?.user_id), member.id);
    assert.equal((await me(member.token)).status, 200);

    const legacyToken = crypto.randomBytes(32).toString('hex');
    const future = new Date(Date.now() + 3_600_000).toISOString();
    await db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(legacyToken, member.id, future);
    assert.equal((await me(legacyToken)).status, 200, 'pre-existing raw sessions keep working until they expire');

    for (const token of [member.token, legacyToken]) {
      const out = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(out.status, 200);
    }
    const left = (await db.prepare('SELECT COUNT(*) AS cnt FROM sessions WHERE user_id = ?').get(member.id)) as { cnt: number };
    assert.equal(Number(left.cnt), 0);
  });

  it('keeps paid authenticity orders without the person, deletes unpaid ones, and sweeps after 5 years', async () => {
    const member = await registerMember('payment_keep@example.com');
    const insert = db.prepare(
      `INSERT INTO authenticity_payment_orders (order_id, user_id, garment_id, partner_id, amount_krw, status, payment_key, expires_at, paid_at, created_at)
       VALUES (?, ?, 7, 'legitgrails', 9900, ?, ?, ?, ?, ?)`
    );
    const nowIso = new Date().toISOString();
    await insert.run('ord_paid', member.id, 'paid', 'pk_paid', nowIso, nowIso, nowIso);
    await insert.run('ord_unpaid', member.id, 'pending', null, nowIso, null, nowIso);
    await db
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json)
         VALUES ('evt_paid', 'toss_portone', 'payment.confirmed', ?, 'ord_paid', 9900, 'processed', '{"customerEmail":"x"}')`
      )
      .run(member.id);

    const delRes = await deleteAccount(member.token);
    assert.equal(delRes.status, 200, await delRes.text());

    const paid = (await db.prepare('SELECT * FROM authenticity_payment_orders WHERE order_id = ?').get('ord_paid')) as Record<string, unknown>;
    assert.ok(paid, 'paid order is kept');
    assert.equal(Number(paid.user_id), retention.ERASED_ACCOUNT_USER_ID);
    assert.equal(Number(paid.garment_id), 0);
    assert.ok(paid.account_erased_at);
    assert.equal(paid.payment_key, 'pk_paid', 'provider reference kept for the legal record');
    assert.equal(await db.prepare('SELECT 1 FROM authenticity_payment_orders WHERE order_id = ?').get('ord_unpaid'), undefined);
    const evt = (await db.prepare('SELECT user_id, payload_json FROM payment_events WHERE event_id = ?').get('evt_paid')) as Record<string, unknown>;
    assert.equal(evt.user_id, null);
    assert.equal(evt.payload_json, null);

    assert.equal(await retention.sweepExpiredRetainedPaymentOrders(db), 0, 'still inside 5 years');
    const sixYearsLater = Date.now() + 6 * 366 * 86_400_000;
    assert.equal(await retention.sweepExpiredRetainedPaymentOrders(db, sixYearsLater), 1);
    assert.equal(await db.prepare('SELECT 1 FROM payment_events WHERE event_id = ?').get('evt_paid'), undefined);
  });

  it('resets the shared onboarding demo instead of deleting it, signing out only the caller', async () => {
    // The demo button now hands out temporary per-visitor accounts; the shared account stays
    // for sessions still open on it, so open two such sessions directly.
    const demoMod = await import('../../server/onboardingDemoAccount.js');
    const shared = (await demoMod.ensureFreshOnboardingDemoAccount()) as { id: number };
    const login = async () => {
      const token = crypto.randomBytes(24).toString('hex');
      await db
        .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
        .run(sessionStore.hashSessionToken(token), shared.id, new Date(Date.now() + 3_600_000).toISOString());
      return { token, user: { id: Number(shared.id) } };
    };
    const first = await login();
    const second = await login();
    const demoId = first.user.id;

    const res = await deleteAccount(first.token, true);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { purged?: boolean; demoReset?: boolean };
    assert.equal(body.purged, true);
    assert.equal(body.demoReset, true);

    const row = (await db.prepare('SELECT id, onboarding_step FROM users WHERE id = ?').get(demoId)) as
      | { id: number; onboarding_step: string }
      | undefined;
    assert.ok(row, 'shared demo user row is not deleted');
    assert.equal(row?.onboarding_step, 'photo_capture');
    assert.equal((await me(first.token)).status, 401, 'the caller is signed out');
    assert.equal((await me(second.token)).status, 200, 'other demo visitors stay signed in');
  });
});
