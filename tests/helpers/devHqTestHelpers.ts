import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyA2uiMessages,
  createInitialA2uiStoreState,
  resolveA2uiValue,
  validateA2uiMessage,
} from '../../src/a2ui/index.ts';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

export const readRepoJson = (rel: string): Record<string, any> =>
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));

export async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function withMockFetch<T>(fn: typeof fetch, run: () => Promise<T>): Promise<T> {
  const orig = globalThis.fetch;
  globalThis.fetch = fn;
  try {
    return await run();
  } finally {
    globalThis.fetch = orig;
  }
}

export async function withEnv<T>(keys: readonly string[], run: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) process.env[k] = '';
  try {
    return await run();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

export function assertValidA2ui(messages: unknown[]): void {
  assert.ok(Array.isArray(messages) && messages.length > 0);
  for (const msg of messages) {
    const res = validateA2uiMessage(msg);
    assert.equal(res.ok, true, `${res.error?.code}: ${res.error?.message}`);
  }
  const store = applyA2uiMessages(createInitialA2uiStoreState(), messages as never);
  for (const surface of Object.values(store.surfaces)) {
    for (const node of Object.values(surface.componentsById)) {
      for (const [k, v] of Object.entries(node)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && '@path' in v) {
          assert.notEqual(resolveA2uiValue(v, surface.dataModel), undefined, `${node.id}.${k}`);
        }
      }
      if (node.component === 'AtelierMetricStrip') {
        const m = resolveA2uiValue(node.metrics, surface.dataModel);
        assert.ok(Array.isArray(m) && m.length > 0);
      }
      if (node.component === 'ApprovalActionCard') {
        assert.equal(typeof resolveA2uiValue(node.title, surface.dataModel), 'string');
        assert.ok(String(resolveA2uiValue(node.directiveId, surface.dataModel) || '').length > 0);
        assert.equal(typeof resolveA2uiValue(node.approvalStatus, surface.dataModel), 'string');
      }
      if (node.component === 'ChecklistGroup') {
        const items = resolveA2uiValue(node.items, surface.dataModel);
        assert.ok(Array.isArray(items) && items.length > 0);
      }
      if (node.component === 'ChoicePicker') {
        const opts = resolveA2uiValue(node.options, surface.dataModel);
        assert.ok(Array.isArray(opts) && opts.length > 0);
      }
      if (node.component === 'Text') {
        const text = resolveA2uiValue(node.text, surface.dataModel);
        assert.ok(typeof text === 'string' && text.length > 0);
      }
    }
  }
}

export type GhReply = { status: number; body?: unknown; remaining?: string };

export function makeFakeGithub(answer: (p: string, authed: boolean) => GhReply) {
  const calls: Array<{ path: string; authed: boolean }> = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const p = String(url).replace('https://api.github.com', '');
    const headers = init?.headers as Record<string, string> | undefined;
    const authed = Boolean(headers?.Authorization);
    calls.push({ path: p, authed });
    const r = answer(p, authed);
    return new Response(JSON.stringify(r.body ?? {}), {
      status: r.status,
      headers: r.remaining ? { 'x-ratelimit-remaining': r.remaining } : {},
    });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

export function makeFakeWindow(search: string) {
  const store = new Map<string, string>();
  const replaced: string[] = [];
  const win = {
    location: { search, pathname: '/dev', hash: '#office' },
    history: {
      state: { keep: 1 },
      replaceState: (_s: unknown, _u: string, url?: string) => void replaced.push(String(url)),
    },
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
  };
  return { win, store, replaced };
}

export class FakeEventSource {
  static all: FakeEventSource[] = [];
  url: string;
  closed = false;
  handlers = new Map<string, (e: { data?: unknown }) => void>();
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.all.push(this);
  }
  addEventListener(event: string, fn: (e: { data?: unknown }) => void) {
    this.handlers.set(event, fn);
  }
  close() {
    this.closed = true;
  }
}

export const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

export const BOARD_NOW = Date.parse('2026-12-22T01:42:00Z');
export const boardAgo = (ms: number) => new Date(BOARD_NOW - ms).toISOString();

export const makeGhRun = (
  id: number,
  name: string,
  status: string,
  conclusion: string | null,
  extra: Record<string, unknown> = {},
) => ({
  id,
  name,
  status,
  conclusion,
  head_sha: 'aaa',
  event: 'push',
  html_url: `https://github.com/o/r/actions/runs/${id}`,
  updated_at: '2026-12-21T20:50:00Z',
  created_at: '2026-12-21T20:40:00Z',
  ...extra,
});

export function goodGithubAnswer(p: string): GhReply {
  if (p.includes('state=open')) {
    return { status: 200, body: [{ number: 7, title: 'O', html_url: 'https://github.com/o/r/pull/7', head: { sha: 'pr7' } }] };
  }
  if (p.includes('state=closed')) {
    return { status: 200, body: [{ number: 6, title: 'M', html_url: 'https://evil.example/x', merged_at: '2026-12-21T19:00:00Z', merge_commit_sha: 'c0' }, { number: 5, merged_at: null }] };
  }
  if (p.includes('event=pull_request')) return { status: 200, body: { workflow_runs: [makeGhRun(9, 'CI', 'completed', 'failure', { head_sha: 'pr7' })] } };
  if (p.includes('branch=main')) return { status: 200, body: { workflow_runs: [makeGhRun(8, 'CI', 'completed', 'success', { head_sha: 'c0' })] } };
  if (p.includes('/commits?')) return { status: 200, body: [{ sha: 'c0', commit: { message: 'new' } }, { sha: 'c1', commit: { message: 'live one' } }] };
  if (p.includes('/commits/c0')) return { status: 200, body: { files: [{ filename: 'server/a.js' }] } };
  if (p.includes('/deployments/11/statuses')) return { status: 200, body: [{ state: 'failure' }] };
  if (p.includes('/deployments/10/statuses')) return { status: 200, body: [{ state: 'success' }] };
  if (p.includes('/deployments?')) return { status: 200, body: [{ id: 11, sha: 'c0' }, { id: 10, sha: 'c1' }] };
  return { status: 404 };
}

export const makeLiveTask = (over: Record<string, unknown> = {}) => ({
  id: 't1',
  source: 'GITHUB_ACTIONS',
  status: 'RECENT_COMPLETED',
  outcome: 'success',
  evidence: 'measured',
  actorIds: ['exec-cto'],
  collaboratorId: null,
  titleKo: '검사',
  titleEn: 'Check',
  timestamp: boardAgo(60_000),
  ...over,
});

export const makeForgeActor = (over: Record<string, unknown> = {}) => ({
  role: 'forge',
  phase: 'start',
  action: 'writing',
  label: '작성',
  task: '날씨 3단계',
  pr: 154,
  sinceIso: boardAgo(720_000),
  lastSeenIso: boardAgo(0),
  lastDone: null,
  ...over,
});

export const makeBoardActivity = (over: Record<string, unknown> = {}) => {
  const forge = makeForgeActor();
  return {
    writtenAtIso: boardAgo(0),
    needsYouAtIso: boardAgo(0),
    needsYou: [],
    actors: {
      OpenCode: forge,
      Gemini: forge,
      Claude: { ...forge, role: 'anchor', action: 'deploying' },
      Dot: { ...forge, role: 'mirror', action: 'reviewing' },
    },
    ...over,
  };
};

export const makeBoardDto = (activity: unknown) => ({
  ok: true,
  generatedAtIso: boardAgo(0),
  github: {
    auth: 'ok',
    refreshSeconds: 60,
    repos: [
      { id: 'i', labelKo: 'i', status: 'ok', reason: null, measuredAtIso: boardAgo(0), failures: [], openPrs: [{ number: 1, title: 'P', url: null, draft: false, updatedAtIso: boardAgo(0), checks: { state: 'passed', failed: [], atIso: boardAgo(0) } }], merged: [], production: [{ target: 'web', labelKo: '웹', ok: true, reason: null, sha: 'abc', title: 'v1', deployedAtIso: boardAgo(0) }] },
      { id: 'c', labelKo: '케', status: 'error', reason: 'NO_ACCESS', measuredAtIso: boardAgo(0) },
    ],
  },
  approvals: { measuredAtIso: boardAgo(0), count: 0, items: [] },
  claude: { status: 'ok', writtenAtIso: boardAgo(0), tasks: [{ title: 't', project: 'hq', state: 'working', step: 's', needs: '', updatedAtIso: boardAgo(0) }], engines: [] },
  activity,
});

export const makeCleanPublicSurface = (catalogId: string): {
  version: string;
  createSurface: {
    surfaceId: string;
    catalogId: string;
    sendDataModel: boolean;
    components: Array<Record<string, unknown>>;
    dataModel: Record<string, unknown>;
  };
} => ({
  version: '1.0',
  createSurface: {
    surfaceId: 'aintalk_public_probe',
    catalogId,
    sendDataModel: false,
    components: [
      { id: 'root', component: 'Column', children: ['summary_txt'] },
      { id: 'summary_txt', component: 'Text', text: '공개 테스트 지표 정상' },
    ],
    dataModel: { tier: 'public_investor', roomId: 'all-hands' },
  },
});

export const makeCbtActionEvent = (payload: Record<string, unknown>, userActivated = true) => ({
  surfaceId: 'cbt_triage_142',
  sourceComponentId: 'cbt_approval_card',
  name: 'approveDirective' as const,
  userActivated,
  payload,
});

export const makeAinTalkActionEvent = (payload: Record<string, unknown>, userActivated = true) => ({
  surfaceId: 'aintalk_test',
  sourceComponentId: 'directive_approval',
  name: 'approveDirective' as const,
  userActivated,
  payload,
});

export const makeValidMergeInput = (diffSha: string, over: Record<string, unknown> = {}): Record<string, any> => ({
  changedFiles: ['src/site/landingCopy.ts'],
  implementerVendor: 'openai',
  auditorVendor: 'anthropic',
  aroVerdict: 'PASS',
  aroDiffSha256: diffSha,
  actualDiffSha256: diffSha,
  verifyPassed: true,
  secretsPassed: true,
  allowAutoMergeFlag: true,
  ...over,
});

