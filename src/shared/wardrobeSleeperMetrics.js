import { isValidEconomyDateKey } from './economyAttendance.js';
import { getSeoulTodayIso } from './garmentLifePolicy.js';
import { isActiveClosetGarment } from './garmentStatus.js';

export const SLEEPER_UNWORN_THRESHOLD_DAYS = 45;
const MS_PER_DAY = 86_400_000;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SQLITE_UTC_DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

/**
 * 날짜 문자열이나 Date 객체를 Asia/Seoul 달력 날짜(YYYY-MM-DD)로 변환합니다.
 * @param {unknown} rawDate
 * @returns {string | null}
 */
function toSeoulDateKey(rawDate) {
  if (rawDate instanceof Date) {
    const t = rawDate.getTime();
    return Number.isFinite(t) ? getSeoulTodayIso(t) : null;
  }
  const text = String(rawDate ?? '').trim();
  if (!text) return null;
  if (DATE_ONLY_RE.test(text)) {
    return isValidEconomyDateKey(text) ? text : null;
  }
  // SQLite datetime('now') 형식("YYYY-MM-DD HH:MM:SS")은 UTC 기준으로 해석한 뒤 KST 날짜로 바꿉니다.
  const normalized = SQLITE_UTC_DATETIME_RE.test(text)
    ? `${text.replace(' ', 'T')}Z`
    : text;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? getSeoulTodayIso(ms) : null;
}

/**
 * YYYY-MM-DD 달력 날짜를 UTC 자정 밀리초로 변환합니다.
 * @param {string} dateKey
 * @returns {number}
 */
function dateKeyToUtcMs(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

/**
 * 의류의 미착용 일수를 KST 달력 날짜 차이로 계산합니다. 한 번도 입지 않은 옷은 등록일 기준으로 계산합니다.
 * @param {Record<string, any> | null | undefined} item
 * @param {number} [nowMs]
 * @returns {number | null}
 */
export function computeDaysUnworn(item, nowMs = Date.now()) {
  if (!item || typeof item !== 'object' || !Number.isFinite(nowMs)) return null;
  const refDate = item.last_worn_date || item.created_at;
  const refDateKey = toSeoulDateKey(refDate);
  if (!refDateKey) return null;
  const todayDateKey = getSeoulTodayIso(nowMs);
  return Math.max(
    0,
    Math.round((dateKeyToUtcMs(todayDateKey) - dateKeyToUtcMs(refDateKey)) / MS_PER_DAY)
  );
}

/**
 * 45일 이상 입지 않은 활성 의류만 추려 오래 안 입은 순으로 정렬합니다.
 * @param {Array<Record<string, any>>} [garments]
 * @param {{ nowMs?: number, minDays?: number, limit?: number }} [options]
 * @returns {Array<Record<string, any>>}
 */
export function selectSleepingGarments(
  garments = [],
  { nowMs = Date.now(), minDays = SLEEPER_UNWORN_THRESHOLD_DAYS, limit = 12 } = {}
) {
  const list = Array.isArray(garments) ? garments : [];
  /** @type {Array<Record<string, any>>} */
  const sleepers = [];
  for (const g of list) {
    if (!g || !isActiveClosetGarment(g)) continue;
    const daysUnworn = computeDaysUnworn(g, nowMs);
    if (daysUnworn === null || daysUnworn < minDays) continue;
    sleepers.push({ ...g, daysUnworn });
  }
  sleepers.sort(
    (a, b) =>
      (Number(b.daysUnworn) || 0) - (Number(a.daysUnworn) || 0) ||
      (Number(a.wear_count) || 0) - (Number(b.wear_count) || 0) ||
      (Number(b.price) || 0) - (Number(a.price) || 0)
  );
  return sleepers.slice(0, limit);
}
