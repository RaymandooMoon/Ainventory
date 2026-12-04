import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  WEATHER_ISLAND_HINT_STORAGE_KEY,
  WEATHER_LONG_PRESS_MOVE_CANCEL_PX,
  WEATHER_LONG_PRESS_MS,
  computeWeatherIslandGeometry,
  hasSeenWeatherIslandHint,
  markWeatherIslandHintSeen,
} from '../../src/components/weather/weatherIslandLayout.ts';

describe('Weather Dynamic Island In-Place Morph Geometry & Hint Persistence', () => {
  it('anchors the expanded weather island directly to the collapsed capsule top & center on mobile portrait (390x844)', () => {
    const capsule = { top: 68, left: 74, width: 242, height: 36 };
    const geom = computeWeatherIslandGeometry(capsule, 390, 844);

    assert.equal(geom.top, 68);
    assert.equal(geom.width, 370);
    assert.equal(geom.left, 10);
    assert.ok(geom.left + geom.width <= 380);
    assert.ok(geom.top + geom.maxHeight <= 844);
    assert.ok(geom.originXPct >= 45 && geom.originXPct <= 55);
    assert.ok(geom.scaleX > 0.5 && geom.scaleX < 0.8);
    assert.ok(geom.scaleY > 0.08 && geom.scaleY < 0.25);
  });

  it('tracks an off-center desktop split-stage capsule without jumping to full-window center and stays inside viewport margins', () => {
    const capsule = { top: 72, left: 320, width: 280, height: 36 };
    const geom = computeWeatherIslandGeometry(capsule, 1440, 900);

    assert.equal(geom.top, 72);
    assert.equal(geom.width, 456);
    assert.equal(geom.left, 232);
    assert.equal(geom.originXPct, 50);

    const edgeCapsule = { top: 64, left: 20, width: 180, height: 36 };
    const edgeGeom = computeWeatherIslandGeometry(edgeCapsule, 1440, 900);
    assert.equal(edgeGeom.left, 14);
    assert.ok(edgeGeom.originXPct < 35);
    assert.ok(edgeGeom.originXPct >= 14);

    const rightEdgeCapsule = { top: 64, left: 1240, width: 180, height: 36 };
    const rightGeom = computeWeatherIslandGeometry(rightEdgeCapsule, 1440, 900);
    assert.ok(rightGeom.left + rightGeom.width <= 1440 - 14);
    assert.ok(rightGeom.originXPct > 65 && rightGeom.originXPct <= 86);
  });

  it('keeps expanded island strictly within short-landscape or keyboard-shrunk viewports (< 400px height) including maxTop clamping', () => {
    const capsule = { top: 48, left: 200, width: 260, height: 36 };
    const geom = computeWeatherIslandGeometry(capsule, 667, 375);

    assert.equal(geom.top, 48);
    assert.ok(geom.top + geom.maxHeight <= 375, `expected bottom <= 375, got ${geom.top + geom.maxHeight}`);
    assert.ok(geom.maxHeight >= 160);
    assert.ok(geom.left >= 14 && geom.left + geom.width <= 667 - 14);

    // Lower anchor beyond vh - 180 (195) must clamp top to maxTop and keep bottom <= vh
    const lowCapsule = { top: 240, left: 200, width: 260, height: 36 };
    const clampedGeom = computeWeatherIslandGeometry(lowCapsule, 667, 375);
    assert.equal(clampedGeom.top, 195);
    assert.ok(clampedGeom.top + clampedGeom.maxHeight <= 375);
    assert.ok(clampedGeom.maxHeight >= 160);
  });

  it('provides safe fallback bounds when anchorRect is null or viewport dimensions are invalid', () => {
    const geom = computeWeatherIslandGeometry(null, 717, 841);
    assert.ok(geom.top >= 8);
    assert.ok(geom.left >= 14);
    assert.ok(geom.left + geom.width <= 717 - 14);
    assert.ok(geom.top + geom.maxHeight <= 841);
    assert.equal(geom.originXPct, 50);

    const invalidVpGeom = computeWeatherIslandGeometry(null, 0, -100);
    assert.ok(Number.isFinite(invalidVpGeom.top) && invalidVpGeom.top >= 8);
    assert.ok(Number.isFinite(invalidVpGeom.left) && invalidVpGeom.left >= 10);
    assert.ok(Number.isFinite(invalidVpGeom.width) && invalidVpGeom.width >= 260);
    assert.ok(Number.isFinite(invalidVpGeom.maxHeight) && invalidVpGeom.maxHeight >= 160);

    const nanGeom = computeWeatherIslandGeometry(
      { top: Number.NaN, left: Number.NaN, width: 0, height: -5 },
      Number.NaN,
      Number.POSITIVE_INFINITY
    );
    assert.ok(Number.isFinite(nanGeom.top) && nanGeom.top >= 8);
    assert.ok(Number.isFinite(nanGeom.left) && nanGeom.left >= 10);
    assert.ok(Number.isFinite(nanGeom.scaleX) && nanGeom.scaleX >= 0.34);
    assert.ok(Number.isFinite(nanGeom.scaleY) && nanGeom.scaleY >= 0.08);

    assert.ok(WEATHER_LONG_PRESS_MS >= 250 && WEATHER_LONG_PRESS_MS <= 500);
    assert.ok(WEATHER_LONG_PRESS_MOVE_CANCEL_PX >= 10);
  });

  it('persists first-visit discoverability hint visibility cleanly and survives throwing window.localStorage getters', () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };

    assert.equal(hasSeenWeatherIslandHint(storage), false);
    markWeatherIslandHintSeen(storage);
    assert.equal(mem.get(WEATHER_ISLAND_HINT_STORAGE_KEY), '1');
    assert.equal(hasSeenWeatherIslandHint(storage), true);

    const throwingStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    assert.equal(hasSeenWeatherIslandHint(throwingStorage), false);
    assert.doesNotThrow(() => markWeatherIslandHintSeen(throwingStorage));

    // Simulate restricted browser/iframe where accessing window.localStorage itself throws SecurityError
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const mockWin = {};
    Object.defineProperty(mockWin, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('SecurityError');
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: mockWin,
    });
    try {
      assert.equal(hasSeenWeatherIslandHint(), true);
      assert.doesNotThrow(() => markWeatherIslandHintSeen());
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: prevWindow,
      });
    }
  });
});
