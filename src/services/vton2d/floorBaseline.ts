/**
 * vton2d/floorBaseline.ts — Core human vertical bounds, uniform stature placement and floor-baseline normalization.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import {
  computeMasterLandmarkAlignment,
  type MasterAnchorLandmarks,
} from '../vtonQualityControl.ts';
import { clamp } from './primitives.ts';
import {
  computeCoreAnatomicalCenterXInBuffer,
  measureOpaqueVerticalBoundsInBuffer,
} from './sliceIntegrity.ts';
import {
  CANONICAL_FLOOR_BASELINE_RATIO,
  CANONICAL_HUMAN_STATURE_RATIO,
  CANONICAL_PORTRAIT_ASPECT_RATIO,
} from './stageGeometry.ts';
import { TURNAROUND_ANGLES } from './turnaroundAngles.ts';
import type { TurnaroundAngleDeg } from './types.ts';

export interface CoreHumanVerticalBounds {
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
  fgPixels: number;
  coreCx: number;
  humanCrownY: number;
  footSoleY: number;
  hasOverheadProp: boolean;
}

/**
 * Separates the anatomical human crown-to-sole vertical stature (`humanCrownY .. footSoleY`)
 * from overhead props (open rain umbrella canopies) so figures with vs. without umbrellas
 * render at identical physical body height on the stage.
 */
export function detectCoreHumanVerticalBoundsInBuffer(
  data: Uint8ClampedArray,
  cw: number,
  ch: number,
  preBounds?: { minY: number; maxY: number; minX: number; maxX: number; fgPixels: number } | null
): CoreHumanVerticalBounds | null {
  const b = preBounds ?? measureOpaqueVerticalBoundsInBuffer(data, cw, ch);
  if (!b) return null;
  const coreCx = computeCoreAnatomicalCenterXInBuffer(data, cw, ch, b);
  const fgH = Math.max(1, b.maxY - b.minY + 1);

  const rowCounts = new Int32Array(ch);
  const rowSpans = new Int32Array(ch);
  const rowMinXs = new Int32Array(ch);
  const rowMaxXs = new Int32Array(ch);
  const bodyWidths: number[] = [];

  for (let y = b.minY; y <= b.maxY; y += 1) {
    const rowOff = y * cw;
    let cnt = 0;
    let rMin = cw;
    let rMax = -1;
    for (let x = b.minX; x <= b.maxX; x += 1) {
      if (data[(rowOff + x) * 4 + 3] > 48) {
        cnt += 1;
        if (x < rMin) rMin = x;
        if (x > rMax) rMax = x;
      }
    }
    rowCounts[y] = cnt;
    rowMinXs[y] = rMin;
    rowMaxXs[y] = rMax;
    const span = rMax >= rMin ? rMax - rMin + 1 : 0;
    rowSpans[y] = span;
    if (cnt > 0 && y >= b.minY + fgH * 0.34 && y <= b.minY + fgH * 0.78) {
      bodyWidths.push(cnt);
    }
  }

  bodyWidths.sort((a, z) => a - z);
  const medianBodyWidth =
    bodyWidths.length > 0 ? bodyWidths[Math.floor(bodyWidths.length / 2)] : Math.max(12, cw * 0.18);

  const topSearchEndY = Math.min(b.maxY, Math.round(b.minY + fgH * 0.34));
  const wideThreshold = Math.max(medianBodyWidth * 1.38, cw * 0.32);

  let wideStartY = -1;
  let wideEndY = -1;
  let canopyMaxSpan = 0;
  for (let y = b.minY; y <= topSearchEndY; y += 1) {
    const span = rowSpans[y];
    if (span >= wideThreshold) {
      if (wideStartY === -1) wideStartY = y;
      wideEndY = y;
      if (span > canopyMaxSpan) canopyMaxSpan = span;
    }
  }

  let humanCrownY = b.minY;
  let hasOverheadProp = false;

  if (wideStartY !== -1 && wideEndY >= wideStartY && (wideStartY - b.minY) <= fgH * 0.14) {
    const headSearchLimitY = Math.min(b.maxY, Math.round(b.minY + fgH * 0.38));
    const centerBandHalf = Math.max(8, medianBodyWidth * 0.42);
    let candidateCrownY = -1;

    const getCenterRunOnRow = (y: number): { width: number; hasSideWings: boolean } => {
      const rowOff = y * cw;
      const runs: Array<{ start: number; end: number; width: number }> = [];
      let runStart = -1;
      for (let x = b.minX; x <= b.maxX; x += 1) {
        if (data[(rowOff + x) * 4 + 3] > 48) {
          if (runStart === -1) runStart = x;
        } else if (runStart !== -1) {
          runs.push({ start: runStart, end: x - 1, width: x - runStart });
          runStart = -1;
        }
      }
      if (runStart !== -1) {
        runs.push({ start: runStart, end: b.maxX, width: b.maxX - runStart + 1 });
      }
      if (runs.length === 0) return { width: 0, hasSideWings: false };
      let bestRun = runs[0];
      let bestDist = Infinity;
      for (const r of runs) {
        const mid = (r.start + r.end) * 0.5;
        const containsCenter = coreCx >= r.start - 4 && coreCx <= r.end + 4;
        const dist = containsCenter ? 0 : Math.abs(mid - coreCx);
        if (dist < bestDist) {
          bestDist = dist;
          bestRun = r;
        }
      }
      if (bestDist > centerBandHalf) {
        return { width: 0, hasSideWings: runs.length > 0 };
      }
      const hasOuterWings = runs.some(
        (r) =>
          r !== bestRun &&
          (bestRun.start - r.end >= 2 || r.start - bestRun.end >= 2)
      );
      return { width: bestRun.width, hasSideWings: hasOuterWings };
    };

    // Case 1: Air/shaft gap under canopy dome followed by solid sustained head crown
    let seenShaftOrGap = false;
    for (let y = wideStartY + 1; y <= headSearchLimitY; y += 1) {
      const cnt = rowCounts[y];
      if (cnt <= Math.max(6, medianBodyWidth * 0.24)) {
        seenShaftOrGap = true;
        continue;
      }
      if (seenShaftOrGap) {
        const centerInfo = getCenterRunOnRow(y);
        const minHeadW = Math.max(4, medianBodyWidth * 0.16);
        if (centerInfo.width >= minHeadW) {
          // Verify sustained head below this row (next 2 rows also have center presence)
          const next1 = y + 1 <= headSearchLimitY ? getCenterRunOnRow(y + 1).width >= minHeadW : true;
          const next2 = y + 2 <= headSearchLimitY ? getCenterRunOnRow(y + 2).width >= minHeadW : true;
          if (next1 && next2) {
            candidateCrownY = y;
            break;
          }
        }
      }
    }

    // Case 2: Canopy dome transitions directly into narrow head crown (no air gap)
    if (candidateCrownY === -1 && wideEndY + 1 <= headSearchLimitY) {
      const nextY = wideEndY + 1;
      const nextSpan = rowSpans[nextY];
      if (
        nextSpan > 0 &&
        nextSpan <= Math.min(medianBodyWidth * 0.85, canopyMaxSpan * 0.62)
      ) {
        candidateCrownY = nextY;
      }
    }

    // Case 3: Arched canopy wings hang beside upper head with transparent interior separation
    if (candidateCrownY === -1) {
      for (let y = wideStartY + 1; y <= headSearchLimitY; y += 1) {
        const info = getCenterRunOnRow(y);
        if (
          info.hasSideWings &&
          info.width >= Math.max(4, medianBodyWidth * 0.16) &&
          info.width <= Math.min(medianBodyWidth * 0.78, canopyMaxSpan * 0.52)
        ) {
          candidateCrownY = y;
          break;
        }
      }
    }

    if (
      candidateCrownY > b.minY + 2 &&
      b.maxY - candidateCrownY + 1 >= fgH * 0.62
    ) {
      humanCrownY = candidateCrownY;
      hasOverheadProp = true;
    }
  }

  return {
    ...b,
    coreCx,
    humanCrownY,
    footSoleY: b.maxY,
    hasOverheadProp,
  };
}

export interface UniformStaturePlacement {
  canonicalW: number;
  canonicalH: number;
  scale: number;
  dstW: number;
  dstH: number;
  dstX: number;
  dstY: number;
}

/**
 * Computes exact destination transform placing every generated VTON character onto a locked
 * `3:4` (`0.75`) portrait canvas with unified human crown-to-sole height (`0.72 * H`),
 * anchored soles at `0.945 * H`, and core lower-ankle center X locked to `0.50 * W`.
 */
export function computeUniformStaturePlacement(params: {
  totalW: number;
  totalH: number;
  coreBounds: CoreHumanVerticalBounds;
  targetH?: number;
}): UniformStaturePlacement {
  const { totalW, totalH, coreBounds, targetH } = params;
  const canonicalH = targetH && targetH >= 64 ? Math.round(targetH) : totalH;
  const canonicalW = Math.round(canonicalH * CANONICAL_PORTRAIT_ASPECT_RATIO);
  const targetHumanStature = canonicalH * CANONICAL_HUMAN_STATURE_RATIO;
  const targetFloorY = canonicalH * CANONICAL_FLOOR_BASELINE_RATIO;
  const minTopEdgeY = canonicalH * 0.015;

  const rawHumanH = Math.max(16, coreBounds.footSoleY - coreBounds.humanCrownY + 1);
  const rawFgH = Math.max(16, coreBounds.maxY - coreBounds.minY + 1);
  const rawFgW = Math.max(16, coreBounds.maxX - coreBounds.minX + 1);

  const desiredScale = targetHumanStature / rawHumanH;
  const maxTopSafeScale = (targetFloorY - minTopEdgeY) / rawFgH;
  const maxWidthSafeScale = (canonicalW * 0.94) / rawFgW;
  const scale = clamp(Math.min(desiredScale, maxTopSafeScale, maxWidthSafeScale), 0.48, 1.85);

  const dstW = Math.round(totalW * scale);
  const dstH = Math.round(totalH * scale);
  const rawDstX = canonicalW * 0.5 - coreBounds.coreCx * scale;
  const minSafeDstX = 2 - coreBounds.minX * scale;
  const maxSafeDstX = canonicalW - 3 - coreBounds.maxX * scale;
  const dstX = Math.round(
    minSafeDstX <= maxSafeDstX
      ? clamp(rawDstX, minSafeDstX, maxSafeDstX)
      : canonicalW * 0.5 - (coreBounds.minX + rawFgW * 0.5) * scale
  );
  const dstY = Math.round(targetFloorY - coreBounds.footSoleY * scale);

  return {
    canonicalW,
    canonicalH,
    scale,
    dstW,
    dstH,
    dstX,
    dstY,
  };
}

function measureCoreHumanVerticalBounds(
  canvas: HTMLCanvasElement
): CoreHumanVerticalBounds | null {
  const cw = canvas.width;
  const ch = canvas.height;
  if (cw < 16 || ch < 16) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const data = ctx.getImageData(0, 0, cw, ch).data;
  return detectCoreHumanVerticalBoundsInBuffer(data, cw, ch);
}

/**
 * Ensures every sliced turnaround angle (`0°`, `45°`, `90°`, `135°`, `180°`, `225°` or single-angle frame)
 * renders at an identical canonical human stature (`0.72 * H`), grounded on a unified bottom floor baseline
 * (`0.945 * H`), dead-centered on the anatomical lower-ankle spine (`0.50 * W`), and housed inside an
 * exact `3:4` (`0.75`) portrait canvas so umbrellas/briefcases/angles never alter apparent body size.
 */
export function normalizeTurnaroundCanvasesToFloorBaseline(
  canvases: Partial<Record<TurnaroundAngleDeg, HTMLCanvasElement>>,
  masterLandmarks?: MasterAnchorLandmarks | null
): void {
  const activeAngles = TURNAROUND_ANGLES.filter((angle) => Boolean(canvases[angle]));
  if (activeAngles.length < 1) return;

  const coreByAngle = {} as Partial<Record<TurnaroundAngleDeg, CoreHumanVerticalBounds | null>>;
  let maxSourceH = 0;

  for (const angle of activeAngles) {
    const c = canvases[angle];
    if (!c || c.width < 16 || c.height < 16) continue;
    const cb = measureCoreHumanVerticalBounds(c);
    coreByAngle[angle] = cb;
    if (cb) {
      maxSourceH = Math.max(maxSourceH, c.height);
    }
  }

  if (maxSourceH < 64) return;
  const targetCanonicalH = maxSourceH;

  for (const angle of activeAngles) {
    const c = canvases[angle];
    const cb = coreByAngle[angle];
    if (!c || !cb) continue;
    const cw = c.width;
    const ch = c.height;
    if (cw < 16 || ch < 16) continue;

    let placement = computeUniformStaturePlacement({
      totalW: cw,
      totalH: ch,
      coreBounds: cb,
      targetH: targetCanonicalH,
    });

    // Post-Normalization Layer: when a 0° Master Anchor landmark reference is provided,
    // lock non-0° angles to the exact 0° crown Y, sole Y baseline, stature height, and center X.
    if (angle !== 0 && masterLandmarks) {
      const aligned = computeMasterLandmarkAlignment({
        sourceWidth: cw,
        sourceHeight: ch,
        sliceCrownY: cb.humanCrownY,
        sliceSoleY: cb.footSoleY,
        sliceCoreCx: cb.coreCx,
        sliceMinX: cb.minX,
        sliceMaxX: cb.maxX,
        sliceMinY: cb.minY,
        canonicalW: placement.canonicalW,
        canonicalH: placement.canonicalH,
        masterLandmarks,
      });
      placement = {
        ...placement,
        scale: aligned.scale,
        dstW: aligned.dstW,
        dstH: aligned.dstH,
        dstX: aligned.dstX,
        dstY: aligned.dstY,
      };
    }

    const scratch = document.createElement('canvas');
    scratch.width = cw;
    scratch.height = ch;
    try {
      const sCtx = scratch.getContext('2d', { willReadFrequently: true });
      const cCtx = c.getContext('2d', { willReadFrequently: true });
      if (!sCtx || !cCtx) continue;

      sCtx.clearRect(0, 0, cw, ch);
      sCtx.drawImage(c, 0, 0);

      if (c.width !== placement.canonicalW || c.height !== placement.canonicalH) {
        c.width = placement.canonicalW;
        c.height = placement.canonicalH;
      }
      cCtx.clearRect(0, 0, placement.canonicalW, placement.canonicalH);
      cCtx.imageSmoothingEnabled = true;
      cCtx.imageSmoothingQuality = 'high';
      cCtx.drawImage(
        scratch,
        0,
        0,
        cw,
        ch,
        placement.dstX,
        placement.dstY,
        placement.dstW,
        placement.dstH
      );
    } finally {
      scratch.width = 0;
      scratch.height = 0;
    }
  }
}

export async function measureMasterAnchorLandmarksFromDataUrl(
  dataUrl: string
): Promise<MasterAnchorLandmarks | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !dataUrl) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let c: HTMLCanvasElement | null = null;
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w < 64 || h < 64) {
          resolve(null);
          return;
        }
        c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const cb = measureCoreHumanVerticalBounds(c);
        if (!cb) {
          resolve(null);
          return;
        }
        resolve({
          crownYRatio: cb.humanCrownY / Math.max(1, h),
          soleYRatio: cb.footSoleY / Math.max(1, h),
          statureRatio: Math.max(16, cb.footSoleY - cb.humanCrownY + 1) / Math.max(1, h),
          coreCenterXRatio: cb.coreCx / Math.max(1, w),
        });
      } catch {
        resolve(null);
      } finally {
        if (c) {
          c.width = 0;
          c.height = 0;
        }
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export async function normalizeTurnaroundDataUrlsToFloorBaseline(
  slices: Partial<Record<TurnaroundAngleDeg, string>>,
  masterLandmarks?: MasterAnchorLandmarks | null
): Promise<void> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return;
  const active = TURNAROUND_ANGLES.filter((a) => Boolean(slices[a]));
  if (active.length < 1) return;

  const canvases: Partial<Record<TurnaroundAngleDeg, HTMLCanvasElement>> = {};
  try {
    await Promise.all(
      active.map(
        (angle) =>
          new Promise<void>((resolve) => {
            const src = slices[angle];
            if (!src) {
              resolve();
              return;
            }
            const img = new Image();
            img.onload = () => {
              let c: HTMLCanvasElement | null = null;
              try {
                const w = img.naturalWidth || img.width;
                const h = img.naturalHeight || img.height;
                if (w >= 64 && h >= 64) {
                  c = document.createElement('canvas');
                  c.width = w;
                  c.height = h;
                  const ctx = c.getContext('2d', { willReadFrequently: true });
                  if (ctx) {
                    ctx.drawImage(img, 0, 0);
                    canvases[angle] = c;
                  } else {
                    c.width = 0;
                    c.height = 0;
                  }
                }
              } catch {
                if (c) {
                  c.width = 0;
                  c.height = 0;
                }
              }
              resolve();
            };
            img.onerror = () => resolve();
            img.src = src;
          })
      )
    );

    const loaded = TURNAROUND_ANGLES.filter((a) => Boolean(canvases[a]));
    if (loaded.length < 1) return;

    normalizeTurnaroundCanvasesToFloorBaseline(canvases, masterLandmarks);
    for (const angle of loaded) {
      const c = canvases[angle];
      if (c) {
        slices[angle] = c.toDataURL('image/png');
      }
    }
  } finally {
    for (const angle of TURNAROUND_ANGLES) {
      const c = canvases[angle];
      if (c) {
        c.width = 0;
        c.height = 0;
      }
    }
  }
}
