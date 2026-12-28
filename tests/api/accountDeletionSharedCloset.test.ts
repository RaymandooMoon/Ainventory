// UPM-ACCT-04 — API regression tests for shared-closet account deletion safety (H-03) and profile closet:write guard (H-04)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-acct-del-shared-'));
const isolatedDbPath = path.join(tmpDir, 'acct-del-shared.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

interface MemberCtx {
  id: number;
  token: string;
  defaultCloset: string;
}

describe('API: Shared Closet Account Deletion Safety (H-03) & Profile Wardrobe Mutation Guard (H-04)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';

  async function registerMember(email: string, displayName: string): Promise<MemberCtx> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const otpBody = (await otpRes.json()) as { devOtpCode?: string };
    const code = String(otpBody.devOtpCode || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; defaultCloset: string };
    };
    return {
      id: body.user.id,
      token: body.token,
      defaultCloset: body.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter({ outboxDir: isolatedOutboxDir }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(loginRes.status, 200);
    adminToken = String(((await loginRes.json()) as { token?: string }).token || '');
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('requires confirmation for the displayed member and completes deletion once', async () => {
    const member = await registerMember('confirm-member@example.com', 'Member');
    const other = await registerMember('confirm-other@example.com', 'Other');
    const requestDeletion = (expectedMemberId?: number) =>
      fetch(`${baseUrl}/api/auth/account`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
        body: JSON.stringify({ confirmPermanentDelete: true, expectedMemberId }),
      });
    const current = (token: string) =>
      fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });

    const mismatch = await requestDeletion(other.id);
    assert.equal(mismatch.status, 409);
    assert.equal((await mismatch.json()).code, 'ACCOUNT_CHANGED');
    assert.equal(mismatch.headers.get('set-cookie'), null);

    const legacy = await requestDeletion();
    assert.equal(legacy.status, 400);
    const legacyBody = await legacy.json();
    assert.equal(legacyBody.code, 'MEMBER_CONFIRMATION_REQUIRED');
    assert.match(legacyBody.error, /https:\/\/ainvtry\.com\/account\/delete/);
    assert.equal((await current(member.token)).status, 200);
    assert.equal((await current(other.token)).status, 200);

    const confirmed = await requestDeletion(member.id);
    assert.equal(confirmed.status, 200);
    assert.equal((await confirmed.json()).purged, true);
    assert.equal((await requestDeletion(member.id)).status, 401);
    assert.equal((await current(other.token)).status, 200);
  });

  it('checks the member before saving a profile or regenerating a wardrobe', async () => {
    const member = await registerMember('profile-check@example.com', 'Profile');
    const save = (expectedMemberId?: number, regenerateWardrobe = false) =>
      fetch(`${baseUrl}/api/auth/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
        body: JSON.stringify({ expectedMemberId, height_cm: 178, regenerateWardrobe }),
      });
    const profile = () =>
      dbMod.default.prepare('SELECT height_cm, handedness FROM users WHERE id = ?').get(member.id);
    const beforeSave = await profile();
    const config = await fetch(`${baseUrl}/api/profile/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ expectedMemberId: member.id + 1, handedness: 'left' }),
    });
    assert.equal(config.status, 409);
    assert.equal((await save(member.id + 1)).status, 409);
    assert.equal((await save(undefined, true)).status, 400);
    assert.deepEqual(await profile(), beforeSave);
    assert.equal((await save(member.id)).status, 200);
    assert.equal((await profile()).height_cm, 178);
  });

  it('preserves shared closet garments when a member sharing that closet deletes their account (H-03)', async () => {
    const owner = await registerMember('h03_owner@example.com', 'SharedOwner');
    const partner = await registerMember('h03_partner@example.com', 'SharedPartner');

    // Add a garment to owner's closet and link partner as a co-member whose default_closet points to it
    await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Shared Cashmere Coat', 'outer', 'coat', '블랙', '#111111', '/seed/st-01-black-oversized-bomber.webp', 'active')`
      )
      .run(owner.defaultCloset);

    const ownerClosetRow = await dbMod.default
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset);
    assert.ok(ownerClosetRow?.id);
    await dbMod.default
      .prepare(
        `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'member', 'SharedPartner')`
      )
      .run(ownerClosetRow.id, partner.id);
    await dbMod.default
      .prepare('UPDATE users SET default_closet = ? WHERE id = ?')
      .run(owner.defaultCloset, partner.id);

    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${partner.token}`,
      },
      body: JSON.stringify({ confirmPermanentDelete: true, expectedMemberId: partner.id }),
    });
    assert.equal(delRes.status, 200);

    // Partner user is deleted, but owner's shared garment MUST still exist!
    const remainingGarments = await dbMod.default
      .prepare('SELECT id, name FROM garments WHERE closet_owner = ?')
      .all(owner.defaultCloset);
    assert.equal(remainingGarments.length, 1);
    assert.equal(remainingGarments[0].name, 'Shared Cashmere Coat');
  });

  it('blocks wardrobe regeneration/starter import without closet:write and rejects string "false" coercion (H-04)', async () => {
    const member = await registerMember('h04_member@example.com', 'H04Member');
    await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Keep Me Tee', 'top', 'tshirt', '화이트', '#FFFFFF', '/seed/st-01-black-oversized-bomber.webp', 'active')`
      )
      .run(member.defaultCloset);

    // 1. String "false" MUST NOT trigger regeneration (garment remains untouched)
    const strFalseRes = await fetch(`${baseUrl}/api/auth/profile-setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        height_cm: 176,
        regenerate_wardrobe: 'false',
      }),
    });
    assert.equal(strFalseRes.status, 200);
    const afterStrFalse = await dbMod.default
      .prepare('SELECT name FROM garments WHERE closet_owner = ?')
      .all(member.defaultCloset);
    assert.equal(afterStrFalse.length, 1);
    assert.equal(afterStrFalse[0].name, 'Keep Me Tee');

    // 2. Deny closet:write on member (while keeping profile:write)
    const denyRes = await fetch(`${baseUrl}/api/admin/users/${member.id}/permissions`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ overrides: { 'closet:write': 'deny' } }),
    });
    assert.equal(denyRes.status, 200);

    // Normal profile update still succeeds (200)
    const normalProfileRes = await fetch(`${baseUrl}/api/auth/profile-setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ height_cm: 177 }),
    });
    assert.equal(normalProfileRes.status, 200);

    // Regenerate wardrobe MUST fail with 403 PERMISSION_DENIED
    const regenDenied = await fetch(`${baseUrl}/api/auth/profile-setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ height_cm: 177, regenerate_wardrobe: true, expectedMemberId: member.id }),
    });
    assert.equal(regenDenied.status, 403);
    const regenBody = (await regenDenied.json()) as { code?: string; requiredPermission?: string };
    assert.equal(regenBody.code, 'PERMISSION_DENIED');
    assert.equal(regenBody.requiredPermission, 'closet:write');

    // Closet setup with import_starter: true MUST fail with 403 PERMISSION_DENIED
    const starterDenied = await fetch(`${baseUrl}/api/auth/closet-setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ closetName: '새 옷장', import_starter: true }),
    });
    assert.equal(starterDenied.status, 403);
    const starterBody = (await starterDenied.json()) as {
      code?: string;
      requiredPermission?: string;
    };
    assert.equal(starterBody.code, 'PERMISSION_DENIED');
    assert.equal(starterBody.requiredPermission, 'closet:write');
  });

  it('makes a wardrobe again only in a closet used by the asking member alone', async () => {
    const host = await registerMember('dedicated_host@example.com', 'DedicatedHost');
    const guest = await registerMember('dedicated_guest@example.com', 'DedicatedGuest');
    const closetRow = await dbMod.default
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(host.defaultCloset);
    const addGarment = (name: string, ownerId: number) =>
      dbMod.default
        .prepare(
          `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status, owner_user_id)
           VALUES (?, ?, 'top', 'tshirt', '화이트', '#FFFFFF', '/seed/st-01-black-oversized-bomber.webp', 'active', ?)`
        )
        .run(host.defaultCloset, name, ownerId);
    const garmentNames = async () =>
      (
        await dbMod.default
          .prepare('SELECT name FROM garments WHERE closet_owner = ? ORDER BY id')
          .all(host.defaultCloset)
      ).map((row: { name: string }) => row.name);
    const setup = async ({ id, token }: MemberCtx, height: number) =>
      fetch(`${baseUrl}/api/auth/profile-setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ height_cm: height, regenerate_wardrobe: true, expectedMemberId: id }),
      });
    const heightOf = async (id: number) =>
      Number(
        (await dbMod.default.prepare('SELECT height_cm FROM users WHERE id = ?').get(id))?.height_cm
      );

    await addGarment('Host Tee', host.id);
    await addGarment('Guest Tee', guest.id);
    await dbMod.default
      .prepare("INSERT INTO closet_members (closet_id, user_id, role, display_label) VALUES (?, ?, 'member', 'Guest')")
      .run(closetRow.id, guest.id);
    await dbMod.default.prepare("UPDATE closets SET closet_type = 'shared' WHERE id = ?").run(closetRow.id);
    const heightBefore = await heightOf(host.id);

    const whileShared = await setup(host, 191);
    assert.equal(whileShared.status, 409);
    assert.equal(((await whileShared.json()) as { code?: string }).code, 'CLOSET_NOT_DEDICATED');
    assert.deepEqual(await garmentNames(), ['Host Tee', 'Guest Tee']);
    assert.equal(await heightOf(host.id), heightBefore);

    // The guest is gone and the closet is personal again, but a garment of the guest stayed.
    await dbMod.default
      .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
      .run(closetRow.id, guest.id);
    await dbMod.default.prepare("UPDATE closets SET closet_type = 'personal' WHERE id = ?").run(closetRow.id);
    assert.equal((await setup(host, 191)).status, 409);
    assert.deepEqual(await garmentNames(), ['Host Tee', 'Guest Tee']);

    await dbMod.default
      .prepare('DELETE FROM garments WHERE closet_owner = ? AND owner_user_id = ?')
      .run(host.defaultCloset, guest.id);
    assert.equal((await setup(host, 191)).status, 200);
    assert.equal((await garmentNames()).includes('Host Tee'), false);
    assert.equal(await heightOf(host.id), 191);
  });

  it('prevents a new signup with the same email local part from reclaiming a retained shared closet after creator deletion (P1)', async () => {
    const creator = await registerMember('reclaim_owner@origin.example', 'OriginalOwner');
    const partner = await registerMember('reclaim_partner@origin.example', 'SurvivingPartner');
    const sharedKey = creator.defaultCloset;

    await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Partner Protected Trench', 'outer', 'coat', '베이지', '#C8B89A', '/seed/st-01-black-oversized-bomber.webp', 'active')`
      )
      .run(sharedKey);

    const closetRow = await dbMod.default
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(sharedKey);
    assert.ok(closetRow?.id);
    await dbMod.default
      .prepare(
        `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'member', 'SurvivingPartner')`
      )
      .run(closetRow.id, partner.id);

    // Creator deletes account -> shared closet & garment are preserved, created_by_user_id becomes NULL
    const creatorDel = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creator.token}`,
      },
      body: JSON.stringify({ confirmPermanentDelete: true, expectedMemberId: creator.id }),
    });
    assert.equal(creatorDel.status, 200);

    // New unrelated user registers with same local-part email on another domain
    const attacker = await registerMember('reclaim_owner@attacker.example', 'Attacker');
    assert.notEqual(
      attacker.defaultCloset,
      sharedKey,
      'New signup MUST NOT reuse a retained shared closet key'
    );

    // Attacker MUST be denied reading the surviving shared closet (403)
    const snoopRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(sharedKey)}`,
      { headers: { Authorization: `Bearer ${attacker.token}` } }
    );
    assert.equal(snoopRes.status, 403);

    // Surviving partner MUST still be able to read the protected garment (200)
    const partnerRead = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(sharedKey)}`,
      { headers: { Authorization: `Bearer ${partner.token}` } }
    );
    assert.equal(partnerRead.status, 200);
    const partnerBody = (await partnerRead.json()) as { garments?: Array<{ name?: string }> };
    assert.ok(partnerBody.garments?.some((g) => g.name === 'Partner Protected Trench'));
  });
});

