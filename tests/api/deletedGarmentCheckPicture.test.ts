import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-deleted-check-pic-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-deleted-check-pic.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;
delete process.env.GCS_PRIVATE_BUCKET;

const [
  { default: express },
  { createApiRouter },
  { createGcsUploadHandler },
  dbMod,
  { encodeRgbaToPngDataUrl },
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/start.js'),
  import('../../server/db.js'),
  import('../../server/vtonQcMiddleware.js'),
]);

interface MemberCtx {
  id: number;
  token: string;
  defaultCloset: string;
}

interface GarmentDto {
  id: number;
  image_url: string;
}

interface CheckRow {
  id: number;
  image_url: string;
  picture_released: number;
  was_bought: number;
  added_garment_id: number | null;
}

function makePngDataUrl(tag: number): string {
  return encodeRgbaToPngDataUrl(1, 1, new Uint8ClampedArray([tag, 0, 0, 255]));
}

describe('Deleted garment releases its bought shopping check picture', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let member!: MemberCtx;
  const createdUploadFiles = new Set<string>();

  function trackUploadUrl(url: unknown): void {
    if (typeof url === 'string' && url.startsWith('/uploads/')) {
      createdUploadFiles.add(path.basename(url));
    }
  }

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

  async function fetchUpload(uploadUrl: string, token: string): Promise<number> {
    const res = await fetch(`${baseUrl}${uploadUrl}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return res.status;
  }

  async function readCheckRow(checkId: number): Promise<CheckRow | undefined> {
    return (await dbMod.default
      .prepare(
        'SELECT id, image_url, picture_released, was_bought, added_garment_id FROM shopping_checks WHERE id = ?'
      )
      .get(checkId)) as CheckRow | undefined;
  }

  async function readHistoryImage(checkId: number): Promise<string> {
    const res = await api('GET', `/shopping/history?closet=${member.defaultCloset}`, member.token);
    assert.equal(res.status, 200);
    const rows = res.json.history as Array<Record<string, unknown>>;
    const row = rows.find((entry) => Number(entry.id) === checkId);
    assert.ok(row);
    assert.equal(Object.hasOwn(row, 'added_garment_id'), false);
    assert.equal(Object.hasOwn(row, 'was_bought'), false);
    assert.equal(Object.hasOwn(row, 'picture_released'), false);
    return String(row.image_url || '');
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter());
    app.use('/uploads', createGcsUploadHandler({ db: dbMod.default, storage: dbMod.storage }));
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

    const username = 'check_del_member';
    const password = 'CheckDelUser123!';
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
    member = {
      id: Number(user.id),
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
    };
  });

  after(async () => {
    for (const filename of createdUploadFiles) {
      await dbMod.storage.deleteUpload(filename).catch(() => {});
    }
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('releases the check picture, removes the stored file, and shows a studio image after deleting a bought garment', async () => {
    const checkRes = await api('POST', '/shopping/analyze', member.token, {
      closet_owner: member.defaultCloset,
      candidate_name: 'Bought Coat',
      category: 'outer',
      subcategory: 'coat',
      image_data: makePngDataUrl(31),
      save_history: true,
    });
    assert.equal(checkRes.status, 200);
    const checkId = Number(checkRes.json.checkId);
    const photo = String((checkRes.json.candidate as { image_url: string }).image_url);
    trackUploadUrl(photo);
    assert.equal(await fetchUpload(photo, member.token), 200);

    const boughtRes = await api('POST', '/shopping/decision', member.token, {
      checkId,
      decision: 'bought',
      addToCloset: true,
    });
    assert.equal(boughtRes.status, 200);
    const garment = boughtRes.json.createdGarment as GarmentDto;
    assert.equal(garment.image_url, photo);

    const beforeDel = await readCheckRow(checkId);
    assert.ok(beforeDel);
    assert.equal(Number(beforeDel.was_bought), 1);
    assert.equal(Number(beforeDel.picture_released), 0);
    assert.equal(Number(beforeDel.added_garment_id), garment.id);

    const delRes = await api('DELETE', `/garments/${garment.id}`, member.token);
    assert.equal(delRes.status, 200);

    const afterDel = await readCheckRow(checkId);
    assert.ok(afterDel);
    assert.equal(afterDel.image_url, photo);
    assert.equal(Number(afterDel.was_bought), 1);
    assert.equal(Number(afterDel.picture_released), 1);
    assert.equal(await dbMod.storage.readUploadBuffer(path.basename(photo)), null);
    assert.equal(await fetchUpload(photo, member.token), 404);
    assert.match(await readHistoryImage(checkId), /^\/seed\//);
  });

  it('keeps a looked-at check picture when other garments are deleted', async () => {
    const checkRes = await api('POST', '/shopping/analyze', member.token, {
      closet_owner: member.defaultCloset,
      candidate_name: 'Looked Shirt',
      category: 'top',
      subcategory: 'shirt',
      image_data: makePngDataUrl(32),
      save_history: true,
    });
    assert.equal(checkRes.status, 200);
    const checkId = Number(checkRes.json.checkId);
    const lookedPhoto = String((checkRes.json.candidate as { image_url: string }).image_url);
    trackUploadUrl(lookedPhoto);

    const unrelatedRes = await api('POST', '/garments', member.token, {
      closet_owner: member.defaultCloset,
      name: 'Unrelated Shirt',
      category: 'top',
      subcategory: 'shirt',
      color_name: '블랙',
      color_hex: '#1D1D1F',
    });
    assert.equal(unrelatedRes.status, 201);
    const unrelatedId = Number((unrelatedRes.json.garment as GarmentDto).id);
    assert.equal((await api('DELETE', `/garments/${unrelatedId}`, member.token)).status, 200);

    const reuseRes = await api('POST', '/garments', member.token, {
      closet_owner: member.defaultCloset,
      name: 'Same Photo Shirt',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#FFFFFF',
      image_url: lookedPhoto,
    });
    assert.equal(reuseRes.status, 201);
    const reuseId = Number((reuseRes.json.garment as GarmentDto).id);
    assert.equal((await api('DELETE', `/garments/${reuseId}`, member.token)).status, 200);

    const checkRow = await readCheckRow(checkId);
    assert.ok(checkRow);
    assert.equal(Number(checkRow.was_bought), 0);
    assert.equal(Number(checkRow.picture_released), 0);
    assert.ok(await dbMod.storage.readUploadBuffer(path.basename(lookedPhoto)));
    assert.equal(await fetchUpload(lookedPhoto, member.token), 200);
    assert.equal(await readHistoryImage(checkId), lookedPhoto);
  });

  it('keeps the picture until the last garment sharing it is deleted', async () => {
    const checkRes = await api('POST', '/shopping/analyze', member.token, {
      closet_owner: member.defaultCloset,
      candidate_name: 'Shared Photo Knit',
      category: 'top',
      subcategory: 'knit',
      image_data: makePngDataUrl(33),
      save_history: true,
    });
    assert.equal(checkRes.status, 200);
    const checkId = Number(checkRes.json.checkId);
    const sharedPhoto = String((checkRes.json.candidate as { image_url: string }).image_url);
    trackUploadUrl(sharedPhoto);

    const boughtRes = await api('POST', '/shopping/decision', member.token, {
      checkId,
      decision: 'bought',
      addToCloset: true,
    });
    assert.equal(boughtRes.status, 200);
    const firstId = Number((boughtRes.json.createdGarment as GarmentDto).id);

    const secondRes = await api('POST', '/garments', member.token, {
      closet_owner: member.defaultCloset,
      name: 'Second Copy Knit',
      category: 'top',
      subcategory: 'knit',
      color_name: '그레이',
      color_hex: '#8E8E93',
      image_url: sharedPhoto,
    });
    assert.equal(secondRes.status, 201);
    const secondId = Number((secondRes.json.garment as GarmentDto).id);

    assert.equal((await api('DELETE', `/garments/${firstId}`, member.token)).status, 200);
    const afterFirst = await readCheckRow(checkId);
    assert.ok(afterFirst);
    assert.equal(Number(afterFirst.picture_released), 1);
    assert.ok(await dbMod.storage.readUploadBuffer(path.basename(sharedPhoto)));
    assert.equal(await fetchUpload(sharedPhoto, member.token), 200);
    assert.equal(await readHistoryImage(checkId), sharedPhoto);

    assert.equal((await api('DELETE', `/garments/${secondId}`, member.token)).status, 200);
    const afterSecond = await readCheckRow(checkId);
    assert.ok(afterSecond);
    assert.equal(afterSecond.image_url, sharedPhoto);
    assert.equal(Number(afterSecond.was_bought), 1);
    assert.equal(Number(afterSecond.picture_released), 1);
    assert.equal(await dbMod.storage.readUploadBuffer(path.basename(sharedPhoto)), null);
    assert.equal(await fetchUpload(sharedPhoto, member.token), 404);
    assert.match(await readHistoryImage(checkId), /^\/seed\//);
  });

  it('keeps the photo of a check marked as bought without adding when a separate garment with the same picture is deleted', async () => {
    const checkRes = await api('POST', '/shopping/analyze', member.token, {
      closet_owner: member.defaultCloset,
      candidate_name: 'Bought Without Adding',
      category: 'top',
      subcategory: 'shirt',
      image_data: makePngDataUrl(34),
      save_history: true,
    });
    assert.equal(checkRes.status, 200);
    const checkId = Number(checkRes.json.checkId);
    const photo = String((checkRes.json.candidate as { image_url: string }).image_url);
    trackUploadUrl(photo);

    const markBought = await api('POST', '/shopping/decision', member.token, {
      checkId,
      decision: 'bought',
      addToCloset: false,
    });
    assert.equal(markBought.status, 200);
    assert.equal(markBought.json.createdGarment, null);

    const separateRes = await api('POST', '/garments', member.token, {
      closet_owner: member.defaultCloset,
      name: 'Separate Same Photo Shirt',
      category: 'top',
      subcategory: 'shirt',
      color_name: '블랙',
      color_hex: '#1D1D1F',
      image_url: photo,
    });
    assert.equal(separateRes.status, 201);
    const separateId = Number((separateRes.json.garment as GarmentDto).id);

    assert.equal((await api('DELETE', `/garments/${separateId}`, member.token)).status, 200);
    const checkRow = await readCheckRow(checkId);
    assert.ok(checkRow);
    assert.equal(Number(checkRow.was_bought), 1);
    assert.equal(checkRow.added_garment_id, null);
    assert.equal(Number(checkRow.picture_released), 0);
    assert.ok(await dbMod.storage.readUploadBuffer(path.basename(photo)));
    assert.equal(await fetchUpload(photo, member.token), 200);
    assert.equal(await readHistoryImage(checkId), photo);
  });

  it('still releases a pre-column bought garment with unmodified notes and keeps one with edited notes', async () => {
    const legacyCheck = await api('POST', '/shopping/analyze', member.token, {
      closet_owner: member.defaultCloset,
      candidate_name: 'Legacy Released Knit',
      category: 'top',
      subcategory: 'knit',
      image_data: makePngDataUrl(35),
      save_history: true,
    });
    assert.equal(legacyCheck.status, 200);
    const legacyCheckId = Number(legacyCheck.json.checkId);
    const legacyPhoto = String((legacyCheck.json.candidate as { image_url: string }).image_url);
    trackUploadUrl(legacyPhoto);

    const legacyBought = await api('POST', '/shopping/decision', member.token, {
      checkId: legacyCheckId,
      decision: 'bought',
      addToCloset: true,
    });
    assert.equal(legacyBought.status, 200);
    const legacyGarmentId = Number((legacyBought.json.createdGarment as GarmentDto).id);
    await dbMod.default
      .prepare('UPDATE shopping_checks SET added_garment_id = NULL WHERE id = ?')
      .run(legacyCheckId);

    assert.equal((await api('DELETE', `/garments/${legacyGarmentId}`, member.token)).status, 200);
    const legacyAfter = await readCheckRow(legacyCheckId);
    assert.ok(legacyAfter);
    assert.equal(Number(legacyAfter.picture_released), 1);
    assert.equal(await dbMod.storage.readUploadBuffer(path.basename(legacyPhoto)), null);
    assert.equal(await fetchUpload(legacyPhoto, member.token), 404);
    assert.match(await readHistoryImage(legacyCheckId), /^\/seed\//);

    const editedCheck = await api('POST', '/shopping/analyze', member.token, {
      closet_owner: member.defaultCloset,
      candidate_name: 'Legacy Edited Knit',
      category: 'top',
      subcategory: 'knit',
      image_data: makePngDataUrl(36),
      save_history: true,
    });
    assert.equal(editedCheck.status, 200);
    const editedCheckId = Number(editedCheck.json.checkId);
    const editedPhoto = String((editedCheck.json.candidate as { image_url: string }).image_url);
    trackUploadUrl(editedPhoto);

    const editedBought = await api('POST', '/shopping/decision', member.token, {
      checkId: editedCheckId,
      decision: 'bought',
      addToCloset: true,
    });
    assert.equal(editedBought.status, 200);
    const editedGarmentId = Number((editedBought.json.createdGarment as GarmentDto).id);
    await dbMod.default
      .prepare('UPDATE shopping_checks SET added_garment_id = NULL WHERE id = ?')
      .run(editedCheckId);
    const patchNotes = await api('PATCH', `/garments/${editedGarmentId}`, member.token, {
      notes: '직접 고친 메모',
    });
    assert.equal(patchNotes.status, 200);

    assert.equal((await api('DELETE', `/garments/${editedGarmentId}`, member.token)).status, 200);
    const editedAfter = await readCheckRow(editedCheckId);
    assert.ok(editedAfter);
    assert.equal(Number(editedAfter.picture_released), 0);
    assert.ok(await dbMod.storage.readUploadBuffer(path.basename(editedPhoto)));
    assert.equal(await fetchUpload(editedPhoto, member.token), 200);
    assert.equal(await readHistoryImage(editedCheckId), editedPhoto);
  });
});
