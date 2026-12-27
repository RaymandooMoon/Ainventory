/**
 * Web account-deletion entry (Google Play "delete account" URL, App Store 5.1.1(v)).
 *
 * `https://ainvtry.com/app/account/delete` opens the app, asks the user to sign in
 * when needed, then opens Account Settings scrolled to the permanent-deletion card.
 * The pending flag lives in sessionStorage so it survives an OAuth redirect.
 */
export const ACCOUNT_DELETE_APP_SUBPATH = '/account/delete';
export const ACCOUNT_DELETE_PENDING_KEY = 'invtry:pending-account-delete';
export const ACCOUNT_DELETE_CARD_SELECTOR = '[data-account-delete-card="true"]';

// Fallback when sessionStorage is blocked (private mode, strict WebViews)
let pendingInMemory = false;

export function isAccountDeletionPath(subPath: string | null | undefined): boolean {
  return /^\/account\/delete\/?$/.test(String(subPath || ''));
}

function getSessionStore(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function markPendingAccountDeletion(): void {
  pendingInMemory = true;
  try {
    getSessionStore()?.setItem(ACCOUNT_DELETE_PENDING_KEY, '1');
  } catch {
    // Storage can be blocked (private mode); the in-memory flag still covers this page load
  }
}

/** Returns true once, then clears the flag. */
export function consumePendingAccountDeletion(): boolean {
  let pending = pendingInMemory;
  pendingInMemory = false;
  const store = getSessionStore();
  if (!store) return pending;
  try {
    if (store.getItem(ACCOUNT_DELETE_PENDING_KEY) === '1') pending = true;
    store.removeItem(ACCOUNT_DELETE_PENDING_KEY);
  } catch {
    // keep the in-memory answer
  }
  return pending;
}

/** Members who can actually delete: signed in, not the local sample closet. */
export function canOpenAccountDeletion(user: { id?: number; isSampleDemo?: boolean } | null | undefined): boolean {
  return Boolean(user && Number(user.id) > 0 && !user.isSampleDemo);
}

// A failed or partial preview must never look like an empty closet.
export function readDeletionPreview(data: Record<string, unknown> | null, userId: number) {
  if (!data || data._fromOfflineCache || data.userId !== userId ||
      typeof data.confirmation !== 'string' || !data.confirmation.trim() ||
      typeof data.garmentCount !== 'number' || !Number.isSafeInteger(data.garmentCount) ||
      !Array.isArray(data.closets)) return null;
  const closets: Array<{ name: string; garmentCount: number }> = [];
  let otherCount = data.garmentCount;
  for (const row of data.closets) {
    if (typeof row?.name !== 'string' || !Number.isSafeInteger(row.garmentCount) ||
        row.garmentCount < 0) return null;
    closets.push({ name: row.name, garmentCount: row.garmentCount });
    otherCount -= row.garmentCount;
  }
  if (otherCount < 0) return null;
  return { userId, confirmation: data.confirmation, garmentCount: data.garmentCount, closets, otherCount };
}
