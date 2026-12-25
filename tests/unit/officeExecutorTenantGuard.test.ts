// [UPM-OPS-06] Executor runs privileged actions (our GITHUB_TOKEN / CBT DB) only for our own tenant (masterplan G3)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeApprovedAction,
  isPrivilegedExecutionAllowed,
  resolveExecutorTenantAllowlist,
} from '../../server/officePlatformExecutor.js';

test('[UPM-OPS-06] default allowlist is the iNVTRY tenant only; env can extend it', () => {
  assert.deepEqual([...resolveExecutorTenantAllowlist({})], ['invtry-hq']);
  assert.deepEqual([...resolveExecutorTenantAllowlist({ OFFICE_PLATFORM_EXECUTOR_TENANTS: 'invtry-hq, staging ,' })], ['invtry-hq', 'staging']);
});

test('[UPM-OPS-06] privileged kinds are blocked for other tenants; standard actions are not', () => {
  for (const kind of ['github_merge', 'github_workflow', 'cbt_approve', 'GITHUB_MERGE']) {
    assert.equal(isPrivilegedExecutionAllowed('invtry-hq', kind, {}), true);
    assert.equal(isPrivilegedExecutionAllowed('acme-ai-studio', kind, {}), false);
  }
  assert.equal(isPrivilegedExecutionAllowed('acme-ai-studio', 'standard', {}), true);
});

test('[UPM-OPS-06] executeApprovedAction refuses a foreign-tenant merge before touching the network', async () => {
  let fetched = false;
  const res = await executeApprovedAction({
    tenantId: 'acme-ai-studio',
    approval: { id: 'a1' },
    actionType: 'github_merge',
    payload: { repo: 'acme/app', pullNumber: 1 },
    env: { GITHUB_TOKEN: 'test-only' },
    fetchImpl: (async () => {
      fetched = true;
      return new Response('{}');
    }) as typeof fetch,
  } as never);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'EXECUTION_TENANT_NOT_ALLOWED');
  assert.equal(fetched, false);
});
