/**
 * Office read token for /dev and /dev-slice (`#token=` in a shared link).
 *
 * The token is taken out of the address bar on first read, kept only in this
 * tab's sessionStorage, and sent as the `x-office-read-token` header. The part
 * after # is not sent with a request, so it stays out of server and proxy
 * access logs and Referer headers. Links shared earlier carry `?token=`: they
 * still work, but their first visit does put the token in the request URL.
 */
export const OFFICE_READ_TOKEN_STORAGE_KEY = 'ainvtry.officeReadToken';
const TOKEN_RE = /^[\x21-\x7e]{1,512}$/;

type MinimalWindow = {
  location: { search: string; pathname: string; hash: string };
  history: { state: unknown; replaceState(state: unknown, unused: string, url?: string): void };
  sessionStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
};

function currentWindow(): MinimalWindow | null {
  return typeof window === 'undefined' ? null : (window as unknown as MinimalWindow);
}

/** Moves `#token=` (or `?token=` of an older link) from the address bar into sessionStorage and returns the stored token. */
export function readOfficeReadToken(win: MinimalWindow | null = currentWindow()): string {
  if (!win) return '';
  try {
    const params = new URLSearchParams(win.location.search);
    const inHash = /^#token=/.test(win.location.hash);
    if (inHash || params.has('token')) {
      const fromUrl = String((inHash ? new URLSearchParams(win.location.hash.slice(1)) : params).get('token') || '').trim();
      if (TOKEN_RE.test(fromUrl)) win.sessionStorage.setItem(OFFICE_READ_TOKEN_STORAGE_KEY, fromUrl);
      params.delete('token');
      const query = params.toString();
      win.history.replaceState(win.history.state, '', `${win.location.pathname}${query ? `?${query}` : ''}${inHash ? '' : win.location.hash}`);
    }
    const stored = String(win.sessionStorage.getItem(OFFICE_READ_TOKEN_STORAGE_KEY) || '').trim();
    return TOKEN_RE.test(stored) ? stored : '';
  } catch {
    return '';
  }
}

/** Header object for fetch; empty when there is no token. */
export function officeReadHeaders(token: string = readOfficeReadToken()): Record<string, string> {
  return token ? { 'x-office-read-token': token } : {};
}

export function agentBrainsReadRequest(tenantId: string, access = readOfficeReadToken()): [string, RequestInit] {
  return [
    `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/agent-brains`,
    { cache: 'no-store', headers: officeReadHeaders(access) },
  ];
}

export function workerStatusReadRequest(tenantId: string, access = readOfficeReadToken()): [string, RequestInit] {
  return [
    `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/worker/status`,
    { cache: 'no-store', headers: officeReadHeaders(access) },
  ];
}
