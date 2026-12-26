/**
 * Failure alerts for the scheduled HQ housekeeping pass.
 *
 * Each task (retention, usage) keeps one row in hq_maintenance_state. The
 * first failure sends an alert mail; while it keeps failing, a reminder goes
 * out at most every 6 hours; the first success after a failure sends one
 * recovery mail. Mail goes through the same Resend path as the ops watchdog
 * (RESEND_API_KEY); without a key the alert is only logged, never thrown.
 * Alerts carry the task name and an error code, never row contents.
 */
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

async function saveState(db, task, { failingSince, lastError, lastAlertAt, lastOkAt }, nowIso) {
  await db
    .prepare(
      `INSERT INTO hq_maintenance_state (task, failing_since, last_error, last_alert_at, last_ok_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (task) DO UPDATE SET
         failing_since = excluded.failing_since,
         last_error = excluded.last_error,
         last_alert_at = excluded.last_alert_at,
         last_ok_at = excluded.last_ok_at,
         updated_at = excluded.updated_at`
    )
    .run(task, failingSince, lastError, lastAlertAt, lastOkAt, nowIso);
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
 * Records each task's outcome and sends what decideMaintenanceAlert asks for.
 * Never throws: an alerting problem must not hide the task result.
 * @param {any} db
 * @param {Record<string, { ok: boolean, error?: string, [key: string]: unknown } | undefined>} results
 * @param {{ env?: Record<string, string | undefined>, now?: Date, fetchImpl?: typeof fetch, deliver?: (mail: any) => Promise<{ sent?: boolean, skipped?: boolean, skipReason?: string }>, logger?: { error: (...args: unknown[]) => void } }} [options]
 * @returns {Promise<Array<{ task: string, sent: 'alert' | 'reminder' | 'recovery', delivered: boolean }>>}
 */
export async function recordMaintenanceOutcome(db, results, { env = process.env, now = new Date(), fetchImpl = fetch, deliver = deliverResendEmail, logger = console } = {}) {
  const sent = [];
  try {
    await ensureHqSchema(db);
    const nowIso = now.toISOString();
    for (const [task, result] of Object.entries(results)) {
      if (!result) continue;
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
        sent.push({ task, sent: kind, delivered });
      }
      const nextLastAlertAt = kind && delivered ? nowIso : state?.last_alert_at ?? null;
      const keepFailingForRecoveryRetry = result.ok && kind === 'recovery' && !delivered && !skippedMissingKey;
      await saveState(
        db,
        task,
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
        nowIso
      );
    }
  } catch (err) {
    logger.error('[hq-maintenance] alert bookkeeping failed', err instanceof Error ? err.name : 'unknown');
  }
  return sent;
}
