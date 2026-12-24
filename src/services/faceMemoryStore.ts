import type {
  LightingCalibrationKey,
  SkinToneAnalysisResult,
} from './skinToneAnalyzer.ts';
import type { NormalizedFaceBox } from '../utils/faceAnalysisDiagnostics.ts';
import {
  GUEST_DEVICE_OWNER_ID,
  getCurrentDeviceMemberId,
  isOwnedByCurrentDeviceMember,
  matchesExpectedDeviceOwner,
  normalizeDeviceMemberId,
  readStoredDeviceOwnerId,
} from './deviceOwner.ts';

const FACE_MEMORY_DB_NAME = 'ainventory_face_memory_db';
const FACE_MEMORY_DB_VERSION = 1;
const FACE_MEMORY_STORE_NAME = 'memories';
const FACE_MEMORY_ACTIVE_KEY = 'active_user_face_v1';
const FACE_MEMORY_META_KEY = 'ainventory_face_memory_meta_v1';

export interface MemorizedFaceIdentity {
  version: 1;
  ownerId: string;
  memorizedAt: number;
  /** Compact original full photo (<=720px) so the user can re-open face correction even after page refresh */
  sourceImageDataUrl: string;
  /** Isolated single-face square portrait (512px) fed to AI VTON and profile avatar */
  singleFacePortraitDataUrl: string;
  lightingMode: LightingCalibrationKey;
  manualFaceBox: NormalizedFaceBox | null;
  selectedFaceIndex: number | null;
  analysisSnapshot: SkinToneAnalysisResult | null;
}

/** 저장을 시도한 결과. persisted 가 false 면 화면에서는 쓸 수 있지만 새로 고치면 사라진다. */
export interface SavedFaceIdentity extends MemorizedFaceIdentity {
  persisted: boolean;
}

export interface MemorizedFaceMeta {
  ownerId: string;
  memorizedAt: number;
  hasManualSelection: boolean;
  detectedFaceCount: number;
  skinToneHex?: string;
}

export const FACE_MEMORY_EVENT = 'ainventory:face-memory-changed';

function dispatchFaceMemoryEvent(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(FACE_MEMORY_EVENT));
  } catch {
    // Ignore event errors in restricted environments
  }
}

function readFaceMemoryMetaSync(): MemorizedFaceMeta | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FACE_MEMORY_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MemorizedFaceMeta>;
    // 소유자 표식이 현재 탭 회원 규칙과 맞지 않으면 메타를 반환하지 않는다.
    if (!isOwnedByCurrentDeviceMember(parsed.ownerId)) {
      return null;
    }
    const ownerId = readStoredDeviceOwnerId(parsed.ownerId) || getCurrentDeviceMemberId();
    if (typeof parsed.memorizedAt !== 'number' || !Number.isFinite(parsed.memorizedAt)) {
      return null;
    }
    return {
      ownerId,
      memorizedAt: parsed.memorizedAt,
      hasManualSelection: Boolean(parsed.hasManualSelection),
      detectedFaceCount: Number(parsed.detectedFaceCount) || 1,
      skinToneHex: typeof parsed.skinToneHex === 'string' ? parsed.skinToneHex : undefined,
    };
  } catch {
    return null;
  }
}

export function getMemorizedFaceMetaSync(): MemorizedFaceMeta | null {
  return readFaceMemoryMetaSync();
}

export function hasMemorizedFaceMetaSync(): boolean {
  return readFaceMemoryMetaSync() !== null;
}

function writeFaceMemoryMetaSync(meta: MemorizedFaceMeta | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!meta) {
      localStorage.removeItem(FACE_MEMORY_META_KEY);
    } else {
      localStorage.setItem(FACE_MEMORY_META_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignore localStorage quota errors
  }
}

function openFaceMemoryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timerId);
      resolve(db);
    };
    const timerId = setTimeout(() => finish(null), 1200);
    try {
      const req = indexedDB.open(FACE_MEMORY_DB_NAME, FACE_MEMORY_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FACE_MEMORY_STORE_NAME)) {
          db.createObjectStore(FACE_MEMORY_STORE_NAME);
        }
      };
      req.onsuccess = () => {
        if (settled) {
          try {
            req.result.close();
          } catch {
            // ignore close error
          }
          return;
        }
        finish(req.result);
      };
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

export interface SaveMemorizedFaceOptions {
  expectedOwnerId?: string;
}

export async function saveMemorizedFaceIdentity(
  record: Omit<MemorizedFaceIdentity, 'version' | 'ownerId' | 'memorizedAt'> & {
    memorizedAt?: number;
    expectedOwnerId?: string;
  },
  options?: SaveMemorizedFaceOptions
): Promise<SavedFaceIdentity | null> {
  if (!record.singleFacePortraitDataUrl && !record.sourceImageDataUrl) {
    return null;
  }

  const expectedOwnerId = options?.expectedOwnerId ?? record.expectedOwnerId;
  // 작업 시작 시점의 회원과 다르면 DB를 열기 전에 저장을 중단한다.
  if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
    return null;
  }

  // 저장을 시작한 시점의 현재 탭 회원 ID를 기록에 고정한다.
  const ownerId =
    expectedOwnerId !== undefined
      ? normalizeDeviceMemberId(expectedOwnerId)
      : getCurrentDeviceMemberId();

  const normalized: MemorizedFaceIdentity = {
    version: 1,
    ownerId,
    memorizedAt: record.memorizedAt ?? Date.now(),
    sourceImageDataUrl: record.sourceImageDataUrl || record.singleFacePortraitDataUrl,
    singleFacePortraitDataUrl: record.singleFacePortraitDataUrl || record.sourceImageDataUrl,
    lightingMode: record.lightingMode || 'auto_d65',
    manualFaceBox: record.manualFaceBox ?? null,
    selectedFaceIndex:
      typeof record.selectedFaceIndex === 'number' ? record.selectedFaceIndex : null,
    analysisSnapshot: record.analysisSnapshot ?? null,
  };

  const meta: MemorizedFaceMeta = {
    ownerId,
    memorizedAt: normalized.memorizedAt,
    hasManualSelection: Boolean(normalized.manualFaceBox || normalized.selectedFaceIndex !== null),
    detectedFaceCount: normalized.analysisSnapshot?.detectedFaceCount ?? 1,
    skinToneHex: normalized.analysisSnapshot?.skinToneHex,
  };
  const db = await openFaceMemoryDb();
  // DB가 열린 뒤에도 현재 탭 회원이 그대로인지 다시 확인한다.
  if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
    if (db) {
      try {
        db.close();
      } catch {
        // 닫기 오류는 무시한다.
      }
    }
    return null;
  }

  // 회원이 바뀌면 중단하고, 저장소 오류면 화면에서만 쓰도록 구분한다.
  let ownerChanged = false;
  let persisted = false;
  if (db) {
    persisted = await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (didWrite: boolean) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {
          // 닫기 오류는 무시한다.
        }
        resolve(didWrite);
      };
      try {
        // 실제 put 직전에 현재 탭 회원이 바뀌지 않았는지 다시 확인한다.
        if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
          ownerChanged = true;
          finish(false);
          return;
        }
        const tx = db.transaction(FACE_MEMORY_STORE_NAME, 'readwrite');
        tx.objectStore(FACE_MEMORY_STORE_NAME).put(normalized, FACE_MEMORY_ACTIVE_KEY);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  }

  if (ownerChanged || !matchesExpectedDeviceOwner(expectedOwnerId)) {
    return null;
  }

  if (persisted) {
    writeFaceMemoryMetaSync(meta);
    dispatchFaceMemoryEvent();
  }
  return { ...normalized, persisted };
}

export async function loadMemorizedFaceIdentity(): Promise<MemorizedFaceIdentity | null> {
  const expectedOwnerId = getCurrentDeviceMemberId();
  const db = await openFaceMemoryDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(FACE_MEMORY_STORE_NAME, 'readonly');
      const req = tx.objectStore(FACE_MEMORY_STORE_NAME).get(FACE_MEMORY_ACTIVE_KEY);
      req.onsuccess = () => {
        const result = req.result as Partial<MemorizedFaceIdentity> | undefined;
        db.close();
        if (
          !result ||
          typeof result.singleFacePortraitDataUrl !== 'string' ||
          !result.singleFacePortraitDataUrl.trim()
        ) {
          resolve(null);
          return;
        }
        // 소유자 표식이 현재 탭 회원 규칙과 맞지 않으면 얼굴 기록을 반환하지 않는다.
        if (!isOwnedByCurrentDeviceMember(result.ownerId, expectedOwnerId)) {
          resolve(null);
          return;
        }
        const storedOwnerId = readStoredDeviceOwnerId(result.ownerId) || expectedOwnerId;
        resolve({
          version: 1,
          ownerId: storedOwnerId,
          memorizedAt:
            typeof result.memorizedAt === 'number' ? result.memorizedAt : Date.now(),
          sourceImageDataUrl:
            typeof result.sourceImageDataUrl === 'string' && result.sourceImageDataUrl.trim()
              ? result.sourceImageDataUrl
              : result.singleFacePortraitDataUrl,
          singleFacePortraitDataUrl: result.singleFacePortraitDataUrl,
          lightingMode: result.lightingMode || 'auto_d65',
          manualFaceBox: result.manualFaceBox ?? null,
          selectedFaceIndex:
            typeof result.selectedFaceIndex === 'number' ? result.selectedFaceIndex : null,
          analysisSnapshot: result.analysisSnapshot ?? null,
        });
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * 소유자 표식이 없는 기존 얼굴 기록을 지정한 회원 ID로 다시 저장해 귀속한다.
 */
export async function adoptUnownedMemorizedFaceIdentity(
  memberId?: string | number | null
): Promise<MemorizedFaceIdentity | null> {
  const targetOwnerId =
    memberId !== undefined
      ? normalizeDeviceMemberId(memberId)
      : getCurrentDeviceMemberId();
  if (!targetOwnerId || targetOwnerId === GUEST_DEVICE_OWNER_ID) {
    return null;
  }

  const db = await openFaceMemoryDb();
  if (!db) return null;

  const adopted = await new Promise<MemorizedFaceIdentity | null>((resolve) => {
    let settled = false;
    const finish = (value: MemorizedFaceIdentity | null) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // 닫기 오류는 무시한다.
      }
      resolve(value);
    };

    try {
      const tx = db.transaction(FACE_MEMORY_STORE_NAME, 'readwrite');
      const store = tx.objectStore(FACE_MEMORY_STORE_NAME);
      const getReq = store.get(FACE_MEMORY_ACTIVE_KEY);
      let nextRecord: MemorizedFaceIdentity | null = null;

      getReq.onsuccess = () => {
        const result = getReq.result as Partial<MemorizedFaceIdentity> | undefined;
        if (
          !result ||
          typeof result.singleFacePortraitDataUrl !== 'string' ||
          !result.singleFacePortraitDataUrl.trim()
        ) {
          return;
        }
        // 이미 소유자가 있는 기록은 덮어쓰지 않는다.
        if (readStoredDeviceOwnerId(result.ownerId)) {
          return;
        }
        nextRecord = {
          version: 1,
          ownerId: targetOwnerId,
          memorizedAt:
            typeof result.memorizedAt === 'number' && Number.isFinite(result.memorizedAt)
              ? result.memorizedAt
              : Date.now(),
          sourceImageDataUrl:
            typeof result.sourceImageDataUrl === 'string' && result.sourceImageDataUrl.trim()
              ? result.sourceImageDataUrl
              : result.singleFacePortraitDataUrl,
          singleFacePortraitDataUrl: result.singleFacePortraitDataUrl,
          lightingMode: result.lightingMode || 'auto_d65',
          manualFaceBox: result.manualFaceBox ?? null,
          selectedFaceIndex:
            typeof result.selectedFaceIndex === 'number' ? result.selectedFaceIndex : null,
          analysisSnapshot: result.analysisSnapshot ?? null,
        };
        store.put(nextRecord, FACE_MEMORY_ACTIVE_KEY);
      };

      getReq.onerror = () => finish(null);
      tx.oncomplete = () => finish(nextRecord);
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });

  if (!adopted) {
    return null;
  }

  const meta: MemorizedFaceMeta = {
    ownerId: adopted.ownerId,
    memorizedAt: adopted.memorizedAt,
    hasManualSelection: Boolean(
      adopted.manualFaceBox || adopted.selectedFaceIndex !== null
    ),
    detectedFaceCount: adopted.analysisSnapshot?.detectedFaceCount ?? 1,
    skinToneHex: adopted.analysisSnapshot?.skinToneHex,
  };
  writeFaceMemoryMetaSync(meta);
  dispatchFaceMemoryEvent();
  return adopted;
}

export async function clearMemorizedFaceIdentity(): Promise<void> {
  writeFaceMemoryMetaSync(null);
  const db = await openFaceMemoryDb();
  if (db) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {
          // 닫기 오류는 무시한다.
        }
        resolve();
      };
      try {
        const tx = db.transaction(FACE_MEMORY_STORE_NAME, 'readwrite');
        tx.objectStore(FACE_MEMORY_STORE_NAME).delete(FACE_MEMORY_ACTIVE_KEY);
        tx.oncomplete = finish;
        tx.onerror = finish;
        tx.onabort = finish;
      } catch {
        finish();
      }
    });
  }
  dispatchFaceMemoryEvent();
}
