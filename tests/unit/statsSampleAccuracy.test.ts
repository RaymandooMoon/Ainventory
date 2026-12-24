import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  countEffectiveCalendarLogs,
  saveDemoCalendarLog,
} from '../../src/services/demoCalendarStore.ts';
import {
  computeDaysUnworn,
  selectSleepingGarments,
} from '../../src/shared/wardrobeSleeperMetrics.js';
import { aggregateColorSpectrumSwatches } from '../../src/utils/statsColorSpectrum.ts';

const ROOT = path.resolve(process.cwd());

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

describe('Step 3 stats calendar count, 45d+ sleepers, and color spectrum swatches', () => {
  const g = globalThis as unknown as { localStorage?: Storage };
  let previousStorage: Storage | undefined;

  beforeEach(() => {
    previousStorage = g.localStorage;
    g.localStorage = createMemoryStorage();
  });

  afterEach(() => {
    g.localStorage = previousStorage;
  });

  it('counts browser demoCalendarStore logs for sample accounts while leaving real members unchanged', () => {
    saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-20',
      outfit_id: null,
      status: 'worn',
      item_ids: [1, 2],
      weather_summary: 'Clear',
      temp_c: 5,
      note: '',
    });
    saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-21',
      outfit_id: null,
      status: 'worn',
      item_ids: [3],
      weather_summary: 'Cloudy',
      temp_c: 4,
      note: '',
    });

    assert.equal(
      countEffectiveCalendarLogs({
        isSiteDemo: true,
        isSampleDemo: false,
        closetOwner: 'sample',
        serverLogCount: 0,
      }),
      2
    );
    assert.equal(
      countEffectiveCalendarLogs({
        isSiteDemo: false,
        isSampleDemo: true,
        closetOwner: 'sample',
        serverLogCount: 1,
      }),
      3
    );
    assert.equal(
      countEffectiveCalendarLogs({
        isSiteDemo: false,
        isSampleDemo: false,
        closetOwner: 'member_1',
        serverLogCount: 5,
      }),
      5
    );

    const statsSrc = fs.readFileSync(path.join(ROOT, 'src/components/StatsView.jsx'), 'utf8');
    assert.ok(statsSrc.includes('countEffectiveCalendarLogs'));
    assert.ok(statsSrc.includes('isSiteDemoUser(user)'));
  });

  it('includes only items unworn for 45+ days and counts never-worn items from registration date', () => {
    const nowMs = Date.parse('2026-12-24T00:00:00Z');
    const garments = [
      { id: 1, name: 'Recent Worn', wear_count: 1, last_worn_date: '2026-12-10', created_at: '2025-01-01 00:00:00', status: 'active' },
      { id: 2, name: 'Exactly 44d', wear_count: 2, last_worn_date: '2026-11-10', created_at: '2025-01-01 00:00:00', status: 'active' },
      { id: 3, name: 'Exactly 45d', wear_count: 5, last_worn_date: '2026-11-09', created_at: '2025-01-01 00:00:00', status: 'active' },
      { id: 4, name: 'Never Worn New', wear_count: 0, last_worn_date: null, created_at: '2026-12-01 00:00:00', status: 'active' },
      { id: 5, name: 'Never Worn Old', wear_count: 0, last_worn_date: null, created_at: '2026-10-01 00:00:00', status: 'active' },
      { id: 6, name: 'No Dates', wear_count: 0, last_worn_date: null, created_at: null, status: 'active' },
      { id: 7, name: 'Donated Old', wear_count: 0, last_worn_date: null, created_at: '2026-01-01 00:00:00', status: 'donated' },
    ];

    assert.equal(computeDaysUnworn(garments[0], nowMs), 14);
    assert.equal(computeDaysUnworn(garments[1], nowMs), 44);
    assert.equal(computeDaysUnworn(garments[2], nowMs), 45);
    assert.equal(computeDaysUnworn(garments[3], nowMs), 23);
    assert.equal(computeDaysUnworn(garments[4], nowMs), 84);
    assert.equal(computeDaysUnworn(garments[5], nowMs), null);

    const sleepers = selectSleepingGarments(garments, { nowMs });
    assert.deepEqual(
      sleepers.map((gItem) => gItem.id),
      [5, 3]
    );
    assert.equal(sleepers[0].daysUnworn, 84);
    assert.equal(sleepers[1].daysUnworn, 45);

    const routeSrc = fs.readFileSync(
      path.join(ROOT, 'server/routes/wardrobeInsightsRoutes.js'),
      'utf8'
    );
    assert.ok(routeSrc.includes('selectSleepingGarments'));
    assert.equal(routeSrc.includes('g.wear_count <= 2 || g.daysUnworn >= 45'), false);

    const rankingSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/stats/StatsEditorialRankings.jsx'),
      'utf8'
    );
    assert.ok(rankingSrc.includes('selectSleepingGarments'));
    assert.equal(rankingSrc.includes('(Number(g.wear_count) || 0) <= 3'), false);
  });

  it('merges color spectrum into one swatch per color name using the most used shade', () => {
    const garments = [
      { color_name: '블랙', color_hex: '#141418' },
      { color_name: '블랙', color_hex: '#1D1D1F' },
      { color_name: 'Black', color_hex: '#1D1D1F' },
      { color_name: '블랙', color_hex: '#101015' },
      { color_name: '네이비', color_hex: '#1E2C47' },
      { color_name: '네이비', color_hex: '#223355' },
      { color_name: 'Navy', color_hex: '#223355' },
    ];

    const koSwatches = aggregateColorSpectrumSwatches(garments, 'ko');
    assert.equal(koSwatches.length, 2);
    assert.equal(koSwatches[0].name, '블랙');
    assert.equal(koSwatches[0].count, 4);
    assert.equal(koSwatches[0].hex, '#1D1D1F');
    assert.equal(koSwatches[1].name, '네이비');
    assert.equal(koSwatches[1].count, 3);
    assert.equal(koSwatches[1].hex, '#223355');

    const enSwatches = aggregateColorSpectrumSwatches(garments, 'en');
    assert.equal(enSwatches.length, 2);
    assert.equal(enSwatches[0].name, 'Black');
    assert.equal(enSwatches[0].hex, '#1D1D1F');
    assert.equal(enSwatches[1].name, 'Navy');
    assert.equal(enSwatches[1].hex, '#223355');
  });
});
