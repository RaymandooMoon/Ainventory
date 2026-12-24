import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  deleteDemoCalendarLog,
  listDemoCalendarLogs,
  saveDemoCalendarLog,
} from '../../src/services/demoCalendarStore.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('demoCalendarStore generated ids', () => {
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalStorageDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('never reuses a negative safe-integer id after deleting logs', () => {
    const seen = new Set<number>();

    for (let i = 0; i < 200; i += 1) {
      const saved = saveDemoCalendarLog({
        closet_owner: 'sample',
        worn_date: '2026-12-24',
        outfit_id: null,
        status: 'worn',
        item_ids: [1, 2],
        weather_summary: '맑음',
        temp_c: 4,
        note: `코디 ${i}`,
      });
      assert.ok(saved, 'expected saveDemoCalendarLog to return saved row');
      assert.equal(saved.id < 0, true);
      assert.equal(Number.isSafeInteger(saved.id), true);
      assert.equal(seen.has(saved.id), false, `id ${saved.id} was reused`);
      seen.add(saved.id);

      const deleted = deleteDemoCalendarLog(saved.id);
      assert.equal(deleted, true);
      assert.equal(listDemoCalendarLogs('sample').length, 0);
    }
  });

  it('assigns distinct negative ids when saving multiple logs together', () => {
    const first = saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-24',
      outfit_id: null,
      status: 'worn',
      item_ids: [1],
      weather_summary: '',
      temp_c: null,
      note: '첫 기록',
    });
    const second = saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-24',
      outfit_id: null,
      status: 'worn',
      item_ids: [2],
      weather_summary: '',
      temp_c: null,
      note: '둘째 기록',
    });
    assert.ok(first && second);
    assert.equal(first.id < 0 && second.id < 0, true);
    assert.equal(Number.isSafeInteger(first.id) && Number.isSafeInteger(second.id), true);
    assert.notEqual(first.id, second.id);
  });
});
