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
  createQuotaRefreshCoordinator,
  shouldThrottleSnapshotRefresh,
} from '../../src/utils/quotaRefreshSchedule.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const BOUNDARY_CASES = [
  {
    label: '2026-12-31 23:59 KST',
    iso: '2026-12-31T14:59:00.000Z',
    expectedDelayMs: 60_000 + SNAPSHOT_REFRESH_BUFFER_MS,
  },
  {
    label: '2027-01-01 00:00 KST',
    iso: '2026-12-31T15:00:00.000Z',
    expectedDelayMs: 32_340_000 + SNAPSHOT_REFRESH_BUFFER_MS,
  },
  {
    label: '2027-01-01 08:59 KST',
    iso: '2026-12-31T23:59:00.000Z',
    expectedDelayMs: 60_000 + SNAPSHOT_REFRESH_BUFFER_MS,
  },
  {
    label: '2027-01-01 09:00 KST',
    iso: '2027-01-01T00:00:00.000Z',
    expectedDelayMs: MAX_TIMEOUT_MS,
  },
] as const;

describe('Pro modal snapshot refresh scheduling across year boundary', () => {
  it('picks the earliest upcoming target and ignores unused reset timestamps', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    const delays: number[] = [];
    const coordinator = createQuotaRefreshCoordinator<number>({
      setTimeoutFn: (_fn, delayMs) => {
        delays.push(delayMs);
        return delays.length;
      },
      clearTimeoutFn: () => {},
      fetchSnapshot: async () => 'ok',
    });

    coordinator.setSources({
      expiresAt: '2027-01-31T00:00:00.000Z',
      vtonResetAtIso: '2026-12-31T15:00:00.000Z',
      vtonUsed: 1,
      visionResetAtIso: '2026-12-31T23:59:00.000Z',
      visionUsed: 2,
    });
    await coordinator.open({ fetchNow: false });
    assert.deepEqual(delays, [60_000 + SNAPSHOT_REFRESH_BUFFER_MS]);
    coordinator.close();

    // When used counts are 0, reset timestamps are ignored.
    const unusedDelays: number[] = [];
    const unusedCoordinator = createQuotaRefreshCoordinator<number>({
      setTimeoutFn: (_fn, delayMs) => {
        unusedDelays.push(delayMs);
        return unusedDelays.length;
      },
      clearTimeoutFn: () => {},
      fetchSnapshot: async () => 'ok',
    });
    unusedCoordinator.setSources({
      vtonResetAtIso: '2026-12-31T15:00:00.000Z',
      vtonUsed: 0,
      visionResetAtIso: '2026-12-31T23:59:00.000Z',
      visionUsed: 0,
    });
    await unusedCoordinator.open({ fetchNow: false });
    assert.deepEqual(unusedDelays, []);
    unusedCoordinator.close();
  });

  it('chunks delays past the 24.8-day setTimeout limit and honors the minimum fetch interval', async (t) => {
    const startMs = Date.parse('2027-01-01T00:00:00.000Z');
    const targetMs = Date.parse('2027-01-31T00:00:00.000Z');
    const thirtyDaysMs = 30 * 86_400_000;

    assert.equal(computeSafeTimeoutDelayMs(thirtyDaysMs), MAX_TIMEOUT_MS);
    assert.equal(computeSafeTimeoutDelayMs(0), 1);
    assert.equal(
      shouldThrottleSnapshotRefresh(startMs + SNAPSHOT_REFRESH_MIN_INTERVAL_MS - 1, startMs),
      true
    );
    assert.equal(
      shouldThrottleSnapshotRefresh(startMs + SNAPSHOT_REFRESH_MIN_INTERVAL_MS, startMs),
      false
    );
    assert.equal(shouldThrottleSnapshotRefresh(startMs, 0), false);

    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: startMs });
    const scheduledDelays: number[] = [];
    let fetchCount = 0;
    const origSetTimeout = globalThis.setTimeout;
    const coordinator = createQuotaRefreshCoordinator({
      setTimeoutFn: (fn, delayMs) => {
        scheduledDelays.push(delayMs);
        return origSetTimeout(fn, delayMs);
      },
      fetchSnapshot: async () => {
        fetchCount += 1;
        return 'ok';
      },
    });
    coordinator.setSources({ expiresAt: new Date(targetMs).toISOString() });
    await coordinator.open({ fetchNow: true });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(fetchCount, 1);
    assert.equal(scheduledDelays[0], MAX_TIMEOUT_MS);

    t.mock.timers.tick(MAX_TIMEOUT_MS);
    assert.equal(fetchCount, 1);
    assert.equal(
      scheduledDelays[1],
      targetMs + SNAPSHOT_REFRESH_BUFFER_MS - (startMs + MAX_TIMEOUT_MS)
    );
    assert.ok(scheduledDelays[1] > 0 && scheduledDelays[1] < MAX_TIMEOUT_MS);

    t.mock.timers.tick(scheduledDelays[1]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(fetchCount, 2);
    assert.equal(coordinator.hasPendingTimer(), false);
    coordinator.close();
  });

  it('produces identical boundary delays across time zones', () => {
    const moduleUrl = pathToFileURL(
      path.join(REPO_ROOT, 'src/utils/quotaRefreshSchedule.ts')
    ).href;
    const script = `
      const mod = await import(process.env.TARGET_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const sourcesList = [
        { expiresAt: '2027-01-31T00:00:00.000Z', vtonResetAtIso: '2026-12-31T15:00:00.000Z', vtonUsed: 1, visionResetAtIso: '2026-12-31T23:59:00.000Z', visionUsed: 1 },
        { expiresAt: '2027-01-31T00:00:00.000Z', vtonResetAtIso: '2026-12-31T15:00:00.000Z', vtonUsed: 1, visionResetAtIso: '2026-12-31T23:59:00.000Z', visionUsed: 1 },
        { expiresAt: '2027-01-31T00:00:00.000Z', visionResetAtIso: '2027-01-01T00:00:00.000Z', visionUsed: 1 },
        { expiresAt: '2027-01-31T00:00:00.000Z' },
      ];
      const rows = [];
      for (let idx = 0; idx < isos.length; idx += 1) {
        const nowMs = Date.parse(isos[idx]);
        let capturedDelay = null;
        const c = mod.createQuotaRefreshCoordinator({
          now: () => nowMs,
          setTimeoutFn: (_fn, d) => { capturedDelay = d; return 1; },
          clearTimeoutFn: () => {},
          fetchSnapshot: async () => 'ok',
        });
        c.setSources(sourcesList[idx]);
        await c.open({ fetchNow: true });
        c.close();
        rows.push(capturedDelay);
      }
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
          },
          encoding: 'utf8',
        }
      );
      const rows = JSON.parse(raw) as Array<number | null>;
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        assert.equal(rows[i], BOUNDARY_CASES[i].expectedDelayMs, `${tz} delay at ${BOUNDARY_CASES[i].label}`);
      }
    }
  });

  it('wires ProSubscriptionModal thinly to createQuotaRefreshCoordinator with cleanup', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ProSubscriptionModal.tsx'),
      'utf8'
    );
    assert.match(src, /createQuotaRefreshCoordinator\(/);
    assert.match(src, /coordinator\.open\(\)/);
    assert.match(src, /coordinator\.close\(\)/);
    assert.match(src, /coordinatorRef\.current\?\.setSources\(/);
    assert.match(src, /coordinatorRef\.current\?\.setBusy\(/);
    assert.match(src, /coordinator\.requestReturnRefresh\(\)/);
    assert.match(src, /coordinator\.requestRefresh\(\{ force: true \}\)/);
    assert.match(src, /document\.addEventListener\('visibilitychange', handleReturn\);/);
    assert.match(src, /window\.addEventListener\('focus', handleReturn\);/);
    assert.match(src, /document\.removeEventListener\('visibilitychange', handleReturn\);/);
    assert.match(src, /window\.removeEventListener\('focus', handleReturn\);/);
    assert.match(src, /return quotaRes && statusRes \? 'ok' : 'failed';/);
    assert.doesNotMatch(src, /attemptedRefreshTargetsRef/);
    assert.doesNotMatch(src, /retryCountsRef/);
    assert.doesNotMatch(src, /snapshotSeqRef/);
    assert.doesNotMatch(src, /snapshotInFlightRef/);
  });
});
