import { ApiError, apiFetch, getStoredToken } from '../utils/api.ts';
import {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  type OfflineAuthContext,
  captureOfflineAuthContext,
  isOfflineAuthContextSameMember,
} from '../utils/offlineSync.ts';
import {
  GUEST_DEVICE_OWNER_ID,
  isGuestOnMemberDevice,
  normalizeDeviceMemberId,
  getCurrentDeviceMemberId,
} from './deviceOwner.ts';
import {
  type DominantHand,
  isValidHandednessToken,
  normalizeHandedness,
  resolveBagCarrySide,
} from './handednessProfile.ts';

export const PROFILE_CONFIG_KEY_STORAGE = 'ainventory_profile_config_key_v1';
export const PROFILE_HANDEDNESS_CACHE_STORAGE = 'ainventory_server_handedness_v1';
export const PROFILE_CONFIG_UPDATED_EVENT = 'ainventory:profile-config-updated';
const PROFILE_SAVE_UNCONFIRMED_MESSAGE = '계정에 저장하지 못했어요. 다시 시도해 주세요.';

export interface ServerProfileConfig {
  profileKey: string;
  userId: number | null;
  handedness: DominantHand;
  handednessLabel: 'right-handed' | 'left-handed';
  bagCarrySide: 'left' | 'right';
  mirrorBagAsset: boolean;
  hasStoredRecord: boolean;
  updatedAt: string | null;
  stale?: boolean;
}

interface ProfileConfigEnvelope {
  ok?: boolean;
  config?: Partial<ServerProfileConfig> | null;
  offlineQueued?: boolean;
  _fromOfflineCache?: boolean;
}

export type QueuedProfileSaveResult<T> =
  | { status: 'completed'; value: T }
  | { status: 'superseded' };

export class ProfileSaveSupersededError extends Error {
  readonly code = 'PROFILE_SAVE_SUPERSEDED';

  constructor() {
    super('더 새로운 저장 요청으로 대체되었어요.');
    this.name = 'ProfileSaveSupersededError';
  }
}

export function isProfileSaveSupersededError(err: unknown): boolean {
  return (
    err instanceof ProfileSaveSupersededError ||
    Boolean(
      err &&
        typeof err === 'object' &&
        (err as { code?: unknown }).code === 'PROFILE_SAVE_SUPERSEDED'
    )
  );
}

interface PendingMemberSave {
  run: () => void;
  supersede: () => void;
}

interface MemberSaveQueueState {
  running: boolean;
  pending: PendingMemberSave | null;
}

const memberSaveQueues = new Map<string, MemberSaveQueueState>();
const memberProfileRevisions = new Map<string, number>();

function resolveMemberQueueKey(memberId: string | number | null | undefined): string {
  return normalizeDeviceMemberId(memberId) || GUEST_DEVICE_OWNER_ID;
}

export function getMemberProfileRevision(
  memberId: string | number | null | undefined
): number {
  const queueKey = resolveMemberQueueKey(memberId);
  return memberProfileRevisions.get(queueKey) ?? 0;
}

export function bumpMemberProfileRevision(
  memberId: string | number | null | undefined
): number {
  const queueKey = resolveMemberQueueKey(memberId);
  const next = (memberProfileRevisions.get(queueKey) ?? 0) + 1;
  memberProfileRevisions.set(queueKey, next);
  return next;
}

export function hasPendingMemberProfileSave(
  memberId: string | number | null | undefined
): boolean {
  const queueKey = resolveMemberQueueKey(memberId);
  const queue = memberSaveQueues.get(queueKey);
  return Boolean(queue && (queue.running || queue.pending));
}

function drainMemberSaveQueue(queueKey: string): void {
  const queue = memberSaveQueues.get(queueKey);
  if (!queue || queue.running) return;
  const next = queue.pending;
  if (!next) {
    memberSaveQueues.delete(queueKey);
    return;
  }
  queue.pending = null;
  queue.running = true;
  next.run();
}

/**
 * Serializes profile saves per member. While one save is running, only the newest
 * waiting save is kept; any earlier waiting save resolves with `{ status: 'superseded' }`.
 */
export function enqueueMemberProfileSave<T>(
  memberId: string | number | null | undefined,
  task: () => Promise<T>
): Promise<QueuedProfileSaveResult<T>> {
  const queueKey = resolveMemberQueueKey(memberId);
  let queue = memberSaveQueues.get(queueKey);
  if (!queue) {
    queue = { running: false, pending: null };
    memberSaveQueues.set(queueKey, queue);
  }
  const activeQueue = queue;
  bumpMemberProfileRevision(queueKey);

  return new Promise<QueuedProfileSaveResult<T>>((resolve, reject) => {
    const entry: PendingMemberSave = {
      supersede: () => resolve({ status: 'superseded' }),
      run: () => {
        bumpMemberProfileRevision(queueKey);
        let promise: Promise<T>;
        try {
          promise = Promise.resolve(task());
        } catch (err) {
          promise = Promise.reject(err);
        }
        promise
          .then(
            (value) => resolve({ status: 'completed', value }),
            (err) => reject(err)
          )
          .finally(() => {
            const current = memberSaveQueues.get(queueKey);
            if (!current) return;
            current.running = false;
            drainMemberSaveQueue(queueKey);
          });
      },
    };

    if (activeQueue.pending) {
      activeQueue.pending.supersede();
    }
    activeQueue.pending = entry;
    drainMemberSaveQueue(queueKey);
  });
}

function sanitizeClientProfileKey(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_:-]/g, '')
    .slice(0, 64);
  return cleaned || '';
}

export function getOrCreateClientProfileKey(): string {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 'default';
  }
  try {
    const existing = sanitizeClientProfileKey(
      window.localStorage.getItem(PROFILE_CONFIG_KEY_STORAGE)
    );
    if (existing) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `client_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`
        : `client_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(PROFILE_CONFIG_KEY_STORAGE, generated);
    return generated;
  } catch {
    return 'default';
  }
}

export function getCachedServerHandedness(fallback: DominantHand = 'right'): DominantHand {
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback;
  }
  try {
    const raw = window.localStorage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE);
    return normalizeHandedness(raw, fallback);
  } catch {
    return fallback;
  }
}

function writeCachedServerHandedness(handedness: DominantHand): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PROFILE_HANDEDNESS_CACHE_STORAGE, handedness);
  } catch {
    // ignore storage write error
  }
}

/** True only when the server's answer names the member the save was sent for. */
export function isMatchingServerUserId(
  configUserId: unknown,
  expectedMemberId: string
): boolean {
  const expected = normalizeDeviceMemberId(expectedMemberId);
  if (!expected || expected === GUEST_DEVICE_OWNER_ID) {
    return configUserId === null || configUserId === undefined;
  }
  if (typeof configUserId === 'number') {
    return Number.isFinite(configUserId) && configUserId > 0 && String(configUserId) === expected;
  }
  if (typeof configUserId === 'string') {
    const trimmed = configUserId.trim();
    return Boolean(trimmed) && trimmed === expected;
  }
  return false;
}

type ServerUserLike = { readonly id?: unknown };

/**
 * Merges a server user into the signed-in one. An answer about another member, or one that names
 * nobody, changes nothing: it may have arrived after a switch of accounts.
 */
export function mergeServerUser<T extends ServerUserLike>(
  current: T | null | undefined,
  incoming: Partial<T> | null | undefined
): T | null {
  if (!incoming || incoming.id === null || incoming.id === undefined) return current ?? null;
  if (!current) return isMatchingServerUserId(incoming.id, getCurrentDeviceMemberId()) ? (incoming as T) : null;
  return isMatchingServerUserId(incoming.id, String(current.id ?? '')) ? { ...current, ...incoming } : current;
}

function validateServerProfileConfigResponse(
  res: ProfileConfigEnvelope | null | undefined,
  expectedMemberId: string
): Partial<ServerProfileConfig> {
  if (!res || typeof res !== 'object') {
    throw new ApiError(PROFILE_SAVE_UNCONFIRMED_MESSAGE, { status: 0 });
  }
  if (res.offlineQueued || res._fromOfflineCache) {
    throw new ApiError(PROFILE_SAVE_UNCONFIRMED_MESSAGE, {
      status: 0,
      isBackendUnavailable: true,
    });
  }
  if (res.ok === false) {
    throw new ApiError(PROFILE_SAVE_UNCONFIRMED_MESSAGE, { status: 0 });
  }
  const config = res.config;
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new ApiError(PROFILE_SAVE_UNCONFIRMED_MESSAGE, { status: 0 });
  }
  if (!isValidHandednessToken(config.handedness)) {
    throw new ApiError(PROFILE_SAVE_UNCONFIRMED_MESSAGE, { status: 0 });
  }
  if (!isMatchingServerUserId(config.userId, expectedMemberId)) {
    throw new ApiError(PROFILE_SAVE_UNCONFIRMED_MESSAGE, { status: 0 });
  }
  return config;
}

function normalizeServerProfileConfigPayload(
  raw: Partial<ServerProfileConfig> | null | undefined,
  fallbackHandedness: DominantHand = 'right'
): ServerProfileConfig {
  const handedness = normalizeHandedness(raw?.handedness, fallbackHandedness);
  const profileKey = sanitizeClientProfileKey(raw?.profileKey) || getOrCreateClientProfileKey();
  return {
    profileKey,
    userId: typeof raw?.userId === 'number' ? raw.userId : null,
    handedness,
    handednessLabel: handedness === 'left' ? 'left-handed' : 'right-handed',
    bagCarrySide: resolveBagCarrySide(handedness),
    mirrorBagAsset: handedness === 'left',
    hasStoredRecord: Boolean(raw?.hasStoredRecord),
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

function emitProfileConfigUpdated(config: ServerProfileConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(PROFILE_CONFIG_UPDATED_EVENT, { detail: config })
    );
  } catch {
    // ignore event dispatch failure
  }
}

/**
 * Explicitly fetches the server-side profile configuration (`GET /api/profile/config`)
 * to resolve `handedness` (default: `'right'`) before rendering the VTON character.
 */
export async function fetchServerProfileConfig(
  fallbackHandedness: DominantHand = 'right'
): Promise<ServerProfileConfig> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const startRevision = getMemberProfileRevision(authContext.memberId);
  const profileKey = getOrCreateClientProfileKey();
  const localFallback = getCachedServerHandedness(fallbackHandedness);
  const buildStaleConfig = (): ServerProfileConfig => ({
    ...normalizeServerProfileConfigPayload(
      { profileKey, hasStoredRecord: false },
      getCachedServerHandedness(fallbackHandedness)
    ),
    stale: true,
  });
  try {
    const res = await apiFetch<ProfileConfigEnvelope>('/profile/config', {
      method: 'GET',
      headers: {
        'X-Profile-Key': profileKey,
      },
    });
    if (
      !isOfflineAuthContextSameMember(authContext) ||
      getMemberProfileRevision(authContext.memberId) !== startRevision ||
      hasPendingMemberProfileSave(authContext.memberId) ||
      res?._fromOfflineCache ||
      res?.offlineQueued ||
      res?.ok === false ||
      !res?.config ||
      typeof res.config !== 'object' ||
      Array.isArray(res.config) ||
      !isValidHandednessToken(res.config.handedness) ||
      !isMatchingServerUserId(res.config.userId, authContext.memberId)
    ) {
      return buildStaleConfig();
    }
    const normalized = normalizeServerProfileConfigPayload(res.config, localFallback);
    if (!isGuestOnMemberDevice()) {
      writeCachedServerHandedness(normalized.handedness);
    }
    return normalized;
  } catch {
    return buildStaleConfig();
  }
}

async function executeSaveServerHandednessConfig(
  handedness: DominantHand,
  authContext: OfflineAuthContext
): Promise<ServerProfileConfig> {
  if (!isOfflineAuthContextSameMember(authContext)) {
    throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
  }
  bumpMemberProfileRevision(authContext.memberId);
  const profileKey = getOrCreateClientProfileKey();
  const res = await apiFetch<ProfileConfigEnvelope>('/profile/config', {
    method: 'PUT',
    headers: {
      'X-Profile-Key': profileKey,
    },
    body: JSON.stringify({
      profileKey,
      handedness,
      expectedMemberId: authContext.memberId === GUEST_DEVICE_OWNER_ID ? undefined : Number(authContext.memberId),
    }),
  });
  if (!isOfflineAuthContextSameMember(authContext)) {
    throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
  }
  const serverConfig = validateServerProfileConfigResponse(res, authContext.memberId);
  const normalized = normalizeServerProfileConfigPayload(
    serverConfig,
    normalizeHandedness(serverConfig.handedness, 'right')
  );
  if (!isOfflineAuthContextSameMember(authContext)) {
    throw new ApiError(AUTH_CONTEXT_CHANGED_MESSAGE, { status: 0 });
  }
  bumpMemberProfileRevision(authContext.memberId);
  if (!isGuestOnMemberDevice()) {
    writeCachedServerHandedness(normalized.handedness);
    emitProfileConfigUpdated(normalized);
  }
  return normalized;
}

/**
 * Persists the user's handedness preference (`'right'` | `'left'` | `'right-handed'` | `'left-handed'`)
 * to the server-side profile configuration (`PUT /api/profile/config`).
 */
export async function saveServerHandednessConfig(
  rawHandedness: DominantHand | 'right-handed' | 'left-handed' | string,
  options?: { skipQueue?: boolean }
): Promise<ServerProfileConfig> {
  const handedness = normalizeHandedness(rawHandedness, 'right');
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  if (options?.skipQueue) {
    return executeSaveServerHandednessConfig(handedness, authContext);
  }
  const queued = await enqueueMemberProfileSave(authContext.memberId, () =>
    executeSaveServerHandednessConfig(handedness, authContext)
  );
  if (queued.status === 'superseded') {
    throw new ProfileSaveSupersededError();
  }
  return queued.value;
}

export type ProfileStudioSaveStepKey = 'handedness' | 'body' | 'skin';

export interface ProfileStudioSaveStep {
  key: ProfileStudioSaveStepKey;
  run: (ctx: { confirmedHandedness: DominantHand | null }) => Promise<unknown>;
}

export interface ProfileStudioCommitPayload {
  savedStepKeys: ProfileStudioSaveStepKey[];
  confirmedHandedness: DominantHand | null;
  allSucceeded: boolean;
}

export interface RunProfileStudioSaveParams {
  memberId?: string | number | null;
  steps: ProfileStudioSaveStep[];
  commitConfirmed: (payload: ProfileStudioCommitPayload) => void;
  isUiActive?: () => boolean;
  onUiSuccess?: (payload: ProfileStudioCommitPayload) => void;
  onUiError?: (err: unknown, payload: ProfileStudioCommitPayload) => void;
  onUiFinally?: () => void;
}

export type RunProfileStudioSaveResult =
  | { status: 'completed'; savedStepKeys: ProfileStudioSaveStepKey[]; allSucceeded: boolean }
  | { status: 'failed'; savedStepKeys: ProfileStudioSaveStepKey[]; error: unknown }
  | { status: 'superseded' }
  | { status: 'auth_changed'; savedStepKeys: ProfileStudioSaveStepKey[] };

/**
 * Runs profile save steps sequentially inside the member's single save queue.
 * Nothing is committed locally before the server confirms each step, and closing
 * the sheet does not skip confirming succeeded steps or dropping failed ones.
 */
export async function runProfileStudioSave(
  params: RunProfileStudioSaveParams
): Promise<RunProfileStudioSaveResult> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const queueMemberId = params.memberId ?? authContext.memberId;
  const isUiActive = params.isUiActive ?? (() => true);

  try {
    const queued = await enqueueMemberProfileSave<RunProfileStudioSaveResult>(
      queueMemberId,
      async () => {
        if (!isOfflineAuthContextSameMember(authContext)) {
          return { status: 'auth_changed', savedStepKeys: [] };
        }
        const savedStepKeys: ProfileStudioSaveStepKey[] = [];
        let confirmedHandedness: DominantHand | null = null;
        let serverConfirmedAll = false;
        try {
          for (const step of params.steps) {
            if (!isOfflineAuthContextSameMember(authContext)) {
              return { status: 'auth_changed', savedStepKeys };
            }
            const res = await step.run({ confirmedHandedness });
            if (!isOfflineAuthContextSameMember(authContext)) {
              return { status: 'auth_changed', savedStepKeys };
            }
            if (step.key === 'handedness') {
              const rawHand =
                res && typeof res === 'object'
                  ? (res as { handedness?: unknown }).handedness
                  : undefined;
              if (isValidHandednessToken(rawHand)) {
                confirmedHandedness = normalizeHandedness(rawHand, 'right');
              }
            }
            savedStepKeys.push(step.key);
          }

          if (!isOfflineAuthContextSameMember(authContext)) {
            return { status: 'auth_changed', savedStepKeys };
          }
          serverConfirmedAll = true;
          bumpMemberProfileRevision(authContext.memberId);
          const payload: ProfileStudioCommitPayload = {
            savedStepKeys,
            confirmedHandedness,
            allSucceeded: true,
          };
          params.commitConfirmed(payload);
          if (isUiActive()) {
            params.onUiSuccess?.(payload);
          }
          return { status: 'completed', savedStepKeys, allSucceeded: true };
        } catch (err) {
          if (!isOfflineAuthContextSameMember(authContext)) {
            return { status: 'auth_changed', savedStepKeys };
          }
          const payload: ProfileStudioCommitPayload = {
            savedStepKeys,
            confirmedHandedness,
            allSucceeded: serverConfirmedAll,
          };
          if (!serverConfirmedAll && savedStepKeys.length > 0) {
            params.commitConfirmed(payload);
          }
          if (isUiActive()) {
            params.onUiError?.(err, payload);
          }
          return { status: 'failed', savedStepKeys, error: err };
        }
      }
    );

    if (queued.status === 'superseded') {
      return { status: 'superseded' };
    }
    return queued.value;
  } finally {
    if (isUiActive()) {
      params.onUiFinally?.();
    }
  }
}
