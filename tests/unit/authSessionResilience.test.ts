import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DEVICE_OWNER_STORAGE_KEY } from '../../src/services/deviceOwner.ts';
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
  getOnboardingDraftStorageKey,
  getPendingLogoutMark,
  isConfirmedOnboardingSaveResponse,
  isGoogleSignInAuthResult,
  readOnboardingDraft,
  retryPendingLogout,
  setPendingLogoutMark,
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

  it('stores only memberId and timestamp in localStorage and fails closed on corrupt JSON', () => {
    assert.equal(getPendingLogoutMark(), null);
    setPendingLogoutMark(42);
    const raw = local.getItem(PENDING_LOGOUT_KEY);
    assert.ok(raw);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed).sort(), ['at', 'memberId']);
    assert.equal(parsed.memberId, '42');
    assert.equal(typeof parsed.at, 'number');
    assert.ok((parsed.at as number) > 0);
    assert.deepEqual(getPendingLogoutMark(), { memberId: '42', at: parsed.at });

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

    // Network failure keeps the mark and closes local state without an error toast.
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
    assert.equal(offlineOrder.some((e) => e.startsWith('toast:')), false);
    assert.equal(getPendingLogoutMark()?.memberId, '42');
    assert.equal(local.getItem(PENDING_LOGOUT_KEY)?.includes('Hidden Name'), false);
    assert.equal(local.getItem(PENDING_LOGOUT_KEY)?.includes('tok_secret_42'), false);

    // 2xx clears the mark.
    await runLogout(async () => ({ ok: true }));
    assert.equal(getPendingLogoutMark(), null);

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
