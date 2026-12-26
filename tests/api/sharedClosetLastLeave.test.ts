import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-shared-last-leave-'));
const isolatedDbPath = path.join(tmpDir, 'test-shared-last-leave.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod, closetServiceMod, uploadAccessMod] =
  await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/db.js'),
    import('../../server/closetService.js'),
    import('../../server/uploadAccess.js'),
  ]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  displayName: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

describe('Last member leaving a shared closet', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const dispatchedEmails: Array<Record<string, unknown>> = [];

  async function registerEmailUser(
    email: string,
    displayName: string,
    password = 'Password123!'
  ): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; devCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');
    assert.ok(code.length >= 4, 'Expected dev OTP code in test environment');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password,
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: {
        id: number;
        email: string;
        displayName: string;
        defaultCloset: string;
        wishlistClosetKey: string;
      };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      displayName: regBody.user.displayName,
      defaultCloset: regBody.user.defaultCloset,
      wishlistClosetKey: regBody.user.wishlistClosetKey,
    };
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ) {
    const res = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        closet_owner: closetOwner,
        name,
        category: 'outer',
        subcategory: 'coat',
        color_name: '차콜',
        color_hex: '#2F3136',
        brand: 'LEMAIRE',
        price: 500000,
        image_data: TINY_PNG_DATA_URL,
        ...extra,
      }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use(
      '/api',
      createApiRouter({
        inviteEmailSender: async (params: Record<string, unknown>) => {
          dispatchedEmails.push(params);
          return { sent: true, configured: true, delivery: 'email', outboxFile: null };
        },
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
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

  async function createSharedWithMembers(
    owner: TestUser,
    members: TestUser[],
    name = '함께 쓰는 옷장'
  ): Promise<string> {
    const createRes = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ name }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as { closet: { closetKey: string } };
    const sharedKey = createdBody.closet.closetKey;

    for (const member of members) {
      const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.token}`,
        },
        body: JSON.stringify({ closetKey: sharedKey, mode: 'invite', channel: 'link' }),
      });
      assert.equal(invRes.status, 201);
      const inviteUrl = String(((await invRes.json()) as { inviteUrl: string }).inviteUrl);
      const token = inviteUrl.split('/invite/')[1];
      const acceptRes = await fetch(
        `${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${member.token}`,
          },
        }
      );
      assert.equal(acceptRes.status, 200);
    }
    return sharedKey;
  }

  async function leaveCloset(token: string, sharedKey: string, reclaimOwnedItems = true) {
    const res = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it('moves left-behind garments, records, and check photo releases to the last leaving member', async () => {
    const db = dbMod.default;
    const alice = await registerEmailUser('last_alice@example.com', '앨리스');
    const bob = await registerEmailUser('last_bob@example.com', '밥');
    const carol = await registerEmailUser('last_carol@example.com', '카롤');
    const sharedKey = await createSharedWithMembers(alice, [bob, carol], '마지막 나가기 옷장');

    const carolShared = await createGarment(carol.token, sharedKey, '카롤 공용 코트', {
      ownership_scope: 'shared',
    });
    const aliceShared = await createGarment(alice.token, sharedKey, '앨리스 공용 자켓', {
      ownership_scope: 'shared',
    });
    const bobPersonal = await createGarment(bob.token, sharedKey, '밥 개인 셔츠', {
      category: 'top',
      subcategory: 'shirt',
      ownership_scope: 'personal',
    });
    const bobShared = await createGarment(bob.token, sharedKey, '밥 공용 니트', {
      category: 'top',
      subcategory: 'knit',
      ownership_scope: 'shared',
    });
    assert.equal(carolShared.status, 201);
    assert.equal(aliceShared.status, 201);
    assert.equal(bobPersonal.status, 201);
    assert.equal(bobShared.status, 201);

    const carolGarmentId = Number((carolShared.body.garment as Record<string, unknown>).id);
    const carolImageUrl = String((carolShared.body.garment as Record<string, unknown>).image_url);
    const aliceGarmentId = Number((aliceShared.body.garment as Record<string, unknown>).id);
    const bobPersonalId = Number((bobPersonal.body.garment as Record<string, unknown>).id);
    const bobSharedId = Number((bobShared.body.garment as Record<string, unknown>).id);

    await db
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev_carol_1', ?, ?, 'wash', '2026-12-20', 'dry_clean', '카롤 메모', 11000, ?),
                ('ev_bob_1', ?, ?, 'wash', '2026-12-21', 'home', '밥 메모', 9000, ?),
                ('ev_alice_1', ?, ?, 'wash', '2026-12-22', 'hand', '앨리스 메모', 7700, ?)`
      )
      .run(
        carolGarmentId,
        sharedKey,
        carol.id,
        carolGarmentId,
        sharedKey,
        bob.id,
        aliceGarmentId,
        sharedKey,
        alice.id
      );

    const checkInsert = await db
      .prepare(
        `INSERT INTO shopping_checks (
           closet_owner, image_url, candidate_name, category, subcategory,
           color_name, color_hex, price, verdict, similar_count, max_similarity, decision, picture_released
         ) VALUES (?, ?, '공용 코트 비교', 'outer', 'coat', '차콜', '#2F3136', 500000, 'skip', 1, 90, 'passed', 0)`
      )
      .run(sharedKey, carolImageUrl);
    const checkId = Number(checkInsert.lastInsertRowid);

    const outfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        title: '공유 코디',
        item_ids: [carolGarmentId, bobPersonalId],
      }),
    });
    assert.equal(outfitRes.status, 201);
    const outfitId = Number(((await outfitRes.json()) as { id: number }).id);

    const wearLogInsert = await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, note, status)
         VALUES (?, '2026-12-22', ?, ?, '공유 착용 기록', 'worn')`
      )
      .run(sharedKey, outfitId, JSON.stringify([carolGarmentId, bobPersonalId]));
    const wearLogId = Number(wearLogInsert.lastInsertRowid);

    const packingInsert = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, '겨울 여행', '부산', '2026-12-28', '2026-12-30', 'cold', ?)`
      )
      .run(sharedKey, JSON.stringify([{ key: `g-${carolGarmentId}`, garment_id: carolGarmentId, name: '카롤 공용 코트' }]));
    const packingId = Number(packingInsert.lastInsertRowid);

    const carolLeave = await leaveCloset(carol.token, sharedKey);
    assert.equal(carolLeave.status, 200);
    assert.equal(carolLeave.body.reclaimedCount, 0);
    assert.equal(carolLeave.body.movedOthersCount, 0);

    const checkBeforeFinal = (await db
      .prepare('SELECT picture_released FROM shopping_checks WHERE id = ?')
      .get(checkId)) as { picture_released: number };
    assert.equal(Number(checkBeforeFinal.picture_released), 0);

    const aliceLeave = await leaveCloset(alice.token, sharedKey);
    assert.equal(aliceLeave.status, 200);
    assert.equal(aliceLeave.body.reclaimedCount, 0);
    assert.equal(aliceLeave.body.movedOthersCount, 0);

    // Re-seed note/cost on alice's event to verify final leave clears non-member details too.
    await db
      .prepare("UPDATE garment_life_events SET note = '앨리스 잔류 메모', cost = 7700 WHERE id = 'ev_alice_1'")
      .run();

    const overviewRes = await fetch(`${baseUrl}/api/closets`, {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    assert.equal(overviewRes.status, 200);
    const overviewBody = (await overviewRes.json()) as {
      realClosets: Array<{
        closetKey: string;
        memberCount: number;
        myItemCount: number;
        othersItemCount: number;
      }>;
    };
    const soloShared = overviewBody.realClosets.find((c) => c.closetKey === sharedKey);
    assert.ok(soloShared);
    assert.equal(soloShared.memberCount, 1);
    assert.equal(soloShared.myItemCount, 2);
    assert.equal(soloShared.othersItemCount, 2);

    const bobLeave = await leaveCloset(bob.token, sharedKey);
    assert.equal(bobLeave.status, 200);
    assert.equal(bobLeave.body.reclaimedCount, 2);
    assert.equal(bobLeave.body.movedOthersCount, 2);

    const deletedCloset = await db.prepare('SELECT id FROM closets WHERE closet_key = ?').get(sharedKey);
    assert.equal(deletedCloset, undefined);

    const leftInShared = await db
      .prepare('SELECT id FROM garments WHERE closet_owner = ?')
      .all(sharedKey);
    assert.equal(leftInShared.length, 0);

    const movedGarments = (await db
      .prepare('SELECT id, closet_owner FROM garments WHERE id IN (?, ?, ?, ?)')
      .all(carolGarmentId, aliceGarmentId, bobPersonalId, bobSharedId)) as Array<{
      id: number;
      closet_owner: string;
    }>;
    assert.equal(movedGarments.length, 4);
    assert.ok(movedGarments.every((g) => g.closet_owner === bob.defaultCloset));

    const lifeEvents = (await db
      .prepare("SELECT id, closet_owner, method, note, cost FROM garment_life_events WHERE id IN ('ev_carol_1', 'ev_bob_1', 'ev_alice_1')")
      .all()) as Array<{ id: string; closet_owner: string; method: string; note: string; cost: number | null }>;
    const evMap = new Map(lifeEvents.map((e) => [e.id, e]));
    assert.equal(evMap.get('ev_carol_1')?.closet_owner, bob.defaultCloset);
    assert.equal(evMap.get('ev_carol_1')?.method, 'dry_clean');
    assert.equal(evMap.get('ev_carol_1')?.note, '');
    assert.equal(evMap.get('ev_carol_1')?.cost, null);
    assert.equal(evMap.get('ev_alice_1')?.closet_owner, bob.defaultCloset);
    assert.equal(evMap.get('ev_alice_1')?.note, '');
    assert.equal(evMap.get('ev_alice_1')?.cost, null);
    assert.equal(evMap.get('ev_bob_1')?.closet_owner, bob.defaultCloset);
    assert.equal(evMap.get('ev_bob_1')?.note, '밥 메모');
    assert.equal(evMap.get('ev_bob_1')?.cost, 9000);

    const movedOutfit = (await db.prepare('SELECT closet_owner FROM outfits WHERE id = ?').get(outfitId)) as {
      closet_owner: string;
    };
    const movedWearLog = (await db
      .prepare('SELECT closet_owner FROM wear_logs WHERE id = ?')
      .get(wearLogId)) as { closet_owner: string };
    const movedPacking = (await db
      .prepare('SELECT closet_owner FROM packing_lists WHERE id = ?')
      .get(packingId)) as { closet_owner: string };
    assert.equal(movedOutfit.closet_owner, bob.defaultCloset);
    assert.equal(movedWearLog.closet_owner, bob.defaultCloset);
    assert.equal(movedPacking.closet_owner, bob.defaultCloset);

    const checkAfterFinal = (await db
      .prepare('SELECT picture_released FROM shopping_checks WHERE id = ?')
      .get(checkId)) as { picture_released: number };
    assert.equal(Number(checkAfterFinal.picture_released), 1);

    assert.ok(await uploadAccessMod.findReadableUploadRow(db, [bob.defaultCloset], carolImageUrl));
    assert.equal(
      await uploadAccessMod.findReadableUploadRow(db, [carol.defaultCloset], carolImageUrl),
      null
    );

    const delMoved = await fetch(`${baseUrl}/api/garments/${carolGarmentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    assert.equal(delMoved.status, 200);
    assert.equal(await dbMod.storage.readUploadBuffer(path.basename(carolImageUrl)), null);
  });

  it('gives left-behind garments to exactly one of two last members leaving concurrently', async () => {
    const db = dbMod.default;
    const alice = await registerEmailUser('race_last_alice@example.com', '앨리스R');
    const bob = await registerEmailUser('race_last_bob@example.com', '밥R');
    const carol = await registerEmailUser('race_last_carol@example.com', '카롤R');
    const sharedKey = await createSharedWithMembers(alice, [bob, carol], '동시 나가기 옷장');

    const c1 = await createGarment(carol.token, sharedKey, '카롤 공용 바지', {
      category: 'bottom',
      subcategory: 'slacks',
      ownership_scope: 'shared',
    });
    const a1 = await createGarment(alice.token, sharedKey, '앨리스 공용 셔츠', {
      category: 'top',
      subcategory: 'shirt',
      ownership_scope: 'shared',
    });
    const a2 = await createGarment(alice.token, sharedKey, '앨리스 개인 코트', {
      ownership_scope: 'personal',
    });
    const b1 = await createGarment(bob.token, sharedKey, '밥 공용 가디건', {
      category: 'top',
      subcategory: 'knit',
      ownership_scope: 'shared',
    });
    const b2 = await createGarment(bob.token, sharedKey, '밥 개인 패딩', {
      ownership_scope: 'personal',
    });
    const c1Id = Number((c1.body.garment as Record<string, unknown>).id);
    const a1Id = Number((a1.body.garment as Record<string, unknown>).id);
    const a2Id = Number((a2.body.garment as Record<string, unknown>).id);
    const b1Id = Number((b1.body.garment as Record<string, unknown>).id);
    const b2Id = Number((b2.body.garment as Record<string, unknown>).id);

    await db
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev_race_c1', ?, ?, 'wash', '2026-12-20', 'home', '', NULL, ?)`
      )
      .run(c1Id, sharedKey, carol.id);
    await db
      .prepare("INSERT INTO outfits (closet_owner, title, item_ids) VALUES (?, '동시 코디', ?)")
      .run(sharedKey, JSON.stringify([c1Id]));
    await db
      .prepare("INSERT INTO wear_logs (closet_owner, worn_date, item_ids, status) VALUES (?, '2026-12-21', ?, 'worn')")
      .run(sharedKey, JSON.stringify([c1Id]));
    await db
      .prepare(
        "INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json) VALUES (?, '동시 패킹', '제주', '2026-12-29', '2026-12-31', 'mild', '[]')"
      )
      .run(sharedKey);

    const carolLeave = await leaveCloset(carol.token, sharedKey);
    assert.equal(carolLeave.status, 200);

    const [aliceLeave, bobLeave] = await Promise.all([
      leaveCloset(alice.token, sharedKey),
      leaveCloset(bob.token, sharedKey),
    ]);
    assert.equal(aliceLeave.status, 200);
    assert.equal(bobLeave.status, 200);

    const results = [
      { user: alice, res: aliceLeave.body },
      { user: bob, res: bobLeave.body },
    ];
    const winners = results.filter((entry) => Number(entry.res.movedOthersCount) > 0);
    const losers = results.filter((entry) => Number(entry.res.movedOthersCount) === 0);
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);
    assert.equal(winners[0].res.movedOthersCount, 2);
    assert.equal(losers[0].res.reclaimedCount, 1);

    const winnerCloset = winners[0].user.defaultCloset;
    assert.equal(
      (await db.prepare('SELECT id FROM closets WHERE closet_key = ?').get(sharedKey)),
      undefined
    );
    assert.equal(
      (await db.prepare('SELECT id FROM garments WHERE closet_owner = ?').all(sharedKey)).length,
      0
    );
    const allFive = (await db
      .prepare('SELECT id, closet_owner FROM garments WHERE id IN (?, ?, ?, ?, ?)')
      .all(c1Id, a1Id, a2Id, b1Id, b2Id)) as Array<{ id: number; closet_owner: string }>;
    assert.equal(allFive.length, 5);
    const ownerById = new Map(allFive.map((r) => [r.id, r.closet_owner]));
    assert.equal(ownerById.get(c1Id), winnerCloset);
    assert.equal(ownerById.get(a1Id), winnerCloset);
    assert.equal(ownerById.get(b1Id), winnerCloset);
    assert.equal(ownerById.get(a2Id), alice.defaultCloset);
    assert.equal(ownerById.get(b2Id), bob.defaultCloset);

    for (const table of ['outfits', 'wear_logs', 'packing_lists', 'garment_life_events']) {
      assert.equal(
        (await db.prepare(`SELECT closet_owner FROM ${table} WHERE closet_owner = ?`).all(sharedKey))
          .length,
        0
      );
      assert.equal(
        (await db.prepare(`SELECT closet_owner FROM ${table} WHERE closet_owner = ?`).all(winnerCloset))
          .length,
        1
      );
    }

    // Sole member double-tapping leave gets 200 once and 404 once without duplicating garments.
    const solo = await registerEmailUser('double_leave_solo@example.com', '솔로');
    const soloShared = await createSharedWithMembers(solo, [], '솔로 공유 옷장');
    const soloItem = await createGarment(solo.token, soloShared, '솔로 셔츠', {
      category: 'top',
      subcategory: 'shirt',
    });
    assert.equal(soloItem.status, 201);
    const [d1, d2] = await Promise.all([
      leaveCloset(solo.token, soloShared),
      leaveCloset(solo.token, soloShared),
    ]);
    assert.deepEqual([d1.status, d2.status].sort((x, y) => x - y), [200, 404]);
    assert.equal(
      (await db.prepare('SELECT id FROM garments WHERE closet_owner = ?').all(solo.defaultCloset))
        .length,
      1
    );
  });

  it('keeps no-default-closet leave safe and preserves account-deletion purge of emptied shared closets', async () => {
    const db = dbMod.default;
    const former = await registerEmailUser('nodef_former@example.com', '이전멤버');
    const noDef = await registerEmailUser('nodef_last@example.com', '기본없음');
    const sharedKey = await createSharedWithMembers(noDef, [former], '기본없음 옷장');
    const formerItem = await createGarment(former.token, sharedKey, '두고간 바지', {
      category: 'bottom',
      subcategory: 'slacks',
      ownership_scope: 'shared',
    });
    const formerItemId = Number((formerItem.body.garment as Record<string, unknown>).id);
    await leaveCloset(former.token, sharedKey);

    const noDefRow = (await db.prepare('SELECT * FROM users WHERE id = ?').get(noDef.id)) as Record<
      string,
      unknown
    >;
    const noDefRes = await closetServiceMod.leaveSharedCloset(
      db,
      { ...noDefRow, default_closet: '' },
      sharedKey
    );
    assert.deepEqual(noDefRes, { ok: true, reclaimedCount: 0, movedOthersCount: 0 });
    const stayedGarment = (await db
      .prepare('SELECT closet_owner FROM garments WHERE id = ?')
      .get(formerItemId)) as { closet_owner: string };
    assert.equal(stayedGarment.closet_owner, sharedKey);

    // Account deletion as the last member keeps purging the emptied shared closet and its uploads.
    const leaver = await registerEmailUser('del_last_former@example.com', '먼저탈퇴전');
    const lastAccount = await registerEmailUser('del_last_owner@example.com', '마지막탈퇴');
    const emptiedKey = await createSharedWithMembers(lastAccount, [leaver], '삭제될 공유 옷장');
    const leftBehind = await createGarment(leaver.token, emptiedKey, '먼저 둔 외투', {
      ownership_scope: 'shared',
    });
    const leftBehindId = Number((leftBehind.body.garment as Record<string, unknown>).id);
    const leftBehindImage = String((leftBehind.body.garment as Record<string, unknown>).image_url);
    await leaveCloset(leaver.token, emptiedKey);

    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lastAccount.token}`,
      },
      body: JSON.stringify({ confirmPermanentDelete: true }),
    });
    assert.equal(delRes.status, 200);
    assert.equal(await db.prepare('SELECT id FROM closets WHERE closet_key = ?').get(emptiedKey), undefined);
    assert.equal(await db.prepare('SELECT id FROM garments WHERE id = ?').get(leftBehindId), undefined);
    assert.equal(await dbMod.storage.readUploadBuffer(path.basename(leftBehindImage)), null);
  });
});
