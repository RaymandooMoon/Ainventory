import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  claimDeviceForMember,
  clearMemberLooksOnAccountDeletion,
  finishManualSignOutLooks,
  purgeDeviceMemberMedia,
  resolveManualSignOutDecision,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceMemberData.ts';
import {
  type PutLookInput,
  buildLookAlbumSettingsKey,
  countAndBytes,
  findRemembered,
  listLookDaysInRange,
  listLooks,
  putLook,
  readLookAlbumSettings,
  reopenLookAlbumOwner,
  resolveManualSignOutAction,
  writeLookAlbumSettings,
} from '../../src/services/lookAlbum/lookAlbumStore.ts';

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

class FakeKeyRange {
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
  static only(value: unknown): FakeKeyRange {
    return new FakeKeyRange(value, value, false, false);
  }
  static bound(
    lower: unknown,
    upper: unknown,
    lowerOpen = false,
    upperOpen = false
  ): FakeKeyRange {
    return new FakeKeyRange(lower, upper, lowerOpen, upperOpen);
  }
}

function extractIndexKey(row: Record<string, unknown>, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath)) return keyPath.map((field) => row[field]);
  return row[keyPath];
}

function createFakeIndexedDb() {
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

  function ensureDb(name: string): Map<string, FakeStore> {
    let stores = dbs.get(name);
    if (!stores) {
      stores = new Map();
      dbs.set(name, stores);
    }
    return stores;
  }

  return {
    open(name: string) {
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        const stores = ensureDb(name);
        const isNew = stores.size === 0;
        const db = {
          onclose: null as (() => void) | null,
          objectStoreNames: {
            contains: (s: string) => stores.has(s),
          },
          createObjectStore(storeName: string, options?: { keyPath?: string }) {
            const store: FakeStore = {
              keyPath: options?.keyPath ?? 'key',
              rows: new Map(),
              indexes: new Map(),
            };
            stores.set(storeName, store);
            return {
              createIndex(idxName: string, keyPath: string | string[]) {
                store.indexes.set(idxName, { name: idxName, keyPath });
                return {};
              },
            };
          },
          transaction(storeNames: string | string[]) {
            const primaryName = Array.isArray(storeNames) ? storeNames[0] : storeNames;
            let pending = 0;
            let completeQueued = false;
            let aborted = false;
            const tx: Record<string, unknown> = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort() {
                if (aborted) return;
                aborted = true;
                queueMicrotask(() => {
                  if (typeof tx.onabort === 'function') tx.onabort({ target: tx });
                });
              },
              objectStore(storeName: string = primaryName) {
                const store = stores.get(storeName)!;
                const maybeComplete = () => {
                  if (aborted || pending > 0 || completeQueued) return;
                  completeQueued = true;
                  queueMicrotask(() => {
                    if (!aborted && typeof tx.oncomplete === 'function') {
                      tx.oncomplete({ target: tx });
                    }
                  });
                };
                const schedule = (fn: () => unknown) => {
                  pending += 1;
                  const r: Record<string, unknown> = {
                    result: undefined,
                    error: null,
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => {
                    if (aborted) return;
                    r.result = fn();
                    if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    pending -= 1;
                    maybeComplete();
                  });
                  return r;
                };
                return {
                  get: (key: unknown) => schedule(() => store.rows.get(key)),
                  getAll: () => schedule(() => [...store.rows.values()]),
                  put: (value: Record<string, unknown>) =>
                    schedule(() => {
                      const key = value[store.keyPath];
                      store.rows.set(key, value);
                      return key;
                    }),
                  delete: (key: unknown) =>
                    schedule(() => {
                      store.rows.delete(key);
                      return undefined;
                    }),
                  clear: () =>
                    schedule(() => {
                      store.rows.clear();
                      return undefined;
                    }),
                  index(indexName: string) {
                    const meta = store.indexes.get(indexName)!;
                    const collect = (range?: FakeKeyRange) =>
                      [...store.rows.entries()]
                        .map(([primaryKey, row]) => ({
                          primaryKey,
                          indexKey: extractIndexKey(row, meta.keyPath),
                          row,
                        }))
                        .filter((item) => (!range ? true : range.includes(item.indexKey)))
                        .sort((a, b) => compareIdbKeys(a.indexKey, b.indexKey));
                    return {
                      getAll: (range?: FakeKeyRange) =>
                        schedule(() => collect(range).map((item) => item.row)),
                      openCursor(range?: FakeKeyRange, direction: 'next' | 'prev' = 'next') {
                        const snapshot = collect(range);
                        if (direction === 'prev') snapshot.reverse();
                        let idx = 0;
                        pending += 1;
                        const cReq: Record<string, unknown> = {
                          result: null,
                          error: null,
                          onsuccess: null,
                          onerror: null,
                        };
                        const step = () => {
                          queueMicrotask(() => {
                            if (aborted) return;
                            if (idx >= snapshot.length) {
                              cReq.result = null;
                              if (typeof cReq.onsuccess === 'function') {
                                cReq.onsuccess({ target: cReq });
                              }
                              pending -= 1;
                              maybeComplete();
                              return;
                            }
                            const current = snapshot[idx];
                            cReq.result = {
                              value: current.row,
                              delete() {
                                store.rows.delete(current.primaryKey);
                              },
                              continue() {
                                idx += 1;
                                step();
                              },
                            };
                            if (typeof cReq.onsuccess === 'function') {
                              cReq.onsuccess({ target: cReq });
                            }
                          });
                        };
                        step();
                        return cReq;
                      },
                    };
                  },
                };
              },
            };
            return tx;
          },
        };
        req.result = db;
        if (isNew && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded({ target: req });
        }
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      });
      return req;
    },
  };
}

function withFakeEnv<T>(run: () => Promise<T>): Promise<T> {
  const prevStorage = globalThis.localStorage;
  const prevIdb = globalThis.indexedDB;
  const prevRange = globalThis.IDBKeyRange;
  const storage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  Object.defineProperty(globalThis, 'indexedDB', { value: createFakeIndexedDb(), configurable: true });
  Object.defineProperty(globalThis, 'IDBKeyRange', { value: FakeKeyRange, configurable: true });
  return run().finally(() => {
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true });
    Object.defineProperty(globalThis, 'indexedDB', { value: prevIdb, configurable: true });
    Object.defineProperty(globalThis, 'IDBKeyRange', { value: prevRange, configurable: true });
  });
}

function makeLookInput(overrides: Partial<PutLookInput> = {}): PutLookInput {
  return {
    ownerId: 'member-a',
    dayKey: '2026-12-26',
    createdAt: 1000,
    picture: new Blob([new Uint8Array(64).fill(3)], { type: 'image/webp' }),
    garments: [{ id: 1, name: '블레이저', category: 'outer', brand: '' }],
    weather: { conditionKey: 'clear', tempC: 2, city: 'Seoul' },
    styleMode: 'photorealistic',
    avatarConfigHash: 'h1',
    outfitComboId: 'combo-1',
    outfitLabel: '블레이저',
    bodyEstimated: false,
    worn: true,
    ...overrides,
  };
}

describe('look album leaving account (YA4)', () => {
  it('1. manual sign-out asks only when photos exist and keepAfterSignOut is off', async () => {
    assert.equal(resolveManualSignOutAction(0, false), 'proceed_delete');
    assert.equal(resolveManualSignOutAction(0, true), 'proceed_delete');
    assert.equal(resolveManualSignOutAction(3, true), 'proceed_keep');
    assert.equal(resolveManualSignOutAction(3, false), 'confirm');

    await withFakeEnv(async () => {
      globalThis.localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, 'member-a');
      setCurrentDeviceMemberId('member-a');

      // No photos yet -> proceed without asking.
      const emptyDecision = await resolveManualSignOutDecision('member-a');
      assert.equal(emptyDecision.action, 'proceed_delete');
      assert.equal(emptyDecision.count, 0);

      await putLook(makeLookInput({ dayKey: '2026-12-25', outfitComboId: 'c1' }));
      await putLook(makeLookInput({ dayKey: '2026-12-26', outfitComboId: 'c2' }));

      // Default keepAfterSignOut (false) with photos -> confirm.
      const askDecision = await resolveManualSignOutDecision('member-a');
      assert.equal(askDecision.action, 'confirm');
      assert.equal(askDecision.count, 2);
      assert.equal(askDecision.keepAfterSignOut, false);

      // Choosing "keep this time" preserves photos without flipping the stored setting.
      const keptOnce = await finishManualSignOutLooks('member-a', { keepLookAlbum: true });
      assert.deepEqual(keptOnce, { status: 'kept', ok: true, deleted: 0, kept: true, closed: true });
      assert.equal((await countAndBytes('member-a')).count, 2);
      assert.equal(readLookAlbumSettings('member-a').keepAfterSignOut, false);

      // Default manual sign-out with keepAfterSignOut off deletes the member's photos.
      const deletedDefault = await finishManualSignOutLooks('member-a');
      assert.deepEqual(deletedDefault, { status: 'deleted', ok: true, deleted: 2, kept: false, closed: true });
      assert.equal((await countAndBytes('member-a')).count, 0);

      // Real sign-in reopens the owner before saving again.
      await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(await reopenLookAlbumOwner('member-a', { askedAt: Date.now(), kind: 'signin' }), true);
      // With keepAfterSignOut on -> proceed without asking and keep photos.
      await putLook(makeLookInput({ dayKey: '2026-12-27', outfitComboId: 'c3' }));
      writeLookAlbumSettings('member-a', { keepAfterSignOut: true });
      const keepSettingDecision = await resolveManualSignOutDecision('member-a');
      assert.equal(keepSettingDecision.action, 'proceed_keep');
      assert.equal(keepSettingDecision.count, 1);
      const keptBySetting = await finishManualSignOutLooks('member-a');
      assert.deepEqual(keptBySetting, { status: 'kept', ok: true, deleted: 0, kept: true, closed: true });
      assert.equal((await countAndBytes('member-a')).count, 1);
    });
  });

  it('2. automatic session end cleans other device media but keeps fitting photos for the same member', async () => {
    await withFakeEnv(async () => {
      globalThis.localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, 'member-a');
      setCurrentDeviceMemberId('member-a');
      await putLook(makeLookInput({ dayKey: '2025-12-27', outfitComboId: 'y1' }));

      // Simulate passive session expiry / password-change sign-out on another device.
      await purgeDeviceMemberMedia();
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      assert.equal((await countAndBytes('member-a')).count, 0);

      // Same member signs back in and sees their photo again.
      await claimDeviceForMember('member-a');
      assert.equal((await countAndBytes('member-a')).count, 1);
      assert.equal((await findRemembered('member-a', '2026-12-27'))?.kind, 'year');
    });
  });

  it('3. account deletion removes only the deleted member photos and settings on this device', async () => {
    await withFakeEnv(async () => {
      globalThis.localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, 'member-b');
      setCurrentDeviceMemberId('member-b');
      await putLook(makeLookInput({ ownerId: 'member-b', dayKey: '2026-12-20', outfitComboId: 'b1' }));
      writeLookAlbumSettings('member-b', { keep: 'on', keepAfterSignOut: true });

      globalThis.localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, 'member-a');
      setCurrentDeviceMemberId('member-a');
      await putLook(makeLookInput({ ownerId: 'member-a', dayKey: '2026-12-25', outfitComboId: 'a1' }));
      await putLook(makeLookInput({ ownerId: 'member-a', dayKey: '2026-12-26', outfitComboId: 'a2' }));
      writeLookAlbumSettings('member-a', { keep: 'on', keepAfterSignOut: true });

      const deleted = await clearMemberLooksOnAccountDeletion('member-a');
      assert.deepEqual(deleted, { ok: true, deleted: 2 });
      assert.equal((await countAndBytes('member-a')).count, 0);
      assert.equal(globalThis.localStorage.getItem(buildLookAlbumSettingsKey('member-a')), null);

      // Member B's photos and settings remain intact on the shared device.
      await claimDeviceForMember('member-b');
      assert.equal((await countAndBytes('member-b')).count, 1);
      assert.equal(readLookAlbumSettings('member-b').keepAfterSignOut, true);
    });
  });

  it('4. a second member signing in sees none of the first member photos or counts', async () => {
    await withFakeEnv(async () => {
      globalThis.localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, 'member-a');
      setCurrentDeviceMemberId('member-a');
      await putLook(makeLookInput({ ownerId: 'member-a', dayKey: '2025-12-27', outfitComboId: 'a1' }));
      await putLook(makeLookInput({ ownerId: 'member-a', dayKey: '2026-12-26', outfitComboId: 'a2' }));

      // Second member signs in on the same device.
      const purged = await claimDeviceForMember('member-b');
      assert.equal(purged, true);

      assert.deepEqual(await countAndBytes('member-b'), { count: 0, bytes: 0 });
      assert.deepEqual(await listLooks('member-b'), []);
      assert.deepEqual(await listLookDaysInRange('member-b', '2025-01-01', '2027-01-01'), []);
      assert.equal(await findRemembered('member-b', '2026-12-27'), null);

      // Even querying member-a directly while member-b owns the tab returns nothing.
      assert.deepEqual(await countAndBytes('member-a'), { count: 0, bytes: 0 });
      assert.deepEqual(await listLooks('member-a'), []);

      // Member A's pictures remain hidden on disk and return only when Member A signs back in.
      await claimDeviceForMember('member-a');
      assert.equal((await countAndBytes('member-a')).count, 2);
    });
  });

  it('wires exact Korean texts in AccountSettingsSheet and AppUI privacy notice', () => {
    const rootDir = process.cwd();
    const sheetSrc = readFileSync(path.join(rootDir, 'src/components/AccountSettingsSheet.jsx'), 'utf8');
    const appUiSrc = readFileSync(path.join(rootDir, 'src/components/common/AppUI.jsx'), 'utf8');
    const appSrc = readFileSync(path.join(rootDir, 'src/App.jsx'), 'utf8');

    assert.match(sheetSrc, /이 기기의 피팅 사진 \$\{logoutLookConfirmCount\}장을 지우고 로그아웃할까요\?/);
    assert.match(sheetSrc, /지우고 로그아웃/);
    assert.match(sheetSrc, /남기고 로그아웃/);
    assert.match(sheetSrc, /남기면 같은 계정으로 다시 로그인했을 때 보여요\. 암호로 잠기지는 않아요\./);
    assert.match(sheetSrc, /다른 기기에 남긴 사진은 그 기기에서 직접 지워 주세요\./);
    assert.match(sheetSrc, /clearMemberLooksOnAccountDeletion/);
    assert.match(sheetSrc, /resolveManualSignOutDecision/);
    assert.match(appSrc, /finishManualSignOutLooks/);
    assert.match(appUiSrc, /회원이 남기기로 고른 피팅 사진은 예외예요/);
  });
});
