import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  RING_SPEED,
  ROLL_GAP_SEC,
  createLogoWaveLink,
  createWaveReporter,
  simulatedWaveSpeed,
} from '../../src/components/auth/logoWaveLink.ts';
import { LIFE, RINGS, Ripple, SPEED } from '../../src/shared/logo3d/ripple.js';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/** Seconds until the ring is felt most at a place (upwards from its centre). */
function arrival(ky: number, distance: number): number {
  const ripple = new Ripple();
  Object.assign(ripple.frame, { aspect: 0.46, kx: 1, ky });
  ripple.emit(0.5, 0.2, 0.7);
  const out = [0, 0, 0];
  let best = 0;
  let when = 0;
  for (let t = 0; t < LIFE; t += 1 / 120) {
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

  it('reports every ring, but a rolling marble no faster than the logo can hold rings', () => {
    const sent: number[] = [];
    const reporter = createWaveReporter((u) => sent.push(u));
    reporter.burst(0.1, 0.5, 0.7);
    for (let i = 0; i <= 60; i += 1) reporter.roll(0.5, 0.5, 0.4, i / 60);
    reporter.burst(0.9, 0.5, 0.7);
    assert.equal(sent[0], 0.1);
    assert.equal(sent.at(-1), 0.9);
    const rolled = sent.filter((u) => u === 0.5).length;
    assert.ok(rolled >= 3 && rolled <= 4, String(rolled));
    assert.ok(ROLL_GAP_SEC * RINGS >= LIFE, 'a ring lives to its end before its place is used again');
  });

  it('starts unlinked, so a scene without a moving logo sends nothing', () => {
    assert.deepEqual(createLogoWaveLink(), { onWave: null, pulseAt: null, pulseFromMarble: null });
  });

  it('a wave that began on the logo is drawn by the scene and not sent back', () => {
    const scene = read('src/components/auth/loginThreeScenes.ts');
    assert.match(scene, /pendingBurstStrength > 0\.001 && !pendingBurstFromLogo/);
    const canvas = read('src/components/auth/LoginBackdropCanvas.tsx');
    assert.match(canvas, /ignorePointerDownSelector: '[^']*\.l3d\.is-live'/);
  });
});
