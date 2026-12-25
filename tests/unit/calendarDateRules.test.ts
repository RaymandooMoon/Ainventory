import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FUTURE_WORN_ERROR_KO,
  evaluateCalendarEntrySelection,
  getLatestLocalToday,
  getLocalTodayIso,
  isFutureCalendarDate,
  isFutureWornDisallowed,
} from '../../src/shared/calendarDateRules.js';
import {
  buildCalendarDrawerInitialState,
  isUsableLiveWeather,
  resolveDefaultWeatherFields,
  resolveDrawerWeatherOnDateChange,
  resolveWeatherVisual,
  shiftIsoDate,
} from '../../src/components/calendar/calendarHelpers.js';
import {
  DEMO_CALENDAR_STORAGE_KEY,
  listDemoCalendarLogs,
  saveDemoCalendarLog,
} from '../../src/services/demoCalendarStore.ts';
import {
  applyOptimisticLocalMutation,
  getQueuedMutationCount,
  purgeAllLocalUserData,
  writeCachedResponse,
} from '../../src/utils/offlineSync.ts';
import {
  isWearLoggedEventCounted,
  parsePropsJsonSafe,
} from '../../server/productAnalyticsService.js';

function withMockLocalStorage<T>(fn: (store: Map<string, string>) => T): T {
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
    return fn(store);
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
}

describe('Calendar Date, Weather, Selection & Analytics Rules', () => {
  it('leaves weather empty for missing, failed, simulated, tomorrow, or unrecognized answers (never defaults to clear)', () => {
    const empty = { weatherKey: '', tempInput: '' };
    assert.deepEqual(resolveDefaultWeatherFields(null), empty);
    assert.deepEqual(resolveDefaultWeatherFields(undefined), empty);
    assert.deepEqual(
      resolveDefaultWeatherFields({ weatherUnavailable: true, condition: '맑음', tempCurrent: 12 }),
      empty
    );
    assert.deepEqual(
      resolveDefaultWeatherFields({
        fallbackUsed: true,
        condition: '오늘 예보 · 구름 조금',
        tempMin: 9,
        tempMax: 18,
      }),
      empty
    );
    assert.deepEqual(
      resolveDefaultWeatherFields({ isSimulated: true, condition: '맑음', tempCurrent: 18 }),
      empty
    );
    assert.deepEqual(
      resolveDefaultWeatherFields({ dayTarget: 'tomorrow', condition: '맑음', tempCurrent: 14 }),
      empty
    );
    assert.deepEqual(
      resolveDefaultWeatherFields({ condition: '알 수 없는 날씨', tempCurrent: 0 }),
      { weatherKey: '', tempInput: '0' }
    );
    assert.equal(isUsableLiveWeather({ weatherUnavailable: true }), false);
    assert.equal(isUsableLiveWeather({ fallbackUsed: true }), false);
    assert.equal(isUsableLiveWeather({ condition: '맑음', tempCurrent: 10 }), true);
  });

  it('fills live weather only on today and handles unedited vs hand-edited date changes', () => {
    const liveWeather = { condition: '비 예보', tempCurrent: 13.4 };
    const today = '2026-12-25';
    const yesterday = '2026-12-24';
    const tomorrow = '2026-12-26';

    assert.deepEqual(resolveDefaultWeatherFields(liveWeather, today, today), {
      weatherKey: 'rain',
      tempInput: '13',
    });
    assert.deepEqual(resolveDefaultWeatherFields(liveWeather, yesterday, today), {
      weatherKey: '',
      tempInput: '',
    });
    assert.deepEqual(resolveDefaultWeatherFields(liveWeather, tomorrow, today), {
      weatherKey: '',
      tempInput: '',
    });
    assert.deepEqual(resolveDefaultWeatherFields(liveWeather, today, ''), {
      weatherKey: '',
      tempInput: '',
    });

    // Unedited new entry clears away from today and refills back on today
    assert.deepEqual(
      resolveDrawerWeatherOnDateChange({
        isNewEntry: true,
        weatherEditedByHand: false,
        currentWeatherKey: 'rain',
        currentTempInput: '13',
        nextDate: tomorrow,
        todayStr: today,
        liveWeather,
      }),
      { weatherKey: '', tempInput: '' }
    );
    assert.deepEqual(
      resolveDrawerWeatherOnDateChange({
        isNewEntry: true,
        weatherEditedByHand: false,
        currentWeatherKey: '',
        currentTempInput: '',
        nextDate: today,
        todayStr: today,
        liveWeather,
      }),
      { weatherKey: 'rain', tempInput: '13' }
    );

    // Manually edited new entry keeps chosen weather away from today
    assert.deepEqual(
      resolveDrawerWeatherOnDateChange({
        isNewEntry: true,
        weatherEditedByHand: true,
        currentWeatherKey: 'cloudy',
        currentTempInput: '8',
        nextDate: tomorrow,
        todayStr: today,
        liveWeather,
      }),
      { weatherKey: 'cloudy', tempInput: '8' }
    );

    // Existing entry always keeps stored weather
    assert.deepEqual(
      resolveDrawerWeatherOnDateChange({
        isNewEntry: false,
        weatherEditedByHand: false,
        currentWeatherKey: 'snow',
        currentTempInput: '-2',
        nextDate: tomorrow,
        todayStr: today,
        liveWeather,
      }),
      { weatherKey: 'snow', tempInput: '-2' }
    );

    const newToday = buildCalendarDrawerInitialState({
      selectedDate: today,
      todayStr: today,
      liveWeather,
      initialEntryId: 'new',
    });
    assert.equal(newToday.status, 'worn');
    assert.equal(newToday.weatherKey, 'rain');
    assert.equal(newToday.tempInput, '13');

    const newTomorrow = buildCalendarDrawerInitialState({
      selectedDate: tomorrow,
      todayStr: today,
      liveWeather,
      initialEntryId: 'new',
    });
    assert.equal(newTomorrow.status, 'planned');
    assert.equal(newTomorrow.weatherKey, '');
    assert.equal(newTomorrow.tempInput, '');

    const existingPast = buildCalendarDrawerInitialState({
      selectedDate: yesterday,
      todayStr: today,
      liveWeather,
      dateEntries: [
        {
          id: 7,
          worn_date: yesterday,
          status: 'worn',
          weather_summary: '눈',
          temp_c: -3,
          note: 'stored',
          item_ids: [1],
        },
      ],
    });
    assert.equal(existingPast.weatherKey, 'snow');
    assert.equal(existingPast.tempInput, '-3');
  });

  it('renders empty weather cleanly in resolveWeatherVisual without inventing clear sun icon', () => {
    assert.equal(resolveWeatherVisual({ weather_summary: '', temp_c: null, note: '' }, 'ko'), null);
    const tempOnly = resolveWeatherVisual({ weather_summary: '', temp_c: 0, note: '' }, 'ko');
    assert.ok(tempOnly);
    assert.equal(tempOnly.IconComp, null);
    assert.equal(tempOnly.tempLabel, '0°');
    assert.equal(tempOnly.condLabel, '');

    const rainy = resolveWeatherVisual({ weather_summary: '비', temp_c: 12, note: '' }, 'en');
    assert.ok(rainy);
    assert.ok(rainy.IconComp);
    assert.equal(rainy.condLabel, 'Rain');
  });

  it('evaluates UTC+14 cutoff, future worn rule, and entry-selection rules', () => {
    assert.equal(getLatestLocalToday(Date.UTC(2026, 11, 25, 9, 59, 0)), '2026-12-25');
    assert.equal(getLatestLocalToday(Date.UTC(2026, 11, 25, 10, 0, 0)), '2026-12-26');

    assert.equal(isFutureCalendarDate('2026-12-26', '2026-12-25'), true);
    assert.equal(isFutureCalendarDate('2026-12-25', '2026-12-25'), false);
    assert.equal(isFutureCalendarDate('bad-date', '2026-12-25'), false);
    assert.equal(isFutureWornDisallowed('2026-12-26', 'worn', '2026-12-25'), true);
    assert.equal(isFutureWornDisallowed('2026-12-26', 'planned', '2026-12-25'), false);
    assert.equal(isFutureWornDisallowed('2026-12-25', 'worn', '2026-12-25'), false);

    assert.equal(
      evaluateCalendarEntrySelection({
        callerSentSelection: true,
        hasRemainingSelection: false,
        nextStatus: 'planned',
        checkEmptyWorn: true,
      }).ok,
      false
    );
    assert.equal(
      evaluateCalendarEntrySelection({
        callerSentSelection: false,
        hasRemainingSelection: false,
        nextStatus: 'worn',
        checkEmptyWorn: true,
      }).ok,
      false
    );
    assert.equal(
      evaluateCalendarEntrySelection({
        callerSentSelection: false,
        hasRemainingSelection: false,
        nextStatus: 'worn',
        checkEmptyWorn: false,
      }).ok,
      true
    );
    assert.equal(
      evaluateCalendarEntrySelection({
        callerSentSelection: false,
        hasRemainingSelection: false,
        nextStatus: 'planned',
        checkEmptyWorn: true,
      }).ok,
      true
    );
  });

  it('enforces future-date planned-only rule in demoCalendarStore while allowing memo edits on old rows', () => {
    const today = getLocalTodayIso();
    const futureDate = shiftIsoDate(today, 1);

    withMockLocalStorage((store) => {
      const blocked = saveDemoCalendarLog({
        closet_owner: 'sample',
        worn_date: futureDate,
        outfit_id: null,
        status: 'worn',
        item_ids: [1],
        weather_summary: '',
        temp_c: null,
        note: 'future worn',
      });
      assert.equal(blocked, null);
      assert.equal(listDemoCalendarLogs('sample').length, 0);

      const planned = saveDemoCalendarLog({
        closet_owner: 'sample',
        worn_date: futureDate,
        outfit_id: null,
        status: 'planned',
        item_ids: [1],
        weather_summary: '',
        temp_c: null,
        note: 'future plan',
      });
      assert.ok(planned);
      assert.equal(planned.status, 'planned');

      const flipped = saveDemoCalendarLog({
        ...planned,
        status: 'worn',
      });
      assert.equal(flipped, null);
      assert.equal(listDemoCalendarLogs('sample')[0]?.status, 'planned');

      // Seed an old wrong future worn row and verify memo edit still succeeds
      store.set(
        DEMO_CALENDAR_STORAGE_KEY,
        JSON.stringify([
          {
            id: -77,
            closet_owner: 'sample',
            worn_date: futureDate,
            outfit_id: null,
            status: 'worn',
            item_ids: [1],
            weather_summary: '',
            temp_c: null,
            note: 'old',
          },
        ])
      );
      const memoEdited = saveDemoCalendarLog({
        id: -77,
        closet_owner: 'sample',
        worn_date: futureDate,
        outfit_id: null,
        status: 'worn',
        item_ids: [1],
        weather_summary: '',
        temp_c: null,
        note: 'updated memo',
      });
      assert.ok(memoEdited);
      assert.equal(memoEdited.note, 'updated memo');
      assert.equal(memoEdited.status, 'worn');
    });
  });

  it('enforces future-date planned-only rule in offlineSync before queueing mutations', async () => {
    const today = getLocalTodayIso();
    const futureDate = shiftIsoDate(today, 1);

    try {
      await purgeAllLocalUserData();
      const beforeQueue = await getQueuedMutationCount();

      await assert.rejects(
        () =>
          applyOptimisticLocalMutation(
            '/calendar',
            'POST',
            { closet_owner: 'u1', worn_date: futureDate, status: 'worn', item_ids: [1] },
            true
          ),
        new RegExp(FUTURE_WORN_ERROR_KO)
      );
      assert.equal(await getQueuedMutationCount(), beforeQueue);

      const createdPlan = await applyOptimisticLocalMutation(
        '/calendar',
        'POST',
        { closet_owner: 'u1', worn_date: futureDate, status: 'planned', item_ids: [1] },
        true
      );
      assert.equal(createdPlan.status, 'planned');
      const afterPlanQueue = await getQueuedMutationCount();
      assert.equal(afterPlanQueue, beforeQueue + 1);

      await writeCachedResponse('/calendar?closet=u1', {
        logs: [
          { id: 101, closet_owner: 'u1', worn_date: futureDate, status: 'worn', note: 'old' },
          { id: 102, closet_owner: 'u1', worn_date: futureDate, status: 'planned', note: 'plan' },
        ],
      });

      const oldMemoEdit = await applyOptimisticLocalMutation(
        '/calendar/101',
        'PATCH',
        { note: 'memo edit' },
        true
      );
      assert.equal(oldMemoEdit.status, 'worn');

      const planMemoEdit = await applyOptimisticLocalMutation(
        '/calendar/102',
        'PATCH',
        { note: 'plan memo edit' },
        true
      );
      assert.equal(planMemoEdit.status, 'planned');

      const queueBeforeReject = await getQueuedMutationCount();
      await assert.rejects(
        () =>
          applyOptimisticLocalMutation(
            '/calendar/102',
            'PATCH',
            { status: 'worn' },
            true
          ),
        new RegExp(FUTURE_WORN_ERROR_KO)
      );
      assert.equal(await getQueuedMutationCount(), queueBeforeReject);
    } finally {
      await purgeAllLocalUserData();
    }
  });

  it('safely reads props_json across SQLite text and Postgres object shapes for first-wear analytics', () => {
    assert.deepEqual(parsePropsJsonSafe('{"status":"planned","source":"calendar"}'), {
      status: 'planned',
      source: 'calendar',
    });
    assert.deepEqual(parsePropsJsonSafe({ status: 'worn' }), { status: 'worn' });
    assert.equal(parsePropsJsonSafe('{broken'), null);
    assert.equal(parsePropsJsonSafe(null), null);

    assert.equal(isWearLoggedEventCounted('wear_logged', '{"status":"planned"}'), false);
    assert.equal(isWearLoggedEventCounted('wear_logged', { status: 'PLANNED' }), false);
    assert.equal(isWearLoggedEventCounted('wear_logged', '{"status":"worn"}'), true);
    assert.equal(isWearLoggedEventCounted('wear_logged', '{"source":"studio_quick"}'), true);
    assert.equal(isWearLoggedEventCounted('wear_logged', '{broken'), true);
    assert.equal(isWearLoggedEventCounted('wear_logged', null), true);
    assert.equal(isWearLoggedEventCounted('first_wear_log', '{"status":"planned"}'), true);
    assert.equal(isWearLoggedEventCounted('garment_added', '{"status":"worn"}'), false);
  });
});
