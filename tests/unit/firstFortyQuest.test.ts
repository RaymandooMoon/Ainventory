import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { missingKindsText } from '../../src/components/firstForty/firstFortyCopy.ts';
import {
  askForBulkUpload,
  isFirstFortyOpen,
  nextFirstFortyGoal,
  summarizeFirstForty,
  takeBulkUploadAsk,
  type FirstFortyGarment,
} from '../../src/services/firstFortyQuest.ts';
import {
  clearAllFirstFortyStates,
  readFirstFortyState,
  saveFirstFortyState,
} from '../../src/services/firstFortyStore.ts';

const ME = 7;
const CLOSET = 'closet_7';
let nextId = 1;
const own = (category: string, extra: Partial<FirstFortyGarment> = {}): FirstFortyGarment => ({
  id: nextId++,
  category,
  status: 'active',
  closet_owner: CLOSET,
  owner_user_id: ME,
  ...extra,
});
const many = (n: number, category = 'top') => Array.from({ length: n }, () => own(category));
const isOpen = (garments: FirstFortyGarment[], extra = {}) =>
  isFirstFortyOpen({
    memberId: ME,
    isSampleAccount: false,
    defaultCloset: CLOSET,
    activeCloset: CLOSET,
    closetLoaded: true,
    count: summarizeFirstForty(garments, ME).count,
    ...extra,
  });

const values = new Map<string, string>();
beforeEach(() => {
  values.clear();
  // Object.keys(localStorage) lists the stored keys in a browser, so this stand-in does too.
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: new Proxy({} as Record<string, unknown>, {
      get: (_, name) =>
        ({
          getItem: (key: string) => values.get(key) ?? null,
          setItem: (key: string, value: string) => values.set(key, value),
          removeItem: (key: string) => values.delete(key),
        })[String(name)],
      ownKeys: () => [...values.keys()],
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    }),
  });
});

test('clothes the app put into the closet are not the member’s garments', () => {
  const summary = summarizeFirstForty(
    [
      own('top', { notes: '[starter_capsule] 미니멀 기본 옷' }),
      // Renamed and given another brand by the member: still a starter garment.
      own('shoes', { notes: '[starter_capsule] 미니멀 기본 옷', brand: '내 브랜드', image_url: '/uploads/a.webp' }),
      own('bottom', { closet_owner: 'sample' }),
      own('top'),
    ],
    ME
  );
  assert.equal(summary.count, 1);
  assert.equal(summary.givenByApp, 3);
  assert.deepEqual(summary.kinds, { top: 1, bottom: 0, outer: 0, shoes: 0 });
  // They can still be worn, so an outfit is possible.
  assert.deepEqual(summary.missing, []);
});

test('sold, donated, archived, wished-for and other people’s clothes do not count', () => {
  const garments = [
    own('top', { status: 'sold' }),
    own('top', { status: 'donated' }),
    own('top', { status: 'archived' }),
    own('top', { status: 'wishlist' }),
    own('top', { is_wishlist: 1 }),
    own('top', { owner_user_id: 8 }),
    own('shoes', { owner_user_id: null }),
  ];
  const summary = summarizeFirstForty(garments, ME);
  assert.equal(summary.count, 1);
  assert.equal(summary.kinds.shoes, 1);
});

test('a dress is a top and a bottom for the outfit and one garment in the total', () => {
  const summary = summarizeFirstForty([own('dress'), own('shoes')], ME);
  assert.equal(summary.count, 2);
  assert.equal(summary.dresses, 1);
  assert.deepEqual(summary.kinds, { top: 1, bottom: 1, outer: 0, shoes: 1 });
  assert.deepEqual(summary.missing, []);
  const swim = summarizeFirstForty([own('dress', { subcategory: 'swimsuit' })], ME);
  assert.equal(swim.count, 1);
  assert.equal(swim.others, 1);
  assert.deepEqual(swim.missing, ['top', 'bottom', 'shoes']);
});

test('ten of any mix count as ten: no coat needed, a missing kind is named', () => {
  const noCoat = summarizeFirstForty([...many(5), ...many(3, 'bottom'), ...many(1, 'shoes'), ...many(1, 'accessory')], ME);
  assert.equal(noCoat.count, 10);
  assert.equal(noCoat.others, 1);
  assert.deepEqual(noCoat.missing, []);
  const noShoes = summarizeFirstForty([...many(6), ...many(4, 'bottom')], ME);
  assert.equal(noShoes.count, 10);
  assert.deepEqual(noShoes.missing, ['shoes']);
  assert.equal(missingKindsText(noShoes.missing, 'ko'), '신발이 아직 없어요');
  assert.equal(missingKindsText(['top', 'bottom'], 'ko'), '상의와 하의가 아직 없어요');
  assert.equal(missingKindsText(['top', 'bottom', 'shoes'], 'ko'), '상의, 하의, 신발이 아직 없어요');
  assert.equal(missingKindsText(['top', 'shoes'], 'en'), 'No tops or shoes yet');
});

test('goals at 0, 9, 10, 39 and the card ends at 40', () => {
  assert.deepEqual([0, 9, 10, 19, 20, 39].map(nextFirstFortyGoal), [10, 10, 20, 20, 30, 40]);
  for (const n of [0, 9, 10, 39]) assert.equal(isOpen(many(n)), true, `${n} garments`);
  assert.equal(isOpen(many(40)), false);
  assert.equal(isOpen([...many(39), own('top', { notes: '[starter_capsule] 기본 옷' })]), true);
});

test('only for a signed-in member in their own, loaded closet', () => {
  assert.equal(isOpen([], { memberId: null }), false);
  assert.equal(isOpen([], { isSampleAccount: true }), false);
  assert.equal(isOpen([], { activeCloset: 'shared_1' }), false);
  assert.equal(isOpen([], { activeCloset: 'sample', defaultCloset: 'sample' }), false);
  assert.equal(isOpen([], { closetLoaded: false }), false);
});

test('the closed state belongs to one member and goes with the sign-out clean-up', () => {
  saveFirstFortyState(ME, { closed: true });
  saveFirstFortyState(ME, { waitingForTen: true });
  assert.deepEqual(readFirstFortyState(ME), { closed: true, waitingForTen: true });
  assert.equal(readFirstFortyState(8).closed, false);
  saveFirstFortyState('guest', { closed: true });
  assert.equal(values.size, 1);
  values.set('other', 'kept');
  clearAllFirstFortyStates();
  assert.equal(readFirstFortyState(ME).closed, false);
  assert.deepEqual([...values.keys()], ['other']);
  values.set(`ainventory_first_forty_v1:${ME}`, '{broken');
  assert.equal(readFirstFortyState(ME).closed, false);
});

test('the bulk sheet is asked for once', () => {
  assert.equal(takeBulkUploadAsk(), false);
  askForBulkUpload();
  assert.equal(takeBulkUploadAsk(), true);
  assert.equal(takeBulkUploadAsk(), false);
});
