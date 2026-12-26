import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { Request, Response as ExpressResponse } from 'express';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import type { PendingApprovalItem } from '../../src/dev-hq/exec-slice/ApprovalCommandInboxDrawer.tsx';
import { countRealPending } from '../../src/dev-hq/exec-slice/sourcedCount.ts';

// Node strips types but still loads CSS and TSX side effects of inline type imports.
const viewImports = registerHooks({
  load(url, context, next) {
    return url.endsWith('.css') || url.endsWith('.tsx') ? { format: 'module', source: 'export {};', shortCircuit: true } : next(url, context);
  },
});
const { createSliceCommandActions, applyApprovalUpdate } = await import('../../src/dev-hq/exec-slice/execSliceCommandActions.ts');
viewImports.deregister();

function inbox(fetchImpl: () => Promise<Response>, tenant = 'invtry-hq') {
  const router = createOfficePlatformRouter({ env: { NODE_ENV: 'test' }, fetchImpl, resolveOperatorSession: async () => ({ ok: true }) });
  return (path: string, body?: object) => new Promise<{
    approval: PendingApprovalItem;
    approvals: PendingApprovalItem[];
    ok: boolean;
    complete: boolean;
    sources: { github?: number | null; cbt?: number | null };
    totalScanned: number;
    addedCount: number;
  }>((resolve, reject) => {
    const req = { method: body ? 'POST' : 'GET', url: `/tenants/${tenant}/${path}`, headers: {}, body };
    const res = { status() { return this; }, setHeader() {}, json: resolve };
    router(req as Request, res as unknown as ExpressResponse, reject);
  });
}

test('state and sync keep the oldest pending approval behind 39 decisions', async () => {
  const request = inbox(async () => Response.json([]));
  for (let i = 0; i < 40; i++) {
    const { approval } = await request('events', { agentId: 'exec-cto', action: 'APPROVAL_REQUEST', title: 'Request ' + i });
    if (i) assert.ok((await request('commands', { kind: 'reject', approvalId: approval.id })).ok);
  }
  for (const result of [await request('state'), await request('sync-live-approvals', { includeCbt: false })]) {
    assert.equal(result.approvals.length, 40);
    assert.deepEqual(result.approvals.filter(a => a.status === 'pending').map(a => a.title), ['Request 0']);
  }
});

test('sync distinguishes failed reads from empty reads and keeps successful imports', async () => {
  const failed = await inbox(async () => new Response(null, { status: 502 }))('sync-live-approvals', {});
  assert.equal(failed.ok, true, 'the request itself was handled');
  assert.equal(failed.complete, false);
  assert.deepEqual(failed.sources, { github: null, cbt: null });
  assert.equal(failed.totalScanned, 0);
  const partial = await inbox(async () => Response.json([{ number: 7 }]))('sync-live-approvals', {});
  assert.deepEqual(partial.sources, { github: 1, cbt: null });
  assert.equal(partial.addedCount, 1);
  assert.equal(partial.totalScanned, 1);
  assert.equal(partial.ok, true);
  assert.equal(partial.complete, false);
  const empty = await inbox(async () => Response.json([]))('sync-live-approvals', { includeCbt: false });
  assert.deepEqual(empty.sources, { github: 0 });
  assert.equal(empty.totalScanned, 0);
  assert.equal(empty.complete, true);
});

test('a company without a repository has no GitHub source; one with a repository that fails has a null', async () => {
  const none = await inbox(async () => { throw new Error('must not be asked'); }, 'other-co')('sync-live-approvals', {});
  assert.deepEqual(none.sources, {});
  assert.equal(none.complete, true);
  const failed = await inbox(async () => new Response(null, { status: 502 }), 'other-co')('sync-live-approvals', { githubRepo: 'other/repo' });
  assert.deepEqual(failed.sources, { github: null });
  assert.equal(failed.complete, false);
});

function panel(locale = 'ko') {
  let items: PendingApprovalItem[] = Array.from({ length: 40 }, (_, i) => ({
    id: String(i), agentId: 'exec-cto', title: 'Request', sourceApp: 'github', status: 'pending',
  }));
  let notice: string | null = null;
  const actions = createSliceCommandActions({
    locale, pack: { tenant: {} }, ctrlRef: {}, tenantGenerationRef: { current: 1 }, rehydrateStateRef: {},
    setSyncingApprovals() {},
    setSyncNotice(value: string | null) { notice = value; },
    setAllApprovals(update: (prev: PendingApprovalItem[]) => PendingApprovalItem[]) { items = update(items); },
  } as unknown as Parameters<typeof createSliceCommandActions>[0]);
  return { actions, items: () => items, notice: () => notice };
}

test('both practice actions preserve all real approvals', () => {
  const { actions, items } = panel();
  actions.handleTriggerLiveMcpApproval();
  assert.equal(countRealPending(items()), 40);
  actions.handleTriggerAdapterSample('github');
  assert.equal(countRealPending(items()), 40);
  assert.equal(items().length, 42);
});

test('a live request evicts only the oldest real request, even if it was just decided', () => {
  const { actions, items } = panel();
  actions.handleTriggerLiveMcpApproval();
  const oldest = items().at(-1)!;
  const decided = applyApprovalUpdate(items(), { ...oldest, status: 'approved' });
  const next = applyApprovalUpdate(decided, { ...oldest, id: 'new' });
  assert.equal(next.length, 41);
  assert.equal(countRealPending(next), 40);
  assert.ok(!next.some(item => item.id === oldest.id));
});

test('executing one approval keeps the other 39 pending', async t => {
  const { actions, items } = panel();
  const item = items()[0];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, approval: { ...item, status: 'approved' } }));
  await actions.handleExecuteApproval(item);
  assert.equal(countRealPending(items()), 39);
});

test('failed sources show a dash and a localized warning alongside measured counts', async t => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout() {} } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, complete: false, sources: { github: null, cbt: 0 }, addedCount: 0 }));
  for (const locale of ['ko', 'en']) {
    const { actions, notice } = panel(locale);
    await actions.handleSyncLiveApprovals();
    assert.match(notice()!, /GitHub PR –/);
    assert.match(notice()!, /CBT 0/);
    assert.match(notice()!, locale === 'ko' ? /읽지 못/ : /could not read/i);
    assert.doesNotMatch(notice()!, /최신|up to date/i);
  }
});

test('the notice names only the sources the company has', async t => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout() {} } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const answer = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, complete: true, sources: { github: 2 }, addedCount: 1 }));
  for (const locale of ['ko', 'en']) {
    const { actions, notice } = panel(locale);
    answer.mock.mockImplementation(async () => Response.json({ ok: true, complete: true, sources: { github: 2 }, addedCount: 1 }));
    await actions.handleSyncLiveApprovals();
    assert.equal(notice(), locale === 'ko' ? 'GitHub PR 2 · 새 결재 1건' : 'GitHub PR 2 · Added 1');
    answer.mock.mockImplementation(async () => Response.json({ ok: true, complete: true, sources: {}, addedCount: 0 }));
    await actions.handleSyncLiveApprovals();
    assert.doesNotMatch(notice()!, /GitHub|CBT|–/);
    assert.match(notice()!, locale === 'ko' ? /연결되어 있지 않습니다/ : /No source .* connected/);
  }
});
