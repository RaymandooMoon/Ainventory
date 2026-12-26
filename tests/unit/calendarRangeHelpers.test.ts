import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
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
