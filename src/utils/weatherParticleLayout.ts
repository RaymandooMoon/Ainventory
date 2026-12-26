import {
  resolveWeatherGlassSurface,
  type WeatherSurfaceState,
} from './weatherSurfaceTheme.ts';

export interface ParticleSeed {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly w: number;
  readonly dur: number;
  readonly delay: number;
  readonly alpha: number;
  readonly sway: number;
}

export interface WindowDropSeed {
  readonly x: number;
  readonly dur: number;
  readonly delay: number;
  readonly scale: number;
}

// Deterministic low-discrepancy interleaved horizontal seeds so every prefix
// .slice(0, n) (even compact n=5..10) spans left, center, and right evenly.
export const WEATHER_PARTICLE_SEEDS: readonly ParticleSeed[] = [
  { x: 9, y: 24, size: 3.4, w: 1.3, dur: 4.1, delay: -0.4, alpha: 0.88, sway: 6 },
  { x: 91, y: 54, size: 3.2, w: 1.3, dur: 4.0, delay: -2.0, alpha: 0.86, sway: -6 },
  { x: 51, y: 36, size: 2.9, w: 1.25, dur: 4.4, delay: -1.3, alpha: 0.82, sway: 5 },
  { x: 27, y: 62, size: 2.4, w: 1.15, dur: 4.8, delay: -2.9, alpha: 0.74, sway: -5 },
  { x: 73, y: 28, size: 3.1, w: 1.35, dur: 3.9, delay: -1.0, alpha: 0.86, sway: 6 },
  { x: 17, y: 48, size: 2.2, w: 1.1, dur: 5.0, delay: -3.4, alpha: 0.68, sway: -4 },
  { x: 83, y: 34, size: 2.8, w: 1.25, dur: 4.3, delay: -0.7, alpha: 0.82, sway: 6 },
  { x: 39, y: 20, size: 3.6, w: 1.4, dur: 3.7, delay: -1.7, alpha: 0.9, sway: 5 },
  { x: 63, y: 58, size: 2.5, w: 1.2, dur: 4.6, delay: -2.4, alpha: 0.76, sway: -6 },
  { x: 6, y: 66, size: 2.0, w: 1.05, dur: 5.3, delay: -3.6, alpha: 0.62, sway: 4 },
  { x: 95, y: 30, size: 2.6, w: 1.2, dur: 4.5, delay: -1.4, alpha: 0.8, sway: -5 },
  { x: 45, y: 64, size: 2.1, w: 1.1, dur: 5.1, delay: -3.1, alpha: 0.66, sway: -5 },
  { x: 57, y: 26, size: 3.3, w: 1.3, dur: 4.2, delay: -0.5, alpha: 0.84, sway: 7 },
  { x: 21, y: 38, size: 2.7, w: 1.2, dur: 3.8, delay: -2.6, alpha: 0.78, sway: 5 },
  { x: 79, y: 60, size: 2.3, w: 1.15, dur: 4.9, delay: -3.8, alpha: 0.7, sway: -6 },
  { x: 33, y: 44, size: 3.0, w: 1.3, dur: 4.1, delay: -1.1, alpha: 0.84, sway: 6 },
  { x: 68, y: 22, size: 3.5, w: 1.35, dur: 3.9, delay: -1.9, alpha: 0.88, sway: -5 },
  { x: 87, y: 46, size: 2.4, w: 1.15, dur: 4.7, delay: -2.8, alpha: 0.74, sway: 4 },
];

// Interleaved left/right/center order so compact slices (n=4..6) span the full glass pane.
export const WEATHER_WINDOW_DROP_SEEDS: readonly WindowDropSeed[] = [
  { x: 11, dur: 4.4, delay: -0.6, scale: 1.05 },
  { x: 89, dur: 4.9, delay: -2.4, scale: 0.88 },
  { x: 39, dur: 4.8, delay: -1.7, scale: 0.95 },
  { x: 61, dur: 5.5, delay: -3.8, scale: 0.9 },
  { x: 24, dur: 5.2, delay: -2.9, scale: 0.85 },
  { x: 76, dur: 4.2, delay: -1.1, scale: 1.1 },
];

function getAboveBarParticleCount(state: WeatherSurfaceState, compact: boolean): number {
  if (
    state.particles === 'none' ||
    state.particles === 'rain-streaks' ||
    state.particles === 'drizzle-mist'
  ) {
    return 0;
  }
  if (state.particles === 'night-stars') return compact ? 5 : 8;
  if (state.particles === 'wind-ribbons') return compact ? 4 : 7;
  const base =
    state.severity === 'heavy' ? 18 : state.severity === 'light' ? 10 : 14;
  return compact ? Math.max(6, Math.round(base * 0.55)) : base;
}

function getInGlassRainCount(state: WeatherSurfaceState, compact: boolean): number {
  if (
    state.particles !== 'rain-streaks' &&
    state.particles !== 'drizzle-mist' &&
    state.particles !== 'sleet-mix'
  ) {
    return 0;
  }
  if (state.particles === 'sleet-mix') return compact ? 5 : 8;
  const base =
    state.severity === 'heavy' ? 18 : state.severity === 'light' ? 10 : 14;
  return compact ? Math.max(6, Math.round(base * 0.6)) : base;
}

export function selectWeatherParticleLayout(
  state: WeatherSurfaceState,
  compact = false,
  hideParticles = false
): {
  aboveSeeds: readonly ParticleSeed[];
  inGlassRainSeeds: readonly ParticleSeed[];
  windowDrops: readonly WindowDropSeed[];
} {
  const glassState = resolveWeatherGlassSurface(state);
  if (glassState.disabled) {
    return { aboveSeeds: [], inGlassRainSeeds: [], windowDrops: [] };
  }
  const aboveCount = hideParticles ? 0 : getAboveBarParticleCount(glassState, compact);
  const inGlassRainCount = getInGlassRainCount(glassState, compact);
  const dropCount =
    inGlassRainCount === 0 ? 0 : compact ? 4 : glassState.severity === 'heavy' ? 6 : 5;
  return {
    aboveSeeds: WEATHER_PARTICLE_SEEDS.slice(0, aboveCount),
    inGlassRainSeeds: WEATHER_PARTICLE_SEEDS.slice(0, inGlassRainCount),
    windowDrops: WEATHER_WINDOW_DROP_SEEDS.slice(0, dropCount),
  };
}
