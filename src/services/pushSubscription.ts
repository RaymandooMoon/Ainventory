export const PUSH_LOGOUT_TIMEOUT_MS = 2000;
export const PUSH_STATE_CACHE_NAME = 'ainvtry-push-state-v1';
export const PUSH_SIGNED_OUT_CACHE_KEY = '/__ainvtry_push_signed_out__';
export const PUSH_STATE_IDB_NAME = 'ainvtry_push_state_v1';
export const PUSH_STATE_IDB_STORE = 'state';
export const PUSH_STATE_IDB_KEY = 'signed_out';
const PUSH_UNSUBSCRIBE_PATH = '/notifications/push/subscribe';

export interface CacheLike {
  match: (request: string) => Promise<{ json: () => Promise<unknown> } | Response | undefined>;
  put: (request: string, response: Response) => Promise<void>;
  delete: (request: string) => Promise<boolean>;
}

export interface CacheStorageLike {
  open: (cacheName: string) => Promise<CacheLike>;
}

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
  caches?: CacheStorageLike | null;
  indexedDB?: IDBFactory | null;
}

export interface UnregisterPushResult {
  attempted: boolean;
  serverDeleted: boolean;
  browserUnsubscribed: boolean;
  timedOut: boolean;
  markFailed?: boolean;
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

function resolveCaches(deps?: { caches?: CacheStorageLike | null }): CacheStorageLike | null {
  if (deps?.caches !== undefined) return deps.caches;
  if (typeof caches === 'undefined') return null;
  return caches as unknown as CacheStorageLike;
}

function resolveIndexedDb(deps?: { indexedDB?: IDBFactory | null }): IDBFactory | null {
  if (deps?.indexedDB !== undefined) return deps.indexedDB;
  if (typeof indexedDB === 'undefined') return null;
  return indexedDB;
}

function openPushStateIdb(idbFactory: IDBFactory): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = idbFactory.open(PUSH_STATE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PUSH_STATE_IDB_STORE)) {
          db.createObjectStore(PUSH_STATE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writePushSignedOutIdb(
  idbFactory: IDBFactory,
  payload: Record<string, unknown>
): Promise<boolean> {
  const db = await openPushStateIdb(idbFactory);
  if (!db) return false;
  try {
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(PUSH_STATE_IDB_STORE, 'readwrite');
        tx.objectStore(PUSH_STATE_IDB_STORE).put(payload, PUSH_STATE_IDB_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } finally {
    try {
      db.close();
    } catch {
      // ignore close error
    }
  }
}

async function readPushSignedOutIdb(
  idbFactory: IDBFactory
): Promise<{ status: 'marked' | 'clear' | 'error'; endpoint: string }> {
  const db = await openPushStateIdb(idbFactory);
  if (!db) return { status: 'error', endpoint: '' };
  try {
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(PUSH_STATE_IDB_STORE, 'readonly');
        const req = tx.objectStore(PUSH_STATE_IDB_STORE).get(PUSH_STATE_IDB_KEY);
        req.onsuccess = () => {
          const val = req.result as { signedOut?: unknown; endpoint?: unknown } | undefined;
          if (!val) {
            resolve({ status: 'clear', endpoint: '' });
            return;
          }
          if (typeof val !== 'object' || val.signedOut !== false) {
            const ep = typeof val?.endpoint === 'string' ? val.endpoint.trim() : '';
            resolve({ status: 'marked', endpoint: ep });
            return;
          }
          resolve({ status: 'clear', endpoint: '' });
        };
        req.onerror = () => resolve({ status: 'error', endpoint: '' });
        tx.onabort = () => resolve({ status: 'error', endpoint: '' });
      } catch {
        resolve({ status: 'error', endpoint: '' });
      }
    });
  } finally {
    try {
      db.close();
    } catch {
      // ignore close error
    }
  }
}

async function deletePushSignedOutIdb(idbFactory: IDBFactory): Promise<boolean> {
  const db = await openPushStateIdb(idbFactory);
  if (!db) return false;
  try {
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(PUSH_STATE_IDB_STORE, 'readwrite');
        tx.objectStore(PUSH_STATE_IDB_STORE).delete(PUSH_STATE_IDB_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } finally {
    try {
      db.close();
    } catch {
      // ignore close error
    }
  }
}

async function writePushSignedOutState(
  deps: {
    caches?: CacheStorageLike | null;
    indexedDB?: IDBFactory | null;
    endpoint?: string | null;
    userId?: number | string | null;
  } = {}
): Promise<{ saved: boolean; storageAttempted: boolean }> {
  const endpoint = typeof deps.endpoint === 'string' ? deps.endpoint.trim() : '';
  const payload = {
    signedOut: true,
    endpoint: endpoint || null,
    userId: deps.userId ?? null,
    updatedAt: Date.now(),
  };
  let storageAttempted = false;

  const store = resolveCaches(deps);
  if (store && typeof Response !== 'undefined') {
    storageAttempted = true;
    try {
      const cache = await store.open(PUSH_STATE_CACHE_NAME);
      await cache.put(
        PUSH_SIGNED_OUT_CACHE_KEY,
        new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } })
      );
      return { saved: true, storageAttempted: true };
    } catch {
      // Fall through to IndexedDB fallback below
    }
  }

  const idbFactory = resolveIndexedDb(deps);
  if (idbFactory) {
    storageAttempted = true;
    const saved = await writePushSignedOutIdb(idbFactory, payload);
    return { saved, storageAttempted: true };
  }

  return { saved: false, storageAttempted };
}

export async function markPushSignedOut(
  deps: {
    caches?: CacheStorageLike | null;
    indexedDB?: IDBFactory | null;
    endpoint?: string | null;
    userId?: number | string | null;
  } = {}
): Promise<boolean> {
  return (await writePushSignedOutState(deps)).saved;
}

export async function clearPushSignedOut(
  deps: { caches?: CacheStorageLike | null; indexedDB?: IDBFactory | null } = {}
): Promise<boolean> {
  let cleared = false;
  const store = resolveCaches(deps);
  if (store) {
    try {
      const cache = await store.open(PUSH_STATE_CACHE_NAME);
      cleared = (await cache.delete(PUSH_SIGNED_OUT_CACHE_KEY)) || cleared;
    } catch {
      // ignore cache delete error
    }
  }
  const idbFactory = resolveIndexedDb(deps);
  if (idbFactory) {
    cleared = (await deletePushSignedOutIdb(idbFactory)) || cleared;
  }
  return cleared;
}

/**
 * Clears the signed-out push suppression marker only when a new push subscription
 * endpoint is present (different from the signed-out endpoint, or explicitly confirmed
 * new when the previous endpoint could not be read before timeout).
 */
export async function clearPushSignedOutIfNewSubscription(
  deps: {
    caches?: CacheStorageLike | null;
    indexedDB?: IDBFactory | null;
    serviceWorker?: ServiceWorkerContainerLike | null;
    newEndpoint?: string | null;
    confirmNewSubscription?: boolean;
  } = {}
): Promise<boolean> {
  const store = resolveCaches(deps);
  const idbFactory = resolveIndexedDb(deps);
  if (!store && !idbFactory) return false;

  let hasMark = false;
  const knownMarkerEndpoints: string[] = [];
  let hasUnknownEndpointMark = false;

  if (store) {
    try {
      const cache = await store.open(PUSH_STATE_CACHE_NAME);
      const existing = await cache.match(PUSH_SIGNED_OUT_CACHE_KEY);
      if (existing) {
        hasMark = true;
        try {
          const parsed = (await existing.json()) as { endpoint?: unknown } | null;
          const ep = typeof parsed?.endpoint === 'string' ? parsed.endpoint.trim() : '';
          if (ep) knownMarkerEndpoints.push(ep);
          else hasUnknownEndpointMark = true;
        } catch {
          hasUnknownEndpointMark = true;
        }
      }
    } catch {
      return false;
    }
  }

  if (idbFactory) {
    const idbRes = await readPushSignedOutIdb(idbFactory);
    if (idbRes.status === 'error') return false;
    if (idbRes.status === 'marked') {
      hasMark = true;
      if (idbRes.endpoint) knownMarkerEndpoints.push(idbRes.endpoint);
      else hasUnknownEndpointMark = true;
    }
  }

  if (!hasMark) return false;

  let nextEndpoint = typeof deps.newEndpoint === 'string' ? deps.newEndpoint.trim() : '';
  if (!nextEndpoint) {
    try {
      const sw = resolveServiceWorker({ serviceWorker: deps.serviceWorker });
      if (sw) {
        const reg =
          typeof sw.getRegistration === 'function' ? await sw.getRegistration() : await sw.ready;
        const sub = await reg?.pushManager?.getSubscription?.();
        if (sub) nextEndpoint = readSubscriptionEndpoint(sub);
      }
    } catch {
      return false;
    }
  }
  if (!nextEndpoint) return false;
  if (knownMarkerEndpoints.includes(nextEndpoint)) return false;
  if (hasUnknownEndpointMark && !deps.confirmNewSubscription) return false;
  return clearPushSignedOut({ caches: deps.caches, indexedDB: deps.indexedDB });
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
  let markSaved = false;
  let storageAttempted = false;
  let knownEndpoint = '';
  let confirmedNoSubscription = false;

  const timeoutPromise = new Promise<'timeout'>((resolve) => {
    timerId = setTimeout(() => {
      didTimeout = true;
      result.timedOut = true;
      controller?.abort();
      resolve('timeout');
    }, timeoutMs);
  });

  // One deadline covers the entire sequence (mark, cleanup, clearing/refining).
  const fullSequenceTask = (async (): Promise<'done'> => {
    const preMark = await writePushSignedOutState({
      caches: deps.caches,
      indexedDB: deps.indexedDB,
      endpoint: null,
      userId: user?.id ?? null,
    });
    markSaved = preMark.saved;
    storageAttempted = preMark.storageAttempted;
    if (didTimeout) return 'done';

    const registration = await (typeof serviceWorker.getRegistration === 'function'
      ? serviceWorker.getRegistration()
      : serviceWorker.ready);
    if (didTimeout) return 'done';
    if (!registration || !registration.pushManager) {
      confirmedNoSubscription = true;
    } else if (typeof registration.pushManager.getSubscription === 'function') {
      const subscription = await registration.pushManager.getSubscription();
      if (didTimeout) return 'done';
      if (!subscription) {
        confirmedNoSubscription = true;
      } else {
        result.attempted = true;
        const endpoint = readSubscriptionEndpoint(subscription);
        knownEndpoint = endpoint;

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
      }
    }
    if (didTimeout) return 'done';

    const fullySucceeded =
      (confirmedNoSubscription && !result.attempted) ||
      (result.attempted &&
        result.browserUnsubscribed &&
        (Boolean(deps.skipServerDelete) || result.serverDeleted));
    if (fullySucceeded) {
      await clearPushSignedOut({ caches: deps.caches, indexedDB: deps.indexedDB });
    } else if (knownEndpoint || !markSaved) {
      const refined = await writePushSignedOutState({
        caches: deps.caches,
        indexedDB: deps.indexedDB,
        endpoint: knownEndpoint || null,
        userId: user?.id ?? null,
      });
      markSaved = markSaved || refined.saved;
      storageAttempted = storageAttempted || refined.storageAttempted;
    }
    return 'done';
  })().catch((): 'done' => 'done');

  try {
    await Promise.race([fullSequenceTask, timeoutPromise]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
  const fullySucceeded =
    !result.timedOut &&
    ((confirmedNoSubscription && !result.attempted) ||
      (result.attempted &&
        result.browserUnsubscribed &&
        (Boolean(deps.skipServerDelete) || result.serverDeleted)));
  const storageConfigured = resolveCaches(deps) !== null || resolveIndexedDb(deps) !== null;
  if (!fullySucceeded && !markSaved && (storageAttempted || (result.timedOut && storageConfigured))) {
    result.markFailed = true;
  }
  return result;
}
