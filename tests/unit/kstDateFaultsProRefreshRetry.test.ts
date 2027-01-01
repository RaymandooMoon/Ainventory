import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SNAPSHOT_REFRESH_BUFFER_MS,
  SNAPSHOT_REFRESH_MIN_INTERVAL_MS,
  SNAPSHOT_REFRESH_RETRY_INTERVAL_MS,
  type QuotaRefreshCoordinator,
  type SnapshotLoadStatus,
  createQuotaRefreshCoordinator,
} from '../../src/utils/quotaRefreshSchedule.ts';

function flushMicrotasks() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

describe('Pro modal quota refresh coordinator', () => {
  it('fetches once each at 00:00 and 00:01 even when server values stay unchanged', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'), // 2026-12-31 23:59 KST
    });

    const fetchTimes: number[] = [];
    const coordinator = createQuotaRefreshCoordinator({
      fetchSnapshot: async () => {
        fetchTimes.push(Date.now());
        return 'ok';
      },
    });
    coordinator.setSources({
      vtonResetAtIso: '2026-12-31T15:00:00.000Z', // 2027-01-01 00:00 KST
      vtonUsed: 1,
      expiresAt: '2026-12-31T15:01:00.000Z', // 2027-01-01 00:01 KST
    });

    await coordinator.open({ fetchNow: true });
    await flushMicrotasks();
    assert.equal(fetchTimes.length, 1);

    t.mock.timers.tick(60_000 + SNAPSHOT_REFRESH_BUFFER_MS);
    await flushMicrotasks();
    assert.equal(fetchTimes.length, 2);
    assert.equal(fetchTimes[1], Date.parse('2026-12-31T15:00:00.050Z'));
    assert.equal(coordinator.hasPendingTimer(), true);

    t.mock.timers.tick(60_000);
    await flushMicrotasks();
    assert.equal(fetchTimes.length, 3);
    assert.equal(fetchTimes[2], Date.parse('2026-12-31T15:01:00.050Z'));
    assert.equal(coordinator.hasPendingTimer(), false);

    // Unchanged past boundaries never re-trigger once fully succeeded.
    t.mock.timers.tick(300_000);
    await flushMicrotasks();
    assert.equal(fetchTimes.length, 3);
    coordinator.close();
  });

  it('keeps the 00:01 timer when an event refresh cancels the 00:00 fetch (scenario A)', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    const resolvers: Array<(s: SnapshotLoadStatus) => void> = [];
    let calls = 0;
    const coordinator = createQuotaRefreshCoordinator({
      fetchSnapshot: () => {
        calls += 1;
        return new Promise<SnapshotLoadStatus>((resolve) => {
          resolvers.push(resolve);
        });
      },
    });
    coordinator.setSources({
      vtonResetAtIso: '2026-12-31T15:00:00.000Z',
      vtonUsed: 1,
      expiresAt: '2026-12-31T15:01:00.000Z',
    });

    const initialPromise = coordinator.open({ fetchNow: true });
    resolvers[0]('ok');
    assert.equal(await initialPromise, 'ok');

    // 00:00 boundary fetch starts and is still in flight.
    t.mock.timers.tick(60_000 + SNAPSHOT_REFRESH_BUFFER_MS);
    assert.equal(calls, 2);

    // Quota-updated event starts a new fetch, cancelling the in-flight boundary fetch.
    t.mock.timers.tick(50);
    const eventPromise = coordinator.requestRefresh({ force: true });
    assert.equal(calls, 3);

    resolvers[1]('ok'); // late cancelled reply from fetch #2
    assert.equal(await flushMicrotasks().then(() => coordinator.isInFlight()), true);

    resolvers[2]('ok'); // event fetch completes with unchanged server values
    assert.equal(await eventPromise, 'ok');
    assert.equal(coordinator.getLastFullSuccessStartedAtMs(), Date.parse('2026-12-31T15:00:00.100Z'));
    assert.equal(coordinator.hasPendingTimer(), true);

    // 00:01 boundary timer still fires cleanly once.
    t.mock.timers.tick(59_950);
    assert.equal(calls, 4);
    resolvers[3]('ok');
    await flushMicrotasks();
    assert.equal(coordinator.hasPendingTimer(), false);
    coordinator.close();
  });

  it('keeps the 30s retry on partial failure even when the succeeded side updates sources (scenario B)', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    let calls = 0;
    let coordinator!: QuotaRefreshCoordinator;
    coordinator = createQuotaRefreshCoordinator({
      fetchSnapshot: async () => {
        calls += 1;
        if (calls === 1) return 'ok';
        // Partial failure: quota side succeeds and clears vtonUsed/vtonResetAtIso, billing fails.
        if (calls === 2) {
          coordinator.setSources({ vtonUsed: 0, vtonResetAtIso: null });
          return 'failed';
        }
        return 'failed';
      },
    });
    coordinator.setSources({
      vtonResetAtIso: '2026-12-31T15:00:00.000Z',
      vtonUsed: 1,
    });

    await coordinator.open({ fetchNow: true });
    await flushMicrotasks();
    assert.equal(calls, 1);

    t.mock.timers.tick(60_000 + SNAPSHOT_REFRESH_BUFFER_MS);
    await flushMicrotasks();
    assert.equal(calls, 2);
    assert.equal(coordinator.getPendingDueBoundaryMs(), Date.parse('2026-12-31T15:00:00.000Z'));
    assert.equal(coordinator.getRetriesUsed(), 1);

    // External source re-sync must not drop the scheduled retry.
    coordinator.setSources({ vtonUsed: 0, vtonResetAtIso: null });
    t.mock.timers.tick(SNAPSHOT_REFRESH_RETRY_INTERVAL_MS - 1);
    await flushMicrotasks();
    assert.equal(calls, 2);

    t.mock.timers.tick(1); // retry #1 at +30s
    await flushMicrotasks();
    assert.equal(calls, 3);
    assert.equal(coordinator.getRetriesUsed(), 2);

    t.mock.timers.tick(SNAPSHOT_REFRESH_RETRY_INTERVAL_MS); // retry #2 at +60s
    await flushMicrotasks();
    assert.equal(calls, 4);
    assert.equal(coordinator.hasPendingTimer(), false);

    // Hard cap: 1 initial boundary attempt + 2 retries = 3 calls (4 including open fetch).
    t.mock.timers.tick(3_600_000);
    await flushMicrotasks();
    assert.equal(calls, 4);
    coordinator.close();
  });

  it('catches up when two boundaries pass while busy and checkout/cancel fails (scenario C)', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    let calls = 0;
    const coordinator = createQuotaRefreshCoordinator({
      fetchSnapshot: async () => {
        calls += 1;
        return 'ok';
      },
    });
    coordinator.setSources({
      vtonResetAtIso: '2026-12-31T15:00:00.000Z',
      vtonUsed: 1,
      expiresAt: '2026-12-31T15:01:00.000Z',
    });

    await coordinator.open({ fetchNow: true });
    await flushMicrotasks();
    assert.equal(calls, 1);

    // Checkout/cancel starts at 23:59:30 and fails at 00:01:30 after both boundaries pass.
    t.mock.timers.tick(30_000);
    coordinator.setBusy(true);
    assert.equal(coordinator.hasPendingTimer(), false);
    assert.equal(await coordinator.requestRefresh({ force: false }), 'skipped_busy');

    t.mock.timers.tick(120_000); // 00:01:30 KST
    await flushMicrotasks();
    assert.equal(calls, 1);

    coordinator.setBusy(false);
    await flushMicrotasks();
    assert.equal(calls, 2);
    assert.equal(coordinator.getLastFullSuccessStartedAtMs(), Date.parse('2026-12-31T15:01:30.000Z'));
    assert.equal(coordinator.hasPendingTimer(), false);
    coordinator.close();
  });

  it('resets retry counter when another boundary passes during retry backoff', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    let calls = 0;
    const coordinator = createQuotaRefreshCoordinator({
      fetchSnapshot: async () => {
        calls += 1;
        if (calls === 1) return 'ok';
        return 'failed';
      },
    });
    coordinator.setSources({
      vtonResetAtIso: '2026-12-31T15:00:00.000Z', // b1: 00:00:00
      vtonUsed: 1,
      visionResetAtIso: '2026-12-31T15:00:45.000Z', // b2: 00:00:45
      visionUsed: 1,
    });

    await coordinator.open({ fetchNow: true });
    await flushMicrotasks();
    assert.equal(calls, 1);

    t.mock.timers.tick(60_000 + SNAPSHOT_REFRESH_BUFFER_MS); // b1 attempt fails
    await flushMicrotasks();
    assert.equal(calls, 2);
    assert.equal(coordinator.getRetriesUsed(), 1);

    t.mock.timers.tick(SNAPSHOT_REFRESH_RETRY_INTERVAL_MS); // b1 retry #1 fails at 00:00:30.050
    await flushMicrotasks();
    assert.equal(calls, 3);
    assert.equal(coordinator.getRetriesUsed(), 2);

    // b2 passes at 00:00:45.050 (before b1 retry #2 at 00:01:00.050) -> resets retry budget.
    t.mock.timers.tick(15_000);
    await flushMicrotasks();
    assert.equal(calls, 4);
    assert.equal(coordinator.getPendingDueBoundaryMs(), Date.parse('2026-12-31T15:00:45.000Z'));
    assert.equal(coordinator.getRetriesUsed(), 1);

    t.mock.timers.tick(SNAPSHOT_REFRESH_RETRY_INTERVAL_MS); // b2 retry #1
    await flushMicrotasks();
    assert.equal(calls, 5);
    t.mock.timers.tick(SNAPSHOT_REFRESH_RETRY_INTERVAL_MS); // b2 retry #2
    await flushMicrotasks();
    assert.equal(calls, 6);
    assert.equal(coordinator.hasPendingTimer(), false);

    t.mock.timers.tick(3_600_000);
    await flushMicrotasks();
    assert.equal(calls, 6);
    coordinator.close();
  });

  it('honors min interval when a new boundary passes right after a fetch, and discards late replies after close or member switch', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2027-01-01T00:00:00.000Z'), // 09:00 KST
    });

    const applied: Array<{ member: string; seq: number }> = [];
    const resolvers: Array<(s: SnapshotLoadStatus) => void> = [];
    let reqCounter = 0;

    const makeMemberCoordinator = (member: string) =>
      createQuotaRefreshCoordinator({
        fetchSnapshot: async ({ isCurrent }) => {
          const seq = ++reqCounter;
          const status = await new Promise<SnapshotLoadStatus>((resolve) => {
            resolvers.push(resolve);
          });
          if (!isCurrent()) return 'cancelled';
          if (status === 'ok') applied.push({ member, seq });
          return status;
        },
      });

    // Late response after close is discarded; zero requests fire after close.
    const c1 = makeMemberCoordinator('member-1');
    c1.setSources({ expiresAt: '2027-01-01T00:01:00.000Z' });
    const staleClosePromise = c1.open({ fetchNow: true });
    c1.close();
    resolvers[0]('ok');
    assert.equal(await staleClosePromise, 'cancelled');
    assert.deepEqual(applied, []);
    t.mock.timers.tick(300_000);
    await flushMicrotasks();
    assert.equal(reqCounter, 1);

    // Reopen loads cleanly and rejects late response from previous member.
    t.mock.timers.setTime(Date.parse('2027-01-01T00:00:00.000Z'));
    const member1 = makeMemberCoordinator('member-1');
    const p1 = member1.open({ fetchNow: true });
    member1.close();
    const member2 = makeMemberCoordinator('member-2');
    const p2 = member2.open({ fetchNow: true });
    resolvers[2]('ok');
    assert.equal(await p2, 'ok');
    resolvers[1]('ok');
    assert.equal(await p1, 'cancelled');
    assert.deepEqual(applied, [{ member: 'member-2', seq: 3 }]);

    // Min interval is honored when a return refresh is requested too soon.
    assert.equal(await member2.requestReturnRefresh(), 'skipped_throttled');
    t.mock.timers.tick(SNAPSHOT_REFRESH_MIN_INTERVAL_MS);
    const p3 = member2.requestReturnRefresh();
    resolvers[3]('ok');
    assert.equal(await p3, 'ok');
    assert.equal(reqCounter, 4);
    member2.close();
  });

  it('retries a cancelled fetch if no newer fetch replaces it, capped at 2 retries', async (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    let calls = 0;
    const coordinator = createQuotaRefreshCoordinator({
      fetchSnapshot: async () => {
        calls += 1;
        return calls === 1 ? 'ok' : 'cancelled';
      },
    });
    coordinator.setSources({ expiresAt: '2026-12-31T15:00:00.000Z' });
    await coordinator.open({ fetchNow: true });
    await flushMicrotasks();
    assert.equal(calls, 1);

    t.mock.timers.tick(60_000 + SNAPSHOT_REFRESH_BUFFER_MS);
    await flushMicrotasks();
    assert.equal(calls, 2);
    t.mock.timers.tick(SNAPSHOT_REFRESH_RETRY_INTERVAL_MS);
    await flushMicrotasks();
    assert.equal(calls, 3);
    t.mock.timers.tick(SNAPSHOT_REFRESH_RETRY_INTERVAL_MS);
    await flushMicrotasks();
    assert.equal(calls, 4);
    t.mock.timers.tick(3_600_000);
    await flushMicrotasks();
    assert.equal(calls, 4);
    coordinator.close();
  });
});
