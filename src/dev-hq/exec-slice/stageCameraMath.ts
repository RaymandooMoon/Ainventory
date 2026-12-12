/**
 * Shared Stage Camera Math for 2D Spatial Office Canvases (`/dev-slice/` & `/office-studio/`)
 *
 * Solves:
 * - Mobile portrait & narrow-viewport centering (prevents bottom-right offset/clipping).
 * - Dynamic pan clamping tied to zoom level so the stage cannot be dragged off-screen.
 * - Focal-point anchored pinch-to-zoom and mouse-wheel zoom so the pinch midpoint stays steady.
 */

export interface StageCameraState {
  focusU: number;
  focusV: number;
  zoom: number;
}

export interface StageRect {
  ox: number;
  oy: number;
  drawW: number;
  drawH: number;
  scale: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export const MIN_STAGE_ZOOM = 0.85;
export const MAX_STAGE_ZOOM = 3.2;
export const DEFAULT_STAGE_FOCUS_U = 0.5;
export const DEFAULT_STAGE_FOCUS_V = 0.5;

/** Coerces a viewport/stage dimension to a finite value >= 1 (NaN/Infinity/negative -> 1). */
function safeDim(value: number): number {
  return Number.isFinite(value) ? Math.max(1, value) : 1;
}

function safeFocus(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function createDefaultStageCamera(): StageCameraState {
  return {
    focusU: DEFAULT_STAGE_FOCUS_U,
    focusV: DEFAULT_STAGE_FOCUS_V,
    zoom: 1.0,
  };
}

export function clampStageZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1.0;
  return Math.max(MIN_STAGE_ZOOM, Math.min(MAX_STAGE_ZOOM, zoom));
}

export function computeBaseStageScale(
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number
): number {
  const safeVpW = safeDim(vpW);
  const safeVpH = safeDim(vpH);
  const safeStageW = safeDim(stageW);
  const safeStageH = safeDim(stageH);
  const isCompact = safeVpW < 768;
  const padX = isCompact ? 0.99 : 0.96;
  const padY = safeVpH < 640 ? 0.96 : 0.94;
  return Math.min((safeVpW * padX) / safeStageW, (safeVpH * padY) / safeStageH);
}

/**
 * Computes the ideal default overview zoom for a viewport.
 * Desktop and landscape screens stay at 1.0x; portrait phones zoom into the
 * isometric room cube (~63% of stage width) so the office fills the mobile
 * screen cleanly edge-to-edge without clipping walls or furniture.
 */
export function computeIdealOverviewZoom(
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number
): number {
  const safeVpW = safeDim(vpW);
  const safeVpH = safeDim(vpH);
  if (safeVpW >= 768 || safeVpH <= safeVpW) {
    return 1.0;
  }
  const baseScale = computeBaseStageScale(safeVpW, safeVpH, stageW, stageH);
  const baseDrawW = Math.max(1, safeDim(stageW) * baseScale);
  const baseDrawH = Math.max(1, safeDim(stageH) * baseScale);

  // Isometric suite architecture occupies ~63% of stage width and ~84% of stage height
  const zoomByRoomWidth = (safeVpW * 0.96) / (baseDrawW * 0.63);
  const zoomByRoomHeight = (safeVpH * 0.78) / (baseDrawH * 0.84);
  const ideal = Math.min(1.56, Math.max(1.34, Math.min(zoomByRoomWidth, zoomByRoomHeight)));
  return clampStageZoom(Math.round(ideal * 100) / 100);
}

/**
 * Builds the initial overview camera for a measured viewport. Unmeasured
 * (zero-size) canvases fall back to the 1.0x default so first paint never jumps.
 */
export function createOverviewStageCamera(
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number
): StageCameraState {
  if (!(vpW > 0 && vpH > 0)) return createDefaultStageCamera();
  return {
    focusU: DEFAULT_STAGE_FOCUS_U,
    focusV: DEFAULT_STAGE_FOCUS_V,
    zoom: computeIdealOverviewZoom(vpW, vpH, stageW, stageH),
  };
}

/**
 * Computes valid [minU, maxU] and [minV, maxV] focus bounds for a given viewport and zoom.
 * When the stage fits inside the viewport, keeps it firmly centered with minimal slack so
 * mobile viewports never drift into the bottom-right corner.
 */
export function computeStageFocusBounds(
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number,
  zoom: number
): { minU: number; maxU: number; minV: number; maxV: number } {
  const safeZoom = clampStageZoom(zoom);
  const baseScale = computeBaseStageScale(vpW, vpH, stageW, stageH);
  const drawW = Math.max(1, stageW * baseScale * safeZoom);
  const drawH = Math.max(1, stageH * baseScale * safeZoom);

  const visibleU = Math.min(1, vpW / drawW);
  const visibleV = Math.min(1, vpH / drawH);

  // Allow panning slightly past exact edges when zoomed in; keep locked near center at zoom <= 1
  const halfPanU = drawW > vpW ? Math.max(0, (1 - visibleU) * 0.5 + 0.04) : 0.02;
  const halfPanV = drawH > vpH ? Math.max(0, (1 - visibleV) * 0.5 + 0.04) : 0.02;

  return {
    minU: Math.max(0.12, 0.5 - halfPanU),
    maxU: Math.min(0.88, 0.5 + halfPanU),
    minV: Math.max(0.12, 0.5 - halfPanV),
    maxV: Math.min(0.88, 0.5 + halfPanV),
  };
}

export function clampStageCamera(
  cam: StageCameraState,
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number
): StageCameraState {
  const zoom = clampStageZoom(cam.zoom);
  const bounds = computeStageFocusBounds(vpW, vpH, stageW, stageH, zoom);
  return {
    zoom,
    focusU: Math.max(bounds.minU, Math.min(bounds.maxU, safeFocus(cam.focusU, DEFAULT_STAGE_FOCUS_U))),
    focusV: Math.max(bounds.minV, Math.min(bounds.maxV, safeFocus(cam.focusV, DEFAULT_STAGE_FOCUS_V))),
  };
}

export function computeResponsiveStageRect(
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number,
  cam: StageCameraState,
  parallaxOffset?: { x: number; y: number }
): StageRect {
  const safeVpW = safeDim(vpW);
  const safeVpH = safeDim(vpH);
  const safeZoom = clampStageZoom(cam.zoom);
  const baseScale = computeBaseStageScale(safeVpW, safeVpH, stageW, stageH);
  const scale = baseScale * safeZoom;
  const drawW = safeDim(stageW) * scale;
  const drawH = safeDim(stageH) * scale;
  const clamped = clampStageCamera(cam, safeVpW, safeVpH, stageW, stageH);

  const pxShift = parallaxOffset ? parallaxOffset.x : 0;
  const pyShift = parallaxOffset ? parallaxOffset.y : 0;

  return {
    ox: safeVpW * 0.5 - clamped.focusU * drawW + pxShift,
    oy: safeVpH * 0.5 - clamped.focusV * drawH + pyShift,
    drawW,
    drawH,
    scale,
  };
}

/**
 * Zooms to `nextZoom` while anchoring the world UV under `(screenX, screenY)`.
 */
export function applyZoomAtScreenPoint(
  cam: StageCameraState,
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number,
  screenX: number,
  screenY: number,
  nextZoom: number
): StageCameraState {
  const clampedNextZoom = clampStageZoom(nextZoom);
  const prevRect = computeResponsiveStageRect(vpW, vpH, stageW, stageH, cam);
  if (prevRect.drawW <= 0 || prevRect.drawH <= 0) {
    return clampStageCamera({ ...cam, zoom: clampedNextZoom }, vpW, vpH, stageW, stageH);
  }

  // World UV currently sitting directly beneath the anchor point
  const anchorU = (screenX - prevRect.ox) / prevRect.drawW;
  const anchorV = (screenY - prevRect.oy) / prevRect.drawH;

  const baseScale = computeBaseStageScale(vpW, vpH, stageW, stageH);
  const nextDrawW = Math.max(1, stageW * baseScale * clampedNextZoom);
  const nextDrawH = Math.max(1, stageH * baseScale * clampedNextZoom);

  // Solve: vpW * 0.5 - focusU * nextDrawW + anchorU * nextDrawW = screenX
  const nextFocusU = anchorU - (screenX - vpW * 0.5) / nextDrawW;
  const nextFocusV = anchorV - (screenY - vpH * 0.5) / nextDrawH;

  return clampStageCamera(
    {
      focusU: nextFocusU,
      focusV: nextFocusV,
      zoom: clampedNextZoom,
    },
    vpW,
    vpH,
    stageW,
    stageH
  );
}

/**
 * Applies a single-pointer pan delta in CSS pixels.
 */
export function applyPanDelta(
  cam: StageCameraState,
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number,
  dx: number,
  dy: number
): StageCameraState {
  const rect = computeResponsiveStageRect(vpW, vpH, stageW, stageH, cam);
  if (rect.drawW <= 0 || rect.drawH <= 0) return cam;
  return clampStageCamera(
    {
      focusU: cam.focusU - dx / rect.drawW,
      focusV: cam.focusV - dy / rect.drawH,
      zoom: cam.zoom,
    },
    vpW,
    vpH,
    stageW,
    stageH
  );
}

/**
 * Applies a two-finger pinch + midpoint pan gesture in canvas-local CSS coordinates.
 */
export function applyPinchGesture(
  cam: StageCameraState,
  vpW: number,
  vpH: number,
  stageW: number,
  stageH: number,
  prevP1: ScreenPoint,
  prevP2: ScreenPoint,
  nextP1: ScreenPoint,
  nextP2: ScreenPoint
): StageCameraState {
  const prevDist = Math.hypot(prevP2.x - prevP1.x, prevP2.y - prevP1.y);
  const nextDist = Math.hypot(nextP2.x - nextP1.x, nextP2.y - nextP1.y);
  const prevMidX = (prevP1.x + prevP2.x) * 0.5;
  const prevMidY = (prevP1.y + prevP2.y) * 0.5;
  const nextMidX = (nextP1.x + nextP2.x) * 0.5;
  const nextMidY = (nextP1.y + nextP2.y) * 0.5;

  let nextCam = applyPanDelta(
    cam,
    vpW,
    vpH,
    stageW,
    stageH,
    nextMidX - prevMidX,
    nextMidY - prevMidY
  );

  if (prevDist >= 8 && nextDist >= 8) {
    const scaleFactor = nextDist / prevDist;
    const targetZoom = clampStageZoom(nextCam.zoom * scaleFactor);
    nextCam = applyZoomAtScreenPoint(
      nextCam,
      vpW,
      vpH,
      stageW,
      stageH,
      nextMidX,
      nextMidY,
      targetZoom
    );
  }

  return nextCam;
}
