// [UPM-HQ-01] Maintenance alert bookkeeping: failed mail delivery retries instead of silencing alerts or recoveries
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { HQ_MAINTENANCE_CLAIM_MS, recordMaintenanceOutcome } from '../../server/hq/hqMaintenanceAlerts.js';

const HOUR_MS = 60 * 60 * 1000;

test('[UPM-HQ-01] failed alert, reminder and recovery deliveries keep retry state; missing key clears recovery', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-alerts-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'a.db') });
  const db = handle.db;
  const silent = { error: () => {} };
  const t0 = new Date('2026-12-20T00:00:00.000Z');
  const at = (hours: number) => new Date(t0.getTime() + hours * HOUR_MS);
  const readState = () => db.prepare('SELECT * FROM hq_maintenance_state WHERE task = ?').get('usage');

  try {
    const r1 = await recordMaintenanceOutcome(
      db,
      { usage: { ok: false, error: 'CONNECTOR_DECRYPT_FAILED' } },
      { env: { RESEND_API_KEY: 're_test' }, now: t0, deliver: async () => ({ sent: false }), logger: silent }
    );
    assert.deepEqual(r1, [{ task: 'usage', sent: 'alert', delivered: false }]);
    assert.equal((await readState()).failing_since, t0.toISOString());
    assert.equal((await readState()).last_alert_at, null);

    const r2 = await recordMaintenanceOutcome(
      db,
      { usage: { ok: false, error: 'CONNECTOR_DECRYPT_FAILED' } },
      { env: { RESEND_API_KEY: 're_test' }, now: at(0.25), deliver: async () => ({ sent: true }), logger: silent }
    );
    assert.deepEqual(r2, [{ task: 'usage', sent: 'reminder', delivered: true }]);
    assert.equal((await readState()).last_alert_at, at(0.25).toISOString());

    const r3 = await recordMaintenanceOutcome(
      db,
      { usage: { ok: false, error: 'CONNECTOR_DECRYPT_FAILED' } },
      { env: { RESEND_API_KEY: 're_test' }, now: at(6.25), deliver: async () => ({ sent: false }), logger: silent }
    );
    assert.deepEqual(r3, [{ task: 'usage', sent: 'reminder', delivered: false }]);
    assert.equal((await readState()).last_alert_at, at(0.25).toISOString());

    const r4 = await recordMaintenanceOutcome(
      db,
      { usage: { ok: true } },
      { env: { RESEND_API_KEY: 're_test' }, now: at(6.5), deliver: async () => ({ sent: false }), logger: silent }
    );
    assert.deepEqual(r4, [{ task: 'usage', sent: 'recovery', delivered: false }]);
    assert.equal((await readState()).failing_since, t0.toISOString());
    assert.equal((await readState()).last_ok_at, at(6.5).toISOString());
    assert.equal((await readState()).last_alert_at, at(0.25).toISOString());

    const r5 = await recordMaintenanceOutcome(
      db,
      { usage: { ok: true } },
      { env: { RESEND_API_KEY: 're_test' }, now: at(6.75), deliver: async () => ({ sent: true }), logger: silent }
    );
    assert.deepEqual(r5, [{ task: 'usage', sent: 'recovery', delivered: true }]);
    assert.equal((await readState()).failing_since, null);
    assert.equal((await readState()).last_alert_at, at(6.75).toISOString());

    await recordMaintenanceOutcome(
      db,
      { usage: { ok: false, error: 'TASK_FAILED' } },
      { env: {}, now: at(7), deliver: async () => ({ sent: false, skipped: true, skipReason: 'missing_resend_api_key' }), logger: silent }
    );
    assert.equal((await readState()).failing_since, at(7).toISOString());
    assert.equal((await readState()).last_alert_at, at(6.75).toISOString());
    const r6 = await recordMaintenanceOutcome(
      db,
      { usage: { ok: true } },
      { env: {}, now: at(7.25), deliver: async () => ({ sent: false, skipped: true, skipReason: 'missing_resend_api_key' }), logger: silent }
    );
    assert.deepEqual(r6, [{ task: 'usage', sent: 'recovery', delivered: false }]);
    assert.equal((await readState()).failing_since, null);
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[UPM-HQ-01] overlapping passes send one mail, and an older pass never flips a newer state', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-alerts-race-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'b.db') });
  const db = handle.db;
  const silent = { error: () => {} };
  const env = { RESEND_API_KEY: 're_test' };
  const t0 = new Date('2026-12-20T00:00:00.000Z');
  const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);
  const readState = () => db.prepare('SELECT * FROM hq_maintenance_state WHERE task = ?').get('usage');
  const failed = { usage: { ok: false, error: 'TASK_FAILED' } };
  let mails = 0;
  const deliver = async () => {
    mails += 1;
    return { sent: true };
  };

  try {
    // Two passes at once: the second meets the claim while the first is still sending.
    let finishSending: () => void = () => {};
    let sendingStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => { sendingStarted = resolve; });
    const slowDeliver = async () => {
      mails += 1;
      sendingStarted();
      await new Promise<void>((resolve) => { finishSending = resolve; });
      return { sent: true };
    };
    const first = recordMaintenanceOutcome(db, failed, { env, now: at(15), deliver: slowDeliver, logger: silent });
    await started;
    assert.deepEqual(await recordMaintenanceOutcome(db, failed, { env, now: at(15.5), deliver, logger: silent }), []);
    finishSending();
    assert.deepEqual(await first, [{ task: 'usage', sent: 'alert', delivered: true }]);
    assert.equal(mails, 1);
    assert.equal((await readState()).claim_token, null);

    // A success that started before the stored failure says nothing about now.
    assert.deepEqual(await recordMaintenanceOutcome(db, { usage: { ok: true } }, { env, now: at(0), deliver, logger: silent }), []);
    assert.equal(mails, 1);
    assert.equal((await readState()).failing_since, at(15).toISOString());
    assert.equal((await readState()).updated_at, at(15).toISOString());

    // A pass that died with the claim blocks the task only until the claim runs out.
    const claimedAt = Date.now();
    await db
      .prepare('UPDATE hq_maintenance_state SET claim_token = ?, claim_expires_at_ms = ? WHERE task = ?')
      .run('dead-pass', claimedAt + HQ_MAINTENANCE_CLAIM_MS, 'usage');
    const recovered = { usage: { ok: true } };
    assert.deepEqual(
      await recordMaintenanceOutcome(db, recovered, { env, now: at(30), clock: () => claimedAt, deliver, logger: silent }),
      []
    );
    assert.deepEqual(
      await recordMaintenanceOutcome(db, recovered, {
        env,
        now: at(30),
        clock: () => claimedAt + HQ_MAINTENANCE_CLAIM_MS,
        deliver,
        logger: silent,
      }),
      [{ task: 'usage', sent: 'recovery', delivered: true }]
    );
    assert.equal(mails, 2);
    assert.equal((await readState()).failing_since, null);
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[UPM-HQ-01] a state table from before the claim columns is upgraded in place', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-alerts-old-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'c.db') });
  const db = handle.db;
  try {
    await db.exec(
      'CREATE TABLE hq_maintenance_state (task TEXT PRIMARY KEY, failing_since TEXT, last_error TEXT, last_alert_at TEXT, last_ok_at TEXT, updated_at TEXT NOT NULL)'
    );
    await db
      .prepare('INSERT INTO hq_maintenance_state (task, failing_since, updated_at) VALUES (?, ?, ?)')
      .run('usage', '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z');
    const sent = await recordMaintenanceOutcome(
      db,
      { usage: { ok: true } },
      { env: {}, now: new Date('2026-12-20T00:15:00.000Z'), deliver: async () => ({ sent: true }), logger: { error: () => {} } }
    );
    assert.deepEqual(sent, [{ task: 'usage', sent: 'recovery', delivered: true }]);
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function overlappingPasses(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-alerts-pending-'));
  const handle = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 'pending.db') });
  t.after(() => {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const db = handle.db;
  const at = (seconds: number) => new Date(Date.parse('2026-12-20T00:00:00.000Z') + seconds * 1000);
  const readState = () => db.prepare('SELECT * FROM hq_maintenance_state WHERE task = ?').get('usage');
  const mails: Array<{ subject: string, text: string }> = [];
  const run = (seconds: number, error: string | null, duringSend?: () => Promise<void>) =>
    recordMaintenanceOutcome(db, { usage: error ? { ok: false, error } : { ok: true } }, {
      env: { RESEND_API_KEY: 're_test' },
      now: at(seconds),
      logger: { error: () => {} },
      deliver: async (mail) => {
        mails.push(mail);
        if (duringSend) await duringSend();
        return { sent: true };
      },
    });
  return { at, readState, mails, run };
}

test('[UPM-HQ-01] failure during recovery sends one fresh alert despite the reminder interval', async (t) => {
  const { at, readState, mails, run } = await overlappingPasses(t);
  await run(0, 'FIRST');
  await run(10, null, async () => { await run(20, 'SECOND'); });
  const state = await readState();
  assert.equal(state.failing_since, at(20).toISOString());
  assert.equal(state.last_error, 'SECOND');
  assert.equal(state.last_ok_at, at(10).toISOString());
  assert.equal(state.updated_at, at(20).toISOString());
  assert.deepEqual(await run(30, 'SECOND'), [{ task: 'usage', sent: 'alert', delivered: true }]);
  await run(40, 'SECOND');
  assert.equal(mails.length, 3);
  assert.equal(mails[2].subject, mails[0].subject);
  assert.match(mails[2].text, /SECOND/);
  assert.ok(mails[2].text.includes(at(20).toISOString()));
  assert.notEqual(mails[1].subject, mails[0].subject);
});

test('[UPM-HQ-01] recovery during a failure alert clears the failure and sends one recovery', async (t) => {
  const { at, readState, mails, run } = await overlappingPasses(t);
  await run(10, 'FIRST', async () => { await run(20, null); });
  const state = await readState();
  assert.equal(state.failing_since, null);
  assert.equal(state.last_error, null);
  assert.equal(state.last_ok_at, at(20).toISOString());
  assert.equal(state.updated_at, at(20).toISOString());
  assert.deepEqual(await run(30, null), [{ task: 'usage', sent: 'recovery', delivered: true }]);
  await run(40, null);
  assert.equal(mails.length, 2);
  assert.notEqual(mails[1].subject, mails[0].subject);
  assert.ok(mails[1].text.includes(at(10).toISOString()));
});

test('[UPM-HQ-01] an older observation arriving during delivery cannot override the holder', async (t) => {
  const { at, readState, mails, run } = await overlappingPasses(t);
  await run(20, 'LATEST', async () => { await run(10, null); });
  const state = await readState();
  assert.equal(state.failing_since, at(20).toISOString());
  assert.equal(state.updated_at, at(20).toISOString());
  assert.equal(state.pending_at_ms, null);
  assert.equal(mails.length, 1);
});

test('[UPM-HQ-01] two blocked passes keep only the latest start even when it reports first', async (t) => {
  const { at, readState, mails, run } = await overlappingPasses(t);
  let pending: Awaited<ReturnType<typeof readState>>;
  await run(10, 'FIRST', async () => {
    await run(30, 'LATEST');
    await run(20, null);
    pending = await readState();
  });
  assert.equal(pending.pending_at_ms, at(30).getTime());
  assert.equal(pending.pending_error, 'LATEST');
  const state = await readState();
  assert.equal(state.last_error, 'LATEST');
  assert.equal(state.failing_since, at(10).toISOString());
  assert.equal(state.pending_at_ms, null);
  assert.equal(state.pending_error, null);
  assert.equal(state.pending_ok, null);
  assert.equal(state.claim_token, null);
  await run(25, null);
  assert.equal((await readState()).last_error, 'LATEST');
  assert.equal(mails.length, 1);
});

test('[UPM-HQ-01] a duplicate failure still rules out an intervening stale recovery', async (t) => {
  const { at, readState, mails, run } = await overlappingPasses(t);
  await run(10, 'FIRST', async () => { await run(30, 'FIRST'); });
  assert.deepEqual(await run(20, null), []);
  const state = await readState();
  assert.equal(state.failing_since, at(10).toISOString());
  assert.equal(state.last_error, 'FIRST');
  assert.equal(state.pending_at_ms, null);
  assert.equal(mails.length, 1);
});
