import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  computeDaysUnworn,
  selectSleepingGarments,
} from '../../src/shared/wardrobeSleeperMetrics.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const BOUNDARY_CASES = [
  {
    label: '2026-12-31 23:59 KST',
    iso: '2026-12-31T14:59:00.000Z',
    expectedFromDec31: 0,
    expectedFromNov17: 44,
    expectSleeperDateOnly: false,
    expectSleeperLatePrevDay: false,
  },
  {
    label: '2027-01-01 00:00 KST',
    iso: '2026-12-31T15:00:00.000Z',
    expectedFromDec31: 1,
    expectedFromNov17: 45,
    expectSleeperDateOnly: true,
    expectSleeperLatePrevDay: true,
  },
  {
    label: '2027-01-01 08:59 KST',
    iso: '2026-12-31T23:59:00.000Z',
    expectedFromDec31: 1,
    expectedFromNov17: 45,
    expectSleeperDateOnly: true,
    expectSleeperLatePrevDay: true,
  },
  {
    label: '2027-01-01 09:00 KST',
    iso: '2027-01-01T00:00:00.000Z',
    expectedFromDec31: 1,
    expectedFromNov17: 45,
    expectSleeperDateOnly: true,
    expectSleeperLatePrevDay: true,
  },
] as const;

describe('unworn days KST calendar difference across year boundary', () => {
  it('counts date-only and timestamp values by KST calendar day', () => {
    for (const tc of BOUNDARY_CASES) {
      const nowMs = Date.parse(tc.iso);
      assert.equal(
        computeDaysUnworn({ last_worn_date: '2026-12-31' }, nowMs),
        tc.expectedFromDec31,
        `date-only at ${tc.label}`
      );
      assert.equal(
        computeDaysUnworn({ created_at: '2026-12-31 14:59:00' }, nowMs),
        tc.expectedFromDec31,
        `SQLite UTC 23:59 KST at ${tc.label}`
      );
      assert.equal(
        computeDaysUnworn({ created_at: '2026-12-31T14:59:00.000Z' }, nowMs),
        tc.expectedFromDec31,
        `ISO UTC 23:59 KST at ${tc.label}`
      );
      assert.equal(
        computeDaysUnworn({ created_at: '2026-12-31T23:59:00+09:00' }, nowMs),
        tc.expectedFromDec31,
        `offset 23:59 KST at ${tc.label}`
      );
      assert.equal(
        computeDaysUnworn({ created_at: new Date('2026-12-31T14:59:00.000Z') }, nowMs),
        tc.expectedFromDec31,
        `Date 23:59 KST at ${tc.label}`
      );
      assert.equal(
        computeDaysUnworn({ created_at: '2026-12-31 15:00:00' }, nowMs),
        0,
        `SQLite UTC 00:00 KST Jan 1 at ${tc.label}`
      );
      assert.equal(
        computeDaysUnworn({ created_at: '2026-12-31T15:00:00.000Z' }, nowMs),
        0,
        `ISO UTC 00:00 KST Jan 1 at ${tc.label}`
      );
      assert.equal(
        computeDaysUnworn({ last_worn_date: '2026-11-17' }, nowMs),
        tc.expectedFromNov17,
        `45-day boundary at ${tc.label}`
      );
    }

    assert.equal(computeDaysUnworn(null, Date.parse('2027-01-01T00:00:00.000Z')), null);
    assert.equal(computeDaysUnworn({ last_worn_date: '' }, Date.parse('2027-01-01T00:00:00.000Z')), null);
    assert.equal(
      computeDaysUnworn({ last_worn_date: '2026-02-30' }, Date.parse('2027-01-01T00:00:00.000Z')),
      null
    );
    assert.equal(
      computeDaysUnworn({ created_at: 'invalid-date' }, Date.parse('2027-01-01T00:00:00.000Z')),
      null
    );
    assert.equal(computeDaysUnworn({ last_worn_date: '2026-12-31' }, Number.NaN), null);
  });

  it('switches the 45-day sleeper cutoff at KST midnight for date-only and timestamp values', () => {
    const garments = [
      { id: 1, name: 'Date Only', status: 'active', last_worn_date: '2026-11-17' },
      { id: 2, name: 'Prev Day Late', status: 'active', created_at: '2026-11-17 14:59:00' },
      { id: 3, name: 'Next Day Midnight', status: 'active', created_at: '2026-11-17 15:00:00' },
    ];

    for (const tc of BOUNDARY_CASES) {
      const selected = selectSleepingGarments(garments, { nowMs: Date.parse(tc.iso) });
      const ids = selected.map((item) => item.id).sort((a, b) => a - b);
      const expectedIds: number[] = [];
      if (tc.expectSleeperDateOnly) expectedIds.push(1);
      if (tc.expectSleeperLatePrevDay) expectedIds.push(2);
      assert.deepEqual(ids, expectedIds, tc.label);
      for (const item of selected) {
        assert.equal(item.daysUnworn, tc.expectedFromNov17, `${tc.label} id=${item.id}`);
      }
    }
  });

  it('returns identical KST unworn days regardless of process TZ', () => {
    const moduleUrl = pathToFileURL(
      path.join(REPO_ROOT, 'src/shared/wardrobeSleeperMetrics.js')
    ).href;
    const script = `
      const mod = await import(process.env.TARGET_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const rows = isos.map((iso) => {
        const nowMs = Date.parse(iso);
        return {
          dateOnly: mod.computeDaysUnworn({ last_worn_date: '2026-12-31' }, nowMs),
          sqliteLate: mod.computeDaysUnworn({ created_at: '2026-12-31 14:59:00' }, nowMs),
          sqliteMidnight: mod.computeDaysUnworn({ created_at: '2026-12-31 15:00:00' }, nowMs),
          nov17: mod.computeDaysUnworn({ last_worn_date: '2026-11-17' }, nowMs),
        };
      });
      console.log(JSON.stringify(rows));
    `;

    for (const tz of ['UTC', 'America/New_York', 'Asia/Seoul']) {
      const raw = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: {
          ...process.env,
          TZ: tz,
          TARGET_MODULE_URL: moduleUrl,
          TEST_ISOS: JSON.stringify(BOUNDARY_CASES.map((tc) => tc.iso)),
        },
        encoding: 'utf8',
      });
      const rows = JSON.parse(raw) as Array<{
        dateOnly: number | null;
        sqliteLate: number | null;
        sqliteMidnight: number | null;
        nov17: number | null;
      }>;
      assert.equal(rows.length, BOUNDARY_CASES.length);
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        const tc = BOUNDARY_CASES[i];
        assert.equal(rows[i].dateOnly, tc.expectedFromDec31, `${tz} dateOnly ${tc.label}`);
        assert.equal(rows[i].sqliteLate, tc.expectedFromDec31, `${tz} sqliteLate ${tc.label}`);
        assert.equal(rows[i].sqliteMidnight, 0, `${tz} sqliteMidnight ${tc.label}`);
        assert.equal(rows[i].nov17, tc.expectedFromNov17, `${tz} nov17 ${tc.label}`);
      }
    }
  });

  it('uses the shared unworn-day helpers on both server and client', () => {
    const serverSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'server/routes/wardrobeInsightsRoutes.js'),
      'utf8'
    );
    const clientSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/stats/StatsEditorialRankings.jsx'),
      'utf8'
    );
    assert.match(serverSrc, /from '\.\.\/\.\.\/src\/shared\/wardrobeSleeperMetrics\.js';/);
    assert.match(serverSrc, /daysUnworn:\s*computeDaysUnworn\(g,\s*nowMs\)/);
    assert.match(serverSrc, /selectSleepingGarments\(withDaysSinceWorn,\s*\{\s*nowMs,\s*limit:\s*12\s*\}\)/);
    assert.match(clientSrc, /from '\.\.\/\.\.\/shared\/wardrobeSleeperMetrics\.js';/);
    assert.match(clientSrc, /computeDaysUnworn\(item\)/);
    assert.match(clientSrc, /selectSleepingGarments\(garments,\s*\{\s*limit:\s*8\s*\}\)/);
  });
});
