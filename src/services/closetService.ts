import {
  ApiError,
  apiFetch,
  getConfiguredApiBaseUrl,
  getStoredToken,
  isEffectivelyOffline,
  isSampleDemoMode,
  isStaticStandaloneWithoutApi,
} from '../utils/api.ts';
import { detectAppBasePath } from '../utils/appRouter.ts';
import {
  captureOfflineAuthContext,
  recordClosetsOverviewFromServer,
} from '../utils/offlineSync.ts';

export type ClosetInviteMode = 'invite' | 'merge';
export type ClosetInviteChannel = 'email' | 'message' | 'link';
export type OwnershipScope = 'personal' | 'shared';
export type WishlistPriority = 'high' | 'medium' | 'low';

export interface ClosetMember {
  userId: number;
  username: string;
  displayName: string;
  role: 'owner' | 'editor';
  isMe: boolean;
  joinedAt: string;
}

export interface PendingClosetInvitation {
  id: number;
  mode: ClosetInviteMode;
  channel: ClosetInviteChannel;
  inviteeEmail?: string | null;
  sharedClosetName: string | null;
  inviteeHidden?: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface RealClosetSummary {
  id: number;
  closetKey: string;
  closetType: 'personal' | 'shared';
  name: string;
  myRole: 'owner' | 'editor';
  isDefaultPersonal: boolean;
  itemCount: number;
  memberCount: number;
  members: ClosetMember[];
  pendingInvitations: PendingClosetInvitation[];
  othersItemCount?: number;
  leaveDestinationClosetKey?: string | null;
  leaveDestinationClosetName?: string | null;
  leaveKeepsCloset?: boolean;
  leave_plan?: string | null;
}

export type LeaveClosetResponse =
  | (ClosetsOverview & {
      reclaimedCount: number;
      movedOthersCount?: number;
      keptAsPersonal?: boolean;
      destinationClosetKey?: string | null;
      refreshed?: boolean;
    })
  | {
      ok: true;
      refreshed: false;
      reclaimedCount?: number;
      movedOthersCount?: number;
      keptAsPersonal?: boolean;
      destinationClosetKey?: string | null;
    };

export interface WishlistClosetSummary {
  id: number;
  closetKey: string | null;
  closetType: 'wishlist';
  name: string;
  isPrivate: true;
  itemCount: number;
  totalPrice: number;
}

export interface ClosetsOverview {
  realClosets: RealClosetSummary[];
  wishlistCloset: WishlistClosetSummary;
}

export type InvitationPreview =
  | {
      valid: false;
      status: 'pending' | 'accepted' | 'revoked' | 'expired';
    }
  | {
      valid: false;
      status: 'accepted';
      acceptedByMe: true;
      closetKey: string;
      closetName: string;
      mode: ClosetInviteMode;
    }
  | {
      valid: true;
      status: 'pending';
      emailMismatch: true;
    }
  | {
      valid: true;
      status: 'pending';
      emailMismatch?: false;
      mode: ClosetInviteMode;
      inviterName: string;
      closetName: string;
      inviterItemCount: number;
      myPersonalItemCount: number;
      alreadyMember: boolean;
      closetKey?: string;
      isInviterSelf: boolean;
      expiresAt: string;
    };

export interface CreateInvitationResponse extends ClosetsOverview {
  ok: boolean;
  invitation: {
    id: number;
    closetId: number;
    closetKey: string;
    closetName: string;
    mode: ClosetInviteMode;
    channel: ClosetInviteChannel;
    inviteeEmail: string | null;
    expiresAt: string;
    status: string;
  };
  inviteUrl: string;
  invitePath: string;
  delivery: string;
  emailSent: boolean;
}

export interface AcceptInvitationResponse extends ClosetsOverview {
  ok: boolean;
  mode: ClosetInviteMode;
  closet: {
    id: number;
    closetKey: string;
    closetType: 'shared';
    name: string;
  };
  mergedCount: number;
}

const PENDING_INVITE_KEY = 'ainventory_pending_invite_token';
const ACTIVE_CLOSET_STORAGE_PREFIX = 'ainventory_active_real_closet_u';

export function savePendingInviteToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = String(token || '').trim();
    if (!clean) {
      window.sessionStorage.removeItem(PENDING_INVITE_KEY);
      return;
    }
    window.sessionStorage.setItem(PENDING_INVITE_KEY, clean);
  } catch {
    // ignore storage quota errors
  }
}

export function loadPendingInviteToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_INVITE_KEY);
    return raw ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function clearPendingInviteToken(): void {
  savePendingInviteToken(null);
}

export function loadStoredRealClosetKey(userId?: number | null): string | null {
  if (typeof window === 'undefined' || !userId || userId <= 0) return null;
  try {
    const raw = window.localStorage.getItem(`${ACTIVE_CLOSET_STORAGE_PREFIX}${userId}`);
    return raw ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveStoredRealClosetKey(userId: number | null | undefined, closetKey: string): void {
  if (typeof window === 'undefined' || !userId || userId <= 0 || !closetKey) return;
  try {
    window.localStorage.setItem(`${ACTIVE_CLOSET_STORAGE_PREFIX}${userId}`, closetKey);
  } catch {
    // ignore storage quota errors
  }
}

export function isWishlistClosetKey(closetKey?: string | null): boolean {
  return /^wishlist_u\d+$/.test(String(closetKey || '').trim());
}

export async function fetchClosetsOverview(): Promise<ClosetsOverview> {
  const res = (await apiFetch('/closets')) as Partial<ClosetsOverview> | null;
  return {
    realClosets: Array.isArray(res?.realClosets) ? res.realClosets : [],
    wishlistCloset: res?.wishlistCloset ?? {
      id: 0,
      closetKey: null,
      closetType: 'wishlist',
      name: '사고 싶은 옷',
      isPrivate: true,
      itemCount: 0,
      totalPrice: 0,
    },
  };
}

export async function createSharedClosetApi(name: string): Promise<ClosetsOverview & { closet: { closetKey: string; name: string } }> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const res = await apiFetch<ClosetsOverview & { closet: { closetKey: string; name: string } }>(
    '/closets',
    {
      method: 'POST',
      body: JSON.stringify({ name }),
    }
  );
  await recordClosetsOverviewFromServer(res, {
    authContext,
    allowSameMemberRefresh: true,
  }).catch(() => {});
  return res;
}

export const CLOSET_OFFLINE_CODE = 'CLOSET_OFFLINE';
export const INVITE_URL_MISSING_CODE = 'INVITE_URL_MISSING';

function isUnavailableNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return true;
  const candidate = err as { status?: number; isBackendUnavailable?: boolean };
  return !candidate.status || Boolean(candidate.isBackendUnavailable);
}

function buildClosetRequestHeaders(): Record<string, string> {
  const token = getStoredToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (isSampleDemoMode()) {
    headers['X-Demo-Mode'] = 'sample';
  } else if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function isUncertainClosetError(
  err: unknown,
  queuedCode: string = CLOSET_OFFLINE_CODE
): boolean {
  if (err instanceof InviteOfflineError) return err.code === queuedCode;
  if (err instanceof ApiError) {
    return (
      !err.status ||
      err.status >= 500 ||
      Boolean(err.isBackendUnavailable) ||
      Boolean(err.isTimeout)
    );
  }
  return true;
}

// Bypasses apiFetch's offline queue so closet and invite writes never replay later.
async function fetchClosetOnlineOnly<T>(
  path: string,
  options: { method: string; body?: string; timeoutMs?: number }
): Promise<T> {
  const offlineMessage = '인터넷에 연결된 뒤에 다시 시도해 주세요.';
  if (isEffectivelyOffline() || isStaticStandaloneWithoutApi()) {
    throw new InviteOfflineError(CLOSET_OFFLINE_CODE, offlineMessage);
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const headers = buildClosetRequestHeaders();
  const timeoutMs = options.timeoutMs ?? 15_000;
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

  try {
    const res = await fetch(`${getConfiguredApiBaseUrl()}${normalizedPath}`, {
      credentials: 'same-origin',
      method: options.method,
      body: options.body,
      headers,
      signal: controller ? controller.signal : undefined,
    });
    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      const isDown =
        res.status === 200 || res.status === 404 || res.status === 405 || res.status >= 500;
      throw new ApiError(isDown ? `API 서버 미연결 (${res.status})` : `요청 거부 (${res.status})`, {
        status: res.status,
        isBackendUnavailable: isDown,
      });
    }
    let raw: unknown = null;
    let invalidJson = false;
    try {
      raw = await res.json();
    } catch {
      invalidJson = true;
    }
    const data =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    if (!res.ok) {
      const errorMessage =
        typeof data.error === 'string' && data.error ? data.error : `요청 실패 (${res.status})`;
      if (res.status === 403 && data.code === 'PERMISSION_DENIED' && typeof window !== 'undefined') {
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
      throw new ApiError(errorMessage, {
        status: res.status,
        data,
        isBackendUnavailable: res.status === 502 || res.status === 503 || res.status === 504,
      });
    }
    if (invalidJson) {
      throw new InviteOfflineError(CLOSET_OFFLINE_CODE, offlineMessage);
    }
    if (data.offlineQueued) {
      throw new InviteOfflineError(CLOSET_OFFLINE_CODE, offlineMessage);
    }
    return (data as unknown) as T;
  } catch (err) {
    if (err instanceof InviteOfflineError) throw err;
    if (didTimeout || isUnavailableNetworkError(err)) {
      throw new InviteOfflineError(CLOSET_OFFLINE_CODE, offlineMessage);
    }
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

export function assertLiveCreatedInvitation(res: unknown): CreateInvitationResponse {
  const record = res && typeof res === 'object' ? (res as Record<string, unknown>) : null;
  const inviteUrl = typeof record?.inviteUrl === 'string' ? record.inviteUrl.trim() : '';
  if (!record || Boolean(record.offlineQueued) || !inviteUrl) {
    throw new InviteOfflineError(
      INVITE_URL_MISSING_CODE,
      '초대 링크를 만들지 못했어요. 다시 시도해 주세요.'
    );
  }
  return {
    ...(res as CreateInvitationResponse),
    inviteUrl,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function assertLiveClosetsOverview<T extends ClosetsOverview>(
  res: unknown,
  options?: { requireReclaimedCount?: boolean }
): T {
  const record = isPlainRecord(res) ? res : null;
  const wishlist = record && isPlainRecord(record.wishlistCloset) ? record.wishlistCloset : null;
  const hasReclaimedCount =
    !options?.requireReclaimedCount ||
    (typeof record?.reclaimedCount === 'number' &&
      Number.isInteger(record.reclaimedCount) &&
      record.reclaimedCount >= 0);
  if (
    !record ||
    Boolean(record.offlineQueued) ||
    !Array.isArray(record.realClosets) ||
    !wishlist ||
    wishlist.closetType !== 'wishlist' ||
    !hasReclaimedCount
  ) {
    throw new InviteOfflineError(
      CLOSET_OFFLINE_CODE,
      '서버 응답을 확인하지 못했어요. 다시 시도해 주세요.'
    );
  }
  return res as T;
}

// Bypasses apiFetch's offline cache so post-write checks see live server state.
export async function fetchFreshClosetsOverview(): Promise<ClosetsOverview> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const raw = await fetchClosetOnlineOnly<unknown>('/closets', {
    method: 'GET',
    timeoutMs: 15_000,
  });
  const overview = assertLiveClosetsOverview<ClosetsOverview>(raw);
  await recordClosetsOverviewFromServer(overview, {
    authContext,
    allowSameMemberRefresh: true,
  }).catch(() => {});
  return overview;
}

export async function fetchFreshInvitationPreview(
  token: string
): Promise<InvitationPreview | null> {
  try {
    const raw = await fetchClosetOnlineOnly<unknown>(
      `/closets/invitations/${encodeURIComponent(token)}`,
      { method: 'GET', timeoutMs: 15_000 }
    );
    return assertLiveInvitationPreview(raw).invitation;
  } catch {
    return null;
  }
}

export async function renameClosetApi(closetKey: string, name: string): Promise<ClosetsOverview> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const res = await fetchClosetOnlineOnly<unknown>(`/closets/${encodeURIComponent(closetKey)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
  const overview = assertLiveClosetsOverview<ClosetsOverview>(res);
  await recordClosetsOverviewFromServer(overview, {
    authContext,
    allowSameMemberRefresh: true,
  }).catch(() => {});
  return overview;
}

export async function leaveSharedClosetApi(
  closetKey: string,
  reclaimOwnedItems = true,
  expectedPlan?: string | null
): Promise<LeaveClosetResponse> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const payload: { reclaimOwnedItems: boolean; expectedPlan?: string } = { reclaimOwnedItems };
  if (typeof expectedPlan === 'string' && expectedPlan.trim()) {
    payload.expectedPlan = expectedPlan.trim();
  }
  const res = await fetchClosetOnlineOnly<unknown>(
    `/closets/${encodeURIComponent(closetKey)}/leave`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  const data = isPlainRecord(res) ? res : null;
  if (data && data.ok === true && data.refreshed === false && !Array.isArray(data.realClosets)) {
    return {
      ok: true,
      refreshed: false,
      reclaimedCount: typeof data.reclaimedCount === 'number' ? data.reclaimedCount : undefined,
      movedOthersCount:
        typeof data.movedOthersCount === 'number' ? data.movedOthersCount : undefined,
      keptAsPersonal: Boolean(data.keptAsPersonal),
      destinationClosetKey:
        typeof data.destinationClosetKey === 'string' ? data.destinationClosetKey : null,
    };
  }
  const overview = assertLiveClosetsOverview<
    ClosetsOverview & {
      reclaimedCount: number;
      movedOthersCount?: number;
      keptAsPersonal?: boolean;
      destinationClosetKey?: string | null;
      refreshed?: boolean;
    }
  >(res, {
    requireReclaimedCount: true,
  });
  await recordClosetsOverviewFromServer(overview, {
    authContext,
    allowSameMemberRefresh: true,
  }).catch(() => {});
  return overview;
}

export async function removeClosetMemberApi(
  closetKey: string,
  userId: number
): Promise<ClosetsOverview & { reclaimedCount: number }> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const res = await fetchClosetOnlineOnly<unknown>(
    `/closets/${encodeURIComponent(closetKey)}/members/${encodeURIComponent(String(userId))}`,
    { method: 'DELETE' }
  );
  const overview = assertLiveClosetsOverview<ClosetsOverview & { reclaimedCount: number }>(res, {
    requireReclaimedCount: true,
  });
  await recordClosetsOverviewFromServer(overview, {
    authContext,
    allowSameMemberRefresh: true,
  }).catch(() => {});
  return overview;
}

export async function createClosetInvitationApi(params: {
  closetKey: string;
  mode: ClosetInviteMode;
  channel: ClosetInviteChannel;
  inviteeEmail?: string;
  sharedClosetName?: string;
  lang?: string;
}): Promise<CreateInvitationResponse> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const basePath = detectAppBasePath();
  const res = await fetchClosetOnlineOnly<unknown>('/closets/invitations', {
    method: 'POST',
    body: JSON.stringify({
      ...params,
      basePath: basePath === '/app' ? '/app' : '',
    }),
  });
  const created = assertLiveCreatedInvitation(res);
  await recordClosetsOverviewFromServer(created, {
    authContext,
    allowSameMemberRefresh: true,
  }).catch(() => {});
  return created;
}

export const INVITE_PREVIEW_OFFLINE_CODE = 'INVITE_PREVIEW_OFFLINE';
export const INVITE_ACCEPT_OFFLINE_CODE = 'INVITE_ACCEPT_OFFLINE';
export const INVITE_ACCEPT_QUEUED_CODE = 'INVITE_ACCEPT_QUEUED';

export class InviteOfflineError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'InviteOfflineError';
    this.code = code;
  }
}

export function assertLiveInvitationPreview(res: unknown): { invitation: InvitationPreview } {
  const record = res && typeof res === 'object' ? (res as Record<string, unknown>) : null;
  if (
    !record ||
    Boolean(record._fromOfflineCache) ||
    !record.invitation ||
    typeof record.invitation !== 'object' ||
    Array.isArray(record.invitation)
  ) {
    throw new InviteOfflineError(
      INVITE_PREVIEW_OFFLINE_CODE,
      '연결을 확인한 뒤 초대 링크를 다시 열어 주세요.'
    );
  }
  return res as { invitation: InvitationPreview };
}

export function assertLiveInvitationAccept(res: unknown): AcceptInvitationResponse {
  const record = res && typeof res === 'object' ? (res as Record<string, unknown>) : null;
  const closet =
    record?.closet && typeof record.closet === 'object' && !Array.isArray(record.closet)
      ? (record.closet as Record<string, unknown>)
      : null;
  const closetKey = typeof closet?.closetKey === 'string' ? closet.closetKey.trim() : '';
  if (!record || Boolean(record.offlineQueued) || !closetKey) {
    throw new InviteOfflineError(
      INVITE_ACCEPT_QUEUED_CODE,
      '서버에 닿지 않아 아직 수락되지 않았어요. 연결되면 다시 시도해요.'
    );
  }
  return res as AcceptInvitationResponse;
}

export async function fetchInvitationPreviewApi(token: string): Promise<{ invitation: InvitationPreview }> {
  const res = await apiFetch<unknown>(`/closets/invitations/${encodeURIComponent(token)}`);
  return assertLiveInvitationPreview(res);
}

export async function acceptClosetInvitationApi(token: string): Promise<AcceptInvitationResponse> {
  if (isEffectivelyOffline()) {
    throw new InviteOfflineError(
      INVITE_ACCEPT_OFFLINE_CODE,
      '연결된 뒤에 초대를 수락할 수 있어요.'
    );
  }
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const res = await apiFetch<unknown>(`/closets/invitations/${encodeURIComponent(token)}/accept`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const accepted = assertLiveInvitationAccept(res);
  await recordClosetsOverviewFromServer(accepted, {
    authContext,
    allowSameMemberRefresh: true,
  }).catch(() => {});
  return accepted;
}

export async function revokeClosetInvitationApi(invitationId: number): Promise<ClosetsOverview> {
  const authContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
  const res = await fetchClosetOnlineOnly<unknown>(
    `/closets/invitations/${encodeURIComponent(String(invitationId))}`,
    { method: 'DELETE' }
  );
  const overview = assertLiveClosetsOverview<ClosetsOverview>(res);
  await recordClosetsOverviewFromServer(overview, {
    authContext,
    allowSameMemberRefresh: true,
  }).catch(() => {});
  return overview;
}

export async function promoteWishlistGarmentApi(
  garmentId: number,
  params: {
    targetClosetKey: string;
    ownershipScope: OwnershipScope;
    purchaseDate?: string;
    purchaseStore?: string;
    captureProofToken?: string;
    originalFrontData?: string;
    receiptImageData?: string;
    outfitsToo?: boolean;
  }
): Promise<{
  ok: boolean;
  garment: Record<string, unknown>;
  ownershipProofMethod?: 'live_camera' | 'receipt';
  receiptMeta?: Record<string, unknown> | null;
  xpAward?: Record<string, unknown> | null;
}> {
  return apiFetch(`/garments/${encodeURIComponent(String(garmentId))}/promote-to-closet`, {
    method: 'POST',
    body: JSON.stringify(params),
    timeoutMs: 20000,
  });
}

export function buildInviteShareMessage(options: {
  inviterName: string;
  closetName: string;
  mode: ClosetInviteMode;
  inviteUrl: string;
  lang?: string;
}): string {
  const isEn = options.lang === 'en';
  if (isEn) {
    return options.mode === 'merge'
      ? `${options.inviterName} invited you to merge wardrobes into "${options.closetName}" on A inventory. Open the link to sign up and join right away:\n${options.inviteUrl}`
      : `${options.inviterName} invited you to share "${options.closetName}" on A inventory. Open the link to sign up and join right away:\n${options.inviteUrl}`;
  }
  return options.mode === 'merge'
    ? `${options.inviterName}님이 "${options.closetName}"으로 서로의 옷장을 합치자고 초대했어요. 링크를 열면 가입부터 옷장 입장까지 바로 이어집니다.\n${options.inviteUrl}`
    : `${options.inviterName}님이 "${options.closetName}" 옷장에 초대했어요. 링크를 열면 가입부터 옷장 입장까지 바로 이어집니다.\n${options.inviteUrl}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

export async function shareInviteViaMessage(options: {
  inviterName: string;
  closetName: string;
  mode: ClosetInviteMode;
  inviteUrl: string;
  lang?: string;
}): Promise<'shared' | 'sms' | 'copied' | 'copy_failed'> {
  const text = buildInviteShareMessage(options);
  const title =
    options.lang === 'en'
      ? `A inventory · ${options.closetName}`
      : `A inventory · ${options.closetName} 초대`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title,
        text,
        url: options.inviteUrl,
      });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return 'shared';
      }
    }
  }

  const isMobile =
    typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
  if (isMobile && typeof window !== 'undefined') {
    const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    const sep = isIos ? '&' : '?';
    window.location.href = `sms:${sep}body=${encodeURIComponent(text)}`;
    return 'sms';
  }

  const copied = await copyTextToClipboard(text);
  return copied ? 'copied' : 'copy_failed';
}
