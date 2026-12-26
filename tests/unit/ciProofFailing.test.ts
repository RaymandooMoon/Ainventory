import assert from 'node:assert/strict';
import { test } from 'node:test';

test('temporary: this unit test fails on purpose, to see that nothing is deployed then', () => {
  assert.equal(1, 2);
});
