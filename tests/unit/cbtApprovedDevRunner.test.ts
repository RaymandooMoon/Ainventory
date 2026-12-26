import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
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
  dispatchCbtInstantTriageWorkflow,
  renderApprovalLandingPageHtml,
} from '../../server/cbtApprovalService.js';
import {
  buildIssueMarkdown,
  classifyFeedbackHeuristic,
  inferSuspectedFiles,
  parseCliArgs as parseTriageCliArgs,
  runTriageBatch,
} from '../../scripts/cbt-triage-batch.mjs';
import {
  renderDailyDigestEmail,
  sendDailyDigest,
} from '../../scripts/cbt-daily-digest.mjs';
import {
  applyExactEdits,
  buildScrubbedVerificationEnv,
  buildSmartFileContext,
  detectDeployTargets,
  extractFocusedVerificationError,
  isSafeEditableRepoFile,
  recordDeployOutcome,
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
      assert.ok(!issueMd.includes(triage.improvementPlan.rootCauseKo), 'The plan stays out of the public issue');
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
      report: { ...report, founder_note: '하단 문구 즉시 반영해 주세요' },
      approvalMode: 'auto_deploy',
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
      },
    });
    assert.match(calls[1].url, /\/issues\/22\/labels$/);
    assert.deepEqual(calls[1].body, { labels: ['antigravity:dispatched'] });
    assert.match(calls[2].url, /\/issues\/22\/comments$/);
    assert.doesNotMatch(String(calls[2].body.body), /하단 문구/, 'The founder note stays out of the public comment');
    assert.doesNotMatch(JSON.stringify(calls), /하단 문구/, 'The founder note never leaves for GitHub');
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
    assert.equal(isSafeEditableRepoFile('server/routes/mapsRoutes.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/routes/newsletterRoutes.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/routes/newsletterSupport.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/routes/authOAuthRoutes.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/routes/authAccountProfileRoutes.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/routes/adminCoreRoutes.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/garmentMediaHelpers.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/idempotencyStore.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/economyLedgerService.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/economyLedgerValidation.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/routes/authLegacyAndLoginRoutes.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/routes/authSessionAndUserStateRoutes.js', REPO_ROOT), false);
    assert.equal(isSafeEditableRepoFile('server/routes/garmentIngestRoutes.js', REPO_ROOT), true);
    assert.equal(isSafeEditableRepoFile('server/routes/garmentCrudRoutes.js', REPO_ROOT), true);
    assert.equal(isSafeEditableRepoFile('server/routes/garmentItemRoutes.js', REPO_ROOT), true);
    assert.equal(isSafeEditableRepoFile('server/routes/shoppingRoutes.js', REPO_ROOT), true);
    assert.equal(isSafeEditableRepoFile('server/routes/outfitRoutes.js', REPO_ROOT), true);
    assert.equal(isSafeEditableRepoFile('server/routes/calendarRoutes.js', REPO_ROOT), true);
    assert.equal(isSafeEditableRepoFile('server/routes/packingListRoutes.js', REPO_ROOT), true);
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

    const largeSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/SkinToneAnalysisModal.jsx'),
      'utf8'
    );
    const fullCtx = buildSmartFileContext(
      'src/components/SkinToneAnalysisModal.jsx',
      largeSource,
      { message: '얼굴 다시 등록한뒤에 캐릭터가 안만들어져요', route: '/app#outfits' },
      null,
      ''
    );
    assert.equal(fullCtx.file, 'src/components/SkinToneAnalysisModal.jsx');
    assert.equal(fullCtx.windowed, false);
    assert.equal(fullCtx.content.length, largeSource.length);

    const hugeSynthetic = `${'const paddingLine = 1;\n'.repeat(18000)}function handleAvatarFaceReset() { return true; }\n`;
    const windowedCtx = buildSmartFileContext(
      'src/components/HugeDemo.jsx',
      hugeSynthetic,
      { message: '얼굴 다시 등록한뒤에 캐릭터가 안만들어져요', route: '/app#outfits' },
      null,
      ''
    );
    assert.equal(windowedCtx.windowed, true);
    assert.match(windowedCtx.content, /verbatim lines/);
    assert.match(windowedCtx.content, /handleAvatarFaceReset/);

    const verboseTap = [
      'TAP version 13',
      '    # Subtest: avatar re-registration resets stale character state',
      '    not ok 42 - avatar re-registration resets stale character state',
      '      ---',
      '      error: Expected true to equal false',
      '      ...',
      ...Array.from({ length: 180 }, (_, idx) => `ok ${idx + 50} - unrelated passing test ${idx}\n  ---\n  duration_ms: 1.0\n  ...`),
    ].join('\n');
    const focused = extractFocusedVerificationError(verboseTap, 'test:unit');
    assert.match(focused, /not ok 42 - avatar re-registration/);
    assert.match(focused, /Expected true to equal false/);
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
      const mockFetch = (async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.endsWith('/api/admin/cbt-feedback/1')) {
          return new Response(
            JSON.stringify({ ok: true, report: { id: 1, aiProcessingConsent: true } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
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
        apiBaseUrl: 'https://ainvtry.com',
        batchApiToken: testCredential,
        fetchImpl: mockFetch,
        report: {
          aiProcessingConsent: true,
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
    assert.match(devWorkflow, /uses: actions\/configure-pages@v5/);
    assert.equal(
      (devWorkflow.match(/Deploy to GitHub Pages/g) || []).length,
      1,
      'deploy-pages step must appear exactly once without duplicated YAML lines'
    );
    assert.ok(
      !devWorkflow.split('\n').some((line) => /^[^\s#]/.test(line) && !/^[a-zA-Z0-9_-]+:/.test(line)),
      'cbt-approved-dev-deploy.yml must not contain stray top-level non-YAML lines'
    );
    assert.match(devWorkflow, /secrets\.GEMINI_API_KEY \|\| secrets\.VITE_GEMINI_API_KEY/);

    const triageWorkflow = fs.readFileSync(
      path.join(REPO_ROOT, '.github/workflows/cbt-daily-triage.yml'),
      'utf8'
    );
    assert.match(triageWorkflow, /secrets\.GEMINI_API_KEY \|\| secrets\.VITE_GEMINI_API_KEY/);
    assert.match(triageWorkflow, /report_id:/);
    assert.match(triageWorkflow, /format\('report-\{0\}', inputs\.report_id\)/);
    assert.match(triageWorkflow, /\^\[\s*0-9\s*\]\+\$/);
    assert.match(triageWorkflow, /--report-id "\$REPORT_ID"/);
  });
});

describe('Deploy result of an approved CBT fix', () => {
  const sha = 'a'.repeat(40);
  const unused = ['unit', 'test', 'credential'].join('-');
  const workflow = () =>
    fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/cbt-approved-dev-deploy.yml'), 'utf8');

  async function record(options: Record<string, unknown>, storeStatus = 200) {
    const stored: Record<string, unknown>[] = [];
    let email = { subject: '', text: '', html: '' };
    const result = await recordDeployOutcome({
      reportId: 7,
      apiBaseUrl: 'https://api.example.com',
      batchApiToken: unused,
      resendApiKey: unused,
      toEmail: 'owner@example.com',
      commitSha: sha,
      ...options,
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        if (String(url).includes('resend')) email = JSON.parse(String(init?.body));
        if (init?.method === 'PATCH') {
          stored.push(JSON.parse(String(init.body)));
          return new Response('{}', { status: storeStatus });
        }
        return new Response(JSON.stringify({ report: { id: 7, triageSummary: '요약' } }), { status: 200 });
      }) as typeof fetch,
    });
    return { result, stored, email };
  }

  test('stores deployed only when every changed target was deployed', async () => {
    const { result, stored, email } = await record({ backendChanged: 'true', backendResult: 'success' });
    assert.equal(result.ok, true);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].status, 'deployed');
    assert.equal(stored[0].approvalStatus, 'deployed');
    assert.equal(stored[0].deployCommitSha, sha);
    assert.ok(Date.parse(String(stored[0].deployedAt)) > 0);
    assert.match(email.subject, /배포 반영 완료/);
    assert.match(email.text, /Cloud Run\): 배포 성공/);
  });

  test('a failed, skipped, cancelled or unknown deploy is never stored as deployed', async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ backendChanged: 'true', backendResult: 'failure', frontendChanged: 'true', frontendResult: 'success' }, /배포 실패/],
      [{ backendChanged: 'true', backendResult: 'skipped' }, /배포가 실행되지 않음/],
      [{ frontendChanged: 'true', frontendResult: 'cancelled' }, /배포 취소됨/],
      [{ frontendChanged: 'true', frontendResult: '' }, /결과를 알 수 없음/],
      [{ backendChanged: 'true', backendResult: 'success', commitSha: '' }, /병합 커밋 번호 없음/],
      [{}, /배포할 대상 없음/],
      // GitHub Pages is a copy: this run cannot know whether ainvtry.com shows the web change.
      [{ backendChanged: 'true', backendResult: 'success', frontendChanged: 'true', frontendResult: 'success' },
        /웹\(GitHub Pages\): 배포 성공, ainvtry\.com 웹 화면 반영은 이 실행에서 확인하지 않음/],
    ];
    for (const [options, reason] of cases) {
      const { result, stored, email } = await record(options);
      assert.equal(result.ok, false);
      assert.deepEqual(stored, [{ status: 'needs_founder', approvalStatus: 'failed' }]);
      assert.match(email.subject, /배포 확인 안 됨/);
      assert.match(email.text, reason);
    }
  });

  test('a deploy that could not be stored is not ok', async () => {
    const { result } = await record({ backendChanged: 'true', backendResult: 'success' }, 503);
    assert.deepEqual({ ok: result.ok, recorded: result.recorded }, { ok: false, recorded: false });
  });

  test('the record step is red without a confirmed deploy and prints fixed words only', () => {
    const run = spawnSync(process.execPath, ['scripts/cbt-approved-dev-runner.mjs', '--record-deploy'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, REPORT_ID: '7', COMMIT_SHA: sha, BACKEND_CHANGED: 'true', BACKEND_RESULT: 'skipped' },
    });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /Report #7 -> deploy_unconfirmed recorded=false\n::error::병합됐지만/);
  });

  test('both deploy jobs use the merged commit, never the newest main, and stop without it', () => {
    const jobs = workflow().split(/\n(?= {2}[a-z-]+:\n)/);
    for (const name of ['deploy-cloud-run', 'deploy-pages']) {
      const job = jobs.find((part) => part.startsWith(`  ${name}:`)) || '';
      assert.match(job, /needs\.antigravity-dev\.outputs\.commit_sha != ''/, name);
      assert.deepEqual(job.match(/^ +ref: .*$/gm)?.map((line) => line.trim()), ['ref: ${{ needs.antigravity-dev.outputs.commit_sha }}'], name);
    }
    const recordJob = jobs.find((part) => part.startsWith('  record-deploy:')) || '';
    assert.match(recordJob, /needs: \[antigravity-dev, deploy-cloud-run, deploy-pages\]/);
    assert.match(recordJob, /if: always\(\) && needs\.antigravity-dev\.outputs\.merged == 'true'/);
    assert.match(recordJob, /--record-deploy/);
  });

  test('the Cloud Run step never replaces a later live commit with the approved older one', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbt-deploy-order-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bin = path.join(dir, 'bin');
    const work = path.join(dir, 'work');
    fs.mkdirSync(bin);
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(dir, 'origin.git')]);
    execFileSync('git', ['clone', '-q', path.join(dir, 'origin.git'), work], { stdio: 'pipe' });
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: work, encoding: 'utf8', stdio: 'pipe' }).trim();
    git('checkout', '-q', '-B', 'main');
    const shas = ['before', 'approved', 'later'].map((name) => {
      git('commit', '-q', '--allow-empty', '-m', name);
      return git('rev-parse', 'HEAD');
    });
    git('push', '-q', 'origin', 'main');
    git('checkout', '-q', shas[1]);

    const script = (workflow().split('        id: deploy\n')[1] || '')
      .split('        run: |\n')[1]
      .split(/\n\n {2}[a-z-]+:\n/)[0]
      .replace(/^ {10}/gm, '')
      .replace(/\$\{\{[^}]*\}\}/g, 'image');
    const calls = path.join(dir, 'calls');
    // `run deploy` moves the visitors to the approved commit unless the revision is stuck.
    fs.writeFileSync(
      path.join(bin, 'gcloud'),
      `#!/bin/bash
case "$1 $2 $3" in
  "run deploy "*) echo deploy >> "${calls}"; [ -e "${dir}/stuck" ] || cp "${dir}/after.json" "${dir}/revision.json";;
  "run services describe") [ -e "${dir}/unreadable" ] && exit 1; case "$*" in *--format=json*) cat "${dir}/service.json";; esac;;
  "run revisions describe") [ "$4" = r1 ] && cat "${dir}/revision.json";;
esac
exit 0
`,
      { mode: 0o755 }
    );
    for (const name of ['node', 'curl']) fs.writeFileSync(path.join(bin, name), '#!/bin/bash\nexit 0\n', { mode: 0o755 });

    const revision = (sha: string) => JSON.stringify({ spec: { containers: [{ image: `host/project/repo/api:${sha}` }] } });
    const deploy = (liveSha: string, flags: string[] = [], traffic = [{ revisionName: 'r1', percent: 100 }]) => {
      fs.rmSync(calls, { force: true });
      for (const flag of ['stuck', 'unreadable']) {
        if (flags.includes(flag)) fs.writeFileSync(path.join(dir, flag), '');
        else fs.rmSync(path.join(dir, flag), { force: true });
      }
      fs.writeFileSync(path.join(dir, 'revision.json'), revision(liveSha));
      fs.writeFileSync(path.join(dir, 'after.json'), revision(shas[1]));
      // The template names a newer image: what counts is the revision that the visitors get.
      fs.writeFileSync(
        path.join(dir, 'service.json'),
        JSON.stringify({ status: { traffic }, spec: { template: { spec: { containers: [{ image: `host/project/repo/api:${shas[2]}` }] } } } })
      );
      const run = spawnSync('bash', ['-c', script], {
        cwd: work,
        encoding: 'utf8',
        env: {
          PATH: `${bin}:${process.env.PATH}`, HOME: dir, GCP_PROJECT_ID: 'p', GCP_REGION: 'r', RUN_SERVICE: 's',
          RUNTIME_SA: 'a', DEPLOY_SA: 'a', SQL_CONN: '', GCS_PRIVATE: 'g', GCS_SCRATCH: 'g', CBT_BATCH_SECRET_ENABLED: 'false',
        },
      });
      return { code: run.status, deployed: fs.existsSync(calls), stderr: run.stderr };
    };

    assert.deepEqual(deploy(shas[0]), { code: 0, deployed: true, stderr: '' });
    assert.deepEqual(deploy(shas[2]), { code: 0, deployed: false, stderr: '' });
    assert.deepEqual(deploy('b'.repeat(40)), { code: 1, deployed: false, stderr: '' }, 'unknown live commit');
    assert.deepEqual(deploy(shas[0], ['unreadable']), { code: 1, deployed: false, stderr: '' }, 'the service could not be read');
    assert.deepEqual(deploy('latest'), { code: 1, deployed: false, stderr: '' }, 'an image without a commit');
    assert.equal(deploy(shas[0], [], [{ revisionName: 'r1', percent: 50 }, { revisionName: 'r0', percent: 50 }]).code, 1, 'split visitors');
    assert.deepEqual(deploy(shas[0], ['stuck']), { code: 1, deployed: true, stderr: '' }, 'the visitors stayed on the old one');
  });
});

describe('Instant per-report CBT triage trigger & duplicate-free daily digest', () => {
  test('dispatchCbtInstantTriageWorkflow enforces env guards and dispatches cbt-daily-triage.yml with report_id', async () => {
    const dispatchCred = ['unit', 'test', 'dispatch', 'cred'].join('_');

    const badId = await dispatchCbtInstantTriageWorkflow({
      reportId: 0,
      env: { GITHUB_ACTIONS_DISPATCH_TOKEN: dispatchCred },
    });
    assert.equal(badId.dispatched, false);
    assert.equal(badId.reason, 'invalid_report_id');

    const testEnvSkipped = await dispatchCbtInstantTriageWorkflow({
      reportId: 42,
      env: { NODE_ENV: 'test', GITHUB_ACTIONS_DISPATCH_TOKEN: dispatchCred },
    });
    assert.equal(testEnvSkipped.dispatched, false);
    assert.equal(testEnvSkipped.reason, 'skipped_in_test_env');

    const disabledSkipped = await dispatchCbtInstantTriageWorkflow({
      reportId: 42,
      env: {
        NODE_ENV: 'production',
        CBT_INSTANT_TRIAGE_ON_SUBMIT: 'false',
        GITHUB_ACTIONS_DISPATCH_TOKEN: dispatchCred,
      },
    });
    assert.equal(disabledSkipped.dispatched, false);
    assert.equal(disabledSkipped.reason, 'instant_triage_disabled');

    const missingToken = await dispatchCbtInstantTriageWorkflow({
      reportId: 42,
      env: { NODE_ENV: 'production' },
    });
    assert.equal(missingToken.dispatched, false);
    assert.equal(missingToken.reason, 'missing_github_dispatch_token');

    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const mockFetch = (async (url: string | URL, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: String(init?.method || 'GET'),
        body: init?.body ? JSON.parse(String(init.body)) : {},
      });
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const ok = await dispatchCbtInstantTriageWorkflow({
      reportId: 42,
      env: {
        NODE_ENV: 'production',
        GITHUB_REPOSITORY: 'RaymandooMoon/Ainventory',
        GITHUB_ACTIONS_DISPATCH_TOKEN: dispatchCred,
      },
      fetchImpl: mockFetch,
    });
    assert.equal(ok.dispatched, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /actions\/workflows\/cbt-daily-triage\.yml\/dispatches$/);
    assert.deepEqual(calls[0].body, {
      ref: 'main',
      inputs: {
        report_id: '42',
        dry_run: 'false',
      },
    });
  });

  test('runTriageBatch single-report mode normalizes snake_case fields, sets mode=instant, and skips already-digested reports', async () => {
    const cli = parseTriageCliArgs(['--report-id', '42', '--dry-run']);
    assert.equal(cli.reportId, 42);
    assert.equal(cli.dryRun, true);
    assert.throws(() => parseTriageCliArgs(['--report-id', 'abc']), /Invalid --report-id/);

    const batchCred = ['unit', 'test', 'batch', 'cred'].join('_');
    const fetchedUrls: string[] = [];
    const mockFetchUnsent = (async (url: string | URL) => {
      const target = String(url);
      fetchedUrls.push(target);
      if (target.endsWith('/api/admin/cbt-feedback/42')) {
        return new Response(
          JSON.stringify({
            ok: true,
            report: {
              aiProcessingConsent: true,
              id: 42,
              user_display_name: 'Moon Raymond',
              category: 'improvement',
              severity: 'normal',
              message: '설정을 변경해도 하단 문구는 바뀌지 않음',
              route: '/app#outfits',
              viewport: '411x862',
              device_info: 'Android Chrome',
              app_version: '0.1.0-cbt',
              digest_sent_at: null,
              approvalUrl: 'https://ainvtry.com/api/admin/cbt-feedback/42/approve?sig=ok&exp=1999999999000',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (target.endsWith('/api/admin/cbt-feedback/daily-health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            healthStats: { totalReports24h: 1, crashCount24h: 0, activeTesters24h: 1, aiUsage: { totalCalls: 2 } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const unsentResult = await runTriageBatch({
      apiBaseUrl: 'https://ainvtry.com',
      batchApiToken: batchCred,
      reportId: 42,
      dryRun: true,
      fetchImpl: mockFetchUnsent,
    });
    assert.equal(unsentResult.skipped, false);
    assert.equal(unsentResult.mode, 'instant');
    assert.equal(unsentResult.reportId, 42);
    assert.equal(unsentResult.totals.total, 1);
    assert.equal(unsentResult.founderItems[0].userDisplayName, 'Moon Raymond');
    assert.equal(unsentResult.founderItems[0].deviceInfo, 'Android Chrome');
    assert.ok(fetchedUrls.some((u) => u.endsWith('/api/admin/cbt-feedback/42')));

    const mockFetchAlreadySent = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          report: {
            id: 42,
            category: 'improvement',
            message: '이미 발송된 제보',
            digest_sent_at: '2026-12-02T01:00:00.000Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const skippedDuplicate = await runTriageBatch({
      apiBaseUrl: 'https://ainvtry.com',
      batchApiToken: batchCred,
      reportId: 42,
      dryRun: true,
      fetchImpl: mockFetchAlreadySent,
    });
    assert.equal(skippedDuplicate.skipped, true);
    assert.equal(skippedDuplicate.skipReason, 'report_already_digested');
    assert.equal(skippedDuplicate.mode, 'instant');
  });

  test('renderDailyDigestEmail & sendDailyDigest produce focused instant email and mark digest_sent_at without fetching retention', async () => {
    const triage = classifyFeedbackHeuristic({
      id: 42,
      category: 'improvement',
      route: '/app#outfits',
      message: '설정을 변경해도 하단 문구는 바뀌지 않음',
    });
    const item = {
      id: 42,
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
      approvalUrl: 'https://ainvtry.com/api/admin/cbt-feedback/42/approve?sig=oksig&exp=1999999999000',
    };

    const rendered = renderDailyDigestEmail({
      mode: 'instant',
      dateKst: '2026-12-02',
      founderItems: [item],
    });
    assert.match(rendered.subject, /^\[iNVTRY CBT 즉시 제보\] #42 개선 제안 · /);
    assert.match(rendered.html, /iNVTRY CBT · INSTANT REPORT · 2026-12-02/);
    assert.match(rendered.html, /새 CBT 제보 #42이 접수되었습니다\./);
    assert.match(rendered.html, /✓ 승인 · 안티 개발·배포/);
    assert.ok(!rendered.html.includes('한눈에 보는 요약'), 'Instant email should omit daily 5-KPI strip');
    assert.ok(!rendered.html.includes('안티 자동 처리 후보 항목은 없습니다'), 'Instant email should omit empty agent section');
    assert.match(rendered.text, /승인 · 안티 개발·배포: https:\/\/ainvtry\.com\/api\/admin\/cbt-feedback\/42\/approve/);

    const emptySkip = await sendDailyDigest({
      triageData: {
        mode: 'instant',
        dateKst: '2026-12-02',
        founderItems: [],
        agentAutoItems: [],
        prItems: [],
      },
      dryRun: true,
    });
    assert.equal(emptySkip.skipped, true);
    assert.equal(emptySkip.skipReason, 'instant_report_empty');

    const calledUrls: string[] = [];
    const mockDeliveryFetch = (async (url: string | URL) => {
      calledUrls.push(String(url));
      return new Response(JSON.stringify({ id: 'email_instant_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const mailCred = ['unit', 'test', 'mail', 'cred'].join('_');
    const batchCred = ['unit', 'test', 'batch', 'cred'].join('_');
    const delivered = await sendDailyDigest({
      triageData: {
        mode: 'instant',
        dateKst: '2026-12-02',
        founderItems: [item],
        agentAutoItems: [],
        prItems: [],
      },
      includeRetentionSummary: true,
      resendApiKey: mailCred,
      apiBaseUrl: 'https://ainvtry.com',
      batchApiToken: batchCred,
      fetchImpl: mockDeliveryFetch,
    });
    assert.equal(delivered.sent, true);
    assert.equal(delivered.mode, 'instant');
    assert.equal(delivered.markedDigestCount, 1);
    assert.ok(!calledUrls.some((u) => u.includes('/api/admin/cbt-analytics')), 'Instant mode must skip 30-day retention query');
    assert.ok(calledUrls.some((u) => u.endsWith('/api/admin/cbt-feedback/42/triage')));
  });
});
