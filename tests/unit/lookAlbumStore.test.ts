import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  setAdoptedLegacyDeviceOwnerId,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  clearMemberLooksOnAccountDeletion,
  finishManualSignOutLooks,
  resolveManualSignOutDecision,
} from '../../src/services/deviceMemberData.ts';
import {
  LOOK_ALBUM_CHANNEL_NAME,
  LOOK_ALBUM_CLOSED_EVENT_STORAGE_KEY,
  LOOK_ALBUM_DB_NAME,
  LOOK_ALBUM_DB_VERSION,
  LOOK_ALBUM_META_STORE,
  LOOK_ALBUM_OWNER_DAY_INDEX,
  LOOK_ALBUM_STORE,
  type LookAlbumEntry,
  type PutLookInput,
  addDaysToDayKey,
  buildLookAlbumKey,
  buildLookAlbumSettingsKey,
  closeLookAlbumOwner,
  computeLookAlbumPictureSize,
  countAndBytes,
  dayKeyDiffDays,
  daysInMonth,
  deleteAllLooks,
  deleteAllLooksOnDevice,
  deleteLook,
  encodeLookAlbumFrontPicture,
  findRemembered,
  formatLocalDayKey,
  getLook,
  listLooks,
  listMonths,
  pickRememberedLook,
  putLook,
  readLookAlbumGeneration,
  readLookAlbumOwnerState,
  readLookAlbumSettings,
  reopenLookAlbumOwner,
  requestPersistentStorage,
  resolveLookAlbumJpegBackground,
  subscribeLookAlbumClosed,
  subtractMonthsFromDayKey,
  subtractYearsFromDayKey,
  writeLookAlbumSettings,
} from '../../src/services/lookAlbum/lookAlbumStore.ts';
import { clearAllCachedAiVtonSlices } from '../../src/services/vton2d/sliceCache.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? (map.get(k) ?? null) : null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

interface FakeKeyRange {
  lower: unknown;
  upper: unknown;
  lowerOpen: boolean;
  upperOpen: boolean;
  includes(key: unknown): boolean;
}

function compareIdbKeys(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
      const cmp = compareIdbKeys(a[i], b[i]);
      if (cmp !== 0) return cmp;
    }
    return a.length - b.length;
  }
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function createFakeIdbKeyRangeClass() {
  class FakeRange implements FakeKeyRange {
    lower: unknown;
    upper: unknown;
    lowerOpen: boolean;
    upperOpen: boolean;
    constructor(lower: unknown, upper: unknown, lowerOpen = false, upperOpen = false) {
      this.lower = lower;
      this.upper = upper;
      this.lowerOpen = lowerOpen;
      this.upperOpen = upperOpen;
    }
    includes(key: unknown): boolean {
      const lowCmp = compareIdbKeys(key, this.lower);
      if (this.lowerOpen ? lowCmp <= 0 : lowCmp < 0) return false;
      const highCmp = compareIdbKeys(key, this.upper);
      if (this.upperOpen ? highCmp >= 0 : highCmp > 0) return false;
      return true;
    }
    static only(value: unknown): FakeRange {
      return new FakeRange(value, value, false, false);
    }
    static bound(
      lower: unknown,
      upper: unknown,
      lowerOpen = false,
      upperOpen = false
    ): FakeRange {
      return new FakeRange(lower, upper, lowerOpen, upperOpen);
    }
  }
  return FakeRange;
}

function extractIndexKey(row: Record<string, unknown>, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath)) return keyPath.map((field) => row[field]);
  return row[keyPath];
}

function makeNamedError(name: string, message = name): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

interface FakeIndexedDbOptions {
  openError?: Error | null;
  putFailureMode?: 'none' | 'async_quota' | 'sync_quota' | 'abort_quota' | 'async_other';
  onBeforeOpenSuccess?: (dbName: string) => void;
  onBeforeGetSuccess?: (storeName: string, key: unknown) => void;
  onBeforeCursorSuccess?: (storeName: string, indexName: string) => void;
  onBeforeTxComplete?: (storeName: string, mode: string) => void;
}

function createFakeIndexedDb(initialOpts: FakeIndexedDbOptions = {}) {
  interface FakeIndexMeta {
    name: string;
    keyPath: string | string[];
  }
  interface FakeStore {
    keyPath: string;
    rows: Map<unknown, Record<string, unknown>>;
    indexes: Map<string, FakeIndexMeta>;
  }

  const dbs = new Map<string, Map<string, FakeStore>>();
  const openCounts = new Map<string, number>();
  const opts: FakeIndexedDbOptions = { ...initialOpts };

  function ensureDb(name: string): Map<string, FakeStore> {
    let stores = dbs.get(name);
    if (!stores) {
      stores = new Map();
      dbs.set(name, stores);
    }
    return stores;
  }

  function makeHandle(stores: Map<string, FakeStore>) {
    return {
      onclose: null as (() => void) | null,
      objectStoreNames: {
        contains: (name: string) => stores.has(name),
      },
      createObjectStore(name: string, options?: { keyPath?: string }) {
        const store: FakeStore = stores.get(name) ?? {
          keyPath: options?.keyPath ?? 'key',
          rows: new Map(),
          indexes: new Map(),
        };
        stores.set(name, store);
        return {
          createIndex(indexName: string, keyPath: string | string[]) {
            store.indexes.set(indexName, { name: indexName, keyPath });
            return {};
          },
        };
      },
      transaction(storeNames: string | string[], mode = 'readonly') {
        const primaryName = Array.isArray(storeNames) ? storeNames[0] : storeNames;
        let pending = 0;
        let aborted = false;
        let failed = false;
        let completeQueued = false;
        const stagedWrites: Array<() => void> = [];

        const tx = {
          error: null as Error | null,
          oncomplete: null as (() => void) | null,
          onerror: null as ((ev?: Event) => void) | null,
          onabort: null as ((ev?: Event) => void) | null,
          abort() {
            if (aborted || failed) return;
            aborted = true;
            stagedWrites.length = 0;
            queueMicrotask(() => tx.onabort?.());
          },
          objectStore(storeName: string) {
            const store = stores.get(storeName);
            if (!store) throw new Error(`Missing store: ${storeName}`);

            const maybeComplete = () => {
              if (aborted || failed || pending > 0 || completeQueued) return;
              completeQueued = true;
              queueMicrotask(() => {
                if (aborted || failed) return;
                if (mode === 'readwrite') {
                  for (const apply of stagedWrites) apply();
                  stagedWrites.length = 0;
                }
                opts.onBeforeTxComplete?.(primaryName, mode);
                tx.oncomplete?.();
              });
            };

            const schedule = (fn: () => unknown, onBefore?: () => void) => {
              pending += 1;
              const req = {
                result: undefined as unknown,
                error: null as Error | null,
                onsuccess: null as (() => void) | null,
                onerror: null as ((ev?: Event) => void) | null,
              };
              queueMicrotask(() => {
                if (aborted || failed) return;
                try {
                  onBefore?.();
                  req.result = fn();
                  req.onsuccess?.();
                } catch (err) {
                  req.error = err as Error;
                  tx.error = err as Error;
                  failed = true;
                  stagedWrites.length = 0;
                  req.onerror?.({ target: req } as unknown as Event);
                  tx.onerror?.({ target: tx } as unknown as Event);
                  return;
                }
                pending -= 1;
                maybeComplete();
              });
              return req;
            };

            const sortedEntriesForIndex = (indexName: string, range?: FakeKeyRange) => {
              const meta = store.indexes.get(indexName);
              if (!meta) throw new Error(`Missing index: ${indexName}`);
              const list = Array.from(store.rows.entries())
                .map(([primaryKey, row]) => ({
                  primaryKey,
                  indexKey: extractIndexKey(row, meta.keyPath),
                  row,
                }))
                .filter((item) => (!range ? true : range.includes(item.indexKey)));
              list.sort((a, b) => compareIdbKeys(a.indexKey, b.indexKey));
              return list;
            };

            return {
              get: (key: unknown) =>
                schedule(
                  () => store.rows.get(key),
                  () => opts.onBeforeGetSuccess?.(storeName, key)
                ),
              getAll: () => schedule(() => Array.from(store.rows.values())),
              put: (value: Record<string, unknown>) => {
                if (opts.putFailureMode === 'sync_quota') {
                  throw makeNamedError('QuotaExceededError');
                }
                const key = value[store.keyPath];
                if (opts.putFailureMode === 'async_quota') {
                  return schedule(() => {
                    throw makeNamedError('QuotaExceededError');
                  });
                }
                if (opts.putFailureMode === 'async_other') {
                  return schedule(() => {
                    throw makeNamedError('UnknownError', 'disk error');
                  });
                }
                if (opts.putFailureMode === 'abort_quota') {
                  pending += 1;
                  const req = {
                    result: key,
                    error: null as Error | null,
                    onsuccess: null as (() => void) | null,
                    onerror: null as ((ev?: Event) => void) | null,
                  };
                  queueMicrotask(() => {
                    if (aborted || failed) return;
                    tx.error = makeNamedError('QuotaExceededError');
                    aborted = true;
                    stagedWrites.length = 0;
                    tx.onabort?.({ target: tx } as unknown as Event);
                  });
                  return req;
                }
                stagedWrites.push(() => {
                  store.rows.set(key, value);
                });
                return schedule(() => key);
              },
              delete: (key: unknown) => {
                stagedWrites.push(() => {
                  store.rows.delete(key);
                });
                return schedule(() => undefined);
              },
              clear: () => {
                stagedWrites.push(() => {
                  store.rows.clear();
                });
                return schedule(() => undefined);
              },
              count: () => schedule(() => store.rows.size),
              index: (indexName: string) => ({
                getAll: (range?: FakeKeyRange) =>
                  schedule(() => sortedEntriesForIndex(indexName, range).map((item) => item.row)),
                openCursor: (range?: FakeKeyRange, direction: 'next' | 'prev' = 'next') => {
                  const snapshot = sortedEntriesForIndex(indexName, range);
                  if (direction === 'prev') snapshot.reverse();
                  let idx = 0;
                  pending += 1;
                  const req = {
                    result: null as unknown,
                    error: null as Error | null,
                    onsuccess: null as (() => void) | null,
                    onerror: null as ((ev?: Event) => void) | null,
                  };
                  const step = () => {
                    if (aborted || failed) return;
                    opts.onBeforeCursorSuccess?.(storeName, indexName);
                    if (idx >= snapshot.length) {
                      req.result = null;
                      req.onsuccess?.();
                      pending -= 1;
                      maybeComplete();
                      return;
                    }
                    const current = snapshot[idx];
                    idx += 1;
                    let continued = false;
                    const cursor = {
                      value: current.row,
                      key: current.indexKey,
                      primaryKey: current.primaryKey,
                      delete() {
                        stagedWrites.push(() => {
                          store.rows.delete(current.primaryKey);
                        });
                      },
                      continue() {
                        if (continued) return;
                        continued = true;
                        queueMicrotask(step);
                      },
                    };
                    req.result = cursor;
                    req.onsuccess?.();
                    if (!continued) {
                      pending -= 1;
                      maybeComplete();
                    }
                  };
                  queueMicrotask(step);
                  return req;
                },
              }),
            };
          },
        };
        return tx;
      },
      close() {},
    };
  }

  return {
    setOptions(next: Partial<FakeIndexedDbOptions>) {
      Object.assign(opts, next);
    },
    getOpenCount(name: string): number {
      return openCounts.get(name) ?? 0;
    },
    getIndexMeta(dbName: string, storeName: string, indexName: string) {
      return dbs.get(dbName)?.get(storeName)?.indexes.get(indexName) ?? null;
    },
    seedRawRow(dbName: string, storeName: string, keyPath: string, row: Record<string, unknown>) {
      const stores = ensureDb(dbName);
      if (!stores.has(storeName)) {
        stores.set(storeName, { keyPath, rows: new Map(), indexes: new Map() });
      }
      stores.get(storeName)!.rows.set(row[keyPath], row);
    },
    getAllRawRows(dbName: string, storeName: string): Record<string, unknown>[] {
      return Array.from(dbs.get(dbName)?.get(storeName)?.rows.values() ?? []);
    },
    open(name: string) {
      openCounts.set(name, (openCounts.get(name) ?? 0) + 1);
      const req = {
        result: null as ReturnType<typeof makeHandle> | null,
        error: null as Error | null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (opts.openError) {
          req.error = opts.openError;
          req.onerror?.();
          return;
        }
        const isNew = !dbs.has(name);
        const stores = ensureDb(name);
        req.result = makeHandle(stores);
        if (isNew) req.onupgradeneeded?.();
        opts.onBeforeOpenSuccess?.(name);
        req.onsuccess?.();
      });
      return req;
    },
  };
}

interface TestEnv {
  fakeIdb: ReturnType<typeof createFakeIndexedDb>;
  storage: Storage;
  setPersist: (fn?: () => Promise<boolean>) => void;
}

function withBrowserGlobals(
  fn: (env: TestEnv) => Promise<void> | void,
  idbOpts?: FakeIndexedDbOptions
) {
  return async () => {
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const prevKeyRange = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    const fakeIdb = createFakeIndexedDb(idbOpts);
    const storage = createMemoryStorage();
    const persistHolder: { value: { persist?: () => Promise<boolean> } | undefined } = {
      value: undefined,
    };

    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      value: createFakeIdbKeyRangeClass(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        get storage() {
          return persistHolder.value;
        },
      },
      configurable: true,
      writable: true,
    });

    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    try {
      await fn({
        fakeIdb,
        storage,
        setPersist(persistFn) {
          persistHolder.value = persistFn ? { persist: persistFn } : undefined;
        },
      });
    } finally {
      setAdoptedLegacyDeviceOwnerId(null);
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
      if (prevKeyRange) Object.defineProperty(globalThis, 'IDBKeyRange', prevKeyRange);
      else delete (globalThis as Record<string, unknown>).IDBKeyRange;
      if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
      else delete (globalThis as Record<string, unknown>).localStorage;
      if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
      else delete (globalThis as Record<string, unknown>).navigator;
    }
  };
}

function makePictureBlob(payload = 'front-webp', type = 'image/webp'): Blob {
  return new Blob([payload], { type });
}

function makeLookInput(overrides: Partial<PutLookInput> = {}): PutLookInput {
  return {
    ownerId: '101',
    dayKey: '2026-12-27',
    createdAt: 1_700_000_000_000,
    picture: makePictureBlob('front-picture-bytes'),
    garments: [{ id: 1, name: '블랙 울 코트', category: 'outer', brand: 'Studio' }],
    weather: { conditionKey: 'clear', tempC: 4, city: 'Seoul' },
    styleMode: 'photorealistic',
    avatarConfigHash: 'av_hash_1',
    outfitComboId: 'outfit_abc',
    outfitLabel: '데일리 코트 코디',
    bodyEstimated: false,
    worn: true,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<LookAlbumEntry> = {}): LookAlbumEntry {
  const input = makeLookInput(overrides);
  const ownerId = String(input.ownerId);
  return {
    key: buildLookAlbumKey(ownerId, input.dayKey, input.outfitComboId),
    ownerId,
    dayKey: input.dayKey,
    createdAt: input.createdAt ?? 1_700_000_000_000,
    picture: input.picture,
    bytes: input.picture.size,
    garments: [...input.garments],
    weather: input.weather ?? null,
    styleMode: input.styleMode,
    avatarConfigHash: input.avatarConfigHash,
    outfitComboId: input.outfitComboId,
    outfitLabel: input.outfitLabel,
    bodyEstimated: input.bodyEstimated,
    worn: input.worn,
  };
}

describe('lookAlbumStore pure helpers', () => {
  it('computes calendar date arithmetic across leap years and month-end clamps', () => {
    assert.equal(daysInMonth(2024, 2), 29);
    assert.equal(daysInMonth(2025, 2), 28);
    assert.equal(daysInMonth(2026, 4), 30);

    assert.equal(subtractYearsFromDayKey('2024-02-29', 1), '2023-02-28');
    assert.equal(subtractYearsFromDayKey('2028-02-29', 1), '2027-02-28');
    assert.equal(subtractYearsFromDayKey('2025-02-28', 1), '2024-02-28');

    assert.equal(subtractMonthsFromDayKey('2026-03-31', 1), '2026-02-28');
    assert.equal(subtractMonthsFromDayKey('2024-03-31', 1), '2024-02-29');
    assert.equal(subtractMonthsFromDayKey('2026-05-31', 1), '2026-04-30');
    assert.equal(subtractMonthsFromDayKey('2026-01-15', 1), '2025-12-15');
    assert.equal(subtractMonthsFromDayKey('2026-05-31', 3), '2026-02-28');
    assert.equal(subtractMonthsFromDayKey('2024-05-31', 3), '2024-02-29');
    assert.equal(subtractMonthsFromDayKey('2026-02-30', 1), null);

    assert.equal(addDaysToDayKey('2026-09-27', -3), '2026-09-24');
    assert.equal(addDaysToDayKey('2026-09-27', 3), '2026-09-30');
    assert.equal(dayKeyDiffDays('2026-09-30', '2026-09-27'), 3);
    assert.equal(dayKeyDiffDays('2026-09-24', '2026-09-27'), -3);

    const localSample = new Date(2026, 0, 5, 23, 59, 0);
    assert.equal(formatLocalDayKey(localSample), '2026-01-05');
  });

  it('picks remembered look by priority (year > month > nearest season within 3 days) and worn-then-newest on same day', () => {
    const yearWornOld = makeEntry({
      dayKey: '2025-12-27',
      outfitComboId: 'y_worn_old',
      worn: true,
      createdAt: 100,
    });
    const yearUnwornNew = makeEntry({
      dayKey: '2025-12-27',
      outfitComboId: 'y_unworn_new',
      worn: false,
      createdAt: 999,
    });
    const monthEntry = makeEntry({
      dayKey: '2026-11-27',
      outfitComboId: 'm_1',
      worn: true,
      createdAt: 500,
    });
    const seasonExact = makeEntry({
      dayKey: '2026-09-27',
      outfitComboId: 's_0',
      worn: false,
      createdAt: 100,
    });

    const yearHit = pickRememberedLook(
      [seasonExact, monthEntry, yearUnwornNew, yearWornOld],
      '2026-12-27'
    );
    assert.equal(yearHit?.kind, 'year');
    assert.equal(yearHit?.entry.outfitComboId, 'y_worn_old');

    const monthHit = pickRememberedLook([seasonExact, monthEntry], '2026-12-27');
    assert.equal(monthHit?.kind, 'month');
    assert.equal(monthHit?.entry.outfitComboId, 'm_1');

    // Nearest within 3 days around 2026-09-27; tie prefers the later date (+2 over -2).
    const sMinus4 = makeEntry({ dayKey: '2026-09-23', outfitComboId: 's_m4' });
    const sPlus4 = makeEntry({ dayKey: '2026-10-01', outfitComboId: 's_p4' });
    assert.equal(pickRememberedLook([sMinus4, sPlus4], '2026-12-27'), null);

    const sMinus2 = makeEntry({ dayKey: '2026-09-25', outfitComboId: 's_m2', worn: true });
    const sPlus2 = makeEntry({ dayKey: '2026-09-29', outfitComboId: 's_p2', worn: false });
    const tiedSeason = pickRememberedLook([sMinus2, sPlus2], '2026-12-27');
    assert.equal(tiedSeason?.kind, 'season');
    assert.equal(tiedSeason?.dayOffset, 2);
    assert.equal(tiedSeason?.entry.outfitComboId, 's_p2');

    const sPlus1Old = makeEntry({
      dayKey: '2026-09-28',
      outfitComboId: 's_p1_old',
      worn: false,
      createdAt: 10,
    });
    const sPlus1New = makeEntry({
      dayKey: '2026-09-28',
      outfitComboId: 's_p1_new',
      worn: false,
      createdAt: 20,
    });
    const nearestSeason = pickRememberedLook([sMinus2, sPlus1Old, sPlus1New], '2026-12-27');
    assert.equal(nearestSeason?.kind, 'season');
    assert.equal(nearestSeason?.dayOffset, 1);
    assert.equal(nearestSeason?.entry.outfitComboId, 's_p1_new');

    // Feb 29 -> Feb 28 and Mar 31 -> last day of February.
    const feb28 = makeEntry({ dayKey: '2023-02-28', outfitComboId: 'feb28' });
    assert.equal(pickRememberedLook([feb28], '2024-02-29')?.kind, 'year');

    const feb28Month = makeEntry({ dayKey: '2026-02-28', outfitComboId: 'feb28_m' });
    assert.equal(pickRememberedLook([feb28Month], '2026-03-31')?.kind, 'month');

    const feb29Leap = makeEntry({ dayKey: '2024-02-29', outfitComboId: 'feb29_m' });
    assert.equal(pickRememberedLook([feb29Leap], '2024-03-31')?.kind, 'month');
  });

  it('scales image dimensions so the longest side is at most 1024 px', () => {
    assert.deepEqual(computeLookAlbumPictureSize(2048, 1024), {
      width: 1024,
      height: 512,
      scaled: true,
    });
    assert.deepEqual(computeLookAlbumPictureSize(1500, 2000), {
      width: 768,
      height: 1024,
      scaled: true,
    });
    assert.deepEqual(computeLookAlbumPictureSize(720, 960), {
      width: 720,
      height: 960,
      scaled: false,
    });
    assert.deepEqual(computeLookAlbumPictureSize(1024, 1024), {
      width: 1024,
      height: 1024,
      scaled: false,
    });
    assert.deepEqual(computeLookAlbumPictureSize(3000, 1), {
      width: 1024,
      height: 1,
      scaled: true,
    });
    assert.deepEqual(computeLookAlbumPictureSize(0, 500), {
      width: 0,
      height: 0,
      scaled: false,
    });
    assert.deepEqual(computeLookAlbumPictureSize(Number.NaN, 500), {
      width: 0,
      height: 0,
      scaled: false,
    });
  });

  it('encodes front picture as WebP quality 0.85 at most 1024 px in browser and returns null in Node', async () => {
    assert.equal(await encodeLookAlbumFrontPicture(makePictureBlob()), null);

    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const prevImg = Object.getOwnPropertyDescriptor(globalThis, 'Image');
    const prevCreateUrl = URL.createObjectURL;
    const prevRevokeUrl = URL.revokeObjectURL;

    let capturedMime = '';
    let capturedQuality = 0;
    let drawCalls = 0;
    let revokedCount = 0;
    const canvasRef = { width: 0, height: 0 };

    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement() {
          return {
            get width() {
              return canvasRef.width;
            },
            set width(v: number) {
              canvasRef.width = v;
            },
            get height() {
              return canvasRef.height;
            },
            set height(v: number) {
              canvasRef.height = v;
            },
            getContext() {
              return {
                drawImage() {
                  drawCalls += 1;
                },
              };
            },
            toBlob(cb: (blob: Blob | null) => void, mime?: string, quality?: number) {
              capturedMime = String(mime);
              capturedQuality = Number(quality);
              assert.equal(canvasRef.width, 1024);
              assert.equal(canvasRef.height, 512);
              queueMicrotask(() => cb(new Blob(['encoded'], { type: 'image/webp' })));
            },
          };
        },
      },
    });
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      value: class MockImage {
        naturalWidth = 2048;
        naturalHeight = 1024;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    });
    URL.createObjectURL = () => 'blob:mock-front';
    URL.revokeObjectURL = () => {
      revokedCount += 1;
    };

    try {
      const encoded = await encodeLookAlbumFrontPicture(makePictureBlob('raw'));
      assert.ok(encoded);
      assert.equal(encoded.type, 'image/webp');
      assert.equal(capturedMime, 'image/webp');
      assert.equal(capturedQuality, 0.85);
      assert.equal(drawCalls, 1);
      assert.equal(revokedCount, 1);
      assert.equal(canvasRef.width, 0);
      assert.equal(canvasRef.height, 0);
    } finally {
      URL.createObjectURL = prevCreateUrl;
      URL.revokeObjectURL = prevRevokeUrl;
      if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
      else delete (globalThis as Record<string, unknown>).document;
      if (prevImg) Object.defineProperty(globalThis, 'Image', prevImg);
      else delete (globalThis as Record<string, unknown>).Image;
    }
  });

  it('re-encodes as JPEG 0.85 when WebP returns PNG, filling theme background only for transparent pixels', async () => {
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const prevImg = Object.getOwnPropertyDescriptor(globalThis, 'Image');
    const prevComputed = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
    const prevCreateUrl = URL.createObjectURL;
    const prevRevokeUrl = URL.revokeObjectURL;

    const runScenario = async (params: {
      theme: 'light' | 'dark';
      alphaValue: number;
      cssCanvas?: string;
    }) => {
      const toBlobCalls: Array<{ mime: string; quality: number }> = [];
      const fillRects: Array<{ fillStyle: string; w: number; h: number }> = [];
      let drawCalls = 0;
      const canvasRef = { width: 0, height: 0 };
      let currentFill = '';
      const docEl = {
        dataset: { theme: params.theme },
        getAttribute(name: string) {
          return name === 'data-theme' ? params.theme : null;
        },
      };

      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: {
          documentElement: docEl,
          createElement() {
            return {
              get width() {
                return canvasRef.width;
              },
              set width(v: number) {
                canvasRef.width = v;
              },
              get height() {
                return canvasRef.height;
              },
              set height(v: number) {
                canvasRef.height = v;
              },
              getContext() {
                return {
                  get fillStyle() {
                    return currentFill;
                  },
                  set fillStyle(v: string) {
                    currentFill = v;
                  },
                  clearRect() {},
                  fillRect(_x: number, _y: number, w: number, h: number) {
                    fillRects.push({ fillStyle: currentFill, w, h });
                  },
                  drawImage() {
                    drawCalls += 1;
                  },
                  getImageData() {
                    return {
                      data: new Uint8ClampedArray([255, 255, 255, params.alphaValue]),
                    };
                  },
                };
              },
              toBlob(cb: (blob: Blob | null) => void, mime?: string, quality?: number) {
                toBlobCalls.push({ mime: String(mime), quality: Number(quality) });
                if (mime === 'image/webp') {
                  queueMicrotask(() => cb(new Blob(['png-fallback'], { type: 'image/png' })));
                } else {
                  queueMicrotask(() => cb(new Blob(['jpeg-ok'], { type: 'image/jpeg' })));
                }
              },
            };
          },
        },
      });
      Object.defineProperty(globalThis, 'getComputedStyle', {
        configurable: true,
        value: () => ({
          getPropertyValue(prop: string) {
            return prop === '--bg-canvas' ? (params.cssCanvas ?? '') : '';
          },
        }),
      });
      Object.defineProperty(globalThis, 'Image', {
        configurable: true,
        value: class MockImage {
          naturalWidth = 600;
          naturalHeight = 800;
          onload: (() => void) | null = null;
          onerror: (() => void) | null = null;
          set src(_v: string) {
            queueMicrotask(() => this.onload?.());
          }
        },
      });
      URL.createObjectURL = () => 'blob:mock-safari';
      URL.revokeObjectURL = () => {};

      const encoded = await encodeLookAlbumFrontPicture(makePictureBlob('raw', 'image/png'));
      return { encoded, toBlobCalls, fillRects, drawCalls, canvasRef };
    };

    try {
      // Transparent cutout in dark theme fills #000000 before JPEG 0.85 encoding.
      const darkTransparent = await runScenario({ theme: 'dark', alphaValue: 0 });
      assert.equal(darkTransparent.encoded?.type, 'image/jpeg');
      assert.deepEqual(darkTransparent.toBlobCalls, [
        { mime: 'image/webp', quality: 0.85 },
        { mime: 'image/jpeg', quality: 0.85 },
      ]);
      assert.deepEqual(darkTransparent.fillRects, [{ fillStyle: '#000000', w: 600, h: 800 }]);
      assert.equal(darkTransparent.drawCalls, 2);
      assert.equal(darkTransparent.canvasRef.width, 0);
      assert.equal(darkTransparent.canvasRef.height, 0);

      // Transparent cutout in light theme honors --bg-canvas CSS value.
      const lightTransparent = await runScenario({
        theme: 'light',
        alphaValue: 128,
        cssCanvas: '#FFFFFF',
      });
      assert.equal(lightTransparent.encoded?.type, 'image/jpeg');
      assert.deepEqual(lightTransparent.fillRects, [{ fillStyle: '#FFFFFF', w: 600, h: 800 }]);

      // Opaque image skips background fill and still re-encodes to JPEG 0.85.
      const opaque = await runScenario({ theme: 'dark', alphaValue: 255 });
      assert.equal(opaque.encoded?.type, 'image/jpeg');
      assert.deepEqual(opaque.fillRects, []);
      assert.equal(opaque.drawCalls, 1);

      assert.equal(resolveLookAlbumJpegBackground('#121214'), '#121214');
    } finally {
      URL.createObjectURL = prevCreateUrl;
      URL.revokeObjectURL = prevRevokeUrl;
      if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
      else delete (globalThis as Record<string, unknown>).document;
      if (prevImg) Object.defineProperty(globalThis, 'Image', prevImg);
      else delete (globalThis as Record<string, unknown>).Image;
      if (prevComputed) Object.defineProperty(globalThis, 'getComputedStyle', prevComputed);
      else delete (globalThis as Record<string, unknown>).getComputedStyle;
    }
  });
});

describe('lookAlbumStore IndexedDB operations', () => {
  it(
    'uses its own database and ownerId+dayKey index, opens once, and survives clearAllCachedAiVtonSlices',
    withBrowserGlobals(async ({ fakeIdb }) => {
      setCurrentDeviceMemberId('101');
      const pic = makePictureBlob('0123456789');
      const input = makeLookInput({
        ownerId: '101',
        dayKey: '2026-12-27',
        outfitComboId: 'outfit_1',
        picture: pic,
      });
      const garmentsMutable = [...input.garments];
      const saved = await putLook({ ...input, garments: garmentsMutable });
      assert.equal(saved.ok, true);
      if (!saved.ok) return;

      garmentsMutable[0].name = 'MUTATED';
      const fetched = await getLook('101', buildLookAlbumKey('101', '2026-12-27', 'outfit_1'));
      assert.ok(fetched);
      assert.equal(fetched.key, '101:2026-12-27:outfit_1');
      assert.equal(fetched.bytes, pic.size);
      assert.equal(fetched.garments[0].name, '블랙 울 코트');
      assert.deepEqual(fetched.weather, { conditionKey: 'clear', tempC: 4, city: 'Seoul' });

      assert.deepEqual(
        fakeIdb.getIndexMeta(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_STORE, LOOK_ALBUM_OWNER_DAY_INDEX),
        { name: LOOK_ALBUM_OWNER_DAY_INDEX, keyPath: ['ownerId', 'dayKey'] }
      );

      await countAndBytes('101');
      await listMonths('101');
      await listLooks('101');
      assert.equal(fakeIdb.getOpenCount(LOOK_ALBUM_DB_NAME), 1);

      await clearAllCachedAiVtonSlices();
      const stillThere = await getLook('101', '101:2026-12-27:outfit_1');
      assert.ok(stillThere);
    })
  );

  it(
    'lists newest first with beforeDay and limit while keeping same-day createdAt ordering exact',
    withBrowserGlobals(async () => {
      setCurrentDeviceMemberId('101');
      await putLook(
        makeLookInput({
          dayKey: '2026-12-25',
          outfitComboId: 'c1',
          createdAt: 100,
          picture: makePictureBlob('aa'),
        })
      );
      await putLook(
        makeLookInput({
          dayKey: '2026-12-25',
          outfitComboId: 'c3',
          createdAt: 300,
          picture: makePictureBlob('bbbb'),
        })
      );
      await putLook(
        makeLookInput({
          dayKey: '2026-12-25',
          outfitComboId: 'c2',
          createdAt: 200,
          picture: makePictureBlob('ccc'),
        })
      );
      await putLook(
        makeLookInput({
          dayKey: '2026-11-10',
          outfitComboId: 'nov1',
          createdAt: 500,
          picture: makePictureBlob('dddd'),
        })
      );
      await putLook(
        makeLookInput({
          dayKey: '2025-12-27',
          outfitComboId: 'yr1',
          createdAt: 600,
          picture: makePictureBlob('eeeee'),
        })
      );

      const topTwo = await listLooks('101', { limit: 2 });
      assert.deepEqual(
        topTwo.map((e) => e.outfitComboId),
        ['c3', 'c2']
      );

      const older = await listLooks('101', { beforeDay: '2026-12-25', limit: 5 });
      assert.deepEqual(
        older.map((e) => e.outfitComboId),
        ['nov1', 'yr1']
      );

      assert.deepEqual(await listLooks('101', { beforeDay: '2026-02-30' }), []);
      assert.deepEqual(await listMonths('101'), ['2026-12', '2026-11', '2025-12']);
      assert.deepEqual(await countAndBytes('101'), { count: 5, bytes: 18 });

      const remembered = await findRemembered('101', '2026-12-27');
      assert.equal(remembered?.kind, 'year');
      assert.equal(remembered?.entry.outfitComboId, 'yr1');
    })
  );

  it(
    'deletes single entry, deletes all for one member only, and deletes all on device',
    withBrowserGlobals(async () => {
      setCurrentDeviceMemberId('101');
      await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-01', outfitComboId: 'a1' }));
      await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-02', outfitComboId: 'a2' }));

      setCurrentDeviceMemberId('202');
      await putLook(makeLookInput({ ownerId: '202', dayKey: '2026-12-01', outfitComboId: 'b1' }));
      // Member 202 cannot delete member 101's entry.
      assert.equal(await deleteLook('202', '101:2026-12-01:a1'), false);

      setCurrentDeviceMemberId('101');
      assert.equal(await deleteLook('101', '101:2026-12-01:a1'), true);
      assert.equal(await getLook('101', '101:2026-12-01:a1'), null);
      assert.deepEqual(await deleteAllLooks('101'), { ok: true, deleted: 1 });
      assert.deepEqual(await deleteAllLooks('101'), { ok: true, deleted: 0 });
      assert.deepEqual(await countAndBytes('101'), { count: 0, bytes: 0 });

      setCurrentDeviceMemberId('202');
      assert.deepEqual((await listLooks('202')).map((e) => e.outfitComboId), ['b1']);

      assert.equal(await deleteAllLooksOnDevice(), true);
      assert.deepEqual(await listLooks('202'), []);
    })
  );

  it(
    'bumps per-owner and global generations in the clean-up transaction and rejects late writes with reason cleared',
    withBrowserGlobals(async () => {
      assert.equal(LOOK_ALBUM_DB_VERSION, 2);
      assert.equal(LOOK_ALBUM_META_STORE, 'meta');

      setCurrentDeviceMemberId('101');
      const gen101Before = await readLookAlbumGeneration('101');
      assert.deepEqual(gen101Before, { owner: 0, global: 0 });
      await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-01', outfitComboId: 'a1' }));

      setCurrentDeviceMemberId('202');
      const gen202Before = await readLookAlbumGeneration('202');
      assert.deepEqual(gen202Before, { owner: 0, global: 0 });

      // Clean-up for member 101 bumps only 101's owner generation.
      setCurrentDeviceMemberId('101');
      assert.deepEqual(await deleteAllLooks('101'), { ok: true, deleted: 1 });
      const gen101After = await readLookAlbumGeneration('101');
      assert.deepEqual(gen101After, { owner: 1, global: 0 });

      // Even after signing out and signing back in as member 101, a late write with the old generation is rejected.
      setCurrentDeviceMemberId('202');
      setCurrentDeviceMemberId('101');
      assert.deepEqual(
        await putLook(
          makeLookInput({
            ownerId: '101',
            dayKey: '2026-12-01',
            outfitComboId: 'late_a1',
            expectedGeneration: gen101Before!,
          })
        ),
        { ok: false, reason: 'cleared' }
      );
      assert.equal(await getLook('101', '101:2026-12-01:late_a1'), null);

      // Member 202's concurrent save is unaffected by member 101's clean-up.
      setCurrentDeviceMemberId('202');
      assert.equal(
        (
          await putLook(
            makeLookInput({
              ownerId: '202',
              dayKey: '2026-12-01',
              outfitComboId: 'b1',
              expectedGeneration: gen202Before!,
            })
          )
        ).ok,
        true
      );

      // Device-wide clear bumps global generation so late writes for any owner are rejected.
      const gen202After = await readLookAlbumGeneration('202');
      assert.equal(await deleteAllLooksOnDevice(), true);
      assert.deepEqual(await readLookAlbumGeneration('202'), { owner: 0, global: 1 });
      assert.deepEqual(
        await putLook(
          makeLookInput({
            ownerId: '202',
            dayKey: '2026-12-01',
            outfitComboId: 'late_b1',
            expectedGeneration: gen202After!,
          })
        ),
        { ok: false, reason: 'cleared' }
      );
      assert.equal(await getLook('202', '202:2026-12-01:late_b1'), null);

      // Fresh writes using the new generation succeed.
      const freshGen202 = await readLookAlbumGeneration('202');
      assert.equal(
        (
          await putLook(
            makeLookInput({
              ownerId: '202',
              dayKey: '2026-12-02',
              outfitComboId: 'fresh_b2',
              expectedGeneration: freshGen202!,
            })
          )
        ).ok,
        true
      );
    })
  );

  it(
    'reports { ok: false, deleted: 0 } on delete transaction failure across store and deviceMemberData wrappers',
    withBrowserGlobals(async () => {
      setCurrentDeviceMemberId('101');
      await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-01', outfitComboId: 'a1' }));
      assert.deepEqual(await finishManualSignOutLooks('101', { keepLookAlbum: true }), {
        status: 'kept',
        ok: true,
        deleted: 0,
        kept: true,
        closed: true,
      });
      assert.deepEqual(await finishManualSignOutLooks('101', { keepLookAlbum: false }), {
        status: 'deleted',
        ok: true,
        deleted: 1,
        kept: false,
        closed: true,
      });
      assert.deepEqual(await finishManualSignOutLooks('101', { keepLookAlbum: false }), {
        status: 'deleted',
        ok: true,
        deleted: 0,
        kept: false,
        closed: true,
      });
      assert.deepEqual(await clearMemberLooksOnAccountDeletion('101'), {
        ok: true,
        deleted: 0,
      });

      const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: {
          open() {
            const req: Record<string, unknown> = {
              result: {
                onclose: null,
                objectStoreNames: { contains: () => true },
                transaction() {
                  throw new Error('tx failed');
                },
              },
              onupgradeneeded: null,
              onsuccess: null,
              onerror: null,
              onblocked: null,
            };
            queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
            return req;
          },
        },
      });
      try {
        assert.deepEqual(await deleteAllLooks('101'), { ok: false, deleted: 0 });
        assert.deepEqual(await clearMemberLooksOnAccountDeletion('101'), {
          ok: false,
          deleted: 0,
        });
        assert.deepEqual(await finishManualSignOutLooks('101', { keepLookAlbum: false }), {
          status: 'failed',
          ok: false,
          deleted: 0,
          kept: false,
          closed: false,
        });
        assert.deepEqual(await finishManualSignOutLooks('101', { keepLookAlbum: true }), {
          status: 'kept',
          ok: false,
          deleted: 0,
          kept: true,
          closed: false,
        });
      } finally {
        if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
        else delete (globalThis as Record<string, unknown>).indexedDB;
      }
    })
  );

  it(
    'preserves worn: true when putLook replaces an entry of the same day and outfit',
    withBrowserGlobals(async () => {
      setCurrentDeviceMemberId('101');
      const first = await putLook(
        makeLookInput({
          ownerId: '101',
          dayKey: '2026-12-27',
          outfitComboId: 'same_outfit',
          picture: makePictureBlob('first'),
          worn: true,
        })
      );
      assert.equal(first.ok, true);

      const replaced = await putLook(
        makeLookInput({
          ownerId: '101',
          dayKey: '2026-12-27',
          outfitComboId: 'same_outfit',
          picture: makePictureBlob('second-picture'),
          worn: false,
        })
      );
      assert.equal(replaced.ok, true);
      if (replaced.ok) {
        assert.equal(replaced.entry.worn, true);
        assert.equal(replaced.entry.bytes, 'second-picture'.length);
      }
      const stored = await getLook('101', '101:2026-12-27:same_outfit');
      assert.equal(stored?.worn, true);
      assert.equal(stored?.bytes, 'second-picture'.length);

      // Replacing an unworn entry keeps worn: false when incoming is false.
      const unwornFirst = await putLook(
        makeLookInput({
          ownerId: '101',
          dayKey: '2026-12-27',
          outfitComboId: 'unworn_outfit',
          worn: false,
        })
      );
      assert.equal(unwornFirst.ok, true);
      const unwornReplaced = await putLook(
        makeLookInput({
          ownerId: '101',
          dayKey: '2026-12-27',
          outfitComboId: 'unworn_outfit',
          worn: false,
        })
      );
      assert.equal(unwornReplaced.ok, true);
      if (unwornReplaced.ok) assert.equal(unwornReplaced.entry.worn, false);
    })
  );

  it(
    'answers {ok:false, reason:"full"} on QuotaExceededError without deleting existing entries and "unavailable" on other errors',
    withBrowserGlobals(async ({ fakeIdb, setPersist }) => {
      let persistCalls = 0;
      setPersist(async () => {
        persistCalls += 1;
        return true;
      });
      setCurrentDeviceMemberId('101');
      const first = await putLook(makeLookInput({ outfitComboId: 'keep_me' }));
      assert.equal(first.ok, true);
      assert.equal(persistCalls, 1);

      for (const mode of ['async_quota', 'sync_quota', 'abort_quota'] as const) {
        fakeIdb.setOptions({ putFailureMode: mode });
        const fullRes = await putLook(makeLookInput({ outfitComboId: `overflow_${mode}` }));
        assert.deepEqual(fullRes, { ok: false, reason: 'full' });
        assert.ok(await getLook('101', '101:2026-12-27:keep_me'));
      }

      fakeIdb.setOptions({ putFailureMode: 'async_other' });
      assert.deepEqual(await putLook(makeLookInput({ outfitComboId: 'broken' })), {
        ok: false,
        reason: 'unavailable',
      });
      assert.ok(await getLook('101', '101:2026-12-27:keep_me'));
      assert.equal(persistCalls, 1);
    })
  );

  it(
    'enforces owner checks before and after waiting, across tabs, and rejects ownerless rows',
    withBrowserGlobals(async ({ fakeIdb, storage }) => {
      setCurrentDeviceMemberId('101');
      await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-27', outfitComboId: 'a1' }));
      // Seed an ownerless record and adopt legacy owner '101': album must still ignore it.
      setAdoptedLegacyDeviceOwnerId('101');
      fakeIdb.seedRawRow(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_STORE, 'key', {
        key: '101:2026-12-26:legacy',
        dayKey: '2026-12-26',
        createdAt: 1,
        picture: makePictureBlob('old'),
        bytes: 3,
        garments: [],
        weather: null,
        styleMode: 'photorealistic',
        avatarConfigHash: 'h',
        outfitComboId: 'legacy',
        outfitLabel: 'legacy',
        bodyEstimated: false,
        worn: false,
      });
      assert.deepEqual((await listLooks('101')).map((e) => e.outfitComboId), ['a1']);

      // Cross-tab owner change blocks reads and writes.
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      assert.deepEqual(await listLooks('101'), []);
      assert.deepEqual(await putLook(makeLookInput({ ownerId: '101', outfitComboId: 'xtab' })), {
        ok: false,
        reason: 'unavailable',
      });
      storage.removeItem(DEVICE_OWNER_STORAGE_KEY);

      // Member switch right before put inside getReq.onsuccess aborts the write.
      fakeIdb.setOptions({
        onBeforeGetSuccess(storeName, key) {
          if (storeName === LOOK_ALBUM_STORE && key === '101:2026-12-27:switch_put') {
            setCurrentDeviceMemberId('202');
          }
        },
      });
      const switchedPut = await putLook(
        makeLookInput({ ownerId: '101', outfitComboId: 'switch_put' })
      );
      assert.deepEqual(switchedPut, { ok: false, reason: 'unavailable' });
      fakeIdb.setOptions({ onBeforeGetSuccess: undefined });
      setCurrentDeviceMemberId('101');
      assert.equal(await getLook('101', '101:2026-12-27:switch_put'), null);

      // Member switch right before delete inside getReq.onsuccess aborts the delete.
      fakeIdb.setOptions({
        onBeforeGetSuccess(storeName, key) {
          if (storeName === LOOK_ALBUM_STORE && key === '101:2026-12-27:a1') {
            setCurrentDeviceMemberId('202');
          }
        },
      });
      assert.equal(await deleteLook('101', '101:2026-12-27:a1'), false);
      fakeIdb.setOptions({ onBeforeGetSuccess: undefined });
      setCurrentDeviceMemberId('101');
      assert.ok(await getLook('101', '101:2026-12-27:a1'));

      // Member switch after transaction completes drops the read result.
      fakeIdb.setOptions({
        onBeforeTxComplete(storeName, mode) {
          if (storeName === LOOK_ALBUM_STORE && mode === 'readonly') {
            setCurrentDeviceMemberId('202');
          }
        },
      });
      assert.equal(await getLook('101', '101:2026-12-27:a1'), null);
      fakeIdb.setOptions({ onBeforeTxComplete: undefined });

      // Key collision belonging to another member cannot be overwritten.
      setCurrentDeviceMemberId('101');
      fakeIdb.seedRawRow(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_STORE, 'key', {
        ...makeEntry({ ownerId: '202', dayKey: '2026-12-27', outfitComboId: 'collided' }),
        key: '101:2026-12-27:collided',
      });
      assert.deepEqual(await putLook(makeLookInput({ ownerId: '101', outfitComboId: 'collided' })), {
        ok: false,
        reason: 'unavailable',
      });
    })
  );

  it(
    'calls navigator.storage.persist() once after the first saved picture and skips it on failure',
    withBrowserGlobals(async ({ fakeIdb, setPersist }) => {
      let calls = 0;
      setPersist(async () => {
        calls += 1;
        return true;
      });
      setCurrentDeviceMemberId('101');

      fakeIdb.setOptions({ putFailureMode: 'async_quota' });
      assert.deepEqual(await putLook(makeLookInput({ outfitComboId: 'fail_first' })), {
        ok: false,
        reason: 'full',
      });
      assert.equal(calls, 0);

      fakeIdb.setOptions({ putFailureMode: 'none' });
      assert.equal((await putLook(makeLookInput({ outfitComboId: 'ok_1' }))).ok, true);
      assert.equal(calls, 1);

      assert.equal((await putLook(makeLookInput({ outfitComboId: 'ok_2' }))).ok, true);
      assert.equal(calls, 1);
      assert.equal(await requestPersistentStorage(), false);
      assert.equal(calls, 1);
    })
  );

  it('answers safely when IndexedDB is missing', async () => {
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId('101');
    try {
      assert.deepEqual(await putLook(makeLookInput()), { ok: false, reason: 'unavailable' });
      assert.deepEqual(await listLooks('101'), []);
      assert.deepEqual(await listMonths('101'), []);
      assert.equal(await getLook('101', '101:2026-12-27:outfit_abc'), null);
      assert.equal(await deleteLook('101', '101:2026-12-27:outfit_abc'), false);
      assert.deepEqual(await countAndBytes('101'), { count: 0, bytes: 0 });
      assert.deepEqual(await deleteAllLooks('101'), { ok: false, deleted: 0 });
      assert.equal(await readLookAlbumGeneration('101'), null);
      assert.equal(await deleteAllLooksOnDevice(), false);
      assert.equal(await findRemembered('101', '2026-12-27'), null);
    } finally {
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
    }
  });

  it(
    'stores per-member settings in localStorage with defaults, owner checks, and try/catch',
    withBrowserGlobals(({ storage }) => {
      setCurrentDeviceMemberId('101');
      assert.deepEqual(readLookAlbumSettings('101'), {
        keep: 'ask',
        keepAfterSignOut: false,
      });

      assert.equal(
        writeLookAlbumSettings('101', { keep: 'on', keepAfterSignOut: true }),
        true
      );
      assert.deepEqual(readLookAlbumSettings('101'), {
        keep: 'on',
        keepAfterSignOut: true,
      });

      // Another member cannot read or overwrite 101's settings.
      setCurrentDeviceMemberId('202');
      assert.deepEqual(readLookAlbumSettings('101'), {
        keep: 'ask',
        keepAfterSignOut: false,
      });
      assert.equal(writeLookAlbumSettings('101', { keep: 'off' }), false);
      assert.deepEqual(readLookAlbumSettings('202'), {
        keep: 'ask',
        keepAfterSignOut: false,
      });

      // Corrupt JSON and invalid enum values fall back to defaults.
      storage.setItem(buildLookAlbumSettingsKey('202'), '{not json');
      assert.deepEqual(readLookAlbumSettings('202'), {
        keep: 'ask',
        keepAfterSignOut: false,
      });
      storage.setItem(
        buildLookAlbumSettingsKey('202'),
        JSON.stringify({ keep: 'invalid', keepAfterSignOut: 'yes' })
      );
      assert.deepEqual(readLookAlbumSettings('202'), {
        keep: 'ask',
        keepAfterSignOut: false,
      });

      // Throwing localStorage is caught cleanly.
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: {
          getItem() {
            throw new Error('blocked');
          },
          setItem() {
            throw new Error('quota');
          },
        },
      });
      assert.deepEqual(readLookAlbumSettings('202'), {
        keep: 'ask',
        keepAfterSignOut: false,
      });
      assert.equal(writeLookAlbumSettings('202', { keep: 'on' }), false);
    })
  );

  it(
    'handles sign-out delete by captured owner, reports not_done without explicit choice, closes owner on delete/keep, reopens only on sign-in, and notifies other tabs',
    withBrowserGlobals(async ({ storage }) => {
      const prevBc = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
      const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');

      const channels = new Map<string, Set<FakeBroadcastChannel>>();
      const posted: Array<{ name: string; data: unknown }> = [];
      class FakeBroadcastChannel {
        name: string;
        onmessage: ((ev: { data: unknown }) => void) | null = null;
        constructor(name: string) {
          this.name = name;
          let group = channels.get(name);
          if (!group) {
            group = new Set();
            channels.set(name, group);
          }
          group.add(this);
        }
        postMessage(data: unknown) {
          posted.push({ name: this.name, data });
          for (const peer of channels.get(this.name) ?? []) {
            if (peer !== this) {
              peer.onmessage?.({ data });
            }
          }
        }
        close() {
          channels.get(this.name)?.delete(this);
        }
      }

      const storageListeners = new Set<(ev: StorageEvent) => void>();
      const fakeWindow = {
        addEventListener(type: string, fn: (ev: StorageEvent) => void) {
          if (type === 'storage') storageListeners.add(fn);
        },
        removeEventListener(type: string, fn: (ev: StorageEvent) => void) {
          if (type === 'storage') storageListeners.delete(fn);
        },
      };

      Object.defineProperty(globalThis, 'BroadcastChannel', {
        value: FakeBroadcastChannel,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: fakeWindow,
        configurable: true,
        writable: true,
      });

      try {
        setCurrentDeviceMemberId('101');
        await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-01', outfitComboId: 'a1' }));
        setCurrentDeviceMemberId('202');
        await putLook(makeLookInput({ ownerId: '202', dayKey: '2026-12-01', outfitComboId: 'b1' }));

        const closed101: number[] = [];
        const closed202: number[] = [];
        const otherTabReceived: unknown[] = [];
        const otherTabChannel = new FakeBroadcastChannel(LOOK_ALBUM_CHANNEL_NAME);
        otherTabChannel.onmessage = (ev) => {
          otherTabReceived.push(ev.data);
        };
        const unsub101 = subscribeLookAlbumClosed('101', () => closed101.push(1));
        const unsub202 = subscribeLookAlbumClosed('202', () => closed202.push(1));

        // Without explicit choice, a member change reports not_done without pretending kept.
        assert.deepEqual(await finishManualSignOutLooks('101'), {
          status: 'not_done',
          ok: false,
          deleted: 0,
          kept: false,
          closed: false,
        });
        assert.deepEqual(await finishManualSignOutLooks('guest', { keepLookAlbum: false }), {
          status: 'not_done',
          ok: false,
          deleted: 0,
          kept: false,
          closed: false,
        });

        // Explicit delete works by captured owner id even when member 202 is now active.
        assert.deepEqual(await finishManualSignOutLooks('101', { keepLookAlbum: false }), {
          status: 'deleted',
          ok: true,
          deleted: 1,
          kept: false,
          closed: true,
        });
        assert.equal(closed101.length, 1);
        assert.equal(closed202.length, 0);
        assert.equal(posted.length, 1);
        assert.equal(posted[0].name, LOOK_ALBUM_CHANNEL_NAME);
        assert.equal(otherTabReceived.length, 1);
        assert.equal((otherTabReceived[0] as { type?: string; ownerId?: string }).ownerId, '101');
        assert.equal(storage.getItem(LOOK_ALBUM_CLOSED_EVENT_STORAGE_KEY), null);

        // Member 202's photo and open state remain untouched.
        assert.deepEqual((await listLooks('202')).map((e) => e.outfitComboId), ['b1']);
        assert.deepEqual(await readLookAlbumOwnerState('202'), {
          owner: 0,
          global: 0,
          closed: false,
        });

        // Member 101 is now closed: even a fresh save with the new generation is rejected.
        setCurrentDeviceMemberId('101');
        assert.equal((await countAndBytes('101')).count, 0);
        const closedState = await readLookAlbumOwnerState('101');
        assert.deepEqual(closedState, { owner: 1, global: 0, closed: true });
        assert.deepEqual(
          await putLook(
            makeLookInput({
              ownerId: '101',
              dayKey: '2026-12-02',
              outfitComboId: 'after_signout_no_gen',
            })
          ),
          { ok: false, reason: 'cleared' }
        );
        assert.deepEqual(
          await putLook(
            makeLookInput({
              ownerId: '101',
              dayKey: '2026-12-02',
              outfitComboId: 'after_signout_new_gen',
              expectedGeneration: { owner: closedState!.owner, global: closedState!.global },
            })
          ),
          { ok: false, reason: 'cleared' }
        );

        // Real sign-in reopens member 101 only with askedAt newer than closedAt, keeping its generation counter.
        assert.equal(await reopenLookAlbumOwner('101'), false);
        assert.equal(await reopenLookAlbumOwner('101', { kind: 'signin' }), false);
        assert.equal(
          await reopenLookAlbumOwner('101', { askedAt: Date.now() + 1, kind: 'signin' }),
          true
        );
        assert.deepEqual(await readLookAlbumOwnerState('101'), {
          owner: 1,
          global: 0,
          closed: false,
        });
        assert.equal(
          (await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-02', outfitComboId: 'reopened_ok' }))).ok,
          true
        );

        // Sign-out with "keep" keeps photos on disk, sets closed: true, and blocks saves until reopen.
        assert.deepEqual(await finishManualSignOutLooks('101', { keepLookAlbum: true }), {
          status: 'kept',
          ok: true,
          deleted: 0,
          kept: true,
          closed: true,
        });
        assert.equal((await countAndBytes('101')).count, 1);
        assert.deepEqual(await readLookAlbumOwnerState('101'), {
          owner: 2,
          global: 0,
          closed: true,
        });
        assert.deepEqual(
          await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-03', outfitComboId: 'blocked_keep' })),
          { ok: false, reason: 'cleared' }
        );
        assert.equal(closed101.length, 2);
        assert.equal(otherTabReceived.length, 2);

        // A close notice posted by another tab (different sourceId) triggers this tab's subscriber.
        otherTabChannel.postMessage({ type: 'closed', ownerId: '101', ts: Date.now(), sourceId: 'other-tab' });
        assert.equal(closed101.length, 3);

        otherTabChannel.close();
        unsub101();
        unsub202();

        // Fallback to localStorage storage event when BroadcastChannel is absent.
        Object.defineProperty(globalThis, 'BroadcastChannel', {
          value: undefined,
          configurable: true,
          writable: true,
        });
        const storageClosed: number[] = [];
        const unsubFallback = subscribeLookAlbumClosed('101', () => storageClosed.push(1));
        assert.equal(await closeLookAlbumOwner('101'), true);
        const rawEvent = storage.getItem(LOOK_ALBUM_CLOSED_EVENT_STORAGE_KEY);
        assert.ok(rawEvent);
        // Local listener already ran once; another tab receives the storage event.
        assert.equal(storageClosed.length, 1);
        for (const fn of storageListeners) {
          fn({ key: LOOK_ALBUM_CLOSED_EVENT_STORAGE_KEY, newValue: rawEvent } as StorageEvent);
        }
        assert.equal(storageClosed.length, 2);
        unsubFallback();
      } finally {
        if (prevBc) Object.defineProperty(globalThis, 'BroadcastChannel', prevBc);
        else delete (globalThis as Record<string, unknown>).BroadcastChannel;
        if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
        else delete (globalThis as Record<string, unknown>).window;
      }
    })
  );

  it(
    'writes closedAt on close and refuses reopen without a newer askedAt (legacy meta counts as 0)',
    withBrowserGlobals(async ({ fakeIdb }) => {
      setCurrentDeviceMemberId('101');
      assert.equal(await closeLookAlbumOwner('101'), true);
      const closedRow = fakeIdb
        .getAllRawRows(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_META_STORE)
        .find((row) => row.ownerId === '101');
      assert.equal(closedRow?.closed, true);
      assert.equal(typeof closedRow?.closedAt, 'number');
      const closedAt = closedRow?.closedAt as number;

      // Without askedAt, or with askedAt <= closedAt, reopen changes nothing and returns false.
      assert.equal(await reopenLookAlbumOwner('101'), false);
      assert.equal(await reopenLookAlbumOwner('101', { kind: 'signin' }), false);
      assert.equal(await reopenLookAlbumOwner('101', { askedAt: closedAt + 1 }), false);
      assert.equal(
        await reopenLookAlbumOwner('101', { askedAt: closedAt - 1, kind: 'signin' }),
        false
      );
      assert.equal(
        await reopenLookAlbumOwner('101', { askedAt: closedAt, kind: 'signin' }),
        false
      );
      const stillClosedRow = fakeIdb
        .getAllRawRows(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_META_STORE)
        .find((row) => row.ownerId === '101');
      assert.equal(stillClosedRow?.closed, true);
      assert.equal(stillClosedRow?.closedAt, closedAt);

      // askedAt strictly newer than closedAt reopens while keeping generation.
      assert.equal(
        await reopenLookAlbumOwner('101', { askedAt: closedAt + 1, kind: 'signin' }),
        true
      );
      assert.deepEqual(await readLookAlbumOwnerState('101'), {
        owner: 1,
        global: 0,
        closed: false,
      });

      // deleteAllLooks with closeOwner writes closedAt next to closed: true.
      await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-03', outfitComboId: 'del_close' }));
      assert.deepEqual(await deleteAllLooks('101', { closeOwner: true }), { ok: true, deleted: 1 });
      const delClosedRow = fakeIdb
        .getAllRawRows(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_META_STORE)
        .find((row) => row.ownerId === '101');
      assert.equal(delClosedRow?.closed, true);
      assert.equal(typeof delClosedRow?.closedAt, 'number');

      // An owner that is not closed still returns true even without askedAt.
      setCurrentDeviceMemberId('202');
      assert.equal(await reopenLookAlbumOwner('202'), true);

      // Legacy meta without closedAt counts as closedAt 0.
      fakeIdb.seedRawRow(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_META_STORE, 'ownerId', {
        ownerId: '303',
        generation: 2,
        closed: true,
      });
      setCurrentDeviceMemberId('303');
      assert.equal(await reopenLookAlbumOwner('303', { kind: 'signin' }), false);
      assert.equal(await reopenLookAlbumOwner('303', { askedAt: 0, kind: 'signin' }), false);
      assert.equal(await reopenLookAlbumOwner('303', { askedAt: 1, kind: 'signin' }), true);
      assert.deepEqual(await readLookAlbumOwnerState('303'), {
        owner: 2,
        global: 0,
        closed: false,
      });
    })
  );

  it(
    'clears deleted member settings and photos by captured owner id even after switching member and notifies close subscribers',
    withBrowserGlobals(async ({ fakeIdb, storage }) => {
      setCurrentDeviceMemberId('101');
      await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-01', outfitComboId: 'a1' }));
      assert.equal(writeLookAlbumSettings('101', { keep: 'on', keepAfterSignOut: true }), true);

      setCurrentDeviceMemberId('202');
      await putLook(makeLookInput({ ownerId: '202', dayKey: '2026-12-01', outfitComboId: 'b1' }));
      assert.equal(writeLookAlbumSettings('202', { keep: 'on', keepAfterSignOut: true }), true);

      const closed101: number[] = [];
      const closed202: number[] = [];
      const unsub101 = subscribeLookAlbumClosed('101', () => closed101.push(1));
      const unsub202 = subscribeLookAlbumClosed('202', () => closed202.push(1));
      try {
        // Active member is now 202, but deleting 101 must still clear 101's settings and looks and close 101.
        assert.deepEqual(await clearMemberLooksOnAccountDeletion('101'), {
          ok: true,
          deleted: 1,
        });
        assert.equal(storage.getItem(buildLookAlbumSettingsKey('101')), null);
        assert.equal(closed101.length, 1);
        assert.equal(closed202.length, 0);
        const row101 = fakeIdb
          .getAllRawRows(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_META_STORE)
          .find((row) => row.ownerId === '101');
        assert.equal(row101?.closed, true);
        assert.equal(typeof row101?.closedAt, 'number');

        // Member 202's looks and settings remain untouched.
        assert.deepEqual((await listLooks('202')).map((e) => e.outfitComboId), ['b1']);
        assert.deepEqual(readLookAlbumSettings('202'), {
          keep: 'on',
          keepAfterSignOut: true,
        });

        assert.deepEqual(await clearMemberLooksOnAccountDeletion('guest'), {
          ok: false,
          deleted: 0,
        });
      } finally {
        unsub101();
        unsub202();
      }
    })
  );

  it(
    'refuses writing keepAfterSignOut while the owner is closed in this tab',
    withBrowserGlobals(async () => {
      const prevBc = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
      const channels = new Map<string, Set<FakeBroadcastChannel>>();
      class FakeBroadcastChannel {
        name: string;
        onmessage: ((ev: { data: unknown }) => void) | null = null;
        constructor(name: string) {
          this.name = name;
          let group = channels.get(name);
          if (!group) {
            group = new Set();
            channels.set(name, group);
          }
          group.add(this);
        }
        postMessage(data: unknown) {
          for (const peer of channels.get(this.name) ?? []) {
            if (peer !== this) peer.onmessage?.({ data });
          }
        }
        close() {
          channels.get(this.name)?.delete(this);
        }
      }
      Object.defineProperty(globalThis, 'BroadcastChannel', {
        value: FakeBroadcastChannel,
        configurable: true,
        writable: true,
      });

      try {
        setCurrentDeviceMemberId('101');
        assert.equal(writeLookAlbumSettings('101', { keepAfterSignOut: false }), true);
        assert.equal(await closeLookAlbumOwner('101'), true);
        assert.equal(writeLookAlbumSettings('101', { keepAfterSignOut: true }), false);
        assert.equal(readLookAlbumSettings('101').keepAfterSignOut, false);

        // After reopen, writing keepAfterSignOut works again.
        assert.equal(
          await reopenLookAlbumOwner('101', { askedAt: Date.now() + 1, kind: 'signin' }),
          true
        );
        assert.equal(writeLookAlbumSettings('101', { keepAfterSignOut: true }), true);
        assert.equal(readLookAlbumSettings('101').keepAfterSignOut, true);

        // A close notice from another tab also blocks toggling keepAfterSignOut off.
        const unsub = subscribeLookAlbumClosed('101', () => {});
        const peer = new FakeBroadcastChannel(LOOK_ALBUM_CHANNEL_NAME);
        peer.postMessage({ type: 'closed', ownerId: '101', ts: Date.now(), sourceId: 'other-tab' });
        assert.equal(writeLookAlbumSettings('101', { keepAfterSignOut: false }), false);
        assert.equal(readLookAlbumSettings('101').keepAfterSignOut, true);
        peer.close();
        unsub();
      } finally {
        if (prevBc) Object.defineProperty(globalThis, 'BroadcastChannel', prevBc);
        else delete (globalThis as Record<string, unknown>).BroadcastChannel;
      }
    })
  );

  it(
    'binds closing to closedRefs (last 8) and enforces sessionRef rules on session vs signin reopen',
    withBrowserGlobals(async ({ fakeIdb }) => {
      const readMetaRow = (ownerId: string) =>
        fakeIdb
          .getAllRawRows(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_META_STORE)
          .find((row) => row.ownerId === ownerId);

      // Exact sequence: close with ref A; /auth/me with ref A stays closed;
      // /auth/me with ref B opens; close again with ref A; no ref stays closed;
      // sign-in with ref B opens; late answer with ref A makes no change.
      setCurrentDeviceMemberId('101');
      assert.equal(await closeLookAlbumOwner('101', { closedRef: 'ref-a' }), true);
      const closed1 = readMetaRow('101');
      assert.equal(closed1?.closed, true);
      assert.deepEqual(closed1?.closedRefs, ['ref-a']);
      const closedAt1 = closed1?.closedAt as number;

      // /auth/me asked after closing answers with ref A -> stays closed.
      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt1 + 10,
          sessionRef: 'ref-a',
          kind: 'session',
        }),
        false
      );
      assert.deepEqual(readMetaRow('101'), closed1);

      // /auth/me asked after closing answers with ref B -> opens, keeping closedRefs.
      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt1 + 10,
          sessionRef: 'ref-b',
          kind: 'session',
          sessionStartedAt: closedAt1 - 60_000,
        }),
        false,
        'another session that was already there is no new sign-in'
      );
      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt1 + 10,
          sessionRef: 'ref-b',
          kind: 'session',
        }),
        false,
        'a session of unknown age is no new sign-in'
      );
      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt1 + 60_000,
          sessionRef: 'ref-b',
          kind: 'session',
          sessionStartedAt: closedAt1 + 30_000,
        }),
        true
      );
      assert.deepEqual(readMetaRow('101'), {
        ownerId: '101',
        generation: 1,
        closed: false,
        closedRefs: ['ref-a'],
      });

      // Re-close with ref A: no ref stays closed, sign-in with ref A stays closed, sign-in with ref B opens.
      assert.equal(await closeLookAlbumOwner('101', { closedRef: 'ref-a' }), true);
      const closed2 = readMetaRow('101');
      assert.deepEqual(closed2?.closedRefs, ['ref-a']);
      const closedAt2 = closed2?.closedAt as number;

      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt2 + 10,
          sessionRef: null,
          kind: 'session',
        }),
        false
      );
      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt2 + 10,
          sessionRef: '   ',
          kind: 'session',
        }),
        false
      );
      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt2 + 10,
          sessionRef: 'ref-a',
          kind: 'signin',
        }),
        false
      );
      assert.deepEqual(readMetaRow('101'), closed2);

      // Sign-in with ref B -> opens and keeps closedRefs.
      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt2 + 10,
          sessionRef: 'ref-b',
          kind: 'signin',
        }),
        true
      );
      const openedAfterSignIn = { ...readMetaRow('101') };
      assert.deepEqual(openedAfterSignIn, {
        ownerId: '101',
        generation: 2,
        closed: false,
        closedRefs: ['ref-a'],
      });

      // Late answer with ref A after sign-in with ref B -> no change.
      assert.equal(
        await reopenLookAlbumOwner('101', {
          askedAt: closedAt2 + 5,
          sessionRef: 'ref-a',
          kind: 'session',
        }),
        true
      );
      assert.deepEqual(readMetaRow('101'), openedAfterSignIn);

      // Deleting looks without closeOwner keeps closedRefs intact.
      await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-03', outfitComboId: 'keep_refs' }));
      assert.deepEqual(await deleteAllLooks('101'), { ok: true, deleted: 1 });
      assert.deepEqual(readMetaRow('101')?.closedRefs, ['ref-a']);

      // Closing an already closed owner keeps older refs up to the last 8.
      setCurrentDeviceMemberId('202');
      for (let i = 1; i <= 9; i += 1) {
        assert.equal(await closeLookAlbumOwner('202', { closedRef: `r${i}` }), true);
      }
      const row202 = readMetaRow('202');
      assert.deepEqual(row202?.closedRefs, ['r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9']);
      // A dropped ref older than the last 8 is no longer blocked, while r2..r9 remain blocked.
      assert.equal(
        await reopenLookAlbumOwner('202', {
          askedAt: (row202?.closedAt as number) + 10,
          sessionRef: 'r2',
          kind: 'session',
        }),
        false
      );

      // Closing without a ref leaves closedRefs empty, so kind 'session' refuses to reopen.
      setCurrentDeviceMemberId('303');
      assert.equal(await closeLookAlbumOwner('303', { closedRef: null }), true);
      const row303 = readMetaRow('303');
      assert.deepEqual(row303?.closedRefs, []);
      assert.equal(
        await reopenLookAlbumOwner('303', {
          askedAt: (row303?.closedAt as number) + 10,
          sessionRef: 'ref-new',
          kind: 'session',
        }),
        false
      );
      assert.equal(
        await reopenLookAlbumOwner('303', {
          askedAt: (row303?.closedAt as number) + 10,
          sessionRef: null,
          kind: 'signin',
        }),
        true
      );

      // finishManualSignOutLooks and clearMemberLooksOnAccountDeletion pass closedRef into closedRefs.
      setCurrentDeviceMemberId('404');
      assert.equal(
        (await finishManualSignOutLooks('404', { keepLookAlbum: true, closedRef: 'keep-ref-1' })).closed,
        true
      );
      assert.deepEqual(readMetaRow('404')?.closedRefs, ['keep-ref-1']);
      assert.equal(
        (await finishManualSignOutLooks('404', { keepLookAlbum: false, closedRef: 'del-ref-2' })).closed,
        true
      );
      assert.deepEqual(readMetaRow('404')?.closedRefs, ['keep-ref-1', 'del-ref-2']);
      assert.equal(
        (await clearMemberLooksOnAccountDeletion('404', { closedRef: 'acct-del-3' })).ok,
        true
      );
      assert.deepEqual(readMetaRow('404')?.closedRefs, ['keep-ref-1', 'del-ref-2', 'acct-del-3']);
    })
  );

  it(
    'resolveManualSignOutDecision returns unconfirmed when member cannot be confirmed and proceeds for guest or missing id',
    withBrowserGlobals(async ({ storage }) => {
      assert.deepEqual(await resolveManualSignOutDecision(null), {
        action: 'proceed_keep',
        count: 0,
        keepAfterSignOut: false,
      });
      assert.deepEqual(await resolveManualSignOutDecision(undefined), {
        action: 'proceed_keep',
        count: 0,
        keepAfterSignOut: false,
      });
      assert.deepEqual(await resolveManualSignOutDecision(''), {
        action: 'proceed_keep',
        count: 0,
        keepAfterSignOut: false,
      });
      assert.deepEqual(await resolveManualSignOutDecision(GUEST_DEVICE_OWNER_ID), {
        action: 'proceed_keep',
        count: 0,
        keepAfterSignOut: false,
      });

      // Mismatched tab member id cannot be confirmed.
      setCurrentDeviceMemberId('202');
      assert.deepEqual(await resolveManualSignOutDecision('101'), {
        action: 'unconfirmed',
        count: 0,
        keepAfterSignOut: false,
      });

      // Cross-tab device owner mismatch cannot be confirmed either.
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      assert.deepEqual(await resolveManualSignOutDecision('101'), {
        action: 'unconfirmed',
        count: 0,
        keepAfterSignOut: false,
      });

      // Matching owner follows count and keepAfterSignOut as before.
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      assert.deepEqual(await resolveManualSignOutDecision('101'), {
        action: 'proceed_delete',
        count: 0,
        keepAfterSignOut: false,
      });
      assert.equal(
        (await putLook(makeLookInput({ ownerId: '101', dayKey: '2026-12-01', outfitComboId: 'm1' }))).ok,
        true
      );
      assert.deepEqual(await resolveManualSignOutDecision('101'), {
        action: 'confirm',
        count: 1,
        keepAfterSignOut: false,
      });
      assert.equal(writeLookAlbumSettings('101', { keepAfterSignOut: true }), true);
      assert.deepEqual(await resolveManualSignOutDecision('101'), {
        action: 'proceed_keep',
        count: 1,
        keepAfterSignOut: true,
      });
    })
  );
});
