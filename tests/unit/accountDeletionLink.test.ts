// UPM-ACCT-04 — web deletion deep link (ainvtry.com/app/account/delete)
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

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
