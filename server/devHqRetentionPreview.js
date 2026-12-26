/**
 * Dry-run counterpart of the scheduled HQ retention purge (`server/hq/hqRetention.js`); lives in server/ so it shares the /api/dev-hq prefix.
 * Uses the exact same `buildHqRetentionRules` WHERE clauses so the dry-run counts
 * match what the next real purge run would delete. It deletes and updates no rows;
 * via `buildHqRetentionRules()` -> `ensureHqSchema()`, it may create missing (empty)
 * HQ tables (`CREATE TABLE IF NOT EXISTS`) on first use, same as the scheduled pass.
 */

import { buildHqRetentionRules } from './hq/hqRetention.js';
import { resolveDevHqAccessTier } from './devHqRouter.js';

/** @typedef {'auditRows' | 'usageRows' | 'approvalRows' | 'systemAuditRows' | 'workLogRows' | 'sessionRows'} HqRetentionBucket */

/**
 * @typedef {{
 *   bucket: HqRetentionBucket;
 *   table: string;
 *   cutoff: string;
 *   rows: number;
 *   rules: number;
 * }} HqRetentionCategory
 */

/**
 * @typedef {{
 *   auditRows: number;
 *   usageRows: number;
 *   approvalRows: number;
 *   systemAuditRows: number;
 *   workLogRows: number;
 *   sessionRows: number;
 * }} HqRetentionBuckets
 */

/**
 * @typedef {{
 *   dryRun: true;
 *   generatedAt: string;
 *   workspaces: number;
 *   totalRows: number;
 *   buckets: HqRetentionBuckets;
 *   categories: HqRetentionCategory[];
 * }} HqRetentionPreview
 */

/** @type {readonly HqRetentionBucket[]} */
const BUCKET_ORDER = Object.freeze([
  'auditRows',
  'usageRows',
  'approvalRows',
  'systemAuditRows',
  'workLogRows',
  'sessionRows',
]);

/** @type {Map<HqRetentionBucket, number>} */
const BUCKET_RANK = new Map(BUCKET_ORDER.map((bucket, index) => [bucket, index]));

/**
 * Normalises the cutoff value stored in the last element of a rule's `params`.
 * Numbers (epoch ms) are formatted as ISO strings; strings are kept verbatim.
 *
 * @param {unknown[]} params
 * @returns {string}
 */
function normalizeCutoff(params) {
  const last = Array.isArray(params) && params.length > 0 ? params[params.length - 1] : '';
  if (typeof last === 'number') {
    return new Date(last).toISOString();
  }
  return String(last ?? '');
}

/**
 * Counts rows eligible for HQ retention purge without modifying any table.
 *
 * @param {any} db
 * @param {Date} [now]
 * @returns {Promise<HqRetentionPreview>}
 */
export async function previewHqRetention(db, now = new Date()) {
  const { workspaces, rules } = await buildHqRetentionRules(db, now);
  /** @type {HqRetentionBuckets} */
  const buckets = {
    auditRows: 0,
    usageRows: 0,
    approvalRows: 0,
    systemAuditRows: 0,
    workLogRows: 0,
    sessionRows: 0,
  };
  /** @type {Map<string, HqRetentionCategory>} */
  const grouped = new Map();
  let totalRows = 0;

  for (const rule of rules) {
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM ${rule.table} WHERE ${rule.where}`)
      .get(...rule.params);
    const count = Number(row?.n || 0);
    buckets[rule.bucket] += count;
    totalRows += count;

    const cutoff = normalizeCutoff(rule.params);
    const key = `${rule.bucket}\u0000${rule.table}\u0000${cutoff}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.rows += count;
      existing.rules += 1;
    } else {
      grouped.set(key, {
        bucket: rule.bucket,
        table: rule.table,
        cutoff,
        rows: count,
        rules: 1,
      });
    }
  }

  const categories = Array.from(grouped.values()).sort((a, b) => {
    const rankDiff = (BUCKET_RANK.get(a.bucket) ?? 99) - (BUCKET_RANK.get(b.bucket) ?? 99);
    if (rankDiff !== 0) return rankDiff;
    if (a.cutoff !== b.cutoff) return a.cutoff < b.cutoff ? -1 : 1;
    return a.table < b.table ? -1 : a.table > b.table ? 1 : 0;
  });

  return {
    dryRun: true,
    generatedAt: now.toISOString(),
    workspaces,
    totalRows,
    buckets,
    categories,
  };
}

/**
 * Registers the chairman-only GET `/dev-hq/hq-retention/dry-run` endpoint.
 *
 * @param {any} router
 * @param {{ db?: any; env?: Record<string, string | undefined>; resolveOptionalSessionUser?: ((req: any) => Promise<any>) | null }} [options]
 */
export function registerHqRetentionPreviewRoute(
  router,
  { db = null, env = process.env, resolveOptionalSessionUser = null } = {},
) {
  router.get('/dev-hq/hq-retention/dry-run', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
      if (!access.authenticated) {
        return res.status(403).json({ ok: false, error: 'DEV_HQ_CHAIRMAN_REQUIRED' });
      }
      if (!db || typeof db.prepare !== 'function') {
        return res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
      }
      const preview = await previewHqRetention(db);
      return res.status(200).json({ ok: true, ...preview });
    } catch {
      return res.status(500).json({ ok: false, error: 'HQ_RETENTION_PREVIEW_FAILED' });
    }
  });
}
