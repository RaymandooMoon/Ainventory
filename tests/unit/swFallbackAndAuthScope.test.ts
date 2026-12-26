import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ApiError,
  apiFetch,
  setCookieSessionActive,
  setSampleDemoMode,
  setStoredToken,
} from '../../src/utils/api.ts';
import {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  purgeAllLocalUserData,
  readCachedResponse,
} from '../../src/utils/offlineSync.ts';
import { handleStandaloneApiFallback } from '../../src/utils/standaloneFallback.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

const origLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const origFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');

function setGlobalProp(name: 'localStorage' | 'navigator' | 'fetch', value: unknown): void {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

function restoreGlobalProp(
  name: 'localStorage' | 'navigator' | 'fetch',
  desc: PropertyDescriptor | undefined
): void {
  if (desc) {
    Object.defineProperty(globalThis, name, desc);
  } else {
    Reflect.deleteProperty(globalThis, name);
  }
}

interface FakeFetchEvent {
  request: { url: string; method: string; mode?: string };
  respondWith(promise: Promise<Response> | Response): void;
  waitUntil(promise: Promise<unknown>): void;
}

interface FakeSwHarness {
  store: Map<string, Response>;
  dispatchFetch(
    url: string,
    opts?: { mode?: string; method?: string }
  ): Promise<{ response: Response | null; waited: Promise<unknown[]> }>;
}

function createFakeSwHarness(
  fetchImpl: (req: { url: string; method: string; mode?: string }) => Promise<Response>
): FakeSwHarness {
  const swSource = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
  const origin = 'https://ainvtry.com';
  const store = new Map<string, Response>();
  const listeners = new Map<string, (ev: FakeFetchEvent) => void>();

  const toKey = (reqOrUrl: string | { url: string }): string => {
    const raw = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
    return new URL(raw, origin).href;
  };

  const fakeCache = {
    async match(reqOrUrl: string | { url: string }, opts?: { ignoreSearch?: boolean }) {
      const target = new URL(toKey(reqOrUrl));
      if (opts?.ignoreSearch) target.search = '';
      for (const [k, res] of store.entries()) {
        const entry = new URL(k);
        if (opts?.ignoreSearch) entry.search = '';
        if (entry.href === target.href) return res.clone();
      }
      return undefined;
    },
    async put(reqOrUrl: string | { url: string }, res: Response) {
      store.set(toKey(reqOrUrl), res.clone());
    },
    async delete(reqOrUrl: string | { url: string }) {
      return store.delete(toKey(reqOrUrl));
    },
  };

  const fakeSelf = {
    location: { origin },
    registration: { scope: `${origin}/` },
    addEventListener(type: string, handler: (ev: FakeFetchEvent) => void) {
      listeners.set(type, handler);
    },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };

  const context = vm.createContext({
    self: fakeSelf,
    URL,
    Response,
    caches: {
      open: async () => fakeCache,
      keys: async () => [],
      delete: async () => true,
    },
    fetch: fetchImpl,
  });
  vm.runInContext(swSource, context);

  return {
    store,
    async dispatchFetch(url: string, opts = {}) {
      const handler = listeners.get('fetch');
      assert.ok(handler, 'fetch listener must be registered');
      let responded: Promise<Response> | Response | null = null;
      const bg: Promise<unknown>[] = [];
      const event: FakeFetchEvent = {
        request: {
          url: new URL(url, origin).href,
          method: opts.method ?? 'GET',
          mode: opts.mode,
        },
        respondWith(p) {
          responded = p;
        },
        waitUntil(p) {
          bg.push(p);
        },
      };
      handler(event);
      const response = responded ? await responded : null;
      return { response, waited: Promise.all(bg) };
    },
  };
}

function makeFakeOpaqueResponse(): Response {
  return {
    ok: false,
    status: 0,
    type: 'opaque',
    clone() {
      return makeFakeOpaqueResponse();
    },
    async text() {
      return '';
    },
  } as unknown as Response;
}

describe('public/sw.js static cache and offline navigation', () => {
  it('keeps content-hashed /assets/ files cache-first without background refetch', async () => {
    let fetchCalls = 0;
    const sw = createFakeSwHarness(async () => {
      fetchCalls += 1;
      return new Response('new-code', { status: 200 });
    });
    sw.store.set(
      'https://ainvtry.com/assets/index-D4aB9x2_.js',
      new Response('old-code', { status: 200 })
    );

    const { response, waited } = await sw.dispatchFetch('/assets/index-D4aB9x2_.js');
    await waited;
    assert.ok(response);
    assert.equal(await response.text(), 'old-code');
    assert.equal(fetchCalls, 0);
  });

  it('serves cached non-hashed assets immediately and refreshes them in the background', async () => {
    const sw = createFakeSwHarness(async () => new Response('fresh-icon', { status: 200 }));
    for (const path of [
      '/assets/logo.png',
      '/icons/icon-192.png',
      '/icon.svg',
      '/manifest.webmanifest',
    ]) {
      sw.store.set(`https://ainvtry.com${path}`, new Response('stale-copy', { status: 200 }));
      const { response, waited } = await sw.dispatchFetch(path);
      assert.ok(response, path);
      assert.equal(await response.text(), 'stale-copy', path);
      await waited;
      const updated = sw.store.get(`https://ainvtry.com${path}`);
      assert.ok(updated, path);
      assert.equal(await updated.text(), 'fresh-icon', path);
    }
  });

  it('ignores failed, non-200, 206 partial, and opaque responses when updating cache', async () => {
    const cases: Array<{ name: string; fetchImpl: () => Promise<Response> }> = [
      { name: 'network throw', fetchImpl: async () => { throw new TypeError('offline'); } },
      { name: '404', fetchImpl: async () => new Response('missing', { status: 404 }) },
      { name: '500', fetchImpl: async () => new Response('error', { status: 500 }) },
      { name: '206 partial', fetchImpl: async () => new Response('part', { status: 206 }) },
      { name: 'opaque', fetchImpl: async () => makeFakeOpaqueResponse() },
    ];
    for (const tc of cases) {
      const sw = createFakeSwHarness(tc.fetchImpl);
      const url = 'https://ainvtry.com/manifest.webmanifest';
      sw.store.set(url, new Response('good-cached', { status: 200 }));
      const { response, waited } = await sw.dispatchFetch('/manifest.webmanifest');
      await waited;
      assert.ok(response, tc.name);
      assert.equal(await response.text(), 'good-cached', tc.name);
      assert.equal(await sw.store.get(url)!.text(), 'good-cached', tc.name);

      sw.store.delete(url);
      const miss = await sw.dispatchFetch('/manifest.webmanifest');
      await miss.waited;
      assert.equal(sw.store.has(url), false, `${tc.name} must not store on cache miss`);
    }
  });

  it('serves cached app shell for / and /login offline, otherwise bilingual offline page', async () => {
    const swWithShell = createFakeSwHarness(async () => {
      throw new TypeError('offline');
    });
    swWithShell.store.set('https://ainvtry.com/app', new Response('<html>APP-SHELL</html>', { status: 200 }));
    swWithShell.store.set('https://ainvtry.com/minigame/', new Response('<html>GAME</html>', { status: 200 }));

    for (const path of ['/', '/login']) {
      const { response } = await swWithShell.dispatchFetch(path, { mode: 'navigate' });
      assert.ok(response);
      assert.equal(await response.text(), '<html>APP-SHELL</html>', path);
    }

    for (const path of ['/privacy', '/terms']) {
      const { response } = await swWithShell.dispatchFetch(path, { mode: 'navigate' });
      assert.ok(response);
      assert.equal(response.status, 503, path);
      const html = await response.text();
      assert.match(html, /연결되어 있지 않아요/);
      assert.match(html, /You are offline/);
      assert.doesNotMatch(html, /GAME|minigame/i);
    }

    const game = await swWithShell.dispatchFetch('/minigame/', { mode: 'navigate' });
    assert.ok(game.response);
    assert.equal(await game.response.text(), '<html>GAME</html>');

    const swEmpty = createFakeSwHarness(async () => {
      throw new TypeError('offline');
    });
    for (const path of ['/', '/login', '/privacy', '/terms']) {
      const { response } = await swEmpty.dispatchFetch(path, { mode: 'navigate' });
      assert.ok(response);
      assert.equal(response.status, 503, path);
      const html = await response.text();
      assert.match(html, /연결되어 있지 않아요/);
      assert.match(html, /You are offline/);
      assert.doesNotMatch(html, /minigame/i);
    }
  });
});

describe('standaloneFallback session and profile isolation', () => {
  beforeEach(async () => {
    setGlobalProp('localStorage', createMemoryStorage());
    setGlobalProp('navigator', { onLine: true });
    setGlobalProp('fetch', async () => new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } }));
    setStoredToken('');
    setCookieSessionActive(false);
    setSampleDemoMode(false);
    await purgeAllLocalUserData();
  });

  afterEach(async () => {
    await purgeAllLocalUserData();
    restoreGlobalProp('localStorage', origLocalStorage);
    restoreGlobalProp('navigator', origNavigator);
    restoreGlobalProp('fetch', origFetch);
  });

  it('clears local session and handedness keys on standalone logout and api sign-out', async () => {
    const loginA = await handleStandaloneApiFallback('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'husband', password: 'husband1234' }),
    });
    setStoredToken(String(loginA.token));
    await handleStandaloneApiFallback('/profile/config', {
      method: 'PUT',
      body: JSON.stringify({ handedness: 'left' }),
    });
    assert.equal(globalThis.localStorage.getItem('ainventory_server_handedness_v1'), 'left');

    await handleStandaloneApiFallback('/auth/logout', { method: 'POST' });
    assert.equal(globalThis.localStorage.getItem('ainventory_standalone_session_v1'), null);
    assert.equal(globalThis.localStorage.getItem('ainventory_server_handedness_v1'), null);
    assert.equal(globalThis.localStorage.getItem('ainventory_standalone_profile_saved_v1'), null);
    assert.equal(globalThis.localStorage.getItem('ainventory_standalone_profile_owner_v1'), null);

    // Also clear when api.ts signs out directly via setStoredToken(null)
    const loginA2 = await handleStandaloneApiFallback('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'husband', password: 'husband1234' }),
    });
    setStoredToken(String(loginA2.token));
    await handleStandaloneApiFallback('/profile/config', {
      method: 'PUT',
      body: JSON.stringify({ handedness: 'left' }),
    });
    setStoredToken(null);
    assert.equal(globalThis.localStorage.getItem('ainventory_standalone_session_v1'), null);
    assert.equal(globalThis.localStorage.getItem('ainventory_server_handedness_v1'), null);
    assert.equal(globalThis.localStorage.getItem('ainventory_standalone_profile_saved_v1'), null);
    assert.equal(globalThis.localStorage.getItem('ainventory_standalone_profile_owner_v1'), null);
  });

  it('clears previous member handedness when another member signs in and scopes fallback answers to the owner', async () => {
    const loginA = await handleStandaloneApiFallback('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'husband', password: 'husband1234' }),
    });
    setStoredToken(String(loginA.token));
    await handleStandaloneApiFallback('/profile/config', {
      method: 'PUT',
      body: JSON.stringify({ handedness: 'left' }),
    });

    // Different member token or real server token must not receive member A's session or handedness
    await assert.rejects(
      handleStandaloneApiFallback('/auth/cbt-upgrade-premium', {
        method: 'POST',
        headers: { Authorization: 'Bearer standalone_tok_2_other' },
      }),
      (err: unknown) => (err as { status?: number })?.status === 401
    );
    await assert.rejects(
      handleStandaloneApiFallback('/auth/cbt-upgrade-premium', {
        method: 'POST',
        headers: { Authorization: 'Bearer srv_other_member' },
      }),
      (err: unknown) => (err as { status?: number })?.status === 401
    );
    const foreignCfg = await handleStandaloneApiFallback('/profile/config', {
      method: 'GET',
      headers: { Authorization: 'Bearer standalone_tok_2_other' },
    });
    assert.equal((foreignCfg.config as { handedness?: string }).handedness, 'right');
    assert.equal((foreignCfg.config as { hasStoredRecord?: boolean }).hasStoredRecord, false);

    // Signing in directly as member B clears member A's handedness
    const loginB = await handleStandaloneApiFallback('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'wife', password: 'wife1234' }),
    });
    setStoredToken(String(loginB.token));
    const wifeCfg = await handleStandaloneApiFallback('/profile/config', { method: 'GET' });
    assert.equal((wifeCfg.config as { handedness?: string }).handedness, 'right');
    assert.equal((wifeCfg.config as { hasStoredRecord?: boolean }).hasStoredRecord, false);

    await assert.rejects(
      handleStandaloneApiFallback('/profile/config?profileKey=user:1', { method: 'GET' }),
      (err: unknown) => (err as { status?: number })?.status === 403
    );

    // Signing out and calling profile setup must fail with 401 instead of mutating default user 1
    await handleStandaloneApiFallback('/auth/logout', { method: 'POST' });
    await assert.rejects(
      handleStandaloneApiFallback('/auth/profile-setup', {
        method: 'POST',
        body: JSON.stringify({ height_cm: 180 }),
      }),
      (err: unknown) => (err as { status?: number })?.status === 401
    );
  });
});

describe('apiFetch GET auth-context guard before cache writes', () => {
  beforeEach(async () => {
    setGlobalProp('localStorage', createMemoryStorage());
    setGlobalProp('navigator', { onLine: true });
    setStoredToken('');
    setCookieSessionActive(false);
    setSampleDemoMode(false);
    await purgeAllLocalUserData();
  });

  afterEach(async () => {
    await purgeAllLocalUserData();
    restoreGlobalProp('localStorage', origLocalStorage);
    restoreGlobalProp('navigator', origNavigator);
    restoreGlobalProp('fetch', origFetch);
  });

  it('throws AUTH_CONTEXT_CHANGED and does not write account A response into account B cache', async () => {
    setStoredToken('srv_token_account_A_0001');
    let markStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let resolveFetch!: (res: Response) => void;
    setGlobalProp('fetch', async () => {
      markStarted();
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    });

    const reqPromise = apiFetch('/garments?closet=shared');
    await fetchStarted;
    // Switch to account B while account A's GET is still in flight
    setStoredToken('srv_token_account_B_0002');
    resolveFetch(
      new Response(JSON.stringify({ garments: [{ id: 1, name: 'Account A Secret Coat' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    await assert.rejects(reqPromise, (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.message, AUTH_CONTEXT_CHANGED_MESSAGE);
      return true;
    });
    assert.equal(await readCachedResponse('/garments?closet=shared'), null);
  });

  it('throws AUTH_CONTEXT_CHANGED for slow sample-closet retry instead of caching under account B', async () => {
    setStoredToken('srv_token_account_A_0003');
    let callNum = 0;
    let markRetryStarted!: () => void;
    const retryStarted = new Promise<void>((resolve) => {
      markRetryStarted = resolve;
    });
    let resolveRetry!: (res: Response) => void;
    setGlobalProp('fetch', async () => {
      callNum += 1;
      if (callNum === 1) {
        return new Response(JSON.stringify({ error: 'unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      markRetryStarted();
      return new Promise<Response>((resolve) => {
        resolveRetry = resolve;
      });
    });

    const reqPromise = apiFetch('/garments?closet=sample');
    await retryStarted;
    setStoredToken('srv_token_account_B_0004');
    resolveRetry(
      new Response(JSON.stringify({ garments: [{ id: 9, name: 'Late Sample Item' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    await assert.rejects(reqPromise, (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.message, AUTH_CONTEXT_CHANGED_MESSAGE);
      return true;
    });
    assert.equal(await readCachedResponse('demo:/garments?closet=sample'), null);
  });
});
