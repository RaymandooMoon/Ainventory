import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPanDelta,
  applyPinchGesture,
  applyZoomAtScreenPoint,
  clampStageZoom,
  computeIdealOverviewZoom,
  computeResponsiveStageRect,
  createDefaultStageCamera,
  MAX_STAGE_ZOOM,
  MIN_STAGE_ZOOM,
} from '../../src/dev-hq/exec-slice/stageCameraMath.ts';

test('computeResponsiveStageRect centers stage symmetrically on mobile portrait without bottom-right offset', () => {
  const cam = createDefaultStageCamera();
  const rect = computeResponsiveStageRect(390, 740, 1408, 768, cam);
  const centerX = rect.ox + rect.drawW * 0.5;
  const centerY = rect.oy + rect.drawH * 0.5;

  assert.ok(Math.abs(centerX - 195) < 0.01, `expected centered X=195, got ${centerX}`);
  assert.ok(Math.abs(centerY - 370) < 0.01, `expected centered Y=370, got ${centerY}`);
  assert.ok(rect.drawW <= 390, 'stage width must fit within mobile viewport at zoom 1.0');
});

test('applyZoomAtScreenPoint keeps world UV under focal point stationary when zooming in', () => {
  const cam = createDefaultStageCamera();
  const vpW = 390;
  const vpH = 740;
  const stageW = 1408;
  const stageH = 768;
  const focalX = 240;
  const focalY = 390;

  const before = computeResponsiveStageRect(vpW, vpH, stageW, stageH, cam);
  const uBefore = (focalX - before.ox) / before.drawW;
  const vBefore = (focalY - before.oy) / before.drawH;

  const zoomed = applyZoomAtScreenPoint(cam, vpW, vpH, stageW, stageH, focalX, focalY, 2.2);
  const after = computeResponsiveStageRect(vpW, vpH, stageW, stageH, zoomed);
  const uAfter = (focalX - after.ox) / after.drawW;
  const vAfter = (focalY - after.oy) / after.drawH;

  assert.equal(zoomed.zoom, 2.2);
  assert.ok(Math.abs(uAfter - uBefore) < 0.02, `anchor U drifted: ${uBefore} -> ${uAfter}`);
  assert.ok(Math.abs(vAfter - vBefore) < 0.05, `anchor V drifted: ${vBefore} -> ${vAfter}`);
});

test('applyPinchGesture increases zoom on spread and decreases zoom on pinch while clamping bounds', () => {
  const start = createDefaultStageCamera();
  const spread = applyPinchGesture(
    start,
    390,
    740,
    1408,
    768,
    { x: 145, y: 370 },
    { x: 245, y: 370 },
    { x: 95, y: 370 },
    { x: 295, y: 370 }
  );
  assert.ok(spread.zoom > 1.8 && spread.zoom <= MAX_STAGE_ZOOM, `expected zoom ~2.0, got ${spread.zoom}`);

  const pinched = applyPinchGesture(
    spread,
    390,
    740,
    1408,
    768,
    { x: 50, y: 370 },
    { x: 350, y: 370 },
    { x: 170, y: 370 },
    { x: 220, y: 370 }
  );
  assert.ok(pinched.zoom >= MIN_STAGE_ZOOM && pinched.zoom < spread.zoom);
  assert.equal(clampStageZoom(99), MAX_STAGE_ZOOM);
  assert.equal(clampStageZoom(0.1), MIN_STAGE_ZOOM);
});

test('applyPanDelta stays tightly centered at 1x zoom and permits bounded panning when zoomed in', () => {
  const base = createDefaultStageCamera();
  const pannedAt1x = applyPanDelta(base, 390, 740, 1408, 768, -600, -600);
  assert.ok(Math.abs(pannedAt1x.focusU - 0.5) <= 0.021, 'zoom=1x must not drift off-center');

  const zoomed = { focusU: 0.5, focusV: 0.5, zoom: 2.5 };
  const pannedZoomed = applyPanDelta(zoomed, 390, 740, 1408, 768, -120, 0);
  assert.ok(pannedZoomed.focusU > 0.5, 'dragging left when zoomed in pans focusU right');
  assert.ok(pannedZoomed.focusU <= 0.88, 'pan must stay bounded inside stage');
});

test('computeIdealOverviewZoom frames portrait mobile edge-to-edge and keeps desktop at 1.0x', () => {
  const desktopZoom = computeIdealOverviewZoom(1440, 820, 1344, 756);
  assert.equal(desktopZoom, 1.0, 'desktop overview zoom should stay 1.0x');

  const landscapeMobileZoom = computeIdealOverviewZoom(844, 390, 1344, 756);
  assert.equal(landscapeMobileZoom, 1.0, 'landscape viewport overview zoom should stay 1.0x');

  const portraitZoom = computeIdealOverviewZoom(412, 650, 1344, 756);
  assert.ok(
    portraitZoom >= 1.45 && portraitZoom <= 1.56,
    `expected portrait mobile overview zoom ~1.54x, got ${portraitZoom}`
  );
});

