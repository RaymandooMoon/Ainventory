// [UPM-OPS-06] Approval-execution boundary regressions: only what a human approved runs, once, for our own tenant,
// and HQ approvals are decided by people and never executed on our servers (masterplan G3, decision #10)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { bindExecutionToApproval } from '../../server/officePlatformExecutor.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { hqClient, mcpClient, startHqServer, toolCall } from './hqTestHarness.ts';

const API_KEY = ['boundary', 'api', 'key'].join('-');
const READ_TOKEN = ['boundary', 'read', 'token'].join('-');

async function startOffice(extra: Record<string, unknown> = {}) {
  const calls: Array<{ url: string; method: string; body: string }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: String(init?.method || 'GET'), body: String(init?.body || '') });
    if (String(url).includes('/merge')) return new Response(JSON.stringify({ sha: 'd'.repeat(40) }), { status: 200 });
    return new Response('', { status: 204 });
  }) as typeof fetch;
  const app = express();
  app.use(
    '/api/office-platform/v1',
    createOfficePlatformRouter({ apiKey: API_KEY, readToken: READ_TOKEN, env: { GITHUB_TOKEN: ['t', 'only'].join('-') }, fetchImpl, ...extra } as never)
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}/api/office-platform/v1`;
  const post = (route: string, body: unknown, headers: Record<string, string> = { 'x-office-api-key': API_KEY }) =>
    fetch(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const request = async (tenant: string, approval: Record<string, unknown>) => {
    const res = await post(`/tenants/${tenant}/events`, { agentId: 'exec-cto', action: 'APPROVAL_REQUEST', sourceApp: 'github', requiresApproval: true, title: 'Approve me', ...approval });
    return ((await res.json()) as { approval: { id: string } }).approval.id;
  };
  return { base, post, request, calls, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const MERGE_142 = { actionType: 'github_merge', meta: { repo: 'RaymandooMoon/Ainventory', pullNumber: 142 } };

test('[UPM-OPS-06] bindExecutionToApproval: the approved kind and target win over the request', () => {
  const approval = { actionType: 'github_merge', meta: { repo: 'o/r', pullNumber: 142 } };
  assert.deepEqual(bindExecutionToApproval({ approval, requestedActionType: 'github_merge', payload: { pullNumber: 142, mergeMethod: 'squash' } }), {
    ok: true,
    actionType: 'github_merge',
    payload: { pullNumber: 142, mergeMethod: 'squash', repo: 'o/r' },
  });
  assert.equal(bindExecutionToApproval({ approval, requestedActionType: undefined, payload: {} }).ok, true, 'no kind in the request means the approved one');
  assert.equal(bindExecutionToApproval({ approval, requestedActionType: 'standard', payload: {} }).code, 'ACTION_TYPE_MISMATCH');
  assert.equal(bindExecutionToApproval({ approval: { title: 'x' }, requestedActionType: 'github_merge', payload: {} }).code, 'ACTION_TYPE_MISMATCH');
  assert.equal(bindExecutionToApproval({ approval, requestedActionType: 'github_merge', payload: { pullNumber: 999 } }).code, 'EXECUTION_TARGET_MISMATCH');
  assert.equal(bindExecutionToApproval({ approval, requestedActionType: 'github_merge', payload: { repo: 'evil/fork' } }).code, 'EXECUTION_TARGET_MISMATCH');
  assert.equal(bindExecutionToApproval({ approval, requestedActionType: 'github_merge', payload: { pullNumber: '142' } }).ok, true, 'same target as text is fine');
  const workflow = { actionType: 'github_workflow', meta: { workflowFile: 'deploy.yml', ref: 'main' } };
  assert.equal(bindExecutionToApproval({ approval: workflow, requestedActionType: 'github_workflow', payload: { inputs: { force: 'true' } } }).code, 'EXECUTION_TARGET_NOT_APPROVED');
  assert.equal(bindExecutionToApproval({ approval: workflow, requestedActionType: 'github_workflow', payload: { ref: 'evil' } }).code, 'EXECUTION_TARGET_MISMATCH');
  assert.equal(bindExecutionToApproval({ approval: { actionType: 'standard' }, payload: { repo: 'any/thing' } }).ok, true, 'standard actions touch nothing outside');
});

test('[UPM-OPS-06] a merge approval cannot be run as a different kind, either way, and the refusal burns nothing', async () => {
  const office = await startOffice();
  try {
    const mergeId = await office.request('invtry-hq', MERGE_142);
    const downgrade = await office.post(`/tenants/invtry-hq/approvals/${mergeId}/execute`, { confirm: true, actionType: 'standard' });
    assert.equal(downgrade.status, 409);
    assert.equal(((await downgrade.json()) as { code: string }).code, 'ACTION_TYPE_MISMATCH');

    const standardId = await office.request('invtry-hq', { actionType: 'standard' });
    const upgrade = await office.post(`/tenants/invtry-hq/approvals/${standardId}/execute`, {
      confirm: true,
      actionType: 'github_merge',
      payload: { repo: 'RaymandooMoon/Ainventory', pullNumber: 1 },
    });
    assert.equal(upgrade.status, 409);
    assert.equal(office.calls.length, 0, 'nothing reached GitHub');

    const proper = await office.post(`/tenants/invtry-hq/approvals/${mergeId}/execute`, { confirm: true, actionType: 'github_merge' });
    assert.equal(proper.status, 200, 'the refused attempt did not use up the approval');
    assert.equal(office.calls.length, 1);
    assert.match(office.calls[0].url, /\/repos\/RaymandooMoon\/Ainventory\/pulls\/142\/merge$/);
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] the execute request cannot point an approved merge at another PR or repository', async () => {
  const office = await startOffice();
  try {
    const id = await office.request('invtry-hq', MERGE_142);
    for (const payload of [{ pullNumber: 143 }, { repo: 'someone/else' }, { headSha: 'e'.repeat(40) }]) {
      const res = await office.post(`/tenants/invtry-hq/approvals/${id}/execute`, { confirm: true, actionType: 'github_merge', payload });
      assert.equal(res.status, 409, JSON.stringify(payload));
    }
    assert.equal(office.calls.length, 0);
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] a read token, no token, or a missing confirm never executes', async () => {
  const office = await startOffice();
  try {
    const id = await office.request('invtry-hq', MERGE_142);
    const route = `/tenants/invtry-hq/approvals/${id}/execute`;
    assert.equal((await office.post(route, { confirm: true }, { 'x-office-read-token': READ_TOKEN })).status, 401);
    assert.equal((await office.post(route, { confirm: true }, {})).status, 401);
    assert.equal((await office.post(route, { confirm: 'true' })).status, 400, 'confirm must be the boolean true');
    assert.equal(office.calls.length, 0);
  } finally {
    await office.close();
  }
});

test('[UPM-OPS-06] another tenant\'s approved merge is refused before any network call, even with valid keys', async () => {
  const office = await startOffice();
  try {
    const id = await office.request('acme-ai-studio', { actionType: 'github_merge', meta: { repo: 'acme/app', pullNumber: 7 } });
    const res = await office.post(`/tenants/acme-ai-studio/approvals/${id}/execute`, { confirm: true });
    assert.equal(res.status, 422);
    assert.equal(((await res.json()) as { code: string }).code, 'EXECUTION_TENANT_NOT_ALLOWED');
    assert.equal(office.calls.length, 0);
  } finally {
    await office.close();
  }
});

test('[UPM-HQ-02] HQ approvals: an AI token cannot decide, MCP has no deciding tool, and a decision is final', async () => {
  const hq = await startHqServer();
  try {
    const call = hqClient(hq.base);
    const wsId = (await call('POST', '/auth/mock', { subject: 'owner' })).json.workspace.id;
    const agent = (await call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Claude', toolKind: 'claude' })).json.agent;
    const token = (await call('POST', `/workspaces/${wsId}/agents/${agent.id}/token`, {})).json.token as string;
    const mcp = mcpClient(hq.base, token);
    const asked = await mcp('tools/call', toolCall('office_request_approval', { title: 'Deploy to prod' }));
    const approvalId = asked.json.result.structuredContent.approval.id;

    const byAgent = await fetch(`${hq.base}/workspaces/${wsId}/approvals/${approvalId}/decision`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-hq-request': '1' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(byAgent.status, 401, 'the AI token is not a user session');

    const tools = ((await mcp('tools/list')).json.result.tools as Array<{ name: string }>).map((t) => t.name);
    assert.equal(tools.some((name) => /decide|approve|execute|merge/i.test(name)), false, `no tool may decide or run: ${tools.join(',')}`);
    const forged = await mcp('tools/call', toolCall('office_decide_approval', { approvalId, decision: 'approved' }));
    assert.ok(forged.json.error || forged.json.result?.isError, 'unknown tools are refused');

    const pending = (await call('GET', `/workspaces/${wsId}/approvals?status=pending`)).json.approvals as Array<{ id: string }>;
    assert.deepEqual(pending.map((a) => a.id), [approvalId], 'still waiting on a person');
    assert.equal((await call('POST', `/workspaces/${wsId}/approvals/${approvalId}/decision`, { decision: 'rejected' })).status, 200);
    assert.equal((await call('POST', `/workspaces/${wsId}/approvals/${approvalId}/decision`, { decision: 'approved' })).status, 409, 'a rejection cannot be flipped');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] no HQ server module can reach the production executor', () => {
  const dir = path.resolve('server/hq');
  const files = fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 10);
  for (const file of files) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.doesNotMatch(source, /officePlatformExecutor|executeApprovedAction|officePlatformRouter/, file);
  }
});
