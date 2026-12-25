import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPanDelta,
  applyPinchGesture,
  clampStageCamera,
  computeBaseStageScale,
  computeResponsiveStageRect,
  createDefaultStageCamera,
  createOverviewStageCamera,
  MAX_STAGE_ZOOM,
  MIN_STAGE_ZOOM,
} from '../../src/dev-hq/exec-slice/stageCameraMath.ts';
import { EXEC_SUITE_H, EXEC_SUITE_W } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

const isFiniteRect = (r: { ox: number; oy: number; drawW: number; drawH: number; scale: number }): boolean =>
  [r.ox, r.oy, r.drawW, r.drawH, r.scale].every(Number.isFinite);

test('[UPM-OPS-06] createOverviewStageCamera frames portrait phones larger and keeps landscape at 1.0x', () => {
  const portrait = createOverviewStageCamera(390, 726, EXEC_SUITE_W, EXEC_SUITE_H);
  assert.ok(portrait.zoom >= 1.34, `portrait overview zoom should be >= 1.34, got ${portrait.zoom}`);
  assert.equal(portrait.focusU, 0.5);
  assert.equal(portrait.focusV, 0.5);

  const landscape = createOverviewStageCamera(852, 275, EXEC_SUITE_W, EXEC_SUITE_H);
  assert.deepEqual(landscape, createDefaultStageCamera());

  const unmeasured = createOverviewStageCamera(0, 0, EXEC_SUITE_W, EXEC_SUITE_H);
  assert.deepEqual(unmeasured, createDefaultStageCamera());
});

test('[UPM-OPS-06] zero, negative and NaN viewports never produce NaN or Infinity', () => {
  for (const [w, h] of [[0, 0], [-10, Number.NaN], [Number.NaN, Number.NaN], [Number.POSITIVE_INFINITY, 400]]) {
    assert.ok(Number.isFinite(computeBaseStageScale(w, h, EXEC_SUITE_W, EXEC_SUITE_H)), `base scale for ${w}x${h}`);
    const rect = computeResponsiveStageRect(w, h, EXEC_SUITE_W, EXEC_SUITE_H, createDefaultStageCamera());
    assert.ok(isFiniteRect(rect), `stage rect for ${w}x${h}`);
  }
});

test('[UPM-OPS-06] clampStageCamera recovers NaN focus to the default center', () => {
  const cam = clampStageCamera({ zoom: Number.NaN, focusU: Number.NaN, focusV: Number.NaN }, 390, 726, EXEC_SUITE_W, EXEC_SUITE_H);
  assert.deepEqual(cam, createDefaultStageCamera());
});

test('[UPM-OPS-06] near-zero pinch distance pans only and keeps zoom unchanged', () => {
  const start = { ...createDefaultStageCamera(), zoom: 1.2 };
  const next = applyPinchGesture(start, 393, 670, EXEC_SUITE_W, EXEC_SUITE_H, { x: 196, y: 335 }, { x: 196, y: 335 }, { x: 140, y: 340 }, { x: 260, y: 340 });
  assert.equal(next.zoom, 1.2);
  assert.ok([next.focusU, next.focusV].every(Number.isFinite));
});

test('[UPM-OPS-06] pan is locked near center at 1.0x and unlocks proportionally when zoomed in', () => {
  const atOne = applyPanDelta(createDefaultStageCamera(), 393, 670, EXEC_SUITE_W, EXEC_SUITE_H, 4000, 4000);
  assert.ok(Math.abs(atOne.focusU - 0.5) <= 0.021 && Math.abs(atOne.focusV - 0.5) <= 0.021);

  const zoomed = { ...createDefaultStageCamera(), zoom: 2.5 };
  const left = applyPanDelta(zoomed, 393, 670, EXEC_SUITE_W, EXEC_SUITE_H, 4000, 0);
  const right = applyPanDelta(zoomed, 393, 670, EXEC_SUITE_W, EXEC_SUITE_H, -4000, 0);
  assert.ok(left.focusU < 0.35, `left pan should unlock, got ${left.focusU}`);
  assert.ok(right.focusU > 0.65, `right pan should unlock, got ${right.focusU}`);
});

test('[UPM-OPS-06] pinch spread and squeeze clamp at zoom bounds', () => {
  const p = (x: number) => ({ x, y: 335 });
  const maxed = applyPinchGesture(createDefaultStageCamera(), 393, 670, EXEC_SUITE_W, EXEC_SUITE_H, p(176), p(216), p(0), p(393));
  assert.equal(maxed.zoom, MAX_STAGE_ZOOM);
  const mined = applyPinchGesture(maxed, 393, 670, EXEC_SUITE_W, EXEC_SUITE_H, p(0), p(393), p(186), p(206));
  assert.equal(mined.zoom, MIN_STAGE_ZOOM);
});
