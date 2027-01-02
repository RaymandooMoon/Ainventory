/** Fetch wrappers for the account screen. The session cookie decides whose account it is; the id sent along only has to match it. */
import { HQ_CLIENT_BRAND } from '../hqBrand.ts';

export interface HqAccountCounts {
  workspaces: number;
  agents: number;
  workLog: number;
  keys: number;
  connectors: number;
  otherWorkspaces: number;
}

export type HqAccountState =
  | { kind: 'signed-out' }
  | { kind: 'error' }
  | { kind: 'ready'; id: string; email: string | null; name: string | null; provider: 'google' | 'github'; counts: HqAccountCounts; freshSignIn: boolean };

/** 'failed' means the answer never came or made no sense: the account may be deleted or not. */
export type HqDeleteOutcome = 'deleted' | 'sign-in-again' | 'account-changed' | 'failed';

export type HqExportOutcome = { kind: 'ready'; file: Blob } | { kind: 'signed-out' | 'account-changed' | 'failed' };

const SUMMARY_TIMEOUT_MS = 20_000;
const DELETE_TIMEOUT_MS = 30_000;
const EXPORT_TIMEOUT_MS = 60_000;

/** A browser without this call waits as long as it did before. */
const timeLimit = (ms: number) => (typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined);

function combineSignals(timeoutMs: number, signal?: AbortSignal): { signal: AbortSignal | undefined; cleanup: () => void } {
  const noop = () => {};
  const timeout = timeLimit(timeoutMs);
  if (!signal || !timeout) return { signal: signal ?? timeout, cleanup: noop };
  if (typeof AbortSignal.any === 'function') return { signal: AbortSignal.any([signal, timeout]), cleanup: noop };
  const controller = new AbortController();
  const onSignal = () => controller.abort(signal.reason);
  const onTimeout = () => controller.abort(timeout.reason);
  if (signal.aborted) {
    onSignal();
    return { signal: controller.signal, cleanup: noop };
  }
  if (timeout.aborted) {
    onTimeout();
    return { signal: controller.signal, cleanup: noop };
  }
  signal.addEventListener('abort', onSignal, { once: true });
  timeout.addEventListener('abort', onTimeout, { once: true });
  return {
    signal: controller.signal,
    cleanup: () => {
      signal.removeEventListener('abort', onSignal);
      timeout.removeEventListener('abort', onTimeout);
    },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function isExportShape(data: unknown, accountId: string): boolean {
  if (!isRecord(data)) return false;
  return (
    data.format === 'hq-account-export/v1' &&
    typeof data.exportedAt === 'string' &&
    isRecord(data.user) &&
    data.user.id === accountId &&
    Array.isArray(data.workspaces) &&
    Array.isArray(data.sharedOffices) &&
    typeof data.sharedOfficesNote === 'string'
  );
}

const api = (path: string) => `${HQ_CLIENT_BRAND.apiBase}${path}`;
/** Names the account on the screen, so the server refuses when another one signed in meanwhile. */
export const accountExportUrl = (id: string) => api(`/account/export?account=${encodeURIComponent(id)}`);
/** Signs the same account in again and comes back to the delete screen. */
export const signInAgainUrl = (provider: 'google' | 'github') => api(`/auth/${provider}/start?next=delete`);

export async function loadHqAccount(fetchImpl: typeof fetch = fetch, timeoutMs = SUMMARY_TIMEOUT_MS): Promise<HqAccountState> {
  try {
    const res = await fetchImpl(api('/account/summary'), { credentials: 'same-origin', signal: timeLimit(timeoutMs) });
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) return { kind: 'error' };
    const { user, counts, freshSignIn } = (await res.json()) as {
      user: { id: string; email: string | null; displayName: string | null; provider: string };
      counts: HqAccountCounts;
      freshSignIn: boolean;
    };
    return { kind: 'ready', id: user.id, email: user.email, name: user.displayName, provider: user.provider === 'github' ? 'github' : 'google', counts, freshSignIn };
  } catch {
    return { kind: 'error' };
  }
}

/** Reads the whole file before anything is saved, so an error page or half a file never looks like the member's data. */
export async function fetchHqAccountExport(
  accountId: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = EXPORT_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<HqExportOutcome> {
  if (signal?.aborted) return { kind: 'failed' };
  const combined = combineSignals(timeoutMs, signal);
  try {
    const res = await fetchImpl(accountExportUrl(accountId), { credentials: 'same-origin', cache: 'no-store', signal: combined.signal });
    if (signal?.aborted) return { kind: 'failed' };
    if (res.status === 401) return { kind: 'signed-out' };
    if (res.status === 409) return { kind: 'account-changed' };
    if (!res.ok) return { kind: 'failed' };
    const text = await res.text();
    if (signal?.aborted) return { kind: 'failed' };
    const data: unknown = JSON.parse(text);
    if (!isExportShape(data, accountId)) return { kind: 'failed' };
    return { kind: 'ready', file: new Blob([text], { type: 'application/json' }) };
  } catch {
    return { kind: 'failed' };
  } finally {
    combined.cleanup();
  }
}

/** The file was asked for a while ago. It is saved only while the same account is still signed in, also when another tab changed it. */
export async function confirmExportOwner(outcome: HqExportOutcome, accountId: string, fetchImpl: typeof fetch = fetch): Promise<HqExportOutcome> {
  if (outcome.kind !== 'ready') return outcome;
  const now = await loadHqAccount(fetchImpl);
  if (now.kind === 'ready') return now.id === accountId ? outcome : { kind: 'account-changed' };
  return { kind: now.kind === 'signed-out' ? 'signed-out' : 'failed' };
}

export async function deleteHqAccount(accountId: string, fetchImpl: typeof fetch = fetch, timeoutMs = DELETE_TIMEOUT_MS): Promise<HqDeleteOutcome> {
  try {
    const res = await fetchImpl(api('/account'), {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-hq-request': '1' },
      body: JSON.stringify({ confirm: 'DELETE', accountId }),
      signal: timeLimit(timeoutMs),
    });
    if (res.ok) {
      // This can't be undone, so only the server's own words count as done.
      const body = (await res.json()) as { ok?: unknown; deletedWorkspaces?: unknown } | null;
      return body?.ok === true && Number.isInteger(body.deletedWorkspaces) ? 'deleted' : 'failed';
    }
    if (res.status === 409) return 'account-changed';
    return res.status === 403 || res.status === 401 ? 'sign-in-again' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Which text says that a deletion was asked for and never answered. Null once the same account is read again: it still exists. */
export function unconfirmedDeletion(account: HqAccountState | null, requestedId: string | null): 'unconfirmed' | 'unconfirmedError' | 'unconfirmedOther' | null {
  if (requestedId === null || (account?.kind === 'ready' && account.id === requestedId)) return null;
  if (account?.kind === 'signed-out') return 'unconfirmed';
  return account?.kind === 'ready' ? 'unconfirmedOther' : 'unconfirmedError';
}
