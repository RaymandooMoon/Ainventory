import { getWeatherGlassScope } from './weatherSurfaceTheme.ts';

export type WeatherGlassPresetId =
  | 'clear'
  | 'cloudy'
  | 'rain'
  | 'sunshower'
  | 'thunderstorm'
  | 'dry_lightning'
  | 'mud_rain'
  | 'sleet'
  | 'snow'
  | 'coldwave'
  | 'heatwave'
  | 'typhoon'
  | 'earthquake';

export interface WeatherSimulationPresetMeta {
  readonly scenarioKey: string;
  readonly effectiveWeather: string;
  readonly glassPreset: WeatherGlassPresetId;
  readonly category: 'weather' | 'disaster';
  readonly ko: string;
  readonly en: string;
  readonly shortKo: string;
  readonly shortEn: string;
  readonly descKo: string;
  readonly descEn: string;
  readonly tempMin: number;
  readonly tempMax: number;
  readonly avgTemp: number;
  readonly windSpeed: number;
  readonly precipProb: number;
  readonly humidity: number;
  readonly weatherCode: number;
  readonly isRainy: boolean;
  readonly isSnowy: boolean;
  readonly isWindy: boolean;
}

/**
 * Canonical 13 Interactive Weather & Disaster Presets for Weather Glass & 3D Studio.
 * Legacy scenario keys (`warm_spring`, `windy_gale`) remain supported as aliases.
 */
export const WEATHER_SIMULATION_PRESETS: ReadonlyArray<WeatherSimulationPresetMeta> = [
  {
    scenarioKey: 'crisp_autumn',
    effectiveWeather: 'clear',
    glassPreset: 'clear',
    category: 'weather',
    ko: '맑음',
    en: 'Clear',
    shortKo: '맑음',
    shortEn: 'Clear',
    descKo: '청명한 햇살과 투명한 유리 질감',
    descEn: 'Crisp daylight with clear glass vibrancy',
    tempMin: 8,
    tempMax: 17,
    avgTemp: 13,
    windSpeed: 10,
    precipProb: 10,
    humidity: 46,
    weatherCode: 1,
    isRainy: false,
    isSnowy: false,
    isWindy: false,
  },
  {
    scenarioKey: 'cloudy_overcast',
    effectiveWeather: 'cloudy',
    glassPreset: 'cloudy',
    category: 'weather',
    ko: '흐림',
    en: 'Cloudy',
    shortKo: '흐림',
    shortEn: 'Cloudy',
    descKo: '부드러운 구름 확산광과 은은한 안개 유리',
    descEn: 'Diffused overcast sky with soft mist sheen',
    tempMin: 11,
    tempMax: 16,
    avgTemp: 14,
    windSpeed: 10,
    precipProb: 25,
    humidity: 66,
    weatherCode: 3,
    isRainy: false,
    isSnowy: false,
    isWindy: false,
  },
  {
    scenarioKey: 'rainy_cool',
    effectiveWeather: 'rain',
    glassPreset: 'rain',
    category: 'weather',
    ko: '비',
    en: 'Rain',
    shortKo: '비',
    shortEn: 'Rain',
    descKo: '차분한 빗줄기와 유리를 타고 흐르는 물방울',
    descEn: 'Steady slate rain with sliding glass droplets',
    tempMin: 9,
    tempMax: 13,
    avgTemp: 11,
    windSpeed: 18,
    precipProb: 82,
    humidity: 84,
    weatherCode: 61,
    isRainy: true,
    isSnowy: false,
    isWindy: false,
  },
  {
    scenarioKey: 'sunshower',
    effectiveWeather: 'sunshower',
    glassPreset: 'sunshower',
    category: 'weather',
    ko: '여우비',
    en: 'Sunshower',
    shortKo: '여우비',
    shortEn: 'Sunshower',
    descKo: '강렬한 황금빛 빛내림·무지개와 반짝이는 햇살비',
    descEn: 'Vivid golden god-rays, rainbow arc, and backlit sunlit rain',
    tempMin: 16,
    tempMax: 23,
    avgTemp: 20,
    windSpeed: 12,
    precipProb: 62,
    humidity: 72,
    weatherCode: 80,
    isRainy: true,
    isSnowy: false,
    isWindy: false,
  },
  {
    scenarioKey: 'thunderstorm',
    effectiveWeather: 'thunderstorm',
    glassPreset: 'thunderstorm',
    category: 'weather',
    ko: '천둥번개',
    en: 'Thunderstorm',
    shortKo: '천둥번개',
    shortEn: 'Thunder',
    descKo: '폭우와 불규칙하게 내리치는 번개 섬광',
    descEn: 'Heavy storm rain with irregular branching lightning strikes',
    tempMin: 14,
    tempMax: 19,
    avgTemp: 16,
    windSpeed: 29,
    precipProb: 95,
    humidity: 90,
    weatherCode: 95,
    isRainy: true,
    isSnowy: false,
    isWindy: true,
  },
  {
    scenarioKey: 'dry_lightning',
    effectiveWeather: 'dry_lightning',
    glassPreset: 'dry_lightning',
    category: 'weather',
    ko: '마른 번개',
    en: 'Dry Lightning',
    shortKo: '마른 번개',
    shortEn: 'Dry Bolt',
    descKo: '비 없는 마른 하늘에 불규칙하게 번쩍이는 건뇌',
    descEn: 'Clear dry sky with zero rain and irregular dry lightning bolts',
    tempMin: 18,
    tempMax: 26,
    avgTemp: 22,
    windSpeed: 16,
    precipProb: 8,
    humidity: 36,
    weatherCode: 1,
    isRainy: false,
    isSnowy: false,
    isWindy: false,
  },
  {
    scenarioKey: 'mud_rain',
    effectiveWeather: 'mud_rain',
    glassPreset: 'mud_rain',
    category: 'weather',
    ko: '황사비',
    en: 'Mud Rain',
    shortKo: '황사비',
    shortEn: 'Mud Rain',
    descKo: '황사 먼지 안개와 흙빗방울이 복합적으로 내리는 날씨',
    descEn: 'Compound swirling yellow silk-dust haze combined with muddy rain',
    tempMin: 12,
    tempMax: 18,
    avgTemp: 15,
    windSpeed: 21,
    precipProb: 75,
    humidity: 74,
    weatherCode: 61,
    isRainy: true,
    isSnowy: false,
    isWindy: true,
  },
  {
    scenarioKey: 'sleet',
    effectiveWeather: 'sleet',
    glassPreset: 'sleet',
    category: 'weather',
    ko: '진눈깨비',
    en: 'Sleet',
    shortKo: '진눈깨비',
    shortEn: 'Sleet',
    descKo: '차가운 빗줄기와 진눈깨비 날씨(앱에서는 서리 없이 빗방울만 표시)',
    descEn: 'Cold sleet weather (plain rain droplets in the app, without frost)',
    tempMin: -1,
    tempMax: 3,
    avgTemp: 1,
    windSpeed: 17,
    precipProb: 85,
    humidity: 86,
    weatherCode: 68,
    isRainy: true,
    isSnowy: true,
    isWindy: false,
  },
  {
    scenarioKey: 'snowy_winter',
    effectiveWeather: 'snow',
    glassPreset: 'snow',
    category: 'weather',
    ko: '눈',
    en: 'Snow',
    shortKo: '눈',
    shortEn: 'Snow',
    descKo: '눈이 오는 날씨(앱에서는 차분한 흐림 톤만 유지)',
    descEn: 'Snowy weather (calm overcast glass in the app, without snow or frost)',
    tempMin: -4,
    tempMax: 1,
    avgTemp: -1,
    windSpeed: 12,
    precipProb: 85,
    humidity: 76,
    weatherCode: 73,
    isRainy: false,
    isSnowy: true,
    isWindy: false,
  },
  {
    scenarioKey: 'winter_cold',
    effectiveWeather: 'coldwave',
    glassPreset: 'coldwave',
    category: 'weather',
    ko: '한파',
    en: 'Coldwave',
    shortKo: '한파',
    shortEn: 'Coldwave',
    descKo: '매우 추운 한파 날씨(앱에서는 차분한 흐림 톤만 유지)',
    descEn: 'Sub-zero cold wave weather (calm overcast glass in the app, without frost)',
    tempMin: -10,
    tempMax: -4,
    avgTemp: -7,
    windSpeed: 28,
    precipProb: 10,
    humidity: 34,
    weatherCode: 0,
    isRainy: false,
    isSnowy: false,
    isWindy: true,
  },
  {
    scenarioKey: 'summer_heatwave',
    effectiveWeather: 'heatwave',
    glassPreset: 'heatwave',
    category: 'weather',
    ko: '폭염',
    en: 'Heatwave',
    shortKo: '폭염',
    shortEn: 'Heatwave',
    descKo: '강렬한 폭염 태양광과 아지랑이 열기 왜곡',
    descEn: 'Intense midsummer solar glare with rising heat-haze shimmer',
    tempMin: 26,
    tempMax: 34,
    avgTemp: 31,
    windSpeed: 8,
    precipProb: 10,
    humidity: 68,
    weatherCode: 0,
    isRainy: false,
    isSnowy: false,
    isWindy: false,
  },
  {
    scenarioKey: 'typhoon',
    effectiveWeather: 'typhoon',
    glassPreset: 'typhoon',
    category: 'disaster',
    ko: '태풍',
    en: 'Typhoon',
    shortKo: '태풍',
    shortEn: 'Typhoon',
    descKo: '초강력 사선 폭풍우, 돌풍 파편과 바람 흔들림 재해 시뮬레이션',
    descEn: 'Severe slanted gale rain, swirling wind debris, and gust sway',
    tempMin: 18,
    tempMax: 23,
    avgTemp: 20,
    windSpeed: 76,
    precipProb: 100,
    humidity: 96,
    weatherCode: 99,
    isRainy: true,
    isSnowy: false,
    isWindy: true,
  },
  {
    scenarioKey: 'earthquake',
    effectiveWeather: 'earthquake',
    glassPreset: 'earthquake',
    category: 'disaster',
    ko: '지진',
    en: 'Earthquake',
    shortKo: '지진',
    shortEn: 'Earthquake',
    descKo: '불규칙 P·S파 지진동, 낙하 분진과 유리 미세 균열 재해 시뮬레이션',
    descEn: 'Procedural P/S-wave seismic tremor, dust plumes, and hairline glass stress',
    tempMin: 14,
    tempMax: 20,
    avgTemp: 17,
    windSpeed: 12,
    precipProb: 5,
    humidity: 48,
    weatherCode: 2,
    isRainy: false,
    isSnowy: false,
    isWindy: false,
  },
];

const PRESET_BY_KEY = new Map<string, WeatherSimulationPresetMeta>(
  WEATHER_SIMULATION_PRESETS.map((p) => [p.scenarioKey, p])
);

export function getWeatherSimulationPreset(
  scenarioOrMode?: string | null
): WeatherSimulationPresetMeta | null {
  if (!scenarioOrMode) return null;
  const key = String(scenarioOrMode).trim().toLowerCase();
  const direct = PRESET_BY_KEY.get(key);
  if (direct) return direct;
  return WEATHER_SIMULATION_PRESETS.find((p) => p.effectiveWeather === key) ?? null;
}

export function resolveWeatherGlassPreset(
  effectiveWeather?: string | null,
  scenarioKey?: string | null
): WeatherGlassPresetId {
  const sc = String(scenarioKey || '').trim().toLowerCase();
  if (sc === 'sunshower') return 'sunshower';
  if (sc === 'thunderstorm') return 'thunderstorm';
  if (sc === 'dry_lightning') return 'dry_lightning';
  if (sc === 'mud_rain') return 'mud_rain';
  if (sc === 'sleet') return 'sleet';
  if (sc === 'typhoon') return 'typhoon';
  if (sc === 'earthquake') return 'earthquake';
  if (sc === 'snowy_winter') return 'snow';
  if (sc === 'winter_cold') return 'coldwave';
  if (sc === 'summer_heatwave') return 'heatwave';
  if (sc === 'rainy_cool') return 'rain';
  if (sc === 'cloudy_overcast') return 'cloudy';
  if (sc === 'windy_gale') return 'cloudy';

  const mode = String(effectiveWeather || '').trim().toLowerCase();
  switch (mode) {
    case 'sunshower':
    case 'thunderstorm':
    case 'dry_lightning':
    case 'mud_rain':
    case 'sleet':
    case 'snow':
    case 'coldwave':
    case 'heatwave':
    case 'typhoon':
    case 'earthquake':
    case 'rain':
    case 'cloudy':
      return mode;
    default:
      return 'clear';
  }
}

export function isRainLikeWeather(mode?: string | null): boolean {
  const m = String(mode || '').trim().toLowerCase();
  return (
    m === 'rain' ||
    m === 'rainy_cool' ||
    m === 'sunshower' ||
    m === 'thunderstorm' ||
    m === 'mud_rain' ||
    m === 'sleet' ||
    m === 'typhoon'
  );
}

export function isDisasterWeather(mode?: string | null): boolean {
  const m = String(mode || '').trim().toLowerCase();
  return m === 'typhoon' || m === 'earthquake';
}

export function hasLightningWeather(mode?: string | null): boolean {
  const m = String(mode || '').trim().toLowerCase();
  return m === 'thunderstorm' || m === 'dry_lightning';
}

// ============================================================================
// Irregular Lightning Engine (Non-periodic strikes + multi-flash bursts)
// ============================================================================

export interface LightningSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  isBranch: boolean;
}

export interface LightningFrameState {
  /** 0..1 instantaneous sky & glass illumination flash intensity */
  flashIntensity: number;
  /** 0..1 crisp bolt visibility opacity */
  boltAlpha: number;
  /** Normalized 0..1 horizontal origin of current strike */
  strikeOriginX: number;
  /** Active bolt geometry (in normalized [0..1] viewport coordinates) */
  segments: ReadonlyArray<LightningSegment>;
  /** Monotonic strike ID (increments on each new main strike) */
  strikeId: number;
}

/**
 * Generates realistic multi-segment jagged branching lightning geometry
 * in normalized [0..1] x [0..1] viewport coordinates.
 */
export function generateLightningBoltSegments(
  originX: number,
  targetY: number,
  rng: () => number = Math.random
): LightningSegment[] {
  const segments: LightningSegment[] = [];
  const mainSteps = 10 + Math.floor(rng() * 5);
  let cx = Math.min(0.88, Math.max(0.12, originX));
  let cy = 0.0;
  const endY = Math.min(0.76, Math.max(0.42, targetY));

  for (let i = 0; i < mainSteps; i += 1) {
    const progress = (i + 1) / mainSteps;
    const ny = endY * progress;
    const jitter = (rng() - 0.5) * 0.095;
    const nx = Math.min(0.94, Math.max(0.06, cx + jitter));
    const width = Math.max(1.0, (1 - progress * 0.52) * 2.8);

    segments.push({
      x1: cx,
      y1: cy,
      x2: nx,
      y2: ny,
      width,
      isBranch: false,
    });

    // Spawn irregular diagonal offshoot forks on mid-segments
    if (i >= 1 && i <= mainSteps - 3 && rng() < 0.48) {
      let bx = nx;
      let by = ny;
      const dir = rng() > 0.5 ? 1 : -1;
      const branchSteps = 2 + Math.floor(rng() * 3);
      for (let b = 0; b < branchSteps; b += 1) {
        const bnx = Math.min(0.96, Math.max(0.04, bx + dir * (0.028 + rng() * 0.05)));
        const bny = Math.min(0.88, by + 0.045 + rng() * 0.06);
        segments.push({
          x1: bx,
          y1: by,
          x2: bnx,
          y2: bny,
          width: Math.max(0.65, width * (0.55 - b * 0.1)),
          isBranch: true,
        });
        bx = bnx;
        by = bny;
      }
    }

    cx = nx;
    cy = ny;
  }

  return segments;
}

/**
 * Irregular non-periodic lightning controller.
 * Avoids metronomic intervals by combining exponential/skewed inter-strike gaps
 * with occasional rapid double/triple return-stroke re-flashes.
 */
export class IrregularLightningController {
  private cooldownSec: number;
  private remainingBurstFlashes = 0;
  private burstDelaySec = 0;
  private flashIntensity = 0;
  private boltAlpha = 0;
  private strikeOriginX = 0.5;
  private segments: LightningSegment[] = [];
  private strikeId = 0;
  private readonly rng: () => number;

  constructor(rng: () => number = Math.random, initialDelaySec?: number) {
    this.rng = rng;
    this.cooldownSec = initialDelaySec ?? 0.35 + rng() * 0.85;
  }

  private sampleNextIntervalSec(isDry: boolean): number {
    // Skewed non-uniform random gap: sometimes quick (~1.1s), sometimes long eerie pause (~5.2s)
    const u1 = Math.max(0.04, this.rng());
    const u2 = this.rng();
    const base = isDry ? 1.35 : 1.05;
    const span = isDry ? 4.2 : 3.6;
    const skewed = Math.pow(u1, 0.72) * span + u2 * 0.65;
    return base + skewed;
  }

  step(dtSec: number, isDry = false): LightningFrameState {
    const dt = Math.min(0.08, Math.max(0, dtSec));

    // Exponential optical decay for flash and ionized bolt channel
    this.flashIntensity = Math.max(0, this.flashIntensity - dt * (3.8 + this.flashIntensity * 2.2));
    this.boltAlpha = Math.max(0, this.boltAlpha - dt * 2.9);

    if (this.remainingBurstFlashes > 0) {
      this.burstDelaySec -= dt;
      if (this.burstDelaySec <= 0) {
        this.remainingBurstFlashes -= 1;
        this.burstDelaySec = 0.065 + this.rng() * 0.125;
        this.flashIntensity = Math.min(1, 0.62 + this.rng() * 0.38);
        this.boltAlpha = Math.min(1, 0.78 + this.rng() * 0.22);
      }
    } else {
      this.cooldownSec -= dt;
      if (this.cooldownSec <= 0) {
        this.strikeId += 1;
        this.strikeOriginX = 0.14 + this.rng() * 0.72;
        const reachY = isDry ? 0.44 + this.rng() * 0.24 : 0.52 + this.rng() * 0.28;
        this.segments = generateLightningBoltSegments(this.strikeOriginX, reachY, this.rng);
        this.flashIntensity = 0.86 + this.rng() * 0.14;
        this.boltAlpha = 1.0;

        // 58% chance of rapid double/triple return-stroke flicker
        const roll = this.rng();
        if (roll < 0.22) {
          this.remainingBurstFlashes = 2;
          this.burstDelaySec = 0.07 + this.rng() * 0.09;
        } else if (roll < 0.58) {
          this.remainingBurstFlashes = 1;
          this.burstDelaySec = 0.08 + this.rng() * 0.11;
        } else {
          this.remainingBurstFlashes = 0;
        }
        this.cooldownSec = this.sampleNextIntervalSec(isDry);
      }
    }

    return {
      flashIntensity: this.flashIntensity,
      boltAlpha: this.boltAlpha,
      strikeOriginX: this.strikeOriginX,
      segments: this.segments,
      strikeId: this.strikeId,
    };
  }
}

// ============================================================================
// Procedural Seismic Tremor Engine (Earthquake P-wave + S-wave bursts)
// ============================================================================

export interface SeismicFrameState {
  /** Horizontal offset in CSS px (clamped for readability) */
  offsetX: number;
  /** Vertical offset in CSS px (clamped for readability) */
  offsetY: number;
  /** Subtle rotation in degrees */
  rotationDeg: number;
  /** Normalized 0..1 seismic intensity envelope */
  intensity: number;
}

export class SeismicTremorController {
  private elapsedSec = 0;
  private burstTimerSec = 0.25;
  private burstEnergy = 0.65;
  private readonly rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  step(dtSec: number, reducedMotion = false): SeismicFrameState {
    if (reducedMotion) {
      return { offsetX: 0, offsetY: 0, rotationDeg: 0, intensity: 0 };
    }
    const dt = Math.min(0.08, Math.max(0, dtSec));
    this.elapsedSec += dt;

    // Damped burst envelope with irregular aftershocks
    this.burstEnergy = Math.max(0.14, this.burstEnergy * Math.exp(-dt * 1.15));
    this.burstTimerSec -= dt;
    if (this.burstTimerSec <= 0) {
      this.burstEnergy = 0.68 + this.rng() * 0.32;
      this.burstTimerSec = 1.9 + this.rng() * 2.8;
    }

    const t = this.elapsedSec;
    // High-frequency P-wave + lower-frequency lateral S-wave superposition
    const pWave = Math.sin(t * 34.5) * 0.45 + Math.cos(t * 47.2) * 0.35;
    const sWaveX = Math.sin(t * 15.8) * 0.65 + Math.sin(t * 23.1 + 1.4) * 0.35;
    const sWaveY = Math.cos(t * 19.4 + 0.7) * 0.55 + Math.sin(t * 29.7) * 0.3;

    const amp = this.burstEnergy;
    const offsetX = Math.max(-5.5, Math.min(5.5, (sWaveX * 3.8 + pWave * 1.1) * amp));
    const offsetY = Math.max(-4.0, Math.min(4.0, (sWaveY * 2.6 + pWave * 0.9) * amp));
    const rotationDeg = Math.max(-0.55, Math.min(0.55, sWaveX * 0.38 * amp));

    return {
      offsetX,
      offsetY,
      rotationDeg,
      intensity: amp,
    };
  }
}

// ============================================================================
// Weather Glass Preference & Live Global Weather Broadcast
// ============================================================================

export const WEATHER_GLASS_STORAGE_KEY = 'ainventory_weather_glass_enabled_v2';
export const WEATHER_GLASS_EVENT = 'ainventory:weather-glass-updated';
export const WEATHER_GLASS_STATE_EVENT = 'ainventory:weather-glass-state';

export interface ActiveWeatherGlassState {
  glassPreset: WeatherGlassPresetId;
  effectiveWeather: string;
  scenarioKey: string;
  isDark: boolean;
  isOutdoor: boolean;
  enabled: boolean;
}

let currentActiveGlassState: ActiveWeatherGlassState = {
  glassPreset: 'clear',
  effectiveWeather: 'clear',
  scenarioKey: 'live',
  isDark: false,
  isOutdoor: true,
  enabled: true,
};

export function getStoredWeatherGlassEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage?.getItem(WEATHER_GLASS_STORAGE_KEY);
    if (raw === null || raw === '') return true;
    return raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

export function saveStoredWeatherGlassEnabled(enabled: boolean): boolean {
  const safe = Boolean(enabled);
  currentActiveGlassState = { ...currentActiveGlassState, enabled: safe };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(WEATHER_GLASS_STORAGE_KEY, safe ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    try {
      window.dispatchEvent(new CustomEvent(WEATHER_GLASS_EVENT, { detail: safe }));
      window.dispatchEvent(
        new CustomEvent(WEATHER_GLASS_STATE_EVENT, { detail: currentActiveGlassState })
      );
    } catch {
      // ignore dispatch errors
    }
  }
  return safe;
}

export function resolveAppGlassPreset(preset: WeatherGlassPresetId): WeatherGlassPresetId {
  if (getWeatherGlassScope() === 'site') return preset;
  if (preset === 'snow' || preset === 'coldwave') return 'cloudy';
  if (preset === 'sleet') return 'rain';
  return preset;
}

export function getActiveWeatherGlassState(): ActiveWeatherGlassState {
  const effectivePreset = resolveAppGlassPreset(currentActiveGlassState.glassPreset);
  if (effectivePreset === currentActiveGlassState.glassPreset) {
    return currentActiveGlassState;
  }
  return { ...currentActiveGlassState, glassPreset: effectivePreset };
}

export function publishActiveWeatherGlassState(
  patch: Partial<ActiveWeatherGlassState>
): ActiveWeatherGlassState {
  const rawPreset = patch.glassPreset ?? currentActiveGlassState.glassPreset;
  const resolvedPreset = resolveAppGlassPreset(rawPreset);
  const next: ActiveWeatherGlassState = {
    ...currentActiveGlassState,
    ...patch,
    glassPreset: resolvedPreset,
    enabled:
      patch.enabled !== undefined ? Boolean(patch.enabled) : getStoredWeatherGlassEnabled(),
  };
  currentActiveGlassState = next;
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-weather-glass-preset', next.glassPreset);
    document.documentElement.setAttribute(
      'data-weather-glass-active',
      next.enabled ? 'true' : 'false'
    );
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(WEATHER_GLASS_STATE_EVENT, { detail: next }));
    } catch {
      // ignore
    }
  }
  return next;
}
