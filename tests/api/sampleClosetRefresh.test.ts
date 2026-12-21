import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { refreshSampleClosetBrandsAndArtwork } from '../../server/sampleClosetRefresh.js';

const MONOGRAM = '/seed/st-44-olive-monogram-mini-duffel.webp';
const PLAIN = '/seed/st-21-black-bauhaus-cargo.webp';

test('sample refresh renames and drops branded artwork only in sample and demo closets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-refresh-'));
  const handle = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 't.db') });
  const db = handle.db as any;
  await db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, auth_provider TEXT, default_closet TEXT);
    CREATE TABLE garments (id INTEGER PRIMARY KEY, closet_owner TEXT, brand TEXT, name TEXT, image_url TEXT, notes TEXT);
  `);
  const user = db.prepare('INSERT INTO users (username, auth_provider, default_closet) VALUES (?, ?, ?)');
  await user.run('onboarding_demo_v_abc123', 'onboarding_demo', 'closet_onboarding_demo_v_abc123');
  // A demo row wrongly pointing at a member's closet must not pull that closet in.
  await user.run('onboarding_demo_v_bad999', 'onboarding_demo', 'closet_member_kim');
  await user.run('kim', 'email', 'closet_member_kim');
  const g = db.prepare('INSERT INTO garments (closet_owner, brand, name, image_url, notes) VALUES (?, ?, ?, ?, ?)');
  for (const owner of ['sample', 'wife', 'closet_onboarding_demo', 'closet_onboarding_demo_v_abc123', 'closet_member_kim']) {
    await g.run(owner, 'LOUIS VUITTON', '올리브 모노그램 엠보싱 미니 키폴 크로스백', MONOGRAM, '[starter_capsule] x');
    await g.run(owner, 'BALENCIAGA', '블랙 멀티지퍼 바우하우스 와이드 카고 팬츠', PLAIN, '[starter_capsule] x');
  }

  await refreshSampleClosetBrandsAndArtwork(db);
  await refreshSampleClosetBrandsAndArtwork(db); // idempotent

  const rows = (owner: string) =>
    db.prepare('SELECT brand, name, image_url FROM garments WHERE closet_owner = ? ORDER BY id').all(owner);
  for (const owner of ['sample', 'wife', 'closet_onboarding_demo', 'closet_onboarding_demo_v_abc123']) {
    const r = await rows(owner);
    assert.equal(r.length, 1, owner);
    assert.equal(r[0].image_url, PLAIN);
    assert.equal(r[0].brand, 'AUMERRE');
    assert.equal(r[0].name, '블랙 멀티지퍼 와이드 카고 팬츠');
  }
  const member = await rows('closet_member_kim');
  assert.deepEqual(
    member.map((r: any) => [r.brand, r.image_url]),
    [['LOUIS VUITTON', MONOGRAM], ['BALENCIAGA', PLAIN]]
  );
  assert.equal(member[1].name, '블랙 멀티지퍼 바우하우스 와이드 카고 팬츠');
  handle.closeAndFlush?.();
});
