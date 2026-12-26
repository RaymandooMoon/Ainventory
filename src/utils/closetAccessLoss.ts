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

export const CLOSET_MIXED_CACHE_PREFIXES = ['/closets'] as const;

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

function splitClosetScopedCacheKey(cacheKey: string): string | null {
  if (typeof cacheKey !== 'string' || !cacheKey) return null;
  if (cacheKey.startsWith('demo:') || cacheKey === '__dead_letter_mutations__') {
    return null;
  }
  const qIdx = cacheKey.indexOf('?');
  const rawPath = qIdx < 0 ? cacheKey : cacheKey.slice(0, qIdx);
  const pathname = rawPath.split('#')[0];
  const matchesPrefix = CLOSET_SCOPED_CACHE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (!matchesPrefix) return null;
  if (qIdx < 0) return '';
  return cacheKey.slice(qIdx + 1).split('#')[0];
}

function isMixedOnlyClosetCacheKey(cacheKey: string): boolean {
  if (typeof cacheKey !== 'string' || !cacheKey) return false;
  if (cacheKey.startsWith('demo:') || cacheKey === '__dead_letter_mutations__') {
    return false;
  }
  const pathname = cacheKey.split('?')[0].split('#')[0];
  return CLOSET_MIXED_CACHE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * Returns true when an IndexedDB cache key belongs to a non-demo closet-scoped route.
 */
export function isClosetScopedCacheKey(cacheKey: string): boolean {
  return splitClosetScopedCacheKey(cacheKey) !== null || isMixedOnlyClosetCacheKey(cacheKey);
}

/**
 * Extracts the single closet key from a non-demo per-closet GET cache key,
 * returning '' for unscoped, mixed (`closet=all` / repeated params), or unrelated keys.
 */
export function extractClosetKeyFromCacheKey(cacheKey: string): string {
  const query = splitClosetScopedCacheKey(cacheKey);
  if (!query) return '';
  const closetParams = new URLSearchParams(query).getAll('closet').map((v) => v.trim());
  if (closetParams.length !== 1) return '';
  const key = closetParams[0];
  if (!key || key === 'all') return '';
  return key;
}

/**
 * Returns true for non-demo closet-scoped cache rows that mix closets (`closet=all`,
 * repeated `closet` params, or `/closets`) or omit a single `closet` param (such as detail rows).
 */
export function isMixedOrUnscopedClosetCacheKey(cacheKey: string): boolean {
  if (isMixedOnlyClosetCacheKey(cacheKey)) return true;
  const query = splitClosetScopedCacheKey(cacheKey);
  if (query === null) return false;
  if (!query) return true;
  const closetParams = new URLSearchParams(query).getAll('closet').map((v) => v.trim());
  if (closetParams.length !== 1) return true;
  return !closetParams[0] || closetParams[0] === 'all';
}

/**
 * Compares known closet keys (from offline cache and the last overview) against
 * a fresh valid closet key list and returns every lost non-sample closet key.
 */
export function findLostClosetKeys(
  knownClosetKeys: Iterable<string>,
  validClosetKeys: Iterable<string>
): string[] {
  const validSet = new Set<string>();
  for (const raw of validClosetKeys) {
    const clean = String(raw || '').trim();
    if (clean) validSet.add(clean);
  }
  const lost = new Set<string>();
  for (const raw of knownClosetKeys) {
    const clean = String(raw || '').trim();
    if (!clean || clean === 'all' || clean === 'sample') continue;
    if (!validSet.has(clean)) lost.add(clean);
  }
  return Array.from(lost);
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
