import test from 'node:test';
import assert from 'node:assert/strict';
import { currentPublicStatus, copyFeedback } from '../../src/dev-hq/exec-slice/drawerFeedback.ts';

test('only the current tenant can supply the public preview', () => {
  const previous = { tenantId: 'aa', brandName: 'A', activeAgents: 3 };
  assert.equal(currentPublicStatus('bb', previous), null);
  assert.equal(currentPublicStatus('bb', null), null);
  const current = { ...previous, tenantId: 'bb', brandName: 'B', activeAgents: 0 };
  assert.equal(currentPublicStatus('bb', current), current);
});

test('copy feedback waits for the clipboard to finish', async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  let label = '';
  const result = copyFeedback('sample', {
    writeText(text) { assert.equal(text, 'sample'); return pending; },
  }).then(value => { label = value; });
  await Promise.resolve();
  assert.equal(label, '');
  finish();
  await result;
  assert.equal(label, '✓ 복사됨 / Copied');
});

test('unavailable, denied and throwing clipboards report failure', async () => {
  const failure = '복사 실패 / Copy failed';
  assert.equal(await copyFeedback('sample', null), failure);
  assert.equal(await copyFeedback('sample', { writeText: async () => { throw new Error(); } }), failure);
  assert.equal(await copyFeedback('sample', { writeText: () => { throw new Error(); } }), failure);
});
