import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  buildDriftMarker,
  decideCiRetry,
  evaluateTargetDrift,
  planDriftIssue,
  renderDriftReport,
} from '../../scripts/deploy-recovery.mjs';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

describe('Deploy recovery: CI retry decisions', () => {
  it('re-runs a cancelled main CI run on the newest commit (the PR #116 case)', () => {
    const d = decideCiRetry({ conclusion: 'cancelled', runAttempt: 1, headSha: SHA_A, mainTipSha: SHA_A });
    assert.deepEqual(d, { action: 'rerun', reason: 'RETRY_CANCELLED' });
    assert.equal(decideCiRetry({ conclusion: 'cancelled', runAttempt: 2, headSha: SHA_A, mainTipSha: SHA_A }).action, 'rerun');
  });

  it('re-runs only the failed jobs once for a failure, then alerts', () => {
    assert.equal(decideCiRetry({ conclusion: 'failure', runAttempt: 1, headSha: SHA_A, mainTipSha: SHA_A }).action, 'rerun-failed');
    assert.deepEqual(decideCiRetry({ conclusion: 'failure', runAttempt: 2, headSha: SHA_A, mainTipSha: SHA_A }), {
      action: 'alert',
      reason: 'RETRIES_EXHAUSTED_FAILURE',
    });
    assert.equal(decideCiRetry({ conclusion: 'cancelled', runAttempt: 3, headSha: SHA_A, mainTipSha: SHA_A }).action, 'alert');
  });

  it('leaves superseded commits, successes, PR runs and other branches alone', () => {
    assert.equal(decideCiRetry({ conclusion: 'cancelled', headSha: SHA_A, mainTipSha: SHA_B }).reason, 'SUPERSEDED_BY_NEWER_COMMIT');
    assert.equal(decideCiRetry({ conclusion: 'success', headSha: SHA_A, mainTipSha: SHA_A }).action, 'none');
    assert.equal(decideCiRetry({ conclusion: 'cancelled', event: 'pull_request' }).action, 'none');
    assert.equal(decideCiRetry({ conclusion: 'cancelled', headBranch: 'feature/x' }).action, 'none');
    assert.equal(decideCiRetry({ conclusion: 'skipped', headSha: SHA_A, mainTipSha: SHA_A }).action, 'none');
  });
});

describe('Deploy recovery: undeployed main watchdog', () => {
  const base = { target: 'workers', tipSha: SHA_B, tipAgeMinutes: 90, lastDeployedSha: SHA_A };

  it('flags relevant changes that stayed undeployed past the grace window', () => {
    const r = evaluateTargetDrift({ ...base, changedFiles: ['src/components/WardrobeView.jsx'] });
    assert.deepEqual(r, { target: 'workers', status: 'drift', reason: 'UNDEPLOYED_CHANGES' });
  });

  it('waits while CI or a deploy still runs, or the commit is fresh', () => {
    assert.equal(evaluateTargetDrift({ ...base, changedFiles: ['src/a.ts'], ciActive: true }).status, 'pending');
    assert.equal(evaluateTargetDrift({ ...base, changedFiles: ['src/a.ts'], deployActive: true }).status, 'pending');
    assert.equal(evaluateTargetDrift({ ...base, changedFiles: ['src/a.ts'], tipAgeMinutes: 10 }).status, 'pending');
  });

  it('ignores up-to-date targets, irrelevant paths and targets without history', () => {
    assert.equal(evaluateTargetDrift({ ...base, lastDeployedSha: SHA_B }).reason, 'UP_TO_DATE');
    assert.equal(evaluateTargetDrift({ ...base, target: 'cloud-run', changedFiles: ['site/index.html'] }).reason, 'NO_RELEVANT_CHANGES');
    assert.equal(evaluateTargetDrift({ ...base, lastDeployedSha: null }).reason, 'NO_DEPLOY_HISTORY');
  });

  it('opens one issue per drifted commit, comments on a new commit, and closes when clean', () => {
    const drift = [{ target: 'workers', status: 'drift', reason: 'UNDEPLOYED_CHANGES' }];
    assert.deepEqual(planDriftIssue({ drifts: drift, tipSha: SHA_B }), { action: 'open', notify: true });
    const report = renderDriftReport({ drifts: drift, tipSha: SHA_B, ciConclusion: 'cancelled' });
    assert.ok(report.startsWith(buildDriftMarker(SHA_B)));
    assert.match(report, /workers/);
    const openIssue = { number: 7, body: report, comments: [] };
    assert.deepEqual(planDriftIssue({ drifts: drift, tipSha: SHA_B, openIssue }), { action: 'none', notify: false });
    assert.deepEqual(planDriftIssue({ drifts: drift, tipSha: SHA_A, openIssue }), { action: 'comment', notify: true });
    const ok = [{ target: 'workers', status: 'ok' }];
    assert.equal(planDriftIssue({ drifts: ok, tipSha: SHA_B, openIssue }).action, 'close');
    const pending = [{ target: 'workers', status: 'pending' }];
    assert.equal(planDriftIssue({ drifts: pending, tipSha: SHA_B, openIssue }).action, 'none');
  });
});

describe('Deploy recovery: workflow wiring', () => {
  it('keeps main CI runs from cancelling each other and wires retry + watchdog', () => {
    const ci = fs.readFileSync('.github/workflows/ci-verify-ftl.yml', 'utf8');
    assert.match(ci, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
    assert.match(ci, /github\.event_name == 'pull_request' && github\.ref \|\| github\.sha/);
    const wf = fs.readFileSync('.github/workflows/deploy-recovery.yml', 'utf8');
    assert.match(wf, /--mode ci-retry/);
    assert.match(wf, /--mode watchdog/);
    assert.match(wf, /actions: write/);
    assert.match(wf, /cron:/);
    const alert = fs.readFileSync('.github/workflows/critical-incident-alert.yml', 'utf8');
    assert.match(alert, /Deploy Ainventory Web & \/app to Cloudflare Workers/);
  });
});

describe('Ops mail volume', () => {
  it('emails CI failures only after the automatic retry, and the secrets checklist once a day', () => {
    const alert = fs.readFileSync('.github/workflows/critical-incident-alert.yml', 'utf8');
    const watched = alert.split('types:')[0];
    assert.doesNotMatch(watched, /- 'CI Verify & Firebase Test Lab Robo'/);
    const recovery = fs.readFileSync('.github/workflows/deploy-recovery.yml', 'utf8');
    assert.match(recovery, /CI 실행 실패 \(자동 재시도 후\)/);
    const secrets = fs.readFileSync('.github/workflows/pending-secrets-notify.yml', 'utf8');
    assert.doesNotMatch(secrets, /^\s+push:/m);
    assert.match(secrets, /cron: '5 23 \* \* \*'/);
  });
});
