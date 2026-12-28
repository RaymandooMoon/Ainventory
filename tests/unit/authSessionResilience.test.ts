import assert from 'node:assert/strict';
import { normalizeDeviceMemberId } from '../../src/services/deviceOwner.ts';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DEVICE_OWNER_STORAGE_KEY } from '../../src/services/deviceOwner.ts';
import { resolveProfileBodySavePatch } from '../../src/services/avatarSpecStore.ts';
import {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  ApiError,
  ONBOARDING_DRAFT_KEY_PREFIX,
  ONBOARDING_DRAFT_WRITE_DELAY_MS,
  ONBOARDING_SAVE_UNCONFIRMED_COPY,
  PENDING_LOGOUT_KEY,
  apiFetch,
  clearOnboardingDraft,
  clearOnboardingDraftsExcept,
  clearPendingLogoutMark,
  getCurrentSessionRef,
  getOnboardingDraftStorageKey,
  getPendingLogoutMark,
  isConfirmedOnboardingSaveResponse,
  isGoogleSignInAuthResult,
  readOnboardingDraft,
  retryPendingLogout,
  setCurrentSessionRef,
  setPendingLogoutMark,
  waitWithTimeout,
  setSampleDemoMode,
  setStoredToken,
  shouldReloadForOtherTabAccountChange,
  writeOnboardingDraft,
} from '../../src/utils/api.ts';
import { tx } from '../../src/utils/i18n.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const TOKEN_KEY = 'ainventory_auth_token';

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
      return map.has(key) ? (map.get(key) as string) : null;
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

function setGlobal(key: string, value: unknown): PropertyDescriptor | undefined {
  const prev = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
  });
  return prev;
}

function restoreGlobal(key: string, prev: PropertyDescriptor | undefined): void {
  if (prev) {
    Object.defineProperty(globalThis, key, prev);
  } else {
    delete (globalThis as Record<string, unknown>)[key];
  }
}

function extractDeferSnippet(source: string): string {
  const start = source.indexOf('const handleDefer = async () => {');
  const end = source.indexOf('const handleBack = () => {', start);
  assert.ok(start >= 0 && end > start, 'Could not locate handleDefer');
  return `${source.slice(start, end)}\n({ handleDefer, handleCloseWithoutSaving })`.replaceAll(
    ' as unknown as UserProfile',
    ''
  );
}

describe('AU2-A: offline sign-out mark, boot probe hold, and sign-in clearing', () => {
  let local: Storage;
  let session: Storage;
  let prevLocal: PropertyDescriptor | undefined;
  let prevSession: PropertyDescriptor | undefined;
  let prevWindow: PropertyDescriptor | undefined;
  let prevFetch: typeof globalThis.fetch;

  beforeEach(() => {
    local = createMemoryStorage();
    session = createMemoryStorage();
    prevLocal = setGlobal('localStorage', local);
    prevSession = setGlobal('sessionStorage', session);
    prevWindow = setGlobal('window', {
      localStorage: local,
      sessionStorage: session,
      location: { hostname: '', search: '', pathname: '/app', reload() {} },
      history: { replaceState() {} },
      addEventListener() {},
      removeEventListener() {},
    });
    prevFetch = globalThis.fetch;
    clearPendingLogoutMark();
    setSampleDemoMode(false);
  });

  afterEach(() => {
    clearPendingLogoutMark();
    setStoredToken(null);
    setSampleDemoMode(false);
    globalThis.fetch = prevFetch;
    restoreGlobal('window', prevWindow);
    restoreGlobal('sessionStorage', prevSession);
    restoreGlobal('localStorage', prevLocal);
  });

  it('stores only a random id, memberId and timestamp in localStorage and fails closed on corrupt JSON', () => {
    assert.equal(getPendingLogoutMark(), null);
    setPendingLogoutMark(42);
    const raw = local.getItem(PENDING_LOGOUT_KEY);
    assert.ok(raw);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed).sort(), ['at', 'id', 'memberId']);
    assert.equal(typeof parsed.id, 'string');
    assert.ok((parsed.id as string).length >= 12);
    assert.equal(parsed.memberId, '42');
    assert.equal(typeof parsed.at, 'number');
    assert.ok((parsed.at as number) > 0);
    assert.deepEqual(getPendingLogoutMark(), { id: parsed.id, memberId: '42', at: parsed.at });

    local.setItem(PENDING_LOGOUT_KEY, '{broken');
    assert.deepEqual(getPendingLogoutMark(), { memberId: null, at: 0 });
  });

  it('keeps the mark on failed or cut logout, clears it on 2xx or 401, and never falls back to standalone', async () => {
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
    const start = appSrc.indexOf('const closeMemberSheets = useCallback(');
    const end = appSrc.indexOf('const handleAccountDeleted =');
    assert.ok(start > 0 && end > start);
    const snippet = `${appSrc.slice(start, end)}handleLogout`;
    const noop = () => {};

    const runLogout = async (apiLogoutImpl: () => Promise<unknown>) => {
      const order: string[] = [];
      const handleLogout = vm.runInNewContext(snippet, {
        useCallback: (fn: unknown) => fn,
        activeUserRef: { current: { id: 42, displayName: 'Hidden Name', isSampleDemo: false } },
        authClaimSeqRef: { current: 0 },
        pendingPurgeResetRef: { current: false },
        normalizeDeviceMemberId,
        finishManualSignOutLooks: async () => ({ status: 'deleted', ok: true, deleted: 0, kept: false, closed: true }),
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
        clearOnboardingDraft: (id: unknown) => order.push(`clearDraft:${String(id)}`),
        getCurrentSessionRef: () => 'ref_member_42',
        getPendingLogoutMark,
        retryPendingLogout,
        waitWithTimeout,
        setPendingLogoutMark: (id: unknown) => {
          order.push(`mark:${String(id)}`);
          return setPendingLogoutMark(id as string | number);
        },
        clearPendingLogoutMark: (rev?: number) => {
          order.push('clearMark');
          clearPendingLogoutMark(rev);
        },
        user: { id: 42, displayName: 'Hidden Name', isSampleDemo: false },
        isSiteDemoUser: () => false,
        unregisterPushOnLogout: async () => {
          order.push('push');
          return { attempted: false, serverDeleted: false, browserUnsubscribed: false, timedOut: false };
        },
        getConfiguredApiBaseUrl: () => '/api',
        getStoredToken: () => 'tok_secret_42',
        isStaticStandaloneWithoutApi: () => false,
        langRef: { current: 'ko' },
        tx,
        showToast: (msg: string) => order.push(`toast:${msg}`),
        apiFetch: async () => {
          order.push('logout');
          return apiLogoutImpl();
        },
        setStoredToken: (t: string | null) => {
          order.push(`token:${String(t)}`);
        },
        setCookieSessionActive: noop,
        setSampleDemoMode: noop,
        setUser: (u: unknown) => order.push(`user:${String(u)}`),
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
        setShowAuthScreen: (open: boolean) => order.push(`auth:${String(open)}`),
        isEmbedMode: false,
        window: { history: { replaceState: noop } },
        buildAppLoginPath: () => '/app/login',
        appBasePath: '/app',
      }) as () => Promise<void>;
      await handleLogout();
      return order;
    };

    // Network failure keeps the mark, closes local state and says once that the server was not told.
    const offlineOrder = await runLogout(async () => {
      throw new TypeError('Failed to fetch');
    });
    assert.equal(offlineOrder[0], 'mark:42');
    assert.ok(offlineOrder.indexOf('mark:42') < offlineOrder.indexOf('push'));
    assert.ok(offlineOrder.indexOf('push') < offlineOrder.indexOf('logout'));
    assert.ok(offlineOrder.includes('clearDraft:42'));
    assert.ok(offlineOrder.includes('token:null'));
    assert.ok(offlineOrder.includes('user:null'));
    assert.ok(offlineOrder.includes('auth:true'));
    assert.equal(offlineOrder.includes('clearMark'), false);
    assert.deepEqual(
      offlineOrder.filter((e) => e.startsWith('toast:')),
      ['toast:서버에 로그아웃을 알리지 못했어요. 인터넷에 연결되면 다시 알릴게요.']
    );
    assert.equal(getPendingLogoutMark()?.memberId, '42');
    assert.equal(local.getItem(PENDING_LOGOUT_KEY)?.includes('Hidden Name'), false);
    assert.equal(local.getItem(PENDING_LOGOUT_KEY)?.includes('tok_secret_42'), false);

    // 2xx clears the mark.
    const okOrder = await runLogout(async () => ({ ok: true }));
    assert.equal(getPendingLogoutMark(), null);
    assert.equal(okOrder.some((e) => e.startsWith('toast:')), false);

    // 401 clears the mark.
    await runLogout(async () => {
      throw new ApiError('Unauthorized', { status: 401 });
    });
    assert.equal(getPendingLogoutMark(), null);

    // 503 via real apiFetch must not fall back to standaloneFallback.
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'down' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    await assert.rejects(
      () => apiFetch('/auth/logout', { method: 'POST' }),
      (err: unknown) => err instanceof ApiError && err.status === 503
    );
  });

  it('retries pending logout, keeps mark on failure, clears on 2xx or 401, and holds boot probe', async () => {
    setPendingLogoutMark(42);
    globalThis.fetch = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    assert.equal(await retryPendingLogout(), false);
    assert.equal(getPendingLogoutMark()?.memberId, '42');

    // Truncated 200 JSON on logout keeps the mark too.
    globalThis.fetch = (async () =>
      new Response('{"ok":', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    assert.equal(await retryPendingLogout(), false);
    assert.equal(getPendingLogoutMark()?.memberId, '42');

    // 401 clears the mark.
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'expired' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    assert.equal(await retryPendingLogout(), true);
    assert.equal(getPendingLogoutMark(), null);

    // A newer mark written while an earlier retry is in flight must survive.
    setCurrentSessionRef('ref_42');
    setPendingLogoutMark(42);
    let resolveFirst!: (res: Response) => void;
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        resolveFirst = resolve;
      })) as typeof fetch;
    const retryPromise = retryPendingLogout();
    setPendingLogoutMark(99);
    resolveFirst(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    assert.equal(await retryPromise, true);
    assert.equal(getPendingLogoutMark()?.memberId, '99');

    // Verify App.jsx boot probe holds cookie sign-in while mark exists and clears on Google return.
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
    assert.match(appSrc, /if \(isGoogleSignInAuthResult\(initialLoc\.authResult\)\) \{\s*clearPendingLogoutMark\(\);/);
    assert.match(appSrc, /if \(getPendingLogoutMark\(\)\) \{\s*const cleared = await retryPendingLogout\(\);/);
    assert.match(appSrc, /if \(!cleared \|\| getPendingLogoutMark\(\)\) \{\s*showSignedOutForPendingLogout\(\);\s*return;/);
    assert.match(appSrc, /if \(getPendingLogoutMark\(\)\) \{\s*showSignedOutForPendingLogout\(\);\s*return;\s*\}/);

    // Verify retryPendingLogout is triggered on 'online' in api.ts.
    const apiSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/utils/api.ts'), 'utf8');
    assert.match(apiSrc, /window\.addEventListener\('online',[\s\S]*?if \(getPendingLogoutMark\(\)\) \{\s*void retryPendingLogout\(\);\s*return;/);
  });

  it('clears the mark on real sign-in and on Google redirect results', async () => {
    assert.equal(isGoogleSignInAuthResult('google_ok'), true);
    assert.equal(isGoogleSignInAuthResult('google_new'), true);
    assert.equal(isGoogleSignInAuthResult('google_linked'), true);
    assert.equal(isGoogleSignInAuthResult('other'), false);
    assert.equal(isGoogleSignInAuthResult(null), false);

    // Real token clears mark; standalone token does not.
    setPendingLogoutMark(42);
    setStoredToken('standalone_demo_123');
    assert.equal(getPendingLogoutMark()?.memberId, '42');
    setStoredToken('real_member_token_123');
    assert.equal(getPendingLogoutMark(), null);

    // Cookie-only successful sign-in clears mark; failed login or OTP verify does not.
    setPendingLogoutMark(42);
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    await assert.rejects(() =>
      apiFetch('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'a', password: 'b' }) })
    );
    assert.equal(getPendingLogoutMark()?.memberId, '42');

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true, verified: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    await apiFetch('/auth/verify-email-code', {
      method: 'POST',
      body: JSON.stringify({ email: 'a@example.com', code: '123456' }),
    });
    assert.equal(getPendingLogoutMark()?.memberId, '42');

    for (const pathName of ['/auth/login', '/auth/google', '/auth/apple', '/auth/register-email']) {
      setPendingLogoutMark(42);
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: true, user: { id: 77 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await apiFetch(pathName, { method: 'POST', body: '{}' });
      assert.equal(getPendingLogoutMark(), null, `${pathName} should clear pending logout mark`);
    }
  });
});

describe('AU2-B: cross-tab account change detection', () => {
  it('reloads only when a signed-in real member is no longer the device member', () => {
    const member42 = { id: 42, role: 'member', username: 'alice', isSampleDemo: false };
    const sampleUser = { id: 0, role: 'member', username: 'wardrobe', isSampleDemo: true };
    const siteDemo = { id: 9001, role: 'site_demo', username: 'site_demo', isSiteDemo: true };

    // Other member signed in or device owner cleared.
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: DEVICE_OWNER_STORAGE_KEY,
        oldValue: '42',
        newValue: '99',
        shownUser: member42,
      }),
      true
    );
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: DEVICE_OWNER_STORAGE_KEY,
        oldValue: '42',
        newValue: null,
        shownUser: member42,
      }),
      true
    );
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: TOKEN_KEY,
        oldValue: 'tok_42',
        newValue: 'tok_99',
        shownUser: member42,
        deviceOwnerId: '99',
      }),
      true
    );
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: TOKEN_KEY,
        oldValue: 'tok_42',
        newValue: null,
        shownUser: member42,
        deviceOwnerId: '42',
      }),
      true
    );
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: PENDING_LOGOUT_KEY,
        oldValue: null,
        newValue: JSON.stringify({ memberId: '42', at: Date.now() }),
        shownUser: member42,
      }),
      true
    );

    // Same member in two tabs does nothing.
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: DEVICE_OWNER_STORAGE_KEY,
        oldValue: '42',
        newValue: '42',
        shownUser: member42,
      }),
      false
    );
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: TOKEN_KEY,
        oldValue: 'tok_42_old',
        newValue: 'tok_42_refreshed',
        shownUser: member42,
        deviceOwnerId: '42',
      }),
      false
    );

    // Signed-out tab and sample screens do nothing.
    for (const ignoredUser of [null, sampleUser, siteDemo]) {
      assert.equal(
        shouldReloadForOtherTabAccountChange({
          key: DEVICE_OWNER_STORAGE_KEY,
          oldValue: '42',
          newValue: '99',
          shownUser: ignoredUser,
        }),
        false
      );
      assert.equal(
        shouldReloadForOtherTabAccountChange({
          key: null,
          shownUser: ignoredUser,
        }),
        false
      );
    }

    // Unrelated key or different storage area does nothing.
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: 'ainventory_lang',
        oldValue: 'ko',
        newValue: 'en',
        shownUser: member42,
      }),
      false
    );
    assert.equal(
      shouldReloadForOtherTabAccountChange({
        key: DEVICE_OWNER_STORAGE_KEY,
        oldValue: '42',
        newValue: '99',
        shownUser: member42,
        isSameStorageArea: false,
      }),
      false
    );

    // App.jsx reuses clearDisplayedMemberState without writing localStorage before reload.
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
    assert.match(
      appSrc,
      /window\.addEventListener\('storage', onStorage\);/
    );
    assert.match(
      appSrc,
      /clearDisplayedMemberState\(\{\s*clearSessionStorage: false,\s*clearChatCache: false,\s*targetUserId: shownUser\?\.id,\s*bumpGarmentsSeq: true,\s*\}\);\s*window\.location\.reload\(\);/
    );
  });
});

describe('AU2-C: onboarding save confirmation, later failure, drafts, and cut JSON writes', () => {
  it('C1: confirms onboarding save only when ok is true and user id matches the shown member', () => {
    assert.equal(ONBOARDING_SAVE_UNCONFIRMED_COPY.ko, '저장됐는지 확인하지 못했어요. 다시 눌러 주세요.');
    assert.equal(ONBOARDING_SAVE_UNCONFIRMED_COPY.en, "We couldn't confirm it was saved. Please try again.");

    assert.equal(isConfirmedOnboardingSaveResponse({ ok: true, user: { id: 42 } }, 42), true);
    assert.equal(isConfirmedOnboardingSaveResponse({ ok: true, user: { id: '42' } }, 42), true);

    for (const bad of [
      null,
      {},
      { ok: false, user: { id: 42 } },
      { ok: true },
      { ok: true, user: null },
      { ok: true, user: {} },
      { ok: true, user: { id: 99 } },
      { ok: true, user: { id: 42 }, offlineQueued: true },
      { ok: true, user: { id: 42 }, _fromOfflineCache: true },
    ]) {
      assert.equal(isConfirmedOnboardingSaveResponse(bad, 42), false, JSON.stringify(bad));
    }
    assert.equal(isConfirmedOnboardingSaveResponse({ ok: true, user: { id: 0 } }, 0), false);
    assert.equal(isConfirmedOnboardingSaveResponse({ ok: true, user: { id: 42 } }, 'guest'), false);
  });

  it('C2: handleDefer keeps the guide open with the unconfirmed message and offers close without saving', async () => {
    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/onboarding/OnboardingWizardModal.tsx'),
      'utf8'
    );
    const deferSnippet = extractDeferSnippet(wizardSrc);

    const runDefer = async (
      saveImpl: () => Promise<unknown>,
      lang: 'ko' | 'en'
    ) => {
      const errors: string[] = [];
      const deferFailedStates: boolean[] = [];
      let deferredCalls = 0;
      let updatedCalls = 0;
      let clearedDrafts = 0;

      const fns = vm.runInNewContext(deferSnippet, {
        saving: false,
        getCurrentDeviceMemberId: () => '42',
        checkMemberUnchanged: () => true,
        triggerHaptic: () => {},
        setErrorMsg: (m: string) => errors.push(m),
        setDeferFailed: (v: boolean) => deferFailedStates.push(v),
        setSaving: () => {},
        saveOnboardingProgress: saveImpl,
        step: 'identity_body',
        user: { id: 42 },
        isConfirmedOnboardingSaveResponse,
        showSaveUnconfirmed: () =>
          errors.push(tx(lang, ONBOARDING_SAVE_UNCONFIRMED_COPY.ko, ONBOARDING_SAVE_UNCONFIRMED_COPY.en)),
        clearAllDraftState: () => {
          clearedDrafts += 1;
        },
        onUserUpdated: () => {
          updatedCalls += 1;
        },
        onDeferred: () => {
          deferredCalls += 1;
        },
      }) as { handleDefer: () => Promise<void>; handleCloseWithoutSaving: () => void };

      await fns.handleDefer();
      return {
        errors,
        deferFailedStates,
        // Read at the time of the check, because closeNow() counts on.
        get deferredCalls() {
          return deferredCalls;
        },
        get updatedCalls() {
          return updatedCalls;
        },
        get clearedDrafts() {
          return clearedDrafts;
        },
        closeNow: fns.handleCloseWithoutSaving,
      };
    };

    const rejected = await runDefer(async () => {
      throw new Error('offline');
    }, 'ko');
    assert.equal(rejected.deferredCalls, 0);
    assert.equal(rejected.updatedCalls, 0);
    assert.equal(rejected.clearedDrafts, 0);
    assert.equal(rejected.deferFailedStates.at(-1), true);
    assert.equal(rejected.errors.at(-1), '저장됐는지 확인하지 못했어요. 다시 눌러 주세요.');

    const wrongMember = await runDefer(async () => ({ ok: true, user: { id: 99 } }), 'en');
    assert.equal(wrongMember.deferredCalls, 0);
    assert.equal(wrongMember.deferFailedStates.at(-1), true);
    assert.equal(wrongMember.errors.at(-1), "We couldn't confirm it was saved. Please try again.");

    wrongMember.closeNow();
    assert.equal(wrongMember.clearedDrafts, 1);
    assert.equal(wrongMember.deferredCalls, 1);

    const confirmed = await runDefer(async () => ({ ok: true, user: { id: 42 } }), 'ko');
    assert.equal(confirmed.deferredCalls, 1);
    assert.equal(confirmed.updatedCalls, 1);
    assert.equal(confirmed.clearedDrafts, 1);
    assert.equal(confirmed.deferFailedStates.at(-1), false);

    assert.match(wizardSrc, /tx\(lang, '저장하지 않고 닫기', 'Close without saving'\)/);
  });

  it('C3: stores per-member tab drafts without photos and clears on save, end, logout, or member switch', () => {
    const session = createMemoryStorage();
    const key42 = getOnboardingDraftStorageKey(42);
    const key99 = getOnboardingDraftStorageKey(99);
    assert.equal(key42, `${ONBOARDING_DRAFT_KEY_PREFIX}42`);
    assert.equal(key99, `${ONBOARDING_DRAFT_KEY_PREFIX}99`);
    assert.equal(getOnboardingDraftStorageKey(0), null);
    assert.equal(getOnboardingDraftStorageKey('guest'), null);

    assert.equal(
      writeOnboardingDraft(
        42,
        {
          heightInput: '175cm',
          weightInput: '68',
          gender: 'male',
          genderConfirmed: true,
          facePhotoUrl: 'data:image/jpeg;base64,SECRET_PHOTO',
          portraitDataUrl: 'data:image/png;base64,SECRET_PORTRAIT',
          sourceImageDataUrl: 'data:image/png;base64,SECRET_SOURCE',
          photoAnalyzed: true,
        },
        session
      ),
      true
    );

    const raw42 = session.getItem(key42!) || '';
    assert.equal(raw42.includes('SECRET_PHOTO'), false);
    assert.equal(raw42.includes('SECRET_PORTRAIT'), false);
    assert.equal(raw42.includes('SECRET_SOURCE'), false);
    assert.equal(raw42.includes('facePhotoUrl'), false);

    assert.deepEqual(readOnboardingDraft(42, session), {
      heightInput: '175',
      weightInput: '68',
      gender: 'male',
      genderConfirmed: true,
    });
    assert.equal(readOnboardingDraft(99, session), null);

    writeOnboardingDraft(99, { heightInput: '165' }, session);
    clearOnboardingDraftsExcept(99, session);
    assert.equal(readOnboardingDraft(42, session), null);
    assert.deepEqual(readOnboardingDraft(99, session), { heightInput: '165' });

    clearOnboardingDraft(99, session);
    assert.equal(readOnboardingDraft(99, session), null);

    assert.ok(ONBOARDING_DRAFT_WRITE_DELAY_MS > 0);
    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/onboarding/OnboardingWizardModal.tsx'),
      'utf8'
    );
    assert.match(wizardSrc, /readOnboardingDraft\(user\.id\)/);
    assert.match(wizardSrc, /writeOnboardingDraft\(targetMemberId, payload\)/);
    assert.match(wizardSrc, /ONBOARDING_DRAFT_WRITE_DELAY_MS/);
    assert.match(wizardSrc, /clearDraftStep\('photo_capture'\)/);
    assert.match(wizardSrc, /clearDraftStep\('identity_body'\)/);
    assert.match(wizardSrc, /clearDraftStep\('closet_seed'\)/);
    assert.match(wizardSrc, /clearAllDraftState\(\)/);
  });

  it('C4: rejects cut JSON 200 answers on writes with isUnreadableAnswer while keeping GET and DELETE /auth/account contract', async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const prevLocal = setGlobal('localStorage', local);
    const prevSession = setGlobal('sessionStorage', session);
    const prevWindow = setGlobal('window', {
      localStorage: local,
      sessionStorage: session,
      location: { hostname: '', search: '', pathname: '/app' },
      addEventListener() {},
      removeEventListener() {},
    });
    const prevFetch = globalThis.fetch;

    try {
      setSampleDemoMode(false);
      setStoredToken('tok_cut_json_test_123456');

      // Cut JSON 200 on POST write -> ApiError with status 0 and isUnreadableAnswer true, no offline queue fallback.
      globalThis.fetch = (async () =>
        new Response('{"ok":tr', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      await assert.rejects(
        () => apiFetch('/garments', { method: 'POST', body: JSON.stringify({ name: 'Coat' }) }),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.isUnreadableAnswer === true &&
          err.isBackendUnavailable === false &&
          err.message === '서버 응답을 읽지 못했어요.'
      );

      // Cut JSON 200 on PATCH /auth/onboarding -> ApiError with isUnreadableAnswer true, no standalone fallback.
      await assert.rejects(
        () => apiFetch('/auth/onboarding', { method: 'PATCH', body: JSON.stringify({ heightCm: 175 }) }),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.isUnreadableAnswer === true
      );

      // Cut JSON 200 on GET keeps returning empty object.
      const getResult = await apiFetch('/build-info', { method: 'GET' });
      assert.deepEqual(getResult, {});

      // DELETE /auth/account with empty JSON 200 preserves status 200 and ACCOUNT_DELETE_UNCONFIRMED_MESSAGE.
      globalThis.fetch = (async () =>
        new Response('', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await assert.rejects(
        () => apiFetch('/auth/account', { method: 'DELETE', body: JSON.stringify({ confirmPermanentDelete: true }) }),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 200 &&
          err.isUnreadableAnswer === true &&
          err.message === ACCOUNT_DELETE_UNCONFIRMED_MESSAGE
      );
    } finally {
      setStoredToken(null);
      setSampleDemoMode(false);
      globalThis.fetch = prevFetch;
      restoreGlobal('window', prevWindow);
      restoreGlobal('sessionStorage', prevSession);
      restoreGlobal('localStorage', prevLocal);
    }
  });
});

describe('AU3-A: sessionRef binding, lock serialization, and sign-in mark clearing', () => {
  let local: Storage;
  let session: Storage;
  let prevLocal: PropertyDescriptor | undefined;
  let prevSession: PropertyDescriptor | undefined;
  let prevWindow: PropertyDescriptor | undefined;
  let prevNavigator: PropertyDescriptor | undefined;
  let prevFetch: typeof globalThis.fetch;

  beforeEach(() => {
    local = createMemoryStorage();
    session = createMemoryStorage();
    prevLocal = setGlobal('localStorage', local);
    prevSession = setGlobal('sessionStorage', session);
    prevWindow = setGlobal('window', {
      localStorage: local,
      sessionStorage: session,
      location: { hostname: '', search: '', pathname: '/app', reload() {} },
      history: { replaceState() {} },
      addEventListener() {},
      removeEventListener() {},
    });
    prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    prevFetch = globalThis.fetch;
    setCurrentSessionRef(null);
    clearPendingLogoutMark();
    setSampleDemoMode(false);
  });

  afterEach(() => {
    setCurrentSessionRef(null);
    clearPendingLogoutMark();
    setStoredToken(null);
    setSampleDemoMode(false);
    globalThis.fetch = prevFetch;
    restoreGlobal('navigator', prevNavigator);
    restoreGlobal('window', prevWindow);
    restoreGlobal('sessionStorage', prevSession);
    restoreGlobal('localStorage', prevLocal);
  });

  it('A3: captures sessionRef from /auth/me and sign-in, sends it on retry, omits when absent, and clears on skipped', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ user: { id: 42 }, sessionRef: 'ref_from_me_0001', sessionAgeSec: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    await apiFetch('/auth/me');
    assert.equal(getCurrentSessionRef(), 'ref_from_me_0001');

    setPendingLogoutMark(42);
    assert.equal(getCurrentSessionRef(), null);
    assert.deepEqual(getPendingLogoutMark()?.ref, 'ref_from_me_0001');

    const sentBodies: Array<string | undefined> = [];
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      sentBodies.push(typeof init?.body === 'string' ? init.body : undefined);
      return new Response(JSON.stringify({ ok: true, skipped: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    assert.equal(await retryPendingLogout(), true);
    assert.equal(getPendingLogoutMark(), null);
    assert.deepEqual(JSON.parse(sentBodies[0] || '{}'), { sessionRef: 'ref_from_me_0001' });

    // Sign-in answer without sessionRef clears any prior ref; mark without ref checks /auth/me first.
    setCurrentSessionRef('stale_ref_should_clear');
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true, token: 'tok_new_42', user: { id: 42 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    await apiFetch('/auth/login', { method: 'POST', body: '{}' });
    assert.equal(getCurrentSessionRef(), null);

    const noRefCalls: string[] = [];
    setPendingLogoutMark(42);
    assert.equal(getPendingLogoutMark()?.ref, undefined);
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      noRefCalls.push(`${init?.method || 'GET'} ${String(url)}`);
      if (String(url).endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: { id: 42 }, sessionRef: 'ref_from_probe', sessionAgeSec: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      sentBodies.push(typeof init?.body === 'string' ? init.body : undefined);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    assert.equal(await retryPendingLogout(), true);
    assert.deepEqual(noRefCalls.map((c) => c.replace(/^(\w+)\s+.*(\/auth\/\w+)$/, '$1 $2')), [
      'GET /auth/me',
      'POST /auth/logout',
    ]);
    assert.deepEqual(JSON.parse(sentBodies[1] || '{}'), { sessionRef: 'ref_from_probe' });
  });

  it('A4: runs retry and sign-in inside the ainventory-session lock and falls back after 5s timeout', async () => {
    const events: string[] = [];
    let releaseFirstLock!: () => void;
    let activeLocks = 0;

    setGlobal('navigator', {
      onLine: true,
      locks: {
        request: (
          name: string,
          arg2: unknown,
          arg3?: () => Promise<unknown>
        ) => {
          assert.equal(name, 'ainventory-session');
          const callback = typeof arg2 === 'function' ? (arg2 as () => Promise<unknown>) : arg3!;
          if (activeLocks === 0) {
            activeLocks += 1;
            events.push('lock:retry:start');
            return new Promise<unknown>((resolve, reject) => {
              releaseFirstLock = () => {
                callback()
                  .then(resolve, reject)
                  .finally(() => {
                    activeLocks -= 1;
                    events.push('lock:retry:end');
                  });
              };
            });
          }
          events.push('lock:signin:wait');
          return new Promise<unknown>((resolve) => {
            const check = () => {
              if (activeLocks === 0) {
                events.push('lock:signin:start');
                callback().then(resolve);
              } else {
                setImmediate(check);
              }
            };
            check();
          });
        },
      },
    });

    setPendingLogoutMark(42);
    local.setItem(PENDING_LOGOUT_KEY, JSON.stringify({ memberId: '42', at: Date.now(), ref: 'ref_42' }));
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      events.push(`fetch:${String(url)}`);
      return new Response(JSON.stringify({ ok: true, token: 'tok_after_retry', user: { id: 42 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const retryPromise = retryPendingLogout();
    const loginPromise = apiFetch('/auth/login', { method: 'POST', body: '{}' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.ok(events.includes('lock:retry:start'));
    assert.ok(events.includes('lock:signin:wait'));
    assert.equal(events.some((e) => e.endsWith('/auth/login')), false);

    releaseFirstLock();
    assert.equal(await retryPromise, true);
    await loginPromise;
    assert.ok(events.indexOf('lock:retry:end') < events.indexOf('lock:signin:start'));

    // Sign-in does not wait longer than 5s when the lock stays held.
    let signalPassed: AbortSignal | undefined;
    let notifyRequested!: () => void;
    const requested = new Promise<void>((resolve) => {
      notifyRequested = resolve;
    });
    // Fire the sign-in's own 5 s wait by hand; every other timer stays real.
    const realSetTimeout = globalThis.setTimeout;
    let endWait!: () => void;
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 5_000) {
        endWait = fn;
        return realSetTimeout(() => {}, 0);
      }
      return realSetTimeout(fn, ms, ...rest);
    }) as typeof setTimeout;
    setGlobal('navigator', {
      onLine: true,
      locks: {
        request: (name: string, options: { signal?: AbortSignal }, run?: () => unknown) => {
          // Other locks (offline storage) are free.
          if (name !== 'ainventory-session') {
            return Promise.resolve((typeof options === 'function' ? options : run!)());
          }
          signalPassed = options?.signal;
          notifyRequested();
          return new Promise((_resolve, reject) => {
            options?.signal?.addEventListener(
              'abort',
              () => reject(new Error('AbortError')),
              { once: true }
            );
          });
        },
      },
    });
    let loginSent = false;
    globalThis.fetch = (async () => {
      loginSent = true;
      return new Response(JSON.stringify({ ok: true, token: 'tok_timed_out', user: { id: 42 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    const timedLoginPromise = apiFetch('/auth/login', { method: 'POST', body: '{}' });
    await requested;
    assert.ok(signalPassed);
    assert.equal(loginSent, false);
    globalThis.setTimeout = realSetTimeout;
    endWait();
    await timedLoginPromise;
    assert.equal(loginSent, true);
  });

  it('A4/A5: without navigator.locks, sign-in waits for an in-flight retry and clears mark only on good answer', async () => {
    setGlobal('navigator', { onLine: true });
    const order: string[] = [];
    let resolveLogout!: (res: Response) => void;

    setPendingLogoutMark(42);
    local.setItem(PENDING_LOGOUT_KEY, JSON.stringify({ memberId: '42', at: Date.now(), ref: 'ref_42' }));
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const target = String(url);
      if (target.endsWith('/auth/logout')) {
        order.push('logout:start');
        return new Promise<Response>((resolve) => {
          resolveLogout = resolve;
        });
      }
      order.push('login:start');
      return new Response(JSON.stringify({ error: 'bad password' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const retryPromise = retryPendingLogout();
    const failedLoginPromise = apiFetch('/auth/login', { method: 'POST', body: '{}' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(order, ['logout:start']);

    // Keep the mark active when logout fails while login also fails.
    resolveLogout(
      new Response(JSON.stringify({ error: 'unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    assert.equal(await retryPromise, false);
    await assert.rejects(() => failedLoginPromise);
    assert.deepEqual(order, ['logout:start', 'login:start']);
    assert.equal(getPendingLogoutMark()?.memberId, '42');
  });
});

describe('AU3-B: profile patch sends only changed fields', () => {
  it('omits every unchanged field and sends only fields that differ from user', () => {
    const baseUser = {
      gender: 'female' as const,
      genderLocked: true,
      heightCm: 168,
      weightKg: 58,
      bodyShape: 'standard_balanced',
      bodyFatPct: 24.5,
      chestCm: 88,
      waistCm: 66,
      hipCm: 94,
      headCm: 55.5,
      age: 31,
      ageGroup: '30s',
      personalColor: 'autumn_warm',
      skinToneHex: '#DFBA9B',
      skinUndertoneLab: { L: 75, a: 8, b: 16 },
      handedness: 'right',
    };

    // Nothing changed -> empty patch.
    assert.deepEqual(
      resolveProfileBodySavePatch({
        nextSpec: {
          heightCm: 168,
          weightKg: 58,
          bodyShape: 'standard_balanced',
          bodyFatPct: 24.5,
          chestCm: 88,
          waistCm: 66,
          hipCm: 94,
          headCm: 55.5,
          age: 31,
          ageGroup: '30s',
          personalColor: 'autumn_warm',
          skinToneHex: '#dfba9b',
          skinUndertoneLab: JSON.stringify({ b: 16, a: 8, L: 75 }),
        },
        user: baseUser,
        bodySpec: { bodyShape: 'pear' },
        resolvedGender: 'female',
        shouldMarkConfirmed: true,
        handedness: 'right',
      }),
      {}
    );

    // Only edited fields are sent (bodyShape compares against user.bodyShape, not stale bodySpec).
    assert.deepEqual(
      resolveProfileBodySavePatch({
        nextSpec: {
          heightCm: 168,
          weightKg: 58,
          bodyShape: 'standard_balanced',
          bodyFatPct: 23.0,
          chestCm: 88,
          waistCm: 65,
          hipCm: 94,
          headCm: 55.5,
          age: 32,
          ageGroup: '30s',
          personalColor: 'winter_cool',
          skinToneHex: '#DFBA9B',
          skinUndertoneLab: { L: 74, a: 6, b: 12 },
        },
        user: baseUser,
        bodySpec: { bodyShape: 'pear' },
        resolvedGender: 'female',
        shouldMarkConfirmed: false,
        handedness: 'left',
      }),
      {
        body_fat_pct: 23,
        waist_cm: 65,
        age: 32,
        personal_color: 'winter_cool',
        skin_undertone_lab: { L: 74, a: 6, b: 12 },
        handedness: 'left',
      }
    );

    // App.jsx handleApplySkinProfile builds patch via resolveProfileBodySavePatch and skips empty requests.
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
    const skinStart = appSrc.indexOf('const handleApplySkinProfile = useCallback(');
    const bodyStart = appSrc.indexOf('const handleUpdateBodySpec = useCallback(');
    assert.ok(skinStart > 0 && bodyStart > skinStart);
    const skinFn = appSrc.slice(skinStart, bodyStart);
    assert.match(skinFn, /resolveProfileBodySavePatch\(/);
    assert.match(skinFn, /canWriteAccountProfile && Object\.keys\(profilePatch\)\.length > 0/);
  });
});

describe('AU4-A: direct sign-out ref, no-ref retry via /auth/me, and stale-ref race', () => {
  let local: Storage;
  let session: Storage;
  let prevLocal: PropertyDescriptor | undefined;
  let prevSession: PropertyDescriptor | undefined;
  let prevWindow: PropertyDescriptor | undefined;
  let prevNavigator: PropertyDescriptor | undefined;
  let prevFetch: typeof globalThis.fetch;

  beforeEach(() => {
    local = createMemoryStorage();
    session = createMemoryStorage();
    prevLocal = setGlobal('localStorage', local);
    prevSession = setGlobal('sessionStorage', session);
    prevWindow = setGlobal('window', {
      localStorage: local,
      sessionStorage: session,
      location: { hostname: '', search: '', pathname: '/app', reload() {} },
      history: { replaceState() {} },
      addEventListener() {},
      removeEventListener() {},
    });
    prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    prevFetch = globalThis.fetch;
    setCurrentSessionRef(null);
    clearPendingLogoutMark();
    setSampleDemoMode(false);
  });

  afterEach(() => {
    setCurrentSessionRef(null);
    clearPendingLogoutMark();
    setStoredToken(null);
    setSampleDemoMode(false);
    globalThis.fetch = prevFetch;
    restoreGlobal('navigator', prevNavigator);
    restoreGlobal('window', prevWindow);
    restoreGlobal('sessionStorage', prevSession);
    restoreGlobal('localStorage', prevLocal);
  });

  it('sends the live sessionRef on direct handleLogout and asks who is signed in first when no ref exists', async () => {
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
    const start = appSrc.indexOf('const closeMemberSheets = useCallback(');
    const end = appSrc.indexOf('const handleAccountDeleted =');
    assert.ok(start > 0 && end > start);
    const snippet = `${appSrc.slice(start, end)}handleLogout`;
    const noop = () => {};

    const runDirectLogout = async (initialRef: string | null) => {
      setCurrentSessionRef(initialRef);
      const events: string[] = [];
      let sentInit: { method?: string; body?: string } | undefined;
      const handleLogout = vm.runInNewContext(snippet, {
        useCallback: (fn: unknown) => fn,
        activeUserRef: { current: { id: 42, isSampleDemo: false } },
        authClaimSeqRef: { current: 0 },
        pendingPurgeResetRef: { current: false },
        normalizeDeviceMemberId,
        finishManualSignOutLooks: async () => ({ status: 'deleted', ok: true, deleted: 0, kept: false, closed: true }),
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
        getCurrentSessionRef: () => {
          const ref = getCurrentSessionRef();
          events.push(`readRef:${String(ref)}`);
          return ref;
        },
        setPendingLogoutMark: (id: unknown) => {
          events.push(`mark:${String(id)}`);
          return setPendingLogoutMark(id as string | number);
        },
        clearPendingLogoutMark,
        getPendingLogoutMark,
        waitWithTimeout,
        retryPendingLogout: async () => {
          events.push('retry');
          clearPendingLogoutMark();
          return true;
        },
        user: { id: 42, isSampleDemo: false },
        isSiteDemoUser: () => false,
        unregisterPushOnLogout: async () => ({
          attempted: false,
          serverDeleted: false,
          browserUnsubscribed: false,
          timedOut: false,
        }),
        getConfiguredApiBaseUrl: () => '/api',
        getStoredToken: () => 'tok_42',
        isStaticStandaloneWithoutApi: () => false,
        langRef: { current: 'ko' },
        tx,
        showToast: noop,
        apiFetch: async (_url: string, init?: { method?: string; body?: string }) => {
          sentInit = init;
          events.push('logout');
          return { ok: true };
        },
        setStoredToken: noop,
        setCookieSessionActive: noop,
        setSampleDemoMode: noop,
        setUser: noop,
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
        setShowAuthScreen: noop,
        isEmbedMode: false,
        window: { history: { replaceState: noop } },
        buildAppLoginPath: () => '/app/login',
        appBasePath: '/app',
      }) as () => Promise<void>;
      await handleLogout();
      return { events, sentInit };
    };

    const withRef = await runDirectLogout('ref_live_1234');
    assert.ok(withRef.events.indexOf('readRef:ref_live_1234') < withRef.events.indexOf('mark:42'));
    assert.deepEqual(JSON.parse(withRef.sentInit?.body || '{}'), { sessionRef: 'ref_live_1234' });

    const withoutRef = await runDirectLogout(null);
    // Without a ref no bare sign-out request leaves; the retry path names the session first.
    assert.equal(withoutRef.sentInit, undefined);
    assert.ok(withoutRef.events.includes('retry'));
    assert.equal(withoutRef.events.includes('logout'), false);
  });

  it('probes /auth/me for a mark without ref and never ends an unnamed or other member session', async () => {
    const runProbe = async (
      setupMark: () => void,
      meImpl: () => Promise<Response>
    ) => {
      clearPendingLogoutMark();
      setupMark();
      let logoutCalls = 0;
      let logoutBody: string | undefined;
      globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url).endsWith('/auth/me')) return meImpl();
        logoutCalls += 1;
        logoutBody = typeof init?.body === 'string' ? init.body : undefined;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;
      const cleared = await retryPendingLogout();
      return { cleared, logoutCalls, logoutBody, mark: getPendingLogoutMark() };
    };

    const res401 = await runProbe(
      () => setPendingLogoutMark(42),
      async () =>
        new Response(JSON.stringify({ error: 'unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    assert.equal(res401.cleared, true);
    assert.equal(res401.logoutCalls, 0);
    assert.equal(res401.mark, null);

    const otherMember = await runProbe(
      () => setPendingLogoutMark(42),
      async () =>
        new Response(JSON.stringify({ user: { id: 99 }, sessionRef: 'ref_99' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    assert.equal(otherMember.cleared, true);
    assert.equal(otherMember.logoutCalls, 0);
    assert.equal(otherMember.mark, null);

    const sameNoRef = await runProbe(
      () => setPendingLogoutMark(42),
      async () =>
        new Response(JSON.stringify({ user: { id: 42 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    assert.equal(sameNoRef.cleared, false);
    assert.equal(sameNoRef.logoutCalls, 0);
    assert.equal(sameNoRef.mark?.memberId, '42');

    const sameWithRef = await runProbe(
      () => setPendingLogoutMark(42),
      async () =>
        new Response(JSON.stringify({ user: { id: 42 }, sessionRef: 'ref_42_named', sessionAgeSec: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    assert.equal(sameWithRef.cleared, true);
    assert.equal(sameWithRef.logoutCalls, 1);
    assert.deepEqual(JSON.parse(sameWithRef.logoutBody || '{}'), { sessionRef: 'ref_42_named' });
    assert.equal(sameWithRef.mark, null);

    // The same member's session that began after the sign-out stays signed in, and so does one of unknown age.
    for (const age of [{ sessionAgeSec: 1 }, {}]) {
      const newer = await runProbe(
        () => {
          setPendingLogoutMark(42);
          const stored = JSON.parse(local.getItem(PENDING_LOGOUT_KEY) || '{}');
          local.setItem(PENDING_LOGOUT_KEY, JSON.stringify({ ...stored, at: Date.now() - 60_000 }));
        },
        async () =>
          new Response(JSON.stringify({ user: { id: 42 }, sessionRef: 'ref_42_new', ...age }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
      );
      assert.equal(newer.cleared, false);
      assert.equal(newer.logoutCalls, 0);
      assert.equal(newer.mark?.memberId, '42');
    }

    // A clock set back after the sign-out proves nothing about the session's age.
    const clockBack = await runProbe(
      () => {
        setPendingLogoutMark(42);
        const stored = JSON.parse(local.getItem(PENDING_LOGOUT_KEY) || '{}');
        local.setItem(PENDING_LOGOUT_KEY, JSON.stringify({ ...stored, at: Date.now() + 3_600_000 }));
      },
      async () =>
        new Response(
          JSON.stringify({ user: { id: 42 }, sessionRef: 'ref_42_new', sessionAgeSec: 3 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    );
    assert.equal(clockBack.cleared, false);
    assert.equal(clockBack.logoutCalls, 0);

    // A sign-in that removed the mark while the question was on its way is not undone.
    const signedInMeanwhile = await runProbe(
      () => setPendingLogoutMark(42),
      async () => {
        clearPendingLogoutMark();
        return new Response(
          JSON.stringify({ user: { id: 42 }, sessionRef: 'ref_42_new', sessionAgeSec: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    );
    assert.equal(signedInMeanwhile.cleared, true);
    assert.equal(signedInMeanwhile.logoutCalls, 0);

    // Storage that refuses reads and writes: the mark is held in memory for this tab.
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    const readable = globalThis.localStorage;
    setGlobal('localStorage', { ...readable, getItem: refuse, setItem: refuse, removeItem: refuse });
    setPendingLogoutMark(42);
    assert.equal(getPendingLogoutMark()?.memberId, '42');
    clearPendingLogoutMark();
    assert.equal(getPendingLogoutMark(), null);
    setGlobal('localStorage', readable);

    const offline = await runProbe(
      () => setPendingLogoutMark(42),
      async () => {
        throw new TypeError('offline');
      }
    );
    assert.equal(offline.cleared, false);
    assert.equal(offline.logoutCalls, 0);
    assert.equal(offline.mark?.memberId, '42');

    const corruptMark = await runProbe(
      () => local.setItem(PENDING_LOGOUT_KEY, '{broken'),
      async () =>
        new Response(JSON.stringify({ user: { id: 42 }, sessionRef: 'ref_42' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    assert.equal(corruptMark.cleared, false);
    assert.equal(corruptMark.logoutCalls, 0);
  });

  it('keeps the old mark ref on the 5s timeout path without navigator.locks and never re-reads currentSessionRef', async () => {
    setGlobal('navigator', { onLine: true });
    setCurrentSessionRef('ref_old_session');
    setPendingLogoutMark(42);

    const realSetTimeout = globalThis.setTimeout;
    let endWait!: () => void;
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 5_000) {
        endWait = fn;
        return realSetTimeout(() => {}, 0);
      }
      return realSetTimeout(fn, ms, ...rest);
    }) as typeof setTimeout;

    let releaseLogout!: (res: Response) => void;
    let logoutBody: string | undefined;
    let notifyLogoutStarted!: () => void;
    const logoutStarted = new Promise<void>((resolve) => {
      notifyLogoutStarted = resolve;
    });

    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith('/auth/logout')) {
        logoutBody = typeof init?.body === 'string' ? init.body : undefined;
        notifyLogoutStarted();
        return new Promise<Response>((resolve) => {
          releaseLogout = resolve;
        });
      }
      return new Response(
        JSON.stringify({ ok: true, token: 'tok_new_42', sessionRef: 'ref_new_session', user: { id: 42 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const retryPromise = retryPendingLogout();
    await logoutStarted;
    const loginPromise = apiFetch('/auth/login', { method: 'POST', body: '{}' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    globalThis.setTimeout = realSetTimeout;
    endWait();
    await loginPromise;
    assert.equal(getCurrentSessionRef(), 'ref_new_session');
    assert.deepEqual(JSON.parse(logoutBody || '{}'), { sessionRef: 'ref_old_session' });

    releaseLogout(
      new Response(JSON.stringify({ ok: true, skipped: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    assert.equal(await retryPromise, true);
    assert.equal(getCurrentSessionRef(), 'ref_new_session');
  });
});

describe('AU4-B: editedFields-only patches, default skipping, and server user sync after save', () => {
  it('sends only editedFields when provided (including measured defaults) and skips defaults for empty user otherwise', () => {
    const emptyUser = {
      gender: null,
      heightCm: null,
      weightKg: null,
      bodyShape: null,
      personalColor: null,
      skinToneHex: null,
      ageGroup: null,
      handedness: null,
    };

    // Empty editedFields sends nothing even when defaults or non-defaults sit on screen.
    assert.deepEqual(
      resolveProfileBodySavePatch({
        nextSpec: {
          heightCm: 170,
          weightKg: 62,
          bodyShape: 'muscular',
          personalColor: 'winter_cool',
          skinToneHex: '#8E5C40',
        },
        user: emptyUser,
        resolvedGender: 'female',
        shouldMarkConfirmed: true,
        handedness: 'left',
        editedFields: [],
      }),
      {}
    );

    // Explicitly edited fields (e.g. photo-measured values) are sent even if equal to app defaults.
    assert.deepEqual(
      resolveProfileBodySavePatch({
        nextSpec: {
          heightCm: 170,
          weightKg: 62,
          bodyShape: 'standard_balanced',
          personalColor: 'autumn_warm',
          skinToneHex: '#DFBA9B',
        },
        user: emptyUser,
        resolvedGender: 'female',
        shouldMarkConfirmed: true,
        handedness: 'right',
        editedFields: ['personal_color', 'skin_tone_hex'],
      }),
      {
        personal_color: 'autumn_warm',
        skin_tone_hex: '#DFBA9B',
      }
    );

    // Without editedFields, empty user fields matching app defaults are skipped; non-defaults are sent.
    assert.deepEqual(
      resolveProfileBodySavePatch({
        nextSpec: {
          heightCm: 170,
          weightKg: 62,
          bodyShape: 'standard_balanced',
          personalColor: 'autumn_warm',
          skinToneHex: '#DFBA9B',
          ageGroup: 'unspecified',
        },
        user: emptyUser,
        handedness: 'right',
      }),
      {}
    );
    assert.deepEqual(
      resolveProfileBodySavePatch({
        nextSpec: {
          heightCm: 170,
          weightKg: 62,
          bodyShape: 'standard_balanced',
          personalColor: 'winter_cool',
          skinToneHex: '#DFBA9B',
        },
        user: emptyUser,
        handedness: 'left',
      }),
      {
        personal_color: 'winter_cool',
        handedness: 'left',
      }
    );

    const modalSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/SkinToneAnalysisModal.jsx'),
      'utf8'
    );
    assert.match(modalSrc, /markFieldsEdited\(\['skin_tone_hex', 'personal_color'\]\)/);
    assert.match(modalSrc, /editedFieldsSet\.has\('gender'\) && cleanedSpec\.framePreset === 'feminine'/);
    assert.match(modalSrc, /if \(!isSiteDemo && editedFieldsSet\.has\('handedness'\)\)/);
    assert.match(modalSrc, /editedFields,/);

    const controlsSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/AvatarStudioControls.jsx'),
      'utf8'
    );
    assert.match(controlsSrc, /onMarkEdited\?\.\(\['gender'\]\)/);
    assert.match(controlsSrc, /onMarkEdited\?\.\(\['body_shape'\]\)/);
    assert.match(controlsSrc, /onMarkEdited\?\.\(\['handedness'\]\)/);
  });

  it('applies all returned server user fields locally while keeping empty server fields unconfirmed', () => {
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
    const start = appSrc.indexOf('function mergeServerUserIntoSkinInput(');
    const end = appSrc.indexOf('export default function App()');
    assert.ok(start > 0 && end > start);
    const helpers = vm.runInNewContext(
      `${appSrc.slice(start, end)}\n({ mergeServerUserIntoSkinInput, mergeServerUserIntoBodyInput })`
    ) as {
      mergeServerUserIntoSkinInput: (
        baseSkin: Record<string, unknown>,
        serverUser: Record<string, unknown> | null,
        fallbackGender: string | null,
        fallbackConfirmed: boolean
      ) => Record<string, unknown>;
      mergeServerUserIntoBodyInput: (
        baseBody: Record<string, unknown>,
        serverUser: Record<string, unknown> | null,
        fallbackGender: string | null,
        fallbackConfirmed: boolean
      ) => { input: Record<string, unknown>; hasConfirmedGender: boolean };
    };

    // Another device changed skinToneHex, personalColor, heightCm, weightKg, and bodyShape.
    const skinOut = helpers.mergeServerUserIntoSkinInput(
      {
        skinToneHex: '#DFBA9B',
        personalColor: 'autumn_warm',
        mstLevel: 4,
        mstUndertone: 'warm',
        mstCode: 'MST 4',
        presetKey: 'autumn_beige',
        subTypeLabelKo: '가을 웜 뮤트',
        portraitDataUrl: 'data:image/jpeg;base64,LOCAL',
      },
      {
        skinToneHex: '#8E5C40',
        personalColor: 'winter_cool',
        personalColorLabelKo: '겨울 쿨톤',
        gender: 'female',
        genderLocked: true,
      },
      'male',
      false
    );
    assert.equal(skinOut.skinToneHex, '#8E5C40');
    assert.equal(skinOut.personalColor, 'winter_cool');
    assert.equal(skinOut.personalColorLabelKo, '겨울 쿨톤');
    assert.equal(skinOut.gender, 'female');
    assert.equal(skinOut.genderConfirmed, true);
    assert.equal(skinOut.portraitDataUrl, 'data:image/jpeg;base64,LOCAL');
    assert.equal('mstLevel' in skinOut, false);
    assert.equal('presetKey' in skinOut, false);

    const bodyOut = helpers.mergeServerUserIntoBodyInput(
      { heightCm: 170, weightKg: 62, bodyShape: 'standard_balanced' },
      {
        heightCm: 182,
        weightKg: 76,
        bodyShape: 'muscular',
        bodyShapeCustom: true,
        bodyFatPct: 16.5,
        inbodyType: { key: 'athletic' },
        gender: 'male',
        genderLocked: true,
      },
      'female',
      false
    );
    assert.equal(bodyOut.input.heightCm, 182);
    assert.equal(bodyOut.input.weightKg, 76);
    assert.equal(bodyOut.input.bodyShape, 'muscular');
    assert.equal(bodyOut.input.bodyFatPct, 16.5);
    assert.equal(bodyOut.input.inbodyType, 'athletic');
    assert.equal(bodyOut.input.gender, 'male');
    assert.equal(bodyOut.input.genderConfirmed, true);
    assert.equal(bodyOut.hasConfirmedGender, true);

    // Server empty fields keep screen values, with gender marked not confirmed and default bodyShape ignored.
    const emptyBodyOut = helpers.mergeServerUserIntoBodyInput(
      { heightCm: 165, weightKg: 55, bodyShape: 'slim' },
      {
        heightCm: null,
        weightKg: null,
        bodyShape: 'standard_balanced',
        bodyShapeCustom: false,
        gender: null,
      },
      'female',
      true
    );
    assert.equal(emptyBodyOut.input.heightCm, 165);
    assert.equal(emptyBodyOut.input.weightKg, 55);
    assert.equal(emptyBodyOut.input.bodyShape, 'slim');
    assert.equal(emptyBodyOut.input.gender, 'female');
    assert.equal(emptyBodyOut.input.genderConfirmed, false);
    assert.equal(emptyBodyOut.hasConfirmedGender, false);
  });
});
