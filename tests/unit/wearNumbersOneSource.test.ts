import assert from 'node:assert/strict';
import test from 'node:test';
import { averageCostPerWear, costPerWear } from '../../src/shared/costPerWear.js';
import {
  buildDemoOutfitItemsMap,
  deleteDemoCalendarLog,
  saveDemoCalendarLog,
  withDemoWearLogs,
} from '../../src/services/demoCalendarStore.ts';
import { computeItemTier } from '../../src/utils/api.ts';
import { handleStandaloneApiFallback } from '../../src/utils/standaloneFallback.ts';

type MemoryStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
};

type TestGarment = {
  id: number;
  wear_count: number;
  price: number;
  cpw: number | null;
  last_worn_date: string | null;
};

function createMemoryStorage(): MemoryStorage {
  const map = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    get length(): number {
      return map.size;
    },
    key(index: number): string | null {
      return Array.from(map.keys())[index] ?? null;
    },
  };
}

async function withMemoryLocalStorage<T>(fn: () => T | Promise<T>): Promise<T> {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createMemoryStorage(),
  });
  try {
    return await fn();
  } finally {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }
}

test('costPerWear returns rounded value only when price > 0 and wearCount > 0', () => {
  assert.equal(costPerWear(100000, 3), 33333);
  assert.equal(costPerWear(100000, 4), 25000);
  assert.equal(costPerWear('80000', '2'), 40000);

  assert.equal(costPerWear(100000, 0), null);
  assert.equal(costPerWear(100000, -2), null);
  assert.equal(costPerWear(0, 5), null);
  assert.equal(costPerWear(-1000, 5), null);
  assert.equal(costPerWear(null, 5), null);
  assert.equal(costPerWear(100000, null), null);
  assert.equal(costPerWear(undefined, 2), null);
  assert.equal(costPerWear(100000, undefined), null);
  assert.equal(costPerWear('', 2), null);
  assert.equal(costPerWear(Number.NaN, 2), null);
  assert.equal(costPerWear(100000, Number.POSITIVE_INFINITY), null);
  assert.equal(costPerWear(true as unknown as number, true as unknown as number), null);
});

test('averageCostPerWear averages per-garment cost per wear and rounds once at the end', () => {
  // Differs from totalValue / totalWears (200000 / 15 = 13333)
  assert.deepEqual(
    averageCostPerWear([
      { price: 100000, wear_count: 10 },
      { price: 100000, wear_count: 0 },
      { price: 0, wear_count: 5 },
    ]),
    { average: 10000, count: 1 }
  );

  // Two-garment mean rounded once at the end (1.5 + 2.5 -> 2, not 3)
  assert.deepEqual(
    averageCostPerWear([
      { price: 3, wear_count: 2 },
      { price: 5, wear_count: 2 },
    ]),
    { average: 2, count: 2 }
  );

  assert.deepEqual(averageCostPerWear([]), { average: 0, count: 0 });
  assert.deepEqual(averageCostPerWear(null), { average: 0, count: 0 });
  assert.deepEqual(averageCostPerWear(undefined), { average: 0, count: 0 });
  assert.deepEqual(
    averageCostPerWear('not-an-array' as unknown as []),
    { average: 0, count: 0 }
  );
  assert.deepEqual(
    averageCostPerWear([
      null,
      undefined,
      { price: -10000, wear_count: 2 },
      { price: 10000, wear_count: -2 },
      { price: Number.NaN, wear_count: 2 },
      { price: 10000, wear_count: Number.POSITIVE_INFINITY },
      { price: true, wear_count: 2 },
      { price: 10000, wear_count: true },
    ]),
    { average: 0, count: 0 }
  );
});

test('computeItemTier grants no CPW bonus for 0 wears or zero price', () => {
  assert.equal(computeItemTier({ price: 5000, wear_count: 0 }).score, 52);
  assert.equal(computeItemTier({ price: 0, wear_count: 0 }).score, 52);
  assert.equal(computeItemTier({ price: 40000, wear_count: 2 }).score, 52);
  assert.equal(computeItemTier({ price: 30000, wear_count: 2 }).score, 60);
  assert.equal(computeItemTier({ price: 18000, wear_count: 2 }).score, 66);
});

test('withDemoWearLogs updates count, newest worn date, and cpw; ignores planned; restores on delete', async () => {
  await withMemoryLocalStorage(() => {
    const base: TestGarment[] = [
      { id: 1, wear_count: 0, price: 100000, cpw: null, last_worn_date: null },
      { id: 2, wear_count: 1, price: 50000, cpw: 50000, last_worn_date: '2026-12-10' },
      { id: 3, wear_count: 0, price: 0, cpw: null, last_worn_date: null },
    ];

    const newerWorn = saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-22',
      outfit_id: null,
      status: 'worn',
      item_ids: [1],
      weather_summary: '',
      temp_c: null,
      note: '',
    });
    const olderWorn = saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-18',
      outfit_id: null,
      status: 'worn',
      item_ids: [1],
      weather_summary: '',
      temp_c: null,
      note: '',
    });
    saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-30',
      outfit_id: null,
      status: 'planned',
      item_ids: [1, 2],
      weather_summary: '',
      temp_c: null,
      note: '',
    });
    assert.ok(newerWorn);
    assert.ok(olderWorn);

    const merged = withDemoWearLogs(base, 'sample');
    assert.equal(merged[0].wear_count, 2);
    assert.equal(merged[0].last_worn_date, '2026-12-22');
    assert.equal(merged[0].cpw, 50000);
    // Planned entry does not change count, date, or cpw.
    assert.equal(merged[1].wear_count, 1);
    assert.equal(merged[1].last_worn_date, '2026-12-10');
    assert.equal(merged[1].cpw, 50000);
    assert.equal(merged[2].wear_count, 0);
    assert.equal(merged[2].last_worn_date, null);
    assert.equal(merged[2].cpw, null);

    // Removing the newer worn log reverts count, cpw, and last_worn_date to the remaining log.
    assert.equal(deleteDemoCalendarLog(newerWorn.id), true);
    const afterDeleteNewer = withDemoWearLogs(base, 'sample');
    assert.equal(afterDeleteNewer[0].wear_count, 1);
    assert.equal(afterDeleteNewer[0].last_worn_date, '2026-12-18');
    assert.equal(afterDeleteNewer[0].cpw, 100000);

    // Removing the last worn log returns the garment to its base state.
    assert.equal(deleteDemoCalendarLog(olderWorn.id), true);
    const afterDeleteAll = withDemoWearLogs(base, 'sample');
    assert.equal(afterDeleteAll[0].wear_count, 0);
    assert.equal(afterDeleteAll[0].last_worn_date, null);
    assert.equal(afterDeleteAll[0].cpw, null);

    // Legacy outfit-only worn log resolves via outfitItemsById and keeps cpw null when price is 0.
    const outfitLog = saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-24',
      outfit_id: 77,
      status: 'worn',
      item_ids: [],
      weather_summary: '',
      temp_c: null,
      note: '',
    });
    assert.ok(outfitLog);
    const outfitMap = buildDemoOutfitItemsMap([{ id: 77, item_ids: [2, 3] }]);
    const withOutfit = withDemoWearLogs(base, 'sample', outfitMap);
    assert.equal(withOutfit[1].wear_count, 2);
    assert.equal(withOutfit[1].last_worn_date, '2026-12-24');
    assert.equal(withOutfit[1].cpw, 25000);
    assert.equal(withOutfit[2].wear_count, 1);
    assert.equal(withOutfit[2].last_worn_date, '2026-12-24');
    assert.equal(withOutfit[2].cpw, null);
    assert.equal(deleteDemoCalendarLog(outfitLog.id), true);

    // An older worn log does not overwrite a newer base last_worn_date.
    saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-05',
      outfit_id: null,
      status: 'worn',
      item_ids: [2],
      weather_summary: '',
      temp_c: null,
      note: '',
    });
    const withOlderLog = withDemoWearLogs(base, 'sample');
    assert.equal(withOlderLog[1].wear_count, 2);
    assert.equal(withOlderLog[1].last_worn_date, '2026-12-10');
    assert.equal(withOlderLog[1].cpw, 25000);
  });
});

test('standalone POST /garments and GET /analytics cpwRanking exclude items without cpw', async () => {
  await withMemoryLocalStorage(async () => {
    const closetOwner = 'wear_test_closet';
    const createdUnworn = (await handleStandaloneApiFallback('/garments', {
      method: 'POST',
      body: JSON.stringify({
        closet_owner: closetOwner,
        name: 'Cheap Unworn',
        category: 'top',
        price: 10000,
        wear_count: 0,
      }),
    })) as { garment: { cpw: number | null } };
    assert.equal(createdUnworn.garment.cpw, null);

    const createdWornPricey = (await handleStandaloneApiFallback('/garments', {
      method: 'POST',
      body: JSON.stringify({
        closet_owner: closetOwner,
        name: 'Worn Pricey',
        category: 'top',
        price: 100000,
        wear_count: 1,
      }),
    })) as { garment: { cpw: number | null } };
    assert.equal(createdWornPricey.garment.cpw, 100000);

    const createdWornValue = (await handleStandaloneApiFallback('/garments', {
      method: 'POST',
      body: JSON.stringify({
        closet_owner: closetOwner,
        name: 'Worn Value',
        category: 'top',
        price: 90000,
        wear_count: 3,
      }),
    })) as { garment: { cpw: number | null } };
    assert.equal(createdWornValue.garment.cpw, 30000);

    const createdFreeWorn = (await handleStandaloneApiFallback('/garments', {
      method: 'POST',
      body: JSON.stringify({
        closet_owner: closetOwner,
        name: 'Free Worn',
        category: 'top',
        price: 0,
        wear_count: 5,
      }),
    })) as { garment: { cpw: number | null } };
    assert.equal(createdFreeWorn.garment.cpw, null);

    const analytics = (await handleStandaloneApiFallback(
      `/analytics?closet=${encodeURIComponent(closetOwner)}`
    )) as {
      avgCpw: number;
      cpwRanking: Array<{ name: string; wear_count: number; cpw: number | null }>;
      bestValueItems: Array<{ name: string; wear_count: number; cpw: number | null }>;
    };
    const garmentsRes = (await handleStandaloneApiFallback(
      `/garments?closet=${encodeURIComponent(closetOwner)}`
    )) as {
      garments: Array<{ price?: unknown; wear_count?: unknown }>;
    };
    assert.equal(analytics.avgCpw, averageCostPerWear(garmentsRes.garments).average);
    assert.equal(analytics.avgCpw, 65000);

    assert.deepEqual(
      analytics.cpwRanking.map((item) => item.name),
      ['Worn Value', 'Worn Pricey']
    );
    assert.deepEqual(
      analytics.cpwRanking.map((item) => item.cpw),
      [30000, 100000]
    );
    assert.deepEqual(
      analytics.bestValueItems.map((item) => item.name),
      ['Worn Value', 'Worn Pricey']
    );
  });
});
