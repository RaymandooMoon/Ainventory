import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const ISOLATED_TEST_DB_PATH = path.join(
  os.tmpdir(),
  `ainventory-review4-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`
);
process.env.AINVENTORY_DB_PATH = ISOLATED_TEST_DB_PATH;
process.env.FORCE_SQLJS = '1';

type TestServer = ReturnType<express.Express['listen']>;

describe('review4 API fixes: empty fields, shopping analyze, idempotency, calendar', () => {
  let server: TestServer | null = null;
  let preserveServer: TestServer | null = null;
  let baseUrl = '';
  let preserveBaseUrl = '';
  let userToken = '';
  let userId = 0;
  let userCloset = '';
  let otherCloset = '';
  let closeDbFn: (() => void) | null = null;
  let dbRef: {
    prepare: (sql: string) => {
      get: (...args: unknown[]) => Promise<Record<string, unknown> | undefined>;
      all: (...args: unknown[]) => Promise<Array<Record<string, unknown>>>;
      run: (...args: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
    };
  } | null = null;
  let parseGarmentRowFn: ((row: Record<string, unknown>) => Record<string, unknown>) | null = null;
  let resolveManifestFn:
    | ((category: string, subcategory: string) => { slotKey: string; baseGlb: string })
    | null = null;
  let createPgAdapterFn:
    | ((pool: {
        query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;
        connect: () => Promise<{
          query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;
          release: () => void;
        }>;
      }) => {
        db: {
          prepare: (sql: string) => {
            run: (...args: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
          };
          transaction: <T>(fn: (txDb: {
            prepare: (sql: string) => {
              run: (...args: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
            };
          }) => Promise<T>) => Promise<T>;
        };
      })
    | null = null;
  let persistIdempotentFn:
    | ((
        txDb: {
          prepare: (sql: string) => {
            run: (...args: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
          };
        },
        args: {
          userId: number;
          mutationId: string;
          reservationToken: string;
          requestHash: string;
          statusCode: number;
          body: unknown;
        }
      ) => Promise<void>)
    | null = null;

  before(async () => {
    const dbMod = await import('../../server/db.js');
    const apiMod = await import('../../server/api.js');
    const closetMod = await import('../../server/closetService.js');
    const rbacMod = await import('../../server/rbac.js');
    const mediaMod = await import('../../server/garmentMediaHelpers.js');
    const taxonomyMod = await import('../../src/shared/garmentTaxonomy.js');
    const adapterMod = await import('../../server/dbAdapter.js');
    const idempMod = await import('../../server/idempotencyStore.js');

    closeDbFn = dbMod.closeAndFlushDatabase;
    parseGarmentRowFn = mediaMod.parseGarmentRow;
    resolveManifestFn = taxonomyMod.resolveManifestSlotAndGlb;
    createPgAdapterFn = adapterMod.createPostgresAdapterFromPool;
    persistIdempotentFn = idempMod.persistIdempotentResponseInTx;
    await dbMod.initDb();

    const db = dbMod.default;
    dbRef = db;

    const createTestUser = async (username: string, email: string, tokenVal: string) => {
      const pw = dbMod.hashPassword('TestPassword!123');
      const res = await db
        .prepare(
          `INSERT INTO users (username, email, display_name, password_hash, role, default_closet, gender)
           VALUES (?, ?, ?, ?, 'member', ?, 'male')`
        )
        .run(username, email, username, pw, `closet_${username}`);
      const id = Number(res.lastInsertRowid);
      await rbacMod.assignUserRole(db, id, 'member');
      const uRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      const ensured = await closetMod.ensureUserPersonalAndWishlistClosets(db, uRow);
      await db
        .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
        .run(tokenVal, id, new Date(Date.now() + 86400 * 1000).toISOString());
      return {
        id,
        personalCloset:
          ensured?.personalCloset?.closetKey ||
          ensured?.personalCloset?.closet_key ||
          `closet_${username}`,
      };
    };

    userToken = `tok_rev4_primary_${Date.now()}`;
    const otherToken = `tok_rev4_other_${Date.now()}`;
    const u1 = await createTestUser('rev4_tester_1', 'rev4_1@example.com', userToken);
    const u2 = await createTestUser('rev4_tester_2', 'rev4_2@example.com', otherToken);
    userId = u1.id;
    userCloset = u1.personalCloset;
    otherCloset = u2.personalCloset;

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', apiMod.createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}/api`;
        }
        resolve();
      });
    });

    const preserveApp = express();
    preserveApp.use(express.json());
    preserveApp.use((req, _res, next) => {
      (req as unknown as { user: { id: number } }).user = { id: userId };
      next();
    });
    preserveApp.post(
      '/test-preserve',
      idempMod.createIdempotencyMiddleware(db, 'POST /test-preserve'),
      (req, res) => {
        const ctx = (req as unknown as { idempotency?: { preserveReservation: boolean } })
          .idempotency;
        const body = (req.body || {}) as { preserve?: boolean };
        if (body.preserve && ctx) {
          ctx.preserveReservation = true;
        }
        return res.status(409).json({ ok: false, code: 'IDEMPOTENCY_IN_PROGRESS' });
      }
    );
    await new Promise<void>((resolve) => {
      preserveServer = preserveApp.listen(0, '127.0.0.1', () => {
        const addr = preserveServer?.address();
        if (addr && typeof addr === 'object') {
          preserveBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (preserveServer) {
      await new Promise<void>((resolve) => preserveServer?.close(() => resolve()));
    }
    try {
      closeDbFn?.();
    } catch {
      // ignore flush errors in temp test db
    }
    if (fs.existsSync(ISOLATED_TEST_DB_PATH)) {
      fs.rmSync(ISOLATED_TEST_DB_PATH, { force: true });
    }
  });

  it('requires category on POST /garments and stores omitted fields empty without mutating on read', async () => {
    const missingCatRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        name: '종류 없는 옷',
      }),
    });
    assert.equal(missingCatRes.status, 400);
    const missingJson = (await missingCatRes.json()) as {
      code?: string;
      error?: string;
      errorEn?: string;
    };
    assert.equal(missingJson.code, 'CATEGORY_REQUIRED');
    assert.ok(missingJson.error && missingJson.error.length > 0);
    assert.ok(missingJson.errorEn && missingJson.errorEn.length > 0);

    const createRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        name: '속성 미입력 상의',
        category: 'top',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as { garment: Record<string, unknown> };
    const createdId = Number(createdJson.garment.id);

    const rawRow = await dbRef?.prepare('SELECT * FROM garments WHERE id = ?').get(createdId);
    assert.ok(rawRow);
    assert.equal(rawRow.subcategory, '');
    assert.equal(rawRow.color_name, '');
    assert.equal(rawRow.color_hex, '');
    assert.equal(rawRow.fabric, '');
    assert.equal(rawRow.seasons, '[]');

    const fallbackSpec = resolveManifestFn?.('top', '');
    assert.equal(fallbackSpec?.slotKey, 'top');
    assert.equal(fallbackSpec?.baseGlb, 'top_knit');

    const parsed = parseGarmentRowFn?.(rawRow);
    assert.equal(parsed?.subcategory, '');
    assert.equal(parsed?.color_name, '');
    assert.equal(parsed?.color_hex, '');
    assert.equal(parsed?.fabric, '');
    assert.deepEqual(parsed?.seasons, []);
    assert.equal(parsed?.slot_key, 'top');
    assert.equal(parsed?.base_glb, 'top_knit');

    const afterReadRow = await dbRef
      ?.prepare('SELECT subcategory, color_name, color_hex, fabric, seasons FROM garments WHERE id = ?')
      .get(createdId);
    assert.equal(afterReadRow?.subcategory, '');
    assert.equal(afterReadRow?.color_name, '');
    assert.equal(afterReadRow?.color_hex, '');
    assert.equal(afterReadRow?.fabric, '');
    assert.equal(afterReadRow?.seasons, '[]');
  });

  it('keeps omitted/empty colour and subcategory empty in POST /shopping/analyze', async () => {
    const createRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        name: '보유 네이비 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '네이비',
        color_hex: '#1E273B',
      }),
    });
    assert.equal(createRes.status, 201);

    const analyzeRes = await fetch(`${baseUrl}/shopping/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        candidate_name: '색상 미상 후보',
        category: 'top',
        subcategory: '',
        color_name: '',
        color_hex: '',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const json = (await analyzeRes.json()) as {
      checkId: number;
      candidate: Record<string, unknown>;
      analysis: { verdict: string; headline: string; summary: string };
    };
    assert.equal(json.candidate.subcategory, '');
    assert.equal(json.candidate.color_name, '');
    assert.equal(json.candidate.color_hex, '');
    assert.equal(json.analysis.verdict, 'unknown');
    assert.doesNotMatch(`${json.analysis.headline} ${json.analysis.summary}`, /네이비|컬러|색감|톤/);

    const stored = await dbRef
      ?.prepare('SELECT subcategory, color_name, color_hex FROM shopping_checks WHERE id = ?')
      .get(json.checkId);
    assert.equal(stored?.subcategory, '');
    assert.equal(stored?.color_name, '');
    assert.equal(stored?.color_hex, '');
  });

  it('replays identical idempotency key, rejects changed body with 409, and preserves concurrent reservation', async () => {
    const key = 'rev4_idem_same_0001';
    const payload = {
      closet_owner: userCloset,
      name: '중복 방지 테스트 코트',
      category: 'outer',
      subcategory: 'coat',
    };

    const first = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
        'X-Idempotency-Key': key,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);
    const firstJson = (await first.json()) as { garment: { id: number } };

    const replay = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
        'X-Idempotency-Key': key,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(replay.status, 201);
    assert.equal(replay.headers.get('x-idempotent-replay'), 'true');
    const replayJson = (await replay.json()) as { garment: { id: number } };
    assert.equal(replayJson.garment.id, firstJson.garment.id);

    const changed = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
        'X-Idempotency-Key': key,
      },
      body: JSON.stringify({ ...payload, name: '다른 이름 코트' }),
    });
    assert.equal(changed.status, 409);
    const changedJson = (await changed.json()) as { code?: string };
    assert.equal(changedJson.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH');

    const countRow = await dbRef
      ?.prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ? AND name IN (?, ?)')
      .get(userCloset, '중복 방지 테스트 코트', '다른 이름 코트');
    assert.equal(Number(countRow?.cnt), 1);

    const preserveKey = 'rev4_idem_preserve_0001';
    const preserveRes = await fetch(`${preserveBaseUrl}/test-preserve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': preserveKey,
      },
      body: JSON.stringify({ preserve: true }),
    });
    assert.equal(preserveRes.status, 409);
    const keptRow = await dbRef
      ?.prepare('SELECT status_code FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ?')
      .get(userId, preserveKey);
    assert.equal(Number(keptRow?.status_code), 0);

    const releaseKey = 'rev4_idem_release_0002';
    const releaseRes = await fetch(`${preserveBaseUrl}/test-preserve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': releaseKey,
      },
      body: JSON.stringify({ preserve: false }),
    });
    assert.equal(releaseRes.status, 409);
    const deletedRow = await dbRef
      ?.prepare('SELECT status_code FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ?')
      .get(userId, releaseKey);
    assert.equal(deletedRow, undefined);
  });

  it('commits or rolls back garment INSERT and idempotency UPDATE in one Postgres transaction', async () => {
    interface ReservedRow {
      userId: number;
      mutationId: string;
      requestHash: string;
      reservationToken: string;
      statusCode: number;
      responseJson: string;
    }

    const runScenario = async (opts: { passToken: string; passHash: string }) => {
      const queries: string[] = [];
      let inTx = false;
      const state: { reservedRow: ReservedRow | null } = { reservedRow: null };
      const mockClient = {
        async query(sql: string, params: unknown[] = []) {
          queries.push(sql);
          if (sql === 'BEGIN') {
            inTx = true;
            return { rows: [], rowCount: 0 };
          }
          if (sql === 'COMMIT' || sql === 'ROLLBACK') {
            inTx = false;
            return { rows: [], rowCount: 0 };
          }
          if (sql.startsWith('INSERT INTO garments')) {
            return { rows: [{ id: 42 }], rowCount: 1 };
          }
          if (sql.startsWith('UPDATE api_idempotency_keys')) {
            const [statusCode, responseJson, qUserId, qMutationId, qToken, qHash] = params;
            const row = state.reservedRow;
            if (
              row &&
              row.userId === Number(qUserId) &&
              row.mutationId === String(qMutationId) &&
              row.statusCode === 0 &&
              row.reservationToken === String(qToken) &&
              row.requestHash === String(qHash)
            ) {
              state.reservedRow = {
                ...row,
                statusCode: Number(statusCode),
                responseJson: String(responseJson),
              };
              return { rows: [], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {
          queries.push('RELEASE');
        },
      };
      const adapter = createPgAdapterFn?.({
        query: async (sql: string, params: unknown[] = []) => {
          if (inTx) {
            throw new Error('Unexpected pool-level query inside transaction');
          }
          if (sql.startsWith('INSERT INTO api_idempotency_keys')) {
            const [qUserId, qMutationId, qHash, qToken] = params;
            state.reservedRow = {
              userId: Number(qUserId),
              mutationId: String(qMutationId),
              requestHash: String(qHash),
              reservationToken: String(qToken),
              statusCode: 0,
              responseJson: '',
            };
            return { rows: [], rowCount: 1 };
          }
          throw new Error(`Unexpected pool-level query: ${sql}`);
        },
        connect: async () => {
          queries.push('CONNECT');
          return mockClient;
        },
      });
      assert.ok(adapter);
      const reservationToken = 'tok_pg_idem_0001';
      const requestHash = 'hash_pg_idem_0001';
      await adapter.db
        .prepare(
          `INSERT INTO api_idempotency_keys (user_id, mutation_id, route_key, request_hash, reservation_token, status_code, response_json, created_at)
           VALUES (?, ?, 'POST /garments', ?, ?, 0, '', ?)`
        )
        .run(7, 'pg_idem_0001', requestHash, reservationToken, new Date().toISOString());

      const execute = () =>
        adapter.db.transaction(async (conn) => {
          const ins = await conn
            .prepare('INSERT INTO garments (closet_owner, name) VALUES (?, ?)')
            .run('closet_pg', 'PG Coat');
          assert.equal(ins.lastInsertRowid, 42);
          await persistIdempotentFn?.(conn, {
            userId: 7,
            mutationId: 'pg_idem_0001',
            reservationToken: opts.passToken,
            requestHash: opts.passHash,
            statusCode: 201,
            body: { garment: { id: 42 } },
          });
        });
      return {
        queries,
        execute,
        getReservedRow: () => state.reservedRow,
      };
    };

    const ok = await runScenario({
      passToken: 'tok_pg_idem_0001',
      passHash: 'hash_pg_idem_0001',
    });
    await ok.execute();
    assert.equal(ok.queries.length, 6);
    assert.equal(ok.queries[0], 'CONNECT');
    assert.equal(ok.queries[1], 'BEGIN');
    assert.ok(ok.queries[2]?.includes('RETURNING id'));
    assert.ok(ok.queries[3]?.startsWith('UPDATE api_idempotency_keys'));
    assert.equal(ok.queries[4], 'COMMIT');
    assert.equal(ok.queries[5], 'RELEASE');
    assert.equal(ok.getReservedRow()?.statusCode, 201);
    assert.ok(ok.getReservedRow()?.responseJson.includes('42'));

    for (const mismatch of [
      { passToken: 'wrong_tok_pg_idem_0001', passHash: 'hash_pg_idem_0001' },
      { passToken: 'tok_pg_idem_0001', passHash: 'wrong_hash_pg_idem_0001' },
    ]) {
      const failed = await runScenario(mismatch);
      await assert.rejects(failed.execute, (err: unknown) => {
        return (err as { code?: string })?.code === 'IDEMPOTENCY_COMMIT_FAILED';
      });
      assert.equal(failed.queries.length, 6);
      assert.equal(failed.queries[0], 'CONNECT');
      assert.equal(failed.queries[1], 'BEGIN');
      assert.ok(failed.queries[2]?.includes('RETURNING id'));
      assert.ok(failed.queries[3]?.startsWith('UPDATE api_idempotency_keys'));
      assert.equal(failed.queries[4], 'ROLLBACK');
      assert.equal(failed.queries[5], 'RELEASE');
      assert.equal(failed.getReservedRow()?.statusCode, 0);
      assert.equal(failed.getReservedRow()?.responseJson, '');
    }
  });

  it('rejects impossible calendar dates with 400 and entries whose outfit only holds foreign garments like an empty one', async () => {
    const ownedRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        name: '캘린더 테스트 셔츠',
        category: 'top',
      }),
    });
    assert.equal(ownedRes.status, 201);
    const ownedId = Number(((await ownedRes.json()) as { garment: { id: number } }).garment.id);

    const otherGarmentInsert = await dbRef
      ?.prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url)
         VALUES (?, '타인 옷', 'top', '', '', '', '/seed/white-shirt.jpg')`
      )
      .run(otherCloset);
    const otherGarmentId = Number(otherGarmentInsert?.lastInsertRowid);

    const emptyOutfitInsert = await dbRef
      ?.prepare(
        `INSERT INTO outfits (closet_owner, title, occasion, season, item_ids)
         VALUES (?, '빈 코디', '데일리', '봄/가을', ?)`
      )
      .run(userCloset, JSON.stringify([otherGarmentId]));
    const emptyOutfitId = Number(emptyOutfitInsert?.lastInsertRowid);

    const invalidPost = await fetch(`${baseUrl}/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        worn_date: '2026-02-30',
        item_ids: [ownedId],
        status: 'worn',
      }),
    });
    assert.equal(invalidPost.status, 400);

    const emptyOutfitPost = await fetch(`${baseUrl}/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        worn_date: '2026-02-20',
        outfit_id: emptyOutfitId,
        status: 'worn',
      }),
    });
    // emptyOutfit only holds somebody else's garment: the same answer as for a garment that is gone.
    assert.equal(emptyOutfitPost.status, 400);
    const foreignOnlyBody = await emptyOutfitPost.text();
    assert.equal(foreignOnlyBody.includes('타인 옷'), false);
    await dbRef
      ?.prepare('UPDATE outfits SET item_ids = ? WHERE id = ?')
      .run(JSON.stringify([99999999]), emptyOutfitId);
    const goneGarmentPost = await fetch(`${baseUrl}/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        worn_date: '2026-02-20',
        outfit_id: emptyOutfitId,
        status: 'worn',
      }),
    });
    assert.equal(goneGarmentPost.status, 400);
    assert.equal(await goneGarmentPost.text(), foreignOnlyBody);

    const plannedRes = await fetch(`${baseUrl}/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userCloset,
        worn_date: '2026-02-20',
        item_ids: [ownedId],
        status: 'planned',
      }),
    });
    assert.equal(plannedRes.status, 201);
    const logId = Number(((await plannedRes.json()) as { id: number }).id);

    const invalidPatchDate = await fetch(`${baseUrl}/calendar/${logId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ worn_date: '2026-02-30' }),
    });
    assert.equal(invalidPatchDate.status, 400);

    const patchToEmptyOutfit = () =>
      fetch(`${baseUrl}/calendar/${logId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ status: 'worn', outfit_id: emptyOutfitId, item_ids: [] }),
      });
    const goneGarmentPatch = await patchToEmptyOutfit();
    assert.equal(goneGarmentPatch.status, 400);
    await dbRef
      ?.prepare('UPDATE outfits SET item_ids = ? WHERE id = ?')
      .run(JSON.stringify([otherGarmentId]), emptyOutfitId);
    const foreignOnlyPatch = await patchToEmptyOutfit();
    assert.equal(foreignOnlyPatch.status, 400);
    assert.equal(await foreignOnlyPatch.text(), await goneGarmentPatch.text());
    const keptLog = await dbRef?.prepare('SELECT item_ids, status FROM wear_logs WHERE id = ?').get(logId);
    assert.deepEqual(JSON.parse(String(keptLog?.item_ids)), [ownedId]);
    assert.equal(keptLog?.status, 'planned');
  });
});
