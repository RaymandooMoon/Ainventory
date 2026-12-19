import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { errorDataOf, errorMessageOf } from '../../src/utils/errorDetails.ts';

describe('errorDetails', () => {
  it('reads the message of Error-like values only', () => {
    assert.equal(errorMessageOf(new Error('boom')), 'boom');
    assert.equal(errorMessageOf({ message: 'plain' }), 'plain');
    assert.equal(errorMessageOf({ message: 42 }), undefined);
    assert.equal(errorMessageOf('text'), undefined);
    assert.equal(errorMessageOf(null), undefined);
  });

  it('reads the data payload when it is an object', () => {
    const err = Object.assign(new Error('conflict'), { data: { state: { iBalance: 3 } } });
    assert.deepEqual(errorDataOf(err), { state: { iBalance: 3 } });
    assert.equal(errorDataOf({ data: 'x' }), undefined);
    assert.equal(errorDataOf(undefined), undefined);
  });
});
