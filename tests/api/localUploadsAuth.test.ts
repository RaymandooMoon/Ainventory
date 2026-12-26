import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-local-uploads-auth-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'local-uploads.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
delete process.env.GCS_PRIVATE_BUCKET;
delete process.env.GCS_SCRATCH_BUCKET;

const [{ default: express }, dbMod, closetMod, sessionTokenMod, storageAdapterMod, startMod] =
  await Promise.all([
    import('express'),
    import('../../server/db.js'),
    import('../../server/closetService.js'),
    import('../../server/sessionTokenStore.js'),
    import('../../server/storageAdapter.js'),
    import('../../server/start.js'),
  ]);

const TINY_WEBP_BYTES = Buffer.from(
  'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  'base64'
);

const runTag = `${process.pid}-${Date.now()}`;
const ownerFile = `test-local-auth-${runTag}-owner.webp`;
const checkFile = `test-local-auth-${runTag}-check.webp`;
const sampleFile = `test-local-auth-${runTag}-sample.webp`;
const unreferencedFile = `test-local-auth-${runTag}-orphan.webp`;
const symlinkFile = `test-local-auth-${runTag}-link.webp`;
const outsideSecretPath = path.join(tmpDir, 'outside-secret.webp');
const adapterUploadsDir = path.join(tmpDir, 'adapter-uploads');
const adapterNormalFile = `test-adapter-${runTag}-normal.webp`;
const adapterSymlinkFile = `test-adapter-${runTag}-link.webp`;
const adapterMissingFile = `test-adapter-${runTag}-missing.webp`;
const adapterOutsideSecretPath = path.join(tmpDir, 'adapter-outside-secret.webp');
const OUTSIDE_SECRET_BYTES = Buffer.concat([TINY_WEBP_BYTES, Buffer.from('outside-secret')]);

function rawGet(
  port: number,
  rawPath: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: rawPath, method: 'GET', headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('Local mode /uploads authentication and traversal protection', () => {
  let appServer: http.Server | null = null;
  let appPort = 0;
  let appBaseUrl = '';
  let fallbackServer: http.Server | null = null;
  let fallbackPort = 0;
  let fallbackBaseUrl = '';
  let gcsNoReaderServer: http.Server | null = null;
  let gcsNoReaderBaseUrl = '';
  let realAdapterServer: http.Server | null = null;
  let realAdapterBaseUrl = '';
  let realAdapter: ReturnType<typeof storageAdapterMod.createStorageAdapter> | null = null;

  const ownerToken = `tok_owner_${runTag}`;
  const otherToken = `tok_other_${runTag}`;
  const expiredToken = `tok_expired_${runTag}`;
  const ownerCloset = `closet_local_owner_${runTag}`;
  const otherCloset = `closet_local_other_${runTag}`;
  const createdFiles = [ownerFile, checkFile, sampleFile, unreferencedFile, symlinkFile];

  before(async () => {
    assert.equal(dbMod.storage.mode, 'local');
    await dbMod.initDb();

    const db = dbMod.default;
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const pastIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    const ownerUser = await db
      .prepare(
        `INSERT INTO users (username, password_hash, display_name, role, default_closet)
         VALUES (?, 'locked', 'Owner', 'member', ?)`
      )
      .run(`local_owner_${runTag}`, ownerCloset);
    const otherUser = await db
      .prepare(
        `INSERT INTO users (username, password_hash, display_name, role, default_closet)
         VALUES (?, 'locked', 'Other', 'member', ?)`
      )
      .run(`local_other_${runTag}`, otherCloset);

    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sessionTokenMod.hashSessionToken(ownerToken), Number(ownerUser.lastInsertRowid), futureIso);
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sessionTokenMod.hashSessionToken(otherToken), Number(otherUser.lastInsertRowid), futureIso);
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sessionTokenMod.hashSessionToken(expiredToken), Number(ownerUser.lastInsertRowid), pastIso);

    await db
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Owner Shirt', 'top', 'shirt', '화이트', '#FFFFFF', ?, 'active')`
      )
      .run(ownerCloset, `/uploads/${ownerFile}`);
    await db
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES ('sample', 'Sample Shirt', 'top', 'shirt', '블랙', '#111111', ?, 'active')`
      )
      .run(`/uploads/${sampleFile}`);
    await db
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Symlink Attempt', 'top', 'shirt', '블랙', '#111111', ?, 'active')`
      )
      .run(ownerCloset, `/uploads/${symlinkFile}`);
    await db
      .prepare(
        `INSERT INTO shopping_checks (closet_owner, image_url, candidate_name, category, subcategory, color_name, color_hex, price, verdict, decision)
         VALUES (?, ?, 'Check Shirt', 'top', 'shirt', '블랙', '#111111', 50000, 'skip', 'undecided')`
      )
      .run(ownerCloset, `/uploads/${checkFile}`);
    await db
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Adapter Normal', 'top', 'shirt', '화이트', '#FFFFFF', ?, 'active')`
      )
      .run(ownerCloset, `/uploads/${adapterNormalFile}`);
    await db
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Adapter Symlink', 'top', 'shirt', '블랙', '#111111', ?, 'active')`
      )
      .run(ownerCloset, `/uploads/${adapterSymlinkFile}`);

    fs.mkdirSync(dbMod.UPLOADS_DIR, { recursive: true });
    await dbMod.storage.putUpload(ownerFile, TINY_WEBP_BYTES, 'image/webp');
    await dbMod.storage.putUpload(checkFile, TINY_WEBP_BYTES, 'image/webp');
    await dbMod.storage.putUpload(sampleFile, TINY_WEBP_BYTES, 'image/webp');
    await dbMod.storage.putUpload(unreferencedFile, TINY_WEBP_BYTES, 'image/webp');
    fs.writeFileSync(outsideSecretPath, TINY_WEBP_BYTES);
    fs.symlinkSync(outsideSecretPath, path.join(dbMod.UPLOADS_DIR, symlinkFile));

    realAdapter = storageAdapterMod.createStorageAdapter({
      uploadsDir: adapterUploadsDir,
      privateBucket: '',
      scratchBucket: '',
    });
    assert.equal(realAdapter.mode, 'local');
    await realAdapter.putUpload(adapterNormalFile, TINY_WEBP_BYTES, 'image/webp');
    fs.writeFileSync(adapterOutsideSecretPath, OUTSIDE_SECRET_BYTES);
    fs.symlinkSync(adapterOutsideSecretPath, path.join(adapterUploadsDir, adapterSymlinkFile));

    await new Promise<void>((resolve) => {
      const server = startMod.app.listen(0, '127.0.0.1', () => {
        appPort = (server.address() as AddressInfo).port;
        appBaseUrl = `http://127.0.0.1:${appPort}`;
        resolve();
      });
      appServer = server;
    });

    const fallbackApp = express();
    fallbackApp.use(
      '/uploads',
      startMod.createGcsUploadHandler({
        db,
        storage: { mode: 'local' } as never,
        getAuthorizedClosets: closetMod.getAuthorizedClosetsForUser,
      })
    );
    fallbackApp.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      res.status(500).type('text/plain').send('Internal Server Error');
    });
    await new Promise<void>((resolve) => {
      const server = fallbackApp.listen(0, '127.0.0.1', () => {
        fallbackPort = (server.address() as AddressInfo).port;
        fallbackBaseUrl = `http://127.0.0.1:${fallbackPort}`;
        resolve();
      });
      fallbackServer = server;
    });

    const gcsNoReaderApp = express();
    gcsNoReaderApp.use(
      '/uploads',
      startMod.createGcsUploadHandler({
        db,
        storage: { mode: 'gcs' } as never,
        getAuthorizedClosets: closetMod.getAuthorizedClosetsForUser,
      })
    );
    gcsNoReaderApp.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      res.status(500).type('text/plain').send('Internal Server Error');
    });
    await new Promise<void>((resolve) => {
      const server = gcsNoReaderApp.listen(0, '127.0.0.1', () => {
        gcsNoReaderBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        resolve();
      });
      gcsNoReaderServer = server;
    });

    const realAdapterApp = express();
    realAdapterApp.use(
      '/uploads',
      startMod.createGcsUploadHandler({
        db,
        storage: realAdapter,
        getAuthorizedClosets: closetMod.getAuthorizedClosetsForUser,
      })
    );
    await new Promise<void>((resolve) => {
      const server = realAdapterApp.listen(0, '127.0.0.1', () => {
        realAdapterBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        resolve();
      });
      realAdapterServer = server;
    });
  });

  after(async () => {
    for (const server of [appServer, fallbackServer, gcsNoReaderServer, realAdapterServer]) {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
    for (const filename of createdFiles) {
      fs.rmSync(path.join(dbMod.UPLOADS_DIR, filename), { force: true });
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('hides private photo bytes and headers after read permission is removed', async () => {
    const db = dbMod.default;
    const headers = { Authorization: `Bearer ${ownerToken}` };
    const owner = await db.prepare('SELECT id FROM users WHERE default_closet = ?').get(ownerCloset);
    await db.prepare(`INSERT INTO user_permission_overrides (user_id, permission_code, effect)
      VALUES (?, 'closet:read_own', 'deny')`).run(owner.id);
    try {
      for (const method of ['GET', 'HEAD']) {
        const photo = await fetch(`${appBaseUrl}/uploads/${ownerFile}`, { method, headers });
        assert.equal(photo.status, 404);
      }
      assert.equal((await fetch(`${appBaseUrl}/uploads/${sampleFile}`, { headers })).status, 200);
    } finally {
      await db.prepare("DELETE FROM user_permission_overrides WHERE user_id = ? AND permission_code = 'closet:read_own'").run(owner.id);
    }
  });

  it('requires authentication and closet membership on /uploads in local storage mode while leaving non-/uploads routes open', async () => {
    const infoRes = await fetch(`${appBaseUrl}/api/build-info`);
    assert.equal(infoRes.status, 200);
    const info = (await infoRes.json()) as { storageMode: string };
    assert.equal(info.storageMode, 'local');

    const seedRes = await fetch(`${appBaseUrl}/seed/nonexistent-check.webp`);
    assert.notEqual(seedRes.status, 401);
    assert.notEqual(seedRes.status, 403);

    const anonRes = await fetch(`${appBaseUrl}/uploads/${ownerFile}`);
    assert.equal(anonRes.status, 401);
    assert.equal(anonRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    assert.equal(anonRes.headers.get('x-content-type-options'), 'nosniff');

    const expiredRes = await fetch(`${appBaseUrl}/uploads/${ownerFile}`, {
      headers: { Cookie: `ainventory_token=${expiredToken}` },
    });
    assert.equal(expiredRes.status, 401);

    const otherUserRes = await fetch(`${appBaseUrl}/uploads/${ownerFile}`, {
      headers: { Cookie: `ainventory_token=${otherToken}` },
    });
    assert.equal(otherUserRes.status, 404);

    const orphanRes = await fetch(`${appBaseUrl}/uploads/${unreferencedFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(orphanRes.status, 404);

    const appSymlinkRes = await fetch(`${appBaseUrl}/uploads/${symlinkFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(appSymlinkRes.status, 404);

    const ownerCookieRes = await fetch(`${appBaseUrl}/uploads/${ownerFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(ownerCookieRes.status, 200);
    assert.equal(ownerCookieRes.headers.get('content-type'), 'image/webp');
    assert.equal(ownerCookieRes.headers.get('cache-control'), 'private, max-age=300');
    assert.deepEqual(Buffer.from(await ownerCookieRes.arrayBuffer()), TINY_WEBP_BYTES);

    const ownerBearerRes = await fetch(`${appBaseUrl}/uploads/${ownerFile}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerBearerRes.status, 200);
    assert.deepEqual(Buffer.from(await ownerBearerRes.arrayBuffer()), TINY_WEBP_BYTES);

    const headRes = await fetch(`${appBaseUrl}/uploads/${ownerFile}`, {
      method: 'HEAD',
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('content-length'), String(TINY_WEBP_BYTES.length));
    assert.equal((await headRes.text()).length, 0);

    const checkOwnerRes = await fetch(`${appBaseUrl}/uploads/${checkFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(checkOwnerRes.status, 200);
    const checkOtherRes = await fetch(`${appBaseUrl}/uploads/${checkFile}`, {
      headers: { Cookie: `ainventory_token=${otherToken}` },
    });
    assert.equal(checkOtherRes.status, 404);

    const sampleAnonRes = await fetch(`${appBaseUrl}/uploads/${sampleFile}`);
    assert.equal(sampleAnonRes.status, 401);
    const sampleMemberRes = await fetch(`${appBaseUrl}/uploads/${sampleFile}`, {
      headers: { Cookie: `ainventory_token=${otherToken}` },
    });
    assert.equal(sampleMemberRes.status, 200);

    const postRes = await fetch(`${appBaseUrl}/uploads/${ownerFile}`, {
      method: 'POST',
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(postRes.status, 405);

    for (const badPath of [
      '/uploads/../package.json',
      '/uploads/%2e%2e/package.json',
      '/uploads/..%2fsecret.webp',
    ]) {
      const badRes = await rawGet(appPort, badPath, {
        Cookie: `ainventory_token=${ownerToken}`,
      });
      assert.equal(badRes.status, 400, `Expected 400 for ${badPath}`);
      assert.equal(badRes.body.includes('"name"'), false);
    }
  });

  it('uses the safe UPLOADS_DIR fallback reader when local storage lacks readUploadBuffer and never falls back in GCS mode', async () => {
    const anonRes = await fetch(`${fallbackBaseUrl}/uploads/${ownerFile}`);
    assert.equal(anonRes.status, 401);

    const otherRes = await fetch(`${fallbackBaseUrl}/uploads/${ownerFile}`, {
      headers: { Cookie: `ainventory_token=${otherToken}` },
    });
    assert.equal(otherRes.status, 404);

    const ownerRes = await fetch(`${fallbackBaseUrl}/uploads/${ownerFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(ownerRes.status, 200);
    assert.equal(ownerRes.headers.get('content-type'), 'image/webp');
    assert.equal(ownerRes.headers.get('cache-control'), 'private, max-age=300');
    assert.deepEqual(Buffer.from(await ownerRes.arrayBuffer()), TINY_WEBP_BYTES);

    const symlinkRes = await fetch(`${fallbackBaseUrl}/uploads/${symlinkFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(symlinkRes.status, 404);

    for (const badPath of ['/uploads/../package.json', '/uploads/%2e%2e/secret.webp']) {
      const badRes = await rawGet(fallbackPort, badPath, {
        Cookie: `ainventory_token=${ownerToken}`,
      });
      assert.equal(badRes.status, 400, `Expected 400 for ${badPath}`);
      assert.equal(badRes.body.includes('"name"'), false);
    }

    const gcsRes = await fetch(`${gcsNoReaderBaseUrl}/uploads/${ownerFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(gcsRes.status, 500);
  });

  it('blocks symlinks and serves regular files through the real local storage adapter', async () => {
    assert.ok(realAdapter);
    assert.equal(await realAdapter.readUploadBuffer(adapterSymlinkFile), null);
    assert.equal(await realAdapter.readUploadBuffer(adapterMissingFile), null);

    const normalRes = await fetch(`${realAdapterBaseUrl}/uploads/${adapterNormalFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(normalRes.status, 200);
    assert.equal(normalRes.headers.get('content-type'), 'image/webp');
    assert.equal(normalRes.headers.get('cache-control'), 'private, max-age=300');
    assert.deepEqual(Buffer.from(await normalRes.arrayBuffer()), TINY_WEBP_BYTES);

    const symlinkRes = await fetch(`${realAdapterBaseUrl}/uploads/${adapterSymlinkFile}`, {
      headers: { Cookie: `ainventory_token=${ownerToken}` },
    });
    assert.equal(symlinkRes.status, 404);
    assert.equal((await symlinkRes.text()).includes('outside-secret'), false);
  });
});
