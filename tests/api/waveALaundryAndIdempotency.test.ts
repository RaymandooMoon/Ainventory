import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave-a-api-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'wave-a.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, dbMod, { createApiRouter }] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/api.js'),
]);

async function registerUser(baseUrl: string, email: string, password: string, displayName: string) {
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
    body: JSON.stringify({ email, code, password, displayName, gender: 'male' }),
  });
  assert.equal(regRes.status, 201);
  return (await regRes.json()) as {
    token: string;
    user: { id: number; defaultCloset: string };
  };
}

describe('Wave A API: Laundry 200+ Wash History, Optimistic Locking & Write Idempotency', () => {
  let db: any;
  let server: http.Server;
  let baseUrl = '';
  let userA: { token: string; user: { id: number; defaultCloset: string } };
  let userB: { token: string; user: { id: number; defaultCloset: string } };
  const userAGarmentIds: number[] = [];
  let userBGarmentId = 0;

  before(async () => {
    await dbMod.initDb();
    db = dbMod.default;
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', createApiRouter());
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    userA = await registerUser(baseUrl, 'wavea.alpha@example.com', 'WaveAPass123!', 'Alpha');
    userB = await registerUser(baseUrl, 'wavea.beta@example.com', 'WaveAPass123!', 'Beta');

    // Seed 205 garments for User A and 1 garment for User B directly for fast >200 laundry tests
    const insertGarment = db.prepare(
      `INSERT INTO garments (closet_owner, owner_user_id, name, category, subcategory, color_name, color_hex, price, wear_count, image_url)
       VALUES (?, ?, ?, 'top', 'knit', 'Black', '#111111', 50000, 0, '/seed/top.webp')`
    );
    for (let i = 1; i <= 205; i += 1) {
      const r = await insertGarment.run(userA.user.defaultCloset, userA.user.id, `Garment ${i}`);
      userAGarmentIds.push(Number(r.lastInsertRowid));
    }
    const rb = await insertGarment.run(userB.user.defaultCloset, userB.user.id, 'Foreign Coat');
    userBGarmentId = Number(rb.lastInsertRowid);
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('preserves >200 wash dates (fixing Wave 2 regression), strips foreign IDs, enforces limits, and detects stale versions', async () => {
    const washHistory: Record<string, string> = {};
    for (const gid of userAGarmentIds) {
      washHistory[String(gid)] = '2026-12-14';
    }
    // Include foreign garment ID — must be stripped without dropping valid IDs past index 200
    washHistory[String(userBGarmentId)] = '2026-12-14';

    const putRes1 = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        garmentIds: [userAGarmentIds[0], userBGarmentId],
        lastWashedByGarmentId: washHistory,
        baseVersion: 0,
      }),
    });
    assert.equal(putRes1.status, 200);
    const body1 = (await putRes1.json()) as any;
    assert.equal(body1.ok, true);
    assert.equal(body1.basket.version, 1);
    assert.equal(body1.basket.initialized, true);
    assert.deepEqual(body1.basket.garmentIds, [userAGarmentIds[0]]);
    assert.equal(Object.keys(body1.basket.lastWashedByGarmentId).length, 205);
    assert.equal(body1.basket.lastWashedByGarmentId[String(userAGarmentIds[204])], '2026-12-14');
    assert.equal(body1.basket.lastWashedByGarmentId[String(userBGarmentId)], undefined);

    // Emptying basket increments version to 2 and keeps initialized: true
    const emptyRes = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        garmentIds: [],
        lastWashedByGarmentId: washHistory,
        baseVersion: 1,
      }),
    });
    assert.equal(emptyRes.status, 200);
    const emptyBody = (await emptyRes.json()) as any;
    assert.equal(emptyBody.basket.version, 2);
    assert.equal(emptyBody.basket.initialized, true);
    assert.deepEqual(emptyBody.basket.garmentIds, []);

    // Stale Device B writing with baseVersion: 1 gets 409 + authoritative empty basket
    const staleRes = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        garmentIds: [userAGarmentIds[0]],
        lastWashedByGarmentId: {},
        baseVersion: 1,
      }),
    });
    assert.equal(staleRes.status, 409);
    const staleBody = (await staleRes.json()) as any;
    assert.equal(staleBody.code, 'LAUNDRY_BASKET_STALE_VERSION');
    assert.equal(staleBody.basket.version, 2);
    assert.deepEqual(staleBody.basket.garmentIds, []);

    // Explicit 400 error when wash history exceeds 2000 entries (never silent truncation)
    const oversizedWashed: Record<string, string> = {};
    for (let id = 1; id <= 2001; id += 1) {
      oversizedWashed[String(id)] = '2026-12-14';
    }
    const limitRes = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        garmentIds: [],
        lastWashedByGarmentId: oversizedWashed,
      }),
    });
    assert.equal(limitRes.status, 400);
    const limitBody = (await limitRes.json()) as any;
    assert.equal(limitBody.code, 'LAUNDRY_LIMIT_EXCEEDED');

    // Concurrent writers with the exact same baseVersion (2): strictly ONE succeeds (200->v3) and the other gets 409
    const [raceA, raceB] = await Promise.all([
      fetch(`${baseUrl}/api/laundry-basket`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${userA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          closet_owner: userA.user.defaultCloset,
          garmentIds: [userAGarmentIds[1]],
          lastWashedByGarmentId: washHistory,
          baseVersion: 2,
        }),
      }),
      fetch(`${baseUrl}/api/laundry-basket`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${userA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          closet_owner: userA.user.defaultCloset,
          garmentIds: [userAGarmentIds[2]],
          lastWashedByGarmentId: washHistory,
          baseVersion: 2,
        }),
      }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [200, 409]);
  });

  it('deduplicates concurrent/sequential write POSTs by X-Idempotency-Key while allowing distinct same-day writes', async () => {
    const gid = userAGarmentIds[0];

    // 1. Create an outfit with idempotency key and replay it -> single outfit created
    const outfitKey = 'mut_outfit_create_001';
    const [o1, o2] = await Promise.all([
      fetch(`${baseUrl}/api/outfits`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userA.token}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': outfitKey,
        },
        body: JSON.stringify({
          closet_owner: userA.user.defaultCloset,
          title: 'Daily Minimal Look',
          item_ids: [gid],
        }),
      }),
      fetch(`${baseUrl}/api/outfits`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userA.token}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': outfitKey,
        },
        body: JSON.stringify({
          closet_owner: userA.user.defaultCloset,
          title: 'Daily Minimal Look',
          item_ids: [gid],
        }),
      }),
    ]);
    assert.equal(o1.status, 201);
    assert.equal(o2.status, 201);
    const ob1 = (await o1.json()) as any;
    const ob2 = (await o2.json()) as any;
    assert.equal(ob1.id, ob2.id);
    const replayHeaderFound =
      o1.headers.get('x-idempotent-replay') === 'true' ||
      o2.headers.get('x-idempotent-replay') === 'true';
    assert.equal(replayHeaderFound, true);

    const outfitId = Number(ob1.id);

    // 2. Concurrent duplicate POST /calendar with SAME key -> 1 wear_log & wear_count incremented ONCE
    const calKey1 = 'mut_calendar_same_001';
    const [c1, c2] = await Promise.all([
      fetch(`${baseUrl}/api/calendar`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userA.token}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': calKey1,
        },
        body: JSON.stringify({
          closet_owner: userA.user.defaultCloset,
          worn_date: '2026-12-14',
          outfit_id: outfitId,
          item_ids: [gid],
          note: 'Morning outfit',
        }),
      }),
      fetch(`${baseUrl}/api/calendar`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userA.token}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': calKey1,
        },
        body: JSON.stringify({
          closet_owner: userA.user.defaultCloset,
          worn_date: '2026-12-14',
          outfit_id: outfitId,
          item_ids: [gid],
          note: 'Morning outfit',
        }),
      }),
    ]);
    assert.equal(c1.status, 201);
    assert.equal(c2.status, 201);
    const cb1 = (await c1.json()) as any;
    const cb2 = (await c2.json()) as any;
    assert.equal(cb1.id, cb2.id);

    const garmentAfter1 = await db.prepare('SELECT wear_count FROM garments WHERE id = ?').get(gid);
    const outfitAfter1 = await db.prepare('SELECT wear_count FROM outfits WHERE id = ?').get(outfitId);
    assert.equal(Number(garmentAfter1.wear_count), 1);
    assert.equal(Number(outfitAfter1.wear_count), 1);

    // 3. Second distinct POST /calendar on the SAME day with a DIFFERENT key -> creates 2nd row!
    const c3 = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': 'mut_calendar_evening_002',
      },
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        worn_date: '2026-12-14',
        outfit_id: outfitId,
        item_ids: [gid],
        note: 'Evening outfit',
      }),
    });
    assert.equal(c3.status, 201);
    const cb3 = (await c3.json()) as any;
    assert.notEqual(cb3.id, cb1.id);

    // 4. Reusing calKey1 on a DIFFERENT route -> 409 IDEMPOTENCY_KEY_CONFLICT
    const conflictRoute = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': calKey1,
      },
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        title: 'Should Conflict',
        item_ids: [gid],
      }),
    });
    assert.equal(conflictRoute.status, 409);
    const conflictBody = (await conflictRoute.json()) as any;
    assert.equal(conflictBody.code, 'IDEMPOTENCY_KEY_CONFLICT');

    // 5. Failed 400 validation releases key so corrected retry with same key succeeds
    const retryKey = 'mut_outfit_retry_after_400';
    const badRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': retryKey,
      },
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        title: '',
        item_ids: [],
      }),
    });
    assert.equal(badRes.status, 400);

    const fixedRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': retryKey,
      },
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        title: 'Fixed Title',
        item_ids: [gid],
      }),
    });
    assert.equal(fixedRes.status, 201);

    // 6. POST /garments/:id/wear deduplicates replay
    const wearKey = 'mut_garment_wear_001';
    const w1 = await fetch(`${baseUrl}/api/garments/${gid}/wear`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': wearKey,
      },
      body: JSON.stringify({}),
    });
    assert.equal(w1.status, 200);
    const wb1 = (await w1.json()) as any;
    const w2 = await fetch(`${baseUrl}/api/garments/${gid}/wear`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': wearKey,
      },
      body: JSON.stringify({}),
    });
    assert.equal(w2.status, 200);
    assert.equal(w2.headers.get('x-idempotent-replay'), 'true');
    const wb2 = (await w2.json()) as any;
    assert.equal(wb2.garment.wear_count, wb1.garment.wear_count);

    // 7. PIPA permanent account deletion purges api_idempotency_keys and closet_laundry_meta
    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(await deletionBody(baseUrl, userA.token)),
    });
    assert.equal(delRes.status, 200);
    const remKeys = await db
      .prepare('SELECT COUNT(*) AS cnt FROM api_idempotency_keys WHERE user_id = ?')
      .get(userA.user.id);
    const remMeta = await db
      .prepare('SELECT COUNT(*) AS cnt FROM closet_laundry_meta WHERE closet_owner = ?')
      .get(userA.user.defaultCloset);
    assert.equal(Number(remKeys.cnt), 0);
    assert.equal(Number(remMeta.cnt), 0);
  });
});
