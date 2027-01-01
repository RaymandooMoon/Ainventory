import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { shiftDateKeyDays } from '../../src/shared/economyAttendance.js';
import { getSeoulTodayIso } from '../../src/shared/garmentLifePolicy.js';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave-c-'));
const dbFile = path.join(tempDir, 'wave-c.sqlite');
process.env.AINVENTORY_DB_PATH = dbFile;
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

let server: http.Server | null = null;
let baseUrl = '';
let db: {
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
    all: (...params: unknown[]) => Promise<Record<string, unknown>[]>;
    run: (...params: unknown[]) => Promise<{ changes?: number }>;
  };
};
type ProgressionMod = typeof import('../../server/progressionService.js');
let awardProgressionXp: ProgressionMod['awardProgressionXp'];
let allocateSkillPoint: ProgressionMod['allocateSkillPoint'];
let respecSkillPoints: ProgressionMod['respecSkillPoints'];

async function registerMember(email: string, name: string) {
  const password = ['WaveC', 'Pass!', '2026'].join('');
  const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  assert.equal(otpRes.status, 200);
  const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
  const code = String(otpBody.devPreviewCode || otpBody.code || '');
  const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code, password, displayName: name, gender: 'female' }),
  });
  assert.equal(regRes.status, 201);
  const body = (await regRes.json()) as {
    token: string;
    user: { id: number; email: string };
  };
  return { token: body.token, id: body.user.id, password };
}

describe('[UPM-STUDIO-04][UPM-CAL-02] Wave C API: Server-authoritative economy ledger, lossless migration & concurrent attendance', () => {
  before(async () => {
    const dbMod = await import('../../server/db.js');
    const apiMod = await import('../../server/api.js');
    const progMod = await import('../../server/progressionService.js');
    await dbMod.initDb();
    db = dbMod.default as typeof db;
    awardProgressionXp = progMod.awardProgressionXp;
    allocateSkillPoint = progMod.allocateSkillPoint;
    respecSkillPoints = progMod.respecSkillPoints;
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', apiMod.createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('accepts the very first free draw of a member whose record does not exist yet, once', async () => {
    const member = await registerMember('wavec-first-draw@example.com', 'FirstDraw');
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` };
    const seen = (await (await fetch(`${baseUrl}/api/user/economy`, { headers })).json()) as {
      state: { synced: boolean; version: number };
    };
    assert.equal(seen.state.synced, false);
    const today = new Date().toISOString().slice(0, 10);
    const draw = (txId: string, baseVersion: number) =>
      fetch(`${baseUrl}/api/user/economy/tx`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          txId,
          txType: 'gacha_draw',
          usedFreeDraw: true,
          eventDate: today,
          baseVersion,
          ownedBackgroundIds: ['c_atelier_plaster', 'c_gallery_white'],
          ownedCounts: { c_atelier_plaster: 1 },
          guaranteedPrisms: { B: 0, A: 0, S: 0 },
        }),
      });
    const first = await draw('gacha_draw:first', 0);
    const firstBody = (await first.json()) as { ok: boolean; state: { version: number; iBalance: number } };
    assert.equal(first.status, 200, JSON.stringify(firstBody));
    assert.equal(firstBody.ok, true);
    assert.equal(firstBody.state.iBalance, 0);
    assert.ok(firstBody.state.version > 0);
    // Version 0 is good for the draw that made the record, not for a later one.
    const again = await draw('gacha_draw:second', 0);
    assert.equal(again.status, 409);

    // Two first draws at the same moment: one makes the record, the other is refused.
    const pair = await registerMember('wavec-first-pair@example.com', 'FirstPair');
    headers.Authorization = `Bearer ${pair.token}`;
    const both = await Promise.all([draw('gacha_draw:left', 0), draw('gacha_draw:right', 0)]);
    assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  });

  it('losslessly migrates pre-ledger version=0 users, blocks stale Device B balance resurrection, and handles concurrent Day 7 single payout', async () => {
    const member = await registerMember('wavec-legacy@example.com', 'LegacyUser');
    // The streak counts days in Korea.
    const todayKst = getSeoulTodayIso();
    const sixDaysBeforeToday = [-6, -5, -4, -3, -2, -1].map((d) => shiftDateKeyDays(todayKst, d));
    const yesterdayKst = sixDaysBeforeToday[sixDaysBeforeToday.length - 1];

    // Seed pre-Wave-C legacy row directly (version = 0, 100 i, 6 consecutive attendance days ending yesterday)
    await fetch(`${baseUrl}/api/user/economy`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    await db
      .prepare(
        `INSERT INTO user_economy_state (
           user_id, i_balance, attendance_streak, attendance_dates_json,
           owned_backgrounds_json, owned_background_counts_json, guaranteed_prisms_json,
           free_draw_date, version, migrated_at, updated_at
         ) VALUES (?, 100, 1, ?, ?, ?, ?, NULL, 0, NULL, datetime('now'))`
      )
      .run(
        member.id,
        JSON.stringify(sixDaysBeforeToday),
        JSON.stringify(['c_atelier_plaster', 'b_seoul_cafe_terrace']),
        JSON.stringify({ c_atelier_plaster: 4, b_seoul_cafe_terrace: 2 }),
        JSON.stringify({ B: 1, A: 0, S: 0 })
      );

    // 1) GET derives true 6-day streak & lastAttendanceDate even though legacy row had stale attendance_streak=1
    const getLegacy = await fetch(`${baseUrl}/api/user/economy`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(getLegacy.status, 200);
    const legacyState = ((await getLegacy.json()) as {
      state: {
        iBalance: number;
        attendanceStreak: number;
        lastAttendanceDate: string | null;
        version: number;
        synced: boolean;
      };
    }).state;
    assert.equal(legacyState.iBalance, 100);
    assert.equal(legacyState.attendanceStreak, 6);
    assert.equal(legacyState.lastAttendanceDate, yesterdayKst);
    assert.equal(legacyState.version, 0);
    assert.equal(legacyState.synced, true);

    // 2) Device A spends 10 i via paid gacha_draw passing baseVersion: 0 -> losslessly migrates 0->1 then applies spend 1->2
    const drawRes = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        txId: 'gacha-device-a-1',
        txType: 'gacha_draw',
        usedFreeDraw: false,
        baseVersion: 0,
        ownedBackgroundIds: ['c_atelier_plaster', 'b_seoul_cafe_terrace'],
        ownedCounts: { c_atelier_plaster: 5, b_seoul_cafe_terrace: 2 },
        guaranteedPrisms: { B: 1, A: 0, S: 0 },
      }),
    });
    assert.equal(drawRes.status, 200);
    const afterDraw = (await drawRes.json()) as {
      ok: boolean;
      deltaI: number;
      state: {
        iBalance: number;
        version: number;
        migratedAt: string | null;
        ownedCounts: Record<string, number>;
        guaranteedPrisms: { B: number; A: number; S: number };
      };
    };
    assert.equal(afterDraw.deltaI, -10);
    assert.equal(afterDraw.state.iBalance, 90);
    assert.equal(afterDraw.state.version, 2);
    assert.ok(afterDraw.state.migratedAt, 'Legacy row must record migratedAt');
    assert.equal(afterDraw.state.ownedCounts.c_atelier_plaster, 5);
    assert.equal(afterDraw.state.guaranteedPrisms.B, 1);

    // Verify lossless legacy_seed:v1 row was recorded in ledger
    const legacySeedTx = await db
      .prepare("SELECT * FROM user_economy_transactions WHERE user_id = ? AND tx_id = 'legacy_seed:v1'")
      .get(member.id);
    assert.ok(legacySeedTx);
    assert.equal(Number(legacySeedTx.balance_after), 100);

    // 3) Replaying exact same txId is idempotent (balance stays 90, version stays 2)
    const replayRes = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        txId: 'gacha-device-a-1',
        txType: 'gacha_draw',
        usedFreeDraw: false,
        baseVersion: 0,
      }),
    });
    assert.equal(replayRes.status, 200);
    const replayBody = (await replayRes.json()) as {
      idempotentReplay: boolean;
      state: { iBalance: number; version: number };
    };
    assert.equal(replayBody.idempotentReplay, true);
    assert.equal(replayBody.state.iBalance, 90);
    assert.equal(replayBody.state.version, 2);

    // 4) Stale Device B attempts PUT with old balance 100 i (both merge: true and stale baseVersion: 1) -> 409 + authoritative 90 i
    for (const stalePayload of [
      { iBalance: 100, merge: true },
      { iBalance: 100, baseVersion: 1, merge: false },
    ]) {
      const staleRes = await fetch(`${baseUrl}/api/user/economy`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify(stalePayload),
      });
      assert.equal(staleRes.status, 409);
      const staleJson = (await staleRes.json()) as {
        code: string;
        state: { iBalance: number; version: number };
      };
      assert.equal(staleJson.code, 'ECONOMY_STALE_VERSION');
      assert.equal(staleJson.state.iBalance, 90);
      assert.equal(staleJson.state.version, 2);
    }

    // 5) Malicious PUT with current baseVersion trying to inflate iBalance 90 -> 999 -> 409 ECONOMY_BALANCE_INCREASE_FORBIDDEN
    const inflateRes = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ iBalance: 999, baseVersion: 2, merge: false }),
    });
    assert.equal(inflateRes.status, 409);
    const inflateJson = (await inflateRes.json()) as {
      code: string;
      state: { iBalance: number; version: number };
    };
    assert.equal(inflateJson.code, 'ECONOMY_BALANCE_INCREASE_FORBIDDEN');
    assert.equal(inflateJson.state.iBalance, 90);

    // 6) Concurrent Day 7 attendance check-in from Device A & Device B -> strictly ONE pays 60 i (90 -> 150 i)!
    const [claimA, claimB] = await Promise.all([
      fetch(`${baseUrl}/api/user/economy/tx`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify({
          txId: 'attendance-device-a-day7',
          txType: 'attendance_claim',
          eventDate: todayKst,
        }),
      }),
      fetch(`${baseUrl}/api/user/economy/tx`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify({
          txId: 'attendance-device-b-day7',
          txType: 'attendance_claim',
          eventDate: todayKst,
        }),
      }),
    ]);

    assert.equal(claimA.status, 200);
    assert.equal(claimB.status, 200);
    const bodyA = (await claimA.json()) as {
      alreadyClaimed: boolean;
      totalAwardedI: number;
      streak7BonusI: number;
      newStreak: number;
      state: { iBalance: number; version: number; attendanceStreak: number };
    };
    const bodyB = (await claimB.json()) as typeof bodyA;

    const winners = [bodyA, bodyB].filter((b) => !b.alreadyClaimed);
    const duplicates = [bodyA, bodyB].filter((b) => b.alreadyClaimed);
    assert.equal(winners.length, 1, 'Exactly one concurrent Day 7 claim may succeed');
    assert.equal(duplicates.length, 1, 'The racing second device must receive alreadyClaimed: true');
    assert.equal(winners[0].newStreak, 7);
    assert.equal(winners[0].streak7BonusI, 50);
    assert.equal(winners[0].totalAwardedI, 60);
    assert.equal(duplicates[0].totalAwardedI, 0);

    // Authoritative DB balance is 90 + 60 = 150 (never 210!)
    const afterDay7 = (
      await (
        await fetch(`${baseUrl}/api/user/economy`, {
          headers: { Authorization: `Bearer ${member.token}` },
        })
      ).json()
    ).state as { iBalance: number; version: number; attendanceStreak: number; lastAttendanceDate: string };
    assert.equal(afterDay7.iBalance, 150);
    assert.equal(afterDay7.version, 3);
    assert.equal(afterDay7.attendanceStreak, 7);
    assert.equal(afterDay7.lastAttendanceDate, todayKst);
  });

  it('enforces server-clock date window, exact prism decrement, inventory delta bounds, progression version bumps, and PIPA erasure', async () => {
    const member = await registerMember('wavec-guards@example.com', 'GuardUser');
    const todayUtc = new Date().toISOString().slice(0, 10);
    const yesterdayUtc = shiftDateKeyDays(todayUtc, -1);

    // 0) Direct route-level auth (401) and txType validation (400) on POST /api/user/economy/tx
    const unauthTx = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txType: 'attendance_claim', eventDate: todayUtc }),
    });
    assert.equal(unauthTx.status, 401);

    const invalidTypeTx = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ txType: 'mint_infinite_coins' }),
    });
    assert.equal(invalidTypeTx.status, 400);
    assert.equal(((await invalidTypeTx.json()) as { code: string }).code, 'INVALID_TX_TYPE');

    // 1) Far-past & far-future attendance/free-draw dates are rejected with 400 EVENT_DATE_OUT_OF_RANGE
    for (const [txType, badDate] of [
      ['attendance_claim', '2020-01-01'],
      ['attendance_claim', '2099-12-31'],
      ['gacha_draw', '2099-12-31'],
    ] as const) {
      const badDateRes = await fetch(`${baseUrl}/api/user/economy/tx`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify({
          txId: `bad-date-${txType}-${badDate}`,
          txType,
          usedFreeDraw: txType === 'gacha_draw',
          eventDate: badDate,
        }),
      });
      assert.equal(badDateRes.status, 400);
      assert.equal(((await badDateRes.json()) as { code: string }).code, 'EVENT_DATE_OUT_OF_RANGE');
    }

    // 2) Spend exceeding 0 i balance -> 409 INSUFFICIENT_BALANCE
    const overSpend = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        txId: 'overspend-1',
        txType: 'gacha_multi_draw',
        drawCount: 10,
      }),
    });
    assert.equal(overSpend.status, 409);
    const overSpendJson = (await overSpend.json()) as { code: string; state: { iBalance: number } };
    assert.equal(overSpendJson.code, 'INSUFFICIENT_BALANCE');
    assert.equal(overSpendJson.state.iBalance, 0);

    // 3) Prism draw with 0 prisms -> 409 INSUFFICIENT_PRISM
    const noPrism = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        txId: 'noprism-1',
        txType: 'prism_draw',
        prismTier: 'B',
      }),
    });
    assert.equal(noPrism.status, 409);
    assert.equal(((await noPrism.json()) as { code: string }).code, 'INSUFFICIENT_PRISM');

    // 4) Single free draw attempting to unlock 3 backgrounds at once -> 409 INVALID_INVENTORY_DELTA
    const multiUnlockCheat = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        txId: 'cheat-multi-unlock',
        txType: 'gacha_draw',
        usedFreeDraw: true,
        eventDate: todayUtc,
        ownedBackgroundIds: [
          'c_atelier_plaster',
          's_grand_paris_atelier',
          's_paris_haussmann_salon',
          'a_hannam_flagship',
        ],
      }),
    });
    assert.equal(multiUnlockCheat.status, 409);
    assert.equal(((await multiUnlockCheat.json()) as { code: string }).code, 'INVALID_INVENTORY_DELTA');

    // 5) Valid free daily draw on todayUtc succeeds once; same-day AND backdated yesterdayUtc retries are rejected
    const free1 = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        txId: 'free-draw-1',
        txType: 'gacha_draw',
        usedFreeDraw: true,
        eventDate: todayUtc,
      }),
    });
    assert.equal(free1.status, 200);

    for (const [txId, eventDate] of [
      ['free-draw-dup-today', todayUtc],
      ['free-draw-backdate', yesterdayUtc],
    ]) {
      const retry = await fetch(`${baseUrl}/api/user/economy/tx`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify({
          txId,
          txType: 'gacha_draw',
          usedFreeDraw: true,
          eventDate,
        }),
      });
      assert.equal(retry.status, 409);
      assert.equal(((await retry.json()) as { code: string }).code, 'FREE_DRAW_ALREADY_USED');
    }

    // 6) Exact prism consumption: seed B=1, A=1 -> prism_draw(B) MUST decrement B by 1 (not A!)
    await db
      .prepare("UPDATE user_economy_state SET guaranteed_prisms_json = '{\"B\":1,\"A\":1,\"S\":0}' WHERE user_id = ?")
      .run(member.id);
    const badPrismDraw = await fetch(`${baseUrl}/api/user/economy/tx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        txId: 'bad-prism-not-consumed',
        txType: 'prism_draw',
        prismTier: 'B',
        guaranteedPrisms: { B: 1, A: 0, S: 0 }, // cheated: left B untouched and decremented A
      }),
    });
    assert.equal(badPrismDraw.status, 409);
    assert.equal(((await badPrismDraw.json()) as { code: string }).code, 'INVALID_PRISM_DELTA');

    // 7) Progression level-up credit & skill respec debit monotonically bump version and log ledger rows
    const beforeProg = (
      await (
        await fetch(`${baseUrl}/api/user/economy`, {
          headers: { Authorization: `Bearer ${member.token}` },
        })
      ).json()
    ).state as { iBalance: number; version: number };

    const xpRes = await awardProgressionXp(db, {
      userId: member.id,
      actionType: 'possession_verify',
      eventKey: `wavec-levelup-${member.id}`,
      customXp: 2500,
    });
    assert.equal(xpRes.leveledUp, true);

    const afterLevelUp = (
      await (
        await fetch(`${baseUrl}/api/user/economy`, {
          headers: { Authorization: `Bearer ${member.token}` },
        })
      ).json()
    ).state as { iBalance: number; version: number };
    assert.ok(afterLevelUp.iBalance > beforeProg.iBalance, 'Level-up must credit iBalance');
    assert.equal(afterLevelUp.version, beforeProg.version + 1, 'Level-up must bump economy version');

    const alloc = await allocateSkillPoint(db, {
      userId: member.id,
      skillId: 'archivist_tactile_proof',
    });
    assert.equal(alloc.ok, true);

    const respec = await respecSkillPoints(db, { userId: member.id, costI: 50 });
    assert.equal(respec.ok, true);

    const afterRespec = (
      await (
        await fetch(`${baseUrl}/api/user/economy`, {
          headers: { Authorization: `Bearer ${member.token}` },
        })
      ).json()
    ).state as { iBalance: number; version: number };
    assert.equal(afterRespec.iBalance, afterLevelUp.iBalance - 50);
    assert.equal(afterRespec.version, afterLevelUp.version + 1, 'Skill respec must bump economy version');

    // Ledger rows exist before erasure (including level_up_reward and skill_respec)
    const txBefore = await db
      .prepare('SELECT tx_type FROM user_economy_transactions WHERE user_id = ?')
      .all(member.id);
    const txTypes = txBefore.map((r) => String(r.tx_type));
    assert.ok(txTypes.includes('level_up_reward'));
    assert.ok(txTypes.includes('skill_respec'));

    // 8) PIPA DELETE /api/auth/account purges both user_economy_state and user_economy_transactions
    const eraseRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        confirmPermanentDelete: true, expectedMemberId: member.id,
      }),
    });
    assert.equal(eraseRes.status, 200);

    const txAfter = await db
      .prepare('SELECT tx_id FROM user_economy_transactions WHERE user_id = ?')
      .all(member.id);
    assert.equal(txAfter.length, 0, 'PIPA account erasure must purge user_economy_transactions');
  });
});
