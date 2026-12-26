import {
  resolveWeatherGlassSurface,
  type WeatherSurfaceState,
} from './weatherSurfaceTheme.ts';

export type StageWeatherKind = 'none' | 'rain' | 'snow' | 'wind' | 'sleet';
export type StageWeatherLevel = 'light' | 'medium' | 'heavy';
export type StageWeatherDeviceTier = 'low' | 'mid' | 'high';

export interface StageWeatherInput {
  readonly weatherMode?: string | null;
  readonly scenarioKey?: string | null;
  readonly currentPrecipitation?: number | null;
  readonly precipitation?: number | null;
  readonly rainMm?: number | null;
  readonly currentSnowfall?: number | null;
  readonly snowfall?: number | null;
  readonly currentIntervalSec?: number | null;
  readonly windSpeed?: number | null;
  readonly currentWindSpeed?: number | null;
  readonly windSpeedMs?: number | null;
  readonly windUnit?: 'kmh' | 'ms' | null;
  readonly tier?: StageWeatherDeviceTier | null;
}

export interface StageWeatherProfile {
  readonly kind: StageWeatherKind;
  readonly level: StageWeatherLevel;
  readonly count: number;
  readonly size: number;
  readonly sizeNear: number;
  readonly sizeMid: number;
  readonly sizeFar: number;
  readonly speed: number;
  readonly opacity: number;
  readonly tilt: number;
}

export interface PrecipSeed {
  readonly normX: number;
  readonly normY: number;
  readonly z: number;
  readonly speed: number;
  readonly phase: number;
  readonly depthTier: 0 | 1 | 2;
  readonly sizeJitter: number;
  readonly isSpeckSlot: boolean;
}

export interface PaneMaskRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export const MAX_GLASS_MASK_RECTS = 16;
export const STAGE_FIGURE_WEATHER_OPACITY = 0.45;
export const STAGE_FACE_WEATHER_OPACITY = 0.28;
export const STAGE_CLOTHES_WEATHER_OPACITY = 0.42;

export const STAGE_DEPTH_OPACITY = {
  far: 0.62,
  mid: 0.85,
  near: 1.0,
} as const;

export const STAGE_PRECIP_CAMERA = {
  fovDeg: 38,
  camPosY: 1.42,
  camPosZ: 4.55,
  lookAtY: 1.02,
  marginX: 1.12,
  marginY: 1.02,
  minDepth: 1.4,
} as const;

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

function clampNum(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function toFiniteNonNeg(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function resolveWeatherDeviceTier(input?: {
  isSoftwareGl?: boolean;
  hardwareConcurrency?: number | null;
  deviceMemory?: number | null;
}): StageWeatherDeviceTier {
  if (input?.isSoftwareGl) return 'low';
  const mem = toFiniteNonNeg(input?.deviceMemory);
  const cores = toFiniteNonNeg(input?.hardwareConcurrency);
  if ((mem !== null && mem > 0 && mem <= 3) || (cores !== null && cores > 0 && cores <= 4)) {
    return 'low';
  }
  if ((mem !== null && mem > 0 && mem <= 6) || (cores !== null && cores > 0 && cores <= 6)) {
    return 'mid';
  }
  if (mem === null && cores === null) return 'mid';
  return 'high';
}

function normalizeStageWeatherKind(mode: string, scenario: string): StageWeatherKind {
  if (
    mode === 'sleet' ||
    scenario === 'sleet' ||
    scenario === 'sleet_freezing'
  ) {
    return 'sleet';
  }
  if (
    mode === 'rain' ||
    mode === 'drizzle' ||
    mode === 'sunshower' ||
    mode === 'thunderstorm' ||
    mode === 'mud_rain' ||
    mode === 'typhoon' ||
    scenario === 'rainy_cool' ||
    scenario === 'drizzle' ||
    scenario === 'sunshower' ||
    scenario === 'thunderstorm' ||
    scenario === 'mud_rain' ||
    scenario === 'typhoon'
  ) {
    return 'rain';
  }
  if (
    mode === 'snow' ||
    scenario === 'snowy_winter' ||
    scenario === 'snow'
  ) {
    return 'snow';
  }
  if (
    mode === 'wind' ||
    mode === 'coldwave' ||
    mode === 'yellow_dust' ||
    scenario === 'windy_gale' ||
    scenario === 'winter_cold' ||
    scenario === 'yellow_dust'
  ) {
    return 'wind';
  }
  return 'none';
}

function readHourlyRate(rawVal: unknown, intervalSec: number | null): number | null {
  const v = toFiniteNonNeg(rawVal);
  if (v === null) return null;
  if (intervalSec !== null && intervalSec > 0) {
    return v * (3600 / intervalSec);
  }
  return v;
}

function readWindMs(input: StageWeatherInput): number | null {
  const explicitMs = toFiniteNonNeg(input.windSpeedMs);
  if (explicitMs !== null) return explicitMs;
  const raw = toFiniteNonNeg(input.currentWindSpeed ?? input.windSpeed);
  if (raw === null) return null;
  return input.windUnit === 'ms' ? raw : raw / 3.6;
}

function resolveScenarioDefaultLevel(mode: string, scenario: string): StageWeatherLevel {
  if (
    mode === 'typhoon' ||
    mode === 'thunderstorm' ||
    scenario === 'typhoon' ||
    scenario === 'thunderstorm'
  ) {
    return 'heavy';
  }
  if (
    mode === 'drizzle' ||
    mode === 'sunshower' ||
    scenario === 'drizzle' ||
    scenario === 'sunshower'
  ) {
    return 'light';
  }
  return 'medium';
}

const LEVEL_INDEX: Readonly<Record<StageWeatherLevel, 0 | 1 | 2>> = {
  light: 0,
  medium: 1,
  heavy: 2,
};

const COUNT_TABLE: Readonly<
  Record<Exclude<StageWeatherKind, 'none'>, Readonly<Record<StageWeatherDeviceTier, readonly [number, number, number]>>>
> = {
  // Spawned with 1.12x horizontal x 1.02x vertical margin (~87.5% inside frame)
  // to hit visible targets at 393x640: rain 45/80/130, snow 45/75/120 (low tier ~70%).
  rain: {
    low: [37, 64, 104],
    mid: [52, 92, 149],
    high: [56, 98, 158],
  },
  sleet: {
    low: [37, 64, 104],
    mid: [52, 92, 149],
    high: [56, 98, 158],
  },
  snow: {
    low: [37, 61, 97],
    mid: [52, 86, 138],
    high: [56, 92, 146],
  },
  // Split 50/50 wisps (even) + tumbling leaf/dust specks (odd) -> >= 6/10/16 wisps & specks visible.
  wind: {
    low: [16, 26, 40],
    mid: [18, 28, 42],
    high: [20, 30, 44],
  },
};

function seededPrecipHash(n: number): number {
  const s = Math.sin(n) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Deterministic interleaved precipitation seeds shared by the GPU shader and unit tests.
 * `normX` uses golden-ratio spacing across [-0.5, 0.5] so every prefix and wind split
 * keeps uniform frame coverage; odd indices double as wind specks.
 */
export function generatePrecipSeeds(count: number): PrecipSeed[] {
  const total = Math.max(0, Math.floor(count));
  const seeds: PrecipSeed[] = [];
  for (let i = 0; i < total; i += 1) {
    const f1 = seededPrecipHash((i + 1) * 12.9898);
    const f2 = seededPrecipHash((i + 7) * 78.233);
    const f3 = seededPrecipHash((i + 19) * 37.719);
    const f4 = seededPrecipHash((i + 31) * 53.173);

    const isSpeckSlot = i % 2 === 1;
    const slotIdx = Math.floor(i / 2);
    const rawX = slotIdx * 0.61803398875 + (isSpeckSlot ? 0.37 : 0.09);
    const normX = rawX - Math.floor(rawX) - 0.5;

    const tierSlot = i % 10;
    const depthTier: 0 | 1 | 2 = tierSlot < 4 ? 0 : tierSlot < 8 ? 1 : 2;
    const z =
      depthTier === 0
        ? -2.4 + f3 * 1.15
        : depthTier === 1
          ? -0.8 + f3 * 1.3
          : 0.85 + f3 * 0.8;

    seeds.push({
      normX,
      normY: f2,
      z,
      speed: 0.78 + f4 * 0.44,
      phase: f1,
      depthTier,
      sizeJitter: 0.78 + (i % 5) * 0.11,
      isSpeckSlot,
    });
  }
  return seeds;
}

/**
 * Visible frustum bounds and spawn spans (width + 12%) at world depth `z`.
 */
export function computePrecipDepthBounds(input: {
  z: number;
  aspect: number;
  lookAtY?: number;
  fovDeg?: number;
  camPosY?: number;
  camPosZ?: number;
  marginX?: number;
  marginY?: number;
}): {
  depthAtZ: number;
  visW: number;
  visH: number;
  spanX: number;
  spanY: number;
  centerY: number;
  topY: number;
} {
  const fovDeg = input.fovDeg ?? STAGE_PRECIP_CAMERA.fovDeg;
  const camPosY = input.camPosY ?? STAGE_PRECIP_CAMERA.camPosY;
  const camPosZ = input.camPosZ ?? STAGE_PRECIP_CAMERA.camPosZ;
  const lookAtY = input.lookAtY ?? STAGE_PRECIP_CAMERA.lookAtY;
  const marginX = input.marginX ?? STAGE_PRECIP_CAMERA.marginX;
  const marginY = input.marginY ?? STAGE_PRECIP_CAMERA.marginY;
  const tanHalfFov = Math.tan((fovDeg * 0.5 * Math.PI) / 180);
  const depthAtZ = Math.max(STAGE_PRECIP_CAMERA.minDepth, camPosZ - input.z);
  const visH = 2 * depthAtZ * tanHalfFov;
  const visW = visH * Math.max(0.1, input.aspect);
  const centerY = camPosY + (depthAtZ / camPosZ) * (lookAtY - camPosY);
  const spanX = visW * marginX;
  const spanY = visH * marginY;
  const topY = centerY + spanY * 0.5;
  return { depthAtZ, visW, visH, spanX, spanY, centerY, topY };
}

/**
 * Projects a normalized precipitation origin to top-down screen UV matching STUDIO_PRECIP_VERT.
 */
export function projectPrecipOriginToScreen(input: {
  normX: number;
  normY: number;
  z: number;
  aspect: number;
  mode?: 'fall' | 'wind';
  timeSec?: number;
  speed?: number;
  tilt?: number;
  lookAtY?: number;
}): {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
  inFrame: boolean;
  spanX: number;
  spanY: number;
} {
  const { camPosY, camPosZ, fovDeg } = STAGE_PRECIP_CAMERA;
  const lookAtY = input.lookAtY ?? STAGE_PRECIP_CAMERA.lookAtY;
  const bounds = computePrecipDepthBounds({
    z: input.z,
    aspect: input.aspect,
    lookAtY,
  });
  const timeSec = input.timeSec ?? 0;
  const speed = input.speed ?? 0;
  const tilt = input.tilt ?? 0;
  const fract = (n: number) => n - Math.floor(n);

  let x: number;
  let y: number;
  if (input.mode === 'wind') {
    const prog = fract(input.normX + 0.5 + (timeSec * speed) / bounds.spanX);
    x = (prog - 0.5) * bounds.spanX;
    y = bounds.centerY + (input.normY - 0.5) * (bounds.visH * 0.86);
  } else {
    const prog = fract(input.normY + (timeSec * speed) / bounds.spanY);
    y = bounds.topY - prog * bounds.spanY;
    const xShift = ((y - bounds.centerY) * tilt) / bounds.spanX;
    x = (fract(input.normX + 0.5 - xShift) - 0.5) * bounds.spanX;
  }

  const fy = lookAtY - camPosY;
  const fz = -camPosZ;
  const fLen = Math.hypot(fy, fz) || 1;
  const fwdY = fy / fLen;
  const fwdZ = fz / fLen;
  const upY = -fwdZ;
  const upZ = fwdY;

  const relY = y - camPosY;
  const relZ = input.z - camPosZ;
  const depth = relY * fwdY + relZ * fwdZ;
  const camY = relY * upY + relZ * upZ;
  const tanHalfFov = Math.tan((fovDeg * 0.5 * Math.PI) / 180);
  const halfH = Math.max(0.0001, depth * tanHalfFov);
  const halfW = halfH * Math.max(0.1, input.aspect);
  const u = 0.5 + 0.5 * (x / halfW);
  const v = 0.5 - 0.5 * (camY / halfH);
  return {
    x,
    y,
    z: input.z,
    u,
    v,
    inFrame: depth > 0 && u >= 0 && u <= 1 && v >= 0 && v <= 1,
    spanX: bounds.spanX,
    spanY: bounds.spanY,
  };
}

/**
 * Pure weather particle profile resolver for the outfit stage (3D WebGL & 2D fallback).
 * Thresholds: rain <1 / 1..4 / >4 mm/h, snow <0.5 / 0.5..2 / >2 cm/h, wind <6 / 6..12 / >12 m/s.
 */
export function resolveStageWeatherProfile(input: StageWeatherInput): StageWeatherProfile {
  const mode = String(input.weatherMode || '').trim().toLowerCase();
  const scenario = String(input.scenarioKey || '').trim().toLowerCase();
  const kind = normalizeStageWeatherKind(mode, scenario);

  if (kind === 'none') {
    return {
      kind: 'none',
      level: 'light',
      count: 0,
      size: 0,
      sizeNear: 0,
      sizeMid: 0,
      sizeFar: 0,
      speed: 0,
      opacity: 0,
      tilt: 0,
    };
  }

  const tier: StageWeatherDeviceTier = input.tier || 'mid';
  const isLive = !scenario || scenario === 'live';
  const intervalSec = toFiniteNonNeg(input.currentIntervalSec);
  const windMs = readWindMs(input);

  const precipMmH = readHourlyRate(
    input.currentPrecipitation ?? input.precipitation ?? input.rainMm,
    intervalSec
  );
  const snowCmH = readHourlyRate(
    input.currentSnowfall ?? input.snowfall ?? input.currentPrecipitation ?? input.precipitation,
    intervalSec
  );

  let level: StageWeatherLevel;
  if (kind === 'rain' || kind === 'sleet') {
    if (precipMmH !== null && (isLive || precipMmH > 0)) {
      level = precipMmH < 1 ? 'light' : precipMmH <= 4 ? 'medium' : 'heavy';
    } else {
      level = resolveScenarioDefaultLevel(mode, scenario);
    }
  } else if (kind === 'snow') {
    if (snowCmH !== null && (isLive || snowCmH > 0)) {
      level = snowCmH < 0.5 ? 'light' : snowCmH <= 2 ? 'medium' : 'heavy';
    } else {
      level = resolveScenarioDefaultLevel(mode, scenario);
    }
  } else {
    if (windMs !== null && (isLive || windMs > 0)) {
      level = windMs < 6 ? 'light' : windMs <= 12 ? 'medium' : 'heavy';
    } else {
      level = resolveScenarioDefaultLevel(mode, scenario);
    }
  }

  const idx = LEVEL_INDEX[level];
  const count = COUNT_TABLE[kind][tier][idx];
  const opacity = ([0.7, 0.85, 0.95] as const)[idx];
  const isTyphoon = mode === 'typhoon' || scenario === 'typhoon';

  if (kind === 'rain') {
    const defaultTilt = ([0.1, 0.18, 0.32] as const)[idx];
    const baseTilt =
      windMs !== null ? clampNum(0.06 + windMs * 0.024, 0.06, 0.68) : defaultTilt;
    const sizeNear = ([26, 36, 48] as const)[idx];
    const sizeMid = ([18, 25, 33] as const)[idx];
    const sizeFar = ([12, 16, 21] as const)[idx];
    return {
      kind,
      level,
      count,
      size: sizeNear,
      sizeNear,
      sizeMid,
      sizeFar,
      speed: ([0.85, 1.1, 1.42] as const)[idx],
      opacity,
      tilt: round3(isTyphoon ? Math.max(0.56, baseTilt) : baseTilt),
    };
  }

  if (kind === 'sleet') {
    const defaultTilt = ([0.12, 0.2, 0.34] as const)[idx];
    const baseTilt =
      windMs !== null ? clampNum(0.08 + windMs * 0.024, 0.08, 0.62) : defaultTilt;
    const sizeNear = ([26, 36, 48] as const)[idx];
    const sizeMid = ([18, 25, 33] as const)[idx];
    const sizeFar = ([12, 16, 21] as const)[idx];
    return {
      kind,
      level,
      count,
      size: sizeNear,
      sizeNear,
      sizeMid,
      sizeFar,
      speed: ([0.95, 1.2, 1.5] as const)[idx],
      opacity,
      tilt: round3(baseTilt),
    };
  }

  if (kind === 'snow') {
    const defaultTilt = ([0.04, 0.1, 0.22] as const)[idx];
    const baseTilt =
      windMs !== null ? clampNum(0.02 + windMs * 0.022, 0.02, 0.52) : defaultTilt;
    const sizeNear = ([7, 9, 11] as const)[idx];
    const sizeMid = ([4.5, 6, 7] as const)[idx];
    const sizeFar = ([2.6, 3.2, 4] as const)[idx];
    return {
      kind,
      level,
      count,
      size: sizeNear,
      sizeNear,
      sizeMid,
      sizeFar,
      speed: ([0.72, 0.95, 1.22] as const)[idx],
      opacity,
      tilt: round3(baseTilt),
    };
  }

  const sizeNear = ([126, 172, 218] as const)[idx];
  const sizeMid = ([110, 150, 190] as const)[idx];
  const sizeFar = ([94, 128, 162] as const)[idx];
  return {
    kind: 'wind',
    level,
    count,
    size: sizeMid,
    sizeNear,
    sizeMid,
    sizeFar,
    speed: ([0.8, 1.15, 1.55] as const)[idx],
    opacity,
    tilt: 0.04,
  };
}

/**
 * Normalized top-down screen rectangles for the figure's face (upper fifth)
 * and torso/middle clothes so weather fades to <= 45% opacity over both.
 */
export function computeStageFigureZones(soleStageTopPct?: number | null): {
  faceRect: PaneMaskRect;
  torsoRect: PaneMaskRect;
} {
  const pct =
    typeof soleStageTopPct === 'number' && Number.isFinite(soleStageTopPct)
      ? soleStageTopPct
      : 85.5;
  const soleY = clampNum(pct / 100, 0.72, 0.96);
  const figH = clampNum(soleY - 0.16, 0.46, 0.74);
  const topY = soleY - figH;
  const faceBottomY = topY + figH * 0.2;
  const torsoBottomY = topY + figH * 0.72;
  return {
    faceRect: {
      left: 0.37,
      top: round3(topY),
      right: 0.63,
      bottom: round3(faceBottomY),
    },
    torsoRect: {
      left: 0.32,
      top: round3(faceBottomY),
      right: 0.68,
      bottom: round3(torsoBottomY),
    },
  };
}

function isHiddenMaskNode(el: HTMLElement, stopAt: HTMLElement): boolean {
  let cur: HTMLElement | null = el;
  while (cur) {
    if (
      cur.classList.contains('wg-decorator') ||
      cur.classList.contains('wg-three-scissor-overlay') ||
      cur.classList.contains('sr-only') ||
      cur.classList.contains('fg-sr-only') ||
      cur.hasAttribute('data-weather-scissor-glass-canvas')
    ) {
      return true;
    }
    const cs = window.getComputedStyle(cur);
    if (
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      Number.parseFloat(cs.opacity || '1') <= 0.01
    ) {
      return true;
    }
    if (
      cur.tagName !== 'svg' &&
      cs.overflow === 'hidden' &&
      cur.getBoundingClientRect().width <= 2 &&
      cur.getBoundingClientRect().height <= 2
    ) {
      return true;
    }
    if (cur === stopAt) break;
    cur = cur.parentElement;
  }
  return false;
}

function mergeOverlappingRects(rects: PaneMaskRect[], gapPx: number): PaneMaskRect[] {
  const out: PaneMaskRect[] = rects.map((r) => ({ ...r }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        const a = out[i];
        const b = out[j];
        const overlapsX = a.left - gapPx <= b.right && b.left - gapPx <= a.right;
        const overlapsY = a.top - gapPx <= b.bottom && b.top - gapPx <= a.bottom;
        if (overlapsX && overlapsY) {
          out[i] = {
            left: Math.min(a.left, b.left),
            top: Math.min(a.top, b.top),
            right: Math.max(a.right, b.right),
            bottom: Math.max(a.bottom, b.bottom),
          };
          out.splice(j, 1);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  return out;
}

function compactRectsToLimit(rects: PaneMaskRect[], maxRects: number): PaneMaskRect[] {
  const out = rects.slice();
  while (out.length > maxRects) {
    let bestI = 0;
    let bestJ = 1;
    let bestWaste = Infinity;
    for (let i = 0; i < out.length; i += 1) {
      const a = out[i];
      const areaA = (a.right - a.left) * (a.bottom - a.top);
      for (let j = i + 1; j < out.length; j += 1) {
        const b = out[j];
        const areaB = (b.right - b.left) * (b.bottom - b.top);
        const mergedArea =
          (Math.max(a.right, b.right) - Math.min(a.left, b.left)) *
          (Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top));
        const waste = mergedArea - areaA - areaB;
        if (waste < bestWaste) {
          bestWaste = waste;
          bestI = i;
          bestJ = j;
        }
      }
    }
    const a = out[bestI];
    const b = out[bestJ];
    out[bestI] = {
      left: Math.min(a.left, b.left),
      top: Math.min(a.top, b.top),
      right: Math.max(a.right, b.right),
      bottom: Math.max(a.bottom, b.bottom),
    };
    out.splice(bestJ, 1);
  }
  return out;
}

/**
 * Measures tight text glyph, icon, and badge boxes inside a glass pane in pane-local CSS px.
 * Call once per layout or content change, never inside an animation frame.
 */
export function collectPaneMaskRects(
  root: HTMLElement,
  options?: { padPx?: number; maxRects?: number }
): PaneMaskRect[] {
  if (typeof document === 'undefined' || typeof window === 'undefined') return [];
  const rootRect = root.getBoundingClientRect();
  if (rootRect.width <= 1 || rootRect.height <= 1) return [];

  const pad = options?.padPx ?? 2;
  const maxRects = options?.maxRects ?? MAX_GLASS_MASK_RECTS;
  const collected: PaneMaskRect[] = [];

  const pushDomRect = (r: DOMRect) => {
    if (r.width <= 0.5 || r.height <= 0.5) return;
    const left = clampNum(r.left - rootRect.left - pad, 0, rootRect.width);
    const top = clampNum(r.top - rootRect.top - pad, 0, rootRect.height);
    const right = clampNum(r.right - rootRect.left + pad, 0, rootRect.width);
    const bottom = clampNum(r.bottom - rootRect.top + pad, 0, rootRect.height);
    if (right - left <= 1 || bottom - top <= 1) return;
    collected.push({ left, top, right, bottom });
  };

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = node.nodeValue;
    const parent = node.parentElement;
    if (text && text.trim().length > 0 && parent && !isHiddenMaskNode(parent, root)) {
      const parentStyle = window.getComputedStyle(parent);
      if (Number.parseFloat(parentStyle.fontSize || '12') > 0.1) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = range.getClientRects();
        for (let i = 0; i < rects.length; i += 1) {
          pushDomRect(rects[i]);
        }
      }
    }
    node = walker.nextNode();
  }

  const iconNodes = root.querySelectorAll<Element>(
    'svg, .ui-bottom-tab-badge, .ui-bottom-tab-indicator, .atelier-weather-capsule-hint-dot'
  );
  for (let i = 0; i < iconNodes.length; i += 1) {
    const el = iconNodes[i];
    const checkEl = el instanceof HTMLElement ? el : el.parentElement;
    if (!checkEl || isHiddenMaskNode(checkEl, root)) continue;
    pushDomRect(el.getBoundingClientRect());
  }

  if (collected.length === 0) return [];
  const merged = mergeOverlappingRects(collected, 1.5);
  return compactRectsToLimit(merged, maxRects);
}

/**
 * Encodes pane-local exclusion boxes into a CSS alpha mask URL where empty glass stays
 * opaque (alpha=1) and masked text/icon boxes become transparent (alpha=0).
 */
export function buildGlassMaskSvgUrl(
  width: number,
  height: number,
  rects: readonly PaneMaskRect[]
): string | undefined {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 1 || height <= 1) {
    return undefined;
  }
  if (!rects || rects.length === 0) return undefined;
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const holes = rects
    .map((r) => {
      const rw = Math.max(0, r.right - r.left);
      const rh = Math.max(0, r.bottom - r.top);
      if (rw <= 0 || rh <= 0) return '';
      const rad = Math.min(4, rw * 0.5, rh * 0.5);
      return `<rect x='${round3(r.left)}' y='${round3(r.top)}' width='${round3(rw)}' height='${round3(rh)}' rx='${round3(rad)}' fill='black'/>`;
    })
    .join('');
  if (!holes) return undefined;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'><defs><mask id='m'><rect width='${w}' height='${h}' fill='white'/>${holes}</mask></defs><rect width='${w}' height='${h}' fill='white' mask='url(%23m)'/></svg>`;
  return `url("data:image/svg+xml,${svg}")`;
}

export const PANE_MASK_ATTRIBUTE_FILTER: readonly string[] = [
  'class',
  'style',
  'hidden',
  'aria-selected',
];

interface MutationRecordLike {
  readonly target: Node | null;
}

interface MutationObserverLike {
  observe(target: Node, options: MutationObserverInit): void;
  disconnect(): void;
}

interface ResizeObserverEntryLike {
  readonly target: Element;
}

interface ResizeObserverLike {
  observe(target: Element): void;
  unobserve(target: Element): void;
  disconnect(): void;
}

export interface PaneMaskWatcherOptions {
  readonly onDirty?: (pane: HTMLElement) => void;
  readonly isIgnoredTarget?: (pane: HTMLElement, target: Node | null) => boolean;
  readonly MutationObserverCtor?: new (
    callback: (records: MutationRecordLike[]) => void
  ) => MutationObserverLike;
  readonly ResizeObserverCtor?: new (
    callback: (entries: ResizeObserverEntryLike[]) => void
  ) => ResizeObserverLike;
}

export interface PaneMaskWatcher {
  register(pane: HTMLElement): void;
  unregister(pane: HTMLElement): void;
  markDirty(pane: HTMLElement): void;
  markAllDirty(): void;
  isDirty(pane: HTMLElement): boolean;
  consumeDirty(pane: HTMLElement): boolean;
  has(pane: HTMLElement): boolean;
  disconnect(): void;
}

function defaultIgnoreDecoratorTarget(_pane: HTMLElement, target: Node | null): boolean {
  if (!target) return false;
  const el =
    target.nodeType === 1
      ? (target as Element)
      : (target as { parentElement?: Element | null }).parentElement ?? null;
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(el.closest('.wg-decorator'));
}

/**
 * Watches each registered glass pane for DOM, text, attribute, resize, and transitionend changes.
 * Marks only the affected pane dirty so mask boxes are re-measured at most once per frame.
 */
export function createPaneMaskWatcher(options: PaneMaskWatcherOptions = {}): PaneMaskWatcher {
  const MoCtor =
    options.MutationObserverCtor ??
    (typeof MutationObserver !== 'undefined'
      ? (MutationObserver as unknown as new (
          callback: (records: MutationRecordLike[]) => void
        ) => MutationObserverLike)
      : undefined);
  const RoCtor =
    options.ResizeObserverCtor ??
    (typeof ResizeObserver !== 'undefined'
      ? (ResizeObserver as unknown as new (
          callback: (entries: ResizeObserverEntryLike[]) => void
        ) => ResizeObserverLike)
      : undefined);
  const isIgnored = options.isIgnoredTarget ?? defaultIgnoreDecoratorTarget;

  const entries = new Map<
    HTMLElement,
    { mo: MutationObserverLike | null; onTransitionEnd: () => void }
  >();
  const dirty = new Set<HTMLElement>();

  const markDirty = (pane: HTMLElement) => {
    if (!entries.has(pane)) return;
    dirty.add(pane);
    options.onDirty?.(pane);
  };

  const ro = RoCtor
    ? new RoCtor((resizeEntries) => {
        for (const entry of resizeEntries) {
          markDirty(entry.target as HTMLElement);
        }
      })
    : null;

  return {
    register(pane: HTMLElement) {
      if (entries.has(pane)) return;
      const onTransitionEnd = () => {
        markDirty(pane);
      };
      const mo = MoCtor
        ? new MoCtor((records) => {
            const relevant = records.some((rec) => !isIgnored(pane, rec.target));
            if (relevant) {
              markDirty(pane);
            }
          })
        : null;
      entries.set(pane, { mo, onTransitionEnd });
      dirty.add(pane);
      mo?.observe(pane, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...PANE_MASK_ATTRIBUTE_FILTER],
      });
      ro?.observe(pane);
      pane.addEventListener?.('transitionend', onTransitionEnd);
      // Labels that scroll inside the pane move without any DOM change.
      pane.addEventListener?.('scroll', onTransitionEnd, { capture: true, passive: true });
    },
    unregister(pane: HTMLElement) {
      const rec = entries.get(pane);
      if (!rec) return;
      rec.mo?.disconnect();
      ro?.unobserve(pane);
      pane.removeEventListener?.('transitionend', rec.onTransitionEnd);
      pane.removeEventListener?.('scroll', rec.onTransitionEnd, { capture: true });
      entries.delete(pane);
      dirty.delete(pane);
    },
    markDirty,
    markAllDirty() {
      for (const pane of entries.keys()) {
        dirty.add(pane);
        options.onDirty?.(pane);
      }
    },
    isDirty(pane: HTMLElement) {
      return dirty.has(pane);
    },
    consumeDirty(pane: HTMLElement) {
      return dirty.delete(pane);
    },
    has(pane: HTMLElement) {
      return entries.has(pane);
    },
    disconnect() {
      for (const [pane, rec] of entries) {
        rec.mo?.disconnect();
        ro?.unobserve(pane);
        pane.removeEventListener?.('transitionend', rec.onTransitionEnd);
        pane.removeEventListener?.('scroll', rec.onTransitionEnd, { capture: true });
      }
      ro?.disconnect();
      entries.clear();
      dirty.clear();
    },
  };
}
