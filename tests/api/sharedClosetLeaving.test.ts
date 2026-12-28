import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-shared-closet-leaving-'));
const isolatedDbPath = path.join(tmpDir, 'test-shared-closet.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, { mountClosetRoutes }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/closetRoutes.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  displayName: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

describe('Shared closet: leaving, removed members and answers without a fresh list', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const dispatchedEmails: Array<Record<string, unknown>> = [];

  async function registerEmailUser(
    email: string,
    displayName: string,
    password = 'Password123!'
  ): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; devCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');
    assert.ok(code.length >= 4, 'Expected dev OTP code in test environment');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password,
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: {
        id: number;
        email: string;
        displayName: string;
        defaultCloset: string;
        wishlistClosetKey: string;
      };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      displayName: regBody.user.displayName,
      defaultCloset: regBody.user.defaultCloset,
      wishlistClosetKey: regBody.user.wishlistClosetKey,
    };
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ) {
    const res = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        closet_owner: closetOwner,
        name,
        category: 'outer',
        subcategory: 'coat',
        color_name: '차콜',
        color_hex: '#2F3136',
        brand: 'LEMAIRE',
        price: 500000,
        image_data: TINY_PNG_DATA_URL,
        ...extra,
      }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use(
      '/api',
      createApiRouter({
        inviteEmailSender: async (params: Record<string, unknown>) => {
          dispatchedEmails.push(params);
          return { sent: true, configured: true, delivery: 'email', outboxFile: null };
        },
      })
    );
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
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects leave with 409 LEAVE_PLAN_CHANGED when closet changes and still allows legacy requests without expectedPlan', async () => {
    const owner = await registerEmailUser('sc1_plan_owner@example.com', '플랜방장');
    const member = await registerEmailUser('sc1_plan_member@example.com', '플랜멤버');

    const createSharedRes = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ name: '플랜 검증 옷장' }),
    });
    assert.equal(createSharedRes.status, 201);
    const sharedKey = ((await createSharedRes.json()) as { closet: { closetKey: string } }).closet
      .closetKey;

    const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ closetKey: sharedKey, mode: 'invite', channel: 'link' }),
    });
    assert.equal(invRes.status, 201);
    const joinToken = ((await invRes.json()) as { inviteUrl: string }).inviteUrl.split('/invite/')[1];
    assert.equal(
      (
        await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(joinToken)}/accept`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${member.token}`,
          },
        })
      ).status,
      200
    );

    const memberItem = await createGarment(member.token, sharedKey, '멤버 자켓');
    assert.equal(memberItem.status, 201);

    const listBefore = (await (
      await fetch(`${baseUrl}/api/closets`, {
        headers: { Authorization: `Bearer ${member.token}` },
      })
    ).json()) as { realClosets: Array<{ closetKey: string; leave_plan?: string }> };
    const oldPlan = listBefore.realClosets.find((c) => c.closetKey === sharedKey)?.leave_plan;
    assert.equal(typeof oldPlan, 'string');
    assert.ok(oldPlan && oldPlan.length >= 8);

    // Owner adds a garment -> othersItemCount changes -> leave_plan changes
    assert.equal((await createGarment(owner.token, sharedKey, '방장 추가 코트')).status, 201);

    const staleLeaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true, expectedPlan: oldPlan }),
    });
    assert.equal(staleLeaveRes.status, 409);
    const staleBody = (await staleLeaveRes.json()) as {
      code: string;
      error: string;
      errorEn: string;
    };
    assert.equal(staleBody.code, 'LEAVE_PLAN_CHANGED');
    assert.equal(staleBody.error, '그사이 옷장이 바뀌었어요. 바뀐 내용을 다시 확인해 주세요.');
    assert.equal(staleBody.errorEn, 'The closet changed in the meantime. Please check again.');

    // Member and garment must stay put
    const memberPersonalAfterConflict = (await (
      await fetch(`${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}`, {
        headers: { Authorization: `Bearer ${member.token}` },
      })
    ).json()) as { garments: Array<{ name: string }> };
    assert.equal(memberPersonalAfterConflict.garments.length, 0);

    // Legacy leave without expectedPlan still works as before
    const legacyLeaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true }),
    });
    assert.equal(legacyLeaveRes.status, 200);
    const legacyBody = (await legacyLeaveRes.json()) as { ok: boolean; reclaimedCount: number };
    assert.equal(legacyBody.ok, true);
    assert.equal(legacyBody.reclaimedCount, 1);
  });

  it('exposes pending inviteeEmail only to the inviter and closet owner and flags other members with inviteeHidden', async () => {
    const owner = await registerEmailUser('sc1_vis_owner@example.com', '공개방장');
    const inviter = await registerEmailUser('sc1_vis_inviter@example.com', '초대자');
    const bystander = await registerEmailUser('sc1_vis_bystander@example.com', '다른멤버');

    const createSharedRes = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ name: '초대 공개범위 옷장' }),
    });
    assert.equal(createSharedRes.status, 201);
    const sharedKey = ((await createSharedRes.json()) as { closet: { closetKey: string } }).closet
      .closetKey;

    for (const joiner of [inviter, bystander]) {
      const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.token}`,
        },
        body: JSON.stringify({ closetKey: sharedKey, mode: 'invite', channel: 'link' }),
      });
      assert.equal(invRes.status, 201);
      const token = ((await invRes.json()) as { inviteUrl: string }).inviteUrl.split('/invite/')[1];
      const acc = await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${joiner.token}`,
        },
      });
      assert.equal(acc.status, 200);
    }

    const emailInvRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${inviter.token}`,
      },
      body: JSON.stringify({
        closetKey: sharedKey,
        mode: 'invite',
        channel: 'email',
        inviteeEmail: 'private_guest@example.com',
      }),
    });
    assert.equal(emailInvRes.status, 201);
    const createdInvId = ((await emailInvRes.json()) as { invitation: { id: number } }).invitation.id;

    const getPendingFor = async (token: string) => {
      const body = (await (
        await fetch(`${baseUrl}/api/closets`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).json()) as {
        realClosets: Array<{
          closetKey: string;
          pendingInvitations: Array<Record<string, unknown>>;
        }>;
      };
      return body.realClosets
        .find((c) => c.closetKey === sharedKey)
        ?.pendingInvitations.find((inv) => Number(inv.id) === createdInvId);
    };

    const forInviter = await getPendingFor(inviter.token);
    const forOwner = await getPendingFor(owner.token);
    const forBystander = await getPendingFor(bystander.token);
    assert.equal(forInviter?.inviteeEmail, 'private_guest@example.com');
    assert.equal(forInviter?.inviteeHidden, false);
    assert.equal(forOwner?.inviteeEmail, 'private_guest@example.com');
    assert.equal(forOwner?.inviteeHidden, false);
    assert.ok(forBystander);
    assert.equal('inviteeEmail' in forBystander, false);
    assert.equal(forBystander.inviteeHidden, true);
  });

  it('returns ok: true with refreshed: false when post-write overview read fails on leave, remove, and accept', async () => {
    const owner = await registerEmailUser('sc1_rf_owner@example.com', '재조회방장');
    const memberA = await registerEmailUser('sc1_rf_mema@example.com', '재조회멤버A');
    const memberB = await registerEmailUser('sc1_rf_memb@example.com', '재조회멤버B');

    const ownerRow = await dbMod.default.prepare('SELECT * FROM users WHERE id = ?').get(owner.id);
    const memARow = await dbMod.default.prepare('SELECT * FROM users WHERE id = ?').get(memberA.id);
    const memBRow = await dbMod.default.prepare('SELECT * FROM users WHERE id = ?').get(memberB.id);

    const createSharedRes = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ name: '재조회 실패 테스트 옷장' }),
    });
    assert.equal(createSharedRes.status, 201);
    const sharedKey = ((await createSharedRes.json()) as { closet: { closetKey: string } }).closet
      .closetKey;

    const makeLink = async () => {
      const res = await fetch(`${baseUrl}/api/closets/invitations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.token}`,
        },
        body: JSON.stringify({ closetKey: sharedKey, mode: 'invite', channel: 'link' }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { inviteUrl: string }).inviteUrl.split('/invite/')[1];
    };

    const tokenA = await makeLink();
    const tokenB = await makeLink();
    assert.equal(
      (
        await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(tokenA)}/accept`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${memberA.token}`,
          },
        })
      ).status,
      200
    );

    const failingOverviewDb = new Proxy(dbMod.default, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => {
            if (sql.includes('cm.role AS my_role')) {
              return {
                all: async () => {
                  throw new Error('simulated overview read error');
                },
              };
            }
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    const usersByHeader = new Map<string, Record<string, unknown>>([
      ['owner', ownerRow as Record<string, unknown>],
      ['a', memARow as Record<string, unknown>],
      ['b', memBRow as Record<string, unknown>],
    ]);
    const miniApp = express();
    miniApp.use(express.json());
    const miniRouter = express.Router();
    mountClosetRoutes(miniRouter, {
      db: failingOverviewDb,
      outboxDir: tmpDir,
      requireStrictUserAuth: (
        req: Request & { user?: { id: number; role: string }; userRow?: unknown },
        _res: Response,
        next: NextFunction
      ) => {
        const key = String(req.headers['x-test-user'] || '');
        const row = usersByHeader.get(key);
        req.userRow = row;
        req.user = { id: Number(row?.id || 0), role: String(row?.role || 'member') };
        next();
      },
      requirePermission: () => (_req: Request, _res: Response, next: NextFunction) => next(),
      checkRateLimit: () => ({ allowed: true, retryAfterSec: 0 }),
      parseGarmentRow: (r: unknown) => r,
    });
    miniApp.use('/api', miniRouter);

    const miniServer = await new Promise<ReturnType<typeof miniApp.listen>>((resolve) => {
      const s = miniApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const miniUrl = `http://127.0.0.1:${(miniServer.address() as AddressInfo).port}`;

      // 1) accept succeeds with refreshed: false
      const accRes = await fetch(`${miniUrl}/api/closets/invitations/${encodeURIComponent(tokenB)}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-user': 'b' },
      });
      assert.equal(accRes.status, 200);
      const accBody = (await accRes.json()) as { ok: boolean; refreshed: boolean; closet: { closetKey: string } };
      assert.equal(accBody.ok, true);
      assert.equal(accBody.refreshed, false);
      assert.equal(accBody.closet.closetKey, sharedKey);

      // 2) leave succeeds with refreshed: false
      const lvRes = await fetch(`${miniUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-user': 'a' },
        body: JSON.stringify({ reclaimOwnedItems: true }),
      });
      assert.equal(lvRes.status, 200);
      const lvBody = (await lvRes.json()) as { ok: boolean; refreshed: boolean };
      assert.equal(lvBody.ok, true);
      assert.equal(lvBody.refreshed, false);

      // 3) remove member succeeds with refreshed: false
      const rmRes = await fetch(`${miniUrl}/api/closets/${encodeURIComponent(sharedKey)}/members/${memberB.id}`, {
        method: 'DELETE',
        headers: { 'x-test-user': 'owner' },
      });
      assert.equal(rmRes.status, 200);
      const rmBody = (await rmRes.json()) as { ok: boolean; refreshed: boolean };
      assert.equal(rmBody.ok, true);
      assert.equal(rmBody.refreshed, false);
    } finally {
      await new Promise<void>((resolve) => miniServer.close(() => resolve()));
    }
  });
});
