import type { StageWeatherKind } from './stageWeatherGl.ts';
import type { WeatherSurfaceSeverity, WeatherSurfaceState } from '../utils/weatherSurfaceTheme.ts';

export type StageWeatherStrength = 0 | 1 | 2;

export interface StageWeatherScene {
  readonly kind: StageWeatherKind;
  readonly level: StageWeatherStrength;
  /** Lightning with no rain. */
  readonly dryFlash?: boolean;
  /** Rain that carries yellow dust. */
  readonly dusty?: boolean;
}

export interface StageWeatherReading {
  readonly scenarioKey?: string | null;
  readonly weatherCode?: number | null;
  readonly currentWeatherCode?: number | null;
  readonly currentPrecipitation?: number | null;
  readonly rainMm?: number | null;
  readonly currentSnowfall?: number | null;
  readonly snowfall?: number | null;
  /** km/h */
  readonly windSpeed?: number | null;
  readonly currentWindSpeed?: number | null;
  readonly currentTemp?: number | null;
  readonly tempC?: number | null;
  readonly avgTemp?: number | null;
  readonly tempMin?: number | null;
  readonly tempMax?: number | null;
  readonly feelsLike?: number | null;
  readonly feelsLikeTemp?: number | null;
  readonly cloudCover?: number | null;
  readonly visibilityM?: number | null;
  readonly directRadiation?: number | null;
}

/** A reading that is more serious than its badge is drawn as what it is. */
const BADGE_OF_SURFACE: Readonly<Partial<Record<WeatherSurfaceState['surface'], string>>> = {
  typhoon: 'typhoon',
  thunderstorm: 'thunderstorm',
  dry_lightning: 'dry_lightning',
  sleet_freezing: 'sleet',
  sunshower: 'sunshower',
  rain: 'rain',
  drizzle: 'rain',
  snow: 'snow',
  blizzard_coldwave: 'coldwave',
  heatwave: 'heatwave',
};

type Surface = Pick<WeatherSurfaceState, 'surface' | 'severity' | 'dustOverlay' | 'airKind'>;

const num = (...values: unknown[]): number | null => {
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

/** `low` up to (not including) `mid` up to (not including) `high`. */
const step = (v: number | null, mid: number, high: number, unknown: StageWeatherStrength = 1): StageWeatherStrength =>
  v === null ? unknown : v >= high ? 2 : v >= mid ? 1 : 0;

const BY_SEVERITY: Readonly<Record<WeatherSurfaceSeverity, StageWeatherStrength>> = {
  light: 0,
  moderate: 1,
  heavy: 2,
};

const isSnowCode = (code: number | null): boolean =>
  code !== null && ((code >= 71 && code <= 77) || code === 85 || code === 86);

/**
 * One weather, one kind, three strengths. `mode` is the weather that the stage badge names and
 * `surface` the detailed live reading behind the weather words. The cut points are those of
 * `classifyWeatherSurface`, so "이슬비" is never drawn as a downpour and "강풍" never as a breeze.
 * Returns null when the stage has nothing to draw.
 */
export function resolveStageWeatherScene(
  mode: string | null | undefined,
  reading?: StageWeatherReading | null,
  surface?: Surface | null
): StageWeatherScene | null {
  const r = reading || {};
  const scenario = String(r.scenarioKey || '').trim().toLowerCase();
  const isLive = !scenario || scenario === 'live';
  // The shared surface always mirrors the real sky, so it says nothing about a simulated one.
  const live = isLive ? surface || null : null;
  const code = num(r.currentWeatherCode, r.weatherCode);
  const mm = num(r.currentPrecipitation, r.rainMm);
  const measuredMm = mm !== null && (isLive || mm > 0) ? mm : null;
  const snowCm = num(r.currentSnowfall, r.snowfall);
  const wind = num(r.currentWindSpeed, r.windSpeed);
  const temp = num(r.currentTemp, r.tempC, r.avgTemp);
  const feels = num(r.feelsLike, r.feelsLikeTemp, temp);
  const words = (kind: Surface['surface']): StageWeatherStrength | null =>
    live?.surface === kind ? BY_SEVERITY[live.severity] : null;

  const rainLevel = (): StageWeatherStrength =>
    words('rain') ??
    words('drizzle') ??
    words('sunshower') ??
    (code === 65 || code === 82 ? 2 : step(measuredMm, 0.8, 3, code !== null && code >= 51 && code <= 55 ? 0 : 1));
  const snowLevel = (): StageWeatherStrength =>
    words('snow') ??
    (code === 75 || code === 86 ? 2 : code === 71 || code === 85 ? 0 : step(snowCm !== null && snowCm > 0 ? snowCm : null, 0.5, 2));
  const sleetLevel = (): StageWeatherStrength =>
    measuredMm !== null && measuredMm > 0 && measuredMm < 0.5
      ? 0
      : (words('sleet_freezing') ?? step(measuredMm, 0.5, 1.5));
  const thunderLevel = (): StageWeatherStrength => step(measuredMm, 0.8, 4, 2);
  const windLevel = (): StageWeatherStrength => words('wind_gale') ?? step(wind, 22, 34);
  const coldLevel = (): StageWeatherStrength =>
    feels === null ? 1 : feels <= -12 ? 2 : feels <= -7 ? 1 : 0;

  switch (String(mode || '').trim().toLowerCase()) {
    case 'earthquake':
      return null;
    case 'typhoon':
      return { kind: 'typhoon', level: step(wind, 62, 90) };
    case 'thunderstorm':
      return { kind: 'thunder', level: thunderLevel() };
    case 'dry_lightning':
      return { kind: 'cloud', level: 2, dryFlash: true };
    case 'mud_rain':
      return { kind: 'rain', level: rainLevel(), dusty: true };
    case 'sleet':
      return { kind: 'sleet', level: sleetLevel() };
    case 'sunshower':
      return { kind: 'rain', level: measuredMm !== null && measuredMm >= 1.5 ? 1 : 0 };
    case 'drizzle':
      return { kind: 'rain', level: 0 };
    case 'rain':
      if (live?.surface === 'typhoon') return { kind: 'typhoon', level: step(wind, 62, 90) };
      if (live?.surface === 'thunderstorm') return { kind: 'thunder', level: thunderLevel() };
      if (live?.surface === 'sleet_freezing') return { kind: 'sleet', level: sleetLevel() };
      return { kind: 'rain', level: rainLevel(), dusty: live?.airKind === 'yellow_dust' && live.dustOverlay !== 'none' };
    case 'snow':
      return { kind: 'snow', level: snowLevel() };
    case 'coldwave':
      // Snow that really falls stays visible on a bitterly cold day.
      if (isLive && (isSnowCode(code) || (snowCm !== null && snowCm > 0))) {
        return { kind: 'snow', level: snowLevel() };
      }
      return { kind: 'cold', level: coldLevel() };
    case 'heatwave': {
      if (isLive && live && ['rain', 'drizzle', 'sunshower'].includes(live.surface)) {
        return { kind: 'rain', level: rainLevel() };
      }
      if (isLive && live?.surface === 'thunderstorm') return { kind: 'thunder', level: thunderLevel() };
      const hot = num(r.currentTemp, r.tempC, r.tempMax, r.avgTemp);
      return { kind: 'heat', level: step(hot, 33, 35) };
    }
    case 'wind':
      return { kind: 'wind', level: windLevel() };
    case 'fog':
      return { kind: 'fog', level: step(visibility(r), 1, 2) };
    case 'dust':
    case 'yellow_dust':
      return { kind: 'dust', level: live?.dustOverlay === 'severe' ? 2 : 1 };
    default:
      break;
  }

  // Calm modes (clear, cloudy): the badge stays calm, but fog, dust and wind in the reading count.
  switch (live?.surface) {
    case 'fog_mist':
      return { kind: 'fog', level: step(visibility(r), 1, 2, BY_SEVERITY[live.severity]) };
    case 'yellow_dust': {
      const severe = live.dustOverlay === 'severe';
      // Fine-particle haze is not sand in the air: one step thinner.
      return { kind: 'dust', level: live.airKind === 'yellow_dust' ? (severe ? 2 : 1) : severe ? 1 : 0 };
    }
    case 'wind_gale':
      return { kind: 'wind', level: windLevel() };
    case 'frost_morning':
      return { kind: 'cold', level: 0 };
    default:
      break;
  }
  const named = live && BADGE_OF_SURFACE[live.surface];
  if (named) return resolveStageWeatherScene(named, reading, surface);
  if (code === 45 || code === 48) return { kind: 'fog', level: step(visibility(r), 1, 2) };
  const cover = num(r.cloudCover);
  if (String(mode || '').trim().toLowerCase() === 'cloudy' || live?.surface === 'cloudy_overcast') {
    return { kind: 'cloud', level: step(cover, 70, 95) };
  }
  const sun = num(r.directRadiation);
  return { kind: 'clear', level: cover !== null && cover > 40 ? 0 : sun !== null && sun >= 550 ? 2 : 1 };
}

/** Visibility as a rising scale: 0 over 2.2 km, 1 down to 800 m, 2 below. */
function visibility(r: StageWeatherReading): number | null {
  const m = num(r.visibilityM);
  return m === null ? null : m <= 800 ? 2 : m <= 2200 ? 1 : 0;
}
