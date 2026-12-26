// API tests verifying unreadable garment IDs match missing garment IDs (404),
// while shared-closet viewers still receive 403 and owners keep working.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-garment-unknown-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'garment-unknown.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [{ default: express }, { createApiRouter }, dbMod, lifeServiceMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/garmentLifeEventService.js'),
]);

interface UserCtx {
  id: number;
  username: string;
  token: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

describe('Unreadable garment numbers match missing garment numbers (404)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;
  let adminToken = '';
  let owner!: UserCtx;
  let stranger!: UserCtx;
  let viewer!: UserCtx;
  let sharedClosetKey = '';
  let sharedClosetId = 0;
  let ownerPersonalId = 0;
  let ownerLockedId = 0;
  let ownerWishlistId = 0;
  let ownerPersonalLifeEventId = '';
  let sharedGarmentId = 0;
  let sharedLifeEventId = '';
  const missingId = 999999999;

  async function api(method: string, url: string, token?: string, body?: unknown) {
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
    const password = 'UserPass123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as {
      id: number;
      defaultCloset: string;
      wishlistClosetKey: string;
    };
    return {
      id: Number(user.id),
      username,
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
      wishlistClosetKey: user.wishlistClosetKey,
    };
  }

  async function createGarment(closetOwner: string, name: string, token: string): Promise<number> {
    const res = await api('POST', '/garments', token, {
      closet_owner: closetOwner,
      name,
      category: 'top',
      subcategory: 'shirt',
      color_name: '네이비',
      color_hex: '#1E293B',
    });
    assert.equal(res.status, 201);
    return Number((res.json.garment as { id: number }).id);
  }

  before(async () => {
    await dbMod.initDb();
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

    owner = await createUser('unknown_owner_u');
    stranger = await createUser('unknown_stranger_u');
    viewer = await createUser('unknown_viewer_u');

    ownerPersonalId = await createGarment(owner.defaultCloset, '개인 비공개 셔츠', owner.token);
    ownerLockedId = await createGarment(owner.defaultCloset, '공식 잠금 셔츠', owner.token);
    await db
      .prepare('UPDATE garments SET official_locked = 1 WHERE id = ?')
      .run(ownerLockedId);
    ownerWishlistId = await createGarment(owner.wishlistClosetKey, '위시 비공개 셔츠', owner.token);

    const seoulToday = lifeServiceMod.getSeoulTodayIso();
    const personalLife = await api('POST', `/garments/${ownerPersonalId}/life`, owner.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'home',
    });
    assert.equal(personalLife.status, 201);
    ownerPersonalLifeEventId = String((personalLife.json.event as { id: string }).id);

    const sharedCreated = await api('POST', '/closets', owner.token, { name: 'Viewer Test Closet' });
    assert.equal(sharedCreated.status, 201);
    sharedClosetKey = String((sharedCreated.json.closet as { closetKey: string }).closetKey);
    sharedClosetId = Number((sharedCreated.json.closet as { id: number }).id);

    await db
      .prepare(
        `INSERT INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'viewer', ?)`
      )
      .run(sharedClosetId, viewer.id, viewer.username);

    sharedGarmentId = await createGarment(sharedClosetKey, '공유 읽기전용 셔츠', owner.token);
    const sharedLife = await api('POST', `/garments/${sharedGarmentId}/life`, owner.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'home',
    });
    assert.equal(sharedLife.status, 201);
    sharedLifeEventId = String((sharedLife.json.event as { id: string }).id);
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

  it('returns identical 404 status and body for missing, other personal, locked personal, and wishlist items', async () => {
    const seoulToday = lifeServiceMod.getSeoulTodayIso();

    const patchMissing = await api('PATCH', `/garments/${missingId}`, stranger.token, {
      name: '변경 시도',
    });
    assert.equal(patchMissing.status, 404);
    assert.deepEqual(patchMissing.json, { error: '아이템을 찾을 수 없습니다.' });

    for (const targetId of [ownerPersonalId, ownerLockedId, ownerWishlistId]) {
      const res = await api('PATCH', `/garments/${targetId}`, stranger.token, {
        name: '변경 시도',
      });
      assert.equal(res.status, patchMissing.status);
      assert.deepEqual(res.json, patchMissing.json);
    }

    const wearMissing = await api('POST', `/garments/${missingId}/wear`, stranger.token);
    assert.equal(wearMissing.status, 404);
    assert.deepEqual(wearMissing.json, { error: '아이템을 찾을 수 없습니다.' });

    for (const targetId of [ownerPersonalId, ownerWishlistId]) {
      const res = await api('POST', `/garments/${targetId}/wear`, stranger.token);
      assert.equal(res.status, wearMissing.status);
      assert.deepEqual(res.json, wearMissing.json);
    }

    const delMissing = await api('DELETE', `/garments/${missingId}`, stranger.token);
    assert.equal(delMissing.status, 404);
    assert.deepEqual(delMissing.json, { error: '아이템을 찾을 수 없습니다.' });

    for (const targetId of [ownerPersonalId, ownerWishlistId]) {
      const res = await api('DELETE', `/garments/${targetId}`, stranger.token);
      assert.equal(res.status, delMissing.status);
      assert.deepEqual(res.json, delMissing.json);
    }

    const lifeGetMissing = await api('GET', `/garments/${missingId}/life`, stranger.token);
    assert.equal(lifeGetMissing.status, 404);
    assert.deepEqual(lifeGetMissing.json, { error: '아이템을 찾을 수 없습니다.' });

    for (const targetId of [ownerPersonalId, ownerWishlistId]) {
      const res = await api('GET', `/garments/${targetId}/life`, stranger.token);
      assert.equal(res.status, lifeGetMissing.status);
      assert.deepEqual(res.json, lifeGetMissing.json);
    }

    const lifePostMissing = await api('POST', `/garments/${missingId}/life`, stranger.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'home',
    });
    assert.equal(lifePostMissing.status, 404);
    assert.deepEqual(lifePostMissing.json, { ok: false, error: '아이템을 찾을 수 없습니다.' });

    for (const targetId of [ownerPersonalId, ownerWishlistId]) {
      const res = await api('POST', `/garments/${targetId}/life`, stranger.token, {
        kind: 'wash',
        eventDate: seoulToday,
        method: 'home',
      });
      assert.equal(res.status, lifePostMissing.status);
      assert.deepEqual(res.json, lifePostMissing.json);
    }

    const lifeDelMissing = await api(
      'DELETE',
      `/garments/${missingId}/life/${ownerPersonalLifeEventId}`,
      stranger.token
    );
    assert.equal(lifeDelMissing.status, 404);
    assert.deepEqual(lifeDelMissing.json, { error: '아이템을 찾을 수 없습니다.' });

    for (const targetId of [ownerPersonalId, ownerWishlistId]) {
      const res = await api(
        'DELETE',
        `/garments/${targetId}/life/${ownerPersonalLifeEventId}`,
        stranger.token
      );
      assert.equal(res.status, lifeDelMissing.status);
      assert.deepEqual(res.json, lifeDelMissing.json);
    }

    // Confirm stranger probes left owner rows intact.
    assert.ok(await db.prepare('SELECT id FROM garments WHERE id = ?').get(ownerPersonalId));
    assert.ok(await db.prepare('SELECT id FROM garments WHERE id = ?').get(ownerLockedId));
    assert.ok(await db.prepare('SELECT id FROM garments WHERE id = ?').get(ownerWishlistId));
  });

  it('keeps 403 and existing messages for shared-closet viewers and allows owners to succeed', async () => {
    const seoulToday = lifeServiceMod.getSeoulTodayIso();

    const viewerPatch = await api('PATCH', `/garments/${sharedGarmentId}`, viewer.token, {
      name: '뷰어 수정 시도',
    });
    assert.equal(viewerPatch.status, 403);
    assert.deepEqual(viewerPatch.json, {
      error: '다른 사용자의 옷장 아이템은 수정할 수 없습니다.',
    });

    const viewerWear = await api('POST', `/garments/${sharedGarmentId}/wear`, viewer.token);
    assert.equal(viewerWear.status, 403);
    assert.deepEqual(viewerWear.json, {
      error: '다른 사용자의 옷장 아이템은 착용 기록할 수 없습니다.',
    });

    const viewerDel = await api('DELETE', `/garments/${sharedGarmentId}`, viewer.token);
    assert.equal(viewerDel.status, 403);
    assert.deepEqual(viewerDel.json, {
      error: '다른 사용자의 옷장 아이템은 삭제할 수 없습니다.',
    });

    const viewerLifeGet = await api('GET', `/garments/${sharedGarmentId}/life`, viewer.token);
    assert.equal(viewerLifeGet.status, 200);

    const viewerLifePost = await api('POST', `/garments/${sharedGarmentId}/life`, viewer.token, {
      kind: 'wash',
      eventDate: seoulToday,
      method: 'home',
    });
    assert.equal(viewerLifePost.status, 403);
    assert.deepEqual(viewerLifePost.json, {
      ok: false,
      error: '다른 사용자의 옷장 아이템은 기록할 수 없습니다.',
    });

    const viewerLifeDel = await api(
      'DELETE',
      `/garments/${sharedGarmentId}/life/${sharedLifeEventId}`,
      viewer.token
    );
    assert.equal(viewerLifeDel.status, 403);
    assert.deepEqual(viewerLifeDel.json, {
      error: '다른 사용자의 옷장 아이템 기록은 삭제할 수 없습니다.',
    });

    // Owner checks: rights pass, official lock returns 403 OFFICIAL_LOCKED_FIELD, wishlist wear returns 400.
    const ownerLockedPatch = await api('PATCH', `/garments/${ownerLockedId}`, owner.token, {
      name: '공식 이름 변경',
    });
    assert.equal(ownerLockedPatch.status, 403);
    assert.equal(ownerLockedPatch.json.code, 'OFFICIAL_LOCKED_FIELD');

    const ownerWishlistWear = await api('POST', `/garments/${ownerWishlistId}/wear`, owner.token);
    assert.equal(ownerWishlistWear.status, 400);

    const ownerPatch = await api('PATCH', `/garments/${sharedGarmentId}`, owner.token, {
      name: '주인 수정 셔츠',
    });
    assert.equal(ownerPatch.status, 200);

    const ownerWear = await api('POST', `/garments/${sharedGarmentId}/wear`, owner.token);
    assert.equal(ownerWear.status, 200);

    const ownerLifeDel = await api(
      'DELETE',
      `/garments/${sharedGarmentId}/life/${sharedLifeEventId}`,
      owner.token
    );
    assert.equal(ownerLifeDel.status, 200);

    const ownerDel = await api('DELETE', `/garments/${sharedGarmentId}`, owner.token);
    assert.equal(ownerDel.status, 200);
  });
});
