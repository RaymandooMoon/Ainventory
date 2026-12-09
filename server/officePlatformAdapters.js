/**
 * Spatial AI HQ Platform — Live 6-System Adapters & Infrastructure Probe
 *
 * Normalizes real operational signals from 6 production systems into unified
 * virtual-HQ events, desk props, approval dossiers, and Boardroom OLED war-room metrics:
 *   1. github          — RaymandooMoon/Ainventory PRs, commits, GitHub Actions CI
 *   2. antigravity     — Current Antigravity / Claude Code / Cursor agent sessions
 *   3. stitch          — Google Stitch design generation & DESIGN.md sync
 *   4. gemini-browser  — Gemini virtual browser / Playwright live QA verification
 *   5. cloudflare      — Cloudflare Pages / Edge TTFB / WAF / DNS notifications
 *   6. gcp             — GCP Cloud Run / Cloud Monitoring server health & alerts
 */

export const INTEGRATION_IDS = Object.freeze([
  'github',
  'antigravity',
  'stitch',
  'gemini-browser',
  'cloudflare',
  'gcp',
]);

function clean(value, maxLen = 160) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed.slice(0, 320) : null;
}

export function createDefaultIntegrations(repo = 'RaymandooMoon/Ainventory', siteUrl = 'https://ainvtry.com/') {
  return {
    github: {
      id: 'github',
      labelKo: 'GitHub PR/CI',
      status: 'idle',
      summary: `${repo} 대기 중`,
      metric: 'PR — · CI —',
      updatedAtIso: null,
      externalUrl: `https://github.com/${repo}`,
    },
    antigravity: {
      id: 'antigravity',
      labelKo: 'Antigravity 세션',
      status: 'idle',
      summary: '에이전트 펄스 · MCP 명령 대기',
      metric: '명령 큐 0건',
      updatedAtIso: null,
      externalUrl: null,
    },
    stitch: {
      id: 'stitch',
      labelKo: 'Google Stitch',
      status: 'idle',
      summary: 'UI 시안 · DESIGN.md 연동 대기',
      metric: '스크린 —',
      updatedAtIso: null,
      externalUrl: null,
    },
    'gemini-browser': {
      id: 'gemini-browser',
      labelKo: 'Gemini 가상 브라우저',
      status: 'idle',
      summary: '라이브 브라우저 QA 대기',
      metric: 'QC —',
      updatedAtIso: null,
      externalUrl: null,
    },
    cloudflare: {
      id: 'cloudflare',
      labelKo: 'Cloudflare Edge',
      status: 'idle',
      summary: 'ainvtry.com Edge · Pages 대기',
      metric: 'TTFB —',
      updatedAtIso: null,
      externalUrl: siteUrl,
    },
    gcp: {
      id: 'gcp',
      labelKo: 'GCP 서버',
      status: 'ok',
      summary: 'Cloud Run 런타임 정상 가동',
      metric: '메모리 측정 대기',
      updatedAtIso: null,
      externalUrl: null,
    },
  };
}

export function mapActorAliasToExecId(rawActor) {
  const lower = String(rawActor || '').toLowerCase();
  if (!lower) return 'exec-cto';
  if (lower.includes('ceo') || lower.includes('julian') || lower.includes('anchor') || lower.includes('finance') || lower.includes('sales') || lower.includes('marketing')) {
    return 'exec-ceo';
  }
  if (lower.includes('aro') || lower.includes('claire') || lower.includes('mirror') || lower.includes('audit') || lower.includes('qc') || lower.includes('browser') || lower.includes('eval')) {
    return 'exec-aro';
  }
  return 'exec-cto';
}

/**
 * Normalizes a GitHub Webhook payload (`pull_request`, `workflow_run`, `push`, `issues`)
 * into a standard office event + integration status patch.
 */
export function mapGithubWebhookToOfficeEvent(eventName, body = {}) {
  const kind = String(eventName || body.event || 'push').toLowerCase();
  const repoName = clean(body?.repository?.full_name || body?.repo || 'RaymandooMoon/Ainventory', 96);

  if (kind === 'pull_request') {
    const pr = body.pull_request || {};
    const prAction = String(body.action || 'opened').toLowerCase();
    const prNumber = pr.number ?? body.number ?? '?';
    const prTitle = clean(pr.title || `PR #${prNumber}`, 110);
    const prUrl = safeHttpUrl(pr.html_url || body.externalUrl);
    const merged = Boolean(pr.merged);

    if (prAction === 'closed' && merged) {
      return {
        event: {
          agentId: 'exec-cto',
          action: 'COMPLETE',
          sourceApp: 'github',
          title: `PR #${prNumber} 머지 완료: ${prTitle}`,
          externalUrl: prUrl,
          deskProps: { documents: false, notebook: true },
        },
        integration: {
          id: 'github',
          status: 'ok',
          summary: `PR #${prNumber} 머지 완료 (${repoName})`,
          metric: `PR #${prNumber} Merged`,
          externalUrl: prUrl,
        },
      };
    }

    const needsReview = prAction === 'opened' || prAction === 'reopened' || prAction === 'ready_for_review';
    return {
      event: {
        agentId: needsReview ? 'exec-aro' : 'exec-cto',
        action: needsReview ? 'APPROVAL_REQUEST' : 'WORKING',
        sourceApp: 'github',
        title: `PR #${prNumber} ${needsReview ? '검토·승인 요청' : '업데이트'}: ${prTitle}`,
        summary: `${repoName} · ${clean(pr.user?.login || 'contributor', 40)}`,
        externalUrl: prUrl,
        requiresApproval: needsReview,
        deskProps: { documents: needsReview, tablet: true },
      },
      integration: {
        id: 'github',
        status: needsReview ? 'active' : 'ok',
        summary: `PR #${prNumber} ${prAction}: ${prTitle}`,
        metric: `PR #${prNumber} ${prAction}`,
        externalUrl: prUrl,
      },
    };
  }

  if (kind === 'workflow_run') {
    const run = body.workflow_run || {};
    const wfName = clean(run.name || body.workflow || 'CI Pipeline', 80);
    const status = String(run.status || body.status || 'in_progress').toLowerCase();
    const conclusion = String(run.conclusion || body.conclusion || '').toLowerCase();
    const runUrl = safeHttpUrl(run.html_url || body.externalUrl);
    const failed = conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'cancelled';

    if (failed) {
      return {
        event: {
          agentId: 'exec-cto',
          action: 'ALERT',
          sourceApp: 'github',
          title: `CI 실패 감지: ${wfName}`,
          summary: `${repoName} 워크플로 실패 · 즉시 원인 점검 필요`,
          externalUrl: runUrl,
          requiresApproval: true,
          workIntensity: 98,
          deskProps: { documents: true, headphones: true },
        },
        integration: {
          id: 'github',
          status: 'error',
          summary: `CI 실패: ${wfName}`,
          metric: 'CI FAIL',
          externalUrl: runUrl,
        },
      };
    }

    const active = status === 'in_progress' || status === 'queued';
    return {
      event: {
        agentId: 'exec-cto',
        action: active ? 'WORKING' : 'COMPLETE',
        sourceApp: 'github',
        title: active ? `CI 실행 중: ${wfName}` : `CI 통과: ${wfName}`,
        externalUrl: runUrl,
        workIntensity: active ? 92 : 76,
        deskProps: { headphones: active, documents: false },
      },
      integration: {
        id: 'github',
        status: active ? 'active' : 'ok',
        summary: active ? `CI 실행 중 (${wfName})` : `CI 통과 (${wfName})`,
        metric: active ? 'CI Running' : 'CI PASS',
        externalUrl: runUrl,
      },
    };
  }

  // Default: push or issue event
  const headCommit = body.head_commit || (Array.isArray(body.commits) ? body.commits[0] : null) || {};
  const msg = clean(headCommit.message || body.issue?.title || body.title || '신규 커밋 반영', 110);
  const url = safeHttpUrl(headCommit.url || body.compare || body.issue?.html_url || body.externalUrl);
  const targetAgent = /ir|pricing|finance|sales|marketing|deck/i.test(msg)
    ? 'exec-ceo'
    : /qc|audit|test|e2e|security|upm/i.test(msg)
      ? 'exec-aro'
      : 'exec-cto';

  return {
    event: {
      agentId: targetAgent,
      action: 'WORKING',
      sourceApp: 'github',
      title: `GitHub ${kind}: ${msg}`,
      externalUrl: url,
      workIntensity: 88,
      deskProps: { notebook: true },
    },
    integration: {
      id: 'github',
      status: 'ok',
      summary: msg,
      metric: `Push · ${repoName.split('/').pop() || 'repo'}`,
      externalUrl: url,
    },
  };
}

/**
 * Normalizes a Cloudflare Notifications / Pages / WAF Webhook payload.
 */
export function mapCloudflareWebhookToOfficeEvent(body = {}) {
  const alertType = clean(body.alert_type || body.type || 'pages_event', 64);
  const text = clean(body.text || body.message || body.title || `Cloudflare ${alertType}`, 120);
  const severity = String(body.severity || (/(fail|error|ddos|attack|down|blocked)/i.test(`${alertType} ${text}`) ? 'critical' : 'info')).toLowerCase();
  const isAlert = severity === 'critical' || severity === 'error' || severity === 'high';
  const url = safeHttpUrl(body.url || body.externalUrl || 'https://dash.cloudflare.com/');

  return {
    event: {
      agentId: isAlert ? 'exec-aro' : 'exec-cto',
      action: isAlert ? 'ALERT' : 'WORKING',
      sourceApp: 'cloudflare',
      title: isAlert ? `Cloudflare 경보: ${text}` : `Cloudflare Edge: ${text}`,
      summary: `유형: ${alertType}`,
      externalUrl: url,
      requiresApproval: isAlert,
      workIntensity: isAlert ? 96 : 80,
      deskProps: isAlert ? { documents: true, tablet: true } : { tablet: true },
    },
    integration: {
      id: 'cloudflare',
      status: isAlert ? 'error' : 'ok',
      summary: text,
      metric: isAlert ? `ALERT · ${alertType}` : `Edge OK · ${alertType}`,
      externalUrl: url,
    },
  };
}

/**
 * Normalizes a GCP Cloud Monitoring / Cloud Run Alerting Webhook payload.
 */
export function mapGcpWebhookToOfficeEvent(body = {}) {
  const incident = body.incident || {};
  const state = String(incident.state || body.state || 'open').toLowerCase();
  const policy = clean(incident.policy_name || body.policy || 'Cloud Run Health', 80);
  const summary = clean(incident.summary || body.summary || body.message || `${policy} 상태 변경 (${state})`, 120);
  const url = safeHttpUrl(incident.url || body.url || body.externalUrl);
  const isOpenIncident = state === 'open' || state === 'firing' || state === 'alert';

  return {
    event: {
      agentId: 'exec-cto',
      action: isOpenIncident ? 'ALERT' : 'COMPLETE',
      sourceApp: 'gcp',
      title: isOpenIncident ? `GCP 서버 경보: ${summary}` : `GCP 서버 복구: ${summary}`,
      summary: `정책: ${policy}`,
      externalUrl: url,
      requiresApproval: isOpenIncident,
      workIntensity: isOpenIncident ? 98 : 74,
      deskProps: isOpenIncident ? { documents: true, headphones: true } : { documents: false },
    },
    integration: {
      id: 'gcp',
      status: isOpenIncident ? 'error' : 'ok',
      summary,
      metric: isOpenIncident ? 'ALERT OPEN' : 'Cloud Run OK',
      externalUrl: url,
    },
  };
}

/**
 * Normalizes Antigravity Session, Google Stitch Design Studio, and Gemini Virtual Browser events.
 */
export function mapAgentToolToOfficeEvent(body = {}) {
  const rawSource = String(body.source || body.sourceApp || 'antigravity').toLowerCase().replace(/_/g, '-');
  const source =
    rawSource.includes('stitch')
      ? 'stitch'
      : rawSource.includes('browser') || rawSource.includes('playwright')
        ? 'gemini-browser'
        : 'antigravity';

  const phase = String(body.phase || body.action || 'START').toUpperCase();
  const isComplete = phase === 'COMPLETE' || phase === 'DONE';
  const isError = phase === 'ERROR' || phase === 'FAIL' || phase === 'ALERT';
  const defaultAgent = source === 'gemini-browser' ? 'exec-aro' : source === 'stitch' ? 'exec-ceo' : 'exec-cto';
  const agentId = body.agentId ? mapActorAliasToExecId(body.agentId) : defaultAgent;

  const fallbackTitle =
    source === 'stitch'
      ? 'Google Stitch UI 시안 · 디자인 토큰 동기화'
      : source === 'gemini-browser'
        ? 'Gemini 가상 브라우저 실시간 UI 검증 수행'
        : 'Antigravity 에이전트 실무 세션 진행 중';
  const title = clean(body.title || body.task || fallbackTitle, 120);
  const url = safeHttpUrl(body.externalUrl || body.url);
  const metric =
    clean(body.metric || '', 40) ||
    (source === 'stitch'
      ? clean(body.screenName || (isComplete ? '시안 완료' : '시안 생성 중'), 36)
      : source === 'gemini-browser'
        ? isError
          ? 'QC 이슈 발견'
          : isComplete
            ? 'QC PASS'
            : '브라우저 검증 중'
        : isComplete
          ? '세션 완료'
          : '세션 활성');

  const deskProps =
    source === 'stitch'
      ? { tablet: true, notebook: true }
      : source === 'gemini-browser'
        ? { tablet: true, documents: isError }
        : { headphones: !isComplete, notebook: true };

  return {
    event: {
      agentId,
      action: isError ? 'ALERT' : isComplete ? 'COMPLETE' : 'WORKING',
      sourceApp: source,
      title,
      summary: clean(body.summary || '', 200),
      externalUrl: url,
      requiresApproval: Boolean(body.requiresApproval || isError),
      workIntensity: isError ? 96 : isComplete ? 72 : 92,
      deskProps,
    },
    integration: {
      id: source,
      status: isError ? 'error' : isComplete ? 'ok' : 'active',
      summary: title,
      metric,
      externalUrl: url,
    },
  };
}

/**
 * Executes a fast, non-blocking live probe across GCP runtime, GitHub repo, and Cloudflare edge.
 * Strictly guards against external network calls during unit tests unless a custom `fetchImpl` is injected.
 */
export async function runLiveInfrastructureProbe({
  fetchImpl = null,
  env = process.env,
  githubRepo = 'RaymandooMoon/Ainventory',
  cloudflareProbeUrl = 'https://ainvtry.com/',
  dbDialect = 'sqlite',
  connectedViewers = 0,
  pendingApprovals = 0,
  pendingCommands = 0,
} = {}) {
  const nowIso = new Date().toISOString();
  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const uptimeMin = Math.max(1, Math.round(process.uptime() / 60));
  const serviceName = clean(env.K_SERVICE || 'ainventory-api', 48);
  const revision = clean(env.K_REVISION || 'local-dev', 40);

  const updates = {
    gcp: {
      id: 'gcp',
      labelKo: 'GCP 서버',
      status: memMb > 1400 ? 'warn' : 'ok',
      summary: `${serviceName} (${revision}) · DB ${dbDialect} · SSE ${connectedViewers}`,
      metric: `RSS ${memMb}MB · Up ${uptimeMin}m`,
      updatedAtIso: nowIso,
      externalUrl: null,
    },
    antigravity: {
      id: 'antigravity',
      labelKo: 'Antigravity 세션',
      status: pendingCommands > 0 ? 'active' : 'ok',
      summary:
        pendingCommands > 0
          ? `로컬 AI Pull 명령 ${pendingCommands}건 대기 · 결재 ${pendingApprovals}건`
          : `MCP 양방향 브리지 연결 정상 · 결재 ${pendingApprovals}건`,
      metric: `명령 큐 ${pendingCommands}건`,
      updatedAtIso: nowIso,
      externalUrl: null,
    },
  };

  const isTestEnv = env.NODE_ENV === 'test' || Boolean(env.VITEST) || env.OFFICE_PLATFORM_DISABLE_LIVE_PROBE === '1';
  const activeFetch = fetchImpl || (!isTestEnv ? fetch : null);
  if (!activeFetch) {
    return updates;
  }

  const fetchJsonTimeout = async (url, headers = {}, timeoutMs = 2400) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await activeFetch(url, { headers, signal: ctrl.signal });
      if (!res?.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. Live GitHub PR / Actions probe
  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'spatial-ai-hq-probe/2.0',
    ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
  };
  const [pulls, runsPayload] = await Promise.all([
    fetchJsonTimeout(`https://api.github.com/repos/${githubRepo}/pulls?state=open&per_page=5`, ghHeaders),
    fetchJsonTimeout(`https://api.github.com/repos/${githubRepo}/actions/runs?per_page=3`, ghHeaders),
  ]);

  if (Array.isArray(pulls) || Array.isArray(runsPayload?.workflow_runs)) {
    const openPrs = Array.isArray(pulls) ? pulls.length : 0;
    const latestRun = Array.isArray(runsPayload?.workflow_runs) ? runsPayload.workflow_runs[0] : null;
    const latestConclusion = String(latestRun?.conclusion || latestRun?.status || 'idle').toLowerCase();
    const ciFail = latestConclusion === 'failure' || latestConclusion === 'timed_out';
    const ciRunning = latestConclusion === 'in_progress' || latestConclusion === 'queued';
    updates.github = {
      id: 'github',
      labelKo: 'GitHub PR/CI',
      status: ciFail ? 'error' : ciRunning || openPrs > 0 ? 'active' : 'ok',
      summary: latestRun?.name
        ? `${githubRepo} · 오픈 PR ${openPrs}건 · 최근 CI: ${clean(latestRun.name, 48)} (${latestConclusion})`
        : `${githubRepo} · 오픈 PR ${openPrs}건`,
      metric: `PR ${openPrs} · CI ${ciFail ? 'FAIL' : ciRunning ? 'RUN' : 'OK'}`,
      updatedAtIso: nowIso,
      externalUrl: safeHttpUrl(latestRun?.html_url || pulls?.[0]?.html_url || `https://github.com/${githubRepo}`),
    };
  }

  // 2. Live Cloudflare Edge Probe (HEAD ainvtry.com)
  const cfCtrl = new AbortController();
  const cfTimer = setTimeout(() => cfCtrl.abort(), 2400);
  const t0 = Date.now();
  try {
    const cfRes = await activeFetch(cloudflareProbeUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': 'spatial-ai-hq-probe/2.0' },
      signal: cfCtrl.signal,
    });
    const ttfbMs = Math.max(1, Date.now() - t0);
    const cfRay = clean(cfRes?.headers?.get?.('cf-ray') || '', 28);
    const ok = Boolean(cfRes?.ok || (cfRes?.status >= 200 && cfRes?.status < 400));
    updates.cloudflare = {
      id: 'cloudflare',
      labelKo: 'Cloudflare Edge',
      status: ok ? (ttfbMs > 1200 ? 'warn' : 'ok') : 'error',
      summary: `${cloudflareProbeUrl} HTTP ${cfRes?.status ?? 0}${cfRay ? ` · CF-Ray ${cfRay}` : ''}`,
      metric: `HTTP ${cfRes?.status ?? 0} · ${ttfbMs}ms`,
      updatedAtIso: nowIso,
      externalUrl: safeHttpUrl(cloudflareProbeUrl),
    };
  } catch {
    updates.cloudflare = {
      id: 'cloudflare',
      labelKo: 'Cloudflare Edge',
      status: 'warn',
      summary: `${cloudflareProbeUrl} 에지 프로브 타임아웃`,
      metric: 'TIMEOUT',
      updatedAtIso: nowIso,
      externalUrl: safeHttpUrl(cloudflareProbeUrl),
    };
  } finally {
    clearTimeout(cfTimer);
  }

  return updates;
}
