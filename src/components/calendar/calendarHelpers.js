import { Cloud, CloudRain, CloudSun, Snowflake, Sun } from 'lucide-react';
import { getCurrentLookItemIds } from '../../services/currentLook.ts';
import { isFutureCalendarDate, isValidIsoCalendarDate } from '../../shared/calendarDateRules.js';
import { getSeoulTodayIso } from '../../shared/garmentLifePolicy.js';
import {
  filterActiveClosetGarments,
  isActiveClosetGarment,
} from '../../shared/garmentStatus.js';
import {
  localizeCalendarNote,
  localizeOutfitTitle,
  tx,
} from '../../utils/i18n.ts';
import { hasPlaceDayPassed } from '../../utils/liveWeatherClient.ts';

const WEATHER_KO_TO_EN = {
  맑음: 'Clear',
  쾌청: 'Sunny',
  '구름 조금': 'Partly Cloudy',
  '구름 많음': 'Mostly Cloudy',
  흐림: 'Cloudy',
  비: 'Rain',
  소나기: 'Showers',
  눈: 'Snow',
  선선함: 'Crisp',
  쌀쌀함: 'Chilly',
  포근함: 'Mild',
};

export function inferWeatherKey(rawSummary) {
  const s = String(rawSummary || '').trim().toLowerCase();
  if (!s) return '';
  if (/비|소나기|rain|shower|drizzle/.test(s)) return 'rain';
  if (/눈|snow|sleet/.test(s)) return 'snow';
  if (/구름\s*조금|구름조금|partly/.test(s)) return 'partly';
  if (/흐림|구름|안개|cloud|overcast|fog/.test(s)) return 'cloudy';
  if (/맑음|쾌청|clear|sun/.test(s)) return 'clear';
  return '';
}

export function isUsableLiveWeather(liveWeather) {
  return Boolean(
    liveWeather &&
      typeof liveWeather === 'object' &&
      liveWeather.weatherUnavailable !== true &&
      liveWeather.fallbackUsed !== true &&
      liveWeather.isSimulated !== true &&
      liveWeather.dayTarget !== 'tomorrow'
  );
}

export const WEATHER_MAX_AGE_MS = 3 * 60 * 60 * 1000;

function formatDateInTimeZoneOrNull(timestampMs, timeZone) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return null;
  try {
    const key = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone.trim(),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(timestampMs));
    return isValidIsoCalendarDate(key) ? key : null;
  } catch {
    return null;
  }
}

export function isWeatherFreshForDate(liveWeather, targetDate = '', nowMs = Date.now()) {
  if (!liveWeather || typeof liveWeather !== 'object') return false;
  const normalizedTarget = String(targetDate || '').trim().slice(0, 10);
  const rawDate = typeof liveWeather.date === 'string' ? liveWeather.date.trim() : '';
  const rawTimeZone = typeof liveWeather.timezone === 'string' ? liveWeather.timezone.trim() : '';
  if (rawDate) {
    const normalizedWeatherDate = rawDate.slice(0, 10);
    if (!isValidIsoCalendarDate(normalizedWeatherDate)) return false;
    if (!normalizedTarget || !isValidIsoCalendarDate(normalizedTarget)) return false;
    if (
      hasPlaceDayPassed(
        {
          date: normalizedWeatherDate,
          timezone: rawTimeZone || undefined,
          dayTarget: liveWeather.dayTarget,
        },
        nowMs
      )
    ) {
      return false;
    }
    return normalizedWeatherDate === normalizedTarget;
  }
  const rawFetchedAt = liveWeather.fetchedAt;
  let fetchedMs = Number.NaN;
  if (typeof rawFetchedAt === 'number' && Number.isFinite(rawFetchedAt)) {
    fetchedMs = rawFetchedAt;
  } else if (typeof rawFetchedAt === 'string' && rawFetchedAt.trim()) {
    fetchedMs = Date.parse(rawFetchedAt.trim());
  }
  if (!Number.isFinite(fetchedMs) || !Number.isFinite(nowMs)) return false;
  const ageMs = nowMs - fetchedMs;
  if (ageMs < 0 || ageMs >= WEATHER_MAX_AGE_MS) return false;
  const fetchedLocalDay = formatIsoDateLocal(new Date(fetchedMs));
  const nowLocalDay = formatIsoDateLocal(new Date(nowMs));
  if (fetchedLocalDay !== nowLocalDay) return false;
  if (
    normalizedTarget &&
    (!isValidIsoCalendarDate(normalizedTarget) || fetchedLocalDay !== normalizedTarget)
  ) {
    return false;
  }
  if (rawTimeZone) {
    const fetchedPlaceDay = formatDateInTimeZoneOrNull(fetchedMs, rawTimeZone);
    const nowPlaceDay = formatDateInTimeZoneOrNull(nowMs, rawTimeZone);
    if (fetchedPlaceDay && nowPlaceDay && fetchedPlaceDay !== nowPlaceDay) {
      return false;
    }
    if (normalizedTarget && fetchedPlaceDay && fetchedPlaceDay !== normalizedTarget) {
      return false;
    }
  }
  return true;
}

export function resolveDefaultWeatherFields(
  liveWeather,
  selectedDate = '',
  todayStr = '',
  nowMs = Date.now()
) {
  const normalizedSelected = String(selectedDate || '').trim().slice(0, 10);
  const normalizedToday = String(todayStr || '').trim().slice(0, 10);
  if (normalizedSelected || normalizedToday) {
    if (
      !normalizedSelected ||
      !normalizedToday ||
      normalizedSelected !== normalizedToday
    ) {
      return { weatherKey: '', tempInput: '' };
    }
  }
  if (!isUsableLiveWeather(liveWeather)) {
    return { weatherKey: '', tempInput: '' };
  }
  if (!isWeatherFreshForDate(liveWeather, normalizedToday || normalizedSelected, nowMs)) {
    return { weatherKey: '', tempInput: '' };
  }
  const weatherKey = inferWeatherKey(
    liveWeather.condition || liveWeather.label || liveWeather.weather_summary || liveWeather.summary
  );
  let rawTemp =
    liveWeather.tempCurrent ??
    liveWeather.temp_c ??
    liveWeather.tempAvg ??
    liveWeather.feelsLikeTemp;
  if (rawTemp === undefined || rawTemp === null || rawTemp === '') {
    const tMax = Number(liveWeather.tempMax);
    const tMin = Number(liveWeather.tempMin);
    if (Number.isFinite(tMax) && Number.isFinite(tMin)) {
      rawTemp = (tMax + tMin) / 2;
    } else if (Number.isFinite(tMax)) {
      rawTemp = tMax;
    }
  }
  const hasNumericTemp =
    rawTemp !== undefined &&
    rawTemp !== null &&
    rawTemp !== '' &&
    typeof rawTemp !== 'boolean' &&
    Number.isFinite(Number(rawTemp));
  const roundedTemp = hasNumericTemp ? Math.round(Number(rawTemp)) : 0;
  const tempInput = hasNumericTemp ? String(roundedTemp === 0 ? 0 : roundedTemp) : '';
  return { weatherKey, tempInput };
}

/**
 * @param {{ isNewEntry?: boolean, weatherEditedByHand?: boolean, currentWeatherKey?: string, currentTempInput?: string, nextDate?: string, todayStr?: string, liveWeather?: Record<string, any> | null, nowMs?: number }} [params]
 */
export function resolveDrawerWeatherOnDateChange({
  isNewEntry = true,
  weatherEditedByHand = false,
  currentWeatherKey = '',
  currentTempInput = '',
  nextDate = '',
  todayStr = '',
  liveWeather = null,
  nowMs = Date.now(),
} = {}) {
  if (!isNewEntry || weatherEditedByHand) {
    return {
      weatherKey: String(currentWeatherKey || ''),
      tempInput: String(currentTempInput ?? ''),
    };
  }
  return resolveDefaultWeatherFields(liveWeather, nextDate, todayStr, nowMs);
}

export function parseIsoDateLocal(dateStr) {
  const match = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    const [y, m, d] = getSeoulTodayIso().split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function formatIsoDateLocal(dt) {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftIsoDate(dateStr, deltaDays) {
  const dt = parseIsoDateLocal(dateStr);
  dt.setDate(dt.getDate() + deltaDays);
  return formatIsoDateLocal(dt);
}

export function shiftIsoMonth(dateStr, deltaMonths) {
  const dt = parseIsoDateLocal(dateStr);
  const targetDay = dt.getDate();
  const shifted = new Date(dt.getFullYear(), dt.getMonth() + deltaMonths, 1);
  const maxDay = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();
  shifted.setDate(Math.min(targetDay, maxDay));
  return formatIsoDateLocal(shifted);
}

/**
 * Returns the month key and inclusive visible date range matching CalendarLookbookGrid.
 * @param {string} cursorDate
 * @param {'month' | 'week'} [viewMode]
 * @returns {{ monthKey: string, from: string, to: string }}
 */
export function getVisibleCalendarRange(cursorDate, viewMode = 'month') {
  const cursorDt = parseIsoDateLocal(cursorDate);
  const year = cursorDt.getFullYear();
  const month = cursorDt.getMonth();
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  if (viewMode === 'week') {
    const startOffset = cursorDt.getDay();
    const gridStart = new Date(year, month, cursorDt.getDate() - startOffset);
    const gridEnd = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + 6
    );
    return {
      monthKey,
      from: formatIsoDateLocal(gridStart),
      to: formatIsoDateLocal(gridEnd),
    };
  }
  const firstOfMonth = new Date(year, month, 1);
  const startDow = firstOfMonth.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = startDow + daysInMonth > 35 ? 42 : 35;
  const gridStart = new Date(year, month, 1 - startDow);
  const gridEnd = new Date(
    gridStart.getFullYear(),
    gridStart.getMonth(),
    gridStart.getDate() + totalCells - 1
  );
  return {
    monthKey,
    from: formatIsoDateLocal(gridStart),
    to: formatIsoDateLocal(gridEnd),
  };
}

/**
 * @param {string} monthKey
 * @returns {{ monthKey: string, from: string, to: string } | null}
 */
export function getCalendarMonthRangeByKey(monthKey) {
  const clean = String(monthKey || '').trim();
  if (!/^\d{4}-\d{2}$/.test(clean)) return null;
  const firstDay = `${clean}-01`;
  if (!isValidIsoCalendarDate(firstDay)) return null;
  return getVisibleCalendarRange(firstDay, 'month');
}

export const CALENDAR_RANGE_MAX_PAGES = 5;

/**
 * @param {{
 *   browserOnly?: boolean,
 *   loading?: boolean,
 *   truncated?: boolean,
 *   oldestDate?: string | null,
 *   rangeFrom?: string | null,
 *   monthKey?: string | null,
 *   loadedMonthKeys?: ReadonlySet<string> | null,
 * }} [params]
 * @returns {boolean}
 */
export function shouldFetchOlderCalendarRange({
  browserOnly = false,
  loading = false,
  truncated = false,
  oldestDate = null,
  rangeFrom = null,
  monthKey = '',
  loadedMonthKeys = null,
} = {}) {
  if (browserOnly || loading || !truncated || !monthKey) return false;
  if (!oldestDate || !isValidIsoCalendarDate(oldestDate)) return false;
  if (!rangeFrom || !isValidIsoCalendarDate(rangeFrom)) return false;
  if (loadedMonthKeys && loadedMonthKeys.has(monthKey)) return false;
  // The 120-row cut can split a single day, so include equality on the first visible day.
  return rangeFrom <= oldestDate;
}

/**
 * Fetches one calendar date range across at most `maxPages` pages, stepping `to`
 * backward to each page's `oldestDate` while `truncated` stays true.
 * @param {{
 *   fetchPage: (params: { from: string, to: string }) => Promise<Record<string, any> | null | undefined>,
 *   from: string,
 *   to: string,
 *   expectedCloset?: string,
 *   maxPages?: number,
 * }} params
 * @returns {Promise<{
 *   ok: boolean,
 *   logs: Array<Record<string, any>>,
 *   truncated: boolean,
 *   fromOfflineCache: boolean,
 *   markLoaded: boolean,
 *   pagesFetched: number,
 * }>}
 */
export async function fetchCalendarRangePages({
  fetchPage,
  from,
  to,
  expectedCloset = '',
  maxPages = CALENDAR_RANGE_MAX_PAGES,
}) {
  const safeMaxPages = Math.max(1, Number(maxPages) || CALENDAR_RANGE_MAX_PAGES);
  const startFrom = String(from || '').slice(0, 10);
  let nextTo = String(to || '').slice(0, 10);
  /** @type {Array<Record<string, any>>} */
  let merged = [];
  const seenIds = new Set();
  let stillTruncated = false;
  let anyFromOfflineCache = false;
  let pagesFetched = 0;

  for (let page = 0; page < safeMaxPages; page += 1) {
    if (!startFrom || !nextTo || startFrom > nextTo) break;
    const res = await fetchPage({ from: startFrom, to: nextTo });
    pagesFetched += 1;
    const rawRows = Array.isArray(res?.logs) ? res.logs : [];
    const filteredRows = filterCalendarLogsForCloset(rawRows, expectedCloset);
    if (rawRows.length > 0 && filteredRows.length === 0) {
      return {
        ok: false,
        logs: [],
        truncated: false,
        fromOfflineCache: false,
        markLoaded: false,
        pagesFetched,
      };
    }

    const fromOffline = Boolean(res && res._fromOfflineCache);
    if (fromOffline) anyFromOfflineCache = true;

    let addedNewId = false;
    for (const row of filteredRows) {
      if (row.id === null || row.id === undefined || row.id === '') continue;
      const key = String(row.id);
      if (!seenIds.has(key)) {
        seenIds.add(key);
        addedNewId = true;
      }
    }
    merged = mergeCalendarLogsById(merged, filteredRows);

    const pageTruncated = res?.truncated === true;
    stillTruncated = pageTruncated;
    if (!pageTruncated || fromOffline || !addedNewId) break;

    const oldestDate =
      typeof res?.oldestDate === 'string' ? res.oldestDate.trim().slice(0, 10) : '';
    if (
      !oldestDate ||
      !isValidIsoCalendarDate(oldestDate) ||
      oldestDate < startFrom ||
      oldestDate > nextTo
    ) {
      break;
    }
    nextTo = oldestDate;
  }

  return {
    ok: true,
    logs: merged,
    truncated: stillTruncated,
    fromOfflineCache: anyFromOfflineCache,
    markLoaded: !stillTruncated && !anyFromOfflineCache,
    pagesFetched,
  };
}

/**
 * @param {Array<Record<string, any>> | null | undefined} logs
 * @param {string} [expectedCloset]
 * @returns {Array<Record<string, any>>}
 */
export function filterCalendarLogsForCloset(logs, expectedCloset = '') {
  if (!Array.isArray(logs)) return [];
  const target = String(expectedCloset || '').trim();
  if (!target || target === 'all') {
    return logs.filter((entry) => Boolean(entry && typeof entry === 'object'));
  }
  return logs.filter(
    (entry) =>
      Boolean(entry && typeof entry === 'object') &&
      (!entry.closet_owner || String(entry.closet_owner) === target)
  );
}

/**
 * Merges calendar logs by id (incoming rows overwrite existing ones) sorted newest first.
 * @param {Array<Record<string, any>>} [existingLogs]
 * @param {Array<Record<string, any>>} [incomingLogs]
 * @returns {Array<Record<string, any>>}
 */
export function mergeCalendarLogsById(existingLogs = [], incomingLogs = []) {
  const byId = new Map();
  const put = (entry) => {
    if (!entry || typeof entry !== 'object') return;
    if (entry.id === null || entry.id === undefined || entry.id === '') return;
    byId.set(String(entry.id), entry);
  };
  for (const entry of Array.isArray(existingLogs) ? existingLogs : []) put(entry);
  for (const entry of Array.isArray(incomingLogs) ? incomingLogs : []) put(entry);
  return Array.from(byId.values()).sort((a, b) => {
    const dateCmp = String(b?.worn_date || '')
      .slice(0, 10)
      .localeCompare(String(a?.worn_date || '').slice(0, 10));
    if (dateCmp !== 0) return dateCmp;
    const numA = Number(a?.id);
    const numB = Number(b?.id);
    if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
      return numB - numA;
    }
    return String(b?.id ?? '').localeCompare(String(a?.id ?? ''));
  });
}

/**
 * Merges a reload's base and asked-range responses into the current logs list.
 * Rows inside fully refreshed ranges are replaced; rows in months loaded while the
 * reload ran (or in failed/truncated/offline ranges) stay unless deleted.
 * @param {{
 *   baseLogs?: Array<Record<string, any>>,
 *   rangeResults?: Array<{ ok?: boolean, from?: string, to?: string, logs?: Array<Record<string, any>>, truncated?: boolean, fromOfflineCache?: boolean }>,
 *   previousLogs?: Array<Record<string, any>>,
 *   deletedLogId?: number | string | null,
 *   expectedCloset?: string,
 *   baseCoversFrom?: string | null,
 * }} [params]
 * @returns {Array<Record<string, any>>}
 */
export function mergeReloadedCalendarLogs({
  baseLogs = [],
  rangeResults = [],
  previousLogs = [],
  deletedLogId = null,
  expectedCloset = '',
  baseCoversFrom = null,
} = {}) {
  const deletedKey =
    deletedLogId !== null && deletedLogId !== undefined && deletedLogId !== ''
      ? String(deletedLogId)
      : null;
  let fresh = filterCalendarLogsForCloset(baseLogs, expectedCloset).filter(
    (entry) => deletedKey === null || String(entry.id) !== deletedKey
  );
  const safeRanges = Array.isArray(rangeResults) ? rangeResults : [];
  for (const result of safeRanges) {
    if (!result || !result.ok) continue;
    const freshRows = filterCalendarLogsForCloset(result.logs, expectedCloset).filter(
      (entry) => deletedKey === null || String(entry.id) !== deletedKey
    );
    fresh = mergeCalendarLogsById(fresh, freshRows);
  }
  const freshIds = new Set(
    fresh
      .filter((entry) => entry && entry.id !== null && entry.id !== undefined && entry.id !== '')
      .map((entry) => String(entry.id))
  );
  const replacedRanges = safeRanges.filter(
    (result) =>
      result &&
      result.ok &&
      !result.truncated &&
      !result.fromOfflineCache &&
      result.from &&
      result.to
  );
  const retained = filterCalendarLogsForCloset(previousLogs, expectedCloset).filter((entry) => {
    if (entry.id === null || entry.id === undefined || entry.id === '') return false;
    const key = String(entry.id);
    if (key === deletedKey || freshIds.has(key)) return false;
    const d = String(entry.worn_date || '').slice(0, 10);
    if (d && replacedRanges.some((r) => d >= r.from && d <= r.to)) return false;
    // The newest list is complete from this date on: a row it lacks was deleted elsewhere.
    if (baseCoversFrom !== null && d >= baseCoversFrom) return false;
    return true;
  });
  return mergeCalendarLogsById(fresh, retained);
}

export function localizeWeatherText(rawSummary, lang = 'ko') {
  const raw = String(rawSummary || '').trim();
  if (!raw) return '';
  if (lang !== 'en') return raw;
  if (Object.hasOwn(WEATHER_KO_TO_EN, raw)) {
    return WEATHER_KO_TO_EN[raw];
  }
  return localizeCalendarNote(raw, 'en');
}

export function resolveWeatherVisual(entry, lang = 'ko') {
  const rawSummary = String(entry?.weather_summary || '').trim();
  const rawNote = String(entry?.note || '').trim();
  const combined = `${rawSummary} ${rawNote}`.toLowerCase();

  let tempLabel = '';
  if (entry?.temp_c !== null && entry?.temp_c !== undefined && entry?.temp_c !== '') {
    const num = Number(entry.temp_c);
    if (Number.isFinite(num)) {
      tempLabel = `${Math.round(num)}°`;
    }
  }
  if (!tempLabel) {
    const rangeMatch = rawNote.match(/\((-?\d+°\/-?\d+°)\)/);
    if (rangeMatch) {
      tempLabel = rangeMatch[1];
    } else {
      const singleMatch = `${rawSummary} ${rawNote}`.match(/(-?\d+)\s*°C?/i);
      if (singleMatch) {
        tempLabel = `${singleMatch[1]}°`;
      }
    }
  }

  let IconComp = null;
  if (/비|소나기|우천|rain|shower|drizzle/.test(combined)) {
    IconComp = CloudRain;
  } else if (/눈|설경|snow|sleet/.test(combined)) {
    IconComp = Snowflake;
  } else if (/구름\s*조금|구름조금|partly/.test(combined)) {
    IconComp = CloudSun;
  } else if (/흐림|구름|안개|cloud|overcast|fog/.test(combined)) {
    IconComp = Cloud;
  } else if (/맑음|쾌청|clear|sun/.test(combined)) {
    IconComp = Sun;
  }

  const condLabel = localizeWeatherText(rawSummary, lang);
  if (!tempLabel && !condLabel) return null;

  return {
    IconComp,
    tempLabel,
    condLabel,
  };
}

/**
 * Returns the server-reported count of garments removed from `entry.item_ids`
 * because the current reader cannot open them (or they were deleted).
 *
 * @param {Record<string, any> | null | undefined} entry
 * @returns {number}
 */
export function getHiddenItemCount(entry) {
  const count = Number(entry?.hidden_item_count);
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

/**
 * True when the server hid an unreadable outfit linked to this entry.
 *
 * @param {Record<string, any> | null | undefined} entry
 * @returns {boolean}
 */
export function isHiddenOutfit(entry) {
  return entry?.hidden_outfit === true;
}

export function resolveEntryItems(entry, outfits, garmentMap) {
  if (!entry) return [];
  const matchedOutfit = outfits.find((o) => Number(o.id) === Number(entry.outfit_id));
  const entryItemsById = new Map(
    [
      ...(Array.isArray(entry.items) ? entry.items : []),
      ...(Array.isArray(matchedOutfit?.items) ? matchedOutfit.items : []),
    ]
      .filter(Boolean)
      .map((item) => [Number(item.id), item])
  );
  const rawIds =
    Array.isArray(entry.item_ids) && (entry.item_ids.length > 0 || getHiddenItemCount(entry) > 0)
      ? entry.item_ids
      : Array.isArray(matchedOutfit?.item_ids)
        ? matchedOutfit.item_ids
        : [];

  const fromMap = rawIds
    .map((id) => garmentMap.get(Number(id)) || entryItemsById.get(Number(id)))
    .filter(Boolean);
  if (fromMap.length > 0) return fromMap;

  if (Array.isArray(entry.items) && entry.items.length > 0) {
    return entry.items.filter(Boolean);
  }
  return [];
}

/**
 * Returns positive garment IDs saved in `entry.item_ids` that cannot be opened
 * from `garmentMap` or embedded item lists (e.g. from a left shared closet or deleted).
 *
 * @param {Record<string, any> | null | undefined} entry
 * @param {Array<Record<string, any>>} [outfits]
 * @param {Map<number, any> | null} [garmentMap]
 * @returns {number[]}
 */
export function resolveUnreadableEntryItemIds(entry, outfits = [], garmentMap = null) {
  if (!entry || !Array.isArray(entry.item_ids) || entry.item_ids.length === 0) return [];
  const matchedOutfit = (Array.isArray(outfits) ? outfits : []).find(
    (o) => Number(o.id) === Number(entry.outfit_id)
  );
  const embeddedById = new Map(
    [
      ...(Array.isArray(entry.items) ? entry.items : []),
      ...(Array.isArray(matchedOutfit?.items) ? matchedOutfit.items : []),
    ]
      .filter(Boolean)
      .map((item) => [Number(item.id), item])
  );
  const resolvedMap = garmentMap instanceof Map ? garmentMap : new Map();
  const seen = new Set();
  const unreadable = [];
  for (const rawId of entry.item_ids) {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    if (!resolvedMap.has(id) && !embeddedById.has(id)) {
      unreadable.push(id);
    }
  }
  return unreadable;
}

export function resolveEntryTitle(entry, outfits, lang = 'ko') {
  if (!entry) return '';
  const matchedOutfit = outfits.find((o) => Number(o.id) === Number(entry.outfit_id));
  return (
    localizeOutfitTitle(matchedOutfit?.title, lang) ||
    localizeCalendarNote(entry.note, lang) ||
    tx(lang, '데일리 룩', 'Daily Look')
  );
}

/**
 * @param {{
 *   garments?: Array<Record<string, any>>,
 *   logs?: Array<Record<string, any>>,
 *   outfits?: Array<Record<string, any>>,
 *   baseMap?: Map<number, any> | null,
 * }} [options]
 * @returns {Map<number, any>}
 */
export function buildCalendarGarmentMap({
  garments = [],
  logs = [],
  outfits = [],
  baseMap = null,
} = {}) {
  const map = new Map();
  const addItem = (item) => {
    if (!item || typeof item !== 'object') return;
    const id = Number(item.id);
    if (Number.isFinite(id)) {
      map.set(id, item);
    }
  };
  for (const entry of Array.isArray(logs) ? logs : []) {
    for (const item of Array.isArray(entry?.items) ? entry.items : []) {
      addItem(item);
    }
  }
  for (const outfit of Array.isArray(outfits) ? outfits : []) {
    for (const item of Array.isArray(outfit?.items) ? outfit.items : []) {
      addItem(item);
    }
  }
  if (baseMap instanceof Map) {
    for (const [id, item] of baseMap.entries()) {
      const numId = Number(id);
      if (Number.isFinite(numId) && item) {
        map.set(numId, item);
      }
    }
  }
  for (const item of Array.isArray(garments) ? garments : []) {
    addItem(item);
  }
  return map;
}

/**
 * @param {{
 *   garments?: Array<Record<string, any>>,
 *   activeEntry?: Record<string, any> | null,
 *   selectedItemIds?: Array<number | string>,
 *   outfits?: Array<Record<string, any>>,
 *   garmentMap?: Map<number, any> | null,
 * }} [options]
 * @returns {Array<Record<string, any>>}
 */
export function buildCalendarPickerGarments({
  garments = [],
  activeEntry = null,
  selectedItemIds = [],
  outfits = [],
  garmentMap = null,
} = {}) {
  const activeList = filterActiveClosetGarments(garments);
  const result = [];
  const seen = new Set();

  for (const item of activeList) {
    const id = Number(item?.id);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(item);
  }

  const resolvedMap = garmentMap instanceof Map ? garmentMap : new Map();
  const referencedIds = [
    ...(Array.isArray(selectedItemIds) ? selectedItemIds : []),
    ...(activeEntry
      ? resolveEntryItems(activeEntry, Array.isArray(outfits) ? outfits : [], resolvedMap).map(
          (item) => Number(item.id)
        )
      : []),
  ];

  for (const rawId of referencedIds) {
    const id = Number(rawId);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    const resolved = resolvedMap.get(id);
    if (!resolved) continue;
    seen.add(id);
    result.push(resolved);
  }

  return result;
}

export const ALL_INACTIVE_OUTFIT_KO =
  '기부하거나 정리한 옷만 있는 코디예요. 지금 옷장에 있는 옷을 골라 주세요.';
export const ALL_INACTIVE_OUTFIT_EN =
  'This outfit only has clothes you donated, sold or archived. Choose pieces that are in your closet now.';

/**
 * Splits an outfit's garment IDs into calendar-eligible (owned or unknown/deleted),
 * wishlist-only, and inactive (donated, sold, or archived) IDs so mixed outfits can
 * still be linked with owned `item_ids`. Pass `{ keepInactive: true }` when editing
 * a past entry so inactive garments remain in `ownedIds`.
 *
 * @param {Record<string, any> | null | undefined} outfit
 * @param {Map<number, any> | null} [garmentMap]
 * @param {{ keepInactive?: boolean }} [options]
 * @returns {{ ownedIds: number[], wishlistIds: number[], inactiveIds: number[] }}
 */
export function splitOutfitWishlistItemIds(outfit, garmentMap = null, options = {}) {
  const keepInactive = options?.keepInactive === true;
  const rawIds = Array.isArray(outfit?.item_ids) ? outfit.item_ids : [];
  const itemById = new Map(
    (Array.isArray(outfit?.items) ? outfit.items : [])
      .filter(Boolean)
      .map((item) => [Number(item.id), item])
  );
  const ownedIds = [];
  const wishlistIds = [];
  const inactiveIds = [];
  const seen = new Set();
  for (const rawId of rawIds) {
    const id = Number(rawId);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    const resolved =
      (garmentMap instanceof Map ? garmentMap.get(id) : null) || itemById.get(id) || null;
    if (resolved?.is_wishlist) {
      wishlistIds.push(id);
    } else if (!keepInactive && resolved && !isActiveClosetGarment(resolved)) {
      inactiveIds.push(id);
    } else {
      ownedIds.push(id);
    }
  }
  return { ownedIds, wishlistIds, inactiveIds };
}

/**
 * @param {{
 *   selectedDate?: string,
 *   todayStr?: string,
 *   closetKey?: string,
 *   activeGarments?: Array<Record<string, any>>,
 *   outfits?: Array<Record<string, any>>,
 *   garmentMap?: Map<number, any> | null,
 *   currentLookItemIds?: Array<number | string> | null,
 * }} [options]
 * @returns {{
 *   selectedOutfitId: string,
 *   selectedItemIds: number[],
 *   pickerTab: 'outfits' | 'pieces',
 *   fromStudioLook: boolean,
 * }}
 */
export function resolveNewCalendarEntrySelection({
  selectedDate = '',
  todayStr = '',
  closetKey = 'sample',
  activeGarments = [],
  outfits = [],
  garmentMap = null,
  currentLookItemIds = null,
} = {}) {
  const normalizedSelectedDate = String(selectedDate || '').slice(0, 10);
  const normalizedTodayStr = String(todayStr || '').slice(0, 10);
  const isTodayOrLater = Boolean(
    normalizedSelectedDate && normalizedTodayStr && normalizedSelectedDate >= normalizedTodayStr
  );

  if (isTodayOrLater) {
    const activeList = filterActiveClosetGarments(activeGarments).filter((g) => !g?.is_wishlist);
    const activeIdSet = new Set(
      activeList
        .map((g) => Number(g?.id))
        .filter((id) => Number.isFinite(id) && id > 0)
    );
    const rawLookIds = Array.isArray(currentLookItemIds)
      ? currentLookItemIds
      : getCurrentLookItemIds(closetKey);
    const matchedLookIds = [];
    const seen = new Set();
    for (const rawId of rawLookIds) {
      const id = Number(rawId);
      if (!Number.isFinite(id) || id <= 0 || seen.has(id) || !activeIdSet.has(id)) continue;
      seen.add(id);
      matchedLookIds.push(id);
    }
    if (matchedLookIds.length > 0) {
      return {
        selectedOutfitId: '',
        selectedItemIds: matchedLookIds,
        pickerTab: 'pieces',
        fromStudioLook: true,
      };
    }
  }

  for (const outfit of Array.isArray(outfits) ? outfits : []) {
    const { ownedIds, wishlistIds, inactiveIds } = splitOutfitWishlistItemIds(outfit, garmentMap);
    if (ownedIds.length > 0) {
      return {
        selectedOutfitId: String(outfit.id),
        selectedItemIds: ownedIds,
        pickerTab: 'outfits',
        fromStudioLook: false,
      };
    }
    if (wishlistIds.length === 0 && inactiveIds.length === 0) {
      return {
        selectedOutfitId: String(outfit.id),
        selectedItemIds: [],
        pickerTab: 'outfits',
        fromStudioLook: false,
      };
    }
  }

  return {
    selectedOutfitId: '',
    selectedItemIds: [],
    pickerTab: 'pieces',
    fromStudioLook: false,
  };
}

/**
 * @param {{
 *   selectedDate?: string,
 *   initialEntryId?: number | string | null,
 *   dateEntries?: Array<Record<string, any>>,
 *   outfits?: Array<Record<string, any>>,
 *   garments?: Array<Record<string, any>>,
 *   garmentMap?: Map<number, any> | null,
 *   lang?: string,
 *   todayStr?: string,
 *   liveWeather?: Record<string, any> | null,
 *   closetKey?: string,
 *   currentLookItemIds?: Array<number | string> | null,
 *   nowMs?: number,
 * }} [options]
 * @returns {{
 *   activeEntryKey: string,
 *   status: 'planned' | 'worn',
 *   weatherKey: string,
 *   tempInput: string,
 *   noteInput: string,
 *   selectedOutfitId: string,
 *   selectedItemIds: number[],
 *   unreadableItemIds: number[],
 *   hiddenItemCount: number,
 *   hiddenOutfit: boolean,
 *   pickerTab: 'outfits' | 'pieces',
 *   fromStudioLook: boolean,
 * }}
 */
export function buildCalendarDrawerInitialState({
  selectedDate = '',
  initialEntryId = null,
  dateEntries = [],
  outfits = [],
  garments = [],
  garmentMap = null,
  lang = 'ko',
  todayStr = '',
  liveWeather = null,
  closetKey = 'sample',
  currentLookItemIds = null,
  nowMs = Date.now(),
} = {}) {
  const safeEntries = Array.isArray(dateEntries) ? dateEntries : [];
  const safeOutfits = Array.isArray(outfits) ? outfits : [];
  const resolvedMap = garmentMap instanceof Map ? garmentMap : new Map();

  let targetEntry = null;
  if (initialEntryId !== 'new') {
    if (initialEntryId !== null && initialEntryId !== undefined) {
      targetEntry = safeEntries.find((e) => Number(e.id) === Number(initialEntryId)) || null;
    }
    if (!targetEntry && safeEntries.length > 0) {
      targetEntry = safeEntries[0];
    }
  }

  if (targetEntry) {
    const outId = targetEntry.outfit_id ? String(targetEntry.outfit_id) : '';
    const resolvedItems = resolveEntryItems(targetEntry, safeOutfits, resolvedMap);
    const unreadableItemIds = resolveUnreadableEntryItemIds(targetEntry, safeOutfits, resolvedMap);
    const hiddenItemCount = getHiddenItemCount(targetEntry);
    const hiddenOutfit = isHiddenOutfit(targetEntry);
    return {
      activeEntryKey: String(targetEntry.id),
      status: targetEntry.status === 'planned' ? 'planned' : 'worn',
      weatherKey: inferWeatherKey(targetEntry.weather_summary),
      tempInput:
        targetEntry.temp_c !== null &&
        targetEntry.temp_c !== undefined &&
        targetEntry.temp_c !== ''
          ? String(Math.round(Number(targetEntry.temp_c)))
          : '',
      noteInput: localizeCalendarNote(targetEntry.note || '', lang),
      selectedOutfitId: outId,
      selectedItemIds: resolvedItems.map((g) => Number(g.id)),
      unreadableItemIds,
      hiddenItemCount,
      hiddenOutfit,
      pickerTab: outId || safeOutfits.length > 0 ? 'outfits' : 'pieces',
      fromStudioLook: false,
    };
  }

  const defaultWeather = resolveDefaultWeatherFields(liveWeather, selectedDate, todayStr, nowMs);
  const selection = resolveNewCalendarEntrySelection({
    selectedDate,
    todayStr,
    closetKey,
    activeGarments: garments,
    outfits: safeOutfits,
    garmentMap: resolvedMap,
    currentLookItemIds,
  });

  return {
    activeEntryKey: 'new',
    status: isFutureCalendarDate(selectedDate, todayStr) ? 'planned' : 'worn',
    weatherKey: defaultWeather.weatherKey,
    tempInput: defaultWeather.tempInput,
    noteInput: '',
    selectedOutfitId: selection.selectedOutfitId,
    selectedItemIds: selection.selectedItemIds,
    unreadableItemIds: [],
    hiddenItemCount: 0,
    hiddenOutfit: false,
    pickerTab: selection.pickerTab,
    fromStudioLook: selection.fromStudioLook,
  };
}

/**
 * Counts worn, planned, and active days across the single visible period of the active calendar view.
 * Week mode counts only the 7 days shown in the strip; month mode counts only days belonging to that month.
 *
 * @param {{
 *   viewMode?: string,
 *   weekCells?: ReadonlyArray<any>,
 *   monthCells?: ReadonlyArray<any>,
 * }} input
 */
export function computeCalendarKpiSummary({ viewMode = 'month', weekCells = [], monthCells = [] }) {
  const activeCells =
    viewMode === 'week'
      ? weekCells
      : monthCells.filter((cell) => Boolean(cell?.isCurrentMonth));
  let wornTotal = 0;
  let plannedTotal = 0;
  let activeDays = 0;
  for (const cell of activeCells) {
    const entries = Array.isArray(cell?.entries) ? cell.entries : [];
    if (entries.length > 0) activeDays += 1;
    for (const entry of entries) {
      if (entry?.status === 'planned') plannedTotal += 1;
      else wornTotal += 1;
    }
  }
  return { wornTotal, plannedTotal, activeDays };
}
