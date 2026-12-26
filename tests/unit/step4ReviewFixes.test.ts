import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  GUEST_DEVICE_OWNER_ID,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import { buildWardrobeJsonBackup } from '../../src/services/garmentCareAndExport.ts';
import {
  ApiError,
  apiFetch,
  getStoredToken,
  setCookieSessionActive,
  setSampleDemoMode,
  setStoredToken,
} from '../../src/utils/api.ts';
import {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  applyOptimisticLocalMutation,
  flushOfflineQueue,
  getQueuedMutationCount,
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

interface SwHarness {
  store: Map<string, Response>;
  dispatchFetch(
    url: string,
    opts?: { mode?: string; method?: string }
  ): Promise<{ response: Response | null; waited: Promise<unknown[]> }>;
}

function loadSwHarness(
  relativePath: string,
  fetchImpl: (req: { url: string; method: string; mode?: string }) => Promise<Response>,
  opts: { failPut?: boolean } = {}
): SwHarness {
  const swSource = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const origin = 'https://ainvtry.com';
  const store = new Map<string, Response>();
  const listeners = new Map<string, (ev: FakeFetchEvent) => void>();

  const toKey = (reqOrUrl: string | { url: string }): string => {
    const raw = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
    return new URL(raw, origin).href;
  };

  const fakeCache = {
    async match(reqOrUrl: string | { url: string }, matchOpts?: { ignoreSearch?: boolean }) {
      const target = new URL(toKey(reqOrUrl));
      if (matchOpts?.ignoreSearch) target.search = '';
      for (const [k, res] of store.entries()) {
        const entry = new URL(k);
        if (matchOpts?.ignoreSearch) entry.search = '';
        if (entry.href === target.href) return res.clone();
      }
      return undefined;
    },
    async put(reqOrUrl: string | { url: string }, res: Response) {
      if (opts.failPut) {
        throw new Error('QuotaExceededError');
      }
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
    async dispatchFetch(url: string, reqOpts = {}) {
      const handler = listeners.get('fetch');
      assert.ok(handler, `${relativePath} must register fetch listener`);
      let responded: Promise<Response> | Response | null = null;
      const bg: Promise<unknown>[] = [];
      handler({
        request: {
          url: new URL(url, origin).href,
          method: reqOpts.method ?? 'GET',
          mode: reqOpts.mode,
        },
        respondWith(p) {
          responded = p;
        },
        waitUntil(p) {
          bg.push(p);
        },
      });
      const response = responded ? await responded : null;
      return { response, waited: Promise.all(bg) };
    },
  };
}

const SW_FILES = ['../../public/sw.js', '../../site/public/sw.js'] as const;

describe('service worker parity and cache.put failures', () => {
  it('treats unhashed assets and offline pages identically in public/sw.js and site/public/sw.js', async () => {
    const snapshots: Array<{
      hashedCalls: number;
      unhashed: Record<string, { immediate: string; after: string }>;
      offline: Record<string, { status: number; body: string }>;
      emptyOffline: Record<string, { status: number; hasKo: boolean; hasEn: boolean; hasGame: boolean }>;
    }> = [];

    for (const file of SW_FILES) {
      let hashedCalls = 0;
      const swAsset = loadSwHarness(file, async (req) => {
        if (req.url.includes('index-D4aB9x2_.js')) hashedCalls += 1;
        return new Response('fresh-body', {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        });
      });
      swAsset.store.set(
        'https://ainvtry.com/assets/index-D4aB9x2_.js',
        new Response('old-hashed', { status: 200 })
      );
      const hashedRes = await swAsset.dispatchFetch('/assets/index-D4aB9x2_.js');
      await hashedRes.waited;
      assert.equal(await hashedRes.response!.text(), 'old-hashed', file);

      const unhashed: Record<string, { immediate: string; after: string }> = {};
      for (const path of ['/assets/logo.png', '/icons/icon-192.png', '/icon.svg', '/manifest.webmanifest']) {
        swAsset.store.set(`https://ainvtry.com${path}`, new Response('stale', { status: 200 }));
        const res = await swAsset.dispatchFetch(path);
        const immediate = await res.response!.text();
        await res.waited;
        const after = await swAsset.store.get(`https://ainvtry.com${path}`)!.text();
        unhashed[path] = { immediate, after };
      }

      const swOffline = loadSwHarness(file, async () => {
        throw new TypeError('offline');
      });
      swOffline.store.set('https://ainvtry.com/app', new Response('<html>SHELL</html>', { status: 200 }));
      swOffline.store.set('https://ainvtry.com/minigame/', new Response('<html>GAME</html>', { status: 200 }));
      const offline: Record<string, { status: number; body: string }> = {};
      for (const path of ['/', '/login', '/privacy', '/terms', '/minigame/']) {
        const res = await swOffline.dispatchFetch(path, { mode: 'navigate' });
        offline[path] = { status: res.response!.status, body: await res.response!.text() };
      }

      const swEmpty = loadSwHarness(file, async () => {
        throw new TypeError('offline');
      });
      const emptyOffline: Record<string, { status: number; hasKo: boolean; hasEn: boolean; hasGame: boolean }> = {};
      for (const path of ['/', '/login', '/privacy', '/terms']) {
        const res = await swEmpty.dispatchFetch(path, { mode: 'navigate' });
        const html = await res.response!.text();
        emptyOffline[path] = {
          status: res.response!.status,
          hasKo: /연결되어 있지 않아요/.test(html),
          hasEn: /You are offline/.test(html),
          hasGame: /minigame/i.test(html),
        };
      }

      snapshots.push({ hashedCalls, unhashed, offline, emptyOffline });
    }

    assert.deepEqual(snapshots[0], snapshots[1]);
    assert.equal(snapshots[0].hashedCalls, 0);
    assert.equal(snapshots[0].offline['/'].body, '<html>SHELL</html>');
    assert.equal(snapshots[0].offline['/login'].body, '<html>SHELL</html>');
    assert.equal(snapshots[0].offline['/minigame/'].body, '<html>GAME</html>');
    assert.equal(snapshots[0].offline['/privacy'].status, 503);
    assert.equal(snapshots[0].offline['/terms'].status, 503);
  });

  it('keeps site/public/sw.js HTML content-type guard on static assets', async () => {
    const sw = loadSwHarness('../../site/public/sw.js', async () =>
      new Response('<html>fallback</html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    );
    const { response, waited } = await sw.dispatchFetch('/assets/logo.png');
    await waited;
    assert.equal(response?.status, 200);
    assert.equal(sw.store.has('https://ainvtry.com/assets/logo.png'), false);
  });

  it('still returns good network responses when cache.put fails in both sw.js files', async () => {
    for (const file of SW_FILES) {
      const sw = loadSwHarness(
        file,
        async () =>
          new Response('good-network-body', {
            status: 200,
            headers: { 'content-type': 'application/javascript' },
          }),
        { failPut: true }
      );
      const miss = await sw.dispatchFetch('/assets/logo.png');
      await miss.waited;
      assert.equal(miss.response?.status, 200, file);
      assert.equal(await miss.response!.text(), 'good-network-body', file);

      const appNav = await sw.dispatchFetch('/app', { mode: 'navigate' });
      await appNav.waited;
      assert.equal(appNav.response?.status, 200, file);
      assert.equal(await appNav.response!.text(), 'good-network-body', file);

      const gameNav = await sw.dispatchFetch('/minigame/', { mode: 'navigate' });
      await gameNav.waited;
      assert.equal(gameNav.response?.status, 200, file);
      assert.equal(await gameNav.response!.text(), 'good-network-body', file);
    }
  });
});

describe('server-only /auth/* same-member guard and AccountSettingsSheet', () => {
  beforeEach(async () => {
    setGlobalProp('localStorage', createMemoryStorage());
    setGlobalProp('navigator', { onLine: true });
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    setStoredToken('');
    setCookieSessionActive(false);
    setSampleDemoMode(false);
    await purgeAllLocalUserData();
  });

  afterEach(async () => {
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    await purgeAllLocalUserData();
    restoreGlobalProp('localStorage', origLocalStorage);
    restoreGlobalProp('navigator', origNavigator);
    restoreGlobalProp('fetch', origFetch);
  });

  it('rejects late /auth/password, /auth/cbt-upgrade-premium, and DELETE /auth/providers/google responses after switching member', async () => {
    const cases = [
      {
        path: '/auth/password',
        method: 'POST',
        body: JSON.stringify({ currentPassword: 'old', newPassword: 'new-password' }),
        payload: { ok: true, token: 'srv_A_rotated' },
      },
      {
        path: '/auth/cbt-upgrade-premium',
        method: 'POST',
        payload: { ok: true, user: { id: 1, isPremium: true } },
      },
      {
        path: '/auth/providers/google',
        method: 'DELETE',
        payload: { ok: true, unlinked: 'google' },
      },
    ];

    for (const tc of cases) {
      setCurrentDeviceMemberId('1');
      setStoredToken('srv_A_token_0001');
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      let resolveFetch!: (res: Response) => void;
      setGlobalProp('fetch', async () => {
        markStarted();
        return new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        });
      });

      const req = apiFetch(tc.path, {
        method: tc.method,
        ...(tc.body ? { body: tc.body } : {}),
      });
      await started;

      setCurrentDeviceMemberId('2');
      setStoredToken('srv_B_token_0002');
      resolveFetch(
        new Response(JSON.stringify(tc.payload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );

      await assert.rejects(req, (err: unknown) => {
        assert.ok(err instanceof ApiError, tc.path);
        assert.equal(err.message, AUTH_CONTEXT_CHANGED_MESSAGE, tc.path);
        return true;
      });
      assert.equal(getStoredToken(), 'srv_B_token_0002', tc.path);
    }
  });

  it('allows same-member token refresh during a server-only /auth/* write', async () => {
    setCurrentDeviceMemberId('1');
    setStoredToken('srv_A_token_old');
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let resolveFetch!: (res: Response) => void;
    setGlobalProp('fetch', async () => {
      markStarted();
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    });

    const req = apiFetch<{ ok: boolean; token: string }>('/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: 'old', newPassword: 'new-password' }),
    });
    await started;
    setStoredToken('srv_A_token_refreshed');
    resolveFetch(
      new Response(JSON.stringify({ ok: true, token: 'srv_A_after_pw' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const res = await req;
    assert.equal(res.token, 'srv_A_after_pw');
  });

  it('guards AccountSettingsSheet handleChangePassword against cross-member responses', () => {
    const src = readFileSync(
      new URL('../../src/components/AccountSettingsSheet.jsx', import.meta.url),
      'utf8'
    );
    const match = src.match(/const handleChangePassword = async[\s\S]*?finally \{/);
    assert.ok(match);
    assert.match(match[0], /const passwordAuthContext = captureOfflineAuthContext\(/);
    assert.match(match[0], /if \(!isOfflineAuthContextSameMember\(passwordAuthContext\)\) return;[\s\S]*setStoredToken\(res\.token\)/);
    assert.match(match[0], /catch \(err\) \{[\s\S]*if \(!isOfflineAuthContextSameMember\(passwordAuthContext\)\) return;/);
  });
});

describe('legacy server-only queued mutations dead-lettering', () => {
  beforeEach(async () => {
    setGlobalProp('localStorage', createMemoryStorage());
    setGlobalProp('navigator', { onLine: true });
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    setStoredToken('');
    await purgeAllLocalUserData();
    setStoredToken('srv_member_legacy_queue');
  });

  afterEach(async () => {
    await purgeAllLocalUserData();
    restoreGlobalProp('localStorage', origLocalStorage);
    restoreGlobalProp('navigator', origNavigator);
    restoreGlobalProp('fetch', origFetch);
  });

  it('moves old queued server-only rows to dead letter instead of sending them while still flushing normal rows', async () => {
    const legacyRows: Array<{ path: string; method: string; body?: Record<string, unknown> }> = [
      { path: '/admin/roles/site_demo/permissions', method: 'PUT', body: { permissions: [] } },
      { path: '/authenticity/submissions', method: 'POST', body: { garmentId: 1 } },
      { path: '/garments/import-samples', method: 'POST', body: { sample_keys: [] } },
      { path: '/auth/password', method: 'POST', body: { currentPassword: 'a', newPassword: 'b' } },
      { path: '/auth/providers/google', method: 'DELETE' },
      { path: '/auth/cbt-upgrade-premium', method: 'POST' },
      { path: '/closets/1/members', method: 'POST', body: { email: 'x@example.com' } },
    ];
    for (const row of legacyRows) {
      await applyOptimisticLocalMutation(row.path, row.method, row.body ?? {}, true);
    }
    await applyOptimisticLocalMutation(
      '/garments',
      'POST',
      { category: 'top', name: 'Valid Offline Shirt' },
      true
    );

    const sentPaths: string[] = [];
    const flushed = await flushOfflineQueue(
      async (path) => {
        sentPaths.push(path);
        return { ok: true, id: 55 };
      },
      { isOfflineFn: () => false, getAuthTokenFn: getStoredToken }
    );

    assert.equal(flushed, 1);
    assert.deepEqual(sentPaths, ['/garments']);
    assert.equal(await getQueuedMutationCount(), 0);

    const dead = await readCachedResponse<{ items?: Array<{ path: string; code?: string; error?: string }> }>(
      '__dead_letter_mutations__'
    );
    const items = dead?.items ?? [];
    assert.equal(items.length, legacyRows.length);
    for (const row of legacyRows) {
      const entry = items.find((item) => item.path === row.path);
      assert.ok(entry, `expected dead letter entry for ${row.path}`);
      assert.equal(entry.code, 'SERVER_ONLY_LEGACY_QUEUE');
      assert.ok(entry.error && entry.error.length > 0);
    }
  });
});

describe('standaloneFallback hyphenated username after password change', () => {
  beforeEach(async () => {
    setGlobalProp('localStorage', createMemoryStorage());
    setStoredToken('');
    await purgeAllLocalUserData();
  });

  afterEach(async () => {
    await purgeAllLocalUserData();
    restoreGlobalProp('localStorage', origLocalStorage);
  });

  it('matches standalone password-rotated token for a username containing hyphens', async () => {
    const reg = await handleStandaloneApiFallback('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'jane-doe-99',
        email: 'jane-doe@example.com',
        password: 'initial-password',
      }),
    });
    setStoredToken(String(reg.token));

    const pw = await handleStandaloneApiFallback('/auth/password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: 'initial-password',
        newPassword: 'updated-password',
      }),
    });
    assert.ok(String(pw.token).startsWith('standalone-jane-doe-99-'));
    setStoredToken(String(pw.token));

    const me = await handleStandaloneApiFallback('/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${String(pw.token)}` },
    });
    assert.equal((me.user as { username?: string }).username, 'jane-doe-99');

    await assert.rejects(
      handleStandaloneApiFallback('/auth/me', {
        method: 'GET',
        headers: { Authorization: 'Bearer standalone-jane-1700000000000' },
      }),
      (err: unknown) => (err as { status?: number })?.status === 401
    );
  });
});

describe('JSON backup notIncluded and unknown counts', () => {
  it('writes notIncluded into the JSON file and omits unknown counts instead of writing 0', () => {
    const partial = buildWardrobeJsonBackup({
      user: { id: 1, displayName: 'Sample' },
      garments: [{ id: 1, name: 'Coat' }],
      notIncluded: ['outfits', 'wearLogs', 'packingLists', 'archivedGarments'],
    });
    assert.equal(partial.summary.garmentCount, 1);
    assert.equal(Object.hasOwn(partial.summary, 'outfitCount'), false);
    assert.equal(Object.hasOwn(partial.summary, 'wearLogCount'), false);
    assert.deepEqual(partial.summary.notIncluded, [
      'outfits',
      'wearLogs',
      'packingLists',
      'archivedGarments',
    ]);
    assert.equal(Object.hasOwn(partial, 'outfits'), false);
    assert.equal(Object.hasOwn(partial, 'wearLogs'), false);

    const inferred = buildWardrobeJsonBackup({ garments: [] });
    assert.equal(inferred.summary.garmentCount, 0);
    assert.equal(Object.hasOwn(inferred.summary, 'outfitCount'), false);
    assert.equal(Object.hasOwn(inferred.summary, 'wearLogCount'), false);
    assert.deepEqual(inferred.summary.notIncluded, ['outfits', 'wearLogs']);

    const complete = buildWardrobeJsonBackup({ garments: [], outfits: [], wearLogs: [] });
    assert.equal(complete.summary.outfitCount, 0);
    assert.equal(complete.summary.wearLogCount, 0);
    assert.equal(Object.hasOwn(complete.summary, 'notIncluded'), false);
  });

  it('WardrobeCareArchiveSheet passes notIncluded for sample backups and keeps top-level unknownOwnerGarmentsNotIncluded in payload', () => {
    const src = readFileSync(
      new URL('../../src/components/WardrobeCareArchiveSheet.tsx', import.meta.url),
      'utf8'
    );
    assert.match(
      src,
      /notIncluded:\s*\['outfits',\s*'wearLogs',\s*'packingLists',\s*'archivedGarments'\]/
    );
    assert.match(src, /payload = hasTopLevelUnknown[\s\S]*messagePayload = payload;/);
  });
});
