// UPM-AUTH-01 — API regression tests for atomic password reset confirmation & session revocation (H-09)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-pw-reset-race-'));
const isolatedDbPath = path.join(tmpDir, 'pw-reset-race.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [
  { default: express },
  { createApiRouter },
  {
    exchangeMcpAuthorizationCode,
    issueMcpAuthorizationCode,
    mountMcpAndOAuthRoutes,
    registerMcpOAuthClient,
  },
  dbMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/mcpRemoteServer.js'),
  import('../../server/db.js'),
]);

describe('API: Password Reset Atomic Consumption & Session Revocation (H-09)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter({ outboxDir: isolatedOutboxDir }));
    app.use(['/mcp', '/oauth'], express.json({ limit: '512kb' }));
    app.use(['/mcp', '/oauth'], express.urlencoded({ extended: false, limit: '128kb' }));
    mountMcpAndOAuthRoutes(app, {
      db: dbMod.default,
      resolveOrigin: (req: { protocol: string; get: (name: string) => string | undefined }) =>
        `${req.protocol}://${req.get('host')}`,
    });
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
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects a login when the password changes after the initial lookup', async (t) => {
    const db = dbMod.default;
    const username = 'stale_login';
    const password = 'InitialPassword123!';
    await db.prepare(
      'INSERT INTO users (username, password_hash, display_name, verified_at, verification_hash) VALUES (?, ?, ?, ?, ?)'
    ).run(username, dbMod.hashPassword(password), username, new Date().toISOString(), 'verified');

    const prepare = db.prepare.bind(db);
    t.mock.method(db, 'prepare', (sql: string) => {
      const statement = prepare(sql);
      if (sql.includes('FROM users WHERE username = ? OR lower(email)')) {
        const get = statement.get.bind(statement);
        statement.get = async (...args: string[]) => {
          const snapshot = await get(...args);
          await prepare('UPDATE users SET password_hash = ? WHERE username = ?')
            .run(dbMod.hashPassword('ChangedPassword123!'), username);
          return snapshot;
        };
      }
      return statement;
    });

    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.' });
  });

  it('allows only one concurrent password-reset/confirm to succeed and revokes all active sessions', async () => {
    const email = 'reset_race_member@example.com';

    // 1. Register user
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const otpBody = (await otpRes.json()) as { devOtpCode?: string };
    const otpCode = String(otpBody.devOtpCode || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: otpCode,
        password: 'InitialPassword123!',
        displayName: 'ResetRaceUser',
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const { token: session1 } = (await regRes.json()) as { token: string };

    // Create a second active session to verify full session revocation
    const login2Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: email, password: 'InitialPassword123!' }),
    });
    assert.equal(login2Res.status, 200);
    const { token: session2 } = (await login2Res.json()) as { token: string };

    // 2. Request password reset code
    const reqRes = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    assert.equal(reqRes.status, 200);
    const reqBody = (await reqRes.json()) as { devOtpCode?: string };
    const resetCode = String(reqBody.devOtpCode || '');
    assert.match(resetCode, /^\d{6}$/);

    // 3. Fire two concurrent confirm calls with the same reset code
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          code: resetCode,
          newPassword: 'WinnerPasswordA1!',
        }),
      }),
      fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          code: resetCode,
          newPassword: 'WinnerPasswordB2!',
        }),
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 400]);

    // 4. Both pre-existing sessions must be revoked
    const [me1, me2] = await Promise.all([
      fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${session1}` } }),
      fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${session2}` } }),
    ]);
    assert.equal(me1.status, 401);
    assert.equal(me2.status, 401);

    // 5. Reset token row must be deleted
    const leftover = await dbMod.default
      .prepare('SELECT email FROM password_reset_tokens WHERE email = ?')
      .get(email);
    assert.equal(leftover, undefined);
  });

  it('revokes connected MCP OAuth apps, waiting codes, and concurrent refreshes on password change and reset without touching other members', async () => {
    const db = dbMod.default;
    const createPkce = () => {
      const verifier = crypto.randomBytes(32).toString('base64url');
      const challenge = crypto.createHash('sha256').update(verifier, 'utf8').digest('base64url');
      return { verifier, challenge };
    };
    const registerMember = async (email: string, password: string) => {
      const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, lang: 'ko' }),
      });
      const { devOtpCode } = (await otpRes.json()) as { devOtpCode?: string };
      const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          code: String(devOtpCode || ''),
          password,
          displayName: email.split('@')[0],
          gender: 'male',
        }),
      });
      assert.equal(regRes.status, 201);
      const { token } = (await regRes.json()) as { token: string };
      const userRow = (await db
        .prepare('SELECT id FROM users WHERE lower(email) = ?')
        .get(email)) as { id: number };
      return { id: Number(userRow.id), email, token };
    };
    const connectMcpApp = async (userId: number, clientName: string) => {
      const redirectUri = 'http://127.0.0.1:41999/callback';
      const client = await registerMcpOAuthClient(db, {
        clientName,
        redirectUris: [redirectUri],
        scope: 'closet:read',
      });
      assert.equal(client.ok, true);
      const pkce = createPkce();
      const issued = await issueMcpAuthorizationCode(db, {
        clientId: client.client_id,
        userId,
        redirectUri,
        codeChallenge: pkce.challenge,
        scope: 'closet:read',
      });
      assert.equal(issued.ok, true);
      const exchanged = await exchangeMcpAuthorizationCode(db, {
        clientId: client.client_id,
        code: String((issued as { code?: string }).code),
        redirectUri,
        codeVerifier: pkce.verifier,
      });
      assert.equal(exchanged.ok, true);
      return {
        clientId: client.client_id,
        redirectUri,
        accessToken: String(exchanged.access_token),
        refreshToken: String(exchanged.refresh_token),
      };
    };
    const callMcpTools = (accessToken: string) =>
      fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });

    const memberA = await registerMember('mcp_pw_a@example.com', 'InitialPassword123!');
    const memberB = await registerMember('mcp_pw_b@example.com', 'InitialPassword123!');
    const appA = await connectMcpApp(memberA.id, 'MemberA App');
    const appB = await connectMcpApp(memberB.id, 'MemberB App');

    // Also leave a waiting authorization code for memberA
    const waitingPkce = createPkce();
    const waitingIssued = await issueMcpAuthorizationCode(db, {
      clientId: appA.clientId,
      userId: memberA.id,
      redirectUri: appA.redirectUri,
      codeChallenge: waitingPkce.challenge,
      scope: 'closet:read',
    });
    assert.equal(waitingIssued.ok, true);

    // 1. Both members' tokens work before password change
    assert.equal((await callMcpTools(appA.accessToken)).status, 200);
    assert.equal((await callMcpTools(appB.accessToken)).status, 200);

    // 2. Password change revokes memberA's apps and mentions connected AI apps
    const change1Res = await fetch(`${baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberA.token}`,
      },
      body: JSON.stringify({
        currentPassword: 'InitialPassword123!',
        newPassword: 'UpdatedPassword123!',
      }),
    });
    assert.equal(change1Res.status, 200);
    const change1Body = (await change1Res.json()) as {
      token: string;
      mcpAppsRevoked: boolean;
      message: string;
    };
    assert.equal(change1Body.mcpAppsRevoked, true);
    assert.match(change1Body.message, /AI 앱/);

    // 3. memberA's access token is 401, refresh & waiting code are refused, memberB is untouched
    assert.equal((await callMcpTools(appA.accessToken)).status, 401);
    const refreshAfterChange = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: String(appA.clientId),
        refresh_token: appA.refreshToken,
      }),
    });
    assert.equal(refreshAfterChange.status, 400);
    const waitingCodeAfterChange = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: String(appA.clientId),
        code: String((waitingIssued as { code?: string }).code),
        redirect_uri: appA.redirectUri,
        code_verifier: waitingPkce.verifier,
      }),
    });
    assert.equal(waitingCodeAfterChange.status, 400);
    assert.equal((await callMcpTools(appB.accessToken)).status, 200);

    // 4. Changing password again with no connected AI apps omits the AI app clause
    const change2Res = await fetch(`${baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${change1Body.token}`,
      },
      body: JSON.stringify({
        currentPassword: 'UpdatedPassword123!',
        newPassword: 'UpdatedPassword456!',
      }),
    });
    assert.equal(change2Res.status, 200);
    const change2Body = (await change2Res.json()) as {
      mcpAppsRevoked: boolean;
      message: string;
    };
    assert.equal(change2Body.mcpAppsRevoked, false);
    assert.doesNotMatch(change2Body.message, /AI 앱/);

    // 5. Reconnect memberA and race password-reset/confirm against token refresh
    const appA2 = await connectMcpApp(memberA.id, 'MemberA Reconnected');
    assert.equal((await callMcpTools(appA2.accessToken)).status, 200);

    const resetReq = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: memberA.email, lang: 'ko' }),
    });
    const resetReqBody = (await resetReq.json()) as { devOtpCode?: string };
    const resetCode = String(resetReqBody.devOtpCode || '');

    const [resetConfirmRes, raceRefreshRes] = await Promise.all([
      fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: memberA.email,
          code: resetCode,
          newPassword: 'ResetFinalPassword123!',
        }),
      }),
      fetch(`${baseUrl}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: String(appA2.clientId),
          refresh_token: appA2.refreshToken,
        }),
      }),
    ]);

    assert.equal(resetConfirmRes.status, 200);
    const resetConfirmBody = (await resetConfirmRes.json()) as {
      mcpAppsRevoked: boolean;
      message: string;
    };
    assert.equal(resetConfirmBody.mcpAppsRevoked, true);
    assert.match(resetConfirmBody.message, /AI 앱/);

    // No unrevoked token row may survive for memberA regardless of race ordering
    const activeRows = await db
      .prepare('SELECT token_id FROM mcp_oauth_tokens WHERE user_id = ? AND revoked_at IS NULL')
      .all(memberA.id);
    assert.equal(activeRows.length, 0);
    assert.equal((await callMcpTools(appA2.accessToken)).status, 401);
    if (raceRefreshRes.status === 200) {
      const racedTokens = (await raceRefreshRes.json()) as {
        access_token: string;
        refresh_token: string;
      };
      assert.equal((await callMcpTools(racedTokens.access_token)).status, 401);
      const retryRacedRefresh = await fetch(`${baseUrl}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: String(appA2.clientId),
          refresh_token: racedTokens.refresh_token,
        }),
      });
      assert.equal(retryRacedRefresh.status, 400);
    } else {
      assert.equal(raceRefreshRes.status, 400);
    }
    const refreshAfterReset = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: String(appA2.clientId),
        refresh_token: appA2.refreshToken,
      }),
    });
    assert.equal(refreshAfterReset.status, 400);
    assert.equal((await callMcpTools(appB.accessToken)).status, 200);
  });
});
