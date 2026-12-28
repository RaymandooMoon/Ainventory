// API tests blocking inactive (donated, sold, archived) garments from new calendar wears.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-calendar-inactive-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-calendar-inactive.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const EXPECTED_ERROR_KO =
  '기부하거나 정리한 옷은 새 착용으로 기록할 수 없어요. 지금 옷장에 있는 옷을 골라 주세요.';
const EXPECTED_ERROR_EN =
  'Clothes you donated, sold or archived cannot be logged as a new wear. Choose pieces that are in your closet now.';

interface PreparedLike {
  get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
  all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
  run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
}

interface DbLike {
  prepare: (sql: string) => PreparedLike;
}

interface MemberCtx {
  id: number;
  token: string;
  defaultCloset: string;
}

const db = dbMod.default as unknown as DbLike;

describe('Calendar inactive garment guards', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let owner!: MemberCtx;
  let activeGarmentId = 0;
  let donatedGarmentId = 0;
  let soldGarmentId = 0;
  let archivedGarmentId = 0;
  let donatedOnlyOutfitId = 0;
  let mixedOutfitId = 0;

  // UTC today stays within [UTC-12 today, UTC+14 today], so it is always treated as today and never as future.
  const todayStr = new Date().toISOString().slice(0, 10);
  // Three days before UTC now is always strictly before UTC-12 today.
  const pastDateStr = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const lastWeekStr = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  }

  async function createMember(username: string): Promise<MemberCtx> {
    const password = 'CalendarInactiveUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as { id: number; defaultCloset: string };
    return {
      id: Number(user.id),
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
    };
  }

  async function createGarment(name: string): Promise<number> {
    const res = await api('POST', '/garments', owner.token, {
      closet_owner: owner.defaultCloset,
      name,
      category: 'outer',
      subcategory: 'coat',
      color_name: '차콜',
      color_hex: '#2F3136',
      image_data: TINY_PNG_DATA_URL,
    });
    assert.equal(res.status, 201, name);
    return Number((res.json.garment as { id: number }).id);
  }

  async function setGarmentStatus(
    id: number,
    status: 'active' | 'donated' | 'sold' | 'archived'
  ): Promise<void> {
    const res = await api('PATCH', `/garments/${id}`, owner.token, { status });
    assert.equal(res.status, 200, `set status=${status} for garment ${id}`);
  }

  async function insertOutfit(title: string, itemIds: number[]): Promise<number> {
    const ins = await db
      .prepare('INSERT INTO outfits (closet_owner, title, item_ids, wear_count) VALUES (?, ?, ?, 0)')
      .run(owner.defaultCloset, title, JSON.stringify(itemIds));
    return Number(ins.lastInsertRowid);
  }

  async function getWearLogRow(id: number): Promise<Record<string, unknown> | undefined> {
    return db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
  }

  async function getGarmentWearCount(id: number): Promise<number> {
    const row = await db.prepare('SELECT wear_count FROM garments WHERE id = ?').get(id);
    assert.ok(row, `garment ${id} should exist`);
    return Number(row.wear_count || 0);
  }

  async function countWearLogs(): Promise<number> {
    const row = await db
      .prepare('SELECT COUNT(*) AS cnt FROM wear_logs WHERE closet_owner = ?')
      .get(owner.defaultCloset);
    return Number(row?.cnt || 0);
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const adminLogin = await api('POST', '/auth/login', undefined, {
      username: 'admin',
      password: 'admin',
    });
    assert.equal(adminLogin.status, 200);
    adminToken = String(adminLogin.json.token || '');

    owner = await createMember('calinactive_owner');
    activeGarmentId = await createGarment('활성 코트');
    donatedGarmentId = await createGarment('기부한 니트');
    soldGarmentId = await createGarment('판매한 자켓');
    archivedGarmentId = await createGarment('정리한 셔츠');

    donatedOnlyOutfitId = await insertOutfit('기부 옷 코디', [donatedGarmentId]);
    mixedOutfitId = await insertOutfit('혼합 코디', [donatedGarmentId, activeGarmentId]);

    await setGarmentStatus(donatedGarmentId, 'donated');
    await setGarmentStatus(soldGarmentId, 'sold');
    await setGarmentStatus(archivedGarmentId, 'archived');
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1) rejects a donated-only outfit on today with 400 GARMENT_INACTIVE without creating a log or bumping wear_count', async () => {
    const logsBefore = await countWearLogs();
    const wearBefore = await getGarmentWearCount(donatedGarmentId);

    const res = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: todayStr,
      outfit_id: donatedOnlyOutfitId,
      status: 'worn',
    });

    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'GARMENT_INACTIVE');
    assert.equal(res.json.error, EXPECTED_ERROR_KO);
    assert.equal(res.json.errorEn, EXPECTED_ERROR_EN);
    assert.equal(await countWearLogs(), logsBefore);
    assert.equal(await getGarmentWearCount(donatedGarmentId), wearBefore);

    for (const [label, inactiveId] of [
      ['sold', soldGarmentId],
      ['archived', archivedGarmentId],
    ] as const) {
      const itemWearBefore = await getGarmentWearCount(inactiveId);
      const itemRes = await api('POST', '/calendar', owner.token, {
        closet_owner: owner.defaultCloset,
        worn_date: todayStr,
        item_ids: [inactiveId],
        status: 'worn',
      });
      assert.equal(itemRes.status, 400, label);
      assert.equal(itemRes.json.code, 'GARMENT_INACTIVE', label);
      assert.equal(await getGarmentWearCount(inactiveId), itemWearBefore, label);
    }
    assert.equal(await countWearLogs(), logsBefore);
  });

  it('2) saves only active garments from a mixed outfit on today and returns skipped_inactive_ids', async () => {
    const activeWearBefore = await getGarmentWearCount(activeGarmentId);
    const donatedWearBefore = await getGarmentWearCount(donatedGarmentId);

    const res = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: todayStr,
      outfit_id: mixedOutfitId,
      status: 'worn',
    });

    assert.equal(res.status, 201);
    assert.deepEqual(res.json.skipped_inactive_ids, [donatedGarmentId]);
    const row = await getWearLogRow(Number(res.json.id));
    assert.ok(row);
    assert.deepEqual(JSON.parse(String(row.item_ids)), [activeGarmentId]);
    assert.equal(await getGarmentWearCount(activeGarmentId), activeWearBefore + 1);
    assert.equal(await getGarmentWearCount(donatedGarmentId), donatedWearBefore);
  });

  it('3) allows logging a donated garment on a past date', async () => {
    const donatedWearBefore = await getGarmentWearCount(donatedGarmentId);

    const res = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: pastDateStr,
      outfit_id: donatedOnlyOutfitId,
      status: 'worn',
      note: '기부 전 착용',
    });

    assert.equal(res.status, 201);
    assert.equal(res.json.skipped_inactive_ids, undefined);
    const row = await getWearLogRow(Number(res.json.id));
    assert.ok(row);
    assert.deepEqual(JSON.parse(String(row.item_ids)), [donatedGarmentId]);
    assert.equal(await getGarmentWearCount(donatedGarmentId), donatedWearBefore + 1);
  });

  it('4) lets an existing entry keep a garment donated afterwards for note edits, unchanged worn entries, and past plans marked worn', async () => {
    const laterDonatedId = await createGarment('나중에 기부할 코트');
    const createdPlan = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: todayStr,
      item_ids: [laterDonatedId],
      status: 'planned',
      note: '초기 메모',
    });
    assert.equal(createdPlan.status, 201);
    const planLogId = Number(createdPlan.json.id);

    const wornTodayDonatedId = await createGarment('오늘 착용 후 기부할 코트');
    const createdWorn = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: todayStr,
      item_ids: [wornTodayDonatedId],
      status: 'worn',
      note: '기존 착용',
    });
    assert.equal(createdWorn.status, 201);
    const wornLogId = Number(createdWorn.json.id);

    const pastPlanDonatedId = await createGarment('과거 예정 후 기부할 셔츠');
    const createdPastPlan = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: pastDateStr,
      item_ids: [pastPlanDonatedId],
      status: 'planned',
      note: '과거 예정',
    });
    assert.equal(createdPastPlan.status, 201);
    const pastPlanLogId = Number(createdPastPlan.json.id);

    await setGarmentStatus(laterDonatedId, 'donated');
    await setGarmentStatus(wornTodayDonatedId, 'donated');
    await setGarmentStatus(pastPlanDonatedId, 'donated');

    const noteRes = await api('PATCH', `/calendar/${planLogId}`, owner.token, {
      note: '기부 후 메모 수정',
    });
    assert.equal(noteRes.status, 200);
    const afterNote = await getWearLogRow(planLogId);
    assert.ok(afterNote);
    assert.equal(afterNote.note, '기부 후 메모 수정');
    assert.equal(afterNote.status, 'planned');
    assert.deepEqual(JSON.parse(String(afterNote.item_ids)), [laterDonatedId]);

    const wornNoteRes = await api('PATCH', `/calendar/${wornLogId}`, owner.token, {
      note: '기부 후 착용 메모 수정',
    });
    assert.equal(wornNoteRes.status, 200);
    const afterWornNote = await getWearLogRow(wornLogId);
    assert.ok(afterWornNote);
    assert.equal(afterWornNote.note, '기부 후 착용 메모 수정');
    assert.deepEqual(JSON.parse(String(afterWornNote.item_ids)), [wornTodayDonatedId]);

    const wornRes = await api('PATCH', `/calendar/${wornLogId}`, owner.token, {
      status: 'worn',
    });
    assert.equal(wornRes.status, 200);
    const afterWorn = await getWearLogRow(wornLogId);
    assert.ok(afterWorn);
    assert.equal(afterWorn.status, 'worn');
    assert.deepEqual(JSON.parse(String(afterWorn.item_ids)), [wornTodayDonatedId]);

    const pastPlanWornRes = await api('PATCH', `/calendar/${pastPlanLogId}`, owner.token, {
      status: 'worn',
    });
    assert.equal(pastPlanWornRes.status, 200);
    const afterPastPlanWorn = await getWearLogRow(pastPlanLogId);
    assert.ok(afterPastPlanWorn);
    assert.equal(afterPastPlanWorn.status, 'worn');
    assert.deepEqual(JSON.parse(String(afterPastPlanWorn.item_ids)), [pastPlanDonatedId]);
  });

  it('5) blocks PATCH from adding a donated garment to an entry dated today', async () => {
    const created = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: todayStr,
      item_ids: [activeGarmentId],
      status: 'planned',
      note: '오늘 일정',
    });
    assert.equal(created.status, 201);
    const logId = Number(created.json.id);
    const donatedWearBefore = await getGarmentWearCount(donatedGarmentId);

    const replaceRes = await api('PATCH', `/calendar/${logId}`, owner.token, {
      item_ids: [donatedGarmentId],
    });
    assert.equal(replaceRes.status, 400);
    assert.equal(replaceRes.json.code, 'GARMENT_INACTIVE');
    assert.equal(replaceRes.json.error, EXPECTED_ERROR_KO);
    assert.equal(replaceRes.json.errorEn, EXPECTED_ERROR_EN);
    const afterReplace = await getWearLogRow(logId);
    assert.ok(afterReplace);
    assert.deepEqual(JSON.parse(String(afterReplace.item_ids)), [activeGarmentId]);

    const addRes = await api('PATCH', `/calendar/${logId}`, owner.token, {
      item_ids: [activeGarmentId, donatedGarmentId],
    });
    assert.equal(addRes.status, 200);
    assert.deepEqual(addRes.json.skipped_inactive_ids, [donatedGarmentId]);
    const afterAdd = await getWearLogRow(logId);
    assert.ok(afterAdd);
    assert.deepEqual(JSON.parse(String(afterAdd.item_ids)), [activeGarmentId]);
    assert.equal(await getGarmentWearCount(donatedGarmentId), donatedWearBefore);
  });

  it('6) skips a since-donated garment when marking a mixed plan dated today as worn', async () => {
    const sinceDonatedId = await createGarment('예정 후 기부할 니트');
    const created = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: todayStr,
      item_ids: [activeGarmentId, sinceDonatedId],
      status: 'planned',
      note: '오늘 예정 혼합',
    });
    assert.equal(created.status, 201);
    const logId = Number(created.json.id);

    await setGarmentStatus(sinceDonatedId, 'donated');
    const activeWearBefore = await getGarmentWearCount(activeGarmentId);
    const donatedWearBefore = await getGarmentWearCount(sinceDonatedId);

    const res = await api('PATCH', `/calendar/${logId}`, owner.token, {
      status: 'worn',
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'worn');
    assert.deepEqual(res.json.skipped_inactive_ids, [sinceDonatedId]);
    const row = await getWearLogRow(logId);
    assert.ok(row);
    assert.equal(row.status, 'worn');
    assert.deepEqual(JSON.parse(String(row.item_ids)), [activeGarmentId]);
    assert.equal(await getGarmentWearCount(activeGarmentId), activeWearBefore + 1);
    assert.equal(await getGarmentWearCount(sinceDonatedId), donatedWearBefore);
  });

  it('7) rejects marking a donated-only plan dated today as worn and leaves it planned', async () => {
    const sinceDonatedOnlyId = await createGarment('단독 예정 후 기부할 자켓');
    const created = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: todayStr,
      item_ids: [sinceDonatedOnlyId],
      status: 'planned',
      note: '오늘 예정 단독',
    });
    assert.equal(created.status, 201);
    const logId = Number(created.json.id);

    await setGarmentStatus(sinceDonatedOnlyId, 'donated');
    const donatedWearBefore = await getGarmentWearCount(sinceDonatedOnlyId);

    const res = await api('PATCH', `/calendar/${logId}`, owner.token, {
      status: 'worn',
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'GARMENT_INACTIVE');
    assert.equal(res.json.error, EXPECTED_ERROR_KO);
    assert.equal(res.json.errorEn, EXPECTED_ERROR_EN);
    const row = await getWearLogRow(logId);
    assert.ok(row);
    assert.equal(row.status, 'planned');
    assert.deepEqual(JSON.parse(String(row.item_ids)), [sinceDonatedOnlyId]);
    assert.equal(await getGarmentWearCount(sinceDonatedOnlyId), donatedWearBefore);
  });

  it('8) checks all garments when moving a worn entry from last week to today', async () => {
    const lastWeekDonatedOnlyId = await createGarment('지난주 단독 기부 코트');
    const createdSolo = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: lastWeekStr,
      item_ids: [lastWeekDonatedOnlyId],
      status: 'worn',
      note: '지난주 단독 착용',
    });
    assert.equal(createdSolo.status, 201);
    const soloLogId = Number(createdSolo.json.id);
    await setGarmentStatus(lastWeekDonatedOnlyId, 'donated');
    const soloWearBefore = await getGarmentWearCount(lastWeekDonatedOnlyId);

    const soloRes = await api('PATCH', `/calendar/${soloLogId}`, owner.token, {
      worn_date: todayStr,
    });
    assert.equal(soloRes.status, 400);
    assert.equal(soloRes.json.code, 'GARMENT_INACTIVE');
    assert.equal(soloRes.json.error, EXPECTED_ERROR_KO);
    assert.equal(soloRes.json.errorEn, EXPECTED_ERROR_EN);
    const soloAfter = await getWearLogRow(soloLogId);
    assert.ok(soloAfter);
    assert.equal(soloAfter.worn_date, lastWeekStr);
    assert.deepEqual(JSON.parse(String(soloAfter.item_ids)), [lastWeekDonatedOnlyId]);
    assert.equal(await getGarmentWearCount(lastWeekDonatedOnlyId), soloWearBefore);

    const lastWeekMixedDonatedId = await createGarment('지난주 혼합 기부 셔츠');
    const createdMixed = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: lastWeekStr,
      item_ids: [activeGarmentId, lastWeekMixedDonatedId],
      status: 'worn',
      note: '지난주 혼합 착용',
    });
    assert.equal(createdMixed.status, 201);
    const mixedLogId = Number(createdMixed.json.id);
    await setGarmentStatus(lastWeekMixedDonatedId, 'donated');
    const activeWearBefore = await getGarmentWearCount(activeGarmentId);
    const mixedDonatedWearBefore = await getGarmentWearCount(lastWeekMixedDonatedId);

    const mixedRes = await api('PATCH', `/calendar/${mixedLogId}`, owner.token, {
      worn_date: todayStr,
    });
    assert.equal(mixedRes.status, 200);
    assert.deepEqual(mixedRes.json.skipped_inactive_ids, [lastWeekMixedDonatedId]);
    const mixedAfter = await getWearLogRow(mixedLogId);
    assert.ok(mixedAfter);
    assert.equal(mixedAfter.worn_date, todayStr);
    assert.deepEqual(JSON.parse(String(mixedAfter.item_ids)), [activeGarmentId]);
    assert.equal(await getGarmentWearCount(activeGarmentId), activeWearBefore);
    assert.equal(await getGarmentWearCount(lastWeekMixedDonatedId), mixedDonatedWearBefore - 1);
  });

  it('9) re-validates ownership and existence inside POST /calendar when a garment vanishes or moves before the write lock', async () => {
    const garmentLookupSql = 'SELECT id, closet_owner, status FROM garments WHERE id IN';

    async function withInterceptedLockedRead<T>(
      transform: (rows: Array<Record<string, unknown>>) => Array<Record<string, unknown>>,
      fn: () => Promise<T>
    ): Promise<{ result: T; lookups: number }> {
      const origPrepare = db.prepare.bind(db);
      let lookups = 0;
      db.prepare = (sql: string): PreparedLike => {
        const stmt = origPrepare(sql);
        if (!sql.includes(garmentLookupSql)) return stmt;
        return {
          ...stmt,
          all: async (...params: unknown[]) => {
            lookups += 1;
            const rows = await stmt.all(...params);
            // Lookup 1 is the check before the transaction; 2 (closet rights) and 3 (locked re-read) see the change.
            return lookups >= 2 ? transform(rows) : rows;
          },
        };
      };
      try {
        const result = await fn();
        return { result, lookups };
      } finally {
        db.prepare = origPrepare;
      }
    }

    const vanishingId = await createGarment('저장 직전 삭제될 코트');
    const logsBefore = await countWearLogs();

    const todayVanished = await withInterceptedLockedRead(
      () => [],
      () =>
        api('POST', '/calendar', owner.token, {
          closet_owner: owner.defaultCloset,
          worn_date: todayStr,
          item_ids: [vanishingId],
          status: 'worn',
        })
    );
    assert.equal(todayVanished.lookups, 3);
    assert.equal(todayVanished.result.status, 400);
    assert.equal(await countWearLogs(), logsBefore);

    const pastVanished = await withInterceptedLockedRead(
      () => [],
      () =>
        api('POST', '/calendar', owner.token, {
          closet_owner: owner.defaultCloset,
          worn_date: pastDateStr,
          item_ids: [vanishingId],
          status: 'worn',
        })
    );
    assert.equal(pastVanished.lookups, 3);
    assert.equal(pastVanished.result.status, 400);
    assert.equal(await countWearLogs(), logsBefore);

    const mixedVanished = await withInterceptedLockedRead(
      (rows) => rows.filter((row) => Number(row.id) !== vanishingId),
      () =>
        api('POST', '/calendar', owner.token, {
          closet_owner: owner.defaultCloset,
          worn_date: todayStr,
          item_ids: [activeGarmentId, vanishingId],
          status: 'worn',
        })
    );
    assert.equal(mixedVanished.lookups, 3);
    assert.equal(mixedVanished.result.status, 201);
    const mixedRow = await getWearLogRow(Number(mixedVanished.result.json.id));
    assert.ok(mixedRow);
    assert.deepEqual(JSON.parse(String(mixedRow.item_ids)), [activeGarmentId]);

    const logsBeforeMove = await countWearLogs();
    const movedForeign = await withInterceptedLockedRead(
      (rows) => rows.map((row) => ({ ...row, closet_owner: 'user_other_moved' })),
      () =>
        api('POST', '/calendar', owner.token, {
          closet_owner: owner.defaultCloset,
          worn_date: pastDateStr,
          item_ids: [vanishingId],
          status: 'worn',
        })
    );
    assert.equal(movedForeign.lookups, 3);
    // The same answer as for a garment that vanished.
    assert.equal(movedForeign.result.status, pastVanished.result.status);
    assert.deepEqual(movedForeign.result.json, pastVanished.result.json);
    assert.equal(await countWearLogs(), logsBeforeMove);

    const deletedLaterId = await createGarment('기록 후 삭제될 니트');
    const createdWithLaterDelete = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: todayStr,
      item_ids: [deletedLaterId],
      status: 'worn',
      note: '삭제 전 메모',
    });
    assert.equal(createdWithLaterDelete.status, 201);
    const existingLogId = Number(createdWithLaterDelete.json.id);
    await db.prepare('DELETE FROM garments WHERE id = ?').run(deletedLaterId);

    const noteEditRes = await api('PATCH', `/calendar/${existingLogId}`, owner.token, {
      note: '삭제 후 메모 수정',
    });
    assert.equal(noteEditRes.status, 200);
    const afterNoteEdit = await getWearLogRow(existingLogId);
    assert.ok(afterNoteEdit);
    assert.equal(afterNoteEdit.note, '삭제 후 메모 수정');
    assert.deepEqual(JSON.parse(String(afterNoteEdit.item_ids)), [deletedLaterId]);
  });
});
