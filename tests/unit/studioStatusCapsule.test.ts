import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  formatStudioStatusMessage,
  isStudioKeyActionableReason,
  resolveStudioStatusCapsule,
  shouldShowStudioAngleDock,
} from '../../src/services/studioStatusCapsule.ts';

describe('Studio status capsule (DESIGN.md v3 calm AI model fitting copy)', () => {
  it('explains the sample flat lay without offering generation or retry', () => {
    const reason = 'sample_first_outfit_only';
    assert.equal(formatStudioStatusMessage(reason, 'ko'),
      '샘플에서는 첫 코디만 AI 사진으로 볼 수 있어요. 다른 코디는 옷 배치로 보여드려요.');
    assert.deepEqual(resolveStudioStatusCapsule(reason, 'en'), {
      message: 'In the sample, only the first outfit has an AI photo. Other outfits show as a flat lay.',
      action: null,
      actionLabel: '',
      offerSample: false,
    });
  });

  it('frames a missing key as a studio feature with the activate CTA', () => {
    const spec = resolveStudioStatusCapsule('gemini_api_key_not_configured', 'ko');
    assert.equal(spec.message, 'AI 모델 피팅이 꺼져 있어요');
    assert.equal(spec.action, 'activate');
    assert.equal(spec.actionLabel, 'AI 모델 피팅 활성화');
    assert.equal(spec.offerSample, true);
  });

  it('routes every key/permission/billing reason to activation, transient ones to retry', () => {
    for (const reason of [
      'gemini_invalid_api_key',
      'gemini_leaked_key',
      'gemini_billing_required',
      'gemini_http_401',
      'gemini_http_403',
    ]) {
      assert.equal(isStudioKeyActionableReason(reason), true, reason);
      assert.equal(resolveStudioStatusCapsule(reason).action, 'activate', reason);
    }
    for (const reason of [
      'backend_unavailable',
      'gemini_http_429',
      'gemini_empty_image_SAFETY',
      'gemini_unavailable',
    ]) {
      assert.equal(isStudioKeyActionableReason(reason), false, reason);
      const spec = resolveStudioStatusCapsule(reason, 'ko');
      assert.equal(spec.action, 'retry', reason);
      assert.equal(spec.actionLabel, '다시 입혀보기');
    }
  });

  it('never leaks raw reason codes or internal jargon into visible copy', () => {
    const reasons = [
      'gemini_api_key_not_configured',
      'gemini_invalid_api_key',
      'gemini_billing_required',
      'gemini_http_429',
      'gemini_empty_image_SAFETY',
      'gemini_unknown_failure',
      undefined,
    ];
    for (const reason of reasons) {
      for (const lang of ['ko', 'en'] as const) {
        const msg = formatStudioStatusMessage(reason, lang);
        assert.ok(msg.length > 0);
        assert.doesNotMatch(msg, /gemini_|\[|API 키|크레딧|누끼|V\d/i, `${String(reason)}/${lang}`);
      }
    }
  });

  it('asks for a garment without CTA or sample offer on empty outfits', () => {
    const spec = resolveStudioStatusCapsule('empty_outfit', 'ko');
    assert.equal(spec.message, '옷을 하나 이상 골라 주세요');
    assert.equal(spec.action, null);
    assert.equal(spec.offerSample, false);
  });

  it('localizes to English when requested', () => {
    const spec = resolveStudioStatusCapsule('gemini_api_key_not_configured', 'en');
    assert.equal(spec.actionLabel, 'Enable AI model fitting');
  });

  it('surfaces calm non-retry messages for quota limit and premium 360 gating', () => {
    const quotaKo = resolveStudioStatusCapsule('daily_vton_quota_exceeded', 'ko');
    assert.equal(quotaKo.action, null);
    assert.equal(quotaKo.offerSample, false);
    assert.match(quotaKo.message, /한도/);

    const quotaEn = resolveStudioStatusCapsule('daily_vton_quota_exceeded', 'en');
    assert.equal(quotaEn.action, null);
    assert.match(quotaEn.message, /limit/i);

    const premKo = resolveStudioStatusCapsule('premium_required_360', 'ko');
    assert.equal(premKo.action, null);
    assert.match(premKo.message, /360°/);
  });

  it('maps 429 DAILY_VTON_QUOTA_EXCEEDED to fatal daily_vton_quota_exceeded in geminiSynthesisFlight without retries or rescue', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const flightSrc = fs.readFileSync(
      path.join(repoRoot, 'src/services/vton2d/geminiSynthesisFlight.ts'),
      'utf8'
    );
    assert.match(
      flightSrc,
      /export function isFatalGeminiSynthesisReason[\s\S]*?reason === 'daily_vton_quota_exceeded'/
    );
    assert.match(
      flightSrc,
      /export function isDailyVtonQuotaExceededError[\s\S]*?Number\(candidate\.status\) !== 429[\s\S]*?code === 'DAILY_VTON_QUOTA_EXCEEDED'/
    );
    assert.match(
      flightSrc,
      /isDailyVtonQuotaExceededError\(serverErr\)\s*\?\s*'daily_vton_quota_exceeded'/
    );
    assert.match(
      flightSrc,
      /isDailyVtonQuotaExceededError\(err\)\s*\?\s*'daily_vton_quota_exceeded'/
    );
    assert.match(flightSrc, /const isFatalReason = isFatalGeminiSynthesisReason;/);
    assert.match(flightSrc, /if \(isFatalReason\(lastFailureReason\)\) \{\s*break;\s*\}/);
  });
});

describe('Contextual 3D angle dock visibility', () => {
  it('hides the dock in the 2D flat-lay lookbook', () => {
    assert.equal(
      shouldShowStudioAngleDock({
        stageMode: 'flatlay',
        hasAiImage: true,
        aiLoading: false,
        demoShowcaseActive: false,
      }),
      false
    );
    assert.equal(
      shouldShowStudioAngleDock({
        stageMode: 'ai-vton',
        hasAiImage: false,
        aiLoading: false,
        demoShowcaseActive: false,
      }),
      false
    );
  });

  it('shows the dock only for a rendered, rendering, or sample AI model view', () => {
    const base = { stageMode: 'ai-vton', hasAiImage: false, aiLoading: false, demoShowcaseActive: false };
    assert.equal(shouldShowStudioAngleDock({ ...base, hasAiImage: true }), true);
    assert.equal(shouldShowStudioAngleDock({ ...base, aiLoading: true }), true);
    assert.equal(shouldShowStudioAngleDock({ ...base, demoShowcaseActive: true }), true);
  });
});
