import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isValidIsoCalendarDate,
  resolveDefaultWornDate,
} from '../../src/shared/calendarDateRules.js';
import {
  computeAttendanceClaimReward,
  computeAttendanceStreakFromDates,
  deriveLastAttendanceDate,
} from '../../src/shared/economyAttendance.js';

const BOUNDARY_TIMES = [
  { label: '2026-12-31 23:59 KST', iso: '2026-12-31T14:59:00.000Z', kstToday: '2026-12-31' },
  { label: '2027-01-01 00:00 KST', iso: '2026-12-31T15:00:00.000Z', kstToday: '2027-01-01' },
  { label: '2027-01-01 08:59 KST', iso: '2026-12-31T23:59:00.000Z', kstToday: '2027-01-01' },
  { label: '2027-01-01 09:00 KST', iso: '2027-01-01T00:00:00.000Z', kstToday: '2027-01-01' },
] as const;

describe('attendance future-date filtering and non-string wear date rejection', () => {
  it('ignores KST-future dates only when computing active streak and keeps stored arrays and rewards unchanged', (t) => {
    t.mock.timers.enable({
      apis: ['Date'],
      now: Date.parse('2026-12-31T15:00:00.000Z'), // 2027-01-01 00:00 KST
    });

    const withYesterdayTodayAndTomorrow = [
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ];
    const snapshotBefore = [...withYesterdayTodayAndTomorrow];
    assert.equal(computeAttendanceStreakFromDates(withYesterdayTodayAndTomorrow), 3);
    assert.deepEqual(withYesterdayTodayAndTomorrow, snapshotBefore);
    assert.equal(deriveLastAttendanceDate(withYesterdayTodayAndTomorrow), '2027-01-02');

    // Only a future date still returns 0.
    assert.equal(computeAttendanceStreakFromDates(['2027-01-02']), 0);

    // A missed yesterday still yields 0 even when a future date is mixed in.
    assert.equal(computeAttendanceStreakFromDates(['2026-12-28', '2026-12-29', '2027-01-02']), 0);

    // Boundary check at 08:59 and 09:00 KST on 2027-01-01.
    t.mock.timers.setTime(Date.parse('2026-12-31T23:59:00.000Z'));
    assert.equal(computeAttendanceStreakFromDates(withYesterdayTodayAndTomorrow), 3);
    t.mock.timers.setTime(Date.parse('2027-01-01T00:00:00.000Z'));
    assert.equal(computeAttendanceStreakFromDates(withYesterdayTodayAndTomorrow), 3);

    // Reward and next claim preserve stored future date and compute streak accurately.
    const sixDaysPlusTomorrow = [
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-02',
    ];
    assert.equal(computeAttendanceStreakFromDates(sixDaysPlusTomorrow), 6);
    const day7 = computeAttendanceClaimReward(sixDaysPlusTomorrow, '2027-01-01');
    assert.equal(day7.ok, true);
    assert.equal(day7.newStreak, 7);
    assert.equal(day7.dailyRewardI, 10);
    assert.equal(day7.streak7BonusI, 50);
    assert.equal(day7.streak30BonusI, 0);
    assert.equal(day7.totalAwardedI, 60);
    assert.ok(day7.nextAttendanceDates.includes('2027-01-02'));
    assert.equal(day7.lastAttendanceDate, '2027-01-02');

    const missedPlusTomorrow = ['2026-12-28', '2026-12-29', '2026-12-30', '2027-01-02'];
    const restarted = computeAttendanceClaimReward(missedPlusTomorrow, '2027-01-01');
    assert.equal(restarted.ok, true);
    assert.equal(restarted.newStreak, 1);
    assert.equal(restarted.totalAwardedI, 10);
    assert.ok(restarted.nextAttendanceDates.includes('2027-01-02'));

    const dupToday = computeAttendanceClaimReward(withYesterdayTodayAndTomorrow, '2027-01-01');
    assert.equal(dupToday.ok, false);
    assert.equal(dupToday.alreadyClaimed, true);
    assert.equal(dupToday.newStreak, 3);
    assert.equal(dupToday.totalAwardedI, 0);
    assert.deepEqual(dupToday.nextAttendanceDates, withYesterdayTodayAndTomorrow);
  });

  it('defaults only omitted, null, or blank strings and rejects non-string worn_date values', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T14:59:00.000Z') });

    const nonStringInputs: unknown[] = [
      [],
      ['2026-12-25'],
      [''],
      0,
      20261225,
      Number.NaN,
      true,
      false,
      {},
      { toString: () => '2026-12-25' },
    ];

    for (const tc of BOUNDARY_TIMES) {
      t.mock.timers.setTime(Date.parse(tc.iso));
      assert.equal(resolveDefaultWornDate(undefined), tc.kstToday, `undefined at ${tc.label}`);
      assert.equal(resolveDefaultWornDate(null), tc.kstToday, `null at ${tc.label}`);
      assert.equal(resolveDefaultWornDate(''), tc.kstToday, `empty at ${tc.label}`);
      assert.equal(resolveDefaultWornDate('   '), tc.kstToday, `blank at ${tc.label}`);
      assert.equal(resolveDefaultWornDate(' 2026-12-25 '), '2026-12-25', `explicit at ${tc.label}`);

      for (const bad of nonStringInputs) {
        const resolved = resolveDefaultWornDate(bad);
        assert.equal(isValidIsoCalendarDate(resolved), false, `${String(bad)} rejected at ${tc.label}`);
        assert.notEqual(resolved, tc.kstToday, `${String(bad)} must not become today at ${tc.label}`);
        assert.notEqual(resolved, '2026-12-25', `${String(bad)} must not coerce to date at ${tc.label}`);
      }
    }
  });
});
