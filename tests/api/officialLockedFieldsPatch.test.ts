import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const ISOLATED_TEST_DB_PATH = path.join(
  os.tmpdir(),
  `ainventory-locked-fields-patch-${Date.now()}-${Math.random().toString(16).slice(2)}.db`
);
process.env.AINVENTORY_DB_PATH = ISOLATED_TEST_DB_PATH;
process.env.FORCE_SQLJS = '1';

const {
  clearOfficialSnapshotStoreForTests,
  issueOfficialSnapshotToken,
  normalizeSnapshotPayload,
} = await import('../../server/officialAcquisitionService.js');
const { translateSqlForPostgres } = await import('../../server/dbAdapter.js');

describe('GE4 PATCH enforcement with per-field locked_fields_json', () => {
  let server: ReturnType<express.Express['listen']> | null = null;
  let baseUrl = '';
  let userToken = '';
  let userId = 0;
  let userPersonalCloset = '';
  let userWishlistCloset = '';
  let closeDbFn: (() => void) | null = null;
  let dbRef: any = null;

  before(async () => {
    const dbMod = await import('../../server/db.js');
    const apiMod = await import('../../server/api.js');
    const closetMod = await import('../../server/closetService.js');
    const rbacMod = await import('../../server/rbac.js');
    dbRef = dbMod.default;
    closeDbFn = dbMod.closeAndFlushDatabase;
    await dbMod.initDb();

    userToken = `tok_lock_fields_${Date.now()}`;
    const pw = dbMod.hashPassword('TestPassword!123');
    const res = await dbRef
      .prepare(
        `INSERT INTO users (username, email, display_name, password_hash, role, default_closet, gender)
         VALUES (?, ?, ?, ?, 'member', ?, 'male')`
      )
      .run('lock_tester', 'lock@example.com', 'lock_tester', pw, 'closet_lock_tester');
    userId = Number(res.lastInsertRowid);
    await rbacMod.assignUserRole(dbRef, userId, 'member');
    const uRow = await dbRef.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const ensured = await closetMod.ensureUserPersonalAndWishlistClosets(dbRef, uRow);
    userPersonalCloset =
      ensured?.personalCloset?.closetKey ||
      ensured?.personalCloset?.closet_key ||
      'closet_lock_tester';
    userWishlistCloset =
      ensured?.wishlistCloset?.closetKey ||
      ensured?.wishlistCloset?.closet_key ||
      closetMod.buildWishlistClosetKey(userId) ||
      `wishlist_u${userId}`;
    await dbRef
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(userToken, userId, new Date(Date.now() + 86400 * 1000).toISOString());

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', apiMod.createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}/api`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    clearOfficialSnapshotStoreForTests();
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    try {
      closeDbFn?.();
    } catch {
      // ignore temp db flush errors
    }
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${ISOLATED_TEST_DB_PATH}${suffix}`;
      if (fs.existsSync(target)) {
        fs.rmSync(target, { force: true });
      }
    }
  });

  it('translates the additive locked_fields_json migration idempotently for Postgres', () => {
    const pgSql = translateSqlForPostgres(
      'ALTER TABLE garments ADD COLUMN locked_fields_json TEXT DEFAULT NULL'
    );
    assert.match(pgSql, /ALTER TABLE garments ADD COLUMN IF NOT EXISTS locked_fields_json TEXT DEFAULT NULL/i);
  });

  it('locks only official fields on PATCH and lets a member edit a typed size or missing field', async () => {
    const snap = normalizeSnapshotPayload(
      {
        official_name: 'Structured Wool Blazer',
        brand: 'TAGBRAND',
        category: 'outer',
        subcategory: 'blazer',
        available_sizes: ['S', 'M'],
      },
      {
        acquisitionType: 'new_offline_tag',
        officialSourceUrl: 'https://www.tagbrand.com/item/BZ-1',
      }
    ) as Record<string, any>;
    const token = issueOfficialSnapshotToken(userId, snap);

    const createRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userWishlistCloset,
        official_lookup_token: token,
        size: '95',
        size_source: 'user',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = ((await createRes.json()) as { garment: Record<string, any> }).garment;
    assert.equal(created.official_locked, true);
    assert.equal(created.size, '95');
    const storedLocked = JSON.parse(String(created.locked_fields_json));
    assert.ok(storedLocked.includes('name'));
    assert.ok(storedLocked.includes('brand'));
    assert.equal(storedLocked.includes('size'), false);
    assert.equal(storedLocked.includes('color_name'), false);

    // Unlocked typed size and missing color_name can be updated.
    const allowedPatch = await fetch(`${baseUrl}/garments/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ size: '100', color_name: '차콜' }),
    });
    assert.equal(allowedPatch.status, 200);
    const updated = ((await allowedPatch.json()) as { garment: Record<string, any> }).garment;
    assert.equal(updated.size, '100');
    assert.equal(updated.color_name, '차콜');

    // Locked name stays rejected.
    const blockedPatch = await fetch(`${baseUrl}/garments/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ name: 'Renamed Blazer' }),
    });
    assert.equal(blockedPatch.status, 403);
    const blockedJson = (await blockedPatch.json()) as { code?: string; lockedFields?: string[] };
    assert.equal(blockedJson.code, 'OFFICIAL_LOCKED_FIELD');
    assert.deepEqual(blockedJson.lockedFields, ['name']);
  });

  it('keeps legacy official rows without locked_fields_json locked except for filling an empty size', async () => {
    const insertRes = await dbRef
      .prepare(
        `INSERT INTO garments (
           closet_owner, name, category, subcategory, color_name, color_hex,
           size, image_url, fabric, official_locked, locked_fields_json, acquisition_type
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, 'new_online_url')`
      )
      .run(
        userPersonalCloset,
        'Legacy Official Coat',
        'outer',
        'coat',
        '블랙',
        '#1D1D1F',
        '',
        '/seed/black-blazer.jpg',
        'Wool'
      );
    const legacyId = Number(insertRes.lastInsertRowid);

    // Other official fields remain locked on legacy rows.
    const blockedName = await fetch(`${baseUrl}/garments/${legacyId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ name: 'Tampered Coat' }),
    });
    assert.equal(blockedName.status, 403);

    // Empty size may be filled in once.
    const fillSize = await fetch(`${baseUrl}/garments/${legacyId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ size: 'M' }),
    });
    assert.equal(fillSize.status, 200);
    const filled = ((await fillSize.json()) as { garment: Record<string, any> }).garment;
    assert.equal(filled.size, 'M');

    // Once filled, changing size on a legacy row without locked_fields_json stays locked.
    const changeSizeAgain = await fetch(`${baseUrl}/garments/${legacyId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ size: 'L' }),
    });
    assert.equal(changeSizeAgain.status, 403);
    const changedJson = (await changeSizeAgain.json()) as {
      code?: string;
      lockedFields?: string[];
    };
    assert.equal(changedJson.code, 'OFFICIAL_LOCKED_FIELD');
    assert.deepEqual(changedJson.lockedFields, ['size']);
  });

  it('GE5 (4): checks derived subcategory changes when only category is patched', async () => {
    // Valid pair (top -> outer with locked subcategory cardigan): keeps locked subcategory.
    const cardiganRes = await dbRef
      .prepare(
        `INSERT INTO garments (
           closet_owner, name, category, subcategory, color_name, color_hex,
           size, image_url, fabric, official_locked, locked_fields_json, acquisition_type
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'new_online_url')`
      )
      .run(
        userPersonalCloset,
        'Locked Subcategory Cardigan',
        'top',
        'cardigan',
        '네이비',
        '#1F2A44',
        'M',
        '/seed/navy-knit.jpg',
        'Wool',
        JSON.stringify(['subcategory'])
      );
    const cardiganId = Number(cardiganRes.lastInsertRowid);

    const validCategoryPatch = await fetch(`${baseUrl}/garments/${cardiganId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ category: 'outer' }),
    });
    assert.equal(validCategoryPatch.status, 200);
    const validUpdated = ((await validCategoryPatch.json()) as { garment: Record<string, any> })
      .garment;
    assert.equal(validUpdated.category, 'outer');
    assert.equal(validUpdated.subcategory, 'cardigan');

    // Invalid pair (outer -> bottom with locked subcategory coat): rejected with OFFICIAL_LOCKED_FIELD.
    const coatRes = await dbRef
      .prepare(
        `INSERT INTO garments (
           closet_owner, name, category, subcategory, color_name, color_hex,
           size, image_url, fabric, official_locked, locked_fields_json, acquisition_type
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'new_online_url')`
      )
      .run(
        userPersonalCloset,
        'Locked Subcategory Coat',
        'outer',
        'coat',
        '블랙',
        '#1D1D1F',
        'L',
        '/seed/black-blazer.jpg',
        'Wool',
        JSON.stringify(['subcategory'])
      );
    const coatId = Number(coatRes.lastInsertRowid);

    const invalidCategoryPatch = await fetch(`${baseUrl}/garments/${coatId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ category: 'bottom' }),
    });
    assert.equal(invalidCategoryPatch.status, 403);
    const invalidJson = (await invalidCategoryPatch.json()) as {
      code?: string;
      lockedFields?: string[];
    };
    assert.equal(invalidJson.code, 'OFFICIAL_LOCKED_FIELD');
    assert.deepEqual(invalidJson.lockedFields, ['subcategory']);

    // Sending the locked subcategory along does not make the pair valid.
    const echoedPatch = await fetch(`${baseUrl}/garments/${coatId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ category: 'bottom', subcategory: 'coat' }),
    });
    assert.equal(echoedPatch.status, 403);
  });
});
