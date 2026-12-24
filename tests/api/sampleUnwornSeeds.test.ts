import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import {
  DEFAULT_SAMPLE_LOOK_UNWORN_PATHS,
  isSampleGarmentUnworn,
} from '../../src/shared/sampleWearRule.js';
import { SEASONAL_120_CATALOG } from '../../src/shared/seasonal120Catalog.js';

interface GarmentWearRow {
  id: number;
  closet_owner: string;
  image_url: string;
  wear_count: number;
  last_worn_date: string | null;
}

const tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-unworn-init-'));
const prevDbPath = process.env.AINVENTORY_DB_PATH;
const prevDatabaseUrl = process.env.DATABASE_URL;
process.env.AINVENTORY_DB_PATH = path.join(tempDbDir, 'ainventory-test.db');
delete process.env.DATABASE_URL;

const dbMod = await import('../../server/db.js');

after(() => {
  dbMod.closeAndFlushDatabase();
  if (prevDbPath === undefined) delete process.env.AINVENTORY_DB_PATH;
  else process.env.AINVENTORY_DB_PATH = prevDbPath;
  if (prevDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = prevDatabaseUrl;
  fs.rmSync(tempDbDir, { recursive: true, force: true });
});

test('ensureSampleUnwornSeeds is idempotent and never touches another closet', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-unworn-isolated-'));
  const handle = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 't.db') });
  const rawDb = handle.db as any;
  try {
    await rawDb.exec(`
      CREATE TABLE garments (
        id INTEGER PRIMARY KEY,
        closet_owner TEXT NOT NULL,
        image_url TEXT NOT NULL,
        wear_count INTEGER NOT NULL DEFAULT 0,
        last_worn_date TEXT DEFAULT NULL
      );
    `);

    const unwornDefaultUrl = DEFAULT_SAMPLE_LOOK_UNWORN_PATHS[0];
    const alreadyUnwornUrl = DEFAULT_SAMPLE_LOOK_UNWORN_PATHS[1];
    const unwornExtraUrl = SEASONAL_120_CATALOG.find(
      (item) =>
        isSampleGarmentUnworn(item.image_url) &&
        !DEFAULT_SAMPLE_LOOK_UNWORN_PATHS.includes(item.image_url)
    )?.image_url;
    const wornUrl = SEASONAL_120_CATALOG.find(
      (item) => !isSampleGarmentUnworn(item.image_url)
    )?.image_url;
    assert.ok(unwornExtraUrl, 'Expected at least one hash-selected unworn sample garment');
    assert.ok(wornUrl, 'Expected at least one worn sample garment');

    const insert = rawDb.prepare(
      'INSERT INTO garments (closet_owner, image_url, wear_count, last_worn_date) VALUES (?, ?, ?, ?)'
    );
    await insert.run('sample', unwornDefaultUrl, 5, '2026-12-01');
    await insert.run('sample', unwornExtraUrl, 0, '2026-12-02');
    await insert.run('sample', alreadyUnwornUrl, 0, null);
    await insert.run('sample', wornUrl, 11, '2026-12-03');
    await insert.run('closet_member_kim', unwornDefaultUrl, 7, '2026-12-04');
    await insert.run('husband', unwornExtraUrl, 9, '2026-12-05');

    let writeCalls = 0;
    const spyDb = {
      prepare(sql: string) {
        const stmt = rawDb.prepare(sql);
        return {
          all: (...args: unknown[]) => stmt.all(...args),
          run: (...args: unknown[]) => {
            writeCalls += 1;
            return stmt.run(...args);
          },
        };
      },
    };

    const readAll = async (): Promise<GarmentWearRow[]> =>
      rawDb
        .prepare(
          'SELECT id, closet_owner, image_url, wear_count, last_worn_date FROM garments ORDER BY id'
        )
        .all();

    const ensureUnworn = dbMod.ensureSampleUnwornSeeds as (targetDb?: unknown) => Promise<number>;
    const firstChanges = await ensureUnworn(spyDb);
    assert.equal(firstChanges, 2);
    assert.equal(writeCalls, 2);

    const afterFirst = await readAll();
    assert.equal(afterFirst.length, 6);
    assert.deepEqual(
      afterFirst.map((row) => [row.closet_owner, row.wear_count, row.last_worn_date]),
      [
        ['sample', 0, null],
        ['sample', 0, null],
        ['sample', 0, null],
        ['sample', 11, '2026-12-03'],
        ['closet_member_kim', 7, '2026-12-04'],
        ['husband', 9, '2026-12-05'],
      ]
    );

    writeCalls = 0;
    const secondChanges = await ensureUnworn(spyDb);
    assert.equal(secondChanges, 0);
    assert.equal(writeCalls, 0);
    assert.deepEqual(await readAll(), afterFirst);
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('initDb and seedIfEmpty apply sample unworn rule on full and early-return paths', async () => {
  const appDb = dbMod.default as any;
  await dbMod.initDb();

  const readSample = async (): Promise<GarmentWearRow[]> =>
    appDb
      .prepare(
        "SELECT id, closet_owner, image_url, wear_count, last_worn_date FROM garments WHERE closet_owner = 'sample' ORDER BY id"
      )
      .all();

  const readOtherClosets = async (): Promise<GarmentWearRow[]> =>
    appDb
      .prepare(
        "SELECT id, closet_owner, image_url, wear_count, last_worn_date FROM garments WHERE closet_owner != 'sample' ORDER BY id"
      )
      .all();

  const sampleAfterInit = await readSample();
  assert.ok(sampleAfterInit.length >= 120);
  const sampleByUrl = new Map(sampleAfterInit.map((row) => [row.image_url, row]));
  for (const url of DEFAULT_SAMPLE_LOOK_UNWORN_PATHS) {
    const row = sampleByUrl.get(url);
    assert.ok(row, `Expected default unworn sample garment seeded: ${url}`);
    assert.equal(Number(row.wear_count), 0);
    assert.equal(row.last_worn_date, null);
  }
  const unwornCount = sampleAfterInit.filter((row) => Number(row.wear_count) === 0).length;
  const share = unwornCount / sampleAfterInit.length;
  assert.ok(share >= 0.25 && share <= 0.42, `Unexpected sample unworn share: ${share.toFixed(4)}`);
  for (const row of sampleAfterInit) {
    if (isSampleGarmentUnworn(row.image_url)) {
      assert.equal(Number(row.wear_count), 0);
      assert.equal(row.last_worn_date, null);
    } else {
      assert.ok(Number(row.wear_count) > 0);
    }
  }
  assert.equal(await dbMod.ensureSampleUnwornSeeds(), 0);

  await appDb
    .prepare(
      `INSERT INTO garments (
         closet_owner, name, category, subcategory, color_name, color_hex, image_url, wear_count, last_worn_date, notes
       ) VALUES ('closet_member_kim', '멤버 테스트 스커트', 'bottom', 'skirt', '블랙', '#101015', ?, 7, '2026-12-01', '내 옷')`
    )
    .run(DEFAULT_SAMPLE_LOOK_UNWORN_PATHS[0]);

  const othersBefore = await readOtherClosets();
  const targetSample = sampleByUrl.get(DEFAULT_SAMPLE_LOOK_UNWORN_PATHS[0]);
  assert.ok(targetSample);
  await appDb
    .prepare("UPDATE garments SET wear_count = 9, last_worn_date = '2026-12-10' WHERE id = ?")
    .run(targetSample.id);

  // Early-return path inside ensureSampleClosetSeeded()
  await dbMod.seedIfEmpty(false);

  const sampleAfterReseed = await readSample();
  assert.deepEqual(sampleAfterReseed, sampleAfterInit);
  assert.deepEqual(await readOtherClosets(), othersBefore);
  assert.equal(await dbMod.ensureSampleUnwornSeeds(), 0);
  assert.deepEqual(await readSample(), sampleAfterInit);
});
