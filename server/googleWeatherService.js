/**
 * Server-side proxy & normalizer for Google Maps Platform Weather API v1.
 * Endpoints used:
 *  - GET https://weather.googleapis.com/v1/currentConditions:lookup
 *  - GET https://weather.googleapis.com/v1/forecast/days:lookup
 *  - GET https://weather.googleapis.com/v1/publicAlerts:lookup
 * Reference: https://developers.google.com/maps/documentation/weather/overview?utm_campaign=gmp_mcp_codeassist_v1_aistudio
 */

import { isSnowWeatherCode } from '../src/shared/wetWeatherTip.js';
import { getServerGoogleMapsApiKey } from './mapsProxyService.js';
import { consumeDistributedRateLimit } from './rateLimitStore.js';

const WEATHER_API_BASE = 'https://weather.googleapis.com/v1';
const MAPS_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const REQUEST_TIMEOUT_MS = 6500;
// Google bills each call past 10,000 a month. One hour for the weather and 30 minutes for official
// alerts keeps one busy place near 96 calls a day.
const WEATHER_TTL_MS = 60 * 60 * 1000;
const ALERTS_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHE_ENTRIES = 80;
// Google gives 10,000 free calls a month and bills the rest. One refresh is at most 3 calls, so
// 96 refreshes a day is at most 288 calls a day and 8,928 in a 31-day month, for all places and servers.
export const GOOGLE_WEATHER_REFRESHES_PER_DAY = 96;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Counts one refresh in the shared database, before Google is asked. With no count there is no call:
 * an unreachable database means the free source, never an uncounted bill.
 */
export async function takeGoogleWeatherRefresh(database, nowMs = Date.now()) {
  try {
    // Google's free month is counted on Pacific time, so the days are too.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(nowMs));
    const used = await consumeDistributedRateLimit(database, `google-weather:${day}`, {
      maxCount: GOOGLE_WEATHER_REFRESHES_PER_DAY,
      windowMs: 48 * 60 * 60 * 1000,
      nowMs,
    });
    return used.allowed === true;
  } catch (err) {
    console.warn('[Weather] Google call not counted, so not made:', err instanceof Error ? err.message : err);
    return false;
  }
}

/** Tests replace `take`; the database is loaded only when a call is really about to be made. */
export const googleWeatherBudget = {
  take: async () => takeGoogleWeatherRefresh((await import('./db.js')).default),
};

const weatherCache = new Map();
const alertsCache = new Map();

function addCalendarDays(dateKey, days) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function formatDateKeyInTimeZone(timestampMs, timeZone, dayTarget = 'today') {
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

function formatDisplayDate(displayDateObj) {
  const year = readFiniteNumber(displayDateObj?.year);
  const month = readFiniteNumber(displayDateObj?.month);
  const day = readFiniteNumber(displayDateObj?.day);
  if (
    year === null ||
    month === null ||
    day === null ||
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function roundCoordKey(lat, lon) {
  return `${Number(lat).toFixed(2)}:${Number(lon).toFixed(2)}`;
}

function pruneCache(map, ttlMs) {
  const now = Date.now();
  if (map.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of map.entries()) {
      if (now - v.fetchedAt >= ttlMs) map.delete(k);
    }
  }
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export function sanitizeAuthorityUrl(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return null;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function classifyUvLevel(uvIndex) {
  const n = Number(uvIndex);
  if (!Number.isFinite(n) || n < 0) return 'low';
  if (n >= 11) return 'extreme';
  if (n >= 8) return 'very_high';
  if (n >= 6) return 'high';
  if (n >= 3) return 'moderate';
  return 'low';
}

export function classifyWeatherAlertDirective(eventType, title = '') {
  const joined = `${String(eventType || '')} ${String(title || '')}`.toUpperCase();
  if (
    /SNOW|BLIZZARD|ICE|FREEZING_RAIN|FREEZING_DRIZZLE|FROST|GLAZE|WINTER_STORM|AVALANCHE|대설|한파결빙|빙판/.test(
      joined
    )
  ) {
    return 'snow_ice';
  }
  if (
    /RAIN|FLOOD|STORM|TYPHOON|CYCLONE|HURRICANE|MONSOON|THUNDER|HAIL|호우|태풍|폭풍|뇌우/.test(
      joined
    )
  ) {
    return 'rain_storm';
  }
  if (
    /COLD|FREEZING|WIND_CHILL|GALE|WIND|한파|강풍|풍랑/.test(joined)
  ) {
    return 'cold_wind';
  }
  if (/HEAT|DROUGHT|FIRE|폭염|건조/.test(joined)) {
    return 'extreme_heat';
  }
  return 'advisory';
}

export function estimateFeelsLikeTemp({ tempC, windSpeedKmh = 10, humidity = 50 }) {
  const t = Number(tempC);
  if (!Number.isFinite(t)) return null;
  const v = Math.max(0, Number(windSpeedKmh) || 0);
  const rh = Math.max(0, Math.min(100, Number(humidity) || 50));

  // Wind chill for cool/cold temperatures (<= 10C & wind > 4.8 km/h)
  if (t <= 10 && v > 4.8) {
    const wc =
      13.12 +
      0.6215 * t -
      11.37 * Math.pow(v, 0.16) +
      0.3965 * t * Math.pow(v, 0.16);
    return Math.round(wc);
  }
  // Mild breeze cooling adjustment between 11C and 18C with noticeable wind
  if (t > 10 && t <= 18 && v >= 18) {
    const drop = Math.min(4, Math.round((v - 14) * 0.16));
    return Math.round(t - drop);
  }
  // Apparent heat index for warm & humid conditions (>= 26C & RH >= 45%)
  if (t >= 26 && rh >= 45) {
    const hi = t + (rh - 40) * 0.085;
    return Math.round(hi);
  }
  return Math.round(t);
}

/**
 * The provider names a precipitation type even at 0 percent, so a period counts only when its own
 * chance is 45 percent or more, or its own condition is wet. What falls now comes first, then the
 * likeliest period.
 */
function pickPrecipitationType(currentPeriod, laterPeriods) {
  const read = (period) => {
    const code = mapGoogleConditionToWmo(period?.weatherCondition?.type)?.code ?? 0;
    const isWet = code >= 51;
    // A wet condition without a named type still says what falls.
    const conditionType = !isWet ? 'NONE' : isSnowWeatherCode(code) ? 'SNOW' : code === 67 ? 'RAIN_AND_SNOW' : 'RAIN';
    const namedType = String(period?.precipitation?.probability?.type || 'NONE').toUpperCase();
    const type = namedType === 'NONE' ? conditionType : namedType;
    const percent = readFiniteNumber(period?.precipitation?.probability?.percent) ?? 0;
    return { type, percent, isWet, counts: type !== 'NONE' && (isWet || percent >= 45) };
  };
  const now = read(currentPeriod);
  if (now.counts && now.isWet) return now.type;
  const [likeliest] = [now, ...laterPeriods.map(read)]
    .filter((period) => period.counts)
    .sort((x, y) => y.percent - x.percent);
  return likeliest?.type ?? 'NONE';
}

export function mapGoogleConditionToWmo(conditionType) {
  const type = String(conditionType || '').trim().toUpperCase();
  if (!type) return null;
  if (/RAIN_AND_SNOW/.test(type)) return { code: 67, ko: '진눈깨비 · 빙판' };
  // Snowstorms come before thunderstorms, since both names hold STORM.
  if (/HEAVY_SNOW|BLOWING_SNOW|SNOWSTORM/.test(type)) return { code: 75, ko: '강한 눈' };
  if (/THUNDER|STORM/.test(type)) return { code: 95, ko: '뇌우 · 소나기' };
  if (/SNOW|FLURRIES/.test(type)) return { code: 73, ko: '눈' };
  if (/SLEET|HAIL|ICE|FREEZING/.test(type)) return { code: 67, ko: '진눈깨비 · 빙판' };
  if (/HEAVY_RAIN|POURING/.test(type)) return { code: 65, ko: '강한 비' };
  if (/RAIN|SHOWER|DRIZZLE/.test(type)) return { code: 61, ko: '비' };
  if (/FOG|MIST|HAZE/.test(type)) return { code: 45, ko: '안개' };
  if (/CLOUDY|OVERCAST/.test(type)) {
    if (/MOSTLY_CLOUDY|PARTLY_CLOUDY/.test(type)) return { code: 2, ko: '구름 많음' };
    return { code: 3, ko: '흐림' };
  }
  if (/MOSTLY_CLEAR|PARTLY_CLEAR/.test(type)) return { code: 1, ko: '대체로 맑음' };
  if (/WIND/.test(type)) return { code: 2, ko: '강풍' };
  if (/CLEAR|SUNNY/.test(type)) return { code: 0, ko: '맑음' };
  return null;
}

function readFiniteNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const val = Number(raw);
  return Number.isFinite(val) ? val : null;
}

function readTempDegrees(obj) {
  return readFiniteNumber(obj?.degrees);
}

function readSpeedKmh(speedObj) {
  const val = readFiniteNumber(speedObj?.value);
  if (val === null) return null;
  const unit = String(speedObj?.unit || 'KILOMETERS_PER_HOUR').toUpperCase();
  if (unit === 'MILES_PER_HOUR') return Math.round(val * 1.60934);
  if (unit === 'METERS_PER_SECOND') return Math.round(val * 3.6);
  return Math.round(val);
}

function normalizeAlertsList(rawAlertsPayload) {
  const list = Array.isArray(rawAlertsPayload?.weatherAlerts)
    ? rawAlertsPayload.weatherAlerts
    : [];

  return list
    .map((item) => {
      const alertId = String(item?.alertId || '').trim();
      const title = String(
        item?.alertTitle?.text || item?.alertTitle || item?.eventType || ''
      ).trim();
      if (!title) return null;
      const eventType = String(item?.eventType || 'UNKNOWN').trim().toUpperCase();
      const severity = String(item?.severity || 'MODERATE').trim().toUpperCase();
      const areaName = String(item?.areaName || '').trim();
      const description = String(item?.description || '').trim();
      const instructions = Array.isArray(item?.instruction)
        ? item.instruction.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
      const safetyRecs = Array.isArray(item?.safetyRecommendations)
        ? item.safetyRecommendations
            .map((r) => String(r?.directive || r?.subtext || '').trim())
            .filter(Boolean)
        : [];
      const publisherName = String(
        item?.dataSource?.name || item?.dataSource?.publisher || ''
      ).trim();
      const authorityUri = sanitizeAuthorityUrl(
        item?.dataSource?.authorityUri || item?.dataSource?.authority_uri
      );
      const stylingDirective = classifyWeatherAlertDirective(eventType, title);

      return {
        alertId: alertId || `${eventType}:${areaName || 'local'}`,
        title,
        eventType,
        severity,
        areaName,
        description,
        instructions: instructions.length > 0 ? instructions : safetyRecs,
        startTime: typeof item?.startTime === 'string' ? item.startTime : null,
        expirationTime:
          typeof item?.expirationTime === 'string' ? item.expirationTime : null,
        dataSource: publisherName
          ? { name: publisherName, authorityUri }
          : null,
        stylingDirective,
      };
    })
    .filter(Boolean)
    .slice(0, 5);
}

export function normalizeGoogleWeatherResponses({
  currentPayload,
  dailyPayload,
  alertsPayload,
  cityKey,
  cityName,
  lat,
  lon,
  dayTarget = 'today',
  targetDateStr,
  nowMs = Date.now(),
}) {
  const forecastDays = Array.isArray(dailyPayload?.forecastDays)
    ? dailyPayload.forecastDays
    : [];
  const responseTimeZone = String(
    dailyPayload?.timeZone?.id || currentPayload?.timeZone?.id || ''
  ).trim();
  const expectedDate = responseTimeZone
    ? formatDateKeyInTimeZone(nowMs, responseTimeZone, dayTarget)
    : targetDateStr;
  // Google의 하루 예보는 아침 7시에 바뀌어요. 새벽에는 첫 줄이 어제 날짜일 수 있어서 순서가 아니라 날짜로 찾아요.
  const dayRecord = expectedDate
    ? forecastDays.find((day) => formatDisplayDate(day?.displayDate) === expectedDate) || null
    : null;
  if (!dayRecord) {
    return null;
  }
  const formattedDate = expectedDate;
  const daytime = dayRecord?.daytimeForecast || null;
  const nighttime = dayRecord?.nighttimeForecast || null;
  const useCurrent = dayTarget === 'today' && currentPayload && typeof currentPayload === 'object';

  const currentTempRaw = useCurrent ? readTempDegrees(currentPayload.temperature) : null;
  const currentFeelsRaw = useCurrent
    ? readTempDegrees(currentPayload.feelsLikeTemperature)
    : null;

  const minRaw =
    readTempDegrees(dayRecord?.minTemperature) ??
    (useCurrent ? readTempDegrees(currentPayload?.currentConditionsHistory?.minTemperature) : null);
  const maxRaw =
    readTempDegrees(dayRecord?.maxTemperature) ??
    (useCurrent ? readTempDegrees(currentPayload?.currentConditionsHistory?.maxTemperature) : null);

  if (minRaw === null || maxRaw === null) {
    return null;
  }

  const feelsMinRaw =
    readTempDegrees(dayRecord?.feelsLikeMinTemperature) ??
    (currentFeelsRaw !== null ? Math.min(currentFeelsRaw, minRaw) : minRaw);
  const feelsMaxRaw =
    readTempDegrees(dayRecord?.feelsLikeMaxTemperature) ??
    (currentFeelsRaw !== null ? Math.max(currentFeelsRaw, maxRaw) : maxRaw);

  const conditionSource = useCurrent
    ? currentPayload.weatherCondition
    : daytime?.weatherCondition || nighttime?.weatherCondition;
  const mappedCond = mapGoogleConditionToWmo(conditionSource?.type);
  if (!mappedCond) {
    return null;
  }
  const localizedCondText = String(conditionSource?.description?.text || '').trim();

  const currentPrecipProb = useCurrent
    ? readFiniteNumber(currentPayload?.precipitation?.probability?.percent)
    : null;
  const dayPrecipProb = readFiniteNumber(daytime?.precipitation?.probability?.percent);
  const nightPrecipProb = readFiniteNumber(nighttime?.precipitation?.probability?.percent);
  const precipCandidates = [currentPrecipProb, dayPrecipProb, nightPrecipProb].filter(
    (v) => v !== null
  );
  const precipProb =
    precipCandidates.length > 0 ? Math.round(Math.max(...precipCandidates)) : null;

  const precipitationType = pickPrecipitationType(useCurrent ? currentPayload : null, [daytime, nighttime]);

  const currentWindSpeed = useCurrent
    ? readSpeedKmh(currentPayload?.wind?.speed)
    : null;
  const dayWindSpeed = readSpeedKmh(daytime?.wind?.speed);
  const windGust =
    readSpeedKmh(useCurrent ? currentPayload?.wind?.gust : daytime?.wind?.gust) ??
    readSpeedKmh(daytime?.wind?.gust);
  const windSpeed = dayWindSpeed ?? currentWindSpeed ?? null;

  const humidityRaw = useCurrent
    ? readFiniteNumber(currentPayload?.relativeHumidity)
    : readFiniteNumber(daytime?.relativeHumidity);
  const humidity = humidityRaw !== null ? Math.round(humidityRaw) : null;

  const uvCandidates = [
    useCurrent ? readFiniteNumber(currentPayload?.uvIndex) : null,
    readFiniteNumber(daytime?.uvIndex),
  ].filter((v) => v !== null && v >= 0);
  const uvIndex = uvCandidates.length > 0 ? Math.round(Math.max(...uvCandidates)) : 0;
  const uvLevel = classifyUvLevel(uvIndex);

  const cloudRaw = useCurrent
    ? readFiniteNumber(currentPayload?.cloudCover)
    : readFiniteNumber(daytime?.cloudCover);
  const cloudCover = cloudRaw !== null ? Math.round(cloudRaw) : undefined;

  const visRaw = useCurrent ? readFiniteNumber(currentPayload?.visibility?.distance) : null;
  const visibilityM =
    visRaw !== null
      ? String(currentPayload?.visibility?.unit || '').toUpperCase() === 'KILOMETERS'
        ? Math.round(visRaw * 1000)
        : Math.round(visRaw)
      : undefined;

  const tempMin = Math.round(minRaw);
  const tempMax = Math.round(maxRaw);
  const feelsLikeMin = Math.round(feelsMinRaw);
  const feelsLikeMax = Math.round(feelsMaxRaw);
  const currentTemp = currentTempRaw !== null ? Math.round(currentTempRaw) : undefined;
  const feelsLikeTemp =
    currentFeelsRaw !== null
      ? Math.round(currentFeelsRaw)
      : Math.round(feelsLikeMin * 0.45 + feelsLikeMax * 0.55);

  const alerts = normalizeAlertsList(alertsPayload);
  const alertStylingDirectives = Array.from(
    new Set(alerts.map((a) => a.stylingDirective).filter(Boolean))
  );

  const isSnowy =
    precipitationType === 'SNOW' ||
    precipitationType === 'RAIN_AND_SNOW' ||
    isSnowWeatherCode(mappedCond.code) ||
    alertStylingDirectives.includes('snow_ice');
  const isRainy =
    precipitationType === 'RAIN' ||
    precipitationType === 'RAIN_AND_SNOW' ||
    (precipProb !== null && precipProb >= 45) ||
    (mappedCond.code >= 51 && mappedCond.code <= 69) ||
    mappedCond.code === 95 ||
    alertStylingDirectives.includes('rain_storm');
  const isWindy =
    (windSpeed !== null && windSpeed >= 22) ||
    (windGust !== null && windGust >= 32) ||
    alertStylingDirectives.includes('cold_wind');

  return {
    cityKey,
    cityName,
    latitude: lat,
    longitude: lon,
    date: formattedDate,
    ...(responseTimeZone ? { timezone: responseTimeZone } : {}),
    dayTarget,
    scenarioKey: 'live',
    source: 'google',
    weatherProvider: 'google_weather',
    condition: localizedCondText || mappedCond.ko,
    weatherCode: mappedCond.code,
    ...(useCurrent && conditionSource?.type ? { currentWeatherCode: mappedCond.code } : {}),
    tempMin,
    tempMax,
    ...(currentTemp !== undefined ? { currentTemp } : {}),
    feelsLikeTemp,
    feelsLikeMin,
    feelsLikeMax,
    uvIndex,
    uvLevel,
    precipitationType,
    precipProb,
    windSpeed,
    ...(windGust !== null ? { windGust } : {}),
    ...(currentWindSpeed !== null ? { currentWindSpeed } : {}),
    humidity,
    cloudCover,
    visibilityM,
    sunrise: typeof dayRecord?.sunEvents?.sunriseTime === 'string' ? dayRecord.sunEvents.sunriseTime : null,
    sunset: typeof dayRecord?.sunEvents?.sunsetTime === 'string' ? dayRecord.sunEvents.sunsetTime : null,
    isDay: typeof currentPayload?.isDaytime === 'boolean' ? currentPayload.isDaytime : true,
    isRainy,
    isSnowy,
    isWindy,
    alerts,
    alertStylingDirectives,
    isSimulated: false,
    fallbackUsed: false,
    weatherUnavailable: false,
    quotaFallbackTriggered: false,
  };
}

async function fetchGoogleWeatherJson(pathWithQuery) {
  const url = `${WEATHER_API_BASE}${pathWithQuery}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const statusStr = String(payload?.error?.status || '').toUpperCase();
    const isQuota =
      res.status === 429 ||
      statusStr === 'RESOURCE_EXHAUSTED' ||
      /quota|rate limit/i.test(String(payload?.error?.message || ''));
    const err = new Error(payload?.error?.message || `Google Weather HTTP ${res.status}`);
    err.status = res.status;
    err.isQuota = isQuota;
    throw err;
  }
  return payload;
}

/**
 * Fetches Google Maps Weather API v1 (current + 2-day forecast + public alerts)
 * with coordinate rounding caches and non-throwing quota detection so callers
 * can cleanly fall back to Open-Meteo without disrupting Studio UX.
 */
export async function fetchGoogleWeatherSnapshot({
  lat,
  lon,
  cityKey,
  cityName,
  dayTarget = 'today',
  targetDateStr,
  languageCode = 'ko',
}) {
  const apiKey = getServerGoogleMapsApiKey();
  if (!apiKey) {
    return { weather: null, quotaExceeded: false, reason: 'missing_key' };
  }

  const safeLat = Number(lat);
  const safeLon = Number(lon);
  if (
    !Number.isFinite(safeLat) ||
    !Number.isFinite(safeLon) ||
    safeLat < -90 ||
    safeLat > 90 ||
    safeLon < -180 ||
    safeLon > 180
  ) {
    return { weather: null, quotaExceeded: false, reason: 'invalid_coords' };
  }

  const safeLang = languageCode === 'en' ? 'en' : 'ko';
  const coordKey = roundCoordKey(safeLat, safeLon);
  const now = Date.now();
  const resolvedDateKey =
    targetDateStr || formatDateKeyInTimeZone(now, 'Asia/Seoul', dayTarget) || '';
  const weatherCacheKey = `${coordKey}:${safeLang}:${dayTarget}:${resolvedDateKey}`;

  let cachedWeather = weatherCache.get(weatherCacheKey);
  if (cachedWeather) {
    const cachedTz = String(
      cachedWeather.dailyPayload?.timeZone?.id ||
        cachedWeather.currentPayload?.timeZone?.id ||
        ''
    ).trim();
    const expectedCachedDate = cachedTz
      ? formatDateKeyInTimeZone(now, cachedTz, dayTarget)
      : resolvedDateKey;
    const forecastDays = Array.isArray(cachedWeather.dailyPayload?.forecastDays)
      ? cachedWeather.dailyPayload.forecastDays
      : [];
    const cachedDayRecord = expectedCachedDate
      ? forecastDays.find((day) => formatDisplayDate(day?.displayDate) === expectedCachedDate) || null
      : null;
    if (
      now - cachedWeather.fetchedAt >= WEATHER_TTL_MS ||
      !expectedCachedDate ||
      !cachedDayRecord
    ) {
      weatherCache.delete(weatherCacheKey);
      alertsCache.delete(weatherCacheKey);
      cachedWeather = null;
    }
  }

  let cachedAlerts = alertsCache.get(weatherCacheKey);
  if (cachedAlerts && now - cachedAlerts.fetchedAt >= ALERTS_TTL_MS) {
    alertsCache.delete(weatherCacheKey);
    cachedAlerts = null;
  }

  if (!(cachedWeather && cachedAlerts) && !(await googleWeatherBudget.take())) {
    // Our own cap, not Google's refusal: the "quota reached" banner for the app owner must not open.
    return { weather: null, quotaExceeded: false, reason: 'daily_call_cap' };
  }

  try {
    const baseQuery = `key=${encodeURIComponent(apiKey)}&location.latitude=${encodeURIComponent(
      String(safeLat)
    )}&location.longitude=${encodeURIComponent(String(safeLon))}&languageCode=${encodeURIComponent(
      safeLang
    )}`;

    const [currentPayload, dailyPayload, alertsPayload] = await Promise.all([
      cachedWeather
        ? Promise.resolve(cachedWeather.currentPayload)
        : fetchGoogleWeatherJson(`/currentConditions:lookup?${baseQuery}&unitsSystem=METRIC`),
      cachedWeather
        ? Promise.resolve(cachedWeather.dailyPayload)
        : fetchGoogleWeatherJson(
            `/forecast/days:lookup?${baseQuery}&unitsSystem=METRIC&days=3&pageSize=3`
          ),
      cachedAlerts
        ? Promise.resolve(cachedAlerts.alertsPayload)
        : fetchGoogleWeatherJson(`/publicAlerts:lookup?${baseQuery}&pageSize=5`).catch(
            (alertErr) => {
              if (alertErr?.isQuota) throw alertErr;
              return { weatherAlerts: [] };
            }
          ),
    ]);

    const completedAt = Date.now();
    const normalized = normalizeGoogleWeatherResponses({
      currentPayload,
      dailyPayload,
      alertsPayload,
      cityKey,
      cityName,
      lat: safeLat,
      lon: safeLon,
      dayTarget,
      targetDateStr,
      nowMs: completedAt,
    });

    if (!normalized) {
      return { weather: null, quotaExceeded: false, reason: 'incomplete_payload' };
    }

    if (!cachedWeather) {
      pruneCache(weatherCache, WEATHER_TTL_MS);
      weatherCache.set(weatherCacheKey, {
        fetchedAt: completedAt,
        currentPayload,
        dailyPayload,
      });
    }
    if (!cachedAlerts) {
      pruneCache(alertsCache, ALERTS_TTL_MS);
      alertsCache.set(weatherCacheKey, {
        fetchedAt: completedAt,
        alertsPayload,
      });
    }

    return { weather: normalized, quotaExceeded: false };
  } catch (err) {
    return {
      weather: null,
      quotaExceeded: Boolean(err?.isQuota),
      reason: err instanceof Error ? err.message : 'google_weather_failed',
    };
  }
}
