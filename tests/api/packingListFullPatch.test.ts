import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-packing-full-patch-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'packing-full-patch.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const PNG_A =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_B =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0X8AAAAASUVORK5CYII=';

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

interface PackingItem {
  key: string;
  garment_id: number | null;
  name: string;
  category?: string;
  image_url: string | null;
  qty?: number;
  checked: boolean;
  packed: boolean;
}

describe('API: packing list full-list PATCH preserves hidden stored items', () => {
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
    const otpBody = (await otpRes.json()) as {
      devPreviewCode?: string;
      code?: string;
      devOtpCode?: string;
    };
    const code = String(otpBody.devPreviewCode || otpBody.code || otpBody.devOtpCode || '');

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

  async function createPhotoGarment(
    token: string,
    closetOwner: string,
    name: string,
    category: string,
    imageData: string
  ) {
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
  }

  async function joinSharedCloset(
    hostToken: string,
    hostCloset: string,
    inviteeToken: string,
    inviteeEmail: string
  ): Promise<string> {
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

  it('keeps hidden stored items when PATCH submits the list returned by GET with one visible edit and one visible deletion', async () => {
    const owner = await registerUser('fullpatch-oa7-owner@example.com', 'Owner');
    const readablePartner = await registerUser('fullpatch-oa7-read@example.com', 'ReadPartner');
    const leftPartner = await registerUser('fullpatch-oa7-left@example.com', 'LeftPartner');

    const ownGarment1 = await createPhotoGarment(
      owner.token,
      owner.defaultCloset,
      '내 니트',
      'top',
      PNG_A
    );
    const ownGarment2 = await createPhotoGarment(
      owner.token,
      owner.defaultCloset,
      '내 슬랙스',
      'bottom',
      PNG_A
    );
    const sharedReadableKey = await joinSharedCloset(
      readablePartner.token,
      readablePartner.defaultCloset,
      owner.token,
      owner.email
    );
    const readableGarment = await createPhotoGarment(
      readablePartner.token,
      sharedReadableKey,
      '공유 자켓',
      'outer',
      PNG_A
    );
    const sharedLeftKey = await joinSharedCloset(
      leftPartner.token,
      leftPartner.defaultCloset,
      owner.token,
      owner.email
    );
    const hiddenGarment1 = await createPhotoGarment(
      leftPartner.token,
      sharedLeftKey,
      '떠난 코트',
      'outer',
      PNG_B
    );
    const hiddenGarment2 = await createPhotoGarment(
      leftPartner.token,
      sharedLeftKey,
      '떠난 셔츠',
      'top',
      PNG_B
    );
    assert.notEqual(hiddenGarment1.imageUrl, ownGarment1.imageUrl);
    assert.notEqual(hiddenGarment1.imageUrl, readableGarment.imageUrl);

    const leaveRes = await fetch(
      `${baseUrl}/api/closets/${encodeURIComponent(sharedLeftKey)}/leave`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({}),
      }
    );
    assert.equal(leaveRes.status, 200);

    const initialItems: PackingItem[] = [
      {
        key: `g-${ownGarment1.id}`,
        garment_id: ownGarment1.id,
        name: '내 니트',
        category: 'top',
        image_url: ownGarment1.imageUrl,
        checked: false,
        packed: false,
      },
      {
        key: `g-${hiddenGarment1.id}`,
        garment_id: hiddenGarment1.id,
        name: '떠난 코트',
        category: 'outer',
        image_url: hiddenGarment1.imageUrl,
        checked: false,
        packed: false,
      },
      {
        key: `g-${ownGarment2.id}`,
        garment_id: ownGarment2.id,
        name: '내 슬랙스',
        category: 'bottom',
        image_url: ownGarment2.imageUrl,
        checked: false,
        packed: false,
      },
      {
        key: `g-${readableGarment.id}`,
        garment_id: readableGarment.id,
        name: '공유 자켓',
        category: 'outer',
        image_url: readableGarment.imageUrl,
        checked: false,
        packed: false,
      },
      {
        key: `g-${hiddenGarment2.id}`,
        garment_id: hiddenGarment2.id,
        name: '떠난 셔츠',
        category: 'top',
        image_url: hiddenGarment2.imageUrl,
        checked: false,
        packed: false,
      },
      {
        key: 'legacy-hidden-upload',
        garment_id: null,
        name: '떠난 사진 메모',
        image_url: hiddenGarment1.imageUrl,
        checked: false,
        packed: false,
      },
    ];
    const insertRes = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        owner.defaultCloset,
        '숨김 항목 보존 테스트',
        '서울',
        '2026-12-20',
        '2026-12-22',
        'cold',
        JSON.stringify(initialItems)
      );
    const listId = Number(insertRes.lastInsertRowid);

    // Real GET omits the 3 hidden items.
    const getRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(getRes.status, 200);
    const getList = ((await getRes.json()) as {
      lists: Array<{ id: number; items: PackingItem[]; missing_item_count: number }>;
    }).lists.find((l) => Number(l.id) === listId);
    assert.ok(getList);
    assert.equal(getList.missing_item_count, 3);
    assert.deepEqual(
      getList.items.map((it) => it.key),
      [`g-${ownGarment1.id}`, `g-${ownGarment2.id}`, `g-${readableGarment.id}`]
    );

    // Edit one visible item, delete another visible item, and PATCH exactly what GET gave.
    const patchPayloadItems = [
      { ...getList.items[0], checked: true, packed: true },
      getList.items[2],
    ];
    const patchRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ items: patchPayloadItems }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = (await patchRes.json()) as {
      ok: boolean;
      items: PackingItem[];
      missing_item_count: number;
    };
    assert.equal(patchBody.ok, true);
    assert.equal(patchBody.missing_item_count, 3);
    assert.deepEqual(
      patchBody.items.map((it) => ({
        key: it.key,
        garment_id: it.garment_id,
        image_url: it.image_url,
        packed: it.packed,
      })),
      [
        {
          key: `g-${ownGarment1.id}`,
          garment_id: ownGarment1.id,
          image_url: ownGarment1.imageUrl,
          packed: true,
        },
        {
          key: `g-${readableGarment.id}`,
          garment_id: readableGarment.id,
          image_url: readableGarment.imageUrl,
          packed: false,
        },
      ]
    );
    const serializedPatch = JSON.stringify(patchBody);
    assert.equal(serializedPatch.includes('떠난 코트'), false);
    assert.equal(serializedPatch.includes('떠난 셔츠'), false);
    assert.equal(serializedPatch.includes('떠난 사진 메모'), false);
    assert.equal(serializedPatch.includes(hiddenGarment1.imageUrl), false);

    // Verify stored DB row: deleted visible item is gone, all hidden items remain unchanged in order.
    const storedRow = (await db
      .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
      .get(listId)) as { items_json: string };
    const storedItems = JSON.parse(storedRow.items_json) as PackingItem[];
    assert.deepEqual(
      storedItems.map((it) => it.key),
      [
        `g-${ownGarment1.id}`,
        `g-${readableGarment.id}`,
        `g-${hiddenGarment1.id}`,
        `g-${hiddenGarment2.id}`,
        'legacy-hidden-upload',
      ]
    );
    assert.deepEqual(storedItems[0], { ...initialItems[0], qty: 1, checked: true, packed: true });
    assert.deepEqual(storedItems[1], { ...initialItems[3], qty: 1 });
    assert.deepEqual(storedItems[2], initialItems[1]);
    assert.deepEqual(storedItems[3], initialItems[4]);
    assert.deepEqual(storedItems[4], initialItems[5]);

    // Reload via GET matches PATCH answer exactly.
    const reloadRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(reloadRes.status, 200);
    const reloadedList = ((await reloadRes.json()) as {
      lists: Array<{ id: number; items: PackingItem[]; missing_item_count: number }>;
    }).lists.find((l) => Number(l.id) === listId);
    assert.ok(reloadedList);
    assert.equal(reloadedList.missing_item_count, 3);
    assert.deepEqual(reloadedList.items, patchBody.items);
  });

  it('prevents an unkeyed new plain item from adopting a hidden stored item with fallback key item-0 and keeps hidden items on empty PATCH', async () => {
    const owner = await registerUser('fullpatch-oa7-collide-owner@example.com', 'CollideOwner');
    const leftPartner = await registerUser('fullpatch-oa7-collide-left@example.com', 'CollideLeft');

    const ownGarment = await createPhotoGarment(
      owner.token,
      owner.defaultCloset,
      '내 가디건',
      'top',
      PNG_A
    );
    const sharedLeftKey = await joinSharedCloset(
      leftPartner.token,
      leftPartner.defaultCloset,
      owner.token,
      owner.email
    );
    const hiddenGarment = await createPhotoGarment(
      leftPartner.token,
      sharedLeftKey,
      '숨겨진 패딩',
      'outer',
      PNG_B
    );
    const leaveRes = await fetch(
      `${baseUrl}/api/closets/${encodeURIComponent(sharedLeftKey)}/leave`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({}),
      }
    );
    assert.equal(leaveRes.status, 200);

    const hiddenItem: PackingItem = {
      key: 'item-0',
      garment_id: hiddenGarment.id,
      name: '숨겨진 패딩',
      category: 'outer',
      image_url: hiddenGarment.imageUrl,
      checked: false,
      packed: false,
    };
    const visibleItem: PackingItem = {
      key: `g-${ownGarment.id}`,
      garment_id: ownGarment.id,
      name: '내 가디건',
      category: 'top',
      image_url: ownGarment.imageUrl,
      checked: false,
      packed: false,
    };
    const insertRes = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        owner.defaultCloset,
        '키 충돌 테스트',
        '부산',
        '2026-12-23',
        '2026-12-24',
        'cool',
        JSON.stringify([hiddenItem, visibleItem])
      );
    const listId = Number(insertRes.lastInsertRowid);

    const patchRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        items: [{ name: '새 양말', checked: false }],
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = (await patchRes.json()) as {
      items: PackingItem[];
      missing_item_count: number;
    };
    assert.equal(patchBody.missing_item_count, 1);
    assert.equal(patchBody.items.length, 1);
    assert.equal(patchBody.items[0].name, '새 양말');
    assert.equal(patchBody.items[0].garment_id, null);
    assert.equal(patchBody.items[0].image_url, null);
    assert.notEqual(patchBody.items[0].key, 'item-0');

    const storedAfterAdd = JSON.parse(
      ((await db
        .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
        .get(listId)) as { items_json: string }).items_json
    ) as PackingItem[];
    assert.equal(storedAfterAdd.length, 2);
    assert.deepEqual(storedAfterAdd[1], hiddenItem);

    const clearRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ items: [] }),
    });
    assert.equal(clearRes.status, 200);
    const clearBody = (await clearRes.json()) as {
      items: PackingItem[];
      missing_item_count: number;
    };
    assert.deepEqual(clearBody.items, []);
    assert.equal(clearBody.missing_item_count, 1);

    const storedAfterClear = JSON.parse(
      ((await db
        .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
        .get(listId)) as { items_json: string }).items_json
    ) as PackingItem[];
    assert.deepEqual(storedAfterClear, [hiddenItem]);
  });
});
