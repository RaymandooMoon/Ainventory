// Webhook / agent-tool payload normalizers for the office platform
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultIntegrations,
  mapActorAliasToExecId,
  mapAgentToolToOfficeEvent,
  mapCloudflareWebhookToOfficeEvent,
  mapGcpWebhookToOfficeEvent,
  mapGithubWebhookToOfficeEvent,
} from '../../server/officePlatformAdapters.js';

test('actor aliases route to the right executive', () => {
  assert.equal(mapActorAliasToExecId(''), 'exec-cto');
  assert.equal(mapActorAliasToExecId('Anchor CEO'), 'exec-ceo');
  assert.equal(mapActorAliasToExecId('marketing-bot'), 'exec-ceo');
  assert.equal(mapActorAliasToExecId('qc-runner'), 'exec-aro');
  assert.equal(mapActorAliasToExecId('forge'), 'exec-cto');
});

test('default integrations cover all six systems for the given repo', () => {
  const integrations = createDefaultIntegrations('acme/app', 'https://acme.example/');
  assert.deepEqual(Object.keys(integrations).sort(), ['antigravity', 'cloudflare', 'gcp', 'gemini-browser', 'github', 'stitch']);
});

test('github pull_request: merged completes, opened asks ARO for review, synchronize just updates', () => {
  const merged = mapGithubWebhookToOfficeEvent('pull_request', {
    action: 'closed',
    pull_request: { number: 7, title: 'Fix', merged: true, html_url: 'https://github.com/a/b/pull/7' },
    repository: { full_name: 'a/b' },
  });
  assert.equal(merged.event.action, 'COMPLETE');
  assert.equal(merged.integration.metric, 'PR #7 Merged');

  const opened = mapGithubWebhookToOfficeEvent('pull_request', { action: 'opened', pull_request: { number: 8, user: { login: 'dev' } } });
  assert.equal(opened.event.agentId, 'exec-aro');
  assert.equal(opened.event.requiresApproval, true);
  assert.equal(opened.integration.status, 'active');

  const sync = mapGithubWebhookToOfficeEvent('pull_request', { action: 'synchronize', pull_request: { number: 9 } });
  assert.equal(sync.event.action, 'WORKING');
  assert.equal(sync.integration.status, 'ok');
});

test('github workflow_run: failure alerts, in-progress works, success completes', () => {
  const failed = mapGithubWebhookToOfficeEvent('workflow_run', { workflow_run: { name: 'CI', status: 'completed', conclusion: 'timed_out' } });
  assert.equal(failed.event.action, 'ALERT');
  assert.equal(failed.integration.metric, 'CI FAIL');

  const running = mapGithubWebhookToOfficeEvent('workflow_run', { workflow_run: { name: 'CI', status: 'queued' } });
  assert.equal(running.integration.metric, 'CI Running');

  const passed = mapGithubWebhookToOfficeEvent('workflow_run', { workflow_run: { name: 'CI', status: 'completed', conclusion: 'success' } });
  assert.equal(passed.event.action, 'COMPLETE');
  assert.equal(passed.integration.metric, 'CI PASS');
});

test('github push routes by commit message topic and rejects unsafe urls', () => {
  const ir = mapGithubWebhookToOfficeEvent('push', { head_commit: { message: 'update IR deck numbers', url: 'javascript:alert(1)' } });
  assert.equal(ir.event.agentId, 'exec-ceo');
  assert.equal(ir.event.externalUrl, null);
  const qc = mapGithubWebhookToOfficeEvent('push', { commits: [{ message: 'add e2e test' }] });
  assert.equal(qc.event.agentId, 'exec-aro');
  const issue = mapGithubWebhookToOfficeEvent('issues', { issue: { title: 'Refactor router', html_url: 'https://github.com/a/b/issues/1' } });
  assert.equal(issue.event.agentId, 'exec-cto');
  assert.equal(issue.event.externalUrl, 'https://github.com/a/b/issues/1');
});

test('cloudflare: inferred critical severity alerts, info stays OK', () => {
  const alert = mapCloudflareWebhookToOfficeEvent({ alert_type: 'ddos_attack', text: 'DDoS mitigated' });
  assert.equal(alert.event.action, 'ALERT');
  assert.equal(alert.integration.status, 'error');
  const info = mapCloudflareWebhookToOfficeEvent({ alert_type: 'pages_deploy', text: 'deployed', severity: 'info' });
  assert.equal(info.event.action, 'WORKING');
  assert.equal(info.integration.status, 'ok');
});

test('gcp: open incidents alert, closed incidents recover', () => {
  const open = mapGcpWebhookToOfficeEvent({ incident: { state: 'open', policy_name: 'Latency', summary: 'p95 high' } });
  assert.equal(open.event.action, 'ALERT');
  assert.equal(open.integration.metric, 'ALERT OPEN');
  const closed = mapGcpWebhookToOfficeEvent({ state: 'closed' });
  assert.equal(closed.event.action, 'COMPLETE');
  assert.equal(closed.integration.metric, 'Cloud Run OK');
});

test('agent tool events: stitch, browser QC failure, and antigravity completion', () => {
  const stitch = mapAgentToolToOfficeEvent({ source: 'google_stitch', screenName: 'Home' });
  assert.equal(stitch.event.sourceApp, 'stitch');
  assert.equal(stitch.event.agentId, 'exec-ceo');
  assert.equal(stitch.integration.metric, 'Home');

  const qc = mapAgentToolToOfficeEvent({ source: 'playwright', phase: 'fail' });
  assert.equal(qc.event.sourceApp, 'gemini-browser');
  assert.equal(qc.event.action, 'ALERT');
  assert.equal(qc.integration.metric, 'QC 이슈 발견');
  assert.equal(qc.event.requiresApproval, true);

  const done = mapAgentToolToOfficeEvent({ phase: 'done', agentId: 'mirror' });
  assert.equal(done.event.sourceApp, 'antigravity');
  assert.equal(done.event.agentId, 'exec-aro');
  assert.equal(done.integration.metric, '세션 완료');
  assert.equal(done.event.deskProps.headphones, false);
});
