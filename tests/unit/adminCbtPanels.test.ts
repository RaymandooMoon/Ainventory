import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { computeCbtAnalyticsReport } from '../../server/productAnalyticsService.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('Admin CBT Feedback & Gate Panels + App Shell Integration', () => {
  it('wires feedback and cbt_gate tabs into AdminManagementView.jsx while keeping existing tabs intact', () => {
    const src = readText('src/components/AdminManagementView.jsx');

    // Existing tabs remain intact
    assert.match(src, /data-admin-subtab="users"/);
    assert.match(src, /data-admin-subtab="roles"/);
    assert.match(src, /data-admin-subtab="newsletter"/);
    assert.match(src, /<AdminNewsletterPanel\b/);

    // New CBT tabs wired with bilingual labels
    assert.match(src, /import AdminCbtFeedbackPanel from '\.\/admin\/AdminCbtFeedbackPanel\.tsx';/);
    assert.match(src, /import AdminCbtGatePanel from '\.\/admin\/AdminCbtGatePanel\.tsx';/);
    assert.match(src, /data-admin-subtab="feedback"/);
    assert.match(src, /tx\(lang, 'CBT 피드백함', 'CBT Feedback'\)/);
    assert.match(src, /data-admin-subtab="cbt_gate"/);
    assert.match(src, /tx\(lang, 'CBT 초대 관리', 'CBT Invites'\)/);

    // Renders both panels and allows them to mount without waiting on /admin/roles
    assert.match(src, /subTab !== 'feedback'/);
    assert.match(src, /subTab !== 'cbt_gate'/);
    assert.match(src, /subTab === 'feedback'[\s\S]*?<AdminCbtFeedbackPanel\b/);
    assert.match(src, /subTab === 'cbt_gate'[\s\S]*?<AdminCbtGatePanel\b/);

    // Admin user creation payload sends both display_name and displayName cleanly
    const createUserIdx = src.indexOf("apiFetch('/admin/users'");
    assert.ok(createUserIdx > -1, 'POST /admin/users call must exist');
    const createPayloadSlice = src.slice(createUserIdx, createUserIdx + 360);
    assert.match(createPayloadSlice, /display_name:\s*resolvedDisplayName/);
    assert.match(createPayloadSlice, /displayName:\s*resolvedDisplayName/);
  });

  it('implements AdminCbtFeedbackPanel.tsx with triage API calls, 6 filter pills, and secure Blob screenshot lightbox', () => {
    const src = readText('src/components/admin/AdminCbtFeedbackPanel.tsx');

    // Uses Apple HIG monochrome admin styling classes matching AdminNewsletterPanel
    assert.match(src, /admin-console-panel admin-console-nl-panel/);
    assert.match(src, /admin-console-nl-filter-pill/);
    assert.match(src, /tabular-nums/);

    // Fetches list and patches triage status via apiFetch
    assert.match(src, /apiFetch<CbtFeedbackListResponse>\('\/admin\/cbt-feedback/);
    assert.match(src, /\/admin\/cbt-feedback\/\$\{report\.id\}\/triage/);
    assert.match(src, /method:\s*'PATCH'/);

    // Required 6 status filter pills
    for (const label of ['전체', '신규', '대표님 확인', '안티 처리', 'PR 생성', '해결됨']) {
      assert.ok(src.includes(label), `Missing required filter/status label: ${label}`);
    }

    // Category badges
    for (const categoryLabel of ['오류 신고', '개선 제안', '크래시', '기타']) {
      assert.ok(src.includes(categoryLabel), `Missing category label: ${categoryLabel}`);
    }

    // Triage summary, recommendation, and safe GitHub Issue / PR links
    assert.match(src, /triage_summary/);
    assert.match(src, /triage_recommendation/);
    assert.match(src, /github_issue_url/);
    assert.match(src, /github_pr_url/);
    assert.match(src, /parsed\.hostname\.toLowerCase\(\) === 'github\.com'/);
    assert.match(src, /rel="noopener noreferrer"/);

    // Secure screenshot preview via Bearer token -> Blob -> URL.createObjectURL + URL.revokeObjectURL cleanup
    assert.match(src, /hasScreenshot\s*\|\|\s*report\.screenshot_key\s*\|\|\s*report\.screenshotKey/);
    assert.match(src, /\/admin\/cbt-feedback\/\$\{report\.id\}\/screenshot/);
    assert.match(src, /Authorization\s*=\s*`Bearer \$\{token\}`/);
    assert.match(src, /credentials:\s*'same-origin'/);
    assert.match(src, /await response\.blob\(\)/);
    assert.match(src, /URL\.createObjectURL\(blob\)/);
    assert.match(src, /URL\.revokeObjectURL\(/);
    assert.match(src, /role="dialog"/);
    assert.match(src, /aria-modal="true"/);

    // Hygiene: no console.log and reasonable file size
    assert.equal(src.includes('console.log'), false, 'No console.log allowed in production component');
    assert.ok(src.split('\n').length <= 800, 'AdminCbtFeedbackPanel.tsx should stay <= 800 lines');
  });

  it('implements AdminCbtGatePanel.tsx with gate status, invite code CRUD, 1-tap copy, and email allowlist CRUD', () => {
    const src = readText('src/components/admin/AdminCbtGatePanel.tsx');

    // Uses Apple HIG monochrome admin styling classes & tabular-nums
    assert.match(src, /admin-console-panel admin-console-nl-panel/);
    assert.match(src, /tabular-nums/);

    // Fetches gate status, invite codes, and allowlist
    assert.match(src, /apiFetch<GateStatusResponse>\('\/cbt\/gate-status'\)/);
    assert.match(src, /apiFetch<InvitesListResponse>\('\/admin\/cbt\/invites'\)/);
    assert.match(src, /apiFetch<AllowlistResponse>\('\/admin\/cbt\/allowlist'\)/);
    assert.match(src, /data-cbt-gate-status=\{gateEnabled \? 'active' : 'open'\}/);

    // Invite code creation, deletion, usage display, and 1-tap copy
    assert.match(src, /apiFetch<CreateInviteResponse>\('\/admin\/cbt\/invites'/);
    assert.match(src, /apiFetch\(`\/admin\/cbt\/invites\/\$\{encodeURIComponent\(code\)\}`/);
    assert.match(src, /\{invite\.usedCount\}\s*\/\s*\{invite\.maxUses\}/);
    assert.match(src, /navigator\.clipboard\?\.writeText/);
    assert.match(src, /data-cbt-copy-code=\{invite\.code\}/);

    // Email allowlist addition and removal
    assert.match(src, /apiFetch<AddAllowlistResponse>\('\/admin\/cbt\/allowlist'/);
    assert.match(src, /apiFetch\(`\/admin\/cbt\/allowlist\/\$\{encodeURIComponent\(email\)\}`/);

    // Hygiene
    assert.equal(src.includes('console.log'), false, 'No console.log allowed in production component');
    assert.ok(src.split('\n').length <= 800, 'AdminCbtGatePanel.tsx should stay <= 800 lines');
  });

  it('mounts CbtFloatingCloudWidget lazily at root of App.jsx outside shouldRenderAppShell with !isEmbedMode guard', () => {
    const appSrc = readText('src/App.jsx');

    // Lazy import
    assert.match(
      appSrc,
      /const CbtFloatingCloudWidget = lazy\(\(\) => import\('\.\/components\/CbtFloatingCloudWidget\.tsx'\)\);/
    );

    // Ensure it sits inside <AppErrorBoundary> AFTER the {shouldRenderAppShell && (...)} block closes
    const appShellStart = appSrc.indexOf('{shouldRenderAppShell && (');
    const boundaryClose = appSrc.lastIndexOf('</AppErrorBoundary>');
    const widgetMount = appSrc.indexOf('<CbtFloatingCloudWidget');

    assert.ok(appShellStart > -1, 'shouldRenderAppShell block must exist');
    assert.ok(boundaryClose > appShellStart, '</AppErrorBoundary> must follow shouldRenderAppShell');
    assert.ok(widgetMount > appShellStart && widgetMount < boundaryClose, 'Widget must be inside AppErrorBoundary');

    // The PremiumCbtUpgradeModal + closing `</div>\n      )}` of shouldRenderAppShell must appear BEFORE the widget
    const premiumModalPos = appSrc.indexOf('<PremiumCbtUpgradeModal');
    assert.ok(premiumModalPos > -1 && premiumModalPos < widgetMount, 'Widget must mount after appShell content');
    const betweenShellAndWidget = appSrc.slice(premiumModalPos, widgetMount);
    assert.match(
      betweenShellAndWidget,
      /<\/div>\s*\)\}\s*\{!isEmbedMode && \(\s*<Suspense fallback=\{null\}>/,
      'CbtFloatingCloudWidget must be outside shouldRenderAppShell and guarded by !isEmbedMode inside Suspense'
    );

    // Verifies all required props are passed with valid in-scope variables (resolvedTheme, not undefined theme)
    const widgetSnippet = appSrc.slice(widgetMount, widgetMount + 220);
    assert.match(widgetSnippet, /lang=\{lang\}/);
    assert.match(widgetSnippet, /theme=\{resolvedTheme\}/);
    assert.match(widgetSnippet, /activeTab=\{activeTab\}/);
    assert.match(widgetSnippet, /user=\{user\}/);
  });

  it('matches all backend CBT admin routes registered in server/api.js', () => {
    const apiSrc = readText('server/api.js');

    const expectedRoutes = [
      "router.get('/cbt/gate-status'",
      "router.get('/admin/cbt-feedback'",
      "router.patch('/admin/cbt-feedback/:id/triage'",
      "'/admin/cbt-feedback/:id/screenshot'",
      "router.get('/admin/cbt/invites'",
      "router.post('/admin/cbt/invites'",
      "'/admin/cbt/invites/:code'",
      "router.get('/admin/cbt/allowlist'",
      "router.post('/admin/cbt/allowlist'",
      "'/admin/cbt/allowlist/:email'",
    ];

    for (const routeToken of expectedRoutes) {
      assert.ok(apiSrc.includes(routeToken), `Expected backend route token missing in server/api.js: ${routeToken}`);
    }
  });

  it('counts users who signed up 20 days ago and returned only on day 15 in d7Pct, shows no rate for fewer than five, and labels AdminCbtAnalyticsPanel with 7일 이후', async () => {
    const DAY_MS = 86_400_000;
    const now = Date.now();
    const signedUpAt = new Date(now - 20 * DAY_MS).toISOString();
    const returnedOnDay15At = new Date(now - 5 * DAY_MS).toISOString();

    const stubDb = (members: number) => ({
      async exec() {},
      prepare(sql: string) {
        return {
          async all() {
            const ids = Array.from({ length: members }, (_, i) => 101 + i);
            if (sql.includes('FROM users')) {
              return ids.map((id) => ({
                id,
                username: `day15_returner_${id}`,
                role: 'member',
                default_closet: `closet_${id}`,
                onboarding_status: 'completed',
                // Member 106, the sixth, signed up a week earlier and never came back.
                created_at: id > 105 ? new Date(Date.parse(signedUpAt) - 7 * 86_400_000).toISOString() : signedUpAt,
                last_active_at: null,
              }));
            }
            if (sql.includes('FROM product_events')) {
              return ids.filter((id) => id <= 105).map((id) => ({ user_id: id, event_name: 'outfit_saved', created_at: returnedOnDay15At }));
            }
            return [];
          },
        };
      },
    });

    const report = await computeCbtAnalyticsReport(stubDb(5));
    assert.equal(report.cohorts.length, 1);
    assert.equal(report.cohorts[0].d7Pct, 100);
    assert.equal(report.kpis.d7RetentionPct, 100);
    assert.equal(report.cohorts[0].d28Pct, null);

    const small = await computeCbtAnalyticsReport(stubDb(4));
    assert.equal(small.cohorts[0].cohortSize, 4);
    assert.equal(small.cohorts[0].d7Pct, null);
    assert.equal(small.kpis.d7RetentionPct, null);

    const oneAlone = await computeCbtAnalyticsReport(stubDb(6));
    assert.deepEqual(oneAlone.cohorts.map((c: any) => [c.cohortSize, c.d7Pct]), [[5, 100], [1, null]]);
    assert.equal(oneAlone.kpis.d7RetentionPct, 100, 'the overall rate does not give the single member away');

    const panelSrc = readText('src/components/admin/AdminCbtAnalyticsPanel.tsx');
    assert.ok(panelSrc.includes('7일 이후'));
    assert.ok(panelSrc.includes('7일 이후 재방문율'));
    assert.ok(panelSrc.includes('Returned on day 7 or later'));
    assert.equal(panelSrc.includes('D7 잔존율'), false);
    assert.equal(panelSrc.includes('D7 Retention'), false);
  });
});
