/**
 * Helpers for detecting revoked/deleted shared closet access and identifying
 * per-closet offline cache entries without touching unrelated caches or queues.
 */

export const CLOSET_SCOPED_CACHE_PREFIXES = [
  '/garments',
  '/outfits',
  '/calendar',
  '/packing-lists',
  '/laundry-basket',
  '/analytics',
  '/shopping/history',
  '/weather/recommendations',
  '/weather-styling',
] as const;

export const CLOSET_ACCESS_LOST_STORAGE_PREFIX = 'ainventory_active_real_closet_u';

/**
 * Returns true only for genuine HTTP 403 or 404 responses from a closet read.
 * Network failures, timeouts, offline errors, 401, and 5xx always return false.
 */
export function isClosetAccessLost(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    status?: unknown;
    isBackendUnavailable?: unknown;
    isTimeout?: unknown;
    name?: unknown;
  };
  if (candidate.isBackendUnavailable === true || candidate.isTimeout === true) {
    return false;
  }
  if (candidate.name === 'AbortError') {
    return false;
  }
  if (typeof candidate.status !== 'number') {
    return false;
  }
  return candidate.status === 403 || candidate.status === 404;
}

function normalizeSingleClosetKey(closetKey: string): string {
  const clean = String(closetKey || '').trim();
  if (!clean || clean === 'all') return '';
  return clean;
}

/**
 * Lists the canonical cached GET response path prefixes belonging to one closet key.
 */
export function listClosetCachePaths(closetKey: string): string[] {
  const clean = normalizeSingleClosetKey(closetKey);
  if (!clean) return [];
  const encoded = encodeURIComponent(clean);
  return CLOSET_SCOPED_CACHE_PREFIXES.map((prefix) => `${prefix}?closet=${encoded}`);
}

/**
 * Returns true when an IndexedDB cache key is a non-demo per-closet GET response
 * scoped strictly to the given single closet key (ignoring extra query params).
 */
export function isCacheKeyForCloset(cacheKey: string, closetKey: string): boolean {
  const cleanCloset = normalizeSingleClosetKey(closetKey);
  if (!cleanCloset || typeof cacheKey !== 'string' || !cacheKey) return false;
  if (cacheKey.startsWith('demo:') || cacheKey === '__dead_letter_mutations__') {
    return false;
  }
  const qIdx = cacheKey.indexOf('?');
  if (qIdx < 0) return false;

  const pathname = cacheKey.slice(0, qIdx);
  const matchesPrefix = CLOSET_SCOPED_CACHE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (!matchesPrefix) return false;

  const query = cacheKey.slice(qIdx + 1).split('#')[0];
  const closetParams = new URLSearchParams(query).getAll('closet');
  return closetParams.length === 1 && closetParams[0] === cleanCloset;
}

/**
 * Removes the persisted active closet key for a user if it matches the lost closet
 * (or unconditionally when expectedClosetKey is omitted).
 */
export function clearStoredRealClosetKey(
  userId: number | null | undefined,
  expectedClosetKey?: string
): boolean {
  if (typeof window === 'undefined' || !userId || userId <= 0) return false;
  const storageKey = `${CLOSET_ACCESS_LOST_STORAGE_PREFIX}${userId}`;
  try {
    const current = window.localStorage.getItem(storageKey);
    if (current === null) return false;
    if (expectedClosetKey !== undefined && current.trim() !== String(expectedClosetKey).trim()) {
      return false;
    }
    window.localStorage.removeItem(storageKey);
    return true;
  } catch {
    return false;
  }
}
