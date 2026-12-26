import assert from 'node:assert/strict';
import { isSampleGarmentUnworn } from '../../src/shared/sampleWearRule.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  FIRST_GUIDE_SAMPLE_SESSION_KEY,
  FIRST_GUIDE_STORAGE_PREFIX,
  buildFirstGuideMemberStorageKey,
  buildFirstGuideResultMessage,
  canCompleteRecordStep,
  clearAllFirstGuideStates,
  computeGuideSaveResult,
  createDifferentClosetSaveResult,
  createInitialFirstGuideState,
  doesSaveEventMatchScope,
  getFirstGuidePresentation,
  hasExistingWearActivity,
  loadStoredFirstGuideState,
  saveFirstGuideState,
  transitionFirstGuideState,
} from '../../src/services/firstGuide.ts';
import {
  buildDemoOutfitItemsMap,
  hasUnresolvedWearCounts,
  saveDemoCalendarLog,
  withDemoWearLogs,
} from '../../src/services/demoCalendarStore.ts';
import {
  computeWardrobeUtilization,
  isGarmentWorn,
  sumGarmentWearCounts,
} from '../../src/utils/wardrobeUtilization.ts';
import { buildInitialStudioSlots } from '../../src/components/studio/outfitStudioSlots.ts';
import {
  STANDALONE_SAMPLE_GARMENTS,
  handleStandaloneApiFallback,
} from '../../src/utils/standaloneFallback.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key) ?? null : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    get length(): number {
      return map.size;
    },
    key(index: number): string | null {
      return Array.from(map.keys())[index] ?? null;
    },
    keys(): string[] {
      return Array.from(map.keys());
    },
  };
}

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('state machine advances look -> record -> result -> done only on real events', () => {
  const start = createInitialFirstGuideState({ isSample: false, now: '2026-12-24T00:00:00.000Z' });
  assert.equal(start.step, 'look');

  // Cannot skip ahead from look.
  const skippedToResult = transitionFirstGuideState(start, {
    type: 'ENTRY_SAVED',
    result: {
      beforePct: 0,
      afterPct: 50,
      beforeWornCount: 0,
      afterWornCount: 1,
      totalCount: 2,
      status: 'worn',
      utilizationChanged: true,
      alreadyWornOnly: false,
      computedFromSample: false,
      confirmed: true,
      savedItemIds: [1],
    },
  });
  assert.equal(skippedToResult, start);

  // Empty look never advances.
  const emptyLook = transitionFirstGuideState(start, { type: 'LOOK_CHANGED', itemIds: [] });
  assert.equal(emptyLook, start);
  const invalidLook = transitionFirstGuideState(start, {
    type: 'LOOK_CONFIRMED',
    itemIds: [0, -2, ''],
  });
  assert.equal(invalidLook, start);

  // Real look change advances to record.
  const atRecord = transitionFirstGuideState(
    start,
    { type: 'LOOK_CHANGED', itemIds: [11, '12', 11] },
    '2026-12-24T00:01:00.000Z'
  );
  assert.equal(atRecord.step, 'record');
  assert.deepEqual(atRecord.selectedItemIds, [11, 12]);
  assert.equal(atRecord.lookConfirmedAt, '2026-12-24T00:01:00.000Z');

  // Cannot jump from record to done without saving.
  const prematureDone = transitionFirstGuideState(atRecord, { type: 'STATS_VIEWED' });
  assert.equal(prematureDone, atRecord);

  // Confirming look while already in record updates selectedItemIds without regressing.
  const updatedRecord = transitionFirstGuideState(
    atRecord,
    { type: 'LOOK_CONFIRMED', itemIds: [15] },
    '2026-12-24T00:01:30.000Z'
  );
  assert.equal(updatedRecord.step, 'record');
  assert.deepEqual(updatedRecord.selectedItemIds, [15]);

  // Saving a new worn entry for today advances record -> result.
  const saveResult = computeGuideSaveResult({
    beforeGarments: [
      { id: 15, wear_count: 0 },
      { id: 16, wear_count: 0 },
    ],
    afterGarments: [
      { id: 15, wear_count: 1 },
      { id: 16, wear_count: 0 },
    ],
    savedItemIds: [15],
    status: 'worn',
    isSample: false,
  });
  const atResult = transitionFirstGuideState(
    updatedRecord,
    {
      type: 'ENTRY_SAVED',
      result: saveResult,
      isEdit: false,
      wornDate: '2026-12-24',
      todayDate: '2026-12-24',
    },
    '2026-12-24T00:02:00.000Z'
  );
  assert.equal(atResult.step, 'result');
  assert.equal(atResult.result?.beforePct, 0);
  assert.equal(atResult.result?.afterPct, 50);

  // Viewing stats advances result -> done.
  const atDone = transitionFirstGuideState(
    atResult,
    { type: 'STATS_VIEWED' },
    '2026-12-24T00:02:30.000Z'
  );
  assert.equal(atDone.step, 'done');

  // Terminal states ignore further events.
  assert.equal(transitionFirstGuideState(atDone, { type: 'DISMISS' }), atDone);
  assert.equal(
    transitionFirstGuideState(atDone, { type: 'LOOK_CHANGED', itemIds: [1] }),
    atDone
  );
});

test('dismiss transitions any active step to dismissed and ignores later events in that state', () => {
  const lookState = createInitialFirstGuideState({ isSample: false });
  const dismissedFromLook = transitionFirstGuideState(lookState, { type: 'DISMISS' });
  assert.equal(dismissedFromLook.step, 'dismissed');
  assert.equal(
    transitionFirstGuideState(dismissedFromLook, { type: 'LOOK_CONFIRMED', itemIds: [1] }),
    dismissedFromLook
  );

  const recordState = transitionFirstGuideState(lookState, {
    type: 'LOOK_CONFIRMED',
    itemIds: [1],
  });
  assert.equal(transitionFirstGuideState(recordState, { type: 'DISMISS' }).step, 'dismissed');
});

test('storage isolates members, closets, and sample sessionStorage key, and clears member keys', () => {
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const opts = { localStorage: local, sessionStorage: session };

  const member1ClosetA = { memberId: 101, closet: 'closet_a', isSample: false };
  const member1ClosetB = { memberId: 101, closet: 'closet_b', isSample: false };
  const member2ClosetA = { memberId: 202, closet: 'closet_a', isSample: false };
  const sampleScope = { memberId: 'sample', closet: 'sample', isSample: true };

  assert.notEqual(
    buildFirstGuideMemberStorageKey(member1ClosetA),
    buildFirstGuideMemberStorageKey(member1ClosetB)
  );
  assert.notEqual(
    buildFirstGuideMemberStorageKey(member1ClosetA),
    buildFirstGuideMemberStorageKey(member2ClosetA)
  );
  assert.equal(buildFirstGuideMemberStorageKey(sampleScope), null);

  const stateRecord = transitionFirstGuideState(
    createInitialFirstGuideState({ isSample: false }),
    { type: 'LOOK_CONFIRMED', itemIds: [7] }
  );
  const stateDismissed = transitionFirstGuideState(
    createInitialFirstGuideState({ isSample: false }),
    { type: 'DISMISS' }
  );
  const stateSample = transitionFirstGuideState(
    createInitialFirstGuideState({ isSample: true }),
    { type: 'LOOK_CHANGED', itemIds: [9001] }
  );

  saveFirstGuideState(member1ClosetA, stateRecord, opts);
  saveFirstGuideState(member2ClosetA, stateDismissed, opts);
  saveFirstGuideState(sampleScope, stateSample, opts);

  assert.equal(loadStoredFirstGuideState(member1ClosetA, opts)?.step, 'record');
  assert.equal(loadStoredFirstGuideState(member1ClosetB, opts), null);
  assert.equal(loadStoredFirstGuideState(member2ClosetA, opts)?.step, 'dismissed');
  assert.equal(loadStoredFirstGuideState(sampleScope, opts)?.step, 'record');

  // Sample mode stays in sessionStorage under its own key only.
  assert.ok(session.getItem(FIRST_GUIDE_SAMPLE_SESSION_KEY));
  assert.equal(local.keys().some((k) => k.includes('sample')), false);
  assert.equal(local.keys().every((k) => k.startsWith(`${FIRST_GUIDE_STORAGE_PREFIX}:`)), true);

  // Unrelated localStorage key survives clearing member first-guide states.
  local.setItem('unrelated_key', 'keep_me');
  clearAllFirstGuideStates(opts);

  assert.equal(loadStoredFirstGuideState(member1ClosetA, opts), null);
  assert.equal(loadStoredFirstGuideState(member2ClosetA, opts), null);
  assert.equal(local.getItem('unrelated_key'), 'keep_me');
  // Sample sessionStorage key is separate and untouched by member clear.
  assert.equal(loadStoredFirstGuideState(sampleScope, opts)?.step, 'record');
});

test('existing member with any wear record or calendar entry starts at done; sample mode starts at look', () => {
  assert.equal(hasExistingWearActivity({ garments: [{ id: 1, wear_count: 0 }] }), false);
  assert.equal(hasExistingWearActivity({ garments: [{ id: 1, wear_count: 1 }] }), true);
  assert.equal(hasExistingWearActivity({ garments: [], calendarEntryCount: 1 }), true);

  assert.equal(
    createInitialFirstGuideState({
      isSample: false,
      garments: [{ id: 1, wear_count: 3 }],
    }).step,
    'done'
  );
  assert.equal(
    createInitialFirstGuideState({
      isSample: false,
      garments: [{ id: 1, wear_count: 0 }],
      calendarEntryCount: 2,
    }).step,
    'done'
  );
  assert.equal(
    createInitialFirstGuideState({
      isSample: false,
      garments: [{ id: 1, wear_count: 0 }],
      calendarEntryCount: 0,
    }).step,
    'look'
  );
  // Sample closet items often have seeded wear_count > 0; new sample visitors still start at look.
  assert.equal(
    createInitialFirstGuideState({
      isSample: true,
      garments: [{ id: 9001, wear_count: 5 }],
      calendarEntryCount: 1,
    }).step,
    'look'
  );
});

test('shared utilization helper computes real worn/unworn counts and percentages', () => {
  assert.deepEqual(computeWardrobeUtilization([]), {
    totalCount: 0,
    wornCount: 0,
    unwornCount: 0,
    utilizationPct: 0,
  });

  const sample = [
    { id: 1, wear_count: 2 },
    { id: 2, wear_count: 0 },
    { id: 3, wear_count: null },
    { id: 4, wear_count: '1' },
    { id: 5, wear_count: -1 },
  ];
  assert.equal(isGarmentWorn(sample[0]), true);
  assert.equal(isGarmentWorn(sample[2]), false);
  assert.equal(isGarmentWorn(sample[3]), true);
  assert.equal(isGarmentWorn(sample[4]), false);
  assert.equal(sumGarmentWearCounts(sample), 3);

  assert.deepEqual(computeWardrobeUtilization(sample), {
    totalCount: 5,
    wornCount: 2,
    unwornCount: 3,
    utilizationPct: 40,
  });
});

test('computeGuideSaveResult handles real wear, already worn, planned, and never estimates without an increased after snapshot', () => {
  const before = [
    { id: 1, wear_count: 2 },
    { id: 2, wear_count: 0 },
    { id: 3, wear_count: 0 },
    { id: 4, wear_count: 0 },
  ];

  // Real member: server incremented wear_count on item 2.
  const realMoved = computeGuideSaveResult({
    beforeGarments: before,
    afterGarments: [
      { id: 1, wear_count: 2 },
      { id: 2, wear_count: 1 },
      { id: 3, wear_count: 0 },
      { id: 4, wear_count: 0 },
    ],
    savedItemIds: [2],
    status: 'worn',
    isSample: false,
  });
  assert.equal(realMoved.beforePct, 25);
  assert.equal(realMoved.afterPct, 50);
  assert.equal(realMoved.utilizationChanged, true);
  assert.equal(realMoved.alreadyWornOnly, false);
  assert.equal(realMoved.computedFromSample, false);
  assert.equal(realMoved.confirmed, true);

  // Real member: saved item 1 which was already worn before and wear count went up.
  const realAlreadyWorn = computeGuideSaveResult({
    beforeGarments: before,
    afterGarments: [
      { id: 1, wear_count: 3 },
      { id: 2, wear_count: 0 },
      { id: 3, wear_count: 0 },
      { id: 4, wear_count: 0 },
    ],
    savedItemIds: [1],
    status: 'worn',
    isSample: false,
  });
  assert.equal(realAlreadyWorn.beforePct, 25);
  assert.equal(realAlreadyWorn.afterPct, 25);
  assert.equal(realAlreadyWorn.utilizationChanged, false);
  assert.equal(realAlreadyWorn.alreadyWornOnly, true);
  assert.equal(realAlreadyWorn.computedFromSample, false);
  assert.equal(realAlreadyWorn.confirmed, true);

  // Real member: garments could not be re-read (offline / error).
  const realOfflineNull = computeGuideSaveResult({
    beforeGarments: before,
    afterGarments: null,
    savedItemIds: [2],
    status: 'worn',
    isSample: false,
  });
  assert.equal(realOfflineNull.confirmed, false);
  assert.equal(realOfflineNull.alreadyWornOnly, false);
  assert.equal(realOfflineNull.utilizationChanged, false);
  assert.equal(realOfflineNull.computedFromSample, false);

  const realOfflineUndefined = computeGuideSaveResult({
    beforeGarments: before,
    savedItemIds: [2],
    status: 'worn',
    isSample: false,
  });
  assert.equal(realOfflineUndefined.confirmed, false);
  assert.equal(realOfflineUndefined.alreadyWornOnly, false);

  // Real member: re-read succeeded, but wear count did not go up.
  const realNoIncrease = computeGuideSaveResult({
    beforeGarments: before,
    afterGarments: before,
    savedItemIds: [1],
    status: 'worn',
    isSample: false,
  });
  assert.equal(realNoIncrease.confirmed, false);
  assert.equal(realNoIncrease.alreadyWornOnly, false);
  assert.equal(realNoIncrease.utilizationChanged, false);
  assert.equal(realNoIncrease.computedFromSample, false);

  const realLowerCount = computeGuideSaveResult({
    beforeGarments: before,
    afterGarments: [
      { id: 1, wear_count: 1 },
      { id: 2, wear_count: 0 },
      { id: 3, wear_count: 0 },
      { id: 4, wear_count: 0 },
    ],
    savedItemIds: [1],
    status: 'worn',
    isSample: false,
  });
  assert.equal(realLowerCount.confirmed, false);
  assert.equal(realLowerCount.alreadyWornOnly, false);

  // Storage round-trip preserves confirmed: false and fails closed for legacy unconfirmed entries.
  const local = createMemoryStorage();
  const scope = { memberId: 303, closet: 'closet_c', isSample: false };
  const recordState = transitionFirstGuideState(
    createInitialFirstGuideState({ isSample: false }),
    { type: 'LOOK_CONFIRMED', itemIds: [2] }
  );
  saveFirstGuideState(
    scope,
    transitionFirstGuideState(recordState, {
      type: 'ENTRY_SAVED',
      result: realOfflineNull,
      isEdit: false,
      wornDate: '2026-12-24',
      todayDate: '2026-12-24',
    }),
    { localStorage: local }
  );
  const reloadedUnconfirmed = loadStoredFirstGuideState(scope, { localStorage: local });
  assert.equal(reloadedUnconfirmed?.result?.confirmed, false);
  assert.equal(reloadedUnconfirmed?.result?.alreadyWornOnly, false);

  const legacyKey = buildFirstGuideMemberStorageKey(scope);
  assert.ok(legacyKey);
  local.setItem(
    legacyKey,
    JSON.stringify({
      version: 1,
      step: 'result',
      selectedItemIds: [1],
      lookConfirmedAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T00:01:00.000Z',
      result: {
        beforePct: 25,
        afterPct: 25,
        beforeWornCount: 1,
        afterWornCount: 1,
        totalCount: 4,
        status: 'worn',
        utilizationChanged: false,
        alreadyWornOnly: true,
        computedFromSample: false,
        savedItemIds: [1],
      },
    })
  );
  const reloadedLegacy = loadStoredFirstGuideState(scope, { localStorage: local });
  assert.equal(reloadedLegacy?.result?.confirmed, false);
  assert.equal(reloadedLegacy?.result?.alreadyWornOnly, false);

  // Planned save does not move utilization.
  const planned = computeGuideSaveResult({
    beforeGarments: before,
    afterGarments: before,
    savedItemIds: [2],
    status: 'planned',
    isSample: true,
  });
  assert.equal(planned.beforePct, 25);
  assert.equal(planned.afterPct, 25);
  assert.equal(planned.status, 'planned');
  assert.equal(planned.computedFromSample, false);
  assert.equal(planned.confirmed, true);

  // Sample mode without an increased after snapshot does NOT run a separate estimate path.
  const sampleNoIncrease = computeGuideSaveResult({
    beforeGarments: before,
    afterGarments: before,
    savedItemIds: [2, 3],
    status: 'worn',
    isSample: true,
  });
  assert.equal(sampleNoIncrease.beforePct, 25);
  assert.equal(sampleNoIncrease.afterPct, 25);
  assert.equal(sampleNoIncrease.beforeWornCount, 1);
  assert.equal(sampleNoIncrease.afterWornCount, 1);
  assert.equal(sampleNoIncrease.utilizationChanged, false);
  assert.equal(sampleNoIncrease.alreadyWornOnly, false);
  assert.equal(sampleNoIncrease.computedFromSample, false);
  assert.equal(sampleNoIncrease.confirmed, false);

  // Sample mode with a real increased after snapshot (e.g. from withDemoWearLogs) confirms accurately.
  const sampleWithSnapshot = computeGuideSaveResult({
    beforeGarments: before,
    afterGarments: [
      { id: 1, wear_count: 2 },
      { id: 2, wear_count: 1 },
      { id: 3, wear_count: 1 },
      { id: 4, wear_count: 0 },
    ],
    savedItemIds: [2, 3],
    status: 'worn',
    isSample: true,
  });
  assert.equal(sampleWithSnapshot.beforePct, 25);
  assert.equal(sampleWithSnapshot.afterPct, 75);
  assert.equal(sampleWithSnapshot.beforeWornCount, 1);
  assert.equal(sampleWithSnapshot.afterWornCount, 3);
  assert.equal(sampleWithSnapshot.utilizationChanged, true);
  assert.equal(sampleWithSnapshot.computedFromSample, false);
  assert.equal(sampleWithSnapshot.confirmed, true);

  // Sample mode where saved items were already worn and after snapshot wear_count increased.
  const sampleAlreadyWorn = computeGuideSaveResult({
    beforeGarments: [
      { id: 1, wear_count: 2 },
      { id: 2, wear_count: 3 },
    ],
    afterGarments: [
      { id: 1, wear_count: 3 },
      { id: 2, wear_count: 3 },
    ],
    savedItemIds: [1],
    status: 'worn',
    isSample: true,
  });
  assert.equal(sampleAlreadyWorn.beforePct, 100);
  assert.equal(sampleAlreadyWorn.afterPct, 100);
  assert.equal(sampleAlreadyWorn.alreadyWornOnly, true);
  assert.equal(sampleAlreadyWorn.computedFromSample, false);
  assert.equal(sampleAlreadyWorn.confirmed, true);
});

test('both ko and en copy exist for every step, variant, and sample label', () => {
  const lookOtherTab = getFirstGuidePresentation({
    state: createInitialFirstGuideState({ isSample: false }),
    isSample: false,
    activeTab: 'closet',
    hasCurrentLook: true,
  });
  assert.ok(lookOtherTab);
  assert.equal(lookOtherTab.progressLabel, '1/3');
  assert.equal(lookOtherTab.message.ko, '마음에 드는 코디를 입혀 보세요');
  assert.equal(lookOtherTab.message.en, 'Try a look you like');
  assert.ok(lookOtherTab.cta.ko.length > 0);
  assert.ok(lookOtherTab.cta.en.length > 0);
  assert.equal(lookOtherTab.skipLabel.ko, '건너뛰기');
  assert.ok(lookOtherTab.skipLabel.en.length > 0);
  assert.equal(lookOtherTab.sampleLabel, null);

  const lookReadyConfirm = getFirstGuidePresentation({
    state: createInitialFirstGuideState({ isSample: true }),
    isSample: true,
    activeTab: 'outfits',
    hasCurrentLook: true,
  });
  assert.ok(lookReadyConfirm);
  assert.equal(lookReadyConfirm.cta.ko, '이 코디로 할게요');
  assert.equal(lookReadyConfirm.ctaDisabled, false);
  assert.equal(lookReadyConfirm.sampleLabel?.ko, '샘플 옷장');
  assert.ok((lookReadyConfirm.sampleLabel?.en ?? '').length > 0);

  const lookNoItems = getFirstGuidePresentation({
    state: createInitialFirstGuideState({ isSample: false }),
    isSample: false,
    activeTab: 'outfits',
    hasCurrentLook: false,
  });
  assert.equal(lookNoItems?.ctaDisabled, true);

  const recordState = transitionFirstGuideState(createInitialFirstGuideState({ isSample: true }), {
    type: 'LOOK_CONFIRMED',
    itemIds: [1],
  });
  const recordView = getFirstGuidePresentation({
    state: recordState,
    isSample: true,
    activeTab: 'outfits',
    hasCurrentLook: true,
  });
  assert.ok(recordView);
  assert.equal(recordView.progressLabel, '2/3');
  assert.equal(recordView.message.ko, '오늘 입었다고 기록해요');
  assert.equal(recordView.message.en, 'Mark it worn today');
  assert.equal(recordView.sampleLabel?.ko, '샘플 옷장');

  const resultVariants = [
    computeGuideSaveResult({
      beforeGarments: [{ id: 1, wear_count: 0 }, { id: 2, wear_count: 0 }],
      afterGarments: [{ id: 1, wear_count: 1 }, { id: 2, wear_count: 0 }],
      savedItemIds: [1],
      status: 'worn',
      isSample: false,
    }),
    computeGuideSaveResult({
      beforeGarments: [{ id: 1, wear_count: 2 }],
      afterGarments: [{ id: 1, wear_count: 3 }],
      savedItemIds: [1],
      status: 'worn',
      isSample: false,
    }),
    computeGuideSaveResult({
      beforeGarments: [{ id: 1, wear_count: 0 }, { id: 2, wear_count: 0 }],
      afterGarments: [{ id: 1, wear_count: 0 }, { id: 2, wear_count: 0 }],
      savedItemIds: [1],
      status: 'worn',
      isSample: true,
    }),
    computeGuideSaveResult({
      beforeGarments: [{ id: 1, wear_count: 2 }],
      afterGarments: [{ id: 1, wear_count: 2 }],
      savedItemIds: [1],
      status: 'worn',
      isSample: true,
    }),
    computeGuideSaveResult({
      beforeGarments: [{ id: 1, wear_count: 0 }],
      afterGarments: [{ id: 1, wear_count: 0 }],
      savedItemIds: [1],
      status: 'planned',
      isSample: true,
    }),
    computeGuideSaveResult({
      beforeGarments: [{ id: 1, wear_count: 2 }],
      afterGarments: null,
      savedItemIds: [1],
      status: 'worn',
      isSample: false,
    }),
    computeGuideSaveResult({
      beforeGarments: [{ id: 1, wear_count: 2 }],
      afterGarments: [{ id: 1, wear_count: 2 }],
      savedItemIds: [1],
      status: 'worn',
      isSample: false,
    }),
  ];

  for (const result of resultVariants) {
    if (result.status === 'planned') {
      const msg = buildFirstGuideResultMessage(result, true);
      assert.match(msg.ko, /예정/);
      assert.match(msg.ko, /착용/);
      assert.match(msg.en, /plan/i);
      assert.match(msg.en, /worn/i);
      continue;
    }
    const view = getFirstGuidePresentation({
      state: transitionFirstGuideState(recordState, {
        type: 'ENTRY_SAVED',
        result,
        isEdit: false,
        wornDate: '2026-12-24',
        todayDate: '2026-12-24',
      }),
      isSample: result.computedFromSample,
      activeTab: 'calendar',
      hasCurrentLook: true,
    });
    assert.ok(view);
    assert.equal(view.progressLabel, '3/3');
    assert.equal(view.cta.ko, '내 통계 보기');
    assert.ok(view.cta.en.length > 0);
    assert.ok(view.message.ko.length > 0);
    assert.ok(view.message.en.length > 0);
  }

  const unchangedReal = getFirstGuidePresentation({
    state: transitionFirstGuideState(recordState, {
      type: 'ENTRY_SAVED',
      result: resultVariants[1],
      isEdit: false,
      wornDate: '2026-12-24',
      todayDate: '2026-12-24',
    }),
    isSample: false,
    activeTab: 'calendar',
    hasCurrentLook: true,
  });
  assert.match(unchangedReal?.message.ko ?? '', /이미 입은 적 있는 옷이라 활용률은 그대로예요\. 입은 횟수가 늘었어요\./);
  assert.match(unchangedReal?.message.en ?? '', /^Utilization 100% → 100%/);

  const sampleUnconfirmedView = getFirstGuidePresentation({
    state: transitionFirstGuideState(recordState, {
      type: 'ENTRY_SAVED',
      result: resultVariants[2],
      isEdit: false,
      wornDate: '2026-12-24',
      todayDate: '2026-12-24',
    }),
    isSample: true,
    activeTab: 'calendar',
    hasCurrentLook: true,
  });
  assert.equal(
    sampleUnconfirmedView?.message.ko,
    '기록은 저장했어요. 활용률은 아직 다시 확인하지 못했어요.'
  );
  assert.equal(/\d/.test(sampleUnconfirmedView?.message.ko ?? ''), false);

  const differentClosetView = getFirstGuidePresentation({
    state: transitionFirstGuideState(recordState, {
      type: 'ENTRY_SAVED',
      result: createDifferentClosetSaveResult([1]),
      isEdit: false,
      wornDate: '2026-12-24',
      todayDate: '2026-12-24',
    }),
    isSample: false,
    activeTab: 'calendar',
    hasCurrentLook: true,
  });
  assert.equal(
    differentClosetView?.message.ko,
    '기록했어요. 활용률은 이 옷장의 통계에서 볼 수 있어요.'
  );
  assert.equal(
    differentClosetView?.message.en,
    "Logged. You can view utilization in this closet's stats."
  );
  assert.equal(/\d/.test(differentClosetView?.message.ko ?? ''), false);
  assert.equal(/\d/.test(differentClosetView?.message.en ?? ''), false);

  for (const unconfirmedResult of [resultVariants[5], resultVariants[6]]) {
    const unconfirmedView = getFirstGuidePresentation({
      state: transitionFirstGuideState(recordState, {
        type: 'ENTRY_SAVED',
        result: unconfirmedResult,
        isEdit: false,
        wornDate: '2026-12-24',
        todayDate: '2026-12-24',
      }),
      isSample: false,
      activeTab: 'calendar',
      hasCurrentLook: true,
    });
    assert.equal(
      unconfirmedView?.message.ko,
      '기록은 저장했어요. 활용률은 아직 다시 확인하지 못했어요.'
    );
    assert.equal(
      unconfirmedView?.message.en,
      'Your record is saved. We could not re-check your usage rate yet.'
    );
    assert.equal(/\d/.test(unconfirmedView?.message.ko ?? ''), false);
    assert.equal(/\d/.test(unconfirmedView?.message.en ?? ''), false);
    assert.equal(/이미 입은 적 있는 옷|입은 횟수가 늘었어요/.test(unconfirmedView?.message.ko ?? ''), false);
    assert.equal(/already worn|wear count went up/i.test(unconfirmedView?.message.en ?? ''), false);
  }
});

test('standaloneFallback removes made-up 92 and shares computeWardrobeUtilization with StatsView and StatsSvgWidgets', () => {
  const fallbackSrc = fs.readFileSync(
    path.join(ROOT, 'src/utils/standaloneFallback.ts'),
    'utf8'
  );
  assert.equal(/utilizationRate\s*=\s*totalItems\s*>\s*0\s*\?\s*92\s*:\s*0/.test(fallbackSrc), false);
  assert.equal(/unwornCount\s*:\s*0\b/.test(fallbackSrc), false);
  assert.match(fallbackSrc, /computeWardrobeUtilization\(/);

  const statsSrc = fs.readFileSync(path.join(ROOT, 'src/components/StatsView.jsx'), 'utf8');
  assert.match(statsSrc, /computeWardrobeUtilization\(/);

  const widgetsSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/stats/StatsSvgWidgets.jsx'),
    'utf8'
  );
  assert.match(widgetsSrc, /computeWardrobeUtilization\(/);
  assert.equal(
    /utilizationPct\s*=\s*totalItems\s*>\s*0\s*\?\s*Math\.round\(\(wornItems\s*\/\s*totalItems\)\s*\*\s*100\)\s*:\s*0/.test(
      widgetsSrc
    ),
    false
  );

  const memberDataSrc = fs.readFileSync(
    path.join(ROOT, 'src/services/deviceMemberData.ts'),
    'utf8'
  );
  assert.match(memberDataSrc, /clearAllFirstGuideStates\(\)/);

  const barSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/onboarding/FirstGuideBar.tsx'),
    'utf8'
  );
  assert.match(barSrc, /role="region"/);
  assert.match(barSrc, /aria-live="polite"/);
  assert.equal(/autoFocus|\.focus\(/.test(barSrc), false);

  const barCss = fs.readFileSync(
    path.join(ROOT, 'src/components/onboarding/FirstGuideBar.css'),
    'utf8'
  );
  assert.match(barCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(barCss, /min-height:\s*44px/);
  assert.match(barCss, /min-width:\s*44px/);
});

test('sample closet seeds ~1/3 unworn, includes >=2 unworn in default look, and keeps fallback analytics consistent', async () => {
  assert.ok(STANDALONE_SAMPLE_GARMENTS.length > 0);
  const expectedMetrics = computeWardrobeUtilization(STANDALONE_SAMPLE_GARMENTS);
  const expectedRuleUnworn = STANDALONE_SAMPLE_GARMENTS.filter((g) =>
    isSampleGarmentUnworn(String(g.image_url || ''))
  ).length;
  assert.equal(expectedMetrics.unwornCount, expectedRuleUnworn);
  assert.ok(expectedMetrics.unwornCount > 0);
  assert.ok(expectedMetrics.utilizationPct > 0 && expectedMetrics.utilizationPct < 100);

  const defaultSlots = buildInitialStudioSlots(STANDALONE_SAMPLE_GARMENTS, null, true);
  const defaultLookItems = Object.values(defaultSlots).filter(
    (g): g is NonNullable<typeof g> => Boolean(g)
  );
  const unwornInDefaultLook = defaultLookItems.filter((g) => !isGarmentWorn(g));
  assert.ok(unwornInDefaultLook.length >= 2);
  const unwornIds = new Set(unwornInDefaultLook.map((g) => Number(g.id)));
  assert.ok(unwornIds.has(9926));
  assert.ok(unwornIds.has(9925));
  assert.ok(unwornIds.has(9111));
  assert.ok(unwornIds.has(9231));

  const memStorage = createMemoryStorage();
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: memStorage,
  });
  try {
    // Seed an older outfit-only row to prove CalendarView and StatsView snapshots stay aligned.
    saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-20',
      outfit_id: 700,
      status: 'worn',
      item_ids: [],
      weather_summary: '',
      temp_c: null,
      note: '',
    });
    const outfitLookup = buildDemoOutfitItemsMap([{ id: 700, item_ids: [9926] }]);
    const beforeSnapshot = withDemoWearLogs(STANDALONE_SAMPLE_GARMENTS, 'sample', outfitLookup);
    const saved = saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-24',
      outfit_id: null,
      status: 'worn',
      item_ids: defaultLookItems.map((g) => Number(g.id)),
      weather_summary: '',
      temp_c: null,
      note: '',
    });
    assert.ok(saved);
    const afterSnapshot = withDemoWearLogs(STANDALONE_SAMPLE_GARMENTS, 'sample', outfitLookup);
    const statsSnapshotMetrics = computeWardrobeUtilization(afterSnapshot);
    const sampleResult = computeGuideSaveResult({
      beforeGarments: beforeSnapshot,
      afterGarments: afterSnapshot,
      savedItemIds: defaultLookItems.map((g) => Number(g.id)),
      status: 'worn',
      isSample: true,
    });
    assert.equal(sampleResult.confirmed, true);
    assert.equal(sampleResult.computedFromSample, false);
    assert.equal(sampleResult.utilizationChanged, true);
    assert.equal(sampleResult.afterWornCount, statsSnapshotMetrics.wornCount);
    assert.equal(sampleResult.afterPct, statsSnapshotMetrics.utilizationPct);
    // Item 9926 was already counted via outfit-only legacy row 700.
    assert.equal(
      sampleResult.afterWornCount,
      sampleResult.beforeWornCount + unwornInDefaultLook.length - 1
    );
    assert.ok(sampleResult.afterPct > sampleResult.beforePct);
  } finally {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }

  const analytics = await handleStandaloneApiFallback('/analytics?closet=sample');
  const summary = analytics.summary as { unwornCount: number; utilizationRate: number };
  const sleepingItems = analytics.sleepingItems as Array<{
    id: number;
    wear_count: number;
    price: number;
    cpw: number | null;
    daysUnworn: number | null;
  }>;
  const bestValueItems = analytics.bestValueItems as Array<{ wear_count: number }>;

  assert.equal(analytics.utilizationRate, expectedMetrics.utilizationPct);
  assert.equal(analytics.wornItemsCount, expectedMetrics.wornCount);
  assert.equal(summary.utilizationRate, expectedMetrics.utilizationPct);
  assert.equal(summary.unwornCount, expectedMetrics.unwornCount);
  assert.equal(sleepingItems.length, Math.min(12, expectedMetrics.unwornCount));
  assert.deepEqual(analytics.sleepingGarments, sleepingItems);
  for (const item of sleepingItems) {
    assert.equal(item.wear_count, 0);
    assert.equal(item.cpw, null);
    assert.equal('daysUnworn' in item, true);
    assert.equal(item.daysUnworn, null);
  }
  for (const item of bestValueItems) {
    assert.ok((Number(item.wear_count) || 0) > 0);
  }
});

test('reviewer point 1: CalendarView shows error toast, keeps drawer open, and skips onEntrySaved when demo save returns null', () => {
  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/services/demoCalendarStore.ts'), 'utf8');
  assert.match(storeSrc, /function writeAll\(rows:\s*DemoCalendarLog\[\]\):\s*boolean/);
  assert.match(
    storeSrc,
    /if \(!writeAll\(rows\)\) \{\s*return \{ ok: false, code: 'STORAGE_ERROR', skipped_inactive_ids: \[\] \};\s*\}/
  );
  assert.match(storeSrc, /return result\.ok \? result\.row : null;/);

  const calendarSrc = fs.readFileSync(path.join(ROOT, 'src/components/CalendarView.jsx'), 'utf8');
  assert.match(calendarSrc, /const demoSave = saveDemoCalendarLogWithResult\(/);
  assert.match(calendarSrc, /item_ids:\s*preservedDemoItemIds/);
  assert.match(calendarSrc, /const preservedDemoItemIds =[\s\S]*:\s*resolvedSavedItemIds;/);
  assert.match(
    calendarSrc,
    /if \(!demoSave\.ok\)[\s\S]*triggerHaptic\('warning'\)[\s\S]*이 브라우저에 저장하지 못했어요\. 저장 공간이나 사생활 보호 설정을 확인해 주세요\.[\s\S]*return;/
  );
  assert.match(calendarSrc, /beforeGarmentsSnapshot = withDemoWearLogs\(/);
  assert.match(calendarSrc, /afterGarmentsSnapshot = wearCountsKnown\s*\? withDemoWearLogs\(/);
  assert.match(
    calendarSrc,
    /outfitsCheckedCloset === savedClosetOwner \|\| !hasDemoOutfitOnlyWearLogs\(savedClosetOwner\)/
  );
  assert.match(calendarSrc, /const targetCloset = activeCloset \|\| 'sample';[\s\S]*!outRes\?\._fromOfflineCache \? targetCloset : ''/);
});

test('reviewer point 3: scope check ignores mismatched member/closet saves and shared closet omits numbers', () => {
  const memberScope = { memberId: 101, closet: 'shared_1', isSample: false };
  assert.equal(
    doesSaveEventMatchScope({
      eventMemberId: 101,
      eventIsSample: false,
      eventClosetOwner: 'closet_101',
      currentScope: memberScope,
      currentCalendarCloset: 'closet_101',
    }),
    true
  );
  assert.equal(
    doesSaveEventMatchScope({
      eventMemberId: 202,
      eventIsSample: false,
      eventClosetOwner: 'closet_101',
      currentScope: memberScope,
      currentCalendarCloset: 'closet_101',
    }),
    false
  );
  assert.equal(
    doesSaveEventMatchScope({
      eventMemberId: 'sample',
      eventIsSample: true,
      eventClosetOwner: 'sample',
      currentScope: memberScope,
      currentCalendarCloset: 'sample',
    }),
    false
  );
  assert.equal(
    doesSaveEventMatchScope({
      eventMemberId: 101,
      eventIsSample: false,
      eventClosetOwner: 'other_closet',
      currentScope: memberScope,
      currentCalendarCloset: 'closet_101',
    }),
    false
  );
  assert.equal(
    doesSaveEventMatchScope({
      eventMemberId: 'sample',
      eventIsSample: true,
      eventClosetOwner: 'sample',
      currentScope: { memberId: 'sample', closet: 'sample', isSample: true },
      currentCalendarCloset: 'sample',
    }),
    true
  );

  // Storage round-trip keeps differentCloset true and confirmed false.
  const local = createMemoryStorage();
  const scope = { memberId: 101, closet: 'shared_1', isSample: false };
  const recordState = transitionFirstGuideState(
    createInitialFirstGuideState({ isSample: false }),
    { type: 'LOOK_CONFIRMED', itemIds: [1] }
  );
  const diffState = transitionFirstGuideState(recordState, {
    type: 'ENTRY_SAVED',
    result: createDifferentClosetSaveResult([1]),
    isEdit: false,
    wornDate: '2026-12-24',
    todayDate: '2026-12-24',
  });
  saveFirstGuideState(scope, diffState, { localStorage: local });
  const reloaded = loadStoredFirstGuideState(scope, { localStorage: local });
  assert.equal(reloaded?.step, 'result');
  assert.equal(reloaded?.result?.differentCloset, true);
  assert.equal(reloaded?.result?.confirmed, false);
  assert.equal(reloaded?.result?.alreadyWornOnly, false);

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(appSrc, /doesSaveEventMatchScope\(/);
  assert.match(appSrc, /createDifferentClosetSaveResult\(/);
  assert.match(appSrc, /if \(eventClosetOwner !== studioClosetAtSave\)/);
  assert.match(appSrc, /currentCalendarClosetRef\.current/);
});

test('reviewer point 4: record step advances only for new worn entry on today; STATS_VIEWED comes from StatsView mount', () => {
  const recordState = transitionFirstGuideState(
    createInitialFirstGuideState({ isSample: false }),
    { type: 'LOOK_CONFIRMED', itemIds: [1] }
  );
  const wornResult = computeGuideSaveResult({
    beforeGarments: [{ id: 1, wear_count: 0 }],
    afterGarments: [{ id: 1, wear_count: 1 }],
    savedItemIds: [1],
    status: 'worn',
    isSample: false,
  });
  const plannedResult = computeGuideSaveResult({
    beforeGarments: [{ id: 1, wear_count: 0 }],
    afterGarments: [{ id: 1, wear_count: 0 }],
    savedItemIds: [1],
    status: 'planned',
    isSample: false,
  });

  assert.equal(
    canCompleteRecordStep({ status: 'worn', isEdit: false, wornDate: '2026-12-24', todayDate: '2026-12-24' }),
    true
  );
  // Planned stays at record.
  assert.equal(
    transitionFirstGuideState(recordState, {
      type: 'ENTRY_SAVED',
      result: plannedResult,
      isEdit: false,
      wornDate: '2026-12-24',
      todayDate: '2026-12-24',
    }),
    recordState
  );
  // Different date stays at record.
  assert.equal(
    transitionFirstGuideState(recordState, {
      type: 'ENTRY_SAVED',
      result: wornResult,
      isEdit: false,
      wornDate: '2026-12-23',
      todayDate: '2026-12-24',
    }),
    recordState
  );
  // Edit of an older entry stays at record.
  assert.equal(
    transitionFirstGuideState(recordState, {
      type: 'ENTRY_SAVED',
      result: wornResult,
      isEdit: true,
      wornDate: '2026-12-24',
      todayDate: '2026-12-24',
    }),
    recordState
  );
  // Missing dates fail closed and stay at record.
  assert.equal(
    transitionFirstGuideState(recordState, {
      type: 'ENTRY_SAVED',
      result: wornResult,
      isEdit: false,
    }),
    recordState
  );

  // App.jsx counts STATS_VIEWED on result action only when stats is already shown; otherwise StatsView sends it on mount when permitted.
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(
    appSrc,
    /if \(step === 'result'\) \{\s*if \(isStatsScreenShown\) \{\s*applyFirstGuideEvent\(\{ type: 'STATS_VIEWED' \}\);\s*return;\s*\}\s*navigateTab\('stats'\);\s*\}/
  );
  assert.match(
    appSrc,
    /activeTab === 'stats' && hasUserPermission\(user, 'menu:stats'\)/
  );
  assert.match(appSrc, /onStatsViewed=\{handleStatsViewed\}/);

  const statsSrc = fs.readFileSync(path.join(ROOT, 'src/components/StatsView.jsx'), 'utf8');
  assert.match(statsSrc, /const canViewStats = hasUserPermission\(user, 'menu:stats'\)/);
  assert.match(statsSrc, /if \(!canViewStats\) return;\s*onStatsViewedRef\.current\?\.\(\);/);
  assert.equal(/withDemoWearLogs\(/.test(statsSrc), false);
  assert.match(appSrc, /buildDemoOutfitItemsMap\(/);
  assert.match(appSrc, /withDemoWearLogs\(/);
});

test('reviewer point 5: comments describe actual storage lifetime instead of claiming the guide never returns', () => {
  const firstGuideSrc = fs.readFileSync(path.join(ROOT, 'src/services/firstGuide.ts'), 'utf8');
  assert.match(firstGuideSrc, /localStorage on this browser\/device/);
  assert.match(firstGuideSrc, /sessionStorage for the current browser tab session only/);
  const files = [
    'src/services/firstGuide.ts',
    'src/components/onboarding/FirstGuideBar.tsx',
    'src/App.jsx',
    'src/components/CalendarView.jsx',
    'src/components/StatsView.jsx',
    'src/services/demoCalendarStore.ts',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(
      /never returns|never shows again|다시.*나오지 않|영원히/i.test(content),
      false,
      rel
    );
  }
});

test('reviewer point 6: sampleWearRule treats only paths starting with /seed/ as sample packshots', () => {
  const nonSeedCandidates = [
    '/uploads/garment-a.webp',
    '/uploads/garment-b.webp',
    '/uploads/garment-c.webp',
    '/uploads/garment-d.webp',
    '/uploads/garment-e.webp',
    '/uploads/garment-f.webp',
    '/seedling/item.webp',
    '/seed',
    '/app/seed/item.webp',
    'seed/cyber-black-belted-pleated-skirt.webp',
    '/seed/../uploads/cyber-black-belted-pleated-skirt.webp',
    'https://cdn.example.com/uploads/item-1.webp',
    'https://cdn.example.com/uploads/item-2.webp',
    'https://cdn.example.com/uploads/item-3.webp',
    'https://cdn.example.com/uploads/item-4.webp',
    'data:image/webp;base64,/seed/cyber-black-belted-pleated-skirt.webp',
    'blob:/seed/cyber-black-belted-pleated-skirt.webp',
  ];
  for (const candidate of nonSeedCandidates) {
    assert.equal(isSampleGarmentUnworn(candidate), false, candidate);
  }

  assert.equal(
    isSampleGarmentUnworn('/seed/cyber-black-belted-pleated-skirt.webp'),
    true
  );
  assert.equal(
    isSampleGarmentUnworn('https://ainvtry.com/seed/cyber-black-belted-pleated-skirt.webp?v=2#top'),
    true
  );
  assert.equal(
    isSampleGarmentUnworn('//ainvtry.com/seed/cyber-black-belted-pleated-skirt.webp'),
    true
  );
});

test('final reviewer point 1: blocked demo delete shows in-drawer error, keeps drawer open, and stops before success path', () => {
  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/services/demoCalendarStore.ts'), 'utf8');
  assert.match(
    storeSrc,
    /export function deleteDemoCalendarLog\(id:\s*number\):\s*boolean \{\s*return writeAll\(/
  );

  const calendarSrc = fs.readFileSync(path.join(ROOT, 'src/components/CalendarView.jsx'), 'utf8');
  assert.match(
    calendarSrc,
    /const deleted = deleteDemoCalendarLog\(logId\);\s*if \(!deleted\) \{\s*triggerHaptic\('warning'\);\s*setDrawerError\(\s*tx\(\s*lang,\s*'이 브라우저에 저장하지 못했어요\. 저장 공간이나 사생활 보호 설정을 확인해 주세요\.',\s*'Could not save in this browser\. Check storage space or privacy settings\.'\s*\)\s*\);\s*return;\s*\}/
  );
});

test('final reviewer point 2: openTodayDrawerNonce only grows and is never reset to 0', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.equal(/setOpenTodayDrawerNonce\(\s*0\s*\)/.test(appSrc), false);
  assert.match(appSrc, /setOpenTodayDrawerNonce\(\(n\) => n \+ 1\)/);
  assert.match(appSrc, /consumedOpenTodayDrawerNonce=\{consumedOpenTodayDrawerNonce\}/);
  assert.match(
    appSrc,
    /setConsumedOpenTodayDrawerNonce\(\(prev\) => \(nextId > prev \? nextId : prev\)\)/
  );

  const calendarSrc = fs.readFileSync(path.join(ROOT, 'src/components/CalendarView.jsx'), 'utf8');
  assert.match(calendarSrc, /openTodayDrawerNonce <= 0/);
  assert.match(calendarSrc, /openTodayDrawerNonce <= consumedOpenTodayDrawerNonce/);
  assert.match(calendarSrc, /openTodayDrawerNonce <= lastHandledOpenTodayNonceRef\.current/);
  assert.match(calendarSrc, /onConsumedOpenTodayDrawer\?\.\(openTodayDrawerNonce\)/);
});

test('final reviewer point 3: App.jsx counts STATS_VIEWED when entering result or clicking result while stats is shown, never when hidden', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(
    appSrc,
    /const isStatsScreenShown = Boolean\(\s*authReady &&\s*user &&\s*!showAuthScreen &&\s*!onboardingOpen &&\s*!pendingInviteToken &&\s*!loginPortal &&\s*activeTab === 'stats' &&\s*hasUserPermission\(user, 'menu:stats'\)\s*\);/
  );
  assert.match(
    appSrc,
    /if \(currentStep === 'result' && prevStep !== 'result' && isStatsScreenShown\) \{\s*applyFirstGuideEvent\(\{ type: 'STATS_VIEWED' \}\);\s*\}/
  );
  assert.match(
    appSrc,
    /if \(step === 'result'\) \{\s*if \(isStatsScreenShown\) \{\s*applyFirstGuideEvent\(\{ type: 'STATS_VIEWED' \}\);\s*return;\s*\}\s*navigateTab\('stats'\);\s*\}/
  );
});

test('final reviewer point 4: StatsView shows dash placeholder while outfits load for legacy outfit-only demo logs', () => {
  const memStorage = createMemoryStorage();
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: memStorage,
  });
  try {
    const sampleItems = [
      { id: 1, wear_count: 0 },
      { id: 2, wear_count: 0 },
    ];
    saveDemoCalendarLog({
      closet_owner: 'sample',
      worn_date: '2026-12-20',
      outfit_id: 700,
      status: 'worn',
      item_ids: [],
      weather_summary: '',
      temp_c: null,
      note: '',
    });
    const unresolved = withDemoWearLogs(sampleItems, 'sample', null);
    assert.equal(hasUnresolvedWearCounts(unresolved), true);
    const resolved = withDemoWearLogs(
      sampleItems,
      'sample',
      buildDemoOutfitItemsMap([{ id: 700, item_ids: [1] }])
    );
    assert.equal(hasUnresolvedWearCounts(resolved), false);
    assert.equal(computeWardrobeUtilization(resolved).wornCount, 1);
  } finally {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(appSrc, /const hasValidList = Array\.isArray\(res\?\.outfits\);/);
  assert.match(appSrc, /failed: !hasValidList \|\| Boolean\(res\?\._fromOfflineCache\)/);
  assert.match(
    appSrc,
    /outfitsLoading=\{\s*demoOutfitsState\.closetOwner !== activeCloset \|\| demoOutfitsState\.loading\s*\}/
  );
  assert.match(
    appSrc,
    /outfitsFailed=\{\s*demoOutfitsState\.closetOwner === activeCloset && demoOutfitsState\.failed\s*\}/
  );

  const statsSrc = fs.readFileSync(path.join(ROOT, 'src/components/StatsView.jsx'), 'utf8');
  assert.match(statsSrc, /hasDemoOutfitOnlyWearLogs\(closetOwner\)/);
  assert.match(statsSrc, /hasUnresolvedWearCounts\(garments\)/);
  assert.match(statsSrc, /const outfitsFailed = Boolean\(outfitsFailedProp\);/);
  assert.match(statsSrc, /const outfitsLoading = Boolean\(outfitsLoadingProp\) \|\| outfitsFailed;/);
  assert.match(
    statsSrc,
    /const utilizationLoading =\s*hasUnresolvedWearCounts\(garments\)\s*\|\|\s*\(isSiteDemo && outfitsLoading && hasOutfitOnlyWearLogs\);/
  );
  assert.match(statsSrc, /utilizationLoading \? '–' : `\$\{utilizationPct\}%`/);
  assert.match(statsSrc, /utilizationLoading=\{utilizationLoading\}/);

  const widgetsSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/stats/StatsSvgWidgets.jsx'),
    'utf8'
  );
  assert.match(widgetsSrc, /utilizationLoading = false/);
  assert.match(
    widgetsSrc,
    /const wearCountsUnresolved = Boolean\(utilizationLoading\) \|\| hasUnresolvedWearCounts\(garments\);/
  );
  assert.match(widgetsSrc, /wearCountsUnresolved \? '–' : `\$\{metrics\.utilizationPct\}%`/);
  assert.match(widgetsSrc, /!wearCountsUnresolved && metrics\.utilizationPct > 0/);
});

test('final reviewer point 5: computeGuideSaveResult compares before and after only when garment id sets match', () => {
  const baseBefore = [
    { id: 1, wear_count: 0 },
    { id: 2, wear_count: 0 },
  ];

  // Same ids in a different order and mixed numeric/string representations compare cleanly.
  const sameDifferentOrder = computeGuideSaveResult({
    beforeGarments: baseBefore,
    afterGarments: [
      { id: '2', wear_count: 0 },
      { id: 1, wear_count: 1 },
    ],
    savedItemIds: [1],
    status: 'worn',
    isSample: false,
  });
  assert.equal(sameDifferentOrder.confirmed, true);
  assert.equal(sameDifferentOrder.differentCloset, false);
  assert.equal(sameDifferentOrder.beforePct, 0);
  assert.equal(sameDifferentOrder.afterPct, 50);

  const mismatchedCases = [
    // Added garment.
    [
      { id: 1, wear_count: 1 },
      { id: 2, wear_count: 0 },
      { id: 3, wear_count: 0 },
    ],
    // Removed garment.
    [{ id: 1, wear_count: 1 }],
    // Swapped id with same length.
    [
      { id: 1, wear_count: 1 },
      { id: 9, wear_count: 0 },
    ],
    // Duplicate id in after snapshot.
    [
      { id: 1, wear_count: 1 },
      { id: 1, wear_count: 0 },
    ],
    // Invalid / missing id in after snapshot.
    [
      { id: 1, wear_count: 1 },
      { id: 0, wear_count: 0 },
    ],
  ];

  for (const afterGarments of mismatchedCases) {
    const result = computeGuideSaveResult({
      beforeGarments: baseBefore,
      afterGarments,
      savedItemIds: [1],
      status: 'worn',
      isSample: false,
    });
    assert.equal(result.differentCloset, true);
    assert.equal(result.confirmed, false);
    assert.equal(result.utilizationChanged, false);
    assert.equal(result.alreadyWornOnly, false);

    const msg = buildFirstGuideResultMessage(result, false);
    assert.equal(msg.ko, '기록했어요. 활용률은 이 옷장의 통계에서 볼 수 있어요.');
    assert.equal(msg.en, "Logged. You can view utilization in this closet's stats.");
    assert.equal(/\d/.test(msg.ko), false);
    assert.equal(/\d/.test(msg.en), false);
  }

  // Same ids with unchanged wear count still report unconfirmed (not differentCloset).
  const unchangedSameIds = computeGuideSaveResult({
    beforeGarments: baseBefore,
    afterGarments: [
      { id: 2, wear_count: 0 },
      { id: 1, wear_count: 0 },
    ],
    savedItemIds: [1],
    status: 'worn',
    isSample: false,
  });
  assert.equal(unchangedSameIds.differentCloset, false);
  assert.equal(unchangedSameIds.confirmed, false);
});
