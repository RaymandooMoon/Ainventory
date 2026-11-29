import { isSiteDemoUser } from './api.ts';

const DISMISS_STORAGE_PREFIX = 'ainventory_device_face_notice_dismissed_v1:';

export interface DeviceFaceNoticeUserLike {
  id?: number | string | null;
  role?: string | null;
  username?: string | null;
  isSiteDemo?: boolean;
  isSampleDemo?: boolean;
  profileCompleted?: boolean;
  onboardingCompleted?: boolean;
  onboarding?: {
    status?: string | null;
    completedCount?: number | null;
    steps?: Record<string, unknown> | null;
  } | null;
  personalColor?: string | null;
  skinToneHex?: string | null;
  heightCm?: number | null;
  garmentCount?: number | null;
}

export interface DeviceFaceNoticeEligibilityInput {
  user: DeviceFaceNoticeUserLike | null | undefined;
  hasLocalFacePhoto: boolean;
  hasMemorizedFaceMeta?: boolean;
  isEmbedMode?: boolean;
  onboardingOpen?: boolean;
}

function getDismissStorageKey(userId: number | string): string {
  return `${DISMISS_STORAGE_PREFIX}${String(userId).trim()}`;
}

export function isReturningMemberAccount(
  user: DeviceFaceNoticeUserLike | null | undefined
): boolean {
  if (!user || user.isSampleDemo || isSiteDemoUser(user)) return false;
  const numericId = Number(user.id);
  if (!Number.isFinite(numericId) || numericId <= 0) return false;

  const hasCompletedOnboarding =
    Boolean(user.onboardingCompleted) ||
    user.onboarding?.status === 'completed' ||
    Number(user.onboarding?.completedCount ?? 0) >= 2 ||
    Boolean(user.onboarding?.steps?.photo_capture);

  const hasSyncedProfileFootprint =
    Boolean(user.profileCompleted) ||
    Boolean(user.personalColor && user.skinToneHex) ||
    Boolean(user.heightCm && Number(user.heightCm) >= 100) ||
    Number(user.garmentCount ?? 0) > 0;

  return hasCompletedOnboarding || hasSyncedProfileFootprint;
}

export function isReturningAccountWithoutLocalFace(
  input: DeviceFaceNoticeEligibilityInput
): boolean {
  if (input.isEmbedMode || input.onboardingOpen) return false;
  if (input.hasLocalFacePhoto || input.hasMemorizedFaceMeta) return false;
  return isReturningMemberAccount(input.user);
}

export function isDeviceFaceNoticeDismissed(
  userId: number | string | null | undefined,
  storage: Pick<Storage, 'getItem'> | null | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): boolean {
  if (userId === null || userId === undefined || !storage) return false;
  try {
    return storage.getItem(getDismissStorageKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function dismissDeviceFaceNotice(
  userId: number | string | null | undefined,
  storage: Pick<Storage, 'setItem'> | null | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (userId === null || userId === undefined || !storage) return;
  try {
    storage.setItem(getDismissStorageKey(userId), '1');
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function clearDeviceFaceNoticeDismissal(
  userId: number | string | null | undefined,
  storage: Pick<Storage, 'removeItem'> | null | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (userId === null || userId === undefined || !storage) return;
  try {
    storage.removeItem(getDismissStorageKey(userId));
  } catch {
    // Ignore storage errors
  }
}

export function shouldShowFloatingDeviceFaceNotice(
  input: DeviceFaceNoticeEligibilityInput & {
    faceMemoryChecked: boolean;
    onboardingBannerVisible?: boolean;
    dismissedInSession?: boolean;
    storage?: Pick<Storage, 'getItem'> | null;
  }
): boolean {
  if (!input.faceMemoryChecked) return false;
  if (input.onboardingBannerVisible || input.dismissedInSession) return false;
  if (!isReturningAccountWithoutLocalFace(input)) return false;
  return !isDeviceFaceNoticeDismissed(input.user?.id, input.storage);
}
