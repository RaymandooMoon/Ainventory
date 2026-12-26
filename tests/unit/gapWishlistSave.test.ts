import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDefiniteClientRefusal } from '../../src/services/batchUploadRows.ts';
import {
  classifyGapWishlistSaveResponse,
  clearGapWishlistAccountState,
  getGapWishlistAccountState,
  getOrCreateGapWishlistAttempt,
  markGapWishlistAttemptStatus,
  shouldNavigateAfterGapSave,
  syncGapWishlistAccountScope,
} from '../../src/services/gapWishlistSave.ts';
import { localizeApiMessage, tx } from '../../src/utils/i18n.ts';
import { generateClientMutationId } from '../../src/utils/offlineSync.ts';

const statsSource = readFileSync(
  new URL('../../src/components/StatsView.jsx', import.meta.url),
  'utf8'
);
const sheetSource = readFileSync(
  new URL('../../src/components/GapAffiliateSheet.tsx', import.meta.url),
  'utf8'
);

function extractBracedBody(source: string, marker: string): string {
  const startIdx = source.indexOf(marker);
  assert.notEqual(startIdx, -1, `Could not find marker: ${marker}`);
  const openBraceIdx = startIdx + marker.length - 1;
  assert.equal(source[openBraceIdx], '{');

  let depth = 1;
  let i = openBraceIdx + 1;
  const templateBraceStack: number[] = [];

  while (i < source.length && depth > 0) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < source.length) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < source.length) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '$' && source[i + 1] === '{') {
          templateBraceStack.push(depth);
          depth += 1;
          i += 2;
          break;
        }
        if (source[i] === '`') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '{') {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      i += 1;
      if (
        templateBraceStack.length > 0 &&
        depth === templateBraceStack[templateBraceStack.length - 1]
      ) {
        templateBraceStack.pop();
        while (i < source.length) {
          if (source[i] === '\\') {
            i += 2;
            continue;
          }
          if (source[i] === '$' && source[i + 1] === '{') {
            templateBraceStack.push(depth);
            depth += 1;
            i += 2;
            break;
          }
          if (source[i] === '`') {
            i += 1;
            break;
          }
          i += 1;
        }
      }
      continue;
    }
    i += 1;
  }

  assert.equal(depth, 0, `Unclosed block for marker: ${marker}`);
  return source.slice(openBraceIdx, i);
}

const fallbackErrorStart = statsSource.indexOf(
  'const getGapSaveFallbackError = (activeLang) =>'
);
const formatErrorStart = statsSource.indexOf(
  'const formatGapSaveErrorMessage = (err, activeLang) => {',
  fallbackErrorStart
);
assert.notEqual(fallbackErrorStart, -1, 'Could not find getGapSaveFallbackError');
assert.notEqual(formatErrorStart, -1, 'Could not find formatGapSaveErrorMessage');
const getGapSaveFallbackErrorCode = statsSource.slice(fallbackErrorStart, formatErrorStart);
const formatGapSaveErrorBody = extractBracedBody(
  statsSource,
  'const formatGapSaveErrorMessage = (err, activeLang) => {'
);
const handleSaveBody = extractBracedBody(
  statsSource,
  'const handleSaveGapToWishlist = async (rec) => {'
);
const onSaveAndTryBody = extractBracedBody(statsSource, 'onSaveAndTry={async (rec) => {');

const sampleRec = {
  key: 'neutral_loafers',
  titleKo: '블랙 레더 로퍼',
  titleEn: 'Black Leather Loafers',
  category: 'shoes',
  subcategory: 'loafers',
  colorNameKo: '블랙',
  colorNameEn: 'Black',
  colorHex: '#1D1D1F',
  fabric: 'Leather',
  estimatedPriceKrw: 149000,
  seasons: ['봄', '가을'],
  unlockOutfitsCount: 6,
};

function createHarness(options: {
  userId?: number;
  wishlistClosetKey?: string | null;
  lang?: 'ko' | 'en';
  preserveState?: boolean;
  apiFetch: (path: string, init: Record<string, unknown>) => Promise<unknown>;
}) {
  if (!options.preserveState) {
    clearGapWishlistAccountState();
  }
  const user: { id?: number; wishlistClosetKey?: string } = {
    ...(options.userId !== undefined ? { id: options.userId } : {}),
    ...(options.wishlistClosetKey ? { wishlistClosetKey: options.wishlistClosetKey } : {}),
  };
  const accountScopeKey = `${user.id === undefined ? '' : String(user.id).trim()}:${options.wishlistClosetKey || ''}`;
  const initialState = syncGapWishlistAccountScope(accountScopeKey);
  let savedGapKeys: Record<string, boolean> = { ...initialState.savedKeys };
  let queuedGapKeys: Record<string, boolean> = { ...initialState.queuedKeys };
  let savingGapKey: string | null = null;
  let gapSaveError: { key: string; message: string } | null = null;
  let gapSheetKey: string | null = sampleRec.key;
  let outfitsOpened = 0;
  const toasts: string[] = [];
  const apiCalls: Array<{ path: string; init: Record<string, unknown> }> = [];
  const savingGapKeyRef = { current: null as string | null };
  const mountedRef = { current: true };
  const accountEpochRef = { current: 0 };
  const gapSheetSessionRef = { current: 0 };
  const gapSheetKeyRef = { current: sampleRec.key as string | null };

  const buildErrorHelpers = new Function(
    'deps',
    `const { tx, localizeApiMessage } = deps;
    ${getGapSaveFallbackErrorCode}
    const formatGapSaveErrorMessage = (err, activeLang) => ${formatGapSaveErrorBody};
    return { getGapSaveFallbackError, formatGapSaveErrorMessage };`
  );
  const { getGapSaveFallbackError, formatGapSaveErrorMessage } = buildErrorHelpers({
    tx,
    localizeApiMessage,
  }) as {
    getGapSaveFallbackError: (activeLang: string) => string;
    formatGapSaveErrorMessage: (err: unknown, activeLang: string) => string;
  };

  const buildHandleSave = new Function(
    'deps',
    `const {
      savingGapKeyRef,
      mountedRef,
      accountEpochRef,
      accountScopeKey,
      getSavedGapKeys,
      getQueuedGapKeys,
      setSavedGapKeys,
      setQueuedGapKeys,
      setSavingGapKey,
      setGapSaveError,
      showToast,
      trackProductEvent,
      user,
      lang,
      tx,
      syncGapWishlistAccountScope,
      getGapWishlistAccountState,
      getOrCreateGapWishlistAttempt,
      generateClientMutationId,
      classifyGapWishlistSaveResponse,
      markGapWishlistAttemptStatus,
      isDefiniteClientRefusal,
      getGapSaveFallbackError,
      formatGapSaveErrorMessage,
      apiFetch,
    } = deps;
    return async (rec) => {
      const savedGapKeys = getSavedGapKeys();
      const queuedGapKeys = getQueuedGapKeys();
      ${handleSaveBody.slice(1, -1)}
    };`
  );

  const handleSaveGapToWishlist = buildHandleSave({
    savingGapKeyRef,
    mountedRef,
    accountEpochRef,
    accountScopeKey,
    getSavedGapKeys: () => savedGapKeys,
    getQueuedGapKeys: () => queuedGapKeys,
    setSavedGapKeys: (next: Record<string, boolean>) => {
      savedGapKeys = next;
    },
    setQueuedGapKeys: (next: Record<string, boolean>) => {
      queuedGapKeys = next;
    },
    setSavingGapKey: (next: string | null) => {
      savingGapKey = next;
    },
    setGapSaveError: (next: { key: string; message: string } | null) => {
      gapSaveError = next;
    },
    showToast: (msg: string) => {
      toasts.push(msg);
    },
    trackProductEvent: () => {},
    user,
    lang: options.lang ?? 'ko',
    tx,
    syncGapWishlistAccountScope,
    getGapWishlistAccountState,
    getOrCreateGapWishlistAttempt,
    generateClientMutationId,
    classifyGapWishlistSaveResponse,
    markGapWishlistAttemptStatus,
    isDefiniteClientRefusal,
    getGapSaveFallbackError,
    formatGapSaveErrorMessage,
    apiFetch: async (path: string, init: Record<string, unknown>) => {
      apiCalls.push({ path, init });
      return options.apiFetch(path, init);
    },
  }) as (rec: typeof sampleRec) => Promise<'saved' | 'queued' | 'failed' | undefined>;

  const buildOnSaveAndTry = new Function(
    'deps',
    `const {
      handleSaveGapToWishlist,
      shouldNavigateAfterGapSave,
      mountedRef,
      accountEpochRef,
      gapSheetSessionRef,
      gapSheetKeyRef,
      setGapSheetKey,
      setGapSaveError,
      onOpenOutfits,
    } = deps;
    return async (rec) => ${onSaveAndTryBody};`
  );

  const onSaveAndTry = buildOnSaveAndTry({
    handleSaveGapToWishlist,
    shouldNavigateAfterGapSave,
    mountedRef,
    accountEpochRef,
    gapSheetSessionRef,
    gapSheetKeyRef,
    setGapSheetKey: (next: string | null) => {
      gapSheetKey = next;
    },
    setGapSaveError: (next: { key: string; message: string } | null) => {
      gapSaveError = next;
    },
    onOpenOutfits: () => {
      outfitsOpened += 1;
    },
  }) as (rec: typeof sampleRec) => Promise<void>;

  return {
    handleSaveGapToWishlist,
    onSaveAndTry,
    unmount: () => {
      mountedRef.current = false;
    },
    state: () => ({
      savedGapKeys,
      queuedGapKeys,
      savingGapKey,
      gapSaveError,
      gapSheetKey,
      outfitsOpened,
      toasts,
      apiCalls,
    }),
  };
}

test('gap wishlist save returns saved, marks savedGapKeys, closes sheet, and opens outfits', async () => {
  const harness = createHarness({
    wishlistClosetKey: 'wish_1',
    lang: 'en',
    apiFetch: async () => ({ garment: { id: 42 } }),
  });

  await harness.onSaveAndTry(sampleRec);
  const s = harness.state();
  assert.equal(s.apiCalls.length, 1);
  assert.deepEqual(s.savedGapKeys, { neutral_loafers: true });
  assert.deepEqual(s.queuedGapKeys, {});
  assert.equal(s.savingGapKey, null);
  assert.equal(s.gapSaveError, null);
  assert.equal(s.gapSheetKey, null);
  assert.equal(s.outfitsOpened, 1);

  // Tapping again while already saved returns saved without another POST request.
  const second = await harness.handleSaveGapToWishlist(sampleRec);
  assert.equal(second, 'saved');
  assert.equal(harness.state().apiCalls.length, 1);
});

test('gap wishlist save returns queued for offlineQueued response, stays open, and does not set savedGapKeys', async () => {
  const harness = createHarness({
    wishlistClosetKey: 'wish_1',
    lang: 'ko',
    apiFetch: async () => ({ garment: { id: -1, offlinePending: true }, offlineQueued: true }),
  });

  const result = await harness.handleSaveGapToWishlist(sampleRec);
  assert.equal(result, 'queued');
  assert.deepEqual(harness.state().savedGapKeys, {});
  assert.deepEqual(harness.state().queuedGapKeys, { neutral_loafers: true });
  assert.equal(harness.state().savingGapKey, null);
  assert.equal(harness.state().toasts.length, 1);
  assert.match(harness.state().toasts[0], /대기/);

  // onSaveAndTry while already queued does not close sheet, open outfits, or send a duplicate request.
  await harness.onSaveAndTry(sampleRec);
  const s = harness.state();
  assert.equal(s.apiCalls.length, 1);
  assert.deepEqual(s.savedGapKeys, {});
  assert.equal(s.gapSheetKey, sampleRec.key);
  assert.equal(s.outfitsOpened, 0);

  // Also treats garment.offlinePending === true alone as queued.
  const pendingOnly = createHarness({
    wishlistClosetKey: 'wish_1',
    lang: 'en',
    apiFetch: async () => ({ garment: { id: -2, offlinePending: true } }),
  });
  assert.equal(await pendingOnly.handleSaveGapToWishlist(sampleRec), 'queued');
  assert.deepEqual(pendingOnly.state().savedGapKeys, {});
  assert.deepEqual(pendingOnly.state().queuedGapKeys, { neutral_loafers: true });
});

test('gap wishlist save returns failed when no wishlist exists or request fails, stays open, and remains retryable', async () => {
  const missingWishlist = createHarness({
    wishlistClosetKey: null,
    lang: 'en',
    apiFetch: async () => ({ garment: { id: 99 } }),
  });

  await missingWishlist.onSaveAndTry(sampleRec);
  const missingState = missingWishlist.state();
  assert.equal(missingState.apiCalls.length, 0);
  assert.deepEqual(missingState.savedGapKeys, {});
  assert.equal(missingState.gapSheetKey, sampleRec.key);
  assert.equal(missingState.outfitsOpened, 0);
  assert.match(missingState.gapSaveError?.message || '', /try again/i);
  assert.equal(missingState.savingGapKey, null);

  let shouldFail = true;
  const failingRequest = createHarness({
    wishlistClosetKey: 'wish_1',
    lang: 'ko',
    apiFetch: async () => {
      if (shouldFail) throw new Error('서버 연결에 실패했어요.');
      return { garment: { id: 77 } };
    },
  });

  const failedResult = await failingRequest.handleSaveGapToWishlist(sampleRec);
  assert.equal(failedResult, 'failed');
  assert.deepEqual(failingRequest.state().savedGapKeys, {});
  assert.deepEqual(failingRequest.state().queuedGapKeys, {});
  assert.equal(failingRequest.state().savingGapKey, null);
  assert.match(failingRequest.state().gapSaveError?.message || '', /다시 시도/);

  // Button stays usable and retrying succeeds cleanly.
  shouldFail = false;
  await failingRequest.onSaveAndTry(sampleRec);
  const recovered = failingRequest.state();
  assert.equal(recovered.apiCalls.length, 2);
  assert.deepEqual(recovered.savedGapKeys, { neutral_loafers: true });
  assert.equal(recovered.gapSaveError, null);
  assert.equal(recovered.gapSheetKey, null);
  assert.equal(recovered.outfitsOpened, 1);
});

test('double tap sends only one request and GapAffiliateSheet guards save-and-try clicks', async () => {
  const deferred: { resolve: ((value: unknown) => void) | null } = { resolve: null };
  const harness = createHarness({
    wishlistClosetKey: 'wish_1',
    lang: 'en',
    apiFetch: () =>
      new Promise((resolve) => {
        deferred.resolve = resolve;
      }),
  });

  const first = harness.handleSaveGapToWishlist(sampleRec);
  const second = harness.handleSaveGapToWishlist(sampleRec);
  assert.equal(harness.state().apiCalls.length, 1);
  assert.equal(await second, undefined);

  assert.ok(deferred.resolve);
  deferred.resolve({ garment: { id: 55 } });
  assert.equal(await first, 'saved');
  assert.equal(harness.state().apiCalls.length, 1);
  assert.deepEqual(harness.state().savedGapKeys, { neutral_loafers: true });

  assert.match(sheetSource, /saveInFlightRef\.current/);
  assert.match(sheetSource, /disabled=\{isSaving \|\| isQueued\}/);
  assert.match(sheetSource, /data-gap-save-error="true"/);
});

test('unmount and remount preserves idempotency key for same account, and account change clears state', async () => {
  const firstMount = createHarness({
    userId: 1,
    wishlistClosetKey: 'wish_1',
    lang: 'en',
    apiFetch: async () => {
      throw new Error('network drop');
    },
  });

  assert.equal(await firstMount.handleSaveGapToWishlist(sampleRec), 'failed');
  const firstHeaders = firstMount.state().apiCalls[0]?.init.headers as Record<string, string>;
  assert.ok(firstHeaders['X-Idempotency-Key']);
  firstMount.unmount();

  const remounted = createHarness({
    userId: 1,
    wishlistClosetKey: 'wish_1',
    lang: 'ko',
    preserveState: true,
    apiFetch: async () => ({ garment: { id: 88 } }),
  });

  assert.equal(await remounted.handleSaveGapToWishlist(sampleRec), 'saved');
  const secondHeaders = remounted.state().apiCalls[0]?.init.headers as Record<string, string>;
  assert.equal(secondHeaders['X-Idempotency-Key'], firstHeaders['X-Idempotency-Key']);
  assert.deepEqual(remounted.state().savedGapKeys, { neutral_loafers: true });

  const otherAccount = createHarness({
    userId: 2,
    wishlistClosetKey: 'wish_2',
    lang: 'en',
    preserveState: true,
    apiFetch: async () => ({ garment: { id: 99 } }),
  });
  assert.deepEqual(otherAccount.state().savedGapKeys, {});
  assert.deepEqual(otherAccount.state().queuedGapKeys, {});
  assert.equal(getGapWishlistAccountState('2:wish_2').attempts.size, 0);
  assert.equal(await otherAccount.handleSaveGapToWishlist(sampleRec), 'saved');
  const otherHeaders = otherAccount.state().apiCalls[0]?.init.headers as Record<string, string>;
  assert.notEqual(otherHeaders['X-Idempotency-Key'], firstHeaders['X-Idempotency-Key']);
  clearGapWishlistAccountState();
});
