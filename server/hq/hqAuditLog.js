/**
 * Append-only HQ audit log. Secret-looking keys are dropped from `meta`
 * before anything is written, so a careless caller cannot persist a token.
 */
import crypto from 'node:crypto';
import { ensureHqSchema } from './hqSchema.js';

const SECRET_KEY_PATTERN = /secret|token|password|api[_-]?key|authorization|cookie|ciphertext|credential/i;
const MAX_META_BYTES = 4096;

export function sanitizeAuditMeta(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  const entries = Object.entries(meta)
    .filter(([key]) => !SECRET_KEY_PATTERN.test(key))
    .map(([key, value]) => [key.slice(0, 64), normalizeMetaValue(value)]);
  return Object.fromEntries(entries);
}

function normalizeMetaValue(value) {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, 256);
  return String(JSON.stringify(value) ?? '').slice(0, 256);
}

/**
 * @param {any} db Database adapter or active transaction client.
 * @param {{ workspaceId?: string | null, actor: string, action: string, meta?: Record<string, unknown> }} entry
 * @param {Date} [now]
 * @param {{ ensureSchema?: boolean }} [options]
 */
export async function appendHqAudit(db, { workspaceId = null, actor, action, meta = {} }, now = new Date(), { ensureSchema = true } = {}) {
  if (ensureSchema) await ensureHqSchema(db);
  const metaJson = JSON.stringify(sanitizeAuditMeta(meta)).slice(0, MAX_META_BYTES);
  const id = `aud_${crypto.randomUUID()}`;
  await db
    .prepare('INSERT INTO hq_audit_log (id, workspace_id, actor, action, meta_json, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, workspaceId, String(actor || 'system').slice(0, 128), String(action).slice(0, 64), metaJson, now.toISOString());
  return id;
}

export async function listHqAudit(db, workspaceId, limit = 50) {
  await ensureHqSchema(db);
  const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit) || 50)));
  const rows = await db
    .prepare('SELECT id, actor, action, meta_json, at FROM hq_audit_log WHERE workspace_id = ? ORDER BY at DESC, id DESC LIMIT ?')
    .all(workspaceId, safeLimit);
  return rows.map((row) => ({
    id: String(row.id),
    actor: String(row.actor),
    action: String(row.action),
    meta: JSON.parse(String(row.meta_json || '{}')),
    at: String(row.at),
  }));
}
