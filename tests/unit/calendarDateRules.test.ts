import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  FUTURE_WORN_ERROR_KO,
  INVALID_DATE_ERROR_KO,
  evaluateCalendarEntrySelection,
  getLatestLocalToday,
  getLocalTodayIso,
  isFutureCalendarDate,
  isFutureWornDisallowed,
  isValidIsoCalendarDate,
} from '../../src/shared/calendarDateRules.js';
import { getSeoulTodayIso } from '../../src/shared/garmentLifePolicy.js';
import {
  WEATHER_MAX_AGE_MS,
  buildCalendarDrawerInitialState,
  isUsableLiveWeather,
  isWeatherFreshForDate,
  resolveDefaultWeatherFields,
  resolveDrawerWeatherOnDateChange,
  resolveWeatherVisual,
  shiftIsoDate,
} from '../../src/components/calendar/calendarHelpers.js';
import {
  calendarCountFromAnswer,
  DEMO_CALENDAR_STORAGE_KEY,
  listDemoCalendarLogs,
  saveDemoCalendarLog,
} from '../../src/services/demoCalendarStore.ts';
import {
  applyOptimisticLocalMutation,
  getQueuedMutationCount,
  purgeAllLocalUserData,
  readCachedResponse,
  writeCachedResponse,
} from '../../src/utils/offlineSync.ts';
import {
  isWearLoggedEventCounted,
  parsePropsJsonSafe,
} from '../../server/productAnalyticsService.js';
import { resolveCalendarClosetOwner } from '../../src/utils/calendarClosetOwner.ts';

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
      empty
    );
    assert.deepEqual(
      resolveDefaultWeatherFields(
        { condition: '알 수 없는 날씨', tempCurrent: 0, date: '2026-12-25' },
        '2026-12-25',
        '2026-12-25'
      ),
      { weatherKey: '', tempInput: '0' }
    );
    assert.equal(isUsableLiveWeather({ weatherUnavailable: true }), false);
    assert.equal(isUsableLiveWeather({ fallbackUsed: true }), false);
    assert.equal(isUsableLiveWeather({ condition: '맑음', tempCurrent: 10 }), true);
  });

  it('fills live weather only on today when date matches or fetchedAt is under 3 hours old', () => {
    const today = '2026-12-25';
    const yesterday = '2026-12-24';
    const tomorrow = '2026-12-26';
    const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
    const liveWeather = { condition: '비 예보', tempCurrent: 13.4, date: today };

    assert.equal(isWeatherFreshForDate(liveWeather, today, nowMs), true);
    assert.equal(isWeatherFreshForDate({ condition: '비 예보', tempCurrent: 13.4, date: yesterday }, today, nowMs), false);
    assert.equal(isWeatherFreshForDate({ condition: '비 예보', tempCurrent: 13.4 }, today, nowMs), false);
    assert.equal(
      isWeatherFreshForDate(
        { condition: '비 예보', tempCurrent: 13.4, fetchedAt: nowMs - (WEATHER_MAX_AGE_MS - 1000) },
        today,
        nowMs
      ),
      true
    );
    assert.equal(
      isWeatherFreshForDate(
        { condition: '비 예보', tempCurrent: 13.4, fetchedAt: nowMs - WEATHER_MAX_AGE_MS },
        today,
        nowMs
      ),
      false
    );
    assert.equal(
      isWeatherFreshForDate(
        { condition: '비 예보', tempCurrent: 13.4, fetchedAt: nowMs + 60_000 },
        today,
        nowMs
      ),
      false
    );
    assert.deepEqual(
      resolveDefaultWeatherFields(
        { condition: '비 예보', tempCurrent: 13.4, fetchedAt: nowMs - WEATHER_MAX_AGE_MS },
        today,
        today,
        nowMs
      ),
      { weatherKey: '', tempInput: '' }
    );
    assert.deepEqual(
      resolveDefaultWeatherFields(
        { condition: '비 예보', tempCurrent: 13.4, fetchedAt: nowMs - 10_000 },
        today,
        today,
        nowMs
      ),
      { weatherKey: 'rain', tempInput: '13' }
    );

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

  it('evaluates strict ISO calendar dates, UTC+14 cutoff, future worn rule, and entry-selection rules', () => {
    assert.equal(isValidIsoCalendarDate('2026-12-25'), true);
    assert.equal(isValidIsoCalendarDate('2024-02-29'), true);
    assert.equal(isValidIsoCalendarDate('2026-02-29'), false);
    assert.equal(isValidIsoCalendarDate('2026-02-30'), false);
    assert.equal(isValidIsoCalendarDate('2026-04-31'), false);
    assert.equal(isValidIsoCalendarDate('2026-13-01'), false);
    assert.equal(isValidIsoCalendarDate('bad-date'), false);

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
    // The store counts days in Korea; the machine's own date is a day behind there from 15:00 UTC.
    const futureDate = shiftIsoDate(getSeoulTodayIso(), 1);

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

      const invalidDateBlocked = saveDemoCalendarLog({
        closet_owner: 'sample',
        worn_date: '2026-02-30',
        outfit_id: null,
        status: 'planned',
        item_ids: [1],
        weather_summary: '',
        temp_c: null,
        note: 'invalid calendar date',
      });
      assert.equal(invalidDateBlocked, null);
    });
  });

  it('keeps the total of calendar records in step with records added and deleted offline', async () => {
    const today = getLocalTodayIso();
    try {
      await purgeAllLocalUserData();
      await writeCachedResponse('/calendar?closet=u1', {
        logs: [{ id: 101, closet_owner: 'u1', worn_date: today, status: 'worn' }],
        totalCount: 100,
      });
      await writeCachedResponse('/calendar?closet=u1&from=2024-03-01&to=2024-03-31', {
        logs: [{ id: 7, closet_owner: 'u1', worn_date: '2024-03-02', status: 'worn' }],
        totalCount: 100,
      });
      await writeCachedResponse('/calendar?closet=u2', {
        logs: [{ id: 501, closet_owner: 'u2', worn_date: today, status: 'worn' }],
        totalCount: 40,
      });
      const totals = async () => {
        const [one, two] = await Promise.all([
          readCachedResponse('/calendar?closet=u1'),
          readCachedResponse('/calendar?closet=u2'),
        ]);
        return [one?.totalCount, two?.totalCount];
      };

      await applyOptimisticLocalMutation(
        '/calendar',
        'POST',
        { closet_owner: 'u1', worn_date: today, status: 'worn', item_ids: [1] },
        true
      );
      assert.deepEqual(await totals(), [101, 40]);

      // Today's record goes into the plain list, not into the March that is open too.
      const march = async () =>
        ((await readCachedResponse('/calendar?closet=u1&from=2024-03-01&to=2024-03-31'))?.logs as Array<{
          id: number;
        }>).map((l) => l.id);
      assert.deepEqual(await march(), [7]);

      // Moved within March it stays; moved to April it leaves March and shows in April.
      await writeCachedResponse('/calendar?closet=u1&from=2024-04-01&to=2024-04-30', { logs: [], totalCount: 101 });
      const april = async () =>
        ((await readCachedResponse('/calendar?closet=u1&from=2024-04-01&to=2024-04-30'))?.logs as Array<{
          id: number;
        }>).map((l) => l.id);
      await applyOptimisticLocalMutation('/calendar/7', 'PATCH', { worn_date: '2024-03-20' }, true);
      assert.deepEqual([await march(), await april()], [[7], []]);
      await applyOptimisticLocalMutation('/calendar/7', 'PATCH', { worn_date: '2024-04-02' }, true);
      assert.deepEqual([await march(), await april()], [[], [7]]);
      assert.deepEqual(await totals(), [101, 40]);

      // A record that only an opened older month holds still lowers the closet's total.
      await applyOptimisticLocalMutation('/calendar/7', 'DELETE', {}, true);
      assert.deepEqual(await totals(), [100, 40]);

      // An id nobody holds changes nothing.
      await applyOptimisticLocalMutation('/calendar/99999', 'DELETE', {}, true);
      assert.deepEqual(await totals(), [100, 40]);
    } finally {
      await purgeAllLocalUserData();
    }
  });

  it('a record added or moved offline stays visible also when only other months were opened', async () => {
    const today = getLocalTodayIso();
    const idsOf = async (key: string) =>
      (((await readCachedResponse(key))?.logs as Array<{ id: number }>) ?? []).map((l) => l.id);
    const MARCH = '/calendar?closet=u1&from=2024-03-01&to=2024-03-31';
    const oldRow = { id: 7, closet_owner: 'u1', worn_date: '2024-03-02', status: 'worn' };
    try {
      // Only March is kept: today's record starts the plain list, cut off at today.
      await purgeAllLocalUserData();
      await writeCachedResponse(MARCH, { logs: [oldRow], totalCount: 9 });
      const added = await applyOptimisticLocalMutation(
        '/calendar',
        'POST',
        { closet_owner: 'u1', worn_date: today, status: 'worn', item_ids: [1] },
        true
      );
      assert.deepEqual(await idsOf(MARCH), [7]);
      assert.deepEqual(await idsOf('/calendar?closet=u1'), [added.id]);
      const plain = await readCachedResponse('/calendar?closet=u1');
      assert.equal(plain?.truncated, true);
      assert.equal(plain?.oldestDate, today);
      assert.equal(plain?.totalCount, 10);
      assert.equal(calendarCountFromAnswer(plain), 10);

      // The total of all closets together says nothing about this one.
      await purgeAllLocalUserData();
      await writeCachedResponse('/calendar?closet=all&from=2024-03-01&to=2024-03-31', { logs: [oldRow], totalCount: 100 });
      const today1 = { closet_owner: 'u1', worn_date: today, status: 'worn', item_ids: [1] };
      await applyOptimisticLocalMutation('/calendar', 'POST', today1, true);
      assert.equal((await idsOf('/calendar?closet=u1')).length, 1);
      assert.equal(calendarCountFromAnswer(await readCachedResponse('/calendar?closet=u1')), null);

      // Nothing kept at all: one new record is not the whole calendar.
      await purgeAllLocalUserData();
      await applyOptimisticLocalMutation('/calendar', 'POST', today1, true);
      assert.equal((await idsOf('/calendar?closet=u1')).length, 1);
      assert.equal(calendarCountFromAnswer(await readCachedResponse('/calendar?closet=u1')), null);

      // The plain list holds the newest rows only: an old record moved to today comes in.
      await purgeAllLocalUserData();
      await writeCachedResponse(MARCH, { logs: [oldRow], totalCount: 200 });
      await writeCachedResponse('/calendar?closet=u1', {
        logs: [{ id: 101, closet_owner: 'u1', worn_date: today, status: 'worn' }],
        truncated: true,
        oldestDate: shiftIsoDate(today, -30),
        totalCount: 200,
      });
      await applyOptimisticLocalMutation('/calendar/7', 'PATCH', { note: 'only a memo' }, true);
      assert.deepEqual(await idsOf('/calendar?closet=u1'), [101]);
      await applyOptimisticLocalMutation('/calendar/7', 'PATCH', { worn_date: today }, true);
      assert.deepEqual(await idsOf('/calendar?closet=u1'), [7, 101]);
      assert.deepEqual(await idsOf(MARCH), []);

      // Only March is kept and the record leaves it.
      await purgeAllLocalUserData();
      await writeCachedResponse(MARCH, { logs: [oldRow] });
      await applyOptimisticLocalMutation('/calendar/7', 'PATCH', { worn_date: today }, true);
      assert.deepEqual(await idsOf(MARCH), []);
      assert.deepEqual(await idsOf('/calendar?closet=u1'), [7]);
      // Nobody stated a total and the list is cut off: the count is unknown, not 1.
      assert.equal(calendarCountFromAnswer(await readCachedResponse('/calendar?closet=u1')), null);
      assert.equal(calendarCountFromAnswer({ logs: [1, 2] }), 2);
      assert.equal(calendarCountFromAnswer(null), null);
    } finally {
      await purgeAllLocalUserData();
    }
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

      await assert.rejects(
        () =>
          applyOptimisticLocalMutation(
            '/calendar',
            'POST',
            { closet_owner: 'u1', worn_date: '2026-02-30', status: 'planned', item_ids: [1] },
            true
          ),
        new RegExp(INVALID_DATE_ERROR_KO)
      );
      await assert.rejects(
        () =>
          applyOptimisticLocalMutation(
            '/calendar/102',
            'PATCH',
            { worn_date: '2026-02-30' },
            true
          ),
        new RegExp(INVALID_DATE_ERROR_KO)
      );
      assert.equal(await getQueuedMutationCount(), queueBeforeReject);

      // Offline POST /garments requires category and stores omitted optional fields empty
      await assert.rejects(
        () =>
          applyOptimisticLocalMutation(
            '/garments',
            'POST',
            { closet_owner: 'u1', name: '미분류' },
            true
          ),
        /카테고리/
      );
      assert.equal(await getQueuedMutationCount(), queueBeforeReject);

      const createdGarmentRes = (await applyOptimisticLocalMutation(
        '/garments',
        'POST',
        { closet_owner: 'u1', name: '코트', category: 'outer' },
        true
      )) as { garment: Record<string, unknown> };
      assert.equal(createdGarmentRes.garment.subcategory, '');
      assert.equal(createdGarmentRes.garment.fabric, '');
      assert.equal(createdGarmentRes.garment.color_name, '');
      assert.equal(createdGarmentRes.garment.color_hex, '');
      assert.deepEqual(createdGarmentRes.garment.seasons, []);

      // Offline wear uses shared costPerWear (null when price is 0/invalid, rounded when positive)
      await writeCachedResponse('/garments?closet=u1', {
        garments: [
          { id: 201, closet_owner: 'u1', name: '가격없음', category: 'top', price: 0, wear_count: 0 },
          { id: 202, closet_owner: 'u1', name: '가격있음', category: 'top', price: 100000, wear_count: 1 },
        ],
      });
      const wornZero = (await applyOptimisticLocalMutation('/garments/201/wear', 'POST', {}, true)) as {
        garment: { wear_count: number; cpw: number | null };
      };
      assert.equal(wornZero.garment.wear_count, 1);
      assert.equal(wornZero.garment.cpw, null);

      const wornPriced = (await applyOptimisticLocalMutation('/garments/202/wear', 'POST', {}, true)) as {
        garment: { wear_count: number; cpw: number | null };
      };
      assert.equal(wornPriced.garment.wear_count, 2);
      assert.equal(wornPriced.garment.cpw, 50000);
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

  it('stores studio calendar entries under defaultCloset for members and merges screen wearable garments into calendar picker', () => {
    assert.equal(
      resolveCalendarClosetOwner({ id: 7, defaultCloset: 'closet_u7' }, 'shared_abc', false),
      'closet_u7'
    );
    assert.equal(
      resolveCalendarClosetOwner({ id: 7, defaultCloset: '' }, 'shared_abc', false),
      'shared_abc'
    );
    assert.equal(
      resolveCalendarClosetOwner({ id: 7, defaultCloset: null }, 'shared_abc', false),
      'shared_abc'
    );
    assert.equal(
      resolveCalendarClosetOwner({ id: 0, defaultCloset: 'closet_x' }, 'sample', false),
      'sample'
    );
    assert.equal(
      resolveCalendarClosetOwner(
        { id: 7, isSampleDemo: true, defaultCloset: 'closet_u7' },
        'sample',
        false
      ),
      'sample'
    );
    assert.equal(
      resolveCalendarClosetOwner({ id: 7, defaultCloset: 'closet_u7' }, 'sample', true),
      'sample'
    );
    assert.equal(resolveCalendarClosetOwner(null, '', false), 'sample');

    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const studioSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/OutfitStudioView.jsx'),
      'utf8'
    );
    assert.match(studioSrc, /resolveCalendarClosetOwner\(/);
    assert.equal(
      /apiFetch\('\/calendar',[\s\S]{0,160}closet_owner:\s*activeCloset/.test(studioSrc),
      false
    );

    const calendarSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/CalendarView.jsx'),
      'utf8'
    );
    assert.match(calendarSrc, /import \{ isWishlistClosetKey \} from '\.\.\/services\/closetService\.ts';/);
    const resolvedBlockStart = calendarSrc.indexOf('const resolvedGarments = useMemo(() => {');
    const resolvedBlockEnd = calendarSrc.indexOf('const activeGarments = useMemo(', resolvedBlockStart);
    assert.ok(resolvedBlockStart > 0 && resolvedBlockEnd > resolvedBlockStart);
    const resolvedBlock = calendarSrc.slice(resolvedBlockStart, resolvedBlockEnd);
    assert.match(resolvedBlock, /garmentsCloset === 'sample' \|\| isWishlistClosetKey\(garmentsCloset\)/);
    assert.match(resolvedBlock, /if \(!item \|\| item\.is_wishlist\) continue;/);
    assert.match(resolvedBlock, /owner === 'sample' \|\| isWishlistClosetKey\(owner\)/);
    assert.match(resolvedBlock, /seenIds\.has\(id\)/);
    assert.match(resolvedBlock, /merged\.push\(item\)/);
  });

  it('uses singular English count labels for 1 and plural for 0 and 2+ across calendar files', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const calendarSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/CalendarView.jsx'),
      'utf8'
    );
    const gridSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/calendar/CalendarLookbookGrid.jsx'),
      'utf8'
    );
    const drawerSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/calendar/CalendarSlideOverDrawer.jsx'),
      'utf8'
    );

    assert.equal(calendarSrc.includes('`${logs.length} ENTRIES`'), false);
    assert.equal(gridSrc.includes('`${logs.length} LOGS`'), false);
    assert.equal(gridSrc.includes('`${previewItems.length} curated pieces`'), false);
    assert.equal(drawerSrc.includes('PIECES`'), false);
    assert.equal(drawerSrc.includes('wishlist item(s)'), false);
    assert.equal(drawerSrc.includes('`${outfitItems.length} pieces`'), false);

    const tx = (lang: string, ko: string, en: string) => (lang === 'en' ? en : ko);
    const evalTxAt = (
      src: string,
      koMarker: string,
      lang: string,
      scope: Record<string, unknown>
    ): string => {
      const markerIdx = src.indexOf(koMarker);
      assert.ok(markerIdx >= 0, `Missing marker: ${koMarker}`);
      const start = src.lastIndexOf('tx(', markerIdx);
      assert.ok(start >= 0, `Missing tx( before: ${koMarker}`);
      const end = src.indexOf(')', markerIdx + koMarker.length);
      assert.ok(end > start, `Missing closing ) after: ${koMarker}`);
      const expr = src.slice(start, end + 1);
      const keys = Object.keys(scope);
      return new Function('tx', 'lang', ...keys, `return (${expr});`)(
        tx,
        lang,
        ...keys.map((k) => scope[k])
      ) as string;
    };

    assert.equal(evalTxAt(calendarSrc, '`${logs.length}건 기록`', 'en', { logs: [] }), '0 ENTRIES');
    assert.equal(evalTxAt(calendarSrc, '`${logs.length}건 기록`', 'en', { logs: [1] }), '1 ENTRY');
    assert.equal(evalTxAt(calendarSrc, '`${logs.length}건 기록`', 'en', { logs: [1, 2] }), '2 ENTRIES');
    assert.equal(evalTxAt(calendarSrc, '`${logs.length}건 기록`', 'ko', { logs: [1] }), '1건 기록');

    assert.equal(evalTxAt(gridSrc, '`총 ${logs.length}건`', 'en', { logs: [1] }), '1 LOG');
    assert.equal(evalTxAt(gridSrc, '`총 ${logs.length}건`', 'en', { logs: [1, 2] }), '2 LOGS');
    assert.equal(evalTxAt(gridSrc, '`총 ${logs.length}건`', 'ko', { logs: [1] }), '총 1건');

    assert.equal(
      evalTxAt(gridSrc, '`${previewItems.length}개 아이템 구성`', 'en', { previewItems: [] }),
      '0 curated pieces'
    );
    assert.equal(
      evalTxAt(gridSrc, '`${previewItems.length}개 아이템 구성`', 'en', { previewItems: [1] }),
      '1 curated piece'
    );
    assert.equal(
      evalTxAt(gridSrc, '`${previewItems.length}개 아이템 구성`', 'en', { previewItems: [1, 2] }),
      '2 curated pieces'
    );
    assert.equal(
      evalTxAt(gridSrc, '`${previewItems.length}개 아이템 구성`', 'ko', { previewItems: [1] }),
      '1개 아이템 구성'
    );

    assert.equal(
      evalTxAt(drawerSrc, '`${lineupPieceCount}개 아이템`', 'en', { lineupPieceCount: 0 }),
      '0 PIECES'
    );
    assert.equal(
      evalTxAt(drawerSrc, '`${lineupPieceCount}개 아이템`', 'en', { lineupPieceCount: 1 }),
      '1 PIECE'
    );
    assert.equal(
      evalTxAt(drawerSrc, '`${lineupPieceCount}개 아이템`', 'en', { lineupPieceCount: 2 }),
      '2 PIECES'
    );
    assert.equal(
      evalTxAt(drawerSrc, '`${lineupPieceCount}개 아이템`', 'ko', { lineupPieceCount: 1 }),
      '1개 아이템'
    );

    assert.equal(
      evalTxAt(
        drawerSrc,
        '`위시리스트 옷 ${selectedOutfitSplitInfo.wishlistCount}벌은 캘린더 기록에서 제외했어요.`',
        'en',
        { selectedOutfitSplitInfo: { wishlistCount: 1 } }
      ),
      'Excluded 1 wishlist item from the calendar entry.'
    );
    assert.equal(
      evalTxAt(
        drawerSrc,
        '`위시리스트 옷 ${selectedOutfitSplitInfo.wishlistCount}벌은 캘린더 기록에서 제외했어요.`',
        'en',
        { selectedOutfitSplitInfo: { wishlistCount: 2 } }
      ),
      'Excluded 2 wishlist items from the calendar entry.'
    );
    assert.equal(
      evalTxAt(
        drawerSrc,
        '`위시리스트 옷 ${selectedOutfitSplitInfo.wishlistCount}벌은 캘린더 기록에서 제외했어요.`',
        'ko',
        { selectedOutfitSplitInfo: { wishlistCount: 1 } }
      ),
      '위시리스트 옷 1벌은 캘린더 기록에서 제외했어요.'
    );

    assert.equal(
      evalTxAt(drawerSrc, '`${outfitItems.length}개 아이템 구성`', 'en', { outfitItems: [] }),
      '0 pieces'
    );
    assert.equal(
      evalTxAt(drawerSrc, '`${outfitItems.length}개 아이템 구성`', 'en', { outfitItems: [1] }),
      '1 piece'
    );
    assert.equal(
      evalTxAt(drawerSrc, '`${outfitItems.length}개 아이템 구성`', 'en', { outfitItems: [1, 2] }),
      '2 pieces'
    );
    assert.equal(
      evalTxAt(drawerSrc, '`${outfitItems.length}개 아이템 구성`', 'ko', { outfitItems: [1] }),
      '1개 아이템 구성'
    );
  });
});
