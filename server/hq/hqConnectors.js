/**
 * Usage-API connector credentials (OpenAI / Anthropic admin keys).
 * Encrypted with AES-256-GCM via aiCredentialService, keyed by HQ_CREDENTIAL_ENC_KEY
 * (separate from the wardrobe key) and bound to `workspace:provider` as AAD so a
 * ciphertext cannot be swapped between tenants. Only the active collector receives plaintext.
 */
import crypto from 'node:crypto';
import { decryptCredentialSecret, encryptCredentialSecret, maskApiKeyPrefix } from '../aiCredentialService.js';
import { appendHqAudit } from './hqAuditLog.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';
import { HQ_ADMIN_KEY_AGE_FROM, isNewHqPolicyInForce } from '../../src/shared/hqPolicyDate.js';
import { isProductionRuntime } from './hqConfig.js';

export const HQ_CONNECTOR_PROVIDERS = Object.freeze(['openai', 'anthropic']);
const PAUSE_UNCONFIRMED_KEYS = false;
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
    ageConfirmed: Boolean(row.age_confirmed_at),
    createdAt: String(row.created_at),
    lastPolledAt: row.last_polled_at ? String(row.last_polled_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    lastErrorAt: row.last_error_at ? String(row.last_error_at) : null,
  };
}

/** Only record a confirmation once the admin key age requirement applies. */
const asksAge = (env, now) => isNewHqPolicyInForce(now.getTime(), (!isProductionRuntime(env) && env.HQ_AGE_GATE_FROM) || HQ_ADMIN_KEY_AGE_FROM);

function requireAge16(answer) {
  if (answer !== true) throw new HqError('HQ_CONNECTOR_AGE_REQUIRED', 400);
}

/**
 * @param {any} db
 * @param {string} workspaceId
 * @param {{ provider: string, adminKey: unknown, age16Confirmed?: unknown }} input
 * @param {Record<string, string | undefined>} [env]
 * @param {Date} [now]
 * @param {{ auditActor?: string | null }} [options]
 */
export async function saveHqConnector(db, workspaceId, { provider, adminKey, age16Confirmed }, env = process.env, now = new Date(), { auditActor = null } = {}) {
  const ageAsked = asksAge(env, now);
  if (ageAsked) requireAge16(age16Confirmed);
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
    await lockHqWorkspace(tx, workspaceId, auditActor);
    await tx.prepare('DELETE FROM hq_connector_credentials WHERE workspace_id = ? AND provider = ?').run(workspaceId, provider);
    await tx
      .prepare('INSERT INTO hq_connector_credentials (id, workspace_id, provider, ciphertext, masked_prefix, created_at, age_confirmed_at, age_confirmed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, workspaceId, provider, ciphertext, maskApiKeyPrefix(key), now.toISOString(), ageAsked ? now.toISOString() : null, ageAsked ? auditActor : null);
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

export async function confirmHqConnectorAge(db, workspaceId, connectorId, userId, age16Confirmed, env = process.env, now = new Date()) {
  if (!asksAge(env, now)) throw new HqError('HQ_CONNECTOR_NOT_FOUND', 404);
  requireAge16(age16Confirmed);
  await ensureHqSchema(db);
  await db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId, userId);
    const owner = await tx.prepare('SELECT owner_user_id FROM hq_workspaces WHERE id = ?').get(workspaceId);
    if (owner?.owner_user_id !== userId) throw new HqError('HQ_ROLE_REQUIRED', 403);
    const row = await tx.prepare('SELECT age_confirmed_at FROM hq_connector_credentials WHERE id = ? AND workspace_id = ?').get(connectorId, workspaceId);
    if (!row) throw new HqError('HQ_CONNECTOR_NOT_FOUND', 404);
    if (row.age_confirmed_at) return;
    await tx.prepare('UPDATE hq_connector_credentials SET age_confirmed_at = ?, age_confirmed_by = ? WHERE id = ? AND workspace_id = ? AND age_confirmed_at IS NULL')
      .run(now.toISOString(), userId, connectorId, workspaceId);
  });
}

export async function listHqConnectors(db, workspaceId) {
  await ensureHqSchema(db);
  const rows = await db
    .prepare(
      'SELECT id, provider, masked_prefix, created_at, age_confirmed_at, last_polled_at, last_error, last_error_at FROM hq_connector_credentials WHERE workspace_id = ? ORDER BY provider'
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
    await lockHqWorkspace(tx, workspaceId, auditActor);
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

const credentialVersion = (row) => crypto.createHash('sha256').update(row.ciphertext).digest('hex');

/** Snapshot identity only. Re-saving a key normally changes the id, but also detect in-place replacements. */
export async function listHqCollectionTargets(db, { pauseUnconfirmed = PAUSE_UNCONFIRMED_KEYS } = {}) {
  await ensureHqSchema(db);
  const filter = pauseUnconfirmed ? ' WHERE age_confirmed_at IS NOT NULL' : '';
  const rows = await db.prepare(`SELECT id, workspace_id, provider, ciphertext FROM hq_connector_credentials${filter}`).all();
  return rows.map((row) => ({
    id: row.id, workspaceId: row.workspace_id, provider: row.provider, version: credentialVersion(row),
  }));
}

async function currentCredential(db, { id, workspaceId, provider, version }, lock = false) {
  const suffix = lock && db.dialect === 'postgres' ? ' FOR UPDATE' : '';
  const row = await db.prepare(
    `SELECT provider, ciphertext, last_polled_at, last_error_at FROM hq_connector_credentials WHERE id = ? AND workspace_id = ?${suffix}`
  ).get(id, workspaceId);
  return row?.provider === provider && credentialVersion(row) === version ? row : null;
}

export async function hqCollectionState(db, target, lock = false) {
  const row = await currentCredential(db, target, lock);
  return row && { last_polled_at: row.last_polled_at, last_error_at: row.last_error_at };
}

export async function withHqConnectorKey(db, target, env, request) {
  const row = await currentCredential(db, target);
  if (!row) return null;
  const adminKey = decryptCredentialSecret(row.ciphertext, hqCryptoEnv(env), aadFor(target.workspaceId, target.provider));
  if (!adminKey) throw new HqError('CONNECTOR_DECRYPT_FAILED', 503);
  return request(adminKey, row.last_polled_at);
}

/** Check decryptability for diagnostics without returning credentials. */
export async function loadDecryptedHqConnectors(db, env = process.env, options = {}) {
  const connectors = [];
  const failures = [];
  for (const target of await listHqCollectionTargets(db, options)) {
    const { id, workspaceId, provider } = target;
    try {
      if (await withHqConnectorKey(db, target, env, () => true)) connectors.push({ id, workspaceId, provider });
    } catch (err) {
      if (err.code !== 'CONNECTOR_DECRYPT_FAILED') throw err;
      failures.push({ connectorId: id, workspaceId, code: err.code });
    }
  }
  return { connectors, failures };
}
