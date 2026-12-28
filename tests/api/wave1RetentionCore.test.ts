import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave1-core-test-'));
const isolatedDbPath = path.join(tmpDir, 'wave1-core.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod, officialAcqMod, idempMod] =
  await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/db.js'),
    import('../../server/officialAcquisitionService.js'),
    import('../../server/idempotencyStore.js'),
  ]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  displayName: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

describe('Wave 1 Retention Core Backend (Indexes, Analytics Skip/Passed, Shared Partner Insight, Atomic Calendar PATCH, Official Save Target)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;

  async function registerEmailUser(
    email: string,
    displayName: string,
    password = 'Password123!'
  ): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as {
      devPreviewCode?: string;
      devCode?: string;
      code?: string;
    };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');
    assert.ok(code.length >= 4);

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, password, displayName, gender: 'male' }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: {
        id: number;
        email: string;
        displayName: string;
        defaultCloset: string;
        wishlistClosetKey: string;
      };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      displayName: regBody.user.displayName,
      defaultCloset: regBody.user.defaultCloset,
      wishlistClosetKey: regBody.user.wishlistClosetKey,
    };
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ) {
    const res = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        closet_owner: closetOwner,
        name,
        category: 'outer',
        subcategory: 'coat',
        color_name: '차콜',
        color_hex: '#2F3136',
        brand: 'LEMAIRE',
        price: 320000,
        image_data: TINY_PNG_DATA_URL,
        ...extra,
      }),
    });
    return {
      status: res.status,
      body: (await res.json()) as { garment?: Record<string, unknown>; error?: string },
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race
    }
  });

  it('creates all 7 Wave 1 core SQLite performance indexes idempotently', async () => {
    const rows = (await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()) as Array<{ name: string }>;
    const names = new Set(rows.map((r) => r.name));

    const expectedIndexes = [
      'idx_garments_closet_owner',
      'idx_outfits_closet_owner',
      'idx_wear_logs_closet_date',
      'idx_shopping_checks_closet_decision',
      'idx_sessions_user_id',
      'idx_sessions_expires_at',
      'idx_users_email',
    ];
    for (const idxName of expectedIndexes) {
      assert.ok(names.has(idxName), `Expected index ${idxName} to exist`);
    }
  });

  it('counts both skip and passed shopping checks in GET /api/analytics and exposes sleepingGarments', async () => {
    const user = await registerEmailUser('analytics-wave1@example.com', '절약테스터');
    await createGarment(user.token, user.defaultCloset, '올리브 울 가디건', {
      category: 'top',
      subcategory: 'knit',
      price: 129000,
    });

    // Seed two shopping checks: one with 'skip' (StoreQuickCheckModal), one with 'passed' (legacy)
    await db
      .prepare(
        `INSERT INTO shopping_checks (closet_owner, image_url, candidate_name, category, subcategory, color_name, color_hex, price, verdict, decision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.defaultCloset,
        TINY_PNG_DATA_URL,
        '차콜 울 코트',
        'outer',
        'coat',
        '차콜',
        '#2F3136',
        180000,
        'skip',
        'skip'
      );
    await db
      .prepare(
        `INSERT INTO shopping_checks (closet_owner, image_url, candidate_name, category, subcategory, color_name, color_hex, price, verdict, decision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.defaultCloset,
        TINY_PNG_DATA_URL,
        '블랙 첼시 부츠',
        'shoes',
        'boots',
        '블랙',
        '#18181B',
        95000,
        'skip',
        'passed'
      );
    await db
      .prepare(
        `INSERT INTO shopping_checks (closet_owner, image_url, candidate_name, category, subcategory, color_name, color_hex, price, verdict, decision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.defaultCloset,
        TINY_PNG_DATA_URL,
        '화이트 셔츠',
        'top',
        'shirt',
        '화이트',
        '#F5F5F5',
        70000,
        'buy',
        'bought'
      );

    const res = await fetch(
      `${baseUrl}/api/analytics?closet=${encodeURIComponent(user.defaultCloset)}`,
      {
        headers: { Authorization: `Bearer ${user.token}` },
      }
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      passedCount: number;
      savedMoney: number;
      sleepingItems: Array<Record<string, unknown>>;
      sleepingGarments: Array<Record<string, unknown>>;
    };
    assert.equal(body.passedCount, 2);
    assert.equal(body.savedMoney, 275000);
    assert.ok(Array.isArray(body.sleepingGarments));
    assert.equal(body.sleepingGarments.length, body.sleepingItems.length);
  });

  it('atomically edits wear logs via PATCH /api/calendar/:id with accurate wear_count reconciliation', async () => {
    const user = await registerEmailUser('calendar-patch@example.com', '캘린더테스터');
    const g1Res = await createGarment(user.token, user.defaultCloset, '네이비 싱글 재킷');
    const g2Res = await createGarment(user.token, user.defaultCloset, '크림 캐시미어 니트', {
      category: 'top',
      subcategory: 'knit',
    });
    assert.equal(g1Res.status, 201);
    assert.equal(g2Res.status, 201);
    const g1Id = Number(g1Res.body.garment?.id);
    const g2Id = Number(g2Res.body.garment?.id);

    // Create initial worn entry with g1
    const createRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: '2026-11-28',
        item_ids: [g1Id],
        status: 'worn',
        weather_summary: '맑음',
        temp_c: 12,
        note: '초기 메모',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { id: number };
    const logId = Number(created.id);
    assert.ok(logId > 0);

    // Atomically PATCH to switch from g1 -> g2, change date, weather, temp, and note
    const patchRes = await fetch(`${baseUrl}/api/calendar/${logId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        worn_date: '2026-11-29',
        item_ids: [g2Id],
        status: 'worn',
        weather_summary: '흐림',
        temp_c: 9,
        note: '원자적 수정 완료',
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as {
      log: {
        id: number;
        worn_date: string;
        item_ids: number[];
        weather_summary: string;
        temp_c: number;
        note: string;
      };
    };
    assert.equal(patched.log.id, logId, 'PATCH must preserve existing log ID');
    assert.equal(patched.log.worn_date, '2026-11-29');
    assert.deepEqual(patched.log.item_ids, [g2Id]);
    assert.equal(patched.log.weather_summary, '흐림');
    assert.equal(patched.log.temp_c, 9);
    assert.equal(patched.log.note, '원자적 수정 완료');

    // Verify wear_count was decremented on g1 (0) and incremented on g2 (1)
    const g1Row = (await db.prepare('SELECT wear_count FROM garments WHERE id = ?').get(g1Id)) as {
      wear_count: number;
    };
    const g2Row = (await db
      .prepare('SELECT wear_count, last_worn_date FROM garments WHERE id = ?')
      .get(g2Id)) as { wear_count: number; last_worn_date: string | null };
    assert.equal(Number(g1Row.wear_count), 0);
    assert.equal(Number(g2Row.wear_count), 1);
    assert.equal(g2Row.last_worn_date, '2026-11-29');
  });

  it('enforces single worn log per day when POST /api/calendar passes only_if_no_worn_log: true', async () => {
    const user = await registerEmailUser('calendar-once@example.com', '단일기록테스터');
    const gRes = await createGarment(user.token, user.defaultCloset, '블랙 울 코트');
    assert.equal(gRes.status, 201);
    const garmentId = Number(gRes.body.garment?.id);

    const postLog = (wornDate: string, extra: Record<string, unknown> = {}) =>
      fetch(`${baseUrl}/api/calendar`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          closet_owner: user.defaultCloset,
          worn_date: wornDate,
          item_ids: [garmentId],
          status: 'worn',
          weather_summary: '맑음',
          temp_c: 5,
          note: '아침 코디',
          ...extra,
        }),
      });

    // 1) Sequential posts with only_if_no_worn_log: true -> 201 then 409 ALREADY_LOGGED with GET shape log
    const first = await postLog('2026-12-20', { only_if_no_worn_log: true });
    assert.equal(first.status, 201);
    const firstBody = (await first.json()) as { ok: boolean; id: number };
    assert.equal(firstBody.ok, true);

    const second = await postLog('2026-12-20', {
      only_if_no_worn_log: true,
      note: '두 번째 시도',
    });
    assert.equal(second.status, 409);
    const secondBody = (await second.json()) as {
      ok: boolean;
      error: string;
      log: {
        id: number;
        worn_date: string;
        status: string;
        item_ids: number[];
        items: Array<{ id: number }>;
        note: string;
      };
    };
    assert.equal(secondBody.ok, false);
    assert.equal(secondBody.error, 'ALREADY_LOGGED');
    assert.equal(Number(secondBody.log.id), Number(firstBody.id));
    assert.equal(secondBody.log.worn_date, '2026-12-20');
    assert.equal(secondBody.log.status, 'worn');
    assert.deepEqual(secondBody.log.item_ids, [garmentId]);
    assert.equal(Array.isArray(secondBody.log.items), true);
    assert.equal(secondBody.log.items.length, 1);
    assert.equal(Number(secondBody.log.items[0].id), garmentId);
    assert.equal(secondBody.log.note, '아침 코디');

    // 2) Two simultaneous posts with only_if_no_worn_log: true -> exactly one log
    const [raceA, raceB] = await Promise.all([
      postLog('2026-12-21', { only_if_no_worn_log: true }),
      postLog('2026-12-21', { only_if_no_worn_log: true }),
    ]);
    const sortedStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(sortedStatuses, [201, 409]);
    const winner = raceA.status === 201 ? raceA : raceB;
    const loser = raceA.status === 409 ? raceA : raceB;
    const winnerBody = (await winner.json()) as { id: number };
    const loserBody = (await loser.json()) as { error: string; log: { id: number } };
    assert.equal(loserBody.error, 'ALREADY_LOGGED');
    assert.equal(Number(loserBody.log.id), Number(winnerBody.id));

    // 3) Without only_if_no_worn_log -> two logs on the same day remain allowed
    const freeA = await postLog('2026-12-22');
    const freeB = await postLog('2026-12-22');
    assert.equal(freeA.status, 201);
    assert.equal(freeB.status, 201);
    const freeABody = (await freeA.json()) as { id: number };
    const freeBBody = (await freeB.json()) as { id: number };
    assert.notEqual(Number(freeABody.id), Number(freeBBody.id));

    const calRes = await fetch(
      `${baseUrl}/api/calendar?closet=${encodeURIComponent(user.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${user.token}` } }
    );
    assert.equal(calRes.status, 200);
    const calBody = (await calRes.json()) as { logs: Array<{ worn_date: string; status: string }> };
    const countFor = (date: string) =>
      calBody.logs.filter((l) => String(l.worn_date).slice(0, 10) === date && l.status === 'worn')
        .length;
    assert.equal(countFor('2026-12-20'), 1);
    assert.equal(countFor('2026-12-21'), 1);
    assert.equal(countFor('2026-12-22'), 2);

    // 4) Edits that race on the date of one log all land on a fresh read, none is lost or answered with an error
    const patchLog = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/calendar/${freeABody.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify(body),
      });
    const raced = await Promise.all([
      patchLog({ worn_date: '2026-12-19' }),
      patchLog({ note: '날짜 이동 중 메모' }),
      patchLog({ status: 'planned' }),
    ]);
    assert.deepEqual(raced.map((r) => r.status), [200, 200, 200]);
    const settled = (await (await patchLog({})).json()) as {
      log: { worn_date: string; note: string; status: string };
    };
    assert.equal(settled.log.worn_date, '2026-12-19');
    assert.equal(settled.log.note, '날짜 이동 중 메모');
    assert.equal(settled.log.status, 'planned');
  });

  it('guards DELETE /api/calendar/:id with expect and returns stored GET-shaped log on only_if_no_worn_log POST', async () => {
    const user = await registerEmailUser('calendar-expect@example.com', '조건삭제테스터');
    const g1Res = await createGarment(user.token, user.defaultCloset, '차콜 울 블레이저');
    const g2Res = await createGarment(user.token, user.defaultCloset, '아이보리 셔츠', {
      category: 'top',
      subcategory: 'shirt',
    });
    assert.equal(g1Res.status, 201);
    assert.equal(g2Res.status, 201);
    const g1Id = Number(g1Res.body.garment?.id);
    const g2Id = Number(g2Res.body.garment?.id);

    const postOnce = async (wornDate: string, extra: Record<string, unknown> = {}) => {
      const res = await fetch(`${baseUrl}/api/calendar`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          closet_owner: user.defaultCloset,
          worn_date: wornDate,
          item_ids: [g1Id],
          status: 'worn',
          weather_summary: '구름 조금',
          temp_c: 4,
          note: '아침 코디 기록',
          only_if_no_worn_log: true,
          ...extra,
        }),
      });
      assert.equal(res.status, 201);
      return (await res.json()) as {
        ok: boolean;
        id: number;
        log: {
          id: number;
          worn_date: string;
          status: string;
          item_ids: number[];
          items: Array<{ id: number }>;
          outfit_id: number | null;
          note: string;
          weather_summary: string;
          temp_c: number | null;
        };
      };
    };

    const deleteWithBody = (logId: number, body?: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/calendar/${logId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

    const listLogIds = async () => {
      const calRes = await fetch(
        `${baseUrl}/api/calendar?closet=${encodeURIComponent(user.defaultCloset)}`,
        { headers: { Authorization: `Bearer ${user.token}` } }
      );
      assert.equal(calRes.status, 200);
      const calBody = (await calRes.json()) as { logs: Array<{ id: number }> };
      return new Set(calBody.logs.map((row) => Number(row.id)));
    };

    // 1) POST with only_if_no_worn_log returns stored log in GET shape
    const created = await postOnce('2026-12-23');
    assert.equal(created.ok, true);
    assert.equal(Number(created.log.id), Number(created.id));
    assert.equal(created.log.worn_date, '2026-12-23');
    assert.equal(created.log.status, 'worn');
    assert.deepEqual(created.log.item_ids, [g1Id]);
    assert.equal(Array.isArray(created.log.items), true);
    assert.equal(Number(created.log.items[0].id), g1Id);
    assert.equal(created.log.outfit_id, null);
    assert.equal(created.log.note, '아침 코디 기록');
    assert.equal(created.log.weather_summary, '구름 조금');
    assert.equal(Number(created.log.temp_c), 4);

    const baseExpect = {
      worn_date: created.log.worn_date,
      status: created.log.status,
      item_ids: created.log.item_ids,
      outfit_id: created.log.outfit_id,
      note: created.log.note,
      weather_summary: created.log.weather_summary,
      temp_c: created.log.temp_c,
    };

    // 2) Changed note, weather_summary, temp_c, and item_ids each give 409 LOG_CHANGED and keep the log
    const mismatches = [
      { ...baseExpect, note: '수정된 메모' },
      { ...baseExpect, weather_summary: '비 예보' },
      { ...baseExpect, temp_c: 9 },
      { ...baseExpect, temp_c: null },
      { ...baseExpect, item_ids: [g2Id] },
      { ...baseExpect, item_ids: [g1Id, g2Id] },
      { ...baseExpect, worn_date: '2026-12-24' },
      { ...baseExpect, status: 'planned' },
    ];
    for (const expectPayload of mismatches) {
      const res = await deleteWithBody(created.id, { expect: expectPayload });
      assert.equal(res.status, 409);
      const body = (await res.json()) as { ok: boolean; error: string };
      assert.equal(body.ok, false);
      assert.equal(body.error, 'LOG_CHANGED');
      assert.equal((await listLogIds()).has(Number(created.id)), true);
    }

    // 3) Matching expect deletes the log and reconciles wear_count
    const matchRes = await deleteWithBody(created.id, { expect: baseExpect });
    assert.equal(matchRes.status, 200);
    const matchBody = (await matchRes.json()) as { ok: boolean };
    assert.equal(matchBody.ok, true);
    assert.equal((await listLogIds()).has(Number(created.id)), false);

    // 4) Deleting again returns 404
    const goneRes = await deleteWithBody(created.id, { expect: baseExpect });
    assert.equal(goneRes.status, 404);

    // 5) Normalized equivalent expect matches and deletes (10-char date, sorted unique ids, trimmed text, numeric temp)
    const normCreated = await postOnce('2026-12-24', { item_ids: [g2Id, g1Id] });
    const normRes = await deleteWithBody(normCreated.id, {
      expect: {
        worn_date: '2026-12-24T00:00:00.000Z',
        status: 'worn',
        item_ids: [g1Id, g2Id, g1Id],
        outfit_id: null,
        note: '  아침 코디 기록  ',
        weather_summary: '  구름 조금  ',
        temp_c: '4',
      },
    });
    assert.equal(normRes.status, 200);
    assert.equal((await listLogIds()).has(Number(normCreated.id)), false);

    // 6) Without expect still deletes for existing callers
    const plainCreated = await postOnce('2026-12-25');
    const plainRes = await deleteWithBody(plainCreated.id);
    assert.equal(plainRes.status, 200);
    assert.equal((await listLogIds()).has(Number(plainCreated.id)), false);
  });

  it('produces real Shared Closet partnerInsight for co-members in POST /api/shopping/analyze', async () => {
    const alice = await registerEmailUser('alice-shared@example.com', '민지');
    const bob = await registerEmailUser('bob-shared@example.com', '준호');

    // Create shared closet invitation via real /api/closets/invitations route
    const inviteRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        closetKey: alice.defaultCloset,
        mode: 'invite',
        channel: 'link',
        inviteeEmail: bob.email,
        lang: 'ko',
      }),
    });
    assert.equal(inviteRes.status, 201);
    const inviteBody = (await inviteRes.json()) as { inviteUrl: string };
    const inviteToken = inviteBody.inviteUrl.split('/invite/')[1] || '';
    assert.ok(inviteToken.length > 10);

    const acceptRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(inviteToken)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bob.token}`,
        },
      }
    );
    assert.equal(acceptRes.status, 200);
    const acceptBody = (await acceptRes.json()) as { closet: { closetKey: string; closetType: string } };
    const sharedKey = String(acceptBody.closet.closetKey);
    assert.equal(acceptBody.closet.closetType, 'shared');

    // Bob puts a charcoal coat into the shared closet
    const bobCoat = await createGarment(bob.token, sharedKey, '차콜 울 맥코트', {
      category: 'outer',
      subcategory: 'coat',
      color_name: '차콜',
      color_hex: '#2F3136',
      ownership_scope: 'shared',
    });
    assert.equal(bobCoat.status, 201);

    // Alice runs shopping/analyze on a similar charcoal coat -> should detect Bob's item in shared closet!
    const analyzeRes = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        closet_owner: alice.defaultCloset,
        candidate_name: '차콜 싱글 울 코트',
        category: 'outer',
        subcategory: 'coat',
        color_name: '차콜',
        color_hex: '#2F3136',
        price: 290000,
        image_data: TINY_PNG_DATA_URL,
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const analyzeBody = (await analyzeRes.json()) as {
      analysis?: { partnerInsight?: string | null };
    };
    assert.ok(
      analyzeBody.analysis?.partnerInsight &&
        analyzeBody.analysis.partnerInsight.includes('차콜 울 맥코트'),
      `Expected partnerInsight referencing co-member coat '차콜 울 맥코트', got: ${analyzeBody.analysis?.partnerInsight}`
    );
  });

  it('enforces live camera or receipt proof for official_lookup_token owned closet saves and allows batch_existing_photo', async () => {
    const user = await registerEmailUser('official-closet@example.com', '직접저장테스터');
    const samplePng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWP4//9/AwgDACDrBvvdapRmAAAAAElFTkSuQmCC';

    const issueSnap = (name: string) =>
      officialAcqMod.issueOfficialSnapshotToken(user.id, {
        acquisition_type: 'new_online_url',
        brand: 'COS',
        official_name: name,
        category: 'top',
        subcategory: 'knit',
        color_name: '차콜',
        color_hex: '#36383B',
        fabric: 'Wool',
        available_sizes: ['M', 'L'],
        size_chart: { M: { total_length: 67, chest: 55 } },
        retail_price_krw: 135000,
        front_image_data: null,
        back_image_data: null,
      });

    // 1) Saving directly to owned closet WITHOUT live camera or receipt must fail closed (403)
    const blockedRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        save_target: 'closet',
        official_lookup_token: issueSnap('차단 테스트 니트'),
        size: 'M',
      }),
    });
    assert.equal(blockedRes.status, 403);
    const blockedBody = (await blockedRes.json()) as { code?: string };
    assert.equal(blockedBody.code, 'OWNERSHIP_PROOF_REQUIRED');

    // 2) Saving to owned closet WITH purchase receipt succeeds
    const receiptRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        save_target: 'closet',
        official_lookup_token: issueSnap('메리노 울 크루넥 니트'),
        size: 'M',
        receipt_image_data: samplePng,
      }),
    });
    assert.equal(receiptRes.status, 201);
    const savedBody = (await receiptRes.json()) as {
      garment: Record<string, unknown>;
      receiptCheck?: string;
    };
    assert.equal(savedBody.garment.closet_owner, user.defaultCloset);
    assert.equal(savedBody.garment.is_wishlist, false);
    assert.equal(savedBody.garment.official_locked, true);
    assert.equal(savedBody.garment.name, '메리노 울 크루넥 니트');
    assert.equal(savedBody.receiptCheck, 'not_checked');
    assert.equal(savedBody.garment.ownership_proof_method, 'none');
    assert.equal(savedBody.garment.receipt_verified_at, null);
    assert.ok(savedBody.garment.receipt_image_url);

    // 3) Batch upload of previously taken photos (`batch_existing_photo`) is permitted as basic grade
    const batchRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        name: '기존 촬영 캐시미어 가디건',
        category: 'top',
        subcategory: 'cardigan',
        color_name: '차콜',
        color_hex: '#36383B',
        image_data: samplePng,
        uploadSource: 'batch_existing_photo',
      }),
    });
    assert.equal(batchRes.status, 201);
    const batchBody = (await batchRes.json()) as { garment: Record<string, unknown> };
    assert.equal(batchBody.garment.possession_verified, false);
    assert.equal(batchBody.garment.inventory_grade, 'normal');
  });

  it('guards idempotency completion and release with reservation_token and request_hash after stale takeover', async () => {
    const user = await registerEmailUser('idemp-owner@example.com', '예약소유테스터');
    await idempMod.ensureIdempotencyTable(db);
    const cols = (await db
      .prepare('PRAGMA table_info(api_idempotency_keys)')
      .all()) as Array<{ name: string }>;
    assert.equal(cols.some((c) => c.name === 'reservation_token'), true);

    const middleware = idempMod.createIdempotencyMiddleware(db, 'POST /garments');
    const body = { name: '소유권 테스트 코트', category: 'outer' };
    const requestHash = idempMod.computeIdempotencyRequestHash(body);

    type FakeReq = {
      headers: Record<string, string>;
      body: Record<string, unknown>;
      user: { id: number };
      idempotency?: {
        userId: number;
        mutationId: string;
        routeKey: string;
        requestHash: string;
        reservationToken: string;
        persistedInTx: boolean;
        preserveReservation: boolean;
      };
    };
    type FakeRes = {
      statusCode: number;
      headersSent: boolean;
      writableEnded: boolean;
      setHeader: (name: string, val: string) => void;
      status: (code: number) => FakeRes;
      json: (payload: unknown) => FakeRes;
      once: (event: string, listener: () => void) => void;
      triggerFinish: () => void;
      waitJson: Promise<void>;
    };

    const callMiddleware = async (mutationId: string) => {
      const req: FakeReq = {
        headers: { 'x-idempotency-key': mutationId },
        body,
        user: { id: user.id },
      };
      let resolveJson!: () => void;
      const waitJson = new Promise<void>((resolve) => {
        resolveJson = resolve;
      });
      const finishListeners: Array<() => void> = [];
      const res: FakeRes = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader() {},
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json() {
          resolveJson();
          return this;
        },
        once(event: string, listener: () => void) {
          if (event === 'finish') finishListeners.push(listener);
        },
        triggerFinish() {
          while (finishListeners.length > 0) finishListeners.shift()?.();
        },
        waitJson,
      };
      let nextCalled = false;
      await middleware(req, res, () => {
        nextCalled = true;
      });
      return { req, res, nextCalled };
    };

    const cases: Array<{
      key: string;
      mode: 'tx_stale_token' | 'tx_wrong_hash' | 'mw_complete_stale' | 'mw_error_stale' | 'mw_finish_stale';
    }> = [
      { key: 'idemp_own_tx_token', mode: 'tx_stale_token' },
      { key: 'idemp_own_tx_hash', mode: 'tx_wrong_hash' },
      { key: 'idemp_own_mw_201', mode: 'mw_complete_stale' },
      { key: 'idemp_own_mw_500', mode: 'mw_error_stale' },
      { key: 'idemp_own_mw_fin', mode: 'mw_finish_stale' },
    ];

    const claims = await Promise.all(
      cases.map(async (tc) => {
        const claimA = await callMiddleware(tc.key);
        assert.equal(claimA.nextCalled, true);
        const tokenA = String(claimA.req.idempotency?.reservationToken || '');
        assert.ok(tokenA.length > 0);
        await db
          .prepare(
            "UPDATE api_idempotency_keys SET created_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ? AND mutation_id = ?"
          )
          .run(user.id, tc.key);
        return { tc, claimA, tokenA };
      })
    );

    const takenOver = await Promise.all(
      claims.map(async ({ tc, claimA, tokenA }) => {
        const claimB = await callMiddleware(tc.key);
        assert.equal(claimB.nextCalled, true);
        const tokenB = String(claimB.req.idempotency?.reservationToken || '');
        assert.ok(tokenB.length > 0);
        assert.notEqual(tokenB, tokenA);
        return { tc, claimA, tokenA, claimB, tokenB };
      })
    );

    for (const { tc, claimA, tokenA, tokenB } of takenOver) {
      if (tc.mode === 'tx_stale_token' || tc.mode === 'tx_wrong_hash') {
        const rolledBackGarmentName = `rollback-${tc.mode}`;
        await assert.rejects(
          db.transaction(async (txDb: typeof db) => {
            await txDb
              .prepare(
                `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url)
                 VALUES (?, ?, 'outer', 'coat', '', '', ?)`
              )
              .run(user.defaultCloset, rolledBackGarmentName, TINY_PNG_DATA_URL);
            await idempMod.persistIdempotentResponseInTx(txDb, {
              userId: user.id,
              mutationId: tc.key,
              reservationToken: tc.mode === 'tx_stale_token' ? tokenA : tokenB,
              requestHash: tc.mode === 'tx_wrong_hash' ? 'wrong-hash' : requestHash,
              statusCode: 201,
              body: { from: 'A' },
            });
          }),
          (err: Error & { code?: string }) => err.code === 'IDEMPOTENCY_COMMIT_FAILED'
        );
        const ghost = await db
          .prepare('SELECT id FROM garments WHERE closet_owner = ? AND name = ?')
          .get(user.defaultCloset, rolledBackGarmentName);
        assert.equal(ghost, undefined);
      } else if (tc.mode === 'mw_complete_stale') {
        claimA.res.status(201).json({ from: 'A' });
        await claimA.res.waitJson;
      } else if (tc.mode === 'mw_error_stale') {
        claimA.res.status(500).json({ error: 'late failure' });
        await claimA.res.waitJson;
      } else {
        claimA.res.triggerFinish();
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      const row = (await db
        .prepare(
          'SELECT status_code, response_json, reservation_token FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ?'
        )
        .get(user.id, tc.key)) as
        | { status_code: number; response_json: string; reservation_token: string }
        | undefined;
      assert.ok(row, `${tc.mode} must keep B reservation row`);
      assert.equal(Number(row.status_code), 0, `${tc.mode} must not complete B row`);
      assert.equal(row.response_json, '', `${tc.mode} must not write A response to B row`);
      assert.equal(row.reservation_token, tokenB, `${tc.mode} must preserve B token`);

      await idempMod.persistIdempotentResponseInTx(db, {
        userId: user.id,
        mutationId: tc.key,
        reservationToken: tokenB,
        requestHash,
        statusCode: 201,
        body: { from: 'B' },
      });
      const committed = (await db
        .prepare(
          'SELECT status_code, response_json FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ?'
        )
        .get(user.id, tc.key)) as { status_code: number; response_json: string };
      assert.equal(Number(committed.status_code), 201);
      assert.deepEqual(JSON.parse(committed.response_json), { from: 'B' });
    }
  });

  it('resolves outfit items once when PATCH /api/calendar/:id turns an outfit-only planned log into worn', async () => {
    const user = await registerEmailUser('calendar-outfit-only@example.com', '코디기록테스터');
    const cases: Array<{
      name: string;
      wornDate: string;
      deleteIdx: number[];
      patchExtra: (outfitId: number) => Record<string, unknown>;
      expectStatus: number;
      expectSavedIds: (ids: number[]) => number[];
      expectCounts: (ids: number[]) => Array<{ id: number; wear: number }>;
      expectOutfitWear: number;
    }> = [
      {
        name: 'all outfit garments present',
        wornDate: '2026-11-10',
        deleteIdx: [],
        patchExtra: () => ({}),
        expectStatus: 200,
        expectSavedIds: ([a, b]) => [a, b],
        expectCounts: ([a, b]) => [
          { id: a, wear: 1 },
          { id: b, wear: 1 },
        ],
        expectOutfitWear: 1,
      },
      {
        name: 'one outfit garment deleted stores remaining one',
        wornDate: '2026-11-11',
        deleteIdx: [1],
        patchExtra: () => ({}),
        expectStatus: 200,
        expectSavedIds: ([a]) => [a],
        expectCounts: ([a]) => [{ id: a, wear: 1 }],
        expectOutfitWear: 1,
      },
      {
        name: 'all outfit garments deleted rejects transition',
        wornDate: '2026-11-12',
        deleteIdx: [0, 1],
        patchExtra: () => ({}),
        expectStatus: 400,
        expectSavedIds: () => [],
        expectCounts: () => [],
        expectOutfitWear: 0,
      },
      {
        name: 'explicit item_ids=[] without outfit_id rejects transition',
        wornDate: '2026-11-13',
        deleteIdx: [],
        patchExtra: () => ({ item_ids: [] }),
        expectStatus: 400,
        expectSavedIds: () => [],
        expectCounts: ([a, b]) => [
          { id: a, wear: 0 },
          { id: b, wear: 0 },
        ],
        expectOutfitWear: 0,
      },
      {
        name: 'explicit outfit_id with item_ids=[] resolves and stores outfit garments',
        wornDate: '2026-11-14',
        deleteIdx: [1],
        patchExtra: (outfitId) => ({ outfit_id: outfitId, item_ids: [] }),
        expectStatus: 200,
        expectSavedIds: ([a]) => [a],
        expectCounts: ([a]) => [{ id: a, wear: 1 }],
        expectOutfitWear: 1,
      },
    ];

    for (const tc of cases) {
      const gA = await createGarment(user.token, user.defaultCloset, `${tc.name} A`);
      const gB = await createGarment(user.token, user.defaultCloset, `${tc.name} B`, {
        category: 'top',
        subcategory: 'knit',
      });
      const ids = [Number(gA.body.garment?.id), Number(gB.body.garment?.id)];
      const outfitIns = await db
        .prepare(
          'INSERT INTO outfits (closet_owner, title, item_ids, wear_count) VALUES (?, ?, ?, 0)'
        )
        .run(user.defaultCloset, tc.name, JSON.stringify(ids));
      const outfitId = Number(outfitIns.lastInsertRowid);

      const logIns = await db
        .prepare(
          `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, status)
           VALUES (?, ?, ?, '[]', 'planned')`
        )
        .run(user.defaultCloset, tc.wornDate, outfitId);
      const logId = Number(logIns.lastInsertRowid);

      for (const idx of tc.deleteIdx) {
        await db.prepare('DELETE FROM garments WHERE id = ?').run(ids[idx]);
      }

      const patchRes = await fetch(`${baseUrl}/api/calendar/${logId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          status: 'worn',
          ...tc.patchExtra(outfitId),
        }),
      });
      assert.equal(patchRes.status, tc.expectStatus, tc.name);

      const storedLog = (await db
        .prepare('SELECT status, item_ids FROM wear_logs WHERE id = ?')
        .get(logId)) as { status: string; item_ids: string };
      assert.equal(storedLog.status, tc.expectStatus === 200 ? 'worn' : 'planned', tc.name);
      assert.deepEqual(JSON.parse(storedLog.item_ids), tc.expectSavedIds(ids), tc.name);

      const outfitRow = (await db
        .prepare('SELECT wear_count FROM outfits WHERE id = ?')
        .get(outfitId)) as { wear_count: number };
      assert.equal(Number(outfitRow.wear_count), tc.expectOutfitWear, tc.name);

      for (const exp of tc.expectCounts(ids)) {
        const gRow = (await db
          .prepare('SELECT wear_count FROM garments WHERE id = ?')
          .get(exp.id)) as { wear_count: number };
        assert.equal(Number(gRow.wear_count), exp.wear, `${tc.name} garment ${exp.id}`);
      }
    }
  });

  it('refuses wardrobe regeneration with 409 while an authenticity check is running and removes all 4 garment upload columns afterwards', async () => {
    const user = await registerEmailUser('regen-cleanup@example.com', '재생성정리테스터');
    const frontFile = `${user.defaultCloset}-regen-front.png`;
    const backFile = `${user.defaultCloset}-regen-back.png`;
    const origFile = `${user.defaultCloset}-regen-orig.png`;
    const receiptFile = `${user.defaultCloset}-regen-receipt.png`;
    const sharedCheckFile = `${user.defaultCloset}-regen-shared-check.png`;
    for (const file of [frontFile, backFile, origFile, receiptFile, sharedCheckFile]) {
      await dbMod.storage.putUpload(file, Buffer.from('png-mock'), 'image/png');
    }

    const gIns = await db
      .prepare(
        `INSERT INTO garments (
          closet_owner, name, category, subcategory, color_name, color_hex,
          image_url, back_image_url, original_front_url, receipt_image_url, status
        ) VALUES (?, '정가품 진행 코트', 'outer', 'coat', '차콜', '#2F3136', ?, ?, ?, ?, 'active')`
      )
      .run(
        user.defaultCloset,
        `/uploads/${frontFile}`,
        `/uploads/${backFile}`,
        `/uploads/${origFile}`,
        `/uploads/${receiptFile}`
      );
    const garmentId = Number(gIns.lastInsertRowid);
    await db
      .prepare(
        `INSERT INTO garments (
          closet_owner, name, category, subcategory, color_name, color_hex, image_url, status
        ) VALUES (?, '공유파일 참조 코트', 'outer', 'coat', '블랙', '#111111', ?, 'active')`
      )
      .run(user.defaultCloset, `/uploads/${sharedCheckFile}`);
    await db
      .prepare(
        `INSERT INTO shopping_checks (closet_owner, image_url, candidate_name, category, subcategory, color_name, color_hex, price, verdict, decision, picture_released)
         VALUES (?, ?, '체크 참조', 'outer', 'coat', '블랙', '#111111', 100000, 'skip', 'skip', 0)`
      )
      .run(user.defaultCloset, `/uploads/${sharedCheckFile}`);

    await db
      .prepare(
        `INSERT INTO authenticity_submissions (
          submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode,
          turnaround_tier, payment_method, period_ym, status
        ) VALUES (?, ?, ?, ?, 'legitgrails', 'sandbox', 'standard', 'sandbox_preview', '2026-12', 'in_review')`
      )
      .run(`auth_regen_${Date.now()}`, user.id, garmentId, user.defaultCloset);

    const blockedRegen = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ height_cm: 181, regenerate_wardrobe: true, expectedMemberId: user.id }),
    });
    assert.equal(blockedRegen.status, 409);
    const blockedJson = (await blockedRegen.json()) as { code?: string; error?: string };
    assert.equal(blockedJson.code, 'AUTHENTICITY_CHECK_IN_PROGRESS');
    assert.ok(String(blockedJson.error || '').includes('정가품 검사'));
    assert.ok(await dbMod.storage.readUploadBuffer(frontFile));
    const userUnchanged = (await db
      .prepare('SELECT height_cm FROM users WHERE id = ?')
      .get(user.id)) as { height_cm?: number | null };
    assert.notEqual(Number(userUnchanged?.height_cm), 181);

    await db
      .prepare("UPDATE authenticity_submissions SET status = 'cancelled' WHERE garment_id = ?")
      .run(garmentId);

    const okRegen = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ height_cm: 181, regenerate_wardrobe: true, expectedMemberId: user.id }),
    });
    assert.equal(okRegen.status, 200);
    for (const removed of [frontFile, backFile, origFile, receiptFile]) {
      assert.equal(
        await dbMod.storage.readUploadBuffer(removed),
        null,
        `Expected ${removed} to be deleted on wardrobe regeneration`
      );
    }
    assert.ok(
      await dbMod.storage.readUploadBuffer(sharedCheckFile),
      'Expected upload still referenced by shopping_checks to remain'
    );
  });

  it('keeps receipt image and typed store/date without marking receipt verified when inspectionMode is magic_bytes_only', async () => {
    const { validateAndInspectReceipt } = await import('../../server/possessionAntiSpoofService.js');
    // A member who agreed to AI processing: the check itself is what fails here, not the consent.
    const consented = {
      userId: 1,
      db: {
        prepare: () => ({ get: async () => ({ ai_processing_consent_at: '2026-12-01T00:00:00.000Z' }) }),
      },
    };
    const samplePng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWP4//9/AwgDACDrBvvdapRmAAAAAElFTkSuQmCC';

    const noKey = await validateAndInspectReceipt({
      receiptImageData: samplePng,
      ...consented,
      purchaseStore: '성수 편집숍',
      purchaseDate: '2026-11-05',
      env: { NODE_ENV: 'production' },
    });
    assert.equal(noKey.ok, true);
    assert.equal(noKey.meta?.inspectionMode, 'magic_bytes_only');
    assert.equal(noKey.receiptCheck, 'not_checked');
    assert.equal(noKey.purchaseStore, '성수 편집숍');
    assert.equal(noKey.purchaseDate, '2026-11-05');

    const httpErr = await validateAndInspectReceipt({
      receiptImageData: samplePng,
      ...consented,
      purchaseStore: '성수 편집숍',
      purchaseDate: '2026-11-05',
      env: { NODE_ENV: 'production', GEMINI_API_KEY: 'test-key-placeholder' },
      fetchImpl: async () => new Response('boom', { status: 503 }),
    });
    assert.equal(httpErr.meta?.inspectionMode, 'magic_bytes_only');
    assert.equal(httpErr.receiptCheck, 'not_checked');

    const timedOut = await validateAndInspectReceipt({
      receiptImageData: samplePng,
      ...consented,
      purchaseStore: '성수 편집숍',
      purchaseDate: '2026-11-05',
      env: { NODE_ENV: 'production', GEMINI_API_KEY: 'test-key-placeholder' },
      fetchImpl: async () => {
        throw new DOMException('timeout', 'TimeoutError');
      },
    });
    assert.equal(timedOut.meta?.inspectionMode, 'magic_bytes_only');
    assert.equal(timedOut.receiptCheck, 'not_checked');

    const badAnswer = await validateAndInspectReceipt({
      receiptImageData: samplePng,
      ...consented,
      purchaseStore: '성수 편집숍',
      purchaseDate: '2026-11-05',
      env: { NODE_ENV: 'production', GEMINI_API_KEY: 'test-key-placeholder' },
      fetchImpl: async () =>
        new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    assert.equal(badAnswer.meta?.inspectionMode, 'magic_bytes_only');
    assert.equal(badAnswer.receiptCheck, 'not_checked');

    const checked = await validateAndInspectReceipt({
      receiptImageData: samplePng,
      ...consented,
      purchaseStore: '',
      purchaseDate: '',
      env: { NODE_ENV: 'production', GEMINI_API_KEY: 'test-key-placeholder' },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        isLikelyReceipt: true,
                        confidence: 95,
                        storeName: 'COS',
                        purchaseDate: '2026-11-05',
                        totalAmountKrw: 135000,
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    assert.equal(checked.meta?.inspectionMode, 'gemini_vision');
    assert.equal(checked.receiptCheck, 'checked');

    const user = await registerEmailUser('receipt-honest@example.com', '영수증정직테스터');
    const createRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        name: '영수증 미확인 자켓',
        category: 'outer',
        subcategory: 'jacket',
        color_name: '네이비',
        color_hex: '#1F2A44',
        purchase_store: '성수 편집숍',
        purchase_date: '2026-11',
        receipt_image_data: samplePng,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      receiptCheck?: string;
      garment: Record<string, unknown>;
    };
    assert.equal(created.receiptCheck, 'not_checked');
    assert.equal(created.garment.ownership_proof_method, 'none');
    assert.equal(created.garment.receipt_verified_at, null);
    assert.ok(created.garment.receipt_image_url);
    assert.equal(created.garment.purchase_store, '성수 편집숍');
    assert.equal(created.garment.purchase_date, '2026-11');

    // (8) Negative but unsure receipt verdict (isLikelyReceipt: false, confidence < 80) stays not verified.
    const unsureNegative = await validateAndInspectReceipt({
      receiptImageData: samplePng,
      ...consented,
      purchaseStore: '성수 편집숍',
      purchaseDate: '2026-11-05',
      env: { NODE_ENV: 'production', GEMINI_API_KEY: 'test-key-placeholder' },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        isLikelyReceipt: false,
                        confidence: 50,
                        storeName: 'WrongGuess',
                        purchaseDate: '2020-01-01',
                        totalAmountKrw: 100,
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    assert.equal(unsureNegative.ok, true);
    assert.equal(unsureNegative.meta?.inspectionMode, 'gemini_vision');
    assert.equal(unsureNegative.receiptVerified, false);
    assert.equal(unsureNegative.meta?.receiptVerified, false);
    assert.equal(unsureNegative.receiptCheck, 'not_checked');
    assert.equal(unsureNegative.purchaseStore, '성수 편집숍');
    assert.equal(unsureNegative.purchaseDate, '2026-11-05');

    const prevNodeEnv = process.env.NODE_ENV;
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    const origFetch = globalThis.fetch;
    process.env.NODE_ENV = 'production';
    process.env.GEMINI_API_KEY = 'test-key-placeholder';
    globalThis.fetch = (async (url, init) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        isLikelyReceipt: false,
                        confidence: 55,
                        storeName: 'WrongGuess',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(url, init);
    }) as typeof fetch;
    try {
      const unsureRes = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          closet_owner: user.defaultCloset,
          name: '미확정 영수증 코트',
          category: 'outer',
          subcategory: 'coat',
          color_name: '차콜',
          color_hex: '#2F3136',
          purchase_store: '성수 편집숍',
          purchase_date: '2026-11',
          receipt_image_data: samplePng,
        }),
      });
      assert.equal(unsureRes.status, 201);
      const unsureBody = (await unsureRes.json()) as {
        receiptCheck?: string;
        garment: Record<string, unknown>;
      };
      assert.equal(unsureBody.receiptCheck, 'not_checked');
      assert.equal(unsureBody.garment.receipt_verified_at, null);
      assert.equal(unsureBody.garment.ownership_proof_method, 'none');
      assert.ok(unsureBody.garment.receipt_image_url);
      assert.equal(unsureBody.garment.purchase_store, '성수 편집숍');
      assert.equal(unsureBody.garment.purchase_date, '2026-11');
    } finally {
      globalThis.fetch = origFetch;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGeminiKey;
    }
  });

  it('re-checks active authenticity submissions under lock right before deleting garments during wardrobe regeneration', async () => {
    const user = await registerEmailUser('regen-lock-race@example.com', '락재확인테스터');
    const gIns = await db
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, '경합 보호 코트', 'outer', 'coat', '블랙', '#111111', '/seed/cream-knit.jpg', 'active')`
      )
      .run(user.defaultCloset);
    const garmentId = Number(gIns.lastInsertRowid);

    const origPrepare = db.prepare.bind(db);
    let injected = false;
    let authCheckCount = 0;
    db.prepare = ((sql: string) => {
      if (sql.includes('FROM authenticity_submissions')) {
        authCheckCount += 1;
      }
      const stmt = origPrepare(sql);
      if (!injected && /profile_configs/i.test(sql) && /INSERT|UPDATE/i.test(sql)) {
        return {
          ...stmt,
          async run(...params: unknown[]) {
            const res = await stmt.run(...params);
            injected = true;
            await origPrepare(
              `INSERT INTO authenticity_submissions (
                submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode,
                turnaround_tier, payment_method, period_ym, status
              ) VALUES (?, ?, ?, ?, 'legitgrails', 'sandbox', 'standard', 'sandbox_preview', '2026-12', 'submitted')`
            ).run(`auth_lock_race_${Date.now()}`, user.id, garmentId, user.defaultCloset);
            return res;
          },
        };
      }
      return stmt;
    }) as typeof db.prepare;

    let res: Response;
    try {
      res = await fetch(`${baseUrl}/api/auth/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ height_cm: 182, regenerate_wardrobe: true, expectedMemberId: user.id }),
      });
    } finally {
      db.prepare = origPrepare;
    }

    assert.equal(res.status, 409);
    const body = (await res.json()) as { code?: string };
    assert.equal(body.code, 'AUTHENTICITY_CHECK_IN_PROGRESS');
    assert.equal(injected, true);
    assert.ok(authCheckCount >= 2, `Expected re-check before delete, got ${authCheckCount}`);
    const survivingGarment = await db.prepare('SELECT id FROM garments WHERE id = ?').get(garmentId);
    assert.ok(survivingGarment);
    const userAfter = (await db
      .prepare('SELECT height_cm FROM users WHERE id = ?')
      .get(user.id)) as { height_cm?: number | null };
    assert.notEqual(Number(userAfter?.height_cm), 182);
  });

  it('sends LOWER(col) LIKE ? ESCAPE SQL and escapes %, _, and backslash in GET /api/garments?q=', async () => {
    // Seed directly in DB because the 12 earlier tests fill register-email's 12/10min IP limit.
    const [{ assignUserRole }, { ensureUserPersonalAndWishlistClosets }, { hashSessionToken }] =
      await Promise.all([
        import('../../server/rbac.js'),
        import('../../server/closetService.js'),
        import('../../server/sessionTokenStore.js'),
      ]);
    const nowIso = new Date().toISOString();
    const userIns = await db
      .prepare(
        `INSERT INTO users (
          username, email, password_hash, display_name, role, default_closet,
          closet_name, verification_token, verification_code, verified_at, verification_hash,
          gender, height_cm, weight_kg, body_shape, profile_completed, auth_provider,
          verify_last_sent_at, verify_send_count, verify_fail_count
        ) VALUES (?, ?, ?, ?, 'member', ?, ?, NULL, NULL, ?, ?, 'male', 175, 68, 'standard_balanced', 1, 'email', ?, 1, 0)`
      )
      .run(
        'garment_search_like',
        'garment-search-like@example.com',
        dbMod.hashPassword('Password123!'),
        '검색테스터',
        'closet_garment_search_like',
        '검색테스터의 옷장',
        nowIso,
        dbMod.computeVerificationHash('garment_search_like', 'garment-search-like@example.com', nowIso),
        nowIso
      );
    const userId = Number(userIns.lastInsertRowid);
    await assignUserRole(db, userId, 'member');
    const userRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    await ensureUserPersonalAndWishlistClosets(db, userRow);
    const token = crypto.randomBytes(32).toString('hex');
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashSessionToken(token), userId, new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
    const user = { token, defaultCloset: 'closet_garment_search_like' };
    const createdCos = await createGarment(user.token, user.defaultCloset, 'Wool Coat', {
      brand: 'COS',
      color_name: '네이비',
    });
    const createdPct = await createGarment(user.token, user.defaultCloset, '100% Cotton Tee', {
      brand: 'BASIC',
      category: 'top',
      subcategory: 'tee',
    });
    const createdThousand = await createGarment(user.token, user.defaultCloset, '1000 Cotton Tee', {
      brand: 'BASIC',
      category: 'top',
      subcategory: 'tee',
    });
    const createdUnder = await createGarment(user.token, user.defaultCloset, 'A_B Shirt', {
      brand: 'BASIC',
      category: 'top',
      subcategory: 'shirt',
    });
    const createdAxB = await createGarment(user.token, user.defaultCloset, 'AxB Shirt', {
      brand: 'BASIC',
      category: 'top',
      subcategory: 'shirt',
    });
    const createdKo = await createGarment(user.token, user.defaultCloset, '차콜 울 블레이저', {
      brand: 'LEMAIRE',
    });
    for (const r of [createdCos, createdPct, createdThousand, createdUnder, createdAxB, createdKo]) {
      assert.equal(r.status, 201);
    }

    const captured: Array<{ sql: string; params: unknown[] }> = [];
    const origPrepare = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      const stmt = origPrepare(sql);
      if (!sql.includes('FROM garments g')) return stmt;
      return {
        ...stmt,
        async all(...params: unknown[]) {
          captured.push({ sql, params });
          return stmt.all(...params);
        },
      };
    }) as typeof db.prepare;

    const search = async (q: string) => {
      captured.length = 0;
      const res = await fetch(
        `${baseUrl}/api/garments?closet=${encodeURIComponent(user.defaultCloset)}&q=${encodeURIComponent(q)}`,
        { headers: { Authorization: `Bearer ${user.token}` } }
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as { garments: Array<{ name: string; brand: string }> };
      assert.equal(captured.length, 1);
      const [{ sql, params }] = captured;
      for (const col of ['g.name', 'g.brand', 'g.color_name', 'g.notes']) {
        assert.ok(
          sql.includes(`LOWER(${col}) LIKE ? ESCAPE '\\'`),
          `Expected LOWER(${col}) LIKE ? ESCAPE '\\' in SQL: ${sql}`
        );
      }
      return { names: body.garments.map((g) => g.name), likeParams: params.slice(-4) };
    };

    try {
      const lowerBrand = await search('cos');
      assert.deepEqual(lowerBrand.likeParams, ['%cos%', '%cos%', '%cos%', '%cos%']);
      assert.deepEqual(lowerBrand.names, ['Wool Coat']);

      const upperBrand = await search('COS');
      assert.deepEqual(upperBrand.likeParams, ['%cos%', '%cos%', '%cos%', '%cos%']);
      assert.deepEqual(upperBrand.names, ['Wool Coat']);

      const pct = await search('100%');
      assert.deepEqual(pct.likeParams, ['%100\\%%', '%100\\%%', '%100\\%%', '%100\\%%']);
      assert.deepEqual(pct.names, ['100% Cotton Tee']);

      const underscore = await search('A_B');
      assert.deepEqual(underscore.likeParams, ['%a\\_b%', '%a\\_b%', '%a\\_b%', '%a\\_b%']);
      assert.deepEqual(underscore.names, ['A_B Shirt']);

      const backslash = await search('a\\b');
      assert.deepEqual(backslash.likeParams, ['%a\\\\b%', '%a\\\\b%', '%a\\\\b%', '%a\\\\b%']);
      assert.deepEqual(backslash.names, []);

      const korean = await search('블레이저');
      assert.deepEqual(korean.likeParams, ['%블레이저%', '%블레이저%', '%블레이저%', '%블레이저%']);
      assert.deepEqual(korean.names, ['차콜 울 블레이저']);
    } finally {
      db.prepare = origPrepare;
    }
  });
});
