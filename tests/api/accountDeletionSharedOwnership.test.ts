// API tests for shared-closet ownership transfer and purge on account deletion.
import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-acct-del-ownership-'));
const isolatedDbPath = path.join(tmpDir, 'acct-del-ownership.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  { assignUserRole },
  { ensureUserPersonalAndWishlistClosets },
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

interface MemberCtx {
  id: number;
  token: string;
  defaultCloset: string;
}

describe('API: Shared Closet Ownership Transfer & Purge on Account Deletion', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let unrelatedOwner: MemberCtx;
  let unrelatedMember: MemberCtx;
  let unrelatedSharedKey = '';
  const ownerlessSharedKey = 'shared_ownerless_legacy';

  async function registerMember(email: string, displayName: string): Promise<MemberCtx> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    assert.equal(otpRes.status, 200);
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

  async function seedMember(username: string, email: string, displayName: string): Promise<MemberCtx> {
    const cleanUsername = username.toLowerCase();
    const closetKey = `closet_${cleanUsername}`;
    const nowIso = new Date().toISOString();
    const vHash = dbMod.computeVerificationHash(cleanUsername, email, nowIso);
    const inserted = await dbMod.default
      .prepare(
        `INSERT INTO users (
           username, email, password_hash, display_name, role, default_closet,
           closet_name, verification_token, verification_code, verified_at, verification_hash,
           gender, profile_completed, auth_provider, verify_last_sent_at, verify_send_count, verify_fail_count
         ) VALUES (?, ?, ?, ?, 'member', ?, ?, NULL, NULL, ?, ?, 'male', 1, 'email', ?, 1, 0)`
      )
      .run(
        cleanUsername,
        email.toLowerCase(),
        dbMod.hashPassword('Password123!'),
        displayName,
        closetKey,
        `${displayName}의 옷장`,
        nowIso,
        vHash,
        nowIso
      );
    const userId = Number(inserted.lastInsertRowid);
    assert.ok(userId > 0);
    await assignUserRole(dbMod.default, userId, 'member');
    const userRow = await dbMod.default.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    await ensureUserPersonalAndWishlistClosets(dbMod.default, userRow);
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await dbMod.default
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashSessionToken(rawToken), userId, expiresAt);
    return {
      id: userId,
      token: rawToken,
      defaultCloset: closetKey,
    };
  }

  async function createSharedClosetViaApi(ownerToken: string, name: string) {
    const res = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ name }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      closet: { id: number; closetKey: string; closetType: string };
    };
    return body.closet;
  }

  async function inviteAndAccept(inviterToken: string, closetKey: string, acceptorToken: string) {
    const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${inviterToken}`,
      },
      body: JSON.stringify({ closetKey, mode: 'invite', channel: 'link' }),
    });
    assert.equal(invRes.status, 201);
    const invBody = (await invRes.json()) as { inviteUrl: string };
    const token = decodeURIComponent(invBody.inviteUrl.split('/invite/')[1] || '');
    assert.ok(token.length > 10);

    const acceptRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${acceptorToken}`,
        },
      }
    );
    assert.equal(acceptRes.status, 200);
  }

  async function createGarmentViaApi(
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
        color_name: '블랙',
        color_hex: '#111111',
        image_url: '/seed/st-01-black-oversized-bomber.webp',
        ...extra,
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      garment: { id: number; image_url: string; name: string };
    };
    return body.garment;
  }

  async function deleteAccountViaApi(token: string, body?: Awaited<ReturnType<typeof deletionBody>>) {
    const res = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body ?? await deletionBody(baseUrl, token)),
    });
    assert.equal(res.status, 200);
    return (await res.json()) as { ok: boolean; deletedCloset: string | null };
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

    // Keep API registrations at 6 total across the file (2 here + 3 in test 1 + 1 in test 3).
    unrelatedOwner = await registerMember('unrelated_owner@example.com', 'UnrelatedOwner');
    unrelatedMember = await registerMember('unrelated_member@example.com', 'UnrelatedMember');
    const unrelatedCloset = await createSharedClosetViaApi(unrelatedOwner.token, 'Unrelated Shared');
    unrelatedSharedKey = unrelatedCloset.closetKey;
    await inviteAndAccept(unrelatedOwner.token, unrelatedSharedKey, unrelatedMember.token);
    await createGarmentViaApi(unrelatedOwner.token, unrelatedSharedKey, 'Unrelated Jacket');

    await dbMod.default
      .prepare(
        `INSERT INTO closets (closet_key, closet_type, name, created_by_user_id)
         VALUES (?, 'shared', 'Legacy Ownerless Shared', NULL)`
      )
      .run(ownerlessSharedKey);
    await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Legacy Ownerless Coat', 'outer', 'coat', '그레이', '#666666', '/seed/st-01-black-oversized-bomber.webp', 'active')`
      )
      .run(ownerlessSharedKey);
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

  it('transfers ownership to the earliest remaining member when the owner deletes their account with two members left', async () => {
    const owner = await registerMember('t1_owner@example.com', 'T1Owner');
    const firstMember = await registerMember('t1_first@example.com', 'T1First');
    const secondMember = await registerMember('t1_second@example.com', 'T1Second');

    const closet = await createSharedClosetViaApi(owner.token, 'Three Member Shared');
    const sharedKey = closet.closetKey;
    await inviteAndAccept(owner.token, sharedKey, firstMember.token);
    await inviteAndAccept(owner.token, sharedKey, secondMember.token);

    const garment = await createGarmentViaApi(owner.token, sharedKey, 'Shared Trench');
    const outfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        title: 'Owner Transfer Outfit',
        item_ids: [garment.id],
      }),
    });
    assert.equal(outfitRes.status, 201);

    const calRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        worn_date: '2026-12-20',
        item_ids: [garment.id],
        note: 'Shared wear log',
      }),
    });
    assert.equal(calRes.status, 201);

    await deleteAccountViaApi(owner.token);

    const closetRow = await dbMod.default
      .prepare('SELECT id, closet_type FROM closets WHERE closet_key = ?')
      .get(sharedKey);
    assert.ok(closetRow);
    assert.equal(closetRow.closet_type, 'shared');

    const garments = (await dbMod.default
      .prepare('SELECT name FROM garments WHERE closet_owner = ?')
      .all(sharedKey)) as Array<{ name: string }>;
    const outfits = (await dbMod.default
      .prepare('SELECT title FROM outfits WHERE closet_owner = ?')
      .all(sharedKey)) as Array<{ title: string }>;
    const wearLogs = (await dbMod.default
      .prepare('SELECT worn_date FROM wear_logs WHERE closet_owner = ?')
      .all(sharedKey)) as Array<{ worn_date: string }>;
    assert.deepEqual(garments, []);
    assert.deepEqual(outfits.map((o: { title: string }) => o.title), ['Owner Transfer Outfit']);
    assert.deepEqual(wearLogs.map((w: { worn_date: string }) => w.worn_date), ['2026-12-20']);

    const members = (await dbMod.default
      .prepare('SELECT user_id, role FROM closet_members WHERE closet_id = ? ORDER BY user_id ASC')
      .all(closetRow.id)) as Array<{ user_id: number; role: string }>;
    assert.equal(members.length, 2);
    const owners = members.filter((m: { role: string }) => m.role === 'owner');
    assert.equal(owners.length, 1);
    assert.equal(Number(owners[0].user_id), firstMember.id);

    const removeRes = await fetch(
      `${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/members/${secondMember.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${firstMember.token}` },
      }
    );
    assert.equal(removeRes.status, 200);
    const afterRemove = (await dbMod.default
      .prepare('SELECT user_id, role FROM closet_members WHERE closet_id = ?')
      .all(closetRow.id)) as Array<{ user_id: number; role: string }>;
    assert.equal(afterRemove.length, 1);
    assert.equal(Number(afterRemove[0].user_id), firstMember.id);
  });

  it('keeps owner and shared closet data intact when a non-owner deletes their account', async () => {
    const owner = await seedMember('t2_owner', 't2_owner@example.com', 'T2Owner');
    const member = await seedMember('t2_member', 't2_member@example.com', 'T2Member');

    const closet = await createSharedClosetViaApi(owner.token, 'Two Member Shared');
    const sharedKey = closet.closetKey;
    await inviteAndAccept(owner.token, sharedKey, member.token);

    const garment = await createGarmentViaApi(owner.token, sharedKey, 'Owner Stay Blazer');
    const outfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        title: 'Owner Stay Outfit',
        item_ids: [garment.id],
      }),
    });
    assert.equal(outfitRes.status, 201);

    const calRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        worn_date: '2026-12-21',
        item_ids: [garment.id],
      }),
    });
    assert.equal(calRes.status, 201);

    await deleteAccountViaApi(member.token);

    const closetRow = await dbMod.default
      .prepare('SELECT id, closet_type FROM closets WHERE closet_key = ?')
      .get(sharedKey);
    assert.ok(closetRow);
    assert.equal(closetRow.closet_type, 'shared');

    const members = (await dbMod.default
      .prepare('SELECT user_id, role FROM closet_members WHERE closet_id = ?')
      .all(closetRow.id)) as Array<{ user_id: number; role: string }>;
    assert.equal(members.length, 1);
    assert.equal(Number(members[0].user_id), owner.id);
    assert.equal(members[0].role, 'owner');

    const garmentCount = await dbMod.default
      .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
      .get(sharedKey);
    const outfitCount = await dbMod.default
      .prepare('SELECT COUNT(*) AS cnt FROM outfits WHERE closet_owner = ?')
      .get(sharedKey);
    const wearLogCount = await dbMod.default
      .prepare('SELECT COUNT(*) AS cnt FROM wear_logs WHERE closet_owner = ?')
      .get(sharedKey);
    assert.equal(Number(garmentCount?.cnt || 0), 1);
    assert.equal(Number(outfitCount?.cnt || 0), 1);
    assert.equal(Number(wearLogCount?.cnt || 0), 1);
  });

  it('purges shared closet rows, invitations, and queues upload deletion when the last member deletes their account', async () => {
    const lastMember = await registerMember('t3_last@example.com', 'T3Last');
    const closet = await createSharedClosetViaApi(lastMember.token, 'Emptied Shared');
    const sharedKey = closet.closetKey;

    const garment = await createGarmentViaApi(lastMember.token, sharedKey, 'Last Member Coat', {
      image_url: undefined,
      image_data: TINY_PNG_DATA_URL,
    });
    assert.ok(garment.image_url.startsWith('/uploads/'));
    const uploadedFilename = path.basename(garment.image_url);

    const outfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lastMember.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        title: 'Emptied Outfit',
        item_ids: [garment.id],
      }),
    });
    assert.equal(outfitRes.status, 201);

    const calRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lastMember.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        worn_date: '2026-12-20',
        item_ids: [garment.id],
      }),
    });
    assert.equal(calRes.status, 201);

    const packingRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lastMember.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        title: 'Emptied Packing',
        destination: '부산',
        start_date: '2026-12-27',
        end_date: '2026-12-29',
        climate: 'cold',
        items: [{ garment_id: garment.id, name: 'Last Member Coat', qty: 1, packed: false }],
      }),
    });
    assert.equal(packingRes.status, 201);

    const lifeRes = await fetch(`${baseUrl}/api/garments/${garment.id}/life`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lastMember.token}`,
      },
      body: JSON.stringify({
        kind: 'wash',
        eventDate: '2026-12-20',
        method: 'dry_clean',
      }),
    });
    assert.equal(lifeRes.status, 201);

    const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lastMember.token}`,
      },
      body: JSON.stringify({ closetKey: sharedKey, mode: 'invite', channel: 'link' }),
    });
    assert.equal(invRes.status, 201);

    // Also attach an invitation from another inviter to confirm closet-scoped cleanup.
    await dbMod.default
      .prepare(
        `INSERT INTO closet_invitations (token_hash, closet_id, inviter_user_id, mode, channel, status, expires_at)
         VALUES (?, ?, ?, 'invite', 'link', 'pending', ?)`
      )
      .run(
        't3_other_inviter_token_hash',
        closet.id,
        unrelatedOwner.id,
        new Date(Date.now() + 86_400_000).toISOString()
      );

    // Simulate a transient storage failure so the queued key stays observable in pending_storage_deletions.
    const origDeleteUpload = dbMod.storage.deleteUpload;
    const deleteUploadCalls: string[] = [];
    dbMod.storage.deleteUpload = async (filename: string) => {
      deleteUploadCalls.push(filename);
      if (filename === uploadedFilename) {
        throw new Error('simulated transient storage error');
      }
      return origDeleteUpload.call(dbMod.storage, filename);
    };

    try {
      await deleteAccountViaApi(lastMember.token);

      for (const table of ['garments', 'outfits', 'wear_logs', 'packing_lists', 'garment_life_events']) {
        const row = await dbMod.default
          .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE closet_owner = ?`)
          .get(sharedKey);
        assert.equal(Number(row?.cnt || 0), 0, `${table} should be empty for ${sharedKey}`);
      }
      const lifeByGarment = await dbMod.default
        .prepare('SELECT COUNT(*) AS cnt FROM garment_life_events WHERE garment_id = ?')
        .get(garment.id);
      assert.equal(Number(lifeByGarment?.cnt || 0), 0);

      const invCount = await dbMod.default
        .prepare('SELECT COUNT(*) AS cnt FROM closet_invitations WHERE closet_id = ?')
        .get(closet.id);
      assert.equal(Number(invCount?.cnt || 0), 0);

      const memberCount = await dbMod.default
        .prepare('SELECT COUNT(*) AS cnt FROM closet_members WHERE closet_id = ?')
        .get(closet.id);
      assert.equal(Number(memberCount?.cnt || 0), 0);

      const closetRow = await dbMod.default
        .prepare('SELECT id FROM closets WHERE closet_key = ?')
        .get(sharedKey);
      assert.equal(closetRow, undefined);

      assert.ok(deleteUploadCalls.includes(uploadedFilename));
      const pendingRow = await dbMod.default
        .prepare('SELECT storage_key, attempts FROM pending_storage_deletions WHERE storage_key = ?')
        .get(`uploads/${uploadedFilename}`);
      assert.ok(pendingRow);
      assert.equal(pendingRow.storage_key, `uploads/${uploadedFilename}`);
      assert.ok(Number(pendingRow.attempts) >= 1);
    } finally {
      dbMod.storage.deleteUpload = origDeleteUpload;
      await origDeleteUpload.call(dbMod.storage, uploadedFilename);
      await dbMod.default
        .prepare('DELETE FROM pending_storage_deletions WHERE storage_key = ?')
        .run(`uploads/${uploadedFilename}`);
    }
  });

  it('leaves unrelated shared closets and pre-existing ownerless shared closets untouched', async () => {
    const unrelatedRow = await dbMod.default
      .prepare('SELECT id, closet_type FROM closets WHERE closet_key = ?')
      .get(unrelatedSharedKey);
    assert.ok(unrelatedRow);
    assert.equal(unrelatedRow.closet_type, 'shared');
    const unrelatedMembers = (await dbMod.default
      .prepare('SELECT user_id, role FROM closet_members WHERE closet_id = ? ORDER BY user_id ASC')
      .all(unrelatedRow.id)) as Array<{ user_id: number; role: string }>;
    assert.equal(unrelatedMembers.length, 2);
    assert.equal(Number(unrelatedMembers[0].user_id), unrelatedOwner.id);
    assert.equal(unrelatedMembers[0].role, 'owner');
    assert.equal(Number(unrelatedMembers[1].user_id), unrelatedMember.id);
    const unrelatedGarments = (await dbMod.default
      .prepare('SELECT name FROM garments WHERE closet_owner = ?')
      .all(unrelatedSharedKey)) as Array<{ name: string }>;
    assert.deepEqual(unrelatedGarments.map((g: { name: string }) => g.name), ['Unrelated Jacket']);

    const ownerlessRow = await dbMod.default
      .prepare('SELECT id, closet_type FROM closets WHERE closet_key = ?')
      .get(ownerlessSharedKey);
    assert.ok(ownerlessRow);
    assert.equal(ownerlessRow.closet_type, 'shared');
    const ownerlessMembers = await dbMod.default
      .prepare('SELECT COUNT(*) AS cnt FROM closet_members WHERE closet_id = ?')
      .get(ownerlessRow.id);
    assert.equal(Number(ownerlessMembers?.cnt || 0), 0);
    const ownerlessGarments = (await dbMod.default
      .prepare('SELECT name FROM garments WHERE closet_owner = ?')
      .all(ownerlessSharedKey)) as Array<{ name: string }>;
    assert.deepEqual(ownerlessGarments.map((g: { name: string }) => g.name), ['Legacy Ownerless Coat']);
  });

  it('keeps a shared closet when its key is another user default_closet even with no members left', async () => {
    const lastMember = await seedMember('t5_last', 't5_last@example.com', 'T5Last');
    const closet = await createSharedClosetViaApi(lastMember.token, 'Protected Default Shared');
    const sharedKey = closet.closetKey;
    await createGarmentViaApi(lastMember.token, sharedKey, 'Protected Default Coat');

    const nowIso = new Date().toISOString();
    await dbMod.default
      .prepare(
        `INSERT INTO users (
           username, email, password_hash, display_name, role, default_closet,
           closet_name, verified_at, verification_hash
         ) VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?)`
      )
      .run(
        't5_default_holder',
        't5_default_holder@example.com',
        dbMod.hashPassword('Password123!'),
        'DefaultHolder',
        sharedKey,
        'Holder Closet',
        nowIso,
        dbMod.computeVerificationHash('t5_default_holder', 't5_default_holder@example.com', nowIso)
      );

    await deleteAccountViaApi(lastMember.token);

    const closetRow = await dbMod.default
      .prepare('SELECT id, closet_type FROM closets WHERE closet_key = ?')
      .get(sharedKey);
    assert.ok(closetRow);
    assert.equal(closetRow.closet_type, 'shared');

    const memberCount = await dbMod.default
      .prepare('SELECT COUNT(*) AS cnt FROM closet_members WHERE closet_id = ?')
      .get(closetRow.id);
    assert.equal(Number(memberCount?.cnt || 0), 0);

    const garments = (await dbMod.default
      .prepare('SELECT name FROM garments WHERE closet_owner = ?')
      .all(sharedKey)) as Array<{ name: string }>;
    assert.deepEqual(garments, []);
  });

  it('locks closets then users before dedicated check and deletes on postgres, and aborts with 409 ACCOUNT_BUSY when a new shared closet appears', async () => {
    const owner = await seedMember('t6_owner', 't6_owner@example.com', 'T6Owner');
    const member = await seedMember('t6_member', 't6_member@example.com', 'T6Member');
    const closet = await createSharedClosetViaApi(owner.token, 'PG Lock Order Shared');
    const sharedKey = closet.closetKey;
    await inviteAndAccept(owner.token, sharedKey, member.token);
    await createGarmentViaApi(owner.token, sharedKey, 'Lock Guard Coat');

    const confirmed = await deletionBody(baseUrl, owner.token);
    const origDialect = dbMod.default.dialect;
    const origPrepare = dbMod.default.prepare;
    const seenSql: string[] = [];
    let simulateExtraSharedCloset = true;

    const stripRowLocks = (sql: string) =>
      sql.replace(/\s+FOR\s+UPDATE(?:\s+OF\s+[a-zA-Z_][a-zA-Z0-9_]*)?/gi, '');

    dbMod.default.dialect = 'postgres';
    dbMod.default.prepare = (sql: string) => {
      seenSql.push(sql);
      const stmt = origPrepare.call(dbMod.default, stripRowLocks(sql));
      if (
        simulateExtraSharedCloset &&
        sql.includes('JOIN closet_members cm ON cm.closet_id = c.id') &&
        sql.includes("c.closet_type = 'shared'")
      ) {
        return {
          ...stmt,
          all: async () => [{ id: 999999 }],
        };
      }
      return stmt;
    };

    try {
      const busyRes = await fetch(`${baseUrl}/api/auth/account`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.token}`,
        },
        body: JSON.stringify(confirmed),
      });
      assert.equal(busyRes.status, 409);
      const busyBody = (await busyRes.json()) as { code?: string; error?: string };
      assert.equal(busyBody.code, 'ACCOUNT_BUSY');
      assert.equal(busyBody.error, '계정 정보가 바뀌고 있어요. 잠시 후 다시 시도해 주세요.');

      const ownerStillExists = await origPrepare
        .call(dbMod.default, 'SELECT id FROM users WHERE id = ?')
        .get(owner.id);
      const garmentStillExists = await origPrepare
        .call(dbMod.default, 'SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
        .get(sharedKey);
      assert.ok(ownerStillExists);
      assert.equal(Number(garmentStillExists?.cnt || 0), 1);

      seenSql.length = 0;
      simulateExtraSharedCloset = false;
      await deleteAccountViaApi(owner.token, confirmed);

      const lockClosetsIdx = seenSql.findIndex(
        (s: string) =>
          s.includes('FROM closets') &&
          s.includes('ORDER BY id ASC FOR UPDATE') &&
          s.includes('closet_key = ?')
      );
      const lockUserIdx = seenSql.findIndex((s: string) =>
        s.includes('SELECT id, default_closet, email FROM users WHERE id = ? FOR UPDATE')
      );
      const recheckIdx = seenSql.findIndex(
        (s: string) =>
          s.includes('JOIN closet_members cm ON cm.closet_id = c.id') &&
          s.includes("c.closet_type = 'shared'")
      );
      const dedicatedIdx = seenSql.findIndex((s: string) =>
        s.includes('SELECT id, closet_type, created_by_user_id FROM closets WHERE closet_key = ?')
      );
      const lockMemberIdx = seenSql.findIndex(
        (s: string) => s.includes('SELECT cm.user_id') && s.includes('FOR UPDATE OF cm')
      );
      const lockGarmentIdx = seenSql.findIndex(
        (s: string) => s.includes('FROM garments g') && s.includes('FOR UPDATE OF g')
      );
      const firstDeleteIdx = seenSql.findIndex((s: string) => /^\s*DELETE\s+FROM\b/i.test(s));

      assert.ok(lockClosetsIdx >= 0, 'Expected single ascending closets FOR UPDATE query');
      assert.ok(lockUserIdx > lockClosetsIdx, 'Expected users FOR UPDATE after closets lock');
      assert.ok(recheckIdx > lockUserIdx, 'Expected shared-closet recheck after users lock');
      assert.ok(dedicatedIdx > recheckIdx, 'Expected dedicated check after recheck');
      assert.ok(lockMemberIdx > dedicatedIdx, 'Expected member lock after dedicated check');
      assert.ok(lockGarmentIdx > lockMemberIdx, 'Expected the locked recount after member locks');
      assert.ok(firstDeleteIdx > lockGarmentIdx, 'Expected all DELETEs after the locked recount');
    } finally {
      dbMod.default.dialect = origDialect;
      dbMod.default.prepare = origPrepare;
    }
  });

  it('preserves the closet and outfit for the successor but removes the departing member’s garment', async () => {
    const userA = await seedMember('t7_owner_a', 't7_owner_a@example.com', 'UserA');
    const userB = await seedMember('t7_member_b', 't7_member_b@example.com', 'UserB');
    const ownClosetKey = userA.defaultCloset;

    const garment = await createGarmentViaApi(userA.token, ownClosetKey, 'User A Own Coat');
    const outfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        closet_owner: ownClosetKey,
        title: 'User A Own Outfit',
        item_ids: [garment.id],
      }),
    });
    assert.equal(outfitRes.status, 201);

    await inviteAndAccept(userA.token, ownClosetKey, userB.token);
    const delBody = await deleteAccountViaApi(userA.token);
    assert.equal(delBody.deletedCloset, null);

    const closetRow = await dbMod.default
      .prepare('SELECT id, closet_type FROM closets WHERE closet_key = ?')
      .get(ownClosetKey);
    assert.ok(closetRow);
    assert.equal(closetRow.closet_type, 'shared');

    const members = (await dbMod.default
      .prepare('SELECT user_id, role FROM closet_members WHERE closet_id = ?')
      .all(closetRow.id)) as Array<{ user_id: number; role: string }>;
    assert.equal(members.length, 1);
    assert.equal(Number(members[0].user_id), userB.id);
    assert.equal(members[0].role, 'owner');

    const garmentsRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(ownClosetKey)}`,
      { headers: { Authorization: `Bearer ${userB.token}` } }
    );
    assert.equal(garmentsRes.status, 200);
    const garmentsBody = (await garmentsRes.json()) as {
      garments?: Array<{ name?: string }>;
    };
    assert.deepEqual(garmentsBody.garments, []);

    const outfitsRes = await fetch(
      `${baseUrl}/api/outfits?closet=${encodeURIComponent(ownClosetKey)}`,
      { headers: { Authorization: `Bearer ${userB.token}` } }
    );
    assert.equal(outfitsRes.status, 200);
    const outfitsBody = (await outfitsRes.json()) as {
      outfits?: Array<{ title?: string; item_ids: number[] }>;
    };
    assert.deepEqual(outfitsBody.outfits?.[0].item_ids, []);
    assert.deepEqual(
      (outfitsBody.outfits || []).map((o: { title?: string }) => o.title),
      ['User A Own Outfit']
    );
  });

  it('retries account deletion when the first transaction fails with 40P01 and succeeds on the second try', async () => {
    const owner = await seedMember('t8_owner', 't8_owner@example.com', 'T8Owner');
    const member = await seedMember('t8_member', 't8_member@example.com', 'T8Member');
    const closet = await createSharedClosetViaApi(owner.token, 'Retry 40P01 Shared');
    const sharedKey = closet.closetKey;
    await inviteAndAccept(owner.token, sharedKey, member.token);

    const confirmed = await deletionBody(baseUrl, owner.token);
    const origTransaction = dbMod.default.transaction;
    let outerTxCalls = 0;
    let depth = 0;
    dbMod.default.transaction = async (fn: (conn: unknown) => Promise<unknown>) => {
      if (depth === 0) {
        outerTxCalls += 1;
        if (outerTxCalls === 1) {
          throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
        }
      }
      depth += 1;
      try {
        return await origTransaction.call(dbMod.default, fn);
      } finally {
        depth -= 1;
      }
    };

    try {
      await deleteAccountViaApi(owner.token, confirmed);
      assert.equal(outerTxCalls, 2);

      const deletedOwner = await dbMod.default
        .prepare('SELECT id FROM users WHERE id = ?')
        .get(owner.id);
      assert.equal(deletedOwner, undefined);

      const members = (await dbMod.default
        .prepare('SELECT user_id, role FROM closet_members WHERE closet_id = ?')
        .all(closet.id)) as Array<{ user_id: number; role: string }>;
      assert.equal(members.length, 1);
      assert.equal(Number(members[0].user_id), member.id);
      assert.equal(members[0].role, 'owner');
    } finally {
      dbMod.default.transaction = origTransaction;
    }
  });

  it('retries account deletion after two ACCOUNT_BUSY conflicts and succeeds on the third try', async () => {
    const owner = await seedMember('t9_owner', 't9_owner@example.com', 'T9Owner');
    const member = await seedMember('t9_member', 't9_member@example.com', 'T9Member');
    const closet = await createSharedClosetViaApi(owner.token, 'Busy Twice Shared');
    const sharedKey = closet.closetKey;
    await inviteAndAccept(owner.token, sharedKey, member.token);

    const confirmed = await deletionBody(baseUrl, owner.token);
    const origDialect = dbMod.default.dialect;
    const origPrepare = dbMod.default.prepare;
    const stripRowLocks = (sql: string) =>
      sql.replace(/\s+FOR\s+UPDATE(?:\s+OF\s+[a-zA-Z_][a-zA-Z0-9_]*)?/gi, '');
    let busyCount = 0;

    dbMod.default.dialect = 'postgres';
    dbMod.default.prepare = (sql: string) => {
      const stmt = origPrepare.call(dbMod.default, stripRowLocks(sql));
      if (
        sql.includes('JOIN closet_members cm ON cm.closet_id = c.id') &&
        sql.includes("c.closet_type = 'shared'")
      ) {
        return {
          ...stmt,
          all: async (...args: unknown[]) => {
            if (busyCount < 2) {
              busyCount += 1;
              return [{ id: 999999 }];
            }
            return stmt.all(...args);
          },
        };
      }
      return stmt;
    };

    try {
      await deleteAccountViaApi(owner.token, confirmed);
      assert.equal(busyCount, 2);

      const deletedOwner = await origPrepare
        .call(dbMod.default, 'SELECT id FROM users WHERE id = ?')
        .get(owner.id);
      assert.equal(deletedOwner, undefined);

      const members = (await origPrepare
        .call(dbMod.default, 'SELECT user_id, role FROM closet_members WHERE closet_id = ?')
        .all(closet.id)) as Array<{ user_id: number; role: string }>;
      assert.equal(members.length, 1);
      assert.equal(Number(members[0].user_id), member.id);
      assert.equal(members[0].role, 'owner');
    } finally {
      dbMod.default.dialect = origDialect;
      dbMod.default.prepare = origPrepare;
    }
  });

  it('returns 409 ACCOUNT_BUSY and deletes nothing after three busy attempts', async () => {
    const owner = await seedMember('t10_owner', 't10_owner@example.com', 'T10Owner');
    const member = await seedMember('t10_member', 't10_member@example.com', 'T10Member');
    const closet = await createSharedClosetViaApi(owner.token, 'Busy Three Times Shared');
    const sharedKey = closet.closetKey;
    await inviteAndAccept(owner.token, sharedKey, member.token);
    await createGarmentViaApi(owner.token, sharedKey, 'Busy Guard Coat');

    const confirmed = await deletionBody(baseUrl, owner.token);
    const origDialect = dbMod.default.dialect;
    const origPrepare = dbMod.default.prepare;
    const stripRowLocks = (sql: string) =>
      sql.replace(/\s+FOR\s+UPDATE(?:\s+OF\s+[a-zA-Z_][a-zA-Z0-9_]*)?/gi, '');
    let busyCount = 0;

    dbMod.default.dialect = 'postgres';
    dbMod.default.prepare = (sql: string) => {
      const stmt = origPrepare.call(dbMod.default, stripRowLocks(sql));
      if (
        sql.includes('JOIN closet_members cm ON cm.closet_id = c.id') &&
        sql.includes("c.closet_type = 'shared'")
      ) {
        return {
          ...stmt,
          all: async () => {
            busyCount += 1;
            return [{ id: 999999 }];
          },
        };
      }
      return stmt;
    };

    try {
      const res = await fetch(`${baseUrl}/api/auth/account`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.token}`,
        },
        body: JSON.stringify(confirmed),
      });
      assert.equal(res.status, 409);
      const body = (await res.json()) as { code?: string; error?: string };
      assert.equal(body.code, 'ACCOUNT_BUSY');
      assert.equal(body.error, '계정 정보가 바뀌고 있어요. 잠시 후 다시 시도해 주세요.');
      assert.equal(busyCount, 3);

      const ownerRow = await origPrepare
        .call(dbMod.default, 'SELECT id FROM users WHERE id = ?')
        .get(owner.id);
      const closetRow = await origPrepare
        .call(dbMod.default, 'SELECT id FROM closets WHERE id = ?')
        .get(closet.id);
      const members = (await origPrepare
        .call(dbMod.default, 'SELECT user_id, role FROM closet_members WHERE closet_id = ?')
        .all(closet.id)) as Array<{ user_id: number; role: string }>;
      const garmentCount = await origPrepare
        .call(dbMod.default, 'SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
        .get(sharedKey);
      assert.ok(ownerRow);
      assert.ok(closetRow);
      assert.equal(members.length, 2);
      assert.equal(Number(garmentCount?.cnt || 0), 1);
    } finally {
      dbMod.default.dialect = origDialect;
      dbMod.default.prepare = origPrepare;
    }
  });
});
