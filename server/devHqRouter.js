/**
 * server/devHqRouter.js
 * ---------------------------------------------------------------------------
 * Dual-Tier CISA Access & Governance Ledger Router for `ainvtry.com/dev`.
 *
 * Security Invariants (Option B Dual-Tier Disclosure Policy):
 *   - Tier 1 (`public_investor`): Projects ONLY sanitized public governance,
 *     self-created employee characters, weighted quorum rules (`18.0x`), ARO Kudos,
 *     and public verification metrics (`895` tests, `-96%` WebP). Zero private
 *     aliases, zero internal file paths, zero raw KRW balances/unit costs, and
 *     zero Chairman command controls ever leave the server.
 *   - Tier 2 (`chairman`): Unlocked strictly via verified Chairman Google OAuth
 *     session (`raymond@ainvtry.com` / admin) or constant-time SHA-256 pre-hashed
 *     `DEV_HQ_CHAIRMAN_TOKEN` header with distributed rate-limit protection.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { AIN_TALK_MAX_ATTACHMENT_DATA_URL_CHARS } from '../src/shared/ainTalkAttachment.js';
import { AIN_TALK_MAX_LENGTH, ainTalkLengthError } from '../src/shared/ainTalkLength.js';
import { classifyWorkflowRun } from '../src/shared/workflowRunState.js';
import { deliverResendEmail } from '../scripts/send-founder-briefing-email.mjs';
import {
  A2UI_OPS_CATALOG_ID,
  buildAinTalkA2uiMessages,
  sanitizeAinTalkA2uiForTier,
  scrubTier1PublicText,
  splitBilingualExecutiveReply,
} from './a2uiOpsBuilder.js';
import { getCbtDailyHealthStats } from './cbtFeedbackService.js';
import {
  dispatchDualChannelReportEmail,
  resolveChairmanRecipient,
  validateDualChannelReportPayload,
} from './devHqReportMailer.js';
import { getServerGeminiClient } from './geminiClient.js';
import { getGeminiMonthToDate } from './geminiCostLedger.js';
import { recordGeminiUsage } from './geminiUsageTelemetry.js';
import { consumeDistributedRateLimit } from './rateLimitStore.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CHARTER_PATH = path.join(REPO_ROOT, 'ops', 'company', 'charter.json');
const ROSTER_PATH = path.join(REPO_ROOT, 'ops', 'company', 'roster.json');
const MINUTES_DIR = path.join(REPO_ROOT, 'ops', 'company', 'minutes');
const SECRETS_CHECKLIST_PATH = path.join(REPO_ROOT, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.json');
const IR_DECK_DATA_PATH = path.join(REPO_ROOT, 'docs', 'ir-deck', 'ir-deck.data.json');

const initializedHqDbs = new WeakSet();

function sha256Buffer(input) {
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

function readJsonFileSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function loadAllMinutesFiles() {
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

function loadPendingSecretsCountsSafe() {
  const parsed = readJsonFileSafe(SECRETS_CHECKLIST_PATH, null);
  if (!Array.isArray(parsed?.items)) {
    return { pendingTotal: null, pendingP0: null, registeredTotal: null };
  }
  const items = parsed.items;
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

const LIVE_OPS_CACHE_TTL_MS = 45_000;
const liveGithubOpsCache = new WeakMap();

function inferActorIdsFromCommitMessage(message) {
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

function inferActorIdsFromWing(targetWing) {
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

async function fetchGithubLiveSignals({ env = process.env, fetchImpl = fetch } = {}) {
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
  const repo = String(env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory').trim();
  const cached = liveGithubOpsCache.get(fetchImpl);
  if (cached && cached.repo === repo && now - cached.fetchedAtMs < LIVE_OPS_CACHE_TTL_MS) {
    return cached;
  }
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
  const entry = { fetchedAtMs: now, repo, runs, commits };
  liveGithubOpsCache.set(fetchImpl, entry);
  return entry;
}

const ALLOWED_TELEMETRY_SOURCES = new Set([
  'STITCH_MCP',
  'AGENT_TASK',
  'SUBAGENT',
  'AUTONOMOUS_LOOP',
]);
// 끝 신호는 결과를 그대로 말해요. 실패나 건너뜀이 완료로 저장되지 않아요.
const TELEMETRY_END_STATUS = Object.freeze({
  COMPLETE: 'COMPLETED',
  FAIL: 'FAILED',
  SKIP: 'SKIPPED',
});
const TELEMETRY_STATUS_OUTCOME = Object.freeze({
  COMPLETED: 'success',
  FAILED: 'failed',
  SKIPPED: 'skipped',
  EXPIRED: 'unknown',
});
const ALLOWED_TELEMETRY_ACTIONS = new Set([
  'START',
  'HEARTBEAT',
  ...Object.keys(TELEMETRY_END_STATUS),
]);

function parseSessionActorIds(actorIdsJson) {
  try {
    const parsed = JSON.parse(String(actorIdsJson || '[]'));
    return Array.isArray(parsed) ? parsed.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/** @returns {{ outcome: 'success' | 'failed' | 'skipped' | 'cancelled' | 'unknown', ko: string, en: string }} */
export function workflowOutcomeLabel(conclusion) {
  const value = String(conclusion || '').toLowerCase();
  if (value === 'success') return { outcome: 'success', ko: '완료', en: 'done' };
  if (value === 'failure' || value === 'timed_out' || value === 'startup_failure') {
    return { outcome: 'failed', ko: '실패', en: 'failed' };
  }
  if (value === 'cancelled') return { outcome: 'cancelled', ko: '취소', en: 'cancelled' };
  if (value === 'skipped') return { outcome: 'skipped', ko: '건너뜀', en: 'skipped' };
  // neutral, stale, action_required, null, or unrecognized conclusions have no clear pass/fail outcome.
  return { outcome: 'unknown', ko: '종료', en: 'ended' };
}

const PUBLIC_TITLE_FALLBACK_BY_SOURCE = Object.freeze({
  STITCH_MCP: Object.freeze({ ko: '디자인 작업', en: 'Design task' }),
  AGENT_TASK: Object.freeze({ ko: '에이전트 작업', en: 'Agent task' }),
  SUBAGENT: Object.freeze({ ko: '보조 작업', en: 'Subtask' }),
  AUTONOMOUS_LOOP: Object.freeze({ ko: '자동화 루프 작업', en: 'Automated loop task' }),
  CHAIRMAN_DIRECTIVE: Object.freeze({ ko: '의장 지시 작업', en: 'Chairman directive task' }),
  GITHUB_ACTIONS: Object.freeze({ ko: 'CI 워크플로 작업', en: 'CI workflow task' }),
  GIT_COMMIT: Object.freeze({ ko: '최근 커밋', en: 'Recent commit' }),
  CBT_FEEDBACK: Object.freeze({ ko: '제보 확인 작업', en: 'Feedback triage task' }),
});
const DEFAULT_PUBLIC_TITLE_FALLBACK = Object.freeze({ ko: '부서 작업', en: 'Department task' });

export function getPublicTitleFallback(source, lang = 'ko') {
  const key = String(source || '').trim().toUpperCase();
  const entry = PUBLIC_TITLE_FALLBACK_BY_SOURCE[key] || DEFAULT_PUBLIC_TITLE_FALLBACK;
  return lang === 'en' ? entry.en : entry.ko;
}

export function publicSessionTaskId(sessionId) {
  const hash = crypto
    .createHash('sha256')
    .update(String(sessionId || ''), 'utf8')
    .digest('hex')
    .slice(0, 12);
  return `live-${hash}`;
}

export function hasSensitivePublicTitle(input) {
  const text = String(input || '').replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
  if (!text) return false;
  if (/\[REDACTED\]/i.test(text)) return true;
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) return true;
  if (/(?<![\dA-Za-z])(?:\(?\+82\)?[\s.-]?(?:\(0\)[\s.-]?)?0?|82[\s.-]?0?|\(0|0)(?:1[016789]|2|[3-6][1-5]|70|80|50\d?)\)?[\s.-]?\d{3,4}[\s.-]?\d{4}(?![\dA-Za-z])/.test(text)) return true;
  if (/(?<![\dA-Za-z])1[568]\d{2}[-.\s]\d{4}(?![\dA-Za-z])/.test(text)) return true;
  if (/(?<![\dA-Za-z])\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?(?:\d[\s.-]?){6,12}\d(?![\dA-Za-z])/.test(text)) return true;
  if (/(?<![\dA-Za-z])\(\d{2,4}\)[\s.-]?\d{3,4}[\s.-]?\d{4}(?![\dA-Za-z])/.test(text)) return true;
  if (/(?<![\dA-Za-z])\d{3}[-.\s]\d{3}[-.\s]\d{4}(?![\dA-Za-z])/.test(text)) return true;
  if (/(?:https?:\/\/|www\.)[^\s"'<>]*\?/i.test(text)) return true;
  if (/(?:^|[\s(])[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/[^\s"'<>]*)?\?[^\s"'<>]+/i.test(text)) return true;
  if (/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i.test(text)) return true;
  if (/github_pat_[A-Za-z0-9_]*/i.test(text)) return true;
  if (/gh[pousr]_[A-Za-z0-9_]*/i.test(text)) return true;
  if (/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]+/i.test(text)) return true;
  if (/(?<![A-Za-z0-9])(?:sk|pk|re)_[A-Za-z0-9_-]{8,}/i.test(text)) return true;
  if (/AIza[A-Za-z0-9_-]*/.test(text)) return true;
  if (/(?<![A-Za-z0-9])xox(?:[a-z]?[-._][A-Za-z0-9._-]*|[A-Za-z0-9]*\d[A-Za-z0-9_-]*)/i.test(text)) return true;
  if (/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]+/.test(text)) return true;
  if (/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{10,}/.test(text)) return true;
  const longRuns = text.match(/[A-Za-z0-9]{24,}/g);
  if (longRuns && longRuns.some((run) => /[A-Za-z]/.test(run) && /\d/.test(run))) return true;
  return false;
}

export function sanitizePublicTitle(input, source, lang = 'ko', maxLen = 64) {
  const raw = String(input || '').replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
  if (!raw) return '';
  if (hasSensitivePublicTitle(raw)) {
    return getPublicTitleFallback(source, lang);
  }
  const scrubbed = scrubTelemetryText(raw, maxLen);
  if (!scrubbed || hasSensitivePublicTitle(scrubbed)) {
    return getPublicTitleFallback(source, lang);
  }
  return scrubbed;
}

function parseValidIsoDate(raw) {
  const str = String(raw || '').trim();
  if (!str) return { iso: null, ms: NaN };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(str)) {
    return { iso: null, ms: NaN };
  }
  const ms = Date.parse(str);
  if (!Number.isFinite(ms)) return { iso: null, ms: NaN };
  const [y, m, d] = str.slice(0, 10).split('-').map(Number);
  const cal = new Date(Date.UTC(y, m - 1, d));
  if (cal.getUTCFullYear() !== y || cal.getUTCMonth() !== m - 1 || cal.getUTCDate() !== d) {
    return { iso: null, ms: NaN };
  }
  return { iso: str, ms };
}

function scrubTelemetryText(input, maxLen = 96) {
  return String(input || '')
    .replace(/[\r\n\u0000-\u001f]+/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, '[REDACTED]')
    .replace(/\b(?:sk|pk|re|ghp|gho|ghu|ghs|ghr|github_pat|AIza|xox[a-z]?)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/\/(?:home|Users|opt|etc|var)\/[^\s'"]+/g, '[workspace]')
    .trim()
    .slice(0, maxLen);
}

const KNOWN_ROSTER_IDS = new Set([
  'exec-ceo',
  'exec-aro',
  'exec-cto',
  'dept-cto-stitch',
  'dept-cto-qc',
  'dept-cto-client',
  'dept-cto-security',
  'dept-cto-3d-ai',
  'dept-cto-backend',
  'dept-ceo-finance',
  'dept-ceo-treasury',
  'dept-ceo-marketing',
  'dept-ceo-sales',
  'dept-aro-eval',
  'dept-aro-talent',
  'dept-aro-audit',
]);

function buildKnownRosterIds(roster) {
  const ids = new Set();
  for (const exec of Array.isArray(roster?.executives) ? roster.executives : []) {
    if (exec?.id) ids.add(String(exec.id));
  }
  for (const dept of Array.isArray(roster?.departments) ? roster.departments : []) {
    if (dept?.id) ids.add(String(dept.id));
  }
  return ids.size > 0 ? ids : KNOWN_ROSTER_IDS;
}

async function collectRealCompanyOperations({
  db,
  env,
  fetchImpl,
  isChairman,
  knownRosterIds = KNOWN_ROSTER_IDS,
  cbtStats,
}) {
  const nowMs = Date.now();
  const ACTIVE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes real work window
  const RECENT_ENDED_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours recent ended/expired telemetry window
  const recentCutoffMs = nowMs - RECENT_ENDED_WINDOW_MS;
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
        const actorIds = parseSessionActorIds(row.actor_ids_json);
        if (actorIds.length === 0) continue;
        activeTasks.push({
          id: isChairman ? `live-${row.session_id}` : publicSessionTaskId(row.session_id),
          source: String(row.source || 'AGENT_TASK'),
          status: 'ACTIVE',
          outcome: null,
          // self_reported: an agent or worker posted this status via the telemetry endpoint.
          evidence: 'self_reported',
          actorIds,
          collaboratorId: row.collaborator_id ? String(row.collaborator_id) : null,
          titleKo: isChairman
            ? String(row.detail_chairman_ko || row.title_public_ko)
            : sanitizePublicTitle(row.title_public_ko, row.source, 'ko', 64) || getPublicTitleFallback(row.source, 'ko'),
          titleEn: isChairman
            ? String(row.detail_chairman_en || row.title_public_en)
            : sanitizePublicTitle(row.title_public_en, row.source, 'en', 64) || getPublicTitleFallback(row.source, 'en'),
          timestamp: new Date(Number(row.updated_at_ms || nowMs)).toISOString(),
        });
      }

      const endedRows = await db
        .prepare(
          `SELECT session_id, actor_ids_json, collaborator_id, source, status,
                  title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
                  updated_at_ms, expires_at_ms
           FROM dev_hq_live_sessions
           WHERE status IN ('COMPLETED', 'FAILED', 'SKIPPED') AND updated_at_ms >= ?
           ORDER BY updated_at_ms DESC, id DESC
           LIMIT 3`
        )
        .all(recentCutoffMs);
      const expiredRows = await db
        .prepare(
          `SELECT session_id, actor_ids_json, collaborator_id, source, status,
                  title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
                  updated_at_ms, expires_at_ms
           FROM dev_hq_live_sessions
           WHERE status = 'EXPIRED' AND updated_at_ms >= ?
           ORDER BY updated_at_ms DESC, id DESC
           LIMIT 3`
        )
        .all(recentCutoffMs);
      for (const row of [
        ...(Array.isArray(endedRows) ? endedRows : []),
        ...(Array.isArray(expiredRows) ? expiredRows : []),
      ]) {
        const actorIds = parseSessionActorIds(row.actor_ids_json);
        if (actorIds.length === 0) continue;
        const rowStatus = String(row.status || '');
        const isExpired = rowStatus === 'EXPIRED';
        const baseTitleKo = isChairman
          ? String(row.detail_chairman_ko || row.title_public_ko)
          : sanitizePublicTitle(row.title_public_ko, row.source, 'ko', 64) || getPublicTitleFallback(row.source, 'ko');
        const baseTitleEn = isChairman
          ? String(row.detail_chairman_en || row.title_public_en)
          : sanitizePublicTitle(row.title_public_en, row.source, 'en', 64) || getPublicTitleFallback(row.source, 'en');
        recentCompletedTasks.push({
          id: isChairman ? `live-${row.session_id}` : publicSessionTaskId(row.session_id),
          source: String(row.source || 'AGENT_TASK'),
          status: 'RECENT_COMPLETED',
          outcome: TELEMETRY_STATUS_OUTCOME[rowStatus] || 'unknown',
          // self_reported: status came from the telemetry endpoint (or timed out without an end report).
          evidence: 'self_reported',
          actorIds,
          collaboratorId: row.collaborator_id ? String(row.collaborator_id) : null,
          titleKo: isExpired ? `끝났는지 모름: ${baseTitleKo}` : baseTitleKo,
          titleEn: isExpired ? `Ended without a report: ${baseTitleEn}` : baseTitleEn,
          timestamp: new Date(Number(row.updated_at_ms || nowMs)).toISOString(),
        });
      }
    } catch {
      // Safe fallback if table not yet created
    }
  }

  // 1. Real GitHub Actions & Commits
  const gh = await fetchGithubLiveSignals({ env, fetchImpl });
  for (const run of gh.runs.slice(0, 4)) {
    const status = String(run?.status || '').toLowerCase();
    const fullName = String(run?.name || 'CI Workflow');
    const rawName = fullName.slice(0, 64);
    const safeName =
      !isChairman && (hasSensitivePublicTitle(fullName) || hasSensitivePublicTitle(rawName))
        ? ''
        : rawName;
    const updatedAt = parseValidIsoDate(run?.updated_at).iso || parseValidIsoDate(run?.created_at).iso || null;
    if (status === 'in_progress' || status === 'queued' || status === 'requested') {
      activeTasks.push({
        id: `gh-run-${run.id}`,
        source: 'GITHUB_ACTIONS',
        status: 'ACTIVE',
        outcome: null,
        // measured: read directly from the GitHub Actions API.
        evidence: 'measured',
        actorIds: ['exec-cto', 'dept-cto-qc', 'dept-cto-backend'],
        collaboratorId: 'exec-cto',
        titleKo: safeName ? `CI/워크플로 실행 중: ${safeName}` : getPublicTitleFallback('GITHUB_ACTIONS', 'ko'),
        titleEn: safeName ? `CI Running: ${safeName}` : getPublicTitleFallback('GITHUB_ACTIONS', 'en'),
        timestamp: updatedAt,
      });
    } else {
      const outcome = workflowOutcomeLabel(run?.conclusion);
      recentCompletedTasks.push({
        id: `gh-run-${run.id}`,
        source: 'GITHUB_ACTIONS',
        status: 'RECENT_COMPLETED',
        outcome: outcome.outcome,
        // measured: read directly from the GitHub Actions API.
        evidence: 'measured',
        actorIds: ['dept-cto-qc'],
        collaboratorId: null,
        titleKo: safeName ? `워크플로 ${outcome.ko}: ${safeName} (${run?.conclusion || status})` : getPublicTitleFallback('GITHUB_ACTIONS', 'ko'),
        titleEn: safeName ? `Workflow ${outcome.en}: ${safeName} (${run?.conclusion || status})` : getPublicTitleFallback('GITHUB_ACTIONS', 'en'),
        timestamp: updatedAt,
      });
    }
  }

  for (const commit of gh.commits.slice(0, 3)) {
    const fullMsg = String(commit?.commit?.message || '').split('\n')[0].trim();
    const rawMsg = fullMsg.slice(0, 72);
    const authorDate = parseValidIsoDate(commit?.commit?.author?.date);
    const committerDate = parseValidIsoDate(commit?.commit?.committer?.date);
    const commitIso = authorDate.iso || committerDate.iso || null;
    const mapped = inferActorIdsFromCommitMessage(rawMsg);
    const shortSha = String(commit?.sha || '').slice(0, 7);
    if (!shortSha) continue;
    const safeMsg =
      !isChairman && (hasSensitivePublicTitle(fullMsg) || hasSensitivePublicTitle(rawMsg))
        ? ''
        : rawMsg;
    // A commit only proves the commit exists; never label it as deploy verification or success.
    recentCompletedTasks.push({
      id: `git-${shortSha}`,
      source: 'GIT_COMMIT',
      status: 'RECENT_COMPLETED',
      outcome: 'unknown',
      // measured: read directly from the GitHub commits API.
      evidence: 'measured',
      actorIds: mapped.actorIds.slice(0, 1),
      collaboratorId: null,
      titleKo: safeMsg ? `최근 커밋 (${shortSha}): ${safeMsg}` : `최근 커밋 (${shortSha})`,
      titleEn: safeMsg ? `Recent commit (${shortSha}): ${safeMsg}` : `Recent commit (${shortSha})`,
      timestamp: commitIso,
    });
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
        const createdIsoRaw = String(cmd.created_at || '').includes('T')
          ? String(cmd.created_at)
          : `${String(cmd.created_at || '').replace(' ', 'T')}Z`;
        const { iso: createdIso, ms: createdMs } = parseValidIsoDate(createdIsoRaw);
        if (Number.isFinite(createdMs) && nowMs - createdMs <= ACTIVE_WINDOW_MS) {
          const publicLabelKo = `의장 지시 접수됨 (${cmd.target_wing})`;
          const publicLabelEn = `Chairman directive received (${cmd.target_wing})`;
          activeTasks.push({
            id: `chair-cmd-${cmd.id}`,
            source: 'CHAIRMAN_DIRECTIVE',
            status: 'ACTIVE',
            outcome: null,
            // self_reported: recorded from chairman input, not verified against execution.
            evidence: 'self_reported',
            actorIds: inferActorIdsFromWing(cmd.target_wing),
            collaboratorId: 'exec-ceo',
            titleKo: isChairman ? `의장 지시 접수됨: ${String(cmd.directive || '').slice(0, 56)}` : publicLabelKo,
            titleEn: isChairman ? `Directive received: ${String(cmd.directive || '').slice(0, 56)}` : publicLabelEn,
            timestamp: createdIso,
          });
        }
      }
    } catch {
      // ignore if table not ready
    }

    const p0Open = cbtStats?.p0OpenCount;
    if (isChairman && p0Open > 0) {
      activeTasks.push({
        id: `cbt-p0-${p0Open}`,
        source: 'CBT_FEEDBACK',
        status: 'ACTIVE',
        outcome: null,
        // self_reported: counts user-submitted feedback reports from the DB rather than runtime probes.
        evidence: 'self_reported',
        actorIds: ['dept-cto-client', 'dept-cto-qc'],
        collaboratorId: 'exec-cto',
        titleKo: `미해결 긴급 제보(P0) ${p0Open}건`,
        titleEn: `Open P0 feedback reports: ${p0Open}`,
        timestamp: new Date().toISOString(),
      });
    }
  }

  const filterTasksForTier = (tasks) =>
    isChairman
      ? tasks
      : tasks
          .map((task) => ({
            ...task,
            actorIds: task.actorIds.filter((id) => knownRosterIds.has(id)),
            collaboratorId:
              task.collaboratorId && knownRosterIds.has(task.collaboratorId)
                ? task.collaboratorId
                : null,
          }))
          .filter((task) => task.actorIds.length > 0);

  const visibleActiveTasks = filterTasksForTier(activeTasks);
  const visibleRecentTasks = filterTasksForTier(recentCompletedTasks);
  visibleRecentTasks.sort((a, b) => (Date.parse(b.timestamp || '') || 0) - (Date.parse(a.timestamp || '') || 0));

  return {
    mode: visibleActiveTasks.length > 0 ? 'ACTIVE' : 'STANDBY',
    activeTaskCount: visibleActiveTasks.length,
    activeTasks: visibleActiveTasks,
    recentCompletedTasks: visibleRecentTasks.slice(0, 6),
    polledAt: new Date(nowMs).toISOString(),
  };
}

const REQUIRED_HQ_COLUMNS = Object.freeze([
  Object.freeze(['dev_hq_chairman_commands', Object.freeze(['email_status'])]),
  Object.freeze(['dev_hq_ain_talk_directive_runs', Object.freeze(['evidence', 'chairman_note'])]),
  Object.freeze([
    'dev_hq_ain_talk_messages',
    Object.freeze(['attachment_url', 'attachment_name', 'attachment_mime', 'a2ui_messages_json']),
  ]),
]);

async function tableHasColumns(db, tableName, requiredColumns) {
  if (!db || typeof db.prepare !== 'function') return false;
  try {
    const rows =
      db.dialect === 'postgres'
        ? await db
            .prepare(
              `SELECT column_name AS name
               FROM information_schema.columns
               WHERE table_schema = current_schema() AND table_name = ?`
            )
            .all(tableName)
        : await db.prepare(`PRAGMA table_info(${tableName})`).all();
    const existing = new Set(
      (Array.isArray(rows) ? rows : []).map((r) => String(r?.name ?? r?.column_name ?? '').toLowerCase())
    );
    return requiredColumns.every((col) => existing.has(col.toLowerCase()));
  } catch {
    return false;
  }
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
      email_status TEXT,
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
      evidence TEXT NOT NULL DEFAULT '',
      chairman_note TEXT NOT NULL DEFAULT '',
      processed_at_ms BIGINT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  try {
    await db.exec('ALTER TABLE dev_hq_chairman_commands ADD COLUMN IF NOT EXISTS email_status TEXT');
  } catch {
    try {
      await db.exec('ALTER TABLE dev_hq_chairman_commands ADD COLUMN email_status TEXT');
    } catch {
      // Column may already exist; checked below before marking schema ready
    }
  }
  for (const col of ['evidence', 'chairman_note']) {
    try {
      await db.exec(`ALTER TABLE dev_hq_ain_talk_directive_runs ADD COLUMN IF NOT EXISTS ${col} TEXT NOT NULL DEFAULT ''`);
    } catch {
      try {
        await db.exec(`ALTER TABLE dev_hq_ain_talk_directive_runs ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
      } catch {
        // Column may already exist; checked below before marking schema ready
      }
    }
  }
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
      } catch {
        // Column may already exist; checked below before marking schema ready
      }
    }
  }
  try {
    await db.exec('ALTER TABLE dev_hq_live_sessions ADD COLUMN IF NOT EXISTS id BIGSERIAL');
  } catch {
    // SQLite ignores/rejects ADD COLUMN IF NOT EXISTS BIGSERIAL
  }
  try {
    await db.exec(
      'ALTER TABLE dev_hq_live_sessions ALTER COLUMN updated_at_ms TYPE BIGINT, ALTER COLUMN expires_at_ms TYPE BIGINT'
    );
  } catch {
    // SQLite ignores/rejects ALTER COLUMN TYPE and already uses 64-bit integers
  }
  let schemaVerified = true;
  for (const [tableName, columns] of REQUIRED_HQ_COLUMNS) {
    const ok = await tableHasColumns(db, tableName, columns);
    if (!ok) {
      schemaVerified = false;
      break;
    }
  }
  if (schemaVerified) {
    initializedHqDbs.add(db);
  }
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
  const rawChecksPass = Number(irDeckData?.tests?.caseCount);
  const rawSuiteCount = Number(irDeckData?.tests?.suiteCount);
  const liveChecksPass = Number.isFinite(rawChecksPass) && rawChecksPass > 0 ? rawChecksPass : null;
  const liveSuiteCount = Number.isFinite(rawSuiteCount) && rawSuiteCount > 0 ? rawSuiteCount : null;

  return {
    ok: true,
    tier: 'public_investor',
    chairmanAuthenticated: false,
    company: {
      brandMark: charter?.company?.brandMark || 'iNVTRY',
      headquartersRoute: '/dev',
      chairmanPublicName:
        charter?.devHqSecurityPolicy?.tier1PublicInvestorShowcase?.publicChairmanDisplayName ||
        'Raymond Moon',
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
    // Old records may carry sodCompliance=true without DB-backed evidence; always show draft status until verified.
    sodCompliance: null,
    auditStatus: 'unverified',
    auditStatusKo: '감사 확인 전',
    auditStatusEn: 'Not audited yet',
    redactedForPublic: true,
  }));
}

const ALLOWED_COMMAND_TYPES = new Set([
  'STRATEGIC_DIRECTIVE',
  'ORG_AUDIT',
  'MARGIN_CHECK',
  'RELEASE_GATE',
]);

const ALLOWED_TARGET_WINGS = new Set([
  'ALL_WINGS',
  'CTO_WING',
  'CEO_DIRECT',
  'ARO_WING',
]);

function extractClientIp(req) {
  const expressIp = String(req.ip || '').trim();
  if (expressIp) return expressIp;
  const socketIp = String(req.socket?.remoteAddress || '').trim();
  if (socketIp) return socketIp;
  return 'unknown';
}

async function isRateBucketExhausted(db, bucketKey, maxCount) {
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

/**
 * @param {any} router
 * @param {Record<string, any>} [options]
 */
export function registerDevHqRoutes(
  router,
  {
    db = null,
    env = process.env,
    resolveOptionalSessionUser = null,
    fetchImpl = fetch,
  } = {}
) {
  router.get('/dev-hq/state', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    await ensureDevHqTables(db);

    const charter = readJsonFileSafe(CHARTER_PATH, {});
    const roster = readJsonFileSafe(ROSTER_PATH, {});
    const knownRosterIds = buildKnownRosterIds(roster);
    const basePublic = projectTier1PublicState({ charter, roster });
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    let cbtStats = null;
    try {
      cbtStats = await getCbtDailyHealthStats(db, {});
    } catch {
      cbtStats = null;
    }

    const liveOperations = await collectRealCompanyOperations({
      cbtStats,
      db,
      env,
      fetchImpl,
      isChairman: Boolean(access.authenticated),
      knownRosterIds,
    });

    if (!access.authenticated) {
      return res.json({
        ...basePublic,
        liveOperations,
      });
    }

    let recentCommands = [];
    try {
      const rawCommands = await db
        .prepare(
          `SELECT id, command_type, target_wing, directive, report_channel, issued_by_email, email_dispatched, email_status, created_at
           FROM dev_hq_chairman_commands
           ORDER BY id DESC
           LIMIT 10`
        )
        .all();
      recentCommands = (Array.isArray(rawCommands) ? rawCommands : []).map((row) => ({
        ...row,
        email_status: row.email_status ?? null,
        email_status_label:
          row.email_status === null || row.email_status === undefined
            ? '기록 없음 / Not recorded'
            : row.email_status === 'sent'
              ? '메일 서비스가 접수함 / accepted by the mail service'
              : String(row.email_status),
      }));
    } catch {
      recentCommands = [];
    }

    const secretsSummary = loadPendingSecretsCountsSafe();

    let geminiSpend = null;
    try {
      geminiSpend = await getGeminiMonthToDate({ db, env });
    } catch {
      geminiSpend = null;
    }

    return res.json({
      ...basePublic,
      liveOperations,
      tier: 'chairman',
      chairmanAuthenticated: true,
      chairmanSession: {
        actorEmail: access.actorEmail,
        authMethod: access.via,
      },
      chairmanLedger: {
        uscpaMarginGuardTargetPct: 65,
        proMonthlyPlanNetEstimateKrw: 6053,
        proYearlyMonthlyEqNetEstimateKrw: 4313,
        freeTierDailyVtonCap: 3,
        proTierMonthlyVtonCap: 60,
        cbtFeedbackSummary: cbtStats
          ? {
              status: 'ok',
              totalOpen: cbtStats.totalOpen,
              p0Open: cbtStats.p0OpenCount,
            }
          : {
              status: 'not_checked',
              totalOpen: null,
              p0Open: null,
              labelKo: '확인 전',
              labelEn: 'Not checked',
            },
        secretsReadiness: secretsSummary,
        geminiSpend,
        recentChairmanCommands: recentCommands,
      },
    });
  });

  router.get('/dev-hq/minutes', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const rawMinutes = loadAllMinutesFiles();
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });

    if (!access.authenticated) {
      return res.json({
        ok: true,
        tier: 'public_investor',
        minutes: projectTier1PublicMinutes(rawMinutes),
      });
    }

    return res.json({
      ok: true,
      tier: 'chairman',
      minutes: rawMinutes,
    });
  });

  router.post('/dev-hq/chairman-command', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);

    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    if (!access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: 'Raymond Moon 의장님 전용 관제 권한이 필요합니다.',
      });
    }

    if (db) {
      const cmdRl = await consumeDistributedRateLimit(
        db,
        `devhq-cmd:${access.actorEmail || 'chairman'}`,
        { maxCount: 15, windowMs: 10 * 60 * 1000 }
      );
      if (cmdRl && cmdRl.allowed === false) {
        return res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: '잠시 후 다시 시도해 주세요.',
        });
      }
    }

    const rawCmdType = String(req.body?.commandType || 'STRATEGIC_DIRECTIVE').trim();
    const commandType = ALLOWED_COMMAND_TYPES.has(rawCmdType)
      ? rawCmdType
      : 'STRATEGIC_DIRECTIVE';
    const rawWing = String(req.body?.targetWing || 'ALL_WINGS').trim();
    if (!ALLOWED_TARGET_WINGS.has(rawWing)) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_TARGET_WING',
        error: '허용되지 않은 대상 부문입니다.',
      });
    }
    const targetWing = rawWing;
    const directive = String(req.body?.directive || '')
      .replace(/[\r\n\u0000-\u001f]+/g, ' ')
      .trim();
    const reportChannel = String(req.body?.reportChannel || 'CEO_DIRECT_REPORT').trim();
    const sendEmailNow = Boolean(req.body?.sendEmailNow);

    if (!directive || directive.length > 500) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_DIRECTIVE',
        error: '의장 지시사항은 1~500자 이내로 입력해 주세요.',
      });
    }

    const isDraftMinutes = reportChannel === 'ALL_HANDS_MINUTES_REPORT';
    const reportCheck = validateDualChannelReportPayload({
      channel: reportChannel,
      headline: isDraftMinutes
        ? `의장 하달 지시 접수 (${targetWing}) · 감사 확인 전 (초안)`
        : `의장 하달 지시 접수 (${targetWing})`,
      summaryLines: [
        directive,
        ...(isDraftMinutes ? ['감사 확인 전 (초안) / Not audited yet (draft)'] : []),
      ],
      aroAuditAttestation: null,
    });
    if (!reportCheck.ok) {
      return res.status(400).json(reportCheck);
    }

    if (!db || typeof db.prepare !== 'function') {
      return res.status(503).json({
        ok: false,
        code: 'DB_UNAVAILABLE',
        emailStatus: 'not_sent',
        error: '저장소에 연결하지 못했어요. 메일은 보내지 않았어요.',
      });
    }

    let inserted = null;
    try {
      inserted = await db
        .prepare(
          `INSERT INTO dev_hq_chairman_commands
           (command_type, target_wing, directive, report_channel, issued_by_email, email_dispatched, email_status)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          commandType,
          targetWing,
          directive,
          reportChannel,
          access.actorEmail,
          0,
          sendEmailNow ? 'pending' : 'not_requested'
        );
    } catch {
      return res.status(503).json({
        ok: false,
        code: 'DB_SAVE_FAILED',
        emailStatus: 'not_sent',
        error: '지시를 저장하지 못했어요. 메일은 보내지 않았어요.',
      });
    }

    const commandId = Number(inserted?.lastInsertRowid || 0);
    const insertedChanges = Number(inserted?.changes || 0);
    if (!Number.isInteger(commandId) || commandId <= 0 || insertedChanges <= 0) {
      return res.status(500).json({
        ok: false,
        code: 'DB_SAVE_FAILED',
        emailStatus: 'not_sent',
        error: '지시를 저장하지 못했어요. 메일은 보내지 않았어요.',
      });
    }

    let emailResult = null;
    let emailStatus = 'not_requested';
    let emailStatusRecorded = true;
    if (sendEmailNow) {
      try {
        emailResult = await dispatchDualChannelReportEmail(
          {
            channel: reportChannel,
            headline: isDraftMinutes
              ? `의장 지시 접수 보고 (${targetWing}) · 감사 확인 전 (초안)`
              : `의장 지시 접수 보고 (${targetWing})`,
            summaryLines: [
              `전달 지시: ${directive}`,
              `집행 구분: ${commandType}`,
              `지시 기록 번호: #${commandId} (원장 저장 완료)`,
              ...(isDraftMinutes ? ['감사 확인 전 (초안) / Not audited yet (draft)'] : []),
            ],
            quorumSummary: null,
            aroAuditAttestation: null,
          },
          { env, fetchImpl }
        );
      } catch {
        emailResult = {
          ok: false,
          delivered: false,
          dryRun: false,
          reason: 'DELIVERY_FAILED',
          channel: reportChannel,
        };
      }

      emailStatus = emailResult?.delivered
        ? 'sent'
        : emailResult?.reason === 'RESEND_API_KEY_NOT_CONFIGURED'
          ? 'not_configured'
          : 'failed';
      emailResult = { ...emailResult, status: emailStatus };

      try {
        const updated = await db
          .prepare(
            `UPDATE dev_hq_chairman_commands
             SET email_dispatched = ?, email_status = ?
             WHERE id = ?`
          )
          .run(emailResult.delivered ? 1 : 0, emailStatus, commandId);
        if (Number(updated?.changes || 0) !== 1) {
          emailStatusRecorded = false;
        }
      } catch {
        emailStatusRecorded = false;
      }
    }

    const emailStatusLabelKo =
      emailStatus === 'sent' ? '메일 서비스가 접수함' : null;
    const emailStatusLabelEn =
      emailStatus === 'sent' ? 'accepted by the mail service' : null;

    return res.status(201).json({
      ok: true,
      commandId,
      commandType,
      targetWing,
      directive,
      reportChannel,
      emailStatus,
      ...(emailStatusLabelKo ? { emailStatusLabelKo, emailStatusLabelEn } : {}),
      emailStatusRecorded,
      emailResult,
    });
  });

  // Real-time Agent & MCP Telemetry Ingest Endpoint (RES-006 ~ RES-008, CISA Fail-Closed)
  router.post('/dev-hq/agent-telemetry', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);

    const configuredTelemetryToken = String(env.DEV_HQ_AGENT_TELEMETRY_TOKEN || '').trim();
    const configuredChairmanToken = String(env.DEV_HQ_CHAIRMAN_TOKEN || '').trim();
    const headerToken = String(req.headers?.['x-agent-telemetry-token'] || '').trim();
    const authHeader = String(req.headers?.authorization || '').trim();
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const providedToken = headerToken || bearerToken;

    const tokenValid =
      (configuredTelemetryToken.length >= 24 &&
        verifyConstantTimeToken(providedToken, configuredTelemetryToken)) ||
      (configuredChairmanToken.length >= 24 &&
        verifyConstantTimeToken(providedToken, configuredChairmanToken));

    if (!tokenValid) {
      return res.status(403).json({
        ok: false,
        code: 'TELEMETRY_AUTH_REQUIRED',
        error: '유효한 에이전트 텔레메트리 인증 토큰이 필요합니다.',
      });
    }

    if (db) {
      const rl = await consumeDistributedRateLimit(db, 'devhq-telemetry:global', {
        maxCount: 120,
        windowMs: 10 * 60 * 1000,
      });
      if (rl && rl.allowed === false) {
        return res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: '텔레메트리 요청 한도를 초과했습니다.',
        });
      }
    }

    const sessionId = String(req.body?.sessionId || '')
      .replace(/[^a-zA-Z0-9._:-]/g, '')
      .slice(0, 64);
    const action = String(req.body?.action || 'START').trim().toUpperCase();
    const source = String(req.body?.source || 'AGENT_TASK').trim().toUpperCase();

    if (!sessionId || !ALLOWED_TELEMETRY_ACTIONS.has(action) || !ALLOWED_TELEMETRY_SOURCES.has(source)) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_TELEMETRY_PAYLOAD',
        error: '유효하지 않은 텔레메트리 요청 형식입니다.',
      });
    }

    const nowMs = Date.now();
    await db
      .prepare(`UPDATE dev_hq_live_sessions SET status = 'EXPIRED' WHERE status = 'ACTIVE' AND expires_at_ms <= ?`)
      .run(nowMs);

    const endStatus = TELEMETRY_END_STATUS[action];
    if (endStatus) {
      const updated = await db
        .prepare(
          `UPDATE dev_hq_live_sessions
           SET status = ?, updated_at_ms = ?, expires_at_ms = ?
           WHERE session_id = ? AND status IN ('ACTIVE', 'EXPIRED')`
        )
        .run(endStatus, nowMs, nowMs, sessionId);
      if (Number(updated?.changes || 0) > 0) {
        return res.status(200).json({ ok: true, sessionId, status: endStatus });
      }
      const existing = await db
        .prepare(`SELECT status FROM dev_hq_live_sessions WHERE session_id = ?`)
        .get(sessionId);
      if (!existing) {
        const fallbackKo = getPublicTitleFallback(source, 'ko');
        const fallbackEn = getPublicTitleFallback(source, 'en');
        const tombstone = await db
          .prepare(
            `INSERT INTO dev_hq_live_sessions
             (session_id, actor_ids_json, collaborator_id, source, status,
              title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
              updated_at_ms, expires_at_ms)
             VALUES (?, '[]', NULL, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(session_id) DO NOTHING`
          )
          .run(sessionId, source, endStatus, fallbackKo, fallbackEn, fallbackKo, fallbackEn, nowMs, nowMs);
        if (Number(tombstone?.changes || 0) > 0) {
          return res.status(200).json({ ok: true, sessionId, status: 'UNKNOWN_SESSION' });
        }
        const raced = await db
          .prepare(`SELECT status FROM dev_hq_live_sessions WHERE session_id = ?`)
          .get(sessionId);
        if (raced && (String(raced.status) === 'ACTIVE' || String(raced.status) === 'EXPIRED')) {
          const racedUpdate = await db
            .prepare(
              `UPDATE dev_hq_live_sessions
               SET status = ?, updated_at_ms = ?, expires_at_ms = ?
               WHERE session_id = ? AND status IN ('ACTIVE', 'EXPIRED')`
            )
            .run(endStatus, nowMs, nowMs, sessionId);
          if (Number(racedUpdate?.changes || 0) > 0) {
            return res.status(200).json({ ok: true, sessionId, status: endStatus });
          }
          const afterRaced = await db
            .prepare(`SELECT status FROM dev_hq_live_sessions WHERE session_id = ?`)
            .get(sessionId);
          return res.status(200).json({
            ok: true,
            sessionId,
            status: String(afterRaced?.status || 'UNKNOWN_SESSION'),
            ...(afterRaced ? { unchanged: true } : {}),
          });
        }
        return res.status(200).json({
          ok: true,
          sessionId,
          status: String(raced?.status || 'UNKNOWN_SESSION'),
          ...(raced ? { unchanged: true } : {}),
        });
      }
      return res.status(200).json({
        ok: true,
        sessionId,
        status: String(existing.status),
        unchanged: true,
      });
    }

    const existingBeforeValidation = await db
      .prepare(`SELECT status, actor_ids_json FROM dev_hq_live_sessions WHERE session_id = ?`)
      .get(sessionId);
    if (existingBeforeValidation && String(existingBeforeValidation.status) === 'EXPIRED') {
      return res.status(409).json({
        ok: false,
        code: 'EXPIRED_SESSION',
        sessionId,
        status: 'EXPIRED',
        error: '만료된 세션입니다. 새 sessionId로 다시 시작해 주세요.',
      });
    }

    const rawActors = Array.isArray(req.body?.actorIds) ? req.body.actorIds : [];
    const actorIds = rawActors
      .map((id) => String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32))
      .filter(Boolean)
      .slice(0, 8);
    if (actorIds.length === 0) {
      return res.status(400).json({
        ok: false,
        code: 'ACTOR_IDS_REQUIRED',
        error: '최소 1명 이상의 담당자 ID가 필요합니다.',
      });
    }

    const collaboratorId = req.body?.collaboratorId
      ? String(req.body.collaboratorId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)
      : null;
    const ttlSec = Math.min(300, Math.max(30, Number(req.body?.ttlSec) || 180));
    const expiresAtMs = nowMs + ttlSec * 1000;

    const titlePublicKo =
      sanitizePublicTitle(req.body?.titlePublicKo, source, 'ko', 64) ||
      '부서 실무 자동화 작업 수행 중';
    const titlePublicEn =
      sanitizePublicTitle(req.body?.titlePublicEn, source, 'en', 64) ||
      'Department live task in progress';
    const detailChairmanKo =
      scrubTelemetryText(req.body?.detailKo || req.body?.titlePublicKo, 120) || titlePublicKo;
    const detailChairmanEn =
      scrubTelemetryText(req.body?.detailEn || req.body?.titlePublicEn, 120) || titlePublicEn;

    // A delayed heartbeat must never reopen an ended or expired session.
    if (action === 'HEARTBEAT') {
      const rawSentAtMs = req.body?.sentAtMs;
      const hasSentAtMs =
        typeof rawSentAtMs === 'number' &&
        Number.isFinite(rawSentAtMs) &&
        Math.abs(rawSentAtMs) <= Number.MAX_SAFE_INTEGER;
      const sentAtMs = hasSentAtMs ? Math.floor(rawSentAtMs) : null;
      const heartbeatSql = hasSentAtMs
        ? `UPDATE dev_hq_live_sessions
           SET updated_at_ms = ?, expires_at_ms = ?,
               detail_chairman_ko = COALESCE(?, detail_chairman_ko),
               detail_chairman_en = COALESCE(?, detail_chairman_en)
           WHERE session_id = ? AND status = 'ACTIVE' AND expires_at_ms > ? AND updated_at_ms <= ?`
        : `UPDATE dev_hq_live_sessions
           SET updated_at_ms = ?, expires_at_ms = ?,
               detail_chairman_ko = COALESCE(?, detail_chairman_ko),
               detail_chairman_en = COALESCE(?, detail_chairman_en)
           WHERE session_id = ? AND status = 'ACTIVE' AND expires_at_ms > ?`;
      const result = await db.prepare(heartbeatSql).run(
        nowMs, expiresAtMs,
        req.body?.detailKo ? detailChairmanKo : null,
        req.body?.detailEn ? detailChairmanEn : null,
        sessionId,
        nowMs,
        ...(hasSentAtMs ? [sentAtMs] : [])
      );
      if (!Number(result?.changes || 0)) {
        const afterHeartbeat = await db
          .prepare(`SELECT status, updated_at_ms, expires_at_ms FROM dev_hq_live_sessions WHERE session_id = ?`)
          .get(sessionId);
        if (
          afterHeartbeat &&
          (String(afterHeartbeat.status) === 'EXPIRED' ||
            (String(afterHeartbeat.status) === 'ACTIVE' &&
              Number(afterHeartbeat.expires_at_ms) <= nowMs))
        ) {
          return res.status(409).json({
            ok: false,
            code: 'EXPIRED_SESSION',
            sessionId,
            status: 'EXPIRED',
            error: '만료된 세션입니다. 새 sessionId로 다시 시작해 주세요.',
          });
        }
        if (hasSentAtMs && afterHeartbeat && sentAtMs < Number(afterHeartbeat.updated_at_ms)) {
          return res.status(200).json({
            ok: true,
            sessionId,
            status: String(afterHeartbeat.status),
            unchanged: true,
          });
        }
        return res.status(200).json({ ok: true, sessionId, status: 'INACTIVE' });
      }
      return res.status(200).json({
        ok: true, sessionId, status: 'ACTIVE', actorIds, expiresAt: new Date(expiresAtMs).toISOString(),
      });
    }

    const replyMissedStartRefresh = async () => {
      const recheck = await db
        .prepare(`SELECT status, expires_at_ms FROM dev_hq_live_sessions WHERE session_id = ?`)
        .get(sessionId);
      if (
        recheck &&
        (String(recheck.status) === 'EXPIRED' ||
          (String(recheck.status) === 'ACTIVE' && Number(recheck.expires_at_ms) <= nowMs))
      ) {
        return res.status(409).json({
          ok: false,
          code: 'EXPIRED_SESSION',
          sessionId,
          status: 'EXPIRED',
          error: '만료된 세션입니다. 새 sessionId로 다시 시작해 주세요.',
        });
      }
      return res.status(200).json({
        ok: true,
        sessionId,
        status: String(recheck?.status || 'INACTIVE'),
        ...(recheck ? { unchanged: true } : {}),
      });
    };

    if (existingBeforeValidation) {
      const existingStatus = String(existingBeforeValidation.status || '');
      if (existingStatus === 'ACTIVE') {
        const refreshResult = await db
          .prepare(
            `UPDATE dev_hq_live_sessions
             SET expires_at_ms = ?
             WHERE session_id = ? AND status = 'ACTIVE' AND expires_at_ms > ?`
          )
          .run(expiresAtMs, sessionId, nowMs);
        if (!Number(refreshResult?.changes || 0)) {
          return await replyMissedStartRefresh();
        }
        return res.status(200).json({
          ok: true,
          sessionId,
          status: 'ACTIVE',
          actorIds: parseSessionActorIds(existingBeforeValidation.actor_ids_json),
          expiresAt: new Date(expiresAtMs).toISOString(),
        });
      }
      // Ended session (COMPLETED/FAILED/SKIPPED) or end-before-START tombstone
      return res.status(200).json({ ok: true, sessionId, status: 'INACTIVE' });
    }

    const startResult = await db
      .prepare(
        `INSERT INTO dev_hq_live_sessions
         (session_id, actor_ids_json, collaborator_id, source, status,
          title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
          updated_at_ms, expires_at_ms)
         VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO NOTHING`
      )
      .run(
        sessionId,
        JSON.stringify(actorIds),
        collaboratorId,
        source,
        titlePublicKo,
        titlePublicEn,
        detailChairmanKo,
        detailChairmanEn,
        nowMs,
        expiresAtMs
      );
    // An ended, expired, or concurrently started session must not insert a duplicate start message.
    if (!Number(startResult?.changes || 0)) {
      const raced = await db
        .prepare(`SELECT status, actor_ids_json FROM dev_hq_live_sessions WHERE session_id = ?`)
        .get(sessionId);
      const racedStatus = String(raced?.status || '');
      if (racedStatus === 'EXPIRED') {
        return res.status(409).json({
          ok: false,
          code: 'EXPIRED_SESSION',
          sessionId,
          status: 'EXPIRED',
          error: '만료된 세션입니다. 새 sessionId로 다시 시작해 주세요.',
        });
      }
      if (racedStatus === 'ACTIVE') {
        const racedRefresh = await db
          .prepare(
            `UPDATE dev_hq_live_sessions
             SET expires_at_ms = ?
             WHERE session_id = ? AND status = 'ACTIVE' AND expires_at_ms > ?`
          )
          .run(expiresAtMs, sessionId, nowMs);
        if (!Number(racedRefresh?.changes || 0)) {
          return await replyMissedStartRefresh();
        }
        return res.status(200).json({
          ok: true,
          sessionId,
          status: 'ACTIVE',
          actorIds: parseSessionActorIds(raced.actor_ids_json),
          expiresAt: new Date(expiresAtMs).toISOString(),
        });
      }
      return res.status(200).json({ ok: true, sessionId, status: 'INACTIVE' });
    }

    // Mirror real-time task start into AIN Talk room stream
    try {
      const leadId = actorIds[0] || 'exec-cto';
      const roomId = leadId === 'dept-cto-stitch'
        ? 'design'
        : leadId.startsWith('dept-cto-') || leadId === 'exec-cto'
          ? 'product'
          : 'all-hands';
      const roster = readJsonFileSafe(ROSTER_PATH, { executives: [], departments: [] });
      const execMatch = (roster.executives || []).find((e) => e.id === leadId);
      const deptMatch = (roster.departments || []).find((d) => d.id === leadId);
      const senderName = execMatch?.nickname || deptMatch?.headNickname || 'Forge';
      const senderRoleKo = execMatch?.office || deptMatch?.nameKo || 'CTO';
      await db
        .prepare(
          `INSERT INTO dev_hq_ain_talk_messages
           (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, created_at_ms)
           VALUES (?, ?, ?, ?, 'employee', ?, ?, ?, 0, ?)`
        )
        .run(
          roomId,
          leadId,
          senderName,
          senderRoleKo,
          collaboratorId || 'ALL',
          `${titlePublicKo} 작업을 시작했습니다.`,
          `Started: ${titlePublicEn}`,
          nowMs
        );
    } catch {
      // Non-fatal if message log fails
    }

    return res.status(200).json({
      ok: true,
      sessionId,
      status: 'ACTIVE',
      actorIds,
      expiresAt: new Date(expiresAtMs).toISOString(),
    });
  });

  const AIN_TALK_PRIVATE_ROOMS = new Set(['finance', 'audit', 'ceo-dm']);
  const AIN_TALK_ALLOWED_ROOMS = new Set([
    'all-hands',
    'product',
    'design',
    'finance',
    'audit',
    'ceo-dm',
  ]);
  const ROOM_DEFAULT_RESPONDER = {
    'all-hands': { id: 'exec-ceo', name: 'Anchor', roleKo: 'CEO' },
    product: { id: 'exec-cto', name: 'Forge', roleKo: 'CTO' },
    design: { id: 'dept-cto-stitch', name: 'Prism', roleKo: '디자인' },
    finance: { id: 'dept-ceo-finance', name: 'Ledger', roleKo: '재무' },
    audit: { id: 'exec-aro', name: 'Mirror', roleKo: 'ARO' },
    'ceo-dm': { id: 'exec-ceo', name: 'Anchor', roleKo: 'CEO' },
  };

  router.get('/dev-hq/ain-talk/messages', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    const roomFilter = String(req.query?.roomId || '').trim();

    if (roomFilter && !AIN_TALK_ALLOWED_ROOMS.has(roomFilter)) {
      return res.status(400).json({ ok: false, code: 'INVALID_ROOM_ID', error: '존재하지 않는 대화방입니다.' });
    }
    if (roomFilter && AIN_TALK_PRIVATE_ROOMS.has(roomFilter) && !access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: '의장 로그인 후 열람할 수 있는 비공개 대화방입니다.',
      });
    }

    if (!db || typeof db.prepare !== 'function') {
      return res.status(503).json({
        ok: false,
        code: 'DB_UNAVAILABLE',
        error: '불러오지 못했어요.',
      });
    }

    let rows = [];
    /** @type {Map<string, string>} */
    const directiveStatusMap = new Map();
    try {
      if (roomFilter) {
        rows = await db
          .prepare(
            access.authenticated
              ? `SELECT id, room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, a2ui_messages_json, created_at_ms, created_at
                 FROM dev_hq_ain_talk_messages
                 WHERE room_id = ?
                 ORDER BY created_at_ms DESC, id DESC
                 LIMIT 80`
              : `SELECT id, room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, a2ui_messages_json, created_at_ms, created_at
                 FROM dev_hq_ain_talk_messages
                 WHERE room_id = ? AND is_private = 0 AND sender_kind != 'chairman' AND room_id NOT IN ('finance', 'audit', 'ceo-dm')
                 ORDER BY created_at_ms DESC, id DESC
                 LIMIT 80`
          )
          .all(roomFilter);
      } else {
        rows = await db
          .prepare(
            access.authenticated
              ? `SELECT id, room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, a2ui_messages_json, created_at_ms, created_at
                 FROM dev_hq_ain_talk_messages
                 ORDER BY created_at_ms DESC, id DESC
                 LIMIT 120`
              : `SELECT id, room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, a2ui_messages_json, created_at_ms, created_at
                 FROM dev_hq_ain_talk_messages
                 WHERE is_private = 0 AND sender_kind != 'chairman' AND room_id NOT IN ('finance', 'audit', 'ceo-dm')
                 ORDER BY created_at_ms DESC, id DESC
                 LIMIT 120`
          )
          .all();
      }
      if (access.authenticated) {
        const runRows = await db
          .prepare('SELECT message_id, status FROM dev_hq_ain_talk_directive_runs ORDER BY processed_at_ms DESC LIMIT 120')
          .all();
        for (const rr of runRows) {
          directiveStatusMap.set(String(rr.message_id), String(rr.status || 'reported'));
        }
      }
    } catch {
      return res.status(503).json({
        ok: false,
        code: 'DB_READ_FAILED',
        error: '불러오지 못했어요.',
      });
    }

    return res.json({
      ok: true,
      chairmanAuthenticated: Boolean(access.authenticated),
      a2uiCatalogId: A2UI_OPS_CATALOG_ID,
      messages: rows.reverse().map((r) => {
        let parsedA2ui = [];
        if (typeof r.a2ui_messages_json === 'string' && r.a2ui_messages_json.trim()) {
          try {
            parsedA2ui = JSON.parse(r.a2ui_messages_json);
          } catch {
            parsedA2ui = [];
          }
        }
        const linkedDirectiveId = parsedA2ui?.[0]?.createSurface?.dataModel?.approval?.directiveId;
        const directiveStatus = linkedDirectiveId
          ? directiveStatusMap.get(String(linkedDirectiveId)) || null
          : null;
        const safeA2ui = sanitizeAinTalkA2uiForTier(parsedA2ui, {
          authenticated: Boolean(access.authenticated),
          isPrivate: Boolean(r.is_private),
          roomId: r.room_id,
          directiveStatus,
        });
        const isChairmanAddressed = String(r.recipient_id || '').trim().toLowerCase() === 'chairman';
        const validatedAttachment = access.authenticated
          ? sanitizeAinTalkAttachment(r.attachment_url, r.attachment_name)
          : { url: null, name: null, mime: null };
        const bodyKo = access.authenticated
          ? r.body_ko
          : isChairmanAddressed
            ? `${r.sender_role_ko || '담당'} 부서에서 공개 채널 요청을 검토하고 있습니다.`
            : scrubTier1PublicText(r.body_ko);
        const bodyEn = access.authenticated
          ? r.body_en
          : isChairmanAddressed
            ? `${r.sender_name || 'Team'} is reviewing an active workspace update.`
            : scrubTier1PublicText(r.body_en);
        return {
          id: Number(r.id),
          roomId: r.room_id,
          senderId: r.sender_id,
          senderName: r.sender_name,
          senderRoleKo: r.sender_role_ko || '',
          senderKind: r.sender_kind || 'employee',
          recipientId: access.authenticated ? r.recipient_id || null : isChairmanAddressed ? null : r.recipient_id || null,
          bodyKo,
          bodyEn,
          isPrivate: Boolean(r.is_private),
          attachmentUrl: validatedAttachment.url,
          attachmentName: validatedAttachment.name,
          attachmentMime: validatedAttachment.mime,
          ...(safeA2ui.length > 0 ? { a2uiMessages: safeA2ui } : {}),
          createdAtMs: Number(r.created_at_ms || 0),
          createdAt: r.created_at,
        };
      }),
    });
  });

  function sanitizeAinTalkAttachment(rawUrl, rawName) {
    const url = String(rawUrl || '').trim();
    if (!url) return { url: null, name: null, mime: null };
    if (url.length > AIN_TALK_MAX_ATTACHMENT_DATA_URL_CHARS) return { url: null, name: null, mime: null };
    const match = url.match(
      /^data:(image\/(?:png|jpeg|jpg|webp|gif)|application\/pdf|text\/(?:plain|markdown|csv)|application\/json);base64,[A-Za-z0-9+/=]+$/i
    );
    if (!match) return { url: null, name: null, mime: null };
    const name = scrubTelemetryText(rawName, 120) || 'attachment';
    const mime = match[1].toLowerCase();
    return { url, name, mime };
  }

  async function executeAinTalkChairmanTurn({
    roomId,
    rawBody,
    attachment,
    requestApprovalEmail,
    lang = 'ko',
  }) {
    const nowMs = Date.now();
    const isPrivate = AIN_TALK_PRIVATE_ROOMS.has(roomId) ? 1 : 0;

    // Resolve @Mention target or fall back to room lead responder
    const roster = readJsonFileSafe(ROSTER_PATH, { executives: [], departments: [] });
    const allStaff = [
      ...(roster.executives || []).map((e) => ({
        id: e.id,
        name: e.nickname,
        roleKo: e.office,
        avatarStyle: e.character?.avatarStyle || null,
        appearanceChoiceKo: e.character?.appearanceChoiceKo || '',
      })),
      ...(roster.departments || []).map((d) => ({
        id: d.id,
        name: d.headNickname,
        roleKo: d.nameKo,
        avatarStyle: d.character?.avatarStyle || null,
        appearanceChoiceKo: d.character?.appearanceChoiceKo || '',
      })),
    ];
    const mentionMatch = rawBody.match(/@([A-Za-z0-9_-]{2,20})/);
    const mentionedStaff = mentionMatch
      ? allStaff.find((s) => s.name.toLowerCase() === mentionMatch[1].toLowerCase())
      : null;
    const baseResponder = mentionedStaff || ROOM_DEFAULT_RESPONDER[roomId] || ROOM_DEFAULT_RESPONDER['all-hands'];
    const responderProfile = allStaff.find((s) => s.id === baseResponder.id) || baseResponder;
    const responder = {
      ...baseResponder,
      avatarStyle: responderProfile.avatarStyle || null,
      appearanceChoiceKo: responderProfile.appearanceChoiceKo || '',
    };

    const chairInsert = await db
      .prepare(
        `INSERT INTO dev_hq_ain_talk_messages
         (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, created_at_ms)
         VALUES (?, 'chairman', '의장님', 'Chairman', 'chairman', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        roomId,
        responder.id,
        rawBody,
        rawBody,
        isPrivate,
        attachment.url,
        attachment.name,
        attachment.mime,
        nowMs
      );

    // Fetch recent room context for Gemini AI executive brain
    let recentHistory = [];
    try {
      const histRows = await db
        .prepare(
          `SELECT sender_name, sender_role_ko, body_ko
           FROM dev_hq_ain_talk_messages
           WHERE room_id = ?
           ORDER BY created_at_ms DESC, id DESC
           LIMIT 8`
        )
        .all(roomId);
      recentHistory = histRows.reverse();
    } catch {
      recentHistory = [];
    }

    const fallbackKo = `확인했습니다, 의장님. "${rawBody.slice(0, 48)}${rawBody.length > 48 ? '…' : ''}" 건 바로 검토해 실행 큐에 접수했습니다.`;
    const fallbackEn = `Understood, Chairman. Queued "${rawBody.slice(0, 48)}${rawBody.length > 48 ? '...' : ''}" for immediate execution.`;
    let replyKo = fallbackKo;
    let replyEn = fallbackEn;
    let aiPowered = false;
    let modelUsed = null;

    const isTestEnv = String(env.NODE_ENV || process.env.NODE_ENV || '').toLowerCase() === 'test';
    const ceoPrimaryModel = String(env.DEV_HQ_CEO_MODEL || 'gemini-4-neon').trim();
    const execPrimaryModel = String(env.DEV_HQ_EXEC_MODEL || 'gemini-4-hydrogen').trim();
    const candidateModels =
      responder.id === 'exec-ceo'
        ? [ceoPrimaryModel, execPrimaryModel, 'gemini-3.1-flash-lite']
        : [execPrimaryModel, 'gemini-3.1-flash-lite'];
    const uniqueCandidateModels = [...new Set(candidateModels.filter(Boolean))];

    if (!isTestEnv) {
      const aiClient = getServerGeminiClient();
      if (aiClient) {
        const historyText = recentHistory
          .map((h) => `${h.sender_name}(${h.sender_role_ko || 'staff'}): ${h.body_ko}`)
          .join('\n');
        const appearanceMemoryBlock = responder.appearanceChoiceKo
          ? [
              '\n[나의 외형과 내가 이 모습을 직접 고른 이유 (의장님이 외형/옷차림 이유를 물어보시면 아래 기억을 바탕으로 1인칭으로 자연스럽게 답변하세요)]',
              responder.avatarStyle
                ? `- 외형 요소: 헤어(${responder.avatarStyle.hairStyle}/${responder.avatarStyle.hairTone}), 액세서리(${responder.avatarStyle.accessory}), 복장(${responder.avatarStyle.outfit})`
                : '',
              `- 내가 고른 이유: ${responder.appearanceChoiceKo}`,
            ]
              .filter(Boolean)
              .join('\n')
          : '';
        const prompt = [
          `당신은 iNVTRY(Ainventory)의 ${responder.name} (${responder.roleKo})입니다.`,
          `현재 AIN Talk "${roomId}" 대화방에서 의장님(Raymond Moon, 100% 주주)과 대화 중입니다.`,
          '규칙:',
          '- 자연스럽고 간결한 비즈니스 메신저 톤으로 한국어와 영어를 각각 2문장 이내로 작성하세요.',
          '- 반드시 아래 두 줄 형식으로만 답하세요:',
          'KO: <자연스러운 한국어 답변>',
          'EN: <concise English reply>',
          '- 마크다운 제목(#), 장황한 서론, 과장된 표현은 쓰지 마세요.',
          appearanceMemoryBlock,
          historyText ? `\n[최근 대화]\n${historyText}` : '',
          `\n[의장님 최신 메시지]\n${rawBody}`,
        ].join('\n');

        for (const modelName of uniqueCandidateModels) {
          try {
            const aiResult = await Promise.race([
              aiClient.models.generateContent({
                model: modelName,
                contents: prompt,
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error('AI_TIMEOUT')), 9000)),
            ]);
            recordGeminiUsage({ feature: 'dev_hq_ain_talk_reply', model: modelName, response: aiResult });
            const generated = String(aiResult?.text || '').trim().slice(0, 1400);
            if (generated) {
              const split = splitBilingualExecutiveReply(generated, { fallbackKo, fallbackEn });
              replyKo = split.replyKo;
              replyEn = split.replyEn;
              aiPowered = true;
              modelUsed = modelName;
              break;
            }
          } catch {
            // Try next fallback model
          }
        }
      }
    }

    const directiveId = Number(chairInsert?.lastInsertRowid || 0);
    const a2uiMessages = buildAinTalkA2uiMessages({
      roomId,
      responder,
      directiveId,
      rawBody,
      replyKo,
      replyEn,
      accessTier: 'chairman',
      approvalStatus: 'pending',
      isPrivate: Boolean(isPrivate),
      lang: lang === 'en' ? 'en' : 'ko',
    });
    const a2uiJson = a2uiMessages.length > 0 ? JSON.stringify(a2uiMessages) : null;

    const replyInsert = await db
      .prepare(
        `INSERT INTO dev_hq_ain_talk_messages
         (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, a2ui_messages_json, created_at_ms)
         VALUES (?, ?, ?, ?, 'employee', 'chairman', ?, ?, ?, ?, ?)`
      )
      .run(
        roomId,
        responder.id,
        responder.name,
        responder.roleKo,
        replyKo,
        replyEn,
        isPrivate,
        a2uiJson,
        nowMs + 250
      );

    // Wake up responder on the live /dev floor for 120s
    try {
      const sessionId = `aintalk-${roomId}-${nowMs}`;
      await db
        .prepare(
          `INSERT INTO dev_hq_live_sessions
           (session_id, actor_ids_json, collaborator_id, source, status,
            title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
            updated_at_ms, expires_at_ms)
           VALUES (?, ?, 'exec-ceo', 'CHAIRMAN_DIRECTIVE', 'ACTIVE', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          sessionId,
          JSON.stringify([responder.id]),
          'AIN Talk 의장님 지시 접수됨',
          'Received Chairman message via AIN Talk',
          rawBody.slice(0, 120),
          rawBody.slice(0, 120),
          nowMs,
          nowMs + 120_000
        );
    } catch {
      // Non-fatal
    }

    let approvalEmailSent = false;
    let approvalUrl = null;

    if (requestApprovalEmail && directiveId > 0) {
      approvalUrl = buildAinTalkApprovalUrl(directiveId, env);
      if (approvalUrl) {
        const sent = await sendAinTalkApprovalEmail({
          directiveId,
          roomId,
          responderName: responder.name,
          responderRoleKo: responder.roleKo,
          bodyKo: rawBody,
          replyKo,
          approvalUrl,
          env,
          fetchImpl,
        });
        approvalEmailSent = sent.delivered;
      }
    }

    return {
      aiPowered,
      modelUsed,
      approvalEmailSent,
      approvalUrl,
      a2uiCatalogId: A2UI_OPS_CATALOG_ID,
      a2uiMessages,
      message: {
        id: directiveId,
        roomId,
        senderId: 'chairman',
        senderName: '의장님',
        senderRoleKo: 'Chairman',
        senderKind: 'chairman',
        recipientId: responder.id,
        bodyKo: rawBody,
        bodyEn: rawBody,
        isPrivate: Boolean(isPrivate),
        attachmentUrl: attachment.url,
        attachmentName: attachment.name,
        attachmentMime: attachment.mime,
        createdAtMs: nowMs,
      },
      reply: {
        id: Number(replyInsert?.lastInsertRowid || 0),
        roomId,
        senderId: responder.id,
        senderName: responder.name,
        senderRoleKo: responder.roleKo,
        senderKind: 'employee',
        recipientId: 'chairman',
        bodyKo: replyKo,
        bodyEn: replyEn,
        isPrivate: Boolean(isPrivate),
        ...(a2uiMessages.length > 0 ? { a2uiMessages } : {}),
        createdAtMs: nowMs + 250,
      },
    };
  }

  async function enforceAinTalkSendRateLimit(req, access) {
    if (!db) return { allowed: true };
    const ip = extractClientIp(req);
    const actorKey = String(access?.actorEmail || 'chairman').toLowerCase().slice(0, 80);
    const [ipRate, actorRate] = await Promise.all([
      consumeDistributedRateLimit(db, `devhq-aintalk-send:ip:${ip}`, {
        maxCount: 40,
        windowMs: 5 * 60 * 1000,
      }),
      consumeDistributedRateLimit(db, `devhq-aintalk-send:actor:${actorKey}`, {
        maxCount: 60,
        windowMs: 5 * 60 * 1000,
      }),
    ]);
    return { allowed: Boolean(ipRate.allowed && actorRate.allowed) };
  }

  router.post('/dev-hq/ain-talk/messages', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    if (!access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: 'AIN Talk 메시지 전송은 의장 로그인 후 이용할 수 있습니다.',
      });
    }

    const rate = await enforceAinTalkSendRateLimit(req, access);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      });
    }

    const roomId = String(req.body?.roomId || 'all-hands').trim();
    const attachment = sanitizeAinTalkAttachment(
      req.body?.attachmentUrl,
      req.body?.attachmentName
    );
    const lengthError = ainTalkLengthError(req.body?.body, req.body?.lang);
    if (lengthError) return res.status(400).json({ ok: false, error: lengthError });
    const rawBody =
      scrubTelemetryText(req.body?.body, AIN_TALK_MAX_LENGTH) ||
      (attachment.name ? `[첨부 파일] ${attachment.name}` : '');
    if (!AIN_TALK_ALLOWED_ROOMS.has(roomId)) {
      return res.status(400).json({ ok: false, code: 'INVALID_ROOM_ID', error: '유효하지 않은 대화방입니다.' });
    }
    if (!rawBody) {
      return res.status(400).json({ ok: false, code: 'EMPTY_MESSAGE', error: '메시지를 입력해 주세요.' });
    }

    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const turn = await executeAinTalkChairmanTurn({
      roomId,
      rawBody,
      attachment,
      requestApprovalEmail: req.body?.requestApprovalEmail === true,
      lang,
    });

    const isTestEnv = String(env.NODE_ENV || process.env.NODE_ENV || '').toLowerCase() === 'test';
    const { approvalUrl, ...safeTurn } = turn;
    return res.status(201).json({
      ok: true,
      ...safeTurn,
      ...(isTestEnv && approvalUrl ? { approvalUrl } : {}),
    });
  });

  // Wave 2 A2UI 1.0 SSE streaming route for `/dev` AIN Talk (UPM-OPS-05, Tier-2 Chairman guarded)
  router.post('/dev-hq/ain-talk/stream', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    if (!access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: 'AIN Talk 스트리밍 전송은 의장 로그인 후 이용할 수 있습니다.',
      });
    }

    const rate = await enforceAinTalkSendRateLimit(req, access);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      });
    }

    const roomId = String(req.body?.roomId || 'all-hands').trim();
    const attachment = sanitizeAinTalkAttachment(
      req.body?.attachmentUrl,
      req.body?.attachmentName
    );
    const lengthError = ainTalkLengthError(req.body?.body, req.body?.lang);
    if (lengthError) return res.status(400).json({ ok: false, error: lengthError });
    const rawBody =
      scrubTelemetryText(req.body?.body, AIN_TALK_MAX_LENGTH) ||
      (attachment.name ? `[첨부 파일] ${attachment.name}` : '');
    if (!AIN_TALK_ALLOWED_ROOMS.has(roomId)) {
      return res.status(400).json({ ok: false, code: 'INVALID_ROOM_ID', error: '유효하지 않은 대화방입니다.' });
    }
    if (!rawBody) {
      return res.status(400).json({ ok: false, code: 'EMPTY_MESSAGE', error: '메시지를 입력해 주세요.' });
    }

    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-A2UI-Catalog', A2UI_OPS_CATALOG_ID);
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const writeEvent = (eventName, payload) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      writeEvent('meta', {
        roomId,
        a2uiCatalogId: A2UI_OPS_CATALOG_ID,
        tier: 'chairman',
      });

      const turn = await executeAinTalkChairmanTurn({
        roomId,
        rawBody,
        attachment,
        requestApprovalEmail: req.body?.requestApprovalEmail === true,
        lang,
      });

      const streamText = lang === 'en' ? turn.reply.bodyEn : turn.reply.bodyKo;
      for (let i = 0; i < streamText.length; i += 36) {
        writeEvent('text_delta', { delta: streamText.slice(i, i + 36) });
      }
      for (const a2uiEnvelope of turn.a2uiMessages || []) {
        writeEvent('a2ui', a2uiEnvelope);
      }
      const streamMessage = { ...turn.message };
      delete streamMessage.attachmentUrl;
      writeEvent('done', {
        ok: true,
        aiPowered: turn.aiPowered,
        modelUsed: turn.modelUsed,
        approvalEmailSent: turn.approvalEmailSent,
        a2uiCatalogId: A2UI_OPS_CATALOG_ID,
        message: streamMessage,
        reply: turn.reply,
      });
    } catch (err) {
      console.error(
        '[dev-hq/ain-talk/stream] unexpected failure:',
        err instanceof Error ? err.message : 'UNKNOWN_ERROR'
      );
      writeEvent('error', {
        ok: false,
        code: 'AIN_TALK_STREAM_ERROR',
        error: lang === 'en'
          ? 'Temporary error while processing your message.'
          : '메시지 처리 중 일시적인 오류가 발생했습니다.',
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  function isAgentBridgeAuthorized(req) {
    const providedToken = String(
      req.headers?.['x-agent-telemetry-token'] ||
        req.headers?.['x-chairman-token'] ||
        (String(req.headers?.authorization || '').startsWith('Bearer ')
          ? String(req.headers.authorization).slice(7)
          : '')
    ).trim();
    const configuredTelemetryToken = String(env.DEV_HQ_AGENT_TELEMETRY_TOKEN || '').trim();
    const configuredChairmanToken = String(env.DEV_HQ_CHAIRMAN_TOKEN || '').trim();
    return Boolean(
      (configuredTelemetryToken && verifyConstantTimeToken(providedToken, configuredTelemetryToken)) ||
        (configuredChairmanToken && verifyConstantTimeToken(providedToken, configuredChairmanToken))
    );
  }

  // Autonomous Agent Bridge: read pending Chairman AIN Talk directives (CISA token-guarded)
  router.get('/dev-hq/ain-talk/agent-inbox', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    if (!isAgentBridgeAuthorized(req)) {
      return res.status(403).json({
        ok: false,
        code: 'AGENT_BRIDGE_AUTH_REQUIRED',
        error: '유효한 에이전트 브릿지 인증 토큰이 필요합니다.',
      });
    }

    if (!db || typeof db.prepare !== 'function') {
      return res.status(503).json({
        ok: false,
        code: 'DB_UNAVAILABLE',
        error: '불러오지 못했어요.',
      });
    }

    const statusFilter = String(req.query?.status || 'pending').trim().toLowerCase();
    // One directive by number: the lists stop at the oldest 100.
    const onlyId = Number(req.query?.id || 0);
    let rows = [];
    try {
      const sql =
        Number.isInteger(onlyId) && onlyId > 0
          ? `SELECT m.id, m.room_id, m.sender_id, m.sender_name, m.recipient_id, m.body_ko, m.body_en, m.is_private, m.created_at_ms, m.created_at,
                    r.status AS run_status, r.commit_sha, r.evidence, r.chairman_note, r.processed_at_ms
             FROM dev_hq_ain_talk_messages m
             LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
             WHERE m.sender_kind = 'chairman' AND m.id = ?`
          :
        statusFilter === 'all'
          ? `SELECT m.id, m.room_id, m.sender_id, m.sender_name, m.recipient_id, m.body_ko, m.body_en, m.is_private, m.created_at_ms, m.created_at,
                    r.status AS run_status, r.commit_sha, r.evidence, r.chairman_note, r.processed_at_ms
             FROM dev_hq_ain_talk_messages m
             LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
             WHERE m.sender_kind = 'chairman'
             ORDER BY m.created_at_ms ASC, m.id ASC
             LIMIT 100`
          : `SELECT m.id, m.room_id, m.sender_id, m.sender_name, m.recipient_id, m.body_ko, m.body_en, m.is_private, m.created_at_ms, m.created_at,
                    r.status AS run_status, r.commit_sha, r.evidence, r.chairman_note, r.processed_at_ms
             FROM dev_hq_ain_talk_messages m
             LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
             WHERE m.sender_kind = 'chairman' AND r.message_id IS NULL
             ORDER BY m.created_at_ms ASC, m.id ASC
             LIMIT 100`;
      rows = await (Number.isInteger(onlyId) && onlyId > 0 ? db.prepare(sql).all(onlyId) : db.prepare(sql).all());
    } catch {
      return res.status(503).json({
        ok: false,
        code: 'DB_READ_FAILED',
        error: '불러오지 못했어요.',
      });
    }

    return res.json({
      ok: true,
      count: rows.length,
      directives: rows.map((r) => ({
        id: Number(r.id),
        roomId: r.room_id,
        recipientId: r.recipient_id || null,
        bodyKo: r.body_ko,
        bodyEn: r.body_en,
        isPrivate: Boolean(r.is_private),
        createdAtMs: Number(r.created_at_ms || 0),
        createdAt: r.created_at,
        status: r.run_status || 'pending',
        commitSha: r.commit_sha || '',
        evidence: r.evidence || '',
        chairmanNote: r.chairman_note || '',
      })),
    });
  });

  // Autonomous Agent Bridge: post outcome reply into AIN Talk, verify directives exist, and optionally email Chairman
  router.post('/dev-hq/ain-talk/agent-reply', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    if (!isAgentBridgeAuthorized(req)) {
      return res.status(403).json({
        ok: false,
        code: 'AGENT_BRIDGE_AUTH_REQUIRED',
        error: '유효한 에이전트 브릿지 인증 토큰이 필요합니다.',
      });
    }

    const roomId = String(req.body?.roomId || 'ceo-dm').trim();
    if (!AIN_TALK_ALLOWED_ROOMS.has(roomId)) {
      return res.status(400).json({ ok: false, code: 'INVALID_ROOM_ID', error: '유효하지 않은 대화방입니다.' });
    }
    const rawOutcome = String(req.body?.outcome || '').trim().toLowerCase();
    if (rawOutcome !== 'completed' && rawOutcome !== 'failed') {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_OUTCOME',
        error: "결과(outcome)는 'completed' 또는 'failed'로 보내 주세요.",
      });
    }
    const bodyKo = scrubTelemetryText(req.body?.bodyKo, 1500);
    const bodyEn = scrubTelemetryText(req.body?.bodyEn || bodyKo, 1500);
    if (!bodyKo) {
      return res.status(400).json({ ok: false, code: 'EMPTY_MESSAGE', error: '회신 내용이 비어 있습니다.' });
    }

    const rawIds = Array.isArray(req.body?.directiveMessageIds)
      ? req.body.directiveMessageIds
      : req.body?.directiveMessageId !== undefined && req.body?.directiveMessageId !== null
        ? [req.body.directiveMessageId]
        : [];
    const directiveIds = [];
    for (const v of rawIds) {
      const validType =
        typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v.trim()));
      const n = validType ? Number(v) : Number.NaN;
      if (!Number.isInteger(n) || n <= 0) {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_DIRECTIVE_ID',
          error: '유효한 지시 번호가 아닙니다.',
        });
      }
      if (!directiveIds.includes(n)) directiveIds.push(n);
    }

    if (directiveIds.length === 0) {
      return res.status(400).json({
        ok: false,
        code: 'DIRECTIVE_REQUIRED',
        error: '최소 1개 이상의 유효한 지시 번호가 필요합니다.',
      });
    }

    if (!db || typeof db.prepare !== 'function') {
      return res.status(503).json({
        ok: false,
        code: 'DB_UNAVAILABLE',
        error: '저장소에 연결하지 못했어요.',
      });
    }

    if (directiveIds.length > 0) {
      try {
        const placeholders = directiveIds.map(() => '?').join(',');
        const foundRows = await db
          .prepare(
            `SELECT id FROM dev_hq_ain_talk_messages WHERE sender_kind = 'chairman' AND id IN (${placeholders})`
          )
          .all(...directiveIds);
        const foundSet = new Set(
          (Array.isArray(foundRows) ? foundRows : []).map((r) => Number(r.id))
        );
        const missingDirectiveIds = directiveIds.filter((id) => !foundSet.has(id));
        if (missingDirectiveIds.length > 0) {
          return res.status(404).json({
            ok: false,
            code: 'DIRECTIVE_NOT_FOUND',
            missingDirectiveIds,
            error: '찾을 수 없는 지시 번호입니다. 아무것도 바꾸지 않았어요.',
          });
        }
      } catch {
        return res.status(503).json({
          ok: false,
          code: 'DB_READ_FAILED',
          error: '불러오지 못했어요.',
        });
      }
    }

    const senderId = String(req.body?.senderId || 'exec-ceo').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'exec-ceo';
    const senderName = scrubTelemetryText(req.body?.senderName || 'Anchor', 32) || 'Anchor';
    const senderRoleKo = scrubTelemetryText(req.body?.senderRoleKo || 'CEO', 32) || 'CEO';
    const rawCommitSha = String(req.body?.commitSha || '').trim();
    if (rawCommitSha && !/^[a-fA-F0-9]{7,40}$/.test(rawCommitSha)) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_COMMIT_SHA',
        error: '커밋 SHA는 7~40자리 16진수여야 합니다.',
      });
    }
    const commitSha = rawCommitSha.toLowerCase();
    const hasEvidence = commitSha.length >= 7 && commitSha.length <= 40;
    const storedStatus =
      rawOutcome === 'failed' ? 'failed' : hasEvidence ? 'completed' : 'reported';
    const evidenceSource =
      rawOutcome === 'failed'
        ? hasEvidence
          ? 'self_reported'
          : 'unverified'
        : hasEvidence
          ? 'self_reported'
          : 'unverified';
    const statusLabelKo =
      storedStatus === 'completed'
        ? '자가 보고'
        : storedStatus === 'reported'
          ? '보고됨, 확인 전'
          : '실패 (자가 보고)';
    const statusLabelEn =
      storedStatus === 'completed'
        ? 'Self-reported'
        : storedStatus === 'reported'
          ? 'Reported, not checked'
          : 'Failed (self-reported)';

    // Directive reports are always addressed to Chairman and must never expose internal commits/summaries to Tier-1 (HIGH-1)
    const isPrivate = 1;
    const nowMs = Date.now();

    if (typeof db.transaction !== 'function') {
      return res.status(503).json({
        ok: false,
        code: 'TRANSACTION_UNAVAILABLE',
        error: '트랜잭션을 지원하지 않는 저장소라 회신을 저장하지 않았어요.',
      });
    }

    let inserted;
    try {
      inserted = await db.transaction(async (txDb) => {
        const replyRow = await txDb
          .prepare(
            `INSERT INTO dev_hq_ain_talk_messages
             (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, created_at_ms)
             VALUES (?, ?, ?, ?, 'employee', 'chairman', ?, ?, ?, ?)`
          )
          .run(roomId, senderId, senderName, senderRoleKo, bodyKo, bodyEn, isPrivate, nowMs);

        for (const msgId of directiveIds) {
          await txDb
            .prepare(
              `INSERT INTO dev_hq_ain_talk_directive_runs (message_id, status, summary_ko, commit_sha, evidence, processed_at_ms)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(message_id) DO UPDATE SET
                 status = excluded.status,
                 summary_ko = excluded.summary_ko,
                 commit_sha = excluded.commit_sha,
                 evidence = excluded.evidence,
                 processed_at_ms = excluded.processed_at_ms`
            )
            .run(msgId, storedStatus, bodyKo.slice(0, 300), commitSha, evidenceSource, nowMs);
        }
        return replyRow;
      });
    } catch {
      return res.status(503).json({
        ok: false,
        code: 'DB_SAVE_FAILED',
        error: '회신과 지시 상태를 저장하지 못했어요. 아무것도 바꾸지 않았어요.',
      });
    }

    let emailDispatched = false;
    let emailStatus = 'not_requested';
    let emailError = null;
    if (req.body?.sendEmail === true) {
      try {
        const subjectTitle =
          scrubTelemetryText(req.body?.emailSubject, 120) ||
          `AIN Talk 의장님 지시 보고 (${statusLabelKo})`;
        const summaryLines = [
          `처리 채널: AIN Talk (${roomId})`,
          `보고 상태: ${statusLabelKo} / ${statusLabelEn}`,
          ...(commitSha ? [`커밋(자가 보고): ${commitSha}`] : []),
          ...bodyKo
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 10),
        ];
        const delivery = await dispatchDualChannelReportEmail(
          {
            channel: 'CEO_DIRECT_REPORT',
            headline: subjectTitle,
            summaryLines,
          },
          { env, fetchImpl }
        );
        emailDispatched = Boolean(delivery?.delivered);
        emailStatus = emailDispatched
          ? 'sent'
          : delivery?.reason === 'RESEND_API_KEY_NOT_CONFIGURED'
            ? 'not_configured'
            : 'failed';
        if (!emailDispatched) emailError = delivery?.reason || 'SKIPPED';
      } catch (err) {
        emailStatus = 'failed';
        emailError = err instanceof Error ? err.message : 'EMAIL_DISPATCH_FAILED';
      }
    }

    return res.status(201).json({
      ok: true,
      messageId: Number(inserted?.lastInsertRowid || 0),
      markedDirectiveIds: directiveIds,
      outcome: storedStatus,
      evidenceSource,
      statusLabelKo,
      statusLabelEn,
      emailDispatched,
      emailStatus,
      ...(emailStatus === 'sent'
        ? {
            emailStatusLabelKo: '메일 서비스가 접수함',
            emailStatusLabelEn: 'accepted by the mail service',
          }
        : {}),
      emailError,
    });
  });

  function resolveApprovalSecret(runtimeEnv) {
    const configured = String(
      runtimeEnv.DEV_HQ_APPROVAL_SIGNING_SECRET ||
        runtimeEnv.DEV_HQ_CHAIRMAN_TOKEN ||
        runtimeEnv.CBT_APPROVAL_SECRET ||
        runtimeEnv.SESSION_SECRET ||
        ''
    ).trim();
    if (configured.length >= 24) return configured;
    const nodeEnv = String(runtimeEnv.NODE_ENV || process.env.NODE_ENV || '').trim().toLowerCase();
    const isCloudRun = Boolean(String(runtimeEnv.K_SERVICE || process.env.K_SERVICE || '').trim());
    if (!isCloudRun && (nodeEnv === 'test' || nodeEnv === 'development')) {
      return 'dev-local-ain-talk-approval-secret-do-not-use-in-prod';
    }
    return '';
  }

  function signAinTalkApprovalToken(directiveId, expMs, runtimeEnv) {
    const secret = resolveApprovalSecret(runtimeEnv);
    if (secret.length < 24) return '';
    return crypto
      .createHmac('sha256', secret)
      .update(`ain-talk-approve-v1:${directiveId}:${expMs}`)
      .digest('hex');
  }

  function verifyAinTalkApprovalToken(directiveId, sig, exp, runtimeEnv) {
    const secret = resolveApprovalSecret(runtimeEnv);
    if (secret.length < 24) return false;
    const expMs = Number(exp);
    if (!Number.isFinite(expMs) || expMs < Date.now()) return false;
    const expected = signAinTalkApprovalToken(directiveId, expMs, runtimeEnv);
    if (!expected) return false;
    return verifyConstantTimeToken(String(sig || '').trim(), expected);
  }

  function buildAinTalkApprovalUrl(directiveId, runtimeEnv) {
    const base = String(runtimeEnv.PUBLIC_APP_URL || 'https://ainvtry.com').replace(/\/+$/, '');
    const expMs = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const sig = signAinTalkApprovalToken(directiveId, expMs, runtimeEnv);
    if (!sig) return null;
    return `${base}/api/dev-hq/ain-talk/directives/${directiveId}/approve?sig=${encodeURIComponent(sig)}&exp=${expMs}`;
  }

  function sanitizeDevHqRepoSlug(raw) {
    const trimmed = String(raw || '').trim();
    return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed) && !trimmed.includes('..')
      ? trimmed
      : 'RaymandooMoon/Ainventory';
  }

  function applyStrictDevHqApprovalHeaders(res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
    );
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }

  function isSameOriginApprovalRequest(req, runtimeEnv) {
    const secFetchSite = String(req.headers?.['sec-fetch-site'] || '').trim().toLowerCase();
    if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return false;
    }
    const rawOrigin = String(req.headers?.origin || '').trim();
    const rawReferer = String(req.headers?.referer || '').trim();
    const candidate = rawOrigin || rawReferer;
    if (!candidate) {
      return secFetchSite === 'same-origin';
    }
    try {
      const candidateOrigin = new URL(candidate).origin.toLowerCase();
      const publicUrl = String(runtimeEnv.PUBLIC_APP_URL || 'https://ainvtry.com').trim();
      const publicOrigin = new URL(publicUrl).origin.toLowerCase();
      if (candidateOrigin === publicOrigin) return true;
      const requestHost = String(req.headers?.host || '').trim().toLowerCase();
      if (requestHost) {
        const forwardedProto = String(req.headers?.['x-forwarded-proto'] || '')
          .split(',')[0]
          .trim()
          .toLowerCase();
        const reqProto = forwardedProto === 'https' || req.secure ? 'https' : 'http';
        if (candidateOrigin === `${reqProto}://${requestHost}`) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function escapeHtmlSafe(raw) {
    return String(raw ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function sendAinTalkApprovalEmail({
    directiveId,
    roomId,
    responderName,
    responderRoleKo,
    bodyKo,
    replyKo,
    approvalUrl,
    env: runtimeEnv,
    fetchImpl: customFetch,
  }) {
    const apiKey = String(runtimeEnv.RESEND_API_KEY || '').trim();
    if (!apiKey) return { delivered: false, reason: 'RESEND_API_KEY_NOT_CONFIGURED' };
    const to = resolveChairmanRecipient(runtimeEnv);
    const from = String(runtimeEnv.HQ_REPORT_FROM_EMAIL || 'iNVTRY HQ <hq@ainvtry.com>').trim();
    const subject = `[iNVTRY AIN Talk 승인 요청 #${directiveId}] ${String(bodyKo || '').slice(0, 46)}`;
    const html = `<!doctype html><html lang="ko"><body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;color:#1d1d1f;">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;border:1px solid #e5e5ea;padding:24px;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#6e6e73;">iNVTRY AIN Talk · 1클릭 개발 승인 요청 (#${directiveId})</p>
        <h2 style="margin:0 0 14px;font-size:18px;line-height:1.4;color:#18181b;">의장님 지시 건 개발 실행을 승인하시겠습니까?</h2>
        <div style="background:#f5f5f7;border-radius:12px;padding:14px;margin-bottom:14px;font-size:14px;line-height:1.6;">
          <div style="font-size:11px;font-weight:700;color:#6e6e73;margin-bottom:4px;">대화방: ${escapeHtmlSafe(roomId)}</div>
          <div>${escapeHtmlSafe(bodyKo)}</div>
        </div>
        <div style="background:#fafafa;border-left:3px solid #18181b;padding:10px 12px;margin-bottom:18px;font-size:13px;line-height:1.55;color:#3a3a3c;">
          <strong>${escapeHtmlSafe(responderName)} (${escapeHtmlSafe(responderRoleKo)})</strong>: ${escapeHtmlSafe(replyKo)}
        </div>
        <a href="${escapeHtmlSafe(approvalUrl)}" style="display:inline-block;background:#18181b;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:9999px;">승인 페이지 열기 (1클릭 실행)</a>
        <p style="margin:14px 0 0;font-size:11.5px;color:#86868b;">본 링크는 7일간 유효하며, 확인 페이지에서 버튼을 직접 누르기 전까지 배포가 실행되지 않습니다.</p>
      </div>
    </body></html>`;
    const text = `iNVTRY AIN Talk 승인 요청 (#${directiveId})\n대화방: ${roomId}\n지시: ${bodyKo}\n${responderName}: ${replyKo}\n승인 링크: ${approvalUrl}`;
    try {
      const result = await deliverResendEmail({
        resendApiKey: apiKey,
        fromEmail: from,
        toEmail: to,
        subject,
        html,
        text,
        fetchImpl: customFetch,
      });
      return { delivered: Boolean(result?.sent || result?.ok), reason: result?.reason || null };
    } catch (err) {
      return { delivered: false, reason: err instanceof Error ? err.message : 'RESEND_ERROR' };
    }
  }

  const approvalFormParser = express.urlencoded({ extended: false, limit: '16kb' });

  // Read-only 1-click confirmation page (Gmail prefetcher safe, zero inline <script>)
  router.get('/dev-hq/ain-talk/directives/:id/approve', async (req, res) => {
    applyStrictDevHqApprovalHeaders(res);
    await ensureDevHqTables(db);
    const ip = extractClientIp(req);
    if (db) {
      const [ipRate, globalRate, failLocked, globalFailLocked] = await Promise.all([
        consumeDistributedRateLimit(db, `devhq-approve-get:ip:${ip}`, {
          maxCount: 30,
          windowMs: 10 * 60 * 1000,
        }),
        consumeDistributedRateLimit(db, 'devhq-approve-get:global', {
          maxCount: 120,
          windowMs: 10 * 60 * 1000,
        }),
        isRateBucketExhausted(db, `devhq-approve-fail:${ip}`, 10),
        isRateBucketExhausted(db, 'devhq-approve-fail:global', 50),
      ]);
      if (!ipRate.allowed || !globalRate.allowed || failLocked || globalFailLocked) {
        return res
          .status(429)
          .type('html')
          .send('<!doctype html><html lang="ko"><body style="font-family:sans-serif;padding:32px;"><h2>요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.</h2></body></html>');
      }
    }

    const directiveId = Number(req.params.id);
    const sig = String(req.query?.sig || '').trim();
    const exp = String(req.query?.exp || '').trim();

    if (!Number.isInteger(directiveId) || directiveId <= 0 || !verifyAinTalkApprovalToken(directiveId, sig, exp, env)) {
      if (db) {
        await Promise.all([
          consumeDistributedRateLimit(db, `devhq-approve-fail:${ip}`, {
            maxCount: 10,
            windowMs: 10 * 60 * 1000,
          }),
          consumeDistributedRateLimit(db, 'devhq-approve-fail:global', {
            maxCount: 50,
            windowMs: 10 * 60 * 1000,
          }),
        ]);
      }
      return res
        .status(403)
        .type('html')
        .send('<!doctype html><html lang="ko"><body style="font-family:sans-serif;padding:32px;"><h2>유효하지 않거나 만료된 승인 링크입니다.</h2></body></html>');
    }

    const row = await db
      .prepare('SELECT id, room_id, body_ko, created_at FROM dev_hq_ain_talk_messages WHERE id = ? AND sender_kind = \'chairman\'')
      .get(directiveId);
    if (!row) {
      return res
        .status(404)
        .type('html')
        .send('<!doctype html><html lang="ko"><body style="font-family:sans-serif;padding:32px;"><h2>지시 메시지를 찾을 수 없습니다.</h2></body></html>');
    }

    const actionUrl = `/api/dev-hq/ain-talk/directives/${directiveId}/approve`;
    return res
      .status(200)
      .type('html')
      .send(`<!doctype html><html lang="ko"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>AIN Talk 개발 승인 #${directiveId}</title></head>
      <body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;color:#1d1d1f;">
        <main style="max-width:540px;margin:24px auto;background:#ffffff;border-radius:20px;border:1px solid #e5e5ea;padding:24px;box-shadow:0 12px 32px rgba(0,0,0,0.08);">
          <p style="margin:0 0 6px;font-size:12px;font-weight:700;color:#6e6e73;">iNVTRY · AIN Talk 지시 #${directiveId} (${escapeHtmlSafe(row.room_id)})</p>
          <h1 style="margin:0 0 14px;font-size:20px;color:#18181b;">자율 개발 파이프라인을 승인할까요?</h1>
          <div style="background:#f5f5f7;border-radius:14px;padding:14px;margin-bottom:16px;font-size:14px;line-height:1.6;">${escapeHtmlSafe(row.body_ko)}</div>
          <form method="POST" action="${actionUrl}">
            <input type="hidden" name="sig" value="${escapeHtmlSafe(sig)}"/>
            <input type="hidden" name="exp" value="${escapeHtmlSafe(exp)}"/>
            <label style="display:block;font-size:12px;font-weight:700;margin-bottom:6px;">실행 모드</label>
            <select name="approval_mode" style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid #d1d1d6;margin-bottom:12px;font-size:14px;">
              <option value="auto_deploy">검증 통과 시 자동 배포 (auto_deploy)</option>
              <option value="pr_only">PR만 생성 후 검토 (pr_only)</option>
            </select>
            <label style="display:block;font-size:12px;font-weight:700;margin-bottom:6px;">추가 지시사항 (선택)</label>
            <textarea name="chairman_note" rows="3" placeholder="추가로 강조할 사항이 있으면 적어주세요..." style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #d1d1d6;margin-bottom:16px;font-size:14px;"></textarea>
            <button type="submit" style="width:100%;padding:13px 18px;border:none;border-radius:9999px;background:#18181b;color:#ffffff;font-size:15px;font-weight:700;cursor:pointer;">승인하고 자율 개발 실행</button>
          </form>
        </main>
      </body></html>`);
  });

  function approvalResultHtml(status, directiveId, duplicate) {
    let title = '실행 상태 확인 불가 / Dispatch status unknown';
    let color = '#52525b';
    if (status === 'failed') {
      title = '실행 요청 실패 / Dispatch failed';
      color = '#b91c1c';
    } else if (status === 'approved_pending_token') {
      title = '토큰 대기 중 / Waiting for a dispatch token';
      color = '#92400e';
    } else if (status === 'approved_dispatched') {
      title = '승인 처리 완료 · 실행 요청 전송 / Approved · Dispatch request sent';
      color = '#16a34a';
    } else if (status === 'dispatching') {
      title = '실행 요청 전송 중 / Sending dispatch request';
    } else if (status === 'completed') {
      title = '실행 완료 / Run completed';
      color = '#16a34a';
    }
    const note = duplicate
      ? '추가 실행 요청을 보내지 않았습니다. / No new request was sent.'
      : '승인을 기록했습니다. / Approval recorded.';
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title}</title></head>
        <body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;color:#1d1d1f;">
          <main style="max-width:520px;margin:32px auto;background:#ffffff;border-radius:20px;border:1px solid #e5e5ea;padding:24px;">
            <h1 style="margin:0 0 10px;font-size:20px;color:${color};">${title}</h1>
            <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">#${directiveId} · ${note}</p>
            <a href="https://ainvtry.com/dev-office" style="display:inline-block;padding:10px 18px;border-radius:9999px;background:#18181b;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">사옥으로 돌아가기 / Back to HQ</a>
          </main>
        </body></html>`;
  }

  // POST execution endpoint: verifies HMAC token or Chairman auth, enforces CSRF/rate-limit, claims row atomically, and dispatches GitHub Actions
  router.post('/dev-hq/ain-talk/directives/:id/approve', approvalFormParser, async (req, res) => {
    applyStrictDevHqApprovalHeaders(res);
    await ensureDevHqTables(db);
    const ip = extractClientIp(req);
    if (db) {
      const [ipRate, globalRate, failLocked, globalFailLocked] = await Promise.all([
        consumeDistributedRateLimit(db, `devhq-approve-post:ip:${ip}`, {
          maxCount: 20,
          windowMs: 10 * 60 * 1000,
        }),
        consumeDistributedRateLimit(db, 'devhq-approve-post:global', {
          maxCount: 60,
          windowMs: 10 * 60 * 1000,
        }),
        isRateBucketExhausted(db, `devhq-approve-fail:${ip}`, 10),
        isRateBucketExhausted(db, 'devhq-approve-fail:global', 50),
      ]);
      if (!ipRate.allowed || !globalRate.allowed || failLocked || globalFailLocked) {
        return res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        });
      }
    }

    const directiveId = Number(req.params.id);
    const sig = String(req.body?.sig || req.query?.sig || '').trim();
    const exp = String(req.body?.exp || req.query?.exp || '').trim();
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });

    const viaEmailLink =
      Number.isInteger(directiveId) &&
      directiveId > 0 &&
      verifyAinTalkApprovalToken(directiveId, sig, exp, env);
    const authorized = viaEmailLink || access.authenticated;

    if (!authorized) {
      if (db) {
        await Promise.all([
          consumeDistributedRateLimit(db, `devhq-approve-fail:${ip}`, {
            maxCount: 10,
            windowMs: 10 * 60 * 1000,
          }),
          consumeDistributedRateLimit(db, 'devhq-approve-fail:global', {
            maxCount: 50,
            windowMs: 10 * 60 * 1000,
          }),
        ]);
      }
      return res.status(403).json({
        ok: false,
        code: 'APPROVAL_AUTH_REQUIRED',
        error: '유효한 승인 서명 또는 의장 인증이 필요합니다.',
      });
    }

    if (!Number.isInteger(directiveId) || directiveId <= 0) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_DIRECTIVE_ID',
        error: '유효한 지시 번호가 아닙니다.',
      });
    }

    // CSRF protection for cookie-authenticated inline approvals (H-4, LOW-1)
    if (!viaEmailLink && access.via !== 'chairman_token') {
      if (!req.is('application/json') || !isSameOriginApprovalRequest(req, env)) {
        return res.status(403).json({
          ok: false,
          code: 'CSRF_CHECK_FAILED',
          error: '보안 검증에 실패했습니다. 동일 출처 JSON 요청만 허용됩니다.',
        });
      }
    }

    const row = await db
      .prepare('SELECT id, room_id, body_ko, is_private FROM dev_hq_ain_talk_messages WHERE id = ? AND sender_kind = \'chairman\'')
      .get(directiveId);
    if (!row) {
      return res.status(404).json({ ok: false, code: 'DIRECTIVE_NOT_FOUND', error: '지시 메시지를 찾을 수 없습니다.' });
    }

    const approvalMode = String(req.body?.approval_mode || req.body?.approvalMode || 'auto_deploy').trim() === 'pr_only' ? 'pr_only' : 'auto_deploy';
    const chairmanNote = scrubTelemetryText(req.body?.chairman_note ?? req.body?.chairmanNote, 500)
      .replace(/[`$"\\;|&<>]/g, '')
      .trim();
    const forceRetry = req.body?.forceRetry === true && access.authenticated;
    const nowMs = Date.now();
    const sourceLabelKo = viaEmailLink && !access.authenticated ? '이메일' : 'AIN Talk';

    // Atomic DB claim BEFORE external GitHub Actions dispatch to eliminate TOCTOU race (H-2)
    let claimed = false;
    if (forceRetry) {
      await db
        .prepare(
          `INSERT INTO dev_hq_ain_talk_directive_runs (message_id, status, summary_ko, commit_sha, chairman_note, processed_at_ms)
           VALUES (?, 'dispatching', ?, '', ?, ?)
           ON CONFLICT(message_id) DO UPDATE SET
             status = 'dispatching',
             summary_ko = excluded.summary_ko,
             chairman_note = excluded.chairman_note,
             processed_at_ms = excluded.processed_at_ms`
        )
        .run(directiveId, `의장님 ${sourceLabelKo} 승인 실행 중 (${approvalMode})`, chairmanNote, nowMs);
      claimed = true;
    } else {
      const insertClaim = await db
        .prepare(
          `INSERT INTO dev_hq_ain_talk_directive_runs (message_id, status, summary_ko, commit_sha, chairman_note, processed_at_ms)
           VALUES (?, 'dispatching', ?, '', ?, ?)
           ON CONFLICT(message_id) DO NOTHING`
        )
        .run(directiveId, `의장님 ${sourceLabelKo} 승인 실행 중 (${approvalMode})`, chairmanNote, nowMs);
      if (Number(insertClaim?.changes || 0) > 0) {
        claimed = true;
      } else {
        const retryClaim = await db
          .prepare(
            `UPDATE dev_hq_ain_talk_directive_runs
             SET status = 'dispatching', summary_ko = ?, chairman_note = ?, processed_at_ms = ?
             WHERE message_id = ? AND status IN ('failed', 'approved_pending_token')`
          )
          .run(`의장님 ${sourceLabelKo} 재시도 실행 중 (${approvalMode})`, chairmanNote, nowMs, directiveId);
        claimed = Number(retryClaim?.changes || 0) > 0;
      }
    }

    if (!claimed) {
      const existingRun = await db
        .prepare('SELECT status FROM dev_hq_ain_talk_directive_runs WHERE message_id = ?')
        .get(directiveId);
      if (req.accepts('html') && !req.is('application/json')) {
        return res
          .status(200)
          .type('html')
          .send(approvalResultHtml(existingRun?.status, directiveId, true));
      }
      return res.status(200).json({
        ok: true,
        directiveId,
        approvalMode,
        alreadyApproved: true,
        status: existingRun?.status || 'unknown',
        workflowDispatched: false,
        dispatchReason: 'ALREADY_APPROVED',
      });
    }

    const dispatchToken = String(env.GITHUB_ACTIONS_DISPATCH_TOKEN || env.GITHUB_TOKEN || '').trim();
    const repoSlug = sanitizeDevHqRepoSlug(env.GITHUB_REPOSITORY);
    let workflowDispatched = false;
    let dispatchReason = null;

    if (dispatchToken) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), 12_000);
      try {
        const ghRes = await fetchImpl(
          `https://api.github.com/repos/${repoSlug}/actions/workflows/ain-talk-approved-dev-deploy.yml/dispatches`,
          {
            method: 'POST',
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${dispatchToken}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'X-GitHub-Api-Version': '2022-11-28',
              'User-Agent': 'iNVTRY-AIN-Talk-Approval/1.0',
            },
            body: JSON.stringify({
              ref: 'main',
              // Runs of a public repository show their inputs. The runner reads the note from the agent inbox.
              inputs: {
                directive_id: String(directiveId),
                approval_mode: approvalMode,
              },
            }),
          }
        );
        workflowDispatched = ghRes.ok || ghRes.status === 204;
        if (!workflowDispatched) dispatchReason = `HTTP_${ghRes.status}`;
      } catch (err) {
        dispatchReason = err?.name === 'AbortError' ? 'DISPATCH_TIMEOUT' : 'DISPATCH_ERROR';
      } finally {
        clearTimeout(timeoutHandle);
      }
    } else {
      dispatchReason = 'MISSING_GITHUB_DISPATCH_TOKEN';
    }

    const finalRunStatus = workflowDispatched
      ? 'approved_dispatched'
      : dispatchReason === 'MISSING_GITHUB_DISPATCH_TOKEN'
        ? 'approved_pending_token'
        : 'failed';
    const summaryText = workflowDispatched
      ? `의장님 ${sourceLabelKo} 승인 완료 (${approvalMode})`
      : dispatchReason === 'MISSING_GITHUB_DISPATCH_TOKEN'
        ? `의장님 ${sourceLabelKo} 승인 기록됨 — 배포 토큰 대기 (${approvalMode})`
        : `의장님 ${sourceLabelKo} 승인 호출 실패 — 재시도 가능 (${dispatchReason})`;

    await db
      .prepare(
        `UPDATE dev_hq_ain_talk_directive_runs
         SET status = ?, summary_ko = ?, processed_at_ms = ?
         WHERE message_id = ?`
      )
      .run(finalRunStatus, summaryText, nowMs, directiveId);

    const statusKo = workflowDispatched
      ? `의장님 ${sourceLabelKo} 승인 확인(#${directiveId} · ${approvalMode}) — 실행 요청을 보냈습니다.`
      : dispatchReason === 'MISSING_GITHUB_DISPATCH_TOKEN'
        ? `의장님 ${sourceLabelKo} 승인을 기록했습니다(#${directiveId} · ${approvalMode}) — 실행 요청에 필요한 토큰을 기다리고 있습니다.`
        : `의장님 ${sourceLabelKo} 승인 후 자동 호출에 실패했습니다(#${directiveId} · ${dispatchReason}) — 재시도할 수 있습니다.`;
    const sourceLabelEn = sourceLabelKo === '이메일' ? 'email' : 'AIN Talk';
    const statusEn = workflowDispatched
      ? `Chairman approval confirmed via ${sourceLabelEn} (#${directiveId} · ${approvalMode}) — dispatch request sent.`
      : dispatchReason === 'MISSING_GITHUB_DISPATCH_TOKEN'
        ? `Chairman approval saved via ${sourceLabelEn} (#${directiveId} · ${approvalMode}) — awaiting dispatch token.`
        : `Dispatch failed after Chairman approval (#${directiveId} · ${dispatchReason}) — retry available.`;

    // Always persist approval confirmation privately (is_private = 1) so directive IDs/modes never leak to Tier-1 (H-1)
    await db
      .prepare(
        `INSERT INTO dev_hq_ain_talk_messages
         (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, created_at_ms)
         VALUES (?, 'exec-ceo', 'Anchor', 'CEO', 'employee', 'chairman', ?, ?, 1, ?)`
      )
      .run(row.room_id, statusKo, statusEn, nowMs);

    if (req.accepts('html') && !req.is('application/json')) {
      return res
        .status(200)
        .type('html')
        .send(approvalResultHtml(finalRunStatus, directiveId, false));
    }

    return res.status(200).json({
      ok: true,
      directiveId,
      approvalMode,
      status: finalRunStatus,
      workflowDispatched,
      dispatchReason,
    });
  });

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
    let openPrsTotal = null;
    let openPrsTruncated = false;
    let recentCommits = [];
    const sourceStatus = {
      runs: isTestEnv ? 'skipped' : 'error',
      prs: isTestEnv ? 'skipped' : 'error',
      commits: isTestEnv ? 'skipped' : 'error',
    };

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
      const fetchJsonWithMetaSafe = async (url) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        try {
          const r = await fetchImpl(url, { headers: ghHeaders, signal: controller.signal });
          if (!r.ok) return null;
          return {
            data: await r.json(),
            link: String(r?.headers?.get?.('link') || ''),
          };
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      const [runsJson, prsRes, commitsJson] = await Promise.all([
        fetchJsonSafe(`https://api.github.com/repos/${repoSlug}/actions/runs?per_page=8`),
        fetchJsonWithMetaSafe(`https://api.github.com/repos/${repoSlug}/pulls?state=open&per_page=100`),
        fetchJsonSafe(`https://api.github.com/repos/${repoSlug}/commits?sha=main&per_page=6`),
      ]);

      if (Array.isArray(runsJson?.workflow_runs)) {
        sourceStatus.runs = 'ok';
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
      if (Array.isArray(prsRes?.data)) {
        sourceStatus.prs = 'ok';
        openPrsTotal = prsRes.data.length;
        openPrsTruncated =
          prsRes.data.length >= 100 || /<[^>]+>;\s*rel="?next"?(?:\s|,|$)/i.test(prsRes.link);
        openPrs = prsRes.data.slice(0, 6).map((p) => ({
          number: Number(p.number),
          title: String(p.title || ''),
          url: String(p.html_url || ''),
          updatedAt: String(p.updated_at || ''),
        }));
      }
      if (Array.isArray(commitsJson)) {
        sourceStatus.commits = 'ok';
        recentCommits = commitsJson.slice(0, 6).map((c) => ({
          sha: String(c.sha || ''),
          message: String(c.commit?.message || '').split('\n')[0].slice(0, 100),
          author: String(c.commit?.author?.name || ''),
          url: String(c.html_url || ''),
          date: String(c.commit?.author?.date || ''),
        }));
      }
    }

    if (!db || typeof db.prepare !== 'function') {
      return res.status(503).json({
        ok: false,
        code: 'DB_UNAVAILABLE',
        error: '불러오지 못했어요.',
      });
    }

    let directives = [];
    let pendingCount = 0;
    let totalDirectives = 0;
    let directivesTruncated = false;
    try {
      const [rows, countRow] = await Promise.all([
        db
          .prepare(
            `SELECT m.id, m.room_id, m.body_ko, m.created_at, r.status AS run_status, r.commit_sha, r.evidence
             FROM dev_hq_ain_talk_messages m
             LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
             WHERE m.sender_kind = 'chairman'
             ORDER BY m.created_at_ms DESC, m.id DESC
             LIMIT 20`
          )
          .all(),
        db
          .prepare(
            `SELECT COUNT(*) AS total_count,
                    COALESCE(SUM(CASE WHEN r.status IS NULL OR r.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count
             FROM dev_hq_ain_talk_messages m
             LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
             WHERE m.sender_kind = 'chairman'`
          )
          .get(),
      ]);
      if (!countRow) {
        throw new Error('COUNT_ROW_MISSING');
      }
      totalDirectives = Number(countRow.total_count || 0);
      pendingCount = Number(countRow.pending_count || 0);
      if (access.authenticated) {
        directives = rows.map((r) => ({
          id: Number(r.id),
          roomId: String(r.room_id || 'ceo-dm'),
          bodyKo: String(r.body_ko || ''),
          status: String(r.run_status || 'pending'),
          commitSha: String(r.commit_sha || ''),
          evidence: String(r.evidence || ''),
          createdAt: String(r.created_at || ''),
        }));
        directivesTruncated = totalDirectives > directives.length;
      }
    } catch {
      return res.status(503).json({
        ok: false,
        code: 'DB_READ_FAILED',
        error: '불러오지 못했어요.',
      });
    }

    return res.json({
      ok: true,
      chairmanAuthenticated: Boolean(access.authenticated),
      polledAt: new Date().toISOString(),
      sourceStatus,
      summary: {
        pendingDirectives: pendingCount,
        totalDirectives: access.authenticated ? totalDirectives : null,
        directivesTruncated: access.authenticated ? directivesTruncated : false,
        runningWorkflows:
          sourceStatus.runs === 'ok'
            ? workflowRuns.filter((r) => classifyWorkflowRun(r) === 'running').length
            : null,
        failedWorkflows:
          sourceStatus.runs === 'ok'
            ? workflowRuns.filter((r) => classifyWorkflowRun(r) === 'failed').length
            : null,
        openPrs: sourceStatus.prs === 'ok' ? openPrsTotal : null,
        openPrsTruncated: sourceStatus.prs === 'ok' ? openPrsTruncated : false,
        openPrsLabelKo:
          sourceStatus.prs === 'ok'
            ? openPrsTruncated
              ? `${openPrsTotal}개 이상`
              : String(openPrsTotal)
            : null,
        openPrsLabelEn:
          sourceStatus.prs === 'ok'
            ? openPrsTruncated
              ? `${openPrsTotal} or more`
              : String(openPrsTotal)
            : null,
        runsSampleSize: sourceStatus.runs === 'ok' ? workflowRuns.length : null,
      },
      workflowRuns,
      openPrs,
      recentCommits,
      directives,
    });
  });
}
