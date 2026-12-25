// API table-driven tests for calendar route validation & ownership faults (items 1-3).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-calendar-faults-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-calendar-faults.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface DbLike {
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
    run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
  };
}

interface MemberCtx {
  id: number;
  token: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

const db = dbMod.default as unknown as DbLike;

describe('Calendar route ownership & validation faults', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let owner!: MemberCtx;
  let other!: MemberCtx;
  let ownGarmentId = 0;
  let ownExtraGarmentId = 0;
  let ownWishlistGarmentId = 0;
  let otherGarmentId = 0;
  let otherWishlistGarmentId = 0;
  let deletedGarmentId = 0;
  let validOutfitId = 0;
  const otherGarmentName = '타인 비밀 자켓 9981';
  const otherWishlistName = '타인 위시 코트 9982';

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
    const password = 'CalendarFaultUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as {
      id: number;
      defaultCloset: string;
      wishlistClosetKey: string;
    };
    return {
      id: Number(user.id),
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
      wishlistClosetKey: user.wishlistClosetKey,
    };
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    name: string
  ): Promise<number> {
    const res = await api('POST', '/garments', token, {
      closet_owner: closetOwner,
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

  async function insertOutfit(closetOwner: string, title: string, itemIds: number[]): Promise<number> {
    const ins = await db
      .prepare('INSERT INTO outfits (closet_owner, title, item_ids, wear_count) VALUES (?, ?, ?, 0)')
      .run(closetOwner, title, JSON.stringify(itemIds));
    return Number(ins.lastInsertRowid);
  }

  async function createCalendarLog(
    overrides: Record<string, unknown> = {}
  ): Promise<number> {
    const res = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: '2026-11-10',
      item_ids: [ownGarmentId],
      status: 'planned',
      note: '기준 일정',
      temp_c: 10,
      ...overrides,
    });
    assert.equal(res.status, 201);
    return Number(res.json.id);
  }

  async function getWearLogRow(id: number): Promise<Record<string, unknown> | undefined> {
    return db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
  }

  function assertLeaksNoForeignData(payload: Record<string, unknown>, label: string): void {
    const serialized = JSON.stringify(payload);
    for (const secret of [
      otherGarmentName,
      otherWishlistName,
      other.defaultCloset,
      other.wishlistClosetKey,
      String(otherGarmentId),
      String(otherWishlistGarmentId),
    ]) {
      assert.equal(serialized.includes(secret), false, `${label} leaked foreign token: ${secret}`);
    }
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

    owner = await createMember('calfault_owner');
    other = await createMember('calfault_other');

    ownGarmentId = await createGarment(owner.token, owner.defaultCloset, '내 코트');
    ownExtraGarmentId = await createGarment(owner.token, owner.defaultCloset, '내 니트');
    ownWishlistGarmentId = await createGarment(
      owner.token,
      owner.wishlistClosetKey,
      '내 위시 재킷'
    );
    otherGarmentId = await createGarment(other.token, other.defaultCloset, otherGarmentName);
    otherWishlistGarmentId = await createGarment(
      other.token,
      other.wishlistClosetKey,
      otherWishlistName
    );
    deletedGarmentId = await createGarment(owner.token, owner.defaultCloset, '삭제될 코트');
    await db.prepare('DELETE FROM garments WHERE id = ?').run(deletedGarmentId);
    validOutfitId = await insertOutfit(owner.defaultCloset, '정상 코디', [ownGarmentId]);
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1) refuses foreign and wishlist garment ids on POST and PATCH without leaking foreign data, while dropping stale deleted ids', async () => {
    const cases: Array<{
      label: string;
      method: 'POST' | 'PATCH';
      status: 'worn' | 'planned';
      itemIds: number[];
      expectedStatus: number;
      expectedCode?: string;
      expectedSavedIds?: number[];
      checkNoForeignLeak?: boolean;
    }> = [
      {
        label: 'POST own + foreign garment',
        method: 'POST',
        status: 'worn',
        itemIds: [ownGarmentId, otherGarmentId],
        expectedStatus: 403,
        checkNoForeignLeak: true,
      },
      {
        label: 'POST own + other user wishlist garment',
        method: 'POST',
        status: 'worn',
        itemIds: [ownGarmentId, otherWishlistGarmentId],
        expectedStatus: 403,
        checkNoForeignLeak: true,
      },
      {
        label: 'POST own + own wishlist garment',
        method: 'POST',
        status: 'worn',
        itemIds: [ownGarmentId, ownWishlistGarmentId],
        expectedStatus: 400,
        expectedCode: 'WISHLIST',
      },
      {
        label: 'POST foreign + own wishlist prioritizes 403',
        method: 'POST',
        status: 'worn',
        itemIds: [ownGarmentId, ownWishlistGarmentId, otherGarmentId],
        expectedStatus: 403,
        checkNoForeignLeak: true,
      },
      {
        label: 'POST own + deleted garment drops stale id',
        method: 'POST',
        status: 'worn',
        itemIds: [ownGarmentId, deletedGarmentId],
        expectedStatus: 201,
        expectedSavedIds: [ownGarmentId],
      },
      {
        label: 'PATCH worn own + foreign garment',
        method: 'PATCH',
        status: 'worn',
        itemIds: [ownGarmentId, otherGarmentId],
        expectedStatus: 403,
        checkNoForeignLeak: true,
      },
      {
        label: 'PATCH planned own + foreign garment',
        method: 'PATCH',
        status: 'planned',
        itemIds: [ownGarmentId, otherGarmentId],
        expectedStatus: 403,
        checkNoForeignLeak: true,
      },
      {
        label: 'PATCH planned own + other user wishlist garment',
        method: 'PATCH',
        status: 'planned',
        itemIds: [ownGarmentId, otherWishlistGarmentId],
        expectedStatus: 403,
        checkNoForeignLeak: true,
      },
      {
        label: 'PATCH worn own + own wishlist garment',
        method: 'PATCH',
        status: 'worn',
        itemIds: [ownGarmentId, ownWishlistGarmentId],
        expectedStatus: 400,
        expectedCode: 'WISHLIST',
      },
      {
        label: 'PATCH planned own + own wishlist garment',
        method: 'PATCH',
        status: 'planned',
        itemIds: [ownGarmentId, ownWishlistGarmentId],
        expectedStatus: 400,
        expectedCode: 'WISHLIST',
      },
      {
        label: 'PATCH planned own + deleted garment drops stale id',
        method: 'PATCH',
        status: 'planned',
        itemIds: [ownExtraGarmentId, deletedGarmentId],
        expectedStatus: 200,
        expectedSavedIds: [ownExtraGarmentId],
      },
    ];

    for (const tc of cases) {
      if (tc.method === 'POST') {
        const res = await api('POST', '/calendar', owner.token, {
          closet_owner: owner.defaultCloset,
          worn_date: '2026-11-12',
          item_ids: tc.itemIds,
          status: tc.status,
          note: tc.label,
        });
        assert.equal(res.status, tc.expectedStatus, tc.label);
        if (tc.expectedCode) assert.equal(res.json.code, tc.expectedCode, tc.label);
        if (tc.checkNoForeignLeak) assertLeaksNoForeignData(res.json, tc.label);
        if (tc.expectedSavedIds) {
          const row = await getWearLogRow(Number(res.json.id));
          assert.ok(row, tc.label);
          assert.deepEqual(JSON.parse(String(row.item_ids)), tc.expectedSavedIds, tc.label);
        }
      } else {
        const logId = await createCalendarLog({ status: tc.status });
        const before = await getWearLogRow(logId);
        const res = await api('PATCH', `/calendar/${logId}`, owner.token, {
          item_ids: tc.itemIds,
          status: tc.status,
        });
        assert.equal(res.status, tc.expectedStatus, tc.label);
        if (tc.expectedCode) assert.equal(res.json.code, tc.expectedCode, tc.label);
        if (tc.checkNoForeignLeak) assertLeaksNoForeignData(res.json, tc.label);
        const afterRow = await getWearLogRow(logId);
        assert.ok(afterRow, tc.label);
        if (tc.expectedSavedIds) {
          assert.deepEqual(JSON.parse(String(afterRow.item_ids)), tc.expectedSavedIds, tc.label);
        } else {
          assert.equal(afterRow.item_ids, before?.item_ids, `${tc.label} must not mutate item_ids`);
        }
      }
    }
  });

  it('2) checks outfit and garments on PATCH to planned just like worn', async () => {
    const emptyDeletedOutfitId = await insertOutfit(owner.defaultCloset, '삭제된 옷 코디', [
      deletedGarmentId,
    ]);
    const partialDeletedOutfitId = await insertOutfit(owner.defaultCloset, '일부 삭제 코디', [
      ownGarmentId,
      deletedGarmentId,
    ]);
    const foreignGarmentOutfitId = await insertOutfit(owner.defaultCloset, '타인 옷 포함 코디', [
      ownGarmentId,
      otherGarmentId,
    ]);
    const wishlistGarmentOutfitId = await insertOutfit(owner.defaultCloset, '위시 옷 포함 코디', [
      ownGarmentId,
      ownWishlistGarmentId,
    ]);

    const cases: Array<{
      label: string;
      patch: Record<string, unknown>;
      expectedStatus: number;
      expectedCode?: string;
      expectedSavedIds?: number[];
      checkNoForeignLeak?: boolean;
    }> = [
      {
        label: 'planned outfit with all deleted garments rejected',
        patch: { status: 'planned', outfit_id: emptyDeletedOutfitId, item_ids: [] },
        expectedStatus: 400,
      },
      {
        label: 'planned outfit with one deleted garment stores remaining id',
        patch: { status: 'planned', outfit_id: partialDeletedOutfitId, item_ids: [] },
        expectedStatus: 200,
        expectedSavedIds: [ownGarmentId],
      },
      {
        label: 'planned outfit with foreign garment refused with 403',
        patch: { status: 'planned', outfit_id: foreignGarmentOutfitId, item_ids: [] },
        expectedStatus: 403,
        checkNoForeignLeak: true,
      },
      {
        label: 'planned outfit with own wishlist garment refused with 400 WISHLIST',
        patch: { status: 'planned', outfit_id: wishlistGarmentOutfitId, item_ids: [] },
        expectedStatus: 400,
        expectedCode: 'WISHLIST',
      },
      {
        label: 'planned explicit deleted-only item_ids rejected',
        patch: { status: 'planned', item_ids: [deletedGarmentId] },
        expectedStatus: 400,
      },
      {
        label: 'planned empty item_ids without outfit allowed',
        patch: { status: 'planned', outfit_id: null, item_ids: [] },
        expectedStatus: 200,
        expectedSavedIds: [],
      },
    ];

    for (const tc of cases) {
      const logId = await createCalendarLog({ status: 'planned', item_ids: [ownGarmentId] });
      const res = await api('PATCH', `/calendar/${logId}`, owner.token, tc.patch);
      assert.equal(res.status, tc.expectedStatus, tc.label);
      if (tc.expectedCode) assert.equal(res.json.code, tc.expectedCode, tc.label);
      if (tc.checkNoForeignLeak) assertLeaksNoForeignData(res.json, tc.label);
      if (tc.expectedSavedIds) {
        const row = await getWearLogRow(logId);
        assert.ok(row, tc.label);
        assert.deepEqual(JSON.parse(String(row.item_ids)), tc.expectedSavedIds, tc.label);
      }
    }
  });

  it('3) rejects unknown/wrong-type status, non-array PATCH item_ids, invalid outfit_id, bad DELETE expect, and stores boolean temp_c as null', async () => {
    const statusCases: Array<{ label: string; value: unknown }> = [
      { label: 'unknown string', value: 'done' },
      { label: 'empty string', value: '' },
      { label: 'null', value: null },
      { label: 'number', value: 1 },
      { label: 'boolean', value: true },
      { label: 'array', value: ['worn'] },
      { label: 'object', value: { name: 'worn' } },
    ];
    const baseLogId = await createCalendarLog({ status: 'planned', temp_c: 12 });
    for (const tc of statusCases) {
      const postRes = await api('POST', '/calendar', owner.token, {
        closet_owner: owner.defaultCloset,
        worn_date: '2026-11-15',
        item_ids: [ownGarmentId],
        status: tc.value,
      });
      assert.equal(postRes.status, 400, `POST status ${tc.label}`);

      const patchRes = await api('PATCH', `/calendar/${baseLogId}`, owner.token, {
        status: tc.value,
      });
      assert.equal(patchRes.status, 400, `PATCH status ${tc.label}`);
    }

    const tempCases: Array<{ label: string; value: unknown; expected: number | null }> = [
      { label: 'true -> null', value: true, expected: null },
      { label: 'false -> null', value: false, expected: null },
      { label: 'empty string -> null', value: '', expected: null },
      { label: 'whitespace -> null', value: '   ', expected: null },
      { label: 'array -> null', value: [5], expected: null },
      { label: 'text -> null', value: 'warm', expected: null },
      { label: 'zero kept', value: 0, expected: 0 },
      { label: 'zero string kept', value: '0', expected: 0 },
      { label: 'negative int kept', value: -3, expected: -3 },
    ];
    for (const tc of tempCases) {
      const postRes = await api('POST', '/calendar', owner.token, {
        closet_owner: owner.defaultCloset,
        worn_date: '2026-11-16',
        item_ids: [ownGarmentId],
        status: 'worn',
        temp_c: tc.value,
      });
      assert.equal(postRes.status, 201, `POST temp_c ${tc.label}`);
      const postRow = await getWearLogRow(Number(postRes.json.id));
      assert.equal(postRow?.temp_c ?? null, tc.expected, `POST temp_c ${tc.label}`);

      const patchLogId = await createCalendarLog({ temp_c: 14 });
      const patchRes = await api('PATCH', `/calendar/${patchLogId}`, owner.token, {
        temp_c: tc.value,
      });
      assert.equal(patchRes.status, 200, `PATCH temp_c ${tc.label}`);
      const patchRow = await getWearLogRow(patchLogId);
      assert.equal(patchRow?.temp_c ?? null, tc.expected, `PATCH temp_c ${tc.label}`);
    }

    const itemIdsCases: Array<{ label: string; value: unknown }> = [
      { label: 'null', value: null },
      { label: 'string', value: String(ownGarmentId) },
      { label: 'number', value: ownGarmentId },
      { label: 'boolean', value: true },
      { label: 'object', value: { 0: ownGarmentId } },
    ];
    for (const tc of itemIdsCases) {
      const res = await api('PATCH', `/calendar/${baseLogId}`, owner.token, {
        item_ids: tc.value,
      });
      assert.equal(res.status, 400, `PATCH item_ids ${tc.label}`);
    }

    const outfitIdCases: Array<{ label: string; value: unknown; expectedStatus: number }> = [
      { label: 'true -> 400', value: true, expectedStatus: 400 },
      { label: 'false -> 400', value: false, expectedStatus: 400 },
      { label: 'zero -> 400', value: 0, expectedStatus: 400 },
      { label: 'negative -> 400', value: -1, expectedStatus: 400 },
      { label: 'fraction -> 400', value: 1.5, expectedStatus: 400 },
      { label: 'text -> 400', value: 'abc', expectedStatus: 400 },
      { label: 'array -> 400', value: [validOutfitId], expectedStatus: 400 },
      { label: 'object -> 400', value: { id: validOutfitId }, expectedStatus: 400 },
    ];
    for (const tc of outfitIdCases) {
      const postRes = await api('POST', '/calendar', owner.token, {
        closet_owner: owner.defaultCloset,
        worn_date: '2026-11-17',
        outfit_id: tc.value,
        item_ids: [ownGarmentId],
        status: 'planned',
      });
      assert.equal(postRes.status, tc.expectedStatus, `POST outfit_id ${tc.label}`);

      const patchRes = await api('PATCH', `/calendar/${baseLogId}`, owner.token, {
        outfit_id: tc.value,
      });
      assert.equal(patchRes.status, tc.expectedStatus, `PATCH outfit_id ${tc.label}`);
    }

    const deleteCases: Array<{
      label: string;
      body: unknown;
      expectedStatus: number;
      expectedError?: string;
      shouldDelete: boolean;
    }> = [
      { label: 'expect null refused', body: { expect: null }, expectedStatus: 400, shouldDelete: false },
      { label: 'expect string refused', body: { expect: 'bad' }, expectedStatus: 400, shouldDelete: false },
      { label: 'expect number refused', body: { expect: 1 }, expectedStatus: 400, shouldDelete: false },
      { label: 'expect boolean refused', body: { expect: false }, expectedStatus: 400, shouldDelete: false },
      { label: 'expect array refused', body: { expect: [] }, expectedStatus: 400, shouldDelete: false },
      {
        label: 'mismatched expect object returns 409',
        body: {
          expect: {
            worn_date: '2026-11-10',
            status: 'planned',
            item_ids: [ownExtraGarmentId],
            outfit_id: null,
            note: '다른 메모',
            weather_summary: '',
            temp_c: 10,
          },
        },
        expectedStatus: 409,
        expectedError: 'LOG_CHANGED',
        shouldDelete: false,
      },
      { label: 'empty body object without expect deletes', body: {}, expectedStatus: 200, shouldDelete: true },
      { label: 'missing body without expect deletes', body: undefined, expectedStatus: 200, shouldDelete: true },
    ];
    for (const tc of deleteCases) {
      const logId = await createCalendarLog({ note: '삭제 검사', temp_c: 10 });
      const res = await api('DELETE', `/calendar/${logId}`, owner.token, tc.body);
      assert.equal(res.status, tc.expectedStatus, tc.label);
      if (tc.expectedError) assert.equal(res.json.error, tc.expectedError, tc.label);
      const afterRow = await getWearLogRow(logId);
      assert.equal(Boolean(afterRow), !tc.shouldDelete, tc.label);
    }
  });
});
