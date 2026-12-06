import type { SolarEphemerisState, StageOpticalRegime } from './stageLightingEngine.ts';
import type { TimeOfDayPhase } from './tomorrowPromptPolicy.ts';
import type { WeatherSurfaceState } from './weatherSurfaceTheme.ts';

export type CelestialBodyKind = 'sun' | 'moon' | 'none';

export interface OutdoorSkyApertureSpec {
  /** Skyline / roofline height in 3:4 photo coordinates (0..100%) */
  readonly horizonYPct: number;
  /** Soft lower feather edge of the sky-dome atmospheric color wash (0..100%) */
  readonly skyBandBottomPct: number;
  /** Left bound of unobstructed open sky for celestial arc (0..100%) */
  readonly arcMinXPct: number;
  /** Right bound of unobstructed open sky for celestial arc (0..100%) */
  readonly arcMaxXPct: number;
  /** Calibrated focal X for sunrise glow & rising sun (0..100%) */
  readonly sunriseXPct: number;
  /** Calibrated focal X for sunset glow & setting sun (0..100%) */
  readonly sunsetXPct: number;
  /** Calibrated focal X for night moonrise/culmination (0..100%) */
  readonly moonXPct: number;
  /** True on cyberpunk neon outdoor scenes where signage remains primary light */
  readonly isCyberNeon?: boolean;
}

export interface LunarPhaseInfo {
  /** Normalized synodic lunar cycle 0..1 (0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter) */
  readonly phase: number;
  /** Illuminated fraction 0..1 */
  readonly illumination: number;
  /** Waxing (true) vs waning (false) */
  readonly isWaxing: boolean;
  /** SVG path (in 64x64 viewBox, r=24 at 32,32) for the lit lunar disc mask */
  readonly litMaskPath: string;
}

export interface OutdoorCelestialFrame {
  readonly phase: TimeOfDayPhase;
  readonly body: CelestialBodyKind;
  /** Horizontal celestial body center inside photo/stage frame (0..100%) */
  readonly xPct: number;
  /** Vertical celestial body center inside photo/stage frame (0..100%) */
  readonly yPct: number;
  /** Horizon baseline for sunset/sunrise glow band (0..100%) */
  readonly horizonYPct: number;
  /** Soft atmospheric wash lower boundary (0..100%) */
  readonly skyBandBottomPct: number;
  /** Effective visibility 0..1 of direct sun/moon disc & corona (attenuated by clouds/rain/fog/snow) */
  readonly bodyVisibility: number;
  /** Effective visibility 0..1 of upper-sky starfield (night clear skies only) */
  readonly starOpacity: number;
  /** 0..1 intensity of warm golden-hour sunset grading, horizon band & sunbeams */
  readonly sunsetIntensity: number;
  /** 0..1 intensity of cool-rose dawn sunrise grading & mist */
  readonly sunriseIntensity: number;
  /** 0..1 intensity of nocturnal twilight sky & moonlight reflection */
  readonly nightIntensity: number;
  /** 0..1 intensity of daytime solar atmospheric corona */
  readonly daySunIntensity: number;
  /** Optical sunbeam angle (deg) radiating from sun toward stage floor */
  readonly sunbeamAngleDeg: number;
  /** Astronomical moon phase metadata */
  readonly moonPhase: LunarPhaseInfo;
  /** True when scene is a neon-dominant outdoor backdrop */
  readonly isCyberNeon: boolean;
}

const DEFAULT_OUTDOOR_APERTURE: OutdoorSkyApertureSpec = {
  horizonYPct: 44,
  skyBandBottomPct: 58,
  arcMinXPct: 28,
  arcMaxXPct: 71,
  sunriseXPct: 32,
  sunsetXPct: 68,
  moonXPct: 68,
};

/**
 * Calibrated open-sky aperture map for all 8 outdoor architectural stages (`isOutdoor: true`),
 * keeping the rising/setting Sun, Moon, and starfield cleanly framed inside open sky windows
 * across both mobile portrait cover-crops and desktop frames without colliding with
 * foreground building walls, the center avatar silhouette, or left/right HUD rails.
 */
export const OUTDOOR_SKY_APERTURE_MAP: Readonly<Record<string, OutdoorSkyApertureSpec>> = {
  b_seoul_plaza_outdoor: {
    horizonYPct: 44,
    skyBandBottomPct: 58,
    arcMinXPct: 62,
    arcMaxXPct: 74,
    sunriseXPct: 64,
    sunsetXPct: 70,
    moonXPct: 69,
  },
  a_hannam_terrace_outdoor: {
    horizonYPct: 45,
    skyBandBottomPct: 60,
    arcMinXPct: 26,
    arcMaxXPct: 71,
    sunriseXPct: 31,
    sunsetXPct: 68,
    moonXPct: 31,
  },
  s_palais_royal_outdoor: {
    horizonYPct: 47,
    skyBandBottomPct: 60,
    arcMinXPct: 26,
    arcMaxXPct: 62,
    sunriseXPct: 30,
    sunsetXPct: 36,
    moonXPct: 32,
  },
  a_sunset_rooftop: {
    horizonYPct: 48,
    skyBandBottomPct: 62,
    arcMinXPct: 26,
    arcMaxXPct: 71,
    sunriseXPct: 31,
    sunsetXPct: 68,
    moonXPct: 68,
  },
  b_brick_courtyard: {
    horizonYPct: 35,
    skyBandBottomPct: 50,
    arcMinXPct: 60,
    arcMaxXPct: 73,
    sunriseXPct: 63,
    sunsetXPct: 69,
    moonXPct: 68,
  },
  b_stone_courtyard_outdoor: {
    horizonYPct: 34,
    skyBandBottomPct: 48,
    arcMinXPct: 29,
    arcMaxXPct: 69,
    sunriseXPct: 33,
    sunsetXPct: 66,
    moonXPct: 66,
  },
  s_cyber_megacity_plaza: {
    horizonYPct: 40,
    skyBandBottomPct: 54,
    arcMinXPct: 29,
    arcMaxXPct: 70,
    sunriseXPct: 33,
    sunsetXPct: 67,
    moonXPct: 67,
    isCyberNeon: true,
  },
  a_cyber_neon_alley: {
    horizonYPct: 38,
    skyBandBottomPct: 52,
    arcMinXPct: 47,
    arcMaxXPct: 53,
    sunriseXPct: 50,
    sunsetXPct: 50,
    moonXPct: 50,
    isCyberNeon: true,
  },
};

const SYNODIC_MONTH_DAYS = 29.530588853;
const KNOWN_NEW_MOON_UTC_MS = Date.UTC(2000, 0, 6, 18, 14, 0);
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function getOutdoorSkyAperture(backgroundId: string | null | undefined): OutdoorSkyApertureSpec {
  if (!backgroundId) return DEFAULT_OUTDOOR_APERTURE;
  return OUTDOOR_SKY_APERTURE_MAP[backgroundId] || DEFAULT_OUTDOOR_APERTURE;
}

/**
 * Computes astronomical synodic lunar phase and an exact SVG mask path (`viewBox 0 0 64 64`, `r=24`).
 */
export function computeLunarPhaseInfo(timestampMs: number = Date.now()): LunarPhaseInfo {
  const safeMs = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  const daysSinceEpoch = (safeMs - KNOWN_NEW_MOON_UTC_MS) / DAY_MS;
  const rawPhase = ((daysSinceEpoch % SYNODIC_MONTH_DAYS) + SYNODIC_MONTH_DAYS) % SYNODIC_MONTH_DAYS;
  const phase = rawPhase / SYNODIC_MONTH_DAYS; // 0..1
  const illumination = 0.5 * (1 - Math.cos(2 * Math.PI * phase));
  const isWaxing = phase < 0.5;

  // Keep ultra-dark new moon softly recognizable as a delicate luminous crescent sliver
  const visualPhase =
    phase < 0.09 ? 0.09 : phase > 0.91 ? 0.91 : phase;

  const r = 24;
  const cx = 32;
  const topY = 8;
  const botY = 56;

  let litMaskPath: string;
  if (Math.abs(visualPhase - 0.5) < 0.025) {
    // Full moon
    litMaskPath = `M ${cx} ${topY} A ${r} ${r} 0 1 1 ${cx} ${botY} A ${r} ${r} 0 1 1 ${cx} ${topY} Z`;
  } else {
    const rx = Math.abs(Math.cos(2 * Math.PI * visualPhase)) * r;
    if (visualPhase < 0.5) {
      // Waxing: right outer semicircle lit
      const termSweep = visualPhase < 0.25 ? 0 : 1;
      const terminator =
        rx < 0.45
          ? `L ${cx} ${topY}`
          : `A ${rx.toFixed(2)} ${r} 0 0 ${termSweep} ${cx} ${topY}`;
      litMaskPath = `M ${cx} ${topY} A ${r} ${r} 0 0 1 ${cx} ${botY} ${terminator} Z`;
    } else {
      // Waning: left outer semicircle lit
      const termSweep = visualPhase < 0.75 ? 0 : 1;
      const terminator =
        rx < 0.45
          ? `L ${cx} ${topY}`
          : `A ${rx.toFixed(2)} ${r} 0 0 ${termSweep} ${cx} ${topY}`;
      litMaskPath = `M ${cx} ${topY} A ${r} ${r} 0 0 0 ${cx} ${botY} ${terminator} Z`;
    }
  }

  return {
    phase,
    illumination,
    isWaxing,
    litMaskPath,
  };
}

export interface ResolveOutdoorSkyPhaseParams {
  readonly explicitTodOverride?: TimeOfDayPhase | null;
  readonly scenarioKey?: string | null;
  readonly weatherSurface?: Pick<WeatherSurfaceState, 'surface' | 'timePhase' | 'disabled'> | null;
  readonly solar: SolarEphemerisState;
  readonly clockNowMs?: number;
}

/**
 * Resolves the authoritative outdoor sky time-of-day phase (`sunrise | day | sunset | night`),
 * keeping the outdoor stage sky in 100% lockstep with:
 * 1. Explicit `?tod=` / `__AINVENTORY_TOD_OVERRIDE__` overrides
 * 2. Weather Dynamic Island scenario previews (e.g. `golden_hour`, `winter_cold`)
 * 3. Live weather surface state (`golden_hour` / `clear_night`)
 * 4. Real astronomical Open-Meteo / NOAA `sunriseMs` and `sunsetMs` ephemeris
 */
export function resolveOutdoorSkyPhase(params: ResolveOutdoorSkyPhaseParams): TimeOfDayPhase {
  if (
    params.explicitTodOverride === 'sunrise' ||
    params.explicitTodOverride === 'day' ||
    params.explicitTodOverride === 'sunset' ||
    params.explicitTodOverride === 'night'
  ) {
    return params.explicitTodOverride;
  }

  const scenario = String(params.scenarioKey || 'live').trim().toLowerCase();
  const ws = params.weatherSurface || null;
  const nowMs =
    typeof params.clockNowMs === 'number' && Number.isFinite(params.clockNowMs)
      ? params.clockNowMs
      : params.solar.timestampMs;

  if (scenario && scenario !== 'live') {
    if (scenario === 'golden_hour' || ws?.surface === 'golden_hour' || ws?.timePhase === 'golden') {
      return 'sunset';
    }
    if (scenario === 'frost_morning' || ws?.surface === 'frost_morning') {
      return 'sunrise';
    }
    if (scenario === 'clear_night' || ws?.surface === 'clear_night' || ws?.timePhase === 'night') {
      return 'night';
    }
    return 'day';
  }

  const { sunriseMs, sunsetMs } = params.solar;
  const distToSunrise = Math.abs(nowMs - sunriseMs);
  const distToSunset = Math.abs(nowMs - sunsetMs);

  // Sync live Weather Surface golden_hour / clear_night immediately so HUD glass & sky never conflict
  if (ws && !ws.disabled) {
    if (ws.surface === 'golden_hour' || ws.timePhase === 'golden') {
      return distToSunrise < distToSunset ? 'sunrise' : 'sunset';
    }
    if (ws.surface === 'clear_night' || ws.timePhase === 'night') {
      // Allow evening twilight sunset window (up to 28m after sunset) to stay sunset before deepening into night
      if (nowMs >= sunsetMs - 52 * MIN_MS && nowMs <= sunsetMs + 28 * MIN_MS) {
        return 'sunset';
      }
      return 'night';
    }
  }

  // Real astronomical sunrise / sunset / night windows anchored to Open-Meteo or NOAA ephemeris
  if (nowMs >= sunriseMs - 32 * MIN_MS && nowMs <= sunriseMs + 48 * MIN_MS) {
    return 'sunrise';
  }
  if (nowMs >= sunsetMs - 52 * MIN_MS && nowMs <= sunsetMs + 30 * MIN_MS) {
    return 'sunset';
  }
  if (nowMs < sunriseMs - 32 * MIN_MS || nowMs > sunsetMs + 30 * MIN_MS) {
    return 'night';
  }
  return 'day';
}

function resolveWeatherCelestialClarity(
  opticalRegime: StageOpticalRegime,
  weatherSurface?: Pick<WeatherSurfaceState, 'surface'> | null
): { bodyClarity: number; starClarity: number } {
  const surface = weatherSurface?.surface;
  if (
    surface === 'typhoon' ||
    surface === 'thunderstorm' ||
    surface === 'rain' ||
    surface === 'blizzard_coldwave' ||
    surface === 'sleet_freezing' ||
    opticalRegime === 'rain'
  ) {
    return { bodyClarity: 0.14, starClarity: 0 };
  }
  if (
    surface === 'fog_mist' ||
    surface === 'snow' ||
    surface === 'drizzle' ||
    opticalRegime === 'bright_fog' ||
    opticalRegime === 'snow'
  ) {
    return { bodyClarity: 0.24, starClarity: 0 };
  }
  if (surface === 'cloudy_overcast' || opticalRegime === 'bright_overcast') {
    return { bodyClarity: 0.32, starClarity: 0.08 };
  }
  if (surface === 'yellow_dust') {
    return { bodyClarity: 0.56, starClarity: 0.22 };
  }
  if (surface === 'sunshower' || surface === 'sunbreak' || opticalRegime === 'sunshower') {
    return { bodyClarity: 0.76, starClarity: 0.35 };
  }
  return { bodyClarity: 1.0, starClarity: 1.0 };
}

export interface ResolveOutdoorCelestialFrameParams {
  readonly backgroundId?: string | null;
  readonly phase: TimeOfDayPhase;
  readonly solar: SolarEphemerisState;
  readonly opticalRegime: StageOpticalRegime;
  readonly weatherSurface?: Pick<WeatherSurfaceState, 'surface' | 'timePhase' | 'disabled'> | null;
  readonly clockNowMs?: number;
  readonly isCyberNeon?: boolean;
  readonly useDefaultWideAperture?: boolean;
}

/**
 * Computes normalized sky-dome coordinates, atmospheric intensities, sunbeam vector,
 * and lunar phase for rendering live rising/setting Sun, Moon, Stars, and Golden Hour skies
 * on all outdoor architectural backdrops.
 */
export function resolveOutdoorCelestialFrame(
  params: ResolveOutdoorCelestialFrameParams
): OutdoorCelestialFrame {
  const aperture = params.useDefaultWideAperture
    ? DEFAULT_OUTDOOR_APERTURE
    : getOutdoorSkyAperture(params.backgroundId);
  const isCyberNeon = Boolean(params.isCyberNeon ?? aperture.isCyberNeon);
  const nowMs =
    typeof params.clockNowMs === 'number' && Number.isFinite(params.clockNowMs)
      ? params.clockNowMs
      : params.solar.timestampMs;

  const { bodyClarity, starClarity } = resolveWeatherCelestialClarity(
    params.opticalRegime,
    params.weatherSurface
  );
  const moonPhase = computeLunarPhaseInfo(nowMs);

  const { sunriseMs, sunsetMs } = params.solar;
  const daylightSpanMs = Math.max(6 * 3_600_000, sunsetMs - sunriseMs);
  const dayProgress = clamp((nowMs - sunriseMs) / daylightSpanMs, 0, 1);

  // Night progress from sunset (0.0) across midnight (0.5) to next sunrise (1.0)
  const nightSpanMs = Math.max(6 * 3_600_000, DAY_MS - daylightSpanMs);
  const elapsedNightMs =
    nowMs >= sunsetMs ? nowMs - sunsetMs : nowMs + DAY_MS - sunsetMs;
  const nightProgress = clamp(elapsedNightMs / nightSpanMs, 0, 1);

  const spanX = aperture.arcMaxXPct - aperture.arcMinXPct;
  const topY = Math.max(9, aperture.horizonYPct - 29);
  const lowHorizonSunY = Math.max(15, aperture.horizonYPct - 12.5);
  const lowHorizonMoonY = Math.max(13, aperture.horizonYPct - 16);

  let body: CelestialBodyKind = 'sun';
  let xPct = aperture.sunsetXPct;
  let yPct = lowHorizonSunY;
  let sunsetIntensity = 0;
  let sunriseIntensity = 0;
  let nightIntensity = 0;
  let daySunIntensity = 0;

  if (params.phase === 'sunset') {
    body = 'sun';
    // Gently descend toward skyline horizon as time approaches sunset; stay iconic when previewed
    const nearWindowT = clamp((nowMs - (sunsetMs - 52 * MIN_MS)) / (82 * MIN_MS), 0, 1);
    const effectiveT = nowMs >= sunsetMs - 65 * MIN_MS && nowMs <= sunsetMs + 45 * MIN_MS ? nearWindowT : 0.62;
    xPct = clamp(aperture.sunsetXPct + (effectiveT - 0.5) * Math.min(8, spanX * 0.22), aperture.arcMinXPct, aperture.arcMaxXPct);
    yPct = clamp(lowHorizonSunY - 4.5 + effectiveT * 7.5, topY + 4, aperture.horizonYPct - 5.5);
    sunsetIntensity = isCyberNeon ? 0.55 : 1.0;
  } else if (params.phase === 'sunrise') {
    body = 'sun';
    const nearWindowT = clamp((nowMs - (sunriseMs - 32 * MIN_MS)) / (80 * MIN_MS), 0, 1);
    const effectiveT = nowMs >= sunriseMs - 45 * MIN_MS && nowMs <= sunriseMs + 60 * MIN_MS ? nearWindowT : 0.45;
    xPct = clamp(aperture.sunriseXPct + (effectiveT - 0.5) * Math.min(8, spanX * 0.22), aperture.arcMinXPct, aperture.arcMaxXPct);
    yPct = clamp(lowHorizonSunY + 2.5 - effectiveT * 7.5, topY + 4, aperture.horizonYPct - 6.0);
    sunriseIntensity = isCyberNeon ? 0.42 : 0.96;
  } else if (params.phase === 'night') {
    body = 'moon';
    const inRealNight = nowMs < sunriseMs - 20 * MIN_MS || nowMs > sunsetMs + 20 * MIN_MS;
    const effectiveNightT = inRealNight ? nightProgress : 0.36;
    const lunarArcHeight = Math.sin(effectiveNightT * Math.PI);
    // Avoid parking the moon dead-center over the avatar's head unless narrow alley canyon
    const rawMoonX =
      spanX > 16
        ? aperture.moonXPct + (effectiveNightT - 0.5) * Math.min(14, spanX * 0.35)
        : aperture.moonXPct;
    xPct = clamp(rawMoonX, aperture.arcMinXPct, aperture.arcMaxXPct);
    yPct = clamp(lowHorizonMoonY - lunarArcHeight * (lowHorizonMoonY - topY), topY, lowHorizonMoonY);
    nightIntensity = isCyberNeon ? 0.45 : 1.0;
  } else {
    body = 'sun';
    const solarArcHeight = Math.sin(clamp(dayProgress, 0.08, 0.92) * Math.PI);
    xPct = clamp(aperture.arcMinXPct + spanX * dayProgress, aperture.arcMinXPct, aperture.arcMaxXPct);
    yPct = clamp(lowHorizonSunY - solarArcHeight * (lowHorizonSunY - topY), topY, lowHorizonSunY);
    daySunIntensity = isCyberNeon ? 0.16 : 0.78;
  }

  // Sunbeam direction pointing diagonally from celestial X down toward stage center (50%)
  const sunbeamAngleDeg = clamp((50 - xPct) * 0.62, -26, 26);

  const bodyVisibility = clamp(
    bodyClarity *
      (params.phase === 'night'
        ? isCyberNeon
          ? 0.78
          : 0.96
        : params.phase === 'sunset' || params.phase === 'sunrise'
          ? isCyberNeon
            ? 0.58
            : 1.0
          : isCyberNeon
            ? 0.22
            : 0.85),
    0,
    1
  );

  const starOpacity =
    params.phase === 'night'
      ? clamp(starClarity * (isCyberNeon ? 0.62 : 0.92), 0, 1)
      : 0;

  return {
    phase: params.phase,
    body,
    xPct,
    yPct,
    horizonYPct: aperture.horizonYPct,
    skyBandBottomPct: aperture.skyBandBottomPct,
    bodyVisibility,
    starOpacity,
    sunsetIntensity,
    sunriseIntensity,
    nightIntensity,
    daySunIntensity,
    sunbeamAngleDeg,
    moonPhase,
    isCyberNeon,
  };
}

/**
 * Computes the calibrated outdoor photograph CSS filter string combining dynamic lighting
 * brightness with sunrise/sunset/night color temperature grading.
 */
export function buildOutdoorPhotoFilterCss(params: {
  readonly phase: TimeOfDayPhase;
  readonly baseBrightness: number;
  readonly isDark: boolean;
  readonly isCyberNeon: boolean;
  readonly baseSaturate?: number;
}): string {
  const b = clamp(params.baseBrightness, 0.34, 1.32);
  if (params.isCyberNeon) {
    const sat = clamp(params.baseSaturate ?? 1.12, 0.4, 1.25);
    return `brightness(${b.toFixed(3)}) contrast(1.06) saturate(${sat.toFixed(3)})`;
  }

  if (params.phase === 'sunset') {
    const sunsetB = clamp(b * (params.isDark ? 0.84 : 0.88), 0.52, 1.12);
    return `brightness(${sunsetB.toFixed(3)}) contrast(1.07) saturate(1.24) sepia(0.32) hue-rotate(-14deg)`;
  }
  if (params.phase === 'sunrise') {
    const sunriseB = clamp(b * (params.isDark ? 0.9 : 0.95), 0.58, 1.18);
    return `brightness(${sunriseB.toFixed(3)}) contrast(1.04) saturate(1.13) sepia(0.16) hue-rotate(-8deg)`;
  }
  if (params.phase === 'night') {
    const nightB = clamp(b * (params.isDark ? 0.46 : 0.54), 0.34, 0.68);
    return `brightness(${nightB.toFixed(3)}) contrast(1.14) saturate(0.76) hue-rotate(12deg)`;
  }
  return `brightness(${b.toFixed(3)}) contrast(1.02) saturate(1.02)`;
}

/** Deterministic upper-sky star coordinates (0..100 X, 0..42 Y) across 3 staggered twinkle groups */
export interface CelestialStarPoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly opacity: number;
  readonly group: 1 | 2 | 3;
}

export const OUTDOOR_ZENITH_STARS: readonly CelestialStarPoint[] = [
  { id: 's01', x: 7.5, y: 5.5, r: 0.9, opacity: 0.78, group: 1 },
  { id: 's02', x: 14.2, y: 11.4, r: 1.25, opacity: 0.92, group: 2 },
  { id: 's03', x: 19.8, y: 4.2, r: 0.75, opacity: 0.68, group: 3 },
  { id: 's04', x: 25.4, y: 16.8, r: 0.85, opacity: 0.74, group: 1 },
  { id: 's05', x: 31.0, y: 7.6, r: 1.35, opacity: 0.96, group: 2 },
  { id: 's06', x: 36.8, y: 13.5, r: 0.7, opacity: 0.64, group: 3 },
  { id: 's07', x: 42.6, y: 5.1, r: 1.05, opacity: 0.85, group: 1 },
  { id: 's08', x: 48.2, y: 11.9, r: 0.8, opacity: 0.72, group: 2 },
  { id: 's09', x: 53.7, y: 6.4, r: 1.2, opacity: 0.9, group: 3 },
  { id: 's10', x: 59.1, y: 15.2, r: 0.75, opacity: 0.66, group: 1 },
  { id: 's11', x: 64.8, y: 4.8, r: 1.15, opacity: 0.88, group: 2 },
  { id: 's12', x: 70.4, y: 10.6, r: 0.85, opacity: 0.76, group: 3 },
  { id: 's13', x: 76.2, y: 5.9, r: 1.3, opacity: 0.94, group: 1 },
  { id: 's14', x: 82.5, y: 13.8, r: 0.8, opacity: 0.7, group: 2 },
  { id: 's15', x: 88.4, y: 7.2, r: 1.1, opacity: 0.84, group: 3 },
  { id: 's16', x: 93.2, y: 16.4, r: 0.75, opacity: 0.65, group: 1 },
  { id: 's17', x: 11.6, y: 21.8, r: 0.7, opacity: 0.56, group: 3 },
  { id: 's18', x: 28.5, y: 24.4, r: 0.95, opacity: 0.66, group: 1 },
  { id: 's19', x: 45.4, y: 20.6, r: 0.7, opacity: 0.58, group: 2 },
  { id: 's20', x: 62.2, y: 23.2, r: 0.9, opacity: 0.64, group: 3 },
  { id: 's21', x: 79.6, y: 22.1, r: 0.75, opacity: 0.6, group: 1 },
  { id: 's22', x: 90.8, y: 25.0, r: 0.85, opacity: 0.58, group: 2 },
  { id: 's23', x: 22.0, y: 9.2, r: 0.65, opacity: 0.62, group: 2 },
  { id: 's24', x: 68.0, y: 18.4, r: 0.65, opacity: 0.6, group: 1 },
] as const;
