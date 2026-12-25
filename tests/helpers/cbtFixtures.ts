import fs from 'node:fs';
import path from 'node:path';
import type { renderFounderBriefingEmail } from '../../scripts/send-founder-briefing-email.mjs';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

export const readText = (relPath: string): string =>
  fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');

export const jsonRes = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

export function makeCbtReport(overrides: Record<string, unknown> = {}) {
  return {
    id: 12,
    userEmail: 'tester@example.com',
    userDisplayName: '홍길동',
    category: 'bug',
    severity: 'normal',
    message: '모바일 옷장에서 버튼이 겹쳐요',
    route: '/app#closet',
    viewport: '393x852',
    deviceInfo: 'iOS Safari 17',
    appVersion: '6b5a8df',
    diagnostics: { consoleErrors: [], theme: 'dark', navOpacity: 0.65 },
    screenshotSignedUrl:
      'https://ainvtry.com/api/admin/cbt-feedback/12/screenshot?exp=1800000000&sig=abc123',
    status: 'new',
    triageBucket: null,
    triageSummary: null,
    triageRecommendation: null,
    githubIssueUrl: null,
    githubPrUrl: null,
    createdAt: '2026-11-29T18:10:00.000Z',
    ...overrides,
  };
}

export const makeHealthStats = (overrides: Record<string, unknown> = {}) => ({
  totalReports24h: 0,
  crashCount24h: 0,
  activeTesters24h: 12,
  aiUsage: {
    totalCalls: 48,
    byFeature: { vton_synthesize: 22, garment_vision: 26 },
    uniqueUsers: 10,
  },
  ...overrides,
});

type BriefingOptions = Parameters<typeof renderFounderBriefingEmail>[0];

export function makeBriefingFixture(overrides: Partial<BriefingOptions> = {}): BriefingOptions {
  return {
    slot: 'morning',
    now: new Date('2026-12-01T23:00:00Z'),
    health: {
      allHealthy: true,
      criticalHealthy: true,
      criticalFailures: [],
      anyFailures: [],
      checks: [],
    },
    github: {
      available: true,
      commitsInWindowCount: 0,
      recentCommits: [],
      latestWorkflows: [],
      degradedLatestWorkflows: [],
      failedRunsRecent: [],
      openPrCount: 0,
      openIssuesCount: 0,
      criticalOpenIssues: [],
    },
    secrets: {
      totalCount: 1,
      pendingCount: 1,
      byPriority: { P0: 1, P1: 0, P2: 0, P3: 0 },
      topPriorityItems: [{ key: 'CUSTOM_KEY', priority: 'P0', feature: '', target: '' }],
    },
    cbt: { available: false },
    upm: {
      available: false, total: 0, e2eCovered: 0, apiOrUnitCovered: 0,
      e2ePct: 0, p0Total: 0, p0E2eCovered: 0, uncoveredE2eIds: [],
    },
    ...overrides,
  };
}

export function makeWatchdogFetch(issues: unknown[], apiStatus: number): typeof fetch {
  return (async (u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    if (url.includes('resend.com')) return jsonRes({ id: 'em' });
    if (url.includes('api.github.com')) {
      if (init?.method === 'POST') {
        return jsonRes({ number: 99, html_url: 'https://github.com/o/r/issues/99' }, 201);
      }
      return jsonRes(issues);
    }
    return jsonRes({}, apiStatus);
  }) as typeof fetch;
}

export function makeGeminiJsonFetch(
  buildPayload: (callNum: number) => unknown,
  seen?: Array<{ url: string; apiKey: string }>,
): typeof fetch {
  let callNum = 0;
  return (async (u: string | URL, init?: RequestInit) => {
    callNum += 1;
    const headers = (init?.headers || {}) as Record<string, string>;
    seen?.push({ url: String(u), apiKey: headers['x-goog-api-key'] || '' });
    return jsonRes({
      candidates: [{ content: { parts: [{ text: JSON.stringify(buildPayload(callNum)) }] } }],
    });
  }) as typeof fetch;
}

export function makeStubAnalyticsDb(signedUpDaysAgo: number, returnedDaysAgo: number) {
  const dayMs = 86_400_000;
  const now = Date.now();
  return {
    async exec() {},
    prepare(sql: string) {
      return {
        async all() {
          if (sql.includes('FROM users')) {
            return [{
              id: 101,
              username: 'day15_returner',
              role: 'member',
              default_closet: 'closet_101',
              onboarding_status: 'completed',
              created_at: new Date(now - signedUpDaysAgo * dayMs).toISOString(),
              last_active_at: null,
            }];
          }
          if (sql.includes('FROM product_events')) {
            return [{
              user_id: 101,
              event_name: 'app_session_ping',
              created_at: new Date(now - returnedDaysAgo * dayMs).toISOString(),
            }];
          }
          return [];
        },
      };
    },
  };
}

export const SAMPLE_EXPORT_REPORTS = [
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
    screenshotUrl:
      'https://ainvtry.com/api/admin/cbt-feedback/101/screenshot?sig=SECRET_SIG&exp=9999999999',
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

export const LIVE_CLOUD_RUN_SERVICE = {
  spec: {
    template: {
      spec: {
        containers: [{
          env: [
            {
              name: 'CBT_BATCH_API_TOKEN',
              valueFrom: { secretKeyRef: { name: 'AINVENTORY_CBT_BATCH_API_TOKEN', key: 'latest' } },
            },
            {
              name: 'TOSS_SECRET_KEY',
              valueFrom: { secretKeyRef: { name: 'AINVENTORY_TOSS_SECRET_KEY', key: 'latest' } },
            },
            { name: 'NODE_ENV', value: 'production' },
          ],
        }],
      },
    },
  },
};

export async function withGlobals<T>(
  patch: Record<string, unknown>,
  fn: () => T | Promise<T>,
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): Promise<T> {
  const saved = Object.keys(patch).map(
    (k) => [k, Object.getOwnPropertyDescriptor(target, k)] as const,
  );
  for (const [k, v] of Object.entries(patch)) {
    Object.defineProperty(target, k, { value: v, configurable: true, writable: true });
  }
  try {
    return await fn();
  } finally {
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(target, k, desc);
      else delete target[k];
    }
  }
}
