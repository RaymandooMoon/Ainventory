import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { requestVtonViaAsyncQueue } from '../../src/services/vton2d/asyncJobQueue.ts';
import { vtonQuotaNotice } from '../../src/utils/vtonQuotaNotice.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function stubJobResponse(job: Record<string, unknown>) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: true, job }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
}

describe('requestVtonViaAsyncQueue quota fields on completed jobs', () => {
  it('carries quotaCharged and quotaRefunded from the job row when result omits them', async () => {
    stubJobResponse({
      id: 'vton_no_pic_refunded',
      userId: 1,
      status: 'completed',
      progressPct: 100,
      stageLabel: '피팅 이미지를 만들지 못해 AI 횟수를 자동 환불했어요',
      quotaUnits: 1,
      quotaCharged: true,
      quotaRefunded: true,
      result: {
        ok: true,
        provider: 'flatlay-fallback',
        geminiUsed: false,
        compositeImageUrl: null,
      },
    });

    const res = (await requestVtonViaAsyncQueue({}, { preferAsync: true, lang: 'ko' })) as Record<
      string,
      unknown
    >;
    assert.equal(res.quotaCharged, true);
    assert.equal(res.quotaRefunded, true);
    assert.equal(vtonQuotaNotice(res, 'ko'), '이번 시도는 횟수에서 빼지 않았어요.');
  });

  it('carries quotaRefundSkippedReason when daily refund cap prevented refund', async () => {
    stubJobResponse({
      id: 'vton_no_pic_capped',
      userId: 1,
      status: 'completed',
      progressPct: 100,
      stageLabel: '피팅 이미지를 만들지 못해 기본 착장으로 전환했어요',
      quotaUnits: 1,
      quotaCharged: true,
      quotaRefunded: false,
      quotaRefundSkippedReason: 'daily_refund_limit_exceeded',
      result: {
        ok: true,
        provider: 'flatlay-fallback',
        geminiUsed: false,
        compositeImageUrl: null,
      },
    });

    const res = (await requestVtonViaAsyncQueue({}, { preferAsync: true, lang: 'ko' })) as Record<
      string,
      unknown
    >;
    assert.equal(res.quotaCharged, true);
    assert.equal(res.quotaRefunded, false);
    assert.equal(res.quotaRefundSkippedReason, 'daily_refund_limit_exceeded');
    assert.equal(
      vtonQuotaNotice(res, 'ko'),
      '최근 24시간 돌려드릴 수 있는 횟수를 다 써서 이번 시도는 횟수에 포함됐어요.'
    );
  });

  it('prefers real quota fields on result for a late cache hit', async () => {
    stubJobResponse({
      id: 'vton_late_cache_refunded',
      userId: 1,
      status: 'completed',
      progressPct: 100,
      stageLabel: '가상 피팅이 완료되었어요',
      quotaUnits: 1,
      quotaCharged: true,
      quotaRefunded: false,
      result: {
        ok: true,
        cached: true,
        provider: 'gemini-vton',
        geminiUsed: true,
        compositeImageUrl: 'data:image/png;base64,AA==',
        quotaCharged: false,
        quotaRefunded: true,
      },
    });

    const refundedHit = (await requestVtonViaAsyncQueue(
      {},
      { preferAsync: true, lang: 'ko' }
    )) as Record<string, unknown>;
    assert.equal(refundedHit.quotaCharged, false);
    assert.equal(refundedHit.quotaRefunded, true);
    assert.equal(vtonQuotaNotice(refundedHit, 'ko'), '');

    stubJobResponse({
      id: 'vton_late_cache_unrefunded',
      userId: 1,
      status: 'completed',
      progressPct: 100,
      stageLabel: '가상 피팅이 완료되었어요',
      quotaUnits: 1,
      quotaCharged: false,
      quotaRefunded: true,
      result: {
        ok: true,
        cached: true,
        provider: 'gemini-vton',
        geminiUsed: true,
        compositeImageUrl: 'data:image/png;base64,AA==',
        quotaCharged: true,
        quotaRefunded: false,
      },
    });

    const chargedHit = (await requestVtonViaAsyncQueue(
      {},
      { preferAsync: true, lang: 'ko' }
    )) as Record<string, unknown>;
    assert.equal(chargedHit.quotaCharged, true);
    assert.equal(chargedHit.quotaRefunded, false);
    assert.equal(vtonQuotaNotice(chargedHit, 'ko'), '이번 시도는 횟수에 포함됐어요.');
  });
});
