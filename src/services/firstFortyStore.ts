import { GUEST_DEVICE_OWNER_ID, normalizeDeviceMemberId } from './deviceOwner.ts';

/**
 * What this device remembers about the "first 40 garments" card, per member. Small on purpose:
 * the sign-out clean-up (deviceMemberData.ts) loads it on every start.
 */
export const FIRST_FORTY_STORAGE_PREFIX = 'ainventory_first_forty_v1:';

export interface FirstFortyState {
  /** The member pressed "later". The closet tab's count brings the card back. */
  readonly closed: boolean;
  /** The card was seen with fewer than ten garments, so reaching ten shows tomorrow's outfit once. */
  readonly waitingForTen: boolean;
}

const EMPTY_STATE: FirstFortyState = { closed: false, waitingForTen: false };

type MemberId = string | number | null | undefined;

function storageKey(memberId: MemberId): string | null {
  const id = normalizeDeviceMemberId(memberId);
  return id && id !== '0' && id !== GUEST_DEVICE_OWNER_ID ? `${FIRST_FORTY_STORAGE_PREFIX}${id}` : null;
}

export function readFirstFortyState(memberId: MemberId): FirstFortyState {
  const key = storageKey(memberId);
  if (!key) return EMPTY_STATE;
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '{}') as Partial<FirstFortyState> | null;
    return { closed: raw?.closed === true, waitingForTen: raw?.waitingForTen === true };
  } catch {
    return EMPTY_STATE;
  }
}

export function saveFirstFortyState(
  memberId: MemberId,
  patch: Partial<FirstFortyState>
): FirstFortyState {
  const next = { ...readFirstFortyState(memberId), ...patch };
  const key = storageKey(memberId);
  try {
    if (key) localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Private mode or a full disk: the choice then lasts for this visit only.
  }
  return next;
}

export function clearAllFirstFortyStates(): void {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(FIRST_FORTY_STORAGE_PREFIX))
      .forEach((key) => localStorage.removeItem(key));
  } catch {
    // Ignore storage access errors.
  }
}
