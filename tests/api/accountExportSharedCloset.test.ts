// API regression tests for GET /api/account/export with shared closets
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-acct-export-shared-'));
const isolatedDbPath = path.join(tmpDir, 'acct-export-shared.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod, closetMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/closetService.js'),
]);

interface MemberCtx {
  id: number;
  token: string;
  defaultCloset: string;
  email: string;
  displayName: string;
}

interface ExportBackup {
  user: { id: number };
  summary: {
    garmentCount: number;
    sharedClosetGarmentCount: number;
    outfitCount: number;
    wearLogCount: number;
    packingListCount: number;
    notIncluded?: string[];
    unknownOwnerGarmentsNotIncluded?: number;
    mayIncludeOtherMembers?: string[];
  };
  garments: Array<{
    id: number;
    name: string;
    closet_owner: string;
    owner_user_id: number | null;
  }>;
  outfits: Array<{ id: number; title: string; closet_owner: string }>;
  wearLogs: Array<{ id: number; note: string; closet_owner: string }>;
  packingLists: Array<{ id: number; title: string; closet_owner: string }>;
  garmentLifeEvents: Array<{
    id: string;
    garmentId: number;
    kind: string;
    note?: string;
    cost?: number | null;
  }>;
}

describe('API: Account Export with Shared Closets', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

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
      email,
      displayName,
    };
  }

  async function insertGarment(
    closetOwner: string,
    name: string,
    ownerUserId: number | null,
    ownershipScope: 'personal' | 'shared' = 'personal'
  ): Promise<number> {
    const res = await dbMod.default
      .prepare(
        `INSERT INTO garments (
           closet_owner, name, category, subcategory, color_name, color_hex,
           image_url, status, owner_user_id, ownership_scope
         ) VALUES (?, ?, 'outer', 'coat', '블랙', '#111111', '/seed/st-01-black-oversized-bomber.webp', 'active', ?, ?)`
      )
      .run(closetOwner, name, ownerUserId, ownershipScope);
    return Number(res.lastInsertRowid);
  }

  async function fetchExport(token: string): Promise<{ backup: ExportBackup; rawJson: string }> {
    const res = await fetch(`${baseUrl}/api/account/export`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const rawJson = await res.text();
    const parsed = JSON.parse(rawJson) as { ok: boolean; backup: ExportBackup };
    assert.equal(parsed.ok, true);
    return { backup: parsed.backup, rawJson };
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

  it('includes own items and own life events from active shared closets, omits others, untagged items, left closets, and shared non-garment tables', async () => {
    const member = await registerMember('export_member_1@example.com', 'ExportMemberOne');
    const partner = await registerMember('export_partner_1@example.com', 'SecretPartnerLabel');
    const memberRow = await dbMod.default.prepare('SELECT * FROM users WHERE id = ?').get(member.id);
    const partnerRow = await dbMod.default.prepare('SELECT * FROM users WHERE id = ?').get(partner.id);
    assert.ok(memberRow && partnerRow);

    const activeShared = await closetMod.createSharedCloset(dbMod.default, partnerRow, {
      name: 'Active Shared Closet',
    });
    await dbMod.default
      .prepare(
        `INSERT INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'editor', ?)`
      )
      .run(activeShared.id, member.id, member.displayName);

    const leftShared = await closetMod.createSharedCloset(dbMod.default, partnerRow, {
      name: 'Left Shared Closet',
    });
    await dbMod.default
      .prepare(
        `INSERT INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'editor', ?)`
      )
      .run(leftShared.id, member.id, member.displayName);

    const personalItemId = await insertGarment(member.defaultCloset, 'Personal Trench', member.id);
    const mySharedItemId = await insertGarment(activeShared.closet_key, 'My Shared Coat', member.id);
    const partnerSharedItemId = await insertGarment(
      activeShared.closet_key,
      'Partner Shared Blazer',
      partner.id
    );
    await insertGarment(activeShared.closet_key, 'Untagged Shared Jacket', null);
    await insertGarment(activeShared.closet_key, 'Untagged Shared Vest', null);
    await insertGarment(leftShared.closet_key, 'Left Closet Coat', member.id, 'shared');

    const leaveRes = await closetMod.leaveSharedCloset(
      dbMod.default,
      memberRow,
      leftShared.closet_key
    );
    assert.equal(leaveRes.ok, true);

    await dbMod.default
      .prepare(
        `INSERT INTO outfits (closet_owner, title, item_ids) VALUES (?, 'Personal Outfit', ?)`
      )
      .run(member.defaultCloset, JSON.stringify([personalItemId]));
    await dbMod.default
      .prepare(
        `INSERT INTO outfits (closet_owner, title, item_ids) VALUES (?, 'Shared Outfit', ?)`
      )
      .run(activeShared.closet_key, JSON.stringify([mySharedItemId]));
    await dbMod.default
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, item_ids, note) VALUES (?, '2026-12-20', ?, 'Personal Wear')`
      )
      .run(member.defaultCloset, JSON.stringify([personalItemId]));
    await dbMod.default
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, item_ids, note) VALUES (?, '2026-12-21', ?, 'Shared Wear')`
      )
      .run(activeShared.closet_key, JSON.stringify([mySharedItemId]));
    await dbMod.default
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, start_date, end_date) VALUES (?, 'Personal Trip', '2026-12-22', '2026-12-24')`
      )
      .run(member.defaultCloset);
    await dbMod.default
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, start_date, end_date) VALUES (?, 'Shared Trip', '2026-12-25', '2026-12-27')`
      )
      .run(activeShared.closet_key);

    await dbMod.default
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev-own-shared', ?, ?, 'wash', '2026-12-20', 'dry_clean', 'My note', 8000, ?)`
      )
      .run(mySharedItemId, activeShared.closet_key, member.id);
    await dbMod.default
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev-other-on-mine', ?, ?, 'wash', '2026-12-21', 'home', 'Partner secret note', 3000, ?)`
      )
      .run(mySharedItemId, activeShared.closet_key, partner.id);
    await dbMod.default
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES ('ev-other-garment', ?, ?, 'wash', '2026-12-21', 'hand', 'Other garment note', 5000, ?)`
      )
      .run(partnerSharedItemId, activeShared.closet_key, partner.id);

    const { backup, rawJson } = await fetchExport(member.token);
    const garmentNames = backup.garments.map((g) => g.name).sort();
    assert.deepEqual(garmentNames, ['My Shared Coat', 'Personal Trench']);
    assert.equal(
      backup.garments.some((g) => g.owner_user_id === partner.id),
      false
    );

    assert.deepEqual(
      backup.outfits.map((o) => o.title),
      ['Personal Outfit']
    );
    assert.deepEqual(
      backup.wearLogs.map((w) => w.note),
      ['Personal Wear']
    );
    assert.deepEqual(
      backup.packingLists.map((p) => p.title),
      ['Personal Trip']
    );

    assert.deepEqual(
      backup.garmentLifeEvents.map((ev) => ev.id),
      ['ev-own-shared']
    );
    assert.equal(backup.garmentLifeEvents[0].note, 'My note');
    assert.equal(backup.garmentLifeEvents[0].cost, 8000);

    assert.equal(backup.summary.garmentCount, backup.garments.length);
    assert.equal(backup.summary.sharedClosetGarmentCount, 1);
    assert.equal(backup.summary.outfitCount, backup.outfits.length);
    assert.equal(backup.summary.wearLogCount, backup.wearLogs.length);
    assert.equal(backup.summary.packingListCount, backup.packingLists.length);
    assert.deepEqual(backup.summary.notIncluded, [
      'sharedClosetOutfits',
      'sharedClosetWearLogs',
      'sharedClosetPackingLists',
    ]);
    assert.equal(backup.summary.unknownOwnerGarmentsNotIncluded, 2);
    assert.equal(backup.summary.mayIncludeOtherMembers, undefined);

    assert.equal(rawJson.includes(partner.displayName), false);
    assert.equal(rawJson.includes(partner.email), false);
    assert.equal(rawJson.includes('Partner secret note'), false);
    assert.equal(rawJson.includes('Other garment note'), false);
  });

  it('keeps default_closet rows when default_closet is shared but excludes another user garments', async () => {
    const owner = await registerMember('export_default_owner@example.com', 'DefaultOwner');
    const partner = await registerMember('export_default_partner@example.com', 'DefaultPartnerSecret');
    const ownerClosetRow = await dbMod.default
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset);
    assert.ok(ownerClosetRow?.id);

    await dbMod.default
      .prepare(`UPDATE closets SET closet_type = 'shared' WHERE id = ?`)
      .run(ownerClosetRow.id);
    await dbMod.default
      .prepare(
        `INSERT INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'editor', ?)`
      )
      .run(ownerClosetRow.id, partner.id, partner.displayName);

    const ownItemId = await insertGarment(owner.defaultCloset, 'Owner Tagged Coat', owner.id);
    await insertGarment(owner.defaultCloset, 'Owner Untagged Legacy Coat', null);
    await insertGarment(owner.defaultCloset, 'Partner Added Jacket', partner.id);
    await dbMod.default
      .prepare(
        `INSERT INTO outfits (closet_owner, title, item_ids) VALUES (?, 'Default Closet Outfit', ?)`
      )
      .run(owner.defaultCloset, JSON.stringify([ownItemId]));

    const { backup, rawJson } = await fetchExport(owner.token);
    assert.deepEqual(
      backup.garments.map((g) => g.name).sort(),
      ['Owner Tagged Coat', 'Owner Untagged Legacy Coat']
    );
    assert.deepEqual(
      backup.outfits.map((o) => o.title),
      ['Default Closet Outfit']
    );
    assert.equal(backup.summary.garmentCount, 2);
    assert.equal(backup.summary.sharedClosetGarmentCount, 2);
    assert.equal(backup.summary.outfitCount, 1);
    assert.equal(backup.summary.wearLogCount, 0);
    assert.equal(backup.summary.packingListCount, 0);
    assert.equal(backup.summary.notIncluded, undefined);
    assert.equal(backup.summary.unknownOwnerGarmentsNotIncluded, undefined);
    assert.deepEqual(backup.summary.mayIncludeOtherMembers, [
      'outfits',
      'wearLogs',
      'packingLists',
    ]);
    assert.equal(
      backup.garments.some((g) => g.owner_user_id === partner.id),
      false
    );
    assert.equal(rawJson.includes(partner.displayName), false);
    assert.equal(rawJson.includes(partner.email), false);
  });

  it('re-checks closet membership inside the shared garment and unknown-owner queries so concurrent removal cannot leak', async () => {
    const member = await registerMember('export_race_member@example.com', 'RaceMember');
    const partner = await registerMember('export_race_partner@example.com', 'RacePartnerSecret');
    const partnerRow = await dbMod.default.prepare('SELECT * FROM users WHERE id = ?').get(partner.id);
    assert.ok(partnerRow);

    const raceShared = await closetMod.createSharedCloset(dbMod.default, partnerRow, {
      name: 'Race Shared Closet',
    });
    await dbMod.default
      .prepare(
        `INSERT INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'editor', ?)`
      )
      .run(raceShared.id, member.id, member.displayName);

    await insertGarment(raceShared.closet_key, 'Race Shared Coat', member.id);
    await insertGarment(raceShared.closet_key, 'Race Untagged Coat', null);

    const originalPrepare = dbMod.default.prepare.bind(dbMod.default);
    let deletedDuringExport = false;
    let sawJoinedGarmentQuery = false;
    let sawJoinedUnknownCountQuery = false;
    dbMod.default.prepare = (sql: string) => {
      const stmt = originalPrepare(sql);
      if (
        sql.includes('FROM closet_members') &&
        sql.includes("c.closet_type = 'shared'") &&
        !deletedDuringExport
      ) {
        return {
          ...stmt,
          all: async (...args: unknown[]) => {
            const rows = await stmt.all(...args);
            await originalPrepare(
              'DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?'
            ).run(raceShared.id, member.id);
            deletedDuringExport = true;
            return rows;
          },
        };
      }
      if (
        sql.includes('FROM garments') &&
        sql.includes('JOIN closet_members') &&
        sql.includes('g.owner_user_id = ?')
      ) {
        sawJoinedGarmentQuery = true;
      }
      if (
        sql.includes('FROM garments') &&
        sql.includes('JOIN closet_members') &&
        sql.includes('g.owner_user_id IS NULL')
      ) {
        sawJoinedUnknownCountQuery = true;
      }
      return stmt;
    };

    try {
      const { backup, rawJson } = await fetchExport(member.token);
      assert.equal(deletedDuringExport, true);
      assert.equal(sawJoinedGarmentQuery, true);
      assert.equal(sawJoinedUnknownCountQuery, true);
      assert.deepEqual(backup.garments, []);
      assert.equal(backup.summary.garmentCount, 0);
      assert.equal(backup.summary.sharedClosetGarmentCount, 0);
      assert.equal(backup.summary.unknownOwnerGarmentsNotIncluded, undefined);
      assert.equal(backup.summary.mayIncludeOtherMembers, undefined);
      assert.equal(rawJson.includes(partner.displayName), false);
      assert.equal(rawJson.includes(partner.email), false);
    } finally {
      dbMod.default.prepare = originalPrepare;
    }
  });
});
