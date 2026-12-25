// [UPM-HQ-04] VITE_HQ_CHARM flag keeps /hq on the connect page by default
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resolveHqView } from '../../src/hq/hqView.ts';

describe('resolveHqView', () => {
  it('keeps /connect when the Charm flag is off, whatever the URL asks for', () => {
    assert.equal(resolveHqView('?view=charm', undefined), 'connect');
    assert.equal(resolveHqView('?view=charm', '0'), 'connect');
    assert.equal(resolveHqView('?view=charm', 'true'), 'connect');
  });

  it('opens the Charm view only with the flag on and ?view=charm', () => {
    assert.equal(resolveHqView('?view=charm', '1'), 'charm');
    assert.equal(resolveHqView('', '1'), 'connect');
    assert.equal(resolveHqView('?view=office', '1'), 'connect');
  });

  it('opens the public demo view without any build flag', () => {
    assert.equal(resolveHqView('?view=demo', undefined), 'demo');
    assert.equal(resolveHqView('?view=demo', '0'), 'demo');
    assert.equal(resolveHqView('?view=demo&lang=ko', ''), 'demo');
    assert.equal(resolveHqView('?view=demo', '1'), 'demo');
  });
});
