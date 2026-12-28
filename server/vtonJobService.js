/**
 * server/vtonJobService.js
 * ---------------------------------------------------------------------------
 * Asynchronous VTON synthesis job queue with DB-backed status persistence,
 * live SSE progress streaming, and automatic AI quota refund on job failure.
 */

import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY,
  isPreCallVtonRefusalReason,
  refundAiQuotaUnit,
} from './aiQuotaService.js';
import { isAiConsentRequiredError } from './aiProcessingConsent.js';
import {
  buildUnusablePictureFallback,
  inspectUsablePicture,
  stripUnusableBasePicture,
} from './vtonQcMiddleware.js';

const initializedDbs = new WeakSet();
const jobBus = new EventEmitter();
jobBus.setMaxListeners(128);

// 이 시각 이후에 생성된 완료 피팅 작업만 결과 이미지 정리 대상이 된다.
export const VTON_RESULT_RETENTION_START = '2026-12-25T00:00:00Z';
export const VTON_RESULT_RETENTION_MS = 24 * 60 * 60 * 1000;
export const VTON_RESULT_EXPIRED_REASON = 'vton_result_expired';

const IMAGE_RESULT_FIELDS = new Set([
  'compositeImageUrl',
  'baseModelImageUrl',
  'imageUrl',
  'afterImageUrl',
  'sheetImageUrl',
  'panelImages',
  'angleSlices',
  'frontCutoutDataUrl',
]);

function isMissingTableError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === '42P01' || /no such table/i.test(msg);
}

function parseUtcTimestampMs(raw) {
  if (typeof raw !== 'string') return Number.NaN;
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  // SQLite·Postgres 기본 UTC 형식(공백 구분)을 ISO UTC 문자열로 맞춘다.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  return Date.parse(normalized);
}

function isImageDataUrl(value) {
  return typeof value === 'string' && /^data:image\//i.test(value.trim());
}

// 결과 객체에서 이미지 필드와 data:image 문자열만 재귀적으로 비운다.
function emptyImageValues(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) {
    return { value, changed: false };
  }
  if (typeof value === 'string') {
    if (isImageDataUrl(value)) {
      return { value: null, changed: true };
    }
    return { value, changed: false };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const res = emptyImageValues(item, depth + 1);
      if (res.changed) changed = true;
      return res.value;
    });
    return { value: changed ? next : value, changed };
  }
  if (typeof value === 'object') {
    let changed = false;
    /** @type {Record<string, unknown>} */
    const next = {};
    for (const [key, child] of Object.entries(value)) {
      if (IMAGE_RESULT_FIELDS.has(key)) {
        if (child !== null && child !== undefined) {
          next[key] = null;
          changed = true;
        } else {
          next[key] = child;
        }
        continue;
      }
      const res = emptyImageValues(child, depth + 1);
      if (res.changed) changed = true;
      next[key] = res.value;
    }
    return { value: changed ? next : value, changed };
  }
  return { value, changed: false };
}

// 만료된 작업 결과에서 이미지만 비우고 클라이언트가 처리하는 폴백 형식으로 만든다.
export function buildExpiredResultJson(rawResultJson, nowIso) {
  if (typeof rawResultJson !== 'string' || !rawResultJson.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawResultJson);
  } catch {
    if (!/data:image\//i.test(rawResultJson)) return null;
    return JSON.stringify({
      ok: false,
      compositeImageUrl: null,
      baseModelImageUrl: null,
      geminiUsed: false,
      fallbackReason: VTON_RESULT_EXPIRED_REASON,
      resultExpired: true,
      expiredAt: nowIso,
    });
  }

  const { value: stripped, changed } = emptyImageValues(parsed);
  if (!changed) return null;

  if (!stripped || typeof stripped !== 'object' || Array.isArray(stripped)) {
    return JSON.stringify({
      ok: false,
      compositeImageUrl: null,
      baseModelImageUrl: null,
      geminiUsed: false,
      fallbackReason: VTON_RESULT_EXPIRED_REASON,
      resultExpired: true,
      expiredAt: nowIso,
    });
  }

  const strippedObj = /** @type {Record<string, unknown>} */ (stripped);
  const existingReason =
    typeof strippedObj.fallbackReason === 'string' && strippedObj.fallbackReason.trim()
      ? strippedObj.fallbackReason
      : VTON_RESULT_EXPIRED_REASON;

  return JSON.stringify({
    ...strippedObj,
    compositeImageUrl: null,
    geminiUsed: false,
    fallbackReason: existingReason,
    resultExpired: true,
    expiredAt: nowIso,
  });
}

function serializeGarmentIds(garmentIds) {
  if (!Array.isArray(garmentIds) || garmentIds.length === 0) return null;
  const ids = [
    ...new Set(
      garmentIds.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)
    ),
  ];
  return ids.length > 0 ? JSON.stringify(ids) : null;
}

export async function ensureVtonJobsTable(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS vton_jobs (
      id TEXT PRIMARY KEY,
      user_id INTEGER,
      status TEXT NOT NULL DEFAULT 'queued',
      progress_pct INTEGER NOT NULL DEFAULT 0,
      stage_label TEXT,
      payload_hash TEXT,
      garment_ids TEXT DEFAULT NULL,
      result_json TEXT,
      error_message TEXT,
      quota_units INTEGER NOT NULL DEFAULT 0,
      quota_refunded INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  try {
    await db.exec(`ALTER TABLE vton_jobs ADD COLUMN garment_ids TEXT DEFAULT NULL`);
  } catch {
    // Column already exists on migrated SQLite/PostgreSQL databases
  }

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_vton_jobs_user_created
      ON vton_jobs (user_id, created_at)
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_vton_jobs_status_created
      ON vton_jobs (status, created_at)
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureVtonJobsTable(db);
}

function serializeJobRow(row) {
  if (!row) return null;
  let result = null;
  if (typeof row.result_json === 'string' && row.result_json.trim()) {
    try {
      result = JSON.parse(row.result_json);
    } catch {
      result = null;
    }
  }
  const quotaUnits = Math.max(0, Number(row.quota_units) || 0);
  const resultQuotaCharged =
    result && typeof result.quotaCharged === 'boolean' ? result.quotaCharged : undefined;
  return {
    id: String(row.id),
    userId: row.user_id !== null && row.user_id !== undefined ? Number(row.user_id) : null,
    status: String(row.status || 'queued'),
    progressPct: Math.max(0, Math.min(100, Number(row.progress_pct) || 0)),
    stageLabel: row.stage_label || '',
    payloadHash: row.payload_hash || null,
    result,
    errorMessage: row.error_message || null,
    quotaUnits,
    quotaCharged: resultQuotaCharged !== undefined ? resultQuotaCharged : quotaUnits > 0,
    quotaRefunded: Boolean(Number(row.quota_refunded)),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function computePayloadHash(params) {
  try {
    const digestInput = JSON.stringify({
      userId: params?.userId ?? null,
      viewAngleDeg: params?.viewAngleDeg ?? 0,
      turnaroundSheet: Boolean(params?.turnaroundSheet),
      styleMode: params?.styleMode ?? null,
      itemIds: params?.itemIds ?? null,
      avatarConfigHash: params?.avatarConfigHash ?? null,
    });
    return crypto.createHash('sha256').update(digestInput).digest('hex').slice(0, 24);
  } catch {
    return null;
  }
}

export async function getVtonJobById(db, jobId) {
  await ensureLazy(db);
  const cleanId = String(jobId || '').trim();
  if (!cleanId) return null;
  const row = await db.prepare('SELECT * FROM vton_jobs WHERE id = ?').get(cleanId);
  return serializeJobRow(row);
}

export async function getVtonJobGarmentIds(db, jobId) {
  await ensureLazy(db);
  const cleanId = String(jobId || '').trim();
  if (!cleanId) return [];
  const row = await db.prepare('SELECT garment_ids FROM vton_jobs WHERE id = ?').get(cleanId);
  if (!row || typeof row.garment_ids !== 'string' || !row.garment_ids.trim()) return [];
  try {
    const parsed = JSON.parse(row.garment_ids);
    if (!Array.isArray(parsed)) return [];
    return [
      ...new Set(
        parsed.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)
      ),
    ];
  } catch {
    return [];
  }
}

export function vtonAskJobId(askId) {
  return `ask-${String(askId || '').toLowerCase()}`;
}

/**
 * Claims a single vton_jobs row for a direct /synthesize askId.
 * Returns true only when this call inserted the row.
 * @param {any} db
 * @param {{ askId: string, userId: any, params?: Record<string, any>, garmentIds?: Array<number | string> | null }} ask
 */
export async function claimVtonAsk(db, { askId, userId, params = {}, garmentIds = null }) {
  await ensureLazy(db);
  const jobId = vtonAskJobId(askId);
  const nowIso = new Date().toISOString();
  const payloadHash = computePayloadHash(params);
  const garmentIdsJson = serializeGarmentIds(garmentIds);
  const uid = Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;

  const res = await db
    .prepare(
      `INSERT INTO vton_jobs (id, user_id, status, progress_pct, stage_label, payload_hash, garment_ids, quota_units, quota_refunded, created_at, updated_at)
       VALUES (?, ?, 'running', 35, ?, ?, ?, 1, 0, ?, ?)
       ON CONFLICT (id) DO NOTHING`
    )
    .run(
      jobId,
      uid,
      '착장 이미지와 체형 비율을 맞추는 중이에요',
      payloadHash,
      garmentIdsJson,
      nowIso,
      nowIso
    );
  return Number(res?.changes || 0) > 0;
}

/**
 * Deletes the member's claimed askId row only while it is still running.
 */
export async function releaseVtonAsk(db, askId, userId) {
  await ensureLazy(db);
  const jobId = vtonAskJobId(askId);
  const uid = Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;
  if (uid === null) return false;

  const res = await db
    .prepare(
      `DELETE FROM vton_jobs
       WHERE id = ?
         AND user_id = ?
         AND status = 'running'`
    )
    .run(jobId, uid);
  return Number(res?.changes || 0) > 0;
}

/**
 * Conditionally finishes a member's running askId row in one UPDATE without SELECT.
 * Returns true only when a row changed.
 * @param {any} db
 * @param {{ askId: string, userId: any, status: string, progressPct?: number, stageLabel?: string, result?: any, errorMessage?: string | null, quotaRefunded?: boolean }} ask
 */
export async function finishVtonAsk(
  db,
  {
    askId,
    userId,
    status,
    progressPct = 100,
    stageLabel = '',
    result = null,
    errorMessage = null,
    quotaRefunded = false,
  }
) {
  await ensureLazy(db);
  const jobId = vtonAskJobId(askId);
  const uid = Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;
  if (uid === null) return false;

  const nowIso = new Date().toISOString();
  const nextStatus = String(status || 'failed');
  const nextProgress = Math.max(0, Math.min(100, Math.round(Number(progressPct) || 0)));
  const nextStage = String(stageLabel || '');
  const nextResultJson = result ? JSON.stringify(result) : null;
  const nextError = errorMessage ? String(errorMessage).slice(0, 500) : null;
  const nextRefunded = quotaRefunded ? 1 : 0;

  const res = await db
    .prepare(
      `UPDATE vton_jobs
       SET status = ?,
           progress_pct = ?,
           stage_label = ?,
           result_json = ?,
           error_message = ?,
           quota_refunded = ?,
           updated_at = ?
       WHERE id = ?
         AND user_id = ?
         AND status = 'running'`
    )
    .run(
      nextStatus,
      nextProgress,
      nextStage,
      nextResultJson,
      nextError,
      nextRefunded,
      nowIso,
      jobId,
      uid
    );

  const changed = Number(res?.changes || 0) > 0;
  if (changed) {
    jobBus.emit(`job:${jobId}`, {
      id: jobId,
      userId: uid,
      status: nextStatus,
      progressPct: nextProgress,
      stageLabel: nextStage,
      result: result || null,
      errorMessage: nextError,
      quotaUnits: 1,
      quotaCharged:
        result && typeof result.quotaCharged === 'boolean' ? result.quotaCharged : true,
      quotaRefunded: Boolean(nextRefunded),
      updatedAt: nowIso,
    });
  }
  return changed;
}

/**
 * @param {any} db
 * @param {string} jobId
 * @param {{ status?: string, progressPct?: number, stageLabel?: string, result?: any, errorMessage?: string | null, quotaRefunded?: boolean }} patch
 */
export async function updateVtonJobState(
  db,
  jobId,
  { status, progressPct, stageLabel, result, errorMessage, quotaRefunded }
) {
  await ensureLazy(db);
  const nowIso = new Date().toISOString();
  const existing = await getVtonJobById(db, jobId);
  if (!existing) return null;

  const nextStatus = status ?? existing.status;
  const nextProgress =
    progressPct !== undefined ? Math.max(0, Math.min(100, Math.round(Number(progressPct) || 0))) : existing.progressPct;
  const nextStage = stageLabel !== undefined ? String(stageLabel || '') : existing.stageLabel;
  const nextResultJson =
    result !== undefined ? (result ? JSON.stringify(result) : null) : existing.result ? JSON.stringify(existing.result) : null;
  const nextError = errorMessage !== undefined ? (errorMessage ? String(errorMessage).slice(0, 500) : null) : existing.errorMessage;
  const nextRefunded = quotaRefunded !== undefined ? (quotaRefunded ? 1 : 0) : existing.quotaRefunded ? 1 : 0;

  await db
    .prepare(
      `UPDATE vton_jobs
       SET status = ?,
           progress_pct = ?,
           stage_label = ?,
           result_json = ?,
           error_message = ?,
           quota_refunded = ?,
           updated_at = ?
       WHERE id = ?`
    )
    .run(nextStatus, nextProgress, nextStage, nextResultJson, nextError, nextRefunded, nowIso, jobId);

  const updated = await getVtonJobById(db, jobId);
  if (updated) {
    jobBus.emit(`job:${jobId}`, updated);
  }
  return updated;
}

export function subscribeVtonJobUpdates(jobId, listener) {
  const channel = `job:${jobId}`;
  jobBus.on(channel, listener);
  return () => {
    jobBus.off(channel, listener);
  };
}

/**
 * Returns true when a VTON synthesis result fell back without a usable picture
 * (`flatlay-fallback`, Gemini not used, or empty `compositeImageUrl`).
 * @param {any} result
 * @returns {boolean}
 */
export function isNoPictureVtonResult(result) {
  if (!result || typeof result !== 'object') return true;
  const composite =
    typeof result.compositeImageUrl === 'string' ? result.compositeImageUrl.trim() : '';
  return !result.geminiUsed || result.provider === 'flatlay-fallback' || !composite;
}

/**
 * Tracks whether a VTON request has already invoked an external AI provider.
 * Shared across `/synthesize` and `/jobs` so refund-cap rules stay in one place.
 */
export function createVtonProviderCallTracker() {
  let called = false;
  return {
    markCalled() {
      called = true;
    },
    wasCalled() {
      return called;
    },
  };
}

/**
 * Resolves quota refund reason and cap exemption for a consent withdrawal.
 * Only withdrawals before the first provider call stay outside the daily cap.
 * @param {boolean} providerCalled
 */
export function resolveConsentWithdrawalRefund(providerCalled) {
  if (providerCalled) {
    return { reason: 'ai_consent_withdrawn_after_call', exemptFromRefundCap: false };
  }
  return { reason: 'ai_consent_withdrawn', exemptFromRefundCap: true };
}

/**
 * Enqueues a non-blocking VTON synthesis job and executes `executor` in the
 * background. On failure or no-picture `flatlay-fallback` completion, refunds
 * consumed AI quota units exactly once so unusable runs never burn the user's
 * allowance.
 * @param {any} db
 * @param {{ userId?: number | string | null, params?: Record<string, any>, garmentIds?: Array<number | string> | null, quotaUnits?: number, quotaUserId?: number | string | null, quotaTier?: string | null, quotaRequestId?: string | null, providerCallTracker?: any, executor: (...args: any[]) => Promise<any> }} options
 */
export async function enqueueVtonJob(
  db,
  {
    userId = null,
    params = {},
    garmentIds = null,
    quotaUnits = 0,
    quotaUserId = null,
    quotaTier = null,
    quotaRequestId = null,
    providerCallTracker = null,
    executor,
  }
) {
  await ensureLazy(db);
  if (typeof executor !== 'function') {
    throw new TypeError('enqueueVtonJob requires an executor function');
  }

  const jobId = `vton_${crypto.randomBytes(10).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const payloadHash = computePayloadHash(params);
  const garmentIdsJson = serializeGarmentIds(garmentIds);
  const uid = Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;
  const cleanQuotaUnits = Math.max(0, Math.floor(Number(quotaUnits) || 0));
  // Key the quota was consumed under (onboarding demo accounts share one pool); defaults to the user.
  const refundSubject = quotaUserId !== null && quotaUserId !== undefined && String(quotaUserId).trim() ? quotaUserId : uid;

  await db
    .prepare(
      `INSERT INTO vton_jobs (id, user_id, status, progress_pct, stage_label, payload_hash, garment_ids, quota_units, quota_refunded, created_at, updated_at)
       VALUES (?, ?, 'queued', 10, ?, ?, ?, ?, 0, ?, ?)`
    )
    .run(
      jobId,
      uid,
      '피팅 작업 대기열에 등록했어요',
      payloadHash,
      garmentIdsJson,
      cleanQuotaUnits,
      nowIso,
      nowIso
    );

  const initialJob = await getVtonJobById(db, jobId);

  // Fire-and-forget asynchronous runner
  setImmediate(async () => {
    let refundAttempted = false;
    let quotaRefunded = false;
    let quotaRefundSkippedReason = null;
    const refundJobQuotaOnce = async (reason, { exemptFromRefundCap = false } = {}) => {
      if (refundAttempted) return quotaRefunded;
      refundAttempted = true;
      if (refundSubject && cleanQuotaUnits > 0) {
        try {
          const isExempt = exemptFromRefundCap || isPreCallVtonRefusalReason(reason);
          const refundRes = await refundAiQuotaUnit(db, {
            userId: refundSubject,
            feature: 'vton_synthesize',
            units: cleanQuotaUnits,
            subscriptionTier: quotaTier || null,
            requestId: quotaRequestId || null,
            reason,
            meta: { jobId },
            countsTowardRefundCap: !isExempt,
            ...(isExempt ? {} : { maxRefundsPerDay: MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY }),
          });
          quotaRefunded = Boolean(refundRes?.refunded);
          quotaRefundSkippedReason = refundRes?.skippedReason || null;
        } catch {
          quotaRefunded = false;
          quotaRefundSkippedReason = 'refund_error';
        }
      }
      return quotaRefunded;
    };

    try {
      await updateVtonJobState(db, jobId, {
        status: 'running',
        progressPct: 35,
        stageLabel: '착장 이미지와 체형 비율을 맞추는 중이에요',
      });

      const result = await executor(async (progressPct, stageLabel) => {
        await updateVtonJobState(db, jobId, {
          status: 'running',
          progressPct,
          stageLabel,
        });
      });

      if (!result || result.ok === false) {
        throw new Error(String(result?.error || '가상 피팅 이미지를 생성하지 못했어요.'));
      }

      let checkedResult = result;
      if (!isNoPictureVtonResult(checkedResult)) {
        const pictureCheck = inspectUsablePicture(checkedResult);
        if (!pictureCheck.ok) {
          checkedResult = buildUnusablePictureFallback(checkedResult, pictureCheck.reason);
        } else {
          checkedResult = stripUnusableBasePicture(checkedResult).result;
        }
      }

      const noPictureFallback = isNoPictureVtonResult(checkedResult);
      let refunded = false;
      if (noPictureFallback) {
        refunded = await refundJobQuotaOnce(
          String(
            checkedResult.fallbackReason || checkedResult.qcStatus || 'vton_flatlay_fallback'
          ).slice(0, 120)
        );
      }

      const finalQuotaCharged =
        typeof checkedResult.quotaCharged === 'boolean'
          ? checkedResult.quotaCharged
          : cleanQuotaUnits > 0;
      const finalResult = noPictureFallback
        ? {
            ...checkedResult,
            quotaCharged: finalQuotaCharged,
            quotaRefunded: refunded,
            ...(quotaRefundSkippedReason ? { quotaRefundSkippedReason } : {}),
          }
        : checkedResult;
      // Preserve refund outcome already applied on a late cache hit.
      const effectiveQuotaRefunded = noPictureFallback
        ? refunded
        : typeof checkedResult.quotaRefunded === 'boolean'
          ? checkedResult.quotaRefunded
          : false;

      await updateVtonJobState(db, jobId, {
        status: 'completed',
        progressPct: 100,
        stageLabel: noPictureFallback
          ? refunded
            ? '피팅 이미지를 만들지 못해 AI 횟수를 자동 환불했어요'
            : '피팅 이미지를 만들지 못해 기본 착장으로 전환했어요'
          : '가상 피팅이 완료되었어요',
        result: finalResult,
        errorMessage: null,
        quotaRefunded: effectiveQuotaRefunded,
      });
    } catch (err) {
      const isConsentRefusal = isAiConsentRequiredError(err);
      const tracker = /** @type {{ wasCalled?: () => boolean } | null} */ (providerCallTracker);
      const providerCalled = Boolean(
        typeof tracker?.wasCalled === 'function' && tracker.wasCalled()
      );
      const consentRefund = isConsentRefusal
        ? resolveConsentWithdrawalRefund(providerCalled)
        : null;
      const refunded = await refundJobQuotaOnce(
        consentRefund ? consentRefund.reason : 'vton_job_failed',
        { exemptFromRefundCap: Boolean(consentRefund?.exemptFromRefundCap) }
      );
      await updateVtonJobState(db, jobId, {
        status: 'failed',
        progressPct: 100,
        stageLabel: refunded
          ? '생성에 실패해 AI 횟수를 자동 환불했어요'
          : '가상 피팅 생성에 실패했어요',
        errorMessage: err instanceof Error ? err.message : String(err || 'VTON job failed'),
        quotaRefunded: refunded,
      });
    }
  });

  return initialJob;
}

// 24시간이 지난 완료 피팅 작업의 결과 이미지 데이터만 비운다.
export async function sweepExpiredVtonJobResults(db, nowMs = Date.now()) {
  if (!db || typeof db.prepare !== 'function') {
    return { sweptCount: 0 };
  }
  const effectiveNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const retentionStartMs = Date.parse(VTON_RESULT_RETENTION_START);
  const cutoffMs = effectiveNowMs - VTON_RESULT_RETENTION_MS;
  // 기준 시각 이후 생성된 작업이 아직 24시간을 넘길 수 없으면 바로 종료한다.
  if (!Number.isFinite(retentionStartMs) || cutoffMs <= retentionStartMs) {
    return { sweptCount: 0 };
  }

  const nowIso = new Date(effectiveNowMs).toISOString();
  const retentionStartPrefix = VTON_RESULT_RETENTION_START.slice(0, 10);
  const cutoffUpperBoundIso = new Date(cutoffMs + 1000).toISOString();

  try {
    const rows = await db
      .prepare(
        `SELECT id, result_json, created_at
         FROM vton_jobs
         WHERE status IN ('completed', 'failed')
           AND result_json IS NOT NULL
           AND created_at >= ?
           AND created_at < ?`
      )
      .all(retentionStartPrefix, cutoffUpperBoundIso);

    let sweptCount = 0;
    for (const row of rows || []) {
      const createdMs = parseUtcTimestampMs(row?.created_at);
      if (!Number.isFinite(createdMs)) continue;
      if (createdMs < retentionStartMs || createdMs >= cutoffMs) continue;

      const nextResultJson = buildExpiredResultJson(row?.result_json, nowIso);
      if (!nextResultJson) continue;

      // 행과 상태·할당량 필드는 유지하고 결과 이미지 데이터만 비운다.
      const updated = await db
        .prepare(
          `UPDATE vton_jobs
           SET result_json = ?,
               updated_at = ?
           WHERE id = ?
             AND status IN ('completed', 'failed')`
        )
        .run(nextResultJson, nowIso, row.id);
      if (Number(updated?.changes || 0) > 0) {
        sweptCount += 1;
      }
    }
    return { sweptCount };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { sweptCount: 0 };
    }
    throw err;
  }
}
