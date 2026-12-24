// 피팅 작업 결과 이미지 24시간 보관 정리 테스트
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-vton-retention-test-'));
const isolatedDbPath = path.join(tmpDir, 'vton-retention.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [
  { default: express },
  { createApiRouter },
  { createVtonRouter },
  dbMod,
  dbAdapterMod,
  vtonJobMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/vtonRouter.js'),
  import('../../server/db.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/vtonJobService.js'),
]);

interface DbLike {
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
    all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
    run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
  };
}

interface TestUser {
  id: number;
  token: string;
}

const db = dbMod.default as unknown as DbLike;
const SAMPLE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const HOUR_MS = 60 * 60 * 1000;
const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('VTON job result 24-hour retention sweep', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let member!: TestUser;

  async function registerUser(email: string, displayName: string): Promise<TestUser> {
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
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'female',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number };
    };
    return { id: regBody.user.id, token: regBody.token };
  }

  async function insertVtonJobRow(params: {
    id: string;
    userId: number;
    status: string;
    result: Record<string, unknown> | null;
    quotaUnits?: number;
    quotaRefunded?: number;
    createdAt: string;
    updatedAt?: string;
  }) {
    await db
      .prepare(
        `INSERT INTO vton_jobs (
           id, user_id, status, progress_pct, stage_label, payload_hash,
           result_json, error_message, quota_units, quota_refunded, created_at, updated_at
         ) VALUES (?, ?, ?, 100, '가상 피팅이 완료되었어요', 'hash_test', ?, NULL, ?, ?, ?, ?)`
      )
      .run(
        params.id,
        params.userId,
        params.status,
        params.result ? JSON.stringify(params.result) : null,
        params.quotaUnits ?? 1,
        params.quotaRefunded ?? 0,
        params.createdAt,
        params.updatedAt ?? params.createdAt
      );
  }

  before(async () => {
    await dbMod.initDb();
    await vtonJobMod.ensureVtonJobsTable(dbMod.default);
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/vton', createVtonRouter({ db: dbMod.default }));
    app.use('/api', createApiRouter());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    member = await registerUser('vton-retention@example.com', 'Retention Tester');
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('empties image data only for finished jobs older than 24h created at or after VTON_RESULT_RETENTION_START', async () => {
    assert.equal(vtonJobMod.VTON_RESULT_RETENTION_START, '2026-12-25T00:00:00Z');
    const startMs = Date.parse(vtonJobMod.VTON_RESULT_RETENTION_START);

    const richResult = {
      ok: true,
      mode: '2d-vton',
      provider: 'gemini-vton',
      model: 'gemini-nano-banana-3',
      geminiUsed: true,
      comboHash: 'a'.repeat(64),
      baseHash: 'b'.repeat(64),
      cacheKey: `combo-${'a'.repeat(64)}`,
      compositeImageUrl: SAMPLE_DATA_URL,
      baseModelImageUrl: SAMPLE_DATA_URL,
      imageUrl: SAMPLE_DATA_URL,
      afterImageUrl: SAMPLE_DATA_URL,
      panelImages: { '0': SAMPLE_DATA_URL, '45': SAMPLE_DATA_URL },
      fallbackReason: null,
    };

    // 기준 시각 이전 작업은 기간이 지나도 건드리지 않는다.
    await insertVtonJobRow({
      id: 'vton_before_start',
      userId: member.id,
      status: 'completed',
      result: richResult,
      createdAt: '2026-12-24T23:59:59.999Z',
    });

    // 기준 시각 정각에 생성된 완료 작업은 24시간이 지나면 이미지만 비운다.
    await insertVtonJobRow({
      id: 'vton_at_start_expired',
      userId: member.id,
      status: 'completed',
      result: richResult,
      quotaUnits: 1,
      quotaRefunded: 0,
      createdAt: '2026-12-25T00:00:00.000Z',
    });

    // SQLite/Postgres 기본 UTC 공백 형식 시각도 동일하게 정리한다.
    await insertVtonJobRow({
      id: 'vton_space_utc_expired',
      userId: member.id,
      status: 'completed',
      result: { ok: true, provider: 'gemini-vton', geminiUsed: true, compositeImageUrl: SAMPLE_DATA_URL },
      createdAt: '2026-12-25 00:00:00',
    });

    // 24시간이 지나지 않은 완료 작업은 이미지를 유지한다.
    await insertVtonJobRow({
      id: 'vton_recent_completed',
      userId: member.id,
      status: 'completed',
      result: richResult,
      createdAt: '2026-12-25T12:00:00.000Z',
    });

    // 아직 끝나지 않은 작업은 24시간이 지나도 건드리지 않는다.
    await insertVtonJobRow({
      id: 'vton_running_old',
      userId: member.id,
      status: 'running',
      result: richResult,
      createdAt: '2026-12-25T00:00:00.000Z',
    });

    // 정확히 24시간 시점에는 아직 24시간을 넘기지 않았으므로 정리하지 않는다.
    const atExact24h = await vtonJobMod.sweepExpiredVtonJobResults(dbMod.default, startMs + 24 * HOUR_MS);
    assert.equal(atExact24h.sweptCount, 0);

    // 24시간 1분 후 정리 시 대상 완료 작업 2건의 이미지만 비운다.
    const after24h = await vtonJobMod.sweepExpiredVtonJobResults(
      dbMod.default,
      startMs + 24 * HOUR_MS + 60_000
    );
    assert.equal(after24h.sweptCount, 2);

    // 기준 시각 이전 작업은 그대로 남아야 한다.
    const legacyRow = await db.prepare('SELECT * FROM vton_jobs WHERE id = ?').get('vton_before_start');
    assert.ok(legacyRow);
    assert.ok(String(legacyRow.result_json).includes(SAMPLE_DATA_URL));

    // 만료 정리된 행은 상태·할당량·메타를 유지하고 이미지 데이터만 비워야 한다.
    const sweptRow = await db.prepare('SELECT * FROM vton_jobs WHERE id = ?').get('vton_at_start_expired');
    assert.ok(sweptRow);
    assert.equal(sweptRow.status, 'completed');
    assert.equal(Number(sweptRow.quota_units), 1);
    assert.equal(Number(sweptRow.quota_refunded), 0);
    assert.equal(String(sweptRow.result_json).includes('data:image/'), false);
    const sweptResult = JSON.parse(String(sweptRow.result_json)) as Record<string, unknown>;
    assert.equal(sweptResult.compositeImageUrl, null);
    assert.equal(sweptResult.baseModelImageUrl, null);
    assert.equal(sweptResult.imageUrl, null);
    assert.equal(sweptResult.afterImageUrl, null);
    assert.equal(sweptResult.panelImages, null);
    assert.equal(sweptResult.geminiUsed, false);
    assert.equal(sweptResult.fallbackReason, vtonJobMod.VTON_RESULT_EXPIRED_REASON);
    assert.equal(sweptResult.resultExpired, true);
    assert.equal(sweptResult.cacheKey, `combo-${'a'.repeat(64)}`);

    // 공백 형식 UTC 행도 이미지가 비워져야 한다.
    const spaceRow = await db.prepare('SELECT * FROM vton_jobs WHERE id = ?').get('vton_space_utc_expired');
    assert.ok(spaceRow);
    assert.equal(String(spaceRow.result_json).includes('data:image/'), false);

    // 24시간 미만 완료 작업과 진행 중 작업은 그대로 남아야 한다.
    const recentRow = await db.prepare('SELECT * FROM vton_jobs WHERE id = ?').get('vton_recent_completed');
    assert.ok(String(recentRow?.result_json).includes(SAMPLE_DATA_URL));
    const runningRow = await db.prepare('SELECT * FROM vton_jobs WHERE id = ?').get('vton_running_old');
    assert.ok(String(runningRow?.result_json).includes(SAMPLE_DATA_URL));

    // 같은 시점에 다시 실행해도 중복 갱신이 일어나지 않는다.
    const repeat = await vtonJobMod.sweepExpiredVtonJobResults(
      dbMod.default,
      startMs + 24 * HOUR_MS + 60_000
    );
    assert.equal(repeat.sweptCount, 0);
  });

  it('returns client-handled fallback result when reading an expired job via GET /api/vton/jobs/:id and SSE', async () => {
    const res = await fetch(`${baseUrl}/api/vton/jobs/vton_at_start_expired`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      job: {
        id: string;
        status: string;
        quotaUnits: number;
        quotaRefunded: boolean;
        result: {
          compositeImageUrl: string | null;
          baseModelImageUrl: string | null;
          panelImages: unknown;
          geminiUsed: boolean;
          fallbackReason: string | null;
          resultExpired: boolean;
        } | null;
      };
    };
    assert.equal(body.ok, true);
    assert.equal(body.job.id, 'vton_at_start_expired');
    assert.equal(body.job.status, 'completed');
    assert.equal(body.job.quotaUnits, 1);
    assert.equal(body.job.quotaRefunded, false);
    assert.ok(body.job.result);
    assert.equal(body.job.result.compositeImageUrl, null);
    assert.equal(body.job.result.baseModelImageUrl, null);
    assert.equal(body.job.result.panelImages, null);
    assert.equal(body.job.result.geminiUsed, false);
    assert.equal(body.job.result.fallbackReason, vtonJobMod.VTON_RESULT_EXPIRED_REASON);
    assert.equal(body.job.result.resultExpired, true);
    assert.equal(JSON.stringify(body).includes('data:image/'), false);

    // SSE 스트림도 비워진 결과를 그대로 내려주고 즉시 종료한다.
    const sseRes = await fetch(`${baseUrl}/api/vton/jobs/vton_at_start_expired/stream`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(sseRes.status, 200);
    const sseText = await sseRes.text();
    assert.equal(sseText.includes('data:image/'), false);
    assert.ok(sseText.includes('"status":"completed"'));
    assert.ok(sseText.includes(`"fallbackReason":"${vtonJobMod.VTON_RESULT_EXPIRED_REASON}"`));
  });

  it('uses PostgreSQL-compatible SQL and wires the sweep into the hourly timer in server/start.js', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        queries.push({ sql, params });
        if (/^\s*SELECT\b/i.test(sql)) {
          return {
            rows: [
              {
                id: 'vton_pg_1',
                result_json: JSON.stringify({
                  ok: true,
                  provider: 'gemini-vton',
                  geminiUsed: true,
                  compositeImageUrl: SAMPLE_DATA_URL,
                }),
                created_at: '2026-12-25T00:00:00.000Z',
              },
            ],
          };
        }
        return { rows: [], rowCount: 1 };
      },
      async connect() {
        return {
          query: (sql: string, params?: unknown[]) => mockPool.query(sql, params),
          release() {},
        };
      },
      async end() {},
    };

    const { db: pgDb } = dbAdapterMod.createPostgresAdapterFromPool(mockPool);
    const pgNowMs = Date.parse('2026-12-26T02:00:00.000Z');
    const res = await vtonJobMod.sweepExpiredVtonJobResults(pgDb, pgNowMs);
    assert.equal(res.sweptCount, 1);
    assert.equal(queries.length, 2);
    assert.match(queries[0].sql, /\$1/);
    assert.match(queries[0].sql, /\$2/);
    assert.match(queries[1].sql, /UPDATE vton_jobs/i);
    assert.match(queries[1].sql, /\$1/);
    assert.match(queries[1].sql, /\$3/);
    assert.equal(String(queries[1].params[0]).includes('data:image/'), false);

    // server/start.js의 1시간 주기 타이머에서 정리 함수를 호출하는지 확인한다.
    const startSrc = fs.readFileSync(path.join(REPO_ROOT, 'server', 'start.js'), 'utf8');
    assert.match(startSrc, /import\s*\{[^}]*sweepExpiredVtonJobResults[^}]*\}\s*from\s*'\.\/vtonJobService\.js'/);
    assert.match(startSrc, /sweepExpiredVtonJobResults\(db\)/);
  });
});
