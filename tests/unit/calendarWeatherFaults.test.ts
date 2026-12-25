// Unit table-driven tests for calendar weather freshness across place timezones and midnight (item 4).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildCalendarDrawerInitialState,
  isWeatherFreshForDate,
  resolveDefaultWeatherFields,
  resolveDrawerWeatherOnDateChange,
} from '../../src/components/calendar/calendarHelpers.js';

describe('Calendar weather place-day & midnight faults', () => {
  it('checks place timezone day like hasPlaceDayPassed and never keeps dateless weather across midnight', () => {
    const empty = { weatherKey: '', tempInput: '' };
    const rain = { weatherKey: 'rain', tempInput: '13' };

    const cases: Array<{
      label: string;
      liveWeather: Record<string, unknown>;
      targetDate: string;
      nowMs: number;
      expectedFresh: boolean;
      expectedFields: { weatherKey: string; tempInput: string };
    }> = [
      {
        label: 'Seoul day passed while LA device date still equals forecast date',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          date: '2026-12-24',
          timezone: 'Asia/Seoul',
          dayTarget: 'today',
        },
        targetDate: '2026-12-24',
        nowMs: Date.UTC(2026, 11, 25, 0, 30, 0), // Seoul 2026-12-25 09:30, LA 2026-12-24 16:30
        expectedFresh: false,
        expectedFields: empty,
      },
      {
        label: 'Seoul just past midnight while UTC date is still forecast date',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          date: '2026-12-25',
          timezone: 'Asia/Seoul',
          dayTarget: 'today',
        },
        targetDate: '2026-12-25',
        nowMs: Date.UTC(2026, 11, 25, 15, 0, 0), // Seoul 2026-12-26 00:00, UTC 2026-12-25 15:00
        expectedFresh: false,
        expectedFields: empty,
      },
      {
        label: 'Seoul 1 minute before midnight remains fresh',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          date: '2026-12-25',
          timezone: 'Asia/Seoul',
          dayTarget: 'today',
        },
        targetDate: '2026-12-25',
        nowMs: Date.UTC(2026, 11, 25, 14, 59, 0), // Seoul 2026-12-25 23:59
        expectedFresh: true,
        expectedFields: rain,
      },
      {
        label: 'New York still on Dec 25 at 23:30 EST (UTC Dec 26 04:30) remains fresh',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          date: '2026-12-25',
          timezone: 'America/New_York',
          dayTarget: 'today',
        },
        targetDate: '2026-12-25',
        nowMs: Date.UTC(2026, 11, 26, 4, 30, 0),
        expectedFresh: true,
        expectedFields: rain,
      },
      {
        label: 'New York just past midnight at UTC Dec 26 05:00 is rejected',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          date: '2026-12-25',
          timezone: 'America/New_York',
          dayTarget: 'today',
        },
        targetDate: '2026-12-25',
        nowMs: Date.UTC(2026, 11, 26, 5, 0, 0),
        expectedFresh: false,
        expectedFields: empty,
      },
      {
        label: 'Forecast date ahead of selected targetDate is rejected',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          date: '2026-12-25',
          timezone: 'Asia/Seoul',
          dayTarget: 'today',
        },
        targetDate: '2026-12-24',
        nowMs: Date.UTC(2026, 11, 25, 0, 30, 0),
        expectedFresh: false,
        expectedFields: empty,
      },
      {
        label: 'Invalid timezone falls back to forecast date === targetDate',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          date: '2026-12-25',
          timezone: 'Invalid/Zone',
          dayTarget: 'today',
        },
        targetDate: '2026-12-25',
        nowMs: Date.UTC(2026, 11, 25, 16, 0, 0),
        expectedFresh: true,
        expectedFields: rain,
      },
      {
        label: 'Dateless weather fetched 20 min before local midnight is rejected after midnight',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          fetchedAt: new Date(2026, 11, 24, 23, 40, 0).getTime(),
        },
        targetDate: '2026-12-25',
        nowMs: new Date(2026, 11, 25, 0, 10, 0).getTime(),
        expectedFresh: false,
        expectedFields: empty,
      },
      {
        label: 'Whitespace date behaves as dateless and is rejected across local midnight',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          date: '   ',
          fetchedAt: new Date(2026, 11, 24, 23, 50, 0).getTime(),
        },
        targetDate: '2026-12-25',
        nowMs: new Date(2026, 11, 25, 0, 5, 0).getTime(),
        expectedFresh: false,
        expectedFields: empty,
      },
      {
        label: 'Dateless weather crossing place timezone midnight is rejected even on same UTC day',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          timezone: 'Asia/Seoul',
          fetchedAt: Date.UTC(2026, 11, 25, 14, 50, 0), // Seoul 2026-12-25 23:50
        },
        targetDate: '2026-12-25',
        nowMs: Date.UTC(2026, 11, 25, 15, 10, 0), // Seoul 2026-12-26 00:10
        expectedFresh: false,
        expectedFields: empty,
      },
      {
        label: 'Dateless weather from same day and under 3 hours remains fresh',
        liveWeather: {
          condition: '비 예보',
          tempCurrent: 13.2,
          fetchedAt: new Date(2026, 11, 25, 8, 0, 0).getTime(),
        },
        targetDate: '2026-12-25',
        nowMs: new Date(2026, 11, 25, 9, 30, 0).getTime(),
        expectedFresh: true,
        expectedFields: rain,
      },
    ];

    for (const tc of cases) {
      assert.equal(
        isWeatherFreshForDate(tc.liveWeather, tc.targetDate, tc.nowMs),
        tc.expectedFresh,
        `isWeatherFreshForDate: ${tc.label}`
      );
      assert.deepEqual(
        resolveDefaultWeatherFields(tc.liveWeather, tc.targetDate, tc.targetDate, tc.nowMs),
        tc.expectedFields,
        `resolveDefaultWeatherFields: ${tc.label}`
      );
      assert.deepEqual(
        resolveDrawerWeatherOnDateChange({
          isNewEntry: true,
          weatherEditedByHand: false,
          nextDate: tc.targetDate,
          todayStr: tc.targetDate,
          liveWeather: tc.liveWeather,
          nowMs: tc.nowMs,
        }),
        tc.expectedFields,
        `resolveDrawerWeatherOnDateChange: ${tc.label}`
      );
      const drawerState = buildCalendarDrawerInitialState({
        selectedDate: tc.targetDate,
        todayStr: tc.targetDate,
        liveWeather: tc.liveWeather,
        initialEntryId: 'new',
        nowMs: tc.nowMs,
      });
      assert.equal(
        drawerState.weatherKey,
        tc.expectedFields.weatherKey,
        `buildCalendarDrawerInitialState weatherKey: ${tc.label}`
      );
      assert.equal(
        drawerState.tempInput,
        tc.expectedFields.tempInput,
        `buildCalendarDrawerInitialState tempInput: ${tc.label}`
      );
    }
  });
});
