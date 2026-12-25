import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import {
  buildDemoOutfitItemsMap,
  deleteDemoCalendarLog,
  hasDemoOutfitOnlyWearLogs,
  hasUnresolvedWearCounts,
  isGarmentWearCountUnresolved,
  saveDemoCalendarLog,
  withDemoWearLogs,
} from '../../src/services/demoCalendarStore.ts';

const store = new Map<string, string>();
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
  });
});

afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

const entry = (status: string, closet_owner: string, item_ids: number[]) =>
  saveDemoCalendarLog({
    closet_owner,
    worn_date: '2026-12-24',
    outfit_id: null,
    status,
    item_ids,
    weather_summary: '',
    temp_c: null,
    note: '',
  });

test('statistics count garments the visitor recorded as worn in this browser', () => {
  const garments = [
    { id: 1, wear_count: 0 },
    { id: 2, wear_count: 3 },
    { id: 3, wear_count: 0 },
    { id: 4, wear_count: 0 },
  ];
  entry('worn', 'sample', [1, 2, 2]);
  entry('planned', 'sample', [3]);
  entry('worn', 'someone-else', [4]);

  const counted = withDemoWearLogs(garments, 'sample');
  assert.deepEqual(
    counted.map((garment) => garment.wear_count),
    [1, 4, 0, 0]
  );
  assert.equal(garments[0].wear_count, 0);
});

test('saveDemoCalendarLog returns null when browser storage cannot write or is unavailable', () => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    },
  });
  assert.equal(entry('worn', 'sample', [1]), null);

  delete (globalThis as { localStorage?: unknown }).localStorage;
  assert.equal(entry('worn', 'sample', [1]), null);
});

test('saveDemoCalendarLog returns the stored row and stores resolved item_ids with outfit_id', () => {
  const saved = saveDemoCalendarLog({
    closet_owner: 'sample',
    worn_date: '2026-12-24',
    outfit_id: 501,
    status: 'worn',
    item_ids: [10, 20],
    weather_summary: '',
    temp_c: null,
    note: '',
  });
  assert.ok(saved);
  assert.equal(saved.outfit_id, 501);
  assert.deepEqual(saved.item_ids, [10, 20]);
});

test('withDemoWearLogs counts outfit-only legacy logs when an outfit lookup is provided', () => {
  const garments = [
    { id: 1, wear_count: 0 },
    { id: 2, wear_count: 1 },
    { id: 3, wear_count: 0 },
    { id: 4, wear_count: 0 },
  ];
  saveDemoCalendarLog({
    closet_owner: 'sample',
    worn_date: '2026-12-20',
    outfit_id: 101,
    status: 'worn',
    item_ids: [],
    weather_summary: '',
    temp_c: null,
    note: '',
  });
  saveDemoCalendarLog({
    closet_owner: 'sample',
    worn_date: '2026-12-21',
    outfit_id: 101,
    status: 'worn',
    item_ids: [1],
    weather_summary: '',
    temp_c: null,
    note: '',
  });
  saveDemoCalendarLog({
    closet_owner: 'sample',
    worn_date: '2026-12-22',
    outfit_id: 102,
    status: 'planned',
    item_ids: [],
    weather_summary: '',
    temp_c: null,
    note: '',
  });
  saveDemoCalendarLog({
    closet_owner: 'sample',
    worn_date: '2026-12-23',
    outfit_id: 999,
    status: 'worn',
    item_ids: [],
    weather_summary: '',
    temp_c: null,
    note: '',
  });

  // Without lookup, outfit-only rows are ignored.
  assert.deepEqual(
    withDemoWearLogs(garments, 'sample').map((g) => g.wear_count),
    [1, 1, 0, 0]
  );

  // With Map lookup built from outfits, outfit-only worn rows are counted and rows with item_ids are not double-counted.
  const outfitMap = buildDemoOutfitItemsMap([
    { id: 101, item_ids: [1, 2, 2] },
    { id: 102, item_ids: [3] },
  ]);
  assert.deepEqual(
    withDemoWearLogs(garments, 'sample', outfitMap).map((g) => g.wear_count),
    [2, 2, 0, 0]
  );

  // Plain object lookup is also supported.
  assert.deepEqual(
    withDemoWearLogs(garments, 'sample', { 101: [1, 4], 102: [3] }).map((g) => g.wear_count),
    [2, 1, 0, 1]
  );
});

test('deleteDemoCalendarLog returns true on success and false when storage cannot write or is unavailable', () => {
  const saved = entry('worn', 'sample', [1, 2]);
  assert.ok(saved);
  assert.equal(deleteDemoCalendarLog(saved.id), true);
  assert.deepEqual(
    withDemoWearLogs(
      [
        { id: 1, wear_count: 0 },
        { id: 2, wear_count: 0 },
      ],
      'sample'
    ).map((g) => g.wear_count),
    [0, 0]
  );

  const kept = entry('worn', 'sample', [1]);
  assert.ok(kept);
  const previousRaw = store.get('ainventory_demo_calendar_v1') ?? null;

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => previousRaw,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    },
  });
  assert.equal(deleteDemoCalendarLog(kept.id), false);

  delete (globalThis as { localStorage?: unknown }).localStorage;
  assert.equal(deleteDemoCalendarLog(kept.id), false);
});

test('hasDemoOutfitOnlyWearLogs detects legacy worn outfit-only logs per closet', () => {
  assert.equal(hasDemoOutfitOnlyWearLogs('sample'), false);

  // Planned outfit-only log does not affect wear utilization.
  saveDemoCalendarLog({
    closet_owner: 'sample',
    worn_date: '2026-12-20',
    outfit_id: 101,
    status: 'planned',
    item_ids: [],
    weather_summary: '',
    temp_c: null,
    note: '',
  });
  assert.equal(hasDemoOutfitOnlyWearLogs('sample'), false);

  // Worn log with direct item_ids does not depend on outfits lookup.
  saveDemoCalendarLog({
    closet_owner: 'sample',
    worn_date: '2026-12-21',
    outfit_id: 101,
    status: 'worn',
    item_ids: [1, 2],
    weather_summary: '',
    temp_c: null,
    note: '',
  });
  assert.equal(hasDemoOutfitOnlyWearLogs('sample'), false);

  // Worn outfit-only log in another closet does not affect 'sample'.
  saveDemoCalendarLog({
    closet_owner: 'other',
    worn_date: '2026-12-22',
    outfit_id: 102,
    status: 'worn',
    item_ids: [],
    weather_summary: '',
    temp_c: null,
    note: '',
  });
  assert.equal(hasDemoOutfitOnlyWearLogs('sample'), false);
  assert.equal(hasDemoOutfitOnlyWearLogs('other'), true);

  // Worn log with only invalid item_ids (0) and a positive outfit_id counts as outfit-only.
  saveDemoCalendarLog({
    closet_owner: 'sample',
    worn_date: '2026-12-23',
    outfit_id: 103,
    status: 'worn',
    item_ids: [0],
    weather_summary: '',
    temp_c: null,
    note: '',
  });
  assert.equal(hasDemoOutfitOnlyWearLogs('sample'), true);

  // Unavailable storage fails closed to false.
  delete (globalThis as { localStorage?: unknown }).localStorage;
  assert.equal(hasDemoOutfitOnlyWearLogs('sample'), false);
});

test('withDemoWearLogs marks garments unresolved when outfit-only worn logs lack an outfit lookup', () => {
  const cases: Array<{
    name: string;
    logs: Array<{ status: string; outfit_id: number | null; item_ids: number[] }>;
    lookup: Map<number, number[]> | Record<number, number[]> | null | undefined;
    expectedUnresolved: boolean;
    expectedWears: number[];
  }> = [
    {
      name: 'outfit-only worn log with null lookup flags all garments',
      logs: [{ status: 'worn', outfit_id: 101, item_ids: [] }],
      lookup: null,
      expectedUnresolved: true,
      expectedWears: [0, 2],
    },
    {
      name: 'outfit-only worn log + direct worn log keeps direct increment and flags all',
      logs: [
        { status: 'worn', outfit_id: 101, item_ids: [] },
        { status: 'worn', outfit_id: null, item_ids: [1] },
      ],
      lookup: undefined,
      expectedUnresolved: true,
      expectedWears: [1, 2],
    },
    {
      name: 'outfit-only worn log with empty outfit map marks counts unresolved',
      logs: [{ status: 'worn', outfit_id: 101, item_ids: [] }],
      lookup: new Map(),
      expectedUnresolved: true,
      expectedWears: [0, 2],
    },
    {
      name: 'outfit-only worn log referencing a deleted outfit marks counts unresolved',
      logs: [
        { status: 'worn', outfit_id: 101, item_ids: [] },
        { status: 'worn', outfit_id: 999, item_ids: [] },
      ],
      lookup: new Map([[101, [1]]]),
      expectedUnresolved: true,
      expectedWears: [1, 2],
    },
    {
      name: 'outfit-only worn log with deleted outfit in object lookup marks counts unresolved',
      logs: [{ status: 'worn', outfit_id: 999, item_ids: [] }],
      lookup: { 101: [1] },
      expectedUnresolved: true,
      expectedWears: [0, 2],
    },
    {
      name: 'outfit-only worn log for existing outfit with empty item list stays resolved',
      logs: [{ status: 'worn', outfit_id: 101, item_ids: [] }],
      lookup: new Map([[101, []]]),
      expectedUnresolved: false,
      expectedWears: [0, 2],
    },
    {
      name: 'outfit-only worn log with outfit map resolves counts',
      logs: [{ status: 'worn', outfit_id: 101, item_ids: [] }],
      lookup: new Map([[101, [1]]]),
      expectedUnresolved: false,
      expectedWears: [1, 2],
    },
    {
      name: 'planned outfit-only log with null lookup is resolved',
      logs: [{ status: 'planned', outfit_id: 101, item_ids: [] }],
      lookup: null,
      expectedUnresolved: false,
      expectedWears: [0, 2],
    },
    {
      name: 'direct worn log with null lookup is resolved',
      logs: [{ status: 'worn', outfit_id: 101, item_ids: [1] }],
      lookup: null,
      expectedUnresolved: false,
      expectedWears: [1, 2],
    },
  ];

  for (const tc of cases) {
    store.clear();
    const garments = [
      { id: 1, wear_count: 0 },
      { id: 2, wear_count: 2 },
    ];
    for (const log of tc.logs) {
      saveDemoCalendarLog({
        closet_owner: 'sample',
        worn_date: '2026-12-20',
        outfit_id: log.outfit_id,
        status: log.status,
        item_ids: log.item_ids,
        weather_summary: '',
        temp_c: null,
        note: '',
      });
    }
    const result = withDemoWearLogs(garments, 'sample', tc.lookup);
    assert.equal(hasUnresolvedWearCounts(result), tc.expectedUnresolved, tc.name);
    for (const g of result) {
      assert.equal(isGarmentWearCountUnresolved(g), tc.expectedUnresolved, tc.name);
    }
    assert.deepEqual(
      result.map((g) => g.wear_count),
      tc.expectedWears,
      tc.name
    );
  }
});
