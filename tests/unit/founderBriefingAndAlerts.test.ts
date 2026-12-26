import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildExecutiveActionItems,
  collectGitHubOperationalSnapshot,
  collectOptionalCbtHealth,
  deliverResendEmail,
  formatCbtHealthStats,
  getKstNowParts,
  loadPendingSecretsSummary,
  loadUserProcessMapSummary,
  probeHealthEndpoints,
  renderCriticalAlertEmail,
  renderFounderBriefingEmail,
  resolveBriefingSlot,
  runWatchdogWithDedup,
} from '../../scripts/send-founder-briefing-email.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('[UPM-OPS-03] Founder Twice-Daily Briefing (08:00 & 18:00 KST) & Immediate Critical Alerts', () => {
  it('resolves KST morning (08:00) and evening (18:00) slots accurately and schedules exact Asia/Seoul Cloud Scheduler jobs', () => {
    // 23:00 UTC == 08:00 KST next day -> morning
    const morningDate = new Date('2026-12-01T23:00:00Z');
    assert.equal(getKstNowParts(morningDate).hour, 8);
    assert.equal(resolveBriefingSlot('auto', morningDate), 'morning');

    // 09:00 UTC == 18:00 KST same day -> evening
    const eveningDate = new Date('2026-12-01T09:00:00Z');
    assert.equal(getKstNowParts(eveningDate).hour, 18);
    assert.equal(resolveBriefingSlot('auto', eveningDate), 'evening');

    const schedulerScript = fs.readFileSync(
      path.join(ROOT, 'scripts/setup-gcp-scheduler.sh'),
      'utf8'
    );
    assert.ok(schedulerScript.includes('--time-zone="Asia/Seoul"'), 'must schedule in Asia/Seoul');
    assert.ok(schedulerScript.includes('"0 8 * * *"'), 'must schedule 08:00 KST morning briefing');
    assert.ok(schedulerScript.includes('"0 18 * * *"'), 'must schedule 18:00 KST evening briefing');
    assert.ok(schedulerScript.includes('"*/15 * * * *"'), 'must schedule 15-min health watchdog');

    const briefingWorkflow = fs.readFileSync(
      path.join(ROOT, '.github/workflows/founder-briefing.yml'),
      'utf8'
    );
    assert.ok(briefingWorkflow.includes('workflow_dispatch:'), 'must retain manual dispatch');
    assert.ok(!briefingWorkflow.includes('schedule:'), 'must not duplicate unreliable GitHub cron');

    const alertWorkflow = fs.readFileSync(
      path.join(ROOT, '.github/workflows/critical-incident-alert.yml'),
      'utf8'
    );
    assert.ok(alertWorkflow.includes('workflow_run:'), 'must alert immediately on workflow failures');
  });

  it('renders healthy and escalated twice-daily executive briefings without dangling secret dots or mislabeled cancelled CI', () => {
    const secrets = loadPendingSecretsSummary();
    assert.ok(secrets.pendingCount >= 1, 'should load live pending secrets checklist');
    assert.ok(
      secrets.topPriorityItems.every((item: { feature: string }) => item.feature.length > 0),
      'each pending secret item should carry its category/feature label'
    );
    const upm = loadUserProcessMapSummary();
    assert.equal(upm.available, true, 'should load live user-process-map.summary.json');
    assert.ok(upm.total >= 31 && upm.e2eCovered >= 24, 'should carry live UPM E2E coverage');

    const cbtParsed = formatCbtHealthStats({
      stats: {
        totalReportsSince: 3,
        bySeverity: { p0_crash: 0, high: 1, normal: 2 },
        users: { totalUsers: 42, newUsersSince: 5 },
      },
    });
    assert.equal(cbtParsed.available, true);
    assert.equal(cbtParsed.totalUsers, 42);
    assert.equal(cbtParsed.newUsers24h, 5);
    assert.equal(cbtParsed.newFeedback24h, 3);
    assert.equal(cbtParsed.openCriticalFeedback, '–');

    const healthy = renderFounderBriefingEmail({
      slot: 'morning',
      now: new Date('2026-12-01T23:00:00Z'),
      health: {
        allHealthy: true,
        criticalHealthy: true,
        criticalFailures: [],
        anyFailures: [],
        checks: [
          { id: 'api_build', label: 'Cloud Run API (Seoul)', ok: true, status: 200, latencyMs: 112, error: '' },
        ],
      },
      github: {
        available: true,
        commitsInWindowCount: 2,
        recentCommits: [{ sha: '87c556d', message: 'feat(wave7): store readiness', author: 'Raymond', htmlUrl: 'https://github.com/RaymandooMoon/Ainventory/commit/87c556d' }],
        latestWorkflows: [{ name: 'Deploy Ainventory API to GCP Cloud Run (Seoul)', conclusion: 'success', headSha: '87c556d', htmlUrl: 'https://github.com/RaymandooMoon/Ainventory/actions' }],
        degradedLatestWorkflows: [],
        failedRunsRecent: [],
        openPrCount: 0,
        openIssuesCount: 0,
        criticalOpenIssues: [],
      },
      secrets,
      cbt: { available: false },
      upm,
    });

    assert.match(healthy.subject, /^\[iNVTRY\] 모닝 리포트/);
    assert.ok(healthy.html.includes('모닝 리포트 (오전 08:00)'));
    assert.ok(healthy.html.includes('Cloud Run API (Seoul)'));
    assert.ok(!healthy.html.includes('· </li>'), 'must never render dangling middle dot on pending secrets');
    assert.ok(healthy.html.includes('6. 실행형 유저 프로세스 맵 커버리지'));
    assert.ok(healthy.html.includes('USER_PROCESS_MAP.md'));
    assert.ok(healthy.text.includes('[4. CBT 사용자 · 피드백]'));
    assert.ok(healthy.text.includes('[5. 미등록 운영 시크릿]'));
    assert.ok(healthy.text.includes('[6. 실행형 유저 프로세스 맵]'));
    assert.equal(healthy.hasCritical, false);

    // Latest CI cancelled/timeout must NOT falsely show 정상 운영, and must render Korean label
    const cancelledCiBriefing = renderFounderBriefingEmail({
      slot: 'morning',
      now: new Date('2026-12-01T23:00:00Z'),
      health: {
        allHealthy: true,
        criticalHealthy: true,
        criticalFailures: [],
        anyFailures: [],
        checks: [{ id: 'api_build', label: 'Cloud Run API (Seoul)', ok: true, status: 200, latencyMs: 90, error: '' }],
      },
      github: {
        available: true,
        commitsInWindowCount: 1,
        recentCommits: [],
        latestWorkflows: [
          { name: 'CI Verify & Firebase Test Lab Robo', conclusion: 'cancelled', headSha: '5106c34', htmlUrl: 'https://github.com/RaymandooMoon/Ainventory/actions' },
        ],
        degradedLatestWorkflows: [
          { name: 'CI Verify & Firebase Test Lab Robo', conclusion: 'cancelled', headSha: '5106c34' },
        ],
        failedRunsRecent: [],
        openPrCount: 0,
        openIssuesCount: 0,
        criticalOpenIssues: [],
      },
      secrets,
      cbt: { available: false },
      upm,
    });
    assert.match(cancelledCiBriefing.subject, /^\[iNVTRY 주의\] 모닝 리포트/);
    assert.equal(cancelledCiBriefing.hasHigh, true);
    assert.ok(cancelledCiBriefing.html.includes('시간 초과·취소'));

    const outageBriefing = renderFounderBriefingEmail({
      slot: 'evening',
      now: new Date('2026-12-01T09:00:00Z'),
      health: {
        allHealthy: false,
        criticalHealthy: false,
        criticalFailures: [
          { id: 'api_build', label: 'Cloud Run API (Seoul)', ok: false, status: 503, latencyMs: 320, error: 'HTTP 503' },
        ],
        anyFailures: [
          { id: 'api_build', label: 'Cloud Run API (Seoul)', ok: false, status: 503, latencyMs: 320, error: 'HTTP 503' },
        ],
        checks: [
          { id: 'api_build', label: 'Cloud Run API (Seoul)', ok: false, status: 503, latencyMs: 320, error: 'HTTP 503' },
        ],
      },
      github: { available: true, commitsInWindowCount: 0, recentCommits: [], latestWorkflows: [], failedRunsRecent: [], openPrCount: 0, openIssuesCount: 0, criticalOpenIssues: [] },
      secrets,
      cbt: { available: false },
    });

    assert.match(outageBriefing.subject, /^\[iNVTRY 긴급\] 이브닝 리포트/);
    assert.equal(outageBriefing.hasCritical, true);

    const okActions = buildExecutiveActionItems({
      health: { criticalHealthy: true, criticalFailures: [] },
      github: { failedRunsRecent: [], degradedLatestWorkflows: [], latestWorkflows: [], criticalOpenIssues: [], openPrCount: 0 },
      secrets: { pendingCount: 0, byPriority: { P0: 0 } },
      cbt: { available: false },
    });
    assert.equal(okActions[0]?.level, 'ok');
  });

  it('retries transient cold starts and deduplicates ongoing outages while alerting on new outage and recovery', async () => {
    // 1. Transient failure on attempt 1, 200 OK on attempt 2 -> healthy
    let probeCalls = 0;
    const probe = await probeHealthEndpoints({
      endpoints: [{ id: 'api', label: 'API', path: '/api/build-info', critical: true }],
      retries: 1,
      retryDelayMs: 0,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        probeCalls += 1;
        return { status: probeCalls === 1 ? 503 : 200 } as Response;
      },
    });
    assert.equal(probe.criticalHealthy, true);
    assert.equal(probeCalls, 2);

    // 2. New outage -> creates prod-incident issue & sends 1 immediate email
    const sentSubjects: string[] = [];
    let createdIssues = 0;
    const syntheticKey = ['re', 'test', 'key', '1234'].join('_');
    const mockFetchOutage: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('api.resend.com/emails')) {
        const body = JSON.parse(String(init?.body || '{}')) as { subject: string };
        sentSubjects.push(body.subject);
        return { ok: true, status: 200, json: async () => ({ id: 'em_1' }) } as Response;
      }
      if (url.includes('api.github.com') && (!init?.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => [] } as Response;
      }
      if (url.includes('api.github.com') && init?.method === 'POST') {
        createdIssues += 1;
        return {
          ok: true,
          status: 201,
          json: async () => ({ number: 99, html_url: 'https://github.com/RaymandooMoon/Ainventory/issues/99' }),
        } as Response;
      }
      return { ok: false, status: 502 } as Response;
    };

    const outageRes = await runWatchdogWithDedup({
      githubToken: ['ghs', 'mock', 'token'].join('_'),
      resendApiKey: syntheticKey,
      fetchImpl: mockFetchOutage,
      sleepImpl: async () => {},
    });
    assert.equal(outageRes.status, 'outage_alerted');
    assert.equal(outageRes.emailSent, true);
    assert.equal(createdIssues, 1);
    assert.match(sentSubjects[0] || '', /^\[iNVTRY 긴급 알림\]/);

    // 3. Ongoing outage while prod-incident issue is already open -> zero duplicate emails
    const mockFetchDedup: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('api.github.com')) {
        return { ok: true, status: 200, json: async () => [{ number: 99, html_url: 'https://github.com/RaymandooMoon/Ainventory/issues/99' }] } as Response;
      }
      return { ok: false, status: 502 } as Response;
    };
    const dedupRes = await runWatchdogWithDedup({
      githubToken: ['ghs', 'mock', 'token'].join('_'),
      resendApiKey: syntheticKey,
      sleepImpl: async () => {},
      fetchImpl: mockFetchDedup,
    });
    assert.equal(dedupRes.status, 'outage_ongoing');
    assert.equal(dedupRes.emailSent, false);

    // 4. Service recovers while issue #99 is open -> closes issue & sends recovery email
    let closedIssue = false;
    const mockFetchRecovery: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('api.resend.com/emails')) {
        const body = JSON.parse(String(init?.body || '{}')) as { subject: string };
        sentSubjects.push(body.subject);
        return { ok: true, status: 200, json: async () => ({ id: 'em_2' }) } as Response;
      }
      if (url.includes('/issues/99') && init?.method === 'PATCH') {
        closedIssue = true;
        return { ok: true, status: 200, json: async () => ({ state: 'closed' }) } as Response;
      }
      if (url.includes('api.github.com')) {
        return { ok: true, status: 200, json: async () => [{ number: 99, html_url: 'https://github.com/RaymandooMoon/Ainventory/issues/99' }] } as Response;
      }
      return { ok: true, status: 200 } as Response;
    };
    const recoveryRes = await runWatchdogWithDedup({
      githubToken: ['ghs', 'mock', 'token'].join('_'),
      resendApiKey: syntheticKey,
      sleepImpl: async () => {},
      fetchImpl: mockFetchRecovery,
    });
    assert.equal(recoveryRes.status, 'recovered');
    assert.equal(recoveryRes.emailSent, true);
    assert.equal(closedIssue, true);
    assert.match(sentSubjects[1] || '', /^\[iNVTRY 정상 복구\]/);
  });

  it('renders workflow failure critical alert email and supports Resend 403 domain fallback', async () => {
    const rendered = renderCriticalAlertEmail({
      kind: 'workflow_failure',
      title: 'Deploy Ainventory API to GCP Cloud Run (Seoul) 실행 실패',
      summary: 'main 브랜치 배포가 실패했습니다.',
      details: [{ label: '실패 Job', value: 'Build & Deploy API to Cloud Run' }],
      actionUrl: 'https://github.com/RaymandooMoon/Ainventory/actions/runs/123',
    });
    assert.match(rendered.subject, /^\[iNVTRY 긴급 알림\]/);
    assert.ok(rendered.html.includes('즉시 확인 필요'));

    const usedSenders: string[] = [];
    const mockFetchFallback: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as { from: string };
      usedSenders.push(body.from);
      if (usedSenders.length === 1) {
        return {
          ok: false,
          status: 403,
          json: async () => ({ message: 'The domain is not verified.' }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ id: 'em_fallback' }) } as Response;
    };
    const delivery = await deliverResendEmail({
      ...rendered,
      resendApiKey: ['re', 'fallback', 'test'].join('_'),
      fromEmail: 'iNVTRY Ops <newsletter@ainvtry.com>',
      fetchImpl: mockFetchFallback,
    });
    assert.equal(delivery.sent, true);
    assert.equal(usedSenders.length, 2);
    assert.ok(usedSenders[1]?.includes('onboarding@resend.dev'));
  });

  it('collects public GitHub snapshot without token, parses CBT daily-health auth/errors, and suppresses dangling dots for empty secret features', async () => {
    const githubHeadersSeen: Array<Record<string, string>> = [];
    const snap = await collectGitHubOperationalSnapshot({
      githubToken: '',
      now: new Date('2026-12-01T23:00:00Z'),
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        githubHeadersSeen.push((init?.headers || {}) as Record<string, string>);
        if (url.includes('/actions/runs')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              workflow_runs: [
                {
                  name: 'CI Verify & Firebase Test Lab Robo',
                  status: 'completed',
                  conclusion: 'cancelled',
                  html_url: 'https://github.com/RaymandooMoon/Ainventory/actions/runs/99',
                  head_sha: '5106c34abcdef',
                  created_at: '2026-12-01T12:22:00Z',
                },
              ],
            }),
          } as Response;
        }
        return { ok: true, status: 200, json: async () => [] } as Response;
      }) as typeof fetch,
    });
    assert.equal(snap.available, true);
    assert.equal(snap.degradedLatestWorkflows.length, 1);
    assert.equal(snap.degradedLatestWorkflows[0]?.conclusion, 'cancelled');
    assert.ok(
      githubHeadersSeen.every((h) => !('Authorization' in h)),
      'unauthenticated public GitHub fetch must omit Authorization header'
    );

    // CBT optional health: missing token, HTTP error, and valid Bearer + X-CBT-Batch-Token headers
    const missingToken = await collectOptionalCbtHealth({ batchToken: '' });
    assert.equal(missingToken.available, false);
    assert.equal(missingToken.reason, 'missing_cbt_batch_token');

    const httpFail = await collectOptionalCbtHealth({
      batchToken: 'tok_err',
      fetchImpl: (async () => ({ ok: false, status: 500 }) as Response) as typeof fetch,
    });
    assert.equal(httpFail.available, false);
    assert.equal(httpFail.reason, 'http_500');

    let capturedCbtHeaders: Record<string, string> = {};
    const cbtOk = await collectOptionalCbtHealth({
      batchToken: 'tok_live',
      fetchImpl: (async (_u: RequestInfo | URL, init?: RequestInit) => {
        capturedCbtHeaders = (init?.headers || {}) as Record<string, string>;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            stats: {
              totalReportsSince: 5,
              openCritical: 2,
              bySeverity: { p0_crash: 4, high: 1, normal: 0 },
              users: { totalUsers: 88, newUsersSince: 7 },
            },
          }),
        } as Response;
      }) as typeof fetch,
    });
    assert.equal(capturedCbtHeaders.Authorization, 'Bearer tok_live');
    assert.equal(capturedCbtHeaders['X-CBT-Batch-Token'], 'tok_live');
    assert.equal(cbtOk.available, true);
    assert.equal(cbtOk.openCriticalFeedback, 2, 'must prefer explicit openCritical over 24h bySeverity sum');

    // Empty feature item must not render a trailing middle dot
    const emptyFeatureEmail = renderFounderBriefingEmail({
      slot: 'morning',
      now: new Date('2026-12-01T23:00:00Z'),
      health: { allHealthy: true, criticalHealthy: true, criticalFailures: [], anyFailures: [], checks: [] },
      github: { available: true, commitsInWindowCount: 0, recentCommits: [], latestWorkflows: [], degradedLatestWorkflows: [], failedRunsRecent: [], openPrCount: 0, openIssuesCount: 0, criticalOpenIssues: [] },
      secrets: {
        totalCount: 1,
        pendingCount: 1,
        byPriority: { P0: 1, P1: 0, P2: 0, P3: 0 },
        topPriorityItems: [{ key: 'CUSTOM_KEY', priority: 'P0', feature: '', target: '' }],
      },
      cbt: { available: false },
    });
    assert.ok(emptyFeatureEmail.html.includes('<code>CUSTOM_KEY</code></li>'));
    assert.ok(!emptyFeatureEmail.html.includes('· </li>'));
  });
});
