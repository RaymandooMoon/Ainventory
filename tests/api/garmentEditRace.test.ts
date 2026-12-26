// API tests for concurrent garment edits, Seoul wear date, and garment id validation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-garment-edit-race-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-garment-edit-race.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface DbStatement {
  get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
  all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
  run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
}

interface DbLike {
  prepare: (sql: string) => DbStatement;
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

interface MemberCtx {
  token: string;
  defaultCloset: string;
}

const db = dbMod.default as unknown as DbLike;
const storage = dbMod.storage as unknown as StorageLike;

describe('Garment edit races, Seoul wear date, and id validation', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let member!: MemberCtx;

  const origPrepare = db.prepare.bind(db);
  const origPutUpload = storage.putUpload.bind(storage);
  const origDeleteUpload = storage.deleteUpload.bind(storage);
  const uploadedUrls = new Set<string>();

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ): Promise<ApiResp> {
    const headers: Record<string, string> = { ...(extraHeaders || {}) };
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

  async function createGarment(name: string): Promise<number> {
    const res = await api('POST', '/garments', member.token, {
      closet_owner: member.defaultCloset,
      name,
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
      fabric: 'cotton',
      wear_count: 1,
      image_url: '/seed/cream-knit.jpg',
      notes: 'initial memo',
    });
    assert.equal(res.status, 201);
    return Number((res.json.garment as { id: number }).id);
  }

  function interceptFirstGarmentRead(
    garmentId: number,
    afterFirstRead: () => Promise<void>
  ): { wasTriggered: () => boolean; restore: () => void } {
    let triggered = false;
    db.prepare = (sql: string): DbStatement => {
      const stmt = origPrepare(sql);
      if (!/SELECT\s+\*\s+FROM\s+garments\s+WHERE\s+id\s*=/i.test(sql)) return stmt;
      return {
        get: async (...params: unknown[]) => {
          const row = await stmt.get(...params);
          if (!triggered && Number(params[0]) === garmentId) {
            triggered = true;
            await afterFirstRead();
          }
          return row;
        },
        all: (...params: unknown[]) => stmt.all(...params),
        run: (...params: unknown[]) => stmt.run(...params),
      };
    };
    return {
      wasTriggered: () => triggered,
      restore: () => {
        db.prepare = origPrepare;
      },
    };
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
    const adminToken = String(adminLogin.json.token || '');

    const username = 'edit_race_user';
    const password = 'EditRaceUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);

    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as { defaultCloset: string };
    member = {
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
    };
  });

  after(async () => {
    db.prepare = origPrepare;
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

  it('keeps wear count, pictures, notes, and inscription saved between read and write on a favourite PATCH', async () => {
    const gid = await createGarment('동시 수정 테스트 셔츠');
    const interceptor = interceptFirstGarmentRead(gid, async () => {
      await origPrepare(
        `UPDATE garments
         SET wear_count = wear_count + 1,
             last_worn_date = '2026-12-27',
             image_url = '/seed/navy-shirt.jpg',
             original_front_url = '/uploads/orig-fresh.png',
             cutout_source = 'ai',
             custom_texture = 1,
             notes = 'concurrent note',
             custom_rune_note = 'heirloom'
         WHERE id = ?`
      ).run(gid);
    });

    try {
      const res = await api('PATCH', `/garments/${gid}`, member.token, { is_favorite: true });
      assert.equal(interceptor.wasTriggered(), true);
      assert.equal(res.status, 200);
      const garment = res.json.garment as Record<string, unknown>;
      assert.equal(garment.is_favorite, true);
      assert.equal(Number(garment.wear_count), 2);
      assert.equal(garment.last_worn_date, '2026-12-27');
      assert.equal(garment.image_url, '/seed/navy-shirt.jpg');
      assert.equal(garment.original_front_url, '/uploads/orig-fresh.png');
      assert.equal(garment.cutout_source, 'ai');
      assert.equal(garment.custom_texture, true);
      assert.equal(garment.notes, 'concurrent note');
      assert.equal(garment.custom_rune_note, 'heirloom');
    } finally {
      interceptor.restore();
    }

    const row = await origPrepare(
      `SELECT is_favorite, wear_count, last_worn_date, image_url, original_front_url,
              cutout_source, custom_texture, notes, custom_rune_note
       FROM garments WHERE id = ?`
    ).get(gid);
    assert.equal(Number(row?.is_favorite), 1);
    assert.equal(Number(row?.wear_count), 2);
    assert.equal(row?.last_worn_date, '2026-12-27');
    assert.equal(row?.image_url, '/seed/navy-shirt.jpg');
    assert.equal(row?.original_front_url, '/uploads/orig-fresh.png');
    assert.equal(row?.cutout_source, 'ai');
    assert.equal(Number(row?.custom_texture), 1);
    assert.equal(row?.notes, 'concurrent note');
    assert.equal(row?.custom_rune_note, 'heirloom');
  });

  it('re-checks official lock inside the write and cleans up the newly uploaded picture', async () => {
    const gid = await createGarment('잠금 경합 테스트 셔츠');
    let lastUploadedUrl = '';
    storage.putUpload = async (filename, buffer, contentType) => {
      const stored = await origPutUpload(filename, buffer, contentType);
      if (stored?.url) {
        uploadedUrls.add(stored.url);
        lastUploadedUrl = stored.url;
      }
      return stored;
    };

    const interceptor = interceptFirstGarmentRead(gid, async () => {
      await origPrepare('UPDATE garments SET official_locked = 1 WHERE id = ?').run(gid);
    });

    try {
      const res = await api('PATCH', `/garments/${gid}`, member.token, {
        name: '변경하면 안 되는 이름',
        image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(interceptor.wasTriggered(), true);
      assert.equal(res.status, 403);
      assert.equal(res.json.code, 'OFFICIAL_LOCKED_FIELD');
      assert.ok(lastUploadedUrl.startsWith('/uploads/'));

      const pendingKey = `uploads/${path.basename(lastUploadedUrl)}`;
      const pendingRow = await origPrepare(
        'SELECT storage_key FROM pending_storage_deletions WHERE storage_key = ?'
      ).get(pendingKey);
      assert.equal(pendingRow?.storage_key, pendingKey);

      const row = await origPrepare('SELECT name, image_url FROM garments WHERE id = ?').get(gid);
      assert.equal(row?.name, '잠금 경합 테스트 셔츠');
      assert.equal(row?.image_url, '/seed/cream-knit.jpg');
    } finally {
      interceptor.restore();
      storage.putUpload = async (filename, buffer, contentType) => {
        const stored = await origPutUpload(filename, buffer, contentType);
        if (stored?.url) uploadedUrls.add(stored.url);
        return stored;
      };
    }
  });

  it('unlinks the image replaced from the locked row rather than the stale pre-read image', async () => {
    const gid = await createGarment('이미지 교체 경합 테스트 셔츠');
    await origPrepare(
      'UPDATE garments SET image_url = ?, original_front_url = ? WHERE id = ?'
    ).run('/uploads/edit-race-stale-a.png', '/uploads/edit-race-orig.png', gid);

    const deletedFiles: string[] = [];
    storage.deleteUpload = async (filename) => {
      deletedFiles.push(filename);
    };
    const interceptor = interceptFirstGarmentRead(gid, async () => {
      await origPrepare('UPDATE garments SET image_url = ? WHERE id = ?').run(
        '/uploads/edit-race-fresh-b.png',
        gid
      );
    });

    try {
      const res = await api('PATCH', `/garments/${gid}`, member.token, {
        image_data: TINY_PNG_DATA_URL,
      });
      assert.equal(interceptor.wasTriggered(), true);
      assert.equal(res.status, 200);
      assert.equal(deletedFiles.includes('edit-race-fresh-b.png'), true);
      assert.equal(deletedFiles.includes('edit-race-stale-a.png'), false);
    } finally {
      interceptor.restore();
      storage.deleteUpload = origDeleteUpload;
    }
  });

  it('records today in Asia/Seoul at 00:30 KST instead of the UTC previous day', async (t) => {
    const gid = await createGarment('서울 날짜 착용 테스트 셔츠');
    const realNow = new Date();
    let seoulHalfPastMidnightMs = Date.UTC(
      realNow.getUTCFullYear(),
      realNow.getUTCMonth(),
      realNow.getUTCDate(),
      15,
      30,
      0
    );
    if (seoulHalfPastMidnightMs < realNow.getTime()) {
      seoulHalfPastMidnightMs += 24 * 3_600_000;
    }
    const utcDate = new Date(seoulHalfPastMidnightMs).toISOString().slice(0, 10);
    const expectedSeoulDate = new Date(seoulHalfPastMidnightMs + 9 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    assert.notEqual(expectedSeoulDate, utcDate);

    t.mock.timers.enable({ apis: ['Date'], now: seoulHalfPastMidnightMs });
    try {
      const res = await api('POST', `/garments/${gid}/wear`, member.token);
      assert.equal(res.status, 200);
      const garment = res.json.garment as Record<string, unknown>;
      assert.equal(Number(garment.wear_count), 2);
      assert.equal(garment.last_worn_date, expectedSeoulDate);
    } finally {
      t.mock.timers.reset();
    }

    const row = await origPrepare(
      'SELECT wear_count, last_worn_date FROM garments WHERE id = ?'
    ).get(gid);
    assert.equal(Number(row?.wear_count), 2);
    assert.equal(row?.last_worn_date, expectedSeoulDate);
  });

  it('returns 400 for non-positive or non-safe-integer ids without querying garments or idempotency', async () => {
    const badIds = ['abc', '0', '-1', '1.5', '1.0', '1e2', '0x10', '9007199254740992'];
    let blockedQueryCount = 0;

    db.prepare = (sql: string): DbStatement => {
      const isBlockedQuery =
        /\bFROM\s+garments\s+WHERE\s+id\b|\b(?:UPDATE|DELETE)\s+(?:FROM\s+)?garments\b|\bINTO\s+api_idempotency_keys\b|\bFROM\s+api_idempotency_keys\b/i.test(
          sql
        );
      const stmt = origPrepare(sql);
      if (!isBlockedQuery) return stmt;
      return {
        get: async (...params: unknown[]) => {
          blockedQueryCount += 1;
          return stmt.get(...params);
        },
        all: async (...params: unknown[]) => {
          blockedQueryCount += 1;
          return stmt.all(...params);
        },
        run: async (...params: unknown[]) => {
          blockedQueryCount += 1;
          return stmt.run(...params);
        },
      };
    };

    try {
      for (let i = 0; i < badIds.length; i += 1) {
        const badId = badIds[i];
        const patchRes = await api('PATCH', `/garments/${badId}`, member.token, {
          is_favorite: true,
        });
        assert.equal(patchRes.status, 400, `PATCH ${badId} expected 400`);
        assert.equal(patchRes.json.code, 'INVALID_GARMENT_ID');

        const wearRes = await api('POST', `/garments/${badId}/wear`, member.token, undefined, {
          'X-Idempotency-Key': `bad-wear-id-${i}-00001`,
        });
        assert.equal(wearRes.status, 400, `POST wear ${badId} expected 400`);
        assert.equal(wearRes.json.code, 'INVALID_GARMENT_ID');

        const delRes = await api('DELETE', `/garments/${badId}`, member.token);
        assert.equal(delRes.status, 400, `DELETE ${badId} expected 400`);
        assert.equal(delRes.json.code, 'INVALID_GARMENT_ID');
      }
      assert.equal(blockedQueryCount, 0);
    } finally {
      db.prepare = origPrepare;
    }

    assert.equal((await api('PATCH', '/garments/999999999', member.token, { is_favorite: true })).status, 404);
    assert.equal((await api('POST', '/garments/999999999/wear', member.token)).status, 404);
    assert.equal((await api('DELETE', '/garments/999999999', member.token)).status, 404);
  });
});
