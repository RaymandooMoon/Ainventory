import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveOpsAlertRecipient } from '../../server/opsAlertRecipient.js';

describe('resolveOpsAlertRecipient', () => {
  it('prefers HQ_OPS_ALERT_EMAIL over the existing notify addresses', () => {
    assert.equal(
      resolveOpsAlertRecipient({ HQ_OPS_ALERT_EMAIL: 'ops@example.com', NEWSLETTER_NOTIFY_EMAIL: 'news@example.com' }),
      'ops@example.com'
    );
  });
  it('falls back in order when unset or blank', () => {
    assert.equal(resolveOpsAlertRecipient({ HQ_OPS_ALERT_EMAIL: '  ', NEWSLETTER_NOTIFY_EMAIL: 'news@example.com' }), 'news@example.com');
    assert.equal(resolveOpsAlertRecipient({ CBT_FOUNDER_EMAIL: 'f@example.com', NOTIFY_TO_EMAIL: 'n@example.com' }), 'f@example.com');
    assert.equal(resolveOpsAlertRecipient({}), '');
  });
});
