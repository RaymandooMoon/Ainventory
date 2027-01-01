import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { readUserEconomyState } from '../../server/economyLedgerService.js';
import {
  computeAttendanceClaimReward,
  computeAttendanceStreakFromDates,
  shiftDateKeyDays,
} from '../../src/shared/economyAttendance.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const BROKEN_DATES = ['2026-12-28', '2026-12-29', '2026-12-30'];
const ACTIVE_YESTERDAY_DATES = ['2026-12-29', '2026-12-30', '2026-12-31'];
const ACTIVE_TODAY_DATES = ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];

const BOUNDARY_CASES = [
  {
    label: '2026-12-31 23:59 KST',
    iso: '2026-12-31T14:59:00.000Z',
    expectedBroken: 3,
    expectedActiveYesterday: 3,
  },
  {
    label: '2027-01-01 00:00 KST',
    iso: '2026-12-31T15:00:00.000Z',
    expectedBroken: 0,
    expectedActiveYesterday: 3,
  },
  {
    label: '2027-01-01 08:59 KST',
    iso: '2026-12-31T23:59:00.000Z',
    expectedBroken: 0,
    expectedActiveYesterday: 3,
  },
  {
    label: '2027-01-01 09:00 KST',
    iso: '2027-01-01T00:00:00.000Z',
    expectedBroken: 0,
    expectedActiveYesterday: 3,
  },
] as const;

function withFixedNow<T>(iso: string, fn: () => T): T {
  const originalNow = Date.now;
  const fixedMs = Date.parse(iso);
  Date.now = () => fixedMs;
  try {
    return fn();
  } finally {
    Date.now = originalNow;
  }
}

async function withFixedNowAsync<T>(iso: string, fn: () => Promise<T>): Promise<T> {
  const originalNow = Date.now;
  const fixedMs = Date.parse(iso);
  Date.now = () => fixedMs;
  try {
    return await fn();
  } finally {
    Date.now = originalNow;
  }
}

describe('attendance streak KST cutoff across year boundary', () => {
  it('returns 0 when the latest attendance is older than yesterday in KST', () => {
    for (const tc of BOUNDARY_CASES) {
      withFixedNow(tc.iso, () => {
        assert.equal(computeAttendanceStreakFromDates(BROKEN_DATES), tc.expectedBroken, tc.label);
        assert.equal(
          computeAttendanceStreakFromDates(ACTIVE_YESTERDAY_DATES),
          tc.expectedActiveYesterday,
          tc.label
        );
      });
    }

    assert.equal(computeAttendanceStreakFromDates(BROKEN_DATES, '2027-01-01'), 0);
    assert.equal(computeAttendanceStreakFromDates(ACTIVE_YESTERDAY_DATES, '2027-01-01'), 3);
    assert.equal(computeAttendanceStreakFromDates(ACTIVE_TODAY_DATES, '2027-01-01'), 4);
    assert.equal(
      computeAttendanceStreakFromDates([...BROKEN_DATES, '2027-01-01'], '2027-01-01'),
      1
    );
    assert.equal(
      computeAttendanceStreakFromDates([...ACTIVE_YESTERDAY_DATES, '2027-01-02'], '2027-01-01'),
      0
    );
    assert.equal(computeAttendanceStreakFromDates([]), 0);
  });

  it('derives the same KST streak regardless of process TZ', () => {
    const moduleUrl = pathToFileURL(path.join(REPO_ROOT, 'src/shared/economyAttendance.js')).href;
    const script = `
      const mod = await import(process.env.TARGET_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const broken = JSON.parse(process.env.BROKEN_DATES);
      const active = JSON.parse(process.env.ACTIVE_DATES);
      const originalNow = Date.now;
      try {
        const rows = isos.map((iso) => {
          Date.now = () => Date.parse(iso);
          return {
            broken: mod.computeAttendanceStreakFromDates(broken),
            active: mod.computeAttendanceStreakFromDates(active),
          };
        });
        console.log(JSON.stringify(rows));
      } finally {
        Date.now = originalNow;
      }
    `;

    for (const tz of ['UTC', 'America/New_York', 'Asia/Seoul']) {
      const raw = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: {
          ...process.env,
          TZ: tz,
          TARGET_MODULE_URL: moduleUrl,
          TEST_ISOS: JSON.stringify(BOUNDARY_CASES.map((tc) => tc.iso)),
          BROKEN_DATES: JSON.stringify(BROKEN_DATES),
          ACTIVE_DATES: JSON.stringify(ACTIVE_YESTERDAY_DATES),
        },
        encoding: 'utf8',
      });
      const rows = JSON.parse(raw) as Array<{ broken: number; active: number }>;
      assert.equal(rows.length, BOUNDARY_CASES.length);
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        const tc = BOUNDARY_CASES[i];
        assert.equal(rows[i].broken, tc.expectedBroken, `${tz} broken for ${tc.label}`);
        assert.equal(rows[i].active, tc.expectedActiveYesterday, `${tz} active for ${tc.label}`);
      }
    }
  });

  it('returns 0 from readUserEconomyState without altering stored records', async () => {
    const storedDatesJson = JSON.stringify(BROKEN_DATES);
    const storedRow = {
      user_id: 1,
      i_balance: 30,
      attendance_streak: 3,
      attendance_dates_json: storedDatesJson,
      owned_backgrounds_json: '[]',
      owned_background_counts_json: '{}',
      guaranteed_prisms_json: '{"B":0,"A":0,"S":0}',
      free_draw_date: null,
      version: 1,
      migrated_at: null,
      updated_at: '2026-12-30T10:00:00.000Z',
    };
    const fakeDb = {
      prepare() {
        return {
          async get() {
            return storedRow;
          },
        };
      },
    };

    for (const tc of BOUNDARY_CASES) {
      await withFixedNowAsync(tc.iso, async () => {
        const state = await readUserEconomyState(fakeDb, 1);
        assert.equal(state?.attendanceStreak, tc.expectedBroken, tc.label);
        assert.deepEqual(state?.attendanceDates, BROKEN_DATES);
        assert.equal(storedRow.attendance_streak, 3);
        assert.equal(storedRow.attendance_dates_json, storedDatesJson);
      });
    }
  });

  it('keeps restart-at-1 and streak reward calculation unchanged', () => {
    const restarted = computeAttendanceClaimReward(BROKEN_DATES, '2027-01-01');
    assert.equal(restarted.ok, true);
    assert.equal(restarted.newStreak, 1);
    assert.equal(restarted.dailyRewardI, 10);
    assert.equal(restarted.streak7BonusI, 0);
    assert.equal(restarted.streak30BonusI, 0);
    assert.equal(restarted.totalAwardedI, 10);

    const day7Dates = Array.from({ length: 6 }, (_, idx) => shiftDateKeyDays('2026-12-26', idx));
    const day7 = computeAttendanceClaimReward(day7Dates, '2027-01-01');
    assert.equal(day7.ok, true);
    assert.equal(day7.newStreak, 7);
    assert.equal(day7.dailyRewardI, 10);
    assert.equal(day7.streak7BonusI, 50);
    assert.equal(day7.streak30BonusI, 0);
    assert.equal(day7.totalAwardedI, 60);

    const day30Dates = Array.from({ length: 29 }, (_, idx) => shiftDateKeyDays('2026-12-03', idx));
    const day30 = computeAttendanceClaimReward(day30Dates, '2027-01-01');
    assert.equal(day30.ok, true);
    assert.equal(day30.newStreak, 30);
    assert.equal(day30.dailyRewardI, 10);
    assert.equal(day30.streak7BonusI, 0);
    assert.equal(day30.streak30BonusI, 200);
    assert.equal(day30.totalAwardedI, 210);

    const duplicate = computeAttendanceClaimReward([...BROKEN_DATES, '2027-01-01'], '2027-01-01');
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.alreadyClaimed, true);
    assert.equal(duplicate.newStreak, 1);
    assert.equal(duplicate.totalAwardedI, 0);
  });

  it('uses the shared streak function in CalendarView', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/CalendarView.jsx'),
      'utf8'
    );
    assert.match(src, /computeAttendanceStreakFromDates,\s*\n\s*hasOwnedStoredEconomyState,/);
    assert.match(
      src,
      /const currentAttendanceStreak = computeAttendanceStreakFromDates\(economyState\.attendanceDates\);/
    );
    const streakStart = src.indexOf('data-calendar-streak="true"');
    assert.ok(streakStart > 0);
    const streakBlock = src.slice(streakStart, streakStart + 260);
    assert.match(streakBlock, /연속 \$\{currentAttendanceStreak\}일/);
    assert.match(streakBlock, /\$\{currentAttendanceStreak\}d Streak/);
    assert.equal(streakBlock.includes('economyState.attendanceStreak'), false);
  });
});
