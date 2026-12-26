import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import {
  agentBrainsReadRequest,
  workerStatusReadRequest,
} from '../../src/dev-hq/exec-slice/officeReadToken.ts';

it('sends viewer access token only in headers for agent-brains and worker status reads', () => {
  const token = randomUUID();
  const [brainsUrl, brainsInit] = agentBrainsReadRequest('tenant/one', token);
  const [workerUrl, workerInit] = workerStatusReadRequest('tenant/one', token);

  assert.equal(brainsUrl, '/api/office-platform/v1/tenants/tenant%2Fone/agent-brains');
  assert.equal(workerUrl, '/api/office-platform/v1/tenants/tenant%2Fone/worker/status');
  assert.equal(brainsUrl.includes(token), false);
  assert.equal(workerUrl.includes(token), false);
  assert.equal(brainsInit.cache, 'no-store');
  assert.equal(workerInit.cache, 'no-store');
  assert.equal(new Headers(brainsInit.headers).get('x-office-read-token'), token);
  assert.equal(new Headers(workerInit.headers).get('x-office-read-token'), token);

  const [, emptyBrainsInit] = agentBrainsReadRequest('tenant', '');
  const [, emptyWorkerInit] = workerStatusReadRequest('tenant', '');
  assert.equal(new Headers(emptyBrainsInit.headers).has('x-office-read-token'), false);
  assert.equal(new Headers(emptyWorkerInit.headers).has('x-office-read-token'), false);
});
