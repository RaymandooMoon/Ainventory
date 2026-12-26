import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { ensureRbacSchemaAndSeeds, getUserRbacContext, hasPermission, storedUserHasPermission } from '../../server/rbac.js';

test('the one-query permission check agrees with the full permission context', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbac-one-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: path.join(dir, 't.db') });
  try {
    await db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, email TEXT)');
    for (const [id, role] of [[1, 'member'], [2, 'admin'], [3, 'site_demo'], [4, ''], [5, 'member'], [6, 'member'], [7, 'site_demo']]) {
      await db.prepare('INSERT INTO users (id, role) VALUES (?, ?)').run(id, role);
    }
    await ensureRbacSchemaAndSeeds(db);
    const override = db.prepare('INSERT INTO user_permission_overrides (user_id, permission_code, effect) VALUES (?, ?, ?)');
    await override.run(5, 'closet:read_own', 'deny');
    await override.run(7, 'closet:read_own', 'grant');
    // Mapped to another role than the column says: the mapping wins in both ways.
    await db.prepare('DELETE FROM user_roles WHERE user_id = 6').run();
    await db.prepare("INSERT INTO user_roles (user_id, role_code) VALUES (6, 'site_demo')").run();
    const seen: Record<number, boolean> = {};
    for (const user of await db.prepare('SELECT * FROM users').all()) {
      const full = await getUserRbacContext(db, user);
      for (const code of ['closet:read_own', 'closet:write', 'admin:manage_users']) {
        assert.equal(await storedUserHasPermission(db, user, code), hasPermission(full.permissions, code), `${user.id} ${code}`);
      }
      seen[user.id] = await storedUserHasPermission(db, user, 'closet:read_own');
    }
    assert.deepEqual(seen, { 1: true, 2: true, 3: false, 4: true, 5: false, 6: false, 7: true });
  } finally {
    await closeAndFlush();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
