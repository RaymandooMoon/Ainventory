import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  RING_SPEED,
  createLogoWaveLink,
  simulatedWaveSpeed,
} from '../../src/components/auth/logoWaveLink.ts';
import { LIFE, RINGS, Ripple, SPEED } from '../../src/shared/logo3d/ripple.js';
import { SIZE, pieces } from '../../src/shared/logo3d/shapes.js';
import { World } from '../../src/shared/logo3d/sim.js';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/** Seconds until the ring is felt most at a place (upwards from its centre). */
function arrival(slow: number, distance: number): number {
  const ripple = new Ripple();
  Object.assign(ripple.frame, { aspect: 0.46, kx: 1, ky: 1 });
  ripple.slow = slow;
  ripple.emit(0.5, 0.2, 0.7);
  const out = [0, 0, 0];
  let best = 0;
  let when = 0;
  for (let t = 0; t < LIFE * slow; t += 1 / 120) {
    ripple.step(1 / 120);
    ripple.at(0.5, 0.2 + distance, out);
    const height = Math.abs(out[0]);
    if (height > best) {
      best = height;
      when = t;
    }
  }
  return when;
}

/** How far the clothes move, in CSS px, on a 220 px wide logo of a 390 x 844 screen when rings start at the marble. */
function pushedPx(rings: number): number {
  const width = 220;
  const world = new World(pieces(new Uint8Array(SIZE[0] * SIZE[1] * 4).fill(255)));
  world.budget = 1e9;
  world.stageAspect = 1140 / 394;
  for (let i = 0; i < 60; i += 1) {
    world.wake();
    world.step(1 / 60);
  }
  const { across, up } = simulatedWaveSpeed(160, 256, 390 / 844);
  const ripple = new Ripple();
  const height = (width * 394) / 1140;
  Object.assign(ripple.frame, {
    u0: (390 - width) / 2 / 390,
    u1: (390 + width) / 2 / 390,
    v0: 1 - (225 + height) / 844,
    v1: 1 - 225 / 844,
    aspect: 390 / 844,
  });
  ripple.pace(SPEED / up, up / across);
  const start = Float32Array.from(world.X);
  let most = 0;
  for (let frame = 0; frame < 60 * 5; frame += 1) {
    if (frame % 16 === 0 && frame / 16 < rings) ripple.emit(0.5, 0.36, 0.72);
    ripple.step(1 / 60);
    world.ripple(ripple, 1 / 60);
    world.step(1 / 60);
    for (const piece of world.pieces) {
      let sum = 0;
      for (let i = piece.start; i < piece.start + piece.n; i += 1) {
        sum += Math.hypot(world.X[i * 4] - start[i * 4], world.X[i * 4 + 1] - start[i * 4 + 1]);
      }
      most = Math.max(most, ((sum / piece.n) * width) / 1140);
    }
  }
  return most;
}

describe('the logo rides on the wave of the scene behind it', () => {
  it('knows the speed of the simulated wave from its grid', () => {
    // A phone: 160 x 256 cells on a 393 x 852 screen. One cell is wider than high, so the wave runs unevenly.
    const phone = simulatedWaveSpeed(160, 256, 393 / 852);
    assert.ok(Math.abs(phone.up - 0.1815) < 0.001, String(phone.up));
    assert.ok(Math.abs(phone.across - 0.134) < 0.001, String(phone.across));
    assert.ok(phone.up < RING_SPEED);
    assert.equal(SPEED, RING_SPEED);
  });

  it('a slower wave of the scene reaches the clothes later, at the time it is seen there', () => {
    const { up } = simulatedWaveSpeed(160, 256, 393 / 852);
    const plain = arrival(1, 0.2);
    const matched = arrival(SPEED / up, 0.2);
    assert.ok(matched > plain * 1.3, `${matched} against ${plain}`);
    assert.ok(Math.abs(matched - 0.2 / up) < 0.22, `${matched} against ${0.2 / up}`);
  });

  it('one wave of the scene moves a garment far enough to be seen, and a row of them does not tear it away', () => {
    const one = pushedPx(1);
    const row = pushedPx(12);
    assert.ok(one > 1.5 && one < 15, `${one} px`);
    assert.ok(Number.isFinite(row) && row < 40, `${row} px`);
  });

  it('a rolling marble starts rings no faster than the logo can hold them', () => {
    const scene = read('src/components/auth/loginThreeScenes.ts');
    const gap = Number(/lastRollWaveElapsed >= ([\d.]+)/.exec(scene)?.[1]);
    // The finest grid the scene uses has the slowest wave, so its rings live longest.
    const finest = Number(/isIosSafari \? 256 : (\d+);/.exec(scene)?.[1]);
    assert.ok(finest >= 256, String(finest));
    const { up } = simulatedWaveSpeed(finest, finest, 1);
    assert.ok(gap * RINGS >= (LIFE * SPEED) / up, `${gap * RINGS} s against ${(LIFE * SPEED) / up} s`);
  });

  it('a scene that starts over with another grid takes its old rings off the logo', () => {
    const ripple = new Ripple();
    ripple.pace(1.6, 1.35);
    ripple.emit(0.5, 0.36, 0.7);
    ripple.pace(1.6, 1.35);
    assert.equal(ripple.alive, true);
    ripple.pace(1.9, 1.35);
    assert.equal(ripple.alive, false);
  });

  it('starts unlinked, so a scene without a moving logo sends nothing', () => {
    assert.deepEqual(createLogoWaveLink(), { onWave: null, pulseAt: null, pulseFromMarble: null, speed: null });
  });

  it('a wave that began on the logo is drawn by the scene and not sent back', () => {
    const scene = read('src/components/auth/loginThreeScenes.ts');
    assert.match(scene, /pendingBurstStrength > 0\.001 && !pendingBurstFromLogo/);
    // Every place that reserves a wave also writes where it came from.
    const reserved = scene.match(/^ +pendingBurstRadius = .*;$/gm) ?? [];
    const marked = scene.match(/^ +pendingBurstRadius = .*;\n +pendingBurstFromLogo = (?:false|fromLogo);$/gm) ?? [];
    assert.ok(reserved.length >= 8, String(reserved.length));
    assert.equal(marked.length, reserved.length);
    const canvas = read('src/components/auth/LoginBackdropCanvas.tsx');
    assert.match(canvas, /ignorePointerDownSelector: '[^']*\.l3d\.is-live'/);
  });
});

describe('the start of the cloth in slices', () => {
  it('ends in the very state of the start in one go, and no slice is long', () => {
    const cloth = pieces(new Uint8Array(SIZE[0] * SIZE[1] * 4).fill(255));
    const once = new World(cloth);
    const sliced = new World(cloth, { later: true });
    let slices = 0;
    for (const run = sliced.settling(); !run.next().done; ) slices += 1;
    assert.deepEqual(sliced.X, once.X);
    assert.deepEqual(sliced.Nn, once.Nn);
    assert.ok(slices > 80, `${slices} slices`);
  });
});
