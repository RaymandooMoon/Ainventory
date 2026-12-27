import { deletionPreview } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-shared-after-deletion-'));
const isolatedDbPath = path.join(tmpDir, 'test-shared-after-deletion.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.NODE_ENV = 'test';
delete process.env.GCS_PRIVATE_BUCKET;
delete process.env.GCS_SCRATCH_BUCKET;
delete process.env.RESEND_API_KEY;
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

describe('Account deletion across shared closets', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;
  const files = new Set<string>();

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
        price: 500000,
        image_data: TINY_PNG_DATA_URL,
        ...extra,
      }),
    });
    assert.equal(res.status, 201);
    const { garment } = (await res.json()) as {
      garment: { id: number; image_url: string; back_image_url: string; original_front_url: string };
    };
    for (const url of [garment.image_url, garment.back_image_url, garment.original_front_url]) {
      if (url?.startsWith('/uploads/')) files.add(path.basename(url));
    }
    return garment;
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    const { createGcsUploadHandler } = await import('../../server/start.js');
    app.use('/uploads', createGcsUploadHandler({ db, storage: dbMod.storage }));
    app.use(
      '/api',
      createApiRouter({
        outboxDir: path.join(tmpDir, 'outbox'),
        inviteEmailSender: async () => {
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
    for (const file of files) fs.rmSync(path.join(dbMod.UPLOADS_DIR, file), { force: true });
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

    await inviteMembers(owner, members, sharedKey);
    return sharedKey;
  }

  async function inviteMembers(owner: TestUser, members: TestUser[], sharedKey: string) {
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
  }

  function request(user: TestUser, method: string, route: string, body?: unknown) {
    return fetch(`${baseUrl}/api${route}`, {
      method,
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function close(user: TestUser, confirmation?: string) {
    return request(user, 'DELETE', '/auth/account', { confirmPermanentDelete: true, confirmation });
  }

  async function expectChanged(user: TestUser, confirmation?: string) {
    const response = await close(user, confirmation);
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'ACCOUNT_PREVIEW_CHANGED');
    assert.ok(await db.prepare('SELECT id FROM users WHERE id = ?').get(user.id));
  }

  it('deletes only owned records and unreferenced photos, even when the closing member edited the other garment', async () => {
    const closing = await registerEmailUser('closing@example.test', 'Closing');
    const staying = await registerEmailUser('staying@example.test', 'Staying');
    const key = await createSharedWithMembers(closing, [staying], 'Two members');
    const mine = await createGarment(closing.token, key, 'Coat', {
      ownership_scope: 'shared',
      back_image_data: TINY_PNG_DATA_URL,
      original_front_data: TINY_PNG_DATA_URL,
    });
    const kept = await createGarment(staying.token, key, 'Jacket');
    const edited = await request(closing, 'PATCH', `/garments/${kept.id}`, { notes: 'Keep this note' });
    assert.equal(edited.status, 200);

    // Two columns share a file on the deleted row. A different file is also used by the survivor.
    await db.prepare('UPDATE garments SET receipt_image_url = image_url WHERE id = ?').run(mine.id);
    await db.prepare('UPDATE garments SET receipt_image_url = ? WHERE id = ?').run(mine.back_image_url, kept.id);
    await db.prepare(
      `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
       VALUES ('ev_closure', ?, ?, 'wash', '2026-12-20', 'dry_clean', 'Wash', 15000, ?)`
    ).run(mine.id, key, staying.id);
    // The surviving editor can have paid for a check on the closing member's item.
    const submission = await db.prepare(
      `INSERT INTO authenticity_submissions
       (submission_uid, user_id, garment_id, closet_owner, partner_id, period_ym, status)
       VALUES ('closure-check', ?, ?, ?, 'fixture', '2026-12', 'in_review')`
    ).run(staying.id, mine.id, key);
    await db.prepare(
      `INSERT INTO authenticity_payment_orders
       (order_id, user_id, garment_id, partner_id, amount_krw, status, submission_id, expires_at, paid_at)
       VALUES ('closure-payment', ?, ?, 'fixture', 100, 'paid', ?, '2027-01-01', '2026-12-20')`
    ).run(staying.id, mine.id, submission.lastInsertRowid);
    const outfit = await request(staying, 'POST', '/outfits', {
      closet_owner: key, title: 'Mixed outfit', item_ids: [mine.id, kept.id],
    });
    assert.equal(outfit.status, 201);
    const ids = [mine.id, kept.id];
    await db.prepare(
      `INSERT INTO wear_logs (closet_owner, worn_date, item_ids, counted_wears)
       VALUES (?, '2026-12-20', ?, ?)`
    ).run(key, JSON.stringify(ids), JSON.stringify(ids.map((g) => ({ g }))));
    const packed = { garment_id: kept.id, image_url: kept.image_url };
    await db.prepare(
      `INSERT INTO packing_lists (closet_owner, title, start_date, end_date, items_json)
       VALUES (?, 'Trip', '2026-12-20', '2026-12-21', ?)`
    ).run(staying.defaultCloset, JSON.stringify([{ key: `g-${mine.id}`, image_url: mine.image_url }, packed]));

    const preview = await deletionPreview(baseUrl, closing.token);
    assert.equal(preview.userId, closing.id);
    assert.equal(preview.garmentCount, 1);
    assert.deepEqual(preview.closets, [{ name: 'Two members', garmentCount: 1 }]);
    const spoofed = await request(closing, 'GET', `/auth/account/deletion-preview?userId=${staying.id}`);
    assert.equal(spoofed.status, 200);
    assert.match(spoofed.headers.get('cache-control') || '', /no-store/);
    assert.deepEqual(await spoofed.json(), preview);
    await expectChanged(closing);
    await expectChanged(closing, (await deletionPreview(baseUrl, staying.token)).confirmation);

    const original = dbMod.storage.deleteUpload.bind(dbMod.storage);
    const deleted: string[] = [];
    dbMod.storage.deleteUpload = async (name: string) => {
      deleted.push(name);
      return original(name);
    };
    try {
      assert.equal((await close(closing, preview.confirmation)).status, 200);
      assert.equal((await close(closing, preview.confirmation)).status, 401);
    } finally {
      dbMod.storage.deleteUpload = original;
    }

    for (const url of [mine.image_url, mine.original_front_url]) {
      assert.ok(url.startsWith('/uploads/'));
      assert.equal(deleted.filter((name) => name === path.basename(url)).length, 1);
      assert.equal(await dbMod.storage.readUploadBuffer(path.basename(url)), null);
    }
    for (const url of [kept.image_url, mine.back_image_url]) {
      assert.ok(url.startsWith('/uploads/'));
      assert.ok(!deleted.includes(path.basename(url)));
      assert.ok(await uploadAccessMod.findReadableUploadRow(db, [key], url));
      assert.ok(await dbMod.storage.readUploadBuffer(path.basename(url)));
    }
    assert.deepEqual(await db.prepare('SELECT id FROM garment_life_events WHERE garment_id = ?').all(mine.id), []);
    assert.equal(await db.prepare('SELECT id FROM authenticity_submissions WHERE id = ?').get(submission.lastInsertRowid), undefined);
    const order = await db.prepare(
      "SELECT user_id, status, submission_id FROM authenticity_payment_orders WHERE order_id = 'closure-payment'"
    ).get();
    assert.equal(Number(order.user_id), staying.id);
    assert.equal(order.status, 'refund_pending');
    assert.equal(order.submission_id, null);
    const refund = await db.prepare(
      "SELECT status FROM payment_events WHERE order_id = 'closure-payment'"
    ).get();
    assert.equal(refund.status, 'refund_pending');
    const list = await request(staying, 'GET', `/garments?closet=${key}`);
    assert.equal(list.status, 200);
    const { garments } = await list.json();
    assert.equal(garments.length, 1);
    assert.equal(garments[0].id, kept.id);
    assert.equal(garments[0].notes, 'Keep this note');
    const outfits = await request(staying, 'GET', `/outfits?closet=${key}`);
    assert.equal(outfits.status, 200);
    const remaining = (await outfits.json()).outfits;
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].title, 'Mixed outfit');
    assert.deepEqual(remaining[0].item_ids, [kept.id]);
    const stored = await db.prepare('SELECT item_ids FROM outfits WHERE id = ?').get(remaining[0].id);
    assert.deepEqual(JSON.parse(stored.item_ids), [kept.id]);
    const wear = await db.prepare('SELECT item_ids, counted_wears FROM wear_logs WHERE closet_owner = ?').get(key);
    assert.deepEqual(JSON.parse(wear.item_ids), [kept.id]);
    assert.deepEqual(JSON.parse(wear.counted_wears), [{ g: kept.id }]);
    const trip = await db.prepare('SELECT items_json FROM packing_lists WHERE closet_owner = ?').get(staying.defaultCloset);
    assert.deepEqual(JSON.parse(trip.items_json), [packed]);
  });

  async function expectPhotoAccess(user: TestUser, url: string, status: number) {
    const direct = await fetch(`${baseUrl}${url}`, { headers: { Authorization: `Bearer ${user.token}` } });
    const signed = await request(user, 'GET', `/uploads/signed-url/${path.basename(url)}`);
    assert.deepEqual([direct.status, signed.status], [status, status]);
    if (status === 200) {
      assert.ok((await direct.arrayBuffer()).byteLength > 0);
      assert.equal((await signed.json()).url, url);
    }
  }

  it('retains files referenced only by a surviving care label and erases label-only uploads once', async () => {
    const closing = await registerEmailUser('labels@example.test', 'Label owner');
    const staying = await registerEmailUser('labels-kept@example.test', 'Label keeper');
    const key = await createSharedWithMembers(staying, [closing]);
    const label = (careLabelImageUrl: string) => ({ garment_details: { care_profile: { careLabelImageUrl } } });
    const only = `${key}_care.png`;
    files.add(only);
    await dbMod.storage.putUpload(only, Buffer.from(TINY_PNG_DATA_URL.split(',')[1], 'base64'), 'image/png');
    const mine = await createGarment(closing.token, key, 'Shared file');
    const duplicate = await createGarment(closing.token, key, 'Second label');
    // Existing label-only references need no readable front or receipt photo.
    await db.prepare('UPDATE garments SET garment_details_json = ? WHERE id IN (?, ?)')
      .run(JSON.stringify(label(`/uploads/${only}`).garment_details), mine.id, duplicate.id);
    const kept = await createGarment(staying.token, key, 'Keep label', label(mine.image_url));
    const unrelated = await createGarment(staying.token, key, 'Unrelated details');
    await db.prepare('UPDATE garments SET garment_details_json = ? WHERE id = ?')
      .run(JSON.stringify({ care_profile: { careLabelImageUrl: TINY_PNG_DATA_URL, note: duplicate.image_url } }), unrelated.id);
    const row = await db.prepare('SELECT garment_details_json FROM garments WHERE id = ?').get(kept.id);
    assert.equal(JSON.parse(row.garment_details_json).care_profile.careLabelImageUrl, mine.image_url);

    const outsider = remainingEditor;
    const foreign = await createGarment(outsider.token, outsider.defaultCloset, 'Foreign label');
    const forged = await createGarment(staying.token, key, 'Unverified label');
    // Historical label strings were not checked at save time. Neither direction
    // of a cross-closet reference may grant access.
    const setLabel = db.prepare('UPDATE garments SET garment_details_json = ? WHERE id = ?');
    await setLabel.run(JSON.stringify(label(mine.image_url).garment_details), foreign.id);
    await setLabel.run(JSON.stringify(label(foreign.image_url).garment_details), forged.id);
    await expectPhotoAccess(staying, mine.image_url, 200);
    await expectPhotoAccess(outsider, mine.image_url, 404);
    await expectPhotoAccess(staying, foreign.image_url, 404);

    const { confirmation } = await deletionPreview(baseUrl, closing.token);
    const original = dbMod.storage.deleteUpload.bind(dbMod.storage);
    const deleted: string[] = [];
    dbMod.storage.deleteUpload = async (name: string) => {
      deleted.push(name);
      return original(name);
    };
    try {
      assert.equal((await close(closing, confirmation)).status, 200);
    } finally {
      dbMod.storage.deleteUpload = original;
    }
    assert.ok(!deleted.includes(path.basename(mine.image_url)));
    assert.ok(await dbMod.storage.readUploadBuffer(path.basename(mine.image_url)));
    await expectPhotoAccess(staying, mine.image_url, 200);
    await expectPhotoAccess(outsider, mine.image_url, 404);
    await expectPhotoAccess(staying, foreign.image_url, 404);
    // A verified label cannot carry its grant to another closet or another file.
    await db.prepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(outsider.defaultCloset, kept.id);
    await expectPhotoAccess(outsider, mine.image_url, 404);
    await expectPhotoAccess(staying, mine.image_url, 404);
    await db.prepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(key, kept.id);
    await setLabel.run(JSON.stringify(label(foreign.image_url).garment_details), kept.id);
    await expectPhotoAccess(staying, foreign.image_url, 404);
    await expectPhotoAccess(staying, mine.image_url, 404);
    await setLabel.run(JSON.stringify(label(mine.image_url).garment_details), kept.id);
    const replaced = await request(staying, 'PATCH', `/garments/${kept.id}`, label(TINY_PNG_DATA_URL));
    assert.equal(replaced.status, 200);
    assert.deepEqual(await db.prepare('SELECT id FROM garment_label_uploads WHERE id = ?').all(kept.id), []);
    await expectPhotoAccess(staying, mine.image_url, 404);
    const stale = await request(staying, 'PATCH', `/garments/${unrelated.id}`, label(duplicate.image_url));
    assert.equal(stale.status, 403);
    for (const name of [only, path.basename(duplicate.image_url)]) {
      assert.equal(deleted.filter((file) => file === name).length, 1);
      assert.equal(await dbMod.storage.readUploadBuffer(name), null);
    }
  });

  let remainingEditor: TestUser;
  before(async () => {
    remainingEditor = await registerEmailUser('remaining-editor@example.test', 'Remaining editor');
  });

  for (const route of ['outfits', 'packing-lists']) {
    it(`does not save stale references in POST /${route} after closure commits`, async () => {
      const closing = await registerEmailUser(`${route}-closing@example.test`, 'Leaving editor');
      const staying = remainingEditor;
      const key = await createSharedWithMembers(staying, [closing]);
      const mine = await createGarment(closing.token, key, 'Closing coat');
      const { confirmation } = await deletionPreview(baseUrl, closing.token);
      const preflight = route === 'outfits'
        ? 'SELECT id, closet_owner FROM garments WHERE closet_owner IN'
        : 'SELECT * FROM garments WHERE closet_owner = ?';
      const original = db.prepare;
      let closed = false;
      db.prepare = (sql: string) => {
        const stmt = original.call(db, sql);
        if (!sql.includes(preflight)) return stmt;
        return { ...stmt, all: async (...args: unknown[]) => {
          const rows = await stmt.all(...args);
          if (!closed && args.includes(key)) {
            db.prepare = original;
            closed = (await close(closing, confirmation)).status === 200;
          }
          return rows;
        } };
      };
      try {
        const result = await request(staying, 'POST', `/${route}`, {
          closet_owner: key, title: 'Concurrent save', item_ids: [mine.id],
          items: [{ garment_id: mine.id, key: `g-${mine.id}`, name: 'Coat' }],
        });
        assert.ok(closed);
        assert.equal(result.status, 409);
      } finally {
        db.prepare = original;
      }
      const table = route === 'outfits' ? 'outfits' : 'packing_lists';
      assert.deepEqual(await db.prepare(`SELECT id FROM ${table} WHERE closet_owner = ?`).all(key), []);
    });
  }

  if (db.dialect === 'postgres') {
    it('does not add a deleted garment to a packing list while its deletion commits', async () => {
      const writer = remainingEditor;
      const key = writer.defaultCloset;
      const garment = await createGarment(writer.token, key, 'Packed coat');
      const list = await request(writer, 'POST', '/packing-lists', { closet_owner: key, items: [] });
      assert.equal(list.status, 201);
      const { list: { id } } = await list.json();
      let patch: Promise<Response> | undefined;
      let finished = false;
      await db.transaction(async () => {
        // Other connections can still see the old garment until this transaction commits.
        await db.prepare('DELETE FROM garments WHERE id = ?').run(garment.id);
        patch = request(writer, 'PATCH', `/packing-lists/${id}`, {
          items: [{ key: `g-${garment.id}`, garment_id: garment.id, name: 'Packed coat' }],
        }).finally(() => { finished = true; });
        const waiter = db.prepare(
          'SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))'
        );
        const deadline = Date.now() + 10000;
        while (!finished && !(await waiter.get())) {
          assert.ok(Date.now() < deadline);
          await delay(20);
        }
      });
      assert.ok(patch);
      assert.equal((await patch).status, 200);
      const row = await db.prepare('SELECT items_json FROM packing_lists WHERE id = ?').get(id);
      const [item] = JSON.parse(row.items_json);
      assert.equal(item.garment_id, null);
      assert.equal(item.image_url, null);
      assert.notEqual(item.key, `g-${garment.id}`);
    });
  }

  async function transferDuringConfirmation(user: TestUser, confirmation: string, garmentId: number, recipientId: number) {
    const transfer = () => db.prepare('UPDATE garments SET owner_user_id = ? WHERE id = ?').run(recipientId, garmentId);
    if (db.dialect !== 'postgres') {
      await transfer();
      return expectChanged(user, confirmation);
    }

    // Keep a transfer uncommitted on a separate connection until the real DELETE
    // waits on it. The locked recount must see the new owner after the commit.
    let deletion: Promise<Response> | undefined;
    await db.transaction(async () => {
      await transfer();
      deletion = close(user, confirmation);
      const waiter = db.prepare(
        `SELECT 1 FROM pg_locks
         WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`
      );
      const deadline = Date.now() + 10000;
      while (!(await waiter.get())) {
        assert.ok(Date.now() < deadline, 'Expected account deletion to wait for the ownership change');
        await delay(20);
      }
    });
    assert.ok(deletion);
    const response = await deletion;
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'ACCOUNT_PREVIEW_CHANGED');
  }

  it('rejects count and closet changes, then includes owned items in a former closet without disclosing it', async () => {
    const closing = await registerEmailUser('departing@example.test', 'Departing');
    const staying = await registerEmailUser('remaining@example.test', 'Remaining');
    const current = await createSharedWithMembers(closing, [staying], 'Current closet');
    const former = staying.defaultCloset;
    await inviteMembers(staying, [closing], former);
    const first = await deletionPreview(baseUrl, closing.token);
    const moved = await createGarment(closing.token, current, 'Move this', {
      ownership_scope: 'shared', back_image_data: TINY_PNG_DATA_URL,
    });
    const receipt = `${current}-receipt.png`;
    files.add(receipt);
    await dbMod.storage.putUpload(receipt, Buffer.from(TINY_PNG_DATA_URL.split(',')[1], 'base64'), 'image/png');
    await db.prepare('UPDATE garments SET receipt_image_url = ? WHERE id = ?').run(`/uploads/${receipt}`, moved.id);
    await expectChanged(closing, first.confirmation);
    const second = await deletionPreview(baseUrl, closing.token);
    assert.equal(second.garmentCount, first.garmentCount + 1);

    // Simulate a move between preview and confirmation with the same total.
    await db.prepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(former, moved.id);
    await expectChanged(closing, second.confirmation);
    const owned = await createGarment(closing.token, current, 'Still owned');
    const other = await createGarment(staying.token, former, 'Other member');
    const movedOther = await createGarment(staying.token, former, 'Other member moved coat');
    await db.prepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(current, movedOther.id);
    const transferred = await createGarment(closing.token, current, 'Transferred');
    const beforeTransfer = await deletionPreview(baseUrl, closing.token);
    await transferDuringConfirmation(closing, beforeTransfer.confirmation, transferred.id, staying.id);
    const leave = await request(closing, 'POST', `/closets/${former}/leave`, { reclaimOwnedItems: false });
    assert.equal(leave.status, 200);
    const restored = await db.prepare('SELECT name, closet_type FROM closets WHERE closet_key = ?').get(former);
    assert.equal(restored.closet_type, 'personal');
    const preview = await deletionPreview(baseUrl, closing.token);
    assert.equal(preview.garmentCount, 2);
    assert.deepEqual(preview.closets, [{ name: 'Current closet', garmentCount: 1 }]);
    for (const hidden of [former, restored.name, 'Other member', staying.email]) {
      assert.ok(!JSON.stringify(preview).includes(hidden));
    }
    assert.equal((await close(closing, preview.confirmation)).status, 200);
    assert.equal(await dbMod.storage.readUploadBuffer(receipt), null);
    assert.equal(await dbMod.storage.readUploadBuffer(path.basename(moved.back_image_url)), null);
    for (const item of [moved, owned]) {
      assert.deepEqual(await db.prepare('SELECT id FROM garments WHERE id = ?').all(item.id), []);
      assert.equal(await dbMod.storage.readUploadBuffer(path.basename(item.image_url)), null);
    }
    for (const item of [other, transferred, movedOther]) {
      const row = await db.prepare('SELECT owner_user_id FROM garments WHERE id = ?').get(item.id);
      assert.equal(Number(row?.owner_user_id), staying.id);
      assert.ok(await dbMod.storage.readUploadBuffer(path.basename(item.image_url)));
    }
  });

  it('rolls back a late interruption, then safely retries the same confirmation', async () => {
    const closing = await registerEmailUser('retry@example.test', 'Retry');
    const staying = await registerEmailUser('surviving@example.test', 'Surviving');
    const key = await createSharedWithMembers(staying, [closing]);
    const mine = await createGarment(closing.token, key, 'Retry coat');
    const { confirmation } = await deletionPreview(baseUrl, closing.token);
    const original = db.prepare;
    let interrupted = false;
    db.prepare = (sql: string) => {
      if (/DELETE FROM users WHERE id = \?/i.test(sql)) {
        interrupted = true;
        throw new Error('Simulated interruption before commit');
      }
      return original.call(db, sql);
    };
    try {
      assert.equal((await close(closing, confirmation)).status, 500);
    } finally {
      db.prepare = original;
    }
    assert.ok(interrupted);
    assert.ok(await db.prepare('SELECT id FROM garments WHERE id = ?').get(mine.id));
    assert.ok(await dbMod.storage.readUploadBuffer(path.basename(mine.image_url)));
    assert.deepEqual(
      await db.prepare('SELECT id FROM pending_storage_deletions WHERE storage_key = ?').all(mine.image_url.slice(1)),
      []
    );
    assert.equal((await close(closing, confirmation)).status, 200);
    assert.deepEqual(await db.prepare('SELECT id FROM garments WHERE id = ?').all(mine.id), []);
    assert.equal(await dbMod.storage.readUploadBuffer(path.basename(mine.image_url)), null);
  });
});
