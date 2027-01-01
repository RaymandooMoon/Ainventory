/**
 * src/shared/economyAttendance.js
 * ---------------------------------------------------------------------------
 * Single-source pure attendance date & streak derivation shared between
 * frontend (`stageBackgroundCatalog.ts`, `economyCloudSync.ts`) and backend
 * (`server/economyLedgerService.js`).
 *
 * Eliminates multi-device drift where `lastAttendanceDate` or `attendanceStreak`
 * could desync from `attendanceDates` and reset Day 7 / Day 30 streak bonuses.
 */

import { getSeoulTodayIso } from './garmentLifePolicy.js';

export const ATTENDANCE_DAILY_REWARD_I = 10;
export const ATTENDANCE_STREAK_7_BONUS_I = 50;
export const ATTENDANCE_STREAK_30_BONUS_I = 200;
export const MAX_ATTENDANCE_DATES_STORED = 400;

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Validates that a string is a real YYYY-MM-DD calendar date.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidEconomyDateKey(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_KEY_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Shifts a YYYY-MM-DD date key by deltaDays using UTC arithmetic (DST-safe).
 * @param {string} dateKey
 * @param {number} deltaDays
 * @returns {string}
 */
export function shiftDateKeyDays(dateKey, deltaDays) {
  const match = DATE_KEY_RE.exec(String(dateKey || ''));
  if (!match) return String(dateKey || '');
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

/**
 * Deduplicates, validates, sorts ascending, and bounds attendance date keys.
 * @param {unknown} rawDates
 * @returns {string[]}
 */
export function normalizeAttendanceDates(rawDates) {
  if (!Array.isArray(rawDates)) return [];
  const valid = new Set();
  for (const item of rawDates) {
    const trimmed = typeof item === 'string' ? item.trim() : '';
    if (isValidEconomyDateKey(trimmed)) {
      valid.add(trimmed);
    }
  }
  const sorted = Array.from(valid).sort();
  return sorted.length > MAX_ATTENDANCE_DATES_STORED
    ? sorted.slice(-MAX_ATTENDANCE_DATES_STORED)
    : sorted;
}

/**
 * Derives the latest attendance date purely from sorted attendanceDates.
 * @param {readonly string[] | null | undefined} attendanceDates
 * @returns {string | null}
 */
export function deriveLastAttendanceDate(attendanceDates) {
  const normalized = normalizeAttendanceDates(attendanceDates);
  return normalized.length > 0 ? normalized[normalized.length - 1] : null;
}

/**
 * Computes consecutive attendance days ending at targetDateKey (inclusive).
 * @param {readonly string[] | null | undefined} attendanceDates
 * @param {string} targetDateKey
 * @returns {number}
 */
export function computeStreakEndingAt(attendanceDates, targetDateKey) {
  if (!isValidEconomyDateKey(targetDateKey)) return 0;
  const dateSet = new Set(normalizeAttendanceDates(attendanceDates));
  let streak = 0;
  let cursor = targetDateKey;
  while (dateSet.has(cursor)) {
    streak += 1;
    cursor = shiftDateKeyDays(cursor, -1);
  }
  return streak;
}

/**
 * Computes the active consecutive attendance streak purely from attendanceDates
 * as of `todayDateKey` (defaults to the current Asia/Seoul date, YYYY-MM-DD).
 * Dates after `todayDateKey` are ignored only for the active streak count so
 * legacy device-local dates do not zero out an active streak.
 * Returns 0 unless the latest attendance date on or before today is today or yesterday.
 * @param {readonly string[] | null | undefined} attendanceDates
 * @param {string} [todayDateKey]
 * @returns {number}
 */
export function computeAttendanceStreakFromDates(attendanceDates, todayDateKey) {
  const normalized = normalizeAttendanceDates(attendanceDates);
  if (normalized.length === 0) return 0;
  const effectiveToday = isValidEconomyDateKey(todayDateKey) ? todayDateKey : getSeoulTodayIso();
  const upToToday = normalized.filter((dateKey) => dateKey <= effectiveToday);
  if (upToToday.length === 0) return 0;
  const lastDate = upToToday[upToToday.length - 1];
  const yesterday = shiftDateKeyDays(effectiveToday, -1);
  if (lastDate !== effectiveToday && lastDate !== yesterday) return 0;
  return computeStreakEndingAt(upToToday, lastDate);
}

/**
 * Pure attendance claim evaluation derived exclusively from attendanceDates + todayDateKey.
 * @param {readonly string[] | null | undefined} attendanceDates
 * @param {string} todayDateKey
 */
export function computeAttendanceClaimReward(attendanceDates, todayDateKey) {
  const normalized = normalizeAttendanceDates(attendanceDates);
  const currentStreak = computeAttendanceStreakFromDates(normalized, todayDateKey);
  const currentLastDate = normalized.length > 0 ? normalized[normalized.length - 1] : null;

  if (!isValidEconomyDateKey(todayDateKey)) {
    return {
      ok: false,
      alreadyClaimed: false,
      reason: 'invalid_date',
      dailyRewardI: 0,
      streak7BonusI: 0,
      streak30BonusI: 0,
      totalAwardedI: 0,
      newStreak: currentStreak,
      nextAttendanceDates: normalized,
      lastAttendanceDate: currentLastDate,
    };
  }

  if (normalized.includes(todayDateKey)) {
    return {
      ok: false,
      alreadyClaimed: true,
      dailyRewardI: 0,
      streak7BonusI: 0,
      streak30BonusI: 0,
      totalAwardedI: 0,
      newStreak: currentStreak,
      nextAttendanceDates: normalized,
      lastAttendanceDate: currentLastDate,
    };
  }

  const nextAttendanceDates = normalizeAttendanceDates([...normalized, todayDateKey]);
  const newStreak = computeStreakEndingAt(nextAttendanceDates, todayDateKey);
  const dailyRewardI = ATTENDANCE_DAILY_REWARD_I;
  const streak7BonusI = newStreak > 0 && newStreak % 7 === 0 ? ATTENDANCE_STREAK_7_BONUS_I : 0;
  const streak30BonusI = newStreak > 0 && newStreak % 30 === 0 ? ATTENDANCE_STREAK_30_BONUS_I : 0;
  const totalAwardedI = dailyRewardI + streak7BonusI + streak30BonusI;

  return {
    ok: true,
    alreadyClaimed: false,
    dailyRewardI,
    streak7BonusI,
    streak30BonusI,
    totalAwardedI,
    newStreak,
    nextAttendanceDates,
    lastAttendanceDate: deriveLastAttendanceDate(nextAttendanceDates),
  };
}
