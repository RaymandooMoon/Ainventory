import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-shared-after-deletion-'));
const isolatedDbPath = path.join(tmpDir, 'test-shared-after-deletion.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod, uploadAccessMod] =
  await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/db.js'),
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

describe('Garments that stay in a shared closet after an account deletion', () => {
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

  it('keeps shared-closet garment, photos, notes, and price after account deletion while clearing writer name and life events', async () => {
    const db = dbMod.default;
    const alice = await registerEmailUser('del7_alice@example.com', '탈퇴멤버');
    const bob = await registerEmailUser('del7_bob@example.com', '남은멤버');
    const sharedKey = await createSharedWithMembers(alice, [bob], '유지될 공유 옷장');

    const created = await createGarment(alice.token, sharedKey, '유지할 코트', {
      ownership_scope: 'shared',
      notes: '드라이 전용 메모',
      price: 420000,
      image_data: TINY_PNG_DATA_URL,
      back_image_data: TINY_PNG_DATA_URL,
      original_front_data: TINY_PNG_DATA_URL,
    });
    assert.equal(created.status, 201);
    const garment = created.body.garment as Record<string, unknown>;
    const garmentId = Number(garment.id);
    const receiptFilename = `${sharedKey}-receipt-${alice.id}.png`;
    await dbMod.storage.putUpload(
      receiptFilename,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      ),
      'image/png'
    );
    const receiptUrl = `/uploads/${receiptFilename}`;
    await db
      .prepare('UPDATE garments SET receipt_image_url = ? WHERE id = ?')
      .run(receiptUrl, garmentId);
    await db
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev_del7_alice', ?, ?, 'wash', '2026-12-20', 'dry_clean', '지워질 세탁 메모', 15000, ?)`
      )
      .run(garmentId, sharedKey, alice.id);

    const aliceOverview = (await (
      await fetch(`${baseUrl}/api/closets`, { headers: { Authorization: `Bearer ${alice.token}` } })
    ).json()) as {
      realClosets: Array<{ closetKey: string; memberCount: number; myItemCount: number; othersItemCount: number }>;
    };
    const aliceShared = aliceOverview.realClosets.find((c) => c.closetKey === sharedKey);
    assert.equal(aliceShared?.memberCount, 2);
    assert.equal(aliceShared?.myItemCount, 1);
    assert.equal(aliceShared?.othersItemCount, 0);

    const bobOverview = (await (
      await fetch(`${baseUrl}/api/closets`, { headers: { Authorization: `Bearer ${bob.token}` } })
    ).json()) as {
      realClosets: Array<{ closetKey: string; memberCount: number; myItemCount: number; othersItemCount: number }>;
    };
    const bobShared = bobOverview.realClosets.find((c) => c.closetKey === sharedKey);
    assert.equal(bobShared?.memberCount, 2);
    assert.equal(bobShared?.myItemCount, 0);
    assert.equal(bobShared?.othersItemCount, 1);

    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ confirmPermanentDelete: true, expectedMemberId: alice.id }),
    });
    assert.equal(delRes.status, 200);

    const listRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(sharedKey)}`,
      { headers: { Authorization: `Bearer ${bob.token}` } }
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { garments: Array<Record<string, unknown>> };
    assert.equal(listBody.garments.length, 1);
    const kept = listBody.garments[0];
    assert.equal(kept.notes, '드라이 전용 메모');
    assert.equal(kept.price, 420000);
    assert.equal(kept.owner_display_name, null);

    for (const col of ['image_url', 'back_image_url', 'original_front_url', 'receipt_image_url']) {
      const url = String(kept[col] || '');
      assert.ok(url.startsWith('/uploads/'), `expected upload url in ${col}`);
      assert.ok(await uploadAccessMod.findReadableUploadRow(db, [sharedKey], url));
      assert.ok(await dbMod.storage.readUploadBuffer(path.basename(url)));
    }

    const lifeRes = await fetch(`${baseUrl}/api/garments/${garmentId}/life`, {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    assert.equal(lifeRes.status, 200);
    const lifeBody = (await lifeRes.json()) as { events: unknown[] };
    assert.equal(lifeBody.events.length, 0);
  });
});
