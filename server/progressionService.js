/**
 * server/progressionService.js
 * ---------------------------------------------------------------------------
 * Server-authoritative Diablo II-inspired Level-Up (Lv.1-Lv.99) & 3-Branch
 * Atelier Skill Tree persistence service.
 *
 * Integrates natively with `user_economy_state` (level-up `i` bonus & skill
 * respec cost) and performs 1-time idempotent retroactive XP backfill for
 * existing users based on their real garments, wear logs, and impulse checks.
 */

import {
  ATELIER_TITLES,
  LEVEL_UP_REWARD_I,
  SKILL_RESPEC_COST_I,
  SKILL_TREE_BRANCHES,
  SKILL_TREE_NODES,
  XP_ACTION_REWARDS,
  canAllocateSkill,
  computeActiveSkillPerks,
  computeLevelFromXp,
  getUnlockedTitlesForLevel,
  resolveActiveAtelierTitle,
} from '../src/shared/progressionEngine.js';
import { creditSystemEconomyInTx, debitSystemEconomyInTx } from './economyLedgerService.js';
import { ensureUserStateTables, getUserEconomyState } from './userStateService.js';

const initializedDbs = new WeakSet();

export async function ensureProgressionTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_progression (
      user_id INTEGER PRIMARY KEY,
      level INTEGER NOT NULL DEFAULT 1,
      total_xp INTEGER NOT NULL DEFAULT 0,
      active_title TEXT NOT NULL DEFAULT 'apprentice',
      respec_count INTEGER NOT NULL DEFAULT 0,
      backfilled_at TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_progression_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      action_type TEXT NOT NULL,
      event_key TEXT NOT NULL UNIQUE,
      xp_delta INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_user_progression_events_user_action
      ON user_progression_events (user_id, action_type, created_at)
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_skill_allocations (
      user_id INTEGER NOT NULL,
      skill_id TEXT NOT NULL,
      rank INTEGER NOT NULL DEFAULT 1,
      allocated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, skill_id)
    )
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureProgressionTables(db);
}

async function getAllocationMap(db, userId) {
  const rows = await db
    .prepare('SELECT skill_id, rank FROM user_skill_allocations WHERE user_id = ?')
    .all(Number(userId));
  const map = {};
  for (const row of rows || []) {
    if (row?.skill_id && Number(row.rank) > 0) {
      map[String(row.skill_id)] = Number(row.rank);
    }
  }
  return map;
}

/**
 * Lock order shared with account deletion: user row first, then progression, allocations, balance.
 * Returns false when the account is gone, so nothing is written for a deleted member.
 * @param {any} conn
 * @param {number} uid
 */
async function lockLiveUserRow(conn, uid) {
  const lockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
  return Boolean(await conn.prepare(`SELECT id FROM users WHERE id = ?${lockClause}`).get(uid));
}

/**
 * 1-time idempotent retroactive XP backfill from existing user wardrobe activity.
 */
export async function ensureRetroactiveBackfill(db, userId) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return null;

  const existing = await db
    .prepare('SELECT * FROM user_progression WHERE user_id = ?')
    .get(uid);
  if (existing && existing.backfilled_at) {
    return existing;
  }

  // Compute historical activity outside the write tx so missing optional tables never abort Postgres.
  let backfillXp = 0;
  try {
    const userRow = await db
      .prepare('SELECT default_closet FROM users WHERE id = ?')
      .get(uid);
    const closetKey = userRow?.default_closet ? String(userRow.default_closet) : '';
    if (closetKey) {
      const garmentRow = await db
        .prepare('SELECT COUNT(*) as c FROM garments WHERE closet_owner = ?')
        .get(closetKey);
      const wearRow = await db
        .prepare('SELECT COUNT(*) as c FROM wear_logs WHERE closet_owner = ?')
        .get(closetKey);
      const defendRow = await db
        .prepare("SELECT COUNT(*) as c FROM shopping_checks WHERE closet_owner = ? AND LOWER(TRIM(COALESCE(decision, ''))) IN ('passed', 'skip')")
        .get(closetKey);
      const garmentCount = Math.min(40, Number(garmentRow?.c || 0));
      const wearCount = Math.min(60, Number(wearRow?.c || 0));
      const defendCount = Math.min(20, Number(defendRow?.c || 0));
      backfillXp = garmentCount * 10 + wearCount * 15 + defendCount * 20;
    }
  } catch {
    backfillXp = 0;
  }

  const runTx = typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);
  return runTx(async (tx) => {
    const conn = tx || db;
    const lockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const nowIso = new Date().toISOString();
    if (!(await lockLiveUserRow(conn, uid))) return null;

    await conn
      .prepare(
        `INSERT INTO user_progression (user_id, level, total_xp, active_title, respec_count, backfilled_at, updated_at)
         VALUES (?, 1, 0, 'apprentice', 0, NULL, ?)
         ON CONFLICT(user_id) DO NOTHING`
      )
      .run(uid, nowIso);

    const locked = await conn
      .prepare(`SELECT * FROM user_progression WHERE user_id = ?${lockClause}`)
      .get(uid);
    if (locked && locked.backfilled_at) {
      return locked;
    }

    const baseXp = Math.max(0, Number(locked?.total_xp || 0)) + backfillXp;
    const computed = computeLevelFromXp(baseXp);
    const title = resolveActiveAtelierTitle(computed.level, locked?.active_title);

    const upd = await conn
      .prepare(
        `UPDATE user_progression
         SET level = ?,
             total_xp = ?,
             active_title = ?,
             backfilled_at = ?,
             updated_at = ?
         WHERE user_id = ?
           AND backfilled_at IS NULL
           AND total_xp <= ?`
      )
      .run(computed.level, computed.totalXp, title.id, nowIso, nowIso, uid, computed.totalXp);

    if (Number(upd?.changes ?? 0) > 0 && backfillXp > 0) {
      await conn
        .prepare(
          `INSERT OR IGNORE INTO user_progression_events (user_id, action_type, event_key, xp_delta, meta_json, created_at)
           VALUES (?, 'retroactive_backfill', ?, ?, ?, ?)`
        )
        .run(uid, `retroactive_backfill:${uid}`, backfillXp, JSON.stringify({ backfillXp }), nowIso);
    }

    return conn.prepare('SELECT * FROM user_progression WHERE user_id = ?').get(uid);
  });
}

/**
 * Server-authoritative XP award with idempotency (`eventKey`), daily cap,
 * active skill multiplier (`Tactile Proof`), and automatic level-up `i` bonus.
 * @param {any} db
 * @param {{ userId: number; actionType: string; eventKey?: string; customXp?: number | null; meta?: Record<string, unknown> | null; nowMs?: number }} options
 */
export async function awardProgressionXp(
  db,
  { userId, actionType, eventKey, customXp = null, meta = null, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { awarded: false, reason: 'invalid_user', xpDelta: 0, leveledUp: false };
  }

  const spec = XP_ACTION_REWARDS[String(actionType || '').trim()];
  if (!spec) {
    return { awarded: false, reason: 'unknown_action', xpDelta: 0, leveledUp: false };
  }

  const cleanEventKey = String(eventKey || `${spec.actionType}:${uid}:${nowMs}`).trim().slice(0, 180);
  await ensureRetroactiveBackfill(db, uid);
  await ensureUserStateTables(db);

  const runTx = typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  return runTx(async (tx) => {
    const conn = tx || db;
    if (!(await lockLiveUserRow(conn, uid))) {
      return { awarded: false, reason: 'invalid_user', xpDelta: 0, leveledUp: false };
    }
    // Serialize concurrent awards on the progression row before reading daily count, level, or total_xp.
    const lockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const row = await conn
      .prepare(`SELECT * FROM user_progression WHERE user_id = ?${lockClause}`)
      .get(uid);

    const dayPrefix = new Date(nowMs).toISOString().slice(0, 10);
    const todayCountRow = await conn
      .prepare(
        'SELECT COUNT(*) as c FROM user_progression_events WHERE user_id = ? AND action_type = ? AND created_at >= ?'
      )
      .get(uid, spec.actionType, `${dayPrefix}T00:00:00.000Z`);
    if (Number(todayCountRow?.c || 0) >= spec.dailyCap) {
      return { awarded: false, reason: 'daily_cap_reached', xpDelta: 0, leveledUp: false };
    }

    const allocations = await getAllocationMap(conn, uid);
    const perks = computeActiveSkillPerks(allocations);
    const baseXp =
      customXp !== null && Number.isFinite(Number(customXp))
        ? Math.max(0, Math.round(Number(customXp)))
        : spec.xp;
    const multiplier = spec.actionType === 'possession_verify' ? perks.possessionXpMultiplier : 1;
    const finalXpDelta = Math.max(0, Math.round(baseXp * multiplier));
    const nowIso = new Date(nowMs).toISOString();

    const insertEv = await conn
      .prepare(
        `INSERT OR IGNORE INTO user_progression_events (user_id, action_type, event_key, xp_delta, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        uid,
        spec.actionType,
        cleanEventKey,
        finalXpDelta,
        meta ? JSON.stringify(meta).slice(0, 1000) : null,
        nowIso
      );
    if (Number(insertEv?.changes ?? 0) === 0) {
      return { awarded: false, reason: 'duplicate_event', xpDelta: 0, leveledUp: false };
    }

    const prevLevel = Number(row?.level || 1);
    const prevTotalXp = Number(row?.total_xp || 0);
    const nextTotalXp = prevTotalXp + finalXpDelta;
    const nextComputed = computeLevelFromXp(nextTotalXp);
    const levelsGained = Math.max(0, nextComputed.level - prevLevel);

    await conn
      .prepare(
        'UPDATE user_progression SET level = ?, total_xp = ?, updated_at = ? WHERE user_id = ?'
      )
      .run(nextComputed.level, nextComputed.totalXp, nowIso, uid);

    let bonusIAwarded = 0;
    if (levelsGained > 0) {
      bonusIAwarded = levelsGained * LEVEL_UP_REWARD_I;
      await creditSystemEconomyInTx(conn, uid, {
        txId: `levelup:${uid}:${nextComputed.level}:${cleanEventKey.slice(0, 64)}`,
        txType: 'level_up_reward',
        amountI: bonusIAwarded,
        payload: { prevLevel, nextLevel: nextComputed.level, levelsGained },
      });
    }

    return {
      awarded: true,
      reason: null,
      actionType: spec.actionType,
      xpDelta: finalXpDelta,
      prevLevel,
      level: nextComputed.level,
      totalXp: nextComputed.totalXp,
      leveledUp: levelsGained > 0,
      levelsGained,
      skillPointsGained: levelsGained,
      bonusIAwarded,
      progressPct: nextComputed.progressPct,
    };
  });
}

/**
 * Full progression snapshot for UI (`AtelierMasterySheet`) and server perk checks.
 */
export async function getProgressionSnapshot(db, userId) {
  await ensureLazy(db);
  const uid = Number(userId);
  const row = await ensureRetroactiveBackfill(db, uid);
  const computed = computeLevelFromXp(Number(row?.total_xp || 0));
  const allocations = await getAllocationMap(db, uid);
  const spentSkillPoints = Object.values(allocations).reduce(
    (acc, v) => acc + (Number(v) > 0 ? 1 : 0),
    0
  );
  const availableSkillPoints = Math.max(0, computed.totalSkillPoints - spentSkillPoints);
  const activePerks = computeActiveSkillPerks(allocations);
  const activeTitle = resolveActiveAtelierTitle(computed.level, row?.active_title);
  const unlockedTitles = getUnlockedTitlesForLevel(computed.level);

  let iBalance = 0;
  try {
    await ensureUserStateTables(db);
    const econ = await getUserEconomyState(db, uid);
    iBalance = Number(econ?.iBalance || 0);
  } catch {
    iBalance = 0;
  }

  const recentEvents = await db
    .prepare(
      'SELECT action_type, xp_delta, created_at FROM user_progression_events WHERE user_id = ? ORDER BY id DESC LIMIT 12'
    )
    .all(uid);

  const nodes = SKILL_TREE_NODES.map((node) => {
    const unlocked = Number(allocations[node.id] || 0) >= 1;
    const check = canAllocateSkill({
      level: computed.level,
      totalSkillPoints: computed.totalSkillPoints,
      allocations,
      skillId: node.id,
    });
    return {
      ...node,
      unlocked,
      canUnlock: !unlocked && check.ok,
      canAllocate: !unlocked && check.ok,
      lockReasonKo: unlocked ? null : check.reasonKo || null,
    };
  });

  return {
    userId: uid,
    ...computed,
    spentSkillPoints,
    availableSkillPoints,
    activeTitle,
    unlockedTitles,
    allTitles: ATELIER_TITLES,
    branches: SKILL_TREE_BRANCHES,
    nodes,
    allocations,
    activePerks,
    respecCostI: SKILL_RESPEC_COST_I,
    respecCount: Number(row?.respec_count || 0),
    iBalance,
    recentEvents: (recentEvents || []).map((ev) => ({
      actionType: ev.action_type,
      labelKo: XP_ACTION_REWARDS[ev.action_type]?.labelKo || ev.action_type,
      labelEn: XP_ACTION_REWARDS[ev.action_type]?.labelEn || ev.action_type,
      xpDelta: Number(ev.xp_delta || 0),
      createdAt: ev.created_at,
    })),
  };
}

export async function allocateSkillPoint(db, { userId, skillId }) {
  await ensureLazy(db);
  const uid = Number(userId);
  await ensureRetroactiveBackfill(db, uid);

  const runTx = typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);
  const txOutcome = await runTx(async (tx) => {
    const conn = tx || db;
    if (!(await lockLiveUserRow(conn, uid))) return { ok: false, status: 404, code: 'ACCOUNT_NOT_FOUND', error: '계정을 찾을 수 없어요.' };
    // Serialize concurrent allocations on the progression row so the same skill point cannot be spent twice.
    const lockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const row = await conn
      .prepare(`SELECT * FROM user_progression WHERE user_id = ?${lockClause}`)
      .get(uid);
    const computed = computeLevelFromXp(Number(row?.total_xp || 0));
    const allocations = await getAllocationMap(conn, uid);

    const check = canAllocateSkill({
      level: computed.level,
      totalSkillPoints: computed.totalSkillPoints,
      allocations,
      skillId,
    });
    if (!check.ok) {
      return { ok: false, status: 400, code: check.code, error: check.reasonKo };
    }

    const insertRes = await conn
      .prepare(
        `INSERT OR IGNORE INTO user_skill_allocations (user_id, skill_id, rank, allocated_at)
         VALUES (?, ?, 1, ?)`
      )
      .run(uid, check.node.id, new Date().toISOString());
    if (Number(insertRes?.changes ?? 0) === 0) {
      return { ok: false, status: 409, code: 'ALREADY_UNLOCKED', error: '이미 해금한 스킬입니다.' };
    }

    return { ok: true, node: check.node };
  });

  if (!txOutcome.ok) return txOutcome;
  const snapshot = await getProgressionSnapshot(db, uid);
  return { ok: true, allocatedSkill: txOutcome.node, progression: snapshot };
}

export async function respecSkillPoints(db, { userId, costI = SKILL_RESPEC_COST_I }) {
  await ensureLazy(db);
  const uid = Number(userId);
  await ensureRetroactiveBackfill(db, uid);
  await ensureUserStateTables(db);

  const runTx = typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);
  const txOutcome = await runTx(async (tx) => {
    const conn = tx || db;
    if (!(await lockLiveUserRow(conn, uid))) return { ok: false, status: 404, code: 'ACCOUNT_NOT_FOUND', error: '계정을 찾을 수 없어요.' };
    // Serialize concurrent respecs on the progression row before reading allocations.
    const lockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
    await conn
      .prepare(`SELECT user_id FROM user_progression WHERE user_id = ?${lockClause}`)
      .get(uid);
    const allocations = await getAllocationMap(conn, uid);
    const spent = Object.keys(allocations).length;
    if (spent === 0) {
      return { ok: false, status: 400, code: 'NO_ALLOCATED_SKILLS', error: '초기화할 스킬 포인트가 없습니다.' };
    }

    const nowIso = new Date().toISOString();
    const debit = await debitSystemEconomyInTx(conn, uid, {
      txId: `respec:${uid}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
      txType: 'skill_respec',
      amountI: costI,
      payload: { spentSkillCount: spent },
    });

    if (!debit.ok) {
      const balance = Number(debit.balance || 0);
      return {
        ok: false,
        status: 402,
        code: 'INSUFFICIENT_I_BALANCE',
        error: `스킬 초기화에 ${costI} i가 필요합니다 (현재 보유: ${balance} i).`,
      };
    }

    await conn.prepare('DELETE FROM user_skill_allocations WHERE user_id = ?').run(uid);
    await conn
      .prepare('UPDATE user_progression SET respec_count = respec_count + 1, updated_at = ? WHERE user_id = ?')
      .run(nowIso, uid);

    return { ok: true };
  });

  if (!txOutcome.ok) return txOutcome;
  const snapshot = await getProgressionSnapshot(db, uid);
  return { ok: true, spentI: costI, progression: snapshot };
}

export async function setActiveAtelierTitle(db, { userId, titleId }) {
  await ensureLazy(db);
  const uid = Number(userId);
  const row = await ensureRetroactiveBackfill(db, uid);
  const computed = computeLevelFromXp(Number(row?.total_xp || 0));
  const unlocked = getUnlockedTitlesForLevel(computed.level);
  const match = unlocked.find((t) => t.id === String(titleId || '').trim());
  if (!match) {
    return { ok: false, status: 400, code: 'TITLE_LOCKED', error: '아직 해금되지 않은 칭호입니다.' };
  }

  await db
    .prepare('UPDATE user_progression SET active_title = ?, updated_at = ? WHERE user_id = ?')
    .run(match.id, new Date().toISOString(), uid);

  const snapshot = await getProgressionSnapshot(db, uid);
  return { ok: true, activeTitle: match, progression: snapshot };
}
