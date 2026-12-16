/**
 * Shared /dev HQ helpers: ops/company ledger readers, live-ops inference, telemetry scrubbing,
 * schema bootstrap, Tier 1 public projections and dual-tier access resolution.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getCbtDailyHealthStats } from '../cbtFeedbackService.js';
import { resolveChairmanRecipient } from '../devHqReportMailer.js';
import { consumeDistributedRateLimit } from '../rateLimitStore.js';
import { createServerLogger, isBenignDdlError } from '../serverLogger.js';

const serverLog = createServerLogger('devHqRouter');

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
export const CHARTER_PATH = path.join(REPO_ROOT, 'ops', 'company', 'charter.json');
export const ROSTER_PATH = path.join(REPO_ROOT, 'ops', 'company', 'roster.json');
export const MINUTES_DIR = path.join(REPO_ROOT, 'ops', 'company', 'minutes');
export const SECRETS_CHECKLIST_PATH = path.join(REPO_ROOT, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.json');
export const IR_DECK_DATA_PATH = path.join(REPO_ROOT, 'docs', 'ir-deck', 'ir-deck.data.json');

export const initializedHqDbs = new WeakSet();

export function sha256Buffer(input) {
  return crypto.createHash('sha256').update(String(input || ''), 'utf8').digest();
}

export function verifyConstantTimeToken(provided, expected) {
  const cleanProvided = String(provided || '').trim();
  const cleanExpected = String(expected || '').trim();
  if (cleanExpected.length < 24 || cleanProvided.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(sha256Buffer(cleanProvided), sha256Buffer(cleanExpected));
}

export function evaluateExactTwoThirdsQuorum(yesWeight, eligiblePoolWeight) {
  const yesScaled = Math.round(Number(yesWeight || 0) * 10);
  const poolScaled = Math.round(Number(eligiblePoolWeight || 0) * 10);
  if (poolScaled <= 0 || yesScaled < 0) return false;
  return yesScaled * 3 >= poolScaled * 2;
}

export function readJsonFileSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function loadAllMinutesFiles() {
  try {
    if (!fs.existsSync(MINUTES_DIR)) return [];
    const files = fs
      .readdirSync(MINUTES_DIR)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .reverse();
    return files
      .map((name) => readJsonFileSafe(path.join(MINUTES_DIR, name), null))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function loadPendingSecretsCountsSafe() {
  const parsed = readJsonFileSafe(SECRETS_CHECKLIST_PATH, null);
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  let pendingTotal = 0;
  let pendingP0 = 0;
  let registeredTotal = 0;
  for (const item of items) {
    if (item?.status === 'registered') {
      registeredTotal += 1;
    } else if (item?.status === 'pending') {
      pendingTotal += 1;
      if (item?.priority === 'P0') pendingP0 += 1;
    }
  }
  return { pendingTotal, pendingP0, registeredTotal };
}

export const LIVE_OPS_CACHE_TTL_MS = 45_000;
let liveGithubOpsCache = { fetchedAtMs: 0, runs: [], commits: [] };

export function inferActorIdsFromCommitMessage(message) {
  const lower = String(message || '').toLowerCase();
  if (/dev-hq|stitch|design|ui|css|layout|canvas/.test(lower)) {
    return { actorIds: ['dept-cto-stitch', 'dept-cto-client'], collaboratorId: 'exec-cto' };
  }
  if (/server|api|auth|security|oauth|db|sql/.test(lower)) {
    return { actorIds: ['dept-cto-backend', 'dept-cto-security'], collaboratorId: 'exec-cto' };
  }
  if (/test|e2e|qc|verify|upm|ci|workflow/.test(lower)) {
    return { actorIds: ['dept-cto-qc', 'exec-cto'], collaboratorId: 'exec-aro' };
  }
  if (/ir|deck|finance|margin|pricing|sales|marketing/.test(lower)) {
    return { actorIds: ['dept-ceo-finance', 'dept-ceo-treasury', 'dept-ceo-marketing'], collaboratorId: 'exec-ceo' };
  }
  if (/3d|avatar|vision|cloth|wardrobe/.test(lower)) {
    return { actorIds: ['dept-cto-3d-ai', 'dept-cto-client'], collaboratorId: 'exec-cto' };
  }
  return { actorIds: ['exec-ceo', 'exec-cto', 'exec-aro'], collaboratorId: 'exec-ceo' };
}

export function inferActorIdsFromWing(targetWing) {
  if (targetWing === 'CTO_WING') {
    return ['exec-cto', 'dept-cto-stitch', 'dept-cto-client', 'dept-cto-backend', 'dept-cto-qc'];
  }
  if (targetWing === 'CEO_DIRECT') {
    return ['exec-ceo', 'dept-ceo-finance', 'dept-ceo-treasury', 'dept-ceo-marketing', 'dept-ceo-sales'];
  }
  if (targetWing === 'ARO_WING') {
    return ['exec-aro', 'dept-aro-eval', 'dept-aro-talent', 'dept-aro-audit'];
  }
  return ['exec-ceo', 'exec-aro', 'exec-cto'];
}

export async function fetchGithubLiveSignals({ env = process.env, fetchImpl = fetch } = {}) {
  if (
    env.NODE_ENV === 'test' ||
    process.env.NODE_ENV === 'test' ||
    env.VITEST ||
    process.env.VITEST ||
    env.DEV_HQ_DISABLE_GITHUB_POLL === '1'
  ) {
    return { runs: [], commits: [] };
  }
  const now = Date.now();
  if (now - liveGithubOpsCache.fetchedAtMs < LIVE_OPS_CACHE_TTL_MS) {
    return liveGithubOpsCache;
  }

  const repo = String(env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory').trim();
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ainvtry-dev-hq/1.0',
  };
  if (env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  }

  const fetchWithTimeout = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    try {
      const res = await fetchImpl(url, { headers, signal: controller.signal });
      if (!res || !res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const [runsJson, commitsJson] = await Promise.all([
    fetchWithTimeout(`https://api.github.com/repos/${repo}/actions/runs?per_page=4`),
    fetchWithTimeout(`https://api.github.com/repos/${repo}/commits?per_page=5`),
  ]);

  const runs = Array.isArray(runsJson?.workflow_runs) ? runsJson.workflow_runs : [];
  const commits = Array.isArray(commitsJson) ? commitsJson : [];
  liveGithubOpsCache = { fetchedAtMs: now, runs, commits };
  return liveGithubOpsCache;
}

export const ALLOWED_TELEMETRY_SOURCES = new Set(['STITCH_MCP', 'AGENT_TASK', 'SUBAGENT']);
export const ALLOWED_TELEMETRY_ACTIONS = new Set(['START', 'HEARTBEAT', 'COMPLETE']);

export function scrubTelemetryText(input, maxLen = 96) {
  return String(input || '')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, '[REDACTED]')
    .replace(/\b(?:sk|pk|re|ghp|gho|ghu|AIza)[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]')
    .replace(/\/(?:home|Users|opt|etc|var)\/[^\s'"]+/g, '[workspace]')
    .trim()
    .slice(0, maxLen);
}

export async function collectRealCompanyOperations({ db, env, fetchImpl, isChairman }) {
  const nowMs = Date.now();
  const ACTIVE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes real work window
  const activeTasks = [];
  const recentCompletedTasks = [];

  // 0. Real-Time Agent & MCP Live Telemetry Sessions (RES-006 ~ RES-008, strict TTL auto-expiry)
  if (db && typeof db.prepare === 'function') {
    try {
      await db
        .prepare(`UPDATE dev_hq_live_sessions SET status = 'EXPIRED' WHERE status = 'ACTIVE' AND expires_at_ms <= ?`)
        .run(nowMs);
      const liveRows = await db
        .prepare(
          `SELECT session_id, actor_ids_json, collaborator_id, source, status,
                  title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
                  updated_at_ms, expires_at_ms
           FROM dev_hq_live_sessions
           WHERE status = 'ACTIVE' AND expires_at_ms > ?
           ORDER BY updated_at_ms DESC
           LIMIT 8`
        )
        .all(nowMs);
      for (const row of Array.isArray(liveRows) ? liveRows : []) {
        let actorIds = [];
        try {
          const parsed = JSON.parse(String(row.actor_ids_json || '[]'));
          if (Array.isArray(parsed)) actorIds = parsed.map((x) => String(x)).filter(Boolean);
        } catch {
          actorIds = [];
        }
        if (actorIds.length === 0) continue;
        activeTasks.push({
          id: `live-${row.session_id}`,
          source: String(row.source || 'AGENT_TASK'),
          status: 'ACTIVE',
          actorIds,
          collaboratorId: row.collaborator_id ? String(row.collaborator_id) : null,
          titleKo: isChairman ? String(row.detail_chairman_ko || row.title_public_ko) : String(row.title_public_ko),
          titleEn: isChairman ? String(row.detail_chairman_en || row.title_public_en) : String(row.title_public_en),
          timestamp: new Date(Number(row.updated_at_ms || nowMs)).toISOString(),
        });
      }
    } catch (err) {
      serverLog.warn('table_read_failed', err);
      // Safe fallback if table not yet created
    }
  }

  // 1. Real GitHub Actions & Commits
  const gh = await fetchGithubLiveSignals({ env, fetchImpl });
  for (const run of gh.runs.slice(0, 4)) {
    const status = String(run?.status || '').toLowerCase();
    const name = String(run?.name || 'CI Workflow').slice(0, 64);
    const updatedAt = String(run?.updated_at || run?.created_at || new Date().toISOString());
    if (status === 'in_progress' || status === 'queued' || status === 'requested') {
      activeTasks.push({
        id: `gh-run-${run.id}`,
        source: 'GITHUB_ACTIONS',
        status: 'ACTIVE',
        actorIds: ['exec-cto', 'dept-cto-qc', 'dept-cto-backend'],
        collaboratorId: 'exec-cto',
        titleKo: `CI/워크플로 실행 중: ${name}`,
        titleEn: `CI Running: ${name}`,
        timestamp: updatedAt,
      });
    } else if (recentCompletedTasks.length < 3) {
      recentCompletedTasks.push({
        id: `gh-run-${run.id}`,
        source: 'GITHUB_ACTIONS',
        status: 'RECENT_COMPLETED',
        actorIds: ['dept-cto-qc'],
        collaboratorId: null,
        titleKo: `워크플로 완료: ${name} (${run?.conclusion || status})`,
        titleEn: `Workflow done: ${name} (${run?.conclusion || status})`,
        timestamp: updatedAt,
      });
    }
  }

  for (const commit of gh.commits.slice(0, 3)) {
    const rawMsg = String(commit?.commit?.message || '').split('\n')[0].trim().slice(0, 72);
    const commitDate = String(commit?.commit?.author?.date || commit?.commit?.committer?.date || '');
    const commitMs = commitDate ? Date.parse(commitDate) : 0;
    const mapped = inferActorIdsFromCommitMessage(rawMsg);
    const shortSha = String(commit?.sha || '').slice(0, 7);
    if (commitMs > 0 && nowMs - commitMs <= ACTIVE_WINDOW_MS) {
      activeTasks.push({
        id: `git-${shortSha}`,
        source: 'GIT_COMMIT',
        status: 'ACTIVE',
        actorIds: mapped.actorIds,
        collaboratorId: mapped.collaboratorId,
        titleKo: `최근 배포 검증 중 (${shortSha}): ${rawMsg}`,
        titleEn: `Verifying deploy (${shortSha}): ${rawMsg}`,
        timestamp: commitDate,
      });
    } else if (recentCompletedTasks.length < 4 && shortSha) {
      recentCompletedTasks.push({
        id: `git-${shortSha}`,
        source: 'GIT_COMMIT',
        status: 'RECENT_COMPLETED',
        actorIds: mapped.actorIds.slice(0, 1),
        collaboratorId: null,
        titleKo: `커밋 반영 (${shortSha}): ${rawMsg}`,
        titleEn: `Committed (${shortSha}): ${rawMsg}`,
        timestamp: commitDate || new Date().toISOString(),
      });
    }
  }

  // 2. Real Chairman Directives from DB (active if issued within last 15 min)
  if (db && typeof db.prepare === 'function') {
    try {
      const latestCommands = await db
        .prepare(
          `SELECT id, command_type, target_wing, directive, created_at
           FROM dev_hq_chairman_commands
           ORDER BY id DESC
           LIMIT 3`
        )
        .all();
      for (const cmd of Array.isArray(latestCommands) ? latestCommands : []) {
        const createdIso = String(cmd.created_at || '').includes('T')
          ? String(cmd.created_at)
          : `${String(cmd.created_at || '').replace(' ', 'T')}Z`;
        const createdMs = Date.parse(createdIso);
        if (Number.isFinite(createdMs) && nowMs - createdMs <= ACTIVE_WINDOW_MS) {
          const publicLabelKo = `의장 지시 집행 중 (${cmd.target_wing})`;
          const publicLabelEn = `Executing Chairman Directive (${cmd.target_wing})`;
          activeTasks.push({
            id: `chair-cmd-${cmd.id}`,
            source: 'CHAIRMAN_DIRECTIVE',
            status: 'ACTIVE',
            actorIds: inferActorIdsFromWing(cmd.target_wing),
            collaboratorId: 'exec-ceo',
            titleKo: isChairman ? `의장 지시: ${String(cmd.directive || '').slice(0, 56)}` : publicLabelKo,
            titleEn: isChairman ? `Directive: ${String(cmd.directive || '').slice(0, 56)}` : publicLabelEn,
            timestamp: createdIso,
          });
        }
      }
    } catch (err) {
      serverLog.warn('table_read_failed', err);
      // ignore if table not ready
    }

    // 3. Real Open P0 CBT Feedback Reports
    try {
      const cbtStats = await getCbtDailyHealthStats(db, {});
      const p0Open = Number(cbtStats?.p0OpenCount ?? cbtStats?.criticalOpen ?? 0);
      if (p0Open > 0) {
        activeTasks.push({
          id: `cbt-p0-${p0Open}`,
          source: 'CBT_FEEDBACK',
          status: 'ACTIVE',
          actorIds: ['dept-cto-client', 'dept-cto-qc'],
          collaboratorId: 'exec-cto',
          titleKo: `긴급 제보(P0) ${p0Open}건 분석 및 대응 중`,
          titleEn: `Triaging ${p0Open} open P0 feedback report(s)`,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      serverLog.warn('p0_feedback_status_failed', err);
    }
  }

  return {
    mode: activeTasks.length > 0 ? 'ACTIVE' : 'STANDBY',
    activeTaskCount: activeTasks.length,
    activeTasks,
    recentCompletedTasks,
    polledAt: new Date(nowMs).toISOString(),
  };
}

export async function ensureDevHqTables(db) {
  if (!db || typeof db.exec !== 'function' || initializedHqDbs.has(db)) return;
  await db.exec(`
    CREATE TABLE IF NOT EXISTS dev_hq_chairman_commands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      command_type TEXT NOT NULL,
      target_wing TEXT NOT NULL,
      directive TEXT NOT NULL,
      report_channel TEXT NOT NULL,
      issued_by_email TEXT NOT NULL,
      email_dispatched INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS dev_hq_live_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL UNIQUE,
      actor_ids_json TEXT NOT NULL,
      collaborator_id TEXT,
      source TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      title_public_ko TEXT NOT NULL,
      title_public_en TEXT NOT NULL,
      detail_chairman_ko TEXT NOT NULL,
      detail_chairman_en TEXT NOT NULL,
      updated_at_ms BIGINT NOT NULL,
      expires_at_ms BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dev_hq_ain_talk_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      sender_role_ko TEXT NOT NULL DEFAULT '',
      sender_kind TEXT NOT NULL DEFAULT 'employee',
      recipient_id TEXT,
      body_ko TEXT NOT NULL,
      body_en TEXT NOT NULL,
      is_private INTEGER NOT NULL DEFAULT 0,
      attachment_url TEXT,
      attachment_name TEXT,
      attachment_mime TEXT,
      a2ui_messages_json TEXT,
      created_at_ms BIGINT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS dev_hq_ain_talk_directive_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id INTEGER NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'completed',
      summary_ko TEXT NOT NULL DEFAULT '',
      commit_sha TEXT NOT NULL DEFAULT '',
      processed_at_ms BIGINT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  for (const col of [
    'attachment_url TEXT',
    'attachment_name TEXT',
    'attachment_mime TEXT',
    'a2ui_messages_json TEXT',
  ]) {
    try {
      await db.exec(`ALTER TABLE dev_hq_ain_talk_messages ADD COLUMN IF NOT EXISTS ${col}`);
    } catch {
      try {
        await db.exec(`ALTER TABLE dev_hq_ain_talk_messages ADD COLUMN ${col}`);
      } catch (err) {
        if (!isBenignDdlError(err)) serverLog.warn('ddl_failed', err);
        // Column already exists
      }
    }
  }
  try {
    await db.exec('ALTER TABLE dev_hq_live_sessions ADD COLUMN IF NOT EXISTS id BIGSERIAL');
  } catch (err) {
    if (!isBenignDdlError(err)) serverLog.warn('ddl_failed', err);
    // SQLite ignores/rejects ADD COLUMN IF NOT EXISTS BIGSERIAL
  }
  try {
    await db.exec(
      'ALTER TABLE dev_hq_live_sessions ALTER COLUMN updated_at_ms TYPE BIGINT, ALTER COLUMN expires_at_ms TYPE BIGINT'
    );
  } catch (err) {
    if (!isBenignDdlError(err)) serverLog.warn('ddl_failed', err);
    // SQLite ignores/rejects ALTER COLUMN TYPE and already uses 64-bit integers
  }
  initializedHqDbs.add(db);
}

/**
 * Projects strictly sanitized Tier-1 Public Investor Showcase state.
 * Never includes private aliases, raw financial numbers, secret names, or internal paths.
 */
export function projectTier1PublicState({ charter, roster }) {
  const executives = (Array.isArray(roster?.executives) ? roster.executives : []).map((exec) => ({
    id: exec.id,
    office: exec.office,
    titleKo: exec.titleKo,
    titleEn: exec.titleEn,
    legalName: exec.legalName,
    immutableLegalName: Boolean(exec.immutableLegalName),
    nickname: exec.nickname,
    draftOrder: exec.draftOrder,
    votingWeight: exec.votingWeight,
    wing: exec.wing,
    publicBioKo: exec.publicBioKo,
    publicBioEn: exec.publicBioEn,
    aroScore: exec.aroScore,
    kudosCount: exec.kudosCount,
    latestPraiseKo: exec.latestPraiseKo,
    latestPraiseEn: exec.latestPraiseEn,
    character: exec.character || null,
  }));

  const departments = (Array.isArray(roster?.departments) ? roster.departments : []).map((dept) => ({
    id: dept.id,
    wing: dept.wing,
    reportsTo: dept.reportsTo,
    nameKo: dept.nameKo,
    nameEn: dept.nameEn,
    headNickname: dept.headNickname,
    draftOrder: dept.draftOrder,
    votingWeight: dept.votingWeight,
    specialistCount: Array.isArray(dept.specialistAgents) ? dept.specialistAgents.length : 0,
    floorZone: dept.floorZone,
    publicSummaryKo: dept.publicSummaryKo,
    publicSummaryEn: dept.publicSummaryEn,
    aroScore: dept.aroScore,
    kudosCount: dept.kudosCount,
    character: dept.character || null,
  }));

  const totalKudos =
    executives.reduce((acc, e) => acc + Number(e.kudosCount || 0), 0) +
    departments.reduce((acc, d) => acc + Number(d.kudosCount || 0), 0);

  const irDeckData = readJsonFileSafe(IR_DECK_DATA_PATH, null);
  const liveChecksPass = Number(irDeckData?.tests?.caseCount) || 908;
  const liveSuiteCount = Number(irDeckData?.tests?.suiteCount) || 135;

  return {
    ok: true,
    tier: 'public_investor',
    chairmanAuthenticated: false,
    company: {
      brandMark: charter?.company?.brandMark || 'iNVTRY',
      headquartersRoute: '/dev',
      chairmanPublicName:
        charter?.devHqSecurityPolicy?.tier1PublicInvestorShowcase?.publicChairmanDisplayName ||
        'Byungoh Moon',
      equitySharePct: 100,
      chairmanCredentials: ['USCPA', 'CISA'],
    },
    governance: {
      votingMultipliers: charter?.triasPolitica?.votingMultipliers || {
        CEO: 2.0,
        ARO: 1.5,
        CTO: 1.5,
        DEPT_HEAD: 1.0,
        STAFF: 0.5,
      },
      totalCouncilWeight: 18.0,
      exactRationalTwoThirdsRule: 'yesWeight * 3 >= eligiblePool * 2',
      ctoOrgDualApprovalRequired: true,
      aroOrgCeoApprovalRequired: true,
      ceoReplaceableSolelyByChairman: true,
      permittedReportChannels: ['[iNVTRY CEO 직보]', '[iNVTRY 전사 회의록]'],
    },
    nicknameSeason: {
      currentSeason: roster?.nicknameSeason || '2026-12',
      nextNicknameDraftKst: roster?.nextNicknameDraftKst || '2027-01-01T00:00:00+09:00',
      draftOrderSetBy: 'Julian Vance',
      uniqueVerifiedCount: executives.length + departments.length,
    },
    publicMetrics: {
      automatedChecksPass: liveChecksPass,
      testSuiteCount: liveSuiteCount,
      garmentCompressionPct: '-96%',
      onDeviceBiometricUploadBytes: 0,
      stageMaxFps: 120,
      totalKudosIssued: totalKudos,
      financialLedgerRedacted: true,
    },
    executives,
    departments,
  };
}

/**
 * Projects Tier-1 sanitized meeting minutes list.
 */
export function projectTier1PublicMinutes(rawMinutesList = []) {
  return rawMinutesList.map((m) => ({
    minutesId: m.minutesId,
    convenedAt: m.convenedAt,
    sessionType: m.sessionType,
    presidingOfficer: m.presidingOfficer,
    auditingOfficer: m.auditingOfficer,
    titlePublicKo: m.titlePublicKo || m.minutesId,
    titlePublicEn: m.titlePublicEn || m.minutesId,
    publicSummaryKo: m.publicSummaryKo || '',
    publicSummaryEn: m.publicSummaryEn || '',
    resolutionCount: Array.isArray(m.resolutions) ? m.resolutions.length : 0,
    sodCompliance: Boolean(m.aroAuditAttestation?.sodCompliance),
    redactedForPublic: true,
  }));
}

export const ALLOWED_COMMAND_TYPES = new Set([
  'STRATEGIC_DIRECTIVE',
  'ORG_AUDIT',
  'MARGIN_CHECK',
  'RELEASE_GATE',
]);

export const ALLOWED_TARGET_WINGS = new Set([
  'ALL_WINGS',
  'CTO_WING',
  'CEO_DIRECT',
  'ARO_WING',
]);

export function extractClientIp(req) {
  const expressIp = String(req.ip || '').trim();
  if (expressIp) return expressIp;
  const socketIp = String(req.socket?.remoteAddress || '').trim();
  if (socketIp) return socketIp;
  return 'unknown';
}

export async function isRateBucketExhausted(db, bucketKey, maxCount) {
  if (!db || typeof db.prepare !== 'function') return false;
  try {
    const row = await db
      .prepare('SELECT count, expires_at_ms FROM rate_limit_buckets WHERE bucket_key = ?')
      .get(bucketKey);
    if (!row) return false;
    return Date.now() < Number(row.expires_at_ms || 0) && Number(row.count || 0) >= maxCount;
  } catch {
    return false;
  }
}

/**
 * @param {any} req
 * @param {Record<string, any>} [options]
 */
export async function resolveDevHqAccessTier(
  req,
  { db, env = process.env, resolveOptionalSessionUser } = {}
) {
  const chairmanEmail = resolveChairmanRecipient(env);

  if (typeof resolveOptionalSessionUser === 'function') {
    try {
      const sessionUser = await resolveOptionalSessionUser(req);
      if (sessionUser) {
        const userEmail = String(sessionUser.email || '').trim().toLowerCase();
        if (userEmail && userEmail === chairmanEmail) {
          return { tier: 'chairman', authenticated: true, actorEmail: userEmail, via: 'oauth_session' };
        }
        if (sessionUser.role === 'admin' && sessionUser.auth_provider !== 'sample_demo') {
          return {
            tier: 'chairman',
            authenticated: true,
            actorEmail: userEmail || chairmanEmail,
            via: 'admin_session',
          };
        }
      }
    } catch {
      // Fall through to token header check
    }
  }

  const providedToken = String(req.headers?.['x-chairman-token'] || '').trim();
  const configuredToken = String(env.DEV_HQ_CHAIRMAN_TOKEN || '').trim();
  if (providedToken && configuredToken.length >= 24) {
    const ip = extractClientIp(req);
    const ipFailKey = `devhq-chair-fail:${ip}`;
    const globalFailKey = 'devhq-chair:global-fail';

    if (db) {
      const [ipLocked, globalLocked] = await Promise.all([
        isRateBucketExhausted(db, ipFailKey, 8),
        isRateBucketExhausted(db, globalFailKey, 25),
      ]);
      if (ipLocked || globalLocked) {
        return { tier: 'public_investor', authenticated: false, rateLimited: true };
      }
    }

    if (verifyConstantTimeToken(providedToken, configuredToken)) {
      return {
        tier: 'chairman',
        authenticated: true,
        actorEmail: chairmanEmail,
        via: 'chairman_token',
      };
    }

    if (db) {
      await Promise.all([
        consumeDistributedRateLimit(db, ipFailKey, { maxCount: 8, windowMs: 10 * 60 * 1000 }),
        consumeDistributedRateLimit(db, globalFailKey, { maxCount: 25, windowMs: 10 * 60 * 1000 }),
      ]);
    }
  }

  return { tier: 'public_investor', authenticated: false };
}