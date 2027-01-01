import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BATCH_CATEGORY_OPTIONS,
  BATCH_NEEDS_REVIEW_MESSAGE,
  BATCH_PAUSED_MESSAGE,
  BATCH_PAUSED_NO_IMAGE_MESSAGE,
  BATCH_SAVE_INTERRUPTED_MESSAGE,
  applyBatchRowCategorySelection,
  applyVisionAnalysisResult,
  buildBatchGarmentPayload,
  buildBatchRowMutationId,
  clearHandedOverBatchRows,
  createBatchRowAttemptStore,
  createEmptyBatchRow,
  executeBatchRowSaveAttempt,
  formatBatchSubmitMessage,
  getBatchRowCounts,
  getRemainingBatchSlots,
  getSubmittableBatchRows,
  isBatchRowHandedOver,
  isBatchRowPaused,
  isBatchRowSubmittable,
  isDefiniteClientRefusal,
  isOfflineQueuedGarmentResponse,
  isSavedGarmentResponse,
  markBatchRowQueued,
  markBatchRowReadFailed,
  markBatchRowSaveFailed,
  markBatchRowSaved,
  nextBatchCategoryInCycle,
  parseVisionCategory,
  restoreBatchRow,
  shouldCloseBatchSheetAfterSubmit,
} from '../../src/services/batchUploadRows.ts';
import { WARDROBE_CATEGORY_OPTIONS } from '../../src/contracts/carbonDesignContract.ts';

test('parseVisionCategory maps known categories and returns null instead of guessing', () => {
  assert.equal(parseVisionCategory('outer'), 'outer');
  assert.equal(parseVisionCategory('Outerwear'), 'outer');
  assert.equal(parseVisionCategory('top'), 'top');
  assert.equal(parseVisionCategory('dress'), 'top');
  assert.equal(parseVisionCategory('bottoms'), 'bottom');
  assert.equal(parseVisionCategory('footwear'), 'shoes');
  assert.equal(parseVisionCategory('accessories'), 'accessory');
  assert.equal(parseVisionCategory('jewelry'), 'accessory');

  assert.equal(parseVisionCategory(''), null);
  assert.equal(parseVisionCategory('   '), null);
  assert.equal(parseVisionCategory(null), null);
  assert.equal(parseVisionCategory(undefined), null);
  assert.equal(parseVisionCategory('unknown-type'), null);
});

test('BATCH_CATEGORY_OPTIONS reuses the app category keys', () => {
  assert.deepEqual(
    BATCH_CATEGORY_OPTIONS.map((c) => c.key),
    WARDROBE_CATEGORY_OPTIONS.map((c) => c.key)
  );
});

test('createEmptyBatchRow starts with no invented attributes', () => {
  const row = createEmptyBatchRow({
    id: 'batch-1',
    fileName: 'coat.jpg',
    preparingLabel: 'Preparing',
  });
  assert.equal(row.status, 'processing');
  assert.equal(row.category, null);
  assert.equal(row.subcategory, '');
  assert.equal(row.colorName, '');
  assert.equal(row.colorHex, '');
  assert.equal(row.fabric, '');
  assert.deepEqual(row.seasons, []);
  assert.equal(row.name, '');
  assert.equal(row.brand, '');
});

test('failed or empty vision analysis marks row needs_review with empty attributes and exact copy', () => {
  const base = createEmptyBatchRow({
    id: 'row-fail',
    fileName: 'photo.jpg',
    preparingLabel: 'Preparing',
  });

  for (const analysis of [null, undefined, {}, { category: '  ', color_name: '   ' }, { category: 'mystery' }]) {
    const koRow = applyVisionAnalysisResult(base, {
      cutoutUrl: 'data:image/webp;base64,abc',
      analysis,
      lang: 'ko',
    });
    assert.equal(koRow.status, 'needs_review');
    assert.equal(koRow.failureKind, 'analysis');
    assert.equal(koRow.errorMessage, BATCH_NEEDS_REVIEW_MESSAGE.ko);
    assert.equal(koRow.category, null);
    assert.equal(koRow.subcategory, '');
    assert.equal(koRow.colorName, '');
    assert.equal(koRow.colorHex, '');
    assert.equal(koRow.fabric, '');
    assert.deepEqual(koRow.seasons, []);
    assert.equal(koRow.name, '');

    const enRow = applyVisionAnalysisResult(base, {
      cutoutUrl: 'data:image/webp;base64,abc',
      analysis,
      lang: 'en',
    });
    assert.equal(enRow.status, 'needs_review');
    assert.equal(enRow.errorMessage, BATCH_NEEDS_REVIEW_MESSAGE.en);
  }
});

test('partial vision analysis leaves missing fields empty and requires category before ready', () => {
  const base = createEmptyBatchRow({
    id: 'row-partial',
    fileName: 'jacket.jpg',
    preparingLabel: 'Preparing',
  });

  const missingCategory = applyVisionAnalysisResult(base, {
    cutoutUrl: 'data:image/webp;base64,abc',
    analysis: { color_name: '네이비', brand: 'Studio' },
    lang: 'ko',
  });
  assert.equal(missingCategory.status, 'needs_review');
  assert.equal(missingCategory.category, null);
  assert.equal(missingCategory.colorName, '네이비');
  assert.equal(missingCategory.brand, 'Studio');
  assert.equal(missingCategory.colorHex, '');
  assert.equal(missingCategory.fabric, '');
  assert.deepEqual(missingCategory.seasons, []);

  const hasCategoryOnly = applyVisionAnalysisResult(base, {
    cutoutUrl: 'data:image/webp;base64,abc',
    analysis: { category: 'outer', name_ko: '트렌치 코트' },
    lang: 'ko',
  });
  assert.equal(hasCategoryOnly.status, 'ready');
  assert.equal(hasCategoryOnly.category, 'outer');
  assert.equal(hasCategoryOnly.name, '트렌치 코트');
  assert.equal(hasCategoryOnly.subcategory, '');
  assert.equal(hasCategoryOnly.colorName, '');
  assert.equal(hasCategoryOnly.colorHex, '');
  assert.equal(hasCategoryOnly.fabric, '');
  assert.deepEqual(hasCategoryOnly.seasons, []);
});

test('picking a category makes needs_review ready without inventing colour, material, or season', () => {
  const reviewRow = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'r1', fileName: 'a.jpg', preparingLabel: 'Preparing' }),
    { cutoutUrl: 'data:image/webp;base64,aaa', analysis: null, lang: 'en' }
  );
  assert.equal(getBatchRowCounts([reviewRow]).submitCount, 0);
  assert.equal(isBatchRowSubmittable(reviewRow), false);

  const selected = applyBatchRowCategorySelection(reviewRow, 'bottom', 'en');
  assert.equal(selected.status, 'ready');
  assert.equal(selected.category, 'bottom');
  assert.equal(selected.subcategory, '');
  assert.equal(selected.colorName, '');
  assert.equal(selected.colorHex, '');
  assert.equal(selected.fabric, '');
  assert.deepEqual(selected.seasons, []);
  assert.equal(selected.errorMessage, undefined);
  assert.equal(getBatchRowCounts([selected]).submitCount, 1);

  // Switching category on a ready row with an analyzed subcategory clears the mismatched subcategory.
  const withSub = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'r2', fileName: 'b.jpg', preparingLabel: 'Preparing' }),
    {
      cutoutUrl: 'data:image/webp;base64,bbb',
      analysis: { category: 'outer', subcategory: 'coat' },
      lang: 'ko',
    }
  );
  const switched = applyBatchRowCategorySelection(withSub, 'shoes', 'ko');
  assert.equal(switched.category, 'shoes');
  assert.equal(switched.subcategory, '');
  assert.equal(nextBatchCategoryInCycle(null), BATCH_CATEGORY_OPTIONS[0].key);
  assert.equal(nextBatchCategoryInCycle('accessory'), BATCH_CATEGORY_OPTIONS[0].key);

  // Changing category on a save-failed row keeps its save-error status so it remains retryable.
  const saveFailed = markBatchRowSaveFailed(selected, 'Server error', 'en');
  const recategorized = applyBatchRowCategorySelection(saveFailed, 'outer', 'en');
  assert.equal(recategorized.status, 'error');
  assert.equal(recategorized.failureKind, 'save');
  assert.equal(recategorized.errorMessage, 'Server error');
});

test('counts and submit list include ready plus save-failed rows and exclude saved, in-flight, review, processing, and read-failed rows', () => {
  const ready = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'ready', fileName: '1.jpg', preparingLabel: 'Preparing' }),
    { cutoutUrl: 'data:image/webp;base64,1', analysis: { category: 'top' }, lang: 'ko' }
  );
  const saveFailed = markBatchRowSaveFailed(
    applyVisionAnalysisResult(
      createEmptyBatchRow({ id: 'save_err', fileName: '2.jpg', preparingLabel: 'Preparing' }),
      { cutoutUrl: 'data:image/webp;base64,2', analysis: { category: 'bottom' }, lang: 'ko' }
    ),
    '일시적 오류',
    'ko'
  );
  const saved = markBatchRowSaved(
    applyVisionAnalysisResult(
      createEmptyBatchRow({ id: 'saved', fileName: '3.jpg', preparingLabel: 'Preparing' }),
      { cutoutUrl: 'data:image/webp;base64,3', analysis: { category: 'shoes' }, lang: 'ko' }
    ),
    'ko'
  );
  const needsReview = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'review', fileName: '4.jpg', preparingLabel: 'Preparing' }),
    { cutoutUrl: 'data:image/webp;base64,4', analysis: null, lang: 'ko' }
  );
  const processing = createEmptyBatchRow({
    id: 'proc',
    fileName: '5.jpg',
    preparingLabel: 'Preparing',
  });
  const readFailed = markBatchRowReadFailed(
    createEmptyBatchRow({ id: 'read_err', fileName: '6.jpg', preparingLabel: 'Preparing' }),
    '사진을 읽지 못했어요.',
    'ko'
  );

  const all = [ready, saveFailed, saved, needsReview, processing, readFailed];
  const counts = getBatchRowCounts(all);
  assert.equal(counts.total, 6);
  assert.equal(counts.readyCount, 1);
  assert.equal(counts.failedSaveCount, 1);
  assert.equal(counts.submitCount, 2);
  assert.equal(counts.needsReviewCount, 1);
  assert.equal(counts.processingCount, 1);
  assert.equal(counts.savedCount, 1);
  assert.equal(counts.readFailedCount, 1);

  assert.deepEqual(
    getSubmittableBatchRows(all).map((r) => r.id),
    ['ready', 'save_err']
  );

  // Double-press guard: ids in savedIds or inFlightIds are never resubmitted.
  assert.deepEqual(
    getSubmittableBatchRows(all, new Set(['ready']), new Set(['save_err'])).map((r) => r.id),
    []
  );

  assert.equal(shouldCloseBatchSheetAfterSubmit([saved], 0), true);
  assert.equal(shouldCloseBatchSheetAfterSubmit([saved, saveFailed], 1), false);
  assert.equal(shouldCloseBatchSheetAfterSubmit([saved, needsReview], 0), false);
  assert.equal(shouldCloseBatchSheetAfterSubmit([saved, readFailed], 0), false);
});

test('buildBatchGarmentPayload omits empty subcategory, sends empty colour/material/season, and never defaults category', () => {
  const needsReview = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'no_cat', fileName: 'x.jpg', preparingLabel: 'Preparing' }),
    { cutoutUrl: 'data:image/webp;base64,x', analysis: null, lang: 'en' }
  );
  assert.equal(
    buildBatchGarmentPayload({
      item: needsReview,
      targetOwner: 'closet_1',
      isWishlist: false,
      lang: 'en',
    }),
    null
  );

  const pickedOuter = applyBatchRowCategorySelection(needsReview, 'outer', 'en');
  const emptyPayload = buildBatchGarmentPayload({
    item: pickedOuter,
    targetOwner: 'closet_1',
    isWishlist: false,
    lang: 'en',
  });
  assert.ok(emptyPayload);
  assert.equal(emptyPayload.category, 'outer');
  assert.equal(emptyPayload.name, 'Outer');
  assert.equal('subcategory' in emptyPayload, false);
  assert.equal(emptyPayload.color_name, '');
  assert.equal(emptyPayload.color_hex, '');
  assert.equal(emptyPayload.fabric, '');
  assert.deepEqual(emptyPayload.seasons, []);
  assert.equal('wishlist_priority' in emptyPayload, false);

  const partialRow = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'partial', fileName: 'y.jpg', preparingLabel: 'Preparing' }),
    {
      cutoutUrl: 'data:image/webp;base64,y',
      analysis: {
        category: 'top',
        color_name: '아이보리',
        seasons: ['여름', ' '],
      },
      lang: 'ko',
    }
  );
  const partialPayload = buildBatchGarmentPayload({
    item: partialRow,
    targetOwner: 'wish_1',
    isWishlist: true,
    lang: 'ko',
  });
  assert.ok(partialPayload);
  assert.equal(partialPayload.name, '아이보리 상의');
  assert.equal(partialPayload.color_name, '아이보리');
  assert.equal(partialPayload.color_hex, '');
  assert.equal(partialPayload.fabric, '');
  assert.deepEqual(partialPayload.seasons, ['여름']);
  assert.equal(partialPayload.wishlist_priority, 'medium');
  assert.match(buildBatchRowMutationId('batch-123'), /^[A-Za-z0-9_.:-]{8,128}$/);
  assert.equal(
    buildBatchRowMutationId('batch-123'),
    buildBatchRowMutationId('batch-123')
  );
  assert.notEqual(
    buildBatchRowMutationId('batch-123', 0),
    buildBatchRowMutationId('batch-123', 1)
  );
});

test('isDefiniteClientRefusal treats only resolved non-408 non-in-progress 4xx errors as definite refusals', () => {
  assert.equal(isDefiniteClientRefusal({ status: 400 }), true);
  assert.equal(isDefiniteClientRefusal({ status: 409, data: { code: 'IDEMPOTENCY_PAYLOAD_MISMATCH' } }), true);
  assert.equal(isDefiniteClientRefusal({ status: 422 }), true);

  assert.equal(isDefiniteClientRefusal({ status: 408 }), false);
  assert.equal(isDefiniteClientRefusal({ status: 409, data: { code: 'IDEMPOTENCY_IN_PROGRESS' } }), false);
  assert.equal(isDefiniteClientRefusal({ status: 500 }), false);
  assert.equal(isDefiniteClientRefusal({ status: 503 }), false);
  assert.equal(isDefiniteClientRefusal({ status: 400, isTimeout: true }), false);
  assert.equal(isDefiniteClientRefusal({ status: 400, isBackendUnavailable: true }), false);
  assert.equal(isDefiniteClientRefusal(new Error('network drop')), false);
});

test('executeBatchRowSaveAttempt probes frozen payload and closet after unknown error before accepting edits', async () => {
  const store = createBatchRowAttemptStore();
  const calls: Array<{ mutationId: string; payloadJson: string }> = [];
  const firstPayload = { closet_owner: 'closet_a', name: '초안 코트', category: 'outer' };
  const editedPayload = { closet_owner: 'wish_a', name: '수정 코트', category: 'top' };

  // 1) Initial attempt fails with network error (unknown outcome)
  const first = await executeBatchRowSaveAttempt({
    itemId: 'row-1',
    editedPayload: firstPayload,
    targetOwner: 'closet_a',
    isWishlist: false,
    store,
    send: async (args) => {
      calls.push(args);
      throw new Error('connection lost');
    },
  });
  assert.equal(first.status, 'error');
  assert.equal(first.definiteRefusal, false);
  assert.equal(calls.length, 1);

  // 2) Member edits row & switches closet, then retries -> server still returns 500: must keep frozen payload and never send edited payload
  const stillUnknown = await executeBatchRowSaveAttempt({
    itemId: 'row-1',
    editedPayload,
    targetOwner: 'wish_a',
    isWishlist: true,
    store,
    send: async (args) => {
      calls.push(args);
      throw Object.assign(new Error('boom'), { status: 500 });
    },
  });
  assert.equal(stillUnknown.status, 'error');
  assert.equal(stillUnknown.definiteRefusal, false);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].mutationId, calls[0].mutationId);
  assert.equal(calls[1].payloadJson, JSON.stringify(firstPayload));

  // 3) Next retry with edited values probes frozen payload and succeeds (2xx) -> reports original closet and usedFrozenAfterEdit
  const savedFrozen = await executeBatchRowSaveAttempt({
    itemId: 'row-1',
    editedPayload,
    targetOwner: 'wish_a',
    isWishlist: true,
    store,
    send: async (args) => {
      calls.push(args);
      return { garment: { id: 77 } };
    },
  });
  assert.equal(savedFrozen.status, 'saved');
  if (savedFrozen.status === 'saved') {
    assert.equal(savedFrozen.savedToWishlist, false);
    assert.equal(savedFrozen.savedTargetOwner, 'closet_a');
    assert.equal(savedFrozen.usedFrozenAfterEdit, true);
  }
  assert.equal(calls[2].mutationId, calls[0].mutationId);
  assert.equal(calls[2].payloadJson, JSON.stringify(firstPayload));
  assert.equal(store.frozen.size, 0);

  // 4) Separate row: unknown -> edited -> frozen probe returns definite 4xx -> immediately sends edited payload with a NEW key
  const calls2: Array<{ mutationId: string; payloadJson: string }> = [];
  await executeBatchRowSaveAttempt({
    itemId: 'row-2',
    editedPayload: firstPayload,
    targetOwner: 'closet_a',
    isWishlist: false,
    store,
    send: async (args) => {
      calls2.push(args);
      throw Object.assign(new Error('in progress'), {
        status: 409,
        data: { code: 'IDEMPOTENCY_IN_PROGRESS' },
      });
    },
  });
  const recoveredWithEdit = await executeBatchRowSaveAttempt({
    itemId: 'row-2',
    editedPayload,
    targetOwner: 'wish_a',
    isWishlist: true,
    store,
    send: async (args) => {
      calls2.push(args);
      if (calls2.length === 2) {
        throw Object.assign(new Error('bad request'), { status: 400 });
      }
      return { garment: { id: 88 } };
    },
  });
  assert.equal(recoveredWithEdit.status, 'saved');
  assert.equal(calls2.length, 3);
  assert.equal(calls2[1].mutationId, calls2[0].mutationId);
  assert.equal(calls2[1].payloadJson, JSON.stringify(firstPayload));
  assert.notEqual(calls2[2].mutationId, calls2[0].mutationId);
  assert.equal(calls2[2].payloadJson, JSON.stringify(editedPayload));
  if (recoveredWithEdit.status === 'saved') {
    assert.equal(recoveredWithEdit.savedToWishlist, true);
    assert.equal(recoveredWithEdit.usedFrozenAfterEdit, false);
  }
});

test('offline queued garment responses become queued waiting-to-save rows and are never retried or reported as registered', async () => {
  const responseCases: Array<{ res: unknown; queued: boolean }> = [
    { res: { garment: { id: -1 }, offlineQueued: true }, queued: true },
    { res: { garment: { id: -2, offlinePending: true } }, queued: true },
    { res: { garment: { id: -3, offlinePending: false }, offlineQueued: false }, queued: false },
    { res: { garment: { id: 10 } }, queued: false },
    { res: null, queued: false },
  ];
  for (const tc of responseCases) {
    assert.equal(isOfflineQueuedGarmentResponse(tc.res), tc.queued);
  }

  // Fresh send and frozen-probe send both yield 'queued' and release store.frozen
  const store = createBatchRowAttemptStore();
  const payload = { closet_owner: 'c1', name: '코트', category: 'outer' };
  const freshQueued = await executeBatchRowSaveAttempt({
    itemId: 'q-fresh',
    editedPayload: payload,
    targetOwner: 'c1',
    isWishlist: false,
    store,
    send: async () => ({ garment: { id: -11, offlinePending: true }, offlineQueued: true }),
  });
  assert.equal(freshQueued.status, 'queued');
  assert.equal(store.frozen.has('q-fresh'), false);

  await executeBatchRowSaveAttempt({
    itemId: 'q-probe',
    editedPayload: payload,
    targetOwner: 'c1',
    isWishlist: false,
    store,
    send: async () => {
      throw new Error('offline');
    },
  });
  const probedQueued = await executeBatchRowSaveAttempt({
    itemId: 'q-probe',
    editedPayload: { ...payload, name: '수정 코트' },
    targetOwner: 'wish_1',
    isWishlist: true,
    store,
    send: async () => ({ garment: { id: -12 }, offlineQueued: true }),
  });
  assert.equal(probedQueued.status, 'queued');
  if (probedQueued.status === 'queued') {
    assert.equal(probedQueued.queuedTargetOwner, 'c1');
    assert.equal(probedQueued.queuedToWishlist, false);
    assert.equal(probedQueued.usedFrozenAfterEdit, true);
  }
  assert.equal(store.frozen.has('q-probe'), false);

  const ready = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'r1', fileName: '1.jpg', preparingLabel: 'Preparing' }),
    { cutoutUrl: 'data:image/webp;base64,1', analysis: { category: 'top' }, lang: 'ko' }
  );
  const queuedKo = markBatchRowQueued(ready, 'ko');
  const queuedEn = markBatchRowQueued(ready, 'en');
  assert.equal(queuedKo.status, 'queued');
  assert.equal(queuedKo.stageText, '저장 대기');
  assert.equal(queuedEn.stageText, 'Waiting to save');
  assert.equal(isBatchRowSubmittable(queuedKo), false);
  assert.equal(isBatchRowSubmittable(ready, undefined, undefined, new Set(['r1'])), false);
  assert.deepEqual(getSubmittableBatchRows([ready, queuedKo]).map((r) => r.id), ['r1']);
  assert.equal(shouldCloseBatchSheetAfterSubmit([queuedKo], 0), false);
  assert.equal(shouldCloseBatchSheetAfterSubmit([markBatchRowSaved(ready, 'ko'), queuedKo], 0), false);

  const counts = getBatchRowCounts([ready, queuedKo, markBatchRowSaved(ready, 'ko')]);
  assert.equal(counts.queuedCount, 1);
  assert.equal(counts.savedCount, 1);
  assert.equal(counts.readyCount, 1);
  assert.equal(counts.submitCount, 1);

  const messageCases: Array<{
    input: Parameters<typeof formatBatchSubmitMessage>[0];
    expected: string;
    mustExclude?: string;
  }> = [
    {
      input: { savedCount: 0, savedClosetCount: 0, savedWishlistCount: 0, queuedCount: 2, failedCount: 0, usedFrozenAfterEditCount: 0, lang: 'ko' },
      expected: '2벌은 인터넷에 연결되면 저장돼요.',
      mustExclude: '등록',
    },
    {
      input: { savedCount: 0, savedClosetCount: 0, savedWishlistCount: 0, queuedCount: 2, failedCount: 0, usedFrozenAfterEditCount: 0, lang: 'en' },
      expected: "2 will be saved when you're back online.",
      mustExclude: 'Added',
    },
    {
      input: { savedCount: 1, savedClosetCount: 1, savedWishlistCount: 0, queuedCount: 2, failedCount: 0, usedFrozenAfterEditCount: 0, lang: 'ko' },
      expected: '1벌 등록했어요. 2벌은 인터넷에 연결되면 저장돼요.',
    },
    {
      input: { savedCount: 0, savedClosetCount: 0, savedWishlistCount: 0, queuedCount: 1, failedCount: 1, usedFrozenAfterEditCount: 0, lang: 'en' },
      expected: "1 will be saved when you're back online. 1 could not be saved. Try again.",
      mustExclude: 'Added',
    },
  ];
  for (const tc of messageCases) {
    const msg = formatBatchSubmitMessage(tc.input);
    assert.equal(msg, tc.expected);
    if (tc.mustExclude) assert.equal(String(msg).includes(tc.mustExclude), false);
  }
});

test('partial batch failure retry sends only the failed rows and preserves mutationId', async () => {
  const makeReadyRow = (id: string) =>
    applyVisionAnalysisResult(
      createEmptyBatchRow({ id, fileName: `${id}.jpg`, preparingLabel: 'Preparing' }),
      {
        cutoutUrl: `data:image/webp;base64,${id}`,
        analysis: { category: 'top', name_ko: id },
        lang: 'ko',
      }
    );

  let items = [makeReadyRow('row-1'), makeReadyRow('row-2'), makeReadyRow('row-3')];
  const savedIds = new Set<string>();
  const inFlightIds = new Set<string>();
  const queuedIds = new Set<string>();
  const store = createBatchRowAttemptStore();
  const sentCalls: Array<{ itemId: string; mutationId: string }> = [];

  const runBatchPass = async (failOnceIds: ReadonlySet<string>) => {
    const passSent: string[] = [];
    const rowsToSubmit = getSubmittableBatchRows(items, savedIds, inFlightIds, queuedIds);
    for (const item of rowsToSubmit) {
      const payload = buildBatchGarmentPayload({
        item,
        targetOwner: 'closet_1',
        isWishlist: false,
        lang: 'ko',
      });
      assert.ok(payload, item.id);
      inFlightIds.add(item.id);
      try {
        const result = await executeBatchRowSaveAttempt({
          itemId: item.id,
          editedPayload: payload,
          targetOwner: 'closet_1',
          isWishlist: false,
          store,
          send: async ({ mutationId }) => {
            sentCalls.push({ itemId: item.id, mutationId });
            passSent.push(item.id);
            if (failOnceIds.has(item.id)) {
              throw Object.assign(new Error('temporary server error'), { status: 500 });
            }
            return { garment: { id: Number(item.id.slice(-1)) } };
          },
        });
        if (result.status === 'saved') {
          savedIds.add(item.id);
          items = items.map((it) => (it.id === item.id ? markBatchRowSaved(it, 'ko') : it));
        } else if (result.status === 'error') {
          items = items.map((it) =>
            it.id === item.id ? markBatchRowSaveFailed(it, '저장 실패', 'ko') : it
          );
        }
      } finally {
        inFlightIds.delete(item.id);
      }
    }
    return passSent;
  };

  const firstPass = await runBatchPass(new Set(['row-2']));
  assert.deepEqual(firstPass, ['row-1', 'row-2', 'row-3']);
  assert.equal(sentCalls.length, 3);
  assert.deepEqual(items.map((it) => it.status), ['saved', 'error', 'saved']);

  const retryPass = await runBatchPass(new Set());
  assert.deepEqual(retryPass, ['row-2']);
  assert.equal(sentCalls.length, 4);
  assert.equal(sentCalls[3].mutationId, sentCalls[1].mutationId);
  assert.deepEqual(items.map((it) => it.status), ['saved', 'saved', 'saved']);

  const thirdPass = await runBatchPass(new Set());
  assert.deepEqual(thirdPass, []);
  assert.equal(sentCalls.length, 4);
});

test('closing clears handed-over rows, preserves pending and failed rows, and counts limit of 10 on pending rows only', () => {
  const makeReady = (id: string) =>
    applyVisionAnalysisResult(
      createEmptyBatchRow({ id, fileName: `${id}.jpg`, preparingLabel: 'Preparing' }),
      {
        cutoutUrl: `data:image/webp;base64,${id}`,
        analysis: { category: 'top', color_name: '네이비', brand: 'Studio' },
        lang: 'ko',
      }
    );

  const saved = markBatchRowSaved(makeReady('saved'), 'ko');
  const queued = markBatchRowQueued(makeReady('queued'), 'ko');
  const queuedBySet = makeReady('queued_by_set');
  const savedBySet = makeReady('saved_by_set');
  const ready = makeReady('ready');
  const saveFailed = markBatchRowSaveFailed(makeReady('save_err'), '일시적 오류', 'ko');
  const readFailed = markBatchRowReadFailed(
    createEmptyBatchRow({ id: 'read_err', fileName: 'read.jpg', preparingLabel: 'Preparing' }),
    '사진을 읽지 못했어요.',
    'ko'
  );
  const needsReview = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'review', fileName: 'review.jpg', preparingLabel: 'Preparing' }),
    { cutoutUrl: 'data:image/webp;base64,review', analysis: null, lang: 'ko' }
  );
  const saving = { ...makeReady('saving'), status: 'saving' as const };
  const processingNoImage = createEmptyBatchRow({
    id: 'proc_empty',
    fileName: 'empty.jpg',
    preparingLabel: 'Preparing',
  });
  const processingWithPreview = {
    ...createEmptyBatchRow({ id: 'proc_preview', fileName: 'p.jpg', preparingLabel: 'Preparing' }),
    previewUrl: 'data:image/jpeg;base64,preview',
    colorName: '아이보리',
    brand: 'Archive',
  };
  const processingWithCategory = {
    ...makeReady('proc_cat'),
    status: 'processing' as const,
  };

  assert.equal(isBatchRowHandedOver(saved), true);
  assert.equal(isBatchRowHandedOver(queued), true);
  assert.equal(isBatchRowHandedOver(savedBySet, new Set(['saved_by_set'])), true);
  assert.equal(isBatchRowHandedOver(queuedBySet, undefined, new Set(['queued_by_set'])), true);
  assert.equal(isBatchRowHandedOver(ready), false);
  assert.equal(isBatchRowHandedOver(saveFailed), false);
  assert.equal(isBatchRowHandedOver(readFailed), false);
  assert.equal(isBatchRowHandedOver(needsReview), false);
  assert.equal(isBatchRowHandedOver(processingNoImage), false);
  assert.equal(isBatchRowHandedOver(saving), false);

  const savedIds = new Set(['saved_by_set']);
  const queuedIds = new Set(['queued_by_set']);

  // Default behavior clears only handed-over rows and leaves processing rows untouched.
  const all = [
    saved,
    queued,
    savedBySet,
    queuedBySet,
    ready,
    saveFailed,
    readFailed,
    needsReview,
    saving,
    processingNoImage,
  ];
  const defaultResult = clearHandedOverBatchRows(all, { savedIds, queuedIds });
  assert.deepEqual(defaultResult.clearedIds, ['saved', 'queued', 'saved_by_set', 'queued_by_set']);
  assert.deepEqual(
    defaultResult.kept.map((it) => it.id),
    ['ready', 'save_err', 'read_err', 'review', 'saving', 'proc_empty']
  );

  // When a run is stopped (abortProcessing), no waiting picture is dropped and none is called unreadable.
  const closeResult = clearHandedOverBatchRows(
    [...all, processingWithPreview, processingWithCategory],
    { savedIds, queuedIds, abortProcessing: true, lang: 'ko' }
  );
  assert.deepEqual(closeResult.clearedIds, [
    'saved',
    'queued',
    'saved_by_set',
    'queued_by_set',
  ]);
  assert.deepEqual(
    closeResult.kept.map((it) => it.id),
    ['ready', 'save_err', 'read_err', 'review', 'saving', 'proc_empty', 'proc_preview', 'proc_cat']
  );
  const keptReady = closeResult.kept.find((it) => it.id === 'ready');
  const keptSaveFailed = closeResult.kept.find((it) => it.id === 'save_err');
  const keptReadFailed = closeResult.kept.find((it) => it.id === 'read_err');
  const keptReview = closeResult.kept.find((it) => it.id === 'review');
  assert.equal(keptReady, ready);
  assert.equal(keptSaveFailed, saveFailed);
  assert.equal(keptReadFailed, readFailed);
  assert.equal(keptReview, needsReview);

  const keptProcPreview = closeResult.kept.find((it) => it.id === 'proc_preview');
  assert.equal(keptProcPreview?.status, 'needs_review');
  assert.equal(keptProcPreview?.failureKind, 'paused');
  assert.equal(keptProcPreview?.stageText, '멈춤');
  assert.equal(keptProcPreview?.errorMessage, BATCH_PAUSED_MESSAGE.ko);
  const keptProcEmpty = closeResult.kept.find((it) => it.id === 'proc_empty');
  assert.equal(keptProcEmpty?.status, 'needs_review');
  assert.equal(keptProcEmpty?.errorMessage, BATCH_PAUSED_NO_IMAGE_MESSAGE.ko);
  assert.equal(keptProcPreview?.colorName, '아이보리');
  assert.equal(keptProcPreview?.brand, 'Archive');

  const keptProcCat = closeResult.kept.find((it) => it.id === 'proc_cat');
  assert.equal(keptProcCat?.status, 'ready');
  assert.equal(keptProcCat?.stageText, '준비 완료');
  assert.equal(keptProcCat?.errorMessage, undefined);

  // 10 offline-queued rows leave all 10 slots open for unsubmitted items, and clear cleanly on close.
  const tenQueued = Array.from({ length: 10 }, (_, idx) =>
    markBatchRowQueued(makeReady(`q-${idx}`), 'ko')
  );
  assert.equal(getRemainingBatchSlots(tenQueued, 10), 10);
  const clearedTen = clearHandedOverBatchRows(tenQueued, { abortProcessing: true, lang: 'ko' });
  assert.deepEqual(clearedTen.kept, []);
  assert.equal(clearedTen.clearedIds.length, 10);
  assert.equal(getRemainingBatchSlots(clearedTen.kept, 10), 10);

  // Limit of 10 applies to rows not handed over yet, even alongside handed-over rows.
  const threePending = [ready, saveFailed, needsReview];
  assert.equal(getRemainingBatchSlots([...tenQueued, ...threePending], 10), 7);
  const tenPending = Array.from({ length: 10 }, (_, idx) => makeReady(`p-${idx}`));
  assert.equal(getRemainingBatchSlots(tenPending, 10), 0);
  assert.equal(getRemainingBatchSlots([...tenPending, ready], 10), 0);
  assert.equal(
    getRemainingBatchSlots(tenPending, 10, undefined, new Set(['p-0'])),
    1
  );
  assert.equal(getRemainingBatchSlots([], -1), 0);
  assert.equal(getRemainingBatchSlots([], 10.9), 10);

  // Deleting clearedIds from the attempt store preserves frozen idempotency state for save-failed rows.
  const store = createBatchRowAttemptStore();
  store.frozen.set('queued', {
    mutationId: 'batch_save_queued',
    targetOwner: 'c1',
    isWishlist: false,
    payload: {},
    payloadJson: '{}',
    outcome: 'unknown',
    attemptNumber: 0,
  });
  store.frozen.set('save_err', {
    mutationId: 'batch_save_save_err',
    targetOwner: 'c1',
    isWishlist: false,
    payload: {},
    payloadJson: '{}',
    outcome: 'unknown',
    attemptNumber: 0,
  });
  for (const id of closeResult.clearedIds) {
    store.frozen.delete(id);
  }
  assert.equal(store.frozen.has('queued'), false);
  assert.equal(store.frozen.has('save_err'), true);
});

test('applyVisionAnalysisResult preserves a member-typed name across analysis and retry', () => {
  const edited = {
    ...createEmptyBatchRow({ id: 'edited-1', fileName: 'coat.jpg', preparingLabel: 'Preparing' }),
    name: '내 겨울 코트',
    nameEdited: true,
  };

  const afterSuccess = applyVisionAnalysisResult(edited, {
    cutoutUrl: 'data:image/webp;base64,ok',
    analysis: { category: 'outer', name_ko: '자동 코트', name_en: 'Auto Coat' },
    lang: 'ko',
  });
  assert.equal(afterSuccess.status, 'ready');
  assert.equal(afterSuccess.name, '내 겨울 코트');
  assert.equal(afterSuccess.nameEdited, true);

  const afterFailedRetry = applyVisionAnalysisResult(afterSuccess, {
    cutoutUrl: 'data:image/webp;base64,fail',
    analysis: null,
    lang: 'en',
  });
  assert.equal(afterFailedRetry.status, 'needs_review');
  assert.equal(afterFailedRetry.name, '내 겨울 코트');
  assert.equal(afterFailedRetry.nameEdited, true);

  const clearedByMember = { ...afterSuccess, name: '', nameEdited: true };
  const afterRetryCleared = applyVisionAnalysisResult(clearedByMember, {
    cutoutUrl: 'data:image/webp;base64,ok2',
    analysis: { category: 'outer', name_ko: '다시 찾은 이름', name_en: 'Found Name' },
    lang: 'en',
  });
  assert.equal(afterRetryCleared.name, '');
  assert.equal(afterRetryCleared.nameEdited, true);

  const automatic = createEmptyBatchRow({
    id: 'auto-1',
    fileName: 'knit.jpg',
    preparingLabel: 'Preparing',
  });
  const afterAutoAnalysis = applyVisionAnalysisResult(automatic, {
    cutoutUrl: 'data:image/webp;base64,knit',
    analysis: { category: 'top', name_ko: '울 니트', name_en: 'Wool Knit' },
    lang: 'ko',
  });
  assert.equal(afterAutoAnalysis.name, '울 니트');

  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const sheetSrc = fs.readFileSync(
    path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
    'utf8'
  );
  assert.match(sheetSrc, /name:\s*nextName,\s*nameEdited:\s*true/);
});

test('BatchGarmentUploadSheet guards completion callbacks, toast, and close with mounted/epoch check', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const sheetSrc = fs.readFileSync(
    path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
    'utf8'
  );

  assert.match(sheetSrc, /mountedRef\.current = false;\s*queueEpochRef\.current \+= 1;/);
  assert.match(sheetSrc, /\[memberId, activeCloset, wishlistClosetKey\]/);

  const submitStart = sheetSrc.indexOf('const handleSubmitBatch = async');
  const submitEnd = sheetSrc.indexOf('if (!open) return null;', submitStart);
  assert.ok(submitStart >= 0 && submitEnd > submitStart);
  const submitBody = sheetSrc.slice(submitStart, submitEnd);

  assert.match(
    submitBody,
    /executeBatchRowSaveAttempt\([\s\S]*?\}\);\s*const sameMember =\s*mountedRef\.current &&\s*memberEpochRef\.current === startMemberEpoch &&\s*getCurrentDeviceMemberId\(\) === startMemberId;\s*if \(!sameMember\) \{\s*break;\s*\}/
  );
  assert.match(
    submitBody,
    /mountedRef\.current &&\s*memberEpochRef\.current === startMemberEpoch &&\s*submitEpochRef\.current === epoch &&\s*getCurrentDeviceMemberId\(\) === startMemberId[\s\S]*?onBatchRegistered\?\.\(createdCloset, false\);/
  );
  assert.match(
    submitBody,
    /mountedRef\.current &&\s*memberEpochRef\.current === startMemberEpoch &&\s*submitEpochRef\.current === epoch &&\s*getCurrentDeviceMemberId\(\) === startMemberId[\s\S]*?onBatchRegistered\?\.\(createdWishlist, true\);/
  );
  assert.match(
    submitBody,
    /mountedRef\.current &&\s*memberEpochRef\.current === startMemberEpoch &&\s*submitEpochRef\.current === epoch &&\s*getCurrentDeviceMemberId\(\) === startMemberId[\s\S]*?if \(submitMessage\)\s*\{\s*showToast\?\.\(submitMessage\);/
  );
  // Closing the sheet stops neither the analysis nor a running save. It only clears handed-over cards.
  const closeStart = sheetSrc.indexOf('if (open) return;');
  const closeBody = sheetSrc.slice(closeStart, sheetSrc.indexOf('}, [open]);', closeStart));
  assert.ok(closeStart > 0);
  assert.match(closeBody, /clearHandedOverBatchRows\(/);
  assert.doesNotMatch(closeBody, /queueEpochRef|submitEpochRef|abort/);
});

test('BatchGarmentUploadSheet keeps saving rows until settled on closet change and isolates per-member stores', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const sheetSrc = fs.readFileSync(
    path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
    'utf8'
  );

  assert.match(sheetSrc, /import \{ getCurrentDeviceMemberId \} from '\.\.\/services\/deviceOwner\.ts';/);
  assert.match(sheetSrc, /const memberId = getCurrentDeviceMemberId\(\);/);
  assert.match(sheetSrc, /const scopeRef = useRef\(\{ memberId, activeCloset, wishlistClosetKey \}\);/);

  const effectStart = sheetSrc.indexOf('const memberChanged = prev.memberId !== memberId;');
  const effectEnd = sheetSrc.indexOf('}, [memberId, activeCloset, wishlistClosetKey]);', effectStart);
  assert.ok(effectStart > 0 && effectEnd > effectStart);
  const effectBody = sheetSrc.slice(effectStart, effectEnd);

  assert.match(effectBody, /submitEpochRef\.current \+= 1;/);
  assert.match(effectBody, /submittingRef\.current = false;/);
  assert.match(effectBody, /setSubmitting\(false\);/);
  assert.ok(
    effectBody.indexOf('submittingRef.current = false;') < effectBody.indexOf('if (memberChanged) {'),
    'submittingRef must reset on closet-only scope changes too'
  );
  assert.match(effectBody, /if \(memberChanged\) \{/);
  const memberResetBody = effectBody.slice(
    effectBody.indexOf('if (memberChanged) {'),
    effectBody.indexOf('} else {')
  );
  assert.match(memberResetBody, /memberEpochRef\.current \+= 1;/);
  assert.match(memberResetBody, /savedIdsRef\.current\.clear\(\);/);
  assert.match(memberResetBody, /queuedIdsRef\.current\.clear\(\);/);
  assert.match(memberResetBody, /inFlightIdsRef\.current\.clear\(\);/);
  assert.match(memberResetBody, /rowAttemptsRef\.current\.frozen\.clear\(\);/);
  assert.match(memberResetBody, /rowAttemptsRef\.current\.nextAttempt\.clear\(\);/);
  assert.match(memberResetBody, /savedIdsRef\.current = new Set<string>\(\);/);
  assert.match(memberResetBody, /queuedIdsRef\.current = new Set<string>\(\);/);
  assert.match(memberResetBody, /inFlightIdsRef\.current = new Set<string>\(\);/);
  assert.match(memberResetBody, /rowAttemptsRef\.current = createBatchRowAttemptStore\(\);/);
  assert.match(memberResetBody, /setItems\(\[\]\);/);
  // Closet-only changes keep saving rows and in-flight entries until their own request settles,
  // and transition aborted processing rows out of "processing" via clearHandedOverBatchRows.
  const closetOnlyPart = effectBody.slice(0, effectBody.indexOf('if (memberChanged) {'));
  assert.equal(closetOnlyPart.includes('inFlightIdsRef.current.clear()'), false);
  assert.equal(closetOnlyPart.includes("outcome = 'unknown'"), false);
  assert.equal(closetOnlyPart.includes("status: 'ready'"), false);
  const closetElseBody = effectBody.slice(effectBody.indexOf('} else {'));
  assert.match(closetElseBody, /if \(it\.status !== 'processing'\)/);
  assert.match(closetElseBody, /clearHandedOverBatchRows\(\[it\], \{[\s\S]*?abortProcessing:\s*true/);
  assert.equal(closetElseBody.includes('inFlightIdsRef'), false);
  assert.equal(closetElseBody.includes("status: 'ready'"), false);
  // Verify the closet-only updater behaviorally leaves saving/saved/queued untouched and frees processing rows.
  const updaterStart = closetElseBody.indexOf('(prev) => {');
  const updaterEnd = closetElseBody.lastIndexOf('});');
  assert.ok(updaterStart >= 0 && updaterEnd > updaterStart);
  const updater = new Function(
    'clearHandedOverBatchRows',
    'langRef',
    `return ${closetElseBody.slice(updaterStart, updaterEnd + 1).replace('const next: BatchUploadQueueItem[] = [];', 'const next = [];')};`
  )(clearHandedOverBatchRows, { current: 'ko' }) as (prev: ReturnType<typeof createEmptyBatchRow>[]) => ReturnType<typeof createEmptyBatchRow>[];
  const procPreview = {
    ...createEmptyBatchRow({ id: 'p-prev', fileName: 'a.jpg', preparingLabel: '사진 준비 중' }),
    previewUrl: 'data:image/jpeg;base64,prev',
  };
  const procWithCat = {
    ...applyVisionAnalysisResult(
      createEmptyBatchRow({ id: 'p-cat', fileName: 'b.jpg', preparingLabel: '사진 준비 중' }),
      { cutoutUrl: 'data:image/webp;base64,cat', analysis: { category: 'top' }, lang: 'ko' }
    ),
    status: 'processing' as const,
  };
  const procEmpty = createEmptyBatchRow({ id: 'p-empty', fileName: 'c.jpg', preparingLabel: '사진 준비 중' });
  const savingRow = { ...procWithCat, id: 'r-saving', status: 'saving' as const };
  const savedRow = markBatchRowSaved({ ...procWithCat, id: 'r-saved' }, 'ko');
  const queuedRow = markBatchRowQueued({ ...procWithCat, id: 'r-queued' }, 'ko');
  const updated = updater([procPreview, procWithCat, procEmpty, savingRow, savedRow, queuedRow]);
  assert.deepEqual(
    updated.map((r) => [r.id, r.status]),
    [
      ['p-prev', 'needs_review'],
      ['p-cat', 'ready'],
      ['p-empty', 'needs_review'],
      ['r-saving', 'saving'],
      ['r-saved', 'saved'],
      ['r-queued', 'queued'],
    ]
  );
  // Removal must not drop a row whose request is still in flight.
  assert.match(sheetSrc, /if \(submittingRef\.current \|\| queuedIdsRef\.current\.has\(id\) \|\| inFlightIdsRef\.current\.has\(id\)\) return;/);
  // Each submit binds to the member's captured store objects and applies results after a closet change.
  const submitStart = sheetSrc.indexOf('const handleSubmitBatch = async');
  const submitEnd = sheetSrc.indexOf('if (!open) return null;', submitStart);
  assert.ok(submitStart >= 0 && submitEnd > submitStart);
  const submitBody = sheetSrc.slice(submitStart, submitEnd);
  assert.match(submitBody, /const attemptStore = rowAttemptsRef\.current;/);
  assert.match(submitBody, /store: attemptStore,/);
  assert.match(submitBody, /const sameClosetSession = submitEpochRef\.current === epoch;/);
  assert.match(submitBody, /if \(sameClosetSession\) \{[\s\S]*?createdCloset\.push\(result\.res\.garment\);/);
  assert.match(submitBody, /if \(!sameClosetSession\) \{\s*break;\s*\}/);
  assert.match(submitBody, /finally\s*\{\s*inFlightIds\.delete\(item\.id\);\s*\}/);
});

test('executeBatchRowSaveAttempt does not overwrite an in_flight attempt or delete a replaced entry', async () => {
  const store = createBatchRowAttemptStore();
  const firstDeferred: { resolve: ((val: unknown) => void) | null } = { resolve: null };
  let calls = 0;
  const firstPayload = { closet_owner: 'c1', name: '코트', category: 'outer' };
  const secondPayload = { closet_owner: 'c2', name: '수정 코트', category: 'top' };

  const firstPromise = executeBatchRowSaveAttempt({
    itemId: 'row-flight',
    editedPayload: firstPayload,
    targetOwner: 'c1',
    isWishlist: false,
    store,
    send: () => {
      calls += 1;
      return new Promise((resolve) => {
        firstDeferred.resolve = resolve;
      });
    },
  });

  // Calling again while the first attempt is in flight must not overwrite store.frozen or send again.
  const blocked = await executeBatchRowSaveAttempt({
    itemId: 'row-flight',
    editedPayload: secondPayload,
    targetOwner: 'c2',
    isWishlist: true,
    store,
    send: async () => {
      calls += 1;
      return { garment: { id: 99 } };
    },
  });
  assert.equal(blocked.status, 'error');
  assert.equal(calls, 1);
  assert.equal(store.frozen.get('row-flight')?.targetOwner, 'c1');
  assert.equal(store.frozen.get('row-flight')?.outcome, 'in_flight');

  // Even if another store object replaces the member's store, the late answer cannot touch the new store.
  const nextMemberStore = createBatchRowAttemptStore();
  nextMemberStore.frozen.set('row-flight', {
    mutationId: 'batch_save_row-flight_new',
    targetOwner: 'c_new',
    isWishlist: false,
    payload: secondPayload,
    payloadJson: JSON.stringify(secondPayload),
    outcome: 'in_flight',
    attemptNumber: 0,
  });

  assert.ok(firstDeferred.resolve);
  firstDeferred.resolve({ garment: { id: 44 } });
  const firstRes = await firstPromise;
  assert.equal(firstRes.status, 'saved');
  assert.equal(store.frozen.has('row-flight'), false);
  assert.equal(nextMemberStore.frozen.get('row-flight')?.mutationId, 'batch_save_row-flight_new');
});

test('BatchGarmentUploadSheet handleSubmitBatch settles saving row across closet change and ignores late member answer', async () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const sheetSrc = fs.readFileSync(
    path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
    'utf8'
  );
  const submitStart = sheetSrc.indexOf('const handleSubmitBatch = async');
  const submitEnd = sheetSrc.indexOf('if (!open) return null;', submitStart);
  assert.ok(submitStart >= 0 && submitEnd > submitStart);
  const rawFn = sheetSrc
    .slice(submitStart, submitEnd)
    .replace('const createdCloset: GarmentRecord[] = [];', 'const createdCloset = [];')
    .replace('const createdWishlist: GarmentRecord[] = [];', 'const createdWishlist = [];')
    .replace("const outcomes = new Map<string, 'saved' | 'queued' | 'error'>();", 'const outcomes = new Map();')
    .replace('<{ garment?: GarmentRecord; offlineQueued?: boolean }>', '')
    .replace('(result.err as Error)?.message', 'result.err?.message');

  const row1 = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'row-1', fileName: '1.jpg', preparingLabel: 'Preparing' }),
    { cutoutUrl: 'data:image/webp;base64,1', analysis: { category: 'top', name_ko: '셔츠' }, lang: 'ko' }
  );
  const row2 = applyVisionAnalysisResult(
    createEmptyBatchRow({ id: 'row-2', fileName: '2.jpg', preparingLabel: 'Preparing' }),
    { cutoutUrl: 'data:image/webp;base64,2', analysis: { category: 'bottom', name_ko: '슬랙스' }, lang: 'ko' }
  );

  const makeHarness = (outcomeKind: 'saved' | 'queued' | 'error' | 'member_change') => {
    let items = [row1, row2];
    let currentMember = 'member-a';
    let currentCloset = 'closet-1';
    const mountedRef = { current: true };
    const memberEpochRef = { current: 0 };
    const queueEpochRef = { current: 0 };
    const submitEpochRef = { current: 0 };
    const submittingRef = { current: false };
    const savedIdsRef = { current: new Set<string>() };
    const queuedIdsRef = { current: new Set<string>() };
    const inFlightIdsRef = { current: new Set<string>() };
    const rowAttemptsRef = { current: createBatchRowAttemptStore() };
    const langRef = { current: 'ko' };
    const registered: Array<{ list: unknown[]; isWish: boolean }> = [];
    const sentRequests: Array<{ mutationId: string; owner: string }> = [];
    const deferreds: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];

    const runSubmit = new Function(
      'deps',
      `const {
        processingCount, savedIdsRef, queuedIdsRef, inFlightIdsRef, rowAttemptsRef,
        getItems, getActiveCloset, setItems, submittingRef, setSubmitting,
        submitEpochRef, memberEpochRef, queueEpochRef, mountedRef,
        getCurrentDeviceMemberId, saveTarget, wishlistClosetKey, lang, langRef,
        getSubmittableBatchRows, buildBatchGarmentPayload, executeBatchRowSaveAttempt,
        apiFetch, markBatchRowSaved, markBatchRowQueued, markBatchRowSaveFailed,
        localizeApiMessage, tx, triggerHaptic, trackProductEvent, onBatchRegistered,
        formatBatchSubmitMessage, showToast, shouldCloseBatchSheetAfterSubmit,
        analysisControllers, onClose,
      } = deps;
      const items = getItems();
      const activeCloset = getActiveCloset();
      ${rawFn}
      return handleSubmitBatch();`
    );

    const invoke = () =>
      runSubmit({
        processingCount: 0,
        savedIdsRef,
        queuedIdsRef,
        inFlightIdsRef,
        rowAttemptsRef,
        getItems: () => items,
        getActiveCloset: () => currentCloset,
        setItems: (updater: typeof items | ((prev: typeof items) => typeof items)) => {
          items = typeof updater === 'function' ? updater(items) : updater;
        },
        submittingRef,
        setSubmitting: (v: boolean) => {
          submittingRef.current = v;
        },
        submitEpochRef,
        memberEpochRef,
        queueEpochRef,
        mountedRef,
        getCurrentDeviceMemberId: () => currentMember,
        saveTarget: 'closet',
        wishlistClosetKey: null,
        lang: 'ko',
        langRef,
        getSubmittableBatchRows,
        buildBatchGarmentPayload,
        executeBatchRowSaveAttempt,
        apiFetch: (_path: string, opts: { headers: Record<string, string>; body: string }) => {
          const parsed = JSON.parse(opts.body) as { closet_owner: string };
          sentRequests.push({
            mutationId: opts.headers['X-Idempotency-Key'],
            owner: parsed.closet_owner,
          });
          return new Promise((resolve, reject) => {
            deferreds.push({ resolve, reject });
          });
        },
        markBatchRowSaved,
        markBatchRowQueued,
        markBatchRowSaveFailed,
        localizeApiMessage: (msg: string | undefined) => msg || '',
        tx: (_lang: string, ko: string) => ko,
        triggerHaptic: () => {},
        trackProductEvent: () => {},
        onBatchRegistered: (list: unknown[], isWish: boolean) => {
          registered.push({ list, isWish });
        },
        formatBatchSubmitMessage: () => null,
        showToast: () => {},
        shouldCloseBatchSheetAfterSubmit,
        analysisControllers: { current: new Map() },
        onClose: () => {},
      }) as Promise<void>;

    const changeCloset = (nextCloset: string) => {
      currentCloset = nextCloset;
      queueEpochRef.current += 1;
      submitEpochRef.current += 1;
      submittingRef.current = false;
    };

    const changeMember = (nextMember: string) => {
      currentMember = nextMember;
      memberEpochRef.current += 1;
      queueEpochRef.current += 1;
      submitEpochRef.current += 1;
      submittingRef.current = false;
      savedIdsRef.current.clear();
      queuedIdsRef.current.clear();
      inFlightIdsRef.current.clear();
      rowAttemptsRef.current.frozen.clear();
      rowAttemptsRef.current.nextAttempt.clear();
      savedIdsRef.current = new Set<string>();
      queuedIdsRef.current = new Set<string>();
      inFlightIdsRef.current = new Set<string>();
      rowAttemptsRef.current = createBatchRowAttemptStore();
      items = [];
    };

    return {
      invoke,
      changeCloset,
      changeMember,
      state: () => ({
        items,
        submitting: submittingRef.current,
        savedIds: savedIdsRef.current,
        queuedIds: queuedIdsRef.current,
        inFlightIds: inFlightIdsRef.current,
        attempts: rowAttemptsRef.current,
        registered,
        sentRequests,
        deferreds,
        outcomeKind,
      }),
    };
  };

  // Saved after closet change: row-1 stays saving until settled, sends to closet-1, becomes saved, never handed to closet-2 list.
  const savedCase = makeHarness('saved');
  const savedRun = savedCase.invoke();
  assert.equal(savedCase.state().sentRequests.length, 1);
  assert.equal(savedCase.state().sentRequests[0].owner, 'closet-1');
  assert.equal(savedCase.state().items[0].status, 'saving');
  savedCase.changeCloset('closet-2');
  assert.equal(savedCase.state().submitting, false);
  assert.equal(savedCase.state().items[0].status, 'saving');
  assert.equal(savedCase.state().inFlightIds.has('row-1'), true);
  // Second tap while row-1 is still saving submits only row-2 to closet-2.
  const secondRun = savedCase.invoke();
  assert.equal(savedCase.state().sentRequests.length, 2);
  assert.equal(savedCase.state().sentRequests[1].owner, 'closet-2');
  savedCase.state().deferreds[0].resolve({ garment: { id: 101 } });
  await savedRun;
  assert.equal(savedCase.state().items[0].status, 'saved');
  assert.equal(savedCase.state().savedIds.has('row-1'), true);
  assert.equal(savedCase.state().inFlightIds.has('row-1'), false);
  assert.equal(savedCase.state().registered.length, 0);
  savedCase.state().deferreds[1].resolve({ garment: { id: 202 } });
  await secondRun;
  assert.equal(savedCase.state().registered.length, 1);
  assert.equal((savedCase.state().registered[0].list[0] as { id: number }).id, 202);

  // Queued after closet change: becomes queued and never sent again.
  const queuedCase = makeHarness('queued');
  const queuedRun = queuedCase.invoke();
  queuedCase.changeCloset('closet-2');
  queuedCase.state().deferreds[0].resolve({ garment: { id: -1, offlinePending: true }, offlineQueued: true });
  await queuedRun;
  assert.equal(queuedCase.state().items[0].status, 'queued');
  assert.equal(queuedCase.state().queuedIds.has('row-1'), true);
  assert.equal(queuedCase.state().inFlightIds.has('row-1'), false);

  // Error after closet change: becomes error and keeps frozen payload and key.
  const errorCase = makeHarness('error');
  const errorRun = errorCase.invoke();
  const initialKey = errorCase.state().sentRequests[0].mutationId;
  errorCase.changeCloset('closet-2');
  errorCase.state().deferreds[0].reject(Object.assign(new Error('server error'), { status: 500 }));
  await errorRun;
  assert.equal(errorCase.state().items[0].status, 'error');
  assert.equal(errorCase.state().inFlightIds.has('row-1'), false);
  assert.equal(errorCase.state().attempts.frozen.get('row-1')?.mutationId, initialKey);
  assert.equal(errorCase.state().attempts.frozen.get('row-1')?.targetOwner, 'closet-1');
  assert.equal(errorCase.state().attempts.frozen.get('row-1')?.outcome, 'unknown');

  // Member change: late answer from member A changes nothing in member B's store or items.
  const memberCase = makeHarness('member_change');
  const memberARun = memberCase.invoke();
  const oldDeferred = memberCase.state().deferreds[0];
  memberCase.changeMember('member-b');
  const newStore = memberCase.state().attempts;
  oldDeferred.resolve({ garment: { id: 999 } });
  await memberARun;
  assert.equal(memberCase.state().items.length, 0);
  assert.equal(memberCase.state().savedIds.size, 0);
  assert.equal(memberCase.state().attempts, newStore);
  assert.equal(newStore.frozen.size, 0);
  assert.equal(memberCase.state().registered.length, 0);
});

test('BatchGarmentUploadSheet worker continues to next photo when a single row is aborted', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const sheetSrc = fs.readFileSync(
    path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
    'utf8'
  );

  const processStart = sheetSrc.indexOf('const processBatchEntries = useCallback');
  const processEnd = sheetSrc.indexOf('const startAnalysis =', processStart);
  assert.ok(processStart >= 0 && processEnd > processStart);
  const processBody = sheetSrc.slice(processStart, processEnd);
  const catchStart = processBody.indexOf('} catch {');
  assert.ok(catchStart >= 0);
  const catchBody = processBody.slice(catchStart, processBody.indexOf('} finally {', catchStart));

  assert.match(catchBody, /if \(!mountedRef\.current \|\| queueEpochRef\.current !== epoch\) return;/);
  assert.match(catchBody, /if \(signal\.aborted\) continue;/);
  assert.doesNotMatch(catchBody, /signal\.aborted\)\s*return;/);
});

test('executeBatchRowSaveAttempt requires a garment with positive id, keeps queued queued, and retries unknown answers with same key', async () => {
  const invalidResponses: unknown[] = [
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
  ];

  for (const badRes of invalidResponses) {
    assert.equal(isSavedGarmentResponse(badRes), false);
    const store = createBatchRowAttemptStore();
    const calls: Array<{ mutationId: string; payloadJson: string }> = [];
    const firstPayload = { closet_owner: 'closet_1', name: '코트', category: 'outer' };
    const editedPayload = { closet_owner: 'closet_2', name: '수정 코트', category: 'top' };

    const first = await executeBatchRowSaveAttempt({
      itemId: 'row-bad',
      editedPayload: firstPayload,
      targetOwner: 'closet_1',
      isWishlist: false,
      store,
      send: async (args) => {
        calls.push(args);
        return badRes;
      },
    });
    assert.equal(first.status, 'error');
    if (first.status === 'error') {
      assert.equal(first.definiteRefusal, false);
      assert.equal((first.err as Error).message, '');
    }
    assert.equal(store.frozen.get('row-bad')?.outcome, 'unknown');

    // Retry with another invalid answer stays unknown and reuses the same key and frozen payload.
    const second = await executeBatchRowSaveAttempt({
      itemId: 'row-bad',
      editedPayload,
      targetOwner: 'closet_2',
      isWishlist: true,
      store,
      send: async (args) => {
        calls.push(args);
        return {};
      },
    });
    assert.equal(second.status, 'error');
    if (second.status === 'error') {
      assert.equal(second.definiteRefusal, false);
      assert.equal((second.err as Error).message, '');
    }
    assert.equal(calls[1].mutationId, calls[0].mutationId);
    assert.equal(calls[1].payloadJson, JSON.stringify(firstPayload));
    assert.equal(store.frozen.get('row-bad')?.outcome, 'unknown');

    // Third retry returning a positive garment id succeeds and clears frozen state.
    const recovered = await executeBatchRowSaveAttempt({
      itemId: 'row-bad',
      editedPayload,
      targetOwner: 'closet_2',
      isWishlist: true,
      store,
      send: async (args) => {
        calls.push(args);
        return { garment: { id: 12 } };
      },
    });
    assert.equal(recovered.status, 'saved');
    assert.equal(calls[2].mutationId, calls[0].mutationId);
    assert.equal(store.frozen.size, 0);
  }

  assert.equal(isSavedGarmentResponse({ garment: { id: 12 } }), true);
  assert.equal(isOfflineQueuedGarmentResponse({ garment: { id: -1 }, offlineQueued: true }), true);
});

test('restoreBatchRow never restarts an analysis or a save by itself', () => {
  const empty = createEmptyBatchRow({ id: 'r', fileName: 'r.jpg', preparingLabel: 'Preparing' });
  const paused = restoreBatchRow({ ...empty, previewUrl: 'data:image/jpeg;base64,p', name: '내 셔츠' }, 'ko');
  assert.equal(isBatchRowPaused(paused), true);
  assert.equal(paused.errorMessage, BATCH_PAUSED_MESSAGE.ko);
  assert.equal(paused.name, '내 셔츠');
  assert.equal(restoreBatchRow(empty, 'en').errorMessage, BATCH_PAUSED_NO_IMAGE_MESSAGE.en);

  const ready = applyVisionAnalysisResult(empty, {
    cutoutUrl: 'data:image/webp;base64,c',
    analysis: { category: 'top' },
    lang: 'ko',
  });
  assert.equal(restoreBatchRow(ready, 'ko'), ready);

  const interrupted = restoreBatchRow({ ...ready, status: 'saving' }, 'ko');
  assert.equal(interrupted.status, 'error');
  assert.equal(interrupted.failureKind, 'save');
  assert.equal(interrupted.errorMessage, BATCH_SAVE_INTERRUPTED_MESSAGE.ko);
  assert.equal(isBatchRowSubmittable(interrupted), true);

  // A paused card with a hand-picked type can be saved without another analysis.
  assert.equal(isBatchRowSubmittable(applyBatchRowCategorySelection(paused, 'top', 'ko')), true);
});

test('BatchGarmentUploadSheet saves ready cards while others are analysed and offers a way out of an unreadable file', () => {
  const sheetSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', '..', 'src/components/BatchGarmentUploadSheet.tsx'),
    'utf8'
  );
  assert.match(sheetSrc, /disabled=\{submitting \|\| counts\.submitCount === 0\}/);
  assert.match(sheetSrc, /processingCount > 0 && counts\.submitCount === 0 \?/);
  assert.doesNotMatch(sheetSrc, /submittingRef\.current \|\| processingCount > 0/);
  // The spinner belongs to a running card only.
  assert.match(sheetSrc, /item\.status !== 'processing' \? \(\s*<ImageOff/);
  assert.match(sheetSrc, /data-batch-repick-btn="true"/);
});
