import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DATE_REPICK_RETRY_INTERVAL_MS,
  buildExcludeIdsKey,
  dropAutoLiveSnapshots,
  hasBasketGarmentInSlots,
  isBasketOutOfDate,
  isFreshBasketAnswer,
  keepServerBasketExtras,
  normalizeBasketIdsKey,
  parseBasketIdsKey,
  shouldRepickAutoLook,
  shouldRetryPendingDateWeather,
} from '../../src/components/studio/autoLookRepick.ts';

describe('autoLookRepick (midnight/place-day re-pick & laundry basket key helpers)', () => {
  it('re-picks an automatic live look on a date change when usable live weather arrives', () => {
    const decision = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'live',
      dateChanged: true,
      pendingDateRepick: false,
      basketHitEquipped: false,
      userModified: false,
      memberPicked: false,
      weatherReading: 'live',
    });
    assert.deepEqual(decision, {
      shouldRepick: true,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: 'date',
    });
  });

  it('keeps an edited look untouched on a date change and clears any pending mark', () => {
    const decision = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'live',
      dateChanged: true,
      pendingDateRepick: true,
      basketHitEquipped: false,
      userModified: true,
      memberPicked: false,
      weatherReading: 'live',
    });
    assert.deepEqual(decision, {
      shouldRepick: false,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: null,
    });
  });

  it('keeps a tapped look across a date change and promotes it to member-owned', () => {
    const decision = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'live',
      dateChanged: true,
      pendingDateRepick: false,
      basketHitEquipped: true,
      userModified: false,
      memberPicked: true,
      weatherReading: 'live',
    });
    assert.deepEqual(decision, {
      shouldRepick: false,
      nextPendingDateRepick: false,
      promoteMemberPicked: true,
      reason: null,
    });
  });

  it('does nothing on a date change for a simulated weather scenario', () => {
    const autoDecision = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'rainy_cool',
      dateChanged: true,
      pendingDateRepick: false,
      basketHitEquipped: false,
      userModified: false,
      memberPicked: false,
      weatherReading: 'scenario',
    });
    assert.deepEqual(autoDecision, {
      shouldRepick: false,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: null,
    });

    const tappedDecision = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'rainy_cool',
      dateChanged: true,
      pendingDateRepick: false,
      basketHitEquipped: false,
      userModified: false,
      memberPicked: true,
      weatherReading: 'scenario',
    });
    assert.deepEqual(tappedDecision, {
      shouldRepick: false,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: null,
    });
  });

  it('keeps yesterday look and pending mark when midnight weather is unavailable or pending, then re-picks once live arrives', () => {
    const unavailable = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'live',
      dateChanged: true,
      pendingDateRepick: false,
      basketHitEquipped: false,
      userModified: false,
      memberPicked: false,
      weatherReading: 'unavailable',
    });
    assert.deepEqual(unavailable, {
      shouldRepick: false,
      nextPendingDateRepick: true,
      promoteMemberPicked: false,
      reason: null,
    });

    const stillPending = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'live',
      dateChanged: false,
      pendingDateRepick: unavailable.nextPendingDateRepick,
      basketHitEquipped: false,
      userModified: false,
      memberPicked: false,
      weatherReading: 'pending',
    });
    assert.deepEqual(stillPending, {
      shouldRepick: false,
      nextPendingDateRepick: true,
      promoteMemberPicked: false,
      reason: null,
    });

    const recovered = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'live',
      dateChanged: false,
      pendingDateRepick: stillPending.nextPendingDateRepick,
      basketHitEquipped: false,
      userModified: false,
      memberPicked: false,
      weatherReading: 'live',
    });
    assert.deepEqual(recovered, {
      shouldRepick: true,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: 'date',
    });
  });

  it('re-picks for laundry basket hits on automatic looks while keeping pending date repick if live weather is unavailable', () => {
    const basketOnly = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'rainy_cool',
      dateChanged: false,
      pendingDateRepick: false,
      basketHitEquipped: true,
      userModified: false,
      memberPicked: false,
      weatherReading: 'scenario',
    });
    assert.deepEqual(basketOnly, {
      shouldRepick: true,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: 'basket',
    });

    const basketWhileDatePending = shouldRepickAutoLook({
      isDemoShowcase: false,
      scenarioKey: 'live',
      dateChanged: false,
      pendingDateRepick: true,
      basketHitEquipped: true,
      userModified: false,
      memberPicked: false,
      weatherReading: 'unavailable',
    });
    assert.deepEqual(basketWhileDatePending, {
      shouldRepick: true,
      nextPendingDateRepick: true,
      promoteMemberPicked: false,
      reason: 'basket',
    });

    const demoUnchanged = shouldRepickAutoLook({
      isDemoShowcase: true,
      scenarioKey: 'live',
      dateChanged: true,
      pendingDateRepick: true,
      basketHitEquipped: true,
      userModified: false,
      memberPicked: false,
      weatherReading: 'live',
    });
    assert.deepEqual(demoUnchanged, {
      shouldRepick: false,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: null,
    });
  });

  it('throttles pending date weather retries to at most once every 5 minutes while visible on live scenario', () => {
    const baseMs = 1_700_000_000_000;
    assert.equal(
      shouldRetryPendingDateWeather({
        pendingDateRepick: true,
        scenarioKey: 'live',
        isPageVisible: true,
        lastRetryAtMs: baseMs,
        nowMs: baseMs + DATE_REPICK_RETRY_INTERVAL_MS - 1,
      }),
      false
    );
    assert.equal(
      shouldRetryPendingDateWeather({
        pendingDateRepick: true,
        scenarioKey: 'live',
        isPageVisible: true,
        lastRetryAtMs: baseMs,
        nowMs: baseMs + DATE_REPICK_RETRY_INTERVAL_MS,
      }),
      true
    );
    assert.equal(
      shouldRetryPendingDateWeather({
        pendingDateRepick: true,
        scenarioKey: 'live',
        isPageVisible: false,
        lastRetryAtMs: baseMs,
        nowMs: baseMs + DATE_REPICK_RETRY_INTERVAL_MS * 2,
      }),
      false
    );
    assert.equal(
      shouldRetryPendingDateWeather({
        pendingDateRepick: true,
        scenarioKey: 'rainy_cool',
        isPageVisible: true,
        lastRetryAtMs: 0,
        nowMs: baseMs,
      }),
      false
    );
  });

  it('drops automatic live snapshots on date change while preserving member-picked and simulated snapshots', () => {
    const next = dropAutoLiveSnapshots({
      'live:today': { activeRecId: 'commute', memberPicked: false },
      'live:tomorrow': { activeRecId: 'daily' },
      'rainy_cool:today': { activeRecId: 'commute', memberPicked: false },
    });
    assert.equal('live:today' in next, false);
    assert.equal('live:tomorrow' in next, false);
    assert.ok(next['rainy_cool:today']);

    const withPickedLive = dropAutoLiveSnapshots({
      'live:today': { activeRecId: 'commute', memberPicked: true },
      'live:tomorrow': { activeRecId: 'daily', memberPicked: false },
    });
    assert.equal(withPickedLive['live:today']?.memberPicked, true);
    assert.equal((withPickedLive['live:today'] as { userModified?: boolean })?.userModified, true);
    const withEditedLive = dropAutoLiveSnapshots({
      'live:today': { activeRecId: 'commute', memberPicked: false, userModified: true },
    });
    assert.equal(withEditedLive['live:today']?.userModified, true);
    assert.equal('live:tomorrow' in withPickedLive, false);
  });

  it('normalizes basket id keys deterministically, caps exclude_ids at 200 present garments, and detects basket items in slots', () => {
    assert.equal(normalizeBasketIdsKey([30, 10, -1, 0, 1.5, '20', 10, NaN]), '10,20,30');
    assert.deepEqual(parseBasketIdsKey('10,20,30'), new Set([10, 20, 30]));
    assert.equal(normalizeBasketIdsKey([]), '');

    const manyIds = Array.from({ length: 210 }, (_, i) => i + 1);
    const manyGarments = [{ id: 999 }, ...manyIds.map((id) => ({ id }))];
    const key200 = buildExcludeIdsKey(new Set([...manyIds, 888]), manyGarments);
    const parts = key200.split(',');
    assert.equal(parts.length, 200);
    assert.equal(parts[0], '1');
    assert.equal(parts[199], '200');
    assert.equal(buildExcludeIdsKey(new Set([888]), manyGarments), '');

    assert.equal(hasBasketGarmentInSlots({ top: { id: 10 }, bottom: { id: 20 } }, new Set([20])), true);
    assert.equal(hasBasketGarmentInSlots({ top: { id: 10 }, bottom: { id: 20 } }, new Set([30])), false);
  });

  it('sees when the saved basket differs from this device, only for clothes in this closet', () => {
    const garments = [{ id: 1 }, { id: 2 }, { id: 3 }];
    assert.equal(isBasketOutOfDate([1], new Set(), garments), true);
    assert.equal(isBasketOutOfDate([], new Set([2]), garments), true);
    assert.equal(isBasketOutOfDate([2, 1], new Set([1, 2]), garments), false);
    assert.equal(isBasketOutOfDate([1, 99], new Set([1]), garments), false);
    assert.equal(isBasketOutOfDate(undefined, new Set([1]), garments), false);
  });

  it('keeps clothes only the server is known to hold until this device holds them or the member takes them out', () => {
    const set = (...ids: number[]) => new Set(ids);
    assert.equal(keepServerBasketExtras('2', set(), set(1)), '2');
    assert.equal(keepServerBasketExtras('2,3', set(), set(3)), '2');
    assert.equal(keepServerBasketExtras('2,3', set(3), set()), '2');
    assert.equal(keepServerBasketExtras('2', set(1), set(1)), '2');
    assert.equal(keepServerBasketExtras('', set(1), set()), '');
  });

  it('retries under any weather while the basket is unknown, but not on a hidden page', () => {
    const base = {
      pendingDateRepick: false,
      basketUnavailable: true,
      scenarioKey: 'rainy_cool',
      isPageVisible: true,
      lastRetryAtMs: 1_000,
      nowMs: 1_000 + 5 * 60_000,
    };
    assert.equal(shouldRetryPendingDateWeather(base), true);
    assert.equal(shouldRetryPendingDateWeather({ ...base, nowMs: 2_000 }), false);
    assert.equal(shouldRetryPendingDateWeather({ ...base, isPageVisible: false }), false);
    assert.equal(shouldRetryPendingDateWeather({ ...base, basketUnavailable: false }), false);
  });

  it('takes only a basket that came from the server just now as read', () => {
    assert.equal(isFreshBasketAnswer({ ok: true, basket: { garmentIds: [] } }), true);
    assert.equal(isFreshBasketAnswer({ basket: { garmentIds: [] }, _fromOfflineCache: true }), false);
    assert.equal(isFreshBasketAnswer({ ok: true }), false);
    assert.equal(isFreshBasketAnswer(null), false);
  });
});
