/**
 * Office platform persistence: schema bootstrap, approval execution claims (DB row lock + in-process
 * fallback) and tenant pack records (DB first, JSON file fallback).
 */
import { createServerLogger } from '../serverLogger.js';
import fs from 'node:fs';
import path from 'node:path';

const serverLog = createServerLogger('officePlatformRouter');

export function createOfficePlatformPersistence(ctx) {
  const {
    dataDir,
    db,
    packRecords,
  } = ctx;

  let schemaReadyPromise = null;

  async function ensureDbSchema() {
    if (!db || typeof db.exec !== 'function') return;
    if (!schemaReadyPromise) {
      schemaReadyPromise = (async () => {
        await db.exec(`
          CREATE TABLE IF NOT EXISTS office_platform_tenants (
            tenant_id TEXT PRIMARY KEY,
            state_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS office_platform_commands (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            agent_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            note TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            acked_at TEXT,
            ack_result TEXT
          );
          CREATE TABLE IF NOT EXISTS office_platform_packs (
            tenant_id TEXT PRIMARY KEY,
            pack_json TEXT NOT NULL,
            api_key_hash TEXT,
            read_token_hash TEXT,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS office_platform_approval_claims (
            approval_id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            status TEXT NOT NULL,
            claimed_at TEXT NOT NULL
          );
        `);
      })().catch((err) => {
        schemaReadyPromise = null;
        throw err;
      });
    }
    await schemaReadyPromise;
  }

  /** @type {Set<string>} */
  const inFlightApprovalClaims = new Set();

  async function acquireApprovalExecutionClaim(tenantId, approvalId) {
    if (inFlightApprovalClaims.has(approvalId)) return false;
    inFlightApprovalClaims.add(approvalId);
    if (db && typeof db.prepare === 'function') {
      try {
        await ensureDbSchema();
        const res = await db
          .prepare(
            `INSERT OR IGNORE INTO office_platform_approval_claims (approval_id, tenant_id, status, claimed_at)
             VALUES (?, ?, 'executing', ?)`
          )
          .run(approvalId, tenantId, new Date().toISOString());
        if (Number(res?.changes || 0) !== 1) {
          inFlightApprovalClaims.delete(approvalId);
          return false;
        }
      } catch (err) {
        inFlightApprovalClaims.delete(approvalId);
        throw err;
      }
    }
    return true;
  }

  async function finalizeApprovalExecutionClaim(approvalId, succeeded) {
    try {
      if (db && typeof db.prepare === 'function') {
        await ensureDbSchema();
        if (succeeded) {
          await db
            .prepare(`UPDATE office_platform_approval_claims SET status = 'executed' WHERE approval_id = ?`)
            .run(approvalId);
        } else {
          await db.prepare('DELETE FROM office_platform_approval_claims WHERE approval_id = ?').run(approvalId);
        }
      }
    } finally {
      inFlightApprovalClaims.delete(approvalId);
    }
  }

  async function getStoredPackRecord(tenantId) {
    if (packRecords.has(tenantId)) return packRecords.get(tenantId);
    if (db && typeof db.prepare === 'function') {
      try {
        await ensureDbSchema();
        const row = await db
          .prepare(
            'SELECT tenant_id, pack_json, api_key_hash, read_token_hash, updated_at FROM office_platform_packs WHERE tenant_id = ?'
          )
          .get(tenantId);
        if (row?.pack_json) {
          const rec = {
            tenantId: String(row.tenant_id),
            pack: JSON.parse(String(row.pack_json)),
            apiKeyHash: row.api_key_hash ? String(row.api_key_hash) : null,
            readTokenHash: row.read_token_hash ? String(row.read_token_hash) : null,
            updatedAtIso: String(row.updated_at || new Date().toISOString()),
          };
          packRecords.set(tenantId, rec);
          return rec;
        }
      } catch (err) {
        serverLog.warn('db_pack_lookup_warning', err);
        // non-fatal DB pack lookup warning
      }
    } else if (dataDir) {
      const file = path.join(dataDir, `pack-${tenantId}.json`);
      if (fs.existsSync(file)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (parsed?.pack) {
            packRecords.set(tenantId, parsed);
            return parsed;
          }
        } catch {
          // ignore corrupt pack cache
        }
      }
    }
    return null;
  }

  async function saveStoredPackRecord(tenantId, { pack, apiKeyHash = null, readTokenHash = null }) {
    const existing = await getStoredPackRecord(tenantId);
    const nowIso = new Date().toISOString();
    const rec = {
      tenantId,
      pack,
      apiKeyHash: apiKeyHash !== undefined && apiKeyHash !== null ? apiKeyHash : existing?.apiKeyHash ?? null,
      readTokenHash:
        readTokenHash !== undefined && readTokenHash !== null ? readTokenHash : existing?.readTokenHash ?? null,
      updatedAtIso: nowIso,
    };
    const packJson = JSON.stringify(pack);
    packRecords.set(tenantId, rec);

    if (db && typeof db.prepare === 'function') {
      await ensureDbSchema();
      const row = await db
        .prepare('SELECT tenant_id FROM office_platform_packs WHERE tenant_id = ?')
        .get(tenantId);
      if (row) {
        await db
          .prepare(
            'UPDATE office_platform_packs SET pack_json = ?, api_key_hash = ?, read_token_hash = ?, updated_at = ? WHERE tenant_id = ?'
          )
          .run(packJson, rec.apiKeyHash, rec.readTokenHash, nowIso, tenantId);
      } else {
        await db
          .prepare(
            'INSERT INTO office_platform_packs (tenant_id, pack_json, api_key_hash, read_token_hash, updated_at) VALUES (?, ?, ?, ?, ?)'
          )
          .run(tenantId, packJson, rec.apiKeyHash, rec.readTokenHash, nowIso);
      }
      return rec;
    }

    if (dataDir) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(path.join(dataDir, `pack-${tenantId}.json`), JSON.stringify(rec));
      } catch (err) {
        serverLog.warn('disk_write_warning', err);
        // non-fatal disk write warning
      }
    }
    return rec;
  }

  return { ensureDbSchema, acquireApprovalExecutionClaim, finalizeApprovalExecutionClaim, getStoredPackRecord, saveStoredPackRecord };
}
