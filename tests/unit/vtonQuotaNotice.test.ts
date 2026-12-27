import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractVtonQuotaFields,
  vtonQuotaFieldsOfFailure,
  vtonQuotaNotice,
} from '../../src/utils/vtonQuotaNotice.ts';

const KO_REFUNDED = '이번 시도는 횟수에서 빼지 않았어요.';
const EN_REFUNDED = 'This try was not counted.';
const KO_CAP = '최근 24시간 돌려드릴 수 있는 횟수를 다 써서 이번 시도는 횟수에 포함됐어요.';
const EN_CAP = 'The limit for returned tries in the last 24 hours is used up, so this try was counted.';
const KO_COUNTED = '이번 시도는 횟수에 포함됐어요.';
const EN_COUNTED = 'This try was counted.';

describe('vtonQuotaFieldsOfFailure', () => {
  it('says that nobody knows only when the answer never came', () => {
    const timeout = Object.assign(new Error('timeout'), { isTimeout: true });
    const cut = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const broken = new TypeError('Failed to fetch');
    const gateway = Object.assign(new Error('gateway'), { status: 502, isBackendUnavailable: true });
    for (const err of [timeout, cut, broken, gateway]) {
      const fields = vtonQuotaFieldsOfFailure(err);
      assert.deepEqual(fields, { quotaUnknown: true });
      assert.match(vtonQuotaNotice(fields, 'ko'), /알 수 없어요/);
      assert.match(vtonQuotaNotice(fields, 'en'), /not known whether/);
    }
    const answered = Object.assign(new Error('failed'), { status: 502, data: { quotaRefunded: true } });
    assert.deepEqual(vtonQuotaFieldsOfFailure(answered), { quotaRefunded: true });
    const notSent = { status: 0, isBackendUnavailable: true };
    const closed = { status: 503, isBackendUnavailable: true, data: { error: 'closed' } };
    for (const fields of [notSent, closed, { status: 400 }]) {
      assert.deepEqual(vtonQuotaFieldsOfFailure(Object.assign(new Error('x'), fields)), {});
    }
  });
});

describe('vtonQuotaNotice', () => {
  it('returns empty string when quotaRefunded is missing or non-boolean', () => {
    const emptyCases: unknown[] = [
      null,
      undefined,
      '',
      'failed',
      0,
      {},
      { quotaRefunded: undefined },
      { quotaRefunded: null },
      { quotaRefunded: 'true' },
      { quotaRefunded: 1 },
      { data: null },
      { data: {} },
      { data: { quotaRefundSkippedReason: 'daily_refund_limit_exceeded' } },
      Object.assign(new Error('request failed'), { status: 500, data: {} }),
    ];

    for (const payload of emptyCases) {
      assert.equal(vtonQuotaNotice(payload, 'ko'), '');
      assert.equal(vtonQuotaNotice(payload, 'en'), '');
      assert.deepEqual(extractVtonQuotaFields(payload), {});
    }
  });

  it('returns the refunded notice in Korean and English', () => {
    assert.equal(vtonQuotaNotice({ quotaRefunded: true }), KO_REFUNDED);
    assert.equal(vtonQuotaNotice({ quotaRefunded: true }, 'ko'), KO_REFUNDED);
    assert.equal(vtonQuotaNotice({ quotaRefunded: true }, 'en'), EN_REFUNDED);
    assert.equal(
      vtonQuotaNotice(
        { quotaRefunded: true, quotaRefundSkippedReason: 'daily_refund_limit_exceeded' },
        'ko'
      ),
      KO_REFUNDED
    );
    assert.equal(
      vtonQuotaNotice(
        { quotaRefunded: true, quotaRefundSkippedReason: 'daily_refund_limit_exceeded' },
        'en'
      ),
      EN_REFUNDED
    );
  });

  it('returns the daily refund cap notice in Korean and English', () => {
    const payload = {
      quotaRefunded: false,
      quotaRefundSkippedReason: 'daily_refund_limit_exceeded',
    };
    assert.equal(vtonQuotaNotice(payload), KO_CAP);
    assert.equal(vtonQuotaNotice(payload, 'ko'), KO_CAP);
    assert.equal(vtonQuotaNotice(payload, 'en'), EN_CAP);
  });

  it('returns the generic counted notice for any other non-refunded reason', () => {
    const reasons: unknown[] = [
      undefined,
      null,
      '',
      'refund_error',
      'already_refunded',
      'nothing_to_refund',
      'unknown_request',
    ];
    for (const reason of reasons) {
      const payload = { quotaRefunded: false, quotaRefundSkippedReason: reason };
      assert.equal(vtonQuotaNotice(payload, 'ko'), KO_COUNTED);
      assert.equal(vtonQuotaNotice(payload, 'en'), EN_COUNTED);
    }
  });

  it('reads quota fields from ApiError-like objects with data', () => {
    const refundedErr = Object.assign(new Error('failed'), {
      name: 'ApiError',
      status: 500,
      data: { quotaRefunded: true },
    });
    assert.equal(vtonQuotaNotice(refundedErr, 'ko'), KO_REFUNDED);
    assert.equal(vtonQuotaNotice(refundedErr, 'en'), EN_REFUNDED);
    assert.deepEqual(extractVtonQuotaFields(refundedErr), { quotaRefunded: true });

    const capErr = {
      message: 'failed',
      data: {
        quotaRefunded: false,
        quotaRefundSkippedReason: 'daily_refund_limit_exceeded',
      },
    };
    assert.equal(vtonQuotaNotice(capErr, 'ko'), KO_CAP);
    assert.equal(vtonQuotaNotice(capErr, 'en'), EN_CAP);
    assert.deepEqual(extractVtonQuotaFields(capErr), {
      quotaRefunded: false,
      quotaRefundSkippedReason: 'daily_refund_limit_exceeded',
    });

    const otherErr = {
      message: 'failed',
      data: {
        quotaRefunded: false,
        quotaRefundSkippedReason: 'refund_error',
      },
    };
    assert.equal(vtonQuotaNotice(otherErr, 'ko'), KO_COUNTED);
    assert.equal(vtonQuotaNotice(otherErr, 'en'), EN_COUNTED);
  });

  it('returns empty string when quotaCharged is false and preserves notices when quotaCharged is true', () => {
    const unchargedCases: unknown[] = [
      { quotaCharged: false },
      { quotaCharged: false, quotaRefunded: false },
      { quotaCharged: false, quotaRefunded: true },
      {
        quotaCharged: false,
        quotaRefunded: false,
        quotaRefundSkippedReason: 'daily_refund_limit_exceeded',
      },
      { data: { quotaCharged: false, quotaRefunded: false } },
      { quotaCharged: false, data: { quotaRefunded: false } },
    ];
    for (const payload of unchargedCases) {
      assert.equal(vtonQuotaNotice(payload, 'ko'), '');
      assert.equal(vtonQuotaNotice(payload, 'en'), '');
      assert.deepEqual(extractVtonQuotaFields(payload), {});
    }

    assert.equal(vtonQuotaNotice({ quotaCharged: true, quotaRefunded: false }, 'ko'), KO_COUNTED);
    assert.equal(vtonQuotaNotice({ quotaCharged: true, quotaRefunded: false }, 'en'), EN_COUNTED);
    assert.equal(vtonQuotaNotice({ quotaCharged: true, quotaRefunded: true }, 'ko'), KO_REFUNDED);
    assert.equal(vtonQuotaNotice({ quotaCharged: true, quotaRefunded: true }, 'en'), EN_REFUNDED);
    assert.equal(
      vtonQuotaNotice(
        {
          quotaCharged: true,
          quotaRefunded: false,
          quotaRefundSkippedReason: 'daily_refund_limit_exceeded',
        },
        'ko'
      ),
      KO_CAP
    );
    assert.equal(
      vtonQuotaNotice(
        {
          quotaCharged: true,
          quotaRefunded: false,
          quotaRefundSkippedReason: 'daily_refund_limit_exceeded',
        },
        'en'
      ),
      EN_CAP
    );
  });
});
