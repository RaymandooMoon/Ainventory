/**
 * vton2d/sliceCache.ts — L1 memory + L2 IndexedDB slice cache, flat-lay visit tracking and outfit history.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { ensureTransparentCutout } from '../cutoutService.ts';
import {
  getCurrentDeviceMemberId,
  isOwnedByCurrentDeviceMember,
  matchesExpectedDeviceOwner,
  normalizeDeviceMemberId,
} from '../deviceOwner.ts';
import {
  CUTOUT_PIPELINE_VERSION,
  EFFECTIVE_WEATHER_MODES,
  type EffectiveWeatherMode,
  LEGACY_CUTOUT_PIPELINE_VERSIONS,
  resolveEffectiveWeatherFromRaw,
} from '../weatherPromptBuilder.ts';
import {
  DEFAULT_TURNAROUND_ANGLE,
  normalizeTurnaroundAngleDeg,
  TURNAROUND_ANGLES,
} from './turnaroundAngles.ts';
import type { AiVtonHistoryEntry, CachedAiVtonSlice, VtonStyleMode } from './types.ts';

const VTON_IDB_NAME = 'ainventory_gemini_vton_cache_v5';

const VTON_IDB_VERSION = 1;

const VTON_IDB_STORE = 'vton_slices';

const L1_MAX_ENTRIES = 36;

const L2_MAX_ENTRIES = 360;

const l1SliceCache = new Map<string, CachedAiVtonSlice>();

const seenFlatLayCombos = new Set<string>();

let vtonDbPromise: Promise<IDBDatabase | null> | null = null;
let vtonDbOwnerIndexedDb: IDBFactory | null = null;

/**
 * Resolves whether to show the "estimated" mark for a fitting picture.
 * Same figure hash follows the present profile; another figure keeps its stored flag.
 */
export function resolveFittingBodyEstimated(params: {
  pictureAvatarConfigHash?: string | null;
  presentAvatarConfigHash?: string | null;
  presentBodyEstimated: boolean;
  storedBodyEstimated?: boolean | null;
}): boolean {
  const pictureHash =
    typeof params.pictureAvatarConfigHash === 'string'
      ? params.pictureAvatarConfigHash.trim()
      : '';
  const presentHash =
    typeof params.presentAvatarConfigHash === 'string'
      ? params.presentAvatarConfigHash.trim()
      : '';
  if (pictureHash && presentHash && pictureHash === presentHash) {
    return Boolean(params.presentBodyEstimated);
  }
  return params.storedBodyEstimated === true;
}

/**
 * Deterministic IndexedDB cache key per 3-Layer Weather + RGBA Cutout specification:
 * `(CUTOUT_PIPELINE_VERSION + avatarConfigHash + outfitComboId + styleMode + effectiveWeather + angleDeg)`
 */
export function buildAiVtonCacheKey(params: {
  avatarConfigHash: string;
  outfitComboId: string;
  styleMode: VtonStyleMode;
  angleDeg: number;
  effectiveWeather?: EffectiveWeatherMode | null;
  weather?: unknown;
}): string {
  const ew: EffectiveWeatherMode =
    params.effectiveWeather ||
    (params.weather ? resolveEffectiveWeatherFromRaw(params.weather) : 'clear');
  const canonicalAngle = normalizeTurnaroundAngleDeg(params.angleDeg, DEFAULT_TURNAROUND_ANGLE);
  return `${CUTOUT_PIPELINE_VERSION}::${params.avatarConfigHash}::${params.outfitComboId}::${params.styleMode}::${ew}::${canonicalAngle}`;
}

export function trackFlatLayComboVisit(comboKey: string): boolean {
  if (!comboKey) return false;
  const wasSeen = seenFlatLayCombos.has(comboKey);
  seenFlatLayCombos.add(comboKey);
  return wasSeen;
}

const verifiedTransparentCacheKeys = new Set<string>();

export function markCacheKeyTransparentVerified(cacheKey: string): void {
  if (!cacheKey) return;
  if (verifiedTransparentCacheKeys.size >= 512) {
    const oldest = verifiedTransparentCacheKeys.values().next().value;
    if (oldest) verifiedTransparentCacheKeys.delete(oldest);
  }
  verifiedTransparentCacheKeys.add(cacheKey);
}

function setL1Slice(entry: CachedAiVtonSlice): void {
  if (l1SliceCache.has(entry.cacheKey)) {
    l1SliceCache.delete(entry.cacheKey);
  }
  while (l1SliceCache.size >= L1_MAX_ENTRIES) {
    const oldest = l1SliceCache.keys().next().value;
    if (!oldest) break;
    l1SliceCache.delete(oldest);
  }
  l1SliceCache.set(entry.cacheKey, entry);
}

export function peekMemoryAiVtonSlice(params: {
  avatarConfigHash: string;
  outfitComboId: string;
  styleMode: VtonStyleMode;
  angleDeg: number;
  effectiveWeather?: EffectiveWeatherMode | null;
  weather?: unknown;
}): CachedAiVtonSlice | null {
  const key = buildAiVtonCacheKey(params);
  const hit = l1SliceCache.get(key);
  if (!hit || !isOwnedByCurrentDeviceMember(hit.ownerId)) return null;
  l1SliceCache.delete(key);
  l1SliceCache.set(key, hit);
  return hit;
}

function openVtonIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined' || !indexedDB) return Promise.resolve(null);
  if (vtonDbPromise && vtonDbOwnerIndexedDb === indexedDB) return vtonDbPromise;

  const currentIdb = indexedDB;
  vtonDbOwnerIndexedDb = currentIdb;
  const resetIfCurrent = () => {
    if (vtonDbOwnerIndexedDb === currentIdb) {
      vtonDbPromise = null;
      vtonDbOwnerIndexedDb = null;
    }
  };

  vtonDbPromise = new Promise((resolve) => {
    try {
      const req = currentIdb.open(VTON_IDB_NAME, VTON_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(VTON_IDB_STORE)) {
          const store = db.createObjectStore(VTON_IDB_STORE, { keyPath: 'cacheKey' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        resetIfCurrent();
        resolve(null);
      };
      req.onblocked = () => {
        resetIfCurrent();
        resolve(null);
      };
    } catch {
      resetIfCurrent();
      resolve(null);
    }
  });
  return vtonDbPromise;
}

// 읽은 슬라이스의 IndexedDB updatedAt을 갱신해 가장 오래 쓰지 않은 항목이 먼저 지워지게 한다.
async function touchIndexedDbSliceUpdatedAt(
  db: IDBDatabase,
  cacheKey: string,
  expectedOwnerId: string
): Promise<CachedAiVtonSlice | null> {
  return new Promise<CachedAiVtonSlice | null>((resolve) => {
    try {
      if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(VTON_IDB_STORE, 'readwrite');
      const store = tx.objectStore(VTON_IDB_STORE);
      let touched: CachedAiVtonSlice | null = null;
      const getReq = store.get(cacheKey);
      getReq.onsuccess = () => {
        const existing = getReq.result as CachedAiVtonSlice | undefined;
        if (
          existing &&
          typeof existing.imageUrl === 'string' &&
          existing.imageUrl.startsWith('data:image/') &&
          isOwnedByCurrentDeviceMember(existing.ownerId, expectedOwnerId)
        ) {
          touched = { ...existing, updatedAt: Math.max(Date.now(), existing.updatedAt || 0) };
          store.put(touched);
        }
      };
      tx.oncomplete = () => resolve(touched);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedAiVtonSlice(params: {
  avatarConfigHash: string;
  outfitComboId: string;
  styleMode: VtonStyleMode;
  angleDeg: number;
  effectiveWeather?: EffectiveWeatherMode | null;
  weather?: unknown;
}): Promise<{ slice: CachedAiVtonSlice; layer: 'memory' | 'indexeddb' } | null> {
  const expectedOwnerId = getCurrentDeviceMemberId();
  const mem = peekMemoryAiVtonSlice(params);
  if (mem) {
    if (!verifiedTransparentCacheKeys.has(mem.cacheKey)) {
      const verifiedUrl = await ensureTransparentCutout(mem.imageUrl);
      if (!isOwnedByCurrentDeviceMember(mem.ownerId, expectedOwnerId)) {
        return null;
      }
      markCacheKeyTransparentVerified(mem.cacheKey);
      if (verifiedUrl && verifiedUrl !== mem.imageUrl) {
        const upgradedMem: CachedAiVtonSlice = {
          ...mem,
          imageUrl: verifiedUrl,
          updatedAt: Math.max(Date.now(), mem.updatedAt || 0),
        };
        const saved = await persistAiVtonSlices([upgradedMem], { expectedOwnerId });
        if (!saved) return null;
        return { slice: upgradedMem, layer: 'memory' };
      }
    }
    const touchedMem: CachedAiVtonSlice = {
      ...mem,
      updatedAt: Math.max(Date.now(), mem.updatedAt || 0),
    };
    const memDb = await openVtonIndexedDb();
    if (!isOwnedByCurrentDeviceMember(mem.ownerId, expectedOwnerId)) {
      return null;
    }
    const touchedFromDb = memDb
      ? await touchIndexedDbSliceUpdatedAt(memDb, mem.cacheKey, expectedOwnerId)
      : null;
    if (!isOwnedByCurrentDeviceMember(mem.ownerId, expectedOwnerId)) {
      return null;
    }
    const finalMem = touchedFromDb || touchedMem;
    setL1Slice(finalMem);
    return { slice: finalMem, layer: 'memory' };
  }

  const db = await openVtonIndexedDb();
  if (!db) return null;

  const cacheKey = buildAiVtonCacheKey(params);
  const rawRecord = await new Promise<CachedAiVtonSlice | null>((resolve) => {
    try {
      const tx = db.transaction(VTON_IDB_STORE, 'readonly');
      const req = tx.objectStore(VTON_IDB_STORE).get(cacheKey);
      req.onsuccess = () => {
        const rec = req.result as CachedAiVtonSlice | undefined;
        // 현재 탭 회원에게 속한 슬라이스만 반환한다.
        if (
          rec &&
          typeof rec.imageUrl === 'string' &&
          rec.imageUrl.startsWith('data:image/') &&
          isOwnedByCurrentDeviceMember(rec.ownerId, expectedOwnerId)
        ) {
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (!rawRecord) return null;

  // Enforce 4-corner + enclosed-hole alpha verification guard on ALL cached records
  const verifiedUrl = await ensureTransparentCutout(rawRecord.imageUrl);
  if (!isOwnedByCurrentDeviceMember(rawRecord.ownerId, expectedOwnerId)) {
    return null;
  }
  markCacheKeyTransparentVerified(rawRecord.cacheKey);
  if (verifiedUrl && verifiedUrl !== rawRecord.imageUrl) {
    const upgradedRec: CachedAiVtonSlice = {
      ...rawRecord,
      imageUrl: verifiedUrl,
      updatedAt: Math.max(Date.now(), rawRecord.updatedAt || 0),
    };
    const saved = await persistAiVtonSlices([upgradedRec], { expectedOwnerId });
    if (!saved) return null;
    return { slice: upgradedRec, layer: 'indexeddb' };
  }

  const touchedRecord =
    (await touchIndexedDbSliceUpdatedAt(db, rawRecord.cacheKey, expectedOwnerId)) || {
      ...rawRecord,
      updatedAt: Math.max(Date.now(), rawRecord.updatedAt || 0),
    };
  if (!isOwnedByCurrentDeviceMember(touchedRecord.ownerId, expectedOwnerId)) {
    return null;
  }
  setL1Slice(touchedRecord);
  return { slice: touchedRecord, layer: 'indexeddb' };
}

export interface PersistAiVtonSlicesOptions {
  expectedOwnerId?: string;
}

export async function persistAiVtonSlices(
  entries: CachedAiVtonSlice[],
  options?: PersistAiVtonSlicesOptions
): Promise<CachedAiVtonSlice[] | null> {
  if (entries.length === 0) return null;

  const expectedOwnerId = options?.expectedOwnerId;
  // 작업 시작 시점의 회원과 다르면 DB를 열기 전에 저장을 중단한다.
  if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
    return null;
  }

  // 저장을 시작한 시점의 현재 탭 회원 ID를 슬라이스에 고정한다.
  const ownerId =
    expectedOwnerId !== undefined
      ? normalizeDeviceMemberId(expectedOwnerId)
      : getCurrentDeviceMemberId();
  const stampedEntries: CachedAiVtonSlice[] = entries.map((entry) => ({
    ...entry,
    ownerId,
  }));

  const db = await openVtonIndexedDb();
  // DB가 열린 뒤에도 현재 탭 회원이 그대로인지 다시 확인한다.
  if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
    return null;
  }
  if (!db) {
    for (const entry of stampedEntries) {
      setL1Slice(entry);
    }
    return stampedEntries;
  }

  const wrote = await new Promise<boolean>((resolve) => {
    try {
      // 실제 put 직전에 현재 탭 회원이 바뀌지 않았는지 다시 확인한다.
      if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
        resolve(false);
        return;
      }
      const tx = db.transaction(VTON_IDB_STORE, 'readwrite');
      const store = tx.objectStore(VTON_IDB_STORE);
      for (const entry of stampedEntries) {
        store.put(entry);
      }

      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - L2_MAX_ENTRIES;
        if (excess > 0) {
          const idx = store.index('updatedAt');
          let deleted = 0;
          const cursorReq = idx.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor && deleted < excess) {
              cursor.delete();
              deleted += 1;
              cursor.continue();
            }
          };
        }
      };

      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });

  if (!wrote || !matchesExpectedDeviceOwner(expectedOwnerId)) {
    return null;
  }

  for (const entry of stampedEntries) {
    setL1Slice(entry);
  }
  return stampedEntries;
}

function isSupportedHistoryCacheKey(cacheKey?: string | null): boolean {
  if (!cacheKey || typeof cacheKey !== 'string') return false;
  if (cacheKey.startsWith(`${CUTOUT_PIPELINE_VERSION}::`)) return true;
  return LEGACY_CUTOUT_PIPELINE_VERSIONS.some((legacyVer) =>
    cacheKey.startsWith(`${legacyVer}::`)
  );
}

export async function listCachedAiVtonOutfits(limit = 120): Promise<AiVtonHistoryEntry[]> {
  const expectedOwnerId = getCurrentDeviceMemberId();
  const allRecords: CachedAiVtonSlice[] = [];
  const seenKeys = new Set<string>();

  for (const memSlice of l1SliceCache.values()) {
    if (
      isSupportedHistoryCacheKey(memSlice?.cacheKey) &&
      memSlice.imageUrl?.startsWith('data:image/') &&
      isOwnedByCurrentDeviceMember(memSlice.ownerId, expectedOwnerId)
    ) {
      seenKeys.add(memSlice.cacheKey);
      allRecords.push(memSlice);
    }
  }

  const db = await openVtonIndexedDb();
  if (db) {
    const dbRecords = await new Promise<CachedAiVtonSlice[]>((resolve) => {
      try {
        const tx = db.transaction(VTON_IDB_STORE, 'readonly');
        const req = tx.objectStore(VTON_IDB_STORE).getAll();
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as CachedAiVtonSlice[]) : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    if (getCurrentDeviceMemberId() !== expectedOwnerId) {
      return [];
    }

    for (const rec of dbRecords) {
      if (
        isSupportedHistoryCacheKey(rec?.cacheKey) &&
        !seenKeys.has(rec.cacheKey) &&
        rec.imageUrl?.startsWith('data:image/') &&
        isOwnedByCurrentDeviceMember(rec.ownerId, expectedOwnerId)
      ) {
        seenKeys.add(rec.cacheKey);
        allRecords.push(rec);
        setL1Slice(rec);
      }
    }
  }

  // Sort oldest-to-newest before grouping so newer V4 slices always win over older V3 slices
  allRecords.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));

  const grouped = new Map<string, AiVtonHistoryEntry>();
  const groupFrontMeta = new Map<string, { hasFront: boolean }>();
  for (const rec of allRecords) {
    const ew: EffectiveWeatherMode = rec.effectiveWeather || 'clear';
    const groupKey = `${rec.avatarConfigHash}::${rec.outfitComboId}::${rec.styleMode}::${ew}`;
    let group = grouped.get(groupKey);
    let frontMeta = groupFrontMeta.get(groupKey);
    if (!group || !frontMeta) {
      const labels = Array.isArray(rec.garmentLabels) ? rec.garmentLabels.filter(Boolean) : [];
      group = {
        groupKey,
        avatarConfigHash: rec.avatarConfigHash,
        outfitComboId: rec.outfitComboId,
        styleMode: rec.styleMode,
        effectiveWeather: ew,
        outfitLabel:
          rec.outfitLabel ||
          (labels.length > 0 ? labels.slice(0, 2).join(' · ') : '저장된 AI 피팅'),
        garmentLabels: labels,
        ...(rec.slotGarmentIds ? { slotGarmentIds: { ...rec.slotGarmentIds } } : {}),
        equippedCount: rec.equippedCount || labels.length || 1,
        ...(typeof rec.bodyEstimated === 'boolean' ? { bodyEstimated: rec.bodyEstimated } : {}),
        thumbnailUrl: rec.imageUrl,
        sheetImageUrl: rec.sheetImageUrl || null,
        angleSlices: {},
        availableAngles: [],
        updatedAt: rec.updatedAt || 0,
      };
      frontMeta = { hasFront: false };
      grouped.set(groupKey, group);
      groupFrontMeta.set(groupKey, frontMeta);
    }

    if (rec.angleDeg === 0) {
      frontMeta.hasFront = true;
      if (typeof rec.bodyEstimated === 'boolean') {
        group.bodyEstimated = rec.bodyEstimated;
      } else {
        delete group.bodyEstimated;
      }
    }

    group.angleSlices[rec.angleDeg] = rec.imageUrl;
    if (
      rec.sheetImageUrl &&
      (rec.angleDeg === 0 || !group.sheetImageUrl || (rec.updatedAt || 0) >= group.updatedAt)
    ) {
      group.sheetImageUrl = rec.sheetImageUrl;
    }
    if (!group.availableAngles.includes(rec.angleDeg)) {
      group.availableAngles.push(rec.angleDeg);
      group.availableAngles.sort((a, b) => a - b);
    }
    if ((rec.updatedAt || 0) >= group.updatedAt) {
      group.updatedAt = rec.updatedAt || group.updatedAt;
      if (rec.outfitLabel) group.outfitLabel = rec.outfitLabel;
      if (Array.isArray(rec.garmentLabels) && rec.garmentLabels.length > 0) {
        group.garmentLabels = rec.garmentLabels;
      }
      if (rec.slotGarmentIds && Object.keys(rec.slotGarmentIds).length > 0) {
        group.slotGarmentIds = { ...rec.slotGarmentIds };
      }
      if (!frontMeta.hasFront && typeof rec.bodyEstimated === 'boolean') {
        group.bodyEstimated = rec.bodyEstimated;
      }
    }
    group.thumbnailUrl =
      group.angleSlices[0] || group.angleSlices[45] || group.thumbnailUrl || rec.imageUrl;
  }

  return [...grouped.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(1, limit));
}

export async function deleteCachedAiVtonOutfit(params: {
  avatarConfigHash: string;
  outfitComboId: string;
  styleMode: VtonStyleMode;
  effectiveWeather?: EffectiveWeatherMode | null;
}): Promise<void> {
  const weatherModesToClear: readonly EffectiveWeatherMode[] = params.effectiveWeather
    ? [params.effectiveWeather]
    : EFFECTIVE_WEATHER_MODES;
  const allVersions = [CUTOUT_PIPELINE_VERSION, ...LEGACY_CUTOUT_PIPELINE_VERSIONS];

  const keysToDelete: string[] = [];
  for (const ver of allVersions) {
    for (const ew of weatherModesToClear) {
      for (const angleDeg of TURNAROUND_ANGLES) {
        keysToDelete.push(
          `${ver}::${params.avatarConfigHash}::${params.outfitComboId}::${params.styleMode}::${ew}::${angleDeg}`
        );
      }
    }
  }

  const expectedOwnerId = getCurrentDeviceMemberId();
  for (const key of keysToDelete) {
    const existing = l1SliceCache.get(key);
    if (existing && isOwnedByCurrentDeviceMember(existing.ownerId, expectedOwnerId)) {
      l1SliceCache.delete(key);
    }
  }

  const db = await openVtonIndexedDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(VTON_IDB_STORE, 'readwrite');
      const store = tx.objectStore(VTON_IDB_STORE);
      for (const key of keysToDelete) {
        const getReq = store.get(key);
        getReq.onsuccess = () => {
          const existing = getReq.result as CachedAiVtonSlice | undefined;
          // 현재 회원의 피팅 기록만 단건 삭제한다.
          if (existing && isOwnedByCurrentDeviceMember(existing.ownerId, expectedOwnerId)) {
            store.delete(key);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * 메모리 피팅 캐시와 IndexedDB 저장소의 모든 AI 피팅 슬라이스를 비운다.
 */
export async function clearAllCachedAiVtonSlices(): Promise<void> {
  l1SliceCache.clear();
  seenFlatLayCombos.clear();
  verifiedTransparentCacheKeys.clear();

  const db = await openVtonIndexedDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      if (db.objectStoreNames && !db.objectStoreNames.contains(VTON_IDB_STORE)) {
        finish();
        return;
      }
      const tx = db.transaction(VTON_IDB_STORE, 'readwrite');
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
      const req = tx.objectStore(VTON_IDB_STORE).clear();
      if (req && typeof req === 'object') {
        req.onerror = finish;
      }
    } catch {
      vtonDbPromise = null;
      vtonDbOwnerIndexedDb = null;
      finish();
    }
  });
}
