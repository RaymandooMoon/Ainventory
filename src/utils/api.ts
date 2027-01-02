import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import { COLOR_PALETTE } from '../shared/colorMath.js';
import { costPerWear } from '../shared/costPerWear.js';
import {
  CATEGORIES,
  CITY_COORDS,
  SEASONS,
  SUBCATEGORIES_BY_CAT,
  getPersonalColorLabels,
} from '../shared/garmentTaxonomy.js';
import {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  SHARED_CLOSET_OFFLINE_EXPIRED_CODE,
  ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE,
  applyOptimisticLocalMutation,
  bumpOfflineAuthGeneration,
  canRetryUnknownClosetAccess,
  captureOfflineAuthContext,
  checkClosetCacheAccess,
  clearUserSessionOfflineCache,
  flushOfflineQueue,
  generateClientMutationId,
  getQueuedMutationCount,
  hasLocalClosetDenialOrGenChange,
  hasQueuedMutationAffectingPath,
  isOfflineAuthContextCurrent,
  isOfflineAuthContextSameMember,
  waitForLocalPurge,
  isOnlineOnlyCalendarRequest,
  isOnlineOnlyGarmentPhotoPatch,
  readCachedResponse,
  readCachedResponseWithStatus,
  recordClosetServerAnswer,
  recordClosetsOverviewFromServer,
  setOfflineUserScope,
  waitForOfflineSyncSettled,
  writeCachedResponse,
} from './offlineSync.ts';
import {
  extractClosetKeyFromCacheKey,
  isClosetScopedCacheKey,
} from './closetAccessLoss.ts';
import { DEVICE_OWNER_STORAGE_KEY } from '../services/deviceOwner.ts';
import { resolveApiRuntimeConfig } from './apiRuntimeConfig.ts';
import {
  isAiConsentRequiredError,
  requestAiProcessingConsent,
} from '../services/aiConsentGate.ts';

async function runStandaloneFallback(
  path: string,
  options: ApiRequestOptions = {},
  beforeWrite?: () => void
): Promise<Record<string, unknown>> {
  const mod = await import('./standaloneFallback.ts');
  beforeWrite?.();
  return mod.handleStandaloneApiFallback(path, options);
}

const TOKEN_KEY = 'ainventory_auth_token';
export const PENDING_LOGOUT_KEY = 'ainventory_pending_logout_v1';
export const ONBOARDING_DRAFT_KEY_PREFIX = 'ainventory_onboarding_draft_v1:';
export const ONBOARDING_DRAFT_WRITE_DELAY_MS = 250;
export const ONBOARDING_SAVE_UNCONFIRMED_COPY = {
  ko: '저장됐는지 확인하지 못했어요. 다시 눌러 주세요.',
  en: "We couldn't confirm it was saved. Please try again.",
} as const;
const GOOGLE_SIGN_IN_RESULTS = new Set(['google_ok', 'google_new', 'google_linked']);
const SESSION_LOCK_NAME = 'ainventory-session';
const SESSION_LOCK_WAIT_MS = 5_000;
const SAMPLE_DEMO_KEY = 'ainventory_sample_demo_mode';
const SAMPLE_DEMO_MUTATED_KEY = 'ainventory_sample_demo_mutated';
const API_RUNTIME_CONFIG = resolveApiRuntimeConfig(import.meta.env);
const API_BASE_URL = API_RUNTIME_CONFIG.apiBaseUrl;

let inMemoryEmbedToken = '';
let inMemoryEmbedSampleDemo = false;
let inMemoryEmbedPendingLogout: PendingLogoutMark | null = null;
let currentSessionRef: string | null = null;
let pendingLogoutRevision = 0;
let lastPendingLogoutMark: PendingLogoutMark | null = null;
// Holds the mark when this browser refuses to write storage, so the sign-out still reaches the server.
let unstoredPendingLogout: PendingLogoutMark | null = null;
let pendingLogoutRetryInFlight: Promise<boolean> | null = null;

export interface PendingLogoutMark {
  id?: string;
  memberId: string | null;
  at: number;
  ref?: string | null;
}

export interface CrossTabAccountChangeInput {
  key: string | null | undefined;
  oldValue?: string | null;
  newValue?: string | null;
  shownUser: {
    id?: string | number | null;
    role?: string | null;
    username?: string | null;
    isSampleDemo?: boolean | null;
    isSiteDemo?: boolean | null;
  } | null | undefined;
  deviceOwnerId?: string | null;
  isSameStorageArea?: boolean;
}

export interface OnboardingDraftData {
  step?: 'photo_capture' | 'identity_body' | 'closet_seed' | 'first_tryon';
  gender?: 'male' | 'female' | null;
  genderConfirmed?: boolean;
  ageGroup?: string | null;
  ageGroupTouched?: boolean;
  ageGroupManuallySet?: boolean;
  heightInput?: string;
  weightInput?: string;
  bodyFieldsSource?: string;
  heightTouched?: boolean;
  weightTouched?: boolean;
  bodyFatPct?: number;
  bodyFatTouched?: boolean;
  personalColor?: string;
  skinToneHex?: string;
  seasonChosen?: boolean;
  starterStyle?: string;
  stylePickerConfirmed?: boolean;
  closetChoice?: 'capsule' | 'upload' | 'empty';
}

interface SampleGarmentsPrefetchCache {
  garments: GarmentRecord[];
  fetchedAt: number;
}

const SAMPLE_PREFETCH_TTL_MS = 90_000;
let sampleGarmentsPrefetchCache: SampleGarmentsPrefetchCache | null = null;
let sampleGarmentsPrefetchInFlight: Promise<GarmentRecord[]> | null = null;

const REQUIRED_CYBER_DEMO_IMAGE_URLS = [
  '/seed/cyber-black-moto-jacket.webp',
  '/seed/cyber-black-belted-pleated-skirt.webp',
  '/seed/cyber-black-pleated-skirt.webp',
  '/seed/cyber-black-sheer-stockings.webp',
  '/seed/cyber-black-overknee-stockings.webp',
  '/seed/cyber-black-combat-boots.webp',
  '/seed/cyber-black-platform-walker-boots.webp',
  '/seed/cyber-silver-chain-choker.webp',
] as const;

function hasAllCyberDemoShowcaseGarments(garments: readonly unknown[]): boolean {
  const urls = new Set(
    garments.map((g) => String((g as { image_url?: unknown })?.image_url || '').trim())
  );
  return REQUIRED_CYBER_DEMO_IMAGE_URLS.every((url) => urls.has(url));
}

async function mergeMissingCyberDemoGarments(
  garments: GarmentRecord[]
): Promise<GarmentRecord[]> {
  if (hasAllCyberDemoShowcaseGarments(garments)) {
    return garments;
  }
  try {
    const mod = await import('./standaloneFallback.ts');
    const existingUrls = new Set(garments.map((g) => String(g?.image_url || '').trim()));
    const existingNames = new Set(garments.map((g) => String(g?.name || '').trim()));
    const missing = mod.CYBER_DEMO_SHOWCASE_GARMENTS.filter(
      (item) => !existingUrls.has(item.image_url) && !existingNames.has(item.name)
    );
    return missing.length > 0 ? [...missing, ...garments] : garments;
  } catch {
    return garments;
  }
}

export function getPrefetchedSampleGarments(): GarmentRecord[] | null {
  if (!sampleGarmentsPrefetchCache) return null;
  if (Date.now() - sampleGarmentsPrefetchCache.fetchedAt > SAMPLE_PREFETCH_TTL_MS) {
    sampleGarmentsPrefetchCache = null;
    return null;
  }
  return sampleGarmentsPrefetchCache.garments;
}

export async function loadInstantSampleGarmentsFallback(): Promise<GarmentRecord[]> {
  const cached = getPrefetchedSampleGarments();
  if (cached && cached.length > 0 && hasAllCyberDemoShowcaseGarments(cached)) return cached;
  try {
    const local = await runStandaloneFallback('/garments?closet=sample', {});
    const list = Array.isArray(local?.garments) ? (local.garments as GarmentRecord[]) : [];
    if (list.length > 0) {
      sampleGarmentsPrefetchCache = { garments: list, fetchedAt: Date.now() };
    }
    return list;
  } catch {
    return [];
  }
}

export function prefetchSampleGarments(): Promise<GarmentRecord[]> {
  const cached = getPrefetchedSampleGarments();
  if (cached && cached.length > 0 && hasAllCyberDemoShowcaseGarments(cached)) {
    return Promise.resolve(cached);
  }
  if (sampleGarmentsPrefetchInFlight) {
    return sampleGarmentsPrefetchInFlight;
  }

  const job = (async (): Promise<GarmentRecord[]> => {
    try {
      if (isEffectivelyOffline() || STATIC_STANDALONE_BUILD) {
        return await loadInstantSampleGarmentsFallback();
      }
      const data = await rawNetworkFetch('/garments?closet=sample', {
        headers: { 'X-Demo-Mode': 'sample' },
        timeoutMs: 4500,
      });
      const rawList = Array.isArray(data?.garments) ? (data.garments as GarmentRecord[]) : [];
      if (rawList.length > 0) {
        const list = await mergeMissingCyberDemoGarments(rawList);
        const mergedPayload = list === rawList ? data : { ...data, garments: list };
        sampleGarmentsPrefetchCache = { garments: list, fetchedAt: Date.now() };
        writeCachedResponse('demo:/garments?closet=sample', mergedPayload).catch(() => {});
        writeCachedResponse('/garments?closet=sample', mergedPayload).catch(() => {});
        return list;
      }
    } catch {
      // Fall through to cached / standalone catalog fallback below
    }
    try {
      const idbCached =
        (await readCachedResponse<Record<string, unknown>>('demo:/garments?closet=sample')) ||
        (await readCachedResponse<Record<string, unknown>>('/garments?closet=sample'));
      const rawList = Array.isArray(idbCached?.garments)
        ? (idbCached.garments as GarmentRecord[])
        : [];
      if (rawList.length > 0) {
        const list = await mergeMissingCyberDemoGarments(rawList);
        sampleGarmentsPrefetchCache = { garments: list, fetchedAt: Date.now() };
        if (list !== rawList && idbCached) {
          const mergedPayload = { ...idbCached, garments: list };
          writeCachedResponse('demo:/garments?closet=sample', mergedPayload).catch(() => {});
          writeCachedResponse('/garments?closet=sample', mergedPayload).catch(() => {});
        }
        return list;
      }
    } catch {
      // Ignore cache read error
    }
    return await loadInstantSampleGarmentsFallback();
  })().finally(() => {
    sampleGarmentsPrefetchInFlight = null;
  });

  sampleGarmentsPrefetchInFlight = job;
  return job;
}

export function isLiveAppEmbedSession(): boolean {
  if (typeof window === 'undefined') return false;
  if ((window as unknown as Record<string, unknown>).__AINVTRY_LIVE_EMBED__ === true) {
    return true;
  }
  try {
    return new URLSearchParams(window.location.search).get('embed') === '1';
  } catch {
    return false;
  }
}

export function isSiteDemoUser(
  user: { role?: string | null; isSiteDemo?: boolean; username?: string | null } | null | undefined
): boolean {
  if (!user) return false;
  return Boolean(user.isSiteDemo || user.role === 'site_demo' || user.username === 'site_demo');
}

export function hasUserPermission(
  user:
    | { role?: string | null; permissions?: string[] | null; isSampleDemo?: boolean }
    | null
    | undefined,
  permissionCode: string
): boolean {
  if (!user || !permissionCode) return false;
  // Demo visitors may log wear and export it; those entries stay in their own browser
  // (see services/demoCalendarStore.ts and the sample closet's local mutations).
  if (
    (permissionCode === 'btn:calendar:log_wear' || permissionCode === 'btn:calendar:export_ics') &&
    (isSiteDemoUser(user as Parameters<typeof isSiteDemoUser>[0]) ||
      user.role === 'guest' ||
      user.isSampleDemo)
  ) {
    return true;
  }
  if (Array.isArray(user.permissions)) {
    return user.permissions.includes(permissionCode);
  }
  if (user.role === 'admin') return true;
  if (user.role === 'site_demo' || user.role === 'guest' || user.isSampleDemo) {
    return (
      permissionCode === 'closet:read_sample' ||
      permissionCode === 'outfit:read' ||
      permissionCode === 'calendar:read' ||
      permissionCode === 'packing:read' ||
      permissionCode === 'stats:read' ||
      permissionCode === 'profile:read' ||
      permissionCode === 'vton:preview' ||
      permissionCode === 'menu:outfits' ||
      permissionCode === 'menu:closet' ||
      permissionCode === 'menu:calendar' ||
      permissionCode === 'menu:stats' ||
      permissionCode === 'menu:profile' ||
      permissionCode === 'btn:outfits:stage_bg' ||
      permissionCode === 'btn:outfits:weather_scenario' ||
      permissionCode === 'btn:stats:detail'
    );
  }
  return !permissionCode.startsWith('admin:');
}

export function isDemoVtonAccount(
  user:
    | {
        role?: string | null;
        isSiteDemo?: boolean;
        isSampleDemo?: boolean;
        username?: string | null;
        permissions?: string[] | null;
      }
    | null
    | undefined
): boolean {
  if (!user) return false;
  if (isSiteDemoUser(user) || Boolean(user.isSampleDemo)) return true;
  if (
    Array.isArray(user.permissions) &&
    user.permissions.includes('vton:preview') &&
    !user.permissions.includes('vton:synthesize')
  ) {
    return true;
  }
  return false;
}

export function getConfiguredApiBaseUrl(): string {
  return API_BASE_URL;
}

export function isStaticStandaloneWithoutApi(): boolean {
  return API_RUNTIME_CONFIG.isStaticStandaloneWithoutApi;
}

export interface ApiRequestOptions extends Omit<RequestInit, 'headers'> {
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export class ApiError extends Error {
  status?: number;
  data?: Record<string, unknown>;
  isBackendUnavailable?: boolean;
  isTimeout?: boolean;
  isUnreadableAnswer?: boolean;

  constructor(
    message: string,
    options?: {
      status?: number;
      data?: Record<string, unknown>;
      isBackendUnavailable?: boolean;
      isTimeout?: boolean;
      isUnreadableAnswer?: boolean;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    if (options?.status !== undefined) this.status = options.status;
    if (options?.data !== undefined) this.data = options.data;
    if (options?.isBackendUnavailable !== undefined) {
      this.isBackendUnavailable = options.isBackendUnavailable;
    }
    if (options?.isTimeout !== undefined) {
      this.isTimeout = options.isTimeout;
    }
    if (options?.isUnreadableAnswer !== undefined) {
      this.isUnreadableAnswer = options.isUnreadableAnswer;
    }
  }
}

export function getStoredToken(): string {
  if (isLiveAppEmbedSession()) {
    return inMemoryEmbedToken;
  }
  if (typeof localStorage === 'undefined') return '';
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

// Initialize offline cache user scope from persisted session token on module load
const initialBootstrapToken = getStoredToken();
if (initialBootstrapToken) {
  setOfflineUserScope(initialBootstrapToken.slice(0, 24));
}

let cookieSessionActive = false;
let nextGetFlushAt = 0;
let getFlushFailures = 0;

function resetGetFlushBackoff(): void {
  nextGetFlushAt = 0;
  getFlushFailures = 0;
}

export function isCookieSessionActive(): boolean {
  return cookieSessionActive;
}

export function setCookieSessionActive(active: boolean, userId?: number | string | null): void {
  resetGetFlushBackoff();
  bumpOfflineAuthGeneration();
  cookieSessionActive = Boolean(active);
  if (isLiveAppEmbedSession()) return;
  if (active) {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(SAMPLE_DEMO_KEY);
      } catch {
        // ignore storage error
      }
    }
    if (!getStoredToken() && userId !== undefined && userId !== null && String(userId).trim()) {
      setOfflineUserScope(`cookie_${String(userId).trim()}`);
    }
  } else if (!getStoredToken()) {
    currentSessionRef = null;
    setOfflineUserScope(null);
  }
}

export function getCurrentSessionRef(): string | null {
  return currentSessionRef;
}

export function setCurrentSessionRef(ref: string | null | undefined): void {
  currentSessionRef = typeof ref === 'string' && ref.trim() ? ref.trim() : null;
}

function clearStandaloneSessionAndProfileKeys(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem('ainventory_standalone_session_v1');
    localStorage.removeItem('ainventory_server_handedness_v1');
    localStorage.removeItem('ainventory_standalone_profile_saved_v1');
    localStorage.removeItem('ainventory_standalone_profile_owner_v1');
  } catch {
    // ignore storage remove error
  }
}

export function setStoredToken(token: string | null | undefined): void {
  resetGetFlushBackoff();
  bumpOfflineAuthGeneration();
  if (!token) {
    currentSessionRef = null;
    pendingVtonAsks.clear();
  }
  if (isLiveAppEmbedSession()) {
    if (token) {
      inMemoryEmbedToken = token;
      inMemoryEmbedSampleDemo = false;
      if (!token.startsWith('standalone')) {
        clearPendingLogoutMark();
      }
      setOfflineUserScope(`embed_${token.slice(0, 20)}`);
    } else {
      inMemoryEmbedToken = '';
      setOfflineUserScope(null);
    }
    return;
  }
  if (!token) {
    cookieSessionActive = false;
  }
  if (typeof localStorage === 'undefined') return;
  try {
    if (token) {
      if (!token.startsWith('standalone')) {
        clearStandaloneSessionAndProfileKeys();
        clearPendingLogoutMark();
      }
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.removeItem(SAMPLE_DEMO_KEY);
      setOfflineUserScope(token.slice(0, 24));
    } else {
      localStorage.removeItem(TOKEN_KEY);
      clearStandaloneSessionAndProfileKeys();
      setOfflineUserScope(null);
      void clearUserSessionOfflineCache();
    }
  } catch {
    // ignore storage write error
  }
}

export function isGoogleSignInAuthResult(authResult: string | null | undefined): boolean {
  if (!authResult) return false;
  return GOOGLE_SIGN_IN_RESULTS.has(String(authResult).trim());
}

export function getPendingLogoutMark(): PendingLogoutMark | null {
  if (isLiveAppEmbedSession()) {
    return inMemoryEmbedPendingLogout;
  }
  if (typeof localStorage === 'undefined') return unstoredPendingLogout;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PENDING_LOGOUT_KEY);
  } catch {
    return unstoredPendingLogout;
  }
  if (!raw) return unstoredPendingLogout;
  try {
    const parsed = JSON.parse(raw) as {
      id?: unknown;
      memberId?: unknown;
      at?: unknown;
      ref?: unknown;
    } | null;
    const id =
      parsed && typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : undefined;
    const memberId =
      parsed && (typeof parsed.memberId === 'string' || typeof parsed.memberId === 'number')
        ? String(parsed.memberId).trim() || null
        : null;
    const at =
      parsed && typeof parsed.at === 'number' && Number.isFinite(parsed.at) && parsed.at > 0
        ? parsed.at
        : 0;
    const ref =
      parsed && typeof parsed.ref === 'string' && parsed.ref.trim() ? parsed.ref.trim() : null;
    return { ...(id ? { id } : {}), memberId, at, ...(ref ? { ref } : {}) };
  } catch {
    // Treat unreadable mark as active so a stale cookie cannot silently sign the device back in.
    return { memberId: null, at: 0 };
  }
}

function generatePendingLogoutMarkId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function isSamePendingLogoutMark(
  current: PendingLogoutMark | null,
  expected: PendingLogoutMark
): boolean {
  if (!current) return false;
  if (expected.id || current.id) {
    return Boolean(expected.id && current.id && expected.id === current.id);
  }
  return (
    (current.memberId ?? null) === (expected.memberId ?? null) &&
    current.at === expected.at &&
    (current.ref ?? null) === (expected.ref ?? null)
  );
}

export function setPendingLogoutMarkWithId(memberId?: string | number | null): {
  revision: number;
  id: string;
  mark: PendingLogoutMark;
} {
  pendingLogoutRevision += 1;
  const capturedRef = currentSessionRef;
  currentSessionRef = null;
  const normalizedId =
    memberId !== undefined && memberId !== null && String(memberId).trim() !== ''
      ? String(memberId).trim()
      : null;
  const id = generatePendingLogoutMarkId();
  const mark: PendingLogoutMark = {
    id,
    memberId: normalizedId,
    at: Date.now(),
    ...(capturedRef ? { ref: capturedRef } : {}),
  };
  lastPendingLogoutMark = mark;
  if (isLiveAppEmbedSession()) {
    inMemoryEmbedPendingLogout = mark;
    return { revision: pendingLogoutRevision, id, mark };
  }
  if (typeof localStorage === 'undefined') {
    unstoredPendingLogout = mark;
    return { revision: pendingLogoutRevision, id, mark };
  }
  try {
    localStorage.setItem(PENDING_LOGOUT_KEY, JSON.stringify(mark));
    unstoredPendingLogout = null;
  } catch {
    unstoredPendingLogout = mark;
  }
  return { revision: pendingLogoutRevision, id, mark };
}

export function setPendingLogoutMark(memberId?: string | number | null): number {
  return setPendingLogoutMarkWithId(memberId).revision;
}

export function clearPendingLogoutMark(
  expected?: number | PendingLogoutMark,
  expectedRevision?: number
): void {
  if (typeof expected === 'number') {
    if (expected !== pendingLogoutRevision) {
      return;
    }
    const expectedMark = lastPendingLogoutMark;
    if (!expectedMark || !isSamePendingLogoutMark(getPendingLogoutMark(), expectedMark)) {
      return;
    }
  } else if (expected !== undefined) {
    if (expectedRevision !== undefined && expectedRevision !== pendingLogoutRevision) {
      return;
    }
    if (!isSamePendingLogoutMark(getPendingLogoutMark(), expected)) {
      return;
    }
  }
  pendingLogoutRevision += 1;
  lastPendingLogoutMark = null;
  unstoredPendingLogout = null;
  if (isLiveAppEmbedSession()) {
    inMemoryEmbedPendingLogout = null;
    return;
  }
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(PENDING_LOGOUT_KEY);
  } catch {
    // ignore storage remove error
  }
}

export function waitWithTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, ms);
    promise.then(done, done);
  });
}

async function withSessionLock<T>(mode: 'retry' | 'signin', fn: () => Promise<T>): Promise<T> {
  const locks =
    typeof navigator !== 'undefined' &&
    'locks' in navigator &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
      ? navigator.locks
      : null;
  if (!locks) {
    if (mode === 'signin' && pendingLogoutRetryInFlight) {
      await waitWithTimeout(pendingLogoutRetryInFlight, SESSION_LOCK_WAIT_MS);
    }
    return fn();
  }
  if (mode === 'retry' || typeof AbortController === 'undefined') {
    return locks.request(SESSION_LOCK_NAME, () => fn()) as Promise<T>;
  }
  const controller = new AbortController();
  let acquired = false;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SESSION_LOCK_WAIT_MS);
  try {
    return (await locks.request(
      SESSION_LOCK_NAME,
      { signal: controller.signal },
      () => {
        acquired = true;
        clearTimeout(timer);
        return fn();
      }
    )) as T;
  } catch (err) {
    if (!acquired && timedOut) {
      return fn();
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function retryPendingLogout(): Promise<boolean> {
  if (!getPendingLogoutMark()) {
    return Promise.resolve(true);
  }
  if (pendingLogoutRetryInFlight) {
    return pendingLogoutRetryInFlight;
  }
  if (STATIC_STANDALONE_BUILD || isEffectivelyOffline()) {
    return Promise.resolve(false);
  }
  const job = withSessionLock('retry', async (): Promise<boolean> => {
    const activeMark = getPendingLogoutMark();
    if (!activeMark) return true;
    const revAtStart = pendingLogoutRevision;
    // Read the owed session's ref once from the mark; never re-read currentSessionRef.
    let targetRef = activeMark.ref || null;
    if (!targetRef) {
      if (!activeMark.memberId) {
        return false;
      }
      // A waiting mark of the same member without a ref: the session that /auth/me names is ended
      // only when it is older than the mark. A sign-in through another page can finish before
      // that page removes the mark, and that new session must stay.
      try {
        const me = await rawNetworkFetch('/auth/me', { method: 'GET' });
        // A sign-in may have finished while this waited (it goes on without the lock after
        // 5 s) and has removed the mark then: the session just named is the new one, so stop.
        if (
          revAtStart !== pendingLogoutRevision ||
          !isSamePendingLogoutMark(getPendingLogoutMark(), activeMark)
        ) {
          return !getPendingLogoutMark();
        }
        const meUser = me?.user as { id?: string | number | null } | null | undefined;
        const meUserId =
          meUser && meUser.id !== null && meUser.id !== undefined
            ? String(meUser.id).trim()
            : '';
        if (!meUserId) {
          return false;
        }
        if (meUserId !== activeMark.memberId) {
          clearPendingLogoutMark(activeMark, revAtStart);
          return true;
        }
        const meRef =
          typeof me?.sessionRef === 'string' && me.sessionRef.trim()
            ? me.sessionRef.trim()
            : null;
        if (!meRef) {
          return false;
        }
        const ageSec = typeof me?.sessionAgeSec === 'number' ? me.sessionAgeSec : NaN;
        const sinceMarkMs = Date.now() - activeMark.at;
        // A device clock that was set back makes the time since the sign-out negative: prove nothing then.
        if (!(activeMark.at > 0) || sinceMarkMs < 0 || !(ageSec * 1000 >= sinceMarkMs)) {
          return false;
        }
        targetRef = meRef;
      } catch (err) {
        const status =
          err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number'
            ? (err as { status: number }).status
            : undefined;
        if (status === 401) {
          clearPendingLogoutMark(activeMark, revAtStart);
          return true;
        }
        return false;
      }
    }
    try {
      await rawNetworkFetch('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ sessionRef: targetRef }),
      });
      clearPendingLogoutMark(activeMark, revAtStart);
      return true;
    } catch (err) {
      const status =
        err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : undefined;
      if (status === 401) {
        clearPendingLogoutMark(activeMark, revAtStart);
        return true;
      }
      return false;
    }
  }).finally(() => {
    if (pendingLogoutRetryInFlight === job) {
      pendingLogoutRetryInFlight = null;
    }
  });
  pendingLogoutRetryInFlight = job;
  return job;
}

export function shouldReloadForOtherTabAccountChange(
  input: CrossTabAccountChangeInput
): boolean {
  if (input.isSameStorageArea === false) return false;
  const { key, oldValue, newValue, shownUser } = input;
  if (!shownUser || shownUser.isSampleDemo || isSiteDemoUser({ ...shownUser, isSiteDemo: Boolean(shownUser.isSiteDemo) })) {
    return false;
  }
  const shownMemberId =
    shownUser.id === null || shownUser.id === undefined ? '' : String(shownUser.id).trim();
  if (!shownMemberId || shownMemberId === '0' || shownMemberId === 'guest') {
    return false;
  }
  if (key === null) {
    return true;
  }
  if (key === DEVICE_OWNER_STORAGE_KEY) {
    const nextOwnerId = String(newValue ?? '').trim();
    if (!nextOwnerId) {
      return Boolean(String(oldValue ?? '').trim());
    }
    return nextOwnerId !== shownMemberId;
  }
  if (key === TOKEN_KEY) {
    const currentOwnerId = String(input.deviceOwnerId ?? '').trim();
    if (currentOwnerId && currentOwnerId !== shownMemberId) {
      return true;
    }
    if (!newValue && Boolean(oldValue)) {
      return true;
    }
    return false;
  }
  if (key === PENDING_LOGOUT_KEY) {
    return Boolean(newValue);
  }
  return false;
}

function normalizeOnboardingMemberId(memberId: string | number | null | undefined): string {
  if (memberId === null || memberId === undefined) return '';
  if (typeof memberId === 'number' && !Number.isFinite(memberId)) return '';
  const normalized = String(memberId).trim();
  if (!normalized || normalized === '0' || normalized === 'guest') return '';
  return normalized;
}

export function isConfirmedOnboardingSaveResponse(
  res: unknown,
  expectedMemberId: string | number | null | undefined
): res is { ok: true; user: { id: string | number } & Record<string, unknown> } {
  if (!res || typeof res !== 'object') return false;
  const candidate = res as {
    ok?: unknown;
    user?: { id?: unknown } | null;
    offlineQueued?: unknown;
    _fromOfflineCache?: unknown;
  };
  if (candidate.ok !== true) return false;
  if (candidate.offlineQueued || candidate._fromOfflineCache) return false;
  const resUser = candidate.user;
  if (!resUser || typeof resUser !== 'object') return false;
  const expected = normalizeOnboardingMemberId(expectedMemberId);
  const actual = normalizeOnboardingMemberId(resUser.id as string | number | null | undefined);
  return Boolean(expected && actual && expected === actual);
}

const ALLOWED_ONBOARDING_DRAFT_STEPS = new Set([
  'photo_capture',
  'identity_body',
  'closet_seed',
  'first_tryon',
]);
const ALLOWED_ONBOARDING_BODY_SOURCES = new Set([
  'default',
  'saved',
  'photo_estimate',
  'photo_unavailable',
  'consent_declined',
  'consent_withdrawn',
  'consent_unverified',
  'analysis_failed',
  'manual',
]);
const ALLOWED_ONBOARDING_CLOSET_CHOICES = new Set(['capsule', 'upload', 'empty']);

function resolveSessionStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null {
  if (storage) return storage;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function getOnboardingDraftStorageKey(
  memberId: string | number | null | undefined
): string | null {
  const normalized = normalizeOnboardingMemberId(memberId);
  if (!normalized) return null;
  return `${ONBOARDING_DRAFT_KEY_PREFIX}${encodeURIComponent(normalized)}`;
}

// Strict allowlist ensures photo data URLs or blobs are never written to sessionStorage.
function sanitizeOnboardingDraft(raw: unknown): OnboardingDraftData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: OnboardingDraftData = {};

  if (typeof src.step === 'string' && ALLOWED_ONBOARDING_DRAFT_STEPS.has(src.step)) {
    out.step = src.step as OnboardingDraftData['step'];
  }
  if (src.gender === 'male' || src.gender === 'female' || src.gender === null) {
    out.gender = src.gender as OnboardingDraftData['gender'];
  }
  if (typeof src.genderConfirmed === 'boolean') {
    out.genderConfirmed = src.genderConfirmed;
  }
  if (src.ageGroup === null) {
    out.ageGroup = null;
  } else if (typeof src.ageGroup === 'string' && src.ageGroup.trim().length <= 16) {
    out.ageGroup = src.ageGroup.trim();
  }
  if (typeof src.ageGroupTouched === 'boolean') {
    out.ageGroupTouched = src.ageGroupTouched;
  }
  if (typeof src.ageGroupManuallySet === 'boolean') {
    out.ageGroupManuallySet = src.ageGroupManuallySet;
  }
  if (typeof src.heightInput === 'string') {
    out.heightInput = src.heightInput.replace(/[^\d]/g, '').slice(0, 3);
  }
  if (typeof src.weightInput === 'string') {
    out.weightInput = src.weightInput.replace(/[^\d]/g, '').slice(0, 3);
  }
  if (
    typeof src.bodyFieldsSource === 'string' &&
    ALLOWED_ONBOARDING_BODY_SOURCES.has(src.bodyFieldsSource)
  ) {
    out.bodyFieldsSource = src.bodyFieldsSource;
  }
  if (typeof src.heightTouched === 'boolean') {
    out.heightTouched = src.heightTouched;
  }
  if (typeof src.weightTouched === 'boolean') {
    out.weightTouched = src.weightTouched;
  }
  if (
    typeof src.bodyFatPct === 'number' &&
    Number.isFinite(src.bodyFatPct) &&
    src.bodyFatPct >= 4 &&
    src.bodyFatPct <= 55
  ) {
    out.bodyFatPct = Number(src.bodyFatPct.toFixed(1));
  }
  if (typeof src.bodyFatTouched === 'boolean') {
    out.bodyFatTouched = src.bodyFatTouched;
  }
  if (
    typeof src.personalColor === 'string' &&
    src.personalColor.trim().length > 0 &&
    src.personalColor.trim().length <= 32
  ) {
    out.personalColor = src.personalColor.trim();
  }
  if (typeof src.skinToneHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.skinToneHex.trim())) {
    out.skinToneHex = src.skinToneHex.trim();
  }
  if (typeof src.seasonChosen === 'boolean') {
    out.seasonChosen = src.seasonChosen;
  }
  if (
    typeof src.starterStyle === 'string' &&
    src.starterStyle.trim().length > 0 &&
    src.starterStyle.trim().length <= 32
  ) {
    out.starterStyle = src.starterStyle.trim();
  }
  if (typeof src.stylePickerConfirmed === 'boolean') {
    out.stylePickerConfirmed = src.stylePickerConfirmed;
  }
  if (
    typeof src.closetChoice === 'string' &&
    ALLOWED_ONBOARDING_CLOSET_CHOICES.has(src.closetChoice)
  ) {
    out.closetChoice = src.closetChoice as OnboardingDraftData['closetChoice'];
  }

  return Object.keys(out).length > 0 ? out : null;
}

export function readOnboardingDraft(
  memberId: string | number | null | undefined,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null
): OnboardingDraftData | null {
  const key = getOnboardingDraftStorageKey(memberId);
  const store = resolveSessionStorage(storage);
  if (!key || !store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    return sanitizeOnboardingDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeOnboardingDraft(
  memberId: string | number | null | undefined,
  draft: OnboardingDraftData | Record<string, unknown>,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null
): boolean {
  const key = getOnboardingDraftStorageKey(memberId);
  const store = resolveSessionStorage(storage);
  if (!key || !store) return false;
  const sanitized = sanitizeOnboardingDraft(draft);
  try {
    if (!sanitized) {
      store.removeItem(key);
      return false;
    }
    store.setItem(key, JSON.stringify(sanitized));
    return true;
  } catch {
    return false;
  }
}

export function clearOnboardingDraft(
  memberId: string | number | null | undefined,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null
): void {
  const key = getOnboardingDraftStorageKey(memberId);
  const store = resolveSessionStorage(storage);
  if (!key || !store) return;
  try {
    store.removeItem(key);
  } catch {
    // ignore storage error
  }
}

export function clearOnboardingDraftsExcept(
  keepMemberId: string | number | null | undefined,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null
): void {
  const store = resolveSessionStorage(storage);
  if (!store) return;
  const keepKey = getOnboardingDraftStorageKey(keepMemberId);
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k && k.startsWith(ONBOARDING_DRAFT_KEY_PREFIX) && k !== keepKey) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      store.removeItem(k);
    }
  } catch {
    // ignore storage error
  }
}

export function isSampleDemoMode(): boolean {
  if (isLiveAppEmbedSession()) {
    return inMemoryEmbedSampleDemo;
  }
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(SAMPLE_DEMO_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSampleDemoMode(enabled: boolean): void {
  const nextEnabled = Boolean(enabled);
  if (isLiveAppEmbedSession()) {
    if (inMemoryEmbedSampleDemo !== nextEnabled) {
      bumpOfflineAuthGeneration();
    }
    inMemoryEmbedSampleDemo = nextEnabled;
    return;
  }
  if (isSampleDemoMode() !== nextEnabled) {
    bumpOfflineAuthGeneration();
  }
  if (enabled) {
    cookieSessionActive = false;
  }
  if (typeof localStorage === 'undefined') return;
  try {
    if (enabled) {
      localStorage.setItem(SAMPLE_DEMO_KEY, '1');
    } else {
      localStorage.removeItem(SAMPLE_DEMO_KEY);
      localStorage.removeItem(SAMPLE_DEMO_MUTATED_KEY);
    }
  } catch {
    // ignore storage write error
  }
}

function isSampleDemoMutated(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(SAMPLE_DEMO_MUTATED_KEY) === '1';
  } catch {
    return false;
  }
}

function markSampleDemoMutated(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SAMPLE_DEMO_MUTATED_KEY, '1');
  } catch {
    // ignore storage write error
  }
}

const STATIC_STANDALONE_BUILD = API_RUNTIME_CONFIG.isStaticStandaloneWithoutApi;

// Accept passes through the worker and is CORS-safelisted. Keep the signal out of URLs and caches.
const APP_OPEN_HEADERS = { Accept: 'application/json;app-open=1' };
let firstBootProbe = true;

export function readBootSession() {
  // App only probes a possible session, including an HttpOnly cookie we can't see yet.
  const opened = firstBootProbe && document.visibilityState === 'visible';
  firstBootProbe = false;
  if (opened) void signalAppResume();
  return apiFetch('/auth/me');
}

// Independent of closet polling, offline sync, and session refresh. Never replay a missed open.
export async function signalAppResume(): Promise<void> {
  if (isEffectivelyOffline() || getPendingLogoutMark() || isSampleDemoMode() || getStoredToken().startsWith('standalone')) return;
  await rawNetworkFetchOnce('/auth/me', { headers: APP_OPEN_HEADERS }).catch(() => {});
}

/**
 * A Gemini route answered 428 AI_CONSENT_REQUIRED: show the one-time consent modal and,
 * if the user agrees, send the same request once more. On "not now" the error propagates
 * and nothing reaches Gemini.
 */
async function rawNetworkFetch(
  path: string,
  options: ApiRequestOptions = {}
): Promise<Record<string, unknown>> {
  try {
    return await rawNetworkFetchOnce(path, options);
  } catch (err) {
    if (!isAiConsentRequiredError(err) || options.signal?.aborted) throw err;
    const granted = await requestAiProcessingConsent();
    if (!granted || options.signal?.aborted) throw err;
    return rawNetworkFetchOnce(path, options);
  }
}

async function rawNetworkFetchOnce(
  path: string,
  options: ApiRequestOptions = {}
): Promise<Record<string, unknown>> {
  if (STATIC_STANDALONE_BUILD) {
    throw new ApiError('Static standalone host', {
      status: 0,
      isBackendUnavailable: true,
    });
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const isAuthPath = normalizedPath.startsWith('/auth/');
  const token = getStoredToken();
  const sampleDemo = isSampleDemoMode();
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };
  const explicitSampleHeader = headers['X-Demo-Mode'] === 'sample';
  if ((!isAuthPath && sampleDemo) || explicitSampleHeader) {
    headers['X-Demo-Mode'] = 'sample';
    delete headers.Authorization;
  } else if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const defaultTimeoutMs = normalizedPath.startsWith('/vton/synthesize')
    ? 120_000
    : normalizedPath === '/garments/vision-analyze' ||
        normalizedPath === '/garments/outfit-ingest' || normalizedPath === '/garments/order-ingest'
      ? 125_000
      : normalizedPath === '/auth/onboarding/analyze-photo' ||
          SERVER_ONLY_LOOKUP_PATHS.has(normalizedPath) ||
          normalizedPath === '/shopping/analyze' ||
          normalizedPath === '/ai/closet-chat' ||
          normalizedPath === '/ai/closet-chat/stream'
        ? 45_000
        : 15_000;
  const { timeoutMs = defaultTimeoutMs, signal: externalSignal, ...fetchInit } = options;
  const controller =
    typeof AbortController !== 'undefined' && timeoutMs > 0 ? new AbortController() : null;
  let didTimeout = false;
  const timerId =
    controller && timeoutMs > 0
      ? setTimeout(() => {
          didTimeout = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const onExternalAbort = () => controller?.abort();
  if (externalSignal && controller) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${normalizedPath}`, {
      credentials: fetchInit.credentials ?? 'same-origin',
      ...fetchInit,
      headers,
      signal: controller ? controller.signal : externalSignal,
    });
    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    const isJson = contentType.includes('application/json');

    // Static hosts / SPA routers / Capacitor WebViews return text/html or non-JSON 200/404/405/5xx when no API server is running.
    // Never treat non-JSON 400/401/403/413/429 gateway rejections as "backend unavailable" so auth/rate-limit errors surface!
    if (!isJson) {
      const isStaticOrGatewayDown =
        res.status === 200 || res.status === 404 || res.status === 405 || res.status >= 500;
      throw new ApiError(
        isStaticOrGatewayDown ? `API 서버 미연결 (${res.status})` : `요청 거부 (${res.status})`,
        {
          status: res.status,
          isBackendUnavailable: isStaticOrGatewayDown,
        }
      );
    }

    const requestMethod = String(fetchInit.method || 'GET').toUpperCase();
    const isReadMethod = requestMethod === 'GET' || requestMethod === 'HEAD';
    const isVtonSynthesizePath = normalizeRequestPathname(normalizedPath) === '/vton/synthesize';
    let data: Record<string, unknown>;
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      if (res.ok && isVtonSynthesizePath) {
        throw new ApiError('서버 응답을 끝까지 받지 못했어요.', {
          status: 0,
          isBackendUnavailable: true,
        });
      }
      if (res.ok && !isReadMethod && res.status !== 204) {
        throw new ApiError('서버 응답을 읽지 못했어요.', {
          status: 0,
          isBackendUnavailable: false,
          isUnreadableAnswer: true,
        });
      }
      data = {};
    }
    if (!res.ok) {
      const errorMessage =
        typeof data.error === 'string' && data.error ? data.error : `요청 실패 (${res.status})`;
      if (
        res.status === 403 &&
        data?.code === 'PERMISSION_DENIED' &&
        typeof window !== 'undefined' &&
        headers['X-Silent-Permission-Check'] !== '1'
      ) {
        window.dispatchEvent(
          new CustomEvent('ainventory:permission-denied', {
            detail: {
              permissionCode:
                typeof data.requiredPermission === 'string' ? data.requiredPermission : undefined,
              message: errorMessage,
              adminContactEmail:
                typeof data.adminContactEmail === 'string' ? data.adminContactEmail : undefined,
            },
          })
        );
      }
      const isVtonGatewayTimeout =
        normalizedPath.startsWith('/vton/') &&
        (res.status === 504 || data?.code === 'UPSTREAM_TIMEOUT');
      throw new ApiError(errorMessage, {
        status: res.status,
        data,
        isTimeout: isVtonGatewayTimeout,
        isBackendUnavailable:
          !isVtonGatewayTimeout && (res.status === 502 || res.status === 503 || res.status === 504),
      });
    }
    return data;
  } catch (err) {
    if (didTimeout) {
      const isVtonCall = normalizedPath.startsWith('/vton/');
      throw new ApiError('서버 응답 시간이 초과되었습니다.', {
        status: isVtonCall ? 408 : 0,
        isTimeout: true,
        isBackendUnavailable: !isVtonCall,
      });
    }
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
    if (externalSignal && controller) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

let explicitlyOffline = false;

export function isEffectivelyOffline(): boolean {
  if (explicitlyOffline) return true;
  if (typeof navigator === 'undefined' || navigator.onLine !== false) return false;
  if (typeof window !== 'undefined') {
    const host = window.location?.hostname || '';
    // Loopback servers (127.0.0.1 / localhost) remain reachable in isolated VMs even when navigator.onLine starts false
    if (host === '127.0.0.1' || host === 'localhost') return false;
  }
  return true;
}

function isLiveTokenCompatibleWithScope(scope: string): boolean {
  const token = getStoredToken();
  if (token) {
    const expectedScope = isLiveAppEmbedSession()
      ? `embed_${token.slice(0, 20)}`
      : token.slice(0, 24);
    return scope === expectedScope;
  }
  return scope === 'default' || scope.startsWith('cookie_');
}

export function flushPendingOfflineSync(): Promise<number> {
  return flushOfflineQueue((p, opts) => rawNetworkFetch(p, opts), {
    isOfflineFn: isEffectivelyOffline,
    getAuthTokenFn: getStoredToken,
    isAuthContextValidFn: (ctx) => isLiveTokenCompatibleWithScope(ctx.userScope),
    isServerOnlyMutationFn: (p, method) => isServerOnlyNoQueueWrite(p, method),
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => {
    explicitlyOffline = true;
  });
  window.addEventListener('online', () => {
    explicitlyOffline = false;
    resetGetFlushBackoff();
    if (getPendingLogoutMark()) {
      void retryPendingLogout();
      return;
    }
    if (!isSampleDemoMode() && (getStoredToken() || isCookieSessionActive())) {
      flushPendingOfflineSync().catch(() => {});
    }
  });
}

function isNetworkOrBackendUnavailable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return true;
  const candidate = err as {
    status?: number;
    isBackendUnavailable?: boolean;
    isUnreadableAnswer?: boolean;
  };
  if (candidate.isUnreadableAnswer) return false;
  return !candidate.status || Boolean(candidate.isBackendUnavailable);
}

function isAuthContextChangedError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status === 0 &&
    !err.isBackendUnavailable &&
    err.message === AUTH_CONTEXT_CHANGED_MESSAGE
  );
}

function coerceApiPayload<T>(payload: Record<string, unknown>): T {
  return payload as T;
}

/**
 * Offline-First + Sample Demo + Standalone Fallback API Client
 * - Mirrors GET responses into IndexedDB (`ainventory_offline_v1`) with user-scope isolation
 * - Preserves local IndexedDB mutations in default sample/local closet mode across GET refreshes
 * - Flushes pending offline mutations BEFORE refreshing online GET caches to prevent clobbering
 * - Falls back to `handleStandaloneApiFallback` on Capacitor APK / static hosts without Express backend
 */
const ONLINE_ONLY_CALENDAR_OFFLINE_MESSAGE = '연결된 뒤에 기록할 수 있어요.';
export const ONLINE_ONLY_GARMENT_PHOTO_UNCONFIRMED_MESSAGE =
  '사진이 저장됐는지 확인하지 못했어요. 연결되면 이 옷을 다시 열어 확인해 주세요.';
export const ACCOUNT_DELETE_UNCONFIRMED_MESSAGE =
  '계정이 삭제됐는지 확인하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.';
const SERVER_ONLY_LOOKUP_PATHS = new Set([
  '/garments/vision-analyze',
  '/garments/outfit-ingest',
  '/garments/order-ingest',
  '/garments/web-lookup',
  '/garments/studio-cutout',
  '/garments/tag-inspect',
  '/garments/url-ingest',
  '/garments/screenshot-ingest',
]);
const SERVER_ONLY_LOOKUP_UNAVAILABLE_MESSAGE = '지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요.';
const SERVER_ONLY_NO_QUEUE_PATHS = new Set([
  '/notifications/push/subscribe',
  '/notifications/prefs',
]);
const SERVER_ONLY_MEMBER_WRITE_PATHS = new Set([
  '/auth/password',
  '/auth/cbt-upgrade-premium',
  '/garments/import-samples',
]);

/** Calls that sign somebody in on this device. */
const SIGN_IN_PATH =
  /^\/auth\/(?:login|site-demo|apple|google|register|register-email|verify-email-code|onboarding-demo|password-reset\/confirm)$/;
const REAL_SIGN_IN_PATH =
  /^\/auth\/(?:login|site-demo|apple|google|register|register-email|onboarding-demo)$/;
const LOCAL_PURGE_RUNNING_MESSAGE =
  '삭제한 계정의 자료를 이 기기에서 지우는 중이에요. 잠시 후 다시 로그인해 주세요.';

/** Writes about the signed-in member, unlike the /auth/ calls that sign somebody in or out. */
const MEMBER_WRITE_PATH =
  /^\/(?:auth\/(?:profile|profile-setup|closet-setup|ai-consent|cbt-upgrade-premium|password|onboarding\/.+)|profile\/config(?:\/.*)?)$/;

function normalizeRequestPathname(path: string): string {
  const withSlash = path.startsWith('/') ? path : `/${path}`;
  const withoutQuery = withSlash.split('?')[0].split('#')[0];
  return withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, '') : withoutQuery;
}

// Signed-in members with a real server session never fall back or queue writes for these paths;
// pure local standalone accounts and sample mode keep their existing behavior.
function isServerOnlyNoQueueWrite(path: string, method: string): boolean {
  if (method === 'GET' || method === 'HEAD') return false;
  const pathname = normalizeRequestPathname(path);
  if (SERVER_ONLY_NO_QUEUE_PATHS.has(pathname)) return true;
  if (isSampleDemoMode() || getStoredToken().startsWith('standalone')) return false;
  if (pathname === '/auth/providers/google') return method === 'DELETE';
  if (SERVER_ONLY_MEMBER_WRITE_PATHS.has(pathname)) return true;
  return pathname.startsWith('/admin/') || pathname.startsWith('/authenticity/');
}

async function assertLocalPurgeOver(): Promise<void> {
  if (!(await waitForLocalPurge())) {
    throw new ApiError(LOCAL_PURGE_RUNNING_MESSAGE, { status: 409 });
  }
}

/** A change that failed after a newer one was already on its way: the newer answer holds the list. */
export class PackingWriteSupersededError extends Error {
  constructor(cause: unknown) {
    super('A newer change to this packing list follows.', { cause });
  }
}

const packingWrites = new Map<number, Promise<unknown>>();

// Each list has its own tail. A superseded response must not replace newer optimistic edits.
export async function writePackingList<T = Record<string, unknown>>(
  id: number,
  options: { method: 'PATCH' | 'DELETE'; body?: string }
): Promise<T | undefined> {
  const auth = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const demo = isSampleDemoMode();
  const send = () => {
    if (!isOfflineAuthContextSameMember(auth) || demo !== isSampleDemoMode()) return undefined;
    return apiFetch<T>(`/packing-lists/${id}`, options);
  };
  const previous = packingWrites.get(id) ?? Promise.resolve();
  const current = previous.then(send, send);
  packingWrites.set(id, current);
  try {
    const reply = await current;
    return packingWrites.get(id) === current ? reply : undefined;
  } catch (error) {
    // The person hears about every change that was not saved, also when a newer one follows.
    throw packingWrites.get(id) === current ? error : new PackingWriteSupersededError(error);
  } finally {
    if (packingWrites.get(id) === current) packingWrites.delete(id);
  }
}

export function apiFetch<T = Record<string, unknown>>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const pathname = normalizeRequestPathname(path);
  const methodUpper = String(options.method || 'GET').toUpperCase();
  const isSignIn = methodUpper !== 'GET' && SIGN_IN_PATH.test(pathname);
  const isPasswordChange = methodUpper !== 'GET' && pathname === '/auth/password';
  if (!isSignIn && pathname !== '/auth/me' && !isPasswordChange) return sendApiRequest<T>(path, options);
  // The caller takes over the session as soon as it has the answer, so the clearing of a deleted
  // member's data must be over both before the request and when the answer is handed over.
  return (async () => {
    if (isPasswordChange) {
      const data = await sendApiRequest<T>(path, options);
      if (data && typeof data === 'object') {
        const payload = data as {
          ok?: unknown;
          sessionRef?: unknown;
          _fromOfflineCache?: unknown;
        };
        if (payload.ok === true && !payload._fromOfflineCache) {
          setCurrentSessionRef(typeof payload.sessionRef === 'string' ? payload.sessionRef : null);
        }
      }
      return data;
    }
    if (isSignIn) await assertLocalPurgeOver();
    const data = isSignIn
      ? await withSessionLock('signin', () => sendApiRequest<T>(path, options))
      : await sendApiRequest<T>(path, options);
    await assertLocalPurgeOver();
    if (data && typeof data === 'object') {
      const payload = data as {
        token?: unknown;
        sessionRef?: unknown;
        user?: { isOfflineFallback?: unknown; isSampleDemo?: unknown } | null;
        _fromOfflineCache?: unknown;
      };
      if (isSignIn && REAL_SIGN_IN_PATH.test(pathname)) {
        const hasRealSession =
          Boolean(payload.token && !String(payload.token).startsWith('standalone')) ||
          Boolean(payload.user && !payload.user.isOfflineFallback && !payload.user.isSampleDemo);
        if (hasRealSession && !payload._fromOfflineCache) {
          clearPendingLogoutMark();
          setCurrentSessionRef(typeof payload.sessionRef === 'string' ? payload.sessionRef : null);
        }
      } else if (pathname === '/auth/me' && !payload._fromOfflineCache && payload.user) {
        setCurrentSessionRef(typeof payload.sessionRef === 'string' ? payload.sessionRef : null);
      }
    }
    return data;
  })();
}

const VTON_ASK_INITIAL_WAIT_MS = 1_500;
const VTON_ASK_POLL_INTERVAL_MS = 5_000;
const VTON_ASK_MAX_WAIT_MS = 130_000;
const VTON_ASK_TIMEOUT_POLL_MS = 30_000;
const VTON_ASK_MAX_POLL_FAILURES = 3;
const VTON_PENDING_ASK_TTL_MS = 10 * 60 * 1_000;
const VTON_PENDING_ASK_MAX = 5;
const VTON_GENERIC_ERROR_MESSAGE = 'VTON 요청 처리 중 오류가 발생했습니다.';

interface PendingVtonAsk {
  authContext: ReturnType<typeof captureOfflineAuthContext>;
  sampleDemo: boolean;
  bodyKey: string;
  askId: string;
  savedAt: number;
}

type RecoverVtonAskOutcome =
  | { kind: 'result'; data: Record<string, unknown> }
  | { kind: 'unresolved'; askId: string }
  | { kind: 'send_new'; askId?: string }
  | { kind: 'expired' }
  | { kind: 'none' };

// Keep up to 5 unresolved asks of the same member in insertion order so retries check the server first.
const pendingVtonAsks = new Map<string, PendingVtonAsk>();

function forgetPendingAsk(entry: PendingVtonAsk): void {
  if (pendingVtonAsks.get(entry.bodyKey) === entry) {
    pendingVtonAsks.delete(entry.bodyKey);
  }
}

function savePendingAsk(entry: PendingVtonAsk): void {
  const first = pendingVtonAsks.values().next().value;
  if (first && !isSameVtonMember(first, entry.sampleDemo)) {
    pendingVtonAsks.clear();
  }
  pendingVtonAsks.delete(entry.bodyKey);
  pendingVtonAsks.set(entry.bodyKey, entry);
  while (pendingVtonAsks.size > VTON_PENDING_ASK_MAX) {
    const oldestKey = pendingVtonAsks.keys().next().value;
    if (oldestKey === undefined) break;
    pendingVtonAsks.delete(oldestKey);
  }
}

function isSameVtonMember(pending: PendingVtonAsk, sampleDemo: boolean): boolean {
  return (
    isOfflineAuthContextSameMember(pending.authContext) &&
    pending.sampleDemo === sampleDemo
  );
}

function stripVtonAskId(bodyObj: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...bodyObj };
  delete rest.askId;
  return rest;
}

function isVtonTimeoutError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    Boolean(err.isTimeout) &&
    (err.status === 408 || err.status === 504)
  );
}

function waitWithAbort(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timerId);
      resolve();
    };
    const timerId = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function generateVtonAskId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parseJsonObjectBody(body: BodyInit | null | undefined): Record<string, unknown> | null {
  if (typeof body !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isVtonAskRunningConflict(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.data?.code === 'VTON_ASK_RUNNING';
}

function isVtonAskNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && !err.isBackendUnavailable;
}

async function recoverVtonAsk(deps: {
  path: string;
  options: ApiRequestOptions;
  bodyObj: Record<string, unknown>;
  askId: string;
  requestOptions: ApiRequestOptions;
  startedAt: number;
  afterTimeout?: boolean;
  checkPending?: boolean;
  fetchSame: (
    targetPath: string,
    fetchOptions?: ApiRequestOptions
  ) => Promise<Record<string, unknown>>;
  assertAuth: () => void;
}): Promise<RecoverVtonAskOutcome> {
  const {
    path,
    options,
    bodyObj,
    startedAt,
    afterTimeout = false,
    checkPending = false,
    fetchSame,
    assertAuth,
  } = deps;
  const signal = options.signal;
  const deadlineAt = startedAt + (afterTimeout ? VTON_ASK_TIMEOUT_POLL_MS : VTON_ASK_MAX_WAIT_MS);
  let currentAskId = deps.askId;
  let currentRequestOptions = deps.requestOptions;
  let postSentAgain = false;
  let consecutivePollFailures = 0;
  let waitMs = checkPending ? 0 : VTON_ASK_INITIAL_WAIT_MS;

  const canContinue = (): boolean => {
    assertAuth();
    return !signal?.aborted;
  };
  const sendSecondPost = async (): Promise<Record<string, unknown> | 'poll' | 'abort'> => {
    postSentAgain = true;
    if (!canContinue()) return 'abort';
    try {
      const data = await fetchSame(path, currentRequestOptions);
      return signal?.aborted ? 'abort' : data;
    } catch (retryErr) {
      if (isAuthContextChangedError(retryErr)) throw retryErr;
      if (signal?.aborted) return 'abort';
      if (isVtonAskRunningConflict(retryErr) || isNetworkOrBackendUnavailable(retryErr)) {
        return 'poll';
      }
      throw retryErr;
    }
  };

  while (true) {
    if (!canContinue()) return { kind: 'none' };
    const remainingMs = deadlineAt - Date.now();
    // An ask that still runs after the whole wait is given up, or the same look would be stuck.
    if (remainingMs <= 0) {
      return checkPending ? { kind: 'expired' } : { kind: 'unresolved', askId: currentAskId };
    }
    if (waitMs > 0) {
      await waitWithAbort(Math.min(waitMs, remainingMs), signal);
      if (!canContinue()) return { kind: 'none' };
      if (Date.now() >= deadlineAt) continue;
    }
    waitMs = VTON_ASK_POLL_INTERVAL_MS;

    let statusData: Record<string, unknown>;
    try {
      statusData = await fetchSame(`/vton/jobs/ask-${currentAskId.toLowerCase()}`, {
        method: 'GET',
        ...(signal ? { signal } : {}),
      });
      consecutivePollFailures = 0;
    } catch (pollErr) {
      if (isAuthContextChangedError(pollErr)) throw pollErr;
      if (signal?.aborted) return { kind: 'none' };
      if (checkPending) {
        if (isVtonAskNotFound(pollErr)) {
          return { kind: 'send_new', askId: currentAskId };
        }
        consecutivePollFailures += 1;
        if (consecutivePollFailures >= VTON_ASK_MAX_POLL_FAILURES) {
          return { kind: 'unresolved', askId: currentAskId };
        }
        continue;
      }
      // After a timeout nothing is sent again by itself, and a late first request may still arrive.
      if (afterTimeout && isVtonAskNotFound(pollErr)) {
        return { kind: 'unresolved', askId: currentAskId };
      }
      if (isVtonAskNotFound(pollErr)) {
        consecutivePollFailures = 0;
        if (postSentAgain) return { kind: 'none' };
        const retryResult = await sendSecondPost();
        if (retryResult === 'abort') return { kind: 'none' };
        if (retryResult !== 'poll') return { kind: 'result', data: retryResult };
        continue;
      }
      // A question that got no usable answer says nothing about the ask itself.
      consecutivePollFailures += 1;
      if (consecutivePollFailures >= VTON_ASK_MAX_POLL_FAILURES) {
        return { kind: 'unresolved', askId: currentAskId };
      }
      continue;
    }

    if (signal?.aborted) return { kind: 'none' };
    const job =
      statusData?.job && typeof statusData.job === 'object' && !Array.isArray(statusData.job)
        ? (statusData.job as Record<string, unknown>)
        : null;
    const status = typeof job?.status === 'string' ? job.status : '';
    if (status === 'queued' || status === 'running') continue;
    if (status === 'completed') {
      if (job?.result && typeof job.result === 'object' && !Array.isArray(job.result)) {
        return { kind: 'result', data: job.result as Record<string, unknown> };
      }
      if (afterTimeout) return { kind: 'none' };
      throw new ApiError('요청 실패 (500)', {
        status: 500,
        data: { quotaRefunded: job?.quotaRefunded },
      });
    }
    if (afterTimeout) return { kind: 'none' };
    // A failure that kept the try is shown first; only a returned try is spent again unasked.
    if (checkPending && status !== 'failed') return { kind: 'unresolved', askId: currentAskId };
    if (checkPending && job?.quotaRefunded === true) return { kind: 'send_new' };
    if (status === 'failed') {
      const rawError = typeof job?.errorMessage === 'string' ? job.errorMessage : '';
      const isDisconnect = rawError === 'vton_client_disconnected';
      if (isDisconnect && job?.quotaRefunded === true && !postSentAgain) {
        currentAskId = generateVtonAskId();
        currentRequestOptions = {
          ...options,
          body: JSON.stringify({ ...bodyObj, askId: currentAskId }),
        };
        const retryResult = await sendSecondPost();
        if (retryResult === 'abort') return { kind: 'none' };
        if (retryResult !== 'poll') return { kind: 'result', data: retryResult };
        continue;
      }
      throw new ApiError(
        !isDisconnect && rawError
          ? rawError
          : isDisconnect
            ? VTON_GENERIC_ERROR_MESSAGE
            : '요청 실패 (500)',
        { status: 500, data: { quotaRefunded: job?.quotaRefunded } }
      );
    }
    return { kind: 'none' };
  }
}

async function sendApiRequest<T = Record<string, unknown>>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const method = String(options.method || 'GET').toUpperCase();
  const normalizedApiPath = path.startsWith('/') ? path : `/${path}`;
  const isAuthEndpoint = normalizedApiPath.startsWith('/auth/');
  const sampleDemo = isSampleDemoMode();
  const requestAuthContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const isGetAuthContextCurrent = (): boolean =>
    isOfflineAuthContextSameMember(requestAuthContext) && isSampleDemoMode() === sampleDemo;
  const getCacheWriteOptions = {
    authContext: requestAuthContext,
    allowSameMemberRefresh: true,
  };
  const assertRequestAuthCurrent = (): void => {
    if (isAuthEndpoint) return;
    // A token refresh of the same member is fine: a fitting can outlast one token.
    if (!isGetAuthContextCurrent()) {
      throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
    }
  };
  const fetchForSameMember = async (
    targetPath: string,
    fetchOptions: ApiRequestOptions = {},
    requireSameMember = false
  ): Promise<Record<string, unknown>> => {
    const data = await rawNetworkFetch(targetPath, fetchOptions);
    if (requireSameMember) {
      if (!isGetAuthContextCurrent()) {
        throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
      }
    } else {
      assertRequestAuthCurrent();
    }
    return data;
  };
  const requestPathname = normalizeRequestPathname(path);
  const isClosetsWrite =
    method !== 'GET' &&
    (requestPathname === '/closets' || requestPathname.startsWith('/closets/'));
  const isClosetInvitationPreviewGet =
    method === 'GET' && requestPathname.startsWith('/closets/invitations/');
  if (isOnlineOnlyCalendarRequest(path, method, options.body)) {
    if (isEffectivelyOffline()) {
      throw new ApiError(ONLINE_ONLY_CALENDAR_OFFLINE_MESSAGE, {
        status: 0,
        isBackendUnavailable: true,
      });
    }
    const isConditionalCalendarPost =
      method === 'POST' && normalizeRequestPathname(path) === '/calendar';
    const conditionalMutationId = isConditionalCalendarPost
      ? String(
          options.headers?.['X-Idempotency-Key'] ||
            options.headers?.['x-idempotency-key'] ||
            generateClientMutationId()
        )
      : undefined;
    const conditionalOptions: ApiRequestOptions = conditionalMutationId
      ? {
          ...options,
          headers: { ...(options.headers || {}), 'X-Idempotency-Key': conditionalMutationId },
        }
      : options;
    try {
      return coerceApiPayload<T>(await fetchForSameMember(path, conditionalOptions));
    } catch (err) {
      if (isAuthContextChangedError(err)) {
        throw err;
      }
      if (isNetworkOrBackendUnavailable(err)) {
        const candidateStatus =
          err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number'
            ? (err as { status: number }).status
            : 0;
        const candidateTimeout =
          err && typeof err === 'object' && Boolean((err as { isTimeout?: unknown }).isTimeout);
        throw new ApiError(ONLINE_ONLY_CALENDAR_OFFLINE_MESSAGE, {
          status: candidateStatus,
          isBackendUnavailable: true,
          ...(candidateTimeout ? { isTimeout: true } : {}),
        });
      }
      throw err;
    }
  }
  if (isOnlineOnlyGarmentPhotoPatch(path, method, options.body)) {
    if (isEffectivelyOffline() || STATIC_STANDALONE_BUILD) {
      throw new ApiError(ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE, {
        status: 0,
        isBackendUnavailable: true,
      });
    }
    try {
      return coerceApiPayload<T>(await fetchForSameMember(path, options, true));
    } catch (err) {
      if (isAuthContextChangedError(err) || options.signal?.aborted) {
        throw err;
      }
      if (isNetworkOrBackendUnavailable(err)) {
        const candidateStatus =
          err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number'
            ? (err as { status: number }).status
            : 0;
        const candidateTimeout =
          err && typeof err === 'object' && Boolean((err as { isTimeout?: unknown }).isTimeout);
        throw new ApiError(ONLINE_ONLY_GARMENT_PHOTO_UNCONFIRMED_MESSAGE, {
          status: candidateStatus,
          isBackendUnavailable: true,
          ...(candidateTimeout ? { isTimeout: true } : {}),
        });
      }
      throw err;
    }
  }
  // Exports can contain decrypted pickup details even when pickup is disabled.
  if (/^\/?account\/export\/?(?:[?#]|$)/i.test(path)) {
    const data = await rawNetworkFetch(path, options);
    const authCurrent =
      method === 'GET'
        ? isGetAuthContextCurrent()
        : isOfflineAuthContextCurrent(requestAuthContext);
    if (!authCurrent) {
      throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
    }
    return coerceApiPayload<T>(data);
  }
  const isPickupEndpoint = path === '/pickup' || path.startsWith('/pickup/');
  if (isPickupEndpoint) {
    if (isEffectivelyOffline()) {
      throw new ApiError('오프라인 상태에서는 방문수거 요청을 처리할 수 없습니다.', {
        status: 0,
        isBackendUnavailable: true,
      });
    }
    return coerceApiPayload<T>(await fetchForSameMember(path, options));
  }
  const isGarmentLifeEndpoint = /^\/garments\/[^/?#]+\/life(?:[/?#]|$)/i.test(normalizedApiPath);
  if (isGarmentLifeEndpoint) {
    if (isEffectivelyOffline()) {
      throw new ApiError('연결된 뒤에 기록할 수 있어요.', {
        status: 0,
        isBackendUnavailable: true,
      });
    }
    return coerceApiPayload<T>(await fetchForSameMember(path, options));
  }
  if (isServerOnlyNoQueueWrite(path, method)) {
    if (isEffectivelyOffline()) {
      throw new ApiError(SERVER_ONLY_LOOKUP_UNAVAILABLE_MESSAGE, {
        status: 0,
        isBackendUnavailable: true,
      });
    }
    try {
      return coerceApiPayload<T>(await fetchForSameMember(path, options, true));
    } catch (err) {
      if (isAuthContextChangedError(err) || options.signal?.aborted) {
        throw err;
      }
      if (isNetworkOrBackendUnavailable(err)) {
        const candidateStatus =
          err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number'
            ? (err as { status: number }).status
            : 0;
        const candidateTimeout =
          err && typeof err === 'object' && Boolean((err as { isTimeout?: unknown }).isTimeout);
        throw new ApiError(SERVER_ONLY_LOOKUP_UNAVAILABLE_MESSAGE, {
          status: candidateStatus,
          isBackendUnavailable: true,
          ...(candidateTimeout ? { isTimeout: true } : {}),
        });
      }
      throw err;
    }
  }
  const isProfileConfigEndpoint = path.startsWith('/profile/config');
  const isAiEndpoint = path.startsWith('/ai/');
  const isStatelessCompute =
    isAiEndpoint ||
    path === '/garments/analyze' ||
    path === '/garments/vision-analyze' ||
    path === '/garments/outfit-ingest' ||
    path === '/garments/order-ingest' ||
    path === '/garments/web-lookup' ||
    path === '/garments/studio-cutout' ||
    path === '/garments/tag-inspect' ||
    path === '/garments/url-ingest' ||
    path === '/garments/screenshot-ingest' ||
    path === '/shopping/analyze' ||
    path === '/shopping-check' ||
    path === '/vton/preview' ||
    path === '/vton/synthesize' ||
    path === '/vton/qc-failure-log';

  // In Sample / Default Local Closet Mode, state mutations persist in local IndexedDB
  // (`/profile/config` is excluded so server-side profile configuration persists on the server)
  if (
    sampleDemo &&
    method !== 'GET' &&
    !isAuthEndpoint &&
    !isProfileConfigEndpoint &&
    !isStatelessCompute &&
    !isClosetsWrite
  ) {
    if (path.startsWith('/garments')) {
      const existingDemo = await readCachedResponse<Record<string, unknown>>(
        'demo:/garments?closet=sample'
      );
      if (!existingDemo) {
        try {
          const seed = await rawNetworkFetch('/garments?closet=sample');
          await writeCachedResponse('demo:/garments?closet=sample', seed);
        } catch {
          const localSeed = await runStandaloneFallback('/garments?closet=sample', {});
          await writeCachedResponse('demo:/garments?closet=sample', localSeed);
        }
      }
    } else if (path.startsWith('/outfits')) {
      const existingOutfits = await readCachedResponse<Record<string, unknown>>(
        'demo:/outfits?closet=sample'
      );
      if (!existingOutfits) {
        try {
          const seed = await rawNetworkFetch('/outfits?closet=sample');
          await writeCachedResponse('demo:/outfits?closet=sample', seed);
        } catch {
          const localSeed = await runStandaloneFallback('/outfits?closet=sample', {});
          await writeCachedResponse('demo:/outfits?closet=sample', localSeed);
        }
      }
    }
    if (!isOfflineAuthContextCurrent(requestAuthContext)) {
      throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
    }
    markSampleDemoMutated();
    return coerceApiPayload<T>(
      await applyOptimisticLocalMutation(
        path,
        method,
        options.body,
        false,
        undefined,
        requestAuthContext
      )
    );
  }

  const isBrowserOffline = isEffectivelyOffline();

  if (method === 'GET') {
    const isLiveStatusEndpoint =
      path === '/vton/status' || path.startsWith('/vton/status?') || path === '/build-info';
    const isLiveWeatherEndpoint =
      path === '/weather/recommendations' ||
      path.startsWith('/weather/recommendations?') ||
      path === '/weather-styling' ||
      path.startsWith('/weather-styling?');
    const skipStaleIdbCache =
      isAuthEndpoint ||
      isLiveStatusEndpoint ||
      isLiveWeatherEndpoint ||
      isClosetInvitationPreviewGet;
    const cacheKey = sampleDemo ? `demo:${path}` : path;
    const isSampleGarmentsRequest = path === '/garments?closet=sample';
    if (sampleDemo && isSampleDemoMutated() && !isProfileConfigEndpoint && !skipStaleIdbCache) {
      const mutatedCached = await readCachedResponse<Record<string, unknown>>(cacheKey);
      if (!isGetAuthContextCurrent()) {
        throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
      }
      if (mutatedCached) {
        if (isSampleGarmentsRequest && Array.isArray(mutatedCached.garments)) {
          const rawList = mutatedCached.garments as GarmentRecord[];
          const mergedList = await mergeMissingCyberDemoGarments(rawList);
          if (!isGetAuthContextCurrent()) {
            throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
          }
          if (mergedList !== rawList) {
            const healedPayload = { ...mutatedCached, garments: mergedList };
            writeCachedResponse(cacheKey, healedPayload, getCacheWriteOptions).catch(() => {});
            return coerceApiPayload<T>(healedPayload);
          }
        }
        return coerceApiPayload<T>(mutatedCached);
      }
    }
    if (isSampleGarmentsRequest && !isSampleDemoMutated()) {
      const prefetched = getPrefetchedSampleGarments();
      if (prefetched && prefetched.length > 0 && hasAllCyberDemoShowcaseGarments(prefetched)) {
        return coerceApiPayload<T>({ garments: prefetched, _fromPrefetch: true });
      }
      if (sampleGarmentsPrefetchInFlight) {
        const awaited = await sampleGarmentsPrefetchInFlight.catch(() => []);
        if (awaited.length > 0) {
          return coerceApiPayload<T>({ garments: awaited, _fromPrefetch: true });
        }
      }
    }
    if (isBrowserOffline) {
      if (!skipStaleIdbCache) {
        const cachedRes = await readCachedResponseWithStatus<Record<string, unknown>>(cacheKey);
        if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
          throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
        }
        if (cachedRes.status === 'expired_shared') {
          throw new ApiError(cachedRes.message, {
            status: 0,
            data: { code: SHARED_CLOSET_OFFLINE_EXPIRED_CODE },
            isBackendUnavailable: true,
          });
        }
        const cached = cachedRes.status === 'hit' ? cachedRes.data : null;
        if (cached) {
          if (isSampleGarmentsRequest && Array.isArray(cached.garments)) {
            const rawList = cached.garments as GarmentRecord[];
            const mergedList = await mergeMissingCyberDemoGarments(rawList);
            if (!isGetAuthContextCurrent()) {
              throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
            }
            if (mergedList !== rawList) {
              const healedPayload = { ...cached, garments: mergedList };
              writeCachedResponse(cacheKey, healedPayload, getCacheWriteOptions).catch(() => {});
              return coerceApiPayload<T>({ ...healedPayload, _fromOfflineCache: true });
            }
          }
          return coerceApiPayload<T>({ ...cached, _fromOfflineCache: true });
        }
      }
      const localData = await runStandaloneFallback(path, options);
      if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
        throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
      }
      if (!skipStaleIdbCache) {
        await writeCachedResponse(cacheKey, localData, {
          ...getCacheWriteOptions,
          preserveServerFreshness: true,
        }).catch(() => {});
      }
      return coerceApiPayload<T>({ ...localData, _fromOfflineCache: true });
    }
    try {
      // Wait for any in-flight flush & drain queued offline mutations BEFORE fetching
      // so post-reconnect GETs never read empty server state or clobber local cache.
      let remainingQueuedAfterFlush = 0;
      if (!sampleDemo && !isLiveAppEmbedSession() && (getStoredToken() || isCookieSessionActive())) {
        await waitForOfflineSyncSettled();
        if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
          throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
        }
        const queuedCount = await getQueuedMutationCount().catch(() => 0);
        if (queuedCount > 0) {
          if (Date.now() < nextGetFlushAt) {
            remainingQueuedAfterFlush = queuedCount;
          } else {
            await flushPendingOfflineSync().catch(() => 0);
            await waitForOfflineSyncSettled();
            if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
              throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
            }
            remainingQueuedAfterFlush = await getQueuedMutationCount().catch(() => 0);
            if (remainingQueuedAfterFlush > 0) {
              getFlushFailures += 1;
              nextGetFlushAt = Date.now() + Math.min(30000 * 2 ** (getFlushFailures - 1), 600000);
            } else {
              resetGetFlushBackoff();
            }
          }
        }
        if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
          throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
        }
      }
      let data = await rawNetworkFetch(path, options);
      if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
        throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
      }
      if (isSampleGarmentsRequest && Array.isArray(data?.garments) && data.garments.length > 0) {
        const rawList = data.garments as GarmentRecord[];
        const mergedList = await mergeMissingCyberDemoGarments(rawList);
        if (!isGetAuthContextCurrent()) {
          throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
        }
        if (mergedList !== rawList) {
          data = { ...data, garments: mergedList };
        }
        sampleGarmentsPrefetchCache = {
          garments: mergedList,
          fetchedAt: Date.now(),
        };
      }
      const shouldPreservePendingCache =
        !skipStaleIdbCache &&
        remainingQueuedAfterFlush > 0 &&
        (await hasQueuedMutationAffectingPath(path).catch(() => true));
      if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
        throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
      }
      const isOverviewGet =
        !sampleDemo && !isAuthEndpoint && requestPathname === '/closets';
      const isGarmentDetailOrSub = /^\/garments\/-?\d+(?:\/|$)/.test(requestPathname);
      const singleClosetKey =
        !sampleDemo && !isAuthEndpoint && !isGarmentDetailOrSub
          ? extractClosetKeyFromCacheKey(cacheKey)
          : '';
      if (shouldPreservePendingCache) {
        if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
          throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
        }
        if (isOverviewGet) {
          await recordClosetsOverviewFromServer(data, getCacheWriteOptions).catch(() => {});
        } else if (singleClosetKey && singleClosetKey !== 'sample') {
          const verdict = await checkClosetCacheAccess(cacheKey, {
            authContext: requestAuthContext,
          });
          if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
            throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
          }
          if (verdict === 'allowed') {
            await recordClosetServerAnswer(singleClosetKey, getCacheWriteOptions).catch(() => {});
          }
        }
        const pendingCached = await readCachedResponse<Record<string, unknown>>(cacheKey);
        if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
          throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
        }
        if (pendingCached) {
          return coerceApiPayload<T>({ ...pendingCached, _fromOfflineCache: true });
        }
      }
      if (!skipStaleIdbCache) {
        if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
          throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
        }
        if (isClosetScopedCacheKey(cacheKey)) {
          let accessVerdict = await checkClosetCacheAccess(cacheKey, {
            authContext: requestAuthContext,
          });
          if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
            throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
          }
          if (
            accessVerdict === 'unknown' &&
            canRetryUnknownClosetAccess(cacheKey, { authContext: requestAuthContext })
          ) {
            accessVerdict = await checkClosetCacheAccess(cacheKey, {
              authContext: requestAuthContext,
            });
            if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
              throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
            }
          }
          if (accessVerdict === 'refused') {
            throw new ApiError('이 공유 옷장을 더 볼 수 없어요.', {
              status: 403,
              data: { code: 'CLOSET_ACCESS_REVOKED' },
              isBackendUnavailable: false,
            });
          }
          if (
            accessVerdict === 'unknown' &&
            hasLocalClosetDenialOrGenChange(cacheKey, { authContext: requestAuthContext })
          ) {
            throw new ApiError('옷장을 확인하지 못했어요. 다시 시도해 주세요.', {
              status: 0,
              data: { code: 'CLOSET_ACCESS_UNCONFIRMED' },
              isBackendUnavailable: false,
            });
          }
        }
        if (isOverviewGet) {
          await recordClosetsOverviewFromServer(data, getCacheWriteOptions).catch(() => {});
        } else if (singleClosetKey && singleClosetKey !== 'sample') {
          await recordClosetServerAnswer(singleClosetKey, getCacheWriteOptions).catch(() => {});
        }
        if (!shouldPreservePendingCache) {
          writeCachedResponse(cacheKey, data, {
            ...getCacheWriteOptions,
            fromServer: true,
          }).catch(() => {});
        }
      }
      return coerceApiPayload<T>(data);
    } catch (err) {
      if (
        isAuthContextChangedError(err) ||
        (err instanceof ApiError && err.data?.code === 'CLOSET_ACCESS_UNCONFIRMED')
      ) {
        throw err;
      }
      // Resilient recovery for public sample closet even if an expired/stale Bearer token returned 401/403
      if (isSampleGarmentsRequest) {
        try {
          let sampleRetry = await rawNetworkFetch('/garments?closet=sample', {
            headers: { 'X-Demo-Mode': 'sample' },
            timeoutMs: 4500,
          });
          if (Array.isArray(sampleRetry?.garments) && sampleRetry.garments.length > 0) {
            const rawList = sampleRetry.garments as GarmentRecord[];
            const mergedList = await mergeMissingCyberDemoGarments(rawList);
            if (mergedList !== rawList) {
              sampleRetry = { ...sampleRetry, garments: mergedList };
            }
            if (!isGetAuthContextCurrent()) {
              throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
            }
            sampleGarmentsPrefetchCache = {
              garments: mergedList,
              fetchedAt: Date.now(),
            };
            writeCachedResponse('demo:/garments?closet=sample', sampleRetry).catch(() => {});
            return coerceApiPayload<T>(sampleRetry);
          }
        } catch (retryErr) {
          if (
            retryErr instanceof ApiError &&
            retryErr.message === AUTH_CONTEXT_CHANGED_MESSAGE
          ) {
            throw retryErr;
          }
          // Fall through to cached / standalone sample garments fallback
        }
        const localSample = await runStandaloneFallback('/garments?closet=sample', options);
        return coerceApiPayload<T>({ ...localSample, _fromOfflineCache: true });
      }
      // Network failure or missing backend fallback (never swallow genuine HTTP 401/4xx JSON API errors)
      if (isNetworkOrBackendUnavailable(err)) {
        if (!skipStaleIdbCache) {
          const cachedRes = await readCachedResponseWithStatus<Record<string, unknown>>(cacheKey);
          if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
            throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
          }
          if (cachedRes.status === 'expired_shared') {
            throw new ApiError(cachedRes.message, {
              status: 0,
              data: { code: SHARED_CLOSET_OFFLINE_EXPIRED_CODE },
              isBackendUnavailable: true,
            });
          }
          if (cachedRes.status === 'hit') {
            return coerceApiPayload<T>({ ...cachedRes.data, _fromOfflineCache: true });
          }
        }
        const localData = await runStandaloneFallback(path, options);
        if (!isAuthEndpoint && !isGetAuthContextCurrent()) {
          throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
        }
        if (!skipStaleIdbCache) {
          await writeCachedResponse(cacheKey, localData, {
            ...getCacheWriteOptions,
            preserveServerFreshness: true,
          }).catch(() => {});
        }
        return coerceApiPayload<T>({ ...localData, _fromOfflineCache: true });
      }
      throw err;
    }
  }

  // Stateless compute endpoints (/garments/analyze, /shopping/analyze, /shopping-check)
  // never enqueue into mutation_queue; fall back to local vision/similarity compute when offline
  if (isClosetsWrite || isStatelessCompute) {
    if (path === '/vton/qc-failure-log') {
      if (isBrowserOffline) {
        return coerceApiPayload<T>({ ok: false, logged: false });
      }
      try {
        return coerceApiPayload<T>(await fetchForSameMember(path, options));
      } catch (err) {
        if (isAuthContextChangedError(err)) {
          throw err;
        }
        if (isNetworkOrBackendUnavailable(err)) {
          return coerceApiPayload<T>({ ok: false, logged: false });
        }
        throw err;
      }
    }
    if (SERVER_ONLY_LOOKUP_PATHS.has(path) || isClosetsWrite) {
      if (isBrowserOffline) {
        throw new ApiError(SERVER_ONLY_LOOKUP_UNAVAILABLE_MESSAGE, {
          status: 0,
          isBackendUnavailable: true,
        });
      }
      try {
        return coerceApiPayload<T>(await fetchForSameMember(path, options));
      } catch (err) {
        if (isAuthContextChangedError(err) || options.signal?.aborted) {
          throw err;
        }
        if (
          err instanceof ApiError &&
          (err.isTimeout || !isNetworkOrBackendUnavailable(err) || err.data !== undefined)
        ) {
          throw err;
        }
        throw new ApiError(SERVER_ONLY_LOOKUP_UNAVAILABLE_MESSAGE, {
          status: err instanceof ApiError ? err.status ?? 0 : 0,
          isBackendUnavailable: true,
        });
      }
    }
    const isVtonPost = path === '/vton/synthesize' && method === 'POST';
    const rawVtonBodyObj = isVtonPost ? parseJsonObjectBody(options.body) : null;
    const vtonBodyWithoutAskId = rawVtonBodyObj ? stripVtonAskId(rawVtonBodyObj) : null;
    const vtonBodyKey = vtonBodyWithoutAskId ? JSON.stringify(vtonBodyWithoutAskId) : null;
    let matchedPending: PendingVtonAsk | null = null;
    if (isVtonPost && pendingVtonAsks.size > 0) {
      const now = Date.now();
      for (const [key, entry] of Array.from(pendingVtonAsks.entries())) {
        if (!isSameVtonMember(entry, sampleDemo)) {
          pendingVtonAsks.clear();
          break;
        }
        if (now - entry.savedAt > VTON_PENDING_ASK_TTL_MS) {
          pendingVtonAsks.delete(key);
        }
      }
      if (vtonBodyKey !== null) {
        matchedPending = pendingVtonAsks.get(vtonBodyKey) ?? null;
      }
    }
    if (isBrowserOffline) {
      assertRequestAuthCurrent();
      const localData = await runStandaloneFallback(path, options);
      assertRequestAuthCurrent();
      return coerceApiPayload<T>(localData);
    }
    let reusePendingAskId: string | null = null;
    if (matchedPending && vtonBodyWithoutAskId) {
      let pendingOutcome: RecoverVtonAskOutcome;
      try {
        pendingOutcome = await recoverVtonAsk({
          path,
          options,
          bodyObj: vtonBodyWithoutAskId,
          askId: matchedPending.askId,
          requestOptions: options,
          startedAt: Date.now(),
          checkPending: true,
          fetchSame: (targetPath, fetchOptions) => fetchForSameMember(targetPath, fetchOptions),
          assertAuth: assertRequestAuthCurrent,
        });
      } catch (pendingErr) {
        if (isAuthContextChangedError(pendingErr)) {
          pendingVtonAsks.clear();
        } else {
          forgetPendingAsk(matchedPending);
        }
        throw pendingErr;
      }
      if (pendingOutcome.kind === 'result') {
        forgetPendingAsk(matchedPending);
        return coerceApiPayload<T>(pendingOutcome.data);
      }
      if (pendingOutcome.kind === 'send_new') {
        // A request sent again with the same number stays remembered until an answer comes.
        if (!pendingOutcome.askId) forgetPendingAsk(matchedPending);
        if (isEffectivelyOffline()) {
          assertRequestAuthCurrent();
          const fallbackData = await runStandaloneFallback(path, options);
          assertRequestAuthCurrent();
          return coerceApiPayload<T>(fallbackData);
        }
        if (pendingOutcome.askId) {
          reusePendingAskId = pendingOutcome.askId;
        }
      } else {
        if (pendingOutcome.kind === 'expired') {
          forgetPendingAsk(matchedPending);
        }
        assertRequestAuthCurrent();
        const fallbackData = await runStandaloneFallback(path, options);
        assertRequestAuthCurrent();
        return coerceApiPayload<T>(fallbackData);
      }
    }
    const vtonAskId = vtonBodyWithoutAskId ? reusePendingAskId || generateVtonAskId() : null;
    const vtonRequestOptions: ApiRequestOptions =
      vtonBodyWithoutAskId && vtonAskId
        ? { ...options, body: JSON.stringify({ ...vtonBodyWithoutAskId, askId: vtonAskId }) }
        : options;
    const vtonStartedAt = vtonAskId ? Date.now() : 0;
    const rememberPending = (askId: string): void => {
      if (!vtonBodyKey || !isGetAuthContextCurrent()) return;
      savePendingAsk({
        authContext: requestAuthContext,
        sampleDemo,
        bodyKey: vtonBodyKey,
        askId,
        savedAt: vtonStartedAt,
      });
    };
    try {
      const answer = await fetchForSameMember(path, vtonRequestOptions);
      if (vtonBodyKey) pendingVtonAsks.delete(vtonBodyKey);
      return coerceApiPayload<T>(answer);
    } catch (err) {
      if (isAuthContextChangedError(err)) {
        throw err;
      }
      const isTimeoutErr = isVtonTimeoutError(err);
      const isRunningConflict = isVtonAskRunningConflict(err);
      if (
        vtonAskId &&
        vtonBodyWithoutAskId &&
        (isNetworkOrBackendUnavailable(err) || isTimeoutErr || isRunningConflict) &&
        !options.signal?.aborted
      ) {
        if (isEffectivelyOffline()) {
          rememberPending(vtonAskId);
        } else {
          const recovered = await recoverVtonAsk({
            path,
            options,
            bodyObj: vtonBodyWithoutAskId,
            askId: vtonAskId,
            requestOptions: vtonRequestOptions,
            startedAt: isTimeoutErr ? Date.now() : vtonStartedAt,
            afterTimeout: isTimeoutErr,
            fetchSame: (targetPath, fetchOptions) => fetchForSameMember(targetPath, fetchOptions),
            assertAuth: assertRequestAuthCurrent,
          });
          if (recovered.kind === 'result') {
            if (vtonBodyKey) pendingVtonAsks.delete(vtonBodyKey);
            return coerceApiPayload<T>(recovered.data);
          }
          if (recovered.kind === 'unresolved') {
            rememberPending(recovered.askId);
          }
        }
        if (isTimeoutErr) {
          throw err;
        }
      }
      if (isNetworkOrBackendUnavailable(err) || isRunningConflict) {
        assertRequestAuthCurrent();
        const fallbackData = await runStandaloneFallback(path, options);
        assertRequestAuthCurrent();
        return coerceApiPayload<T>(fallbackData);
      }
      throw err;
    }
  }

  // Write / Auth / Profile Config / Economy Ledger operations (POST / PUT / PATCH / DELETE)
  const isEconomyEndpoint = path === '/user/economy' || path.startsWith('/user/economy/');
  const normalizedWritePath = normalizeRequestPathname(path);
  const isSignedInProfileWrite =
    !sampleDemo &&
    options.headers?.['X-Demo-Mode'] !== 'sample' &&
    Boolean(getStoredToken() || isCookieSessionActive()) &&
    (normalizedWritePath === '/auth/profile' || normalizedWritePath === '/profile/config');
  if (isAiEndpoint && isBrowserOffline) {
    throw new ApiError('오프라인 상태에서는 AI 요청을 보낼 수 없습니다.', {
      status: 0,
      isBackendUnavailable: true,
    });
  }
  if (isEconomyEndpoint && isBrowserOffline) {
    throw new ApiError('오프라인 상태에서는 경제 거래를 처리할 수 없습니다.', {
      status: 0,
      isBackendUnavailable: true,
    });
  }
  if (isSignedInProfileWrite && isBrowserOffline) {
    throw new ApiError('인터넷에 연결된 뒤에 계정에 저장할 수 있어요.', {
      status: 0,
      isBackendUnavailable: true,
    });
  }
  const isIdempotentPost =
    method === 'POST' &&
    (path === '/calendar' ||
      path === '/outfits' ||
      path === '/garments' ||
      path === '/packing-lists' ||
      /^\/garments\/-?\d+\/wear$/.test(path));
  const clientMutationId = isIdempotentPost
    ? String(
        options.headers?.['X-Idempotency-Key'] ||
          options.headers?.['x-idempotency-key'] ||
          generateClientMutationId()
      )
    : undefined;
  const writeOptions: ApiRequestOptions = clientMutationId
    ? { ...options, headers: { ...(options.headers || {}), 'X-Idempotency-Key': clientMutationId } }
    : options;

  if (
    !isAuthEndpoint &&
    !isProfileConfigEndpoint &&
    !isAiEndpoint &&
    !isEconomyEndpoint &&
    !isSignedInProfileWrite &&
    isBrowserOffline
  ) {
    if (!isOfflineAuthContextCurrent(requestAuthContext)) {
      throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
    }
    return coerceApiPayload<T>(
      await applyOptimisticLocalMutation(
        path,
        method,
        options.body,
        true,
        clientMutationId,
        requestAuthContext
      )
    );
  }
  const isMemberWritePath = MEMBER_WRITE_PATH.test(normalizeRequestPathname(path));
  const assertMemberWriteCurrent = (): void => {
    if (!isMemberWritePath) return;
    if (!isGetAuthContextCurrent()) {
      throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
    }
  };
  if (isProfileConfigEndpoint && isBrowserOffline) {
    return coerceApiPayload<T>(
      await runStandaloneFallback(path, options, assertMemberWriteCurrent)
    );
  }

  try {
    const data = await rawNetworkFetch(path, writeOptions);
    if (
      method === 'DELETE' &&
      normalizeRequestPathname(path) === '/auth/account' &&
      (!data || typeof data !== 'object' || data.ok !== true || data.purged !== true)
    ) {
      throw new ApiError(ACCOUNT_DELETE_UNCONFIRMED_MESSAGE, {
        status: 200,
        ...(data && typeof data === 'object' ? { data } : {}),
      });
    }
    assertMemberWriteCurrent();
    if (
      !isAuthEndpoint &&
      !(isMemberWritePath
        ? isGetAuthContextCurrent()
        : isOfflineAuthContextCurrent(requestAuthContext))
    ) {
      throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
    }
    return coerceApiPayload<T>(data);
  } catch (err) {
    const isLogoutPath = normalizeRequestPathname(path) === '/auth/logout';
    const isAccountDelete =
      method === 'DELETE' && normalizeRequestPathname(path) === '/auth/account';
    if (
      err instanceof ApiError &&
      err.isUnreadableAnswer &&
      isAccountDelete &&
      !getStoredToken().startsWith('standalone')
    ) {
      throw new ApiError(ACCOUNT_DELETE_UNCONFIRMED_MESSAGE, {
        status: 200,
        isUnreadableAnswer: true,
      });
    }
    if (isSignedInProfileWrite && !isGetAuthContextCurrent()) {
      throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
    }
    if (isAuthContextChangedError(err) || isAiEndpoint || isEconomyEndpoint || isSignedInProfileWrite) {
      throw err;
    }
    if (isNetworkOrBackendUnavailable(err)) {
      if (isLogoutPath) {
        throw err;
      }
      if (
        isAccountDelete &&
        !getStoredToken().startsWith('standalone')
      ) {
        const candidateStatus =
          err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number'
            ? (err as { status: number }).status
            : 0;
        const candidateTimeout =
          err && typeof err === 'object' && Boolean((err as { isTimeout?: unknown }).isTimeout);
        throw new ApiError(ACCOUNT_DELETE_UNCONFIRMED_MESSAGE, {
          status: candidateStatus,
          isBackendUnavailable: true,
          ...(candidateTimeout ? { isTimeout: true } : {}),
        });
      }
      if (isAuthEndpoint || isProfileConfigEndpoint || path === '/garments/import-samples') {
        if (
          path === '/garments/import-samples' &&
          !isOfflineAuthContextCurrent(requestAuthContext)
        ) {
          throw err;
        }
        const res = await runStandaloneFallback(path, options, assertMemberWriteCurrent);
        assertMemberWriteCurrent();
        if (path === '/garments/import-samples' && Array.isArray(res.garments)) {
          if (!isOfflineAuthContextCurrent(requestAuthContext)) {
            throw err;
          }
          const first = res.garments[0] as GarmentRecord | undefined;
          const targetCloset = first?.closet_owner || 'sample';
          await writeCachedResponse(
            `/garments?closet=${encodeURIComponent(targetCloset)}`,
            { garments: res.garments },
            { authContext: requestAuthContext }
          ).catch(() => {});
        }
        return coerceApiPayload<T>(res);
      }
      if (!isOfflineAuthContextCurrent(requestAuthContext)) {
        throw err;
      }
      return coerceApiPayload<T>(
        await applyOptimisticLocalMutation(
          path,
          method,
          options.body,
          true,
          clientMutationId,
          requestAuthContext
        )
      );
    }
    throw err;
  }
}

export { CATEGORIES, SUBCATEGORIES_BY_CAT, COLOR_PALETTE, SEASONS, CITY_COORDS };

export function formatKRW(num: number | string | null | undefined): string {
  const n = Number(num) || 0;
  return `₩${n.toLocaleString('ko-KR')}`;
}

export type ItemTierCode = 'ICONIC' | 'LEGENDARY' | 'EPIC' | 'RARE' | 'COMMON';

export interface ItemTierSummary {
  tier: ItemTierCode;
  labelKo: string;
  color: string;
  score: number;
}

export function computeItemTier(
  item: Partial<GarmentRecord> | null | undefined,
  personalColor = ''
): ItemTierSummary {
  if (!item) {
    return { tier: 'COMMON', labelKo: '일반', color: '#86868B', score: 50 };
  }
  const wears = Number(item.wear_count) || 0;
  const price = Number(item.price) || 0;
  const cpw = costPerWear(price, wears);
  const isFav = Boolean(item.is_favorite);

  let score = 52;
  if (isFav) score += 22;
  if (wears >= 18) score += 24;
  else if (wears >= 10) score += 16;
  else if (wears >= 5) score += 9;

  if (cpw !== null && cpw <= 9000) score += 14;
  else if (cpw !== null && cpw <= 16000) score += 8;

  if (item.water_resistant) score += 5;

  if (personalColor) {
    const notes = String(item.notes || '');
    const pcLabels = getPersonalColorLabels(personalColor);
    if (
      notes.includes(personalColor) ||
      (pcLabels.ko && notes.includes(pcLabels.ko)) ||
      (pcLabels.en && notes.toLowerCase().includes(pcLabels.en.toLowerCase()))
    ) {
      score += 8;
    }
  }

  if (score >= 90 || (isFav && wears >= 16)) {
    return { tier: 'ICONIC', labelKo: '아이코닉', color: '#1D1D1F', score };
  }
  if (score >= 78) {
    return { tier: 'LEGENDARY', labelKo: '프리미엄', color: '#3A3A3C', score };
  }
  if (score >= 66) {
    return { tier: 'EPIC', labelKo: '핵심', color: '#48484A', score };
  }
  if (score >= 56) {
    return { tier: 'RARE', labelKo: '자주 착용', color: '#636366', score };
  }
  return { tier: 'COMMON', labelKo: '기본', color: '#8E8E93', score };
}
