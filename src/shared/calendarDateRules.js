/**
 * Shared calendar date and entry-selection rules used by Express routes,
 * browser stores, and UI helpers.
 */

import { getSeoulTodayIso } from './garmentLifePolicy.js';

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const INVALID_DATE_ERROR_KO = '올바른 날짜를 입력해 주세요.';
export const INVALID_DATE_ERROR_EN = 'Please enter a valid calendar date.';

export const FUTURE_WORN_ERROR_KO = '미래 날짜는 예정으로만 기록할 수 있어요.';
export const FUTURE_WORN_ERROR_EN = 'Future dates can only be saved as planned.';

export const FILTERED_EMPTY_ERROR_KO = '선택한 옷이나 코디를 사용할 수 없어요.';
export const FILTERED_EMPTY_ERROR_EN = 'None of the selected items or outfit can be used.';

export const EMPTY_WORN_ERROR_KO = '착용한 옷이나 코디를 1개 이상 선택해 주세요.';
export const EMPTY_WORN_ERROR_EN = 'Please select at least one item or outfit.';

/**
 * Returns true when `dateStr` is a strict YYYY-MM-DD date that exists on the calendar
 * (rejects nonexistent dates such as '2026-02-30' or '2026-13-01').
 * @param {string | null | undefined} dateStr
 * @returns {boolean}
 */
export function isValidIsoCalendarDate(dateStr) {
  const raw = String(dateStr ?? '').trim();
  if (!ISO_DATE_RE.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Latest calendar day anywhere on Earth (UTC+14) for server-side validation.
 * @param {number} [nowMs]
 * @returns {string}
 */
export function getLatestLocalToday(nowMs = Date.now()) {
  return new Date(nowMs + 14 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Resolves a calendar wear date, defaulting only omitted, null, or blank strings
 * to today in Asia/Seoul (KST). Non-string values return an empty string so
 * `isValidIsoCalendarDate` rejects them instead of turning them into a date.
 * @param {unknown} wornDate
 * @param {number} [nowMs]
 * @returns {string}
 */
export function resolveDefaultWornDate(wornDate, nowMs = Date.now()) {
  if (wornDate === undefined || wornDate === null) {
    return getSeoulTodayIso(nowMs);
  }
  if (typeof wornDate !== 'string') {
    return '';
  }
  const trimmed = wornDate.trim();
  return trimmed === '' ? getSeoulTodayIso(nowMs) : trimmed;
}

/**
 * Client-local YYYY-MM-DD date string.
 * @param {Date} [date]
 * @returns {string}
 */
export function getLocalTodayIso(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns true when `dateStr` and `todayStr` are valid YYYY-MM-DD strings and
 * `dateStr` falls strictly after `todayStr`.
 * @param {string | null | undefined} dateStr
 * @param {string | null | undefined} todayStr
 * @returns {boolean}
 */
export function isFutureCalendarDate(dateStr, todayStr) {
  const d = String(dateStr || '').trim().slice(0, 10);
  const t = String(todayStr || '').trim().slice(0, 10);
  if (!isValidIsoCalendarDate(d) || !isValidIsoCalendarDate(t)) return false;
  return d > t;
}

/**
 * Returns true when saving `status === 'worn'` on a future date should be rejected.
 * @param {string | null | undefined} dateStr
 * @param {string | null | undefined} status
 * @param {string | null | undefined} todayStr
 * @returns {boolean}
 */
export function isFutureWornDisallowed(dateStr, status, todayStr) {
  return status === 'worn' && isFutureCalendarDate(dateStr, todayStr);
}

/**
 * Validates calendar garment/outfit selection rules for POST and PATCH.
 * @param {{
 *   callerSentSelection?: boolean,
 *   hasRemainingSelection?: boolean,
 *   nextStatus?: string | null,
 *   checkEmptyWorn?: boolean,
 * }} [params]
 * @returns {{ ok: true } | { ok: false, error: string, errorEn: string }}
 */
export function evaluateCalendarEntrySelection({
  callerSentSelection = false,
  hasRemainingSelection = false,
  nextStatus = 'worn',
  checkEmptyWorn = true,
} = {}) {
  if (callerSentSelection && !hasRemainingSelection) {
    return {
      ok: false,
      error: FILTERED_EMPTY_ERROR_KO,
      errorEn: FILTERED_EMPTY_ERROR_EN,
    };
  }
  if (checkEmptyWorn && nextStatus === 'worn' && !hasRemainingSelection) {
    return {
      ok: false,
      error: EMPTY_WORN_ERROR_KO,
      errorEn: EMPTY_WORN_ERROR_EN,
    };
  }
  return { ok: true };
}
