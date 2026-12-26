import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY,
  QUOTA_WINDOW_MS,
} from '../../server/aiQuotaService.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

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
