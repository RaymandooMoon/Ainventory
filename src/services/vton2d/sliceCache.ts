/**
 * vton2d/sliceCache.ts — L1 memory + L2 IndexedDB slice cache, flat-lay visit tracking and outfit history.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { ensureTransparentCutout } from '../cutoutService.ts';
import {
  CUTOUT_PIPELINE_VERSION,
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
  if (!hit) return null;
  l1SliceCache.delete(key);
  l1SliceCache.set(key, hit);
  return hit;
}

function openVtonIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (vtonDbPromise) return vtonDbPromise;

  vtonDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(VTON_IDB_NAME, VTON_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(VTON_IDB_STORE)) {
          const store = db.createObjectStore(VTON_IDB_STORE, { keyPath: 'cacheKey' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return vtonDbPromise;
}

export async function readCachedAiVtonSlice(params: {
  avatarConfigHash: string;
  outfitComboId: string;
  styleMode: VtonStyleMode;
  angleDeg: number;
  effectiveWeather?: EffectiveWeatherMode | null;
  weather?: unknown;
}): Promise<{ slice: CachedAiVtonSlice; layer: 'memory' | 'indexeddb' } | null> {
  const mem = peekMemoryAiVtonSlice(params);
  if (mem) {
    if (!verifiedTransparentCacheKeys.has(mem.cacheKey)) {
      const verifiedUrl = await ensureTransparentCutout(mem.imageUrl);
      markCacheKeyTransparentVerified(mem.cacheKey);
      if (verifiedUrl && verifiedUrl !== mem.imageUrl) {
        const upgradedMem: CachedAiVtonSlice = { ...mem, imageUrl: verifiedUrl };
        await persistAiVtonSlices([upgradedMem]);
        return { slice: upgradedMem, layer: 'memory' };
      }
    }
    return { slice: mem, layer: 'memory' };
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
        if (rec && typeof rec.imageUrl === 'string' && rec.imageUrl.startsWith('data:image/')) {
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
  markCacheKeyTransparentVerified(rawRecord.cacheKey);
  if (verifiedUrl && verifiedUrl !== rawRecord.imageUrl) {
    const upgradedRec: CachedAiVtonSlice = {
      ...rawRecord,
      imageUrl: verifiedUrl,
    };
    await persistAiVtonSlices([upgradedRec]);
    return { slice: upgradedRec, layer: 'indexeddb' };
  }

  setL1Slice(rawRecord);
  return { slice: rawRecord, layer: 'indexeddb' };
}

export async function persistAiVtonSlices(entries: CachedAiVtonSlice[]): Promise<void> {
  for (const entry of entries) {
    setL1Slice(entry);
  }
  const db = await openVtonIndexedDb();
  if (!db || entries.length === 0) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(VTON_IDB_STORE, 'readwrite');
      const store = tx.objectStore(VTON_IDB_STORE);
      for (const entry of entries) {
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

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function isSupportedHistoryCacheKey(cacheKey?: string | null): boolean {
  if (!cacheKey || typeof cacheKey !== 'string') return false;
  if (cacheKey.startsWith(`${CUTOUT_PIPELINE_VERSION}::`)) return true;
  return LEGACY_CUTOUT_PIPELINE_VERSIONS.some((legacyVer) =>
    cacheKey.startsWith(`${legacyVer}::`)
  );
}

export async function listCachedAiVtonOutfits(limit = 120): Promise<AiVtonHistoryEntry[]> {
  const allRecords: CachedAiVtonSlice[] = [];
  const seenKeys = new Set<string>();

  for (const memSlice of l1SliceCache.values()) {
    if (
      isSupportedHistoryCacheKey(memSlice?.cacheKey) &&
      memSlice.imageUrl?.startsWith('data:image/')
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

    for (const rec of dbRecords) {
      if (
        isSupportedHistoryCacheKey(rec?.cacheKey) &&
        !seenKeys.has(rec.cacheKey) &&
        rec.imageUrl?.startsWith('data:image/')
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
  for (const rec of allRecords) {
    const ew: EffectiveWeatherMode = rec.effectiveWeather || 'clear';
    const groupKey = `${rec.avatarConfigHash}::${rec.outfitComboId}::${rec.styleMode}::${ew}`;
    let group = grouped.get(groupKey);
    if (!group) {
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
        thumbnailUrl: rec.imageUrl,
        sheetImageUrl: rec.sheetImageUrl || null,
        angleSlices: {},
        availableAngles: [],
        updatedAt: rec.updatedAt || 0,
      };
      grouped.set(groupKey, group);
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
  const weatherModesToClear: EffectiveWeatherMode[] = params.effectiveWeather
    ? [params.effectiveWeather]
    : ['clear', 'cloudy', 'rain', 'snow', 'wind', 'heatwave', 'coldwave'];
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

  for (const key of keysToDelete) {
    l1SliceCache.delete(key);
  }

  const db = await openVtonIndexedDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(VTON_IDB_STORE, 'readwrite');
      const store = tx.objectStore(VTON_IDB_STORE);
      for (const key of keysToDelete) {
        store.delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
