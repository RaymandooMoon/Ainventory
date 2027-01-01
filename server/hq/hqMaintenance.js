/**
 * POST /internal/maintenance — the scheduled HQ housekeeping pass
 * (masterplan H·I): retention purge, one usage-collection pass, then the
 * live rooms of deleted workspaces and the connections of deleted members
 * that are still to close.
 *
 * Only the ops scheduler may call it: OPS_CRON_TOKEN or a Cloud Scheduler
 * OIDC token, checked the same way as the ops briefing routes. The CBT batch
 * token those routes also accept is deliberately not enough to delete data.
 * Cloud Scheduler job `ainventory-hq-maintenance` calls it every 15 minutes
 * (scripts/setup-gcp-scheduler.sh, only while HQ_ENABLED=1).
 *
 * `{"dryRun": true}` counts what the retention pass would delete, deletes
 * nothing, skips the other passes and records no alert state.
 * A failed task answers 500 (so Cloud Scheduler marks the run failed and
 * retries) and goes through recordMaintenanceOutcome for the alert mail.
 */
import { authenticateOpsSchedulerRequest } from '../opsBriefingRouter.js';
import { asyncRoute } from './hqHttp.js';
import { recordMaintenanceOutcome } from './hqMaintenanceAlerts.js';
import { purgeExpiredHqData } from './hqRetention.js';
import { createHqRealtimePublisher } from './hqRealtime.js';
import { closeRememberedConnections, forgetEndedMembers } from './hqRoomClosures.js';
import { runHqUsageCollection } from './usageCollectors/runUsageCollection.js';

export const HQ_MAINTENANCE_TASKS = Object.freeze(['retention', 'usage', 'rooms']);

/** @param {any} outcome */
function toUsageTaskResult(outcome) {
  const failures = Array.isArray(outcome?.failures) ? outcome.failures : [];
  if (!outcome?.ok || failures.length === 0) return outcome;
  const rawCode = failures[0]?.code;
  const firstCode = typeof rawCode === 'string' && /^[A-Z0-9_]{1,64}$/.test(rawCode) ? rawCode : 'COLLECTOR_FAILED';
  const error = Number(outcome?.decryptFailures) > 0 ? 'CONNECTOR_DECRYPT_FAILED' : firstCode;
  return { ...outcome, ok: false, error, task: 'usage' };
}

/** Runs one task; a failure is reported by code and never stops the other task. */
async function runTask(name, fn) {
  try {
    return { ok: true, ...(await fn()) };
  } catch (err) {
    const code = typeof err?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(err.code) ? err.code : 'TASK_FAILED';
    return { ok: false, error: code, task: name };
  }
}

/** The ops scheduler check without the CBT batch token. */
function authenticateMaintenance(req, options) {
  return authenticateOpsSchedulerRequest(req, { ...options, env: { ...options.env, CBT_BATCH_API_TOKEN: '' } });
}

function requestedTasks(body) {
  const asked = Array.isArray(body?.tasks) ? body.tasks.map(String) : HQ_MAINTENANCE_TASKS;
  return HQ_MAINTENANCE_TASKS.filter((task) => asked.includes(task));
}

const isDryRun = (body) => body?.dryRun === true || body?.dry_run === true;

/**
 * @param {import('express').Router} router
 * @param {{ db: any, env: Record<string, string | undefined>, publish?: any, fetchImpl?: typeof fetch, authenticate?: (req: any, options: any) => Promise<{ ok: boolean }>, recordOutcome?: (db: any, results: any, options: any) => Promise<unknown[]> }} deps
 */
export function registerHqMaintenanceRoutes(router, { db, env, publish = createHqRealtimePublisher({ env }), fetchImpl, authenticate = authenticateMaintenance, recordOutcome = recordMaintenanceOutcome }) {
  router.post('/internal/maintenance', asyncRoute(async (req, res) => {
    const auth = await authenticate(req, { env, ...(fetchImpl ? { fetchImpl } : {}) });
    if (!auth?.ok) return res.status(401).json({ ok: false, error: 'HQ_MAINTENANCE_UNAUTHORIZED' });
    const dryRun = isDryRun(req.body);
    const tasks = requestedTasks(req.body).filter((task) => !dryRun || task === 'retention');
    const now = new Date();
    const result = {};
    if (tasks.includes('retention')) result.retention = await runTask('retention', () => purgeExpiredHqData(db, now, { dryRun }));
    if (tasks.includes('usage')) {
      result.usage = toUsageTaskResult(await runTask('usage', () => runHqUsageCollection(db, { env, now, ...(fetchImpl ? { fetchImpl } : {}) })));
    }
    // While realtime is off the task is left out: it neither worked nor failed, and a failure on record stays one.
    if (tasks.includes('rooms') && publish.isOn()) result.rooms = await runTask('rooms', () => closeRememberedConnections(db, publish, now));
    else if (tasks.includes('rooms')) await runTask('rooms', () => forgetEndedMembers(db, now));
    const alerts = dryRun ? [] : await recordOutcome(db, result, { env, now, ...(fetchImpl ? { fetchImpl } : {}) });
    const ok = Object.values(result).every((r) => r.ok);
    return res.status(ok ? 200 : 500).json({ ok, dryRun, tasks, ...result, alerts });
  }));
}
