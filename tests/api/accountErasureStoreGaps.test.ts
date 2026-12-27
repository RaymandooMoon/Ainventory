// UPM-ACCT-04 — Store-readiness erasure gaps: daily director cache, invitations addressed to the user,
// content-addressed VTON render cache named by the user's jobs, and in-memory VTON telemetry.
import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-erasure-gaps-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'erasure-gaps.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.GCS_SCRATCH_BUCKET;
delete process.env.RESEND_API_KEY;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  telemetryMod,
  storageAdapterMod,
  pendingDeletionMod,
  erasureHelpersMod,
  vtonCacheMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/vtonTelemetryService.js'),
  import('../../server/storageAdapter.js'),
  import('../../server/pendingStorageDeletionService.js'),
  import('../../server/accountErasureHelpers.js'),
  import('../../server/vton/cache.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

interface MemberCtx {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

const db = dbMod.default;

describe('API: account deletion covers store-review erasure gaps (UPM-ACCT-04)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const cacheFilesToCleanup: string[] = [];

  async function registerMember(email: string, displayName: string): Promise<MemberCtx> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const code = String(((await otpRes.json()) as { devOtpCode?: string }).devOtpCode || '');
    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, password: 'Password123!', displayName, gender: 'female' }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return { id: body.user.id, token: body.token, email: body.user.email, defaultCloset: body.user.defaultCloset };
  }

  async function ensureClosetId(closetKey: string, ownerId: number): Promise<number> {
    const existing = (await db.prepare('SELECT id FROM closets WHERE closet_key = ?').get(closetKey)) as
      | { id?: number }
      | undefined;
    if (existing?.id) return Number(existing.id);
    await db
      .prepare("INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, 'shared', 'Shared', ?)")
      .run(closetKey, ownerId);
    const row = (await db.prepare('SELECT id FROM closets WHERE closet_key = ?').get(closetKey)) as { id: number };
    return Number(row.id);
  }

  async function deleteAccount(token: string) {
    return fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(await deletionBody(baseUrl, token)),
    });
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter({ outboxDir: path.join(tmpDir, 'outbox') }));
    await new Promise<void>((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
        resolve();
      });
      server = listener;
    });
  });

  after(async () => {
    for (const target of cacheFilesToCleanup) fs.rmSync(target, { recursive: true, force: true });
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof dbMod.closeAndFlushDatabase === 'function') dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('erases director cache, invitations addressed to the user, and the user-named VTON render cache', async () => {
    const inviter = await registerMember('erasure_gap_inviter@example.com', 'Inviter');
    const member = await registerMember('erasure_gap_member@example.com', 'Member');
    const nowIso = new Date().toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();

    await db
      .prepare(
        `INSERT INTO daily_outfit_director_cache (cache_key, closet_owner, target_date, payload_json)
         VALUES (?, ?, '2026-12-21', '{"pick":"private"}')`
      )
      .run(`director-${member.id}`, member.defaultCloset);

    const sharedClosetId = await ensureClosetId(`shared_gap_${inviter.id}`, inviter.id);
    await db
      .prepare(
        `INSERT INTO closet_invitations (token_hash, closet_id, inviter_user_id, channel, invitee_email, status, expires_at)
         VALUES ('tok_gap_pending', ?, ?, 'email', ?, 'pending', ?)`
      )
      .run(sharedClosetId, inviter.id, member.email.toUpperCase(), future);
    await db
      .prepare(
        `INSERT INTO closet_invitations (token_hash, closet_id, inviter_user_id, channel, invitee_email, status, accepted_by_user_id, expires_at, accepted_at)
         VALUES ('tok_gap_accepted', ?, ?, 'email', ?, 'accepted', ?, ?, ?)`
      )
      .run(sharedClosetId, inviter.id, member.email, member.id, future, nowIso);
    await db
      .prepare(
        `INSERT INTO closet_invitations (token_hash, closet_id, inviter_user_id, channel, invitee_email, status, expires_at)
         VALUES ('tok_gap_other', ?, ?, 'email', 'someone_else@example.com', 'pending', ?)`
      )
      .run(sharedClosetId, inviter.id, future);

    const userCacheKey = `combo-${crypto.randomBytes(32).toString('hex')}`;
    const userBaseHash = crypto.randomBytes(32).toString('hex');
    const userBaseFile = path.join(dbMod.DATA_DIR, 'vton-cache', `base-${userBaseHash}.json`);
    const otherCacheKey = `base-${crypto.randomBytes(32).toString('hex')}`;
    const cacheDir = path.join(dbMod.DATA_DIR, 'vton-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const userCacheFile = path.join(cacheDir, `${userCacheKey}.json`);
    const otherCacheFile = path.join(cacheDir, `${otherCacheKey}.json`);
    cacheFilesToCleanup.push(userCacheFile, otherCacheFile);
    fs.writeFileSync(userCacheFile, '{"dataUrl":"data:image/png;base64,AAAA"}');
    fs.writeFileSync(otherCacheFile, '{"dataUrl":"data:image/png;base64,BBBB"}');
    cacheFilesToCleanup.push(userBaseFile);
    fs.writeFileSync(userBaseFile, '{"dataUrl":"data:image/png;base64,CCCC"}');
    await db
      .prepare(
        `INSERT INTO vton_jobs (id, user_id, status, payload_hash, result_json, created_at, updated_at)
         VALUES ('vton_job_gap', ?, 'completed', 'hash_gap', ?, ?, ?)`
      )
      .run(member.id, JSON.stringify({ ok: true, cacheKey: userCacheKey, baseHash: userBaseHash, cacheKeyLabel: 'not-a-key' }), nowIso, nowIso);

    await telemetryMod.recordVtonTelemetryEvent(db, { feature: 'vton_preview', userId: member.id, durationMs: 10 });
    await telemetryMod.recordVtonTelemetryEvent(db, { feature: 'vton_preview', userId: inviter.id, durationMs: 10 });

    const delRes = await deleteAccount(member.token);
    assert.equal(delRes.status, 200);

    const director = await db
      .prepare('SELECT id FROM daily_outfit_director_cache WHERE closet_owner = ?')
      .get(member.defaultCloset);
    assert.equal(director, undefined, 'daily outfit director cache for the deleted closet must be erased');

    const invites = (await db
      .prepare('SELECT token_hash, invitee_email, accepted_by_user_id FROM closet_invitations ORDER BY token_hash')
      .all()) as Array<{ token_hash: string; invitee_email: string | null; accepted_by_user_id: number | null }>;
    const byToken = new Map(invites.map((row) => [row.token_hash, row]));
    assert.equal(byToken.has('tok_gap_pending'), false, 'pending invite to the deleted email must be removed');
    assert.equal(byToken.get('tok_gap_accepted')?.invitee_email, null);
    assert.equal(byToken.get('tok_gap_accepted')?.accepted_by_user_id, null);
    assert.equal(byToken.get('tok_gap_other')?.invitee_email, 'someone_else@example.com');

    assert.equal(fs.existsSync(userCacheFile), false, 'VTON render named by the user job must be deleted');
    assert.equal(fs.existsSync(userBaseFile), false, 'the user base-model render must be deleted');
    assert.equal(fs.existsSync(otherCacheFile), true, 'unrelated VTON cache entries must stay');

    assert.equal(telemetryMod.forgetVtonTelemetryUser(member.id), 0, 'in-memory telemetry for the user is gone');
    assert.equal(telemetryMod.forgetVtonTelemetryUser(inviter.id), 1, 'other users keep their telemetry');
  });

  it('erases owner-scoped u-<id> VTON caches (direct and jobs routes, disk and RAM) on account deletion while keeping sibling prefixes', async () => {
    // The test files run side by side and share data/vton-cache: a member number of its own keeps
    // another file's deleted member from sweeping these fixtures.
    await db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = 'users'").run(700_000 + process.pid);
    const member = await registerMember('erasure_scoped_owner@example.com', 'ScopedOwner');
    const nowIso = new Date().toISOString();
    const cacheDir = path.join(dbMod.DATA_DIR, 'vton-cache');
    const ownerPrefix = vtonCacheMod.resolveVtonCacheOwnerPrefix(member.id);
    assert.ok(ownerPrefix, 'owner prefix resolves for signed-in member');
    assert.equal(ownerPrefix, `u-${member.id}`);

    const siblingPrefixes = [`${ownerPrefix}2`, `${ownerPrefix}-extra`];

    const writeScopedFixture = (prefix: string, kind: 'combo' | 'base', hashHex: string) => {
      const cacheKey = vtonCacheMod.buildOwnerVtonCacheKey(prefix, `${kind}-${hashHex}`);
      const dirPath = path.join(cacheDir, prefix);
      const filePath = path.join(dirPath, `${kind}-${hashHex}.json`);
      fs.mkdirSync(dirPath, { recursive: true });
      cacheFilesToCleanup.push(dirPath);
      vtonCacheMod.setCacheEntry(cacheKey, {
        kind,
        model: 'mock-model',
        dataUrl: TINY_PNG_DATA_URL,
      });
      // Ensure the fixture exists on disk even if disk cache directory was lazily created.
      fs.writeFileSync(
        filePath,
        JSON.stringify({
          cacheKey,
          kind,
          model: 'mock-model',
          createdAt: Date.now(),
          dataUrl: TINY_PNG_DATA_URL,
        })
      );
      return { cacheKey, filePath };
    };

    const jobComboHash = crypto.randomBytes(32).toString('hex');
    const jobBaseHash = crypto.randomBytes(32).toString('hex');
    const directComboHash = crypto.randomBytes(32).toString('hex');
    const foreignComboHash = crypto.randomBytes(32).toString('hex');

    const memberJobCombo = writeScopedFixture(ownerPrefix, 'combo', jobComboHash);
    const memberJobBase = writeScopedFixture(ownerPrefix, 'base', jobBaseHash);
    const memberDirectCombo = writeScopedFixture(ownerPrefix, 'combo', directComboHash);
    const siblingFixtures = siblingPrefixes.map((prefix) => ({
      prefix,
      ...writeScopedFixture(prefix, 'combo', crypto.randomBytes(32).toString('hex')),
    }));
    const foreignKey = vtonCacheMod.buildOwnerVtonCacheKey(
      siblingPrefixes[0],
      `combo-${foreignComboHash}`
    );

    await db
      .prepare(
        `INSERT INTO vton_jobs (id, user_id, status, payload_hash, result_json, created_at, updated_at)
         VALUES (?, ?, 'completed', 'hash_scoped', ?, ?, ?)`
      )
      .run(
        `vton_job_scoped_${member.id}`,
        member.id,
        JSON.stringify({
          ok: true,
          cacheKey: memberJobCombo.cacheKey,
          baseHash: jobBaseHash,
          otherCacheKey: foreignKey,
        }),
        nowIso,
        nowIso
      );

    const collected = await erasureHelpersMod.collectUserVtonCacheKeys(member.id);
    assert.ok(collected.includes(memberJobCombo.cacheKey), 'collects own u-<id>/combo key');
    assert.ok(collected.includes(memberJobBase.cacheKey), 'collects own u-<id>/base key from baseHash');
    assert.equal(collected.includes(foreignKey), false, 'never collects another member scoped key');

    const delRes = await deleteAccount(member.token);
    assert.equal(delRes.status, 200);

    try {
      for (const target of [memberJobCombo, memberJobBase, memberDirectCombo]) {
        assert.equal(fs.existsSync(target.filePath), false, `${target.cacheKey} deleted from disk`);
        assert.equal(
          await vtonCacheMod.getCacheEntryAsync(target.cacheKey),
          null,
          `${target.cacheKey} evicted from memory`
        );
      }
      for (const sibling of siblingFixtures) {
        assert.equal(fs.existsSync(sibling.filePath), true, `${sibling.prefix} kept on disk`);
        assert.ok(
          // These ids are invented, so say that they exist: only the sweep is tested here.
          await vtonCacheMod.getCacheEntryAsync(sibling.cacheKey, { memberExists: async () => true }),
          `${sibling.prefix} kept in memory`
        );
      }
    } finally {
      for (const prefix of siblingPrefixes) {
        vtonCacheMod.invalidateVtonCacheByOwnerPrefix(prefix);
      }
    }
  });

  it('allows only u-<id>/(combo|base)-<64hex>.json slashes in the deletion queue and keeps refusing traversal, backslash, and absolute paths', async () => {
    const hash = crypto.randomBytes(32).toString('hex');
    const cases: Array<{ name: string; rawKey: string; expected: string[] }> = [
      { name: 'flat combo key', rawKey: `combo-${hash}`, expected: [`vton-cache/combo-${hash}.json`] },
      {
        name: 'owner-scoped combo key without .json',
        rawKey: `u-1/combo-${hash}`,
        expected: [`vton-cache/u-1/combo-${hash}.json`],
      },
      {
        name: 'owner-scoped base key with .json',
        rawKey: `u-1/base-${hash}.json`,
        expected: [`vton-cache/u-1/base-${hash}.json`],
      },
      { name: 'dot-dot traversal', rawKey: `u-1/../u-12/combo-${hash}`, expected: [] },
      { name: 'backslash separator', rawKey: `u-1\\combo-${hash}`, expected: [] },
      { name: 'leading slash absolute path', rawKey: `/u-1/combo-${hash}`, expected: [] },
      { name: 'non-owner folder', rawKey: `closet_1/combo-${hash}`, expected: [] },
      { name: 'nested extra segment', rawKey: `u-1/combo-${hash}/extra`, expected: [] },
      { name: 'wrong filename shape', rawKey: 'u-1/other.json', expected: [] },
    ];

    for (const tc of cases) {
      const actual = pendingDeletionMod.buildPendingStorageKeys({ vtonCacheKeys: [tc.rawKey] });
      assert.deepEqual(actual, tc.expected, tc.name);
    }

    const deletedCalls: string[] = [];
    const mockStorage = {
      deleteVtonCacheKey: async (key: string) => {
        deletedCalls.push(key);
      },
    };
    const directKeys = [
      `vton-cache/u-1/combo-${hash}.json`,
      `vton-cache/u-1/../u-12/combo-${hash}.json`,
      `vton-cache/u-1\\combo-${hash}.json`,
      `vton-cache//u-1/combo-${hash}.json`,
      `vton-cache/closet_1/combo-${hash}.json`,
    ];
    await pendingDeletionMod.processPendingStorageDeletionKeys(db, directKeys, {
      storage: mockStorage,
    });
    assert.deepEqual(deletedCalls, [`u-1/combo-${hash}.json`]);
  });

  it('prefix sweep removes u-1 caches in local folder, cloud bucket, and RAM while keeping u-12 and u-1-extra', async () => {
    const localCacheDir = path.join(tmpDir, 'prefix-sweep-cache');
    const h1 = crypto.randomBytes(32).toString('hex');
    const h2 = crypto.randomBytes(32).toString('hex');
    const h12 = crypto.randomBytes(32).toString('hex');
    const hExtra = crypto.randomBytes(32).toString('hex');

    const entries = [
      { prefix: 'u-1', kind: 'combo' as const, hash: h1, expectDeleted: true },
      { prefix: 'u-1', kind: 'base' as const, hash: h2, expectDeleted: true },
      { prefix: 'u-12', kind: 'combo' as const, hash: h12, expectDeleted: false },
      { prefix: 'u-1-extra', kind: 'combo' as const, hash: hExtra, expectDeleted: false },
    ];

    const cloudObjects = new Map<string, string>();
    const listPrefixes: string[] = [];
    const fakeStorageClient = {
      bucket: () => ({
        getFiles: async ({ prefix }: { prefix: string }) => {
          listPrefixes.push(prefix);
          return [
            Array.from(cloudObjects.keys())
              .filter((name) => name.startsWith(prefix))
              .map((name) => ({
                name,
                delete: async () => {
                  cloudObjects.delete(name);
                },
              })),
          ];
        },
        file: (name: string) => ({
          delete: async () => {
            cloudObjects.delete(name);
          },
        }),
      }),
    };

    const adapter = storageAdapterMod.createStorageAdapter({
      vtonCacheDir: localCacheDir,
      scratchBucket: 'test-scratch-bucket',
      storageClient: fakeStorageClient,
    });

    // A member-scoped picture is kept only while that member exists.
    for (const id of [1, 12]) {
      await db
        .prepare(
          `INSERT INTO users (id, username, email, password_hash, display_name, role, default_closet)
           VALUES (?, ?, ?, 'x', 'Sweep', 'member', 'sweep') ON CONFLICT DO NOTHING`
        )
        .run(id, `sweep_${id}`, `sweep_${id}@example.com`);
    }

    for (const item of entries) {
      const cacheKey = `${item.prefix}/${item.kind}-${item.hash}`;
      const localPath = path.join(localCacheDir, item.prefix, `${item.kind}-${item.hash}.json`);
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, '{}');
      cloudObjects.set(`vton-cache/${cacheKey}.json`, '{}');
      await vtonCacheMod.setCacheEntry(cacheKey, {
        kind: item.kind,
        model: 'mock-model',
        dataUrl: TINY_PNG_DATA_URL,
      });
      // Remove the mirror copy written to the shared DATA_DIR cache so memory assertions test memCache directly.
      const defaultDirPath = path.join(dbMod.DATA_DIR, 'vton-cache', item.prefix);
      cacheFilesToCleanup.push(defaultDirPath);
      fs.rmSync(path.join(defaultDirPath, `${item.kind}-${item.hash}.json`), { force: true });
    }

    assert.ok(
      await vtonCacheMod.getCacheEntryAsync(`u-1/combo-${h1}`),
      'u-1 combo cache entry is warm in memory before sweep'
    );

    const keys = pendingDeletionMod.buildPendingStorageKeys({
      vtonOwnerPrefixes: [vtonCacheMod.resolveVtonCacheOwnerPrefix(1)],
    });
    assert.deepEqual(keys, ['vton-cache-prefix/u-1']);

    try {
      await pendingDeletionMod.processPendingStorageDeletionKeys(db, keys, { storage: adapter });
      assert.deepEqual(listPrefixes, ['vton-cache/u-1/']);

      for (const item of entries) {
        const cacheKey = `${item.prefix}/${item.kind}-${item.hash}`;
        const localPath = path.join(localCacheDir, item.prefix, `${item.kind}-${item.hash}.json`);
        assert.equal(
          fs.existsSync(localPath),
          !item.expectDeleted,
          `local ${cacheKey} deleted=${item.expectDeleted}`
        );
        assert.equal(
          cloudObjects.has(`vton-cache/${cacheKey}.json`),
          !item.expectDeleted,
          `cloud ${cacheKey} deleted=${item.expectDeleted}`
        );
        assert.equal(
          Boolean(await vtonCacheMod.getCacheEntryAsync(cacheKey)),
          item.prefix === 'u-12', // 'u-1-extra' is no member, so it is never kept in memory
          `memory ${cacheKey} deleted=${item.expectDeleted}`
        );
      }
    } finally {
      vtonCacheMod.invalidateVtonCacheByOwnerPrefix('u-12');
      vtonCacheMod.invalidateVtonCacheByOwnerPrefix('u-1-extra');
    }
  });

  it('invalidates only the single broken VTON cache entry across memory, disk, and cloud storage and logs failed cloud deletes', async () => {
    const brokenHash = crypto.randomBytes(32).toString('hex');
    const otherHash = crypto.randomBytes(32).toString('hex');
    const brokenKey = `combo-${brokenHash}`;
    const otherKey = `combo-${otherHash}`;
    const cacheDir = path.join(dbMod.DATA_DIR, 'vton-cache');
    const brokenDiskFile = path.join(cacheDir, `${brokenKey}.json`);
    const otherDiskFile = path.join(cacheDir, `${otherKey}.json`);
    cacheFilesToCleanup.push(brokenDiskFile, otherDiskFile);

    const cloudObjects = new Map<string, string>();
    const deletedCloudObjects: string[] = [];
    let listCalls = 0;
    let shouldFailDelete = false;
    const fakeStorageClient = {
      bucket: () => ({
        getFiles: async () => {
          listCalls += 1;
          throw new Error('must_not_list_storage_bucket');
        },
        file: (name: string) => ({
          save: async (buf: Buffer) => {
            cloudObjects.set(name, buf.toString('utf8'));
          },
          exists: async () => [cloudObjects.has(name)],
          download: async () => [Buffer.from(cloudObjects.get(name) || '', 'utf8')],
          delete: async () => {
            deletedCloudObjects.push(name);
            if (shouldFailDelete) {
              throw new Error('cloud_delete_boom');
            }
            cloudObjects.delete(name);
          },
        }),
      }),
    };

    const adapter = storageAdapterMod.createStorageAdapter({
      scratchBucket: 'test-scratch-bucket',
      storageClient: fakeStorageClient,
    });

    const createdAt = Date.now();
    const brokenPayload = JSON.stringify({
      cacheKey: brokenKey,
      kind: 'combo',
      model: 'mock-model',
      createdAt,
      dataUrl: TINY_PNG_DATA_URL,
    });
    const otherPayload = JSON.stringify({
      cacheKey: otherKey,
      kind: 'combo',
      model: 'mock-model',
      createdAt,
      dataUrl: TINY_PNG_DATA_URL,
    });

    vtonCacheMod.setCacheEntry(brokenKey, {
      kind: 'combo',
      model: 'mock-model',
      dataUrl: TINY_PNG_DATA_URL,
    });
    vtonCacheMod.setCacheEntry(otherKey, {
      kind: 'combo',
      model: 'mock-model',
      dataUrl: TINY_PNG_DATA_URL,
    });
    cloudObjects.set(`vton-cache/${brokenKey}.json`, brokenPayload);
    cloudObjects.set(`vton-cache/${otherKey}.json`, otherPayload);

    const warnLines: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnLines.push(args.map((a) => String(a)).join(' '));
    };
    try {
      const removed = await vtonCacheMod.invalidateVtonCacheEntryAsync(brokenKey, {
        storage: adapter,
      });
      assert.equal(removed, true);
      assert.equal(listCalls, 0, 'must delete only the single cache entry without listing');
      assert.deepEqual(deletedCloudObjects, [`vton-cache/${brokenKey}.json`]);
      assert.equal(fs.existsSync(brokenDiskFile), false);
      assert.equal(cloudObjects.has(`vton-cache/${brokenKey}.json`), false);
      assert.equal(
        await vtonCacheMod.getCacheEntryAsync(brokenKey, { storage: adapter }),
        null
      );
      assert.equal(fs.existsSync(otherDiskFile), true);
      assert.equal(cloudObjects.has(`vton-cache/${otherKey}.json`), true);
      assert.ok(await vtonCacheMod.getCacheEntryAsync(otherKey, { storage: adapter }));

      // Cloud delete failure is logged and swallowed while local memory/disk are still removed.
      shouldFailDelete = true;
      deletedCloudObjects.length = 0;
      const failRemoved = await vtonCacheMod.invalidateVtonCacheEntryAsync(otherKey, {
        storage: adapter,
      });
      assert.equal(failRemoved, true);
      assert.deepEqual(deletedCloudObjects, [`vton-cache/${otherKey}.json`]);
      assert.equal(fs.existsSync(otherDiskFile), false);
      assert.equal(cloudObjects.has(`vton-cache/${otherKey}.json`), true);
      assert.match(warnLines.join('\n'), /cloud_delete_boom/);
    } finally {
      console.warn = origWarn;
      vtonCacheMod.invalidateVtonCacheEntry(brokenKey, { includeCloud: false });
      vtonCacheMod.invalidateVtonCacheEntry(otherKey, { includeCloud: false });
    }
  });

  it('waits for a cloud write still on its way before removing a broken shared entry', async () => {
    const key = `combo-${crypto.randomBytes(32).toString('hex')}`;
    const cloudKey = `${key}.json`;
    cacheFilesToCleanup.push(path.join(dbMod.DATA_DIR, 'vton-cache', cloudKey));
    const cloud = new Set<string>();
    const waiting: Array<() => void> = [];
    const storage = {
      scratchBucket: 'test-scratch-bucket',
      putVtonCache: (name: string) =>
        new Promise<void>((resolve) => {
          waiting.push(() => {
            cloud.add(name);
            resolve();
          });
        }),
      deleteVtonCacheKey: async (name: string) => cloud.delete(name),
    };
    const entry = { kind: 'combo', model: 'mock-model', dataUrl: TINY_PNG_DATA_URL };
    vtonCacheMod.setCacheEntry(key, entry, { storage });
    vtonCacheMod.setCacheEntry(key, entry, { storage });
    const removal = vtonCacheMod.invalidateVtonCacheEntryAsync(key, { storage });
    for (let i = 0; i < 2; i += 1) {
      while (!waiting.length) await new Promise((r) => setImmediate(r));
      waiting.shift()?.();
    }
    assert.equal(await removal, true);
    assert.equal(cloud.has(cloudKey), false, 'a late write must not bring the broken entry back');

    // write 1 is slow, then a delete, then a new write: the new picture must survive the delete
    vtonCacheMod.setCacheEntry(key, entry, { storage });
    const earlier = vtonCacheMod.invalidateVtonCacheEntryAsync(key, { storage });
    vtonCacheMod.setCacheEntry(key, entry, { storage });
    for (let i = 0; i < 2; i += 1) {
      while (!waiting.length) await new Promise((r) => setImmediate(r));
      assert.equal(waiting.length, 1, 'work on one key never overlaps');
      waiting.shift()?.();
    }
    await earlier;
    await new Promise((r) => setImmediate(r));
    assert.equal(cloud.has(cloudKey), true, 'the write asked for after the delete stays');
  });

  it('does not repopulate RAM from a slow cloud read racing with invalidation or during a pending delete', async () => {
    const key = `combo-${crypto.randomBytes(32).toString('hex')}`;
    const cloudKey = `${key}.json`;
    cacheFilesToCleanup.push(path.join(dbMod.DATA_DIR, 'vton-cache', cloudKey));
    const cloud = new Map<string, string>();
    const payload = JSON.stringify({
      cacheKey: key,
      kind: 'combo',
      model: 'mock-model',
      createdAt: Date.now(),
      dataUrl: TINY_PNG_DATA_URL,
    });
    cloud.set(cloudKey, payload);

    const pendingReads: Array<() => void> = [];
    const pendingDeletes: Array<() => void> = [];
    let readCalls = 0;
    const storage = {
      scratchBucket: 'test-scratch-bucket',
      getVtonCache: (name: string) => {
        readCalls += 1;
        const snapshot = cloud.get(name);
        return new Promise<Buffer | null>((resolve) => {
          pendingReads.push(() => {
            resolve(snapshot ? Buffer.from(snapshot, 'utf8') : null);
          });
        });
      },
      deleteVtonCacheKey: (name: string) =>
        new Promise<boolean>((resolve) => {
          pendingDeletes.push(() => resolve(cloud.delete(name)));
        }),
    };

    try {
      // 1. Slow cloud read begins before invalidation and finishes after invalidation completes.
      const slowRead = vtonCacheMod.getCacheEntryAsync(key, { storage });
      while (!pendingReads.length) await new Promise((r) => setImmediate(r));

      const removal = vtonCacheMod.invalidateVtonCacheEntryAsync(key, { storage });
      while (!pendingDeletes.length) await new Promise((r) => setImmediate(r));

      // 2. A read starting while the cloud delete is still pending must be a miss without hitting cloud.
      const callsBeforePending = readCalls;
      assert.equal(await vtonCacheMod.getCacheEntryAsync(key, { storage }), null);
      assert.equal(readCalls, callsBeforePending, 'read during pending delete must not start a cloud read');

      // Finish the cloud delete first, then let the pre-invalidation read resolve with its stale snapshot.
      pendingDeletes.shift()?.();
      assert.equal(await removal, true);
      pendingReads.shift()?.();
      assert.equal(await slowRead, null, 'stale slow cloud read must not return as a hit');

      // Confirm RAM stayed empty (storage without cloud read must still miss).
      const noCloudStorage = { scratchBucket: '' };
      assert.equal(
        await vtonCacheMod.getCacheEntryAsync(key, { storage: noCloudStorage }),
        null,
        'stale slow cloud read must not refill RAM'
      );

      // 3. A normal cloud read after invalidation still fills RAM.
      cloud.set(cloudKey, payload);
      const normalRead = vtonCacheMod.getCacheEntryAsync(key, { storage });
      while (!pendingReads.length) await new Promise((r) => setImmediate(r));
      pendingReads.shift()?.();
      const normalHit = await normalRead;
      assert.ok(normalHit, 'normal cloud read returns a hit');
      assert.equal(normalHit.dataUrl, TINY_PNG_DATA_URL);
      assert.ok(
        await vtonCacheMod.getCacheEntryAsync(key, { storage: noCloudStorage }),
        'normal cloud read fills RAM'
      );
    } finally {
      while (pendingReads.length) pendingReads.shift()?.();
      while (pendingDeletes.length) pendingDeletes.shift()?.();
      vtonCacheMod.invalidateVtonCacheEntry(key, { includeCloud: false });
    }
  });
});
