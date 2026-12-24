import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  DEFAULT_SKIN_PROFILE,
  findClosestPresetForSeason,
  getStoredSkinProfile,
  isSubTypeCompatibleWithSeason,
  resolveSkinProfile,
  saveStoredSkinProfile,
} from '../../src/services/skinProfileStore.ts';
import {
  deriveBodySpecFromUser,
  getDefaultBodySpec,
  getStoredBodySpec,
  saveStoredBodySpec,
} from '../../src/services/parametricAvatar3D.ts';
import { AVATAR_SPEC_STORAGE_KEY, patchAvatarSpec } from '../../src/services/avatarSpecStore.ts';
import { DEVICE_OWNER_STORAGE_KEY, setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';
import { buildOutfitRationaleNote } from '../../src/utils/outfitRationaleEngine.ts';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    get length(): number {
      return store.size;
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
  };
}

function withMockLocalStorage(run: (storage: ReturnType<typeof createMemoryStorage>) => void) {
  const previous = (globalThis as Record<string, unknown>).localStorage;
  const mockStorage = createMemoryStorage();
  (globalThis as Record<string, unknown>).localStorage = mockStorage;
  // 체형 저장소는 window.localStorage 를 읽어요.
  const previousWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: mockStorage,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  };
  try {
    run(mockStorage);
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = previousWindow;
    }
    if (previous === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = previous;
    }
  }
}

test('skinProfileStore recomputes subtype when personalColor changes from account', () => {
  withMockLocalStorage(() => {
    const initial = saveStoredSkinProfile({
      skinToneHex: '#DFBA9B',
      personalColor: 'autumn_warm',
      personalColorLabelKo: '가을 웜톤',
      subTypeLabelKo: '가을 웜 뮤트',
      presetKey: 'autumn_beige',
      gender: 'male',
    });
    assert.equal(initial.subTypeLabelKo, '가을 웜 뮤트');

    // 계정 정보로 겨울 쿨톤이 반영될 때 이전 가을 웜 서브타입이 남지 않아야 합니다.
    const syncedDirect = saveStoredSkinProfile({
      skinToneHex: '#F2DFD3',
      personalColor: 'winter_cool',
      gender: 'female',
    });
    assert.equal(syncedDirect.personalColor, 'winter_cool');
    assert.equal(syncedDirect.personalColorLabelKo, '겨울 쿨톤');
    assert.equal(syncedDirect.subTypeLabelKo, '겨울 쿨 브라이트');
    assert.equal(syncedDirect.presetKey, 'winter_neutral');

    // 기존 객체를 전개해 전달해도 계절이 다르면 서브타입을 다시 계산합니다.
    const syncedSpread = resolveSkinProfile(
      {
        ...initial,
        skinToneHex: '#F2DFD3',
        personalColor: 'winter_cool',
        gender: 'female',
      },
      initial
    );
    assert.equal(syncedSpread.personalColor, 'winter_cool');
    assert.equal(syncedSpread.personalColorLabelKo, '겨울 쿨톤');
    assert.equal(syncedSpread.subTypeLabelKo, '겨울 쿨 브라이트');
    assert.equal(syncedSpread.presetKey, 'winter_neutral');
  });
});

test('skinProfileStore keeps subtype from a real skin analysis of the same season', () => {
  withMockLocalStorage(() => {
    const analyzed = saveStoredSkinProfile({
      skinToneHex: '#D8B6B4',
      personalColor: 'winter_cool',
      personalColorLabelKo: '겨울 쿨톤',
      subTypeLabelKo: '겨울 쿨 딥',
      presetKey: 'deep_espresso',
      gender: 'female',
    });
    assert.equal(analyzed.subTypeLabelKo, '겨울 쿨 딥');

    // 같은 겨울 쿨톤 계정의 동기화가 실행되어도 실제 분석 서브타입을 유지합니다.
    const synced = saveStoredSkinProfile({
      skinToneHex: '#F2DFD3',
      personalColor: 'winter_cool',
      gender: 'female',
    });
    assert.equal(synced.personalColor, 'winter_cool');
    assert.equal(synced.subTypeLabelKo, '겨울 쿨 딥');
    assert.equal(getStoredSkinProfile().subTypeLabelKo, '겨울 쿨 딥');
  });
});

test('skinProfileStore self-heals mismatched subtype stored in localStorage and validates season helpers', () => {
  assert.equal(isSubTypeCompatibleWithSeason('겨울 쿨 딥', 'winter_cool'), true);
  assert.equal(isSubTypeCompatibleWithSeason('가을 웜 뮤트', 'winter_cool'), false);
  assert.equal(
    findClosestPresetForSeason('#F2DFD3', 'winter_cool').subTypeLabelKo,
    '겨울 쿨 브라이트'
  );

  withMockLocalStorage((storage) => {
    storage.setItem(
      'ainventory_skin_profile_v1',
      JSON.stringify({
        skinToneHex: '#F2DFD3',
        personalColor: 'winter_cool',
        personalColorLabelKo: '가을 웜톤',
        subTypeLabelKo: '가을 웜 뮤트',
        presetKey: 'autumn_beige',
        gender: 'female',
      })
    );

    const loaded = getStoredSkinProfile();
    assert.equal(loaded.personalColor, 'winter_cool');
    assert.equal(loaded.personalColorLabelKo, '겨울 쿨톤');
    assert.equal(loaded.subTypeLabelKo, '겨울 쿨 브라이트');
    assert.equal(loaded.presetKey, 'winter_neutral');
  });
});

test('sample account profile calculation matches style note without overwriting stored real-member data', () => {
  withMockLocalStorage(() => {
    // 실제 회원이 브라우저에 저장해 둔 피부·체형 프로필을 준비합니다.
    saveStoredSkinProfile({
      skinToneHex: '#C28E68',
      personalColor: 'autumn_warm',
      subTypeLabelKo: '가을 웜 딥',
      gender: 'male',
    });
    saveStoredBodySpec({
      ...getDefaultBodySpec('male'),
      heightCm: 181,
      weightKg: 77,
      bodyShape: 'muscular',
    });

    const sampleUser = {
      id: 0,
      isSampleDemo: true,
      gender: 'female',
      heightCm: 170,
      weightKg: 52,
      personalColor: 'winter_cool',
      skinToneHex: '#F2DFD3',
    };

    const sampleSkin = resolveSkinProfile(
      {
        skinToneHex: sampleUser.skinToneHex,
        personalColor: sampleUser.personalColor,
        gender: sampleUser.gender,
      },
      DEFAULT_SKIN_PROFILE
    );
    const sampleBody = deriveBodySpecFromUser(
      sampleUser,
      getDefaultBodySpec('female'),
      { allowSample: true }
    );

    assert.equal(sampleSkin.personalColor, 'winter_cool');
    assert.equal(sampleSkin.subTypeLabelKo, '겨울 쿨 브라이트');
    assert.equal(sampleBody.gender, 'female');
    assert.equal(sampleBody.heightCm, 170);
    assert.equal(sampleBody.weightKg, 52);

    // 기본 호출(allowSample 없음)은 기존 동작을 유지합니다.
    const untouchedBody = deriveBodySpecFromUser(sampleUser, getStoredBodySpec());
    assert.equal(untouchedBody.heightCm, 181);
    assert.equal(untouchedBody.weightKg, 77);

    // 스타일 노트도 샘플 계정의 겨울 쿨톤을 그대로 표시합니다.
    const note = buildOutfitRationaleNote({
      slots: {
        top: { id: 1, name: '화이트 셔츠', category: 'top', color_name: '화이트' },
      },
      skinProfile: sampleSkin,
      lang: 'en',
    });
    const colorItem = note.items.find((item) => item.key === 'color');
    assert.ok(colorItem?.summary.includes('Winter Cool'));

    // 실제 회원의 로컬 저장소 값은 그대로 남아 있어야 합니다.
    const storedSkinAfter = getStoredSkinProfile();
    const storedBodyAfter = getStoredBodySpec();
    assert.equal(storedSkinAfter.personalColor, 'autumn_warm');
    assert.equal(storedSkinAfter.subTypeLabelKo, '가을 웜 딥');
    assert.equal(storedBodyAfter.heightCm, 181);
    assert.equal(storedBodyAfter.weightKg, 77);
  });
});

test('App syncAccountToAvatar patches full avatar spec and keeps sample sync non-persistent', () => {
  const appSource = readFileSync(resolve(process.cwd(), 'src/App.jsx'), 'utf8');
  const avatarStoreSource = readFileSync(
    resolve(process.cwd(), 'src/services/avatarSpecStore.ts'),
    'utf8'
  );

  const fnStart = appSource.indexOf('const syncAccountToAvatar = useCallback');
  const fnEnd = appSource.indexOf('}, []);', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart, 'syncAccountToAvatar should exist in App.jsx');
  const fnBody = appSource.slice(fnStart, fnEnd);

  assert.doesNotMatch(
    fnBody,
    /if\s*\(\s*!accountUser\s*\|\|\s*accountUser\.isSampleDemo\s*\)\s*return/,
    'syncAccountToAvatar must not return early for isSampleDemo'
  );
  assert.match(fnBody, /framePreset:\s*accountFramePreset/);
  assert.match(fnBody, /heightCm:\s*syncedBody\.heightCm/);
  assert.match(fnBody, /weightKg:\s*syncedBody\.weightKg/);
  assert.match(fnBody, /skinToneHex:\s*syncedSkin\.skinToneHex/);
  assert.match(fnBody, /personalColor:\s*syncedSkin\.personalColor/);
  assert.match(fnBody, /dominantHand:\s*normalizeDominantHand/);
  assert.match(fnBody, /persist:\s*false/);
  assert.match(fnBody, /resolveSkinProfile\(/);

  assert.match(avatarStoreSource, /isTransientInMemoryOverride/);
  assert.match(avatarStoreSource, /options\?:\s*PatchAvatarSpecOptions/);
});

test('회원이 쓰던 기기의 샘플 화면에서 저장해도 회원의 저장값이 그대로 남는다', () => {
  withMockLocalStorage((storage) => {
    setCurrentDeviceMemberId(101);
    storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
    saveStoredSkinProfile({ skinToneHex: '#C28E68', personalColor: 'autumn_warm', gender: 'male' });
    saveStoredBodySpec({ ...getDefaultBodySpec('male'), heightCm: 181, weightKg: 77 });
    patchAvatarSpec({ anthropometrics: { heightCm: 181, weightKg: 77 } });
    const before = ['ainventory_skin_profile_v1', AVATAR_SPEC_STORAGE_KEY].map((k) => storage.getItem(k));

    setCurrentDeviceMemberId(null);
    const shown = saveStoredSkinProfile({ skinToneHex: '#F2DFD3', personalColor: 'winter_cool', gender: 'female' });
    saveStoredBodySpec({ ...getDefaultBodySpec('female'), heightCm: 170, weightKg: 52 });
    patchAvatarSpec({ framePreset: 'feminine', anthropometrics: { heightCm: 170, weightKg: 52 } });
    assert.equal(shown?.personalColor, 'winter_cool');
    assert.deepEqual(
      ['ainventory_skin_profile_v1', AVATAR_SPEC_STORAGE_KEY].map((k) => storage.getItem(k)),
      before
    );
    assert.equal(getStoredBodySpec().heightCm, 181);

    // 같은 회원이 다시 로그인하면 샘플 값이 섞이지 않는다.
    setCurrentDeviceMemberId(101);
    const back = patchAvatarSpec({ dominantHand: 'left' });
    assert.equal(back.anthropometrics.heightCm, 181);
    setCurrentDeviceMemberId(null);
  });
});
