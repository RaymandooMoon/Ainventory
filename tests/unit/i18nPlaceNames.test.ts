import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localizeGarmentName, localizeOutfitTitle } from '../../src/utils/i18n.ts';

test('Seoul is never read as wool in English', () => {
  assert.equal(localizeOutfitTitle('서울 · 중구 명동', 'en'), 'Seoul · Myeongdong, Jung-gu');
  assert.equal(localizeOutfitTitle('서울', 'en'), 'Seoul');
  assert.equal(localizeOutfitTitle('울산 내일 코디', 'en'), 'Ulsan Tomorrow Look');
  assert.equal(localizeGarmentName('겨울 코트', 'en'), 'Winter Coat');
});

test('wool as its own word is still wool', () => {
  assert.equal(localizeGarmentName('울 니트', 'en'), 'Wool Knit');
  assert.match(localizeGarmentName('부드러운 울 코트', 'en'), / Wool Coat$/);
});
