/**
 * Pure, DOM-free 2D Stage Camera, Dynamic Pan Clamping & Two-Finger Pinch Math
 * Shared by `/dev-slice/` (`execSuiteRenderer.ts`) and `/office-studio/` (`OfficeStudioEditorPage.tsx`).
 */

export interface StageCameraState {
  readonly zoom: number;
  readonly focusU: number;
  readonly focusV: number;
}

export interface StageContentBounds {
  readonly stageW: number;
  readonly stageH: number;
  readonly contentWFrac: number;
  readonly contentHFrac: number;
  readonly defaultFocusU: number;
  readonly defaultFocusV: number;
  readonly padX?: number;
  readonly padY?: number;
}

export interface StageRect {
  readonly ox: number;
  readonly oy: number;
  readonly drawW: number;
  readonly drawH: number;
  readonly scale: number;
  readonly baseScale: number;
}

export interface StageParallaxOffset {
  readonly x: number;
  readonly y: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

function sanitizeBounds(bounds: StageContentBounds) {
  const stageW = Number.isFinite(bounds.stageW) && bounds.stageW > 0 ? bounds.stageW : 1344;
  const stageH = Number.isFinite(bounds.stageH) && bounds.stageH > 0 ? bounds.stageH : 756;
  const contentWFrac = clamp(finiteOr(bounds.contentWFrac, 0.7), 0.1, 1.0);
  const contentHFrac = clamp(finiteOr(bounds.contentHFrac, 0.94), 0.1, 1.0);
  const defaultFocusU = clamp(finiteOr(bounds.defaultFocusU, 0.5), 0.05, 0.95);
  const defaultFocusV = clamp(finiteOr(bounds.defaultFocusV, 0.51), 0.05, 0.95);
  const padX = clamp(finiteOr(bounds.padX ?? 0.96, 0.96), 0.1, 1.0);
  const padY = clamp(finiteOr(bounds.padY ?? 0.94, 0.94), 0.1, 1.0);
  return { stageW, stageH, contentWFrac, contentHFrac, defaultFocusU, defaultFocusV, padX, padY };
}

export function computeBaseScale(vpW: number, vpH: number, bounds: StageContentBounds): number {
  const b = sanitizeBounds(bounds);
  if (!Number.isFinite(vpW) || !Number.isFinite(vpH) || vpW <= 0 || vpH <= 0) {
    return 1e-3;
  }
  const scaleX = (vpW * b.padX) / (b.stageW * b.contentWFrac);
  const scaleY = (vpH * b.padY) / (b.stageH * b.contentHFrac);
  return Math.max(1e-4, Math.min(scaleX, scaleY));
}

export function computeStageRect(
  vpW: number,
  vpH: number,
  cam: StageCameraState,
  bounds: StageContentBounds,
  parallaxOffset?: StageParallaxOffset
): StageRect {
  const b = sanitizeBounds(bounds);
  const safeVpW = Number.isFinite(vpW) && vpW > 0 ? vpW : 0;
  const safeVpH = Number.isFinite(vpH) && vpH > 0 ? vpH : 0;
  const baseScale = computeBaseScale(safeVpW, safeVpH, b);
  const safeZoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const scale = baseScale * safeZoom;
  const drawW = b.stageW * scale;
  const drawH = b.stageH * scale;
  const focusU = finiteOr(cam.focusU, b.defaultFocusU);
  const focusV = finiteOr(cam.focusV, b.defaultFocusV);
  const px = parallaxOffset && Number.isFinite(parallaxOffset.x) ? parallaxOffset.x : 0;
  const py = parallaxOffset && Number.isFinite(parallaxOffset.y) ? parallaxOffset.y : 0;
  const ox = safeVpW * 0.5 - focusU * drawW + px;
  const oy = safeVpH * 0.5 - focusV * drawH + py;
  return { ox, oy, drawW, drawH, scale, baseScale };
}

export function clampCameraFocus(
  focusU: number,
  focusV: number,
  vpW: number,
  vpH: number,
  zoom: number,
  bounds: StageContentBounds
): { focusU: number; focusV: number } {
  const b = sanitizeBounds(bounds);
  const rawU = finiteOr(focusU, b.defaultFocusU);
  const rawV = finiteOr(focusV, b.defaultFocusV);
  if (!Number.isFinite(vpW) || !Number.isFinite(vpH) || vpW <= 0 || vpH <= 0) {
    return { focusU: b.defaultFocusU, focusV: b.defaultFocusV };
  }
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const baseScale = computeBaseScale(vpW, vpH, b);
  const drawW = Math.max(1e-3, b.stageW * baseScale * safeZoom);
  const drawH = Math.max(1e-3, b.stageH * baseScale * safeZoom);
  const halfViewU = (vpW * 0.5) / drawW;
  const halfViewV = (vpH * 0.5) / drawH;
  const overscan = safeZoom > 1.02 ? 0.04 : 0;
  const maxOffsetU = Math.max(0, b.contentWFrac * 0.5 + overscan - halfViewU);
  const maxOffsetV = Math.max(0, b.contentHFrac * 0.5 + overscan - halfViewV);
  return {
    focusU: clamp(rawU, Math.max(0.05, b.defaultFocusU - maxOffsetU), Math.min(0.95, b.defaultFocusU + maxOffsetU)),
    focusV: clamp(rawV, Math.max(0.05, b.defaultFocusV - maxOffsetV), Math.min(0.95, b.defaultFocusV + maxOffsetV)),
  };
}

export function computeAnchoredZoom(
  vpW: number,
  vpH: number,
  cam: StageCameraState,
  nextZoom: number,
  anchorX: number,
  anchorY: number,
  bounds: StageContentBounds,
  minZoom: number,
  maxZoom: number,
  parallaxOffset?: StageParallaxOffset
): StageCameraState {
  const b = sanitizeBounds(bounds);
  const safeMin = Number.isFinite(minZoom) && minZoom > 0 ? minZoom : 0.5;
  const safeMax = Number.isFinite(maxZoom) && maxZoom >= safeMin ? maxZoom : Math.max(safeMin, 4);
  const clampedZoom = clamp(finiteOr(nextZoom, finiteOr(cam.zoom, 1)), safeMin, safeMax);
  if (!Number.isFinite(vpW) || !Number.isFinite(vpH) || vpW <= 0 || vpH <= 0) {
    return { zoom: clampedZoom, focusU: b.defaultFocusU, focusV: b.defaultFocusV };
  }

  const prevRect = computeStageRect(vpW, vpH, cam, b, parallaxOffset);
  if (prevRect.drawW <= 1e-3 || prevRect.drawH <= 1e-3) {
    return { zoom: clampedZoom, focusU: b.defaultFocusU, focusV: b.defaultFocusV };
  }

  const safeAnchorX = finiteOr(anchorX, vpW * 0.5);
  const safeAnchorY = finiteOr(anchorY, vpH * 0.5);
  const worldU = (safeAnchorX - prevRect.ox) / prevRect.drawW;
  const worldV = (safeAnchorY - prevRect.oy) / prevRect.drawH;

  const nextScale = prevRect.baseScale * clampedZoom;
  const nextDrawW = Math.max(1e-3, b.stageW * nextScale);
  const nextDrawH = Math.max(1e-3, b.stageH * nextScale);
  const px = parallaxOffset && Number.isFinite(parallaxOffset.x) ? parallaxOffset.x : 0;
  const py = parallaxOffset && Number.isFinite(parallaxOffset.y) ? parallaxOffset.y : 0;

  const rawU = worldU - (safeAnchorX - vpW * 0.5 - px) / nextDrawW;
  const rawV = worldV - (safeAnchorY - vpH * 0.5 - py) / nextDrawH;
  const clamped = clampCameraFocus(rawU, rawV, vpW, vpH, clampedZoom, b);
  return {
    zoom: clampedZoom,
    focusU: clamped.focusU,
    focusV: clamped.focusV,
  };
}

export function computePinchUpdate(
  vpW: number,
  vpH: number,
  cam: StageCameraState,
  prevMidX: number,
  prevMidY: number,
  prevDist: number,
  currMidX: number,
  currMidY: number,
  currDist: number,
  bounds: StageContentBounds,
  minZoom: number,
  maxZoom: number,
  parallaxOffset?: StageParallaxOffset
): StageCameraState {
  const b = sanitizeBounds(bounds);
  const safeMin = Number.isFinite(minZoom) && minZoom > 0 ? minZoom : 0.5;
  const safeMax = Number.isFinite(maxZoom) && maxZoom >= safeMin ? maxZoom : Math.max(safeMin, 4);
  const currentZoom = clamp(finiteOr(cam.zoom, 1), safeMin, safeMax);

  if (
    !Number.isFinite(vpW) ||
    !Number.isFinite(vpH) ||
    vpW <= 0 ||
    vpH <= 0 ||
    !Number.isFinite(prevDist) ||
    prevDist < 1e-3 ||
    !Number.isFinite(currDist) ||
    currDist <= 0
  ) {
    const fallback = clampCameraFocus(cam.focusU, cam.focusV, vpW, vpH, currentZoom, b);
    return { zoom: currentZoom, focusU: fallback.focusU, focusV: fallback.focusV };
  }

  const nextZoom = clamp(currentZoom * (currDist / prevDist), safeMin, safeMax);
  const prevRect = computeStageRect(vpW, vpH, { ...cam, zoom: currentZoom }, b, parallaxOffset);
  if (prevRect.drawW <= 1e-3 || prevRect.drawH <= 1e-3) {
    return { zoom: nextZoom, focusU: b.defaultFocusU, focusV: b.defaultFocusV };
  }

  const safePrevMidX = finiteOr(prevMidX, vpW * 0.5);
  const safePrevMidY = finiteOr(prevMidY, vpH * 0.5);
  const safeCurrMidX = finiteOr(currMidX, safePrevMidX);
  const safeCurrMidY = finiteOr(currMidY, safePrevMidY);

  const worldU = (safePrevMidX - prevRect.ox) / prevRect.drawW;
  const worldV = (safePrevMidY - prevRect.oy) / prevRect.drawH;

  const nextScale = prevRect.baseScale * nextZoom;
  const nextDrawW = Math.max(1e-3, b.stageW * nextScale);
  const nextDrawH = Math.max(1e-3, b.stageH * nextScale);
  const px = parallaxOffset && Number.isFinite(parallaxOffset.x) ? parallaxOffset.x : 0;
  const py = parallaxOffset && Number.isFinite(parallaxOffset.y) ? parallaxOffset.y : 0;

  const rawU = worldU - (safeCurrMidX - vpW * 0.5 - px) / nextDrawW;
  const rawV = worldV - (safeCurrMidY - vpH * 0.5 - py) / nextDrawH;
  const clamped = clampCameraFocus(rawU, rawV, vpW, vpH, nextZoom, b);
  return {
    zoom: nextZoom,
    focusU: clamped.focusU,
    focusV: clamped.focusV,
  };
}
