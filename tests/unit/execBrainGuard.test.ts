import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  isCurrentKeyedRequest,
  isCurrentSingleFlightRequest,
  shouldDisableAutoBrainPolling,
  startKeyedRequest,
  startSingleFlightRequest,
} from '../../src/dev-hq/exec-slice/execBrainGuard.ts';

it('disables automatic brain polling only on non-retryable auth or missing-key failures', () => {
  assert.equal(shouldDisableAutoBrainPolling(401), true);
  assert.equal(shouldDisableAutoBrainPolling(403), true);
  assert.equal(shouldDisableAutoBrainPolling(503, 'GEMINI_API_KEY_MISSING'), true);
  assert.equal(shouldDisableAutoBrainPolling(429), false);
  assert.equal(shouldDisableAutoBrainPolling(503, 'TEMP_OUTAGE'), false);
});

it('tracks single-flight ownership across tenant switches and superseded sequences', () => {
  const seqRef = { current: 0 };
  const first = startSingleFlightRequest(1, seqRef);
  assert.equal(isCurrentSingleFlightRequest(first, 1, seqRef.current), true);

  const second = startSingleFlightRequest(1, seqRef);
  assert.equal(isCurrentSingleFlightRequest(first, 1, seqRef.current), false);
  assert.equal(isCurrentSingleFlightRequest(second, 1, seqRef.current), true);

  assert.equal(isCurrentSingleFlightRequest(second, 2, seqRef.current), false);
});

it('tracks per-agent brain updates independently and rejects stale responses after tenant switch', () => {
  const seqByAgent: Record<string, number> = {};
  const ctoFirst = startKeyedRequest(1, 'exec-cto', seqByAgent);
  const ceoFirst = startKeyedRequest(1, 'exec-ceo', seqByAgent);
  const ctoSecond = startKeyedRequest(1, 'exec-cto', seqByAgent);

  assert.equal(isCurrentKeyedRequest(ctoFirst, 1, seqByAgent), false);
  assert.equal(isCurrentKeyedRequest(ctoSecond, 1, seqByAgent), true);
  assert.equal(isCurrentKeyedRequest(ceoFirst, 1, seqByAgent), true);
  assert.equal(isCurrentKeyedRequest(ctoSecond, 2, seqByAgent), false);
  assert.equal(isCurrentKeyedRequest(ceoFirst, 2, seqByAgent), false);
});
