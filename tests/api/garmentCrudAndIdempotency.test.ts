import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-garment-crud-idem-'));
const isolatedDbPath = path.join(tmpDir, 'garment-crud-idem.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [
  { default: express },
  { createApiRouter },
  dbMod,
  adapterMod,
  idemMod,
  mediaMod,
  taxonomyMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/idempotencyStore.js'),
  import('../../server/garmentMediaHelpers.js'),
  import('../../src/shared/garmentTaxonomy.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  defaultCloset: string;
}

describe('Garment CRUD Defaults & Atomic Idempotency', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;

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
      user: { id: number; defaultCloset: string };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      defaultCloset: regBody.user.defaultCloset,
    };
  }

  async function countGarments(closetOwner: string): Promise<number> {
    const row = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
      .get(closetOwner)) as { cnt: number };
    return Number(row.cnt);
  }

  before(async () => {
    await dbMod.initDb();
    await idemMod.ensureIdempotencyTable(db);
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

  it('rejects POST /garments without category with a bilingual 400 and stores omitted optional fields empty', async () => {
    const user = await registerEmailUser('crud-defaults@example.com', '기본값테스터');

    const missingCatRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        name: '분류 없는 옷',
        image_data: TINY_PNG_DATA_URL,
      }),
    });
    assert.equal(missingCatRes.status, 400);
    const missingCatBody = (await missingCatRes.json()) as {
      error?: string;
      errorEn?: string;
      code?: string;
    };
    assert.equal(missingCatBody.code, 'CATEGORY_REQUIRED');
    assert.ok(missingCatBody.error);
    assert.ok(missingCatBody.errorEn);
    assert.equal(await countGarments(user.defaultCloset), 0);

    const createRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        name: '빈 속성 코트',
        category: 'outer',
        image_data: TINY_PNG_DATA_URL,
      }),
    });
    assert.equal(createRes.status, 201);
    const createBody = (await createRes.json()) as { garment: { id: number } };
    const gid = Number(createBody.garment.id);

    const rawRow = (await db.prepare('SELECT * FROM garments WHERE id = ?').get(gid)) as Record<
      string,
      unknown
    >;
    assert.equal(rawRow.subcategory, '');
    assert.equal(rawRow.color_name, '');
    assert.equal(rawRow.color_hex, '');
    assert.equal(rawRow.fabric, '');
    assert.equal(rawRow.seasons, '[]');

    const parsed = mediaMod.parseGarmentRow(rawRow);
    assert.equal(parsed.subcategory, '');
    assert.equal(parsed.color_name, '');
    assert.equal(parsed.color_hex, '');
    assert.equal(parsed.fabric, '');
    assert.deepEqual(parsed.seasons, []);

    const readSlot = taxonomyMod.resolveManifestSlotAndGlb(
      rawRow.category as string | undefined,
      rawRow.subcategory as string | undefined
    );
    assert.ok(readSlot.slotKey);
    assert.ok(readSlot.baseGlb);
  });

  it('replays the first garment on retry with the same key and returns 409 on payload mismatch', async () => {
    const user = await registerEmailUser('crud-idem@example.com', '멱등성테스터');
    const idemKey = 'batch_save_idem_row_001';
    const payload = {
      closet_owner: user.defaultCloset,
      name: '네이비 자켓',
      category: 'outer',
      image_data: TINY_PNG_DATA_URL,
    };

    const firstRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
        'X-Idempotency-Key': idemKey,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(firstRes.status, 201);
    const firstBody = (await firstRes.json()) as { garment: { id: number; name: string } };
    assert.equal(await countGarments(user.defaultCloset), 1);

    const storedKey = (await db
      .prepare(
        'SELECT status_code, request_hash, response_json FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ?'
      )
      .get(user.id, idemKey)) as {
      status_code: number;
      request_hash: string;
      response_json: string;
    };
    assert.equal(Number(storedKey.status_code), 201);
    assert.equal(storedKey.request_hash, idemMod.computeIdempotencyRequestHash(payload));
    assert.ok(storedKey.response_json.includes(String(firstBody.garment.id)));

    const replayRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
        'X-Idempotency-Key': idemKey,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(replayRes.status, 201);
    assert.equal(replayRes.headers.get('x-idempotent-replay'), 'true');
    const replayBody = (await replayRes.json()) as { garment: { id: number } };
    assert.equal(replayBody.garment.id, firstBody.garment.id);
    assert.equal(await countGarments(user.defaultCloset), 1);

    const mismatchRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
        'X-Idempotency-Key': idemKey,
      },
      body: JSON.stringify({ ...payload, name: '다른 자켓' }),
    });
    assert.equal(mismatchRes.status, 409);
    const mismatchBody = (await mismatchRes.json()) as {
      code?: string;
      error?: string;
      errorEn?: string;
    };
    assert.equal(mismatchBody.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH');
    assert.ok(mismatchBody.error);
    assert.ok(mismatchBody.errorEn);
    assert.equal(await countGarments(user.defaultCloset), 1);
  });

  it('rolls back garment INSERT in SQLite when idempotency completion fails inside the transaction', async () => {
    const user = await registerEmailUser('crud-rollback@example.com', '롤백테스터');
    const beforeCount = await countGarments(user.defaultCloset);

    await assert.rejects(
      () =>
        db.transaction(async (txDb: typeof db) => {
          await txDb
            .prepare(
              `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, seasons, image_url, fabric)
               VALUES (?, ?, 'outer', '', '', '', '[]', '/seed/cream-knit.jpg', '')`
            )
            .run(user.defaultCloset, '롤백되어야 할 옷');
          await idemMod.persistIdempotentResponseInTx(txDb, {
            userId: user.id,
            mutationId: 'missing_reservation_key',
            statusCode: 201,
            body: { garment: { id: 999 } },
          });
        }),
      (err: unknown) => (err as { code?: string })?.code === 'IDEMPOTENCY_COMMIT_FAILED'
    );

    assert.equal(await countGarments(user.defaultCloset), beforeCount);
  });

  it('runs garment INSERT and idempotency completion on one Postgres client transaction and rolls back on failure', async () => {
    const events: string[] = [];
    let simulateZeroUpdates = false;
    const fakeClient = {
      async query(sql: string) {
        events.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
        if (/^INSERT INTO garments/i.test(sql)) {
          return { rowCount: 1, rows: [{ id: 55 }] };
        }
        if (/^UPDATE api_idempotency_keys/i.test(sql)) {
          return { rowCount: simulateZeroUpdates ? 0 : 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      },
      release() {
        events.push('RELEASE');
      },
    };
    const fakePool = {
      async connect() {
        events.push('CONNECT');
        return fakeClient;
      },
      async query() {
        throw new Error('pool.query must not be used inside transaction');
      },
      async end() {},
    };

    const pgAdapter = adapterMod.createPostgresAdapterFromPool(fakePool).db;

    // Commit path
    await pgAdapter.transaction(async (txDb: typeof pgAdapter) => {
      await txDb.prepare('INSERT INTO garments (name) VALUES (?)').run('PG 코트');
      await idemMod.persistIdempotentResponseInTx(txDb, {
        userId: 1,
        mutationId: 'pg_key_001',
        statusCode: 201,
        body: { garment: { id: 55 } },
      });
    });
    assert.deepEqual(events, [
      'CONNECT',
      'BEGIN',
      'INSERT INTO garments',
      'UPDATE api_idempotency_keys SET',
      'COMMIT',
      'RELEASE',
    ]);

    // Rollback path when reservation row could not be updated
    events.length = 0;
    simulateZeroUpdates = true;
    await assert.rejects(
      () =>
        pgAdapter.transaction(async (txDb: typeof pgAdapter) => {
          await txDb.prepare('INSERT INTO garments (name) VALUES (?)').run('PG 롤백 코트');
          await idemMod.persistIdempotentResponseInTx(txDb, {
            userId: 1,
            mutationId: 'pg_key_002',
            statusCode: 201,
            body: { garment: { id: 56 } },
          });
        }),
      (err: unknown) => (err as { code?: string })?.code === 'IDEMPOTENCY_COMMIT_FAILED'
    );
    assert.deepEqual(events, [
      'CONNECT',
      'BEGIN',
      'INSERT INTO garments',
      'UPDATE api_idempotency_keys SET',
      'ROLLBACK',
      'RELEASE',
    ]);
  });
});
