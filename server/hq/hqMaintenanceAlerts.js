/**
 * Failure alerts for the scheduled HQ housekeeping pass.
 *
 * Each task (retention, usage) keeps one row in hq_maintenance_state. The
 * first failure sends an alert mail; while it keeps failing, a reminder goes
 * out at most every 6 hours; the first success after a failure sends one
 * recovery mail. Mail goes through the same Resend path as the ops watchdog
 * (RESEND_API_KEY); without a key the alert is only logged, never thrown.
 * Alerts carry the task name and an error code, never row contents.
 * A pass claims the row before it sends, so overlapping passes send one mail.
 */
import crypto from 'node:crypto';
import { deliverResendEmail, renderCriticalAlertEmail } from '../../scripts/send-founder-briefing-email.mjs';
import { ensureHqSchema } from './hqSchema.js';
import { resolveOpsAlertRecipient } from '../opsAlertRecipient.js';

export const HQ_MAINTENANCE_REMINDER_MS = 6 * 60 * 60 * 1000;

const TASK_LABEL_KO = Object.freeze({ retention: '보관 기간 정리', usage: '사용량 수집' });

/**
 * Pure decision: what to send for one task result, given its stored state.
 * @param {{ failing_since?: string | null, last_alert_at?: string | null } | null | undefined} state
 * @param {{ ok: boolean }} result
 * @param {Date} now
 * @returns {'alert' | 'reminder' | 'recovery' | null}
 */
export function decideMaintenanceAlert(state, result, now) {
  const failing = Boolean(state?.failing_since);
  if (result.ok) return failing ? 'recovery' : null;
  if (!failing) return 'alert';
  const last = Date.parse(String(state?.last_alert_at || ''));
  if (!Number.isFinite(last) || now.getTime() - last >= HQ_MAINTENANCE_REMINDER_MS) return 'reminder';
  return null;
}

/** Longer than one mail attempt with its fallback sender (12 s each) and the writes around it. */
export const HQ_MAINTENANCE_CLAIM_MS = 60 * 1000;

// SQLite transactions already use BEGIN IMMEDIATE. Neither lock spans mail delivery.
function lockTask(tx, task) {
  const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
  return tx.prepare(`SELECT * FROM hq_maintenance_state WHERE task = ?${lock}`).get(task);
}

/** Claim or queue under the same lock so a release cannot slip between the two. */
async function claimTask(db, task, result, started, nowMs) {
  const startedMs = started.getTime();
  return db.transaction(async (tx) => {
    await tx
      .prepare('INSERT INTO hq_maintenance_state (task, updated_at) VALUES (?, ?) ON CONFLICT (task) DO NOTHING')
      .run(task, new Date(0).toISOString());
    const state = await lockTask(tx, task);
    if (state.updated_at > started.toISOString() || state.observed_at_ms > startedMs) return null;
    if (state.claim_token && state.claim_expires_at_ms > nowMs) {
      await tx
        .prepare(
          `UPDATE hq_maintenance_state SET pending_ok = ?, pending_error = ?, pending_at_ms = ?
           WHERE task = ? AND (pending_at_ms IS NULL OR pending_at_ms < ?)`
        )
        .run(result.ok ? 1 : 0, result.ok ? null : String(result.error || 'TASK_FAILED'), startedMs, task, startedMs);
      return null;
    }
    if (state.pending_at_ms > startedMs) return null;
    const token = crypto.randomUUID();
    await tx
      .prepare('UPDATE hq_maintenance_state SET claim_token = ?, claim_expires_at_ms = ? WHERE task = ?')
      .run(token, nowMs + HQ_MAINTENANCE_CLAIM_MS, task);
    return { token, state };
  });
}

/** Keep the latest observation even when an identical failure leaves updated_at unchanged. */
async function saveState(db, task, token, next, started) {
  return db.transaction(async (tx) => {
    const state = await lockTask(tx, task);
    if (state?.claim_token !== token) return false;
    const newer = state.pending_at_ms > started.getTime();
    const observedMs = newer ? Number(state.pending_at_ms) : started.getTime();
    const observedIso = new Date(observedMs).toISOString();
    const pendingOk = newer && Boolean(state.pending_ok);
    const lastError = newer ? state.pending_error : next.lastError;
    const duplicateFailure = newer && !pendingOk && lastError === next.lastError;
    const failingSince = newer ? (pendingOk ? null : next.failingSince || observedIso) : next.failingSince;
    await tx
      .prepare(
        `UPDATE hq_maintenance_state
         SET failing_since = ?, last_error = ?, last_alert_at = ?, last_ok_at = ?, updated_at = ?,
             observed_at_ms = ?, notification_failing_since = ?, pending_ok = NULL, pending_error = NULL, pending_at_ms = NULL,
             claim_token = NULL, claim_expires_at_ms = NULL
         WHERE task = ? AND claim_token = ?`
      )
      .run(
        failingSince, lastError, next.lastAlertAt, pendingOk ? observedIso : next.lastOkAt,
        duplicateFailure ? started.toISOString() : observedIso, observedMs, next.notificationFailingSince, task, token
      );
    return true;
  });
}

async function releaseClaim(db, task, token) {
  await db
    .prepare('UPDATE hq_maintenance_state SET claim_token = NULL, claim_expires_at_ms = NULL WHERE task = ? AND claim_token = ?')
    .run(task, token);
}

function renderMail(kind, task, result, state, now, env) {
  const label = TASK_LABEL_KO[task] || task;
  const origin = String(env.HQ_PUBLIC_ORIGIN || env.APP_PUBLIC_ORIGIN || 'https://ainvtry.com').trim();
  const details = [
    { label: '작업', value: `${label} (${task})` },
    { label: '오류 코드', value: kind === 'recovery' ? '없음' : String(result.error || 'TASK_FAILED') },
    { label: '실패 시작', value: String(state?.failing_since || now.toISOString()) },
    { label: '엔드포인트', value: `${origin}/api/hq/v1/internal/maintenance` },
  ];
  return renderCriticalAlertEmail({
    kind: kind === 'recovery' ? 'recovery' : 'critical_issue',
    title: kind === 'recovery' ? `Mooncrew ${label} 작업이 다시 정상으로 돌아왔어요` : `Mooncrew ${label} 작업이 실패했어요`,
    summary:
      kind === 'recovery'
        ? '15분 주기 정리 작업이 다시 성공했습니다.'
        : '15분 주기 정리 작업이 실패해 보관 기간이 지난 데이터가 남아 있을 수 있습니다. Cloud Run 로그에서 같은 시각의 [hq-maintenance] 줄을 확인해 주세요.',
    details,
    recommendedSteps:
      kind === 'recovery'
        ? []
        : ['Cloud Run 로그에서 [hq-maintenance] 검색', 'Cloud Scheduler의 ainventory-hq-maintenance 실행 기록 확인', '필요하면 {"dryRun":true}로 다시 호출해 지울 건수만 확인'],
    now,
  });
}

/**
 * One claimed task: decide, send, store.
 * @returns {Promise<{ task: string, sent: 'alert' | 'reminder' | 'recovery', delivered: boolean } | null>}
 */
async function recordClaimedTask(db, task, result, { token, state }, { env, now, fetchImpl, deliver, logger }) {
  const nowIso = now.toISOString();
  // The mail decision follows the last processed result, even if a newer observation
  // was folded into the row. Rows from before the migration have only failing_since.
  const previousFailure = state.observed_at_ms == null ? state.failing_since : state.notification_failing_since;
  const kind = decideMaintenanceAlert({ failing_since: previousFailure, last_alert_at: state.last_alert_at }, result, now);
  let delivered = false;
  let skippedMissingKey = false;
  if (kind) {
    if (kind !== 'recovery') logger.error('[hq-maintenance] task failed', task, String(result.error || 'TASK_FAILED'));
    const failingSince = kind === 'recovery' ? previousFailure : state.failing_since;
    const mail = renderMail(kind, task, result, { failing_since: failingSince }, now, env);
    const outcome = await deliver({
      ...mail,
      toEmail: resolveOpsAlertRecipient(env),
      fromEmail: env.OPS_BRIEFING_FROM_EMAIL || env.RESEND_FROM_EMAIL || '',
      resendApiKey: env.RESEND_API_KEY || '',
      fetchImpl,
    }).catch(() => ({ sent: false, skipped: false, skipReason: '' }));
    delivered = Boolean(outcome?.sent);
    skippedMissingKey = Boolean(outcome?.skipped && outcome?.skipReason === 'missing_resend_api_key');
  }
  const nextLastAlertAt = kind && delivered ? nowIso : state?.last_alert_at ?? null;
  const keepFailingForRecoveryRetry = result.ok && kind === 'recovery' && !delivered && !skippedMissingKey;
  const failingSince = result.ok ? (keepFailingForRecoveryRetry ? previousFailure : null) : state.failing_since || nowIso;
  const retryDeferredAlert = kind === 'alert' && state.failing_since && !delivered && !skippedMissingKey;
  const saved = await saveState(db, task, token, {
    failingSince,
    notificationFailingSince: retryDeferredAlert ? null : failingSince,
    lastError: result.ok ? null : String(result.error || 'TASK_FAILED'),
    lastAlertAt: nextLastAlertAt,
    lastOkAt: result.ok ? nowIso : state.last_ok_at,
  }, now);
  if (!saved) logger.error('[hq-maintenance] claim ran out before the result was stored', task);
  return kind ? { task, sent: kind, delivered } : null;
}

/**
 * Records each task's outcome and sends what decideMaintenanceAlert asks for.
 * A busy task keeps the newest observation for the holder to store.
 * Never throws: an alerting problem must not hide the task result.
 * @param {any} db
 * @param {Record<string, { ok: boolean, error?: string, [key: string]: unknown } | undefined>} results
 * @param {{ env?: Record<string, string | undefined>, now?: Date, clock?: () => number, fetchImpl?: typeof fetch, deliver?: (mail: any) => Promise<{ sent?: boolean, skipped?: boolean, skipReason?: string }>, logger?: { error: (...args: unknown[]) => void } }} [options]
 *   `now` is when the pass started and orders the results; `clock` is the time right now, for the claim.
 * @returns {Promise<Array<{ task: string, sent: 'alert' | 'reminder' | 'recovery', delivered: boolean }>>}
 */
export async function recordMaintenanceOutcome(db, results, { env = process.env, now = new Date(), clock = Date.now, fetchImpl = fetch, deliver = deliverResendEmail, logger = console } = {}) {
  const sent = [];
  try {
    await ensureHqSchema(db);
    for (const [task, result] of Object.entries(results)) {
      if (!result) continue;
      const claim = await claimTask(db, task, result, now, clock());
      if (!claim) {
        if (!result.ok) logger.error('[hq-maintenance] task failed, state left to another pass', task, String(result.error || 'TASK_FAILED'));
        continue;
      }
      try {
        const alert = await recordClaimedTask(db, task, result, claim, { env, now, fetchImpl, deliver, logger });
        if (alert) sent.push(alert);
      } catch (err) {
        await releaseClaim(db, task, claim.token);
        throw err;
      }
    }
  } catch (err) {
    logger.error('[hq-maintenance] alert bookkeeping failed', err instanceof Error ? err.name : 'unknown');
  }
  return sent;
}
