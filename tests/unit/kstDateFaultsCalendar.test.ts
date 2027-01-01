import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { getSeoulTodayIso } from '../../src/shared/garmentLifePolicy.js';
import {
  getMsUntilNextKstMidnight,
  resolveCalendarRolloverDate,
} from '../../src/shared/kstDateTime.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const BOUNDARY_CASES = [
  {
    label: '2026-12-31 23:59 KST',
    iso: '2026-12-31T14:59:00.000Z',
    expectedToday: '2026-12-31',
    expectedMsUntilMidnight: 60_000,
    expectedNextMidnightToday: '2027-01-01',
    expectedClaimedForDec31: true,
  },
  {
    label: '2027-01-01 00:00 KST',
    iso: '2026-12-31T15:00:00.000Z',
    expectedToday: '2027-01-01',
    expectedMsUntilMidnight: 86_400_000,
    expectedNextMidnightToday: '2027-01-02',
    expectedClaimedForDec31: false,
  },
  {
    label: '2027-01-01 08:59 KST',
    iso: '2026-12-31T23:59:00.000Z',
    expectedToday: '2027-01-01',
    expectedMsUntilMidnight: 54_060_000,
    expectedNextMidnightToday: '2027-01-02',
    expectedClaimedForDec31: false,
  },
  {
    label: '2027-01-01 09:00 KST',
    iso: '2027-01-01T00:00:00.000Z',
    expectedToday: '2027-01-01',
    expectedMsUntilMidnight: 54_000_000,
    expectedNextMidnightToday: '2027-01-02',
    expectedClaimedForDec31: false,
  },
] as const;

describe('calendar KST midnight rollover across year boundary', () => {
  it('computes KST today, next-midnight delay, and attendance state across boundary times', () => {
    const claimedDates = ['2026-12-31'];
    for (const tc of BOUNDARY_CASES) {
      const nowMs = Date.parse(tc.iso);
      const today = getSeoulTodayIso(nowMs);
      const delayMs = getMsUntilNextKstMidnight(nowMs);
      assert.equal(today, tc.expectedToday, `today at ${tc.label}`);
      assert.equal(delayMs, tc.expectedMsUntilMidnight, `delay at ${tc.label}`);
      assert.equal(
        getSeoulTodayIso(nowMs + delayMs),
        tc.expectedNextMidnightToday,
        `next midnight today from ${tc.label}`
      );
      assert.equal(
        claimedDates.includes(today),
        tc.expectedClaimedForDec31,
        `attendance claimed flag at ${tc.label}`
      );
    }

    assert.equal(getMsUntilNextKstMidnight(Date.parse('2026-12-31T14:59:59.999Z')), 1);
    assert.equal(getMsUntilNextKstMidnight(Number.NaN), 86_400_000);
  });

  it('moves the date to the new today only when viewing the previous today', () => {
    assert.equal(resolveCalendarRolloverDate('2026-12-31', '2026-12-31', '2027-01-01'), '2027-01-01');
    assert.equal(resolveCalendarRolloverDate('2026-12-15', '2026-12-31', '2027-01-01'), '2026-12-15');
    assert.equal(resolveCalendarRolloverDate('2027-01-05', '2026-12-31', '2027-01-01'), '2027-01-05');
    assert.equal(resolveCalendarRolloverDate('2026-12-31', '2026-12-31', '2026-12-31'), '2026-12-31');
    assert.equal(resolveCalendarRolloverDate('2026-12-15', '2026-12-31', '2026-12-31'), '2026-12-15');
  });

  it('returns identical KST today and midnight delay regardless of process TZ', () => {
    const policyUrl = pathToFileURL(path.join(REPO_ROOT, 'src/shared/garmentLifePolicy.js')).href;
    const kstUrl = pathToFileURL(path.join(REPO_ROOT, 'src/shared/kstDateTime.js')).href;
    const script = `
      const policy = await import(process.env.POLICY_MODULE_URL);
      const kst = await import(process.env.KST_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const rows = isos.map((iso) => {
        const nowMs = Date.parse(iso);
        return {
          today: policy.getSeoulTodayIso(nowMs),
          delayMs: kst.getMsUntilNextKstMidnight(nowMs),
        };
      });
      console.log(JSON.stringify(rows));
    `;

    for (const tz of ['UTC', 'America/New_York', 'Asia/Seoul']) {
      const raw = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: {
          ...process.env,
          TZ: tz,
          POLICY_MODULE_URL: policyUrl,
          KST_MODULE_URL: kstUrl,
          TEST_ISOS: JSON.stringify(BOUNDARY_CASES.map((tc) => tc.iso)),
        },
        encoding: 'utf8',
      });
      const rows = JSON.parse(raw) as Array<{ today: string; delayMs: number }>;
      assert.equal(rows.length, BOUNDARY_CASES.length);
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        const tc = BOUNDARY_CASES[i];
        assert.equal(rows[i].today, tc.expectedToday, `${tz} today at ${tc.label}`);
        assert.equal(rows[i].delayMs, tc.expectedMsUntilMidnight, `${tz} delay at ${tc.label}`);
      }
    }
  });

  it('wires CalendarView to KST today, midnight timer, return listeners, and cleanup', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/CalendarView.jsx'),
      'utf8'
    );
    assert.match(src, /const \[todayStr, setTodayStr\] = useState\(\(\) => getSeoulTodayIso\(\)\);/);
    assert.equal(src.includes('formatIsoDateLocal(new Date())'), false);
    assert.match(src, /getMsUntilNextKstMidnight\(Date\.now\(\)\)/);
    assert.match(src, /setCursorDate\(\(prev\) => resolveCalendarRolloverDate\(prev, prevToday, nextToday\)\);/);
    assert.match(src, /setSelectedDate\(\(prev\) => resolveCalendarRolloverDate\(prev, prevToday, nextToday\)\);/);
    assert.match(src, /document\.addEventListener\('visibilitychange', handleReturn\);/);
    assert.match(src, /window\.addEventListener\('focus', handleReturn\);/);
    assert.match(src, /clearTimeout\(timerId\);/);
    assert.match(src, /document\.removeEventListener\('visibilitychange', handleReturn\);/);
    assert.match(src, /window\.removeEventListener\('focus', handleReturn\);/);
    assert.match(src, /const attendanceClaimedToday = economyState\.attendanceDates\.includes\(todayStr\);/);
    assert.match(src, /disabled=\{attendanceClaimedToday\}/);
  });
});
