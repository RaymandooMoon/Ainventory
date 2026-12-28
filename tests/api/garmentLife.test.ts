// API tests for per-garment wash & repair history ("이 옷의 시작과 끝")
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-garment-life-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-garment-life.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  dbAdapterMod,
  lifeServiceMod,
  closetServiceMod,
  calendarStatsMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/garmentLifeEventService.js'),
  import('../../server/closetService.js'),
  import('../../server/calendarStatsService.js'),
]);

interface MemberCtx {
  id: number;
  username: string;
  token: string;
  defaultCloset: string;
  garmentId: number;
}

interface LifeEventDto {
  id: string;
  garmentId: number;
  kind: 'wash' | 'repair';
  eventDate: string;
  method: string;
  note?: string;
  cost?: number | null;
  mine?: boolean;
  canDelete?: boolean;
  createdAt: string | null;
}

interface LifeResponseDto {
  garmentId: number;
  events: LifeEventDto[];
  wear: {
    days: number;
    logs: number;
    firstDate: string | null;
    lastDate: string | null;
  };
  lastWashedDate: string | null;
}

interface DbLike {
  exec: (sql: string) => Promise<void>;
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
    all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
    run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
  };
  transaction: <T>(fn: () => Promise<T>) => Promise<T>;
}

const db = dbMod.default as unknown as DbLike;
const DAY_MS = 86_400_000;

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

describe('Garment life events API (/api/garments/:id/life)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let memberA!: MemberCtx;
  let memberB!: MemberCtx;
  let sampleGarmentId = 0;
  let siteDemoToken = '';
  let currentLifeToday = '2027-01-25';

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ) {
    const headers: Record<string, string> = { ...(extraHeaders || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, headers: res.headers, json };
  }

  async function createGarmentFor(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ): Promise<number> {
    const res = await api('POST', '/garments', token, {
      closet_owner: closetOwner,
      name,
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
      fabric: 'cotton',
      ...extra,
    });
    assert.equal(res.status, 201);
    return Number((res.json.garment as { id: number }).id);
  }

  async function createMember(username: string): Promise<MemberCtx> {
    const password = 'LifeUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const token = String(login.json.token || '');
    const user = login.json.user as { id: number; defaultCloset: string };
    const garmentId = await createGarmentFor(token, user.defaultCloset, `${username} 셔츠`);
    return {
      id: Number(user.id),
      username,
      token,
      defaultCloset: user.defaultCloset,
      garmentId,
    };
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter({ getGarmentLifeToday: () => currentLifeToday }));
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

    memberA = await createMember('life_member_a');
    memberB = await createMember('life_member_b');

    const siteDemo = await api('POST', '/auth/site-demo', undefined, { embed: true });
    assert.equal(siteDemo.status, 200);
    siteDemoToken = String(siteDemo.json.token || '');

    const sampleRes = await api('GET', '/garments?closet=sample', siteDemoToken);
    assert.equal(sampleRes.status, 200);
    const sampleGarments = sampleRes.json.garments as Array<{ id: number }>;
    assert.ok(sampleGarments.length > 0);
    sampleGarmentId = Number(sampleGarments[0].id);
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates, lists (with lastWashedDate), and deletes wash/repair events scoped to the garment', async () => {
    const seoulToday = lifeServiceMod.getSeoulTodayIso();
    const earlierDate = addDaysIso(seoulToday, -10);
    const laterDate = addDaysIso(seoulToday, -2);

    const washRes = await api('POST', `/garments/${memberA.garmentId}/life`, memberA.token, {
      kind: 'wash',
      eventDate: earlierDate,
      method: 'dry_clean',
      note: '  드라이\n클리닝\u0007 맡김  ',
      cost: 12000,
    });
    assert.equal(washRes.status, 201);
    const washEvent = washRes.json.event as LifeEventDto;
    assert.equal(washEvent.garmentId, memberA.garmentId);
    assert.equal(washEvent.kind, 'wash');
    assert.equal(washEvent.eventDate, earlierDate);
    assert.equal(washEvent.method, 'dry_clean');
    assert.equal(washEvent.note, '드라이 클리닝 맡김');
    assert.equal(washEvent.cost, 12000);

    const repairRes = await api('POST', `/garments/${memberA.garmentId}/life`, memberA.token, {
      kind: 'repair',
      eventDate: laterDate,
      note: '소매 단추 교체',
      cost: 0,
    });
    assert.equal(repairRes.status, 201);
    const repairEvent = repairRes.json.event as LifeEventDto;
    assert.equal(repairEvent.method, '');
    assert.equal(repairEvent.cost, 0);

    await db
      .prepare(
        `INSERT INTO laundry_basket_items (closet_owner, garment_id, in_basket, last_washed_date)
         VALUES (?, ?, 0, ?)`
      )
      .run(memberA.defaultCloset, memberA.garmentId, earlierDate);

    const listed = await api('GET', `/garments/${memberA.garmentId}/life`, memberA.token);
    assert.equal(listed.status, 200);
    assert.match(String(listed.headers.get('cache-control') || ''), /no-store/i);
    const body = listed.json as unknown as LifeResponseDto;
    assert.equal(body.garmentId, memberA.garmentId);
    assert.equal(body.lastWashedDate, earlierDate);
    assert.deepEqual(
      body.events.map((e) => e.id),
      [repairEvent.id, washEvent.id]
    );

    // Deleting an event through a different garment ID fails with 404 and leaves the row intact.
    const otherGarmentA = await createGarmentFor(memberA.token, memberA.defaultCloset, 'A 다른 셔츠');
    const wrongGarmentDel = await api(
      'DELETE',
      `/garments/${otherGarmentA}/life/${washEvent.id}`,
      memberA.token
    );
    assert.equal(wrongGarmentDel.status, 404);

    const delRes = await api(
      'DELETE',
      `/garments/${memberA.garmentId}/life/${washEvent.id}`,
      memberA.token
    );
    assert.equal(delRes.status, 200);
    assert.equal(
      (await api('DELETE', `/garments/${memberA.garmentId}/life/${washEvent.id}`, memberA.token)).status,
      404
    );
    assert.equal((await api('GET', '/garments/999999/life', memberA.token)).status, 404);

    const afterDel = (await api('GET', `/garments/${memberA.garmentId}/life`, memberA.token))
      .json as unknown as LifeResponseDto;
    assert.deepEqual(
      afterDel.events.map((e) => e.id),
      [repairEvent.id]
    );
  });

  it('isolates closets across members and blocks writes from sample and site_demo accounts', async () => {
    const seoulToday = lifeServiceMod.getSeoulTodayIso();
    const created = await api('POST', `/garments/${memberA.garmentId}/life`, memberA.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'home',
      note: '개인 세탁',
    });
    assert.equal(created.status, 201);
    const eventId = (created.json.event as LifeEventDto).id;

    // Another member cannot read or write memberA's garment life history.
    assert.equal((await api('GET', `/garments/${memberA.garmentId}/life`, memberB.token)).status, 404);
    assert.equal(
      (
        await api('POST', `/garments/${memberA.garmentId}/life`, memberB.token, {
          kind: 'wash',
          eventDate: seoulToday,
          method: 'home',
        })
      ).status,
      404
    );
    assert.equal(
      (await api('DELETE', `/garments/${memberA.garmentId}/life/${eventId}`, memberB.token)).status,
      404
    );

    // Sample guest can read sample garment life but gets 401 on write.
    const guestRead = await api('GET', `/garments/${sampleGarmentId}/life`, undefined, undefined, {
      'X-Demo-Mode': 'sample',
    });
    assert.equal(guestRead.status, 200);
    assert.equal((guestRead.json as unknown as LifeResponseDto).lastWashedDate, null);
    assert.equal(
      (
        await api(
          'POST',
          `/garments/${sampleGarmentId}/life`,
          undefined,
          { kind: 'wash', eventDate: seoulToday, method: 'home' },
          { 'X-Demo-Mode': 'sample' }
        )
      ).status,
      401
    );

    // site_demo can read sample garment life but gets 403 on write.
    assert.equal((await api('GET', `/garments/${sampleGarmentId}/life`, siteDemoToken)).status, 200);
    assert.equal(
      (
        await api('POST', `/garments/${sampleGarmentId}/life`, siteDemoToken, {
          kind: 'wash',
          eventDate: seoulToday,
          method: 'home',
        })
      ).status,
      403
    );
    assert.equal(
      (
        await api('DELETE', `/garments/${sampleGarmentId}/life/${eventId}`, siteDemoToken)
      ).status,
      403
    );

    // Regular member also cannot write to the shared sample closet.
    assert.equal(
      (
        await api('POST', `/garments/${sampleGarmentId}/life`, memberA.token, {
          kind: 'wash',
          eventDate: seoulToday,
          method: 'home',
        })
      ).status,
      403
    );
  });

  it('refuses future dates, invalid dates, bad kind/method, oversized notes, and invalid costs', async () => {
    const seoulToday = currentLifeToday;
    const tomorrow = addDaysIso(seoulToday, 1);
    const twoDaysAhead = addDaysIso(seoulToday, 2);

    // Seoul today + 1 day tolerance for other time zones is accepted.
    const tolerance = lifeServiceMod.normalizeLifeEvent(
      { kind: 'wash', eventDate: tomorrow, method: 'hand' },
      { today: seoulToday }
    );
    assert.equal(tolerance.ok, true);

    const invalidCases: Array<Record<string, unknown>> = [
      { kind: 'wash', eventDate: twoDaysAhead, method: 'home' },
      { kind: 'wash', eventDate: '2026-02-30', method: 'home' },
      { kind: 'wash', eventDate: '24-12-2026', method: 'home' },
      { kind: 'donate', eventDate: seoulToday },
      { kind: 'wash', eventDate: seoulToday, method: 'bleach' },
      { kind: 'repair', eventDate: seoulToday, method: 'dry_clean' },
      { kind: 'wash', eventDate: seoulToday, note: '가'.repeat(201) },
      { kind: 'wash', eventDate: seoulToday, cost: -1 },
      { kind: 'wash', eventDate: seoulToday, cost: 100_000_001 },
      { kind: 'wash', eventDate: seoulToday, cost: 12.5 },
      { kind: 'wash', eventDate: seoulToday, cost: '5000' },
    ];
    for (const payload of invalidCases) {
      const res = await api('POST', `/garments/${memberA.garmentId}/life`, memberA.token, payload);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }
  });

  it('handles idempotent double POST with X-Idempotency-Key and enforces 500-event limit', async () => {
    const member = await createMember('life_idemp_limit');
    const seoulToday = lifeServiceMod.getSeoulTodayIso();
    const key = 'life-wash-double-0001';

    const first = await api(
      'POST',
      `/garments/${member.garmentId}/life`,
      member.token,
      { kind: 'wash', eventDate: seoulToday, method: 'home', note: '중복 방지 확인' },
      { 'X-Idempotency-Key': key }
    );
    const second = await api(
      'POST',
      `/garments/${member.garmentId}/life`,
      member.token,
      { kind: 'wash', eventDate: seoulToday, method: 'home', note: '중복 방지 확인' },
      { 'X-Idempotency-Key': key }
    );
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.headers.get('x-idempotent-replay'), 'true');
    assert.equal((second.json.event as LifeEventDto).id, (first.json.event as LifeEventDto).id);

    const listed = (await api('GET', `/garments/${member.garmentId}/life`, member.token))
      .json as unknown as LifeResponseDto;
    assert.equal(listed.events.length, 1);

    // Fill remaining 499 rows directly, then verify the 501st POST returns 409 LIFE_EVENT_LIMIT.
    await db.transaction(async () => {
      for (let i = 0; i < 499; i += 1) {
        await db
          .prepare(
            `INSERT INTO garment_life_events (
               id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id, created_at
             ) VALUES (?, ?, ?, 'wash', ?, 'home', '', NULL, ?, ?)`
          )
          .run(
            `bulk-${member.garmentId}-${i}`,
            member.garmentId,
            member.defaultCloset,
            seoulToday,
            member.id,
            new Date().toISOString()
          );
      }
    });
    const overLimit = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
      kind: 'repair',
      eventDate: seoulToday,
      note: '501번째 기록',
    });
    assert.equal(overLimit.status, 409);
    assert.equal(overLimit.json.code, 'LIFE_EVENT_LIMIT');
  });

  it('survives garment edit, is deleted with the garment even with FK off, and keeps PostgreSQL parity', async () => {
    const member = await createMember('life_garment_del');
    const seoulToday = lifeServiceMod.getSeoulTodayIso();

    const created = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
      kind: 'repair',
      eventDate: seoulToday,
      note: '밑단 수선',
      cost: 8000,
    });
    assert.equal(created.status, 201);
    const eventId = (created.json.event as LifeEventDto).id;

    // Editing the garment preserves life events.
    const edited = await api('PATCH', `/garments/${member.garmentId}`, member.token, {
      name: '수선한 셔츠',
      memo: '수정 테스트',
    });
    assert.equal(edited.status, 200);
    const afterEdit = (await api('GET', `/garments/${member.garmentId}/life`, member.token))
      .json as unknown as LifeResponseDto;
    assert.equal(afterEdit.events.length, 1);
    assert.equal(afterEdit.events[0].id, eventId);

    // Deleting the garment removes events even when SQLite foreign keys are disabled.
    await db.exec('PRAGMA foreign_keys = OFF;');
    try {
      const deleted = await api('DELETE', `/garments/${member.garmentId}`, member.token);
      assert.equal(deleted.status, 200);
    } finally {
      await db.exec('PRAGMA foreign_keys = ON;');
    }
    const left = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM garment_life_events WHERE garment_id = ?')
      .get(member.garmentId)) as { cnt: number };
    assert.equal(Number(left.cnt), 0);

    const insertSql = 'INSERT INTO garment_life_events (id, garment_id) VALUES ($1, $2)';
    assert.equal(dbAdapterMod.appendReturningIdIfNeeded(insertSql), insertSql);
  });

  it('includes privacy-stripped garmentLifeEvents in account export and deletes them with the account', async () => {
    const member = await createMember('life_account_del');
    const seoulToday = lifeServiceMod.getSeoulTodayIso();

    const created = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'hand',
      note: '손세탁',
      cost: 3000,
    });
    assert.equal(created.status, 201);
    const eventId = (created.json.event as LifeEventDto).id;

    // Account export includes the owner's privacy-stripped events and excludes other members' events.
    const exportRes = await api('GET', '/account/export', member.token);
    assert.equal(exportRes.status, 200);
    const backup = exportRes.json.backup as { garmentLifeEvents?: Array<Record<string, unknown>> };
    assert.ok(Array.isArray(backup.garmentLifeEvents));
    assert.equal(backup.garmentLifeEvents?.length, 1);
    const exportedEvent = backup.garmentLifeEvents?.[0] || {};
    assert.equal(exportedEvent.id, eventId);
    assert.equal(exportedEvent.garmentId, member.garmentId);
    assert.equal(exportedEvent.note, '손세탁');
    assert.equal('created_by_user_id' in exportedEvent, false);
    assert.equal('createdByUserId' in exportedEvent, false);

    const otherExport = await api('GET', '/account/export', memberB.token);
    assert.equal(otherExport.status, 200);
    const otherBackup = otherExport.json.backup as {
      garmentLifeEvents?: Array<Record<string, unknown>>;
    };
    assert.equal(
      (otherBackup.garmentLifeEvents || []).some((e) => e.id === eventId),
      false
    );

    // Ensure memberB keeps its own event after member is deleted.
    const bEventRes = await api('POST', `/garments/${memberB.garmentId}/life`, memberB.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'home',
    });
    assert.equal(bEventRes.status, 201);
    const bEventId = (bEventRes.json.event as LifeEventDto).id;

    const delRes = await api('DELETE', '/auth/account', member.token, {
      confirmPermanentDelete: true, expectedMemberId: member.id,
    });
    assert.equal(delRes.status, 200);

    const goneCount = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM garment_life_events WHERE id = ? OR closet_owner = ?')
      .get(eventId, member.defaultCloset)) as { cnt: number };
    assert.equal(Number(goneCount.cnt), 0);

    const bStillThere = await db
      .prepare('SELECT id FROM garment_life_events WHERE id = ?')
      .get(bEventId);
    assert.ok(bStillThere);
  });

  it('counts wear days once per distinct worn_date including empty-item_ids outfit fallback', async () => {
    const member = await createMember('life_wear_days');
    const otherGarmentId = await createGarmentFor(
      member.token,
      member.defaultCloset,
      '다른 상의'
    );
    const outfitRes = await api('POST', '/outfits', member.token, {
      closet_owner: member.defaultCloset,
      title: '테스트 코디',
      item_ids: [member.garmentId],
    });
    assert.equal(outfitRes.status, 201);
    const outfitId = Number(outfitRes.json.id);

    const seoulToday = lifeServiceMod.getSeoulTodayIso();
    const d1 = addDaysIso(seoulToday, -12);
    const d2 = addDaysIso(seoulToday, -5);
    const d3 = addDaysIso(seoulToday, -3);
    const dPlanned = addDaysIso(seoulToday, 3);
    const dOtherItem = addDaysIso(seoulToday, -1);

    const insertWearLog = db.prepare(
      `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, status)
       VALUES (?, ?, ?, ?, ?)`
    );
    // Same day logged twice directly -> must count once.
    await insertWearLog.run(member.defaultCloset, d1, null, JSON.stringify([member.garmentId]), 'worn');
    await insertWearLog.run(member.defaultCloset, d1, null, JSON.stringify([member.garmentId]), 'worn');
    // Empty item_ids falling back to outfit containing the garment -> counts as d2.
    await insertWearLog.run(member.defaultCloset, d2, outfitId, '[]', 'worn');
    // Same day via outfit fallback and direct item_ids -> still one distinct day (d3).
    await insertWearLog.run(member.defaultCloset, d3, outfitId, '[]', 'worn');
    await insertWearLog.run(member.defaultCloset, d3, null, JSON.stringify([member.garmentId]), 'worn');
    // Planned wear log -> excluded.
    await insertWearLog.run(member.defaultCloset, dPlanned, outfitId, '[]', 'planned');
    // Non-empty item_ids overriding outfit_id without this garment -> excluded.
    await insertWearLog.run(
      member.defaultCloset,
      dOtherItem,
      outfitId,
      JSON.stringify([otherGarmentId]),
      'worn'
    );

    const lifeRes = await api('GET', `/garments/${member.garmentId}/life`, member.token);
    assert.equal(lifeRes.status, 200);
    const life = lifeRes.json as unknown as LifeResponseDto;
    assert.deepEqual(life.wear, {
      days: 3,
      logs: 5,
      firstDate: d1,
      lastDate: d3,
    });
  });

  it('filters wear_logs in SQL by id pattern and rejects substring id matches', async () => {
    const member = await createMember('life_wear_sql_filter');
    const seoulToday = lifeServiceMod.getSeoulTodayIso();
    const substringId = Number(`${member.garmentId}1`);
    await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, status)
         VALUES (?, ?, NULL, ?, 'worn')`
      )
      .run(member.defaultCloset, seoulToday, JSON.stringify([substringId]));

    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const spyDb = {
      prepare(sql: string) {
        const stmt = db.prepare(sql);
        return {
          get: (...params: unknown[]) => {
            queries.push({ sql, params });
            return stmt.get(...params);
          },
          all: (...params: unknown[]) => {
            queries.push({ sql, params });
            return stmt.all(...params);
          },
          run: (...params: unknown[]) => {
            queries.push({ sql, params });
            return stmt.run(...params);
          },
        };
      },
    };

    const summary = await calendarStatsMod.getGarmentWearSummary(spyDb, member.garmentId);
    assert.deepEqual(summary, {
      days: 0,
      logs: 0,
      firstDate: null,
      lastDate: null,
    });
    assert.ok(queries.length >= 1);
    const logQueries = queries.filter((q) => /FROM wear_logs/i.test(q.sql));
    assert.equal(logQueries.length, 1);
    assert.match(logQueries[0].sql, /LIKE\s+\?/i);
    assert.match(logQueries[0].sql, /outfits/i);
    const idPattern = `%${member.garmentId}%`;
    assert.deepEqual(logQueries[0].params, [idPattern, idPattern, idPattern]);
  });

  it('checks closet access inside the transaction and uses FOR UPDATE on postgres writes', async () => {
    const seenSql: string[] = [];
    let eventReadOrWriteCount = 0;
    const makeMockPgDb = (closetOwner: string) => ({
      dialect: 'postgres',
      async exec() {},
      prepare(sql: string) {
        seenSql.push(sql);
        return {
          async get() {
            if (/FROM garments/i.test(sql)) {
              return { id: 77, closet_owner: closetOwner };
            }
            eventReadOrWriteCount += 1;
            return { cnt: 0 };
          },
          async all() {
            eventReadOrWriteCount += 1;
            return [];
          },
          async run() {
            eventReadOrWriteCount += 1;
            return { changes: 1, lastInsertRowid: 0 };
          },
        };
      },
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        return fn(this);
      },
    });

    const mockDb = makeMockPgDb('moved_to_other_closet');
    const seenOwners: string[] = [];
    const denyMoved = (owner: string) => {
      seenOwners.push(owner);
      return owner === 'original_closet';
    };

    const readDenied = await lifeServiceMod.getGarmentLifeSnapshot(mockDb, {
      garmentId: 77,
      checkAccess: denyMoved,
    });
    assert.equal(readDenied.ok, false);
    if (!readDenied.ok) assert.equal(readDenied.status, 403);

    const createDenied = await lifeServiceMod.createGarmentLifeEvent(mockDb, {
      garmentId: 77,
      event: {
        kind: 'wash',
        eventDate: '2027-01-25',
        method: 'home',
        note: '',
        cost: null,
      },
      today: '2027-01-25',
      checkAccess: denyMoved,
    });
    assert.equal(createDenied.ok, false);
    if (!createDenied.ok) assert.equal(createDenied.status, 403);

    const deleteDenied = await lifeServiceMod.removeGarmentLifeEvent(mockDb, 77, 'evt-1', {
      checkAccess: denyMoved,
    });
    assert.equal(deleteDenied.ok, false);
    if (!deleteDenied.ok) assert.equal(deleteDenied.status, 403);

    assert.deepEqual(seenOwners, [
      'moved_to_other_closet',
      'moved_to_other_closet',
      'moved_to_other_closet',
    ]);
    assert.equal(eventReadOrWriteCount, 0);
    const forShareCount = seenSql.filter((s) =>
      /SELECT id, closet_owner FROM garments WHERE id = \? FOR SHARE/i.test(s)
    ).length;
    const forUpdateCount = seenSql.filter((s) =>
      /SELECT id, closet_owner FROM garments WHERE id = \? FOR UPDATE/i.test(s)
    ).length;
    assert.equal(forShareCount, 1);
    assert.equal(forUpdateCount, 2);
  });

  it('refuses repairs, notes, and costs before GARMENT_REPAIR_OPENS_ON and allows them from that date', async () => {
    const member = await createMember('life_opening_gate');
    assert.equal(lifeServiceMod.GARMENT_REPAIR_OPENS_ON, '2027-01-25');

    try {
      currentLifeToday = '2027-01-24';

      const repairBlocked = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
        kind: 'repair',
        eventDate: '2027-01-24',
        note: '단추 수선',
        cost: 5000,
      });
      assert.equal(repairBlocked.status, 403);
      assert.equal(repairBlocked.json.code, 'NOT_OPEN_YET');

      const washNoteBlocked = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
        kind: 'wash',
        eventDate: '2027-01-24',
        method: 'home',
        note: '세탁 메모',
      });
      assert.equal(washNoteBlocked.status, 403);
      assert.equal(washNoteBlocked.json.code, 'NOT_OPEN_YET');

      const washCostBlocked = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
        kind: 'wash',
        eventDate: '2027-01-24',
        method: 'home',
        cost: 4000,
      });
      assert.equal(washCostBlocked.status, 403);
      assert.equal(washCostBlocked.json.code, 'NOT_OPEN_YET');

      const washZeroCostBlocked = await api(
        'POST',
        `/garments/${member.garmentId}/life`,
        member.token,
        { kind: 'wash', eventDate: '2027-01-24', method: 'home', cost: 0 }
      );
      assert.equal(washZeroCostBlocked.status, 403);
      assert.equal(washZeroCostBlocked.json.code, 'NOT_OPEN_YET');

      const plainWash = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
        kind: 'wash',
        eventDate: '2027-01-24',
        method: 'dry_clean',
        note: '',
      });
      assert.equal(plainWash.status, 201);

      const directRepairBlocked = await lifeServiceMod.createGarmentLifeEvent(db, {
        garmentId: member.garmentId,
        event: {
          kind: 'repair',
          eventDate: '2027-01-24',
          method: '',
          note: '',
          cost: null,
        },
        today: '2027-01-24',
      });
      assert.equal(directRepairBlocked.ok, false);
      if (!directRepairBlocked.ok) {
        assert.equal(directRepairBlocked.status, 403);
        assert.equal(directRepairBlocked.code, 'NOT_OPEN_YET');
      }

      currentLifeToday = '2027-01-25';
      const repairOpen = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
        kind: 'repair',
        eventDate: '2027-01-25',
        note: '소매 수선',
        cost: 9000,
      });
      assert.equal(repairOpen.status, 201);

      const washWithNoteOpen = await api('POST', `/garments/${member.garmentId}/life`, member.token, {
        kind: 'wash',
        eventDate: '2027-01-25',
        method: 'hand',
        note: '찬물 손세탁',
        cost: 3000,
      });
      assert.equal(washWithNoteOpen.status, 201);
    } finally {
      currentLifeToday = '2027-01-25';
    }
  });

  it('clears the note and cost of a member who leaves while the garment stays, and keeps the others', async () => {
    const owner = await createMember('life_leave_owner');
    const guest = await createMember('life_leave_guest');
    const today = lifeServiceMod.getSeoulTodayIso();
    const ownerRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id);
    const guestRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(guest.id);
    const invite = await closetServiceMod.createClosetInvitation(db, ownerRow, {
      closetKey: owner.defaultCloset,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(
      (await closetServiceMod.acceptClosetInvitation(db, invite.rawToken, guestRow)).ok,
      true
    );
    for (const [token, note, cost] of [
      [guest.token, '나간 사람 메모', 3000],
      [owner.token, '남은 사람 메모', 4000],
    ] as const) {
      const res = await api('POST', `/garments/${owner.garmentId}/life`, token, {
        kind: 'wash',
        eventDate: today,
        method: 'home',
        note,
        cost,
      });
      assert.equal(res.status, 201);
    }
    const left = await closetServiceMod.leaveSharedCloset(db, guestRow, owner.defaultCloset, {
      reclaimOwnedItems: false,
    });
    assert.equal(left.ok, true);
    const events = (await api('GET', `/garments/${owner.garmentId}/life`, owner.token)).json
      .events as LifeEventDto[];
    assert.equal(events.length, 2);
    const ownerEv = events.find((e) => e.mine === true);
    const guestEv = events.find((e) => e.mine === false);
    assert.ok(ownerEv);
    assert.ok(guestEv);
    assert.equal(ownerEv.note, '남은 사람 메모');
    assert.equal(ownerEv.cost, 4000);
    assert.equal('note' in guestEv, false);
    assert.equal('cost' in guestEv, false);
    const guestDbRow = (await db
      .prepare('SELECT note, cost FROM garment_life_events WHERE id = ?')
      .get(guestEv.id)) as { note: string; cost: number | null };
    assert.equal(guestDbRow.note, '');
    assert.equal(guestDbRow.cost, null);
  });

  it('scopes notes and costs across export, shared closet split, and account deletion', async () => {
    const owner = await createMember('life_owner_u1');
    const guest = await createMember('life_guest_u2');
    const seoulToday = lifeServiceMod.getSeoulTodayIso();

    const ownerRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id);
    const guestRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(guest.id);
    const invite = await closetServiceMod.createClosetInvitation(db, ownerRow, {
      closetKey: owner.defaultCloset,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(invite.ok, true);
    const accepted = await closetServiceMod.acceptClosetInvitation(db, invite.rawToken, guestRow);
    assert.equal(accepted.ok, true);

    const guestSharedGarmentId = await createGarmentFor(
      guest.token,
      owner.defaultCloset,
      '게스트 공유 셔츠',
      { ownership_scope: 'personal' }
    );

    const eOwnerOnOwn = (
      await api('POST', `/garments/${owner.garmentId}/life`, owner.token, {
        kind: 'wash',
        eventDate: seoulToday,
        method: 'home',
        note: '주인 메모 on 본인옷',
        cost: 4000,
      })
    ).json.event as LifeEventDto;
    const eOwnerOnGuest = (
      await api('POST', `/garments/${guestSharedGarmentId}/life`, owner.token, {
        kind: 'wash',
        eventDate: seoulToday,
        method: 'dry_clean',
        note: '주인 메모 on 게스트옷',
        cost: 5000,
      })
    ).json.event as LifeEventDto;
    const eGuestOnOwner = (
      await api('POST', `/garments/${owner.garmentId}/life`, guest.token, {
        kind: 'wash',
        eventDate: seoulToday,
        method: 'hand',
        note: '게스트 메모 on 주인옷',
        cost: 6000,
      })
    ).json.event as LifeEventDto;
    const eGuestOnOwn = (
      await api('POST', `/garments/${guestSharedGarmentId}/life`, guest.token, {
        kind: 'wash',
        eventDate: seoulToday,
        method: 'other',
        note: '게스트 메모 on 본인옷',
        cost: 7000,
      })
    ).json.event as LifeEventDto;

    // Shared-closet reads return note/cost and mine:true only to the author.
    const ownerLifeBefore = (await api('GET', `/garments/${owner.garmentId}/life`, owner.token))
      .json as unknown as LifeResponseDto;
    const ownerViewOwn = ownerLifeBefore.events.find((e) => e.id === eOwnerOnOwn.id);
    const ownerViewGuest = ownerLifeBefore.events.find((e) => e.id === eGuestOnOwner.id);
    assert.equal(ownerViewOwn?.mine, true);
    assert.equal(ownerViewOwn?.note, '주인 메모 on 본인옷');
    assert.equal(ownerViewOwn?.cost, 4000);
    assert.ok(ownerViewGuest);
    assert.equal(ownerViewGuest.mine, false);
    assert.equal('note' in ownerViewGuest, false);
    assert.equal('cost' in ownerViewGuest, false);

    assert.equal(eOwnerOnOwn.mine, true);
    assert.equal(eGuestOnOwner.mine, true);

    const guestLifeBefore = (await api('GET', `/garments/${owner.garmentId}/life`, guest.token))
      .json as unknown as LifeResponseDto;
    const guestViewOwner = guestLifeBefore.events.find((e) => e.id === eOwnerOnOwn.id);
    const guestViewOwn = guestLifeBefore.events.find((e) => e.id === eGuestOnOwner.id);
    assert.ok(guestViewOwner);
    assert.equal(guestViewOwner.mine, false);
    assert.equal('note' in guestViewOwner, false);
    assert.equal('cost' in guestViewOwner, false);
    assert.equal(guestViewOwn?.mine, true);
    assert.equal(guestViewOwn?.note, '게스트 메모 on 주인옷');
    assert.equal(guestViewOwn?.cost, 6000);

    // Export covers garments in own closets plus events authored elsewhere;
    // note and cost appear only for the exporter's own authored events.
    const ownerExport = (
      (await api('GET', '/account/export', owner.token)).json.backup as {
        garmentLifeEvents: Array<Record<string, unknown>>;
      }
    ).garmentLifeEvents;
    const ownerOwnEntry = ownerExport.find((e) => e.id === eOwnerOnOwn.id);
    const ownerGuestEntry = ownerExport.find((e) => e.id === eGuestOnOwner.id);
    const ownerElsewhereEntry = ownerExport.find((e) => e.id === eOwnerOnGuest.id);
    assert.equal(ownerOwnEntry?.note, '주인 메모 on 본인옷');
    assert.equal(ownerOwnEntry?.cost, 4000);
    assert.ok(ownerGuestEntry);
    assert.equal('note' in ownerGuestEntry, false);
    assert.equal('cost' in ownerGuestEntry, false);
    assert.equal(ownerElsewhereEntry?.note, '주인 메모 on 게스트옷');
    assert.equal(ownerElsewhereEntry?.cost, 5000);

    const guestExport = (
      (await api('GET', '/account/export', guest.token)).json.backup as {
        garmentLifeEvents: Array<Record<string, unknown>>;
      }
    ).garmentLifeEvents;
    const guestElsewhereEntry = guestExport.find((e) => e.id === eGuestOnOwner.id);
    assert.equal(guestElsewhereEntry?.note, '게스트 메모 on 주인옷');
    assert.equal(guestElsewhereEntry?.cost, 6000);
    assert.equal(
      guestExport.some((e) => e.id === eOwnerOnOwn.id),
      false
    );

    // Removing guest reclaims guest's garment to guest's personal closet and converts
    // owner's closet back to personal: non-member authors' notes and costs are cleared.
    const removed = await closetServiceMod.removeClosetMember(
      db,
      ownerRow,
      owner.defaultCloset,
      guest.id
    );
    assert.equal(removed.ok, true);

    const ownerLifeAfter = (await api('GET', `/garments/${owner.garmentId}/life`, owner.token))
      .json as unknown as LifeResponseDto;
    const ownerEventAfter = ownerLifeAfter.events.find((e) => e.id === eOwnerOnOwn.id);
    const guestEventOnOwnerAfter = ownerLifeAfter.events.find((e) => e.id === eGuestOnOwner.id);
    assert.equal(ownerEventAfter?.mine, true);
    assert.equal(ownerEventAfter?.note, '주인 메모 on 본인옷');
    assert.equal(ownerEventAfter?.cost, 4000);
    assert.ok(guestEventOnOwnerAfter);
    assert.equal(guestEventOnOwnerAfter.mine, false);
    assert.equal('note' in guestEventOnOwnerAfter, false);
    assert.equal('cost' in guestEventOnOwnerAfter, false);
    assert.equal(guestEventOnOwnerAfter.method, 'hand');
    const guestOnOwnerDb = (await db
      .prepare('SELECT note, cost FROM garment_life_events WHERE id = ?')
      .get(eGuestOnOwner.id)) as { note: string; cost: number | null };
    assert.equal(guestOnOwnerDb.note, '');
    assert.equal(guestOnOwnerDb.cost, null);

    const guestLifeAfter = (await api('GET', `/garments/${guestSharedGarmentId}/life`, guest.token))
      .json as unknown as LifeResponseDto;
    const guestEventOnOwnAfter = guestLifeAfter.events.find((e) => e.id === eGuestOnOwn.id);
    const ownerEventOnGuestAfter = guestLifeAfter.events.find((e) => e.id === eOwnerOnGuest.id);
    assert.equal(guestEventOnOwnAfter?.mine, true);
    assert.equal(guestEventOnOwnAfter?.note, '게스트 메모 on 본인옷');
    assert.equal(guestEventOnOwnAfter?.cost, 7000);
    assert.ok(ownerEventOnGuestAfter);
    assert.equal(ownerEventOnGuestAfter.mine, false);
    assert.equal('note' in ownerEventOnGuestAfter, false);
    assert.equal('cost' in ownerEventOnGuestAfter, false);
    assert.equal(ownerEventOnGuestAfter.method, 'dry_clean');
    const ownerOnGuestDb = (await db
      .prepare('SELECT note, cost FROM garment_life_events WHERE id = ?')
      .get(eOwnerOnGuest.id)) as { note: string; cost: number | null };
    assert.equal(ownerOnGuestDb.note, '');
    assert.equal(ownerOnGuestDb.cost, null);

    // Account deletion removes every life event the leaving person wrote, even in another closet.
    const stayUser = await createMember('life_stay_owner');
    const leaveUser = await createMember('life_leave_author');
    const stayRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(stayUser.id);
    const leaveRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(leaveUser.id);
    const delInvite = await closetServiceMod.createClosetInvitation(db, stayRow, {
      closetKey: stayUser.defaultCloset,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(delInvite.ok, true);
    const delAccept = await closetServiceMod.acceptClosetInvitation(db, delInvite.rawToken, leaveRow);
    assert.equal(delAccept.ok, true);

    const stayOwnEvent = (
      await api('POST', `/garments/${stayUser.garmentId}/life`, stayUser.token, {
        kind: 'wash',
        eventDate: seoulToday,
        method: 'home',
        note: '남은 사람 본인 기록',
        cost: 2000,
      })
    ).json.event as LifeEventDto;

    const leaverEvent = (
      await api('POST', `/garments/${stayUser.garmentId}/life`, leaveUser.token, {
        kind: 'wash',
        eventDate: seoulToday,
        method: 'dry_clean',
        note: '탈퇴자 개인 메모',
        cost: 12000,
      })
    ).json.event as LifeEventDto;

    const deletedAccount = await api('DELETE', '/auth/account', leaveUser.token, {
      confirmPermanentDelete: true, expectedMemberId: leaveUser.id,
    });
    assert.equal(deletedAccount.status, 200);

    const deletedLeaverRow = await db
      .prepare('SELECT id FROM garment_life_events WHERE id = ?')
      .get(leaverEvent.id);
    assert.equal(deletedLeaverRow, undefined);

    const stayingOwnRow = (await db
      .prepare('SELECT id, note, cost FROM garment_life_events WHERE id = ?')
      .get(stayOwnEvent.id)) as { id: string; note: string; cost: number } | undefined;
    assert.ok(stayingOwnRow);
    assert.equal(stayingOwnRow.note, '남은 사람 본인 기록');
    assert.equal(stayingOwnRow.cost, 2000);
  });

  it('saves laundry basket and completion wash events in one transaction with idempotency, conflict guard, closet filter, and validation', async () => {
    const owner = await createMember('life_basket_owner');
    const other = await createMember('life_basket_other');
    const secondOwnerGarment = await createGarmentFor(
      owner.token,
      owner.defaultCloset,
      '바구니 두번째 셔츠'
    );
    const washDate = currentLifeToday;
    const tomorrow = addDaysIso(currentLifeToday, 1);
    const twoDaysAhead = addDaysIso(currentLifeToday, 2);

    // Invalid completions fail with 400 and leave basket untouched.
    const invalidCompletions: unknown[] = [
      { id: 'bad:id', washDate, garmentIds: [owner.garmentId] },
      { id: 'a'.repeat(65), washDate, garmentIds: [owner.garmentId] },
      { id: 'comp-bad-date', washDate: '2026-02-30', garmentIds: [owner.garmentId] },
      { id: 'comp-future', washDate: twoDaysAhead, garmentIds: [owner.garmentId] },
      {
        id: 'comp-too-many',
        washDate,
        garmentIds: Array.from({ length: 201 }, (_, i) => i + 1),
      },
    ];
    for (const completion of invalidCompletions) {
      const badRes = await api('PUT', '/laundry-basket', owner.token, {
        closet_owner: owner.defaultCloset,
        garmentIds: [owner.garmentId],
        lastWashedByGarmentId: {},
        baseVersion: 0,
        completion,
      });
      assert.equal(badRes.status, 400, `expected 400 for ${JSON.stringify(completion)}`);
    }

    // Seed basket at version 1.
    const seedRes = await api('PUT', '/laundry-basket', owner.token, {
      closet_owner: owner.defaultCloset,
      garmentIds: [owner.garmentId, secondOwnerGarment],
      lastWashedByGarmentId: {},
      baseVersion: 0,
    });
    assert.equal(seedRes.status, 200);
    const v1 = Number((seedRes.json.basket as { version: number }).version);

    // Version conflict writes no wash events.
    const conflictRes = await api('PUT', '/laundry-basket', owner.token, {
      closet_owner: owner.defaultCloset,
      garmentIds: [],
      lastWashedByGarmentId: { [String(owner.garmentId)]: washDate },
      baseVersion: v1 - 1,
      completion: {
        id: 'comp-conflict-1',
        washDate,
        garmentIds: [owner.garmentId],
      },
    });
    assert.equal(conflictRes.status, 409);
    const afterConflict = (await api('GET', `/garments/${owner.garmentId}/life`, owner.token))
      .json as unknown as LifeResponseDto;
    assert.equal(afterConflict.events.length, 0);

    // Valid completion inserts owned garments once and skips foreign and nonexistent ids.
    const compId = 'comp_tx_001';
    const saveRes = await api('PUT', '/laundry-basket', owner.token, {
      closet_owner: owner.defaultCloset,
      garmentIds: [secondOwnerGarment],
      lastWashedByGarmentId: { [String(owner.garmentId)]: washDate },
      baseVersion: v1,
      completion: {
        id: compId,
        washDate,
        garmentIds: [owner.garmentId, other.garmentId, 999999],
      },
    });
    assert.equal(saveRes.status, 200);
    assert.deepEqual(saveRes.json.completions, [
      {
        id: compId,
        status: 'saved',
        reason: 'NO_ACCESS',
        skippedGarmentIds: [other.garmentId, 999999],
        noAccessGarmentIds: [other.garmentId, 999999],
      },
    ]);
    const v2 = Number((saveRes.json.basket as { version: number }).version);

    const ownerLife1 = (await api('GET', `/garments/${owner.garmentId}/life`, owner.token))
      .json as unknown as LifeResponseDto;
    assert.equal(ownerLife1.events.length, 1);
    assert.equal(ownerLife1.events[0].id, `wash:${owner.garmentId}:${washDate}:${compId}`);
    assert.equal(ownerLife1.events[0].kind, 'wash');
    assert.equal(ownerLife1.events[0].method, '');
    assert.equal(ownerLife1.events[0].note, '');
    assert.equal(ownerLife1.events[0].cost, null);
    assert.equal(ownerLife1.events[0].mine, true);

    const otherLife = (await api('GET', `/garments/${other.garmentId}/life`, other.token))
      .json as unknown as LifeResponseDto;
    assert.equal(otherLife.events.length, 0);

    // Re-sending the same completion after the basket was already saved writes no second event.
    const replayRes = await api('PUT', '/laundry-basket', owner.token, {
      closet_owner: owner.defaultCloset,
      garmentIds: [secondOwnerGarment],
      lastWashedByGarmentId: { [String(owner.garmentId)]: washDate },
      baseVersion: v2,
      completions: [{ id: compId, washDate, garmentIds: [owner.garmentId] }],
    });
    assert.equal(replayRes.status, 200);
    assert.deepEqual(replayRes.json.completions, [{ id: compId, status: 'saved' }]);
    const ownerLife2 = (await api('GET', `/garments/${owner.garmentId}/life`, owner.token))
      .json as unknown as LifeResponseDto;
    assert.equal(ownerLife2.events.length, 1);

    // Completion with only a garment from another closet reports NO_ACCESS and still saves basket.
    const v3 = Number((replayRes.json.basket as { version: number }).version);
    const foreignOnlyRes = await api('PUT', '/laundry-basket', owner.token, {
      closet_owner: owner.defaultCloset,
      garmentIds: [secondOwnerGarment],
      lastWashedByGarmentId: { [String(owner.garmentId)]: washDate },
      baseVersion: v3,
      completions: [{ id: 'comp_foreign_only', washDate, garmentIds: [other.garmentId] }],
    });
    assert.equal(foreignOnlyRes.status, 200);
    assert.deepEqual(foreignOnlyRes.json.completions, [
      {
        id: 'comp_foreign_only',
        status: 'rejected',
        reason: 'NO_ACCESS',
        skippedGarmentIds: [other.garmentId],
        noAccessGarmentIds: [other.garmentId],
      },
    ]);
    const otherLifeAfterForeign = (await api('GET', `/garments/${other.garmentId}/life`, other.token))
      .json as unknown as LifeResponseDto;
    assert.equal(otherLifeAfterForeign.events.length, 0);

    // Tomorrow's date is allowed (timezone tolerance).
    const v4 = Number((foreignOnlyRes.json.basket as { version: number }).version);
    const tomorrowRes = await api('PUT', '/laundry-basket', owner.token, {
      closet_owner: owner.defaultCloset,
      garmentIds: [],
      lastWashedByGarmentId: { [String(secondOwnerGarment)]: tomorrow },
      baseVersion: v4,
      completions: [{ id: 'comp_tomorrow_1', washDate: tomorrow, garmentIds: [secondOwnerGarment] }],
    });
    assert.equal(tomorrowRes.status, 200);
    assert.deepEqual(tomorrowRes.json.completions, [{ id: 'comp_tomorrow_1', status: 'saved' }]);
    const secondLife = (await api('GET', `/garments/${secondOwnerGarment}/life`, owner.token))
      .json as unknown as LifeResponseDto;
    assert.equal(secondLife.events.length, 1);
    assert.equal(secondLife.events[0].eventDate, tomorrow);
  });

  it('reports HISTORY_FULL without reserving the idempotency key and writes on retry after deleting one event', async () => {
    const member = await createMember('life_basket_full');
    const otherGarment = await createGarmentFor(
      member.token,
      member.defaultCloset,
      '여유 있는 셔츠'
    );
    const washDate = currentLifeToday;
    const limit = lifeServiceMod.MAX_LIFE_EVENTS_PER_GARMENT;

    await db.transaction(async () => {
      for (let i = 0; i < limit; i += 1) {
        await db
          .prepare(
            `INSERT INTO garment_life_events (
               id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id, created_at
             ) VALUES (?, ?, ?, 'wash', ?, '', '', NULL, ?, ?)`
          )
          .run(
            `full-basket-${member.garmentId}-${i}`,
            member.garmentId,
            member.defaultCloset,
            washDate,
            member.id,
            new Date().toISOString()
          );
      }
    });

    // All garments full: basket is still saved, status is rejected HISTORY_FULL, no reservation left.
    const fullCompId = 'comp_history_full_1';
    const fullRes = await api('PUT', '/laundry-basket', member.token, {
      closet_owner: member.defaultCloset,
      garmentIds: [],
      lastWashedByGarmentId: { [String(member.garmentId)]: washDate },
      baseVersion: 0,
      completions: [{ id: fullCompId, washDate, garmentIds: [member.garmentId] }],
    });
    assert.equal(fullRes.status, 200);
    const fullBasket = fullRes.json.basket as {
      version: number;
      lastWashedByGarmentId: Record<string, string>;
    };
    assert.equal(fullBasket.version, 1);
    assert.equal(fullBasket.lastWashedByGarmentId[String(member.garmentId)], washDate);
    assert.deepEqual(fullRes.json.completions, [
      {
        id: fullCompId,
        status: 'rejected',
        reason: 'HISTORY_FULL',
        skippedGarmentIds: [member.garmentId],
        historyFullGarmentIds: [member.garmentId],
      },
    ]);

    const fullIdempKey = `wash:${member.garmentId}:${washDate}:${fullCompId}`;
    const reservationRow = await db
      .prepare('SELECT mutation_id FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ?')
      .get(member.id, fullIdempKey);
    assert.equal(reservationRow, undefined);

    // Mixed completion: writable garment is saved, full garment is listed in skippedGarmentIds.
    const partialRes = await api('PUT', '/laundry-basket', member.token, {
      closet_owner: member.defaultCloset,
      garmentIds: [],
      lastWashedByGarmentId: {
        [String(member.garmentId)]: washDate,
        [String(otherGarment)]: washDate,
      },
      baseVersion: fullBasket.version,
      completions: [
        { id: 'comp_history_partial_1', washDate, garmentIds: [member.garmentId, otherGarment] },
      ],
    });
    assert.equal(partialRes.status, 200);
    assert.deepEqual(partialRes.json.completions, [
      {
        id: 'comp_history_partial_1',
        status: 'saved',
        reason: 'HISTORY_FULL',
        skippedGarmentIds: [member.garmentId],
        historyFullGarmentIds: [member.garmentId],
      },
    ]);
    const otherAfterPartial = (await api('GET', `/garments/${otherGarment}/life`, member.token))
      .json as unknown as LifeResponseDto;
    assert.equal(otherAfterPartial.events.length, 1);

    // After deleting one event, re-sending the exact same completion writes the event.
    const deleted = await api(
      'DELETE',
      `/garments/${member.garmentId}/life/full-basket-${member.garmentId}-0`,
      member.token
    );
    assert.equal(deleted.status, 200);

    const partialBasketVersion = Number((partialRes.json.basket as { version: number }).version);
    const retryRes = await api('PUT', '/laundry-basket', member.token, {
      closet_owner: member.defaultCloset,
      garmentIds: [],
      lastWashedByGarmentId: { [String(member.garmentId)]: washDate },
      baseVersion: partialBasketVersion,
      completions: [{ id: fullCompId, washDate, garmentIds: [member.garmentId] }],
    });
    assert.equal(retryRes.status, 200);
    assert.deepEqual(retryRes.json.completions, [{ id: fullCompId, status: 'saved' }]);
    const savedEvent = await db
      .prepare('SELECT id FROM garment_life_events WHERE id = ?')
      .get(fullIdempKey);
    assert.ok(savedEvent);
  });

  it('allows only the writer or closet owner to delete life events in a shared closet while leaving private closets unchanged', async () => {
    const owner = await createMember('life_shared_owner');
    const editorA = await createMember('life_shared_editor_a');
    const editorB = await createMember('life_shared_editor_b');
    const viewer = await createMember('life_shared_viewer');
    const seoulToday = lifeServiceMod.getSeoulTodayIso();

    const inviteAndAccept = async (invitee: MemberCtx) => {
      const invRes = await api('POST', '/closets/invitations', owner.token, {
        closetKey: owner.defaultCloset,
        mode: 'invite',
        channel: 'link',
        lang: 'ko',
      });
      assert.equal(invRes.status, 201);
      const inviteUrl = String(invRes.json.inviteUrl || '');
      const inviteToken = inviteUrl.split('/invite/')[1];
      assert.ok(inviteToken);
      const acceptRes = await api(
        'POST',
        `/closets/invitations/${encodeURIComponent(inviteToken)}/accept`,
        invitee.token
      );
      assert.equal(acceptRes.status, 200);
    };

    await inviteAndAccept(editorA);
    await inviteAndAccept(editorB);
    await inviteAndAccept(viewer);

    const closetRow = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset)) as { id: number };
    await db
      .prepare("UPDATE closet_members SET role = 'viewer' WHERE closet_id = ? AND user_id = ?")
      .run(closetRow.id, viewer.id);

    const ownerCreate = await api('POST', `/garments/${owner.garmentId}/life`, owner.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'home',
    });
    assert.equal(ownerCreate.status, 201);
    const ownerEventId = (ownerCreate.json.event as LifeEventDto).id;
    assert.equal((ownerCreate.json.event as LifeEventDto).canDelete, true);

    const editorACreate = await api('POST', `/garments/${owner.garmentId}/life`, editorA.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'hand',
    });
    assert.equal(editorACreate.status, 201);
    const editorAEventId = (editorACreate.json.event as LifeEventDto).id;

    const editorBCreate = await api('POST', `/garments/${owner.garmentId}/life`, editorB.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'dry_clean',
    });
    assert.equal(editorBCreate.status, 201);
    const editorBEventId = (editorBCreate.json.event as LifeEventDto).id;

    const unknownEventId = `unknown-writer-${owner.garmentId}`;
    await db
      .prepare(
        `INSERT INTO garment_life_events (
           id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id, created_at
         ) VALUES (?, ?, ?, 'wash', ?, 'other', '', NULL, NULL, ?)`
      )
      .run(unknownEventId, owner.garmentId, owner.defaultCloset, seoulToday, new Date().toISOString());

    const canDeleteMap = async (token: string) => {
      const res = await api('GET', `/garments/${owner.garmentId}/life`, token);
      assert.equal(res.status, 200);
      const events = (res.json as unknown as LifeResponseDto).events;
      return new Map(events.map((ev) => [ev.id, ev.canDelete]));
    };

    const ownerMap = await canDeleteMap(owner.token);
    assert.equal(ownerMap.get(ownerEventId), true);
    assert.equal(ownerMap.get(editorAEventId), true);
    assert.equal(ownerMap.get(editorBEventId), true);
    assert.equal(ownerMap.get(unknownEventId), true);

    const editorAMap = await canDeleteMap(editorA.token);
    assert.equal(editorAMap.get(editorAEventId), true);
    assert.equal(editorAMap.get(ownerEventId), false);
    assert.equal(editorAMap.get(editorBEventId), false);
    assert.equal(editorAMap.get(unknownEventId), false);

    const editorBMap = await canDeleteMap(editorB.token);
    assert.equal(editorBMap.get(editorBEventId), true);
    assert.equal(editorBMap.get(ownerEventId), false);
    assert.equal(editorBMap.get(editorAEventId), false);
    assert.equal(editorBMap.get(unknownEventId), false);

    const viewerMap = await canDeleteMap(viewer.token);
    assert.equal(viewerMap.get(ownerEventId), false);
    assert.equal(viewerMap.get(editorAEventId), false);
    assert.equal(viewerMap.get(editorBEventId), false);
    assert.equal(viewerMap.get(unknownEventId), false);

    // Other editors and viewers cannot delete records they do not own
    for (const targetId of [ownerEventId, editorAEventId, unknownEventId]) {
      const denied = await api('DELETE', `/garments/${owner.garmentId}/life/${targetId}`, editorB.token);
      assert.equal(denied.status, 403);
      assert.equal(denied.json.code, 'LIFE_EVENT_FORBIDDEN');
      assert.match(String(denied.json.error || ''), /적은 사람이나 옷장 주인만 지울 수 있어요/);
    }
    const editorAUnknownDenied = await api(
      'DELETE',
      `/garments/${owner.garmentId}/life/${unknownEventId}`,
      editorA.token
    );
    assert.equal(editorAUnknownDenied.status, 403);
    assert.equal(editorAUnknownDenied.json.code, 'LIFE_EVENT_FORBIDDEN');

    const viewerDenied = await api(
      'DELETE',
      `/garments/${owner.garmentId}/life/${editorAEventId}`,
      viewer.token
    );
    assert.equal(viewerDenied.status, 403);

    // Writer deletes own record; owner deletes another editor's record and unknown-writer record
    assert.equal(
      (await api('DELETE', `/garments/${owner.garmentId}/life/${editorAEventId}`, editorA.token)).status,
      200
    );
    assert.equal(
      (await api('DELETE', `/garments/${owner.garmentId}/life/${editorBEventId}`, owner.token)).status,
      200
    );
    assert.equal(
      (await api('DELETE', `/garments/${owner.garmentId}/life/${unknownEventId}`, owner.token)).status,
      200
    );

    // Private closet remains unchanged
    const privateCreate = await api('POST', `/garments/${memberB.garmentId}/life`, memberB.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'home',
    });
    assert.equal(privateCreate.status, 201);
    const privateEventId = (privateCreate.json.event as LifeEventDto).id;
    const privateGet = await api('GET', `/garments/${memberB.garmentId}/life`, memberB.token);
    assert.equal(privateGet.status, 200);
    const privateEv = (privateGet.json as unknown as LifeResponseDto).events.find(
      (ev) => ev.id === privateEventId
    );
    assert.equal(privateEv?.canDelete, true);
    assert.equal(
      (await api('DELETE', `/garments/${memberB.garmentId}/life/${privateEventId}`, memberB.token)).status,
      200
    );
  });
});
