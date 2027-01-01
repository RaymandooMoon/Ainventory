/**
 * Shared Asia/Seoul (KST, UTC+9, no DST) date-time formatters.
 * Safe for both browser bundles and Node server modules.
 */

const SEOUL_TIME_ZONE = 'Asia/Seoul';
const SEOUL_OFFSET_MS = 9 * 3_600_000;
const MS_PER_DAY = 86_400_000;

/**
 * Parses an ISO date-time string into epoch milliseconds.
 * @param {unknown} isoValue
 * @returns {number}
 */
function parseIsoMs(isoValue) {
  if (typeof isoValue !== 'string' || !isoValue.trim()) return Number.NaN;
  return Date.parse(isoValue);
}

/**
 * Formats a UTC ISO timestamp as `YYYY-MM-DD HH:mm KST` regardless of device time zone.
 * Returns an empty string when the input is missing or invalid.
 * @param {unknown} isoValue
 * @returns {string}
 */
export function formatKstDateTime(isoValue) {
  const parsed = parseIsoMs(isoValue);
  if (!Number.isFinite(parsed)) return '';
  const k = new Date(parsed + SEOUL_OFFSET_MS);
  const year = k.getUTCFullYear();
  const month = String(k.getUTCMonth() + 1).padStart(2, '0');
  const day = String(k.getUTCDate()).padStart(2, '0');
  const hour = String(k.getUTCHours()).padStart(2, '0');
  const minute = String(k.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hour}:${minute} KST`;
}

/**
 * Formats a UTC ISO timestamp in `Asia/Seoul` with the year and a `KST` suffix
 * using `ko-KR` or `en-US` locale conventions regardless of device time zone.
 * Returns an empty string when the input is missing or invalid.
 * @param {unknown} isoValue
 * @param {string | null | undefined} [lang]
 * @returns {string}
 */
export function formatKstClock(isoValue, lang = 'ko') {
  const parsed = parseIsoMs(isoValue);
  if (!Number.isFinite(parsed)) return '';
  try {
    const isEn = lang === 'en';
    const formatted = new Intl.DateTimeFormat(isEn ? 'en-US' : 'ko-KR', {
      timeZone: SEOUL_TIME_ZONE,
      year: 'numeric',
      month: isEn ? 'short' : 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(parsed));
    return `${formatted} KST`;
  } catch {
    return '';
  }
}

/**
 * Returns milliseconds remaining until the next 00:00:00 Asia/Seoul boundary.
 * Always returns a positive integer in [1, 86_400_000].
 * @param {number} [nowMs]
 * @returns {number}
 */
export function getMsUntilNextKstMidnight(nowMs = Date.now()) {
  if (!Number.isFinite(nowMs)) return MS_PER_DAY;
  const kstMs = nowMs + SEOUL_OFFSET_MS;
  const msIntoKstDay = ((kstMs % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  return Math.max(1, MS_PER_DAY - msIntoKstDay);
}

/**
 * Advances a calendar date from `prevToday` to `nextToday` only when it
 * matches `prevToday`, keeping any user-selected past or future date intact.
 * @param {string} currentDate
 * @param {string} prevToday
 * @param {string} nextToday
 * @returns {string}
 */
export function resolveCalendarRolloverDate(currentDate, prevToday, nextToday) {
  if (!nextToday || prevToday === nextToday) return currentDate;
  return currentDate === prevToday ? nextToday : currentDate;
}
