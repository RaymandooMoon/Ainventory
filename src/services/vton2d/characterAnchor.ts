/**
 * vton2d/characterAnchor.ts — Character identity anchor key, storage and zero-slice anchor capture.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import {
  CUTOUT_STAGE_BACKDROP_HEX,
  normalizeCanonicalAvatarGender,
} from '../weatherPromptBuilder.ts';
import { parseHexToRgbTriplet } from './primitives.ts';
import type { NormalizedVtonProfile } from './types.ts';

export const CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY = 'ainventory_char_identity_anchor_v9';

const CHARACTER_ANCHOR_MAX_BYTES = 180 * 1024;

const characterIdentityAnchorMemory = new Map<string, string>();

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
    memHit.startsWith('data:image/') &&
    estimateDataUrlByteLength(memHit) <= CHARACTER_ANCHOR_MAX_BYTES
  ) {
    return memHit;
  }
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed[anchorKey];
    if (
      typeof candidate === 'string' &&
      candidate.startsWith('data:image/') &&
      estimateDataUrlByteLength(candidate) <= CHARACTER_ANCHOR_MAX_BYTES
    ) {
      characterIdentityAnchorMemory.set(anchorKey, candidate);
      return candidate;
    }
  } catch {
    // Ignore storage read/JSON errors
  }
  return null;
}

function persistCharacterIdentityAnchorEntry(anchorKey: string, dataUrl: string): void {
  if (!anchorKey || !dataUrl.startsWith('data:image/')) return;
  if (estimateDataUrlByteLength(dataUrl) > CHARACTER_ANCHOR_MAX_BYTES) return;

  if (characterIdentityAnchorMemory.size >= 6 && !characterIdentityAnchorMemory.has(anchorKey)) {
    const oldest = characterIdentityAnchorMemory.keys().next().value;
    if (oldest) characterIdentityAnchorMemory.delete(oldest);
  }
  characterIdentityAnchorMemory.set(anchorKey, dataUrl);

  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    let bag: Record<string, string> = {};
    const existingRaw = window.localStorage.getItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY);
    if (existingRaw) {
      const parsed = JSON.parse(existingRaw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.startsWith('data:image/')) {
            bag[k] = v;
          }
        }
      }
    }
    delete bag[anchorKey];
    const entries = Object.entries(bag).slice(-3);
    const nextBag: Record<string, string> = Object.fromEntries(entries);
    nextBag[anchorKey] = dataUrl;
    window.localStorage.setItem(CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY, JSON.stringify(nextBag));
  } catch {
    // Ignore storage quota errors; memory map still retains anchor for session
  }
}

export async function saveCharacterIdentityAnchorFromZeroSlice(params: {
  anchorKey: string;
  zeroSliceDataUrl: string;
  backdropHex?: string | null;
}): Promise<string | null> {
  const { anchorKey, zeroSliceDataUrl, backdropHex } = params;
  if (!anchorKey || !zeroSliceDataUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    if (!zeroSliceDataUrl.startsWith('data:') && !zeroSliceDataUrl.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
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
              persistCharacterIdentityAnchorEntry(anchorKey, candidate);
              resolve(candidate);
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
