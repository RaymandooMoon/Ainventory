import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  getCurrentDeviceMemberId,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import { describe, it } from 'node:test';
import {
  AVATAR_ARCHETYPE_OPTIONS,
  avatarSpecToLegacyBodySpec,
  getAvatarSpecSnapshot,
  normalizeArchetypePreset,
  normalizeFramePreset,
  resetAvatarSpecMemorySnapshot,
  resolveProfileBodySavePatch,
  sanitizeAvatarSpec,
  setAvatarSpec,
  validateHeightCmInput,
} from '../../src/services/avatarSpecStore.ts';
import { findClosestMstFromHex, getMstSwatch } from '../../src/services/monkSkinTone.ts';
import { normalizeBodyShape } from '../../src/services/parametricAvatar3D.ts';
import {
  runProfileStudioSave,
  saveServerHandednessConfig,
} from '../../src/services/profileConfigService.ts';
import {
  SEASON_BEST_SWATCHES,
  normalizeSeasonKey,
} from '../../src/services/skinProfileStore.ts';
import {
  apiFetch,
  getStoredToken,
  isSiteDemoUser,
  isStaticStandaloneWithoutApi,
  setCookieSessionActive,
  setSampleDemoMode,
  setStoredToken,
} from '../../src/utils/api.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('SkinToneAnalysisModal demo preview, partial save recovery, and sample photo copy', () => {
  it('skips saveServerHandednessConfig and local persistence for site demo accounts', () => {
    const src = readText('src/components/SkinToneAnalysisModal.jsx');
    const commitStart = src.indexOf('const commitAvatarStudioChanges = async');
    const commitEnd = src.indexOf('const activeSeasonMeta =', commitStart);
    assert.ok(commitStart >= 0 && commitEnd > commitStart);
    const body = src.slice(commitStart, commitEnd);

    assert.match(body, /const isSiteDemo = isSiteDemoUser\(user\);/);
    assert.match(
      body,
      /if \(!isSiteDemo && editedFieldsSet\.has\('handedness'\)\) \{\s*saveSteps\.push\(\{\s*key: 'handedness',\s*run: \(\) => saveServerHandednessConfig\(cleanedSpec\.dominantHand, \{ skipQueue: true \}\),\s*\}\);\s*\}/
    );
    assert.match(
      body,
      /setAvatarSpec\(finalSpec, \{ throwOnStorageError: !isSiteDemo, persist: !isSiteDemo \}\);/
    );
    assert.match(body, /setAvatarSpec\(reconciledSpec, \{ persist: !isSiteDemo \}\);/);
  });

  it('tracks completed save steps, reconciles avatar spec, and reports unsaved parts without claiming a restore', () => {
    const src = readText('src/components/SkinToneAnalysisModal.jsx');
    const commitStart = src.indexOf('const commitAvatarStudioChanges = async');
    const commitEnd = src.indexOf('const activeSeasonMeta =', commitStart);
    assert.ok(commitStart >= 0 && commitEnd > commitStart);
    const body = src.slice(commitStart, commitEnd);

    const svcSrc = readText('src/services/profileConfigService.ts');
    const runStart = svcSrc.indexOf('export async function runProfileStudioSave(');
    assert.ok(runStart > 0);
    const runBody = svcSrc.slice(runStart);

    assert.match(body, /await runProfileStudioSave\(\{/);
    assert.match(runBody, /const savedStepKeys: ProfileStudioSaveStepKey\[\] = \[\];/);
    assert.match(runBody, /savedStepKeys\.push\(step\.key\);/);
    assert.match(body, /savedSet\.has\('handedness'\)/);
    assert.match(body, /savedSet\.has\('body'\)/);
    assert.match(body, /savedSet\.has\('skin'\)/);
    assert.match(body, /if \(savedSet\.has\('skin'\)\) \{\s*setStoredVtonStylePreference\(resolvedStyleToSave\);\s*\}/);
    assert.match(body, /if \(savedStepKeys\.length > 0\)/);
    assert.match(body, /일부 설정만 저장됐어요/);
    assert.match(body, /Only Part of Your Settings Was Saved/);
    assert.match(body, /저장됐지만/);
    assert.match(body, /계정에 저장하지 못했어요\. 다시 시도해 주세요\./);
    assert.match(body, /Not saved to your account:/);
    assert.doesNotMatch(body, /되돌렸어요/);
    assert.doesNotMatch(body, /restored/i);
  });

  it('ignores late memorized face loads after deleting the photo or picking a new file', () => {
    const src = readText('src/components/SkinToneAnalysisModal.jsx');

    assert.match(src, /const faceHydrationSeqRef = useRef\(0\);/);

    const hydrationStart = src.indexOf('loadMemorizedFaceIdentity()');
    const hydrationEnd = src.indexOf('setSourceImageUrl((prev) => prev || memory.sourceImageDataUrl);', hydrationStart);
    assert.ok(hydrationStart > 0 && hydrationEnd > hydrationStart);
    const hydrationEffect = src.slice(Math.max(0, hydrationStart - 200), hydrationEnd);
    assert.match(hydrationEffect, /const hydrationSeq = faceHydrationSeqRef\.current;/);
    assert.match(hydrationEffect, /faceHydrationSeqRef\.current !== hydrationSeq/);

    const fileStart = src.indexOf('const handleFileChange = (e) => {');
    const fileEnd = src.indexOf('const handleOpenGallery = () => {', fileStart);
    assert.ok(fileStart > 0 && fileEnd > fileStart);
    assert.match(src.slice(fileStart, fileEnd), /faceHydrationSeqRef\.current \+= 1;/);

    const resetStart = src.indexOf('const handleResetFacePhoto = () => {');
    const resetEnd = src.indexOf('const handleOpenFaceCorrection = () => {', resetStart);
    assert.ok(resetStart > 0 && resetEnd > resetStart);
    assert.match(src.slice(resetStart, resetEnd), /faceHydrationSeqRef\.current \+= 1;/);
  });

  it('labels sample portraits as preview-only without storage and never persists them as the member photo', () => {
    const src = readText('src/components/SkinToneAnalysisModal.jsx');

    assert.match(src, /const isSamplePreviewOnly = isSampleSource && !candidateFaceUrl;/);
    assert.match(src, /const hasOwnFacePhoto = isFacePhotoActive && !isSamplePreviewOnly;/);
    assert.match(
      src,
      /const persistedFacePhotoUrl = isSamplePreviewOnly \? null : draftSpec\.appearance\.facePhotoUrl;/
    );
    assert.match(src, /facePhotoUrl: persistedFacePhotoUrl,/);
    assert.match(src, /hasFacePhoto: hasOwnFacePhoto,/);
    assert.match(src, /data-user-face-active=\{hasOwnFacePhoto \? 'true' : 'false'\}/);
    assert.match(src, /샘플 사진으로 미리 보는 중/);
    assert.match(src, /Previewing With Sample Photo/);
    assert.match(src, /샘플 이미지를 사용 중이며 아무것도 저장되지 않아요/);
    assert.match(src, /Using a sample picture and nothing is stored/);
    assert.match(src, /샘플 미리보기 · 저장 안 됨/);
    assert.match(src, /Sample Preview · Not Stored/);
  });

  it('refuses offline and standalone fallback replies for profile writes; without an account a profile save asks to sign in', async () => {
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const store = new Map<string, string>();
    const memoryStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    };
    Object.defineProperty(globalThis, 'localStorage', {
      value: memoryStorage,
      configurable: true,
      writable: true,
    });
    const setOnline = (onLine: boolean) => {
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine },
        configurable: true,
        writable: true,
      });
    };

    try {
      // Signed-in bearer session: offline and unreachable backend must reject.
      setStoredToken('member-token-123');
      setOnline(false);
      Object.defineProperty(globalThis, 'fetch', {
        value: async () => {
          throw new TypeError('network down');
        },
        configurable: true,
        writable: true,
      });
      await assert.rejects(() =>
        apiFetch('/auth/profile', {
          method: 'POST',
          body: JSON.stringify({ personal_color: 'spring_warm', skin_tone_hex: '#F4D5BD' }),
        })
      );
      await assert.rejects(() => saveServerHandednessConfig('left'));

      setOnline(true);
      await assert.rejects(() =>
        apiFetch('/auth/profile', {
          method: 'POST',
          body: JSON.stringify({ personal_color: 'spring_warm', skin_tone_hex: '#F4D5BD' }),
        })
      );
      await assert.rejects(() => saveServerHandednessConfig('left'));

      // Signed-in cookie session (no bearer token) must also reject fallback.
      setStoredToken(null);
      setCookieSessionActive(true, 42);
      await assert.rejects(() =>
        apiFetch('/auth/profile', {
          method: 'POST',
          body: JSON.stringify({ height_cm: 180, weight_kg: 72 }),
        })
      );
      await assert.rejects(() =>
        apiFetch('/profile/config', {
          method: 'PUT',
          body: JSON.stringify({ handedness: 'left' }),
        })
      );

      // Real 200 JSON server reply succeeds for signed-in member.
      setCurrentDeviceMemberId(42);
      Object.defineProperty(globalThis, 'fetch', {
        value: async (input: string | URL | Request) => {
          const url = String(input);
          const payload = url.endsWith('/profile/config')
            ? { ok: true, config: { handedness: 'left', userId: 42, hasStoredRecord: true } }
            : { ok: true, user: { id: 42, personalColor: 'spring_warm' } };
          return new Response(JSON.stringify(payload), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
        configurable: true,
        writable: true,
      });
      const liveProfile = await apiFetch<{ user?: { id?: number } }>('/auth/profile', {
        method: 'POST',
        body: JSON.stringify({ personal_color: 'spring_warm', skin_tone_hex: '#F4D5BD' }),
      });
      assert.equal(liveProfile.user?.id, 42);
      const liveCfg = await saveServerHandednessConfig('left');
      assert.equal(liveCfg.handedness, 'left');

      // Signed out: device settings stay on the device, a profile save asks to sign in.
      setCurrentDeviceMemberId(null);
      setCookieSessionActive(false);
      setSampleDemoMode(false);
      Object.defineProperty(globalThis, 'fetch', {
        value: async () => {
          throw new TypeError('network down');
        },
        configurable: true,
        writable: true,
      });
      await assert.rejects(
        () =>
          apiFetch('/auth/profile', {
            method: 'POST',
            body: JSON.stringify({ personal_color: 'summer_cool', skin_tone_hex: '#EAC9C8' }),
          }),
        (err: unknown) => (err as { status?: number }).status === 401,
        'Nobody is signed in, so there is no profile to save to'
      );
      const signedOutCfg = await apiFetch<{ ok?: boolean; config?: { handedness?: string } }>(
        '/profile/config',
        {
          method: 'PUT',
          body: JSON.stringify({ handedness: 'left' }),
        }
      );
      assert.equal(signedOutCfg.config?.handedness, 'left');

      setSampleDemoMode(true);
      await assert.rejects(
        () =>
          apiFetch('/auth/profile', {
            method: 'POST',
            body: JSON.stringify({ personal_color: 'winter_cool', skin_tone_hex: '#D8B6B4' }),
          }),
        (err: unknown) => (err as { status?: number }).status === 401,
        'The sample closet has no account to save a profile to'
      );
    } finally {
      setCurrentDeviceMemberId(null);
      setSampleDemoMode(false);
      setCookieSessionActive(false);
      setStoredToken(null);
      if (prevStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevStorage);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
      if (prevNavigator) {
        Object.defineProperty(globalThis, 'navigator', prevNavigator);
      } else {
        Reflect.deleteProperty(globalThis, 'navigator');
      }
      if (prevFetch) {
        Object.defineProperty(globalThis, 'fetch', prevFetch);
      } else {
        Reflect.deleteProperty(globalThis, 'fetch');
      }
    }
  });

  it('waits for server confirmation before mutating App profile state and guards late saves by save id', () => {
    const appSrc = readText('src/App.jsx');

    const skinStart = appSrc.indexOf('const handleApplySkinProfile = useCallback(');
    const bodyStart = appSrc.indexOf('const handleUpdateBodySpec = useCallback(', skinStart);
    const bodyEnd = appSrc.indexOf('const isAdminAccount =', bodyStart);
    assert.ok(skinStart > 0 && bodyStart > skinStart && bodyEnd > bodyStart);

    const skinBlock = appSrc.slice(skinStart, bodyStart);
    const bodyBlock = appSrc.slice(bodyStart, bodyEnd);

    for (const block of [skinBlock, bodyBlock]) {
      const fetchIdx = block.indexOf("await apiFetch('/auth/profile'");
      assert.ok(fetchIdx > 0);
      assert.ok(fetchIdx < block.indexOf('saveStoredSkinProfile('));
      assert.ok(fetchIdx < block.indexOf('saveStoredBodySpec('));
      assert.ok(fetchIdx < block.indexOf('setSkinProfile('));
      assert.ok(fetchIdx < block.indexOf('setBodySpec('));
      assert.ok(fetchIdx < block.indexOf('setUser('));
      assert.match(block, /profileRes\.offlineQueued/);
      assert.match(block, /profileRes\._fromOfflineCache/);
      assert.match(block, /!profileRes\.user/);
      assert.match(block, /const isCurrentSave =/);
      assert.ok(block.indexOf('!isCurrentSave()', fetchIdx) > fetchIdx);
    }

    const modalSrc = readText('src/components/SkinToneAnalysisModal.jsx');
    const svcSrc = readText('src/services/profileConfigService.ts');
    assert.match(modalSrc, /let nextProfileSaveId = 0;/);
    assert.match(modalSrc, /const activeSaveIdRef = useRef\(0\);/);
    assert.match(
      modalSrc,
      /if \(!open\) \{\s*sheetSessionRef\.current \+= 1;\s*activeSaveIdRef\.current = 0;\s*\}/
    );
    assert.match(modalSrc, /const saveId = \+\+nextProfileSaveId;/);
    assert.match(
      modalSrc,
      /const isUiActive = \(\) =>\s*sheetMountedRef\.current &&\s*sheetOpenRef\.current &&\s*sheetSessionRef\.current === capturedSession;/
    );
    assert.match(svcSrc, /export function enqueueMemberProfileSave<T>\(/);

    const runStart = svcSrc.indexOf('export async function runProfileStudioSave(');
    const runCatchStart = svcSrc.indexOf('} catch (err) {', runStart);
    assert.ok(runStart > 0 && runCatchStart > runStart);
    const runCatchBlock = svcSrc.slice(runCatchStart);
    assert.match(
      runCatchBlock,
      /if \(!isOfflineAuthContextSameMember\(authContext\)\) \{\s*return \{ status: 'auth_changed', savedStepKeys \};\s*\}/
    );
    assert.match(runCatchBlock, /if \(isUiActive\(\)\) \{\s*params\.onUiError\?\.\(err, payload\);\s*\}/);

    const commitStart = modalSrc.indexOf('const commitAvatarStudioChanges = async');
    const onUiErrorStart = modalSrc.indexOf('onUiError: (err, { savedStepKeys }) => {', commitStart);
    const onUiFinallyStart = modalSrc.indexOf('onUiFinally: () => {', onUiErrorStart);
    assert.ok(commitStart > 0 && onUiErrorStart > commitStart && onUiFinallyStart > onUiErrorStart);
    const onUiErrorBlock = modalSrc.slice(onUiErrorStart, onUiFinallyStart);
    assert.equal(onUiErrorBlock.includes('setDraftSpec('), false);
    assert.equal(onUiErrorBlock.includes('setHeightInputText('), false);
    assert.equal(onUiErrorBlock.includes('onClose'), false);
  });
});

function withAvatarStorageEnv(run: () => Promise<void>): Promise<void> {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map<string, string>();
  const memoryStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
  resetAvatarSpecMemorySnapshot();
  return run().finally(() => {
    setCurrentDeviceMemberId(null);
    setStoredToken(null);
    setSampleDemoMode(false);
    setCookieSessionActive(false);
    resetAvatarSpecMemorySnapshot();
    if (prevStorage) {
      Object.defineProperty(globalThis, 'localStorage', prevStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
}

function runCommitAvatarStudioChanges(options: {
  primarySource: 'skin' | 'body';
  user: Record<string, unknown>;
  draftSpec: ReturnType<typeof sanitizeAvatarSpec>;
  editedFields: string[];
  skinProfile?: Record<string, unknown>;
  bodySpec?: Record<string, unknown>;
  hasUnsavedPortraitChange?: boolean;
  onApplySkinProfile?: (payload: Record<string, unknown>, opts: Record<string, unknown>) => Promise<unknown>;
  onApplyBodySpec?: (payload: Record<string, unknown>, opts: Record<string, unknown>) => Promise<unknown>;
  saveServerHandednessConfigImpl?: (hand: string) => Promise<unknown>;
}) {
  const src = readText('src/components/SkinToneAnalysisModal.jsx');
  const commitStart = src.indexOf('const commitAvatarStudioChanges = async');
  const commitEnd = src.indexOf('const activeSeasonMeta =', commitStart);
  assert.ok(commitStart >= 0 && commitEnd > commitStart);
  const snippet = `${src.slice(commitStart, commitEnd)}commitAvatarStudioChanges`;
  const isSignedAccount = Boolean(options.user && !options.user.isSampleDemo);
  const accountGender =
    options.user.gender === 'female' || options.user.gender === 'male'
      ? options.user.gender
      : null;
  const fallbackGender =
    options.draftSpec.framePreset === 'feminine'
      ? 'female'
      : options.draftSpec.framePreset === 'masculine'
        ? 'male'
        : accountGender;
  const noop = () => {};

  const commitFn = vm.runInNewContext(snippet, {
    isSignedAccount,
    isSiteDemoUser,
    isStaticStandaloneWithoutApi,
    getStoredToken,
    user: options.user,
    guardUserPermission: () => true,
    savingProfile: false,
    activeSaveIdRef: { current: 0 },
    heightInputText: String(options.draftSpec.anthropometrics.heightCm),
    draftSpec: options.draftSpec,
    validateHeightCmInput,
    lang: 'ko',
    triggerHaptic: noop,
    handleHeightValidationError: noop,
    isSamplePreviewOnly: false,
    sanitizeAvatarSpec,
    normalizeSeasonKey,
    SEASON_BEST_SWATCHES,
    getMstSwatch,
    avatarSpecToLegacyBodySpec,
    fallbackGender,
    editedFieldsRef: { current: new Set(options.editedFields) },
    accountGender,
    confirmedSkinGender: null,
    confirmedBodyGender: null,
    draftSubType: '웜 베이지',
    draftPresetKey: 'autumn_neutral_light',
    skinProfile: options.skinProfile ?? {
      skinToneHex: '#DFBA9B',
      personalColor: 'autumn_warm',
      mstLevel: 4,
      mstUndertone: 'warm',
    },
    bodySpec: options.bodySpec ?? {
      gender: 'male',
      heightCm: 170,
      weightKg: 65,
      bodyShape: 'standard_balanced',
      shoulderScale: 1,
      waistScale: 1,
      hipScale: 1,
    },
    getCurrentDeviceMemberId,
    setProfileErrorModal: noop,
    tx: (_lang: string, ko: string) => ko,
    localizeApiMessage: (m: string) => m,
    ACCOUNT_CHANGED: { error: 'Account changed' },
    nextProfileSaveId: 0,
    sheetSessionRef: { current: 1 },
    sheetMountedRef: { current: true },
    sheetOpenRef: { current: true },
    resolveEffectiveVtonStyleMode: () => 'stylized_isometric',
    draftStylePref: 'stylized_isometric',
    saveServerHandednessConfig: options.saveServerHandednessConfigImpl ?? saveServerHandednessConfig,
    onApplySkinProfile: options.onApplySkinProfile ?? (async () => null),
    onApplyBodySpec: options.onApplyBodySpec ?? (async () => null),
    getAvatarSpecSnapshot,
    normalizeFramePreset,
    normalizeArchetypePreset,
    normalizeBodyShape,
    AVATAR_ARCHETYPE_OPTIONS,
    findClosestMstFromHex,
    hasUnsavedPortraitChange: Boolean(options.hasUnsavedPortraitChange),
    setSavingProfile: noop,
    runProfileStudioSave,
    setAvatarSpec,
    setStoredVtonStylePreference: noop,
    onClose: noop,
  }) as (source: 'skin' | 'body') => Promise<void>;

  return commitFn(options.primarySource);
}

describe('AU5 gender button marking and server-value preservation on save', () => {
  it('marks gender when either model gender button changes the choice and includes gender in patch', () => {
    const src = readText('src/components/SkinToneAnalysisModal.jsx');
    const maleIdx = src.indexOf('data-profile-gender-toggle="male"');
    const femaleIdx = src.indexOf('data-profile-gender-toggle="female"');
    const afterFemaleIdx = src.indexOf('profile-ai-style-hint', femaleIdx);
    assert.ok(maleIdx > 0 && femaleIdx > maleIdx && afterFemaleIdx > femaleIdx);

    const maleBlock = src.slice(maleIdx, femaleIdx);
    const femaleBlock = src.slice(femaleIdx, afterFemaleIdx);
    assert.match(
      maleBlock,
      /if \(fallbackGender !== 'male' \|\| draftSpec\.framePreset !== 'masculine'\) \{\s*markFieldsEdited\(\['gender'\]\);\s*\}/
    );
    assert.match(
      femaleBlock,
      /if \(fallbackGender !== 'female' \|\| draftSpec\.framePreset !== 'feminine'\) \{\s*markFieldsEdited\(\['gender'\]\);\s*\}/
    );

    const withGender = resolveProfileBodySavePatch({
      user: { gender: 'male', genderLocked: false },
      resolvedGender: 'female',
      shouldMarkConfirmed: true,
      editedFields: ['gender'],
    });
    assert.equal(withGender.gender, 'female');

    const withoutGender = resolveProfileBodySavePatch({
      user: { gender: 'male', genderLocked: false },
      resolvedGender: 'female',
      shouldMarkConfirmed: true,
      editedFields: ['weight_kg'],
    });
    assert.equal(withoutGender.gender, undefined);
  });

  it('saves the model gender button edit and preserves values changed by another device', async () => {
    await withAvatarStorageEnv(async () => {
      setStoredToken('member-token-42');
      setCurrentDeviceMemberId(42);
      const initialSpec = sanitizeAvatarSpec({
        version: 2,
        framePreset: 'masculine',
        archetypePreset: 'rectangle',
        dominantHand: 'right',
        anthropometrics: { heightCm: 170, weightKg: 65 },
        appearance: { skinToneHex: '#DFBA9B', personalColor: 'autumn_warm' },
      });
      setAvatarSpec(initialSpec);

      // 1) Gender button edited to female; snapshot is stale while serverUser brings another device's height and skin tone.
      const genderDraft = sanitizeAvatarSpec({
        ...initialSpec,
        framePreset: 'feminine',
        anthropometrics: { ...initialSpec.anthropometrics, chestForm: 'contoured' },
      });
      const capturedBodyPayloads: Array<Record<string, unknown>> = [];
      await runCommitAvatarStudioChanges({
        primarySource: 'skin',
        user: { id: 42, gender: 'male', genderLocked: false, heightCm: 170, weightKg: 65 },
        draftSpec: genderDraft,
        editedFields: ['gender'],
        onApplyBodySpec: async (payload, opts) => {
          capturedBodyPayloads.push(payload);
          assert.ok(Array.isArray(opts.editedFields) && opts.editedFields.includes('gender'));
          return {
            id: 42,
            gender: 'female',
            heightCm: 185,
            weightKg: 65,
            skinToneHex: '#F2DFD3',
            personalColor: 'winter_cool',
          };
        },
        onApplySkinProfile: async () => ({
          id: 42,
          gender: 'female',
          heightCm: 185,
          weightKg: 65,
          skinToneHex: '#F2DFD3',
          personalColor: 'winter_cool',
        }),
      });
      assert.equal(capturedBodyPayloads[0]?.gender, 'female');
      const afterGenderSave = getAvatarSpecSnapshot().spec;
      assert.equal(afterGenderSave.framePreset, 'feminine');
      assert.equal(afterGenderSave.anthropometrics.heightCm, 185);
      assert.equal(afterGenderSave.appearance.skinToneHex, '#F2DFD3');
      assert.equal(afterGenderSave.appearance.personalColor, 'winter_cool');

      // 2) Snapshot already updated by App before commitConfirmed (save step returns undefined).
      setAvatarSpec(
        sanitizeAvatarSpec({
          ...afterGenderSave,
          anthropometrics: { ...afterGenderSave.anthropometrics, heightCm: 190, weightKg: 65 },
          appearance: {
            ...afterGenderSave.appearance,
            skinToneHex: '#C6906F',
            personalColor: 'summer_cool',
          },
        })
      );
      const weightDraft = sanitizeAvatarSpec({
        ...initialSpec,
        anthropometrics: { ...initialSpec.anthropometrics, heightCm: 170, weightKg: 72, weightEdited: true },
        appearance: {
          ...initialSpec.appearance,
          skinToneHex: '#DFBA9B',
          personalColor: 'autumn_warm',
          hairStyle: 'buzz_shaved',
        },
      });
      weightDraft.anthropometrics.shoulderScale = 1.15;
      await runCommitAvatarStudioChanges({
        primarySource: 'body',
        user: { id: 42, gender: 'female', heightCm: 170, weightKg: 65 },
        draftSpec: weightDraft,
        editedFields: ['weight_kg'],
        onApplyBodySpec: async () => undefined,
      });
      const afterSnapshotUpdate = getAvatarSpecSnapshot().spec;
      assert.equal(afterSnapshotUpdate.anthropometrics.weightKg, 72);
      assert.equal(afterSnapshotUpdate.anthropometrics.heightCm, 190);
      assert.equal(afterSnapshotUpdate.appearance.skinToneHex, '#C6906F');
      assert.equal(afterSnapshotUpdate.appearance.personalColor, 'summer_cool');
      // Hair and shoulders are known to this device only, so the draft is saved.
      assert.equal(afterSnapshotUpdate.appearance.hairStyle, 'buzz_shaved');
      assert.equal(afterSnapshotUpdate.anthropometrics.shoulderScale, 1.15);

      // 3) Partial save: body succeeds with another device's skin tone; skin fails -> server skin tone stays.
      const partialDraft = sanitizeAvatarSpec({
        ...initialSpec,
        anthropometrics: { ...initialSpec.anthropometrics, heightCm: 170, weightKg: 74, weightEdited: true },
        appearance: { ...initialSpec.appearance, skinToneHex: '#6F4A34', personalColor: 'autumn_warm' },
      });
      await runCommitAvatarStudioChanges({
        primarySource: 'skin',
        user: { id: 42, gender: 'female', heightCm: 170, weightKg: 65 },
        draftSpec: partialDraft,
        editedFields: ['weight_kg', 'skin_tone_hex', 'personal_color'],
        onApplyBodySpec: async () => ({
          id: 42,
          gender: 'female',
          heightCm: 190,
          weightKg: 74,
          skinToneHex: '#E8C5B0',
          personalColor: 'spring_warm',
        }),
        onApplySkinProfile: async () => {
          throw new Error('skin save failed');
        },
      });
      const afterPartial = getAvatarSpecSnapshot().spec;
      assert.equal(afterPartial.anthropometrics.weightKg, 74);
      assert.equal(afterPartial.anthropometrics.heightCm, 190);
      assert.equal(afterPartial.appearance.skinToneHex, '#E8C5B0');
      assert.equal(afterPartial.appearance.personalColor, 'spring_warm');

      // 3b) The server answered with other values than the edited ones: the server's are kept.
      const differsDraft = sanitizeAvatarSpec({
        ...initialSpec,
        anthropometrics: { ...initialSpec.anthropometrics, heightCm: 181, heightEdited: true },
        appearance: { ...initialSpec.appearance, skinToneHex: '#6F4A34', personalColor: 'autumn_warm' },
      });
      const serverAnswer = {
        id: 42,
        gender: 'female',
        heightCm: 180,
        weightKg: 74,
        skinToneHex: '#C6906F',
        personalColor: 'summer_cool',
      };
      await runCommitAvatarStudioChanges({
        primarySource: 'skin',
        user: { id: 42, gender: 'female', heightCm: 190, weightKg: 74 },
        draftSpec: differsDraft,
        editedFields: ['height_cm', 'skin_tone_hex', 'personal_color'],
        onApplyBodySpec: async () => serverAnswer,
        onApplySkinProfile: async () => serverAnswer,
      });
      const afterDiffers = getAvatarSpecSnapshot().spec;
      assert.equal(afterDiffers.anthropometrics.heightCm, 180);
      assert.equal(afterDiffers.appearance.skinToneHex, '#C6906F');
      assert.equal(afterDiffers.appearance.personalColor, 'summer_cool');

      // 4) Site demo keeps full draft behavior (including local-only fields).
      const demoDraft = sanitizeAvatarSpec({
        ...initialSpec,
        anthropometrics: { ...initialSpec.anthropometrics, shoulderScale: 1.2 },
        appearance: { ...initialSpec.appearance, hairStyle: 'buzz_shaved' },
      });
      await runCommitAvatarStudioChanges({
        primarySource: 'body',
        user: { id: 9, role: 'site_demo', username: 'site_demo', isSiteDemo: true },
        draftSpec: demoDraft,
        editedFields: [],
        onApplyBodySpec: async () => undefined,
      });
      const afterDemo = getAvatarSpecSnapshot().spec;
      assert.equal(afterDemo.anthropometrics.shoulderScale, 1.2);
      assert.equal(afterDemo.appearance.hairStyle, 'buzz_shaved');
    });
  });
});
