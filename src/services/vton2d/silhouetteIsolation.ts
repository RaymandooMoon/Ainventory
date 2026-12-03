/**
 * vton2d/silhouetteIsolation.ts — Touching-twin silhouette splitting and single-subject isolation inside sliced cells.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */

export interface TouchingTwinSplitResult {
  modified: boolean;
  keptSide: 'left' | 'right' | null;
  valleyX: number | null;
  keptBounds: { minX: number; maxX: number } | null;
}

function sampleSliceCornerBackdrop(
  data: Uint8ClampedArray,
  cw: number,
  ch: number
): { alreadyTransparent: boolean; bgR: number; bgG: number; bgB: number } {
  const rSamples: number[] = [];
  const gSamples: number[] = [];
  const bSamples: number[] = [];
  let transparentCornerSamples = 0;
  let totalCornerSamples = 0;
  const patch = Math.max(2, Math.min(8, Math.floor(Math.min(cw, ch) * 0.06)));
  const cornerCoords = [
    [1, 1],
    [cw - patch - 1, 1],
    [1, ch - patch - 1],
    [cw - patch - 1, ch - patch - 1],
  ];
  for (const [cx, cy] of cornerCoords) {
    for (let dy = 0; dy < patch; dy += 2) {
      for (let dx = 0; dx < patch; dx += 2) {
        const idx = ((cy + dy) * cw + (cx + dx)) * 4;
        totalCornerSamples += 1;
        if (data[idx + 3] < 24) {
          transparentCornerSamples += 1;
        } else {
          rSamples.push(data[idx]);
          gSamples.push(data[idx + 1]);
          bSamples.push(data[idx + 2]);
        }
      }
    }
  }
  const alreadyTransparent =
    totalCornerSamples > 0 && transparentCornerSamples / totalCornerSamples >= 0.5;
  rSamples.sort((a, b) => a - b);
  gSamples.sort((a, b) => a - b);
  bSamples.sort((a, b) => a - b);
  const midIdx = Math.floor(rSamples.length / 2);
  return {
    alreadyTransparent,
    bgR: rSamples[midIdx] ?? 148,
    bgG: gSamples[midIdx] ?? 163,
    bgB: bSamples[midIdx] ?? 184,
  };
}

/**
 * Multi-Head / Touching-Twin Seam Splitter:
 * When two adjacent side-by-side figures touch at mid-body sleeves/coats (`mergedWidth > 0.46 * cw`),
 * inspects the upper head-crown band (`subjectTopY .. subjectTopY + 0.22 * subjectHeight`) and
 * lower-leg band (`subjectTopY + 0.68 * subjectHeight .. subjectBottomY`). If 2+ realistic head
 * clusters (`width <= 0.28 * cw` each, ruling out wide overhead umbrellas) are separated by a
 * genuine near-zero vertical valley (`alpha == 0` / pure backdrop through `0..0.18 * subjectHeight`
 * at `valleyX`), computes the minimum-alpha vertical DP seam `x*(y)` (`±1 px/row` within
 * `[valleyX - 0.08*cw, valleyX + 0.08*cw]`) and wipes the secondary twin's side of `x*(y)`.
 */
export function splitTouchingTwinSilhouettesInBuffer(
  data: Uint8ClampedArray,
  cw: number,
  ch: number
): TouchingTwinSplitResult {
  if (cw < 64 || ch < 64 || data.length < cw * ch * 4) {
    return { modified: false, keptSide: null, valleyX: null, keptBounds: null };
  }

  const { alreadyTransparent, bgR, bgG, bgB } = sampleSliceCornerBackdrop(data, cw, ch);

  const isFgPixel = (idx: number): boolean => {
    const a = data[idx + 3];
    if (alreadyTransparent) {
      return a > 32;
    }
    if (a <= 40) return false;
    const diff =
      Math.abs(data[idx] - bgR) +
      Math.abs(data[idx + 1] - bgG) +
      Math.abs(data[idx + 2] - bgB);
    return diff > 36;
  };

  const isPureValleyPixel = (idx: number): boolean => {
    const a = data[idx + 3];
    if (alreadyTransparent) {
      return a === 0;
    }
    if (a === 0) return true;
    const diff =
      Math.abs(data[idx] - bgR) +
      Math.abs(data[idx + 1] - bgG) +
      Math.abs(data[idx + 2] - bgB);
    return diff <= 28;
  };

  const seamForegroundCost = (idx: number): number => {
    const a = data[idx + 3];
    if (alreadyTransparent) {
      return a;
    }
    if (a <= 16) return 0;
    const diff =
      Math.abs(data[idx] - bgR) +
      Math.abs(data[idx + 1] - bgG) +
      Math.abs(data[idx + 2] - bgB);
    return diff <= 28 ? 0 : Math.min(255, diff);
  };

  let subjectTopY = ch;
  let subjectBottomY = -1;
  let subjectMinX = cw;
  let subjectMaxX = -1;
  for (let y = 0; y < ch; y += 1) {
    const rowOff = y * cw;
    for (let x = 0; x < cw; x += 1) {
      if (isFgPixel((rowOff + x) * 4)) {
        if (y < subjectTopY) subjectTopY = y;
        if (y > subjectBottomY) subjectBottomY = y;
        if (x < subjectMinX) subjectMinX = x;
        if (x > subjectMaxX) subjectMaxX = x;
      }
    }
  }

  const subjectHeight = subjectBottomY - subjectTopY + 1;
  const subjectWidth = subjectMaxX - subjectMinX + 1;
  if (
    subjectBottomY < subjectTopY ||
    subjectHeight < ch * 0.34 ||
    subjectWidth <= cw * 0.46
  ) {
    return { modified: false, keptSide: null, valleyX: null, keptBounds: null };
  }

  interface HeadSpan {
    start: number;
    end: number;
    mass: number;
  }

  const legY0 = Math.min(ch - 1, Math.round(subjectTopY + 0.68 * subjectHeight));
  const legY1 = subjectBottomY;
  const minHeadW = Math.max(6, Math.round(cw * 0.06));
  const maxHeadW = Math.ceil(cw * 0.28);
  const headGapBridge = Math.max(2, Math.round(cw * 0.012));
  const minValleyWidth = Math.max(4, Math.round(cw * 0.035));
  const minHeadCenterDist = cw * 0.22;

  let chosenPair: {
    leftHead: HeadSpan;
    rightHead: HeadSpan;
    valleyX: number;
    strictCrownY1: number;
  } | null = null;

  // Check pure 7.5-head cranium/face band (0..0.13*H, strictly above shoulder/coat contact!)
  // first, then fall back to 0..0.22*H if two unequal-height figures touch lower at mid-torso.
  const crownBands: ReadonlyArray<{ bandEndFrac: number; strictZeroFrac: number }> = [
    { bandEndFrac: 0.13, strictZeroFrac: 0.125 },
    { bandEndFrac: 0.22, strictZeroFrac: 0.18 },
  ];

  for (const { bandEndFrac, strictZeroFrac } of crownBands) {
    const headY0 = subjectTopY;
    const headY1 = Math.min(ch - 1, Math.round(subjectTopY + bandEndFrac * subjectHeight));
    const bandStrictCrownY1 = Math.min(
      ch - 1,
      Math.round(subjectTopY + strictZeroFrac * subjectHeight)
    );
    const headRows = Math.max(1, headY1 - headY0 + 1);

    const headDensity = new Float32Array(cw);
    for (let x = 0; x < cw; x += 1) {
      let fg = 0;
      for (let y = headY0; y <= headY1; y += 1) {
        if (isFgPixel((y * cw + x) * 4)) fg += 1;
      }
      headDensity[x] = fg / headRows;
    }

    const rawHeads: HeadSpan[] = [];
    let inHead = false;
    let hStart = 0;
    let hGap = 0;
    for (let x = 0; x < cw; x += 1) {
      if (headDensity[x] > 0.08) {
        if (!inHead) {
          inHead = true;
          hStart = x;
        }
        hGap = 0;
      } else if (inHead) {
        hGap += 1;
        if (hGap > headGapBridge) {
          rawHeads.push({ start: hStart, end: x - hGap, mass: 0 });
          inHead = false;
          hGap = 0;
        }
      }
    }
    if (inHead) {
      rawHeads.push({ start: hStart, end: cw - 1 - hGap, mass: 0 });
    }

    let sawWideCanopy = false;
    for (const hSpan of rawHeads) {
      const wSpan = hSpan.end - hSpan.start + 1;
      // Guard: wide continuous upper canopy (> 0.34 * cw) in top crown band is an overhead rain umbrella!
      if (bandEndFrac <= 0.14 && wSpan > Math.ceil(cw * 0.34)) {
        return { modified: false, keptSide: null, valleyX: null, keptBounds: null };
      }
      if (wSpan > Math.ceil(cw * 0.34)) {
        sawWideCanopy = true;
        break;
      }
      let m = 0;
      for (let x = hSpan.start; x <= hSpan.end; x += 1) {
        m += headDensity[x];
      }
      hSpan.mass = m;
    }
    if (sawWideCanopy) continue;

    const headClusters = rawHeads.filter((hSpan) => {
      const wSpan = hSpan.end - hSpan.start + 1;
      return wSpan >= minHeadW && wSpan <= maxHeadW;
    });
    if (headClusters.length < 2) continue;

    for (let i = 0; i < headClusters.length - 1; i += 1) {
      const leftHead = headClusters[i];
      const rightHead = headClusters[i + 1];
      const leftCenter = (leftHead.start + leftHead.end) * 0.5;
      const rightCenter = (rightHead.start + rightHead.end) * 0.5;
      if (rightCenter - leftCenter < minHeadCenterDist) continue;

      const vStart = leftHead.end + 1;
      const vEnd = rightHead.start - 1;
      if (vEnd - vStart + 1 < minValleyWidth) continue;

      let bestRunStart = -1;
      let bestRunEnd = -1;
      let curStart = -1;
      for (let x = vStart; x <= vEnd; x += 1) {
        if (headDensity[x] <= 0.08) {
          if (curStart < 0) curStart = x;
          if (x - curStart > bestRunEnd - bestRunStart) {
            bestRunStart = curStart;
            bestRunEnd = x;
          }
        } else {
          curStart = -1;
        }
      }
      if (bestRunStart < 0 || bestRunEnd - bestRunStart + 1 < minValleyWidth) continue;

      const midValley = Math.round((bestRunStart + bestRunEnd) * 0.5);
      let cleanValleyX = -1;
      for (let offset = 0; offset <= bestRunEnd - bestRunStart; offset += 1) {
        const candidates =
          offset === 0 ? [midValley] : [midValley - offset, midValley + offset];
        for (const cxCandidate of candidates) {
          if (cxCandidate < bestRunStart || cxCandidate > bestRunEnd) continue;
          let allZeroInCrown = true;
          for (let y = subjectTopY; y <= bandStrictCrownY1; y += 1) {
            if (!isPureValleyPixel((y * cw + cxCandidate) * 4)) {
              allZeroInCrown = false;
              break;
            }
          }
          if (allZeroInCrown) {
            cleanValleyX = cxCandidate;
            break;
          }
        }
        if (cleanValleyX >= 0) break;
      }
      if (cleanValleyX < 0) continue;

      // Confirm both sides also carry lower-leg silhouette mass in [0.68..1.00 * subjectHeight]
      let leftLegPx = 0;
      let rightLegPx = 0;
      const minLegPx = Math.max(8, Math.round((legY1 - legY0 + 1) * 2));
      for (let y = legY0; y <= legY1; y += 1) {
        const rOff = y * cw;
        for (
          let x = Math.max(0, leftHead.start - Math.round(cw * 0.14));
          x < cleanValleyX;
          x += 1
        ) {
          if (isFgPixel((rOff + x) * 4)) leftLegPx += 1;
        }
        for (
          let x = cleanValleyX + 1;
          x <= Math.min(cw - 1, rightHead.end + Math.round(cw * 0.14));
          x += 1
        ) {
          if (isFgPixel((rOff + x) * 4)) rightLegPx += 1;
        }
      }
      if (leftLegPx < minLegPx || rightLegPx < minLegPx) continue;

      chosenPair = {
        leftHead,
        rightHead,
        valleyX: cleanValleyX,
        strictCrownY1: bandStrictCrownY1,
      };
      break;
    }

    if (chosenPair) break;
  }

  if (!chosenPair) {
    return { modified: false, keptSide: null, valleyX: null, keptBounds: null };
  }

  const { leftHead, rightHead, valleyX, strictCrownY1 } = chosenPair;

  // Score primary vs secondary twin using full-height body mass weighted by proximity to slice center
  let leftBodyMass = 0;
  let rightBodyMass = 0;
  for (let y = subjectTopY; y <= subjectBottomY; y += 2) {
    const rOff = y * cw;
    for (let x = 0; x < valleyX; x += 1) {
      if (isFgPixel((rOff + x) * 4)) leftBodyMass += 1;
    }
    for (let x = valleyX + 1; x < cw; x += 1) {
      if (isFgPixel((rOff + x) * 4)) rightBodyMass += 1;
    }
  }
  const leftHeadCenter = (leftHead.start + leftHead.end) * 0.5;
  const rightHeadCenter = (rightHead.start + rightHead.end) * 0.5;
  const leftCenterDistNorm = Math.abs(leftHeadCenter - cw * 0.5) / (cw * 0.5);
  const rightCenterDistNorm = Math.abs(rightHeadCenter - cw * 0.5) / (cw * 0.5);
  const leftScore = leftBodyMass * (1 - 0.42 * leftCenterDistNorm);
  const rightScore = rightBodyMass * (1 - 0.42 * rightCenterDistNorm);
  const keptSide: 'left' | 'right' = leftScore >= rightScore ? 'left' : 'right';

  // Dynamic Programming minimum-alpha vertical seam x*(y) within [valleyX - 0.08*cw, valleyX + 0.08*cw]
  const bandHalf = Math.max(4, Math.round(cw * 0.08));
  const seamMinX = Math.max(1, valleyX - bandHalf);
  const seamMaxX = Math.min(cw - 2, valleyX + bandHalf);
  const bandW = seamMaxX - seamMinX + 1;
  const backtrack = new Int8Array(ch * bandW);
  let prevCost = new Float64Array(bandW);
  let currCost = new Float64Array(bandW);

  for (let bx = 0; bx < bandW; bx += 1) {
    const x = seamMinX + bx;
    prevCost[bx] = seamForegroundCost(x * 4) * 12 + Math.abs(x - valleyX) * 30;
  }

  for (let y = 1; y < ch; y += 1) {
    const rowOff = y * cw;
    const crownTether = y <= strictCrownY1 ? 28 : 1.25;
    for (let bx = 0; bx < bandW; bx += 1) {
      let bestPrevBx = bx;
      let bestPrevVal = prevCost[bx];
      if (bx > 0 && prevCost[bx - 1] + 1.5 < bestPrevVal) {
        bestPrevVal = prevCost[bx - 1] + 1.5;
        bestPrevBx = bx - 1;
      }
      if (bx + 1 < bandW && prevCost[bx + 1] + 1.5 < bestPrevVal) {
        bestPrevVal = prevCost[bx + 1] + 1.5;
        bestPrevBx = bx + 1;
      }
      const x = seamMinX + bx;
      const pxCost =
        seamForegroundCost((rowOff + x) * 4) * 12 + Math.abs(x - valleyX) * crownTether;
      currCost[bx] = bestPrevVal + pxCost;
      backtrack[y * bandW + bx] = bestPrevBx - bx;
    }
    const tmp = prevCost;
    prevCost = currCost;
    currCost = tmp;
  }

  let endBx = 0;
  let minEndCost = prevCost[0];
  for (let bx = 1; bx < bandW; bx += 1) {
    if (prevCost[bx] < minEndCost) {
      minEndCost = prevCost[bx];
      endBx = bx;
    }
  }

  const seamX = new Int32Array(ch);
  let traceBx = endBx;
  for (let y = ch - 1; y >= 0; y -= 1) {
    seamX[y] = seamMinX + traceBx;
    if (y > 0) {
      traceBx += backtrack[y * bandW + traceBx];
    }
  }

  // Zero out RGBA (or restore solid backdrop if pre-cutout) on the secondary twin's side of seamX[y]
  let keptMinX = cw;
  let keptMaxX = -1;
  for (let y = 0; y < ch; y += 1) {
    const rowOff = y * cw;
    const cutX = seamX[y];
    if (keptSide === 'left') {
      for (let x = cutX; x < cw; x += 1) {
        const pIdx = (rowOff + x) * 4;
        if (alreadyTransparent) {
          data[pIdx] = 0;
          data[pIdx + 1] = 0;
          data[pIdx + 2] = 0;
          data[pIdx + 3] = 0;
        } else {
          data[pIdx] = bgR;
          data[pIdx + 1] = bgG;
          data[pIdx + 2] = bgB;
          data[pIdx + 3] = 255;
        }
      }
      for (let x = 0; x < cutX; x += 1) {
        if (isFgPixel((rowOff + x) * 4)) {
          if (x < keptMinX) keptMinX = x;
          if (x > keptMaxX) keptMaxX = x;
        }
      }
    } else {
      for (let x = 0; x <= cutX; x += 1) {
        const pIdx = (rowOff + x) * 4;
        if (alreadyTransparent) {
          data[pIdx] = 0;
          data[pIdx + 1] = 0;
          data[pIdx + 2] = 0;
          data[pIdx + 3] = 0;
        } else {
          data[pIdx] = bgR;
          data[pIdx + 1] = bgG;
          data[pIdx + 2] = bgB;
          data[pIdx + 3] = 255;
        }
      }
      for (let x = cutX + 1; x < cw; x += 1) {
        if (isFgPixel((rowOff + x) * 4)) {
          if (x < keptMinX) keptMinX = x;
          if (x > keptMaxX) keptMaxX = x;
        }
      }
    }
  }

  return {
    modified: true,
    keptSide,
    valleyX,
    keptBounds: keptMaxX >= keptMinX ? { minX: keptMinX, maxX: keptMaxX } : null,
  };
}

/**
 * Pure raster single-subject isolator for VTON turnaround quadrants.
 * Detects if Gemini accidentally rendered 2 side-by-side twin/duplicate models inside a slice
 * (either disconnected OR touching across sleeves/coats via `splitTouchingTwinSilhouettesInBuffer`)
 * and cleanly isolates & centers the single primary figure while preserving RGBA transparency.
 */
export function isolateSingleSubjectInSlice(srcCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const cw = srcCanvas.width;
  const ch = srcCanvas.height;
  if (cw < 80 || ch < 72) return srcCanvas;

  const ctx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return srcCanvas;

  let imgData: ImageData;
  try {
    imgData = ctx.getImageData(0, 0, cw, ch);
  } catch {
    return srcCanvas;
  }
  const data = imgData.data;

  const { alreadyTransparent, bgR, bgG, bgB } = sampleSliceCornerBackdrop(data, cw, ch);

  const yStart = Math.floor(ch * 0.08);
  const yEnd = Math.max(yStart + 1, Math.floor(ch * 0.92));
  const bandH = yEnd - yStart;
  const rawColFg = new Float32Array(cw);

  for (let x = 0; x < cw; x += 1) {
    let fgCount = 0;
    for (let y = yStart; y < yEnd; y += 2) {
      const idx = (y * cw + x) * 4;
      const alpha = data[idx + 3];
      if (alreadyTransparent) {
        if (alpha > 40) fgCount += 1;
      } else if (alpha > 40) {
        const diff =
          Math.abs(data[idx] - bgR) +
          Math.abs(data[idx + 1] - bgG) +
          Math.abs(data[idx + 2] - bgB);
        if (diff > 36) fgCount += 1;
      }
    }
    rawColFg[x] = fgCount / Math.max(1, Math.ceil(bandH / 2));
  }

  // 3-px box smoothing
  const colFg = new Float32Array(cw);
  for (let x = 0; x < cw; x += 1) {
    const prev = rawColFg[Math.max(0, x - 1)];
    const next = rawColFg[Math.min(cw - 1, x + 1)];
    colFg[x] = (prev + rawColFg[x] + next) / 3;
  }

  interface FgRun {
    start: number;
    end: number;
    mass: number;
    peak: number;
  }
  const rawRuns: FgRun[] = [];
  let inRun = false;
  let runStart = 0;
  for (let x = 0; x < cw; x += 1) {
    if (colFg[x] >= 0.055) {
      if (!inRun) {
        inRun = true;
        runStart = x;
      }
    } else if (inRun) {
      rawRuns.push({ start: runStart, end: x - 1, mass: 0, peak: 0 });
      inRun = false;
    }
  }
  if (inRun) {
    rawRuns.push({ start: runStart, end: cw - 1, mass: 0, peak: 0 });
  }
  if (rawRuns.length === 0) return srcCanvas;

  // Merge tiny intra-body gaps (e.g., arm-to-waist space <= 3% of slice width)
  const maxIntraGap = Math.max(2, Math.round(cw * 0.03));
  const merged: FgRun[] = [rawRuns[0]];
  for (let i = 1; i < rawRuns.length; i += 1) {
    const prev = merged[merged.length - 1];
    const cur = rawRuns[i];
    if (cur.start - prev.end <= maxIntraGap) {
      prev.end = cur.end;
    } else {
      merged.push(cur);
    }
  }

  let maxMass = 0;
  for (const run of merged) {
    let mass = 0;
    let peak = 0;
    for (let x = run.start; x <= run.end; x += 1) {
      mass += colFg[x];
      if (colFg[x] > peak) peak = colFg[x];
    }
    run.mass = mass;
    run.peak = peak;
    if (mass > maxMass) maxMass = mass;
  }

  const humanIslands = merged.filter(
    (r) => r.end - r.start + 1 >= cw * 0.1 && r.peak >= 0.16 && r.mass >= maxMass * 0.38
  );
  if (humanIslands.length === 1 && merged.length >= 2) {
    const primary = humanIslands[0];
    let wipedNarrowArtifact = false;
    for (const run of merged) {
      if (run === primary) continue;
      const runW = run.end - run.start + 1;
      const separatedLeft = run.end <= primary.start - 4;
      const separatedRight = run.start >= primary.end + 4;
      if (runW <= Math.max(12, Math.round(cw * 0.055)) && (separatedLeft || separatedRight)) {
        const wipeX0 = Math.max(0, run.start - 1);
        const wipeX1 = Math.min(cw - 1, run.end + 1);
        for (let y = 0; y < ch; y += 1) {
          for (let x = wipeX0; x <= wipeX1; x += 1) {
            const pIdx = (y * cw + x) * 4;
            if (alreadyTransparent) {
              data[pIdx + 3] = 0;
            } else {
              data[pIdx] = bgR;
              data[pIdx + 1] = bgG;
              data[pIdx + 2] = bgB;
              data[pIdx + 3] = 255;
            }
          }
        }
        wipedNarrowArtifact = true;
      }
    }
    if (wipedNarrowArtifact) {
      ctx.putImageData(imgData, 0, 0);
    }
  }

  const tryRecenterTouchingTwinSplit = (): HTMLCanvasElement => {
    const primarySpanW =
      humanIslands.length === 1
        ? humanIslands[0].end - humanIslands[0].start + 1
        : merged[0].end - merged[0].start + 1;
    if (primarySpanW <= cw * 0.46) {
      return srcCanvas;
    }
    const splitRes = splitTouchingTwinSilhouettesInBuffer(data, cw, ch);
    if (!splitRes.modified || !splitRes.keptBounds) {
      return srcCanvas;
    }
    ctx.putImageData(imgData, 0, 0);
    if (typeof document === 'undefined') return srcCanvas;

    const keptW = splitRes.keptBounds.maxX - splitRes.keptBounds.minX + 1;
    const padX = Math.max(6, Math.round(keptW * 0.22));
    const sx = Math.max(0, splitRes.keptBounds.minX - padX);
    const ex = Math.min(cw, splitRes.keptBounds.maxX + 1 + padX);
    const subW = Math.max(16, ex - sx);
    const outW = Math.max(subW, Math.min(cw, Math.round(ch * 0.82)));

    const cleanCanvas = document.createElement('canvas');
    cleanCanvas.width = outW;
    cleanCanvas.height = ch;
    const cleanCtx = cleanCanvas.getContext('2d', { willReadFrequently: true });
    if (!cleanCtx) {
      cleanCanvas.width = 0;
      cleanCanvas.height = 0;
      return srcCanvas;
    }

    try {
      cleanCtx.clearRect(0, 0, outW, ch);
      if (!alreadyTransparent) {
        cleanCtx.fillStyle = `rgb(${bgR}, ${bgG}, ${bgB})`;
        cleanCtx.fillRect(0, 0, outW, ch);
      }
      const dx = Math.round((outW - subW) * 0.5);
      cleanCtx.drawImage(srcCanvas, sx, 0, subW, ch, dx, 0, subW, ch);
      return cleanCanvas;
    } catch {
      cleanCanvas.width = 0;
      cleanCanvas.height = 0;
      return srcCanvas;
    }
  };

  if (humanIslands.length < 2) {
    return tryRecenterTouchingTwinSplit();
  }

  // Verify genuine background valley between adjacent human islands
  let hasTrueSeparation = false;
  for (let i = 0; i < humanIslands.length - 1; i += 1) {
    const gapStart = humanIslands[i].end + 1;
    const gapEnd = humanIslands[i + 1].start - 1;
    if (gapEnd - gapStart + 1 >= Math.max(4, Math.round(cw * 0.035))) {
      let minVal = 1;
      for (let gx = gapStart; gx <= gapEnd; gx += 1) {
        if (colFg[gx] < minVal) minVal = colFg[gx];
      }
      if (minVal <= 0.03) {
        hasTrueSeparation = true;
        break;
      }
    }
  }
  if (!hasTrueSeparation) {
    return tryRecenterTouchingTwinSplit();
  }

  // Pick the primary model closest to center weighted by silhouette mass
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < humanIslands.length; i += 1) {
    const isl = humanIslands[i];
    const center = (isl.start + isl.end) * 0.5;
    const centerDistNorm = Math.abs(center - cw * 0.5) / (cw * 0.5);
    const score = isl.mass * (1 - 0.3 * centerDistNorm);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  const best = humanIslands[bestIdx];
  const minSafeX =
    bestIdx > 0
      ? Math.floor((humanIslands[bestIdx - 1].end + best.start) * 0.5)
      : 0;
  const maxSafeX =
    bestIdx < humanIslands.length - 1
      ? Math.ceil((best.end + 1 + humanIslands[bestIdx + 1].start) * 0.5)
      : cw;

  const islandW = best.end - best.start + 1;
  const padX = Math.max(6, Math.round(islandW * 0.22));
  const sx = Math.max(minSafeX, best.start - padX);
  const ex = Math.min(maxSafeX, best.end + 1 + padX);
  const subW = Math.max(16, ex - sx);
  const outW = Math.max(subW, Math.min(cw, Math.round(ch * 0.82)));

  const cleanCanvas = document.createElement('canvas');
  cleanCanvas.width = outW;
  cleanCanvas.height = ch;
  const cleanCtx = cleanCanvas.getContext('2d', { willReadFrequently: true });
  if (!cleanCtx) {
    cleanCanvas.width = 0;
    cleanCanvas.height = 0;
    return srcCanvas;
  }

  try {
    cleanCtx.clearRect(0, 0, outW, ch);
    if (!alreadyTransparent) {
      cleanCtx.fillStyle = `rgb(${bgR}, ${bgG}, ${bgB})`;
      cleanCtx.fillRect(0, 0, outW, ch);
    }
    const dx = Math.round((outW - subW) * 0.5);
    cleanCtx.drawImage(srcCanvas, sx, 0, subW, ch, dx, 0, subW, ch);
    return cleanCanvas;
  } catch {
    cleanCanvas.width = 0;
    cleanCanvas.height = 0;
    return srcCanvas;
  }
}
