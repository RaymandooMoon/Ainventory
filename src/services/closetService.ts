import { apiFetch } from '../utils/api.ts';
import { detectAppBasePath } from '../utils/appRouter.ts';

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
  inviteeEmail: string | null;
  sharedClosetName: string | null;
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
}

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
  return apiFetch('/closets', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export async function renameClosetApi(closetKey: string, name: string): Promise<ClosetsOverview> {
  return apiFetch(`/closets/${encodeURIComponent(closetKey)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

export async function leaveSharedClosetApi(
  closetKey: string,
  reclaimOwnedItems = true
): Promise<ClosetsOverview & { reclaimedCount: number }> {
  return apiFetch(`/closets/${encodeURIComponent(closetKey)}/leave`, {
    method: 'POST',
    body: JSON.stringify({ reclaimOwnedItems }),
  });
}

export async function removeClosetMemberApi(
  closetKey: string,
  userId: number
): Promise<ClosetsOverview & { reclaimedCount: number }> {
  return apiFetch(
    `/closets/${encodeURIComponent(closetKey)}/members/${encodeURIComponent(String(userId))}`,
    { method: 'DELETE' }
  );
}

export async function createClosetInvitationApi(params: {
  closetKey: string;
  mode: ClosetInviteMode;
  channel: ClosetInviteChannel;
  inviteeEmail?: string;
  sharedClosetName?: string;
  lang?: string;
}): Promise<CreateInvitationResponse> {
  const basePath = detectAppBasePath();
  return apiFetch('/closets/invitations', {
    method: 'POST',
    body: JSON.stringify({
      ...params,
      basePath: basePath === '/app' ? '/app' : '',
    }),
  });
}

export async function fetchInvitationPreviewApi(token: string): Promise<{ invitation: InvitationPreview }> {
  return apiFetch(`/closets/invitations/${encodeURIComponent(token)}`);
}

export async function acceptClosetInvitationApi(token: string): Promise<AcceptInvitationResponse> {
  return apiFetch(`/closets/invitations/${encodeURIComponent(token)}/accept`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function revokeClosetInvitationApi(invitationId: number): Promise<ClosetsOverview> {
  return apiFetch(`/closets/invitations/${encodeURIComponent(String(invitationId))}`, {
    method: 'DELETE',
  });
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
}): Promise<'shared' | 'sms' | 'copied'> {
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

  await copyTextToClipboard(text);
  return 'copied';
}
