/**
 * One collection pass over every workspace connector (masterplan: every 15 min).
 * Collector rows go to hq_usage_daily under agent_id `connector:<provider>`;
 * a failing connector is recorded and skipped so one bad key never stops the pass.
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

async function recordConnectorError(db, { connectorId, workspaceId }, code, now, logger) {
  try {
    await ensureHqSchema(db);
    await db.transaction(async (tx) => {
      try {
        await lockHqWorkspace(tx, workspaceId);
      } catch (err) {
        if (err instanceof HqError && err.code === 'HQ_WORKSPACE_NOT_FOUND') return;
        throw err;
      }
      const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const known = await tx
        .prepare(`SELECT id FROM hq_connector_credentials WHERE id = ? AND workspace_id = ?${lock}`)
        .get(connectorId, workspaceId);
      if (!known) return;
      await tx
        .prepare('UPDATE hq_connector_credentials SET last_error = ?, last_error_at = ? WHERE id = ? AND workspace_id = ?')
        .run(code, now.toISOString(), connectorId, workspaceId);
    });
  } catch (err) {
    logger.error('[hq-usage] connector error update failed', connectorId, err instanceof Error ? err.name : 'unknown');
  }
}

async function collectOne(db, connector, { days, now, fetchImpl, collectors }) {
  const rows = await collectors[connector.provider]({ adminKey: connector.adminKey, days, now, fetchImpl });
  const normalized = rows.map((row) => normalizeUsageReport(row, now, { source: connector.provider }));
  await ensureHqSchema(db);
  return db.transaction(async (tx) => {
    try {
      await lockHqWorkspace(tx, connector.workspaceId);
    } catch (err) {
      if (err instanceof HqError && err.code === 'HQ_WORKSPACE_NOT_FOUND') return 0;
      throw err;
    }
    const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const known = await tx
      .prepare(`SELECT id FROM hq_connector_credentials WHERE id = ? AND workspace_id = ?${lock}`)
      .get(connector.id, connector.workspaceId);
    if (!known) return 0;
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
    await recordConnectorError(db, failure, failure.code, now, logger);
    summary.failures.push({ connectorId: failure.connectorId, code: failure.code });
  }
  for (const connector of connectors) {
    if (!collectors[connector.provider]) continue;
    try {
      summary.rows += await collectOne(db, connector, { days, now, fetchImpl, collectors });
    } catch (err) {
      const code = safeErrorCode(err);
      logger.error('[hq-usage] connector failed', connector.id, code);
      await recordConnectorError(db, { connectorId: connector.id, workspaceId: connector.workspaceId }, code, now, logger);
      summary.failures.push({ connectorId: connector.id, code });
    }
  }
  return summary;
}
