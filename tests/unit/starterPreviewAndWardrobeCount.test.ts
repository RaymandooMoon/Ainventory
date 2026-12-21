import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeStarterPreview,
  summarizeStarterPreview,
  type StarterTileStatus,
} from '../../src/utils/starterPreviewStatus.ts';
import { isWardrobeFilterActive, wardrobeCountLabel } from '../../src/utils/wardrobeCountLabel.ts';

const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
const map = (entries: Record<string, StarterTileStatus>) => new Map(Object.entries(entries));

test('starter preview: stays not-ready while any tile is still loading', () => {
  const s = summarizeStarterPreview(keys, map({ a: 'loaded', b: 'loaded' }));
  assert.equal(s.ready, false);
  assert.equal(describeStarterPreview(s, false), '6벌 미리보기를 불러오는 중이에요.');
});

test('starter preview: one failed image opens confirm but is reported, not hidden as success', () => {
  const s = summarizeStarterPreview(keys, map({ a: 'loaded', b: 'loaded', c: 'error', d: 'loaded', e: 'loaded', f: 'loaded' }));
  assert.equal(s.ready, true);
  assert.equal(s.failed, 1);
  assert.equal(s.loaded, 5);
  assert.match(describeStarterPreview(s, false), /6장 중 1장을 보여드리지 못했어요/);
  assert.match(describeStarterPreview(s, true), /1 of 6 preview images could not be shown/);
});

test('starter preview: a stalled image stops holding confirm once it is marked slow', () => {
  const stalled = summarizeStarterPreview(keys, map({ a: 'loaded', b: 'loaded', c: 'loaded', d: 'loaded', e: 'loaded' }));
  assert.equal(stalled.ready, false);
  const timedOut = summarizeStarterPreview(keys, map({ a: 'loaded', b: 'loaded', c: 'loaded', d: 'loaded', e: 'loaded', f: 'slow' }));
  assert.equal(timedOut.ready, true);
  assert.equal(timedOut.slow, 1);
});

test('starter preview: switching style mid-load starts the new tiles from loading', () => {
  const statuses = map({ a: 'loaded', b: 'loaded', c: 'loaded', d: 'loaded', e: 'loaded', f: 'loaded' });
  const nextStyleKeys = keys.map((k) => `street-${k}`);
  assert.equal(summarizeStarterPreview(keys, statuses).ready, true);
  assert.equal(summarizeStarterPreview(nextStyleKeys, statuses).ready, false);
  assert.equal(summarizeStarterPreview([], statuses).ready, false);
});

const none = { category: 'all', rarity: 'all', owner: 'all', search: '' };

test('wardrobe count: no filter shows the total only', () => {
  assert.deepEqual(wardrobeCountLabel(270, 270, none, false), { text: '270 ITEMS', spoken: '전체 270개' });
  assert.equal(isWardrobeFilterActive({ ...none, search: '   ' }), false);
});

test('wardrobe count: one filter, combined filters and zero results show matches out of total', () => {
  assert.deepEqual(wardrobeCountLabel(12, 270, { ...none, category: 'shoes' }, false), {
    text: '12 / 270 ITEMS',
    spoken: '전체 270개 중 12개',
  });
  assert.equal(wardrobeCountLabel(3, 270, { ...none, category: 'shoes', rarity: 'rare', search: 'nike' }, true).spoken, '3 of 270 items');
  assert.equal(wardrobeCountLabel(0, 270, { ...none, owner: 'shared' }, false).text, '0 / 270 ITEMS');
});

test('wardrobe count: clearing filters returns to the total', () => {
  const filtered = { ...none, category: 'shoes' };
  assert.equal(wardrobeCountLabel(12, 270, filtered, false).text, '12 / 270 ITEMS');
  assert.equal(wardrobeCountLabel(270, 270, { ...filtered, category: 'all' }, false).text, '270 ITEMS');
});
