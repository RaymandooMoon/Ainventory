/**
 * Bounded, integrity-checked offline cache for PixelAvatarPackV1.
 *
 * Uses an in-memory LRU plus optional browser `localStorage` persistence so
 * Charm view, future Android home widgets, and Wear OS tiles reuse verified
 * packs without re-encoding on every render. Every read and write validates
 * ownerId, size bounds, palette, and CRC32 (fail-closed).
 */
import type { PixelAvatarPackV1 } from './pixelAvatarPack.ts';
import { validatePixelAvatarPack } from './pixelAvatarPack.ts';

const STORAGE_PREFIX = 'hq_pxpack_v1:';
const MAX_MEMORY_ENTRIES = 32;

const memoryCache = new Map<string, PixelAvatarPackV1>();

function buildCacheKey(ownerId: string, lookKey: string, pose: string): string {
  return `${ownerId}|${pose}|${lookKey}`;
}

function getSafeStorage(): Storage | null {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function touchMemory(key: string, pack: PixelAvatarPackV1): void {
  if (memoryCache.has(key)) memoryCache.delete(key);
  memoryCache.set(key, pack);
  while (memoryCache.size > MAX_MEMORY_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
}

export function readCachedPixelAvatarPack(input: {
  ownerId: string;
  lookKey: string;
  pose: string;
  storage?: Storage | null;
}): { pack: PixelAvatarPackV1; byteLength: number } | null {
  const key = buildCacheKey(input.ownerId, input.lookKey, input.pose);
  const memHit = memoryCache.get(key);
  if (memHit) {
    const check = validatePixelAvatarPack(memHit, { expectedOwnerId: input.ownerId });
    if (check.ok) {
      touchMemory(key, memHit);
      return { pack: memHit, byteLength: check.byteLength };
    }
    memoryCache.delete(key);
  }

  const store = input.storage === undefined ? getSafeStorage() : input.storage;
  if (!store) return null;

  try {
    const raw = store.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const check = validatePixelAvatarPack(parsed, { expectedOwnerId: input.ownerId });
    if (!check.ok) {
      store.removeItem(`${STORAGE_PREFIX}${key}`);
      return null;
    }
    const validPack = parsed as PixelAvatarPackV1;
    touchMemory(key, validPack);
    return { pack: validPack, byteLength: check.byteLength };
  } catch {
    return null;
  }
}

export function writeCachedPixelAvatarPack(input: {
  ownerId: string;
  lookKey: string;
  pose: string;
  pack: PixelAvatarPackV1;
  storage?: Storage | null;
}): { ok: boolean; byteLength: number } {
  const check = validatePixelAvatarPack(input.pack, {
    expectedOwnerId: input.ownerId,
    expectedContentKey: input.pack.contentKey,
  });
  if (!check.ok) return { ok: false, byteLength: 0 };

  const key = buildCacheKey(input.ownerId, input.lookKey, input.pose);
  touchMemory(key, input.pack);

  const store = input.storage === undefined ? getSafeStorage() : input.storage;
  if (store) {
    try {
      store.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(input.pack));
    } catch {
      // Storage quota or restricted webview mode degrades gracefully to memory cache.
    }
  }
  return { ok: true, byteLength: check.byteLength };
}

export function clearPixelAvatarPackCache(storage?: Storage | null): void {
  memoryCache.clear();
  const store = storage === undefined ? getSafeStorage() : storage;
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) keys.push(k);
    }
    for (const k of keys) store.removeItem(k);
  } catch {
    // Ignore restricted storage errors.
  }
}
