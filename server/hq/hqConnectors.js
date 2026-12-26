/**
 * Usage-API connector credentials (OpenAI / Anthropic admin keys).
 * Encrypted with AES-256-GCM via aiCredentialService, keyed by HQ_CREDENTIAL_ENC_KEY
 * (separate from the wardrobe key) and bound to `workspace:provider` as AAD so a
 * ciphertext cannot be swapped between tenants. Plaintext never leaves this module.
 */
import crypto from 'node:crypto';
import { decryptCredentialSecret, encryptCredentialSecret, maskApiKeyPrefix } from '../aiCredentialService.js';
import { appendHqAudit } from './hqAuditLog.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';

export const HQ_CONNECTOR_PROVIDERS = Object.freeze(['openai', 'anthropic']);
const KEY_SHAPES = Object.freeze({ openai: /^sk-admin-[A-Za-z0-9_-]{20,200}$/, anthropic: /^sk-ant-admin[A-Za-z0-9_-]{20,200}$/ });

/** Maps HQ_CREDENTIAL_ENC_KEY onto the env shape aiCredentialService expects. */
export function hqCryptoEnv(env = process.env) {
  return { ...env, AI_CREDENTIAL_ENCRYPTION_KEY: String(env.HQ_CREDENTIAL_ENC_KEY || '') };
}

const aadFor = (workspaceId, provider) => `hq-connector:${workspaceId}:${provider}`;

function toConnector(row) {
  return {
    id: String(row.id),
    provider: String(row.provider),
    maskedPrefix: String(row.masked_prefix),
    createdAt: String(row.created_at),
    lastPolledAt: row.last_polled_at ? String(row.last_polled_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    lastErrorAt: row.last_error_at ? String(row.last_error_at) : null,
  };
}

/**
 * @param {any} db
 * @param {string} workspaceId
 * @param {{ provider: string, adminKey: unknown }} input
 * @param {Record<string, string | undefined>} [env]
 * @param {Date} [now]
 * @param {{ auditActor?: string | null }} [options]
 */
export async function saveHqConnector(db, workspaceId, { provider, adminKey }, env = process.env, now = new Date(), { auditActor = null } = {}) {
  if (!HQ_CONNECTOR_PROVIDERS.includes(provider)) throw new HqError('HQ_CONNECTOR_PROVIDER_INVALID', 400);
  const key = String(adminKey || '').trim();
  if (!KEY_SHAPES[provider].test(key)) throw new HqError('HQ_CONNECTOR_KEY_INVALID', 400);
  await ensureHqSchema(db);
  let ciphertext;
  try {
    ciphertext = encryptCredentialSecret(key, hqCryptoEnv(env), aadFor(workspaceId, provider));
  } catch {
    throw new HqError('HQ_CONNECTOR_ENCRYPTION_UNAVAILABLE', 503);
  }
  const id = `con_${crypto.randomUUID()}`;
  return db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId);
    await tx.prepare('DELETE FROM hq_connector_credentials WHERE workspace_id = ? AND provider = ?').run(workspaceId, provider);
    await tx
      .prepare('INSERT INTO hq_connector_credentials (id, workspace_id, provider, ciphertext, masked_prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, workspaceId, provider, ciphertext, maskApiKeyPrefix(key), now.toISOString());
    const connector = toConnector(await tx.prepare('SELECT * FROM hq_connector_credentials WHERE id = ?').get(id));
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId, actor: auditActor, action: 'connector.save', meta: { provider: connector.provider } },
        now,
        { ensureSchema: false }
      );
    }
    return connector;
  });
}

export async function listHqConnectors(db, workspaceId) {
  await ensureHqSchema(db);
  const rows = await db
    .prepare(
      'SELECT id, provider, masked_prefix, created_at, last_polled_at, last_error, last_error_at FROM hq_connector_credentials WHERE workspace_id = ? ORDER BY provider'
    )
    .all(workspaceId);
  return rows.map(toConnector);
}

/**
 * @param {any} db
 * @param {string} workspaceId
 * @param {string} connectorId
 * @param {{ auditActor?: string | null }} [options]
 */
export async function deleteHqConnector(db, workspaceId, connectorId, { auditActor = null } = {}) {
  await ensureHqSchema(db);
  const id = String(connectorId || '');
  await db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId);
    const res = await tx.prepare('DELETE FROM hq_connector_credentials WHERE id = ? AND workspace_id = ?').run(id, workspaceId);
    if (Number(res.changes) === 0) throw new HqError('HQ_CONNECTOR_NOT_FOUND', 404);
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId, actor: auditActor, action: 'connector.delete', meta: { connectorId: id } },
        new Date(),
        { ensureSchema: false }
      );
    }
  });
}

/**
 * Decrypts every connector for the collector. Rows that fail to decrypt are
 * returned separately by id and code (never ciphertext or key).
 */
export async function loadDecryptedHqConnectors(db, env = process.env) {
  await ensureHqSchema(db);
  const rows = await db.prepare('SELECT id, workspace_id, provider, ciphertext FROM hq_connector_credentials').all();
  const cryptoEnv = hqCryptoEnv(env);
  const connectors = [];
  const failures = [];
  for (const r of rows) {
    const id = String(r.id);
    const workspaceId = String(r.workspace_id);
    const provider = String(r.provider);
    const adminKey = decryptCredentialSecret(String(r.ciphertext), cryptoEnv, aadFor(workspaceId, provider));
    if (adminKey) {
      connectors.push({ id, workspaceId, provider, adminKey });
    } else {
      failures.push({ connectorId: id, workspaceId, code: 'CONNECTOR_DECRYPT_FAILED' });
    }
  }
  return { connectors, failures };
}
