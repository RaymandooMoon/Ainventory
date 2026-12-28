import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-calendar-date-rules-'));
const isolatedDbPath = path.join(tmpDir, 'calendar-date-rules.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.CBT_BATCH_API_TOKEN = 'calendar-date-rules-batch-token';

const [{ default: express }, { createApiRouter }, dbMod, dateRulesMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../src/shared/calendarDateRules.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

interface AnalyticsFunnelRow {
  key: string;
  count: number;
}

function addIsoDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

describe('Calendar Date, Selection & First-Wear Analytics Rules API', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;
  const latestToday = dateRulesMod.getLatestLocalToday();
  const futureDate = addIsoDays(latestToday, 1);
  const pastDate = addIsoDays(latestToday, -2);

  async function registerEmailUser(email: string, displayName: string): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.code || '');
    assert.ok(code.length >= 4);

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      defaultCloset: regBody.user.defaultCloset,
    };
  }

  async function createGarment(token: string, closetOwner: string, name: string): Promise<number> {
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
        price: 180000,
        image_data: TINY_PNG_DATA_URL,
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { garment: { id: number } };
    return Number(body.garment.id);
  }

  async function countLogs(closetOwner: string): Promise<number> {
    const row = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM wear_logs WHERE closet_owner = ?')
      .get(closetOwner)) as { cnt: number };
    return Number(row.cnt);
  }

  async function getFirstWearFunnelCount(): Promise<number> {
    const res = await fetch(`${baseUrl}/api/admin/cbt-analytics?days=30`, {
      headers: { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { funnel: AnalyticsFunnelRow[] };
    const step = body.funnel.find((f) => f.key === 'first_wear_log');
    assert.ok(step);
    return Number(step.count);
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

  it('rejects future worn POST with 400 and allows future planned POST with 201', async () => {
    const user = await registerEmailUser('cal-future@example.com', '미래테스터');
    const garmentId = await createGarment(user.token, user.defaultCloset, '네이비 트렌치 코트');

    const badRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: futureDate,
        item_ids: [garmentId],
        status: 'worn',
      }),
    });
    assert.equal(badRes.status, 400);
    const badBody = (await badRes.json()) as { error?: string; errorEn?: string };
    assert.ok(badBody.error);
    assert.ok(badBody.errorEn);
    assert.equal(await countLogs(user.defaultCloset), 0);

    const planRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: futureDate,
        item_ids: [garmentId],
        status: 'planned',
      }),
    });
    assert.equal(planRes.status, 201);
    const planBody = (await planRes.json()) as { id: number; status: string };
    assert.equal(planBody.status, 'planned');
    assert.equal(await countLogs(user.defaultCloset), 1);

    const omittedStatusRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: futureDate,
        item_ids: [garmentId],
      }),
    });
    assert.equal(omittedStatusRes.status, 201);
    const omittedBody = (await omittedStatusRes.json()) as { status: string };
    assert.equal(omittedBody.status, 'planned');
  });

  it('rejects PATCH planned->worn on future date with 400 and allows memo edit on old wrong row with 200', async () => {
    const user = await registerEmailUser('cal-patch-rules@example.com', '수정테스터');
    const garmentId = await createGarment(user.token, user.defaultCloset, '차콜 울 코트');

    const planRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: futureDate,
        item_ids: [garmentId],
        status: 'planned',
      }),
    });
    assert.equal(planRes.status, 201);
    const { id: planId } = (await planRes.json()) as { id: number };

    const flipRes = await fetch(`${baseUrl}/api/calendar/${planId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ status: 'worn' }),
    });
    assert.equal(flipRes.status, 400);
    const flipBody = (await flipRes.json()) as { error?: string; errorEn?: string };
    assert.ok(flipBody.error);
    assert.ok(flipBody.errorEn);
    const unchangedPlan = (await db
      .prepare('SELECT status FROM wear_logs WHERE id = ?')
      .get(planId)) as { status: string };
    assert.equal(unchangedPlan.status, 'planned');

    // Moving a past worn log to a future date must also answer 400
    const pastWornRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: pastDate,
        item_ids: [garmentId],
        status: 'worn',
      }),
    });
    assert.equal(pastWornRes.status, 201);
    const { id: pastId } = (await pastWornRes.json()) as { id: number };

    const moveFutureRes = await fetch(`${baseUrl}/api/calendar/${pastId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ worn_date: futureDate }),
    });
    assert.equal(moveFutureRes.status, 400);

    // Seed an old wrong row (future date, worn status, empty items) and edit only its memo
    const oldInsert = await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, weather_summary, temp_c, note, status)
         VALUES (?, ?, NULL, '[]', '', NULL, ?, 'worn')`
      )
      .run(user.defaultCloset, futureDate, 'old memo');
    const oldId = Number(oldInsert.lastInsertRowid);

    const memoRes = await fetch(`${baseUrl}/api/calendar/${oldId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ note: 'edited memo only' }),
    });
    assert.equal(memoRes.status, 200);
    const memoBody = (await memoRes.json()) as {
      log: { worn_date: string; status: string; note: string };
    };
    assert.equal(memoBody.log.worn_date, futureDate);
    assert.equal(memoBody.log.status, 'worn');
    assert.equal(memoBody.log.note, 'edited memo only');
  });

  it('drops foreign garment ids like missing ids, keeps 403 for foreign outfits, and rejects empty worn entries with 400 while writing no row', async () => {
    const alice = await registerEmailUser('cal-alice@example.com', '앨리스');
    const bob = await registerEmailUser('cal-bob@example.com', '밥');
    const aliceGarmentId = await createGarment(alice.token, alice.defaultCloset, '앨리스 재킷');
    const bobGarmentId = await createGarment(bob.token, bob.defaultCloset, '밥 코트');
    const missingGarmentId = 99999999;

    const bobOutfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({
        closet_owner: bob.defaultCloset,
        title: '밥 코디',
        item_ids: [bobGarmentId],
      }),
    });
    assert.equal(bobOutfitRes.status, 201);
    const bobOutfitBody = (await bobOutfitRes.json()) as { id?: number; outfit?: { id: number } };
    const bobOutfitId = Number(bobOutfitBody.id ?? bobOutfitBody.outfit?.id);

    // Existing 403 for foreign outfit remains unchanged
    const foreignOutfitRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        closet_owner: alice.defaultCloset,
        worn_date: pastDate,
        outfit_id: bobOutfitId,
        status: 'worn',
      }),
    });
    assert.equal(foreignOutfitRes.status, 403);

    // Foreign garment ids only match a missing garment id (400, identical body, no row)
    for (const status of ['worn', 'planned'] as const) {
      const wornDate = status === 'planned' ? futureDate : pastDate;
      const missingRes = await fetch(`${baseUrl}/api/calendar`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({
          closet_owner: alice.defaultCloset,
          worn_date: wornDate,
          item_ids: [missingGarmentId],
          status,
        }),
      });
      const res = await fetch(`${baseUrl}/api/calendar`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({
          closet_owner: alice.defaultCloset,
          worn_date: wornDate,
          item_ids: [bobGarmentId],
          status,
        }),
      });
      assert.equal(missingRes.status, 400);
      assert.equal(res.status, missingRes.status);
      assert.deepEqual(await res.json(), await missingRes.json());
    }
    assert.equal(await countLogs(alice.defaultCloset), 0);

    // Empty worn POST -> 400 and no row
    const emptyWornRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        closet_owner: alice.defaultCloset,
        worn_date: pastDate,
        item_ids: [],
        status: 'worn',
      }),
    });
    assert.equal(emptyWornRes.status, 400);
    assert.equal(await countLogs(alice.defaultCloset), 0);

    // Valid worn row cannot be PATCHed to foreign ids only (matches missing id) or empty items
    const validRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        closet_owner: alice.defaultCloset,
        worn_date: pastDate,
        item_ids: [aliceGarmentId],
        status: 'worn',
      }),
    });
    assert.equal(validRes.status, 201);
    const { id: aliceLogId } = (await validRes.json()) as { id: number };

    const patchMissingRes = await fetch(`${baseUrl}/api/calendar/${aliceLogId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ item_ids: [missingGarmentId] }),
    });
    const patchForeignRes = await fetch(`${baseUrl}/api/calendar/${aliceLogId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ item_ids: [bobGarmentId] }),
    });
    assert.equal(patchMissingRes.status, 400);
    assert.equal(patchForeignRes.status, patchMissingRes.status);
    assert.deepEqual(await patchForeignRes.json(), await patchMissingRes.json());

    const patchEmptyRes = await fetch(`${baseUrl}/api/calendar/${aliceLogId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ item_ids: [] }),
    });
    assert.equal(patchEmptyRes.status, 400);

    const storedRow = (await db
      .prepare('SELECT item_ids FROM wear_logs WHERE id = ?')
      .get(aliceLogId)) as { item_ids: string };
    assert.deepEqual(JSON.parse(storedRow.item_ids), [aliceGarmentId]);

    const bobStats = (await db
      .prepare('SELECT wear_count, last_worn_date FROM garments WHERE id = ?')
      .get(bobGarmentId)) as { wear_count: number; last_worn_date: string | null };
    assert.equal(Number(bobStats.wear_count || 0), 0);
    assert.equal(bobStats.last_worn_date ?? null, null);
  });

  it('excludes planned wear_logs and planned wear_logged telemetry from first-wear analytics', async () => {
    const baselineCount = await getFirstWearFunnelCount();

    const carol = await registerEmailUser('cal-carol@example.com', '캐롤');
    const carolGarmentId = await createGarment(carol.token, carol.defaultCloset, '캐롤 니트');
    const carolPlanRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${carol.token}`,
      },
      body: JSON.stringify({
        closet_owner: carol.defaultCloset,
        worn_date: futureDate,
        item_ids: [carolGarmentId],
        status: 'planned',
      }),
    });
    assert.equal(carolPlanRes.status, 201);

    const carolTelRes = await fetch(`${baseUrl}/api/telemetry/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${carol.token}`,
      },
      body: JSON.stringify({
        sessionId: 'sess-cal-carol',
        platform: 'web',
        events: [{ event_name: 'wear_logged', props: { status: 'planned', source: 'calendar' } }],
      }),
    });
    assert.equal(carolTelRes.status, 202);
    assert.equal(await getFirstWearFunnelCount(), baselineCount);

    // A worn telemetry event counts
    const dave = await registerEmailUser('cal-dave@example.com', '데이브');
    const daveTelRes = await fetch(`${baseUrl}/api/telemetry/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dave.token}`,
      },
      body: JSON.stringify({
        sessionId: 'sess-cal-dave',
        platform: 'web',
        events: [{ event_name: 'wear_logged', props: { status: 'worn', source: 'calendar' } }],
      }),
    });
    assert.equal(daveTelRes.status, 202);
    assert.equal(await getFirstWearFunnelCount(), baselineCount + 1);

    // A worn wear_logs row counts even without telemetry
    const eve = await registerEmailUser('cal-eve@example.com', '이브');
    const eveGarmentId = await createGarment(eve.token, eve.defaultCloset, '이브 셔츠');
    const eveWornRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${eve.token}`,
      },
      body: JSON.stringify({
        closet_owner: eve.defaultCloset,
        worn_date: pastDate,
        item_ids: [eveGarmentId],
        status: 'worn',
      }),
    });
    assert.equal(eveWornRes.status, 201);
    assert.equal(await getFirstWearFunnelCount(), baselineCount + 2);
  });

  it('rejects nonexistent calendar dates (2026-02-30) with 400 in POST and PATCH', async () => {
    const user = await registerEmailUser('cal-invalid-date@example.com', '날짜테스터');
    const garmentId = await createGarment(user.token, user.defaultCloset, '블랙 셔츠');

    const badPostRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: '2026-02-30',
        item_ids: [garmentId],
        status: 'planned',
      }),
    });
    assert.equal(badPostRes.status, 400);
    const badPostBody = (await badPostRes.json()) as { error?: string; errorEn?: string };
    assert.ok(badPostBody.error);
    assert.ok(badPostBody.errorEn);
    assert.equal(await countLogs(user.defaultCloset), 0);

    const validRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: pastDate,
        item_ids: [garmentId],
        status: 'worn',
      }),
    });
    assert.equal(validRes.status, 201);
    const { id: logId } = (await validRes.json()) as { id: number };

    const badPatchRes = await fetch(`${baseUrl}/api/calendar/${logId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ worn_date: '2026-02-30' }),
    });
    assert.equal(badPatchRes.status, 400);
    const badPatchBody = (await badPatchRes.json()) as { error?: string; errorEn?: string };
    assert.ok(badPatchBody.error);
    assert.ok(badPatchBody.errorEn);

    const stored = (await db
      .prepare('SELECT worn_date FROM wear_logs WHERE id = ?')
      .get(logId)) as { worn_date: string };
    assert.equal(stored.worn_date, pastDate);
  });

  it('treats an outfit with zero usable garments left as empty and refuses worn in POST and PATCH', async () => {
    const user = await registerEmailUser('cal-empty-outfit@example.com', '빈코디테스터');
    const garmentId = await createGarment(user.token, user.defaultCloset, '삭제될 재킷');

    const outfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        title: '곧 비워질 코디',
        item_ids: [garmentId],
      }),
    });
    assert.equal(outfitRes.status, 201);
    const outfitBody = (await outfitRes.json()) as { id?: number; outfit?: { id: number } };
    const outfitId = Number(outfitBody.id ?? outfitBody.outfit?.id);

    const planRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: pastDate,
        outfit_id: outfitId,
        status: 'planned',
      }),
    });
    assert.equal(planRes.status, 201);
    const { id: planId } = (await planRes.json()) as { id: number };

    // Delete the garment so the outfit now references zero usable garments
    const delRes = await fetch(`${baseUrl}/api/garments/${garmentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(delRes.status, 200);

    const postWornEmptyOutfit = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        worn_date: pastDate,
        outfit_id: outfitId,
        status: 'worn',
      }),
    });
    assert.equal(postWornEmptyOutfit.status, 400);
    assert.equal(await countLogs(user.defaultCloset), 1, 'only the plan made before the delete');

    const patchToWorn = await fetch(`${baseUrl}/api/calendar/${planId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ status: 'worn' }),
    });
    assert.equal(patchToWorn.status, 400);

    const stillPlanned = (await db
      .prepare('SELECT status FROM wear_logs WHERE id = ?')
      .get(planId)) as { status: string };
    assert.equal(stillPlanned.status, 'planned');
  });
});
