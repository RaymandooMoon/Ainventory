import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { GarmentRecord } from '../types/records.ts';

type Rgb = { r: number; g: number; b: number };

interface FloodFillProfile {
  distLimit: number;
  stepLimit: number;
  shadowLumDrop: number;
  chromaLimit: number;
}

export interface StudioGarmentImageProps {
  item?: GarmentRecord | null;
  src?: string | null;
  colorHex?: string | null;
  category?: string | null;
  subcategory?: string | null;
  alt?: string;
  className?: string;
  style?: CSSProperties;
  imgStyle?: CSSProperties;
  allowStorePhoto?: boolean;
  eager?: boolean;
  fetchPriority?: 'high' | 'low' | 'auto';
}
import { cutoutStudioBackdropToRgba } from '../services/cutoutService.ts';
import { hexToRgb } from '../shared/colorMath.ts';
import {
  getNativeSeedHex,
  getStudioSeedImageForGarment,
  resolveStudioSeedUrl,
} from '../shared/garmentTaxonomy.ts';
import { localizeGarmentName } from '../utils/i18n.ts';
import { supportsCanvasWebpEncode } from '../utils/iosSafariCompat.ts';
import { withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { resolveImageLoadingProps } from '../utils/resourcePriority.ts';

function rgbDist(a: Rgb, b: Rgb) {
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

function smoothstep(e0: number, e1: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const MAX_TINTED_LRU_ENTRIES = 256;
const TINTED_URL_CACHE = new Map<string, string>();
const PENDING_TINTS = new Map<string, Promise<string>>();

const MAX_CONCURRENT_PACKSHOT_JOBS = 2;
let activePackshotJobs = 0;
const packshotJobQueue: Array<() => void> = [];

function pumpPackshotQueue() {
  while (activePackshotJobs < MAX_CONCURRENT_PACKSHOT_JOBS && packshotJobQueue.length > 0) {
    const nextTask = packshotJobQueue.shift();
    if (!nextTask) break;
    activePackshotJobs += 1;
    nextTask();
  }
}

function enqueuePackshotWork(workFn: () => unknown): Promise<unknown> {
  return new Promise((resolve) => {
    packshotJobQueue.push(() => {
      Promise.resolve()
        .then(workFn)
        .then(resolve)
        .finally(() => {
          window.setTimeout(() => {
            activePackshotJobs = Math.max(0, activePackshotJobs - 1);
            pumpPackshotQueue();
          }, 4);
        });
    });
    pumpPackshotQueue();
  });
}

function readLruCachedUrl(key: string): string | null {
  if (!TINTED_URL_CACHE.has(key)) return null;
  const val = TINTED_URL_CACHE.get(key) ?? null;
  TINTED_URL_CACHE.delete(key);
  if (val !== null) TINTED_URL_CACHE.set(key, val);
  return val;
}

function writeLruCachedUrl(key: string, url: string) {
  if (TINTED_URL_CACHE.has(key)) {
    TINTED_URL_CACHE.delete(key);
  }
  while (TINTED_URL_CACHE.size >= MAX_TINTED_LRU_ENTRIES) {
    const oldestEntry = TINTED_URL_CACHE.entries().next().value;
    if (!oldestEntry) break;
    const [oldKey, oldUrl] = oldestEntry;
    TINTED_URL_CACHE.delete(oldKey);
    if (typeof oldUrl === 'string' && oldUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(oldUrl);
      } catch {
        // ignore URL revocation errors
      }
    }
  }
  TINTED_URL_CACHE.set(key, url);
}

function runBorderFloodFill(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  bgR: number,
  bgG: number,
  bgB: number,
  profile: FloodFillProfile
) {
  const { distLimit, stepLimit, shadowLumDrop, chromaLimit } = profile;
  const nPx = w * h;
  const bgMask = new Uint8Array(nPx);
  const queue = new Int32Array(nPx);
  let head = 0;
  let tail = 0;

  const bgLum = Math.max(1, 0.299 * bgR + 0.587 * bgG + 0.114 * bgB);
  const bgRn = bgR / bgLum;
  const bgGn = bgG / bgLum;
  const bgBn = bgB / bgLum;

  const tryAccept = (p: number, fromP: number) => {
    if (bgMask[p]) return;
    const i = p * 4;
    if (d[i + 3] < 16) {
      bgMask[p] = 1;
      queue[tail++] = p;
      return;
    }
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];

    if (fromP >= 0) {
      const fi = fromP * 4;
      const stepDist = Math.hypot(r - d[fi], g - d[fi + 1], b - d[fi + 2]);
      if (stepDist > stepLimit) return;
    }

    const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
    if (dist <= distLimit) {
      bgMask[p] = 1;
      queue[tail++] = p;
      return;
    }

    if (shadowLumDrop > 0) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum >= bgLum - shadowLumDrop && lum <= bgLum + 14 && lum > 30) {
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        if (sat <= 26) {
          const chromaDist = Math.hypot(r / lum - bgRn, g / lum - bgGn, b / lum - bgBn);
          if (chromaDist <= chromaLimit) {
            bgMask[p] = 1;
            queue[tail++] = p;
          }
        }
      }
    }
  };

  for (let x = 0; x < w; x++) {
    tryAccept(x, -1);
    tryAccept((h - 1) * w + x, -1);
  }
  for (let y = 1; y < h - 1; y++) {
    tryAccept(y * w, -1);
    tryAccept(y * w + (w - 1), -1);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) tryAccept(p - 1, p);
    if (x < w - 1) tryAccept(p + 1, p);
    if (y > 0) tryAccept(p - w, p);
    if (y < h - 1) tryAccept(p + w, p);
  }

  const x0 = Math.floor(w * 0.35);
  const x1 = Math.ceil(w * 0.65);
  const y0 = Math.floor(h * 0.3);
  const y1 = Math.ceil(h * 0.7);
  let coreTotal = 0;
  let coreBg = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    for (let x = x0; x < x1; x++) {
      coreTotal++;
      if (bgMask[row + x]) coreBg++;
    }
  }
  const coreBgRatio = coreTotal > 0 ? coreBg / coreTotal : 0;

  return { bgMask, bgCount: tail, coreBgRatio };
}

function pruneForegroundSpeckles(bgMask: Uint8Array, w: number, h: number, minIslandPx = 64) {
  const nPx = w * h;
  const visited = new Uint8Array(nPx);
  const stack = new Int32Array(nPx);
  const component = new Int32Array(nPx);
  let removed = 0;

  for (let start = 0; start < nPx; start++) {
    if (bgMask[start] || visited[start]) continue;
    let sp = 0;
    let compLen = 0;
    visited[start] = 1;
    stack[sp++] = start;

    while (sp > 0) {
      const p = stack[--sp];
      component[compLen++] = p;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) {
        const n = p - 1;
        if (!bgMask[n] && !visited[n]) {
          visited[n] = 1;
          stack[sp++] = n;
        }
      }
      if (x < w - 1) {
        const n = p + 1;
        if (!bgMask[n] && !visited[n]) {
          visited[n] = 1;
          stack[sp++] = n;
        }
      }
      if (y > 0) {
        const n = p - w;
        if (!bgMask[n] && !visited[n]) {
          visited[n] = 1;
          stack[sp++] = n;
        }
      }
      if (y < h - 1) {
        const n = p + w;
        if (!bgMask[n] && !visited[n]) {
          visited[n] = 1;
          stack[sp++] = n;
        }
      }
    }

    if (compLen < minIslandPx) {
      for (let k = 0; k < compLen; k++) {
        bgMask[component[k]] = 1;
      }
      removed += compLen;
    }
  }
  return removed;
}

const CUTOUT_PROFILES = [
  { distLimit: 24, stepLimit: 11.5, shadowLumDrop: 62, chromaLimit: 0.056 },
  { distLimit: 14, stepLimit: 6.2, shadowLumDrop: 20, chromaLimit: 0.026 },
  { distLimit: 9, stepLimit: 4.2, shadowLumDrop: 8, chromaLimit: 0.015 },
  { distLimit: 5.5, stepLimit: 2.8, shadowLumDrop: 0, chromaLimit: 0 },
];

function encodeCanvasObjectUrl(canvas: HTMLCanvasElement): Promise<string> {
  const mimeType = supportsCanvasWebpEncode() ? 'image/webp' : 'image/png';
  const quality = mimeType === 'image/webp' ? 0.92 : undefined;
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function' || typeof URL === 'undefined' || !URL.createObjectURL) {
      const dataUrl = canvas.toDataURL(mimeType, quality);
      canvas.width = 0;
      canvas.height = 0;
      resolve(dataUrl);
      return;
    }
    canvas.toBlob(
      (blob) => {
        let outUrl = '';
        if (blob) {
          outUrl = URL.createObjectURL(blob);
        } else {
          outUrl = canvas.toDataURL(mimeType, quality);
        }
        canvas.width = 0;
        canvas.height = 0;
        resolve(outUrl);
      },
      mimeType,
      quality
    );
  });
}

function getGarmentTintedPackshot(
  srcUrl: string,
  targetHex: string,
  shouldTint = true,
  subcategory = ''
): Promise<string> {
  const key = `v5|${srcUrl}|${shouldTint ? (targetHex || '').toUpperCase() : 'RAW_CUTOUT'}`;
  const cached = readLruCachedUrl(key);
  if (cached) {
    return Promise.resolve(cached);
  }
  if (PENDING_TINTS.has(key)) {
    return PENDING_TINTS.get(key) as Promise<string>;
  }

  const job = new Promise<string>((resolve) => {
    if (typeof document === 'undefined') {
      resolve(srcUrl);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      enqueuePackshotWork(async () => {
        let canvas = null;
        try {
          const maxSide = 560;
          const scale = Math.min(
            1,
            maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
          );
          const w = Math.max(64, Math.round((img.naturalWidth || 300) * scale));
          const h = Math.max(64, Math.round((img.naturalHeight || 400) * scale));
          canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) throw new Error('2d canvas context unavailable');
          ctx.drawImage(img, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          const d = imgData.data;
          const nPx = w * h;

          const cornerIndices = [
            0,
            (w - 1) * 4,
            (h - 1) * w * 4,
            ((h - 1) * w + (w - 1)) * 4,
          ];
          let maxCornerAlpha = 0;
          for (const ci of cornerIndices) {
            if (d[ci + 3] > maxCornerAlpha) maxCornerAlpha = d[ci + 3];
          }
          let transparentPx = 0;
          for (let p = 0; p < nPx; p++) {
            if (d[p * 4 + 3] < 245) transparentPx++;
          }
          let hasValidAlpha = maxCornerAlpha < 40 && transparentPx > nPx * 0.03;

          if (hasValidAlpha && !shouldTint) {
            canvas.width = 0;
            canvas.height = 0;
            const passthroughUrl = withPublicBaseUrl(srcUrl);
            writeLruCachedUrl(key, passthroughUrl);
            resolve(passthroughUrl);
            return;
          }

        if (!hasValidAlpha) {
          let preCornerLumSum = 0;
          let bgR = 0;
          let bgG = 0;
          let bgB = 0;
          for (const ci of cornerIndices) {
            bgR += d[ci];
            bgG += d[ci + 1];
            bgB += d[ci + 2];
            preCornerLumSum += 0.299 * d[ci] + 0.587 * d[ci + 1] + 0.114 * d[ci + 2];
          }
          bgR /= cornerIndices.length;
          bgG /= cornerIndices.length;
          bgB /= cornerIndices.length;
          const preCornerLum = preCornerLumSum / cornerIndices.length;

          const nativeHexHint = getNativeSeedHex(srcUrl) || targetHex || '';
          const nativeRgbHint = nativeHexHint ? hexToRgb(nativeHexHint) : null;
          const isLightGarment =
            srcUrl.includes('white') ||
            srcUrl.includes('ivory') ||
            srcUrl.includes('cream') ||
            (nativeRgbHint &&
              0.299 * nativeRgbHint.r + 0.587 * nativeRgbHint.g + 0.114 * nativeRgbHint.b > 192);

          if (preCornerLum > 220 && isLightGarment) {
            // Protect bright cotton/silk highlights above bgLum + 3.5 on white/ivory garments
            const tightRes = runBorderFloodFill(d, w, h, bgR, bgG, bgB, {
              distLimit: 7.5,
              stepLimit: 3.8,
              shadowLumDrop: 24,
              chromaLimit: 0.02,
            });
            if (tightRes.bgCount > nPx * 0.04 && tightRes.coreBgRatio <= 0.14) {
              for (let p = 0; p < nPx; p++) {
                if (!tightRes.bgMask[p]) continue;
                const i = p * 4;
                const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                if (lum <= preCornerLum + 3.8) {
                  d[i + 3] = 0;
                }
              }
            }
          } else {
            cutoutStudioBackdropToRgba(d, w, h);
          }

          if (preCornerLum > 220 && !isLightGarment) {
            for (let pass = 0; pass < 3; pass++) {
              const toClear = [];
              for (let y = 1; y < h - 1; y++) {
                const row = y * w;
                for (let x = 1; x < w - 1; x++) {
                  const p = row + x;
                  const i = p * 4;
                  if (d[i + 3] === 0) continue;
                  const touchesBg =
                    d[(p - 1) * 4 + 3] < 80 ||
                    d[(p + 1) * 4 + 3] < 80 ||
                    d[(p - w) * 4 + 3] < 80 ||
                    d[(p + w) * 4 + 3] < 80;
                  if (!touchesBg) continue;
                  const r = d[i];
                  const g = d[i + 1];
                  const b = d[i + 2];
                  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
                  const sat = Math.max(r, g, b) - Math.min(r, g, b);
                  if (sat <= 20 && lum >= 168) {
                    toClear.push(i);
                  } else if (lum >= 135 && sat <= 24) {
                    const edgeA = Math.max(0.25, Math.min(0.85, (230 - lum) / 95));
                    d[i + 3] = Math.round(d[i + 3] * edgeA);
                    const inv = 1 / Math.max(0.35, edgeA);
                    d[i] = Math.max(0, Math.min(255, Math.round((r - 250 * (1 - edgeA)) * inv)));
                    d[i + 1] = Math.max(0, Math.min(255, Math.round((g - 250 * (1 - edgeA)) * inv)));
                    d[i + 2] = Math.max(0, Math.min(255, Math.round((b - 250 * (1 - edgeA)) * inv)));
                  }
                }
              }
              if (toClear.length === 0) break;
              for (const idx of toClear) {
                d[idx + 3] = 0;
              }
            }
          }

          let postCutoutTransparent = 0;
          for (let p = 0; p < nPx; p++) {
            if (d[p * 4 + 3] < 245) postCutoutTransparent++;
          }
          let postCornerMaxAlpha = 0;
          for (const ci of cornerIndices) {
            if (d[ci + 3] > postCornerMaxAlpha) postCornerMaxAlpha = d[ci + 3];
          }
          if (postCornerMaxAlpha < 40 && postCutoutTransparent > nPx * 0.04) {
            hasValidAlpha = true;
          }
        }

        const preserveDial = subcategory === 'watch' || srcUrl.includes('studio-watch');
        const isEyewear =
          subcategory === 'glasses' ||
          subcategory === 'sunglasses' ||
          srcUrl.includes('studio-glasses') ||
          srcUrl.includes('sunglasses');

        let fgLumSum = 0;
        let fgWeightSum = 0;
        const masks = new Float32Array(nPx);

        if (hasValidAlpha) {
          // Pre-matted or Sobel-matted RGBA cutout: zero flood-fill erosion, zero shadow contamination!
          for (let p = 0; p < nPx; p++) {
            const i = p * 4;
            const a = d[i + 3];
            if (a < 8 || (isEyewear && a < 64)) {
              masks[p] = 0;
              continue;
            }
            const r = d[i];
            const g = d[i + 1];
            const b = d[i + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            const alphaNorm = a / 255;
            masks[p] = 1;
            if (alphaNorm > 0.35 && !(preserveDial && sat < 22 && lum > 180)) {
              fgLumSum += lum * alphaNorm;
              fgWeightSum += alphaNorm;
            }
          }
        } else {
          // Legacy fallback for high-variance non-studio backgrounds
          let bgR = 0;
          let bgG = 0;
          let bgB = 0;
          let bgSampleCount = 0;
          const samplePts = [
            [2, 2],
            [w - 3, 2],
            [2, h - 3],
            [w - 3, h - 3],
            [Math.floor(w * 0.5), 2],
            [Math.floor(w * 0.5), h - 3],
          ];
          for (const [sx, sy] of samplePts) {
            const idx = (sy * w + sx) * 4;
            bgR += d[idx];
            bgG += d[idx + 1];
            bgB += d[idx + 2];
            bgSampleCount++;
          }
          bgR /= bgSampleCount;
          bgG /= bgSampleCount;
          bgB /= bgSampleCount;

          const nativeHex = getNativeSeedHex(srcUrl);
          const nativeRgb = nativeHex ? hexToRgb(nativeHex) : null;
          const nativeLum = nativeRgb
            ? 0.299 * nativeRgb.r + 0.587 * nativeRgb.g + 0.114 * nativeRgb.b
            : 120;
          const startProfileIdx = nativeLum > 208 ? 1 : 0;

          let chosen = runBorderFloodFill(d, w, h, bgR, bgG, bgB, CUTOUT_PROFILES[startProfileIdx]);
          for (let pi = startProfileIdx + 1; pi < CUTOUT_PROFILES.length; pi++) {
            if (chosen.bgCount <= nPx * 0.84 && chosen.coreBgRatio <= 0.16) break;
            chosen = runBorderFloodFill(d, w, h, bgR, bgG, bgB, CUTOUT_PROFILES[pi]);
          }

          const bgMask = chosen.bgMask;
          let bgCount = chosen.bgCount;
          const applyAlphaCutout =
            bgCount > nPx * 0.04 && bgCount < nPx * 0.92 && chosen.coreBgRatio <= 0.42;
          if (applyAlphaCutout) {
            bgCount += pruneForegroundSpeckles(bgMask, w, h, 72);
          }

          const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
          for (let p = 0; p < nPx; p++) {
            const i = p * 4;
            let r = d[i];
            let g = d[i + 1];
            let b = d[i + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;

            if (applyAlphaCutout && bgMask[p]) {
              masks[p] = 0;
              d[i + 3] = 0;
              continue;
            }

            const distBg = Math.hypot(r - bgR, g - bgG, b - bgB);
            let edgeAlpha = 1;
            if (applyAlphaCutout) {
              const x = p % w;
              const y = (p - x) / w;
              let bgNeighbors = 0;
              if (x > 0 && bgMask[p - 1]) bgNeighbors++;
              if (x < w - 1 && bgMask[p + 1]) bgNeighbors++;
              if (y > 0 && bgMask[p - w]) bgNeighbors++;
              if (y < h - 1 && bgMask[p + w]) bgNeighbors++;
              if (bgNeighbors > 0) {
                const featherLow = nativeLum > 208 ? 4 : 14;
                const featherHigh = nativeLum > 208 ? 18 : 44;
                edgeAlpha = smoothstep(featherLow, featherHigh, distBg);
                d[i + 3] = Math.round(d[i + 3] * edgeAlpha);
                if (edgeAlpha > 0.08 && edgeAlpha < 0.94 && nativeLum <= 208) {
                  const invA = 1 / Math.max(0.28, edgeAlpha);
                  r = Math.max(0, Math.min(255, Math.round((r - bgR * (1 - edgeAlpha)) * invA)));
                  g = Math.max(0, Math.min(255, Math.round((g - bgG * (1 - edgeAlpha)) * invA)));
                  b = Math.max(0, Math.min(255, Math.round((b - bgB * (1 - edgeAlpha)) * invA)));
                  d[i] = r;
                  d[i + 1] = g;
                  d[i + 2] = b;
                }
              }
            }

            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            const isPaperOrSoftShadow = sat < 14 && lum > bgLum - 32 && distBg < 36;
            const m = isPaperOrSoftShadow ? 0 : smoothstep(16, 42, distBg) * edgeAlpha;
            masks[p] = m;
            if (m > 0.35) {
              fgLumSum += lum * m;
              fgWeightSum += m;
            }
          }
        }

        // Pass 2: re-shade garment pixels while preserving grain, seams, folds, dials & dark-mode sheen
        if (shouldTint && targetHex && fgWeightSum >= 40) {
          const meanFgLum = Math.max(42, Math.min(215, fgLumSum / fgWeightSum));
          const tgt = hexToRgb(targetHex);
          const tgtLum = 0.299 * tgt.r + 0.587 * tgt.g + 0.114 * tgt.b;
          const isVeryLightTarget = tgtLum > 215;
          const specStart = preserveDial ? 182 : 208;
          const specEnd = preserveDial ? 216 : 242;
          const specStrength = preserveDial ? 0.96 : 0.78;
          const exp = tgtLum < 45 ? 0.76 : isVeryLightTarget ? 1.12 : 0.92;
          const shadeLut = new Float32Array(256);
          for (let l = 0; l < 256; l++) {
            const ratio = Math.min(isVeryLightTarget ? 1.12 : 2.2, Math.max(0.12, l / meanFgLum));
            shadeLut[l] = Math.pow(ratio, exp);
          }

          for (let p = 0; p < nPx; p++) {
            const m = masks[p];
            if (m <= 0.01) continue;
            const i = p * 4;
            const r = d[i];
            const g = d[i + 1];
            const b = d[i + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            const sat = Math.max(r, g, b) - Math.min(r, g, b);

            const metalSpecularProtect =
              sat < 22 && lum > specStart ? smoothstep(specStart, specEnd, lum) * specStrength : 0;
            const blend = m * (1 - metalSpecularProtect) * 0.88;
            const shadeRatio = shadeLut[Math.min(255, Math.max(0, lum | 0))];
            const darkSheen = tgtLum < 42 ? Math.max(0, (lum - meanFgLum * 0.92) * 0.24) : 0;
            const highlightBoost = isVeryLightTarget
              ? Math.max(0, (lum - meanFgLum * 1.24) * 0.08)
              : Math.max(0, (lum - meanFgLum * 1.18) * 0.28);
            const specLift = highlightBoost + darkSheen;
            const channelCap = isVeryLightTarget ? 250 : 255;

            const nr = Math.min(channelCap, Math.max(0, tgt.r * shadeRatio + specLift));
            const ng = Math.min(channelCap, Math.max(0, tgt.g * shadeRatio + specLift));
            const nb = Math.min(channelCap, Math.max(0, tgt.b * shadeRatio + specLift));

            d[i] = Math.round(r * (1 - blend) + nr * blend);
            d[i + 1] = Math.round(g * (1 - blend) + ng * blend);
            d[i + 2] = Math.round(b * (1 - blend) + nb * blend);
          }
        }

        ctx.putImageData(imgData, 0, 0);
        const outUrl = await encodeCanvasObjectUrl(canvas);
        writeLruCachedUrl(key, outUrl);
        resolve(outUrl);
      } catch {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        resolve(withPublicBaseUrl(srcUrl));
      } finally {
        PENDING_TINTS.delete(key);
      }
      });
    };
    img.onerror = () => {
      PENDING_TINTS.delete(key);
      resolve(withPublicBaseUrl(srcUrl));
    };
    img.src = withPublicBaseUrl(srcUrl);
  });

  PENDING_TINTS.set(key, job);
  return job;
}

const StudioGarmentImage = memo(function StudioGarmentImage({
  item,
  src,
  colorHex,
  category,
  subcategory,
  alt,
  className = '',
  style = {},
  imgStyle = {},
  allowStorePhoto = false,
  eager = false,
  fetchPriority,
}: StudioGarmentImageProps) {
  const rawSrc = src || item?.image_url || '';
  const cat = category || item?.category || 'top';
  const sub = subcategory || item?.subcategory || 'knit';
  const targetHex = colorHex || item?.color_hex || '';
  const docLang =
    typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en' : 'ko';
  const label =
    alt ||
    (docLang === 'en' && typeof item?.name_en === 'string' && item.name_en.trim()
      ? item.name_en.trim()
      : localizeGarmentName(item?.name, docLang)) ||
    (docLang === 'en' ? 'Garment cutout' : '의류 이미지');

  const fallbackSeedSrc = getStudioSeedImageForGarment(cat, sub);

  const resolvedSrc = useMemo(() => {
    if (
      allowStorePhoto &&
      rawSrc &&
      !rawSrc.startsWith('data:image/svg+xml') &&
      rawSrc !== '/seed/store-terracotta-cardigan.jpg'
    ) {
      return rawSrc;
    }
    return resolveStudioSeedUrl(
      { image_url: rawSrc, category: cat, subcategory: sub, name: item?.name },
      cat,
      sub
    );
  }, [rawSrc, cat, sub, item?.name, allowStorePhoto]);

  const isTintableCatalogSeed = useMemo(() => {
    if (!resolvedSrc.startsWith('/seed/')) return false;
    if (
      allowStorePhoto ||
      resolvedSrc.includes('store-navy-sweater') ||
      resolvedSrc.includes('store-terracotta-cardigan')
    ) {
      return false;
    }
    return true;
  }, [resolvedSrc, allowStorePhoto]);

  const isCutoutEligibleSource = useMemo(() => {
    if (!resolvedSrc || resolvedSrc.startsWith('data:image/svg+xml')) return false;
    if (
      resolvedSrc.startsWith('/seed/') ||
      resolvedSrc.startsWith('/uploads/') ||
      resolvedSrc.startsWith('data:image/')
    ) {
      return true;
    }
    return false;
  }, [resolvedSrc]);

  const shouldTintSeed = useMemo(() => {
    if (!targetHex || !isTintableCatalogSeed) return false;
    const nativeHex = getNativeSeedHex(resolvedSrc);
    if (nativeHex) {
      if (rgbDist(hexToRgb(targetHex), hexToRgb(nativeHex)) < 40) {
        return false;
      }
    }
    return true;
  }, [resolvedSrc, targetHex, isTintableCatalogSeed]);

  // All `/seed/{starter,studio,layer,s4,s5,st,cyber}-*.webp` files have pre-baked VP8X RGBA alpha;
  // `.jpg`, `.png`, `store-*.jpg`, and user uploads run Canvas RGBA background removal.
  const isKnownPreBakedStudioWebp =
    isTintableCatalogSeed &&
    resolvedSrc.endsWith('.webp') &&
    (resolvedSrc.startsWith('/seed/starter-') ||
      resolvedSrc.startsWith('/seed/studio-') ||
      resolvedSrc.startsWith('/seed/layer-') ||
      resolvedSrc.startsWith('/seed/s4-') ||
      resolvedSrc.startsWith('/seed/s5-') ||
      resolvedSrc.startsWith('/seed/st-') ||
      resolvedSrc.startsWith('/seed/cyber-'));
  const needsCanvasProcessing =
    isCutoutEligibleSource && (!isKnownPreBakedStudioWebp || shouldTintSeed);

  const cacheKey = `v5|${resolvedSrc}|${shouldTintSeed ? targetHex.toUpperCase() : 'RAW_CUTOUT'}`;

  const imagePriorityProps = resolveImageLoadingProps({ eager, priority: fetchPriority });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isNearViewport, setIsNearViewport] = useState(
    () =>
      Boolean(eager || imagePriorityProps.fetchPriority === 'high') ||
      typeof IntersectionObserver === 'undefined'
  );
  const [asyncTinted, setAsyncTinted] = useState<{ key: string; url: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);

  useEffect(() => {
    if (eager || imagePriorityProps.fetchPriority === 'high') {
      setIsNearViewport(true);
    }
  }, [eager, imagePriorityProps.fetchPriority]);

  useEffect(() => {
    if (isNearViewport) {
      return undefined;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return undefined;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsNearViewport(true);
          obs.disconnect();
        }
      },
      { rootMargin: '260px' }
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
    };
  }, [isNearViewport]);

  useEffect(() => {
    if (!needsCanvasProcessing || !isNearViewport || TINTED_URL_CACHE.has(cacheKey)) {
      return undefined;
    }
    let cancelled = false;
    getGarmentTintedPackshot(resolvedSrc, targetHex, shouldTintSeed, sub).then((cutoutUrl) => {
      if (!cancelled) {
        setAsyncTinted({ key: cacheKey, url: cutoutUrl });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [resolvedSrc, targetHex, shouldTintSeed, needsCanvasProcessing, isNearViewport, cacheKey, sub]);

  const cachedUrl = needsCanvasProcessing ? readLruCachedUrl(cacheKey) : null;
  const computedSrc = !needsCanvasProcessing
    ? resolvedSrc
    : cachedUrl || (asyncTinted?.key === cacheKey ? asyncTinted.url : resolvedSrc);
  const rawDisplaySrc = failedKey === cacheKey ? fallbackSeedSrc : computedSrc;
  const displaySrc = withPublicBaseUrl(rawDisplaySrc);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const isReady =
    loadedSrc === displaySrc ||
    Boolean(displaySrc && (displaySrc.startsWith('data:') || displaySrc.startsWith('blob:')));

  useEffect(() => {
    if (!isNearViewport) return;
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0 && loadedSrc !== displaySrc) {
      setLoadedSrc(displaySrc);
    }
  }, [displaySrc, loadedSrc, isNearViewport]);

  return (
    <div
      ref={containerRef}
      className={`studio-garment-image ${className}`.trim()}
      style={{
        position: 'relative',
        overflow: 'visible',
        backgroundColor: 'transparent',
        ...style,
      }}
    >
      {!isReady && (
        <div
          aria-hidden="true"
          className="hig-skeleton"
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 'inherit',
          }}
        />
      )}
      {isNearViewport && (
        <img
          ref={imgRef}
          src={displaySrc}
          alt={label}
          loading="eager"
          decoding={imagePriorityProps.decoding}
          fetchPriority={imagePriorityProps.fetchPriority}
          onLoad={() => setLoadedSrc(displaySrc)}
          onError={() => {
            if (rawDisplaySrc !== fallbackSeedSrc) {
              setFailedKey(cacheKey);
            } else {
              setLoadedSrc(displaySrc);
            }
          }}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
            opacity: isReady ? 1 : 0,
            transition: eager ? 'none' : 'opacity 0.28s var(--spring-ease)',
            ...imgStyle,
          }}
        />
      )}
    </div>
  );
});

export default StudioGarmentImage;
