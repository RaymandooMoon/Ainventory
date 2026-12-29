import { hasStrictPremiumAccess } from '../shared/premiumFeatures.js';
import { resolveSnowfallKind } from '../shared/wetWeatherTip.js';
import { fetchDirectOpenMeteoWeather, hasPlaceDayPassed, type OpenMeteoAirQuality } from './liveWeatherClient.ts';
import { computeSolarEphemeris } from './stageLightingEngine.ts';
import { type AirParticleKind, classifyAirParticles } from './airParticleKind.ts';

/**
 * 20-State High-Precision Live Weather, Air-Quality & Disaster Glass Surface Engine.
 *
 * Powers expressive physical glass materials across:
 * - All 16 opacity-linked app components (--hig-nav-bg-opacity)
 * - The brand showcase website (--site-ui-alpha)
 *
 * Live weather is always-on by default. Turning weather glass OFF (Clean Glass Mode)
 * is strictly gated to paid Pro / Admin accounts (`weather_glass_control`).
 */

export type DetailedWeatherSurfaceKey =
  | 'earthquake'
  | 'typhoon'
  | 'dry_lightning'
  | 'sunshower'
  | 'yellow_dust'
  | 'sleet_freezing'
  | 'thunderstorm'
  | 'rain'
  | 'drizzle'
  | 'blizzard_coldwave'
  | 'snow'
  | 'frost_morning'
  | 'fog_mist'
  | 'wind_gale'
  | 'heatwave'
  | 'golden_hour'
  | 'sunbreak'
  | 'cloudy_overcast'
  | 'clear_day'
  | 'clear_night';

export type WeatherRimPrimitive =
  | 'rain-meniscus'
  | 'dew-beads'
  | 'snow-drift'
  | 'sleet-mix'
  | 'ice-glaze'
  | 'frost-rime'
  | 'sand-dust'
  | 'mist-halo'
  | 'golden-horizon'
  | 'specular-prism'
  | 'moonlight-silver'
  | 'fracture-rim'
  | 'soft-matte';

export type WeatherVeilPrimitive =
  | 'condensation-beads'
  | 'frost-veins'
  | 'sleet-frost'
  | 'mist-halo'
  | 'mineral-grain'
  | 'air-sheen'
  | 'horizon-glow'
  | 'crystal-clear'
  | 'moonlight-wash'
  | 'seismic-crack';

export type WeatherParticlePrimitive =
  | 'rain-streaks'
  | 'drizzle-mist'
  | 'snowflakes'
  | 'sleet-mix'
  | 'ice-diamonds'
  | 'sand-motes'
  | 'wind-ribbons'
  | 'night-stars'
  | 'none';

export type WeatherOpticalAccent =
  | 'rainbow-caustic'
  | 'lightning-glint'
  | 'seismic-tremor'
  | 'heat-shimmer'
  | 'sunbeam-sweep'
  | 'none';

export type WeatherSurfaceSeverity = 'light' | 'moderate' | 'heavy';
export type WeatherDustOverlay = 'none' | 'advisory' | 'severe';
export type WeatherTimePhase = 'day' | 'golden' | 'night';

export interface LiveWeatherSurfaceInput {
  readonly scenarioKey?: string | null;
  readonly dayTarget?: string;
  readonly date?: string;
  readonly isSimulated?: boolean;
  readonly weatherCode?: number | null;
  readonly currentWeatherCode?: number | null;
  readonly precipitationType?: string | null;
  readonly condition?: string | null;
  readonly tempC?: number | null;
  readonly currentTemp?: number | null;
  readonly avgTemp?: number | null;
  readonly feelsLike?: number | null;
  readonly feelsLikeTemp?: number | null;
  readonly precipProb?: number | null;
  readonly currentPrecipitation?: number | null;
  readonly rainMm?: number | null;
  readonly windSpeed?: number | null;
  readonly currentWindSpeed?: number | null;
  readonly humidity?: number | null;
  readonly cloudCover?: number | null;
  readonly visibilityM?: number | null;
  readonly directRadiation?: number | null;
  readonly isDay?: boolean | number | null;
  readonly timezone?: string | null;
  readonly sunrise?: string | null;
  readonly sunset?: string | null;
  readonly isRainy?: boolean;
  readonly isRaining?: boolean;
  readonly isSnowy?: boolean;
  readonly isWindy?: boolean;
  readonly hasLightning?: boolean;
  readonly seismicMagnitude?: number | null;
  readonly airQuality?: OpenMeteoAirQuality | {
    readonly pm10?: number;
    readonly pm25?: number;
    readonly dust?: number;
    readonly grade?: string;
  } | null;
  readonly cityKey?: string | null;
  readonly cityName?: string | null;
  readonly latitude?: number | null;
  readonly longitude?: number | null;
  readonly fetchedAt?: number | null;
  readonly nowMs?: number;
}

export interface WeatherSurfaceState {
  readonly surface: DetailedWeatherSurfaceKey;
  readonly rim: WeatherRimPrimitive;
  readonly veil: WeatherVeilPrimitive;
  readonly particles: WeatherParticlePrimitive;
  readonly accent: WeatherOpticalAccent;
  readonly dustOverlay: WeatherDustOverlay;
  readonly severity: WeatherSurfaceSeverity;
  readonly timePhase: WeatherTimePhase;
  readonly labelKo: string;
  readonly labelEn: string;
  readonly tempC: number | null;
  readonly cityName: string | null;
  readonly pm10: number | null;
  readonly dustUgM3: number | null;
  /** 황사 (mineral dust) vs 미세먼지 (fine-particle pollution); null when the air is fine. */
  readonly airKind?: AirParticleKind;
  readonly disabled: boolean;
  readonly updatedAt: number;
}

export interface WeatherSurfaceEntitlementUser {
  readonly role?: string | null;
  readonly isPremium?: boolean | null;
  readonly subscriptionTier?: string | null;
  readonly isSampleDemo?: boolean | null;
  readonly isSiteDemo?: boolean | null;
}

export const WEATHER_SURFACE_EVENT = 'ainventory:weather-surface-updated';

export type WeatherGlassScope = 'app' | 'site';

export const ICY_WEATHER_SURFACES: ReadonlySet<DetailedWeatherSurfaceKey> = new Set([
  'snow',
  'blizzard_coldwave',
  'sleet_freezing',
  'frost_morning',
]);

// Safe default: inside the app, icy weather renders no snow, ice, or frost glass.
// Only the marketing homepage (src/site) opts in to 'site' scope.
let weatherGlassScope: WeatherGlassScope = 'app';

export function getWeatherGlassScope(): WeatherGlassScope {
  return weatherGlassScope;
}

export function setWeatherGlassScope(scope: WeatherGlassScope): WeatherGlassScope {
  weatherGlassScope = scope === 'site' ? 'site' : 'app';
  if (typeof document !== 'undefined' && document.documentElement) {
    applyWeatherSurfaceDom(currentState);
  }
  return weatherGlassScope;
}

/**
 * Single policy gate mapping icy weather states to quiet glass inside the app.
 * Weather text, icon, and temperature fields on the returned state remain untouched.
 */
export function resolveWeatherGlassSurface(
  state: WeatherSurfaceState,
  scope: WeatherGlassScope = weatherGlassScope
): WeatherSurfaceState {
  if (scope === 'site' || !ICY_WEATHER_SURFACES.has(state.surface)) {
    return state;
  }
  return {
    ...state,
    surface: 'cloudy_overcast',
    rim: 'soft-matte',
    veil: 'mist-halo',
    particles: 'none',
    accent: 'none',
  };
}
export const SITE_WEATHER_SESSION_KEY = 'ainvtry_site_live_weather_v1';
export const WEATHER_SURFACE_CACHE_KEY = 'ainventory_live_weather_surface_v1';
export const WEATHER_GLASS_DISABLED_KEY = 'ainventory_weather_glass_disabled_v1';
export const WEATHER_LAST_LOCATION_KEY = 'ainventory_weather_last_location_v1';

const LIVE_CACHE_TTL_MS = 15 * 60 * 1000;
const GOLDEN_HOUR_WINDOW_MS = 45 * 60 * 1000;
const DEFAULT_SEOUL_COORDS = {
  cityKey: 'seoul',
  cityName: '서울',
  lat: 37.5665,
  lon: 126.978,
} as const;

interface StoredLocation {
  readonly cityKey: string;
  readonly cityName: string;
  readonly lat: number;
  readonly lon: number;
}

interface StoredWeatherCache {
  readonly fetchedAt: number;
  readonly input: LiveWeatherSurfaceInput;
}

const SURFACE_META: Record<
  DetailedWeatherSurfaceKey,
  {
    readonly rim: WeatherRimPrimitive;
    readonly veil: WeatherVeilPrimitive;
    readonly particles: WeatherParticlePrimitive;
    readonly accent: WeatherOpticalAccent;
    readonly labelKo: string;
    readonly labelEn: string;
  }
> = {
  earthquake: {
    rim: 'fracture-rim',
    veil: 'seismic-crack',
    particles: 'none',
    accent: 'seismic-tremor',
    labelKo: '지진',
    labelEn: 'Earthquake',
  },
  typhoon: {
    rim: 'rain-meniscus',
    veil: 'condensation-beads',
    particles: 'rain-streaks',
    accent: 'lightning-glint',
    labelKo: '태풍',
    labelEn: 'Typhoon',
  },
  dry_lightning: {
    rim: 'moonlight-silver',
    veil: 'crystal-clear',
    particles: 'none',
    accent: 'lightning-glint',
    labelKo: '마른 번개',
    labelEn: 'Dry Lightning',
  },
  sunshower: {
    rim: 'rain-meniscus',
    veil: 'condensation-beads',
    particles: 'rain-streaks',
    accent: 'rainbow-caustic',
    labelKo: '여우비',
    labelEn: 'Sunshower',
  },
  yellow_dust: {
    rim: 'sand-dust',
    veil: 'mineral-grain',
    particles: 'sand-motes',
    accent: 'none',
    labelKo: '황사',
    labelEn: 'Yellow Dust',
  },
  sleet_freezing: {
    rim: 'sleet-mix',
    veil: 'sleet-frost',
    particles: 'sleet-mix',
    accent: 'none',
    labelKo: '진눈깨비',
    labelEn: 'Sleet',
  },
  thunderstorm: {
    rim: 'rain-meniscus',
    veil: 'condensation-beads',
    particles: 'rain-streaks',
    accent: 'lightning-glint',
    labelKo: '뇌우',
    labelEn: 'Thunderstorm',
  },
  rain: {
    rim: 'rain-meniscus',
    veil: 'condensation-beads',
    particles: 'rain-streaks',
    accent: 'none',
    labelKo: '비',
    labelEn: 'Rain',
  },
  drizzle: {
    rim: 'dew-beads',
    veil: 'condensation-beads',
    particles: 'drizzle-mist',
    accent: 'none',
    labelKo: '이슬비',
    labelEn: 'Drizzle',
  },
  blizzard_coldwave: {
    rim: 'ice-glaze',
    veil: 'frost-veins',
    particles: 'ice-diamonds',
    accent: 'none',
    labelKo: '한파',
    labelEn: 'Freeze',
  },
  snow: {
    rim: 'snow-drift',
    veil: 'frost-veins',
    particles: 'snowflakes',
    accent: 'none',
    labelKo: '눈',
    labelEn: 'Snow',
  },
  frost_morning: {
    rim: 'frost-rime',
    veil: 'frost-veins',
    particles: 'none',
    accent: 'none',
    labelKo: '서리',
    labelEn: 'Morning Frost',
  },
  fog_mist: {
    rim: 'mist-halo',
    veil: 'mist-halo',
    particles: 'none',
    accent: 'none',
    labelKo: '안개',
    labelEn: 'Fog',
  },
  wind_gale: {
    rim: 'soft-matte',
    veil: 'air-sheen',
    particles: 'wind-ribbons',
    accent: 'none',
    labelKo: '강풍',
    labelEn: 'Windy',
  },
  heatwave: {
    rim: 'golden-horizon',
    veil: 'horizon-glow',
    particles: 'none',
    accent: 'heat-shimmer',
    labelKo: '폭염',
    labelEn: 'Heatwave',
  },
  golden_hour: {
    rim: 'golden-horizon',
    veil: 'horizon-glow',
    particles: 'none',
    accent: 'sunbeam-sweep',
    labelKo: '노을빛',
    labelEn: 'Golden Hour',
  },
  sunbreak: {
    rim: 'specular-prism',
    veil: 'crystal-clear',
    particles: 'none',
    accent: 'sunbeam-sweep',
    labelKo: '구름 사이 햇살',
    labelEn: 'Sunbreak',
  },
  cloudy_overcast: {
    rim: 'soft-matte',
    veil: 'mist-halo',
    particles: 'none',
    accent: 'none',
    labelKo: '흐림',
    labelEn: 'Overcast',
  },
  clear_day: {
    rim: 'specular-prism',
    veil: 'crystal-clear',
    particles: 'none',
    accent: 'none',
    labelKo: '맑음',
    labelEn: 'Clear',
  },
  clear_night: {
    rim: 'moonlight-silver',
    veil: 'moonlight-wash',
    particles: 'night-stars',
    accent: 'none',
    labelKo: '맑은 밤',
    labelEn: 'Clear Night',
  },
};

function toFiniteNumber(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

function isDeviceDaytime(nowMs: number): boolean {
  const hour = new Date(nowMs).getHours();
  return hour >= 6 && hour < 19;
}

function parseIsoTimestampMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function detectDustOverlay(input: LiveWeatherSurfaceInput): WeatherDustOverlay {
  const aq = input.airQuality;
  const dust = toFiniteNumber(aq?.dust);
  const pm10 = toFiniteNumber(aq?.pm10);
  const pm25 = toFiniteNumber(aq?.pm25);
  const cond = String(input.condition || '').toLowerCase();

  if (
    (dust !== undefined && dust >= 150) ||
    (pm10 !== undefined && pm10 >= 151) ||
    (pm25 !== undefined && pm25 >= 76) ||
    aq?.grade === 'very_bad' ||
    /황사경보|심한\s*황사|매우\s*나쁨/.test(cond)
  ) {
    return 'severe';
  }
  if (
    (dust !== undefined && dust >= 80) ||
    (pm10 !== undefined && pm10 >= 81) ||
    (pm25 !== undefined && pm25 >= 36) ||
    aq?.grade === 'bad' ||
    /황사|미세먼지|dust|haze/.test(cond)
  ) {
    return 'advisory';
  }
  return 'none';
}

/**
 * Classifies real-time weather + air quality readings into one of 17 expressive glass surfaces
 * plus composable primitives (rim, veil, particles, optical accent, dust overlay, severity).
 */
export function classifyWeatherSurface(
  input: LiveWeatherSurfaceInput,
  options: { disabled?: boolean } = {}
): WeatherSurfaceState {
  const nowMs = toFiniteNumber(input.nowMs) ?? Date.now();
  const code = toFiniteNumber(input.currentWeatherCode) ?? toFiniteNumber(input.weatherCode);
  const tempC =
    toFiniteNumber(input.currentTemp) ??
    toFiniteNumber(input.tempC) ??
    toFiniteNumber(input.avgTemp);
  const feelsLike =
    toFiniteNumber(input.feelsLikeTemp) ?? toFiniteNumber(input.feelsLike) ?? tempC;
  const precipMm =
    toFiniteNumber(input.currentPrecipitation) ?? toFiniteNumber(input.rainMm) ?? 0;
  const precipProb = toFiniteNumber(input.precipProb) ?? 0;
  const windSpeed =
    toFiniteNumber(input.currentWindSpeed) ?? toFiniteNumber(input.windSpeed) ?? 0;
  const humidity = toFiniteNumber(input.humidity) ?? 50;
  const cloudCover = toFiniteNumber(input.cloudCover);
  const visibilityM = toFiniteNumber(input.visibilityM);
  const directRadiation = toFiniteNumber(input.directRadiation);
  const isDayFlag =
    input.isDay === undefined || input.isDay === null
      ? undefined
      : Boolean(input.isDay);
  const cond = String(input.condition || '').toLowerCase();

  const dustOverlay = detectDustOverlay(input);
  const solar = weatherGlassScope === 'app' && (input.timezone || Number.isFinite(input.longitude))
    ? computeSolarEphemeris({
        timestampMs: nowMs,
        latitude: input.latitude ?? undefined,
        longitude: input.longitude ?? undefined,
        timezone: input.timezone,
        sunriseIso: input.sunrise,
        sunsetIso: input.sunset,
      })
    : null;
  // Golden glass is reserved for evening, even when the stage is near sunrise.
  const sunsetMs = solar?.sunsetMs ?? parseIsoTimestampMs(input.sunset);
  const goldenNow = sunsetMs !== null && Math.abs(nowMs - sunsetMs) <= GOLDEN_HOUR_WINDOW_MS;
  const live = !input.isSimulated && (!input.scenarioKey || input.scenarioKey === 'live');
  const resolvedIsDay = solar && (live || isDayFlag === undefined)
    ? !solar.isPostSunset
    : isDayFlag ?? isDeviceDaytime(nowMs);
  const timePhase: WeatherTimePhase = goldenNow
    ? 'golden'
    : resolvedIsDay
      ? 'day'
      : 'night';

  const isThunderCode = code !== undefined && code >= 95 && code <= 99;
  const isDrizzleCode = code !== undefined && code >= 51 && code <= 55;
  const isRainCode =
    code !== undefined && ((code >= 61 && code <= 65) || (code >= 80 && code <= 82));
  const isFogCode = code !== undefined && (code === 45 || code === 48);

  const seismicMagnitude = toFiniteNumber(input.seismicMagnitude);
  const explicitCurrentCode = toFiniteNumber(input.currentWeatherCode);
  const hasExplicitDryCurrentCode =
    explicitCurrentCode !== undefined
      ? explicitCurrentCode < 51 && precipMm <= 0
      : code !== undefined && code < 51 && precipMm <= 0 && input.isRaining !== true;
  const codeSnowfall = resolveSnowfallKind({ weatherCode: code });
  const snowfall = resolveSnowfallKind({
    isSnowy: Boolean(input.isSnowy),
    isRainy: Boolean(input.isRainy),
    weatherCode: code,
    // The type can describe the whole day, so it does not turn a dry or rainy moment into snow.
    precipitationType: explicitCurrentCode === undefined || codeSnowfall ? input.precipitationType : null,
  });
  const isFreezingDrizzleCode = code === 56 || code === 57;
  const hasSnowSignal =
    snowfall === 'snow' ||
    /눈|대설|폭설|snow|blizzard/.test(cond);
  const hasRainSignal =
    isRainCode ||
    isDrizzleCode ||
    precipMm > 0 ||
    (!hasExplicitDryCurrentCode &&
      (Boolean(input.isRaining) ||
        Boolean(input.isRainy) ||
        /비|소나기|장마|우천|rain|shower|drizzle/.test(cond)));
  const hasLightningSignal =
    isThunderCode ||
    Boolean(input.hasLightning) ||
    /뇌우|천둥|번개|낙뢰|thunder|lightning/.test(cond);
  const hasSunDuringRain =
    resolvedIsDay &&
    ((directRadiation !== undefined && directRadiation >= 110) ||
      (cloudCover !== undefined && cloudCover <= 58));

  let surface: DetailedWeatherSurfaceKey;
  let severity: WeatherSurfaceSeverity = 'moderate';

  if (
    (seismicMagnitude !== undefined && seismicMagnitude >= 3.5) ||
    /지진|여진|earthquake|seismic|tremor/.test(cond)
  ) {
    surface = 'earthquake';
    severity = seismicMagnitude !== undefined && seismicMagnitude >= 5.0 ? 'heavy' : 'moderate';
  } else if (
    windSpeed >= 62 ||
    /태풍|허리케인|사이클론|typhoon|hurricane|cyclone/.test(cond) ||
    (hasRainSignal && windSpeed >= 46)
  ) {
    surface = 'typhoon';
    severity = 'heavy';
  } else if (
    hasLightningSignal &&
    !hasRainSignal &&
    precipMm <= 0.05 &&
    !/폭우/.test(cond)
  ) {
    surface = 'dry_lightning';
    severity = isThunderCode || /마른\s*번개|낙뢰/.test(cond) ? 'heavy' : 'moderate';
  } else if (
    hasLightningSignal ||
    /폭우|storm/.test(cond) ||
    (hasRainSignal && precipMm >= 4.0 && windSpeed >= 18)
  ) {
    surface = 'thunderstorm';
    severity = 'heavy';
  } else if (
    snowfall === 'sleet' ||
    isFreezingDrizzleCode ||
    /진눈깨비|어는\s*비|우박|sleet|freezing\s*rain|hail/.test(cond) ||
    (hasRainSignal && !hasSnowSignal && tempC !== undefined && tempC >= -1.5 && tempC <= 2.5)
  ) {
    surface = 'sleet_freezing';
    severity = precipMm >= 1.5 || windSpeed >= 18 ? 'heavy' : 'moderate';
  } else if (hasRainSignal && !hasSnowSignal && hasSunDuringRain) {
    surface = 'sunshower';
    severity = precipMm >= 1.5 ? 'moderate' : 'light';
  } else if (
    (hasSnowSignal && windSpeed >= 22) ||
    (feelsLike !== undefined && feelsLike <= -7) ||
    (tempC !== undefined && tempC <= -5) ||
    /한파|눈보라|강추위|coldwave|blizzard/.test(cond)
  ) {
    surface = 'blizzard_coldwave';
    severity =
      (feelsLike !== undefined && feelsLike <= -12) || (hasSnowSignal && windSpeed >= 28)
        ? 'heavy'
        : 'moderate';
  } else if (hasSnowSignal) {
    surface = 'snow';
    severity =
      code === 75 || code === 86 || precipMm >= 2.0
        ? 'heavy'
        : code === 71
          ? 'light'
          : 'moderate';
  } else if (
    isDrizzleCode ||
    /이슬비|보슬비|가랑비|drizzle/.test(cond) ||
    (precipMm > 0 && precipMm <= 0.45 && !isRainCode)
  ) {
    surface = 'drizzle';
    severity = 'light';
  } else if (hasRainSignal || (!hasExplicitDryCurrentCode && precipProb >= 55)) {
    surface = 'rain';
    severity =
      code === 65 || code === 82 || precipMm >= 3.0
        ? 'heavy'
        : precipMm > 0 && precipMm < 0.8
          ? 'light'
          : 'moderate';
  } else if (dustOverlay !== 'none') {
    surface = 'yellow_dust';
    severity = dustOverlay === 'severe' ? 'heavy' : 'moderate';
  } else if (
    isFogCode ||
    (visibilityM !== undefined && visibilityM <= 2200) ||
    /안개|박무|연무|fog|mist/.test(cond)
  ) {
    surface = 'fog_mist';
    severity = visibilityM !== undefined && visibilityM <= 800 ? 'heavy' : 'moderate';
  } else if (tempC !== undefined && tempC <= 2 && humidity >= 72) {
    surface = 'frost_morning';
    severity = tempC <= 0 ? 'heavy' : 'moderate';
  } else if (
    windSpeed >= 22 ||
    Boolean(input.isWindy) ||
    /강풍|돌풍|칼바람|wind|gale/.test(cond)
  ) {
    surface = 'wind_gale';
    severity = windSpeed >= 34 ? 'heavy' : 'moderate';
  } else if (
    (tempC !== undefined && tempC >= 31) ||
    (feelsLike !== undefined && feelsLike >= 33) ||
    /폭염|열대야|무더위|heatwave/.test(cond)
  ) {
    surface = 'heatwave';
    severity = (tempC !== undefined && tempC >= 35) ? 'heavy' : 'moderate';
  } else if (goldenNow) {
    surface = 'golden_hour';
    severity = 'moderate';
  } else if (!resolvedIsDay && (code === undefined || code <= 2 || (cloudCover !== undefined && cloudCover <= 65))) {
    surface = 'clear_night';
    severity = 'light';
  } else if (
    resolvedIsDay &&
    (code === 1 || code === 2 || (cloudCover !== undefined && cloudCover >= 25 && cloudCover <= 75))
  ) {
    surface = 'sunbreak';
    severity = 'moderate';
  } else if (
    code === 3 ||
    (cloudCover !== undefined && cloudCover > 75) ||
    /흐림|구름\s*많음|overcast|cloudy/.test(cond)
  ) {
    surface = 'cloudy_overcast';
    severity = 'moderate';
  } else {
    surface = 'clear_day';
    severity =
      directRadiation !== undefined && directRadiation >= 550 ? 'heavy' : 'moderate';
  }

  const meta = SURFACE_META[surface];
  const isMudRain =
    (surface === 'rain' ||
      surface === 'drizzle' ||
      surface === 'sunshower' ||
      surface === 'thunderstorm' ||
      surface === 'typhoon') &&
    dustOverlay !== 'none';

  // Bad air is 황사 only when it is mineral dust; ordinary fine-particle pollution is 미세먼지.
  const airKind =
    classifyAirParticles(input.airQuality ?? null) ??
    (dustOverlay !== 'none' ? (/황사/.test(cond) ? 'yellow_dust' : 'fine_dust') : null);
  const isMineral = airKind === 'yellow_dust';
  const baseLabelKo = surface === 'yellow_dust' && !isMineral ? '미세먼지' : meta.labelKo;
  const baseLabelEn = surface === 'yellow_dust' && !isMineral ? 'Fine Dust' : meta.labelEn;
  const labelKo = isMudRain && isMineral ? `황사비 · ${meta.labelKo}` : baseLabelKo;
  const labelEn = isMudRain && isMineral ? `Dust ${meta.labelEn}` : baseLabelEn;

  return {
    surface,
    rim: meta.rim,
    veil: meta.veil,
    particles: meta.particles,
    accent: meta.accent,
    dustOverlay: surface === 'yellow_dust' ? (dustOverlay === 'none' ? 'advisory' : dustOverlay) : dustOverlay,
    severity,
    timePhase,
    labelKo,
    labelEn,
    tempC: tempC !== undefined ? Math.round(tempC) : null,
    cityName: input.cityName ? String(input.cityName).trim() : null,
    pm10: toFiniteNumber(input.airQuality?.pm10) ?? null,
    dustUgM3: toFiniteNumber(input.airQuality?.dust) ?? null,
    airKind,
    disabled: Boolean(options.disabled),
    updatedAt: nowMs,
  };
}

/**
 * Strictly checks whether the user is entitled to turn OFF live weather glass (Clean Glass Mode).
 * Delegates to single-source-of-truth `hasStrictPremiumAccess` (blocks guests, Sample Demo, and site_demo).
 */
export function canDisableWeatherGlass(
  user?: WeatherSurfaceEntitlementUser | null
): boolean {
  return hasStrictPremiumAccess(user);
}

function readRawDisabledPref(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(WEATHER_GLASS_DISABLED_KEY) === '1';
  } catch {
    return false;
  }
}

let currentEntitledUser: WeatherSurfaceEntitlementUser | null = null;
let currentState: WeatherSurfaceState = classifyWeatherSurface(
  {
    weatherCode: 1,
    isDay: true,
    cityName: DEFAULT_SEOUL_COORDS.cityName,
  },
  { disabled: false }
);
let bootstrapInFlight: Promise<WeatherSurfaceState> | null = null;

export function isWeatherGlassDisabled(
  user?: WeatherSurfaceEntitlementUser | null
): boolean {
  const effectiveUser = user !== undefined ? user : currentEntitledUser;
  if (!canDisableWeatherGlass(effectiveUser)) return false;
  return readRawDisabledPref();
}

let visibilityPauseListenerBound = false;

function bindWeatherVisibilityPause(): void {
  if (visibilityPauseListenerBound || typeof document === 'undefined') return;
  visibilityPauseListenerBound = true;
  const syncPaused = () => {
    if (document.documentElement) {
      document.documentElement.dataset.weatherPaused = document.hidden ? 'true' : 'false';
    }
  };
  syncPaused();
  document.addEventListener('visibilitychange', syncPaused);
}

export function applyWeatherSurfaceDom(state: WeatherSurfaceState): WeatherSurfaceState {
  currentState = state;
  const glassState = resolveWeatherGlassSurface(state, weatherGlassScope);
  if (typeof document !== 'undefined' && document.documentElement) {
    const root = document.documentElement;
    bindWeatherVisibilityPause();
    root.dataset.weatherGlassScope = weatherGlassScope;
    root.dataset.weatherSurface = state.disabled ? 'off' : glassState.surface;
    root.dataset.weatherRim = state.disabled ? 'none' : glassState.rim;
    root.dataset.weatherVeil = state.disabled ? 'none' : glassState.veil;
    root.dataset.weatherParticles = state.disabled ? 'none' : glassState.particles;
    root.dataset.weatherAccent = state.disabled ? 'none' : glassState.accent;
    root.dataset.weatherDust = state.disabled ? 'none' : glassState.dustOverlay;
    root.dataset.weatherSeverity = state.severity;
    root.dataset.weatherTime = state.timePhase;
    root.dataset.weatherDisabled = state.disabled ? 'true' : 'false';
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent(WEATHER_SURFACE_EVENT, { detail: state })
      );
    } catch {
      // Ignore event dispatch issues in restricted environments
    }
  }
  return state;
}

export function getCurrentWeatherSurfaceState(): WeatherSurfaceState {
  return currentState;
}

export function subscribeWeatherSurface(
  listener: (state: WeatherSurfaceState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<WeatherSurfaceState>;
    listener(custom.detail ?? currentState);
  };
  window.addEventListener(WEATHER_SURFACE_EVENT, handler);
  return () => window.removeEventListener(WEATHER_SURFACE_EVENT, handler);
}

/**
 * Pro-only toggle to turn weather glass OFF (Clean Glass Mode) or back ON.
 * Free / non-Pro accounts are rejected without mutating storage.
 */
export function setWeatherGlassDisabled(
  disabled: boolean,
  user?: WeatherSurfaceEntitlementUser | null
): { allowed: boolean; state: WeatherSurfaceState } {
  const effectiveUser = user !== undefined ? user : currentEntitledUser;
  if (disabled && !canDisableWeatherGlass(effectiveUser)) {
    const enforced = applyWeatherSurfaceDom({ ...currentState, disabled: false });
    return { allowed: false, state: enforced };
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (disabled) {
        window.localStorage.setItem(WEATHER_GLASS_DISABLED_KEY, '1');
      } else {
        window.localStorage.removeItem(WEATHER_GLASS_DISABLED_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  const next = applyWeatherSurfaceDom({ ...currentState, disabled });
  return { allowed: true, state: next };
}

/**
 * Re-validates Pro entitlement whenever authentication or subscription tier changes.
 * Automatically restores live weather glass ON if Pro expires or user logs out.
 */
export function enforceWeatherGlassEntitlement(
  user?: WeatherSurfaceEntitlementUser | null
): WeatherSurfaceState {
  currentEntitledUser = user ?? null;
  const shouldDisable = isWeatherGlassDisabled(currentEntitledUser);
  return applyWeatherSurfaceDom({
    ...currentState,
    disabled: shouldDisable,
  });
}

function readStoredWeatherCache(): StoredWeatherCache | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(WEATHER_SURFACE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredWeatherCache;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !parsed.input) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveStoredWeatherCache(
  input: LiveWeatherSurfaceInput,
  fetchedAt: number
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: StoredWeatherCache = {
      fetchedAt,
      input,
    };
    window.localStorage.setItem(WEATHER_SURFACE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function readStoredLocation(): StoredLocation {
  if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_SEOUL_COORDS;
  try {
    const raw = window.localStorage.getItem(WEATHER_LAST_LOCATION_KEY);
    if (!raw) return DEFAULT_SEOUL_COORDS;
    const parsed = JSON.parse(raw) as Partial<StoredLocation>;
    if (
      parsed &&
      Number.isFinite(Number(parsed.lat)) &&
      Number.isFinite(Number(parsed.lon))
    ) {
      return {
        cityKey: String(parsed.cityKey || 'seoul'),
        cityName: String(parsed.cityName || '서울'),
        lat: Number(parsed.lat),
        lon: Number(parsed.lon),
      };
    }
  } catch {
    // Ignore storage parse errors
  }
  return DEFAULT_SEOUL_COORDS;
}

function saveStoredLocation(loc: StoredLocation): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(WEATHER_LAST_LOCATION_KEY, JSON.stringify(loc));
  } catch {
    // Ignore storage quota errors
  }
}

let lastLiveWeatherInput: LiveWeatherSurfaceInput | null = null;

let lastDirectLiveSyncAt = 0;

function matchingLiveWeather(
  input: LiveWeatherSurfaceInput,
  nowMs: number
): LiveWeatherSurfaceInput | null {
  const saved = lastLiveWeatherInput;
  if (!saved?.fetchedAt || Math.abs(nowMs - saved.fetchedAt) >= LIVE_CACHE_TTL_MS) return null;
  if (saved.isSimulated || (saved.scenarioKey && saved.scenarioKey !== 'live')) return null;
  // Different searched places can share a city key.
  // Weather answers are shared within about a kilometre, so the numbers need not be equal.
  const isNear = (a?: number | null, b?: number | null) =>
    typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.02;
  if (!isNear(saved.latitude, input.latitude) || !isNear(saved.longitude, input.longitude)) return null;
  if ((saved.dayTarget ?? 'today') !== (input.dayTarget ?? 'today')) return null;
  if (saved.date && input.date && saved.date !== input.date) return null;
  return hasPlaceDayPassed(saved, nowMs) ? null : saved;
}

/** Re-evaluate live effects at the stage clock without publishing a new global surface. */
export function resolveStudioWeatherSurface(
  weather: (LiveWeatherSurfaceInput & { reading?: string }) | null | undefined,
  shared: WeatherSurfaceState,
  nowMs: number
): WeatherSurfaceState | null {
  if (weather?.scenarioKey && weather.scenarioKey !== 'live') return shared;
  if (!weather || weather.reading === 'pending' || weather.reading === 'unavailable') return null;
  const input = matchingLiveWeather(weather, nowMs) ?? weather;
  return classifyWeatherSurface({ ...input, nowMs }, { disabled: shared.disabled });
}

/**
 * Synchronizes the global weather glass surface from a real live weather payload.
 * Ignores simulated outfit-preview scenarios so glass surfaces strictly mirror actual weather.
 * Preserves fresh direct Open-Meteo weather + air-quality telemetry (sunshower/dust) for the
 * same city when a secondary non-forced API payload lacks air-quality or radiation fields.
 */
export function syncLiveWeatherSurface(
  rawWeather?: LiveWeatherSurfaceInput | null,
  options: { force?: boolean; fetchedAt?: number } = {}
): WeatherSurfaceState {
  if (!rawWeather || typeof rawWeather !== 'object') {
    return currentState;
  }
  const scenario = String(rawWeather.scenarioKey || 'live').trim().toLowerCase();
  if (!options.force && (rawWeather.isSimulated === true || (scenario && scenario !== 'live'))) {
    return currentState;
  }

  const previous = matchingLiveWeather(rawWeather, Date.now());
  if (!options.force && previous && previous.fetchedAt === lastDirectLiveSyncAt) {
    return applyWeatherSurfaceDom(classifyWeatherSurface(previous, { disabled: isWeatherGlassDisabled() }));
  }

  const candidateFetchedAt =
    toFiniteNumber(options.fetchedAt) ?? toFiniteNumber(rawWeather.fetchedAt);
  const resolvedFetchedAt =
    candidateFetchedAt !== undefined && candidateFetchedAt > 0
      ? candidateFetchedAt
      : Date.now();

  const mergedWeather: LiveWeatherSurfaceInput = previous
    ? {
        ...rawWeather,
        airQuality: rawWeather.airQuality ?? previous.airQuality,
        directRadiation: rawWeather.directRadiation ?? previous.directRadiation,
      }
    : rawWeather;

  lastLiveWeatherInput = { ...mergedWeather, fetchedAt: resolvedFetchedAt, nowMs: undefined };
  if (options.force) {
    lastDirectLiveSyncAt = resolvedFetchedAt;
  }

  const lat = toFiniteNumber(mergedWeather.latitude);
  const lon = toFiniteNumber(mergedWeather.longitude);
  if (lat !== undefined && lon !== undefined) {
    saveStoredLocation({
      cityKey: String(mergedWeather.cityKey || 'gps'),
      cityName: String(mergedWeather.cityName || '서울'),
      lat,
      lon,
    });
  }

  saveStoredWeatherCache(lastLiveWeatherInput, resolvedFetchedAt);
  const next = classifyWeatherSurface(lastLiveWeatherInput, {
    disabled: isWeatherGlassDisabled(),
  });
  return applyWeatherSurfaceDom(next);
}

/**
 * App-boot & site-boot initializer:
 * 1) Immediately hydrates the last cached live weather (zero visual flash)
 * 2) Refreshes real-time weather + air quality in the background if stale (> 15 min)
 */
export function bootstrapLiveWeatherSurface(
  options: {
    user?: WeatherSurfaceEntitlementUser | null;
    forceRefresh?: boolean;
  } = {}
): Promise<WeatherSurfaceState> {
  if (options.user !== undefined) {
    currentEntitledUser = options.user;
  }

  const cached = readStoredWeatherCache();
  if (cached) {
    lastLiveWeatherInput = { ...cached.input, fetchedAt: cached.fetchedAt, nowMs: undefined };
    applyWeatherSurfaceDom(
      classifyWeatherSurface(lastLiveWeatherInput, {
        disabled: isWeatherGlassDisabled(),
      })
    );
    if (!options.forceRefresh && Date.now() - cached.fetchedAt < LIVE_CACHE_TTL_MS) {
      return Promise.resolve(currentState);
    }
  } else {
    applyWeatherSurfaceDom({
      ...currentState,
      disabled: isWeatherGlassDisabled(),
    });
  }

  if (bootstrapInFlight) {
    return bootstrapInFlight;
  }

  const loc = readStoredLocation();
  bootstrapInFlight = fetchDirectOpenMeteoWeather({
    cityKey: loc.cityKey,
    cityName: loc.cityName,
    lat: loc.lat,
    lon: loc.lon,
    dayTarget: 'today',
  })
    .then((live) => {
      if (live) {
        return syncLiveWeatherSurface(live, { force: true });
      }
      return currentState;
    })
    .catch(() => currentState)
    .finally(() => {
      bootstrapInFlight = null;
    });

  return bootstrapInFlight;
}

export function formatWeatherSurfaceBadge(
  state: WeatherSurfaceState,
  lang: string = 'ko'
): string {
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  const label = isEn ? state.labelEn : state.labelKo;
  const tempPart = state.tempC !== null ? `${state.tempC}°C` : null;
  const isMineral = state.airKind === undefined ? true : state.airKind === 'yellow_dust';
  const dustPart =
    state.dustOverlay !== 'none' && state.surface !== 'yellow_dust'
      ? isEn
        ? isMineral
          ? 'Dust alert'
          : 'Fine dust alert'
        : isMineral
          ? '황사 주의'
          : '미세먼지 주의'
      : state.surface === 'yellow_dust' && state.pm10 !== null
        ? `PM10 ${state.pm10}`
        : null;

  return [label, tempPart, dustPart].filter(Boolean).join(' · ');
}

const WEBGL_GLASS_SURFACES = new Set<DetailedWeatherSurfaceKey>([
  'earthquake',
  'typhoon',
  'dry_lightning',
  'rain',
  'drizzle',
  'sunshower',
  'thunderstorm',
  'sleet_freezing',
  'snow',
  'blizzard_coldwave',
  'frost_morning',
  'yellow_dust',
  'fog_mist',
  'golden_hour',
  'heatwave',
  'sunbreak',
]);

/**
 * Lightweight zero-Three.js pre-check indicating whether the current weather state
 * benefits from loading the Option B WebGL Scissor overlay.
 */
export function weatherSurfaceUsesWebGlOverlay(state: WeatherSurfaceState): boolean {
  const glassState = resolveWeatherGlassSurface(state, weatherGlassScope);
  return !glassState.disabled && WEBGL_GLASS_SURFACES.has(glassState.surface);
}

export type DisasterSimulationKind = 'typhoon' | 'earthquake' | 'dry_lightning';

/**
 * Simulates an extreme weather / disaster scenario (Typhoon, Earthquake, or Dry Lightning)
 * on the global weather glass surface, or passes `null` to restore live weather immediately.
 */
export function simulateDisasterWeatherSurface(
  kind: DisasterSimulationKind | null
): WeatherSurfaceState {
  if (!kind) {
    const restoreInput = lastLiveWeatherInput ?? readStoredWeatherCache()?.input ?? null;
    if (restoreInput) {
      return applyWeatherSurfaceDom(
        classifyWeatherSurface({ ...restoreInput, nowMs: Date.now() }, { disabled: isWeatherGlassDisabled() })
      );
    }
    return applyWeatherSurfaceDom(
      classifyWeatherSurface(
        { weatherCode: 1, isDay: true, cityName: DEFAULT_SEOUL_COORDS.cityName },
        { disabled: isWeatherGlassDisabled() }
      )
    );
  }
  const simInputs: Record<DisasterSimulationKind, LiveWeatherSurfaceInput> = {
    typhoon: {
      weatherCode: 65,
      currentPrecipitation: 11.5,
      windSpeed: 76,
      tempC: 21,
      isDay: false,
      condition: '태풍',
      cityName: currentState.cityName ?? DEFAULT_SEOUL_COORDS.cityName,
    },
    earthquake: {
      weatherCode: 1,
      tempC: currentState.tempC ?? 14,
      seismicMagnitude: 5.6,
      condition: '지진',
      cityName: currentState.cityName ?? DEFAULT_SEOUL_COORDS.cityName,
    },
    dry_lightning: {
      weatherCode: 95,
      currentPrecipitation: 0,
      isRaining: false,
      hasLightning: true,
      tempC: 22,
      isDay: false,
      condition: '마른 번개',
      cityName: currentState.cityName ?? DEFAULT_SEOUL_COORDS.cityName,
    },
  };
  return applyWeatherSurfaceDom(
    classifyWeatherSurface(simInputs[kind], { disabled: isWeatherGlassDisabled() })
  );
}

function scenarioInputs(cityName: string) {
  return {
    clear_night: { weatherCode: 0, isDay: false, cityName },
    crisp_autumn: {
      weatherCode: 0,
      isDay: true,
      tempC: 17,
      cloudCover: 12,
      directRadiation: 420,
      condition: '맑음',
      cityName,
    },
    cloudy_overcast: {
      weatherCode: 3,
      isDay: true,
      tempC: 14,
      cloudCover: 92,
      directRadiation: 18,
      condition: '흐림',
      cityName,
    },
    rainy_cool: {
      weatherCode: 63,
      currentPrecipitation: 3.2,
      isRaining: true,
      isDay: true,
      tempC: 11,
      cloudCover: 95,
      directRadiation: 12,
      condition: '비',
      cityName,
    },
    snowy_winter: {
      weatherCode: 73,
      currentPrecipitation: 2.0,
      isDay: true,
      tempC: -2,
      cloudCover: 90,
      condition: '눈',
      cityName,
    },
    windy_gale: {
      weatherCode: 2,
      isDay: true,
      tempC: 13,
      windSpeed: 42,
      cloudCover: 48,
      condition: '강풍',
      cityName,
    },
    warm_spring: {
      weatherCode: 1,
      isDay: true,
      tempC: 20,
      cloudCover: 24,
      directRadiation: 480,
      condition: '포근',
      cityName,
    },
    summer_heatwave: {
      weatherCode: 0,
      isDay: true,
      tempC: 35,
      cloudCover: 8,
      directRadiation: 760,
      condition: '폭염',
      cityName,
    },
    winter_cold: {
      weatherCode: 75,
      currentPrecipitation: 1.8,
      windSpeed: 32,
      isDay: false,
      tempC: -10,
      cloudCover: 92,
      condition: '한파',
      cityName,
    },
    sunshower: {
      weatherCode: 80,
      currentPrecipitation: 1.6,
      isRaining: true,
      isDay: true,
      tempC: 19,
      cloudCover: 38,
      directRadiation: 320,
      condition: '여우비',
      cityName,
    },
    thunderstorm: {
      weatherCode: 95,
      currentPrecipitation: 7.2,
      isRaining: true,
      hasLightning: true,
      windSpeed: 34,
      isDay: false,
      tempC: 18,
      cloudCover: 98,
      condition: '뇌우',
      cityName,
    },
    dry_lightning: {
      weatherCode: 95,
      currentPrecipitation: 0,
      isRaining: false,
      hasLightning: true,
      isDay: false,
      tempC: 22,
      cloudCover: 64,
      condition: '마른 번개',
      cityName,
    },
    typhoon: {
      weatherCode: 65,
      currentPrecipitation: 11.5,
      isRaining: true,
      hasLightning: true,
      windSpeed: 76,
      isDay: false,
      tempC: 21,
      cloudCover: 100,
      condition: '태풍',
      cityName,
    },
    earthquake: {
      weatherCode: 1,
      isDay: false,
      tempC: currentState.tempC ?? 14,
      seismicMagnitude: 5.6,
      condition: '지진',
      cityName,
    },
    mud_rain: {
      weatherCode: 63,
      currentPrecipitation: 2.4,
      isRaining: true,
      isDay: true,
      tempC: 15,
      cloudCover: 92,
      directRadiation: 14,
      airQuality: { pm10: 145, pm25: 58, dust: 120, grade: 'bad' },
      condition: '황사비',
      cityName,
    },
    sleet_freezing: {
      weatherCode: 66,
      currentPrecipitation: 1.9,
      isRaining: true,
      isDay: true,
      tempC: 0.5,
      cloudCover: 95,
      condition: '진눈깨비',
      cityName,
    },
    yellow_dust: {
      weatherCode: 2,
      isDay: true,
      tempC: 16,
      cloudCover: 45,
      directRadiation: 220,
      airQuality: { pm10: 172, pm25: 76, dust: 148, grade: 'very_bad' },
      condition: '황사·미세먼지',
      cityName,
    },
    fog_mist: {
      weatherCode: 45,
      isDay: true,
      tempC: 12,
      cloudCover: 96,
      humidity: 95,
      condition: '안개·습기',
      cityName,
    },
    golden_hour: {
      weatherCode: 0,
      isDay: true,
      tempC: 20,
      cloudCover: 22,
      directRadiation: 380,
      sunrise: '2026-12-05T07:30:00+09:00',
      sunset: '2026-12-05T17:15:00+09:00',
      nowMs: Date.parse('2026-12-05T17:00:00+09:00'),
      condition: '노을·골든아워',
      cityName,
    },
  } satisfies Record<string, LiveWeatherSurfaceInput>;
}

export type WeatherScenarioKey = keyof ReturnType<typeof scenarioInputs>;

/** Resolve a local preview without publishing it to live weather subscribers. */
export function resolveScenarioWeatherSurface(key: WeatherScenarioKey): WeatherSurfaceState {
  const inputs = scenarioInputs(currentState.cityName ?? DEFAULT_SEOUL_COORDS.cityName);
  if (!Object.hasOwn(inputs, key)) return currentState;
  return classifyWeatherSurface(inputs[key], { disabled: isWeatherGlassDisabled() });
}

/**
 * Previews a Weather Dynamic Island scenario dropdown selection (`rainy_cool`, `winter_cold`,
 * `snowy_winter`, `windy_gale`, `summer_heatwave`, etc.) on the global & island weather glass
 * without overwriting the persisted real-time weather cache. Passing `'live'` restores live weather.
 */
export function previewScenarioWeatherSurface(scenarioKey: string): WeatherSurfaceState {
  const key = String(scenarioKey || 'live').trim().toLowerCase() as WeatherScenarioKey | 'live' | '';
  if (!key || key === 'live') {
    return simulateDisasterWeatherSurface(null);
  }
  const next = resolveScenarioWeatherSurface(key);
  return next === currentState ? currentState : applyWeatherSurfaceDom(next);
}

/**
 * Returns a concise, plain-language Korean/English explanation of which weather background
 * animation is currently active and why it was triggered.
 */
export function describeWeatherSurfaceReason(
  state: WeatherSurfaceState,
  lang: 'ko' | 'en' = 'ko',
  scenarioKey = 'live'
): { label: string; reason: string } {
  const isEn = lang === 'en';
  if (state.disabled) {
    return {
      label: isEn ? 'Off' : '꺼짐',
      reason: isEn
        ? 'Clean Glass Mode is on, so weather background effects are paused.'
        : '클린 글래스 모드가 켜져 있어 날씨 배경 효과가 꺼져 있어요.',
    };
  }
  const baseLabel = isEn ? state.labelEn : state.labelKo;
  const normalizedScenario = String(scenarioKey || 'live').trim().toLowerCase();
  const isAppIcy = weatherGlassScope === 'app' && ICY_WEATHER_SURFACES.has(state.surface);
  if (normalizedScenario && normalizedScenario !== 'live') {
    if (isAppIcy) {
      return {
        label: baseLabel,
        reason: isEn
          ? 'Previewing this weather. Snow and cold show only on the outfit stage with an outdoor backdrop, not on buttons or sheets.'
          : '선택한 날씨 미리보기예요. 눈과 추위 효과는 야외 배경의 코디 무대에만 보이고, 버튼과 창에는 넣지 않아요.',
      };
    }
    return {
      label: baseLabel,
      reason: isEn
        ? 'Showing the selected weather simulation preview.'
        : '선택한 날씨 시뮬레이션 미리보기 효과가 표시되고 있어요.',
    };
  }

  const reasonsKo: Record<DetailedWeatherSurfaceKey, string> = {
    typhoon: '강한 비바람과 돌풍이 감지되어 태풍 효과가 적용됐어요.',
    earthquake: '지진 경보 시뮬레이션 상태가 활성화되어 있어요.',
    dry_lightning: '비 없이 번개가 감지되어 마른 번개 효과가 켜졌어요.',
    sunshower: '비가 내리면서 햇빛이 비치는 날씨라 여우비 효과가 켜졌어요.',
    yellow_dust: '미세먼지·황사 농도가 높아 황사 주의 효과가 적용됐어요.',
    sleet_freezing: isAppIcy
      ? '진눈깨비 날씨예요. 효과는 야외 배경의 코디 무대에만 보여요.'
      : '영하권 기온과 강수가 겹쳐 진눈깨비·빙결 효과가 켜졌어요.',
    thunderstorm: '천둥·번개와 비가 감지되어 뇌우 효과가 적용됐어요.',
    rain: '현재 강수가 감지되어 빗방울 효과가 적용됐어요.',
    drizzle: '약한 비가 내려 가벼운 이슬비 효과가 켜졌어요.',
    blizzard_coldwave: isAppIcy
      ? '기온이 매우 낮은 날씨예요. 추위 효과는 야외 배경의 코디 무대에만 보여요.'
      : '기온이나 체감온도가 매우 낮거나 눈보라가 쳐서 한파 효과가 적용됐어요.',
    snow: isAppIcy
      ? '눈이 오는 날씨예요. 눈은 야외 배경의 코디 무대에만 내려요.'
      : '적설·강설이 감지되어 눈송이 효과가 켜졌어요.',
    frost_morning: isAppIcy
      ? '기온이 낮고 습도가 높지만 앱에서는 차분한 흐림 톤을 유지하고 있어요.'
      : '기온이 낮고 습도가 높아 아침 서리 효과가 적용됐어요.',
    fog_mist: '가시거리가 짧고 습도가 높아 안개 효과가 적용됐어요.',
    wind_gale: '바람이 강하게 불어 강풍 효과가 적용됐어요.',
    heatwave: '기온이 매우 높아 폭염 아지랑이 효과가 켜졌어요.',
    golden_hour: '일몰 전후 골든아워 시간대라 노을빛 효과가 적용됐어요.',
    sunbreak: '구름 사이로 햇살이 비치는 날씨라 햇살 효과가 켜졌어요.',
    cloudy_overcast: '구름이 많은 흐린 날씨라 차분한 안개 톤이 적용됐어요.',
    clear_day: '맑은 낮 날씨라 배경 효과를 최소한으로 유지하고 있어요.',
    clear_night: '맑은 밤하늘 시간대라 은은한 야간 톤이 적용됐어요.',
  };

  const reasonsEn: Record<DetailedWeatherSurfaceKey, string> = {
    typhoon: 'Heavy rain and strong gusts triggered the typhoon effect.',
    earthquake: 'Seismic alert simulation is currently active.',
    dry_lightning: 'Lightning detected without rain.',
    sunshower: 'Rain with active daylight sun triggered sunshower caustics.',
    yellow_dust: 'Elevated PM10 / fine dust triggered the dust overlay.',
    sleet_freezing: isAppIcy
      ? 'Sleet shows only on the outfit stage with an outdoor backdrop.'
      : 'Near-freezing precipitation triggered sleet and frost.',
    thunderstorm: 'Thunderstorm activity detected in current weather.',
    rain: 'Active rainfall detected in current weather.',
    drizzle: 'Light rain / drizzle detected in current weather.',
    blizzard_coldwave: isAppIcy
      ? 'Very cold weather shows only on the outfit stage with an outdoor backdrop.'
      : 'Very low temperature or a snowstorm triggered the cold wave effect.',
    snow: isAppIcy
      ? 'Snow falls only on the outfit stage with an outdoor backdrop.'
      : 'Active snowfall detected in current weather.',
    frost_morning: isAppIcy
      ? 'Cold humid morning keeps a calm overcast tone in the app.'
      : 'Low temperature with high humidity triggered morning frost.',
    fog_mist: 'Low visibility and high humidity triggered mist.',
    wind_gale: 'Strong wind speed detected in current weather.',
    heatwave: 'High temperature triggered heat shimmer.',
    golden_hour: 'Near evening sunset (golden hour window).',
    sunbreak: 'Partly cloudy daylight with sunbreaks.',
    cloudy_overcast: 'Overcast cloud cover keeps a calm mist tone.',
    clear_day: 'Clear daytime weather keeps background effects minimal.',
    clear_night: 'Clear nighttime sky applies a subtle night tone.',
  };

  let reason = (isEn ? reasonsEn : reasonsKo)[state.surface] || '';
  if (state.dustOverlay !== 'none' && state.surface !== 'yellow_dust') {
    reason += isEn ? ' (Yellow dust advisory active)' : ' (황사·미세먼지 주의 동시 적용)';
  }
  return { label: baseLabel, reason };
}


