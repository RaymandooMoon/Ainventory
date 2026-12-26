import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-calendar-range-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-calendar-range.db');
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

interface MemberCtx {
  username: string;
  token: string;
  defaultCloset: string;
  garmentId: number;
  ip: string;
}

interface CalendarLogDto {
  id: number;
  closet_owner: string;
  worn_date: string;
  status: string;
  item_ids: number[];
  items: Array<{ id: number; name?: string }>;
  note: string;
}

interface DbLike {
  prepare: (sql: string) => {
    run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
  };
}

const db = dbMod.default as unknown as DbLike;

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

describe('GET /api/calendar pagination metadata and date range', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let memberA!: MemberCtx;
  let memberB!: MemberCtx;
  let memberC!: MemberCtx;

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown,
    ip = '203.0.113.1'
  ) {
    const headers: Record<string, string> = { 'X-Forwarded-For': ip };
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

  async function createMember(username: string, ip: string): Promise<MemberCtx> {
    const password = 'RangeUser123!';
    const created = await api(
      'POST',
      '/admin/users',
      adminToken,
      { username, password, displayName: username, role: 'member' },
      '203.0.113.1'
    );
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password }, ip);
    assert.equal(login.status, 200);
    const token = String(login.json.token || '');
    const user = login.json.user as { defaultCloset: string };
    const garmentRes = await api(
      'POST',
      '/garments',
      token,
      {
        closet_owner: user.defaultCloset,
        name: `${username} top`,
        category: 'top',
        subcategory: 'shirt',
        color_name: '화이트',
        color_hex: '#F2F1EC',
        fabric: 'cotton',
      },
      ip
    );
    assert.equal(garmentRes.status, 201);
    return {
      username,
      token,
      defaultCloset: user.defaultCloset,
      garmentId: Number((garmentRes.json.garment as { id: number }).id),
      ip,
    };
  }

  async function insertWearLog(
    closetOwner: string,
    wornDate: string,
    garmentId: number,
    note: string
  ) {
    await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, weather_summary, temp_c, note, status)
         VALUES (?, ?, NULL, ?, '', NULL, ?, 'worn')`
      )
      .run(closetOwner, wornDate, JSON.stringify([garmentId]), note);
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', true);
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const adminLogin = await api(
      'POST',
      '/auth/login',
      undefined,
      { username: 'admin', password: 'admin' },
      '203.0.113.1'
    );
    assert.equal(adminLogin.status, 200);
    adminToken = String(adminLogin.json.token || '');

    memberA = await createMember('cal_range_a', '203.0.113.2');
    memberB = await createMember('cal_range_b', '203.0.113.3');
    memberC = await createMember('cal_range_c', '203.0.113.4');

    // Member A: 120 newer rows (2026-08-01..2026-11-28) + 10 older rows (2026-06-01..2026-06-10)
    for (let i = 0; i < 120; i += 1) {
      await insertWearLog(
        memberA.defaultCloset,
        addDaysIso('2026-08-01', i),
        memberA.garmentId,
        `recent-${i}`
      );
    }
    for (let i = 0; i < 10; i += 1) {
      await insertWearLog(
        memberA.defaultCloset,
        addDaysIso('2026-06-01', i),
        memberA.garmentId,
        `older-${i}`
      );
    }

    // Member B: 1 row inside member A's older month to confirm closet isolation
    await insertWearLog(memberB.defaultCloset, '2026-06-05', memberB.garmentId, 'member-b-row');

    // Member C: exactly 120 rows (boundary check for truncated = false)
    for (let i = 0; i < 120; i += 1) {
      await insertWearLog(
        memberC.defaultCloset,
        addDaysIso('2026-04-01', i),
        memberC.garmentId,
        `exact-${i}`
      );
    }
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('keeps the 120-row default response and reports truncated + oldestDate', async () => {
    const resA = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(memberA.defaultCloset)}`,
      memberA.token,
      undefined,
      memberA.ip
    );
    assert.equal(resA.status, 200);
    const logsA = resA.json.logs as CalendarLogDto[];
    assert.equal(logsA.length, 120);
    assert.equal(resA.json.truncated, true);
    assert.equal(resA.json.totalCount, 130);
    assert.equal(resA.json.oldestDate, '2026-08-01');
    assert.equal(logsA[0].worn_date, addDaysIso('2026-08-01', 119));
    assert.equal(logsA[0].status, 'worn');
    assert.deepEqual(logsA[0].item_ids, [memberA.garmentId]);
    assert.equal(logsA[0].items.length, 1);
    assert.equal(logsA[0].items[0].id, memberA.garmentId);
    assert.equal(
      logsA.some((row) => row.worn_date.startsWith('2026-06-')),
      false
    );

    const resC = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(memberC.defaultCloset)}`,
      memberC.token,
      undefined,
      memberC.ip
    );
    assert.equal(resC.status, 200);
    assert.equal((resC.json.logs as CalendarLogDto[]).length, 120);
    assert.equal(resC.json.truncated, false);
    assert.equal(resC.json.totalCount, 120);
    assert.equal(resC.json.oldestDate, '2026-04-01');

    const resB = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(memberB.defaultCloset)}`,
      memberB.token,
      undefined,
      memberB.ip
    );
    assert.equal(resB.status, 200);
    assert.equal(resB.json.totalCount, 1);
  });

  it('returns older-month logs in range with the same format and isolation', async () => {
    const res = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(memberA.defaultCloset)}&from=2026-06-01&to=2026-06-30`,
      memberA.token,
      undefined,
      memberA.ip
    );
    assert.equal(res.status, 200);
    const logs = res.json.logs as CalendarLogDto[];
    assert.equal(logs.length, 10);
    assert.equal(res.json.truncated, false);
    assert.equal(res.json.totalCount, 130);
    assert.equal(res.json.oldestDate, '2026-06-01');
    assert.equal(logs[0].worn_date, '2026-06-10');
    assert.equal(logs[9].worn_date, '2026-06-01');
    assert.equal(
      logs.every((row) => row.closet_owner === memberA.defaultCloset),
      true
    );
    assert.equal(logs[0].status, 'worn');
    assert.deepEqual(logs[0].item_ids, [memberA.garmentId]);
    assert.equal(logs[0].items[0]?.id, memberA.garmentId);
  });

  it('refuses reading a foreign closet with a date range', async () => {
    const res = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(memberA.defaultCloset)}&from=2026-06-01&to=2026-06-30`,
      memberB.token,
      undefined,
      memberB.ip
    );
    assert.equal(res.status, 403);
  });

  it('rejects invalid, partial, reversed, or overly wide date ranges with 400 ko/en messages', async () => {
    const badQueries = [
      'from=2026-06-01',
      'to=2026-06-30',
      'from=2026-02-30&to=2026-03-01',
      'from=2026-6-1&to=2026-06-30',
      'from=2026-06-30&to=2026-06-01',
      'from=2026-01-01&to=2026-03-04',
    ];
    for (const qs of badQueries) {
      const res = await api(
        'GET',
        `/calendar?closet=${encodeURIComponent(memberA.defaultCloset)}&${qs}`,
        memberA.token,
        undefined,
        memberA.ip
      );
      assert.equal(res.status, 400, `expected 400 for ${qs}`);
      assert.equal(typeof res.json.error, 'string', `missing ko error for ${qs}`);
      assert.equal(typeof res.json.errorEn, 'string', `missing en error for ${qs}`);
      assert.ok((res.json.error as string).length > 0);
      assert.ok((res.json.errorEn as string).length > 0);
    }

    // Exact 62-day inclusive span (Jan 31 + Feb 28 + Mar 3 = 62) succeeds
    const okSpan = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(memberA.defaultCloset)}&from=2026-01-01&to=2026-03-03`,
      memberA.token,
      undefined,
      memberA.ip
    );
    assert.equal(okSpan.status, 200);
    assert.equal(okSpan.json.truncated, false);
    assert.equal(okSpan.json.totalCount, 130);
    assert.equal(okSpan.json.oldestDate, null);
    assert.deepEqual(okSpan.json.logs, []);
  });

  it('caps range queries at 500 rows and sets truncated to true when more exist', async () => {
    for (let i = 0; i < 505; i += 1) {
      const dateStr = addDaysIso('2025-01-01', i % 10);
      await insertWearLog(memberA.defaultCloset, dateStr, memberA.garmentId, `bulk-${i}`);
    }
    const res = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(memberA.defaultCloset)}&from=2025-01-01&to=2025-01-31`,
      memberA.token,
      undefined,
      memberA.ip
    );
    assert.equal(res.status, 200);
    const logs = res.json.logs as CalendarLogDto[];
    assert.equal(logs.length, 500);
    assert.equal(res.json.truncated, true);
    assert.equal(res.json.totalCount, 635);
    assert.equal(res.json.oldestDate, logs[logs.length - 1].worn_date);
  });
});
