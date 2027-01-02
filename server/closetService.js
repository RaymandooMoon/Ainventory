/**
 * server/closetService.js
 * ---------------------------------------------------------------------------
 * Canonical domain service for:
 *  - Normalized closets (`personal` | `shared` | `wishlist`), members, and invitations
 *  - Strict 1-per-user private wishlist closet (`wishlist_u<userId>`) isolation
 *  - Shared closet invite (`invite`) and merge (`merge`) ACID transactions
 *  - Unified closet authorization helper shared by `api.js`, `vtonRouter.js`, and `start.js`
 *  - Wishlist garment promotion into a real personal or shared closet
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { eraseOwnedGarmentChanges, forgetEarlierOwnersValues } from './garmentChangeHistoryService.js';
import { clearNonMemberLifeEventDetails } from './garmentLifeEventService.js';
import { hasPermission, SITE_DEMO_ROLE_CODE, storedUserHasPermission } from './rbac.js';
import { getSeoulTodayIso } from '../src/shared/garmentLifePolicy.js';
import { areUploadsUsableInCloset, releaseDepartedCheckPictures } from './uploadAccess.js';

export const CLOSET_ACCESS_REVOKED_CODE = 'CLOSET_ACCESS_REVOKED';
export const CLOSET_ACCESS_REVOKED_MESSAGE_KO =
  '공유 옷장에서 나갔거나 권한이 바뀌어 저장하지 못했습니다.';
export const CLOSET_ACCESS_REVOKED_MESSAGE_EN =
  'Not saved: you are no longer in this shared closet, or your role changed.';
export const GARMENT_WRITE_CONFLICT_CODE = 'GARMENT_MOVED_CONFLICT';
export const GARMENT_WRITE_CONFLICT_MESSAGE_KO =
  '옷이 다른 옷장으로 옮겨져 저장하지 못했습니다. 다시 시도해 주세요.';
export const GARMENT_WRITE_CONFLICT_MESSAGE_EN =
  'Not saved: this item was moved to another closet. Please try again.';
export const WISHLIST_PROMOTE_CONFLICT_CODE = 'WISHLIST_PROMOTE_CONFLICT';
export const WISHLIST_PROMOTE_CONFLICT_MESSAGE_KO =
  '이미 구매 완료로 이동된 아이템입니다.';

/**
 * Checks whether a garment already left this member's wishlist into a real closet they may read.
 * @param {any} garment
 * @param {number | string} userId
 * @param {string} myWishlistKey
 * @param {string[]} realClosets
 * @returns {boolean}
 */
export function isAlreadyPromotedMemberGarment(garment, userId, myWishlistKey, realClosets) {
  const ownerCloset = String(garment?.closet_owner || '').trim();
  if (!ownerCloset || ownerCloset === myWishlistKey || ownerCloset === 'sample') return false;
  if (isWishlistClosetKey(ownerCloset)) return false;
  if (!Array.isArray(realClosets) || !realClosets.includes(ownerCloset)) return false;
  const ownerUserId = Number(garment?.owner_user_id);
  return Number.isInteger(ownerUserId) && ownerUserId > 0 && ownerUserId === Number(userId);
}
export const OUTFIT_MOVE_CHOICE_NEEDED_CODE = 'OUTFIT_MOVE_CHOICE_NEEDED';
export const OUTFIT_MOVE_CHOICE_NEEDED_MESSAGE_KO =
  '이 옷이 들어 있는 코디를 공유 옷장으로 함께 옮길지 선택해 주세요.';
export const LEAVE_PLAN_CHANGED_CODE = 'LEAVE_PLAN_CHANGED';
export const LEAVE_PLAN_CHANGED_MESSAGE_KO =
  '그사이 옷장이 바뀌었어요. 바뀐 내용을 다시 확인해 주세요.';
export const LEAVE_PLAN_CHANGED_MESSAGE_EN =
  'The closet changed in the meantime. Please check again.';
const INVITE_EMAIL_MISMATCH_CODE = 'INVITE_EMAIL_MISMATCH';
const INVITE_EMAIL_MISMATCH_MESSAGE_KO =
  '이 초대는 다른 이메일 주소로 보낸 초대입니다. 초대받은 이메일로 만든 계정으로 로그인하거나, 초대한 분께 새 링크를 요청해 주세요.';

const CLOSET_ROLE_RANK = Object.freeze({
  viewer: 1,
  editor: 2,
  owner: 3,
});

const closetWriteTxStore = new AsyncLocalStorage();

class GarmentMovedRetryError extends Error {
  /** @param {string | null} [nextClosetKey] */
  constructor(nextClosetKey = null) {
    super('GARMENT_MOVED_RETRY');
    this.name = 'GarmentMovedRetryError';
    this.nextClosetKey = nextClosetKey;
  }
}

class InviteAcceptConflictError extends Error {
  constructor() {
    super('INVITE_ACCEPT_CONFLICT');
    this.name = 'InviteAcceptConflictError';
  }
}

/**
 * @param {string} [message]
 * @returns {Error & { status: number; code: string; errorEn: string }}
 */
export function createGarmentWriteConflictError(message) {
  return Object.assign(new Error(message || GARMENT_WRITE_CONFLICT_MESSAGE_KO), {
    status: 409,
    code: GARMENT_WRITE_CONFLICT_CODE,
    errorEn: GARMENT_WRITE_CONFLICT_MESSAGE_EN,
  });
}

/**
 * @param {any} err
 * @returns {boolean}
 */
export function isGarmentWriteConflictError(err) {
  return Boolean(err && err.code === GARMENT_WRITE_CONFLICT_CODE);
}

/**
 * @param {string | null} [nextClosetKey]
 * @returns {Error}
 */
export function createGarmentMovedRetryError(nextClosetKey = null) {
  return new GarmentMovedRetryError(nextClosetKey);
}

function requiredClosetRoleRank(need) {
  const key = String(need || 'editor').trim().toLowerCase();
  if (key === 'owner') return CLOSET_ROLE_RANK.owner;
  if (key === 'viewer' || key === 'read') return CLOSET_ROLE_RANK.viewer;
  return CLOSET_ROLE_RANK.editor;
}

/**
 * @param {string} [message]
 * @returns {Error & { status: number; code: string; errorEn: string }}
 */
export function createClosetAccessRevokedError(message) {
  return Object.assign(new Error(message || CLOSET_ACCESS_REVOKED_MESSAGE_KO), {
    status: 403,
    code: CLOSET_ACCESS_REVOKED_CODE,
    errorEn: CLOSET_ACCESS_REVOKED_MESSAGE_EN,
  });
}

/**
 * @param {any} err
 * @returns {boolean}
 */
export function isClosetAccessRevokedError(err) {
  return Boolean(err && err.code === CLOSET_ACCESS_REVOKED_CODE);
}

/**
 * Returns true when `closetKey` belongs strictly to `user` as an unshared personal
 * or private wishlist closet, so `withClosetWrite` can skip the membership query.
 * @param {any} user
 * @param {any} userClosetAuth
 * @param {string | null | undefined} closetKey
 * @returns {boolean}
 */
export function isOwnedPersonalCloset(user, userClosetAuth, closetKey) {
  const cleanCloset = String(closetKey || '').trim();
  const uid = Number(user?.id || 0);
  if (!cleanCloset || !Number.isInteger(uid) || uid <= 0) return false;
  if (cleanCloset === 'sample' || isSharedClosetKey(cleanCloset)) return false;
  if (isWishlistClosetKey(cleanCloset)) {
    return cleanCloset === buildWishlistClosetKey(uid);
  }
  const defaultCloset = String(user?.defaultCloset || user?.default_closet || '').trim();
  if (defaultCloset && cleanCloset === defaultCloset) {
    if (
      Array.isArray(userClosetAuth?.sharedClosets) &&
      userClosetAuth.sharedClosets.includes(cleanCloset)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

const NOBODY_ELSE_IN_CLOSET_SQL = `NOT EXISTS (
  SELECT 1 FROM closet_members cm
  JOIN closets c ON c.id = cm.closet_id
  WHERE c.closet_key = garments.closet_owner AND cm.user_id != ?
)`;

/**
 * Starter items that a member may clear: their own, and rows from before owners were recorded
 * only while nobody else is in the closet. Takes the user id twice, like MERGE_ROW_SQL.
 */
export const OWN_STARTER_ROW_SQL = `(owner_user_id = ? OR (owner_user_id IS NULL AND ${NOBODY_ELSE_IN_CLOSET_SQL}))`;

/** What an invite merge takes along: everything when alone, otherwise only the member's own. */
const MERGE_ROW_SQL = `(owner_user_id = ? OR ${NOBODY_ELSE_IN_CLOSET_SQL})`;

/**
 * @param {any} req
 * @param {string | null | undefined} closetKey
 * @param {string} [need]
 * @param {Record<string, any>} [extra]
 */
export function buildClosetWriteOptions(req, closetKey, need = 'editor', extra = {}) {
  return {
    userId: req?.user?.id,
    closetKey,
    need,
    role: req?.user?.role || null,
    defaultCloset: req?.user?.defaultCloset || null,
    skipMembershipCheck: isOwnedPersonalCloset(req?.user, req?.userClosetAuth, closetKey),
    ...extra,
  };
}

// Lock order in this file: closets -> closet_invitations -> closet_members -> garments.
// withClosetWrite and withGarmentWrite keep member before garment and need no closet lock.
async function verifyClosetMembershipForWrite(
  conn,
  { userId, closetKey, neededRank, role, defaultCloset }
) {
  const lockClause = conn?.dialect === 'postgres' ? ' FOR SHARE OF cm' : '';
  const memberRow = await conn
    .prepare(
      `SELECT cm.closet_id, cm.user_id, cm.role, c.closet_type, c.created_by_user_id
       FROM closet_members cm
       JOIN closets c ON c.id = cm.closet_id
       WHERE c.closet_key = ? AND cm.user_id = ?${lockClause}`
    )
    .get(closetKey, userId);

  if (memberRow) {
    if (
      memberRow.closet_type === 'personal' &&
      Number(memberRow.created_by_user_id) === userId
    ) {
      return CLOSET_ROLE_RANK.owner;
    }
    const actualRank =
      CLOSET_ROLE_RANK[String(memberRow.role || '').trim().toLowerCase()] || 0;
    if (actualRank < neededRank) {
      throw createClosetAccessRevokedError();
    }
    return actualRank;
  }

  const closetRow = await conn
    .prepare('SELECT id, closet_type, created_by_user_id FROM closets WHERE closet_key = ?')
    .get(closetKey);

  if (closetRow) {
    if (closetRow.closet_type === 'shared') {
      throw createClosetAccessRevokedError();
    }
    if (
      closetRow.closet_type === 'personal' &&
      Number(closetRow.created_by_user_id) === userId
    ) {
      return CLOSET_ROLE_RANK.owner;
    }
  }

  // Backward-compatible access for unshared demo couple closets ('husband' / 'wife') and admin.
  if (closetKey === 'husband' || closetKey === 'wife') {
    let effectiveRole = role ? String(role).trim() : null;
    let effectiveDefault = defaultCloset ? String(defaultCloset).trim() : null;
    if (!effectiveRole && !effectiveDefault) {
      const uRow = await conn
        .prepare('SELECT role, default_closet FROM users WHERE id = ?')
        .get(userId);
      effectiveRole = uRow?.role ? String(uRow.role).trim() : null;
      effectiveDefault = uRow?.default_closet ? String(uRow.default_closet).trim() : null;
    }
    if (
      effectiveRole === 'admin' ||
      effectiveDefault === 'husband' ||
      effectiveDefault === 'wife'
    ) {
      return CLOSET_ROLE_RANK.editor;
    }
  }

  if (!closetRow && !isSharedClosetKey(closetKey) && closetKey !== 'sample') {
    let effectiveDefault = defaultCloset ? String(defaultCloset).trim() : null;
    if (!effectiveDefault) {
      const uRow = await conn
        .prepare('SELECT default_closet FROM users WHERE id = ?')
        .get(userId);
      effectiveDefault = uRow?.default_closet ? String(uRow.default_closet).trim() : null;
    }
    if (effectiveDefault && effectiveDefault === closetKey) {
      return CLOSET_ROLE_RANK.owner;
    }
  }

  throw createClosetAccessRevokedError();
}

/**
 * Re-verifies write permission inside a DB transaction before executing `run(tx)`.
 *  - PostgreSQL: acquires `FOR SHARE OF cm` on `closet_members` first.
 *  - SQLite: `db.transaction` begins with `BEGIN IMMEDIATE;` (write lock first).
 *  - Reuses an active `withClosetWrite` transaction (or explicit `tx`) without nesting.
 *  - Skips the membership query when `closetKey` is the user's own wishlist or `skipMembershipCheck` is true.
 *
 * @param {any} db
 * @param {{
 *   userId: number | string | null | undefined;
 *   closetKey: string | null | undefined;
 *   need?: string;
 *   tx?: any;
 *   role?: string | null;
 *   defaultCloset?: string | null;
 *   skipMembershipCheck?: boolean;
 * }} options
 * @param {(tx: any) => Promise<any> | any} run
 */
export async function withClosetWrite(db, options, run) {
  if (typeof run !== 'function') {
    throw new TypeError('withClosetWrite requires a run callback function');
  }
  const {
    userId,
    closetKey,
    need = 'editor',
    tx = undefined,
    role = null,
    defaultCloset = null,
    skipMembershipCheck = false,
  } = options || {};
  const cleanCloset = String(closetKey || '').trim();
  const uid = Number(userId);
  const neededRank = requiredClosetRoleRank(need);
  const verifyKey = `${uid}:${cleanCloset}`;

  const executeWithConn = async (conn, state) => {
    if (!cleanCloset || !Number.isInteger(uid) || uid <= 0) {
      throw createClosetAccessRevokedError();
    }
    if (isWishlistClosetKey(cleanCloset)) {
      if (cleanCloset !== buildWishlistClosetKey(uid)) {
        throw createClosetAccessRevokedError();
      }
      return run(conn);
    }
    if (skipMembershipCheck) {
      return run(conn);
    }
    const cachedRank = state?.checkedRanks?.get(verifyKey);
    if (cachedRank !== undefined && cachedRank >= neededRank) {
      return run(conn);
    }
    const verifiedRank = await verifyClosetMembershipForWrite(conn, {
      userId: uid,
      closetKey: cleanCloset,
      neededRank,
      role,
      defaultCloset,
    });
    if (state?.checkedRanks) {
      state.checkedRanks.set(verifyKey, Math.max(cachedRank || 0, verifiedRank));
    }
    return run(conn);
  };

  if (tx) {
    const active = closetWriteTxStore.getStore();
    return executeWithConn(tx, active && active.db === db ? active : null);
  }

  const active = closetWriteTxStore.getStore();
  if (active && active.db === db) {
    return executeWithConn(active.tx, active);
  }

  const runTx =
    typeof db?.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  return runTx(async (conn) => {
    const txConn = conn || db;
    const nextState = { db, tx: txConn, checkedRanks: new Map() };
    return closetWriteTxStore.run(nextState, () => executeWithConn(txConn, nextState));
  });
}

/**
 * Runs a write targeting an existing garment with deadlock-free lock ordering:
 *  1) Reads `garments.closet_owner` without a lock inside the transaction.
 *  2) Locks that closet's membership row first (member before garment; no closet lock needed).
 *  3) Locks the garment row (`FOR UPDATE` on PostgreSQL; SQLite transactions are already serial).
 *  4) If the garment moved or disappeared between steps 1 and 3 (or `task` signals a 0-row write
 *     via `createGarmentMovedRetryError()`), rolls back and restarts with the new closet
 *     up to 3 times before throwing 409 `GARMENT_MOVED_CONFLICT`; unauthorized new closets throw 403.
 *
 * @param {any} db
 * @param {{ user?: any; userClosetAuth?: any }} reqOrCtx
 * @param {number | string} garmentId
 * @param {(conn: any, garment: Record<string, any>, closetOwner: string) => Promise<any> | any} task
 * @param {{
 *   need?: string;
 *   beforeGarmentLock?: ((conn: any, closetOwner: string) => Promise<void>) | null;
 * }} [options]
 * @returns {Promise<{ notFound: true } | { notFound: false; closetOwner: string; value: any }>}
 */
export async function withGarmentWrite(db, reqOrCtx, garmentId, task, options = {}) {
  if (typeof task !== 'function') {
    throw new TypeError('withGarmentWrite requires a task callback function');
  }
  const gid = Number(garmentId);
  const user = reqOrCtx?.user || null;
  const userClosetAuth = reqOrCtx?.userClosetAuth || null;
  const need = options?.need || 'editor';
  const beforeGarmentLock =
    typeof options?.beforeGarmentLock === 'function' ? options.beforeGarmentLock : null;
  const maxAttempts = 3;

  const runTx =
    typeof db?.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await runTx(async (tx) => {
        const conn = tx || db;
        // 1. Read the garment's closet without a lock.
        const unlocked = await conn
          .prepare('SELECT closet_owner FROM garments WHERE id = ?')
          .get(gid);
        if (!unlocked) {
          return { notFound: true };
        }
        const unlockedCloset = String(unlocked.closet_owner || '').trim();

        // 2. Lock the membership row of that closet first (member before garment; no closet lock needed).
        await withClosetWrite(
          db,
          {
            userId: user?.id,
            closetKey: unlockedCloset,
            need,
            tx: conn,
            role: user?.role || null,
            defaultCloset: user?.defaultCloset || user?.default_closet || null,
            skipMembershipCheck: userClosetAuth
              ? isOwnedPersonalCloset(user, userClosetAuth, unlockedCloset)
              : false,
          },
          () => undefined
        );

        if (beforeGarmentLock) {
          await beforeGarmentLock(conn, unlockedCloset);
        }

        // 3. Lock the garment row (PostgreSQL only; SQLite transactions are already serial).
        const lockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
        const lockedGarment = await conn
          .prepare(`SELECT * FROM garments WHERE id = ?${lockClause}`)
          .get(gid);

        // 4. If the row is gone or moved since step 1, roll back and restart.
        if (!lockedGarment) {
          throw new GarmentMovedRetryError(null);
        }
        const lockedCloset = String(lockedGarment.closet_owner || '').trim();
        if (lockedCloset !== unlockedCloset) {
          throw new GarmentMovedRetryError(lockedCloset);
        }

        // 5. Run the write with the locked garment row and verified closet owner.
        const value = await task(conn, lockedGarment, lockedCloset);
        return { notFound: false, closetOwner: lockedCloset, value };
      });
    } catch (err) {
      if (err instanceof GarmentMovedRetryError) {
        if (attempt < maxAttempts) {
          continue;
        }
        throw createGarmentWriteConflictError();
      }
      throw err;
    }
  }
  throw createGarmentWriteConflictError();
}

export const INVITATION_TTL_DAYS = 7;
export const INVITATION_TTL_MS = INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000;
export const VALID_INVITE_MODES = new Set(['invite', 'merge']);
export const VALID_INVITE_CHANNELS = new Set(['email', 'message', 'link']);
export const VALID_OWNERSHIP_SCOPES = new Set(['personal', 'shared']);
export const VALID_WISHLIST_PRIORITIES = new Set(['high', 'medium', 'low']);

export function buildWishlistClosetKey(userId) {
  const num = Number(userId);
  if (!Number.isInteger(num) || num <= 0) return null;
  return `wishlist_u${num}`;
}

export function isWishlistClosetKey(closetKey) {
  return /^wishlist_u\d+$/.test(String(closetKey || '').trim());
}

export function isSharedClosetKey(closetKey) {
  return /^shared_[a-zA-Z0-9_-]{4,64}$/.test(String(closetKey || '').trim());
}

export function hashInviteToken(rawToken) {
  return crypto
    .createHash('sha256')
    .update(`ainventory-closet-invite-v1:${String(rawToken || '').trim()}`)
    .digest('hex');
}

export function generateInviteToken() {
  const rawToken = crypto.randomBytes(24).toString('base64url');
  return {
    rawToken,
    tokenHash: hashInviteToken(rawToken),
  };
}

export function normalizeOwnershipScope(raw, fallback = 'personal') {
  const clean = String(raw || '').trim().toLowerCase();
  return VALID_OWNERSHIP_SCOPES.has(clean) ? clean : fallback;
}

export function normalizeWishlistPriority(raw, fallback = 'medium') {
  const clean = String(raw || '').trim().toLowerCase();
  return VALID_WISHLIST_PRIORITIES.has(clean) ? clean : fallback;
}

export function sanitizeClosetName(raw, fallback = '우리 옷장') {
  const clean = String(raw || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
  return clean || fallback;
}

export function sanitizeInviteBasePath(raw) {
  const clean = String(raw || '').trim();
  if (clean === '/app') return '/app';
  if (clean === '') return '';
  return '/app';
}

export async function ensureClosetSchemaAndBackfill(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS closets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_key TEXT UNIQUE NOT NULL,
      closet_type TEXT NOT NULL DEFAULT 'personal',
      name TEXT NOT NULL,
      created_by_user_id INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS closet_members (
      closet_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'editor',
      display_label TEXT DEFAULT NULL,
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (closet_id, user_id),
      FOREIGN KEY (closet_id) REFERENCES closets(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_closet_members_user ON closet_members(user_id);

    CREATE TABLE IF NOT EXISTS closet_invitations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT UNIQUE NOT NULL,
      closet_id INTEGER NOT NULL,
      inviter_user_id INTEGER NOT NULL,
      mode TEXT NOT NULL DEFAULT 'invite',
      channel TEXT NOT NULL DEFAULT 'link',
      invitee_email TEXT DEFAULT NULL,
      shared_closet_name TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      accepted_by_user_id INTEGER DEFAULT NULL,
      expires_at TEXT NOT NULL,
      accepted_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (closet_id) REFERENCES closets(id) ON DELETE CASCADE,
      FOREIGN KEY (inviter_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (accepted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_closet_invitations_closet ON closet_invitations(closet_id);
    CREATE INDEX IF NOT EXISTS idx_closet_invitations_inviter ON closet_invitations(inviter_user_id);
  `);

  const alterColumns = [
    'ALTER TABLE garments ADD COLUMN owner_user_id INTEGER DEFAULT NULL',
    "ALTER TABLE garments ADD COLUMN ownership_scope TEXT NOT NULL DEFAULT 'personal'",
    'ALTER TABLE garments ADD COLUMN source_closet_key TEXT DEFAULT NULL',
    "ALTER TABLE garments ADD COLUMN wishlist_url TEXT DEFAULT ''",
    "ALTER TABLE garments ADD COLUMN wishlist_priority TEXT DEFAULT 'medium'",
    'ALTER TABLE outfits ADD COLUMN includes_wishlist INTEGER NOT NULL DEFAULT 0',
  ];

  for (const stmt of alterColumns) {
    try {
      await db.exec(stmt);
    } catch {
      // Column already exists
    }
  }

  await db.exec('CREATE INDEX IF NOT EXISTS idx_garments_owner_closet ON garments (owner_user_id, closet_owner)');

  // Idempotent backfill for existing users
  const allUsers = await db
    .prepare('SELECT id, username, display_name, role, default_closet, closet_name FROM users')
    .all();

  for (const u of allUsers) {
    await ensureUserPersonalAndWishlistClosets(db, u);
  }
}

export async function isClosetKeyTaken(db, closetKey) {
  const key = String(closetKey || '').trim();
  if (!key) return true;
  if (key === 'sample' || key === 'husband' || key === 'wife') return true;
  const [ownerUser, closetRow] = await Promise.all([
    db.prepare('SELECT id FROM users WHERE default_closet = ?').get(key),
    db.prepare('SELECT id FROM closets WHERE closet_key = ?').get(key),
  ]);
  return Boolean(ownerUser || closetRow);
}

/**
 * Guarantees that every real (non-site-demo) user owns:
 *  1) Their personal real closet (`user.default_closet`)
 *  2) Exactly one private wishlist closet (`wishlist_u<userId>`)
 */
export async function ensureUserPersonalAndWishlistClosets(db, userRow) {
  if (!userRow || !Number.isInteger(Number(userRow.id)) || Number(userRow.id) <= 0) {
    return { personalCloset: null, wishlistCloset: null };
  }
  if (userRow.role === SITE_DEMO_ROLE_CODE || userRow.default_closet === 'sample') {
    return { personalCloset: null, wishlistCloset: null };
  }

  const userId = Number(userRow.id);
  const personalKey = String(userRow.default_closet || '').trim();
  const displayName = String(userRow.display_name || userRow.username || 'Member').trim();
  const personalName = sanitizeClosetName(userRow.closet_name || `${displayName}의 옷장`, '내 옷장');
  const wishlistKey = buildWishlistClosetKey(userId);

  let personalCloset = null;
  if (personalKey && personalKey !== 'sample') {
    await db
      .prepare(
        `INSERT OR IGNORE INTO closets (closet_key, closet_type, name, created_by_user_id)
         VALUES (?, 'personal', ?, ?)`
      )
      .run(personalKey, personalName, userId);

    personalCloset = await db
      .prepare('SELECT * FROM closets WHERE closet_key = ?')
      .get(personalKey);

    if (personalCloset) {
      let canClaimOwner = Number(personalCloset.created_by_user_id) === userId;
      if (!canClaimOwner && !personalCloset.created_by_user_id && personalCloset.closet_type === 'personal') {
        const otherMembers = await db
          .prepare('SELECT COUNT(*) AS cnt FROM closet_members WHERE closet_id = ? AND user_id != ?')
          .get(personalCloset.id, userId);
        canClaimOwner = Number(otherMembers?.cnt || 0) === 0;
      }
      if (canClaimOwner) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
             VALUES (?, ?, 'owner', ?)`
          )
          .run(personalCloset.id, userId, displayName);
      }
    }
  }

  let wishlistCloset = null;
  if (wishlistKey) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO closets (closet_key, closet_type, name, created_by_user_id)
         VALUES (?, 'wishlist', '사고 싶은 옷', ?)`
      )
      .run(wishlistKey, userId);

    wishlistCloset = await db
      .prepare('SELECT * FROM closets WHERE closet_key = ?')
      .get(wishlistKey);

    if (wishlistCloset) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
           VALUES (?, ?, 'owner', ?)`
        )
        .run(wishlistCloset.id, userId, displayName);
    }
  }

  return { personalCloset, wishlistCloset };
}

function getUnconditionalReadableClosets(userRow, resolvedRoleCode = null) {
  if (!userRow) return new Set(['sample']);
  const role = String(resolvedRoleCode || userRow.role || 'member').trim();
  if (role === SITE_DEMO_ROLE_CODE) return new Set(['sample']);

  const defaultCloset = String(userRow.default_closet || userRow.defaultCloset || '').trim();
  const userId = Number(userRow.id || 0);
  const set = new Set(['sample']);

  if (defaultCloset && defaultCloset !== 'sample') {
    set.add(defaultCloset);
  }
  if (role === 'admin' || defaultCloset === 'husband' || defaultCloset === 'wife') {
    set.add('husband');
    set.add('wife');
  }
  const wishlistKey = userId > 0 ? buildWishlistClosetKey(userId) : null;
  if (wishlistKey) {
    set.add(wishlistKey);
  }
  return set;
}

/**
 * Classifies read access for `closetKey` using the exact same rule as `getAuthorizedClosetsForUser`.
 * Closets outside the unconditional set require a live `closet_members` row (`closet_type != 'wishlist'`).
 * @param {any} userRow
 * @param {string | null | undefined} closetKey
 * @param {unknown} [resolvedRoleCode]
 * @returns {{ allowed: boolean; requiresMembershipCheck: boolean }}
 */
export function getClosetReadAccessCheck(userRow, closetKey, resolvedRoleCode = null) {
  const target = String(closetKey || '').trim();
  if (!target) return { allowed: false, requiresMembershipCheck: false };
  if (target !== 'sample' && Array.isArray(userRow?.permissions) && !hasPermission(userRow, 'closet:read_own')) {
    return { allowed: false, requiresMembershipCheck: false };
  }
  if (getUnconditionalReadableClosets(userRow, resolvedRoleCode).has(target)) {
    return { allowed: true, requiresMembershipCheck: false };
  }
  const role = String(resolvedRoleCode || userRow?.role || 'member').trim();
  const userId = Number(userRow?.id || 0);
  if (!userRow || role === SITE_DEMO_ROLE_CODE || userId <= 0 || isWishlistClosetKey(target)) {
    return { allowed: false, requiresMembershipCheck: false };
  }
  return { allowed: true, requiresMembershipCheck: true };
}

/**
 * Checks live read access for `closetKey` via `getAuthorizedClosetsForUser`.
 * @param {any} db
 * @param {any} userRow
 * @param {string | null | undefined} closetKey
 * @param {unknown} [resolvedRoleCode]
 */
export async function canUserReadCloset(db, userRow, closetKey, resolvedRoleCode = null) {
  const target = String(closetKey || '').trim();
  if (!target) return false;
  const authz = await getAuthorizedClosetsForUser(db, userRow, resolvedRoleCode);
  return authz.allReadable.includes(target);
}

// Uploads and overview requests can supply a database row without resolved permissions.
async function canReadMemberClosets(db, userRow) {
  return Array.isArray(userRow.permissions)
    ? hasPermission(userRow, 'closet:read_own')
    : storedUserHasPermission(db, userRow, 'closet:read_own');
}

/**
 * Single Source of Truth for closet access control across `api.js`, `vtonRouter.js`, and `start.js`.
 * Enforces:
 *  - `site_demo`: read-only `sample` only
 *  - Real users: own `personal` + joined `shared` closets + ONLY their own `wishlist_u<id>`
 *  - Demo couple (`husband` / `wife`) & `admin` backward-compatible rules preserved
 * @param {any} db
 * @param {any} userRow
 * @param {unknown} [resolvedRoleCode]
 */
export async function getAuthorizedClosetsForUser(db, userRow, resolvedRoleCode = null) {
  if (!userRow) {
    return {
      realClosets: ['sample'],
      sharedClosets: [],
      wishlistCloset: null,
      allReadable: ['sample'],
      allWritable: [],
    };
  }

  const role = String(resolvedRoleCode || userRow.role || 'member').trim();
  const defaultCloset = String(userRow.default_closet || userRow.defaultCloset || '').trim();
  const userId = Number(userRow.id || 0);

  if (role === SITE_DEMO_ROLE_CODE) {
    return {
      realClosets: ['sample'],
      sharedClosets: [],
      wishlistCloset: null,
      allReadable: ['sample'],
      allWritable: [],
    };
  }

  const wishlistKey = userId > 0 ? buildWishlistClosetKey(userId) : null;
  const memberClosets = userId > 0
    ? await db
        .prepare(
          `SELECT c.closet_key, c.closet_type, cm.role AS member_role
           FROM closet_members cm
           JOIN closets c ON c.id = cm.closet_id
           WHERE cm.user_id = ?`
        )
        .all(userId)
    : [];

  const unconditionalReadable = getUnconditionalReadableClosets(userRow, resolvedRoleCode);
  const realSet = new Set();
  const sharedSet = new Set();
  const writableSet = new Set();

  for (const key of unconditionalReadable) {
    if (key === 'sample' || (wishlistKey && key === wishlistKey)) continue;
    realSet.add(key);
    writableSet.add(key);
  }

  for (const row of memberClosets) {
    const key = String(row.closet_key || '').trim();
    if (!key) continue;
    // Strict 1-per-user wishlist isolation: never grant another user's wishlist key
    if (row.closet_type === 'wishlist' || isWishlistClosetKey(key)) {
      if (wishlistKey && key === wishlistKey) {
        writableSet.add(key);
      }
      continue;
    }
    realSet.add(key);
    const memberRank =
      CLOSET_ROLE_RANK[String(row.member_role || 'editor').trim().toLowerCase()] || 0;
    if (memberRank >= CLOSET_ROLE_RANK.editor) {
      writableSet.add(key);
    }
    if (row.closet_type === 'shared') {
      sharedSet.add(key);
    }
  }

  if (wishlistKey) {
    writableSet.add(wishlistKey);
  }

  const readableSet = new Set([...realSet, 'sample']);
  if (wishlistKey) {
    readableSet.add(wishlistKey);
  }

  const canRead = await canReadMemberClosets(db, userRow);
  return {
    realClosets: canRead ? Array.from(realSet) : [],
    sharedClosets: Array.from(sharedSet),
    wishlistCloset: canRead ? wishlistKey : null,
    allReadable: canRead ? Array.from(readableSet) : ['sample'],
    allWritable: Array.from(writableSet),
  };
}

/**
 * Loads the full closet overview for the authenticated user:
 *  - All accessible real closets (`personal` + `shared`) with member rosters and item counts
 *  - The user's single private wishlist closet with item count and total estimated budget
 *  - Pending invitations issued by the user or targeting closets they belong to
 */
export async function getUserClosetOverview(db, userRow) {
  if (!(await canReadMemberClosets(db, userRow))) {
    return { realClosets: [], wishlistCloset: null };
  }
  await ensureUserPersonalAndWishlistClosets(db, userRow);
  const userId = Number(userRow.id);
  const wishlistKey = buildWishlistClosetKey(userId);

  const joinedClosets = await db
    .prepare(
      `SELECT c.id, c.closet_key, c.closet_type, c.name, c.created_by_user_id, c.created_at,
              cm.role AS my_role, cm.joined_at
       FROM closet_members cm
       JOIN closets c ON c.id = cm.closet_id
       WHERE cm.user_id = ?
       ORDER BY CASE c.closet_type WHEN 'shared' THEN 0 WHEN 'personal' THEN 1 ELSE 2 END, c.id ASC`
    )
    .all(userId);

  const realClosets = [];
  let wishlistCloset = null;

  for (const row of joinedClosets) {
    const isWish = row.closet_type === 'wishlist' || isWishlistClosetKey(row.closet_key);
    if (isWish) {
      if (row.closet_key !== wishlistKey) continue;
      const stats = await db
        .prepare(
          `SELECT COUNT(*) AS cnt, COALESCE(SUM(price), 0) AS total_price
           FROM garments WHERE closet_owner = ?`
        )
        .get(row.closet_key);
      wishlistCloset = {
        id: Number(row.id),
        closetKey: row.closet_key,
        closetType: 'wishlist',
        name: row.name || '사고 싶은 옷',
        isPrivate: true,
        itemCount: Number(stats?.cnt || 0),
        totalPrice: Number(stats?.total_price || 0),
      };
      continue;
    }

    const members = await db
      .prepare(
        `SELECT cm.user_id, cm.role, cm.display_label, cm.joined_at,
                u.username, u.display_name
         FROM closet_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.closet_id = ?
         ORDER BY CASE cm.role WHEN 'owner' THEN 0 ELSE 1 END, cm.joined_at ASC`
      )
      .all(row.id);

    let myItemCount = 0;
    let othersItemCount = 0;
    let itemCount = 0;
    let leaveDestinationClosetKey = null;
    let leaveDestinationClosetName = null;
    let leaveKeepsCloset = false;
    let leavePlan = null;
    if (row.closet_type === 'shared') {
      const garmentRows = await db
        .prepare('SELECT id, owner_user_id, ownership_scope FROM garments WHERE closet_owner = ? ORDER BY id ASC')
        .all(row.closet_key);
      itemCount = garmentRows.length;
      for (const g of garmentRows) {
        if (g.owner_user_id !== null && g.owner_user_id !== undefined && Number(g.owner_user_id) === userId) {
          myItemCount += 1;
        } else {
          othersItemCount += 1;
        }
      }
      const previewDest = await findPrivateDestinationCloset(
        db,
        userId,
        row.closet_key,
        userRow.default_closet
      );
      const planInput = buildLeavePlanInput({
        userId,
        closetKey: row.closet_key,
        memberIds: members.map((m) => Number(m.user_id)),
        destinationClosetKey: previewDest ? previewDest.closet_key : null,
        garments: garmentRows,
        reclaimOwnedItems: true,
      });
      leaveKeepsCloset = planInput.keepsClosetAsPersonal;
      leaveDestinationClosetKey = planInput.destinationClosetKey;
      leaveDestinationClosetName = previewDest
        ? previewDest.name
        : leaveKeepsCloset
          ? row.name
          : null;
      leavePlan = computeLeavePlanToken(planInput);
    } else {
      const countRow = await db
        .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
        .get(row.closet_key);
      itemCount = Number(countRow?.cnt || 0);
      myItemCount = itemCount;
    }

    const pendingInvites = await db
      .prepare(
        `SELECT id, inviter_user_id, mode, channel, invitee_email, shared_closet_name, status, expires_at, created_at
         FROM closet_invitations
         WHERE closet_id = ? AND status = 'pending' AND expires_at > ?
         ORDER BY id DESC LIMIT 10`
      )
      .all(row.id, new Date().toISOString());
    const isClosetOwner = String(row.my_role || '').trim().toLowerCase() === 'owner';

    realClosets.push({
      id: Number(row.id),
      closetKey: row.closet_key,
      closetType: row.closet_type === 'shared' ? 'shared' : 'personal',
      name: row.name,
      myRole: row.my_role,
      isDefaultPersonal: row.closet_key === userRow.default_closet,
      itemCount,
      myItemCount,
      othersItemCount,
      ...(row.closet_type === 'shared'
        ? {
            leaveDestinationClosetKey,
            leaveDestinationClosetName,
            leaveKeepsCloset,
            leave_plan: leavePlan,
          }
        : {}),
      memberCount: members.length,
      members: members.map((m) => ({
        userId: Number(m.user_id),
        username: m.username,
        displayName: m.display_label || m.display_name || m.username,
        role: m.role,
        isMe: Number(m.user_id) === userId,
        joinedAt: m.joined_at,
      })),
      pendingInvitations: pendingInvites.map((inv) => {
        const canSeeInvitee = Number(inv.inviter_user_id) === userId || isClosetOwner;
        if (!canSeeInvitee) {
          return {
            id: Number(inv.id),
            mode: inv.mode,
            channel: inv.channel,
            sharedClosetName: inv.shared_closet_name || null,
            inviteeHidden: true,
            expiresAt: inv.expires_at,
            createdAt: inv.created_at,
          };
        }
        return {
          id: Number(inv.id),
          mode: inv.mode,
          channel: inv.channel,
          inviteeEmail: inv.invitee_email || null,
          sharedClosetName: inv.shared_closet_name || null,
          inviteeHidden: false,
          expiresAt: inv.expires_at,
          createdAt: inv.created_at,
        };
      }),
    });
  }

  return {
    realClosets,
    wishlistCloset: wishlistCloset || {
      id: 0,
      closetKey: wishlistKey,
      closetType: 'wishlist',
      name: '사고 싶은 옷',
      isPrivate: true,
      itemCount: 0,
      totalPrice: 0,
    },
  };
}

export async function createSharedCloset(db, userRow, { name }) {
  const userId = Number(userRow.id);
  const cleanName = sanitizeClosetName(name, '우리 옷장');
  const closetKey = `shared_${crypto.randomBytes(6).toString('hex')}`;
  const displayName = String(userRow.display_name || userRow.username || 'Member').trim();

  const created = await db.transaction(async () => {
    const res = await db
      .prepare(
        `INSERT INTO closets (closet_key, closet_type, name, created_by_user_id)
         VALUES (?, 'shared', ?, ?)`
      )
      .run(closetKey, cleanName, userId);

    const closetId = Number(res.lastInsertRowid);
    await db
      .prepare(
        `INSERT INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'owner', ?)`
      )
      .run(closetId, userId, displayName);

    return db.prepare('SELECT * FROM closets WHERE id = ?').get(closetId);
  });

  return created;
}

export async function renameClosetForMember(db, userId, closetKey, nextName) {
  const cleanName = sanitizeClosetName(nextName, '');
  if (!cleanName) {
    return { ok: false, status: 400, error: '옷장 이름을 입력해 주세요.' };
  }
  const cleanKey = String(closetKey || '').trim();
  const uid = Number(userId);
  const preCloset = await db
    .prepare('SELECT id, closet_type FROM closets WHERE closet_key = ?')
    .get(cleanKey);
  if (!preCloset) {
    return { ok: false, status: 404, error: '옷장을 찾을 수 없거나 수정 권한이 없습니다.' };
  }
  if (preCloset.closet_type === 'wishlist') {
    return { ok: false, status: 400, error: '위시 옷장 이름은 변경할 수 없습니다.' };
  }

  try {
    return await db.transaction(async (tx) => {
      const conn = tx || db;
      const closetLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const closet = await conn
        .prepare(`SELECT * FROM closets WHERE closet_key = ?${closetLockClause}`)
        .get(cleanKey);
      return withClosetWrite(
        db,
        { userId: uid, closetKey: cleanKey, need: 'editor', tx: conn },
        async (txConn) => {
          if (!closet) {
            return { ok: false, status: 404, error: '옷장을 찾을 수 없거나 수정 권한이 없습니다.' };
          }
          if (closet.closet_type === 'wishlist') {
            return { ok: false, status: 400, error: '위시 옷장 이름은 변경할 수 없습니다.' };
          }
          await txConn
            .prepare("UPDATE closets SET name = ?, updated_at = datetime('now') WHERE id = ?")
            .run(cleanName, closet.id);
          return { ok: true, closet: { ...closet, name: cleanName } };
        }
      );
    });
  } catch (err) {
    if (isClosetAccessRevokedError(err)) {
      return { ok: false, status: 403, code: err.code, error: err.message };
    }
    throw err;
  }
}

/**
 * Issues a single-use invitation link (token hash persisted; raw token returned once).
 * Rejects inviting into a private wishlist closet.
 * @param {any} db
 * @param {any} inviterRow
 * @param {{
 *   closetKey?: string | null;
 *   mode?: string;
 *   channel?: string;
 *   inviteeEmail?: string | null;
 *   sharedClosetName?: string | null;
 * }} options
 */
export async function createClosetInvitation(
  db,
  inviterRow,
  { closetKey, mode = 'invite', channel = 'link', inviteeEmail = null, sharedClosetName = null }
) {
  await ensureUserPersonalAndWishlistClosets(db, inviterRow);
  const inviterId = Number(inviterRow.id);
  const targetKey = String(closetKey || inviterRow.default_closet || '').trim();

  if (!targetKey || targetKey === 'sample' || isWishlistClosetKey(targetKey)) {
    return {
      ok: false,
      status: 400,
      error: '사고 싶은 옷이나 샘플 옷장은 공유할 수 없습니다. 내 옷장이나 공유 옷장을 선택해 주세요.',
    };
  }

  const cleanMode = VALID_INVITE_MODES.has(String(mode).trim()) ? String(mode).trim() : 'invite';
  const cleanChannel = VALID_INVITE_CHANNELS.has(String(channel).trim())
    ? String(channel).trim()
    : 'link';
  const cleanEmail = inviteeEmail ? String(inviteeEmail).trim().toLowerCase() : null;

  if (cleanChannel === 'email') {
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, status: 400, error: '올바른 이메일 주소를 입력해 주세요.' };
    }
    if (inviterRow.email && String(inviterRow.email).trim().toLowerCase() === cleanEmail) {
      return { ok: false, status: 400, error: '본인 이메일로는 초대할 수 없습니다.' };
    }
  }

  const { rawToken, tokenHash } = generateInviteToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS).toISOString();

  try {
    return await db.transaction(async (tx) => {
      const conn = tx || db;
      const closetLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const closet = await conn
        .prepare(`SELECT * FROM closets WHERE closet_key = ?${closetLockClause}`)
        .get(targetKey);

      return withClosetWrite(
        db,
        {
          userId: inviterId,
          closetKey: targetKey,
          need: 'editor',
          tx: conn,
          role: inviterRow.role || null,
          defaultCloset: inviterRow.default_closet || null,
          skipMembershipCheck: isOwnedPersonalCloset(inviterRow, null, targetKey),
        },
        async (txConn) => {
          if (!closet) {
            return { ok: false, status: 403, error: '해당 옷장에 초대할 권한이 없습니다.' };
          }
          if (closet.closet_type === 'wishlist') {
            return { ok: false, status: 400, error: '개인 위시 옷장은 공유할 수 없습니다.' };
          }

          const cleanSharedName =
            cleanMode === 'merge'
              ? sanitizeClosetName(
                  sharedClosetName || (closet.closet_type === 'shared' ? closet.name : '우리 옷장'),
                  '우리 옷장'
                )
              : closet.name;

          const insertRes = await txConn
            .prepare(
              `INSERT INTO closet_invitations (
                 token_hash, closet_id, inviter_user_id, mode, channel, invitee_email,
                 shared_closet_name, status, expires_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
            )
            .run(
              tokenHash,
              closet.id,
              inviterId,
              cleanMode,
              cleanChannel,
              cleanEmail,
              cleanSharedName,
              expiresAt
            );

          return {
            ok: true,
            rawToken,
            invitation: {
              id: Number(insertRes.lastInsertRowid),
              closetId: Number(closet.id),
              closetKey: closet.closet_key,
              closetName: cleanSharedName,
              mode: cleanMode,
              channel: cleanChannel,
              inviteeEmail: cleanEmail,
              expiresAt,
              status: 'pending',
            },
          };
        }
      );
    });
  } catch (err) {
    if (isClosetAccessRevokedError(err)) {
      return { ok: false, status: 403, code: err.code, error: err.message };
    }
    throw err;
  }
}

/**
 * Checks whether an invitation addressed to a specific email matches `userRow`.
 * Non-email invitations and rows without `invitee_email` match any user.
 * @param {{ channel?: string | null; invitee_email?: string | null } | null | undefined} inv
 * @param {{ email?: string | null } | null | undefined} userRow
 * @returns {boolean}
 */
function isInvitationForUser(inv, userRow) {
  const channel = String(inv?.channel || '').trim().toLowerCase();
  const invitedEmail = String(inv?.invitee_email || '').trim().toLowerCase();
  if (channel !== 'email' || !invitedEmail) return true;
  const userEmail = String(userRow?.email || '').trim().toLowerCase();
  if (!userEmail) return false;
  return userEmail === invitedEmail;
}

/**
 * Public (unauthenticated-safe) invitation preview for `/app/invite/:token`.
 * Never exposes invitee email, private tokens, or garment contents.
 * Non-pending invitations (including pending rows whose inviter can no longer invite,
 * treated as `'revoked'`) return only `{ valid: false, status }` with no garment counts. The member who
 * accepted a plain invitation, while still in the closet, also gets `acceptedByMe` with the closet's key and name.
 * Signed-in users who are neither the inviter nor already a member and whose email does
 * not match an email invitation return only `{ valid: true, status: 'pending', emailMismatch: true }`.
 * Signed-out visitors and eligible viewers receive the full preview with `emailMismatch: false`.
 * @param {any} db
 * @param {string} rawToken
 * @param {any} [currentUserRow]
 * @returns {Promise<{
 *   ok: boolean,
 *   status?: number,
 *   code?: string,
 *   error?: string,
 *   invitation?: {
 *     valid: boolean,
 *     status: string,
 *     emailMismatch?: boolean,
 *     acceptedByMe?: boolean,
 *     mode?: 'merge' | 'invite',
 *     inviterName?: string,
 *     closetName?: string,
 *     inviterItemCount?: number,
 *     myPersonalItemCount?: number,
 *     alreadyMember?: boolean,
 *     closetKey?: string,
 *     isInviterSelf?: boolean,
 *     expiresAt?: string | null,
 *   },
 * }>}
 */
export async function getInvitationPreviewByToken(db, rawToken, currentUserRow = null) {
  const tokenStr = String(rawToken || '').trim();
  if (!tokenStr || tokenStr.length < 16 || tokenStr.length > 128) {
    return { ok: false, status: 404, code: 'INVALID_TOKEN', error: '유효하지 않은 초대 링크입니다.' };
  }

  const tokenHash = hashInviteToken(tokenStr);
  const row = await db
    .prepare(
      `SELECT inv.*, c.closet_key, c.closet_type, c.name AS closet_name,
              u.role AS inviter_role, u.default_closet AS inviter_default_closet,
              u.display_name AS inviter_display_name, u.username AS inviter_username
       FROM closet_invitations inv
       JOIN closets c ON c.id = inv.closet_id
       JOIN users u ON u.id = inv.inviter_user_id
       WHERE inv.token_hash = ?`
    )
    .get(tokenHash);

  if (!row) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: '초대 링크를 찾을 수 없습니다.' };
  }

  const nowIso = new Date().toISOString();
  const isExpired = Boolean(row.expires_at && row.expires_at <= nowIso);
  let effectiveStatus =
    row.status === 'pending' && isExpired ? 'expired' : row.status;

  if (effectiveStatus === 'pending') {
    if (
      row.closet_type === 'wishlist' ||
      row.inviter_role === SITE_DEMO_ROLE_CODE
    ) {
      effectiveStatus = 'revoked';
    } else {
      try {
        await verifyClosetMembershipForWrite(db, {
          userId: Number(row.inviter_user_id),
          closetKey: row.closet_key,
          neededRank: CLOSET_ROLE_RANK.editor,
          role: row.inviter_role || null,
          defaultCloset: row.inviter_default_closet || null,
        });
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          effectiveStatus = 'revoked';
        } else {
          throw err;
        }
      }
    }
  }

  if (effectiveStatus !== 'pending') {
    if (
      effectiveStatus === 'accepted' &&
      // Merging can end in a new closet that this record doesn't name, so its result stays unnamed.
      row.mode !== 'merge' &&
      currentUserRow &&
      Number(currentUserRow.id) > 0 &&
      currentUserRow.role !== SITE_DEMO_ROLE_CODE &&
      row.closet_type !== 'wishlist' &&
      Number(row.accepted_by_user_id) === Number(currentUserRow.id)
    ) {
      const uid = Number(currentUserRow.id);
      const membership = await db
        .prepare('SELECT 1 FROM closet_members WHERE closet_id = ? AND user_id = ?')
        .get(row.closet_id, uid);
      if (membership) {
        return {
          ok: true,
          invitation: {
            valid: false,
            status: 'accepted',
            acceptedByMe: true,
            closetKey: String(row.closet_key || '').trim(),
            closetName: row.shared_closet_name || row.closet_name || '우리 옷장',
            mode: 'invite',
          },
        };
      }
    }
    return {
      ok: true,
      invitation: {
        valid: false,
        status: effectiveStatus,
      },
    };
  }

  let alreadyMember = false;
  let myPersonalItemCount = 0;
  let isInviterSelf = false;

  if (currentUserRow && Number(currentUserRow.id) > 0) {
    const uid = Number(currentUserRow.id);
    isInviterSelf = uid === Number(row.inviter_user_id);
    const membership = await db
      .prepare('SELECT 1 FROM closet_members WHERE closet_id = ? AND user_id = ?')
      .get(row.closet_id, uid);
    alreadyMember = Boolean(membership);

    if (!isInviterSelf && !alreadyMember && !isInvitationForUser(row, currentUserRow)) {
      return {
        ok: true,
        invitation: {
          valid: true,
          status: 'pending',
          emailMismatch: true,
        },
      };
    }

    if (currentUserRow.default_closet && currentUserRow.default_closet !== 'sample') {
      const myCount = await db
        .prepare(`SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ? AND ${MERGE_ROW_SQL}`)
        .get(currentUserRow.default_closet, uid, uid);
      myPersonalItemCount = Number(myCount?.cnt || 0);
    }
  }

  const inviterCountRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
    .get(row.closet_key);

  const isActiveMember = Boolean(
    alreadyMember &&
      currentUserRow &&
      Number(currentUserRow.id) > 0 &&
      currentUserRow.role !== SITE_DEMO_ROLE_CODE &&
      row.closet_type !== 'wishlist'
  );

  return {
    ok: true,
    invitation: {
      valid: true,
      status: effectiveStatus,
      emailMismatch: false,
      mode: row.mode === 'merge' ? 'merge' : 'invite',
      inviterName: row.inviter_display_name || row.inviter_username || '멤버',
      closetName: row.shared_closet_name || row.closet_name || '우리 옷장',
      inviterItemCount: Number(inviterCountRow?.cnt || 0),
      myPersonalItemCount,
      alreadyMember,
      ...(isActiveMember ? { closetKey: String(row.closet_key || '').trim() } : {}),
      isInviterSelf,
      expiresAt: row.expires_at,
    },
  };
}

/**
 * Accepts an invitation inside an ACID transaction:
 *  - Email invitations (`channel === 'email'` with `invitee_email`) can only be accepted
 *    by a user with the matching email; mismatches return 403 `INVITE_EMAIL_MISMATCH`
 *    and keep the invitation `'pending'`.
 *  - `invite`: promotes the target closet to `shared` (preserving owner tags on existing garments)
 *              and adds the acceptor as an `editor`.
 *  - `merge`: ensures a shared closet exists (creating a dedicated `shared_<id>` when merging
 *             two personal closets so both members retain their personal closet slots), moves both
 *             members' real garments into the shared closet with `owner_user_id` & `source_closet_key`
 *             preserved, and leaves both users' private wishlists and wear calendars untouched.
 */
export async function acceptClosetInvitation(db, rawToken, acceptorRow) {
  if (!acceptorRow || !Number.isInteger(Number(acceptorRow.id)) || Number(acceptorRow.id) <= 0) {
    return { ok: false, status: 401, error: '로그인이 필요합니다.' };
  }
  if (acceptorRow.role === SITE_DEMO_ROLE_CODE || acceptorRow.default_closet === 'sample') {
    return { ok: false, status: 403, error: '데모 계정으로는 공유 옷장 초대를 수락할 수 없습니다.' };
  }

  await ensureUserPersonalAndWishlistClosets(db, acceptorRow);

  const tokenHash = hashInviteToken(rawToken);
  const inv = await db
    .prepare(
      `SELECT inv.*, c.closet_key, c.closet_type, c.name AS closet_name,
              u.default_closet AS inviter_default_closet,
              u.display_name AS inviter_display_name, u.username AS inviter_username
       FROM closet_invitations inv
       JOIN closets c ON c.id = inv.closet_id
       JOIN users u ON u.id = inv.inviter_user_id
       WHERE inv.token_hash = ?`
    )
    .get(tokenHash);

  if (!inv) {
    return { ok: false, status: 404, error: '초대 링크를 찾을 수 없습니다.' };
  }
  if (inv.status !== 'pending') {
    return { ok: false, status: 409, error: '이미 사용되었거나 취소된 초대 링크입니다.' };
  }
  if (inv.expires_at <= new Date().toISOString()) {
    await db.prepare("UPDATE closet_invitations SET status = 'expired' WHERE id = ? AND status = 'pending'").run(inv.id);
    return { ok: false, status: 410, error: '만료된 초대 링크입니다. 새 초대를 요청해 주세요.' };
  }

  const acceptorId = Number(acceptorRow.id);
  const inviterId = Number(inv.inviter_user_id);
  if (acceptorId === inviterId) {
    return { ok: false, status: 400, error: '본인이 만든 초대는 수락할 수 없습니다.' };
  }
  if (!isInvitationForUser(inv, acceptorRow)) {
    return {
      ok: false,
      status: 403,
      code: INVITE_EMAIL_MISMATCH_CODE,
      error: INVITE_EMAIL_MISMATCH_MESSAGE_KO,
    };
  }

  const acceptorDisplayName = String(acceptorRow.display_name || acceptorRow.username || 'Member').trim();
  const inviterDisplayName = String(inv.inviter_display_name || inv.inviter_username || 'Member').trim();
  const acceptorPersonalKey = String(acceptorRow.default_closet || '').trim();

  let txResult;
  try {
    txResult = await db.transaction(async (tx) => {
      const conn = tx || db;
      // Canonical lock order: closets -> closet_invitations -> closet_members -> garments.
      // A merge also takes clothes out of the acceptor's own closet, so both closets are locked.
      const closetLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const lockedClosets = await conn
        .prepare(
          `SELECT id, closet_key, closet_type, name
           FROM closets
           WHERE id = ? OR (? = 'merge' AND closet_key = ?)
           ORDER BY id${closetLockClause}`
        )
        .all(inv.closet_id, inv.mode, acceptorPersonalKey);
      const lockedCloset = lockedClosets.find((c) => Number(c.id) === Number(inv.closet_id));
      if (!lockedCloset) {
        return { notFound: true };
      }

      const invLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE OF inv' : '';
      const freshInv = await conn
        .prepare(
          `SELECT inv.id, inv.status, inv.expires_at, inv.closet_id, inv.inviter_user_id,
                  inv.mode, inv.channel, inv.invitee_email, inv.shared_closet_name,
                  c.closet_key, c.closet_type, c.name AS closet_name,
                  u.role AS inviter_role, u.default_closet AS inviter_default_closet,
                  u.display_name AS inviter_display_name, u.username AS inviter_username
           FROM closet_invitations inv
           JOIN closets c ON c.id = inv.closet_id
           JOIN users u ON u.id = inv.inviter_user_id
           WHERE inv.id = ? AND inv.closet_id = ?${invLockClause}`
        )
        .get(inv.id, lockedCloset.id);
      if (!freshInv || freshInv.status !== 'pending') {
        return { conflict: true };
      }
      const txNowIso = new Date().toISOString();
      if (freshInv.expires_at && freshInv.expires_at <= txNowIso) {
        await conn
          .prepare("UPDATE closet_invitations SET status = 'expired' WHERE id = ? AND status = 'pending'")
          .run(freshInv.id);
        return { expired: true };
      }
      if (
        lockedCloset.closet_type === 'wishlist' ||
        freshInv.closet_type === 'wishlist' ||
        freshInv.inviter_role === SITE_DEMO_ROLE_CODE
      ) {
        await conn
          .prepare("UPDATE closet_invitations SET status = 'revoked' WHERE id = ? AND status = 'pending'")
          .run(freshInv.id);
        return { revoked: true };
      }
      if (Number(freshInv.inviter_user_id) === acceptorId) {
        return { selfAccept: true };
      }
      if (!isInvitationForUser(freshInv, acceptorRow)) {
        return { emailMismatch: true };
      }

      const freshInviterId = Number(freshInv.inviter_user_id);
      const freshInviterDisplayName = String(
        freshInv.inviter_display_name || freshInv.inviter_username || inviterDisplayName
      ).trim();

      // Verify the inviter may still invite (editor/owner); revoke permanently if not.
      try {
        await verifyClosetMembershipForWrite(conn, {
          userId: freshInviterId,
          closetKey: lockedCloset.closet_key,
          neededRank: CLOSET_ROLE_RANK.editor,
          role: freshInv.inviter_role || null,
          defaultCloset: freshInv.inviter_default_closet || null,
        });
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          await conn
            .prepare("UPDATE closet_invitations SET status = 'revoked' WHERE id = ? AND status = 'pending'")
            .run(freshInv.id);
          return { revoked: true };
        }
        throw err;
      }

      let finalClosetId = Number(lockedCloset.id);
      let finalClosetKey = lockedCloset.closet_key;
      let finalClosetName = freshInv.shared_closet_name || lockedCloset.name || '우리 옷장';
      let mergedInviterCount = 0;
      let mergedAcceptorCount = 0;

      const movedGarmentIds = [];
      if (freshInv.mode === 'merge') {
        // A default closet that nobody else is in any more is a personal closet, whatever its type says.
        let mergingIntoExistingShared = lockedCloset.closet_type === 'shared';
        if (
          mergingIntoExistingShared &&
          String(freshInv.inviter_default_closet || '').trim() === lockedCloset.closet_key
        ) {
          const otherMembers = await conn
            .prepare(
              `SELECT COUNT(*) AS cnt
               FROM closet_members cm
               JOIN users u ON u.id = cm.user_id
               WHERE cm.closet_id = ? AND cm.user_id != ?`
            )
            .get(lockedCloset.id, freshInviterId);
          if (Number(otherMembers?.cnt || 0) === 0) {
            mergingIntoExistingShared = false;
            await conn
              .prepare(
                "UPDATE closets SET closet_type = 'personal', updated_at = datetime('now') WHERE id = ?"
              )
              .run(lockedCloset.id);
          }
        }
        if (mergingIntoExistingShared) {
          // Target is already a shared closet: join it and merge acceptor's personal garments in
          finalClosetId = Number(lockedCloset.id);
          finalClosetKey = lockedCloset.closet_key;
          finalClosetName = lockedCloset.name;
        } else {
          // Merging two personal closets -> create a dedicated shared closet so personal slots remain intact
          finalClosetKey = `shared_${crypto.randomBytes(6).toString('hex')}`;
          const createdShared = await conn
            .prepare(
              `INSERT INTO closets (closet_key, closet_type, name, created_by_user_id)
               VALUES (?, 'shared', ?, ?)`
            )
            .run(finalClosetKey, finalClosetName, freshInviterId);
          finalClosetId = Number(createdShared.lastInsertRowid);

          await conn
            .prepare(
              `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
               VALUES (?, ?, 'owner', ?)`
            )
            .run(finalClosetId, freshInviterId, freshInviterDisplayName);
        }

        // Add acceptor before garment updates to keep member -> garment lock order.
        await conn
          .prepare(
            `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
             VALUES (?, ?, 'editor', ?)`
          )
          .run(finalClosetId, acceptorId, acceptorDisplayName);

        if (!mergingIntoExistingShared) {
          // Move inviter's personal real garments into the new shared closet with owner & source preserved
          const inviterGarmentRows = await conn
            .prepare('SELECT id FROM garments WHERE closet_owner = ?')
            .all(lockedCloset.closet_key);
          for (const r of inviterGarmentRows) movedGarmentIds.push(Number(r.id));
          const moveInviter = await conn
            .prepare(
              `UPDATE garments
               SET owner_user_id = COALESCE(owner_user_id, ?),
                   source_closet_key = COALESCE(source_closet_key, closet_owner),
                   closet_owner = ?
               WHERE closet_owner = ?`
            )
            .run(freshInviterId, finalClosetKey, lockedCloset.closet_key);
          mergedInviterCount = Number(moveInviter.changes || 0);
        }

        // Move acceptor's personal real garments into the shared closet (never touch wishlist_u*).
        // Clothes of others who share that closet stay where their owners put them.
        if (
          acceptorPersonalKey &&
          acceptorPersonalKey !== 'sample' &&
          !isWishlistClosetKey(acceptorPersonalKey) &&
          acceptorPersonalKey !== finalClosetKey
        ) {
          const acceptorGarmentRows = await conn
            .prepare(`SELECT id FROM garments WHERE closet_owner = ? AND ${MERGE_ROW_SQL}`)
            .all(acceptorPersonalKey, acceptorId, acceptorId);
          for (const r of acceptorGarmentRows) movedGarmentIds.push(Number(r.id));
          const moveAcceptor = await conn
            .prepare(
              `UPDATE garments
               SET owner_user_id = COALESCE(owner_user_id, ?),
                   source_closet_key = COALESCE(source_closet_key, closet_owner),
                   closet_owner = ?
               WHERE closet_owner = ? AND ${MERGE_ROW_SQL}`
            )
            .run(acceptorId, finalClosetKey, acceptorPersonalKey, acceptorId, acceptorId);
          mergedAcceptorCount = Number(moveAcceptor.changes || 0);
        }

        if (movedGarmentIds.length > 0) {
          await clearNonMemberLifeEventDetails(conn, movedGarmentIds, finalClosetKey, {
            fallbackMemberIds: [freshInviterId, acceptorId],
          });
        }
      } else {
        // 'invite' mode: promote target closet to 'shared' and stamp owner_user_id on legacy untagged items
        if (lockedCloset.closet_type !== 'shared') {
          await conn
            .prepare(
              `UPDATE closets
               SET closet_type = 'shared', updated_at = datetime('now')
               WHERE id = ?`
            )
            .run(finalClosetId);
        }

        await conn
          .prepare(
            `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
             VALUES (?, ?, 'editor', ?)`
          )
          .run(finalClosetId, acceptorId, acceptorDisplayName);

        await conn
          .prepare(
            `UPDATE garments
             SET owner_user_id = COALESCE(owner_user_id, ?),
                 source_closet_key = COALESCE(source_closet_key, closet_owner)
             WHERE closet_owner = ? AND owner_user_id IS NULL`
          )
          .run(freshInviterId, finalClosetKey);
      }

      const acceptRes = await conn
        .prepare(
          `UPDATE closet_invitations
           SET status = 'accepted', accepted_by_user_id = ?, accepted_at = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(acceptorId, txNowIso, freshInv.id);
      if (Number(acceptRes?.changes || 0) === 0) {
        throw new InviteAcceptConflictError();
      }

      return {
        notFound: false,
        conflict: false,
        expired: false,
        selfAccept: false,
        emailMismatch: false,
        mode: freshInv.mode,
        closet: {
          id: finalClosetId,
          closetKey: finalClosetKey,
          closetType: 'shared',
          name: finalClosetName,
        },
        mergedCount: mergedInviterCount + mergedAcceptorCount,
        mergedInviterCount,
        mergedAcceptorCount,
      };
    });
  } catch (err) {
    if (err instanceof InviteAcceptConflictError) {
      return { ok: false, status: 409, error: '이미 처리된 초대 링크입니다.' };
    }
    throw err;
  }

  if (txResult.notFound) {
    return { ok: false, status: 404, error: '초대 링크를 찾을 수 없습니다.' };
  }
  if (txResult.conflict || txResult.revoked) {
    return { ok: false, status: 409, error: '이미 사용되었거나 취소된 초대 링크입니다.' };
  }
  if (txResult.expired) {
    return { ok: false, status: 410, error: '만료된 초대 링크입니다. 새 초대를 요청해 주세요.' };
  }
  if (txResult.selfAccept) {
    return { ok: false, status: 400, error: '본인이 만든 초대는 수락할 수 없습니다.' };
  }
  if (txResult.emailMismatch) {
    return {
      ok: false,
      status: 403,
      code: INVITE_EMAIL_MISMATCH_CODE,
      error: INVITE_EMAIL_MISMATCH_MESSAGE_KO,
    };
  }

  return {
    ok: true,
    ...txResult,
  };
}

export async function revokeClosetInvitation(db, userId, invitationId) {
  const invId = Number(invitationId);
  const invLookup = await db
    .prepare("SELECT id, closet_id, status FROM closet_invitations WHERE id = ? AND status = 'pending'")
    .get(invId);
  if (!invLookup) {
    return { ok: false, status: 404, error: '취소할 대기 초대를 찾을 수 없습니다.' };
  }

  try {
    return await db.transaction(async (tx) => {
      const conn = tx || db;
      // Canonical lock order: closets -> closet_invitations -> closet_members.
      const closetLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const lockedCloset = await conn
        .prepare(`SELECT id, closet_key FROM closets WHERE id = ?${closetLockClause}`)
        .get(invLookup.closet_id);
      if (!lockedCloset) {
        return { ok: false, status: 404, error: '취소할 대기 초대를 찾을 수 없습니다.' };
      }

      const invLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE OF inv' : '';
      const freshInv = await conn
        .prepare(
          `SELECT inv.id, inv.closet_id, inv.status
           FROM closet_invitations inv
           WHERE inv.id = ? AND inv.closet_id = ? AND inv.status = 'pending'${invLockClause}`
        )
        .get(invId, lockedCloset.id);

      if (!freshInv) {
        return { ok: false, status: 404, error: '취소할 대기 초대를 찾을 수 없습니다.' };
      }

      return withClosetWrite(
        db,
        { userId: Number(userId), closetKey: lockedCloset.closet_key, need: 'editor', tx: conn },
        async (txConn) => {
          const res = await txConn
            .prepare("UPDATE closet_invitations SET status = 'revoked' WHERE id = ? AND status = 'pending'")
            .run(freshInv.id);
          if (Number(res?.changes || 0) === 0) {
            return { ok: false, status: 404, error: '취소할 대기 초대를 찾을 수 없습니다.' };
          }
          return { ok: true };
        }
      );
    });
  } catch (err) {
    if (isClosetAccessRevokedError(err)) {
      return { ok: false, status: 403, code: err.code, error: err.message };
    }
    throw err;
  }
}

async function promoteOldestRemainingOwnerInTx(conn, closetId, excludeUserId = null) {
  const hasExclude = excludeUserId !== null && excludeUserId !== undefined;
  const whereClause = hasExclude
    ? 'WHERE cm.closet_id = ? AND cm.user_id != ?'
    : 'WHERE cm.closet_id = ?';
  const params = hasExclude ? [closetId, excludeUserId] : [closetId];
  const remainingMembers = await conn
    .prepare(
      `SELECT cm.user_id, cm.role, u.id AS existing_user_id
       FROM closet_members cm
       LEFT JOIN users u ON u.id = cm.user_id
       ${whereClause}
       ORDER BY cm.joined_at ASC, cm.user_id ASC`
    )
    .all(...params);

  /** @type {number | null} */
  let newOwnerUserId = null;
  if (remainingMembers.length > 0 && !remainingMembers.some((m) => m.role === 'owner')) {
    const candidate = remainingMembers.find(
      (m) => m.existing_user_id !== null && m.existing_user_id !== undefined
    );
    if (candidate) {
      await conn
        .prepare("UPDATE closet_members SET role = 'owner' WHERE closet_id = ? AND user_id = ?")
        .run(closetId, candidate.user_id);
      newOwnerUserId = Number(candidate.user_id);
    }
  }

  return { remainingCount: remainingMembers.length, newOwnerUserId };
}

/**
 * Turns a shared closet back into a personal one when its only remaining member has it as
 * their default closet. Dedicated `shared_<id>` closets stay shared.
 *
 * @param {any} conn
 * @param {{ id: number | string; closet_key: string }} closet
 * @param {number | null} [excludeUserId] member who is leaving but still has a row
 */
async function restoreSoloDefaultClosetInTx(conn, closet, excludeUserId = null) {
  const closetKey = String(closet.closet_key || '').trim();
  const remainingMember = await conn
    .prepare(
      `SELECT cm.user_id, u.default_closet
       FROM closet_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.closet_id = ? AND cm.user_id != ?
       LIMIT 1`
    )
    .get(closet.id, excludeUserId ?? 0);
  if (!remainingMember || String(remainingMember.default_closet || '').trim() !== closetKey) {
    return;
  }
  await conn
    .prepare(
      "UPDATE closets SET closet_type = 'personal', updated_at = datetime('now') WHERE id = ?"
    )
    .run(closet.id);
  const stayingRows = await conn
    .prepare('SELECT id FROM garments WHERE closet_owner = ?')
    .all(closetKey);
  const stayingIds = stayingRows
    .map((r) => Number(r.id))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  if (stayingIds.length > 0) {
    await clearNonMemberLifeEventDetails(conn, stayingIds, closetKey, {
      allowedAuthorIds: [Number(remainingMember.user_id)],
    });
  }
}

/**
 * Handles shared closets a departing account belongs to without deleting rows:
 * promotes the oldest remaining existing user when no owner remains, turns a default
 * closet with one member left back into a personal one, and returns
 * keys of emptied shared closets eligible for purge.
 * Call inside the account deletion transaction before deleting `closet_members`.
 *
 * @param {any} conn
 * @param {{ userId?: number | string; skipClosetKeys?: string[]; lockedClosetIds?: Set<number> | number[] | null }} [options]
 * @returns {Promise<{ emptiedClosetKeys: string[]; transferred: Array<{ closetKey: string; newOwnerUserId: number }> }>}
 */
export async function settleSharedClosetsForDeletedMember(
  conn,
  { userId, skipClosetKeys = [], lockedClosetIds = null } = {}
) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { emptiedClosetKeys: [], transferred: [] };
  }

  const skipSet = new Set(
    (Array.isArray(skipClosetKeys) ? skipClosetKeys : [])
      .map((k) => String(k || '').trim())
      .filter(Boolean)
  );
  const prelockedSet =
    lockedClosetIds instanceof Set
      ? lockedClosetIds
      : Array.isArray(lockedClosetIds)
        ? new Set(lockedClosetIds.map(Number))
        : null;

  // Lock order: closets -> users -> members -> garments.
  const candidateClosets = await conn
    .prepare(
      `SELECT c.id
       FROM closets c
       JOIN closet_members cm ON cm.closet_id = c.id
       WHERE cm.user_id = ? AND c.closet_type = 'shared'
       ORDER BY c.id ASC`
    )
    .all(uid);

  const closetLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
  const memberLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE OF cm' : '';
  /** @type {string[]} */
  const emptiedClosetKeys = [];
  /** @type {Array<{ closetKey: string; newOwnerUserId: number }>} */
  const transferred = [];
  /** @type {Array<{ id: number; closet_key: string }>} */
  const soloClosets = [];

  for (const candidate of candidateClosets || []) {
    if (prelockedSet !== null && !prelockedSet.has(Number(candidate.id))) {
      throw Object.assign(
        new Error('계정 정보가 바뀌고 있어요. 잠시 후 다시 시도해 주세요.'),
        { status: 409, code: 'ACCOUNT_BUSY' }
      );
    }
    const closetSql =
      prelockedSet !== null
        ? 'SELECT id, closet_key, closet_type FROM closets WHERE id = ?'
        : `SELECT id, closet_key, closet_type FROM closets WHERE id = ?${closetLockClause}`;
    const closet = await conn.prepare(closetSql).get(candidate.id);
    if (!closet || closet.closet_type !== 'shared') continue;

    const closetKey = String(closet.closet_key || '').trim();
    if (!closetKey || skipSet.has(closetKey)) continue;

    const stillMember = await conn
      .prepare(
        `SELECT cm.user_id
         FROM closet_members cm
         WHERE cm.closet_id = ? AND cm.user_id = ?${memberLockClause}`
      )
      .get(closet.id, uid);
    if (!stillMember) continue;

    await conn
      .prepare(
        "UPDATE closet_invitations SET status = 'revoked' WHERE closet_id = ? AND inviter_user_id = ? AND status = 'pending'"
      )
      .run(closet.id, uid);

    const { remainingCount, newOwnerUserId } = await promoteOldestRemainingOwnerInTx(
      conn,
      closet.id,
      uid
    );
    if (remainingCount > 0) {
      if (newOwnerUserId !== null) {
        transferred.push({ closetKey, newOwnerUserId });
      }
      if (remainingCount === 1) soloClosets.push({ id: Number(closet.id), closet_key: closetKey });
      continue;
    }

    if (
      closetKey === 'sample' ||
      closetKey === 'husband' ||
      closetKey === 'wife' ||
      isWishlistClosetKey(closetKey)
    ) {
      continue;
    }

    const otherDefaultUser = await conn
      .prepare('SELECT id FROM users WHERE default_closet = ? AND id != ? LIMIT 1')
      .get(closetKey, uid);
    if (!otherDefaultUser) {
      emptiedClosetKeys.push(closetKey);
    }
  }

  // After all member locks, before restoring any closet. Includes garments in closets already left.
  await eraseOwnedGarmentChanges(conn, uid);
  for (const solo of soloClosets) {
    await restoreSoloDefaultClosetInTx(conn, solo, uid);
  }

  return { emptiedClosetKeys, transferred };
}

async function moveGarmentLifeEventsClosetInTx(conn, garmentIds, targetClosetKey) {
  const ids = Array.from(
    new Set(
      (Array.isArray(garmentIds) ? garmentIds : [])
        .map((v) => Number(v))
        .filter((n) => Number.isSafeInteger(n) && n > 0)
    )
  );
  if (!conn || ids.length === 0 || !targetClosetKey) return;
  try {
    const run = async (txConn) => {
      const activeConn = txConn || conn;
      const chunkSize = 200;
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        await activeConn
          .prepare(
            `UPDATE garment_life_events SET closet_owner = ? WHERE garment_id IN (${placeholders})`
          )
          .run(targetClosetKey, ...chunk);
      }
    };
    if (typeof conn.transaction === 'function') {
      await conn.transaction(run);
    } else {
      await run(conn);
    }
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code === '42P01' || /no such table/i.test(msg)) return;
    throw err;
  }
}

async function runOptionalTableStepInTx(conn, step) {
  try {
    const run = async (txConn) => step(txConn || conn);
    if (typeof conn.transaction === 'function') {
      await conn.transaction(run);
    } else {
      await run(conn);
    }
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code === '42P01' || /no such table/i.test(msg)) return;
    throw err;
  }
}

async function moveLaundryBasketInTx(conn, sourceClosetKey, destinationKey, userId) {
  let movedAnyLaundryItem = false;
  await runOptionalTableStepInTx(conn, async (txConn) => {
    const sourceRows = await txConn
      .prepare(
        `SELECT garment_id, in_basket, last_washed_date, updated_by_user_id, updated_at
         FROM laundry_basket_items
         WHERE closet_owner = ?
         ORDER BY garment_id ASC`
      )
      .all(sourceClosetKey);
    if (!sourceRows || sourceRows.length === 0) return;
    movedAnyLaundryItem = true;
    const upsert = txConn.prepare(
      `INSERT INTO laundry_basket_items (closet_owner, garment_id, in_basket, last_washed_date, updated_by_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(closet_owner, garment_id) DO UPDATE SET
         in_basket = CASE
           WHEN excluded.updated_at > laundry_basket_items.updated_at THEN excluded.in_basket
           WHEN laundry_basket_items.updated_at > excluded.updated_at THEN laundry_basket_items.in_basket
           WHEN excluded.in_basket = 1 OR laundry_basket_items.in_basket = 1 THEN 1
           ELSE 0
         END,
         last_washed_date = CASE
           WHEN laundry_basket_items.last_washed_date IS NULL THEN excluded.last_washed_date
           WHEN excluded.last_washed_date IS NULL THEN laundry_basket_items.last_washed_date
           WHEN excluded.last_washed_date >= laundry_basket_items.last_washed_date THEN excluded.last_washed_date
           ELSE laundry_basket_items.last_washed_date
         END,
         updated_by_user_id = CASE
           WHEN excluded.updated_at >= laundry_basket_items.updated_at THEN excluded.updated_by_user_id
           ELSE laundry_basket_items.updated_by_user_id
         END,
         updated_at = CASE
           WHEN excluded.updated_at >= laundry_basket_items.updated_at THEN excluded.updated_at
           ELSE laundry_basket_items.updated_at
         END`
    );
    for (const row of sourceRows) {
      await upsert.run(
        destinationKey,
        Number(row.garment_id),
        Number(row.in_basket) === 1 ? 1 : 0,
        row.last_washed_date || null,
        row.updated_by_user_id ?? null,
        row.updated_at || new Date().toISOString()
      );
    }
    await txConn
      .prepare('DELETE FROM laundry_basket_items WHERE closet_owner = ?')
      .run(sourceClosetKey);
  });

  await runOptionalTableStepInTx(conn, async (txConn) => {
    const srcMeta = await txConn
      .prepare(
        'SELECT version, updated_by_user_id, updated_at FROM closet_laundry_meta WHERE closet_owner = ?'
      )
      .get(sourceClosetKey);
    if (srcMeta || movedAnyLaundryItem) {
      const nowIso = new Date().toISOString();
      const nextVersion = Math.max(1, Number(srcMeta?.version || 0));
      await txConn
        .prepare(
          `INSERT INTO closet_laundry_meta (closet_owner, version, updated_by_user_id, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(closet_owner) DO UPDATE SET
             version = CASE
               WHEN excluded.version > closet_laundry_meta.version THEN excluded.version + 1
               ELSE closet_laundry_meta.version + 1
             END,
             updated_by_user_id = excluded.updated_by_user_id,
             updated_at = excluded.updated_at`
        )
        .run(destinationKey, nextVersion, userId, nowIso);
    }
    if (srcMeta) {
      await txConn
        .prepare('DELETE FROM closet_laundry_meta WHERE closet_owner = ?')
        .run(sourceClosetKey);
    }
  });
}

class RetryDeparturePlanError extends Error {
  constructor() {
    super('RETRY_DEPARTURE_PLAN');
    this.name = 'RetryDeparturePlanError';
  }
}

function isReservedOrInvalidPersonalKey(key, sourceClosetKey = '') {
  const clean = String(key || '').trim();
  if (!clean) return true;
  if (clean === 'sample' || clean === 'husband' || clean === 'wife') return true;
  if (sourceClosetKey && clean === sourceClosetKey) return true;
  if (isWishlistClosetKey(clean)) return true;
  return false;
}

async function listCandidatePersonalClosets(conn, userId, sourceClosetKey, preferredKey) {
  const rows = await conn
    .prepare(
      `SELECT c.id, c.closet_key, c.name
       FROM closets c
       JOIN closet_members cm ON cm.closet_id = c.id
       WHERE cm.user_id = ?
         AND c.closet_type = 'personal'
         AND c.closet_key != ?
       ORDER BY CASE WHEN c.closet_key = ? THEN 0 ELSE 1 END, c.id ASC`
    )
    .all(userId, sourceClosetKey, String(preferredKey || '').trim());
  return (rows || []).filter(
    (r) => !isReservedOrInvalidPersonalKey(r.closet_key, sourceClosetKey)
  );
}

async function isCandidateClosetPrivate(
  conn,
  candidateCloset,
  userId,
  sourceClosetKey,
  prelockedMembers = null
) {
  if (!candidateCloset || candidateCloset.closet_type !== 'personal') return false;
  const candKey = String(candidateCloset.closet_key || '').trim();
  if (isReservedOrInvalidPersonalKey(candKey, sourceClosetKey)) return false;
  if (
    candidateCloset.created_by_user_id !== null &&
    candidateCloset.created_by_user_id !== undefined &&
    Number(candidateCloset.created_by_user_id) !== userId
  ) {
    return false;
  }
  const otherDefaultUser = await conn
    .prepare('SELECT id FROM users WHERE default_closet = ? AND id != ? LIMIT 1')
    .get(candKey, userId);
  if (otherDefaultUser) return false;
  const members =
    prelockedMembers !== null
      ? prelockedMembers
      : await conn
          .prepare('SELECT user_id FROM closet_members WHERE closet_id = ? ORDER BY user_id ASC')
          .all(candidateCloset.id);
  return (
    Array.isArray(members) &&
    members.length === 1 &&
    Number(members[0].user_id) === userId
  );
}

async function findPrivateDestinationCloset(conn, userId, sourceClosetKey, preferredKey) {
  const candidates = await listCandidatePersonalClosets(
    conn,
    userId,
    sourceClosetKey,
    preferredKey
  );
  for (const cand of candidates) {
    const row = await conn.prepare('SELECT * FROM closets WHERE id = ?').get(cand.id);
    if (await isCandidateClosetPrivate(conn, row, userId, sourceClosetKey)) {
      return {
        id: Number(row.id),
        closet_key: String(row.closet_key),
        name: row.name || '내 옷장',
      };
    }
  }
  return null;
}

async function readDepartureLockPlan(db, sourceClosetKey, userId, preferredKey) {
  const sourceRow = await db
    .prepare('SELECT id, closet_key FROM closets WHERE closet_key = ?')
    .get(sourceClosetKey);
  if (!sourceRow) return null;
  const candidates = await listCandidatePersonalClosets(
    db,
    userId,
    sourceClosetKey,
    preferredKey
  );
  const orderedClosetIds = Array.from(
    new Set([Number(sourceRow.id), ...candidates.map((c) => Number(c.id))])
  )
    .filter((id) => Number.isInteger(id) && id > 0)
    .sort((a, b) => a - b);
  return {
    sourceClosetId: Number(sourceRow.id),
    orderedClosetIds,
    preferredKey: String(preferredKey || '').trim(),
  };
}

async function lockClosetsAndMembersForDeparture(conn, plan, userId, sourceClosetKey) {
  const isPostgres = conn?.dialect === 'postgres';
  const closetLockClause = isPostgres ? ' FOR UPDATE' : '';
  const memberLockClause = isPostgres ? ' FOR UPDATE OF cm' : '';

  // Lock source and candidate destination closets in ascending id order to prevent deadlocks.
  const lockedClosetsById = new Map();
  for (const cid of plan.orderedClosetIds) {
    const row = await conn
      .prepare(`SELECT * FROM closets WHERE id = ?${closetLockClause}`)
      .get(cid);
    if (row) lockedClosetsById.set(Number(row.id), row);
  }

  const sourceCloset = lockedClosetsById.get(plan.sourceClosetId) || null;
  if (!sourceCloset || sourceCloset.closet_key !== sourceClosetKey) {
    return { sourceCloset: null, lockedMembersByClosetId: new Map(), destinationCloset: null };
  }

  const lockedMembersByClosetId = new Map();
  for (const cid of plan.orderedClosetIds) {
    if (!lockedClosetsById.has(cid)) continue;
    const members = await conn
      .prepare(
        `SELECT cm.closet_id, cm.user_id, cm.role
         FROM closet_members cm
         WHERE cm.closet_id = ?
         ORDER BY cm.user_id ASC${memberLockClause}`
      )
      .all(cid);
    lockedMembersByClosetId.set(cid, members || []);
  }

  const freshCandidates = await listCandidatePersonalClosets(
    conn,
    userId,
    sourceClosetKey,
    plan.preferredKey
  );
  if (freshCandidates.some((c) => !lockedClosetsById.has(Number(c.id)))) {
    throw new RetryDeparturePlanError();
  }

  let destinationCloset = null;
  for (const cand of freshCandidates) {
    const cid = Number(cand.id);
    const row = lockedClosetsById.get(cid);
    const members = lockedMembersByClosetId.get(cid) || [];
    if (await isCandidateClosetPrivate(conn, row, userId, sourceClosetKey, members)) {
      destinationCloset = {
        id: cid,
        closet_key: String(row.closet_key),
        name: row.name || '내 옷장',
      };
      break;
    }
  }

  return { sourceCloset, lockedMembersByClosetId, destinationCloset };
}

async function performMemberDepartureInTx(
  conn,
  { closet, departingUserRow, destinationCloset = null, reclaimOwnedItems = true }
) {
  const userId = Number(departingUserRow.id);
  const destinationKey = destinationCloset ? String(destinationCloset.closet_key || '').trim() : '';
  const canMoveToDestination = Boolean(destinationKey);

  const otherMembers = await conn
    .prepare(
      `SELECT cm.user_id
       FROM closet_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.closet_id = ? AND cm.user_id != ?`
    )
    .all(closet.id, userId);
  const isLastMember = otherMembers.length === 0;

  if (isLastMember && !canMoveToDestination) {
    // 옮길 개인 옷장이 없으면 고아 데이터를 만들지 않고 이 옷장을 개인 옷장으로 바꿔 유지해요.
    await conn
      .prepare(
        "UPDATE closets SET closet_type = 'personal', created_by_user_id = ?, updated_at = datetime('now') WHERE id = ?"
      )
      .run(userId, closet.id);
    await conn
      .prepare("UPDATE closet_members SET role = 'owner' WHERE closet_id = ? AND user_id = ?")
      .run(closet.id, userId);
    await conn
      .prepare(
        "UPDATE closet_invitations SET status = 'revoked' WHERE closet_id = ? AND status = 'pending'"
      )
      .run(closet.id);
    const stayingRows = await conn
      .prepare('SELECT id FROM garments WHERE closet_owner = ?')
      .all(closet.closet_key);
    const stayingIds = stayingRows
      .map((r) => Number(r.id))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
    if (stayingIds.length > 0) {
      // 개인 옷장으로 바꿀 때 다른 사람이 둔 옷도 마지막 멤버 소유로 넘겨 다시 들어와 나가도 가져가지 못하게 해요.
      await forgetEarlierOwnersValues(conn, closet.closet_key, userId);
      await conn
        .prepare(
          `UPDATE garments
           SET owner_user_id = ?, ownership_scope = 'personal'
           WHERE closet_owner = ? AND (owner_user_id IS NULL OR owner_user_id != ?)`
        )
        .run(userId, closet.closet_key, userId);
      await conn
        .prepare(
          `UPDATE garments
           SET ownership_scope = 'personal'
           WHERE closet_owner = ? AND owner_user_id = ? AND ownership_scope != 'personal'`
        )
        .run(closet.closet_key, userId);
      await clearNonMemberLifeEventDetails(conn, stayingIds, closet.closet_key, {
        allowedAuthorIds: [userId],
      });
    }
    return {
      reclaimedCount: 0,
      movedOthersCount: 0,
      keptAsPersonal: true,
      destinationClosetKey: String(closet.closet_key),
      remainingCount: 1,
    };
  }

  // Member mutations happen before garment updates (closets row is already locked FOR UPDATE).
  await conn
    .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
    .run(closet.id, userId);

  // Revoke the departing member's pending invitations in the same transaction so rejoining never revives them.
  await conn
    .prepare(
      "UPDATE closet_invitations SET status = 'revoked' WHERE closet_id = ? AND inviter_user_id = ? AND status = 'pending'"
    )
    .run(closet.id, userId);

  // Promote oldest remaining member to owner if no owner remains
  const { remainingCount } = await promoteOldestRemainingOwnerInTx(conn, closet.id);

  let reclaimed = 0;
  let movedOthersCount = 0;
  /** @type {number[]} */
  let movedIds = [];
  if (reclaimOwnedItems && canMoveToDestination) {
    const movedRows = await conn
      .prepare(
        `SELECT id FROM garments
         WHERE closet_owner = ? AND owner_user_id = ? AND ownership_scope != 'shared'`
      )
      .all(closet.closet_key, userId);
    movedIds = movedRows
      .map((r) => Number(r.id))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
    const moveRes = await conn
      .prepare(
        `UPDATE garments
         SET closet_owner = ?
         WHERE closet_owner = ? AND owner_user_id = ? AND ownership_scope != 'shared'`
      )
      .run(destinationKey, closet.closet_key, userId);
    reclaimed = Number(moveRes.changes || 0);
    if (movedIds.length > 0) {
      await clearNonMemberLifeEventDetails(conn, movedIds, destinationKey, {
        allowedAuthorIds: [userId],
      });
      await releaseDepartedCheckPictures(conn, closet.closet_key);
    }
  }

  if (isLastMember && canMoveToDestination) {
    // 마지막 멤버가 나가면 남아 있는 옷과 기록을 검증된 개인 옷장으로 옮겨요.
    const remainingRows = await conn
      .prepare('SELECT id, owner_user_id FROM garments WHERE closet_owner = ?')
      .all(closet.closet_key);
    const remainingIds = remainingRows
      .map((r) => Number(r.id))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
    let ownRemainingCount = 0;
    for (const r of remainingRows) {
      if (r.owner_user_id !== null && r.owner_user_id !== undefined && Number(r.owner_user_id) === userId) {
        ownRemainingCount += 1;
      } else {
        movedOthersCount += 1;
      }
    }
    reclaimed += ownRemainingCount;

    if (remainingIds.length > 0) {
      // 옮겨 가는 옷 중 다른 사람 소유였던 옷은 마지막 멤버 소유·개인 범위로 바꿔 다시 들어와 나가도 가져가지 못하게 해요.
      await forgetEarlierOwnersValues(conn, closet.closet_key, userId);
      await conn
        .prepare(
          `UPDATE garments
           SET closet_owner = ?, owner_user_id = ?, ownership_scope = 'personal'
           WHERE closet_owner = ? AND (owner_user_id IS NULL OR owner_user_id != ?)`
        )
        .run(destinationKey, userId, closet.closet_key, userId);
      await conn
        .prepare(
          `UPDATE garments
           SET closet_owner = ?, ownership_scope = 'personal'
           WHERE closet_owner = ?`
        )
        .run(destinationKey, closet.closet_key);
      await moveGarmentLifeEventsClosetInTx(conn, [...movedIds, ...remainingIds], destinationKey);
      await clearNonMemberLifeEventDetails(conn, remainingIds, destinationKey, {
        allowedAuthorIds: [userId],
      });
      await releaseDepartedCheckPictures(conn, closet.closet_key);
    } else if (movedIds.length > 0) {
      await moveGarmentLifeEventsClosetInTx(conn, movedIds, destinationKey);
    }

    await conn
      .prepare('UPDATE wear_logs SET closet_owner = ? WHERE closet_owner = ?')
      .run(destinationKey, closet.closet_key);
    await conn
      .prepare('UPDATE packing_lists SET closet_owner = ? WHERE closet_owner = ?')
      .run(destinationKey, closet.closet_key);
    await conn
      .prepare('UPDATE outfits SET closet_owner = ? WHERE closet_owner = ?')
      .run(destinationKey, closet.closet_key);
    await moveLaundryBasketInTx(conn, closet.closet_key, destinationKey, userId);
    await runOptionalTableStepInTx(conn, async (txConn) => {
      await txConn
        .prepare('UPDATE authenticity_submissions SET closet_owner = ? WHERE closet_owner = ?')
        .run(destinationKey, closet.closet_key);
    });
    await runOptionalTableStepInTx(conn, async (txConn) => {
      await txConn
        .prepare('DELETE FROM daily_outfit_director_cache WHERE closet_owner = ?')
        .run(closet.closet_key);
    });
    await conn.prepare('DELETE FROM closets WHERE id = ?').run(closet.id);
    return {
      reclaimedCount: reclaimed,
      movedOthersCount,
      keptAsPersonal: false,
      destinationClosetKey: destinationKey,
      remainingCount: 0,
    };
  }

  // 나간 사람이 적은 메모와 비용은 남은 사람에게 남기지 않아요. 날짜와 방법만 옷에 남아요.
  await conn
    .prepare(
      `UPDATE garment_life_events SET note = '', cost = NULL
       WHERE created_by_user_id = ?
         AND garment_id IN (SELECT id FROM garments WHERE closet_owner = ?)`
    )
    .run(userId, closet.closet_key);

  return {
    reclaimedCount: reclaimed,
    movedOthersCount,
    keptAsPersonal: false,
    destinationClosetKey: destinationKey || null,
    remainingCount,
  };
}

function resolveGarmentDepartureAction({
  isMine,
  ownershipScope,
  isLastMember,
  hasDestination,
  keepsClosetAsPersonal,
  reclaimOwnedItems,
}) {
  if (keepsClosetAsPersonal) {
    return isMine ? 'stay' : 'become_mine';
  }
  if (isLastMember && hasDestination) {
    return isMine ? 'move' : 'take_and_move';
  }
  if (hasDestination && reclaimOwnedItems && isMine && ownershipScope !== 'shared') {
    return 'move';
  }
  return 'stay';
}

export function buildLeavePlanInput({
  userId,
  closetKey,
  memberIds,
  destinationClosetKey,
  garments,
  reclaimOwnedItems = true,
}) {
  const uid = Number(userId);
  const cleanClosetKey = String(closetKey || '').trim();
  const sortedMemberIds = Array.from(
    new Set(
      (Array.isArray(memberIds) ? memberIds : [])
        .map((id) => Number(id))
        .filter((n) => Number.isFinite(n))
    )
  ).sort((a, b) => a - b);
  const isLastMember = !sortedMemberIds.some((id) => id !== uid);
  const cleanDestKey = destinationClosetKey ? String(destinationClosetKey).trim() : '';
  const hasDestination = Boolean(cleanDestKey && cleanDestKey !== cleanClosetKey);
  const keepsClosetAsPersonal = isLastMember && !hasDestination;
  const effectiveDestinationKey = hasDestination
    ? cleanDestKey
    : keepsClosetAsPersonal
      ? cleanClosetKey
      : null;

  const normalizedGarments = (Array.isArray(garments) ? garments : [])
    .map((g) => {
      const id = Number(g?.id);
      const ownerUserId =
        g?.owner_user_id === null || g?.owner_user_id === undefined
          ? null
          : Number(g.owner_user_id);
      const ownershipScope =
        String(g?.ownership_scope || 'personal').trim().toLowerCase() || 'personal';
      const isMine = ownerUserId !== null && ownerUserId === uid;
      const action = resolveGarmentDepartureAction({
        isMine,
        ownershipScope,
        isLastMember,
        hasDestination,
        keepsClosetAsPersonal,
        reclaimOwnedItems: Boolean(reclaimOwnedItems),
      });
      return { id, ownerUserId, ownershipScope, action };
    })
    .sort((a, b) => a.id - b.id);

  return {
    memberIds: sortedMemberIds,
    isLastMember,
    destinationClosetKey: effectiveDestinationKey,
    keepsClosetAsPersonal,
    garments: normalizedGarments,
  };
}

export function computeLeavePlanToken(planInput) {
  const sortedMemberIds = Array.from(
    new Set(
      (Array.isArray(planInput?.memberIds) ? planInput.memberIds : [])
        .map((id) => Number(id))
        .filter((n) => Number.isFinite(n))
    )
  ).sort((a, b) => a - b);
  const garments = (Array.isArray(planInput?.garments) ? planInput.garments : [])
    .map((g) => ({
      id: Number(g?.id),
      ownerUserId:
        g?.ownerUserId === null || g?.ownerUserId === undefined ? null : Number(g.ownerUserId),
      ownershipScope: String(g?.ownershipScope || 'personal').trim().toLowerCase() || 'personal',
      action: String(g?.action || 'stay'),
    }))
    .sort((a, b) => a.id - b.id);
  const payload = JSON.stringify({
    memberIds: sortedMemberIds,
    isLastMember: Boolean(planInput?.isLastMember),
    destinationClosetKey: planInput?.destinationClosetKey
      ? String(planInput.destinationClosetKey)
      : null,
    keepsClosetAsPersonal: Boolean(planInput?.keepsClosetAsPersonal),
    garments,
  });
  return crypto
    .createHash('sha256')
    .update(`ainventory-leave-plan-v2:${payload}`)
    .digest('hex')
    .slice(0, 16);
}

/**
 * Leaves a shared closet. Moves items only into a locked, verified private personal closet
 * (sole member, `personal`, not the closet being left). When the last member has no such
 * closet, keeps the closet as that member's personal closet (owner, pending invites revoked)
 * instead of deleting it and stranding rows. Only the leaving member's own life-event
 * notes and costs carry over.
 */
export async function leaveSharedCloset(
  db,
  userRow,
  closetKey,
  { reclaimOwnedItems = true, expectedPlan = undefined } = {}
) {
  const userId = Number(userRow.id);
  const cleanKey = String(closetKey || '').trim();
  const preferredKey = String(userRow.default_closet || '').trim();
  const hasExpectedPlan =
    expectedPlan !== undefined &&
    expectedPlan !== null &&
    !(typeof expectedPlan === 'string' && expectedPlan.trim() === '');
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const plan = await readDepartureLockPlan(db, cleanKey, userId, preferredKey);
    if (!plan) {
      return { ok: false, status: 404, error: '참여 중인 공유 옷장을 찾을 수 없습니다.' };
    }
    try {
      return await db.transaction(async (tx) => {
        const conn = tx || db;
        const { sourceCloset, lockedMembersByClosetId, destinationCloset } =
          await lockClosetsAndMembersForDeparture(conn, plan, userId, cleanKey);
        if (!sourceCloset) {
          return { ok: false, status: 404, error: '참여 중인 공유 옷장을 찾을 수 없습니다.' };
        }
        const sourceMembers = lockedMembersByClosetId.get(Number(sourceCloset.id)) || [];
        const membership = sourceMembers.find((m) => Number(m.user_id) === userId);
        if (!membership) {
          return { ok: false, status: 404, error: '참여 중인 공유 옷장을 찾을 수 없습니다.' };
        }
        if (sourceCloset.closet_type !== 'shared') {
          return { ok: false, status: 400, error: '개인 옷장이나 위시 옷장은 나갈 수 없습니다.' };
        }
        const joinedMemberRows = await conn
          .prepare(
            `SELECT cm.user_id
             FROM closet_members cm
             JOIN users u ON u.id = cm.user_id
             WHERE cm.closet_id = ?
             ORDER BY cm.user_id ASC`
          )
          .all(sourceCloset.id);
        const joinedMemberIds = (joinedMemberRows || []).map((m) => Number(m.user_id));

        if (sourceCloset.closet_key === preferredKey) {
          const hasOtherRealMembers = joinedMemberIds.some((id) => id !== userId);
          if (hasOtherRealMembers) {
            return {
              ok: false,
              status: 400,
              error: '본인의 기본 옷장을 공유 중입니다. 다른 멤버를 먼저 내보낸 뒤 개인 옷장으로 되돌려 주세요.',
            };
          }
        }

        if (hasExpectedPlan) {
          const garmentRows = await conn
            .prepare(
              'SELECT id, owner_user_id, ownership_scope FROM garments WHERE closet_owner = ? ORDER BY id ASC'
            )
            .all(sourceCloset.closet_key);
          const planInput = buildLeavePlanInput({
            userId,
            closetKey: sourceCloset.closet_key,
            memberIds: joinedMemberIds,
            destinationClosetKey: destinationCloset ? destinationCloset.closet_key : null,
            garments: garmentRows,
            reclaimOwnedItems,
          });
          const actualPlan = computeLeavePlanToken(planInput);
          if (String(expectedPlan).trim() !== actualPlan) {
            return {
              ok: false,
              status: 409,
              code: LEAVE_PLAN_CHANGED_CODE,
              error: LEAVE_PLAN_CHANGED_MESSAGE_KO,
              errorEn: LEAVE_PLAN_CHANGED_MESSAGE_EN,
            };
          }
        }

        const {
          reclaimedCount,
          movedOthersCount,
          keptAsPersonal,
          destinationClosetKey,
          remainingCount,
        } = await performMemberDepartureInTx(conn, {
          closet: sourceCloset,
          departingUserRow: userRow,
          destinationCloset,
          reclaimOwnedItems,
        });

        // 마지막 게스트가 스스로 나가 호스트 혼자 남으면 기본 옷장을 개인 옷장으로 되돌린다.
        if (remainingCount === 1 && !keptAsPersonal) {
          await restoreSoloDefaultClosetInTx(conn, sourceCloset);
        }
        return {
          ok: true,
          reclaimedCount,
          movedOthersCount,
          keptAsPersonal,
          destinationClosetKey,
        };
      });
    } catch (err) {
      if (err instanceof RetryDeparturePlanError && attempt < maxAttempts) {
        continue;
      }
      throw err;
    }
  }
  return { ok: false, status: 409, error: '옷장 정보가 바뀌고 있어요. 잠시 후 다시 시도해 주세요.' };
}

export async function removeClosetMember(db, actorRow, closetKey, targetUserId) {
  const actorId = Number(actorRow.id);
  const victimId = Number(targetUserId);
  const cleanKey = String(closetKey || '').trim();
  if (actorId === victimId) {
    return { ok: false, status: 400, error: '본인을 내보내려면 나가기를 이용해 주세요.' };
  }
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const initialVictim = await db.prepare('SELECT default_closet FROM users WHERE id = ?').get(victimId);
    const plan = await readDepartureLockPlan(
      db,
      cleanKey,
      victimId,
      initialVictim?.default_closet || ''
    );
    if (!plan) {
      return { ok: false, status: 404, error: '공유 옷장을 찾을 수 없습니다.' };
    }
    try {
      return await db.transaction(async (tx) => {
        const conn = tx || db;
        const { sourceCloset: freshCloset, lockedMembersByClosetId, destinationCloset } =
          await lockClosetsAndMembersForDeparture(conn, plan, victimId, cleanKey);
        if (!freshCloset || freshCloset.closet_type !== 'shared') {
          return { ok: false, status: 404, error: '공유 옷장을 찾을 수 없습니다.' };
        }

        const sourceMembers = lockedMembersByClosetId.get(Number(freshCloset.id)) || [];
        const actorMembership = sourceMembers.find((m) => Number(m.user_id) === actorId);
        if (!actorMembership) {
          return { ok: false, status: 404, error: '공유 옷장을 찾을 수 없습니다.' };
        }
        if (actorMembership.role !== 'owner') {
          return { ok: false, status: 403, error: '옷장 관리자만 멤버를 내보낼 수 있습니다.' };
        }

        const victimRow = await conn.prepare('SELECT * FROM users WHERE id = ?').get(victimId);
        if (!victimRow) {
          return { ok: false, status: 404, error: '대상 사용자를 찾을 수 없습니다.' };
        }
        if (!sourceMembers.some((m) => Number(m.user_id) === victimId)) {
          return { ok: false, status: 404, error: '참여 중인 공유 옷장을 찾을 수 없습니다.' };
        }
        if (freshCloset.closet_key === victimRow.default_closet) {
          const otherMembers = sourceMembers.filter((m) => Number(m.user_id) !== victimId);
          if (otherMembers.length > 0) {
            return {
              ok: false,
              status: 400,
              error: '본인의 기본 옷장을 공유 중입니다. 다른 멤버를 먼저 내보낸 뒤 개인 옷장으로 되돌려 주세요.',
            };
          }
        }

        const { reclaimedCount, remainingCount } = await performMemberDepartureInTx(conn, {
          closet: freshCloset,
          departingUserRow: victimRow,
          destinationCloset,
          reclaimOwnedItems: true,
        });

        // If actor's default_closet is now solo again, convert back to personal
        if (remainingCount <= 1 && cleanKey === actorRow.default_closet) {
          await conn
            .prepare("UPDATE closets SET closet_type = 'personal', updated_at = datetime('now') WHERE id = ?")
            .run(freshCloset.id);
          const stayingRows = await conn
            .prepare('SELECT id FROM garments WHERE closet_owner = ?')
            .all(cleanKey);
          const stayingIds = stayingRows
            .map((r) => Number(r.id))
            .filter((n) => Number.isSafeInteger(n) && n > 0);
          if (stayingIds.length > 0) {
            await clearNonMemberLifeEventDetails(conn, stayingIds, cleanKey, {
              allowedAuthorIds: [actorId],
            });
          }
        }

        return { ok: true, reclaimedCount };
      });
    } catch (err) {
      if (err instanceof RetryDeparturePlanError && attempt < maxAttempts) {
        continue;
      }
      throw err;
    }
  }
  return { ok: false, status: 409, error: '옷장 정보가 바뀌고 있어요. 잠시 후 다시 시도해 주세요.' };
}

class ProofReplayRollbackError extends Error {
  constructor() {
    super('POSSESSION_PROOF_REPLAYED');
    this.name = 'ProofReplayRollbackError';
  }
}

/**
 * Promotes a garment from the user's private wishlist closet into one of their
 * authorized real closets (`personal` or `shared`), setting owner metadata.
 * @param {any} db
 * @param {any} userRow
 * @param {number | string} garmentId
 * @param {{
 *   targetClosetKey?: string | null;
 *   ownershipScope?: string;
 *   purchaseDate?: string;
 *   purchaseStore?: string;
 *   ownershipProof?: any;
 *   storedPhotoUrls?: string[];
 *   outfitsToo?: boolean;
 *   pendingProofConsume?: { challengeId: string; imageSha256: string } | null;
 * }} options
 */
export async function promoteWishlistGarmentToCloset(
  db,
  userRow,
  garmentId,
  {
    targetClosetKey,
    ownershipScope = 'personal',
    purchaseDate = '',
    purchaseStore = '',
    ownershipProof = null,
    storedPhotoUrls = [],
    outfitsToo = undefined,
    pendingProofConsume = null,
  }
) {
  const userId = Number(userRow.id);
  const myWishlistKey = buildWishlistClosetKey(userId);
  if (!myWishlistKey) {
    return { ok: false, status: 403, error: '유효한 사용자 정보가 없습니다.' };
  }

  const garment = await db.prepare('SELECT * FROM garments WHERE id = ?').get(Number(garmentId));
  if (!garment) {
    return { ok: false, status: 404, error: '아이템을 찾을 수 없습니다.' };
  }
  const auth = await getAuthorizedClosetsForUser(db, userRow);
  if (garment.closet_owner !== myWishlistKey) {
    if (isAlreadyPromotedMemberGarment(garment, userId, myWishlistKey, auth.realClosets)) {
      return {
        ok: false,
        status: 409,
        code: WISHLIST_PROMOTE_CONFLICT_CODE,
        error: WISHLIST_PROMOTE_CONFLICT_MESSAGE_KO,
      };
    }
    return { ok: false, status: 400, error: '사고 싶은 옷에 담긴 아이템만 구매 완료로 옮길 수 있습니다.' };
  }

  const resolvedTarget = String(targetClosetKey || userRow.default_closet || '').trim();
  if (
    !resolvedTarget ||
    resolvedTarget === 'sample' ||
    isWishlistClosetKey(resolvedTarget) ||
    !auth.realClosets.includes(resolvedTarget)
  ) {
    return { ok: false, status: 403, error: '선택한 옷장에 옮길 권한이 없습니다.' };
  }

  const cleanScope = normalizeOwnershipScope(ownershipScope, 'personal');
  const cleanDate = String(purchaseDate || garment.purchase_date || getSeoulTodayIso()).trim().slice(0, 20);
  const cleanStore = String(purchaseStore || garment.purchase_store || '').trim().slice(0, 80);
  const proofMethod = ownershipProof?.method || 'none';
  const possessionVerified = proofMethod === 'live_camera' ? 1 : Number(garment.possession_verified || 0);
  const possessionProofId = ownershipProof?.proofId || garment.possession_proof_id || null;
  const possessionVerifiedAt = ownershipProof?.verifiedAt || garment.possession_verified_at || null;
  const receiptImageUrl = ownershipProof?.receiptUrl || garment.receipt_image_url || null;
  // A receipt that came with this move but was not checked is kept without a verified time.
  const hasNewReceipt = Boolean(ownershipProof?.receiptMeta);
  const receiptVerifiedAt = hasNewReceipt
    ? (proofMethod === 'receipt' && ownershipProof?.verifiedAt) || null
    : garment.receipt_verified_at || null;
  const receiptMetaJson = hasNewReceipt
    ? JSON.stringify(ownershipProof.receiptMeta)
    : garment.receipt_meta_json || '{}';
  const nextOriginalFrontUrl =
    ownershipProof?.originalFrontUrl || garment.original_front_url || null;
  const nextInventoryGrade = ownershipProof?.inventoryGrade || garment.inventory_grade || 'normal';

  let promoted;
  try {
    promoted = await withClosetWrite(
      db,
      {
        userId,
        closetKey: resolvedTarget,
        need: 'editor',
        role: userRow.role || null,
        defaultCloset: userRow.default_closet || null,
        skipMembershipCheck: isOwnedPersonalCloset(userRow, auth, resolvedTarget),
      },
      async (conn) => {
        const lockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
        const freshGarment = await conn
          .prepare(`SELECT id, closet_owner FROM garments WHERE id = ?${lockClause}`)
          .get(garment.id);
        if (!freshGarment) {
          return { ok: false, status: 404, error: '아이템을 찾을 수 없습니다.' };
        }
        if (freshGarment.closet_owner !== myWishlistKey) {
          return {
            ok: false,
            status: 409,
            code: WISHLIST_PROMOTE_CONFLICT_CODE,
            error: WISHLIST_PROMOTE_CONFLICT_MESSAGE_KO,
          };
        }

        // Proof pictures that were stored before this request may have left the closet meanwhile.
        if (!(await areUploadsUsableInCloset(conn, resolvedTarget, storedPhotoUrls))) {
          return { ok: false, status: 403, error: '다른 사용자의 업로드 이미지를 참조할 수 없습니다.' };
        }

        // Check in this same transaction which of this member's outfits would lose their last wish item.
        const candidateOutfits = await conn
          .prepare(
            'SELECT id, title, item_ids FROM outfits WHERE closet_owner = ? AND includes_wishlist = 1 ORDER BY id ASC'
          )
          .all(myWishlistKey);

        const movingOutfits = [];
        for (const outfit of candidateOutfits) {
          let ids = [];
          try {
            ids = JSON.parse(outfit.item_ids || '[]').map(Number).filter(Boolean);
          } catch {
            ids = [];
          }
          if (!ids.includes(Number(garment.id))) continue;
          const remainingWishIds = ids.filter((id) => id !== Number(garment.id));
          let hasOtherWish = false;
          if (remainingWishIds.length > 0) {
            const placeholders = remainingWishIds.map(() => '?').join(', ');
            const remainingWish = await conn
              .prepare(
                `SELECT COUNT(*) AS cnt FROM garments
                 WHERE id IN (${placeholders}) AND closet_owner = ?`
              )
              .get(...remainingWishIds, myWishlistKey);
            hasOtherWish = Number(remainingWish?.cnt || 0) > 0;
          }
          if (!hasOtherWish) {
            movingOutfits.push({
              id: outfit.id,
              title: String(outfit.title || '').trim(),
              itemIds: ids,
            });
          }
        }

        let targetHasOtherMembers = false;
        if (movingOutfits.length > 0) {
          const activeMemberRow = await conn
            .prepare(
              `SELECT COUNT(DISTINCT cm.user_id) AS cnt
               FROM closet_members cm
               JOIN closets c ON c.id = cm.closet_id
               JOIN users u ON u.id = cm.user_id
               WHERE c.closet_key = ?`
            )
            .get(resolvedTarget);
          targetHasOtherMembers = Number(activeMemberRow?.cnt || 0) > 1;
        }

        const hasOutfitsChoice = typeof outfitsToo === 'boolean';
        if (targetHasOtherMembers && movingOutfits.length > 0 && !hasOutfitsChoice) {
          const otherItemIds = new Set();
          for (const outfit of movingOutfits) {
            for (const id of outfit.itemIds) {
              if (id !== Number(garment.id)) otherItemIds.add(id);
            }
          }
          let privateItemCount = 0;
          const otherIdList = Array.from(otherItemIds);
          for (let i = 0; i < otherIdList.length; i += 200) {
            const chunk = otherIdList.slice(i, i + 200);
            const placeholders = chunk.map(() => '?').join(', ');
            const privateRow = await conn
              .prepare(
                `SELECT COUNT(*) AS cnt FROM garments
                 WHERE id IN (${placeholders}) AND closet_owner != ?`
              )
              .get(...chunk, resolvedTarget);
            privateItemCount += Number(privateRow?.cnt || 0);
          }
          return {
            ok: false,
            status: 409,
            code: OUTFIT_MOVE_CHOICE_NEEDED_CODE,
            error: OUTFIT_MOVE_CHOICE_NEEDED_MESSAGE_KO,
            outfitCount: movingOutfits.length,
            outfitTitles: movingOutfits.map((o) => o.title),
            privateItemCount,
          };
        }

        let outfitTargetCloset = resolvedTarget;
        if (targetHasOtherMembers && outfitsToo === false && movingOutfits.length > 0) {
          const privateCloset = await findPrivateDestinationCloset(
            conn,
            userId,
            resolvedTarget,
            userRow.default_closet
          );
          outfitTargetCloset = privateCloset ? privateCloset.closet_key : myWishlistKey;
        }

        const moveRes = await conn
          .prepare(
            `UPDATE garments
             SET closet_owner = ?,
                 owner_user_id = ?,
                 ownership_scope = ?,
                 source_closet_key = ?,
                 purchase_date = ?,
                 purchase_store = ?,
                 possession_verified = ?,
                 possession_proof_id = ?,
                 possession_verified_at = ?,
                 ownership_proof_method = ?,
                 receipt_image_url = ?,
                 receipt_verified_at = ?,
                 receipt_meta_json = ?,
                 original_front_url = ?,
                 inventory_grade = ?,
                 status = 'active'
             WHERE id = ? AND closet_owner = ?`
          )
          .run(
            resolvedTarget,
            userId,
            cleanScope,
            userRow.default_closet || resolvedTarget,
            cleanDate,
            cleanStore,
            possessionVerified,
            possessionProofId,
            possessionVerifiedAt,
            proofMethod,
            receiptImageUrl,
            receiptVerifiedAt,
            receiptMetaJson,
            nextOriginalFrontUrl,
            nextInventoryGrade,
            garment.id,
            myWishlistKey
          );
        if (Number(moveRes?.changes || 0) === 0) {
          return {
            ok: false,
            status: 409,
            code: WISHLIST_PROMOTE_CONFLICT_CODE,
            error: WISHLIST_PROMOTE_CONFLICT_MESSAGE_KO,
          };
        }

        // Consume deferred live proof only after the garment update succeeds so a 409 choice prompt never burns it.
        if (pendingProofConsume?.challengeId) {
          const consumedAt = new Date().toISOString();
          const consumeRes = await conn
            .prepare(
              "UPDATE capture_proof_challenges SET status = 'consumed', consumed_at = ? WHERE challenge_id = ? AND status = 'verified' AND image_sha256 = ?"
            )
            .run(
              consumedAt,
              pendingProofConsume.challengeId,
              String(pendingProofConsume.imageSha256 || '')
            );
          if (Number(consumeRes?.changes || 0) === 0) {
            throw new ProofReplayRollbackError();
          }
        }

        await clearNonMemberLifeEventDetails(conn, [Number(garment.id)], resolvedTarget, {
          fallbackMemberIds: [userId],
        });

        for (const outfit of movingOutfits) {
          await conn
            .prepare(
              'UPDATE outfits SET includes_wishlist = 0, closet_owner = ? WHERE id = ? AND closet_owner = ? AND includes_wishlist = 1'
            )
            .run(outfitTargetCloset, outfit.id, myWishlistKey);
        }
        const updated = await conn
          .prepare('SELECT * FROM garments WHERE id = ? AND closet_owner = ?')
          .get(garment.id, resolvedTarget);
        return { ok: true, garment: updated };
      }
    );
  } catch (err) {
    if (err instanceof ProofReplayRollbackError) {
      return {
        ok: false,
        status: 409,
        code: 'POSSESSION_PROOF_REPLAYED',
        error: '이미 사용된 실물 인증 토큰입니다. 새로 촬영해 주세요.',
      };
    }
    if (isClosetAccessRevokedError(err)) {
      return { ok: false, status: 403, code: err.code, error: err.message };
    }
    throw err;
  }
  return promoted;
}
