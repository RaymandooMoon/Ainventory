/**
 * One collection pass over every workspace connector (masterplan: every 15 min).
 * Collector rows go to hq_usage_daily under agent_id `connector:<provider>`;
 * a failing connector is recorded and skipped so one bad key never stops the pass.
 * Two passes can overlap: what a pass read is stored only while no later-started pass has
 * stored its own result, so a slow old pass never overwrites newer figures or a newer error.
 */
import { loadDecryptedHqConnectors } from '../hqConnectors.js';
import { ensureHqSchema } from '../hqSchema.js';
import { normalizeUsageReport, upsertHqUsage } from '../hqUsage.js';
import { HqError, lockHqWorkspace } from '../hqWorkspaceService.js';
import { collectAnthropicUsage } from './anthropicUsage.js';
import { collectOpenAiUsage } from './openaiUsage.js';

export const HQ_COLLECTORS = Object.freeze({ openai: collectOpenAiUsage, anthropic: collectAnthropicUsage });

const ERROR_CODE_RE = /^[A-Z0-9_]{1,64}$/;

const safeErrorCode = (err) => {
  const code = typeof err?.code === 'string' ? err.code : '';
  return ERROR_CODE_RE.test(code) ? code : 'COLLECTOR_FAILED';
};

/** The locked connector row, or null when it is gone. */
async function lockConnector(tx, connectorId, workspaceId) {
  try {
    await lockHqWorkspace(tx, workspaceId);
  } catch (err) {
    if (err instanceof HqError && err.code === 'HQ_WORKSPACE_NOT_FOUND') return null;
    throw err;
  }
  const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
  const row = await tx
    .prepare(`SELECT id, last_polled_at, last_error_at FROM hq_connector_credentials WHERE id = ? AND workspace_id = ?${lock}`)
    .get(connectorId, workspaceId);
  return row || null;
}

/** True when a pass that started after `startedAt` has already stored its result. */
function hasNewerResult(row, startedAt) {
  return [row.last_polled_at, row.last_error_at].some((at) => Date.parse(String(at || '')) > startedAt.getTime());
}

/** @returns {Promise<boolean>} false when a newer pass has already answered for this connector */
async function recordConnectorError(db, { connectorId, workspaceId }, code, now, logger) {
  try {
    await ensureHqSchema(db);
    return await db.transaction(async (tx) => {
      const known = await lockConnector(tx, connectorId, workspaceId);
      if (!known) return true;
      if (hasNewerResult(known, now)) return false;
      await tx
        .prepare('UPDATE hq_connector_credentials SET last_error = ?, last_error_at = ? WHERE id = ? AND workspace_id = ?')
        .run(code, now.toISOString(), connectorId, workspaceId);
      return true;
    });
  } catch (err) {
    logger.error('[hq-usage] connector error update failed', connectorId, err instanceof Error ? err.name : 'unknown');
    return true;
  }
}

async function collectOne(db, connector, { days, now, fetchImpl, collectors }) {
  const rows = await collectors[connector.provider]({ adminKey: connector.adminKey, days, now, fetchImpl });
  const normalized = rows.map((row) => normalizeUsageReport(row, now, { source: connector.provider }));
  await ensureHqSchema(db);
  return db.transaction(async (tx) => {
    const known = await lockConnector(tx, connector.id, connector.workspaceId);
    if (!known || hasNewerResult(known, now)) return 0;
    for (const row of normalized) {
      await upsertHqUsage(
        tx,
        { workspaceId: connector.workspaceId, agentId: `connector:${connector.provider}`, source: connector.provider },
        row,
        now
      );
    }
    await tx
      .prepare('UPDATE hq_connector_credentials SET last_polled_at = ?, last_error = NULL, last_error_at = NULL WHERE id = ? AND workspace_id = ?')
      .run(now.toISOString(), connector.id, connector.workspaceId);
    return normalized.length;
  });
}

export async function runHqUsageCollection(
  db,
  { env = process.env, days = 2, now = new Date(), fetchImpl = fetch, collectors = HQ_COLLECTORS, logger = console } = {}
) {
  const { connectors, failures: decryptFailures } = await loadDecryptedHqConnectors(db, env);
  const summary = { connectors: connectors.length, rows: 0, failures: [], decryptFailures: decryptFailures.length };
  for (const failure of decryptFailures) {
    logger.error('[hq-usage] connector decrypt failed', failure.connectorId, failure.code);
    const current = await recordConnectorError(db, failure, failure.code, now, logger);
    if (current) summary.failures.push({ connectorId: failure.connectorId, code: failure.code });
  }
  for (const connector of connectors) {
    if (!collectors[connector.provider]) continue;
    try {
      summary.rows += await collectOne(db, connector, { days, now, fetchImpl, collectors });
    } catch (err) {
      const code = safeErrorCode(err);
      logger.error('[hq-usage] connector failed', connector.id, code);
      const current = await recordConnectorError(db, { connectorId: connector.id, workspaceId: connector.workspaceId }, code, now, logger);
      if (current) summary.failures.push({ connectorId: connector.id, code });
    }
  }
  return summary;
}
