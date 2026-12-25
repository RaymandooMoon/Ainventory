import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';

import {
  AIN_TALK_ROOMS,
  buildAinTalkMessagesByRoom,
  buildSeedRoomA2uiMessages,
  formatClock,
} from '../../src/dev-hq/ainTalkTypes.ts';
import { FALLBACK_PUBLIC_HQ_STATE, normalizeUnifiedLeaders } from '../../src/dev-hq/devHqCopy.ts';
import { createInitialOfficeSimState } from '../../src/dev-hq/officeSimEngine.ts';
import { mooncrewStatusKo, mooncrewStatusText } from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import {
  countCheckedOkIntegrations,
  formatWaitingWorkItems,
  isCheckedOkIntegration,
  resolveIntegrationConnection,
} from '../../src/dev-hq/exec-slice/sourcedCount.ts';
import {
  DEMO_ESTIMATED_SECONDS,
  DEMO_STEP_COUNT,
  getDemoVisibleUnknowns,
  resolveDemoStep,
} from '../../src/hq/demoData.ts';
import { buildAinTalkA2uiMessages } from '../../server/a2uiOpsBuilder.js';
import {
  buildDualChannelReportEmail,
  dispatchDualChannelReportEmail,
  hasVerifiedAuditAttestation,
} from '../../server/devHqReportMailer.js';
import { ensureDevHqTables, projectTier1PublicMinutes } from '../../server/devHqRouter.js';
import {
  createDefaultIntegrations,
  runLiveInfrastructureProbe,
} from '../../server/officePlatformAdapters.js';
import { buildHourlyCeoReportPayload } from '../../scripts/send-dev-hq-hourly-report.mjs';

const readSrc = (relPath: string) =>
  fs.readFileSync(new URL(`../../${relPath}`, import.meta.url), 'utf8');

describe('HQ true status (C2/C3/C4 unit checks)', () => {
  it('removes online, live-telemetry, green-build, and unsourced metric claims from AinTalk copy', () => {
    const widgetSrc = readSrc('src/dev-hq/AinTalkWidget.tsx');
    assert.equal(widgetSrc.includes('16명 접속 중'), false);
    assert.equal(widgetSrc.includes('16 online'), false);
    assert.ok(widgetSrc.includes('직원 16명 (연출)'));
    assert.ok(widgetSrc.includes('16 staff (staged)'));
    assert.ok(widgetSrc.includes('불러오지 못했어요.'));
    assert.ok(widgetSrc.includes("Couldn't load."));

    const roomsText = JSON.stringify(AIN_TALK_ROOMS);
    assert.equal(roomsText.includes('16명 접속 중'), false);
    assert.equal(roomsText.includes('All 16 staff are online'), false);
    assert.equal(roomsText.includes('Live sync room'), false);

    const msgs = buildAinTalkMessagesByRoom({
      simDialogues: [],
      serverMessages: [],
      chairmanAuthenticated: true,
      locale: 'en',
    });
    const seedText = JSON.stringify(msgs['all-hands']);
    assert.equal(seedText.includes('live telemetry'), false);
    assert.equal(seedText.includes('green builds'), false);
    assert.equal(seedText.includes('정상 가동 중'), false);

    for (const roomId of ['all-hands', 'finance'] as const) {
      for (const locale of ['ko', 'en'] as const) {
        const a2ui = buildSeedRoomA2uiMessages(roomId, locale, true);
        const serialized = JSON.stringify(a2ui || []);
        for (const forbidden of ['18.0x', '65.0%+', '68.4%', '+3.4%p', 'AtelierMetricStrip']) {
          assert.equal(serialized.includes(forbidden), false, `${roomId}/${locale} should not include ${forbidden}`);
        }
      }
    }
    assert.equal(formatClock(Number.NaN), '–');
  });

  it('uses "–" or "확인 전" for missing values and starts gcp and mooncrew as not checked/not connected', async () => {
    assert.equal(FALLBACK_PUBLIC_HQ_STATE.publicMetrics.automatedChecksPass, null);
    assert.equal(FALLBACK_PUBLIC_HQ_STATE.publicMetrics.testSuiteCount, null);

    const leaders = normalizeUnifiedLeaders(
      FALLBACK_PUBLIC_HQ_STATE.executives,
      FALLBACK_PUBLIC_HQ_STATE.departments
    );
    const sim = createInitialOfficeSimState(leaders);
    assert.equal(sim.pointsTech, null);
    assert.equal(sim.pointsAudit, null);
    assert.equal(sim.moralePct, null);
    assert.equal(sim.logs[0].timeLabel, '연출 / staged');

    const tier1 = buildAinTalkA2uiMessages({ accessTier: 'public_investor', lang: 'ko' });
    assert.equal(tier1[0].createSurface.dataModel.publicMetrics[0].value, '–');
    assert.equal(tier1[0].createSurface.dataModel.publicMetrics[1].value, '–');

    const finance = buildAinTalkA2uiMessages({
      accessTier: 'chairman',
      roomId: 'finance',
      rawBody: '마진 확인',
      lang: 'ko',
    });
    const financeValues = finance[0].createSurface.dataModel.financeMetrics.map(
      (m: { value: string }) => m.value
    );
    assert.deepEqual(financeValues, ['확인 전', '–', '확인 전']);

    const audit = buildAinTalkA2uiMessages({
      accessTier: 'chairman',
      roomId: 'audit',
      rawBody: '감사 확인',
      lang: 'en',
    });
    const auditValues = audit[0].createSurface.dataModel.auditMetrics.map(
      (m: { value: string }) => m.value
    );
    assert.deepEqual(auditValues, ['CISA Tier-2', 'Not checked', '–']);

    const defaults = createDefaultIntegrations();
    assert.equal(defaults.gcp.status, 'unknown');
    assert.equal(defaults.gcp.metric, '–');

    const now = new Date('2026-12-25T10:00:00Z');
    const idleAgent = { id: 'a1', displayName: 'Helper', toolKind: 'cursor', reportedStatus: null };
    assert.equal(mooncrewStatusKo(idleAgent, now), '연결 안 됨');
    assert.equal(mooncrewStatusText(idleAgent, now, 'en'), 'Not connected');

    const monitorSrc = readSrc('src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx');
    assert.ok(monitorSrc.includes("gcpOk ? integrations.gcp?.metric || 'GCP OK' : notCheckedLabel"));
    assert.equal(monitorSrc.includes("'확인 전'"), true);
    assert.equal(monitorSrc.includes("'Not checked'"), true);

    const overlaySrc = readSrc('src/dev-hq/exec-slice/execSliceStageOverlaysView.tsx');
    assert.equal(overlaySrc.includes('gcpOk ?'), true);
    assert.equal(overlaySrc.includes('확인 전'), true);
    assert.equal(overlaySrc.includes('Not checked'), true);

    const saasSrc = readSrc('src/dev-hq/exec-slice/SaasOnboardingShareDrawer.tsx');
    assert.equal(saasSrc.includes("'3/3명 활동'"), false);
    assert.equal(saasSrc.includes("'Active Build'"), false);
    assert.ok(saasSrc.includes('확인 전 / Not checked'));

    const dashSrc = readSrc('src/dev-hq/ChairmanDevDashboard.tsx');
    assert.ok(dashSrc.includes("'–'"));
    assert.ok(dashSrc.includes('불러오지 못했어요.'));
    assert.ok(dashSrc.includes("Couldn't load."));

    const report = await buildHourlyCeoReportPayload({
      env: {},
      now,
      fetchImpl: (async () => {
        throw new Error('fetch should not be called without tokens');
      }) as typeof fetch,
    });
    const reportText = report.summaryLines.join('\n');
    assert.equal(reportText.includes('(100%)'), false);
    assert.equal(reportText.includes('정상 대기 중'), false);
    assert.equal(reportText.includes('직무분리(SoD) 준수 확인'), false);
    assert.equal(reportText.includes('18.0x / 18.0x'), false);
    assert.equal(report.quorumSummary, null);
    assert.equal(report.aroAuditAttestation, null);
    assert.ok(reportText.includes('확인 전'));
  });

  it('prints an audit signature only with auditor, time, and evidence id, and skips fetch on dryRun', async () => {
    const attestationCases = [
      { name: 'omitted', value: undefined },
      { name: 'null', value: null },
      { name: 'partial', value: { auditor: 'Claire Seo', sodCompliance: true } },
      {
        name: 'strings_with_evidence_id_not_verified_from_db',
        value: {
          auditor: 'Claire Seo',
          attestedAt: '2026-12-25T10:00:00Z',
          evidenceId: 'aud-ev-101',
          sodCompliance: true,
        },
      },
    ] as const;

    for (const row of attestationCases) {
      assert.equal(hasVerifiedAuditAttestation(row.value), false, row.name);
      const email = buildDualChannelReportEmail(
        {
          channel: 'ALL_HANDS_MINUTES_REPORT',
          headline: `회의록 (${row.name})`,
          summaryLines: ['본문 1줄'],
          ...(row.value !== undefined ? { aroAuditAttestation: row.value } : {}),
        },
        { now: new Date('2026-12-25T10:00:00Z'), env: { CHAIRMAN_EMAIL: 'raymond@ainvtry.com' } }
      );
      assert.equal(email.html.includes('ARO 내부통제 감찰 서명'), false, row.name);
      assert.equal(email.html.includes('직무분리(SoD) 적합'), false, row.name);
      assert.equal(email.html.includes('Attested by ARO'), false, row.name);
      assert.ok(email.html.includes('감사 확인 전 (초안) / Not audited yet (draft)'), row.name);
      assert.ok(email.text.includes('감사 확인 전 (초안) / Not audited yet (draft)'), row.name);
    }

    assert.throws(
      () =>
        buildDualChannelReportEmail(
          {
            channel: 'ALL_HANDS_MINUTES_REPORT',
            headline: '부적합 회의록',
            summaryLines: ['본문'],
            aroAuditAttestation: { sodCompliance: false },
          },
          { now: new Date('2026-12-25T10:00:00Z'), env: { CHAIRMAN_EMAIL: 'raymond@ainvtry.com' } }
        ),
      (err: unknown) =>
        Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'ARO_ATTESTATION_REQUIRED')
    );

    let fetchCalls = 0;
    const dryRunKey = ['re', 'fake', 'dry', 'run', 'key'].join('_');
    const dryRes = await dispatchDualChannelReportEmail(
      {
        channel: 'CEO_DIRECT_REPORT',
        headline: '드라이런 테스트',
        summaryLines: ['메일을 보내지 않아야 합니다.'],
      },
      {
        env: { RESEND_API_KEY: dryRunKey, CHAIRMAN_EMAIL: 'raymond@ainvtry.com' },
        dryRun: true,
        fetchImpl: (async () => {
          fetchCalls += 1;
          throw new Error('dryRun must never call fetch');
        }) as typeof fetch,
      }
    );
    assert.equal(fetchCalls, 0);
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.delivered, false);
    assert.equal(dryRes.reason, 'DRY_RUN');
  });

  it('covers review table cases for adapters, mail acceptance wording, bridge guards, minutes, and schema readiness (1-4)', async () => {
    // (1) runLiveInfrastructureProbe table: antigravity, github CI, PR count/truncation, gemini-browser GET
    interface ProbeCase {
      readonly name: string;
      readonly pendingCommands: number;
      readonly pulls: Array<Record<string, unknown>> | null;
      readonly pullsLink?: string;
      readonly runs: Array<Record<string, unknown>> | null;
      readonly browserStatus: number;
      readonly expectAntigravityStatus: string;
      readonly expectAntigravityConnection: string;
      readonly expectAntigravityCheckedAtNull: boolean;
      readonly expectAntigravityWaitingCount: number;
      readonly expectAntigravityWaitingLabel: string | null;
      readonly expectAntigravitySummary: string;
      readonly expectGithubStatus: string;
      readonly expectGithubConnection: string;
      readonly expectGithubCheckedAtNull: boolean;
      readonly expectGithubWaitingCount: number | null;
      readonly expectGithubWaitingTruncated: boolean;
      readonly expectGithubWaitingLabel: string | null;
      readonly expectGithubMetric: string;
      readonly expectBrowserStatus: string;
      readonly expectBrowserText: string;
    }
    const probeCases: ReadonlyArray<ProbeCase> = [
      {
        name: 'zero_cmds_and_ci_cancelled',
        pendingCommands: 0,
        pulls: [],
        runs: [{ name: 'CI', status: 'completed', conclusion: 'cancelled' }],
        browserStatus: 200,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 0,
        expectAntigravityWaitingLabel: null,
        expectAntigravitySummary: '명령 없음 · 연결은 확인 전',
        expectGithubStatus: 'unknown',
        expectGithubConnection: 'unknown',
        expectGithubCheckedAtNull: false,
        expectGithubWaitingCount: 0,
        expectGithubWaitingTruncated: false,
        expectGithubWaitingLabel: null,
        expectGithubMetric: 'PR 0 · CI 확인 전',
        expectBrowserStatus: 'unknown',
        expectBrowserText: '페이지 응답 200 (내용은 확인 안 함)',
      },
      {
        name: 'pending_cmds_keep_antigravity_unknown_and_ci_skipped',
        pendingCommands: 2,
        pulls: [],
        runs: [{ name: 'CI', status: 'completed', conclusion: 'skipped' }],
        browserStatus: 200,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 2,
        expectAntigravityWaitingLabel: 'Pull 명령 2건 대기',
        expectAntigravitySummary: '연결은 확인 전 · Pull 명령 2건 대기',
        expectGithubStatus: 'unknown',
        expectGithubConnection: 'unknown',
        expectGithubCheckedAtNull: false,
        expectGithubWaitingCount: 0,
        expectGithubWaitingTruncated: false,
        expectGithubWaitingLabel: null,
        expectGithubMetric: 'PR 0 · CI 확인 전',
        expectBrowserStatus: 'unknown',
        expectBrowserText: '페이지 응답 200 (내용은 확인 안 함)',
      },
      {
        name: 'ci_empty',
        pendingCommands: 0,
        pulls: [],
        runs: [],
        browserStatus: 503,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 0,
        expectAntigravityWaitingLabel: null,
        expectAntigravitySummary: '명령 없음 · 연결은 확인 전',
        expectGithubStatus: 'unknown',
        expectGithubConnection: 'unknown',
        expectGithubCheckedAtNull: false,
        expectGithubWaitingCount: 0,
        expectGithubWaitingTruncated: false,
        expectGithubWaitingLabel: null,
        expectGithubMetric: 'PR 0 · CI 확인 전',
        expectBrowserStatus: 'warn',
        expectBrowserText: '페이지 응답 503 (내용은 확인 안 함)',
      },
      {
        name: 'ci_read_failed_with_open_pr_stays_unknown',
        pendingCommands: 0,
        pulls: [{ number: 1, html_url: 'https://github.com/o/r/pull/1' }],
        runs: null,
        browserStatus: 200,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 0,
        expectAntigravityWaitingLabel: null,
        expectAntigravitySummary: '명령 없음 · 연결은 확인 전',
        expectGithubStatus: 'unknown',
        expectGithubConnection: 'unknown',
        expectGithubCheckedAtNull: true,
        expectGithubWaitingCount: 1,
        expectGithubWaitingTruncated: false,
        expectGithubWaitingLabel: '열린 PR 1건',
        expectGithubMetric: 'PR 1 · CI 확인 전',
        expectBrowserStatus: 'unknown',
        expectBrowserText: '페이지 응답 200 (내용은 확인 안 함)',
      },
      {
        name: 'pulls_and_ci_failed',
        pendingCommands: 0,
        pulls: null,
        runs: null,
        browserStatus: 200,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 0,
        expectAntigravityWaitingLabel: null,
        expectAntigravitySummary: '명령 없음 · 연결은 확인 전',
        expectGithubStatus: 'unknown',
        expectGithubConnection: 'unknown',
        expectGithubCheckedAtNull: true,
        expectGithubWaitingCount: null,
        expectGithubWaitingTruncated: false,
        expectGithubWaitingLabel: null,
        expectGithubMetric: 'PR – · CI 확인 전',
        expectBrowserStatus: 'unknown',
        expectBrowserText: '페이지 응답 200 (내용은 확인 안 함)',
      },
      {
        name: 'ci_success_with_open_prs_is_ok_not_active',
        pendingCommands: 0,
        pulls: [
          { number: 1, html_url: 'https://github.com/o/r/pull/1' },
          { number: 2, html_url: 'https://github.com/o/r/pull/2' },
        ],
        runs: [{ name: 'CI', status: 'completed', conclusion: 'success' }],
        browserStatus: 200,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 0,
        expectAntigravityWaitingLabel: null,
        expectAntigravitySummary: '명령 없음 · 연결은 확인 전',
        expectGithubStatus: 'ok',
        expectGithubConnection: 'ok',
        expectGithubCheckedAtNull: false,
        expectGithubWaitingCount: 2,
        expectGithubWaitingTruncated: false,
        expectGithubWaitingLabel: '열린 PR 2건',
        expectGithubMetric: 'PR 2 · CI OK',
        expectBrowserStatus: 'unknown',
        expectBrowserText: '페이지 응답 200 (내용은 확인 안 함)',
      },
      {
        name: 'ci_failure_with_open_pr_is_error_failed',
        pendingCommands: 0,
        pulls: [{ number: 1, html_url: 'https://github.com/o/r/pull/1' }],
        runs: [{ name: 'CI', status: 'completed', conclusion: 'failure' }],
        browserStatus: 200,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 0,
        expectAntigravityWaitingLabel: null,
        expectAntigravitySummary: '명령 없음 · 연결은 확인 전',
        expectGithubStatus: 'error',
        expectGithubConnection: 'failed',
        expectGithubCheckedAtNull: false,
        expectGithubWaitingCount: 1,
        expectGithubWaitingTruncated: false,
        expectGithubWaitingLabel: '열린 PR 1건',
        expectGithubMetric: 'PR 1 · CI FAIL',
        expectBrowserStatus: 'unknown',
        expectBrowserText: '페이지 응답 200 (내용은 확인 안 함)',
      },
      {
        name: 'pulls_100_marks_or_more',
        pendingCommands: 0,
        pulls: Array.from({ length: 100 }, (_, i) => ({
          number: i + 1,
          html_url: `https://github.com/o/r/pull/${i + 1}`,
        })),
        runs: [{ name: 'CI', status: 'completed', conclusion: 'success' }],
        browserStatus: 200,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 0,
        expectAntigravityWaitingLabel: null,
        expectAntigravitySummary: '명령 없음 · 연결은 확인 전',
        expectGithubStatus: 'ok',
        expectGithubConnection: 'ok',
        expectGithubCheckedAtNull: false,
        expectGithubWaitingCount: 100,
        expectGithubWaitingTruncated: true,
        expectGithubWaitingLabel: '열린 PR 100개 이상',
        expectGithubMetric: 'PR 100개 이상 · CI OK',
        expectBrowserStatus: 'unknown',
        expectBrowserText: '페이지 응답 200 (내용은 확인 안 함)',
      },
      {
        name: 'pulls_link_next_marks_or_more',
        pendingCommands: 0,
        pulls: [
          { number: 1, html_url: 'https://github.com/o/r/pull/1' },
          { number: 2, html_url: 'https://github.com/o/r/pull/2' },
        ],
        pullsLink: '<https://api.github.com/repos/o/r/pulls?state=open&per_page=100&page=2>; rel="next"',
        runs: [{ name: 'CI', status: 'completed', conclusion: 'success' }],
        browserStatus: 200,
        expectAntigravityStatus: 'unknown',
        expectAntigravityConnection: 'unknown',
        expectAntigravityCheckedAtNull: true,
        expectAntigravityWaitingCount: 0,
        expectAntigravityWaitingLabel: null,
        expectAntigravitySummary: '명령 없음 · 연결은 확인 전',
        expectGithubStatus: 'ok',
        expectGithubConnection: 'ok',
        expectGithubCheckedAtNull: false,
        expectGithubWaitingCount: 2,
        expectGithubWaitingTruncated: true,
        expectGithubWaitingLabel: '열린 PR 2개 이상',
        expectGithubMetric: 'PR 2개 이상 · CI OK',
        expectBrowserStatus: 'unknown',
        expectBrowserText: '페이지 응답 200 (내용은 확인 안 함)',
      },
    ];

    for (const row of probeCases) {
      const updates = (await runLiveInfrastructureProbe({
        env: { NODE_ENV: 'development' },
        stitchDir: '',
        pendingCommands: row.pendingCommands,
        fetchImpl: (async (url: unknown) => {
          const target = String(url || '');
          if (target.includes('/pulls')) {
            assert.ok(target.includes('per_page=100'), `${row.name}: expected per_page=100`);
            assert.equal(target.includes('per_page=5'), false, `${row.name}: must not use per_page=5`);
            return {
              ok: row.pulls !== null,
              status: row.pulls !== null ? 200 : 500,
              headers: {
                get: (k: string) => (k.toLowerCase() === 'link' ? row.pullsLink || null : null),
              },
              json: async () => row.pulls,
            } as Response;
          }
          if (target.includes('/actions/runs')) {
            return {
              ok: row.runs !== null,
              status: row.runs !== null ? 200 : 500,
              json: async () => (row.runs !== null ? { workflow_runs: row.runs } : null),
            } as Response;
          }
          if (target.includes('raw.githubusercontent.com')) {
            return { ok: false, status: 404, json: async () => null } as Response;
          }
          return {
            ok: row.browserStatus >= 200 && row.browserStatus < 300,
            status: row.browserStatus,
            headers: {
              get: (k: string) =>
                k.toLowerCase() === 'content-security-policy'
                  ? "default-src 'self'"
                  : k.toLowerCase() === 'strict-transport-security'
                    ? 'max-age=31536000'
                    : null,
            },
            body: { cancel: async () => {} },
          } as Response;
        }) as typeof fetch,
      })) as Record<
        string,
        {
          status: string;
          connection?: string;
          connectionCheckedAtIso?: string | null;
          waitingCount?: number | null;
          waitingTruncated?: boolean;
          waitingLabel?: string | null;
          summary: string;
          metric: string;
        }
      >;
      assert.equal(updates.antigravity.status, row.expectAntigravityStatus, row.name);
      assert.equal(updates.antigravity.connection, row.expectAntigravityConnection, row.name);
      assert.equal(
        updates.antigravity.connectionCheckedAtIso === null,
        row.expectAntigravityCheckedAtNull,
        row.name
      );
      assert.equal(updates.antigravity.waitingCount, row.expectAntigravityWaitingCount, row.name);
      assert.equal(updates.antigravity.waitingLabel, row.expectAntigravityWaitingLabel, row.name);
      assert.ok(updates.antigravity.summary.includes(row.expectAntigravitySummary), row.name);
      assert.equal(updates.github.status, row.expectGithubStatus, row.name);
      assert.equal(updates.github.connection, row.expectGithubConnection, row.name);
      assert.equal(
        updates.github.connectionCheckedAtIso === null,
        row.expectGithubCheckedAtNull,
        row.name
      );
      assert.equal(updates.github.waitingCount, row.expectGithubWaitingCount, row.name);
      assert.equal(updates.github.waitingTruncated, row.expectGithubWaitingTruncated, row.name);
      assert.equal(updates.github.waitingLabel, row.expectGithubWaitingLabel, row.name);
      assert.equal(updates.github.metric, row.expectGithubMetric, row.name);
      assert.equal(updates['gemini-browser'].status, row.expectBrowserStatus, row.name);
      assert.equal(updates['gemini-browser'].summary, row.expectBrowserText, row.name);
      assert.equal(updates['gemini-browser'].metric, row.expectBrowserText, row.name);
      for (const forbidden of ['DOM', 'CSP OK', 'HTML OK', 'HSTS']) {
        assert.equal(updates['gemini-browser'].summary.includes(forbidden), false, row.name);
      }
    }

    // Only really checked-as-ok connections count; waiting work is formatted separately
    const sampleIntegrations = {
      github: {
        id: 'github',
        status: 'ok',
        connection: 'ok' as const,
        connectionCheckedAtIso: '2026-12-25T10:00:00.000Z',
        waitingCount: 100,
        waitingTruncated: true,
      },
      antigravity: {
        id: 'antigravity',
        status: 'active',
        updatedAtIso: '2026-12-25T10:00:00.000Z',
        waitingCount: 3,
      },
      stitch: {
        id: 'stitch',
        status: 'ok',
        updatedAtIso: null,
      },
      cloudflare: {
        id: 'cloudflare',
        status: 'ok',
        connection: 'ok' as const,
        connectionCheckedAtIso: null,
        updatedAtIso: '2026-12-25T10:00:00.000Z',
      },
      gcp: {
        id: 'gcp',
        status: 'error',
        connection: 'failed' as const,
        connectionCheckedAtIso: '2026-12-25T10:00:00.000Z',
      },
    };
    assert.equal(resolveIntegrationConnection(sampleIntegrations.github), 'ok');
    assert.equal(isCheckedOkIntegration(sampleIntegrations.antigravity), false);
    assert.equal(isCheckedOkIntegration(sampleIntegrations.stitch), false);
    assert.equal(isCheckedOkIntegration(sampleIntegrations.cloudflare), false);
    assert.equal(resolveIntegrationConnection(sampleIntegrations.gcp), 'failed');
    assert.equal(countCheckedOkIntegrations(sampleIntegrations), 1);
    assert.deepEqual(formatWaitingWorkItems(sampleIntegrations, 'ko'), [
      '열린 PR 100개 이상',
      '명령 대기 3건',
    ]);
    assert.deepEqual(formatWaitingWorkItems(sampleIntegrations, 'en'), [
      'Open PRs 100 or more',
      'Commands waiting 3',
    ]);

    const viewModelSrc = readSrc('src/dev-hq/exec-slice/execSliceViewModel.ts');
    assert.ok(viewModelSrc.includes('countCheckedOkIntegrations'));
    assert.ok(viewModelSrc.includes('formatWaitingWorkItems'));
    assert.equal(viewModelSrc.includes("i.status === 'ok' || i.status === 'active'"), false);

    const liveEffectsSrc = readSrc('src/dev-hq/exec-slice/execSliceLiveEffects.ts');
    assert.ok(liveEffectsSrc.includes('countCheckedOkIntegrations'));
    assert.equal(liveEffectsSrc.includes("i.status === 'ok' || i.status === 'active'"), false);

    const dashSrc = readSrc('src/dev-hq/ChairmanDevDashboard.tsx');
    for (const token of ['최근 8건 중', 'latest 8', 'sourceStatus', 'is-muted', 'openPrsTruncated', '개 이상', 'or more']) {
      assert.ok(dashSrc.includes(token), `ChairmanDevDashboard missing ${token}`);
    }

    // (2) mail acceptance wording & emailStatusRecorded handling
    const devHqAppSrc = readSrc('src/dev-hq/DevHqApp.tsx');
    assert.ok(devHqAppSrc.includes('메일 결과를 기록하지 못했어요'));
    assert.ok(devHqAppSrc.includes('메일 서비스가 접수함'));
    assert.ok(devHqAppSrc.includes('accepted by the mail service'));
    assert.equal(devHqAppSrc.includes('이메일 발송됨'), false);
    assert.equal(devHqAppSrc.includes("'email sent'"), false);
    assert.ok(devHqAppSrc.includes('uiSnapshot.pointsAudit ??'));
    assert.ok(devHqAppSrc.includes('uiSnapshot.moralePct !== null'));

    const ainTalkSrc = readSrc('src/dev-hq/AinTalkWidget.tsx');
    assert.ok(ainTalkSrc.includes('메일 서비스가 접수함'));
    assert.ok(ainTalkSrc.includes('accepted by the mail service'));
    assert.equal(ainTalkSrc.includes('이메일 발송 완료'), false);

    const fakeKey = ['re', 'fake', 'accept', 'key'].join('_');
    const acceptRes = await dispatchDualChannelReportEmail(
      {
        channel: 'CEO_DIRECT_REPORT',
        headline: '접수 문구 확인',
        summaryLines: ['본문'],
      },
      {
        env: { RESEND_API_KEY: fakeKey, CHAIRMAN_EMAIL: 'raymond@ainvtry.com' },
        fetchImpl: (async () =>
          ({ ok: true, status: 200, json: async () => ({ id: 'em_ok' }) }) as Response) as typeof fetch,
      }
    );
    assert.equal('accepted' in acceptRes && acceptRes.accepted, true);
    assert.equal(
      'statusText' in acceptRes ? acceptRes.statusText : undefined,
      '메일 서비스가 접수함 / accepted by the mail service'
    );

    // (3) ain-talk-bridge strict directive id guard
    const bridgeSrc = readSrc('scripts/ain-talk-bridge.mjs');
    assert.ok(bridgeSrc.includes('rawDirectiveTokens.length === 0'));
    assert.ok(bridgeSrc.includes('/^\\d+$/'));
    assert.equal(bridgeSrc.includes('.filter((n) => Number.isFinite(n) && n > 0)'), false);

    // (4) public minutes ignore legacy sodCompliance=true & ensureDevHqTables verifies columns on SQLite/PG
    const projected = projectTier1PublicMinutes([
      {
        minutesId: 'MINUTES-LEGACY',
        aroAuditAttestation: { sodCompliance: true, auditor: 'Claire Seo', evidenceId: 'ev-1' },
      },
    ]);
    assert.equal(projected[0].sodCompliance, null);
    assert.equal(projected[0].auditStatus, 'unverified');
    assert.equal(projected[0].auditStatusKo, '감사 확인 전');
    assert.equal(projected[0].auditStatusEn, 'Not audited yet');

    const routerSrc = readSrc('server/devHqRouter.js');
    assert.equal(routerSrc.includes("email_status TEXT NOT NULL DEFAULT 'not_requested'"), false);
    assert.ok(routerSrc.includes('/pulls?state=open&per_page=100'));
    assert.equal(routerSrc.includes('/pulls?state=open&per_page=6'), false);

    const schemaTable = [
      { name: 'sqlite_all_present', dialect: 'sqlite', omit: '', expectCached: true },
      { name: 'sqlite_missing_email_status', dialect: 'sqlite', omit: 'email_status', expectCached: false },
      { name: 'pg_all_present', dialect: 'postgres', omit: '', expectCached: true },
      { name: 'pg_missing_evidence', dialect: 'postgres', omit: 'evidence', expectCached: false },
    ] as const;
    for (const row of schemaTable) {
      let execCalls = 0;
      let createCalls = 0;
      const fakeDb = {
        dialect: row.dialect,
        exec: async (sql: string) => {
          execCalls += 1;
          if (sql.includes('CREATE TABLE')) createCalls += 1;
        },
        prepare: (sql: string) => ({
          all: async (tableName?: string) => {
            const target = tableName || sql;
            const cols = target.includes('dev_hq_chairman_commands')
              ? ['email_status']
              : target.includes('dev_hq_ain_talk_directive_runs')
                ? ['evidence']
                : target.includes('dev_hq_ain_talk_messages')
                  ? ['attachment_url', 'attachment_name', 'attachment_mime', 'a2ui_messages_json']
                  : [];
            return cols
              .filter((c) => c !== row.omit)
              .map((col) => (row.dialect === 'postgres' ? { column_name: col } : { name: col }));
          },
        }),
      };
      await ensureDevHqTables(fakeDb);
      const firstPassExecs = execCalls;
      assert.ok(firstPassExecs >= 1, row.name);
      assert.equal(createCalls, 1, row.name);
      execCalls = 0;
      await ensureDevHqTables(fakeDb);
      assert.equal(execCalls, row.expectCached ? 0 : firstPassExecs, row.name);
      assert.equal(createCalls, row.expectCached ? 1 : 2, row.name);
    }
  });

  it('has a demo retry step between failed and needs_approval and avoids listing evidence as unknown on approved', () => {
    assert.equal(DEMO_STEP_COUNT, 5);
    assert.equal(DEMO_ESTIMATED_SECONDS, 90);

    const s1 = resolveDemoStep(1, 'pending', 'ko');
    const s2 = resolveDemoStep(2, 'pending', 'ko');
    const s3 = resolveDemoStep(3, 'pending', 'ko');
    const s4 = resolveDemoStep(4, 'pending', 'ko');
    const s5Ko = resolveDemoStep(5, 'approved', 'ko');
    const s5En = resolveDemoStep(5, 'approved', 'en');

    assert.equal(s2.event.state, 'failed');
    assert.equal(s3.key, 'retrying');
    assert.equal(s3.event.state, 'working');
    assert.equal(s3.event.source.kind, 'staged');
    assert.ok(s3.event.evidence.some((e) => e.label.includes('시연용 변경')));
    assert.ok(s3.event.evidence.some((e) => e.label.includes('시연용 근거')));
    assert.equal(s4.event.state, 'needs_approval');

    assert.ok(s5Ko.event.evidence[0].label.includes('시연용 근거'));
    assert.equal(getDemoVisibleUnknowns(s5Ko.event).includes('evidence'), false);
    assert.ok(s5En.event.evidence[0].label.includes('Demo evidence'));
    assert.equal(getDemoVisibleUnknowns(s5En.event).includes('evidence'), false);

    const durationSec = (Date.parse(s5Ko.event.at) - Date.parse(s1.event.at)) / 1000;
    assert.equal(durationSec, 90);
  });
});
