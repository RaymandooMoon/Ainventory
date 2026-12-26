// [UPM-HQ-01] Account screen: typed word, requests and copy
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT_COPY, isDeleteWord } from '../../src/hq/account/accountCopy.ts';
import { accountExportUrl, deleteHqAccount, loadHqAccount, signInAgainUrl } from '../../src/hq/account/hqAccountApi.ts';

const answer = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test('only the exact word of the shown language arms the button', () => {
  assert.deepEqual(['삭제', ' 삭제 ', '삭', '삭제하기', 'DELETE', ''].map((w) => isDeleteWord(w, 'ko')), [true, true, false, false, false, false]);
  assert.deepEqual(['DELETE', 'delete', '삭제', ''].map((w) => isDeleteWord(w, 'en')), [true, false, false, false]);
  for (const lang of ['ko', 'en'] as const) assert.ok(ACCOUNT_COPY[lang].typeLabel.includes(ACCOUNT_COPY[lang].word));
});

test('a deletion is reported only when the server said so', async () => {
  const sent: Array<[string, RequestInit]> = [];
  const ok = (async (url: string, init: RequestInit) => {
    sent.push([url, init]);
    return new Response('{"ok":true,"deletedWorkspaces":1}', { status: 200 });
  }) as unknown as typeof fetch;
  assert.equal(await deleteHqAccount('usr_1', ok), 'deleted');
  assert.equal(sent[0][0], '/api/hq/v1/account');
  assert.equal(sent[0][1].method, 'DELETE');
  assert.equal((sent[0][1].headers as Record<string, string>)['x-hq-request'], '1');
  assert.equal(sent[0][1].body, '{"confirm":"DELETE","accountId":"usr_1"}');
  assert.equal(await deleteHqAccount('usr_1', answer(403)), 'sign-in-again');
  assert.equal(await deleteHqAccount('usr_1', answer(409)), 'account-changed');
  for (const body of [{}, null, { ok: false, deletedWorkspaces: 1 }, { ok: true }]) assert.equal(await deleteHqAccount('usr_1', answer(200, body)), 'failed');
  for (const text of ['', '<html></html>']) assert.equal(await deleteHqAccount('usr_1', (async () => new Response(text)) as unknown as typeof fetch), 'failed');
  assert.equal(await deleteHqAccount('usr_1', answer(500)), 'failed');
  assert.equal(await deleteHqAccount('usr_1', (async () => { throw new Error('offline'); }) as unknown as typeof fetch), 'failed');
});

test('the screen shows the account of the session, or says why it cannot', async () => {
  const counts = { workspaces: 1, agents: 2, workLog: 3, keys: 1, connectors: 0, otherWorkspaces: 0 };
  const state = await loadHqAccount(answer(200, { user: { id: 'usr_1', email: 'a@example.com', displayName: null, provider: 'github' }, counts, freshSignIn: false }));
  assert.deepEqual(state, { kind: 'ready', id: 'usr_1', email: 'a@example.com', name: null, provider: 'github', counts, freshSignIn: false });
  assert.equal((await loadHqAccount(answer(401))).kind, 'signed-out');
  assert.equal((await loadHqAccount(answer(500))).kind, 'error');
  assert.equal(accountExportUrl('usr_1'), '/api/hq/v1/account/export?account=usr_1');
  assert.equal(signInAgainUrl('github'), '/api/hq/v1/auth/github/start?next=delete');
});
