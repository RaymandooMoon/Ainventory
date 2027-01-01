import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  MAX_TIMEOUT_MS,
  SNAPSHOT_REFRESH_BUFFER_MS,
  SNAPSHOT_REFRESH_MIN_INTERVAL_MS,
  computeSafeTimeoutDelayMs,
  planSnapshotRefreshTimer,
  resolveNextRefreshTargetMs,
  shouldThrottleSnapshotRefresh,
} from '../../src/utils/quotaRefreshSchedule.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const BOUNDARY_CASES = [
  {
    label: '2026-12-31 23:59 KST',
    iso: '2026-12-31T14:59:00.000Z',
    expectedTarget: '2026-12-31T15:00:00.000Z',
    expectedDelayMs: 60_000 + SNAPSHOT_REFRESH_BUFFER_MS,
  },
  {
    label: '2027-01-01 00:00 KST',
    iso: '2026-12-31T15:00:00.000Z',
    expectedTarget: '2026-12-31T23:59:00.000Z',
    expectedDelayMs: 32_340_000 + SNAPSHOT_REFRESH_BUFFER_MS,
  },
  {
    label: '2027-01-01 08:59 KST',
    iso: '2026-12-31T23:59:00.000Z',
    expectedTarget: '2027-01-01T00:00:00.000Z',
    expectedDelayMs: 60_000 + SNAPSHOT_REFRESH_BUFFER_MS,
  },
  {
    label: '2027-01-01 09:00 KST',
    iso: '2027-01-01T00:00:00.000Z',
    expectedTarget: '2027-01-31T00:00:00.000Z',
    expectedDelayMs: MAX_TIMEOUT_MS,
  },
] as const;

describe('Pro modal snapshot refresh scheduling across year boundary', () => {
  it('picks the earliest upcoming unused target and ignores past or already-attempted targets', () => {
    const sources = {
      expiresAt: '2027-01-31T00:00:00.000Z',
      vtonResetAtIso: '2026-12-31T15:00:00.000Z',
      vtonUsed: 1,
      visionResetAtIso: '2026-12-31T23:59:00.000Z',
      visionUsed: 2,
    };

    assert.equal(
      resolveNextRefreshTargetMs(sources, Date.parse('2026-12-31T14:59:00.000Z'), new Set()),
      Date.parse('2026-12-31T15:00:00.000Z')
    );
    assert.equal(
      resolveNextRefreshTargetMs(
        sources,
        Date.parse('2026-12-31T15:00:00.000Z'),
        new Set([Date.parse('2026-12-31T15:00:00.000Z')])
      ),
      Date.parse('2026-12-31T23:59:00.000Z')
    );
    assert.equal(
      resolveNextRefreshTargetMs(
        {
          expiresAt: '2026-12-31T15:00:00.000Z',
          vtonResetAtIso: '2026-12-31T14:59:00.000Z',
          vtonUsed: 1,
        },
        Date.parse('2026-12-31T15:00:00.000Z'),
        new Set()
      ),
      null
    );
    assert.equal(
      resolveNextRefreshTargetMs(
        {
          vtonResetAtIso: '2026-12-31T15:00:00.000Z',
          vtonUsed: 0,
          visionResetAtIso: '2026-12-31T23:59:00.000Z',
          visionUsed: 0,
        },
        Date.parse('2026-12-31T14:59:00.000Z'),
        new Set()
      ),
      null
    );
  });

  it('chunks delays past the 24.8-day setTimeout limit and honors the minimum fetch interval', () => {
    const thirtyDaysMs = 30 * 86_400_000;
    const targetMs = Date.parse('2027-01-31T00:00:00.000Z');
    const startMs = Date.parse('2027-01-01T00:00:00.000Z');

    assert.equal(computeSafeTimeoutDelayMs(thirtyDaysMs), MAX_TIMEOUT_MS);
    assert.equal(computeSafeTimeoutDelayMs(0), 1);

    const firstChunk = planSnapshotRefreshTimer({
      targetMs,
      nowMs: startMs,
      lastFetchAtMs: startMs,
    });
    assert.deepEqual(firstChunk, { action: 'wait', delayMs: MAX_TIMEOUT_MS });

    const secondChunk = planSnapshotRefreshTimer({
      targetMs,
      nowMs: startMs + MAX_TIMEOUT_MS,
      lastFetchAtMs: startMs,
    });
    assert.equal(secondChunk.action, 'wait');
    assert.equal(secondChunk.delayMs, targetMs + SNAPSHOT_REFRESH_BUFFER_MS - (startMs + MAX_TIMEOUT_MS));
    assert.ok(secondChunk.delayMs > 0 && secondChunk.delayMs < MAX_TIMEOUT_MS);

    const ready = planSnapshotRefreshTimer({
      targetMs,
      nowMs: targetMs + SNAPSHOT_REFRESH_BUFFER_MS,
      lastFetchAtMs: startMs,
    });
    assert.deepEqual(ready, { action: 'refresh', delayMs: 0 });

    const cooldownTarget = Date.parse('2026-12-31T15:00:00.000Z');
    const cooled = planSnapshotRefreshTimer({
      targetMs: cooldownTarget,
      nowMs: cooldownTarget + SNAPSHOT_REFRESH_BUFFER_MS,
      lastFetchAtMs: cooldownTarget - 2_000,
    });
    assert.deepEqual(cooled, {
      action: 'wait',
      delayMs: SNAPSHOT_REFRESH_MIN_INTERVAL_MS - 2_000 - SNAPSHOT_REFRESH_BUFFER_MS,
    });

    assert.equal(
      shouldThrottleSnapshotRefresh(startMs + SNAPSHOT_REFRESH_MIN_INTERVAL_MS - 1, startMs),
      true
    );
    assert.equal(
      shouldThrottleSnapshotRefresh(startMs + SNAPSHOT_REFRESH_MIN_INTERVAL_MS, startMs),
      false
    );
    assert.equal(shouldThrottleSnapshotRefresh(startMs, 0), false);
  });

  it('produces identical boundary targets and delays regardless of process TZ', () => {
    const moduleUrl = pathToFileURL(
      path.join(REPO_ROOT, 'src/utils/quotaRefreshSchedule.ts')
    ).href;
    const sources = {
      expiresAt: '2027-01-31T00:00:00.000Z',
      vtonResetAtIso: '2026-12-31T15:00:00.000Z',
      vtonUsed: 1,
      visionResetAtIso: '2026-12-31T23:59:00.000Z',
      visionUsed: 1,
    };
    const script = `
      const mod = await import(process.env.TARGET_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const sources = JSON.parse(process.env.TEST_SOURCES);
      const rows = isos.map((iso) => {
        const nowMs = Date.parse(iso);
        const attempted = new Set();
        if (nowMs >= Date.parse('2026-12-31T23:59:00.000Z')) {
          attempted.add(Date.parse('2026-12-31T23:59:00.000Z'));
        }
        // Treat Jan 1 09:00 KST target as refreshed once so the 30-day expiry is selected.
        const targetMs = nowMs === Date.parse('2027-01-01T00:00:00.000Z')
          ? mod.resolveNextRefreshTargetMs(
              { ...sources, vtonResetAtIso: null, visionResetAtIso: null },
              nowMs,
              attempted
            )
          : mod.resolveNextRefreshTargetMs(
              {
                ...sources,
                visionResetAtIso:
                  nowMs >= Date.parse('2026-12-31T23:59:00.000Z')
                    ? '2027-01-01T00:00:00.000Z'
                    : sources.visionResetAtIso,
              },
              nowMs,
              attempted
            );
        const plan = mod.planSnapshotRefreshTimer({ targetMs, nowMs, lastFetchAtMs: 0 });
        return { targetIso: new Date(targetMs).toISOString(), delayMs: plan.delayMs };
      });
      console.log(JSON.stringify(rows));
    `;

    for (const tz of ['UTC', 'America/New_York', 'Asia/Seoul']) {
      const raw = execFileSync(
        process.execPath,
        ['--experimental-strip-types', '--input-type=module', '-e', script],
        {
          env: {
            ...process.env,
            TZ: tz,
            TARGET_MODULE_URL: moduleUrl,
            TEST_ISOS: JSON.stringify(BOUNDARY_CASES.map((tc) => tc.iso)),
            TEST_SOURCES: JSON.stringify(sources),
          },
          encoding: 'utf8',
        }
      );
      const rows = JSON.parse(raw) as Array<{ targetIso: string; delayMs: number }>;
      assert.equal(rows.length, BOUNDARY_CASES.length);
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        const tc = BOUNDARY_CASES[i];
        assert.equal(rows[i].targetIso, tc.expectedTarget, `${tz} target at ${tc.label}`);
        assert.equal(rows[i].delayMs, tc.expectedDelayMs, `${tz} delay at ${tc.label}`);
      }
    }
  });

  it('wires ProSubscriptionModal to boundary refresh, return listeners, throttling, and cleanup', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ProSubscriptionModal.tsx'),
      'utf8'
    );
    assert.match(src, /from '\.\.\/utils\/quotaRefreshSchedule\.ts';/);
    assert.match(src, /resolveNextRefreshTargetMs\(/);
    assert.match(src, /planSnapshotRefreshTimer\(/);
    assert.match(src, /attemptedRefreshTargetsRef\.current\.add\(targetMs\);/);
    assert.match(src, /shouldThrottleSnapshotRefresh\(Date\.now\(\), lastSnapshotFetchAtRef\.current\)/);
    assert.match(src, /document\.addEventListener\('visibilitychange', handleReturn\);/);
    assert.match(src, /window\.addEventListener\('focus', handleReturn\);/);
    assert.match(src, /clearTimeout\(timerId\);/);
    assert.match(src, /document\.removeEventListener\('visibilitychange', handleReturn\);/);
    assert.match(src, /window\.removeEventListener\('focus', handleReturn\);/);
  });
});
