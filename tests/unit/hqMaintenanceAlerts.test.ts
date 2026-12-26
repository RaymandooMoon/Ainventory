// [UPM-HQ-01] Maintenance alert bookkeeping: failed mail delivery retries instead of silencing alerts or recoveries
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { recordMaintenanceOutcome } from '../../server/hq/hqMaintenanceAlerts.js';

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
