/**
 * server/economyLedgerService.js
 * ---------------------------------------------------------------------------
 * Server-authoritative economy transaction ledger & optimistic-CAS state store.
 *
 * Replaces `Math.max` balance merging with:
 * - Monotonic `version` CAS on `user_economy_state`
 * - Idempotent ledger rows in `user_economy_transactions` keyed by `(user_id, tx_id)`
 * - Partial unique index enforcing strictly once-per-day `attendance_claim`
 * - Lossless one-time migration (`legacy_seed:v1`) for pre-ledger user rows
 * - Server-clock ±1d date window & exact prism/inventory delta validation
 * - System credit/debit helpers (`level_up_reward`, `skill_respec`) bumping `version`
 */

import {
  computeAttendanceClaimReward,
  computeAttendanceStreakFromDates,
  deriveLastAttendanceDate,
  normalizeAttendanceDates,
} from '../src/shared/economyAttendance.js';
import {
  assertEventDateWithinServerWindow,
  buildCasUpdateFields,
  buildInitialSeedState,
  clampBalance,
  createEconomyError,
  isUniqueConstraintError,
  parseOptionalVersion,
  resolveInventoryUpdate,
  resolveSpendOrDrawSpec,
  safeParseCountMap,
  safeParsePrismMap,
  safeParseStringArray,
  sanitizeFreeDrawDate,
  sanitizeTxId,
} from './economyLedgerValidation.js';

function formatEconomyRow(uid, row) {
  if (!row) {
    return {
      userId: uid,
      iBalance: 0,
      attendanceStreak: 0,
      lastAttendanceDate: null,
      attendanceDates: [],
      ownedBackgroundIds: [],
      ownedCounts: {},
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      freeDrawDate: null,
      version: 0,
      migratedAt: null,
      updatedAt: null,
      synced: false,
    };
  }
  const attendanceDates = normalizeAttendanceDates(safeParseStringArray(row.attendance_dates_json));
  return {
    userId: uid,
    iBalance: clampBalance(row.i_balance),
    attendanceStreak: computeAttendanceStreakFromDates(attendanceDates),
    lastAttendanceDate: deriveLastAttendanceDate(attendanceDates),
    attendanceDates,
    ownedBackgroundIds: safeParseStringArray(row.owned_backgrounds_json),
    ownedCounts: safeParseCountMap(row.owned_background_counts_json),
    guaranteedPrisms: safeParsePrismMap(row.guaranteed_prisms_json),
    freeDrawDate: sanitizeFreeDrawDate(row.free_draw_date),
    version: Math.max(0, Math.floor(Number(row.version) || 0)),
    migratedAt: row.migrated_at || null,
    updatedAt: row.updated_at || null,
    synced: true,
  };
}

export async function ensureEconomyLedgerTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  for (const alterSql of [
    'ALTER TABLE user_economy_state ADD COLUMN version INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE user_economy_state ADD COLUMN migrated_at TEXT',
  ]) {
    try {
      await db.exec(alterSql);
    } catch {
      // Column already exists on SQLite (PostgreSQL uses ADD COLUMN IF NOT EXISTS)
    }
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_economy_transactions (
      tx_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      tx_type TEXT NOT NULL,
      delta_i INTEGER NOT NULL DEFAULT 0,
      event_date TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      balance_after INTEGER NOT NULL DEFAULT 0,
      version_after INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, tx_id)
    )
  `);

  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_economy_tx_daily_attendance
      ON user_economy_transactions (user_id, event_date)
      WHERE tx_type = 'attendance_claim' AND event_date IS NOT NULL
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_economy_tx_user_created
      ON user_economy_transactions (user_id, created_at DESC)
  `);
}

async function readEconomyStateRaw(db, uid) {
  const row = await db
    .prepare('SELECT * FROM user_economy_state WHERE user_id = ?')
    .get(uid);
  return formatEconomyRow(uid, row);
}

async function findRecordedEconomyTx(db, uid, txId) {
  if (!txId) return null;
  return db
    .prepare('SELECT * FROM user_economy_transactions WHERE user_id = ? AND tx_id = ?')
    .get(uid, txId);
}

async function recordLedgerTxInTx(db, entry) {
  await db
    .prepare(
      `INSERT INTO user_economy_transactions (
         tx_id, user_id, tx_type, delta_i, event_date,
         payload_json, balance_after, version_after, created_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.txId,
      entry.userId,
      entry.txType,
      entry.deltaI,
      entry.eventDate || null,
      JSON.stringify(entry.payload || {}),
      entry.balanceAfter,
      entry.versionAfter,
      entry.createdAt
    );
}

/**
 * Ensures an existing legacy row (`version = 0`) is losslessly migrated to `version = 1`
 * with an idempotent `legacy_seed:v1` ledger record, or seeds a row with ON CONFLICT DO NOTHING.
 */
async function ensureEconomyRowMigratedInTx(db, uid, seedPayload = null) {
  const nowIso = new Date().toISOString();
  const current = await readEconomyStateRaw(db, uid);

  if (!current.synced) {
    const seed = buildInitialSeedState(seedPayload || {});
    const ins = await db
      .prepare(
        `INSERT INTO user_economy_state (
           user_id, i_balance, attendance_streak, attendance_dates_json,
           owned_backgrounds_json, owned_background_counts_json, guaranteed_prisms_json,
           free_draw_date, version, migrated_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(user_id) DO NOTHING`
      )
      .run(
        uid,
        seed.iBalance,
        seed.attendanceStreak,
        JSON.stringify(seed.attendanceDates),
        JSON.stringify(seed.ownedBackgroundIds),
        JSON.stringify(seed.ownedCounts),
        JSON.stringify(seed.guaranteedPrisms),
        seed.freeDrawDate,
        nowIso,
        nowIso
      );
    const inserted = Number(ins?.changes || 0) === 1;
    if (inserted) {
      await db
        .prepare(
          `INSERT INTO user_economy_transactions (
             tx_id, user_id, tx_type, delta_i, event_date,
             payload_json, balance_after, version_after, created_at
           )
           VALUES ('legacy_seed:v1', ?, 'legacy_migration', ?, NULL, ?, ?, 1, ?)
           ON CONFLICT(user_id, tx_id) DO NOTHING`
        )
        .run(uid, seed.iBalance, JSON.stringify({ seeded: true }), seed.iBalance, nowIso);
    }
    return { state: await readEconomyStateRaw(db, uid), wasLegacyZeroVersion: false, newlySeeded: inserted };
  }

  if (current.version === 0) {
    const upd = await db
      .prepare(
        `UPDATE user_economy_state
            SET version = 1,
                attendance_streak = ?,
                migrated_at = COALESCE(migrated_at, ?),
                updated_at = ?
          WHERE user_id = ? AND version = 0`
      )
      .run(current.attendanceStreak, nowIso, nowIso, uid);
    const migrated = Number(upd?.changes || 0) === 1;
    if (migrated) {
      await db
        .prepare(
          `INSERT INTO user_economy_transactions (
             tx_id, user_id, tx_type, delta_i, event_date,
             payload_json, balance_after, version_after, created_at
           )
           VALUES ('legacy_seed:v1', ?, 'legacy_migration', ?, NULL, ?, ?, 1, ?)
           ON CONFLICT(user_id, tx_id) DO NOTHING`
        )
        .run(
          uid,
          current.iBalance,
          JSON.stringify({ migratedFromVersion: 0 }),
          current.iBalance,
          nowIso
        );
    }
    // Only the transaction that actually migrated 0 -> 1 may accept baseVersion 0.
    return { state: await readEconomyStateRaw(db, uid), wasLegacyZeroVersion: migrated, newlySeeded: false };
  }

  return { state: current, wasLegacyZeroVersion: false, newlySeeded: false };
}

function assertBaseVersionMatches(baseVersion, current, wasLegacyZeroVersion) {
  if (baseVersion === undefined) return;
  if (Number.isNaN(baseVersion)) {
    throw createEconomyError(400, 'INVALID_BASE_VERSION', '유효하지 않은 경제 버전입니다.', current);
  }
  const matchesLegacyZero = wasLegacyZeroVersion && baseVersion === 0;
  if (baseVersion !== current.version && !matchesLegacyZero) {
    throw createEconomyError(
      409,
      'ECONOMY_STALE_VERSION',
      '다른 기기에서 경제 상태가 변경되었습니다. 최신 잔액을 동기화합니다.',
      current
    );
  }
}

function formatIdempotentReplay(txRow, latestState) {
  let meta = {};
  try {
    meta = JSON.parse(String(txRow.payload_json || '{}')) || {};
  } catch {
    meta = {};
  }
  return {
    ok: true,
    idempotentReplay: true,
    txId: String(txRow.tx_id),
    txType: String(txRow.tx_type),
    deltaI: Number(txRow.delta_i) || 0,
    ...(txRow.tx_type === 'attendance_claim'
      ? {
          alreadyClaimed: false,
          dailyRewardI: Number(meta.dailyRewardI) || 0,
          streak7BonusI: Number(meta.streak7BonusI) || 0,
          streak30BonusI: Number(meta.streak30BonusI) || 0,
          totalAwardedI: Number(meta.totalAwardedI) || Number(txRow.delta_i) || 0,
          newStreak: Number(meta.newStreak) || latestState.attendanceStreak,
        }
      : {}),
    state: latestState,
  };
}

function buildAlreadyClaimedResult(latestState, txId) {
  return {
    ok: true,
    alreadyClaimed: true,
    txId,
    txType: 'attendance_claim',
    deltaI: 0,
    dailyRewardI: 0,
    streak7BonusI: 0,
    streak30BonusI: 0,
    totalAwardedI: 0,
    newStreak: latestState.attendanceStreak,
    state: latestState,
  };
}

async function applyAttendanceClaimInTx(db, uid, txId, txInput) {
  const eventDate = typeof txInput.eventDate === 'string' ? txInput.eventDate.trim() : '';
  assertEventDateWithinServerWindow(eventDate);

  const { state: current } = await ensureEconomyRowMigratedInTx(db, uid);
  const existingDayTx = await db
    .prepare(
      `SELECT tx_id FROM user_economy_transactions
        WHERE user_id = ? AND tx_type = 'attendance_claim' AND event_date = ?`
    )
    .get(uid, eventDate);
  if (existingDayTx || current.attendanceDates.includes(eventDate)) {
    return buildAlreadyClaimedResult(current, txId);
  }

  const reward = computeAttendanceClaimReward(current.attendanceDates, eventDate);
  if (!reward.ok) return buildAlreadyClaimedResult(current, txId);

  const nextBalance = clampBalance(current.iBalance + reward.totalAwardedI);
  const nextVersion = current.version + 1;
  const nowIso = new Date().toISOString();

  await recordLedgerTxInTx(db, {
    txId,
    userId: uid,
    txType: 'attendance_claim',
    deltaI: reward.totalAwardedI,
    eventDate,
    payload: {
      dailyRewardI: reward.dailyRewardI,
      streak7BonusI: reward.streak7BonusI,
      streak30BonusI: reward.streak30BonusI,
      totalAwardedI: reward.totalAwardedI,
      newStreak: reward.newStreak,
    },
    balanceAfter: nextBalance,
    versionAfter: nextVersion,
    createdAt: nowIso,
  });

  const upd = await db
    .prepare(
      `UPDATE user_economy_state
          SET i_balance = i_balance + ?,
              attendance_streak = ?,
              attendance_dates_json = ?,
              version = version + 1,
              updated_at = ?
        WHERE user_id = ? AND version = ?`
    )
    .run(
      reward.totalAwardedI,
      reward.newStreak,
      JSON.stringify(reward.nextAttendanceDates),
      nowIso,
      uid,
      current.version
    );
  if (Number(upd?.changes || 0) !== 1) {
    throw createEconomyError(409, 'ECONOMY_STALE_VERSION', '경제 상태가 동시에 변경되었습니다.', current);
  }
  return {
    ok: true,
    alreadyClaimed: false,
    txId,
    txType: 'attendance_claim',
    deltaI: reward.totalAwardedI,
    dailyRewardI: reward.dailyRewardI,
    streak7BonusI: reward.streak7BonusI,
    streak30BonusI: reward.streak30BonusI,
    totalAwardedI: reward.totalAwardedI,
    newStreak: reward.newStreak,
    state: await readEconomyStateRaw(db, uid),
  };
}

async function applySpendOrDrawInTx(db, uid, txId, txType, txInput) {
  const baseVersion = parseOptionalVersion(txInput.baseVersion);
  const { state: current, wasLegacyZeroVersion, newlySeeded } = await ensureEconomyRowMigratedInTx(db, uid);
  // A member's very first draw or purchase makes the row itself, so it comes from version 0.
  assertBaseVersionMatches(baseVersion, current, wasLegacyZeroVersion || newlySeeded);

  const spec = resolveSpendOrDrawSpec(txType, txInput, current);
  if (current.iBalance < spec.costI) {
    throw createEconomyError(409, 'INSUFFICIENT_BALANCE', '보유 i 재화가 부족합니다.', current);
  }
  const { nextBgs, nextCounts, nextPrisms } = resolveInventoryUpdate(current, txType, txInput, spec);
  const nowIso = new Date().toISOString();

  await recordLedgerTxInTx(db, {
    txId,
    userId: uid,
    txType,
    deltaI: -spec.costI,
    eventDate: sanitizeFreeDrawDate(txInput.eventDate ?? txInput.freeDrawDate),
    payload: { costI: spec.costI, consumedPrismTier: spec.consumedPrismTier },
    balanceAfter: current.iBalance - spec.costI,
    versionAfter: current.version + 1,
    createdAt: nowIso,
  });

  const upd = await db
    .prepare(
      `UPDATE user_economy_state
          SET i_balance = i_balance - ?,
              owned_backgrounds_json = ?,
              owned_background_counts_json = ?,
              guaranteed_prisms_json = ?,
              free_draw_date = ?,
              version = version + 1,
              updated_at = ?
        WHERE user_id = ? AND version = ? AND i_balance >= ?`
    )
    .run(
      spec.costI,
      JSON.stringify(nextBgs),
      JSON.stringify(nextCounts),
      JSON.stringify(nextPrisms),
      spec.nextFreeDrawDate,
      nowIso,
      uid,
      current.version,
      spec.costI
    );
  if (Number(upd?.changes || 0) !== 1) {
    throw createEconomyError(409, 'ECONOMY_STALE_VERSION', '경제 상태가 동시에 변경되었습니다.', current);
  }
  return { ok: true, txId, txType, deltaI: -spec.costI, state: await readEconomyStateRaw(db, uid) };
}

/**
 * Applies a single server-authoritative economy ledger transaction atomically.
 * @param {any} db
 * @param {number} userId
 * @param {Record<string, any>} [txInput]
 */
/**
 * Same first lock as account deletion and progression, so nothing is written for a deleted member.
 * @param {any} db
 * @param {number} uid
 */
async function lockLiveEconomyUser(db, uid) {
  const lockClause = db?.dialect === 'postgres' ? ' FOR UPDATE' : '';
  if (!(await db.prepare(`SELECT id FROM users WHERE id = ?${lockClause}`).get(uid))) {
    throw createEconomyError(404, 'ACCOUNT_NOT_FOUND', '계정을 찾을 수 없어요.');
  }
}

export async function applyEconomyLedgerTransaction(db, userId, txInput = {}) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    throw createEconomyError(400, 'INVALID_USER_ID', '유효한 사용자 ID가 필요합니다.');
  }
  const txType = String(txInput?.txType || '').trim();
  const validTypes = new Set(['attendance_claim', 'gacha_draw', 'gacha_multi_draw', 'prism_draw', 'spend']);
  if (!validTypes.has(txType)) {
    throw createEconomyError(400, 'INVALID_TX_TYPE', '지원하지 않는 경제 트랜잭션 유형입니다.');
  }
  const fallbackTxId =
    txType === 'attendance_claim'
      ? `attendance:${String(txInput?.eventDate || '').trim()}`
      : `${txType}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
  const txId = sanitizeTxId(txInput?.txId, fallbackTxId);

  try {
    return await db.transaction(async () => {
      await lockLiveEconomyUser(db, uid);
      const existing = await findRecordedEconomyTx(db, uid, txId);
      if (existing) {
        return formatIdempotentReplay(existing, await readEconomyStateRaw(db, uid));
      }
      if (txType === 'attendance_claim') {
        return applyAttendanceClaimInTx(db, uid, txId, txInput);
      }
      return applySpendOrDrawInTx(db, uid, txId, txType, txInput);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const latest = await readEconomyStateRaw(db, uid);
      const existing = await findRecordedEconomyTx(db, uid, txId);
      if (existing) return formatIdempotentReplay(existing, latest);
      if (txType === 'attendance_claim') return buildAlreadyClaimedResult(latest, txId);
    }
    throw err;
  }
}

/**
 * System-level credit inside an active transaction (e.g., progression level-up bonus).
 * Guarantees monotonic `version` increment and ledger recording.
 * @param {any} db
 * @param {number} userId
 * @param {{ txId: string; txType: string; amountI: number; payload?: Record<string, unknown> }} spec
 */
export async function creditSystemEconomyInTx(db, userId, { txId, txType, amountI, payload = {} }) {
  const uid = Number(userId);
  const delta = Math.max(0, Math.floor(Number(amountI) || 0));
  if (!Number.isFinite(uid) || uid <= 0 || delta <= 0) return readEconomyStateRaw(db, uid);

  const safeId = sanitizeTxId(txId, `${txType}:${Date.now()}`);
  if (await findRecordedEconomyTx(db, uid, safeId)) {
    return readEconomyStateRaw(db, uid);
  }
  await ensureEconomyRowMigratedInTx(db, uid);
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `UPDATE user_economy_state
          SET i_balance = i_balance + ?,
              version = version + 1,
              updated_at = ?
        WHERE user_id = ?`
    )
    .run(delta, nowIso, uid);
  const latest = await readEconomyStateRaw(db, uid);
  await recordLedgerTxInTx(db, {
    txId: safeId,
    userId: uid,
    txType,
    deltaI: delta,
    eventDate: null,
    payload,
    balanceAfter: latest.iBalance,
    versionAfter: latest.version,
    createdAt: nowIso,
  });
  return latest;
}

/**
 * System-level atomic debit inside an active transaction (e.g., skill respec).
 * Guarantees atomic `i_balance >= amountI`, monotonic `version` increment, and ledger recording.
 * @param {any} db
 * @param {number} userId
 * @param {{ txId: string; txType: string; amountI: number; payload?: Record<string, unknown> }} spec
 */
export async function debitSystemEconomyInTx(db, userId, { txId, txType, amountI, payload = {} }) {
  const uid = Number(userId);
  const cost = Math.max(0, Math.floor(Number(amountI) || 0));
  const { state: current } = await ensureEconomyRowMigratedInTx(db, uid);
  if (cost <= 0) return { ok: true, state: current };

  const safeId = sanitizeTxId(txId, `${txType}:${Date.now()}`);
  if (await findRecordedEconomyTx(db, uid, safeId)) {
    return { ok: true, state: current };
  }
  const nowIso = new Date().toISOString();
  const upd = await db
    .prepare(
      `UPDATE user_economy_state
          SET i_balance = i_balance - ?,
              version = version + 1,
              updated_at = ?
        WHERE user_id = ? AND i_balance >= ?`
    )
    .run(cost, nowIso, uid, cost);
  if (Number(upd?.changes || 0) !== 1) {
    const latest = await readEconomyStateRaw(db, uid);
    return { ok: false, balance: latest.iBalance, state: latest };
  }
  const latest = await readEconomyStateRaw(db, uid);
  await recordLedgerTxInTx(db, {
    txId: safeId,
    userId: uid,
    txType,
    deltaI: -cost,
    eventDate: null,
    payload,
    balanceAfter: latest.iBalance,
    versionAfter: latest.version,
    createdAt: nowIso,
  });
  return { ok: true, state: latest };
}

/**
 * Reads canonical user economy state with derived `lastAttendanceDate` & `attendanceStreak`.
 * @param {any} db
 * @param {number} userId
 */
export async function readUserEconomyState(db, userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return null;
  return readEconomyStateRaw(db, uid);
}

/**
 * Replaces `Math.max` merging with one-time lossless migration (when unsynced)
 * and monotonic CAS version validation (when synced). Never allows stale merge,
 * client balance inflation, or prism minting.
 * @param {any} db
 * @param {number} userId
 * @param {Record<string, any>} [payload]
 * @param {{ merge?: boolean }} [options]
 */
export async function syncUserEconomyStateCas(db, userId, payload = {}, { merge = false } = {}) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    throw createEconomyError(400, 'INVALID_USER_ID', 'Valid userId required');
  }
  const baseVersion = parseOptionalVersion(payload.baseVersion);

  return db.transaction(async () => {
    await lockLiveEconomyUser(db, uid);
    const existing = await readEconomyStateRaw(db, uid);
    if (!existing.synced) {
      const { state } = await ensureEconomyRowMigratedInTx(db, uid, payload);
      return state;
    }

    const { state: current, wasLegacyZeroVersion } = await ensureEconomyRowMigratedInTx(db, uid);
    if (merge || (baseVersion === undefined && !wasLegacyZeroVersion)) {
      throw createEconomyError(
        409,
        'ECONOMY_STALE_VERSION',
        '경제 상태 갱신에는 최신 baseVersion이 필요합니다. 최신 서버 상태를 동기화합니다.',
        current
      );
    }
    assertBaseVersionMatches(baseVersion, current, wasLegacyZeroVersion);

    const next = buildCasUpdateFields(current, payload);
    const nowIso = new Date().toISOString();
    const nextVersion = current.version + 1;
    const txId = sanitizeTxId(payload.txId, `snapshot:v${nextVersion}:${Date.now()}`);
    if (await findRecordedEconomyTx(db, uid, txId)) {
      return readEconomyStateRaw(db, uid);
    }

    const upd = await db
      .prepare(
        `UPDATE user_economy_state
            SET i_balance = ?,
                attendance_streak = ?,
                attendance_dates_json = ?,
                owned_backgrounds_json = ?,
                owned_background_counts_json = ?,
                guaranteed_prisms_json = ?,
                free_draw_date = ?,
                version = version + 1,
                updated_at = ?
          WHERE user_id = ? AND version = ?`
      )
      .run(
        next.iBalance,
        next.attendanceStreak,
        JSON.stringify(next.attendanceDates),
        JSON.stringify(next.ownedBackgroundIds),
        JSON.stringify(next.ownedCounts),
        JSON.stringify(next.guaranteedPrisms),
        next.freeDrawDate,
        nowIso,
        uid,
        current.version
      );
    if (Number(upd?.changes || 0) !== 1) {
      throw createEconomyError(409, 'ECONOMY_STALE_VERSION', '경제 상태가 동시에 변경되었습니다.', current);
    }
    await recordLedgerTxInTx(db, {
      txId,
      userId: uid,
      txType: 'snapshot_sync',
      deltaI: next.iBalance - current.iBalance,
      eventDate: null,
      payload: { source: 'put_economy_cas' },
      balanceAfter: next.iBalance,
      versionAfter: nextVersion,
      createdAt: nowIso,
    });
    return readEconomyStateRaw(db, uid);
  });
}
