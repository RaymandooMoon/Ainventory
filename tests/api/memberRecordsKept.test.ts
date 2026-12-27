import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-member-records-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-member-records.db');
process.env.NODE_ENV = 'test';

const [
  { default: express },
  { createApiRouter },
  dbMod,
  { assignUserRole },
  { buildWishlistClosetKey, ensureUserPersonalAndWishlistClosets },
  { hashSessionToken },
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/rbac.js'),
  import('../../server/closetService.js'),
  import('../../server/sessionTokenStore.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}
type Row = Record<string, any>;

describe('Shared closets, savings and receipts keep what each member did', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let userSeq = 0;
  const db = dbMod.default;

  async function api(method: string, route: string, token: string, body?: unknown) {
    const res = await fetch(`${baseUrl}/api${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Row };
  }

  async function addMember(displayName: string): Promise<TestUser> {
    userSeq += 1;
    const username = `records_${userSeq}`;
    const nowIso = new Date().toISOString();
    const inserted = await db
      .prepare(
        `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, verified_at, ai_processing_consent_at)
         VALUES (?, ?, 'not-used-in-test', ?, 'member', ?, ?, ?)`
      )
      .run(username, `${username}@example.test`, displayName, `personal_${username}`, nowIso, nowIso);
    const id = Number(inserted.lastInsertRowid);
    await assignUserRole(db, id, 'member');
    await ensureUserPersonalAndWishlistClosets(
      db,
      await db.prepare('SELECT * FROM users WHERE id = ?').get(id)
    );
    const token = crypto.randomBytes(24).toString('hex');
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashSessionToken(token), id, new Date(Date.now() + 86_400_000).toISOString());
    return {
      id,
      token,
      defaultCloset: `personal_${username}`,
      wishlistClosetKey: buildWishlistClosetKey(id) as string,
    };
  }

  async function addGarment(user: TestUser, closet: string, name: string): Promise<number> {
    const res = await api('POST', '/garments', user.token, {
      closet_owner: closet,
      name,
      category: 'top',
      subcategory: 'knit',
    });
    assert.equal(res.status, 201);
    return Number(res.json.garment.id);
  }

  async function invite(host: TestUser, guest: TestUser, closetKey: string, mode = 'invite') {
    const inv = await api('POST', '/closets/invitations', host.token, { closetKey, mode, channel: 'link' });
    assert.equal(inv.status, 201);
    const inviteToken = String(inv.json.inviteUrl).split('/invite/')[1];
    const accepted = await api('POST', `/closets/invitations/${inviteToken}/accept`, guest.token, {});
    assert.equal(accepted.status, 200);
    return accepted.json;
  }

  const closetRow = async (key: string) =>
    (await db.prepare('SELECT id, closet_type FROM closets WHERE closet_key = ?').get(key)) as Row;
  const closetOf = async (garmentId: number) =>
    ((await db.prepare('SELECT closet_owner FROM garments WHERE id = ?').get(garmentId)) as Row)
      ?.closet_owner;

  async function addStarterRow(closet: string, ownerId: number | null, tag: string): Promise<number> {
    const res = await db
      .prepare(
        `INSERT INTO garments (closet_owner, owner_user_id, name, category, subcategory, color_name, color_hex, image_url, notes)
         VALUES (?, ?, ?, 'top', 'knit', '검정', '#111111', ?, '[starter_capsule] 기본 옷')`
      )
      .run(closet, ownerId, `기본 옷 ${tag}`, `/seed/other-${tag}.jpg`);
    return Number(res.lastInsertRowid);
  }
  const exists = async (id: number) =>
    Boolean(await db.prepare('SELECT id FROM garments WHERE id = ?').get(id));

  before(async () => {
    const app = express();
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    (dbMod as unknown as { closeAndFlushDatabase?: () => void }).closeAndFlushDatabase?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('starter items: clearing or changing style removes only the asking member own rows in a shared closet', async () => {
    const host = await addMember('Starter Host');
    const guest = await addMember('Starter Guest');
    const key = host.defaultCloset;
    await invite(host, guest, key);

    const mine = await addStarterRow(key, host.id, 'mine-a');
    const theirs = await addStarterRow(key, guest.id, 'theirs-a');
    const unowned = await addStarterRow(key, null, 'unowned-a');
    // The number on the clear button is what the button removes.
    const me = await api('GET', '/auth/me', host.token);
    assert.equal(me.json.user.starterCapsuleCount, 1);

    const changed = await api('POST', '/auth/onboarding/starter-capsule', host.token, {
      style: 'business_casual',
      gender: 'male',
    });
    assert.equal(changed.status, 201);
    assert.equal(changed.json.replacedCount, 1);
    assert.equal(await exists(mine), false);
    assert.equal(await exists(theirs), true);
    assert.equal(await exists(unowned), true);

    const cleared = await api('DELETE', '/auth/onboarding/starter-capsule', host.token);
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.removedCount, changed.json.insertedCount);
    assert.equal(await exists(theirs), true);
    assert.equal(await exists(unowned), true);
  });

  it('starter items: rows without an owner still go when nobody else is in the closet', async () => {
    const solo = await addMember('Starter Solo');
    const unowned = await addStarterRow(solo.defaultCloset, null, 'unowned-solo');
    const cleared = await api('DELETE', '/auth/onboarding/starter-capsule', solo.token);
    assert.equal(cleared.json.removedCount, 1);
    assert.equal(await exists(unowned), false);
  });

  it('savings leave out an item that was bought and then marked as skipped', async () => {
    const user = await addMember('Saver');
    const insert = db.prepare(
      `INSERT INTO shopping_checks (closet_owner, image_url, candidate_name, category, subcategory, color_name, color_hex, price, verdict, decision)
       VALUES (?, '', ?, 'top', 'knit', '검정', '#111111', ?, 'buy', 'undecided')`
    );
    const bought = Number((await insert.run(user.defaultCloset, '산 옷', 90000)).lastInsertRowid);
    const skipped = Number((await insert.run(user.defaultCloset, '안 산 옷', 40000)).lastInsertRowid);
    for (const [checkId, decision] of [
      [bought, 'bought'],
      [bought, 'passed'],
      [skipped, 'passed'],
    ]) {
      const res = await api('POST', '/shopping/decision', user.token, { checkId, decision });
      assert.equal(res.status, 200);
    }
    const stats = await api('GET', '/analytics', user.token);
    assert.equal(stats.status, 200);
    assert.equal(stats.json.savedMoney, 40000);
    assert.equal(stats.json.passedCount, 1);
  });

  it('account deletion turns a default closet with one member left back into a personal one', async () => {
    const host = await addMember('Left Host');
    const guest = await addMember('Left Guest');
    await invite(host, guest, host.defaultCloset);
    const dedicated = await api('POST', '/closets', host.token, { name: '함께 쓰는 옷장' });
    const dedicatedKey = String(dedicated.json.closet.closetKey);
    await invite(host, guest, dedicatedKey);
    assert.equal((await closetRow(host.defaultCloset)).closet_type, 'shared');

    const deleted = await api('DELETE', '/auth/account', guest.token, await deletionBody(baseUrl, guest.token));
    assert.equal(deleted.status, 200);
    assert.equal((await closetRow(host.defaultCloset)).closet_type, 'personal');
    assert.equal((await closetRow(dedicatedKey)).closet_type, 'shared');
  });

  it('account deletion keeps the closet shared while two members remain', async () => {
    const host = await addMember('Trio Host');
    const stays = await addMember('Trio Stays');
    const goes = await addMember('Trio Goes');
    await invite(host, stays, host.defaultCloset);
    await invite(host, goes, host.defaultCloset);
    const deleted = await api('DELETE', '/auth/account', goes.token, await deletionBody(baseUrl, goes.token));
    assert.equal(deleted.status, 200);
    assert.equal((await closetRow(host.defaultCloset)).closet_type, 'shared');
  });

  it('merge into a default closet that only still says shared makes a new shared closet', async () => {
    const host = await addMember('Merge Host');
    const guest = await addMember('Merge Guest');
    const hostGarment = await addGarment(host, host.defaultCloset, '호스트 니트');
    const guestGarment = await addGarment(guest, guest.defaultCloset, '게스트 니트');
    await db
      .prepare("UPDATE closets SET closet_type = 'shared' WHERE closet_key = ?")
      .run(host.defaultCloset);

    const merged = await invite(host, guest, host.defaultCloset, 'merge');
    const newKey = String(merged.closet.closetKey);
    assert.match(newKey, /^shared_/);
    assert.equal(await closetOf(hostGarment), newKey);
    assert.equal(await closetOf(guestGarment), newKey);
    const old = await closetRow(host.defaultCloset);
    assert.equal(old.closet_type, 'personal');
    const oldMembers = (await db
      .prepare('SELECT user_id FROM closet_members WHERE closet_id = ?')
      .all(old.id)) as Row[];
    assert.deepEqual(oldMembers.map((m) => Number(m.user_id)), [host.id]);
  });

  it('accepting a merge leaves the clothes of others in the accepting member shared closet', async () => {
    const host = await addMember('Merge Host C');
    const guest = await addMember('Merge Guest C');
    const third = await addMember('Merge Third C');
    await invite(guest, third, guest.defaultCloset);
    const own = await addStarterRow(guest.defaultCloset, guest.id, 'own-c');
    const others = await addStarterRow(guest.defaultCloset, third.id, 'third-c');

    const inv = await api('POST', '/closets/invitations', host.token, {
      closetKey: host.defaultCloset,
      mode: 'merge',
      channel: 'link',
    });
    const inviteToken = String(inv.json.inviteUrl).split('/invite/')[1];
    const preview = await api('GET', `/closets/invitations/${inviteToken}`, guest.token);
    assert.equal(preview.json.invitation.myPersonalItemCount, 1);
    const accepted = await api('POST', `/closets/invitations/${inviteToken}/accept`, guest.token, {});
    assert.equal(accepted.status, 200);
    assert.equal(accepted.json.mergedCount, 1);
    assert.equal(await closetOf(own), accepted.json.closet.closetKey);
    assert.equal(await closetOf(others), guest.defaultCloset);
  });

  it('merge still joins a living shared default closet and a dedicated shared closet with one member', async () => {
    const host = await addMember('Living Host');
    const first = await addMember('Living First');
    const second = await addMember('Living Second');
    await invite(host, first, host.defaultCloset);
    const living = await invite(host, second, host.defaultCloset, 'merge');
    assert.equal(living.closet.closetKey, host.defaultCloset);

    const owner = await addMember('Dedicated Owner');
    const joiner = await addMember('Dedicated Joiner');
    const dedicated = await api('POST', '/closets', owner.token, { name: '우리 집' });
    const key = String(dedicated.json.closet.closetKey);
    const joined = await invite(owner, joiner, key, 'merge');
    assert.equal(joined.closet.closetKey, key);
  });

  it('moving a wishlist item with a receipt that was not checked records it as not checked', async () => {
    const user = await addMember('Wisher');
    const wish = await addGarment(user, user.wishlistClosetKey, '위시 니트');
    const moved = await api('POST', `/garments/${wish}/promote-to-closet`, user.token, {
      targetClosetKey: user.defaultCloset,
      receipt_image_data: TINY_PNG_DATA_URL,
    });
    assert.equal(moved.status, 200);
    const garment = moved.json.garment;
    assert.equal(garment.closet_owner, user.defaultCloset);
    assert.equal(garment.receipt_meta.inspectionMode, 'magic_bytes_only');
    assert.ok(garment.receipt_image_url);
    assert.equal(garment.receipt_verified_at, null);
    assert.equal(garment.possession_verified_at, null);
    assert.equal(garment.ownership_proof_method, 'none');
    assert.equal(moved.json.receiptCheck, 'not_checked');
  });
});
