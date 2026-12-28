// UPM-ACCT-04 — browser and app deletion links
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createWorkerHandler } from '../../worker/index.js';
import { ACCOUNT_CHANGED } from '../../src/shared/memberConfirmation.js';
import { afterEach, beforeEach, describe, it } from 'node:test';

const {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  ApiError,
  apiFetch,
  getStoredToken,
  setSampleDemoMode,
  setStoredToken,
} = await import('../../src/utils/api.ts');
const {
  getCurrentDeviceMemberId,
  normalizeDeviceMemberId,
  setCurrentDeviceMemberId,
} = await import('../../src/services/deviceOwner.ts');
const { localizeApiMessage, tx } = await import('../../src/utils/i18n.ts');
const {
  captureOfflineAuthContext,
  enqueueOfflineMutation,
  getOfflineUserScope,
  getQueuedMutationCount,
  isOfflineAuthContextSameMember,
  purgeAllLocalUserData,
  readCachedResponse,
  setOfflineUserScope,
  subscribeOfflineSync,
  writeCachedResponse,
} = await import('../../src/utils/offlineSync.ts');

const {
  ACCOUNT_DELETE_PENDING_KEY,
  canOpenAccountDeletion,
  consumePendingAccountDeletion,
  isAccountDeletionPath,
  markPendingAccountDeletion,
} = await import('../../src/utils/accountDeletionLink.ts');
const {
  ECONOMY_STORAGE_KEY,
  createInitialEconomyState,
  getEconomyStorageKeyForOwner,
  loadStoredEconomyState,
  normalizeEconomyState,
  saveStoredEconomyState,
} = await import('../../src/utils/stageBackgroundCatalog.ts');

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

it('serves the browser and app deletion entries without redirecting to the app', async () => {
  const worker = createWorkerHandler();
  const env = { ASSETS: { fetch: async (request: Request) => new Response(new URL(request.url).pathname) } };
  for (const entry of ['/account/delete', '/account/delete/', '/app/account/delete']) {
    const response = await worker.fetch(new Request('https://ainvtry.com' + entry), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('location'), null);
    assert.equal(await response.text(), '/app/');
    assert.match(response.headers.get('cache-control') || '', /no-store/);
  }
  const www = await worker.fetch(new Request('https://www.ainvtry.com/account/delete?auth_result=google_ok'), env);
  assert.equal(www.headers.get('location'), 'https://ainvtry.com/account/delete?auth_result=google_ok');
});

describe('accountDeletionLink', () => {
  const g = globalThis as unknown as { window?: { sessionStorage: Storage } };
  let previousWindow: typeof g.window;

  beforeEach(() => {
    previousWindow = g.window;
    g.window = { sessionStorage: createMemoryStorage() };
  });

  afterEach(() => {
    g.window = previousWindow;
  });

  it('recognises only the exact deletion sub-path', () => {
    assert.equal(isAccountDeletionPath('/account/delete'), true);
    assert.equal(isAccountDeletionPath('/account/delete/'), true);
    assert.equal(isAccountDeletionPath('/account/delete/now'), false);
    assert.equal(isAccountDeletionPath('/stats'), false);
    assert.equal(isAccountDeletionPath(''), false);
    assert.equal(isAccountDeletionPath(null), false);
  });

  it('keeps the pending flag across a redirect and consumes it once', () => {
    assert.equal(consumePendingAccountDeletion(), false);
    markPendingAccountDeletion();
    assert.equal(g.window?.sessionStorage.getItem(ACCOUNT_DELETE_PENDING_KEY), '1');
    assert.equal(consumePendingAccountDeletion(), true);
    assert.equal(consumePendingAccountDeletion(), false);
  });

  it('still works for this page load when sessionStorage is unavailable', () => {
    g.window = undefined;
    markPendingAccountDeletion();
    assert.equal(consumePendingAccountDeletion(), true);
    assert.equal(consumePendingAccountDeletion(), false);
  });

  it('opens the deletion card only for signed-in non-sample members', () => {
    assert.equal(canOpenAccountDeletion(null), false);
    assert.equal(canOpenAccountDeletion({ id: 0, isSampleDemo: true }), false);
    assert.equal(canOpenAccountDeletion({ id: 12, isSampleDemo: true }), false);
    assert.equal(canOpenAccountDeletion({ id: 12, isSampleDemo: false }), true);
  });
});

function createDeleteHandlerHarness(
  lang: 'ko' | 'en',
  apiFetchImpl: (path: string, options: { body: string }) => Promise<unknown>,
  purgeImpl?: (opts?: { isTarget?: () => boolean }) => Promise<{ finished: boolean }>
) {
  const src = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../src/components/AccountSettingsSheet.jsx'),
    'utf8'
  );
  const start = src.indexOf('const handleImmediatePermanentDelete =');
  const end = src.indexOf('const subTypeText =', start);
  assert.ok(start > 0 && end > start, 'Could not locate handleImmediatePermanentDelete');

  const capsules: string[] = [];
  const haptics: string[] = [];
  const deletingStates: boolean[] = [];
  let purged = 0;
  let signedOut = 0;
  let lastPurgeOptions: { isTarget?: () => boolean } | undefined;

  const handler = vm.runInNewContext(
    `${src.slice(start, end)}\nhandleImmediatePermanentDelete`,
    {
      setDeleting: (v: boolean) => deletingStates.push(v),
      setConfirmDeleteStep: (value: boolean) => assert.equal(value, false),
      user: { id: 12, isSampleDemo: false },
      apiFetch: apiFetchImpl,
      captureOfflineAuthContext,
      normalizeDeviceMemberId,
      getCurrentSessionRef: () => 'ref_member',
      clearMemberLooksOnAccountDeletion: async () => ({ ok: true, deleted: 1 }),
      getStoredToken,
      isOfflineAuthContextSameMember,
      ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
      ACCOUNT_CHANGED,
      purgeAllLocalUserData: async (opts?: { isTarget?: () => boolean }) => {
        lastPurgeOptions = opts;
        purged += 1;
        return purgeImpl ? purgeImpl(opts) : { finished: true };
      },
      triggerHaptic: (kind: string) => haptics.push(kind),
      emitStatusCapsule: (msg: string) => capsules.push(msg),
      tx,
      lang,
      onAccountDeleted: () => {
        signedOut += 1;
      },
      localizeApiMessage,
    }
  ) as () => Promise<void>;

  return {
    handler,
    capsules,
    haptics,
    deletingStates,
    getPurged: () => purged,
    getSignedOut: () => signedOut,
    getLastPurgeOptions: () => lastPurgeOptions,
  };
}

describe('account deletion confirmation', () => {
  let originalMember: string;
  beforeEach(() => {
    originalMember = getCurrentDeviceMemberId();
    setCurrentDeviceMemberId('12');
  });
  afterEach(() => { setCurrentDeviceMemberId(originalMember); });

  it('uses the displayed member and requests a reload without local cleanup on a change', async () => {
    let sent = 0;
    const harness = createDeleteHandlerHarness('en', async (_, options) => {
      sent++;
      assert.deepEqual(JSON.parse(options.body), { confirmPermanentDelete: true, expectedMemberId: 12 });
      throw new ApiError('Conflict', { status: 409, data: { code: 'ACCOUNT_CHANGED' } });
    });
    await harness.handler();
    setCurrentDeviceMemberId('99');
    await harness.handler();
    assert.equal(sent, 1);
    assert.deepEqual(harness.capsules, Array(2).fill('Your account changed. Please reload the page.'));
    assert.equal(harness.getPurged(), 0);
    assert.equal(harness.getSignedOut(), 0);
  });

  it('accepts only 200 { ok: true, purged: true } from DELETE /auth/account in apiFetch', async () => {
    const prevFetch = globalThis.fetch;
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: createMemoryStorage(), location: { hostname: '', search: '' } },
      configurable: true,
      writable: true,
    });

    try {
      setSampleDemoMode(false);
      setStoredToken('tok_delete_confirm_1234567890');

      for (const rawBody of [
        '',
        'null',
        JSON.stringify({ ok: false }),
        JSON.stringify({ ok: true }),
        JSON.stringify({ ok: true, purged: false }),
        JSON.stringify({ purged: true }),
      ]) {
        globalThis.fetch = (async () =>
          new Response(rawBody, {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch;

        await assert.rejects(
          () =>
            apiFetch('/auth/account', {
              method: 'DELETE',
              body: JSON.stringify({ confirmPermanentDelete: true }),
            }),
          (err: unknown) =>
            err instanceof ApiError &&
            err.status === 200 &&
            err.message === ACCOUNT_DELETE_UNCONFIRMED_MESSAGE
        );
      }

      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: true, purged: true, deletedCloset: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const confirmed = await apiFetch<{ ok: boolean; purged: boolean }>('/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ confirmPermanentDelete: true }),
      });
      assert.equal(confirmed.ok, true);
      assert.equal(confirmed.purged, true);
    } finally {
      await purgeAllLocalUserData();
      setStoredToken(null);
      setSampleDemoMode(false);
      globalThis.fetch = prevFetch;
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
      if (prevWindow) {
        Object.defineProperty(globalThis, 'window', prevWindow);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).window;
      }
    }
  });

  it('keeps member signed in and skips local wipe unless delete answer is { ok: true, purged: true }', async () => {
    for (const badBody of [{}, { ok: false }, { ok: true }, { ok: true, purged: false }]) {
      const ko = createDeleteHandlerHarness('ko', async () => badBody);
      await ko.handler();
      assert.equal(ko.getPurged(), 0);
      assert.equal(ko.getSignedOut(), 0);
      assert.deepEqual(ko.capsules, [ACCOUNT_DELETE_UNCONFIRMED_MESSAGE]);
      assert.deepEqual(ko.haptics, ['warning']);
      assert.deepEqual(ko.deletingStates, [true, false]);
    }

    const en = createDeleteHandlerHarness('en', async () => ({ ok: false }));
    await en.handler();
    assert.equal(en.getPurged(), 0);
    assert.equal(en.getSignedOut(), 0);
    assert.deepEqual(en.capsules, [
      "Couldn't confirm that the account was deleted. Check your connection and try again.",
    ]);
    assert.deepEqual(en.haptics, ['warning']);
    assert.deepEqual(en.deletingStates, [true, false]);

    const okKo = createDeleteHandlerHarness('ko', async () => ({ ok: true, purged: true }));
    await okKo.handler();
    assert.equal(okKo.getPurged(), 1);
    assert.equal(okKo.getSignedOut(), 1);
    assert.deepEqual(okKo.capsules, [
      '계정이 삭제되었습니다. 이 기기의 피팅 사진도 지웠어요. 다른 기기에 남긴 사진은 그 기기에서 직접 지워 주세요.',
    ]);
    assert.deepEqual(okKo.haptics, ['heavy']);
    assert.deepEqual(okKo.deletingStates, [true, false]);
  });

  it('skips local wipe and sign-out when another member signs in before delete finishes', async () => {
    const prevMemberId = getCurrentDeviceMemberId();
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: createMemoryStorage(), location: { hostname: '', search: '' } },
      configurable: true,
      writable: true,
    });

    try {
      for (const [lang, expectedMessage] of [
        ['ko', '이전 계정이 삭제되었습니다'],
        ['en', 'The earlier account was deleted'],
      ] as const) {
        setCurrentDeviceMemberId('12');
        setStoredToken('tok_member_a_1234567890');
        let resolveDelete!: (value: { ok: boolean; purged: boolean }) => void;
        const deletePromise = new Promise<{ ok: boolean; purged: boolean }>((resolve) => {
          resolveDelete = resolve;
        });
        const harness = createDeleteHandlerHarness(lang, () => deletePromise);
        const run = harness.handler();
        setCurrentDeviceMemberId('99');
        setStoredToken('tok_member_b_9876543210');
        resolveDelete({ ok: true, purged: true });
        await run;
        assert.equal(harness.getPurged(), 0);
        assert.equal(harness.getSignedOut(), 0);
        assert.deepEqual(harness.capsules, [expectedMessage]);
        assert.deepEqual(harness.haptics, []);
        assert.deepEqual(harness.deletingStates, [true, false]);
      }

      // Same member with refreshed token still completes local wipe and sign-out
      setCurrentDeviceMemberId('12');
      setStoredToken('tok_member_a_1234567890');
      let resolveSameMember!: (value: { ok: boolean; purged: boolean }) => void;
      const sameMemberPromise = new Promise<{ ok: boolean; purged: boolean }>((resolve) => {
        resolveSameMember = resolve;
      });
      const sameMemberHarness = createDeleteHandlerHarness('ko', () => sameMemberPromise);
      const sameRun = sameMemberHarness.handler();
      setStoredToken('tok_member_a_refreshed_999');
      resolveSameMember({ ok: true, purged: true });
      await sameRun;
      assert.equal(sameMemberHarness.getPurged(), 1);
      assert.equal(sameMemberHarness.getSignedOut(), 1);
      assert.deepEqual(sameMemberHarness.capsules, [
        '계정이 삭제되었습니다. 이 기기의 피팅 사진도 지웠어요. 다른 기기에 남긴 사진은 그 기기에서 직접 지워 주세요.',
      ]);
      assert.deepEqual(sameMemberHarness.haptics, ['heavy']);
      assert.deepEqual(sameMemberHarness.deletingStates, [true, false]);
    } finally {
      await purgeAllLocalUserData();
      setStoredToken(null);
      setCurrentDeviceMemberId(prevMemberId);
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
      if (prevWindow) {
        Object.defineProperty(globalThis, 'window', prevWindow);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).window;
      }
    }
  });

  it('reports earlier account deleted without sign-out or haptic when purge finishes false', async () => {
    const prevMemberId = getCurrentDeviceMemberId();
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: createMemoryStorage(), location: { hostname: '', search: '' } },
      configurable: true,
      writable: true,
    });

    try {
      for (const [lang, expectedMessage] of [
        ['ko', '이전 계정이 삭제되었습니다'],
        ['en', 'The earlier account was deleted'],
      ] as const) {
        setCurrentDeviceMemberId('12');
        setStoredToken('tok_member_a_1234567890');
        const harness = createDeleteHandlerHarness(
          lang,
          async () => ({ ok: true, purged: true }),
          async (opts) => {
            assert.equal(opts?.isTarget?.(), true);
            setStoredToken('tok_member_a_refreshed_999');
            assert.equal(opts?.isTarget?.(), true);
            setCurrentDeviceMemberId('99');
            setStoredToken('tok_member_b_9876543210');
            assert.equal(opts?.isTarget?.(), false);
            return { finished: false };
          }
        );
        await harness.handler();
        assert.equal(harness.getPurged(), 1);
        assert.equal(harness.getSignedOut(), 0);
        assert.equal(typeof harness.getLastPurgeOptions()?.isTarget, 'function');
        assert.deepEqual(harness.capsules, [expectedMessage]);
        assert.deepEqual(harness.haptics, []);
        assert.deepEqual(harness.deletingStates, [true, false]);
      }
    } finally {
      await purgeAllLocalUserData();
      setStoredToken(null);
      setCurrentDeviceMemberId(prevMemberId);
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
      if (prevWindow) {
        Object.defineProperty(globalThis, 'window', prevWindow);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).window;
      }
    }
  });

  it('keeps new member token and localStorage when sign-in happens during purge IndexedDB await, while normal purge removes everything', async () => {
    type FakeStore = {
      keyPath?: string;
      autoIncrement: boolean;
      nextId: number;
      records: Map<unknown, unknown>;
    };
    const dbs = new Map<string, { version: number; stores: Map<string, FakeStore> }>();
    const deletedDbs: string[] = [];
    let offlineClearCalls = 0;
    let offlineDbClosed = false;
    let gateOfflineOpen = false;
    let markOfflineOpenStarted!: () => void;
    let offlineOpenStarted = new Promise<void>((resolve) => {
      markOfflineOpenStarted = resolve;
    });
    let releaseOfflineOpen!: () => void;
    let offlineOpenGate = new Promise<void>((resolve) => {
      releaseOfflineOpen = resolve;
    });

    const getDbState = (name: string) => {
      let state = dbs.get(name);
      if (!state) {
        state = { version: 0, stores: new Map<string, FakeStore>() };
        dbs.set(name, state);
      }
      return state;
    };

    const makeFakeDb = (
      dbName: string,
      state: { version: number; stores: Map<string, FakeStore> }
    ) => ({
      objectStoreNames: { contains: (name: string) => state.stores.has(name) },
      createObjectStore: (name: string, opts?: { keyPath?: string; autoIncrement?: boolean }) => {
        state.stores.set(name, {
          keyPath: opts?.keyPath,
          autoIncrement: Boolean(opts?.autoIncrement),
          nextId: 1,
          records: new Map<unknown, unknown>(),
        });
        return {
          createIndex: () => ({}),
          indexNames: { contains: () => false },
        };
      },
      transaction: (_names: string | string[], _mode?: string) => {
        let pendingOps = 0;
        let completeScheduled = false;
        const tx: {
          objectStore: (name: string) => Record<string, unknown>;
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: (name: string) => {
            const store = state.stores.get(name);
            if (!store) throw new Error(`Missing object store: ${name}`);
            const runReq = (fn: () => unknown) => {
              pendingOps += 1;
              const req: {
                result?: unknown;
                onsuccess: (() => void) | null;
                onerror: (() => void) | null;
              } = { onsuccess: null, onerror: null };
              queueMicrotask(() => {
                req.result = fn();
                req.onsuccess?.();
                pendingOps -= 1;
                if (pendingOps === 0 && !completeScheduled) {
                  completeScheduled = true;
                  queueMicrotask(() => tx.oncomplete?.());
                }
              });
              return req;
            };
            return {
              get: (key: unknown) => runReq(() => store.records.get(key)),
              getAll: () => runReq(() => Array.from(store.records.values())),
              put: (val: Record<string, unknown>, explicitKey?: unknown) =>
                runReq(() => {
                  const key = store.keyPath ? val[store.keyPath] : explicitKey;
                  store.records.set(key, val);
                  return key;
                }),
              add: (val: Record<string, unknown>) =>
                runReq(() => {
                  let key = store.keyPath ? val[store.keyPath] : undefined;
                  if (store.autoIncrement && key === undefined) {
                    key = store.nextId;
                    store.nextId += 1;
                    if (store.keyPath) val = { ...val, [store.keyPath]: key };
                  }
                  store.records.set(key, val);
                  return key;
                }),
              delete: (key: unknown) =>
                runReq(() => {
                  store.records.delete(key);
                  return undefined;
                }),
              clear: () =>
                runReq(() => {
                  if (dbName === 'ainventory_offline_v1') offlineClearCalls += 1;
                  store.records.clear();
                  return undefined;
                }),
            };
          },
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        return tx;
      },
      close: () => {
        if (dbName === 'ainventory_offline_v1') offlineDbClosed = true;
      },
    });

    const fakeIndexedDb = {
      open: (name: string, version = 1) => {
        const req: {
          result?: ReturnType<typeof makeFakeDb>;
          onupgradeneeded: (() => void) | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        const finishOpen = () => {
          const state = getDbState(name);
          req.result = makeFakeDb(name, state);
          if (version > state.version) {
            state.version = version;
            req.onupgradeneeded?.();
          }
          req.onsuccess?.();
        };
        if (gateOfflineOpen && name === 'ainventory_offline_v1') {
          gateOfflineOpen = false;
          markOfflineOpenStarted();
          void offlineOpenGate.then(finishOpen);
        } else {
          queueMicrotask(finishOpen);
        }
        return req;
      },
      deleteDatabase: (name: string) => {
        deletedDbs.push(name);
        dbs.delete(name);
        const req: {
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onblocked: (() => void) | null;
        } = { onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };

    const prevMemberId = getCurrentDeviceMemberId();
    const prevScope = getOfflineUserScope();
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const prevIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const memLocal = createMemoryStorage();
    const memSession = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: memLocal,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: memSession,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: memSession, localStorage: memLocal, location: { hostname: '', search: '' } },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIndexedDb as unknown as IDBFactory,
      configurable: true,
      writable: true,
    });

    const syncEvents: Array<{ queuedCount: number; flushed?: number }> = [];
    const unsubscribe = subscribeOfflineSync((snap) => syncEvents.push(snap));

    try {
      setSampleDemoMode(false);

      // (1) isTarget returning false leaves state untouched
      setCurrentDeviceMemberId('99');
      setStoredToken('tok_member_b_keep_000000');
      memLocal.setItem('ainventory_device_owner_v1', '99');
      memLocal.setItem('ainventory_custom_b', 'stay');
      memSession.setItem('temp_b', 'stay_session');
      const abortedEarly = await purgeAllLocalUserData({ isTarget: () => false });
      assert.deepEqual(abortedEarly, { finished: false });
      assert.equal(getCurrentDeviceMemberId(), '99');
      assert.equal(getStoredToken(), 'tok_member_b_keep_000000');
      assert.equal(memLocal.getItem('ainventory_custom_b'), 'stay');
      assert.equal(memSession.getItem('temp_b'), 'stay_session');

      // Reset step (1) state so step (2) opens a fresh IndexedDB handle and hits the gate
      await purgeAllLocalUserData();

      // (2) Member B signs in during the IndexedDB open await -> B's data survives
      setCurrentDeviceMemberId('12');
      setStoredToken('tok_member_a_1234567890');
      memLocal.setItem('ainventory_device_owner_v1', '12');
      memLocal.setItem('ainventory_custom_a', 'old_a');
      memSession.setItem('temp_a', 'old_session_a');
      const ctxA = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });

      offlineClearCalls = 0;
      offlineDbClosed = false;
      deletedDbs.length = 0;
      syncEvents.length = 0;
      offlineOpenStarted = new Promise<void>((resolve) => {
        markOfflineOpenStarted = resolve;
      });
      offlineOpenGate = new Promise<void>((resolve) => {
        releaseOfflineOpen = resolve;
      });
      gateOfflineOpen = true;

      const interruptedPurge = purgeAllLocalUserData({
        isTarget: () => isOfflineAuthContextSameMember(ctxA),
      });
      await offlineOpenStarted;

      // Deleted member's synchronous storage was already wiped before the IndexedDB await
      assert.equal(memLocal.getItem('ainventory_auth_token'), null);
      assert.equal(memLocal.getItem('ainventory_custom_a'), null);
      assert.equal(memSession.getItem('temp_a'), null);

      // Member B signs in before IndexedDB resolves
      setCurrentDeviceMemberId('99');
      setStoredToken('tok_member_b_9876543210');
      memLocal.setItem('ainventory_device_owner_v1', '99');
      memLocal.setItem('ainventory_custom_b', 'keep_b');
      memSession.setItem('temp_b', 'keep_session_b');

      releaseOfflineOpen();
      const interruptedResult = await interruptedPurge;
      assert.deepEqual(interruptedResult, { finished: false });
      assert.equal(getCurrentDeviceMemberId(), '99');
      assert.equal(getStoredToken(), 'tok_member_b_9876543210');
      assert.equal(memLocal.getItem('ainventory_auth_token'), 'tok_member_b_9876543210');
      assert.equal(memLocal.getItem('ainventory_device_owner_v1'), '99');
      assert.equal(memLocal.getItem('ainventory_custom_b'), 'keep_b');
      assert.equal(memSession.getItem('temp_b'), 'keep_session_b');
      assert.equal(offlineClearCalls, 0);
      assert.equal(offlineDbClosed, false);
      assert.equal(deletedDbs.length, 0);
      assert.equal(syncEvents.length, 0);

      // (3) Normal purge still removes everything and returns { finished: true }
      await writeCachedResponse('/garments?closet=husband', { garments: [{ id: 1, name: 'B' }] });
      await enqueueOfflineMutation({
        path: '/garments',
        method: 'POST',
        body: { name: 'Queued B', closet_owner: 'husband' },
      });
      offlineClearCalls = 0;
      deletedDbs.length = 0;
      syncEvents.length = 0;

      const normalResult = await purgeAllLocalUserData();
      assert.deepEqual(normalResult, { finished: true });
      assert.equal(getCurrentDeviceMemberId(), 'guest');
      assert.equal(getStoredToken(), '');
      assert.equal(memLocal.getItem('ainventory_auth_token'), null);
      assert.equal(memLocal.getItem('ainventory_device_owner_v1'), null);
      assert.equal(memLocal.getItem('ainventory_custom_b'), null);
      assert.equal(memSession.getItem('temp_b'), null);
      assert.equal(await readCachedResponse('/garments?closet=husband'), null);
      assert.equal(await getQueuedMutationCount(), 0);
      assert.ok(offlineClearCalls >= 2);
      // The stores were emptied, so no deleteDatabase is left behind that could hit a later member
      assert.equal(deletedDbs.length, 0);
      assert.deepEqual(syncEvents, [{ isOnline: true, queuedCount: 0, flushed: 0 }]);

      // (4) A sign-in in this tab waits until the clearing is over
      await purgeAllLocalUserData();
      offlineOpenStarted = new Promise<void>((resolve) => {
        markOfflineOpenStarted = resolve;
      });
      offlineOpenGate = new Promise<void>((resolve) => {
        releaseOfflineOpen = resolve;
      });
      gateOfflineOpen = true;
      const prevFetch = globalThis.fetch;
      const order: string[] = [];
      globalThis.fetch = (async () => {
        order.push('login sent');
        return Response.json({ ok: true });
      }) as typeof fetch;
      try {
        const purge = purgeAllLocalUserData().then((result) => {
          order.push('cleared');
          return result;
        });
        await offlineOpenStarted;
        const login = apiFetch('/auth/login', { method: 'POST', body: '{}' });
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(order.length, 0);
        // A clearing that hangs for 10 s refuses the sign-in instead of sending it
        const prevSetTimeout = globalThis.setTimeout;
        globalThis.setTimeout = ((fn: () => void, ms?: number) =>
          prevSetTimeout(fn, ms === 10_000 ? 0 : ms)) as unknown as typeof setTimeout;
        try {
          await assert.rejects(
            () => apiFetch('/auth/google', { method: 'POST', body: '{}' }),
            (err: unknown) => (err as { status?: number }).status === 409
          );
        } finally {
          globalThis.setTimeout = prevSetTimeout;
        }
        assert.equal(order.length, 0);
        releaseOfflineOpen();
        await Promise.all([purge, login]);

        // A clearing that starts while the answer is on its way: the session is handed over after it
        await purgeAllLocalUserData();
        for (const [authPath, init] of [
          ['/auth/me', {}],
          ['/auth/login', { method: 'POST', body: '{}' }],
        ] as const) {
          offlineOpenStarted = new Promise<void>((resolve) => {
            markOfflineOpenStarted = resolve;
          });
          offlineOpenGate = new Promise<void>((resolve) => {
            releaseOfflineOpen = resolve;
          });
          let answer!: (res: Response) => void;
          let markSent!: () => void;
          const sent = new Promise<void>((resolve) => {
            markSent = resolve;
          });
          globalThis.fetch = (() => {
            markSent();
            return new Promise<Response>((resolve) => {
              answer = resolve;
            });
          }) as unknown as typeof fetch;
          let adopted = false;
          const session = apiFetch(authPath, init).then(() => {
            adopted = true;
          });
          await sent;
          gateOfflineOpen = true;
          const latePurge = purgeAllLocalUserData();
          await offlineOpenStarted;
          answer(Response.json({ ok: true, user: { id: 9 } }));
          await new Promise((resolve) => setTimeout(resolve, 20));
          assert.equal(adopted, false, `${authPath} waits for the clearing`);
          releaseOfflineOpen();
          await latePurge;
          await session;
          assert.equal(adopted, true);
        }
        assert.equal(order.length, 2);
        assert.ok(order.includes('login sent'));
        assert.deepEqual(await purge, { finished: true });
      } finally {
        globalThis.fetch = prevFetch;
      }
    } finally {
      unsubscribe();
      await purgeAllLocalUserData();
      if (prevIndexedDb) {
        Object.defineProperty(globalThis, 'indexedDB', prevIndexedDb);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).indexedDB;
      }
      setStoredToken(null);
      setSampleDemoMode(false);
      setCurrentDeviceMemberId(prevMemberId);
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
      if (prevSessionStorage) {
        Object.defineProperty(globalThis, 'sessionStorage', prevSessionStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).sessionStorage;
      }
      if (prevWindow) {
        Object.defineProperty(globalThis, 'window', prevWindow);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).window;
      }
    }
  });

  it('preserves other members per-member local slots while wiping the deleted member and ownerless keys', async () => {
    const prevMemberId = getCurrentDeviceMemberId();
    const prevScope = getOfflineUserScope();
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const memLocal = createMemoryStorage();
    const memSession = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: memLocal,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: memSession,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: memSession, localStorage: memLocal, location: { hostname: '', search: '' } },
      configurable: true,
      writable: true,
    });

    try {
      const econKeyA = getEconomyStorageKeyForOwner('12');
      const econKeyB = getEconomyStorageKeyForOwner('99');
      const econKeyEncoded = getEconomyStorageKeyForOwner('user:99');
      const econKeyMismatch = 'ainventory_stage_economy_v1:99mismatch';

      setCurrentDeviceMemberId('99');
      memLocal.setItem('ainventory_device_owner_v1', '99');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 250, version: 1 })
      );

      setCurrentDeviceMemberId('user:99');
      memLocal.setItem('ainventory_device_owner_v1', 'user:99');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 140, version: 1 })
      );

      setCurrentDeviceMemberId('12');
      memLocal.setItem('ainventory_device_owner_v1', '12');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 80, version: 1 })
      );
      memLocal.setItem('ainventory_auth_token', 'tok_delete_12');
      memLocal.setItem('ainventory_custom_a', 'ownerless');
      memLocal.setItem('ainventory_lang_v1', 'ko');
      memLocal.setItem(ECONOMY_STORAGE_KEY, JSON.stringify({ ...createInitialEconomyState(), iBalance: 55 }));
      memLocal.setItem(
        getEconomyStorageKeyForOwner('guest'),
        JSON.stringify({ ...createInitialEconomyState(), ownerId: 'guest', iBalance: 10 })
      );
      memLocal.setItem(
        econKeyMismatch,
        JSON.stringify({ ...createInitialEconomyState(), ownerId: '12', iBalance: 99 })
      );
      memLocal.setItem('ainventory_laundry_basket_v1:12:husband', '{"garmentIds":[1]}');
      memLocal.setItem('ainventory_laundry_basket_v1:99:husband', '{"garmentIds":[2]}');
      memLocal.setItem('ainventory_laundry_basket_v1:user%3A99:shared_1', '{"garmentIds":[3]}');
      memLocal.setItem('ainventory_laundry_basket_v1:guest:husband', '{"garmentIds":[4]}');
      memLocal.setItem('ainventory_laundry_basket_v1', '{"garmentIds":[5]}');
      memLocal.setItem('ainventory_closet_ai_history_v1:12', '{"sessions":[]}');
      memLocal.setItem('ainventory_closet_ai_history_v1:99', '{"sessions":[]}');
      memLocal.setItem('ainventory_closet_ai_history_v1:guest', '{"sessions":[]}');
      memLocal.setItem('ainventory_morning_shown_12', '2026-12-26');
      memLocal.setItem('ainventory_morning_shown_99', '2026-12-26');
      memLocal.setItem('ainventory_morning_shown_guest', '2026-12-26');
      memLocal.setItem('ainventory_morning_shown_', '2026-12-26');

      const econBRaw = memLocal.getItem(econKeyB);
      const econEncodedRaw = memLocal.getItem(econKeyEncoded);

      const res = await purgeAllLocalUserData();
      assert.deepEqual(res, { finished: true });

      assert.equal(memLocal.getItem(econKeyA), null);
      assert.equal(memLocal.getItem(ECONOMY_STORAGE_KEY), null);
      assert.equal(memLocal.getItem(getEconomyStorageKeyForOwner('guest')), null);
      assert.equal(memLocal.getItem(econKeyMismatch), null);
      assert.equal(memLocal.getItem(econKeyB), econBRaw);
      assert.equal(memLocal.getItem(econKeyEncoded), econEncodedRaw);

      assert.equal(memLocal.getItem('ainventory_laundry_basket_v1:12:husband'), null);
      assert.equal(memLocal.getItem('ainventory_laundry_basket_v1:guest:husband'), null);
      assert.equal(memLocal.getItem('ainventory_laundry_basket_v1'), null);
      assert.equal(memLocal.getItem('ainventory_laundry_basket_v1:99:husband'), '{"garmentIds":[2]}');
      assert.equal(memLocal.getItem('ainventory_laundry_basket_v1:user%3A99:shared_1'), '{"garmentIds":[3]}');

      assert.equal(memLocal.getItem('ainventory_closet_ai_history_v1:12'), null);
      assert.equal(memLocal.getItem('ainventory_closet_ai_history_v1:guest'), null);
      assert.equal(memLocal.getItem('ainventory_closet_ai_history_v1:99'), '{"sessions":[]}');

      assert.equal(memLocal.getItem('ainventory_morning_shown_12'), null);
      assert.equal(memLocal.getItem('ainventory_morning_shown_guest'), null);
      assert.equal(memLocal.getItem('ainventory_morning_shown_'), null);
      assert.equal(memLocal.getItem('ainventory_morning_shown_99'), '2026-12-26');

      assert.equal(memLocal.getItem('ainventory_auth_token'), null);
      assert.equal(memLocal.getItem('ainventory_device_owner_v1'), null);
      assert.equal(memLocal.getItem('ainventory_custom_a'), null);
      assert.equal(memLocal.getItem('ainventory_lang_v1'), null);

      setCurrentDeviceMemberId('99');
      memLocal.setItem('ainventory_device_owner_v1', '99');
      assert.equal(loadStoredEconomyState().iBalance, 250);

      // Legacy single economy slot tagged with member 99 survives deleting 12, then is removed when deleting 99.
      const legacyTaggedB = JSON.stringify({
        ...createInitialEconomyState(),
        ownerId: '99',
        iBalance: 333,
      });
      memLocal.setItem(ECONOMY_STORAGE_KEY, legacyTaggedB);
      setCurrentDeviceMemberId('12');
      memLocal.setItem('ainventory_device_owner_v1', '12');
      await purgeAllLocalUserData();
      assert.equal(memLocal.getItem(ECONOMY_STORAGE_KEY), legacyTaggedB);

      setCurrentDeviceMemberId('99');
      memLocal.setItem('ainventory_device_owner_v1', '99');
      await purgeAllLocalUserData();
      assert.equal(memLocal.getItem(ECONOMY_STORAGE_KEY), null);
      assert.equal(memLocal.getItem(econKeyB), null);
      assert.equal(memLocal.getItem(econKeyEncoded), econEncodedRaw);
    } finally {
      setCurrentDeviceMemberId('guest');
      memLocal.clear();
      memSession.clear();
      setCurrentDeviceMemberId(prevMemberId);
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
      if (prevSessionStorage) {
        Object.defineProperty(globalThis, 'sessionStorage', prevSessionStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).sessionStorage;
      }
      if (prevWindow) {
        Object.defineProperty(globalThis, 'window', prevWindow);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).window;
      }
    }
  });
});
