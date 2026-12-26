import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import {
  PUSH_LOGOUT_TIMEOUT_MS,
  unregisterPushOnLogout,
  type PushFetchFn,
  type PushSubscriptionLike,
} from '../../src/services/pushSubscription.ts';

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

function runAppHandleLogout(options: {
  user: Record<string, unknown> | null;
  unregisterImpl: (user: unknown, deps: unknown) => Promise<unknown>;
  apiFetchImpl?: (url: string, init?: unknown) => Promise<unknown>;
  events: string[];
}) {
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
  const start = appSrc.indexOf('const handleLogout = useCallback(');
  const end = appSrc.indexOf('const handleAccountDeleted =');
  assert.ok(start > 0 && end > start, 'Expected handleLogout inside src/App.jsx');
  const snippet = `${appSrc.slice(start, end)}handleLogout`;
  const noop = () => {};

  const handleLogout = vm.runInNewContext(snippet, {
    useCallback: (fn: unknown) => fn,
    authClaimSeqRef: { current: 0 },
    pendingPurgeResetRef: { current: false },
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
    onboardingAutoPromptedRef: { current: false },
    clearCachedClosetAiHistory: noop,
    user: options.user,
    isSiteDemoUser: (u: { role?: string; username?: string; isSiteDemo?: boolean } | null) =>
      Boolean(u && (u.isSiteDemo || u.role === 'site_demo' || u.username === 'site_demo')),
    unregisterPushOnLogout: (u: unknown, deps: unknown) => {
      options.events.push('push:unregister');
      return options.unregisterImpl(u, deps);
    },
    getConfiguredApiBaseUrl: () => '/api',
    getStoredToken: () => 'member-token-123',
    isStaticStandaloneWithoutApi: () => false,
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
    setWishlistGarments: noop,
    setFaceHydrationTarget: noop,
    setSkinProfile: noop,
    createCleanSkinProfile: () => ({}),
    setBodySpec: noop,
    getDefaultBodySpec: () => ({}),
    setHasMemorizedFaceMeta: noop,
    setFaceMemoryChecked: noop,
    setDeviceFaceNoticeDismissedUserId: noop,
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
});
