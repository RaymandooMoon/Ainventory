/**
 * server/officeWorkerCoordinator.js
 * ---------------------------------------------------------------------------
 * Subscription-OAuth AI Worker Coordinator for `/dev` (`invtry-hq` only).
 *
 * Security & SoD Invariants (ARO Claire Seo Audit):
 * 1. Dedicated `DEV_HQ_WORKER_TOKEN` ONLY — never reuses `OFFICE_PLATFORM_API_KEY`,
 *    so the worker cannot self-approve `github_merge` actions.
 * 2. Strict allowlist (`resolveExecutorTenantAllowlist`) — external tenants never
 *    access Chairman's personal subscription OAuth worker.
 * 3. Atomic DB job claim with lease (`office_platform_worker_jobs`) + atomic
 *    pre-fallback cancellation so Cloud Run multi-instance scaling never double-claims
 *    a job or emits duplicate (worker + Cloud Gemini) replies.
 * 4. Cross-vendor SoD + Diff SHA-256 binding + sensitive path blocklist for
 *    auto-merge eligibility; any sensitive change forces PR + Chairman 1-click approval.
 */

import crypto from 'node:crypto';
import { isPrivilegedExecutionAllowed } from './officePlatformExecutor.js';

export const WORKER_ONLINE_TTL_MS = 45_000;
export const DEFAULT_JOB_LEASE_MS = 5 * 60 * 1000;

const SENSITIVE_PATH_PREFIXES = Object.freeze([
  '.github/',
  '.agent/',
  'server/',
  'scripts/',
  'docs/PRODUCTION_SECRETS',
]);

const SENSITIVE_EXACT_FILES = new Set([
  '.oxlintrc.json',
  'package.json',
  'package-lock.json',
  'dockerfile',
  'wrangler.toml',
  'wrangler.json',
  'wrangler.jsonc',
  'capacitor.config.ts',
  'capacitor.config.json',
  'tsconfig.json',
]);

const SENSITIVE_NAME_PATTERN = /(^|\/)(\.env($|\.)|.*(auth|secret|token|billing|rbac|crypto|oauth|migration).*)/i;

function sanitizeShort(raw, maxLen = 180) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function constantTimeTokenMatch(provided, expected) {
  const a = String(provided || '').trim();
  const b = String(expected || '').trim();
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// `/ship` text that itself speaks about merging, approval, waiting or not deploying: unsure, so it does not merge.
const SHIP_HOLD_RE = /머지|병합|승인|보류|금지|기다|하지\s*(?:마|말|않)|말고|pr\s*(?:만|까지만)|\b(?:merge|approv\w*|hold|wait|pr\s+only|only\s+(?:a\s+)?pr|do\s+not|don'?t|(?:without|no)\s+(?:deploy|ship|release)\w*)\b/i;

/**
 * Classifies an AIN Talk message into `chat`, `review`, or `dev` execution intent.
 * Pure function shared by server router and local worker.
 */
export function classifyAinTalkIntent(rawBody) {
  const text = String(rawBody || '').trim();
  const lower = text.toLowerCase();

  const slashMatch = /^\/(build|fix|dev|implement|ship|push|pr|review)(?=\s|$)\s*([\s\S]*)$/i.exec(text);
  if (slashMatch) {
    const cmd = slashMatch[1].toLowerCase();
    const rest = (slashMatch[2] || '').trim() || text;
    if (cmd === 'review') {
      return { kind: 'review', autoMergeRequested: false, cleanPrompt: rest, trigger: `/${cmd}` };
    }
    return {
      kind: 'dev',
      // Only `/ship` merges by itself. Every other wording opens a PR that waits for approval.
      autoMergeRequested: cmd === 'ship' && !SHIP_HOLD_RE.test(rest),
      cleanPrompt: rest,
      trigger: `/${cmd}`,
    };
  }

  const hasDevVerb =
    /(코드\s*(수정|고쳐|바꿔|추가|구현|작성)|구현해|개발해|리팩터링해|버그\s*(고쳐|수정)|푸시해|push\s*해|pr\s*(만들|올려|생성)|배포해|머지해|커밋해)/i.test(
      text
    ) ||
    /\b(implement|fix\s+the\s+bug|refactor|commit\s+and\s+push|open\s+a?\s*pr|ship\s+this)\b/i.test(lower);

  if (hasDevVerb) {
    return { kind: 'dev', autoMergeRequested: false, cleanPrompt: text, trigger: 'natural-dev' };
  }

  const hasReviewVerb = /(diff\s*리뷰|코드\s*리뷰해|보안\s*감사해|pr\s*리뷰)/i.test(text);
  if (hasReviewVerb) {
    return { kind: 'review', autoMergeRequested: false, cleanPrompt: text, trigger: 'natural-review' };
  }

  return { kind: 'chat', autoMergeRequested: false, cleanPrompt: text, trigger: 'chat' };
}

/**
 * Returns true if a repo-relative file path is security/governance sensitive
 * and therefore MUST NOT be auto-merged without explicit Chairman PR approval.
 */
export function isSensitiveAutoMergePath(filePath) {
  const normalized = String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .trim();
  if (!normalized || normalized.includes('..')) return true;
  const lower = normalized.toLowerCase();
  if (SENSITIVE_EXACT_FILES.has(lower)) return true;
  if (lower.startsWith('dockerfile')) return true;
  for (const prefix of SENSITIVE_PATH_PREFIXES) {
    if (lower.startsWith(prefix.toLowerCase())) return true;
  }
  return SENSITIVE_NAME_PATTERN.test(normalized);
}

/**
 * Enforces Trias Politica SoD + Diff SHA binding + Verification + Sensitive Path gate
 * before allowing autonomous merge to `main`.
 * @param {{
 *   changedFiles?: string[],
 *   implementerVendor?: string,
 *   auditorVendor?: string,
 *   aroVerdict?: string,
 *   aroDiffSha256?: string,
 *   actualDiffSha256?: string,
 *   verifyPassed?: boolean,
 *   secretsPassed?: boolean,
 *   diffTruncated?: boolean,
 *   hasBinaryFiles?: boolean,
 *   allowAutoMergeFlag?: boolean,
 * }} [options]
 */
export function evaluateAutoMergePolicy({
  changedFiles = [],
  implementerVendor = '',
  auditorVendor = '',
  aroVerdict = '',
  aroDiffSha256 = '',
  actualDiffSha256 = '',
  verifyPassed = false,
  secretsPassed = false,
  diffTruncated = false,
  hasBinaryFiles = false,
  allowAutoMergeFlag = true,
} = {}) {
  const reasons = [];
  const files = Array.isArray(changedFiles) ? changedFiles.map((f) => String(f || '').trim()).filter(Boolean) : [];
  const sensitiveFiles = files.filter((f) => isSensitiveAutoMergePath(f));

  if (!allowAutoMergeFlag) reasons.push('auto_merge_disabled_by_policy');
  if (files.length === 0) reasons.push('no_changed_files');
  if (!verifyPassed) reasons.push('verify_failed');
  if (!secretsPassed) reasons.push('secrets_check_failed');
  if (diffTruncated) reasons.push('diff_truncated_requires_pr_approval');
  if (hasBinaryFiles) reasons.push('binary_diff_requires_pr_approval');
  if (String(aroVerdict || '').toUpperCase() !== 'PASS') reasons.push('aro_audit_not_pass');
  if (!actualDiffSha256 || !aroDiffSha256 || aroDiffSha256 !== actualDiffSha256) {
    reasons.push('aro_diff_sha_mismatch');
  }
  const imp = String(implementerVendor || '').trim().toLowerCase();
  const aud = String(auditorVendor || '').trim().toLowerCase();
  if (!imp || !aud || imp === aud) {
    reasons.push('same_vendor_sod_violation');
  }
  if (sensitiveFiles.length > 0) {
    reasons.push('sensitive_paths_require_pr_approval');
  }

  return {
    allowAutoMerge: reasons.length === 0,
    reasons,
    sensitiveFiles,
  };
}

/** Sanitizes heartbeat payload so no secret/token can ever be stored or broadcast. */
export function sanitizeWorkerHeartbeatPayload(raw = {}, nowMs = Date.now()) {
  const engines = {};
  if (raw.engines && typeof raw.engines === 'object') {
    for (const [k, v] of Object.entries(raw.engines)) {
      const key = sanitizeShort(k, 32).toLowerCase();
      if (!key || !v || typeof v !== 'object') continue;
      engines[key] = {
        loggedIn: Boolean(v.loggedIn),
        tier: ['GREEN', 'YELLOW', 'RED', 'UNPROBED', 'OFFLINE'].includes(String(v.tier || '').toUpperCase())
          ? String(v.tier).toUpperCase()
          : 'UNPROBED',
        fiveHourRemainingPct:
          typeof v.fiveHourRemainingPct === 'number' && Number.isFinite(v.fiveHourRemainingPct)
            ? Math.max(0, Math.min(100, Math.round(v.fiveHourRemainingPct)))
            : null,
        sevenDayRemainingPct:
          typeof v.sevenDayRemainingPct === 'number' && Number.isFinite(v.sevenDayRemainingPct)
            ? Math.max(0, Math.min(100, Math.round(v.sevenDayRemainingPct)))
            : null,
        resetLabel: v.resetLabel ? sanitizeShort(v.resetLabel, 64) : null,
        note: v.note ? sanitizeShort(v.note, 96) : null,
      };
    }
  }

  const rawCrash = raw.lastCrash && typeof raw.lastCrash === 'object' ? raw.lastCrash : null;
  const lastCrash = rawCrash
    ? {
        reason: sanitizeShort(rawCrash.reason || 'unknown_exit', 64),
        message: sanitizeShort(rawCrash.message || '', 160),
        at: sanitizeShort(rawCrash.at || '', 40) || null,
        activeJobId: rawCrash.activeJobId ? sanitizeShort(rawCrash.activeJobId, 48) : null,
      }
    : null;

  return {
    workerId: sanitizeShort(raw.workerId || 'worker-default', 48),
    hostLabel: sanitizeShort(raw.hostLabel || 'OAuth Worker', 64),
    mode: sanitizeShort(raw.mode || 'subscription-oauth', 32),
    activeJobId: raw.activeJobId ? sanitizeShort(raw.activeJobId, 48) : null,
    autoMergeEnabled: Boolean(raw.autoMergeEnabled),
    engines,
    lastCrash,
    lastHeartbeatMs: nowMs,
    lastHeartbeatIso: new Date(nowMs).toISOString(),
  };
}

export function createOfficeWorkerCoordinator({ db = null, env = process.env } = {}) {
  /** @type {Map<string, any>} */
  const memJobs = new Map();
  /** @type {Map<string, any>} */
  const memHeartbeats = new Map();
  let schemaReady = null;

  async function ensureSchema() {
    if (!db || typeof db.exec !== 'function') return;
    if (!schemaReady) {
      schemaReady = db.exec(`
        CREATE TABLE IF NOT EXISTS office_platform_worker_jobs (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          room_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          assigned_engine TEXT NOT NULL,
          prompt_text TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          status TEXT NOT NULL,
          worker_id TEXT,
          lease_until_ms BIGINT,
          result_json TEXT,
          created_at_ms BIGINT NOT NULL,
          updated_at_ms BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS office_platform_worker_heartbeats (
          tenant_id TEXT PRIMARY KEY,
          heartbeat_json TEXT NOT NULL,
          updated_at_ms BIGINT NOT NULL
        );
      `).catch((err) => {
        schemaReady = null;
        throw err;
      });
    }
    await schemaReady;
  }

  function isTenantAllowedForWorker(tenantId) {
    return isPrivilegedExecutionAllowed(tenantId, 'github_workflow', env);
  }

  function mapJobRow(row) {
    if (!row) return null;
    let payload = {};
    let result = null;
    try {
      payload = JSON.parse(String(row.payload_json || '{}'));
    } catch {
      payload = {};
    }
    if (row.result_json) {
      try {
        result = JSON.parse(String(row.result_json));
      } catch {
        result = null;
      }
    }
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      kind: String(row.kind),
      roomId: String(row.room_id),
      agentId: String(row.agent_id),
      assignedEngine: String(row.assigned_engine),
      promptText: String(row.prompt_text),
      payload,
      status: String(row.status),
      workerId: row.worker_id ? String(row.worker_id) : null,
      leaseUntilMs: row.lease_until_ms ? Number(row.lease_until_ms) : null,
      result,
      createdAtMs: Number(row.created_at_ms || 0),
      updatedAtMs: Number(row.updated_at_ms || 0),
    };
  }

  async function renewJobLease(tenantId, jobId, workerId, { leaseMs = DEFAULT_JOB_LEASE_MS, nowMs = Date.now() } = {}) {
    if (!jobId) return false;
    const cleanWorkerId = sanitizeShort(workerId || 'worker-default', 48);
    const leaseUntil = nowMs + Math.max(30_000, Math.min(15 * 60_000, Number(leaseMs) || DEFAULT_JOB_LEASE_MS));
    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      const res = await db
        .prepare(
          `UPDATE office_platform_worker_jobs
           SET lease_until_ms = ?, updated_at_ms = ?
           WHERE id = ? AND tenant_id = ? AND status = 'claimed' AND worker_id = ?`
        )
        .run(leaseUntil, nowMs, jobId, tenantId, cleanWorkerId);
      const renewed = Number(res?.changes || 0) === 1;
      if (renewed) {
        const cached = memJobs.get(jobId);
        if (cached) memJobs.set(jobId, { ...cached, leaseUntilMs: leaseUntil, updatedAtMs: nowMs });
      }
      return renewed;
    }
    const existing = memJobs.get(jobId);
    if (!existing || existing.tenantId !== tenantId || existing.status !== 'claimed' || existing.workerId !== cleanWorkerId) {
      return false;
    }
    memJobs.set(jobId, { ...existing, leaseUntilMs: leaseUntil, updatedAtMs: nowMs });
    return true;
  }

  async function recordHeartbeat(tenantId, rawHeartbeat, nowMs = Date.now()) {
    const cleanHb = sanitizeWorkerHeartbeatPayload(rawHeartbeat, nowMs);
    memHeartbeats.set(tenantId, cleanHb);
    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      const json = JSON.stringify(cleanHb);
      await db
        .prepare(
          `INSERT INTO office_platform_worker_heartbeats (tenant_id, heartbeat_json, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(tenant_id) DO UPDATE SET
             heartbeat_json = excluded.heartbeat_json,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(tenantId, json, nowMs);
    }
    if (cleanHb.activeJobId && cleanHb.workerId) {
      await renewJobLease(tenantId, cleanHb.activeJobId, cleanHb.workerId, { nowMs }).catch(() => {});
    }
    return buildPublicWorkerStatus(cleanHb, nowMs);
  }

  /**
   * @param {any} hb
   * @param {number} [nowMs]
   * @returns {{ online: boolean, workerId: string | null, hostLabel: string | null, mode: string, activeJobId: string | null, autoMergeEnabled: boolean, engines: Record<string, any>, lastCrash: { reason: string, message: string, at: string | null, activeJobId: string | null } | null, lastHeartbeatIso: string | null, staleMs: number | null }}
   */
  function buildPublicWorkerStatus(hb, nowMs = Date.now()) {
    if (!hb) {
      return {
        online: false,
        workerId: null,
        hostLabel: null,
        mode: 'offline',
        activeJobId: null,
        autoMergeEnabled: false,
        engines: {},
        lastCrash: null,
        lastHeartbeatIso: null,
        staleMs: null,
      };
    }
    const staleMs = Math.max(0, nowMs - Number(hb.lastHeartbeatMs || 0));
    const online = staleMs <= WORKER_ONLINE_TTL_MS;
    return {
      online,
      workerId: hb.workerId || null,
      hostLabel: hb.hostLabel || null,
      mode: online ? hb.mode || 'subscription-oauth' : 'offline',
      activeJobId: online ? hb.activeJobId || null : null,
      autoMergeEnabled: Boolean(hb.autoMergeEnabled),
      engines: hb.engines || {},
      lastCrash: hb.lastCrash || null,
      lastHeartbeatIso: hb.lastHeartbeatIso || null,
      staleMs,
    };
  }

  async function getWorkerStatus(tenantId, nowMs = Date.now()) {
    let hb = memHeartbeats.get(tenantId) || null;
    if (db && typeof db.prepare === 'function') {
      try {
        await ensureSchema();
        const row = await db
          .prepare('SELECT heartbeat_json FROM office_platform_worker_heartbeats WHERE tenant_id = ?')
          .get(tenantId);
        if (row?.heartbeat_json) {
          const parsed = JSON.parse(String(row.heartbeat_json));
          if (!hb || Number(parsed.lastHeartbeatMs || 0) >= Number(hb.lastHeartbeatMs || 0)) {
            hb = parsed;
            memHeartbeats.set(tenantId, hb);
          }
        }
      } catch {
        // Fall back cleanly to in-memory heartbeat
      }
    }
    return buildPublicWorkerStatus(hb, nowMs);
  }

  async function createJob({
    tenantId,
    kind = 'chat',
    roomId = 'all-hands',
    agentId = 'exec-ceo',
    assignedEngine = 'opencode:gemini-4-neon',
    promptText = '',
    payload = {},
    nowMs = Date.now(),
  }) {
    const job = {
      id: `wjob_${crypto.randomUUID().slice(0, 12)}`,
      tenantId,
      kind: ['chat', 'review', 'dev'].includes(kind) ? kind : 'chat',
      roomId: sanitizeShort(roomId, 32) || 'all-hands',
      agentId: sanitizeShort(agentId, 48) || 'exec-ceo',
      assignedEngine: sanitizeShort(assignedEngine, 64) || 'opencode:gemini-4-neon',
      promptText: String(promptText || '').slice(0, 2000),
      payload: payload && typeof payload === 'object' ? payload : {},
      status: 'pending',
      workerId: null,
      leaseUntilMs: null,
      result: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    memJobs.set(job.id, job);
    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      await db
        .prepare(
          `INSERT INTO office_platform_worker_jobs
           (id, tenant_id, kind, room_id, agent_id, assigned_engine, prompt_text, payload_json, status, worker_id, lease_until_ms, result_json, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`
        )
        .run(
          job.id,
          job.tenantId,
          job.kind,
          job.roomId,
          job.agentId,
          job.assignedEngine,
          job.promptText,
          JSON.stringify(job.payload),
          job.status,
          job.createdAtMs,
          job.updatedAtMs
        );
    }
    return job;
  }

  async function getJob(jobId) {
    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      const row = await db.prepare('SELECT * FROM office_platform_worker_jobs WHERE id = ?').get(jobId);
      if (row) {
        const mapped = mapJobRow(row);
        memJobs.set(mapped.id, mapped);
        return mapped;
      }
      return null;
    }
    return memJobs.get(jobId) || null;
  }

  async function expireStaleDevJobs(tenantId, nowMs = Date.now()) {
    const staleDevCutoffMs = nowMs - 30 * 60_000;
    const cancelled = [];

    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      const staleRows = await db
        .prepare(
          `SELECT * FROM office_platform_worker_jobs
           WHERE tenant_id = ? AND kind = 'dev' AND status = 'pending' AND created_at_ms < ?`
        )
        .all(tenantId, staleDevCutoffMs);
      for (const row of staleRows || []) {
        const id = String(row.id);
        const res = await db
          .prepare(
            `UPDATE office_platform_worker_jobs
             SET status = 'cancelled', updated_at_ms = ?
             WHERE id = ? AND tenant_id = ? AND kind = 'dev' AND status = 'pending' AND created_at_ms < ?`
          )
          .run(nowMs, id, tenantId, staleDevCutoffMs);
        if (Number(res?.changes || 0) === 1) {
          const updated = { ...mapJobRow(row), status: 'cancelled', updatedAtMs: nowMs };
          memJobs.set(id, updated);
          cancelled.push(updated);
        }
      }
      return cancelled;
    }

    for (const [id, j] of memJobs.entries()) {
      if (j.tenantId === tenantId && j.kind === 'dev' && j.status === 'pending' && j.createdAtMs < staleDevCutoffMs) {
        const updated = { ...j, status: 'cancelled', updatedAtMs: nowMs };
        memJobs.set(id, updated);
        cancelled.push(updated);
      }
    }
    return cancelled;
  }

  async function claimNextJob(tenantId, workerId, { leaseMs = DEFAULT_JOB_LEASE_MS, nowMs = Date.now(), onStaleCancelled = null } = {}) {
    const cleanWorkerId = sanitizeShort(workerId || 'worker-default', 48);
    const leaseUntil = nowMs + Math.max(15_000, Math.min(15 * 60_000, Number(leaseMs) || DEFAULT_JOB_LEASE_MS));

    // Expire stale queued dev jobs (>30m old) so offline-queued commands never unexpectedly auto-merge hours later
    const staleCancelled = await expireStaleDevJobs(tenantId, nowMs);
    if (staleCancelled.length > 0 && typeof onStaleCancelled === 'function') {
      onStaleCancelled(staleCancelled);
    }

    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      const candidates = await db
        .prepare(
          `SELECT id FROM office_platform_worker_jobs
           WHERE tenant_id = ?
             AND (status = 'pending' OR (status = 'claimed' AND lease_until_ms < ?))
           ORDER BY created_at_ms ASC
           LIMIT 5`
        )
        .all(tenantId, nowMs);

      for (const cand of candidates || []) {
        const res = await db
          .prepare(
            `UPDATE office_platform_worker_jobs
             SET status = 'claimed', worker_id = ?, lease_until_ms = ?, updated_at_ms = ?
             WHERE id = ? AND tenant_id = ?
               AND (status = 'pending' OR (status = 'claimed' AND lease_until_ms < ?))`
          )
          .run(cleanWorkerId, leaseUntil, nowMs, cand.id, tenantId, nowMs);
        if (Number(res?.changes || 0) === 1) {
          return getJob(String(cand.id));
        }
      }
      return null;
    }

    const sorted = [...memJobs.values()]
      .filter(
        (j) =>
          j.tenantId === tenantId &&
          (j.status === 'pending' || (j.status === 'claimed' && Number(j.leaseUntilMs || 0) < nowMs))
      )
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
    if (sorted.length === 0) return null;
    const claimed = {
      ...sorted[0],
      status: 'claimed',
      workerId: cleanWorkerId,
      leaseUntilMs: leaseUntil,
      updatedAtMs: nowMs,
    };
    memJobs.set(claimed.id, claimed);
    return claimed;
  }

  async function cancelPendingJob(jobId, nowMs = Date.now()) {
    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      const res = await db
        .prepare(
          `UPDATE office_platform_worker_jobs
           SET status = 'cancelled', updated_at_ms = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(nowMs, jobId);
      const cancelled = Number(res?.changes || 0) === 1;
      if (cancelled) {
        const existing = memJobs.get(jobId);
        if (existing) memJobs.set(jobId, { ...existing, status: 'cancelled', updatedAtMs: nowMs });
      }
      return cancelled;
    }
    const existing = memJobs.get(jobId);
    if (!existing || existing.status !== 'pending') return false;
    memJobs.set(jobId, { ...existing, status: 'cancelled', updatedAtMs: nowMs });
    return true;
  }

  /** The office has saved what this job brought; a repeated report has nothing to add. */
  async function markResultRecorded(tenantId, jobId, nowMs = Date.now()) {
    const job = await getJob(jobId);
    if (!job || job.tenantId !== tenantId) return;
    const result = { ...(job.result || {}), recordedAtMs: nowMs };
    if (db && typeof db.prepare === 'function') {
      await db
        .prepare('UPDATE office_platform_worker_jobs SET result_json = ? WHERE id = ? AND tenant_id = ?')
        .run(JSON.stringify(result), jobId, tenantId);
    } else {
      memJobs.set(jobId, { ...job, result });
    }
  }

  async function completeJob(tenantId, jobId, workerId, { status = 'completed', result = {} } = {}, nowMs = Date.now()) {
    const finalStatus = status === 'failed' ? 'failed' : 'completed';
    const cleanWorkerId = sanitizeShort(workerId || 'worker-default', 48);
    const existing = await getJob(jobId);
    if (!existing || existing.tenantId !== tenantId) {
      return { ok: false, code: 'JOB_NOT_FOUND', statusCode: 404 };
    }
    if (existing.status === 'completed' || existing.status === 'failed' || existing.status === 'cancelled') {
      return { ok: true, idempotent: true, job: existing };
    }
    if (existing.workerId && existing.workerId !== cleanWorkerId) {
      return { ok: false, code: 'JOB_OWNED_BY_OTHER_WORKER', statusCode: 409 };
    }

    const resultJson = JSON.stringify(result || {});
    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      const res = await db
        .prepare(
          `UPDATE office_platform_worker_jobs
           SET status = ?, worker_id = COALESCE(worker_id, ?), result_json = ?, updated_at_ms = ?
           WHERE id = ? AND tenant_id = ?
             AND status IN ('pending', 'claimed')
             AND (worker_id IS NULL OR worker_id = ?)`
        )
        .run(finalStatus, cleanWorkerId, resultJson, nowMs, jobId, tenantId, cleanWorkerId);
      const updated = await getJob(jobId);
      if (Number(res?.changes || 0) !== 1) {
        if (updated && updated.workerId && updated.workerId !== cleanWorkerId && updated.status === 'claimed') {
          return { ok: false, code: 'JOB_OWNED_BY_OTHER_WORKER', statusCode: 409 };
        }
        return { ok: true, idempotent: true, job: updated || existing };
      }
      return { ok: true, idempotent: false, job: updated };
    }

    const updated = {
      ...existing,
      status: finalStatus,
      workerId: existing.workerId || cleanWorkerId,
      result: result || {},
      updatedAtMs: nowMs,
    };
    memJobs.set(jobId, updated);
    return { ok: true, idempotent: false, job: updated };
  }

  async function listRecentJobs(tenantId, limit = 20) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20));
    if (db && typeof db.prepare === 'function') {
      await ensureSchema();
      const rows = await db
        .prepare(
          `SELECT * FROM office_platform_worker_jobs
           WHERE tenant_id = ?
           ORDER BY created_at_ms DESC
           LIMIT ?`
        )
        .all(tenantId, safeLimit);
      return (rows || []).map(mapJobRow);
    }
    return [...memJobs.values()]
      .filter((j) => j.tenantId === tenantId)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, safeLimit);
  }

  return {
    isTenantAllowedForWorker,
    recordHeartbeat,
    renewJobLease,
    getWorkerStatus,
    createJob,
    getJob,
    expireStaleDevJobs,
    claimNextJob,
    markResultRecorded,
    cancelPendingJob,
    completeJob,
    listRecentJobs,
  };
}
