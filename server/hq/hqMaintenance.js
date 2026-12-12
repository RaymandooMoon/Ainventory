/**
 * POST /internal/maintenance — the scheduled HQ housekeeping pass
 * (masterplan H·I): retention purge, then one usage-collection pass.
 *
 * Only the ops scheduler may call it: OPS_CRON_TOKEN or a Cloud Scheduler
 * OIDC token, checked the same way as the ops briefing routes. The CBT batch
 * token those routes also accept is deliberately not enough to delete data.
 * Nothing schedules it yet;
 * wiring a Cloud Scheduler job is an ops step (docs/handoff/PROGRESS.md).
 */
import { authenticateOpsSchedulerRequest } from '../opsBriefingRouter.js';
import { asyncRoute } from './hqHttp.js';
import { purgeExpiredHqData } from './hqRetention.js';
import { runHqUsageCollection } from './usageCollectors/runUsageCollection.js';

export const HQ_MAINTENANCE_TASKS = Object.freeze(['retention', 'usage']);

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

export function registerHqMaintenanceRoutes(router, { db, env, fetchImpl, authenticate = authenticateMaintenance }) {
  router.post('/internal/maintenance', asyncRoute(async (req, res) => {
    const auth = await authenticate(req, { env, ...(fetchImpl ? { fetchImpl } : {}) });
    if (!auth?.ok) return res.status(401).json({ ok: false, error: 'HQ_MAINTENANCE_UNAUTHORIZED' });
    const tasks = requestedTasks(req.body);
    const now = new Date();
    const result = {};
    if (tasks.includes('retention')) result.retention = await runTask('retention', () => purgeExpiredHqData(db, now));
    if (tasks.includes('usage')) {
      result.usage = await runTask('usage', () => runHqUsageCollection(db, { env, now, ...(fetchImpl ? { fetchImpl } : {}) }));
    }
    return res.json({ ok: true, tasks, ...result });
  }));
}
