/**
 * Routes: chairman live dev monitor (Actions runs, open PRs, commits, directive status).
 */
import { ensureDevHqTables, resolveDevHqAccessTier } from './devHqShared.js';

export function registerDevMonitorRoutes(router, ctx) {
  const {
    db,
    env,
    fetchImpl,
    resolveOptionalSessionUser,
  } = ctx;

  // Chairman Live Dev Monitoring Dashboard API (GitHub Actions + PRs + Commits + AIN Talk Directives)
  router.get('/dev-hq/dev-monitor', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    const isTestEnv = String(env.NODE_ENV || process.env.NODE_ENV || '').toLowerCase() === 'test';
    const repoSlug = String(env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory').trim();
    const ghToken = String(env.GITHUB_ACTIONS_DISPATCH_TOKEN || env.GITHUB_TOKEN || '').trim();

    let workflowRuns = [];
    let openPrs = [];
    let recentCommits = [];

    if (!isTestEnv) {
      const ghHeaders = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'iNVTRY-Dev-Monitor/1.0',
        ...(ghToken ? { Authorization: `Bearer ${ghToken}` } : {}),
      };
      const fetchJsonSafe = async (url) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        try {
          const r = await fetchImpl(url, { headers: ghHeaders, signal: controller.signal });
          if (!r.ok) return null;
          return await r.json();
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      const [runsJson, prsJson, commitsJson] = await Promise.all([
        fetchJsonSafe(`https://api.github.com/repos/${repoSlug}/actions/runs?per_page=8`),
        fetchJsonSafe(`https://api.github.com/repos/${repoSlug}/pulls?state=open&per_page=6`),
        fetchJsonSafe(`https://api.github.com/repos/${repoSlug}/commits?sha=main&per_page=6`),
      ]);

      if (Array.isArray(runsJson?.workflow_runs)) {
        workflowRuns = runsJson.workflow_runs.slice(0, 8).map((r) => ({
          id: Number(r.id),
          name: String(r.name || 'Workflow'),
          status: String(r.status || 'completed'),
          conclusion: r.conclusion ? String(r.conclusion) : null,
          branch: String(r.head_branch || 'main'),
          url: String(r.html_url || `https://github.com/${repoSlug}/actions`),
          createdAt: String(r.created_at || ''),
        }));
      }
      if (Array.isArray(prsJson)) {
        openPrs = prsJson.slice(0, 6).map((p) => ({
          number: Number(p.number),
          title: String(p.title || ''),
          url: String(p.html_url || ''),
          updatedAt: String(p.updated_at || ''),
        }));
      }
      if (Array.isArray(commitsJson)) {
        recentCommits = commitsJson.slice(0, 6).map((c) => ({
          sha: String(c.sha || ''),
          message: String(c.commit?.message || '').split('\n')[0].slice(0, 100),
          author: String(c.commit?.author?.name || ''),
          url: String(c.html_url || ''),
          date: String(c.commit?.author?.date || ''),
        }));
      }
    }

    let directives = [];
    let pendingCount = 0;
    try {
      const rows = await db
        .prepare(
          `SELECT m.id, m.room_id, m.body_ko, m.created_at, r.status AS run_status, r.commit_sha
           FROM dev_hq_ain_talk_messages m
           LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
           WHERE m.sender_kind = 'chairman'
           ORDER BY m.created_at_ms DESC, m.id DESC
           LIMIT 20`
        )
        .all();
      pendingCount = rows.filter((r) => !r.run_status || r.run_status === 'pending').length;
      if (access.authenticated) {
        directives = rows.map((r) => ({
          id: Number(r.id),
          roomId: String(r.room_id || 'ceo-dm'),
          bodyKo: String(r.body_ko || ''),
          status: String(r.run_status || 'pending'),
          commitSha: String(r.commit_sha || ''),
          createdAt: String(r.created_at || ''),
        }));
      }
    } catch {
      directives = [];
    }

    return res.json({
      ok: true,
      chairmanAuthenticated: Boolean(access.authenticated),
      polledAt: new Date().toISOString(),
      summary: {
        pendingDirectives: pendingCount,
        runningWorkflows: workflowRuns.filter((r) => r.status !== 'completed').length,
        failedWorkflows: workflowRuns.filter((r) => r.status === 'completed' && r.conclusion === 'failure').length,
        openPrs: openPrs.length,
      },
      workflowRuns,
      openPrs,
      recentCommits,
      directives,
    });
  });
}
