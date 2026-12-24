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

import crypto from 'node:crypto';
import { clearNonMemberLifeEventDetails } from './garmentLifeEventService.js';
import { SITE_DEMO_ROLE_CODE } from './rbac.js';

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

/**
 * Single Source of Truth for closet access control across `api.js`, `vtonRouter.js`, and `start.js`.
 * Enforces:
 *  - `site_demo`: read-only `sample` only
 *  - Real users: own `personal` + joined `shared` closets + ONLY their own `wishlist_u<id>`
 *  - Demo couple (`husband` / `wife`) & `admin` backward-compatible rules preserved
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

  const realSet = new Set();
  const sharedSet = new Set();
  const writableSet = new Set();

  if (defaultCloset && defaultCloset !== 'sample') {
    realSet.add(defaultCloset);
    writableSet.add(defaultCloset);
  }

  if (role === 'admin') {
    realSet.add('husband');
    realSet.add('wife');
    writableSet.add('husband');
    writableSet.add('wife');
  } else if (defaultCloset === 'husband' || defaultCloset === 'wife') {
    realSet.add('husband');
    realSet.add('wife');
    writableSet.add('husband');
    writableSet.add('wife');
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
    writableSet.add(key);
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

  return {
    realClosets: Array.from(realSet),
    sharedClosets: Array.from(sharedSet),
    wishlistCloset: wishlistKey,
    allReadable: Array.from(readableSet),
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

    const countRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
      .get(row.closet_key);

    const pendingInvites = await db
      .prepare(
        `SELECT id, mode, channel, invitee_email, shared_closet_name, status, expires_at, created_at
         FROM closet_invitations
         WHERE closet_id = ? AND status = 'pending' AND expires_at > ?
         ORDER BY id DESC LIMIT 10`
      )
      .all(row.id, new Date().toISOString());

    realClosets.push({
      id: Number(row.id),
      closetKey: row.closet_key,
      closetType: row.closet_type === 'shared' ? 'shared' : 'personal',
      name: row.name,
      myRole: row.my_role,
      isDefaultPersonal: row.closet_key === userRow.default_closet,
      itemCount: Number(countRow?.cnt || 0),
      memberCount: members.length,
      members: members.map((m) => ({
        userId: Number(m.user_id),
        username: m.username,
        displayName: m.display_label || m.display_name || m.username,
        role: m.role,
        isMe: Number(m.user_id) === userId,
        joinedAt: m.joined_at,
      })),
      pendingInvitations: pendingInvites.map((inv) => ({
        id: Number(inv.id),
        mode: inv.mode,
        channel: inv.channel,
        inviteeEmail: inv.invitee_email || null,
        sharedClosetName: inv.shared_closet_name || null,
        expiresAt: inv.expires_at,
        createdAt: inv.created_at,
      })),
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
  const closet = await db
    .prepare(
      `SELECT c.* FROM closets c
       JOIN closet_members cm ON cm.closet_id = c.id
       WHERE c.closet_key = ? AND cm.user_id = ?`
    )
    .get(closetKey, Number(userId));

  if (!closet) {
    return { ok: false, status: 404, error: '옷장을 찾을 수 없거나 수정 권한이 없습니다.' };
  }
  if (closet.closet_type === 'wishlist') {
    return { ok: false, status: 400, error: '위시 옷장 이름은 변경할 수 없습니다.' };
  }

  await db
    .prepare("UPDATE closets SET name = ?, updated_at = datetime('now') WHERE id = ?")
    .run(cleanName, closet.id);

  return { ok: true, closet: { ...closet, name: cleanName } };
}

/**
 * Issues a single-use invitation link (token hash persisted; raw token returned once).
 * Rejects inviting into a private wishlist closet.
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

  const closet = await db
    .prepare(
      `SELECT c.* FROM closets c
       JOIN closet_members cm ON cm.closet_id = c.id
       WHERE c.closet_key = ? AND cm.user_id = ?`
    )
    .get(targetKey, inviterId);

  if (!closet) {
    return { ok: false, status: 403, error: '해당 옷장에 초대할 권한이 없습니다.' };
  }
  if (closet.closet_type === 'wishlist') {
    return { ok: false, status: 400, error: '개인 위시 옷장은 공유할 수 없습니다.' };
  }

  const { rawToken, tokenHash } = generateInviteToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS).toISOString();
  const cleanSharedName =
    cleanMode === 'merge'
      ? sanitizeClosetName(
          sharedClosetName || (closet.closet_type === 'shared' ? closet.name : '우리 옷장'),
          '우리 옷장'
        )
      : closet.name;

  const insertRes = await db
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

/**
 * Public (unauthenticated-safe) invitation preview for `/app/invite/:token`.
 * Never exposes invitee email, private tokens, or garment contents.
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
  const effectiveStatus =
    row.status === 'pending' && isExpired ? 'expired' : row.status;

  const inviterCountRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
    .get(row.closet_key);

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

    if (currentUserRow.default_closet && currentUserRow.default_closet !== 'sample') {
      const myCount = await db
        .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
        .get(currentUserRow.default_closet);
      myPersonalItemCount = Number(myCount?.cnt || 0);
    }
  }

  return {
    ok: true,
    invitation: {
      valid: effectiveStatus === 'pending',
      status: effectiveStatus,
      mode: row.mode === 'merge' ? 'merge' : 'invite',
      inviterName: row.inviter_display_name || row.inviter_username || '멤버',
      closetName: row.shared_closet_name || row.closet_name || '우리 옷장',
      inviterItemCount: Number(inviterCountRow?.cnt || 0),
      myPersonalItemCount,
      alreadyMember,
      isInviterSelf,
      expiresAt: row.expires_at,
    },
  };
}

/**
 * Accepts an invitation inside an ACID transaction:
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
    await db.prepare("UPDATE closet_invitations SET status = 'expired' WHERE id = ?").run(inv.id);
    return { ok: false, status: 410, error: '만료된 초대 링크입니다. 새 초대를 요청해 주세요.' };
  }

  const acceptorId = Number(acceptorRow.id);
  const inviterId = Number(inv.inviter_user_id);
  if (acceptorId === inviterId) {
    return { ok: false, status: 400, error: '본인이 만든 초대는 수락할 수 없습니다.' };
  }

  const acceptorDisplayName = String(acceptorRow.display_name || acceptorRow.username || 'Member').trim();
  const inviterDisplayName = String(inv.inviter_display_name || inv.inviter_username || 'Member').trim();
  const acceptorPersonalKey = String(acceptorRow.default_closet || '').trim();
  const nowIso = new Date().toISOString();

  const txResult = await db.transaction(async () => {
    // Re-check status inside transaction to prevent double-accept races
    const freshInv = await db
      .prepare('SELECT status FROM closet_invitations WHERE id = ?')
      .get(inv.id);
    if (!freshInv || freshInv.status !== 'pending') {
      return { conflict: true };
    }

    let finalClosetId = Number(inv.closet_id);
    let finalClosetKey = inv.closet_key;
    let finalClosetName = inv.shared_closet_name || inv.closet_name || '우리 옷장';
    let mergedInviterCount = 0;
    let mergedAcceptorCount = 0;

    const movedGarmentIds = [];
    if (inv.mode === 'merge') {
      if (inv.closet_type === 'shared') {
        // Target is already a shared closet: join it and merge acceptor's personal garments in
        finalClosetId = Number(inv.closet_id);
        finalClosetKey = inv.closet_key;
        finalClosetName = inv.closet_name;
      } else {
        // Merging two personal closets -> create a dedicated shared closet so personal slots remain intact
        finalClosetKey = `shared_${crypto.randomBytes(6).toString('hex')}`;
        const createdShared = await db
          .prepare(
            `INSERT INTO closets (closet_key, closet_type, name, created_by_user_id)
             VALUES (?, 'shared', ?, ?)`
          )
          .run(finalClosetKey, finalClosetName, inviterId);
        finalClosetId = Number(createdShared.lastInsertRowid);

        await db
          .prepare(
            `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
             VALUES (?, ?, 'owner', ?)`
          )
          .run(finalClosetId, inviterId, inviterDisplayName);

        // Move inviter's personal real garments into the new shared closet with owner & source preserved
        const inviterGarmentRows = await db
          .prepare('SELECT id FROM garments WHERE closet_owner = ?')
          .all(inv.closet_key);
        for (const r of inviterGarmentRows) movedGarmentIds.push(Number(r.id));
        const moveInviter = await db
          .prepare(
            `UPDATE garments
             SET owner_user_id = COALESCE(owner_user_id, ?),
                 source_closet_key = COALESCE(source_closet_key, closet_owner),
                 closet_owner = ?
             WHERE closet_owner = ?`
          )
          .run(inviterId, finalClosetKey, inv.closet_key);
        mergedInviterCount = Number(moveInviter.changes || 0);
      }

      // Add acceptor as editor member
      await db
        .prepare(
          `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
           VALUES (?, ?, 'editor', ?)`
        )
        .run(finalClosetId, acceptorId, acceptorDisplayName);

      // Move acceptor's personal real garments into the shared closet (never touch wishlist_u*)
      if (
        acceptorPersonalKey &&
        acceptorPersonalKey !== 'sample' &&
        !isWishlistClosetKey(acceptorPersonalKey) &&
        acceptorPersonalKey !== finalClosetKey
      ) {
        const acceptorGarmentRows = await db
          .prepare('SELECT id FROM garments WHERE closet_owner = ?')
          .all(acceptorPersonalKey);
        for (const r of acceptorGarmentRows) movedGarmentIds.push(Number(r.id));
        const moveAcceptor = await db
          .prepare(
            `UPDATE garments
             SET owner_user_id = COALESCE(owner_user_id, ?),
                 source_closet_key = COALESCE(source_closet_key, closet_owner),
                 closet_owner = ?
             WHERE closet_owner = ?`
          )
          .run(acceptorId, finalClosetKey, acceptorPersonalKey);
        mergedAcceptorCount = Number(moveAcceptor.changes || 0);
      }

      if (movedGarmentIds.length > 0) {
        await clearNonMemberLifeEventDetails(db, movedGarmentIds, finalClosetKey, {
          fallbackMemberIds: [inviterId, acceptorId],
        });
      }
    } else {
      // 'invite' mode: promote target closet to 'shared' and stamp owner_user_id on legacy untagged items
      if (inv.closet_type !== 'shared') {
        await db
          .prepare(
            `UPDATE closets
             SET closet_type = 'shared', updated_at = datetime('now')
             WHERE id = ?`
          )
          .run(finalClosetId);
      }
      await db
        .prepare(
          `UPDATE garments
           SET owner_user_id = COALESCE(owner_user_id, ?),
               source_closet_key = COALESCE(source_closet_key, closet_owner)
           WHERE closet_owner = ? AND owner_user_id IS NULL`
        )
        .run(inviterId, finalClosetKey);

      await db
        .prepare(
          `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
           VALUES (?, ?, 'editor', ?)`
        )
        .run(finalClosetId, acceptorId, acceptorDisplayName);
    }

    await db
      .prepare(
        `UPDATE closet_invitations
         SET status = 'accepted', accepted_by_user_id = ?, accepted_at = ?
         WHERE id = ?`
      )
      .run(acceptorId, nowIso, inv.id);

    return {
      conflict: false,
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

  if (txResult.conflict) {
    return { ok: false, status: 409, error: '이미 처리된 초대 링크입니다.' };
  }

  return {
    ok: true,
    mode: inv.mode,
    ...txResult,
  };
}

export async function revokeClosetInvitation(db, userId, invitationId) {
  const inv = await db
    .prepare(
      `SELECT inv.id, inv.inviter_user_id, inv.closet_id
       FROM closet_invitations inv
       JOIN closet_members cm ON cm.closet_id = inv.closet_id AND cm.user_id = ?
       WHERE inv.id = ? AND inv.status = 'pending'`
    )
    .get(Number(userId), Number(invitationId));

  if (!inv) {
    return { ok: false, status: 404, error: '취소할 대기 초대를 찾을 수 없습니다.' };
  }

  await db
    .prepare("UPDATE closet_invitations SET status = 'revoked' WHERE id = ?")
    .run(inv.id);

  return { ok: true };
}

/**
 * Leaves a shared closet. When `reclaimOwnedItems` is true, garments originally
 * owned by the departing user (`owner_user_id === userId` and `ownership_scope !== 'shared'`)
 * are safely moved back into their personal closet (`userRow.default_closet`).
 */
export async function leaveSharedCloset(db, userRow, closetKey, { reclaimOwnedItems = true } = {}) {
  const userId = Number(userRow.id);
  const closet = await db
    .prepare(
      `SELECT c.*, cm.role AS my_role
       FROM closets c
       JOIN closet_members cm ON cm.closet_id = c.id
       WHERE c.closet_key = ? AND cm.user_id = ?`
    )
    .get(closetKey, userId);

  if (!closet) {
    return { ok: false, status: 404, error: '참여 중인 공유 옷장을 찾을 수 없습니다.' };
  }
  if (closet.closet_type !== 'shared') {
    return { ok: false, status: 400, error: '개인 옷장이나 위시 옷장은 나갈 수 없습니다.' };
  }
  if (closet.closet_key === userRow.default_closet) {
    const otherMembers = await db
      .prepare('SELECT user_id FROM closet_members WHERE closet_id = ? AND user_id != ?')
      .all(closet.id, userId);
    if (otherMembers.length > 0) {
      return {
        ok: false,
        status: 400,
        error: '본인의 기본 옷장을 공유 중입니다. 다른 멤버를 먼저 내보낸 뒤 개인 옷장으로 되돌려 주세요.',
      };
    }
  }

  const personalKey = String(userRow.default_closet || '').trim();
  const reclaimedCount = await db.transaction(async () => {
    let reclaimed = 0;
    if (
      reclaimOwnedItems &&
      personalKey &&
      personalKey !== 'sample' &&
      personalKey !== closet.closet_key &&
      !isWishlistClosetKey(personalKey)
    ) {
      const movedRows = await db
        .prepare(
          `SELECT id FROM garments
           WHERE closet_owner = ? AND owner_user_id = ? AND ownership_scope != 'shared'`
        )
        .all(closet.closet_key, userId);
      const movedIds = movedRows
        .map((r) => Number(r.id))
        .filter((n) => Number.isSafeInteger(n) && n > 0);
      const moveRes = await db
        .prepare(
          `UPDATE garments
           SET closet_owner = ?
           WHERE closet_owner = ? AND owner_user_id = ? AND ownership_scope != 'shared'`
        )
        .run(personalKey, closet.closet_key, userId);
      reclaimed = Number(moveRes.changes || 0);
      if (movedIds.length > 0) {
        await clearNonMemberLifeEventDetails(db, movedIds, personalKey, {
          fallbackMemberIds: [userId],
        });
      }
    }

    await db
      .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
      .run(closet.id, userId);

    // 나간 사람이 적은 메모와 비용은 남은 사람에게 남기지 않아요. 날짜와 방법만 옷에 남아요.
    await db
      .prepare(
        `UPDATE garment_life_events SET note = '', cost = NULL
         WHERE created_by_user_id = ?
           AND garment_id IN (SELECT id FROM garments WHERE closet_owner = ?)`
      )
      .run(userId, closet.closet_key);

    // Promote oldest remaining member to owner if no owner remains
    const remainingMembers = await db
      .prepare('SELECT user_id, role FROM closet_members WHERE closet_id = ? ORDER BY joined_at ASC')
      .all(closet.id);

    if (remainingMembers.length === 0) {
      await db.prepare('DELETE FROM closets WHERE id = ?').run(closet.id);
    } else if (!remainingMembers.some((m) => m.role === 'owner')) {
      await db
        .prepare("UPDATE closet_members SET role = 'owner' WHERE closet_id = ? AND user_id = ?")
        .run(closet.id, remainingMembers[0].user_id);
    }

    return reclaimed;
  });

  return { ok: true, reclaimedCount };
}

export async function removeClosetMember(db, actorRow, closetKey, targetUserId) {
  const actorId = Number(actorRow.id);
  const victimId = Number(targetUserId);
  if (actorId === victimId) {
    return { ok: false, status: 400, error: '본인을 내보내려면 나가기를 이용해 주세요.' };
  }

  const actorMembership = await db
    .prepare(
      `SELECT c.id, c.closet_type, cm.role
       FROM closets c
       JOIN closet_members cm ON cm.closet_id = c.id
       WHERE c.closet_key = ? AND cm.user_id = ?`
    )
    .get(closetKey, actorId);

  if (!actorMembership || actorMembership.closet_type !== 'shared') {
    return { ok: false, status: 404, error: '공유 옷장을 찾을 수 없습니다.' };
  }
  if (actorMembership.role !== 'owner') {
    return { ok: false, status: 403, error: '옷장 관리자만 멤버를 내보낼 수 있습니다.' };
  }

  const victimRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(victimId);
  if (!victimRow) {
    return { ok: false, status: 404, error: '대상 사용자를 찾을 수 없습니다.' };
  }

  const res = await leaveSharedCloset(db, victimRow, closetKey, { reclaimOwnedItems: true });
  if (!res.ok) return res;

  // If actor's default_closet is now solo again, convert back to personal
  const remainingCount = await db
    .prepare('SELECT COUNT(*) AS cnt FROM closet_members WHERE closet_id = ?')
    .get(actorMembership.id);
  if (Number(remainingCount?.cnt || 0) <= 1 && closetKey === actorRow.default_closet) {
    await db
      .prepare("UPDATE closets SET closet_type = 'personal', updated_at = datetime('now') WHERE id = ?")
      .run(actorMembership.id);
    const stayingRows = await db
      .prepare('SELECT id FROM garments WHERE closet_owner = ?')
      .all(closetKey);
    const stayingIds = stayingRows
      .map((r) => Number(r.id))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
    if (stayingIds.length > 0) {
      await clearNonMemberLifeEventDetails(db, stayingIds, closetKey, {
        fallbackMemberIds: [actorId],
      });
    }
  }

  return { ok: true, reclaimedCount: res.reclaimedCount };
}

/**
 * Promotes a garment from the user's private wishlist closet into one of their
 * authorized real closets (`personal` or `shared`), setting owner metadata.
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
  if (garment.closet_owner !== myWishlistKey) {
    return { ok: false, status: 400, error: '사고 싶은 옷에 담긴 아이템만 구매 완료로 옮길 수 있습니다.' };
  }

  const auth = await getAuthorizedClosetsForUser(db, userRow);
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
  const cleanDate = String(purchaseDate || new Date().toISOString().slice(0, 10)).trim().slice(0, 20);
  const cleanStore = String(purchaseStore || garment.purchase_store || '').trim().slice(0, 80);
  const proofMethod = ownershipProof?.method || 'none';
  const possessionVerified = proofMethod === 'live_camera' ? 1 : Number(garment.possession_verified || 0);
  const possessionProofId = ownershipProof?.proofId || garment.possession_proof_id || null;
  const possessionVerifiedAt = ownershipProof?.verifiedAt || garment.possession_verified_at || null;
  const receiptImageUrl = ownershipProof?.receiptUrl || garment.receipt_image_url || null;
  const receiptVerifiedAt =
    proofMethod === 'receipt'
      ? ownershipProof?.verifiedAt || new Date().toISOString()
      : garment.receipt_verified_at || null;
  const receiptMetaJson =
    proofMethod === 'receipt'
      ? JSON.stringify(ownershipProof?.receiptMeta || {})
      : garment.receipt_meta_json || '{}';
  const nextOriginalFrontUrl =
    ownershipProof?.originalFrontUrl || garment.original_front_url || null;
  const nextInventoryGrade = ownershipProof?.inventoryGrade || garment.inventory_grade || 'normal';

  await db.transaction(async () => {
    await db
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
         WHERE id = ?`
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
        garment.id
      );

    await clearNonMemberLifeEventDetails(db, [Number(garment.id)], resolvedTarget, {
      fallbackMemberIds: [userId],
    });

    // Recompute includes_wishlist on any saved outfits referencing this item
    const candidateOutfits = await db
      .prepare('SELECT id, item_ids FROM outfits WHERE closet_owner = ? AND includes_wishlist = 1')
      .all(myWishlistKey);

    for (const outfit of candidateOutfits) {
      let ids = [];
      try {
        ids = JSON.parse(outfit.item_ids || '[]').map(Number).filter(Boolean);
      } catch {
        ids = [];
      }
      if (!ids.includes(Number(garment.id))) continue;
      const placeholders = ids.map(() => '?').join(', ');
      const remainingWish = await db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM garments
           WHERE id IN (${placeholders}) AND closet_owner = ?`
        )
        .get(...ids, myWishlistKey);
      if (Number(remainingWish?.cnt || 0) === 0) {
        await db
          .prepare('UPDATE outfits SET includes_wishlist = 0, closet_owner = ? WHERE id = ?')
          .run(resolvedTarget, outfit.id);
      }
    }
  });

  const updated = await db.prepare('SELECT * FROM garments WHERE id = ?').get(garment.id);
  return { ok: true, garment: updated };
}
