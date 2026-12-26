import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-step2-perms-leave-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-step2.db');

const [{ default: express }, { createApiRouter }, dbMod, rbacMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/rbac.js'),
]);

type Stmt = {
  run: (...a: unknown[]) => Promise<unknown>;
  get: (...a: unknown[]) => Promise<unknown>;
};
const db = (dbMod as unknown as { default: { prepare: (sql: string) => Stmt } }).default;

type MemberSession = {
  token: string;
  user: { id: number; username: string; defaultCloset: string };
};

type ClosetRow = { id: number; closet_key: string; closet_type: string };

async function getClosetRow(closetKey: string): Promise<ClosetRow | undefined> {
  return (await db
    .prepare('SELECT id, closet_key, closet_type FROM closets WHERE closet_key = ?')
    .get(closetKey)) as ClosetRow | undefined;
}

describe('STEP 2 API: sample import button permission and host closet revert on leave', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  const createMember = async (): Promise<MemberSession> => {
    const res = await fetch(`${baseUrl}/api/auth/onboarding-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(res.status, 200);
    return (await res.json()) as MemberSession;
  };

  const inviteAndAccept = async (host: MemberSession, guest: MemberSession, closetKey: string) => {
    const inviteRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ closetKey, mode: 'invite', channel: 'link' }),
    });
    assert.equal(inviteRes.status, 201);
    const inviteBody = (await inviteRes.json()) as { invitePath: string };
    const token = decodeURIComponent(String(inviteBody.invitePath).split('/').pop() || '');
    assert.ok(token.length >= 16);

    const acceptRes = await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest.token}` },
      body: '{}',
    });
    assert.equal(acceptRes.status, 200);
  };

  before(async () => {
    const app = express();
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server?.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    const mod = dbMod as { closeAndFlushDatabase?: () => void };
    mod.closeAndFlushDatabase?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces btn:closet:sample_import separately from closet:write on sample import', async () => {
    const member = await createMember();
    const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` };

    const deniedRes = await rbacMod.setUserPermissionOverrides(db, member.user.id, {
      'btn:closet:sample_import': 'deny',
    });
    assert.equal(deniedRes.ok, true);
    assert.equal((deniedRes.permissions ?? []).includes('closet:write'), true);
    assert.equal((deniedRes.permissions ?? []).includes('btn:closet:sample_import'), false);

    const blockedImport = await fetch(`${baseUrl}/api/garments/import-samples`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ sample_keys: ['s4_spring_01_beige_trench'] }),
    });
    assert.equal(blockedImport.status, 403);
    const blockedBody = (await blockedImport.json()) as { requiredPermission?: string };
    assert.equal(blockedBody.requiredPermission, 'btn:closet:sample_import');

    // closet:write remains enabled for normal garment creation.
    const addRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        name: 'Basic Cotton Tee',
        category: 'top',
        subcategory: 'tshirt',
        color_name: 'White',
        color_hex: '#FFFFFF',
      }),
    });
    assert.equal(addRes.status, 201);

    await rbacMod.setUserPermissionOverrides(db, member.user.id, {
      'btn:closet:sample_import': 'inherit',
    });
    const okImport = await fetch(`${baseUrl}/api/garments/import-samples`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ sample_keys: ['s4_spring_01_beige_trench'] }),
    });
    assert.equal(okImport.status, 201);

    await rbacMod.setUserPermissionOverrides(db, member.user.id, {
      'closet:write': 'deny',
    });
    const writeBlockedImport = await fetch(`${baseUrl}/api/garments/import-samples`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ sample_keys: ['s4_spring_01_beige_trench'] }),
    });
    assert.equal(writeBlockedImport.status, 403);
    const writeBlockedBody = (await writeBlockedImport.json()) as { requiredPermission?: string };
    assert.equal(writeBlockedBody.requiredPermission, 'closet:write');
  });

  it('reverts the host default closet to personal when the last guest leaves, keeping dedicated shared closets shared', async () => {
    const host = await createMember();
    const guest1 = await createMember();
    const guest2 = await createMember();
    const hostClosetKey = host.user.defaultCloset;

    await inviteAndAccept(host, guest1, hostClosetKey);
    await inviteAndAccept(host, guest2, hostClosetKey);
    assert.equal((await getClosetRow(hostClosetKey))?.closet_type, 'shared');

    const leave1 = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(hostClosetKey)}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest1.token}` },
      body: '{}',
    });
    assert.equal(leave1.status, 200);
    assert.equal((await getClosetRow(hostClosetKey))?.closet_type, 'shared');

    const leave2 = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(hostClosetKey)}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest2.token}` },
      body: '{}',
    });
    assert.equal(leave2.status, 200);
    assert.equal((await getClosetRow(hostClosetKey))?.closet_type, 'personal');

    // A dedicated shared_* closet is not the host's default closet and must stay shared.
    const createSharedRes = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ name: 'Shared Capsule' }),
    });
    assert.equal(createSharedRes.status, 201);
    const createdShared = (await createSharedRes.json()) as { closet: { closetKey: string } };
    const sharedKey = createdShared.closet.closetKey;

    await inviteAndAccept(host, guest1, sharedKey);
    const leaveDedicated = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest1.token}` },
      body: '{}',
    });
    assert.equal(leaveDedicated.status, 200);
    assert.equal((await getClosetRow(sharedKey))?.closet_type, 'shared');
  });
});
