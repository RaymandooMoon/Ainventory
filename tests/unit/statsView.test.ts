import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  getCurrentDeviceMemberId,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  classifyGapWishlistSaveResponse,
  clearGapWishlistAccountState,
  createGapWishlistAttemptStore,
  getGapWishlistAccountState,
  getOrCreateGapWishlistAttempt,
  markGapWishlistAttemptStatus,
  probeQueuedGapWishlistKeys,
  resolveGapQueueSyncOutcome,
  shouldNavigateAfterGapSave,
  subscribeGapWishlistState,
  syncGapWishlistAccountScope,
  type GapWishlistStateUpdate,
} from '../../src/services/gapWishlistSave.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('StatsView outfit load failure handling', () => {
  it('shows a dash for active outfits and a retry button when outfits fail to load', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/StatsView.jsx'),
      'utf8'
    );

    const heroStart = src.indexOf('{/* 1. Wardrobe Vitality Hero Card');
    const heroEnd = src.indexOf('{/* 2. Personal Palette', heroStart);
    assert.ok(heroStart >= 0 && heroEnd > heroStart);
    const heroBlock = src.slice(heroStart, heroEnd);

    assert.match(heroBlock, /\{outfitsFailed \?/);
    assert.match(heroBlock, /activeOutfitCount=\{\/\*\* @type \{any\} \*\/ \('–'\)\}/);
    assert.match(heroBlock, /\{!utilizationLoading && \(/);
    assert.match(heroBlock, /onClick=\{\(\) => onRetryOutfits\?\.\(\)\}/);
    assert.match(heroBlock, /코디 수를 불러오지 못했어요 · 다시 시도/);
    assert.match(heroBlock, /Could not load outfits · Try again/);
    assert.match(heroBlock, /activeOutfitCount=\{activeOutfitCount\}/);
  });
});

describe('StatsView gap wishlist save reliability', () => {
  it('requires a garment with a positive id to count as saved and shows the existing error otherwise', () => {
    for (const badRes of [
      null,
      undefined,
      {},
      { garment: null },
      { garment: {} },
      { garment: { id: 0 } },
      { garment: { id: -5 } },
      { garment: { id: 1.5 } },
      { garment: { id: '7' } },
      { garment: { id: Number.NaN } },
    ]) {
      assert.equal(classifyGapWishlistSaveResponse(badRes), 'failed');
    }
    assert.equal(
      classifyGapWishlistSaveResponse({ garment: { id: -1 }, offlineQueued: true }),
      'queued'
    );
    assert.equal(
      classifyGapWishlistSaveResponse({ garment: { id: -2, offlinePending: true } }),
      'queued'
    );
    assert.equal(classifyGapWishlistSaveResponse({ garment: { id: 15 } }), 'saved');

    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/components/StatsView.jsx'), 'utf8');
    const saveStart = src.indexOf('const handleSaveGapToWishlist = async');
    const saveEnd = src.indexOf('const diagnosisLabel =', saveStart);
    assert.ok(saveStart >= 0 && saveEnd > saveStart);
    const saveBody = src.slice(saveStart, saveEnd);

    assert.match(saveBody, /const outcome = classifyGapWishlistSaveResponse\(res\);/);
    assert.match(saveBody, /if \(outcome !== 'saved'\)/);
    assert.ok(
      saveBody.indexOf("if (outcome !== 'saved')") < saveBody.indexOf('setSavedGapKeys('),
      'must reject missing or non-positive garment ids before marking saved'
    );
    assert.match(src, /위시리스트에 저장하지 못했어요\. 잠시 후 다시 시도해 주세요\./);
    assert.match(src, /Could not save to your wishlist\. Please try again\./);
  });

  it('probes each queued gap save individually with its idempotency key instead of trusting queue counts', async () => {
    assert.equal(resolveGapQueueSyncOutcome({ isOnline: false, queuedCount: 1 }, ['gap-1']), 'none');
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: false, queuedCount: 0, flushed: 1 }, ['gap-1']),
      'none'
    );
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 0, flushed: 0 }, ['gap-1']),
      'verify'
    );
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 1, flushed: 1 }, ['gap-1']),
      'pending'
    );
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 0, flushed: 1 }, ['gap-1']),
      'verify'
    );
    assert.equal(
      resolveGapQueueSyncOutcome(
        { isOnline: true, queuedCount: 0, flushed: 0, deadLettered: 1 },
        ['gap-1']
      ),
      'verify'
    );
    assert.equal(
      resolveGapQueueSyncOutcome(
        { isOnline: true, queuedCount: 0, flushed: 1, deadLettered: 1 },
        ['gap-1']
      ),
      'verify'
    );
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 0, flushed: 1 }, []),
      'none'
    );

    // Rejected save followed by an unrelated queue success must never be shown as saved.
    clearGapWishlistAccountState();
    const state = syncGapWishlistAccountScope('1:wish_1');
    const attempt = getOrCreateGapWishlistAttempt({
      store: state.attempts,
      gapKey: 'gap-rejected',
      scopeKey: '1:wish_1',
      payloadJson: '{"name":"트렌치"}',
      createMutationId: () => 'mut_gap_rejected',
    });
    markGapWishlistAttemptStatus(state.attempts, 'gap-rejected', 'queued');
    state.queuedKeys = { 'gap-rejected': true };
    const sentKeys: string[] = [];
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 0, flushed: 1 }, ['gap-rejected']),
      'verify'
    );
    const rejectedResults = await probeQueuedGapWishlistKeys({
      scopeKey: '1:wish_1',
      isOnline: () => true,
      send: async (a) => {
        sentKeys.push(`${a.mutationId}:${a.payloadJson}`);
        throw Object.assign(new Error('bad request'), { status: 400 });
      },
    });
    assert.deepEqual(sentKeys, [`${attempt.mutationId}:${attempt.payloadJson}`]);
    assert.deepEqual(rejectedResults, [{ key: 'gap-rejected', outcome: 'failed' }]);
    assert.deepEqual(state.savedKeys, {});
    assert.deepEqual(state.queuedKeys, {});
    assert.equal(state.attempts.has('gap-rejected'), false);

    // Offline probe skips requests; queued response stays waiting; positive id marks saved; no double probe.
    const second = getOrCreateGapWishlistAttempt({
      store: state.attempts,
      gapKey: 'gap-wait',
      scopeKey: '1:wish_1',
      payloadJson: '{"name":"로퍼"}',
      createMutationId: () => 'mut_gap_wait',
    });
    state.queuedKeys = { 'gap-wait': true };
    let offlineCalls = 0;
    await probeQueuedGapWishlistKeys({
      scopeKey: '1:wish_1',
      isOnline: () => false,
      send: async () => {
        offlineCalls += 1;
        return { garment: { id: 99 } };
      },
    });
    assert.equal(offlineCalls, 0);
    assert.deepEqual(state.queuedKeys, { 'gap-wait': true });

    const queuedResults = await probeQueuedGapWishlistKeys({
      scopeKey: '1:wish_1',
      isOnline: () => true,
      send: async () => ({ garment: { id: -1, offlinePending: true }, offlineQueued: true }),
    });
    assert.deepEqual(queuedResults, [{ key: 'gap-wait', outcome: 'queued' }]);
    assert.deepEqual(state.queuedKeys, { 'gap-wait': true });
    assert.equal(state.savedKeys['gap-wait'], undefined);

    const deferred: { resolve: ((v: unknown) => void) | null } = { resolve: null };
    let probeCalls = 0;
    const sendDeferred = (a: typeof second) => {
      probeCalls += 1;
      assert.equal(a.mutationId, second.mutationId);
      return new Promise((resolve) => {
        deferred.resolve = resolve;
      });
    };
    const p1 = probeQueuedGapWishlistKeys({
      scopeKey: '1:wish_1',
      isOnline: () => true,
      send: sendDeferred,
    });
    const p2 = probeQueuedGapWishlistKeys({
      scopeKey: '1:wish_1',
      isOnline: () => true,
      send: sendDeferred,
    });
    assert.equal(probeCalls, 1);
    assert.ok(deferred.resolve);
    deferred.resolve({ garment: { id: 12 } });
    await Promise.all([p1, p2]);
    assert.deepEqual(state.savedKeys, { 'gap-wait': true });
    assert.deepEqual(state.queuedKeys, {});
    assert.equal(state.attempts.has('gap-wait'), false);

    // Account switch clears attempts, queued keys, and saved keys in memory.
    state.queuedKeys = { 'gap-other': true };
    getOrCreateGapWishlistAttempt({
      store: state.attempts,
      gapKey: 'gap-other',
      scopeKey: '1:wish_1',
      payloadJson: '{}',
      createMutationId: () => 'mut_gap_other',
    });
    const switched = syncGapWishlistAccountScope('2:wish_2');
    assert.notEqual(switched.epoch, state.epoch);
    assert.equal(switched.attempts.size, 0);
    assert.deepEqual(switched.queuedKeys, {});
    assert.deepEqual(switched.savedKeys, {});

    const store = createGapWishlistAttemptStore();
    let seq = 0;
    const createMutationId = () => `mut_gap_${++seq}`;
    const first = getOrCreateGapWishlistAttempt({
      store,
      gapKey: 'gap-1',
      scopeKey: '1:wish_1',
      payloadJson: '{"name":"트렌치"}',
      createMutationId,
    });
    markGapWishlistAttemptStatus(store, 'gap-1', 'unknown');
    const retry = getOrCreateGapWishlistAttempt({
      store,
      gapKey: 'gap-1',
      scopeKey: '1:wish_1',
      payloadJson: '{"name":"Trench"}',
      createMutationId,
    });
    assert.equal(retry.mutationId, first.mutationId);
    assert.equal(retry.payloadJson, first.payloadJson);
    assert.equal(seq, 1);

    const otherAccount = getOrCreateGapWishlistAttempt({
      store,
      gapKey: 'gap-1',
      scopeKey: '2:wish_2',
      payloadJson: '{"name":"Trench"}',
      createMutationId,
    });
    assert.notEqual(otherAccount.mutationId, first.mutationId);

    const serviceSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/services/gapWishlistSave.ts'),
      'utf8'
    );
    assert.equal(serviceSrc.includes('localStorage'), false);

    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/components/StatsView.jsx'), 'utf8');
    assert.match(src, /subscribeOfflineSync\(\(state\) =>/);
    assert.match(src, /resolveGapQueueSyncOutcome\(state, queuedKeys\)/);
    assert.match(src, /probeQueuedGapWishlistKeys\(\{/);
    assert.match(src, /isOnline: \(\) => !isEffectivelyOffline\(\)/);
    assert.match(src, /'X-Idempotency-Key': attempt\.mutationId/);
    assert.match(src, /body: attempt\.payloadJson/);
    assert.match(src, /syncGapWishlistAccountScope\(accountScopeKey\)/);
    assert.match(src, /getGapWishlistAccountState\(accountScopeKey\)/);
    assert.match(src, /runQueuedProbe\(\);/);
    assert.match(src, /window\.addEventListener\('online', onOnline\);/);
    assert.match(src, /window\.removeEventListener\('online', onOnline\);/);
    assert.match(src, /getCurrentDeviceMemberId\(\) !== accountState\.memberId/);

    // Member mismatch before a probe must send nothing.
    const prevMember = getCurrentDeviceMemberId();
    try {
      setCurrentDeviceMemberId('member-a');
      clearGapWishlistAccountState();
      const memberState = syncGapWishlistAccountScope('member-a:wish_a');
      getOrCreateGapWishlistAttempt({
        store: memberState.attempts,
        gapKey: 'gap-owned',
        scopeKey: 'member-a:wish_a',
        payloadJson: '{}',
        createMutationId: () => 'mut_gap_owned',
      });
      memberState.queuedKeys = { 'gap-owned': true };
      setCurrentDeviceMemberId('member-b');
      let leakedCalls = 0;
      const skipped = await probeQueuedGapWishlistKeys({
        scopeKey: 'member-a:wish_a',
        isOnline: () => true,
        send: async () => {
          leakedCalls += 1;
          return { garment: { id: 7 } };
        },
      });
      assert.deepEqual(skipped, []);
      assert.equal(leakedCalls, 0);
      assert.deepEqual(memberState.queuedKeys, { 'gap-owned': true });
    } finally {
      setCurrentDeviceMemberId(prevMember);
      clearGapWishlistAccountState();
    }
  });

  it('navigates to Studio after save only while the same sheet is open in the same account', () => {
    const base = {
      result: 'saved' as const,
      mounted: true,
      startEpoch: 1,
      currentEpoch: 1,
      openedKey: 'gap-1',
      currentKey: 'gap-1',
      startSheetSession: 3,
      currentSheetSession: 3,
    };
    assert.equal(shouldNavigateAfterGapSave(base), true);
    assert.equal(shouldNavigateAfterGapSave({ ...base, result: 'queued' }), false);
    assert.equal(shouldNavigateAfterGapSave({ ...base, result: 'failed' }), false);
    assert.equal(shouldNavigateAfterGapSave({ ...base, mounted: false }), false);
    assert.equal(shouldNavigateAfterGapSave({ ...base, currentEpoch: 2 }), false);
    assert.equal(shouldNavigateAfterGapSave({ ...base, currentKey: null }), false);
    assert.equal(shouldNavigateAfterGapSave({ ...base, currentKey: 'gap-2' }), false);
    assert.equal(shouldNavigateAfterGapSave({ ...base, currentSheetSession: 4 }), false);

    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/components/StatsView.jsx'), 'utf8');
    const sheetStart = src.indexOf('<GapAffiliateSheet');
    const sheetEnd = src.indexOf('<ResaleListingKitModal', sheetStart);
    assert.ok(sheetStart >= 0 && sheetEnd > sheetStart);
    const sheetBlock = src.slice(sheetStart, sheetEnd);
    assert.match(sheetBlock, /shouldNavigateAfterGapSave\(\{/);
    assert.match(sheetBlock, /gapSheetSessionRef\.current \+= 1;\s*gapSheetKeyRef\.current = null;/);
    assert.ok(
      sheetBlock.indexOf('shouldNavigateAfterGapSave(') < sheetBlock.indexOf('onOpenOutfits?.()')
    );
  });

  it('notifies all mounted subscribers when a probe settles with saved, waiting, or error after tab reopen', async () => {
    const prevMember = getCurrentDeviceMemberId();
    try {
      setCurrentDeviceMemberId('member-sub');
      clearGapWishlistAccountState();
      const state = syncGapWishlistAccountScope('member-sub:wish_sub');
      for (const gapKey of ['gap-saved', 'gap-wait', 'gap-err']) {
        getOrCreateGapWishlistAttempt({
          store: state.attempts,
          gapKey,
          scopeKey: 'member-sub:wish_sub',
          payloadJson: JSON.stringify({ name: gapKey }),
          createMutationId: () => `mut_${gapKey}`,
        });
        state.queuedKeys[gapKey] = true;
      }

      const oldViewUpdates: GapWishlistStateUpdate[] = [];
      const reopenedViewUpdates: GapWishlistStateUpdate[] = [];
      const unsubscribeOld = subscribeGapWishlistState((u) => oldViewUpdates.push(u));

      const deferreds = new Map<string, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
      const probePromise = probeQueuedGapWishlistKeys({
        scopeKey: 'member-sub:wish_sub',
        isOnline: () => true,
        send: (attempt) =>
          new Promise((resolve, reject) => {
            deferreds.set(attempt.mutationId, { resolve, reject });
          }),
      });

      // Tab closes while probe is in flight, then reopens and subscribes.
      unsubscribeOld();
      const unsubscribeReopened = subscribeGapWishlistState((u) => reopenedViewUpdates.push(u));

      deferreds.get('mut_gap-saved')?.resolve({ garment: { id: 101 } });
      await new Promise((r) => setImmediate(r));
      deferreds.get('mut_gap-wait')?.resolve({ garment: { id: -2, offlinePending: true }, offlineQueued: true });
      await new Promise((r) => setImmediate(r));
      deferreds.get('mut_gap-err')?.reject(Object.assign(new Error('bad request'), { status: 400 }));
      await probePromise;
      unsubscribeReopened();

      assert.equal(oldViewUpdates.length, 0);
      assert.deepEqual(
        reopenedViewUpdates.map((u) => ({
          key: u.key,
          outcome: u.outcome,
          scopeKey: u.scopeKey,
          memberId: u.memberId,
          epoch: u.epoch,
        })),
        [
          { key: 'gap-saved', outcome: 'saved', scopeKey: 'member-sub:wish_sub', memberId: 'member-sub', epoch: state.epoch },
          { key: 'gap-wait', outcome: 'queued', scopeKey: 'member-sub:wish_sub', memberId: 'member-sub', epoch: state.epoch },
          { key: 'gap-err', outcome: 'failed', scopeKey: 'member-sub:wish_sub', memberId: 'member-sub', epoch: state.epoch },
        ]
      );
      assert.equal(reopenedViewUpdates[0].savedKeys['gap-saved'], true);
      assert.equal(reopenedViewUpdates[1].queuedKeys['gap-wait'], true);
      assert.equal(reopenedViewUpdates[2].queuedKeys['gap-err'], undefined);
      assert.equal((reopenedViewUpdates[2].error as Error)?.message, 'bad request');

      const src = fs.readFileSync(path.join(REPO_ROOT, 'src/components/StatsView.jsx'), 'utf8');
      assert.match(src, /subscribeGapWishlistState\(\(update\) => \{/);
      assert.match(src, /update\.outcome === 'saved'/);
      assert.match(src, /update\.outcome === 'queued'/);
      assert.match(src, /update\.outcome === 'failed'/);
      assert.match(src, /unsubscribeState\(\);/);
      assert.equal(src.includes('onUpdate:'), false);
    } finally {
      setCurrentDeviceMemberId(prevMember);
      clearGapWishlistAccountState();
    }
  });
});
