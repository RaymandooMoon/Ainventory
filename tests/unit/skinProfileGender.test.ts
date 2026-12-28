import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import {
  DEFAULT_SKIN_PROFILE,
  getConfirmedSkinGender,
  getStoredSkinProfile,
  resolveSkinProfile,
  saveStoredSkinProfile,
} from '../../src/services/skinProfileStore.ts';
import {
  getConfirmedBodyGender,
  getStoredBodySpec,
  saveStoredBodySpec,
} from '../../src/services/parametricAvatar3D.ts';
import {
  bridgeLegacyPropsToAvatarSpec,
  resetAvatarSpecMemorySnapshot,
} from '../../src/services/avatarSpecStore.ts';
import { resolveKnownStudioGender } from '../../src/components/studio/outfitStudioRecommendations.ts';
import { normalizeGenderNeutralProfile } from '../../src/services/vton2d/profile.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SKIN_STORAGE_KEY = 'ainventory_skin_profile_v1';
const BODY_STORAGE_KEY = 'ainventory_body_spec_v1';

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

describe('skin profile and body spec gender confirmation rules', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const storage = new MemoryStorage();

  beforeEach(() => {
    storage.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage },
      configurable: true,
      writable: true,
    });
    resetAvatarSpecMemorySnapshot();
  });

  after(() => {
    if (originalLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalWindowDesc) {
      Object.defineProperty(globalThis, 'window', originalWindowDesc);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    resetAvatarSpecMemorySnapshot();
  });

  it('keeps DEFAULT_SKIN_PROFILE and an empty store free of a male fallback gender', () => {
    assert.equal('gender' in DEFAULT_SKIN_PROFILE, false);
    assert.equal(DEFAULT_SKIN_PROFILE.gender, undefined);

    const loaded = getStoredSkinProfile();
    assert.equal('gender' in loaded, false);
    assert.equal(loaded.gender, undefined);
    assert.equal(loaded.genderConfirmed, undefined);
  });

  it('saves photo-step skin profile without gender and never writes male back on later reads/saves', () => {
    const afterPhoto = saveStoredSkinProfile({
      skinToneHex: '#E6C7BE',
      personalColor: 'summer_cool',
      personalColorLabelKo: '여름 쿨톤',
    });
    assert.equal('gender' in afterPhoto, false);
    assert.equal(afterPhoto.genderConfirmed, undefined);

    const rawAfterPhoto = JSON.parse(storage.getItem(SKIN_STORAGE_KEY) || '{}') as Record<
      string,
      unknown
    >;
    assert.equal('gender' in rawAfterPhoto, false);
    assert.equal('genderConfirmed' in rawAfterPhoto, false);

    const reread = getStoredSkinProfile();
    assert.equal('gender' in reread, false);
    saveStoredSkinProfile({ skinToneHex: '#E9C6A8', personalColor: 'spring_warm' });
    const rawAfterResave = JSON.parse(storage.getItem(SKIN_STORAGE_KEY) || '{}') as Record<
      string,
      unknown
    >;
    assert.equal('gender' in rawAfterResave, false);

    const resolvedNull = resolveSkinProfile(
      { gender: null },
      { ...DEFAULT_SKIN_PROFILE, gender: 'male', genderConfirmed: true }
    );
    assert.equal('gender' in resolvedNull, false);
    assert.equal(resolvedNull.genderConfirmed, undefined);
    const resolvedOther = resolveSkinProfile({ gender: 'unspecified' }, DEFAULT_SKIN_PROFILE);
    assert.equal('gender' in resolvedOther, false);
  });

  it('ignores an old unconfirmed local male without deleting it when the account has no gender', () => {
    storage.setItem(
      SKIN_STORAGE_KEY,
      JSON.stringify({
        skinToneHex: '#DFBA9B',
        personalColor: 'autumn_warm',
        personalColorLabelKo: '가을 웜톤',
        subTypeLabelKo: '가을 웜 뮤트',
        gender: 'male',
        presetKey: 'autumn_beige',
      })
    );
    storage.setItem(
      BODY_STORAGE_KEY,
      JSON.stringify({
        gender: 'male',
        heightCm: 176,
        weightKg: 70,
        bodyShape: 'standard_balanced',
        shoulderScale: 1,
        waistScale: 1,
        hipScale: 1,
      })
    );

    // Updating tone or body spec without confirming keeps old raw male untouched and unconfirmed.
    saveStoredSkinProfile({ skinToneHex: '#D8B6B4' });
    const rawSkin = JSON.parse(storage.getItem(SKIN_STORAGE_KEY) || '{}') as Record<string, unknown>;
    assert.equal(rawSkin.gender, 'male');
    assert.equal(rawSkin.genderConfirmed, undefined);
    assert.equal(getConfirmedSkinGender(getStoredSkinProfile()), undefined);

    saveStoredBodySpec(
      { heightCm: 172, weightKg: 66, gender: 'male' },
      { omitUnconfirmedGender: true }
    );
    const rawBody = JSON.parse(storage.getItem(BODY_STORAGE_KEY) || '{}') as Record<string, unknown>;
    assert.equal(rawBody.gender, 'male');
    assert.equal(rawBody.genderConfirmed, undefined);
    assert.equal(getConfirmedBodyGender(getStoredBodySpec()), undefined);

    const memberNoGender = { id: 101, gender: null, isSampleDemo: false };
    const bridged = bridgeLegacyPropsToAvatarSpec({
      skinProfile: getStoredSkinProfile(),
      bodySpec: getStoredBodySpec(),
      user: memberNoGender,
    });
    assert.equal(bridged.spec.framePreset, 'androgynous');

    const vtonProfile = normalizeGenderNeutralProfile({
      skinProfile: getStoredSkinProfile(),
      bodySpec: getStoredBodySpec(),
      user: memberNoGender,
    });
    assert.equal(vtonProfile.gender, 'unisex');

    // Old unconfirmed female is also ignored for a signed-in member with no server gender.
    const unconfirmedFemale = normalizeGenderNeutralProfile({
      skinProfile: { ...getStoredSkinProfile(), gender: 'female' },
      user: memberNoGender,
    });
    assert.equal(unconfirmedFemale.gender, 'unisex');
  });

  it('uses local gender after confirmation and keeps server gender authoritative for members', () => {
    storage.setItem(
      SKIN_STORAGE_KEY,
      JSON.stringify({
        skinToneHex: '#DFBA9B',
        personalColor: 'autumn_warm',
        personalColorLabelKo: '가을 웜톤',
        subTypeLabelKo: '가을 웜 뮤트',
        gender: 'male',
        presetKey: 'autumn_beige',
      })
    );

    const confirmedMale = saveStoredSkinProfile({ gender: 'male', genderConfirmed: true });
    assert.equal(confirmedMale.gender, 'male');
    assert.equal(confirmedMale.genderConfirmed, true);

    const vtonAfterConfirm = normalizeGenderNeutralProfile({
      skinProfile: getStoredSkinProfile(),
      user: { id: 101, gender: null, isSampleDemo: false } as never,
    });
    assert.equal(vtonAfterConfirm.gender, 'male');

    // Updating skin tone later preserves both gender and genderConfirmed.
    saveStoredSkinProfile({ skinToneHex: '#E6C7BE' });
    assert.equal(getStoredSkinProfile().gender, 'male');
    assert.equal(getStoredSkinProfile().genderConfirmed, true);

    // Server gender remains authoritative even when local storage has an unconfirmed opposite value.
    storage.setItem(
      SKIN_STORAGE_KEY,
      JSON.stringify({
        skinToneHex: '#DFBA9B',
        personalColor: 'autumn_warm',
        personalColorLabelKo: '가을 웜톤',
        subTypeLabelKo: '가을 웜 뮤트',
        gender: 'male',
        presetKey: 'autumn_beige',
      })
    );
    const serverFemaleProfile = normalizeGenderNeutralProfile({
      skinProfile: getStoredSkinProfile(),
      user: { id: 202, gender: 'female', isSampleDemo: false },
    });
    assert.equal(serverFemaleProfile.gender, 'female');

    // Fresh device with omitUnconfirmedGender does not write a default gender to body spec storage.
    storage.clear();
    saveStoredBodySpec({ heightCm: 170, weightKg: 62 }, { omitUnconfirmedGender: true });
    const rawFreshBody = JSON.parse(storage.getItem(BODY_STORAGE_KEY) || '{}') as Record<
      string,
      unknown
    >;
    assert.equal('gender' in rawFreshBody, false);
    assert.equal('genderConfirmed' in rawFreshBody, false);

    // Confirming female on Profile Studio / Step 2 stores genderConfirmed: true.
    const confirmedFemaleSkin = saveStoredSkinProfile({ gender: 'female', genderConfirmed: true });
    assert.equal(confirmedFemaleSkin.gender, 'female');
    assert.equal(confirmedFemaleSkin.genderConfirmed, true);
    const bridgedFemale = bridgeLegacyPropsToAvatarSpec({
      skinProfile: getStoredSkinProfile(),
      user: { id: 101, gender: null, isSampleDemo: false } as never,
    });
    assert.equal(bridgedFemale.spec.framePreset, 'feminine');
  });

  it('keeps guests and sample demo reading unconfirmed gender as before', () => {
    const sampleProfile = normalizeGenderNeutralProfile({
      skinProfile: { ...DEFAULT_SKIN_PROFILE, gender: 'female' },
      user: { gender: null, isSampleDemo: true },
    });
    assert.equal(sampleProfile.gender, 'female');

    const guestProfile = normalizeGenderNeutralProfile({
      skinProfile: { ...DEFAULT_SKIN_PROFILE, gender: 'female' },
    });
    assert.equal(guestProfile.gender, 'female');
  });

  it('marks genderConfirmed only on explicit confirmation and never forces male in profile handlers', () => {
    const wizardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/onboarding/OnboardingWizardModal.tsx'),
      'utf8'
    );
    assert.doesNotMatch(wizardSrc, /\.\.\.\(gender \? \{ gender \} : \{\}\),/);
    assert.match(wizardSrc, /gender: confirmedGender,\s*genderConfirmed: true,/);
    assert.match(wizardSrc, /const savedConfirmedSkin = saveStoredSkinProfile\(/);

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    assert.doesNotMatch(appSrc, /function createCleanSkinProfile\(gender = 'male'\)/);
    assert.doesNotMatch(
      appSrc,
      /const accountGender = accountUser\.gender === 'female' \? 'female' : 'male';/
    );
    assert.match(appSrc, /omitUnconfirmedGender: !accountGender/);
    assert.match(appSrc, /omitUnconfirmedGender: !mergedBody\.hasConfirmedGender/);
    assert.doesNotMatch(
      appSrc,
      /user && !user\.isSampleDemo\s*\?\s*user\.gender === 'female'\s*\?\s*'female'\s*:\s*'male'/
    );

    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/SkinToneAnalysisModal.jsx'),
      'utf8'
    );
    assert.match(modalSrc, /getConfirmedSkinGender\(skinProfile\)/);
    assert.match(modalSrc, /getConfirmedBodyGender\(bodySpec\)/);
    assert.match(modalSrc, /explicitFrameGender \? \{ genderConfirmed: true \} : \{\}/);
    assert.doesNotMatch(
      modalSrc,
      /\(isSignedAccount\s*\?\s*user\?\.gender\s*:\s*bodySpec\?\.gender \|\| skinProfile\?\.gender\) === 'female'/
    );

    const serverProfileSrc = fs.readFileSync(
      path.join(ROOT, 'server/routes/authAccountProfileRoutes.js'),
      'utf8'
    );
    assert.match(serverProfileSrc, /:\s*\(prevRow\.gender \?\? null\),/);
    assert.doesNotMatch(serverProfileSrc, /:\s*prevRow\.gender \|\| 'male',/);

    const requestFiles = [
      'src/services/vton2d/geminiSynthesisFlight.ts',
      'src/services/vton2d/geminiSynthesisRecovery.ts',
      'src/services/vton2d/progressiveSynthesisServer.ts',
      'src/services/vton2d/angleRepair.ts',
    ];
    for (const relPath of requestFiles) {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      assert.doesNotMatch(src, /gender:\s*effectiveProfile\.gender,/, relPath);
      assert.match(
        src,
        /effectiveProfile\.gender === 'male' \|\| effectiveProfile\.gender === 'female'/,
        relPath
      );
    }
  });

  it('picks clothes with a known gender only, never with an old unconfirmed default', () => {
    const member = { id: 7, gender: null, isSampleDemo: false };
    const oldDefault = { gender: 'male' };
    assert.equal(
      resolveKnownStudioGender({ user: member, bodySpec: oldDefault, skinProfile: oldDefault }),
      null
    );
    assert.equal(
      resolveKnownStudioGender({
        user: member,
        bodySpec: oldDefault,
        skinProfile: { gender: 'female', genderConfirmed: true },
      }),
      'female'
    );
    assert.equal(
      resolveKnownStudioGender({
        user: { ...member, gender: 'female' },
        bodySpec: { gender: 'male', genderConfirmed: true },
      }),
      'female'
    );
    assert.equal(resolveKnownStudioGender({ user: null, bodySpec: oldDefault }), 'male');
    assert.equal(resolveKnownStudioGender({ user: null }), null);

    const src = fs.readFileSync(path.join(ROOT, 'src/components/OutfitStudioView.jsx'), 'utf8');
    assert.match(src, /const effectiveGender = resolveKnownStudioGender\(/);
    assert.equal(/gender: effectiveGender,\s*(look1_style|presetKey)/.test(src), false);
    assert.equal(/user\?\.gender \|\| 'male'/.test(src), false);
  });
});
