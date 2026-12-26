import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  classifyGapWishlistSaveResponse,
  createGapWishlistAttemptStore,
  getOrCreateGapWishlistAttempt,
  markGapWishlistAttemptStatus,
  resolveGapQueueSyncOutcome,
  shouldNavigateAfterGapSave,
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

  it('reconciles queued gap saves from offlineSync events and reuses the same idempotency key on retry', () => {
    assert.equal(resolveGapQueueSyncOutcome({ isOnline: false, queuedCount: 1 }, ['gap-1']), 'none');
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 0, flushed: 0 }, ['gap-1']),
      'none'
    );
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 1, flushed: 1 }, ['gap-1']),
      'pending'
    );
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 0, flushed: 1 }, ['gap-1']),
      'saved'
    );
    assert.equal(
      resolveGapQueueSyncOutcome(
        { isOnline: true, queuedCount: 0, flushed: 0, deadLettered: 1 },
        ['gap-1']
      ),
      'rejected'
    );
    assert.equal(
      resolveGapQueueSyncOutcome(
        { isOnline: true, queuedCount: 0, flushed: 1, deadLettered: 1 },
        ['gap-1']
      ),
      'mixed'
    );
    assert.equal(
      resolveGapQueueSyncOutcome({ isOnline: true, queuedCount: 0, flushed: 1 }, []),
      'none'
    );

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

    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/components/StatsView.jsx'), 'utf8');
    assert.match(src, /subscribeOfflineSync\(\(state\) =>/);
    assert.match(src, /resolveGapQueueSyncOutcome\(state, queuedKeys\)/);
    assert.match(src, /if \(outcome === 'saved'\)/);
    assert.match(src, /if \(outcome === 'rejected'\)/);
    assert.match(src, /'X-Idempotency-Key': attempt\.mutationId/);
    assert.match(src, /body: attempt\.payloadJson/);
    assert.match(src, /setQueuedGapKeys\(\{\}\);/);
    assert.match(src, /delete nextQueued\[key\];/);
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
});
