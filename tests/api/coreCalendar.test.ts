import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  WEATHER_MAX_AGE_MS,
  buildCalendarDrawerInitialState,
  isWeatherFreshForDate,
  resolveDefaultWeatherFields,
  resolveDrawerWeatherOnDateChange,
} from '../../src/components/calendar/calendarHelpers.js';
import { getLatestLocalToday } from '../../src/shared/calendarDateRules.js';
import { reconcileLastWornDate } from '../../server/calendarStatsService.js';
import {
  type CoreApiContext,
  type TestUser,
  baseGarment,
  startCoreApiServer,
} from '../helpers/coreApi.ts';

describe('core calendar wear logs, ownership, dates, and weather freshness', () => {
  let ctx: CoreApiContext;
  let alice: TestUser;
  let bob: TestUser;
  let siteDemoToken = '';
  let g1 = 0;
  let g2 = 0;
  let wishG = 0;
  let bobG = 0;
  let o1 = 0;
  let bobO = 0;

  async function addGarment(user: TestUser, owner: string, name: string): Promise<number> {
    const res = await ctx.request('POST', '/api/garments', {
      token: user.token,
      body: baseGarment(owner, { name }),
    });
    assert.equal(res.status, 201);
    return Number(res.body.garment.id);
  }

  async function statsOf(table: 'garments' | 'outfits', id: number) {
    const row = await ctx.db
      .prepare(`SELECT wear_count, last_worn_date FROM ${table} WHERE id = ?`)
      .get(id);
    return {
      wearCount: Number(row?.wear_count ?? 0),
      lastWornDate: (row?.last_worn_date as string | null | undefined) ?? null,
    };
  }

  before(async () => {
    ctx = await startCoreApiServer();
    alice = await ctx.registerUser('cal-alice@example.com', 'CalAlice');
    bob = await ctx.registerUser('cal-bob@example.com', 'CalBob');
    siteDemoToken = await ctx.loginSiteDemo();
    g1 = await addGarment(alice, alice.defaultCloset, '앨리스 셔츠 1');
    g2 = await addGarment(alice, alice.defaultCloset, '앨리스 셔츠 2');
    wishG = await addGarment(alice, alice.wishlistClosetKey, '위시 니트');
    bobG = await addGarment(bob, bob.defaultCloset, '밥 코트');
    const aOut = await ctx.request('POST', '/api/outfits', {
      token: alice.token,
      body: { closet_owner: alice.defaultCloset, title: 'A룩', item_ids: [g1] },
    });
    const bOut = await ctx.request('POST', '/api/outfits', {
      token: bob.token,
      body: { closet_owner: bob.defaultCloset, title: 'B룩', item_ids: [bobG] },
    });
    assert.equal(aOut.status, 201);
    assert.equal(bOut.status, 201);
    o1 = Number(aOut.body.id);
    bobO = Number(bOut.body.id);
  });

  after(async () => {
    await ctx.close();
  });

  it('23, 24. counts only worn logs, reconciles edits and double deletes, and enforces only_if_no_worn_log and delete expect', async () => {
    const post = (body: Record<string, unknown>) =>
      ctx.request('POST', '/api/calendar', { token: alice.token, body: { closet_owner: alice.defaultCloset, ...body } });
    const patch = (id: number, body: Record<string, unknown>) =>
      ctx.request('PATCH', `/api/calendar/${id}`, { token: alice.token, body });
    const del = (id: number, body?: Record<string, unknown>) =>
      ctx.request('DELETE', `/api/calendar/${id}`, { token: alice.token, body });

    const planned = await post({ worn_date: '2026-11-10', outfit_id: o1, item_ids: [g1], status: 'planned' });
    assert.equal(planned.status, 201);
    assert.deepEqual(await statsOf('garments', g1), { wearCount: 0, lastWornDate: null });
    assert.deepEqual(await statsOf('outfits', o1), { wearCount: 0, lastWornDate: null });

    const id1 = Number(planned.body.id);
    assert.equal((await patch(id1, { status: 'worn' })).status, 200);
    assert.deepEqual(await statsOf('garments', g1), { wearCount: 1, lastWornDate: '2026-11-10' });
    assert.deepEqual(await statsOf('outfits', o1), { wearCount: 1, lastWornDate: '2026-11-10' });

    assert.equal((await patch(id1, { worn_date: '2026-11-12', outfit_id: null, item_ids: [g2] })).status, 200);
    assert.deepEqual(await statsOf('garments', g1), { wearCount: 0, lastWornDate: null });
    assert.deepEqual(await statsOf('outfits', o1), { wearCount: 0, lastWornDate: null });
    assert.deepEqual(await statsOf('garments', g2), { wearCount: 1, lastWornDate: '2026-11-12' });

    const dup = await post({ worn_date: '2026-11-15', item_ids: [g2, g2], status: 'worn' });
    assert.equal(dup.status, 201);
    assert.deepEqual(await statsOf('garments', g2), { wearCount: 2, lastWornDate: '2026-11-15' });

    assert.equal((await del(Number(dup.body.id))).status, 200);
    assert.equal((await del(Number(dup.body.id))).status, 404);
    assert.deepEqual(await statsOf('garments', g2), { wearCount: 1, lastWornDate: '2026-11-12' });

    const racedDel = await Promise.all([del(id1), del(id1)]);
    assert.deepEqual(racedDel.map((r) => r.status).sort((a, b) => a - b), [200, 404]);
    assert.deepEqual(await statsOf('garments', g2), { wearCount: 0, lastWornDate: null });

    const fromOutfit = await post({ worn_date: '2026-11-18', outfit_id: o1, item_ids: [], status: 'worn' });
    assert.equal(fromOutfit.status, 201);
    assert.deepEqual(await statsOf('garments', g1), { wearCount: 1, lastWornDate: '2026-11-18' });
    assert.equal((await del(Number(fromOutfit.body.id))).status, 200);

    // only_if_no_worn_log: planned does not block worn; second/concurrent worn gives 409
    assert.equal((await post({ worn_date: '2026-12-20', item_ids: [g1], status: 'planned' })).status, 201);
    const once1 = await post({
      worn_date: '2026-12-20', item_ids: [g1], status: 'worn', weather_summary: '맑음',
      temp_c: 4, note: '첫 기록', only_if_no_worn_log: true,
    });
    const once2 = await post({ worn_date: '2026-12-20', item_ids: [g1], status: 'worn', only_if_no_worn_log: true });
    assert.equal(once1.status, 201);
    assert.equal(once2.status, 409);
    assert.equal(once2.body.error, 'ALREADY_LOGGED');
    assert.equal(Number(once2.body.log.id), Number(once1.body.id));
    assert.equal((await statsOf('garments', g1)).wearCount, 1);

    const racedOnce = await Promise.all([
      post({ worn_date: '2026-12-21', item_ids: [g1], status: 'worn', only_if_no_worn_log: true }),
      post({ worn_date: '2026-12-21', item_ids: [g1], status: 'worn', only_if_no_worn_log: true }),
    ]);
    assert.deepEqual(racedOnce.map((r) => r.status).sort((a, b) => a - b), [201, 409]);
    assert.equal((await statsOf('garments', g1)).wearCount, 2);

    const baseExpect = {
      worn_date: '2026-12-20', status: 'worn', item_ids: [g1], outfit_id: null,
      note: '첫 기록', weather_summary: '맑음', temp_c: 4,
    };
    const badExpects: Array<[string, unknown]> = [
      ['date changed', { ...baseExpect, worn_date: '2026-12-22' }],
      ['status changed', { ...baseExpect, status: 'planned' }],
      ['item changed', { ...baseExpect, item_ids: [g2] }],
      ['item non-array', { ...baseExpect, item_ids: String(g1) }],
      ['outfit changed', { ...baseExpect, outfit_id: o1 }],
      ['note changed', { ...baseExpect, note: '수정됨' }],
      ['weather changed', { ...baseExpect, weather_summary: '비' }],
      ['temp changed', { ...baseExpect, temp_c: 9 }],
      ['temp null', { ...baseExpect, temp_c: null }],
      ['temp bad string', { ...baseExpect, temp_c: 'bad' }],
    ];
    for (const [name, expect] of badExpects) {
      const res = await del(Number(once1.body.id), { expect });
      assert.equal(res.status, 409, name);
      assert.equal(res.body.error, 'LOG_CHANGED', name);
    }
    const invalidExpects: Array<[string, unknown]> = [
      ['array expect', []],
      ['string expect', 'bad'],
      ['number expect', 123],
    ];
    for (const [name, expect] of invalidExpects) {
      const res = await del(Number(once1.body.id), { expect });
      assert.equal(res.status, 400, name);
      assert.equal(res.body.error, '올바른 비교 정보가 필요합니다.', name);
    }
    const okDel = await del(Number(once1.body.id), {
      expect: { ...baseExpect, worn_date: '2026-12-20T00:00:00.000Z', item_ids: [g1, g1], note: ' 첫 기록 ', weather_summary: ' 맑음 ', temp_c: '4' },
    });
    assert.equal(okDel.status, 200);
    assert.equal((await statsOf('garments', g1)).wearCount, 1);

    assert.equal(reconcileLastWornDate({ currentLastWorn: '2026-11-12', newWearCount: 1, maxLogDate: null, remainingLogCount: 0, prevContributedDate: '2026-11-12' }), '2026-11-12');
    assert.equal(reconcileLastWornDate({ currentLastWorn: '2026-11-12', newWearCount: 1, maxLogDate: '2026-11-05', remainingLogCount: 1, prevContributedDate: '2026-11-12' }), '2026-11-05');
    assert.equal(reconcileLastWornDate({ currentLastWorn: '2026-11-12', newWearCount: 0, maxLogDate: '2026-11-05', remainingLogCount: 0, prevContributedDate: '2026-11-12' }), null);
  });

  it('25. drops foreign garments like missing ids, refuses foreign outfits, wishlist items, and writes by sample or unauthenticated accounts', async () => {
    const missingGarmentId = 99999999;
    const postCases: Array<{ name: string; token?: string; headers?: Record<string, string>; body: Record<string, unknown>; status: number; code?: string }> = [
      { name: 'anonymous', body: { item_ids: [g1] }, status: 401 },
      { name: 'sample guest', headers: { 'X-Demo-Mode': 'sample' }, body: { item_ids: [g1] }, status: 401 },
      { name: 'site_demo', token: siteDemoToken, body: { closet_owner: 'sample', item_ids: [g1] }, status: 403 },
      { name: 'member to sample', token: alice.token, body: { closet_owner: 'sample', item_ids: [g1] }, status: 403 },
      { name: 'member to bob closet', token: alice.token, body: { closet_owner: bob.defaultCloset, item_ids: [g1] }, status: 403 },
      { name: 'wishlist closet', token: alice.token, body: { closet_owner: alice.wishlistClosetKey, item_ids: [wishG] }, status: 400, code: 'WISHLIST' },
      { name: 'bob garment', token: alice.token, body: { closet_owner: alice.defaultCloset, item_ids: [bobG] }, status: 400 },
      { name: 'bob outfit', token: alice.token, body: { closet_owner: alice.defaultCloset, outfit_id: bobO }, status: 403 },
      { name: 'wishlist garment', token: alice.token, body: { closet_owner: alice.defaultCloset, item_ids: [wishG] }, status: 400, code: 'WISHLIST' },
      { name: 'empty worn items', token: alice.token, body: { closet_owner: alice.defaultCloset, item_ids: [], status: 'worn' }, status: 400 },
      { name: 'wrong-type items', token: alice.token, body: { closet_owner: alice.defaultCloset, item_ids: 'bad', status: 'worn' }, status: 400 },
      { name: 'missing outfit', token: alice.token, body: { closet_owner: alice.defaultCloset, outfit_id: 999999 }, status: 404 },
    ];
    for (const tc of postCases) {
      const res = await ctx.request('POST', '/api/calendar', { token: tc.token, headers: tc.headers, body: tc.body });
      assert.equal(res.status, tc.status, `POST ${tc.name}`);
      if (tc.code) assert.equal(res.body.code, tc.code, `POST ${tc.name}`);
    }
    const postMissing = await ctx.request('POST', '/api/calendar', {
      token: alice.token,
      body: { closet_owner: alice.defaultCloset, item_ids: [missingGarmentId] },
    });
    const postForeign = await ctx.request('POST', '/api/calendar', {
      token: alice.token,
      body: { closet_owner: alice.defaultCloset, item_ids: [bobG] },
    });
    assert.equal(postForeign.status, postMissing.status);
    assert.deepEqual(postForeign.body, postMissing.body);

    const postMixed = await ctx.request('POST', '/api/calendar', {
      token: alice.token,
      body: { closet_owner: alice.defaultCloset, worn_date: '2026-11-19', item_ids: [g1, bobG], status: 'worn' },
    });
    assert.equal(postMixed.status, 201);
    const mixedRow = await ctx.db.prepare('SELECT item_ids, counted_wears FROM wear_logs WHERE id = ?').get(Number(postMixed.body.id));
    assert.deepEqual(JSON.parse(String(mixedRow?.item_ids || '[]')), [g1]);
    assert.equal(JSON.stringify(postMixed.body).includes('밥 코트'), false);
    assert.equal(String(mixedRow?.counted_wears || '').includes(`"g":${bobG},`), false);

    const emptyPlan = await ctx.request('POST', '/api/calendar', {
      token: alice.token,
      body: { closet_owner: alice.defaultCloset, worn_date: '2026-11-20', item_ids: [], status: 'planned' },
    });
    assert.equal(emptyPlan.status, 201);
    const aliceLog = await ctx.request('POST', '/api/calendar', {
      token: alice.token,
      body: { closet_owner: alice.defaultCloset, worn_date: '2026-11-21', item_ids: [g1], status: 'worn' },
    });
    const logId = Number(aliceLog.body.id);

    for (const [name, token, headers, status] of [
      ['anonymous', undefined, undefined, 401],
      ['sample guest', undefined, { 'X-Demo-Mode': 'sample' }, 401],
      ['site_demo', siteDemoToken, undefined, 403],
      ['bob', bob.token, undefined, 403],
    ] as Array<[string, string | undefined, Record<string, string> | undefined, number]>) {
      assert.equal((await ctx.request('PATCH', `/api/calendar/${logId}`, { token, headers, body: { note: 'x' } })).status, status, `PATCH ${name}`);
      assert.equal((await ctx.request('DELETE', `/api/calendar/${logId}`, { token, headers })).status, status, `DELETE ${name}`);
    }

    for (const [name, body, status, code] of [
      ['bob outfit', { outfit_id: bobO }, 403],
      ['bob garment', { item_ids: [bobG] }, 400],
      ['wishlist garment', { item_ids: [wishG] }, 400, 'WISHLIST'],
      ['empty worn items', { item_ids: [], outfit_id: null, status: 'worn' }, 400],
    ] as Array<[string, Record<string, unknown>, number, string?]>) {
      const res = await ctx.request('PATCH', `/api/calendar/${logId}`, { token: alice.token, body });
      assert.equal(res.status, status, `PATCH ${name}`);
      if (code) assert.equal(res.body.code, code, `PATCH ${name}`);
    }

    const patchMissing = await ctx.request('PATCH', `/api/calendar/${logId}`, {
      token: alice.token,
      body: { item_ids: [missingGarmentId] },
    });
    const patchForeign = await ctx.request('PATCH', `/api/calendar/${logId}`, {
      token: alice.token,
      body: { item_ids: [bobG] },
    });
    assert.equal(patchForeign.status, patchMissing.status);
    assert.deepEqual(patchForeign.body, patchMissing.body);

    const patchMixed = await ctx.request('PATCH', `/api/calendar/${logId}`, {
      token: alice.token,
      body: { item_ids: [g1, bobG] },
    });
    assert.equal(patchMixed.status, 200);
    assert.deepEqual(patchMixed.body.log.item_ids, [g1]);
    const patchMixedRow = await ctx.db.prepare('SELECT item_ids, counted_wears FROM wear_logs WHERE id = ?').get(logId);
    assert.deepEqual(JSON.parse(String(patchMixedRow?.item_ids || '[]')), [g1]);
    assert.equal(JSON.stringify(patchMixed.body.log.items || []).includes('밥 코트'), false);
    assert.equal(String(patchMixedRow?.counted_wears || '').includes(`"g":${bobG},`), false);
    assert.deepEqual(await statsOf('garments', bobG), { wearCount: 0, lastWornDate: null });
  });

  it('26. rejects invalid dates, enforces UTC+14/UTC-12 future-worn boundary, and drops stale or wrong-day weather', async () => {
    const seeded = await ctx.request('POST', '/api/calendar', {
      token: alice.token,
      body: { closet_owner: alice.defaultCloset, worn_date: '2026-06-14', item_ids: [g1], status: 'worn' },
    });
    const editId = Number(seeded.body.id);

    const invalidDates: unknown[] = ['2026-02-30', '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026/06/15', 'bad', '2026-06-15T00:00:00Z'];
    for (const d of invalidDates) {
      assert.equal((await ctx.request('POST', '/api/calendar', { token: alice.token, body: { closet_owner: alice.defaultCloset, worn_date: d, item_ids: [g1], status: 'planned' } })).status, 400, `POST ${String(d)}`);
      assert.equal((await ctx.request('PATCH', `/api/calendar/${editId}`, { token: alice.token, body: { worn_date: d } })).status, 400, `PATCH ${String(d)}`);
    }
    assert.equal((await ctx.request('PATCH', `/api/calendar/${editId}`, { token: alice.token, body: { worn_date: '' } })).status, 400);
    assert.equal((await ctx.request('POST', '/api/calendar', { token: alice.token, body: { closet_owner: alice.defaultCloset, worn_date: '2024-02-29', item_ids: [g1], status: 'worn' } })).status, 201);

    const beforeUtc14 = Date.parse('2026-06-15T09:59:59.999Z');
    await ctx.withFixedNow(beforeUtc14, async () => {
      assert.equal(getLatestLocalToday(), '2026-06-15');
      assert.equal((await ctx.request('POST', '/api/calendar', { token: alice.token, body: { closet_owner: alice.defaultCloset, worn_date: '2026-06-16', item_ids: [g1], status: 'worn' } })).status, 400);
      const autoPlan = await ctx.request('POST', '/api/calendar', { token: alice.token, body: { closet_owner: alice.defaultCloset, worn_date: '2026-06-16', item_ids: [g1] } });
      assert.equal(autoPlan.status, 201);
      assert.equal(autoPlan.body.status, 'planned');
    });

    await ctx.withFixedNow(Date.parse('2026-06-15T10:00:00.000Z'), async () => {
      assert.equal(getLatestLocalToday(), '2026-06-16');
      // Default status rule when a request omits status (the app always sends it).
      for (const [date, status, code, outStatus] of [
        ['2026-06-14', undefined, 201, 'worn'],    // UTC-12 today
        ['2026-06-16', undefined, 201, 'worn'],    // UTC+14 today
        ['2026-06-16', 'worn', 201, 'worn'],
        ['2026-06-17', 'worn', 400, undefined],    // one day past UTC+14
        ['2026-06-17', undefined, 201, 'planned'], // one day past UTC+14 without status
      ] as Array<[string, string | undefined, number, string | undefined]>) {
        const res = await ctx.request('POST', '/api/calendar', { token: alice.token, body: { closet_owner: alice.defaultCloset, worn_date: date, item_ids: [g1], ...(status ? { status } : {}) } });
        assert.equal(res.status, code, `${date} ${String(status)}`);
        if (outStatus) assert.equal(res.body.status, outStatus, `${date} ${String(status)}`);
      }
      const futurePlan = await ctx.request('POST', '/api/calendar', { token: alice.token, body: { closet_owner: alice.defaultCloset, worn_date: '2026-06-17', item_ids: [g1], status: 'planned' } });
      assert.equal((await ctx.request('PATCH', `/api/calendar/${editId}`, { token: alice.token, body: { worn_date: '2026-06-17' } })).status, 400);
      assert.equal((await ctx.request('PATCH', `/api/calendar/${Number(futurePlan.body.id)}`, { token: alice.token, body: { status: 'worn' } })).status, 400);
      assert.equal((await ctx.request('PATCH', `/api/calendar/${Number(futurePlan.body.id)}`, { token: alice.token, body: { note: '일정 메모' } })).status, 200);
    });

    const now = Date.parse('2026-06-15T12:00:00.000Z');
    const today = '2026-06-15';
    const live = { condition: '비 예보', tempCurrent: 13.4, date: today };
    const weatherCases: Array<[string, Record<string, any> | null, string, string, { weatherKey: string; tempInput: string }]> = [
      ['matching day', live, today, today, { weatherKey: 'rain', tempInput: '13' }],
      ['zero temp', { condition: '맑음', tempCurrent: -0.4, date: today }, today, today, { weatherKey: 'clear', tempInput: '0' }],
      ['boolean temp ignored', { condition: '맑음', tempCurrent: false, date: today }, today, today, { weatherKey: 'clear', tempInput: '' }],
      ['min/max average', { condition: '구름 조금', tempMin: 8, tempMax: 18, date: today }, today, today, { weatherKey: 'partly', tempInput: '13' }],
      ['yesterday selected', live, '2026-06-14', today, { weatherKey: '', tempInput: '' }],
      ['tomorrow selected', live, '2026-06-16', today, { weatherKey: '', tempInput: '' }],
      ['weather of other day', { ...live, date: '2026-06-14' }, today, today, { weatherKey: '', tempInput: '' }],
      ['invalid weather date', { ...live, date: '2026-02-30' }, today, today, { weatherKey: '', tempInput: '' }],
      ['unavailable', { ...live, weatherUnavailable: true }, today, today, { weatherKey: '', tempInput: '' }],
      ['fallbackUsed', { ...live, fallbackUsed: true }, today, today, { weatherKey: '', tempInput: '' }],
      ['isSimulated', { ...live, isSimulated: true }, today, today, { weatherKey: '', tempInput: '' }],
      ['dayTarget tomorrow', { ...live, dayTarget: 'tomorrow' }, today, today, { weatherKey: '', tempInput: '' }],
      ['null weather', null, today, today, { weatherKey: '', tempInput: '' }],
    ];
    for (const [name, w, sel, tod, expected] of weatherCases) {
      assert.deepEqual(resolveDefaultWeatherFields(w, sel, tod, now), expected, name);
    }
    assert.equal(isWeatherFreshForDate({ fetchedAt: now - WEATHER_MAX_AGE_MS + 1 }, today, now), true);
    assert.equal(isWeatherFreshForDate({ fetchedAt: now - WEATHER_MAX_AGE_MS }, today, now), false);
    assert.equal(isWeatherFreshForDate({ fetchedAt: now + 1 }, today, now), false);
    assert.deepEqual(resolveDrawerWeatherOnDateChange({ isNewEntry: true, weatherEditedByHand: false, currentWeatherKey: 'rain', currentTempInput: '13', nextDate: '2026-06-16', todayStr: today, liveWeather: live, nowMs: now }), { weatherKey: '', tempInput: '' });
    assert.deepEqual(resolveDrawerWeatherOnDateChange({ isNewEntry: true, weatherEditedByHand: true, currentWeatherKey: 'snow', currentTempInput: '-2', nextDate: '2026-06-16', todayStr: today, liveWeather: live, nowMs: now }), { weatherKey: 'snow', tempInput: '-2' });
    assert.equal(buildCalendarDrawerInitialState({ selectedDate: '2026-06-16', todayStr: today, liveWeather: live }).weatherKey, '');
    assert.equal(buildCalendarDrawerInitialState({ selectedDate: '2026-06-16', todayStr: today, liveWeather: live }).status, 'planned');
  });
});
