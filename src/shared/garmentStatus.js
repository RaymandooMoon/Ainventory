/**
 * Shared garment lifecycle status constants and active-closet filters.
 * Keeps server routes and client closet views aligned while retaining
 * donated, sold, and archived garments in history.
 */

export const GARMENT_STATUSES = Object.freeze([
  'active',
  'donated',
  'sold',
  'archived',
  'wishlist',
]);

export const INACTIVE_CLOSET_STATUSES = Object.freeze([
  'donated',
  'sold',
  'archived',
]);

const VALID_STATUS_SET = new Set(GARMENT_STATUSES);
const INACTIVE_STATUS_SET = new Set(INACTIVE_CLOSET_STATUSES);

export function normalizeGarmentStatus(raw) {
  if (typeof raw !== 'string') return null;
  const token = raw.trim().toLowerCase();
  if (!VALID_STATUS_SET.has(token)) return null;
  return token;
}

export function isActiveClosetGarment(garment) {
  if (!garment || typeof garment !== 'object') return false;
  if (typeof garment.status !== 'string') return true;
  const token = garment.status.trim().toLowerCase();
  if (!token) return true;
  return !INACTIVE_STATUS_SET.has(token);
}

export function isDonatedGarment(garment) {
  if (!garment || typeof garment !== 'object') return false;
  if (typeof garment.status !== 'string') return false;
  return garment.status.trim().toLowerCase() === 'donated';
}

export function filterActiveClosetGarments(garments) {
  if (!Array.isArray(garments)) return [];
  return garments.filter((item) => isActiveClosetGarment(item));
}
