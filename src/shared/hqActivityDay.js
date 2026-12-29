/** HQ streaks and Past work share a calendar, regardless of the device's time zone. */
export const HQ_ACTIVITY_TIME_ZONE = 'Asia/Seoul';

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: HQ_ACTIVITY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

/** @param {number} timeMs @returns {string} YYYY-MM-DD */
export function hqActivityDay(timeMs) {
  const parts = Object.fromEntries(dayFormat.formatToParts(timeMs).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
