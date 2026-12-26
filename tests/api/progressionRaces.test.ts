import { AsyncLocalStorage } from 'node:async_hooks';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyEconomyLedgerTransaction,
  creditSystemEconomyInTx,
  syncUserEconomyStateCas,
} from '../../server/economyLedgerService.js';
import {
  allocateSkillPoint,
  awardProgressionXp,
  ensureRetroactiveBackfill,
  respecSkillPoints,
} from '../../server/progressionService.js';

interface ProgressionRow {
  user_id: number;
  level: number;
  total_xp: number;
  active_title: string;
  respec_count: number;
  backfilled_at: string | null;
  updated_at: string;
}

interface EconomyRow {
  user_id: number;
  i_balance: number;
  attendance_streak: number;
  attendance_dates_json: string;
  owned_backgrounds_json: string;
  owned_background_counts_json: string;
  guaranteed_prisms_json: string;
  free_draw_date: string | null;
  version: number;
  migrated_at: string | null;
  updated_at: string;
}

interface EconomyTxRow {
  tx_id: string;
  user_id: number;
  tx_type: string;
  delta_i: number;
  event_date: string | null;
  payload_json: string;
  balance_after: number;
  version_after: number;
  created_at: string;
}

interface ProgressionEventRow {
  user_id: number;
  action_type: string;
  event_key: string;
  xp_delta: number;
  created_at: string;
}

interface ProgressionTxCtx {
  heldLocks: Set<number>;
  progressionOverlay: Map<number, ProgressionRow>;
  allocationsOverlay: Map<number, Array<{ skill_id: string; rank: number }>>;
  economyOverlay: Map<number, EconomyRow>;
  pendingEconomyTxs: EconomyTxRow[];
  pendingProgressionEvents: ProgressionEventRow[];
}

interface EconomyTxCtx {
  heldLocks: Set<number>;
  economyOverlay: Map<number, EconomyRow>;
  pendingTxs: EconomyTxRow[];
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function createRowMutex() {
  const locked = new Set<number>();
  const queues = new Map<number, Array<() => void>>();

  return {
    isLocked(key: number) {
      return locked.has(key);
    },
    async acquire(key: number) {
      if (!locked.has(key)) {
        locked.add(key);
        return;
      }
      await new Promise<void>((resolve) => {
        const list = queues.get(key) || [];
        list.push(resolve);
        queues.set(key, list);
      });
    },
    release(key: number) {
      const list = queues.get(key);
      if (list && list.length > 0) {
        const next = list.shift()!;
        if (list.length === 0) queues.delete(key);
        next();
        return;
      }
      locked.delete(key);
    },
  };
}

function createProgressionStubDb(options: {
  progression?: ProgressionRow | null;
  allocations?: Array<{ skill_id: string; rank: number }>;
  economy?: EconomyRow;
  garmentCount?: number;
  onBeforeAllocationRead?: (ctx: ProgressionTxCtx | undefined) => Promise<void>;
  onBeforeDailyCountRead?: (ctx: ProgressionTxCtx | undefined) => Promise<void>;
  onProgressionLockWait?: () => void;
  onAfterBackfillCount?: (progression: Map<number, ProgressionRow>) => Promise<void>;
  onBeforeBackfillUpdate?: (sql: string, progression: Map<number, ProgressionRow>) => Promise<void>;
}) {
  const txStore = new AsyncLocalStorage<ProgressionTxCtx>();
  const progMutex = createRowMutex();
  const sqlLog: string[] = [];

  const progression = new Map<number, ProgressionRow>();
  if (options.progression) {
    progression.set(options.progression.user_id, { ...options.progression });
  }
  const allocations = new Map<number, Array<{ skill_id: string; rank: number }>>();
  if (options.progression && options.allocations) {
    allocations.set(
      options.progression.user_id,
      options.allocations.map((row) => ({ ...row }))
    );
  }
  const economy = new Map<number, EconomyRow>();
  if (options.economy) {
    economy.set(options.economy.user_id, { ...options.economy });
  }
  const economyTxs: EconomyTxRow[] = [];
  const progressionEvents: ProgressionEventRow[] = [];

  const readProgression = (uid: number, ctx?: ProgressionTxCtx) =>
    ctx?.progressionOverlay.get(uid) ?? progression.get(uid);
  const readAllocations = (uid: number, ctx?: ProgressionTxCtx) =>
    ctx?.allocationsOverlay.get(uid) ?? allocations.get(uid) ?? [];
  const readEconomy = (uid: number, ctx?: ProgressionTxCtx) =>
    ctx?.economyOverlay.get(uid) ?? economy.get(uid);

  const lockProgression = async (uid: number, ctx?: ProgressionTxCtx) => {
    if (!ctx || ctx.heldLocks.has(uid)) return;
    if (progMutex.isLocked(uid)) options.onProgressionLockWait?.();
    await progMutex.acquire(uid);
    ctx.heldLocks.add(uid);
  };

  const db: any = {
    dialect: 'postgres',
    async exec(_sql: string) {},
    prepare(sql: string) {
      return {
        async get(...args: unknown[]) {
          sqlLog.push(sql);
          const ctx = txStore.getStore();
          if (sql.includes('FROM user_progression WHERE user_id = ?')) {
            const uid = Number(args[0]);
            if (sql.includes('FOR UPDATE')) {
              await lockProgression(uid, ctx);
            }
            const row = readProgression(uid, ctx);
            return row ? { ...row } : undefined;
          }
          if (sql.includes('FROM users WHERE id = ?')) {
            return { default_closet: `closet_${String(args[0])}` };
          }
          if (sql.includes('FROM garments WHERE closet_owner = ?')) {
            return { c: options.garmentCount ?? 0 };
          }
          if (sql.includes('FROM wear_logs WHERE closet_owner = ?')) {
            return { c: 0 };
          }
          if (sql.includes('FROM shopping_checks WHERE closet_owner = ?')) {
            if (options.onAfterBackfillCount) await options.onAfterBackfillCount(progression);
            return { c: 0 };
          }
          if (sql.includes('FROM user_economy_state WHERE user_id = ?')) {
            const row = readEconomy(Number(args[0]), ctx);
            return row ? { ...row } : undefined;
          }
          if (sql.includes('FROM user_economy_transactions WHERE user_id = ? AND tx_id = ?')) {
            const uid = Number(args[0]);
            const txId = String(args[1]);
            const list = [...economyTxs, ...(ctx?.pendingEconomyTxs ?? [])];
            return list.find((row) => row.user_id === uid && row.tx_id === txId);
          }
          if (
            sql.includes('FROM user_progression_events WHERE user_id = ?') &&
            sql.includes('action_type = ?')
          ) {
            if (options.onBeforeDailyCountRead) await options.onBeforeDailyCountRead(ctx);
            const uid = Number(args[0]);
            const actionType = String(args[1]);
            const sinceIso = String(args[2]);
            const list = [...progressionEvents, ...(ctx?.pendingProgressionEvents ?? [])];
            const c = list.filter(
              (ev) =>
                ev.user_id === uid && ev.action_type === actionType && ev.created_at >= sinceIso
            ).length;
            return { c };
          }
          throw new Error(`Unhandled get SQL in progression stub: ${sql}`);
        },
        async all(...args: unknown[]) {
          sqlLog.push(sql);
          const ctx = txStore.getStore();
          if (sql.includes('FROM user_skill_allocations WHERE user_id = ?')) {
            if (options.onBeforeAllocationRead) await options.onBeforeAllocationRead(ctx);
            return readAllocations(Number(args[0]), ctx).map((row) => ({ ...row }));
          }
          if (sql.includes('FROM user_progression_events WHERE user_id = ?')) {
            return [];
          }
          throw new Error(`Unhandled all SQL in progression stub: ${sql}`);
        },
        async run(...args: unknown[]) {
          sqlLog.push(sql);
          const ctx = txStore.getStore();
          if (sql.includes('INSERT INTO user_progression') && sql.includes('ON CONFLICT(user_id) DO NOTHING')) {
            const uid = Number(args[0]);
            const nowIso = String(args[1]);
            if (readProgression(uid, ctx)) return { changes: 0 };
            const row: ProgressionRow = {
              user_id: uid,
              level: 1,
              total_xp: 0,
              active_title: 'apprentice',
              respec_count: 0,
              backfilled_at: null,
              updated_at: nowIso,
            };
            if (ctx) ctx.progressionOverlay.set(uid, row);
            else progression.set(uid, row);
            return { changes: 1 };
          }
          if (sql.includes('UPDATE user_progression') && sql.includes('backfilled_at IS NULL')) {
            if (options.onBeforeBackfillUpdate) await options.onBeforeBackfillUpdate(sql, progression);
            const [level, totalXp, activeTitle, backfilledAt, updatedAt, uidRaw, maxXpRaw] = args;
            const uid = Number(uidRaw);
            const current = readProgression(uid, ctx);
            if (!current || current.backfilled_at !== null || current.total_xp > Number(maxXpRaw)) {
              return { changes: 0 };
            }
            const next: ProgressionRow = {
              ...current,
              level: Number(level),
              total_xp: Number(totalXp),
              active_title: String(activeTitle),
              backfilled_at: String(backfilledAt),
              updated_at: String(updatedAt),
            };
            if (ctx) ctx.progressionOverlay.set(uid, next);
            else progression.set(uid, next);
            return { changes: 1 };
          }
          if (sql.includes('INSERT OR IGNORE INTO user_progression_events')) {
            const isBackfill = sql.includes("'retroactive_backfill'");
            const ev: ProgressionEventRow = isBackfill
              ? {
                  user_id: Number(args[0]),
                  action_type: 'retroactive_backfill',
                  event_key: String(args[1]),
                  xp_delta: Number(args[2]),
                  created_at: String(args[4]),
                }
              : {
                  user_id: Number(args[0]),
                  action_type: String(args[1]),
                  event_key: String(args[2]),
                  xp_delta: Number(args[3]),
                  created_at: String(args[5]),
                };
            const list = [...progressionEvents, ...(ctx?.pendingProgressionEvents ?? [])];
            if (list.some((item) => item.event_key === ev.event_key)) return { changes: 0 };
            if (ctx) ctx.pendingProgressionEvents.push(ev);
            else progressionEvents.push(ev);
            return { changes: 1 };
          }
          if (sql.includes('UPDATE user_progression SET level = ?, total_xp = ?')) {
            const [level, totalXp, updatedAt, uidRaw] = args;
            const uid = Number(uidRaw);
            const current = readProgression(uid, ctx);
            if (!current) return { changes: 0 };
            const next: ProgressionRow = {
              ...current,
              level: Number(level),
              total_xp: Number(totalXp),
              updated_at: String(updatedAt),
            };
            if (ctx) ctx.progressionOverlay.set(uid, next);
            else progression.set(uid, next);
            return { changes: 1 };
          }
          if (sql.includes('UPDATE user_economy_state') && sql.includes('i_balance = i_balance + ?')) {
            const [delta, updatedAt, uidRaw] = args;
            const uid = Number(uidRaw);
            const current = readEconomy(uid, ctx);
            if (!current) return { changes: 0 };
            const next: EconomyRow = {
              ...current,
              i_balance: current.i_balance + Number(delta),
              version: current.version + 1,
              updated_at: String(updatedAt),
            };
            if (ctx) ctx.economyOverlay.set(uid, next);
            else economy.set(uid, next);
            return { changes: 1 };
          }
          if (sql.includes('INSERT OR IGNORE INTO user_skill_allocations')) {
            const uid = Number(args[0]);
            const skillId = String(args[1]);
            const prev = readAllocations(uid, ctx);
            if (prev.some((row) => row.skill_id === skillId)) return { changes: 0 };
            const next = [...prev, { skill_id: skillId, rank: 1 }];
            if (ctx) ctx.allocationsOverlay.set(uid, next);
            else allocations.set(uid, next);
            return { changes: 1 };
          }
          if (sql.includes('UPDATE user_economy_state') && sql.includes('i_balance = i_balance - ?')) {
            const cost = Number(args[0]);
            const updatedAt = String(args[1]);
            const uid = Number(args[2]);
            const minBalance = Number(args[3]);
            const current = readEconomy(uid, ctx);
            if (!current || current.i_balance < minBalance) return { changes: 0 };
            const next: EconomyRow = {
              ...current,
              i_balance: current.i_balance - cost,
              version: current.version + 1,
              updated_at: updatedAt,
            };
            if (ctx) ctx.economyOverlay.set(uid, next);
            else economy.set(uid, next);
            return { changes: 1 };
          }
          if (sql.includes('INSERT INTO user_economy_transactions')) {
            const row: EconomyTxRow = {
              tx_id: String(args[0]),
              user_id: Number(args[1]),
              tx_type: String(args[2]),
              delta_i: Number(args[3]),
              event_date: args[4] === null ? null : String(args[4]),
              payload_json: String(args[5]),
              balance_after: Number(args[6]),
              version_after: Number(args[7]),
              created_at: String(args[8]),
            };
            if (ctx) ctx.pendingEconomyTxs.push(row);
            else economyTxs.push(row);
            return { changes: 1 };
          }
          if (sql.includes('DELETE FROM user_skill_allocations WHERE user_id = ?')) {
            const uid = Number(args[0]);
            const prev = readAllocations(uid, ctx);
            if (ctx) ctx.allocationsOverlay.set(uid, []);
            else allocations.set(uid, []);
            return { changes: prev.length };
          }
          if (sql.includes('UPDATE user_progression SET respec_count = respec_count + 1')) {
            const updatedAt = String(args[0]);
            const uid = Number(args[1]);
            const current = readProgression(uid, ctx);
            if (!current) return { changes: 0 };
            const next: ProgressionRow = {
              ...current,
              respec_count: current.respec_count + 1,
              updated_at: updatedAt,
            };
            if (ctx) ctx.progressionOverlay.set(uid, next);
            else progression.set(uid, next);
            return { changes: 1 };
          }
          throw new Error(`Unhandled run SQL in progression stub: ${sql}`);
        },
      };
    },
    async transaction<T>(fn: (conn: typeof db) => Promise<T>): Promise<T> {
      const ctx: ProgressionTxCtx = {
        heldLocks: new Set(),
        progressionOverlay: new Map(),
        allocationsOverlay: new Map(),
        economyOverlay: new Map(),
        pendingEconomyTxs: [],
        pendingProgressionEvents: [],
      };
      try {
        const result = await txStore.run(ctx, () => fn(db));
        for (const [uid, row] of ctx.progressionOverlay) progression.set(uid, row);
        for (const [uid, rows] of ctx.allocationsOverlay) allocations.set(uid, rows);
        for (const [uid, row] of ctx.economyOverlay) economy.set(uid, row);
        economyTxs.push(...ctx.pendingEconomyTxs);
        progressionEvents.push(...ctx.pendingProgressionEvents);
        return result;
      } finally {
        for (const uid of ctx.heldLocks) progMutex.release(uid);
      }
    },
  };

  return {
    db,
    sqlLog,
    progression,
    allocations,
    economy,
    economyTxs,
    progressionEvents,
  };
}

function createEconomyStubDb(
  initialRow: EconomyRow,
  options: {
    onAfterInitialRead?: (ctx: EconomyTxCtx | undefined) => Promise<void>;
    onBeforeCreditUpdate?: (rows: Map<number, EconomyRow>) => void;
  } = {}
) {
  const txStore = new AsyncLocalStorage<EconomyTxCtx>();
  const rowMutex = createRowMutex();
  const rows = new Map<number, EconomyRow>([[initialRow.user_id, { ...initialRow }]]);
  const ledger: EconomyTxRow[] = [];

  const readRow = (uid: number, ctx?: EconomyTxCtx) => ctx?.economyOverlay.get(uid) ?? rows.get(uid);

  const db: any = {
    dialect: 'postgres',
    async exec(_sql: string) {},
    prepare(sql: string) {
      return {
        async get(...args: unknown[]) {
          const ctx = txStore.getStore();
          if (sql.includes('FROM users WHERE id = ?')) return { id: args[0] };
          if (sql.includes('FROM user_economy_transactions WHERE user_id = ? AND tx_id = ?')) {
            const uid = Number(args[0]);
            const txId = String(args[1]);
            const list = [...ledger, ...(ctx?.pendingTxs ?? [])];
            return list.find((entry) => entry.user_id === uid && entry.tx_id === txId);
          }
          if (sql.includes('FROM user_economy_state WHERE user_id = ?')) {
            const uid = Number(args[0]);
            const row = readRow(uid, ctx);
            const snapshot = row ? { ...row } : undefined;
            if (options.onAfterInitialRead && snapshot?.version === 0) {
              await options.onAfterInitialRead(ctx);
            }
            return snapshot;
          }
          throw new Error(`Unhandled get SQL in economy stub: ${sql}`);
        },
        async run(...args: unknown[]) {
          const ctx = txStore.getStore();
          if (sql.includes('UPDATE user_economy_state') && sql.includes('WHERE user_id = ? AND version = 0')) {
            const [attendanceStreak, migratedAt, updatedAt, uidRaw] = args;
            const uid = Number(uidRaw);
            const acquiredHere = Boolean(ctx && !ctx.heldLocks.has(uid));
            if (acquiredHere && ctx) {
              await rowMutex.acquire(uid);
              ctx.heldLocks.add(uid);
            }
            const current = readRow(uid, ctx);
            if (!current || current.version !== 0) {
              if (acquiredHere && ctx) {
                ctx.heldLocks.delete(uid);
                rowMutex.release(uid);
              }
              return { changes: 0 };
            }
            const next: EconomyRow = {
              ...current,
              version: 1,
              attendance_streak: Number(attendanceStreak),
              migrated_at: current.migrated_at ?? String(migratedAt),
              updated_at: String(updatedAt),
            };
            if (ctx) ctx.economyOverlay.set(uid, next);
            else rows.set(uid, next);
            return { changes: 1 };
          }
          if (sql.includes('INSERT INTO user_economy_transactions')) {
            const hasLiteralSeed = sql.includes("'legacy_seed:v1'");
            const row: EconomyTxRow = hasLiteralSeed
              ? {
                  tx_id: 'legacy_seed:v1',
                  user_id: Number(args[0]),
                  tx_type: 'legacy_migration',
                  delta_i: Number(args[1]),
                  event_date: null,
                  payload_json: String(args[2]),
                  balance_after: Number(args[3]),
                  version_after: 1,
                  created_at: String(args[4]),
                }
              : {
                  tx_id: String(args[0]),
                  user_id: Number(args[1]),
                  tx_type: String(args[2]),
                  delta_i: Number(args[3]),
                  event_date: args[4] === null ? null : String(args[4]),
                  payload_json: String(args[5]),
                  balance_after: Number(args[6]),
                  version_after: Number(args[7]),
                  created_at: String(args[8]),
                };
            const list = [...ledger, ...(ctx?.pendingTxs ?? [])];
            if (
              sql.includes('ON CONFLICT(user_id, tx_id) DO NOTHING') &&
              list.some((entry) => entry.user_id === row.user_id && entry.tx_id === row.tx_id)
            ) {
              return { changes: 0 };
            }
            if (ctx) ctx.pendingTxs.push(row);
            else ledger.push(row);
            return { changes: 1 };
          }
          if (sql.includes('UPDATE user_economy_state') && sql.includes('i_balance = i_balance + ?')) {
            options.onBeforeCreditUpdate?.(rows);
            const [delta, updatedAt, uidRaw] = args;
            const uid = Number(uidRaw);
            const current = readRow(uid, ctx);
            if (!current) return { changes: 0 };
            const next: EconomyRow = {
              ...current,
              i_balance: current.i_balance + Number(delta),
              version: current.version + 1,
              updated_at: String(updatedAt),
            };
            if (ctx) ctx.economyOverlay.set(uid, next);
            else rows.set(uid, next);
            return { changes: 1 };
          }
          if (sql.includes('WHERE user_id = ? AND version = ? AND i_balance >= ?')) {
            const [cost, nextBgs, nextCounts, nextPrisms, freeDrawDate, updatedAt, uidRaw, verRaw, minBal] = args;
            const uid = Number(uidRaw);
            const current = readRow(uid, ctx);
            if (!current || current.version !== Number(verRaw) || current.i_balance < Number(minBal)) {
              return { changes: 0 };
            }
            const next: EconomyRow = {
              ...current,
              i_balance: current.i_balance - Number(cost),
              owned_backgrounds_json: String(nextBgs),
              owned_background_counts_json: String(nextCounts),
              guaranteed_prisms_json: String(nextPrisms),
              free_draw_date: freeDrawDate === null ? null : String(freeDrawDate),
              version: current.version + 1,
              updated_at: String(updatedAt),
            };
            if (ctx) ctx.economyOverlay.set(uid, next);
            else rows.set(uid, next);
            return { changes: 1 };
          }
          if (sql.includes('WHERE user_id = ? AND version = ?')) {
            const [
              iBalance,
              attendanceStreak,
              attendanceDatesJson,
              ownedBgsJson,
              ownedCountsJson,
              prismsJson,
              freeDrawDate,
              updatedAt,
              uidRaw,
              verRaw,
            ] = args;
            const uid = Number(uidRaw);
            const current = readRow(uid, ctx);
            if (!current || current.version !== Number(verRaw)) return { changes: 0 };
            const next: EconomyRow = {
              ...current,
              i_balance: Number(iBalance),
              attendance_streak: Number(attendanceStreak),
              attendance_dates_json: String(attendanceDatesJson),
              owned_backgrounds_json: String(ownedBgsJson),
              owned_background_counts_json: String(ownedCountsJson),
              guaranteed_prisms_json: String(prismsJson),
              free_draw_date: freeDrawDate === null ? null : String(freeDrawDate),
              version: current.version + 1,
              updated_at: String(updatedAt),
            };
            if (ctx) ctx.economyOverlay.set(uid, next);
            else rows.set(uid, next);
            return { changes: 1 };
          }
          throw new Error(`Unhandled run SQL in economy stub: ${sql}`);
        },
      };
    },
    async transaction<T>(fn: (conn: typeof db) => Promise<T>): Promise<T> {
      const ctx: EconomyTxCtx = {
        heldLocks: new Set(),
        economyOverlay: new Map(),
        pendingTxs: [],
      };
      try {
        const result = await txStore.run(ctx, () => fn(db));
        for (const [uid, row] of ctx.economyOverlay) rows.set(uid, row);
        ledger.push(...ctx.pendingTxs);
        return result;
      } finally {
        for (const uid of ctx.heldLocks) rowMutex.release(uid);
      }
    },
  };

  return { db, rows, ledger };
}

function makeLegacyEconomyRow(userId: number, iBalance = 100): EconomyRow {
  return {
    user_id: userId,
    i_balance: iBalance,
    attendance_streak: 0,
    attendance_dates_json: '[]',
    owned_backgrounds_json: '["c_atelier_plaster"]',
    owned_background_counts_json: '{"c_atelier_plaster":1}',
    guaranteed_prisms_json: '{"B":0,"A":0,"S":0}',
    free_draw_date: null,
    version: 0,
    migrated_at: null,
    updated_at: '2026-12-26T00:00:00.000Z',
  };
}

describe('progression and economy ledger concurrency guards (stubbed postgres db)', () => {
  it('charges the respec fee only once when two respecSkillPoints calls race', async () => {
    const secondWaited = createDeferred();
    let waited = false;
    const stub = createProgressionStubDb({
      progression: {
        user_id: 7,
        level: 2,
        total_xp: 120,
        active_title: 'apprentice',
        respec_count: 0,
        backfilled_at: '2026-12-26T00:00:00.000Z',
        updated_at: '2026-12-26T00:00:00.000Z',
      },
      allocations: [{ skill_id: 'archivist_tactile_proof', rank: 1 }],
      economy: { ...makeLegacyEconomyRow(7, 200), version: 1, migrated_at: '2026-12-26T00:00:00.000Z' },
      onProgressionLockWait() {
        waited = true;
        secondWaited.resolve();
      },
      async onBeforeAllocationRead(ctx) {
        if (ctx?.heldLocks.has(7) && !waited) {
          await secondWaited.promise;
        }
      },
    });

    const [first, second] = await Promise.all([
      respecSkillPoints(stub.db, { userId: 7, costI: 50 }),
      respecSkillPoints(stub.db, { userId: 7, costI: 50 }),
    ]);

    const results = [first, second];
    const winners = results.filter((r) => r.ok);
    const losers = results.filter((r) => !r.ok);
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);
    assert.deepEqual(losers[0], {
      ok: false,
      status: 400,
      code: 'NO_ALLOCATED_SKILLS',
      error: '초기화할 스킬 포인트가 없습니다.',
    });
    assert.equal(stub.economy.get(7)?.i_balance, 150);
    assert.equal(stub.progression.get(7)?.respec_count, 1);
    assert.equal(stub.economyTxs.filter((tx) => tx.tx_type === 'skill_respec').length, 1);

    const lockIdx = stub.sqlLog.findIndex((sql) =>
      sql.includes('SELECT user_id FROM user_progression WHERE user_id = ? FOR UPDATE')
    );
    const allocIdx = stub.sqlLog.findIndex((sql) =>
      sql.includes('FROM user_skill_allocations WHERE user_id = ?')
    );
    assert.ok(lockIdx >= 0 && allocIdx > lockIdx);
  });

  it('skips overwriting when backfilled_at is set before ensureRetroactiveBackfill acquires the lock', async () => {
    let mutated = false;
    const stub = createProgressionStubDb({
      progression: {
        user_id: 11,
        level: 1,
        total_xp: 0,
        active_title: 'apprentice',
        respec_count: 0,
        backfilled_at: null,
        updated_at: '2026-12-26T00:00:00.000Z',
      },
      garmentCount: 4,
      async onAfterBackfillCount(progression) {
        if (!mutated) {
          mutated = true;
          progression.set(11, {
            user_id: 11,
            level: 5,
            total_xp: 900,
            active_title: 'stylist',
            respec_count: 0,
            backfilled_at: '2026-12-26T01:00:00.000Z',
            updated_at: '2026-12-26T01:00:00.000Z',
          });
        }
      },
    });

    const row = await ensureRetroactiveBackfill(stub.db, 11);
    assert.equal(row?.total_xp, 900);
    assert.equal(row?.level, 5);
    assert.equal(row?.active_title, 'stylist');
    assert.equal(row?.backfilled_at, '2026-12-26T01:00:00.000Z');
    assert.equal(stub.progressionEvents.length, 0);
    assert.equal(
      stub.sqlLog.some((sql) => sql.includes('UPDATE user_progression') && sql.includes('backfilled_at IS NULL')),
      false
    );
    assert.equal(
      stub.sqlLog.some((sql) => sql.includes('SELECT * FROM user_progression WHERE user_id = ? FOR UPDATE')),
      true
    );
  });

  it('computes backfill from the locked row and never lowers total_xp if another writer advances it', async () => {
    let mutatedBeforeLock = false;
    const lockedStub = createProgressionStubDb({
      progression: {
        user_id: 12,
        level: 1,
        total_xp: 0,
        active_title: 'apprentice',
        respec_count: 0,
        backfilled_at: null,
        updated_at: '2026-12-26T00:00:00.000Z',
      },
      garmentCount: 4,
      async onAfterBackfillCount(progression) {
        if (!mutatedBeforeLock) {
          mutatedBeforeLock = true;
          progression.set(12, {
            user_id: 12,
            level: 5,
            total_xp: 900,
            active_title: 'stylist',
            respec_count: 0,
            backfilled_at: null,
            updated_at: '2026-12-26T01:00:00.000Z',
          });
        }
      },
    });

    const updated = await ensureRetroactiveBackfill(lockedStub.db, 12);
    assert.equal(updated?.total_xp, 940);
    assert.equal(updated?.level, 5);
    assert.equal(updated?.active_title, 'stylist');
    assert.ok(updated?.backfilled_at);
    assert.equal(lockedStub.progressionEvents.length, 1);

    const floorStub = createProgressionStubDb({
      progression: {
        user_id: 13,
        level: 1,
        total_xp: 0,
        active_title: 'apprentice',
        respec_count: 0,
        backfilled_at: null,
        updated_at: '2026-12-26T00:00:00.000Z',
      },
      garmentCount: 4,
      async onBeforeBackfillUpdate(sql, progression) {
        assert.match(sql, /backfilled_at IS NULL/);
        assert.match(sql, /total_xp <= \?/);
        progression.set(13, {
          user_id: 13,
          level: 6,
          total_xp: 1200,
          active_title: 'stylist',
          respec_count: 0,
          backfilled_at: null,
          updated_at: '2026-12-26T01:00:00.000Z',
        });
      },
    });

    const preserved = await ensureRetroactiveBackfill(floorStub.db, 13);
    assert.equal(preserved?.total_xp, 1200);
    assert.equal(preserved?.level, 6);
    assert.equal(floorStub.progressionEvents.length, 0);
  });

  it('rejects the second parallel baseVersion 0 spend with 409 ECONOMY_STALE_VERSION after losing migration', async () => {
    const bothReadZero = createDeferred();
    let zeroReads = 0;
    const stub = createEconomyStubDb(makeLegacyEconomyRow(21, 100), {
      async onAfterInitialRead() {
        zeroReads += 1;
        if (zeroReads === 2) bothReadZero.resolve();
        await bothReadZero.promise;
      },
    });

    const settled = await Promise.allSettled([
      applyEconomyLedgerTransaction(stub.db, 21, {
        txId: 'spend-race-a',
        txType: 'spend',
        amountI: 10,
        baseVersion: 0,
      }),
      applyEconomyLedgerTransaction(stub.db, 21, {
        txId: 'spend-race-b',
        txType: 'spend',
        amountI: 10,
        baseVersion: 0,
      }),
    ]);

    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter(
      (s): s is PromiseRejectedResult => s.status === 'rejected'
    );
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    const conflictErr = rejected[0].reason as {
      status?: number;
      code?: string;
      state?: { version?: number; iBalance?: number };
    };
    assert.equal(conflictErr.status, 409);
    assert.equal(conflictErr.code, 'ECONOMY_STALE_VERSION');
    assert.equal(conflictErr.state?.version, 2);
    assert.equal(conflictErr.state?.iBalance, 90);
    assert.equal(stub.rows.get(21)?.i_balance, 90);
    assert.equal(stub.rows.get(21)?.version, 2);
    assert.equal(stub.ledger.filter((row) => row.tx_id === 'legacy_seed:v1').length, 1);
  });

  it('rejects the second parallel baseVersion 0 syncUserEconomyStateCas call with 409 ECONOMY_STALE_VERSION', async () => {
    const bothReadZero = createDeferred();
    const readsPerTx = new WeakMap<EconomyTxCtx, number>();
    let migrationReads = 0;
    const stub = createEconomyStubDb(makeLegacyEconomyRow(22, 100), {
      async onAfterInitialRead(ctx) {
        if (!ctx) return;
        // syncUserEconomyStateCas reads the row once for the unsynced check and once inside migration.
        const count = (readsPerTx.get(ctx) ?? 0) + 1;
        readsPerTx.set(ctx, count);
        if (count !== 2) return;
        migrationReads += 1;
        if (migrationReads === 2) bothReadZero.resolve();
        await bothReadZero.promise;
      },
    });

    const settled = await Promise.allSettled([
      syncUserEconomyStateCas(stub.db, 22, { iBalance: 90, baseVersion: 0, txId: 'cas-race-a' }),
      syncUserEconomyStateCas(stub.db, 22, { iBalance: 80, baseVersion: 0, txId: 'cas-race-b' }),
    ]);

    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter(
      (s): s is PromiseRejectedResult => s.status === 'rejected'
    );
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    const conflictErr = rejected[0].reason as {
      status?: number;
      code?: string;
      state?: { version?: number };
    };
    assert.equal(conflictErr.status, 409);
    assert.equal(conflictErr.code, 'ECONOMY_STALE_VERSION');
    assert.equal(conflictErr.state?.version, 2);
    assert.equal(stub.rows.get(22)?.version, 2);
    assert.equal(stub.ledger.filter((row) => row.tx_id === 'legacy_seed:v1').length, 1);
  });

  it('serializes parallel awardProgressionXp calls so XP is not lost and level-up bonus is paid once', async () => {
    const secondWaited = createDeferred();
    let waited = false;
    const nowMs = Date.parse('2026-12-26T04:00:00.000Z');
    const stub = createProgressionStubDb({
      progression: {
        user_id: 31,
        level: 1,
        total_xp: 80,
        active_title: 'apprentice',
        respec_count: 0,
        backfilled_at: '2026-12-26T00:00:00.000Z',
        updated_at: '2026-12-26T00:00:00.000Z',
      },
      economy: { ...makeLegacyEconomyRow(31, 0), version: 1, migrated_at: '2026-12-26T00:00:00.000Z' },
      onProgressionLockWait() {
        waited = true;
        secondWaited.resolve();
      },
      async onBeforeDailyCountRead(ctx) {
        if (ctx?.heldLocks.has(31) && !waited) {
          await secondWaited.promise;
        }
      },
    });

    const [first, second] = await Promise.all([
      awardProgressionXp(stub.db, {
        userId: 31,
        actionType: 'garment_register',
        eventKey: 'garment-race-1',
        nowMs,
      }),
      awardProgressionXp(stub.db, {
        userId: 31,
        actionType: 'garment_register',
        eventKey: 'garment-race-2',
        nowMs,
      }),
    ]);

    const results = [first, second];
    assert.equal(results.filter((r) => r.awarded).length, 2);
    assert.equal(results.filter((r) => r.leveledUp).length, 1);
    assert.equal(results.reduce((sum, r) => sum + Number(r.bonusIAwarded || 0), 0), 15);
    assert.equal(stub.progression.get(31)?.total_xp, 120);
    assert.equal(stub.progression.get(31)?.level, 2);
    assert.equal(stub.economy.get(31)?.i_balance, 15);
    assert.equal(stub.economyTxs.filter((tx) => tx.tx_type === 'level_up_reward').length, 1);

    const lockIdx = stub.sqlLog.findIndex((sql) =>
      sql.includes('SELECT * FROM user_progression WHERE user_id = ? FOR UPDATE')
    );
    const dailyCountIdx = stub.sqlLog.findIndex(
      (sql) =>
        sql.includes('FROM user_progression_events WHERE user_id = ?') &&
        sql.includes('action_type = ?')
    );
    assert.ok(lockIdx >= 0 && dailyCountIdx > lockIdx);
  });

  it('enforces the daily cap when two awardProgressionXp calls race', async () => {
    const secondWaited = createDeferred();
    let waited = false;
    const nowMs = Date.parse('2026-12-26T04:00:00.000Z');
    const stub = createProgressionStubDb({
      progression: {
        user_id: 32,
        level: 1,
        total_xp: 0,
        active_title: 'apprentice',
        respec_count: 0,
        backfilled_at: '2026-12-26T00:00:00.000Z',
        updated_at: '2026-12-26T00:00:00.000Z',
      },
      economy: { ...makeLegacyEconomyRow(32, 0), version: 1, migrated_at: '2026-12-26T00:00:00.000Z' },
      onProgressionLockWait() {
        waited = true;
        secondWaited.resolve();
      },
      async onBeforeDailyCountRead(ctx) {
        if (ctx?.heldLocks.has(32) && !waited) {
          await secondWaited.promise;
        }
      },
    });

    const [first, second] = await Promise.all([
      awardProgressionXp(stub.db, {
        userId: 32,
        actionType: 'wear_log',
        eventKey: 'wear-race-1',
        nowMs,
      }),
      awardProgressionXp(stub.db, {
        userId: 32,
        actionType: 'wear_log',
        eventKey: 'wear-race-2',
        nowMs,
      }),
    ]);

    const results = [first, second];
    const winners = results.filter((r) => r.awarded);
    const capped = results.filter((r) => !r.awarded);
    assert.equal(winners.length, 1);
    assert.equal(capped.length, 1);
    assert.equal(capped[0].reason, 'daily_cap_reached');
    assert.equal(stub.progression.get(32)?.total_xp, 30);
    assert.equal(stub.progressionEvents.length, 1);
  });

  it('prevents two parallel allocateSkillPoint calls from spending the same last skill point', async () => {
    const secondWaited = createDeferred();
    let waited = false;
    const stub = createProgressionStubDb({
      progression: {
        user_id: 33,
        level: 1,
        total_xp: 0,
        active_title: 'apprentice',
        respec_count: 0,
        backfilled_at: '2026-12-26T00:00:00.000Z',
        updated_at: '2026-12-26T00:00:00.000Z',
      },
      allocations: [],
      onProgressionLockWait() {
        waited = true;
        secondWaited.resolve();
      },
      async onBeforeAllocationRead(ctx) {
        if (ctx?.heldLocks.has(33) && !waited) {
          await secondWaited.promise;
        }
      },
    });

    const [first, second] = await Promise.all([
      allocateSkillPoint(stub.db, { userId: 33, skillId: 'curator_palette_eye' }),
      allocateSkillPoint(stub.db, { userId: 33, skillId: 'archivist_tactile_proof' }),
    ]);

    const results = [first, second];
    const winners = results.filter((r) => r.ok);
    const losers = results.filter((r) => !r.ok);
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);
    assert.deepEqual(losers[0], {
      ok: false,
      status: 400,
      code: 'NO_SKILL_POINTS',
      error: '사용 가능한 스킬 포인트가 부족합니다.',
    });
    assert.equal(stub.allocations.get(33)?.length, 1);

    const lockIdx = stub.sqlLog.findIndex((sql) =>
      sql.includes('SELECT * FROM user_progression WHERE user_id = ? FOR UPDATE')
    );
    const allocIdx = stub.sqlLog.findIndex((sql) =>
      sql.includes('FROM user_skill_allocations WHERE user_id = ?')
    );
    assert.ok(lockIdx >= 0 && allocIdx > lockIdx);
  });

  it('records the post-update balance and version in creditSystemEconomyInTx ledger entries', async () => {
    let mutated = false;
    const stub = createEconomyStubDb(
      { ...makeLegacyEconomyRow(34, 100), version: 1, migrated_at: '2026-12-26T00:00:00.000Z' },
      {
        onBeforeCreditUpdate(rows) {
          if (mutated) return;
          mutated = true;
          rows.set(34, {
            ...makeLegacyEconomyRow(34, 140),
            version: 2,
            migrated_at: '2026-12-26T00:00:00.000Z',
          });
        },
      }
    );

    const state = await creditSystemEconomyInTx(stub.db, 34, {
      txId: 'levelup-post-read-34',
      txType: 'level_up_reward',
      amountI: 15,
      payload: { levelsGained: 1 },
    });

    assert.equal(state.iBalance, 155);
    assert.equal(state.version, 3);
    assert.equal(stub.rows.get(34)?.i_balance, 155);
    assert.equal(stub.rows.get(34)?.version, 3);
    assert.equal(stub.ledger.length, 1);
    assert.equal(stub.ledger[0].delta_i, 15);
    assert.equal(stub.ledger[0].balance_after, 155);
    assert.equal(stub.ledger[0].version_after, 3);
  });

  for (const dialect of ['postgres', 'sqlite']) it(`writes nothing for an account that was deleted in the meantime (${dialect})`, async () => {
    const writes: string[] = [];
    const db: any = {
      dialect,
      exec: async () => {},
      transaction: (fn: (tx?: unknown) => Promise<unknown>) => fn(db),
      prepare: (sql: string) => ({
        get: async () => undefined,
        all: async () => [],
        run: async () => {
          if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql) && !sql.includes('sqlite_')) writes.push(sql);
          return { changes: 0 };
        },
      }),
    };
    const award = await awardProgressionXp(db, { userId: 77, actionType: 'wear_log' });
    assert.equal(award.awarded, false);
    assert.equal(await ensureRetroactiveBackfill(db, 77), null);
    await assert.rejects(
      applyEconomyLedgerTransaction(db, 77, { txType: 'spend', amountI: 1, txId: 'gone-1' }),
      (err: any) => err.code === 'ACCOUNT_NOT_FOUND'
    );
    assert.deepEqual(writes, []);
  });
});
