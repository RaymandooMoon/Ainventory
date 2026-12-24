import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  deleteDemoCalendarLogIfMatch,
  listDemoCalendarLogs,
  saveDemoCalendarLog,
} from '../../src/services/demoCalendarStore.ts';
import { ApiError, apiFetch } from '../../src/utils/api.ts';
import {
  applyOptimisticLocalMutation,
  enqueueOfflineMutation,
  getQueuedMutationCount,
  isOnlineOnlyCalendarRequest,
  readCachedResponse,
} from '../../src/utils/offlineSync.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('Morning online-only calendar rules & demo store conditional delete', () => {
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const origFetch = globalThis.fetch;
  let storage: Storage;

  function setNavigatorOnline(onLine: boolean) {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine },
      configurable: true,
    });
  }

  beforeEach(() => {
    storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
    });
    setNavigatorOnline(true);
  });

  afterEach(() => {
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
    if (origLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', origLocalStorageDesc);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    globalThis.fetch = origFetch;
  });

  it('identifies online-only conditional calendar requests accurately', () => {
    assert.equal(
      isOnlineOnlyCalendarRequest('/calendar', 'POST', JSON.stringify({ only_if_no_worn_log: true })),
      true
    );
    assert.equal(
      isOnlineOnlyCalendarRequest('/calendar?closet=sample', 'POST', { only_if_no_worn_log: true }),
      true
    );
    assert.equal(
      isOnlineOnlyCalendarRequest('/calendar', 'POST', JSON.stringify({ only_if_no_worn_log: false })),
      false
    );
    assert.equal(
      isOnlineOnlyCalendarRequest('/calendar', 'POST', JSON.stringify({ status: 'worn' })),
      false
    );
    assert.equal(
      isOnlineOnlyCalendarRequest('/calendar/42', 'DELETE', JSON.stringify({ expect: { note: 'a' } })),
      true
    );
    assert.equal(
      isOnlineOnlyCalendarRequest('/calendar/42', 'DELETE', { expect: {} }),
      true
    );
    assert.equal(isOnlineOnlyCalendarRequest('/calendar/42', 'DELETE', undefined), false);
    assert.equal(
      isOnlineOnlyCalendarRequest('/calendar/42', 'DELETE', JSON.stringify({ expect: null })),
      false
    );
  });

  it('rejects conditional calendar mutations in offlineSync helpers without queueing', async () => {
    await assert.rejects(
      enqueueOfflineMutation({
        path: '/calendar',
        method: 'POST',
        body: { worn_date: '2026-12-24', only_if_no_worn_log: true },
      }),
      /연결된 뒤에 기록할 수 있어요\./
    );
    await assert.rejects(
      enqueueOfflineMutation({
        path: '/calendar/12',
        method: 'DELETE',
        body: { expect: { worn_date: '2026-12-24' } },
      }),
      /연결된 뒤에 기록할 수 있어요\./
    );
    await assert.rejects(
      applyOptimisticLocalMutation(
        '/calendar',
        'POST',
        { closet_owner: 'mine', worn_date: '2026-12-24', only_if_no_worn_log: true },
        true
      ),
      /연결된 뒤에 기록할 수 있어요\./
    );
    await assert.rejects(
      applyOptimisticLocalMutation(
        '/calendar/12',
        'DELETE',
        { expect: { worn_date: '2026-12-24' } },
        false
      ),
      /연결된 뒤에 기록할 수 있어요\./
    );
    assert.equal(await getQueuedMutationCount(), 0);
    assert.equal(await readCachedResponse('/calendar?closet=mine'), null);
  });

  it('throws ApiError without queueing or standalone fallback when offline', async () => {
    setNavigatorOnline(false);
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      throw new Error('should not be called');
    }) as typeof fetch;

    await assert.rejects(
      apiFetch('/calendar', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: 'mine',
          worn_date: '2026-12-24',
          item_ids: [1],
          status: 'worn',
          only_if_no_worn_log: true,
        }),
      }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.message, '연결된 뒤에 기록할 수 있어요.');
        assert.equal(err.isBackendUnavailable, true);
        return true;
      }
    );

    await assert.rejects(
      apiFetch('/calendar/12', {
        method: 'DELETE',
        body: JSON.stringify({
          expect: {
            worn_date: '2026-12-24',
            status: 'worn',
            item_ids: [1],
            outfit_id: null,
            note: '아침 코디',
            weather_summary: '맑음',
            temp_c: 4,
          },
        }),
      }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.message, '연결된 뒤에 기록할 수 있어요.');
        assert.equal(err.isBackendUnavailable, true);
        return true;
      }
    );

    assert.equal(fetchCalled, false);
    assert.equal(await getQueuedMutationCount(), 0);
  });

  it('throws ApiError without queueing or faking when backend is unreachable or in sampleDemo mode', async () => {
    storage.setItem('ainventory_sample_demo_mode', '1');
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await assert.rejects(
      apiFetch('/calendar', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: 'sample',
          worn_date: '2026-12-24',
          item_ids: [1],
          status: 'worn',
          only_if_no_worn_log: true,
        }),
      }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.message, '연결된 뒤에 기록할 수 있어요.');
        assert.equal(err.isBackendUnavailable, true);
        return true;
      }
    );

    await assert.rejects(
      apiFetch('/calendar/99', {
        method: 'DELETE',
        body: JSON.stringify({
          expect: {
            worn_date: '2026-12-24',
            status: 'worn',
            item_ids: [1],
            outfit_id: null,
            note: '아침 코디',
            weather_summary: '맑음',
            temp_c: 4,
          },
        }),
      }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.message, '연결된 뒤에 기록할 수 있어요.');
        assert.equal(err.isBackendUnavailable, true);
        return true;
      }
    );

    // Non-JSON 503 gateway response also maps to offline ApiError
    globalThis.fetch = (async () =>
      new Response('<html>503</html>', {
        status: 503,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;

    await assert.rejects(
      apiFetch('/calendar/99', {
        method: 'DELETE',
        body: JSON.stringify({
          expect: {
            worn_date: '2026-12-24',
            status: 'worn',
            item_ids: [1],
            outfit_id: null,
            note: '아침 코디',
            weather_summary: '맑음',
            temp_c: 4,
          },
        }),
      }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.message, '연결된 뒤에 기록할 수 있어요.');
        assert.equal(err.isBackendUnavailable, true);
        return true;
      }
    );

    assert.equal(await getQueuedMutationCount(), 0);
  });

  it('propagates 409 JSON conflict errors unchanged for conditional calendar calls', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, error: 'LOG_CHANGED' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      apiFetch('/calendar/99', {
        method: 'DELETE',
        body: JSON.stringify({
          expect: {
            worn_date: '2026-12-24',
            status: 'worn',
            item_ids: [1],
            outfit_id: null,
            note: '아침 코디',
            weather_summary: '맑음',
            temp_c: 4,
          },
        }),
      }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 409);
        assert.equal(err.data?.error, 'LOG_CHANGED');
        return true;
      }
    );
  });

  it('deleteDemoCalendarLogIfMatch compares all normalized fields before deleting synchronously', () => {
    const saved = saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-24',
      outfit_id: null,
      status: 'worn',
      item_ids: [2, 1],
      weather_summary: '구름 조금',
      temp_c: 4,
      note: '아침 코디',
    });
    assert.ok(saved);

    const expect = {
      worn_date: '2026-12-24',
      status: 'worn',
      item_ids: [2, 1],
      outfit_id: null,
      note: '아침 코디',
      weather_summary: '구름 조금',
      temp_c: 4,
    };

    assert.equal(deleteDemoCalendarLogIfMatch(saved.id, { ...expect, note: '변경됨' }), 'changed');
    assert.equal(deleteDemoCalendarLogIfMatch(saved.id, { ...expect, weather_summary: '비' }), 'changed');
    assert.equal(deleteDemoCalendarLogIfMatch(saved.id, { ...expect, temp_c: 9 }), 'changed');
    assert.equal(deleteDemoCalendarLogIfMatch(saved.id, { ...expect, temp_c: null }), 'changed');
    assert.equal(deleteDemoCalendarLogIfMatch(saved.id, { ...expect, item_ids: [1, 3] }), 'changed');
    assert.equal(deleteDemoCalendarLogIfMatch(saved.id, { ...expect, outfit_id: 7 }), 'changed');
    assert.equal(deleteDemoCalendarLogIfMatch(saved.id, { ...expect, worn_date: '2026-12-25' }), 'changed');
    assert.equal(deleteDemoCalendarLogIfMatch(saved.id, { ...expect, status: 'planned' }), 'changed');
    assert.equal(listDemoCalendarLogs('sample').length, 1);

    assert.equal(deleteDemoCalendarLogIfMatch(saved.id - 1, expect), 'not_found');

    assert.equal(
      deleteDemoCalendarLogIfMatch(saved.id, {
        ...expect,
        worn_date: '2026-12-24T08:00:00Z',
        item_ids: [1, 2, 1],
        note: '  아침 코디  ',
        weather_summary: '  구름 조금  ',
      }),
      'deleted'
    );
    assert.equal(listDemoCalendarLogs('sample').length, 0);
  });
});
