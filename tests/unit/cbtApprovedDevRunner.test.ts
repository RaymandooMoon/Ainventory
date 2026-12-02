import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  buildSignedFeedbackApprovalUrl,
  signFeedbackApprovalToken,
  signFeedbackScreenshotToken,
  verifyFeedbackApprovalToken,
} from '../../server/cbtFeedbackService.js';
import {
  dispatchAntigravityDevWorkflow,
  renderApprovalLandingPageHtml,
} from '../../server/cbtApprovalService.js';
import {
  buildIssueMarkdown,
  classifyFeedbackHeuristic,
  inferSuspectedFiles,
} from '../../scripts/cbt-triage-batch.mjs';
import { renderDailyDigestEmail } from '../../scripts/cbt-daily-digest.mjs';
import {
  applyExactEdits,
  buildScrubbedVerificationEnv,
  detectDeployTargets,
  isSafeEditableRepoFile,
  renderDevOutcomeEmail,
  runApprovedDevPipeline,
} from '../../scripts/cbt-approved-dev-runner.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

// [UPM-OPS-04] CBT improvement plan, founder 1-click approval & Antigravity autonomous dev/deploy
describe('CBT improvement plan, approval tokens, and email CTA rendering', () => {
  test('signs and verifies 7-day approval tokens with domain separation from screenshot tokens', () => {
    const env = { CBT_BATCH_API_TOKEN: 'test-approval-signing-secret-123456' };
    const approval = signFeedbackApprovalToken(42, 60_000, env);
    assert.ok(approval);
    assert.equal(verifyFeedbackApprovalToken(42, approval.sig, approval.exp, env), true);
    assert.equal(verifyFeedbackApprovalToken(43, approval.sig, approval.exp, env), false);
    assert.equal(verifyFeedbackApprovalToken(42, `${approval.sig}x`, approval.exp, env), false);
    assert.equal(verifyFeedbackApprovalToken(42, approval.sig, Date.now() - 1000, env), false);

    // Screenshot token must NEVER validate as an approval token
    const shot = signFeedbackScreenshotToken(42, 60_000, env);
    assert.ok(shot);
    assert.equal(verifyFeedbackApprovalToken(42, shot.sig, shot.exp, env), false);

    const url = buildSignedFeedbackApprovalUrl('https://ainvtry.com', 42, 60_000, env);
    assert.ok(url);
    assert.match(url, /^https:\/\/ainvtry\.com\/api\/admin\/cbt-feedback\/42\/approve\?sig=.+&exp=\d+$/);
  });

  test('maps /app#outfits and real CBT feedback symptoms to concrete improvement plans and suspected files', () => {
    const cases = [
      {
        id: 1,
        category: 'improvement',
        route: '/app#outfits',
        message: '설정을 변경해도 하단 문구는 바뀌지 않음',
        expectedFile: 'src/components/OutfitStudioView.jsx',
      },
      {
        id: 2,
        category: 'improvement',
        route: '/app#outfits',
        message: '바지는 인치를 선택할수 있도록 슬라이더로 변경해주세요.',
        expectedFile: 'src/components/AddGarmentModal.jsx',
      },
      {
        id: 3,
        category: 'improvement',
        route: '/app#outfits',
        message: '본인 사진 변경은 어디서 하나요',
        expectedFile: 'src/components/SkinToneAnalysisModal.jsx',
      },
      {
        id: 4,
        category: 'bug',
        route: '/app#outfits',
        message: '옷 빼입 넣입 선택할수있게 안나오고 생성되었어요',
        expectedFile: 'server/vtonService.js',
      },
    ];

    for (const c of cases) {
      const files = inferSuspectedFiles(c);
      assert.ok(
        files.includes(c.expectedFile),
        `Expected ${c.expectedFile} in inferred files for #${c.id}, got ${files.join(', ')}`
      );
      const triage = classifyFeedbackHeuristic(c);
      assert.ok(triage.improvementPlan, `Expected improvementPlan for #${c.id}`);
      assert.ok(triage.improvementPlan.rootCauseKo.length > 10);
      assert.ok(triage.improvementPlan.proposedFixKo.length > 10);
      assert.ok(triage.improvementPlan.implementationSteps.length >= 2);
      assert.ok(['low', 'medium', 'high'].includes(triage.improvementPlan.riskLevel));

      const issueMd = buildIssueMarkdown(c, triage);
      assert.match(issueMd, /### 안티 개선 방안 \(제안\)/);
      assert.match(issueMd, /antigravity:approved/);
    }
  });

  test('renders Korean category label, improvement plan, and approval CTA button in CBT daily digest email', () => {
    const triage = classifyFeedbackHeuristic({
      id: 1,
      category: 'improvement',
      route: '/app#outfits',
      message: '설정을 변경해도 하단 문구는 바뀌지 않음',
    });

    const { html, text } = renderDailyDigestEmail({
      dateKst: '2026-12-02',
      founderItems: [
        {
          id: 1,
          category: 'improvement',
          severity: 'normal',
          userDisplayName: 'Moon Raymond',
          route: '/app#outfits',
          viewport: '411x862',
          deviceInfo: 'Android Chrome',
          appVersion: '0.1.0-cbt',
          message: '설정을 변경해도 하단 문구는 바뀌지 않음',
          triageSummary: triage.summaryKo,
          triageRecommendation: triage.recommendationKo,
          triagePlan: triage.improvementPlan,
          approvalUrl: 'https://ainvtry.com/api/admin/cbt-feedback/1/approve?sig=oksig&exp=1999999999000',
          githubIssueUrl: 'https://github.com/RaymandooMoon/Ainventory/issues/22',
        },
      ],
      healthStats: { totalReports24h: 1, crashCount24h: 0, activeTesters24h: 2, aiUsage: { totalCalls: 0 } },
    });

    assert.match(html, /개선 제안/);
    assert.ok(!html.includes('>improvement<'), 'Should localize improvement category to Korean');
    assert.match(html, /개선 방안 \(안티 제안\)/);
    assert.match(html, /원인 추정/);
    assert.match(html, /수정 방향/);
    assert.match(html, /✓ 승인 · 안티 개발·배포/);
    assert.match(html, /https:\/\/ainvtry\.com\/api\/admin\/cbt-feedback\/1\/approve\?sig=oksig&amp;exp=1999999999000/);
    assert.match(text, /개선 방안:/);
    assert.match(text, /승인 · 안티 개발·배포: https:\/\/ainvtry\.com\/api\/admin\/cbt-feedback\/1\/approve/);
  });

  test('renders CSP-safe approval confirmation page with zero inline script tags and dispatches GitHub workflow', async () => {
    const report = {
      id: 22,
      category: 'improvement',
      severity: 'normal',
      user_display_name: 'Moon Raymond',
      route: '/app#outfits',
      app_version: '0.1.0-cbt',
      message: '설정을 변경해도 하단 문구는 바뀌지 않음',
      triage_summary: '[/app#outfits] 설정 변경 시 하단 문구 미갱신',
      triage_plan: {
        rootCauseKo: '설정 변경 상태가 하단 문구에 동기화되지 않습니다.',
        proposedFixKo: '단일 파생 상태로 연결합니다.',
        implementationSteps: ['상태 확인', '바인딩 수정', '검증 후 배포'],
        targetFiles: ['src/components/OutfitStudioView.jsx'],
        deployImpactKo: '프론트엔드 UI만 반영',
        riskLevel: 'low',
      },
      github_issue_url: 'https://github.com/RaymandooMoon/Ainventory/issues/22',
    };

    const html = renderApprovalLandingPageHtml({ report, sig: 'sig1', exp: '1999999999000' });
    assert.ok(!/<script\b/i.test(html), 'Approval confirmation page must not contain inline scripts (strict CSP)');
    assert.match(html, /method="POST"/);
    assert.match(html, /name="mode" value="auto_deploy"/);
    assert.match(html, /name="mode" value="pr_only"/);
    assert.match(html, /승인 · 안티 개발 및 배포 실행/);

    // Missing dispatch token returns clean fallback
    const missingTokenOutcome = await dispatchAntigravityDevWorkflow({
      report,
      approvalMode: 'auto_deploy',
      env: { GITHUB_REPOSITORY: 'RaymandooMoon/Ainventory' },
    });
    assert.equal(missingTokenOutcome.dispatched, false);
    assert.equal(missingTokenOutcome.reason, 'missing_github_dispatch_token');

    // Configured dispatch token triggers workflow_dispatch + issue label + audit comment
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const mockFetch = (async (url: string | URL, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: String(init?.method || 'GET'),
        body: init?.body ? JSON.parse(String(init.body)) : {},
      });
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const dispatchedOutcome = await dispatchAntigravityDevWorkflow({
      report,
      approvalMode: 'auto_deploy',
      founderNote: '하단 문구 즉시 반영해 주세요',
      env: {
        GITHUB_REPOSITORY: 'RaymandooMoon/Ainventory',
        GITHUB_ACTIONS_DISPATCH_TOKEN: 'ghp_mock_dispatch_token',
      },
      fetchImpl: mockFetch,
    });
    assert.equal(dispatchedOutcome.dispatched, true);
    assert.equal(calls.length, 3);
    assert.match(calls[0].url, /actions\/workflows\/cbt-approved-dev-deploy\.yml\/dispatches$/);
    assert.deepEqual(calls[0].body, {
      ref: 'main',
      inputs: {
        report_id: '22',
        approval_mode: 'auto_deploy',
        founder_note: '하단 문구 즉시 반영해 주세요',
      },
    });
    assert.match(calls[1].url, /\/issues\/22\/labels$/);
    assert.deepEqual(calls[1].body, { labels: ['antigravity:dispatched'] });
    assert.match(calls[2].url, /\/issues\/22\/comments$/);
  });
});

describe('Antigravity autonomous dev runner safety guardrails and self-healing loop', () => {
  test('enforces editable file guardrails, path canonicalization, scrubbed env, and deploy target detection', () => {
    assert.equal(isSafeEditableRepoFile('src/components/OutfitStudioView.jsx', REPO_ROOT), true);
    assert.equal(isSafeEditableRepoFile('server/vtonService.js', REPO_ROOT), true);
    assert.equal(isSafeEditableRepoFile('.github/workflows/cbt-daily-triage.yml', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('.oxlintrc.json', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/rbac.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/./rbac.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server//cbtApprovalService.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/api.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/start.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/cbtApprovalService.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('../outside.js', REPO_ROOT), false);

    const fixtureCred = ['test', 'placeholder', 'value'].join('-');
    const scrubbed = buildScrubbedVerificationEnv({
      PATH: '/usr/bin',
      HOME: '/home/runner',
      GITHUB_TOKEN: fixtureCred,
      GEMINI_API_KEY: fixtureCred,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: fixtureCred,
    });
    assert.equal(scrubbed.PATH, '/usr/bin');
    assert.equal(scrubbed.GITHUB_TOKEN, undefined);
    assert.equal(scrubbed.GEMINI_API_KEY, undefined);
    assert.equal(scrubbed.ACTIONS_ID_TOKEN_REQUEST_TOKEN, undefined);

    assert.deepEqual(detectDeployTargets(['src/components/OutfitStudioView.jsx']), {
      backendChanged: false,
      frontendChanged: true,
    });
    assert.deepEqual(detectDeployTargets(['server/vtonService.js']), {
      backendChanged: true,
      frontendChanged: false,
    });
    assert.deepEqual(detectDeployTargets(['src/utils/i18n.ts']), {
      backendChanged: true,
      frontendChanged: true,
    });
  });

  test('applies exact edits transactionally and self-heals on second verification attempt in dry-run', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-dev-runner-'));
    const sampleFile = path.join(tmpDir, 'src', 'components', 'DemoFooter.tsx');
    fs.mkdirSync(path.dirname(sampleFile), { recursive: true });
    fs.writeFileSync(sampleFile, "export const FOOTER = 'old label';\n", 'utf8');

    try {
      const badApply = applyExactEdits(
        [{ file: 'src/components/DemoFooter.tsx', find: 'nonexistent', replace: 'x' }],
        tmpDir
      );
      assert.equal(badApply.ok, false);

      let geminiCalls = 0;
      const mockFetch = (async () => {
        geminiCalls += 1;
        if (geminiCalls === 1) {
          // Discovery call
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify({ files: ['src/components/DemoFooter.tsx'] }) }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        // Attempt 1 returns broken label, Attempt 2 fixes it
        const nextReplace =
          geminiCalls === 2
            ? "export const FOOTER = 'broken label';"
            : "export const FOOTER = 'updated dynamic label';";
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        canImplement: true,
                        summaryKo: '하단 문구 상태 동기화 수정',
                        commitMessage: 'fix(cbt): sync footer label with settings',
                        edits: [
                          {
                            file: 'src/components/DemoFooter.tsx',
                            find: "export const FOOTER = 'old label';",
                            replace: nextReplace,
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const testCredential = ['unit', 'test', 'credential'].join('-');
      let verifyCalls = 0;
      const outcome = await runApprovedDevPipeline({
        repoRoot: tmpDir,
        dryRun: true,
        approvalMode: 'auto_deploy',
        geminiApiKey: testCredential,
        fetchImpl: mockFetch,
        report: {
          id: 1,
          category: 'improvement',
          route: '/app#outfits',
          message: '설정을 변경해도 하단 문구는 바뀌지 않음',
          triagePlan: {
            rootCauseKo: '하단 문구 미갱신',
            proposedFixKo: '동적 문구로 갱신',
            implementationSteps: ['문구 수정'],
            targetFiles: ['src/components/DemoFooter.tsx'],
            deployImpactKo: '프론트엔드 UI',
            riskLevel: 'low',
          },
        },
        runVerificationGate: () => {
          verifyCalls += 1;
          if (verifyCalls === 1) {
            return { ok: false, failedStep: 'test:unit', errorOutput: 'Expected dynamic label' };
          }
          return { ok: true, failedStep: null, errorOutput: '' };
        },
      });

      assert.equal(outcome.ok, true);
      assert.equal(outcome.dryRun, true);
      assert.equal(verifyCalls, 2);
      assert.deepEqual(outcome.changedFiles, ['src/components/DemoFooter.tsx']);
      assert.equal(
        fs.readFileSync(sampleFile, 'utf8'),
        "export const FOOTER = 'old label';\n",
        'Dry-run must cleanly restore edited files'
      );

      const email = renderDevOutcomeEmail({
        report: { id: 1, triageSummary: '하단 문구 동기화' },
        status: 'deployed',
        approvalMode: 'auto_deploy',
        summaryKo: outcome.summaryKo,
        changedFiles: outcome.changedFiles,
        prUrl: 'https://github.com/RaymandooMoon/Ainventory/pull/99',
        commitSha: 'abcdef1234567890',
      });
      assert.match(email.subject, /개발 및 프로덕션 배포 반영 완료/);
      assert.match(email.html, /abcdef1/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('wires cbt-approved-dev-deploy.yml and Gemini fallback secret in cbt-daily-triage.yml', () => {
    const devWorkflow = fs.readFileSync(
      path.join(REPO_ROOT, '.github/workflows/cbt-approved-dev-deploy.yml'),
      'utf8'
    );
    assert.match(devWorkflow, /workflow_dispatch:/);
    assert.match(devWorkflow, /antigravity:approved/);
    assert.match(devWorkflow, /scripts\/cbt-approved-dev-runner\.mjs/);
    assert.match(devWorkflow, /deploy-cloud-run:/);
    assert.match(devWorkflow, /deploy-pages:/);
    assert.match(devWorkflow, /secrets\.GEMINI_API_KEY \|\| secrets\.VITE_GEMINI_API_KEY/);

    const triageWorkflow = fs.readFileSync(
      path.join(REPO_ROOT, '.github/workflows/cbt-daily-triage.yml'),
      'utf8'
    );
    assert.match(triageWorkflow, /secrets\.GEMINI_API_KEY \|\| secrets\.VITE_GEMINI_API_KEY/);
  });
});
