import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALL_INACTIVE_OUTFIT_EN,
  ALL_INACTIVE_OUTFIT_KO,
  buildCalendarDrawerInitialState,
  resolveNewCalendarEntrySelection,
  splitOutfitWishlistItemIds,
} from '../../src/components/calendar/calendarHelpers.js';
import {
  buildDemoOutfitItemsMap,
  listDemoCalendarLogs,
  saveDemoCalendarLog,
  saveDemoCalendarLogWithResult,
} from '../../src/services/demoCalendarStore.ts';
import { getLocalTodayIso } from '../../src/shared/calendarDateRules.js';

function withMockLocalStorage<T>(fn: () => T): T {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  try {
    return fn();
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
}

describe('Calendar inactive garment rules', () => {
  const garmentMap = new Map<
    number,
    { id: number; name: string; status: string; is_wishlist?: boolean }
  >([
    [1, { id: 1, name: 'Active Coat', status: 'active' }],
    [2, { id: 2, name: 'Donated Knit', status: 'donated' }],
    [3, { id: 3, name: 'Sold Boots', status: 'sold' }],
    [4, { id: 4, name: 'Archived Pants', status: 'archived' }],
    [5, { id: 5, name: 'Wish Bag', status: 'wishlist', is_wishlist: true }],
  ]);

  it('splits donated, sold, and archived garments into inactiveIds unless keepInactive is true', () => {
    const outfit = { id: 10, item_ids: [1, 2, 3, 4, 5, 99, 2] };

    assert.deepEqual(splitOutfitWishlistItemIds(outfit, garmentMap), {
      ownedIds: [1, 99],
      wishlistIds: [5],
      inactiveIds: [2, 3, 4],
    });

    assert.deepEqual(splitOutfitWishlistItemIds(outfit, garmentMap, { keepInactive: true }), {
      ownedIds: [1, 2, 3, 4, 99],
      wishlistIds: [5],
      inactiveIds: [],
    });

    assert.deepEqual(
      splitOutfitWishlistItemIds({
        id: 11,
        item_ids: [2, 3],
        items: [
          { id: 2, status: 'donated' },
          { id: 3, status: 'sold' },
        ],
      }),
      {
        ownedIds: [],
        wishlistIds: [],
        inactiveIds: [2, 3],
      }
    );
  });

  it('skips all-inactive outfits for new selections while keeping garments when editing past entries', () => {
    const today = getLocalTodayIso();
    const outfits = [
      { id: 20, item_ids: [2, 3] },
      { id: 21, item_ids: [1, 4] },
    ];

    assert.deepEqual(
      resolveNewCalendarEntrySelection({
        selectedDate: today,
        todayStr: today,
        activeGarments: [{ id: 1, status: 'active' }],
        outfits,
        garmentMap,
        currentLookItemIds: [],
      }),
      {
        selectedOutfitId: '21',
        selectedItemIds: [1],
        pickerTab: 'outfits',
        fromStudioLook: false,
      }
    );

    assert.deepEqual(
      resolveNewCalendarEntrySelection({
        selectedDate: today,
        todayStr: today,
        activeGarments: [],
        outfits: [{ id: 20, item_ids: [2, 3, 4] }],
        garmentMap,
        currentLookItemIds: [],
      }),
      {
        selectedOutfitId: '',
        selectedItemIds: [],
        pickerTab: 'pieces',
        fromStudioLook: false,
      }
    );

    const editingState = buildCalendarDrawerInitialState({
      selectedDate: '2026-01-10',
      todayStr: today,
      outfits,
      garmentMap,
      dateEntries: [
        {
          id: 77,
          worn_date: '2026-01-10',
          outfit_id: 20,
          item_ids: [2, 3],
          status: 'worn',
          note: 'past look',
        },
      ],
    });
    assert.equal(editingState.activeEntryKey, '77');
    assert.deepEqual(editingState.selectedItemIds, [2, 3]);
    assert.equal(ALL_INACTIVE_OUTFIT_KO, '기부하거나 정리한 옷만 있는 코디예요. 지금 옷장에 있는 옷을 골라 주세요.');
    assert.equal(
      ALL_INACTIVE_OUTFIT_EN,
      'This outfit only has clothes you donated, sold or archived. Choose pieces that are in your closet now.'
    );
  });

  it('enforces inactive rules in demoCalendarStore without a server and preserves past edits', () => {
    const today = getLocalTodayIso();
    const outfits = [
      { id: 30, item_ids: [2, 3] },
      { id: 31, item_ids: [1, 2, 4] },
      { id: 32, item_ids: [2, 5] },
    ];
    const outfitItemsById = buildDemoOutfitItemsMap(outfits);

    withMockLocalStorage(() => {
      const blockedOutfit = saveDemoCalendarLogWithResult(
        {
          closet_owner: 'sample',
          worn_date: today,
          outfit_id: 30,
          item_ids: [],
          status: 'worn',
          weather_summary: '',
          temp_c: null,
          note: 'all inactive',
        },
        { garmentMap, outfitItemsById }
      );
      assert.deepEqual(blockedOutfit, {
        ok: false,
        code: 'GARMENT_INACTIVE',
        skipped_inactive_ids: [2, 3],
      });
      assert.equal(listDemoCalendarLogs('sample').length, 0);

      const blockedWishlistMixed = saveDemoCalendarLogWithResult(
        {
          closet_owner: 'sample',
          worn_date: today,
          outfit_id: 32,
          item_ids: [],
          status: 'worn',
          weather_summary: '',
          temp_c: null,
          note: 'wishlist and inactive',
        },
        { garmentMap, outfitItemsById }
      );
      assert.deepEqual(blockedWishlistMixed, {
        ok: false,
        code: 'WISHLIST',
        skipped_inactive_ids: [2],
      });
      assert.equal(listDemoCalendarLogs('sample').length, 0);

      const mixedSaved = saveDemoCalendarLogWithResult(
        {
          closet_owner: 'sample',
          worn_date: today,
          outfit_id: 31,
          item_ids: [],
          status: 'worn',
          weather_summary: '',
          temp_c: null,
          note: 'mixed',
        },
        { garmentMap, outfitItemsById }
      );
      assert.equal(mixedSaved.ok, true);
      if (mixedSaved.ok) {
        assert.equal(mixedSaved.row.outfit_id, 31);
        assert.deepEqual(mixedSaved.row.item_ids, [1]);
        assert.deepEqual(mixedSaved.skipped_inactive_ids, [2, 4]);
      }

      const preFilteredMixed = saveDemoCalendarLogWithResult(
        {
          closet_owner: 'sample',
          worn_date: today,
          outfit_id: 31,
          item_ids: [1],
          status: 'planned',
          weather_summary: '',
          temp_c: null,
          note: 'mixed prefiltered',
        },
        { garmentMap, outfitItemsById }
      );
      assert.equal(preFilteredMixed.ok, true);
      if (preFilteredMixed.ok) {
        assert.deepEqual(preFilteredMixed.row.item_ids, [1]);
        assert.deepEqual(preFilteredMixed.skipped_inactive_ids, [2, 4]);
      }

      const directBlocked = saveDemoCalendarLog(
        {
          closet_owner: 'sample',
          worn_date: today,
          outfit_id: null,
          item_ids: [2, 4],
          status: 'worn',
          weather_summary: '',
          temp_c: null,
          note: 'direct inactive',
        },
        { garmentMap, outfitItemsById }
      );
      assert.equal(directBlocked, null);

      const existingPast = saveDemoCalendarLog({
        closet_owner: 'sample',
        worn_date: '2026-01-10',
        outfit_id: 30,
        item_ids: [2, 3],
        status: 'worn',
        weather_summary: '',
        temp_c: null,
        note: 'historical',
      });
      assert.ok(existingPast);

      const editedPast = saveDemoCalendarLogWithResult(
        {
          ...existingPast,
          note: 'historical updated',
        },
        { garmentMap, outfitItemsById }
      );
      assert.equal(editedPast.ok, true);
      if (editedPast.ok) {
        assert.deepEqual(editedPast.row.item_ids, [2, 3]);
        assert.deepEqual(editedPast.skipped_inactive_ids, []);
        assert.equal(editedPast.row.note, 'historical updated');
      }
    });
  });
});
