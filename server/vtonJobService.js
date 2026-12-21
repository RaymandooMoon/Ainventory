/**
 * server/vtonJobService.js
 * ---------------------------------------------------------------------------
 * Asynchronous VTON synthesis job queue with DB-backed status persistence,
 * live SSE progress streaming, and automatic AI quota refund on job failure.
 */

import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { refundAiQuotaUnit } from './aiQuotaService.js';

const initializedDbs = new WeakSet();
const jobBus = new EventEmitter();
jobBus.setMaxListeners(128);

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
      result_json TEXT,
      error_message TEXT,
      quota_units INTEGER NOT NULL DEFAULT 0,
      quota_refunded INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_vton_jobs_user_created
      ON vton_jobs (user_id, created_at)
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
  return {
    id: String(row.id),
    userId: row.user_id !== null && row.user_id !== undefined ? Number(row.user_id) : null,
    status: String(row.status || 'queued'),
    progressPct: Math.max(0, Math.min(100, Number(row.progress_pct) || 0)),
    stageLabel: row.stage_label || '',
    payloadHash: row.payload_hash || null,
    result,
    errorMessage: row.error_message || null,
    quotaUnits: Math.max(0, Number(row.quota_units) || 0),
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
 * Enqueues a non-blocking VTON synthesis job and executes `executor` in the
 * background. On failure, automatically refunds consumed AI quota units so
 * failed generations never burn the user's allowance.
 */
export async function enqueueVtonJob(
  db,
  { userId = null, params = {}, quotaUnits = 0, quotaUserId = null, executor }
) {
  await ensureLazy(db);
  if (typeof executor !== 'function') {
    throw new TypeError('enqueueVtonJob requires an executor function');
  }

  const jobId = `vton_${crypto.randomBytes(10).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const payloadHash = computePayloadHash(params);
  const uid = Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;
  const cleanQuotaUnits = Math.max(0, Math.floor(Number(quotaUnits) || 0));
  // Key the quota was consumed under (onboarding demo accounts share one pool); defaults to the user.
  const refundSubject = quotaUserId !== null && quotaUserId !== undefined && String(quotaUserId).trim() ? quotaUserId : uid;

  await db
    .prepare(
      `INSERT INTO vton_jobs (id, user_id, status, progress_pct, stage_label, payload_hash, quota_units, quota_refunded, created_at, updated_at)
       VALUES (?, ?, 'queued', 10, ?, ?, ?, 0, ?, ?)`
    )
    .run(jobId, uid, '피팅 작업 대기열에 등록했어요', payloadHash, cleanQuotaUnits, nowIso, nowIso);

  const initialJob = await getVtonJobById(db, jobId);

  // Fire-and-forget asynchronous runner
  setImmediate(async () => {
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

      await updateVtonJobState(db, jobId, {
        status: 'completed',
        progressPct: 100,
        stageLabel: '가상 피팅이 완료되었어요',
        result,
        errorMessage: null,
      });
    } catch (err) {
      let refunded = false;
      if (refundSubject && cleanQuotaUnits > 0) {
        try {
          const refundRes = await refundAiQuotaUnit(db, {
            userId: refundSubject,
            feature: 'vton_synthesize',
            units: cleanQuotaUnits,
            reason: 'vton_job_failed',
            meta: { jobId },
          });
          refunded = Boolean(refundRes?.refunded);
        } catch {
          refunded = false;
        }
      }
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
