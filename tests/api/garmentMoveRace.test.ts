// API tests for concurrent garment moves, lock ordering, stale invitations, upload cleanup, and wishlist double-buy.
import { AsyncLocalStorage } from 'node:async_hooks';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-garment-move-race-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-garment-move-race.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  closetServiceMod,
  authenticityMod,
  partnerRegistryMod,
  possessionMod,
  lifeServiceMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/closetService.js'),
  import('../../server/authenticity/authenticityService.js'),
  import('../../server/authenticity/partnerRegistry.js'),
  import('../../server/possessionProofService.js'),
  import('../../server/garmentLifeEventService.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const EXPIRED_INVITE_MESSAGE_KO = '만료된 초대 링크입니다. 새 초대를 요청해 주세요.';

interface UserCtx {
  id: number;
  username: string;
  token: string;
  defaultCloset: string;
  row: Record<string, unknown>;
}

interface DbStatement {
  get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
  all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
  run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
}

interface DbLike {
  dialect: string;
  exec: (sql: string) => Promise<void>;
  prepare: (sql: string) => DbStatement;
  transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T>;
}

interface StorageLike {
  putUpload: (
    filename: string,
    buffer: Buffer,
    contentType?: string
  ) => Promise<{ url: string; storage: string; key: string }>;
  deleteUpload: (filename: string) => Promise<unknown>;
}

interface ApiResp {
  status: number;
  json: Record<string, unknown>;
}

const db = dbMod.default as unknown as DbLike;
const storage = dbMod.storage as unknown as StorageLike;
const {
  CLOSET_ACCESS_REVOKED_CODE,
  GARMENT_WRITE_CONFLICT_CODE,
  OUTFIT_MOVE_CHOICE_NEEDED_CODE,
  WISHLIST_PROMOTE_CONFLICT_CODE,
  acceptClosetInvitation,
  leaveSharedCloset,
  promoteWishlistGarmentToCloset,
  removeClosetMember,
  revokeClosetInvitation,
  withGarmentWrite,
} = closetServiceMod;
const { createAuthenticitySubmission, submitAdditionalAuthenticityPhotos } = authenticityMod;
const { getRequiredAnglesForCategory } = partnerRegistryMod;
const { computeBufferSha256, decodeImageDataUrl, signPossessionProofToken } = possessionMod;
const { getSeoulTodayIso } = lifeServiceMod;

describe('Garment move races, lock ordering, invitations, upload cleanup, and wishlist promotion', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let owner!: UserCtx;
  let editor!: UserCtx;
  let invitee!: UserCtx;
  let sharedClosetKey = '';
  let sharedClosetId = 0;
  let sharedClosetKey2 = '';
  let sharedClosetId2 = 0;

  const origPrepare = db.prepare.bind(db);
  const origTransaction = db.transaction.bind(db);
  const origDialect = db.dialect;
  const origPutUpload = storage.putUpload.bind(storage);
  const origDeleteUpload = storage.deleteUpload.bind(storage);
  const uploadedUrls = new Set<string>();

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown
  ): Promise<ApiResp> {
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

  async function createUser(username: string): Promise<UserCtx> {
    const password = 'RaceUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as { id: number; defaultCloset: string };
    const row = await origPrepare('SELECT * FROM users WHERE id = ?').get(Number(user.id));
    assert.ok(row);
    return {
      id: Number(user.id),
      username,
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
      row,
    };
  }

  async function createSharedClosetWithEditor(name: string): Promise<{ key: string; id: number }> {
    const created = await api('POST', '/closets', owner.token, { name });
    assert.equal(created.status, 201);
    const closet = created.json.closet as { id: number; closetKey: string };
    const invite = await api('POST', '/closets/invitations', owner.token, {
      closetKey: closet.closetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(invite.status, 201);
    const rawToken = decodeURIComponent(String(invite.json.invitePath || '').split('/invite/')[1] || '');
    const accept = await api('POST', `/closets/invitations/${rawToken}/accept`, editor.token);
    assert.equal(accept.status, 200);
    return { key: closet.closetKey, id: Number(closet.id) };
  }

  async function restoreEditorRole(closetId: number): Promise<void> {
    await origPrepare(
      `INSERT INTO closet_members (closet_id, user_id, role, display_label)
       VALUES (?, ?, 'editor', ?)
       ON CONFLICT(closet_id, user_id) DO UPDATE SET role = 'editor'`
    ).run(closetId, editor.id, editor.username);
  }

  async function createGarment(
    closetOwner: string,
    name: string,
    token: string,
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

  async function mintVerifiedProof(
    userId: number,
    purpose: 'possession_verify' | 'authenticity_check',
    garmentId: number
  ): Promise<{ challengeId: string; token: string }> {
    const decoded = decodeImageDataUrl(TINY_PNG_DATA_URL);
    assert.ok(decoded);
    const imageSha256 = computeBufferSha256(decoded.buffer);
    const challengeId = `chl_${purpose}_${garmentId}_${Math.random().toString(36).slice(2, 10)}`;
    const expiresAt = new Date(Date.now() + 120_000).toISOString();
    await origPrepare(
      `INSERT INTO capture_proof_challenges (
         challenge_id, user_id, purpose, garment_id, nonce, motion_prompt_code,
         status, image_sha256, expires_at
       ) VALUES (?, ?, ?, ?, 'nonce-test', 'tilt_left', 'verified', ?, ?)`
    ).run(challengeId, userId, purpose, garmentId, imageSha256, expiresAt);
    const token = signPossessionProofToken({
      challengeId,
      userId,
      purpose,
      garmentId,
      imageSha256,
    });
    return { challengeId, token };
  }

  async function withExternalMoveOnMatch<T>(
    garmentId: number,
    targetCloset: string,
    phase: 'run' | 'get',
    matchSql: (sql: string) => boolean,
    fn: () => Promise<T>
  ): Promise<T> {
    let triggered = false;
    let movedExternally = false;
    const applyMove = async (): Promise<void> => {
      await origPrepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(
        targetCloset,
        garmentId
      );
    };

    db.transaction = (async <U>(txFn: (tx: unknown) => Promise<U>): Promise<U> => {
      if (movedExternally) {
        await applyMove();
      }
      return origTransaction(txFn);
    }) as DbLike['transaction'];

    db.prepare = (sql: string): DbStatement => {
      const stmt = origPrepare(sql);
      if (!matchSql(sql)) return stmt;
      return {
        get: async (...params: unknown[]) => {
          if (!triggered && phase === 'get') {
            triggered = true;
            movedExternally = true;
            await applyMove();
          }
          return stmt.get(...params);
        },
        all: (...params: unknown[]) => stmt.all(...params),
        run: async (...params: unknown[]) => {
          if (!triggered && phase === 'run') {
            triggered = true;
            movedExternally = true;
            await applyMove();
          }
          return stmt.run(...params);
        },
      };
    };

    try {
      return await fn();
    } finally {
      db.prepare = origPrepare;
      db.transaction = origTransaction;
    }
  }

  async function withPostgresLockSpy<T>(
    fn: (attempts: string[][]) => Promise<T>,
    options: {
      onLockQuery?: (sql: string) => Promise<void>;
      reapplyBeforeRetryTx?: () => Promise<void>;
    } = {}
  ): Promise<{ result: T; attempts: string[][] }> {
    const attempts: string[][] = [];
    const attemptStore = new AsyncLocalStorage<string[]>();
    let retryCount = 0;

    db.dialect = 'postgres';
    db.transaction = (async <U>(txFn: (tx: unknown) => Promise<U>): Promise<U> => {
      if (retryCount > 0 && options.reapplyBeforeRetryTx) {
        await options.reapplyBeforeRetryTx();
      }
      retryCount += 1;
      const attempt: string[] = [];
      attempts.push(attempt);
      return origTransaction((tx) => attemptStore.run(attempt, () => txFn(tx)));
    }) as DbLike['transaction'];

    db.prepare = (sql: string): DbStatement => {
      const isLockSql = /\bFOR\s+(?:UPDATE|SHARE)\b/i.test(sql);
      const sqliteSql = sql.replace(/\s+FOR\s+(?:UPDATE|SHARE)(?:\s+OF\s+[a-zA-Z0-9_]+)?/gi, '');
      const stmt = origPrepare(sqliteSql);
      if (!isLockSql) return stmt;
      return {
        get: async (...params: unknown[]) => {
          if (options.onLockQuery) await options.onLockQuery(sql);
          const active = attemptStore.getStore();
          if (active) active.push(sql);
          return stmt.get(...params);
        },
        all: async (...params: unknown[]) => {
          if (options.onLockQuery) await options.onLockQuery(sql);
          const active = attemptStore.getStore();
          if (active) active.push(sql);
          return stmt.all(...params);
        },
        run: (...params: unknown[]) => stmt.run(...params),
      };
    };

    try {
      const result = await fn(attempts);
      return { result, attempts };
    } finally {
      db.dialect = origDialect;
      db.prepare = origPrepare;
      db.transaction = origTransaction;
    }
  }

  async function assertPendingDeletionFor(uploadUrl: string): Promise<void> {
    assert.ok(uploadUrl.startsWith('/uploads/'), `Expected /uploads/ URL, got ${uploadUrl}`);
    const expectedKey = `uploads/${path.basename(uploadUrl)}`;
    const row = await origPrepare(
      'SELECT storage_key FROM pending_storage_deletions WHERE storage_key = ?'
    ).get(expectedKey);
    assert.equal(row?.storage_key, expectedKey);
  }

  function assertMemberLockedBeforeGarment(attempts: string[][]): void {
    assert.ok(attempts.length > 0, 'Expected at least one transaction attempt');
    for (const locks of attempts) {
      let sawGarmentLock = false;
      for (const sql of locks) {
        if (/\bFROM\s+garments\b/i.test(sql) && /\bFOR\s+UPDATE\b/i.test(sql)) {
          sawGarmentLock = true;
        }
        if (/\bFROM\s+closet_members\b/i.test(sql) && /\bFOR\s+(?:SHARE|UPDATE)\b/i.test(sql)) {
          assert.equal(
            sawGarmentLock,
            false,
            `Member row locked after garment row in same tx: ${locks.join(' | ')}`
          );
        }
      }
    }
  }

  before(async () => {
    storage.putUpload = async (filename, buffer, contentType) => {
      const stored = await origPutUpload(filename, buffer, contentType);
      if (stored?.url) uploadedUrls.add(stored.url);
      return stored;
    };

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

    owner = await createUser('race_owner_u');
    editor = await createUser('race_editor_u');
    invitee = await createUser('race_invitee_u');

    const c1 = await createSharedClosetWithEditor('Race Shared 1');
    sharedClosetKey = c1.key;
    sharedClosetId = c1.id;

    const c2 = await createSharedClosetWithEditor('Race Shared 2');
    sharedClosetKey2 = c2.key;
    sharedClosetId2 = c2.id;

    await origPrepare(
      `INSERT OR IGNORE INTO user_progression (user_id, level, total_xp, active_title, backfilled_at)
       VALUES (?, 12, 5000, 'curator', ?)`
    ).run(editor.id, new Date().toISOString());
    await origPrepare(
      `INSERT OR IGNORE INTO user_skill_allocations (user_id, skill_id, rank)
       VALUES (?, 'archivist_runeword_forging', 1)`
    ).run(editor.id);
  });

  after(async () => {
    db.dialect = origDialect;
    db.prepare = origPrepare;
    db.transaction = origTransaction;
    storage.putUpload = origPutUpload;
    storage.deleteUpload = origDeleteUpload;
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    for (const url of uploadedUrls) {
      await origDeleteUpload(path.basename(url)).catch(() => {});
    }
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Point 1: refuses writes across all garment endpoints when the garment moves to the owner personal closet', async () => {
    interface Point1Case {
      name: string;
      matchSql: (sql: string) => boolean;
      setup: (gid: number) => Promise<Record<string, unknown>>;
      execute: (gid: number, ctx: Record<string, unknown>) => Promise<ApiResp>;
      verifyUnchanged: (gid: number, ctx: Record<string, unknown>) => Promise<void>;
    }

    const cases: Point1Case[] = [
      {
        name: 'PATCH /garments/:id',
        matchSql: (sql) => /UPDATE\s+garments\s+SET\s+name\s*=/i.test(sql),
        setup: async () => ({}),
        execute: (gid) => api('PATCH', `/garments/${gid}`, editor.token, { name: '이동 후 수정 금지' }),
        verifyUnchanged: async (gid) => {
          const row = await origPrepare('SELECT name, closet_owner FROM garments WHERE id = ?').get(gid);
          assert.equal(row?.closet_owner, owner.defaultCloset);
          assert.equal(row?.name, '이동 테스트 의류');
        },
      },
      {
        name: 'POST /garments/:id/wear',
        matchSql: (sql) => /UPDATE\s+garments\s+SET\s+wear_count\s*=/i.test(sql),
        setup: async () => ({}),
        execute: (gid) => api('POST', `/garments/${gid}/wear`, editor.token),
        verifyUnchanged: async (gid) => {
          const row = await origPrepare('SELECT wear_count, closet_owner FROM garments WHERE id = ?').get(gid);
          assert.equal(row?.closet_owner, owner.defaultCloset);
          assert.equal(Number(row?.wear_count), 0);
        },
      },
      {
        name: 'DELETE /garments/:id',
        matchSql: (sql) => /DELETE\s+FROM\s+garments\s+WHERE\s+id\s*=/i.test(sql),
        setup: async (gid) => {
          const lifeRes = await api('POST', `/garments/${gid}/life`, editor.token, {
            kind: 'wash',
            eventDate: lifeServiceMod.getSeoulTodayIso(),
            method: 'home',
          });
          assert.equal(lifeRes.status, 201);
          return {};
        },
        execute: (gid) => api('DELETE', `/garments/${gid}`, editor.token),
        verifyUnchanged: async (gid) => {
          const row = await origPrepare('SELECT id, closet_owner FROM garments WHERE id = ?').get(gid);
          assert.ok(row, 'Garment must remain intact after move');
          assert.equal(row.closet_owner, owner.defaultCloset);
          const lifeCnt = await origPrepare(
            'SELECT COUNT(*) AS cnt FROM garment_life_events WHERE garment_id = ?'
          ).get(gid);
          assert.equal(Number(lifeCnt?.cnt), 1, 'Life event delete must roll back');
        },
      },
      {
        name: 'POST /garments/:id/verify-possession',
        matchSql: (sql) => /UPDATE\s+garments\s+SET\s+possession_verified\s*=\s*1/i.test(sql),
        setup: async (gid) => {
          const proof = await mintVerifiedProof(editor.id, 'possession_verify', gid);
          return { proof };
        },
        execute: (gid, ctx) => {
          const proof = ctx.proof as { token: string };
          return api('POST', `/garments/${gid}/verify-possession`, editor.token, {
            captureProofToken: proof.token,
          });
        },
        verifyUnchanged: async (gid, ctx) => {
          const proof = ctx.proof as { challengeId: string };
          const row = await origPrepare(
            'SELECT possession_verified, closet_owner FROM garments WHERE id = ?'
          ).get(gid);
          assert.equal(row?.closet_owner, owner.defaultCloset);
          assert.equal(Number(row?.possession_verified || 0), 0);
          const challenge = await origPrepare(
            'SELECT status FROM capture_proof_challenges WHERE challenge_id = ?'
          ).get(proof.challengeId);
          assert.equal(challenge?.status, 'verified');
        },
      },
      {
        name: 'PATCH /authenticity/garments/:garmentId/inscription',
        matchSql: (sql) => /UPDATE\s+garments\s+SET\s+custom_rune_note\s*=/i.test(sql),
        setup: async (gid) => {
          await origPrepare(
            "UPDATE garments SET authenticity_status = 'authentic' WHERE id = ?"
          ).run(gid);
          return {};
        },
        execute: (gid) =>
          api('PATCH', `/authenticity/garments/${gid}/inscription`, editor.token, {
            inscription: '이동 후 각인 금지',
          }),
        verifyUnchanged: async (gid) => {
          const row = await origPrepare(
            'SELECT custom_rune_note, closet_owner FROM garments WHERE id = ?'
          ).get(gid);
          assert.equal(row?.closet_owner, owner.defaultCloset);
          assert.equal(String(row?.custom_rune_note || ''), '');
        },
      },
      {
        name: 'submitAdditionalAuthenticityPhotos (must not dispatch externally)',
        matchSql: (sql) => /UPDATE\s+garments\s+SET\s+authenticity_status\s*=\s*'pending'/i.test(sql),
        setup: async (gid) => {
          const proof = await mintVerifiedProof(editor.id, 'authenticity_check', gid);
          const nowIso = new Date().toISOString();
          const ins = await origPrepare(
            `INSERT INTO authenticity_submissions (
               submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode,
               partner_order_id, period_ym, status, additional_angles_requested_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, 'legitgrails', 'live', 'ext-order-1', '2026-12', 'additional_photos_needed', '["zipper"]', ?, ?)`
          ).run(`sub_race_${gid}`, editor.id, gid, sharedClosetKey, nowIso, nowIso);
          const submissionId = Number(ins.lastInsertRowid);
          await origPrepare(
            "UPDATE garments SET authenticity_status = 'action_required', authenticity_submission_id = ? WHERE id = ?"
          ).run(submissionId, gid);
          return { submissionId, proof, fetchCalls: 0 };
        },
        execute: async (_gid, ctx) => {
          const proof = ctx.proof as { token: string };
          const outcome = await submitAdditionalAuthenticityPhotos(db, {
            user: {
              id: editor.id,
              role: 'member',
              defaultCloset: editor.defaultCloset,
            },
            submissionId: Number(ctx.submissionId),
            capturedAngles: [
              {
                angleKey: 'zipper',
                labelKo: '지퍼 디테일',
                imageDataUrl: TINY_PNG_DATA_URL,
                possessionProofToken: proof.token,
              },
            ],
            env: {
              LEGITGRAILS_API_KEY: 'test-lg-api-key-123456',
              LEGITGRAILS_API_URL: 'https://api.legitgrails.com/v1/orders',
            },
            fetchImpl: (async () => {
              ctx.fetchCalls = Number(ctx.fetchCalls) + 1;
              return new Response(JSON.stringify({ ok: true }), { status: 200 });
            }) as typeof globalThis.fetch,
          });
          return {
            status: Number(outcome.status || 0),
            json: outcome as unknown as Record<string, unknown>,
          };
        },
        verifyUnchanged: async (gid, ctx) => {
          const proof = ctx.proof as { challengeId: string };
          assert.equal(Number(ctx.fetchCalls), 0, 'External partner API must not be called');
          const gRow = await origPrepare(
            'SELECT closet_owner, authenticity_status FROM garments WHERE id = ?'
          ).get(gid);
          assert.equal(gRow?.closet_owner, owner.defaultCloset);
          assert.equal(gRow?.authenticity_status, 'action_required');
          const subRow = await origPrepare(
            'SELECT status FROM authenticity_submissions WHERE id = ?'
          ).get(Number(ctx.submissionId));
          assert.equal(subRow?.status, 'additional_photos_needed');
          const challenge = await origPrepare(
            'SELECT status FROM capture_proof_challenges WHERE challenge_id = ?'
          ).get(proof.challengeId);
          assert.equal(challenge?.status, 'verified');
        },
      },
    ];

    for (const tc of cases) {
      await restoreEditorRole(sharedClosetId);
      const gid = await createGarment(sharedClosetKey, '이동 테스트 의류', owner.token);
      const ctx = await tc.setup(gid);
      const res = await withExternalMoveOnMatch(gid, owner.defaultCloset, 'run', tc.matchSql, () =>
        tc.execute(gid, ctx)
      );
      assert.equal(res.status, 403, `${tc.name} expected 403, got ${res.status}`);
      assert.equal(res.json.code, CLOSET_ACCESS_REVOKED_CODE, `${tc.name} expected revoked code`);
      await tc.verifyUnchanged(gid, ctx);
    }

    // Repeated moves across all 3 attempts must return 409 GARMENT_MOVED_CONFLICT.
    const flapGid = await createGarment(sharedClosetKey, '연속 이동 의류', owner.token);
    db.prepare = (sql: string): DbStatement => {
      const stmt = origPrepare(sql);
      if (!/SELECT\s+\*\s+FROM\s+garments\s+WHERE\s+id\s*=/i.test(sql)) return stmt;
      return {
        ...stmt,
        get: async (...params: unknown[]) => {
          // Each attempt rolls back the move, so moving to sharedClosetKey2 mismatches every time.
          await origPrepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(
            sharedClosetKey2,
            flapGid
          );
          return stmt.get(...params);
        },
      };
    };
    try {
      await assert.rejects(
        () =>
          withGarmentWrite(
            db,
            { user: { id: editor.id, role: 'member', defaultCloset: editor.defaultCloset } },
            flapGid,
            async () => 'should-not-commit'
          ),
        (err: unknown) => {
          const e = err as { status?: number; code?: string };
          return e.status === 409 && e.code === GARMENT_WRITE_CONFLICT_CODE;
        }
      );
    } finally {
      db.prepare = origPrepare;
    }
  });

  it('Point 2: locks closet_members before garments on PostgreSQL dialect across authenticity and life-event writes', async () => {
    await restoreEditorRole(sharedClosetId);
    await restoreEditorRole(sharedClosetId2);

    interface LockCase {
      name: string;
      prepare: () => Promise<{ gid: number; extra: Record<string, unknown> }>;
      run: (gid: number, extra: Record<string, unknown>) => Promise<void>;
    }

    const lockCases: LockCase[] = [
      {
        name: 'createAuthenticitySubmission',
        prepare: async () => {
          const gid = await createGarment(sharedClosetKey, '감정 락 순서 의류', owner.token);
          const reqAngles = [...getRequiredAnglesForCategory('top', 'shirt')];
          const capturedAngles = [];
          for (const angle of reqAngles) {
            const proof = await mintVerifiedProof(editor.id, 'authenticity_check', gid);
            capturedAngles.push({
              angleKey: angle.key,
              imageDataUrl: TINY_PNG_DATA_URL,
              possessionProofToken: proof.token,
            });
          }
          return { gid, extra: { capturedAngles } };
        },
        run: async (gid, extra) => {
          const outcome = await createAuthenticitySubmission(db, {
            user: {
              id: editor.id,
              role: 'member',
              defaultCloset: editor.defaultCloset,
            },
            authorizedClosets: [editor.defaultCloset, sharedClosetKey, sharedClosetKey2],
            garmentId: gid,
            partnerId: 'legitgrails',
            turnaroundTier: 'standard',
            capturedAngles: extra.capturedAngles as Array<{
              angleKey: string;
              imageDataUrl: string;
              possessionProofToken?: string;
            }>,
          });
          assert.equal(outcome.ok, true);
          const row = await origPrepare(
            'SELECT closet_owner FROM authenticity_submissions WHERE id = ?'
          ).get(Number((outcome.submission as { id: number }).id));
          assert.equal(row?.closet_owner, sharedClosetKey2);
        },
      },
      {
        name: 'POST /garments/:id/life',
        prepare: async () => ({
          gid: await createGarment(sharedClosetKey, '세탁 락 순서 의류', owner.token),
          extra: {},
        }),
        run: async (gid) => {
          const res = await api('POST', `/garments/${gid}/life`, editor.token, {
            kind: 'wash',
            eventDate: lifeServiceMod.getSeoulTodayIso(),
            method: 'home',
          });
          assert.equal(res.status, 201);
        },
      },
      {
        name: 'DELETE /garments/:id/life/:eventId',
        prepare: async () => {
          const gid = await createGarment(sharedClosetKey, '세탁 삭제 락 순서 의류', owner.token);
          const res = await api('POST', `/garments/${gid}/life`, editor.token, {
            kind: 'wash',
            eventDate: lifeServiceMod.getSeoulTodayIso(),
            method: 'home',
          });
          assert.equal(res.status, 201);
          const eventId = String((res.json.event as { id: string }).id);
          return { gid, extra: { eventId } };
        },
        run: async (gid, extra) => {
          const res = await api(
            'DELETE',
            `/garments/${gid}/life/${String(extra.eventId)}`,
            editor.token
          );
          assert.equal(res.status, 200);
        },
      },
    ];

    for (const tc of lockCases) {
      const { gid, extra } = await tc.prepare();
      let moved = false;
      const { attempts } = await withPostgresLockSpy(() => tc.run(gid, extra), {
        onLockQuery: async (sql) => {
          if (!moved && /\bFROM\s+garments\b/i.test(sql) && /\bFOR\s+UPDATE\b/i.test(sql)) {
            moved = true;
            await origPrepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(
              sharedClosetKey2,
              gid
            );
          }
        },
        reapplyBeforeRetryTx: async () => {
          if (moved) {
            await origPrepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(
              sharedClosetKey2,
              gid
            );
          }
        },
      });
      assertMemberLockedBeforeGarment(attempts);
    }
  });

  it('Point 3: rejects pending invitations from removed or demoted inviters as expired while keeping the row', async () => {
    const cases: Array<{
      name: string;
      revokeRight: () => Promise<void>;
    }> = [
      {
        name: 'removed inviter',
        revokeRight: async () => {
          const res = await removeClosetMember(db, owner.row, sharedClosetKey, editor.id);
          assert.equal(res.ok, true);
        },
      },
      {
        name: 'demoted viewer inviter',
        revokeRight: async () => {
          await origPrepare(
            "UPDATE closet_members SET role = 'viewer' WHERE closet_id = ? AND user_id = ?"
          ).run(sharedClosetId, editor.id);
        },
      },
    ];

    for (const tc of cases) {
      await restoreEditorRole(sharedClosetId);
      const inviteRes = await api('POST', '/closets/invitations', editor.token, {
        closetKey: sharedClosetKey,
        mode: 'invite',
        channel: 'link',
      });
      assert.equal(inviteRes.status, 201);
      const invitationId = Number((inviteRes.json.invitation as { id: number }).id);
      const rawToken = decodeURIComponent(
        String(inviteRes.json.invitePath || '').split('/invite/')[1] || ''
      );

      await tc.revokeRight();

      const beforeRow = await origPrepare(
        'SELECT status FROM closet_invitations WHERE id = ?'
      ).get(invitationId);
      assert.equal(beforeRow?.status, 'pending', `${tc.name}: row must stay pending`);

      const acceptRes = await api('POST', `/closets/invitations/${rawToken}/accept`, invitee.token);
      assert.equal(acceptRes.status, 410, `${tc.name}: expected 410`);
      assert.equal(acceptRes.json.error, EXPIRED_INVITE_MESSAGE_KO);

      const membership = await origPrepare(
        'SELECT 1 FROM closet_members WHERE closet_id = ? AND user_id = ?'
      ).get(sharedClosetId, invitee.id);
      assert.equal(membership, undefined, `${tc.name}: invitee must not be added`);

      const afterRow = await origPrepare(
        'SELECT status FROM closet_invitations WHERE id = ?'
      ).get(invitationId);
      assert.equal(afterRow?.status, 'pending', `${tc.name}: row must not be deleted or mutated`);
    }

    // Verify canonical lock order (closets FOR UPDATE -> closet_invitations -> closet_members).
    await restoreEditorRole(sharedClosetId);
    const invForOrder = await api('POST', '/closets/invitations', owner.token, {
      closetKey: sharedClosetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(invForOrder.status, 201);
    const invId = Number((invForOrder.json.invitation as { id: number }).id);
    const invToken = decodeURIComponent(
      String(invForOrder.json.invitePath || '').split('/invite/')[1] || ''
    );
    const acceptSpy = await withPostgresLockSpy(() =>
      acceptClosetInvitation(db, invToken, invitee.row)
    );
    assert.equal((acceptSpy.result as { ok: boolean }).ok, true);
    const acceptLocks = acceptSpy.attempts.flat();
    const accClosetIdx = acceptLocks.findIndex(
      (s) => /\bFROM\s+closets\b/i.test(s) && /\bFOR\s+UPDATE\b/i.test(s)
    );
    const invLockIdx = acceptLocks.findIndex((s) => /\bFROM\s+closet_invitations\b/i.test(s));
    const memLockIdx = acceptLocks.findIndex((s) => /\bFROM\s+closet_members\b/i.test(s));
    assert.ok(
      accClosetIdx === 0 && invLockIdx > accClosetIdx && memLockIdx > invLockIdx,
      `accept must lock closet -> invitation -> member, got: ${acceptLocks.join(' | ')}`
    );

    await origPrepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?').run(
      sharedClosetId,
      invitee.id
    );
    const invForRevoke = await api('POST', '/closets/invitations', owner.token, {
      closetKey: sharedClosetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(invForRevoke.status, 201);
    const revokeId = Number((invForRevoke.json.invitation as { id: number }).id);
    const revokeSpy = await withPostgresLockSpy(() =>
      revokeClosetInvitation(db, owner.id, revokeId)
    );
    assert.equal((revokeSpy.result as { ok: boolean }).ok, true);
    const revokeLocks = revokeSpy.attempts.flat();
    const revClosetIdx = revokeLocks.findIndex(
      (s) => /\bFROM\s+closets\b/i.test(s) && /\bFOR\s+UPDATE\b/i.test(s)
    );
    const revInvIdx = revokeLocks.findIndex((s) => /\bFROM\s+closet_invitations\b/i.test(s));
    const revMemIdx = revokeLocks.findIndex((s) => /\bFROM\s+closet_members\b/i.test(s));
    assert.ok(
      revClosetIdx === 0 && revInvIdx > revClosetIdx && revMemIdx > revInvIdx,
      `revoke must lock closet -> invitation -> member, got: ${revokeLocks.join(' | ')}`
    );
    assert.ok(invId > 0);
  });

  it('Point 4: queues uploaded files for cleanup on non-revoked failures before commit', async () => {
    await restoreEditorRole(sharedClosetId);
    const gid = await createGarment(sharedClosetKey, '업로드 정리 대상', owner.token);

    const cases: Array<{
      name: string;
      failSql: (sql: string) => boolean;
      execute: () => Promise<ApiResp>;
    }> = [
      {
        name: 'PATCH /garments/:id DB error inside write',
        failSql: (sql) => /UPDATE\s+garments\s+SET\s+name\s*=/i.test(sql),
        execute: () =>
          api('PATCH', `/garments/${gid}`, editor.token, {
            name: '실패할 수정',
            image_data: TINY_PNG_DATA_URL,
          }),
      },
      {
        name: 'POST /shopping/analyze DB error inside write',
        failSql: (sql) => /INSERT\s+INTO\s+shopping_checks/i.test(sql),
        execute: () =>
          api('POST', '/shopping/analyze', editor.token, {
            closet_owner: sharedClosetKey,
            candidate_name: '실패할 쇼핑 저장',
            category: 'top',
            subcategory: 'shirt',
            color_name: '화이트',
            color_hex: '#FFFFFF',
            price: 49000,
            image_data: TINY_PNG_DATA_URL,
            save_history: true,
          }),
      },
      {
        name: 'POST /shopping/analyze DB error before write',
        failSql: (sql) => /SELECT\s+\*\s+FROM\s+garments\s+WHERE\s+closet_owner\s*=/i.test(sql),
        execute: () =>
          api('POST', '/shopping/analyze', editor.token, {
            closet_owner: sharedClosetKey,
            candidate_name: '쓰기 전 실패 쇼핑 저장',
            category: 'top',
            subcategory: 'shirt',
            color_name: '화이트',
            color_hex: '#FFFFFF',
            price: 59000,
            image_data: TINY_PNG_DATA_URL,
            save_history: true,
          }),
      },
    ];

    for (const tc of cases) {
      let lastUploadedUrl = '';
      storage.putUpload = async (filename, buffer, contentType) => {
        const stored = await origPutUpload(filename, buffer, contentType);
        if (stored?.url) {
          uploadedUrls.add(stored.url);
          lastUploadedUrl = stored.url;
        }
        return stored;
      };
      db.prepare = (sql: string): DbStatement => {
        const stmt = origPrepare(sql);
        if (!tc.failSql(sql)) return stmt;
        return {
          get: async () => {
            throw new Error(`simulated failure: ${tc.name}`);
          },
          all: async () => {
            throw new Error(`simulated failure: ${tc.name}`);
          },
          run: async () => {
            throw new Error(`simulated failure: ${tc.name}`);
          },
        };
      };
      try {
        const res = await tc.execute();
        assert.equal(res.status, 500, `${tc.name} expected 500`);
        assert.ok(lastUploadedUrl, `${tc.name} expected upload before failure`);
        await assertPendingDeletionFor(lastUploadedUrl);
      } finally {
        db.prepare = origPrepare;
        storage.putUpload = async (filename, buffer, contentType) => {
          const stored = await origPutUpload(filename, buffer, contentType);
          if (stored?.url) uploadedUrls.add(stored.url);
          return stored;
        };
      }
    }
  });

  it('Point 5: returns 409 and writes nothing twice when promoting the same wishlist item twice', async () => {
    const wishClosetKey = `wishlist_u${owner.id}`;

    // Case A: conditional UPDATE changes 0 rows (item moved out just before UPDATE runs).
    const wishGid = await createGarment(wishClosetKey, '위시 중복 구매 1', owner.token);
    const outfitRes = await origPrepare(
      `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
       VALUES (?, '위시 코디', ?, 1)`
    ).run(wishClosetKey, JSON.stringify([wishGid]));
    const outfitId = Number(outfitRes.lastInsertRowid);

    let outfitUpdates = 0;
    let movedBeforeUpdate = false;
    db.prepare = (sql: string): DbStatement => {
      const stmt = origPrepare(sql);
      if (/UPDATE\s+outfits\s+SET\s+includes_wishlist/i.test(sql)) {
        return {
          ...stmt,
          run: async (...params: unknown[]) => {
            outfitUpdates += 1;
            return stmt.run(...params);
          },
        };
      }
      if (/UPDATE\s+garments\s+SET\s+closet_owner\s*=/i.test(sql) && /AND\s+closet_owner\s*=/i.test(sql)) {
        return {
          ...stmt,
          run: async (...params: unknown[]) => {
            if (!movedBeforeUpdate) {
              movedBeforeUpdate = true;
              await origPrepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(
                owner.defaultCloset,
                wishGid
              );
            }
            return stmt.run(...params);
          },
        };
      }
      return stmt;
    };

    try {
      const res = await promoteWishlistGarmentToCloset(db, owner.row, wishGid, {
        targetClosetKey: owner.defaultCloset,
      });
      assert.equal(res.ok, false);
      assert.equal(res.status, 409);
      assert.equal(res.code, WISHLIST_PROMOTE_CONFLICT_CODE);
      assert.equal(outfitUpdates, 0);
      const outfitRow = await origPrepare(
        'SELECT includes_wishlist, closet_owner FROM outfits WHERE id = ?'
      ).get(outfitId);
      assert.equal(Number(outfitRow?.includes_wishlist), 1);
      assert.equal(outfitRow?.closet_owner, wishClosetKey);
    } finally {
      db.prepare = origPrepare;
    }

    // Case B: two concurrent calls to promoteWishlistGarmentToCloset -> one 200 ok, one 409 conflict.
    const wishGid2 = await createGarment(wishClosetKey, '위시 중복 구매 2', owner.token);
    const [first, second] = await Promise.all([
      promoteWishlistGarmentToCloset(db, owner.row, wishGid2, {
        targetClosetKey: owner.defaultCloset,
      }),
      promoteWishlistGarmentToCloset(db, owner.row, wishGid2, {
        targetClosetKey: owner.defaultCloset,
      }),
    ]);
    const outcomes = [first, second];
    assert.equal(outcomes.filter((o) => o.ok).length, 1);
    const conflict = outcomes.find((o) => !o.ok);
    assert.ok(conflict);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.code, WISHLIST_PROMOTE_CONFLICT_CODE);
  });

  it('keeps wishlist purchase_date on move and defaults empty purchase_date to Seoul today', async () => {
    const wishClosetKey = `wishlist_u${owner.id}`;
    const keptDateGid = await createGarment(wishClosetKey, '위시 구매일 유지', owner.token);
    await origPrepare('UPDATE garments SET purchase_date = ? WHERE id = ?').run('2026-11', keptDateGid);
    const keptRes = await promoteWishlistGarmentToCloset(db, owner.row, keptDateGid, {
      targetClosetKey: owner.defaultCloset,
    });
    assert.equal(keptRes.ok, true);
    const keptRow = await origPrepare('SELECT purchase_date FROM garments WHERE id = ?').get(keptDateGid);
    assert.equal(keptRow?.purchase_date, '2026-11');

    const emptyDateGid = await createGarment(wishClosetKey, '위시 구매일 기본값', owner.token);
    await origPrepare('UPDATE garments SET purchase_date = ? WHERE id = ?').run('', emptyDateGid);
    const emptyRes = await promoteWishlistGarmentToCloset(db, owner.row, emptyDateGid, {
      targetClosetKey: owner.defaultCloset,
    });
    assert.equal(emptyRes.ok, true);
    const emptyRow = await origPrepare('SELECT purchase_date FROM garments WHERE id = ?').get(emptyDateGid);
    assert.equal(emptyRow?.purchase_date, getSeoulTodayIso());
  });

  it('Point 6: locks closet first for leave and remove, handles cancel/delete races, and serializes last-member departures', async () => {
    const isClosetForUpdate = (sql: string): boolean =>
      /\bFROM\s+closets\b/i.test(sql) && /\bFOR\s+UPDATE\b/i.test(sql);
    const isInvLock = (sql: string): boolean =>
      /\bFROM\s+closet_invitations\b/i.test(sql) && /\bFOR\s+(?:UPDATE|SHARE)\b/i.test(sql);
    const isMemLock = (sql: string): boolean =>
      /\bFROM\s+closet_members\b/i.test(sql) && /\bFOR\s+(?:UPDATE|SHARE)\b/i.test(sql);

    // 1) removeClosetMember and leaveSharedCloset lock closets FOR UPDATE before closet_members.
    const orderCloset = await createSharedClosetWithEditor('Lock Order Shared');
    const removeSpy = await withPostgresLockSpy(() =>
      removeClosetMember(db, owner.row, orderCloset.key, editor.id)
    );
    assert.equal((removeSpy.result as { ok: boolean }).ok, true);
    const removeLocks = removeSpy.attempts.flat();
    const remClosetIdx = removeLocks.findIndex(isClosetForUpdate);
    const remMemIdx = removeLocks.findIndex(isMemLock);
    assert.ok(
      remClosetIdx === 0 && remMemIdx > remClosetIdx,
      `remove must lock closet -> member, got: ${removeLocks.join(' | ')}`
    );
    assert.ok(removeLocks.filter(isMemLock).length >= 2, 'remove must lock actor and victim member rows');

    const leaveSpy = await withPostgresLockSpy(() =>
      leaveSharedCloset(db, owner.row, orderCloset.key)
    );
    assert.equal((leaveSpy.result as { ok: boolean }).ok, true);
    const leaveLocks = leaveSpy.attempts.flat();
    const lvClosetIdx = leaveLocks.findIndex(isClosetForUpdate);
    const lvMemIdx = leaveLocks.findIndex(isMemLock);
    assert.ok(
      lvClosetIdx === 0 && lvMemIdx > lvClosetIdx,
      `leave must lock closet -> member, got: ${leaveLocks.join(' | ')}`
    );
    assert.equal(await origPrepare('SELECT id FROM closets WHERE id = ?').get(orderCloset.id), undefined);

    // 2) Invitation cancelled between the unlocked read and the FOR UPDATE lock (accept & cancel).
    const cancelCloset = await api('POST', '/closets', owner.token, { name: 'Cancel Race Shared' });
    assert.equal(cancelCloset.status, 201);
    const cancelClosetObj = cancelCloset.json.closet as { id: number; closetKey: string };

    const cancelInvRes = await api('POST', '/closets/invitations', owner.token, {
      closetKey: cancelClosetObj.closetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(cancelInvRes.status, 201);
    const cancelInvId = Number((cancelInvRes.json.invitation as { id: number }).id);
    const cancelToken = decodeURIComponent(
      String(cancelInvRes.json.invitePath || '').split('/invite/')[1] || ''
    );
    let acceptCancelTriggered = false;
    const acceptCancelSpy = await withPostgresLockSpy(
      () => acceptClosetInvitation(db, cancelToken, invitee.row),
      {
        onLockQuery: async (sql) => {
          if (!acceptCancelTriggered && isClosetForUpdate(sql)) {
            acceptCancelTriggered = true;
            await origPrepare("UPDATE closet_invitations SET status = 'revoked' WHERE id = ?").run(
              cancelInvId
            );
          }
        },
      }
    );
    assert.equal(acceptCancelTriggered, true, 'accept must lock closet row before invitation');
    const acceptCancelOutcome = acceptCancelSpy.result as { ok: boolean; status?: number };
    assert.equal(acceptCancelOutcome.ok, false);
    assert.equal(acceptCancelOutcome.status, 409);
    assert.equal(
      await origPrepare('SELECT 1 FROM closet_members WHERE closet_id = ? AND user_id = ?').get(
        cancelClosetObj.id,
        invitee.id
      ),
      undefined
    );
    const acceptCancelLocks = acceptCancelSpy.attempts.flat();
    assert.ok(
      acceptCancelLocks.findIndex(isClosetForUpdate) === 0 &&
        acceptCancelLocks.findIndex(isInvLock) === 1,
      `cancelled accept must lock closet then invitation, got: ${acceptCancelLocks.join(' | ')}`
    );

    const revokeRaceRes = await api('POST', '/closets/invitations', owner.token, {
      closetKey: cancelClosetObj.closetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(revokeRaceRes.status, 201);
    const revokeRaceId = Number((revokeRaceRes.json.invitation as { id: number }).id);
    let revokeCancelTriggered = false;
    const revokeCancelSpy = await withPostgresLockSpy(
      () => revokeClosetInvitation(db, owner.id, revokeRaceId),
      {
        onLockQuery: async (sql) => {
          if (!revokeCancelTriggered && isClosetForUpdate(sql)) {
            revokeCancelTriggered = true;
            await origPrepare("UPDATE closet_invitations SET status = 'revoked' WHERE id = ?").run(
              revokeRaceId
            );
          }
        },
      }
    );
    assert.equal(revokeCancelTriggered, true, 'cancel must lock closet row before invitation');
    const revokeCancelOutcome = revokeCancelSpy.result as { ok: boolean; status?: number };
    assert.equal(revokeCancelOutcome.ok, false);
    assert.equal(revokeCancelOutcome.status, 404);
    const revokeCancelLocks = revokeCancelSpy.attempts.flat();
    assert.ok(
      revokeCancelLocks.findIndex(isClosetForUpdate) === 0 &&
        revokeCancelLocks.findIndex(isInvLock) === 1,
      `cancelled revoke must lock closet then invitation, got: ${revokeCancelLocks.join(' | ')}`
    );

    // 3) Closet deleted between the unlocked read and the FOR UPDATE lock (accept & cancel).
    const deleteCloset1 = await api('POST', '/closets', owner.token, { name: 'Delete Race Shared 1' });
    assert.equal(deleteCloset1.status, 201);
    const deleteCloset1Obj = deleteCloset1.json.closet as { id: number; closetKey: string };
    const deleteInv1Res = await api('POST', '/closets/invitations', owner.token, {
      closetKey: deleteCloset1Obj.closetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(deleteInv1Res.status, 201);
    const deleteInv1Token = decodeURIComponent(
      String(deleteInv1Res.json.invitePath || '').split('/invite/')[1] || ''
    );
    let acceptDeleteTriggered = false;
    const acceptDeleteSpy = await withPostgresLockSpy(
      () => acceptClosetInvitation(db, deleteInv1Token, invitee.row),
      {
        onLockQuery: async (sql) => {
          if (!acceptDeleteTriggered && isClosetForUpdate(sql)) {
            acceptDeleteTriggered = true;
            await origPrepare('DELETE FROM closets WHERE id = ?').run(deleteCloset1Obj.id);
          }
        },
      }
    );
    assert.equal(acceptDeleteTriggered, true, 'accept must lock closet row first');
    const acceptDeleteOutcome = acceptDeleteSpy.result as { ok: boolean; status?: number };
    assert.equal(acceptDeleteOutcome.ok, false);
    assert.equal(acceptDeleteOutcome.status, 404);
    const acceptDeleteLocks = acceptDeleteSpy.attempts.flat();
    assert.equal(acceptDeleteLocks.length, 1);
    assert.ok(isClosetForUpdate(acceptDeleteLocks[0]));

    const deleteCloset2 = await api('POST', '/closets', owner.token, { name: 'Delete Race Shared 2' });
    assert.equal(deleteCloset2.status, 201);
    const deleteCloset2Obj = deleteCloset2.json.closet as { id: number; closetKey: string };
    const deleteInv2Res = await api('POST', '/closets/invitations', owner.token, {
      closetKey: deleteCloset2Obj.closetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(deleteInv2Res.status, 201);
    const deleteInv2Id = Number((deleteInv2Res.json.invitation as { id: number }).id);
    let revokeDeleteTriggered = false;
    const revokeDeleteSpy = await withPostgresLockSpy(
      () => revokeClosetInvitation(db, owner.id, deleteInv2Id),
      {
        onLockQuery: async (sql) => {
          if (!revokeDeleteTriggered && isClosetForUpdate(sql)) {
            revokeDeleteTriggered = true;
            await origPrepare('DELETE FROM closets WHERE id = ?').run(deleteCloset2Obj.id);
          }
        },
      }
    );
    assert.equal(revokeDeleteTriggered, true, 'cancel must lock closet row first');
    const revokeDeleteOutcome = revokeDeleteSpy.result as { ok: boolean; status?: number };
    assert.equal(revokeDeleteOutcome.ok, false);
    assert.equal(revokeDeleteOutcome.status, 404);
    const revokeDeleteLocks = revokeDeleteSpy.attempts.flat();
    assert.equal(revokeDeleteLocks.length, 1);
    assert.ok(isClosetForUpdate(revokeDeleteLocks[0]));

    // 4) Two last members leaving at the same moment must lock closets FOR UPDATE first and leave no orphan closet.
    const twoLeaveCloset = await createSharedClosetWithEditor('Two Last Members Shared');
    const twoLeaveSpy = await withPostgresLockSpy(() =>
      Promise.all([
        leaveSharedCloset(db, owner.row, twoLeaveCloset.key),
        leaveSharedCloset(db, editor.row, twoLeaveCloset.key),
      ])
    );
    const twoLeaveResults = twoLeaveSpy.result as Array<{ ok: boolean }>;
    assert.equal(twoLeaveResults[0].ok, true);
    assert.equal(twoLeaveResults[1].ok, true);
    const twoLeaveTxLocks = twoLeaveSpy.attempts.filter((locks) => locks.length > 0);
    assert.equal(twoLeaveTxLocks.length, 2);
    for (const locks of twoLeaveTxLocks) {
      const cIdx = locks.findIndex(isClosetForUpdate);
      const mIdx = locks.findIndex(isMemLock);
      assert.ok(
        cIdx === 0 && mIdx > cIdx,
        `concurrent leave must lock closet before member, got: ${locks.join(' | ')}`
      );
    }
    assert.equal(await origPrepare('SELECT id FROM closets WHERE id = ?').get(twoLeaveCloset.id), undefined);
    const twoLeaveRemaining = await origPrepare(
      'SELECT COUNT(*) AS cnt FROM closet_members WHERE closet_id = ?'
    ).get(twoLeaveCloset.id);
    assert.equal(Number(twoLeaveRemaining?.cnt ?? 0), 0);

    // 3 members -> owner and editor leave concurrently -> remaining invitee becomes owner.
    const threeLeaveCloset = await createSharedClosetWithEditor('Three Members Leave Shared');
    const inv3Res = await api('POST', '/closets/invitations', owner.token, {
      closetKey: threeLeaveCloset.key,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(inv3Res.status, 201);
    const inv3Token = decodeURIComponent(
      String(inv3Res.json.invitePath || '').split('/invite/')[1] || ''
    );
    const acc3Res = await api('POST', `/closets/invitations/${inv3Token}/accept`, invitee.token);
    assert.equal(acc3Res.status, 200);
    const threeLeaveSpy = await withPostgresLockSpy(() =>
      Promise.all([
        leaveSharedCloset(db, owner.row, threeLeaveCloset.key),
        leaveSharedCloset(db, editor.row, threeLeaveCloset.key),
      ])
    );
    const threeLeaveResults = threeLeaveSpy.result as Array<{ ok: boolean }>;
    assert.equal(threeLeaveResults[0].ok, true);
    assert.equal(threeLeaveResults[1].ok, true);
    const threeLeaveTxLocks = threeLeaveSpy.attempts.filter((locks) => locks.length > 0);
    assert.equal(threeLeaveTxLocks.length, 2);
    for (const locks of threeLeaveTxLocks) {
      assert.ok(
        locks.findIndex(isClosetForUpdate) === 0 && locks.findIndex(isMemLock) > 0,
        `concurrent leave must lock closet before member, got: ${locks.join(' | ')}`
      );
    }
    const remainingThree = await origPrepare(
      'SELECT user_id, role FROM closet_members WHERE closet_id = ?'
    ).all(threeLeaveCloset.id);
    assert.equal(remainingThree.length, 1);
    assert.equal(Number(remainingThree[0].user_id), invitee.id);
    assert.equal(remainingThree[0].role, 'owner');
  });

  it('Point 7: POST /garments/:id/promote-to-closet queues uploaded files on 409 and thrown DB errors', async () => {
    const wishClosetKey = `wishlist_u${owner.id}`;

    const runPromoteCase = async (
      name: string,
      expectedStatus: number,
      setup: () => Promise<{ gid: number; body: Record<string, unknown> }>,
      wrapPrepare: (sql: string, stmt: DbStatement, gid: number) => DbStatement,
      verifyAfter?: (res: ApiResp, gid: number) => Promise<void>
    ): Promise<void> => {
      const { gid, body } = await setup();
      let lastUploadedUrl = '';
      storage.putUpload = async (filename, buffer, contentType) => {
        const stored = await origPutUpload(filename, buffer, contentType);
        if (stored?.url) {
          uploadedUrls.add(stored.url);
          lastUploadedUrl = stored.url;
        }
        return stored;
      };
      db.prepare = (sql: string): DbStatement => wrapPrepare(sql, origPrepare(sql), gid);
      try {
        const res = await api('POST', `/garments/${gid}/promote-to-closet`, owner.token, body);
        assert.equal(res.status, expectedStatus, `${name} expected ${expectedStatus}, got ${res.status}`);
        assert.ok(lastUploadedUrl, `${name} expected file upload before failure`);
        await assertPendingDeletionFor(lastUploadedUrl);
        if (verifyAfter) await verifyAfter(res, gid);
      } finally {
        db.prepare = origPrepare;
        storage.putUpload = async (filename, buffer, contentType) => {
          const stored = await origPutUpload(filename, buffer, contentType);
          if (stored?.url) uploadedUrls.add(stored.url);
          return stored;
        };
      }
    };

    // Case A: 409 WISHLIST_PROMOTE_CONFLICT after receipt image upload.
    let moved409 = false;
    await runPromoteCase(
      'promote-to-closet 409 conflict',
      409,
      async () => ({
        gid: await createGarment(wishClosetKey, '위시 업로드 정리 409', owner.token),
        body: {
          targetClosetKey: owner.defaultCloset,
          receipt_image_data: TINY_PNG_DATA_URL,
        },
      }),
      (sql, stmt, gid) => {
        if (/UPDATE\s+garments\s+SET\s+closet_owner\s*=/i.test(sql) && /AND\s+closet_owner\s*=/i.test(sql)) {
          return {
            ...stmt,
            run: async (...params: unknown[]) => {
              if (!moved409) {
                moved409 = true;
                await origPrepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(
                  owner.defaultCloset,
                  gid
                );
              }
              return stmt.run(...params);
            },
          };
        }
        return stmt;
      },
      async (res) => {
        assert.equal(res.json.code, WISHLIST_PROMOTE_CONFLICT_CODE);
      }
    );

    // Case B: thrown DB error inside promoteWishlistGarmentToCloset after receipt image upload.
    await runPromoteCase(
      'promote-to-closet DB error during write',
      500,
      async () => ({
        gid: await createGarment(wishClosetKey, '위시 업로드 정리 DB오류', owner.token),
        body: {
          targetClosetKey: owner.defaultCloset,
          receipt_image_data: TINY_PNG_DATA_URL,
        },
      }),
      (sql, stmt) => {
        if (/UPDATE\s+garments\s+SET\s+closet_owner\s*=/i.test(sql) && /AND\s+closet_owner\s*=/i.test(sql)) {
          return {
            ...stmt,
            run: async () => {
              throw new Error('simulated promote write DB failure');
            },
          };
        }
        return stmt;
      },
      async (_res, gid) => {
        const row = await origPrepare('SELECT closet_owner FROM garments WHERE id = ?').get(gid);
        assert.equal(row?.closet_owner, wishClosetKey);
      }
    );

    // Case C: thrown DB error after live original_front_data upload and before promoteWishlistGarmentToCloset.
    await runPromoteCase(
      'promote-to-closet DB error before write',
      500,
      async () => {
        const gid = await createGarment(wishClosetKey, '위시 업로드 정리 쓰기전 DB오류', owner.token);
        const proof = await mintVerifiedProof(owner.id, 'possession_verify', gid);
        return {
          gid,
          body: {
            targetClosetKey: owner.defaultCloset,
            captureProofToken: proof.token,
            original_front_data: TINY_PNG_DATA_URL,
          },
        };
      },
      (sql, stmt) => {
        if (/SELECT\s+\*\s+FROM\s+garments\s+WHERE\s+closet_owner\s*=/i.test(sql)) {
          return {
            ...stmt,
            all: async () => {
              throw new Error('simulated pre-promote DB failure');
            },
          };
        }
        return stmt;
      },
      async (_res, gid) => {
        const row = await origPrepare('SELECT closet_owner FROM garments WHERE id = ?').get(gid);
        assert.equal(row?.closet_owner, wishClosetKey);
      }
    );
  });

  it('MV1: asks before moving saved outfits into a shared closet, handles true/false/unshared, cleans up refused uploads, and keeps concurrent race as 200+409', async () => {
    const wishClosetKey = `wishlist_u${owner.id}`;
    const editorWishKey = `wishlist_u${editor.id}`;
    const mvShared = await createSharedClosetWithEditor('MV1 Shared Closet');
    const ownerPrivateGid = await createGarment(owner.defaultCloset, '개인 슬랙스', owner.token);

    // 1) Shared target without outfitsToo -> 409 OUTFIT_MOVE_CHOICE_NEEDED, changes nothing, cleans up receipt upload, keeps live proof unconsumed.
    const wishGid1 = await createGarment(wishClosetKey, '위시 셔츠 1', owner.token);
    const otherWishGid = await createGarment(wishClosetKey, '남은 위시 셔츠', owner.token);
    const movingOutfit1 = await origPrepare(
      `INSERT INTO outfits (closet_owner, title, memo, item_ids, includes_wishlist)
       VALUES (?, '비밀 출근 코디', '개인 메모', ?, 1)`
    ).run(wishClosetKey, JSON.stringify([ownerPrivateGid, wishGid1]));
    const movingOutfit1Id = Number(movingOutfit1.lastInsertRowid);
    const partialOutfit = await origPrepare(
      `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
       VALUES (?, '위시 남은 코디', ?, 1)`
    ).run(wishClosetKey, JSON.stringify([wishGid1, otherWishGid]));
    const partialOutfitId = Number(partialOutfit.lastInsertRowid);
    const editorOutfit = await origPrepare(
      `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
       VALUES (?, '다른 멤버 코디', ?, 1)`
    ).run(editorWishKey, JSON.stringify([wishGid1]));
    const editorOutfitId = Number(editorOutfit.lastInsertRowid);

    let lastUploadedUrl = '';
    storage.putUpload = async (filename, buffer, contentType) => {
      const stored = await origPutUpload(filename, buffer, contentType);
      if (stored?.url) {
        uploadedUrls.add(stored.url);
        lastUploadedUrl = stored.url;
      }
      return stored;
    };
    try {
      const askRes = await api('POST', `/garments/${wishGid1}/promote-to-closet`, owner.token, {
        targetClosetKey: mvShared.key,
        receipt_image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(askRes.status, 409);
      assert.equal(askRes.json.code, OUTFIT_MOVE_CHOICE_NEEDED_CODE);
      assert.equal(askRes.json.outfitCount, 1);
      assert.deepEqual(askRes.json.outfitTitles, ['비밀 출근 코디']);
      assert.equal(askRes.json.privateItemCount, 1);
      assert.ok(lastUploadedUrl, 'expected receipt upload before 409 choice response');
      await assertPendingDeletionFor(lastUploadedUrl);

      // Non-boolean outfitsToo is treated as missing.
      const invalidFlagRes = await api('POST', `/garments/${wishGid1}/promote-to-closet`, owner.token, {
        targetClosetKey: mvShared.key,
        receipt_image_data: TINY_PNG_DATA_URL,
        outfitsToo: 'true',
      });
      assert.equal(invalidFlagRes.status, 409);
      assert.equal(invalidFlagRes.json.code, OUTFIT_MOVE_CHOICE_NEEDED_CODE);

      const untouchedGarment = await origPrepare('SELECT closet_owner FROM garments WHERE id = ?').get(wishGid1);
      assert.equal(untouchedGarment?.closet_owner, wishClosetKey);
      const untouchedOutfit = await origPrepare(
        'SELECT closet_owner, includes_wishlist FROM outfits WHERE id = ?'
      ).get(movingOutfit1Id);
      assert.equal(untouchedOutfit?.closet_owner, wishClosetKey);
      assert.equal(Number(untouchedOutfit?.includes_wishlist), 1);

      // Live proof token is not consumed on 409 OUTFIT_MOVE_CHOICE_NEEDED and can be sent again with the choice.
      const liveProof1 = await mintVerifiedProof(owner.id, 'possession_verify', wishGid1);
      const liveAskRes = await api('POST', `/garments/${wishGid1}/promote-to-closet`, owner.token, {
        targetClosetKey: mvShared.key,
        captureProofToken: liveProof1.token,
        original_front_data: TINY_PNG_DATA_URL,
      });
      assert.equal(liveAskRes.status, 409);
      assert.equal(liveAskRes.json.code, OUTFIT_MOVE_CHOICE_NEEDED_CODE);
      const proofAfter409 = await origPrepare(
        'SELECT status FROM capture_proof_challenges WHERE challenge_id = ?'
      ).get(liveProof1.challengeId);
      assert.equal(proofAfter409?.status, 'verified');

      // 2) outfitsToo: false (with unshared personal closet) -> garment moves to shared, outfit moves to personal closet.
      const keepPrivateRes = await api('POST', `/garments/${wishGid1}/promote-to-closet`, owner.token, {
        targetClosetKey: mvShared.key,
        captureProofToken: liveProof1.token,
        original_front_data: TINY_PNG_DATA_URL,
        outfitsToo: false,
      });
      assert.equal(keepPrivateRes.status, 200);
      const proofAfter200 = await origPrepare(
        'SELECT status FROM capture_proof_challenges WHERE challenge_id = ?'
      ).get(liveProof1.challengeId);
      assert.equal(proofAfter200?.status, 'consumed');
      const movedGarment1 = await origPrepare('SELECT closet_owner FROM garments WHERE id = ?').get(wishGid1);
      assert.equal(movedGarment1?.closet_owner, mvShared.key);
      const privateOutfitRow = await origPrepare(
        'SELECT closet_owner, includes_wishlist FROM outfits WHERE id = ?'
      ).get(movingOutfit1Id);
      assert.equal(privateOutfitRow?.closet_owner, owner.defaultCloset);
      assert.equal(Number(privateOutfitRow?.includes_wishlist), 0);

      const ownerPersonalOutfits = await api(
        'GET',
        `/outfits?closet=${encodeURIComponent(owner.defaultCloset)}`,
        owner.token
      );
      assert.equal(ownerPersonalOutfits.status, 200);
      assert.equal(
        (ownerPersonalOutfits.json.outfits as Array<{ id: number }>).some(
          (o) => Number(o.id) === movingOutfit1Id
        ),
        true
      );
      const editorSharedOutfits = await api(
        'GET',
        `/outfits?closet=${encodeURIComponent(mvShared.key)}`,
        editor.token
      );
      assert.equal(editorSharedOutfits.status, 200);
      assert.equal(
        (editorSharedOutfits.json.outfits as Array<{ id: number }>).some(
          (o) => Number(o.id) === movingOutfit1Id
        ),
        false
      );

      // Outfit keeping another wish item and another member's outfit both stay untouched.
      const partialRow = await origPrepare(
        'SELECT closet_owner, includes_wishlist FROM outfits WHERE id = ?'
      ).get(partialOutfitId);
      assert.equal(partialRow?.closet_owner, wishClosetKey);
      assert.equal(Number(partialRow?.includes_wishlist), 1);
      const editorOutfitRow = await origPrepare(
        'SELECT closet_owner, includes_wishlist FROM outfits WHERE id = ?'
      ).get(editorOutfitId);
      assert.equal(editorOutfitRow?.closet_owner, editorWishKey);
      assert.equal(Number(editorOutfitRow?.includes_wishlist), 1);

      // 3) outfitsToo: false when the member has NO unshared personal closet -> stays in wishlist closet with includes_wishlist = 0, still visible to member and hidden from other member.
      const soloUser = await createUser('mv1_no_personal');
      const soloInvRes = await api('POST', '/closets/invitations', soloUser.token, {
        closetKey: soloUser.defaultCloset,
        mode: 'invite',
        channel: 'link',
      });
      assert.equal(soloInvRes.status, 201);
      const soloInvToken = decodeURIComponent(
        String(soloInvRes.json.invitePath || '').split('/invite/')[1] || ''
      );
      const soloAccRes = await api('POST', `/closets/invitations/${soloInvToken}/accept`, editor.token);
      assert.equal(soloAccRes.status, 200);
      const soloWishKey = `wishlist_u${soloUser.id}`;
      const soloWishGid = await createGarment(soloWishKey, '위시 니트', soloUser.token);
      const soloOutfitRes = await origPrepare(
        `INSERT INTO outfits (closet_owner, title, memo, item_ids, includes_wishlist)
         VALUES (?, '나만의 코디', '비공개 메모', ?, 1)`
      ).run(soloWishKey, JSON.stringify([soloWishGid]));
      const soloOutfitId = Number(soloOutfitRes.lastInsertRowid);

      const soloAskRes = await api('POST', `/garments/${soloWishGid}/promote-to-closet`, soloUser.token, {
        targetClosetKey: soloUser.defaultCloset,
        receipt_image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(soloAskRes.status, 409);
      assert.equal(soloAskRes.json.code, OUTFIT_MOVE_CHOICE_NEEDED_CODE);
      assert.equal(soloAskRes.json.privateItemCount, 0);

      const soloKeepRes = await api('POST', `/garments/${soloWishGid}/promote-to-closet`, soloUser.token, {
        targetClosetKey: soloUser.defaultCloset,
        receipt_image_data: TINY_PNG_DATA_URL,
        outfitsToo: false,
      });
      assert.equal(soloKeepRes.status, 200);
      const soloOutfitRow = await origPrepare(
        'SELECT closet_owner, includes_wishlist FROM outfits WHERE id = ?'
      ).get(soloOutfitId);
      assert.equal(soloOutfitRow?.closet_owner, soloWishKey);
      assert.equal(Number(soloOutfitRow?.includes_wishlist), 0);

      const soloListRes = await api(
        'GET',
        `/outfits?closet=${encodeURIComponent(soloUser.defaultCloset)}`,
        soloUser.token
      );
      assert.equal(soloListRes.status, 200);
      const soloListedOutfit = (
        soloListRes.json.outfits as Array<{ id: number; includes_wishlist: boolean; item_ids: number[] }>
      ).find((o) => Number(o.id) === soloOutfitId);
      assert.ok(soloListedOutfit);
      assert.equal(soloListedOutfit.includes_wishlist, false);
      assert.deepEqual(soloListedOutfit.item_ids, [soloWishGid]);

      const otherListRes = await api(
        'GET',
        `/outfits?closet=${encodeURIComponent(soloUser.defaultCloset)}`,
        editor.token
      );
      assert.equal(otherListRes.status, 200);
      assert.equal(
        (otherListRes.json.outfits as Array<{ id: number }>).some((o) => Number(o.id) === soloOutfitId),
        false
      );

      // 4) Shared target with outfitsToo: true -> moves both garment and outfit.
      const wishGid2 = await createGarment(wishClosetKey, '위시 자켓 2', owner.token);
      const movingOutfit2 = await origPrepare(
        `INSERT INTO outfits (closet_owner, title, memo, item_ids, includes_wishlist)
         VALUES (?, '같이 옮길 코디', '공유 메모', ?, 1)`
      ).run(wishClosetKey, JSON.stringify([wishGid2]));
      const movingOutfit2Id = Number(movingOutfit2.lastInsertRowid);
      const moveBothRes = await api('POST', `/garments/${wishGid2}/promote-to-closet`, owner.token, {
        targetClosetKey: mvShared.key,
        receipt_image_data: TINY_PNG_DATA_URL,
        outfitsToo: true,
      });
      assert.equal(moveBothRes.status, 200);
      const movedGarment2 = await origPrepare('SELECT closet_owner FROM garments WHERE id = ?').get(wishGid2);
      assert.equal(movedGarment2?.closet_owner, mvShared.key);
      const movedOutfit2 = await origPrepare(
        'SELECT closet_owner, includes_wishlist FROM outfits WHERE id = ?'
      ).get(movingOutfit2Id);
      assert.equal(movedOutfit2?.closet_owner, mvShared.key);
      assert.equal(Number(movedOutfit2?.includes_wishlist), 0);
      const editorSeesSharedOutfit = await api(
        'GET',
        `/outfits?closet=${encodeURIComponent(mvShared.key)}`,
        editor.token
      );
      assert.equal(editorSeesSharedOutfit.status, 200);
      assert.equal(
        (editorSeesSharedOutfit.json.outfits as Array<{ id: number }>).some(
          (o) => Number(o.id) === movingOutfit2Id
        ),
        true
      );

      // 5) Unshared target asks nothing and moves both as before.
      const wishGid3 = await createGarment(wishClosetKey, '개인 옷장 위시', owner.token);
      const personalOutfit = await origPrepare(
        `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
         VALUES (?, '개인 코디', ?, 1)`
      ).run(wishClosetKey, JSON.stringify([wishGid3]));
      const personalOutfitId = Number(personalOutfit.lastInsertRowid);
      const unsharedRes = await api('POST', `/garments/${wishGid3}/promote-to-closet`, owner.token, {
        targetClosetKey: owner.defaultCloset,
        receipt_image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(unsharedRes.status, 200);
      const unsharedOutfitRow = await origPrepare(
        'SELECT closet_owner, includes_wishlist FROM outfits WHERE id = ?'
      ).get(personalOutfitId);
      assert.equal(unsharedOutfitRow?.closet_owner, owner.defaultCloset);
      assert.equal(Number(unsharedOutfitRow?.includes_wishlist), 0);

      // 6) Two concurrent requests still end with one 200 and one 409.
      const wishGid4 = await createGarment(wishClosetKey, '동시 구매 위시', owner.token);
      await origPrepare(
        `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
         VALUES (?, '동시 구매 코디', ?, 1)`
      ).run(wishClosetKey, JSON.stringify([wishGid4]));
      const [raceA, raceB] = await Promise.all([
        api('POST', `/garments/${wishGid4}/promote-to-closet`, owner.token, {
          targetClosetKey: mvShared.key,
          receipt_image_data: TINY_PNG_DATA_URL,
          outfitsToo: true,
        }),
        api('POST', `/garments/${wishGid4}/promote-to-closet`, owner.token, {
          targetClosetKey: mvShared.key,
          receipt_image_data: TINY_PNG_DATA_URL,
          outfitsToo: true,
        }),
      ]);
      const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 409]);
      const conflictResp = [raceA, raceB].find((r) => r.status === 409);
      assert.equal(conflictResp?.json.code, WISHLIST_PROMOTE_CONFLICT_CODE);

      // Early pre-transaction check returns 409 for the owner's already-moved item and 400 for others.
      const repeatRouteRes = await api('POST', `/garments/${wishGid4}/promote-to-closet`, owner.token, {
        targetClosetKey: mvShared.key,
        receipt_image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(repeatRouteRes.status, 409);
      assert.equal(repeatRouteRes.json.code, WISHLIST_PROMOTE_CONFLICT_CODE);

      const repeatServiceRes = await promoteWishlistGarmentToCloset(db, owner.row, wishGid4, {
        targetClosetKey: mvShared.key,
      });
      assert.equal(repeatServiceRes.ok, false);
      assert.equal(repeatServiceRes.status, 409);
      assert.equal(repeatServiceRes.code, WISHLIST_PROMOTE_CONFLICT_CODE);

      const otherMemberRouteRes = await api('POST', `/garments/${wishGid4}/promote-to-closet`, editor.token, {
        targetClosetKey: mvShared.key,
        receipt_image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(otherMemberRouteRes.status, 400);

      const otherMemberServiceRes = await promoteWishlistGarmentToCloset(db, editor.row, wishGid4, {
        targetClosetKey: mvShared.key,
      });
      assert.equal(otherMemberServiceRes.ok, false);
      assert.equal(otherMemberServiceRes.status, 400);

      const foreignWishGid = await createGarment(editorWishKey, '다른 멤버 위시', editor.token);
      const foreignWishRouteRes = await api('POST', `/garments/${foreignWishGid}/promote-to-closet`, owner.token, {
        targetClosetKey: mvShared.key,
        receipt_image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(foreignWishRouteRes.status, 400);

      // 7) Second-member view: moved outfit/wear_log with a private garment hides its id, name, image, and counted_wears entry.
      const privatePhotoName = '비밀 개인 코트';
      const privatePhotoImg = '/uploads/private-owner-coat.png';
      const privatePhotoGid = await createGarment(owner.defaultCloset, privatePhotoName, owner.token);
      await origPrepare('UPDATE garments SET image_url = ? WHERE id = ?').run(privatePhotoImg, privatePhotoGid);

      const sharedHostUser = await createUser('mv2_shared_host');
      const hostInvRes = await api('POST', '/closets/invitations', sharedHostUser.token, {
        closetKey: sharedHostUser.defaultCloset,
        mode: 'invite',
        channel: 'link',
      });
      assert.equal(hostInvRes.status, 201);
      const hostInvToken = decodeURIComponent(
        String(hostInvRes.json.invitePath || '').split('/invite/')[1] || ''
      );
      const hostAccRes = await api('POST', `/closets/invitations/${hostInvToken}/accept`, owner.token);
      assert.equal(hostAccRes.status, 200);

      const mv2WishGid = await createGarment(wishClosetKey, '공유로 옮긴 셔츠', owner.token);
      const mv2OutfitRes = await origPrepare(
        `INSERT INTO outfits (closet_owner, title, memo, item_ids, includes_wishlist)
         VALUES (?, 'MV2 공유 코디', '함께 보는 메모', ?, 1)`
      ).run(wishClosetKey, JSON.stringify([privatePhotoGid, mv2WishGid]));
      const mv2OutfitId = Number(mv2OutfitRes.lastInsertRowid);

      const mv2AskRes = await api('POST', `/garments/${mv2WishGid}/promote-to-closet`, owner.token, {
        targetClosetKey: sharedHostUser.defaultCloset,
        receipt_image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(mv2AskRes.status, 409);
      assert.equal(mv2AskRes.json.code, OUTFIT_MOVE_CHOICE_NEEDED_CODE);
      assert.equal(mv2AskRes.json.privateItemCount, 1);

      const mv2MoveRes = await api('POST', `/garments/${mv2WishGid}/promote-to-closet`, owner.token, {
        targetClosetKey: sharedHostUser.defaultCloset,
        receipt_image_data: TINY_PNG_DATA_URL,
        outfitsToo: true,
      });
      assert.equal(mv2MoveRes.status, 200);

      const secondOutfitRes = await api(
        'GET',
        `/outfits?closet=${encodeURIComponent(sharedHostUser.defaultCloset)}`,
        sharedHostUser.token
      );
      assert.equal(secondOutfitRes.status, 200);
      const secondOutfit = (
        secondOutfitRes.json.outfits as Array<{
          id: number;
          item_ids: number[];
          items: Array<{ id: number; name?: string; image_url?: string }>;
          missing_item_count: number;
        }>
      ).find((o) => Number(o.id) === mv2OutfitId);
      assert.ok(secondOutfit);
      assert.deepEqual(secondOutfit.item_ids, [mv2WishGid]);
      assert.equal(secondOutfit.missing_item_count, 1);
      assert.ok(!JSON.stringify(secondOutfit).includes(privatePhotoName));
      assert.ok(!JSON.stringify(secondOutfit).includes(privatePhotoImg));
      assert.ok(!JSON.stringify(secondOutfit.items).includes(String(privatePhotoGid)));

      // Seed a wear_log in the shared default closet referencing both the private garment and the moved garment.
      const mv2LogIns = await origPrepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, counted_wears, note, status)
         VALUES (?, '2026-12-20', ?, ?, ?, '초기 메모', 'worn')`
      ).run(
        sharedHostUser.defaultCloset,
        mv2OutfitId,
        JSON.stringify([privatePhotoGid, mv2WishGid]),
        JSON.stringify([
          { g: privatePhotoGid, d: '2026-12-20' },
          { g: mv2WishGid, d: '2026-12-20' },
          { o: mv2OutfitId, d: '2026-12-20' },
        ])
      );
      const mv2LogId = Number(mv2LogIns.lastInsertRowid);

      const secondCalRes = await api(
        'GET',
        `/calendar?closet=${encodeURIComponent(sharedHostUser.defaultCloset)}`,
        sharedHostUser.token
      );
      assert.equal(secondCalRes.status, 200);
      const secondLog = (
        secondCalRes.json.logs as Array<{
          id: number;
          item_ids: number[];
          items: Array<{ id: number }>;
          missing_item_count: number;
          counted_wears?: string;
        }>
      ).find((l) => Number(l.id) === mv2LogId);
      assert.ok(secondLog);
      assert.deepEqual(secondLog.item_ids, [mv2WishGid]);
      assert.equal(secondLog.missing_item_count, 1);
      assert.ok(!JSON.stringify(secondLog).includes(privatePhotoName));
      assert.ok(!JSON.stringify(secondLog).includes(privatePhotoImg));
      // Compared by id: a plain text search also finds the digits inside a date.
      const secondCounted = JSON.parse(String(secondLog.counted_wears || '[]')) as Array<{ g?: number }>;
      assert.ok(!secondCounted.some((w) => Number(w.g) === privatePhotoGid));
      assert.ok(secondCounted.some((w) => Number(w.g) === mv2WishGid));

      const secondPatchRes = await api(
        'PATCH',
        `/calendar/${mv2LogId}`,
        sharedHostUser.token,
        { note: '수정된 메모' }
      );
      assert.equal(secondPatchRes.status, 200);
      const patchedLog = secondPatchRes.json.log as {
        item_ids: number[];
        missing_item_count: number;
        counted_wears?: string;
      };
      assert.deepEqual(patchedLog.item_ids, [mv2WishGid]);
      assert.equal(patchedLog.missing_item_count, 1);
      assert.ok(!(JSON.parse(String(patchedLog.counted_wears || '[]')) as Array<{ g?: number }>).some((w) => Number(w.g) === privatePhotoGid));

      const storedLog = await origPrepare('SELECT item_ids FROM wear_logs WHERE id = ?').get(mv2LogId);
      assert.deepEqual(JSON.parse(String(storedLog?.item_ids || '[]')), [privatePhotoGid, mv2WishGid]);

      const exportRes = await api('GET', '/account/export', sharedHostUser.token);
      assert.equal(exportRes.status, 200);
      const backup = exportRes.json.backup as {
        outfits: Array<{ id: number; item_ids: number[]; missing_item_count: number }>;
        wearLogs: Array<{ id: number; item_ids: number[]; missing_item_count: number; counted_wears?: string }>;
        garments: Array<{ id: number }>;
      };
      assert.ok(!backup.garments.some((g) => Number(g.id) === privatePhotoGid));
      const exportedOutfit = backup.outfits.find((o) => Number(o.id) === mv2OutfitId);
      assert.ok(exportedOutfit);
      assert.deepEqual(exportedOutfit.item_ids, [mv2WishGid]);
      assert.equal(exportedOutfit.missing_item_count, 1);
      const exportedLog = backup.wearLogs.find((l) => Number(l.id) === mv2LogId);
      assert.ok(exportedLog);
      assert.deepEqual(exportedLog.item_ids, [mv2WishGid]);
      assert.equal(exportedLog.missing_item_count, 1);
      assert.ok(!(JSON.parse(String(exportedLog.counted_wears || '[]')) as Array<{ g?: number }>).some((w) => Number(w.g) === privatePhotoGid));
      assert.ok(!JSON.stringify(backup).includes(privatePhotoName));
      assert.ok(!JSON.stringify(backup).includes(privatePhotoImg));

      // Shared edit with keep_unreadable_items preserves hidden garment in DB while hiding it in response.
      const keepPatchRes = await api(
        'PATCH',
        `/calendar/${mv2LogId}`,
        sharedHostUser.token,
        { item_ids: [mv2WishGid], keep_unreadable_items: true }
      );
      assert.equal(keepPatchRes.status, 200);
      const keepPatchedLog = keepPatchRes.json.log as {
        item_ids: number[];
        missing_item_count: number;
        counted_wears?: string;
      };
      assert.deepEqual(keepPatchedLog.item_ids, [mv2WishGid]);
      assert.equal(keepPatchedLog.missing_item_count, 1);
      assert.ok(
        !(JSON.parse(String(keepPatchedLog.counted_wears || '[]')) as Array<{ g?: number }>).some(
          (w) => Number(w.g) === privatePhotoGid
        )
      );
      const storedAfterKeep = await origPrepare('SELECT item_ids FROM wear_logs WHERE id = ?').get(mv2LogId);
      const storedAfterKeepIds = JSON.parse(String(storedAfterKeep?.item_ids || '[]')) as number[];
      assert.ok(storedAfterKeepIds.includes(privatePhotoGid));
      assert.ok(storedAfterKeepIds.includes(mv2WishGid));

      // Unshared personal closet keeps item_ids and counted_wears (while items still excludes unreadable garments).
      const diaryUser = await createUser('mv4_diary_unshared');
      const diaryOwnGid = await createGarment(diaryUser.defaultCloset, '개인 가디건', diaryUser.token);
      const diaryOutfitRes = await origPrepare(
        `INSERT INTO outfits (closet_owner, title, memo, item_ids, includes_wishlist)
         VALUES (?, '개인 코디 기록', '개인 메모', ?, 0)`
      ).run(diaryUser.defaultCloset, JSON.stringify([privatePhotoGid, diaryOwnGid]));
      const diaryOutfitId = Number(diaryOutfitRes.lastInsertRowid);
      const diaryCountedRaw = JSON.stringify([
        { g: privatePhotoGid, d: '2026-12-19' },
        { g: diaryOwnGid, d: '2026-12-19' },
      ]);
      const diaryLogIns = await origPrepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, counted_wears, note, status)
         VALUES (?, '2026-12-19', ?, ?, ?, '개인 일기', 'worn')`
      ).run(
        diaryUser.defaultCloset,
        diaryOutfitId,
        JSON.stringify([privatePhotoGid, diaryOwnGid]),
        diaryCountedRaw
      );
      const diaryLogId = Number(diaryLogIns.lastInsertRowid);

      const diaryCalRes = await api(
        'GET',
        `/calendar?closet=${encodeURIComponent(diaryUser.defaultCloset)}`,
        diaryUser.token
      );
      assert.equal(diaryCalRes.status, 200);
      const diaryLog = (
        diaryCalRes.json.logs as Array<{
          id: number;
          item_ids: number[];
          items: Array<{ id: number }>;
          missing_item_count: number;
          counted_wears?: string;
        }>
      ).find((l) => Number(l.id) === diaryLogId);
      assert.ok(diaryLog);
      assert.deepEqual(diaryLog.item_ids, [privatePhotoGid, diaryOwnGid]);
      assert.deepEqual(diaryLog.items.map((it) => Number(it.id)), [diaryOwnGid]);
      assert.equal(diaryLog.missing_item_count, 1);
      assert.equal(diaryLog.counted_wears, diaryCountedRaw);

      const diaryPatchRes = await api(
        'PATCH',
        `/calendar/${diaryLogId}`,
        diaryUser.token,
        { note: '개인 일기 수정' }
      );
      assert.equal(diaryPatchRes.status, 200);
      const diaryPatched = diaryPatchRes.json.log as {
        item_ids: number[];
        counted_wears?: string;
      };
      assert.deepEqual(diaryPatched.item_ids, [privatePhotoGid, diaryOwnGid]);
      assert.equal(diaryPatched.counted_wears, diaryCountedRaw);

      const diaryExportRes = await api('GET', '/account/export', diaryUser.token);
      assert.equal(diaryExportRes.status, 200);
      const diaryBackup = diaryExportRes.json.backup as {
        garments: Array<{ id: number }>;
        outfits: Array<{ id: number; item_ids: number[] }>;
        wearLogs: Array<{ id: number; item_ids: number[]; counted_wears?: string }>;
      };
      assert.ok(!diaryBackup.garments.some((g) => Number(g.id) === privatePhotoGid));
      assert.deepEqual(
        diaryBackup.outfits.find((o) => Number(o.id) === diaryOutfitId)?.item_ids,
        [privatePhotoGid, diaryOwnGid]
      );
      const diaryExportLog = diaryBackup.wearLogs.find((l) => Number(l.id) === diaryLogId);
      assert.deepEqual(diaryExportLog?.item_ids, [privatePhotoGid, diaryOwnGid]);
      assert.equal(diaryExportLog?.counted_wears, diaryCountedRaw);
    } finally {
      storage.putUpload = async (filename, buffer, contentType) => {
        const stored = await origPutUpload(filename, buffer, contentType);
        if (stored?.url) uploadedUrls.add(stored.url);
        return stored;
      };
    }
  });
});
