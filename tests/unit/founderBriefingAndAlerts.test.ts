import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildExecutiveActionItems,
  deliverResendEmail,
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

describe('Founder Twice-Daily Briefing (08:00 & 18:00 KST) & Immediate Critical Alerts', () => {
  it('resolves KST morning (08:00) and evening (18:00) slots accurately and schedules matching crons', () => {
    // 23:00 UTC == 08:00 KST next day -> morning
    const morningDate = new Date('2026-12-01T23:00:00Z');
    assert.equal(getKstNowParts(morningDate).hour, 8);
    assert.equal(resolveBriefingSlot('auto', morningDate), 'morning');

    // 09:00 UTC == 18:00 KST same day -> evening
    const eveningDate = new Date('2026-12-01T09:00:00Z');
    assert.equal(getKstNowParts(eveningDate).hour, 18);
    assert.equal(resolveBriefingSlot('auto', eveningDate), 'evening');

    const briefingWorkflow = fs.readFileSync(
      path.join(ROOT, '.github/workflows/founder-briefing.yml'),
      'utf8'
    );
    assert.ok(briefingWorkflow.includes("cron: '0 23 * * *'"), 'must run at 08:00 KST (23:00 UTC)');
    assert.ok(briefingWorkflow.includes("cron: '0 9 * * *'"), 'must run at 18:00 KST (09:00 UTC)');

    const alertWorkflow = fs.readFileSync(
      path.join(ROOT, '.github/workflows/critical-incident-alert.yml'),
      'utf8'
    );
    assert.ok(alertWorkflow.includes('workflow_run:'), 'must alert immediately on workflow failures');
    assert.ok(alertWorkflow.includes("cron: '*/15 * * * *'"), 'must monitor live prod every 15 min');
  });

  it('renders healthy and escalated twice-daily executive briefings with pending secrets, UPM coverage & actions', () => {
    const secrets = loadPendingSecretsSummary();
    assert.ok(secrets.pendingCount >= 1, 'should load live pending secrets checklist');
    const upm = loadUserProcessMapSummary();
    assert.equal(upm.available, true, 'should load live user-process-map.summary.json');
    assert.ok(upm.total >= 31 && upm.e2eCovered >= 24, 'should carry live UPM E2E coverage');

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
    assert.ok(healthy.html.includes('6. 실행형 유저 프로세스 맵 커버리지'));
    assert.ok(healthy.html.includes('USER_PROCESS_MAP.md'));
    assert.ok(healthy.text.includes('[5. 실행형 유저 프로세스 맵]'));
    assert.equal(healthy.hasCritical, false);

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
      github: { failedRunsRecent: [], criticalOpenIssues: [], openPrCount: 0 },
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
});
