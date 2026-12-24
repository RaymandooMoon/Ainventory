/**
 * vton2d/characterAnchor.ts — Character identity anchor key, storage and zero-slice anchor capture.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import {
  getCurrentDeviceMemberId,
  isOwnedByCurrentDeviceMember,
  matchesExpectedDeviceOwner,
  normalizeDeviceMemberId,
  readStoredDeviceOwnerId,
} from '../deviceOwner.ts';
import {
  CUTOUT_STAGE_BACKDROP_HEX,
  normalizeCanonicalAvatarGender,
} from '../weatherPromptBuilder.ts';
import { parseHexToRgbTriplet } from './primitives.ts';
import type { NormalizedVtonProfile } from './types.ts';

export const CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY = 'ainventory_char_identity_anchor_v9';

const CHARACTER_ANCHOR_MAX_BYTES = 180 * 1024;

interface StoredCharacterAnchorEntry {
  dataUrl: string;
  ownerId?: string;
}

const characterIdentityAnchorMemory = new Map<string, StoredCharacterAnchorEntry>();

function getAnchorStorage(): Storage | null {
  try {
    const storage =
      (typeof window !== 'undefined' ? window.localStorage : undefined) ??
      (typeof localStorage !== 'undefined' ? localStorage : undefined);
    return storage ?? null;
  } catch {
    return null;
  }
}

function parseStoredAnchorEntry(rawValue: unknown): StoredCharacterAnchorEntry | null {
  if (typeof rawValue === 'string' && rawValue.startsWith('data:image/')) {
    // 배포 전 문자열로만 저장된 기존 앵커는 소유자 표식이 없는 상태로 읽는다.
    return { dataUrl: rawValue };
  }
  if (rawValue && typeof rawValue === 'object') {
    const record = rawValue as { dataUrl?: unknown; ownerId?: unknown };
    if (typeof record.dataUrl === 'string' && record.dataUrl.startsWith('data:image/')) {
      const ownerId = readStoredDeviceOwnerId(record.ownerId);
      return ownerId ? { dataUrl: record.dataUrl, ownerId } : { dataUrl: record.dataUrl };
    }
  }
  return null;
}

function estimateDataUrlByteLength(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64Len = dataUrl.length - commaIdx - 1;
  return Math.ceil((b64Len * 3) / 4);
}

export function computeCharacterIdentityAnchorKey(
  profile: Pick<
    NormalizedVtonProfile,
    'gender' | 'heightCm' | 'weightKg' | 'bodyShape' | 'skinToneHex' | 'avatarSpec'
  >
): string {
  const app = profile.avatarSpec.appearance;
  const gender = normalizeCanonicalAvatarGender(profile.gender, profile.avatarSpec.framePreset);
  const skinHex = String(profile.skinToneHex || '#DFBA9B')
    .trim()
    .toUpperCase();
  const hairStyle = String(app.hairStyle || 'soft_wavy')
    .trim()
    .toLowerCase();
  const hairHex = String(app.hairColorHex || '#2B211B')
    .trim()
    .toUpperCase();
  return `v9:${gender}:${profile.heightCm}:${profile.weightKg}:${profile.bodyShape}:${skinHex}:${hairStyle}:${hairHex}`;
}

export function getStoredCharacterIdentityAnchor(anchorKey: string): string | null {
  if (!anchorKey) return null;
  const memHit = characterIdentityAnchorMemory.get(anchorKey);
  if (
    memHit &&
    isOwnedByCurrentDeviceMember(memHit.ownerId) &&
    memHit.dataUrl.startsWith('data:image/') &&
    estimateDataUrlByteLength(memHit.dataUrl) <= CHARACTER_ANCHOR_MAX_BYTES
  ) {
    return memHit.dataUrl;
  }
  const storage = getAnchorStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const entry = parseStoredAnchorEntry(parsed[anchorKey]);
    // 현재 탭 회원에게 속한 앵커만 반환한다.
    if (
      entry &&
      isOwnedByCurrentDeviceMember(entry.ownerId) &&
      estimateDataUrlByteLength(entry.dataUrl) <= CHARACTER_ANCHOR_MAX_BYTES
    ) {
      characterIdentityAnchorMemory.set(anchorKey, entry);
      return entry.dataUrl;
    }
  } catch {
    // Ignore storage read/JSON errors
  }
  return null;
}

function persistCharacterIdentityAnchorEntry(
  anchorKey: string,
  dataUrl: string,
  ownerId: string = getCurrentDeviceMemberId(),
  expectedOwnerId?: string
): boolean {
  if (!anchorKey || !dataUrl.startsWith('data:image/')) return false;
  if (estimateDataUrlByteLength(dataUrl) > CHARACTER_ANCHOR_MAX_BYTES) return false;
  // 실제 저장 직전에 현재 탭 회원이 바뀌지 않았는지 확인한다.
  if (!matchesExpectedDeviceOwner(expectedOwnerId)) return false;

  const entry: StoredCharacterAnchorEntry = { dataUrl, ownerId };

  if (characterIdentityAnchorMemory.size >= 6 && !characterIdentityAnchorMemory.has(anchorKey)) {
    const oldest = characterIdentityAnchorMemory.keys().next().value;
    if (oldest) characterIdentityAnchorMemory.delete(oldest);
  }
  characterIdentityAnchorMemory.set(anchorKey, entry);

  const storage = getAnchorStorage();
  if (!storage) return true;
  try {
    const bag: Record<string, StoredCharacterAnchorEntry | string> = {};
    const existingRaw = storage.getItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY);
    if (existingRaw) {
      const parsed = JSON.parse(existingRaw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          const parsedEntry = parseStoredAnchorEntry(v);
          if (parsedEntry) {
            bag[k] = parsedEntry.ownerId ? parsedEntry : parsedEntry.dataUrl;
          }
        }
      }
    }
    delete bag[anchorKey];
    const entries = Object.entries(bag).slice(-3);
    const nextBag: Record<string, StoredCharacterAnchorEntry | string> =
      Object.fromEntries(entries);
    nextBag[anchorKey] = entry;
    storage.setItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY, JSON.stringify(nextBag));
  } catch {
    // Ignore storage quota errors; memory map still retains anchor for session
  }
  return true;
}

export async function saveCharacterIdentityAnchorFromZeroSlice(params: {
  anchorKey: string;
  zeroSliceDataUrl: string;
  backdropHex?: string | null;
  expectedOwnerId?: string;
}): Promise<string | null> {
  const { anchorKey, zeroSliceDataUrl, backdropHex, expectedOwnerId } = params;
  if (!anchorKey || !zeroSliceDataUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  // 비동기 이미지 변환을 시작하기 전에 현재 탭 회원이 맞는지 확인한다.
  if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
    return null;
  }

  // 비동기 이미지 변환이 끝나기 전의 현재 탭 회원 ID를 고정한다.
  const ownerId =
    expectedOwnerId !== undefined
      ? normalizeDeviceMemberId(expectedOwnerId)
      : getCurrentDeviceMemberId();

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    if (!zeroSliceDataUrl.startsWith('data:') && !zeroSliceDataUrl.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      // 이미지 로드가 끝난 시점에 회원이 바뀌었으면 저장하지 않는다.
      if (!matchesExpectedDeviceOwner(expectedOwnerId)) {
        resolve(null);
        return;
      }
      let canvas: HTMLCanvasElement | null = null;
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (srcW < 160 || srcH < 200) {
          resolve(null);
          return;
        }

        const [bgR, bgG, bgB] = parseHexToRgbTriplet(backdropHex || CUTOUT_STAGE_BACKDROP_HEX);
        const backdropCss = `rgb(${bgR}, ${bgG}, ${bgB})`;
        const maxHeights = [540, 440, 360];
        const qualities = [0.84, 0.72, 0.6];

        for (const maxH of maxHeights) {
          const scale = Math.min(1, maxH / srcH);
          const cw = Math.max(160, Math.round(srcW * scale));
          const ch = Math.max(200, Math.round(srcH * scale));
          canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = backdropCss;
          ctx.fillRect(0, 0, cw, ch);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, cw, ch);

          for (const q of qualities) {
            const candidate = canvas.toDataURL('image/jpeg', q);
            if (
              candidate &&
              candidate.startsWith('data:image/') &&
              estimateDataUrlByteLength(candidate) <= CHARACTER_ANCHOR_MAX_BYTES
            ) {
              const saved = persistCharacterIdentityAnchorEntry(
                anchorKey,
                candidate,
                ownerId,
                expectedOwnerId
              );
              resolve(saved ? candidate : null);
              return;
            }
          }
          canvas.width = 0;
          canvas.height = 0;
          canvas = null;
        }
        resolve(null);
      } catch {
        resolve(null);
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    };
    img.onerror = () => resolve(null);
    img.src = zeroSliceDataUrl;
  });
}

/**
 * 메모리와 localStorage에 저장된 캐릭터 기준 앵커를 모두 비운다.
 */
export function clearCharacterIdentityAnchors(): Promise<void> {
  characterIdentityAnchorMemory.clear();
  try {
    const storage =
      (typeof window !== 'undefined' ? window.localStorage : undefined) ??
      (typeof localStorage !== 'undefined' ? localStorage : undefined);
    storage?.removeItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY);
  } catch {
    // 스토리지 접근 오류는 무시한다.
  }
  return Promise.resolve();
}
