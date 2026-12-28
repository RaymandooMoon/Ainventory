import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-sc3-leave-plan-'));
const isolatedDbPath = path.join(tmpDir, 'test-sc3-leave-plan.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('Shared Closet SC3: acceptedByMe preview, garment-level leave plan, orphan member & note erasure', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let owner: TestUser;
  let memberA: TestUser;
  let outsider: TestUser;

  async function registerEmailUser(email: string, displayName: string): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; devCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');
    assert.ok(code.length >= 4);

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
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      defaultCloset: regBody.user.defaultCloset,
    };
  }

  async function createSharedCloset(token: string, name: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ name }),
    });
    assert.equal(res.status, 201);
    return ((await res.json()) as { closet: { closetKey: string } }).closet.closetKey;
  }

  async function issueLinkInvite(token: string, closetKey: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ closetKey, mode: 'invite', channel: 'link' }),
    });
    assert.equal(res.status, 201);
    return ((await res.json()) as { inviteUrl: string }).inviteUrl.split('/invite/')[1];
  }

  async function acceptInvite(token: string, rawToken: string) {
    return fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(rawToken)}/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ): Promise<number> {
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
        price: 300000,
        image_data: TINY_PNG_DATA_URL,
        ...extra,
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { garment: { id: number } };
    return Number(body.garment.id);
  }

  async function getClosetPlan(token: string, closetKey: string) {
    const res = await fetch(`${baseUrl}/api/closets`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      realClosets: Array<{
        closetKey: string;
        memberCount: number;
        leave_plan?: string;
        myItemCount?: number;
        othersItemCount?: number;
      }>;
    };
    return body.realClosets.find((c) => c.closetKey === closetKey);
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
    // Exactly 3 sign-ups reused across all tests in this file.
    owner = await registerEmailUser('sc3_owner@example.com', '방장');
    memberA = await registerEmailUser('sc3_mema@example.com', '멤버A');
    outsider = await registerEmailUser('sc3_out@example.com', '외부인');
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

  it('returns acceptedByMe only to the signed-in acceptor while still a member, and exact { valid: false, status } to everyone else', async () => {
    const sharedKey = await createSharedCloset(owner.token, '수락 확인 옷장');
    const rawToken = await issueLinkInvite(owner.token, sharedKey);
    assert.equal((await acceptInvite(memberA.token, rawToken)).status, 200);

    const previewAs = async (token?: string) => {
      const res = await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(rawToken)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      assert.equal(res.status, 200);
      return ((await res.json()) as { invitation: Record<string, unknown> }).invitation;
    };

    assert.deepEqual(await previewAs(), { valid: false, status: 'accepted' });
    assert.deepEqual(await previewAs(owner.token), { valid: false, status: 'accepted' });
    assert.deepEqual(await previewAs(outsider.token), { valid: false, status: 'accepted' });
    assert.deepEqual(await previewAs(memberA.token), {
      valid: false,
      status: 'accepted',
      acceptedByMe: true,
      closetKey: sharedKey,
      closetName: '수락 확인 옷장',
      mode: 'invite',
    });

    // A merge can end in another closet than the one on the record, so it names none.
    const setMode = (mode: string) =>
      dbMod.default
        .prepare('UPDATE closet_invitations SET mode = ? WHERE accepted_by_user_id = ?')
        .run(mode, memberA.id);
    await setMode('merge');
    assert.deepEqual(await previewAs(memberA.token), { valid: false, status: 'accepted' });
    await setMode('invite');

    // Once the acceptor leaves the closet, acceptedByMe must not be returned anymore.
    const leaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberA.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true }),
    });
    assert.equal(leaveRes.status, 200);
    assert.deepEqual(await previewAs(memberA.token), { valid: false, status: 'accepted' });
  });

  it('changes leave_plan when a garment owner or scope changes with the same counts, and erases others notes/costs on my clothes', async () => {
    const sharedKey = await createSharedCloset(owner.token, '플랜 지문 옷장');
    const joinToken = await issueLinkInvite(owner.token, sharedKey);
    assert.equal((await acceptInvite(memberA.token, joinToken)).status, 200);

    const g1 = await createGarment(memberA.token, sharedKey, '멤버 자켓', { ownership_scope: 'personal' });
    const g2 = await createGarment(owner.token, sharedKey, '방장 코트', { ownership_scope: 'personal' });

    const plan0 = (await getClosetPlan(memberA.token, sharedKey))?.leave_plan;
    assert.ok(plan0);

    // Swap owners while keeping total=2, mine=1, others=1 identical.
    await dbMod.default.prepare('UPDATE garments SET owner_user_id = ? WHERE id = ?').run(owner.id, g1);
    await dbMod.default.prepare('UPDATE garments SET owner_user_id = ? WHERE id = ?').run(memberA.id, g2);

    const meta1 = await getClosetPlan(memberA.token, sharedKey);
    assert.equal(meta1?.myItemCount, 1);
    assert.equal(meta1?.othersItemCount, 1);
    assert.notEqual(meta1?.leave_plan, plan0);

    const staleOwnerSwap = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberA.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true, expectedPlan: plan0 }),
    });
    assert.equal(staleOwnerSwap.status, 409);
    assert.equal(((await staleOwnerSwap.json()) as { code: string }).code, 'LEAVE_PLAN_CHANGED');

    // Change scope of g2 from personal to shared (same count and same owners).
    await dbMod.default
      .prepare("UPDATE garments SET ownership_scope = 'shared' WHERE id = ?")
      .run(g2);
    const meta2 = await getClosetPlan(memberA.token, sharedKey);
    assert.notEqual(meta2?.leave_plan, meta1?.leave_plan);

    const staleScopeChange = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberA.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true, expectedPlan: meta1?.leave_plan }),
    });
    assert.equal(staleScopeChange.status, 409);
    assert.equal(((await staleScopeChange.json()) as { code: string }).code, 'LEAVE_PLAN_CHANGED');

    // Restore g2 to personal so it moves with memberA, and add notes/costs from both members.
    await dbMod.default
      .prepare("UPDATE garments SET ownership_scope = 'personal' WHERE id = ?")
      .run(g2);
    const myEventId = crypto.randomUUID();
    const otherEventId = crypto.randomUUID();
    await dbMod.default
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES (?, ?, ?, 'wash', '2026-12-01', 'dry_clean', '내가 적은 메모', 15000, ?)`
      )
      .run(myEventId, g2, sharedKey, memberA.id);
    await dbMod.default
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES (?, ?, ?, 'wash', '2026-12-02', 'home', '남이 적은 메모', 25000, ?)`
      )
      .run(otherEventId, g2, sharedKey, owner.id);

    const freshPlan = (await getClosetPlan(memberA.token, sharedKey))?.leave_plan;
    const leaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberA.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true, expectedPlan: freshPlan }),
    });
    assert.equal(leaveRes.status, 200);

    const myEvent = (await dbMod.default
      .prepare('SELECT note, cost FROM garment_life_events WHERE id = ?')
      .get(myEventId)) as { note: string; cost: number | null };
    const otherEvent = (await dbMod.default
      .prepare('SELECT note, cost, method, event_date FROM garment_life_events WHERE id = ?')
      .get(otherEventId)) as { note: string; cost: number | null; method: string; event_date: string };
    assert.equal(myEvent.note, '내가 적은 메모');
    assert.equal(myEvent.cost, 15000);
    assert.equal(otherEvent.note, '');
    assert.equal(otherEvent.cost, null);
    assert.equal(otherEvent.method, 'home');
    assert.equal(otherEvent.event_date, '2026-12-02');
  });

  it('erases others notes/costs on staying clothes when the closet is kept as personal', async () => {
    const sharedKey = await createSharedCloset(owner.token, '유지 옷장');
    const joinToken = await issueLinkInvite(owner.token, sharedKey);
    assert.equal((await acceptInvite(memberA.token, joinToken)).status, 200);

    const gMine = await createGarment(memberA.token, sharedKey, '내 니트');

    // Owner leaves first so memberA is the sole real member left.
    assert.equal(
      (
        await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${owner.token}`,
          },
          body: JSON.stringify({ reclaimOwnedItems: true }),
        })
      ).status,
      200
    );

    // Seed both notes right before kept-as-personal leave so this test directly verifies that branch.
    const myNoteId = crypto.randomUUID();
    const ownerNoteId = crypto.randomUUID();
    await dbMod.default
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES (?, ?, ?, 'wash', '2026-12-03', 'hand', '내 세탁 메모', 5000, ?)`
      )
      .run(myNoteId, gMine, sharedKey, memberA.id);
    await dbMod.default
      .prepare(
        `INSERT INTO garment_life_events (id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id)
         VALUES (?, ?, ?, 'wash', '2026-12-04', 'dry_clean', '방장 메모', 18000, ?)`
      )
      .run(ownerNoteId, gMine, sharedKey, owner.id);

    // Temporarily mark memberA's personal closet as shared so no private destination exists.
    await dbMod.default
      .prepare("UPDATE closets SET closet_type = 'shared' WHERE closet_key = ?")
      .run(memberA.defaultCloset);
    try {
      const keepPlan = (await getClosetPlan(memberA.token, sharedKey))?.leave_plan;
      const keepRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberA.token}`,
        },
        body: JSON.stringify({ reclaimOwnedItems: true, expectedPlan: keepPlan }),
      });
      assert.equal(keepRes.status, 200);
      assert.equal(((await keepRes.json()) as { keptAsPersonal: boolean }).keptAsPersonal, true);

      const myNote = (await dbMod.default
        .prepare('SELECT note, cost FROM garment_life_events WHERE id = ?')
        .get(myNoteId)) as { note: string; cost: number | null };
      const ownerNote = (await dbMod.default
        .prepare('SELECT note, cost FROM garment_life_events WHERE id = ?')
        .get(ownerNoteId)) as { note: string; cost: number | null };
      assert.equal(myNote.note, '내 세탁 메모');
      assert.equal(myNote.cost, 5000);
      assert.equal(ownerNote.note, '');
      assert.equal(ownerNote.cost, null);
    } finally {
      await dbMod.default
        .prepare("UPDATE closets SET closet_type = 'personal' WHERE closet_key = ?")
        .run(memberA.defaultCloset);
    }
  });

  it('ignores an orphan closet_members row without a user so leaving never gets stuck on 409', async () => {
    const sharedKey = await createSharedCloset(owner.token, '고아 멤버 옷장');
    const closetRow = (await dbMod.default
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(sharedKey)) as { id: number };

    await dbMod.default.exec('PRAGMA foreign_keys = OFF');
    try {
      await dbMod.default
        .prepare("INSERT INTO closet_members (closet_id, user_id, role, display_label) VALUES (?, 999999, 'editor', 'ghost')")
        .run(closetRow.id);
    } finally {
      await dbMod.default.exec('PRAGMA foreign_keys = ON');
    }

    const planMeta = await getClosetPlan(owner.token, sharedKey);
    assert.equal(planMeta?.memberCount, 1);
    assert.ok(planMeta?.leave_plan);

    const leaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true, expectedPlan: planMeta?.leave_plan }),
    });
    assert.equal(leaveRes.status, 200);
    assert.equal(((await leaveRes.json()) as { ok: boolean }).ok, true);
  });
});
