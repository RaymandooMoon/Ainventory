// The demo label scan opens only for a short test window, then closes by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_VISION_SCAN_OPEN_UNTIL, isDemoVisionScanOpen } from '../../server/rbac.js';

test('demo label scan window closes at its fixed moment', () => {
  const until = Date.parse(DEMO_VISION_SCAN_OPEN_UNTIL);
  assert.equal(isDemoVisionScanOpen(until - 60_000), true);
  assert.equal(isDemoVisionScanOpen(until), false);
  assert.equal(isDemoVisionScanOpen(until + 60_000), false);
  assert.ok(until - Date.parse('2026-12-22T08:00:00Z') <= 3 * 60 * 60 * 1000, 'window stays short');
});
