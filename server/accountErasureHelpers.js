/**
 * server/accountErasureHelpers.js
 * ---------------------------------------------------------------------------
 * Extra PIPA / App Store 5.1.1(v) / Google Play account-deletion steps used by
 * DELETE /api/auth/account (server/routes/authAccountProfileRoutes.js):
 *  - shared-closet invitations addressed to the deleted user
 *  - content-addressed VTON render cache entries named by the user's own jobs
 */
import db, { storage } from './db.js';
import { invalidateVtonCacheEntry, resolveVtonCacheOwnerPrefix } from './vtonService.js';

/**
 * Shared-closet invitations other members sent TO the deleted user keep the
 * inviter's history, but must not keep the deleted user's email or user id.
 * Pending invites addressed to their email are removed outright.
 */
export async function purgeInvitationsAddressedToUser(userId, userEmail) {
  const cleanEmail = String(userEmail || '').trim().toLowerCase();
  if (cleanEmail) {
    await db
      .prepare("DELETE FROM closet_invitations WHERE status = 'pending' AND lower(invitee_email) = ?")
      .run(cleanEmail);
  }
  await db
    .prepare(
      `UPDATE closet_invitations SET accepted_by_user_id = NULL, invitee_email = NULL
       WHERE accepted_by_user_id = ? OR (? != '' AND lower(invitee_email) = ?)`
    )
    .run(userId, cleanEmail, cleanEmail);
}

const VTON_CACHE_KEY_RE = /^(combo|base)-[0-9a-f]{64}$/;
const VTON_SCOPED_CACHE_KEY_RE = /^(u-[a-zA-Z0-9_-]{1,64})\/(combo|base)-[0-9a-f]{64}$/;
const VTON_HASH_RE = /^[0-9a-f]{64}$/;

function collectCacheKeysFromValue(value, out, ownerPrefix = null, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return;
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === 'string' && /cachekey$/i.test(key)) {
      if (VTON_CACHE_KEY_RE.test(child)) {
        out.add(child);
      } else if (ownerPrefix) {
        const scopedMatch = VTON_SCOPED_CACHE_KEY_RE.exec(child);
        if (scopedMatch && scopedMatch[1] === ownerPrefix) {
          out.add(child);
        }
      }
    } else if (typeof child === 'string' && /^(base|combo)Hash$/.test(key) && VTON_HASH_RE.test(child)) {
      // The base-model render (user's own body/face) is cached separately from the combo look
      const flatKey = `${key === 'baseHash' ? 'base' : 'combo'}-${child}`;
      out.add(flatKey);
      if (ownerPrefix) {
        out.add(`${ownerPrefix}/${flatKey}`);
      }
    } else if (child && typeof child === 'object') {
      collectCacheKeysFromValue(child, out, ownerPrefix, depth + 1);
    }
  }
}

/**
 * VTON renders are cached under content hashes (`combo-<sha256>`) or owner-scoped
 * hashes (`u-<id>/combo-<sha256>`), not under the closet key, so the closet-prefix
 * sweep cannot find them. The user's own job results name the cache keys, so collect
 * them before vton_jobs rows are deleted.
 */
export async function collectUserVtonCacheKeys(userId) {
  const keys = new Set();
  const ownerPrefix = resolveVtonCacheOwnerPrefix(userId);
  let rows = [];
  try {
    // Nested transaction (SAVEPOINT) so a missing optional table cannot abort the outer purge
    rows = await db.transaction(() =>
      db.prepare('SELECT result_json FROM vton_jobs WHERE user_id = ?').all(userId)
    );
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code !== '42P01' && !/no such table/i.test(msg)) throw err;
  }
  for (const row of rows || []) {
    if (!row?.result_json) continue;
    try {
      collectCacheKeysFromValue(JSON.parse(String(row.result_json)), keys, ownerPrefix);
    } catch {
      // ignore malformed job result JSON
    }
  }
  return Array.from(keys);
}

export async function purgeVtonCacheKeys(cacheKeys) {
  for (const cacheKey of cacheKeys || []) {
    invalidateVtonCacheEntry(cacheKey);
    try {
      await storage.deleteVtonCacheKey?.(`${cacheKey}.json`);
    } catch (err) {
      console.warn('[AccountPurge] Failed to delete VTON cache entry:', err?.message || err);
    }
  }
}
