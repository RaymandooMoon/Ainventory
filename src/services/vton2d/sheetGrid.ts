/**
 * vton2d/sheetGrid.ts — Turnaround sheet row/column cluster detection and grid layout decisions.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */

export interface HorizontalSpan {
  x0: number;
  x1: number;
}

function isRowEdgeTransparent(
  data: Uint8ClampedArray,
  rowOff: number,
  edgeXs: number[]
): boolean {
  let transparentCount = 0;
  for (const ex of edgeXs) {
    const idx = rowOff + ex * 4;
    if (data[idx + 3] < 40) {
      transparentCount += 1;
    }
  }
  return transparentCount * 2 >= edgeXs.length;
}

function estimateRowMedianEdgeBackdropRgb(
  data: Uint8ClampedArray,
  _w: number,
  rowOff: number,
  edgeXs: number[]
): [number, number, number] {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (const ex of edgeXs) {
    const idx = rowOff + ex * 4;
    rs.push(data[idx]);
    gs.push(data[idx + 1]);
    bs.push(data[idx + 2]);
  }
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  return [(rs[1] + rs[2]) * 0.5, (gs[1] + gs[2]) * 0.5, (bs[1] + bs[2]) * 0.5];
}

export function detectRowSubjectClustersInBuffer(
  data: Uint8ClampedArray,
  w: number,
  rowH: number
): HorizontalSpan[] {
  if (w < 240 || rowH < 120 || data.length < w * rowH * 4) return [];

  const colHits = new Uint16Array(w);
  const yStart = Math.max(2, Math.round(rowH * 0.04));
  const yEnd = Math.min(rowH - 2, Math.round(rowH * 0.96));
  const edgeXs = [2, Math.min(8, w - 1), Math.max(0, w - 9), Math.max(0, w - 3)];

  for (let y = yStart; y < yEnd; y += 2) {
    const rowOff = y * w * 4;
    const rowTransparentEdge = isRowEdgeTransparent(data, rowOff, edgeXs);
    const [bgR, bgG, bgB] = rowTransparentEdge
      ? [0, 0, 0]
      : estimateRowMedianEdgeBackdropRgb(data, w, rowOff, edgeXs);

    for (let x = 2; x < w - 2; x += 1) {
      const idx = rowOff + x * 4;
      if (data[idx + 3] < 40) continue;
      if (rowTransparentEdge) {
        colHits[x] += 1;
        continue;
      }
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      if (dr * dr + dg * dg + db * db > 324) {
        colHits[x] += 1;
      }
    }
  }

  const minColHits = Math.max(3, Math.round(((yEnd - yStart) / 2) * 0.025));
  const gapBridgePx = Math.max(6, Math.round(w * 0.014));
  const minClusterWidth = Math.max(16, Math.round(w * 0.026));
  const spans: HorizontalSpan[] = [];

  let inSpan = false;
  let startX = 0;
  let gapRun = 0;
  for (let x = 0; x < w; x += 1) {
    if (colHits[x] >= minColHits) {
      if (!inSpan) {
        inSpan = true;
        startX = x;
      }
      gapRun = 0;
    } else if (inSpan) {
      gapRun += 1;
      if (gapRun > gapBridgePx) {
        const endX = x - gapRun;
        if (endX - startX + 1 >= minClusterWidth) {
          spans.push({ x0: startX, x1: endX });
        }
        inSpan = false;
        gapRun = 0;
      }
    }
  }
  if (inSpan) {
    const endX = w - 1 - gapRun;
    if (endX - startX + 1 >= minClusterWidth) {
      spans.push({ x0: startX, x1: endX });
    }
  }

  return spans;
}

/**
 * Scans ONLY the upper head/crown band (`y = rowTop + 0.04*rowH .. rowTop + 0.24*rowH`)
 * with tight `gapBridgePx = Math.max(3, Math.round(w * 0.006))` where heads never touch
 * even when adjacent sleeves or coats touch at mid-body (`x = 1/3 w` or `x = 2/3 w`).
 */
export function detectRowHeadClustersInBuffer(
  data: Uint8ClampedArray,
  w: number,
  rowH: number
): HorizontalSpan[] {
  if (w < 240 || rowH < 120 || data.length < w * rowH * 4) return [];

  const colHits = new Uint16Array(w);
  const yStart = Math.max(2, Math.round(rowH * 0.04));
  const yEnd = Math.min(rowH - 2, Math.round(rowH * 0.24));
  if (yEnd <= yStart + 2) return [];
  const edgeXs = [2, Math.min(8, w - 1), Math.max(0, w - 9), Math.max(0, w - 3)];

  for (let y = yStart; y < yEnd; y += 1) {
    const rowOff = y * w * 4;
    const rowTransparentEdge = isRowEdgeTransparent(data, rowOff, edgeXs);
    const [bgR, bgG, bgB] = rowTransparentEdge
      ? [0, 0, 0]
      : estimateRowMedianEdgeBackdropRgb(data, w, rowOff, edgeXs);

    for (let x = 2; x < w - 2; x += 1) {
      const idx = rowOff + x * 4;
      if (data[idx + 3] < 40) continue;
      if (rowTransparentEdge) {
        colHits[x] += 1;
        continue;
      }
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      if (dr * dr + dg * dg + db * db > 324) {
        colHits[x] += 1;
      }
    }
  }

  const minColHits = Math.max(2, Math.round((yEnd - yStart) * 0.06));
  const gapBridgePx = Math.max(3, Math.round(w * 0.006));
  const minClusterWidth = Math.max(10, Math.round(w * 0.018));
  const spans: HorizontalSpan[] = [];

  let inSpan = false;
  let startX = 0;
  let gapRun = 0;
  for (let x = 0; x < w; x += 1) {
    if (colHits[x] >= minColHits) {
      if (!inSpan) {
        inSpan = true;
        startX = x;
      }
      gapRun = 0;
    } else if (inSpan) {
      gapRun += 1;
      if (gapRun > gapBridgePx) {
        const endX = x - gapRun;
        if (endX - startX + 1 >= minClusterWidth) {
          spans.push({ x0: startX, x1: endX });
        }
        inSpan = false;
        gapRun = 0;
      }
    }
  }
  if (inSpan) {
    const endX = w - 1 - gapRun;
    if (endX - startX + 1 >= minClusterWidth) {
      spans.push({ x0: startX, x1: endX });
    }
  }

  return spans;
}

/**
 * Measures foreground density in the central `[0.45w .. 0.55w]` band of a row.
 * In a true `2x2` sheet, `x = 0.50w` is an empty central gutter (`density ~ 0`),
 * whereas in a `3x2` sheet `x = 0.50w` is the exact body center of Column 1 (`45°` / `180°`).
 */
export function measureRowCenterForegroundDensityInBuffer(
  data: Uint8ClampedArray,
  w: number,
  rowH: number
): number {
  if (w < 240 || rowH < 120 || data.length < w * rowH * 4) return 0;

  const yStart = Math.max(2, Math.round(rowH * 0.06));
  const yEnd = Math.min(rowH - 2, Math.round(rowH * 0.92));
  const xStart = Math.max(2, Math.floor(w * 0.45));
  const xEnd = Math.min(w - 3, Math.ceil(w * 0.55));
  if (yEnd <= yStart || xEnd < xStart) return 0;

  const edgeXs = [2, Math.min(8, w - 1), Math.max(0, w - 9), Math.max(0, w - 3)];
  let fgPixels = 0;
  let totalPixels = 0;

  for (let y = yStart; y < yEnd; y += 2) {
    const rowOff = y * w * 4;
    const rowTransparentEdge = isRowEdgeTransparent(data, rowOff, edgeXs);
    const [bgR, bgG, bgB] = rowTransparentEdge
      ? [0, 0, 0]
      : estimateRowMedianEdgeBackdropRgb(data, w, rowOff, edgeXs);
    for (let x = xStart; x <= xEnd; x += 1) {
      totalPixels += 1;
      const idx = rowOff + x * 4;
      if (data[idx + 3] < 40) continue;
      if (rowTransparentEdge) {
        fgPixels += 1;
        continue;
      }
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      if (dr * dr + dg * dg + db * db > 324) {
        fgPixels += 1;
      }
    }
  }

  return totalPixels > 0 ? fgPixels / totalPixels : 0;
}

export interface TurnaroundSheetGridDecision {
  use3x2Grid: boolean;
  topClusters: HorizontalSpan[];
  botClusters: HorizontalSpan[];
  topHeadClusters: HorizontalSpan[];
  botHeadClusters: HorizontalSpan[];
  topCenterDensity: number;
  botCenterDensity: number;
}

export function evaluateTurnaroundGridDecisionFromStats(params: {
  w: number;
  h: number;
  layout?: string;
  topClusters: HorizontalSpan[];
  botClusters: HorizontalSpan[];
  topHeadClusters: HorizontalSpan[];
  botHeadClusters: HorizontalSpan[];
  topCenterDensity: number;
  botCenterDensity: number;
}): boolean {
  const {
    w,
    h,
    layout,
    topClusters,
    botClusters,
    topHeadClusters,
    botHeadClusters,
    topCenterDensity,
    botCenterDensity,
  } = params;

  const isExplicit2x2 = layout === 'turnaround_2x2' || w < 256 || h < 256;
  const isHorizontal1x6Strip = !isExplicit2x2 && w / h >= 3.15;
  const isHorizontal1x4Strip = !isHorizontal1x6Strip && w / h >= 2.15;
  if (isExplicit2x2 || isHorizontal1x6Strip || isHorizontal1x4Strip) {
    return false;
  }

  const hasThreeOrMoreClusters =
    topClusters.length >= 3 ||
    botClusters.length >= 3 ||
    topHeadClusters.length >= 3 ||
    botHeadClusters.length >= 3;
  const hasCenterSubjectMass = topCenterDensity >= 0.035 || botCenterDensity >= 0.035;
  const strictlyConfirmed2x2 =
    topClusters.length > 0 &&
    botClusters.length > 0 &&
    topClusters.length <= 2 &&
    botClusters.length <= 2 &&
    topHeadClusters.length <= 2 &&
    botHeadClusters.length <= 2 &&
    !hasCenterSubjectMass;

  if (layout === 'turnaround_3x2') {
    // Default to 3x2 unless BOTH full-row AND head-band clusters strictly confirm <= 2 subjects
    // in BOTH rows AND no subject mass exists near the central 0.50w column!
    return !strictlyConfirmed2x2;
  }

  if (hasThreeOrMoreClusters) {
    return true;
  }
  if (strictlyConfirmed2x2) {
    return false;
  }
  return hasCenterSubjectMass || w / h >= 1.15;
}

/**
 * Scans `[0.34h .. 0.66h]` for the horizontal background valley separating Row 1 (`0°, 45°, 90°`)
 * and Row 2 (`135°, 180°, 225°`), preventing hardcoded `h / 2` from decapitating tall/shifted Row 2 heads.
 */
export function resolveTurnaroundRowSplitYInBuffer(
  sheetRgba: Uint8ClampedArray,
  w: number,
  h: number
): number {
  const halfH = Math.floor(h / 2);
  if (w < 64 || h < 64 || sheetRgba.length < w * h * 4) return halfH;

  const yMin = Math.max(12, Math.floor(h * 0.34));
  const yMax = Math.min(h - 13, Math.floor(h * 0.66));
  if (yMax <= yMin) return halfH;

  const xMin = Math.max(2, Math.floor(w * 0.04));
  const xMax = Math.min(w - 3, Math.ceil(w * 0.96));
  const sampleWidth = Math.max(1, xMax - xMin + 1);
  const edgeXs = [2, Math.min(8, w - 1), Math.max(0, w - 9), Math.max(0, w - 3)];
  const rowDensities = new Float32Array(h);

  for (let y = yMin; y <= yMax; y += 1) {
    const rowOff = y * w * 4;
    const rowTransparentEdge = isRowEdgeTransparent(sheetRgba, rowOff, edgeXs);
    const [bgR, bgG, bgB] = rowTransparentEdge
      ? [0, 0, 0]
      : estimateRowMedianEdgeBackdropRgb(sheetRgba, w, rowOff, edgeXs);
    let fg = 0;
    for (let x = xMin; x <= xMax; x += 2) {
      const idx = rowOff + x * 4;
      if (sheetRgba[idx + 3] < 40) continue;
      if (rowTransparentEdge) {
        fg += 2;
        continue;
      }
      const dr = sheetRgba[idx] - bgR;
      const dg = sheetRgba[idx + 1] - bgG;
      const db = sheetRgba[idx + 2] - bgB;
      if (dr * dr + dg * dg + db * db > 324) {
        fg += 2;
      }
    }
    rowDensities[y] = Math.min(1, fg / sampleWidth);
  }

  let bestValleyCenter = -1;
  let bestValleyScore = -Infinity;
  let curStart = -1;
  for (let y = yMin; y <= yMax + 1; y += 1) {
    const isEmptyRow = y <= yMax && rowDensities[y] <= 0.014;
    if (isEmptyRow) {
      if (curStart === -1) curStart = y;
    } else if (curStart !== -1) {
      const len = y - curStart;
      if (len >= 2) {
        const mid = (curStart + (y - 1)) * 0.5;
        const centerDistPenalty = Math.abs(mid - halfH) * 0.15;
        const score = len - centerDistPenalty;
        if (score > bestValleyScore) {
          bestValleyScore = score;
          bestValleyCenter = Math.round(mid);
        }
      }
      curStart = -1;
    }
  }

  if (bestValleyCenter >= yMin && bestValleyCenter <= yMax) {
    return bestValleyCenter;
  }

  let minRowY = halfH;
  let minScore = Infinity;
  for (let y = yMin + 1; y < yMax; y += 1) {
    const smoothed = (rowDensities[y - 1] + rowDensities[y] + rowDensities[y + 1]) / 3;
    const score = smoothed + Math.abs(y - halfH) * 0.0002;
    if (score < minScore) {
      minScore = score;
      minRowY = y;
    }
  }
  return minRowY;
}

export function resolveTurnaroundSheetGridDecisionInBuffer(
  sheetRgba: Uint8ClampedArray,
  w: number,
  h: number,
  options?: { layout?: string }
): TurnaroundSheetGridDecision {
  const splitY = resolveTurnaroundRowSplitYInBuffer(sheetRgba, w, h);
  const botH = h - splitY;
  const isExplicit2x2 = options?.layout === 'turnaround_2x2' || w < 256 || h < 256;
  const isHorizontalStrip = !isExplicit2x2 && w / h >= 2.15;

  let topClusters: HorizontalSpan[] = [];
  let botClusters: HorizontalSpan[] = [];
  let topHeadClusters: HorizontalSpan[] = [];
  let botHeadClusters: HorizontalSpan[] = [];
  let topCenterDensity = 0;
  let botCenterDensity = 0;

  if (!isExplicit2x2 && !isHorizontalStrip && sheetRgba.length >= w * h * 4) {
    const topData = sheetRgba.subarray(0, splitY * w * 4);
    const botData = sheetRgba.subarray(splitY * w * 4, h * w * 4);
    topClusters = detectRowSubjectClustersInBuffer(topData, w, splitY);
    botClusters = detectRowSubjectClustersInBuffer(botData, w, botH);
    topHeadClusters = detectRowHeadClustersInBuffer(topData, w, splitY);
    botHeadClusters = detectRowHeadClustersInBuffer(botData, w, botH);
    topCenterDensity = measureRowCenterForegroundDensityInBuffer(topData, w, splitY);
    botCenterDensity = measureRowCenterForegroundDensityInBuffer(botData, w, botH);
  }

  const use3x2Grid = evaluateTurnaroundGridDecisionFromStats({
    w,
    h,
    layout: options?.layout,
    topClusters,
    botClusters,
    topHeadClusters,
    botHeadClusters,
    topCenterDensity,
    botCenterDensity,
  });

  return {
    use3x2Grid,
    topClusters,
    botClusters,
    topHeadClusters,
    botHeadClusters,
    topCenterDensity,
    botCenterDensity,
  };
}

export function resolveThreeColumnCropSpans(
  clusters: HorizontalSpan[],
  headClusters: HorizontalSpan[],
  w: number
): [HorizontalSpan, HorizontalSpan, HorizontalSpan] {
  if (clusters.length === 3) {
    const m01 = Math.round((clusters[0].x1 + clusters[1].x0) * 0.5);
    const m12 = Math.round((clusters[1].x1 + clusters[2].x0) * 0.5);
    return [
      { x0: 2, x1: Math.max(18, m01 - 1) },
      { x0: m01 + 1, x1: Math.max(m01 + 17, m12 - 1) },
      { x0: m12 + 1, x1: Math.max(m12 + 17, w - 3) },
    ];
  }
  if (headClusters.length === 3) {
    // Coats/sleeves touched at mid-body bridging full-row clusters into 2, so split at head-band midpoints!
    const m01 = Math.round((headClusters[0].x1 + headClusters[1].x0) * 0.5);
    const m12 = Math.round((headClusters[1].x1 + headClusters[2].x0) * 0.5);
    return [
      { x0: 2, x1: Math.max(18, m01 - 1) },
      { x0: m01 + 1, x1: Math.max(m01 + 17, m12 - 1) },
      { x0: m12 + 1, x1: Math.max(m12 + 17, w - 3) },
    ];
  }
  if (clusters.length === 4) {
    // Safeguard if an image model draws 4 columns x 2 rows instead of 3x2: pick columns 0, 1, 3 cleanly
    const m01 = Math.round((clusters[0].x1 + clusters[1].x0) * 0.5);
    const m12 = Math.round((clusters[1].x1 + clusters[2].x0) * 0.5);
    const m23 = Math.round((clusters[2].x1 + clusters[3].x0) * 0.5);
    return [
      { x0: 2, x1: Math.max(18, m01 - 1) },
      { x0: m01 + 1, x1: Math.max(m01 + 17, m12 - 1) },
      { x0: m23 + 1, x1: Math.max(m23 + 17, w - 3) },
    ];
  }
  const colW = Math.floor(w / 3);
  const trimX = Math.max(2, Math.round(colW * 0.018));
  return [
    { x0: trimX, x1: colW - trimX },
    { x0: colW + trimX, x1: colW * 2 - trimX },
    { x0: colW * 2 + trimX, x1: w - trimX },
  ];
}

export function resolveFourColumnCropSpans(
  clusters: HorizontalSpan[],
  headClusters: HorizontalSpan[],
  w: number
): [HorizontalSpan, HorizontalSpan, HorizontalSpan, HorizontalSpan] {
  if (clusters.length === 4) {
    const m01 = Math.round((clusters[0].x1 + clusters[1].x0) * 0.5);
    const m12 = Math.round((clusters[1].x1 + clusters[2].x0) * 0.5);
    const m23 = Math.round((clusters[2].x1 + clusters[3].x0) * 0.5);
    return [
      { x0: 2, x1: Math.max(18, m01 - 1) },
      { x0: m01 + 1, x1: Math.max(m01 + 17, m12 - 1) },
      { x0: m12 + 1, x1: Math.max(m12 + 17, m23 - 1) },
      { x0: m23 + 1, x1: Math.max(m23 + 17, w - 3) },
    ];
  }
  if (headClusters.length === 4) {
    const m01 = Math.round((headClusters[0].x1 + headClusters[1].x0) * 0.5);
    const m12 = Math.round((headClusters[1].x1 + headClusters[2].x0) * 0.5);
    const m23 = Math.round((headClusters[2].x1 + headClusters[3].x0) * 0.5);
    return [
      { x0: 2, x1: Math.max(18, m01 - 1) },
      { x0: m01 + 1, x1: Math.max(m01 + 17, m12 - 1) },
      { x0: m12 + 1, x1: Math.max(m12 + 17, m23 - 1) },
      { x0: m23 + 1, x1: Math.max(m23 + 17, w - 3) },
    ];
  }
  const colW = Math.floor(w / 4);
  const trimX = Math.max(2, Math.round(colW * 0.015));
  return [
    { x0: trimX, x1: colW - trimX },
    { x0: colW + trimX, x1: colW * 2 - trimX },
    { x0: colW * 2 + trimX, x1: colW * 3 - trimX },
    { x0: colW * 3 + trimX, x1: w - trimX },
  ];
}
