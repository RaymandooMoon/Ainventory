/**
 * Live development board for /dev: what GitHub says right now.
 *
 * Reads open PRs with their checks, recent merges and whether each one is live,
 * production deployments and checks that are failing. Every block carries the time it was
 * measured. A block that cannot be read says why; nothing here is filled in with sample text.
 *
 * Token order: GITHUB_DEV_BOARD_TOKEN (read-only, covers private repositories), then the
 * GitHub token the server already has. Without a usable token, public repositories are read
 * anonymously (60 requests an hour per IP), so the cache is kept much longer.
 */

const GITHUB_API = 'https://api.github.com';
const TOKEN_TTL_MS = 45_000;
const ANONYMOUS_TTL_MS = 10 * 60_000;
const TOKEN_FORCE_GAP_MS = 10_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MERGED_LIMIT = 8;
const MAX_FILE_LOOKUPS = 8;
const FILE_CACHE_LIMIT = 200;

/** Same rules as scripts/verify-deploy-gate.mjs (not in the Cloud Run image); a unit test keeps them equal. */
export const BOARD_DEPLOY_TARGETS = Object.freeze([
  {
    id: 'web',
    labelKo: '웹',
    environment: 'production-workers',
    paths: [
      'src/', 'site/', 'public/', 'worker/', 'index.html', 'vite.site.config.ts', 'wrangler.jsonc',
      'scripts/sync-site-seo.mjs', 'scripts/verify-deploy-gate.mjs', 'package.json', 'package-lock.json',
      '.github/workflows/deploy-cloudflare-workers.yml',
    ],
  },
  {
    id: 'api',
    labelKo: '서버',
    environment: 'production-cloud-run',
    paths: [
      'Dockerfile', 'package.json', 'package-lock.json', 'server/', 'src/contracts/', 'src/services/',
      'src/shared/', 'src/utils/', 'scripts/resolve-cloud-run-secrets.mjs',
      'scripts/send-founder-briefing-email.mjs', 'scripts/setup-gcp-scheduler.sh',
      'scripts/verify-deploy-gate.mjs', 'docs/PRODUCTION_SECRETS_CHECKLIST.json',
      'docs/user-process-map.summary.json', '.github/workflows/deploy-cloud-run.yml',
    ],
  },
]);

const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const PASSED = new Set(['success', 'neutral']);
const RUNNING = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);

/** @param {unknown} value @param {number} [max] */
function text(value, max = 160) {
  return String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}

/** @param {unknown} value */
function githubUrl(value) {
  const url = String(value ?? '');
  return url.startsWith('https://github.com/') ? url.slice(0, 320) : null;
}

/** @param {unknown} value */
function iso(value) {
  const ms = Date.parse(String(value ?? ''));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Newest run per workflow name. GitHub lists runs newest first, but re-runs keep their created_at. @param {any[]} runs */
function newestPerWorkflow(runs) {
  const byName = new Map();
  for (const run of runs) {
    const name = text(run?.name, 80);
    const prev = byName.get(name);
    if (!prev || Number(run?.id) > Number(prev?.id)) byName.set(name, run);
  }
  return byName;
}

/** One state for all checks of a commit. @param {any[]} runs */
export function summarizeChecks(runs) {
  const latest = [...newestPerWorkflow(runs).values()].filter((r) => r?.conclusion !== 'skipped');
  if (latest.length === 0) return { state: 'none', failed: [], atIso: null };
  const failed = latest.filter((r) => FAILED.has(String(r?.conclusion))).map((r) => text(r?.name, 80));
  const running = latest.some((r) => RUNNING.has(String(r?.status)));
  const cancelled = latest.some((r) => r?.conclusion === 'cancelled');
  const atIso = latest.map((r) => iso(r?.updated_at)).filter(Boolean).sort().pop() || null;
  const passed = latest.every((r) => PASSED.has(String(r?.conclusion)));
  const state = failed.length > 0 ? 'failed' : running ? 'running' : cancelled ? 'cancelled' : passed ? 'passed' : 'unknown';
  return { state, failed, atIso };
}

/**
 * Workflows on main whose last finished run failed. A newer finished run clears it; a run still
 * going marks it as being retried.
 * @param {any[]} runs
 */
export function failingOnMain(runs) {
  const names = new Set(runs.map((r) => text(r?.name, 80)));
  const rows = [];
  for (const name of names) {
    const own = runs.filter((r) => text(r?.name, 80) === name).sort((a, b) => Number(b?.id) - Number(a?.id));
    const finished = own.find((r) => r?.status === 'completed' && !['skipped', 'cancelled'].includes(String(r?.conclusion)));
    if (!finished || !FAILED.has(String(finished.conclusion))) continue;
    rows.push({
      name,
      where: 'main',
      sha: text(finished.head_sha, 40).slice(0, 7),
      url: githubUrl(finished.html_url),
      failedAtIso: iso(finished.updated_at),
      retrying: own.some((r) => Number(r?.id) > Number(finished.id) && RUNNING.has(String(r?.status))),
    });
  }
  return rows;
}

/**
 * Is a merged commit live on one target?
 * @param {{ order: Map<string, number>, sha: string, liveSha: string, files: string[] | null, paths: readonly string[] }} input
 * @returns {'live' | 'waiting' | 'not_needed' | 'unknown'}
 */
export function deployStateFor({ order, sha, liveSha, files, paths }) {
  const liveAt = order.get(liveSha);
  if (liveAt === undefined) return 'unknown';
  const at = order.get(sha);
  if (at === undefined) return 'unknown';
  if (at >= liveAt) return 'live';
  if (!files) return 'unknown';
  const hit = files.some((f) => paths.some((rule) => (rule.endsWith('/') ? f.startsWith(rule) : f === rule)));
  return hit ? 'waiting' : 'not_needed';
}

/** @param {{ status: number, limited: boolean, hasToken: boolean }} failure */
function reasonFor({ status, limited, hasToken }) {
  if (limited) return 'RATE_LIMITED';
  if (status === 401) return 'TOKEN_REJECTED';
  if (status === 403 || status === 404) return hasToken ? 'NO_ACCESS' : 'TOKEN_NEEDED';
  if (status === 0) return 'UNREACHABLE';
  return 'GITHUB_ERROR';
}

/**
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch | null,
 *   now?: () => number,
 *   repos?: Array<{ id: string, repo: string, labelKo: string }>,
 * }} [options]
 */
export function createDevBoardService({ env = process.env, fetchImpl = null, now = Date.now, repos } = {}) {
  const token = String(env.GITHUB_DEV_BOARD_TOKEN || env.GITHUB_TOKEN || env.GITHUB_ACTIONS_DISPATCH_TOKEN || '').trim();
  const doFetch = fetchImpl || fetch;
  const repoList = repos || [
    { id: 'invtry', repo: env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory', labelKo: 'iNVTRY' },
    { id: 'chemi', repo: 'RaymandooMoon/chemai', labelKo: '케미' },
  ];
  /** Changed files of a commit never change, so they are kept. @type {Map<string, string[]>} */
  const filesBySha = new Map();
  /** Deployments GitHub has confirmed as successful. @type {Set<number>} */
  const confirmedDeploys = new Set();
  /** @type {{ atMs: number, ttlMs: number, value: any } | null} */
  let cache = null;
  /** @type {Promise<any> | null} */
  let inFlight = null;

  /** @param {string} path @param {boolean} withToken */
  async function request(path, withToken) {
    try {
      const res = await doFetch(`${GITHUB_API}${path}`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'ainvtry-dev-board/1.0',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(withToken ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        const limited = res.status === 429 || (res.status === 403 && res.headers?.get?.('x-ratelimit-remaining') === '0');
        return { ok: false, status: res.status, limited, data: null };
      }
      return { ok: true, status: res.status, limited: false, data: await res.json() };
    } catch {
      return { ok: false, status: 0, limited: false, data: null };
    }
  }

  /** @param {string} path @param {{ anonymous: boolean }} trace */
  async function get(path, trace) {
    const first = await request(path, Boolean(token));
    if (!token) {
      trace.anonymous = true;
    } else if (!first.ok && !first.limited && [401, 403, 404].includes(first.status)) {
      // The token does not cover this; a public repository can still be read without it.
      const open = await request(path, false);
      if (open.ok) {
        trace.anonymous = true;
        return { ok: true, data: open.data, reason: null };
      }
    }
    return first.ok
      ? { ok: true, data: first.data, reason: null }
      : { ok: false, data: null, reason: reasonFor({ ...first, hasToken: Boolean(token) }) };
  }

  /** @param {string} repo @param {string} sha @param {{ anonymous: boolean }} trace */
  async function changedFiles(repo, sha, trace) {
    const known = filesBySha.get(sha);
    if (known) return known;
    const res = await get(`/repos/${repo}/commits/${sha}?per_page=100`, trace);
    if (!res.ok || !Array.isArray(res.data?.files)) return null;
    const files = res.data.files.map((/** @type {any} */ f) => String(f?.filename || ''));
    if (filesBySha.size >= FILE_CACHE_LIMIT) filesBySha.delete(filesBySha.keys().next().value ?? '');
    filesBySha.set(sha, files);
    return files;
  }

  /**
   * Newest deployment of an environment whose status is success.
   * @param {string} base @param {string} environment @param {{ anonymous: boolean }} trace
   */
  async function liveDeployment(base, environment, trace) {
    const list = await get(`${base}/deployments?environment=${environment}&per_page=3`, trace);
    if (!list.ok) return list;
    for (const row of Array.isArray(list.data) ? list.data : []) {
      const id = Number(row?.id);
      if (!confirmedDeploys.has(id)) {
        const status = await get(`${base}/deployments/${id}/statuses?per_page=1`, trace);
        if (!status.ok) return status;
        if (status.data?.[0]?.state !== 'success') continue;
        if (confirmedDeploys.size >= FILE_CACHE_LIMIT) confirmedDeploys.clear();
        confirmedDeploys.add(id);
      }
      return { ok: true, data: row, reason: null };
    }
    return { ok: true, data: null, reason: null };
  }

  /** @param {{ id: string, repo: string, labelKo: string }} entry @param {{ anonymous: boolean }} trace */
  async function readRepo(entry, trace) {
    const base = `/repos/${entry.repo}`;
    const open = await get(`${base}/pulls?state=open&sort=updated&direction=desc&per_page=30`, trace);
    const measuredAtIso = new Date(now()).toISOString();
    const head = { id: entry.id, repo: entry.repo, labelKo: entry.labelKo, measuredAtIso };
    if (!open.ok) return { ...head, status: 'error', reason: open.reason };

    const [closed, mainRuns, prRuns, commits, ...deploys] = await Promise.all([
      get(`${base}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=30`, trace),
      get(`${base}/actions/runs?branch=main&per_page=60`, trace),
      get(`${base}/actions/runs?event=pull_request&per_page=60`, trace),
      get(`${base}/commits?sha=main&per_page=100`, trace),
      ...BOARD_DEPLOY_TARGETS.map((t) => liveDeployment(base, t.environment, trace)),
    ]);

    const commitList = Array.isArray(commits.data) ? commits.data : [];
    /** @type {Map<string, number>} */
    const order = new Map(commitList.map((/** @type {any} */ c, /** @type {number} */ i) => [String(c?.sha), i]));
    const titles = new Map(
      commitList.map((/** @type {any} */ c) => [String(c?.sha), text(String(c?.commit?.message || '').split('\n')[0], 120)])
    );

    // The deploy workflow records a successful GitHub Deployment only after the release has been checked live.
    const production = BOARD_DEPLOY_TARGETS.map((target, i) => {
      const res = deploys[i];
      const row = res?.data || null;
      return {
        target: target.id,
        labelKo: target.labelKo,
        ok: Boolean(res?.ok),
        reason: res?.reason || null,
        sha: row ? String(row.sha) : null,
        title: row ? titles.get(String(row.sha)) || null : null,
        deployedAtIso: row ? iso(row.created_at) : null,
      };
    });

    const mergedRows = (Array.isArray(closed.data) ? closed.data : [])
      .filter((/** @type {any} */ pr) => pr?.merged_at)
      .sort((/** @type {any} */ a, /** @type {any} */ b) => String(b.merged_at).localeCompare(String(a.merged_at)))
      .slice(0, MERGED_LIMIT);
    let lookups = 0;
    const merged = [];
    for (const pr of mergedRows) {
      const sha = String(pr.merge_commit_sha || '');
      const at = order.get(sha);
      const behind = at !== undefined && production.some((p) => p.sha && (order.get(p.sha) ?? -1) > at);
      const files = behind && lookups++ < MAX_FILE_LOOKUPS ? await changedFiles(entry.repo, sha, trace) : null;
      merged.push({
        number: Number(pr.number),
        title: text(pr.title, 140),
        url: githubUrl(pr.html_url),
        mergedAtIso: iso(pr.merged_at),
        deploy: production
          .filter((p) => p.sha || !p.ok)
          .map((p) => ({
            target: p.target,
            labelKo: p.labelKo,
            state: deployStateFor({
              order,
              sha,
              liveSha: String(p.sha),
              files,
              paths: BOARD_DEPLOY_TARGETS.find((t) => t.id === p.target)?.paths || [],
            }),
          })),
      });
    }

    const prRunList = Array.isArray(prRuns.data?.workflow_runs) ? prRuns.data.workflow_runs : [];
    const openPrs = (Array.isArray(open.data) ? open.data : []).map((/** @type {any} */ pr) => ({
      number: Number(pr?.number),
      title: text(pr?.title, 140),
      url: githubUrl(pr?.html_url),
      draft: Boolean(pr?.draft),
      updatedAtIso: iso(pr?.updated_at),
      checks: prRuns.ok
        ? summarizeChecks(prRunList.filter((/** @type {any} */ r) => r?.head_sha === pr?.head?.sha))
        : { state: 'unreadable', failed: [], atIso: null },
    }));

    const mainRunList = Array.isArray(mainRuns.data?.workflow_runs) ? mainRuns.data.workflow_runs : [];
    const failures = [
      ...failingOnMain(mainRunList),
      ...openPrs
        .filter((/** @type {any} */ pr) => pr.checks.state === 'failed')
        .map((/** @type {any} */ pr) => ({
          name: pr.checks.failed.join(', '),
          where: `PR #${pr.number}`,
          sha: null,
          url: pr.url,
          failedAtIso: pr.checks.atIso,
          retrying: false,
        })),
    ];
    const newestMain = commitList[0]?.sha;

    return {
      ...head,
      status: 'ok',
      reason: null,
      openPrs,
      merged,
      mergedReason: closed.ok ? null : closed.reason,
      production,
      mainChecks: mainRuns.ok && newestMain
        ? summarizeChecks(mainRunList.filter((/** @type {any} */ r) => r?.head_sha === newestMain && r?.event === 'push'))
        : { state: 'unreadable', failed: [], atIso: null },
      failures,
      failuresReason: mainRuns.ok && prRuns.ok ? null : mainRuns.reason || prRuns.reason,
      failuresSinceIso: iso(mainRunList[mainRunList.length - 1]?.created_at),
    };
  }

  async function refresh() {
    const trace = { anonymous: false };
    const results = await Promise.all(repoList.map((entry) => readRepo(entry, trace)));
    const value = {
      auth: token ? 'token' : 'anonymous',
      refreshSeconds: Math.round((trace.anonymous ? ANONYMOUS_TTL_MS : TOKEN_TTL_MS) / 1000),
      repos: results.map((next) => {
        // A failed read keeps the last good numbers with the time they were measured.
        const last = cache?.value.repos.find((/** @type {any} */ r) => r.id === next.id);
        return next.status === 'error' && last?.status === 'ok'
          ? { ...last, stale: true, reason: next.reason }
          : { ...next, stale: false };
      }),
    };
    cache = { atMs: now(), ttlMs: trace.anonymous ? ANONYMOUS_TTL_MS : TOKEN_TTL_MS, value };
    return value;
  }

  /** @param {{ force?: boolean }} [options] */
  async function getGithubBoard({ force = false } = {}) {
    const age = cache ? now() - cache.atMs : Infinity;
    if (cache) {
      const anonymous = cache.ttlMs === ANONYMOUS_TTL_MS;
      if (age < (force && !anonymous ? TOKEN_FORCE_GAP_MS : cache.ttlMs)) return cache.value;
    }
    inFlight ||= refresh().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return { getGithubBoard };
}
