import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  buildCbtFeedbackCsv,
  buildCbtFeedbackExportFilename,
  buildCbtFeedbackJson,
  summarizeCbtFeedbackReports,
} from '../../src/utils/cbtFeedbackExport.ts';
import {
  BASE_CLOUD_RUN_SECRETS,
  extractMountedSecretBindings,
  resolveCloudRunSecretBindings,
} from '../../scripts/resolve-cloud-run-secrets.mjs';
import { parseCliArgs, runTriageBatch } from '../../scripts/cbt-triage-batch.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

const SAMPLE_REPORTS = [
  {
    id: 101,
    user_id: 'u-1',
    user_display_name: '테스터A',
    user_email: 'tester-a@example.com',
    category: 'bug',
    severity: 'high',
    status: 'new',
    triage_bucket: 'founder_required',
    message: '=cmd|\' /C calc\'!A0\n피팅 화면에서 "저장" 버튼이, 잘려 보입니다.',
    route: '/app?tab=studio',
    viewport: '390x844',
    device_info: 'iPhone Safari',
    app_version: '0.1.0',
    screenshot_key: 'cbt-fb-101.webp',
    screenshotUrl: 'https://ainvtry.com/api/admin/cbt-feedback/101/screenshot?sig=SECRET_SIG&exp=9999999999',
    attachmentCount: 2,
    attachment_keys: ['att-0.webp', 'att-1.webp'],
    triage_summary: '모바일 뷰포트 버튼 잘림',
    triage_recommendation: '하단 safe-area 패딩 확인',
    github_issue_url: 'https://github.com/RaymandooMoon/Ainventory/issues/101',
    github_pr_url: null,
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:05:00.000Z',
  },
  {
    id: 102,
    user_id: 'u-2',
    user_display_name: '+Admin',
    user_email: 'tester-b@example.com',
    category: 'improvement',
    severity: 'normal',
    status: 'resolved',
    triage_bucket: 'agent_auto',
    message: '옷장 검색 필터에 브랜드 항목을 추가해 주세요.',
    route: '/app?tab=closet',
    viewport: '412x915',
    device_info: 'Android Chrome',
    app_version: '0.1.0',
    screenshot_key: null,
    attachmentCount: 0,
    triage_summary: null,
    triage_recommendation: null,
    github_issue_url: null,
    github_pr_url: null,
    created_at: '2026-12-02T01:30:00.000Z',
    updated_at: '2026-12-02T02:00:00.000Z',
  },
] as const;

describe('CBT Feedback Export Serializer (CSV & JSON)', () => {
  it('builds UTF-8 BOM RFC-4180 CSV with formula-injection protection and no signed URL leaks', () => {
    const csv = buildCbtFeedbackCsv(SAMPLE_REPORTS);

    assert.ok(csv.startsWith('\uFEFFid,category,severity,status,triage_bucket,'), 'Must include UTF-8 BOM and header');
    assert.ok(csv.endsWith('\r\n'), 'Must end with CRLF');
    // Formula injection cells must be neutralized with leading single quote
    assert.ok(csv.includes('"\'=cmd|'), 'Leading = formula payload must be quoted with leading apostrophe');
    assert.ok(csv.includes("'+Admin"), 'Leading + display name must be neutralized');
    // RFC 4180 double-quote escaping inside quoted field
    assert.ok(csv.includes('""저장""'), 'Embedded quotes must be doubled per RFC 4180');
    // Signed screenshot URLs / HMAC tokens must never appear in CSV export
    assert.equal(csv.includes('SECRET_SIG'), false, 'Signed screenshot token must never leak into CSV export');
    assert.ok(csv.includes(',yes,2,'), 'Must record has_screenshot=yes and extra_attachment_count=2');
    assert.ok(csv.includes(',no,0,'), 'Must record has_screenshot=no and extra_attachment_count=0');

    // Control & zero-width prefix formula bypasses must be neutralized and tabs quoted
    const hardenedCsv = buildCbtFeedbackCsv([
      {
        id: 103,
        category: 'other',
        status: 'new',
        user_display_name: '\u0000=1+1',
        route: '\u200b=SUM(A1)',
        message: '\t=HYPERLINK("https://evil.example")',
      },
    ]);
    assert.ok(hardenedCsv.includes("'\u0000=1+1"), 'C0 control prefix before = must be neutralized');
    assert.ok(hardenedCsv.includes("'\u200b=SUM(A1)"), 'Zero-width prefix before = must be neutralized');
    assert.ok(hardenedCsv.includes('"\'\t=HYPERLINK('), 'Tab-prefixed formula cell must be both neutralized and quoted');
  });

  it('summarizes CBT feedback counts accurately without mutating input', () => {
    const snapshot = JSON.stringify(SAMPLE_REPORTS);
    const summary = summarizeCbtFeedbackReports(SAMPLE_REPORTS);

    assert.equal(summary.total, 2);
    assert.deepEqual(summary.byCategory, { bug: 1, improvement: 1, crash: 0, other: 0 });
    assert.deepEqual(summary.bySeverity, { p0_crash: 0, high: 1, normal: 1 });
    assert.equal(summary.byStatus.new, 1);
    assert.equal(summary.byStatus.resolved, 1);
    assert.equal(summary.byBucket.founder_required, 1);
    assert.equal(summary.byBucket.agent_auto, 1);
    assert.equal(JSON.stringify(SAMPLE_REPORTS), snapshot, 'Input array must not be mutated');
  });

  it('builds structured JSON export with summary counts and strips signed screenshot URLs', () => {
    const rawJson = buildCbtFeedbackJson(SAMPLE_REPORTS, {
      filter: 'all',
      searchQuery: '',
      totalCount: 2,
      exportedAt: '2026-12-02T13:00:00.000Z',
    });

    assert.equal(rawJson.includes('SECRET_SIG'), false, 'Signed screenshot URLs must be stripped from JSON export');
    const parsed = JSON.parse(rawJson);
    assert.equal(parsed.schemaVersion, 1);
    assert.equal(parsed.exportedAt, '2026-12-02T13:00:00.000Z');
    assert.equal(parsed.filter, 'all');
    assert.equal(parsed.totalAvailable, 2);
    assert.equal(parsed.exportedCount, 2);
    assert.equal(parsed.summary.total, 2);
    assert.equal(parsed.reports.length, 2);
    assert.equal(parsed.reports[0].id, 101);
    assert.equal(parsed.reports[0].hasScreenshot, true);
    assert.equal(parsed.reports[0].extraAttachmentCount, 2);
    assert.equal(parsed.reports[0].screenshotUrl, undefined);
  });

  it('formats deterministic export filenames for CSV and JSON', () => {
    const fixedDate = new Date('2026-12-02T13:20:00.000Z');
    assert.equal(buildCbtFeedbackExportFilename('csv', fixedDate), 'ainvtry-cbt-feedback-2026-12-02.csv');
    assert.equal(buildCbtFeedbackExportFilename('json', fixedDate), 'ainvtry-cbt-feedback-2026-12-02.json');
  });
});

describe('Cloud Run Secret Binding Resolver (Auto-Preserve & Auto-Detect CBT_BATCH_API_TOKEN)', () => {
  it('returns the 9 base secrets cleanly when no optional secrets are provisioned yet', () => {
    const result = resolveCloudRunSecretBindings({
      existingServiceJson: null,
      enabledSecretNames: [],
      explicitEnableCbtBatch: false,
    });

    assert.equal(result.bindings.length, BASE_CLOUD_RUN_SECRETS.length);
    assert.equal(result.cbtBatchBound, false);
    assert.equal(result.spec.includes('CBT_BATCH_API_TOKEN='), false);
    assert.ok(result.spec.includes('DATABASE_URL=AINVENTORY_DATABASE_URL:latest'));
  });

  it('preserves CBT_BATCH_API_TOKEN and other optional secrets already mounted on live Cloud Run', () => {
    const existingServiceJson = {
      spec: {
        template: {
          spec: {
            containers: [
              {
                env: [
                  {
                    name: 'CBT_BATCH_API_TOKEN',
                    valueFrom: {
                      secretKeyRef: {
                        name: 'AINVENTORY_CBT_BATCH_API_TOKEN',
                        key: 'latest',
                      },
                    },
                  },
                  {
                    name: 'TOSS_SECRET_KEY',
                    valueFrom: {
                      secretKeyRef: {
                        name: 'AINVENTORY_TOSS_SECRET_KEY',
                        key: 'latest',
                      },
                    },
                  },
                  {
                    name: 'NODE_ENV',
                    value: 'production',
                  },
                ],
              },
            ],
          },
        },
      },
    };

    const mounted = extractMountedSecretBindings(existingServiceJson);
    assert.equal(mounted.length, 2);

    const result = resolveCloudRunSecretBindings({
      existingServiceJson,
      enabledSecretNames: [],
      explicitEnableCbtBatch: false,
    });

    assert.equal(result.cbtBatchBound, true);
    assert.ok(result.spec.includes('CBT_BATCH_API_TOKEN=AINVENTORY_CBT_BATCH_API_TOKEN:latest'));
    assert.ok(result.spec.includes('TOSS_SECRET_KEY=AINVENTORY_TOSS_SECRET_KEY:latest'));
  });

  it('auto-binds CBT_BATCH_API_TOKEN when enabled in GCP Secret Manager or explicitly opted in', () => {
    const bySecretManager = resolveCloudRunSecretBindings({
      existingServiceJson: null,
      enabledSecretNames: ['AINVENTORY_CBT_BATCH_API_TOKEN'],
      explicitEnableCbtBatch: false,
    });
    assert.equal(bySecretManager.cbtBatchBound, true);
    assert.ok(bySecretManager.spec.includes('CBT_BATCH_API_TOKEN=AINVENTORY_CBT_BATCH_API_TOKEN:latest'));

    const byFlag = resolveCloudRunSecretBindings({
      existingServiceJson: null,
      enabledSecretNames: [],
      explicitEnableCbtBatch: true,
    });
    assert.equal(byFlag.cbtBatchBound, true);
    assert.ok(byFlag.spec.includes('CBT_BATCH_API_TOKEN=AINVENTORY_CBT_BATCH_API_TOKEN:latest'));
  });

  it('auto-binds Mooncrew HQ optional secrets when enabled in GCP Secret Manager', () => {
    const res = resolveCloudRunSecretBindings({
      existingServiceJson: null,
      enabledSecretNames: [
        'AINVENTORY_HQ_OAUTH_STATE_SECRET',
        'AINVENTORY_HQ_CREDENTIAL_ENC_KEY',
        'AINVENTORY_HQ_AUDIT_HASH_SALT',
        'AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY',
      ],
      explicitEnableCbtBatch: false,
    });
    assert.ok(res.spec.includes('HQ_OAUTH_STATE_SECRET=AINVENTORY_HQ_OAUTH_STATE_SECRET:latest'));
    assert.ok(res.spec.includes('HQ_CREDENTIAL_ENC_KEY=AINVENTORY_HQ_CREDENTIAL_ENC_KEY:latest'));
    assert.ok(res.spec.includes('HQ_AUDIT_HASH_SALT=AINVENTORY_HQ_AUDIT_HASH_SALT:latest'));
    assert.ok(res.spec.includes('HQ_DO_INTERNAL_SIGNING_KEY=AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY:latest'));
  });
});

describe('CBT Triage Backfill (--all-pending) & Pipeline Wiring Contracts', () => {
  it('parses --all-pending CLI flag in cbt-triage-batch.mjs', () => {
    const parsed = parseCliArgs(['--all-pending', '--dry-run', '--out', '/tmp/triage.json']);
    assert.equal(parsed.includeAllPending, true);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.outPath, '/tmp/triage.json');
  });

  it('omits ?since= query when includeAllPending=true and sinceIso is empty', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = async (url: string | URL) => {
      requestedUrls.push(String(url));
      return new Response(
        JSON.stringify({
          ok: true,
          sinceIso: '2026-11-01T00:00:00.000Z',
          count: 0,
          reports: [],
          healthStats: { totalReportsSince: 0, pendingDigestCount: 0, openCritical: 0 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const result = await runTriageBatch({
      apiBaseUrl: 'https://ainvtry.com',
      batchApiToken: 'test-batch-token-1234',
      includeAllPending: true,
      dryRun: true,
      fetchImpl: mockFetch as typeof fetch,
    });

    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(requestedUrls.length, 1);
    assert.equal(requestedUrls[0], 'https://ainvtry.com/api/admin/cbt-feedback/batch');
  });

  it('wires CSV/JSON export controls in AdminCbtFeedbackPanel.tsx within the 800-line ceiling', () => {
    const src = readText('src/components/admin/AdminCbtFeedbackPanel.tsx');

    assert.match(src, /buildCbtFeedbackCsv/);
    assert.match(src, /buildCbtFeedbackJson/);
    assert.match(src, /buildCbtFeedbackExportFilename/);
    assert.match(src, /data-cbt-feedback-export-csv="true"/);
    assert.match(src, /data-cbt-feedback-export-json="true"/);
    assert.match(src, /CSV 내보내기/);
    assert.match(src, /JSON 내보내기/);
    assert.match(src, /Export CSV/);
    assert.match(src, /Export JSON/);
    assert.ok(src.split('\n').length <= 800, 'AdminCbtFeedbackPanel.tsx must remain <= 800 lines');
  });

  it('wires dynamic secret resolution in deploy-cloud-run.yml, --all-pending in cbt-daily-triage.yml, and worker proxy headers', () => {
    const deployYml = readText('.github/workflows/deploy-cloud-run.yml');
    assert.match(deployYml, /scripts\/resolve-cloud-run-secrets\.mjs/);
    assert.match(deployYml, /--list-optional/);
    assert.match(deployYml, /--update-secrets="\$\{SECRETS_SPEC\}"/);
    assert.match(deployYml, /AINVENTORY_CBT_BATCH_API_TOKEN/);

    const listedOptional = execFileSync(
      'node',
      [path.join(REPO_ROOT, 'scripts/resolve-cloud-run-secrets.mjs'), '--list-optional'],
      { encoding: 'utf8' }
    );
    assert.ok(listedOptional.includes('AINVENTORY_CBT_BATCH_API_TOKEN'));

    const triageYml = readText('.github/workflows/cbt-daily-triage.yml');
    assert.match(triageYml, /include_all_pending:/);
    assert.match(triageYml, /--all-pending/);

    const workerSrc = readText('worker/index.js');
    assert.match(workerSrc, /'x-cbt-batch-token'/);
    assert.match(workerSrc, /'x-ops-token'/);

    const setupScriptPath = path.join(REPO_ROOT, 'scripts/setup-cbt-batch-sync.sh');
    assert.ok(fs.existsSync(setupScriptPath), 'scripts/setup-cbt-batch-sync.sh must exist');
    const setupSrc = readText('scripts/setup-cbt-batch-sync.sh');
    assert.match(setupSrc, /--rotate/);
    execFileSync('bash', ['-n', setupScriptPath], { stdio: 'pipe' });
  });

  it('counts every category by its own name and an unknown one as other', () => {
    const summary = summarizeCbtFeedbackReports(
      ['bug', 'improvement', 'crash', 'other', 'unknown'].map((category, i) => ({
        ...SAMPLE_REPORTS[0],
        id: 200 + i,
        category,
      }))
    );
    assert.deepEqual(summary.byCategory, { bug: 1, improvement: 1, crash: 1, other: 2 });
  });
});
