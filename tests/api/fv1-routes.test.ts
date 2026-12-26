import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv1-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'fv1-api.db');

const dbMod = await import('../../server/db.js');
const rbacMod = await import('../../server/rbac.js');
const closetMod = await import('../../server/closetService.js');
const sessionMod = await import('../../server/sessionTokenStore.js');
const quotaMod = await import('../../server/aiQuotaService.js');
const vtonJobMod = await import('../../server/vtonJobService.js');
const vtonRouterMod = await import('../../server/vtonRouter.js');
const vtonQcMod = await import('../../server/vtonQcMiddleware.js');
const calendarRoutesMod = await import('../../server/routes/calendarRoutes.js');

const { default: db, initDb, closeAndFlushDatabase } = dbMod;
const { ensureRbacSchemaAndSeeds, assignUserRole } = rbacMod;
const { ensureUserPersonalAndWishlistClosets } = closetMod;
const { hashSessionToken } = sessionMod;
const { ensureAiQuotaTable } = quotaMod;
const { ensureVtonJobsTable, updateVtonJobState } = vtonJobMod;
const { createVtonRouter } = vtonRouterMod;
const { encodeRgbaToPngDataUrl } = vtonQcMod;
const { registerCalendarRoutes } = calendarRoutesMod;

await initDb();
await ensureRbacSchemaAndSeeds(db);
await ensureAiQuotaTable(db);
await ensureVtonJobsTable(db);

test.after(() => {
  closeAndFlushDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makePngDataUrl(width: number, height: number): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height * 4; i += 4) {
    rgba[i] = 255;
    rgba[i + 1] = 255;
    rgba[i + 2] = 255;
    rgba[i + 3] = 255;
  }
  return encodeRgbaToPngDataUrl(width, height, rgba);
}

function makeCorruptIdatPngDataUrl(width = 128, height = 128): string {
  const valid = makePngDataUrl(width, height);
  const b64 = valid.slice('data:image/png;base64,'.length);
  const buf = Buffer.from(b64, 'base64');
  const start = Math.min(buf.length - 16, 48);
  for (let i = start; i < buf.length - 12; i += 1) {
    buf[i] = (buf[i] ^ 0xff) & 0xff;
  }
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function createMemberWithSession(username: string): Promise<{
  userId: number;
  closetKey: string;
  token: string;
}> {
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const closetKey = `personal_${username}`;
  const inserted = await db
    .prepare(
      `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, verified_at, ai_processing_consent_at)
       VALUES (?, ?, 'not-used-in-test', ?, 'member', ?, ?, ?)`
    )
    .run(username, `${username}@example.test`, username, closetKey, nowIso, nowIso);
  const userId = Number(inserted.lastInsertRowid);
  const userRow = {
    id: userId,
    username,
    display_name: username,
    role: 'member',
    default_closet: closetKey,
    closet_name: `${username} closet`,
  };
  await ensureUserPersonalAndWishlistClosets(db, userRow);
  await assignUserRole(db, userId, 'member');
  const rawToken = crypto.randomBytes(24).toString('hex');
  await db
    .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashSessionToken(rawToken), userId, expiresIso);
  return { userId, closetKey, token: rawToken };
}

async function startServer(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function readUsedQuotaUnits(userId: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS used
       FROM ai_usage_logs
       WHERE user_id = ? AND feature = 'vton_synthesize'`
    )
    .get(String(userId));
  return Number(row?.used || 0);
}

test('FV1 #3 & #4 API: /api/vton/synthesize invalidates cache and refunds quota once for broken/too-small single-shot images', async () => {
  const invalidated: string[] = [];
  let nextImage = 'not-a-data-url';
  let nextLayout = 'turnaround_4x2';

  const app = express();
  app.use(
    '/api/vton',
    createVtonRouter({
      db,
      maxQcAttempts: 1,
      qcLogFilePath: path.join(tmpDir, 'api-qc.log'),
      invalidateVtonCacheImpl: async (key: string) => {
        invalidated.push(key);
      },
      synthesizeVtonLookImpl: async () => ({
        ok: true,
        provider: 'gemini-vton',
        geminiUsed: true,
        layout: nextLayout,
        cacheKey: 'u-999/combo-0000000000000000000000000000000000000000000000000000000000000003',
        compositeImageUrl: nextImage,
        handedness: 'right',
      }),
    })
  );

  const srv = await startServer(app);
  try {
    const cases = [
      { user: 'fv1_vton_refund_1', img: 'not-a-data-url', layout: 'turnaround_4x2', turnaroundSheet: true, singleAngleRepair: false },
      { user: 'fv1_vton_refund_2', img: makePngDataUrl(32, 32), layout: 'turnaround_4x2', turnaroundSheet: true, singleAngleRepair: false },
      { user: 'fv1_vton_refund_3', img: makeCorruptIdatPngDataUrl(128, 128), layout: 'turnaround_4x2', turnaroundSheet: true, singleAngleRepair: false },
      { user: 'fv1_vton_refund_4', img: makeCorruptIdatPngDataUrl(128, 128), layout: 'single', turnaroundSheet: false, singleAngleRepair: true },
    ];
    for (const tc of cases) {
      const member = await createMemberWithSession(tc.user);
      nextImage = tc.img;
      nextLayout = tc.layout;
      const beforeInvalidated = invalidated.length;
      const resp = await fetch(`${srv.baseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${member.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          slots: { top: { id: 1, name: 'White Tee', category: 'top' } },
          turnaroundSheet: tc.turnaroundSheet,
          singleAngleRepair: tc.singleAngleRepair,
          ...(tc.turnaroundSheet ? { turnaroundLayout: 'turnaround_4x2' } : { viewAngleDeg: 0 }),
        }),
      });
      assert.equal(resp.status, 200);
      const body = (await resp.json()) as Record<string, any>;
      assert.equal(body.provider, 'flatlay-fallback');
      assert.equal(body.geminiUsed, false);
      assert.equal(body.compositeImageUrl, null);
      assert.equal(body.quotaRefunded, true);
      assert.equal(invalidated.length, beforeInvalidated + 1);
      assert.equal(await readUsedQuotaUnits(member.userId), 0);
    }
  } finally {
    await srv.close();
  }
});

test('FV1 #6 API: PATCH /api/calendar/:id only changes items when item_ids is sent or outfit_id really changes', async () => {
  const member = await createMemberWithSession('fv1_calendar_patch');

  const insertGarment = db.prepare(
    `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
     VALUES (?, ?, 'top', 'tshirt', 'White', '#FFFFFF', '/seed/test.webp', 'active')`
  );
  const g1 = Number((await insertGarment.run(member.closetKey, 'Tee 1')).lastInsertRowid);
  const g2 = Number((await insertGarment.run(member.closetKey, 'Tee 2')).lastInsertRowid);
  const g3 = Number((await insertGarment.run(member.closetKey, 'Tee 3')).lastInsertRowid);

  // Outfit 1 originally had [g1, g2], then was later edited to [g1, g2, g3].
  const outfit1 = Number(
    (
      await db
        .prepare('INSERT INTO outfits (closet_owner, title, item_ids) VALUES (?, ?, ?)')
        .run(member.closetKey, 'Outfit 1', JSON.stringify([g1, g2, g3]))
    ).lastInsertRowid
  );
  const outfit2 = Number(
    (
      await db
        .prepare('INSERT INTO outfits (closet_owner, title, item_ids) VALUES (?, ?, ?)')
        .run(member.closetKey, 'Outfit 2', JSON.stringify([g3]))
    ).lastInsertRowid
  );

  const logId = Number(
    (
      await db
        .prepare(
          `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, status)
           VALUES (?, '2026-12-01', ?, ?, 'planned')`
        )
        .run(member.closetKey, outfit1, JSON.stringify([g1, g2]))
    ).lastInsertRowid
  );

  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerCalendarRoutes(router, {
    requireStrictUserAuth: (req: any, _res: any, next: () => void) => {
      req.user = { id: member.userId, role: 'member', default_closet: member.closetKey };
      req.userClosetAuth = {
        allReadable: [member.closetKey],
        writable: [member.closetKey],
        realClosets: [member.closetKey],
      };
      next();
    },
    requirePermission: () => (_req: any, _res: any, next: () => void) => next(),
    resolveAuthorizedClosets: () => ({ closets: [member.closetKey] }),
    buildClosetInClause: (closets: string[], col: string) => ({
      clause: `${col} IN (${closets.map(() => '?').join(',')})`,
      params: closets,
    }),
    parseGarmentRow: (row: any) => row,
    safeParseJsonArray: (raw: unknown, fallback: any[]) => {
      if (Array.isArray(raw)) return raw;
      try {
        const parsed = JSON.parse(String(raw || '[]'));
        return Array.isArray(parsed) ? parsed : fallback;
      } catch {
        return fallback;
      }
    },
    escapeIcsText: (v: unknown) => String(v || ''),
    canWriteClosetOwner: (_req: any, owner: string) => owner === member.closetKey,
  });
  app.use('/api', router);

  const srv = await startServer(app);
  try {
    // 1. PATCH with status only must keep [g1, g2] without merging outfit1's new g3.
    const statusResp = await fetch(`${srv.baseUrl}/api/calendar/${logId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'worn' }),
    });
    assert.equal(statusResp.status, 200);
    const statusBody = (await statusResp.json()) as Record<string, any>;
    assert.deepEqual(statusBody.log.item_ids, [g1, g2]);

    // 2. PATCH with the same outfit_id must also keep [g1, g2].
    const sameOutfitResp = await fetch(`${srv.baseUrl}/api/calendar/${logId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outfit_id: outfit1 }),
    });
    assert.equal(sameOutfitResp.status, 200);
    const sameOutfitBody = (await sameOutfitResp.json()) as Record<string, any>;
    assert.deepEqual(sameOutfitBody.log.item_ids, [g1, g2]);

    // 3. PATCH changing outfit_id to outfit2 pulls outfit2's item g3.
    const changeOutfitResp = await fetch(`${srv.baseUrl}/api/calendar/${logId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outfit_id: outfit2 }),
    });
    assert.equal(changeOutfitResp.status, 200);
    const changeOutfitBody = (await changeOutfitResp.json()) as Record<string, any>;
    assert.ok(changeOutfitBody.log.item_ids.includes(g3));

    // 4. PATCH naming item_ids sets item_ids explicitly.
    const itemsResp = await fetch(`${srv.baseUrl}/api/calendar/${logId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item_ids: [g1] }),
    });
    assert.equal(itemsResp.status, 200);
    const itemsBody = (await itemsResp.json()) as Record<string, any>;
    assert.deepEqual(itemsBody.log.item_ids, [g1]);
  } finally {
    await srv.close();
  }
});

test('FV1 #7 API: /api/vton/jobs/:id/stream re-reads after subscribing, closes on completion, and closes after idle timeout', async () => {
  const member = await createMemberWithSession('fv1_stream');
  const nowIso = new Date().toISOString();

  const insertJob = async (jobId: string, status: string, progressPct: number) => {
    await db
      .prepare(
        `INSERT INTO vton_jobs (id, user_id, status, progress_pct, stage_label, quota_units, quota_refunded, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'testing', 0, 0, ?, ?)`
      )
      .run(jobId, member.userId, status, progressPct, nowIso, nowIso);
  };

  // Case A: job completes between initial read and post-subscribe re-read
  const raceJobId = 'vton_fv1_race';
  await insertJob(raceJobId, 'running', 35);
  let raceReads = 0;
  const raceDbProxy = {
    dialect: db.dialect,
    exec: (...args: any[]) => db.exec(...args),
    transaction: (...args: any[]) => db.transaction(...args),
    prepare(sql: string) {
      const stmt = db.prepare(sql);
      if (sql.includes('FROM vton_jobs WHERE id = ?')) {
        return {
          all: (...params: any[]) => stmt.all(...params),
          run: (...params: any[]) => stmt.run(...params),
          async get(...params: any[]) {
            const row = await stmt.get(...params);
            if (row && params[0] === raceJobId) {
              raceReads += 1;
              if (raceReads >= 2) {
                return { ...row, status: 'completed', progress_pct: 100, updated_at: `${nowIso}_done` };
              }
            }
            return row;
          },
        };
      }
      return stmt;
    },
  };

  const app = express();
  app.use(
    '/api/vton',
    createVtonRouter({
      db: raceDbProxy,
      jobStreamIdleTimeoutMs: 80,
      qcLogFilePath: path.join(tmpDir, 'stream-qc.log'),
    })
  );

  const srv = await startServer(app);
  try {
    const raceResp = await fetch(`${srv.baseUrl}/api/vton/jobs/${raceJobId}/stream`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(raceResp.status, 200);
    const raceText = await raceResp.text();
    assert.ok(raceReads >= 2, 'stream must re-read job after subscribing');
    assert.match(raceText, /"status":"running"/);
    assert.match(raceText, /"status":"completed"/);

    // Case B: job completes via live update event and ends stream cleanly
    const liveJobId = 'vton_fv1_live';
    await insertJob(liveJobId, 'running', 25);
    const liveResp = await fetch(`${srv.baseUrl}/api/vton/jobs/${liveJobId}/stream`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(liveResp.status, 200);
    assert.ok(liveResp.body);
    const reader = liveResp.body.getReader();
    const decoder = new TextDecoder();
    let liveText = '';
    const firstChunk = await reader.read();
    liveText += decoder.decode(firstChunk.value, { stream: true });
    assert.match(liveText, /"status":"running"/);
    await updateVtonJobState(db, liveJobId, {
      status: 'completed',
      progressPct: 100,
      stageLabel: 'done',
      result: { ok: true, geminiUsed: true, compositeImageUrl: makePngDataUrl(64, 64) },
    });
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      liveText += decoder.decode(chunk.value, { stream: true });
    }
    liveText += decoder.decode();
    assert.match(liveText, /"status":"completed"/);

    // Case C: job sends no updates and stream ends after idle timeout
    const idleJobId = 'vton_fv1_idle';
    await insertJob(idleJobId, 'running', 20);
    const startedAt = Date.now();
    const idleResp = await fetch(`${srv.baseUrl}/api/vton/jobs/${idleJobId}/stream`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    const idleText = await idleResp.text();
    const elapsedMs = Date.now() - startedAt;
    assert.match(idleText, /"status":"running"/);
    assert.doesNotMatch(idleText, /"status":"completed"/);
    assert.ok(elapsedMs >= 60 && elapsedMs < 2000, `expected idle close near 80ms, got ${elapsedMs}ms`);
  } finally {
    await srv.close();
  }
});
