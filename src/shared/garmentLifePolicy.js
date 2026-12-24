/**
 * Shared opening policy for garment repair records, notes, and costs.
 * Consumed by both `server/garmentLifeEventService.js` and
 * `src/components/life/GarmentLifeSheet.tsx`.
 * Uses Asia/Seoul (UTC+9, no DST) calendar dates in YYYY-MM-DD format.
 */

export const GARMENT_REPAIR_OPENS_ON = '2027-01-25';

const SEOUL_OFFSET_MS = 9 * 3_600_000;
const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Returns today's YYYY-MM-DD in Asia/Seoul (fixed UTC+9, no DST).
 * @param {number} [nowMs]
 * @returns {string}
 */
export function getSeoulTodayIso(nowMs = Date.now()) {
  return new Date(nowMs + SEOUL_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Returns true when repair records, notes, and costs are open on `todayIso`
 * (Asia/Seoul calendar date, YYYY-MM-DD). Omitted or invalid values fall back
 * to the current Asia/Seoul date.
 * @param {string} [todayIso]
 * @returns {boolean}
 */
export function isGarmentRepairOpen(todayIso) {
  const clean = typeof todayIso === 'string' ? todayIso.trim() : '';
  const effective = ISO_DATE_RE.test(clean) ? clean : getSeoulTodayIso();
  return effective >= GARMENT_REPAIR_OPENS_ON;
}
