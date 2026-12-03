/**
 * vton2d/layoutGuide.ts — Turnaround 3x2 layout guide silhouettes rendered as data URLs.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { computeBagAssetPlacementBox } from '../vtonQualityControl.ts';
import { CUTOUT_STAGE_BACKDROP_HEX } from '../weatherPromptBuilder.ts';
import { clamp, parseHexToRgbTriplet } from './primitives.ts';
import type { TurnaroundAngleDeg } from './types.ts';

const turnaround3x2GuideMemo = new Map<string, string>();

function drawGuideSilhouetteMannequin(
  ctx: CanvasRenderingContext2D,
  params: {
    cx: number;
    rowTop: number;
    cellW: number;
    cellH: number;
    headTopY: number;
    footSoleY: number;
    bmiScale: number;
    angleDeg: TurnaroundAngleDeg;
    bagCarrySide?: 'left' | 'right' | null;
  }
): void {
  const {
    cx,
    rowTop,
    cellW,
    cellH,
    headTopY,
    footSoleY,
    bmiScale,
    angleDeg,
    bagCarrySide = null,
  } = params;
  const figH = Math.max(120, footSoleY - headTopY);
  const headH = figH / 7.5;

  // Keep silhouettes compactly centered inside the middle 54% of each 448px cell
  // (leaving >= 23% empty solid backdrop gutters on BOTH sides of every cell boundary!)
  const maxAllowedSpan = cellW * 0.54;
  const rawMaxArmSpan = headH * (1.88 * bmiScale + 0.28 + 0.224 * bmiScale);
  const widthCompact = Math.min(0.88, maxAllowedSpan / Math.max(1, rawMaxArmSpan));

  const frontHeadW = headH * 0.72 * Math.max(0.9, widthCompact);
  const frontShoulderW = headH * 1.88 * bmiScale * widthCompact;
  const frontWaistW = headH * 1.32 * bmiScale * widthCompact;
  const frontHipW = headH * 1.54 * bmiScale * widthCompact;

  const neckTopY = headTopY + headH * 0.96;
  const shoulderY = headTopY + headH * 1.32;
  const chestY = headTopY + headH * 2.05;
  const waistY = headTopY + headH * 2.95;
  const crotchY = headTopY + figH * 0.51;
  const kneeY = headTopY + figH * 0.74;
  const ankleY = footSoleY - headH * 0.32;

  ctx.save();
  ctx.beginPath();
  ctx.rect(Math.round(cx - cellW * 0.27), rowTop, Math.round(cellW * 0.54), cellH);
  ctx.clip();

  if (angleDeg === 90) {
    // Narrow pure lateral side-profile silhouette facing screen-right (`->`), 55% of front shoulder width
    const sideTorsoW = frontShoulderW * 0.55;
    const sideHeadW = frontHeadW * 0.88;
    const headCx = cx - headH * 0.03;

    // Cranium
    ctx.beginPath();
    ctx.ellipse(
      headCx,
      headTopY + headH * 0.5,
      sideHeadW * 0.5,
      headH * 0.5,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // Clear rightward nose & chin profile (`->`)
    ctx.beginPath();
    ctx.moveTo(headCx + sideHeadW * 0.36, headTopY + headH * 0.36);
    ctx.lineTo(headCx + sideHeadW * 0.68, headTopY + headH * 0.56);
    ctx.lineTo(headCx + sideHeadW * 0.44, headTopY + headH * 0.66);
    ctx.lineTo(headCx + sideHeadW * 0.46, headTopY + headH * 0.86);
    ctx.lineTo(headCx + sideHeadW * 0.18, headTopY + headH * 0.94);
    ctx.closePath();
    ctx.fill();

    // Upright neck
    const neckW = headH * 0.36 * bmiScale * widthCompact;
    ctx.fillRect(
      Math.round(headCx - neckW * 0.52),
      Math.round(neckTopY),
      Math.round(neckW),
      Math.round(shoulderY - neckTopY + 4)
    );

    // Narrow lateral torso + side-profile arm silhouette
    const backX = cx - sideTorsoW * 0.5;
    const chestFrontX = cx + sideTorsoW * 0.5;
    const waistBackX = cx - sideTorsoW * 0.42;
    const waistFrontX = cx + sideTorsoW * 0.44;
    const hipBackX = cx - sideTorsoW * 0.52;
    const hipFrontX = cx + sideTorsoW * 0.42;

    ctx.beginPath();
    ctx.moveTo(backX + sideTorsoW * 0.12, shoulderY);
    ctx.lineTo(chestFrontX - sideTorsoW * 0.08, shoulderY);
    ctx.lineTo(chestFrontX, chestY);
    ctx.lineTo(waistFrontX, waistY);
    ctx.lineTo(hipFrontX, crotchY);
    ctx.lineTo(hipBackX, crotchY);
    ctx.lineTo(waistBackX, waistY);
    ctx.lineTo(backX, chestY);
    ctx.closePath();
    ctx.fill();

    // Single-file lateral leg column down to ankle
    const thighW = sideTorsoW * 0.68;
    const ankleW = sideTorsoW * 0.42;
    ctx.beginPath();
    ctx.moveTo(cx - thighW * 0.52, crotchY - 2);
    ctx.lineTo(cx + thighW * 0.48, crotchY - 2);
    ctx.lineTo(cx + thighW * 0.42, kneeY);
    ctx.lineTo(cx + ankleW * 0.48, ankleY);
    ctx.lineTo(cx - ankleW * 0.52, ankleY);
    ctx.lineTo(cx - thighW * 0.46, kneeY);
    ctx.closePath();
    ctx.fill();

    // Clear rightward shoe-toe profile (`->`) resting flat on footSoleY
    const heelX = cx - ankleW * 0.58;
    const toeX = cx + headH * 0.62 * widthCompact;
    ctx.beginPath();
    ctx.moveTo(heelX, ankleY - 2);
    ctx.lineTo(cx + ankleW * 0.5, ankleY - 2);
    ctx.lineTo(toeX, footSoleY - headH * 0.11);
    ctx.lineTo(toeX, footSoleY);
    ctx.lineTo(heelX, footSoleY);
    ctx.closePath();
    ctx.fill();

    // Foreground bag silhouette cue at 90° Right Side Profile when left-handed (`bagCarrySide === 'right'`)
    if (bagCarrySide === 'left' || bagCarrySide === 'right') {
      const sidePlacement = computeBagAssetPlacementBox({
        angleDeg: 90,
        handedness: bagCarrySide === 'right' ? 'left' : 'right',
        cx,
        shoulderY,
        waistY,
        shoulderW: sideTorsoW,
        hipW: sideTorsoW,
        headH,
        widthCompact,
      });
      if (sidePlacement.visible && sidePlacement.bagRect) {
        if (sidePlacement.strapRect) {
          ctx.fillRect(
            sidePlacement.strapRect.x,
            sidePlacement.strapRect.y,
            sidePlacement.strapRect.width,
            sidePlacement.strapRect.height
          );
        }
        ctx.fillRect(
          sidePlacement.bagRect.x,
          sidePlacement.bagRect.y,
          sidePlacement.bagRect.width,
          sidePlacement.bagRect.height
        );
      }
    }

    ctx.restore();
    return;
  }

  const isQuarter = angleDeg === 45 || angleDeg === 135 || angleDeg === 225;
  const facingDir = angleDeg === 225 ? -1 : angleDeg === 45 || angleDeg === 135 ? 1 : 0;
  const shoulderW = isQuarter ? frontShoulderW * 0.84 : frontShoulderW;
  const waistW = isQuarter ? frontWaistW * 0.86 : frontWaistW;
  const hipW = isQuarter ? frontHipW * 0.86 : frontHipW;
  const headW = isQuarter ? frontHeadW * 0.88 : frontHeadW;
  const headCenterX = cx + facingDir * headH * 0.04;

  // Head oval
  ctx.beginPath();
  ctx.ellipse(
    headCenterX,
    headTopY + headH * 0.5,
    headW * 0.5,
    headH * 0.5,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();

  // Subtle 3/4 jawline/nose directional cue on 45°; subtle lost-profile cheek/ear cue on 135° / 225°
  if (facingDir !== 0) {
    const jutScale = angleDeg === 45 ? 0.58 : 0.48;
    ctx.beginPath();
    ctx.moveTo(headCenterX + facingDir * headW * 0.35, headTopY + headH * 0.42);
    ctx.lineTo(headCenterX + facingDir * headW * jutScale, headTopY + headH * 0.58);
    ctx.lineTo(headCenterX + facingDir * headW * 0.34, headTopY + headH * 0.82);
    ctx.closePath();
    ctx.fill();
  }

  // Neck
  const neckW = headH * 0.38 * bmiScale * widthCompact;
  ctx.fillRect(
    Math.round(cx - neckW * 0.5),
    Math.round(neckTopY),
    Math.round(neckW),
    Math.round(shoulderY - neckTopY + 4)
  );

  // Torso (shoulder -> waist -> hip)
  ctx.beginPath();
  ctx.moveTo(cx - shoulderW * 0.5, shoulderY);
  ctx.lineTo(cx + shoulderW * 0.5, shoulderY);
  ctx.lineTo(cx + waistW * 0.5, waistY);
  ctx.lineTo(cx + hipW * 0.5, crotchY);
  ctx.lineTo(cx - hipW * 0.5, crotchY);
  ctx.lineTo(cx - waistW * 0.5, waistY);
  ctx.closePath();
  ctx.fill();

  // Left & right arms with clean air gap beside waist
  const armW = headH * 0.28 * bmiScale * widthCompact;
  const wristY = crotchY + headH * 0.25;
  for (const side of [-1, 1] as const) {
    const shX = cx + side * (shoulderW * 0.5 - armW * 0.25);
    const wrX = cx + side * (shoulderW * 0.5 + headH * 0.14 * widthCompact);
    ctx.beginPath();
    ctx.moveTo(shX - armW * 0.5, shoulderY + 2);
    ctx.lineTo(shX + armW * 0.5, shoulderY + 2);
    ctx.lineTo(wrX + armW * 0.4, wristY);
    ctx.lineTo(wrX - armW * 0.4, wristY);
    ctx.closePath();
    ctx.fill();
  }

  // Two full-length 7.5-head adult legs + shoes grounded at footSoleY
  const legOffset = hipW * 0.26;
  const thighW = hipW * 0.38;
  const ankleW = thighW * 0.58;
  for (const side of [-1, 1] as const) {
    const legCx = cx + side * legOffset;
    ctx.beginPath();
    ctx.moveTo(legCx - thighW * 0.5, crotchY - 2);
    ctx.lineTo(legCx + thighW * 0.5, crotchY - 2);
    ctx.lineTo(legCx + ankleW * 0.5, ankleY);
    ctx.lineTo(legCx - ankleW * 0.5, ankleY);
    ctx.closePath();
    ctx.fill();

    const toeShift =
      facingDir !== 0 && side === facingDir
        ? facingDir * headH * 0.26 * widthCompact
        : facingDir * headH * 0.1 * widthCompact;
    ctx.beginPath();
    ctx.moveTo(legCx - ankleW * 0.55, ankleY - 2);
    ctx.lineTo(legCx + ankleW * 0.55, ankleY - 2);
    ctx.lineTo(legCx + ankleW * 0.62 + Math.max(0, toeShift), footSoleY);
    ctx.lineTo(legCx - ankleW * 0.62 + Math.min(0, toeShift), footSoleY);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle anatomical bag placement block computed via `computeBagAssetPlacementBox` (mirrored across `cx` when left-handed)
  if (bagCarrySide === 'left' || bagCarrySide === 'right') {
    const bagPlacement = computeBagAssetPlacementBox({
      angleDeg,
      handedness: bagCarrySide === 'right' ? 'left' : 'right',
      cx,
      shoulderY,
      waistY,
      shoulderW,
      hipW,
      headH,
      widthCompact,
    });
    if (bagPlacement.visible && bagPlacement.bagRect) {
      if (bagPlacement.strapRect) {
        ctx.fillRect(
          bagPlacement.strapRect.x,
          bagPlacement.strapRect.y,
          bagPlacement.strapRect.width,
          bagPlacement.strapRect.height
        );
      }
      ctx.fillRect(
        bagPlacement.bagRect.x,
        bagPlacement.bagRect.y,
        bagPlacement.bagRect.width,
        bagPlacement.bagRect.height
      );
    }
  }

  ctx.restore();
}

/**
 * Builds a `1344x896` (`3:2` landscape) spatial turnaround template filled with `backdropHex`
 * and 6 subtle `±15 RGB` silhouette mannequins (`[0°, 45°, 90°]` on Row 1 and `[135°, 180°, 225°]`
 * on Row 2) compactly centered within the middle `54%` of each `448px` cell (leaving `>= 23%`
 * empty solid backdrop gutters on both sides of every cell boundary), ZERO grid divider lines,
 * shared head-top `11%` & foot-sole `91%` baselines, and `7.5-head` adult proportions.
 */
export function buildTurnaround3x2LayoutGuideDataUrl(params: {
  backdropHex: string;
  heightCm: number;
  weightKg: number;
  bagCarrySide?: 'left' | 'right' | null;
}): string | null {
  if (typeof document === 'undefined') return null;

  const [bgR, bgG, bgB] = parseHexToRgbTriplet(params.backdropHex || CUTOUT_STAGE_BACKDROP_HEX);
  const safeH = clamp(Number(params.heightCm) || 172, 100, 230);
  const safeW = clamp(Number(params.weightKg) || 64, 35, 160);
  const bmi = safeW / (safeH / 100) ** 2;
  const bmiScale = clamp(1 + (bmi - 22.0) * 0.022, 0.86, 1.24);
  const bagTag = params.bagCarrySide || 'none';
  const memoKey = `v13:${bgR},${bgG},${bgB}:${Math.round(bmiScale * 100)}:${bagTag}`;
  const cached = turnaround3x2GuideMemo.get(memoKey);
  if (cached) return cached;

  let canvas: HTMLCanvasElement | null = null;
  try {
    const W = 1344;
    const H = 896;
    const cellW = W / 3;
    const cellH = H / 2;
    canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }

    ctx.fillStyle = `rgb(${bgR}, ${bgG}, ${bgB})`;
    ctx.fillRect(0, 0, W, H);

    // ±15 RGB delta from backdropHex: clear solo-cell guidance for Gemini while still cleanly keyed out by chroma matte
    const rgbDelta = bgR + bgG + bgB < 180 ? 15 : -15;
    const silR = clamp(bgR + rgbDelta, 0, 255);
    const silG = clamp(bgG + rgbDelta, 0, 255);
    const silB = clamp(bgB + rgbDelta, 0, 255);
    ctx.fillStyle = `rgb(${silR}, ${silG}, ${silB})`;

    const gridAngles: TurnaroundAngleDeg[][] = [
      [0, 45, 90],
      [135, 180, 225],
    ];

    for (let row = 0; row < 2; row += 1) {
      const rowTop = row * cellH;
      const headTopY = rowTop + Math.round(cellH * 0.11);
      const footSoleY = rowTop + Math.round(cellH * 0.91);
      for (let col = 0; col < 3; col += 1) {
        const cx = Math.round(col * cellW + cellW * 0.5);
        drawGuideSilhouetteMannequin(ctx, {
          cx,
          rowTop,
          cellW,
          cellH,
          headTopY,
          footSoleY,
          bmiScale,
          angleDeg: gridAngles[row][col],
          bagCarrySide: params.bagCarrySide || null,
        });
      }
    }

    const dataUrl = canvas.toDataURL('image/png');
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      return null;
    }

    if (turnaround3x2GuideMemo.size >= 8) {
      const oldestKey = turnaround3x2GuideMemo.keys().next().value;
      if (oldestKey) turnaround3x2GuideMemo.delete(oldestKey);
    }
    turnaround3x2GuideMemo.set(memoKey, dataUrl);
    return dataUrl;
  } catch {
    return null;
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
