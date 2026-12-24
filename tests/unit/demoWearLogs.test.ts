import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { saveDemoCalendarLog, withDemoWearLogs } from '../../src/services/demoCalendarStore.ts';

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
