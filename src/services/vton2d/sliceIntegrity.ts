/**
 * vton2d/sliceIntegrity.ts — Opaque-bounds measurement, anatomical centering and slice integrity / pixel QC inspection.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { inspectPixelSliceQc, type VtonQcSliceMetrics } from '../vtonQualityControl.ts';

export function measureOpaqueVerticalBoundsInBuffer(
  data: Uint8ClampedArray,
  cw: number,
  ch: number
): { minY: number; maxY: number; minX: number; maxX: number; fgPixels: number } | null {
  if (cw < 16 || ch < 16 || data.length < cw * ch * 4) return null;
  let minY = ch;
  let maxY = -1;
  let minX = cw;
  let maxX = -1;
  let fgPixels = 0;

  for (let y = 0; y < ch; y += 1) {
    const rowOff = y * cw;
    for (let x = 0; x < cw; x += 1) {
      if (data[(rowOff + x) * 4 + 3] > 48) {
        fgPixels += 1;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }

  if (fgPixels < 16 || maxY < minY) return null;
  return { minY, maxY, minX, maxX, fgPixels };
}

/**
 * Computes the horizontal standing center axis of the human body from the lower-calf/ankle
 * column (`0.78..0.92` of subject height), so asymmetric side props (wide umbrellas or
 * briefcases/totes) and forward-protruding 90-degree shoes (`0.93..1.00`) never pull the
 * character off-center.
 */
export function computeCoreAnatomicalCenterXInBuffer(
  data: Uint8ClampedArray,
  cw: number,
  ch: number,
  bounds?: { minY: number; maxY: number; minX: number; maxX: number } | null
): number {
  const b = bounds ?? measureOpaqueVerticalBoundsInBuffer(data, cw, ch);
  if (!b) return cw * 0.5;
  const fgH = Math.max(1, b.maxY - b.minY + 1);
  const yStart = Math.max(b.minY, Math.round(b.minY + fgH * 0.78));
  const yEnd = Math.min(ch - 1, Math.max(yStart, Math.round(b.minY + fgH * 0.92)));
  const rowCenters: number[] = [];

  for (let y = yStart; y <= yEnd; y += 1) {
    const rowOff = y * cw;
    // Collect contiguous opaque runs on this row so isolated single-pixel specks can't bias rMin/rMax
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
    const validRuns = runs.filter((r) => r.width >= 3);
    const chosen = validRuns.length > 0 ? validRuns : runs;
    if (chosen.length > 0) {
      const rMin = chosen[0].start;
      const rMax = chosen[chosen.length - 1].end;
      rowCenters.push((rMin + rMax) * 0.5);
    }
  }

  if (rowCenters.length === 0) {
    return b.minX + (b.maxX - b.minX + 1) * 0.5;
  }
  rowCenters.sort((a, z) => a - z);
  return rowCenters[Math.floor(rowCenters.length / 2)];
}

export type TurnaroundSliceIntegrityReason =
  | 'ok'
  | 'too_small'
  | 'clipped_top'
  | 'clipped_bottom'
  | 'half_body';

export interface TurnaroundSliceIntegrityReport {
  ok: boolean;
  reason: TurnaroundSliceIntegrityReason;
  fgHeightRatio: number;
}

/**
 * Inspects a cut-out slice RGBA buffer for half-body / waist-up generation (`image_78da260b.png`)
 * or headless / lower-body-only slicing (`image_19c6d0f0.png`, `image_f651a252.png`),
 * including vertically baseline-shifted crops where the waist cut moved down inside the canvas.
 */
export function inspectTurnaroundSliceIntegrityInBuffer(
  data: Uint8ClampedArray,
  w: number,
  h: number
): TurnaroundSliceIntegrityReport {
  const b = measureOpaqueVerticalBoundsInBuffer(data, w, h);
  if (!b) {
    return { ok: false, reason: 'too_small', fgHeightRatio: 0 };
  }
  const fgH = b.maxY - b.minY + 1;
  const fgHeightRatio = fgH / Math.max(1, h);
  if (fgHeightRatio < 0.36 || b.fgPixels < w * h * 0.012) {
    return { ok: false, reason: 'too_small', fgHeightRatio };
  }

  const rowCounts = new Int32Array(h);
  const rowSpans = new Int32Array(h);
  let maxRowCount = 0;
  let maxRowSpan = 0;
  const bodyWidths: number[] = [];

  for (let y = b.minY; y <= b.maxY; y += 1) {
    const rowOff = y * w;
    let cnt = 0;
    let rMin = w;
    let rMax = -1;
    for (let x = b.minX; x <= b.maxX; x += 1) {
      if (data[(rowOff + x) * 4 + 3] > 48) {
        cnt += 1;
        if (x < rMin) rMin = x;
        if (x > rMax) rMax = x;
      }
    }
    rowCounts[y] = cnt;
    const span = rMax >= rMin ? rMax - rMin + 1 : 0;
    rowSpans[y] = span;
    if (cnt > maxRowCount) maxRowCount = cnt;
    if (span > maxRowSpan) maxRowSpan = span;
    if (span > 0 && y >= b.minY + fgH * 0.25 && y <= b.minY + fgH * 0.85) {
      bodyWidths.push(cnt);
    }
  }

  bodyWidths.sort((a, z) => a - z);
  const medianBodyWidth =
    bodyWidths.length > 0 ? bodyWidths[Math.floor(bodyWidths.length / 2)] : maxRowCount;

  // Measure shoulder/upper-torso max span (16%..36% of fgH) vs top cranial/neck zone (6%..11% of fgH)
  const shY0 = Math.min(b.maxY, Math.round(b.minY + fgH * 0.16));
  const shY1 = Math.min(b.maxY, Math.max(shY0, Math.round(b.minY + fgH * 0.36)));
  let shoulderMaxSpan = 0;
  for (let y = shY0; y <= shY1; y += 1) {
    if (rowSpans[y] > shoulderMaxSpan) shoulderMaxSpan = rowSpans[y];
  }
  const topCanopyEndY = Math.min(b.maxY, Math.round(b.minY + fgH * 0.15));
  let maxTop15Span = 0;
  for (let y = b.minY; y <= topCanopyEndY; y += 1) {
    if (rowSpans[y] > maxTop15Span) maxTop15Span = rowSpans[y];
  }
  let underCanopyPocketRows = 0;
  const pocketBandY0 = Math.min(b.maxY, Math.round(b.minY + fgH * 0.14));
  const pocketBandY1 = Math.min(b.maxY, Math.round(b.minY + fgH * 0.34));
  const canopyPocketSpanMin = Math.max(medianBodyWidth * 1.4, w * 0.36);
  for (let y = pocketBandY0; y <= pocketBandY1; y += 1) {
    if (rowSpans[y] >= canopyPocketSpanMin && rowCounts[y] <= rowSpans[y] * 0.68) {
      underCanopyPocketRows += 1;
    }
  }
  const hasWideOverheadCanopy =
    (shoulderMaxSpan > 0 && maxTop15Span >= Math.max(shoulderMaxSpan * 1.24, w * 0.34)) ||
    (medianBodyWidth > 0 && maxTop15Span >= canopyPocketSpanMin && underCanopyPocketRows >= 2);

  const headNeckY0 = Math.min(b.maxY, Math.round(b.minY + fgH * 0.06));
  const headNeckY1 = Math.min(b.maxY, Math.max(headNeckY0, Math.round(b.minY + fgH * 0.11)));
  let minHeadNeckSpan = Infinity;
  for (let y = headNeckY0; y <= headNeckY1; y += 1) {
    if (rowSpans[y] > 0 && rowSpans[y] < minHeadNeckSpan) {
      minHeadNeckSpan = rowSpans[y];
    }
  }
  if (
    !hasWideOverheadCanopy &&
    fgH >= 36 &&
    shoulderMaxSpan >= w * 0.22 &&
    Number.isFinite(minHeadNeckSpan) &&
    minHeadNeckSpan >= shoulderMaxSpan * 0.82
  ) {
    return { ok: false, reason: 'clipped_top', fgHeightRatio };
  }

  // Check 1A: Clipped-top / headless slice touching canvas top edge (torso/shoulders cut flush at y <= 3)
  const topEdgeCount = Math.max(rowCounts[0] || 0, rowCounts[1] || 0, rowCounts[2] || 0);
  const topCrownCount = rowCounts[b.minY + 1] ?? rowCounts[b.minY] ?? 0;
  if (
    (b.minY <= 2 && topEdgeCount >= Math.max(w * 0.14, medianBodyWidth * 0.52)) ||
    (b.minY <= 3 && topCrownCount >= Math.max(w * 0.18, medianBodyWidth * 0.65))
  ) {
    return { ok: false, reason: 'clipped_top', fgHeightRatio };
  }

  // Check 1B: Vertically shifted flat waist-down / chest-down crop
  const yFlat = Math.min(b.maxY, b.minY + 2);
  const yShoulderProbe = Math.min(b.maxY, b.minY + Math.max(4, Math.round(fgH * 0.14)));
  const topAtMin = rowCounts[b.minY] || 0;
  const topAtFlat = rowCounts[yFlat] || 0;
  const topFlatSpan = Math.max(1, rowSpans[yFlat] || 1);
  const probeBelowWidth = rowCounts[yShoulderProbe] || 0;
  if (
    fgHeightRatio < 0.78 &&
    topAtFlat >= Math.max(w * 0.16, medianBodyWidth * 0.6) &&
    topAtMin >= topAtFlat * 0.68 &&
    topAtFlat / topFlatSpan >= 0.62 &&
    probeBelowWidth <= topAtFlat * 1.45
  ) {
    return { ok: false, reason: 'clipped_top', fgHeightRatio };
  }

  // Check 2: Clipped-bottom (coat/waist/thighs sliced flat against bottom edge, NOT shoes on 0.955*H floor baseline)
  const botEdgeMarginPx = Math.max(2, Math.min(4, Math.floor(h * 0.025)));
  let botEdgeCount = 0;
  for (let offset = 1; offset <= botEdgeMarginPx; offset += 1) {
    botEdgeCount = Math.max(botEdgeCount, rowCounts[h - offset] || 0);
  }
  if (
    b.maxY >= h - botEdgeMarginPx &&
    botEdgeCount >= Math.max(w * 0.18, medianBodyWidth * 0.56)
  ) {
    return { ok: false, reason: 'clipped_bottom', fgHeightRatio };
  }

  // Check 3: Half-body / waist-up / thigh-cut shot (including scale-invariant aspect ratio)
  const bottomTrimBandY = Math.max(b.minY, Math.round(b.maxY - fgH * 0.04));
  let maxBottomBarCount = 0;
  for (let y = bottomTrimBandY; y <= b.maxY; y += 1) {
    if (rowCounts[y] > maxBottomBarCount) maxBottomBarCount = rowCounts[y];
  }
  const heightToMedianBodyAspect = fgH / Math.max(1, medianBodyWidth);
  if (
    (!hasWideOverheadCanopy &&
      heightToMedianBodyAspect < 2.08 &&
      maxBottomBarCount >= medianBodyWidth * 0.56) ||
    (fgHeightRatio < 0.58 &&
      heightToMedianBodyAspect < 2.22 &&
      maxBottomBarCount >= medianBodyWidth * 0.52)
  ) {
    return { ok: false, reason: 'half_body', fgHeightRatio };
  }

  return { ok: true, reason: 'ok', fgHeightRatio };
}

export async function inspectCutoutDataUrlIntegrity(
  dataUrl: string
): Promise<TurnaroundSliceIntegrityReport> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !dataUrl) {
    return { ok: true, reason: 'ok', fgHeightRatio: 0.8 };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w < 16 || h < 16) {
          resolve({ ok: false, reason: 'too_small', fgHeightRatio: 0 });
          return;
        }
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        try {
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            resolve({ ok: true, reason: 'ok', fgHeightRatio: 0.8 });
            return;
          }
          ctx.drawImage(img, 0, 0);
          const rgba = ctx.getImageData(0, 0, w, h).data;
          const rep = inspectTurnaroundSliceIntegrityInBuffer(rgba, w, h);
          resolve(rep);
        } finally {
          c.width = 0;
          c.height = 0;
        }
      } catch {
        resolve({ ok: true, reason: 'ok', fgHeightRatio: 0.8 });
      }
    };
    img.onerror = () => resolve({ ok: true, reason: 'ok', fgHeightRatio: 0.8 });
    img.src = dataUrl;
  });
}

export async function inspectDataUrlQcMetrics(
  dataUrl: string,
  studioBackdropHex?: string | null
): Promise<VtonQcSliceMetrics | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !dataUrl) {
    return null;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w < 16 || h < 16) {
          resolve(null);
          return;
        }
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        try {
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0);
          const rgba = ctx.getImageData(0, 0, w, h).data;
          const metrics = inspectPixelSliceQc(rgba, w, h, { studioBackdropHex });
          resolve(metrics);
        } finally {
          c.width = 0;
          c.height = 0;
        }
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}
