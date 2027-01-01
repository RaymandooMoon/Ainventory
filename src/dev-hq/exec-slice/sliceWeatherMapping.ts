import type { SliceWeatherKind, SliceWeatherLevel } from './execAutonomousLife.ts';
import {
  type AirParticleReading,
  classifyAirParticles,
  isMineralDustReading,
} from '../../utils/airParticleKind.ts';

export type { SliceWeatherLevel };

/**
 * 3-level screen-effect intensity for /dev window weather. Rain and snow follow published rate bands;
 * fog, thunderstorm, 미세먼지 and 황사 are visual levels anchored on the references below, not official
 * warnings (a 황사경보 also needs the high level expected to last 2 hours; 미세먼지 grades are daily-mean
 * forecast grades applied to the current value as a guide).
 * - Rain: KMA 강수강도 표현 (< 3, 3-15, >= 15 mm/h) + WMO 4677 / Open-Meteo codes.
 * - Snow: WMO 4677 / Open-Meteo codes (71/85, 73, 75/86) + snowfall rate (< 1, 1-3, >= 3 cm/h).
 * - Thunderstorm: WMO 4677 codes (95 = storm, 96/99 = storm with slight/heavy hail), or KMA rain bands
 *   when precipitation mm/h is known.
 * - Fog: WMO / KMA 짙은 안개 visibility bands (500-1000 m, 200-500 m, < 200 m) + codes 45/48 -> 2.
 * - 미세먼지 (haze): AirKorea PM10 / PM2.5 grades (보통 / 나쁨 / 매우나쁨), worse of the two.
 * - 황사 (yellow_dust): KMA 황사경보 기준 (PM10 >= 800 μg/m³) & PM10 bands (81-150, 151-799, >= 800),
 *   plus Open-Meteo CAMS modelled dust fallback (< 150, 150-400, >= 400 μg/m³).
 */
export const WEATHER_INTENSITY_STANDARDS = {
  rain: {
    moderateMinMmH: 3,
    heavyMinMmH: 15,
    lightCodes: [51, 53, 56, 61, 66, 80],
    moderateCodes: [55, 63, 81],
    heavyCodes: [57, 65, 67, 82],
  },
  snow: {
    moderateMinCmH: 1,
    heavyMinCmH: 3,
    lightCodes: [71, 85],
    moderateCodes: [73],
    heavyCodes: [75, 86],
  },
  thunderstorm: {
    lightCodes: [95],
    moderateCodes: [96],
    heavyCodes: [99],
  },
  fog: {
    heavyBelowM: 200,
    moderateBelowM: 500,
    lightMaxM: 1000,
    codeFallbackLevel: 2 as SliceWeatherLevel,
  },
  fineDust: {
    pm10: { moderateMin: 31, badMin: 81, veryBadMin: 151 },
    pm25: { moderateMin: 16, badMin: 36, veryBadMin: 76 },
  },
  yellowDust: {
    pm10: { lightMin: 81, moderateMin: 151, heavyMin: 800 },
    modelledDust: { moderateMin: 150, heavyMin: 400 },
  },
} as const;

export interface SliceWeatherMetrics {
  readonly precipitationMm?: number | null;
  readonly snowfallCm?: number | null;
  /** Accumulation period in seconds (e.g. Open-Meteo `current.interval` = 900); omitted assumes hourly (3600 s). */
  readonly intervalSec?: number | null;
  readonly visibilityM?: number | null;
  readonly air?: AirParticleReading | string | null;
}

export interface SliceWeatherState {
  readonly weather: SliceWeatherKind;
  /** 1 (light), 2 (medium), 3 (heavy), or null for clear weather. */
  readonly level: SliceWeatherLevel | null;
}

const finiteNonNeg = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

const hasCode = (codes: readonly number[], code: number): boolean => codes.includes(code);

/** Normalizes an interval accumulation (e.g. Open-Meteo 900 s precipitation/snowfall) to a per-hour rate. */
export function normalizeToHourlyRate(amount: number, intervalSec?: number | null): number {
  const sec = finiteNonNeg(intervalSec);
  if (sec === undefined || sec <= 0 || sec === 3600) return amount;
  return (amount * 3600) / sec;
}

function toAirReading(air?: AirParticleReading | string | null): AirParticleReading | null {
  if (!air) return null;
  return typeof air === 'string' ? { grade: air } : air;
}

function rainLevelFromPrecip(mm: number): SliceWeatherLevel {
  const { moderateMinMmH, heavyMinMmH } = WEATHER_INTENSITY_STANDARDS.rain;
  if (mm >= heavyMinMmH) return 3;
  if (mm >= moderateMinMmH) return 2;
  return 1;
}

function fineDustLevelFromReading(reading: AirParticleReading | null): SliceWeatherLevel | null {
  if (!reading) return null;
  const { pm10, pm25 } = WEATHER_INTENSITY_STANDARDS.fineDust;
  const v10 = finiteNonNeg(reading.pm10);
  const v25 = finiteNonNeg(reading.pm25);
  const l10: SliceWeatherLevel | null =
    v10 === undefined ? null : v10 >= pm10.veryBadMin ? 3 : v10 >= pm10.badMin ? 2 : v10 >= pm10.moderateMin ? 1 : null;
  const l25: SliceWeatherLevel | null =
    v25 === undefined ? null : v25 >= pm25.veryBadMin ? 3 : v25 >= pm25.badMin ? 2 : v25 >= pm25.moderateMin ? 1 : null;
  if (l10 !== null || l25 !== null) {
    return Math.max(l10 ?? 0, l25 ?? 0) as SliceWeatherLevel;
  }
  if (v10 !== undefined || v25 !== undefined) return null;
  const grade = String(reading.grade || '').trim().toLowerCase();
  if (grade === 'very_bad') return 3;
  if (grade === 'bad') return 2;
  if (grade === 'moderate') return 1;
  return null;
}

function yellowDustLevelFromReading(reading: AirParticleReading | null): SliceWeatherLevel {
  if (!reading) return 2;
  const { pm10, modelledDust } = WEATHER_INTENSITY_STANDARDS.yellowDust;
  const v10 = finiteNonNeg(reading.pm10);
  if (v10 !== undefined) {
    if (v10 >= pm10.heavyMin) return 3;
    if (v10 >= pm10.moderateMin) return 2;
    return 1;
  }
  const dust = finiteNonNeg(reading.dust);
  if (dust !== undefined) {
    if (dust >= modelledDust.heavyMin) return 3;
    if (dust >= modelledDust.moderateMin) return 2;
    return 1;
  }
  const grade = String(reading.grade || '').trim().toLowerCase();
  if (grade === 'very_bad') return 3;
  if (grade === 'bad') return 2;
  return 1;
}

/** Clear has no intensity level; every other /dev window weather has 3 levels. */
export function weatherHasLevels(weather: SliceWeatherKind): boolean {
  return weather !== 'clear';
}

/** Resolves the 1/2/3 intensity level from live measurements or WMO code fallback. */
export function resolveSliceWeatherLevel(
  weather: SliceWeatherKind,
  code?: number | null,
  metrics: SliceWeatherMetrics = {}
): SliceWeatherLevel | null {
  if (weather === 'clear') return null;
  if (weather === 'rain') {
    const mm = finiteNonNeg(metrics.precipitationMm);
    if (mm !== undefined) return rainLevelFromPrecip(normalizeToHourlyRate(mm, metrics.intervalSec));
    if (typeof code === 'number' && Number.isFinite(code)) {
      if (hasCode(WEATHER_INTENSITY_STANDARDS.rain.heavyCodes, code)) return 3;
      if (hasCode(WEATHER_INTENSITY_STANDARDS.rain.lightCodes, code)) return 1;
      if (hasCode(WEATHER_INTENSITY_STANDARDS.rain.moderateCodes, code)) return 2;
    }
    return 2;
  }
  if (weather === 'snow') {
    const cm = finiteNonNeg(metrics.snowfallCm);
    if (cm !== undefined) {
      const cmH = normalizeToHourlyRate(cm, metrics.intervalSec);
      if (cmH >= WEATHER_INTENSITY_STANDARDS.snow.heavyMinCmH) return 3;
      if (cmH >= WEATHER_INTENSITY_STANDARDS.snow.moderateMinCmH) return 2;
      return 1;
    }
    if (typeof code === 'number' && Number.isFinite(code)) {
      if (hasCode(WEATHER_INTENSITY_STANDARDS.snow.heavyCodes, code)) return 3;
      if (hasCode(WEATHER_INTENSITY_STANDARDS.snow.lightCodes, code)) return 1;
      if (hasCode(WEATHER_INTENSITY_STANDARDS.snow.moderateCodes, code)) return 2;
    }
    return 2;
  }
  if (weather === 'thunderstorm') {
    const mm = finiteNonNeg(metrics.precipitationMm);
    if (mm !== undefined) return rainLevelFromPrecip(normalizeToHourlyRate(mm, metrics.intervalSec));
    if (typeof code === 'number' && Number.isFinite(code)) {
      if (hasCode(WEATHER_INTENSITY_STANDARDS.thunderstorm.heavyCodes, code)) return 3;
      if (hasCode(WEATHER_INTENSITY_STANDARDS.thunderstorm.lightCodes, code)) return 1;
      if (hasCode(WEATHER_INTENSITY_STANDARDS.thunderstorm.moderateCodes, code)) return 2;
    }
    return 2;
  }
  if (weather === 'fog') {
    const vis = finiteNonNeg(metrics.visibilityM);
    if (vis !== undefined) {
      if (vis > WEATHER_INTENSITY_STANDARDS.fog.lightMaxM) return null;
      if (vis < WEATHER_INTENSITY_STANDARDS.fog.heavyBelowM) return 3;
      if (vis < WEATHER_INTENSITY_STANDARDS.fog.moderateBelowM) return 2;
      return 1;
    }
    return WEATHER_INTENSITY_STANDARDS.fog.codeFallbackLevel;
  }
  const reading = toAirReading(metrics.air);
  if (weather === 'yellow_dust') return yellowDustLevelFromReading(reading);
  return fineDustLevelFromReading(reading) ?? 2;
}

/**
 * Weather shown through the window. Precipitation and fog come first (you see the rain, not the
 * dust); otherwise 황사 only for mineral dust and 미세먼지 for AirKorea 보통 이상 fine dust.
 */
export function resolveSliceWeather(code: number, metrics: SliceWeatherMetrics = {}): SliceWeatherState {
  if (code >= 95) {
    return { weather: 'thunderstorm', level: resolveSliceWeatherLevel('thunderstorm', code, metrics) };
  }
  // WMO codes: 71-77 snow, 85-86 snow showers; 51-67 drizzle/rain, 80-82 rain showers.
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { weather: 'snow', level: resolveSliceWeatherLevel('snow', code, metrics) };
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { weather: 'rain', level: resolveSliceWeatherLevel('rain', code, metrics) };
  }
  if (code >= 45 && code <= 48) {
    const fogLevel = resolveSliceWeatherLevel('fog', code, metrics);
    if (fogLevel !== null) return { weather: 'fog', level: fogLevel };
  }
  const reading = toAirReading(metrics.air);
  if (isMineralDustReading(reading)) {
    return { weather: 'yellow_dust', level: yellowDustLevelFromReading(reading) };
  }
  const fineLevel = fineDustLevelFromReading(reading);
  if (fineLevel !== null) {
    return { weather: 'haze', level: fineLevel };
  }
  return { weather: 'clear', level: null };
}

/** Legacy helper returning only the weather kind; `air` may be a full reading or bare grade. */
export function mapOpenMeteoToSliceWeather(code: number, air?: AirParticleReading | string | null): SliceWeatherKind {
  return resolveSliceWeather(code, { air }).weather;
}

const LEVEL_LABELS_KO: Readonly<Record<Exclude<SliceWeatherKind, 'clear'>, Readonly<Record<SliceWeatherLevel, string>>>> = {
  rain: { 1: '약한 비', 2: '보통 비', 3: '강한 비' },
  snow: { 1: '약한 눈', 2: '보통 눈', 3: '강한 눈' },
  thunderstorm: { 1: '약한 뇌우', 2: '보통 뇌우', 3: '강한 뇌우' },
  fog: { 1: '옅은 안개', 2: '안개', 3: '짙은 안개' },
  haze: { 1: '미세먼지 보통', 2: '미세먼지 나쁨', 3: '미세먼지 매우나쁨' },
  yellow_dust: { 1: '황사 · 약', 2: '황사 · 중', 3: '황사 · 강' },
};

const LEVEL_LABELS_EN: Readonly<Record<Exclude<SliceWeatherKind, 'clear'>, Readonly<Record<SliceWeatherLevel, string>>>> = {
  rain: { 1: 'Light rain', 2: 'Rain', 3: 'Heavy rain' },
  snow: { 1: 'Light snow', 2: 'Snow', 3: 'Heavy snow' },
  thunderstorm: { 1: 'Light storm', 2: 'Storm', 3: 'Heavy storm' },
  fog: { 1: 'Light fog', 2: 'Fog', 3: 'Dense fog' },
  haze: { 1: 'Moderate dust', 2: 'Poor air', 3: 'Very poor air' },
  yellow_dust: { 1: 'Dust · light', 2: 'Dust · mid', 3: 'Dust · heavy' },
};

/** Weather label including the intensity level. */
export function formatSliceWeatherLabel(
  weather: SliceWeatherKind,
  level: SliceWeatherLevel | null,
  locale: 'ko' | 'en' = 'ko',
): string {
  if (weather === 'clear') return locale === 'en' ? 'Clear' : '맑음';
  const table = locale === 'en' ? LEVEL_LABELS_EN : LEVEL_LABELS_KO;
  return table[weather][level ?? 2];
}

/** Formats the /dev live weather header badge using the window weather and its intensity level. */
export function formatLiveWeatherBadge(params: {
  readonly cityName: string;
  readonly tempC: number;
  readonly condition?: string | null;
  readonly weather: SliceWeatherKind;
  readonly level: SliceWeatherLevel | null;
  readonly air?: AirParticleReading | string | null;
  readonly locale?: 'ko' | 'en';
}): string {
  const { cityName, tempC, condition, weather, level, air, locale = 'ko' } = params;
  const temp = `${Math.round(tempC)}°`;
  if (weather === 'clear') {
    const clearLabel = locale === 'en' ? 'Clear' : '맑음';
    return `${cityName} ${temp} · ${condition?.trim() || clearLabel}`;
  }
  const primary = formatSliceWeatherLabel(weather, level, locale);
  if (weather !== 'yellow_dust' && weather !== 'haze' && air) {
    const reading = toAirReading(air);
    const airKind = classifyAirParticles(reading);
    if (airKind === 'yellow_dust') {
      return `${cityName} ${temp} · ${primary} · ${formatSliceWeatherLabel('yellow_dust', yellowDustLevelFromReading(reading), locale)}`;
    }
    if (airKind === 'fine_dust') {
      return `${cityName} ${temp} · ${primary} · ${formatSliceWeatherLabel('haze', fineDustLevelFromReading(reading) ?? 2, locale)}`;
    }
  }
  return `${cityName} ${temp} · ${primary}`;
}
