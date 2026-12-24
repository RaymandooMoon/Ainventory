/**
 * Shared deterministic unworn rule for the sample demo closet (`closet_owner = 'sample'`).
 * Consumed by both `server/db.js` and `src/utils/standaloneFallback.ts`.
 * No randomness and no dates: depends only on the normalized image path.
 */

export const DEFAULT_SAMPLE_LOOK_UNWORN_PATHS = Object.freeze([
  '/seed/cyber-black-belted-pleated-skirt.webp',
  '/seed/cyber-silver-chain-choker.webp',
  '/seed/s4-winter-15-black-merino-mockneck.webp',
  '/seed/s5-31-black-leather-belt.webp',
]);

const DEFAULT_SAMPLE_LOOK_UNWORN_SET = new Set(DEFAULT_SAMPLE_LOOK_UNWORN_PATHS);

/**
 * Strips URL origin, query string, and hash fragment so identical packshot paths
 * hash to the same value regardless of host or cache-busting query parameters.
 *
 * @param {string | null | undefined} imageUrl
 * @returns {string}
 */
function normalizeSampleImagePath(imageUrl) {
  if (typeof imageUrl !== 'string') return '';
  const trimmed = imageUrl.trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed, 'http://sample.invalid').pathname;
  } catch {
    return trimmed
      .replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/, '')
      .replace(/^\/\/[^/?#]*/, '')
      .replace(/[?#].*$/, '');
  }
}

/**
 * Deterministic 32-bit FNV-1a hash with final avalanche mixing so modulo 3
 * distributes evenly across packshots sharing the `/seed/*.webp` affix.
 *
 * @param {string} path
 * @returns {number}
 */
function hashImagePath(path) {
  let hash = 2166136261;
  for (let i = 0; i < path.length; i += 1) {
    hash ^= path.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  return hash >>> 0;
}

/**
 * Only paths that start with `/seed/` are treated as sample packshots; anything else
 * is never forced to unworn.
 *
 * @param {string | null | undefined} imageUrl
 * @returns {boolean}
 */
export function isSampleGarmentUnworn(imageUrl) {
  if (typeof imageUrl !== 'string') return false;
  const trimmed = imageUrl.trim();
  if (!trimmed) return false;
  if (!trimmed.startsWith('/') && !/^https?:\/\//i.test(trimmed)) return false;
  const normalizedPath = normalizeSampleImagePath(trimmed);
  if (!normalizedPath || !normalizedPath.startsWith('/seed/')) return false;
  if (DEFAULT_SAMPLE_LOOK_UNWORN_SET.has(normalizedPath)) return true;
  return hashImagePath(normalizedPath) % 3 === 0;
}
