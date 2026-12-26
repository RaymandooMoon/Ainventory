import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import vm from 'node:vm';
import { ApiError } from '../../src/utils/api.ts';
import {
  CLOSET_ACCESS_LOST_STORAGE_PREFIX,
  clearStoredRealClosetKey,
  extractClosetKeyFromCacheKey,
  findLostClosetKeys,
  isCacheKeyForCloset,
  isClosetAccessLost,
  isClosetScopedCacheKey,
  isMixedOrUnscopedClosetCacheKey,
  listClosetCachePaths,
} from '../../src/utils/closetAccessLoss.ts';
import {
  captureOfflineAuthContext,
  enqueueOfflineMutation,
  getOfflineUserScope,
  getQueuedMutationCount,
  purgeAllLocalUserData,
  purgeClosetOfflineCache,
  purgeLostClosetsOfflineCache,
  readCachedResponse,
  setOfflineUserScope,
  writeCachedResponse,
} from '../../src/utils/offlineSync.ts';

interface FakeStoreSpec {
  keyPath: string;
  autoIncrement: boolean;
  nextId: number;
  rows: Map<IDBValidKey, Record<string, unknown>>;
}

interface FakeIdbHarness {
  factory: IDBFactory;
  seedRow: (storeName: string, row: Record<string, unknown>) => void;
  listRows: (storeName: string) => Record<string, unknown>[];
}

function createFakeIndexedDb(): FakeIdbHarness {
  const stores = new Map<string, FakeStoreSpec>();

  const ensureStore = (name: string, options?: IDBObjectStoreParameters): FakeStoreSpec => {
    let spec = stores.get(name);
    if (!spec) {
      spec = {
        keyPath: typeof options?.keyPath === 'string' ? options.keyPath : 'key',
        autoIncrement: Boolean(options?.autoIncrement),
        nextId: 1,
        rows: new Map(),
      };
      stores.set(name, spec);
    }
    return spec;
  };

  const makeDatabase = (): IDBDatabase => {
    const db = {
      objectStoreNames: {
        contains: (name: string) => stores.has(name),
      },
      createObjectStore: (name: string, options?: IDBObjectStoreParameters) => {
        ensureStore(name, options);
        return {};
      },
      close: () => {},
      transaction: (_names: string | string[], _mode?: IDBTransactionMode) => {
        let pendingOps = 0;
        let scheduledComplete = false;
        const tx: {
          oncomplete: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onabort: ((ev: Event) => void) | null;
          objectStore: (storeName: string) => Record<string, unknown>;
        } = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore: (storeName: string) => {
            const spec = ensureStore(storeName);
            const runOp = (fn: () => unknown) => {
              pendingOps += 1;
              const req: {
                result: unknown;
                onsuccess: ((ev: Event) => void) | null;
                onerror: ((ev: Event) => void) | null;
              } = {
                result: undefined,
                onsuccess: null,
                onerror: null,
              };
              queueMicrotask(() => {
                req.result = fn();
                req.onsuccess?.(new Event('success'));
                pendingOps -= 1;
                if (pendingOps === 0 && !scheduledComplete) {
                  scheduledComplete = true;
                  queueMicrotask(() => {
                    if (pendingOps === 0) {
                      tx.oncomplete?.(new Event('complete'));
                    }
                  });
                }
              });
              return req;
            };
            return {
              get: (key: IDBValidKey) => runOp(() => spec.rows.get(key)),
              getAll: () => runOp(() => Array.from(spec.rows.values()).map((r) => ({ ...r }))),
              put: (value: Record<string, unknown>) =>
                runOp(() => {
                  const key = value[spec.keyPath] as IDBValidKey;
                  spec.rows.set(key, { ...value });
                  return key;
                }),
              add: (value: Record<string, unknown>) =>
                runOp(() => {
                  let key = value[spec.keyPath] as IDBValidKey | undefined;
                  if (key === undefined && spec.autoIncrement) {
                    key = spec.nextId;
                    spec.nextId += 1;
                  }
                  const stored = key !== undefined ? { ...value, [spec.keyPath]: key } : { ...value };
                  if (key !== undefined) {
                    spec.rows.set(key, stored);
                  }
                  return key;
                }),
              delete: (key: IDBValidKey) =>
                runOp(() => {
                  spec.rows.delete(key);
                  return undefined;
                }),
              clear: () =>
                runOp(() => {
                  spec.rows.clear();
                  return undefined;
                }),
            };
          },
        };
        return tx;
      },
    };
    return db as unknown as IDBDatabase;
  };

  const factory = {
    open: () => {
      const req: {
        result: IDBDatabase | null;
        onupgradeneeded: ((ev: Event) => void) | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onblocked: ((ev: Event) => void) | null;
      } = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        const isNew = stores.size === 0;
        req.result = makeDatabase();
        if (isNew) {
          req.onupgradeneeded?.(new Event('upgradeneeded'));
        }
        req.onsuccess?.(new Event('success'));
      });
      return req;
    },
    deleteDatabase: () => {
      const req: {
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onblocked: ((ev: Event) => void) | null;
      } = {
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        stores.clear();
        req.onsuccess?.(new Event('success'));
      });
      return req;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    seedRow: (storeName, row) => {
      const spec = ensureStore(storeName, {
        keyPath: storeName === 'mutation_queue' ? 'id' : 'key',
        autoIncrement: storeName === 'mutation_queue',
      });
      const key = row[spec.keyPath] as IDBValidKey;
      spec.rows.set(key, { ...row });
    },
    listRows: (storeName) => {
      const spec = stores.get(storeName);
      return spec ? Array.from(spec.rows.values()).map((r) => ({ ...r })) : [];
    },
  };
}

const originalIndexedDb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(async () => {
  await purgeAllLocalUserData();
  if (originalIndexedDb === undefined) {
    delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  } else {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDb,
      configurable: true,
      writable: true,
    });
  }
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  }
});

describe('closetAccessLoss pure helpers', () => {
  it('treats only genuine HTTP 403 and 404 responses as closet access loss', () => {
    assert.equal(isClosetAccessLost(new ApiError('revoked', { status: 403, data: { code: 'CLOSET_ACCESS_REVOKED' }, isBackendUnavailable: false })), true);
    assert.equal(isClosetAccessLost(new ApiError('not found', { status: 404, isBackendUnavailable: false })), true);
    assert.equal(isClosetAccessLost({ status: 403 }), true);
    assert.equal(isClosetAccessLost({ status: 404 }), true);

    assert.equal(isClosetAccessLost(new ApiError('unauthorized', { status: 401, isBackendUnavailable: false })), false);
    assert.equal(isClosetAccessLost(new ApiError('rate limit', { status: 429, isBackendUnavailable: false })), false);
    assert.equal(isClosetAccessLost(new ApiError('bad request', { status: 400, isBackendUnavailable: false })), false);
    assert.equal(isClosetAccessLost(new ApiError('server error', { status: 500, isBackendUnavailable: false })), false);
    assert.equal(isClosetAccessLost(new ApiError('gateway down', { status: 503, isBackendUnavailable: true })), false);
    assert.equal(isClosetAccessLost(new ApiError('static 404', { status: 404, isBackendUnavailable: true })), false);
    assert.equal(isClosetAccessLost(new ApiError('offline 403', { status: 403, isBackendUnavailable: true })), false);
    assert.equal(isClosetAccessLost(new ApiError('timeout', { status: 403, isTimeout: true })), false);
    assert.equal(isClosetAccessLost(new ApiError('offline', { status: 0, isBackendUnavailable: true })), false);
    assert.equal(isClosetAccessLost(Object.assign(new Error('aborted'), { name: 'AbortError', status: 403 })), false);
    assert.equal(isClosetAccessLost(new TypeError('Failed to fetch')), false);
    assert.equal(isClosetAccessLost({ status: '403' }), false);
    assert.equal(isClosetAccessLost(null), false);
    assert.equal(isClosetAccessLost(undefined), false);
  });

  it('lists per-closet cached GET response paths and matches keys strictly', () => {
    const paths = listClosetCachePaths('shared_1');
    assert.ok(paths.includes('/garments?closet=shared_1'));
    assert.ok(paths.includes('/outfits?closet=shared_1'));
    assert.ok(paths.includes('/calendar?closet=shared_1'));
    assert.ok(paths.includes('/packing-lists?closet=shared_1'));
    assert.ok(paths.includes('/laundry-basket?closet=shared_1'));
    assert.ok(paths.includes('/analytics?closet=shared_1'));
    assert.ok(paths.includes('/shopping/history?closet=shared_1'));
    assert.deepEqual(listClosetCachePaths(''), []);
    assert.deepEqual(listClosetCachePaths('all'), []);
    assert.ok(listClosetCachePaths('team a').includes('/garments?closet=team%20a'));

    assert.equal(isCacheKeyForCloset('/garments?closet=shared_1&include_wishlist=1', 'shared_1'), true);
    assert.equal(isCacheKeyForCloset('/packing-lists?lang=ko&closet=shared_1', 'shared_1'), true);
    assert.equal(isCacheKeyForCloset('/garments?closet=team%20a', 'team a'), true);
    assert.equal(isCacheKeyForCloset('/garments?closet=shared_10', 'shared_1'), false);
    assert.equal(isCacheKeyForCloset('/garments?closet=shared_1&closet=shared_2', 'shared_1'), false);
    assert.equal(isCacheKeyForCloset('/garments?closet=all', 'shared_1'), false);
    assert.equal(isCacheKeyForCloset('/garments', 'shared_1'), false);
    assert.equal(isCacheKeyForCloset('/closets?closet=shared_1', 'shared_1'), false);
    assert.equal(isCacheKeyForCloset('/auth/me', 'shared_1'), false);
    assert.equal(isCacheKeyForCloset('demo:/garments?closet=shared_1', 'shared_1'), false);
    assert.equal(isCacheKeyForCloset('__dead_letter_mutations__', 'shared_1'), false);
  });

  it('removes stored active closet key only when it matches the lost closet', () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => {
            store.set(k, v);
          },
          removeItem: (k: string) => {
            store.delete(k);
          },
        },
      },
      configurable: true,
      writable: true,
    });
    const key = `${CLOSET_ACCESS_LOST_STORAGE_PREFIX}42`;
    store.set(key, 'shared_1');
    assert.equal(clearStoredRealClosetKey(42, 'shared_2'), false);
    assert.equal(store.get(key), 'shared_1');
    assert.equal(clearStoredRealClosetKey(42, 'shared_1'), true);
    assert.equal(store.has(key), false);
    assert.equal(clearStoredRealClosetKey(0, 'shared_1'), false);
  });
});

describe('purgeClosetOfflineCache', () => {
  it('deletes only the lost closet entries for the active scope in IndexedDB and preserves queues', async () => {
    const prevScope = getOfflineUserScope();
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });

    try {
      setOfflineUserScope('scope_member_b');

      await writeCachedResponse('/garments?closet=shared_1', { garments: [{ id: 1 }] });
      await writeCachedResponse('/garments?closet=shared_1&include_wishlist=1', { garments: [{ id: 1 }] });
      await writeCachedResponse('/outfits?closet=shared_1', { outfits: [{ id: 2 }] });
      await writeCachedResponse('/calendar?closet=shared_1', { logs: [{ id: 3 }] });
      await writeCachedResponse('/packing-lists?closet=shared_1&lang=ko', { lists: [{ id: 4 }] });
      await writeCachedResponse('/laundry-basket?closet=shared_1', { basket: { garmentIds: [1] } });
      await writeCachedResponse('/analytics?closet=shared_1', { totalItems: 1 });
      await writeCachedResponse('/shopping/history?closet=shared_1', { history: [{ id: 5 }] });

      await writeCachedResponse('/garments?closet=shared_10', { garments: [{ id: 10 }] });
      await writeCachedResponse('/garments?closet=personal_b', { garments: [{ id: 20 }] });
      await writeCachedResponse('/garments?closet=all', { garments: [{ id: 30 }] });
      await writeCachedResponse('/garments', { garments: [{ id: 40 }] });
      await writeCachedResponse('/closets', { realClosets: [{ closetKey: 'personal_b' }] });
      await writeCachedResponse('demo:/garments?closet=shared_1', { garments: [{ id: 50 }] });
      await writeCachedResponse('__dead_letter_mutations__', { items: [{ status: 403 }] });

      fakeIdb.seedRow('kv_cache', {
        key: '/weather-styling?closet=shared_1',
        data: { weather: { tempC: 12 } },
        userScope: 'scope_other_user',
        updatedAt: Date.now(),
      });

      await enqueueOfflineMutation({
        path: '/garments',
        method: 'POST',
        body: { name: 'Lost closet pending item', closet_owner: 'shared_1' },
      });
      await enqueueOfflineMutation({
        path: '/garments',
        method: 'POST',
        body: { name: 'Own closet pending item', closet_owner: 'personal_b' },
      });

      const deletedCount = await purgeClosetOfflineCache('shared_1');
      assert.equal(deletedCount, 8);

      assert.equal(await readCachedResponse('/garments?closet=shared_1'), null);
      assert.equal(await readCachedResponse('/garments?closet=shared_1&include_wishlist=1'), null);
      assert.equal(await readCachedResponse('/outfits?closet=shared_1'), null);
      assert.equal(await readCachedResponse('/calendar?closet=shared_1'), null);
      assert.equal(await readCachedResponse('/packing-lists?closet=shared_1&lang=ko'), null);
      assert.equal(await readCachedResponse('/laundry-basket?closet=shared_1'), null);
      assert.equal(await readCachedResponse('/analytics?closet=shared_1'), null);
      assert.equal(await readCachedResponse('/shopping/history?closet=shared_1'), null);

      assert.deepEqual(await readCachedResponse('/garments?closet=shared_10'), { garments: [{ id: 10 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=personal_b'), { garments: [{ id: 20 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=all'), { garments: [{ id: 30 }] });
      assert.deepEqual(await readCachedResponse('/garments'), { garments: [{ id: 40 }] });
      assert.deepEqual(await readCachedResponse('/closets'), { realClosets: [{ closetKey: 'personal_b' }] });
      assert.deepEqual(await readCachedResponse('demo:/garments?closet=shared_1'), { garments: [{ id: 50 }] });
      assert.deepEqual(await readCachedResponse('__dead_letter_mutations__'), { items: [{ status: 403 }] });

      // Other user scope row for the same closet key must stay untouched
      const rawCacheRows = fakeIdb.listRows('kv_cache');
      assert.equal(
        rawCacheRows.some((r) => r.key === '/weather-styling?closet=shared_1' && r.userScope === 'scope_other_user'),
        true
      );

      // Mutation queue must keep both the lost closet write and other closets' writes
      assert.equal(await getQueuedMutationCount(), 2);
      assert.equal(await purgeClosetOfflineCache('all'), 0);
      assert.equal(await purgeClosetOfflineCache('   '), 0);
    } finally {
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
    }
  });

  it('respects user scope and keeps queues intact in the in-memory fallback', async () => {
    delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    const prevScope = getOfflineUserScope();

    try {
      setOfflineUserScope(null);
      await writeCachedResponse('/garments?closet=shared_1', { garments: [{ id: 1 }] });

      setOfflineUserScope('scope_active');
      await writeCachedResponse('/outfits?closet=shared_1', { outfits: [{ id: 2 }] });
      await writeCachedResponse('/outfits?closet=personal_b', { outfits: [{ id: 3 }] });
      await enqueueOfflineMutation({
        path: '/outfits',
        method: 'POST',
        body: { title: 'Pending', closet_owner: 'personal_b' },
      });

      const deleted = await purgeClosetOfflineCache('shared_1');
      assert.equal(deleted, 1);
      assert.equal(await readCachedResponse('/outfits?closet=shared_1'), null);
      assert.deepEqual(await readCachedResponse('/outfits?closet=personal_b'), { outfits: [{ id: 3 }] });
      assert.equal(await getQueuedMutationCount(), 1);

      // Entry written under the default scope was not removed by scope_active
      setOfflineUserScope(null);
      assert.deepEqual(await readCachedResponse('/garments?closet=shared_1'), { garments: [{ id: 1 }] });
    } finally {
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
    }
  });
});

describe('purgeLostClosetsOfflineCache and overview sync', () => {
  it('classifies mixed, unscoped, and single-closet keys and computes lost keys', () => {
    assert.equal(isClosetScopedCacheKey('/garments?closet=shared_1'), true);
    assert.equal(isClosetScopedCacheKey('/garments/42'), true);
    assert.equal(isClosetScopedCacheKey('/closets'), false);
    assert.equal(isClosetScopedCacheKey('demo:/garments?closet=all'), false);

    assert.equal(extractClosetKeyFromCacheKey('/garments?closet=shared_1&include_wishlist=1'), 'shared_1');
    assert.equal(extractClosetKeyFromCacheKey('/garments?closet=all'), '');
    assert.equal(extractClosetKeyFromCacheKey('/garments?closet=a&closet=b'), '');
    assert.equal(extractClosetKeyFromCacheKey('/garments/42'), '');

    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments?closet=all'), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments?closet=a&closet=b'), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments?closet='), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments/42'), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/outfits'), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments?closet=personal_a'), false);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/closets'), false);
    assert.equal(isMixedOrUnscopedClosetCacheKey('demo:/garments?closet=all'), false);
    assert.equal(isMixedOrUnscopedClosetCacheKey('__dead_letter_mutations__'), false);

    assert.deepEqual(
      findLostClosetKeys(['personal_a', 'shared_1', 'shared_2', 'sample', 'all', ''], ['personal_a']),
      ['shared_1', 'shared_2']
    );
  });

  it('purges all lost closets from cache and last-known list plus mixed/unscoped rows, and blocks pre-purge reads from writing back', async () => {
    const prevScope = getOfflineUserScope();
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });

    try {
      setOfflineUserScope('scope_overview_sync');
      await writeCachedResponse('/garments?closet=personal_a', { garments: [{ id: 1 }] });
      await writeCachedResponse('/garments?closet=wishlist_u7', { garments: [{ id: 2 }] });
      await writeCachedResponse('/garments?closet=sample', { garments: [{ id: 3 }] });
      await writeCachedResponse('/garments?closet=shared_cached_only', { garments: [{ id: 4 }] });
      await writeCachedResponse('/outfits?closet=shared_in_prev_list', { outfits: [{ id: 5 }] });
      await writeCachedResponse('/garments?closet=all', { garments: [{ id: 6 }] });
      await writeCachedResponse('/garments?closet=personal_a&closet=shared_cached_only', { garments: [{ id: 7 }] });
      await writeCachedResponse('/garments/42', { garment: { id: 42 } });
      await writeCachedResponse('/outfits/9', { outfit: { id: 9 } });
      await writeCachedResponse('/closets', { realClosets: [{ closetKey: 'personal_a' }] });
      await writeCachedResponse('demo:/garments?closet=all', { garments: [{ id: 8 }] });
      await writeCachedResponse('__dead_letter_mutations__', { items: [] });

      // Capture read context before the purge (simulates in-flight GETs).
      const prePurgeCtx = captureOfflineAuthContext();

      const res = await purgeLostClosetsOfflineCache(
        ['personal_a', 'wishlist_u7', 'sample'],
        ['personal_a', 'shared_in_prev_list', 'shared_missing_from_cache']
      );
      assert.deepEqual(res.lostClosetKeys.sort(), [
        'shared_cached_only',
        'shared_in_prev_list',
        'shared_missing_from_cache',
      ]);
      assert.equal(res.removedCount, 6);

      assert.equal(await readCachedResponse('/garments?closet=shared_cached_only'), null);
      assert.equal(await readCachedResponse('/outfits?closet=shared_in_prev_list'), null);
      assert.equal(await readCachedResponse('/garments?closet=all'), null);
      assert.equal(await readCachedResponse('/garments?closet=personal_a&closet=shared_cached_only'), null);
      assert.equal(await readCachedResponse('/garments/42'), null);
      assert.equal(await readCachedResponse('/outfits/9'), null);

      assert.deepEqual(await readCachedResponse('/garments?closet=personal_a'), { garments: [{ id: 1 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=wishlist_u7'), { garments: [{ id: 2 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=sample'), { garments: [{ id: 3 }] });
      assert.deepEqual(await readCachedResponse('/closets'), { realClosets: [{ closetKey: 'personal_a' }] });
      assert.deepEqual(await readCachedResponse('demo:/garments?closet=all'), { garments: [{ id: 8 }] });
      assert.deepEqual(await readCachedResponse('__dead_letter_mutations__'), { items: [] });

      // Pre-purge reads must not write stale answers back afterwards.
      await writeCachedResponse('/garments?closet=shared_cached_only', { garments: [{ id: 99 }] }, {
        authContext: prePurgeCtx,
        allowSameMemberRefresh: true,
      });
      await writeCachedResponse('/garments?closet=all', { garments: [{ id: 100 }] }, {
        authContext: prePurgeCtx,
        allowSameMemberRefresh: true,
      });
      await writeCachedResponse('/garments/42', { garment: { id: 101 } }, {
        authContext: prePurgeCtx,
        allowSameMemberRefresh: true,
      });
      assert.equal(await readCachedResponse('/garments?closet=shared_cached_only'), null);
      assert.equal(await readCachedResponse('/garments?closet=all'), null);
      assert.equal(await readCachedResponse('/garments/42'), null);

      // A pre-purge read for a valid closet and a post-purge read for mixed rows still succeed.
      await writeCachedResponse('/garments?closet=personal_a', { garments: [{ id: 111 }] }, {
        authContext: prePurgeCtx,
        allowSameMemberRefresh: true,
      });
      assert.deepEqual(await readCachedResponse('/garments?closet=personal_a'), { garments: [{ id: 111 }] });
      await writeCachedResponse('/garments?closet=all', { garments: [{ id: 222 }] }, {
        authContext: captureOfflineAuthContext(),
        allowSameMemberRefresh: true,
      });
      assert.deepEqual(await readCachedResponse('/garments?closet=all'), { garments: [{ id: 222 }] });
    } finally {
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
    }
  });

  it('keeps mixed and unscoped rows intact when no closet is lost', async () => {
    delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    const prevScope = getOfflineUserScope();
    try {
      setOfflineUserScope('scope_no_loss');
      await writeCachedResponse('/garments?closet=personal_a', { garments: [{ id: 1 }] });
      await writeCachedResponse('/garments?closet=all', { garments: [{ id: 2 }] });
      await writeCachedResponse('/garments/42', { garment: { id: 42 } });

      const res = await purgeLostClosetsOfflineCache(['personal_a', 'sample'], ['personal_a']);
      assert.deepEqual(res, { removedCount: 0, lostClosetKeys: [] });
      assert.deepEqual(await readCachedResponse('/garments?closet=all'), { garments: [{ id: 2 }] });
      assert.deepEqual(await readCachedResponse('/garments/42'), { garment: { id: 42 } });
    } finally {
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
    }
  });

  it('purges lost background closets from App visibility overview even when the active closet is still valid', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
    const start = appSrc.indexOf("apiFetch('/closets')");
    const marker = "    };\n    document.addEventListener('visibilitychange', onVisibilityChange);";
    const end = appSrc.indexOf(marker, start);
    assert.ok(start > 0 && end > start);
    const snippet = appSrc.slice(start, end);

    const purgeCalls: Array<{ valid: string[]; known: string[] }> = [];
    const accessLostCalls: string[] = [];
    const overviews: unknown[] = [];

    vm.runInNewContext(snippet, {
      apiFetch: async () => ({
        realClosets: [{ closetKey: 'personal_a', closetType: 'personal', isDefaultPersonal: true }],
        wishlistCloset: { closetKey: 'wishlist_u7' },
      }),
      cancelled: false,
      activeUserRef: { current: { id: 7, defaultCloset: 'personal_a', wishlistClosetKey: 'wishlist_u7' } },
      expectedUserId: 7,
      isEffectivelyOffline: () => false,
      closetsOverviewRef: {
        current: {
          realClosets: [
            { closetKey: 'personal_a', closetType: 'personal', isDefaultPersonal: true },
            { closetKey: 'shared_bg', closetType: 'shared', isDefaultPersonal: false },
          ],
          wishlistCloset: { closetKey: 'wishlist_u7' },
        },
      },
      activeRealClosetKeyRef: { current: 'personal_a' },
      purgeLostClosetsOfflineCache: (valid: string[], known: string[]) => {
        purgeCalls.push({ valid: [...valid], known: [...known] });
        return Promise.resolve({ removedCount: 0, lostClosetKeys: [] });
      },
      handleSharedClosetAccessLost: (k: string) => {
        accessLostCalls.push(k);
      },
      setClosetsOverview: (next: unknown) => {
        overviews.push(next);
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(accessLostCalls.length, 0);
    assert.equal(overviews.length, 1);
    assert.deepEqual(purgeCalls, [
      {
        valid: ['personal_a', 'personal_a', 'wishlist_u7', 'sample'],
        known: ['personal_a', 'shared_bg'],
      },
    ]);
  });
});
