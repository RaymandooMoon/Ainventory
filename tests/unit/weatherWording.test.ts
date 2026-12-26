import assert from 'node:assert/strict';
import { test } from 'node:test';
import { widenRangeToHours } from '../../src/shared/hourlyForecast.js';
import { generateStyledLookCandidates } from '../../src/shared/outfitStylingEngine.js';
import { buildOutfitRationaleNote } from '../../src/utils/outfitRationaleEngine.ts';
import { getDayMeanTemp } from '../../src/utils/studioKnownTemps.ts';
import { formatWeatherCapsuleDateTime } from '../../src/utils/tomorrowPromptPolicy.ts';

test('the day mean comes from the low and the high, not from the feels-like figure', () => {
  assert.equal(getDayMeanTemp({ reading: 'live', avgTemp: -16, tempMin: -13, tempMax: -7 }), -10);
  assert.equal(getDayMeanTemp({ reading: 'live', avgTemp: -16 }), null);
  assert.equal(getDayMeanTemp({ reading: 'unavailable', tempMin: -13, tempMax: -7 }), null);
});

test('widenRangeToHours widens to slots, ignores currentTemp tomorrow, and keeps empty ranges', () => {
  assert.deepEqual(
    widenRangeToHours(
      { tempMin: -13, tempMax: -7 },
      [
        { hour: 8, tempC: -15 },
        { hour: 14, tempC: -9 },
        { hour: 19, tempC: -9 },
      ]
    ),
    { tempMin: -15, tempMax: -7 }
  );
  assert.deepEqual(
    widenRangeToHours(
      { tempMin: -13, tempMax: -7, currentTemp: -18, dayTarget: 'tomorrow' },
      [{ hour: 8, tempC: -12 }]
    ),
    { tempMin: -13, tempMax: -7 }
  );
  assert.deepEqual(widenRangeToHours({ tempMin: -13, tempMax: -7 }, []), {
    tempMin: -13,
    tempMax: -7,
  });
  assert.deepEqual(
    widenRangeToHours({ tempMin: -13, tempMax: -7 }, [{ hour: 8, tempC: Number.NaN }]),
    { tempMin: -13, tempMax: -7 }
  );
  assert.deepEqual(
    widenRangeToHours({ tempMin: Number.NaN, tempMax: -7 }, [{ hour: 8, tempC: -15 }]),
    { tempMin: Number.NaN, tempMax: -7 }
  );
});

test('formatWeatherCapsuleDateTime formats in the requested timeZone and falls back on invalid zones', () => {
  const moment = new Date('2026-12-25T22:01:00Z');
  assert.equal(
    formatWeatherCapsuleDateTime(moment, 'today', 'ko', 'Asia/Seoul'),
    '오늘 12.26(토) 07:01'
  );
  assert.equal(
    formatWeatherCapsuleDateTime(moment, 'tomorrow', 'ko', 'Asia/Seoul'),
    '내일 12.27(일)'
  );
  assert.equal(
    formatWeatherCapsuleDateTime(moment, 'today', 'en', 'Asia/Seoul'),
    '12/26(Sat) 07:01'
  );
  assert.equal(
    formatWeatherCapsuleDateTime(moment, 'tomorrow', 'en', 'Asia/Seoul'),
    'Tmrw 12/27(Sun)'
  );
  assert.equal(
    formatWeatherCapsuleDateTime(new Date('2026-11-01T04:30:00Z'), 'tomorrow', 'en', 'America/New_York'),
    'Tmrw 11/2(Mon)'
  );
  assert.doesNotThrow(() => formatWeatherCapsuleDateTime(moment, 'today', 'ko', 'Invalid/Zone'));
  assert.equal(
    formatWeatherCapsuleDateTime(moment, 'today', 'ko', 'Invalid/Zone'),
    formatWeatherCapsuleDateTime(moment, 'today', 'ko')
  );
});

test('buildOutfitRationaleNote warns when a worn garment is listed 5C or more above the temperature', () => {
  const coat = { id: 1, name: '롱 패딩', name_en: 'Long Puffer', category: 'outer', min_temp: -15 };
  const knit = { id: 2, name: '울 니트', name_en: 'Wool Knit', category: 'top', min_temp: -15 };
  const skirt = { id: 3, name: '울 미디 스커트', name_en: 'Wool Midi Skirt', category: 'bottom', min_temp: -4 };
  const boots = { id: 4, name: '윈터 부츠', name_en: 'Winter Boots', category: 'shoes', min_temp: -15 };
  const trousers = { id: 5, name: '기모 팬츠', name_en: 'Fleece Trousers', category: 'bottom', min_temp: -15 };

  const coldNoteKo = buildOutfitRationaleNote({
    slots: { outer: coat, top: knit, bottom: skirt, shoes: boots },
    weather: { reading: 'live', currentTemp: -13 },
    lang: 'ko',
  });
  const coldWeatherKo = coldNoteKo.items.find((item) => item.key === 'weather')?.summary ?? '';
  assert.match(coldWeatherKo, /울 미디 스커트/);
  assert.match(coldWeatherKo, /기준으로는 추울 수 있어요\. 울 미디 스커트에 적힌 최저 기온은 -4°C예요\.$/);
  assert.equal(coldWeatherKo.includes('챙겼어요'), false);

  const coldNoteEn = buildOutfitRationaleNote({
    slots: { outer: coat, top: knit, bottom: skirt, shoes: boots },
    weather: { reading: 'live', currentTemp: -13 },
    lang: 'en',
  });
  const coldWeatherEn = coldNoteEn.items.find((item) => item.key === 'weather')?.summary ?? '';
  assert.match(coldWeatherEn, /may feel cold: the Wool Midi Skirt is listed down to -4°C\.$/);
  assert.equal(/\p{Script=Hangul}/u.test(coldWeatherEn), false);

  const warmNoteKo = buildOutfitRationaleNote({
    slots: { outer: coat, top: knit, bottom: trousers, shoes: boots },
    weather: { reading: 'live', currentTemp: -13 },
    lang: 'ko',
  });
  const warmWeatherKo = warmNoteKo.items.find((item) => item.key === 'weather')?.summary ?? '';
  assert.match(warmWeatherKo, /실제 기온과 .*챙겼어요\.$/);

  const weatherLine = (slots: Record<string, unknown>, weather: Record<string, unknown>) =>
    buildOutfitRationaleNote({ slots, weather: { reading: 'live', ...weather }, lang: 'ko' }).items.find(
      (item) => item.key === 'weather'
    )?.summary ?? '';
  // Tomorrow has no current reading: the middle of -13/-7 counts, not the feels-like -16.
  const tomorrow = { tempMin: -13, tempMax: -7, avgTemp: -16, feelsLikeTemp: -16 };
  const lightTrousers = { ...trousers, min_temp: -8 };
  assert.match(weatherLine({ outer: coat, top: knit, bottom: lightTrousers }, tomorrow), /^-10°C.*실제 기온과.*챙겼어요/);
  assert.match(weatherLine({ top: knit, bottom: trousers }, tomorrow), /겉옷이 빠져 있어요/);
  assert.match(weatherLine({ outer: coat }, { reading: 'unavailable' }), /^날씨를 읽지 못해/);
  const unlisted = { id: 9, name: '코트' };
  assert.match(weatherLine({ outer: unlisted }, tomorrow), /확인하지 못했어요/);
  assert.match(weatherLine({ outer: unlisted, shoes: boots }, tomorrow), /확인하지 못했어요/);
});

test('generateStyledLookCandidates omits sheer legwear whose min_temp is above avgTemp', () => {
  const core = [
    {
      id: 1,
      name: '롱 패딩',
      name_en: 'Long Puffer',
      category: 'outer',
      subcategory: 'long_padding',
      min_temp: -15,
      max_temp: 5,
      color_hex: '#1D1D1F',
    },
    {
      id: 2,
      name: '울 니트',
      name_en: 'Wool Knit',
      category: 'top',
      subcategory: 'knit',
      min_temp: -15,
      max_temp: 10,
      color_hex: '#373A40',
    },
    {
      id: 3,
      name: '기모 슬랙스',
      name_en: 'Warm Slacks',
      category: 'bottom',
      subcategory: 'slacks',
      min_temp: -15,
      max_temp: 10,
      color_hex: '#1D273B',
    },
    {
      id: 4,
      name: '윈터 부츠',
      name_en: 'Winter Boots',
      category: 'shoes',
      subcategory: 'boots',
      min_temp: -15,
      max_temp: 10,
      color_hex: '#1D1D1F',
    },
  ];
  const sheerStockings = {
    id: 5,
    name: '블랙 시스루 스타킹',
    name_en: 'Black Sheer Stockings',
    category: 'socks',
    subcategory: 'sheer_socks',
    min_temp: 5,
    max_temp: 20,
    color_hex: '#1D1D1F',
  };
  const regularSocks = {
    id: 6,
    name: '코튼 양말',
    name_en: 'Cotton Socks',
    category: 'socks',
    subcategory: 'crew_socks',
    min_temp: 5,
    max_temp: 25,
    color_hex: '#1D1D1F',
  };

  const coldSheerOnly = generateStyledLookCandidates({
    weatherCtx: { avgTemp: -13, needOuter: true },
    garments: [...core, sheerStockings],
    presetKey: 'business_casual',
  });
  assert.equal(coldSheerOnly.candidates.length, 1);
  assert.equal(coldSheerOnly.candidates[0].loadoutBySlot.socks, null);

  const coldWithRegular = generateStyledLookCandidates({
    weatherCtx: { avgTemp: -13, needOuter: true },
    garments: [...core, sheerStockings, regularSocks],
    presetKey: 'business_casual',
  });
  assert.equal(coldWithRegular.candidates[0].loadoutBySlot.socks?.id, 6);

  const fleeceTights = { ...regularSocks, id: 7, name: '기모 스타킹', name_en: 'Fleece Tights', min_temp: 0 };
  const coldWithTights = generateStyledLookCandidates({
    weatherCtx: { avgTemp: -13, needOuter: true },
    garments: [...core, fleeceTights],
    presetKey: 'business_casual',
  });
  assert.equal(coldWithTights.candidates[0].loadoutBySlot.socks?.id, 7);

  const mildSheerOnly = generateStyledLookCandidates({
    weatherCtx: { avgTemp: 10, needOuter: false },
    garments: [...core, sheerStockings],
    presetKey: 'business_casual',
  });
  assert.equal(mildSheerOnly.candidates[0].loadoutBySlot.socks?.id, 5);
});
