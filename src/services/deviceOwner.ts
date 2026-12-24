export const GUEST_DEVICE_OWNER_ID = 'guest';
export const DEVICE_OWNER_STORAGE_KEY = 'ainventory_device_owner_v1';
export const DEVICE_LEGACY_ADOPTED_OWNER_STORAGE_KEY = 'ainventory_device_legacy_owner_v1';

let currentDeviceMemberId = GUEST_DEVICE_OWNER_ID;

/**
 * 회원 ID를 공백 없는 문자열로 정리한다.
 */
export function normalizeDeviceMemberId(
  userId: string | number | null | undefined
): string {
  if (userId === null || userId === undefined) return '';
  if (typeof userId === 'number' && !Number.isFinite(userId)) return '';
  return String(userId).trim();
}

/**
 * 저장된 기록의 소유자 ID 값을 정규화해 읽는다.
 */
export function readStoredDeviceOwnerId(rawOwnerId: unknown): string {
  if (typeof rawOwnerId !== 'string' && typeof rawOwnerId !== 'number') {
    return '';
  }
  return normalizeDeviceMemberId(rawOwnerId);
}

/**
 * 현재 탭의 회원 ID를 반환한다. 미로그인이나 샘플 상태에서는 'guest'다.
 */
export function getCurrentDeviceMemberId(): string {
  return currentDeviceMemberId;
}

/**
 * 현재 탭의 회원 ID를 바꾼다. 비어 있으면 'guest'로 둔다.
 */
export function setCurrentDeviceMemberId(
  userId: string | number | null | undefined
): string {
  const normalized = normalizeDeviceMemberId(userId);
  currentDeviceMemberId = normalized || GUEST_DEVICE_OWNER_ID;
  return currentDeviceMemberId;
}

/**
 * 부팅 세션 복구에서 이 기기의 기존 미귀속 데이터를 넘겨받은 회원 ID를 읽는다.
 */
export function getAdoptedLegacyDeviceOwnerId(): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    return normalizeDeviceMemberId(
      localStorage.getItem(DEVICE_LEGACY_ADOPTED_OWNER_STORAGE_KEY)
    );
  } catch {
    return '';
  }
}

/**
 * 부팅 세션 복구에서 이 기기를 귀속한 회원 ID를 저장하거나 비운다.
 */
export function setAdoptedLegacyDeviceOwnerId(
  userId: string | number | null | undefined
): void {
  if (typeof localStorage === 'undefined') return;
  const normalized = normalizeDeviceMemberId(userId);
  try {
    if (!normalized || normalized === GUEST_DEVICE_OWNER_ID) {
      localStorage.removeItem(DEVICE_LEGACY_ADOPTED_OWNER_STORAGE_KEY);
    } else {
      localStorage.setItem(DEVICE_LEGACY_ADOPTED_OWNER_STORAGE_KEY, normalized);
    }
  } catch {
    // 스토리지 기록 오류는 무시한다.
  }
}

/**
 * 작업 시작 시점의 회원 ID가 현재 탭 회원과 일치하는지 확인한다.
 * expectedOwnerId가 주어지지 않으면 기존처럼 제한하지 않는다.
 */
export function matchesExpectedDeviceOwner(
  expectedOwnerId?: string | number | null
): boolean {
  if (expectedOwnerId === undefined) return true;
  const normalized = normalizeDeviceMemberId(expectedOwnerId);
  if (!normalized || normalized !== getCurrentDeviceMemberId()) return false;
  if (normalized === GUEST_DEVICE_OWNER_ID || typeof localStorage === 'undefined') return true;
  // 다른 탭에서 다른 회원이 로그인했으면 이 탭의 늦은 저장도 멈춘다.
  try {
    const deviceOwnerId = normalizeDeviceMemberId(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY));
    return !deviceOwnerId || deviceOwnerId === normalized;
  } catch {
    return true;
  }
}

/**
 * 회원이 쓰던 기기에서 샘플·비로그인 상태인지 확인한다.
 * 이때 샘플에서 바꾼 값은 화면에만 쓰고 회원의 저장값을 덮어쓰지 않는다.
 */
export function isGuestOnMemberDevice(): boolean {
  if (getCurrentDeviceMemberId() !== GUEST_DEVICE_OWNER_ID) return false;
  if (typeof localStorage === 'undefined') return false;
  try {
    return Boolean(normalizeDeviceMemberId(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY)));
  } catch {
    return false;
  }
}

/**
 * 저장된 기록이 현재 탭 회원에게 속하는지 판정한다.
 * 소유자 표식이 없는 기존 기록은 부팅 시 이 기기를 귀속한 회원에게만 허용한다.
 */
export function isOwnedByCurrentDeviceMember(
  rawOwnerId: unknown,
  expectedOwnerId: string = getCurrentDeviceMemberId()
): boolean {
  const currentOwnerId = getCurrentDeviceMemberId();
  if (expectedOwnerId !== currentOwnerId) {
    return false;
  }
  const storedOwnerId = readStoredDeviceOwnerId(rawOwnerId);
  if (storedOwnerId) {
    return storedOwnerId === currentOwnerId;
  }
  if (currentOwnerId === GUEST_DEVICE_OWNER_ID) {
    return false;
  }
  const adoptedOwnerId = getAdoptedLegacyDeviceOwnerId();
  return Boolean(adoptedOwnerId) && adoptedOwnerId === currentOwnerId;
}
