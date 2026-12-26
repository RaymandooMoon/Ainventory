import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { createAppleArcadeCanvas2D } from '../../src/minigame/three/AppleArcadeCanvas2D.ts';

it('coalesces 2D changes, reuses gradients, and sleeps after the last hint', (t) => {
  let gradients = 0;
  let sequence = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const tick = () => {
    assert.equal(frames.size, 1);
    const [id, draw] = [...frames][0];
    frames.delete(id);
    draw(performance.now());
  };
  const ctx = new Proxy({}, {
    get: (_, key) => () => {
      if (String(key).endsWith('Gradient')) gradients++;
      return { addColorStop() {} };
    },
  });
  const canvas = { getContext: () => ctx, getBoundingClientRect: () => ({}) } as unknown as HTMLCanvasElement;
  Object.assign(globalThis, {
    window: {
      requestAnimationFrame(draw: FrameRequestCallback) {
        frames.set(++sequence, draw);
        return sequence;
      },
      cancelAnimationFrame: (id: number) => frames.delete(id),
    },
    document: { createElement: () => ({ ...canvas }), addEventListener() {}, removeEventListener() {} },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  });
  const stage = createAppleArcadeCanvas2D({ canvas, cols: 2, rows: 1 });
  assert.ok(stage);
  stage.syncBoard([0, 1].map(id => ({ id, row: 0, col: id, value: id + 1, isGolden: false, cleared: false })), 2, 1);
  tick();
  assert.equal(frames.size, 0);
  assert.equal(gradients, 2);
  stage.setHintIds([1]);
  tick();
  tick();
  stage.setHintIds([]);
  tick();
  assert.equal(frames.size, 0);
  assert.equal(gradients, 2);
  stage.resize(400, 400);
  tick();
  assert.equal(gradients, 4);
  stage.dispose();
});

it('guards crystal board updates and uploads when reduced motion is idle', () => {
  const source = readFileSync('src/minigame/three/AppleArcadeStage.ts', 'utf8');
  assert.match(source, /const updateCells = cellsDirty \|\| !reducedMotion/);
  assert.match(source, /if \(cellHiddenFlags\[i\] === 0\) \{\s*buffersChanged = true;\s*if .*COL_SOCKET_EMPTY/);
  assert.match(source, /if \(buffersChanged\) \{\s*appleMesh.instanceMatrix.needsUpdate/);
});

it('reinitializes weather resources before resuming frames and disconnects both observers', () => {
  const source = readFileSync('src/components/weather/WeatherGlassScissorOverlay.tsx', 'utf8');
  assert.match(source, /const onContextRestored = .*\{\s*resources = initGlResources\(gl\);\s*syncSize\(\);\s*motionGate\.sync\(/);
  assert.match(source, /if \(!glassState.enabled \|\| clearWeather\) return/);
  assert.match(source, /canAnimate: \(\) => !disposed && Boolean\(resources\) && !document\.hidden/);
  assert.match(source, /document\.addEventListener\('scroll', onAnyScroll, \{ capture: true, passive: true \}\)/);
  assert.match(source, /document\.removeEventListener\('scroll', onAnyScroll, \{ capture: true \}\)/);
  assert.match(source, /discoveryObserver\.disconnect\(\);\s*maskWatcher\.disconnect\(\)/);
});
