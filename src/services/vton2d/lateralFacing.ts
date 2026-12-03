/**
 * vton2d/lateralFacing.ts — Lateral facing-direction detection, mirrored pair swap and orientation QC.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { TURNAROUND_ANGLES } from './turnaroundAngles.ts';
import type { TurnaroundAngleDeg } from './types.ts';

/**
 * Pure buffer implementation of lateral/oblique (`45°`, `90°`, `135°`, `225°`) gaze & foot facing
 * direction detection:
 * 1) Primary signal: lower-shin/ankle vs shoe-sole toe overhang & centroid shift.
 * 2) Secondary signal (when coats/dresses or symmetric stance obscure ankle overhang): head facial/ear
 *    skin centroid vs darker hair mass, using adaptive head-luminance contrast so warm brown/auburn
 *    hair never masquerades as facial skin.
 */
export function detectLateralFacingDirectionInBuffer(
  data: Uint8ClampedArray,
  cw: number,
  ch: number
): 'left' | 'right' | 'neutral' {
  if (cw < 120 || ch < 120) return 'neutral';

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
  if (fgPixels < 64 || maxY < minY) return 'neutral';

  const fgH = maxY - minY + 1;
  const fgW = maxX - minX + 1;
  if (fgH < 96 || fgW < 24) return 'neutral';

  const ankleY0 = Math.max(minY, maxY - Math.round(fgH * 0.21));
  const ankleY1 = Math.max(ankleY0, maxY - Math.round(fgH * 0.105));
  const footY0 = Math.max(ankleY1 + 1, maxY - Math.round(fgH * 0.072));
  const footY1 = maxY;

  let ankleMinX = cw;
  let ankleMaxX = -1;
  let ankleSumX = 0;
  let ankleCount = 0;

  for (let y = ankleY0; y <= ankleY1; y += 1) {
    const row = y * cw * 4;
    for (let x = minX; x <= maxX; x += 1) {
      if (data[row + x * 4 + 3] >= 120) {
        if (x < ankleMinX) ankleMinX = x;
        if (x > ankleMaxX) ankleMaxX = x;
        ankleSumX += x;
        ankleCount += 1;
      }
    }
  }

  let footMinX = cw;
  let footMaxX = -1;
  let footSumX = 0;
  let footCount = 0;

  for (let y = footY0; y <= footY1; y += 1) {
    const row = y * cw * 4;
    for (let x = minX; x <= maxX; x += 1) {
      if (data[row + x * 4 + 3] >= 120) {
        if (x < footMinX) footMinX = x;
        if (x > footMaxX) footMaxX = x;
        footSumX += x;
        footCount += 1;
      }
    }
  }

  if (ankleCount >= 16 && footCount >= 16 && ankleMaxX >= ankleMinX && footMaxX >= footMinX) {
    const ankleMeanX = ankleSumX / ankleCount;
    const footMeanX = footSumX / footCount;
    const leftToeOverhang = ankleMinX - footMinX;
    const rightToeOverhang = footMaxX - ankleMaxX;
    const overhangDiff = rightToeOverhang - leftToeOverhang;
    const meanShift = footMeanX - ankleMeanX;

    const minOverhangPx = Math.max(3, fgW * 0.028);
    const minMeanShiftPx = Math.max(1.5, fgW * 0.012);

    if (overhangDiff < -minOverhangPx && meanShift < -minMeanShiftPx) {
      return 'left';
    }
    if (overhangDiff > minOverhangPx && meanShift > minMeanShiftPx) {
      return 'right';
    }
  }

  // Fallback for long coats/dresses or compact stances: head facial/ear skin vs hair mass
  const headY0 = Math.min(maxY, minY + Math.round(fgH * 0.035));
  const headY1 = Math.min(maxY, minY + Math.round(fgH * 0.135));
  let headMinX = cw;
  let headMaxX = -1;
  let headLumSum = 0;
  let headMaxLum = 0;
  let headOpaqueCount = 0;

  for (let y = headY0; y <= headY1; y += 1) {
    const row = y * cw * 4;
    for (let x = minX; x <= maxX; x += 1) {
      const idx = row + x * 4;
      if (data[idx + 3] < 150) continue;
      if (x < headMinX) headMinX = x;
      if (x > headMaxX) headMaxX = x;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      headLumSum += lum;
      if (lum > headMaxLum) headMaxLum = lum;
      headOpaqueCount += 1;
    }
  }

  const headW = headMaxX - headMinX + 1;
  if (headOpaqueCount >= 24 && headW >= 14) {
    const headMeanLum = headLumSum / headOpaqueCount;
    const minSkinLum =
      headMaxLum >= 140 ? Math.max(122, headMeanLum + 10) : Math.max(48, headMeanLum + 5);

    let skinSumX = 0;
    let skinCount = 0;
    for (let y = headY0; y <= headY1; y += 1) {
      const row = y * cw * 4;
      for (let x = headMinX; x <= headMaxX; x += 1) {
        const idx = row + x * 4;
        if (data[idx + 3] < 150) continue;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum >= minSkinLum && r > g + 6 && g >= b - 2 && r - b >= 12) {
          skinSumX += x;
          skinCount += 1;
        }
      }
    }

    if (skinCount >= 12) {
      const headMidX = (headMinX + headMaxX) * 0.5;
      const skinOffset = skinSumX / skinCount - headMidX;
      const minSkinShift = Math.max(2.2, headW * 0.065);
      if (skinOffset < -minSkinShift) return 'left';
      if (skinOffset > minSkinShift) return 'right';
    }
  }

  return 'neutral';
}

export function detectLateralCanvasFacingDirection(
  canvas: HTMLCanvasElement
): 'left' | 'right' | 'neutral' {
  const cw = canvas.width;
  const ch = canvas.height;
  if (cw < 120 || ch < 120) return 'neutral';
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 'neutral';
  try {
    const data = ctx.getImageData(0, 0, cw, ch).data;
    return detectLateralFacingDirectionInBuffer(data, cw, ch);
  } catch {
    return 'neutral';
  }
}

export type LateralFacingDirection = 'left' | 'right' | 'neutral';

export interface SlicedTurnaroundQcResult {
  passedAngles: TurnaroundAngleDeg[];
  failedAngles: TurnaroundAngleDeg[];
  reasonsByAngle: Partial<Record<TurnaroundAngleDeg, string>>;
}

/**
 * Returns true when a mirrored pair of turnaround slices (e.g. `135°` right-rear vs `225°` left-rear,
 * or `45°` front-right vs `315°` front-left) were placed in each other's slots by the generator.
 * Swapping the two whole slices (instead of horizontally flipping) preserves asymmetric bag handedness
 * 100% because both members of each pair carry the bag on the exact same viewer screen side.
 */
export function shouldSwapMirroredAnglePair(
  rightSlotDetectedDir: LateralFacingDirection,
  leftSlotDetectedDir: LateralFacingDirection
): boolean {
  return rightSlotDetectedDir === 'left' && leftSlotDetectedDir === 'right';
}

export interface LocalTurnaroundRecoveryPlan {
  swaps: Array<[TurnaroundAngleDeg, TurnaroundAngleDeg]>;
  mirrorCopies: Array<{ targetAngle: TurnaroundAngleDeg; sourceAngle: TurnaroundAngleDeg }>;
  flipInPlace: TurnaroundAngleDeg[];
}

const MIRRORED_LATERAL_PAIRS: ReadonlyArray<readonly [TurnaroundAngleDeg, TurnaroundAngleDeg]> = [
  [45, 315],
  [90, 270],
  [135, 225],
];

/**
 * Pure $0 local directional safety-net planner for sliced 8-angle turnaround sheets.
 * - For all outfits (including bags): swaps `[135, 225]` or `[45, 315]` when they land in each
 *   other's slots (preserving anatomical bag side).
 * - For bag-free symmetric outfits (`!hasEquippedBag`): also swaps `[90, 270]` on full-row flip,
 *   horizontally mirrors a verified twin into a duplicated/ambiguous opposite slot (e.g. both 135°
 *   and 225° facing right -> mirror 135° into 225°), or flips an inverted slice in place.
 */
export function planLocalTurnaroundDirectionalRecovery(
  directionsByAngle: Partial<Record<TurnaroundAngleDeg, LateralFacingDirection>>,
  options?: { hasEquippedBag?: boolean }
): LocalTurnaroundRecoveryPlan {
  const hasEquippedBag = Boolean(options?.hasEquippedBag);
  const dirs: Partial<Record<TurnaroundAngleDeg, LateralFacingDirection>> = {
    ...directionsByAngle,
  };
  const swaps: Array<[TurnaroundAngleDeg, TurnaroundAngleDeg]> = [];
  const mirrorCopies: Array<{ targetAngle: TurnaroundAngleDeg; sourceAngle: TurnaroundAngleDeg }> =
    [];
  const flipInPlace: TurnaroundAngleDeg[] = [];

  for (const [rightAngle, leftAngle] of MIRRORED_LATERAL_PAIRS) {
    const rightDir = dirs[rightAngle];
    const leftDir = dirs[leftAngle];
    if (!rightDir || !leftDir) continue;

    // 1) Whole-slice swap when pair is transposed (90°<->270° only when bag-free because side occlusion differs)
    const pairSwapSafe = !hasEquippedBag || (rightAngle !== 90 && leftAngle !== 270);
    if (pairSwapSafe && shouldSwapMirroredAnglePair(rightDir, leftDir)) {
      swaps.push([rightAngle, leftAngle]);
      dirs[rightAngle] = leftDir;
      dirs[leftAngle] = rightDir;
      continue;
    }

    if (hasEquippedBag) continue;

    // 2) Symmetric $0 mirror recovery when one side is verified and its twin faces the same/neutral side
    if (rightDir === 'right' && leftDir !== 'left') {
      mirrorCopies.push({ targetAngle: leftAngle, sourceAngle: rightAngle });
      dirs[leftAngle] = 'left';
    } else if (leftDir === 'left' && rightDir !== 'right') {
      mirrorCopies.push({ targetAngle: rightAngle, sourceAngle: leftAngle });
      dirs[rightAngle] = 'right';
    } else {
      // 3) Fallback single-slice horizontal flip when both are inverted or neutral
      if (rightDir === 'left') {
        flipInPlace.push(rightAngle);
        dirs[rightAngle] = 'right';
      }
      if (leftDir === 'right') {
        flipInPlace.push(leftAngle);
        dirs[leftAngle] = 'left';
      }
    }
  }

  return { swaps, mirrorCopies, flipInPlace };
}

/**
 * Deterministic $0 orientation QC for sliced 8-angle turnaround sheets and repaired single angles.
 * Blocks inverted or duplicated rear-quarter / profile views (especially 135° vs 225°) from being
 * displayed to the user until verified or repaired.
 */
export function evaluateSlicedTurnaroundOrientationQc(
  directionsByAngle: Partial<Record<TurnaroundAngleDeg, LateralFacingDirection>>,
  availableAngles: readonly TurnaroundAngleDeg[] = TURNAROUND_ANGLES
): SlicedTurnaroundQcResult {
  const passedAngles: TurnaroundAngleDeg[] = [];
  const failedAngles: TurnaroundAngleDeg[] = [];
  const reasonsByAngle: Partial<Record<TurnaroundAngleDeg, string>> = {};

  const dir135 = directionsByAngle[135];
  const dir225 = directionsByAngle[225];
  const hasRearQuarterDuplicate =
    Boolean(dir135 && dir225 && dir135 !== 'neutral' && dir135 === dir225);

  for (const angle of availableAngles) {
    if (angle === 0 || angle === 180) {
      passedAngles.push(angle);
      continue;
    }
    const dir = directionsByAngle[angle] ?? 'neutral';
    const expectsRight = angle === 45 || angle === 90 || angle === 135;
    const expectsLeft = angle === 225 || angle === 270 || angle === 315;

    if (expectsRight && dir === 'left') {
      failedAngles.push(angle);
      reasonsByAngle[angle] =
        angle === 135 && hasRearQuarterDuplicate
          ? 'rear_quarter_duplicate_facing_left'
          : 'facing_opposite_left';
      continue;
    }
    if (expectsLeft && dir === 'right') {
      failedAngles.push(angle);
      reasonsByAngle[angle] =
        angle === 225 && hasRearQuarterDuplicate
          ? 'rear_quarter_duplicate_facing_right'
          : 'facing_opposite_right';
      continue;
    }
    passedAngles.push(angle);
  }

  return { passedAngles, failedAngles, reasonsByAngle };
}

export async function detectDataUrlLateralFacingDirection(
  dataUrl: string
): Promise<LateralFacingDirection> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !dataUrl) {
    return 'neutral';
  }
  return new Promise<LateralFacingDirection>((resolve) => {
    const img = new Image();
    if (!dataUrl.startsWith('data:') && !dataUrl.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w < 16 || h < 16) {
          resolve('neutral');
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve('neutral');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const dir = detectLateralCanvasFacingDirection(canvas);
        canvas.width = 0;
        canvas.height = 0;
        resolve(dir);
      } catch {
        resolve('neutral');
      }
    };
    img.onerror = () => resolve('neutral');
    img.src = dataUrl;
  });
}
