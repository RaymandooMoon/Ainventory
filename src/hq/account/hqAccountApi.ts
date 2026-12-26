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

export type HqDeleteOutcome = 'deleted' | 'sign-in-again' | 'account-changed' | 'failed';

const api = (path: string) => `${HQ_CLIENT_BRAND.apiBase}${path}`;
/** Names the account on the screen, so the server refuses when another one signed in meanwhile. */
export const accountExportUrl = (id: string) => api(`/account/export?account=${encodeURIComponent(id)}`);
/** Signs the same account in again and comes back to the delete screen. */
export const signInAgainUrl = (provider: 'google' | 'github') => api(`/auth/${provider}/start?next=delete`);

export async function loadHqAccount(fetchImpl: typeof fetch = fetch): Promise<HqAccountState> {
  try {
    const res = await fetchImpl(api('/account/summary'), { credentials: 'same-origin' });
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

export async function deleteHqAccount(accountId: string, fetchImpl: typeof fetch = fetch): Promise<HqDeleteOutcome> {
  try {
    const res = await fetchImpl(api('/account'), {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-hq-request': '1' },
      body: JSON.stringify({ confirm: 'DELETE', accountId }),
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
