import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ApiError,
  apiFetch,
  getStoredToken,
  setCookieSessionActive,
  setSampleDemoMode,
  setStoredToken,
} from '../../src/utils/api.ts';
import { localizeApiMessage } from '../../src/utils/i18n.ts';
import {
  getOfflineQueueCount,
  purgeAllLocalUserData,
  readCachedResponse,
  writeCachedResponse,
} from '../../src/utils/offlineSync.ts';

const CONNECT_AGAIN_KO = '지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요.';
const CONNECT_AGAIN_EN = "Can't connect right now. Please try again shortly.";

interface WriteCase {
  label: string;
  path: string;
  method: string;
  body?: string;
}

const PROTECTED_MEMBER_WRITES: readonly WriteCase[] = [
  { label: '(a) unlink Google', path: '/auth/providers/google', method: 'DELETE' },
  {
    label: '(b) change password',
    path: '/auth/password',
    method: 'POST',
    body: JSON.stringify({ currentPassword: 'old-password', newPassword: 'new-password' }),
  },
  {
    label: '(c) update role permissions',
    path: '/admin/roles/site_demo/permissions',
    method: 'PUT',
    body: JSON.stringify({ permissions: ['closet:read_sample'] }),
  },
  {
    label: '(c) update user role',
    path: '/admin/users/42/role',
    method: 'PUT',
    body: JSON.stringify({ roleCode: 'member' }),
  },
  {
    label: '(d) authenticity checkout',
    path: '/authenticity/checkout',
    method: 'POST',
    body: JSON.stringify({ garmentId: 10, partnerId: 'legitgrails', turnaroundTier: 'standard' }),
  },
  {
    label: '(d) authenticity submissions',
    path: '/authenticity/submissions',
    method: 'POST',
    body: JSON.stringify({ garmentId: 10, partnerId: 'legitgrails', capturedAngles: [] }),
  },
  {
    label: '(d) authenticity sync',
    path: '/authenticity/submissions/12/sync',
    method: 'POST',
  },
  {
    label: '(d) authenticity additional photos',
    path: '/authenticity/submissions/12/additional-photos',
    method: 'POST',
    body: JSON.stringify({ capturedAngles: [] }),
  },
  {
    label: '(d) authenticity simulate verdict',
    path: '/authenticity/submissions/12/simulate-verdict',
    method: 'POST',
    body: JSON.stringify({ verdict: 'authentic' }),
  },
  {
    label: '(d) authenticity inscription',
    path: '/authenticity/garments/10/inscription',
    method: 'PATCH',
    body: JSON.stringify({ inscription: '2026 Seoul' }),
  },
  {
    label: '(e) import sample garments',
    path: '/garments/import-samples',
    method: 'POST',
    body: JSON.stringify({ closet_owner: 'user1', sample_keys: [] }),
  },
  {
    label: '(f) CBT upgrade premium',
    path: '/auth/cbt-upgrade-premium',
    method: 'POST',
  },
];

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

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function assertConnectAgainError(
  promise: Promise<unknown>,
  expectedStatus: number
): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(err instanceof ApiError, 'expected ApiError');
    assert.equal(err.message, CONNECT_AGAIN_KO);
    assert.equal(err.isBackendUnavailable, true);
    assert.equal(err.status, expectedStatus);
    assert.equal(localizeApiMessage(err.message, 'ko'), CONNECT_AGAIN_KO);
    assert.equal(localizeApiMessage(err.message, 'en'), CONNECT_AGAIN_EN);
    return true;
  });
}

describe('server-only member writes (a)-(f)', () => {
  beforeEach(async () => {
    setGlobalProp('localStorage', createMemoryStorage());
    setGlobalProp('navigator', { onLine: true });
    setGlobalProp('fetch', async () => jsonResponse({ error: 'unexpected fetch' }, 500));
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

  it('rejects all (a)-(f) writes offline with no fetch, no queue, no token swap, and intact cache', async () => {
    const realToken = 'srv_member_token_123456';
    setStoredToken(realToken);
    setGlobalProp('navigator', { onLine: false });
    const cachedCloset = { garments: [{ id: 101, name: 'Keep Me Coat' }] };
    await writeCachedResponse('/garments?closet=user1', cachedCloset);

    let fetchCalls = 0;
    setGlobalProp('fetch', async () => {
      fetchCalls += 1;
      return jsonResponse({ ok: true }, 200);
    });

    for (const tc of PROTECTED_MEMBER_WRITES) {
      await assertConnectAgainError(
        apiFetch(tc.path, { method: tc.method, ...(tc.body ? { body: tc.body } : {}) }),
        0
      );
      assert.equal(await getOfflineQueueCount(), 0, `${tc.label} must not queue offline`);
    }

    assert.equal(fetchCalls, 0);
    assert.equal(getStoredToken(), realToken);
    assert.deepEqual(await readCachedResponse('/garments?closet=user1'), cachedCloset);
  });

  it('rejects all (a)-(f) writes on 503 with no fallback, no queue, no token swap, and intact cache', async () => {
    const realToken = 'srv_member_token_503';
    setStoredToken(realToken);
    const cachedCloset = { garments: [{ id: 202, name: 'Original Trench' }] };
    await writeCachedResponse('/garments?closet=user1', cachedCloset);

    setGlobalProp('fetch', async () =>
      jsonResponse({ error: 'service unavailable' }, 503)
    );

    for (const tc of PROTECTED_MEMBER_WRITES) {
      await assertConnectAgainError(
        apiFetch(tc.path, { method: tc.method, ...(tc.body ? { body: tc.body } : {}) }),
        503
      );
      assert.equal(await getOfflineQueueCount(), 0, `${tc.label} must not queue on 503`);
    }

    assert.equal(getStoredToken(), realToken);
    assert.deepEqual(await readCachedResponse('/garments?closet=user1'), cachedCloset);
  });

  it('rejects on 502, 504, non-JSON 503, and network failure', async () => {
    setStoredToken('srv_member_token_net');

    setGlobalProp('fetch', async () => jsonResponse({ error: 'bad gateway' }, 502));
    await assertConnectAgainError(
      apiFetch('/auth/providers/google', { method: 'DELETE' }),
      502
    );

    setGlobalProp('fetch', async () => jsonResponse({ error: 'gateway timeout' }, 504));
    await assertConnectAgainError(
      apiFetch('/authenticity/garments/10/inscription', {
        method: 'PATCH',
        body: JSON.stringify({ inscription: 'Keep draft' }),
      }),
      504
    );

    setGlobalProp('fetch', async () =>
      new Response('<html>unavailable</html>', {
        status: 503,
        headers: { 'content-type': 'text/html' },
      })
    );
    await assertConnectAgainError(
      apiFetch('/auth/cbt-upgrade-premium', { method: 'POST' }),
      503
    );

    setGlobalProp('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await assertConnectAgainError(
      apiFetch('/auth/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: 'old', newPassword: 'new-password' }),
      }),
      0
    );

    assert.equal(await getOfflineQueueCount(), 0);
  });

  it('protects cookie-session members with no bearer token and matches query/trailing slashes', async () => {
    setCookieSessionActive(true, 9);
    setGlobalProp('fetch', async () => jsonResponse({ error: 'down' }, 503));

    await assertConnectAgainError(
      apiFetch('/auth/providers/google/?from=settings', { method: 'DELETE' }),
      503
    );
    await assertConnectAgainError(
      apiFetch('authenticity/submissions?retry=1', { method: 'POST', body: '{}' }),
      503
    );
    assert.equal(await getOfflineQueueCount(), 0);
  });

  it('preserves genuine 401 and 403 JSON errors from the server', async () => {
    setStoredToken('srv_member_token_authz');
    setGlobalProp('fetch', async () =>
      jsonResponse({ error: '현재 비밀번호가 일치하지 않습니다.' }, 401)
    );
    await assert.rejects(
      apiFetch('/auth/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: 'wrong', newPassword: 'new-password' }),
      }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 401);
        assert.equal(err.message, '현재 비밀번호가 일치하지 않습니다.');
        return true;
      }
    );

    setGlobalProp('fetch', async () =>
      jsonResponse({ error: '현재 계정의 권한으로는 이 작업을 수행할 수 없습니다.' }, 403)
    );
    await assert.rejects(
      apiFetch('/admin/roles/site_demo/permissions', {
        method: 'PUT',
        body: JSON.stringify({ permissions: [] }),
      }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 403);
        return true;
      }
    );
  });

  it('keeps standalone local demo accounts working on 503 fallback', async () => {
    setStoredToken('standalone_tok_1_demo');
    globalThis.localStorage.setItem(
      'ainventory_standalone_session_v1',
      JSON.stringify({ id: 1, username: 'husband', role: 'member', defaultCloset: 'husband' })
    );
    setGlobalProp('fetch', async () => jsonResponse({ error: 'down' }, 503));

    const upgradeRes = await apiFetch<{ ok: boolean; isPremium?: boolean; user?: { subscriptionSource?: string } }>(
      '/auth/cbt-upgrade-premium',
      { method: 'POST' }
    );
    assert.equal(upgradeRes.ok, true);
    assert.equal(upgradeRes.user?.subscriptionSource, 'cbt_free');

    const importRes = await apiFetch<{ ok: boolean; garments?: unknown[] }>(
      '/garments/import-samples',
      { method: 'POST', body: JSON.stringify({ closet_owner: 'husband', sample_keys: [] }) }
    );
    assert.equal(importRes.ok, true);
    assert.ok(Array.isArray(importRes.garments) && importRes.garments.length > 0);
  });

  it('keeps sample mode local behavior untouched when offline', async () => {
    setSampleDemoMode(true);
    setGlobalProp('navigator', { onLine: false });
    await writeCachedResponse('demo:/garments?closet=sample', {
      garments: [{ id: 1, name: 'Sample Coat' }],
    });

    const sampleRes = await apiFetch<{ ok: boolean }>('/garments/import-samples', {
      method: 'POST',
      body: JSON.stringify({ sample_keys: [] }),
    });
    assert.equal(sampleRes.ok, true);
  });

  it('does not block GET requests under /authenticity/', async () => {
    setStoredToken('srv_member_token_get');
    setGlobalProp('fetch', async () =>
      jsonResponse({ ok: true, partners: [], credits: { remaining: 0 } }, 200)
    );
    const res = await apiFetch<{ ok: boolean; partners: unknown[] }>('/authenticity/partners');
    assert.equal(res.ok, true);
    assert.deepEqual(res.partners, []);
  });
});

describe('screen error handling contracts for (a)-(d)', () => {
  it('AuthenticityGuardModal shows localized error instead of silence when submit is unconfirmed', () => {
    const src = readFileSync(
      new URL('../../src/components/authenticity/AuthenticityGuardModal.tsx', import.meta.url),
      'utf8'
    );
    assert.match(src, /import\s*\{\s*localizeApiMessage,\s*tx\s*\}\s*from\s*'\.\.\/\.\.\/utils\/i18n\.ts'/);
    assert.match(src, /offlineQueued[\s\S]*else\s*\{\s*setErrorMsg\(/);
    assert.match(src, /localizeApiMessage\(\(err as \{ message\?: string \}\)\?\.message,\s*lang\)/);
  });

  it('AuthenticityCertificateSheet shows localized errors, avoids false success, and keeps inscription draft', () => {
    const src = readFileSync(
      new URL('../../src/components/authenticity/AuthenticityCertificateSheet.tsx', import.meta.url),
      'utf8'
    );
    assert.match(src, /import\s*\{\s*localizeApiMessage,\s*tx\s*\}\s*from\s*'\.\.\/\.\.\/utils\/i18n\.ts'/);
    assert.match(src, /Object\.hasOwn\(res,\s*'customRuneNote'\)/);
    assert.match(src, /role="alert"[\s\S]*\{actionError\}/);
    const localizedCatchMatches = src.match(/localizeApiMessage\(\(err as \{ message\?: string \}\)\?\.message,\s*lang\)/g);
    assert.equal(localizedCatchMatches?.length, 4);
    assert.match(src, /감정 상태를 확인하지 못했어요/);
    assert.match(src, /추가 사진 전송을 확인하지 못했어요/);
    assert.match(src, /각인 저장을 확인하지 못했어요/);
    // Save inscription failure branch never clears inscriptionDraft or calls onInscriptionSaved
    const saveBlockMatch = src.match(/const handleSaveInscription = async[\s\S]*?finally \{/);
    assert.ok(saveBlockMatch);
    assert.doesNotMatch(saveBlockMatch[0], /setInscriptionDraft\(/);
    const saveElseOrCatch = saveBlockMatch[0].split('} else {')[1] ?? '';
    assert.ok(saveElseOrCatch.length > 0);
    assert.doesNotMatch(saveElseOrCatch, /onInscriptionSaved/);
    assert.doesNotMatch(saveElseOrCatch, /아카이브 각인을 저장했습니다/);
    assert.doesNotMatch(saveElseOrCatch, /Archival inscription saved/);
  });

  it('AccountSettingsSheet localizes errors for Google unlink, password change, and admin PUT calls', () => {
    const src = readFileSync(
      new URL('../../src/components/AccountSettingsSheet.jsx', import.meta.url),
      'utf8'
    );
    for (const call of [
      "apiFetch('/auth/providers/google', { method: 'DELETE' })",
      "apiFetch('/auth/password', {",
      '/admin/roles/${encodeURIComponent(roleCode)}/permissions',
      '/admin/users/${encodeURIComponent(String(targetUserId))}/role',
    ]) {
      const idx = src.indexOf(call);
      assert.ok(idx >= 0, `expected call ${call}`);
      const slice = src.slice(idx, idx + 1200);
      assert.match(slice, /localizeApiMessage\(err\?\.message,\s*lang\)/);
    }
  });
});
