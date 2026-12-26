import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  GUEST_DEVICE_OWNER_ID,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  getCurrentLookItemIds,
  setCurrentLook,
} from '../../src/services/currentLook.ts';
import {
  buildCalendarDrawerInitialState,
  buildCalendarGarmentMap,
  resolveNewCalendarEntrySelection,
  splitOutfitWishlistItemIds,
} from '../../src/components/calendar/calendarHelpers.js';

function makeGarments(ids: number[], overrides: Record<number, Record<string, unknown>> = {}) {
  return ids.map((id) => ({
    id,
    name: `Garment ${id}`,
    category: 'top',
    status: 'active',
    ...(overrides[id] || {}),
  }));
}

describe('currentLook store and calendar new-entry preselection', () => {
  beforeEach(() => {
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    setCurrentLook({ closet: '', itemIds: [] });
  });

  afterEach(() => {
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    setCurrentLook({ closet: '', itemIds: [] });
  });

  it('returns the stored look for the same member and closet as a sanitized copy', () => {
    setCurrentDeviceMemberId('member-1');
    const input = [11, 22, 11, 0, -4, Number.NaN, Number.POSITIVE_INFINITY, 33];
    setCurrentLook({ closet: 'closet-a', itemIds: input });
    input.push(44);

    const fetched = getCurrentLookItemIds('closet-a');
    assert.deepEqual(fetched, [11, 22, 33]);

    fetched.push(999);
    assert.deepEqual(getCurrentLookItemIds('closet-a'), [11, 22, 33]);

    setCurrentLook({ closet: 'closet-a', itemIds: [] });
    assert.deepEqual(getCurrentLookItemIds('closet-a'), []);
  });

  it('returns [] when the member or closet differs', () => {
    setCurrentDeviceMemberId('member-1');
    setCurrentLook({ closet: 'closet-a', itemIds: [1, 2, 3] });

    assert.deepEqual(getCurrentLookItemIds('closet-b'), []);
    assert.deepEqual(getCurrentLookItemIds('sample'), []);

    setCurrentDeviceMemberId('member-2');
    assert.deepEqual(getCurrentLookItemIds('closet-a'), []);

    setCurrentDeviceMemberId('member-1');
    assert.deepEqual(getCurrentLookItemIds('closet-a'), [1, 2, 3]);
  });

  it('selects all 9 studio items for today or a future date even when saved outfits exist', () => {
    setCurrentDeviceMemberId('member-1');
    const nineIds = [2, 3, 4, 5, 6, 7, 8, 9, 10];
    setCurrentLook({ closet: 'closet-a', itemIds: nineIds });

    const garments = makeGarments([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const outfits = [{ id: 88, title: 'Saved Look', item_ids: [1, 11] }];

    const selectionToday = resolveNewCalendarEntrySelection({
      selectedDate: '2026-12-24',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      activeGarments: garments,
      outfits,
    });
    assert.deepEqual(selectionToday, {
      selectedOutfitId: '',
      selectedItemIds: nineIds,
      pickerTab: 'pieces',
      fromStudioLook: true,
    });

    const initialTomorrow = buildCalendarDrawerInitialState({
      selectedDate: '2026-12-25',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      dateEntries: [],
      garments,
      garmentMap: buildCalendarGarmentMap({ garments }),
      outfits,
      lang: 'ko',
    });
    assert.equal(initialTomorrow.activeEntryKey, 'new');
    assert.equal(initialTomorrow.status, 'planned');
    assert.equal(initialTomorrow.selectedOutfitId, '');
    assert.deepEqual(initialTomorrow.selectedItemIds, nineIds);
    assert.equal(initialTomorrow.pickerTab, 'pieces');
    assert.equal(initialTomorrow.fromStudioLook, true);
  });

  it('does not use the studio look for a past date', () => {
    setCurrentDeviceMemberId('member-1');
    setCurrentLook({ closet: 'closet-a', itemIds: [4, 5, 6] });

    const garments = makeGarments([1, 2, 3, 4, 5, 6]);
    const outfits = [{ id: 77, title: 'Office Set', item_ids: [1, 2] }];

    const pastWithOutfit = resolveNewCalendarEntrySelection({
      selectedDate: '2026-12-23',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      activeGarments: garments,
      outfits,
    });
    assert.deepEqual(pastWithOutfit, {
      selectedOutfitId: '77',
      selectedItemIds: [1, 2],
      pickerTab: 'outfits',
      fromStudioLook: false,
    });

    const pastWithoutOutfit = resolveNewCalendarEntrySelection({
      selectedDate: '2026-12-23',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      activeGarments: garments,
      outfits: [],
    });
    assert.deepEqual(pastWithoutOutfit, {
      selectedOutfitId: '',
      selectedItemIds: [],
      pickerTab: 'pieces',
      fromStudioLook: false,
    });
  });

  it('selects nothing when there is no studio look and no saved outfit', () => {
    setCurrentDeviceMemberId('member-1');
    const garments = makeGarments([1, 2, 3, 4]);

    const selection = resolveNewCalendarEntrySelection({
      selectedDate: '2026-12-24',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      activeGarments: garments,
      outfits: [],
    });
    assert.deepEqual(selection, {
      selectedOutfitId: '',
      selectedItemIds: [],
      pickerTab: 'pieces',
      fromStudioLook: false,
    });

    const initialState = buildCalendarDrawerInitialState({
      selectedDate: '2026-12-24',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      dateEntries: [],
      garments,
      garmentMap: buildCalendarGarmentMap({ garments }),
      outfits: [],
      lang: 'en',
    });
    assert.equal(initialState.selectedOutfitId, '');
    assert.deepEqual(initialState.selectedItemIds, []);
    assert.equal(initialState.pickerTab, 'pieces');
    assert.equal(initialState.fromStudioLook, false);
  });

  it('drops studio look items that are no longer active in the closet', () => {
    setCurrentDeviceMemberId('member-1');
    setCurrentLook({ closet: 'closet-a', itemIds: [1, 999, 2, 3] });

    const garments = makeGarments([1, 2, 3], {
      3: { status: 'donated' },
    });

    const partial = resolveNewCalendarEntrySelection({
      selectedDate: '2026-12-24',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      activeGarments: garments,
      outfits: [],
    });
    assert.deepEqual(partial, {
      selectedOutfitId: '',
      selectedItemIds: [1, 2],
      pickerTab: 'pieces',
      fromStudioLook: true,
    });

    // When every look item is gone from the closet, fall back to outfits[0] or empty
    setCurrentLook({ closet: 'closet-a', itemIds: [999, 3] });
    const fallbackEmpty = resolveNewCalendarEntrySelection({
      selectedDate: '2026-12-24',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      activeGarments: garments,
      outfits: [],
    });
    assert.deepEqual(fallbackEmpty, {
      selectedOutfitId: '',
      selectedItemIds: [],
      pickerTab: 'pieces',
      fromStudioLook: false,
    });
  });

  it('keeps existing calendar entries unchanged even when a studio look is active', () => {
    setCurrentDeviceMemberId('member-1');
    setCurrentLook({ closet: 'closet-a', itemIds: [4, 5, 6] });

    const garments = makeGarments([1, 2, 3, 4, 5, 6]);
    const existingEntry = {
      id: 501,
      worn_date: '2026-12-24',
      outfit_id: null,
      item_ids: [1, 2],
      status: 'worn',
      weather_summary: '맑음',
      temp_c: 8,
      note: '출근룩',
    };

    const initialState = buildCalendarDrawerInitialState({
      selectedDate: '2026-12-24',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      dateEntries: [existingEntry],
      garments,
      garmentMap: buildCalendarGarmentMap({ garments, logs: [existingEntry] }),
      outfits: [],
      lang: 'ko',
    });

    assert.equal(initialState.activeEntryKey, '501');
    assert.deepEqual(initialState.selectedItemIds, [1, 2]);
    assert.equal(initialState.selectedOutfitId, '');
    assert.equal(initialState.fromStudioLook, false);
  });

  it('splits mixed outfits into owned, wishlist, and inactive ids while supporting keepInactive', () => {
    const garments = makeGarments([1, 2, 3, 4, 5], {
      2: { status: 'donated' },
      3: { status: 'sold' },
      4: { status: 'archived' },
      5: { status: 'wishlist', is_wishlist: true },
    });
    const garmentMap = buildCalendarGarmentMap({ garments });
    const mixedOutfit = { id: 90, title: 'Mixed', item_ids: [1, 2, 3, 4, 5, 999] };

    assert.deepEqual(splitOutfitWishlistItemIds(mixedOutfit, garmentMap), {
      ownedIds: [1, 999],
      wishlistIds: [5],
      inactiveIds: [2, 3, 4],
    });

    assert.deepEqual(splitOutfitWishlistItemIds(mixedOutfit, garmentMap, { keepInactive: true }), {
      ownedIds: [1, 2, 3, 4, 999],
      wishlistIds: [5],
      inactiveIds: [],
    });

    const selection = resolveNewCalendarEntrySelection({
      selectedDate: '2026-12-24',
      todayStr: '2026-12-24',
      closetKey: 'closet-a',
      activeGarments: garments,
      outfits: [{ id: 91, title: 'Active + Donated', item_ids: [1, 2] }],
      garmentMap,
    });
    assert.deepEqual(selection, {
      selectedOutfitId: '91',
      selectedItemIds: [1],
      pickerTab: 'outfits',
      fromStudioLook: false,
    });
  });

  it('skips outfits whose resolved garments are all inactive during new-entry preselection', () => {
    const garments = makeGarments([1, 2, 3, 4, 5], {
      2: { status: 'donated' },
      3: { status: 'sold' },
      4: { status: 'archived' },
      5: { status: 'wishlist', is_wishlist: true },
    });
    const garmentMap = buildCalendarGarmentMap({ garments });
    const allInactive = { id: 101, title: 'Given Away', item_ids: [2, 3] };
    const inactiveAndWishlist = { id: 102, title: 'No Active Owned', item_ids: [4, 5] };
    const activeFallback = { id: 103, title: 'Wearable', item_ids: [1, 2] };

    assert.deepEqual(
      resolveNewCalendarEntrySelection({
        selectedDate: '2026-12-24',
        todayStr: '2026-12-24',
        closetKey: 'closet-a',
        activeGarments: garments,
        outfits: [allInactive, inactiveAndWishlist, activeFallback],
        garmentMap,
      }),
      {
        selectedOutfitId: '103',
        selectedItemIds: [1],
        pickerTab: 'outfits',
        fromStudioLook: false,
      }
    );

    assert.deepEqual(
      resolveNewCalendarEntrySelection({
        selectedDate: '2026-12-24',
        todayStr: '2026-12-24',
        closetKey: 'closet-a',
        activeGarments: garments,
        outfits: [allInactive, inactiveAndWishlist],
        garmentMap,
      }),
      {
        selectedOutfitId: '',
        selectedItemIds: [],
        pickerTab: 'pieces',
        fromStudioLook: false,
      }
    );
  });

  it('keeps unresolved outfit garment ids in ownedIds unchanged', () => {
    const garments = makeGarments([1]);
    const garmentMap = buildCalendarGarmentMap({ garments });
    const unresolvedOutfit = { id: 120, title: 'Legacy Look', item_ids: [999] };

    assert.deepEqual(splitOutfitWishlistItemIds(unresolvedOutfit, garmentMap), {
      ownedIds: [999],
      wishlistIds: [],
      inactiveIds: [],
    });

    assert.deepEqual(
      resolveNewCalendarEntrySelection({
        selectedDate: '2026-12-24',
        todayStr: '2026-12-24',
        closetKey: 'closet-a',
        activeGarments: garments,
        outfits: [unresolvedOutfit],
        garmentMap,
      }),
      {
        selectedOutfitId: '120',
        selectedItemIds: [999],
        pickerTab: 'outfits',
        fromStudioLook: false,
      }
    );
  });
});
