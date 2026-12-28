import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import express from 'express';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-vton-departed-'));
const tempDbPath = path.join(tempDir, 'test.db');
const tempCacheDir = path.join(tempDir, 'vton-cache');

const savedEnv = {
  AINVENTORY_DB_PATH: process.env.AINVENTORY_DB_PATH,
  VTON_CACHE_DIR: process.env.VTON_CACHE_DIR,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  GOOGLE_GENAI_API_KEY: process.env.GOOGLE_GENAI_API_KEY,
  VERTEX_AI_ENDPOINT: process.env.VERTEX_AI_ENDPOINT,
};

process.env.AINVENTORY_DB_PATH = tempDbPath;
process.env.VTON_CACHE_DIR = tempCacheDir;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.GOOGLE_GENAI_API_KEY;
delete process.env.VERTEX_AI_ENDPOINT;

const sampleJpegBytes = fs.readFileSync(path.resolve('public/seed/white-shirt.jpg'));
const sampleJpegDataUrl = `data:image/jpeg;base64,${sampleJpegBytes.toString('base64')}`;

const dbMod = await import('../../server/db.js');
const { default: db, initDb, hashPassword, closeAndFlushDatabase } = dbMod;
await initDb();

const adapterMod = await import('../../server/dbAdapter.js');
const { createDatabaseAdapter } = adapterMod;

const rbacMod = await import('../../server/rbac.js');
const { ensureRbacSchemaAndSeeds, assignUserRole } = rbacMod;
await ensureRbacSchemaAndSeeds(db);

const closetMod = await import('../../server/closetService.js');
const { ensureClosetSchemaAndBackfill } = closetMod;
await ensureClosetSchemaAndBackfill(db);

const quotaMod = await import('../../server/aiQuotaService.js');
const { ensureAiQuotaTable, getUserAiQuotaSnapshot } = quotaMod;
await ensureAiQuotaTable(db);

const jobMod = await import('../../server/vtonJobService.js');
const {
  claimVtonAsk,
  ensureVtonJobsTable,
  finishVtonAsk,
  getVtonJobGarmentIds,
  vtonAskJobId,
} = jobMod;
await ensureVtonJobsTable(db);

const tokenMod = await import('../../server/sessionTokenStore.js');
const { hashSessionToken } = tokenMod;

const routerMod = await import('../../server/vtonRouter.js');
const { createVtonRouter, findJobGarmentIds } = routerMod;

const servers: http.Server[] = [];

function makeSuccessResult() {
  return {
    ok: true,
    provider: 'mock-vton',
    geminiUsed: true,
    cached: false,
    layout: 'turnaround_4x2',
    compositeImageUrl: sampleJpegDataUrl,
    equippedSlots: ['top'],
  };
}

async function seedConsentedMember(tag: string) {
  const username = `dep_${tag}_${crypto.randomBytes(3).toString('hex')}`;
  const closet = `closet_${username}`;
  const nowIso = new Date().toISOString();
  const inserted = await db
    .prepare(
      `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, height_cm, ai_processing_consent_at, verified_at)
       VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?)`
    )
    .run(
      username,
      `${username}@example.test`,
      hashPassword('pw-test-12345'),
      username,
      closet,
      175,
      nowIso,
      nowIso
    );
  const userId = Number(inserted.lastInsertRowid);
  await assignUserRole(db, userId, 'member');
  const rawToken = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await db
    .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashSessionToken(rawToken), userId, expiresAt);
  return { userId, token: rawToken, closet };
}

async function insertGarment(closetOwner: string, name: string, imageUrl = '/seed/white-shirt.jpg') {
  const res = await db
    .prepare(
      `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url)
       VALUES (?, ?, 'top', 'shirt', '화이트', '#FFFFFF', ?)`
    )
    .run(closetOwner, name, imageUrl);
  return Number(res.lastInsertRowid);
}

async function startRouterServer(options: Record<string, unknown> = {}) {
  const app = express();
  app.use(
    '/api/vton',
    createVtonRouter({
      db,
      synthesizeVtonLookImpl: async () => makeSuccessResult(),
      ...options,
    })
  );
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return { baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function postJson(
  baseUrl: string,
  routePath: string,
  token: string,
  payload: Record<string, unknown>
) {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  return { status: res.status, text, body };
}

async function getJson(baseUrl: string, routePath: string, token: string) {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  return { status: res.status, text, body };
}

async function readSseDataEvents(baseUrl: string, routePath: string, token: string) {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const raw = await res.text();
  const events: Array<Record<string, unknown>> = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('data: ')) {
      events.push(JSON.parse(line.slice(6)) as Record<string, unknown>);
    }
  }
  return { status: res.status, raw, events };
}

async function waitForCompletedJob(baseUrl: string, jobId: string, token: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const polled = await getJson(baseUrl, `/api/vton/jobs/${encodeURIComponent(jobId)}`, token);
    assert.equal(polled.status, 200);
    const job = polled.body.job as Record<string, unknown>;
    if (job.status === 'completed' || job.status === 'failed') {
      return polled;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`job ${jobId} did not finish`);
}

async function getRawJobRow(jobId: string) {
  return (await db
    .prepare('SELECT id, status, garment_ids, result_json, updated_at FROM vton_jobs WHERE id = ?')
    .get(jobId)) as {
    id: string;
    status: string;
    garment_ids: string | null;
    result_json: string | null;
    updated_at: string;
  };
}

function assertPictureVisible(text: string, job: Record<string, unknown>) {
  assert.equal(text.includes('garment_ids'), false);
  const result = job.result as Record<string, unknown>;
  assert.equal(result.compositeImageUrl, sampleJpegDataUrl);
  assert.notEqual(result.resultExpired, true);
}

function assertPictureHidden(text: string, job: Record<string, unknown>) {
  assert.equal(text.includes('garment_ids'), false);
  assert.equal(text.includes('data:image'), false);
  const result = job.result as Record<string, unknown>;
  assert.equal(result.compositeImageUrl, null);
  assert.equal(result.resultExpired, true);
}

function wrapDb(
  baseDb: typeof db,
  matcher: {
    onGarmentSelectAll?: () => never;
    onJobGarmentIdsGet?: () => never;
  }
) {
  return {
    dialect: baseDb.dialect,
    driver: baseDb.driver,
    exec: (...args: unknown[]) => (baseDb.exec as (...a: unknown[]) => unknown)(...args),
    get: (...args: unknown[]) => (baseDb.get as (...a: unknown[]) => unknown)(...args),
    all: (...args: unknown[]) => (baseDb.all as (...a: unknown[]) => unknown)(...args),
    run: (...args: unknown[]) => (baseDb.run as (...a: unknown[]) => unknown)(...args),
    transaction: (...args: unknown[]) =>
      (baseDb.transaction as (...a: unknown[]) => unknown)(...args),
    prepare(sql: string) {
      const stmt = baseDb.prepare(sql);
      if (matcher.onGarmentSelectAll && /SELECT\s+id\s+FROM\s+garments/i.test(sql)) {
        return {
          get: (...args: unknown[]) => stmt.get(...args),
          all: async () => matcher.onGarmentSelectAll!(),
          run: (...args: unknown[]) => stmt.run(...args),
        };
      }
      if (matcher.onJobGarmentIdsGet && /SELECT\s+garment_ids\s+FROM\s+vton_jobs/i.test(sql)) {
        return {
          get: async () => matcher.onJobGarmentIdsGet!(),
          all: (...args: unknown[]) => stmt.all(...args),
          run: (...args: unknown[]) => stmt.run(...args),
        };
      }
      return stmt;
    },
  };
}

after(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
    )
  );
  closeAndFlushDatabase();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('vtonDepartedGarment api', () => {
  test('(a) askId fitting hides picture after garment move or delete while leaving stored row unchanged', async () => {
    const { baseUrl } = await startRouterServer();
    const owner = await seedConsentedMember('ask_owner');
    const other = await seedConsentedMember('ask_other');

    const movedGarmentId = await insertGarment(owner.closet, 'Move Shirt');
    const movedAskId = crypto.randomUUID();
    const movedJobId = vtonAskJobId(movedAskId);
    const createdMoved = await postJson(baseUrl, '/api/vton/synthesize', owner.token, {
      askId: movedAskId,
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      slots: { top: { id: movedGarmentId, name: 'Move Shirt', category: 'top' } },
    });
    assert.equal(createdMoved.status, 200);
    assert.equal(createdMoved.text.includes('garment_ids'), false);

    const rawBeforeMove = await getRawJobRow(movedJobId);
    assert.equal(rawBeforeMove.garment_ids, JSON.stringify([movedGarmentId]));

    const visibleGet = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(movedJobId)}`,
      owner.token
    );
    assert.equal(visibleGet.status, 200);
    assertPictureVisible(visibleGet.text, visibleGet.body.job as Record<string, unknown>);

    const visibleStream = await readSseDataEvents(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(movedJobId)}/stream`,
      owner.token
    );
    assert.equal(visibleStream.status, 200);
    assert.equal(visibleStream.events.length, 1);
    assertPictureVisible(visibleStream.raw, visibleStream.events[0]);

    await db
      .prepare('UPDATE garments SET closet_owner = ? WHERE id = ?')
      .run(other.closet, movedGarmentId);

    const movedGet = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(movedJobId)}`,
      owner.token
    );
    assert.equal(movedGet.status, 200);
    assertPictureHidden(movedGet.text, movedGet.body.job as Record<string, unknown>);

    const movedStream = await readSseDataEvents(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(movedJobId)}/stream`,
      owner.token
    );
    assert.equal(movedStream.status, 200);
    assert.equal(movedStream.events.length, 1);
    assertPictureHidden(movedStream.raw, movedStream.events[0]);
    assert.deepEqual(await getRawJobRow(movedJobId), rawBeforeMove);

    const deletedGarmentId = await insertGarment(owner.closet, 'Delete Shirt');
    const deletedAskId = crypto.randomUUID();
    const deletedJobId = vtonAskJobId(deletedAskId);
    const createdDeleted = await postJson(baseUrl, '/api/vton/synthesize', owner.token, {
      askId: deletedAskId,
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      slots: { top: { id: deletedGarmentId, name: 'Delete Shirt', category: 'top' } },
    });
    assert.equal(createdDeleted.status, 200);

    const rawBeforeDelete = await getRawJobRow(deletedJobId);
    assert.equal(rawBeforeDelete.garment_ids, JSON.stringify([deletedGarmentId]));

    await db.prepare('DELETE FROM garments WHERE id = ?').run(deletedGarmentId);

    const deletedGet = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(deletedJobId)}`,
      owner.token
    );
    assert.equal(deletedGet.status, 200);
    assertPictureHidden(deletedGet.text, deletedGet.body.job as Record<string, unknown>);

    const deletedStream = await readSseDataEvents(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(deletedJobId)}/stream`,
      owner.token
    );
    assert.equal(deletedStream.status, 200);
    assert.equal(deletedStream.events.length, 1);
    assertPictureHidden(deletedStream.raw, deletedStream.events[0]);
    assert.deepEqual(await getRawJobRow(deletedJobId), rawBeforeDelete);
  });

  test('(b) enqueued /jobs fitting hides picture after move or delete on GET and stream first snapshot', async () => {
    const { baseUrl } = await startRouterServer();
    const owner = await seedConsentedMember('job_owner');
    const other = await seedConsentedMember('job_other');

    const movedId = await insertGarment(
      owner.closet,
      'Job Move Shirt',
      `/uploads/job_move_${crypto.randomBytes(4).toString('hex')}.webp`
    );
    const movedRow = (await db
      .prepare('SELECT image_url FROM garments WHERE id = ?')
      .get(movedId)) as { image_url: string };

    const enqueued = await postJson(baseUrl, '/api/vton/jobs', owner.token, {
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      slots: {
        top: { name: 'Job Move Shirt', category: 'top', image_url: movedRow.image_url },
      },
    });
    assert.equal(enqueued.status, 202);
    assert.equal(enqueued.text.includes('garment_ids'), false);
    const jobId = String((enqueued.body.job as Record<string, unknown>).id);

    const done = await waitForCompletedJob(baseUrl, jobId, owner.token);
    assertPictureVisible(done.text, done.body.job as Record<string, unknown>);
    const rawBefore = await getRawJobRow(jobId);
    assert.equal(rawBefore.garment_ids, JSON.stringify([movedId]));

    await db.prepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(other.closet, movedId);

    const afterMove = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(jobId)}`,
      owner.token
    );
    assert.equal(afterMove.status, 200);
    assertPictureHidden(afterMove.text, afterMove.body.job as Record<string, unknown>);

    const afterMoveStream = await readSseDataEvents(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(jobId)}/stream`,
      owner.token
    );
    assert.equal(afterMoveStream.status, 200);
    assert.equal(afterMoveStream.events.length, 1);
    assertPictureHidden(afterMoveStream.raw, afterMoveStream.events[0]);
    assert.deepEqual(await getRawJobRow(jobId), rawBefore);

    const deletedId = await insertGarment(owner.closet, 'Job Delete Shirt');
    const enqueuedDel = await postJson(baseUrl, '/api/vton/jobs', owner.token, {
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      itemIds: [String(deletedId)],
    });
    assert.equal(enqueuedDel.status, 202);
    const delJobId = String((enqueuedDel.body.job as Record<string, unknown>).id);
    await waitForCompletedJob(baseUrl, delJobId, owner.token);
    const rawDelBefore = await getRawJobRow(delJobId);
    assert.equal(rawDelBefore.garment_ids, JSON.stringify([deletedId]));

    await db.prepare('DELETE FROM garments WHERE id = ?').run(deletedId);

    const afterDel = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(delJobId)}`,
      owner.token
    );
    assert.equal(afterDel.status, 200);
    assertPictureHidden(afterDel.text, afterDel.body.job as Record<string, unknown>);
    assert.deepEqual(await getRawJobRow(delJobId), rawDelBefore);
  });

  test('(c) rows without garment_ids stay readable as before', async () => {
    const { baseUrl } = await startRouterServer();
    const owner = await seedConsentedMember('no_ids');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);

    const created = await postJson(baseUrl, '/api/vton/synthesize', owner.token, {
      askId,
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      slots: { top: { name: 'Plain Tee', category: 'top' } },
    });
    assert.equal(created.status, 200);
    const raw = await getRawJobRow(jobId);
    assert.equal(raw.garment_ids, null);
    assert.deepEqual(await getVtonJobGarmentIds(db, jobId), []);

    const fetched = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(jobId)}`,
      owner.token
    );
    assert.equal(fetched.status, 200);
    assertPictureVisible(fetched.text, fetched.body.job as Record<string, unknown>);

    const streamRes = await readSseDataEvents(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(jobId)}/stream`,
      owner.token
    );
    assert.equal(streamRes.status, 200);
    assert.equal(streamRes.events.length, 1);
    assertPictureVisible(streamRes.raw, streamRes.events[0]);
  });

  test('(d) stream update re-checks authorized closets after member leaves a shared closet', async () => {
    const { baseUrl } = await startRouterServer();
    const member = await seedConsentedMember('shared_leave');
    const sharedKey = `shared_dep_${crypto.randomBytes(4).toString('hex')}`;
    const closetInsert = await db
      .prepare(
        `INSERT INTO closets (closet_key, closet_type, name, created_by_user_id)
         VALUES (?, 'shared', '공유 옷장', ?)`
      )
      .run(sharedKey, member.userId);
    const closetId = Number(closetInsert.lastInsertRowid);
    await db
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?)')
      .run(closetId, member.userId, 'owner');
    const sharedGarmentId = await insertGarment(sharedKey, 'Shared Knit');

    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);
    assert.equal(
      await claimVtonAsk(db, {
        askId,
        userId: member.userId,
        params: {},
        garmentIds: [sharedGarmentId],
      }),
      true
    );

    const streamRes = await fetch(
      `${baseUrl}/api/vton/jobs/${encodeURIComponent(jobId)}/stream`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(streamRes.status, 200);
    assert.ok(streamRes.body);
    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (!buffer.includes('\n\n')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      buffer += decoder.decode(chunk.value, { stream: true });
    }
    const firstLine = buffer.split(/\r?\n/).find((line) => line.startsWith('data: '));
    assert.ok(firstLine);
    assert.equal(JSON.parse(firstLine.slice(6)).status, 'running');

    await db
      .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
      .run(closetId, member.userId);

    assert.equal(
      await finishVtonAsk(db, {
        askId,
        userId: member.userId,
        status: 'completed',
        stageLabel: '가상 피팅이 완료되었어요',
        result: makeSuccessResult(),
      }),
      true
    );

    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
    }

    const events = buffer
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
    assert.equal(events.length >= 2, true);
    const lastEvent = events[events.length - 1];
    assert.equal(lastEvent.status, 'completed');
    assertPictureHidden(JSON.stringify(lastEvent), lastEvent);

    const stored = await getRawJobRow(jobId);
    assert.ok(stored.result_json && stored.result_json.includes('data:image'));
  });

  test('(e) findJobGarmentIds supports every resolveEquippedVtonSlots input shape and excludes unauthorized items', async () => {
    const owner = await seedConsentedMember('shapes_owner');
    const other = await seedConsentedMember('shapes_other');

    const urlA = `/uploads/shape_a_${crypto.randomBytes(4).toString('hex')}.webp`;
    const urlB = `/uploads/shape_b_${crypto.randomBytes(4).toString('hex')}.webp`;
    const id1 = await insertGarment(owner.closet, 'G1');
    const id2 = await insertGarment(owner.closet, 'G2');
    const id3 = await insertGarment(owner.closet, 'G3');
    const id4 = await insertGarment(owner.closet, 'G4');
    const id5 = await insertGarment(owner.closet, 'G5', urlA);
    const id6 = await insertGarment(owner.closet, 'G6', urlB);
    const id7 = await insertGarment(owner.closet, 'G7');
    const otherId = await insertGarment(other.closet, 'Other');

    const found = await findJobGarmentIds(db, {
      isAuthenticated: true,
      authorizedClosets: [owner.closet],
      item_ids: [id1, String(id2), otherId],
      items: [{ id: String(id3) }],
      garments: [id4],
      slots: { top: { image_url: urlA } },
      equipped: { bottom: { imageUrl: urlB } },
      equippedSlots: { shoes: { id: id7 } },
      outfit: { outer: { id: otherId } },
    });
    assert.deepEqual(
      found.sort((a: number, b: number) => a - b),
      [id1, id2, id3, id4, id5, id6, id7].sort((a, b) => a - b)
    );

    const guestFound = await findJobGarmentIds(db, {
      isAuthenticated: false,
      authorizedClosets: [owner.closet],
      itemIds: [id1],
    });
    assert.deepEqual(guestFound, []);
  });

  test('(f) garment id lookup failure stops /synthesize and /jobs before counting a try or creating a row', async () => {
    let synthCalls = 0;
    const wrappedDb = wrapDb(db, {
      onGarmentSelectAll: () => {
        throw new Error('garment_lookup_boom');
      },
    });
    const { baseUrl } = await startRouterServer({
      db: wrappedDb,
      synthesizeVtonLookImpl: async () => {
        synthCalls += 1;
        return makeSuccessResult();
      },
    });
    const owner = await seedConsentedMember('lookup_err_create');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);

    const synthRes = await postJson(baseUrl, '/api/vton/synthesize', owner.token, {
      askId,
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      itemIds: [1],
    });
    assert.equal(synthRes.status, 500);
    assert.equal(synthCalls, 0);
    assert.equal(await db.prepare('SELECT id FROM vton_jobs WHERE id = ?').get(jobId), undefined);

    const jobsRes = await postJson(baseUrl, '/api/vton/jobs', owner.token, {
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      itemIds: [1],
    });
    assert.equal(jobsRes.status, 500);
    assert.equal(synthCalls, 0);
    const quota = await getUserAiQuotaSnapshot(db, {
      userId: owner.userId,
      role: 'member',
      subscriptionTier: 'free',
    });
    assert.equal(quota.vton.used, 0);
  });

  test('(g) garment_ids lookup error sends 500 on GET and closes the stream without sending the picture', async () => {
    const owner = await seedConsentedMember('lookup_err_read');
    const garmentId = await insertGarment(owner.closet, 'Read Err Shirt');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);
    assert.equal(
      await claimVtonAsk(db, {
        askId,
        userId: owner.userId,
        params: {},
        garmentIds: [garmentId],
      }),
      true
    );
    assert.equal(
      await finishVtonAsk(db, {
        askId,
        userId: owner.userId,
        status: 'completed',
        stageLabel: '가상 피팅이 완료되었어요',
        result: makeSuccessResult(),
      }),
      true
    );

    const wrappedDb = wrapDb(db, {
      onJobGarmentIdsGet: () => {
        throw new Error('garment_ids_read_boom');
      },
    });
    const { baseUrl } = await startRouterServer({ db: wrappedDb });

    const getRes = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(jobId)}`,
      owner.token
    );
    assert.equal(getRes.status, 500);
    assert.equal(getRes.text.includes('data:image'), false);

    const streamRes = await readSseDataEvents(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(jobId)}/stream`,
      owner.token
    );
    assert.equal(streamRes.events.length, 0);
    assert.equal(streamRes.raw.includes('data:image'), false);
  });

  test('(h) ensureVtonJobsTable adds garment_ids column to an existing table without it', async () => {
    const legacyPath = path.join(tempDir, 'legacy.db');
    const legacyAdapter = await createDatabaseAdapter({
      databaseUrl: '',
      dbPath: legacyPath,
      forceSqlJs: true,
    });
    try {
      await legacyAdapter.db.exec(`
        CREATE TABLE vton_jobs (
          id TEXT PRIMARY KEY,
          user_id INTEGER,
          status TEXT NOT NULL DEFAULT 'queued',
          progress_pct INTEGER NOT NULL DEFAULT 0,
          stage_label TEXT,
          payload_hash TEXT,
          result_json TEXT,
          error_message TEXT,
          quota_units INTEGER NOT NULL DEFAULT 0,
          quota_refunded INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await ensureVtonJobsTable(legacyAdapter.db);
      await ensureVtonJobsTable(legacyAdapter.db);
      const cols = (await legacyAdapter.db.prepare('PRAGMA table_info(vton_jobs)').all()) as Array<{
        name: string;
      }>;
      assert.equal(cols.some((col) => col.name === 'garment_ids'), true);
    } finally {
      legacyAdapter.closeAndFlush();
    }
  });
});
