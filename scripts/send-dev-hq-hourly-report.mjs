#!/usr/bin/env node
/**
 * scripts/send-dev-hq-hourly-report.mjs
 * ---------------------------------------------------------------------------
 * Hourly CEO Direct Progress Report (`[iNVTRY CEO 직보]`) dispatched to
 * Chairman Raymond Moon (`raymond@ainvtry.com`) every hour via Resend.
 *
 * Strictly routes through `server/devHqReportMailer.js` (Channel 1: CEO_DIRECT_REPORT).
 * Collects live GitHub commits (last 1h & 24h), CI/deploy workflow health,
 * open PRs/issues, CBT cloud feedback health, UPM/test/secrets telemetry,
 * and active department work across CEO/ARO/CTO wings.
 * Never logs or exposes any secret values.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getKstNowParts } from './send-founder-briefing-email.mjs';
import {
  buildDualChannelReportEmail,
  dispatchDualChannelReportEmail,
} from '../server/devHqReportMailer.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function parseArgs(argv) {
  const args = { dryRun: false, outHtml: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') {
      args.dryRun = true;
    } else if (argv[i] === '--out-html' && argv[i + 1]) {
      args.outHtml = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function readJsonSafe(relPath, fallback = null) {
  try {
    const abs = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(abs)) return fallback;
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    return fallback;
  }
}

function formatKstHourLabel(date = new Date()) {
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (t) => parts.find((p) => p.type === t)?.value || '00';
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')} KST`;
}

function collectLocalRecentCommits() {
  try {
    const raw = execFileSync(
      'git',
      ['log', '-n', '5', '--pretty=format:%h|%cs|%s'],
      { cwd: REPO_ROOT, encoding: 'utf8' }
    ).trim();
    if (!raw) return [];
    return raw.split('\n').map((line) => {
      const [sha, date, ...msgParts] = line.split('|');
      return { sha, date, message: msgParts.join('|').trim() };
    });
  } catch {
    return [];
  }
}

async function fetchGitHubJson(endpoint, token, fetchImpl = fetch, includePage = false) {
  if (!token) return null;
  try {
    const res = await fetchImpl(`https://api.github.com${endpoint}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ainvtry-ceo-hourly-report',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = await res.json();
    if (!includePage) return body;
    const hasNext = /rel="next"/i.test(res.headers?.get?.('link') ?? '');
    return { body, hasNext };
  } catch {
    return null;
  }
}

function pageCount(page) {
  if (!Array.isArray(page?.body)) return '–';
  const count = page.body.length;
  return page.hasNext ? `${count}건 이상 / ${count} or more` : `${count}건`;
}

async function fetchCbtFeedbackSummary(env, fetchImpl = fetch) {
  const baseUrl = String(env.CBT_API_BASE_URL || 'https://ainvtry.com').replace(/\/+$/, '');
  const batchToken = String(env.CBT_BATCH_API_TOKEN || '').trim();
  if (!batchToken) return null;
  try {
    const res = await fetchImpl(`${baseUrl}/api/admin/cbt-feedback/daily-health`, {
      headers: {
        Accept: 'application/json',
        'X-CBT-Batch-Token': batchToken,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    return (await res.json())?.stats ?? null;
  } catch {
    return null;
  }
}

export async function buildHourlyCeoReportPayload({
  env = process.env,
  now = new Date(),
  fetchImpl = fetch,
} = {}) {
  const repoSlug = String(env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory').trim();
  const ghToken = String(env.GITHUB_TOKEN || '').trim();
  const kstLabel = formatKstHourLabel(now);
  const oneHourAgoIso = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

  const [recentCommitsApi, runsApi, openPrsApi, cbtHealth] = await Promise.all([
    fetchGitHubJson(
      `/repos/${repoSlug}/commits?since=${encodeURIComponent(oneHourAgoIso)}&per_page=100`,
      ghToken,
      fetchImpl,
      true
    ),
    fetchGitHubJson(`/repos/${repoSlug}/actions/runs?per_page=8`, ghToken, fetchImpl),
    fetchGitHubJson(`/repos/${repoSlug}/pulls?state=open&per_page=100`, ghToken, fetchImpl, true),
    fetchCbtFeedbackSummary(env, fetchImpl),
  ]);

  const irDeck = readJsonSafe('docs/ir-deck/ir-deck.data.json', null);
  const upmSummary = readJsonSafe('docs/user-process-map.summary.json', null);
  const secretsList = readJsonSafe('docs/PRODUCTION_SECRETS_CHECKLIST.json', null);
  const roster = readJsonSafe('ops/company/roster.json', null);

  const rawChecks = Number(irDeck?.tests?.caseCount);
  const rawSuites = Number(irDeck?.tests?.suiteCount);
  const checksPass = Number.isFinite(rawChecks) && rawChecks > 0 ? rawChecks : null;
  const suitesCount = Number.isFinite(rawSuites) && rawSuites > 0 ? rawSuites : null;

  const rawUpmTotal = Number(upmSummary?.total ?? upmSummary?.totalJourneys);
  const rawUpmE2e = Number(upmSummary?.e2eCovered ?? upmSummary?.e2eCoveredJourneys);
  const upmTotal = Number.isFinite(rawUpmTotal) && rawUpmTotal > 0 ? rawUpmTotal : null;
  const upmE2e = Number.isFinite(rawUpmE2e) && rawUpmE2e >= 0 ? rawUpmE2e : null;

  const hasSecrets = Array.isArray(secretsList?.items);
  const secretItems = hasSecrets ? secretsList.items : [];
  const registeredSecrets = hasSecrets
    ? secretItems.filter((i) => i.status === 'registered').length
    : null;
  const pendingSecrets = hasSecrets
    ? secretItems.filter((i) => i.status !== 'registered').length
    : null;

  const commitsLoaded = Array.isArray(recentCommitsApi?.body);
  const lastHourCommits = commitsLoaded ? recentCommitsApi.body : [];
  const localCommits = collectLocalRecentCommits();
  const latestCommitLine = !commitsLoaded
    ? localCommits.length > 0
      ? `최근 1시간 원격 커밋 확인 전 · 로컬 최신: ${localCommits[0].sha} "${localCommits[0].message}"`
      : '최근 1시간 신규 커밋: 확인 전'
    : lastHourCommits.length > 0
      ? `최근 1시간 신규 커밋 ${pageCount(recentCommitsApi)} — 최신: ${String(lastHourCommits[0]?.sha || '').slice(0, 7)} "${String(lastHourCommits[0]?.commit?.message || '').split('\n')[0]}"`
      : localCommits.length > 0
        ? `최근 1시간 신규 커밋 0건 · 로컬 최신: ${localCommits[0].sha} "${localCommits[0].message}"`
        : '최근 1시간 신규 커밋 0건';

  const workflowRuns = Array.isArray(runsApi?.workflow_runs) ? runsApi.workflow_runs : [];
  const failedRuns = workflowRuns.filter((r) => r.conclusion === 'failure').length;
  const inProgressRuns = workflowRuns.filter((r) => r.status === 'in_progress').length;
  const ciLine =
    workflowRuns.length > 0
      ? `CI · 배포 파이프라인: 최근 ${workflowRuns.length}건 중 진행 중 ${inProgressRuns}건 · 실패 ${failedRuns}건`
      : 'CI · 배포 파이프라인: 확인 전';

  const totalOpen = cbtHealth?.totalOpen ?? '–';
  const p0Open = cbtHealth?.p0OpenCount ?? '–';
  const cbtLine = `CBT 미처리 ${totalOpen}건 · P0 긴급 ${p0Open}건 / Open reports ${totalOpen} · Open P0 reports ${p0Open}`;

  const hasRoster = Array.isArray(roster?.executives) && Array.isArray(roster?.departments);
  const leaderCount = hasRoster
    ? roster.executives.length + roster.departments.length
    : null;

  const checksText =
    suitesCount !== null && checksPass !== null
      ? `${suitesCount}개 묶음(${checksPass}개 항목)`
      : '–';
  const upmText = upmE2e !== null && upmTotal !== null ? `${upmE2e}/${upmTotal}` : '확인 전';
  const secretsText =
    registeredSecrets !== null && pendingSecrets !== null
      ? `${registeredSecrets}건 등록 / ${pendingSecrets}건 대기`
      : '–';
  const leaderText = leaderCount !== null ? `${leaderCount}인` : '–';
  const prText = pageCount(openPrsApi);

  const summaryLines = [
    `[전사 코드 · 배포 현황] ${latestCommitLine}`,
    `[자동화 파이프라인] ${ciLine} · 오픈 PR ${prText}`,
    `[제보 구름 접수 현황] ${cbtLine}`,
    `[CTO 6부서 (Marcus "Forge" Han)] 기록된 자동 품질 검증 ${checksText} · UPM ${upmText}`,
    `[ARO 3부서 (Claire "Mirror" Seo)] 임직원 정원 ${leaderText} · 감사 확인 전 (초안)`,
    `[CEO 4부서 (Julian "Anchor" Vance)] 운영 시크릿 ${secretsText} · 다음 닉네임 지명일 2027-01-01`,
    '실시간 가상 사옥 및 의장 관제실: https://ainvtry.com/dev',
  ];

  return {
    channel: 'CEO_DIRECT_REPORT',
    headline: `매시 정각 전사 진행 상황 보고 (${kstLabel})`,
    summaryLines,
    quorumSummary: null,
    aroAuditAttestation: null,
  };
}

const dispatchKeyAt = (when) => {
  const { dateStr, hour } = getKstNowParts(when);
  return `dev-hq-hourly:${dateStr}:${String(hour).padStart(2, '0')}`;
};

/**
 * What the server's answer proves: 'sent', 'already_sent' (this hour) or 'not_tried'. Throws on a failed send
 * and on any answer that leaves it open.
 * @param {any} body
 */
export function checkHourlyResponse(body, now = new Date()) {
  if (body?.ok === true && body.skipReason == null) {
    if (body.status === 'sent' && body.emailSent === true) return 'sent';
    // The hour may turn between the server's answer and this check.
    const keys = [dispatchKeyAt(now), dispatchKeyAt(new Date(now.getTime() - 5 * 60 * 1000))];
    if (body.status === 'already_sent' && body.emailSent === false && keys.includes(body.dispatchKey)) {
      return 'already_sent';
    }
  }
  if (body?.status === 'skipped' && body.skipReason === 'RESEND_API_KEY_NOT_CONFIGURED') return 'not_tried';
  if (body?.status === 'skipped' && body.skipReason === 'DELIVERY_FAILED') throw new Error('DELIVERY_FAILED');
  if (body?.status === 'dry_run') throw new Error('UNEXPECTED_DRY_RUN');
  throw new Error('UNCONFIRMED_HOURLY_REPORT');
}

/**
 * The same for the whole call: no connection (curl 6, 7) or a refusal at the door means the server never tried.
 * @param {{ httpCode: string, curlExit: string, readBody: () => string, now?: Date }} call
 */
export function checkHourlyCall({ httpCode, curlExit, readBody, now }) {
  if (['6', '7'].includes(curlExit)) return 'not_tried';
  if (curlExit === '0' && ['401', '403', '404'].includes(httpCode)) return 'not_tried';
  if (curlExit !== '0' || httpCode !== '200') throw new Error('UNCONFIRMED_HOURLY_REPORT');
  let body;
  try {
    body = JSON.parse(readBody());
  } catch {
    throw new Error('INVALID_RESPONSE');
  }
  return checkHourlyResponse(body, now);
}

async function main() {
  if (process.argv[2] === '--check-response') {
    const [httpCode, curlExit, bodyPath] = process.argv.slice(3);
    try {
      const outcome = checkHourlyCall({ httpCode, curlExit, readBody: () => fs.readFileSync(bodyPath, 'utf8') });
      console.log('[hourly-ceo-report]', outcome);
      process.exitCode = outcome === 'not_tried' ? 3 : 0;
    } catch (error) {
      console.error('[hourly-ceo-report]', error.message);
      process.exitCode = 1;
    }
    return;
  }
  const args = parseArgs(process.argv.slice(2));
  const payload = await buildHourlyCeoReportPayload({ env: process.env });
  const built = buildDualChannelReportEmail(payload, { env: process.env });

  if (args.outHtml) {
    fs.writeFileSync(args.outHtml, built.html, 'utf8');
  }

  if (args.dryRun) {
    console.log(
      JSON.stringify({
        ok: true,
        dryRun: true,
        recipientCount: built.to.length,
        linesCount: payload.summaryLines.length,
      })
    );
    return;
  }

  const result = await dispatchDualChannelReportEmail(payload, { env: process.env });
  console.log(
    JSON.stringify({
      ok: result.ok,
      delivered: result.delivered,
      dryRun: result.dryRun,
      reason: result.reason || null,
      recipientCount: result.recipientCount,
    })
  );
  if (!result.delivered && !result.dryRun) {
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('[dev-hq-hourly-report] fatal:', err?.code || /\bHTTP \d{3}\b/.exec(String(err?.message))?.[0] || err?.name || 'UNKNOWN');
    process.exit(1);
  });
}
