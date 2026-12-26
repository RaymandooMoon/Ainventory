// UPM-ACCT-04 — web deletion deep link (ainvtry.com/app/account/delete)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, it } from 'node:test';

const {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  ApiError,
  apiFetch,
  getStoredToken,
  setSampleDemoMode,
  setStoredToken,
} = await import('../../src/utils/api.ts');
const { getCurrentDeviceMemberId, setCurrentDeviceMemberId } = await import(
  '../../src/services/deviceOwner.ts'
);
const { localizeApiMessage, tx } = await import('../../src/utils/i18n.ts');
const {
  captureOfflineAuthContext,
  isOfflineAuthContextSameMember,
  purgeAllLocalUserData,
} = await import('../../src/utils/offlineSync.ts');

const {
  ACCOUNT_DELETE_PENDING_KEY,
  canOpenAccountDeletion,
  consumePendingAccountDeletion,
  isAccountDeletionPath,
  markPendingAccountDeletion,
} = await import('../../src/utils/accountDeletionLink.ts');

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
  apiFetchImpl: () => Promise<unknown>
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

  const handler = vm.runInNewContext(
    `${src.slice(start, end)}\nhandleImmediatePermanentDelete`,
    {
      setDeleting: (v: boolean) => deletingStates.push(v),
      user: { id: 12, isSampleDemo: false },
      apiFetch: apiFetchImpl,
      captureOfflineAuthContext,
      getStoredToken,
      isOfflineAuthContextSameMember,
      ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
      purgeAllLocalUserData: async () => {
        purged += 1;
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
  };
}

describe('account deletion confirmation', () => {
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
    assert.deepEqual(okKo.capsules, ['계정이 삭제되었습니다']);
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
      assert.deepEqual(sameMemberHarness.capsules, ['계정이 삭제되었습니다']);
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
});
