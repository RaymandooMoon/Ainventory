import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-cbt-auth-fb-test-'));
const isolatedDbPath = path.join(tmpDir, 'test-cbt.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.CBT_BATCH_API_TOKEN;
delete process.env.RESEND_API_KEY;
delete process.env.RESEND_FROM_EMAIL;
delete process.env.CLOSET_INVITE_FROM_EMAIL;
// Without a token the approval step has nothing to call GitHub with.
delete process.env.GITHUB_TOKEN;
delete process.env.GITHUB_ACTIONS_DISPATCH_TOKEN;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  mailerMod,
  closetMailMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/mailer.js'),
  import('../../server/closetInviteEmail.js'),
]);

// Valid 1x1 lossless WebP (starts with RIFF....WEBP)
const TINY_WEBP_BASE64 = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const TINY_WEBP_DATA_URL = `data:image/webp;base64,${TINY_WEBP_BASE64}`;

/** The stored picture is a new one: same kind and size as the sent one, without its location or other hidden data. */
async function assertCleanPicture(bytes: ArrayBuffer | Buffer, format: string, width: number, height: number) {
  const info = await sharp(Buffer.from(bytes as ArrayBuffer)).metadata();
  assert.deepEqual([info.format, info.width, info.height], [format, width, height]);
  assert.deepEqual([info.exif, info.xmp, info.iptc, info.orientation], [undefined, undefined, undefined, undefined]);
}

interface CapturedResendRequest {
  url: string;
  authHeader: string;
  body: {
    from: string;
    to: string[];
    subject: string;
    html: string;
    text: string;
  };
}

describe('CBT Auth Mailer, DB-Backed OTP/Reset, Invite Gate, Admin Fixes & CBT Feedback API', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  const capturedEmails: CapturedResendRequest[] = [];

  const mockMailFetch = async (url: string | URL, init?: RequestInit) => {
    const headers = (init?.headers || {}) as Record<string, string>;
    const body = JSON.parse(String(init?.body || '{}'));
    capturedEmails.push({
      url: String(url),
      authHeader: String(headers.Authorization || headers.authorization || ''),
      body,
    });
    return new Response(JSON.stringify({ id: `re_mock_${capturedEmails.length}` }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  let mockGoogleSub = 'google_cbt_sub_001';
  let mockGoogleEmail = 'cbt_google_user@gmail.com';
  const fakeGoogleVerifier = async (_credential: string, expectedClientId: string) => ({
    sub: mockGoogleSub,
    email: mockGoogleEmail,
    email_verified: true,
    name: 'CBT Google Tester',
    aud: expectedClientId,
    iss: 'https://accounts.google.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use(
      '/api',
      createApiRouter({
        mailFetchImpl: mockMailFetch,
        outboxDir: isolatedOutboxDir,
        verifyGoogleIdToken: fakeGoogleVerifier,
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as { token?: string };
    adminToken = String(loginBody.token || '');
    assert.ok(adminToken.length > 10);
  });

  after(async () => {
    delete process.env.CBT_INVITE_GATE_ENABLED;
    delete process.env.CBT_BATCH_API_TOKEN;
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
    delete process.env.GOOGLE_CLIENT_ID;
    process.env.NODE_ENV = 'test';
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('mailer supports non-prod outbox fallback, prod missing_key guard, Resend delivery, and closetInviteEmail RESEND_FROM_EMAIL fallback', async () => {
    // 1. closetInviteEmail fallback checks RESEND_FROM_EMAIL
    process.env.RESEND_FROM_EMAIL = 'iNVTRY Test <hello@ainvtry.com>';
    delete process.env.CLOSET_INVITE_FROM_EMAIL;
    const invitePayload = closetMailMod.buildClosetInviteEmailPayload({
      inviteeEmail: 'friend@example.com',
      inviterName: '민수',
      closetName: '우리 옷장',
      mode: 'invite',
      inviteUrl: 'https://ainvtry.com/invite/abc',
    });
    assert.equal(invitePayload.from, 'iNVTRY Test <hello@ainvtry.com>');

    // 2. Non-production outbox fallback when RESEND_API_KEY is unset
    const outboxRes = await mailerMod.sendVerificationOtpEmail(
      { to: 'outbox-user@example.com', code: '482910', lang: 'ko' },
      {
        env: { NODE_ENV: 'development' },
        outboxDir: isolatedOutboxDir,
      }
    );
    assert.equal(outboxRes.delivered, false);
    assert.equal(outboxRes.provider, 'outbox');
    assert.ok(outboxRes.outboxPath && fs.existsSync(outboxRes.outboxPath));
    const outboxHtml = fs.readFileSync(outboxRes.outboxPath, 'utf8');
    assert.match(outboxHtml, /482 910/);

    // 3. Production fails safely with missing_key when RESEND_API_KEY is unset
    const prodRes = await mailerMod.sendEmail(
      { to: 'prod-user@example.com', subject: 'Test', html: '<p>Hi</p>', text: 'Hi' },
      { env: { NODE_ENV: 'production' } }
    );
    assert.equal(prodRes.delivered, false);
    assert.equal(prodRes.provider, 'missing_key');
    assert.equal(prodRes.error, 'RESEND_API_KEY_NOT_CONFIGURED');

    // 4. Resend API delivery when RESEND_API_KEY is configured
    capturedEmails.length = 0;
    const mockResendFixture = ['unit', 'resend', 'fixture', '01'].join('_');
    const sentRes = await mailerMod.sendPasswordResetEmail(
      { to: 'resend-user@example.com', code: '731905', lang: 'en', expiresMinutes: 15 },
      {
        env: {
          NODE_ENV: 'production',
          RESEND_API_KEY: mockResendFixture,
          RESEND_FROM_EMAIL: 'iNVTRY <noreply@ainvtry.com>',
        },
        fetchImpl: mockMailFetch,
      }
    );
    assert.equal(sentRes.delivered, true);
    assert.equal(sentRes.provider, 'resend');
    assert.equal(capturedEmails.length, 1);
    assert.equal(capturedEmails[0].authHeader, `Bearer ${mockResendFixture}`);
    assert.equal(capturedEmails[0].body.from, 'iNVTRY <noreply@ainvtry.com>');
    assert.deepEqual(capturedEmails[0].body.to, ['resend-user@example.com']);
    assert.match(capturedEmails[0].body.subject, /731905/);
  });

  it('persists hashed OTP in email_otp_codes, completes DB-backed OTP signup, and runs end-to-end password reset with session revocation', async () => {
    const flowMailFixture = ['unit', 'resend', 'flow', '02'].join('_');
    process.env.RESEND_API_KEY = flowMailFixture;
    process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
    capturedEmails.length = 0;

    const email = 'db_otp_reset_user@example.com';

    // 1. Send verification OTP -> stored hashed in email_otp_codes + sent via Resend
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as {
      ok: boolean;
      delivered: boolean;
      devPreviewCode?: string;
      devOtpCode?: string;
    };
    assert.equal(otpBody.ok, true);
    assert.equal(otpBody.delivered, true);
    assert.match(String(otpBody.devOtpCode || ''), /^\d{6}$/);
    assert.equal(otpBody.devOtpCode, otpBody.devPreviewCode);
    assert.equal(capturedEmails.length, 1);

    const dbOtpRow = await dbMod.default
      .prepare('SELECT email, code_hash, purpose, attempts FROM email_otp_codes WHERE email = ?')
      .get(email);
    assert.ok(dbOtpRow, 'Expected OTP row in email_otp_codes');
    assert.equal(dbOtpRow.purpose, 'register');
    assert.notEqual(dbOtpRow.code_hash, otpBody.devOtpCode, 'OTP must be stored as SHA-256 hash');
    assert.equal(String(dbOtpRow.code_hash).length, 64);

    // 2. Wrong OTP fails and increments attempts
    const wrongOtpRes = await fetch(`${baseUrl}/api/auth/verify-email-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: otpBody.devOtpCode === '000000' ? '111111' : '000000' }),
    });
    assert.equal(wrongOtpRes.status, 400);

    // 3. Correct OTP verifies, then register-email creates user and consumes email_otp_codes row
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: otpBody.devOtpCode }),
    });
    assert.equal(verifyRes.status, 200);

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: otpBody.devOtpCode,
        password: 'OldPassword123!',
        displayName: 'OTP 리셋 테스터',
        gender: 'female',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as { token: string; user: { id: number; email: string } };
    const oldSessionToken = regBody.token;
    assert.ok(oldSessionToken.length > 10);

    const afterConsumeOtp = await dbMod.default
      .prepare('SELECT email FROM email_otp_codes WHERE email = ?')
      .get(email);
    assert.equal(afterConsumeOtp, undefined, 'OTP row should be consumed after registration');

    // 4. Confirm active session works before reset
    const meBefore = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${oldSessionToken}` },
    });
    assert.equal(meBefore.status, 200);

    // 5. Request password reset (never leaks existence for unknown emails)
    delete process.env.ALLOW_DEV_OTP_PREVIEW;
    const unknownResetRes = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'does-not-exist@example.com' }),
    });
    assert.equal(unknownResetRes.status, 200);
    const unknownResetBody = (await unknownResetRes.json()) as { ok: boolean; devOtpCode?: string };
    assert.equal(unknownResetBody.ok, true);
    assert.equal(unknownResetBody.devOtpCode, undefined);

    process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
    capturedEmails.length = 0;
    const resetReqRes = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    assert.equal(resetReqRes.status, 200);
    const resetReqBody = (await resetReqRes.json()) as { ok: boolean; devOtpCode?: string };
    assert.equal(resetReqBody.ok, true);
    assert.match(String(resetReqBody.devOtpCode || ''), /^\d{6}$/);
    assert.equal(capturedEmails.length, 1);

    const dbResetRow = await dbMod.default
      .prepare('SELECT email, code_hash FROM password_reset_tokens WHERE email = ?')
      .get(email);
    assert.ok(dbResetRow, 'Expected reset token row in password_reset_tokens');
    assert.equal(String(dbResetRow.code_hash).length, 64);

    // 6. Wrong reset code is rejected
    const badConfirmRes = await fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: resetReqBody.devOtpCode === '999999' ? '888888' : '999999',
        newPassword: 'NewPassword456!',
      }),
    });
    assert.equal(badConfirmRes.status, 400);

    // 7. Correct reset code updates password, revokes active sessions, and deletes token
    const confirmRes = await fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: resetReqBody.devOtpCode,
        newPassword: 'NewPassword456!',
      }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = (await confirmRes.json()) as { ok: boolean; sessionsRevoked: boolean };
    assert.equal(confirmBody.ok, true);
    assert.equal(confirmBody.sessionsRevoked, true);

    // Replay of consumed code must fail
    const replayRes = await fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: resetReqBody.devOtpCode,
        newPassword: 'AnotherPassword789!',
      }),
    });
    assert.equal(replayRes.status, 400);

    // Old session token must be revoked (401)
    const meAfter = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${oldSessionToken}` },
    });
    assert.equal(meAfter.status, 401);

    // Old password rejected, new password succeeds
    const oldLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: email, password: 'OldPassword123!' }),
    });
    assert.equal(oldLoginRes.status, 401);

    const newLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: email, password: 'NewPassword456!' }),
    });
    assert.equal(newLoginRes.status, 200);
  });

  it('fixes POST /api/admin/users to accept camelCase displayName and fixes GET /api/uploads/signed-url/:filename expiresInSec & expiresAt', async () => {
    // 1. P0-4 Admin user creation with displayName (camelCase)
    const createRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        username: 'camel_admin_user',
        password: 'CamelUser123!',
        displayName: '카멜 테스터',
        role: 'member',
      }),
    });
    assert.equal(createRes.status, 201);
    const createBody = (await createRes.json()) as {
      ok: boolean;
      id: number;
      user?: { id: number; displayName: string; display_name: string };
    };
    assert.equal(createBody.ok, true);
    assert.ok(createBody.id > 0);
    assert.equal(createBody.user?.displayName, '카멜 테스터');
    assert.equal(createBody.user?.display_name, '카멜 테스터');

    // 2. Log in as new user, create garment with uploaded WebP, verify signed URL returns expiresInSec & valid expiresAt ISO
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'camel_admin_user', password: 'CamelUser123!' }),
    });
    assert.equal(loginRes.status, 200);
    const { token: memberToken } = (await loginRes.json()) as { token: string };

    const garmentRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberToken}`,
      },
      body: JSON.stringify({
        name: '서명 URL 테스트 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '블랙',
        color_hex: '#1C1C1E',
        image_data: TINY_WEBP_DATA_URL,
      }),
    });
    assert.equal(garmentRes.status, 201);
    const garmentBody = (await garmentRes.json()) as { garment?: { image_url?: string } };
    const imageUrl = String(garmentBody.garment?.image_url || '');
    assert.match(imageUrl, /^\/uploads\/.+\.webp$/);
    const filename = imageUrl.replace('/uploads/', '');

    const signedRes = await fetch(`${baseUrl}/api/uploads/signed-url/${encodeURIComponent(filename)}`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(signedRes.status, 200);
    const signedBody = (await signedRes.json()) as {
      ok: boolean;
      url: string;
      expiresInSec?: number;
      expiresAt?: string;
    };
    assert.equal(signedBody.ok, true);
    assert.equal(signedBody.url, imageUrl);
    assert.equal(signedBody.expiresInSec, 900);
    assert.equal(typeof signedBody.expiresAt, 'string');
    const parsedExpires = Date.parse(String(signedBody.expiresAt));
    assert.ok(Number.isFinite(parsedExpires) && parsedExpires > Date.now() + 60_000);
  });

  it('enforces CBT invite code gate (reject/allow/atomic redeem/allowlist/Google OAuth) when CBT_INVITE_GATE_ENABLED=true', async () => {
    delete process.env.CBT_INVITE_GATE_ENABLED;
    const statusOff = await (await fetch(`${baseUrl}/api/cbt/gate-status`)).json();
    assert.equal(statusOff.gateEnabled, false);

    process.env.CBT_INVITE_GATE_ENABLED = 'true';
    process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
    process.env.GOOGLE_CLIENT_ID = 'test-cbt-google-client.apps.googleusercontent.com';

    const statusOn = await (await fetch(`${baseUrl}/api/cbt/gate-status`)).json();
    assert.equal(statusOn.gateEnabled, true);

    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    // 1. Admin creates 1-use invite code and 1 allowlisted email
    const createInviteRes = await fetch(`${baseUrl}/api/admin/cbt/invites`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ code: 'CBT-VIP-001', label: '1st wave tester', maxUses: 1 }),
    });
    assert.equal(createInviteRes.status, 201);
    const createInviteBody = (await createInviteRes.json()) as {
      ok: boolean;
      invite: { code: string; maxUses: number; usedCount: number };
    };
    assert.equal(createInviteBody.invite.code, 'CBT-VIP-001');
    assert.equal(createInviteBody.invite.usedCount, 0);

    const createGoogleInviteRes = await fetch(`${baseUrl}/api/admin/cbt/invites`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ code: 'CBT-GOOG-01', label: 'Google tester', maxUses: 1 }),
    });
    assert.equal(createGoogleInviteRes.status, 201);

    const allowRes = await fetch(`${baseUrl}/api/admin/cbt/allowlist`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ email: 'vip_allowlisted@example.com', note: 'Founder friend' }),
    });
    assert.equal(allowRes.status, 201);

    // Verify Admin list endpoints
    const invitesList = await (
      await fetch(`${baseUrl}/api/admin/cbt/invites`, { headers: adminHeaders })
    ).json();
    assert.ok(invitesList.invites.some((i: { code: string }) => i.code === 'CBT-VIP-001'));

    const allowList = await (
      await fetch(`${baseUrl}/api/admin/cbt/allowlist`, { headers: adminHeaders })
    ).json();
    assert.ok(
      allowList.allowlist.some((a: { email: string }) => a.email === 'vip_allowlisted@example.com')
    );

    // Helper to get pre-reg OTP
    const getOtp = async (targetEmail: string) => {
      const r = await fetch(`${baseUrl}/api/auth/send-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail }),
      });
      assert.equal(r.status, 200);
      const j = (await r.json()) as { devOtpCode: string };
      return j.devOtpCode;
    };

    // 2. Email signup WITHOUT invite code -> 403 CBT_INVITE_REQUIRED
    const blockedEmail = 'uninvited_cbt@example.com';
    const blockedOtp = await getOtp(blockedEmail);
    const blockedReg = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: blockedEmail,
        code: blockedOtp,
        password: 'Password123!',
        displayName: 'Uninvited',
      }),
    });
    assert.equal(blockedReg.status, 403);
    const blockedJson = (await blockedReg.json()) as { code?: string };
    assert.equal(blockedJson.code, 'CBT_INVITE_REQUIRED');

    // 3. Email signup WITH invalid code -> 403 CBT_INVITE_INVALID
    const invalidReg = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: blockedEmail,
        code: blockedOtp,
        password: 'Password123!',
        displayName: 'Uninvited',
        inviteCode: 'WRONG-CODE-999',
      }),
    });
    assert.equal(invalidReg.status, 403);
    assert.equal(((await invalidReg.json()) as { code?: string }).code, 'CBT_INVITE_INVALID');

    // 4. Email signup WITH valid 1-use code -> 201 and increments used_count to 1
    const invitedReg = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: blockedEmail,
        code: blockedOtp,
        password: 'Password123!',
        displayName: 'Invited Tester',
        inviteCode: 'cbt-vip-001',
      }),
    });
    assert.equal(invitedReg.status, 201);

    // 5. Reusing the exhausted 1-use code fails with 403 CBT_INVITE_EXHAUSTED
    const secondEmail = 'second_cbt_user@example.com';
    const secondOtp = await getOtp(secondEmail);
    const exhaustedReg = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: secondEmail,
        code: secondOtp,
        password: 'Password123!',
        displayName: 'Second Tester',
        inviteCode: 'CBT-VIP-001',
      }),
    });
    assert.equal(exhaustedReg.status, 403);
    assert.equal(((await exhaustedReg.json()) as { code?: string }).code, 'CBT_INVITE_EXHAUSTED');

    // 6. Allowlisted email registers cleanly WITHOUT any invite code
    const allowOtp = await getOtp('vip_allowlisted@example.com');
    const allowReg = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'vip_allowlisted@example.com',
        code: allowOtp,
        password: 'Password123!',
        displayName: 'Allowlisted VIP',
      }),
    });
    assert.equal(allowReg.status, 201);

    // 7. Google OAuth brand-new user blocked without invite code, allowed with invite code, re-login allowed without code
    mockGoogleSub = 'google_cbt_sub_901';
    mockGoogleEmail = 'google_cbt_901@gmail.com';
    const googleBlocked = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'hdr.pay.sig' }),
    });
    assert.equal(googleBlocked.status, 403);
    assert.equal(((await googleBlocked.json()) as { code?: string }).code, 'CBT_INVITE_REQUIRED');

    const googleAllowed = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'hdr.pay.sig', inviteCode: 'CBT-GOOG-01' }),
    });
    assert.equal(googleAllowed.status, 200);
    const googleBody = (await googleAllowed.json()) as { ok: boolean; isNewUser: boolean };
    assert.equal(googleBody.ok, true);
    assert.equal(googleBody.isNewUser, true);

    // Existing Google user signing back in does NOT require an invite code
    const googleRelogin = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'hdr.pay.sig' }),
    });
    assert.equal(googleRelogin.status, 200);
    assert.equal(((await googleRelogin.json()) as { isNewUser: boolean }).isNewUser, false);

    // 8. Admin cleanup (DELETE endpoints)
    const delInvite = await fetch(`${baseUrl}/api/admin/cbt/invites/CBT-VIP-001`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(delInvite.status, 200);

    const delAllow = await fetch(
      `${baseUrl}/api/admin/cbt/allowlist/${encodeURIComponent('vip_allowlisted@example.com')}`,
      { method: 'DELETE', headers: adminHeaders }
    );
    assert.equal(delAllow.status, 200);

    delete process.env.CBT_INVITE_GATE_ENABLED;
  });

  it('supports CBT feedback with WebP screenshot, P0 crash alert, 7-day signed screenshot URL, and batch triage with CBT_BATCH_API_TOKEN', async () => {
    process.env.CBT_BATCH_API_TOKEN = 'cbt_batch_secret_token_987654321';
    const alertMailFixture = ['unit', 'resend', 'alert', '03'].join('_');
    process.env.RESEND_API_KEY = alertMailFixture;
    capturedEmails.length = 0;

    // 1. Guest/onboarding P0 crash report with tiny WebP screenshot + diagnostics secret scrubbing
    const crashRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'crash',
        message: '3D 아바타 로딩 직후 WebGL 컨텍스트가 초기화되었습니다.',
        screenshotDataUrl: TINY_WEBP_DATA_URL,
        route: '/app/onboarding',
        viewport: '390x844',
        deviceInfo: 'iPhone 15 Pro / Safari 18',
        appVersion: '0.1.0-cbt',
        userEmail: 'guest_crash@example.com',
        diagnostics: {
          theme: 'dark',
          navOpacity: 0.92,
          authHeader: 'Bearer super_secret_token_should_be_scrubbed',
          consoleErrors: ['WebGL context lost: Bearer abcdef1234567890'],
        },
      }),
    });
    assert.equal(crashRes.status, 201);
    const crashBody = (await crashRes.json()) as {
      ok: boolean;
      id: number;
      notifiedImmediately: boolean;
    };
    assert.equal(crashBody.ok, true);
    assert.ok(crashBody.id > 0);
    assert.equal(crashBody.notifiedImmediately, true);

    // Give the non-blocking immediate P0 alert microtask a moment to finish
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.ok(
      capturedEmails.some((m) => m.body.subject.includes(`[iNVTRY CBT P0] #${crashBody.id}`)),
      'Expected immediate P0 alert email to be sent to founder'
    );

    // 2. Authenticated normal bug feedback (does NOT trigger immediate P0 alert)
    const beforeCount = capturedEmails.length;
    const bugRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        category: 'improvement',
        severity: 'normal',
        message: '옷장 필터 버튼 간격을 조금 넓히면 좋겠습니다.',
        route: '/app/closet',
      }),
    });
    assert.equal(bugRes.status, 201);
    const bugBody = (await bugRes.json()) as { ok: boolean; id: number; notifiedImmediately: boolean };
    assert.equal(bugBody.notifiedImmediately, false);
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(capturedEmails.length, beforeCount);

    // 3. Batch endpoint rejects unauthenticated or wrong Bearer token
    const unauthBatch = await fetch(`${baseUrl}/api/admin/cbt-feedback/batch`);
    assert.equal(unauthBatch.status, 401);

    const wrongBatch = await fetch(`${baseUrl}/api/admin/cbt-feedback/batch`, {
      headers: { Authorization: 'Bearer wrong_batch_token' },
    });
    assert.equal(wrongBatch.status, 401);

    // 4. Batch endpoint succeeds with CBT_BATCH_API_TOKEN and returns signed screenshotUrl + healthStats
    const batchRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/batch`, {
      headers: { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` },
    });
    assert.equal(batchRes.status, 200);
    const batchBody = (await batchRes.json()) as {
      ok: boolean;
      count: number;
      reports: Array<{
        id: number;
        severity: string;
        screenshotUrl: string | null;
        diagnostics: Record<string, unknown> | null;
      }>;
      healthStats: {
        totalReportsSince: number;
        pendingDigestCount: number;
        bySeverity: { p0_crash: number };
      };
    };
    assert.equal(batchBody.ok, true);
    assert.ok(batchBody.count >= 2);
    assert.equal(batchBody.reports[0].id, crashBody.id, 'P0 crash should be prioritized first');
    assert.ok(batchBody.healthStats.bySeverity.p0_crash >= 1);

    // Verify secrets in diagnostics were scrubbed
    const diagStr = JSON.stringify(batchBody.reports[0].diagnostics || {});
    assert.ok(!diagStr.includes('super_secret_token'), 'Diagnostics must scrub tokens');
    assert.match(diagStr, /\[REDACTED\]/);

    // 5. Retrieve screenshot via 7-day signed URL WITHOUT any auth headers!
    const signedUrl = String(batchBody.reports[0].screenshotUrl || '');
    assert.match(signedUrl, /\/api\/admin\/cbt-feedback\/\d+\/screenshot\?sig=.+&exp=\d+/);
    const signedPathAndQuery = new URL(signedUrl).pathname + new URL(signedUrl).search;

    const ssRes = await fetch(`${baseUrl}${signedPathAndQuery}`);
    assert.equal(ssRes.status, 200);
    assert.equal(ssRes.headers.get('content-type'), 'image/webp');
    const ssBytes = Buffer.from(await ssRes.arrayBuffer());
    await assertCleanPicture(ssBytes, 'webp', 1, 1);

    // Tampered signature must be rejected (401)
    const tamperedUrl = signedPathAndQuery.replace(/sig=[^&]+/, 'sig=tampered_invalid_sig');
    const tamperedRes = await fetch(`${baseUrl}${tamperedUrl}`);
    assert.equal(tamperedRes.status, 401);

    // 6. Triage PATCH with CBT_BATCH_API_TOKEN updates status/bucket/PR/digest_sent_at
    const triageRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/${crashBody.id}/triage`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}`,
      },
      body: JSON.stringify({
        status: 'pr_opened',
        triage_bucket: 'agent_auto',
        triage_summary: 'WebGL context lost recovery guard missing on onboarding mount',
        triage_recommendation: 'Merge PR after E2E pass',
        github_pr_url: 'https://github.com/RaymandooMoon/Ainventory/pull/999',
        markDigestSent: true,
      }),
    });
    assert.equal(triageRes.status, 200);
    const triageBody = (await triageRes.json()) as {
      ok: boolean;
      report: { status: string; triage_bucket: string; digest_sent_at: string | null };
    };
    assert.equal(triageBody.ok, true);
    assert.equal(triageBody.report.status, 'pr_opened');
    assert.equal(triageBody.report.triage_bucket, 'agent_auto');
    assert.ok(triageBody.report.digest_sent_at);

    // Batch should no longer return the already-digested crash report
    const batchAfter = await (
      await fetch(`${baseUrl}/api/admin/cbt-feedback/batch`, {
        headers: { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` },
      })
    ).json();
    assert.equal(
      batchAfter.reports.some((r: { id: number }) => r.id === crashBody.id),
      false
    );

    // Admin Feedback Inbox (Admin RBAC) still lists all reports including triaged ones
    const inboxRes = await fetch(`${baseUrl}/api/admin/cbt-feedback`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(inboxRes.status, 200);
    const inboxBody = (await inboxRes.json()) as {
      ok: boolean;
      total: number;
      reports: Array<{ id: number; status: string }>;
    };
    assert.equal(inboxBody.ok, true);
    assert.ok(inboxBody.reports.some((r) => r.id === crashBody.id && r.status === 'pr_opened'));
  });

  it('supports up to 3 extra image attachments with index-scoped signed URLs, tampering rejection, >3 rejection, and idempotent schema migration', async () => {
    const batchAuthValue = ['cbt', 'batch', 'multi', 'img', '987654'].join('_');
    process.env.CBT_BATCH_API_TOKEN = batchAuthValue;

    const TINY_PNG_BASE64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

    // A phone photo on its side, with the place it was taken.
    const TINY_JPEG_BYTES = await sharp({ create: { width: 6, height: 4, channels: 3, background: '#336699' } })
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '12/1 34/1 56/1', GPSLongitudeRef: 'E', GPSLongitude: '11/1 22/1 33/1' } })
      .jpeg()
      .toBuffer();
    assert.ok((await sharp(TINY_JPEG_BYTES).metadata()).exif);
    const TINY_JPEG_DATA_URL = `data:image/jpeg;base64,${TINY_JPEG_BYTES.toString('base64')}`;

    // 1. Reject > 3 attachments cleanly with HTTP 400 TOO_MANY_ATTACHMENTS
    const tooManyRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        category: 'bug',
        message: '첨부 이미지 초과 테스트',
        attachments: [
          TINY_PNG_DATA_URL,
          TINY_JPEG_DATA_URL,
          TINY_WEBP_DATA_URL,
          TINY_PNG_DATA_URL,
        ],
      }),
    });
    assert.equal(tooManyRes.status, 400);
    const tooManyBody = (await tooManyRes.json()) as { ok: boolean; code?: string };
    assert.equal(tooManyBody.ok, false);
    assert.equal(tooManyBody.code, 'TOO_MANY_ATTACHMENTS');

    // 2. Reject invalid image magic bytes inside attachments with HTTP 400
    const badMagicRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        category: 'bug',
        message: '잘못된 첨부 바이트 테스트',
        attachments: [`data:image/png;base64,${Buffer.from('plain-text-not-png').toString('base64')}`],
      }),
    });
    assert.equal(badMagicRes.status, 400);
    const badMagicBody = (await badMagicRes.json()) as { ok: boolean; code?: string };
    assert.equal(badMagicBody.ok, false);
    assert.equal(badMagicBody.code, 'INVALID_SCREENSHOT_BYTES');

    const storedFeedbackPictures = () => fs.readdirSync(dbMod.UPLOADS_DIR).filter((name) => name.startsWith('cbt-fb-'));
    // A picture that grows past 2 MB when encoded again is made smaller, and the feedback still arrives.
    const noise = sharp({ create: { width: 3200, height: 2400, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 60 } } });
    for (const [format, sent, width, height] of [
      ['jpeg', await noise.clone().jpeg({ quality: 30 }).toBuffer(), 1600, 1200],
      ['png', await noise.clone().extract({ left: 0, top: 0, width: 2200, height: 1650 }).png({ palette: true, colours: 16 }).toBuffer(), 960, 720],
    ] as const) {
      const again = await (format === 'png' ? sharp(sent).png() : sharp(sent).jpeg({ quality: 90 })).toBuffer();
      assert.ok(sent.length <= 2 * 1024 * 1024, `${format} is accepted as sent`);
      assert.ok(again.length > 2 * 1024 * 1024, `${format} grows past the limit`);
      const before = new Set(storedFeedbackPictures());
      const res = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ category: 'bug', message: `큰 ${format} 테스트`, screenshotDataUrl: `data:image/${format};base64,${sent.toString('base64')}` }),
      });
      assert.equal(res.status, 201);
      const [stored] = storedFeedbackPictures().filter((name) => !before.has(name));
      const bytes = fs.readFileSync(path.join(dbMod.UPLOADS_DIR, stored));
      assert.ok(bytes.length <= 2 * 1024 * 1024);
      await assertCleanPicture(bytes, format, width, height);
    }

    // A picture that starts right but does not open is refused, and the good one sent with it is not stored.
    const uploadsBefore = storedFeedbackPictures();
    const brokenRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        category: 'bug',
        message: '열리지 않는 첨부 테스트',
        screenshotDataUrl: TINY_WEBP_DATA_URL,
        attachments: [`data:image/jpeg;base64,${TINY_JPEG_BYTES.subarray(0, 120).toString('base64')}`],
      }),
    });
    assert.equal(brokenRes.status, 400);
    assert.equal(((await brokenRes.json()) as { code?: string }).code, 'INVALID_SCREENSHOT_BYTES');
    assert.deepEqual(storedFeedbackPictures(), uploadsBefore);

    // 3. Submit report with primary WebP screenshot + 2 extra attachments (PNG + JPEG)
    const createRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        category: 'bug',
        severity: 'high',
        message: '스튜디오 피팅 화면에서 추가 이미지 2장을 함께 첨부합니다.',
        screenshotDataUrl: TINY_WEBP_DATA_URL,
        attachments: [TINY_PNG_DATA_URL, TINY_JPEG_DATA_URL],
        route: '/app#studio',
        viewport: '390x844',
      }),
    });
    assert.equal(createRes.status, 201);
    const createBody = (await createRes.json()) as {
      ok: boolean;
      id: number;
      notifiedImmediately: boolean;
      attachmentCount: number;
    };
    assert.equal(createBody.ok, true);
    assert.ok(createBody.id > 0);
    assert.equal(createBody.notifiedImmediately, false);
    assert.equal(createBody.attachmentCount, 2);

    // 4. GET /api/admin/cbt-feedback/batch exposes attachmentCount, attachmentUrls, and attachmentSignedUrls
    const batchRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/batch`, {
      headers: { Authorization: `Bearer ${batchAuthValue}` },
    });
    assert.equal(batchRes.status, 200);
    const batchBody = (await batchRes.json()) as {
      ok: boolean;
      reports: Array<{
        id: number;
        screenshotUrl: string | null;
        screenshotSignedUrl: string | null;
        attachmentCount: number;
        attachmentUrls: string[];
        attachmentSignedUrls: string[];
      }>;
    };
    const multiReport = batchBody.reports.find((r) => r.id === createBody.id);
    assert.ok(multiReport, 'Expected multi-image report in batch payload');
    assert.equal(multiReport.attachmentCount, 2);
    assert.equal(multiReport.attachmentUrls.length, 2);
    assert.equal(multiReport.attachmentSignedUrls.length, 2);
    assert.deepEqual(multiReport.attachmentUrls, multiReport.attachmentSignedUrls);
    assert.match(
      multiReport.attachmentSignedUrls[0],
      new RegExp(`/api/admin/cbt-feedback/${createBody.id}/screenshot\\?att=0&sig=.+&exp=\\d+`)
    );
    assert.match(
      multiReport.attachmentSignedUrls[1],
      new RegExp(`/api/admin/cbt-feedback/${createBody.id}/screenshot\\?att=1&sig=.+&exp=\\d+`)
    );

    // 5. GET /api/admin/cbt-feedback (Admin Inbox) also includes attachmentCount & signed attachment URLs
    const inboxRes = await fetch(`${baseUrl}/api/admin/cbt-feedback`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(inboxRes.status, 200);
    const inboxBody = (await inboxRes.json()) as {
      ok: boolean;
      reports: Array<{
        id: number;
        attachmentCount: number;
        attachmentUrls: string[];
        attachmentSignedUrls: string[];
      }>;
    };
    const inboxMulti = inboxBody.reports.find((r) => r.id === createBody.id);
    assert.ok(inboxMulti, 'Expected multi-image report in admin inbox');
    assert.equal(inboxMulti.attachmentCount, 2);
    assert.equal(inboxMulti.attachmentUrls.length, 2);
    assert.equal(inboxMulti.attachmentSignedUrls.length, 2);

    // 6. Fetch attachment 0 (PNG) and attachment 1 (JPEG) via signed URLs WITHOUT auth headers
    const att0Url = new URL(multiReport.attachmentSignedUrls[0]);
    const att0Res = await fetch(`${baseUrl}${att0Url.pathname}${att0Url.search}`);
    assert.equal(att0Res.status, 200);
    assert.equal(att0Res.headers.get('content-type'), 'image/png');
    await assertCleanPicture(await att0Res.arrayBuffer(), 'png', 1, 1);

    const att1Url = new URL(multiReport.attachmentSignedUrls[1]);
    const att1Res = await fetch(`${baseUrl}${att1Url.pathname}${att1Url.search}`);
    assert.equal(att1Res.status, 200);
    assert.equal(att1Res.headers.get('content-type'), 'image/jpeg');
    await assertCleanPicture(await att1Res.arrayBuffer(), 'jpeg', 4, 6);

    // Primary screenshot still works via its own signed URL
    const primaryUrl = new URL(String(multiReport.screenshotUrl));
    const primaryRes = await fetch(`${baseUrl}${primaryUrl.pathname}${primaryUrl.search}`);
    assert.equal(primaryRes.status, 200);
    assert.equal(primaryRes.headers.get('content-type'), 'image/webp');
    await assertCleanPicture(await primaryRes.arrayBuffer(), 'webp', 1, 1);

    // 7. Cross-index signature tampering MUST fail with 401
    // 7a. Using att=0's signature to read att=1
    const tamperedIdxSearch = att0Url.search.replace('att=0', 'att=1');
    const tamperedIdxRes = await fetch(`${baseUrl}${att0Url.pathname}${tamperedIdxSearch}`);
    assert.equal(tamperedIdxRes.status, 401);

    // 7b. Dropping att=0 from att=0's signature to read primary screenshot
    const strippedAttSearch = att0Url.search.replace('att=0&', '');
    const strippedAttRes = await fetch(`${baseUrl}${att0Url.pathname}${strippedAttSearch}`);
    assert.equal(strippedAttRes.status, 401);

    // 7c. Adding att=0 to primary screenshot's signature to read attachment 0
    const primaryAsAttRes = await fetch(`${baseUrl}${primaryUrl.pathname}${primaryUrl.search}&att=0`);
    assert.equal(primaryAsAttRes.status, 401);

    // 8. Admin/Batch Bearer auth supports ?att= and ?index=, validates bounds and syntax
    const adminAttRes = await fetch(
      `${baseUrl}/api/admin/cbt-feedback/${createBody.id}/screenshot?index=1`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(adminAttRes.status, 200);
    await assertCleanPicture(await adminAttRes.arrayBuffer(), 'jpeg', 4, 6);

    const outOfRangeRes = await fetch(
      `${baseUrl}/api/admin/cbt-feedback/${createBody.id}/screenshot?att=2`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(outOfRangeRes.status, 404);

    const invalidIdxRes = await fetch(
      `${baseUrl}/api/admin/cbt-feedback/${createBody.id}/screenshot?att=not-a-number`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(invalidIdxRes.status, 400);

    // 9. Idempotent schema migration adds attachment_keys_json on legacy tables safely
    const [{ createDatabaseAdapter }, fbServiceMod] = await Promise.all([
      import('../../server/dbAdapter.js'),
      import('../../server/cbtFeedbackService.js'),
    ]);
    const legacyDbPath = path.join(tmpDir, 'legacy-cbt.db');
    const legacyHandle = await createDatabaseAdapter({ dbPath: legacyDbPath });
    try {
      await legacyHandle.db.exec(`
        CREATE TABLE cbt_feedback_reports (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          category TEXT NOT NULL DEFAULT 'bug',
          severity TEXT NOT NULL DEFAULT 'normal',
          message TEXT NOT NULL,
          screenshot_key TEXT,
          status TEXT NOT NULL DEFAULT 'new',
          notified_immediately INTEGER NOT NULL DEFAULT 0,
          digest_sent_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      // First run migrates column; second run must be idempotent without throwing
      await fbServiceMod.ensureCbtFeedbackTable(legacyHandle.db);
      await fbServiceMod.ensureCbtFeedbackTable(legacyHandle.db);
      const cols = (await legacyHandle.db
        .prepare('PRAGMA table_info(cbt_feedback_reports)')
        .all()) as Array<{ name: string }>;
      assert.ok(cols.some((c) => c.name === 'user_id'));
      assert.ok(cols.some((c) => c.name === 'idempotency_key'));
      assert.ok(cols.some((c) => c.name === 'attachment_keys_json'));
      assert.ok(cols.some((c) => c.name === 'triage_plan_json'));
      assert.ok(cols.some((c) => c.name === 'approval_status'));
      const indexes = (await legacyHandle.db
        .prepare('PRAGMA index_list(cbt_feedback_reports)')
        .all()) as Array<{ name: string; unique: number }>;
      assert.ok(
        indexes.some((i) => i.name === 'idx_cbt_feedback_user_idempotency' && Number(i.unique) === 1)
      );
    } finally {
      await legacyHandle.db.close();
    }
  });

  // [UPM-OPS-04] CBT improvement plan, founder 1-click approval & Antigravity autonomous dev/deploy
  it('CBT improvement plan persistence, single-report fetch, and signed 1-click approval gate (GET read-only + POST idempotent)', async () => {
    const batchToken = 'test-cbt-approval-batch-token-999';
    process.env.CBT_BATCH_API_TOKEN = batchToken;
    try {
      const createRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'improvement',
          severity: 'normal',
          message: '설정을 변경해도 하단 문구는 바뀌지 않음',
          route: '/app#outfits',
          viewport: '411x862',
          deviceInfo: 'Android Chrome',
          appVersion: '0.1.0-cbt',
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { ok: boolean; id: number };
      assert.equal(created.ok, true);

      // 1. Persist structured improvement plan via PATCH /triage
      const patchRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/${created.id}/triage`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${batchToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'triaged',
          triageBucket: 'founder_required',
          triageSummary: '[/app#outfits] 설정 변경 시 하단 문구 미갱신',
          triageRecommendation: '승인 시 안티그라비티가 상태 바인딩을 수정합니다.',
          triagePlan: {
            rootCauseKo: '설정 변경 상태가 하단 문구 계산식에 반영되지 않습니다.',
            proposedFixKo: '단일 파생 상태로 연결해 즉시 갱신합니다.',
            implementationSteps: ['상태 확인', '바인딩 수정', '검증 및 배포'],
            targetFiles: ['src/components/OutfitStudioView.jsx'],
            deployImpactKo: '프론트엔드 UI만 반영',
            riskLevel: 'low',
          },
        }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as {
        ok: boolean;
        report: { triagePlan?: { rootCauseKo?: string } };
      };
      assert.equal(patched.ok, true);
      assert.match(String(patched.report?.triagePlan?.rootCauseKo || ''), /하단 문구/);

      // 2. Single-report detail endpoint returns triagePlan + signed approvalUrl (auth guarded)
      const unauthDetail = await fetch(`${baseUrl}/api/admin/cbt-feedback/${created.id}`);
      assert.equal(unauthDetail.status, 401);

      const detailRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/${created.id}`, {
        headers: { Authorization: `Bearer ${batchToken}` },
      });
      assert.equal(detailRes.status, 200);
      const detail = (await detailRes.json()) as {
        ok: boolean;
        report: { approvalUrl?: string; triagePlan?: { proposedFixKo?: string }; approval_status?: string | null };
      };
      assert.equal(detail.ok, true);
      assert.ok(detail.report.approvalUrl);
      assert.match(detail.report.approvalUrl, /\/api\/admin\/cbt-feedback\/\d+\/approve\?sig=.+&exp=\d+/);

      // 3. GET /approve is strictly read-only (safe against email prefetchers) & rejects tampered signatures
      const approvalUrl = new URL(detail.report.approvalUrl);
      const tamperedRes = await fetch(
        `${baseUrl}${approvalUrl.pathname}?sig=tampered&exp=${approvalUrl.searchParams.get('exp')}`
      );
      assert.equal(tamperedRes.status, 401);

      const landingRes = await fetch(`${baseUrl}${approvalUrl.pathname}${approvalUrl.search}`);
      assert.equal(landingRes.status, 200);
      assert.equal(landingRes.headers.get('x-frame-options'), 'DENY');
      assert.equal(landingRes.headers.get('referrer-policy'), 'no-referrer');
      assert.match(String(landingRes.headers.get('content-security-policy') || ''), /frame-ancestors 'none'/);
      const landingHtml = await landingRes.text();
      assert.match(landingHtml, /안티 개선 방안 \(제안\)/);
      assert.match(landingHtml, /승인 · 안티 개발 및 배포 실행/);
      assert.ok(!/<script\b/i.test(landingHtml), 'Landing page must remain script-free for CSP');

      // Verify GET did NOT mutate approval_status
      const afterGetDetail = (await (
        await fetch(`${baseUrl}/api/admin/cbt-feedback/${created.id}`, {
          headers: { Authorization: `Bearer ${batchToken}` },
        })
      ).json()) as { report: { approval_status?: string | null } };
      assert.equal(afterGetDetail.report.approval_status, null);

      // 4. POST /approve via signed form parameters records approval and prevents duplicate triggers
      const postRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/${created.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          sig: approvalUrl.searchParams.get('sig'),
          exp: approvalUrl.searchParams.get('exp'),
          decision: 'approve',
          mode: 'auto_deploy',
          founderNote: '하단 문구를 즉시 반영해 주세요.',
        }),
      });
      assert.equal(postRes.status, 200);
      const postBody = (await postRes.json()) as {
        ok: boolean;
        alreadyApproved: boolean;
        report: { status: string; approval_status: string; approval_mode: string; founder_note: string };
      };
      assert.equal(postBody.ok, true);
      assert.equal(postBody.alreadyApproved, false);
      assert.equal(postBody.report.status, 'approved_for_dev');
      assert.equal(postBody.report.approval_status, 'approved');
      assert.equal(postBody.report.approval_mode, 'auto_deploy');
      assert.equal(postBody.report.founder_note, '하단 문구를 즉시 반영해 주세요.');

      // Duplicate POST (even with forceRetry=true on email link) is cleanly idempotent
      const dupRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/${created.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          sig: approvalUrl.searchParams.get('sig'),
          exp: approvalUrl.searchParams.get('exp'),
          decision: 'approve',
          forceRetry: true,
        }),
      });
      assert.equal(dupRes.status, 200);
      const dupBody = (await dupRes.json()) as { alreadyApproved: boolean };
      assert.equal(dupBody.alreadyApproved, true);

      // 5. Reject/hold flow works via Admin Bearer session on a fresh report
      const secondCreated = (await (
        await fetch(`${baseUrl}/api/cbt/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ category: 'other', message: '보류 테스트용 피드백입니다.' }),
        })
      ).json()) as { id: number };
      const holdRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/${secondCreated.id}/approve`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ decision: 'reject', founderNote: '다음 스프린트에 검토' }),
      });
      assert.equal(holdRes.status, 200);
      const holdBody = (await holdRes.json()) as {
        ok: boolean;
        decision: string;
        report: { status: string; approval_status: string };
      };
      assert.equal(holdBody.ok, true);
      assert.equal(holdBody.decision, 'reject');
      assert.equal(holdBody.report.status, 'dismissed');
      assert.equal(holdBody.report.approval_status, 'rejected');
    } finally {
      delete process.env.CBT_BATCH_API_TOKEN;
    }
  });

  it('strips route query values and hash fragments and masks expanded diagnostics secrets in storage, reads, and P0 mail', async () => {
    const batchToken = ['cbt', 'privacy', 'batch', '01'].join('_');
    const prevBatch = process.env.CBT_BATCH_API_TOKEN;
    const prevResend = process.env.RESEND_API_KEY;
    process.env.CBT_BATCH_API_TOKEN = batchToken;
    process.env.RESEND_API_KEY = ['unit', 'resend', 'privacy', '04'].join('_');
    capturedEmails.length = 0;

    const fakeCode = ['oauth', 'code', 'val', '5555'].join('_');
    const fakeBareToken = ['tok', 'val', '6666'].join('_');
    const fakeAccessToken = ['at', 'live', 'secret', '1111'].join('_');
    const fakeRefreshToken = ['rt', 'live', 'secret', '2222'].join('_');
    const fakeIdToken = ['it', 'live', 'secret', '3333'].join('_');
    const fakeApiKey = ['my', 'api', 'key', 'val', '9876'].join('_');
    const fakeSecret = ['srv', 'secret', 'val', '4444'].join('_');
    const fakeJwt = [
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'eyJzdWIiOiJ1c2VyXzQyIn0',
      'sigPart987654',
    ].join('.');
    const fakeBasicValue = 'dXNlcjpwYXNzd29yZDEyMw==';
    const fakeEmail = 'person@example.com';

    try {
      const submitRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'crash',
          message: '로그인 복귀 후 화면이 멈춥니다.',
          route: `https://ainvtry.com/auth/callback?code=${fakeCode}&token=${fakeBareToken}&email=${fakeEmail}#access_token=${fakeAccessToken}&state=hashStateVal`,
          diagnostics: {
            url: `https://ainvtry.com/login?code=${fakeCode}&email=${fakeEmail}#id_token=${fakeIdToken}`,
            source: `https://ainvtry.com/assets/app.js?v=2&token=${fakeBareToken}#fragSecret`,
            route: `/app#studio?token=${fakeBareToken}`,
            token: fakeBareToken,
            access_token: fakeAccessToken,
            refresh_token: fakeRefreshToken,
            id_token: fakeIdToken,
            api_key: fakeApiKey,
            secret: fakeSecret,
            code: fakeCode,
            authCode: fakeCode,
            statusCode: 500,
            error_code: 'NETWORK_TIMEOUT',
            barcode: '8801234567890',
            tokenizer: 'wordpiece',
            recommendation: 'check network',
            notes: [
              'recommendation renderTarget basic settings',
              `GET /api/me?token=${fakeBareToken}&email=${fakeEmail}#hash=${fakeSecret}`,
              `access_token=${fakeAccessToken} refresh_token=${fakeRefreshToken} id_token=${fakeIdToken}`,
              `api_key=${fakeApiKey} secret=${fakeSecret} code=${fakeCode} token=${fakeBareToken}`,
              `Basic ${fakeBasicValue}`,
              fakeJwt,
              'status_code=500 barcode=8801234567890',
            ].join(' '),
          },
        }),
      });
      assert.equal(submitRes.status, 201);
      const created = (await submitRes.json()) as { ok: boolean; id: number };
      assert.equal(created.ok, true);

      await new Promise((resolve) => setTimeout(resolve, 40));

      const dbRow = (await dbMod.default
        .prepare('SELECT route, diagnostics_json FROM cbt_feedback_reports WHERE id = ?')
        .get(created.id)) as { route: string; diagnostics_json: string };
      assert.equal(dbRow.route, '/auth/callback?code&token&email');
      assert.ok(!dbRow.route.includes('#'));

      const detailRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/${created.id}`, {
        headers: { Authorization: `Bearer ${batchToken}` },
      });
      assert.equal(detailRes.status, 200);
      const detail = (await detailRes.json()) as {
        report: { route: string; diagnostics: Record<string, unknown> };
      };
      assert.equal(detail.report.route, '/auth/callback?code&token&email');

      const diag = detail.report.diagnostics;
      assert.equal(diag.url, '/login?code&email');
      assert.equal(diag.source, '/assets/app.js?v&token');
      assert.equal(diag.route, '/app');

      for (const secretKey of [
        'token',
        'access_token',
        'refresh_token',
        'id_token',
        'api_key',
        'secret',
        'code',
        'authCode',
      ]) {
        assert.equal(diag[secretKey], '[REDACTED]', `Expected key ${secretKey} to be redacted`);
      }

      assert.equal(diag.statusCode, 500);
      assert.equal(diag.error_code, 'NETWORK_TIMEOUT');
      assert.equal(diag.barcode, '8801234567890');
      assert.equal(diag.tokenizer, 'wordpiece');
      assert.equal(diag.recommendation, 'check network');

      const notes = String(diag.notes || '');
      assert.ok(notes.includes('recommendation renderTarget basic settings'));
      assert.ok(notes.includes('GET /api/me?token&email'));
      assert.ok(notes.includes('status_code=500 barcode=8801234567890'));
      assert.ok(notes.includes('Basic [REDACTED]'));
      assert.ok(notes.includes('[REDACTED_JWT]'));

      const forbiddenValues = [
        fakeCode,
        fakeBareToken,
        fakeAccessToken,
        fakeRefreshToken,
        fakeIdToken,
        fakeApiKey,
        fakeSecret,
        fakeJwt,
        fakeBasicValue,
        fakeEmail,
        'hashStateVal',
        'fragSecret',
      ];
      for (const secretVal of forbiddenValues) {
        assert.ok(!dbRow.diagnostics_json.includes(secretVal), `DB diagnostics leaked ${secretVal}`);
        assert.ok(!notes.includes(secretVal), `Diagnostic notes leaked ${secretVal}`);
      }

      const alertMail = capturedEmails.find((m) => m.body.subject.includes(`[iNVTRY CBT P0] #${created.id}`));
      assert.ok(alertMail, 'Expected immediate P0 alert email');
      assert.ok(alertMail.body.subject.includes('/auth/callback?code&token&email'));
      assert.ok(alertMail.body.text.includes('/auth/callback?code&token&email'));
      const mailBlob = `${alertMail.body.subject}\n${alertMail.body.text}\n${alertMail.body.html}`;
      for (const secretVal of forbiddenValues) {
        assert.ok(!mailBlob.includes(secretVal), `Alert email leaked ${secretVal}`);
      }

      // Legacy DB row containing raw route query/hash and unmasked diagnostics is also sanitized on read
      const nowIso = new Date().toISOString();
      const legacyInsert = await dbMod.default
        .prepare(
          `INSERT INTO cbt_feedback_reports (
             category, severity, message, route, diagnostics_json, status, notified_immediately, created_at, updated_at
           ) VALUES ('bug', 'normal', 'legacy', ?, ?, 'new', 0, ?, ?)`
        )
        .run(
          `/old/path?code=${fakeCode}&email=${fakeEmail}#access_token=${fakeAccessToken}`,
          JSON.stringify({ url: `https://ainvtry.com/legacy?token=${fakeBareToken}#frag`, secret: fakeSecret }),
          nowIso,
          nowIso
        );
      const legacyId = Number(legacyInsert.lastInsertRowid);
      const legacyRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/${legacyId}`, {
        headers: { Authorization: `Bearer ${batchToken}` },
      });
      assert.equal(legacyRes.status, 200);
      const legacyBody = (await legacyRes.json()) as {
        report: { route: string; diagnostics: Record<string, unknown> };
      };
      assert.equal(legacyBody.report.route, '/old/path?code&email');
      assert.equal(legacyBody.report.diagnostics.url, '/legacy?token');
      assert.equal(legacyBody.report.diagnostics.secret, '[REDACTED]');
    } finally {
      if (prevBatch === undefined) delete process.env.CBT_BATCH_API_TOKEN;
      else process.env.CBT_BATCH_API_TOKEN = prevBatch;
      if (prevResend === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResend;
    }
  });

  it('deduplicates CBT feedback retries and concurrent submissions per member key without duplicate email or dispatch', async () => {
    const prevInstantFlag = process.env.CBT_INSTANT_TRIAGE_ON_SUBMIT;
    const prevDispatchToken = process.env.GITHUB_ACTIONS_DISPATCH_TOKEN;
    const prevResend = process.env.RESEND_API_KEY;
    const originalFetch = globalThis.fetch;
    const dispatchedReportIds: string[] = [];

    const createMemberToken = async (username: string, displayName: string) => {
      const createRes = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          username,
          password: 'MemberPassword123!',
          displayName,
          role: 'member',
        }),
      });
      assert.equal(createRes.status, 201);
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'MemberPassword123!' }),
      });
      assert.equal(loginRes.status, 200);
      const loginBody = (await loginRes.json()) as { token: string };
      return loginBody.token;
    };

    const TINY_PNG_DATA_URL =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

    process.env.CBT_INSTANT_TRIAGE_ON_SUBMIT = 'force';
    process.env.GITHUB_ACTIONS_DISPATCH_TOKEN = ['mock', 'gh', 'dispatch', 'tok'].join('_');
    process.env.RESEND_API_KEY = ['unit', 'resend', 'idem', '05'].join('_');
    capturedEmails.length = 0;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (urlStr.startsWith('https://api.github.com/')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as { inputs?: { report_id?: string } };
        dispatchedReportIds.push(String(parsed.inputs?.report_id || ''));
        return new Response(null, { status: 204 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const memberAToken = await createMemberToken('idem_member_a', 'Idem A');
      const memberBToken = await createMemberToken('idem_member_b', 'Idem B');

      // 1. Same key twice by the same member: returns first row's real state, 1 row, 1 mail, 1 dispatch
      const retryKey = '11111111-1111-4111-8111-111111111111';
      const firstRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberAToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: retryKey,
          category: 'crash',
          message: '중복 전송 방지 테스트(첫 번째)',
          attachments: [TINY_PNG_DATA_URL],
        }),
      });
      assert.equal(firstRes.status, 201);
      const firstBody = (await firstRes.json()) as {
        ok: boolean;
        id: number;
        notifiedImmediately: boolean;
        attachmentCount: number;
        duplicate?: boolean;
      };
      assert.equal(firstBody.ok, true);
      assert.equal(firstBody.notifiedImmediately, true);
      assert.equal(firstBody.attachmentCount, 1);
      assert.equal(firstBody.duplicate, undefined);

      const repeatRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberAToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: retryKey,
          category: 'other',
          severity: 'normal',
          message: '중복 전송 방지 테스트(재시도)',
          attachments: [],
        }),
      });
      assert.equal(repeatRes.status, 200);
      assert.equal(repeatRes.headers.get('x-idempotent-replay'), 'true');
      const repeatBody = (await repeatRes.json()) as {
        ok: boolean;
        id: number;
        notifiedImmediately: boolean;
        attachmentCount: number;
        duplicate?: boolean;
      };
      assert.equal(repeatBody.ok, true);
      assert.equal(repeatBody.id, firstBody.id);
      assert.equal(repeatBody.notifiedImmediately, true);
      assert.equal(repeatBody.attachmentCount, 1);
      assert.equal(repeatBody.duplicate, true);

      await new Promise((resolve) => setTimeout(resolve, 80));
      const retryCountRow = (await dbMod.default
        .prepare('SELECT COUNT(*) AS cnt FROM cbt_feedback_reports WHERE idempotency_key = ?')
        .get(retryKey)) as { cnt: number };
      assert.equal(Number(retryCountRow.cnt), 1);
      assert.equal(
        capturedEmails.filter((m) => m.body.subject.includes(`[iNVTRY CBT P0] #${firstBody.id}`)).length,
        1
      );
      assert.deepEqual(
        dispatchedReportIds.filter((id) => id === String(firstBody.id)),
        [String(firstBody.id)]
      );

      // 2. Other member with the exact same key creates a separate row
      const otherMemberRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberBToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: retryKey,
          category: 'bug',
          message: '다른 회원의 같은 키 요청',
        }),
      });
      assert.equal(otherMemberRes.status, 201);
      const otherMemberBody = (await otherMemberRes.json()) as { id: number; duplicate?: boolean };
      assert.notEqual(otherMemberBody.id, firstBody.id);
      assert.equal(otherMemberBody.duplicate, undefined);
      const sharedKeyCountRow = (await dbMod.default
        .prepare('SELECT COUNT(*) AS cnt FROM cbt_feedback_reports WHERE idempotency_key = ?')
        .get(retryKey)) as { cnt: number };
      assert.equal(Number(sharedKeyCountRow.cnt), 2);

      // 3. Two simultaneous requests with the same key and member produce exactly one row, one mail, one dispatch
      const raceKey = '22222222-2222-4222-8222-222222222222';
      const [raceA, raceB] = await Promise.all([
        fetch(`${baseUrl}/api/cbt/feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${memberAToken}`,
          },
          body: JSON.stringify({
            idempotencyKey: raceKey,
            category: 'crash',
            message: '동시 요청 테스트',
            attachments: [TINY_PNG_DATA_URL],
          }),
        }),
        fetch(`${baseUrl}/api/cbt/feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${memberAToken}`,
          },
          body: JSON.stringify({
            idempotencyKey: raceKey,
            category: 'crash',
            message: '동시 요청 테스트',
            attachments: [TINY_PNG_DATA_URL],
          }),
        }),
      ]);
      assert.deepEqual([raceA.status, raceB.status].sort((a, b) => a - b), [200, 201]);
      const raceBodyA = (await raceA.json()) as {
        id: number;
        notifiedImmediately: boolean;
        attachmentCount: number;
      };
      const raceBodyB = (await raceB.json()) as {
        id: number;
        notifiedImmediately: boolean;
        attachmentCount: number;
      };
      assert.equal(raceBodyA.id, raceBodyB.id);
      assert.equal(raceBodyA.notifiedImmediately, true);
      assert.equal(raceBodyB.notifiedImmediately, true);
      assert.equal(raceBodyA.attachmentCount, 1);
      assert.equal(raceBodyB.attachmentCount, 1);

      await new Promise((resolve) => setTimeout(resolve, 80));
      const raceCountRow = (await dbMod.default
        .prepare('SELECT COUNT(*) AS cnt FROM cbt_feedback_reports WHERE idempotency_key = ?')
        .get(raceKey)) as { cnt: number };
      assert.equal(Number(raceCountRow.cnt), 1);
      assert.equal(
        capturedEmails.filter((m) => m.body.subject.includes(`[iNVTRY CBT P0] #${raceBodyA.id}`)).length,
        1
      );
      assert.deepEqual(
        dispatchedReportIds.filter((id) => id === String(raceBodyA.id)),
        [String(raceBodyA.id)]
      );

      // 4. Old client without a key keeps creating rows normally
      const noKeyMsg = '키 없는 구버전 클라이언트 테스트';
      const noKey1 = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberAToken}`,
        },
        body: JSON.stringify({ category: 'bug', message: noKeyMsg }),
      });
      const noKey2 = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberAToken}`,
        },
        body: JSON.stringify({ category: 'bug', message: noKeyMsg }),
      });
      assert.equal(noKey1.status, 201);
      assert.equal(noKey2.status, 201);
      const noKeyBody1 = (await noKey1.json()) as { id: number };
      const noKeyBody2 = (await noKey2.json()) as { id: number };
      assert.notEqual(noKeyBody1.id, noKeyBody2.id);

      // 5. Guest retry with same key deduplicates cleanly
      const guestKey = '33333333-3333-4333-8333-333333333333';
      const guest1 = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: guestKey,
          category: 'bug',
          message: '비로그인 재시도 테스트',
        }),
      });
      const guest2 = await fetch(`${baseUrl}/api/cbt/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: guestKey,
          category: 'bug',
          message: '비로그인 재시도 테스트',
        }),
      });
      assert.equal(guest1.status, 201);
      assert.equal(guest2.status, 200);
      assert.equal(guest2.headers.get('x-idempotent-replay'), 'true');
      const guestBody1 = (await guest1.json()) as { id: number };
      const guestBody2 = (await guest2.json()) as { id: number; duplicate?: boolean };
      assert.equal(guestBody2.id, guestBody1.id);
      assert.equal(guestBody2.duplicate, true);

      // 6. Invalid key formats return 400 INVALID_IDEMPOTENCY_KEY
      for (const badKey of ['bad key\nvalue', 12345]) {
        const badRes = await fetch(`${baseUrl}/api/cbt/feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${memberBToken}`,
          },
          body: JSON.stringify({
            idempotencyKey: badKey,
            category: 'bug',
            message: '잘못된 키 테스트',
          }),
        });
        assert.equal(badRes.status, 400);
        assert.equal(((await badRes.json()) as { code?: string }).code, 'INVALID_IDEMPOTENCY_KEY');
      }

      await new Promise((resolve) => setTimeout(resolve, 60));
    } finally {
      globalThis.fetch = originalFetch;
      if (prevInstantFlag === undefined) delete process.env.CBT_INSTANT_TRIAGE_ON_SUBMIT;
      else process.env.CBT_INSTANT_TRIAGE_ON_SUBMIT = prevInstantFlag;
      if (prevDispatchToken === undefined) delete process.env.GITHUB_ACTIONS_DISPATCH_TOKEN;
      else process.env.GITHUB_ACTIONS_DISPATCH_TOKEN = prevDispatchToken;
      if (prevResend === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResend;
    }
  });
});
