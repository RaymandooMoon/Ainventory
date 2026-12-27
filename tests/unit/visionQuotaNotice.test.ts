import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  AI_QUOTA_UPDATED_EVENT,
  ANALYSIS_IN_PROGRESS_CODE,
  VISION_QUOTA_EXCEEDED_CODE,
  emitAiQuotaUpdated,
  getVisionQuotaExceededMessage,
  isAnalysisInProgressError,
  isVisionQuotaExceededError,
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

    assert.match(labelBody, /emitAiQuotaUpdated\(\);/);
    assert.match(labelBody, /if \(isVisionQuotaExceededError\(err\)\)/);
    assert.match(labelBody, /if \(frontPreview\) \{[\s\S]*?setAnalysisNote\(quotaMsg\);[\s\S]*?\} else \{[\s\S]*?showToast\?\.\(quotaMsg\);/);

    assert.match(flowBody, /emitAiQuotaUpdated\(\);/);
    assert.match(flowBody, /if \(isVisionQuotaExceededError\(err\)\) \{[\s\S]*?emitAiQuotaUpdated\(\);[\s\S]*?setAnalysisNote\(getVisionQuotaExceededMessage\(err, lang\)\);[\s\S]*?return;/);
  });

  it('BatchGarmentUploadSheet shows quota notice once, skips remaining rows, hides retry, and refreshes quota', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/BatchGarmentUploadSheet.tsx'),
      'utf8'
    );
    assert.match(src, /let quotaSkipped = visionQuotaExceededRef\.current;/);
    assert.match(src, /if \(!quotaSkipped\) \{[\s\S]*?\/garments\/vision-analyze/);
    assert.match(src, /if \(isAnalysisInProgressError\(err\)\) \{[\s\S]*?return;[\s\S]*?\}/);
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
        isAnalysisInProgressError,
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

  it('BatchGarmentUploadSheet ignores late 429 from an earlier run and ignores 409 ANALYSIS_IN_PROGRESS', async () => {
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
    let items = [rows.createEmptyBatchRow({ id: 'r1', fileName: '1.jpg', preparingLabel: 'p' })];
    let rejectOld!: (err: unknown) => void;
    let apiMode: 'late429' | 'inProgress' = 'late429';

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
        isAnalysisInProgressError,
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
        apiFetch: () =>
          apiMode === 'late429'
            ? new Promise((_resolve, reject) => {
                rejectOld = reject;
              })
            : Promise.reject(
                Object.assign(new Error('running'), {
                  status: 409,
                  data: { code: ANALYSIS_IN_PROGRESS_CODE },
                })
              ),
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
    assert.equal(items[0].status, 'processing');
    assert.equal(quotaRef.current, false);
    assert.equal(notice, '');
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

  it('api client does not retry 429 or fall back offline on /garments/vision-analyze', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'src/utils/api.ts'), 'utf8');
    assert.match(src, /'\/garments\/vision-analyze'/);
    assert.doesNotMatch(src, /VISION_QUOTA_EXCEEDED[\s\S]{0,120}retry/);
  });
});
