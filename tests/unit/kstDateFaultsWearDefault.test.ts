import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { resolveDefaultWornDate } from '../../src/shared/calendarDateRules.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const BOUNDARY_CASES = [
  {
    label: '2026-12-31 23:59 KST',
    iso: '2026-12-31T14:59:00.000Z',
    expectedDefault: '2026-12-31',
  },
  {
    label: '2027-01-01 00:00 KST',
    iso: '2026-12-31T15:00:00.000Z',
    expectedDefault: '2027-01-01',
  },
  {
    label: '2027-01-01 08:59 KST',
    iso: '2026-12-31T23:59:00.000Z',
    expectedDefault: '2027-01-01',
  },
  {
    label: '2027-01-01 09:00 KST',
    iso: '2027-01-01T00:00:00.000Z',
    expectedDefault: '2027-01-01',
  },
] as const;

describe('default wear date in KST across year boundary', () => {
  it('defaults omitted or blank worn_date to KST today and preserves explicit dates', () => {
    for (const tc of BOUNDARY_CASES) {
      const nowMs = Date.parse(tc.iso);
      assert.equal(resolveDefaultWornDate(undefined, nowMs), tc.expectedDefault, `undefined ${tc.label}`);
      assert.equal(resolveDefaultWornDate(null, nowMs), tc.expectedDefault, `null ${tc.label}`);
      assert.equal(resolveDefaultWornDate('', nowMs), tc.expectedDefault, `empty ${tc.label}`);
      assert.equal(resolveDefaultWornDate('   ', nowMs), tc.expectedDefault, `blank ${tc.label}`);

      assert.equal(resolveDefaultWornDate('2026-12-25', nowMs), '2026-12-25', `past ${tc.label}`);
      assert.equal(resolveDefaultWornDate(' 2026-12-31 ', nowMs), '2026-12-31', `trim ${tc.label}`);
      assert.equal(resolveDefaultWornDate('2027-01-05', nowMs), '2027-01-05', `future ${tc.label}`);
      assert.equal(resolveDefaultWornDate('2026-02-30', nowMs), '2026-02-30', `invalid kept ${tc.label}`);
    }
  });

  it('uses KST today via Date.now regardless of process TZ', () => {
    const moduleUrl = pathToFileURL(
      path.join(REPO_ROOT, 'src/shared/calendarDateRules.js')
    ).href;
    const script = `
      const mod = await import(process.env.TARGET_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const originalNow = Date.now;
      try {
        const rows = isos.map((iso) => {
          Date.now = () => Date.parse(iso);
          return {
            omitted: mod.resolveDefaultWornDate(undefined),
            blank: mod.resolveDefaultWornDate('  '),
            explicit: mod.resolveDefaultWornDate('2026-12-31'),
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
        },
        encoding: 'utf8',
      });
      const rows = JSON.parse(raw) as Array<{
        omitted: string;
        blank: string;
        explicit: string;
      }>;
      assert.equal(rows.length, BOUNDARY_CASES.length);
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        const tc = BOUNDARY_CASES[i];
        assert.equal(rows[i].omitted, tc.expectedDefault, `${tz} omitted at ${tc.label}`);
        assert.equal(rows[i].blank, tc.expectedDefault, `${tz} blank at ${tc.label}`);
        assert.equal(rows[i].explicit, '2026-12-31', `${tz} explicit at ${tc.label}`);
      }
    }
  });

  it('uses resolveDefaultWornDate in POST /calendar without UTC today fallback', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'server/routes/calendarRoutes.js'),
      'utf8'
    );
    const postStart = src.indexOf('router.post(');
    const patchStart = src.indexOf('router.patch(', postStart);
    assert.ok(postStart > 0 && patchStart > postStart);
    const postBody = src.slice(postStart, patchStart);

    assert.match(src, /resolveDefaultWornDate,\s*\n\} from '\.\.\/\.\.\/src\/shared\/calendarDateRules\.js';/);
    assert.match(postBody, /const cleanDate = resolveDefaultWornDate\(worn_date\);/);
    assert.equal(postBody.includes('new Date().toISOString().slice(0, 10)'), false);
  });
});
