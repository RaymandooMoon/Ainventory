import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  AI_QUOTA_UPDATED_EVENT,
  ANALYSIS_IN_PROGRESS_CODE,
  VISION_IN_PROGRESS_RETRY_DELAY_MS,
  VISION_IN_PROGRESS_RETRY_LIMIT_MS,
  VISION_QUOTA_EXCEEDED_CODE,
  buildVisionRequestId,
  emitAiQuotaUpdated,
  formatVisionStartAllowance,
  getVisionQuotaExceededMessage,
  isAnalysisInProgressError,
  isVisionQuotaExceededError,
  runVisionAnalyzeWithInProgressRetry,
} from '../../src/utils/visionQuotaNotice.ts';

const PAYMENT_PUSH_RE = /결제|구독|업그레이드|유료|\bPro\b|\bpay\b|\bupgrade\b|\bsubscribe\b|\bpricing\b/i;

describe('visionQuotaNotice helpers', () => {
  it('recognizes only 429 VISION_QUOTA_EXCEEDED errors', () => {
    assert.equal(
      isVisionQuotaExceededError({ status: 429, data: { code: VISION_QUOTA_EXCEEDED_CODE } }),
      true
    );
    assert.equal(
      isVisionQuotaExceededError({ status: 429, data: { error: VISION_QUOTA_EXCEEDED_CODE } }),
      true
    );
    assert.equal(
      isVisionQuotaExceededError({ status: 429, code: VISION_QUOTA_EXCEEDED_CODE }),
      true
    );
    assert.equal(
      isVisionQuotaExceededError({ status: 429, data: { code: 'RATE_LIMITED' } }),
      false
    );
    assert.equal(
      isVisionQuotaExceededError({ status: 500, data: { code: VISION_QUOTA_EXCEEDED_CODE } }),
      false
    );
    assert.equal(
      isAnalysisInProgressError({ status: 409, data: { code: ANALYSIS_IN_PROGRESS_CODE } }),
      true
    );
    assert.equal(
      isAnalysisInProgressError({ status: 409, code: ANALYSIS_IN_PROGRESS_CODE }),
      true
    );
    assert.equal(
      isAnalysisInProgressError({ status: 409, data: { code: 'OTHER' } }),
      false
    );
    assert.equal(
      isAnalysisInProgressError({ status: 429, data: { code: ANALYSIS_IN_PROGRESS_CODE } }),
      false
    );
    assert.equal(isVisionQuotaExceededError(null), false);
    assert.equal(isVisionQuotaExceededError(new Error('network')), false);
  });

  it('builds a stable valid request id per picture set and changes it with any picture', () => {
    const idA = buildVisionRequestId({
      frontImage: 'data:image/webp;base64,FRONT_A',
      backImage: 'data:image/webp;base64,BACK_A',
      tagImages: ['data:image/webp;base64,TAG_1', 'data:image/webp;base64,TAG_2'],
    });
    const idARepeat = buildVisionRequestId({
      frontImage: 'data:image/webp;base64,FRONT_A',
      backImage: 'data:image/webp;base64,BACK_A',
      tagImages: ['data:image/webp;base64,TAG_1', 'data:image/webp;base64,TAG_2'],
    });
    assert.equal(idA, idARepeat);
    assert.match(idA, /^[A-Za-z0-9._:-]+$/);
    assert.ok(idA.length >= 1 && idA.length <= 128);

    const diffFront = buildVisionRequestId({
      frontImage: 'data:image/webp;base64,FRONT_B',
      backImage: 'data:image/webp;base64,BACK_A',
      tagImages: ['data:image/webp;base64,TAG_1', 'data:image/webp;base64,TAG_2'],
    });
    const diffBack = buildVisionRequestId({
      frontImage: 'data:image/webp;base64,FRONT_A',
      backImage: 'data:image/webp;base64,BACK_B',
      tagImages: ['data:image/webp;base64,TAG_1', 'data:image/webp;base64,TAG_2'],
    });
    const diffTag = buildVisionRequestId({
      frontImage: 'data:image/webp;base64,FRONT_A',
      backImage: 'data:image/webp;base64,BACK_A',
      tagImages: ['data:image/webp;base64,TAG_1', 'data:image/webp;base64,TAG_3'],
    });
    const splitA = buildVisionRequestId({ frontImage: 'ab', backImage: 'c', tagImages: [] });
    const splitB = buildVisionRequestId({ frontImage: 'a', backImage: 'bc', tagImages: [] });

    assert.notEqual(idA, diffFront);
    assert.notEqual(idA, diffBack);
    assert.notEqual(idA, diffTag);
    assert.notEqual(splitA, splitB);
  });

  it('retries 409 ANALYSIS_IN_PROGRESS every 8 s, gives up at 120 s, and stops on abort', async () => {
    assert.equal(VISION_IN_PROGRESS_RETRY_DELAY_MS, 8_000);
    assert.equal(VISION_IN_PROGRESS_RETRY_LIMIT_MS, 120_000);

    const inProgressErr = Object.assign(new Error('running'), {
      status: 409,
      data: { code: ANALYSIS_IN_PROGRESS_CODE },
    });

    let nowMs = 0;
    const waits: number[] = [];
    let calls = 0;
    const okResult = await runVisionAnalyzeWithInProgressRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw inProgressErr;
        return { ok: true };
      },
      {
        nowFn: () => nowMs,
        waitFn: async (ms) => {
          waits.push(ms);
          nowMs += ms;
        },
      }
    );
    assert.deepEqual(okResult, { ok: true });
    assert.deepEqual(waits, [8_000, 8_000]);
    assert.equal(calls, 3);

    nowMs = 0;
    waits.length = 0;
    calls = 0;
    await assert.rejects(
      runVisionAnalyzeWithInProgressRetry(
        async () => {
          calls += 1;
          throw inProgressErr;
        },
        {
          nowFn: () => nowMs,
          waitFn: async (ms) => {
            waits.push(ms);
            nowMs += ms;
          },
        }
      ),
      (err: unknown) => isAnalysisInProgressError(err)
    );
    assert.equal(waits.length, 14);
    assert.equal(calls, 15);
    assert.ok(waits.every((ms) => ms === 8_000));

    let nonRetryCalls = 0;
    await assert.rejects(
      runVisionAnalyzeWithInProgressRetry(
        async () => {
          nonRetryCalls += 1;
          throw Object.assign(new Error('limit'), {
            status: 429,
            data: { code: VISION_QUOTA_EXCEEDED_CODE },
          });
        },
        { waitFn: async () => assert.fail('must not retry 429') }
      )
    );
    assert.equal(nonRetryCalls, 1);

    const abortCtrl = new AbortController();
    let abortCalls = 0;
    const startedAt = Date.now();
    const pending = runVisionAnalyzeWithInProgressRetry(
      async () => {
        abortCalls += 1;
        throw inProgressErr;
      },
      { signal: abortCtrl.signal }
    );
    setTimeout(() => abortCtrl.abort(), 15);
    await assert.rejects(pending, (err: unknown) => (err as { name?: string })?.name === 'AbortError');
    assert.equal(abortCalls, 1);
    assert.ok(Date.now() - startedAt < 2_000);
  });

  it('returns bilingual 24h and 30d messages without payment-push wording', () => {
    const serverErr = {
      status: 429,
      data: {
        code: VISION_QUOTA_EXCEEDED_CODE,
        limit: 15,
        used: 15,
        remaining: 0,
        period: 'daily',
        resetAtIso: '2026-12-28T03:00:00.000Z',
        message: '최근 24시간에 옷 사진 자동 분석 15회를 모두 썼어요. 12. 28. 오후 12:00 이후에 다시 할 수 있고, 지금은 직접 적어서 등록할 수 있어요.',
        messageEn: 'You used all 15 automatic garment photo analyses in the last 24 hours. You can try again after Dec 28, 12:00 PM, or enter the details by hand now.',
      },
    };
    const ko = getVisionQuotaExceededMessage(serverErr, 'ko');
    const en = getVisionQuotaExceededMessage(serverErr, 'en');
    assert.equal(ko, serverErr.data.message);
    assert.equal(en, serverErr.data.messageEn);
    assert.doesNotMatch(ko, PAYMENT_PUSH_RE);
    assert.doesNotMatch(en, PAYMENT_PUSH_RE);

    const proFallbackErr = {
      status: 429,
      data: {
        code: VISION_QUOTA_EXCEEDED_CODE,
        limit: 300,
        period: 'monthly',
        resetAtIso: '2027-01-20T01:00:00.000Z',
      },
    };
    const proKo = getVisionQuotaExceededMessage(proFallbackErr, 'ko');
    const proEn = getVisionQuotaExceededMessage(proFallbackErr, 'en');
    assert.match(proKo, /최근 30일에 옷 사진 자동 분석 300회를 모두 썼어요\./);
    assert.match(proKo, /이후에 다시 할 수 있고, 지금은 직접 적어서 등록할 수 있어요\./);
    assert.match(proEn, /300 automatic garment photo analyses in the last 30 days/);
    assert.doesNotMatch(proKo, PAYMENT_PUSH_RE);
    assert.doesNotMatch(proEn, PAYMENT_PUSH_RE);
  });

  it('dispatches AI_QUOTA_UPDATED_EVENT on window when available', () => {
    const originalWindow = globalThis.window;
    const seen: string[] = [];
    try {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: {
          dispatchEvent: (event: Event) => {
            seen.push(event.type);
            return true;
          },
        },
      });
      emitAiQuotaUpdated();
      assert.deepEqual(seen, [AI_QUOTA_UPDATED_EVENT]);
    } finally {
      if (originalWindow === undefined) {
        Reflect.deleteProperty(globalThis, 'window');
      } else {
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          writable: true,
          value: originalWindow,
        });
      }
    }
  });
});

describe('vision quota client handling', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');

  it('AddGarmentModal keeps the form, shows the message once, does not retry, and refreshes quota', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/AddGarmentModal.jsx'),
      'utf8'
    );
    const labelStart = src.indexOf('const handleLabelBrandDbSearch = async');
    const flowStart = src.indexOf('const startAnalysisAndGuidedFlow =');
    const refineStart = src.indexOf('const handleRunStudioRefinement = async');
    assert.ok(labelStart > 0 && flowStart > labelStart && refineStart > flowStart);

    const labelBody = src.slice(labelStart, flowStart);
    const flowBody = src.slice(flowStart, refineStart);

    assert.match(labelBody, /buildVisionRequestId/);
    assert.match(labelBody, /'X-Idempotency-Key': labelRequestId/);
    assert.match(labelBody, /runVisionAnalyzeWithInProgressRetry/);
    assert.doesNotMatch(labelBody, /if \(isAnalysisInProgressError\(err\)\)/);
    assert.match(labelBody, /emitAiQuotaUpdated\(\);/);
    assert.match(labelBody, /if \(isVisionQuotaExceededError\(err\)\)/);
    assert.match(labelBody, /if \(frontPreview\) \{[\s\S]*?setAnalysisNote\(quotaMsg\);[\s\S]*?\} else \{[\s\S]*?showToast\?\.\(quotaMsg\);/);

    assert.match(flowBody, /buildVisionRequestId/);
    assert.match(flowBody, /'X-Idempotency-Key': visionRequestId/);
    assert.match(flowBody, /runVisionAnalyzeWithInProgressRetry/);
    assert.doesNotMatch(flowBody, /isAnalysisInProgressError\(err\)/);
    assert.match(flowBody, /emitAiQuotaUpdated\(\);/);
    assert.match(flowBody, /if \(isVisionQuotaExceededError\(err\)\) \{[\s\S]*?emitAiQuotaUpdated\(\);[\s\S]*?setAnalysisNote\(getVisionQuotaExceededMessage\(err, lang\)\);[\s\S]*?return;/);
  });

  it('AddGarmentModal leaves the working state and keeps form data when 409 ANALYSIS_IN_PROGRESS gives up', async () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/AddGarmentModal.jsx'),
      'utf8'
    );
    const labelSrc = src.slice(
      src.indexOf('const handleLabelBrandDbSearch = async'),
      src.indexOf('// Start Privacy-First On-Device Cutout Queue')
    );
    const flowSrc = src.slice(
      src.indexOf('const startAnalysisAndGuidedFlow = () =>'),
      src.indexOf('const handleRunStudioRefinement = async')
    );

    const inProgressErr = Object.assign(new Error('같은 사진 분석을 아직 진행하고 있어요.'), {
      status: 409,
      data: { code: ANALYSIS_IN_PROGRESS_CODE },
    });
    const toasts: string[] = [];
    let labelSearchBusy = false;
    let analysisStatus = 'idle';
    let analysisNote = '';
    const name = 'Kept Name';
    const brand = 'Kept Brand';
    const seenHeaders: Array<string | undefined> = [];
    let resolveFlow!: () => void;
    const flowDone = new Promise<void>((resolve) => {
      resolveFlow = resolve;
    });

    const commonSandbox = {
      AbortController,
      buildVisionRequestId,
      emitAiQuotaUpdated() {},
      getVisionQuotaExceededMessage,
      isVisionQuotaExceededError,
      isAiConsentRequiredError: () => false,
      AI_CONSENT_REFUSED_COPY: { garmentManual: { ko: '동의', en: 'consent' }, garmentLabelNoFront: { ko: '동의', en: 'consent' } },
      runVisionAnalyzeWithInProgressRetry: <T,>(
        fn: () => Promise<T>,
        opts?: Parameters<typeof runVisionAnalyzeWithInProgressRetry>[1]
      ) => runVisionAnalyzeWithInProgressRetry(fn, { ...(opts || {}), delayMs: 0, maxWaitMs: 0 }),
      clearAiConsentDeclineCooldown() {},
      triggerHaptic() {},
      tx: (_lang: string, ko: string, en: string) => (_lang === 'en' ? en : ko),
      localizeApiMessage: (msg: string) => msg,
      sanitizeAnalysisErrorMessage: (msg: string, localized: string) => localized || msg || 'fallback',
      showToast: (msg: string) => toasts.push(msg),
      lang: 'ko',
      frontPreview: 'data:image/webp;base64,FRONT_KEEP',
      backPreview: null,
      frontCutout: null,
      backCutout: null,
      tagPreviews: ['data:image/webp;base64,TAG_KEEP'],
      isWishlistTarget: false,
      productCode: '',
      name,
      brand,
      category: '',
      colorName: '',
      material: '',
      labelSearchBusy: false,
      webLookupStatus: 'idle',
      mountedRef: { current: true },
      photoSeqRef: { current: 1 },
      cutoutRunIdRef: { current: 0 },
      cutoutAbortRef: { current: null },
      dirtyFieldsRef: { current: new Set<string>() },
      setLabelSearchBusy: (v: boolean) => {
        labelSearchBusy = v;
      },
      setStep() {},
      setActivePreviewSide() {},
      setShowOriginal() {},
      setAnalysisStatus: (next: string | ((prev: string) => string)) => {
        analysisStatus = typeof next === 'function' ? next(analysisStatus) : next;
        if (analysisStatus === 'fallback') resolveFlow();
      },
      setAnalysisNote: (v: string) => {
        analysisNote = v;
      },
      setCutoutStatusFront() {},
      setCutoutStatusBack() {},
      setFrontCutout() {},
      setBackCutout() {},
      setCutoutSource() {},
      setNeedsStudioFront() {},
      setNeedsStudioBack() {},
      runOnDeviceMlCutout: async () => ({ cutoutDataUrl: 'data:image/webp;base64,CUT_KEEP', providerId: 'test', quality: {} }),
      triggerWebLookup: async () => assert.fail('must not call web lookup after 409 timeout'),
      apiFetch: async (_path: string, init?: { headers?: Record<string, string> }) => {
        seenHeaders.push(init?.headers?.['X-Idempotency-Key']);
        throw inProgressErr;
      },
    };

    const { handleLabelBrandDbSearch, startAnalysisAndGuidedFlow } = runInNewContext(
      `${labelSrc}\n${flowSrc}\n;({ handleLabelBrandDbSearch, startAnalysisAndGuidedFlow })`,
      commonSandbox
    ) as {
      handleLabelBrandDbSearch: () => Promise<void>;
      startAnalysisAndGuidedFlow: () => void;
    };

    await handleLabelBrandDbSearch();
    assert.equal(labelSearchBusy, false);
    assert.equal(toasts.length, 1);
    assert.match(String(seenHeaders[0] || ''), /^vg-/);

    startAnalysisAndGuidedFlow();
    await flowDone;
    assert.equal(analysisStatus, 'fallback');
    assert.ok(analysisNote.length > 0);
    assert.equal(name, 'Kept Name');
    assert.equal(brand, 'Kept Brand');
    assert.match(String(seenHeaders[1] || ''), /^vg-/);
  });

  it('BatchGarmentUploadSheet shows quota notice once, skips remaining rows, hides retry, and refreshes quota', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
      'utf8'
    );
    assert.match(src, /let quotaSkipped = visionQuotaExceededRef\.current;/);
    assert.match(src, /if \(!quotaSkipped\) \{[\s\S]*?buildVisionRequestId[\s\S]*?runVisionAnalyzeWithInProgressRetry[\s\S]*?\/garments\/vision-analyze/);
    assert.match(src, /'X-Idempotency-Key': requestId/);
    assert.doesNotMatch(src, /if \(isAnalysisInProgressError\(err\)\)/);
    assert.match(src, /if \(!mountedRef\.current \|\| queueEpochRef\.current !== epoch \|\| signal\.aborted\) return;[\s\S]*?else if \(isVisionQuotaExceededError\(err\)\) \{[\s\S]*?visionQuotaExceededRef\.current = true;[\s\S]*?emitAiQuotaUpdated\(\);[\s\S]*?setVisionQuotaNotice\(\(prev\) => prev \|\| getVisionQuotaExceededMessage\(err, lang\)\);/);
    assert.match(src, /BATCH_QUOTA_LEFTOVER_COPY\.ko/);
    assert.match(src, /data-batch-vision-quota-notice="true"/);
    assert.match(src, /if \(submittingRef\.current \|\| visionQuotaExceededRef\.current\) return;/);
    assert.match(src, /!visionQuotaNotice && !quotaSkippedMap\[item\.id\]/);
  });

  it('BatchGarmentUploadSheet stops calling analysis for leftover rows after 429 and keeps picture and name', async () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
      'utf8'
    );
    const handlers = src.slice(
      src.indexOf('const runVisionAnalysisForRow'),
      src.indexOf('const handleSelectFiles')
    );
    const rows = await import('../../src/services/batchUploadRows.ts');
    const controllers = new Map<string, AbortController>();
    let items = [
      { ...rows.createEmptyBatchRow({ id: 'r1', fileName: '1.jpg', preparingLabel: 'p' }), name: 'My Coat', nameEdited: true },
      { ...rows.createEmptyBatchRow({ id: 'r2', fileName: '2.jpg', preparingLabel: 'p' }), name: 'My Shirt', nameEdited: true },
      { ...rows.createEmptyBatchRow({ id: 'r3', fileName: '3.jpg', preparingLabel: 'p' }), name: 'My Pants', nameEdited: true },
    ];
    for (const item of items) controllers.set(item.id, new AbortController());
    const quotaRef = { current: false };
    const notices: string[] = [];
    let quotaNotice = '';
    const skipped: Record<string, boolean> = {};
    let apiCalls = 0;

    const { processBatchEntries, handleRetryAnalysis } = runInNewContext(
      stripTypeScriptTypes(handlers) + '\n;({ processBatchEntries, handleRetryAnalysis })',
      {
        ...rows,
        AbortController,
        PROCESSING_CONCURRENCY: 1,
        CUTOUT_DEADLINE_MS: 9500,
        BATCH_QUOTA_LEFTOVER_COPY: { ko: '남겨 두었어요.', en: 'Left for manual review.' },
        AI_CONSENT_REFUSED_COPY: { garmentManual: { ko: '동의', en: 'consent' } },
        useCallback: (fn: unknown) => fn,
        lang: 'ko',
        items,
        mountedRef: { current: true },
        queueEpochRef: { current: 0 },
        submittingRef: { current: false },
        analysisControllers: { current: controllers },
        visionQuotaExceededRef: quotaRef,
        isAiConsentRequiredError: () => false,
        buildVisionRequestId,
        runVisionAnalyzeWithInProgressRetry,
        isVisionQuotaExceededError,
        getVisionQuotaExceededMessage,
        emitAiQuotaUpdated() {},
        clearAiConsentDeclineCooldown() {},
        triggerHaptic() {},
        tx: (_lang: string, ko: string, en: string) => (_lang === 'en' ? en : ko),
        prepareUploadPreview: async () => 'data:image/jpeg;base64,prev',
        runOnDeviceMlCutoutWithDeadline: async () => ({ cutoutDataUrl: 'data:image/webp;base64,cut' }),
        setBgKeptOriginalMap() {},
        setQuotaSkippedMap: (updater: (prev: Record<string, boolean>) => Record<string, boolean>) => {
          Object.assign(skipped, updater(skipped));
        },
        setVisionQuotaNotice: (next: string | ((prev: string) => string)) => {
          quotaNotice = typeof next === 'function' ? next(quotaNotice) : next;
          notices.push(quotaNotice);
        },
        setItems: (updater: (prev: typeof items) => typeof items) => {
          items = updater(items);
        },
        apiFetch: async () => {
          apiCalls += 1;
          throw Object.assign(new Error('limit'), {
            status: 429,
            data: {
              code: VISION_QUOTA_EXCEEDED_CODE,
              limit: 15,
              period: 'daily',
              message: '최근 24시간에 옷 사진 자동 분석 15회를 모두 썼어요.',
            },
          });
        },
      }
    ) as {
      processBatchEntries: (entries: Array<{ id: string; file: File }>, epoch: number) => Promise<void>;
      handleRetryAnalysis: (id: string) => void;
    };

    await processBatchEntries(
      items.map((item) => ({ id: item.id, file: {} as File })),
      0
    );
    assert.equal(apiCalls, 1);
    assert.equal(quotaRef.current, true);
    assert.equal(notices.length, 1);
    assert.deepEqual(Object.keys(skipped).sort(), ['r1', 'r2', 'r3']);
    for (const item of items) {
      assert.equal(item.status, 'needs_review');
      assert.equal(item.cutoutUrl, 'data:image/webp;base64,cut');
      assert.equal(item.errorMessage, '남겨 두었어요.');
    }
    assert.deepEqual(
      items.map((item) => item.name),
      ['My Coat', 'My Shirt', 'My Pants']
    );

    handleRetryAnalysis('r2');
    assert.equal(apiCalls, 1);
  });

  it('BatchGarmentUploadSheet ignores late 429 from an earlier run and leaves processing on 409 timeout', async () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
      'utf8'
    );
    const handler = src.slice(
      src.indexOf('const runVisionAnalysisForRow'),
      src.indexOf('const processBatchEntries')
    );
    const rows = await import('../../src/services/batchUploadRows.ts');
    const queueEpochRef = { current: 1 };
    const quotaRef = { current: false };
    let notice = '';
    let emitted = 0;
    let items = [
      { ...rows.createEmptyBatchRow({ id: 'r1', fileName: '1.jpg', preparingLabel: 'p' }), name: 'Keep Coat', nameEdited: true },
    ];
    let rejectOld!: (err: unknown) => void;
    let apiMode: 'late429' | 'inProgress' = 'late429';
    const seenKeys: Array<string | undefined> = [];

    const { runVisionAnalysisForRow } = runInNewContext(
      stripTypeScriptTypes(handler) + '\n;({ runVisionAnalysisForRow })',
      {
        ...rows,
        BATCH_QUOTA_LEFTOVER_COPY: { ko: '남김', en: 'left' },
        AI_CONSENT_REFUSED_COPY: { garmentManual: { ko: '동의', en: 'consent' } },
        useCallback: (fn: unknown) => fn,
        lang: 'ko',
        mountedRef: { current: true },
        queueEpochRef,
        visionQuotaExceededRef: quotaRef,
        isAiConsentRequiredError: () => false,
        buildVisionRequestId,
        runVisionAnalyzeWithInProgressRetry: <T,>(
          fn: () => Promise<T>,
          opts?: Parameters<typeof runVisionAnalyzeWithInProgressRetry>[1]
        ) => runVisionAnalyzeWithInProgressRetry(fn, { ...(opts || {}), delayMs: 0, maxWaitMs: 0 }),
        isVisionQuotaExceededError,
        getVisionQuotaExceededMessage,
        emitAiQuotaUpdated() {
          emitted += 1;
        },
        tx: (_lang: string, ko: string, en: string) => (_lang === 'en' ? en : ko),
        setQuotaSkippedMap() {},
        setVisionQuotaNotice: (next: string | ((prev: string) => string)) => {
          notice = typeof next === 'function' ? next(notice) : next;
        },
        setItems: (updater: (prev: typeof items) => typeof items) => {
          items = updater(items);
        },
        apiFetch: (_path: string, init?: { headers?: Record<string, string> }) => {
          seenKeys.push(init?.headers?.['X-Idempotency-Key']);
          return apiMode === 'late429'
            ? new Promise((_resolve, reject) => {
                rejectOld = reject;
              })
            : Promise.reject(
                Object.assign(new Error('running'), {
                  status: 409,
                  data: { code: ANALYSIS_IN_PROGRESS_CODE },
                })
              );
        },
      }
    ) as {
      runVisionAnalysisForRow: (id: string, url: string, signal: AbortSignal, epoch: number) => Promise<void>;
    };

    const staleCtrl = new AbortController();
    const staleRun = runVisionAnalysisForRow('r1', 'cut', staleCtrl.signal, 1);
    queueEpochRef.current = 2; // new run or new member started
    rejectOld(
      Object.assign(new Error('limit'), {
        status: 429,
        data: { code: VISION_QUOTA_EXCEEDED_CODE, limit: 15, period: 'daily' },
      })
    );
    await staleRun;
    assert.equal(quotaRef.current, false);
    assert.equal(notice, '');
    assert.equal(emitted, 0);

    apiMode = 'inProgress';
    const currentCtrl = new AbortController();
    await runVisionAnalysisForRow('r1', 'cut', currentCtrl.signal, 2);
    assert.equal(items[0].status, 'needs_review');
    assert.equal(items[0].cutoutUrl, 'cut');
    assert.equal(items[0].name, 'Keep Coat');
    assert.equal(quotaRef.current, false);
    assert.equal(notice, '');
    assert.match(String(seenKeys[0] || ''), /^vg-/);
    assert.equal(seenKeys[0], seenKeys[1]);
  });

  it('Studio2DFittingViewer saved fittings mark no longer depends on isShowingSampleModel', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/Studio2DFittingViewer.jsx'),
      'utf8'
    );
    const marker = src.indexOf('data-vton-history-estimated="true"');
    assert.ok(marker > 0);
    const historyBlock = src.slice(Math.max(0, marker - 700), marker + 80);
    assert.match(historyBlock, /!isDemoAccount &&/);
    assert.doesNotMatch(historyBlock, /!isShowingSampleModel/);
  });

  it('NewAcquisitionWizard surfaces VISION_QUOTA_EXCEEDED without mangling copy', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/NewAcquisitionWizard.jsx'),
      'utf8'
    );
    const matches = src.match(/isVisionQuotaExceededError\(err\)/g) || [];
    assert.equal(matches.length, 3);
  });

  it('ProSubscriptionModal reloads quota when AI_QUOTA_UPDATED_EVENT fires', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/ProSubscriptionModal.tsx'),
      'utf8'
    );
    assert.match(src, /AI_QUOTA_UPDATED_EVENT/);
    assert.match(src, /addEventListener\(AI_QUOTA_UPDATED_EVENT, handleQuotaUpdated\)/);
    assert.match(src, /removeEventListener\(AI_QUOTA_UPDATED_EVENT, handleQuotaUpdated\)/);
  });

  it('api client waits 125 s for /garments/vision-analyze, leaves other paths unchanged, and does not retry 429', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'src/utils/api.ts'), 'utf8');
    assert.match(src, /'\/garments\/vision-analyze'/);
    assert.doesNotMatch(src, /VISION_QUOTA_EXCEEDED[\s\S]{0,120}retry/);

    const match = src.match(/const defaultTimeoutMs =[\s\S]*?: 15_000;/);
    assert.ok(match, 'Expected defaultTimeoutMs expression in src/utils/api.ts');
    const resolveTimeout = (normalizedPath: string) =>
      runInNewContext(`${match[0]}\ndefaultTimeoutMs;`, {
        normalizedPath,
        SERVER_ONLY_LOOKUP_PATHS: new Set(['/garments/web-lookup', '/garments/tag-inspect']),
      }) as number;

    assert.equal(resolveTimeout('/garments/vision-analyze'), 125_000);
    assert.equal(resolveTimeout('/garments/outfit-ingest'), 125_000);
    assert.equal(resolveTimeout('/garments/order-ingest'), 125_000);
    assert.equal(resolveTimeout('/vton/synthesize'), 120_000);
    assert.equal(resolveTimeout('/auth/onboarding/analyze-photo'), 45_000);
    assert.equal(resolveTimeout('/shopping/analyze'), 45_000);
    assert.equal(resolveTimeout('/garments/web-lookup'), 45_000);
    assert.equal(resolveTimeout('/garments'), 15_000);
  });
});

describe('registration allowance', () => {
  it('uses only complete, available Free balances and counts analyses in both languages', () => {
    const startAllowance = { total: 40, used: 13, remaining: 27 };
    const free = { tier: 'free', startAllowance };
    assert.match(formatVisionStartAllowance(free, 'ko'), /40회.*27회 남음/);
    assert.match(formatVisionStartAllowance(free, 'en'), /40.*analyses.*27 left/);
    assert.match(formatVisionStartAllowance({
      tier: 'free', startAllowance: { total: 10, used: 9, remaining: 1 },
    }, 'en'), /10.*1 left/);
    assert.match(formatVisionStartAllowance({
      tier: 'free', startAllowance: { total: 1, used: 0, remaining: 1 },
    }, 'en'), /first registration analysis.*1 left/);
    for (const unavailable of [
      undefined, null, {}, { tier: 'free', startAllowance: null },
      { ...free, _fromOfflineCache: true },
      { ...free, tier: 'pro' }, { ...free, tier: 'demo' }, { ...free, isAdmin: true },
      { ...free, startAllowance: { total: 40, used: 40, remaining: 0 } },
      { ...free, startAllowance: { ...startAllowance, remaining: 42 } },
      { ...free, startAllowance: { ...startAllowance, remaining: NaN } },
    ]) {
      assert.equal(formatVisionStartAllowance(unavailable, 'ko'), '');
    }
  });

  it('shows only the newest answer of the server, however the updates cross, and stops on close', async () => {
    const src = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/components/common/VisionStartAllowanceNotice.tsx'),
      'utf8'
    );
    const effect = src.slice(src.indexOf('useEffect(() =>'), src.indexOf('  if (snapshot?.'));
    const events = new EventTarget();
    const timers: (() => void)[] = [];
    const snapshots: { quota: unknown }[] = [];
    const reads: ((quota: unknown) => void)[] = [];
    const quota = (used: number) => ({ tier: 'free', startAllowance: { total: 40, used, remaining: 40 - used } });
    const settleReads = () => new Promise((resolve) => setImmediate(resolve));
    const cleanup = runInNewContext(stripTypeScriptTypes(effect), {
      useEffect: (setup: () => () => void) => setup(),
      window: {
        addEventListener: events.addEventListener.bind(events),
        removeEventListener: events.removeEventListener.bind(events),
        setTimeout: (run: () => void) => timers.push(run),
        clearTimeout: () => { timers.length = 0; },
      },
      AbortController,
      GUEST_DEVICE_OWNER_ID: 'guest',
      AI_QUOTA_UPDATED_EVENT,
      batchRunning: false,
      memberId: '123',
      getCurrentDeviceMemberId: () => '123',
      setSnapshot: (snapshot: { quota: unknown }) => snapshots.push(snapshot),
      apiFetch: (url: string) => {
        assert.equal(url, '/auth/quota');
        return new Promise((resolve) => reads.push(resolve));
      },
    });
    const update = (detail?: unknown) => events.dispatchEvent(new CustomEvent(AI_QUOTA_UPDATED_EVENT, { detail }));
    reads[0](quota(0));
    await settleReads();
    // Answers arrive as 38 left, then an older 39 left, then an update without numbers: one new read.
    update(quota(2));
    update(quota(1));
    update();
    assert.equal(timers.length, 1);
    assert.equal(snapshots.length, 1);
    timers.pop()!();
    update(quota(2));
    timers.pop()!();
    reads[2](quota(2));
    await settleReads();
    reads[1](quota(1));
    await settleReads();
    assert.deepEqual(snapshots.map((s) => (s.quota as ReturnType<typeof quota>).startAllowance.remaining), [40, 38]);
    cleanup();
    update(quota(3));
    assert.equal(timers.length, 0);
    assert.equal(reads.length, 3);
  });

  it('marks both single add requests and each batch row, leaving shop checks unmarked', () => {
    const read = (file: string) => fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/components', file), 'utf8'
    );
    for (const [file, count] of [
      ['AddGarmentModal.jsx', 2], ['BatchGarmentUploadSheet.tsx', 1],
    ] as const) {
      const src = read(file);
      const requests = src.split("'/garments/vision-analyze'").slice(1);
      assert.equal(requests.length, count);
      for (const request of requests) {
        assert.match(request.split('}),')[0], /purpose: 'register'/);
        assert.match(request, /emitAiQuotaUpdated\(\w+\?\.quota\)/);
      }
      assert.match(src, /<VisionStartAllowanceNotice/);
    }
    assert.doesNotMatch(read('StoreQuickCheckModal.tsx'), /purpose: 'register'/);
  });
});
