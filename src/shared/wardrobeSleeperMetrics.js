import { isActiveClosetGarment } from './garmentStatus.js';

export const SLEEPER_UNWORN_THRESHOLD_DAYS = 45;
const MS_PER_DAY = 86_400_000;

/**
 * 날짜 문자열이나 Date 객체를 UTC 밀리초로 변환합니다.
 * @param {unknown} rawDate
 * @returns {number | null}
 */
function parseTimestampMs(rawDate) {
  if (rawDate instanceof Date) {
    const t = rawDate.getTime();
    return Number.isFinite(t) ? t : null;
  }
  const text = String(rawDate ?? '').trim();
  if (!text) return null;
  // SQLite datetime('now') 형식("YYYY-MM-DD HH:MM:SS")은 UTC 기준으로 해석합니다.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
    ? `${text.replace(' ', 'T')}Z`
    : text;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * 의류의 미착용 일수를 계산합니다. 한 번도 입지 않은 옷은 등록일 기준으로 계산합니다.
 * @param {Record<string, any> | null | undefined} item
 * @param {number} [nowMs]
 * @returns {number | null}
 */
export function computeDaysUnworn(item, nowMs = Date.now()) {
  if (!item || typeof item !== 'object') return null;
  const refDate = item.last_worn_date || item.created_at;
  const refMs = parseTimestampMs(refDate);
  if (refMs === null) return null;
  return Math.max(0, Math.floor((nowMs - refMs) / MS_PER_DAY));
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
