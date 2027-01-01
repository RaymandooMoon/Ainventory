import {
  AVATAR_SPEC_STORAGE_KEY,
  resetAvatarSpecMemorySnapshot,
} from './avatarSpecStore.ts';
import {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  getCurrentDeviceMemberId,
  matchesExpectedDeviceOwner,
  normalizeDeviceMemberId,
  setAdoptedLegacyDeviceOwnerId,
  setCurrentDeviceMemberId,
} from './deviceOwner.ts';
import {
  adoptUnownedMemorizedFaceIdentity,
  clearMemorizedFaceIdentity,
} from './faceMemoryStore.ts';
import { clearAllFirstFortyStates } from './firstFortyStore.ts';
import { clearAllFirstGuideStates } from './firstGuide.ts';
import { clearAllGarmentDrafts } from './garmentDraftStore.ts';
import {
  type DeleteLooksResult,
  type ManualSignOutLookAction,
  clearLookAlbumSettings,
  closeLookAlbumOwner,
  countAndBytes,
  deleteAllLooks,
  readLookAlbumSettings,
  resolveManualSignOutAction,
} from './lookAlbum/lookAlbumStore.ts';
import { clearCharacterIdentityAnchors } from './vton2d/characterAnchor.ts';
import { clearAllCachedAiVtonSlices } from './vton2d/sliceCache.ts';

export {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  getCurrentDeviceMemberId,
  setCurrentDeviceMemberId,
};

export interface ClaimDeviceOptions {
  adoptUnownedDevice?: boolean;
  adoptUnownedFace?: boolean;
}

const SKIN_PROFILE_STORAGE_KEY = 'ainventory_skin_profile_v1';
const ACTIVE_VTON_JOB_SESSION_KEY = 'ainventory_active_vton_job_v1';

function clearStoredSkinProfilePortrait(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(SKIN_PROFILE_STORAGE_KEY);
    if (!raw) return;
    // 저장된 피부 프로필의 얼굴 사진만 비우고 나머지 설정은 유지한다.
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    localStorage.setItem(
      SKIN_PROFILE_STORAGE_KEY,
      JSON.stringify({ ...parsed, portraitDataUrl: null })
    );
  } catch {
    // 스토리지 접근 오류는 무시한다.
  }
}

function clearStoredAvatarFacePhoto(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(AVATAR_SPEC_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object') {
          const appearance = parsed.appearance;
          if (appearance && typeof appearance === 'object') {
            const nextSpec = {
              ...parsed,
              appearance: {
                ...(appearance as Record<string, unknown>),
                facePhotoUrl: null,
              },
            };
            localStorage.setItem(AVATAR_SPEC_STORAGE_KEY, JSON.stringify(nextSpec));
          }
        }
      }
    }
  } catch {
    // 아바타 저장소 접근이나 파싱 오류는 무시한다.
  }
  // 메모리 스냅샷도 초기화해 이전 회원의 얼굴 사진이 남지 않게 한다.
  resetAvatarSpecMemorySnapshot();
}

function clearActiveFittingJobKey(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(ACTIVE_VTON_JOB_SESSION_KEY);
    }
  } catch {
    // 세션 스토리지 접근 오류는 무시한다.
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(ACTIVE_VTON_JOB_SESSION_KEY);
    }
  } catch {
    // 세션 스토리지 접근 오류는 무시한다.
  }
}

/**
 * 이 브라우저에 저장된 회원의 얼굴, 의류 초안, 피팅 이미지, 캐릭터 앵커와 진행 중 작업 키를 모두 비운다.
 */
export async function purgeDeviceMemberMedia(): Promise<void> {
  // 기다림 없이 지울 수 있는 것을 먼저 지운다. 뒤로 미루면 그 사이 로그인한 다음 회원의 값을 지울 수 있다.
  setAdoptedLegacyDeviceOwnerId(null);
  clearStoredSkinProfilePortrait();
  clearStoredAvatarFacePhoto();
  clearActiveFittingJobKey();
  clearAllFirstGuideStates();
  clearAllFirstFortyStates();
  // 피팅 사진첩은 자동 세션 만료·계정 전환 시 지우지 않고 소유자별로 격리 유지한다.
  await Promise.allSettled([
    clearMemorizedFaceIdentity(),
    clearAllGarmentDrafts(),
    clearAllCachedAiVtonSlices(),
    clearCharacterIdentityAnchors(),
  ]);
}

export interface ManualSignOutDecision {
  action: ManualSignOutLookAction;
  count: number;
  keepAfterSignOut: boolean;
}

/**
 * Checks whether a manual sign-out should ask before deleting kept fitting photos.
 */
export async function resolveManualSignOutDecision(
  ownerId: string | number | null | undefined
): Promise<ManualSignOutDecision> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || normalizedOwnerId === GUEST_DEVICE_OWNER_ID) {
    return { action: 'proceed_keep', count: 0, keepAfterSignOut: false };
  }
  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { action: 'unconfirmed', count: 0, keepAfterSignOut: false };
  }
  const settings = readLookAlbumSettings(normalizedOwnerId);
  const summary = await countAndBytes(normalizedOwnerId);
  return {
    action: resolveManualSignOutAction(summary.count, settings.keepAfterSignOut),
    count: summary.count,
    keepAfterSignOut: settings.keepAfterSignOut,
  };
}

export type ManualSignOutLooksStatus = 'deleted' | 'kept' | 'failed' | 'not_done';

export interface ManualSignOutLooksResult {
  status: ManualSignOutLooksStatus;
  ok: boolean;
  deleted: number;
  kept: boolean;
  closed: boolean;
}

/**
 * Deletes kept fitting photos on manual sign-out unless the member chose to keep them.
 * Always closes the owner's look album in the meta store so other tabs stop showing or saving.
 */
export async function finishManualSignOutLooks(
  ownerId: string | number | null | undefined,
  options?: { keepLookAlbum?: boolean; closedRef?: string | null }
): Promise<ManualSignOutLooksResult> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || normalizedOwnerId === GUEST_DEVICE_OWNER_ID) {
    return { status: 'not_done', ok: false, deleted: 0, kept: false, closed: false };
  }
  const hasExplicitChoice = typeof options?.keepLookAlbum === 'boolean';
  if (!hasExplicitChoice && !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { status: 'not_done', ok: false, deleted: 0, kept: false, closed: false };
  }
  const shouldKeep = hasExplicitChoice
    ? Boolean(options?.keepLookAlbum)
    : readLookAlbumSettings(normalizedOwnerId).keepAfterSignOut;
  if (shouldKeep) {
    const closed = await closeLookAlbumOwner(normalizedOwnerId, {
      closedRef: options?.closedRef ?? null,
    });
    return { status: 'kept', ok: closed, deleted: 0, kept: true, closed };
  }
  // Delete by the owner id captured at sign-out so a concurrent member switch cannot skip it.
  const res = await deleteAllLooks(normalizedOwnerId, {
    ignoreActiveOwnerCheck: true,
    closeOwner: true,
    closedRef: options?.closedRef ?? null,
  });
  if (!res.ok) {
    return { status: 'failed', ok: false, deleted: 0, kept: false, closed: false };
  }
  return { status: 'deleted', ok: true, deleted: res.deleted, kept: false, closed: true };
}

/**
 * Deletes only the deleted member's fitting photos and settings on this device.
 */
export async function clearMemberLooksOnAccountDeletion(
  ownerId: string | number | null | undefined,
  options?: { closedRef?: string | null }
): Promise<DeleteLooksResult> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || normalizedOwnerId === GUEST_DEVICE_OWNER_ID) {
    return { ok: false, deleted: 0 };
  }
  // 계정은 이미 삭제된 뒤라 현재 탭 회원이 바뀌어도 눌렀을 때의 소유자 ID로 정리하고 다른 탭에도 알린다.
  clearLookAlbumSettings(normalizedOwnerId, { ignoreActiveOwnerCheck: true });
  return deleteAllLooks(normalizedOwnerId, {
    ignoreActiveOwnerCheck: true,
    closeOwner: true,
    closedRef: options?.closedRef ?? null,
  });
}

/**
 * 기기 소유자 키를 확인해 다른 회원이면 먼저 기기 미디어를 비운 뒤 새 회원 ID를 기록한다.
 */
export async function claimDeviceForMember(
  userId: string | number | null | undefined,
  options: ClaimDeviceOptions = {}
): Promise<boolean> {
  const nextOwnerId = normalizeDeviceMemberId(userId);
  if (!nextOwnerId || nextOwnerId === GUEST_DEVICE_OWNER_ID) {
    return false;
  }

  // 이 탭의 현재 회원 ID를 먼저 맞춰 다른 회원의 얼굴 기록이 읽히지 않게 한다.
  setCurrentDeviceMemberId(nextOwnerId);

  if (typeof localStorage === 'undefined') {
    return false;
  }

  let storedOwnerId = '';
  try {
    storedOwnerId = String(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY) ?? '').trim();
  } catch {
    return false;
  }

  let purged = false;
  const shouldAdoptUnowned = Boolean(
    options.adoptUnownedDevice ?? options.adoptUnownedFace
  );
  if (storedOwnerId && storedOwnerId !== nextOwnerId) {
    await purgeDeviceMemberMedia();
    purged = true;
  } else if (!storedOwnerId && shouldAdoptUnowned) {
    // 기기 소유자 기록이 없는 세션 복구일 때만 기존 미귀속 데이터를 현재 회원으로 귀속한다.
    setAdoptedLegacyDeviceOwnerId(nextOwnerId);
    await adoptUnownedMemorizedFaceIdentity(nextOwnerId);
  }

  try {
    localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, nextOwnerId);
  } catch {
    // 스토리지 기록 오류는 무시한다.
  }

  return purged;
}
