/**
 * Failure alerts for the scheduled HQ housekeeping pass.
 *
 * Each task (retention, usage, rooms) keeps one row in hq_maintenance_state. The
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

const TASK_LABEL_KO = Object.freeze({ retention: '보관 기간 정리', usage: '사용량 수집', rooms: '삭제한 사무실의 실시간 방 닫기' });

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

/**
 * Takes the task's row for one pass, so that reading the state, sending the mail and storing the
 * result happen once. While another pass holds it, the newest result waits in the row for that
 * pass to process. `updated_at` is the start of the newest result taken up, set before its mail
 * goes out, so a pass older than that is refused. A pass that died gives the row up
 * when its claim runs out.
 * @returns {Promise<string | null>} the claim token
 */
async function claimTask(db, task, result, started, nowMs) {
  const startedMs = started.getTime();
  return db.transaction(async (tx) => {
    await tx
      .prepare('INSERT INTO hq_maintenance_state (task, updated_at) VALUES (?, ?) ON CONFLICT (task) DO NOTHING')
      .run(task, new Date(0).toISOString());
    const state = await lockTask(tx, task);
    if (state.updated_at > started.toISOString() || state.pending_at_ms > startedMs) return null;
    if (state.claim_token && state.claim_expires_at_ms > nowMs) {
      await tx
        .prepare('UPDATE hq_maintenance_state SET pending_ok = ?, pending_error = ?, pending_at_ms = ? WHERE task = ?')
        .run(result.ok ? 1 : 0, result.ok ? null : String(result.error || 'TASK_FAILED'), startedMs, task);
      return null;
    }
    const token = crypto.randomUUID();
    await tx
      .prepare(
        `UPDATE hq_maintenance_state SET claim_token = ?, claim_expires_at_ms = ?, updated_at = ?,
           pending_ok = NULL, pending_error = NULL, pending_at_ms = NULL
         WHERE task = ?`
      )
      .run(token, nowMs + HQ_MAINTENANCE_CLAIM_MS, started.toISOString(), task);
    return token;
  });
}

/**
 * Stores the result and gives the row back, or keeps it for the result that came in meanwhile.
 * @returns {Promise<{ saved: boolean, next: { result: { ok: boolean, error?: string }, started: Date } | null }>}
 *   `saved` is false when the claim ran out and another pass took it.
 */
async function saveState(db, task, token, { failingSince, lastError, lastAlertAt, lastOkAt }, startedIso, nowMs) {
  return db.transaction(async (tx) => {
    const state = await lockTask(tx, task);
    if (state?.claim_token !== token) return { saved: false, next: null };
    const waiting = state.pending_at_ms != null;
    const next = waiting
      ? { result: state.pending_ok ? { ok: true } : { ok: false, error: state.pending_error }, started: new Date(Number(state.pending_at_ms)) }
      : null;
    await tx
      .prepare(
        `UPDATE hq_maintenance_state
         SET failing_since = ?, last_error = ?, last_alert_at = ?, last_ok_at = ?, updated_at = ?,
             pending_ok = NULL, pending_error = NULL, pending_at_ms = NULL,
             claim_token = ?, claim_expires_at_ms = ?
         WHERE task = ?`
      )
      .run(
        failingSince, lastError, lastAlertAt, lastOkAt, next ? next.started.toISOString() : startedIso,
        waiting ? token : null, waiting ? nowMs + HQ_MAINTENANCE_CLAIM_MS : null, task
      );
    return { saved: true, next };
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
        : task === 'rooms'
          ? '삭제한 사무실의 실시간 방을 닫지 못했습니다. 15분마다 다시 시도합니다. 실시간 워커 ainvtry-hq-realtime의 상태와 Cloud Run 로그의 [hq-realtime] 줄을 확인해 주세요.'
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
 * One result under a claim: decide, send, store.
 * @returns {Promise<{ alert: { task: string, sent: 'alert' | 'reminder' | 'recovery', delivered: boolean } | null, next: Awaited<ReturnType<typeof saveState>>['next'] }>}
 */
async function recordClaimedTask(db, task, result, token, { env, now, clock, fetchImpl, deliver, logger }) {
  const nowIso = now.toISOString();
  const state = await db.prepare('SELECT * FROM hq_maintenance_state WHERE task = ?').get(task);
  const kind = decideMaintenanceAlert(state, result, now);
  let delivered = false;
  let skippedMissingKey = false;
  if (kind) {
    if (kind !== 'recovery') logger.error('[hq-maintenance] task failed', task, String(result.error || 'TASK_FAILED'));
    const mail = renderMail(kind, task, result, state, now, env);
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
  const { saved, next } = await saveState(
    db,
    task,
    token,
    result.ok
      ? {
          failingSince: keepFailingForRecoveryRetry ? state?.failing_since ?? null : null,
          lastError: null,
          lastAlertAt: nextLastAlertAt,
          lastOkAt: nowIso,
        }
      : {
          failingSince: state?.failing_since || nowIso,
          lastError: String(result.error || 'TASK_FAILED'),
          lastAlertAt: nextLastAlertAt,
          lastOkAt: state?.last_ok_at ?? null,
        },
    nowIso,
    clock()
  );
  if (!saved) logger.error('[hq-maintenance] claim ran out before the result was stored', task);
  return { alert: kind ? { task, sent: kind, delivered } : null, next };
}

/**
 * Records each task's outcome and sends what decideMaintenanceAlert asks for.
 * A result for a busy task waits in the row, and the pass that holds it processes it next.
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
      const token = await claimTask(db, task, result, now, clock());
      if (!token) {
        if (!result.ok) logger.error('[hq-maintenance] task failed, state left to another pass', task, String(result.error || 'TASK_FAILED'));
        continue;
      }
      try {
        /** @type {Awaited<ReturnType<typeof saveState>>['next']} */
        let step = { result, started: now };
        while (step) {
          const { alert, next } = await recordClaimedTask(db, task, step.result, token, { env, now: step.started, clock, fetchImpl, deliver, logger });
          if (alert) sent.push(alert);
          step = next;
        }
      } catch (err) {
        await releaseClaim(db, task, token);
        throw err;
      }
    }
  } catch (err) {
    logger.error('[hq-maintenance] alert bookkeeping failed', err instanceof Error ? err.name : 'unknown');
  }
  return sent;
}
