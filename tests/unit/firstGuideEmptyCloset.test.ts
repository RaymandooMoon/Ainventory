import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countWornCalendarEntriesWithActivity,
  createInitialFirstGuideState,
  getFirstGuidePresentation,
  hasExistingWearActivity,
  isEmptyClosetCount,
  isWornCalendarEntryWithActivity,
  resolveFirstGuideAction,
  transitionFirstGuideState,
} from '../../src/services/firstGuide.ts';

test('empty closet makes step 1 CTA enabled Add clothes across tabs and leaves 1+ garments unchanged', () => {
  const lookState = createInitialFirstGuideState({ isSample: false });
  assert.equal(isEmptyClosetCount(0), true);
  assert.equal(isEmptyClosetCount(1), false);
  assert.equal(isEmptyClosetCount(undefined), false);

  for (const activeTab of ['outfits', 'closet', 'calendar', 'stats']) {
    const emptyView = getFirstGuidePresentation({
      state: lookState,
      isSample: false,
      activeTab,
      hasCurrentLook: false,
      garmentCount: 0,
    });
    assert.ok(emptyView);
    assert.equal(emptyView.ctaDisabled, false);
    assert.equal(emptyView.cta.ko, '옷 추가하기');
    assert.equal(emptyView.cta.en, 'Add clothes');
    assert.equal(emptyView.ctaAction, 'add_clothes');

    assert.equal(
      resolveFirstGuideAction({
        step: 'look',
        activeTab,
        hasCurrentLook: false,
        garmentCount: 0,
      }),
      'add_clothes'
    );
  }

  // With 1+ garments, behavior matches omitting garmentCount.
  for (const activeTab of ['outfits', 'closet']) {
    for (const hasCurrentLook of [false, true]) {
      const withOne = getFirstGuidePresentation({
        state: lookState,
        isSample: false,
        activeTab,
        hasCurrentLook,
        garmentCount: 1,
      });
      const omitted = getFirstGuidePresentation({
        state: lookState,
        isSample: false,
        activeTab,
        hasCurrentLook,
      });
      assert.deepEqual(withOne, omitted);
    }
  }

  assert.equal(
    resolveFirstGuideAction({
      step: 'look',
      activeTab: 'outfits',
      hasCurrentLook: false,
      garmentCount: 1,
    }),
    'noop'
  );
  assert.equal(
    resolveFirstGuideAction({
      step: 'look',
      activeTab: 'outfits',
      hasCurrentLook: true,
      garmentCount: 1,
    }),
    'confirm_look'
  );
  assert.equal(
    resolveFirstGuideAction({
      step: 'look',
      activeTab: 'closet',
      hasCurrentLook: false,
      garmentCount: 1,
    }),
    'go_outfits'
  );

  // Record and result steps are unaffected by garmentCount: 0.
  const recordState = transitionFirstGuideState(lookState, {
    type: 'LOOK_CONFIRMED',
    itemIds: [1],
  });
  const recordView = getFirstGuidePresentation({
    state: recordState,
    isSample: false,
    activeTab: 'outfits',
    hasCurrentLook: false,
    garmentCount: 0,
  });
  assert.equal(recordView?.cta.ko, '오늘 기록하기');
  assert.equal(recordView?.ctaAction, 'open_today_record');
  assert.equal(
    resolveFirstGuideAction({
      step: 'record',
      activeTab: 'outfits',
      hasCurrentLook: false,
      garmentCount: 0,
    }),
    'open_today_record'
  );
});

test('only a worn entry with at least one garment or outfit counts as existing wear activity', () => {
  assert.equal(isWornCalendarEntryWithActivity({ status: 'planned', item_ids: [1] }), false);
  assert.equal(isWornCalendarEntryWithActivity({ status: 'planned', outfit_id: 2 }), false);
  assert.equal(isWornCalendarEntryWithActivity({ status: 'worn', item_ids: [], outfit_id: null }), false);
  assert.equal(
    isWornCalendarEntryWithActivity({ status: 'worn', item_ids: [0, -3, ''], outfit_id: 0 }),
    false
  );
  assert.equal(isWornCalendarEntryWithActivity({ status: '', item_ids: [1] }), false);
  assert.equal(isWornCalendarEntryWithActivity({ item_ids: [1] }), false);
  assert.equal(isWornCalendarEntryWithActivity(null), false);

  assert.equal(isWornCalendarEntryWithActivity({ status: 'worn', item_ids: [1] }), true);
  assert.equal(isWornCalendarEntryWithActivity({ status: 'WORN', item_ids: ['9'] }), true);
  assert.equal(isWornCalendarEntryWithActivity({ status: 'worn', item_ids: [], outfit_id: 4 }), true);

  const plannedOnly = [
    { status: 'planned', item_ids: [1, 2], outfit_id: null },
    { status: 'planned', item_ids: [], outfit_id: 5 },
    { status: 'worn', item_ids: [], outfit_id: null },
  ];
  assert.equal(countWornCalendarEntriesWithActivity(plannedOnly), 0);
  assert.equal(
    hasExistingWearActivity({
      garments: [{ id: 1, wear_count: 0 }],
      calendarEntries: plannedOnly,
      calendarEntryCount: plannedOnly.length,
    }),
    false
  );
  assert.equal(
    createInitialFirstGuideState({
      isSample: false,
      garments: [{ id: 1, wear_count: 0 }],
      calendarEntries: plannedOnly,
    }).step,
    'look'
  );

  const withWornGarment = [
    { status: 'planned', item_ids: [1] },
    { status: 'worn', item_ids: [3], outfit_id: null },
  ];
  assert.equal(countWornCalendarEntriesWithActivity(withWornGarment), 1);
  assert.equal(
    createInitialFirstGuideState({
      isSample: false,
      garments: [{ id: 1, wear_count: 0 }],
      calendarEntries: withWornGarment,
    }).step,
    'done'
  );

  const withWornOutfit = [{ status: 'worn', item_ids: [], outfit_id: 8 }];
  assert.equal(
    createInitialFirstGuideState({
      isSample: false,
      garments: [],
      calendarEntries: withWornOutfit,
    }).step,
    'done'
  );

  // Sample mode still starts at look even when worn entries exist.
  assert.equal(
    createInitialFirstGuideState({
      isSample: true,
      calendarEntries: withWornGarment,
    }).step,
    'look'
  );
});
