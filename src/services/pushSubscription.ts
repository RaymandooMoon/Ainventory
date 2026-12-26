export const PUSH_LOGOUT_TIMEOUT_MS = 2000;
const PUSH_UNSUBSCRIBE_PATH = '/notifications/push/subscribe';

export interface PushLogoutUser {
  id?: number | string | null;
  role?: string | null;
  username?: string | null;
  isSampleDemo?: boolean | null;
  isSiteDemo?: boolean | null;
}

export interface PushSubscriptionLike {
  endpoint?: string | null;
  toJSON?: () => { endpoint?: string | null } | null | undefined;
  unsubscribe: () => Promise<boolean> | boolean;
}

export interface ServiceWorkerRegistrationLike {
  pushManager?: {
    getSubscription?: () => Promise<PushSubscriptionLike | null | undefined>;
  } | null;
}

export interface ServiceWorkerContainerLike {
  getRegistration?: () => Promise<ServiceWorkerRegistrationLike | null | undefined>;
  ready?: Promise<ServiceWorkerRegistrationLike | null | undefined>;
}

export type PushFetchFn = (
  input: string,
  init: {
    method: 'DELETE';
    credentials: 'same-origin';
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  }
) => Promise<{ ok?: boolean } | Response>;

export interface UnregisterPushDeps {
  apiBaseUrl?: string;
  authToken?: string;
  skipServerDelete?: boolean;
  timeoutMs?: number;
  serviceWorker?: ServiceWorkerContainerLike | null;
  fetchImpl?: PushFetchFn;
}

export interface UnregisterPushResult {
  attempted: boolean;
  serverDeleted: boolean;
  browserUnsubscribed: boolean;
  timedOut: boolean;
}

function isSampleOrDemoAccount(user: PushLogoutUser | null | undefined): boolean {
  if (!user) return true;
  if (user.isSampleDemo || user.isSiteDemo) return true;
  return user.role === 'site_demo' || user.username === 'site_demo';
}

function readSubscriptionEndpoint(subscription: PushSubscriptionLike): string {
  if (typeof subscription.endpoint === 'string' && subscription.endpoint.trim()) {
    return subscription.endpoint.trim();
  }
  try {
    const json = typeof subscription.toJSON === 'function' ? subscription.toJSON() : null;
    if (typeof json?.endpoint === 'string' && json.endpoint.trim()) {
      return json.endpoint.trim();
    }
  } catch {
    // Ignore malformed subscription metadata
  }
  return '';
}

function resolveServiceWorker(deps: UnregisterPushDeps): ServiceWorkerContainerLike | null {
  if (deps.serviceWorker !== undefined) return deps.serviceWorker;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  return navigator.serviceWorker as unknown as ServiceWorkerContainerLike;
}

async function deletePushEndpointFromServer(
  endpoint: string,
  deps: UnregisterPushDeps,
  signal: AbortSignal | undefined
): Promise<boolean> {
  // Never send an empty endpoint: the server treats it as deleting every device for the user.
  if (!endpoint || deps.skipServerDelete) return false;
  const fetchFn = deps.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return false;

  const baseUrl = String(deps.apiBaseUrl || '/api').replace(/\/+$/, '');
  const token = String(deps.authToken || '').trim();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  try {
    // Call fetch directly instead of apiFetch so offline/timeout failures never queue a stale DELETE.
    const res = await fetchFn(`${baseUrl}${PUSH_UNSUBSCRIBE_PATH}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({ endpoint }),
      ...(signal ? { signal } : {}),
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

export async function unregisterPushOnLogout(
  user: PushLogoutUser | null | undefined,
  deps: UnregisterPushDeps = {}
): Promise<UnregisterPushResult> {
  const result: UnregisterPushResult = {
    attempted: false,
    serverDeleted: false,
    browserUnsubscribed: false,
    timedOut: false,
  };
  if (isSampleOrDemoAccount(user)) return result;

  const serviceWorker = resolveServiceWorker(deps);
  if (!serviceWorker) return result;

  const hasGetRegistration = typeof serviceWorker.getRegistration === 'function';
  if (!hasGetRegistration && !serviceWorker.ready) return result;

  const rawTimeout = deps.timeoutMs;
  const timeoutMs =
    typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout >= 0
      ? rawTimeout
      : PUSH_LOGOUT_TIMEOUT_MS;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let didTimeout = false;

  const timeoutPromise = new Promise<'timeout'>((resolve) => {
    timerId = setTimeout(() => {
      didTimeout = true;
      result.timedOut = true;
      controller?.abort();
      resolve('timeout');
    }, timeoutMs);
  });

  const cleanupTask = (async (): Promise<'done'> => {
    const registration = await (typeof serviceWorker.getRegistration === 'function'
      ? serviceWorker.getRegistration()
      : serviceWorker.ready);
    if (didTimeout || !registration?.pushManager?.getSubscription) return 'done';

    const subscription = await registration.pushManager.getSubscription();
    if (didTimeout || !subscription) return 'done';

    result.attempted = true;
    const endpoint = readSubscriptionEndpoint(subscription);

    // Start the server removal first, and unsubscribe locally in parallel so an
    // unreachable server never delays or prevents clearing this device's subscription.
    const serverPromise = deletePushEndpointFromServer(endpoint, deps, controller?.signal).then(
      (ok) => {
        result.serverDeleted = ok;
      }
    );
    const browserPromise = Promise.resolve()
      .then(() => subscription.unsubscribe())
      .then(
        (ok) => {
          result.browserUnsubscribed = Boolean(ok);
        },
        () => {
          result.browserUnsubscribed = false;
        }
      );

    await Promise.allSettled([serverPromise, browserPromise]);
    return 'done';
  })().catch((): 'done' => 'done');

  try {
    await Promise.race([cleanupTask, timeoutPromise]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
  return result;
}
