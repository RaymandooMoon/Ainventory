import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { normalizeDeviceMemberId } from '../../src/services/deviceOwner.ts';
import {
  PUSH_LOGOUT_TIMEOUT_MS,
  PUSH_SIGNED_OUT_CACHE_KEY,
  PUSH_STATE_CACHE_NAME,
  PUSH_STATE_IDB_KEY,
  PUSH_STATE_IDB_STORE,
  clearPushSignedOutIfNewSubscription,
  markPushSignedOut,
  unregisterPushOnLogout,
  type CacheStorageLike,
  type PushFetchFn,
  type PushSubscriptionLike,
} from '../../src/services/pushSubscription.ts';
import { listDispatchCandidates } from '../../server/pushNotificationService.js';
import {
  PENDING_LOGOUT_KEY,
  clearPendingLogoutMark,
  getPendingLogoutMark,
  retryPendingLogout,
  setCurrentSessionRef,
  setPendingLogoutMark,
  setPendingLogoutMarkWithId,
  setStoredToken,
  waitWithTimeout,
} from '../../src/utils/api.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const SAMPLE_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/shared-device-endpoint';

function createServiceWorkerWithSub(subscription: PushSubscriptionLike | null) {
  return {
    async getRegistration() {
      return {
        pushManager: {
          async getSubscription() {
            return subscription;
          },
        },
      };
    },
  };
}

function createFakeCacheStorage() {
  const buckets = new Map<string, Map<string, Response>>();
  const ensure = (name: string) => {
    let map = buckets.get(name);
    if (!map) {
      map = new Map();
      buckets.set(name, map);
    }
    return map;
  };
  const storage: CacheStorageLike = {
    async open(cacheName: string) {
      const map = ensure(cacheName);
      return {
        async match(key: string) {
          const hit = map.get(key);
          return hit ? hit.clone() : undefined;
        },
        async put(key: string, response: Response) {
          map.set(key, response);
        },
        async delete(key: string) {
          return map.delete(key);
        },
      };
    },
  };
  return {
    storage,
    async readRaw(cacheName: string, key: string) {
      const hit = buckets.get(cacheName)?.get(key);
      return hit ? hit.clone() : undefined;
    },
    async putRaw(cacheName: string, key: string, body: string) {
      ensure(cacheName).set(key, new Response(body, { headers: { 'Content-Type': 'application/json' } }));
    },
  };
}

function runAppHandleLogout(options: {
  user: Record<string, unknown> | null;
  unregisterImpl: (user: unknown, deps: unknown) => Promise<unknown>;
  apiFetchImpl?: (url: string, init?: unknown) => Promise<unknown>;
  sessionRef?: string | null;
  retryPendingLogoutImpl?: () => Promise<boolean>;
  getPendingLogoutMarkImpl?: () => unknown;
  waitWithTimeoutImpl?: (promise: Promise<unknown>, ms: number) => Promise<void>;
  skipServerDelete?: boolean;
  lang?: string;
  toasts?: string[];
  events: string[];
}) {
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
  const start = appSrc.indexOf('const closeMemberSheets = useCallback(');
  const end = appSrc.indexOf('const handleAccountDeleted =');
  assert.ok(start > 0 && end > start, 'Expected handleLogout inside src/App.jsx');
  const snippet = `${appSrc.slice(start, end)}handleLogout`;
  const noop = () => {};
  const resolvedSessionRef =
    options.sessionRef === undefined ? 'session-ref-default' : options.sessionRef;
  let pendingMark = false;

  const handleLogout = vm.runInNewContext(snippet, {
    useCallback: (fn: unknown) => fn,
    activeUserRef: { current: options.user },
    authClaimSeqRef: { current: 0 },
    pendingPurgeResetRef: { current: false },
    normalizeDeviceMemberId,
    finishManualSignOutLooks: async () => ({ deleted: 0, kept: false }),
    garmentsMutationSeqRef: { current: 0 },
    setCurrentDeviceMemberId: noop,
    GUEST_DEVICE_OWNER_ID: 'guest',
    clearPortalTimers: noop,
    setLoginPortal: noop,
    setAccountSheetOpen: noop,
    setProfileModalOpen: noop,
    setMegascansLabOpen: noop,
    setSharedClosetModalOpen: noop,
    setClosetAiSheetOpen: noop,
    setFirstGuideAddModalOpen: noop,
    setOnboardingOpen: noop,
    setSelectedItemId: noop,
    setSampleImportOpen: noop,
    setPermissionDeniedDetail: noop,
    setPremiumPrompt: noop,
    setProSubscriptionModalOpen: noop,
    setCareArchiveModal: noop,
    setCareArchiveMapOpen: noop,
    setMasterySheetOpen: noop,
    setMcpOAuthRequest: noop,
    onboardingAutoPromptedRef: { current: false },
    clearCachedClosetAiHistory: noop,
    clearOnboardingDraft: noop,
    getCurrentSessionRef: () => resolvedSessionRef,
    setPendingLogoutMark: () => {
      pendingMark = true;
      return 1;
    },
    clearPendingLogoutMark: () => {
      pendingMark = false;
    },
    getPendingLogoutMark: () =>
      options.getPendingLogoutMarkImpl
        ? options.getPendingLogoutMarkImpl()
        : pendingMark
          ? { id: 'm1', memberId: String(options.user?.id ?? ''), at: 1 }
          : null,
    retryPendingLogout: () => {
      options.events.push('logout:retry');
      return options.retryPendingLogoutImpl
        ? options.retryPendingLogoutImpl()
        : Promise.resolve(false);
    },
    waitWithTimeout: (promise: Promise<unknown>, ms: number) =>
      options.waitWithTimeoutImpl
        ? options.waitWithTimeoutImpl(promise, ms)
        : waitWithTimeout(promise, ms),
    user: options.user,
    isSiteDemoUser: (u: { role?: string; username?: string; isSiteDemo?: boolean } | null) =>
      Boolean(u && (u.isSiteDemo || u.role === 'site_demo' || u.username === 'site_demo')),
    unregisterPushOnLogout: (u: unknown, deps: unknown) => {
      options.events.push('push:unregister');
      return options.unregisterImpl(u, deps);
    },
    getConfiguredApiBaseUrl: () => '/api',
    getStoredToken: () => 'member-token-123',
    isStaticStandaloneWithoutApi: () => Boolean(options.skipServerDelete),
    langRef: { current: options.lang || 'ko' },
    tx: (lang: string, ko: string, en: string) => (lang === 'en' ? en : ko),
    showToast: (msg: string) => {
      options.toasts?.push(msg);
      options.events.push(`toast:${msg}`);
    },
    apiFetch: (url: string, init?: unknown) => {
      options.events.push(`api:${url}`);
      return options.apiFetchImpl ? options.apiFetchImpl(url, init) : Promise.resolve({ ok: true });
    },
    setStoredToken: (token: string | null) => {
      options.events.push(`setStoredToken:${String(token)}`);
    },
    setCookieSessionActive: (active: boolean) => {
      options.events.push(`setCookieSessionActive:${String(active)}`);
    },
    setSampleDemoMode: noop,
    setUser: (next: unknown) => {
      options.events.push(`setUser:${String(next)}`);
    },
    setActiveRealClosetKey: noop,
    setWardrobeMode: noop,
    setClosetsOverview: noop,
    setGarments: noop,
    setWishlistGarments: noop,
    setPreEquippedGarment: noop,
    setExpiredSharedCloset: noop,
    setProgression: noop,
    setDemoOutfitsState: noop,
    setFaceHydrationTarget: noop,
    setSkinProfile: noop,
    createCleanSkinProfile: () => ({}),
    setBodySpec: noop,
    getDefaultBodySpec: () => ({}),
    setHasMemorizedFaceMeta: noop,
    setFaceMemoryChecked: noop,
    setDeviceFaceNoticeDismissedUserId: noop,
    resetAvatarSpecMemorySnapshot: noop,
    setShowAuthScreen: (open: boolean) => {
      options.events.push(`setShowAuthScreen:${String(open)}`);
    },
    isEmbedMode: false,
    window: { history: { replaceState: noop } },
    buildAppLoginPath: () => '/app/login',
    appBasePath: '/app',
  }) as () => Promise<void>;

  return handleLogout();
}

function createFakePushIdb(options: { failOpen?: boolean; failRead?: boolean } = {}) {
  const stores = new Map<string, Map<IDBValidKey, unknown>>();
  const ensure = (name: string) => {
    let map = stores.get(name);
    if (!map) {
      map = new Map();
      stores.set(name, map);
    }
    return map;
  };
  const factory = {
    open: () => {
      const req: {
        result: IDBDatabase | null;
        onupgradeneeded: ((ev: Event) => void) | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onblocked: ((ev: Event) => void) | null;
      } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        if (options.failOpen) {
          req.onerror?.(new Event('error'));
          return;
        }
        const isNew = stores.size === 0;
        const db = {
          objectStoreNames: { contains: (name: string) => stores.has(name) },
          createObjectStore: (name: string) => {
            ensure(name);
            return {};
          },
          close: () => {},
          transaction: (storeName: string) => {
            const map = ensure(storeName);
            const tx: {
              oncomplete: ((ev: Event) => void) | null;
              onerror: ((ev: Event) => void) | null;
              onabort: ((ev: Event) => void) | null;
              objectStore: () => Record<string, unknown>;
            } = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                get: (key: IDBValidKey) => {
                  const r: {
                    result: unknown;
                    onsuccess: ((ev: Event) => void) | null;
                    onerror: ((ev: Event) => void) | null;
                  } = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (options.failRead) {
                      r.onerror?.(new Event('error'));
                      return;
                    }
                    r.result = map.get(key);
                    r.onsuccess?.(new Event('success'));
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                  });
                  return r;
                },
                put: (value: unknown, key: IDBValidKey) => {
                  const r: {
                    result: unknown;
                    onsuccess: ((ev: Event) => void) | null;
                    onerror: ((ev: Event) => void) | null;
                  } = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    map.set(key, value);
                    r.result = key;
                    r.onsuccess?.(new Event('success'));
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                  });
                  return r;
                },
                delete: (key: IDBValidKey) => {
                  const r: {
                    result: unknown;
                    onsuccess: ((ev: Event) => void) | null;
                    onerror: ((ev: Event) => void) | null;
                  } = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    map.delete(key);
                    r.onsuccess?.(new Event('success'));
                    queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                  });
                  return r;
                },
              }),
            };
            return tx;
          },
        };
        req.result = db as unknown as IDBDatabase;
        if (isNew) req.onupgradeneeded?.(new Event('upgradeneeded'));
        req.onsuccess?.(new Event('success'));
      });
      return req;
    },
  } as unknown as IDBFactory;
  return {
    factory,
    read: () => stores.get(PUSH_STATE_IDB_STORE)?.get(PUSH_STATE_IDB_KEY),
  };
}

describe('unregisterPushOnLogout', () => {
  it('uses a 2-second default cap', () => {
    assert.equal(PUSH_LOGOUT_TIMEOUT_MS, 2000);
  });

  it('deletes this device endpoint before unsubscribing the browser subscription', async () => {
    const order: string[] = [];
    const calls: Array<{ url: string; init: Parameters<PushFetchFn>[1] }> = [];

    const fetchImpl: PushFetchFn = async (url, init) => {
      order.push('server:delete');
      calls.push({ url, init });
      return { ok: true };
    };
    const serviceWorker = createServiceWorkerWithSub({
      endpoint: SAMPLE_ENDPOINT,
      async unsubscribe() {
        order.push('browser:unsubscribe');
        return true;
      },
    });

    const res = await unregisterPushOnLogout(
      { id: 7, isSampleDemo: false },
      {
        apiBaseUrl: '/api/',
        authToken: 'tok-abc',
        serviceWorker,
        fetchImpl,
      }
    );

    assert.deepEqual(res, {
      attempted: true,
      serverDeleted: true,
      browserUnsubscribed: true,
      timedOut: false,
    });
    assert.deepEqual(order, ['server:delete', 'browser:unsubscribe']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/notifications/push/subscribe');
    assert.equal(calls[0].init.method, 'DELETE');
    assert.equal(calls[0].init.credentials, 'same-origin');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer tok-abc');
    assert.deepEqual(JSON.parse(calls[0].init.body), { endpoint: SAMPLE_ENDPOINT });
  });

  it('omits Authorization for cookie sessions and reads endpoint from toJSON fallback', async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = '';
    const res = await unregisterPushOnLogout(
      { id: 7 },
      {
        apiBaseUrl: '/api',
        authToken: '',
        serviceWorker: createServiceWorkerWithSub({
          toJSON: () => ({ endpoint: SAMPLE_ENDPOINT }),
          async unsubscribe() {
            return true;
          },
        }),
        fetchImpl: async (_url, init) => {
          capturedHeaders = init.headers;
          capturedBody = init.body;
          return { ok: true };
        },
      }
    );

    assert.equal(res.serverDeleted, true);
    assert.equal(res.browserUnsubscribed, true);
    assert.equal('Authorization' in capturedHeaders, false);
    assert.deepEqual(JSON.parse(capturedBody), { endpoint: SAMPLE_ENDPOINT });
  });

  it('does nothing for sample, site demo, or missing accounts', async () => {
    let swCalls = 0;
    let fetchCalls = 0;
    const serviceWorker = {
      async getRegistration() {
        swCalls += 1;
        return null;
      },
    };
    const fetchImpl: PushFetchFn = async () => {
      fetchCalls += 1;
      return { ok: true };
    };

    for (const account of [
      null,
      undefined,
      { id: 0, isSampleDemo: true },
      { id: 9, isSiteDemo: true },
      { id: 9, role: 'site_demo' },
      { id: 9, username: 'site_demo' },
    ]) {
      const res = await unregisterPushOnLogout(account, { serviceWorker, fetchImpl });
      assert.deepEqual(res, {
        attempted: false,
        serverDeleted: false,
        browserUnsubscribed: false,
        timedOut: false,
      });
    }

    assert.equal(swCalls, 0);
    assert.equal(fetchCalls, 0);
  });

  it('returns immediately when there is no registration or push subscription', async () => {
    let fetchCalls = 0;
    const fetchImpl: PushFetchFn = async () => {
      fetchCalls += 1;
      return { ok: true };
    };

    const noSw = await unregisterPushOnLogout({ id: 7 }, { serviceWorker: null, fetchImpl });
    const noReg = await unregisterPushOnLogout(
      { id: 7 },
      { serviceWorker: { async getRegistration() { return undefined; } }, fetchImpl }
    );
    const noSub = await unregisterPushOnLogout(
      { id: 7 },
      { serviceWorker: createServiceWorkerWithSub(null), fetchImpl }
    );

    assert.equal(noSw.attempted, false);
    assert.equal(noReg.attempted, false);
    assert.equal(noSub.attempted, false);
    assert.equal(fetchCalls, 0);
  });

  it('falls back to serviceWorker.ready when getRegistration is unavailable', async () => {
    let deleted = false;
    let unsubscribed = false;
    const res = await unregisterPushOnLogout(
      { id: 7 },
      {
        serviceWorker: {
          ready: Promise.resolve({
            pushManager: {
              async getSubscription() {
                return {
                  endpoint: SAMPLE_ENDPOINT,
                  async unsubscribe() {
                    unsubscribed = true;
                    return true;
                  },
                };
              },
            },
          }),
        },
        fetchImpl: async () => {
          deleted = true;
          return { ok: true };
        },
      }
    );

    assert.equal(deleted, true);
    assert.equal(unsubscribed, true);
    assert.equal(res.serverDeleted, true);
    assert.equal(res.browserUnsubscribed, true);
  });

  it('still unsubscribes the browser when the server fails or cannot be reached', async () => {
    for (const fetchImpl of [
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () => ({ ok: false }),
    ] as PushFetchFn[]) {
      let unsubscribed = false;
      const res = await unregisterPushOnLogout(
        { id: 7 },
        {
          serviceWorker: createServiceWorkerWithSub({
            endpoint: SAMPLE_ENDPOINT,
            async unsubscribe() {
              unsubscribed = true;
              return true;
            },
          }),
          fetchImpl,
        }
      );

      assert.equal(unsubscribed, true);
      assert.deepEqual(res, {
        attempted: true,
        serverDeleted: false,
        browserUnsubscribed: true,
        timedOut: false,
      });
    }
  });

  it('still deletes the server subscription when browser unsubscribe throws', async () => {
    let deleted = false;
    const res = await unregisterPushOnLogout(
      { id: 7 },
      {
        serviceWorker: createServiceWorkerWithSub({
          endpoint: SAMPLE_ENDPOINT,
          async unsubscribe() {
            throw new Error('unsubscribe failed');
          },
        }),
        fetchImpl: async () => {
          deleted = true;
          return { ok: true };
        },
      }
    );

    assert.equal(deleted, true);
    assert.deepEqual(res, {
      attempted: true,
      serverDeleted: true,
      browserUnsubscribed: false,
      timedOut: false,
    });
  });

  it('aborts after the timeout, still unsubscribes the browser, and never rejects', async () => {
    let aborted = false;
    let unsubscribed = false;
    const startedAt = Date.now();

    const res = await unregisterPushOnLogout(
      { id: 7 },
      {
        timeoutMs: 40,
        serviceWorker: createServiceWorkerWithSub({
          endpoint: SAMPLE_ENDPOINT,
          async unsubscribe() {
            unsubscribed = true;
            return true;
          },
        }),
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('aborted'));
            });
          }),
      }
    );

    assert.equal(aborted, true);
    assert.equal(unsubscribed, true);
    assert.equal(res.timedOut, true);
    assert.equal(res.serverDeleted, false);
    assert.equal(res.browserUnsubscribed, true);
    assert.ok(Date.now() - startedAt < 1000);
  });

  it('stops waiting when getRegistration hangs past the timeout', async () => {
    const startedAt = Date.now();
    const res = await unregisterPushOnLogout(
      { id: 7 },
      {
        timeoutMs: 40,
        serviceWorker: {
          getRegistration: () => new Promise(() => {}),
        },
        fetchImpl: async () => ({ ok: true }),
      }
    );

    assert.equal(res.timedOut, true);
    assert.equal(res.attempted, false);
    assert.ok(Date.now() - startedAt < 1000);
  });

  it('never sends an empty endpoint to DELETE so other devices stay subscribed', async () => {
    let fetchCalls = 0;
    let unsubscribed = false;

    const res = await unregisterPushOnLogout(
      { id: 7 },
      {
        serviceWorker: createServiceWorkerWithSub({
          endpoint: '   ',
          async unsubscribe() {
            unsubscribed = true;
            return true;
          },
        }),
        fetchImpl: async () => {
          fetchCalls += 1;
          return { ok: true };
        },
      }
    );

    assert.equal(fetchCalls, 0);
    assert.equal(unsubscribed, true);
    assert.equal(res.serverDeleted, false);
    assert.equal(res.browserUnsubscribed, true);
  });
});

describe('App handleLogout push cleanup integration', () => {
  it('runs push cleanup before ending the server session and clearing local auth state', async () => {
    const events: string[] = [];
    const capturedDeps: Array<Record<string, unknown>> = [];

    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      events,
      unregisterImpl: async (_user, deps) => {
        // Copy out of the vm realm so deepStrictEqual compares host-realm prototypes.
        capturedDeps.push({ ...(deps as Record<string, unknown>) });
        await new Promise((resolve) => setTimeout(resolve, 10));
      },
    });

    assert.deepEqual(events, [
      'push:unregister',
      'api:/auth/logout',
      'setStoredToken:null',
      'setCookieSessionActive:false',
      'setUser:null',
      'setShowAuthScreen:true',
    ]);
    assert.equal(capturedDeps.length, 1);
    assert.deepEqual(capturedDeps[0], {
      apiBaseUrl: '/api',
      authToken: 'member-token-123',
      skipServerDelete: false,
    });
  });

  it('finishes signing out even if push cleanup rejects unexpectedly', async () => {
    const events: string[] = [];
    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      events,
      unregisterImpl: async () => {
        throw new Error('unexpected push error');
      },
    });

    assert.deepEqual(events, [
      'push:unregister',
      'api:/auth/logout',
      'setStoredToken:null',
      'setCookieSessionActive:false',
      'setUser:null',
      'setShowAuthScreen:true',
    ]);
  });

  it('does nothing for sample or site demo accounts during sign-out', async () => {
    const sampleEvents: string[] = [];
    await runAppHandleLogout({
      user: { id: 0, isSampleDemo: true },
      events: sampleEvents,
      unregisterImpl: async () => {},
    });
    assert.deepEqual(sampleEvents, [
      'setStoredToken:null',
      'setCookieSessionActive:false',
      'setUser:null',
      'setShowAuthScreen:true',
    ]);

    const demoEvents: string[] = [];
    await runAppHandleLogout({
      user: { id: 9, role: 'site_demo', username: 'site_demo' },
      events: demoEvents,
      unregisterImpl: async () => {},
    });
    assert.deepEqual(demoEvents, [
      'api:/auth/logout',
      'setStoredToken:null',
      'setCookieSessionActive:false',
      'setUser:null',
      'setShowAuthScreen:true',
    ]);
  });

  it('tells the member in one sentence when the server could not be told', async () => {
    const failToasts: string[] = [];
    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      events: [],
      toasts: failToasts,
      lang: 'ko',
      unregisterImpl: async () => ({
        attempted: true,
        serverDeleted: false,
        browserUnsubscribed: false,
        timedOut: false,
      }),
    });
    assert.deepEqual(failToasts, [
      '서버에 알림 해제를 알리지 못해 이 기기에서는 알림 내용을 숨겨 둘게요.',
    ]);

    const timeoutEnToasts: string[] = [];
    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      events: [],
      toasts: timeoutEnToasts,
      lang: 'en',
      unregisterImpl: async () => ({
        attempted: false,
        serverDeleted: false,
        browserUnsubscribed: false,
        timedOut: true,
      }),
    });
    assert.deepEqual(timeoutEnToasts, [
      'Could not tell the server to turn off alerts, so alert details stay hidden on this device.',
    ]);

    const serverOkToasts: string[] = [];
    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      events: [],
      toasts: serverOkToasts,
      unregisterImpl: async () => ({
        attempted: true,
        serverDeleted: true,
        browserUnsubscribed: false,
        timedOut: true,
      }),
    });
    assert.deepEqual(serverOkToasts, []);

    const standaloneToasts: string[] = [];
    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      skipServerDelete: true,
      events: [],
      toasts: standaloneToasts,
      unregisterImpl: async () => ({
        attempted: true,
        serverDeleted: false,
        browserUnsubscribed: false,
        timedOut: false,
      }),
    });
    assert.deepEqual(standaloneToasts, []);

    const markFailedToasts: string[] = [];
    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      events: [],
      toasts: markFailedToasts,
      lang: 'ko',
      unregisterImpl: async () => ({
        attempted: false,
        serverDeleted: false,
        browserUnsubscribed: false,
        timedOut: false,
        markFailed: true,
      }),
    });
    assert.deepEqual(markFailedToasts, [
      '이 기기에서 알림 숨김 상태를 저장하지 못했어요. 브라우저 설정에서 알림을 꺼 주세요.',
    ]);
  });
});

describe('signed-out push suppression marker and service worker', () => {
  it('stores a signed-out marker when both server DELETE and browser unsubscribe fail or time out', async () => {
    const fakeCaches = createFakeCacheStorage();
    const failRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        caches: fakeCaches.storage,
        serviceWorker: createServiceWorkerWithSub({
          endpoint: SAMPLE_ENDPOINT,
          async unsubscribe() {
            throw new Error('unsubscribe failed');
          },
        }),
        fetchImpl: async () => ({ ok: false }),
      }
    );
    assert.deepEqual(failRes, {
      attempted: true,
      serverDeleted: false,
      browserUnsubscribed: false,
      timedOut: false,
    });
    const failMarker = (await (
      await fakeCaches.readRaw(PUSH_STATE_CACHE_NAME, PUSH_SIGNED_OUT_CACHE_KEY)
    )?.json()) as { signedOut?: boolean; endpoint?: string | null };
    assert.equal(failMarker?.signedOut, true);
    assert.equal(failMarker?.endpoint, SAMPLE_ENDPOINT);

    const timeoutCaches = createFakeCacheStorage();
    const timeoutRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        timeoutMs: 30,
        caches: timeoutCaches.storage,
        serviceWorker: {
          getRegistration: () => new Promise(() => {}),
        },
        fetchImpl: async () => ({ ok: true }),
      }
    );
    assert.equal(timeoutRes.timedOut, true);
    const timeoutMarker = (await (
      await timeoutCaches.readRaw(PUSH_STATE_CACHE_NAME, PUSH_SIGNED_OUT_CACHE_KEY)
    )?.json()) as { signedOut?: boolean; endpoint?: string | null };
    assert.equal(timeoutMarker?.signedOut, true);
    assert.equal(timeoutMarker?.endpoint, null);

    const cleanCaches = createFakeCacheStorage();
    const cleanRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        caches: cleanCaches.storage,
        serviceWorker: createServiceWorkerWithSub({
          endpoint: SAMPLE_ENDPOINT,
          async unsubscribe() {
            return true;
          },
        }),
        fetchImpl: async () => ({ ok: true }),
      }
    );
    assert.equal(cleanRes.serverDeleted, true);
    assert.equal(cleanRes.browserUnsubscribed, true);
    assert.equal(
      await cleanCaches.readRaw(PUSH_STATE_CACHE_NAME, PUSH_SIGNED_OUT_CACHE_KEY),
      undefined
    );
  });

  it('keeps the pre-set signed-out mark when getRegistration or getSubscription throws', async () => {
    const regCaches = createFakeCacheStorage();
    const regRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        caches: regCaches.storage,
        serviceWorker: {
          async getRegistration() {
            throw new Error('registration lookup failed');
          },
        },
        fetchImpl: async () => ({ ok: true }),
      }
    );
    assert.equal(regRes.attempted, false);
    const regMarker = (await (
      await regCaches.readRaw(PUSH_STATE_CACHE_NAME, PUSH_SIGNED_OUT_CACHE_KEY)
    )?.json()) as { signedOut?: boolean; endpoint?: string | null };
    assert.equal(regMarker?.signedOut, true);
    assert.equal(regMarker?.endpoint, null);

    const subCaches = createFakeCacheStorage();
    const subRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        caches: subCaches.storage,
        serviceWorker: {
          async getRegistration() {
            return {
              pushManager: {
                async getSubscription() {
                  throw new Error('subscription lookup failed');
                },
              },
            };
          },
        },
        fetchImpl: async () => ({ ok: true }),
      }
    );
    assert.equal(subRes.attempted, false);
    const subMarker = (await (
      await subCaches.readRaw(PUSH_STATE_CACHE_NAME, PUSH_SIGNED_OUT_CACHE_KEY)
    )?.json()) as { signedOut?: boolean; endpoint?: string | null };
    assert.equal(subMarker?.signedOut, true);
    assert.equal(subMarker?.endpoint, null);
  });

  it('falls back to IndexedDB when cache.put fails and sets markFailed when both fail', async () => {
    const failingCaches: CacheStorageLike = {
      async open() {
        return {
          async match() {
            return undefined;
          },
          async put() {
            throw new Error('cache quota exceeded');
          },
          async delete() {
            return false;
          },
        };
      },
    };
    const idb = createFakePushIdb();
    const fallbackRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        caches: failingCaches,
        indexedDB: idb.factory,
        serviceWorker: {
          async getRegistration() {
            throw new Error('lookup failed');
          },
        },
      }
    );
    assert.equal(fallbackRes.markFailed, undefined);
    assert.equal((idb.read() as { signedOut?: boolean } | undefined)?.signedOut, true);

    const brokenIdb = createFakePushIdb({ failOpen: true });
    const bothFailedRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        caches: failingCaches,
        indexedDB: brokenIdb.factory,
        serviceWorker: {
          async getRegistration() {
            throw new Error('lookup failed');
          },
        },
      }
    );
    assert.equal(bothFailedRes.markFailed, true);
  });

  it('bounds the entire sequence (mark, cleanup, clearing) with one timeout', async () => {
    // 1) Hanging cache.put during the initial mark finishes within the limit and sets markFailed.
    const hangingPutCaches: CacheStorageLike = {
      async open() {
        return {
          async match() {
            return undefined;
          },
          put: () => new Promise<void>(() => {}),
          async delete() {
            return false;
          },
        };
      },
    };
    const putStart = Date.now();
    const putRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        timeoutMs: 30,
        caches: hangingPutCaches,
        serviceWorker: createServiceWorkerWithSub({
          endpoint: SAMPLE_ENDPOINT,
          async unsubscribe() {
            return true;
          },
        }),
        fetchImpl: async () => ({ ok: true }),
      }
    );
    assert.equal(putRes.timedOut, true);
    assert.equal(putRes.markFailed, true);
    assert.ok(Date.now() - putStart < 1000);

    // 2) Hanging cache.delete during final clearing finishes within the limit and keeps the mark.
    const backing = new Map<string, Response>();
    const hangingDeleteCaches: CacheStorageLike = {
      async open() {
        return {
          async match(key: string) {
            return backing.get(key)?.clone();
          },
          async put(key: string, response: Response) {
            backing.set(key, response);
          },
          delete: () => new Promise<boolean>(() => {}),
        };
      },
    };
    const deleteStart = Date.now();
    const deleteRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        timeoutMs: 30,
        caches: hangingDeleteCaches,
        serviceWorker: createServiceWorkerWithSub({
          endpoint: SAMPLE_ENDPOINT,
          async unsubscribe() {
            return true;
          },
        }),
        fetchImpl: async () => ({ ok: true }),
      }
    );
    assert.equal(deleteRes.timedOut, true);
    assert.equal(deleteRes.markFailed, undefined);
    assert.ok(Date.now() - deleteStart < 1000);
    const keptMark = (await backing.get(PUSH_SIGNED_OUT_CACHE_KEY)?.clone().json()) as {
      signedOut?: boolean;
    };
    assert.equal(keptMark?.signedOut, true);

    // 3) Failing cache.put with hanging indexedDB.open finishes within the limit and sets markFailed.
    const failingCaches: CacheStorageLike = {
      async open() {
        return {
          async match() {
            return undefined;
          },
          async put() {
            throw new Error('put failed');
          },
          async delete() {
            return false;
          },
        };
      },
    };
    const hangingIdb = {
      open: () => ({
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      }),
    } as unknown as IDBFactory;
    const idbStart = Date.now();
    const idbRes = await unregisterPushOnLogout(
      { id: 7 },
      {
        timeoutMs: 30,
        caches: failingCaches,
        indexedDB: hangingIdb,
        serviceWorker: createServiceWorkerWithSub({
          endpoint: SAMPLE_ENDPOINT,
          async unsubscribe() {
            return true;
          },
        }),
        fetchImpl: async () => ({ ok: true }),
      }
    );
    assert.equal(idbRes.timedOut, true);
    assert.equal(idbRes.markFailed, true);
    assert.ok(Date.now() - idbStart < 1000);
  });

  it('clears the signed-out marker only when a new subscription endpoint is present', async () => {
    const fakeCaches = createFakeCacheStorage();
    await markPushSignedOut({ caches: fakeCaches.storage, endpoint: SAMPLE_ENDPOINT, userId: 7 });

    assert.equal(
      await clearPushSignedOutIfNewSubscription({
        caches: fakeCaches.storage,
        serviceWorker: createServiceWorkerWithSub(null),
      }),
      false
    );
    assert.equal(
      await clearPushSignedOutIfNewSubscription({
        caches: fakeCaches.storage,
        serviceWorker: createServiceWorkerWithSub({
          endpoint: SAMPLE_ENDPOINT,
          async unsubscribe() {
            return true;
          },
        }),
      }),
      false
    );
    assert.ok(await fakeCaches.readRaw(PUSH_STATE_CACHE_NAME, PUSH_SIGNED_OUT_CACHE_KEY));

    assert.equal(
      await clearPushSignedOutIfNewSubscription({
        caches: fakeCaches.storage,
        serviceWorker: createServiceWorkerWithSub({
          endpoint: 'https://fcm.googleapis.com/fcm/send/new-member-endpoint',
          async unsubscribe() {
            return true;
          },
        }),
      }),
      true
    );
    assert.equal(
      await fakeCaches.readRaw(PUSH_STATE_CACHE_NAME, PUSH_SIGNED_OUT_CACHE_KEY),
      undefined
    );

    // Unknown previous endpoint stays set until a new subscription is explicitly confirmed.
    await markPushSignedOut({ caches: fakeCaches.storage, endpoint: null, userId: 7 });
    assert.equal(
      await clearPushSignedOutIfNewSubscription({
        caches: fakeCaches.storage,
        newEndpoint: SAMPLE_ENDPOINT,
      }),
      false
    );
    assert.equal(
      await clearPushSignedOutIfNewSubscription({
        caches: fakeCaches.storage,
        newEndpoint: SAMPLE_ENDPOINT,
        confirmNewSubscription: true,
      }),
      true
    );
  });

  for (const relPath of ['site/public/sw.js', 'public/sw.js']) {
    it(`${relPath} shows only a neutral notification while signed-out marker is set`, async () => {
      const swSrc = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const fakeCaches = createFakeCacheStorage();
      const listeners = new Map<string, (ev: unknown) => void>();
      const shown: Array<{ title: string; options: Record<string, unknown> }> = [];

      vm.runInNewContext(swSrc, {
        self: {
          location: { origin: 'https://ainvtry.com' },
          registration: {
            scope: 'https://ainvtry.com/',
            async showNotification(title: string, options: Record<string, unknown>) {
              shown.push({ title, options });
            },
          },
          addEventListener(name: string, fn: (ev: unknown) => void) {
            listeners.set(name, fn);
          },
          skipWaiting: async () => {},
          clients: { claim: async () => {}, matchAll: async () => [] },
        },
        caches: fakeCaches.storage,
        URL,
        Response,
        console,
      });

      const dispatchPush = async () => {
        const pending: Promise<unknown>[] = [];
        listeners.get('push')?.({
          data: {
            json: () => ({
              title: 'Private Member Outfit',
              body: 'Secret garment alert for member 7',
              url: '/app#item/777',
              tag: 'member-7-private',
            }),
            text: () => 'Secret garment alert for member 7',
          },
          waitUntil(promise: Promise<unknown>) {
            pending.push(promise);
          },
        });
        await Promise.all(pending);
      };

      await markPushSignedOut({ caches: fakeCaches.storage, endpoint: SAMPLE_ENDPOINT, userId: 7 });
      await dispatchPush();
      assert.equal(shown.length, 1);
      assert.equal(shown[0].title, 'iNVTRY');
      assert.equal(shown[0].options.body, '새 알림이 있어요. 로그인해서 확인해 주세요.');
      assert.equal(shown[0].options.tag, 'ainventory-push-signed-out');
      assert.equal(JSON.stringify(shown[0].options.data), JSON.stringify({ url: '/app/login' }));
      assert.equal(JSON.stringify(shown[0]).includes('Secret'), false);
      assert.equal(JSON.stringify(shown[0]).includes('777'), false);

      // Corrupted marker entry fails closed to the neutral notice.
      await fakeCaches.putRaw(PUSH_STATE_CACHE_NAME, PUSH_SIGNED_OUT_CACHE_KEY, '{broken');
      await dispatchPush();
      assert.equal(shown.length, 2);
      assert.equal(shown[1].options.body, '새 알림이 있어요. 로그인해서 확인해 주세요.');

      // Once cleared by a new subscription, normal payload notices resume.
      await clearPushSignedOutIfNewSubscription({
        caches: fakeCaches.storage,
        newEndpoint: 'https://fcm.googleapis.com/fcm/send/new-member-endpoint',
        confirmNewSubscription: true,
      });
      await dispatchPush();
      assert.equal(shown.length, 3);
      assert.equal(shown[2].title, 'Private Member Outfit');
      assert.equal(shown[2].options.body, 'Secret garment alert for member 7');
    });

    it(`${relPath} shows neutral text when state cannot be read and normal text when clear`, async () => {
      const swSrc = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const runCase = async (env: { caches?: unknown; indexedDB?: unknown }) => {
        const listeners = new Map<string, (ev: unknown) => void>();
        const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
        vm.runInNewContext(swSrc, {
          self: {
            location: { origin: 'https://ainvtry.com' },
            registration: {
              scope: 'https://ainvtry.com/',
              async showNotification(title: string, options: Record<string, unknown>) {
                shown.push({ title, options });
              },
            },
            addEventListener(name: string, fn: (ev: unknown) => void) {
              listeners.set(name, fn);
            },
            skipWaiting: async () => {},
            clients: { claim: async () => {}, matchAll: async () => [] },
          },
          caches: env.caches,
          indexedDB: env.indexedDB,
          URL,
          Response,
          console,
        });
        const pending: Promise<unknown>[] = [];
        listeners.get('push')?.({
          data: {
            json: () => ({ title: 'Member Title', body: 'Member Private Body', url: '/app#outfits' }),
            text: () => 'Member Private Body',
          },
          waitUntil(promise: Promise<unknown>) {
            pending.push(promise);
          },
        });
        await Promise.all(pending);
        return shown[0];
      };

      // Neither Cache nor IndexedDB available -> neutral text.
      const unreadable = await runCase({});
      assert.equal(unreadable.options.body, '새 알림이 있어요. 로그인해서 확인해 주세요.');

      // Cache throws -> neutral text.
      const cacheError = await runCase({
        caches: {
          async open() {
            throw new Error('cache read failed');
          },
        },
        indexedDB: createFakePushIdb().factory,
      });
      assert.equal(cacheError.options.body, '새 알림이 있어요. 로그인해서 확인해 주세요.');

      // IndexedDB read fails -> neutral text.
      const idbError = await runCase({
        caches: createFakeCacheStorage().storage,
        indexedDB: createFakePushIdb({ failRead: true }).factory,
      });
      assert.equal(idbError.options.body, '새 알림이 있어요. 로그인해서 확인해 주세요.');

      // Signed-out mark stored in IndexedDB fallback -> neutral text.
      const fallbackCaches = createFakeCacheStorage();
      const fallbackIdb = createFakePushIdb();
      await markPushSignedOut({
        caches: {
          async open() {
            return {
              async match() {
                return undefined;
              },
              async put() {
                throw new Error('put failed');
              },
              async delete() {
                return false;
              },
            };
          },
        },
        indexedDB: fallbackIdb.factory,
        endpoint: SAMPLE_ENDPOINT,
        userId: 7,
      });
      const idbMarked = await runCase({
        caches: fallbackCaches.storage,
        indexedDB: fallbackIdb.factory,
      });
      assert.equal(idbMarked.options.body, '새 알림이 있어요. 로그인해서 확인해 주세요.');

      // Readable stores with no mark -> normal notice for signed-in member.
      const normal = await runCase({
        caches: createFakeCacheStorage().storage,
        indexedDB: createFakePushIdb().factory,
      });
      assert.equal(normal.title, 'Member Title');
      assert.equal(normal.options.body, 'Member Private Body');
    });
  }
});

describe('Sleeper push candidates across member closets and notification prefs guard', () => {
  it('checks member-owned garments across all joined closets and never names another member or unknown-owner garment in a shared closet', async () => {
    const nowMs = Date.parse('2026-12-26T03:00:00.000Z');
    const executedSql: string[] = [];
    const closets = [
      { id: 1, closet_key: 'closet_u1', closet_type: 'personal' },
      { id: 2, closet_key: 'closet_u2', closet_type: 'personal' },
      { id: 3, closet_key: 'closet_u3', closet_type: 'personal' },
      { id: 10, closet_key: 'shared_1', closet_type: 'shared' },
    ];
    const memberships = [
      { closet_id: 1, user_id: 1 },
      { closet_id: 2, user_id: 2 },
      { closet_id: 3, user_id: 3 },
      { closet_id: 10, user_id: 1 },
      { closet_id: 10, user_id: 2 },
      { closet_id: 10, user_id: 3 },
    ];
    const garments = [
      {
        id: 11,
        closet_owner: 'shared_1',
        owner_user_id: 2,
        name: 'Partner Wool Coat',
        status: 'active',
        wear_count: 0,
        last_worn_date: '2026-01-01',
        created_at: '2025-12-01',
      },
      {
        id: 12,
        closet_owner: 'shared_1',
        owner_user_id: null,
        name: 'Unknown Owner Shirt',
        status: 'active',
        wear_count: 0,
        last_worn_date: '2026-01-01',
        created_at: '2025-12-01',
      },
      {
        id: 13,
        closet_owner: 'shared_1',
        owner_user_id: 1,
        name: 'Member One Knit',
        status: 'active',
        wear_count: 0,
        last_worn_date: '2026-01-01',
        created_at: '2025-12-01',
      },
      {
        id: 14,
        closet_owner: 'closet_u3',
        owner_user_id: null,
        name: 'Personal Legacy Jacket',
        status: 'active',
        wear_count: 0,
        last_worn_date: '2026-01-01',
        created_at: '2025-12-01',
      },
    ];
    const mockDb = {
      async exec() {},
      prepare(sql: string) {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        executedSql.push(normalized);
        return {
          async get(...params: unknown[]) {
            if (normalized === 'SELECT closet_type FROM closets WHERE closet_key = ?') {
              return closets.find((c) => c.closet_key === params[0]);
            }
            return undefined;
          },
          async all(...params: unknown[]) {
            if (normalized.includes('FROM notification_prefs p')) {
              return [1, 2, 3].map((uid) => ({
                user_id: uid,
                display_name: `User ${uid}`,
                default_closet: `closet_u${uid}`,
                daily_weather_hour_kst: 7,
                endpoint: `https://push.example/u${uid}`,
                p256dh: 'p',
                auth: 'a',
                platform: 'web',
                native_token: null,
              }));
            }
            if (normalized.includes('SELECT c.closet_key, c.closet_type FROM closet_members cm')) {
              const uid = Number(params[0]);
              return memberships
                .filter((m) => m.user_id === uid)
                .map((m) => closets.find((c) => c.id === m.closet_id))
                .filter((c): c is { id: number; closet_key: string; closet_type: string } =>
                  Boolean(c && c.closet_type !== 'wishlist' && c.closet_key !== 'sample')
                )
                .map((c) => ({ closet_key: c.closet_key, closet_type: c.closet_type }));
            }
            if (normalized.includes('FROM garments') && normalized.includes('AND owner_user_id = ?')) {
              const uid = Number(params[params.length - 1]);
              const keys = new Set(params.slice(0, -1).map(String));
              return garments
                .filter((g) => keys.has(g.closet_owner) && g.owner_user_id === uid && g.status === 'active')
                .map((g) => ({ ...g }));
            }
            if (normalized.includes('FROM garments') && normalized.includes('owner_user_id IS NULL')) {
              const uid = Number(params[params.length - 1]);
              const keys = new Set(params.slice(0, -2).map(String));
              return garments
                .filter((g) => {
                  if (!keys.has(g.closet_owner) || g.status !== 'active') return false;
                  if (g.owner_user_id === uid) return true;
                  if (g.owner_user_id === null) {
                    const closet = closets.find((c) => c.closet_key === g.closet_owner);
                    if (!closet) return true;
                    return !memberships.some((m) => m.closet_id === closet.id && m.user_id !== uid);
                  }
                  return false;
                })
                .map((g) => ({ ...g }));
            }
            return [];
          },
        };
      },
    };

    const candidates = await listDispatchCandidates(mockDb, {
      kind: 'sleeper_weekly',
      nowMs,
    });
    const byUser = new Map(
      candidates.map((c: { userId: number; sleeperGarmentName?: string | null }) => [
        c.userId,
        c.sleeperGarmentName,
      ])
    );
    assert.equal(byUser.get(1), 'Member One Knit');
    assert.equal(byUser.get(2), 'Partner Wool Coat');
    assert.equal(byUser.get(3), 'Personal Legacy Jacket');
    assert.equal(
      executedSql.some((q) => q.includes('FROM garments') && q.includes('AND owner_user_id = ?')),
      true
    );
  });

  it('disables notification switches on load failure, offers reload, and sends only the changed switch in AccountSettingsSheet', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/AccountSettingsSheet.jsx'),
      'utf8'
    );
    assert.match(src, /const \[notifRetryNonce, setNotifRetryNonce\] = useState\(0\);/);
    assert.match(src, /disabled=\{notifPrefs\.saving \|\| !notifPrefs\.prefsKnown\}/);
    assert.match(src, /data-notif-load-error="true"/);
    assert.match(src, /data-notif-retry-btn="true"/);
    assert.ok(src.includes("tx(lang, '다시 불러오기', 'Reload')"));
    assert.match(
      src,
      /const patchBody =\s*field === 'daily_weather'\s*\?\s*\{ dailyWeatherEnabled: nextDaily \}\s*:\s*\{ sleeperWeeklyEnabled: nextSleeper \};/
    );
    assert.match(src, /body:\s*JSON\.stringify\(patchBody\)/);
  });
});

function withLogoutTestEnv(run: (ctx: {
  store: Map<string, string>;
  setOnline: (onLine: boolean) => void;
  setFetch: (impl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>) => void;
}) => Promise<void>): Promise<void> {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  const store = new Map<string, string>();
  const memoryStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
  const setOnline = (onLine: boolean) => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine },
      configurable: true,
      writable: true,
    });
  };
  const setFetch = (
    impl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
  ) => {
    Object.defineProperty(globalThis, 'fetch', {
      value: impl,
      configurable: true,
      writable: true,
    });
  };
  setOnline(true);
  return run({ store, setOnline, setFetch }).finally(() => {
    setCurrentSessionRef(null);
    clearPendingLogoutMark();
    setStoredToken(null);
    if (prevStorage) {
      Object.defineProperty(globalThis, 'localStorage', prevStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (prevNavigator) {
      Object.defineProperty(globalThis, 'navigator', prevNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
    if (prevFetch) {
      Object.defineProperty(globalThis, 'fetch', prevFetch);
    } else {
      Reflect.deleteProperty(globalThis, 'fetch');
    }
  });
}

describe('AU5 sign-out without session ref and cross-tab pending logout marks', () => {
  it('ends nothing and removes the mark when /auth/me shows another member', async () => {
    await withLogoutTestEnv(async ({ setFetch }) => {
      const calls: Array<{ url: string; method: string; body: string }> = [];
      setStoredToken('tok-member-2');
      setCurrentSessionRef(null);
      setPendingLogoutMark(1);
      setFetch(async (input, init) => {
        const url = String(input);
        calls.push({ url, method: init?.method || 'GET', body: String(init?.body || '') });
        if (url.endsWith('/auth/me')) {
          return new Response(JSON.stringify({ user: { id: 2 }, sessionRef: 'ref-member-2' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

      const ok = await retryPendingLogout();
      assert.equal(ok, true);
      assert.equal(getPendingLogoutMark(), null);
      assert.equal(calls.length, 1);
      assert.ok(calls[0].url.endsWith('/auth/me'));
      assert.equal(calls.some((c) => c.url.endsWith('/auth/logout')), false);
    });
  });

  it('ends the same member session by ref when /auth/me returns a sessionRef', async () => {
    await withLogoutTestEnv(async ({ setFetch }) => {
      const calls: Array<{ url: string; method: string; body: string }> = [];
      setStoredToken(null);
      setCurrentSessionRef(null);
      setPendingLogoutMark(42);
      setFetch(async (input, init) => {
        const url = String(input);
        calls.push({ url, method: init?.method || 'GET', body: String(init?.body || '') });
        if (url.endsWith('/auth/me')) {
          return new Response(JSON.stringify({ user: { id: 42 }, sessionRef: 'ref-from-me', sessionAgeSec: 3600 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

      const ok = await retryPendingLogout();
      assert.equal(ok, true);
      assert.equal(getPendingLogoutMark(), null);
      assert.equal(calls.length, 2);
      assert.ok(calls[0].url.endsWith('/auth/me'));
      assert.ok(calls[1].url.endsWith('/auth/logout'));
      assert.equal(calls[1].method, 'POST');
      assert.deepEqual(JSON.parse(calls[1].body), { sessionRef: 'ref-from-me' });
    });
  });

  it('sends a bare POST without sessionRef only when this tab sends a Bearer token', async () => {
    await withLogoutTestEnv(async ({ setFetch }) => {
      const calls: Array<{ url: string; auth: string; body: string }> = [];
      setFetch(async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push({
          url,
          auth: headers.get('Authorization') || '',
          body: String(init?.body || ''),
        });
        if (url.endsWith('/auth/me')) {
          return new Response(JSON.stringify({ user: { id: 42 } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

      // Cookie-only session (no Bearer token): do not send bare POST, keep mark.
      setStoredToken(null);
      setCurrentSessionRef(null);
      setPendingLogoutMark(42);
      const cookieOk = await retryPendingLogout();
      assert.equal(cookieOk, false);
      assert.ok(getPendingLogoutMark());
      assert.equal(calls.length, 1);
      assert.equal(calls.some((c) => c.url.endsWith('/auth/logout')), false);

      // Bearer token in this tab: send plain POST once with Authorization header.
      calls.length = 0;
      setStoredToken('tab-bearer-42');
      setCurrentSessionRef(null);
      setPendingLogoutMark(42);
      const bearerOk = await retryPendingLogout();
      assert.equal(bearerOk, true);
      assert.equal(getPendingLogoutMark(), null);
      assert.equal(calls.length, 2);
      assert.ok(calls[1].url.endsWith('/auth/logout'));
      assert.equal(calls[1].auth, 'Bearer tab-bearer-42');
      assert.equal(calls[1].body, '');
    });
  });

  it('keeps the mark and shows one KO/EN toast without clearing token before retryPendingLogout when offline without a ref', async () => {
    await withLogoutTestEnv(async ({ setOnline, setFetch }) => {
      let fetchCalls = 0;
      setOnline(false);
      setStoredToken('tok-offline-42');
      setCurrentSessionRef(null);
      setPendingLogoutMark(42);
      setFetch(async () => {
        fetchCalls += 1;
        throw new TypeError('offline');
      });

      const retryOk = await retryPendingLogout();
      assert.equal(retryOk, false);
      assert.equal(fetchCalls, 0);
      assert.ok(getPendingLogoutMark());
    });

    const koEvents: string[] = [];
    const koToasts: string[] = [];
    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      sessionRef: null,
      lang: 'ko',
      events: koEvents,
      toasts: koToasts,
      unregisterImpl: async () => ({ attempted: false, serverDeleted: false, browserUnsubscribed: false, timedOut: false }),
      retryPendingLogoutImpl: async () => false,
    });
    assert.ok(koEvents.indexOf('logout:retry') >= 0);
    assert.ok(koEvents.indexOf('logout:retry') < koEvents.indexOf('setStoredToken:null'));
    assert.equal(koEvents.includes('api:/auth/logout'), false);
    assert.deepEqual(koToasts, [
      '서버에 로그아웃을 알리지 못했어요. 인터넷에 연결되면 다시 알릴게요.',
    ]);

    const enToasts: string[] = [];
    await runAppHandleLogout({
      user: { id: 42, isSampleDemo: false },
      sessionRef: null,
      lang: 'en',
      events: [],
      toasts: enToasts,
      unregisterImpl: async () => ({ attempted: false, serverDeleted: false, browserUnsubscribed: false, timedOut: false }),
      retryPendingLogoutImpl: async () => false,
    });
    assert.deepEqual(enToasts, [
      'Could not tell the server about the sign-out. It will be sent again when you are online.',
    ]);
  });

  it('bounds waiting with waitWithTimeout when a retry hangs', async () => {
    const startedAt = Date.now();
    await waitWithTimeout(new Promise(() => {}), 30);
    assert.ok(Date.now() - startedAt < 1000);
  });

  it('does not remove another tab mark, handles legacy marks without id, and clears unconditionally on real sign-in', async () => {
    await withLogoutTestEnv(async ({ store, setFetch }) => {
      // 1) Mark written with id is not cleared when another tab writes a newer mark.
      setCurrentSessionRef('ref-a');
      const entryA = setPendingLogoutMarkWithId(42);
      assert.equal(typeof entryA.id, 'string');
      assert.ok(entryA.id.length > 0);
      assert.equal(getPendingLogoutMark()?.id, entryA.id);

      const otherTabMark = { id: 'other-tab-id-99', memberId: '42', at: Date.now() + 10, ref: 'ref-b' };
      store.set(PENDING_LOGOUT_KEY, JSON.stringify(otherTabMark));
      clearPendingLogoutMark(entryA.revision);
      assert.equal(getPendingLogoutMark()?.id, 'other-tab-id-99');
      clearPendingLogoutMark(entryA.mark);
      assert.equal(getPendingLogoutMark()?.id, 'other-tab-id-99');

      // 2) Legacy mark without id compares memberId, at, and ref.
      const legacyMark = { memberId: '42', at: 1700000000000, ref: 'legacy-ref' };
      store.set(PENDING_LOGOUT_KEY, JSON.stringify(legacyMark));
      clearPendingLogoutMark({ memberId: '42', at: 1700000000001, ref: 'legacy-ref' });
      assert.equal(getPendingLogoutMark()?.ref, 'legacy-ref');
      clearPendingLogoutMark({ memberId: '42', at: 1700000000000, ref: 'other-ref' });
      assert.equal(getPendingLogoutMark()?.ref, 'legacy-ref');
      clearPendingLogoutMark({ memberId: '42', at: 1700000000000, ref: 'legacy-ref' });
      assert.equal(getPendingLogoutMark(), null);

      // 3) In-flight retry for mark A does not remove mark B written by another tab.
      setCurrentSessionRef('ref-a');
      setPendingLogoutMark(42);
      let logoutFetchCalled = false;
      let resolveLogout = (_res: Response) => {};
      const logoutStarted = new Promise<void>((resolve) => {
        setFetch(async (input) => {
          if (String(input).endsWith('/auth/logout')) {
            logoutFetchCalled = true;
            store.set(PENDING_LOGOUT_KEY, JSON.stringify(otherTabMark));
            resolve();
            return await new Promise<Response>((resolveResponse) => {
              resolveLogout = resolveResponse;
            });
          }
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        });
      });
      const retryPromise = retryPendingLogout();
      await logoutStarted;
      assert.equal(logoutFetchCalled, true);
      resolveLogout(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
      await retryPromise;
      assert.equal(getPendingLogoutMark()?.id, 'other-tab-id-99');

      // 4) Unconditional clear (real sign-in) removes any stored mark.
      clearPendingLogoutMark();
      assert.equal(getPendingLogoutMark(), null);
    });
  });
});
