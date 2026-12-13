// [UPM-OPS-06] Regression tests for /dev portrait 404 guard, fail-closed brain polling suppression, and /hq sign-in copy
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasPortraitAsset } from '../../src/dev-hq/officeStageAssets.ts';
import { shouldDisableAutoBrainPolling } from '../../src/dev-hq/exec-slice/execBrainGuard.ts';
import { HQ_COPY } from '../../src/hq/hqCopy.ts';

describe('/dev executive suite & /hq regression guards', () => {
  it('recognizes only the 16 real portrait assets so brand/system labels do not trigger 404 image requests', () => {
    assert.equal(hasPortraitAsset('Anchor'), true);
    assert.equal(hasPortraitAsset('Mirror'), true);
    assert.equal(hasPortraitAsset('Forge'), true);
    assert.equal(hasPortraitAsset('Pulse'), true);
    assert.equal(hasPortraitAsset('iNVTRY'), false);
    assert.equal(hasPortraitAsset('System'), false);
    assert.equal(hasPortraitAsset(''), false);
  });

  it('halts automatic /think polling when production bridge is fail-closed or unauthorized, while keeping transient errors retryable', () => {
    assert.equal(shouldDisableAutoBrainPolling(503, 'OFFICE_PLATFORM_KEYS_NOT_CONFIGURED'), true);
    assert.equal(shouldDisableAutoBrainPolling(503, 'GEMINI_API_KEY_MISSING'), true);
    assert.equal(shouldDisableAutoBrainPolling(401, undefined), true);
    assert.equal(shouldDisableAutoBrainPolling(403, undefined), true);
    assert.equal(shouldDisableAutoBrainPolling(429, 'BRAIN_RATE_LIMITED'), false);
    assert.equal(shouldDisableAutoBrainPolling(502, 'UPSTREAM_ERROR'), false);
    assert.equal(shouldDisableAutoBrainPolling(500, undefined), false);
  });

  it('provides bilingual Google sign-in button copy for /hq signed-out users', () => {
    assert.ok(HQ_COPY.ko.signInGoogle.length > 0);
    assert.ok(HQ_COPY.en.signInGoogle.length > 0);
  });
});
