/**
 * One collection pass over every workspace connector (masterplan: every 15 min).
 * Collector rows go to hq_usage_daily under agent_id `connector:<provider>`;
 * a failing connector is recorded and skipped so one bad key never stops the pass.
 * Two passes can overlap: what a pass read is stored only while no later-started pass has
 * stored its own result, so a slow old pass never overwrites newer figures or a newer error.
 */
import { hqCollectionState, listHqCollectionTargets, withHqConnectorKey } from '../hqConnectors.js';
import { retentionDays } from '../hqRetention.js';
import { upsertHqUsage } from '../hqUsage.js';
import { HqError, lockHqWorkspace } from '../hqWorkspaceService.js';
import { collectAnthropicUsage } from './anthropicUsage.js';
import { MAX_USAGE_DAYS } from './collectorHttp.js';
import { collectOpenAiUsage } from './openaiUsage.js';

export const HQ_COLLECTORS = Object.freeze({ openai: collectOpenAiUsage, anthropic: collectAnthropicUsage });

const DAY_MS = 86_400_000;
const ERROR_CODE_RE = /^(?:CONNECTOR_DECRYPT_FAILED|COLLECTOR_(?:AUTH_REJECTED|HTTP_\d{3}|PAGINATION_(?:INCOMPLETE|LOOP|LIMIT))|HQ_USAGE_(?:DAY_INVALID|OUT_OF_RANGE))$/;

const utcDay = (ms) => Math.floor(ms / DAY_MS);

/** Include today, the UTC day of the last success, and the day before it. */
function collectionDays(now, lastPoll, pending) {
  const today = utcDay(now.getTime());
  const last = utcDay(Date.parse(lastPoll));
  const sinceSuccess = Number.isFinite(last) ? today - last + 2 : MAX_USAGE_DAYS;
  const sincePending = pending ? today - utcDay(Date.parse(pending)) + 1 : 0;
  return Math.min(MAX_USAGE_DAYS, Math.max(2, sinceSuccess, sincePending));
}

async function oldestPartialDay(db, { workspaceId, provider }, now) {
  const earliest = new Date(now.getTime() - (MAX_USAGE_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  const row = await db.prepare(
    `SELECT MIN(day) AS day FROM hq_usage_daily
     WHERE workspace_id = ? AND agent_id = ? AND source = ? AND day >= ? AND (cost_known = 0 OR tokens_known = 0)`
  ).get(workspaceId, `connector:${provider}`, provider, earliest);
  return row?.day;
}

/** Both writes take the same locks and reject stale credentials and newer passes. */
async function lockConnector(tx, connector, now) {
  let workspace;
  try {
    workspace = await lockHqWorkspace(tx, connector.workspaceId);
  } catch (err) {
    if (err instanceof HqError && err.code === 'HQ_WORKSPACE_NOT_FOUND') return null;
    throw err;
  }
  const row = await hqCollectionState(tx, connector, true);
  if (!row || [row.last_polled_at, row.last_error_at].some((at) => Date.parse(at) > now.getTime())) return null;
  return workspace;
}

async function recordConnectorError(db, connector, code, now, logger) {
  try {
    return await db.transaction(async (tx) => {
      if (!(await lockConnector(tx, connector, now))) return false;
      await tx
        .prepare('UPDATE hq_connector_credentials SET last_error = ?, last_error_at = ? WHERE id = ? AND workspace_id = ?')
        .run(code, now.toISOString(), connector.id, connector.workspaceId);
      return true;
    });
  } catch {
    logger.error('[hq-usage] connector error update failed', connector.id);
    return true;
  }
}

async function collectOne(db, connector, { env, days, now, fetchImpl, collectors }) {
  const pending = days == null ? await oldestPartialDay(db, connector, now) : null;
  const rows = await withHqConnectorKey(db, connector, env, (adminKey, lastPoll) => collectors[connector.provider]({
    adminKey, now, days: days ?? collectionDays(now, lastPoll, pending),
    // Both endpoints may request additional pages after the initial check.
    fetchImpl: async (url, init) => {
      if (!(await hqCollectionState(db, connector))) throw new Error('Connector changed');
      return fetchImpl(url, init);
    },
  }));
  if (!rows) return 0;
  return db.transaction(async (tx) => {
    const workspace = await lockConnector(tx, connector, now);
    if (!workspace) return 0;
    const cutoff = new Date(now.getTime() - retentionDays(workspace.retention_days) * DAY_MS).toISOString().slice(0, 10);
    const target = { workspaceId: connector.workspaceId, agentId: `connector:${connector.provider}`, source: connector.provider };
    const retained = rows.filter((row) => !row.day || row.day >= cutoff);
    for (const row of retained) await upsertHqUsage(tx, target, row, now);
    await tx
      .prepare('UPDATE hq_connector_credentials SET last_polled_at = ?, last_error = NULL, last_error_at = NULL WHERE id = ? AND workspace_id = ?')
      .run(now.toISOString(), connector.id, connector.workspaceId);
    return retained.length;
  });
}

/**
 * @param {any} db
 * @param {{ env?: Record<string, string | undefined>, days?: number, now?: Date, fetchImpl?: typeof fetch, collectors?: typeof HQ_COLLECTORS, logger?: Pick<Console, 'error'> }} [options]
 */
export async function runHqUsageCollection(
  db,
  { env = process.env, days, now = new Date(), fetchImpl = fetch, collectors = HQ_COLLECTORS, logger = console } = {}
) {
  const connectors = await listHqCollectionTargets(db);
  const summary = { connectors: connectors.length, rows: 0, failures: [], decryptFailures: 0 };
  for (const connector of connectors) {
    if (!collectors[connector.provider]) continue;
    try {
      summary.rows += await collectOne(db, connector, { env, days, now, fetchImpl, collectors });
    } catch (err) {
      const code = typeof err?.code === 'string' && ERROR_CODE_RE.test(err.code) ? err.code : 'COLLECTOR_FAILED';
      if (!(await recordConnectorError(db, connector, code, now, logger))) continue;
      if (code === 'CONNECTOR_DECRYPT_FAILED') {
        summary.connectors--;
        summary.decryptFailures++;
      }
      logger.error('[hq-usage] connector failed', connector.id, code);
      summary.failures.push({ connectorId: connector.id, code });
    }
  }
  return summary;
}
