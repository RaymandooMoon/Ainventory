/**
 * Offline-First IndexedDB Cache & Cloud Sync Queue (Requirement 8.b & 10.a)
 * - Mirrors GET responses into IndexedDB (`ainventory_offline_v1`) with strict user-scope isolation
 * - Serves cached wardrobe, outfits, weather, calendar, analytics & packing lists when offline
 * - Queues offline mutations (`mutation_queue`), rewrites dependent tempIds, dead-letters permanent 4xx errors,
 *   and flushes automatically upon reconnection
 * - Provides atomic `purgeAllLocalUserData()` for App Store / Play Store immediate account deletion
 */

import type { GarmentRecord, PackingListItem, PackingListRecord } from '../contracts/carbonDesignContract.ts';
import {
  FUTURE_WORN_ERROR_KO,
  INVALID_DATE_ERROR_KO,
  getLocalTodayIso,
  isFutureCalendarDate,
  isFutureWornDisallowed,
  isValidIsoCalendarDate,
} from '../shared/calendarDateRules.js';
import { mergeGarmentDetails } from '../shared/garmentEditPatch.js';
import { costPerWear } from '../shared/costPerWear.js';
import {
  getStudioSeedImageForGarment,
  resolveManifestSlotAndGlb,
} from '../shared/garmentTaxonomy.js';
import {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  getCurrentDeviceMemberId,
  matchesExpectedDeviceOwner,
  readStoredDeviceOwnerId,
  setCurrentDeviceMemberId,
} from '../services/deviceOwner.ts';
import {
  CLOSET_MIXED_CACHE_PREFIXES,
  extractClosetKeyFromCacheKey,
  findLostClosetKeys,
  isCacheKeyForCloset,
  isMixedOrUnscopedClosetCacheKey,
} from './closetAccessLoss.ts';
import { emitStatusCapsule } from './nativeBridge.ts';
import {
  ECONOMY_STORAGE_KEY,
  readEconomyStorageOwnerId,
} from './stageBackgroundCatalog.ts';
import { tx } from './i18n.ts';

const DB_NAME = 'ainventory_offline_v1';
const DB_VERSION = 1;
const STORE_CACHE = 'kv_cache';
const STORE_QUEUE = 'mutation_queue';
const DEAD_LETTER_KEY = '__dead_letter_mutations__';
const USER_SCOPE_STORAGE_KEY = 'ainventory_offline_user_scope';
const LOST_CLOSETS_STORAGE_PREFIX = 'ainventory_lost_closets_v1_';
const CLOSET_SYNC_MARKER_STORAGE_PREFIX = 'ainventory_closet_sync_v1_';
const CLOSET_GEN_STORAGE_PREFIX = 'ainventory_closet_gen_v1_';
const LOST_CLOSETS_META_KEY_PREFIX = '__lost_closets_meta__:';
const CLOSET_FRESHNESS_META_KEY_PREFIX = '__closet_freshness_meta__:';
const AUTH_TOKEN_STORAGE_KEY = 'ainventory_auth_token';
const MAX_MUTATION_RETRIES = 5;
export const AUTH_CONTEXT_CHANGED_MESSAGE = '계정이 바뀌어 저장을 중단했어요.';
export const SHARED_CLOSET_OFFLINE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;
const GARMENT_SUB_PATH_RE = /^\/garments\/(-?\d+)(?:\/|$)/;
export const SHARED_CLOSET_OFFLINE_EXPIRED_CODE = 'SHARED_CLOSET_OFFLINE_EXPIRED';

export function getSharedClosetOfflineExpiredMessage(lang = readStoredLangForSync()): string {
  return tx(
    lang,
    '공유 옷장은 7일 넘게 연결되지 않으면 오프라인에서 볼 수 없어요. 인터넷에 연결하면 바로 다시 보여요.',
    "Shared closets can't be viewed offline after more than 7 days without connecting. Connect to the internet to see it again right away."
  );
}

export const ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE =
  '연결되면 다시 시도해 주세요. 사진은 아직 저장되지 않았어요.';

export function isOnlineOnlyGarmentPhotoPatch(
  path: string,
  method: string,
  rawBody?: unknown
): boolean {
  if (String(method || 'GET').toUpperCase() !== 'PATCH') return false;
  const pathname = String(path || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  if (!/^\/garments\/-?\d+$/.test(pathname)) return false;
  let bodyObj: Record<string, unknown> | null = null;
  if (typeof rawBody === 'string' && rawBody.trim()) {
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        bodyObj = parsed as Record<string, unknown>;
      }
    } catch {
      return false;
    }
  } else if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    bodyObj = rawBody as Record<string, unknown>;
  }
  if (!bodyObj) return false;
  return ['image_data', 'back_image_data', 'original_front_data'].some(
    (key) => typeof bodyObj?.[key] === 'string' && String(bodyObj[key]).trim().length > 0
  );
}

export interface OfflineAuthContext {
  memberId: string;
  userScope: string;
  authGeneration: number;
  closetCacheGeneration?: number;
  authToken?: string;
  deviceOwnerId?: string;
  getAuthTokenFn?: () => string;
}

export interface SyncStateSnapshot {
  isOnline: boolean;
  queuedCount: number;
  flushed?: number;
  deadLettered?: number;
}

export type SyncStateListener = (state: SyncStateSnapshot) => void;

export interface OfflineSendOptions {
  method?: string;
  body?: string;
  headers?: Record<string, string>;
}

export type OfflineSendFn = (
  path: string,
  options: OfflineSendOptions
) => Promise<Record<string, unknown>>;

export interface FlushQueueOptions {
  isOfflineFn?: () => boolean;
  getAuthTokenFn?: () => string;
  isAuthContextValidFn?: (context: OfflineAuthContext) => boolean;
  isServerOnlyMutationFn?: (path: string, method: string) => boolean;
}

interface CacheRow {
  key: string;
  data: Record<string, unknown>;
  userScope?: string;
  updatedAt: number;
  serverAnsweredAt?: number;
  hideUnknownOwnerRows?: boolean;
}

interface ClosetFreshnessState {
  lastAnsweredAt: Record<string, number>;
  sharedByKey: Record<string, boolean>;
  lastSeenAt?: number;
  lastSharedAt?: number;
}

export type OfflineQueueWriteFailureReason = 'aborted' | 'error' | 'timeout' | 'storage_error';

export class OfflineQueueWriteError extends Error {
  readonly code = 'OFFLINE_QUEUE_WRITE_FAILED';
  readonly reason: OfflineQueueWriteFailureReason;
  readonly mutationId?: string;

  constructor(
    message: string,
    reason: OfflineQueueWriteFailureReason,
    mutationId?: string
  ) {
    super(message);
    this.name = 'OfflineQueueWriteError';
    this.reason = reason;
    this.mutationId = mutationId;
  }
}

export function generateClientMutationId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `mut_${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 12);
  return `mut_${ts}_${rand}`;
}

interface QueuedMutationRecord {
  id?: number;
  mutationId?: string;
  path: string;
  method: string;
  body: Record<string, unknown>;
  tempId?: number;
  retryCount?: number;
  userScope: string;
  memberId?: string;
  createdAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let idbUnavailableForSession = false;
const IDB_OP_TIMEOUT_MS = 1000;
const syncListeners = new Set<SyncStateListener>();
let memoryUserScope = '';
let authGeneration = 0;
const inFlightClosetPurges = new Set<{
  scope: string;
  epoch: number;
  validSet: Set<string>;
  denyClosetKey?: string;
}>();
const purgedClosetKeyGen = new Map<string, number>();
const mixedPurgedGenByScope = new Map<string, number>();
const lastOverviewValidSnapshotByScope = new Map<string, { epoch: number; validSet: Set<string> }>();
interface LostClosetsState {
  keys: Set<string>;
  blockMixedAndUnscoped: boolean;
}
const memoryLostClosetsFallback = new Map<string, LostClosetsState>();
const lostClosetsStorageWriteFailed = new Set<string>();
const memoryClosetGenFallback = new Map<string, number>();
const closetGenStorageWriteFailed = new Set<string>();
const memoryDefaultClosetByBucket = new Map<string, string>();
const memoryClosetFreshnessByBucket = new Map<string, ClosetFreshnessState>();
// Per-member, per-page-life confirmations from a fresh server overview or accepted invite
// when IndexedDB clean-up failed; allows fresh server answers while saved copies stay blocked.
const confirmedClosetsByBucket = new Map<string, Map<string, number>>();
const offlineCacheDisabledBuckets = new Set<string>();
const memoryCacheStore = new Map<string, CacheRow>();
const memoryQueueStore = new Map<number, QueuedMutationRecord>();
let memoryQueueAutoId = 1;

function unrefTimer(timerId: unknown): void {
  if (
    timerId &&
    typeof timerId === 'object' &&
    typeof (timerId as { unref?: unknown }).unref === 'function'
  ) {
    (timerId as { unref: () => void }).unref();
  }
}

function withIdbTimeout<T>(
  runner: (finish: (val: T) => void) => void,
  fallback: T,
  timeoutMs = IDB_OP_TIMEOUT_MS,
  options?: { unref?: boolean }
): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const done = (val: T) => {
      if (settled) return;
      settled = true;
      if (timerId !== null) clearTimeout(timerId);
      resolve(val);
    };
    const timerId =
      timeoutMs > 0
        ? setTimeout(() => {
            done(fallback);
          }, timeoutMs)
        : null;
    if (options?.unref) {
      unrefTimer(timerId);
    }
    try {
      runner(done);
    } catch {
      done(fallback);
    }
  });
}

function readInitialUserScope(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(USER_SCOPE_STORAGE_KEY);
      return String(saved || '').trim() || 'default';
    }
  } catch {
    // ignore storage read error
  }
  return memoryUserScope || 'default';
}

export function getOfflineUserScope(): string {
  return readInitialUserScope();
}

export function getOfflineAuthGeneration(): number {
  return authGeneration;
}

export function bumpOfflineAuthGeneration(): number {
  authGeneration += 1;
  return authGeneration;
}

function readStoredAuthTokenFallback(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || '';
    }
  } catch {
    // ignore storage read error
  }
  return '';
}

function readStoredDeviceOwnerFallback(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      return readStoredDeviceOwnerId(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY));
    }
  } catch {
    // ignore storage read error
  }
  return '';
}

export function captureOfflineAuthContext(
  overrides?: { getAuthTokenFn?: () => string }
): OfflineAuthContext {
  const getAuthTokenFn = overrides?.getAuthTokenFn;
  return {
    memberId: getCurrentDeviceMemberId(),
    userScope: getOfflineUserScope(),
    authGeneration,
    closetCacheGeneration: closetAccessGeneration.get(),
    authToken: getAuthTokenFn ? getAuthTokenFn() : readStoredAuthTokenFallback(),
    deviceOwnerId: readStoredDeviceOwnerFallback(),
    ...(getAuthTokenFn ? { getAuthTokenFn } : {}),
  };
}

function buildLostClosetsMetaKey(bucketKey: string): string {
  return `${LOST_CLOSETS_META_KEY_PREFIX}${encodeURIComponent(bucketKey)}`;
}

function buildClosetFreshnessMetaKey(bucketKey: string): string {
  return `${CLOSET_FRESHNESS_META_KEY_PREFIX}${encodeURIComponent(bucketKey)}`;
}

function isSystemCacheKey(key: string): boolean {
  return (
    key.startsWith('demo:') ||
    key === DEAD_LETTER_KEY ||
    key.startsWith(LOST_CLOSETS_META_KEY_PREFIX) ||
    key.startsWith(CLOSET_FRESHNESS_META_KEY_PREFIX)
  );
}

function validTs(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
}

function parseFreshness(raw: unknown): ClosetFreshnessState {
  const state: ClosetFreshnessState = { lastAnsweredAt: {}, sharedByKey: {} };
  if (!raw || typeof raw !== 'object') return state;
  const parsed = raw as {
    lastAnsweredAt?: unknown;
    sharedByKey?: unknown;
    lastSeenAt?: unknown;
    lastSharedAt?: unknown;
  };
  if (parsed.lastAnsweredAt && typeof parsed.lastAnsweredAt === 'object') {
    for (const [k, v] of Object.entries(parsed.lastAnsweredAt as Record<string, unknown>)) {
      const clean = k.trim();
      const ts = validTs(v);
      if (clean && clean !== 'all' && clean !== 'sample' && ts !== null) {
        state.lastAnsweredAt[clean] = ts;
      }
    }
  }
  if (parsed.sharedByKey && typeof parsed.sharedByKey === 'object') {
    for (const [k, v] of Object.entries(parsed.sharedByKey as Record<string, unknown>)) {
      const clean = k.trim();
      if (clean && clean !== 'all' && clean !== 'sample' && typeof v === 'boolean') {
        state.sharedByKey[clean] = v;
      }
    }
  }
  const seen = validTs(parsed.lastSeenAt);
  if (seen !== null) state.lastSeenAt = seen;
  const lastShared = validTs(parsed.lastSharedAt);
  if (lastShared !== null) state.lastSharedAt = lastShared;
  return state;
}

function cloneFreshness(state?: ClosetFreshnessState | null): ClosetFreshnessState {
  const seen = validTs(state?.lastSeenAt);
  const lastShared = validTs(state?.lastSharedAt);
  return {
    lastAnsweredAt: { ...(state?.lastAnsweredAt ?? {}) },
    sharedByKey: { ...(state?.sharedByKey ?? {}) },
    ...(seen !== null ? { lastSeenAt: seen } : {}),
    ...(lastShared !== null ? { lastSharedAt: lastShared } : {}),
  };
}

function freshnessRow(bucketKey: string, state: ClosetFreshnessState): CacheRow {
  const now = Date.now();
  return {
    key: buildClosetFreshnessMetaKey(bucketKey),
    data: {
      lastAnsweredAt: { ...state.lastAnsweredAt },
      sharedByKey: { ...state.sharedByKey },
      ...(validTs(state.lastSeenAt) !== null ? { lastSeenAt: state.lastSeenAt } : {}),
      ...(validTs(state.lastSharedAt) !== null ? { lastSharedAt: state.lastSharedAt } : {}),
      updatedAt: now,
    },
    userScope: 'system',
    updatedAt: now,
  };
}

function entrySharedFlag(entry: unknown): boolean | null {
  if (!entry || typeof entry !== 'object') return null;
  const c = entry as {
    closetType?: unknown;
    isDefaultPersonal?: unknown;
    memberCount?: unknown;
    members?: unknown;
  };
  if (typeof c.memberCount === 'number' && Number.isFinite(c.memberCount) && c.memberCount > 1) return true;
  if (Array.isArray(c.members)) {
    if (c.members.length > 1 || c.members.some((m) => (m as { isMe?: unknown } | null)?.isMe === false)) {
      return true;
    }
    if (c.members.length === 1 && (c.members[0] as { isMe?: unknown } | null)?.isMe === true) return false;
  }
  if (typeof c.memberCount === 'number' && Number.isFinite(c.memberCount)) return c.memberCount > 1;
  if (c.closetType === 'shared') return true;
  if (c.closetType === 'personal' || c.isDefaultPersonal === true) return false;
  return null;
}

function overviewSharedFlag(
  overview: Record<string, unknown> | null | undefined,
  closetKey: string
): boolean | null {
  if (!overview || typeof overview !== 'object') return null;
  if (Array.isArray(overview.realClosets)) {
    const match = overview.realClosets.find(
      (entry) => String((entry as { closetKey?: unknown } | null)?.closetKey || '').trim() === closetKey
    );
    if (match) return entrySharedFlag(match);
  }
  const wish = overview.wishlistCloset as { closetKey?: unknown; isPrivate?: unknown } | undefined;
  if (wish && String(wish.closetKey || '').trim() === closetKey && wish.isPrivate === true) return false;
  return null;
}

function hasSharedNow(
  freshness: ClosetFreshnessState,
  overview: Record<string, unknown> | null | undefined
): boolean {
  if (overview && Array.isArray(overview.realClosets) && overview.realClosets.length > 0) {
    if (overview.realClosets.some((entry) => entrySharedFlag(entry) === true)) return true;
  }
  return Object.values(freshness.sharedByKey).some(Boolean);
}

function hasSharedNowOrRecent(
  freshness: ClosetFreshnessState,
  overview: Record<string, unknown> | null | undefined,
  now: number
): boolean {
  if (hasSharedNow(freshness, overview)) return true;
  const lastShared = validTs(freshness.lastSharedAt);
  if (lastShared === null) return false;
  return now < lastShared || now - lastShared <= SHARED_CLOSET_OFFLINE_MAX_AGE_MS;
}

function hasEverHadShared(
  freshness: ClosetFreshnessState,
  overview: Record<string, unknown> | null | undefined
): boolean {
  if (hasSharedNow(freshness, overview) || validTs(freshness.lastSharedAt) !== null) return true;
  if (overview && Array.isArray(overview.realClosets) && overview.realClosets.length > 0) {
    return !overview.realClosets.every((entry) => entrySharedFlag(entry) === false);
  }
  const flags = Object.values(freshness.sharedByKey);
  return !(flags.length > 0 && flags.every((flag) => flag === false));
}

function isClosetShared(
  closetKey: string,
  bucketKey: string,
  freshness: ClosetFreshnessState,
  overview?: Record<string, unknown> | null
): boolean {
  if (!closetKey || closetKey === 'sample' || closetKey === 'all') return false;
  if (Object.hasOwn(freshness.sharedByKey, closetKey)) return freshness.sharedByKey[closetKey];
  const fromOverview = overviewSharedFlag(overview, closetKey);
  return fromOverview !== null ? fromOverview : !isOwnDefaultClosetKey(closetKey, bucketKey);
}

function rowClosetKey(item: unknown): string {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return '';
  const rec = item as Record<string, unknown>;
  for (const field of ['closet_owner', 'closetOwner', 'closetKey', 'closet_key']) {
    const val = rec[field];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function hasKeylessRowInMixedPayload(value: Record<string, unknown>, depth = 0): boolean {
  for (const entry of Object.values(value)) {
    if (Array.isArray(entry)) {
      if (
        entry.some((el) => Boolean(rowClosetKey(el))) &&
        entry.some((el) => !rowClosetKey(el) && el && typeof el === 'object' && !Array.isArray(el))
      ) {
        return true;
      }
      if (
        depth < 2 &&
        entry.some(
          (el) =>
            el &&
            typeof el === 'object' &&
            !Array.isArray(el) &&
            hasKeylessRowInMixedPayload(el as Record<string, unknown>, depth + 1)
        )
      ) {
        return true;
      }
    } else if (depth < 2 && entry && typeof entry === 'object') {
      if (hasKeylessRowInMixedPayload(entry as Record<string, unknown>, depth + 1)) return true;
    }
  }
  return false;
}

type RowAccess = 'keep' | 'stamp' | 'expired' | 'clock_back';

function decideRowAccess(
  closetKey: string,
  row: CacheRow | undefined,
  bucketKey: string,
  freshness: ClosetFreshnessState,
  overview: Record<string, unknown> | null,
  now: number,
  unknownIsShared = false
): { access: RowAccess; effectiveTs: number; expiresAt: number | null } {
  const isShared = closetKey
    ? isClosetShared(closetKey, bucketKey, freshness, overview)
    : unknownIsShared;
  if (!isShared) return { access: 'keep', effectiveTs: now, expiresAt: null };
  const metaTs = closetKey ? validTs(freshness.lastAnsweredAt[closetKey]) : null;
  const rowServerTs = row ? validTs(row.serverAnsweredAt) : null;
  const rowUpdatedTs = row ? validTs(row.updatedAt) : null;
  const rawTs =
    metaTs !== null || rowServerTs !== null ? Math.max(metaTs ?? 0, rowServerTs ?? 0) : rowUpdatedTs;
  const lastSeen = validTs(freshness.lastSeenAt);
  if (
    (lastSeen !== null && now < lastSeen - CLOCK_ROLLBACK_TOLERANCE_MS) ||
    (rawTs !== null && now < rawTs - CLOCK_ROLLBACK_TOLERANCE_MS)
  ) {
    return { access: 'clock_back', effectiveTs: rawTs ?? now, expiresAt: now };
  }
  if (rawTs === null) return { access: 'stamp', effectiveTs: now, expiresAt: null };
  const expiresAt = rawTs + SHARED_CLOSET_OFFLINE_MAX_AGE_MS;
  return now > expiresAt
    ? { access: 'expired', effectiveTs: rawTs, expiresAt }
    : { access: 'keep', effectiveTs: rawTs, expiresAt };
}

function stampMissingRowTime(row: CacheRow, now: number): CacheRow | null {
  return validTs(row.updatedAt) === null && validTs(row.serverAnsweredAt) === null
    ? { ...row, updatedAt: now }
    : null;
}

const SINGLE_COPY_CONTAINERS = ['garment', 'outfit', 'log', 'list'] as const;

type ExpiryDecision =
  | { action: 'hit'; data?: Record<string, unknown>; bumpSeenAt: number | null; markHideUnknown?: boolean }
  | { action: 'miss'; bumpSeenAt: number | null }
  | { action: 'stamp'; now: number; data?: Record<string, unknown>; bumpSeenAt: number | null; markHideUnknown?: boolean }
  | {
      action: 'expired_shared';
      purgeClosetKey: string;
      deleteSelfKey: boolean;
      expiredAt: number;
      now: number;
    };

function filterMixedObject(
  value: Record<string, unknown>,
  row: CacheRow,
  bucketKey: string,
  freshness: ClosetFreshnessState,
  overview: Record<string, unknown> | null,
  now: number,
  dropKeyless: boolean,
  state: { sawClosetKey: boolean; hidUnknownOwner: boolean },
  depth: number
): { value: Record<string, unknown>; changed: boolean } {
  let next: Record<string, unknown> | null = null;
  for (const [field, entry] of Object.entries(value)) {
    if (Array.isArray(entry)) {
      const hasKeyedRow = entry.some((el) => Boolean(rowClosetKey(el)));
      if (hasKeyedRow) state.sawClosetKey = true;
      let arrChanged = false;
      const kept: unknown[] = [];
      for (const el of entry) {
        const ck = rowClosetKey(el);
        if (ck) {
          const d = decideRowAccess(ck, row, bucketKey, freshness, overview, now);
          if (d.access === 'expired' || d.access === 'clock_back') {
            arrChanged = true;
            continue;
          }
        } else if (hasKeyedRow && dropKeyless && el && typeof el === 'object' && !Array.isArray(el)) {
          state.hidUnknownOwner = true;
          arrChanged = true;
          continue;
        }
        if (depth < 2 && el && typeof el === 'object' && !Array.isArray(el)) {
          const nested = filterMixedObject(
            el as Record<string, unknown>,
            row,
            bucketKey,
            freshness,
            overview,
            now,
            dropKeyless,
            state,
            depth + 1
          );
          if (nested.changed) arrChanged = true;
          kept.push(nested.value);
        } else {
          kept.push(el);
        }
      }
      if (arrChanged) {
        if (!next) next = { ...value };
        next[field] = kept;
      }
    } else if (depth < 2 && entry && typeof entry === 'object') {
      const nested = filterMixedObject(
        entry as Record<string, unknown>,
        row,
        bucketKey,
        freshness,
        overview,
        now,
        dropKeyless,
        state,
        depth + 1
      );
      if (nested.changed) {
        if (!next) next = { ...value };
        next[field] = nested.value;
      }
    }
  }
  return next ? { value: next, changed: true } : { value, changed: false };
}

function isAllClosetsCacheKey(cacheKey: string): boolean {
  if (isSystemCacheKey(cacheKey)) return false;
  const qIdx = cacheKey.indexOf('?');
  if (qIdx < 0) return false;
  const query = cacheKey.slice(qIdx + 1).split('#')[0];
  return new URLSearchParams(query).getAll('closet').some((v) => v.trim() === 'all');
}

function hasNonOwnClosetKey(
  value: Record<string, unknown>,
  bucketKey: string,
  freshness: ClosetFreshnessState,
  overview: Record<string, unknown> | null,
  depth = 0
): boolean {
  for (const entry of Object.values(value)) {
    if (Array.isArray(entry)) {
      for (const el of entry) {
        const ck = rowClosetKey(el);
        if (ck && isClosetShared(ck, bucketKey, freshness, overview)) return true;
        if (
          depth < 2 &&
          el &&
          typeof el === 'object' &&
          !Array.isArray(el) &&
          hasNonOwnClosetKey(el as Record<string, unknown>, bucketKey, freshness, overview, depth + 1)
        ) {
          return true;
        }
      }
    } else if (depth < 2 && entry && typeof entry === 'object') {
      if (hasNonOwnClosetKey(entry as Record<string, unknown>, bucketKey, freshness, overview, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

function isGarmentsListCacheKeyForCloset(cacheKey: string, closetKey: string): boolean {
  if (!cacheKey || !closetKey || isSystemCacheKey(cacheKey)) return false;
  const qIdx = cacheKey.indexOf('?');
  if (qIdx < 0) return false;
  const pathname = cacheKey.slice(0, qIdx).split('#')[0].replace(/\/+$/, '');
  if (pathname !== '/garments') return false;
  return extractClosetKeyFromCacheKey(cacheKey) === closetKey;
}

function evaluateCacheRead(
  row: CacheRow | undefined,
  singleKey: string,
  garmentId: number | null,
  bucketKey: string,
  freshness: ClosetFreshnessState,
  overview: Record<string, unknown> | null,
  now: number,
  isAllClosets = false
): ExpiryDecision {
  const lastSeen = validTs(freshness.lastSeenAt);
  const clockRolledBack = lastSeen !== null && now < lastSeen - CLOCK_ROLLBACK_TOLERANCE_MS;
  const bumpSeenAt = !clockRolledBack && (lastSeen === null || now > lastSeen) ? now : null;
  const settleSingle = (owner: string, deleteSelfKey: boolean, unknownIsShared = false): ExpiryDecision => {
    const d = decideRowAccess(owner, row, bucketKey, freshness, overview, now, unknownIsShared);
    if (d.access === 'clock_back') {
      return { action: 'expired_shared', purgeClosetKey: '', deleteSelfKey: false, expiredAt: d.effectiveTs, now };
    }
    if (d.access === 'expired') {
      return {
        action: 'expired_shared',
        purgeClosetKey: row ? owner : '',
        deleteSelfKey: Boolean(row && deleteSelfKey),
        expiredAt: d.effectiveTs,
        now,
      };
    }
    if (!row) return { action: 'miss', bumpSeenAt };
    return d.access === 'stamp'
      ? { action: 'stamp', now, bumpSeenAt }
      : { action: 'hit', bumpSeenAt };
  };

  if (singleKey) return settleSingle(singleKey, false);
  if (!row) return { action: 'miss', bumpSeenAt };

  const singleObj =
    SINGLE_COPY_CONTAINERS.map((k) => row.data[k]).find((v) => rowClosetKey(v)) ??
    (rowClosetKey(row.data) ? row.data : null);
  if (garmentId !== null) {
    const owner = singleObj ? rowClosetKey(singleObj) : '';
    return settleSingle(owner, true, true);
  }
  if (singleObj) return settleSingle(rowClosetKey(singleObj), true);

  // Pre-branch mixed copies lack serverAnsweredAt and hideUnknownOwnerRows, so never expose unknown owners
  // when the copy holds a non-own closet key or was requested for all closets.
  const lacksNewMeta = validTs(row.serverAnsweredAt) === null && !row.hideUnknownOwnerRows;
  const forceHideUnknown =
    lacksNewMeta &&
    (isAllClosets || hasNonOwnClosetKey(row.data, bucketKey, freshness, overview));
  const dropKeyless =
    Boolean(row.hideUnknownOwnerRows) ||
    forceHideUnknown ||
    hasSharedNowOrRecent(freshness, overview, now);
  const state = { sawClosetKey: false, hidUnknownOwner: false };
  const filtered = filterMixedObject(row.data, row, bucketKey, freshness, overview, now, dropKeyless, state, 0);
  if (state.sawClosetKey) {
    const markHideUnknown =
      !clockRolledBack && !row.hideUnknownOwnerRows && (state.hidUnknownOwner || forceHideUnknown);
    return {
      action: 'hit',
      data: filtered.changed ? filtered.value : row.data,
      bumpSeenAt,
      ...(markHideUnknown ? { markHideUnknown: true } : {}),
    };
  }
  if (row.hideUnknownOwnerRows || forceHideUnknown || hasEverHadShared(freshness, overview)) {
    const markHideUnknown = !clockRolledBack && !row.hideUnknownOwnerRows && forceHideUnknown;
    const settled = settleSingle('', true, true);
    if (markHideUnknown && (settled.action === 'hit' || settled.action === 'stamp')) {
      return { ...settled, markHideUnknown: true };
    }
    return settled;
  }
  return { action: 'hit', data: row.data, bumpSeenAt };
}

function readClosetGenFromStorage(bucketKey: string): number | null {
  if (typeof localStorage === 'undefined' || closetGenStorageWriteFailed.has(bucketKey)) {
    return null;
  }
  try {
    const raw = localStorage.getItem(
      `${CLOSET_GEN_STORAGE_PREFIX}${encodeURIComponent(bucketKey)}`
    );
    if (raw === null || raw === '') return 0;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

function readQuickGen(bucketKey: string): number {
  const stored = readClosetGenFromStorage(bucketKey);
  const mem = memoryClosetGenFallback.get(bucketKey) ?? 0;
  return stored !== null ? Math.max(stored, mem) : mem;
}

export const closetAccessGeneration = {
  get(bucketKey = resolveLostClosetBucketKey()): number {
    return readQuickGen(bucketKey);
  },
  bump(bucketKey = resolveLostClosetBucketKey()): number {
    const next = this.get(bucketKey) + 1;
    memoryClosetGenFallback.set(bucketKey, next);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          `${CLOSET_GEN_STORAGE_PREFIX}${encodeURIComponent(bucketKey)}`,
          String(next)
        );
        closetGenStorageWriteFailed.delete(bucketKey);
      } catch {
        closetGenStorageWriteFailed.add(bucketKey);
      }
    }
    return next;
  },
  isSame(expected: number, bucketKey = resolveLostClosetBucketKey()): boolean {
    return this.get(bucketKey) === expected;
  },
};

export function resolveLostClosetBucketKey(scope = getOfflineUserScope()): string {
  const memberId = readStoredDeviceOwnerId(getCurrentDeviceMemberId());
  if (isRealDeviceMemberId(memberId)) {
    return `m:${memberId}`;
  }
  return `s:${scope || 'default'}`;
}

function parseLostClosetsState(raw: unknown): LostClosetsState {
  const loaded: LostClosetsState = { keys: new Set<string>(), blockMixedAndUnscoped: false };
  if (!raw || typeof raw !== 'object') return loaded;
  const parsed = raw as { keys?: unknown; blockMixedAndUnscoped?: unknown };
  if (Array.isArray(parsed.keys)) {
    for (const item of parsed.keys) {
      const clean = String(item || '').trim();
      if (clean && clean !== 'all' && clean !== 'sample') {
        loaded.keys.add(clean);
      }
    }
  }
  loaded.blockMixedAndUnscoped = Boolean(parsed.blockMixedAndUnscoped);
  return loaded;
}

function readLostClosetsState(bucketKey = resolveLostClosetBucketKey()): LostClosetsState {
  // Read localStorage on every check so other tabs see denials and recoveries right away.
  if (typeof localStorage !== 'undefined' && !lostClosetsStorageWriteFailed.has(bucketKey)) {
    try {
      const raw = localStorage.getItem(
        `${LOST_CLOSETS_STORAGE_PREFIX}${encodeURIComponent(bucketKey)}`
      );
      if (!raw) return { keys: new Set<string>(), blockMixedAndUnscoped: false };
      return parseLostClosetsState(JSON.parse(raw));
    } catch {
      // Fall through to in-memory fallback when storage read fails.
    }
  }
  return (
    memoryLostClosetsFallback.get(bucketKey) ?? {
      keys: new Set<string>(),
      blockMixedAndUnscoped: false,
    }
  );
}

function persistLostClosetsState(bucketKey: string, state: LostClosetsState): boolean {
  const storageKey = `${LOST_CLOSETS_STORAGE_PREFIX}${encodeURIComponent(bucketKey)}`;
  const isEmpty = state.keys.size === 0 && !state.blockMixedAndUnscoped;
  if (typeof localStorage !== 'undefined') {
    try {
      if (isEmpty) {
        localStorage.removeItem(storageKey);
      } else {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            keys: Array.from(state.keys),
            blockMixedAndUnscoped: state.blockMixedAndUnscoped,
            updatedAt: Date.now(),
          })
        );
      }
      lostClosetsStorageWriteFailed.delete(bucketKey);
      memoryLostClosetsFallback.delete(bucketKey);
      return true;
    } catch {
      lostClosetsStorageWriteFailed.add(bucketKey);
    }
  }
  if (isEmpty) {
    memoryLostClosetsFallback.delete(bucketKey);
  } else {
    memoryLostClosetsFallback.set(bucketKey, state);
  }
  return false;
}

function unionLostClosetsStates(a: LostClosetsState, b: LostClosetsState): LostClosetsState {
  return {
    keys: new Set<string>([...a.keys, ...b.keys]),
    blockMixedAndUnscoped: a.blockMixedAndUnscoped || b.blockMixedAndUnscoped,
  };
}

function areSetsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function parseClosetMetaRow(metaRow: CacheRow | undefined): {
  hasRow: boolean;
  state: LostClosetsState;
  generation: number;
} {
  if (!metaRow || typeof metaRow !== 'object' || !metaRow.data || typeof metaRow.data !== 'object') {
    return {
      hasRow: false,
      state: { keys: new Set<string>(), blockMixedAndUnscoped: false },
      generation: 0,
    };
  }
  const rawGen = Number(metaRow.data.generation);
  return {
    hasRow: true,
    state: parseLostClosetsState(metaRow.data),
    generation: Number.isSafeInteger(rawGen) && rawGen >= 0 ? rawGen : 0,
  };
}

function isValidClosetGeneration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function writeClosetSyncMarker(bucketKey: string, cleanSynced: boolean): boolean {
  if (typeof localStorage === 'undefined') return false;
  const markerKey = `${CLOSET_SYNC_MARKER_STORAGE_PREFIX}${encodeURIComponent(bucketKey)}`;
  try {
    if (cleanSynced) {
      localStorage.setItem(markerKey, '1');
    } else {
      localStorage.removeItem(markerKey);
    }
    return true;
  } catch {
    return false;
  }
}

function readLocalClosetSyncState(bucketKey: string): {
  readable: boolean;
  syncedClean: boolean;
  state: LostClosetsState;
} {
  if (typeof localStorage === 'undefined' || lostClosetsStorageWriteFailed.has(bucketKey)) {
    return {
      readable: false,
      syncedClean: false,
      state: memoryLostClosetsFallback.get(bucketKey) ?? {
        keys: new Set<string>(),
        blockMixedAndUnscoped: false,
      },
    };
  }
  try {
    const raw = localStorage.getItem(
      `${LOST_CLOSETS_STORAGE_PREFIX}${encodeURIComponent(bucketKey)}`
    );
    const markerRaw = localStorage.getItem(
      `${CLOSET_SYNC_MARKER_STORAGE_PREFIX}${encodeURIComponent(bucketKey)}`
    );
    const state = raw
      ? parseLostClosetsState(JSON.parse(raw))
      : { keys: new Set<string>(), blockMixedAndUnscoped: false };
    const hasDenial = state.keys.size > 0 || state.blockMixedAndUnscoped;
    return {
      readable: true,
      syncedClean: !hasDenial && markerRaw === '1',
      state,
    };
  } catch {
    return {
      readable: false,
      syncedClean: false,
      state: memoryLostClosetsFallback.get(bucketKey) ?? {
        keys: new Set<string>(),
        blockMixedAndUnscoped: false,
      },
    };
  }
}

function noteSuccessfulMetaRead(bucketKey: string, loaded: CacheRow | undefined): void {
  if (!loaded) {
    const local = readLocalClosetSyncState(bucketKey);
    if (
      local.readable &&
      local.state.keys.size === 0 &&
      !local.state.blockMixedAndUnscoped &&
      !local.syncedClean
    ) {
      writeClosetSyncMarker(bucketKey, true);
    }
    return;
  }
  const parsed = parseClosetMetaRow(loaded);
  const isEmpty = parsed.state.keys.size === 0 && !parsed.state.blockMixedAndUnscoped;
  if (!isEmpty) {
    // A denial exists in IndexedDB: drop any stale clean marker and refresh localStorage on every good read.
    writeClosetSyncMarker(bucketKey, false);
    syncLostClosetsQuickCopy(bucketKey, parsed.state, parsed.generation);
    return;
  }
  const quickGen = readQuickGen(bucketKey);
  if (parsed.generation < quickGen) {
    return;
  }
  const local = readLocalClosetSyncState(bucketKey);
  if (local.readable && (local.state.keys.size > 0 || local.state.blockMixedAndUnscoped)) {
    writeClosetSyncMarker(bucketKey, false);
    return;
  }
  if (!local.syncedClean || parsed.generation > quickGen) {
    syncLostClosetsQuickCopy(bucketKey, parsed.state, parsed.generation);
  }
}

function recordLocalDenialHint(
  bucketKey: string,
  addKeys: Iterable<string>,
  blockMixed: boolean
): boolean {
  const current = readLostClosetsState(bucketKey);
  const nextKeys = new Set<string>(current.keys);
  for (const k of addKeys) {
    if (k && k !== 'all' && k !== 'sample') {
      nextKeys.add(k);
    }
  }
  const nextBlockMixed = current.blockMixedAndUnscoped || blockMixed;
  if (nextKeys.size > 0 || nextBlockMixed) {
    writeClosetSyncMarker(bucketKey, false);
  }
  return persistLostClosetsState(bucketKey, {
    keys: nextKeys,
    blockMixedAndUnscoped: nextBlockMixed,
  });
}

function recordLocalDenialFallback(
  bucketKey: string,
  addKeys: Iterable<string>,
  blockMixed: boolean
): { nextGen: number; savedLocal: boolean } {
  const nextGen = closetAccessGeneration.bump(bucketKey);
  const savedState = recordLocalDenialHint(bucketKey, addKeys, blockMixed);
  const savedLocal =
    savedState &&
    !lostClosetsStorageWriteFailed.has(bucketKey) &&
    !closetGenStorageWriteFailed.has(bucketKey);
  return { nextGen, savedLocal };
}

function syncLostClosetsQuickCopy(
  bucketKey: string,
  state: LostClosetsState,
  generation: number,
  options?: { preserveLocalDenials?: boolean }
): boolean {
  const currentQuickGen = readQuickGen(bucketKey);
  if (generation < currentQuickGen) {
    return (
      !lostClosetsStorageWriteFailed.has(bucketKey) &&
      !closetGenStorageWriteFailed.has(bucketKey)
    );
  }
  memoryClosetGenFallback.set(bucketKey, generation);
  let nextState: LostClosetsState = {
    keys: new Set<string>(state.keys),
    blockMixedAndUnscoped: state.blockMixedAndUnscoped,
  };
  if (generation === currentQuickGen) {
    nextState = unionLostClosetsStates(readLostClosetsState(bucketKey), nextState);
  } else if (options?.preserveLocalDenials) {
    nextState = {
      keys: new Set<string>([...readLostClosetsState(bucketKey).keys, ...nextState.keys]),
      blockMixedAndUnscoped: nextState.blockMixedAndUnscoped,
    };
  }
  const savedState = persistLostClosetsState(bucketKey, nextState);
  let savedGen = false;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(
        `${CLOSET_GEN_STORAGE_PREFIX}${encodeURIComponent(bucketKey)}`,
        String(generation)
      );
      closetGenStorageWriteFailed.delete(bucketKey);
      savedGen = true;
    } catch {
      closetGenStorageWriteFailed.add(bucketKey);
    }
  }
  const isCleanEmpty = nextState.keys.size === 0 && !nextState.blockMixedAndUnscoped;
  writeClosetSyncMarker(bucketKey, savedState && savedGen && isCleanEmpty);
  return savedState && savedGen;
}

function recordPurgeEpochs(
  activeScope: string,
  lostKeys: Iterable<string>,
  epoch: number,
  validSet: Set<string> | null,
  markMixed: boolean
): void {
  if (validSet) {
    lastOverviewValidSnapshotByScope.set(activeScope, { epoch, validSet });
  }
  for (const lostKey of lostKeys) {
    if (!lostKey || lostKey === 'all' || lostKey === 'sample') continue;
    const mapKey = `${activeScope}\0${lostKey}`;
    purgedClosetKeyGen.set(mapKey, Math.max(purgedClosetKeyGen.get(mapKey) ?? 0, epoch));
  }
  if (markMixed) {
    mixedPurgedGenByScope.set(
      activeScope,
      Math.max(mixedPurgedGenByScope.get(activeScope) ?? 0, epoch)
    );
  }
}

function buildLostClosetsMetaRow(
  bucketKey: string,
  state: LostClosetsState,
  generation: number
): CacheRow {
  return {
    key: buildLostClosetsMetaKey(bucketKey),
    data: {
      keys: Array.from(state.keys),
      blockMixedAndUnscoped: state.blockMixedAndUnscoped,
      generation,
      updatedAt: Date.now(),
    },
    userScope: 'system',
    updatedAt: Date.now(),
  };
}

function disableOfflineCacheAndWipeMember(
  bucketKey: string,
  activeScope: string,
  idb: IDBDatabase | null
): void {
  const firstTime = !offlineCacheDisabledBuckets.has(bucketKey);
  offlineCacheDisabledBuckets.add(bucketKey);
  for (const [k, row] of memoryCacheStore.entries()) {
    if (isSystemCacheKey(k)) continue;
    if ((row.userScope || 'default') === activeScope) {
      memoryCacheStore.delete(k);
    }
  }
  if (idb && hasObjectStore(idb, STORE_CACHE)) {
    void withIdbTimeout<void>((finish) => {
      const tx = idb.transaction(STORE_CACHE, 'readwrite');
      const store = tx.objectStore(STORE_CACHE);
      const req = store.getAll();
      req.onsuccess = () => {
        try {
          const rows = (Array.isArray(req.result) ? req.result : []) as CacheRow[];
          for (const row of rows) {
            const k = String(row.key || '');
            if (isSystemCacheKey(k)) continue;
            if ((row.userScope || 'default') === activeScope) {
              store.delete(k);
            }
          }
        } catch {
          finish();
        }
      };
      req.onerror = () => finish();
      tx.oncomplete = () => finish();
      tx.onerror = () => finish();
      tx.onabort = () => finish();
    }, undefined, IDB_OP_TIMEOUT_MS, { unref: true });
  }
  if (firstTime) {
    console.warn(
      '[offlineSync] Could not save closet access state; cleared member offline cache and paused cache writes for this page.'
    );
  }
}

export function setOfflineDefaultClosetKey(
  closetKey: string | null | undefined,
  bucketKey = resolveLostClosetBucketKey()
): void {
  const clean = String(closetKey || '').trim();
  if (!clean || clean === 'all' || clean === 'sample') {
    memoryDefaultClosetByBucket.delete(bucketKey);
    return;
  }
  memoryDefaultClosetByBucket.set(bucketKey, clean);
}

function isOwnDefaultClosetKey(singleKey: string, bucketKey: string): boolean {
  if (!singleKey || singleKey === 'all' || singleKey === 'sample') return false;
  const registered = memoryDefaultClosetByBucket.get(bucketKey);
  if (registered) {
    return singleKey === registered;
  }
  const memberId = readStoredDeviceOwnerId(getCurrentDeviceMemberId());
  return isRealDeviceMemberId(memberId) && singleKey === `personal_${memberId}`;
}

function isValidClosetMetaRow(metaRow: CacheRow | undefined): boolean {
  if (metaRow === undefined) return true;
  if (!metaRow || typeof metaRow !== 'object') return false;
  if (!metaRow.data || typeof metaRow.data !== 'object') return false;
  const data = metaRow.data as { keys?: unknown };
  if (data.keys !== undefined && !Array.isArray(data.keys)) return false;
  return true;
}

export function confirmClosetMembershipFromServer(
  closetKeys: Iterable<string>,
  confirmedGeneration: number,
  bucketKey: string
): void {
  if (!bucketKey || !isValidClosetGeneration(confirmedGeneration)) return;
  const denied = readLostClosetsState(bucketKey).keys;
  if (denied.size === 0) return;
  let map = confirmedClosetsByBucket.get(bucketKey);
  for (const raw of closetKeys) {
    const clean = String(raw || '').trim();
    if (!clean || clean === 'all' || clean === 'sample' || !denied.has(clean)) continue;
    if (!map) {
      map = new Map<string, number>();
      confirmedClosetsByBucket.set(bucketKey, map);
    }
    const prev = map.get(clean);
    if (prev === undefined || confirmedGeneration > prev) {
      map.set(clean, confirmedGeneration);
    }
  }
}

function clearConfirmedClosetMembership(
  closetKey: string,
  bucketKey = resolveLostClosetBucketKey()
): void {
  const map = confirmedClosetsByBucket.get(bucketKey);
  if (!map) return;
  map.delete(closetKey);
  if (map.size === 0) {
    confirmedClosetsByBucket.delete(bucketKey);
  }
}

function clearConfirmedClosetsAfterCleanUp(
  bucketKey: string,
  lostKeys: Iterable<string>,
  validKeys: Iterable<string>,
  canLift: boolean,
  committedGen?: number
): void {
  const map = confirmedClosetsByBucket.get(bucketKey);
  if (!map) return;
  for (const lostKey of lostKeys) {
    map.delete(lostKey);
  }
  if (canLift) {
    for (const validKey of validKeys) {
      const cGen = map.get(validKey);
      if (cGen !== undefined && (committedGen === undefined || cGen <= committedGen)) {
        map.delete(validKey);
      }
    }
  }
  if (map.size === 0) {
    confirmedClosetsByBucket.delete(bucketKey);
  }
}

export function filterDeniedClosets<
  T extends { closetKey?: unknown; isDefaultPersonal?: unknown }
>(realClosets: readonly T[], bucketKey = resolveLostClosetBucketKey()): T[] {
  if (!Array.isArray(realClosets) || realClosets.length === 0) return [];
  const denied = readLostClosetsState(bucketKey).keys;
  if (denied.size === 0) return [...realClosets];
  const currentGen = readQuickGen(bucketKey);
  const confirmed = confirmedClosetsByBucket.get(bucketKey);
  return realClosets.filter((closet) => {
    const key = String(closet?.closetKey || '').trim();
    if (!key || key === 'sample' || closet?.isDefaultPersonal) return true;
    if (!denied.has(key)) return true;
    const confirmedGen = confirmed?.get(key);
    return confirmedGen !== undefined && currentGen <= confirmedGen;
  });
}

function isCacheKeyBlockedByLostClosets(
  key: string,
  scope = getOfflineUserScope(),
  idbMeta?: Record<string, unknown> | null,
  metaReadFailed = false
): boolean {
  const singleKey = extractClosetKeyFromCacheKey(key);
  const isMixedOrUnscoped = isMixedOrUnscopedClosetCacheKey(key);
  if (!singleKey && !isMixedOrUnscoped) return false;
  const bucketKey = resolveLostClosetBucketKey(scope);
  if (metaReadFailed) {
    // When the authoritative denied list cannot be read, fail closed except for the member's own default closet.
    return !isOwnDefaultClosetKey(singleKey, bucketKey);
  }
  const localState = readLostClosetsState(bucketKey);
  // localStorage is only a quick copy; union with IDB so denials from either source are never dropped.
  const effectiveState =
    idbMeta && typeof idbMeta === 'object'
      ? unionLostClosetsStates(localState, parseLostClosetsState(idbMeta))
      : localState;
  if (effectiveState.keys.size === 0 && !effectiveState.blockMixedAndUnscoped) return false;
  if (singleKey) {
    return singleKey !== 'sample' && effectiveState.keys.has(singleKey);
  }
  return effectiveState.blockMixedAndUnscoped;
}

// When IndexedDB exists but cannot be opened, another tab may have written a denial only there.
function isIdbOpenFailedForMember(scope: string): boolean {
  if (typeof indexedDB === 'undefined') return false;
  if (isRealDeviceMemberId(readStoredDeviceOwnerId(getCurrentDeviceMemberId()))) return true;
  if (scope !== 'default' || getOfflineUserScope() !== 'default') return true;
  if (isRealDeviceMemberId(readStoredDeviceOwnerFallback())) return true;
  return Boolean(readStoredAuthTokenFallback());
}

function isClosetCacheWriteStale(key: string, writeGen: number, writeScope: string): boolean {
  const singleKey = extractClosetKeyFromCacheKey(key);
  const isMixedOrUnscoped = isMixedOrUnscopedClosetCacheKey(key);
  if (!singleKey && !isMixedOrUnscoped) return false;

  const liveScope = getOfflineUserScope();
  const scopes = writeScope === liveScope ? [writeScope] : [writeScope, liveScope];
  for (const entry of inFlightClosetPurges) {
    if (!scopes.includes(entry.scope) || writeGen >= entry.epoch) continue;
    if (isMixedOrUnscoped) return true;
    if (entry.denyClosetKey) {
      if (singleKey === entry.denyClosetKey) return true;
      continue;
    }
    if (singleKey && singleKey !== 'sample' && !entry.validSet.has(singleKey)) {
      return true;
    }
  }
  for (const scope of scopes) {
    if (singleKey) {
      const purgedGen = purgedClosetKeyGen.get(`${scope}\0${singleKey}`);
      if (purgedGen !== undefined && writeGen < purgedGen) return true;
      const snap = lastOverviewValidSnapshotByScope.get(scope);
      if (snap && writeGen < snap.epoch && singleKey !== 'sample' && !snap.validSet.has(singleKey)) {
        return true;
      }
    }
    if (isMixedOrUnscoped) {
      const mixedGen = mixedPurgedGenByScope.get(scope);
      if (mixedGen !== undefined && writeGen < mixedGen) return true;
    }
  }
  return false;
}

export function isOfflineAuthContextCurrent(expected: OfflineAuthContext): boolean {
  if (expected.authGeneration !== authGeneration) return false;
  const expectedMemberId = readStoredDeviceOwnerId(expected.memberId);
  const currentMemberId = readStoredDeviceOwnerId(getCurrentDeviceMemberId());
  if (!expectedMemberId || currentMemberId !== expectedMemberId) return false;
  if (!matchesExpectedDeviceOwner(expectedMemberId)) return false;
  if (getOfflineUserScope() !== expected.userScope) return false;
  if (expected.authToken !== undefined) {
    const currentToken = expected.getAuthTokenFn
      ? expected.getAuthTokenFn()
      : readStoredAuthTokenFallback();
    if (currentToken !== expected.authToken) return false;
  }
  if (expected.deviceOwnerId !== undefined) {
    if (readStoredDeviceOwnerFallback() !== expected.deviceOwnerId) return false;
  }
  return true;
}

export function isOfflineAuthContextSameMember(expected: OfflineAuthContext): boolean {
  const expectedMemberId = readStoredDeviceOwnerId(expected.memberId);
  const currentMemberId = readStoredDeviceOwnerId(getCurrentDeviceMemberId());
  if (!expectedMemberId || currentMemberId !== expectedMemberId) return false;
  if (!matchesExpectedDeviceOwner(expectedMemberId)) return false;
  if (expected.deviceOwnerId !== undefined) {
    if (readStoredDeviceOwnerFallback() !== expected.deviceOwnerId) return false;
  }
  if (isRealDeviceMemberId(expectedMemberId)) {
    const currentScope = getOfflineUserScope();
    const currentToken = expected.getAuthTokenFn
      ? expected.getAuthTokenFn()
      : readStoredAuthTokenFallback();
    // Sign-out clears the token or resets a cookie scope to default; a same-member refresh keeps a live session.
    if (expected.authToken && !currentToken) return false;
    if (
      expected.userScope.startsWith('cookie_') &&
      currentScope !== expected.userScope &&
      !currentToken
    ) {
      return false;
    }
    return true;
  }
  return isOfflineAuthContextCurrent(expected);
}

function assertOfflineAuthContextCurrent(expected: OfflineAuthContext): void {
  if (!isOfflineAuthContextCurrent(expected)) {
    throw new Error(AUTH_CONTEXT_CHANGED_MESSAGE);
  }
}

export function setOfflineUserScope(scope: string | null | undefined): void {
  const nextScope = String(scope || '').trim() || 'default';
  const prevScope = readInitialUserScope();
  memoryUserScope = nextScope;
  if (prevScope !== nextScope) {
    authGeneration += 1;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      if (scope) {
        localStorage.setItem(USER_SCOPE_STORAGE_KEY, nextScope);
      } else {
        localStorage.removeItem(USER_SCOPE_STORAGE_KEY);
      }
    }
  } catch {
    // ignore storage error
  }
  if (prevScope && prevScope !== 'default' && prevScope !== nextScope) {
    void clearUserSessionOfflineCache(prevScope);
  }
}

function notifySyncListeners(state: SyncStateSnapshot): void {
  for (const fn of syncListeners) {
    try {
      fn(state);
    } catch {
      // ignore listener error
    }
  }
}

export function subscribeOfflineSync(listener: SyncStateListener): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (idbUnavailableForSession || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null, markUnavailable = false) => {
      if (settled) return;
      settled = true;
      if (timerId !== null) clearTimeout(timerId);
      if (!db) {
        dbPromise = null;
        if (markUnavailable) {
          idbUnavailableForSession = true;
        }
      }
      resolve(db);
    };
    const timerId = setTimeout(() => {
      // Third-party / nested mobile iframes can stall indexedDB.open indefinitely; fall back cleanly to in-memory cache
      finish(null, true);
    }, IDB_OP_TIMEOUT_MS);

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains(STORE_CACHE)) {
          idb.createObjectStore(STORE_CACHE, { keyPath: 'key' });
        }
        if (!idb.objectStoreNames.contains(STORE_QUEUE)) {
          idb.createObjectStore(STORE_QUEUE, { keyPath: 'id', autoIncrement: true });
        }
      };
      req.onsuccess = () => {
        if (settled) {
          try {
            req.result.close();
          } catch {
            // ignore close error
          }
          return;
        }
        finish(req.result);
      };
      req.onerror = () => finish(null, true);
      req.onblocked = () => finish(null, true);
    } catch {
      finish(null, true);
    }
  });
  return dbPromise;
}

function hasObjectStore(idb: IDBDatabase, storeName: string): boolean {
  try {
    return !idb.objectStoreNames || idb.objectStoreNames.contains(storeName);
  } catch {
    return false;
  }
}

export interface WriteCachedResponseOptions {
  authContext?: OfflineAuthContext;
  allowSameMemberRefresh?: boolean;
  fromServer?: boolean;
  preserveServerFreshness?: boolean;
}

export type CachedResponseReadResult<T = Record<string, unknown>> =
  | { status: 'hit'; data: T }
  | { status: 'miss' }
  | { status: 'expired_shared'; closetKey: string; message: string };

export type ClosetCacheAccessVerdict = 'allowed' | 'refused' | 'unknown';

export interface LostClosetsPurgeStatus {
  confirmed: boolean;
  skippedStale: boolean;
  committedGeneration?: number;
}

async function writeClosetFreshness(
  options: Pick<WriteCachedResponseOptions, 'authContext' | 'allowSameMemberRefresh'> | undefined,
  mutate: (state: ClosetFreshnessState) => boolean
): Promise<void> {
  const auth = options?.authContext;
  const writeScope = auth?.userScope ?? getOfflineUserScope();
  const bucketKey = resolveLostClosetBucketKey(writeScope);
  const expectedGen = auth?.closetCacheGeneration ?? closetAccessGeneration.get(bucketKey);
  const isAllowed = (): boolean => {
    if (auth && !(options?.allowSameMemberRefresh ? isOfflineAuthContextSameMember(auth) : isOfflineAuthContextCurrent(auth))) {
      return false;
    }
    const liveBucket = resolveLostClosetBucketKey(getOfflineUserScope());
    return (
      !offlineCacheDisabledBuckets.has(bucketKey) &&
      !offlineCacheDisabledBuckets.has(liveBucket) &&
      closetAccessGeneration.isSame(expectedGen, bucketKey) &&
      closetAccessGeneration.isSame(expectedGen, liveBucket)
    );
  };
  if (!isAllowed()) return;
  const idb = await openOfflineDb();
  if (!isAllowed()) return;
  if (!idb) {
    const next = cloneFreshness(memoryClosetFreshnessByBucket.get(bucketKey));
    if (mutate(next)) memoryClosetFreshnessByBucket.set(bucketKey, next);
    return;
  }
  if (!hasObjectStore(idb, STORE_CACHE)) return;
  await withIdbTimeout<void>((finish) => {
    const tx = idb.transaction(STORE_CACHE, 'readwrite');
    const store = tx.objectStore(STORE_CACHE);
    let lostMeta: CacheRow | undefined;
    let freshMeta: CacheRow | undefined;
    let pendingFresh: ClosetFreshnessState | null = null;
    let ready = 0;
    const maybeApply = () => {
      if (ready < 2) return;
      try {
        if (!isAllowed() || hasHigherMetaGen(lostMeta?.data, expectedGen)) {
          finish();
          return;
        }
        if (getOfflineUserScope() !== writeScope && !options?.allowSameMemberRefresh) {
          finish();
          return;
        }
        const next = parseFreshness(freshMeta?.data);
        if (!mutate(next)) {
          finish();
          return;
        }
        if (typeof store.put !== 'function') {
          finish();
          return;
        }
        pendingFresh = cloneFreshness(next);
        store.put(freshnessRow(bucketKey, next));
      } catch {
        pendingFresh = null;
        finish();
      }
    };
    const freshReq = store.get(buildClosetFreshnessMetaKey(bucketKey));
    freshReq.onsuccess = () => {
      try {
        freshMeta = freshReq.result as CacheRow | undefined;
        ready += 1;
        maybeApply();
      } catch {
        finish();
      }
    };
    const lostReq = store.get(buildLostClosetsMetaKey(bucketKey));
    lostReq.onsuccess = () => {
      try {
        lostMeta = lostReq.result as CacheRow | undefined;
        ready += 1;
        maybeApply();
      } catch {
        finish();
      }
    };
    freshReq.onerror = () => finish();
    lostReq.onerror = () => finish();
    tx.oncomplete = () => {
      if (pendingFresh) memoryClosetFreshnessByBucket.set(bucketKey, pendingFresh);
      finish();
    };
    tx.onerror = () => finish();
    tx.onabort = () => finish();
  }, undefined);
}

/** Renews the 7-day offline window for all cached copies of one closet key and sets seen time to now. */
export async function recordClosetServerAnswer(
  closetKey: string,
  options?: Pick<WriteCachedResponseOptions, 'authContext' | 'allowSameMemberRefresh'>
): Promise<void> {
  const cleanKey = String(closetKey || '').trim();
  if (!cleanKey || cleanKey === 'all' || cleanKey === 'sample') return;
  const now = Date.now();
  await writeClosetFreshness(options, (state) => {
    let changed = false;
    if (state.lastAnsweredAt[cleanKey] !== now) {
      state.lastAnsweredAt[cleanKey] = now;
      changed = true;
    }
    if (state.lastSeenAt !== now) {
      state.lastSeenAt = now;
      changed = true;
    }
    return changed;
  });
}

/** Renews listed closets, tracks shared history, and sets seen time to now from a live overview. */
export async function recordClosetsOverviewFromServer(
  overview: unknown,
  options?: Pick<WriteCachedResponseOptions, 'authContext' | 'allowSameMemberRefresh'>
): Promise<void> {
  if (!overview || typeof overview !== 'object') return;
  const rec = overview as { realClosets?: unknown; wishlistCloset?: unknown; _fromOfflineCache?: unknown; offlineQueued?: unknown };
  if (rec._fromOfflineCache || rec.offlineQueued || !Array.isArray(rec.realClosets) || rec.realClosets.length === 0) return;
  const now = Date.now();
  await writeClosetFreshness(options, (state) => {
    let changed = false;
    const listedKeys = new Set<string>();
    let sawShared = false;
    for (const entry of rec.realClosets as unknown[]) {
      const key = String((entry as { closetKey?: unknown } | null)?.closetKey || '').trim();
      if (!key || key === 'all' || key === 'sample') continue;
      listedKeys.add(key);
      if (state.lastAnsweredAt[key] !== now) {
        state.lastAnsweredAt[key] = now;
        changed = true;
      }
      const shared = entrySharedFlag(entry);
      if (shared === true) sawShared = true;
      if (shared !== null) {
        if (state.sharedByKey[key] !== shared) {
          state.sharedByKey[key] = shared;
          changed = true;
        }
      } else if (Object.hasOwn(state.sharedByKey, key)) {
        delete state.sharedByKey[key];
        changed = true;
      }
    }
    for (const existingKey of Object.keys(state.sharedByKey)) {
      if (!listedKeys.has(existingKey) && state.sharedByKey[existingKey]) {
        delete state.sharedByKey[existingKey];
        changed = true;
      }
    }
    const wish = rec.wishlistCloset as { closetKey?: unknown; isPrivate?: unknown } | undefined;
    const wKey = String(wish?.closetKey || '').trim();
    if (wKey && wKey !== 'all' && wKey !== 'sample') {
      if (state.lastAnsweredAt[wKey] !== now) {
        state.lastAnsweredAt[wKey] = now;
        changed = true;
      }
      if (wish?.isPrivate === true && state.sharedByKey[wKey] !== false) {
        state.sharedByKey[wKey] = false;
        changed = true;
      }
    }
    if (sawShared && state.lastSharedAt !== now) {
      state.lastSharedAt = now;
      changed = true;
    }
    if (state.lastSeenAt !== now) {
      state.lastSeenAt = now;
      changed = true;
    }
    return changed;
  });
}

/** Checks expiry for a shared closet currently open on screen without issuing a request. */
export async function getSharedClosetExpiryState(
  closetKey: string,
  _retried = false
): Promise<{ expired: boolean; expiresAt: number | null; message?: string }> {
  const cleanKey = String(closetKey || '').trim();
  if (!cleanKey || cleanKey === 'sample' || cleanKey === 'all') {
    return { expired: false, expiresAt: null };
  }
  const activeScope = getOfflineUserScope();
  const bucketKey = resolveLostClosetBucketKey(activeScope);
  const idb = await openOfflineDb();
  const freshMetaKey = buildClosetFreshnessMetaKey(bucketKey);
  const lostMetaKey = buildLostClosetsMetaKey(bucketKey);
  const now = Date.now();
  const matchesScope = (r: CacheRow): boolean =>
    !r.userScope || r.userScope === 'default' || r.userScope === activeScope;
  let matchingRows: CacheRow[] = [];
  let freshness: ClosetFreshnessState = { lastAnsweredAt: {}, sharedByKey: {} };
  let overview: Record<string, unknown> | null = null;
  if (!idb) {
    for (const candidate of memoryCacheStore.values()) {
      if (
        candidate.data !== undefined &&
        isGarmentsListCacheKeyForCloset(candidate.key, cleanKey) &&
        matchesScope(candidate)
      ) {
        matchingRows.push(candidate);
      }
    }
    freshness = memoryClosetFreshnessByBucket.get(bucketKey) ?? freshness;
    const ovRow = memoryCacheStore.get('/closets');
    overview =
      ovRow && matchesScope(ovRow) && !isCacheKeyBlockedByLostClosets('/closets', activeScope)
        ? ovRow.data
        : null;
  } else if (hasObjectStore(idb, STORE_CACHE)) {
    const loaded = await withIdbTimeout<{
      rows: CacheRow[];
      fresh?: CacheRow;
      ov?: CacheRow;
      meta?: CacheRow;
      metaFailed: boolean;
    }>((finish) => {
      const tx = idb.transaction(STORE_CACHE, 'readonly');
      const store = tx.objectStore(STORE_CACHE);
      const out: {
        rows: CacheRow[];
        fresh?: CacheRow;
        ov?: CacheRow;
        meta?: CacheRow;
        metaFailed: boolean;
      } = { rows: [], metaFailed: false };
      const req = store.getAll();
      req.onsuccess = () => {
        try {
          const all = (Array.isArray(req.result) ? req.result : []) as CacheRow[];
          for (const candidate of all) {
            if (!candidate || typeof candidate !== 'object') continue;
            const k = String(candidate.key || '');
            if (k === freshMetaKey) {
              out.fresh = candidate;
            } else if (k === '/closets') {
              if (matchesScope(candidate)) out.ov = candidate;
            } else if (k === lostMetaKey) {
              if (!isValidClosetMetaRow(candidate)) out.metaFailed = true;
              else out.meta = candidate;
            } else if (
              candidate.data !== undefined &&
              isGarmentsListCacheKeyForCloset(k, cleanKey) &&
              matchesScope(candidate)
            ) {
              out.rows.push(candidate);
            }
          }
        } catch {
          out.rows = [];
          out.ov = undefined;
          out.metaFailed = true;
        } finally {
          finish(out);
        }
      };
      req.onerror = () => {
        out.metaFailed = true;
        finish(out);
      };
      tx.onerror = () => finish(out);
      tx.onabort = () => finish(out);
    }, { rows: [], metaFailed: false });
    matchingRows = loaded.rows;
    freshness = parseFreshness(loaded.fresh?.data);
    overview =
      loaded.ov && !isCacheKeyBlockedByLostClosets('/closets', activeScope, loaded.meta?.data, loaded.metaFailed)
        ? loaded.ov.data
        : null;
  }
  if (getOfflineUserScope() !== activeScope || resolveLostClosetBucketKey(getOfflineUserScope()) !== bucketKey) {
    return { expired: false, expiresAt: null };
  }
  const hasStoredCopy = matchingRows.length > 0;
  const decisions = hasStoredCopy
    ? matchingRows.map((entry) => decideRowAccess(cleanKey, entry, bucketKey, freshness, overview, now))
    : [decideRowAccess(cleanKey, undefined, bucketKey, freshness, overview, now)];
  const clockBack = decisions.find((entry) => entry.access === 'clock_back');
  let d = clockBack ?? decisions[0];
  let missingTimeExpired = false;
  if (!clockBack) {
    const expiredDecisions = decisions.filter((entry) => entry.access === 'expired');
    if (expiredDecisions.length > 0) {
      d = expiredDecisions.reduce((oldest, cur) =>
        cur.effectiveTs < oldest.effectiveTs ? cur : oldest
      );
    } else if (hasStoredCopy && decisions.some((entry) => entry.access === 'stamp')) {
      missingTimeExpired = true;
    } else {
      const timedDecisions = decisions.filter((entry) => entry.expiresAt !== null);
      if (timedDecisions.length > 0) {
        d = timedDecisions.reduce((oldest, cur) =>
          (cur.expiresAt ?? Infinity) < (oldest.expiresAt ?? Infinity) ? cur : oldest
        );
      }
    }
  }
  const lastSeen = validTs(freshness.lastSeenAt);
  if (d.access !== 'clock_back' && (lastSeen === null || now > lastSeen)) {
    const bumpKey = matchingRows[0]?.key ?? `/garments?closet=${encodeURIComponent(cleanKey)}`;
    await stampOrBumpRow(idb, bumpKey, activeScope, bucketKey, false, now, now);
  }
  if (d.access === 'clock_back') {
    return { expired: true, expiresAt: now, message: getSharedClosetOfflineExpiredMessage() };
  }
  const shouldPurgeExpired = missingTimeExpired || d.access === 'expired';
  if (shouldPurgeExpired) {
    let skippedRenewed = false;
    await purgeClosetOfflineCache(cleanKey, {
      markDenied: false,
      ...(missingTimeExpired ? { checkRenewalOnly: true } : { expiredAt: d.effectiveTs }),
      expiryCheckNow: now,
      expectedGarmentRowTimes: snapshotGarmentRowTimes(matchingRows),
      onSkippedRenewed: () => {
        skippedRenewed = true;
      },
    });
    if (skippedRenewed) {
      return _retried ? { expired: false, expiresAt: null } : getSharedClosetExpiryState(cleanKey, true);
    }
    return {
      expired: true,
      expiresAt: missingTimeExpired ? now : d.expiresAt,
      message: getSharedClosetOfflineExpiredMessage(),
    };
  }
  return { expired: false, expiresAt: d.expiresAt };
}

async function stampOrBumpRow(
  idb: IDBDatabase | null,
  key: string,
  liveScope: string,
  liveBucket: string,
  needsStamp: boolean,
  stampNow: number,
  bumpSeenAt: number | null,
  markHideUnknown = false
): Promise<void> {
  const needsRowEdit = needsStamp || markHideUnknown;
  if (!needsRowEdit && bumpSeenAt === null) return;
  const isScopeLive = () =>
    getOfflineUserScope() === liveScope && resolveLostClosetBucketKey(getOfflineUserScope()) === liveBucket;
  const shouldTouch = (row: CacheRow | undefined): row is CacheRow =>
    Boolean(row && (!row.userScope || row.userScope === 'default' || row.userScope === liveScope));
  const applyRowPatch = (row: CacheRow): CacheRow | null => {
    const stamped = needsStamp ? stampMissingRowTime(row, stampNow) : null;
    const base = stamped ?? row;
    if (markHideUnknown && !base.hideUnknownOwnerRows) {
      return { ...base, hideUnknownOwnerRows: true };
    }
    return stamped;
  };
  if (!idb) {
    if (needsRowEdit) {
      const row = memoryCacheStore.get(key);
      if (shouldTouch(row)) {
        const next = applyRowPatch(row);
        if (next) memoryCacheStore.set(key, next);
      }
    }
    if (bumpSeenAt !== null) {
      const mem = memoryClosetFreshnessByBucket.get(liveBucket);
      const prevSeen = mem ? validTs(mem.lastSeenAt) : null;
      if (prevSeen === null || bumpSeenAt > prevSeen) {
        const next = cloneFreshness(mem);
        next.lastSeenAt = bumpSeenAt;
        memoryClosetFreshnessByBucket.set(liveBucket, next);
      }
    }
    return;
  }
  if (!hasObjectStore(idb, STORE_CACHE)) return;
  await withIdbTimeout<void>((finish) => {
    const tx = idb.transaction(STORE_CACHE, 'readwrite');
    const store = tx.objectStore(STORE_CACHE);
    const readFresh = bumpSeenAt !== null;
    let pending = (needsRowEdit ? 1 : 0) + (readFresh ? 1 : 0);
    let wrote = false;
    let pendingFresh: ClosetFreshnessState | null = null;
    const doneOne = () => {
      pending -= 1;
      if (pending === 0 && !wrote) finish();
    };
    if (needsRowEdit) {
      const rowReq = store.get(key);
      rowReq.onsuccess = () => {
        try {
          if (isScopeLive()) {
            const row = rowReq.result as CacheRow | undefined;
            if (shouldTouch(row)) {
              const next = applyRowPatch(row);
              if (next && typeof store.put === 'function') {
                wrote = true;
                store.put(next);
              }
            }
          }
          doneOne();
        } catch {
          finish();
        }
      };
      rowReq.onerror = () => finish();
    }
    if (readFresh) {
      const freshReq = store.get(buildClosetFreshnessMetaKey(liveBucket));
      freshReq.onsuccess = () => {
        try {
          if (isScopeLive()) {
            const loaded = freshReq.result as CacheRow | undefined;
            const next = parseFreshness(loaded?.data);
            const prevSeen = validTs(next.lastSeenAt);
            if ((prevSeen === null || bumpSeenAt > prevSeen) && typeof store.put === 'function') {
              next.lastSeenAt = bumpSeenAt;
              pendingFresh = cloneFreshness(next);
              wrote = true;
              store.put(freshnessRow(liveBucket, next));
            }
          }
          doneOne();
        } catch {
          finish();
        }
      };
      freshReq.onerror = () => finish();
    }
    tx.oncomplete = () => {
      if (pendingFresh) memoryClosetFreshnessByBucket.set(liveBucket, pendingFresh);
      finish();
    };
    tx.onerror = () => finish();
    tx.onabort = () => finish();
  }, undefined);
}

export async function readCachedResponseWithStatus<T = Record<string, unknown>>(
  key: string,
  _retried = false
): Promise<CachedResponseReadResult<T>> {
  const isSystem = isSystemCacheKey(key);
  const pathname = key.split('?')[0].split('#')[0].replace(/\/+$/, '');
  const garmentMatch = !isSystem ? GARMENT_SUB_PATH_RE.exec(pathname) : null;
  const garmentId = garmentMatch ? Number(garmentMatch[1]) : null;
  // Ignore ?closet= on /garments/:id and /garments/:id/* (including sample) because the query does not prove ownership.
  const rawSingleKey = isSystem || garmentId !== null ? '' : extractClosetKeyFromCacheKey(key);
  const checkExpiry = !isSystem && rawSingleKey !== 'sample';
  const singleKey = checkExpiry ? rawSingleKey : '';
  const initialScope = getOfflineUserScope();
  const initialBucket = resolveLostClosetBucketKey(initialScope);
  if (!isSystem && (offlineCacheDisabledBuckets.has(initialBucket) || isCacheKeyBlockedByLostClosets(key, initialScope))) {
    return { status: 'miss' };
  }
  const idb = await openOfflineDb();
  const activeScope = getOfflineUserScope();
  const activeBucket = resolveLostClosetBucketKey(activeScope);
  if (!isSystem && (offlineCacheDisabledBuckets.has(activeBucket) || isCacheKeyBlockedByLostClosets(key, activeScope))) {
    return { status: 'miss' };
  }
  const isOverviewSelf = pathname === '/closets';
  const isAllClosets = isAllClosetsCacheKey(key);

  const settleDecision = async (
    rowData: T | undefined,
    liveScope: string,
    liveBucket: string,
    decision: ExpiryDecision
  ): Promise<CachedResponseReadResult<T>> => {
    if (decision.action === 'miss') {
      if (decision.bumpSeenAt !== null) {
        await stampOrBumpRow(idb, key, liveScope, liveBucket, false, decision.bumpSeenAt, decision.bumpSeenAt);
      }
      return { status: 'miss' };
    }
    if (decision.action === 'stamp') {
      await stampOrBumpRow(
        idb,
        key,
        liveScope,
        liveBucket,
        true,
        decision.now,
        decision.bumpSeenAt,
        Boolean(decision.markHideUnknown)
      );
      const out = (decision.data ?? rowData) as T | undefined;
      return out !== undefined ? { status: 'hit', data: out } : { status: 'miss' };
    }
    if (decision.action === 'expired_shared') {
      if (getOfflineUserScope() === liveScope && resolveLostClosetBucketKey(getOfflineUserScope()) === liveBucket) {
        let skippedRenewed = false;
        if (decision.purgeClosetKey) {
          await purgeClosetOfflineCache(decision.purgeClosetKey, {
            markDenied: false,
            expiredAt: decision.expiredAt,
            expiryCheckNow: decision.now,
            onSkippedRenewed: () => {
              skippedRenewed = true;
            },
          });
        }
        if (skippedRenewed) {
          return _retried ? { status: 'miss' } : readCachedResponseWithStatus<T>(key, true);
        }
        if (decision.deleteSelfKey) await deleteCachedResponseKey(key);
      }
      return {
        status: 'expired_shared',
        closetKey: decision.purgeClosetKey,
        message: getSharedClosetOfflineExpiredMessage(),
      };
    }
    if (decision.bumpSeenAt !== null || decision.markHideUnknown) {
      await stampOrBumpRow(
        idb,
        key,
        liveScope,
        liveBucket,
        false,
        decision.bumpSeenAt ?? Date.now(),
        decision.bumpSeenAt,
        Boolean(decision.markHideUnknown)
      );
    }
    const out = (decision.data ?? rowData) as T | undefined;
    return out !== undefined ? { status: 'hit', data: out } : { status: 'miss' };
  };

  if (!idb) {
    if (!isSystem && isIdbOpenFailedForMember(activeScope) && isCacheKeyBlockedByLostClosets(key, activeScope, undefined, true)) {
      return { status: 'miss' };
    }
    const rawRow = memoryCacheStore.get(key);
    const scopedRow =
      rawRow && rawRow.data !== undefined && (isSystem || !rawRow.userScope || rawRow.userScope === 'default' || rawRow.userScope === activeScope)
        ? rawRow
        : undefined;
    if (!checkExpiry) {
      return scopedRow ? { status: 'hit', data: scopedRow.data as T } : { status: 'miss' };
    }
    const ovRow = isOverviewSelf ? scopedRow : memoryCacheStore.get('/closets');
    const ovAllowed = Boolean(
      ovRow &&
        (!ovRow.userScope || ovRow.userScope === 'default' || ovRow.userScope === activeScope) &&
        !isCacheKeyBlockedByLostClosets('/closets', activeScope)
    );
    const decision = evaluateCacheRead(
      scopedRow,
      singleKey,
      garmentId,
      activeBucket,
      memoryClosetFreshnessByBucket.get(activeBucket) ?? { lastAnsweredAt: {}, sharedByKey: {} },
      ovAllowed && ovRow ? ovRow.data : null,
      Date.now(),
      isAllClosets
    );
    return settleDecision(scopedRow?.data as T | undefined, activeScope, activeBucket, decision);
  }
  if (!hasObjectStore(idb, STORE_CACHE)) return { status: 'miss' };

  type ReadOutcome =
    | { kind: 'miss' }
    | { kind: 'hit'; data: T }
    | { kind: 'decide'; data: T | undefined; liveScope: string; liveBucket: string; decision: ExpiryDecision };

  const outcome = await withIdbTimeout<ReadOutcome>((finish) => {
    const tx = idb.transaction(STORE_CACHE, 'readonly');
    const store = tx.objectStore(STORE_CACHE);
    const readOverview = checkExpiry && !isOverviewSelf;
    let ready = 0;
    const needed = 1 + (isSystem ? 0 : 1) + (checkExpiry ? 1 : 0) + (readOverview ? 1 : 0);
    let metaReadFailed = false;
    let rowResult: CacheRow | undefined;
    let metaResult: CacheRow | undefined;
    let freshResult: CacheRow | undefined;
    let ovResult: CacheRow | undefined;
    const maybeFinish = () => {
      if (ready < needed) return;
      const activeRow = rowResult && rowResult.data !== undefined ? rowResult : undefined;
      if (isSystem) {
        finish(activeRow ? { kind: 'hit', data: activeRow.data as T } : { kind: 'miss' });
        return;
      }
      const liveScope = getOfflineUserScope();
      const liveBucket = resolveLostClosetBucketKey(liveScope);
      if (
        offlineCacheDisabledBuckets.has(liveBucket) ||
        isCacheKeyBlockedByLostClosets(key, liveScope, metaResult?.data, metaReadFailed)
      ) {
        finish({ kind: 'miss' });
        return;
      }
      const scopedRow =
        activeRow && (!activeRow.userScope || activeRow.userScope === 'default' || activeRow.userScope === liveScope)
          ? activeRow
          : undefined;
      if (!checkExpiry) {
        finish(scopedRow ? { kind: 'hit', data: scopedRow.data as T } : { kind: 'miss' });
        return;
      }
      const ovSource = isOverviewSelf ? scopedRow : ovResult;
      const ovAllowed = Boolean(
        ovSource &&
          (!ovSource.userScope || ovSource.userScope === 'default' || ovSource.userScope === liveScope) &&
          !isCacheKeyBlockedByLostClosets('/closets', liveScope, metaResult?.data, metaReadFailed)
      );
      const decision = evaluateCacheRead(
        scopedRow,
        singleKey,
        garmentId,
        liveBucket,
        parseFreshness(freshResult?.data),
        ovAllowed && ovSource ? ovSource.data : null,
        Date.now(),
        isAllClosets
      );
      finish({ kind: 'decide', data: scopedRow?.data as T | undefined, liveScope, liveBucket, decision });
    };
    const rowReq = store.get(key);
    rowReq.onsuccess = () => {
      try {
        rowResult = rowReq.result as CacheRow | undefined;
        ready += 1;
        maybeFinish();
      } catch {
        finish({ kind: 'miss' });
      }
    };
    rowReq.onerror = () => finish({ kind: 'miss' });
    if (!isSystem) {
      const metaReq = store.get(buildLostClosetsMetaKey(activeBucket));
      metaReq.onsuccess = () => {
        try {
          const loaded = metaReq.result as CacheRow | undefined;
          if (!isValidClosetMetaRow(loaded)) metaReadFailed = true;
          else {
            metaResult = loaded;
            noteSuccessfulMetaRead(activeBucket, loaded);
          }
          ready += 1;
          maybeFinish();
        } catch {
          metaReadFailed = true;
          ready += 1;
          maybeFinish();
        }
      };
      metaReq.onerror = () => {
        metaReadFailed = true;
        ready += 1;
        maybeFinish();
      };
    }
    if (checkExpiry) {
      const freshReq = store.get(buildClosetFreshnessMetaKey(activeBucket));
      freshReq.onsuccess = () => {
        try {
          freshResult = freshReq.result as CacheRow | undefined;
          ready += 1;
          maybeFinish();
        } catch {
          ready += 1;
          maybeFinish();
        }
      };
      freshReq.onerror = () => {
        ready += 1;
        maybeFinish();
      };
    }
    if (readOverview) {
      const ovReq = store.get('/closets');
      ovReq.onsuccess = () => {
        try {
          ovResult = ovReq.result as CacheRow | undefined;
          ready += 1;
          maybeFinish();
        } catch {
          ready += 1;
          maybeFinish();
        }
      };
      ovReq.onerror = () => {
        ready += 1;
        maybeFinish();
      };
    }
    tx.onerror = () => finish({ kind: 'miss' });
    tx.onabort = () => finish({ kind: 'miss' });
  }, { kind: 'miss' });

  if (outcome.kind === 'hit') return { status: 'hit', data: outcome.data };
  if (outcome.kind === 'miss') return { status: 'miss' };
  return settleDecision(outcome.data, outcome.liveScope, outcome.liveBucket, outcome.decision);
}

export async function readCachedResponse<T = Record<string, unknown>>(
  key: string
): Promise<T | null> {
  const res = await readCachedResponseWithStatus<T>(key);
  return res.status === 'hit' ? res.data : null;
}

function hasHigherMetaGen(
  idbMeta: Record<string, unknown> | null | undefined,
  writeClosetGen: number
): boolean {
  if (!idbMeta || typeof idbMeta !== 'object') return false;
  const metaGen = Number(idbMeta.generation);
  return Number.isSafeInteger(metaGen) && metaGen > writeClosetGen;
}

function isClosetsOverviewKey(key: string): boolean {
  if (isSystemCacheKey(key)) return false;
  const pathname = key.split('?')[0].split('#')[0];
  return CLOSET_MIXED_CACHE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function hasLocalClosetDenialOrGenChange(
  key: string,
  options?: Pick<WriteCachedResponseOptions, 'authContext'>
): boolean {
  if (isSystemCacheKey(key) || isClosetsOverviewKey(key)) return false;
  const singleKey = extractClosetKeyFromCacheKey(key);
  const isMixedOrUnscoped = isMixedOrUnscopedClosetCacheKey(key);
  if (!singleKey && !isMixedOrUnscoped) return false;
  const expectedAuth = options?.authContext;
  const writeScope = expectedAuth?.userScope ?? getOfflineUserScope();
  const writeBucket = resolveLostClosetBucketKey(writeScope);
  const liveBucket = resolveLostClosetBucketKey(getOfflineUserScope());
  if (singleKey && isOwnDefaultClosetKey(singleKey, writeBucket)) {
    return false;
  }
  const isSharedOrMixed = isMixedOrUnscoped || singleKey !== 'sample';
  if (!isSharedOrMixed) return false;
  const writeClosetGen =
    expectedAuth?.closetCacheGeneration ?? closetAccessGeneration.get(writeBucket);
  const local = readLocalClosetSyncState(writeBucket);
  const hasLocalDenial = local.state.keys.size > 0 || local.state.blockMixedAndUnscoped;
  const genChanged =
    !closetAccessGeneration.isSame(writeClosetGen, writeBucket) ||
    !closetAccessGeneration.isSame(writeClosetGen, liveBucket);
  if (hasLocalDenial || genChanged) return true;
  // Close when localStorage cannot be read or was never confirmed synced clean.
  return !local.readable || !local.syncedClean;
}

export function canRetryUnknownClosetAccess(
  key: string,
  options?: Pick<WriteCachedResponseOptions, 'authContext'>
): boolean {
  if (isSystemCacheKey(key) || isClosetsOverviewKey(key)) return false;
  const expectedAuth = options?.authContext;
  const writeScope = expectedAuth?.userScope ?? getOfflineUserScope();
  const writeBucket = resolveLostClosetBucketKey(writeScope);
  const local = readLocalClosetSyncState(writeBucket);
  const hasLocalDenial = local.state.keys.size > 0 || local.state.blockMixedAndUnscoped;
  return !hasLocalDenial && (!local.readable || !local.syncedClean);
}

export async function checkClosetCacheAccess(
  key: string,
  options?: Pick<WriteCachedResponseOptions, 'authContext'>
): Promise<ClosetCacheAccessVerdict> {
  if (isSystemCacheKey(key) || isClosetsOverviewKey(key)) return 'allowed';
  const singleKey = extractClosetKeyFromCacheKey(key);
  const isMixedOrUnscoped = isMixedOrUnscopedClosetCacheKey(key);
  if (!singleKey && !isMixedOrUnscoped) return 'allowed';

  const expectedAuth = options?.authContext;
  const writeScope = expectedAuth?.userScope ?? getOfflineUserScope();
  const writeBucket = resolveLostClosetBucketKey(writeScope);
  if (singleKey && isOwnDefaultClosetKey(singleKey, writeBucket)) {
    return 'allowed';
  }

  const writeClosetGen =
    expectedAuth?.closetCacheGeneration ?? closetAccessGeneration.get(writeBucket);
  const confirmedGen =
    singleKey && !isMixedOrUnscoped
      ? confirmedClosetsByBucket.get(writeBucket)?.get(singleKey)
      : undefined;
  const hasValidConfirmation = (idbMeta?: Record<string, unknown> | null): boolean => {
    if (confirmedGen === undefined || writeClosetGen < confirmedGen) return false;
    if (readQuickGen(writeBucket) > confirmedGen) return false;
    const liveBucket = resolveLostClosetBucketKey(getOfflineUserScope());
    if (readQuickGen(liveBucket) > confirmedGen) return false;
    if (hasHigherMetaGen(idbMeta, confirmedGen)) return false;
    if (isClosetCacheWriteStale(key, writeClosetGen, writeScope)) return false;
    return true;
  };
  const evaluate = (
    idbMeta?: Record<string, unknown> | null,
    metaReadFailed = false
  ): ClosetCacheAccessVerdict => {
    const liveBucket = resolveLostClosetBucketKey(getOfflineUserScope());
    const genChanged =
      !closetAccessGeneration.isSame(writeClosetGen, writeBucket) ||
      !closetAccessGeneration.isSame(writeClosetGen, liveBucket) ||
      hasHigherMetaGen(idbMeta, writeClosetGen);
    if (isClosetCacheWriteStale(key, writeClosetGen, writeScope)) {
      return 'refused';
    }
    if (hasValidConfirmation(idbMeta)) {
      return 'allowed';
    }
    if (isCacheKeyBlockedByLostClosets(key, writeScope, idbMeta, false)) {
      return 'refused';
    }
    if (isMixedOrUnscoped && genChanged) {
      return 'refused';
    }
    if (metaReadFailed) {
      return 'unknown';
    }
    return 'allowed';
  };

  if (evaluate() === 'refused') return 'refused';

  const idb = await openOfflineDb();
  if (evaluate() === 'refused') return 'refused';
  if (!idb) {
    if (typeof indexedDB === 'undefined' || hasValidConfirmation()) {
      return 'allowed';
    }
    return 'unknown';
  }
  if (!hasObjectStore(idb, STORE_CACHE)) {
    return hasValidConfirmation() ? 'allowed' : 'unknown';
  }

  const metaKey = buildLostClosetsMetaKey(writeBucket);
  const verdict = await withIdbTimeout<ClosetCacheAccessVerdict>((finish) => {
    const tx = idb.transaction(STORE_CACHE, 'readonly');
    const metaReq = tx.objectStore(STORE_CACHE).get(metaKey);
    metaReq.onsuccess = () => {
      try {
        const loaded = metaReq.result as CacheRow | undefined;
        if (!isValidClosetMetaRow(loaded)) {
          finish(evaluate(undefined, true));
          return;
        }
        noteSuccessfulMetaRead(writeBucket, loaded);
        finish(evaluate(loaded?.data, false));
      } catch {
        finish(evaluate(undefined, true));
      }
    };
    metaReq.onerror = () => finish(evaluate(undefined, true));
    tx.onerror = () => finish(evaluate(undefined, true));
    tx.onabort = () => finish(evaluate(undefined, true));
  }, 'unknown');
  if (verdict === 'unknown') {
    if (evaluate(undefined, true) === 'refused') return 'refused';
    if (hasValidConfirmation()) return 'allowed';
  }
  return verdict;
}

export async function writeCachedResponse(
  key: string,
  data: unknown,
  options?: WriteCachedResponseOptions
): Promise<void> {
  const expectedAuth = options?.authContext;
  const writeScope = expectedAuth?.userScope ?? getOfflineUserScope();
  const writeBucket = resolveLostClosetBucketKey(writeScope);
  const isSystem = isSystemCacheKey(key);
  const writeClosetGen =
    expectedAuth?.closetCacheGeneration ?? closetAccessGeneration.get(writeBucket);
  const isWriteAuthCurrent = (): boolean =>
    !expectedAuth ||
    (options?.allowSameMemberRefresh
      ? isOfflineAuthContextSameMember(expectedAuth)
      : isOfflineAuthContextCurrent(expectedAuth));
  const isWriteBlocked = (
    idbMeta?: Record<string, unknown> | null,
    metaReadFailed = false
  ): boolean => {
    if (isSystem) return false;
    const liveBucket = resolveLostClosetBucketKey(getOfflineUserScope());
    if (offlineCacheDisabledBuckets.has(writeBucket) || offlineCacheDisabledBuckets.has(liveBucket)) {
      return true;
    }
    if (
      !closetAccessGeneration.isSame(writeClosetGen, writeBucket) ||
      !closetAccessGeneration.isSame(writeClosetGen, liveBucket)
    ) {
      return true;
    }
    if (hasHigherMetaGen(idbMeta, writeClosetGen)) {
      return true;
    }
    if (isCacheKeyBlockedByLostClosets(key, writeScope, idbMeta, metaReadFailed)) {
      return true;
    }
    return isClosetCacheWriteStale(key, writeClosetGen, writeScope);
  };
  if (!isWriteAuthCurrent()) return;
  if (isWriteBlocked()) return;

  const isDemoKey = key.startsWith('demo:');
  const idb = await openOfflineDb();
  if (!isWriteAuthCurrent()) return;
  if (isWriteBlocked()) return;

  const userScope =
    key === DEAD_LETTER_KEY
      ? 'system'
      : key.startsWith(LOST_CLOSETS_META_KEY_PREFIX) ||
          key.startsWith(CLOSET_FRESHNESS_META_KEY_PREFIX)
        ? 'system'
        : isDemoKey
          ? 'demo'
          : getOfflineUserScope();
  const now = Date.now();
  const row: CacheRow = {
    key,
    data: (data && typeof data === 'object' ? data : { value: data }) as Record<string, unknown>,
    userScope,
    updatedAt: now,
    ...(options?.fromServer && !isSystem ? { serverAnsweredAt: now } : {}),
  };

  const hasKeylessInMixed = !isSystem && hasKeylessRowInMixedPayload(row.data);

  if (!idb) {
    if (isWriteBlocked(undefined, isIdbOpenFailedForMember(writeScope))) return;
    const prevRow = !isSystem && !options?.fromServer ? memoryCacheStore.get(key) : undefined;
    if (!isSystem && options?.preserveServerFreshness && !options?.fromServer) {
      const preserved = validTs(prevRow?.serverAnsweredAt) ?? validTs(prevRow?.updatedAt);
      if (preserved !== null) row.serverAnsweredAt = preserved;
    }
    if (!isSystem) {
      const ovRow = key === '/closets' ? undefined : memoryCacheStore.get('/closets');
      const hasShared =
        hasKeylessInMixed &&
        hasSharedNow(
          memoryClosetFreshnessByBucket.get(writeBucket) ?? { lastAnsweredAt: {}, sharedByKey: {} },
          ovRow?.data ?? null
        );
      if (hasShared || (!options?.fromServer && prevRow?.hideUnknownOwnerRows)) {
        row.hideUnknownOwnerRows = true;
      }
    }
    memoryCacheStore.set(key, row);
    return;
  }

  if (!hasObjectStore(idb, STORE_CACHE)) {
    return;
  }

  return withIdbTimeout<void>((finish) => {
    const tx = idb.transaction(STORE_CACHE, 'readwrite');
    const store = tx.objectStore(STORE_CACHE);
    if (typeof store.put !== 'function') {
      finish();
      return;
    }
    if (isSystem) {
      store.put(row);
    } else {
      // Re-read the shared generation inside the same transaction right before put.
      const bucketForWrite = resolveLostClosetBucketKey(userScope);
      const metaKey = buildLostClosetsMetaKey(bucketForWrite);
      const metaReq = store.get(metaKey);
      metaReq.onsuccess = () => {
        try {
          const metaRow = metaReq.result as CacheRow | undefined;
          if (!isWriteAuthCurrent() || isWriteBlocked(metaRow?.data)) {
            return;
          }
          const readPrev = !options?.fromServer;
          const readFresh = hasKeylessInMixed;
          const readOv = hasKeylessInMixed && key !== '/closets';
          const needed = (readPrev ? 1 : 0) + (readFresh ? 1 : 0) + (readOv ? 1 : 0);
          if (needed === 0) {
            store.put(row);
            return;
          }
          let ready = 0;
          let prevRow: CacheRow | undefined;
          let freshRow: CacheRow | undefined;
          let ovRow: CacheRow | undefined;
          const maybePut = () => {
            if (ready < needed) return;
            try {
              if (!isWriteAuthCurrent() || isWriteBlocked(metaRow?.data)) {
                return;
              }
              const preserved =
                options?.preserveServerFreshness && !options?.fromServer
                  ? validTs(prevRow?.serverAnsweredAt) ?? validTs(prevRow?.updatedAt)
                  : null;
              const hideUnknown =
                (hasKeylessInMixed &&
                  hasSharedNow(parseFreshness(freshRow?.data), ovRow?.data ?? null)) ||
                Boolean(!options?.fromServer && prevRow?.hideUnknownOwnerRows);
              store.put({
                ...row,
                ...(preserved !== null ? { serverAnsweredAt: preserved } : {}),
                ...(hideUnknown ? { hideUnknownOwnerRows: true } : {}),
              });
            } catch {
              finish();
            }
          };
          if (readPrev) {
            const prevReq = store.get(key);
            prevReq.onsuccess = () => {
              try {
                prevRow = prevReq.result as CacheRow | undefined;
                ready += 1;
                maybePut();
              } catch {
                finish();
              }
            };
            prevReq.onerror = () => finish();
          }
          if (readFresh) {
            const freshReq = store.get(buildClosetFreshnessMetaKey(bucketForWrite));
            freshReq.onsuccess = () => {
              try {
                freshRow = freshReq.result as CacheRow | undefined;
                ready += 1;
                maybePut();
              } catch {
                ready += 1;
                maybePut();
              }
            };
            freshReq.onerror = () => {
              ready += 1;
              maybePut();
            };
          }
          if (readOv) {
            const ovReq = store.get('/closets');
            ovReq.onsuccess = () => {
              try {
                ovRow = ovReq.result as CacheRow | undefined;
                ready += 1;
                maybePut();
              } catch {
                ready += 1;
                maybePut();
              }
            };
            ovReq.onerror = () => {
              ready += 1;
              maybePut();
            };
          }
        } catch {
          finish();
        }
      };
      metaReq.onerror = () => finish();
    }
    tx.oncomplete = () => finish();
    tx.onerror = () => finish();
    tx.onabort = () => finish();
  }, undefined);
}

async function deleteCachedResponseKey(key: string): Promise<void> {
  const idb = await openOfflineDb();
  if (!idb) {
    memoryCacheStore.delete(key);
    return;
  }
  if (!hasObjectStore(idb, STORE_CACHE)) {
    return;
  }
  await withIdbTimeout<void>((finish) => {
    const tx = idb.transaction(STORE_CACHE, 'readwrite');
    const store = tx.objectStore(STORE_CACHE);
    if (typeof store.delete !== 'function') {
      finish();
      return;
    }
    store.delete(key);
    tx.oncomplete = () => finish();
    tx.onerror = () => finish();
    tx.onabort = () => finish();
  }, undefined);
}

/**
 * Clears cached authenticated user entries on logout / account switch
 * so another user on the same browser never inherits stale cached closets.
 */
export async function clearUserSessionOfflineCache(specificScope?: string): Promise<void> {
  const idb = await openOfflineDb();
  if (!idb) {
    for (const [k, row] of memoryCacheStore.entries()) {
      if (isSystemCacheKey(k)) continue;
      if (!specificScope || !row.userScope || row.userScope === specificScope) {
        memoryCacheStore.delete(k);
      }
    }
    return;
  }
  if (!hasObjectStore(idb, STORE_CACHE)) {
    return;
  }
  await withIdbTimeout<void>((finish) => {
    const tx = idb.transaction(STORE_CACHE, 'readwrite');
    const store = tx.objectStore(STORE_CACHE);
    const req = store.getAll();
    req.onsuccess = () => {
      try {
        const rows = (Array.isArray(req.result) ? req.result : []) as CacheRow[];
        for (const row of rows) {
          const k = String(row.key || '');
          if (isSystemCacheKey(k)) continue;
          if (!specificScope || !row.userScope || row.userScope === specificScope) {
            store.delete(k);
          }
        }
      } catch {
        finish();
      }
    };
    req.onerror = () => finish();
    tx.oncomplete = () => finish();
    tx.onerror = () => finish();
    tx.onabort = () => finish();
  }, undefined);
}

interface ExpectedRowTimes {
  serverAnsweredAt: number | null;
  updatedAt: number | null;
}

export interface PurgeClosetCacheOptions {
  markDenied?: boolean;
  expiredAt?: number;
  expiryCheckNow?: number;
  checkRenewalOnly?: boolean;
  expectedGarmentRowTimes?: ReadonlyMap<string, ExpectedRowTimes>;
  onSkippedRenewed?: () => void;
}

function snapshotGarmentRowTimes(rows: readonly CacheRow[]): Map<string, ExpectedRowTimes> {
  const snapshot = new Map<string, ExpectedRowTimes>();
  for (const row of rows) {
    snapshot.set(String(row.key || ''), {
      serverAnsweredAt: validTs(row.serverAnsweredAt),
      updatedAt: validTs(row.updatedAt),
    });
  }
  return snapshot;
}

/**
 * Deletes cached GET responses for one closet key inside the current user scope.
 * Never touches other closets, demo entries, dead-letter records, or mutation_queue.
 */
function applyFreshnessOnPurge(
  state: ClosetFreshnessState,
  cleanKey: string,
  markDenied: boolean,
  expiredAt: number | null,
  expiryCheckNow: number,
  checkRenewalOnly = false
): 'skip_renewed' | 'changed' | 'unchanged' {
  if (markDenied) {
    if (!Object.hasOwn(state.lastAnsweredAt, cleanKey) && !Object.hasOwn(state.sharedByKey, cleanKey)) {
      return 'unchanged';
    }
    delete state.lastAnsweredAt[cleanKey];
    delete state.sharedByKey[cleanKey];
    return 'changed';
  }
  if (expiredAt === null && !checkRenewalOnly) return 'unchanged';
  const existingTs = validTs(state.lastAnsweredAt[cleanKey]);
  if (existingTs !== null && expiryCheckNow - existingTs <= SHARED_CLOSET_OFFLINE_MAX_AGE_MS) {
    return 'skip_renewed';
  }
  if (checkRenewalOnly || expiredAt === null) return 'unchanged';
  if (existingTs !== null && expiredAt >= existingTs) return 'unchanged';
  state.lastAnsweredAt[cleanKey] = expiredAt;
  return 'changed';
}

function hasRenewedGarmentRow(
  rows: readonly CacheRow[],
  cleanKey: string,
  matchesCurrentScope: (rowScope: string | undefined) => boolean,
  expiryCheckNow: number,
  checkRenewalOnly: boolean,
  expectedGarmentRowTimes?: ReadonlyMap<string, ExpectedRowTimes>
): boolean {
  for (const row of rows) {
    const k = String(row.key || '');
    if (isSystemCacheKey(k) || !matchesCurrentScope(row.userScope) || !isGarmentsListCacheKeyForCloset(k, cleanKey)) {
      continue;
    }
    if (row.data === undefined) continue;
    const serverTs = validTs(row.serverAnsweredAt);
    const updatedTs = validTs(row.updatedAt);
    if (expectedGarmentRowTimes) {
      const seen = expectedGarmentRowTimes.get(k);
      if (!seen) {
        if (serverTs !== null || (checkRenewalOnly && updatedTs !== null)) return true;
        continue;
      }
      if (serverTs !== seen.serverAnsweredAt || (checkRenewalOnly && updatedTs !== seen.updatedAt)) {
        return true;
      }
      continue;
    }
    if (serverTs !== null && expiryCheckNow - serverTs <= SHARED_CLOSET_OFFLINE_MAX_AGE_MS) {
      return true;
    }
  }
  return false;
}

function shouldSkipExpiredPurge(
  rows: readonly CacheRow[],
  nextFresh: ClosetFreshnessState,
  cleanKey: string,
  markDenied: boolean,
  expiredAt: number | null,
  expiryCheckNow: number,
  checkRenewalOnly: boolean,
  matchesCurrentScope: (rowScope: string | undefined) => boolean,
  expectedGarmentRowTimes?: ReadonlyMap<string, ExpectedRowTimes>
): { skip: boolean; freshOutcome: 'skip_renewed' | 'changed' | 'unchanged' } {
  const freshOutcome = applyFreshnessOnPurge(
    nextFresh,
    cleanKey,
    markDenied,
    expiredAt,
    expiryCheckNow,
    checkRenewalOnly
  );
  if (freshOutcome === 'skip_renewed') {
    return { skip: true, freshOutcome };
  }
  if (
    !markDenied &&
    (expiredAt !== null || checkRenewalOnly) &&
    hasRenewedGarmentRow(
      rows,
      cleanKey,
      matchesCurrentScope,
      expiryCheckNow,
      checkRenewalOnly,
      expectedGarmentRowTimes
    )
  ) {
    return { skip: true, freshOutcome };
  }
  return { skip: false, freshOutcome };
}

export async function purgeClosetOfflineCache(
  closetKey: string,
  options?: PurgeClosetCacheOptions
): Promise<number> {
  const cleanKey = String(closetKey || '').trim();
  if (!cleanKey || cleanKey === 'all') return 0;
  const markDenied = options?.markDenied !== false;
  const expiredAt = validTs(options?.expiredAt);
  const checkRenewalOnly = options?.checkRenewalOnly === true;
  const expiryCheckNow = validTs(options?.expiryCheckNow) ?? Date.now();
  const activeScope = getOfflineUserScope();
  const bucketKey = resolveLostClosetBucketKey(activeScope);
  const freshnessMetaKey = buildClosetFreshnessMetaKey(bucketKey);
  const tentativeEpoch = readQuickGen(bucketKey) + 1;
  const inFlightEntry = { scope: activeScope, epoch: tentativeEpoch, validSet: new Set<string>(), denyClosetKey: cleanKey };
  if (markDenied) {
    inFlightClosetPurges.add(inFlightEntry);
    if (cleanKey !== 'sample') recordLocalDenialHint(bucketKey, [cleanKey], false);
  }
  const matchesCurrentScope = (rowScope: string | undefined): boolean => (rowScope || 'default') === activeScope;

  try {
    const idb = await openOfflineDb();
    if (!idb) {
      const mem = memoryClosetFreshnessByBucket.get(bucketKey);
      const nextFresh = cloneFreshness(mem);
      const { skip, freshOutcome } = shouldSkipExpiredPurge(
        Array.from(memoryCacheStore.values()),
        nextFresh,
        cleanKey,
        markDenied,
        expiredAt,
        expiryCheckNow,
        checkRenewalOnly,
        matchesCurrentScope,
        options?.expectedGarmentRowTimes
      );
      if (skip) {
        options?.onSkippedRenewed?.();
        return 0;
      }
      if (freshOutcome === 'changed') memoryClosetFreshnessByBucket.set(bucketKey, nextFresh);
      if (markDenied) {
        if (typeof indexedDB === 'undefined') {
          const nextGen = closetAccessGeneration.bump(bucketKey);
          if (cleanKey !== 'sample') recordPurgeEpochs(activeScope, [cleanKey], nextGen, null, false);
        } else if (cleanKey !== 'sample') {
          const { nextGen, savedLocal } = recordLocalDenialFallback(bucketKey, [cleanKey], true);
          recordPurgeEpochs(activeScope, [cleanKey], nextGen, null, false);
          if (!savedLocal) disableOfflineCacheAndWipeMember(bucketKey, activeScope, null);
        }
      }
      let removed = 0;
      for (const [k, row] of memoryCacheStore.entries()) {
        if (!matchesCurrentScope(row.userScope) || !isCacheKeyForCloset(k, cleanKey)) continue;
        memoryCacheStore.delete(k);
        removed += 1;
      }
      return removed;
    }

    const metaKey = buildLostClosetsMetaKey(bucketKey);
    let completed = false;
    let skippedRenewed = false;
    let committedGen = tentativeEpoch;
    let committedState: LostClosetsState = { keys: new Set<string>(cleanKey !== 'sample' ? [cleanKey] : []), blockMixedAndUnscoped: false };
    const removed = hasObjectStore(idb, STORE_CACHE)
      ? await withIdbTimeout<number>((finish) => {
          let count = 0;
          let pendingFresh: ClosetFreshnessState | null = null;
          const tx = idb.transaction(STORE_CACHE, 'readwrite');
          const store = tx.objectStore(STORE_CACHE);
          const req = store.getAll();
          req.onsuccess = () => {
            try {
              const rows = (Array.isArray(req.result) ? req.result : []) as CacheRow[];
              const freshMeta = rows.find((row) => String(row.key || '') === freshnessMetaKey);
              const nextFresh = parseFreshness(freshMeta?.data);
              const { skip, freshOutcome } = shouldSkipExpiredPurge(
                rows,
                nextFresh,
                cleanKey,
                markDenied,
                expiredAt,
                expiryCheckNow,
                checkRenewalOnly,
                matchesCurrentScope,
                options?.expectedGarmentRowTimes
              );
              if (skip) {
                skippedRenewed = true;
                return;
              }
              if (freshOutcome === 'changed' && (!markDenied || freshMeta) && typeof store.put === 'function') {
                pendingFresh = cloneFreshness(nextFresh);
                store.put(freshnessRow(bucketKey, nextFresh));
              }
              if (typeof store.delete === 'function') {
                for (const row of rows) {
                  const k = String(row.key || '');
                  if (isSystemCacheKey(k) || !matchesCurrentScope(row.userScope) || !isCacheKeyForCloset(k, cleanKey)) continue;
                  store.delete(k);
                  count += 1;
                }
              }
              if (markDenied && typeof store.put === 'function') {
                const stored = parseClosetMetaRow(rows.find((row) => String(row.key || '') === metaKey));
                committedGen = Math.max(stored.generation, readQuickGen(bucketKey)) + 1;
                const nextKeys = new Set<string>([...stored.state.keys, ...readLostClosetsState(bucketKey).keys]);
                if (cleanKey !== 'sample') nextKeys.add(cleanKey);
                committedState = { keys: nextKeys, blockMixedAndUnscoped: stored.state.blockMixedAndUnscoped };
                store.put(buildLostClosetsMetaRow(bucketKey, committedState, committedGen));
              }
            } catch {
              pendingFresh = null;
              finish(0);
            }
          };
          req.onerror = () => finish(0);
          tx.oncomplete = () => {
            completed = true;
            if (skippedRenewed) {
              options?.onSkippedRenewed?.();
              finish(0);
              return;
            }
            if (pendingFresh) memoryClosetFreshnessByBucket.set(bucketKey, pendingFresh);
            if (markDenied) {
              if (cleanKey !== 'sample') recordPurgeEpochs(activeScope, [cleanKey], committedGen, null, false);
              syncLostClosetsQuickCopy(bucketKey, committedState, committedGen, { preserveLocalDenials: true });
            }
            finish(count);
          };
          tx.onerror = () => finish(0);
          tx.onabort = () => finish(0);
        }, 0)
      : 0;
    if (markDenied && !completed && cleanKey !== 'sample') {
      const { nextGen, savedLocal } = recordLocalDenialFallback(bucketKey, [cleanKey], true);
      recordPurgeEpochs(activeScope, [cleanKey], nextGen, null, false);
      if (!savedLocal) disableOfflineCacheAndWipeMember(bucketKey, activeScope, idb);
    }
    return removed;
  } finally {
    if (markDenied) inFlightClosetPurges.delete(inFlightEntry);
  }
}

/**
 * Adds one revoked/missing closet key to the denied list without ever allowing any
 * other denied closet, and deletes rows for that closet plus mixed/unscoped rows.
 * Raises generation and merges denials atomically inside one IndexedDB readwrite transaction.
 */
export async function purgeDeniedClosetOfflineCache(closetKey: string): Promise<number> {
  const cleanKey = String(closetKey || '').trim();
  if (!cleanKey || cleanKey === 'all' || cleanKey === 'sample') return 0;
  const activeScope = getOfflineUserScope();
  const bucketKey = resolveLostClosetBucketKey(activeScope);
  const matchesCurrentScope = (rowScope: string | undefined): boolean =>
    (rowScope || 'default') === activeScope;
  const tentativeEpoch = readQuickGen(bucketKey) + 1;
  const inFlightEntry = {
    scope: activeScope,
    epoch: tentativeEpoch,
    validSet: new Set<string>(),
    denyClosetKey: cleanKey,
  };
  inFlightClosetPurges.add(inFlightEntry);

  const shouldDeleteKey = (cacheKey: string): boolean =>
    isCacheKeyForCloset(cacheKey, cleanKey) || isMixedOrUnscopedClosetCacheKey(cacheKey);

  // Write the denial hint immediately so concurrent reads block it before IDB finishes.
  clearConfirmedClosetMembership(cleanKey, bucketKey);
  recordLocalDenialHint(bucketKey, [cleanKey], true);

  try {
    const idb = await openOfflineDb();
    if (!idb) {
      let removed = 0;
      for (const [k, row] of memoryCacheStore.entries()) {
        if (!matchesCurrentScope(row.userScope)) continue;
        if (!shouldDeleteKey(k)) continue;
        memoryCacheStore.delete(k);
        removed += 1;
      }
      if (typeof indexedDB === 'undefined') {
        const nextGen = closetAccessGeneration.bump(bucketKey);
        const current = readLostClosetsState(bucketKey);
        const nextKeys = new Set<string>(current.keys);
        nextKeys.add(cleanKey);
        persistLostClosetsState(bucketKey, { keys: nextKeys, blockMixedAndUnscoped: false });
        recordPurgeEpochs(activeScope, [cleanKey], nextGen, null, true);
      } else {
        const { nextGen, savedLocal } = recordLocalDenialFallback(bucketKey, [cleanKey], true);
        recordPurgeEpochs(activeScope, [cleanKey], nextGen, null, true);
        if (!savedLocal) {
          disableOfflineCacheAndWipeMember(bucketKey, activeScope, null);
        }
      }
      return removed;
    }

    const metaKey = buildLostClosetsMetaKey(bucketKey);
    let completed = false;
    let committedGen = tentativeEpoch;
    let committedState: LostClosetsState = {
      keys: new Set<string>([cleanKey]),
      blockMixedAndUnscoped: false,
    };
    const removed = hasObjectStore(idb, STORE_CACHE)
      ? await withIdbTimeout<number>((finish) => {
          let count = 0;
          const tx = idb.transaction(STORE_CACHE, 'readwrite');
          const store = tx.objectStore(STORE_CACHE);
          const req = store.getAll();
          req.onsuccess = () => {
            try {
              const rows = (Array.isArray(req.result) ? req.result : []) as CacheRow[];
              const metaRow = rows.find((row) => String(row.key || '') === metaKey);
              const stored = parseClosetMetaRow(metaRow);
              const localQuick = readLostClosetsState(bucketKey);
              committedGen = Math.max(stored.generation, readQuickGen(bucketKey)) + 1;
              for (const row of rows) {
                const k = String(row.key || '');
                if (isSystemCacheKey(k)) continue;
                if (!matchesCurrentScope(row.userScope)) continue;
                if (!shouldDeleteKey(k)) continue;
                store.delete(k);
                count += 1;
              }
              const nextKeys = new Set<string>([...stored.state.keys, ...localQuick.keys, cleanKey]);
              committedState = {
                keys: nextKeys,
                blockMixedAndUnscoped: false,
              };
              // Keep localStorage blocked until tx.oncomplete confirms the IDB commit.
              store.put(buildLostClosetsMetaRow(bucketKey, committedState, committedGen));
            } catch {
              finish(0);
            }
          };
          req.onerror = () => finish(0);
          tx.oncomplete = () => {
            completed = true;
            recordPurgeEpochs(activeScope, [cleanKey], committedGen, null, true);
            syncLostClosetsQuickCopy(bucketKey, committedState, committedGen, {
              preserveLocalDenials: true,
            });
            finish(count);
          };
          tx.onerror = () => finish(0);
          tx.onabort = () => finish(0);
        }, 0)
      : 0;
    if (!completed) {
      const { nextGen, savedLocal } = recordLocalDenialFallback(bucketKey, [cleanKey], true);
      recordPurgeEpochs(activeScope, [cleanKey], nextGen, null, true);
      if (!savedLocal) {
        disableOfflineCacheAndWipeMember(bucketKey, activeScope, idb);
      }
    }
    return removed;
  } finally {
    inFlightClosetPurges.delete(inFlightEntry);
  }
}

/**
 * Compares every closet key present in the active scope's offline cache (plus the
 * last known overview list) against a fresh valid closet list using the IndexedDB
 * meta row as the single source of truth. Denials are lifted inside the same
 * readwrite transaction only when `options.expectedGeneration` is provided and still
 * matches the stored generation; a missing `expectedGeneration` lifts nothing.
 */
export async function purgeLostClosetsOfflineCache(
  validClosetKeys: Iterable<string>,
  lastKnownClosetKeys: Iterable<string> = [],
  options?: { expectedGeneration?: number },
  onResult?: (status: LostClosetsPurgeStatus) => void
): Promise<{ removedCount: number; lostClosetKeys: string[] }> {
  const validSet = new Set<string>();
  for (const raw of validClosetKeys) {
    const clean = String(raw || '').trim();
    if (clean) validSet.add(clean);
  }
  const activeScope = getOfflineUserScope();
  const bucketKey = resolveLostClosetBucketKey(activeScope);
  const expectedGeneration = options?.expectedGeneration;
  const hasExpectedGen = isValidClosetGeneration(expectedGeneration);
  const matchesCurrentScope = (rowScope: string | undefined): boolean =>
    (rowScope || 'default') === activeScope;
  const lastKnownList = Array.from(lastKnownClosetKeys);
  const localBefore = readLostClosetsState(bucketKey);
  const hadBlockedMixedBefore = localBefore.blockMixedAndUnscoped;
  const tentativeEpoch = readQuickGen(bucketKey) + 1;
  const inFlightEntry = { scope: activeScope, epoch: tentativeEpoch, validSet };
  inFlightClosetPurges.add(inFlightEntry);

  const computeLostKeys = (
    cacheKeys: Iterable<string>,
    storedKeys: Iterable<string>,
    localKeys: Iterable<string>
  ): string[] => {
    const known: string[] = [...lastKnownList, ...storedKeys, ...localKeys];
    for (const k of cacheKeys) {
      const closetKey = extractClosetKeyFromCacheKey(k);
      if (closetKey) known.push(closetKey);
    }
    return findLostClosetKeys(known, validSet);
  };

  const shouldDeleteKey = (
    cacheKey: string,
    lostSet: Set<string>,
    deleteMixedAnyway: boolean
  ): boolean => {
    if (lostSet.size === 0 && !deleteMixedAnyway) return false;
    if (isMixedOrUnscopedClosetCacheKey(cacheKey)) return true;
    for (const lostKey of lostSet) {
      if (isCacheKeyForCloset(cacheKey, lostKey)) return true;
    }
    return false;
  };

  const initialLostKeys = findLostClosetKeys(
    [...lastKnownList, ...localBefore.keys],
    validSet
  );
  // Skip the speculative local hint when expectedGeneration must be verified in IDB first.
  if (initialLostKeys.length > 0 && !hasExpectedGen) {
    recordLocalDenialHint(bucketKey, initialLostKeys, true);
  }

  try {
    const idb = await openOfflineDb();
    if (!idb) {
      const scopedKeys: string[] = [];
      for (const [k, row] of memoryCacheStore.entries()) {
        if (matchesCurrentScope(row.userScope)) scopedKeys.push(k);
      }
      const lostClosetKeys = computeLostKeys(scopedKeys, [], localBefore.keys);
      if (typeof indexedDB === 'undefined') {
        const currentQuickGen = readQuickGen(bucketKey);
        if (hasExpectedGen && expectedGeneration !== currentQuickGen) {
          onResult?.({ confirmed: false, skippedStale: true });
          return { removedCount: 0, lostClosetKeys: [] };
        }
        const canLift = hasExpectedGen && expectedGeneration === currentQuickGen;
        const nextKeys = new Set<string>(localBefore.keys);
        if (canLift) {
          for (const validKey of validSet) nextKeys.delete(validKey);
        }
        for (const lostKey of lostClosetKeys) {
          if (lostKey && lostKey !== 'all' && lostKey !== 'sample') nextKeys.add(lostKey);
        }
        const nextBlockMixed = canLift ? false : hadBlockedMixedBefore;
        const changed =
          lostClosetKeys.length > 0 ||
          !areSetsEqual(nextKeys, localBefore.keys) ||
          nextBlockMixed !== hadBlockedMixedBefore;
        if (changed) {
          const nextGen = closetAccessGeneration.bump(bucketKey);
          const saved = persistLostClosetsState(bucketKey, {
            keys: nextKeys,
            blockMixedAndUnscoped: nextBlockMixed,
          });
          if (saved) {
            writeClosetSyncMarker(bucketKey, nextKeys.size === 0 && !nextBlockMixed);
          }
          clearConfirmedClosetsAfterCleanUp(bucketKey, lostClosetKeys, validSet, canLift, nextGen);
          recordPurgeEpochs(
            activeScope,
            lostClosetKeys,
            nextGen,
            validSet,
            lostClosetKeys.length > 0 || hadBlockedMixedBefore
          );
          onResult?.({ confirmed: true, skippedStale: false, committedGeneration: nextGen });
        } else {
          onResult?.({ confirmed: true, skippedStale: false });
        }
        if (lostClosetKeys.length === 0 && !hadBlockedMixedBefore) {
          return { removedCount: 0, lostClosetKeys: [] };
        }
        const lostSet = new Set(lostClosetKeys);
        let removedCount = 0;
        for (const k of scopedKeys) {
          if (!shouldDeleteKey(k, lostSet, hadBlockedMixedBefore)) continue;
          memoryCacheStore.delete(k);
          removedCount += 1;
        }
        return { removedCount, lostClosetKeys };
      }

      // IndexedDB exists but could not be opened: keep denials and mixed/unscoped blocked.
      let removedCount = 0;
      if (lostClosetKeys.length > 0 || hadBlockedMixedBefore) {
        const { nextGen, savedLocal } = recordLocalDenialFallback(
          bucketKey,
          lostClosetKeys,
          true
        );
        recordPurgeEpochs(activeScope, lostClosetKeys, nextGen, validSet, true);
        if (!savedLocal) {
          disableOfflineCacheAndWipeMember(bucketKey, activeScope, null);
          onResult?.({ confirmed: false, skippedStale: false, committedGeneration: nextGen });
          return { removedCount: 0, lostClosetKeys };
        }
        const lostSet = new Set(lostClosetKeys);
        for (const k of scopedKeys) {
          if (!shouldDeleteKey(k, lostSet, hadBlockedMixedBefore)) continue;
          memoryCacheStore.delete(k);
          removedCount += 1;
        }
        onResult?.({ confirmed: false, skippedStale: false, committedGeneration: nextGen });
      } else {
        onResult?.({ confirmed: false, skippedStale: false });
      }
      return { removedCount, lostClosetKeys };
    }

    const metaKey = buildLostClosetsMetaKey(bucketKey);
    let completed = false;
    let skippedStale = false;
    let didWriteMeta = false;
    let finalLostKeys = initialLostKeys;
    let committedGen = tentativeEpoch;
    let committedState: LostClosetsState = {
      keys: new Set<string>(localBefore.keys),
      blockMixedAndUnscoped: hadBlockedMixedBefore,
    };
    let staleCopyState: LostClosetsState | null = null;
    let staleCopyGen = 0;

    const result = hasObjectStore(idb, STORE_CACHE)
      ? await withIdbTimeout<{ removedCount: number; lostClosetKeys: string[] }>(
          (finish) => {
            let removedCount = 0;
            let lostClosetKeys: string[] = [];
            const tx = idb.transaction(STORE_CACHE, 'readwrite');
            const store = tx.objectStore(STORE_CACHE);
            const req = store.getAll();
            req.onsuccess = () => {
              try {
                const rows = (Array.isArray(req.result) ? req.result : []) as CacheRow[];
                const metaRow = rows.find((row) => String(row.key || '') === metaKey);
                const stored = parseClosetMetaRow(metaRow);
                const localQuick = readLostClosetsState(bucketKey);
                const effectiveStoredGen = Math.max(stored.generation, readQuickGen(bucketKey));
                if (hasExpectedGen && expectedGeneration !== effectiveStoredGen) {
                  skippedStale = true;
                  staleCopyGen = stored.generation;
                  staleCopyState = stored.state;
                  return;
                }
                const canLift = hasExpectedGen && expectedGeneration === effectiveStoredGen;
                const scopedRows = rows.filter((row) => {
                  const k = String(row.key || '');
                  return !isSystemCacheKey(k) && matchesCurrentScope(row.userScope);
                });
                lostClosetKeys = computeLostKeys(
                  scopedRows.map((r) => String(r.key || '')),
                  stored.state.keys,
                  localQuick.keys
                );
                finalLostKeys = lostClosetKeys;
                const deleteMixed =
                  lostClosetKeys.length > 0 ||
                  stored.state.blockMixedAndUnscoped ||
                  hadBlockedMixedBefore;
                const lostSet = new Set(lostClosetKeys);
                if (deleteMixed) {
                  for (const row of scopedRows) {
                    const k = String(row.key || '');
                    if (!shouldDeleteKey(k, lostSet, deleteMixed)) continue;
                    store.delete(k);
                    removedCount += 1;
                  }
                }
                const nextKeys = new Set<string>([...stored.state.keys, ...localQuick.keys]);
                if (canLift) {
                  for (const validKey of validSet) {
                    nextKeys.delete(validKey);
                  }
                }
                for (const lostKey of lostClosetKeys) {
                  if (lostKey && lostKey !== 'all' && lostKey !== 'sample') {
                    nextKeys.add(lostKey);
                  }
                }
                const nextBlockMixed = canLift
                  ? false
                  : stored.state.blockMixedAndUnscoped || hadBlockedMixedBefore;
                const changed =
                  lostClosetKeys.length > 0 ||
                  !areSetsEqual(nextKeys, stored.state.keys) ||
                  nextBlockMixed !== stored.state.blockMixedAndUnscoped ||
                  (canLift && !areSetsEqual(nextKeys, localQuick.keys)) ||
                  (canLift && nextBlockMixed !== hadBlockedMixedBefore);
                committedState = {
                  keys: nextKeys,
                  blockMixedAndUnscoped: nextBlockMixed,
                };
                if (changed) {
                  didWriteMeta = true;
                  committedGen = effectiveStoredGen + 1;
                  store.put(buildLostClosetsMetaRow(bucketKey, committedState, committedGen));
                }
              } catch {
                finish({ removedCount: 0, lostClosetKeys: finalLostKeys });
              }
            };
            req.onerror = () => finish({ removedCount: 0, lostClosetKeys: finalLostKeys });
            tx.oncomplete = () => {
              completed = true;
              if (skippedStale) {
                if (staleCopyState && staleCopyGen > 0) {
                  syncLostClosetsQuickCopy(bucketKey, staleCopyState, staleCopyGen);
                }
                onResult?.({ confirmed: false, skippedStale: true });
                finish({ removedCount: 0, lostClosetKeys: [] });
                return;
              }
              if (didWriteMeta) {
                recordPurgeEpochs(
                  activeScope,
                  lostClosetKeys,
                  committedGen,
                  validSet,
                  lostClosetKeys.length > 0 || hadBlockedMixedBefore
                );
                syncLostClosetsQuickCopy(bucketKey, committedState, committedGen, {
                  preserveLocalDenials: !hasExpectedGen,
                });
                clearConfirmedClosetsAfterCleanUp(
                  bucketKey,
                  lostClosetKeys,
                  validSet,
                  hasExpectedGen && !skippedStale,
                  committedGen
                );
                onResult?.({
                  confirmed: true,
                  skippedStale: false,
                  committedGeneration: committedGen,
                });
              } else {
                clearConfirmedClosetsAfterCleanUp(
                  bucketKey,
                  lostClosetKeys,
                  validSet,
                  hasExpectedGen && !skippedStale
                );
                onResult?.({ confirmed: true, skippedStale: false });
              }
              finish({ removedCount, lostClosetKeys });
            };
            tx.onerror = () => finish({ removedCount: 0, lostClosetKeys: finalLostKeys });
            tx.onabort = () => finish({ removedCount: 0, lostClosetKeys: finalLostKeys });
          },
          { removedCount: 0, lostClosetKeys: initialLostKeys }
        )
      : { removedCount: 0, lostClosetKeys: initialLostKeys };
    if (!completed) {
      const { nextGen, savedLocal } = recordLocalDenialFallback(bucketKey, finalLostKeys, true);
      recordPurgeEpochs(activeScope, finalLostKeys, nextGen, validSet, true);
      if (!savedLocal) {
        disableOfflineCacheAndWipeMember(bucketKey, activeScope, idb);
      }
      onResult?.({ confirmed: false, skippedStale: false, committedGeneration: nextGen });
    }
    return result;
  } finally {
    inFlightClosetPurges.delete(inFlightEntry);
  }
}

function matchesTargetClosetQuery(cacheKey: string, targetCloset?: string): boolean {
  if (!targetCloset) return true;
  const qIdx = cacheKey.indexOf('?');
  if (qIdx < 0) return true;
  const params = new URLSearchParams(cacheKey.slice(qIdx + 1));
  const c = params.get('closet');
  if (!c || c === 'all') return true;
  return c === targetCloset;
}

async function listCacheEntriesByPrefix(
  prefix: string,
  isDemo = false,
  targetCloset?: string
): Promise<CacheRow[]> {
  const activeScope = getOfflineUserScope();
  const filterRow = (row: CacheRow): boolean => {
    const k = String(row.key || '');
    if (isDemo) {
      return k.startsWith(`demo:${prefix}`) && matchesTargetClosetQuery(k, targetCloset);
    }
    if (!k.startsWith(prefix)) return false;
    if (
      row.userScope &&
      row.userScope !== 'default' &&
      activeScope !== 'default' &&
      row.userScope !== activeScope
    ) {
      return false;
    }
    return matchesTargetClosetQuery(k, targetCloset);
  };

  const idb = await openOfflineDb();
  if (!idb) {
    return Array.from(memoryCacheStore.values()).filter(filterRow);
  }

  if (!hasObjectStore(idb, STORE_CACHE)) {
    return [];
  }

  return withIdbTimeout<CacheRow[]>((finish) => {
    const tx = idb.transaction(STORE_CACHE, 'readonly');
    const req = tx.objectStore(STORE_CACHE).getAll();
    req.onsuccess = () => {
      try {
        const all = (Array.isArray(req.result) ? req.result : []) as CacheRow[];
        finish(all.filter(filterRow));
      } catch {
        finish([]);
      }
    };
    req.onerror = () => finish([]);
    tx.onerror = () => finish([]);
    tx.onabort = () => finish([]);
  }, []);
}

export function resolveCachePrefixForMutationPath(mutationPath: string): string | null {
  if (mutationPath.startsWith('/garments')) return '/garments';
  if (mutationPath.startsWith('/outfits')) return '/outfits';
  if (mutationPath.startsWith('/calendar')) return '/calendar';
  if (mutationPath.startsWith('/wear-logs')) return '/calendar';
  if (mutationPath.startsWith('/packing-lists')) return '/packing-lists';
  if (mutationPath.startsWith('/shopping')) return '/shopping/history';
  return null;
}

async function invalidateOptimisticCacheForPath(mutationPath: string): Promise<void> {
  const prefix = resolveCachePrefixForMutationPath(mutationPath);
  if (!prefix) return;
  const entries = await listCacheEntriesByPrefix(prefix, false);
  for (const row of entries) {
    await deleteCachedResponseKey(row.key);
  }
}

async function hasQueuedMutationById(
  idb: IDBDatabase,
  mutationId: string
): Promise<boolean> {
  if (!hasObjectStore(idb, STORE_QUEUE)) {
    return false;
  }
  return withIdbTimeout<boolean>((finish) => {
    const tx = idb.transaction(STORE_QUEUE, 'readonly');
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = () => {
      const rows = (Array.isArray(req.result) ? req.result : []) as QueuedMutationRecord[];
      finish(rows.some((r) => r.mutationId === mutationId));
    };
    req.onerror = () => finish(false);
    tx.onerror = () => finish(false);
    tx.onabort = () => finish(false);
  }, false);
}

async function writeQueueRecordToIdb(
  idb: IDBDatabase,
  record: QueuedMutationRecord,
  timeoutMs = IDB_OP_TIMEOUT_MS,
  op: 'add' | 'put' = 'add'
): Promise<void> {
  const outcome = await new Promise<'complete' | OfflineQueueWriteFailureReason>((resolve) => {
    let settled = false;
    const finish = (status: 'complete' | OfflineQueueWriteFailureReason) => {
      if (settled) return;
      settled = true;
      if (timerId !== null) clearTimeout(timerId);
      resolve(status);
    };
    const timerId = timeoutMs > 0 ? setTimeout(() => finish('timeout'), timeoutMs) : null;
    try {
      const tx = idb.transaction(STORE_QUEUE, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE);
      const req = op === 'put' ? store.put(record) : store.add(record);
      req.onerror = () => finish('error');
      tx.oncomplete = () => finish('complete');
      tx.onerror = () => finish('error');
      tx.onabort = () => finish('aborted');
    } catch {
      finish('storage_error');
    }
  });

  if (outcome === 'complete') return;
  if (outcome === 'timeout' && record.mutationId) {
    const committedLate = await hasQueuedMutationById(idb, record.mutationId).catch(() => false);
    if (committedLate) return;
  }
  throw new OfflineQueueWriteError(
    '오프라인 저장소에 변경사항을 기록하지 못했습니다. 저장 공간을 확인한 뒤 다시 시도해 주세요.',
    outcome,
    record.mutationId
  );
}

function isRealDeviceMemberId(memberId: string | undefined): memberId is string {
  return Boolean(memberId && memberId !== GUEST_DEVICE_OWNER_ID);
}

function isQueueRecordEligibleForActiveSession(
  item: QueuedMutationRecord,
  activeScope: string,
  activeMemberId: string,
  getAuthTokenFn?: () => string
): boolean {
  const recordMemberId = readStoredDeviceOwnerId(item.memberId);
  const currentMemberId = readStoredDeviceOwnerId(activeMemberId);
  // 소유자를 알 수 없는 기존 대기열 항목은 보내지 않고 그대로 보관한다.
  if (!recordMemberId || !currentMemberId) return false;
  if (recordMemberId !== currentMemberId) return false;
  if (isRealDeviceMemberId(currentMemberId)) {
    // 같은 회원이 새 토큰으로 다시 로그인해도 대기 중인 변경사항을 계속 보여 주고 전송한다.
    return matchesExpectedDeviceOwner(currentMemberId);
  }
  const storedOwnerId = readStoredDeviceOwnerFallback();
  if (storedOwnerId && storedOwnerId !== GUEST_DEVICE_OWNER_ID) return false;
  const recordScope = String(item.userScope || '').trim() || 'default';
  const currentScope = String(activeScope || '').trim() || 'default';
  if (recordScope !== currentScope) return false;
  if (recordScope === 'default') {
    const currentToken = getAuthTokenFn ? getAuthTokenFn() : readStoredAuthTokenFallback();
    if (currentToken) return false;
  }
  return true;
}

function extractConfirmedLaundryCompletionIds(raw: Record<string, unknown> | null | undefined): Set<string> {
  const confirmed = new Set<string>();
  const list = raw?.completions;
  if (!Array.isArray(list)) return confirmed;
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    if (id && (obj.status === 'saved' || obj.status === 'rejected')) {
      confirmed.add(id);
    }
  }
  return confirmed;
}

async function reconcileLaundryBasketAfterFlush(
  closetOwner: string,
  memberId: string | undefined,
  confirmedIds: Set<string>,
  remoteBasket: Record<string, unknown> | null,
  rawReceipts?: unknown,
  sentCompletions?: Array<Record<string, unknown>>
): Promise<void> {
  if (!closetOwner || !memberId) return;
  try {
    const { reconcileLaundryBasketAfterFlush: applyReconcile } = await import(
      '../services/laundryBasketStore.ts'
    );
    applyReconcile(
      closetOwner,
      memberId,
      confirmedIds,
      remoteBasket,
      rawReceipts,
      sentCompletions
    );
  } catch {
    // Next sync will reconcile from the server
  }
}

function collectQueuedLaundryCompletions(
  body: Record<string, unknown>
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (body.completion && typeof body.completion === 'object' && !Array.isArray(body.completion)) {
    out.push(body.completion as Record<string, unknown>);
  }
  if (Array.isArray(body.completions)) {
    for (const item of body.completions) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        out.push(item as Record<string, unknown>);
      }
    }
  }
  return out;
}

function mergeQueuedLaundryBody(
  prevBody: Record<string, unknown>,
  nextBody: Record<string, unknown>
): Record<string, unknown> {
  const prevWashed =
    prevBody.lastWashedByGarmentId && typeof prevBody.lastWashedByGarmentId === 'object'
      ? (prevBody.lastWashedByGarmentId as Record<string, unknown>)
      : {};
  const nextWashed =
    nextBody.lastWashedByGarmentId && typeof nextBody.lastWashedByGarmentId === 'object'
      ? (nextBody.lastWashedByGarmentId as Record<string, unknown>)
      : {};
  const byId = new Map<string, Record<string, unknown>>();
  for (const comp of [
    ...collectQueuedLaundryCompletions(prevBody),
    ...collectQueuedLaundryCompletions(nextBody),
  ]) {
    const id = typeof comp.id === 'string' ? comp.id.trim() : '';
    if (id && !byId.has(id)) byId.set(id, comp);
  }
  const mergedCompletions = Array.from(byId.values());
  const merged: Record<string, unknown> = {
    ...nextBody,
    lastWashedByGarmentId: { ...prevWashed, ...nextWashed },
    ...(prevBody.baseVersion !== undefined ? { baseVersion: prevBody.baseVersion } : {}),
  };
  delete merged.completion;
  if (mergedCompletions.length > 0) {
    merged.completions = mergedCompletions;
  } else {
    delete merged.completions;
  }
  return merged;
}

async function tryCoalesceLaundryMutation(
  idb: IDBDatabase | null,
  record: QueuedMutationRecord,
  authContext: OfflineAuthContext,
  timeoutMs?: number
): Promise<boolean> {
  if (record.method !== 'PUT' || record.path !== '/laundry-basket') return false;
  const closet = String(record.body?.closet_owner || '').trim();
  const recordMemberId = readStoredDeviceOwnerId(record.memberId);
  if (!closet || !recordMemberId) return false;
  const existing = await readAllQueueRecords(idb);
  assertOfflineAuthContextCurrent(authContext);
  const match = existing.find(
    (item) =>
      item.id !== undefined &&
      item.method === 'PUT' &&
      item.path === '/laundry-basket' &&
      item.userScope === record.userScope &&
      readStoredDeviceOwnerId(item.memberId) === recordMemberId &&
      String(item.body?.closet_owner || '').trim() === closet
  );
  if (!match || match.id === undefined) return false;
  const mergedRecord: QueuedMutationRecord = {
    ...match,
    mutationId: record.mutationId,
    body: mergeQueuedLaundryBody(match.body, record.body),
    createdAt: record.createdAt,
  };
  assertOfflineAuthContextCurrent(authContext);
  if (!idb) {
    memoryQueueStore.set(match.id, mergedRecord);
    return true;
  }
  await writeQueueRecordToIdb(idb, mergedRecord, timeoutMs, 'put');
  return true;
}

export function isOnlineOnlyCalendarRequest(
  path: string,
  method: string | undefined,
  rawBody: unknown
): boolean {
  const upperMethod = String(method || 'GET').toUpperCase();
  const withSlash = String(path || '').startsWith('/') ? String(path || '') : `/${String(path || '')}`;
  const withoutQuery = withSlash.split('?')[0].split('#')[0];
  const pathname = withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, '') : withoutQuery;
  if (upperMethod === 'POST' && pathname === '/calendar') {
    return parseBodyRecord(rawBody).only_if_no_worn_log === true;
  }
  if (upperMethod === 'DELETE' && /^\/calendar\/-?\d+$/.test(pathname)) {
    const body = parseBodyRecord(rawBody);
    return (
      Object.prototype.hasOwnProperty.call(body, 'expect') &&
      body.expect !== undefined &&
      body.expect !== null
    );
  }
  return false;
}

export async function enqueueOfflineMutation(entry: {
  path: string;
  method: string;
  body: Record<string, unknown>;
  tempId?: number;
  mutationId?: string;
  timeoutMs?: number;
  authContext?: OfflineAuthContext;
}): Promise<string> {
  if (isOnlineOnlyCalendarRequest(entry.path, entry.method, entry.body)) {
    throw new Error('연결된 뒤에 기록할 수 있어요.');
  }
  const authContext = entry.authContext ?? captureOfflineAuthContext();
  assertOfflineAuthContextCurrent(authContext);
  const mutationId =
    typeof entry.mutationId === 'string' && entry.mutationId.trim()
      ? entry.mutationId.trim()
      : generateClientMutationId();
  const record: QueuedMutationRecord = {
    mutationId,
    path: entry.path,
    method: entry.method,
    body: entry.body,
    tempId: entry.tempId,
    retryCount: 0,
    userScope: authContext.userScope,
    memberId: authContext.memberId,
    createdAt: Date.now(),
  };

  const idb = await openOfflineDb();
  assertOfflineAuthContextCurrent(authContext);
  const coalesced = await tryCoalesceLaundryMutation(idb, record, authContext, entry.timeoutMs);
  if (!coalesced) {
    assertOfflineAuthContextCurrent(authContext);
    if (!idb) {
      const assignedId = memoryQueueAutoId;
      memoryQueueAutoId += 1;
      memoryQueueStore.set(assignedId, { ...record, id: assignedId });
    } else {
      await writeQueueRecordToIdb(idb, record, entry.timeoutMs);
    }
  }
  const count = await getQueuedMutationCount();
  const onlineNow = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  notifySyncListeners({ isOnline: onlineNow, queuedCount: count });
  return mutationId;
}

async function readEligibleQueuedRecords(): Promise<QueuedMutationRecord[]> {
  const idb = await openOfflineDb();
  const rows = await readAllQueueRecords(idb);
  const activeScope = getOfflineUserScope();
  const activeMemberId = getCurrentDeviceMemberId();
  return rows.filter((item) =>
    isQueueRecordEligibleForActiveSession(item, activeScope, activeMemberId)
  );
}

export async function getQueuedMutationCount(): Promise<number> {
  return (await readEligibleQueuedRecords()).length;
}

const GARMENT_WEAR_PATH_RE = /^\/garments\/[^/]+\/wear(?:\/|$)/;

function normalizeQueuePath(rawPath: string): string {
  const withSlash = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  return withSlash.split('?')[0].split('#')[0];
}

function getFirstPathSegment(pathname: string): string {
  const match = /^\/([^/]+)/.exec(pathname);
  return match ? `/${match[1]}` : '';
}

function matchesPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function doesMutationAffectGetPath(mutationPath: string, getPathname: string): boolean {
  const recordPathname = normalizeQueuePath(mutationPath);
  const prefix = resolveCachePrefixForMutationPath(recordPathname);
  if (prefix === null) {
    const recordSeg = getFirstPathSegment(recordPathname);
    return Boolean(recordSeg && recordSeg === getFirstPathSegment(getPathname));
  }
  if (matchesPathPrefix(getPathname, prefix)) return true;
  if (
    GARMENT_WEAR_PATH_RE.test(recordPathname) ||
    recordPathname.startsWith('/calendar') ||
    recordPathname.startsWith('/wear-logs')
  ) {
    return matchesPathPrefix(getPathname, '/garments') || matchesPathPrefix(getPathname, '/calendar');
  }
  return false;
}

export async function hasQueuedMutationAffectingPath(getPath: string): Promise<boolean> {
  const getPathname = normalizeQueuePath(getPath);
  const eligible = await readEligibleQueuedRecords();
  return eligible.some((item) => doesMutationAffectGetPath(item.path, getPathname));
}

function rewritePathWithIdMap(path: string, idMap: Map<number, number>): string {
  if (idMap.size === 0) return path;
  let nextPath = path;
  for (const [tempId, realId] of idMap.entries()) {
    const token = `/${tempId}`;
    if (nextPath.endsWith(token)) {
      nextPath = `${nextPath.slice(0, -token.length)}/${realId}`;
    } else if (nextPath.includes(`${token}/`)) {
      nextPath = nextPath.replace(`${token}/`, `/${realId}/`);
    }
  }
  return nextPath;
}

function rewriteBodyWithIdMap(
  body: Record<string, unknown> | undefined,
  idMap: Map<number, number>
): Record<string, unknown> | undefined {
  if (!body || idMap.size === 0) return body;
  const cloned: Record<string, unknown> = { ...body };
  if (Array.isArray(cloned.item_ids)) {
    cloned.item_ids = cloned.item_ids.map((rawId) => {
      const n = Number(rawId);
      const mapped = idMap.get(n);
      return mapped !== undefined ? mapped : rawId;
    });
  }
  if (cloned.outfit_id !== undefined && cloned.outfit_id !== null) {
    const oid = Number(cloned.outfit_id);
    const mapped = idMap.get(oid);
    if (mapped !== undefined) {
      cloned.outfit_id = mapped;
    }
  }
  if (cloned.checkId !== undefined && cloned.checkId !== null) {
    const cid = Number(cloned.checkId);
    const mapped = idMap.get(cid);
    if (mapped !== undefined) {
      cloned.checkId = mapped;
    }
  }
  return cloned;
}

function extractCreatedServerId(res: Record<string, unknown> | null | undefined): number | null {
  if (!res || typeof res !== 'object') return null;
  const garment = res.garment as { id?: number } | undefined;
  if (garment && Number.isFinite(Number(garment.id))) return Number(garment.id);
  const list = res.list as { id?: number } | undefined;
  if (list && Number.isFinite(Number(list.id))) return Number(list.id);
  if (Number.isFinite(Number(res.id))) return Number(res.id);
  return null;
}

async function appendDeadLetterMutation(
  item: QueuedMutationRecord,
  status: number,
  errorMessage: string,
  errorCode = ''
): Promise<void> {
  const existing = await readCachedResponse<{ items?: unknown[] }>(DEAD_LETTER_KEY);
  const prevItems = Array.isArray(existing?.items) ? existing.items : [];
  const nextItems = [
    ...prevItems.slice(-49),
    {
      path: item.path,
      method: item.method,
      createdAt: item.createdAt,
      failedAt: Date.now(),
      status,
      retryCount: item.retryCount ?? 0,
      error: errorMessage,
      ...(errorCode ? { code: errorCode } : {}),
    },
  ];
  await writeCachedResponse(DEAD_LETTER_KEY, { items: nextItems });
}

function isCalendarMutationPath(path: string): boolean {
  const pathname = String(path || '').split('?')[0].split('#')[0];
  return pathname === '/calendar' || pathname.startsWith('/calendar/');
}

function readStoredLangForSync(): 'ko' | 'en' {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem('ainventory_lang') === 'en') {
      return 'en';
    }
  } catch {
    // ignore storage read error
  }
  return 'ko';
}

function resolveDeadLetterStatusMessage(
  resolvedPath: string,
  status: number,
  errorCode: string,
  errorMessage: string
): string {
  const isEn = readStoredLangForSync() === 'en';
  if (isCalendarMutationPath(resolvedPath)) {
    if (
      status === 400 &&
      (errorCode === 'WISHLIST' || errorMessage.includes('사고 싶은 옷'))
    ) {
      return isEn
        ? 'Removed an outdated offline calendar entry because it included a wishlist item.'
        : '위시리스트 옷이 포함된 이전 캘린더 기록은 저장할 수 없어 대기열에서 정리했습니다.';
    }
    if (status === 403) {
      if (errorCode === 'CLOSET_ACCESS_REVOKED') {
        return isEn
          ? 'Removed a queued calendar entry because your access to this shared closet changed.'
          : '공유 옷장 권한이 바뀌어 저장하지 못한 캘린더 기록을 대기열에서 정리했습니다.';
      }
      if (errorMessage.includes('다른 사용자의 옷')) {
        return isEn
          ? "Removed an outdated offline calendar entry because it included someone else's garment."
          : '다른 사용자의 옷이 포함된 이전 캘린더 기록은 저장할 수 없어 대기열에서 정리했습니다.';
      }
      return isEn
        ? 'Removed an outdated offline calendar entry due to permission limits.'
        : '권한이 없어 저장할 수 없는 이전 캘린더 기록을 대기열에서 정리했습니다.';
    }
  }
  return isEn
    ? 'Some offline changes could not sync and were restored to server state.'
    : '일부 오프라인 변경사항을 동기화하지 못해 서버 상태로 복구했습니다.';
}

async function deleteQueueRecord(idb: IDBDatabase | null, recordId: number): Promise<void> {
  if (!idb) {
    memoryQueueStore.delete(recordId);
    return;
  }
  if (!hasObjectStore(idb, STORE_QUEUE)) {
    return;
  }
  await withIdbTimeout<void>((finish) => {
    const tx = idb.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(recordId);
    tx.oncomplete = () => finish();
    tx.onerror = () => finish();
    tx.onabort = () => finish();
  }, undefined);
}

async function putQueueRecord(idb: IDBDatabase | null, record: QueuedMutationRecord): Promise<void> {
  if (!idb) {
    if (record.id !== undefined) {
      memoryQueueStore.set(record.id, record);
    }
    return;
  }
  if (!hasObjectStore(idb, STORE_QUEUE)) {
    return;
  }
  await withIdbTimeout<void>((finish) => {
    const tx = idb.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(record);
    tx.oncomplete = () => finish();
    tx.onerror = () => finish();
    tx.onabort = () => finish();
  }, undefined);
}

let activeFlushPromise: Promise<number> | null = null;
let purgeGeneration = 0;
const MAX_FLUSH_DRAIN_PASSES = 5;

export function isOfflineSyncInFlight(): boolean {
  return activeFlushPromise !== null;
}

export async function waitForOfflineSyncSettled(): Promise<void> {
  while (activeFlushPromise) {
    const current = activeFlushPromise;
    try {
      await current;
    } catch {
      // Flush errors are surfaced by the initiating caller
    }
    if (activeFlushPromise === current) break;
  }
}

async function readAllQueueRecords(idb: IDBDatabase | null): Promise<QueuedMutationRecord[]> {
  if (!idb) {
    return Array.from(memoryQueueStore.values()).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  }
  if (!hasObjectStore(idb, STORE_QUEUE)) {
    return [];
  }
  const rows = await withIdbTimeout<QueuedMutationRecord[]>((finish) => {
    const tx = idb.transaction(STORE_QUEUE, 'readonly');
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = () => {
      try {
        finish((Array.isArray(req.result) ? req.result : []) as QueuedMutationRecord[]);
      } catch {
        finish([]);
      }
    };
    req.onerror = () => finish([]);
    tx.onerror = () => finish([]);
    tx.onabort = () => finish([]);
  }, []);
  return rows.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
}

async function persistRemainingIdRewrites(
  idb: IDBDatabase | null,
  items: QueuedMutationRecord[],
  afterId: number,
  idMap: Map<number, number>
): Promise<void> {
  if (idMap.size === 0) return;
  for (const pendingItem of items) {
    if (pendingItem.id === undefined || pendingItem.id <= afterId) continue;
    const nextPath = rewritePathWithIdMap(pendingItem.path, idMap);
    const nextBody = rewriteBodyWithIdMap(pendingItem.body, idMap) || pendingItem.body;
    if (nextPath !== pendingItem.path || nextBody !== pendingItem.body) {
      await putQueueRecord(idb, { ...pendingItem, path: nextPath, body: nextBody });
    }
  }
}

async function handleFlushItemError(
  idb: IDBDatabase | null,
  item: QueuedMutationRecord,
  items: QueuedMutationRecord[],
  resolvedPath: string,
  resolvedBody: Record<string, unknown> | undefined,
  idMap: Map<number, number>,
  err: unknown,
  gen: number
): Promise<'dead_lettered' | 'retry_later' | 'aborted'> {
  if (gen !== purgeGeneration) return 'aborted';
  const status = Number((err as { status?: number })?.status || 0);
  const errorCode = String((err as { data?: { code?: string }; code?: string })?.data?.code || (err as { code?: string })?.code || '');
  const isIdempotencyInProgress = status === 409 && errorCode === 'IDEMPOTENCY_IN_PROGRESS';
  const isBackendUnavailable = Boolean(
    (err as { isBackendUnavailable?: boolean })?.isBackendUnavailable
  );
  const isPermanentClientError =
    !isBackendUnavailable &&
    !isIdempotencyInProgress &&
    status >= 400 &&
    status < 500 &&
    status !== 401 &&
    status !== 408 &&
    status !== 429;
  const nextRetryCount = isIdempotencyInProgress ? (item.retryCount ?? 0) : (item.retryCount ?? 0) + 1;
  const exceededRetryCap =
    !isBackendUnavailable &&
    !isIdempotencyInProgress &&
    status !== 401 &&
    nextRetryCount >= MAX_MUTATION_RETRIES;

  if ((isPermanentClientError || exceededRetryCap) && item.id !== undefined) {
    const message = err instanceof Error ? err.message : String(err);
    await appendDeadLetterMutation(
      { ...item, retryCount: nextRetryCount },
      status,
      message,
      errorCode
    );
    if (gen !== purgeGeneration) return 'aborted';
    await deleteQueueRecord(idb, item.id);
    await invalidateOptimisticCacheForPath(resolvedPath);
    emitStatusCapsule({
      icon: 'alert',
      haptic: 'warning',
      message: resolveDeadLetterStatusMessage(resolvedPath, status, errorCode, message),
    });
    return 'dead_lettered';
  }

  if (gen !== purgeGeneration) return 'aborted';
  if (item.id !== undefined) {
    await putQueueRecord(idb, {
      ...item,
      path: resolvedPath,
      body: resolvedBody || item.body,
      retryCount: nextRetryCount,
    });
  }
  await persistRemainingIdRewrites(idb, items, item.id ?? 0, idMap);
  return 'retry_later';
}

function buildFlushSendPayload(
  item: QueuedMutationRecord,
  resolvedBody: Record<string, unknown> | undefined
): OfflineSendOptions {
  const mutationId = item.mutationId;
  const bodyObj =
    resolvedBody && mutationId && !resolvedBody.client_mutation_id
      ? { ...resolvedBody, client_mutation_id: mutationId }
      : resolvedBody;
  return {
    method: item.method,
    body: bodyObj ? JSON.stringify(bodyObj) : undefined,
    ...(mutationId ? { headers: { 'X-Idempotency-Key': mutationId } } : {}),
  };
}

const SERVER_ONLY_DEAD_LETTER_CODE = 'SERVER_ONLY_LEGACY_QUEUE';

function isLegacyServerOnlyMutationPath(path: string, method: string): boolean {
  const upperMethod = String(method || '').toUpperCase();
  if (upperMethod === 'GET' || upperMethod === 'HEAD') return false;
  const withSlash = path.startsWith('/') ? path : `/${path}`;
  const withoutQuery = withSlash.split('?')[0].split('#')[0];
  const pathname = withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, '') : withoutQuery;
  if (
    pathname === '/notifications/push/subscribe' ||
    pathname === '/notifications/prefs' ||
    pathname === '/garments/import-samples' ||
    pathname === '/auth/password' ||
    pathname === '/auth/cbt-upgrade-premium'
  ) {
    return true;
  }
  if (pathname === '/auth/account' || pathname.startsWith('/auth/providers/')) {
    return upperMethod === 'DELETE';
  }
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/authenticity' ||
    pathname.startsWith('/authenticity/') ||
    pathname === '/closets' ||
    pathname.startsWith('/closets/')
  );
}

function getLegacyServerOnlyDeadLetterMessage(): string {
  return readStoredLangForSync() === 'en'
    ? 'An older offline request that now requires a live server connection was not sent and was moved to the dead letter list.'
    : '이제 연결된 상태에서만 처리할 수 있는 이전 대기 요청이라 보내지 않고 정리했어요.';
}

async function runFlushQueuePass(
  sendFn: OfflineSendFn,
  options: FlushQueueOptions
): Promise<number> {
  const gen = purgeGeneration;
  const flushAuthContext = captureOfflineAuthContext(
    options.getAuthTokenFn ? { getAuthTokenFn: options.getAuthTokenFn } : undefined
  );
  const isFlushContextCurrent = (): boolean =>
    gen === purgeGeneration &&
    isOfflineAuthContextCurrent(flushAuthContext) &&
    (options.isAuthContextValidFn ? options.isAuthContextValidFn(flushAuthContext) : true);
  const idb = await openOfflineDb();
  if (!isFlushContextCurrent()) return 0;
  let flushed = 0;
  let deadLettered = 0;
  const idMap = new Map<number, number>();
  const deferredIds = new Set<number>();

  for (let pass = 0; pass < MAX_FLUSH_DRAIN_PASSES; pass += 1) {
    if (!isFlushContextCurrent()) return flushed;
    if (options.isOfflineFn?.()) break;
    const items = await readAllQueueRecords(idb);
    if (!isFlushContextCurrent()) return flushed;
    const liveScope = getOfflineUserScope();
    const liveMemberId = getCurrentDeviceMemberId();
    const eligible = items.filter(
      (item) =>
        !(item.id !== undefined && deferredIds.has(item.id)) &&
        isQueueRecordEligibleForActiveSession(
          item,
          liveScope,
          liveMemberId,
          flushAuthContext.getAuthTokenFn
        )
    );
    if (eligible.length === 0) break;

    let hitRetryableError = false;
    for (const item of eligible) {
      if (!isFlushContextCurrent()) return flushed;
      if (
        !isQueueRecordEligibleForActiveSession(
          item,
          getOfflineUserScope(),
          getCurrentDeviceMemberId(),
          flushAuthContext.getAuthTokenFn
        )
      ) {
        return flushed;
      }
      const resolvedPath = rewritePathWithIdMap(item.path, idMap);
      const resolvedBody = rewriteBodyWithIdMap(item.body, idMap);
      if (
        isLegacyServerOnlyMutationPath(resolvedPath, item.method) ||
        options.isServerOnlyMutationFn?.(resolvedPath, item.method)
      ) {
        const reason = getLegacyServerOnlyDeadLetterMessage();
        await appendDeadLetterMutation(item, 0, reason, SERVER_ONLY_DEAD_LETTER_CODE);
        if (!isFlushContextCurrent()) return flushed;
        if (item.id !== undefined) await deleteQueueRecord(idb, item.id);
        deadLettered += 1;
        emitStatusCapsule({
          icon: 'alert',
          haptic: 'warning',
          message: reason,
        });
        continue;
      }
      if (item.method === 'PUT' && item.path === '/laundry-basket') {
        const sentCloset = String((resolvedBody || item.body)?.closet_owner || '').trim();
        const sentCompletions = collectQueuedLaundryCompletions(resolvedBody || item.body);
        if (!sentCloset && sentCompletions.length > 0) {
          if (item.id !== undefined) deferredIds.add(item.id);
          continue;
        }
      }
      try {
        const response = await sendFn(resolvedPath, buildFlushSendPayload(item, resolvedBody));
        if (!isFlushContextCurrent()) return flushed;
        if (item.method === 'PUT' && item.path === '/laundry-basket') {
          const sentCompletions = collectQueuedLaundryCompletions(resolvedBody || item.body);
          const confirmedIds = extractConfirmedLaundryCompletionIds(response);
          const remainingCompletions = sentCompletions.filter((comp) => {
            const cid = typeof comp.id === 'string' ? comp.id.trim() : '';
            return Boolean(cid) && !confirmedIds.has(cid);
          });
          const closetOwner = String((resolvedBody || item.body)?.closet_owner || '').trim();
          const responseBasket =
            response?.basket && typeof response.basket === 'object'
              ? (response.basket as Record<string, unknown>)
              : null;
          if (closetOwner && (confirmedIds.size > 0 || responseBasket)) {
            await reconcileLaundryBasketAfterFlush(
              closetOwner,
              item.memberId,
              confirmedIds,
              responseBasket,
              response?.completions,
              sentCompletions
            );
            if (!isFlushContextCurrent()) return flushed;
          }
          if (remainingCompletions.length > 0 && item.id !== undefined) {
            const nextBody: Record<string, unknown> = {
              ...(resolvedBody || item.body),
              completions: remainingCompletions,
              ...(responseBasket?.version !== undefined
                ? { baseVersion: responseBasket.version }
                : {}),
            };
            delete nextBody.completion;
            await putQueueRecord(idb, {
              ...item,
              body: nextBody,
            });
            deferredIds.add(item.id);
            continue;
          }
        }
        const serverId = extractCreatedServerId(response);
        if (item.tempId !== undefined && serverId !== null) idMap.set(Number(item.tempId), serverId);
        if (item.id !== undefined) await deleteQueueRecord(idb, item.id);
        flushed += 1;
      } catch (err) {
        if (!isFlushContextCurrent()) return flushed;
        const outcome = await handleFlushItemError(
          idb,
          item,
          eligible,
          resolvedPath,
          resolvedBody,
          idMap,
          err,
          gen
        );
        if (outcome === 'aborted') return flushed;
        if (outcome === 'dead_lettered') {
          deadLettered += 1;
          continue;
        }
        if (item.id !== undefined) deferredIds.add(item.id);
        hitRetryableError = true;
        break;
      }
    }
    if (hitRetryableError) break;
  }

  if (!isFlushContextCurrent()) return flushed;
  const remaining = await getQueuedMutationCount();
  if (!isFlushContextCurrent()) return flushed;
  notifySyncListeners({
    isOnline: !(options.isOfflineFn?.() ?? false),
    queuedCount: remaining,
    flushed,
    ...(deadLettered > 0 ? { deadLettered } : {}),
  });
  return flushed;
}

export function flushOfflineQueue(
  sendFn: OfflineSendFn,
  options: FlushQueueOptions = {}
): Promise<number> {
  const isOffline = options.isOfflineFn ? options.isOfflineFn() : false;
  if (isOffline) return Promise.resolve(0);
  if (activeFlushPromise) return activeFlushPromise;

  const job = runFlushQueuePass(sendFn, options).finally(() => {
    if (activeFlushPromise === job) {
      activeFlushPromise = null;
    }
  });
  activeFlushPromise = job;
  return job;
}

let tempIdSeq = 1;

function nextTempNegativeId(): number {
  tempIdSeq = (tempIdSeq + 1) % 1000;
  return -(Math.floor(Date.now() % 100000000) * 1000 + tempIdSeq);
}

function parseBodyRecord(rawBody: unknown): Record<string, unknown> {
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (rawBody && typeof rawBody === 'object') {
    return rawBody as Record<string, unknown>;
  }
  return {};
}

function findCachedCalendarLog(
  entries: CacheRow[],
  logId: number
): Record<string, unknown> | null {
  for (const row of entries) {
    const logs = Array.isArray(row.data?.logs)
      ? (row.data.logs as Array<Record<string, unknown>>)
      : [];
    const match = logs.find((l) => Number(l.id) === logId);
    if (match) return match;
  }
  return null;
}

/** An opened month keeps only its own days (`from`, `to` in its address); the plain list takes every day. */
export function calendarCacheCoversDate(cacheKey: string, date: string): boolean {
  const query = new URLSearchParams(cacheKey.split('?')[1] || '');
  const from = query.get('from');
  const to = query.get('to');
  return (!from || date >= from) && (!to || date <= to);
}

/** The closet's total as a kept answer for exactly this closet states it; empty when none does. */
function knownCalendarTotal(entries: CacheRow[], closet: string): { totalCount?: number } {
  for (const row of entries) {
    if (new URLSearchParams(row.key.split('?')[1] || '').get('closet') !== closet) continue;
    const total = row.data?.totalCount;
    if (typeof total === 'number' && Number.isInteger(total)) return { totalCount: total };
  }
  return {};
}

/** Keeps the closet's total of calendar records in step with a change made while offline. */
export function withCalendarTotalChange(
  data: Record<string, unknown> | null | undefined,
  change: number
): Record<string, unknown> {
  const total = data?.totalCount;
  if (typeof total !== 'number' || !Number.isInteger(total)) return { ...data };
  return { ...data, totalCount: Math.max(0, total + change) };
}

/**
 * Optimistically updates local IndexedDB cache when offline or in Guest Sample Demo mode
 * so wardrobe browsing, garment registration/edits/deletes, outfit creation, calendar OOTD,
 * shopping decisions, and packing toggles work seamlessly offline!
 */
export async function applyOptimisticLocalMutation(
  path: string,
  method: string,
  rawBody: unknown,
  shouldQueue = true,
  mutationId?: string,
  authContext?: OfflineAuthContext
): Promise<Record<string, unknown>> {
  const expectedAuth = authContext ?? captureOfflineAuthContext();
  const ensureAuthCurrent = (): void => {
    if (shouldQueue || authContext) {
      assertOfflineAuthContextCurrent(expectedAuth);
    }
  };
  const writeOptimisticCache = async (key: string, data: unknown): Promise<void> => {
    ensureAuthCurrent();
    await writeCachedResponse(key, data, {
      ...(shouldQueue || authContext ? { authContext: expectedAuth } : {}),
      preserveServerFreshness: true,
    });
  };
  ensureAuthCurrent();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const calPathname = normalizedPath.split('?')[0];
  if (/^\/garments\/[^/?#]+\/life(?:[/?#]|$)/i.test(normalizedPath)) {
    throw new Error('연결된 뒤에 기록할 수 있어요.');
  }
  const upperMethod = String(method || 'POST').toUpperCase();
  const body = parseBodyRecord(rawBody);
  if (isOnlineOnlyCalendarRequest(path, upperMethod, body)) {
    throw new Error('연결된 뒤에 기록할 수 있어요.');
  }
  if (shouldQueue && isOnlineOnlyGarmentPhotoPatch(path, upperMethod, body)) {
    throw new Error(ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE);
  }
  const isDemo = !shouldQueue;
  const localToday = getLocalTodayIso();
  if (path === '/garments' && upperMethod === 'POST') {
    if (!String(body.category ?? '').trim()) {
      throw new Error('카테고리를 선택해 주세요.');
    }
  }
  if (calPathname === '/calendar' && upperMethod === 'POST') {
    const rawWornDate =
      body.worn_date !== undefined && body.worn_date !== null
        ? String(body.worn_date).trim()
        : '';
    if (rawWornDate !== '' && !isValidIsoCalendarDate(rawWornDate)) {
      throw new Error(INVALID_DATE_ERROR_KO);
    }
    const wornDate = rawWornDate || localToday;
    const resolvedStatus =
      body.status === 'planned' || body.status === 'worn'
        ? body.status
        : isFutureCalendarDate(wornDate, localToday)
          ? 'planned'
          : 'worn';
    if (isFutureWornDisallowed(wornDate, resolvedStatus, localToday)) {
      throw new Error(FUTURE_WORN_ERROR_KO);
    }
  }
  if (/^\/calendar\/-?\d+$/.test(calPathname) && upperMethod === 'PATCH') {
    const hasWornDateInput = body.worn_date !== undefined;
    const rawNextWornDate = hasWornDateInput ? String(body.worn_date ?? '').trim() : '';
    if (hasWornDateInput && !isValidIsoCalendarDate(rawNextWornDate)) {
      throw new Error(INVALID_DATE_ERROR_KO);
    }
    const logId = Number(calPathname.split('/')[2]);
    const existingEntries = await listCacheEntriesByPrefix('/calendar', isDemo);
    ensureAuthCurrent();
    const existing = findCachedCalendarLog(existingEntries, logId);
    const prevDate = String(existing?.worn_date || '').slice(0, 10);
    const prevStatus = existing ? String(existing.status || 'worn') : 'planned';
    const nextDate = hasWornDateInput ? rawNextWornDate : prevDate;
    const nextStatus =
      body.status === 'planned' || body.status === 'worn' ? body.status : prevStatus;
    const dateChanged = !existing || (Boolean(prevDate) && nextDate !== prevDate);
    const statusChanged = !existing || nextStatus !== prevStatus;
    if ((dateChanged || statusChanged) && isFutureWornDisallowed(nextDate, nextStatus, localToday)) {
      throw new Error(FUTURE_WORN_ERROR_KO);
    }
  }
  const tempId = upperMethod === 'POST' ? nextTempNegativeId() : undefined;

  ensureAuthCurrent();
  const queueMutation = async (payload: Record<string, unknown>) => {
    if (!shouldQueue) return;
    await enqueueOfflineMutation({
      path,
      method: upperMethod,
      body: payload,
      tempId,
      mutationId,
      authContext: expectedAuth,
    });
    ensureAuthCurrent();
  };
  const creatingPackingList = path === '/packing-lists' && upperMethod === 'POST';
  if (!creatingPackingList) await queueMutation(body);

  const cachePrefixKey = (subPath: string) => (isDemo ? `demo:${subPath}` : subPath);

  // 1. POST /garments
  if (path === '/garments' && upperMethod === 'POST') {
    const id = tempId!;
    const category = String(body.category ?? '').trim();
    const subcategory = String(body.subcategory ?? '').trim();
    const spec = resolveManifestSlotAndGlb(category, subcategory);
    const price = Math.max(0, Number(body.price) || 0);
    const wearCount = Math.max(0, Number(body.wear_count) || 0);
    const closetOwner = String(body.closet_owner || (isDemo ? 'sample' : 'husband'));
    const rawSaveTarget = String(body.save_target || '').trim().toLowerCase();
    const isWishlistOwner =
      closetOwner.includes('__wishlist') || /^wishlist_u\d+$/i.test(closetOwner);
    const isWishlist =
      isWishlistOwner ||
      rawSaveTarget === 'wishlist' ||
      (rawSaveTarget !== 'closet' &&
        (body.is_wishlist === true ||
          body.is_wishlist === 1 ||
          body.is_wishlist === 'true' ||
          String(body.status || '').trim().toLowerCase() === 'wishlist'));
    const effectiveSaveTarget: 'wishlist' | 'closet' = isWishlist ? 'wishlist' : 'closet';
    const effectiveWearCount = isWishlist ? 0 : wearCount;
    const imageSource = String(
      body.image_data || body.image_url || getStudioSeedImageForGarment(category, subcategory)
    );
    const resolvedNotes = String(body.memo !== undefined ? body.memo : body.notes || '');

    const fakeGarment: GarmentRecord & {
      is_wishlist: boolean;
      save_target: 'wishlist' | 'closet';
    } = {
      id,
      closet_owner: closetOwner,
      name: String(body.name || '신규 등록 의류'),
      ...(body.garment_details && typeof body.garment_details === 'object'
        ? { garment_details: body.garment_details }
        : {}),
      category,
      subcategory,
      fabric: String(body.fabric ?? '').trim(),
      color_name: String(body.color_name ?? '').trim(),
      color_hex: String(body.color_hex ?? '').trim(),
      seasons: Array.isArray(body.seasons) ? body.seasons.map(String) : [],
      min_temp: Number(body.min_temp ?? 8),
      max_temp: Number(body.max_temp ?? 20),
      water_resistant: Boolean(body.water_resistant),
      formality: String(body.formality || 'smart'),
      brand: String(body.brand || ''),
      size: String(body.size || ''),
      price,
      wear_count: effectiveWearCount,
      cpw: costPerWear(price, effectiveWearCount),
      is_favorite: false,
      is_wishlist: isWishlist,
      save_target: effectiveSaveTarget,
      status: isWishlist ? 'wishlist' : String(body.status || 'active'),
      image_url: imageSource,
      notes: resolvedNotes,
      memo: resolvedNotes,
      slot_key: String(body.slot_key || spec.slotKey),
      base_glb: String(body.base_glb || spec.baseGlb),
      physics_preset: String(body.physics_preset || spec.physicsPreset),
      custom_texture: Boolean(body.custom_texture ?? Boolean(body.image_data)),
      offlinePending: shouldQueue,
    };

    if (isWishlist) {
      // Keep offline wishlist items out of owned closet cache rows (including `?closet=all`).
      const allGarmentEntries = await listCacheEntriesByPrefix('/garments', isDemo);
      let wroteDirectWishlistCache = false;
      for (const row of allGarmentEntries) {
        const qIdx = row.key.indexOf('?');
        const params = new URLSearchParams(qIdx >= 0 ? row.key.slice(qIdx + 1) : '');
        const rowCloset = params.get('closet') || '';
        if (isWishlistOwner && rowCloset === closetOwner) {
          const prev = Array.isArray(row.data?.garments)
            ? (row.data.garments as GarmentRecord[])
            : [];
          await writeOptimisticCache(row.key, {
            ...row.data,
            garments: [fakeGarment, ...prev],
          });
          wroteDirectWishlistCache = true;
        } else if (
          params.get('include_wishlist') === '1' ||
          Array.isArray(row.data?.wishlistGarments)
        ) {
          const prevWish = Array.isArray(row.data?.wishlistGarments)
            ? (row.data.wishlistGarments as GarmentRecord[])
            : [];
          await writeOptimisticCache(row.key, {
            ...row.data,
            wishlistGarments: [fakeGarment, ...prevWish],
          });
        }
      }
      if (isWishlistOwner && !wroteDirectWishlistCache) {
        await writeOptimisticCache(
          cachePrefixKey(`/garments?closet=${encodeURIComponent(closetOwner)}`),
          { garments: [fakeGarment] }
        );
      }
    } else {
      const entries = await listCacheEntriesByPrefix('/garments', isDemo, closetOwner);
      for (const row of entries) {
        const prev = Array.isArray(row.data?.garments)
          ? (row.data.garments as GarmentRecord[])
          : [];
        await writeOptimisticCache(row.key, {
          ...row.data,
          garments: [fakeGarment, ...prev],
        });
      }
      if (entries.length === 0) {
        await writeOptimisticCache(
          cachePrefixKey(`/garments?closet=${encodeURIComponent(closetOwner)}`),
          { garments: [fakeGarment] }
        );
      }
    }
    return { garment: fakeGarment, offlineQueued: shouldQueue };
  }

  // 1b. PATCH /garments/:id
  if (/^\/garments\/-?\d+$/.test(path) && upperMethod === 'PATCH') {
    const garmentId = Number(path.split('/')[2]);
    const entries = await listCacheEntriesByPrefix('/garments', isDemo);
    let updatedGarment: GarmentRecord | null = null;
    const defaultSubMap: Record<string, string> = {
      top: 'knit',
      bottom: 'slacks',
      outer: 'coat',
      shoes: 'sneakers',
      accessory: 'bag',
    };
    const patchableExtraKeys = [
      'fit_note',
      'fabric',
      'fit',
      'purchase_date',
      'purchase_store',
      'product_code',
      'material_composition',
      'care_tip',
      'ownership_scope',
      'wishlist_url',
      'garment_details',
      'has_strap',
      'bag_carry_style',
    ] as const;

    for (const row of entries) {
      const garments = Array.isArray(row.data?.garments)
        ? (row.data.garments as GarmentRecord[])
        : [];
      const nextGarments = garments.map((g) => {
        if (Number(g.id) !== garmentId) return g;
        const nextCategory = body.category !== undefined ? String(body.category) : g.category;
        const nextSubcategory =
          body.subcategory !== undefined
            ? String(body.subcategory)
            : nextCategory !== g.category
              ? defaultSubMap[nextCategory] || g.subcategory
              : g.subcategory;
        const nextSpec = resolveManifestSlotAndGlb(nextCategory, nextSubcategory);
        const nextPrice = body.price !== undefined ? Math.max(0, Number(body.price) || 0) : g.price;
        const nextWear =
          body.wear_count !== undefined ? Math.max(0, Number(body.wear_count) || 0) : g.wear_count;
        const rawNotes = body.memo !== undefined ? body.memo : body.notes;
        const nextNotes =
          rawNotes !== undefined ? String(rawNotes) : String(g.memo ?? g.notes ?? '');
        const next: GarmentRecord = {
          ...g,
          name: body.name !== undefined && String(body.name).trim() ? String(body.name) : g.name,
          category: nextCategory,
          subcategory: nextSubcategory,
          slot_key:
            nextCategory !== g.category || body.subcategory !== undefined
              ? nextSpec.slotKey
              : g.slot_key,
          status: body.status !== undefined ? String(body.status) : g.status,
          is_favorite:
            body.is_favorite !== undefined ? Boolean(body.is_favorite) : Boolean(g.is_favorite),
          price: nextPrice,
          brand: body.brand !== undefined ? String(body.brand) : g.brand,
          size: body.size !== undefined ? String(body.size) : String(g.size || ''),
          notes: nextNotes,
          memo: nextNotes,
          wear_count: nextWear,
          cpw: costPerWear(nextPrice, nextWear),
          offlinePending: shouldQueue,
        };
        const nextRecord = next as unknown as Record<string, unknown>;
        for (const key of patchableExtraKeys) {
          if (body[key] !== undefined) {
            nextRecord[key] = key === 'garment_details'
              ? mergeGarmentDetails(nextRecord[key], body[key])
              : body[key];
          }
        }
        updatedGarment = next;
        return next;
      });
      await writeOptimisticCache(row.key, { ...row.data, garments: nextGarments });
    }
    return { garment: updatedGarment, offlineQueued: shouldQueue };
  }

  // 1c. POST /garments/:id/wear
  if (/^\/garments\/-?\d+\/wear$/.test(path) && upperMethod === 'POST') {
    const garmentId = Number(path.split('/')[2]);
    const todayStr = localToday;
    const entries = await listCacheEntriesByPrefix('/garments', isDemo);
    let updatedGarment: GarmentRecord | null = null;

    for (const row of entries) {
      const garments = Array.isArray(row.data?.garments)
        ? (row.data.garments as GarmentRecord[])
        : [];
      const nextGarments = garments.map((g) => {
        if (Number(g.id) !== garmentId) return g;
        const nextWears = (Number(g.wear_count) || 0) + 1;
        const next: GarmentRecord = {
          ...g,
          wear_count: nextWears,
          cpw: costPerWear(g.price, nextWears),
          last_worn_date:
            !g.last_worn_date || g.last_worn_date < todayStr ? todayStr : g.last_worn_date,
          offlinePending: shouldQueue,
        };
        updatedGarment = next;
        return next;
      });
      await writeOptimisticCache(row.key, { ...row.data, garments: nextGarments });
    }
    return { garment: updatedGarment, offlineQueued: shouldQueue };
  }

  // 1d. DELETE /garments/:id
  if (/^\/garments\/-?\d+$/.test(path) && upperMethod === 'DELETE') {
    const garmentId = Number(path.split('/')[2]);
    const entries = await listCacheEntriesByPrefix('/garments', isDemo);
    for (const row of entries) {
      const garments = Array.isArray(row.data?.garments)
        ? (row.data.garments as GarmentRecord[])
        : [];
      await writeOptimisticCache(row.key, {
        ...row.data,
        garments: garments.filter((g) => Number(g.id) !== garmentId),
      });
    }
    return { ok: true, offlineQueued: shouldQueue };
  }

  // 2. POST /outfits
  if (path === '/outfits' && upperMethod === 'POST') {
    const id = tempId!;
    const closetOwner = String(body.closet_owner || (isDemo ? 'sample' : 'husband'));
    const garmentCaches = await listCacheEntriesByPrefix('/garments', isDemo, closetOwner);
    const allItems = garmentCaches.flatMap(
      (c) => (Array.isArray(c.data?.garments) ? (c.data.garments as GarmentRecord[]) : [])
    );
    const byId = new Map(allItems.map((g) => [Number(g.id), g]));
    const itemIds = Array.isArray(body.item_ids) ? body.item_ids.map(Number) : [];
    const newOutfit = {
      id,
      closet_owner: closetOwner,
      title: String(body.title || '저장된 코디'),
      occasion: String(body.occasion || '데일리'),
      season: String(body.season || '봄/가을'),
      item_ids: itemIds,
      items: itemIds.map((gid) => byId.get(gid)).filter(Boolean),
      memo: String(body.memo || ''),
      wear_count: 0,
      offlinePending: shouldQueue,
    };
    const entries = await listCacheEntriesByPrefix('/outfits', isDemo, closetOwner);
    for (const row of entries) {
      const prev = Array.isArray(row.data?.outfits) ? row.data.outfits : [];
      await writeOptimisticCache(row.key, { ...row.data, outfits: [newOutfit, ...prev] });
    }
    if (entries.length === 0) {
      await writeOptimisticCache(
        cachePrefixKey(`/outfits?closet=${encodeURIComponent(closetOwner)}`),
        { outfits: [newOutfit] }
      );
    }
    return { id, outfit: newOutfit, offlineQueued: shouldQueue };
  }

  // 2b. DELETE /outfits/:id
  if (/^\/outfits\/-?\d+$/.test(path) && upperMethod === 'DELETE') {
    const outfitId = Number(path.split('/')[2]);
    const entries = await listCacheEntriesByPrefix('/outfits', isDemo);
    for (const row of entries) {
      const prev = Array.isArray(row.data?.outfits)
        ? (row.data.outfits as Array<{ id: number }>)
        : [];
      await writeOptimisticCache(row.key, {
        ...row.data,
        outfits: prev.filter((o) => Number(o.id) !== outfitId),
      });
    }
    return { ok: true, offlineQueued: shouldQueue };
  }

  // 3. POST /calendar
  if (calPathname === '/calendar' && upperMethod === 'POST') {
    const id = tempId!;
    const todayStr = localToday;
    const rawWornDate =
      body.worn_date !== undefined && body.worn_date !== null
        ? String(body.worn_date).trim()
        : '';
    const wornDate = isValidIsoCalendarDate(rawWornDate) ? rawWornDate : todayStr;
    const status =
      body.status === 'planned' || body.status === 'worn'
        ? body.status
        : isFutureCalendarDate(wornDate, todayStr)
          ? 'planned'
          : 'worn';
    const closetOwner = String(body.closet_owner || body.owner || (isDemo ? 'sample' : 'husband'));
    const garmentCaches = await listCacheEntriesByPrefix('/garments', isDemo, closetOwner);
    const allItems = garmentCaches.flatMap(
      (c) => (Array.isArray(c.data?.garments) ? (c.data.garments as GarmentRecord[]) : [])
    );
    const byId = new Map(allItems.map((g) => [Number(g.id), g]));
    const itemIds = Array.isArray(body.item_ids) ? body.item_ids.map(Number) : [];
    const logRow = {
      id,
      closet_owner: closetOwner,
      worn_date: wornDate,
      outfit_id: body.outfit_id ? Number(body.outfit_id) : null,
      status,
      item_ids: itemIds,
      items: itemIds.map((gid) => byId.get(gid)).filter(Boolean),
      weather_summary: String(body.weather_summary || ''),
      temp_c: body.temp_c ?? null,
      note: String(body.note || ''),
      offlinePending: shouldQueue,
    };
    const entries = await listCacheEntriesByPrefix('/calendar', isDemo, closetOwner);
    for (const row of entries) {
      const prev = Array.isArray(row.data?.logs) ? row.data.logs : [];
      await writeOptimisticCache(row.key, {
        ...withCalendarTotalChange(row.data, 1),
        logs: calendarCacheCoversDate(row.key, wornDate) ? [logRow, ...prev] : prev,
      });
    }
    if (!entries.some((row) => calendarCacheCoversDate(row.key, wornDate))) {
      // Nothing kept here takes this day: it starts the plain list, marked as cut off at that day, so older
      // months are still asked for and one record is not taken for the whole calendar.
      await writeOptimisticCache(
        cachePrefixKey(`/calendar?closet=${encodeURIComponent(closetOwner)}`),
        {
          ...withCalendarTotalChange(knownCalendarTotal(entries, closetOwner), 1),
          logs: [logRow],
          truncated: true,
          oldestDate: wornDate,
        }
      );
    }
    return { ok: true, id, status, offlineQueued: shouldQueue };
  }

  // 3b. PATCH /calendar/:id
  if (/^\/calendar\/-?\d+$/.test(calPathname) && upperMethod === 'PATCH') {
    const logId = Number(calPathname.split('/')[2]);
    let updatedStatus =
      body.status === 'planned' || body.status === 'worn' ? body.status : 'worn';
    const nextItemIds = Array.isArray(body.item_ids) ? body.item_ids.map(Number) : null;
    const garmentCaches =
      nextItemIds !== null ? await listCacheEntriesByPrefix('/garments', isDemo) : [];
    const entries = await listCacheEntriesByPrefix('/calendar', isDemo);
    let changedRow: Record<string, unknown> | null = null;
    let dateChanged = false;
    const nextLogsByKey = new Map<string, Array<Record<string, unknown>>>();
    for (const row of entries) {
      const prev = Array.isArray(row.data?.logs)
        ? (row.data.logs as Array<Record<string, unknown>>)
        : [];
      const nextLogs = prev.map((l) => {
        if (Number(l.id) !== logId) return l;
        const rowPrevStatus = String(l.status || 'worn');
        const rowStatus =
          body.status === 'planned' || body.status === 'worn' ? body.status : rowPrevStatus;
        const rowDate =
          body.worn_date !== undefined &&
          isValidIsoCalendarDate(String(body.worn_date ?? '').trim())
            ? String(body.worn_date).trim()
            : l.worn_date;
        updatedStatus = rowStatus;
        const next: Record<string, unknown> = {
          ...l,
          status: rowStatus,
          worn_date: rowDate,
          offlinePending: shouldQueue,
        };
        if (body.outfit_id !== undefined) {
          next.outfit_id = body.outfit_id ? Number(body.outfit_id) : null;
        }
        if (nextItemIds !== null) {
          const rowCloset = String(l.closet_owner || '').trim() || undefined;
          const allItems = garmentCaches
            .filter((c) => matchesTargetClosetQuery(c.key, rowCloset))
            .flatMap((c) =>
              Array.isArray(c.data?.garments) ? (c.data.garments as GarmentRecord[]) : []
            );
          const byId = new Map(allItems.map((g) => [Number(g.id), g]));
          const existingById = new Map(
            (Array.isArray(l.items) ? (l.items as Array<Record<string, unknown>>) : [])
              .filter((it) => it && typeof it === 'object')
              .map((it): [number, Record<string, unknown>] => [Number(it.id), it])
          );
          next.item_ids = nextItemIds;
          next.items = nextItemIds
            .map((gid) => byId.get(gid) ?? existingById.get(gid))
            .filter(Boolean);
        }
        if (body.weather_summary !== undefined) {
          next.weather_summary = String(body.weather_summary || '');
        }
        if (body.temp_c !== undefined) {
          next.temp_c = body.temp_c ?? null;
        }
        if (body.note !== undefined) {
          next.note = String(body.note || '');
        }
        changedRow = next;
        if (String(l.worn_date || '') !== String(rowDate || '')) dateChanged = true;
        return next;
      });
      nextLogsByKey.set(row.key, nextLogs);
    }
    const moved = changedRow as Record<string, unknown> | null;
    const movedDate = String(moved?.worn_date || '').slice(0, 10);
    const movedCloset = String(moved?.closet_owner || '').trim();
    let placed = false;
    for (const row of entries) {
      let nextLogs = nextLogsByKey.get(row.key) ?? [];
      if (moved && movedDate) {
        // A record moved to another month leaves the month it was in and shows in the one it went to.
        const here = nextLogs.some((l) => Number(l.id) === logId);
        const covers = calendarCacheCoversDate(row.key, movedDate);
        const sameCloset = !movedCloset || matchesTargetClosetQuery(row.key, movedCloset);
        if (here && !covers) nextLogs = nextLogs.filter((l) => Number(l.id) !== logId);
        else if (!here && dateChanged && covers && sameCloset) nextLogs = [moved, ...nextLogs];
        if (covers && sameCloset) placed = true;
      }
      await writeOptimisticCache(row.key, { ...row.data, logs: nextLogs });
    }
    if (moved && movedDate && movedCloset && !placed) {
      // Moved out of every opened month and no plain list is kept: it must stay visible until it is sent.
      await writeOptimisticCache(
        cachePrefixKey(`/calendar?closet=${encodeURIComponent(movedCloset)}`),
        {
          ...knownCalendarTotal(entries, movedCloset),
          logs: [moved],
          truncated: true,
          oldestDate: movedDate,
        }
      );
    }
    return { ok: true, status: updatedStatus, offlineQueued: shouldQueue };
  }

  // 3c. DELETE /calendar/:id
  if (/^\/calendar\/-?\d+$/.test(path) && upperMethod === 'DELETE') {
    const logId = Number(path.split('/')[2]);
    const entries = await listCacheEntriesByPrefix('/calendar', isDemo);
    const logsOf = (data: Record<string, unknown> | null | undefined) =>
      Array.isArray(data?.logs) ? (data.logs as Array<{ id: number; closet_owner?: unknown }>) : [];
    // The record may sit only in an opened older month, while the closet's total is kept with every answer.
    const removed = entries
      .flatMap((row) => logsOf(row.data))
      .find((l) => Number(l.id) === logId);
    const removedCloset = String(removed?.closet_owner || '').trim();
    for (const row of entries) {
      const sameCloset =
        Boolean(removed) && (!removedCloset || matchesTargetClosetQuery(row.key, removedCloset));
      await writeOptimisticCache(row.key, {
        ...(sameCloset ? withCalendarTotalChange(row.data, -1) : row.data),
        logs: logsOf(row.data).filter((l) => Number(l.id) !== logId),
      });
    }
    return { ok: true, offlineQueued: shouldQueue };
  }

  // 4. POST /packing-lists (Canonical PackingListItem schema: { key, garment_id, name, category, image_url, qty, checked })
  if (creatingPackingList) {
    const id = tempId!;
    const start = String(body.start_date || localToday);
    const end = String(body.end_date || start);
    const owner = String(body.closet_owner || body.owner || (isDemo ? 'sample' : 'husband'));
    const destination = String(body.destination || '서울');

    let generatedItems: PackingListItem[] | null = Array.isArray(body.items)
      ? (body.items as PackingListItem[]).map((it, idx) => ({
          key: String(it.key || (it.garment_id ? `g-${it.garment_id}` : `item-${idx}`)),
          garment_id: it.garment_id ?? null,
          name: String(it.name || it.label || '패킹 아이템'),
          label: String(it.label || it.name || '패킹 아이템'),
          category: String(it.category || 'essential'),
          image_url: it.image_url ?? null,
          qty: Number(it.qty) || 1,
          checked: Boolean(it.checked),
        }))
      : null;

    if (!generatedItems) {
      const garmentCaches = await listCacheEntriesByPrefix('/garments', isDemo, owner);
      const cachedGarments = garmentCaches
        .flatMap((c) => (Array.isArray(c.data?.garments) ? (c.data.garments as GarmentRecord[]) : []))
        .slice(0, 4);
      generatedItems = [
        ...cachedGarments.map((g, idx) => ({
          key: `g-${g.id || idx}`,
          garment_id: g.id ?? null,
          name: g.name,
          label: g.name,
          category: g.category,
          image_url: g.image_url || null,
          qty: 1,
          checked: false,
        })),
        {
          key: 'essential-pouch',
          garment_id: null,
          name: `${destination} 여행 워시 파우치 · 충전 키트`,
          label: `${destination} 여행 워시 파우치 · 충전 키트`,
          category: 'essential',
          image_url: null,
          qty: 1,
          checked: false,
        },
      ];
    }

    // Later queued ticks must target the same keys the user saw offline.
    await queueMutation(Array.isArray(body.items) ? body : { ...body, items: generatedItems });
    const newList: PackingListRecord = {
      id,
      closet_owner: owner,
      title: String(body.title || `${destination} 패킹 리스트`),
      destination,
      start_date: start,
      end_date: end,
      climate: String(body.climate || body.climate_hint || 'mild'),
      items: generatedItems,
      offlinePending: shouldQueue,
    };
    const entries = await listCacheEntriesByPrefix('/packing-lists', isDemo, owner);
    for (const row of entries) {
      const prev = Array.isArray(row.data?.lists) ? (row.data.lists as PackingListRecord[]) : [];
      await writeOptimisticCache(row.key, { ...row.data, lists: [newList, ...prev] });
    }
    if (entries.length === 0) {
      await writeOptimisticCache(
        cachePrefixKey(`/packing-lists?closet=${encodeURIComponent(owner)}`),
        { lists: [newList] }
      );
    }
    return { list: newList, offlineQueued: shouldQueue };
  }

  // 5. PATCH /packing-lists/:id
  if (/^\/packing-lists\/-?\d+$/.test(path) && upperMethod === 'PATCH') {
    const listId = Number(path.split('/')[2]);
    const entries = await listCacheEntriesByPrefix('/packing-lists', isDemo);
    type CachedItem = PackingListItem & { packed?: boolean };
    let updatedItems: CachedItem[] | undefined;
    for (const row of entries) {
      const prevLists = Array.isArray(row.data?.lists)
        ? (row.data.lists as PackingListRecord[])
        : [];
      const lists = prevLists.map((lst) => {
        if (Number(lst.id) !== listId) return lst;
        const stored: CachedItem[] = lst.items || [];
        const index = stored.findIndex((it) => it.key === body.toggleKey);
        const swaps = Array.isArray(body.swaps) ? (body.swaps as { fromKey: string; item: CachedItem }[]) : [];
        const nextItems = swaps.length > 0
          ? swaps.reduce<CachedItem[]>(
              (items, { fromKey, item }) =>
                items.some((it) => it.key === item.key || it.garment_id === item.garment_id)
                  ? items
                  : items.map((it) => (it.key === fromKey ? { ...it, ...item, checked: false, packed: false } : it)),
              stored
            )
          : Array.isArray(body.items)
          ? (body.items as CachedItem[]).map((it) => {
              const prev = stored.find((item) => item.key === it.key &&
                (it.garment_id === undefined || (item.garment_id ?? null) === it.garment_id));
              const packed = Boolean(it.packed ?? it.checked ?? prev?.packed ?? prev?.checked);
              return { ...it, checked: packed, packed };
            })
          : stored.map((it, i) => {
              if (i !== index || (body.checked !== undefined && typeof body.checked !== 'boolean')) return it;
              const packed = typeof body.checked === 'boolean' ? body.checked : !(it.packed ?? it.checked);
              return { ...it, checked: packed, packed };
            });
        updatedItems = nextItems;
        return { ...lst, items: nextItems };
      });
      await writeOptimisticCache(row.key, { ...row.data, lists });
    }
    return { ok: true, items: updatedItems, offlineQueued: shouldQueue };
  }

  // 5b. DELETE /packing-lists/:id
  if (/^\/packing-lists\/-?\d+$/.test(path) && upperMethod === 'DELETE') {
    const listId = Number(path.split('/')[2]);
    const entries = await listCacheEntriesByPrefix('/packing-lists', isDemo);
    for (const row of entries) {
      const prevLists = Array.isArray(row.data?.lists)
        ? (row.data.lists as PackingListRecord[])
        : [];
      await writeOptimisticCache(row.key, {
        ...row.data,
        lists: prevLists.filter((lst) => Number(lst.id) !== listId),
      });
    }
    return { ok: true, offlineQueued: shouldQueue };
  }

  // 6. POST /shopping/decision
  if (path === '/shopping/decision' && upperMethod === 'POST') {
    const checkId = Number(body.checkId);
    const decision = String(body.decision || 'undecided');
    const historyEntries = await listCacheEntriesByPrefix('/shopping/history', isDemo);
    for (const row of historyEntries) {
      const prev = Array.isArray(row.data?.history)
        ? (row.data.history as Array<Record<string, unknown>>)
        : [];
      await writeOptimisticCache(row.key, {
        ...row.data,
        history: prev.map((c) => (Number(c.id) === checkId ? { ...c, decision } : c)),
      });
    }
    return { ok: true, createdGarment: null, offlineQueued: shouldQueue };
  }

  return { ok: true, offlineQueued: shouldQueue };
}

export interface PurgeAllLocalUserDataOptions {
  isTarget?: () => boolean;
}

const LOCAL_PURGE_WAIT_MS = 10_000;
const LOCAL_PURGE_LOCK = 'ainventory-local-purge';
const PER_MEMBER_CLOSET_KEY_PREFIXES = [
  'ainventory_laundry_basket_v1:',
  'ainventory_first_guide_v1:',
] as const;
const CLOSET_AI_HISTORY_KEY_PREFIX = 'ainventory_closet_ai_history_v1:';
const MORNING_SHOWN_KEY_PREFIX = 'ainventory_morning_shown_';
let pendingLocalPurge: Promise<void> | null = null;

function decodeSafeKeySegment(segment: string): string {
  if (!segment) return '';
  try {
    return readStoredDeviceOwnerId(decodeURIComponent(segment));
  } catch {
    return '';
  }
}

function readPerMemberLocalKeyOwnerId(key: string, rawValue: string | null): string | null {
  const economyOwner = readEconomyStorageOwnerId(key, rawValue);
  if (economyOwner !== null) return economyOwner;

  for (const prefix of PER_MEMBER_CLOSET_KEY_PREFIXES) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const sepIdx = rest.indexOf(':');
    if (sepIdx <= 0 || sepIdx >= rest.length - 1) return '';
    return decodeSafeKeySegment(rest.slice(0, sepIdx));
  }

  if (key.startsWith(CLOSET_AI_HISTORY_KEY_PREFIX)) {
    return readStoredDeviceOwnerId(key.slice(CLOSET_AI_HISTORY_KEY_PREFIX.length));
  }

  if (key.startsWith(MORNING_SHOWN_KEY_PREFIX)) {
    return readStoredDeviceOwnerId(key.slice(MORNING_SHOWN_KEY_PREFIX.length));
  }

  return null;
}

function shouldKeepLocalKeyOnPurge(
  key: string,
  rawValue: string | null,
  deletedMemberId: string
): boolean {
  const ownerId = readPerMemberLocalKeyOwnerId(key, rawValue);
  if (!ownerId || ownerId === GUEST_DEVICE_OWNER_ID || ownerId === '0') {
    return false;
  }
  return ownerId !== deletedMemberId;
}

function getWebLocks(): LockManager | null {
  return (typeof navigator !== 'undefined' && navigator.locks) || null;
}

/**
 * A sign-in waits here, so that clearing a deleted member's data never runs into the next member.
 * The lock covers other tabs. Answers false when the clearing has not ended after 10 s: then the
 * sign-in must not be sent.
 */
export async function waitForLocalPurge(): Promise<boolean> {
  const locks = getWebLocks();
  const pending = pendingLocalPurge;
  if (!pending && !locks) return true;
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve(false);
    }, LOCAL_PURGE_WAIT_MS);
  });
  const cleared = (async (): Promise<boolean> => {
    if (pending) await pending;
    if (locks) {
      try {
        await locks.request(
          LOCAL_PURGE_LOCK,
          { mode: 'shared', signal: abort.signal },
          async () => undefined
        );
      } catch {
        // Aborted by the timeout, or locks are not allowed here: this tab's own wait still counts.
      }
    }
    return true;
  })();
  try {
    return await Promise.race([cleared, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Requirement 10.a: Immediate, complete local data purge upon account deletion.
 * Loads the media helper first, checks `isTarget` before mutating state, clears synchronous
 * session/memory/storage state in one uninterrupted stretch, then awaits media and IndexedDB
 * cleanup only while no new member has signed in since that signed-out snapshot.
 */
export function purgeAllLocalUserData(
  options?: PurgeAllLocalUserDataOptions
): Promise<{ finished: boolean }> {
  const locks = getWebLocks();
  const run: Promise<{ finished: boolean }> = locks
    ? Promise.resolve(locks.request(LOCAL_PURGE_LOCK, () => runLocalPurge(options)))
    : runLocalPurge(options);
  const settled = run.then(
    () => undefined,
    () => undefined
  );
  pendingLocalPurge = settled;
  void settled.then(() => {
    if (pendingLocalPurge === settled) pendingLocalPurge = null;
  });
  return run;
}

async function runLocalPurge(
  options?: PurgeAllLocalUserDataOptions
): Promise<{ finished: boolean }> {
  // (i) Load the dynamic import before touching any state.
  let deviceMemberData: typeof import('../services/deviceMemberData.ts') | null = null;
  try {
    deviceMemberData = await import('../services/deviceMemberData.ts');
  } catch {
    // 기기 미디어 정리 모듈 로드 실패로 나머지 로컬 삭제가 중단되지 않게 한다.
  }

  // (ii) Abort untouched when the caller says the target account is no longer active.
  if (options?.isTarget && !options.isTarget()) {
    return { finished: false };
  }

  // (iii) Synchronous stretch (no await): detach from the deleted member and wipe memory/storage.
  const activeMemberId = readStoredDeviceOwnerId(getCurrentDeviceMemberId());
  let deletedMemberId =
    activeMemberId && activeMemberId !== GUEST_DEVICE_OWNER_ID ? activeMemberId : '';
  if (!deletedMemberId) {
    try {
      if (typeof localStorage !== 'undefined') {
        deletedMemberId = readStoredDeviceOwnerId(
          localStorage.getItem(DEVICE_OWNER_STORAGE_KEY)
        );
      }
    } catch {
      // ignore storage read error
    }
  }
  deletedMemberId = deletedMemberId || GUEST_DEVICE_OWNER_ID;
  purgeGeneration += 1;
  authGeneration += 1;
  inFlightClosetPurges.clear();
  purgedClosetKeyGen.clear();
  mixedPurgedGenByScope.clear();
  lastOverviewValidSnapshotByScope.clear();
  memoryLostClosetsFallback.clear();
  lostClosetsStorageWriteFailed.clear();
  memoryClosetGenFallback.clear();
  closetGenStorageWriteFailed.clear();
  memoryDefaultClosetByBucket.clear();
  memoryClosetFreshnessByBucket.clear();
  confirmedClosetsByBucket.clear();
  offlineCacheDisabledBuckets.clear();
  memoryUserScope = 'default';
  memoryCacheStore.clear();
  memoryQueueStore.clear();
  memoryQueueAutoId = 1;
  activeFlushPromise = null;
  setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
  try {
    if (typeof localStorage !== 'undefined') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith('ainventory')) continue;
        const rawValue =
          k === ECONOMY_STORAGE_KEY || k.startsWith(`${ECONOMY_STORAGE_KEY}:`)
            ? localStorage.getItem(k)
            : null;
        if (!shouldKeepLocalKeyOnPurge(k, rawValue, deletedMemberId)) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.clear();
    }
  } catch {
    // ignore storage clear error
  }

  // (iv) Snapshot signed-out state so late async steps never wipe a newly signed-in member.
  // If another member signs in before the async cleanups complete, we return { finished: false }
  // and may leave uncompleted media stores (face memory, garment drafts, cached VTON slices)
  // or ainventory_offline_v1 rows on the device (still isolated by userScope/memberId).
  const signedOutPurgeGen = purgeGeneration;
  const signedOutContext = captureOfflineAuthContext();
  const isStillSignedOut = (): boolean =>
    purgeGeneration === signedOutPurgeGen &&
    isOfflineAuthContextCurrent(signedOutContext);

  if (!isStillSignedOut()) {
    return { finished: false };
  }

  if (deviceMemberData) {
    try {
      await deviceMemberData.purgeDeviceMemberMedia();
    } catch {
      // 기기 미디어 정리 오류로 나머지 로컬 삭제가 중단되지 않게 한다.
    }
  }

  if (!isStillSignedOut()) {
    return { finished: false };
  }

  // Both stores are emptied, twice if the first try fails. No deleteDatabase: a blocked one stays queued
  // in the browser, can't be cancelled, and would later take the rows of the next member.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let cleared = false;
    try {
      const idb = await openOfflineDb();
      if (!isStillSignedOut()) {
        return { finished: false };
      }
      if (!idb) {
        dbPromise = null;
        idbUnavailableForSession = false;
        break;
      }
      cleared = await withIdbTimeout<boolean>((finish) => {
        const storesToClear = [STORE_CACHE, STORE_QUEUE].filter((name) =>
          hasObjectStore(idb, name)
        );
        if (storesToClear.length === 0) {
          finish(true);
          return;
        }
        const tx = idb.transaction(storesToClear, 'readwrite');
        for (const name of storesToClear) {
          const req = tx.objectStore(name).clear();
          if (req && typeof req === 'object') {
            req.onerror = () => finish(false);
          }
        }
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      }, false);
      if (!isStillSignedOut()) {
        return { finished: false };
      }
      idb.close();
    } catch {
      if (!isStillSignedOut()) {
        return { finished: false };
      }
    }
    dbPromise = null;
    idbUnavailableForSession = false;
    if (cleared) break;
  }

  if (!isStillSignedOut()) {
    return { finished: false };
  }

  notifySyncListeners({ isOnline: true, queuedCount: 0, flushed: 0 });
  return { finished: true };
}

export const getOfflineQueueCount = getQueuedMutationCount;
