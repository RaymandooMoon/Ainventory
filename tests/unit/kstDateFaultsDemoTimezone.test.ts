import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const BOUNDARY_CASES = [
  {
    label: '2026-12-31 23:59 KST',
    iso: '2026-12-31T14:59:00.000Z',
    expectJan1Allowed: false,
    expectJan1DefaultStatus: 'planned',
    expectFallbackDate: '2026-12-31',
  },
  {
    label: '2027-01-01 00:00 KST',
    iso: '2026-12-31T15:00:00.000Z',
    expectJan1Allowed: true,
    expectJan1DefaultStatus: 'worn',
    expectFallbackDate: '2027-01-01',
  },
  {
    label: '2027-01-01 08:59 KST',
    iso: '2026-12-31T23:59:00.000Z',
    expectJan1Allowed: true,
    expectJan1DefaultStatus: 'worn',
    expectFallbackDate: '2027-01-01',
  },
  {
    label: '2027-01-01 09:00 KST',
    iso: '2027-01-01T00:00:00.000Z',
    expectJan1Allowed: true,
    expectJan1DefaultStatus: 'worn',
    expectFallbackDate: '2027-01-01',
  },
] as const;

describe('demo calendar store and calendar helper KST today across time zones', () => {
  it('allows or rejects Jan 1 worn entries by KST today regardless of device TZ', () => {
    const demoUrl = pathToFileURL(path.join(REPO_ROOT, 'src/services/demoCalendarStore.ts')).href;
    const script = `
      const demo = await import(process.env.DEMO_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const store = new Map();
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: {
          getItem: (k) => (store.has(k) ? store.get(k) : null),
          setItem: (k, v) => { store.set(k, String(v)); },
          removeItem: (k) => { store.delete(k); },
          clear: () => { store.clear(); },
        },
      });
      const originalNow = Date.now;
      try {
        const rows = isos.map((iso) => {
          store.clear();
          Date.now = () => Date.parse(iso);
          const jan1Worn = demo.saveDemoCalendarLogWithResult({
            closet_owner: 'site_demo',
            worn_date: '2027-01-01',
            outfit_id: null,
            item_ids: [1],
            status: 'worn',
            weather_summary: '',
            temp_c: null,
            note: 'new year',
          });
          const jan1Default = demo.saveDemoCalendarLogWithResult({
            closet_owner: 'site_demo',
            worn_date: '2027-01-01',
            outfit_id: null,
            item_ids: [1],
            status: '',
            weather_summary: '',
            temp_c: null,
            note: 'default status',
          });
          const jan2Worn = demo.saveDemoCalendarLogWithResult({
            closet_owner: 'site_demo',
            worn_date: '2027-01-02',
            outfit_id: null,
            item_ids: [1],
            status: 'worn',
            weather_summary: '',
            temp_c: null,
            note: 'future',
          });
          return {
            jan1Ok: jan1Worn.ok,
            jan1Code: jan1Worn.ok ? null : jan1Worn.code,
            jan1DefaultStatus: jan1Default.ok ? jan1Default.row.status : null,
            jan2Ok: jan2Worn.ok,
            jan2Code: jan2Worn.ok ? null : jan2Worn.code,
          };
        });
        console.log(JSON.stringify(rows));
      } finally {
        Date.now = originalNow;
      }
    `;

    for (const tz of ['America/New_York', 'UTC', 'Asia/Seoul']) {
      const raw = execFileSync(
        process.execPath,
        ['--experimental-strip-types', '--input-type=module', '-e', script],
        {
          env: {
            ...process.env,
            TZ: tz,
            DEMO_MODULE_URL: demoUrl,
            TEST_ISOS: JSON.stringify(BOUNDARY_CASES.map((tc) => tc.iso)),
          },
          encoding: 'utf8',
        }
      );
      const rows = JSON.parse(raw) as Array<{
        jan1Ok: boolean;
        jan1Code: string | null;
        jan1DefaultStatus: string | null;
        jan2Ok: boolean;
        jan2Code: string | null;
      }>;
      assert.equal(rows.length, BOUNDARY_CASES.length);
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        const tc = BOUNDARY_CASES[i];
        assert.equal(rows[i].jan1Ok, tc.expectJan1Allowed, `${tz} jan1 ok at ${tc.label}`);
        if (!tc.expectJan1Allowed) {
          assert.equal(rows[i].jan1Code, 'FUTURE_WORN', `${tz} jan1 code at ${tc.label}`);
        }
        assert.equal(
          rows[i].jan1DefaultStatus,
          tc.expectJan1DefaultStatus,
          `${tz} jan1 default status at ${tc.label}`
        );
        assert.equal(rows[i].jan2Ok, false, `${tz} jan2 rejected at ${tc.label}`);
        assert.equal(rows[i].jan2Code, 'FUTURE_WORN', `${tz} jan2 code at ${tc.label}`);
      }
    }
  });

  it('uses place timezone for weather freshness and KST for parseIsoDateLocal fallback across time zones', () => {
    const helpersUrl = pathToFileURL(
      path.join(REPO_ROOT, 'src/components/calendar/calendarHelpers.js')
    ).href;
    const script = `
      const helpers = await import(process.env.HELPERS_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const originalNow = Date.now;
      try {
        const fallbacks = isos.map((iso) => {
          Date.now = () => Date.parse(iso);
          return helpers.formatIsoDateLocal(helpers.parseIsoDateLocal(''));
        });
        const chosen = helpers.formatIsoDateLocal(helpers.parseIsoDateLocal('2026-12-15'));
        const samePlaceDay = helpers.isWeatherFreshForDate(
          { condition: '맑음', tempCurrent: 2, date: '2027-01-01', timezone: 'Asia/Seoul', dayTarget: 'today' },
          '2027-01-01',
          Date.parse('2026-12-31T15:30:00.000Z')
        );
        const crossedPlaceMidnight = helpers.isWeatherFreshForDate(
          { condition: '맑음', tempCurrent: 2, timezone: 'Asia/Seoul', fetchedAt: Date.parse('2026-12-31T14:59:00.000Z') },
          '2027-01-01',
          Date.parse('2026-12-31T15:01:00.000Z')
        );
        const crossedLocalMidnight = helpers.isWeatherFreshForDate(
          { condition: '맑음', tempCurrent: 2, fetchedAt: new Date(2026, 11, 31, 23, 50, 0).getTime() },
          '2027-01-01',
          new Date(2027, 0, 1, 0, 10, 0).getTime()
        );
        console.log(JSON.stringify({ fallbacks, chosen, samePlaceDay, crossedPlaceMidnight, crossedLocalMidnight }));
      } finally {
        Date.now = originalNow;
      }
    `;

    for (const tz of ['America/New_York', 'UTC', 'Asia/Seoul']) {
      const raw = execFileSync(
        process.execPath,
        ['--experimental-strip-types', '--input-type=module', '-e', script],
        {
          env: {
            ...process.env,
            TZ: tz,
            HELPERS_MODULE_URL: helpersUrl,
            TEST_ISOS: JSON.stringify(BOUNDARY_CASES.map((tc) => tc.iso)),
          },
          encoding: 'utf8',
        }
      );
      const out = JSON.parse(raw) as {
        fallbacks: string[];
        chosen: string;
        samePlaceDay: boolean;
        crossedPlaceMidnight: boolean;
        crossedLocalMidnight: boolean;
      };
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        assert.equal(
          out.fallbacks[i],
          BOUNDARY_CASES[i].expectFallbackDate,
          `${tz} fallback at ${BOUNDARY_CASES[i].label}`
        );
      }
      assert.equal(out.chosen, '2026-12-15', `${tz} chosen date preserved`);
      assert.equal(out.samePlaceDay, true, `${tz} same place day weather fresh`);
      assert.equal(out.crossedPlaceMidnight, false, `${tz} crossed place midnight stale`);
      assert.equal(out.crossedLocalMidnight, false, `${tz} crossed local midnight stale`);
    }
  });
});
