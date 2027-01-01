import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  AVATAR_SPEC_STORAGE_KEY,
  getAvatarSpecSnapshot,
  patchAvatarSpec,
  resetAvatarSpecMemorySnapshot,
} from '../../src/services/avatarSpecStore.ts';
import {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  claimDeviceForMember,
  getCurrentDeviceMemberId,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceMemberData.ts';
import {
  getMemorizedFaceMetaSync,
  hasMemorizedFaceMetaSync,
  loadMemorizedFaceIdentity,
  saveMemorizedFaceIdentity,
} from '../../src/services/faceMemoryStore.ts';
import {
  clearAllGarmentDrafts,
  getGarmentDraftSync,
  loadGarmentDraft,
  saveGarmentDraft,
} from '../../src/services/garmentDraftStore.ts';
import {
  getStoredSkinProfile,
  saveStoredSkinProfile,
} from '../../src/services/skinProfileStore.ts';
import {
  BATCH_DRAFT_TTL_MS,
  loadBatchDraftRows,
  removeBatchDraftRow,
  saveBatchDraftRow,
} from '../../src/services/batchUploadDraftStore.ts';
import { createEmptyBatchRow } from '../../src/services/batchUploadRows.ts';
import {
  CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY,
  clearCharacterIdentityAnchors,
  getStoredCharacterIdentityAnchor,
  saveCharacterIdentityAnchorFromZeroSlice,
} from '../../src/services/vton2d/characterAnchor.ts';
import {
  buildAiVtonCacheKey,
  clearAllCachedAiVtonSlices,
  listCachedAiVtonOutfits,
  peekMemoryAiVtonSlice,
  persistAiVtonSlices,
  readCachedAiVtonSlice,
} from '../../src/services/vton2d/sliceCache.ts';
import {
  purgeAllLocalUserData,
  readCachedResponse,
  writeCachedResponse,
} from '../../src/utils/offlineSync.ts';

const ACTIVE_VTON_JOB_SESSION_KEY = 'ainventory_active_vton_job_v1';
const SKIN_PROFILE_STORAGE_KEY = 'ainventory_skin_profile_v1';
const FACE_MEMORY_DB_NAME = 'ainventory_face_memory_db';
const FACE_MEMORY_STORE_NAME = 'memories';
const FACE_MEMORY_ACTIVE_KEY = 'active_user_face_v1';
const FACE_MEMORY_META_KEY = 'ainventory_face_memory_meta_v1';
const GARMENT_DRAFT_DB_NAME = 'ainventory_garment_drafts_v1';
const GARMENT_DRAFT_STORE_NAME = 'drafts';
const VTON_SLICE_DB_NAME = 'ainventory_gemini_vton_cache_v5';
const VTON_SLICE_STORE_NAME = 'vton_slices';
const SAMPLE_ANCHOR_KEY = 'v9:female:165:52:standard_balanced:#DFBA9B:soft_wavy:#2B211B';
const SAMPLE_SLICE_PARAMS = {
  avatarConfigHash: 'avatar-hash-a',
  outfitComboId: 'combo-a',
  styleMode: 'photorealistic' as const,
  angleDeg: 0 as const,
  effectiveWeather: 'clear' as const,
};

interface FakeStoreRecord {
  readonly keyPath: string | null;
  readonly autoIncrement: boolean;
  nextAutoId: number;
  readonly rows: Map<unknown, unknown>;
}

interface FakeDbRecord {
  readonly stores: Map<string, FakeStoreRecord>;
}

function createFakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

function createFakeIndexedDb() {
  const dbs = new Map<string, FakeDbRecord>();
  const failDeleteDbs = new Set<string>();
  let pendingDeferredOpen: { dbName: string; callback: (() => void) | null } | null = null;
  let pendingDeferredPut: { dbName: string; callback: (() => void) | null } | null = null;

  function buildDbHandle(dbName: string, record: FakeDbRecord) {
    return {
      objectStoreNames: {
        contains(name: string) {
          return record.stores.has(name);
        },
      },
      createObjectStore(
        name: string,
        options?: { keyPath?: string; autoIncrement?: boolean }
      ) {
        if (!record.stores.has(name)) {
          record.stores.set(name, {
            keyPath: options?.keyPath ?? null,
            autoIncrement: Boolean(options?.autoIncrement),
            nextAutoId: 1,
            rows: new Map(),
          });
        }
        return {
          createIndex() {
            return {};
          },
        };
      },
      transaction(_storeNames: string | string[], _mode?: string) {
        let pendingOps = 0;
        let completeScheduled = false;
        const tx: {
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
          objectStore: (storeName: string) => Record<string, unknown>;
        } = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore(storeName: string) {
            const store = record.stores.get(storeName);
            if (!store) {
              throw new Error(`Missing fake store: ${storeName}`);
            }

            const runOp = (fn: () => unknown) => {
              pendingOps += 1;
              const req: {
                result: unknown;
                error: unknown;
                onsuccess: (() => void) | null;
                onerror: (() => void) | null;
              } = {
                result: undefined,
                error: null,
                onsuccess: null,
                onerror: null,
              };
              queueMicrotask(() => {
                try {
                  req.result = fn();
                  req.onsuccess?.();
                } catch (err) {
                  req.error = err;
                  req.onerror?.();
                  tx.onerror?.();
                  return;
                }
                pendingOps -= 1;
                if (pendingOps === 0 && !completeScheduled) {
                  completeScheduled = true;
                  queueMicrotask(() => {
                    tx.oncomplete?.();
                  });
                }
              });
              return req;
            };

            const writeValue = (value: unknown, explicitKey?: unknown) => {
              let key = explicitKey;
              if (key === undefined && store.keyPath && value && typeof value === 'object') {
                const obj = value as Record<string, unknown>;
                key = obj[store.keyPath];
                if (key === undefined && store.autoIncrement) {
                  key = store.nextAutoId;
                  store.nextAutoId += 1;
                  obj[store.keyPath] = key;
                }
              }
              store.rows.set(key, value);
              return key;
            };

            return {
              put(value: unknown, explicitKey?: unknown) {
                if (
                  pendingDeferredPut &&
                  pendingDeferredPut.dbName === dbName &&
                  !pendingDeferredPut.callback
                ) {
                  const deferredEntry = pendingDeferredPut;
                  pendingDeferredPut = null;
                  pendingOps += 1;
                  const req: {
                    result: unknown;
                    error: unknown;
                    onsuccess: (() => void) | null;
                    onerror: (() => void) | null;
                  } = {
                    result: undefined,
                    error: null,
                    onsuccess: null,
                    onerror: null,
                  };
                  deferredEntry.callback = () => {
                    try {
                      req.result = writeValue(value, explicitKey);
                      req.onsuccess?.();
                    } catch (err) {
                      req.error = err;
                      req.onerror?.();
                      tx.onerror?.();
                      return;
                    }
                    pendingOps -= 1;
                    if (pendingOps === 0 && !completeScheduled) {
                      completeScheduled = true;
                      queueMicrotask(() => {
                        tx.oncomplete?.();
                      });
                    }
                  };
                  return req;
                }
                return runOp(() => writeValue(value, explicitKey));
              },
              add(value: unknown, explicitKey?: unknown) {
                return runOp(() => writeValue(value, explicitKey));
              },
              get(key: unknown) {
                return runOp(() => store.rows.get(key));
              },
              getAll() {
                return runOp(() => Array.from(store.rows.values()));
              },
              delete(key: unknown) {
                return runOp(() => {
                  if (failDeleteDbs.has(dbName)) {
                    throw new Error(`Simulated delete failure on ${dbName}`);
                  }
                  store.rows.delete(key);
                });
              },
              clear() {
                return runOp(() => {
                  store.rows.clear();
                });
              },
              count() {
                return runOp(() => store.rows.size);
              },
              index() {
                return {
                  openCursor() {
                    return runOp(() => null);
                  },
                };
              },
            };
          },
        };
        return tx;
      },
      close() {
        // 가짜 DB는 별도 정리 작업이 없다.
      },
    };
  }

  return {
    open(name: string, _version?: number) {
      const req: {
        result: ReturnType<typeof buildDbHandle> | null;
        error: unknown;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      const finishOpen = () => {
        const isNew = !dbs.has(name);
        if (isNew) {
          dbs.set(name, { stores: new Map() });
        }
        const record = dbs.get(name)!;
        req.result = buildDbHandle(name, record);
        if (isNew) {
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      };
      if (
        pendingDeferredOpen &&
        pendingDeferredOpen.dbName === name &&
        !pendingDeferredOpen.callback
      ) {
        pendingDeferredOpen.callback = finishOpen;
        pendingDeferredOpen = null;
      } else {
        queueMicrotask(finishOpen);
      }
      return req;
    },
    deleteDatabase(name: string) {
      const req: {
        result: undefined;
        error: unknown;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        dbs.delete(name);
        req.onsuccess?.();
      });
      return req;
    },
    setFailDelete(dbName: string, shouldFail: boolean) {
      if (shouldFail) {
        failDeleteDbs.add(dbName);
      } else {
        failDeleteDbs.delete(dbName);
      }
    },
    deferNextOpen(dbName: string) {
      const entry: { dbName: string; callback: (() => void) | null } = {
        dbName,
        callback: null,
      };
      pendingDeferredOpen = entry;
      return () => {
        const cb = entry.callback;
        entry.callback = null;
        if (pendingDeferredOpen === entry) {
          pendingDeferredOpen = null;
        }
        if (cb) {
          queueMicrotask(cb);
        }
      };
    },
    deferNextPut(dbName: string) {
      const entry: { dbName: string; callback: (() => void) | null } = {
        dbName,
        callback: null,
      };
      pendingDeferredPut = entry;
      return () => {
        const cb = entry.callback;
        entry.callback = null;
        if (pendingDeferredPut === entry) {
          pendingDeferredPut = null;
        }
        if (cb) {
          queueMicrotask(cb);
        }
      };
    },
    seedRawRow(dbName: string, storeName: string, key: unknown, value: unknown) {
      let dbRecord = dbs.get(dbName);
      if (!dbRecord) {
        dbRecord = { stores: new Map() };
        dbs.set(dbName, dbRecord);
      }
      let store = dbRecord.stores.get(storeName);
      if (!store) {
        store = {
          keyPath: null,
          autoIncrement: false,
          nextAutoId: 1,
          rows: new Map(),
        };
        dbRecord.stores.set(storeName, store);
      }
      store.rows.set(key, value);
    },
    getRawRow(dbName: string, storeName: string, key: unknown) {
      return dbs.get(dbName)?.stores.get(storeName)?.rows.get(key);
    },
    getStoreSize(dbName: string, storeName: string) {
      return dbs.get(dbName)?.stores.get(storeName)?.rows.size ?? 0;
    },
  };
}

function setGlobalProperty(key: string, value: unknown): PropertyDescriptor | undefined {
  const prev = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
  });
  return prev;
}

function restoreGlobalProperty(key: string, prev: PropertyDescriptor | undefined): void {
  if (prev) {
    Object.defineProperty(globalThis, key, prev);
  } else {
    delete (globalThis as Record<string, unknown>)[key];
  }
}

function installFakeCanvasAndImage() {
  let deferNextLoad = false;
  let deferredOnLoad: (() => void) | null = null;

  class FakeImage {
    crossOrigin = '';
    naturalWidth = 320;
    naturalHeight = 400;
    width = 320;
    height = 400;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    #src = '';

    get src() {
      return this.#src;
    }

    set src(value: string) {
      this.#src = value;
      const trigger = () => {
        this.onload?.();
      };
      if (deferNextLoad && !deferredOnLoad) {
        deferNextLoad = false;
        deferredOnLoad = trigger;
      } else {
        queueMicrotask(trigger);
      }
    }
  }

  const fakeDocument = {
    createElement(tagName: string) {
      if (tagName !== 'canvas') {
        return {};
      }
      let lastDrawnSrc = '';
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'high',
            fillRect() {},
            drawImage(img: { src?: string }) {
              lastDrawnSrc = String(img?.src ?? '');
            },
          };
        },
        toDataURL() {
          const suffix = lastDrawnSrc.includes('ZERO_B')
            ? 'ANCHOR_RENDERED_B'
            : 'ANCHOR_RENDERED_A';
          return `data:image/jpeg;base64,${suffix}`;
        },
      };
    },
  };

  const prevDocument = setGlobalProperty('document', fakeDocument);
  const prevImage = setGlobalProperty('Image', FakeImage);

  return {
    deferNextImageLoad() {
      deferNextLoad = true;
      deferredOnLoad = null;
      return () => {
        const cb = deferredOnLoad;
        deferredOnLoad = null;
        deferNextLoad = false;
        if (cb) {
          queueMicrotask(cb);
        }
      };
    },
    restore() {
      restoreGlobalProperty('Image', prevImage);
      restoreGlobalProperty('document', prevDocument);
    },
  };
}

async function seedAllMemberMedia(): Promise<void> {
  await saveMemorizedFaceIdentity({
    sourceImageDataUrl: 'data:image/jpeg;base64,FACE_SOURCE_A',
    singleFacePortraitDataUrl: 'data:image/jpeg;base64,FACE_PORTRAIT_A',
    lightingMode: 'auto_d65',
    manualFaceBox: null,
    selectedFaceIndex: null,
    analysisSnapshot: null,
  });

  saveGarmentDraft({
    version: 1,
    scopeKey: 'closet-a',
    entryMode: 'existing',
    updatedAt: Date.now(),
    existing: {
      name: '울 코트',
      frontPreview: 'data:image/jpeg;base64,DRAFT_PHOTO_A',
    },
  });
  // 초안 디바운스 저장이 IndexedDB까지 반영되도록 잠시 기다린다.
  await new Promise((resolve) => setTimeout(resolve, 260));

  const sliceKey = buildAiVtonCacheKey(SAMPLE_SLICE_PARAMS);
  await persistAiVtonSlices([
    {
      cacheKey: sliceKey,
      avatarConfigHash: SAMPLE_SLICE_PARAMS.avatarConfigHash,
      outfitComboId: SAMPLE_SLICE_PARAMS.outfitComboId,
      styleMode: SAMPLE_SLICE_PARAMS.styleMode,
      angleDeg: SAMPLE_SLICE_PARAMS.angleDeg,
      weatherMood: 'clear',
      effectiveWeather: SAMPLE_SLICE_PARAMS.effectiveWeather,
      imageUrl: 'data:image/png;base64,FITTING_SLICE_A',
      model: 'gemini-vton',
      updatedAt: Date.now(),
    },
  ]);

  const activeOwnerId = getCurrentDeviceMemberId();
  localStorage.setItem(
    CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY,
    JSON.stringify({
      [SAMPLE_ANCHOR_KEY]: {
        dataUrl: 'data:image/jpeg;base64,ANCHOR_A',
        ownerId: activeOwnerId,
      },
    })
  );
  // 메모리 캐시에도 캐릭터 앵커를 올려 함께 비워지는지 검증한다.
  assert.equal(
    getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY),
    'data:image/jpeg;base64,ANCHOR_A'
  );

  saveStoredSkinProfile({
    skinToneHex: '#C28E68',
    personalColor: 'autumn_warm',
    portraitDataUrl: 'data:image/png;base64,SKIN_PORTRAIT_A',
  });

  patchAvatarSpec({
    appearance: {
      facePhotoUrl: 'data:image/png;base64,AVATAR_FACE_A',
    },
  });

  sessionStorage.setItem(
    ACTIVE_VTON_JOB_SESSION_KEY,
    JSON.stringify({ jobId: 'job-a', startedAt: Date.now() })
  );
}

describe('deviceMemberData', () => {
  let prevLocalStorage: PropertyDescriptor | undefined;
  let prevSessionStorage: PropertyDescriptor | undefined;
  let prevIndexedDb: PropertyDescriptor | undefined;
  let prevWindow: PropertyDescriptor | undefined;
  let fakeIndexedDb: ReturnType<typeof createFakeIndexedDb>;

  beforeEach(() => {
    const fakeLocalStorage = createFakeStorage();
    const fakeSessionStorage = createFakeStorage();
    fakeIndexedDb = createFakeIndexedDb();

    prevLocalStorage = setGlobalProperty('localStorage', fakeLocalStorage);
    prevSessionStorage = setGlobalProperty('sessionStorage', fakeSessionStorage);
    prevIndexedDb = setGlobalProperty('indexedDB', fakeIndexedDb);
    prevWindow = setGlobalProperty('window', {
      localStorage: fakeLocalStorage,
      sessionStorage: fakeSessionStorage,
      dispatchEvent: () => true,
      addEventListener: () => {},
    });

    resetAvatarSpecMemorySnapshot();
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
  });

  afterEach(async () => {
    fakeIndexedDb.setFailDelete(FACE_MEMORY_DB_NAME, false);
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    await clearAllGarmentDrafts();
    await clearAllCachedAiVtonSlices();
    await clearCharacterIdentityAnchors();
    resetAvatarSpecMemorySnapshot();

    restoreGlobalProperty('window', prevWindow);
    restoreGlobalProperty('indexedDB', prevIndexedDb);
    restoreGlobalProperty('sessionStorage', prevSessionStorage);
    restoreGlobalProperty('localStorage', prevLocalStorage);
  });

  it('여러 벌 등록 카드는 회원별로 기기에 남고, 저장·제거·로그아웃 때 지워진다', async () => {
    const row = (id: string) => ({
      item: {
        ...createEmptyBatchRow({ id, fileName: `${id}.jpg`, preparingLabel: '사진 준비 중' }),
        previewUrl: `data:image/jpeg;base64,${id}`,
      },
    });
    const loadedIds = async (owner: string) =>
      (await loadBatchDraftRows(owner)).map(({ item }) => item.id);

    setCurrentDeviceMemberId(101);
    void saveBatchDraftRow('101', row('batch-1-0'));
    void saveBatchDraftRow('101', row('batch-1-1'));
    void saveBatchDraftRow('101', row('batch-1-2'));
    void removeBatchDraftRow('101', 'batch-1-1');
    assert.deepEqual(await loadedIds('101'), ['batch-1-0', 'batch-1-2']);
    // The single-add draft in the same store is left alone.
    assert.equal(await loadGarmentDraft('closet-a'), null);

    // Another member neither reads them nor is written to by a late save of the first member.
    setCurrentDeviceMemberId(202);
    assert.deepEqual(await loadedIds('202'), []);
    assert.deepEqual(await loadedIds('101'), []);
    await saveBatchDraftRow('101', row('batch-1-3'));
    assert.equal(fakeIndexedDb.getStoreSize(GARMENT_DRAFT_DB_NAME, GARMENT_DRAFT_STORE_NAME), 2);

    // Cards older than the limit are removed when they are read.
    setCurrentDeviceMemberId(101);
    assert.deepEqual(await loadBatchDraftRows('101', Date.now() + BATCH_DRAFT_TTL_MS + 1000), []);
    assert.equal(fakeIndexedDb.getStoreSize(GARMENT_DRAFT_DB_NAME, GARMENT_DRAFT_STORE_NAME), 0);

    await saveBatchDraftRow('101', row('batch-2-0'));
    await purgeAllLocalUserData();
    assert.equal(fakeIndexedDb.getStoreSize(GARMENT_DRAFT_DB_NAME, GARMENT_DRAFT_STORE_NAME), 0);

    // Without a signed-in member nothing is kept.
    await saveBatchDraftRow(GUEST_DEVICE_OWNER_ID, row('batch-3-0'));
    assert.equal(fakeIndexedDb.getStoreSize(GARMENT_DRAFT_DB_NAME, GARMENT_DRAFT_STORE_NAME), 0);
  });

  it('다른 회원이 로그인하면 이전 기기 미디어를 모두 비우고 새 소유자를 기록한다', async () => {
    setCurrentDeviceMemberId(101);
    localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
    await seedAllMemberMedia();

    const purged = await claimDeviceForMember(202);

    assert.equal(purged, true);
    assert.equal(getCurrentDeviceMemberId(), '202');
    assert.equal(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY), '202');
    assert.equal(await loadMemorizedFaceIdentity(), null);
    assert.equal(hasMemorizedFaceMetaSync(), false);
    assert.equal(await loadGarmentDraft('closet-a'), null);
    assert.equal(fakeIndexedDb.getStoreSize('ainventory_garment_drafts_v1', 'drafts'), 0);
    assert.equal(peekMemoryAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal((await listCachedAiVtonOutfits()).length, 0);
    assert.equal(fakeIndexedDb.getStoreSize('ainventory_gemini_vton_cache_v5', 'vton_slices'), 0);
    assert.equal(getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY), null);
    assert.equal(localStorage.getItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY), null);
    assert.equal(getStoredSkinProfile().portraitDataUrl, null);
    assert.equal(getAvatarSpecSnapshot().spec.appearance.facePhotoUrl, null);
    assert.equal(sessionStorage.getItem(ACTIVE_VTON_JOB_SESSION_KEY), null);
  });

  it('같은 회원이 다시 로그인하면 기기 미디어를 유지한다', async () => {
    setCurrentDeviceMemberId(101);
    localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
    await seedAllMemberMedia();

    const purged = await claimDeviceForMember(101);

    assert.equal(purged, false);
    assert.equal(getCurrentDeviceMemberId(), '101');
    assert.equal(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY), '101');
    assert.equal(
      (await loadMemorizedFaceIdentity())?.singleFacePortraitDataUrl,
      'data:image/jpeg;base64,FACE_PORTRAIT_A'
    );
    assert.equal(hasMemorizedFaceMetaSync(), true);
    assert.equal((await loadGarmentDraft('closet-a'))?.existing?.name, '울 코트');
    assert.equal(
      peekMemoryAiVtonSlice(SAMPLE_SLICE_PARAMS)?.imageUrl,
      'data:image/png;base64,FITTING_SLICE_A'
    );
    assert.equal(
      getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY),
      'data:image/jpeg;base64,ANCHOR_A'
    );
    assert.equal(
      getStoredSkinProfile().portraitDataUrl,
      'data:image/png;base64,SKIN_PORTRAIT_A'
    );
    assert.equal(
      getAvatarSpecSnapshot().spec.appearance.facePhotoUrl,
      'data:image/png;base64,AVATAR_FACE_A'
    );
    assert.notEqual(sessionStorage.getItem(ACTIVE_VTON_JOB_SESSION_KEY), null);
  });

  it('저장된 소유자 ID가 아직 없으면 기존 기기 미디어를 지우지 않고 현재 회원으로 기록한다', async () => {
    await seedAllMemberMedia();
    assert.equal(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY), null);

    const purged = await claimDeviceForMember('member-legacy');

    assert.equal(purged, false);
    assert.equal(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY), 'member-legacy');
    assert.equal(fakeIndexedDb.getStoreSize(FACE_MEMORY_DB_NAME, FACE_MEMORY_STORE_NAME), 1);
    assert.equal(fakeIndexedDb.getStoreSize(GARMENT_DRAFT_DB_NAME, GARMENT_DRAFT_STORE_NAME), 1);
    assert.equal(fakeIndexedDb.getStoreSize(VTON_SLICE_DB_NAME, VTON_SLICE_STORE_NAME), 1);
    assert.notEqual(localStorage.getItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY), null);
    assert.equal(await loadMemorizedFaceIdentity(), null);
    assert.equal(await loadGarmentDraft('closet-a'), null);
    assert.equal((await listCachedAiVtonOutfits()).length, 0);
    assert.equal(getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY), null);
    assert.equal(
      getStoredSkinProfile().portraitDataUrl,
      'data:image/png;base64,SKIN_PORTRAIT_A'
    );
    assert.equal(
      getAvatarSpecSnapshot().spec.appearance.facePhotoUrl,
      'data:image/png;base64,AVATAR_FACE_A'
    );
    assert.notEqual(sessionStorage.getItem(ACTIVE_VTON_JOB_SESSION_KEY), null);
  });

  it('계정 삭제 로컬 초기화 시 오프라인 캐시와 모든 기기 회원 미디어를 비운다', async () => {
    setCurrentDeviceMemberId(101);
    localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
    await writeCachedResponse('/garments?closet=mine', { garments: [{ id: 1 }] });
    await seedAllMemberMedia();

    await purgeAllLocalUserData();

    assert.equal(getCurrentDeviceMemberId(), GUEST_DEVICE_OWNER_ID);
    assert.equal(await readCachedResponse('/garments?closet=mine'), null);
    assert.equal(await loadMemorizedFaceIdentity(), null);
    assert.equal(hasMemorizedFaceMetaSync(), false);
    assert.equal(await loadGarmentDraft('closet-a'), null);
    assert.equal(fakeIndexedDb.getStoreSize('ainventory_garment_drafts_v1', 'drafts'), 0);
    assert.equal(peekMemoryAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal((await listCachedAiVtonOutfits()).length, 0);
    assert.equal(fakeIndexedDb.getStoreSize('ainventory_gemini_vton_cache_v5', 'vton_slices'), 0);
    assert.equal(getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY), null);
    assert.equal(localStorage.getItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY), null);
    assert.equal(localStorage.getItem(SKIN_PROFILE_STORAGE_KEY), null);
    assert.equal(localStorage.getItem(AVATAR_SPEC_STORAGE_KEY), null);
    assert.equal(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY), null);
    assert.equal(getStoredSkinProfile().portraitDataUrl ?? null, null);
    assert.equal(getAvatarSpecSnapshot().spec.appearance.facePhotoUrl, null);
    assert.equal(sessionStorage.getItem(ACTIVE_VTON_JOB_SESSION_KEY), null);
  });

  it('IndexedDB 삭제가 실패해도 다음 회원 B는 A의 얼굴 기록을 받지 못한다', async () => {
    await claimDeviceForMember(101);
    await saveMemorizedFaceIdentity({
      sourceImageDataUrl: 'data:image/jpeg;base64,FACE_SOURCE_A',
      singleFacePortraitDataUrl: 'data:image/jpeg;base64,FACE_PORTRAIT_A',
      lightingMode: 'auto_d65',
      manualFaceBox: null,
      selectedFaceIndex: null,
      analysisSnapshot: null,
    });

    // IndexedDB 삭제가 실패해 A의 얼굴 기록이 그대로 남는 상황을 만든다.
    fakeIndexedDb.setFailDelete(FACE_MEMORY_DB_NAME, true);
    await claimDeviceForMember(202);

    const rawRecord = fakeIndexedDb.getRawRow(
      FACE_MEMORY_DB_NAME,
      FACE_MEMORY_STORE_NAME,
      FACE_MEMORY_ACTIVE_KEY
    ) as { ownerId?: string; singleFacePortraitDataUrl?: string } | undefined;
    assert.equal(rawRecord?.ownerId, '101');
    assert.equal(rawRecord?.singleFacePortraitDataUrl, 'data:image/jpeg;base64,FACE_PORTRAIT_A');
    assert.equal(await loadMemorizedFaceIdentity(), null);
    assert.equal(hasMemorizedFaceMetaSync(), false);
    assert.equal(getMemorizedFaceMetaSync(), null);
  });

  it('다른 탭이 회원 A로 뒤늦게 얼굴을 저장해도 회원 B는 null을 받는다', async () => {
    await claimDeviceForMember(101);
    const releaseLateOpen = fakeIndexedDb.deferNextOpen(FACE_MEMORY_DB_NAME);

    // 탭 A가 회원 A 상태로 저장을 시작한 뒤 IndexedDB 열기가 지연되는 상황을 만든다.
    const lateSavePromise = saveMemorizedFaceIdentity({
      sourceImageDataUrl: 'data:image/jpeg;base64,LATE_SOURCE_A',
      singleFacePortraitDataUrl: 'data:image/jpeg;base64,LATE_PORTRAIT_A',
      lightingMode: 'auto_d65',
      manualFaceBox: null,
      selectedFaceIndex: null,
      analysisSnapshot: null,
    });

    // 그사이 회원 B가 로그인해 기기 소유자를 바꾼다.
    await claimDeviceForMember(202);

    // 지연됐던 탭 A 저장이 뒤늦게 끝난다.
    releaseLateOpen();
    await lateSavePromise;

    const rawRecord = fakeIndexedDb.getRawRow(
      FACE_MEMORY_DB_NAME,
      FACE_MEMORY_STORE_NAME,
      FACE_MEMORY_ACTIVE_KEY
    ) as { ownerId?: string } | undefined;
    assert.equal(rawRecord?.ownerId, '101');
    assert.equal(await loadMemorizedFaceIdentity(), null);
    assert.equal(hasMemorizedFaceMetaSync(), false);

    // 다른 탭이 메타까지 A 표식으로 다시 기록해도 B 탭에서는 읽히지 않는다.
    setCurrentDeviceMemberId(101);
    await saveMemorizedFaceIdentity({
      sourceImageDataUrl: 'data:image/jpeg;base64,LATE_SOURCE_A_2',
      singleFacePortraitDataUrl: 'data:image/jpeg;base64,LATE_PORTRAIT_A_2',
      lightingMode: 'auto_d65',
      manualFaceBox: null,
      selectedFaceIndex: null,
      analysisSnapshot: null,
    });
    setCurrentDeviceMemberId(202);
    assert.equal(hasMemorizedFaceMetaSync(), false);
    assert.equal(getMemorizedFaceMetaSync(), null);
    assert.equal(await loadMemorizedFaceIdentity(), null);
  });

  it('소유자 없는 기존 얼굴 기록은 부팅 복구에서 귀속되고 신규 로그인에서는 로드하지 않는다', async () => {
    const legacyRecord = {
      version: 1,
      memorizedAt: 1700000000000,
      sourceImageDataUrl: 'data:image/jpeg;base64,LEGACY_SOURCE',
      singleFacePortraitDataUrl: 'data:image/jpeg;base64,LEGACY_PORTRAIT',
      lightingMode: 'auto_d65',
      manualFaceBox: null,
      selectedFaceIndex: null,
      analysisSnapshot: null,
    };
    const legacyMeta = {
      memorizedAt: 1700000000000,
      hasManualSelection: false,
      detectedFaceCount: 1,
    };

    // 1) 신규 로그인 경로: 소유자 없는 기록을 로드하지도 지우지도 않고 새 사진이 덮어쓴다.
    fakeIndexedDb.seedRawRow(
      FACE_MEMORY_DB_NAME,
      FACE_MEMORY_STORE_NAME,
      FACE_MEMORY_ACTIVE_KEY,
      legacyRecord
    );
    localStorage.setItem(FACE_MEMORY_META_KEY, JSON.stringify(legacyMeta));

    await claimDeviceForMember(202);
    assert.equal(await loadMemorizedFaceIdentity(), null);
    assert.equal(hasMemorizedFaceMetaSync(), false);
    assert.equal(getMemorizedFaceMetaSync(), null);
    assert.equal(fakeIndexedDb.getStoreSize(FACE_MEMORY_DB_NAME, FACE_MEMORY_STORE_NAME), 1);

    // 이미 기기 소유자가 기록된 뒤에는 부팅 옵션으로도 이전 미귀속 기록을 가져오지 않는다.
    await claimDeviceForMember(202, { adoptUnownedFace: true });
    assert.equal(await loadMemorizedFaceIdentity(), null);
    assert.equal(hasMemorizedFaceMetaSync(), false);

    // 새 사진을 저장하면 현재 회원 표식으로 교체된다.
    await saveMemorizedFaceIdentity({
      sourceImageDataUrl: 'data:image/jpeg;base64,NEW_SOURCE_B',
      singleFacePortraitDataUrl: 'data:image/jpeg;base64,NEW_PORTRAIT_B',
      lightingMode: 'auto_d65',
      manualFaceBox: null,
      selectedFaceIndex: null,
      analysisSnapshot: null,
    });
    const savedB = await loadMemorizedFaceIdentity();
    assert.equal(savedB?.ownerId, '202');
    assert.equal(savedB?.singleFacePortraitDataUrl, 'data:image/jpeg;base64,NEW_PORTRAIT_B');
    assert.equal(hasMemorizedFaceMetaSync(), true);

    // 2) 부팅 세션 복구 경로: 기기 소유자 키가 아직 없을 때만 기존 미귀속 얼굴을 현재 회원으로 귀속한다.
    localStorage.removeItem(DEVICE_OWNER_STORAGE_KEY);
    localStorage.setItem(FACE_MEMORY_META_KEY, JSON.stringify(legacyMeta));
    fakeIndexedDb.seedRawRow(
      FACE_MEMORY_DB_NAME,
      FACE_MEMORY_STORE_NAME,
      FACE_MEMORY_ACTIVE_KEY,
      legacyRecord
    );
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);

    await claimDeviceForMember(101, { adoptUnownedFace: true });
    const adoptedA = await loadMemorizedFaceIdentity();
    assert.equal(adoptedA?.ownerId, '101');
    assert.equal(adoptedA?.singleFacePortraitDataUrl, 'data:image/jpeg;base64,LEGACY_PORTRAIT');
    assert.equal(adoptedA?.memorizedAt, 1700000000000);
    assert.equal(hasMemorizedFaceMetaSync(), true);
    assert.equal(getMemorizedFaceMetaSync()?.ownerId, '101');
  });

  it('샘플 모달 경로에서는 회원의 얼굴 기록이 null로 반환된다', async () => {
    await claimDeviceForMember(101);
    await saveMemorizedFaceIdentity({
      sourceImageDataUrl: 'data:image/jpeg;base64,FACE_SOURCE_A',
      singleFacePortraitDataUrl: 'data:image/jpeg;base64,FACE_PORTRAIT_A',
      lightingMode: 'auto_d65',
      manualFaceBox: null,
      selectedFaceIndex: null,
      analysisSnapshot: null,
    });

    // 샘플 화면이나 로그아웃 상태에서는 현재 탭 회원 ID가 'guest'가 된다.
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    assert.equal(getCurrentDeviceMemberId(), 'guest');

    // SkinToneAnalysisModal이 열릴 때 호출하는 loadMemorizedFaceIdentity 경로는 null을 받는다.
    assert.equal(await loadMemorizedFaceIdentity(), null);
    assert.equal(hasMemorizedFaceMetaSync(), false);
    assert.equal(getMemorizedFaceMetaSync(), null);

    // 회원 A의 기기 데이터는 지워지지 않아 다시 로그인하면 그대로 복원된다.
    await claimDeviceForMember(101);
    assert.equal(
      (await loadMemorizedFaceIdentity())?.singleFacePortraitDataUrl,
      'data:image/jpeg;base64,FACE_PORTRAIT_A'
    );
  });

  it('다른 탭이 회원 A로 피팅 슬라이스를 뒤늦게 저장해도 회원 B는 캐시와 기록에서 받지 못한다', async () => {
    await claimDeviceForMember(101);
    const sliceKey = buildAiVtonCacheKey(SAMPLE_SLICE_PARAMS);
    const releaseLateSlicePut = fakeIndexedDb.deferNextPut(VTON_SLICE_DB_NAME);

    // 탭 A가 회원 A 상태로 피팅 슬라이스 저장을 시작한 뒤 IndexedDB 기록이 지연된다.
    const latePersistPromise = persistAiVtonSlices([
      {
        cacheKey: sliceKey,
        avatarConfigHash: SAMPLE_SLICE_PARAMS.avatarConfigHash,
        outfitComboId: SAMPLE_SLICE_PARAMS.outfitComboId,
        styleMode: SAMPLE_SLICE_PARAMS.styleMode,
        angleDeg: SAMPLE_SLICE_PARAMS.angleDeg,
        weatherMood: 'clear',
        effectiveWeather: SAMPLE_SLICE_PARAMS.effectiveWeather,
        imageUrl: 'data:image/png;base64,LATE_SLICE_A',
        model: 'gemini-vton',
        updatedAt: Date.now(),
      },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    // 그사이 회원 B가 로그인해 기기 소유자를 바꾸고 기존 캐시를 비운다.
    await claimDeviceForMember(202);

    // 지연됐던 탭 A의 슬라이스 기록이 뒤늦게 IndexedDB에 저장된다.
    releaseLateSlicePut();
    await latePersistPromise;

    const rawSlice = fakeIndexedDb.getRawRow(
      VTON_SLICE_DB_NAME,
      VTON_SLICE_STORE_NAME,
      sliceKey
    ) as { ownerId?: string } | undefined;
    assert.equal(rawSlice?.ownerId, '101');
    assert.equal(peekMemoryAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal(await readCachedAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal((await listCachedAiVtonOutfits()).length, 0);

    // 다른 탭이 A 상태로 메모리와 IndexedDB에 다시 써도 B 탭에서는 읽히지 않는다.
    setCurrentDeviceMemberId(101);
    await persistAiVtonSlices([
      {
        cacheKey: sliceKey,
        avatarConfigHash: SAMPLE_SLICE_PARAMS.avatarConfigHash,
        outfitComboId: SAMPLE_SLICE_PARAMS.outfitComboId,
        styleMode: SAMPLE_SLICE_PARAMS.styleMode,
        angleDeg: SAMPLE_SLICE_PARAMS.angleDeg,
        weatherMood: 'clear',
        effectiveWeather: SAMPLE_SLICE_PARAMS.effectiveWeather,
        imageUrl: 'data:image/png;base64,LATE_SLICE_A_2',
        model: 'gemini-vton',
        updatedAt: Date.now(),
      },
    ]);
    setCurrentDeviceMemberId(202);
    assert.equal(peekMemoryAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal(await readCachedAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal((await listCachedAiVtonOutfits()).length, 0);
  });

  it('다른 탭이 회원 A로 의류 초안을 뒤늦게 저장해도 회원 B는 null을 받는다', async () => {
    await claimDeviceForMember(101);
    const releaseLateDraftPut = fakeIndexedDb.deferNextPut(GARMENT_DRAFT_DB_NAME);

    // 탭 A가 회원 A 상태로 초안을 저장하고 디바운스 후 IndexedDB 기록이 지연된다.
    saveGarmentDraft({
      version: 1,
      scopeKey: 'closet-a',
      entryMode: 'existing',
      updatedAt: Date.now(),
      existing: {
        name: '늦게 저장된 코트',
        frontPreview: 'data:image/jpeg;base64,LATE_DRAFT_A',
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 260));

    // 회원 B가 로그인해 기기 소유자를 바꾸고 초안 저장소를 비운다.
    await claimDeviceForMember(202);

    // 지연됐던 탭 A의 초안 기록이 뒤늦게 IndexedDB에 반영된다.
    releaseLateDraftPut();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const rawDraft = fakeIndexedDb.getRawRow(
      GARMENT_DRAFT_DB_NAME,
      GARMENT_DRAFT_STORE_NAME,
      'closet-a'
    ) as { ownerId?: string } | undefined;
    assert.equal(rawDraft?.ownerId, '101');
    assert.equal(getGarmentDraftSync('closet-a'), null);
    assert.equal(await loadGarmentDraft('closet-a'), null);

    // 다른 탭이 A 상태로 메모리와 IndexedDB에 다시 써도 B 탭에서는 읽히지 않는다.
    setCurrentDeviceMemberId(101);
    saveGarmentDraft({
      version: 1,
      scopeKey: 'closet-a',
      entryMode: 'existing',
      updatedAt: Date.now(),
      existing: {
        name: '다른 탭 초안 A',
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 260));
    setCurrentDeviceMemberId(202);
    assert.equal(getGarmentDraftSync('closet-a'), null);
    assert.equal(await loadGarmentDraft('closet-a'), null);
  });

  it('소유자 없는 기존 슬라이스·초안·캐릭터 앵커는 부팅 귀속 회원에게만 반환된다', async () => {
    const sliceKey = buildAiVtonCacheKey(SAMPLE_SLICE_PARAMS);
    const seedUnownedLegacyRecords = () => {
      fakeIndexedDb.seedRawRow(VTON_SLICE_DB_NAME, VTON_SLICE_STORE_NAME, sliceKey, {
        cacheKey: sliceKey,
        avatarConfigHash: SAMPLE_SLICE_PARAMS.avatarConfigHash,
        outfitComboId: SAMPLE_SLICE_PARAMS.outfitComboId,
        styleMode: SAMPLE_SLICE_PARAMS.styleMode,
        angleDeg: SAMPLE_SLICE_PARAMS.angleDeg,
        weatherMood: 'clear',
        effectiveWeather: SAMPLE_SLICE_PARAMS.effectiveWeather,
        imageUrl: 'data:image/png;base64,LEGACY_SLICE',
        model: 'gemini-vton',
        updatedAt: Date.now(),
      });
      fakeIndexedDb.seedRawRow(GARMENT_DRAFT_DB_NAME, GARMENT_DRAFT_STORE_NAME, 'closet-legacy', {
        version: 1,
        scopeKey: 'closet-legacy',
        entryMode: 'existing',
        updatedAt: Date.now(),
        existing: {
          name: '기존 미귀속 재킷',
        },
      });
      localStorage.setItem(
        CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY,
        JSON.stringify({
          [SAMPLE_ANCHOR_KEY]: 'data:image/jpeg;base64,LEGACY_ANCHOR',
        })
      );
    };

    // 1) 신규 로그인에서는 소유자 없는 기존 기록을 지우지 않고 반환하지도 않는다.
    seedUnownedLegacyRecords();
    await claimDeviceForMember(202);
    assert.equal(await readCachedAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal((await listCachedAiVtonOutfits()).length, 0);
    assert.equal(await loadGarmentDraft('closet-legacy'), null);
    assert.equal(getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY), null);
    assert.equal(fakeIndexedDb.getStoreSize(VTON_SLICE_DB_NAME, VTON_SLICE_STORE_NAME), 1);
    assert.equal(fakeIndexedDb.getStoreSize(GARMENT_DRAFT_DB_NAME, GARMENT_DRAFT_STORE_NAME), 1);

    // 이미 기기 소유자가 기록된 뒤에는 부팅 복구여도 미귀속 기록을 반환하지 않는다.
    await claimDeviceForMember(202, { adoptUnownedDevice: true });
    assert.equal(await readCachedAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal(await loadGarmentDraft('closet-legacy'), null);
    assert.equal(getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY), null);

    // 2) 기기 소유자 키가 없는 부팅 세션 복구에서만 해당 회원에게 기존 기록을 허용한다.
    localStorage.removeItem(DEVICE_OWNER_STORAGE_KEY);
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    await claimDeviceForMember(101, { adoptUnownedDevice: true });

    assert.equal(
      (await readCachedAiVtonSlice(SAMPLE_SLICE_PARAMS))?.slice.imageUrl,
      'data:image/png;base64,LEGACY_SLICE'
    );
    assert.equal((await listCachedAiVtonOutfits()).length, 1);
    assert.equal((await loadGarmentDraft('closet-legacy'))?.existing?.name, '기존 미귀속 재킷');
    assert.equal(
      getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY),
      'data:image/jpeg;base64,LEGACY_ANCHOR'
    );

    // 샘플이나 다른 회원 전환 시에는 다시 반환되지 않는다.
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    assert.equal(peekMemoryAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal(await readCachedAiVtonSlice(SAMPLE_SLICE_PARAMS), null);
    assert.equal((await listCachedAiVtonOutfits()).length, 0);
    assert.equal(getGarmentDraftSync('closet-legacy'), null);
    assert.equal(await loadGarmentDraft('closet-legacy'), null);
    assert.equal(getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY), null);
  });

  it('A 작업 시작 후 B로 전환되면 expectedOwnerId가 다른 A의 뒤늦은 저장은 B 기록을 덮어쓰지 않고 null을 반환한다', async () => {
    await claimDeviceForMember(101);
    const ownerA = getCurrentDeviceMemberId();
    assert.equal(ownerA, '101');

    // A가 비동기 작업을 시작한 뒤 로그아웃하고 B가 로그인해 자기 데이터를 저장한다.
    await claimDeviceForMember(202);
    const ownerB = getCurrentDeviceMemberId();
    assert.equal(ownerB, '202');

    const sliceKey = buildAiVtonCacheKey(SAMPLE_SLICE_PARAMS);

    const savedFaceB = await saveMemorizedFaceIdentity(
      {
        sourceImageDataUrl: 'data:image/jpeg;base64,FACE_SOURCE_B',
        singleFacePortraitDataUrl: 'data:image/jpeg;base64,FACE_PORTRAIT_B',
        lightingMode: 'auto_d65',
        manualFaceBox: null,
        selectedFaceIndex: null,
        analysisSnapshot: null,
      },
      { expectedOwnerId: ownerB }
    );
    assert.equal(savedFaceB?.ownerId, '202');

    const savedSlicesB = await persistAiVtonSlices(
      [
        {
          cacheKey: sliceKey,
          avatarConfigHash: SAMPLE_SLICE_PARAMS.avatarConfigHash,
          outfitComboId: SAMPLE_SLICE_PARAMS.outfitComboId,
          styleMode: SAMPLE_SLICE_PARAMS.styleMode,
          angleDeg: SAMPLE_SLICE_PARAMS.angleDeg,
          weatherMood: 'clear',
          effectiveWeather: SAMPLE_SLICE_PARAMS.effectiveWeather,
          imageUrl: 'data:image/png;base64,FITTING_SLICE_B',
          model: 'gemini-vton',
          updatedAt: Date.now(),
        },
      ],
      { expectedOwnerId: ownerB }
    );
    assert.equal(savedSlicesB?.length, 1);
    assert.equal(savedSlicesB?.[0]?.ownerId, '202');

    const savedSkinB = saveStoredSkinProfile(
      {
        skinToneHex: '#C28E68',
        personalColor: 'autumn_warm',
        portraitDataUrl: 'data:image/png;base64,SKIN_PORTRAIT_B',
      },
      { expectedOwnerId: ownerB }
    );
    assert.equal(savedSkinB?.portraitDataUrl, 'data:image/png;base64,SKIN_PORTRAIT_B');

    const domMock = installFakeCanvasAndImage();
    try {
      const savedAnchorB = await saveCharacterIdentityAnchorFromZeroSlice({
        anchorKey: SAMPLE_ANCHOR_KEY,
        zeroSliceDataUrl: 'data:image/png;base64,ZERO_B',
        expectedOwnerId: ownerB,
      });
      assert.equal(savedAnchorB, 'data:image/jpeg;base64,ANCHOR_RENDERED_B');

      // A의 뒤늦은 저장은 expectedOwnerId 불일치로 모두 null을 반환하고 아무것도 쓰지 않는다.
      assert.equal(
        await saveMemorizedFaceIdentity(
          {
            sourceImageDataUrl: 'data:image/jpeg;base64,FACE_SOURCE_A_LATE',
            singleFacePortraitDataUrl: 'data:image/jpeg;base64,FACE_PORTRAIT_A_LATE',
            lightingMode: 'auto_d65',
            manualFaceBox: null,
            selectedFaceIndex: null,
            analysisSnapshot: null,
          },
          { expectedOwnerId: ownerA }
        ),
        null
      );

      assert.equal(
        await persistAiVtonSlices(
          [
            {
              cacheKey: sliceKey,
              avatarConfigHash: SAMPLE_SLICE_PARAMS.avatarConfigHash,
              outfitComboId: SAMPLE_SLICE_PARAMS.outfitComboId,
              styleMode: SAMPLE_SLICE_PARAMS.styleMode,
              angleDeg: SAMPLE_SLICE_PARAMS.angleDeg,
              weatherMood: 'clear',
              effectiveWeather: SAMPLE_SLICE_PARAMS.effectiveWeather,
              imageUrl: 'data:image/png;base64,FITTING_SLICE_A_LATE',
              model: 'gemini-vton',
              updatedAt: Date.now() + 100,
            },
          ],
          { expectedOwnerId: ownerA }
        ),
        null
      );

      assert.equal(
        await saveCharacterIdentityAnchorFromZeroSlice({
          anchorKey: SAMPLE_ANCHOR_KEY,
          zeroSliceDataUrl: 'data:image/png;base64,ZERO_A',
          expectedOwnerId: ownerA,
        }),
        null
      );

      assert.equal(
        saveStoredSkinProfile(
          {
            skinToneHex: '#8E5C40',
            personalColor: 'winter_cool',
            portraitDataUrl: 'data:image/png;base64,SKIN_PORTRAIT_A_LATE',
          },
          { expectedOwnerId: ownerA }
        ),
        null
      );
    } finally {
      domMock.restore();
    }

    // B의 얼굴, 슬라이스, 캐릭터 앵커, 피부 프로필이 그대로 유지되며 A 데이터가 B ID로 찍히지 않는다.
    const loadedFaceB = await loadMemorizedFaceIdentity();
    assert.equal(loadedFaceB?.ownerId, '202');
    assert.equal(loadedFaceB?.singleFacePortraitDataUrl, 'data:image/jpeg;base64,FACE_PORTRAIT_B');
    assert.equal(getMemorizedFaceMetaSync()?.ownerId, '202');

    const rawSlice = fakeIndexedDb.getRawRow(
      VTON_SLICE_DB_NAME,
      VTON_SLICE_STORE_NAME,
      sliceKey
    ) as { ownerId?: string; imageUrl?: string } | undefined;
    assert.equal(rawSlice?.ownerId, '202');
    assert.equal(rawSlice?.imageUrl, 'data:image/png;base64,FITTING_SLICE_B');
    assert.equal(
      (await readCachedAiVtonSlice(SAMPLE_SLICE_PARAMS))?.slice.imageUrl,
      'data:image/png;base64,FITTING_SLICE_B'
    );

    assert.equal(
      getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY),
      'data:image/jpeg;base64,ANCHOR_RENDERED_B'
    );
    const rawAnchorBag = JSON.parse(
      localStorage.getItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY) || '{}'
    ) as Record<string, { dataUrl?: string; ownerId?: string }>;
    assert.equal(rawAnchorBag[SAMPLE_ANCHOR_KEY]?.ownerId, '202');
    assert.equal(
      rawAnchorBag[SAMPLE_ANCHOR_KEY]?.dataUrl,
      'data:image/jpeg;base64,ANCHOR_RENDERED_B'
    );

    const loadedSkinB = getStoredSkinProfile();
    assert.equal(loadedSkinB.portraitDataUrl, 'data:image/png;base64,SKIN_PORTRAIT_B');
    assert.equal(loadedSkinB.skinToneHex, '#C28E68');
  });

  it('기기에 저장하지 못한 얼굴 사진은 저장했다고 알리지 않고 앞서 저장한 사진을 남긴다', async () => {
    await claimDeviceForMember(101);
    const base = {
      lightingMode: 'auto_d65' as const,
      manualFaceBox: null,
      selectedFaceIndex: null,
      analysisSnapshot: null,
    };
    const first = await saveMemorizedFaceIdentity(
      { ...base, sourceImageDataUrl: 'data:,FIRST', singleFacePortraitDataUrl: 'data:,FIRST' },
      { expectedOwnerId: '101' }
    );
    assert.equal(first?.persisted, true);

    const workingIndexedDb = setGlobalProperty('indexedDB', undefined);
    try {
      const failed = await saveMemorizedFaceIdentity(
        { ...base, sourceImageDataUrl: 'data:,SECOND', singleFacePortraitDataUrl: 'data:,SECOND' },
        { expectedOwnerId: '101' }
      );
      assert.equal(failed?.persisted, false);
      assert.equal(failed?.singleFacePortraitDataUrl, 'data:,SECOND');
    } finally {
      restoreGlobalProperty('indexedDB', workingIndexedDb);
    }

    // 저장소는 열렸지만 쓰기가 중간에 취소되거나(abort) 오류가 난 경우도 저장 실패다.
    const firstMeta = getMemorizedFaceMetaSync();
    for (const outcome of ['onabort', 'onerror'] as const) {
      const failingDb = {
        close() {},
        objectStoreNames: { contains: () => true },
        transaction() {
          const tx: Record<string, unknown> = { objectStore: () => ({ put() {} }) };
          queueMicrotask(() => (tx[outcome] as (() => void) | undefined)?.());
          return tx;
        },
      };
      const previousIndexedDb = setGlobalProperty('indexedDB', {
        open() {
          const req: Record<string, unknown> = { result: failingDb };
          queueMicrotask(() => (req.onsuccess as (() => void) | undefined)?.());
          return req;
        },
      });
      try {
        const failed = await saveMemorizedFaceIdentity(
          { ...base, sourceImageDataUrl: 'data:,THIRD', singleFacePortraitDataUrl: 'data:,THIRD' },
          { expectedOwnerId: '101' }
        );
        assert.equal(failed?.persisted, false, outcome);
        assert.deepEqual(getMemorizedFaceMetaSync(), firstMeta, outcome);
      } finally {
        restoreGlobalProperty('indexedDB', previousIndexedDb);
      }
    }
    assert.equal((await loadMemorizedFaceIdentity())?.singleFacePortraitDataUrl, 'data:,FIRST');
  });

  it('DB 열기나 이미지 변환 도중 B로 전환되면 expectedOwnerId 재검사로 put 직전에 중단된다', async () => {
    await claimDeviceForMember(101);
    const sliceKey = buildAiVtonCacheKey(SAMPLE_SLICE_PARAMS);

    // 1) 얼굴 저장: A가 DB 열기를 기다리는 동안 B가 로그인해 B 얼굴을 저장한다.
    const releaseFaceOpen = fakeIndexedDb.deferNextOpen(FACE_MEMORY_DB_NAME);
    const lateFacePromise = saveMemorizedFaceIdentity(
      {
        sourceImageDataUrl: 'data:image/jpeg;base64,FACE_SOURCE_A_RACE',
        singleFacePortraitDataUrl: 'data:image/jpeg;base64,FACE_PORTRAIT_A_RACE',
        lightingMode: 'auto_d65',
        manualFaceBox: null,
        selectedFaceIndex: null,
        analysisSnapshot: null,
      },
      { expectedOwnerId: '101' }
    );

    await claimDeviceForMember(202);
    const savedFaceB = await saveMemorizedFaceIdentity(
      {
        sourceImageDataUrl: 'data:image/jpeg;base64,FACE_SOURCE_B_RACE',
        singleFacePortraitDataUrl: 'data:image/jpeg;base64,FACE_PORTRAIT_B_RACE',
        lightingMode: 'auto_d65',
        manualFaceBox: null,
        selectedFaceIndex: null,
        analysisSnapshot: null,
      },
      { expectedOwnerId: '202' }
    );
    assert.equal(savedFaceB?.ownerId, '202');

    releaseFaceOpen();
    assert.equal(await lateFacePromise, null);
    const rawFace = fakeIndexedDb.getRawRow(
      FACE_MEMORY_DB_NAME,
      FACE_MEMORY_STORE_NAME,
      FACE_MEMORY_ACTIVE_KEY
    ) as { ownerId?: string; singleFacePortraitDataUrl?: string } | undefined;
    assert.equal(rawFace?.ownerId, '202');
    assert.equal(rawFace?.singleFacePortraitDataUrl, 'data:image/jpeg;base64,FACE_PORTRAIT_B_RACE');
    assert.equal(getMemorizedFaceMetaSync()?.ownerId, '202');

    // 2) 캐릭터 앵커: A가 이미지 변환을 기다리는 동안 B가 로그인해 B 앵커를 저장한다.
    await claimDeviceForMember(101);
    const domMock = installFakeCanvasAndImage();
    try {
      const releaseAnchorLoad = domMock.deferNextImageLoad();
      const lateAnchorPromise = saveCharacterIdentityAnchorFromZeroSlice({
        anchorKey: SAMPLE_ANCHOR_KEY,
        zeroSliceDataUrl: 'data:image/png;base64,ZERO_A',
        expectedOwnerId: '101',
      });

      await claimDeviceForMember(202);
      const savedAnchorB = await saveCharacterIdentityAnchorFromZeroSlice({
        anchorKey: SAMPLE_ANCHOR_KEY,
        zeroSliceDataUrl: 'data:image/png;base64,ZERO_B',
        expectedOwnerId: '202',
      });
      assert.equal(savedAnchorB, 'data:image/jpeg;base64,ANCHOR_RENDERED_B');

      releaseAnchorLoad();
      assert.equal(await lateAnchorPromise, null);
      assert.equal(
        getStoredCharacterIdentityAnchor(SAMPLE_ANCHOR_KEY),
        'data:image/jpeg;base64,ANCHOR_RENDERED_B'
      );
    } finally {
      domMock.restore();
    }

    // 3) 피팅 슬라이스: A가 DB 열기를 기다리는 동안 B로 전환되면 put과 L1 캐시에 기록되지 않는다.
    const freshIndexedDb = createFakeIndexedDb();
    const prevMidTestIdb = setGlobalProperty('indexedDB', freshIndexedDb);
    try {
      setCurrentDeviceMemberId(101);
      const releaseSliceOpen = freshIndexedDb.deferNextOpen(VTON_SLICE_DB_NAME);
      const lateSlicePromise = persistAiVtonSlices(
        [
          {
            cacheKey: sliceKey,
            avatarConfigHash: SAMPLE_SLICE_PARAMS.avatarConfigHash,
            outfitComboId: SAMPLE_SLICE_PARAMS.outfitComboId,
            styleMode: SAMPLE_SLICE_PARAMS.styleMode,
            angleDeg: SAMPLE_SLICE_PARAMS.angleDeg,
            weatherMood: 'clear',
            effectiveWeather: SAMPLE_SLICE_PARAMS.effectiveWeather,
            imageUrl: 'data:image/png;base64,FITTING_SLICE_A_RACE',
            model: 'gemini-vton',
            updatedAt: Date.now(),
          },
        ],
        { expectedOwnerId: '101' }
      );

      setCurrentDeviceMemberId(202);
      releaseSliceOpen();
      assert.equal(await lateSlicePromise, null);
      assert.equal(freshIndexedDb.getStoreSize(VTON_SLICE_DB_NAME, VTON_SLICE_STORE_NAME), 0);
      assert.equal(peekMemoryAiVtonSlice(SAMPLE_SLICE_PARAMS), null);

      // 같은 회원 B의 저장은 정상 동작한다.
      const savedSliceB = await persistAiVtonSlices(
        [
          {
            cacheKey: sliceKey,
            avatarConfigHash: SAMPLE_SLICE_PARAMS.avatarConfigHash,
            outfitComboId: SAMPLE_SLICE_PARAMS.outfitComboId,
            styleMode: SAMPLE_SLICE_PARAMS.styleMode,
            angleDeg: SAMPLE_SLICE_PARAMS.angleDeg,
            weatherMood: 'clear',
            effectiveWeather: SAMPLE_SLICE_PARAMS.effectiveWeather,
            imageUrl: 'data:image/png;base64,FITTING_SLICE_B_RACE',
            model: 'gemini-vton',
            updatedAt: Date.now(),
          },
        ],
        { expectedOwnerId: '202' }
      );
      assert.equal(savedSliceB?.[0]?.ownerId, '202');
      assert.equal(
        (await readCachedAiVtonSlice(SAMPLE_SLICE_PARAMS))?.slice.imageUrl,
        'data:image/png;base64,FITTING_SLICE_B_RACE'
      );
    } finally {
      restoreGlobalProperty('indexedDB', prevMidTestIdb);
    }
  });
});
