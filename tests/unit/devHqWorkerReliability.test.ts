// [UPM-OPS-06] Token fingerprint-only logging & atomic crash journal (inspired by muse-gadget-sdk)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearCrashReport,
  formatTokenFingerprint,
  readPendingCrashReport,
  writeCrashReportAtomic,
} from '../../scripts/dev-hq-exec-worker-lib.mjs';
import {
  createOfficeWorkerCoordinator,
  sanitizeWorkerHeartbeatPayload,
} from '../../server/officeWorkerCoordinator.js';

describe('dev-hq worker reliability (muse-gadget-sdk patterns)', () => {
  it('formats token fingerprint without exposing any secret characters', () => {
    const empty = formatTokenFingerprint('');
    assert.equal(empty.present, false);
    assert.equal(empty.label, 'missing');

    const secret = 'wk_live_SuperSecretTokenValue987654321';
    const fp = formatTokenFingerprint(secret);
    assert.equal(fp.present, true);
    assert.equal(fp.length, secret.length);
    assert.match(fp.sha256Prefix || '', /^[0-9a-f]{12}$/);
    assert.equal(fp.label.includes('wk_live'), false);
    assert.equal(fp.label.includes('SuperSecret'), false);
    assert.equal(fp.label, `present len=${secret.length} sha256=${fp.sha256Prefix}`);
  });

  it('writes, reads, redacts, and clears crash reports atomically with 0600 permissions', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-crash-test-'));
    try {
      const reportPath = path.join(tmpDir, 'crash.json');
      const secret = 'sk-proj-CrashLeakSecret1234567890';
      writeCrashReportAtomic(reportPath, {
        reason: 'uncaught_exception',
        message: `boom token=${secret} key=${secret}`,
        activeJobId: 'job-42',
        now: new Date('2026-12-20T12:00:00Z'),
      });
      const mode = fs.statSync(reportPath).mode & 0o777;
      assert.equal(mode, 0o600);

      const loaded = readPendingCrashReport(reportPath);
      assert.ok(loaded);
      assert.equal(loaded.reason, 'uncaught_exception');
      assert.equal(loaded.activeJobId, 'job-42');
      assert.equal(loaded.message.includes(secret), false);
      assert.equal(loaded.message.includes('[REDACTED]'), true);

      assert.equal(clearCrashReport(reportPath), true);
      assert.equal(readPendingCrashReport(reportPath), null);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('ignores corrupt or oversized crash reports fail-safely', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-crash-bad-'));
    try {
      const reportPath = path.join(tmpDir, 'crash.json');
      fs.writeFileSync(reportPath, '{bad json', 'utf8');
      assert.equal(readPendingCrashReport(reportPath), null);
      fs.writeFileSync(reportPath, 'x'.repeat(5000), 'utf8');
      assert.equal(readPendingCrashReport(reportPath), null);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('sanitizes and exposes lastCrash in worker coordinator heartbeat status', async () => {
    const sanitized = sanitizeWorkerHeartbeatPayload({
      workerId: 'w-1',
      hostLabel: 'devbox',
      lastCrash: {
        reason: 'unhandled_rejection',
        message: 'failed cleanly',
        activeJobId: 'job-99',
        at: '2026-12-20T12:00:00Z',
      },
    });
    assert.deepEqual(sanitized.lastCrash, {
      reason: 'unhandled_rejection',
      message: 'failed cleanly',
      activeJobId: 'job-99',
      at: '2026-12-20T12:00:00Z',
    });

    const coord = createOfficeWorkerCoordinator();
    const status = await coord.recordHeartbeat('invtry-hq', sanitized);
    assert.deepEqual(status.lastCrash, sanitized.lastCrash);
  });
});
