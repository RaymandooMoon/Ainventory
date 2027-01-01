import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeAttendanceClaimReward,
  computeAttendanceStreakFromDates,
  computeStreakEndingAt,
  deriveLastAttendanceDate,
  isValidEconomyDateKey,
  shiftDateKeyDays,
} from '../../src/shared/economyAttendance.js';
import {
  claimDailyAttendance,
  createInitialEconomyState,
  normalizeEconomyState,
} from '../../src/utils/stageBackgroundCatalog.ts';
import {
  buildEconomyCloudPayload,
  mergeRemoteEconomyState,
  shouldPushMergedEconomyToCloud,
} from '../../src/services/economyCloudSync.ts';
import {
  createPostgresAdapterFromPool,
  translateSqlForPostgres,
} from '../../server/dbAdapter.js';

describe('[UPM-STUDIO-04][UPM-CAL-02] Wave C: Single-source attendance derivation & multi-device Day 7 bonus', () => {
  it('derives lastAttendanceDate and attendanceStreak purely from attendanceDates so Day 7 awards 60 i on a brand-new device', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-07T03:00:00.000Z') });
    const sixConsecutiveDays = [
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ];

    // Simulate a brand-new Device B receiving synced cloud state where lastAttendanceDate was omitted/null
    const deviceBLocal = createInitialEconomyState();
    const syncedOnDeviceB = mergeRemoteEconomyState(deviceBLocal, {
      iBalance: 60,
      attendanceDates: sixConsecutiveDays,
      attendanceStreak: 0, // stale/missing server integer must NOT break derivation
      lastAttendanceDate: null,
      ownedBackgroundIds: ['c_atelier_plaster'],
      ownedCounts: { c_atelier_plaster: 1 },
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      version: 6,
      synced: true,
    });

    assert.equal(syncedOnDeviceB.lastAttendanceDate, '2026-12-06');
    assert.equal(syncedOnDeviceB.attendanceStreak, 6);
    assert.equal(syncedOnDeviceB.version, 6);

    // Day 7 check-in on Device B MUST award +60 i (10 daily + 50 7-day bonus), never reset to Day 1 (10 i)
    const day7 = claimDailyAttendance(syncedOnDeviceB, '2026-12-07');
    assert.equal(day7.ok, true);
    assert.equal(day7.alreadyClaimed, false);
    assert.equal(day7.newStreak, 7);
    assert.equal(day7.dailyRewardI, 10);
    assert.equal(day7.streak7BonusI, 50);
    assert.equal(day7.streak30BonusI, 0);
    assert.equal(day7.totalAwardedI, 60);
    assert.equal(day7.nextState.iBalance, 120);
    assert.equal(day7.nextState.lastAttendanceDate, '2026-12-07');
    assert.equal(day7.nextState.attendanceStreak, 7);

    // Same-day duplicate claim is rejected
    const dupDay7 = claimDailyAttendance(day7.nextState, '2026-12-07');
    assert.equal(dupDay7.ok, false);
    assert.equal(dupDay7.alreadyClaimed, true);
    assert.equal(dupDay7.totalAwardedI, 0);

    // Only past dates older than yesterday KST yield an active streak of 0
    t.mock.timers.setTime(Date.parse('2026-12-08T03:00:00.000Z'));
    assert.equal(computeAttendanceStreakFromDates(sixConsecutiveDays), 0);
  });

  it('rejects impossible calendar dates and handles UTC/DST boundary shifts accurately', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-01T03:00:00.000Z') });
    assert.equal(isValidEconomyDateKey('2026-02-28'), true);
    assert.equal(isValidEconomyDateKey('2026-02-31'), false);
    assert.equal(isValidEconomyDateKey('2026-13-01'), false);
    assert.equal(shiftDateKeyDays('2026-03-08', 1), '2026-03-09'); // US DST spring-forward day
    assert.equal(shiftDateKeyDays('2026-11-01', -1), '2026-10-31'); // US DST fall-back day

    const dates = ['2026-10-30', '2026-10-31', '2026-11-01'];
    assert.equal(deriveLastAttendanceDate(dates), '2026-11-01');
    assert.equal(computeAttendanceStreakFromDates(dates), 3);
    assert.equal(computeStreakEndingAt(dates, '2026-11-01'), 3);
    assert.equal(computeAttendanceStreakFromDates(dates, '2026-11-03'), 0);

    const invalidClaim = computeAttendanceClaimReward(dates, '2026-02-30');
    assert.equal(invalidClaim.ok, false);
    assert.equal(invalidClaim.reason, 'invalid_date');
  });

  it('never resurrects stale spent balance via Math.max when remote is synced, while preserving lossless local seed when unsynced', () => {
    // Device B still holds stale 100 i in localStorage, but Device A spent 10 i -> server is at 90 i (version 2)
    const staleDeviceB = normalizeEconomyState({
      iBalance: 100,
      unlockedIds: ['c_atelier_plaster', 'b_seoul_cafe_terrace'],
      ownedCounts: { c_atelier_plaster: 5, b_seoul_cafe_terrace: 1 },
      guaranteedPrisms: { B: 1, A: 0, S: 0 },
      equippedBackgroundId: 'c_atelier_plaster',
      lightingPreset: 'golden_amber',
      lightingIntensity: 75,
      version: 1,
    });

    const authoritativeRemote = {
      iBalance: 90,
      attendanceDates: ['2026-12-01'],
      ownedBackgroundIds: ['c_atelier_plaster'],
      ownedCounts: { c_atelier_plaster: 2 },
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      freeDrawDate: '2026-12-01',
      version: 2,
      synced: true,
    };

    const reconciled = mergeRemoteEconomyState(staleDeviceB, authoritativeRemote);
    assert.equal(reconciled.iBalance, 90, 'Must adopt server 90 i instead of Math.max(100, 90)');
    assert.equal(reconciled.version, 2);
    assert.deepEqual(reconciled.guaranteedPrisms, { B: 0, A: 0, S: 0 });
    assert.equal(reconciled.ownedCounts.c_atelier_plaster, 2);
    // Local UI-only lighting preference preserved
    assert.equal(reconciled.lightingPreset, 'golden_amber');
    assert.equal(reconciled.lightingIntensity, 75);
    assert.equal(
      shouldPushMergedEconomyToCloud(reconciled, authoritativeRemote),
      false,
      'Stale device must never push back over a synced remote ledger'
    );

    const payload = buildEconomyCloudPayload(reconciled, false);
    assert.equal(payload.baseVersion, 2);

    // Brand-new unsynced cloud account preserves local state for one-time lossless migration
    const unsyncedRemote = { iBalance: 0, synced: false, version: 0 };
    const migrated = mergeRemoteEconomyState(staleDeviceB, unsyncedRemote);
    assert.equal(migrated.iBalance, 100);
    assert.equal(shouldPushMergedEconomyToCloud(migrated, unsyncedRemote), true);

    // Offline-cached snapshots must NEVER overwrite local state or trigger a seed push
    const offlineCachedRemote = {
      iBalance: 0,
      synced: true,
      version: 1,
      _fromOfflineCache: true,
    };
    const untouched = mergeRemoteEconomyState(staleDeviceB, offlineCachedRemote);
    assert.equal(untouched.iBalance, 100);
    assert.equal(shouldPushMergedEconomyToCloud(untouched, offlineCachedRemote), false);
  });

  it('translates partial unique attendance index DDL cleanly for PostgreSQL and omits RETURNING id on user_economy_transactions', async () => {
    const partialIndexSql = `
      CREATE UNIQUE INDEX IF NOT EXISTS idx_economy_tx_daily_attendance
        ON user_economy_transactions (user_id, event_date)
        WHERE tx_type = 'attendance_claim' AND event_date IS NOT NULL
    `;
    const pgSql = translateSqlForPostgres(partialIndexSql);
    assert.match(pgSql, /CREATE UNIQUE INDEX IF NOT EXISTS idx_economy_tx_daily_attendance/);
    assert.match(pgSql, /WHERE tx_type = 'attendance_claim' AND event_date IS NOT NULL/);

    const queries: string[] = [];
    const adapter = createPostgresAdapterFromPool({
      async query(sql: string) {
        queries.push(sql);
        return { rows: [], rowCount: 1 };
      },
      async connect() {
        return {
          async query(sql: string) {
            queries.push(sql);
            return { rows: [], rowCount: 1 };
          },
          release() {},
        };
      },
      async end() {},
    });

    await adapter.db
      .prepare(
        `INSERT INTO user_economy_transactions (tx_id, user_id, tx_type, delta_i, balance_after, version_after)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('tx-1', 1, 'attendance_claim', 10, 10, 1);

    assert.equal(queries.length, 1);
    assert.doesNotMatch(
      queries[0],
      /RETURNING\s+id/i,
      'Composite-PK user_economy_transactions INSERT must NOT append RETURNING id in Postgres mode'
    );
  });
});
