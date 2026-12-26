// [UPM-OPS-06] Command dispatch planning + inbox status labels
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCommandAckFromJob, planCommandDispatch } from '../../server/officeCommandDispatch.js';
import { describeBriefSource, describeCommandStatus } from '../../src/dev-hq/exec-slice/commandDispatchStatus.ts';

const base = { id: 'cmd_1', agentId: 'dept-cto-stitch', kind: 'message', note: 'x', createdAtIso: '' };

test('[UPM-OPS-06] planCommandDispatch routes chairman + OAuth engine to the worker', () => {
  const plan = planCommandDispatch({
    agentId: 'dept-cto-stitch',
    note: '시안 확인해줘',
    workerAllowed: true,
    isOperator: true,
    assignedEngine: 'opencode:gemini-4-neon',
    isOAuthEngine: true,
    workerOnline: false,
  });
  assert.equal(plan.mode, 'oauth-worker');
  assert.equal(plan.reason, 'WORKER_OFFLINE_QUEUED');
  assert.equal(plan.roomId, 'design');
});

test('[UPM-OPS-06] planCommandDispatch keeps non-OAuth engines on MCP pull with a reason', () => {
  const plan = planCommandDispatch({ agentId: 'exec-cto', note: 'x', workerAllowed: true, isOperator: true, assignedEngine: 'gemini-4-hydrogen' });
  assert.equal(plan.mode, 'mcp-pull');
  assert.equal(plan.reason, 'ENGINE_NOT_SUBSCRIPTION_OAUTH');
  assert.match(plan.reasonKo, /gemini-4-hydrogen/);
});

test('[UPM-OPS-06] buildCommandAckFromJob maps claim/complete/fail', () => {
  const job = { agentId: 'dept-cto-stitch', assignedEngine: 'claude:sonnet', result: { headlineKo: '완료' } };
  assert.equal(buildCommandAckFromJob(job, 'claimed', { agentName: 'Prism' }).status, 'running');
  assert.deepEqual(buildCommandAckFromJob(job, 'completed'), { status: 'completed', ackResult: '완료' });
  assert.equal(buildCommandAckFromJob({ ...job, result: {} }, 'failed').status, 'failed');
  assert.equal(buildCommandAckFromJob({ ...job, status: 'cancelled', result: null }, 'cancelled').status, 'failed');
});

test('[UPM-OPS-06] inbox labels never claim execution for an unclaimed command', () => {
  assert.equal(describeCommandStatus({ ...base, status: 'pending', dispatchMode: 'mcp-pull' }).label, 'MCP 수령 대기 · 실행 안 됨');
  assert.equal(
    describeCommandStatus({ ...base, status: 'pending', dispatchMode: 'oauth-worker', workerOnlineAtDispatch: false }).label,
    '워커 오프라인 · 대기'
  );
  assert.equal(describeCommandStatus({ ...base, status: 'running' }).label, '실행 중');
  assert.equal(describeBriefSource({ ...base, status: 'pending', briefMode: 'live-context-fallback', briefFallbackReason: 'GEMINI_TIMEOUT' }), '자동 문구 · Gemini 6초 초과');
});
