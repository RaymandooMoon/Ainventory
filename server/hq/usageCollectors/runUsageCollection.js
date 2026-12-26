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

async function collectOne(db, connector, { days, now, fetchImpl, collectors }) {
  const rows = await collectors[connector.provider]({ adminKey: connector.adminKey, days, now, fetchImpl });
  const normalized = rows.map((row) => normalizeUsageReport(row, now));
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
      .prepare('UPDATE hq_connector_credentials SET last_polled_at = ? WHERE id = ? AND workspace_id = ?')
      .run(now.toISOString(), connector.id, connector.workspaceId);
    return normalized.length;
  });
}

export async function runHqUsageCollection(db, { env = process.env, days = 2, now = new Date(), fetchImpl = fetch, collectors = HQ_COLLECTORS } = {}) {
  const connectors = await loadDecryptedHqConnectors(db, env);
  const summary = { connectors: connectors.length, rows: 0, failures: [] };
  for (const connector of connectors) {
    if (!collectors[connector.provider]) continue;
    try {
      summary.rows += await collectOne(db, connector, { days, now, fetchImpl, collectors });
    } catch (err) {
      summary.failures.push({ connectorId: connector.id, code: String(err?.code || 'COLLECTOR_FAILED') });
    }
  }
  return summary;
}
