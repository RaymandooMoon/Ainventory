// API tests verifying live closet:read_own permission checks before snapshot duplicate comparison
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-ingest-read-perm-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-ingest-read-perm.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [
  { default: express },
  { createApiRouter, resolveAuthorizedClosets },
  dbMod,
  closetServiceMod,
  garmentMediaMod,
  ingestRoutesMod,
  rbacMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/closetService.js'),
  import('../../server/garmentMediaHelpers.js'),
  import('../../server/routes/garmentIngestRoutes.js'),
  import('../../server/rbac.js'),
]);

interface DbLike {
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
    all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
    run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
  };
}

interface MemberUserPayload {
  id: number;
  role: string;
  defaultCloset: string;
  permissions: string[];
}

const db = dbMod.default as unknown as DbLike;

const SAMPLE_SNAPSHOT = {
  official_name: '화이트 코튼 셔츠',
  category: 'top',
  subcategory: 'shirt',
  color_name: '화이트',
  color_hex: '#F2F1EC',
  retail_price_krw: 79000,
};

describe('evaluateSnapshotDuplicatesWithLiveAccess live RBAC read check', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let memberUser!: MemberUserPayload;
  let memberUserRow!: Record<string, unknown>;
  let sharedClosetKey = '';
  let baseMemberPerms: string[] = [];

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown
  ) {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  }

  async function buildStaleReq(targetCloset: string) {
    const userClosetAuth = await closetServiceMod.getAuthorizedClosetsForUser(
      db,
      memberUser,
      memberUser.role
    );
    return {
      user: {
        ...memberUser,
        permissions: [...memberUser.permissions],
      },
      userRow: { ...memberUserRow },
      userClosetAuth,
      isSampleGuest: false,
      isSampleDemo: false,
      body: { closet_owner: targetCloset },
    };
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const adminLogin = await api('POST', '/auth/login', undefined, {
      username: 'admin',
      password: 'admin',
    });
    assert.equal(adminLogin.status, 200);
    adminToken = String(adminLogin.json.token || '');

    const username = 'ingest_perm_member';
    const password = 'PermUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);

    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const token = String(login.json.token || '');
    memberUser = login.json.user as MemberUserPayload;
    assert.ok(memberUser.permissions.includes('closet:read_own'));

    const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(memberUser.id);
    assert.ok(row);
    memberUserRow = row;

    const personalItem = await api('POST', '/garments', token, {
      closet_owner: memberUser.defaultCloset,
      name: '화이트 코튼 셔츠',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
      fabric: 'cotton',
    });
    assert.equal(personalItem.status, 201);

    const sharedCloset = await closetServiceMod.createSharedCloset(db, memberUserRow, {
      name: '공유 테스트 옷장',
    });
    sharedClosetKey = String(sharedCloset.closet_key);
    const sharedItem = await api('POST', '/garments', token, {
      closet_owner: sharedClosetKey,
      name: '화이트 코튼 셔츠',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
      fabric: 'cotton',
    });
    assert.equal(sharedItem.status, 201);

    baseMemberPerms = await rbacMod.getPermissionsForRole(db, 'member');
    assert.ok(baseMemberPerms.includes('closet:read_own'));
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('compares duplicates when the member still holds closet:read_own in the DB', async () => {
    const req = await buildStaleReq(memberUser.defaultCloset);
    const outcome = await ingestRoutesMod.evaluateSnapshotDuplicatesWithLiveAccess({
      dbConn: db,
      req,
      snapshot: SAMPLE_SNAPSHOT,
      targetClosetRaw: memberUser.defaultCloset,
      resolveAuthorizedClosets,
      parseGarmentRow: garmentMediaMod.parseGarmentRow,
    });
    assert.equal(outcome.compared, true);
    assert.ok(outcome.duplicateCheck);
  });

  it('skips comparison when closet:read_own is denied via user override after request start', async () => {
    const personalReq = await buildStaleReq(memberUser.defaultCloset);
    const sharedReq = await buildStaleReq(sharedClosetKey);
    const overrideRes = await rbacMod.setUserPermissionOverrides(db, memberUser.id, {
      'closet:read_own': 'deny',
    });
    assert.equal(overrideRes.ok, true);
    try {
      const personalOutcome = await ingestRoutesMod.evaluateSnapshotDuplicatesWithLiveAccess({
        dbConn: db,
        req: personalReq,
        snapshot: SAMPLE_SNAPSHOT,
        targetClosetRaw: memberUser.defaultCloset,
        resolveAuthorizedClosets,
        parseGarmentRow: garmentMediaMod.parseGarmentRow,
      });
      assert.deepEqual(personalOutcome, {
        duplicateCheck: null,
        compared: false,
        reason: 'closet_access_revoked',
      });

      const sharedOutcome = await ingestRoutesMod.evaluateSnapshotDuplicatesWithLiveAccess({
        dbConn: db,
        req: sharedReq,
        snapshot: SAMPLE_SNAPSHOT,
        targetClosetRaw: sharedClosetKey,
        resolveAuthorizedClosets,
        parseGarmentRow: garmentMediaMod.parseGarmentRow,
      });
      assert.deepEqual(sharedOutcome, {
        duplicateCheck: null,
        compared: false,
        reason: 'closet_access_revoked',
      });
    } finally {
      await rbacMod.setUserPermissionOverrides(db, memberUser.id, {
        'closet:read_own': 'inherit',
      });
    }
  });

  it('skips comparison when closet:read_own is removed from the member role after request start', async () => {
    const req = await buildStaleReq(memberUser.defaultCloset);
    const withoutRead = baseMemberPerms.filter((perm) => perm !== 'closet:read_own');
    const updated = await rbacMod.updateRolePermissions(db, 'member', withoutRead);
    assert.equal(updated.ok, true);
    try {
      const outcome = await ingestRoutesMod.evaluateSnapshotDuplicatesWithLiveAccess({
        dbConn: db,
        req,
        snapshot: SAMPLE_SNAPSHOT,
        targetClosetRaw: memberUser.defaultCloset,
        resolveAuthorizedClosets,
        parseGarmentRow: garmentMediaMod.parseGarmentRow,
      });
      assert.deepEqual(outcome, {
        duplicateCheck: null,
        compared: false,
        reason: 'closet_access_revoked',
      });
    } finally {
      await rbacMod.updateRolePermissions(db, 'member', baseMemberPerms);
    }
  });

  it('skips comparison when the member role is reassigned to site_demo after request start', async () => {
    const req = await buildStaleReq(memberUser.defaultCloset);
    const reassigned = await rbacMod.assignUserRole(db, memberUser.id, 'site_demo');
    assert.equal(reassigned.ok, true);
    try {
      const outcome = await ingestRoutesMod.evaluateSnapshotDuplicatesWithLiveAccess({
        dbConn: db,
        req,
        snapshot: SAMPLE_SNAPSHOT,
        targetClosetRaw: memberUser.defaultCloset,
        resolveAuthorizedClosets,
        parseGarmentRow: garmentMediaMod.parseGarmentRow,
      });
      assert.deepEqual(outcome, {
        duplicateCheck: null,
        compared: false,
        reason: 'closet_access_revoked',
      });
    } finally {
      await rbacMod.assignUserRole(db, memberUser.id, 'member');
    }
  });

  it('skips comparison when users.role is downgraded to site_demo without a user_roles row', async () => {
    const req = await buildStaleReq(memberUser.defaultCloset);
    await db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(memberUser.id);
    await db.prepare('UPDATE users SET role = ? WHERE id = ?').run('site_demo', memberUser.id);
    try {
      const outcome = await ingestRoutesMod.evaluateSnapshotDuplicatesWithLiveAccess({
        dbConn: db,
        req,
        snapshot: SAMPLE_SNAPSHOT,
        targetClosetRaw: memberUser.defaultCloset,
        resolveAuthorizedClosets,
        parseGarmentRow: garmentMediaMod.parseGarmentRow,
      });
      assert.deepEqual(outcome, {
        duplicateCheck: null,
        compared: false,
        reason: 'closet_access_revoked',
      });
    } finally {
      await rbacMod.assignUserRole(db, memberUser.id, 'member');
    }
  });
});
