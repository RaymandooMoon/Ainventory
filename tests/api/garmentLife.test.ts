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
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/garmentLifeEventService.js'),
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
  note: string;
  cost: number | null;
  createdAt: string | null;
}

interface LifeResponseDto {
  garmentId: number;
  events: LifeEventDto[];
  wear: {
    days: number;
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
    assert.equal((await api('GET', `/garments/${memberA.garmentId}/life`, memberB.token)).status, 403);
    assert.equal(
      (
        await api('POST', `/garments/${memberA.garmentId}/life`, memberB.token, {
          kind: 'wash',
          eventDate: seoulToday,
          method: 'home',
        })
      ).status,
      403
    );
    assert.equal(
      (await api('DELETE', `/garments/${memberA.garmentId}/life/${eventId}`, memberB.token)).status,
      403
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
    const seoulToday = lifeServiceMod.getSeoulTodayIso();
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
      confirmPermanentDelete: true,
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
      firstDate: d1,
      lastDate: d3,
    });
  });
});
