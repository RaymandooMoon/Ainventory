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
