import { test } from 'node:test';
import assert from 'node:assert/strict';
import { depsChanged } from '../../src/hooks/useResetOnChange.ts';

test('depsChanged: identical values are unchanged', () => {
  const obj = {};
  assert.equal(depsChanged([1, 'a', obj, null], [1, 'a', obj, null]), false);
});

test('depsChanged: value, identity, or length changes are detected', () => {
  assert.equal(depsChanged([1], [2]), true);
  assert.equal(depsChanged([{}], [{}]), true);
  assert.equal(depsChanged([1], [1, 2]), true);
});

test('depsChanged: NaN equals NaN, +0 differs from -0 (Object.is semantics)', () => {
  assert.equal(depsChanged([Number.NaN], [Number.NaN]), false);
  assert.equal(depsChanged([0], [-0]), true);
});
