import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import {
  DEFAULT_SKIN_PROFILE,
  getStoredSkinProfile,
  resolveSkinProfile,
  saveStoredSkinProfile,
} from '../../src/services/skinProfileStore.ts';
import {
  bridgeLegacyPropsToAvatarSpec,
  resetAvatarSpecMemorySnapshot,
} from '../../src/services/avatarSpecStore.ts';
import { normalizeGenderNeutralProfile } from '../../src/services/vton2d/profile.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SKIN_STORAGE_KEY = 'ainventory_skin_profile_v1';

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

describe('skin profile gender handling before and after identity confirmation', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new MemoryStorage();

  beforeEach(() => {
    storage.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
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
    resetAvatarSpecMemorySnapshot();
  });

  it('keeps DEFAULT_SKIN_PROFILE and an empty store free of a male fallback gender', () => {
    assert.equal('gender' in DEFAULT_SKIN_PROFILE, false);
    assert.equal(DEFAULT_SKIN_PROFILE.gender, undefined);

    const loaded = getStoredSkinProfile();
    assert.equal('gender' in loaded, false);
    assert.equal(loaded.gender, undefined);
  });

  it('saves photo-step skin profile without gender and never writes male back on later reads/saves', () => {
    const afterPhoto = saveStoredSkinProfile({
      skinToneHex: '#E6C7BE',
      personalColor: 'summer_cool',
      personalColorLabelKo: '여름 쿨톤',
    });
    assert.equal('gender' in afterPhoto, false);
    assert.equal(afterPhoto.gender, undefined);

    const rawAfterPhoto = JSON.parse(storage.getItem(SKIN_STORAGE_KEY) || '{}') as Record<
      string,
      unknown
    >;
    assert.equal('gender' in rawAfterPhoto, false);

    // Re-reading and re-saving without gender (e.g. closing and reopening wizard) stays genderless.
    const reread = getStoredSkinProfile();
    assert.equal('gender' in reread, false);
    saveStoredSkinProfile({ skinToneHex: '#E9C6A8', personalColor: 'spring_warm' });
    const rawAfterResave = JSON.parse(storage.getItem(SKIN_STORAGE_KEY) || '{}') as Record<
      string,
      unknown
    >;
    assert.equal('gender' in rawAfterResave, false);

    // Explicit null or non-binary gender does not fall back to male.
    const resolvedNull = resolveSkinProfile({ gender: null }, { ...DEFAULT_SKIN_PROFILE, gender: 'male' });
    assert.equal('gender' in resolvedNull, false);
    const resolvedOther = resolveSkinProfile({ gender: 'unspecified' }, DEFAULT_SKIN_PROFILE);
    assert.equal('gender' in resolvedOther, false);
  });

  it('stores gender once identity is confirmed and preserves existing stored gender values', () => {
    saveStoredSkinProfile({ skinToneHex: '#E6C7BE', personalColor: 'summer_cool' });
    const confirmed = saveStoredSkinProfile({ gender: 'female' });
    assert.equal(confirmed.gender, 'female');

    const rawConfirmed = JSON.parse(storage.getItem(SKIN_STORAGE_KEY) || '{}') as Record<
      string,
      unknown
    >;
    assert.equal(rawConfirmed.gender, 'female');
    assert.equal(getStoredSkinProfile().gender, 'female');

    // Updating tone without passing gender keeps existing stored female.
    saveStoredSkinProfile({ skinToneHex: '#DFBA9B' });
    assert.equal(getStoredSkinProfile().gender, 'female');

    // Existing stored male also stays untouched when updating tone without gender.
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
    saveStoredSkinProfile({ skinToneHex: '#D8B6B4' });
    assert.equal(getStoredSkinProfile().gender, 'male');
  });

  it('keeps mannequin bridge and fitting profile genderless when account and skin profile have no gender', () => {
    saveStoredSkinProfile({ skinToneHex: '#E6C7BE', personalColor: 'summer_cool' });
    const skin = getStoredSkinProfile();

    const bridged = bridgeLegacyPropsToAvatarSpec({
      skinProfile: skin,
      bodySpec: { gender: 'male', heightCm: 170, weightKg: 60 },
      user: { gender: null, isSampleDemo: false },
    });
    assert.equal(bridged.spec.framePreset, 'androgynous');

    const vtonNoUser = normalizeGenderNeutralProfile({ skinProfile: skin });
    assert.equal(vtonNoUser.gender, 'unisex');

    const vtonUnsetMember = normalizeGenderNeutralProfile({
      skinProfile: skin,
      bodySpec: { gender: 'male', heightCm: 170, weightKg: 60 },
      user: { gender: null, isSampleDemo: false },
    });
    assert.equal(vtonUnsetMember.gender, 'unisex');

    const vtonConfirmedFemale = normalizeGenderNeutralProfile({
      skinProfile: { ...skin, gender: 'female' },
      user: { gender: null, isSampleDemo: false },
    });
    assert.equal(vtonConfirmedFemale.gender, 'female');

    const vtonConfirmedMale = normalizeGenderNeutralProfile({
      skinProfile: skin,
      user: { gender: 'male', isSampleDemo: false },
    });
    assert.equal(vtonConfirmedMale.gender, 'male');
  });

  it('writes skin gender only on step 2 confirmation and omits unisex gender in fitting requests', () => {
    const wizardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/onboarding/OnboardingWizardModal.tsx'),
      'utf8'
    );
    assert.doesNotMatch(wizardSrc, /\.\.\.\(gender \? \{ gender \} : \{\}\),/);
    assert.match(wizardSrc, /gender: confirmedGender,/);
    assert.match(wizardSrc, /const savedConfirmedSkin = saveStoredSkinProfile\(/);

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    assert.doesNotMatch(appSrc, /function createCleanSkinProfile\(gender = 'male'\)/);
    assert.doesNotMatch(appSrc, /const accountGender = accountUser\.gender === 'female' \? 'female' : 'male';/);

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
});
