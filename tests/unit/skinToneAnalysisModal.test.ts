import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';
import { describe, it } from 'node:test';
import { saveServerHandednessConfig } from '../../src/services/profileConfigService.ts';
import {
  apiFetch,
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
