import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  fetchCalendarRangePages,
  filterCalendarLogsForCloset,
  getCalendarMonthRangeByKey,
  getVisibleCalendarRange,
  mergeCalendarLogsById,
  mergeReloadedCalendarLogs,
  shouldFetchOlderCalendarRange,
} from '../../src/components/calendar/calendarHelpers.js';
import { setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';
import {
  extractClosetKeyFromCacheKey,
  isCacheKeyForCloset,
  isClosetScopedCacheKey,
  isMixedOrUnscopedClosetCacheKey,
} from '../../src/utils/closetAccessLoss.ts';
import {
  purgeAllLocalUserData,
  purgeClosetOfflineCache,
  purgeDeniedClosetOfflineCache,
  readCachedResponse,
  setOfflineUserScope,
  writeCachedResponse,
} from '../../src/utils/offlineSync.ts';

afterEach(async () => {
  await purgeAllLocalUserData();
  setCurrentDeviceMemberId('guest');
});

describe('calendar range helpers', () => {
  it('computes visible month and week ranges including neighbour-month days', () => {
    const feb2026 = getVisibleCalendarRange('2026-02-15', 'month');
    assert.deepEqual(feb2026, {
      monthKey: '2026-02',
      from: '2026-02-01',
      to: '2026-03-07',
    });

    const aug2026 = getVisibleCalendarRange('2026-08-10', 'month');
    assert.deepEqual(aug2026, {
      monthKey: '2026-08',
      from: '2026-07-26',
      to: '2026-09-05',
    });

    const weekSpan = getVisibleCalendarRange('2026-01-01', 'week');
    assert.deepEqual(weekSpan, {
      monthKey: '2026-01',
      from: '2025-12-28',
      to: '2026-01-03',
    });

    assert.deepEqual(getCalendarMonthRangeByKey('2026-08'), aug2026);
    assert.equal(getCalendarMonthRangeByKey('2026-13'), null);
    assert.equal(getCalendarMonthRangeByKey('invalid'), null);
  });

  it('decides when to fetch an older calendar range', () => {
    const loaded = new Set(['2026-06']);
    assert.equal(
      shouldFetchOlderCalendarRange({
        browserOnly: false,
        loading: false,
        truncated: true,
        oldestDate: '2026-08-01',
        rangeFrom: '2026-07-26',
        monthKey: '2026-08',
        loadedMonthKeys: loaded,
      }),
      true
    );
    assert.equal(
      shouldFetchOlderCalendarRange({
        browserOnly: true,
        loading: false,
        truncated: true,
        oldestDate: '2026-08-01',
        rangeFrom: '2026-06-01',
        monthKey: '2026-06',
      }),
      false
    );
    assert.equal(
      shouldFetchOlderCalendarRange({
        browserOnly: false,
        loading: true,
        truncated: true,
        oldestDate: '2026-08-01',
        rangeFrom: '2026-07-26',
        monthKey: '2026-08',
      }),
      false
    );
    assert.equal(
      shouldFetchOlderCalendarRange({
        browserOnly: false,
        loading: false,
        truncated: false,
        oldestDate: '2026-08-01',
        rangeFrom: '2026-07-26',
        monthKey: '2026-08',
      }),
      false
    );
    assert.equal(
      shouldFetchOlderCalendarRange({
        browserOnly: false,
        loading: false,
        truncated: true,
        oldestDate: '2026-08-01',
        rangeFrom: '2026-08-01',
        monthKey: '2026-08',
      }),
      true
    );
    assert.equal(
      shouldFetchOlderCalendarRange({
        browserOnly: false,
        loading: false,
        truncated: true,
        oldestDate: '2026-08-01',
        rangeFrom: '2026-08-02',
        monthKey: '2026-08',
      }),
      false
    );
    assert.equal(
      shouldFetchOlderCalendarRange({
        browserOnly: false,
        loading: false,
        truncated: true,
        oldestDate: '2026-08-01',
        rangeFrom: '2026-05-31',
        monthKey: '2026-06',
        loadedMonthKeys: loaded,
      }),
      false
    );
    assert.equal(
      shouldFetchOlderCalendarRange({
        browserOnly: false,
        loading: false,
        truncated: true,
        oldestDate: null,
        rangeFrom: '2026-06-01',
        monthKey: '2026-06',
      }),
      false
    );
  });

  it('merges logs by id with incoming rows winning and sorts newest first', () => {
    const existing = [
      { id: 10, worn_date: '2026-06-05', note: 'old' },
      { id: 2, worn_date: '2026-08-01', note: 'recent' },
    ];
    const incoming = [
      { id: '10', worn_date: '2026-06-05', note: 'updated' },
      { id: 11, worn_date: '2026-06-05', note: 'newer-same-day' },
      { id: null, worn_date: '2026-06-06', note: 'skip' },
    ];
    const merged = mergeCalendarLogsById(existing, incoming);
    assert.deepEqual(
      merged.map((row) => ({ id: row.id, note: row.note })),
      [
        { id: 2, note: 'recent' },
        { id: 11, note: 'newer-same-day' },
        { id: '10', note: 'updated' },
      ]
    );
    assert.equal(existing[0].note, 'old');
  });

  it('filters foreign closet logs for single-closet requests while allowing all', () => {
    const rows = [
      { id: 1, closet_owner: 'closet_a', worn_date: '2026-06-01' },
      { id: 2, closet_owner: 'closet_b', worn_date: '2026-06-02' },
      { id: 3, worn_date: '2026-06-03' },
    ];
    assert.deepEqual(
      filterCalendarLogsForCloset(rows, 'closet_a').map((r) => r.id),
      [1, 3]
    );
    assert.deepEqual(
      filterCalendarLogsForCloset(rows, 'all').map((r) => r.id),
      [1, 2, 3]
    );
  });

  it('merges reloaded base and open range responses without losing failed months or keeping deleted/moved duplicates', () => {
    const merged = mergeReloadedCalendarLogs({
      baseLogs: [
        { id: 20, closet_owner: 'closet_a', worn_date: '2026-09-10', note: 'moved-to-sep' },
      ],
      rangeResults: [
        {
          ok: true,
          from: '2026-06-01',
          to: '2026-07-04',
          logs: [
            { id: 11, closet_owner: 'closet_a', worn_date: '2026-06-12', note: 'fresh-june' },
            { id: 99, closet_owner: 'closet_b', worn_date: '2026-06-13', note: 'foreign' },
          ],
        },
        {
          ok: false,
          from: '2026-04-26',
          to: '2026-05-30',
          logs: [],
        },
      ],
      previousLogs: [
        { id: 10, closet_owner: 'closet_a', worn_date: '2026-06-10', note: 'deleted-in-june' },
        { id: 20, closet_owner: 'closet_a', worn_date: '2026-05-10', note: 'stale-may-copy' },
        { id: 30, closet_owner: 'closet_a', worn_date: '2026-05-12', note: 'keep-may' },
        { id: 31, closet_owner: 'closet_a', worn_date: '2026-05-14', note: 'deleted-in-may' },
      ],
      deletedLogId: 31,
      expectedCloset: 'closet_a',
    });
    assert.deepEqual(
      merged.map((r) => ({ id: r.id, worn_date: r.worn_date, note: r.note })),
      [
        { id: 20, worn_date: '2026-09-10', note: 'moved-to-sep' },
        { id: 11, worn_date: '2026-06-12', note: 'fresh-june' },
        { id: 30, worn_date: '2026-05-12', note: 'keep-may' },
      ]
    );
  });

  it('pages through 1001 rows by stepping to to oldestDate and marks the month loaded', async () => {
    const requested: Array<{ from: string; to: string }> = [];
    const makeRows = (ids: number[], dateForId: (id: number) => string) =>
      ids.map((id) => ({ id, closet_owner: 'closet_a', worn_date: dateForId(id) }));

    const result = await fetchCalendarRangePages({
      from: '2026-06-01',
      to: '2026-06-30',
      expectedCloset: 'closet_a',
      fetchPage: async ({ from, to }) => {
        requested.push({ from, to });
        if (requested.length === 1) {
          const ids = Array.from({ length: 500 }, (_, i) => 1001 - i);
          return {
            logs: makeRows(ids, (id) => (id >= 550 ? '2026-06-25' : '2026-06-20')),
            truncated: true,
            oldestDate: '2026-06-20',
          };
        }
        if (requested.length === 2) {
          const ids = Array.from({ length: 500 }, (_, i) => 550 - i);
          return {
            logs: makeRows(ids, (id) => (id >= 100 ? '2026-06-20' : '2026-06-10')),
            truncated: true,
            oldestDate: '2026-06-10',
          };
        }
        const ids = Array.from({ length: 100 }, (_, i) => 100 - i);
        return {
          logs: makeRows(ids, (id) => (id > 1 ? '2026-06-10' : '2026-06-01')),
          truncated: false,
          oldestDate: '2026-06-01',
        };
      },
    });

    assert.deepEqual(requested, [
      { from: '2026-06-01', to: '2026-06-30' },
      { from: '2026-06-01', to: '2026-06-20' },
      { from: '2026-06-01', to: '2026-06-10' },
    ]);
    assert.equal(result.ok, true);
    assert.equal(result.logs.length, 1001);
    assert.equal(result.truncated, false);
    assert.equal(result.fromOfflineCache, false);
    assert.equal(result.markLoaded, true);
    assert.equal(result.pagesFetched, 3);
  });

  it('stops paging when a page adds no new ids or hits the 5-page cap', async () => {
    const stuckResult = await fetchCalendarRangePages({
      from: '2026-06-01',
      to: '2026-06-30',
      expectedCloset: 'closet_a',
      fetchPage: async () => ({
        logs: Array.from({ length: 500 }, (_, i) => ({
          id: 500 - i,
          closet_owner: 'closet_a',
          worn_date: '2026-06-15',
        })),
        truncated: true,
        oldestDate: '2026-06-15',
      }),
    });
    assert.equal(stuckResult.ok, true);
    assert.equal(stuckResult.logs.length, 500);
    assert.equal(stuckResult.pagesFetched, 2);
    assert.equal(stuckResult.truncated, true);
    assert.equal(stuckResult.markLoaded, false);

    let call = 0;
    const cappedResult = await fetchCalendarRangePages({
      from: '2026-06-01',
      to: '2026-06-30',
      expectedCloset: 'closet_a',
      fetchPage: async () => {
        call += 1;
        return {
          logs: [{ id: 1000 - call, closet_owner: 'closet_a', worn_date: `2026-06-${String(20 - call).padStart(2, '0')}` }],
          truncated: true,
          oldestDate: `2026-06-${String(20 - call).padStart(2, '0')}`,
        };
      },
    });
    assert.equal(cappedResult.ok, true);
    assert.equal(cappedResult.pagesFetched, 5);
    assert.equal(cappedResult.truncated, true);
    assert.equal(cappedResult.markLoaded, false);
  });

  it('preserves a month loaded while a reload was running and replaces only asked ranges', () => {
    const merged = mergeReloadedCalendarLogs({
      baseLogs: [
        { id: 100, closet_owner: 'closet_a', worn_date: '2026-09-01', note: 'base' },
      ],
      rangeResults: [
        {
          ok: true,
          from: '2026-05-31',
          to: '2026-07-04',
          truncated: false,
          fromOfflineCache: false,
          logs: [{ id: 21, closet_owner: 'closet_a', worn_date: '2026-06-15', note: 'fresh-june' }],
        },
        {
          ok: true,
          from: '2026-03-29',
          to: '2026-05-02',
          truncated: true,
          fromOfflineCache: false,
          logs: [{ id: 41, closet_owner: 'closet_a', worn_date: '2026-04-20', note: 'partial-april' }],
        },
      ],
      previousLogs: [
        { id: 20, closet_owner: 'closet_a', worn_date: '2026-06-10', note: 'removed-in-june' },
        { id: 30, closet_owner: 'closet_a', worn_date: '2026-05-12', note: 'loaded-meanwhile' },
        { id: 31, closet_owner: 'closet_a', worn_date: '2026-05-14', note: 'deleted-during-reload' },
        { id: 40, closet_owner: 'closet_a', worn_date: '2026-04-10', note: 'keep-from-truncated-april' },
      ],
      deletedLogId: 31,
      expectedCloset: 'closet_a',
    });

    assert.deepEqual(
      merged.map((r) => ({ id: r.id, note: r.note })),
      [
        { id: 100, note: 'base' },
        { id: 21, note: 'fresh-june' },
        { id: 30, note: 'loaded-meanwhile' },
        { id: 41, note: 'partial-april' },
        { id: 40, note: 'keep-from-truncated-april' },
      ]
    );
  });

  it('does not mark a month as loaded when the range comes from the offline cache', async () => {
    const offlineComplete = await fetchCalendarRangePages({
      from: '2026-06-01',
      to: '2026-06-30',
      expectedCloset: 'closet_a',
      fetchPage: async () => ({
        logs: [{ id: 1, closet_owner: 'closet_a', worn_date: '2026-06-05' }],
        truncated: false,
        oldestDate: '2026-06-05',
        _fromOfflineCache: true,
      }),
    });
    assert.equal(offlineComplete.ok, true);
    assert.equal(offlineComplete.logs.length, 1);
    assert.equal(offlineComplete.fromOfflineCache, true);
    assert.equal(offlineComplete.markLoaded, false);
    assert.equal(offlineComplete.pagesFetched, 1);

    const offlineTruncated = await fetchCalendarRangePages({
      from: '2026-06-01',
      to: '2026-06-30',
      expectedCloset: 'closet_a',
      fetchPage: async () => ({
        logs: [{ id: 2, closet_owner: 'closet_a', worn_date: '2026-06-15' }],
        truncated: true,
        oldestDate: '2026-06-15',
        _fromOfflineCache: true,
      }),
    });
    assert.equal(offlineTruncated.ok, true);
    assert.equal(offlineTruncated.fromOfflineCache, true);
    assert.equal(offlineTruncated.markLoaded, false);
    assert.equal(offlineTruncated.pagesFetched, 1);
  });
});

describe('offline cache closet access rules for calendar range keys', () => {
  it('reads closet scope accurately from range query paths', () => {
    const keyA = '/calendar?closet=closet_a&from=2026-06-01&to=2026-06-30';
    const keyAReversed = '/calendar?from=2026-06-01&to=2026-06-30&closet=closet_a';
    const keyAll = '/calendar?closet=all&from=2026-06-01&to=2026-06-30';
    const keyMissing = '/calendar?from=2026-06-01&to=2026-06-30';
    const keyDup = '/calendar?closet=closet_a&closet=closet_b&from=2026-06-01&to=2026-06-30';

    assert.equal(isClosetScopedCacheKey(keyA), true);
    assert.equal(extractClosetKeyFromCacheKey(keyA), 'closet_a');
    assert.equal(extractClosetKeyFromCacheKey(keyAReversed), 'closet_a');
    assert.equal(isMixedOrUnscopedClosetCacheKey(keyA), false);
    assert.equal(isCacheKeyForCloset(keyA, 'closet_a'), true);
    assert.equal(isCacheKeyForCloset(keyA, 'closet_b'), false);

    assert.equal(extractClosetKeyFromCacheKey(keyAll), '');
    assert.equal(extractClosetKeyFromCacheKey(keyMissing), '');
    assert.equal(extractClosetKeyFromCacheKey(keyDup), '');
    assert.equal(isMixedOrUnscopedClosetCacheKey(keyAll), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey(keyMissing), true);
    assert.equal(isMixedOrUnscopedClosetCacheKey(keyDup), true);
  });

  it('purges and denies cached range answers per closet without affecting other closets', async () => {
    setCurrentDeviceMemberId('42');
    setOfflineUserScope('tok_range_user_42');
    const keyA = '/calendar?closet=shared_a&from=2026-06-01&to=2026-06-30';
    const keyB = '/calendar?closet=shared_b&from=2026-06-01&to=2026-06-30';

    await writeCachedResponse(keyA, { logs: [{ id: 1, closet_owner: 'shared_a' }] });
    await writeCachedResponse(keyB, { logs: [{ id: 2, closet_owner: 'shared_b' }] });

    await purgeClosetOfflineCache('shared_a');
    assert.equal(await readCachedResponse(keyA), null);
    assert.deepEqual(await readCachedResponse(keyB), {
      logs: [{ id: 2, closet_owner: 'shared_b' }],
    });

    await writeCachedResponse(keyA, { logs: [{ id: 1, closet_owner: 'shared_a' }] });
    assert.equal(await readCachedResponse(keyA), null);

    await purgeDeniedClosetOfflineCache('shared_b');
    assert.equal(await readCachedResponse(keyB), null);
  });
});

it('a row the newest list lacks is gone after a reload, older and unknown days stay', () => {
  const row = (id: number, worn_date: string) => ({ id, worn_date, closet_owner: 'c1' });
  const previousLogs = [row(1, '2026-12-20'), row(2, '2026-12-10'), row(3, '2026-11-02')];
  const ids = (baseCoversFrom: string | null) =>
    mergeReloadedCalendarLogs({
      baseLogs: [row(9, '2026-12-25')],
      previousLogs,
      expectedCloset: 'c1',
      baseCoversFrom,
    })
      .map((entry: Record<string, any>) => Number(entry.id))
      .sort((x: number, y: number) => x - y);
  assert.deepEqual(ids('2026-12-11'), [2, 3, 9]);
  assert.deepEqual(ids(''), [9]);
  assert.deepEqual(ids(null), [1, 2, 3, 9]);
});
