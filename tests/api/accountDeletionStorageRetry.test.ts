import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-storage-retry-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'storage-retry.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.GCS_PRIVATE_BUCKET;
delete process.env.GCS_SCRATCH_BUCKET;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod, adapterMod, retryMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/pendingStorageDeletionService.js'),
]);

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

interface MemberCtx {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

interface PendingDeletionRow {
  id: number;
  storage_key: string;
  created_at: string;
  attempts: number;
  next_retry_at: string;
}

const db = dbMod.default;

describe('API: transactional storage deletion queue and hourly retry sweep', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const createdFilesToCleanup: string[] = [];

  async function registerMember(email: string, displayName: string): Promise<MemberCtx> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const code = String(((await otpRes.json()) as { devOtpCode?: string }).devOtpCode || '');
    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, password: 'Password123!', displayName, gender: 'female' }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: body.user.id,
      token: body.token,
      email: body.user.email,
      defaultCloset: body.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter({ outboxDir: path.join(tmpDir, 'outbox') }));
    await new Promise<void>((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
        resolve();
      });
      server = listener;
    });
  });

  after(async () => {
    for (const filePath of createdFilesToCleanup) {
      fs.rmSync(filePath, { force: true });
    }
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof dbMod.closeAndFlushDatabase === 'function') dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('keeps the queued key when storage fails once on account deletion and deletes it on the next sweep', async () => {
    const member = await registerMember('storage_retry_member@example.com', 'Retry Member');
    const nowIso = new Date().toISOString();
    const nonce = crypto.randomBytes(6).toString('hex');

    // 업로드 이미지, 피드백 첨부, VTON 캐시 파일을 각각 하나씩 만든다.
    const uploadFilename = `retry_${nonce}_garment.png`;
    const feedbackFilename = `retry_${nonce}_feedback.png`;
    const vtonCacheKey = `combo-${crypto.randomBytes(32).toString('hex')}`;

    await dbMod.storage.putUpload(uploadFilename, TINY_PNG_BYTES, 'image/png');
    await dbMod.storage.putUpload(feedbackFilename, TINY_PNG_BYTES, 'image/png');
    await dbMod.storage.putVtonCache(`${vtonCacheKey}.json`, Buffer.from('{"ok":true}'), 'application/json');

    const uploadDiskPath = path.join(dbMod.UPLOADS_DIR, uploadFilename);
    const feedbackDiskPath = path.join(dbMod.UPLOADS_DIR, feedbackFilename);
    const vtonDiskPath = path.join(dbMod.DATA_DIR, 'vton-cache', `${vtonCacheKey}.json`);
    createdFilesToCleanup.push(uploadDiskPath, feedbackDiskPath, vtonDiskPath);

    assert.equal(fs.existsSync(uploadDiskPath), true);
    assert.equal(fs.existsSync(feedbackDiskPath), true);
    assert.equal(fs.existsSync(vtonDiskPath), true);

    await db
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Retry Coat', 'outer', 'coat', '블랙', '#111111', ?, 'active')`
      )
      .run(member.defaultCloset, `/uploads/${uploadFilename}`);

    await db
      .prepare(
        `INSERT INTO cbt_feedback_reports (
           user_id, user_email, category, severity, message, screenshot_key, status, created_at, updated_at
         ) VALUES (?, ?, 'bug', 'normal', 'retry test', ?, 'new', ?, ?)`
      )
      .run(String(member.id), member.email, feedbackFilename, nowIso, nowIso);

    await db
      .prepare(
        `INSERT INTO vton_jobs (id, user_id, status, payload_hash, result_json, created_at, updated_at)
         VALUES (?, ?, 'completed', 'hash_retry', ?, ?, ?)`
      )
      .run(`vton_retry_${nonce}`, member.id, JSON.stringify({ ok: true, cacheKey: vtonCacheKey }), nowIso, nowIso);

    // 첫 삭제 시도에서 garment 업로드 파일 삭제만 한 번 실패하게 만든다.
    const origDeleteUpload = dbMod.storage.deleteUpload.bind(dbMod.storage);
    let failedOnce = false;
    dbMod.storage.deleteUpload = async (filename: string) => {
      if (filename === uploadFilename && !failedOnce) {
        failedOnce = true;
        throw new Error('simulated transient storage failure');
      }
      return origDeleteUpload(filename);
    };

    const deleteStartedMs = Date.now();
    try {
      const delRes = await fetch(`${baseUrl}/api/auth/account`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify(await deletionBody(baseUrl, member.token)),
      });
      assert.equal(delRes.status, 200);
    } finally {
      dbMod.storage.deleteUpload = origDeleteUpload;
    }

    assert.equal(failedOnce, true, 'expected the first deleteUpload call to fail once');
    assert.equal(fs.existsSync(feedbackDiskPath), false, 'successful feedback file must already be gone');
    assert.equal(fs.existsSync(vtonDiskPath), false, 'successful VTON cache file must already be gone');
    assert.equal(fs.existsSync(uploadDiskPath), true, 'failed upload file still exists before retry');

    // 실패한 키만 대기 테이블에 남아 있어야 한다.
    const pendingRows = (await db
      .prepare('SELECT id, storage_key, created_at, attempts, next_retry_at FROM pending_storage_deletions')
      .all()) as PendingDeletionRow[];
    assert.equal(pendingRows.length, 1);
    assert.equal(pendingRows[0].storage_key, `uploads/${uploadFilename}`);
    assert.equal(pendingRows[0].attempts, 1);
    assert.ok(
      Date.parse(pendingRows[0].next_retry_at) >= deleteStartedMs + retryMod.STORAGE_DELETION_BASE_BACKOFF_MS - 1000,
      'next_retry_at must wait at least the initial backoff window'
    );

    // 대기 시간이 지나기 전에는 아직 재시도하지 않는다.
    const tooEarly = await retryMod.sweepPendingStorageDeletions(db, {
      nowMs: deleteStartedMs + 5 * 60 * 1000,
    });
    assert.deepEqual(tooEarly, { scanned: 0, deleted: 0, failed: 0 });
    assert.equal(fs.existsSync(uploadDiskPath), true);

    // 다음 매시간 스위프에서는 파일이 지워지고 대기 행도 제거된다.
    const nextHourly = await retryMod.sweepPendingStorageDeletions(db, {
      nowMs: deleteStartedMs + 60 * 60 * 1000,
    });
    assert.deepEqual(nextHourly, { scanned: 1, deleted: 1, failed: 0 });
    assert.equal(fs.existsSync(uploadDiskPath), false, 'next sweep must delete the leftover upload file');

    const remaining = (await db
      .prepare('SELECT id FROM pending_storage_deletions')
      .all()) as Array<{ id: number }>;
    assert.equal(remaining.length, 0, 'queue row must be removed once the file is gone');
  });

  it('stores no user id column, caps each sweep at 20 rows, and grows the wait across failures', async () => {
    const columns = (await db
      .prepare('PRAGMA table_info(pending_storage_deletions)')
      .all()) as Array<{ name: string }>;
    const colNames = columns.map((c) => c.name);
    assert.equal(colNames.includes('storage_key'), true);
    assert.equal(colNames.includes('created_at'), true);
    assert.equal(colNames.includes('next_retry_at'), true);
    assert.equal(
      colNames.some((name) => /user|email|owner|name/i.test(name)),
      false,
      'pending_storage_deletions must not store any user identifier column'
    );

    // 반복 실패 시 대기 시간이 점점 늘어나야 한다.
    const baseMs = Date.parse('2026-12-26T00:00:00Z');
    await retryMod.enqueuePendingStorageDeletions(
      db,
      ['uploads/backoff_target.webp'],
      new Date(baseMs).toISOString()
    );

    const failingStorage = {
      async deleteUpload() {
        throw new Error('still unavailable');
      },
    };

    const fail1 = await retryMod.sweepPendingStorageDeletions(db, {
      nowMs: baseMs,
      storage: failingStorage,
    });
    assert.deepEqual(fail1, { scanned: 1, deleted: 0, failed: 1 });
    const rowAfter1 = (await db
      .prepare("SELECT attempts, next_retry_at FROM pending_storage_deletions WHERE storage_key = 'uploads/backoff_target.webp'")
      .get()) as { attempts: number; next_retry_at: string };
    const wait1 = Date.parse(rowAfter1.next_retry_at) - baseMs;

    const t2 = Date.parse(rowAfter1.next_retry_at);
    const fail2 = await retryMod.sweepPendingStorageDeletions(db, {
      nowMs: t2,
      storage: failingStorage,
    });
    assert.deepEqual(fail2, { scanned: 1, deleted: 0, failed: 1 });
    const rowAfter2 = (await db
      .prepare("SELECT attempts, next_retry_at FROM pending_storage_deletions WHERE storage_key = 'uploads/backoff_target.webp'")
      .get()) as { attempts: number; next_retry_at: string };
    const wait2 = Date.parse(rowAfter2.next_retry_at) - t2;

    assert.equal(rowAfter1.attempts, 1);
    assert.equal(rowAfter2.attempts, 2);
    assert.ok(wait2 > wait1, `second wait (${wait2}ms) must be longer than first wait (${wait1}ms)`);

    // 테스트 정리 후 25건을 넣어 한 번의 스위프가 최대 20건만 처리하는지 확인한다.
    await db.prepare('DELETE FROM pending_storage_deletions').run();
    const batchKeys = Array.from({ length: 25 }, (_, i) => `uploads/batch_${String(i).padStart(2, '0')}.webp`);
    await retryMod.enqueuePendingStorageDeletions(db, batchKeys, new Date(baseMs).toISOString());

    const deletedByMock: string[] = [];
    const okStorage = {
      async deleteUpload(filename: string) {
        deletedByMock.push(filename);
        return true;
      },
    };

    const run1 = await retryMod.sweepPendingStorageDeletions(db, {
      nowMs: baseMs + 1000,
      storage: okStorage,
    });
    assert.deepEqual(run1, { scanned: 20, deleted: 20, failed: 0 });
    assert.equal(deletedByMock.length, 20);

    const run2 = await retryMod.sweepPendingStorageDeletions(db, {
      nowMs: baseMs + 2000,
      storage: okStorage,
    });
    assert.deepEqual(run2, { scanned: 5, deleted: 5, failed: 0 });
    assert.equal(deletedByMock.length, 25);
  });

  it('claims an upload once across overlapping immediate and scheduled cleanup, then resumes an expired claim', async () => {
    const key = 'uploads/overlap.webp';
    const nowMs = Date.now();
    await retryMod.enqueuePendingStorageDeletions(db, [key], new Date(nowMs).toISOString());
    const calls: string[] = [];
    const storage = {
      async deleteUpload(filename: string) {
        calls.push(filename);
        await retryMod.sweepPendingStorageDeletions(db, { nowMs, storage: {
          async deleteUpload(other: string) { calls.push(other); },
        } });
      },
    };
    await retryMod.processPendingStorageDeletionKeys(db, [key, key], { nowMs, storage });
    assert.deepEqual(calls, ['overlap.webp']);
    const retryAt = nowMs + retryMod.STORAGE_DELETION_BASE_BACKOFF_MS;
    await retryMod.enqueuePendingStorageDeletions(db, ['uploads/interrupted.webp'], new Date(nowMs).toISOString());
    await db.prepare('UPDATE pending_storage_deletions SET next_retry_at = ? WHERE storage_key = ?')
      .run(new Date(retryAt).toISOString(), 'uploads/interrupted.webp');
    await retryMod.sweepPendingStorageDeletions(db, { nowMs: retryAt - 1, storage });
    assert.equal(calls.length, 1);
    await retryMod.sweepPendingStorageDeletions(db, { nowMs: retryAt, storage });
    assert.deepEqual(calls, ['overlap.webp', 'interrupted.webp']);
  });

  it('generates PostgreSQL-compatible SQL and is wired into the hourly sweep in server/start.js', async () => {
    const executedSql: string[] = [];
    const mockPool = {
      async query(sql: string) {
        executedSql.push(sql);
        return { rows: [], rowCount: 0 };
      },
      async connect() {
        return {
          async query(sql: string) {
            executedSql.push(sql);
            return { rows: [], rowCount: 0 };
          },
          release() {},
        };
      },
      async end() {},
    };

    const { db: pgDb } = adapterMod.createPostgresAdapterFromPool(mockPool);
    await retryMod.ensurePendingStorageDeletionsTable(pgDb);
    await retryMod.enqueuePendingStorageDeletions(pgDb, ['uploads/pg_test.webp'], '2026-12-26T00:00:00.000Z');
    await retryMod.sweepPendingStorageDeletions(pgDb, {
      nowMs: Date.parse('2026-12-26T01:00:00.000Z'),
    });

    assert.equal(executedSql.some((s) => /SERIAL PRIMARY KEY/i.test(s)), true);
    assert.equal(executedSql.some((s) => /ON CONFLICT DO NOTHING/i.test(s)), true);
    assert.equal(executedSql.some((s) => /\?/.test(s)), false, 'Postgres SQL must not keep ? placeholders');

    const startSource = fs.readFileSync(path.resolve('server/start.js'), 'utf8');
    assert.match(startSource, /sweepPendingStorageDeletions\(db\)/);
  });
});
