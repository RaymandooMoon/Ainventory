import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BILLING_PLANS } from '../../server/billingService.js';
import {
  MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY,
  QUOTA_WINDOW_MS,
} from '../../server/aiQuotaService.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('Free plan garment scans', () => {
  it('describes the registration exception in both languages only when enabled', () => {
    const previous = process.env.FREE_VISION_START_ALLOWANCE;
    try {
      for (const total of [40, 10, 0]) {
        if (total === 40) delete process.env.FREE_VISION_START_ALLOWANCE;
        else process.env.FREE_VISION_START_ALLOWANCE = String(total);
        const plan = BILLING_PLANS.free;
        assert.ok(plan.featuresKo.includes(plan.visionLimitLabelKo));
        assert.ok(plan.featuresEn.includes(plan.visionLimitLabelEn));
        assert.match(plan.visionLimitLabelKo, /24시간/);
        assert.match(plan.visionLimitLabelEn, /24 hours/);
        if (total > 0) {
          assert.ok(plan.visionLimitLabelKo.includes(`옷 등록 시 첫 ${total}회`));
          assert.ok(plan.visionLimitLabelEn.includes(`first ${total} scans to add clothes`));
        } else {
          assert.doesNotMatch(plan.visionLimitLabelKo, /첫/);
          assert.doesNotMatch(plan.visionLimitLabelEn, /first/);
        }
      }
    } finally {
      if (previous === undefined) delete process.env.FREE_VISION_START_ALLOWANCE;
      else process.env.FREE_VISION_START_ALLOWANCE = previous;
    }
  });
});

describe('ProSubscriptionModal AI refund disclosure', () => {
  it('states the exact server refund limit of 3 per 24 hours in Korean and English', () => {
    assert.equal(MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY, 3);
    assert.equal(QUOTA_WINDOW_MS, 24 * 60 * 60 * 1000);

    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ProSubscriptionModal.tsx'),
      'utf8'
    );

    assert.equal(src.includes('생성 실패 시 AI 횟수는 자동 환불돼요.'), false);
    assert.equal(src.includes('Failed generations are refunded to your quota right away.'), false);

    assert.ok(
      src.includes(
        'AI 피팅 생성에 실패하거나 이미지가 나오지 않으면 24시간 동안 최대 3회까지 횟수를 자동 환불해요. 호출 전에 거절된 요청은 이 한도에 포함되지 않고 환불돼요.'
      )
    );
    assert.ok(
      src.includes(
        'Failed or empty AI try-ons are automatically refunded up to 3 times per 24 hours. Requests refused before processing are refunded without counting toward this limit.'
      )
    );
  });
});
