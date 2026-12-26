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

import fs from 'node:fs';
import path from 'node:path';

export const INTEGRATION_IDS = Object.freeze([
  'github',
  'antigravity',
  'stitch',
  'gemini-browser',
  'cloudflare',
  'gcp',
]);

const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function clean(value, maxLen = 160) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed.slice(0, 320) : null;
}

function hasNextPageLink(linkHeader) {
  return typeof linkHeader === 'string' && /<[^>]+>;\s*rel="?next"?(?:\s|,|$)/i.test(linkHeader);
}

function extractIsoDate(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

function extractMetadataDate(meta, fallbackIso = null) {
  return (
    extractIsoDate(meta?.lastSyncTime) ||
    extractIsoDate(meta?.updateTime) ||
    extractIsoDate(meta?.updatedAt) ||
    extractIsoDate(meta?.syncedAt) ||
    extractIsoDate(fallbackIso)
  );
}

function formatCiResultKo(ciStatus) {
  if (ciStatus === 'passed') return '통과';
  if (ciStatus === 'failed') return '실패';
  return '확인 전';
}

function formatHostLabel(rawUrl, fallback = 'ainvtry.com') {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.hostname || fallback;
  } catch {
    return clean(String(rawUrl || fallback).replace(/^https?:\/\//i, '').replace(/\/.*$/, ''), 48) || fallback;
  }
}

export function createDefaultIntegrations(repo = 'RaymandooMoon/Ainventory', siteUrl = 'https://ainvtry.com/') {
  const hostLabel = formatHostLabel(siteUrl);
  return {
    github: {
      id: 'github',
      labelKo: 'GitHub PR/CI',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      ciStatus: 'unknown',
      waitingCount: null,
      waitingTruncated: false,
      waitingLabel: null,
      summary: `${repo} 대기 중`,
      metric: 'PR — · CI 확인 전',
      updatedAtIso: null,
      externalUrl: `https://github.com/${repo}`,
    },
    antigravity: {
      id: 'antigravity',
      labelKo: '에이전트 작업 브리지',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      waitingCount: null,
      waitingTruncated: false,
      waitingLabel: null,
      summary: '에이전트 펄스 · MCP 명령 대기',
      metric: '명령 큐 0건',
      updatedAtIso: null,
      externalUrl: null,
    },
    stitch: {
      id: 'stitch',
      labelKo: 'Google Stitch',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      waitingCount: null,
      waitingTruncated: false,
      waitingLabel: null,
      metaFileSource: null,
      metaFileDate: null,
      summary: 'UI 시안 · DESIGN.md 연동 대기',
      metric: '스크린 —',
      updatedAtIso: null,
      externalUrl: null,
    },
    'gemini-browser': {
      id: 'gemini-browser',
      labelKo: 'Gemini 가상 브라우저',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      waitingCount: null,
      waitingTruncated: false,
      waitingLabel: null,
      summary: '라이브 브라우저 QA 대기',
      metric: 'QC —',
      updatedAtIso: null,
      externalUrl: null,
    },
    cloudflare: {
      id: 'cloudflare',
      labelKo: 'Cloudflare Edge',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      waitingCount: null,
      waitingTruncated: false,
      waitingLabel: null,
      summary: `${hostLabel} Edge · Pages 대기`,
      metric: 'TTFB —',
      updatedAtIso: null,
      externalUrl: siteUrl,
    },
    gcp: {
      id: 'gcp',
      labelKo: 'GCP 서버',
      status: 'unknown',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      waitingCount: null,
      waitingTruncated: false,
      waitingLabel: null,
      summary: '확인 전 / Not checked',
      metric: '–',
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

  const nowIso = new Date().toISOString();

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
          connection: 'ok',
          connectionCheckedAtIso: nowIso,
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
        connection: 'ok',
        connectionCheckedAtIso: nowIso,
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
    const failed =
      conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'startup_failure';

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
          status: 'warn',
          connection: 'ok',
          connectionCheckedAtIso: nowIso,
          ciStatus: 'failed',
          summary: `CI 실패: ${wfName}`,
          metric: 'CI 실패',
          externalUrl: runUrl,
        },
      };
    }

    const active = status === 'in_progress' || status === 'queued';
    if (active) {
      return {
        event: {
          agentId: 'exec-cto',
          action: 'WORKING',
          sourceApp: 'github',
          title: `CI 실행 중: ${wfName}`,
          externalUrl: runUrl,
          workIntensity: 92,
          deskProps: { headphones: true, documents: false },
        },
        integration: {
          id: 'github',
          status: 'active',
          connection: 'ok',
          connectionCheckedAtIso: nowIso,
          ciStatus: 'unknown',
          summary: `CI 실행 중 (${wfName})`,
          metric: 'CI 확인 전',
          externalUrl: runUrl,
        },
      };
    }

    const passed = conclusion === 'success';
    return {
      event: {
        agentId: 'exec-cto',
        action: 'COMPLETE',
        sourceApp: 'github',
        title: passed ? `CI 통과: ${wfName}` : `CI 종료 (${conclusion || 'unknown'}): ${wfName}`,
        externalUrl: runUrl,
        workIntensity: 76,
        deskProps: { headphones: false, documents: false },
      },
      integration: {
        id: 'github',
        status: passed ? 'ok' : 'unknown',
        connection: 'ok',
        connectionCheckedAtIso: nowIso,
        ciStatus: passed ? 'passed' : 'unknown',
        summary: passed ? `CI 통과 (${wfName})` : `CI 확인 전 (${wfName}: ${conclusion || 'unknown'})`,
        metric: passed ? 'CI 통과' : 'CI 확인 전',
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
      connection: 'ok',
      connectionCheckedAtIso: nowIso,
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
      connection: 'unknown',
      connectionCheckedAtIso: null,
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
      connection: 'unknown',
      connectionCheckedAtIso: null,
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
      connection: 'unknown',
      connectionCheckedAtIso: null,
      summary: title,
      metric,
      externalUrl: url,
    },
  };
}

/**
 * Reads local `.stitch/metadata.json` & `.stitch/DESIGN.md` (primary tenant) or remote GitHub
 * `.stitch/metadata.json` (external tenant). Reading a file is NOT a connection check to Stitch.
 */
async function probeStitchIntegration({
  stitchDir,
  isPrimaryTenant,
  githubRepo,
  fetchJsonWithMetaTimeout,
  fetchJsonTimeout,
  ghHeaders,
  nowIso,
}) {
  if (isPrimaryTenant && stitchDir) {
    try {
      const metaPath = path.join(stitchDir, 'metadata.json');
      const designPath = path.join(stitchDir, 'DESIGN.md');
      if (fs.existsSync(metaPath)) {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        let fileMtimeIso = null;
        try {
          fileMtimeIso = fs.statSync(metaPath).mtime.toISOString();
        } catch {
          fileMtimeIso = null;
        }
        const dateLabel = extractMetadataDate(meta, fileMtimeIso);
        const screenCount =
          Number(meta?.screenCount) ||
          (Array.isArray(meta?.screens)
            ? meta.screens.length
            : meta?.screens && typeof meta.screens === 'object'
              ? Object.keys(meta.screens).length
              : 0);
        const title = clean(meta?.title || 'Stitch Workspace', 42);
        const hasDesignMd = fs.existsSync(designPath);
        return {
          id: 'stitch',
          labelKo: 'Google Stitch',
          status: 'unknown',
          connection: 'unknown',
          connectionCheckedAtIso: null,
          waitingCount: null,
          waitingTruncated: false,
          waitingLabel: null,
          metaFileSource: 'local',
          metaFileDate: dateLabel,
          summary: `로컬 파일 발견 (${dateLabel || '날짜 미확인'}) · ${title} · DESIGN.md ${hasDesignMd ? '있음' : '없음'}`,
          metric: `스크린 ${screenCount}개 (파일)`,
          updatedAtIso: nowIso,
          externalUrl: 'https://stitch.withgoogle.com/',
        };
      }
    } catch {
      // fall through to remote probe or neutral status
    }
  }

  const readRemote = fetchJsonWithMetaTimeout || (fetchJsonTimeout
    ? async (url, headers, timeoutMs) => {
        const data = await fetchJsonTimeout(url, headers, timeoutMs);
        return data ? { data, lastModified: null } : null;
      }
    : null);

  if (readRemote && REPO_SLUG_RE.test(githubRepo)) {
    const remoteRes = await readRemote(
      `https://raw.githubusercontent.com/${githubRepo}/main/.stitch/metadata.json`,
      ghHeaders,
      2000
    );
    const remoteMeta = remoteRes?.data;
    if (remoteMeta && typeof remoteMeta === 'object') {
      const dateLabel = extractMetadataDate(remoteMeta, remoteRes?.lastModified || null);
      const screenCount =
        Number(remoteMeta?.screenCount) ||
        (Array.isArray(remoteMeta?.screens)
          ? remoteMeta.screens.length
          : remoteMeta?.screens && typeof remoteMeta.screens === 'object'
            ? Object.keys(remoteMeta.screens).length
            : 0);
      const title = clean(remoteMeta?.title || githubRepo.split('/').pop() || 'Stitch', 42);
      return {
        id: 'stitch',
        labelKo: 'Google Stitch',
        status: 'unknown',
        connection: 'unknown',
        connectionCheckedAtIso: null,
        waitingCount: null,
        waitingTruncated: false,
        waitingLabel: null,
        metaFileSource: 'github',
        metaFileDate: dateLabel,
        summary: `GitHub 저장 파일 발견 (${dateLabel || '날짜 미확인'}) · ${title}`,
        metric: `스크린 ${screenCount}개 (파일)`,
        updatedAtIso: nowIso,
        externalUrl: `https://github.com/${githubRepo}/tree/main/.stitch`,
      };
    }
  }

  return {
    id: 'stitch',
    labelKo: 'Google Stitch',
    status: 'unknown',
    connection: 'unknown',
    connectionCheckedAtIso: null,
    waitingCount: null,
    waitingTruncated: false,
    waitingLabel: null,
    metaFileSource: null,
    metaFileDate: null,
    summary: `연결 확인 전 · ${githubRepo} Stitch 파일 없음`,
    metric: '–',
    updatedAtIso: nowIso,
    externalUrl: null,
  };
}

const BRIDGE_EVIDENCE_TTL_MS = 10 * 60_000;

/** @param {unknown} iso @param {number} ttlMs */
function isWithinLastMs(iso, ttlMs) {
  const atMs = Date.parse(String(iso || ''));
  return Number.isFinite(atMs) && Math.abs(Date.now() - atMs) < ttlMs;
}

/**
 * Executes a fast, non-blocking 6/6 live probe across GCP, Antigravity, Google Stitch,
 * Gemini Virtual Browser (plain HTTP GET reachability check), GitHub PR/CI, and Cloudflare Edge.
 * Strictly guards against external network calls during unit tests unless a custom `fetchImpl` is injected.
 *
 * @param {{
 *   fetchImpl?: typeof fetch | null,
 *   env?: Record<string, string | undefined>,
 *   tenantId?: string,
 *   githubRepo?: string,
 *   useServerToken?: boolean,
 *   cloudflareProbeUrl?: string,
 *   browserProbeUrl?: string,
 *   stitchDir?: string,
 *   dbDialect?: string,
 *   connectedViewers?: number,
 *   pendingApprovals?: number,
 *   pendingCommands?: number,
 *   existingIntegrations?: Record<string, any> | null,
 *   workerStatus?: { online?: boolean, hostLabel?: string | null, lastHeartbeatIso?: string | null, engines?: Record<string, { tier?: string } | null> } | null
 * }} [options]
 */
export async function runLiveInfrastructureProbe({
  fetchImpl = null,
  env = process.env,
  tenantId = 'invtry-hq',
  githubRepo = 'RaymandooMoon/Ainventory',
  // Only for our own repository; any other repository is read without our token (public data only).
  useServerToken = false,
  cloudflareProbeUrl = 'https://ainvtry.com/',
  browserProbeUrl = '',
  stitchDir = path.resolve(process.cwd(), '.stitch'),
  dbDialect = 'sqlite',
  connectedViewers = 0,
  pendingApprovals = 0,
  pendingCommands = 0,
  existingIntegrations = null,
  workerStatus = null,
} = {}) {
  const nowIso = new Date().toISOString();
  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const uptimeMin = Math.max(1, Math.round(process.uptime() / 60));
  const serviceName = clean(env.K_SERVICE || 'ainventory-api', 48);
  const dialectLabel = String(dbDialect || 'sqlite').toUpperCase().slice(0, 12);
  const isPrimaryTenant = tenantId === 'invtry-hq' && githubRepo === 'RaymandooMoon/Ainventory';
  const hostLabel = formatHostLabel(cloudflareProbeUrl, 'ainvtry.com');

  const prevAntigravity = existingIntegrations?.antigravity;
  // updatedAtIso moves on every read; only connectionCheckedAtIso says when the bridge was last heard.
  const prevAntigravityRecent =
    workerStatus == null &&
    prevAntigravity?.status === 'active' &&
    prevAntigravity?.connection === 'ok' &&
    isWithinLastMs(prevAntigravity?.connectionCheckedAtIso, BRIDGE_EVIDENCE_TTL_MS);
  const antigravityUpdate = workerStatus?.online
    ? {
        id: 'antigravity',
        labelKo: '에이전트 작업 브리지',
        status: 'active',
        connection: 'ok',
        connectionCheckedAtIso: workerStatus.lastHeartbeatIso || null,
        waitingCount: pendingCommands,
        waitingTruncated: false,
        waitingLabel: pendingCommands > 0 ? `Pull 명령 ${pendingCommands}건 대기` : null,
        summary: `${workerStatus.hostLabel || 'OAuth Worker'} 연결됨${pendingCommands > 0 ? ` · Pull 명령 ${pendingCommands}건 대기` : ''} · 결재 ${pendingApprovals}건`,
        metric:
          Object.entries(workerStatus.engines || {})
            .map(([k, v]) => `${k}:${v?.tier || '—'}`)
            .join(' · ') || 'OAuth LIVE',
        updatedAtIso: nowIso,
        externalUrl: null,
      }
    : prevAntigravityRecent
      ? {
          ...prevAntigravity,
          id: 'antigravity',
          waitingCount: pendingCommands,
          waitingTruncated: false,
          waitingLabel: pendingCommands > 0 ? `Pull 명령 ${pendingCommands}건 대기` : null,
          updatedAtIso: nowIso,
        }
      : {
          id: 'antigravity',
          labelKo: '에이전트 작업 브리지',
          status: 'unknown',
          connection: 'unknown',
          connectionCheckedAtIso: null,
          waitingCount: pendingCommands,
          waitingTruncated: false,
          waitingLabel: pendingCommands > 0 ? `Pull 명령 ${pendingCommands}건 대기` : null,
          summary:
            pendingCommands > 0
              ? `연결은 확인 전 · Pull 명령 ${pendingCommands}건 대기 · 결재 ${pendingApprovals}건`
              : `명령 없음 · 연결은 확인 전 · 결재 ${pendingApprovals}건`,
          metric: '확인 전',
          updatedAtIso: nowIso,
          externalUrl: null,
        };

  /** @type {Record<string, any>} */
  const updates = {
    gcp: {
      id: 'gcp',
      labelKo: 'GCP 서버',
      status: memMb > 1400 ? 'warn' : 'unknown',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      waitingCount: null,
      waitingTruncated: false,
      waitingLabel: null,
      summary: `${env.K_SERVICE ? '이 컨테이너 기준' : '로컬 프로세스 기준'} · ${serviceName} · ${dialectLabel} · SSE ${connectedViewers}`,
      metric: `RSS ${memMb}MB · Up ${uptimeMin}m`,
      updatedAtIso: nowIso,
      externalUrl: null,
    },
    antigravity: antigravityUpdate,
  };

  const isTestEnv = env.NODE_ENV === 'test' || Boolean(env.VITEST) || env.OFFICE_PLATFORM_DISABLE_LIVE_PROBE === '1';
  const activeFetch = fetchImpl || (!isTestEnv ? fetch : null);

  const fetchJsonWithMetaTimeout = activeFetch
    ? async (url, headers = {}, timeoutMs = 2400) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await activeFetch(url, { headers, signal: ctrl.signal });
          if (!res?.ok) return null;
          return {
            data: await res.json(),
            lastModified: res?.headers?.get?.('last-modified') || null,
          };
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      }
    : null;

  const fetchJsonTimeout = activeFetch
    ? async (url, headers = {}, timeoutMs = 2400) => {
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
      }
    : null;

  const fetchPullsTimeout = activeFetch
    ? async (url, headers = {}, timeoutMs = 2400) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await activeFetch(url, { headers, signal: ctrl.signal });
          if (!res?.ok) return null;
          const data = await res.json();
          if (!Array.isArray(data)) return null;
          const linkHeader = res?.headers?.get?.('link') || '';
          return {
            items: data,
            truncated: data.length >= 100 || hasNextPageLink(linkHeader),
          };
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      }
    : null;

  const ghToken = (useServerToken && (env.GITHUB_TOKEN || env.GITHUB_ACTIONS_DISPATCH_TOKEN)) || '';
  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'spatial-ai-hq-probe/3.0',
    ...(ghToken ? { Authorization: `Bearer ${ghToken}` } : {}),
  };

  // 3. Google Stitch file check (0ms local for primary tenant, remote GitHub file for B2B tenants — never a live Stitch connection)
  const stitchUpdate = await probeStitchIntegration({
    stitchDir,
    isPrimaryTenant,
    githubRepo,
    fetchJsonWithMetaTimeout,
    fetchJsonTimeout,
    ghHeaders,
    nowIso,
  });
  // Preserve fresh live Stitch MCP pulse if it arrived recently (within 10m) and is active
  const prevStitch = existingIntegrations?.stitch;
  const prevStitchRecent =
    prevStitch?.status === 'active' &&
    prevStitch?.updatedAtIso &&
    Date.now() - Date.parse(prevStitch.updatedAtIso) < 10 * 60_000;
  if (!prevStitchRecent) {
    updates.stitch = stitchUpdate;
  }

  if (!activeFetch) {
    return updates;
  }

  // 1. Live GitHub PR / Actions probe (strictly tenant repo scoped)
  if (REPO_SLUG_RE.test(githubRepo)) {
    const [pullsResult, runsPayload] = await Promise.all([
      fetchPullsTimeout(`https://api.github.com/repos/${githubRepo}/pulls?state=open&per_page=100`, ghHeaders),
      fetchJsonTimeout(`https://api.github.com/repos/${githubRepo}/actions/runs?per_page=3`, ghHeaders),
    ]);
    const pulls = pullsResult ? pullsResult.items : null;
    const pullsOk = Array.isArray(pulls);
    const pullsTruncated = Boolean(pullsResult?.truncated);
    const runsOk = Array.isArray(runsPayload?.workflow_runs);

    const githubConnection = pullsOk && runsOk ? 'ok' : !pullsOk && !runsOk ? 'failed' : 'unknown';
    const githubCheckedAtIso = githubConnection === 'unknown' ? null : nowIso;

    if (pullsOk || runsOk) {
      const openPrs = pullsOk ? pulls.length : null;
      const runsList = runsOk ? runsPayload.workflow_runs : [];
      const latestRun = runsList.length > 0 ? runsList[0] : null;
      const latestConclusion = latestRun
        ? String(latestRun.conclusion || latestRun.status || '').toLowerCase()
        : '';
      const ciFail =
        latestConclusion === 'failure' ||
        latestConclusion === 'timed_out' ||
        latestConclusion === 'startup_failure';
      const ciRunning =
        latestConclusion === 'in_progress' ||
        latestConclusion === 'queued' ||
        latestConclusion === 'waiting' ||
        latestConclusion === 'pending' ||
        latestConclusion === 'requested';
      const ciPassed = latestConclusion === 'success';
      const ciStatus = ciFail ? 'failed' : ciPassed ? 'passed' : 'unknown';
      const ciResultKo = formatCiResultKo(ciStatus);
      const prMetric =
        openPrs !== null ? (pullsTruncated ? `PR ${openPrs}개 이상` : `PR ${openPrs}`) : 'PR –';
      const prSummary =
        openPrs !== null
          ? pullsTruncated
            ? `PR ${openPrs}개 이상`
            : `PR ${openPrs}건`
          : 'PR API 응답 실패';
      const ciDetail = !runsOk
        ? 'CI 확인 전 (Actions API 응답 실패)'
        : latestRun
          ? ciFail
            ? latestRun.name
              ? `CI 실패 (${clean(latestRun.name, 36)}: ${latestConclusion})`
              : `CI 실패 (${latestConclusion})`
            : ciPassed
              ? latestRun.name
                ? `CI 통과 (${clean(latestRun.name, 36)})`
                : 'CI 통과'
              : ciRunning
                ? latestRun.name
                  ? `CI 확인 전 (${clean(latestRun.name, 36)}: 실행 중)`
                  : 'CI 확인 전 (실행 중)'
                : latestRun.name
                  ? `CI 확인 전 (${clean(latestRun.name, 36)}: ${latestConclusion || 'unknown'})`
                  : `CI 확인 전 (${latestConclusion || 'unknown'})`
          : 'CI 확인 전';
      const githubStatus = ciFail ? 'warn' : githubConnection === 'ok' ? 'ok' : 'unknown';
      const waitingLabel =
        openPrs !== null && openPrs > 0
          ? pullsTruncated
            ? `열린 PR ${openPrs}개 이상`
            : `열린 PR ${openPrs}건`
          : null;
      updates.github = {
        id: 'github',
        labelKo: 'GitHub PR/CI',
        status: githubStatus,
        connection: githubConnection,
        connectionCheckedAtIso: githubCheckedAtIso,
        ciStatus,
        waitingCount: openPrs,
        waitingTruncated: pullsTruncated,
        waitingLabel,
        summary: `${githubRepo.split('/').pop()} · ${prSummary} · ${ciDetail}`,
        metric: `${prMetric} · CI ${ciResultKo}`,
        updatedAtIso: nowIso,
        externalUrl: safeHttpUrl(latestRun?.html_url || pulls?.[0]?.html_url || `https://github.com/${githubRepo}`),
      };
    } else {
      updates.github = {
        id: 'github',
        labelKo: 'GitHub PR/CI',
        status: 'error',
        connection: 'failed',
        connectionCheckedAtIso: nowIso,
        ciStatus: 'unknown',
        waitingCount: null,
        waitingTruncated: false,
        waitingLabel: null,
        summary: `${githubRepo} · GitHub API 응답 실패 · CI 확인 전`,
        metric: 'PR – · CI 확인 전',
        updatedAtIso: nowIso,
        externalUrl: `https://github.com/${githubRepo}`,
      };
    }
  }

  // 2. Live Cloudflare Edge Probe (HEAD tenant domain)
  const safeProbeUrl = safeHttpUrl(cloudflareProbeUrl);
  if (safeProbeUrl) {
    const cfCtrl = new AbortController();
    const cfTimer = setTimeout(() => cfCtrl.abort(), 2400);
    const t0 = Date.now();
    try {
      const cfRes = await activeFetch(safeProbeUrl, {
        method: 'HEAD',
        redirect: 'manual',
        headers: { 'User-Agent': 'spatial-ai-hq-probe/3.0' },
        signal: cfCtrl.signal,
      });
      const ttfbMs = Math.max(1, Date.now() - t0);
      const cfRay = clean(cfRes?.headers?.get?.('cf-ray') || '', 16);
      const status = Number(cfRes?.status ?? 0);
      const ok = Boolean(cfRes?.ok || (status >= 200 && status < 400));
      updates.cloudflare = {
        id: 'cloudflare',
        labelKo: 'Cloudflare Edge',
        status: ok ? (ttfbMs > 1200 ? 'warn' : 'ok') : 'error',
        connection: ok ? 'ok' : 'failed',
        connectionCheckedAtIso: nowIso,
        waitingCount: null,
        waitingTruncated: false,
        waitingLabel: null,
        summary: `${hostLabel} · HTTP ${status}${cfRay ? ` · ${cfRay}` : ' · cf-ray 없음'}`,
        metric: `HTTP ${status} · ${ttfbMs}ms`,
        updatedAtIso: nowIso,
        externalUrl: safeProbeUrl,
      };
    } catch {
      updates.cloudflare = {
        id: 'cloudflare',
        labelKo: 'Cloudflare Edge',
        status: 'error',
        connection: 'failed',
        connectionCheckedAtIso: nowIso,
        waitingCount: null,
        waitingTruncated: false,
        waitingLabel: null,
        summary: `${hostLabel} 응답 실패 (타임아웃·네트워크 오류)`,
        metric: '응답 실패',
        updatedAtIso: nowIso,
        externalUrl: safeProbeUrl,
      };
    } finally {
      clearTimeout(cfTimer);
    }
  }

  // 4. Plain HTTP GET reachability check (does not inspect DOM, CSP, HSTS, or page content)
  const prevBrowser = existingIntegrations?.['gemini-browser'];
  const prevBrowserRecent =
    prevBrowser?.status === 'active' &&
    prevBrowser?.updatedAtIso &&
    Date.now() - Date.parse(prevBrowser.updatedAtIso) < 10 * 60_000;

  if (!prevBrowserRecent && safeProbeUrl) {
    const resolvedBrowserUrl =
      safeHttpUrl(browserProbeUrl) ||
      (isPrimaryTenant ? new URL('/dev-slice/', safeProbeUrl).toString() : safeProbeUrl);
    const brCtrl = new AbortController();
    const brTimer = setTimeout(() => brCtrl.abort(), 2400);
    try {
      const brRes = await activeFetch(resolvedBrowserUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'text/html,*/*;q=0.8',
          'User-Agent': 'gemini-virtual-browser-probe/3.0',
        },
        signal: brCtrl.signal,
      });
      const status = Number(brRes?.status ?? 0);
      const ok = Boolean(brRes?.ok || (status >= 200 && status < 400));
      // Drain/cancel body cleanly so sockets are not leaked
      try {
        await brRes?.body?.cancel?.();
      } catch {
        // ignore cancel error
      }
      const responseLabel = `페이지 응답 ${status} (내용은 확인 안 함)`;
      updates['gemini-browser'] = {
        id: 'gemini-browser',
        labelKo: 'Gemini 가상 브라우저',
        status: ok ? 'unknown' : 'warn',
        connection: 'unknown',
        connectionCheckedAtIso: null,
        waitingCount: null,
        waitingTruncated: false,
        waitingLabel: null,
        summary: responseLabel,
        metric: responseLabel,
        updatedAtIso: nowIso,
        externalUrl: resolvedBrowserUrl,
      };
    } catch {
      const noResponseLabel = '페이지 응답 없음 (내용은 확인 안 함)';
      updates['gemini-browser'] = {
        id: 'gemini-browser',
        labelKo: 'Gemini 가상 브라우저',
        status: 'warn',
        connection: 'unknown',
        connectionCheckedAtIso: null,
        waitingCount: null,
        waitingTruncated: false,
        waitingLabel: null,
        summary: '페이지 응답 없음 (내용·브라우저 연결 확인 안 함)',
        metric: noResponseLabel,
        updatedAtIso: nowIso,
        externalUrl: resolvedBrowserUrl,
      };
    } finally {
      clearTimeout(brTimer);
    }
  }

  return updates;
}

/**
 * Collects live real-world approval candidates from open GitHub PRs and pending CBT feedback rows.
 * Normalized with deterministic `externalKey` so repeated sync calls are strictly idempotent.
 */
export async function collectLiveApprovalCandidates({
  db = null,
  env = process.env,
  fetchImpl = null,
  githubRepo = 'RaymandooMoon/Ainventory',
  useServerToken = false,
  includeCbt = true,
} = {}) {
  /** @type {Array<Record<string, any>>} */
  const candidates = [];
  // A null count means the source could not be read. Sources this company does not have are omitted.
  /** @type {{github?: number | null, cbt?: number | null}} */
  const sources = {};
  if (githubRepo) sources.github = null;
  if (includeCbt) sources.cbt = null;

  const isTestEnv = env.NODE_ENV === 'test' || Boolean(env.VITEST) || env.OFFICE_PLATFORM_DISABLE_LIVE_PROBE === '1';
  const activeFetch = fetchImpl || (!isTestEnv ? fetch : null);

  if (activeFetch && REPO_SLUG_RE.test(githubRepo)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const ghToken = (useServerToken && (env.GITHUB_TOKEN || env.GITHUB_ACTIONS_DISPATCH_TOKEN)) || '';
      const res = await activeFetch(`https://api.github.com/repos/${githubRepo}/pulls?state=open&per_page=8`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'spatial-ai-hq-sync/3.0',
          ...(ghToken ? { Authorization: `Bearer ${ghToken}` } : {}),
        },
        signal: ctrl.signal,
      });
      if (res?.ok) {
        const pulls = await res.json();
        if (Array.isArray(pulls)) {
          for (const pr of pulls) {
            const num = Number(pr?.number);
            if (!Number.isInteger(num) || num <= 0) continue;
            // The merge approval holds for this commit only. Unread stays undefined, and the executor then refuses to merge.
            const headSha = /^[a-f0-9]{40}$/i.test(String(pr?.head?.sha || '')) ? String(pr.head.sha).toLowerCase() : undefined;
            candidates.push({
              externalKey: `gh-pr:${githubRepo}#${num}`,
              actionType: 'github_merge',
              agentId: 'exec-aro',
              sourceApp: 'github',
              title: `PR #${num}: ${clean(pr?.title || 'Pull Request', 96)}`,
              summary: `${githubRepo} · ${clean(pr?.user?.login || 'author', 36)} · ${clean(pr?.head?.ref || '', 32)}${headSha ? `@${headSha.slice(0, 7)}` : ''} → ${clean(pr?.base?.ref || 'main', 24)}`,
              externalUrl: safeHttpUrl(pr?.html_url) || `https://github.com/${githubRepo}/pull/${num}`,
              meta: {
                repo: githubRepo,
                pullNumber: num,
                headRef: clean(pr?.head?.ref || '', 64),
                headSha,
                baseRef: clean(pr?.base?.ref || 'main', 64),
              },
            });
          }
          sources.github = candidates.length;
        }
      }
    } catch {
      // Keep the unread count and continue with feedback.
    } finally {
      clearTimeout(timer);
    }
  }

  if (includeCbt && db && typeof db.prepare === 'function') {
    const before = candidates.length;
    try {
      const rows = await db
        .prepare(
          `SELECT id, category, severity, message, route, status, created_at
           FROM cbt_feedback_reports
           WHERE status IN ('new', 'triaged', 'needs_founder')
           ORDER BY created_at DESC
           LIMIT 8`
        )
        .all();
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const fid = Number(row?.id);
          if (!Number.isInteger(fid) || fid <= 0) continue;
          const severity = clean(String(row?.severity || 'normal'), 24);
          const category = clean(String(row?.category || 'bug'), 24);
          candidates.push({
            externalKey: `cbt-feedback:${fid}`,
            actionType: 'cbt_approve',
            agentId: severity === 'p0_crash' ? 'exec-cto' : 'exec-aro',
            sourceApp: 'cbt-feedback',
            title: `CBT #${fid} [${severity}]: ${clean(String(row?.message || '사용자 피드백'), 84)}`,
            summary: `유형 ${category} · 경로 ${clean(String(row?.route || '/'), 40)} · 상태 ${clean(String(row?.status || 'new'), 24)}`,
            externalUrl: null,
            meta: {
              feedbackId: String(fid),
              severity,
              category,
            },
          });
        }
        sources.cbt = candidates.length - before;
      }
    } catch {
      // CBT table may not exist in isolated test databases
    }
  }

  return { candidates, sources };
}
