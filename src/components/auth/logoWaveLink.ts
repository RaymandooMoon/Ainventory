/**
 * Carries the waves of the silk scene behind the sign-in to the moving logo in front of it, and a touch on the
 * logo back to the scene, so that both show one and the same wave.
 */
export interface StageWave {
  /** Place in the scene, 0..1 across and up. */
  readonly u: number;
  readonly v: number;
  readonly strength: number;
  /** How fast the scene's wave runs, in heights of the screen per second. */
  readonly across: number;
  readonly up: number;
}

export interface LogoWaveLink {
  /** Set by the logo while it moves. */
  onWave: ((wave: StageWave) => void) | null;
  /** Set by the scene: draws a wave that began on the logo (u, v as above). */
  pulseAt: ((u: number, v: number, strength: number) => void) | null;
  /** Set by the scene: one gentle wave from the marble. */
  pulseFromMarble: (() => void) | null;
}

export function createLogoWaveLink(): LogoWaveLink {
  return { onWave: null, pulseAt: null, pulseFromMarble: null };
}

/** The drawn rings grow by 0.62 of the height in 2.1 s (evalAnalyticRipples and the logo's own ring). */
export const RING_SPEED = 0.62 / 2.1;

/**
 * Speed of the simulated wave. Its 9-point step weighs neighbours 0.2 and 0.05, which moves a wave by sqrt(0.6)
 * texels per step, 60 steps a second, on a grid that is not square on a phone.
 */
export function simulatedWaveSpeed(
  gridWidth: number,
  gridHeight: number,
  aspect: number
): { across: number; up: number } {
  const texelsPerSecond = Math.sqrt(0.6) * 60;
  return {
    across: (texelsPerSecond / Math.max(1, gridWidth)) * Math.max(0.1, aspect),
    up: texelsPerSecond / Math.max(1, gridHeight),
  };
}

/** The logo keeps eight rings of 2.1 s, so a rolling marble may start one only every 0.27 s. */
export const ROLL_GAP_SEC = 0.27;

export function createWaveReporter(send: (u: number, v: number, strength: number) => void) {
  let lastRoll = -Infinity;
  return {
    /** A ring of its own: the first one, a tap, a bounce, a pressed button. */
    burst(u: number, v: number, strength: number) {
      send(u, v, strength);
    },
    roll(u: number, v: number, strength: number, nowSec: number) {
      if (nowSec - lastRoll < ROLL_GAP_SEC) return;
      lastRoll = nowSec;
      send(u, v, strength);
    },
  };
}
