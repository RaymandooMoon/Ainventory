import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SNAPSHOT_REFRESH_MAX_RETRIES,
  SNAPSHOT_REFRESH_RETRY_INTERVAL_MS,
  type QuotaRefreshSources,
  type SnapshotLoadStatus,
  planSnapshotRefreshTimer,
  resolveBoundaryRefreshFollowUp,
  resolveNextRefreshTargetMs,
  resolveSnapshotRefreshRetryDelayMs,
} from '../../src/utils/quotaRefreshSchedule.ts';

function flushMicrotasks() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

function createModalRefreshHarness(params: {
  fetchSnapshot: (memberKey: string, reqSeq: number) => Promise<'ok' | 'failed'>;
  sources: QuotaRefreshSources;
}) {
  let open = true;
  let memberKey = 'member-1';
  let busyAction: string | null = null;
  let seq = 0;
  let inFlight = false;
  let lastFetchAtMs = 0;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let appliedState: Array<{ memberKey: string; reqSeq: number }> = [];
  const attempted = new Set<number>();
  const retries = new Map<number, number>();
  let fetchCount = 0;

  const clearTimer = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  const invalidate = () => {
    seq += 1;
    inFlight = false;
  };

  const loadSnapshot = async ({ force = true }: { force?: boolean } = {}): Promise<SnapshotLoadStatus> => {
    if (!open) return 'cancelled';
    if (!force && busyAction) return 'skipped_busy';
    if (!force && inFlight) return 'skipped_in_flight';
    const reqSeq = ++seq;
    const reqMemberKey = memberKey;
    inFlight = true;
    lastFetchAtMs = Date.now();
    fetchCount += 1;
    try {
      const outcome = await params.fetchSnapshot(reqMemberKey, reqSeq);
      if (!open || reqSeq !== seq || reqMemberKey !== memberKey) {
        return 'cancelled';
      }
      if (outcome === 'ok') {
        appliedState.push({ memberKey: reqMemberKey, reqSeq });
      }
      return outcome;
    } finally {
      if (reqSeq === seq) {
        inFlight = false;
      }
    }
  };

  const scheduleForTarget = () => {
    clearTimer();
    if (!open || busyAction) return;
    const targetMs = resolveNextRefreshTargetMs(params.sources, Date.now(), attempted);
    if (targetMs === null) return;
    const tick = () => {
      timerId = null;
      if (!open || busyAction) return;
      const plan = planSnapshotRefreshTimer({ targetMs, nowMs: Date.now(), lastFetchAtMs });
      if (plan.action === 'wait') {
        timerId = setTimeout(tick, plan.delayMs);
        return;
      }
      void loadSnapshot({ force: false }).then((status) => {
        if (!open || busyAction) return;
        const retriesUsed = retries.get(targetMs) ?? 0;
        const followUp = resolveBoundaryRefreshFollowUp({ status, retriesUsed });
        if (followUp.markAttempted) {
          attempted.add(targetMs);
          retries.delete(targetMs);
          scheduleForTarget();
          return;
        }
        if (followUp.retryDelayMs !== null) {
          retries.set(targetMs, followUp.nextRetriesUsed);
          timerId = setTimeout(tick, followUp.retryDelayMs);
        }
      });
    };
    const initial = planSnapshotRefreshTimer({ targetMs, nowMs: Date.now(), lastFetchAtMs });
    timerId = setTimeout(tick, initial.action === 'wait' ? initial.delayMs : 1);
  };

  return {
    scheduleForTarget,
    loadSnapshot,
    setBusy(next: string | null) {
      busyAction = next;
      if (next) clearTimer();
      else scheduleForTarget();
    },
    setInFlight(value: boolean) {
      inFlight = value;
    },
    close() {
      open = false;
      clearTimer();
      invalidate();
    },
    reopen() {
      open = true;
      attempted.clear();
      retries.clear();
      return loadSnapshot({ force: true });
    },
    switchMember(nextMember: string) {
      memberKey = nextMember;
      invalidate();
      attempted.clear();
      retries.clear();
      appliedState = [];
      return loadSnapshot({ force: true });
    },
    getFetchCount: () => fetchCount,
    getAppliedState: () => appliedState,
    hasAttempted: (iso: string) => attempted.has(Date.parse(iso)),
    hasPendingTimer: () => timerId !== null,
  };
}

describe('Pro modal boundary chaining, bounded retry, and stale response guards', () => {
  it('chains the 00:01 Pro expiry timer after an unchanged 00:00 quota reset', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'), // 2026-12-31 23:59 KST
    });

    const harness = createModalRefreshHarness({
      sources: {
        vtonResetAtIso: '2026-12-31T15:00:00.000Z', // 2027-01-01 00:00 KST
        vtonUsed: 1,
        expiresAt: '2026-12-31T15:01:00.000Z', // 2027-01-01 00:01 KST
      },
      fetchSnapshot: async () => 'ok',
    });

    harness.scheduleForTarget();
    t.mock.timers.tick(60_050); // 00:00:00.050 KST
    await flushMicrotasks();
    assert.equal(harness.getFetchCount(), 1);
    assert.equal(harness.hasAttempted('2026-12-31T15:00:00.000Z'), true);
    assert.equal(harness.hasAttempted('2026-12-31T15:01:00.000Z'), false);
    assert.equal(harness.hasPendingTimer(), true);

    t.mock.timers.tick(60_000); // 00:01:00.050 KST
    await flushMicrotasks();
    assert.equal(harness.getFetchCount(), 2);
    assert.equal(harness.hasAttempted('2026-12-31T15:01:00.000Z'), true);
    assert.equal(harness.hasPendingTimer(), false);
    harness.close();
  });

  it('retries failed or in-flight-skipped boundary checks at most 2 times with >=30s spacing', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    assert.equal(resolveSnapshotRefreshRetryDelayMs(0), SNAPSHOT_REFRESH_RETRY_INTERVAL_MS);
    assert.equal(resolveSnapshotRefreshRetryDelayMs(1), SNAPSHOT_REFRESH_RETRY_INTERVAL_MS);
    assert.equal(resolveSnapshotRefreshRetryDelayMs(SNAPSHOT_REFRESH_MAX_RETRIES), null);
    assert.equal(resolveSnapshotRefreshRetryDelayMs(0, 2, 1_000), SNAPSHOT_REFRESH_RETRY_INTERVAL_MS);

    const harness = createModalRefreshHarness({
      sources: {
        vtonResetAtIso: '2026-12-31T15:00:00.000Z',
        vtonUsed: 1,
      },
      fetchSnapshot: async () => 'failed',
    });

    harness.scheduleForTarget();
    t.mock.timers.tick(60_050); // initial attempt fails
    await flushMicrotasks();
    assert.equal(harness.getFetchCount(), 1);
    assert.equal(harness.hasAttempted('2026-12-31T15:00:00.000Z'), false);

    t.mock.timers.tick(29_999);
    await flushMicrotasks();
    assert.equal(harness.getFetchCount(), 1);
    t.mock.timers.tick(1); // retry #1 at +30s
    await flushMicrotasks();
    assert.equal(harness.getFetchCount(), 2);
    assert.equal(harness.hasAttempted('2026-12-31T15:00:00.000Z'), false);

    t.mock.timers.tick(30_000); // retry #2 at +60s
    await flushMicrotasks();
    assert.equal(harness.getFetchCount(), 3);
    assert.equal(harness.hasAttempted('2026-12-31T15:00:00.000Z'), true);
    assert.equal(harness.hasPendingTimer(), false);

    t.mock.timers.tick(120_000); // no infinite retries
    await flushMicrotasks();
    assert.equal(harness.getFetchCount(), 3);
    harness.close();

    // Skipped while another fetch is in flight: does not mark attempted immediately.
    t.mock.timers.setTime(Date.parse('2026-12-31T23:58:00.000Z')); // 08:58 KST
    const skipHarness = createModalRefreshHarness({
      sources: {
        visionResetAtIso: undefined,
        expiresAt: '2026-12-31T23:59:00.000Z', // 08:59 KST
      },
      fetchSnapshot: async () => 'ok',
    });
    skipHarness.setInFlight(true);
    skipHarness.scheduleForTarget();
    t.mock.timers.tick(60_050); // skipped at 08:59:00.050 KST
    await flushMicrotasks();
    assert.equal(skipHarness.getFetchCount(), 0);
    assert.equal(skipHarness.hasAttempted('2026-12-31T23:59:00.000Z'), false);

    skipHarness.setInFlight(false);
    t.mock.timers.tick(30_000); // retry #1 succeeds at 08:59:30.050 KST
    await flushMicrotasks();
    assert.equal(skipHarness.getFetchCount(), 1);
    assert.equal(skipHarness.hasAttempted('2026-12-31T23:59:00.000Z'), true);
    skipHarness.close();
  });

  it('discards late responses after close or member switch, defers while busy, and reloads cleanly on reopen', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2027-01-01T00:00:00.000Z'), // 09:00 KST
    });

    const resolvers: Array<(v: 'ok' | 'failed') => void> = [];
    const harness = createModalRefreshHarness({
      sources: {
        expiresAt: '2027-01-01T00:01:00.000Z', // 09:01 KST
      },
      fetchSnapshot: () =>
        new Promise<'ok' | 'failed'>((resolve) => {
          resolvers.push(resolve);
        }),
    });

    // Late response after close is discarded; reopen loads cleanly.
    const staleClosePromise = harness.loadSnapshot({ force: true });
    harness.close();
    resolvers[0]('ok');
    assert.equal(await staleClosePromise, 'cancelled');
    assert.deepEqual(harness.getAppliedState(), []);

    const reopenPromise = harness.reopen();
    resolvers[1]('ok');
    assert.equal(await reopenPromise, 'ok');
    assert.equal(harness.getAppliedState().length, 1);

    // Late response after member switch is discarded.
    const member1Promise = harness.loadSnapshot({ force: true });
    const member2Promise = harness.switchMember('member-2');
    resolvers[3]('ok');
    assert.equal(await member2Promise, 'ok');
    resolvers[2]('ok');
    assert.equal(await member1Promise, 'cancelled');
    assert.deepEqual(
      harness.getAppliedState().map((s) => s.memberKey),
      ['member-2']
    );

    // Automatic refresh is deferred while checkout/cancel is busy.
    harness.setBusy('checkout');
    assert.equal(harness.hasPendingTimer(), false);
    assert.equal(await harness.loadSnapshot({ force: false }), 'skipped_busy');
    harness.close();
  });
});
