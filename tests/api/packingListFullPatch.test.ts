import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-packing-patch-test-'));
const isolatedDbPath = path.join(tmpDir, 'packing-patch.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.CBT_BATCH_API_TOKEN = 'wave2-test-batch-token-secret';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('Packing list: whole items PATCH', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;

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
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      defaultCloset: regBody.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('whole items PATCH keeps stored references, allows readable garments for new items, turns unreadable new items into plain names, and answers from stored state', async () => {
    const owner = await registerUser('wave2-fullpatch-owner@example.com', 'FullPatchOwner');
    const readablePartner = await registerUser('wave2-fullpatch-read@example.com', 'FullPatchRead');
    const leftPartner = await registerUser('wave2-fullpatch-left@example.com', 'FullPatchLeft');
    const pngB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0X8AAAAASUVORK5CYII=';

    const createPhotoGarment = async (
      token: string,
      closetOwner: string,
      name: string,
      category: string,
      imageData: string
    ) => {
      const res = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          closet_owner: closetOwner,
          name,
          category,
          color_name: '차콜',
          color_hex: '#333333',
          image_data: imageData,
        }),
      });
      assert.equal(res.status, 201);
      const body = (await res.json()) as { garment: { id: number; image_url: string } };
      return { id: Number(body.garment.id), imageUrl: String(body.garment.image_url) };
    };

    const joinSharedCloset = async (
      hostToken: string,
      hostCloset: string,
      inviteeToken: string,
      inviteeEmail: string
    ) => {
      const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hostToken}` },
        body: JSON.stringify({
          closetKey: hostCloset,
          mode: 'invite',
          channel: 'link',
          inviteeEmail,
          lang: 'ko',
        }),
      });
      assert.equal(invRes.status, 201);
      const invBody = (await invRes.json()) as { inviteUrl: string; invitation?: { token?: string } };
      const inviteToken =
        invBody.invitation?.token ||
        new URL(invBody.inviteUrl, baseUrl).searchParams.get('invite') ||
        invBody.inviteUrl.split('/').pop() ||
        '';
      const accRes = await fetch(
        `${baseUrl}/api/closets/invitations/${encodeURIComponent(inviteToken)}/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${inviteeToken}` },
        }
      );
      assert.equal(accRes.status, 200);
      return ((await accRes.json()) as { closet: { closetKey: string } }).closet.closetKey;
    };

    const ownGarment = await createPhotoGarment(owner.token, owner.defaultCloset, '내 니트', 'top', TINY_PNG_DATA_URL);
    const sharedReadableKey = await joinSharedCloset(readablePartner.token, readablePartner.defaultCloset, owner.token, owner.email);
    const existingReadable = await createPhotoGarment(readablePartner.token, sharedReadableKey, '기존 공유 바지', 'bottom', pngB);
    const addedReadable = await createPhotoGarment(readablePartner.token, sharedReadableKey, '새 공유 자켓', 'outer', pngB);

    const sharedLeftKey = await joinSharedCloset(leftPartner.token, leftPartner.defaultCloset, owner.token, owner.email);
    const storedHidden = await createPhotoGarment(leftPartner.token, sharedLeftKey, '기존 숨김 코트', 'outer', pngB);
    const newUnreadable = await createPhotoGarment(leftPartner.token, sharedLeftKey, '새 미허용 셔츠', 'top', pngB);

    const leaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedLeftKey)}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({}),
    });
    assert.equal(leaveRes.status, 200);

    const initialItems = [
      { key: `g-${ownGarment.id}`, garment_id: ownGarment.id, name: '내 니트', category: 'top', image_url: ownGarment.imageUrl, checked: false, packed: false },
      { key: `g-${existingReadable.id}`, garment_id: existingReadable.id, name: '기존 공유 바지', category: 'bottom', image_url: existingReadable.imageUrl, checked: false, packed: false },
      { key: `g-${storedHidden.id}`, garment_id: storedHidden.id, name: '기존 숨김 코트', category: 'outer', image_url: storedHidden.imageUrl, checked: false, packed: false },
      { key: 'legacy-photo', garment_id: null, name: '저장된 사진 메모', image_url: existingReadable.imageUrl, checked: false, packed: false },
    ];
    const ins = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(owner.defaultCloset, '전체 수정 테스트', '서울', '2026-12-20', '2026-12-22', 'cold', JSON.stringify(initialItems));
    const listId = Number(ins.lastInsertRowid);

    const patchRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        items: [
          { key: `g-${ownGarment.id}`, garment_id: newUnreadable.id, name: '바뀐 이름', image_url: '/uploads/forged.png', checked: true },
          { key: `g-${existingReadable.id}`, garment_id: existingReadable.id, name: '무시될 이름', image_url: '/uploads/forged.png', packed: true },
          { key: `g-${storedHidden.id}`, garment_id: storedHidden.id, name: '무시될 숨김', image_url: '/uploads/forged.png', checked: true },
          { key: 'legacy-photo', garment_id: null, name: '무시될 메모', image_url: '/uploads/forged.png', checked: true },
          { key: `g-${addedReadable.id}`, garment_id: addedReadable.id, name: '무시될 새 이름', image_url: '/uploads/forged.png', checked: false },
          { key: 'new-unreadable', garment_id: newUnreadable.id, name: '여행 메모', image_url: newUnreadable.imageUrl, checked: false },
        ],
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = (await patchRes.json()) as {
      ok: boolean;
      items: Array<{ key: string; garment_id: number | null; name: string; image_url: string | null; checked: boolean; packed: boolean }>;
      missing_item_count: number;
    };

    const getRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(getRes.status, 200);
    const getList = ((await getRes.json()) as {
      lists: Array<{ id: number; items: typeof patchBody.items; missing_item_count: number }>;
    }).lists.find((l) => Number(l.id) === listId);
    assert.ok(getList);

    assert.deepEqual(patchBody.items, getList.items);
    assert.equal(patchBody.missing_item_count, 1);
    assert.equal(getList.missing_item_count, 1);
    assert.deepEqual(
      patchBody.items.map((it) => ({
        key: it.key,
        garment_id: it.garment_id,
        name: it.name,
        image_url: it.image_url,
        packed: it.packed,
      })),
      [
        { key: `g-${ownGarment.id}`, garment_id: null, name: '바뀐 이름', image_url: null, packed: true },
        { key: `g-${existingReadable.id}`, garment_id: existingReadable.id, name: '기존 공유 바지', image_url: existingReadable.imageUrl, packed: true },
        { key: 'legacy-photo', garment_id: null, name: '저장된 사진 메모', image_url: null, packed: true },
        { key: `g-${addedReadable.id}`, garment_id: addedReadable.id, name: '새 공유 자켓', image_url: addedReadable.imageUrl, packed: false },
        { key: 'new-unreadable', garment_id: null, name: '여행 메모', image_url: null, packed: false },
      ]
    );

    const storedRow = (await db
      .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
      .get(listId)) as { items_json: string };
    const storedItems = JSON.parse(storedRow.items_json) as Array<{
      key: string;
      garment_id: number | null;
      name: string;
      image_url: string | null;
      checked: boolean;
      packed: boolean;
    }>;
    assert.deepEqual(
      storedItems.find((it) => it.key === `g-${storedHidden.id}`),
      { ...initialItems[2], checked: true, packed: true }
    );
    assert.equal(
      storedItems.find((it) => it.key === 'legacy-photo')?.image_url,
      existingReadable.imageUrl
    );
    assert.equal(
      storedItems.find((it) => it.key === `g-${addedReadable.id}`)?.image_url,
      addedReadable.imageUrl
    );
    assert.equal(
      storedItems.find((it) => it.key === 'new-unreadable')?.garment_id,
      null
    );
    assert.equal(
      storedItems.find((it) => it.key === 'new-unreadable')?.image_url,
      null
    );
    assert.equal(JSON.stringify(patchBody).includes('기존 숨김 코트'), false);
    assert.equal(JSON.stringify(patchBody).includes(newUnreadable.imageUrl), false);
    assert.equal(JSON.stringify(storedItems).includes('/uploads/forged.png'), false);
  });
});
