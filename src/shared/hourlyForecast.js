/**
 * Shared Open-Meteo hourly forecast slot helpers for server (Node ESM) and client (Vite/React).
 * Selects only real finite provider readings at 08:00, 14:00 and 19:00 in the place's local
 * date and wall clock. Missing readings are omitted and never filled with defaults or estimates.
 */

export const HOURLY_FORECAST_PARAM =
  'temperature_2m,apparent_temperature,precipitation_probability';

/** @type {Array<8 | 14 | 19>} */
const RAW_SLOT_HOURS = [8, 14, 19];
export const FORECAST_SLOT_HOURS = Object.freeze(RAW_SLOT_HOURS);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_ISO_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/;
const OFFSET_ISO_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * @param {number} hour
 * @returns {8 | 14 | 19 | null}
 */
function toTargetHour(hour) {
  if (hour === 8 || hour === 14 || hour === 19) return hour;
  return null;
}

/**
 * Accepts only genuine finite numeric readings; rejects null, undefined, strings, booleans and NaN.
 * @param {unknown} value
 * @returns {number | null}
 */
function toFiniteRounded(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(value) || 0;
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function toValidPrecipPct(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) return null;
  return Math.round(value) || 0;
}

/**
 * @param {string} timeZone
 * @returns {Intl.DateTimeFormat | null}
 */
export function createPlaceFormatter(timeZone) {
  if (!timeZone) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return null;
  }
}

/**
 * Returns `local - UTC` in minutes for `formatter`'s time zone at the given UTC instant.
 * @param {number} instantMs
 * @param {Intl.DateTimeFormat} formatter
 * @returns {number | null}
 */
export function getOffsetMinutesAtInstant(instantMs, formatter) {
  /** @type {Record<string, string>} */
  const parts = {};
  for (const part of formatter.formatToParts(new Date(instantMs))) {
    parts[part.type] = part.value;
  }
  if (!parts.year || !parts.month || !parts.day || !parts.hour || !parts.minute) return null;
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const rawHour = Number(parts.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.minute);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute)
  ) {
    return null;
  }
  return (Date.UTC(year, month - 1, day, hour, minute) - instantMs) / 60000;
}

/**
 * Computes `local - UTC` in minutes at a local wall-clock hour on `year-month-day`.
 * Two-pass refinement handles DST transitions earlier on the same day.
 * @param {number} year
 * @param {number} month
 * @param {number} day
 * @param {number} hour
 * @param {Intl.DateTimeFormat} formatter
 * @returns {number | null}
 */
function getWallClockOffsetMinutes(year, month, day, hour, formatter) {
  const wallUtcMs = Date.UTC(year, month - 1, day, hour, 0);
  const firstOffset = getOffsetMinutesAtInstant(wallUtcMs, formatter);
  if (firstOffset === null) return null;
  return getOffsetMinutesAtInstant(wallUtcMs - firstOffset * 60000, formatter);
}

/**
 * True when both IANA time zones are valid and share the same wall clock on `dateKey`.
 * Compares normalised names first; if they differ, compares UTC offsets at 08:00, 14:00 and 19:00.
 * @param {unknown} firstTimeZone
 * @param {unknown} secondTimeZone
 * @param {unknown} dateKey
 * @returns {boolean}
 */
export function hasSameClockTimeZonesForDate(firstTimeZone, secondTimeZone, dateKey) {
  const tzA = typeof firstTimeZone === 'string' ? firstTimeZone.trim() : '';
  const tzB = typeof secondTimeZone === 'string' ? secondTimeZone.trim() : '';
  if (!tzA || !tzB || typeof dateKey !== 'string') return false;
  const trimmedDate = dateKey.trim();
  if (!ISO_DATE_RE.test(trimmedDate)) return false;
  const [year, month, day] = trimmedDate.split('-').map(Number);
  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return false;
  }
  const fmtA = createPlaceFormatter(tzA);
  const fmtB = createPlaceFormatter(tzB);
  if (!fmtA || !fmtB) return false;
  const normA = fmtA.resolvedOptions().timeZone;
  const normB = fmtB.resolvedOptions().timeZone;
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  for (const hour of FORECAST_SLOT_HOURS) {
    const offA = getWallClockOffsetMinutes(year, month, day, hour, fmtA);
    const offB = getWallClockOffsetMinutes(year, month, day, hour, fmtB);
    if (offA === null || offB === null || offA !== offB) return false;
  }
  return true;
}

/**
 * @param {unknown} rawTime
 * @param {() => Intl.DateTimeFormat | null} getFormatter
 * @param {boolean} allowNaive
 * @returns {{ date: string, hour: number, minute: number } | null}
 */
function parseLocalDateAndClock(rawTime, getFormatter, allowNaive) {
  if (typeof rawTime !== 'string') return null;
  const text = rawTime.trim();
  const naive = LOCAL_ISO_RE.exec(text);
  if (naive) {
    if (!allowNaive) return null;
    return { date: naive[1], hour: Number(naive[2]), minute: Number(naive[3]) };
  }
  if (!OFFSET_ISO_RE.test(text)) return null;
  const formatter = getFormatter();
  if (!formatter) return null;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return null;
  /** @type {Record<string, string>} */
  const parts = {};
  for (const part of formatter.formatToParts(new Date(ms))) {
    parts[part.type] = part.value;
  }
  if (!parts.year || !parts.month || !parts.day || !parts.hour || !parts.minute) return null;
  const rawHour = Number(parts.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.minute);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour, minute };
}

/**
 * Picks 08:00, 14:00 and 19:00 slots for `options.date` using wall-clock matching so DST
 * transitions (23h / 25h days) and server/place date differences never shift hours.
 * When `options.sourceTimezone` is supplied, naive timestamps without an offset are accepted
 * only if `sourceTimezone` matches `options.timezone`'s clock for `options.date`.
 * @param {any} hourly
 * @param {{ date?: string | null, timezone?: string | null, sourceTimezone?: string | null }} [options]
 * @returns {Array<{ hour: 8 | 14 | 19, tempC: number, feelsLikeC?: number, precipProb?: number }>}
 */
export function pickHourlyForecastSlots(hourly, options = {}) {
  if (!hourly || typeof hourly !== 'object' || !Array.isArray(hourly.time)) return [];
  const targetDate = typeof options?.date === 'string' ? options.date.trim() : '';
  if (!ISO_DATE_RE.test(targetDate)) return [];
  const temps = Array.isArray(hourly.temperature_2m) ? hourly.temperature_2m : null;
  if (!temps) return [];

  const feelsArr = Array.isArray(hourly.apparent_temperature) ? hourly.apparent_temperature : null;
  const precipArr = Array.isArray(hourly.precipitation_probability)
    ? hourly.precipitation_probability
    : null;
  const timeZone = typeof options?.timezone === 'string' ? options.timezone.trim() : '';
  const hasSourceTimeZone = Boolean(
    options && typeof options === 'object' && Object.hasOwn(options, 'sourceTimezone')
  );
  const allowNaive =
    !hasSourceTimeZone ||
    hasSameClockTimeZonesForDate(timeZone, options.sourceTimezone, targetDate);

  /** @type {Intl.DateTimeFormat | null} */
  let cachedFormatter = null;
  let formatterChecked = false;
  const getFormatter = () => {
    if (!formatterChecked) {
      formatterChecked = true;
      cachedFormatter = createPlaceFormatter(timeZone);
    }
    return cachedFormatter;
  };

  /** @type {Map<8 | 14 | 19, { hour: 8 | 14 | 19, tempC: number, feelsLikeC?: number, precipProb?: number } | null>} */
  const byHour = new Map();
  for (let i = 0; i < hourly.time.length; i += 1) {
    const parsed = parseLocalDateAndClock(hourly.time[i], getFormatter, allowNaive);
    if (!parsed || parsed.date !== targetDate || parsed.minute !== 0) continue;
    const targetHour = toTargetHour(parsed.hour);
    if (targetHour === null || byHour.has(targetHour)) continue;

    const tempC = toFiniteRounded(temps[i]);
    if (tempC === null) {
      byHour.set(targetHour, null);
      continue;
    }
    const feelsLikeC = feelsArr ? toFiniteRounded(feelsArr[i]) : null;
    const precipProb = precipArr ? toValidPrecipPct(precipArr[i]) : null;
    byHour.set(targetHour, {
      hour: targetHour,
      tempC,
      ...(feelsLikeC !== null ? { feelsLikeC } : {}),
      ...(precipProb !== null ? { precipProb } : {}),
    });
  }

  /** @type {Array<{ hour: 8 | 14 | 19, tempC: number, feelsLikeC?: number, precipProb?: number }>} */
  const slots = [];
  for (const h of FORECAST_SLOT_HOURS) {
    const slot = byHour.get(h);
    if (slot) slots.push(slot);
  }
  return slots;
}

/**
 * Highest hourly feels-like reading of the target date, over all of its hours.
 * Returns null when the date, the zone or the readings are missing.
 * @param {any} hourly
 * @param {{ date?: string, timezone?: string | null, sourceTimezone?: string | null }} [options]
 * @returns {number | null}
 */
export function pickHourlyFeelsLikeMax(hourly, options = {}) {
  if (!Array.isArray(hourly?.time) || !Array.isArray(hourly.apparent_temperature)) return null;
  const targetDate = typeof options?.date === 'string' ? options.date.trim() : '';
  if (!ISO_DATE_RE.test(targetDate)) return null;
  const timeZone = typeof options?.timezone === 'string' ? options.timezone.trim() : '';
  const allowNaive =
    !Object.hasOwn(options, 'sourceTimezone') ||
    hasSameClockTimeZonesForDate(timeZone, options.sourceTimezone, targetDate);
  const formatter = createPlaceFormatter(timeZone);

  /** @type {number | null} */
  let highest = null;
  for (let i = 0; i < hourly.time.length; i += 1) {
    const parsed = parseLocalDateAndClock(hourly.time[i], () => formatter, allowNaive);
    if (!parsed || parsed.date !== targetDate) continue;
    const feels = toFiniteRounded(hourly.apparent_temperature[i]);
    if (feels !== null && (highest === null || feels > highest)) highest = feels;
  }
  return highest;
}

/**
 * Safely reads validated hourly slots from a live or cached weather payload.
 * Returns an empty array for old cache shapes that have no hourly slots.
 * @param {any} weather
 * @returns {Array<{ hour: 8 | 14 | 19, tempC: number, feelsLikeC?: number, precipProb?: number }>}
 */
export function readHourlyForecastSlots(weather) {
  const rawSlots = weather?.hourlySlots;
  if (!Array.isArray(rawSlots) || rawSlots.length === 0) return [];

  /** @type {Map<8 | 14 | 19, { hour: 8 | 14 | 19, tempC: number, feelsLikeC?: number, precipProb?: number }>} */
  const byHour = new Map();
  for (const entry of rawSlots) {
    if (!entry || typeof entry !== 'object') continue;
    const targetHour = toTargetHour(entry.hour);
    if (targetHour === null || byHour.has(targetHour)) continue;
    const tempC = toFiniteRounded(entry.tempC);
    if (tempC === null) continue;
    const feelsLikeC = toFiniteRounded(entry.feelsLikeC);
    const precipProb = toValidPrecipPct(entry.precipProb);
    byHour.set(targetHour, {
      hour: targetHour,
      tempC,
      ...(feelsLikeC !== null ? { feelsLikeC } : {}),
      ...(precipProb !== null ? { precipProb } : {}),
    });
  }

  /** @type {Array<{ hour: 8 | 14 | 19, tempC: number, feelsLikeC?: number, precipProb?: number }>} */
  const slots = [];
  for (const h of FORECAST_SLOT_HOURS) {
    const slot = byHour.get(h);
    if (slot) slots.push(slot);
  }
  return slots;
}

/**
 * Widens a daily `[tempMin, tempMax]` range to cover `currentTemp` (when not tomorrow)
 * and every finite hourly slot temperature, all rounded. Non-finite ranges stay unchanged.
 * @param {any} weather
 * @param {Array<{ hour?: number, tempC?: unknown }> | null | undefined} slots
 * @returns {{ tempMin: any, tempMax: any }}
 */
export function widenRangeToHours(weather, slots) {
  const rawMin = weather?.tempMin;
  const rawMax = weather?.tempMax;
  if (
    typeof rawMin !== 'number' ||
    !Number.isFinite(rawMin) ||
    typeof rawMax !== 'number' ||
    !Number.isFinite(rawMax)
  ) {
    return { tempMin: rawMin, tempMax: rawMax };
  }

  let tempMin = Math.round(rawMin) || 0;
  let tempMax = Math.round(rawMax) || 0;
  if (tempMin > tempMax) {
    const swap = tempMin;
    tempMin = tempMax;
    tempMax = swap;
  }

  if (weather.dayTarget !== 'tomorrow') {
    const currentTemp = toFiniteRounded(weather.currentTemp);
    if (currentTemp !== null) {
      if (currentTemp < tempMin) tempMin = currentTemp;
      if (currentTemp > tempMax) tempMax = currentTemp;
    }
  }

  if (Array.isArray(slots)) {
    for (const slot of slots) {
      const slotTemp = toFiniteRounded(slot?.tempC);
      if (slotTemp !== null) {
        if (slotTemp < tempMin) tempMin = slotTemp;
        if (slotTemp > tempMax) tempMax = slotTemp;
      }
    }
  }

  return { tempMin, tempMax };
}
