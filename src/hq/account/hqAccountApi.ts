/** Fetch wrappers for the account screen. The session cookie says whose account it is; no request names one. */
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
  | { kind: 'ready'; email: string | null; name: string | null; provider: 'google' | 'github'; counts: HqAccountCounts; freshSignIn: boolean };

export type HqDeleteOutcome = 'deleted' | 'sign-in-again' | 'failed';

const api = (path: string) => `${HQ_CLIENT_BRAND.apiBase}${path}`;
export const ACCOUNT_EXPORT_URL = api('/account/export');
/** Signs the same account in again and comes back to the delete screen. */
export const signInAgainUrl = (provider: 'google' | 'github') => api(`/auth/${provider}/start?next=delete`);

export async function loadHqAccount(fetchImpl: typeof fetch = fetch): Promise<HqAccountState> {
  try {
    const res = await fetchImpl(api('/account/summary'), { credentials: 'same-origin' });
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) return { kind: 'error' };
    const { user, counts, freshSignIn } = (await res.json()) as {
      user: { email: string | null; displayName: string | null; provider: string };
      counts: HqAccountCounts;
      freshSignIn: boolean;
    };
    return { kind: 'ready', email: user.email, name: user.displayName, provider: user.provider === 'github' ? 'github' : 'google', counts, freshSignIn };
  } catch {
    return { kind: 'error' };
  }
}

export async function deleteHqAccount(fetchImpl: typeof fetch = fetch): Promise<HqDeleteOutcome> {
  try {
    const res = await fetchImpl(api('/account'), {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-hq-request': '1' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    if (res.ok) return 'deleted';
    return res.status === 403 || res.status === 401 ? 'sign-in-again' : 'failed';
  } catch {
    return 'failed';
  }
}
