/**
 * vton2d/stageGeometry.ts — Canonical stature ratios and mannequin scale / floor placement math.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { computeHeightAwareStageFraming } from '../../utils/stageFramingEngine.ts';
import { clamp } from './primitives.ts';

export const CANONICAL_HUMAN_STATURE_RATIO = 0.79;

export const CANONICAL_FLOOR_BASELINE_RATIO = 0.955;

export const CANONICAL_PORTRAIT_ASPECT_RATIO = 0.75;

/**
 * Computes the ideal device-adaptive base display scale for `1.0x` zoom so the mannequin fills
 * ~80–84% of the stage height comfortably on narrow portrait phones, foldables, tablets, and desktops
 * without width-choking `1:1` quadrant slices or clipping head/umbrellas/shoes.
 */
export function computeIdealDeviceMannequinScale(params?: {
  stageWidth?: number;
  stageHeight?: number;
  imageAspectRatio?: number;
}): number {
  const sw = Number(params?.stageWidth) || 0;
  const sh = Number(params?.stageHeight) || 0;
  if (sw < 120 || sh < 160) {
    return 1.22;
  }
  const isCompact = sw <= 1060;
  const topPad = isCompact ? 58 : 62;
  const bottomPad = isCompact ? 68 : 72;
  const sidePad = isCompact ? 8 : 12;
  const availW = Math.max(120, sw - sidePad * 2);
  const availH = Math.max(160, sh - topPad - bottomPad);
  const rawAspect = Number(params?.imageAspectRatio);
  const imgAspect =
    Number.isFinite(rawAspect) && rawAspect > 0.25 ? clamp(rawAspect, 0.45, 1.45) : 0.74;

  const renderedBoxH = Math.min(availH, availW / imgAspect);
  const effectiveTargetH = sh - (topPad + bottomPad) * 0.64;
  const widthChokeCompensation =
    renderedBoxH < availH
      ? Math.max(availH, effectiveTargetH) / Math.max(1, renderedBoxH)
      : 1;
  const stageAspect = sw / sh;
  const presenceBoost = stageAspect < 0.85 ? 1.235 : stageAspect < 1.25 ? 1.205 : 1.19;

  const renderedBoxW = renderedBoxH * imgAspect;
  const maxHorizontalScale = (sw * 0.95) / Math.max(1, renderedBoxW * 0.58);
  const rawIdeal = widthChokeCompensation * presenceBoost;
  return Math.round(clamp(Math.min(rawIdeal, maxHorizontalScale), 1.18, 1.58) * 1000) / 1000;
}

export interface MannequinFloorPlacement {
  effectiveBaseScale: number;
  soleTransformOrigin: string;
  soleStageTopPct: number;
  topRatio: number;
  bottomRatio: number;
  renderedContentW: number | null;
  renderedContentH: number | null;
}

/**
 * Computes sole-locked transform origin, stage floor contact percentage, and height-linked
 * architectural framing scale so characters inhabit the wide-angle environment proportionally
 * (~62.5% at 150cm, ~70% at 172cm, ~78.5% at 198cm) and stay pinned at 0px to the Three.js floor shadow.
 */
export function computeMannequinFloorPlacement(params?: {
  stageWidth?: number;
  stageHeight?: number;
  imageAspectRatio?: number;
  topRatio?: number | null;
  bottomRatio?: number | null;
  heightCm?: number | null;
}): MannequinFloorPlacement {
  const sw = Number(params?.stageWidth) || 0;
  const sh = Number(params?.stageHeight) || 0;
  const rawTopRatio =
    typeof params?.topRatio === 'number' && Number.isFinite(params.topRatio)
      ? params.topRatio
      : NaN;
  const rawBottomRatio =
    typeof params?.bottomRatio === 'number' && Number.isFinite(params.bottomRatio)
      ? params.bottomRatio
      : NaN;
  const soleFrac =
    Number.isFinite(rawBottomRatio) && rawBottomRatio > 0.4
      ? clamp(rawBottomRatio, 0.84, 0.995)
      : CANONICAL_FLOOR_BASELINE_RATIO;
  const topFrac =
    Number.isFinite(rawTopRatio) && rawTopRatio >= 0
      ? clamp(rawTopRatio, 0.005, 0.45)
      : Math.max(0.04, CANONICAL_FLOOR_BASELINE_RATIO - CANONICAL_HUMAN_STATURE_RATIO);
  const effectiveSoleFrac = Math.max(soleFrac, topFrac + 0.15);

  const framing = computeHeightAwareStageFraming({
    heightCm: params?.heightCm ?? 172,
    stageWidth: sw,
    stageHeight: sh,
  });

  if (sw < 120 || sh < 160) {
    return {
      effectiveBaseScale: 0.96,
      soleTransformOrigin: `50% ${(effectiveSoleFrac * 100).toFixed(2)}%`,
      soleStageTopPct: Math.round((85.5 + framing.heightDeltaNorm * 1.1) * 100) / 100,
      topRatio: topFrac,
      bottomRatio: effectiveSoleFrac,
      renderedContentW: null,
      renderedContentH: null,
    };
  }

  const isCompact = sw <= 595;
  const topPad = isCompact ? 54 : 56;
  const bottomPad = 66;
  const sidePad = isCompact ? 10 : 12;
  const availW = Math.max(120, sw - sidePad * 2);
  const availH = Math.max(160, sh - topPad - bottomPad);
  const rawAspect = Number(params?.imageAspectRatio);
  const imgAspect =
    Number.isFinite(rawAspect) && rawAspect > 0.25 ? clamp(rawAspect, 0.45, 1.45) : 0.74;

  const renderedContentH = Math.min(availH, availW / imgAspect);
  const renderedContentW = renderedContentH * imgAspect;
  const soleOffsetFromBottomPx = (1 - effectiveSoleFrac) * renderedContentH;
  const originYPct = clamp(effectiveSoleFrac * 100, 75, 99.5);
  const soleStageY = sh - bottomPad - soleOffsetFromBottomPx;
  const soleStageTopPct =
    Math.round(clamp((soleStageY / Math.max(1, sh)) * 100, 72, 96) * 100) / 100;

  // Architectural height-linked target stature (~55–57% of stage height at 172–177cm)
  const aboveSolePx = Math.max(24, (effectiveSoleFrac - topFrac) * renderedContentH);
  const targetCharacterPx = sh * framing.targetCharacterHeightFraction;
  const heightDrivenScale = targetCharacterPx / aboveSolePx;

  const minSafeHeadY = Math.max(54, topPad + 2);
  const availAboveSole = Math.max(24, soleStageY - minSafeHeadY);
  const maxHeadSafeScale = availAboveSole / aboveSolePx;
  const maxDomTopSafeScale = Math.max(
    0.72,
    (soleStageY - 6) / Math.max(1, effectiveSoleFrac * renderedContentH)
  );
  const maxBottomSafeScale =
    soleOffsetFromBottomPx > 2 ? (bottomPad - 46 + soleOffsetFromBottomPx) / soleOffsetFromBottomPx : 1.32;
  const maxHorizontalScale = (sw * 0.92) / Math.max(1, renderedContentW * 0.62);
  const effectiveBaseScale =
    Math.round(
      clamp(
        Math.min(
          heightDrivenScale,
          maxHeadSafeScale,
          maxDomTopSafeScale,
          maxBottomSafeScale,
          maxHorizontalScale
        ),
        0.48,
        1.32
      ) * 1000
    ) / 1000;

  return {
    effectiveBaseScale,
    soleTransformOrigin: `50% ${originYPct.toFixed(2)}%`,
    soleStageTopPct,
    topRatio: topFrac,
    bottomRatio: effectiveSoleFrac,
    renderedContentW: Math.round(renderedContentW * 10) / 10,
    renderedContentH: Math.round(renderedContentH * 10) / 10,
  };
}
