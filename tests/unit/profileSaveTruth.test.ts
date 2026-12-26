import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  PROFILE_CONFIG_UPDATED_EVENT,
  PROFILE_HANDEDNESS_CACHE_STORAGE,
  type ProfileStudioCommitPayload,
  enqueueMemberProfileSave,
  fetchServerProfileConfig,
  getMemberProfileRevision,
  isMatchingServerUserId,
  isProfileSaveSupersededError,
  mergeServerUser,
  runProfileStudioSave,
  saveServerHandednessConfig,
} from '../../src/services/profileConfigService.ts';
import { apiFetch, setSampleDemoMode, setStoredToken } from '../../src/utils/api.ts';
import { AUTH_CONTEXT_CHANGED_MESSAGE } from '../../src/utils/offlineSync.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

interface MemoryStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear: () => void;
  key: (index: number) => string | null;
  readonly length: number;
}

function createMemoryStorage(): MemoryStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    get length() {
      return map.size;
    },
  };
}

let storage: MemoryStorage;
let dispatchedEvents: Array<{ type: string; detail: unknown }>;
let prevWindowDesc: PropertyDescriptor | undefined;
let prevStorageDesc: PropertyDescriptor | undefined;
let prevFetchDesc: PropertyDescriptor | undefined;

function restoreGlobal(name: string, prevDesc: PropertyDescriptor | undefined): void {
  if (prevDesc) {
    Object.defineProperty(globalThis, name, prevDesc);
  } else {
    delete (globalThis as Record<string, unknown>)[name];
  }
}

function setFetchMock(
  fn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
): void {
  Object.defineProperty(globalThis, 'fetch', {
    value: fn,
    configurable: true,
    writable: true,
  });
}

function signInMember(memberId: string, token: string): void {
  storage.setItem(DEVICE_OWNER_STORAGE_KEY, memberId);
  setCurrentDeviceMemberId(memberId);
  setSampleDemoMode(false);
  setStoredToken(token);
}

beforeEach(() => {
  prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  prevFetchDesc = Object.getOwnPropertyDescriptor(globalThis, 'fetch');

  storage = createMemoryStorage();
  dispatchedEvents = [];
  const mockWindow = {
    localStorage: storage,
    location: { hostname: 'localhost', search: '' },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: (ev: Event) => {
      dispatchedEvents.push({
        type: ev.type,
        detail: (ev as CustomEvent).detail,
      });
      return true;
    },
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  setSampleDemoMode(false);
  setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
});

afterEach(() => {
  setStoredToken(null);
  setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
  setSampleDemoMode(false);
  restoreGlobal('fetch', prevFetchDesc);
  restoreGlobal('window', prevWindowDesc);
  restoreGlobal('localStorage', prevStorageDesc);
});

describe('profile save truth and per-member ordering', () => {
  it('keeps draft uncommitted before server confirmation and still finishes confirm/drop after the sheet closes', async () => {
    const modalSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/SkinToneAnalysisModal.jsx'),
      'utf8'
    );
    const commitStart = modalSrc.indexOf('const commitAvatarStudioChanges');
    assert.ok(commitStart >= 0, 'Expected commitAvatarStudioChanges in SkinToneAnalysisModal.jsx');
    const commitSrc = modalSrc.slice(commitStart);
    const runIdx = commitSrc.indexOf('await runProfileStudioSave(');
    assert.ok(runIdx > 0, 'Expected commitAvatarStudioChanges to delegate to runProfileStudioSave');
    const beforeRun = commitSrc.slice(0, runIdx);
    assert.equal(beforeRun.includes('setAvatarSpec('), false);
    assert.equal(beforeRun.includes('setStoredVtonStylePreference('), false);

    // Case A: sheet closes while step 1 is pending, then step 1 fails -> nothing committed locally.
    signInMember('1', 'tok_member1_aaaaaaaaaaaaaa');
    const failStep = createDeferred<unknown>();
    const commitsA: ProfileStudioCommitPayload[] = [];
    let uiEventsA = 0;
    let uiOpenA = true;
    const saveA = runProfileStudioSave({
      memberId: '1',
      steps: [{ key: 'handedness', run: () => failStep.promise }],
      commitConfirmed: (payload) => commitsA.push(payload),
      isUiActive: () => uiOpenA,
      onUiSuccess: () => { uiEventsA += 1; },
      onUiError: () => { uiEventsA += 1; },
      onUiFinally: () => { uiEventsA += 1; },
    });
    assert.equal(commitsA.length, 0);
    uiOpenA = false;
    failStep.reject(new Error('server down'));
    const resA = await saveA;
    assert.equal(resA.status, 'failed');
    assert.equal(commitsA.length, 0);
    assert.equal(uiEventsA, 0);

    // Case B: sheet closes while saving; server confirms handedness ('right') then body -> both commit locally.
    const handStep = createDeferred<{ handedness: string }>();
    const bodyStep = createDeferred<void>();
    const receivedHandedness: Array<string | null> = [];
    const commitsB: ProfileStudioCommitPayload[] = [];
    let uiEventsB = 0;
    let uiOpenB = true;
    const saveB = runProfileStudioSave({
      memberId: '1',
      steps: [
        { key: 'handedness', run: () => handStep.promise },
        {
          key: 'body',
          run: ({ confirmedHandedness }) => {
            receivedHandedness.push(confirmedHandedness);
            return bodyStep.promise;
          },
        },
      ],
      commitConfirmed: (payload) => commitsB.push(payload),
      isUiActive: () => uiOpenB,
      onUiSuccess: () => { uiEventsB += 1; },
      onUiError: () => { uiEventsB += 1; },
      onUiFinally: () => { uiEventsB += 1; },
    });
    uiOpenB = false;
    assert.equal(commitsB.length, 0);
    handStep.resolve({ handedness: 'right' });
    await flushMicrotasks();
    assert.deepEqual(receivedHandedness, ['right']);
    assert.equal(commitsB.length, 0);
    bodyStep.resolve();
    const resB = await saveB;
    assert.equal(resB.status, 'completed');
    assert.deepEqual(commitsB, [
      { savedStepKeys: ['handedness', 'body'], confirmedHandedness: 'right', allSucceeded: true },
    ]);
    assert.equal(uiEventsB, 0);

    // Case C: sheet closes while handedness succeeds and body fails -> only confirmed step commits.
    const partialHand = createDeferred<{ handedness: string }>();
    const partialBody = createDeferred<void>();
    const commitsC: ProfileStudioCommitPayload[] = [];
    let uiOpenC = true;
    const saveC = runProfileStudioSave({
      memberId: '1',
      steps: [
        { key: 'handedness', run: () => partialHand.promise },
        { key: 'body', run: () => partialBody.promise },
      ],
      commitConfirmed: (payload) => commitsC.push(payload),
      isUiActive: () => uiOpenC,
    });
    uiOpenC = false;
    partialHand.resolve({ handedness: 'left' });
    await flushMicrotasks();
    partialBody.reject(new Error('body failed'));
    const resC = await saveC;
    assert.equal(resC.status, 'failed');
    assert.deepEqual(commitsC, [
      { savedStepKeys: ['handedness'], confirmedHandedness: 'left', allSucceeded: false },
    ]);
  });

  it('validates server config on handedness save, refuses cached/queued replies, and writes only after confirmation under the active member', async () => {
    signInMember('1', 'tok_hand_1111111111111111');
    storage.setItem(PROFILE_HANDEDNESS_CACHE_STORAGE, 'right');

    // No write before server answers; server's own value ('right') wins over sent value ('left').
    const firstRes = createDeferred<Response>();
    setFetchMock(() => firstRes.promise);
    const savePromise = saveServerHandednessConfig('left');
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'right');
    assert.equal(dispatchedEvents.length, 0);
    firstRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'right', hasStoredRecord: true },
      })
    );
    const confirmed = await savePromise;
    assert.equal(confirmed.handedness, 'right');
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'right');
    assert.equal(dispatchedEvents.length, 1);
    assert.equal(dispatchedEvents[0].type, PROFILE_CONFIG_UPDATED_EVENT);

    // Reject missing config, invalid handedness, ok:false, cached, queued, and missing/null/mismatched userId.
    const invalidPayloads: Array<Record<string, unknown>> = [
      { ok: true },
      { ok: true, config: {} },
      { ok: true, config: { userId: 1, handedness: 'both' } },
      { ok: false, config: { userId: 1, handedness: 'left' } },
      { ok: true, _fromOfflineCache: true, config: { userId: 1, handedness: 'left' } },
      { ok: true, offlineQueued: true, config: { userId: 1, handedness: 'left' } },
      { ok: true, config: { userId: 99, handedness: 'left' } },
      { ok: true, config: { userId: null, handedness: 'left', hasStoredRecord: true } },
      { ok: true, config: { handedness: 'left', hasStoredRecord: true } },
    ];
    for (const payload of invalidPayloads) {
      dispatchedEvents.length = 0;
      storage.setItem(PROFILE_HANDEDNESS_CACHE_STORAGE, 'right');
      setFetchMock(async () => jsonResponse(payload));
      await assert.rejects(() => saveServerHandednessConfig('left'));
      assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'right');
      assert.equal(dispatchedEvents.length, 0);
    }

    // Signed-in member explicitly gets "not saved" on null/missing/mismatched userId.
    setFetchMock(async () =>
      jsonResponse({
        ok: true,
        config: { userId: null, handedness: 'left', hasStoredRecord: true },
      })
    );
    await assert.rejects(() => saveServerHandednessConfig('left'), {
      message: '계정에 저장하지 못했어요. 다시 시도해 주세요.',
    });

    // Member switches mid-flight -> rejects and does not write or emit.
    dispatchedEvents.length = 0;
    const switchRes = createDeferred<Response>();
    setFetchMock(() => switchRes.promise);
    const beforeSwitch = saveServerHandednessConfig('left');
    signInMember('2', 'tok_hand_2222222222222222');
    switchRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'left', hasStoredRecord: true },
      })
    );
    await assert.rejects(() => beforeSwitch, { message: AUTH_CONTEXT_CHANGED_MESSAGE });
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), null);
    assert.equal(dispatchedEvents.length, 0);

    // Guest on a device owned by a member does not overwrite local handedness cache or emit.
    setStoredToken(null);
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    storage.setItem(DEVICE_OWNER_STORAGE_KEY, '2');
    storage.setItem(PROFILE_HANDEDNESS_CACHE_STORAGE, 'right');
    dispatchedEvents.length = 0;
    setFetchMock(async () =>
      jsonResponse({
        ok: true,
        config: { userId: null, handedness: 'left', hasStoredRecord: true },
      })
    );
    const guestResult = await saveServerHandednessConfig('left');
    assert.equal(guestResult.handedness, 'left');
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'right');
    assert.equal(dispatchedEvents.length, 0);

    // Guest rejects a response carrying a real member's userId.
    setFetchMock(async () =>
      jsonResponse({
        ok: true,
        config: { userId: 2, handedness: 'left', hasStoredRecord: true },
      })
    );
    await assert.rejects(() => saveServerHandednessConfig('left'), {
      message: '계정에 저장하지 못했어요. 다시 시도해 주세요.',
    });
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'right');
    assert.equal(dispatchedEvents.length, 0);
  });

  it('uses same-member check across token renewal for /profile/config and /auth/profile writes', async () => {
    // 1) /profile/config confirmed answer survives same-member token renewal.
    signInMember('1', 'tok_old_1111111111111111');
    const cfgRes = createDeferred<Response>();
    setFetchMock(() => cfgRes.promise);
    const cfgPromise = apiFetch<{ ok: boolean; config: { handedness: string } }>('/profile/config', {
      method: 'PUT',
      body: JSON.stringify({ handedness: 'left' }),
    });
    setStoredToken('tok_renewed_222222222222');
    cfgRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'left', hasStoredRecord: true },
      })
    );
    const cfg = await cfgPromise;
    assert.equal(cfg.config.handedness, 'left');

    // 2) /auth/profile confirmed answer survives same-member token renewal.
    const profRes = createDeferred<Response>();
    setFetchMock(() => profRes.promise);
    const profPromise = apiFetch<{ ok: boolean; user: { id: number } }>('/auth/profile', {
      method: 'POST',
      body: JSON.stringify({ personal_color: 'winter_cool' }),
    });
    setStoredToken('tok_renewed_333333333333');
    profRes.resolve(jsonResponse({ ok: true, user: { id: 1 } }));
    const prof = await profPromise;
    assert.equal(prof.user.id, 1);

    // 3) Same-member token renewal on server 500 keeps the real error (not account-changed).
    const errRes = createDeferred<Response>();
    setFetchMock(() => errRes.promise);
    const errPromise = apiFetch('/profile/config', {
      method: 'PUT',
      body: JSON.stringify({ handedness: 'right' }),
    });
    setStoredToken('tok_renewed_444444444444');
    errRes.resolve(jsonResponse({ error: 'server boom' }, 500));
    await assert.rejects(
      () => errPromise,
      (err: unknown) =>
        err instanceof Error &&
        err.message === 'server boom' &&
        (err as { status?: number }).status === 500
    );

    // 4) Switching to another member rejects with AUTH_CONTEXT_CHANGED_MESSAGE.
    const switchRes = createDeferred<Response>();
    setFetchMock(() => switchRes.promise);
    const switchPromise = apiFetch('/profile/config', {
      method: 'PUT',
      body: JSON.stringify({ handedness: 'left' }),
    });
    signInMember('2', 'tok_other_55555555555555');
    switchRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'left', hasStoredRecord: true },
      })
    );
    await assert.rejects(() => switchPromise, { message: AUTH_CONTEXT_CHANGED_MESSAGE });

    // 5) Logout rejects with AUTH_CONTEXT_CHANGED_MESSAGE.
    const logoutRes = createDeferred<Response>();
    setFetchMock(() => logoutRes.promise);
    const logoutPromise = apiFetch('/profile/config', {
      method: 'PUT',
      body: JSON.stringify({ handedness: 'left' }),
    });
    setStoredToken(null);
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    logoutRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 2, handedness: 'left', hasStoredRecord: true },
      })
    );
    await assert.rejects(() => logoutPromise, { message: AUTH_CONTEXT_CHANGED_MESSAGE });
  });

  it('serializes concurrent saves per member, keeps only the newest waiter, and isolates different members', async () => {
    const order: string[] = [];
    const d1 = createDeferred<void>();
    const d3 = createDeferred<void>();
    const dOther = createDeferred<void>();

    const p1 = enqueueMemberProfileSave('member-a', async () => {
      order.push('start:a1');
      await d1.promise;
      order.push('end:a1');
      return 'a1';
    });
    const p2 = enqueueMemberProfileSave('member-a', async () => {
      order.push('start:a2');
      return 'a2';
    });
    const p3 = enqueueMemberProfileSave('member-a', async () => {
      order.push('start:a3');
      await d3.promise;
      order.push('end:a3');
      return 'a3';
    });
    const pOther = enqueueMemberProfileSave('member-b', async () => {
      order.push('start:b1');
      await dOther.promise;
      order.push('end:b1');
      return 'b1';
    });

    assert.deepEqual(order, ['start:a1', 'start:b1']);
    assert.deepEqual(await p2, { status: 'superseded' });

    dOther.resolve();
    assert.deepEqual(await pOther, { status: 'completed', value: 'b1' });
    assert.deepEqual(order, ['start:a1', 'start:b1', 'end:b1']);

    // Rejecting the active save still advances to the newest waiting save.
    d1.reject(new Error('first failed'));
    await assert.rejects(() => p1, { message: 'first failed' });
    await flushMicrotasks();
    assert.deepEqual(order, ['start:a1', 'start:b1', 'end:b1', 'start:a3']);

    d3.resolve();
    assert.deepEqual(await p3, { status: 'completed', value: 'a3' });
    assert.deepEqual(order, ['start:a1', 'start:b1', 'end:b1', 'start:a3', 'end:a3']);

    // Direct saveServerHandednessConfig calls share the same per-member queue.
    signInMember('1', 'tok_queue_11111111111111');
    const sentHands: string[] = [];
    const req1 = createDeferred<Response>();
    const req3 = createDeferred<Response>();
    setFetchMock((_url, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as { handedness?: string };
      sentHands.push(String(body.handedness));
      return sentHands.length === 1 ? req1.promise : req3.promise;
    });
    const h1 = saveServerHandednessConfig('left');
    const h2 = saveServerHandednessConfig('left');
    const h3 = saveServerHandednessConfig('right');
    assert.deepEqual(sentHands, ['left']);
    await assert.rejects(() => h2, (err: unknown) => isProfileSaveSupersededError(err));

    req1.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'left', hasStoredRecord: true },
      })
    );
    assert.equal((await h1).handedness, 'left');
    await flushMicrotasks();
    assert.deepEqual(sentHands, ['left', 'right']);

    req3.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'right', hasStoredRecord: true },
      })
    );
    assert.equal((await h3).handedness, 'right');
  });

  it('drops stale profile config GET responses started before a save and guards /auth/me hydration in App.jsx', async () => {
    signInMember('1', 'tok_rev_1111111111111111');
    storage.setItem(PROFILE_HANDEDNESS_CACHE_STORAGE, 'right');
    const revBefore = getMemberProfileRevision('1');

    // Case 1: GET starts before save, save succeeds with 'left', then old GET arrives with 'right'.
    const oldGetRes = createDeferred<Response>();
    const saveRes = createDeferred<Response>();
    let fetchCount = 0;
    setFetchMock((_url, init) => {
      fetchCount += 1;
      return String(init?.method || 'GET').toUpperCase() === 'GET'
        ? oldGetRes.promise
        : saveRes.promise;
    });
    const oldGet = fetchServerProfileConfig('right');
    await flushMicrotasks();
    assert.equal(fetchCount, 1);
    const saveLeft = saveServerHandednessConfig('left');
    assert.equal(fetchCount, 2);
    assert.ok(getMemberProfileRevision('1') > revBefore);

    saveRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'left', hasStoredRecord: true },
      })
    );
    assert.equal((await saveLeft).handedness, 'left');
    const revAfterSave = getMemberProfileRevision('1');
    assert.ok(revAfterSave > revBefore + 1);
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'left');

    oldGetRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'right', hasStoredRecord: true },
      })
    );
    const staleCfg = await oldGet;
    assert.equal(staleCfg.stale, true);
    assert.equal(staleCfg.hasStoredRecord, false);
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'left');

    // Case 2: GET starts while a save is running and returns BEFORE the save completes -> ignored.
    const duringSaveGetRes = createDeferred<Response>();
    const secondSaveRes = createDeferred<Response>();
    setFetchMock((_url, init) =>
      String(init?.method || 'GET').toUpperCase() === 'GET'
        ? duringSaveGetRes.promise
        : secondSaveRes.promise
    );
    const saveRight = saveServerHandednessConfig('right');
    const duringGet = fetchServerProfileConfig('left');
    await flushMicrotasks();
    duringSaveGetRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'left', hasStoredRecord: true },
      })
    );
    const blockedCfg = await duringGet;
    assert.equal(blockedCfg.stale, true);
    assert.equal(blockedCfg.hasStoredRecord, false);
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'left');

    secondSaveRes.resolve(
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'right', hasStoredRecord: true },
      })
    );
    assert.equal((await saveRight).handedness, 'right');
    assert.equal(storage.getItem(PROFILE_HANDEDNESS_CACHE_STORAGE), 'right');

    // Case 3: GET started after the save completes with no waiting save applies normally.
    setFetchMock(async () =>
      jsonResponse({
        ok: true,
        config: { userId: 1, handedness: 'right', hasStoredRecord: true },
      })
    );
    const freshCfg = await fetchServerProfileConfig('left');
    assert.equal(freshCfg.stale, undefined);
    assert.equal(freshCfg.hasStoredRecord, true);
    assert.equal(freshCfg.handedness, 'right');

    // App.jsx guards handedness GET, /auth/me boot profile fields, and /auth/profile writes with revisions.
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
    assert.match(appSrc, /const startRevision = getMemberProfileRevision\(expectedMemberId\);/);
    assert.match(
      appSrc,
      /cfg\.stale \|\|\s*getCurrentDeviceMemberId\(\) !== expectedMemberId \|\|\s*getMemberProfileRevision\(expectedMemberId\) !== startRevision \|\|\s*hasPendingMemberProfileSave\(expectedMemberId\)/
    );
    assert.match(appSrc, /const isStaleBootProfile =/);
    assert.match(appSrc, /if \(!isStaleBootProfile\) \{\s*syncAccountToAvatar\(data\.user\);\s*\}/);
    assert.equal(
      (appSrc.match(/bumpMemberProfileRevision\(expectedOwnerId\);/g) || []).length,
      4
    );
  });
});

describe('A server user is applied only to the member it names', () => {
  it('needs the exact id for a signed-in save', () => {
    assert.equal(isMatchingServerUserId(7, '7'), true);
    assert.equal(isMatchingServerUserId('7', '7'), true);
    for (const id of [8, '8', null, undefined, '', 0, {}]) {
      assert.equal(isMatchingServerUserId(id, '7'), false, String(id));
    }
  });

  it('merges an answer about the same member and leaves everybody else alone', () => {
    const current: { id?: unknown; displayName?: string; isPremium?: boolean } = {
      id: 7,
      displayName: 'A',
      isPremium: false,
    };
    assert.deepEqual(mergeServerUser(current, { id: 7, isPremium: true }), {
      id: 7,
      displayName: 'A',
      isPremium: true,
    });
    assert.equal(mergeServerUser(current, { id: 8, displayName: 'B' }), current);
    assert.equal(mergeServerUser(current, { displayName: 'no id' }), current);
    assert.equal(mergeServerUser(current, null), current);
    assert.equal(mergeServerUser(null, { id: 8 }), null);
    assert.equal(mergeServerUser(null, {}), null);
  });

  it('App.jsx checks both profile saves and never spreads a server user unchecked', () => {
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'App.jsx'), 'utf8');
    assert.equal(
      (appSrc.match(/!isMatchingServerUserId\(profileRes\.user\.id, expectedOwnerId\)/g) || []).length,
      2
    );
    assert.equal(/setUser\(\(prev\) => \(\{ \.\.\.\(prev \|\| \{\}\), \.\.\./.test(appSrc), false);
  });
});
