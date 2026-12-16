// Shared closet routes: create / rename / invite / revoke / member removal / wishlist promotion guards
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-closet-routes-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'closet.db');
process.env.NODE_ENV = 'test';

const [{ default: express }, dbMod, { mountClosetRoutes }] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/closetRoutes.js'),
]);
const db = dbMod.default;

type Json = Record<string, any>;

describe('closet routes', () => {
  let baseUrl = '';
  let server: import('node:http').Server | null = null;
  let allow = true;
  const users: Record<string, { id: number }> = {};

  const call = async (method: string, p: string, as: string, body?: Json) => {
    const res = await fetch(`${baseUrl}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-test-user': as },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as Json };
  };

  const addUser = async (username: string) => {
    await db
      .prepare('INSERT INTO users (username, email, password_hash, display_name, default_closet) VALUES (?, ?, ?, ?, ?)')
      .run(username, `${username}@example.com`, dbMod.hashPassword('pw-123456'), username, `closet_${username}`);
    users[username] = (await db.prepare('SELECT id FROM users WHERE username = ?').get(username)) as { id: number };
  };

  before(async () => {
    await dbMod.initDb();
    await addUser('owner');
    await addUser('guest');
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    const router = express.Router();
    mountClosetRoutes(router, {
      db,
      outboxDir: path.join(tmpDir, 'outbox'),
      requireStrictUserAuth: async (req: any, res: any, next: () => void) => {
        const row = await db.prepare('SELECT * FROM users WHERE username = ?').get(String(req.headers['x-test-user'] || ''));
        if (!row) return res.status(401).json({ error: 'unauthorized' });
        req.user = { id: Number((row as { id: number }).id) };
        req.userRow = row;
        next();
      },
      requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next(),
      checkRateLimit: () => (allow ? { allowed: true } : { allowed: false, retryAfterSec: 9 }),
      parseGarmentRow: (row: Json) => row,
      inviteEmailSender: async () => ({ sent: true, delivery: 'email' }),
    });
    app.use('/api', router);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server!.once('listening', r));
    baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api`;
  });

  after(() => {
    server?.close();
    dbMod.closeAndFlushDatabase();
  });

  it('creates, renames, invites by email, and revokes', async () => {
    const created = await call('POST', '/closets', 'owner', { name: '우리 옷장' });
    assert.equal(created.status, 201);
    const closetKey = String(created.json.closet.closetKey);
    assert.match(closetKey, /^shared_/);

    const renamed = await call('PATCH', `/closets/${closetKey}`, 'owner', { name: '새 이름' });
    assert.equal(renamed.status, 200);
    const foreign = await call('PATCH', `/closets/${closetKey}`, 'guest', { name: 'hijack' });
    assert.ok(foreign.status >= 400);

    const invited = await call('POST', '/closets/invitations', 'owner', {
      closetKey,
      channel: 'email',
      inviteeEmail: 'friend@example.com',
      lang: 'en',
      basePath: '/app',
    });
    assert.equal(invited.status, 201);
    assert.equal(invited.json.emailSent, true);
    assert.match(String(invited.json.invitePath), /^\/app\/invite\//);

    const revoked = await call('DELETE', `/closets/invitations/${invited.json.invitation.id}`, 'owner');
    assert.equal(revoked.status, 200);
    const again = await call('DELETE', `/closets/invitations/${invited.json.invitation.id}`, 'guest');
    assert.ok(again.status >= 400);

    const badInvite = await call('POST', '/closets/invitations', 'owner', { closetKey: 'nope', channel: 'link' });
    assert.ok(badInvite.status >= 400);
  });

  it('rejects removing a member from a closet the caller does not own', async () => {
    const created = await call('POST', '/closets', 'owner', { name: 'B' });
    const res = await call('DELETE', `/closets/${created.json.closet.closetKey}/members/${users.owner.id}`, 'guest');
    assert.ok(res.status >= 400);
    const leave = await call('POST', `/closets/${created.json.closet.closetKey}/leave`, 'guest', {});
    assert.ok(leave.status >= 400);
  });

  it('returns 404 for an unknown invitation token and 429 when rate limited', async () => {
    const preview = await call('GET', '/closets/invitations/not-a-real-token', 'guest');
    assert.ok(preview.status >= 400);
    allow = false;
    try {
      assert.equal((await call('POST', '/closets', 'owner', { name: 'x' })).status, 429);
      assert.equal((await call('POST', '/closets/invitations', 'owner', {})).status, 429);
      assert.equal((await call('GET', '/closets/invitations/x', 'owner')).status, 429);
      assert.equal((await call('POST', '/closets/invitations/x/accept', 'owner')).status, 429);
    } finally {
      allow = true;
    }
  });

  it('guards wishlist promotion: id, ownership, target permission, and proof', async () => {
    assert.equal((await call('POST', '/garments/abc/promote-to-closet', 'owner', {})).status, 400);
    assert.equal((await call('POST', '/garments/999999/promote-to-closet', 'owner', {})).status, 404);

    await call('GET', '/closets', 'owner');
    const insert = async (closetOwner: string) => {
      const r = await db
        .prepare(
          "INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, status, image_url) VALUES (?, 'Coat', 'outer', 'coat', 'Black', '#000000', 'wishlist', '/seed/coat.jpg')"
        )
        .run(closetOwner);
      return Number(r.lastInsertRowid);
    };
    const notWishlist = await insert('closet_owner');
    assert.equal((await call('POST', `/garments/${notWishlist}/promote-to-closet`, 'owner', {})).status, 400);

    const wish = await insert(`wishlist_u${users.owner.id}`);
    const forbidden = await call('POST', `/garments/${wish}/promote-to-closet`, 'owner', { targetClosetKey: 'sample' });
    assert.equal(forbidden.status, 403);

    const noProof = await call('POST', `/garments/${wish}/promote-to-closet`, 'owner', { targetClosetKey: 'closet_owner' });
    assert.equal(noProof.status, 403);
    assert.equal(noProof.json.code, 'OWNERSHIP_PROOF_REQUIRED');

    const badImage = await call('POST', `/garments/${wish}/promote-to-closet`, 'owner', {
      targetClosetKey: 'closet_owner',
      captureProofToken: 'tok',
      original_front_data: 'data:image/png;base64,!!!',
    });
    assert.equal(badImage.status, 422);

    const badProof = await call('POST', `/garments/${wish}/promote-to-closet`, 'owner', {
      targetClosetKey: 'closet_owner',
      captureProofToken: 'unknown-token',
    });
    assert.ok(badProof.status >= 400);

    const badReceipt = await call('POST', `/garments/${wish}/promote-to-closet`, 'owner', {
      targetClosetKey: 'closet_owner',
      receipt_image_data: 'not-an-image',
    });
    assert.ok(badReceipt.status >= 400);
  });
});
