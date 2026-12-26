import assert from 'node:assert/strict';
import test from 'node:test';
import { PERSONAL_COLOR_CATALOG } from '../../src/shared/garmentTaxonomy.js';
import { buildOutfitRationaleNote } from '../../src/utils/outfitRationaleEngine.ts';

const cityName = '서울 · 중구 명동';
const englishCity = 'Seoul · Myeongdong, Jung-gu';
const weather = { cityName, currentTemp: 20, alerts: [{ title: '강풍주의보' }] };
const selectedPlace = {
  name: cityName, placeId: '1', formattedAddress: '', lat: 0, lng: 0,
  tpoCategory: 'office' as const, tpoLabelEn: 'Office', tpoLabelKo: '출근',
};

for (const lang of ['en', 'ko'] as const) {
  test(`rationale localizes city, alerts and all personal colors in ${lang}`, () => {
    const input = { slots: {}, weather, lang };
    const city = lang === 'en' ? englishCity : cityName;
    assert.ok(buildOutfitRationaleNote(input).items[0].summary.startsWith(city));
    for (const [personalColor, labels] of Object.entries(PERSONAL_COLOR_CATALOG)) {
      const note = buildOutfitRationaleNote({ ...input, selectedPlace, skinProfile: { personalColor } });
      assert.ok(note.headline.startsWith(city));
      assert.ok(note.items[0].summary.startsWith(city));
      assert.ok(note.items[1].summary.includes(lang === 'en' ? 'Weather Advisory' : '강풍주의보 보정 반영'));
      assert.ok(note.items[3].summary.includes(labels[lang]));
      if (lang === 'en') assert.doesNotMatch(JSON.stringify(note), /[\p{Script=Hangul}_]/u);
    }
  });
}

test('English handles an unknown place and code and prefers the English alert', () => {
  const note = buildOutfitRationaleNote({
    slots: {}, lang: 'en', skinProfile: { subType: 'custom_tone' },
    weather: { ...weather, cityName: '낯선동네 \u1100', alerts: [{ title: '강풍주의보', titleEn: 'High Winds' }] },
  });
  assert.ok(note.items[0].summary.startsWith('Your area'));
  assert.match(note.items[1].summary, /High Winds/);
  assert.match(note.items[3].summary, /custom tone/);
});

test('English handles stored Korean color names and old saved places', () => {
  const oldPlace = { ...selectedPlace, tpoLabelEn: undefined as unknown as string };
  for (const { ko, en } of [...Object.values(PERSONAL_COLOR_CATALOG), { ko: '모르는 톤', en: 'your personal color' }]) {
    const note = buildOutfitRationaleNote({
      slots: {}, weather, lang: 'en', selectedPlace: oldPlace, skinProfile: { seasonLabel: ko },
    });
    assert.ok(note.items[3].summary.includes(en));
    assert.doesNotMatch(JSON.stringify(note), /[\p{Script=Hangul}]|undefined/u);
  }
});

test('counts every equipped piece including socks and only says Bag included when a bag is equipped', () => {
  const slotsWithoutBag = {
    outer: { id: 1, name: '블랙 크롭 레더 모토 라이더 자켓', category: 'outer', color_name: '블랙' },
    bottom: { id: 2, name: '블랙 플리츠 미니 스커트', category: 'bottom', color_name: '블랙' },
    socks: { id: 3, name: '블랙 시어 싸이하이 스타킹', category: 'socks', color_name: '블랙' },
    shoes: { id: 4, name: '블랙 컴뱃 부츠', category: 'shoes', color_name: '블랙' },
    jwl_neck: { id: 5, name: '실버 체인 초커', category: 'jewelry', color_name: '실버' },
  };
  const prefWithBagOn = { density: 'balanced' as const, includeBag: true, includeAccessory: true };

  const enNoBag = buildOutfitRationaleNote({
    slots: slotsWithoutBag,
    weather,
    stylingPref: prefWithBagOn,
    lang: 'en',
  });
  assert.equal(enNoBag.equippedCount, 5);
  assert.ok(enNoBag.headline.includes('5 pcs'));
  assert.ok(enNoBag.items[2].summary.includes('5 pcs'));
  assert.ok(enNoBag.items[2].summary.includes('No bag'));
  assert.equal(enNoBag.items[2].summary.includes('Bag included'), false);

  const koNoBag = buildOutfitRationaleNote({
    slots: slotsWithoutBag,
    weather,
    stylingPref: prefWithBagOn,
    lang: 'ko',
  });
  assert.equal(koNoBag.equippedCount, 5);
  assert.ok(koNoBag.items[2].summary.includes('가방 제외'));
  assert.equal(koNoBag.items[2].summary.includes('가방 포함'), false);

  const slotsWithBag = {
    ...slotsWithoutBag,
    accessory: { id: 6, name: '페블 레더 쇼퍼 토트백', category: 'accessory', subcategory: 'tote', color_name: '블랙' },
  };
  const enWithBag = buildOutfitRationaleNote({
    slots: slotsWithBag,
    weather,
    stylingPref: { density: 'balanced' as const, includeBag: false, includeAccessory: true },
    lang: 'en',
  });
  assert.equal(enWithBag.equippedCount, 6);
  assert.ok(enWithBag.items[2].summary.includes('Bag included'));

  const koWithBag = buildOutfitRationaleNote({
    slots: slotsWithBag,
    weather,
    stylingPref: { density: 'balanced' as const, includeBag: false, includeAccessory: true },
    lang: 'ko',
  });
  assert.equal(koWithBag.equippedCount, 6);
  assert.ok(koWithBag.items[2].summary.includes('가방 포함'));
});

test('says which temperature was compared and never claims the outfit handles it in the headline', () => {
  const weather = { cityName, currentTemp: -12, feelsLikeTemp: -15 };
  const outer = { id: 3, name: '패딩', category: 'outer', min_temp: -20 };
  const thin = { id: 2, name: '코트', category: 'outer', min_temp: -5 };
  const cold = buildOutfitRationaleNote({ slots: { outer: thin }, weather, lang: 'ko' });
  assert.match(cold.items[1].summary, /추울 수 있어요/);
  assert.ok(cold.headline.includes('-12°C(체감 -15°C)'));
  assert.equal(cold.headline.includes('대응'), false);

  const warm = buildOutfitRationaleNote({ slots: { outer }, weather, lang: 'ko' });
  assert.match(warm.items[1].summary, /실제 기온과 옷에 적힌 최저 기온을 비교해/);
  const warmEn = buildOutfitRationaleNote({ slots: { outer }, weather, lang: 'en' });
  assert.match(warmEn.items[1].summary, /checked against the actual temperature\.$/);
  const feelsOnly = buildOutfitRationaleNote({ slots: { outer }, weather: { cityName, feelsLikeTemp: -15 }, lang: 'ko' });
  assert.match(feelsOnly.items[1].summary, /체감온도와 옷에/);
});
