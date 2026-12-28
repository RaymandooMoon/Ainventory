import { CITY_COORDS } from '../shared/garmentTaxonomy.js';
import { buildHeatWeatherTip } from '../shared/heatWeatherTip.js';
import { HOURLY_FORECAST_PARAM, pickHourlyForecastSlots } from '../shared/hourlyForecast.js';

export interface HourlyForecastSlot {
  readonly hour: 8 | 14 | 19;
  readonly tempC: number;
  readonly feelsLikeC?: number;
  readonly precipProb?: number;
}

export interface DirectOpenMeteoOptions {
  readonly cityKey: string;
  readonly cityName: string;
  readonly cityNameEn?: string;
  readonly lat: number;
  readonly lon: number;
  readonly dayTarget: 'today' | 'tomorrow';
}

export interface OpenMeteoAirQuality {
  readonly pm10?: number;
  readonly pm25?: number;
  readonly dust?: number;
  readonly grade: 'good' | 'moderate' | 'bad' | 'very_bad';
}

export interface DirectOpenMeteoWeather {
  readonly cityKey: string;
  readonly cityName: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly date: string;
  readonly timezone?: string;
  readonly dayTarget: 'today' | 'tomorrow';
  readonly scenarioKey: 'live';
  readonly source: 'open-meteo';
  readonly condition: string;
  readonly weatherCode: number;
  readonly tempMin: number;
  readonly tempMax: number;
  readonly avgTemp: number;
  readonly tempC: number;
  readonly currentTemp?: number;
  readonly currentWeatherCode?: number;
  readonly currentWindSpeed?: number;
  readonly diurnalSwing: number;
  readonly precipProb: number | null;
  readonly windSpeed: number | null;
  readonly humidity: number | null;
  readonly sunrise: string | null;
  readonly sunset: string | null;
  readonly hourlySlots?: readonly HourlyForecastSlot[];
  readonly shortwaveRadiationSum?: number;
  readonly cloudCover?: number;
  readonly visibilityM?: number;
  readonly directRadiation?: number;
  readonly diffuseRadiation?: number;
  readonly currentIntervalSec?: number;
  readonly currentPrecipitation?: number;
  readonly currentSnowfall?: number;
  readonly isDay?: boolean;
  readonly airQuality?: OpenMeteoAirQuality;
  readonly isRainy: boolean;
  readonly isRaining: boolean;
  readonly isSnowy: boolean;
  readonly isWindy: boolean;
  readonly isSimulated: false;
  readonly fallbackUsed: false;
  readonly weatherUnavailable: false;
  readonly fetchedAt?: number;
  readonly recommendedMotion: string;
  readonly summary: string;
  readonly weatherTip: string;
  readonly weatherTipEn: string;
}

const DIRECT_WEATHER_TTL_MS = 15 * 60 * 1000;
const DIRECT_OPEN_METEO_TIMEOUT_MS = 5000;
const DIRECT_AIR_QUALITY_TIMEOUT_MS = 3500;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const directWeatherCache = new Map<string, { fetchedAt: number; data: DirectOpenMeteoWeather }>();

function addCalendarDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * True when the place of a stored forecast has moved on to another day.
 * The device's own midnight is a different moment for a place abroad.
 */
export function hasPlaceDayPassed(
  weather: { readonly date?: unknown; readonly timezone?: unknown; readonly dayTarget?: unknown } | null | undefined,
  nowMs = Date.now()
): boolean {
  if (typeof weather?.date !== 'string' || typeof weather.timezone !== 'string') return false;
  if (!DATE_KEY_RE.test(weather.date)) return false;
  const expected = formatDateKeyInTimeZone(
    nowMs,
    weather.timezone,
    weather.dayTarget === 'tomorrow' ? 'tomorrow' : 'today'
  );
  return expected !== null && expected !== weather.date;
}

function formatDateKeyInTimeZone(
  timestampMs: number,
  timeZone: string,
  dayTarget: 'today' | 'tomorrow'
): string | null {
  try {
    const todayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(timestampMs));
    if (!DATE_KEY_RE.test(todayKey)) return null;
    return dayTarget === 'tomorrow' ? addCalendarDays(todayKey, 1) : todayKey;
  } catch {
    return null;
  }
}

function weatherCodeToKorean(code: number): string {
  if (code === 0) return '쾌청함';
  if (code === 1 || code === 2) return '대체로 맑음';
  if (code === 3) return '흐림';
  if (code >= 45 && code <= 48) return '안개';
  if (code >= 51 && code <= 67) return '비 예보';
  if (code >= 71 && code <= 77) return '눈 예보';
  if (code >= 80 && code <= 82) return '소나기 가능성';
  if (code >= 95) return '뇌우 동반 비';
  return '구름 조금';
}

function toFiniteOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function inferWeatherMotion(
  code: number,
  precipProb: number | null,
  windSpeed: number | null,
  condition: string
): string {
  if (
    (precipProb !== null && precipProb >= 45) ||
    (code >= 51 && code <= 99) ||
    /비|눈|소나기|우산|뇌우/.test(condition)
  ) {
    return 'umbrella';
  }
  if (
    (windSpeed !== null && windSpeed >= 22) ||
    /강풍|돌풍|칼바람|바람|gale|windy/i.test(condition)
  ) {
    return 'wind';
  }
  if (windSpeed !== null && windSpeed >= 15) {
    return 'walk';
  }
  return 'idle';
}

export function buildOpenMeteoForecastUrl(lat: number, lon: number): string {
  const safeLat = Number(lat).toFixed(4);
  const safeLon = Number(lon).toFixed(4);
  return (
    `https://api.open-meteo.com/v1/forecast?latitude=${safeLat}&longitude=${safeLon}` +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset,shortwave_radiation_sum' +
    '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,cloud_cover,visibility,is_day,precipitation,snowfall,direct_radiation,diffuse_radiation' +
    `&hourly=${HOURLY_FORECAST_PARAM}` +
    '&timezone=auto&forecast_days=3'
  );
}

export function buildOpenMeteoAirQualityUrl(lat: number, lon: number): string {
  const safeLat = Number(lat).toFixed(4);
  const safeLon = Number(lon).toFixed(4);
  return (
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${safeLat}&longitude=${safeLon}` +
    '&current=pm10,pm2_5,dust&timezone=auto'
  );
}

export function parseOpenMeteoAirQualityPayload(raw: unknown): OpenMeteoAirQuality | null {
  if (!raw || typeof raw !== 'object') return null;
  const cur = (raw as { current?: { pm10?: number | null; pm2_5?: number | null; dust?: number | null } }).current;
  if (!cur || typeof cur !== 'object') return null;
  const toAqNum = (val: unknown): number | undefined =>
    val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val))
      ? Math.round(Number(val))
      : undefined;
  const pm10 = toAqNum(cur.pm10);
  const pm25 = toAqNum(cur.pm2_5);
  const dust = toAqNum(cur.dust);
  if (pm10 === undefined && pm25 === undefined && dust === undefined) return null;

  const grade: OpenMeteoAirQuality['grade'] =
    (dust !== undefined && dust >= 150) ||
    (pm10 !== undefined && pm10 >= 151) ||
    (pm25 !== undefined && pm25 >= 76)
      ? 'very_bad'
      : (dust !== undefined && dust >= 80) ||
          (pm10 !== undefined && pm10 >= 81) ||
          (pm25 !== undefined && pm25 >= 36)
        ? 'bad'
        : (pm10 !== undefined && pm10 >= 31) || (pm25 !== undefined && pm25 >= 16)
          ? 'moderate'
          : 'good';

  return {
    ...(pm10 !== undefined ? { pm10 } : {}),
    ...(pm25 !== undefined ? { pm25 } : {}),
    ...(dust !== undefined ? { dust } : {}),
    grade,
  };
}

interface RawOpenMeteoPayload {
  timezone?: string | null;
  daily?: {
    time?: (string | null)[];
    weather_code?: (number | null)[];
    temperature_2m_max?: (number | null)[];
    temperature_2m_min?: (number | null)[];
    precipitation_probability_max?: (number | null)[];
    wind_speed_10m_max?: (number | null)[];
    sunrise?: (string | null)[];
    sunset?: (string | null)[];
    shortwave_radiation_sum?: (number | null)[];
  };
  current?: {
    interval?: number | null;
    temperature_2m?: number | null;
    relative_humidity_2m?: number | null;
    weather_code?: number | null;
    wind_speed_10m?: number | null;
    cloud_cover?: number | null;
    visibility?: number | null;
    is_day?: number | null;
    precipitation?: number | null;
    snowfall?: number | null;
    direct_radiation?: number | null;
    diffuse_radiation?: number | null;
  };
  hourly?: {
    time?: (string | null)[];
    temperature_2m?: (number | null)[];
    apparent_temperature?: (number | null)[];
    precipitation_probability?: (number | null)[];
  };
}

export function parseOpenMeteoForecastPayload(
  raw: unknown,
  options: DirectOpenMeteoOptions
): DirectOpenMeteoWeather | null {
  if (!raw || typeof raw !== 'object') return null;
  const json = raw as RawOpenMeteoPayload;
  const daily = json.daily;
  if (!daily || !Array.isArray(daily.time) || daily.time.length === 0) return null;

  const idx = options.dayTarget === 'tomorrow' ? 1 : 0;
  const rawDate = daily.time[idx];
  const forecastDate = typeof rawDate === 'string' ? rawDate.trim() : '';
  if (!DATE_KEY_RE.test(forecastDate)) {
    return null;
  }
  const responseTimezone =
    typeof json.timezone === 'string' && json.timezone.trim()
      ? json.timezone.trim()
      : undefined;
  const minRaw = toFiniteOrNull(daily.temperature_2m_min?.[idx]);
  const maxRaw = toFiniteOrNull(daily.temperature_2m_max?.[idx]);
  if (minRaw === null || maxRaw === null) return null;

  const tempMin = Math.round(minRaw) || 0;
  const tempMax = Math.round(maxRaw) || 0;
  const avgTemp = Math.round(tempMin * 0.45 + tempMax * 0.55) || 0;
  const diurnalSwing = tempMax - tempMin;

  const dailyCodeNum = toFiniteOrNull(daily.weather_code?.[idx]);
  const cur = options.dayTarget === 'today' && json.current && typeof json.current === 'object'
    ? json.current
    : null;
  const currentTempNum = cur ? toFiniteOrNull(cur.temperature_2m) : null;
  const currentTemp = currentTempNum !== null ? Math.round(currentTempNum) || 0 : undefined;
  const currentWeatherCodeNum = cur ? toFiniteOrNull(cur.weather_code) : null;
  const currentWeatherCode = currentWeatherCodeNum !== null ? currentWeatherCodeNum : undefined;
  const currentWindNum = cur ? toFiniteOrNull(cur.wind_speed_10m) : null;
  const currentWindSpeed = currentWindNum !== null ? Math.round(currentWindNum) : undefined;
  const currentHumidityNum = cur ? toFiniteOrNull(cur.relative_humidity_2m) : null;
  const currentHumidity = currentHumidityNum !== null ? Math.round(currentHumidityNum) : undefined;

  const code = currentWeatherCodeNum !== null ? currentWeatherCodeNum : dailyCodeNum;
  if (code === null) return null;
  const condition = weatherCodeToKorean(code);
  const precipProbNum = toFiniteOrNull(daily.precipitation_probability_max?.[idx]);
  const precipProb = precipProbNum !== null ? Math.round(precipProbNum) : null;
  const dailyWindNum = toFiniteOrNull(daily.wind_speed_10m_max?.[idx]);
  const windSpeed =
    dailyWindNum !== null
      ? Math.round(dailyWindNum)
      : currentWindSpeed !== undefined
        ? currentWindSpeed
        : null;
  const humidity = currentHumidity !== undefined ? currentHumidity : null;

  const currentIntervalRaw = cur ? toFiniteOrNull(cur.interval) : null;
  const currentIntervalSec =
    currentIntervalRaw !== null && currentIntervalRaw > 0 ? currentIntervalRaw : undefined;
  const currentPrecipNum = cur ? toFiniteOrNull(cur.precipitation) : null;
  const currentPrecipVal = currentPrecipNum !== null ? currentPrecipNum : undefined;
  const currentSnowfallNum = cur ? toFiniteOrNull(cur.snowfall) : null;
  const currentSnowfallVal = currentSnowfallNum !== null ? currentSnowfallNum : undefined;
  const shortwaveNum = toFiniteOrNull(daily.shortwave_radiation_sum?.[idx]);
  const hourlySlots: HourlyForecastSlot[] = pickHourlyForecastSlots(json.hourly, {
    date: forecastDate,
    timezone: responseTimezone,
  });
  const cloudCoverNum = cur ? toFiniteOrNull(cur.cloud_cover) : null;
  const visibilityNum = cur ? toFiniteOrNull(cur.visibility) : null;
  const directRadNum = cur ? toFiniteOrNull(cur.direct_radiation) : null;
  const diffuseRadNum = cur ? toFiniteOrNull(cur.diffuse_radiation) : null;
  const isRainingNow =
    (code >= 51 && code <= 67) ||
    (code >= 80 && code <= 82) ||
    code >= 95 ||
    (currentPrecipVal !== undefined && currentPrecipVal > 0);
  const isRainy = (precipProb !== null && precipProb >= 45) || isRainingNow;
  const isSnowy = (code >= 71 && code <= 77) || code === 85 || code === 86;
  const isWindy = windSpeed !== null && windSpeed >= 22;

  const dayLabelKo = options.dayTarget === 'tomorrow' ? '내일' : '오늘';
  const dayLabelEn = options.dayTarget === 'tomorrow' ? 'tomorrow' : 'today';
  const rawCityName = String(options.cityName || '').trim();
  const normalizedCityName = rawCityName.replace(/\s*·\s*/g, ' ').trim();
  const matchedCityEn =
    CITY_COORDS.find(
      (c) =>
        c.key === options.cityKey ||
        c.name === rawCityName ||
        c.name.replace(/\s*·\s*/g, ' ').trim() === normalizedCityName
    )?.nameEn || '';
  const cityLabelEn =
    options.cityNameEn ||
    matchedCityEn ||
    (rawCityName && !/[가-힣]/.test(rawCityName) ? rawCityName : 'your area');
  const hourlyFeelsValues = hourlySlots
    .map((slot) => slot.feelsLikeC)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const feelsLikeMax = hourlyFeelsValues.length > 0 ? Math.max(...hourlyFeelsValues) : null;
  const heatTip = buildHeatWeatherTip({
    dayTarget: options.dayTarget,
    tempMin,
    tempMax,
    feelsLikeMax,
  });
  let weatherTip = '';
  let weatherTipEn = '';
  if (isRainy) {
    const probPart = precipProb !== null ? `(${precipProb}%)` : '';
    const probPartEn = precipProb !== null ? ` (${precipProb}%)` : '';
    weatherTip = `${dayLabelKo} 비 소식${probPart}이 있습니다. 밝은 밑단 바지나 스웨이드 슈즈는 피하고 발수 아우터·가죽 슈즈 위주로 준비하세요.`;
    weatherTipEn = `Rain is in the forecast ${dayLabelEn}${probPartEn}. Avoid light-colored hems and suede shoes, and go with water-resistant outerwear and leather shoes.`;
  } else if (heatTip) {
    weatherTip = heatTip.ko;
    weatherTipEn = heatTip.en;
  } else if (isWindy) {
    const windPart = windSpeed !== null ? `(풍속 ${windSpeed}km/h)` : '';
    const windPartEn = windSpeed !== null ? ` (${windSpeed} km/h)` : '';
    weatherTip = `강한 바람${windPart}이 예보되어 있습니다. 바람을 막아주는 트렌치·오버코트와 머플러 레이어드를 추천합니다.`;
    weatherTipEn = `Strong winds${windPartEn} are forecast. Layer a wind-blocking trench or overcoat with a scarf.`;
  } else if (diurnalSwing >= 9 && avgTemp > 4) {
    weatherTip = `${dayLabelKo} 최저(${tempMin}°C)와 최고(${tempMax}°C) 기온 차가 ${diurnalSwing}°C로 큽니다. 얇은 이너 위에 탈착하기 좋은 아우터가 필수입니다.`;
    weatherTipEn = `There is a wide ${diurnalSwing}°C swing ${dayLabelEn} between a low of ${tempMin}°C and a high of ${tempMax}°C. An easy-to-remove outer layer over a thin base layer is essential.`;
  } else if (avgTemp <= 4) {
    weatherTip = `${dayLabelKo}은 최저 ${tempMin}°C, 최고 ${tempMax}°C로 춥습니다. 캐시미어·울 니트와 머플러·장갑 레이어드로 체온을 지켜 주세요.`;
    weatherTipEn = `It will be cold ${dayLabelEn} with a low of ${tempMin}°C and a high of ${tempMax}°C. Stay warm with cashmere or wool knits, a scarf, and gloves.`;
  } else {
    weatherTip = `${dayLabelKo} ${options.cityName} 기온은 ${tempMin}°C ~ ${tempMax}°C로 활동하기 쾌적합니다.`;
    weatherTipEn = `Temperatures in ${cityLabelEn} ${dayLabelEn} range from ${tempMin}°C to ${tempMax}°C, comfortable for being out.`;
  }

  return {
    cityKey: options.cityKey,
    cityName: options.cityName,
    latitude: options.lat,
    longitude: options.lon,
    date: forecastDate,
    ...(responseTimezone ? { timezone: responseTimezone } : {}),
    dayTarget: options.dayTarget,
    scenarioKey: 'live',
    source: 'open-meteo',
    condition,
    weatherCode: code,
    tempMin,
    tempMax,
    avgTemp,
    tempC: currentTemp ?? avgTemp,
    ...(currentTemp !== undefined ? { currentTemp } : {}),
    ...(currentWeatherCode !== undefined ? { currentWeatherCode } : {}),
    ...(currentWindSpeed !== undefined ? { currentWindSpeed } : {}),
    diurnalSwing,
    precipProb,
    windSpeed,
    humidity,
    sunrise: typeof daily.sunrise?.[idx] === 'string' ? daily.sunrise[idx] : null,
    sunset: typeof daily.sunset?.[idx] === 'string' ? daily.sunset[idx] : null,
    ...(hourlySlots.length > 0 ? { hourlySlots } : {}),
    shortwaveRadiationSum: shortwaveNum !== null ? shortwaveNum : undefined,
    cloudCover: cloudCoverNum !== null ? Math.round(cloudCoverNum) : undefined,
    visibilityM: visibilityNum !== null ? Math.round(visibilityNum) : undefined,
    directRadiation: directRadNum !== null ? Math.round(directRadNum) : undefined,
    diffuseRadiation: diffuseRadNum !== null ? Math.round(diffuseRadNum) : undefined,
    ...(currentIntervalSec !== undefined ? { currentIntervalSec } : {}),
    currentPrecipitation: currentPrecipVal,
    ...(currentSnowfallVal !== undefined ? { currentSnowfall: currentSnowfallVal } : {}),
    isDay: cur && (cur.is_day === 0 || cur.is_day === 1) ? Boolean(cur.is_day) : undefined,
    isRainy,
    isRaining: isRainingNow,
    isSnowy,
    isWindy,
    isSimulated: false,
    fallbackUsed: false,
    weatherUnavailable: false,
    recommendedMotion: inferWeatherMotion(code, precipProb, windSpeed, condition),
    summary: weatherTip,
    weatherTip,
    weatherTipEn,
  };
}

export async function fetchDirectOpenMeteoAirQuality(
  lat: number,
  lon: number
): Promise<OpenMeteoAirQuality | null> {
  if (typeof fetch !== 'function') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  try {
    const url = buildOpenMeteoAirQualityUrl(lat, lon);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), DIRECT_AIR_QUALITY_TIMEOUT_MS)
      : null;
    try {
      const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (!res.ok) return null;
      const json = await res.json();
      return parseOpenMeteoAirQualityPayload(json);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

/**
 * Fetches live forecast data directly from Open-Meteo (public, keyless, CORS-enabled).
 * Used as a fast browser-side rescue when the Express backend is cold-starting on Render
 * or when the server's upstream Open-Meteo fetch degraded to local fallback values.
 */
export async function fetchDirectOpenMeteoWeather(
  options: DirectOpenMeteoOptions
): Promise<DirectOpenMeteoWeather | null> {
  if (typeof fetch !== 'function') return null;
  if (!Number.isFinite(options.lat) || !Number.isFinite(options.lon)) return null;

  const now = Date.now();
  const requestDateKey = formatDateKeyInTimeZone(now, 'Asia/Seoul', options.dayTarget);
  if (!requestDateKey) return null;
  const cacheKey = `${options.lat.toFixed(2)},${options.lon.toFixed(2)}:${options.dayTarget}:${requestDateKey}`;
  const cached = directWeatherCache.get(cacheKey);
  if (cached) {
    const expectedCachedDate = formatDateKeyInTimeZone(
      now,
      cached.data.timezone || 'Asia/Seoul',
      options.dayTarget
    );
    if (
      now - cached.fetchedAt < DIRECT_WEATHER_TTL_MS &&
      expectedCachedDate !== null &&
      cached.data.date === expectedCachedDate
    ) {
      return {
        ...cached.data,
        cityKey: options.cityKey,
        cityName: options.cityName,
        fetchedAt: cached.fetchedAt,
      };
    }
    directWeatherCache.delete(cacheKey);
  }

  try {
    const url = buildOpenMeteoForecastUrl(options.lat, options.lon);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), DIRECT_OPEN_METEO_TIMEOUT_MS)
      : null;
    try {
      const [res, airQuality] = await Promise.all([
        fetch(url, controller ? { signal: controller.signal } : undefined),
        fetchDirectOpenMeteoAirQuality(options.lat, options.lon),
      ]);
      if (!res.ok) return null;
      const json = await res.json();
      const parsed = parseOpenMeteoForecastPayload(json, options);
      if (!parsed) return null;
      const fetchedAt = Date.now();
      const expectedDate = formatDateKeyInTimeZone(
        fetchedAt,
        parsed.timezone || 'Asia/Seoul',
        options.dayTarget
      );
      if (!expectedDate || parsed.date !== expectedDate) {
        return null;
      }
      const storeDateKey = formatDateKeyInTimeZone(fetchedAt, 'Asia/Seoul', options.dayTarget);
      const merged: DirectOpenMeteoWeather = {
        ...(airQuality ? { ...parsed, airQuality } : parsed),
        fetchedAt,
      };
      if (storeDateKey) {
        const storeCacheKey = `${options.lat.toFixed(2)},${options.lon.toFixed(2)}:${options.dayTarget}:${storeDateKey}`;
        directWeatherCache.set(storeCacheKey, { fetchedAt, data: merged });
      }
      return merged;
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return null;
  }
}
