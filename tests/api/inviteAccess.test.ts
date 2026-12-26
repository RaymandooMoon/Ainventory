import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-invite-access-test-'));
const isolatedDbPath = path.join(tmpDir, 'test-invite-access.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const db = (
  dbMod as {
    default: {
      prepare: (sql: string) => {
        get: (...args: unknown[]) => Promise<Record<string, unknown> | undefined>;
        run: (...args: unknown[]) => Promise<unknown>;
      };
    };
  }
).default;

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  displayName: string;
  defaultCloset: string;
}

describe('Invitation Access Control API', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let owner: TestUser;
  let wrongUser: TestUser;
  let invitedUser: TestUser;
  let otherMember: TestUser;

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
    const otpBody = (await otpRes.json()) as {
      devPreviewCode?: string;
      devCode?: string;
      code?: string;
    };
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
      };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      displayName: regBody.user.displayName,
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
    const body = (await res.json()) as { closet: { closetKey: string } };
    return body.closet.closetKey;
  }

  async function createGarment(token: string, closetOwner: string, name: string) {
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
        brand: 'STUDIO',
        price: 300000,
        image_data: TINY_PNG_DATA_URL,
      }),
    });
    assert.equal(res.status, 201);
  }

  async function createInvitation(
    token: string,
    payload: Record<string, unknown>
  ): Promise<{ id: number; token: string }> {
    const res = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      inviteUrl: string;
      invitation: { id: number };
    };
    const inviteToken = String(body.inviteUrl.split('/invite/')[1] || '');
    assert.ok(inviteToken.length >= 16, 'Expected valid invite token in URL');
    return { id: body.invitation.id, token: inviteToken };
  }

  async function previewInvitation(inviteToken: string, authToken?: string) {
    const headers: Record<string, string> = authToken
      ? { Authorization: `Bearer ${authToken}` }
      : {};
    const res = await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(inviteToken)}`, {
      headers,
    });
    const raw = await res.text();
    const body = JSON.parse(raw) as { ok?: boolean; invitation: Record<string, unknown> };
    return { status: res.status, raw, body };
  }

  async function acceptInvitation(inviteToken: string, authToken: string) {
    const res = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(inviteToken)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
      }
    );
    const raw = await res.text();
    const body = JSON.parse(raw) as {
      ok?: boolean;
      code?: string;
      error?: string;
      closet?: { closetKey: string };
    };
    return { status: res.status, raw, body };
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use(
      '/api',
      createApiRouter({
        inviteEmailSender: async () => ({
          sent: true,
          configured: true,
          delivery: 'email',
          outboxFile: null,
        }),
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    owner = await registerEmailUser('owner_access@example.com', '옷장주인');
    wrongUser = await registerEmailUser('wrong_access@example.com', '다른계정');
    invitedUser = await registerEmailUser('invited.access@example.com', '초대대상');
    otherMember = await registerEmailUser('member_access@example.com', '참여멤버');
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

  it('rejects accepting an email invitation with a different account without leaking the invited email or mutating state', async () => {
    const closetKey = await createSharedCloset(owner.token, '이메일 확인 옷장');
    const invite = await createInvitation(owner.token, {
      closetKey,
      mode: 'invite',
      channel: 'email',
      inviteeEmail: 'Invited.Access@Example.COM',
      lang: 'ko',
    });

    const wrongAccept = await acceptInvitation(invite.token, wrongUser.token);
    assert.equal(wrongAccept.status, 403);
    assert.equal(wrongAccept.body.code, 'INVITE_EMAIL_MISMATCH');
    assert.equal(typeof wrongAccept.body.error, 'string');
    assert.equal(
      String(wrongAccept.body.error || '').toLowerCase().includes(invitedUser.email.toLowerCase()),
      false
    );
    assert.equal(wrongAccept.raw.toLowerCase().includes(invitedUser.email.toLowerCase()), false);

    const invRow = await db
      .prepare('SELECT status FROM closet_invitations WHERE id = ?')
      .get(invite.id);
    assert.equal(invRow?.status, 'pending');

    const memberRow = await db
      .prepare(
        `SELECT 1
         FROM closet_members cm
         JOIN closets c ON c.id = cm.closet_id
         WHERE c.closet_key = ? AND cm.user_id = ?`
      )
      .get(closetKey, wrongUser.id);
    assert.equal(Boolean(memberRow), false);

    const okAccept = await acceptInvitation(invite.token, invitedUser.token);
    assert.equal(okAccept.status, 200);
    assert.equal(okAccept.body.ok, true);
    assert.equal(okAccept.body.closet?.closetKey, closetKey);
  });

  it('hides closet metadata in preview for a mismatched signed-in user while keeping it for signed-out visitors', async () => {
    const closetName = '미리보기 보호 옷장';
    const closetKey = await createSharedCloset(owner.token, closetName);
    await createGarment(owner.token, closetKey, '테스트 코트');

    const invite = await createInvitation(owner.token, {
      closetKey,
      mode: 'invite',
      channel: 'email',
      inviteeEmail: 'Invited.Access@Example.COM',
      lang: 'ko',
    });

    const wrongPreview = await previewInvitation(invite.token, wrongUser.token);
    assert.equal(wrongPreview.status, 200);
    assert.equal(wrongPreview.body.ok, true);
    assert.equal(wrongPreview.body.invitation.valid, true);
    assert.equal(wrongPreview.body.invitation.status, 'pending');
    assert.equal(wrongPreview.body.invitation.emailMismatch, true);
    assert.equal('closetName' in wrongPreview.body.invitation, false);
    assert.equal('inviterItemCount' in wrongPreview.body.invitation, false);
    assert.equal(wrongPreview.raw.includes(closetName), false);

    const anonPreview = await previewInvitation(invite.token);
    assert.equal(anonPreview.status, 200);
    assert.equal(anonPreview.body.ok, true);
    assert.equal(anonPreview.body.invitation.valid, true);
    assert.equal(anonPreview.body.invitation.emailMismatch, false);
    assert.equal(anonPreview.body.invitation.closetName, closetName);
    assert.equal(anonPreview.body.invitation.inviterItemCount, 1);
  });

  it('allows any other member to accept a non-email link invitation', async () => {
    const closetKey = await createSharedCloset(owner.token, '링크 초대 옷장');
    const invite = await createInvitation(owner.token, {
      closetKey,
      mode: 'invite',
      channel: 'link',
    });

    const accept = await acceptInvitation(invite.token, wrongUser.token);
    assert.equal(accept.status, 200);
    assert.equal(accept.body.ok, true);
    assert.equal(accept.body.closet?.closetKey, closetKey);
  });

  it('returns only valid and status for revoked, accepted, and expired invitation previews', async () => {
    const closetKey = await createSharedCloset(owner.token, '비활성 초대 옷장');

    const revokedInvite = await createInvitation(owner.token, {
      closetKey,
      mode: 'invite',
      channel: 'link',
    });
    const revokeRes = await fetch(`${baseUrl}/api/closets/invitations/${revokedInvite.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(revokeRes.status, 200);

    const revokedPreview = await previewInvitation(revokedInvite.token);
    assert.equal(revokedPreview.status, 200);
    assert.equal(revokedPreview.body.invitation.valid, false);
    assert.equal(revokedPreview.body.invitation.status, 'revoked');
    assert.deepEqual(Object.keys(revokedPreview.body.invitation), ['valid', 'status']);

    const acceptedInvite = await createInvitation(owner.token, {
      closetKey,
      mode: 'invite',
      channel: 'link',
    });
    const acceptRes = await acceptInvitation(acceptedInvite.token, otherMember.token);
    assert.equal(acceptRes.status, 200);

    const acceptedPreview = await previewInvitation(acceptedInvite.token);
    assert.equal(acceptedPreview.status, 200);
    assert.equal(acceptedPreview.body.invitation.valid, false);
    assert.equal(acceptedPreview.body.invitation.status, 'accepted');
    assert.deepEqual(Object.keys(acceptedPreview.body.invitation), ['valid', 'status']);

    const expiredInvite = await createInvitation(owner.token, {
      closetKey,
      mode: 'invite',
      channel: 'link',
    });
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    await db
      .prepare('UPDATE closet_invitations SET expires_at = ? WHERE id = ?')
      .run(pastIso, expiredInvite.id);

    const expiredPreview = await previewInvitation(expiredInvite.token);
    assert.equal(expiredPreview.status, 200);
    assert.equal(expiredPreview.body.invitation.valid, false);
    assert.equal(expiredPreview.body.invitation.status, 'expired');
    assert.deepEqual(Object.keys(expiredPreview.body.invitation), ['valid', 'status']);
  });

  it('treats preview as revoked with no closet name when the inviter editor was removed', async () => {
    const closetName = '권한 회수 옷장';
    const closetKey = await createSharedCloset(owner.token, closetName);

    const joinInvite = await createInvitation(owner.token, {
      closetKey,
      mode: 'invite',
      channel: 'link',
    });
    const joinRes = await acceptInvitation(joinInvite.token, otherMember.token);
    assert.equal(joinRes.status, 200);

    const editorInvite = await createInvitation(otherMember.token, {
      closetKey,
      mode: 'invite',
      channel: 'link',
    });

    const removeRes = await fetch(
      `${baseUrl}/api/closets/${encodeURIComponent(closetKey)}/members/${otherMember.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${owner.token}` },
      }
    );
    assert.equal(removeRes.status, 200);

    const preview = await previewInvitation(editorInvite.token);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.ok, true);
    assert.equal(preview.body.invitation.valid, false);
    assert.equal(preview.body.invitation.status, 'revoked');
    assert.equal('closetName' in preview.body.invitation, false);
    assert.equal(preview.raw.includes(closetName), false);
    assert.deepEqual(Object.keys(preview.body.invitation), ['valid', 'status']);
  });
});
