/**
 * Carries the waves of the silk scene behind the sign-in to the moving logo in front of it, and a touch on the
 * logo back to the scene, so that both show one and the same wave.
 */
/** How fast a wave runs, in heights of the screen per second. */
export interface WaveSpeed {
  readonly across: number;
  readonly up: number;
}

export interface LogoWaveLink {
  /** Set by the logo while it moves; the scene calls it for every ring it draws (place 0..1 across and up). */
  onWave: ((u: number, v: number, strength: number) => void) | null;
  /** Set by the scene: draws a wave that began on the logo. */
  pulseAt: ((u: number, v: number, strength: number) => void) | null;
  /** Set by the scene: one gentle wave from the marble. */
  pulseFromMarble: (() => void) | null;
  /** Set by the scene: the speed of its wave now. */
  speed: (() => WaveSpeed) | null;
}

export function createLogoWaveLink(): LogoWaveLink {
  return { onWave: null, pulseAt: null, pulseFromMarble: null, speed: null };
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
): WaveSpeed {
  const texelsPerSecond = Math.sqrt(0.6) * 60;
  return {
    across: (texelsPerSecond / Math.max(1, gridWidth)) * Math.max(0.1, aspect),
    up: texelsPerSecond / Math.max(1, gridHeight),
  };
}
