// [UPM-HQ-01] Account screen: typed word, requests and copy
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT_COPY, isDeleteWord } from '../../src/hq/account/accountCopy.ts';
import { accountExportUrl, confirmExportOwner, deleteHqAccount, fetchHqAccountExport, loadHqAccount, signInAgainUrl, unconfirmedDeletion } from '../../src/hq/account/hqAccountApi.ts';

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

test('the download hands over a file only when it is the data of the account on the screen', async () => {
  const data = {
    format: 'hq-account-export/v1',
    exportedAt: '2026-12-31T00:00:00.000Z',
    user: { id: 'usr_1' },
    workspaces: [],
    sharedOffices: [],
    sharedOfficesNote: 'note',
  };
  const asked: Array<[string, RequestInit]> = [];
  const ok = (async (url: string, init: RequestInit) => {
    asked.push([url, init]);
    return new Response(JSON.stringify(data));
  }) as unknown as typeof fetch;
  const ready = await fetchHqAccountExport('usr_1', ok);
  assert.equal(ready.kind, 'ready');
  assert.deepEqual(JSON.parse(await (ready as { file: Blob }).file.text()), data);
  assert.equal(asked[0][0], accountExportUrl('usr_1'));
  assert.ok(asked[0][1].signal);
  for (const [status, kind] of [[401, 'signed-out'], [409, 'account-changed'], [500, 'failed'], [429, 'failed']] as const) {
    assert.deepEqual(await fetchHqAccountExport('usr_1', answer(status)), { kind });
  }
  for (const key of Object.keys(data)) {
    const missing: Record<string, unknown> = { ...data };
    delete missing[key];
    assert.deepEqual(await fetchHqAccountExport('usr_1', answer(200, missing)), { kind: 'failed' }, `missing ${key}`);
  }
  for (const body of [
    null,
    {},
    { ...data, format: 'hq-account-export/v2' },
    { ...data, exportedAt: 123 },
    { ...data, user: [] },
    { ...data, user: { id: 'usr_2' } },
    { ...data, workspaces: {} },
    { ...data, sharedOffices: {} },
    { ...data, sharedOfficesNote: [] },
  ]) {
    assert.deepEqual(await fetchHqAccountExport('usr_1', answer(200, body)), { kind: 'failed' });
  }
  for (const text of ['', '<html></html>', JSON.stringify(data).slice(0, -3)]) {
    assert.deepEqual(await fetchHqAccountExport('usr_1', (async () => new Response(text)) as unknown as typeof fetch), { kind: 'failed' });
  }
});

test('an aborted export call stops and gives failed', { timeout: 5000 }, async () => {
  const data = {
    format: 'hq-account-export/v1',
    exportedAt: '2026-12-31T00:00:00.000Z',
    user: { id: 'usr_1' },
    workspaces: [],
    sharedOffices: [],
    sharedOfficesNote: 'note',
  };
  const controller = new AbortController();
  const waiting = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))) as unknown as typeof fetch;
  const pending = fetchHqAccountExport('usr_1', waiting, 60_000, controller.signal);
  controller.abort();
  assert.deepEqual(await pending, { kind: 'failed' });
  const done = new AbortController();
  done.abort();
  let called = false;
  const resolved = (async () => {
    called = true;
    return new Response(JSON.stringify(data));
  }) as unknown as typeof fetch;
  assert.deepEqual(await fetchHqAccountExport('usr_1', resolved, 60_000, done.signal), { kind: 'failed' });
  assert.equal(called, false);
});

test('a file is saved only while the account that asked for it is still signed in', async () => {
  const file = { kind: 'ready', file: new Blob(['{}']) } as const;
  const signedIn = (status: number, id = 'usr_1') =>
    (async () => new Response(JSON.stringify({ user: { id, email: null, displayName: null, provider: 'google' }, counts: {}, freshSignIn: false }), { status })) as unknown as typeof fetch;
  assert.equal(await confirmExportOwner(file, 'usr_1', signedIn(200)), file);
  assert.deepEqual(await confirmExportOwner(file, 'usr_1', signedIn(200, 'usr_2')), { kind: 'account-changed' });
  assert.deepEqual(await confirmExportOwner(file, 'usr_1', signedIn(401)), { kind: 'signed-out' });
  assert.deepEqual(await confirmExportOwner(file, 'usr_1', signedIn(500)), { kind: 'failed' });
  const unread = (async () => assert.fail('nothing to confirm')) as unknown as typeof fetch;
  assert.deepEqual(await confirmExportOwner({ kind: 'failed' }, 'usr_1', unread), { kind: 'failed' });
});

test('a request that is never answered ends by itself as not confirmed', { timeout: 5000 }, async () => {
  const silent = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))) as unknown as typeof fetch;
  // The time limit alone does not keep the test process running.
  const awake = setInterval(() => undefined, 50);
  try {
    assert.equal(await deleteHqAccount('usr_1', silent, 20), 'failed');
    assert.deepEqual(await fetchHqAccountExport('usr_1', silent, 20), { kind: 'failed' });
    assert.deepEqual(await loadHqAccount(silent, 20), { kind: 'error' });
  } finally {
    clearInterval(awake);
  }
});

test('an unconfirmed deletion is said until the same account is read again', () => {
  const counts = { workspaces: 1, agents: 0, workLog: 0, keys: 0, connectors: 0, otherWorkspaces: 0 };
  const ready = (id: string) => ({ kind: 'ready', id, email: null, name: null, provider: 'google', counts, freshSignIn: true }) as const;
  for (const state of [null, { kind: 'signed-out' }, { kind: 'error' }, ready('usr_1')] as const) assert.equal(unconfirmedDeletion(state, null), null);
  assert.equal(unconfirmedDeletion({ kind: 'signed-out' }, 'usr_1'), 'unconfirmed');
  assert.equal(unconfirmedDeletion({ kind: 'error' }, 'usr_1'), 'unconfirmedError');
  assert.equal(unconfirmedDeletion(null, 'usr_1'), 'unconfirmedError');
  assert.equal(unconfirmedDeletion(ready('usr_2'), 'usr_1'), 'unconfirmedOther');
  assert.equal(unconfirmedDeletion(ready('usr_1'), 'usr_1'), null);
});
