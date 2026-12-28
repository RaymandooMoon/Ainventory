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

const [{ default: express }, { createApiRouter }, dbMod, dbAdapterMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/dbAdapter.js'),
]);

const PNG_A =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_B =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWP4//9/AwgDACDrBvvdapRmAAAAAElFTkSuQmCC';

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

  let registeredUsers = 0;
  async function registerUser(email: string, displayName: string): Promise<TestUser> {
    // Each member registers from an address of their own, so the sign-up limit per address stays out.
    registeredUsers += 1;
    const headers = {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `203.0.113.${registeredUsers}`,
    };
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers,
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
      headers,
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
    app.set('trust proxy', true);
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

    // A member who still knows the hidden item's key can neither replace nor read it.
    const knownKeyRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ items: [{ key: 'item-0', garment_id: null, name: '바꿔치기', checked: true }] }),
    });
    assert.equal(knownKeyRes.status, 200);
    const knownKeyBody = (await knownKeyRes.json()) as { items: PackingItem[]; missing_item_count: number };
    assert.deepEqual(knownKeyBody.items, []);
    assert.equal(knownKeyBody.missing_item_count, 1);
    const storedAfterKnownKey = JSON.parse(
      ((await db
        .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
        .get(listId)) as { items_json: string }).items_json
    ) as PackingItem[];
    assert.deepEqual(storedAfterKnownKey, [hiddenItem]);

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

  it('sets one visible tick on replay and preserves other ticks across a stale structural edit', async () => {
    const host = await registerUser('packing-host@example.com', 'Host');
    const editor = await registerUser('packing-editor@example.com', 'Editor');
    const closet = await joinSharedCloset(host.token, host.defaultCloset, editor.token, editor.email);
    const start = [{ key: 'hat', name: 'Hat' }, { key: 'coat', name: 'Coat' }];
    const insert = await db.prepare(
      `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
       VALUES (?, 'Trip', 'Seoul', '2026-12-25', '2026-12-26', 'cold', ?)`
    ).run(closet, JSON.stringify(start));
    const patch = async (user: TestUser, change: object) => {
      const res = await fetch(`${baseUrl}/api/packing-lists/${insert.lastInsertRowid}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify(change),
      });
      assert.equal(res.status, 200);
      const { items } = await res.json() as { items: PackingItem[] };
      return items.map(({ key, checked, packed }) => [key, checked, packed]);
    };
    await patch(host, { toggleKey: 'hat', checked: true });
    const both = [['hat', true, true], ['coat', true, true]];
    for (let replay = 0; replay < 2; replay++) {
      assert.deepEqual(await patch(editor, { toggleKey: 'coat', checked: true }), both);
    }
    assert.deepEqual(await patch(editor, { items: [start[0], { key: 'bag', name: 'Bag' }] }),
      [['hat', true, true], ['bag', false, false]]);
    for (let replay = 0; replay < 2; replay++) {
      assert.deepEqual(await patch(host, { toggleKey: 'hat', checked: false }),
        [['hat', false, false], ['bag', false, false]]);
    }
    // Older rows can have only the key assigned by the read response.
    await db.prepare('UPDATE packing_lists SET items_json = ? WHERE id = ?')
      .run(JSON.stringify([{ name: 'Hat' }]), insert.lastInsertRowid);
    assert.deepEqual(await patch(host, { toggleKey: 'item-0', checked: true }), [['item-0', true, true]]);
    assert.deepEqual(await patch(editor, { items: [{ key: 'item-0', name: 'Hat' }, start[1]] }),
      [['item-0', true, true], ['coat', false, false]]);
  });

  it('keeps the swaps of two members and the tick of a third, and leaves a swap that comes too late', async () => {
    const host = await registerUser('swap-host@example.com', 'Host');
    const editor = await registerUser('swap-editor@example.com', 'Editor');
    const stranger = await registerUser('swap-stranger@example.com', 'Stranger');
    const closet = await joinSharedCloset(host.token, host.defaultCloset, editor.token, editor.email);
    const make = (user: TestUser, owner: string, name: string) => createPhotoGarment(user.token, owner, name, 'top', PNG_A);
    const [coat, boots, rain] = [await make(host, closet, 'Coat'), await make(host, closet, 'Boots'), await make(host, closet, 'Raincoat')];
    const [sandals, scarf] = [await make(host, closet, 'Sandals'), await make(host, closet, 'Scarf')];
    const foreign = await make(stranger, stranger.defaultCloset, 'Secret dress');
    const start = [
      { key: `g-${coat.id}`, garment_id: coat.id, name: 'Coat', day: 2, qty: 1, checked: true, packed: true },
      { key: `g-${boots.id}`, garment_id: boots.id, name: 'Boots', day: 1, qty: 2, checked: false, packed: false },
      { key: 'pouch', garment_id: null, name: 'Pouch', qty: 1, checked: false, packed: false },
    ];
    const { lastInsertRowid } = await db.prepare(
      `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
       VALUES (?, 'Trip', 'Seoul', '2026-12-25', '2026-12-26', 'cold', ?)`
    ).run(closet, JSON.stringify(start));
    const patch = async (user: TestUser, change: object) => {
      const res = await fetch(`${baseUrl}/api/packing-lists/${lastInsertRowid}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify(change),
      });
      assert.equal(res.status, 200);
      const { items } = await res.json() as { items: (PackingItem & { day?: number })[] };
      return items.map(({ name, day, qty, packed }) => [name, day, qty, packed]);
    };
    const swap = (from: { id: number }, to: { id: number }) =>
      ({ swaps: [{ fromKey: `g-${from.id}`, item: { key: `g-${to.id}`, garment_id: to.id, name: 'Any name', image_url: '/uploads/x.jpg' } }] });

    await patch(host, swap(coat, rain));
    await patch(editor, swap(boots, sandals));
    const all = [['Raincoat', 2, 1, false], ['Sandals', 1, 2, false], ['Pouch', undefined, 1, true]];
    assert.deepEqual(await patch(host, { toggleKey: 'pouch', checked: true }), all);

    assert.deepEqual(await patch(editor, swap(coat, scarf)), all, 'the coat is gone: nothing changes');
    assert.deepEqual(await patch(editor, swap(rain, sandals)), all, 'the sandals are on the list already');
    assert.deepEqual(await patch(editor, swap(rain, foreign)), all, "a stranger's clothes are not taken in");
    assert.deepEqual(await patch(editor, { swaps: [null, {}, { fromKey: `g-${rain.id}` }] }), all);

    await db.prepare('UPDATE packing_lists SET items_json = ? WHERE id = ?').run(JSON.stringify([{ name: 'Hat' }]), lastInsertRowid);
    assert.deepEqual((await patch(editor, { swaps: [{ fromKey: 'item-0', item: { garment_id: scarf.id } }] })).map(([name]) => name), ['Hat'],
      'an item known only by its place is not swapped');
  });

  it('serializes concurrent toggleKey PATCHes with FOR UPDATE row locks in forced order so neither toggle is lost', async () => {
    const owner = await registerUser('fullpatch-oa8-lock-owner@example.com', 'LockOwner');
    const g1 = await createPhotoGarment(owner.token, owner.defaultCloset, '상의 1', 'top', PNG_A);
    const g2 = await createPhotoGarment(owner.token, owner.defaultCloset, '하의 2', 'bottom', PNG_A);
    const initialItems: PackingItem[] = [
      { key: `g-${g1.id}`, garment_id: g1.id, name: '상의 1', category: 'top', image_url: g1.imageUrl, checked: false, packed: false },
      { key: `g-${g2.id}`, garment_id: g2.id, name: '하의 2', category: 'bottom', image_url: g2.imageUrl, checked: false, packed: false },
    ];
    const ins = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(owner.defaultCloset, '동시 토글', '서울', '2026-12-25', '2026-12-26', 'cold', JSON.stringify(initialItems));
    const listId = Number(ins.lastInsertRowid);

    const origTransaction = db.transaction;
    const origPrepare = db.prepare.bind(db);
    const stripPgLocks = (sql: string) =>
      sql
        .replace(/\s+FOR\s+UPDATE(?:\s+OF\s+[A-Za-z_][A-Za-z0-9_]*)?/gi, '')
        .replace(/\s+FOR\s+SHARE(?:\s+OF\s+[A-Za-z_][A-Za-z0-9_]*)?/gi, '');

    let txSeq = 0;
    let lockTail: Promise<void> = Promise.resolve();
    let tx2AttemptedLock = false;
    let tx2ReadCompleted = false;
    const packingLockQueries: Array<{ txId: number; sql: string }> = [];
    let markTx1HoldingLock!: () => void;
    const tx1HoldingLock = new Promise<void>((resolve) => {
      markTx1HoldingLock = resolve;
    });
    let markTx2Waiting!: () => void;
    const tx2Waiting = new Promise<void>((resolve) => {
      markTx2Waiting = resolve;
    });
    let releaseTx1!: () => void;
    let tx1Released = false;
    const tx1Gate = new Promise<void>((resolve) => {
      releaseTx1 = () => {
        if (!tx1Released) {
          tx1Released = true;
          resolve();
        }
      };
    });

    db.transaction = async (fn: (conn: unknown) => Promise<unknown>) => {
      txSeq += 1;
      const txId = txSeq;
      let unlockRowLock: () => void = () => {};
      const conn = {
        dialect: 'postgres',
        prepare(sql: string) {
          const cleanSql = stripPgLocks(sql);
          const isPackingLockRead =
            /SELECT\s+\*\s+FROM\s+packing_lists\s+WHERE\s+id\s*=\s*\?\s+FOR\s+UPDATE/i.test(sql);
          return {
            async get(...args: unknown[]) {
              if (isPackingLockRead) {
                packingLockQueries.push({ txId, sql });
                if (txId === 2) {
                  tx2AttemptedLock = true;
                  markTx2Waiting();
                }
                const prev = lockTail;
                let unlock!: () => void;
                lockTail = new Promise<void>((resolve) => {
                  unlock = resolve;
                });
                await prev;
                unlockRowLock = unlock;
                const row = await origPrepare(cleanSql).get(...args);
                if (txId === 1) {
                  markTx1HoldingLock();
                  await tx1Gate;
                } else if (txId === 2) {
                  tx2ReadCompleted = true;
                }
                return row;
              }
              return origPrepare(cleanSql).get(...args);
            },
            all: (...args: unknown[]) => origPrepare(cleanSql).all(...args),
            run: (...args: unknown[]) => origPrepare(cleanSql).run(...args),
          };
        },
      };
      try {
        return await fn(conn);
      } finally {
        unlockRowLock();
      }
    };

    try {
      const p1 = fetch(`${baseUrl}/api/packing-lists/${listId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ toggleKey: `g-${g1.id}` }),
      });
      await tx1HoldingLock;

      const p2 = fetch(`${baseUrl}/api/packing-lists/${listId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ toggleKey: `g-${g2.id}` }),
      });
      await tx2Waiting;
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(tx2AttemptedLock, true);
      assert.equal(tx2ReadCompleted, false, 'tx2 must wait on FOR UPDATE before reading stale items_json');

      releaseTx1();
      const [res1, res2] = await Promise.all([p1, p2]);
      assert.equal(res1.status, 200);
      assert.equal(res2.status, 200);

      const body1 = (await res1.json()) as { items: PackingItem[] };
      const body2 = (await res2.json()) as { items: PackingItem[] };
      assert.equal(tx2ReadCompleted, true);
      assert.equal(packingLockQueries.length, 2);
      assert.equal(body1.items.find((it) => it.key === `g-${g1.id}`)?.packed, true);
      assert.equal(body1.items.find((it) => it.key === `g-${g2.id}`)?.packed, false);
      assert.equal(body2.items.find((it) => it.key === `g-${g1.id}`)?.packed, true);
      assert.equal(body2.items.find((it) => it.key === `g-${g2.id}`)?.packed, true);

      const stored = JSON.parse(
        ((await origPrepare('SELECT items_json FROM packing_lists WHERE id = ?').get(listId)) as {
          items_json: string;
        }).items_json
      ) as PackingItem[];
      assert.equal(stored.find((it) => it.key === `g-${g1.id}`)?.packed, true);
      assert.equal(stored.find((it) => it.key === `g-${g2.id}`)?.packed, true);
    } finally {
      releaseTx1();
      db.transaction = origTransaction;
    }
  });

  it('enforces the 60-item limit on visible plus hidden when adding and never truncates stored items on read or write', async () => {
    const owner = await registerUser('fullpatch-oa8-limit-owner@example.com', 'LimitOwner');
    const leftPartner = await registerUser('fullpatch-oa8-limit-left@example.com', 'LimitLeft');
    const sharedLeftKey = await joinSharedCloset(
      leftPartner.token,
      leftPartner.defaultCloset,
      owner.token,
      owner.email
    );
    const hiddenGarment = await createPhotoGarment(
      leftPartner.token,
      sharedLeftKey,
      '숨긴 외투',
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

    const makePlain = (prefix: string, count: number): PackingItem[] =>
      Array.from({ length: count }, (_, idx) => ({
        key: `${prefix}-${idx}`,
        garment_id: null,
        name: `${prefix} ${idx}`,
        category: 'essential',
        image_url: null,
        qty: 1,
        checked: false,
        packed: false,
      }));
    const makeHidden = (count: number): PackingItem[] =>
      Array.from({ length: count }, (_, idx) => ({
        key: `hidden-${idx}`,
        garment_id: hiddenGarment.id,
        name: `숨긴 외투 ${idx}`,
        category: 'outer',
        image_url: hiddenGarment.imageUrl,
        qty: 1,
        checked: false,
        packed: false,
      }));

    const initialVisible = makePlain('vis', 55);
    const initialHidden = makeHidden(7);
    const insertRes = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        owner.defaultCloset,
        '60개 한도 테스트',
        '제주',
        '2026-12-27',
        '2026-12-29',
        'mild',
        JSON.stringify([...initialVisible, ...initialHidden])
      );
    const listId = Number(insertRes.lastInsertRowid);

    // Real GET shows all 55 visible items and reports 7 hidden.
    const getRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(getRes.status, 200);
    const initialList = ((await getRes.json()) as {
      lists: Array<{ id: number; items: PackingItem[]; missing_item_count: number }>;
    }).lists.find((l) => Number(l.id) === listId);
    assert.ok(initialList);
    assert.equal(initialList.items.length, 55);
    assert.equal(initialList.missing_item_count, 7);

    // Editing without adding succeeds even though stored total is 62 (> 60).
    const editRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        items: initialList.items.map((it, idx) =>
          idx === 0 ? { ...it, checked: true, packed: true } : it
        ),
      }),
    });
    assert.equal(editRes.status, 200);
    const storedAfterEdit = JSON.parse(
      ((await db.prepare('SELECT items_json FROM packing_lists WHERE id = ?').get(listId)) as {
        items_json: string;
      }).items_json
    ) as PackingItem[];
    assert.equal(storedAfterEdit.length, 62);

    // Deleting 1 visible item succeeds (61 left, nothing cut).
    const delOneRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ items: initialList.items.slice(1) }),
    });
    assert.equal(delOneRes.status, 200);
    const storedAfterDelOne = JSON.parse(
      ((await db.prepare('SELECT items_json FROM packing_lists WHERE id = ?').get(listId)) as {
        items_json: string;
      }).items_json
    ) as PackingItem[];
    assert.equal(storedAfterDelOne.length, 61);

    // Adding 1 new item (55 visible + 7 hidden = 62 > 60) is refused with 400 and leaves DB untouched.
    const addOverRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        items: [...initialList.items.slice(1), { key: 'new-1', name: '추가 항목 1' }],
      }),
    });
    assert.equal(addOverRes.status, 400);
    const addOverBody = (await addOverRes.json()) as { error: string; code: string; maxItems: number };
    assert.equal(addOverBody.code, 'PACKING_LIST_LIMIT_EXCEEDED');
    assert.equal(addOverBody.maxItems, 60);
    assert.equal(addOverBody.error.includes('60'), true);
    const storedAfterRefusal = JSON.parse(
      ((await db.prepare('SELECT items_json FROM packing_lists WHERE id = ?').get(listId)) as {
        items_json: string;
      }).items_json
    ) as PackingItem[];
    assert.equal(storedAfterRefusal.length, 61);

    // Deleting 2 more visible items and adding 1 new item hits exactly 60 (53 + 7 = 60) -> allowed.
    const fit60Res = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        items: [...initialList.items.slice(3), { key: 'new-fit', name: '딱 60번째' }],
      }),
    });
    assert.equal(fit60Res.status, 200);
    const storedAfterFit60 = JSON.parse(
      ((await db.prepare('SELECT items_json FROM packing_lists WHERE id = ?').get(listId)) as {
        items_json: string;
      }).items_json
    ) as PackingItem[];
    assert.equal(storedAfterFit60.length, 60);

    // Duplicating an existing visible item pushes 60 -> 61 -> refused with 400.
    const dupOverRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        items: [...initialList.items.slice(3), { key: 'new-fit', name: '딱 60번째' }, initialList.items[3]],
      }),
    });
    assert.equal(dupOverRes.status, 400);
    assert.equal(((await dupOverRes.json()) as { code: string }).code, 'PACKING_LIST_LIMIT_EXCEEDED');

    // A stored 62-item list is never truncated on GET or toggleKey once access returns.
    const insert62Res = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        owner.defaultCloset,
        '복원 62개 테스트',
        '도쿄',
        '2026-12-30',
        '2026-12-31',
        'cool',
        JSON.stringify([...initialVisible, ...initialHidden])
      );
    const list62Id = Number(insert62Res.lastInsertRowid);
    const sharedClosetRow = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(sharedLeftKey)) as { id: number };
    await db
      .prepare(
        `INSERT INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'editor', 'LimitOwner')`
      )
      .run(sharedClosetRow.id, owner.id);

    const restoredGetRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(restoredGetRes.status, 200);
    const restoredList = ((await restoredGetRes.json()) as {
      lists: Array<{ id: number; items: PackingItem[]; missing_item_count: number }>;
    }).lists.find((l) => Number(l.id) === list62Id);
    assert.ok(restoredList);
    assert.equal(restoredList.items.length, 62);
    assert.equal(restoredList.missing_item_count, 0);

    const toggle62Res = await fetch(`${baseUrl}/api/packing-lists/${list62Id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ toggleKey: 'hidden-6' }),
    });
    assert.equal(toggle62Res.status, 200);
    const toggle62Body = (await toggle62Res.json()) as { items: PackingItem[] };
    assert.equal(toggle62Body.items.length, 62);
    assert.equal(toggle62Body.items.find((it) => it.key === 'hidden-6')?.packed, true);

    // POST rejects more than 60 explicit items with 400.
    const postOverRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        closet_owner: owner.defaultCloset,
        destination: '서울',
        items: makePlain('post', 61),
      }),
    });
    assert.equal(postOverRes.status, 400);
    assert.equal(((await postOverRes.json()) as { code: string }).code, 'PACKING_LIST_LIMIT_EXCEEDED');
  });

  it('locks all readable closet memberships by closets.id ascending (including list closet) before packing_lists FOR UPDATE and handles concurrent withdrawal', async () => {
    const owner = await registerUser('fullpatch-oa8-mem-owner@example.com', 'MemOwner');
    const partnerA = await registerUser('fullpatch-oa8-mem-a@example.com', 'PartnerA');
    const partnerB = await registerUser('fullpatch-oa8-mem-b@example.com', 'PartnerB');

    const sharedKeyA = await joinSharedCloset(
      partnerA.token,
      partnerA.defaultCloset,
      owner.token,
      owner.email
    );
    const sharedKeyB = await joinSharedCloset(
      partnerB.token,
      partnerB.defaultCloset,
      owner.token,
      owner.email
    );
    const ownerClosetRow = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset)) as { id: number };
    const sharedRowA = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(sharedKeyA)) as { id: number };
    const sharedRowB = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(sharedKeyB)) as { id: number };
    const expectedOrder = [
      { key: owner.defaultCloset, id: Number(ownerClosetRow.id) },
      { key: sharedKeyA, id: Number(sharedRowA.id) },
      { key: sharedKeyB, id: Number(sharedRowB.id) },
    ]
      .sort((a, b) => a.id - b.id)
      .map((entry) => entry.key);
    const [firstKey, secondKey] = [sharedKeyA, sharedKeyB].sort((a, b) =>
      Number(a === sharedKeyA ? sharedRowA.id : sharedRowB.id) -
      Number(b === sharedKeyA ? sharedRowA.id : sharedRowB.id)
    );
    const firstToken = firstKey === sharedKeyA ? partnerA.token : partnerB.token;
    const secondToken = secondKey === sharedKeyA ? partnerA.token : partnerB.token;

    const firstGarment = await createPhotoGarment(firstToken, firstKey, '첫 공유 니트', 'top', PNG_A);
    const secondGarment = await createPhotoGarment(secondToken, secondKey, '둘째 공유 코트', 'outer', PNG_B);
    const initialItems: PackingItem[] = [
      { key: `g-${firstGarment.id}`, garment_id: firstGarment.id, name: '첫 공유 니트', category: 'top', image_url: firstGarment.imageUrl, checked: false, packed: false },
      { key: `g-${secondGarment.id}`, garment_id: secondGarment.id, name: '둘째 공유 코트', category: 'outer', image_url: secondGarment.imageUrl, checked: false, packed: false },
    ];
    const ins = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(owner.defaultCloset, '권한 잠금 테스트', '서울', '2026-12-28', '2026-12-29', 'cold', JSON.stringify(initialItems));
    const listId = Number(ins.lastInsertRowid);

    const origTransaction = db.transaction;
    const origPrepare = db.prepare.bind(db);
    const stripPgLocks = (sql: string) =>
      sql
        .replace(/\s+FOR\s+UPDATE(?:\s+OF\s+[A-Za-z_][A-Za-z0-9_]*)?/gi, '')
        .replace(/\s+FOR\s+SHARE(?:\s+OF\s+[A-Za-z_][A-Za-z0-9_]*)?/gi, '');
    const lockStatementOrder: string[] = [];
    const lockedClosetOrder: string[] = [];
    let withdrewSecond = false;

    db.transaction = async (fn: (conn: unknown) => Promise<unknown>) => {
      const conn = {
        dialect: 'postgres',
        prepare(sql: string) {
          const cleanSql = stripPgLocks(sql);
          const isMemberLockRead =
            /FROM\s+closet_members\s+cm[\s\S]*WHERE\s+c\.closet_key\s*=\s*\?\s+AND\s+cm\.user_id\s*=\s*\?\s+FOR\s+SHARE\s+OF\s+cm/i.test(
              sql
            );
          const isPackingLockRead =
            /SELECT\s+\*\s+FROM\s+packing_lists\s+WHERE\s+id\s*=\s*\?\s+FOR\s+UPDATE/i.test(sql);
          return {
            async get(...args: unknown[]) {
              if (isMemberLockRead) {
                const key = String(args[0] || '');
                lockedClosetOrder.push(key);
                lockStatementOrder.push(`cm:${key}`);
                if (key === secondKey && !withdrewSecond) {
                  withdrewSecond = true;
                  await origPrepare(
                    'DELETE FROM closet_members WHERE closet_id = (SELECT id FROM closets WHERE closet_key = ?) AND user_id = ?'
                  ).run(secondKey, owner.id);
                }
              } else if (isPackingLockRead) {
                lockStatementOrder.push(`packing:${String(args[0] || '')}`);
              }
              return origPrepare(cleanSql).get(...args);
            },
            all: (...args: unknown[]) => origPrepare(cleanSql).all(...args),
            run: (...args: unknown[]) => origPrepare(cleanSql).run(...args),
          };
        },
      };
      return fn(conn);
    };

    try {
      const patchRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          items: [
            { ...initialItems[0], checked: true, packed: true },
            initialItems[1],
            { key: 'new-second', garment_id: secondGarment.id, name: '새로 넣은 코트', checked: false },
          ],
        }),
      });
      assert.equal(patchRes.status, 200);
      const patchBody = (await patchRes.json()) as {
        items: PackingItem[];
        missing_item_count: number;
      };

      assert.deepEqual(lockedClosetOrder, expectedOrder);
      assert.deepEqual(lockStatementOrder, [
        ...expectedOrder.map((key) => `cm:${key}`),
        `packing:${listId}`,
      ]);
      assert.equal(withdrewSecond, true);
      assert.equal(patchBody.missing_item_count, 1);
      assert.deepEqual(
        patchBody.items.map((it) => ({
          key: it.key,
          garment_id: it.garment_id,
          image_url: it.image_url,
          packed: it.packed,
        })),
        [
          { key: `g-${firstGarment.id}`, garment_id: firstGarment.id, image_url: firstGarment.imageUrl, packed: true },
          { key: 'new-second', garment_id: null, image_url: null, packed: false },
        ]
      );

      const stored = JSON.parse(
        ((await origPrepare('SELECT items_json FROM packing_lists WHERE id = ?').get(listId)) as {
          items_json: string;
        }).items_json
      ) as PackingItem[];
      assert.deepEqual(stored.find((it) => it.key === `g-${secondGarment.id}`), initialItems[1]);
      assert.equal(stored.find((it) => it.key === 'new-second')?.garment_id, null);
      assert.equal(stored.find((it) => it.key === 'new-second')?.image_url, null);
    } finally {
      db.transaction = origTransaction;
    }
  });

  it('locks private closet A (smaller id) before list shared closet B (larger id) and before packing_lists FOR UPDATE', async () => {
    const owner = await registerUser('fullpatch-oa9-order-owner@example.com', 'OrderOwner');
    const partner = await registerUser('fullpatch-oa9-order-partner@example.com', 'OrderPartner');
    const sharedKeyB = await joinSharedCloset(
      partner.token,
      partner.defaultCloset,
      owner.token,
      owner.email
    );
    const ownerClosetRow = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset)) as { id: number };
    const sharedClosetRow = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(sharedKeyB)) as { id: number };
    assert.ok(Number(ownerClosetRow.id) < Number(sharedClosetRow.id));

    const ownGarment = await createPhotoGarment(owner.token, owner.defaultCloset, '개인 셔츠', 'top', PNG_A);
    const sharedGarment = await createPhotoGarment(partner.token, sharedKeyB, '공유 바지', 'bottom', PNG_B);
    const initialItems: PackingItem[] = [
      { key: `g-${ownGarment.id}`, garment_id: ownGarment.id, name: '개인 셔츠', category: 'top', image_url: ownGarment.imageUrl, checked: false, packed: false },
      { key: `g-${sharedGarment.id}`, garment_id: sharedGarment.id, name: '공유 바지', category: 'bottom', image_url: sharedGarment.imageUrl, checked: false, packed: false },
    ];
    const ins = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(sharedKeyB, '공유 목록 잠금 순서', '서울', '2026-12-28', '2026-12-29', 'cold', JSON.stringify(initialItems));
    const listId = Number(ins.lastInsertRowid);

    const origTransaction = db.transaction;
    const origPrepare = db.prepare.bind(db);
    const stripPgLocks = (sql: string) =>
      sql
        .replace(/\s+FOR\s+UPDATE(?:\s+OF\s+[A-Za-z_][A-Za-z0-9_]*)?/gi, '')
        .replace(/\s+FOR\s+SHARE(?:\s+OF\s+[A-Za-z_][A-Za-z0-9_]*)?/gi, '');
    const lockStatementOrder: string[] = [];

    db.transaction = async (fn: (conn: unknown) => Promise<unknown>) => {
      const conn = {
        dialect: 'postgres',
        prepare(sql: string) {
          const cleanSql = stripPgLocks(sql);
          const isMemberLockRead =
            /FROM\s+closet_members\s+cm[\s\S]*WHERE\s+c\.closet_key\s*=\s*\?\s+AND\s+cm\.user_id\s*=\s*\?\s+FOR\s+SHARE\s+OF\s+cm/i.test(
              sql
            );
          const isPackingLockRead =
            /SELECT\s+\*\s+FROM\s+packing_lists\s+WHERE\s+id\s*=\s*\?\s+FOR\s+UPDATE/i.test(sql);
          return {
            async get(...args: unknown[]) {
              if (isMemberLockRead) {
                lockStatementOrder.push(`cm:${String(args[0] || '')}`);
              } else if (isPackingLockRead) {
                lockStatementOrder.push(`packing:${String(args[0] || '')}`);
              }
              return origPrepare(cleanSql).get(...args);
            },
            all: (...args: unknown[]) => origPrepare(cleanSql).all(...args),
            run: (...args: unknown[]) => origPrepare(cleanSql).run(...args),
          };
        },
      };
      return fn(conn);
    };

    try {
      const patchRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ toggleKey: `g-${ownGarment.id}` }),
      });
      assert.equal(patchRes.status, 200);
      assert.deepEqual(lockStatementOrder, [
        `cm:${owner.defaultCloset}`,
        `cm:${sharedKeyB}`,
        `packing:${listId}`,
      ]);
      const body = (await patchRes.json()) as { items: PackingItem[] };
      assert.equal(body.items.find((it) => it.key === `g-${ownGarment.id}`)?.packed, true);
    } finally {
      db.transaction = origTransaction;
    }
  });

  it('retries the whole PATCH transaction on Postgres 40P01 via dbAdapter and does not retry other errors', async () => {
    const owner = await registerUser('fullpatch-oa9-retry-owner@example.com', 'RetryOwner');
    const garment = await createPhotoGarment(owner.token, owner.defaultCloset, '니트', 'top', PNG_A);
    const ins = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        owner.defaultCloset,
        '재시도 테스트',
        '서울',
        '2026-12-28',
        '2026-12-29',
        'cold',
        JSON.stringify([
          {
            key: `g-${garment.id}`,
            garment_id: garment.id,
            name: '니트',
            category: 'top',
            image_url: garment.imageUrl,
            checked: false,
            packed: false,
          },
        ])
      );
    const listId = Number(ins.lastInsertRowid);

    const origTransaction = db.transaction;
    const origPrepare = db.prepare.bind(db);
    const stripPgLocks = (sql: string) =>
      sql
        .replace(/\s+FOR\s+UPDATE(?:\s+OF\s+[A-Za-z_][A-Za-z0-9_]*)?/gi, '')
        .replace(/\s+FOR\s+SHARE(?:\s+OF\s+[A-Za-z_][A-Za-z0-9_]*)?/gi, '');

    const makePgWrapper = (onPackingLock: (attempt: number) => Error | null) => {
      let beginCount = 0;
      let commitCount = 0;
      let rollbackCount = 0;
      let lockAttempts = 0;
      const adapter = dbAdapterMod.createPostgresAdapterFromPool({
        async connect() {
          return {
            async query(pgSql: string, params: unknown[] = []) {
              const upper = String(pgSql || '').trim().toUpperCase();
              if (upper === 'BEGIN') {
                beginCount += 1;
                return { rows: [], rowCount: 0 };
              }
              if (upper === 'COMMIT') {
                commitCount += 1;
                return { rows: [], rowCount: 0 };
              }
              if (upper === 'ROLLBACK') {
                rollbackCount += 1;
                return { rows: [], rowCount: 0 };
              }
              if (/SELECT\s+\*\s+FROM\s+packing_lists\s+WHERE\s+id\s*=\s*\$\d+\s+FOR\s+UPDATE/i.test(pgSql)) {
                lockAttempts += 1;
                const injected = onPackingLock(lockAttempts);
                if (injected) throw injected;
              }
              const sqliteSql = stripPgLocks(String(pgSql || '').replace(/\$\d+/g, '?'));
              if (/^\s*(?:UPDATE|DELETE|INSERT)\b/i.test(sqliteSql)) {
                const res = await origPrepare(sqliteSql).run(...params);
                return { rows: [], rowCount: Number(res.changes || 0) };
              }
              const rows = await origPrepare(sqliteSql).all(...params);
              return { rows, rowCount: rows.length };
            },
            release() {},
          };
        },
        async query() {
          return { rows: [], rowCount: 0 };
        },
        async end() {},
      });
      return {
        transaction: adapter.db.transaction,
        counts: () => ({ beginCount, commitCount, rollbackCount, lockAttempts }),
      };
    };

    try {
      // Transient 40P01 on attempt 1 retries the whole transaction and succeeds on attempt 2.
      const transient = makePgWrapper((attempt) =>
        attempt === 1
          ? Object.assign(new Error('deadlock detected'), { code: '40P01' })
          : null
      );
      db.transaction = transient.transaction;
      const okRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ toggleKey: `g-${garment.id}` }),
      });
      assert.equal(okRes.status, 200);
      assert.deepEqual(transient.counts(), {
        beginCount: 2,
        commitCount: 1,
        rollbackCount: 1,
        lockAttempts: 2,
      });
      const okBody = (await okRes.json()) as { items: PackingItem[] };
      assert.equal(okBody.items[0].packed, true);

      // Persistent 40P01 stops after 3 total attempts.
      const exhausted = makePgWrapper(() =>
        Object.assign(new Error('deadlock detected'), { code: '40P01' })
      );
      db.transaction = exhausted.transaction;
      const deadlockRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ toggleKey: `g-${garment.id}` }),
      });
      assert.equal(deadlockRes.status, 500);
      assert.deepEqual(exhausted.counts(), {
        beginCount: 3,
        commitCount: 0,
        rollbackCount: 3,
        lockAttempts: 3,
      });

      // Non-retryable error (e.g. 23505) is never retried.
      const otherErr = makePgWrapper(() =>
        Object.assign(new Error('unique violation'), { code: '23505' })
      );
      db.transaction = otherErr.transaction;
      const errRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ toggleKey: `g-${garment.id}` }),
      });
      assert.equal(errRes.status, 500);
      assert.deepEqual(otherErr.counts(), {
        beginCount: 1,
        commitCount: 0,
        rollbackCount: 1,
        lockAttempts: 1,
      });
    } finally {
      db.transaction = origTransaction;
    }
  });
});
