import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import vm from 'node:vm';
import { ApiError, apiFetch, setSampleDemoMode, setStoredToken } from '../../src/utils/api.ts';
import {
  clearStoredRealClosetKey,
  CLOSET_ACCESS_LOST_STORAGE_PREFIX,
  extractClosetKeyFromCacheKey,
  findLostClosetKeys,
  isCacheKeyForCloset,
  isClosetAccessLost,
  isClosetScopedCacheKey,
  isMixedOrUnscopedClosetCacheKey,
  listClosetCachePaths,
} from '../../src/utils/closetAccessLoss.ts';
import { setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';
import {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  captureOfflineAuthContext,
  closetAccessGeneration,
  confirmClosetMembershipFromServer,
  enqueueOfflineMutation,
  filterDeniedClosets,
  getOfflineUserScope,
  getQueuedMutationCount,
  purgeAllLocalUserData,
  purgeClosetOfflineCache,
  purgeDeniedClosetOfflineCache,
  purgeLostClosetsOfflineCache,
  readCachedResponse,
  resolveLostClosetBucketKey,
  setOfflineDefaultClosetKey,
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
const originalLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;

function createFakeLocalStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
  };
}

function createFailingDeleteIndexedDb(
  seedHarness: FakeIdbHarness,
  state: { failDeletes: boolean }
): IDBFactory {
  return {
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
        const baseDb = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => ({}),
          close: () => {},
          transaction: (_names: string | string[], mode?: IDBTransactionMode) => {
            if (mode === 'readwrite') {
              const tx: {
                oncomplete: ((ev: Event) => void) | null;
                onerror: ((ev: Event) => void) | null;
                onabort: ((ev: Event) => void) | null;
                objectStore: () => Record<string, unknown>;
              } = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => ({
                  getAll: () => {
                    const r: {
                      result: unknown;
                      onsuccess: ((ev: Event) => void) | null;
                      onerror: ((ev: Event) => void) | null;
                    } = { result: undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      r.result = seedHarness.listRows('kv_cache');
                      r.onsuccess?.(new Event('success'));
                      queueMicrotask(() => {
                        if (state.failDeletes) {
                          tx.onerror?.(new Event('error'));
                        } else {
                          tx.oncomplete?.(new Event('complete'));
                        }
                      });
                    });
                    return r;
                  },
                  delete: () => ({}),
                  put: () => ({}),
                  clear: () => {
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                    return {};
                  },
                }),
              };
              return tx;
            }
            let pendingOps = 0;
            let scheduledComplete = false;
            const roTx: {
              oncomplete: ((ev: Event) => void) | null;
              onerror: ((ev: Event) => void) | null;
              onabort: ((ev: Event) => void) | null;
              objectStore: (storeName: string) => Record<string, unknown>;
            } = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: (storeName: string) => ({
                get: (key: IDBValidKey) => {
                  pendingOps += 1;
                  const r: {
                    result: unknown;
                    onsuccess: ((ev: Event) => void) | null;
                    onerror: ((ev: Event) => void) | null;
                  } = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    r.result = seedHarness.listRows(storeName).find((row) => row.key === key);
                    r.onsuccess?.(new Event('success'));
                    pendingOps -= 1;
                    if (pendingOps === 0 && !scheduledComplete) {
                      scheduledComplete = true;
                      queueMicrotask(() => roTx.oncomplete?.(new Event('complete')));
                    }
                  });
                  return r;
                },
              }),
            };
            return roTx;
          },
        };
        req.result = baseDb as unknown as IDBDatabase;
        req.onsuccess?.(new Event('success'));
      });
      return req;
    },
    deleteDatabase: seedHarness.factory.deleteDatabase,
  } as unknown as IDBFactory;
}

afterEach(async () => {
  await purgeAllLocalUserData();
  setCurrentDeviceMemberId('guest');
  if (originalIndexedDb === undefined) {
    delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  } else {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDb,
      configurable: true,
      writable: true,
    });
  }
  if (originalLocalStorage === undefined) {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  } else {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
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
    assert.equal(isClosetScopedCacheKey('/closets'), true);
    assert.equal(isClosetScopedCacheKey('demo:/garments?closet=all'), false);

    assert.equal(extractClosetKeyFromCacheKey('/garments?closet=shared_1&include_wishlist=1'), 'shared_1');
    assert.equal(extractClosetKeyFromCacheKey('/garments?closet=all'), '');
    assert.equal(extractClosetKeyFromCacheKey('/garments?closet=a&closet=b'), '');
    assert.equal(extractClosetKeyFromCacheKey('/garments/42'), '');
    assert.equal(extractClosetKeyFromCacheKey('/closets'), '');

    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments?closet=all'), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments?closet=a&closet=b'), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments?closet='), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments/42'), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/outfits'), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/garments?closet=personal_a'), false);
    assert.equal(isMixedOrUnscopedClosetCacheKey('/closets'), true);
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
      assert.equal(res.removedCount, 7);

      assert.equal(await readCachedResponse('/garments?closet=shared_cached_only'), null);
      assert.equal(await readCachedResponse('/outfits?closet=shared_in_prev_list'), null);
      assert.equal(await readCachedResponse('/garments?closet=all'), null);
      assert.equal(await readCachedResponse('/garments?closet=personal_a&closet=shared_cached_only'), null);
      assert.equal(await readCachedResponse('/garments/42'), null);
      assert.equal(await readCachedResponse('/outfits/9'), null);

      assert.deepEqual(await readCachedResponse('/garments?closet=personal_a'), { garments: [{ id: 1 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=wishlist_u7'), { garments: [{ id: 2 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=sample'), { garments: [{ id: 3 }] });
      assert.equal(await readCachedResponse('/closets'), null);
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

      // Pre-purge reads (including previously valid closets) must not write stale answers back.
      await writeCachedResponse('/garments?closet=personal_a', { garments: [{ id: 111 }] }, {
        authContext: prePurgeCtx,
        allowSameMemberRefresh: true,
      });
      assert.deepEqual(await readCachedResponse('/garments?closet=personal_a'), { garments: [{ id: 1 }] });
      // A post-purge read with the fresh generation still writes.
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
    const helperStart = appSrc.indexOf('  const purgeLostClosetsFromOverview = useCallback(');
    const helperEnd = appSrc.indexOf('\n  useEffect(() => {\n    if (!authReady || !isAuthenticatedMember) {', helperStart);
    assert.ok(helperStart > 0 && helperEnd > helperStart);
    const helperCode = `${appSrc.slice(helperStart, helperEnd)}\npurgeLostClosetsFromOverview`;

    const visStart = appSrc.indexOf("    const isSharedClosetOnScreen = () => {");
    const visMarker = "\n    const timer = window.setInterval(() => {";
    const visEnd = appSrc.indexOf(visMarker, visStart);
    assert.ok(visStart > 0 && visEnd > visStart);
    const visBlock = appSrc.slice(visStart, visEnd);
    const visCode = `${visBlock}\nonVisibilityChange`;

    const purgeCalls: Array<{ valid: string[]; known: string[]; expectedGeneration?: number }> = [];
    const accessLostCalls: string[] = [];
    const overviews: unknown[] = [];
    const genRef = { value: 4 };
    const sharedCtx = {
      useCallback: (fn: unknown) => fn,
      activeUserRef: { current: { id: 7, defaultCloset: 'personal_a', wishlistClosetKey: 'wishlist_u7' } },
      closetsOverviewRef: {
        current: {
          realClosets: [
            { closetKey: 'personal_a', closetType: 'personal', isDefaultPersonal: true },
            { closetKey: 'shared_bg', closetType: 'shared', isDefaultPersonal: false },
          ],
          wishlistCloset: { closetKey: 'wishlist_u7' },
        },
      },
      closetAccessGeneration: {
        get: () => genRef.value,
        isSame: (expected: number) => expected === genRef.value,
      },
      filterDeniedClosets: (list: unknown[]) => list,
      resolveLostClosetBucketKey: () => 'm:7',
      purgeLostClosetsOfflineCache: (
        valid: string[],
        known: string[],
        opts?: { expectedGeneration?: number }
      ) => {
        purgeCalls.push({ valid: [...valid], known: [...known], ...opts });
        return Promise.resolve({ removedCount: 0, lostClosetKeys: [] });
      },
    };
    const purgeLostClosetsFromOverview = vm.runInNewContext(helperCode, sharedCtx);
    const onVisibilityChange = vm.runInNewContext(visCode, {
      ...sharedCtx,
      document: { visibilityState: 'visible' },
      isEffectivelyOffline: () => false,
      lastVisibilityOverviewAtRef: { current: 0 },
      apiFetch: async () => ({
        realClosets: [{ closetKey: 'personal_a', closetType: 'personal', isDefaultPersonal: true }],
        wishlistCloset: { closetKey: 'wishlist_u7' },
      }),
      cancelled: false,
      expectedUserId: 7,
      activeRealClosetKeyRef: { current: 'personal_a' },
      purgeLostClosetsFromOverview,
      handleSharedClosetAccessLost: (k: string) => {
        accessLostCalls.push(k);
      },
      setClosetsOverview: (next: unknown) => {
        overviews.push(next);
      },
    }) as () => void;

    onVisibilityChange();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(accessLostCalls.length, 0);
    assert.equal(overviews.length, 1);
    assert.deepEqual(purgeCalls, [
      {
        valid: ['personal_a', 'personal_a', 'wishlist_u7', 'sample'],
        known: ['personal_a', 'shared_bg'],
        expectedGeneration: 4,
      },
    ]);

    // While a shared closet is open, the same check runs each minute and acts only on a loss.
    const onScreen = (activeKey: string, answerKeys: string[]) => {
      const lost: string[] = [];
      let listsSet = 0;
      const checkClosetAccess = vm.runInNewContext(`${visBlock}\ncheckClosetAccess`, {
        ...sharedCtx,
        document: { visibilityState: 'visible' },
        isEffectivelyOffline: () => false,
        lastVisibilityOverviewAtRef: { current: 0 },
        apiFetch: async () => ({
          realClosets: answerKeys.map((closetKey) => ({ closetKey, closetType: 'shared' })),
        }),
        cancelled: false,
        expectedUserId: 7,
        activeRealClosetKeyRef: { current: activeKey },
        purgeLostClosetsFromOverview,
        handleSharedClosetAccessLost: (k: string) => lost.push(k),
        setClosetsOverview: () => {
          listsSet += 1;
        },
      }) as (options: { onlyIfLost: boolean }) => void;
      checkClosetAccess({ onlyIfLost: true });
      return new Promise<{ lost: string[]; listsSet: number }>((resolve) => {
        setTimeout(() => resolve({ lost, listsSet }), 10);
      });
    };
    assert.deepEqual(await onScreen('shared_bg', ['personal_a']), { lost: ['shared_bg'], listsSet: 0 });
    assert.deepEqual(await onScreen('shared_bg', ['personal_a', 'shared_bg']), { lost: [], listsSet: 0 });
    // An empty list from the server means that reading closets was switched off for this account.
    assert.deepEqual(await onScreen('shared_bg', []), { lost: ['shared_bg'], listsSet: 0 });
    assert.match(appSrc, /if \(isSharedClosetOnScreen\(\)\) checkClosetAccess\(\{ onlyIfLost: true \}\);\s*\}, 60_000\);/);
  });

  it('runs the full lost-closet purge on initial overview fetch and on active 403/404 recovery', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');

    const loadStart = appSrc.indexOf(
      '    const expectedUserId = user.id;\n    const expectedGeneration = closetAccessGeneration.get();'
    );
    const loadEnd = appSrc.indexOf('  }, [\n    authReady,\n    isAuthenticatedMember,', loadStart);
    assert.ok(loadStart > 0 && loadEnd > loadStart);
    const loadBlock = appSrc.slice(loadStart, loadEnd);
    assert.match(loadBlock, /if \(!closetAccessGeneration\.isSame\(expectedGeneration\)\) return;/);
    assert.match(loadBlock, /if \(!isEffectivelyOffline\(\) && !res\?\._fromOfflineCache && realClosets\.length > 0\)/);
    assert.match(loadBlock, /purgeLostClosetsFromOverview\(res, \[activeRealClosetKeyRef\.current\], expectedGeneration\)/);

    const lossStart = appSrc.indexOf('  const handleSharedClosetAccessLost = useCallback(');
    const lossEnd = appSrc.indexOf('    [appBasePath, isAuthenticatedMember, isEmbedMode, showToast]', lossStart);
    assert.ok(lossStart > 0 && lossEnd > lossStart);
    const lossBlock = appSrc.slice(lossStart, lossEnd);
    assert.match(lossBlock, /purgeDeniedClosetOfflineCache\(lostClosetKey\)/);
    assert.doesNotMatch(lossBlock, /purgeLostClosetsOfflineCache\(/);
    assert.doesNotMatch(lossBlock, /purgeClosetOfflineCache\(/);
  });

  it('blocks reads of lost, mixed, and unscoped rows after a failed IDB delete and reload until the closet returns', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const seed = createFakeIndexedDb();
    setCurrentDeviceMemberId(42);
    setOfflineUserScope('token_a');

    seed.seedRow('kv_cache', {
      key: '/garments?closet=shared_revoked',
      data: { garments: [{ id: 10 }] },
      userScope: 'token_a',
      updatedAt: Date.now(),
    });
    seed.seedRow('kv_cache', {
      key: '/garments?closet=all',
      data: { garments: [{ id: 20 }] },
      userScope: 'token_a',
      updatedAt: Date.now(),
    });
    seed.seedRow('kv_cache', {
      key: '/garments/42',
      data: { garment: { id: 42 } },
      userScope: 'token_a',
      updatedAt: Date.now(),
    });
    seed.seedRow('kv_cache', {
      key: '/garments?closet=personal_42',
      data: { garments: [{ id: 30 }] },
      userScope: 'token_a',
      updatedAt: Date.now(),
    });
    seed.seedRow('kv_cache', {
      key: '/closets',
      data: { realClosets: [{ closetKey: 'personal_42' }] },
      userScope: 'token_a',
      updatedAt: Date.now(),
    });

    const idbState = { failDeletes: true };
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFailingDeleteIndexedDb(seed, idbState),
      configurable: true,
      writable: true,
    });

    const failedRes = await purgeLostClosetsOfflineCache(
      ['personal_42', 'sample'],
      ['personal_42', 'shared_revoked']
    );
    assert.deepEqual(failedRes.lostClosetKeys, ['shared_revoked']);
    assert.equal(failedRes.removedCount, 0);

    // Even though rows remain in IndexedDB, reads must refuse lost, mixed, and detail rows.
    assert.equal(await readCachedResponse('/garments?closet=shared_revoked'), null);
    assert.equal(await readCachedResponse('/garments?closet=all'), null);
    assert.equal(await readCachedResponse('/garments/42'), null);
    assert.deepEqual(await readCachedResponse('/garments?closet=personal_42'), { garments: [{ id: 30 }] });
    assert.equal(await readCachedResponse('/closets'), null);

    // Simulate reload via fresh module import sharing localStorage and the same IndexedDB rows.
    const reloadUrl = new URL('../../src/utils/offlineSync.ts?step2-reload=1', import.meta.url).href;
    const reloaded = (await import(reloadUrl)) as {
      readCachedResponse: typeof readCachedResponse;
    };
    setCurrentDeviceMemberId(42);
    assert.equal(await reloaded.readCachedResponse('/garments?closet=shared_revoked'), null);
    assert.equal(await reloaded.readCachedResponse('/garments?closet=all'), null);
    assert.equal(await reloaded.readCachedResponse('/garments/42'), null);
    assert.deepEqual(await reloaded.readCachedResponse('/garments?closet=personal_42'), { garments: [{ id: 30 }] });

    // Now the delete succeeds AND the closet comes back in a later fresh overview.
    idbState.failDeletes = false;
    const recovered = await purgeLostClosetsOfflineCache(
      ['personal_42', 'shared_revoked', 'sample'],
      ['personal_42', 'shared_revoked'],
      { expectedGeneration: closetAccessGeneration.get() }
    );
    assert.deepEqual(recovered.lostClosetKeys, []);
    assert.deepEqual(await readCachedResponse('/garments?closet=shared_revoked'), { garments: [{ id: 10 }] });
    assert.deepEqual(await readCachedResponse('/garments?closet=all'), { garments: [{ id: 20 }] });
    // The failing double ends no other transaction, so the shared clean-up gets the complete one back.
    Object.defineProperty(globalThis, 'indexedDB', {
      value: seed.factory,
      configurable: true,
      writable: true,
    });
  });

  it('ignores an old overview that started before a 403 and keeps denied closets blocked', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(55);
    setOfflineUserScope('token_seq');

    await writeCachedResponse('/garments?closet=personal_55', { garments: [{ id: 1 }] });
    await writeCachedResponse('/garments?closet=closet_x', { garments: [{ id: 2 }] });
    await writeCachedResponse('/garments?closet=closet_y', { garments: [{ id: 3 }] });

    // Capture generation before an overview request is sent.
    const oldOverviewGen = closetAccessGeneration.get();
    // 403 arrives for X (bumping the shared generation).
    await purgeDeniedClosetOfflineCache('closet_x');
    assert.equal(closetAccessGeneration.isSame(oldOverviewGen), false);
    // An overview that also denies Y runs at the new generation.
    const secondGen = closetAccessGeneration.get();
    await purgeLostClosetsOfflineCache(
      ['personal_55', 'sample'],
      ['personal_55', 'closet_x', 'closet_y'],
      { expectedGeneration: secondGen }
    );
    // 403 recovery for X only adds X and must never re-allow Y.
    await purgeDeniedClosetOfflineCache('closet_x');
    // Old overview captured before the 403 arrives late and must not re-allow X or Y.
    await purgeLostClosetsOfflineCache(
      ['personal_55', 'closet_x', 'closet_y', 'sample'],
      ['personal_55', 'closet_x', 'closet_y'],
      { expectedGeneration: oldOverviewGen }
    );

    // Even if rows reappear in IDB, both X and Y remain denied.
    fakeIdb.seedRow('kv_cache', {
      key: '/garments?closet=closet_x',
      data: { garments: [{ id: 20 }] },
      userScope: 'token_seq',
      updatedAt: Date.now(),
    });
    fakeIdb.seedRow('kv_cache', {
      key: '/garments?closet=closet_y',
      data: { garments: [{ id: 30 }] },
      userScope: 'token_seq',
      updatedAt: Date.now(),
    });
    assert.equal(await readCachedResponse('/garments?closet=closet_x'), null);
    assert.equal(await readCachedResponse('/garments?closet=closet_y'), null);
    assert.deepEqual(await readCachedResponse('/garments?closet=personal_55'), { garments: [{ id: 1 }] });

    // A newer overview started after the 403 may bring Y back while keeping X denied.
    const freshOverviewGen = closetAccessGeneration.get();
    await purgeLostClosetsOfflineCache(
      ['personal_55', 'closet_y', 'sample'],
      ['personal_55'],
      { expectedGeneration: freshOverviewGen }
    );
    assert.equal(await readCachedResponse('/garments?closet=closet_x'), null);
    assert.deepEqual(await readCachedResponse('/garments?closet=closet_y'), { garments: [{ id: 30 }] });
  });

  it('blocks another tab from writing a stale mixed or unscoped read after access loss', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(66);
    setOfflineUserScope('token_cross_tab_write');

    const tabBUrl = new URL('../../src/utils/offlineSync.ts?step4-tab-b-write=1', import.meta.url).href;
    const tabB = (await import(tabBUrl)) as {
      captureOfflineAuthContext: typeof captureOfflineAuthContext;
      writeCachedResponse: typeof writeCachedResponse;
      readCachedResponse: typeof readCachedResponse;
    };

    // Tab B starts mixed and closet-less reads before Tab A loses access.
    const tabBPreLossCtx = tabB.captureOfflineAuthContext();
    // Tab A loses access to shared_66, bumping the shared generation and purging.
    await purgeDeniedClosetOfflineCache('shared_66');

    // Tab B's late answers must not be written back into IndexedDB.
    await tabB.writeCachedResponse('/garments?closet=all', { garments: [{ id: 601 }] }, {
      authContext: tabBPreLossCtx,
      allowSameMemberRefresh: true,
    });
    await tabB.writeCachedResponse('/garments/602', { garment: { id: 602 } }, {
      authContext: tabBPreLossCtx,
      allowSameMemberRefresh: true,
    });
    assert.equal(await readCachedResponse('/garments?closet=all'), null);
    assert.equal(await readCachedResponse('/garments/602'), null);

    // A fresh read started in Tab B after the bump may cache again.
    await tabB.writeCachedResponse('/garments?closet=all', { garments: [{ id: 603 }] }, {
      authContext: tabB.captureOfflineAuthContext(),
      allowSameMemberRefresh: true,
    });
    assert.deepEqual(await readCachedResponse('/garments?closet=all'), { garments: [{ id: 603 }] });
  });

  it('falls back to IndexedDB when localStorage is blocked, and wipes/pauses cache when both fail', async () => {
    const blockedStorage: Storage = {
      get length() {
        return 0;
      },
      clear: () => {
        throw new Error('localStorage blocked');
      },
      getItem: () => {
        throw new Error('localStorage blocked');
      },
      key: () => null,
      removeItem: () => {
        throw new Error('localStorage blocked');
      },
      setItem: () => {
        throw new Error('localStorage blocked');
      },
    };
    Object.defineProperty(globalThis, 'localStorage', {
      value: blockedStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(91);
    setOfflineUserScope('token_ls_blocked');

    // Case 1: localStorage blocked, IndexedDB works -> denial + generation survive in IDB meta row.
    const idbOkUrl = new URL('../../src/utils/offlineSync.ts?step4-ls-blocked-idb-ok=1', import.meta.url).href;
    const idbOk = (await import(idbOkUrl)) as {
      captureOfflineAuthContext: typeof captureOfflineAuthContext;
      purgeDeniedClosetOfflineCache: typeof purgeDeniedClosetOfflineCache;
      writeCachedResponse: typeof writeCachedResponse;
      readCachedResponse: typeof readCachedResponse;
    };
    fakeIdb.seedRow('kv_cache', {
      key: '/garments?closet=shared_ls',
      data: { garments: [{ id: 1 }] },
      userScope: 'token_ls_blocked',
      updatedAt: Date.now(),
    });
    const staleCtx = idbOk.captureOfflineAuthContext();
    await idbOk.purgeDeniedClosetOfflineCache('shared_ls');
    assert.equal(await idbOk.readCachedResponse('/garments?closet=shared_ls'), null);
    await idbOk.writeCachedResponse('/garments?closet=all', { garments: [{ id: 2 }] }, {
      authContext: staleCtx,
      allowSameMemberRefresh: true,
    });
    assert.equal(await idbOk.readCachedResponse('/garments?closet=all'), null);
    assert.ok(
      fakeIdb.listRows('kv_cache').some((r) => String(r.key || '').startsWith('__lost_closets_meta__:')),
      'Expected denied state meta row saved in IndexedDB when localStorage is blocked'
    );

    // Case 2: Both localStorage and IndexedDB fail -> wipes member cache, stops writes, warns without personal data.
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };
    const openFailFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => req.onerror?.(new Event('error')));
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: openFailFactory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(92);
    const bothFailUrl = new URL('../../src/utils/offlineSync.ts?step4-both-fail=1', import.meta.url).href;
    const bothFail = (await import(bothFailUrl)) as {
      writeCachedResponse: typeof writeCachedResponse;
      readCachedResponse: typeof readCachedResponse;
      purgeDeniedClosetOfflineCache: typeof purgeDeniedClosetOfflineCache;
      purgeAllLocalUserData: typeof purgeAllLocalUserData;
    };
    try {
      await bothFail.writeCachedResponse('/garments?closet=personal_92', { garments: [{ id: 9 }] });
      assert.deepEqual(await bothFail.readCachedResponse('/garments?closet=personal_92'), {
        garments: [{ id: 9 }],
      });
      await bothFail.purgeDeniedClosetOfflineCache('shared_secret_92');
      // Member cache is wiped and subsequent writes are ignored for this page's life.
      assert.equal(await bothFail.readCachedResponse('/garments?closet=personal_92'), null);
      await bothFail.writeCachedResponse('/garments?closet=personal_92', { garments: [{ id: 10 }] });
      assert.equal(await bothFail.readCachedResponse('/garments?closet=personal_92'), null);
      assert.ok(warnings.length >= 1, 'Expected console warning when both storages fail');
      assert.equal(warnings.join(' ').includes('92'), false);
      assert.equal(warnings.join(' ').includes('shared_secret_92'), false);
    } finally {
      console.warn = origWarn;
      await bothFail.purgeAllLocalUserData();
    }
  });

  it('shares the denied list live across two module instances (two tabs)', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const seed = createFakeIndexedDb();
    seed.seedRow('kv_cache', {
      key: '/garments?closet=shared_tab',
      data: { garments: [{ id: 77 }] },
      userScope: 'token_tabs',
      updatedAt: Date.now(),
    });
    seed.seedRow('kv_cache', {
      key: '/garments?closet=all',
      data: { garments: [{ id: 88 }] },
      userScope: 'token_tabs',
      updatedAt: Date.now(),
    });
    seed.seedRow('kv_cache', {
      key: '/garments?closet=personal_77',
      data: { garments: [{ id: 99 }] },
      userScope: 'token_tabs',
      updatedAt: Date.now(),
    });
    const idbState = { failDeletes: true };
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFailingDeleteIndexedDb(seed, idbState),
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(77);
    setOfflineUserScope('token_tabs');

    try {
      const tabBUrl = new URL('../../src/utils/offlineSync.ts?step3-tab-b=1', import.meta.url).href;
      const tabB = (await import(tabBUrl)) as {
        readCachedResponse: typeof readCachedResponse;
      };

      // Tab B reads before Tab A denies (warms any in-memory state if it were cached).
      assert.deepEqual(await tabB.readCachedResponse('/garments?closet=shared_tab'), { garments: [{ id: 77 }] });
      assert.deepEqual(await tabB.readCachedResponse('/garments?closet=all'), { garments: [{ id: 88 }] });

      // Tab A denies shared_tab while IDB delete fails.
      await purgeLostClosetsOfflineCache(['personal_77', 'sample'], ['personal_77', 'shared_tab']);

      // Tab B must immediately see the denial written by Tab A.
      assert.equal(await tabB.readCachedResponse('/garments?closet=shared_tab'), null);
      assert.equal(await tabB.readCachedResponse('/garments?closet=all'), null);
      assert.deepEqual(await tabB.readCachedResponse('/garments?closet=personal_77'), { garments: [{ id: 99 }] });

      // Once Tab A completes a fresh overview bringing shared_tab back, Tab B sees it too.
      idbState.failDeletes = false;
      await purgeLostClosetsOfflineCache(
        ['personal_77', 'shared_tab', 'sample'],
        ['personal_77', 'shared_tab'],
        { expectedGeneration: closetAccessGeneration.get() }
      );
      assert.deepEqual(await tabB.readCachedResponse('/garments?closet=shared_tab'), { garments: [{ id: 77 }] });
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: seed.factory,
        configurable: true,
        writable: true,
      });
    }
  });

  it('keeps the mixed/unscoped denial when indexedDB.open fails', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const openFailFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => req.onerror?.(new Event('error')));
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: openFailFactory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(88);
    setOfflineUserScope('token_open_fail');

    const isolatedUrl = new URL('../../src/utils/offlineSync.ts?step3-open-fail=1', import.meta.url).href;
    const isolated = (await import(isolatedUrl)) as {
      purgeLostClosetsOfflineCache: typeof purgeLostClosetsOfflineCache;
      purgeAllLocalUserData: typeof purgeAllLocalUserData;
    };

    try {
      const res = await isolated.purgeLostClosetsOfflineCache(
        ['personal_88', 'sample'],
        ['personal_88', 'shared_88']
      );
      assert.deepEqual(res.lostClosetKeys, ['shared_88']);

      const storedRaw = fakeStorage.getItem('ainventory_lost_closets_v1_m%3A88');
      assert.ok(storedRaw, 'Expected denied state persisted when indexedDB.open fails');
      const stored = JSON.parse(storedRaw) as { keys: string[]; blockMixedAndUnscoped: boolean };
      assert.deepEqual(stored.keys, ['shared_88']);
      assert.equal(stored.blockMixedAndUnscoped, true);
    } finally {
      await isolated.purgeAllLocalUserData();
    }
  });

  it('uses IndexedDB meta row as the single source across two tabs even when localStorage is blocked in one tab', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(94);
    setOfflineUserScope('token_idb_authority');
    fakeIdb.seedRow('kv_cache', {
      key: '/garments?closet=personal_94',
      data: { garments: [{ id: 1 }] },
      userScope: 'token_idb_authority',
      updatedAt: Date.now(),
    });
    fakeIdb.seedRow('kv_cache', {
      key: '/garments?closet=closet_a',
      data: { garments: [{ id: 2 }] },
      userScope: 'token_idb_authority',
      updatedAt: Date.now(),
    });
    fakeIdb.seedRow('kv_cache', {
      key: '/garments?closet=closet_b',
      data: { garments: [{ id: 3 }] },
      userScope: 'token_idb_authority',
      updatedAt: Date.now(),
    });

    const tabAUrl = new URL('../../src/utils/offlineSync.ts?step6-tab-a=1', import.meta.url).href;
    const tabBUrl = new URL('../../src/utils/offlineSync.ts?step6-tab-b=1', import.meta.url).href;
    const tabA = (await import(tabAUrl)) as {
      purgeDeniedClosetOfflineCache: typeof purgeDeniedClosetOfflineCache;
      readCachedResponse: typeof readCachedResponse;
      purgeAllLocalUserData: typeof purgeAllLocalUserData;
    };
    const tabB = (await import(tabBUrl)) as {
      closetAccessGeneration: typeof closetAccessGeneration;
      purgeDeniedClosetOfflineCache: typeof purgeDeniedClosetOfflineCache;
      purgeLostClosetsOfflineCache: typeof purgeLostClosetsOfflineCache;
      readCachedResponse: typeof readCachedResponse;
      purgeAllLocalUserData: typeof purgeAllLocalUserData;
    };

    const blockedStorage: Storage = {
      get length() {
        return 0;
      },
      clear: () => {
        throw new Error('localStorage blocked');
      },
      getItem: () => {
        throw new Error('localStorage blocked');
      },
      key: () => null,
      removeItem: () => {
        throw new Error('localStorage blocked');
      },
      setItem: () => {
        throw new Error('localStorage blocked');
      },
    };

    try {
      // Tab A has localStorage blocked and denies closet_a: only IDB meta row records gen 1 + closet_a.
      Object.defineProperty(globalThis, 'localStorage', {
        value: blockedStorage,
        configurable: true,
        writable: true,
      });
      await tabA.purgeDeniedClosetOfflineCache('closet_a');

      // Tab B has working (but stale) localStorage at gen 0 and runs an overview claiming closet_a is valid.
      Object.defineProperty(globalThis, 'localStorage', {
        value: fakeStorage,
        configurable: true,
        writable: true,
      });
      const staleOverviewGen = tabB.closetAccessGeneration.get();
      assert.equal(staleOverviewGen, 0);
      await tabB.purgeLostClosetsOfflineCache(
        ['personal_94', 'closet_a', 'closet_b', 'sample'],
        ['personal_94', 'closet_a', 'closet_b'],
        { expectedGeneration: staleOverviewGen }
      );

      // Re-seed closet_a row to prove the denial itself was not lifted in IDB and quick copy caught up.
      fakeIdb.seedRow('kv_cache', {
        key: '/garments?closet=closet_a',
        data: { garments: [{ id: 20 }] },
        userScope: 'token_idb_authority',
        updatedAt: Date.now(),
      });
      assert.equal(tabB.closetAccessGeneration.get(), 1);
      assert.equal(await tabB.readCachedResponse('/garments?closet=closet_a'), null);
      assert.deepEqual(await tabB.readCachedResponse('/garments?closet=personal_94'), {
        garments: [{ id: 1 }],
      });

      // Tab B denies closet_b: merges atomically with IDB meta row so both closet_a and closet_b remain denied.
      await tabB.purgeDeniedClosetOfflineCache('closet_b');
      const metaRow = fakeIdb
        .listRows('kv_cache')
        .find((r) => String(r.key || '').startsWith('__lost_closets_meta__:'));
      assert.ok(metaRow, 'Expected IDB meta row');
      const metaData = metaRow.data as { keys: string[]; generation: number; blockMixedAndUnscoped: boolean };
      assert.equal(metaData.generation, 2);
      assert.deepEqual([...metaData.keys].sort(), ['closet_a', 'closet_b']);
      assert.equal(metaData.blockMixedAndUnscoped, false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        value: fakeStorage,
        configurable: true,
        writable: true,
      });
      await tabA.purgeAllLocalUserData();
      await tabB.purgeAllLocalUserData();
    }
  });

  it('merges concurrent denials from two module instances atomically in IndexedDB without losing either', async () => {
    const blockedStorage: Storage = {
      get length() {
        return 0;
      },
      clear: () => {
        throw new Error('localStorage blocked');
      },
      getItem: () => {
        throw new Error('localStorage blocked');
      },
      key: () => null,
      removeItem: () => {
        throw new Error('localStorage blocked');
      },
      setItem: () => {
        throw new Error('localStorage blocked');
      },
    };
    Object.defineProperty(globalThis, 'localStorage', {
      value: blockedStorage,
      configurable: true,
      writable: true,
    });
    // Serialize readwrite transactions to match browser IndexedDB guarantees.
    const rowsByStore = new Map<string, Map<string, Record<string, unknown>>>();
    const keyPathByStore = new Map<string, string>();
    const ensureStore = (name: string, keyPath = 'key') => {
      let map = rowsByStore.get(name);
      if (!map) {
        map = new Map();
        rowsByStore.set(name, map);
        keyPathByStore.set(name, keyPath);
      }
      return { map, keyPath: keyPathByStore.get(name) ?? keyPath };
    };
    let rwTail: Promise<void> = Promise.resolve();
    const serializedFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          const isNew = rowsByStore.size === 0;
          req.result = {
            objectStoreNames: { contains: (name: string) => rowsByStore.has(name) },
            createObjectStore: (name: string, opts?: IDBObjectStoreParameters) => {
              ensureStore(name, typeof opts?.keyPath === 'string' ? opts.keyPath : 'key');
              return {};
            },
            close: () => {},
            transaction: (_names: string | string[], mode?: IDBTransactionMode) => {
              const isRw = mode === 'readwrite';
              let release!: () => void;
              const gate = isRw
                ? new Promise<void>((res) => {
                    const prev = rwTail;
                    rwTail = new Promise<void>((done) => {
                      release = done;
                    });
                    void prev.then(res);
                  })
                : Promise.resolve();
              let pending = 0;
              let finished = false;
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
                  const { map, keyPath } = ensureStore(storeName);
                  const run = (fn: () => unknown) => {
                    pending += 1;
                    const opReq: {
                      result: unknown;
                      onsuccess: ((ev: Event) => void) | null;
                      onerror: ((ev: Event) => void) | null;
                    } = { result: undefined, onsuccess: null, onerror: null };
                    void gate.then(() => {
                      queueMicrotask(() => {
                        opReq.result = fn();
                        opReq.onsuccess?.(new Event('success'));
                        pending -= 1;
                        if (pending === 0) {
                          queueMicrotask(() => {
                            if (pending === 0 && !finished) {
                              finished = true;
                              tx.oncomplete?.(new Event('complete'));
                              if (isRw) release();
                            }
                          });
                        }
                      });
                    });
                    return opReq;
                  };
                  return {
                    get: (key: IDBValidKey) => run(() => map.get(String(key))),
                    getAll: () => run(() => Array.from(map.values()).map((r) => ({ ...r }))),
                    put: (value: Record<string, unknown>) =>
                      run(() => {
                        const key = String(value[keyPath]);
                        map.set(key, { ...value });
                        return key;
                      }),
                    delete: (key: IDBValidKey) =>
                      run(() => {
                        map.delete(String(key));
                        return undefined;
                      }),
                    clear: () =>
                      run(() => {
                        map.clear();
                        return undefined;
                      }),
                  };
                },
              };
              return tx;
            },
          } as unknown as IDBDatabase;
          if (isNew) req.onupgradeneeded?.(new Event('upgradeneeded'));
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: serializedFactory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(95);
    setOfflineUserScope('token_concurrent_idb');

    const tab1Url = new URL('../../src/utils/offlineSync.ts?step6-conc-1=1', import.meta.url).href;
    const tab2Url = new URL('../../src/utils/offlineSync.ts?step6-conc-2=1', import.meta.url).href;
    const tab1 = (await import(tab1Url)) as {
      purgeDeniedClosetOfflineCache: typeof purgeDeniedClosetOfflineCache;
      readCachedResponse: typeof readCachedResponse;
      purgeAllLocalUserData: typeof purgeAllLocalUserData;
    };
    const tab2 = (await import(tab2Url)) as {
      purgeDeniedClosetOfflineCache: typeof purgeDeniedClosetOfflineCache;
      readCachedResponse: typeof readCachedResponse;
      purgeAllLocalUserData: typeof purgeAllLocalUserData;
    };

    try {
      await Promise.all([
        tab1.purgeDeniedClosetOfflineCache('closet_x'),
        tab2.purgeDeniedClosetOfflineCache('closet_y'),
      ]);
      const kvRows = Array.from(rowsByStore.get('kv_cache')?.values() ?? []);
      const metaRow = kvRows.find((r) => String(r.key || '').startsWith('__lost_closets_meta__:'));
      assert.ok(metaRow, 'Expected merged IDB meta row');
      const metaData = metaRow.data as { keys: string[]; generation: number; blockMixedAndUnscoped: boolean };
      assert.equal(metaData.generation, 2);
      assert.deepEqual([...metaData.keys].sort(), ['closet_x', 'closet_y']);

      ensureStore('kv_cache').map.set('/garments?closet=closet_x', {
        key: '/garments?closet=closet_x',
        data: { garments: [{ id: 1 }] },
        userScope: 'token_concurrent_idb',
        updatedAt: Date.now(),
      });
      ensureStore('kv_cache').map.set('/garments?closet=closet_y', {
        key: '/garments?closet=closet_y',
        data: { garments: [{ id: 2 }] },
        userScope: 'token_concurrent_idb',
        updatedAt: Date.now(),
      });
      assert.equal(await tab1.readCachedResponse('/garments?closet=closet_x'), null);
      assert.equal(await tab2.readCachedResponse('/garments?closet=closet_y'), null);
    } finally {
      await tab1.purgeAllLocalUserData();
      await tab2.purgeAllLocalUserData();
    }
  });

  it('never lifts any denial when expectedGeneration is missing, and requires forwarding it from App callbacks', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(96);
    setOfflineUserScope('token_missing_gen');

    await writeCachedResponse('/garments?closet=personal_96', { garments: [{ id: 1 }] });
    await writeCachedResponse('/garments?closet=closet_keep_denied', { garments: [{ id: 2 }] });
    await writeCachedResponse('/garments?closet=closet_newly_lost', { garments: [{ id: 3 }] });
    await purgeDeniedClosetOfflineCache('closet_keep_denied');

    // Calling without expectedGeneration (or undefined) must lift nothing while still purging newly lost closets.
    const res = await purgeLostClosetsOfflineCache(
      ['personal_96', 'closet_keep_denied', 'sample'],
      ['personal_96', 'closet_keep_denied', 'closet_newly_lost'],
      { expectedGeneration: undefined }
    );
    assert.deepEqual(res.lostClosetKeys, ['closet_newly_lost']);

    fakeIdb.seedRow('kv_cache', {
      key: '/garments?closet=closet_keep_denied',
      data: { garments: [{ id: 22 }] },
      userScope: 'token_missing_gen',
      updatedAt: Date.now(),
    });
    assert.equal(await readCachedResponse('/garments?closet=closet_keep_denied'), null);
    assert.equal(await readCachedResponse('/garments?closet=closet_newly_lost'), null);
    assert.deepEqual(await readCachedResponse('/garments?closet=personal_96'), {
      garments: [{ id: 1 }],
    });

    // Source verification: App callbacks forward expectedGeneration and helper has no default undefined.
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(repoRoot, 'src/components/SharedClosetModal.tsx'), 'utf8');
    const inviteSrc = fs.readFileSync(path.join(repoRoot, 'src/components/InviteLandingOverlay.tsx'), 'utf8');
    assert.match(appSrc, /\(overview, extraKnownKeys, expectedGeneration\) =>/);
    assert.match(appSrc, /handleClosetsOverviewUpdated = useCallback\(\s*(?:async\s+)?\(nextOverview, switchToClosetKey, expectedGeneration\) =>/);
    assert.match(appSrc, /purgeLostClosetsFromOverview\(nextOverview, \[\], expectedGeneration\)/);
    assert.match(appSrc, /handleInviteAccepted = useCallback\(\s*(?:async\s+)?\(res, expectedGeneration\) =>/);
    assert.match(appSrc, /purgeLostClosetsFromOverview\(res, \[\], expectedGeneration\)/);
    assert.match(modalSrc, /const expectedGeneration = closetAccessGeneration\.get\(\);/);
    assert.match(inviteSrc, /const expectedGeneration = closetAccessGeneration\.get\(\);/);
  });

  it('ignores stale overviews after a 403, refreshes once, and rejects late apiFetch reads', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    setCurrentDeviceMemberId(97);
    setSampleDemoMode(false);
    setStoredToken('token_stale_overview_97');
    setOfflineDefaultClosetKey('personal_97');

    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
    const retryStart = appSrc.indexOf('  const requestFreshClosetsOverviewOnce = useCallback(');
    const helperEnd = appSrc.indexOf('\n  useEffect(() => {\n    if (!authReady || !isAuthenticatedMember) {', retryStart);
    assert.ok(retryStart > 0 && helperEnd > retryStart);
    const helpersCode = `${appSrc.slice(retryStart, helperEnd)}\n({ requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview })`;

    const updatedStart = appSrc.indexOf('  const handleClosetsOverviewUpdated = useCallback(');
    const inviteStart = appSrc.indexOf('  const handleInviteAccepted = useCallback(', updatedStart);
    const updatedEnd = appSrc.indexOf('\n  const handleClosetUpdated = useCallback(', inviteStart);
    assert.ok(updatedStart > 0 && inviteStart > updatedStart && updatedEnd > inviteStart);

    const overviewUpdates: unknown[] = [];
    const switchedKeys: string[] = [];
    const savedKeys: Array<{ userId: unknown; key: string }> = [];
    const wardrobeModes: string[] = [];
    const activeTabs: string[] = [];
    const toasts: string[] = [];
    let refreshCount = 0;
    let clearedInviteCount = 0;
    let pendingInviteUpdates = 0;
    const activeRealClosetKeyRef = { current: 'personal_97' };
    const baseCtx = {
      useCallback: (fn: unknown) => fn,
      activeUserRef: { current: { id: 97, defaultCloset: 'personal_97', wishlistClosetKey: 'wishlist_u97' } },
      closetsOverviewRef: {
        current: {
          realClosets: [{ closetKey: 'personal_97', closetType: 'personal', isDefaultPersonal: true }],
          wishlistCloset: { closetKey: 'wishlist_u97' },
        },
      },
      staleOverviewRetryGenRef: { current: -1 },
      accessLossHandledClosetRef: { current: 'shared_revoked' },
      lastRecoveryTargetClosetRef: { current: 'personal_97' },
      activeRealClosetKeyRef,
      closetAccessGeneration,
      confirmClosetMembershipFromServer,
      filterDeniedClosets,
      purgeLostClosetsOfflineCache,
      resolveLostClosetBucketKey,
      setRefreshKey: (updater: (k: number) => number) => {
        refreshCount = updater(refreshCount);
      },
      setClosetsOverview: (next: unknown) => {
        overviewUpdates.push(next);
      },
      setActiveRealClosetKey: (key: string) => {
        switchedKeys.push(key);
      },
      saveStoredRealClosetKey: (userId: unknown, key: string) => {
        savedKeys.push({ userId, key });
      },
      setWardrobeMode: (mode: string) => {
        wardrobeModes.push(mode);
      },
      setActiveTab: (tab: string) => {
        activeTabs.push(tab);
      },
      clearPendingInviteToken: () => {
        clearedInviteCount += 1;
      },
      setPendingInviteToken: () => {
        pendingInviteUpdates += 1;
      },
      isEmbedMode: true,
      appBasePath: '/app',
      lang: 'ko',
      tx: (_lang: string, ko: string) => ko,
      showToast: (msg: string) => {
        toasts.push(msg);
      },
      user: { id: 97 },
    };
    const { requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview } = vm.runInNewContext(
      helpersCode,
      baseCtx
    ) as {
      requestFreshClosetsOverviewOnce: () => boolean;
      purgeLostClosetsFromOverview: (...args: unknown[]) => unknown;
    };
    const { handleClosetsOverviewUpdated, handleInviteAccepted } = vm.runInNewContext(
      `${appSrc.slice(updatedStart, updatedEnd)}\n({ handleClosetsOverviewUpdated, handleInviteAccepted })`,
      { ...baseCtx, requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview }
    ) as {
      handleClosetsOverviewUpdated: (
        overview: {
          realClosets: Array<{ closetKey: string; closetType?: string; isDefaultPersonal?: boolean }>;
          wishlistCloset?: unknown;
        },
        switchToClosetKey?: string,
        expectedGeneration?: number
      ) => void;
      handleInviteAccepted: (
        res: {
          realClosets: Array<{ closetKey: string }>;
          closet?: { closetKey: string; name?: string };
          mode?: string;
        },
        expectedGeneration?: number
      ) => void;
    };

    try {
      const staleGen = closetAccessGeneration.get();
      let resolveLateFetch!: (res: Response) => void;
      Object.defineProperty(globalThis, 'fetch', {
        value: () =>
          new Promise<Response>((resolve) => {
            resolveLateFetch = resolve;
          }),
        configurable: true,
        writable: true,
      });
      const lateReadPromise = apiFetch('/garments?closet=shared_revoked');
      await new Promise((resolve) => setTimeout(resolve, 10));

      await purgeDeniedClosetOfflineCache('shared_revoked');

      const staleOverview = {
        realClosets: [
          { closetKey: 'personal_97', closetType: 'personal', isDefaultPersonal: true },
          { closetKey: 'shared_revoked', closetType: 'shared', isDefaultPersonal: false },
        ],
      };
      handleClosetsOverviewUpdated(staleOverview, 'shared_revoked', staleGen);
      handleClosetsOverviewUpdated(staleOverview, 'shared_revoked', staleGen);
      handleInviteAccepted(
        {
          ...staleOverview,
          closet: { closetKey: 'shared_revoked', name: 'Old Shared' },
          mode: 'invite',
        },
        staleGen
      );

      assert.equal(overviewUpdates.length, 0);
      assert.equal(switchedKeys.length, 0);
      assert.equal(savedKeys.length, 0);
      assert.equal(wardrobeModes.length, 0);
      assert.equal(activeTabs.length, 0);
      assert.equal(clearedInviteCount, 0);
      assert.equal(pendingInviteUpdates, 0);
      assert.equal(toasts.length, 0);
      assert.equal(refreshCount, 1);

      // Late read whose cache write was refused due to the 403 must reject with CLOSET_ACCESS_REVOKED.
      resolveLateFetch(
        new Response(JSON.stringify({ garments: [{ id: 999 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
      await assert.rejects(
        () => lateReadPromise,
        (err: unknown) =>
          err instanceof ApiError &&
          isClosetAccessLost(err) &&
          err.status === 403 &&
          err.data?.code === 'CLOSET_ACCESS_REVOKED'
      );

      // Fresh generation without the denied closet leaves only personal_97 and refuses to switch.
      await handleClosetsOverviewUpdated(
        {
          realClosets: [
            { closetKey: 'personal_97', closetType: 'personal', isDefaultPersonal: true },
          ],
        },
        'shared_revoked',
        closetAccessGeneration.get()
      );
      assert.equal(overviewUpdates.length, 1);
      assert.deepEqual(
        (overviewUpdates[0] as { realClosets: Array<{ closetKey: string }> }).realClosets.map(
          (c) => c.closetKey
        ),
        ['personal_97']
      );
      assert.equal(switchedKeys.length, 0);
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('removes and blocks /closets after a 403 even offline and across reload', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(98);
    setOfflineUserScope('token_closets_403');
    setOfflineDefaultClosetKey('personal_98');

    const oldOverview = {
      realClosets: [
        { closetKey: 'personal_98', closetType: 'personal', isDefaultPersonal: true },
        { closetKey: 'shared_98', closetType: 'shared', isDefaultPersonal: false },
      ],
    };
    await writeCachedResponse('/closets', oldOverview);
    await writeCachedResponse('/garments?closet=personal_98', { garments: [{ id: 1 }] });
    assert.deepEqual(await readCachedResponse('/closets'), oldOverview);

    await purgeDeniedClosetOfflineCache('shared_98');
    assert.equal(await readCachedResponse('/closets'), null);
    assert.deepEqual(await readCachedResponse('/garments?closet=personal_98'), {
      garments: [{ id: 1 }],
    });
    assert.deepEqual(
      filterDeniedClosets(oldOverview.realClosets).map((c) => c.closetKey),
      ['personal_98']
    );

    // Simulate a failed delete on another 403 followed by offline reopen.
    const seed = createFakeIndexedDb();
    seed.seedRow('kv_cache', {
      key: '/closets',
      data: oldOverview,
      userScope: 'token_closets_403',
      updatedAt: Date.now(),
    });
    seed.seedRow('kv_cache', {
      key: '/garments?closet=personal_98',
      data: { garments: [{ id: 2 }] },
      userScope: 'token_closets_403',
      updatedAt: Date.now(),
    });
    const idbState = { failDeletes: true };
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFailingDeleteIndexedDb(seed, idbState),
      configurable: true,
      writable: true,
    });
    try {
      const reloadUrl = new URL('../../src/utils/offlineSync.ts?lb9-closets-reload=1', import.meta.url).href;
      const reopened = (await import(reloadUrl)) as {
        purgeDeniedClosetOfflineCache: typeof purgeDeniedClosetOfflineCache;
        readCachedResponse: typeof readCachedResponse;
        purgeAllLocalUserData: typeof purgeAllLocalUserData;
      };
      try {
        await reopened.purgeDeniedClosetOfflineCache('shared_98_fail');
        assert.equal(await reopened.readCachedResponse('/closets'), null);
        assert.deepEqual(await reopened.readCachedResponse('/garments?closet=personal_98'), {
          garments: [{ id: 2 }],
        });
      } finally {
        Object.defineProperty(globalThis, 'indexedDB', {
          value: seed.factory,
          configurable: true,
          writable: true,
        });
        await reopened.purgeAllLocalUserData();
      }
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: seed.factory,
        configurable: true,
        writable: true,
      });
    }
  });

  it('fails closed for mixed, unscoped, and shared rows when the denied list cannot be read while keeping own default closet readable', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const modeRef: { mode: 'error' | 'corrupt' } = { mode: 'error' };
    const rows = new Map<string, Record<string, unknown>>([
      [
        '/garments?closet=personal_99',
        {
          key: '/garments?closet=personal_99',
          data: { garments: [{ id: 1 }] },
          userScope: 'token_meta_unreadable',
          updatedAt: Date.now(),
        },
      ],
      [
        '/garments?closet=custom_home_99',
        {
          key: '/garments?closet=custom_home_99',
          data: { garments: [{ id: 2 }] },
          userScope: 'token_meta_unreadable',
          updatedAt: Date.now(),
        },
      ],
      [
        '/garments?closet=shared_99',
        {
          key: '/garments?closet=shared_99',
          data: { garments: [{ id: 3 }] },
          userScope: 'token_meta_unreadable',
          updatedAt: Date.now(),
        },
      ],
      [
        '/garments?closet=all',
        {
          key: '/garments?closet=all',
          data: { garments: [{ id: 4 }] },
          userScope: 'token_meta_unreadable',
          updatedAt: Date.now(),
        },
      ],
      [
        '/garments/99',
        {
          key: '/garments/99',
          data: { garment: { id: 99 } },
          userScope: 'token_meta_unreadable',
          updatedAt: Date.now(),
        },
      ],
      [
        '/closets',
        {
          key: '/closets',
          data: { realClosets: [{ closetKey: 'shared_99' }] },
          userScope: 'token_meta_unreadable',
          updatedAt: Date.now(),
        },
      ],
    ]);
    const failingMetaFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: () => {
              const tx: {
                oncomplete: ((ev: Event) => void) | null;
                onerror: ((ev: Event) => void) | null;
                onabort: ((ev: Event) => void) | null;
                objectStore: () => Record<string, unknown>;
              } = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => ({
                  get: (key: IDBValidKey) => {
                    const opReq: {
                      result: unknown;
                      onsuccess: ((ev: Event) => void) | null;
                      onerror: ((ev: Event) => void) | null;
                    } = { result: undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      const k = String(key);
                      if (k.startsWith('__lost_closets_meta__:')) {
                        if (modeRef.mode === 'error') {
                          opReq.onerror?.(new Event('error'));
                        } else {
                          opReq.result = { key: k, data: { keys: 'not-an-array' } };
                          opReq.onsuccess?.(new Event('success'));
                        }
                        return;
                      }
                      opReq.result = rows.get(k);
                      opReq.onsuccess?.(new Event('success'));
                    });
                    return opReq;
                  },
                  clear: () => {
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                    return {};
                  },
                }),
              };
              return tx;
            },
          } as unknown as IDBDatabase;
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: failingMetaFactory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(99);
    setOfflineUserScope('token_meta_unreadable');

    const isolatedUrl = new URL('../../src/utils/offlineSync.ts?lb9-meta-fail=1', import.meta.url).href;
    const isolated = (await import(isolatedUrl)) as {
      readCachedResponse: typeof readCachedResponse;
      setOfflineDefaultClosetKey: typeof setOfflineDefaultClosetKey;
      purgeAllLocalUserData: typeof purgeAllLocalUserData;
    };

    try {
      for (const mode of ['error', 'corrupt'] as const) {
        modeRef.mode = mode;
        isolated.setOfflineDefaultClosetKey(null);
        assert.equal(await isolated.readCachedResponse('/garments?closet=shared_99'), null);
        assert.equal(await isolated.readCachedResponse('/garments?closet=all'), null);
        assert.equal(await isolated.readCachedResponse('/garments/99'), null);
        assert.equal(await isolated.readCachedResponse('/closets'), null);
        assert.deepEqual(await isolated.readCachedResponse('/garments?closet=personal_99'), {
          garments: [{ id: 1 }],
        });

        isolated.setOfflineDefaultClosetKey('custom_home_99');
        assert.deepEqual(await isolated.readCachedResponse('/garments?closet=custom_home_99'), {
          garments: [{ id: 2 }],
        });
        assert.equal(await isolated.readCachedResponse('/garments?closet=personal_99'), null);
      }
    } finally {
      await isolated.purgeAllLocalUserData();
    }
  });

  it('throws AUTH_CONTEXT_CHANGED when the account switches during the closet access check wait', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    let swapped = false;
    const swapOnMetaFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: (_names: string | string[], mode?: IDBTransactionMode) => {
              const tx: {
                oncomplete: ((ev: Event) => void) | null;
                onerror: ((ev: Event) => void) | null;
                onabort: ((ev: Event) => void) | null;
                objectStore: () => Record<string, unknown>;
              } = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => ({
                  get: (key: IDBValidKey) => {
                    const opReq: {
                      result: unknown;
                      onsuccess: ((ev: Event) => void) | null;
                      onerror: ((ev: Event) => void) | null;
                    } = { result: undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      if (mode === 'readonly' && String(key).startsWith('__lost_closets_meta__:') && !swapped) {
                        swapped = true;
                        setCurrentDeviceMemberId(202);
                        setStoredToken('token_member_b_202');
                      }
                      opReq.result = undefined;
                      opReq.onsuccess?.(new Event('success'));
                    });
                    return opReq;
                  },
                  put: () => {
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                    return {};
                  },
                  clear: () => {
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                    return {};
                  },
                }),
              };
              return tx;
            },
          } as unknown as IDBDatabase;
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: swapOnMetaFactory,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async () =>
        new Response(JSON.stringify({ garments: [{ id: 555 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(101);
    setSampleDemoMode(false);
    setStoredToken('token_member_a_101');
    setOfflineDefaultClosetKey('personal_101');

    try {
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_acct_swap'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.message === AUTH_CONTEXT_CHANGED_MESSAGE
      );
      assert.equal(swapped, true);
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('handles IndexedDB meta timeout differently for clean vs denied devices while always allowing own default closet', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    const hangingMetaFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: (_names: string | string[], mode?: IDBTransactionMode) => {
              const tx: {
                oncomplete: ((ev: Event) => void) | null;
                onerror: ((ev: Event) => void) | null;
                onabort: ((ev: Event) => void) | null;
                objectStore: () => Record<string, unknown>;
              } = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => ({
                  get: (key: IDBValidKey) => {
                    const opReq: {
                      result: unknown;
                      onsuccess: ((ev: Event) => void) | null;
                      onerror: ((ev: Event) => void) | null;
                    } = { result: undefined, onsuccess: null, onerror: null };
                    if (mode === 'readonly' && String(key).startsWith('__lost_closets_meta__:')) {
                      // Intentionally never settles to trigger the 1 s timeout.
                      return opReq;
                    }
                    queueMicrotask(() => {
                      opReq.result = undefined;
                      opReq.onsuccess?.(new Event('success'));
                    });
                    return opReq;
                  },
                  put: () => {
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                    return {};
                  },
                  clear: () => {
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                    return {};
                  },
                }),
              };
              return tx;
            },
          } as unknown as IDBDatabase;
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: hangingMetaFactory,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async () =>
        new Response(JSON.stringify({ garments: [{ id: 707 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(102);
    setSampleDemoMode(false);
    setStoredToken('token_meta_timeout_102');
    setOfflineDefaultClosetKey('personal_102');

    try {
      // Marker says synced and nothing denied: unknown counts as allowed.
      fakeStorage.setItem('ainventory_closet_sync_v1_m%3A102', '1');
      const cleanRes = await apiFetch('/garments?closet=shared_timeout_clean');
      assert.deepEqual(cleanRes, { garments: [{ id: 707 }] });

      // Device now has a denied entry on record in localStorage: unknown closes with CLOSET_ACCESS_UNCONFIRMED.
      fakeStorage.setItem(
        'ainventory_lost_closets_v1_m%3A102',
        JSON.stringify({ keys: ['shared_other'], blockMixedAndUnscoped: false, updatedAt: Date.now() })
      );
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_timeout_dirty'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.data?.code === 'CLOSET_ACCESS_UNCONFIRMED' &&
          err.message === '옷장을 확인하지 못했어요. 다시 시도해 주세요.'
      );

      // Own default closet stays allowed even with a denied entry and hanging IndexedDB.
      const ownRes = await apiFetch('/garments?closet=personal_102');
      assert.deepEqual(ownRes, { garments: [{ id: 707 }] });
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('awaits clearing the denied list on rejoin and keeps fresh server membership visible when clear fails', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(103);
    setOfflineUserScope('token_rejoin_103');
    setOfflineDefaultClosetKey('personal_103');

    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
    const retryStart = appSrc.indexOf('  const requestFreshClosetsOverviewOnce = useCallback(');
    const helperEnd = appSrc.indexOf('\n  useEffect(() => {\n    if (!authReady || !isAuthenticatedMember) {', retryStart);
    assert.ok(retryStart > 0 && helperEnd > retryStart);
    const updatedStart = appSrc.indexOf('  const handleClosetsOverviewUpdated = useCallback(');
    const inviteStart = appSrc.indexOf('  const handleInviteAccepted = useCallback(', updatedStart);
    const updatedEnd = appSrc.indexOf('\n  const handleClosetUpdated = useCallback(', inviteStart);
    assert.ok(updatedStart > 0 && inviteStart > updatedStart && updatedEnd > inviteStart);

    const overviewUpdates: Array<{ realClosets: Array<{ closetKey: string }> }> = [];
    const switchedKeys: string[] = [];
    let refreshCount = 0;
    const baseCtx = {
      useCallback: (fn: unknown) => fn,
      activeUserRef: { current: { id: 103, defaultCloset: 'personal_103', wishlistClosetKey: 'wishlist_u103' } },
      closetsOverviewRef: {
        current: {
          realClosets: [{ closetKey: 'personal_103', closetType: 'personal', isDefaultPersonal: true }],
          wishlistCloset: { closetKey: 'wishlist_u103' },
        },
      },
      staleOverviewRetryGenRef: { current: -1 },
      accessLossHandledClosetRef: { current: '' },
      lastRecoveryTargetClosetRef: { current: '' },
      activeRealClosetKeyRef: { current: 'personal_103' },
      closetAccessGeneration,
      confirmClosetMembershipFromServer,
      filterDeniedClosets,
      purgeLostClosetsOfflineCache,
      resolveLostClosetBucketKey,
      setRefreshKey: (updater: (k: number) => number) => {
        refreshCount = updater(refreshCount);
      },
      setClosetsOverview: (next: { realClosets: Array<{ closetKey: string }> }) => {
        overviewUpdates.push(next);
      },
      setActiveRealClosetKey: (key: string) => {
        switchedKeys.push(key);
      },
      saveStoredRealClosetKey: () => {},
      setWardrobeMode: () => {},
      setActiveTab: () => {},
      clearPendingInviteToken: () => {},
      setPendingInviteToken: () => {},
      isEmbedMode: true,
      appBasePath: '/app',
      lang: 'ko',
      tx: (_lang: string, ko: string) => ko,
      showToast: () => {},
      user: { id: 103 },
    };
    const { requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview } = vm.runInNewContext(
      `${appSrc.slice(retryStart, helperEnd)}\n({ requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview })`,
      baseCtx
    ) as {
      requestFreshClosetsOverviewOnce: () => boolean;
      purgeLostClosetsFromOverview: (...args: unknown[]) => Promise<unknown>;
    };
    const { handleClosetsOverviewUpdated, handleInviteAccepted } = vm.runInNewContext(
      `${appSrc.slice(updatedStart, updatedEnd)}\n({ handleClosetsOverviewUpdated, handleInviteAccepted })`,
      { ...baseCtx, requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview }
    ) as {
      handleClosetsOverviewUpdated: (
        overview: { realClosets: Array<{ closetKey: string }> },
        switchToClosetKey?: string,
        expectedGeneration?: number
      ) => Promise<void>;
      handleInviteAccepted: (
        res: {
          realClosets: Array<{ closetKey: string }>;
          closet?: { closetKey: string; name?: string };
          mode?: string;
        },
        expectedGeneration?: number
      ) => Promise<void>;
    };

    // Case 1: Member was removed, then joins again and clearing confirms in IDB.
    await purgeDeniedClosetOfflineCache('shared_rejoin');
    const rejoinOverview = {
      realClosets: [
        { closetKey: 'personal_103', closetType: 'personal', isDefaultPersonal: true },
        { closetKey: 'shared_rejoin', closetType: 'shared', isDefaultPersonal: false },
      ],
      closet: { closetKey: 'shared_rejoin', name: 'Rejoined' },
      mode: 'invite',
    };
    await handleInviteAccepted(rejoinOverview, closetAccessGeneration.get());
    assert.deepEqual(
      overviewUpdates[0].realClosets.map((c) => c.closetKey),
      ['personal_103', 'shared_rejoin']
    );
    assert.deepEqual(switchedKeys, ['shared_rejoin']);
    assert.deepEqual(filterDeniedClosets(rejoinOverview.realClosets).map((c) => c.closetKey), [
      'personal_103',
      'shared_rejoin',
    ]);

    // Case 2: Clearing fails (tx.onerror): fresh server membership stays visible and switches, and clear can be retried.
    const seed = createFakeIndexedDb();
    const idbState = { failDeletes: true };
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFailingDeleteIndexedDb(seed, idbState),
      configurable: true,
      writable: true,
    });
    const isolatedUrl = new URL('../../src/utils/offlineSync.ts?lb10-rejoin-fail=1', import.meta.url).href;
    const isolated = (await import(isolatedUrl)) as {
      closetAccessGeneration: typeof closetAccessGeneration;
      confirmClosetMembershipFromServer: typeof confirmClosetMembershipFromServer;
      filterDeniedClosets: typeof filterDeniedClosets;
      purgeDeniedClosetOfflineCache: typeof purgeDeniedClosetOfflineCache;
      purgeLostClosetsOfflineCache: typeof purgeLostClosetsOfflineCache;
      resolveLostClosetBucketKey: typeof resolveLostClosetBucketKey;
      setOfflineDefaultClosetKey: typeof setOfflineDefaultClosetKey;
      purgeAllLocalUserData: typeof purgeAllLocalUserData;
    };
    isolated.setOfflineDefaultClosetKey('personal_103');
    const failOverviewUpdates: Array<{ realClosets: Array<{ closetKey: string }> }> = [];
    const failSwitchedKeys: string[] = [];
    const failBaseCtx = {
      ...baseCtx,
      closetAccessGeneration: isolated.closetAccessGeneration,
      confirmClosetMembershipFromServer: isolated.confirmClosetMembershipFromServer,
      filterDeniedClosets: isolated.filterDeniedClosets,
      purgeLostClosetsOfflineCache: isolated.purgeLostClosetsOfflineCache,
      resolveLostClosetBucketKey: isolated.resolveLostClosetBucketKey,
      setClosetsOverview: (next: { realClosets: Array<{ closetKey: string }> }) => {
        failOverviewUpdates.push(next);
      },
      setActiveRealClosetKey: (key: string) => {
        failSwitchedKeys.push(key);
      },
    };
    const failHelpers = vm.runInNewContext(
      `${appSrc.slice(retryStart, helperEnd)}\n({ requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview })`,
      failBaseCtx
    ) as {
      requestFreshClosetsOverviewOnce: () => boolean;
      purgeLostClosetsFromOverview: (...args: unknown[]) => Promise<unknown>;
    };
    const failHandlers = vm.runInNewContext(
      `${appSrc.slice(updatedStart, updatedEnd)}\n({ handleClosetsOverviewUpdated, handleInviteAccepted })`,
      { ...failBaseCtx, ...failHelpers }
    ) as {
      handleClosetsOverviewUpdated: (
        overview: { realClosets: Array<{ closetKey: string }> },
        switchToClosetKey?: string,
        expectedGeneration?: number
      ) => Promise<void>;
      handleInviteAccepted: (
        res: {
          realClosets: Array<{ closetKey: string }>;
          closet?: { closetKey: string; name?: string };
          mode?: string;
        },
        expectedGeneration?: number
      ) => Promise<void>;
    };
    try {
      await isolated.purgeDeniedClosetOfflineCache('shared_rejoin_fail');
      const rejoinFailOverview = {
        realClosets: [
          { closetKey: 'personal_103', closetType: 'personal', isDefaultPersonal: true },
          { closetKey: 'shared_rejoin_fail', closetType: 'shared', isDefaultPersonal: false },
        ],
        closet: { closetKey: 'shared_rejoin_fail', name: 'Rejoined Fail' },
        mode: 'invite',
      };
      await failHandlers.handleInviteAccepted(
        rejoinFailOverview,
        isolated.closetAccessGeneration.get()
      );
      assert.deepEqual(
        failOverviewUpdates[0].realClosets.map((c) => c.closetKey),
        ['personal_103', 'shared_rejoin_fail']
      );
      assert.deepEqual(failSwitchedKeys, ['shared_rejoin_fail']);
      assert.deepEqual(
        isolated.filterDeniedClosets(rejoinFailOverview.realClosets).map((c) => c.closetKey),
        ['personal_103', 'shared_rejoin_fail']
      );
      const stillDenied = JSON.parse(
        fakeStorage.getItem('ainventory_lost_closets_v1_m%3A103') || '{}'
      ) as { keys?: string[] };
      assert.deepEqual(stillDenied.keys, ['shared_rejoin_fail']);

      // Retry succeeds once IndexedDB recovers, clearing the denied entry.
      idbState.failDeletes = false;
      await failHandlers.handleClosetsOverviewUpdated(
        rejoinFailOverview,
        'shared_rejoin_fail',
        isolated.closetAccessGeneration.get()
      );
      assert.equal(fakeStorage.getItem('ainventory_lost_closets_v1_m%3A103'), null);
      assert.deepEqual(
        isolated.filterDeniedClosets(rejoinFailOverview.realClosets).map((c) => c.closetKey),
        ['personal_103', 'shared_rejoin_fail']
      );
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: seed.factory,
        configurable: true,
        writable: true,
      });
      await isolated.purgeAllLocalUserData();
    }
    assert.ok(refreshCount >= 1);
  });

  it('closes on timeout when denial exists only in IndexedDB without a synced localStorage marker (after one retry)', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    let metaGetCount = 0;
    const idbOnlyTimeoutFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: (_names: string | string[], mode?: IDBTransactionMode) => {
              const tx: {
                oncomplete: ((ev: Event) => void) | null;
                onerror: ((ev: Event) => void) | null;
                onabort: ((ev: Event) => void) | null;
                objectStore: () => Record<string, unknown>;
              } = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => ({
                  get: (key: IDBValidKey) => {
                    const opReq: {
                      result: unknown;
                      onsuccess: ((ev: Event) => void) | null;
                      onerror: ((ev: Event) => void) | null;
                    } = { result: undefined, onsuccess: null, onerror: null };
                    if (mode === 'readonly' && String(key).startsWith('__lost_closets_meta__:')) {
                      metaGetCount += 1;
                      return opReq;
                    }
                    queueMicrotask(() => {
                      opReq.result = undefined;
                      opReq.onsuccess?.(new Event('success'));
                    });
                    return opReq;
                  },
                  clear: () => {
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                    return {};
                  },
                }),
              };
              return tx;
            },
          } as unknown as IDBDatabase;
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: idbOnlyTimeoutFactory,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async () =>
        new Response(JSON.stringify({ garments: [{ id: 801 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(104);
    setSampleDemoMode(false);
    setStoredToken('token_idb_only_timeout_104');
    setOfflineDefaultClosetKey('personal_104');

    try {
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_idb_only'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.data?.code === 'CLOSET_ACCESS_UNCONFIRMED' &&
          err.message === '옷장을 확인하지 못했어요. 다시 시도해 주세요.'
      );
      assert.equal(metaGetCount, 2);

      // Own default closet remains allowed immediately even without a synced marker.
      const own = await apiFetch('/garments?closet=personal_104');
      assert.deepEqual(own, { garments: [{ id: 801 }] });
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('runs the closet access check on the pending-changes path when no cached copy exists', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    setCurrentDeviceMemberId(105);
    setSampleDemoMode(false);
    setStoredToken('token_pending_path_105');
    setOfflineDefaultClosetKey('personal_105');

    try {
      await enqueueOfflineMutation({
        path: '/garments',
        method: 'POST',
        body: { name: 'Pending item', closet_owner: 'shared_pending' },
      });
      Object.defineProperty(globalThis, 'fetch', {
        value: async (input: unknown, init?: RequestInit) => {
          const url = String(input);
          if (String(init?.method || 'GET').toUpperCase() === 'POST') {
            return new Response(JSON.stringify({ error: 'down' }), {
              status: 503,
              headers: { 'content-type': 'application/json' },
            });
          }
          if (url.includes('/garments?closet=shared_pending')) {
            await purgeDeniedClosetOfflineCache('shared_pending');
            return new Response(JSON.stringify({ garments: [{ id: 808 }] }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({}), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
        configurable: true,
        writable: true,
      });

      await assert.rejects(
        () => apiFetch('/garments?closet=shared_pending'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 403 &&
          err.data?.code === 'CLOSET_ACCESS_REVOKED'
      );
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('allows server GETs for a rejoined closet while clean-up fails, skips cache writes, repairs on next overview, and closes on a new 403', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    const rows = new Map<string, Record<string, unknown>>();
    const putKeys: string[] = [];
    const idbState = { failDeletes: true };
    const trackingFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: (_names: string | string[], mode?: IDBTransactionMode) => {
              let pendingOps = 0;
              let scheduledComplete = false;
              let shouldFail = false;
              const tx: {
                oncomplete: ((ev: Event) => void) | null;
                onerror: ((ev: Event) => void) | null;
                onabort: ((ev: Event) => void) | null;
                objectStore: () => Record<string, unknown>;
              } = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => {
                  const finishOp = () => {
                    pendingOps -= 1;
                    if (pendingOps === 0 && !scheduledComplete) {
                      scheduledComplete = true;
                      queueMicrotask(() => {
                        if (shouldFail) {
                          tx.onerror?.(new Event('error'));
                        } else {
                          tx.oncomplete?.(new Event('complete'));
                        }
                      });
                    }
                  };
                  const run = (fn: () => unknown, failThisTx = false) => {
                    if (failThisTx) shouldFail = true;
                    pendingOps += 1;
                    const opReq: {
                      result: unknown;
                      onsuccess: ((ev: Event) => void) | null;
                      onerror: ((ev: Event) => void) | null;
                    } = { result: undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      opReq.result = fn();
                      opReq.onsuccess?.(new Event('success'));
                      finishOp();
                    });
                    return opReq;
                  };
                  return {
                    get: (key: IDBValidKey) => run(() => rows.get(String(key))),
                    getAll: () =>
                      run(
                        () => Array.from(rows.values()).map((r) => ({ ...r })),
                        mode === 'readwrite' && idbState.failDeletes
                      ),
                    put: (value: Record<string, unknown>) =>
                      run(() => {
                        const k = String(value.key);
                        putKeys.push(k);
                        if (!idbState.failDeletes) rows.set(k, { ...value });
                        return k;
                      }),
                    delete: (key: IDBValidKey) =>
                      run(() => {
                        if (!idbState.failDeletes) rows.delete(String(key));
                        return undefined;
                      }),
                    clear: () =>
                      run(() => {
                        rows.clear();
                        return undefined;
                      }),
                  };
                },
              };
              return tx;
            },
          } as unknown as IDBDatabase;
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: trackingFactory,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(106);
    setSampleDemoMode(false);
    setStoredToken('token_rejoin_flow_106');
    setOfflineDefaultClosetKey('personal_106');

    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
    const retryStart = appSrc.indexOf('  const requestFreshClosetsOverviewOnce = useCallback(');
    const helperEnd = appSrc.indexOf('\n  useEffect(() => {\n    if (!authReady || !isAuthenticatedMember) {', retryStart);
    const updatedStart = appSrc.indexOf('  const handleClosetsOverviewUpdated = useCallback(');
    const inviteStart = appSrc.indexOf('  const handleInviteAccepted = useCallback(', updatedStart);
    const updatedEnd = appSrc.indexOf('\n  const handleClosetUpdated = useCallback(', inviteStart);
    const overviewUpdates: Array<{ realClosets: Array<{ closetKey: string }> }> = [];
    const switchedKeys: string[] = [];
    const baseCtx = {
      useCallback: (fn: unknown) => fn,
      activeUserRef: { current: { id: 106, defaultCloset: 'personal_106', wishlistClosetKey: 'wishlist_u106' } },
      closetsOverviewRef: {
        current: {
          realClosets: [{ closetKey: 'personal_106', closetType: 'personal', isDefaultPersonal: true }],
          wishlistCloset: { closetKey: 'wishlist_u106' },
        },
      },
      staleOverviewRetryGenRef: { current: -1 },
      accessLossHandledClosetRef: { current: '' },
      lastRecoveryTargetClosetRef: { current: '' },
      activeRealClosetKeyRef: { current: 'personal_106' },
      closetAccessGeneration,
      confirmClosetMembershipFromServer,
      filterDeniedClosets,
      purgeLostClosetsOfflineCache,
      resolveLostClosetBucketKey,
      setRefreshKey: () => {},
      setClosetsOverview: (next: { realClosets: Array<{ closetKey: string }> }) => {
        overviewUpdates.push(next);
      },
      setActiveRealClosetKey: (key: string) => {
        switchedKeys.push(key);
      },
      saveStoredRealClosetKey: () => {},
      setWardrobeMode: () => {},
      setActiveTab: () => {},
      clearPendingInviteToken: () => {},
      setPendingInviteToken: () => {},
      isEmbedMode: true,
      appBasePath: '/app',
      lang: 'ko',
      tx: (_lang: string, ko: string) => ko,
      showToast: () => {},
      user: { id: 106 },
    };
    const helpers = vm.runInNewContext(
      `${appSrc.slice(retryStart, helperEnd)}\n({ requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview })`,
      baseCtx
    ) as {
      requestFreshClosetsOverviewOnce: () => boolean;
      purgeLostClosetsFromOverview: (...args: unknown[]) => Promise<unknown>;
    };
    const handlers = vm.runInNewContext(
      `${appSrc.slice(updatedStart, updatedEnd)}\n({ handleClosetsOverviewUpdated, handleInviteAccepted })`,
      { ...baseCtx, ...helpers }
    ) as {
      handleClosetsOverviewUpdated: (
        overview: { realClosets: Array<{ closetKey: string }> },
        switchToClosetKey?: string,
        expectedGeneration?: number
      ) => Promise<void>;
      handleInviteAccepted: (
        res: {
          realClosets: Array<{ closetKey: string }>;
          closet?: { closetKey: string; name?: string };
          mode?: string;
        },
        expectedGeneration?: number
      ) => Promise<void>;
    };

    const rejoinOverview = {
      realClosets: [
        { closetKey: 'personal_106', closetType: 'personal', isDefaultPersonal: true },
        { closetKey: 'shared_rejoin_106', closetType: 'shared', isDefaultPersonal: false },
      ],
      closet: { closetKey: 'shared_rejoin_106', name: 'Rejoined 106' },
      mode: 'invite',
    };

    Object.defineProperty(globalThis, 'fetch', {
      value: async (input: unknown) => {
        const url = String(input);
        if (url.includes('/closets')) {
          return new Response(JSON.stringify(rejoinOverview), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ garments: [{ id: 909 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      configurable: true,
      writable: true,
    });

    try {
      await purgeDeniedClosetOfflineCache('shared_rejoin_106');
      await handlers.handleInviteAccepted(rejoinOverview, closetAccessGeneration.get());
      assert.deepEqual(
        overviewUpdates[0].realClosets.map((c) => c.closetKey),
        ['personal_106', 'shared_rejoin_106']
      );
      assert.deepEqual(switchedKeys, ['shared_rejoin_106']);

      // While clean-up is still failing: fresh server GET and /closets work, but nothing is written to cache.
      putKeys.length = 0;
      const gRes = await apiFetch('/garments?closet=shared_rejoin_106');
      assert.deepEqual(gRes, { garments: [{ id: 909 }] });
      const cRes = await apiFetch('/closets');
      assert.deepEqual(cRes, rejoinOverview);
      await new Promise((resolve) => setTimeout(resolve, 15));
      assert.equal(putKeys.includes('/garments?closet=shared_rejoin_106'), false);
      assert.equal(putKeys.includes('/closets'), false);
      assert.equal(await readCachedResponse('/garments?closet=shared_rejoin_106'), null);
      assert.equal(await readCachedResponse('/closets'), null);

      // Next overview after IndexedDB recovers cleans up the denied list and writes resume.
      idbState.failDeletes = false;
      await handlers.handleClosetsOverviewUpdated(
        rejoinOverview,
        'shared_rejoin_106',
        closetAccessGeneration.get()
      );
      assert.equal(fakeStorage.getItem('ainventory_lost_closets_v1_m%3A106'), null);
      assert.equal(fakeStorage.getItem('ainventory_closet_sync_v1_m%3A106'), '1');
      putKeys.length = 0;
      await apiFetch('/garments?closet=shared_rejoin_106');
      await new Promise((resolve) => setTimeout(resolve, 15));
      assert.equal(putKeys.includes('/garments?closet=shared_rejoin_106'), true);

      // Rejoin under failing clean-up again, then a new 403 removes the confirmation and closes again.
      idbState.failDeletes = true;
      await purgeDeniedClosetOfflineCache('shared_rejoin_106');
      await handlers.handleInviteAccepted(rejoinOverview, closetAccessGeneration.get());
      assert.deepEqual(await apiFetch('/garments?closet=shared_rejoin_106'), {
        garments: [{ id: 909 }],
      });
      await purgeDeniedClosetOfflineCache('shared_rejoin_106');
      assert.deepEqual(
        filterDeniedClosets(rejoinOverview.realClosets).map((c) => c.closetKey),
        ['personal_106']
      );
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_rejoin_106'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 403 &&
          err.data?.code === 'CLOSET_ACCESS_REVOKED'
      );
    } finally {
      idbState.failDeletes = false;
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('does not leak a server confirmation into another account when the member switches during purge await', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(107);
    setOfflineUserScope('token_switch_107');
    fakeStorage.setItem(
      'ainventory_lost_closets_v1_m%3A207',
      JSON.stringify({ keys: ['shared_cross_acct'], blockMixedAndUnscoped: true, updatedAt: Date.now() })
    );

    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
    const retryStart = appSrc.indexOf('  const requestFreshClosetsOverviewOnce = useCallback(');
    const helperEnd = appSrc.indexOf('\n  useEffect(() => {\n    if (!authReady || !isAuthenticatedMember) {', retryStart);
    const updatedStart = appSrc.indexOf('  const handleClosetsOverviewUpdated = useCallback(');
    const inviteStart = appSrc.indexOf('  const handleInviteAccepted = useCallback(', updatedStart);
    const updatedEnd = appSrc.indexOf('\n  const handleClosetUpdated = useCallback(', inviteStart);

    const activeUserRef = { current: { id: 107, defaultCloset: 'personal_107', wishlistClosetKey: 'wishlist_u107' } };
    const overviewUpdates: unknown[] = [];
    const switchedKeys: string[] = [];
    const baseCtx = {
      useCallback: (fn: unknown) => fn,
      activeUserRef,
      closetsOverviewRef: {
        current: {
          realClosets: [{ closetKey: 'personal_107', closetType: 'personal', isDefaultPersonal: true }],
          wishlistCloset: { closetKey: 'wishlist_u107' },
        },
      },
      staleOverviewRetryGenRef: { current: -1 },
      accessLossHandledClosetRef: { current: '' },
      lastRecoveryTargetClosetRef: { current: '' },
      activeRealClosetKeyRef: { current: 'personal_107' },
      closetAccessGeneration,
      confirmClosetMembershipFromServer,
      filterDeniedClosets,
      resolveLostClosetBucketKey,
      purgeLostClosetsOfflineCache: async (
        _valid: string[],
        _known: string[],
        _opts: { expectedGeneration?: number },
        onResult?: (status: { confirmed: boolean; skippedStale: boolean; committedGeneration?: number }) => void
      ) => {
        // Member switches from 107 to 207 while both share generation 0.
        activeUserRef.current = { id: 207, defaultCloset: 'personal_207', wishlistClosetKey: 'wishlist_u207' };
        setCurrentDeviceMemberId(207);
        onResult?.({ confirmed: false, skippedStale: false, committedGeneration: 0 });
        return { removedCount: 0, lostClosetKeys: [] };
      },
      setRefreshKey: () => {},
      setClosetsOverview: (next: unknown) => {
        overviewUpdates.push(next);
      },
      setActiveRealClosetKey: (key: string) => {
        switchedKeys.push(key);
      },
      saveStoredRealClosetKey: () => {},
      setWardrobeMode: () => {},
      setActiveTab: () => {},
      clearPendingInviteToken: () => {},
      setPendingInviteToken: () => {},
      isEmbedMode: true,
      appBasePath: '/app',
      lang: 'ko',
      tx: (_lang: string, ko: string) => ko,
      showToast: () => {},
      user: { id: 107 },
    };
    const helpers = vm.runInNewContext(
      `${appSrc.slice(retryStart, helperEnd)}\n({ requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview })`,
      baseCtx
    ) as {
      requestFreshClosetsOverviewOnce: () => boolean;
      purgeLostClosetsFromOverview: (...args: unknown[]) => Promise<unknown>;
    };
    const handlers = vm.runInNewContext(
      `${appSrc.slice(updatedStart, updatedEnd)}\n({ handleClosetsOverviewUpdated, handleInviteAccepted })`,
      { ...baseCtx, ...helpers }
    ) as {
      handleInviteAccepted: (
        res: { realClosets: Array<{ closetKey: string }>; closet?: { closetKey: string } },
        expectedGeneration?: number
      ) => Promise<void>;
    };

    await handlers.handleInviteAccepted(
      {
        realClosets: [
          { closetKey: 'personal_107' },
          { closetKey: 'shared_cross_acct' },
        ],
        closet: { closetKey: 'shared_cross_acct' },
      },
      0
    );

    assert.equal(overviewUpdates.length, 0);
    assert.equal(switchedKeys.length, 0);
    assert.deepEqual(
      filterDeniedClosets([{ closetKey: 'shared_cross_acct' }], 'm:207'),
      []
    );
  });

  it('ignores a prior confirmation after a newer cross-tab 403 bumps the generation', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const fakeIdb = createFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb.factory,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, 'fetch', {
      value: async () =>
        new Response(JSON.stringify({ garments: [{ id: 1080 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(108);
    setSampleDemoMode(false);
    setStoredToken('token_newer_403_108');
    setOfflineDefaultClosetKey('personal_108');

    try {
      fakeStorage.setItem(
        'ainventory_lost_closets_v1_m%3A108',
        JSON.stringify({ keys: ['shared_c108'], blockMixedAndUnscoped: true, updatedAt: Date.now() })
      );
      fakeStorage.setItem('ainventory_closet_gen_v1_m%3A108', '2');
      confirmClosetMembershipFromServer(['shared_c108'], 2, 'm:108');
      assert.deepEqual(
        filterDeniedClosets([{ closetKey: 'personal_108' }, { closetKey: 'shared_c108' }], 'm:108').map(
          (c) => c.closetKey
        ),
        ['personal_108', 'shared_c108']
      );
      assert.deepEqual(await apiFetch('/garments?closet=shared_c108'), { garments: [{ id: 1080 }] });

      // Another tab records a newer 403 at generation 3 without touching this tab's in-memory map.
      fakeStorage.setItem('ainventory_closet_gen_v1_m%3A108', '3');
      assert.deepEqual(
        filterDeniedClosets([{ closetKey: 'personal_108' }, { closetKey: 'shared_c108' }], 'm:108').map(
          (c) => c.closetKey
        ),
        ['personal_108']
      );
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_c108'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 403 &&
          err.data?.code === 'CLOSET_ACCESS_REVOKED'
      );
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('shows a fresh 200 for a rejoined closet when indexedDB.open fails while keeping saved copies shut', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const openFailFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => req.onerror?.(new Event('error')));
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: openFailFactory,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, 'fetch', {
      value: async () =>
        new Response(JSON.stringify({ garments: [{ id: 1090 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(109);
    setSampleDemoMode(false);
    setStoredToken('token_open_fail_rejoin_109');
    setOfflineDefaultClosetKey('personal_109');

    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
    const retryStart = appSrc.indexOf('  const requestFreshClosetsOverviewOnce = useCallback(');
    const helperEnd = appSrc.indexOf('\n  useEffect(() => {\n    if (!authReady || !isAuthenticatedMember) {', retryStart);
    const updatedStart = appSrc.indexOf('  const handleClosetsOverviewUpdated = useCallback(');
    const inviteStart = appSrc.indexOf('  const handleInviteAccepted = useCallback(', updatedStart);
    const updatedEnd = appSrc.indexOf('\n  const handleClosetUpdated = useCallback(', inviteStart);
    const overviewUpdates: Array<{ realClosets: Array<{ closetKey: string }> }> = [];
    const switchedKeys: string[] = [];
    const baseCtx = {
      useCallback: (fn: unknown) => fn,
      activeUserRef: { current: { id: 109, defaultCloset: 'personal_109', wishlistClosetKey: 'wishlist_u109' } },
      closetsOverviewRef: {
        current: {
          realClosets: [{ closetKey: 'personal_109', closetType: 'personal', isDefaultPersonal: true }],
          wishlistCloset: { closetKey: 'wishlist_u109' },
        },
      },
      staleOverviewRetryGenRef: { current: -1 },
      accessLossHandledClosetRef: { current: '' },
      lastRecoveryTargetClosetRef: { current: '' },
      activeRealClosetKeyRef: { current: 'personal_109' },
      closetAccessGeneration,
      confirmClosetMembershipFromServer,
      filterDeniedClosets,
      purgeLostClosetsOfflineCache,
      resolveLostClosetBucketKey,
      setRefreshKey: () => {},
      setClosetsOverview: (next: { realClosets: Array<{ closetKey: string }> }) => {
        overviewUpdates.push(next);
      },
      setActiveRealClosetKey: (key: string) => {
        switchedKeys.push(key);
      },
      saveStoredRealClosetKey: () => {},
      setWardrobeMode: () => {},
      setActiveTab: () => {},
      clearPendingInviteToken: () => {},
      setPendingInviteToken: () => {},
      isEmbedMode: true,
      appBasePath: '/app',
      lang: 'ko',
      tx: (_lang: string, ko: string) => ko,
      showToast: () => {},
      user: { id: 109 },
    };
    const helpers = vm.runInNewContext(
      `${appSrc.slice(retryStart, helperEnd)}\n({ requestFreshClosetsOverviewOnce, purgeLostClosetsFromOverview })`,
      baseCtx
    ) as {
      requestFreshClosetsOverviewOnce: () => boolean;
      purgeLostClosetsFromOverview: (...args: unknown[]) => Promise<unknown>;
    };
    const handlers = vm.runInNewContext(
      `${appSrc.slice(updatedStart, updatedEnd)}\n({ handleClosetsOverviewUpdated, handleInviteAccepted })`,
      { ...baseCtx, ...helpers }
    ) as {
      handleInviteAccepted: (
        res: { realClosets: Array<{ closetKey: string }>; closet?: { closetKey: string } },
        expectedGeneration?: number
      ) => Promise<void>;
    };

    try {
      await purgeDeniedClosetOfflineCache('shared_open_109');
      await handlers.handleInviteAccepted(
        {
          realClosets: [
            { closetKey: 'personal_109' },
            { closetKey: 'shared_open_109' },
          ],
          closet: { closetKey: 'shared_open_109' },
        },
        closetAccessGeneration.get()
      );
      assert.deepEqual(
        overviewUpdates[0].realClosets.map((c) => c.closetKey),
        ['personal_109', 'shared_open_109']
      );
      assert.deepEqual(switchedKeys, ['shared_open_109']);
      assert.deepEqual(await apiFetch('/garments?closet=shared_open_109'), {
        garments: [{ id: 1090 }],
      });
      assert.equal(await readCachedResponse('/garments?closet=shared_open_109'), null);
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('removes the clean synced marker and refreshes localStorage when a later meta read finds a denial', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const originalFetch = globalThis.fetch;
    const rows = new Map<string, Record<string, unknown>>([
      [
        '/garments?closet=personal_110',
        {
          key: '/garments?closet=personal_110',
          data: { garments: [{ id: 110 }] },
          userScope: 'token_marker_refresh_110',
          updatedAt: Date.now(),
        },
      ],
    ]);
    let hangMeta = false;
    const mutableMetaFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: (_names: string | string[], mode?: IDBTransactionMode) => {
              const tx: {
                oncomplete: ((ev: Event) => void) | null;
                onerror: ((ev: Event) => void) | null;
                onabort: ((ev: Event) => void) | null;
                objectStore: () => Record<string, unknown>;
              } = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => ({
                  get: (key: IDBValidKey) => {
                    const opReq: {
                      result: unknown;
                      onsuccess: ((ev: Event) => void) | null;
                      onerror: ((ev: Event) => void) | null;
                    } = { result: undefined, onsuccess: null, onerror: null };
                    const k = String(key);
                    if (hangMeta && mode === 'readonly' && k.startsWith('__lost_closets_meta__:')) {
                      return opReq;
                    }
                    queueMicrotask(() => {
                      opReq.result = rows.get(k);
                      opReq.onsuccess?.(new Event('success'));
                    });
                    return opReq;
                  },
                  clear: () => {
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                    return {};
                  },
                }),
              };
              return tx;
            },
          } as unknown as IDBDatabase;
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: mutableMetaFactory,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async () =>
        new Response(JSON.stringify({ garments: [{ id: 1100 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(110);
    setSampleDemoMode(false);
    setStoredToken('token_marker_refresh_110');
    setOfflineDefaultClosetKey('personal_110');

    try {
      // First good meta read finds nothing denied and writes the clean marker.
      assert.deepEqual(await readCachedResponse('/garments?closet=personal_110'), {
        garments: [{ id: 110 }],
      });
      assert.equal(fakeStorage.getItem('ainventory_closet_sync_v1_m%3A110'), '1');

      // Another tab records a denial only in IndexedDB.
      rows.set('__lost_closets_meta__:m%3A110', {
        key: '__lost_closets_meta__:m%3A110',
        data: { keys: ['shared_tab_b'], blockMixedAndUnscoped: false, generation: 1 },
        userScope: 'system',
        updatedAt: Date.now(),
      });

      // Later good meta read must remove the clean marker and refresh localStorage.
      assert.deepEqual(await readCachedResponse('/garments?closet=personal_110'), {
        garments: [{ id: 110 }],
      });
      assert.equal(fakeStorage.getItem('ainventory_closet_sync_v1_m%3A110'), null);
      const refreshedLocal = JSON.parse(
        fakeStorage.getItem('ainventory_lost_closets_v1_m%3A110') || '{}'
      ) as { keys?: string[] };
      assert.deepEqual(refreshedLocal.keys, ['shared_tab_b']);

      // Subsequent timeout closes instead of trusting the removed clean marker.
      hangMeta = true;
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_tab_b'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 403 &&
          err.data?.code === 'CLOSET_ACCESS_REVOKED'
      );
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_other_110'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.data?.code === 'CLOSET_ACCESS_UNCONFIRMED'
      );
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });

  it('skips memory cache reads and writes for shared, mixed, and unscoped keys when indexedDB.open fails while keeping personal, guest, no-IDB, and fresh 200 paths', async () => {
    const fakeStorage = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    const openFailFactory = {
      open: () => {
        const req: {
          result: IDBDatabase | null;
          onupgradeneeded: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => req.onerror?.(new Event('error')));
        return req;
      },
      deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
    } as unknown as IDBFactory;
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, 'fetch', {
      value: async () =>
        new Response(JSON.stringify({ garments: [{ id: 1110 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(111);
    setSampleDemoMode(false);
    setStoredToken('token_lb13_open_fail_111');
    setOfflineDefaultClosetKey('personal_111');
    fakeStorage.setItem('ainventory_closet_sync_v1_m%3A111', '1');

    try {
      // Seed memory cache while indexedDB does not exist at all.
      delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      await writeCachedResponse('/garments?closet=shared_mem_111', { garments: [{ id: 1 }] });
      await writeCachedResponse('/garments?closet=all', { garments: [{ id: 2 }] });
      await writeCachedResponse('/garments/111', { garment: { id: 111 } });
      await writeCachedResponse('/closets', { realClosets: [{ closetKey: 'personal_111' }] });
      await writeCachedResponse('/garments?closet=personal_111', { garments: [{ id: 3 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=shared_mem_111'), {
        garments: [{ id: 1 }],
      });

      // Now indexedDB exists in the browser but cannot be opened.
      Object.defineProperty(globalThis, 'indexedDB', {
        value: openFailFactory,
        configurable: true,
        writable: true,
      });

      assert.equal(await readCachedResponse('/garments?closet=shared_mem_111'), null);
      assert.equal(await readCachedResponse('/garments?closet=all'), null);
      assert.equal(await readCachedResponse('/garments/111'), null);
      assert.equal(await readCachedResponse('/closets'), null);
      assert.deepEqual(await readCachedResponse('/garments?closet=personal_111'), {
        garments: [{ id: 3 }],
      });

      await writeCachedResponse('/garments?closet=shared_new_111', { garments: [{ id: 10 }] });
      await writeCachedResponse('/garments?closet=all', { garments: [{ id: 11 }] });
      await writeCachedResponse('/garments/112', { garment: { id: 112 } });
      await writeCachedResponse('/garments?closet=personal_111', { garments: [{ id: 12 }] });
      assert.equal(await readCachedResponse('/garments?closet=shared_new_111'), null);
      assert.equal(await readCachedResponse('/garments?closet=all'), null);
      assert.equal(await readCachedResponse('/garments/112'), null);
      assert.deepEqual(await readCachedResponse('/garments?closet=personal_111'), {
        garments: [{ id: 12 }],
      });

      // Fresh server 200 is still returned, without saving the shared key in memory.
      assert.deepEqual(await apiFetch('/garments?closet=shared_api_111'), {
        garments: [{ id: 1110 }],
      });
      await new Promise((resolve) => setTimeout(resolve, 15));
      assert.equal(await readCachedResponse('/garments?closet=shared_api_111'), null);

      // Removing indexedDB inspects memoryCacheStore directly and confirms blocked writes were skipped.
      delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      assert.equal(await readCachedResponse('/garments?closet=shared_new_111'), null);
      assert.equal(await readCachedResponse('/garments?closet=shared_api_111'), null);
      assert.equal(await readCachedResponse('/garments/112'), null);
      assert.deepEqual(await readCachedResponse('/garments?closet=all'), { garments: [{ id: 2 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=personal_111'), {
        garments: [{ id: 12 }],
      });
      await writeCachedResponse('/garments?closet=shared_no_idb_111', { garments: [{ id: 13 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=shared_no_idb_111'), {
        garments: [{ id: 13 }],
      });

      // Guests stay as they are when indexedDB exists but cannot be opened.
      await purgeAllLocalUserData();
      Object.defineProperty(globalThis, 'indexedDB', {
        value: openFailFactory,
        configurable: true,
        writable: true,
      });
      await writeCachedResponse('/garments?closet=sample', { garments: [{ id: 20 }] });
      assert.deepEqual(await readCachedResponse('/garments?closet=sample'), {
        garments: [{ id: 20 }],
      });
      await writeCachedResponse('demo:/garments?closet=sample', { garments: [{ id: 21 }] });
      assert.deepEqual(await readCachedResponse('demo:/garments?closet=sample'), {
        garments: [{ id: 21 }],
      });
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
      setStoredToken(null);
    }
  });
});
