import { deletionBody } from './accountDeletionPreview.ts';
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

const [{ default: express }, { createApiRouter }, dbMod, uploadAccessMod, lifeEventMod] =
  await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/db.js'),
    import('../../server/uploadAccess.js'),
    import('../../server/garmentLifeEventService.js'),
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
  let registeredUsers = 0;

  async function registerEmailUser(
    email: string,
    displayName: string,
    password = 'Password123!'
  ): Promise<TestUser> {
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
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; devCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');
    assert.ok(code.length >= 4, 'Expected dev OTP code in test environment');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers,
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
    app.set('trust proxy', true);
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

  it('keeps the closet as personal when the last member has no private default closet, and protects another member’s garment on account closure', async () => {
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
    const formerImageUrl = String((formerItem.body.garment as Record<string, unknown>).image_url);
    await db
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev_nodef_former', ?, ?, 'wash', '2026-12-20', 'dry_clean', '타인 메모', 13000, ?),
                ('ev_nodef_null', ?, ?, 'wash', '2026-12-21', 'home', '작성자 없음 메모', 5000, NULL),
                ('ev_nodef_owner', ?, ?, 'wash', '2026-12-22', 'hand', '본인 메모', 3000, ?)`
      )
      .run(formerItemId, sharedKey, former.id, formerItemId, sharedKey, formerItemId, sharedKey, noDef.id);
    await db
      .prepare("INSERT INTO outfits (closet_owner, title, item_ids) VALUES (?, '유지 코디', ?)")
      .run(sharedKey, JSON.stringify([formerItemId]));
    await db
      .prepare("INSERT INTO wear_logs (closet_owner, worn_date, item_ids, status) VALUES (?, '2026-12-21', ?, 'worn')")
      .run(sharedKey, JSON.stringify([formerItemId]));
    await db
      .prepare(
        "INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json) VALUES (?, '유지 패킹', '강릉', '2026-12-29', '2026-12-31', 'cold', '[]')"
      )
      .run(sharedKey);
    const pendingInvRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${noDef.token}`,
      },
      body: JSON.stringify({ closetKey: sharedKey, mode: 'invite', channel: 'link' }),
    });
    assert.equal(pendingInvRes.status, 201);
    const pendingInviteToken = String(
      ((await pendingInvRes.json()) as { inviteUrl: string }).inviteUrl
    ).split('/invite/')[1];

    await leaveCloset(former.token, sharedKey);

    // Re-seed former's note/cost to confirm keeping the closet still strips non-owner notes and costs.
    await db
      .prepare("UPDATE garment_life_events SET note = '타인 메모 재확인', cost = 13000 WHERE id = 'ev_nodef_former'")
      .run();

    // Remove the member's personal default closet so no other private destination exists.
    await db.prepare('DELETE FROM closets WHERE closet_key = ?').run(noDef.defaultCloset);
    await db.prepare("UPDATE users SET default_closet = '' WHERE id = ?").run(noDef.id);

    const previewRes = await fetch(`${baseUrl}/api/closets`, {
      headers: { Authorization: `Bearer ${noDef.token}` },
    });
    assert.equal(previewRes.status, 200);
    const previewCloset = (
      (await previewRes.json()) as {
        realClosets: Array<{
          closetKey: string;
          leaveKeepsCloset: boolean;
          leaveDestinationClosetKey: string | null;
        }>;
      }
    ).realClosets.find((c) => c.closetKey === sharedKey);
    assert.equal(previewCloset?.leaveKeepsCloset, true);
    assert.equal(previewCloset?.leaveDestinationClosetKey, sharedKey);

    const noDefLeave = await leaveCloset(noDef.token, sharedKey);
    assert.equal(noDefLeave.status, 200);
    assert.equal(noDefLeave.body.reclaimedCount, 0);
    assert.equal(noDefLeave.body.movedOthersCount, 0);
    assert.equal(noDefLeave.body.keptAsPersonal, true);
    assert.equal(noDefLeave.body.destinationClosetKey, sharedKey);

    const keptCloset = (await db
      .prepare('SELECT id, closet_type, created_by_user_id FROM closets WHERE closet_key = ?')
      .get(sharedKey)) as { id: number; closet_type: string; created_by_user_id: number } | undefined;
    assert.ok(keptCloset);
    assert.equal(keptCloset.closet_type, 'personal');
    assert.equal(Number(keptCloset.created_by_user_id), noDef.id);

    const keptMembers = (await db
      .prepare('SELECT user_id, role FROM closet_members WHERE closet_id = ?')
      .all(keptCloset.id)) as Array<{ user_id: number; role: string }>;
    assert.deepEqual(keptMembers.map((m) => ({ ...m })), [{ user_id: noDef.id, role: 'owner' }]);

    const invPreview = (await (
      await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(pendingInviteToken)}`)
    ).json()) as { invitation: { valid: boolean; status: string } };
    assert.deepEqual(invPreview.invitation, { valid: false, status: 'revoked' });

    const stayedGarment = (await db
      .prepare('SELECT closet_owner FROM garments WHERE id = ?')
      .get(formerItemId)) as { closet_owner: string };
    assert.equal(stayedGarment.closet_owner, sharedKey);
    for (const table of ['outfits', 'wear_logs', 'packing_lists']) {
      assert.equal(
        (await db.prepare(`SELECT closet_owner FROM ${table} WHERE closet_owner = ?`).all(sharedKey))
          .length,
        1
      );
    }

    const lifeRows = (await db
      .prepare(
        "SELECT id, note, cost FROM garment_life_events WHERE id IN ('ev_nodef_former', 'ev_nodef_null', 'ev_nodef_owner')"
      )
      .all()) as Array<{ id: string; note: string; cost: number | null }>;
    const lifeMap = new Map(lifeRows.map((r) => [r.id, r]));
    assert.equal(lifeMap.get('ev_nodef_former')?.note, '');
    assert.equal(lifeMap.get('ev_nodef_former')?.cost, null);
    assert.equal(lifeMap.get('ev_nodef_null')?.note, '');
    assert.equal(lifeMap.get('ev_nodef_null')?.cost, null);
    assert.equal(lifeMap.get('ev_nodef_owner')?.note, '본인 메모');
    assert.equal(lifeMap.get('ev_nodef_owner')?.cost, 3000);

    assert.ok(await uploadAccessMod.findReadableUploadRow(db, [sharedKey], formerImageUrl));
    const formerRead = await fetch(`${baseUrl}/api/garments?closet=${encodeURIComponent(sharedKey)}`, {
      headers: { Authorization: `Bearer ${former.token}` },
    });
    assert.equal(formerRead.status, 403);
    const ownerRead = await fetch(`${baseUrl}/api/garments?closet=${encodeURIComponent(sharedKey)}`, {
      headers: { Authorization: `Bearer ${noDef.token}` },
    });
    assert.equal(ownerRead.status, 200);

    // Closing the last account must not erase an item still owned by a former member.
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
      body: JSON.stringify(await deletionBody(baseUrl, lastAccount.token)),
    });
    assert.equal(delRes.status, 200);
    assert.ok(await db.prepare('SELECT id FROM closets WHERE closet_key = ?').get(emptiedKey));
    const retained = await db.prepare('SELECT owner_user_id, image_url FROM garments WHERE id = ?').get(leftBehindId);
    assert.equal(Number(retained?.owner_user_id), leaver.id);
    assert.equal(retained?.image_url, leftBehindImage);
    assert.ok(await dbMod.storage.readUploadBuffer(path.basename(leftBehindImage)));
  });

  it('keeps the closet when the closet being left is the sole member default closet', async () => {
    const db = dbMod.default;
    const owner = await registerEmailUser('selfdef_owner@example.com', '기본주인');
    const guest = await registerEmailUser('selfdef_guest@example.com', '게스트');

    const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ closetKey: owner.defaultCloset, mode: 'invite', channel: 'link' }),
    });
    assert.equal(invRes.status, 201);
    const invToken = String(((await invRes.json()) as { inviteUrl: string }).inviteUrl).split('/invite/')[1];
    const acceptRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(invToken)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${guest.token}`,
        },
      }
    );
    assert.equal(acceptRes.status, 200);

    const guestItem = await createGarment(guest.token, owner.defaultCloset, '게스트 공용 자켓', {
      ownership_scope: 'shared',
    });
    const guestItemId = Number((guestItem.body.garment as Record<string, unknown>).id);
    await leaveCloset(guest.token, owner.defaultCloset);

    // The last guest's leave turns the host's default closet private at once; closets left shared before that rule remain.
    const afterGuest = (await db
      .prepare('SELECT closet_type FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset)) as { closet_type: string };
    assert.equal(afterGuest.closet_type, 'personal');
    await db
      .prepare("UPDATE closets SET closet_type = 'shared' WHERE closet_key = ?")
      .run(owner.defaultCloset);

    const leaveRes = await leaveCloset(owner.token, owner.defaultCloset);
    assert.equal(leaveRes.status, 200);
    assert.equal(leaveRes.body.keptAsPersonal, true);
    assert.equal(leaveRes.body.destinationClosetKey, owner.defaultCloset);

    const keptRow = (await db
      .prepare('SELECT closet_type, created_by_user_id FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset)) as { closet_type: string; created_by_user_id: number };
    assert.equal(keptRow.closet_type, 'personal');
    assert.equal(Number(keptRow.created_by_user_id), owner.id);
    const itemRow = (await db
      .prepare('SELECT closet_owner FROM garments WHERE id = ?')
      .get(guestItemId)) as { closet_owner: string };
    assert.equal(itemRow.closet_owner, owner.defaultCloset);
  });

  it('never moves garments into a shared default closet, picks another private closet when present, and handles concurrent default-closet sharing', async () => {
    const db = dbMod.default;
    const owner = await registerEmailUser('shareddef_owner@example.com', '공유기본주인');
    const stranger = await registerEmailUser('shareddef_stranger@example.com', '다른사람');
    const former = await registerEmailUser('shareddef_former@example.com', '이전사람');

    // Share owner's default closet with stranger so default_closet is no longer private.
    const shareDefRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ closetKey: owner.defaultCloset, mode: 'invite', channel: 'link' }),
    });
    assert.equal(shareDefRes.status, 201);
    const defInvToken = String(((await shareDefRes.json()) as { inviteUrl: string }).inviteUrl).split('/invite/')[1];
    assert.equal(
      (
        await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(defInvToken)}/accept`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stranger.token}` },
        })
      ).status,
      200
    );

    const sharedKey = await createSharedWithMembers(owner, [former], '비밀 공유 옷장');
    const formerItem = await createGarment(former.token, sharedKey, '비공개 코트', {
      ownership_scope: 'shared',
    });
    const formerItemId = Number((formerItem.body.garment as Record<string, unknown>).id);
    const formerImg = String((formerItem.body.garment as Record<string, unknown>).image_url);
    await db
      .prepare(
        "INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json) VALUES (?, '비밀 여행', '여수', '2026-12-28', '2026-12-29', 'mild', '[]')"
      )
      .run(sharedKey);
    await leaveCloset(former.token, sharedKey);

    // No other personal closet: keep sharedKey as owner's personal closet instead of leaking into shared defaultCloset.
    const preview1 = (
      (await (
        await fetch(`${baseUrl}/api/closets`, { headers: { Authorization: `Bearer ${owner.token}` } })
      ).json()) as {
        realClosets: Array<{ closetKey: string; leaveKeepsCloset: boolean; leaveDestinationClosetKey: string | null }>;
      }
    ).realClosets.find((c) => c.closetKey === sharedKey);
    assert.equal(preview1?.leaveKeepsCloset, true);
    assert.equal(preview1?.leaveDestinationClosetKey, sharedKey);

    const keptLeave = await leaveCloset(owner.token, sharedKey);
    assert.equal(keptLeave.status, 200);
    assert.equal(keptLeave.body.keptAsPersonal, true);
    assert.equal(keptLeave.body.destinationClosetKey, sharedKey);
    assert.equal(
      (await db.prepare('SELECT closet_owner FROM garments WHERE id = ?').get(formerItemId) as { closet_owner: string }).closet_owner,
      sharedKey
    );
    assert.equal(
      await uploadAccessMod.findReadableUploadRow(db, [owner.defaultCloset], formerImg),
      null
    );

    // The closet kept above is now a private personal one: the next closet's things go there, not to the shared default.
    const altKey = sharedKey;

    const sharedKey2 = await createSharedWithMembers(owner, [former], '두 번째 공유 옷장');
    const formerItem2 = await createGarment(former.token, sharedKey2, '대체 옷장 코트', {
      ownership_scope: 'shared',
    });
    const formerItem2Id = Number((formerItem2.body.garment as Record<string, unknown>).id);
    const formerImg2 = String((formerItem2.body.garment as Record<string, unknown>).image_url);
    await db
      .prepare(
        "INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json) VALUES (?, '대체 여행', '속초', '2026-12-28', '2026-12-29', 'cold', '[]')"
      )
      .run(sharedKey2);
    await leaveCloset(former.token, sharedKey2);

    const preview2 = (
      (await (
        await fetch(`${baseUrl}/api/closets`, { headers: { Authorization: `Bearer ${owner.token}` } })
      ).json()) as {
        realClosets: Array<{
          closetKey: string;
          leaveKeepsCloset: boolean;
          leaveDestinationClosetKey: string | null;
          leaveDestinationClosetName: string | null;
        }>;
      }
    ).realClosets.find((c) => c.closetKey === sharedKey2);
    assert.equal(preview2?.leaveKeepsCloset, false);
    assert.equal(preview2?.leaveDestinationClosetKey, altKey);
    assert.equal(preview2?.leaveDestinationClosetName, '비밀 공유 옷장');

    const altLeave = await leaveCloset(owner.token, sharedKey2);
    assert.equal(altLeave.status, 200);
    assert.equal(altLeave.body.keptAsPersonal, false);
    assert.equal(altLeave.body.destinationClosetKey, altKey);
    assert.equal(altLeave.body.movedOthersCount, 1);
    assert.equal(
      (await db.prepare('SELECT closet_owner FROM garments WHERE id = ?').get(formerItem2Id) as { closet_owner: string }).closet_owner,
      altKey
    );
    assert.equal(
      await uploadAccessMod.findReadableUploadRow(db, [altKey], formerImg2) !== null,
      true
    );
    assert.equal(
      await uploadAccessMod.findReadableUploadRow(db, [owner.defaultCloset], formerImg2),
      null
    );
    assert.equal(
      (await db.prepare('SELECT closet_owner FROM packing_lists WHERE title = ?').get('대체 여행') as { closet_owner: string }).closet_owner,
      altKey
    );

    // Non-last member whose default closet is shared does not reclaim personal items into that shared closet.
    const stayMember = await registerEmailUser('shareddef_stay@example.com', '남는사람');
    const sharedKey3 = await createSharedWithMembers(owner, [stayMember], '남는 공유 옷장');
    const ownerPersonalInS3 = await createGarment(owner.token, sharedKey3, '누수 방지 셔츠', {
      category: 'top',
      subcategory: 'shirt',
      ownership_scope: 'personal',
    });
    const ownerPersonalInS3Id = Number((ownerPersonalInS3.body.garment as Record<string, unknown>).id);
    // Remove altKey so owner has no private personal closet at all.
    await db.prepare('DELETE FROM closets WHERE closet_key = ?').run(altKey);
    const nonLastLeave = await leaveCloset(owner.token, sharedKey3);
    assert.equal(nonLastLeave.status, 200);
    assert.equal(nonLastLeave.body.reclaimedCount, 0);
    assert.equal(nonLastLeave.body.destinationClosetKey, null);
    assert.equal(
      (await db.prepare('SELECT closet_owner FROM garments WHERE id = ?').get(ownerPersonalInS3Id) as { closet_owner: string }).closet_owner,
      sharedKey3
    );

    // Concurrent race: accepting an invite to defaultCloset while leaving a shared closet keeps invariants intact.
    const raceOwner = await registerEmailUser('racedef_owner@example.com', '경쟁주인');
    const raceJoiner = await registerEmailUser('racedef_joiner@example.com', '경쟁합류');
    const raceFormer = await registerEmailUser('racedef_former@example.com', '경쟁이전');
    const raceShared = await createSharedWithMembers(raceOwner, [raceFormer], '경쟁 옷장');
    const raceItem = await createGarment(raceFormer.token, raceShared, '경쟁 코트', {
      ownership_scope: 'shared',
    });
    const raceItemId = Number((raceItem.body.garment as Record<string, unknown>).id);
    await leaveCloset(raceFormer.token, raceShared);
    const defInv = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${raceOwner.token}` },
      body: JSON.stringify({ closetKey: raceOwner.defaultCloset, mode: 'invite', channel: 'link' }),
    });
    const defTok = String(((await defInv.json()) as { inviteUrl: string }).inviteUrl).split('/invite/')[1];

    const [acceptRace, leaveRace] = await Promise.all([
      fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(defTok)}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${raceJoiner.token}` },
      }),
      leaveCloset(raceOwner.token, raceShared),
    ]);
    assert.equal(acceptRace.status, 200);
    assert.equal(leaveRace.status, 200);
    const raceItemRow = (await db
      .prepare('SELECT closet_owner FROM garments WHERE id = ?')
      .get(raceItemId)) as { closet_owner: string };
    const raceOwnerCloset = await db
      .prepare('SELECT closet_type FROM closets WHERE closet_key = ?')
      .get(raceItemRow.closet_owner);
    assert.ok(raceOwnerCloset, 'moved or kept garment must never be orphaned');
    if (leaveRace.body.keptAsPersonal) {
      assert.equal(raceItemRow.closet_owner, raceShared);
      assert.equal((raceOwnerCloset as { closet_type: string }).closet_type, 'personal');
    } else {
      assert.equal(raceItemRow.closet_owner, raceOwner.defaultCloset);
    }
  });

  it('carries over only the leaving member own notes and costs even when another author is in the destination', async () => {
    const db = dbMod.default;
    const owner = await registerEmailUser('life_dest_owner@example.com', '이동기록주인');
    const other = await registerEmailUser('life_dest_other@example.com', '목적지멤버');
    const garmentRes = await createGarment(owner.token, owner.defaultCloset, '메모 검증 코트');
    assert.equal(garmentRes.status, 201);
    const garmentId = Number((garmentRes.body.garment as Record<string, unknown>).id);
    const destClosetRow = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset)) as { id: number };
    await db
      .prepare("INSERT INTO closet_members (closet_id, user_id, role, display_label) VALUES (?, ?, 'editor', 'other')")
      .run(destClosetRow.id, other.id);

    await db
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev_dest_owner', ?, ?, 'wash', '2026-12-20', 'home', '주인 메모', 2000, ?),
                ('ev_dest_other', ?, ?, 'wash', '2026-12-21', 'dry_clean', '타멤버 메모', 14000, ?),
                ('ev_dest_null', ?, ?, 'wash', '2026-12-22', 'hand', '작성자불명 메모', 6000, NULL)`
      )
      .run(garmentId, owner.defaultCloset, owner.id, garmentId, owner.defaultCloset, other.id, garmentId, owner.defaultCloset);

    await lifeEventMod.clearNonMemberLifeEventDetails(db, [garmentId], owner.defaultCloset, {
      allowedAuthorIds: [owner.id],
    });
    const rows = (await db
      .prepare(
        "SELECT id, method, note, cost FROM garment_life_events WHERE id IN ('ev_dest_owner', 'ev_dest_other', 'ev_dest_null')"
      )
      .all()) as Array<{ id: string; method: string; note: string; cost: number | null }>;
    const byId = new Map(rows.map((r) => [r.id, r]));
    assert.equal(byId.get('ev_dest_owner')?.note, '주인 메모');
    assert.equal(byId.get('ev_dest_owner')?.cost, 2000);
    assert.equal(byId.get('ev_dest_other')?.method, 'dry_clean');
    assert.equal(byId.get('ev_dest_other')?.note, '');
    assert.equal(byId.get('ev_dest_other')?.cost, null);
    assert.equal(byId.get('ev_dest_null')?.method, 'hand');
    assert.equal(byId.get('ev_dest_null')?.note, '');
    assert.equal(byId.get('ev_dest_null')?.cost, null);
  });

  it('reassigns ownership to personal on kept-as-personal last leave so rejoining and leaving takes nothing', async () => {
    const db = dbMod.default;
    const owner = await registerEmailUser('reclaim_kept_owner@example.com', '유지주인');
    const stranger = await registerEmailUser('reclaim_kept_stranger@example.com', '외부인');
    const former = await registerEmailUser('reclaim_kept_former@example.com', '재가입이전');

    // Share owner's default closet so leaving the second shared closet converts it to personal.
    const shareDefRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ closetKey: owner.defaultCloset, mode: 'invite', channel: 'link' }),
    });
    assert.equal(shareDefRes.status, 201);
    const shareDefToken = String(((await shareDefRes.json()) as { inviteUrl: string }).inviteUrl).split('/invite/')[1];
    assert.equal(
      (
        await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(shareDefToken)}/accept`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stranger.token}` },
        })
      ).status,
      200
    );

    const sharedKey = await createSharedWithMembers(owner, [former], '유지 재가입 옷장');
    const formerPersonal = await createGarment(former.token, sharedKey, '두고간 개인 셔츠', {
      category: 'top',
      subcategory: 'shirt',
      ownership_scope: 'personal',
    });
    const formerShared = await createGarment(former.token, sharedKey, '두고간 공용 코트', {
      ownership_scope: 'shared',
    });
    const ownerShared = await createGarment(owner.token, sharedKey, '주인 공용 자켓', {
      ownership_scope: 'shared',
    });
    const ownerPersonal = await createGarment(owner.token, sharedKey, '주인 개인 바지', {
      category: 'bottom',
      subcategory: 'slacks',
      ownership_scope: 'personal',
    });
    const formerPersonalId = Number((formerPersonal.body.garment as Record<string, unknown>).id);
    const formerSharedId = Number((formerShared.body.garment as Record<string, unknown>).id);
    const ownerSharedId = Number((ownerShared.body.garment as Record<string, unknown>).id);
    const ownerPersonalId = Number((ownerPersonal.body.garment as Record<string, unknown>).id);

    await db
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev_kept_author', ?, ?, 'wash', '2026-12-20', 'dry_clean', '이전 작성자 메모', 12000, ?)`
      )
      .run(formerSharedId, sharedKey, former.id);
    await db
      .prepare(
        "INSERT INTO wear_logs (closet_owner, worn_date, item_ids, status) VALUES (?, '2026-12-21', ?, 'worn')"
      )
      .run(sharedKey, JSON.stringify([formerSharedId, ownerSharedId]));

    // Former leaves without reclaiming so both personal and shared garments stay behind.
    const firstFormerLeave = await leaveCloset(former.token, sharedKey, false);
    assert.equal(firstFormerLeave.status, 200);
    const ownerLastLeave = await leaveCloset(owner.token, sharedKey);
    assert.equal(ownerLastLeave.status, 200);
    assert.equal(ownerLastLeave.body.keptAsPersonal, true);

    const rowsAfterKept = (await db
      .prepare('SELECT id, closet_owner, owner_user_id, ownership_scope FROM garments WHERE id IN (?, ?, ?, ?)')
      .all(formerPersonalId, formerSharedId, ownerSharedId, ownerPersonalId)) as Array<{
      id: number;
      closet_owner: string;
      owner_user_id: number;
      ownership_scope: string;
    }>;
    assert.equal(rowsAfterKept.length, 4);
    for (const r of rowsAfterKept) {
      assert.equal(r.closet_owner, sharedKey);
      assert.equal(Number(r.owner_user_id), owner.id);
      assert.equal(r.ownership_scope, 'personal');
    }

    const keptEv = (await db
      .prepare("SELECT created_by_user_id, note, cost FROM garment_life_events WHERE id = 'ev_kept_author'")
      .get()) as { created_by_user_id: number; note: string; cost: number | null };
    assert.equal(Number(keptEv.created_by_user_id), former.id);
    assert.equal(keptEv.note, '');
    assert.equal(keptEv.cost, null);
    assert.equal(
      (await db.prepare('SELECT closet_owner FROM wear_logs WHERE closet_owner = ?').all(sharedKey)).length,
      1
    );

    // Re-invite former into the kept closet, accept, and leave again: nothing may be reclaimed.
    const rejoinInv = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ closetKey: sharedKey, mode: 'invite', channel: 'link' }),
    });
    assert.equal(rejoinInv.status, 201);
    const rejoinToken = String(((await rejoinInv.json()) as { inviteUrl: string }).inviteUrl).split('/invite/')[1];
    assert.equal(
      (
        await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(rejoinToken)}/accept`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${former.token}` },
        })
      ).status,
      200
    );

    const secondFormerLeave = await leaveCloset(former.token, sharedKey, true);
    assert.equal(secondFormerLeave.status, 200);
    assert.equal(secondFormerLeave.body.reclaimedCount, 0);

    const rowsAfterReleave = (await db
      .prepare('SELECT id, closet_owner, owner_user_id, ownership_scope FROM garments WHERE id IN (?, ?, ?, ?)')
      .all(formerPersonalId, formerSharedId, ownerSharedId, ownerPersonalId)) as Array<{
      id: number;
      closet_owner: string;
      owner_user_id: number;
      ownership_scope: string;
    }>;
    assert.equal(rowsAfterReleave.length, 4);
    for (const r of rowsAfterReleave) {
      assert.equal(r.closet_owner, sharedKey);
      assert.equal(Number(r.owner_user_id), owner.id);
      assert.equal(r.ownership_scope, 'personal');
    }
  });

  it('reassigns moved ownership, preserves last wash date and merges conflicting laundry unique keys across real routes', async () => {
    const db = dbMod.default;
    const owner = await registerEmailUser('move_full_owner@example.com', '이동주인');
    const former = await registerEmailUser('move_full_former@example.com', '이동이전');

    const destOwnItem = await createGarment(owner.token, owner.defaultCloset, '기본 옷장 셔츠', {
      category: 'top',
      subcategory: 'shirt',
    });
    assert.equal(destOwnItem.status, 201);
    const destOwnItemId = Number((destOwnItem.body.garment as Record<string, unknown>).id);

    // Seed closet_laundry_meta in the destination closet via the real route so both closets have PK rows.
    const destBasketRes = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        closet_owner: owner.defaultCloset,
        garmentIds: [destOwnItemId],
        lastWashedByGarmentId: { [String(destOwnItemId)]: '2026-12-10' },
      }),
    });
    assert.equal(destBasketRes.status, 200);
    const destBasketBefore = ((await destBasketRes.json()) as { basket: { version: number } }).basket;
    assert.ok(destBasketBefore.version >= 1);

    const sharedKey = await createSharedWithMembers(owner, [former], '이동 세탁 검증 옷장');
    const formerPersonal = await createGarment(former.token, sharedKey, '이전 개인 니트', {
      category: 'top',
      subcategory: 'knit',
      ownership_scope: 'personal',
    });
    const formerShared = await createGarment(former.token, sharedKey, '이전 공용 코트', {
      ownership_scope: 'shared',
    });
    const ownerShared = await createGarment(owner.token, sharedKey, '주인 공용 슬랙스', {
      category: 'bottom',
      subcategory: 'slacks',
      ownership_scope: 'shared',
    });
    const formerPersonalId = Number((formerPersonal.body.garment as Record<string, unknown>).id);
    const formerSharedId = Number((formerShared.body.garment as Record<string, unknown>).id);
    const ownerSharedId = Number((ownerShared.body.garment as Record<string, unknown>).id);

    // Save laundry basket and last wash dates on the shared closet via the real route.
    const sharedBasketRes = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        closet_owner: sharedKey,
        garmentIds: [formerSharedId, ownerSharedId],
        lastWashedByGarmentId: {
          [String(formerSharedId)]: '2026-12-20',
          [String(ownerSharedId)]: '2026-12-18',
        },
      }),
    });
    assert.equal(sharedBasketRes.status, 200);

    // Create a UNIQUE(closet_owner, garment_id) conflict row in the destination closet with an older wash date.
    await db
      .prepare(
        `INSERT INTO laundry_basket_items (closet_owner, garment_id, in_basket, last_washed_date, updated_by_user_id, updated_at)
         VALUES (?, ?, 0, '2026-11-01', ?, '2026-11-01T00:00:00.000Z')`
      )
      .run(owner.defaultCloset, ownerSharedId, owner.id);

    await db
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev_moved_author', ?, ?, 'wash', '2026-12-20', 'home', '이전 작성자 메모', 5000, ?)`
      )
      .run(formerSharedId, sharedKey, former.id);
    await db
      .prepare(
        "INSERT INTO wear_logs (closet_owner, worn_date, item_ids, status) VALUES (?, '2026-12-21', ?, 'worn')"
      )
      .run(sharedKey, JSON.stringify([formerSharedId, ownerSharedId]));
    await db
      .prepare(
        `INSERT INTO authenticity_submissions (submission_uid, user_id, garment_id, closet_owner, partner_id, period_ym, status)
         VALUES ('auth_sub_move_1', ?, ?, ?, 'sandbox', '2026-12', 'submitted')`
      )
      .run(owner.id, ownerSharedId, sharedKey);
    await db
      .prepare(
        `INSERT INTO daily_outfit_director_cache (cache_key, closet_owner, target_date, payload_json)
         VALUES ('dir_cache_shared_move_1', ?, '2026-12-26', '{}')`
      )
      .run(sharedKey);

    // Bump shared closet laundry meta version higher than destination to verify PK merge keeps advancing.
    await db
      .prepare('UPDATE closet_laundry_meta SET version = ? WHERE closet_owner = ?')
      .run(destBasketBefore.version + 4, sharedKey);

    const formerFirstLeave = await leaveCloset(former.token, sharedKey, false);
    assert.equal(formerFirstLeave.status, 200);
    const ownerLeave = await leaveCloset(owner.token, sharedKey);
    assert.equal(ownerLeave.status, 200);
    assert.equal(ownerLeave.body.keptAsPersonal, false);
    assert.equal(ownerLeave.body.destinationClosetKey, owner.defaultCloset);

    const movedRows = (await db
      .prepare('SELECT id, closet_owner, owner_user_id, ownership_scope FROM garments WHERE id IN (?, ?, ?)')
      .all(formerPersonalId, formerSharedId, ownerSharedId)) as Array<{
      id: number;
      closet_owner: string;
      owner_user_id: number;
      ownership_scope: string;
    }>;
    assert.equal(movedRows.length, 3);
    for (const r of movedRows) {
      assert.equal(r.closet_owner, owner.defaultCloset);
      assert.equal(Number(r.owner_user_id), owner.id);
      assert.equal(r.ownership_scope, 'personal');
    }

    const movedEv = (await db
      .prepare("SELECT closet_owner, created_by_user_id, note, cost FROM garment_life_events WHERE id = 'ev_moved_author'")
      .get()) as { closet_owner: string; created_by_user_id: number; note: string; cost: number | null };
    assert.equal(movedEv.closet_owner, owner.defaultCloset);
    assert.equal(Number(movedEv.created_by_user_id), former.id);
    assert.equal(movedEv.note, '');
    assert.equal(movedEv.cost, null);
    assert.equal(
      (await db.prepare('SELECT closet_owner FROM wear_logs WHERE closet_owner = ?').all(sharedKey)).length,
      0
    );
    assert.equal(
      (await db.prepare('SELECT closet_owner FROM wear_logs WHERE closet_owner = ?').all(owner.defaultCloset)).length,
      1
    );

    // Real GET /api/garments/:id/life returns preserved last wash dates for moved garments.
    const formerLifeRes = await fetch(`${baseUrl}/api/garments/${formerSharedId}/life`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(formerLifeRes.status, 200);
    assert.equal(
      ((await formerLifeRes.json()) as { lastWashedDate: string | null }).lastWashedDate,
      '2026-12-20'
    );

    const ownerSharedLifeRes = await fetch(`${baseUrl}/api/garments/${ownerSharedId}/life`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(ownerSharedLifeRes.status, 200);
    assert.equal(
      ((await ownerSharedLifeRes.json()) as { lastWashedDate: string | null }).lastWashedDate,
      '2026-12-18'
    );

    // Real GET /api/laundry-basket confirms both laundry_basket_items and closet_laundry_meta merged cleanly.
    const mergedBasketRes = await fetch(
      `${baseUrl}/api/laundry-basket?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(mergedBasketRes.status, 200);
    const mergedBasket = ((await mergedBasketRes.json()) as {
      basket: { garmentIds: number[]; lastWashedByGarmentId: Record<string, string>; version: number };
    }).basket;
    assert.ok(mergedBasket.version > destBasketBefore.version + 4);
    assert.ok(mergedBasket.garmentIds.includes(destOwnItemId));
    assert.ok(mergedBasket.garmentIds.includes(formerSharedId));
    assert.ok(mergedBasket.garmentIds.includes(ownerSharedId));
    assert.equal(mergedBasket.lastWashedByGarmentId[String(destOwnItemId)], '2026-12-10');
    assert.equal(mergedBasket.lastWashedByGarmentId[String(formerSharedId)], '2026-12-20');
    assert.equal(mergedBasket.lastWashedByGarmentId[String(ownerSharedId)], '2026-12-18');
    assert.equal(
      (await db.prepare('SELECT id FROM laundry_basket_items WHERE closet_owner = ?').all(sharedKey)).length,
      0
    );
    assert.equal(
      await db.prepare('SELECT closet_owner FROM closet_laundry_meta WHERE closet_owner = ?').get(sharedKey),
      undefined
    );

    const movedSub = (await db
      .prepare("SELECT closet_owner FROM authenticity_submissions WHERE submission_uid = 'auth_sub_move_1'")
      .get()) as { closet_owner: string };
    assert.equal(movedSub.closet_owner, owner.defaultCloset);
    assert.equal(
      await db
        .prepare("SELECT cache_key FROM daily_outfit_director_cache WHERE cache_key = 'dir_cache_shared_move_1'")
        .get(),
      undefined
    );

    // Re-invite former into owner's personal closet, accept, and leave again: nothing may be reclaimed.
    const rejoinInv = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ closetKey: owner.defaultCloset, mode: 'invite', channel: 'link' }),
    });
    assert.equal(rejoinInv.status, 201);
    const rejoinToken = String(((await rejoinInv.json()) as { inviteUrl: string }).inviteUrl).split('/invite/')[1];
    assert.equal(
      (
        await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(rejoinToken)}/accept`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${former.token}` },
        })
      ).status,
      200
    );
    const formerSecondLeave = await leaveCloset(former.token, owner.defaultCloset, true);
    assert.equal(formerSecondLeave.status, 200);
    assert.equal(formerSecondLeave.body.reclaimedCount, 0);

    const rowsAfterReleave = (await db
      .prepare('SELECT id, closet_owner, owner_user_id, ownership_scope FROM garments WHERE id IN (?, ?, ?)')
      .all(formerPersonalId, formerSharedId, ownerSharedId)) as Array<{
      id: number;
      closet_owner: string;
      owner_user_id: number;
      ownership_scope: string;
    }>;
    assert.equal(rowsAfterReleave.length, 3);
    for (const r of rowsAfterReleave) {
      assert.equal(r.closet_owner, owner.defaultCloset);
      assert.equal(Number(r.owner_user_id), owner.id);
      assert.equal(r.ownership_scope, 'personal');
    }
  });
});
