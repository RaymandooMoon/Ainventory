/**
 * src/shared/googleCalendarLink.js
 * ---------------------------------------------------------------------------
 * Pure helper for building one-tap Google Calendar template URLs without OAuth
 * or API calls (`https://calendar.google.com/calendar/render?action=TEMPLATE`).
 */

export const GOOGLE_CALENDAR_TEMPLATE_BASE_URL = 'https://calendar.google.com/calendar/render';
export const DEFAULT_GOOGLE_CALENDAR_TIME_ZONE = 'Asia/Seoul';
export const GOOGLE_CALENDAR_MAX_DETAILS_LENGTH = 1000;

const MAX_TITLE_LENGTH = 200;
const MAX_LOCATION_LENGTH = 200;
const DEFAULT_TIMED_DURATION_MINUTES = 60;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const COMPACT_DATE_RE = /^(\d{4})(\d{2})(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
const ISO_NAIVE_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const ISO_OFFSET_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})$/i;

/** @type {readonly (RegExp | { pattern: RegExp, preservePrefix: true })[]} */
const PERSONAL_DATA_PATTERNS = [
  // Email addresses (with optional preceding KO/EN label)
  /(?:(?:e-?mail|이메일)\s*[:：=-]?\s*)?[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
  // Korean phone / mobile numbers (with optional preceding label)
  /(?:(?:전화(?:번호)?|연락처|휴대폰|핸드폰|phone|tel|mobile)\s*[:：=-]?\s*)?(?:\+82[\s.-]?0?|\b0)(?:1[016789]|2|[3-6][1-5]|70)[\s.-]?\d{3,4}[\s.-]?\d{4}\b/gi,
  // Compact and formatted international E.164 phone numbers (e.g. +14155550199, +44 20 7946 0958)
  {
    pattern:
      /(?:(?:전화(?:번호)?|연락처|휴대폰|핸드폰)\s*[:：=-]?\s*|\b(?:phone|tel|mobile)(?:\s*[:：=-]\s*|\s+)|(^|[^A-Za-z0-9]))\+[1-9](?:[\s.-]?(?:\(\d{1,4}\)|\d)){6,14}\b/gi,
    preservePrefix: true,
  },
  // North American / local grouped phone numbers (with optional preceding label)
  /(?:(?:\b(?:phone|tel|mobile))\s*[:：=-]?\s*)?(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\b\d{3}[\s.-])\d{3,4}[\s.-]\d{4}\b/gi,
  // Explicitly labeled addresses (KO/EN)
  /(?:집\s*주소|배송지|주소|\b(?:home|street)\s+address\b|\baddress\b)\s*[:：=]\s*[^\n;]+/gi,
  // Korean road / lot street addresses
  /(?:서울(?:특별시|시)?|부산(?:광역시|시)?|대구(?:광역시|시)?|인천(?:광역시|시)?|광주(?:광역시|시)?|대전(?:광역시|시)?|울산(?:광역시|시)?|세종(?:특별자치시|시)?|경기도?|강원(?:특별자치도|도)?|충청?[남북]도?|전라?[남북]도?|전북(?:특별자치도)?|경상?[남북]도?|제주(?:특별자치도|도)?)\s+[가-힣0-9]+(?:시|군|구)\s+[가-힣0-9-]{1,24}(?:\s+[가-힣0-9-]{1,24})?(?:로|길|동|읍|면)\s*\d{1,5}(?:-\d{1,5})?(?:\s+[가-힣0-9-]{1,16}(?:호|층|동))?/g,
  // English numbered street addresses
  /\b\d{1,5}\s+[A-Za-z0-9.\s]{2,40}\b(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Way|Court|Ct\.?)(?=\s|,|;|$)(?:\s*,?\s*(?:Apt|Suite|Ste|Unit|#)\.?\s*[A-Za-z0-9-]+)?/gi,
  // Korean body measurements (requires a non-Hangul boundary to keep garment words like "카키")
  {
    pattern:
      /(^|[^가-힣])(?:신체\s*치수|체형\s*치수|신장|키|체중|몸무게|가슴둘레|허리둘레|엉덩이둘레|어깨너비|다리길이|인심|팔길이)\s*[:：=-]?\s*\d+(?:\.\d+)?\s*(?:cm|kg|in|inch|인치)?/gi,
    preservePrefix: true,
  },
  // English labeled body measurements
  /\b(?:height|weight|chest|bust|waist|hips?|inseam|shoulder(?:\s*width)?|bmi|body\s*measurements?)\b\s*[:=]\s*[^\n,;]+/gi,
  /\b(?:height|weight|chest|bust|waist|hips?|inseam|bmi)\s+\d+(?:\.\d+)?\s*(?:cm|kg|lbs?|in|inch|inches|ft)\b/gi,
  // Combined height/weight shorthand (e.g. 175cm / 68kg) and standalone body weight
  /\b\d{2,3}(?:\.\d+)?\s*cm\s*[/,·\s]+\s*\d{2,3}(?:\.\d+)?\s*kg\b/gi,
  /\b\d{2,3}(?:\.\d+)?\s*(?:kg|lbs)\b/gi,
];

/**
 * @typedef {object} GoogleCalendarEventInput
 * @property {string | null} [title]
 * @property {string | null} [date]
 * @property {string | null} [startDate]
 * @property {string | null} [endDate]
 * @property {string | Date | null} [start]
 * @property {string | Date | null} [end]
 * @property {string | null} [startTime]
 * @property {string | null} [endTime]
 * @property {number | null} [durationMinutes]
 * @property {string | null} [timeZone]
 * @property {boolean | null} [allDay]
 * @property {string | null} [details]
 * @property {readonly (string | { name?: string | null } | null | undefined)[] | null} [items]
 * @property {readonly (string | null | undefined)[] | null} [itemNames]
 * @property {string | null} [note]
 * @property {string | null} [weatherSummary]
 * @property {string | null} [location]
 * @property {number | null} [maxDetailsLength]
 */

/**
 * @param {number} num
 * @param {number} [width]
 * @returns {string}
 */
function padNumber(num, width = 2) {
  return String(num).padStart(width, '0');
}

/**
 * @param {unknown} raw
 * @returns {{ year: number, month: number, day: number } | null}
 */
function parseDateParts(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = ISO_DATE_RE.exec(trimmed) || COMPACT_DATE_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * @param {{ year: number, month: number, day: number }} parts
 * @returns {string}
 */
function formatCompactDate(parts) {
  return `${padNumber(parts.year, 4)}${padNumber(parts.month)}${padNumber(parts.day)}`;
}

/**
 * @param {{ year: number, month: number, day: number }} parts
 * @param {number} deltaDays
 * @returns {{ year: number, month: number, day: number }}
 */
function shiftDateParts(parts, deltaDays) {
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

/**
 * @param {unknown} raw
 * @returns {{ hour: number, minute: number, second: number } | null}
 */
function parseTimeParts(raw) {
  if (typeof raw !== 'string') return null;
  const match = TIME_RE.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] !== undefined ? Number(match[3]) : 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return null;
  }
  return { hour, minute, second };
}

/**
 * @param {number} utcMs
 * @param {string} timeZone
 * @returns {number}
 */
function getTimeZoneOffsetMs(utcMs, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(new Date(utcMs));
  /** @type {Record<string, number>} */
  const values = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }
  const localAsUtc = Date.UTC(
    values.year,
    values.month - 1,
    values.day,
    values.hour === 24 ? 0 : values.hour,
    values.minute,
    values.second
  );
  return localAsUtc - utcMs;
}

/**
 * Validates an optional IANA time zone. Returns `DEFAULT_GOOGLE_CALENDAR_TIME_ZONE`
 * when omitted/empty, the trimmed time zone when valid, or `null` when invalid.
 * @param {unknown} rawTimeZone
 * @returns {string | null}
 */
function resolveTimeZone(rawTimeZone) {
  if (rawTimeZone === undefined || rawTimeZone === null) {
    return DEFAULT_GOOGLE_CALENDAR_TIME_ZONE;
  }
  if (typeof rawTimeZone !== 'string') return null;
  const trimmed = rawTimeZone.trim();
  if (!trimmed) return DEFAULT_GOOGLE_CALENDAR_TIME_ZONE;
  if (trimmed === 'UTC' || trimmed === 'Etc/UTC' || trimmed === 'Asia/Seoul') {
    return trimmed;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).resolvedOptions();
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Extracts calendar `{ year, month, day }` of a UTC timestamp in `timeZone`.
 * @param {number} utcMs
 * @param {string} timeZone
 * @returns {{ year: number, month: number, day: number } | null}
 */
function getZonedDateParts(utcMs, timeZone) {
  if (!Number.isFinite(utcMs)) return null;
  if (timeZone === 'UTC' || timeZone === 'Etc/UTC') {
    const dt = new Date(utcMs);
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
    };
  }
  if (timeZone === 'Asia/Seoul') {
    const dt = new Date(utcMs + KST_OFFSET_MS);
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
    };
  }
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = dtf.formatToParts(new Date(utcMs));
    /** @type {Record<string, number>} */
    const values = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        values[part.type] = Number(part.value);
      }
    }
    if (!values.year || !values.month || !values.day) return null;
    return { year: values.year, month: values.month, day: values.day };
  } catch {
    return null;
  }
}

/**
 * @param {{ year: number, month: number, day: number, hour: number, minute: number, second: number }} parts
 * @param {string} [timeZone]
 * @returns {number | null}
 */
function wallClockToUtcMs(parts, timeZone = DEFAULT_GOOGLE_CALENDAR_TIME_ZONE) {
  const tz = resolveTimeZone(timeZone);
  if (!tz) return null;
  const naiveUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  if (tz === 'UTC' || tz === 'Etc/UTC') return naiveUtcMs;
  if (tz === 'Asia/Seoul') return naiveUtcMs - KST_OFFSET_MS;
  try {
    const firstOffset = getTimeZoneOffsetMs(naiveUtcMs, tz);
    const firstCandidate = naiveUtcMs - firstOffset;
    const secondOffset = getTimeZoneOffsetMs(firstCandidate, tz);
    if (secondOffset === firstOffset) {
      return firstCandidate;
    }
    const secondCandidate = naiveUtcMs - secondOffset;
    const thirdOffset = getTimeZoneOffsetMs(secondCandidate, tz);
    if (thirdOffset === secondOffset) {
      return secondCandidate;
    }
    // Nonexistent wall-clock time in a DST spring-forward gap: move forward across the gap.
    const earlierOffset = Math.min(firstOffset, secondOffset);
    return naiveUtcMs - earlierOffset;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} value
 * @returns {{ dateParts: { year: number, month: number, day: number }, tzSuffix: string } | null}
 */
function parseOffsetDatetimeContext(value) {
  if (typeof value !== 'string') return null;
  const offsetMatch = ISO_OFFSET_DATETIME_RE.exec(value.trim());
  if (!offsetMatch) return null;
  const dateParts = parseDateParts(`${offsetMatch[1]}-${offsetMatch[2]}-${offsetMatch[3]}`);
  if (!dateParts) return null;
  const tzSuffix =
    offsetMatch[7].length === 5 && offsetMatch[7].toUpperCase() !== 'Z'
      ? `${offsetMatch[7].slice(0, 3)}:${offsetMatch[7].slice(3)}`
      : offsetMatch[7].toUpperCase();
  return { dateParts, tzSuffix };
}

/**
 * @param {{ year: number, month: number, day: number }} dateParts
 * @param {{ hour: number, minute: number, second: number }} timeParts
 * @param {string} tzSuffix
 * @returns {number | null}
 */
function offsetDateTimeToUtcMs(dateParts, timeParts, tzSuffix) {
  const ms = Date.parse(
    `${padNumber(dateParts.year, 4)}-${padNumber(dateParts.month)}-${padNumber(dateParts.day)}T` +
      `${padNumber(timeParts.hour)}:${padNumber(timeParts.minute)}:${padNumber(timeParts.second)}${tzSuffix}`
  );
  return Number.isFinite(ms) ? ms : null;
}

/**
 * @param {unknown} value
 * @param {string} timeZone
 * @returns {number | null}
 */
function parseTimedInstantToUtcMs(value, timeZone) {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const offsetMatch = ISO_OFFSET_DATETIME_RE.exec(trimmed);
  if (offsetMatch) {
    const offsetCtx = parseOffsetDatetimeContext(trimmed);
    const timeParts = parseTimeParts(
      `${offsetMatch[4]}:${offsetMatch[5]}:${offsetMatch[6] || '00'}`
    );
    if (!offsetCtx || !timeParts) return null;
    return offsetDateTimeToUtcMs(offsetCtx.dateParts, timeParts, offsetCtx.tzSuffix);
  }

  const naiveMatch = ISO_NAIVE_DATETIME_RE.exec(trimmed);
  if (naiveMatch) {
    const dateParts = parseDateParts(`${naiveMatch[1]}-${naiveMatch[2]}-${naiveMatch[3]}`);
    const timeParts = parseTimeParts(`${naiveMatch[4]}:${naiveMatch[5]}:${naiveMatch[6] || '00'}`);
    if (!dateParts || !timeParts) return null;
    return wallClockToUtcMs({ ...dateParts, ...timeParts }, timeZone);
  }

  return null;
}

/**
 * @param {number} utcMs
 * @returns {string}
 */
function formatUtcCompactTimestamp(utcMs) {
  const dt = new Date(utcMs);
  return (
    `${padNumber(dt.getUTCFullYear(), 4)}` +
    `${padNumber(dt.getUTCMonth() + 1)}` +
    `${padNumber(dt.getUTCDate())}T` +
    `${padNumber(dt.getUTCHours())}` +
    `${padNumber(dt.getUTCMinutes())}` +
    `${padNumber(dt.getUTCSeconds())}Z`
  );
}

/**
 * @param {GoogleCalendarEventInput} input
 * @param {number} startUtcMs
 * @param {string | null | undefined} rawDate
 * @param {string} timeZone
 * @param {boolean} hasExplicitTimeZone
 * @returns {number | null}
 */
function resolveEndTimeUtcMs(input, startUtcMs, rawDate, timeZone, hasExplicitTimeZone) {
  const endTimeParts = parseTimeParts(input.endTime);
  if (!endTimeParts) return null;
  const startOffsetCtx = !hasExplicitTimeZone ? parseOffsetDatetimeContext(input.start) : null;
  const endDateParts = input.endDate
    ? parseDateParts(input.endDate)
    : startOffsetCtx
      ? startOffsetCtx.dateParts
      : getZonedDateParts(startUtcMs, timeZone) || parseDateParts(rawDate);
  if (!endDateParts) return null;

  /** @param {{ year: number, month: number, day: number }} dateParts */
  const toUtc = (dateParts) =>
    startOffsetCtx
      ? offsetDateTimeToUtcMs(dateParts, endTimeParts, startOffsetCtx.tzSuffix)
      : wallClockToUtcMs({ ...dateParts, ...endTimeParts }, timeZone);

  const sameDayEnd = toUtc(endDateParts);
  if (sameDayEnd !== null && sameDayEnd <= startUtcMs && !input.endDate) {
    return toUtc(shiftDateParts(endDateParts, 1));
  }
  return sameDayEnd;
}

/**
 * @param {GoogleCalendarEventInput} input
 * @param {string | null | undefined} rawDate
 * @param {string} timeZone
 * @param {boolean} hasExplicitTimeZone
 * @returns {string}
 */
function formatTimedDates(input, rawDate, timeZone, hasExplicitTimeZone) {
  let startUtcMs = null;
  if (
    input.start !== undefined &&
    input.start !== null &&
    (input.start instanceof Date || /[T ]/.test(String(input.start)))
  ) {
    startUtcMs = parseTimedInstantToUtcMs(input.start, timeZone);
  } else if (rawDate && input.startTime) {
    const dateParts = parseDateParts(rawDate);
    const timeParts = parseTimeParts(input.startTime);
    if (dateParts && timeParts) {
      startUtcMs = wallClockToUtcMs({ ...dateParts, ...timeParts }, timeZone);
    }
  }
  if (startUtcMs === null) return '';

  const parsedDuration = Number(input.durationMinutes);
  const durationMinutes =
    Number.isFinite(parsedDuration) && parsedDuration > 0
      ? parsedDuration
      : DEFAULT_TIMED_DURATION_MINUTES;

  let endUtcMs = null;
  if (input.end !== undefined && input.end !== null) {
    endUtcMs = parseTimedInstantToUtcMs(input.end, timeZone);
  } else if (input.endTime) {
    endUtcMs = resolveEndTimeUtcMs(input, startUtcMs, rawDate, timeZone, hasExplicitTimeZone);
  }
  if (endUtcMs === null || endUtcMs <= startUtcMs) {
    endUtcMs = startUtcMs + durationMinutes * 60 * 1000;
  }

  return `${formatUtcCompactTimestamp(startUtcMs)}/${formatUtcCompactTimestamp(endUtcMs)}`;
}

/**
 * @param {GoogleCalendarEventInput} input
 * @param {string | null | undefined} rawDate
 * @param {string} timeZone
 * @returns {string}
 */
function formatAllDayDates(input, rawDate, timeZone) {
  const startDateParts =
    parseDateParts(rawDate) ||
    (typeof input.start === 'string' ? parseDateParts(input.start.slice(0, 10)) : null) ||
    (input.start instanceof Date && Number.isFinite(input.start.getTime())
      ? getZonedDateParts(input.start.getTime(), timeZone)
      : null);
  if (!startDateParts) return '';

  const endDateParts =
    (input.endDate ? parseDateParts(input.endDate) : null) ||
    (typeof input.end === 'string' ? parseDateParts(input.end.slice(0, 10)) : null) ||
    (input.end instanceof Date && Number.isFinite(input.end.getTime())
      ? getZonedDateParts(input.end.getTime(), timeZone)
      : null);
  const startCompact = formatCompactDate(startDateParts);
  const exclusiveEndParts =
    endDateParts && formatCompactDate(endDateParts) >= startCompact
      ? shiftDateParts(endDateParts, 1)
      : shiftDateParts(startDateParts, 1);

  return `${startCompact}/${formatCompactDate(exclusiveEndParts)}`;
}

/**
 * Resolves the Google Calendar `dates` parameter:
 * - All-day: `YYYYMMDD/YYYYMMDD` (exclusive next day)
 * - Timed: UTC `YYYYMMDDTHHMMSSZ/YYYYMMDDTHHMMSSZ` derived from `timeZone` (default `Asia/Seoul`)
 *
 * @param {GoogleCalendarEventInput | null | undefined} input
 * @returns {string}
 */
export function formatGoogleCalendarDates(input) {
  if (!input || typeof input !== 'object') return '';
  const timeZone = resolveTimeZone(input.timeZone);
  if (!timeZone) return '';
  const hasExplicitTimeZone =
    typeof input.timeZone === 'string' && input.timeZone.trim().length > 0;
  const rawDate =
    input.date ??
    input.startDate ??
    (typeof input.start === 'string' && !/[T ]/.test(input.start) ? input.start : undefined);
  const hasExplicitTime =
    !input.allDay &&
    (Boolean(input.startTime) ||
      input.start instanceof Date ||
      (typeof input.start === 'string' && /[T ]/.test(input.start)));

  return hasExplicitTime
    ? formatTimedDates(input, rawDate, timeZone, hasExplicitTimeZone)
    : formatAllDayDates(input, rawDate, timeZone);
}

/**
 * @param {string} text
 * @param {number} maxLength
 * @returns {string}
 */
function truncateText(text, maxLength) {
  if (!text || text.length <= maxLength) return text;
  if (maxLength <= 1) return text.slice(0, Math.max(0, maxLength));
  let cut = text.slice(0, maxLength - 1);
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}…`;
}

/**
 * Repeatedly removes matches while restoring captured leading boundary characters.
 * Looping ensures a consumed character does not hide an adjacent match.
 * @param {string} text
 * @param {RegExp} pattern
 * @returns {string}
 */
function stripPreservingPrefix(text, pattern) {
  let current = text;
  let next = current.replace(pattern, (_, prefix = '') => prefix);
  while (next !== current) {
    current = next;
    next = current.replace(pattern, (_, prefix = '') => prefix);
  }
  return current;
}

/**
 * Strips emails, phone numbers, street addresses, and body measurements.
 * @param {unknown} raw
 * @returns {string}
 */
function stripPersonalData(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/\r\n?/g, '\n');
  for (const entry of PERSONAL_DATA_PATTERNS) {
    if (entry instanceof RegExp) {
      text = text.replace(entry, '');
    } else if (entry.preservePrefix) {
      text = stripPreservingPrefix(text, entry.pattern);
    }
  }
  const cleanedLines = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine
      .replace(/\(\s*\)|\[\s*\]/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\s*,\s*(?:,\s*)+/g, ', ')
      .replace(/^\s*[,·/|;:]+\s*/, '')
      .replace(/\s*[,·/|;:]+\s*$/, '')
      .trim();
    if (line && !/^[-–—]+$/.test(line)) {
      cleanedLines.push(line);
    }
  }
  return cleanedLines.join('\n');
}

/**
 * Extracts only safe garment/item names from an allowlisted array.
 * @param {unknown} rawItems
 * @returns {string[]}
 */
function extractSafeItemNames(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set();
  const names = [];
  for (const entry of rawItems) {
    const rawName =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object' && typeof entry.name === 'string'
          ? entry.name
          : '';
    const safeName = stripPersonalData(rawName).replace(/\n+/g, ' ').trim();
    if (safeName && !seen.has(safeName)) {
      seen.add(safeName);
      names.push(safeName);
    }
  }
  return names;
}

/**
 * Sanitizes and truncates Google Calendar event details (default <= 1000 chars).
 * @param {unknown} raw
 * @param {number} [maxLength]
 * @returns {string}
 */
export function sanitizeCalendarDetails(raw, maxLength = GOOGLE_CALENDAR_MAX_DETAILS_LENGTH) {
  const parsedMax = Number(maxLength);
  const limit =
    Number.isFinite(parsedMax) && parsedMax > 0
      ? Math.floor(parsedMax)
      : GOOGLE_CALENDAR_MAX_DETAILS_LENGTH;
  return truncateText(stripPersonalData(raw), limit);
}

/**
 * Builds a Google Calendar `render?action=TEMPLATE` URL using `URLSearchParams`.
 * Only allowlisted event/outfit fields are read; personal data is never included.
 *
 * @param {GoogleCalendarEventInput | null | undefined} event
 * @returns {string}
 */
export function buildGoogleCalendarUrl(event) {
  if (!event || typeof event !== 'object') return '';
  const dates = formatGoogleCalendarDates(event);
  if (!dates) return '';

  const cleanTitle =
    truncateText(stripPersonalData(event.title || ''), MAX_TITLE_LENGTH) || 'Outfit';
  const safeItems = extractSafeItemNames([
    ...(Array.isArray(event.itemNames) ? event.itemNames : []),
    ...(Array.isArray(event.items) ? event.items : []),
  ]);
  const detailSections = [];
  if (safeItems.length > 0) detailSections.push(safeItems.join(', '));

  const explicitDetails = stripPersonalData(event.details || '');
  if (explicitDetails && !detailSections.includes(explicitDetails)) {
    detailSections.push(explicitDetails);
  }
  const cleanWeather = stripPersonalData(event.weatherSummary || '');
  if (cleanWeather && !detailSections.includes(cleanWeather)) {
    detailSections.push(cleanWeather);
  }

  const parsedMax = Number(event.maxDetailsLength);
  const maxDetailsLength =
    Number.isFinite(parsedMax) && parsedMax > 0
      ? Math.floor(parsedMax)
      : GOOGLE_CALENDAR_MAX_DETAILS_LENGTH;
  const cleanDetails = truncateText(detailSections.join('\n'), maxDetailsLength);
  const cleanLocation = truncateText(stripPersonalData(event.location || ''), MAX_LOCATION_LENGTH);

  const params = new URLSearchParams();
  params.set('action', 'TEMPLATE');
  params.set('text', cleanTitle);
  params.set('dates', dates);
  if (cleanDetails) params.set('details', cleanDetails);
  if (cleanLocation) params.set('location', cleanLocation);

  return `${GOOGLE_CALENDAR_TEMPLATE_BASE_URL}?${params.toString()}`;
}

/**
 * Picks the primary calendar log entry for one-tap Google Calendar export:
 * 1) Entry matching `preferredEntryId`
 * 2) First entry matching `selectedDate`
 * 3) Nearest upcoming `planned` entry on/after `todayStr`
 * 4) First valid entry in `logs`
 *
 * @param {readonly Record<string, any>[] | null | undefined} logs
 * @param {{ selectedDate?: string | null, preferredEntryId?: string | number | null, todayStr?: string | null }} [options]
 * @returns {Record<string, any> | null}
 */
export function selectPrimaryCalendarEntry(logs, options = {}) {
  if (!Array.isArray(logs) || logs.length === 0) return null;
  const validLogs = logs.filter(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      parseDateParts(String(entry.worn_date || '').slice(0, 10)) !== null
  );
  if (validLogs.length === 0) return null;

  const { selectedDate = '', preferredEntryId = null, todayStr = '' } = options || {};
  if (preferredEntryId !== null && preferredEntryId !== undefined && preferredEntryId !== '') {
    const byId = validLogs.find((entry) => String(entry.id) === String(preferredEntryId));
    if (byId) return byId;
  }

  const normalizedSelected = String(selectedDate || '').slice(0, 10);
  if (normalizedSelected) {
    const onSelectedDate = validLogs.find(
      (entry) => String(entry.worn_date || '').slice(0, 10) === normalizedSelected
    );
    if (onSelectedDate) return onSelectedDate;
  }

  const normalizedToday = String(todayStr || '').slice(0, 10);
  const upcomingPlanned = validLogs
    .filter((entry) => {
      const entryDate = String(entry.worn_date || '').slice(0, 10);
      return entry.status === 'planned' && (!normalizedToday || entryDate >= normalizedToday);
    })
    .sort((a, b) =>
      String(a.worn_date || '').slice(0, 10).localeCompare(String(b.worn_date || '').slice(0, 10))
    );
  if (upcomingPlanned.length > 0) return upcomingPlanned[0];

  return validLogs[0];
}
