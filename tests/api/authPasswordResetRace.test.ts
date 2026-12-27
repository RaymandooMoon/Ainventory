// UPM-AUTH-01 — API regression tests for atomic password reset confirmation & session revocation (H-09)
import { deletionBody } from './accountDeletionPreview.ts';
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
  { ensureUserPersonalAndWishlistClosets },
  {
    authenticateMcpBearerToken,
    exchangeMcpAuthorizationCode,
    exchangeMcpRefreshToken,
    handleMcpJsonRpcRequest,
    issueMcpAuthorizationCode,
    listUserMcpTokens,
    mountMcpAndOAuthRoutes,
    registerMcpOAuthClient,
    revokeUserMcpToken,
  },
  dbMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/closetService.js'),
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

  it('blocks token issuance under forced interleaving with disconnect, password change, and account erasure', async () => {
    const db = dbMod.default;
    const createDeferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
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
        .prepare('SELECT id, role, default_closet, display_name, username FROM users WHERE lower(email) = ?')
        .get(email)) as {
        id: number;
        role: string;
        default_closet: string;
        display_name: string;
        username: string;
      };
      return { ...userRow, id: Number(userRow.id), email, token };
    };
    const connectClient = async (userId: number, clientName: string) => {
      const redirectUri = 'http://127.0.0.1:42001/callback';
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
        code: issued.code,
        redirectUri,
        codeVerifier: pkce.verifier,
      });
      assert.equal(exchanged.ok, true);
      return {
        clientId: String(client.client_id),
        redirectUri,
        tokenId: String(exchanged.token_id),
        accessToken: String(exchanged.access_token),
        refreshToken: String(exchanged.refresh_token),
      };
    };

    // 1. Refresh paused after initial read while disconnect revokes the family
    const member = await registerMember('mcp_race_disc@example.com', 'InitialPassword123!');
    const conn1 = await connectClient(member.id, 'Disconnect Race App');
    const tokRow = (await db
      .prepare('SELECT token_family_id FROM mcp_oauth_tokens WHERE token_id = ?')
      .get(conn1.tokenId)) as { token_family_id: string };
    const familyId = tokRow.token_family_id;

    const origPrepare = db.prepare.bind(db);
    {
      const paused = createDeferred();
      const release = createDeferred();
      let armed = true;
      db.prepare = (sql: string) => {
        const stmt = origPrepare(sql);
        if (armed && sql.includes('FROM mcp_oauth_tokens WHERE refresh_token_hash = ?')) {
          const origGet = stmt.get.bind(stmt);
          stmt.get = async (...args: unknown[]) => {
            const snap = await origGet(...args);
            if (armed) {
              armed = false;
              paused.resolve();
              await release.promise;
            }
            return snap;
          };
        }
        return stmt;
      };
      try {
        const refreshPromise = exchangeMcpRefreshToken(db, {
          clientId: conn1.clientId,
          refreshToken: conn1.refreshToken,
        });
        await paused.promise;
        const revRes = await revokeUserMcpToken(db, { userId: member.id, tokenId: conn1.tokenId });
        assert.equal(revRes.ok, true);
        release.resolve();
        const refreshOutcome = await refreshPromise;
        assert.equal(refreshOutcome.ok, false);
        assert.equal(refreshOutcome.status, 400);
      } finally {
        db.prepare = origPrepare;
      }
    }

    const familyMark = await db
      .prepare('SELECT family_id FROM mcp_oauth_revoked_families WHERE family_id = ?')
      .get(familyId);
    assert.ok(familyMark);
    assert.equal(
      await authenticateMcpBearerToken(db, `Bearer ${conn1.accessToken}`),
      null
    );

    // Even if a rogue unrevoked row exists in the withdrawn family, lasting mark blocks use and listing
    const rogueRaw = `ainv_mcp_rogue_${crypto.randomBytes(24).toString('base64url')}`;
    const conn2 = await connectClient(member.id, 'Rogue Check App');
    const conn2Row = (await db
      .prepare('SELECT token_family_id FROM mcp_oauth_tokens WHERE token_id = ?')
      .get(conn2.tokenId)) as { token_family_id: string };
    await db
      .prepare('UPDATE mcp_oauth_tokens SET token_family_id = ? WHERE token_id = ?')
      .run(familyId, conn2.tokenId);
    assert.notEqual(conn2Row.token_family_id, familyId);
    assert.equal(
      await authenticateMcpBearerToken(db, `Bearer ${conn2.accessToken}`),
      null
    );
    assert.equal(
      (await listUserMcpTokens(db, member.id)).some((t: { tokenId: string }) => t.tokenId === conn2.tokenId),
      false
    );
    assert.equal(
      await authenticateMcpBearerToken(db, `Bearer ${rogueRaw}`),
      null
    );

    // 2. Code exchange paused after initial read while password change revokes waiting codes
    const codePkce = createPkce();
    const codeIssued = await issueMcpAuthorizationCode(db, {
      clientId: conn1.clientId,
      userId: member.id,
      redirectUri: conn1.redirectUri,
      codeChallenge: codePkce.challenge,
      scope: 'closet:read',
    });
    assert.equal(codeIssued.ok, true);
    {
      const paused = createDeferred();
      const release = createDeferred();
      let armed = true;
      db.prepare = (sql: string) => {
        const stmt = origPrepare(sql);
        if (armed && sql.includes('FROM mcp_oauth_codes WHERE code_hash = ?') && !sql.includes('FOR UPDATE')) {
          const origGet = stmt.get.bind(stmt);
          stmt.get = async (...args: unknown[]) => {
            const snap = await origGet(...args);
            if (armed) {
              armed = false;
              paused.resolve();
              await release.promise;
            }
            return snap;
          };
        }
        return stmt;
      };
      try {
        const exPromise = exchangeMcpAuthorizationCode(db, {
          clientId: conn1.clientId,
          code: codeIssued.code,
          redirectUri: conn1.redirectUri,
          codeVerifier: codePkce.verifier,
        });
        await paused.promise;
        const pwRes = await fetch(`${baseUrl}/api/auth/password`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${member.token}`,
          },
          body: JSON.stringify({
            currentPassword: 'InitialPassword123!',
            newPassword: 'ChangedRacePassword123!',
          }),
        });
        assert.equal(pwRes.status, 200);
        release.resolve();
        const exOutcome = await exPromise;
        assert.equal(exOutcome.ok, false);
        assert.equal(exOutcome.status, 400);
      } finally {
        db.prepare = origPrepare;
      }
    }

    const activeAfterPw = await db
      .prepare('SELECT token_id FROM mcp_oauth_tokens WHERE user_id = ? AND revoked_at IS NULL')
      .all(member.id);
    assert.equal(activeAfterPw.length, 0);

    // 3. Code exchange and refresh paused after initial reads while account erasure deletes the user
    const doomed = await registerMember('mcp_race_erase@example.com', 'InitialPassword123!');
    const doomedConn = await connectClient(doomed.id, 'Erasure Race App');
    const doomedPkce = createPkce();
    const doomedCode = await issueMcpAuthorizationCode(db, {
      clientId: doomedConn.clientId,
      userId: doomed.id,
      redirectUri: doomedConn.redirectUri,
      codeChallenge: doomedPkce.challenge,
      scope: 'closet:read',
    });
    assert.equal(doomedCode.ok, true);
    {
      const codePaused = createDeferred();
      const refreshPaused = createDeferred();
      const release = createDeferred();
      let codeArmed = true;
      let refreshArmed = true;
      db.prepare = (sql: string) => {
        const stmt = origPrepare(sql);
        if (codeArmed && sql.includes('FROM mcp_oauth_codes WHERE code_hash = ?') && !sql.includes('FOR UPDATE')) {
          const origGet = stmt.get.bind(stmt);
          stmt.get = async (...args: unknown[]) => {
            const snap = await origGet(...args);
            if (codeArmed) {
              codeArmed = false;
              codePaused.resolve();
              await release.promise;
            }
            return snap;
          };
        } else if (refreshArmed && sql.includes('FROM mcp_oauth_tokens WHERE refresh_token_hash = ?')) {
          const origGet = stmt.get.bind(stmt);
          stmt.get = async (...args: unknown[]) => {
            const snap = await origGet(...args);
            if (refreshArmed) {
              refreshArmed = false;
              refreshPaused.resolve();
              await release.promise;
            }
            return snap;
          };
        }
        return stmt;
      };
      try {
        const exPromise = exchangeMcpAuthorizationCode(db, {
          clientId: doomedConn.clientId,
          code: doomedCode.code,
          redirectUri: doomedConn.redirectUri,
          codeVerifier: doomedPkce.verifier,
        });
        const rfPromise = exchangeMcpRefreshToken(db, {
          clientId: doomedConn.clientId,
          refreshToken: doomedConn.refreshToken,
        });
        await Promise.all([codePaused.promise, refreshPaused.promise]);
        const delRes = await fetch(`${baseUrl}/api/auth/account`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${doomed.token}`,
          },
          body: JSON.stringify(await deletionBody(baseUrl, doomed.token)),
        });
        assert.equal(delRes.status, 200);
        release.resolve();
        const [exOut, rfOut] = await Promise.all([exPromise, rfPromise]);
        assert.equal(exOut.ok, false);
        assert.equal(exOut.status, 400);
        assert.equal(rfOut.ok, false);
        assert.equal(rfOut.status, 400);
      } finally {
        db.prepare = origPrepare;
      }
    }

    assert.equal(
      (await db.prepare('SELECT token_id FROM mcp_oauth_tokens WHERE user_id = ?').all(doomed.id)).length,
      0
    );
    assert.equal(
      (await db.prepare('SELECT family_id FROM mcp_oauth_revoked_families WHERE user_id = ?').all(doomed.id)).length,
      0
    );
  });

  it('checks closet read permission (with missing override falling back to role default) and default_closet membership on issue, exchange, refresh, and use', async () => {
    const db = dbMod.default;
    const createPkce = () => {
      const verifier = crypto.randomBytes(32).toString('base64url');
      const challenge = crypto.createHash('sha256').update(verifier, 'utf8').digest('base64url');
      return { verifier, challenge };
    };
    const registerMember = async (email: string) => {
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
          password: 'InitialPassword123!',
          displayName: email.split('@')[0],
          gender: 'male',
        }),
      });
      assert.equal(regRes.status, 201);
      const row = (await db
        .prepare('SELECT id, role, default_closet, display_name, username FROM users WHERE lower(email) = ?')
        .get(email)) as {
        id: number;
        role: string;
        default_closet: string;
        display_name: string;
        username: string;
      };
      await ensureUserPersonalAndWishlistClosets(db, row);
      return { ...row, id: Number(row.id) };
    };

    const user = await registerMember('mcp_rbac@example.com');
    const redirectUri = 'http://127.0.0.1:42002/callback';
    const client = await registerMcpOAuthClient(db, {
      clientName: 'RBAC Guard App',
      redirectUris: [redirectUri],
      scope: 'closet:read',
    });
    assert.equal(client.ok, true);

    // Missing user_permission_overrides row inherits the role default (allowed for member)
    await db.prepare('DELETE FROM user_permission_overrides WHERE user_id = ?').run(user.id);
    const pkce1 = createPkce();
    const code1 = await issueMcpAuthorizationCode(db, {
      clientId: client.client_id,
      userId: user.id,
      redirectUri,
      codeChallenge: pkce1.challenge,
      scope: 'closet:read',
    });
    assert.equal(code1.ok, true);
    const tok1 = await exchangeMcpAuthorizationCode(db, {
      clientId: client.client_id,
      code: code1.code,
      redirectUri,
      codeVerifier: pkce1.verifier,
    });
    assert.equal(tok1.ok, true);
    assert.ok(await authenticateMcpBearerToken(db, `Bearer ${tok1.access_token}`));

    const pendingPkce = createPkce();
    const pendingCode = await issueMcpAuthorizationCode(db, {
      clientId: client.client_id,
      userId: user.id,
      redirectUri,
      codeChallenge: pendingPkce.challenge,
      scope: 'closet:read',
    });
    assert.equal(pendingCode.ok, true);

    const directRpcCall = () =>
      handleMcpJsonRpcRequest(
        db,
        { user, scopes: ['closet:read'] },
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_closet_stats', arguments: {} } }
      );

    // 1. Admin disables closet:read_own on the member role
    await db
      .prepare("DELETE FROM role_permissions WHERE role_code = 'member' AND permission_code = 'closet:read_own'")
      .run();
    try {
      const blockedIssue = await issueMcpAuthorizationCode(db, {
        clientId: client.client_id,
        userId: user.id,
        redirectUri,
        codeChallenge: createPkce().challenge,
        scope: 'closet:read',
      });
      assert.equal(blockedIssue.ok, false);
      assert.equal(blockedIssue.status, 403);
      const blockedExchange = await exchangeMcpAuthorizationCode(db, {
        clientId: client.client_id,
        code: pendingCode.code,
        redirectUri,
        codeVerifier: pendingPkce.verifier,
      });
      assert.equal(blockedExchange.ok, false);
      assert.equal(blockedExchange.status, 400);
      const blockedRefresh = await exchangeMcpRefreshToken(db, {
        clientId: client.client_id,
        refreshToken: tok1.refresh_token,
      });
      assert.equal(blockedRefresh.ok, false);
      assert.equal(blockedRefresh.status, 400);
      assert.equal(await authenticateMcpBearerToken(db, `Bearer ${tok1.access_token}`), null);
      const directDenied = await directRpcCall();
      assert.equal(directDenied._httpStatus, 403);
    } finally {
      await db
        .prepare("INSERT OR IGNORE INTO role_permissions (role_code, permission_code) VALUES ('member', 'closet:read_own')")
        .run();
    }

    // 2. Per-user deny override blocks access; deleting it returns to role default
    await db
      .prepare(
        "INSERT INTO user_permission_overrides (user_id, permission_code, effect) VALUES (?, 'closet:read_own', 'deny')"
      )
      .run(user.id);
    try {
      assert.equal(
        (await issueMcpAuthorizationCode(db, {
          clientId: client.client_id,
          userId: user.id,
          redirectUri,
          codeChallenge: createPkce().challenge,
          scope: 'closet:read',
        })).ok,
        false
      );
      assert.equal(await authenticateMcpBearerToken(db, `Bearer ${tok1.access_token}`), null);
      assert.equal(
        (await exchangeMcpRefreshToken(db, {
          clientId: client.client_id,
          refreshToken: tok1.refresh_token,
        })).ok,
        false
      );
    } finally {
      await db
        .prepare("DELETE FROM user_permission_overrides WHERE user_id = ? AND permission_code = 'closet:read_own'")
        .run(user.id);
    }
    assert.ok(await authenticateMcpBearerToken(db, `Bearer ${tok1.access_token}`));

    // 3. Removed default_closet membership blocks issue, exchange, refresh, auth, and direct RPC
    const closetRow = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(user.default_closet)) as { id: number };
    await db
      .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
      .run(closetRow.id, user.id);
    try {
      const blockedIssue = await issueMcpAuthorizationCode(db, {
        clientId: client.client_id,
        userId: user.id,
        redirectUri,
        codeChallenge: createPkce().challenge,
        scope: 'closet:read',
      });
      assert.equal(blockedIssue.ok, false);
      assert.equal(blockedIssue.status, 403);
      const blockedExchange = await exchangeMcpAuthorizationCode(db, {
        clientId: client.client_id,
        code: pendingCode.code,
        redirectUri,
        codeVerifier: pendingPkce.verifier,
      });
      assert.equal(blockedExchange.ok, false);
      assert.equal(blockedExchange.status, 400);
      const blockedRefresh = await exchangeMcpRefreshToken(db, {
        clientId: client.client_id,
        refreshToken: tok1.refresh_token,
      });
      assert.equal(blockedRefresh.ok, false);
      assert.equal(blockedRefresh.status, 400);
      assert.equal(await authenticateMcpBearerToken(db, `Bearer ${tok1.access_token}`), null);
      assert.equal((await directRpcCall())._httpStatus, 403);
    } finally {
      await db
        .prepare("INSERT INTO closet_members (closet_id, user_id, role, display_label) VALUES (?, ?, 'owner', ?)")
        .run(closetRow.id, user.id, user.display_name);
    }
    assert.ok(await authenticateMcpBearerToken(db, `Bearer ${tok1.access_token}`));
  });

  it('refuses MCP approval with 401 when password change ends the session before the user lock, keeping consent pending until re-login', async () => {
    const db = dbMod.default;
    const createDeferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
    const email = 'mcp_approve_race@example.com';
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
        password: 'InitialPassword123!',
        displayName: 'ApproveRace',
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const { token: initialToken } = (await regRes.json()) as { token: string };
    const userRow = (await db
      .prepare('SELECT id FROM users WHERE lower(email) = ?')
      .get(email)) as { id: number };
    const userId = Number(userRow.id);

    const redirectUri = 'http://127.0.0.1:42003/callback';
    const client = await registerMcpOAuthClient(db, {
      clientName: 'Approval Session Race App',
      redirectUris: [redirectUri],
      scope: 'closet:read',
    });
    assert.equal(client.ok, true);

    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier, 'utf8').digest('base64url');
    const authzRes = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(String(client.client_id))}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${challenge}&code_challenge_method=S256&state=race1`,
      { redirect: 'manual' }
    );
    assert.equal(authzRes.status, 302);
    const consentRequestId =
      new URL(authzRes.headers.get('location') || '').searchParams.get('mcp_oauth_req') || '';
    assert.ok(consentRequestId.startsWith('mcp_req_'));

    // Force password change to delete the approving session after requireAuth passes
    // and before issueMcpAuthorizationCode acquires its user row lock.
    const origTx = db.transaction.bind(db);
    const paused = createDeferred();
    const release = createDeferred();
    let armed = true;
    let newToken = '';
    db.transaction = (fn: (tx: unknown) => Promise<unknown>) => {
      if (armed && fn.name === 'runIssue') {
        armed = false;
        return (async () => {
          paused.resolve();
          await release.promise;
          return origTx(fn);
        })();
      }
      return origTx(fn);
    };
    try {
      const approvePromise = fetch(`${baseUrl}/api/ai/mcp/authorize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initialToken}`,
        },
        body: JSON.stringify({ consentRequestId }),
      });
      await paused.promise;
      const pwRes = await fetch(`${baseUrl}/api/auth/password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initialToken}`,
        },
        body: JSON.stringify({
          currentPassword: 'InitialPassword123!',
          newPassword: 'UpdatedPassword123!',
        }),
      });
      assert.equal(pwRes.status, 200);
      newToken = String(((await pwRes.json()) as { token?: string }).token || '');
      assert.ok(newToken.length > 10);
      release.resolve();
      const approveRes = await approvePromise;
      assert.equal(approveRes.status, 401);
      assert.deepEqual(await approveRes.json(), { error: '로그인이 필요합니다.' });
    } finally {
      db.transaction = origTx;
    }

    assert.equal(
      (await db.prepare('SELECT code_hash FROM mcp_oauth_codes WHERE user_id = ?').all(userId)).length,
      0
    );
    const consentAfterFail = (await db
      .prepare('SELECT status FROM mcp_oauth_consent_requests WHERE request_id = ?')
      .get(consentRequestId)) as { status: string };
    assert.equal(consentAfterFail.status, 'pending');

    // Normal approval with the new active session succeeds and consumes the waiting request
    const okRes = await fetch(`${baseUrl}/api/ai/mcp/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newToken}`,
      },
      body: JSON.stringify({ consentRequestId }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { ok: boolean; code: string };
    assert.equal(okBody.ok, true);
    assert.ok(okBody.code.startsWith('mcp_code_'));

    const consentAfterOk = (await db
      .prepare('SELECT status FROM mcp_oauth_consent_requests WHERE request_id = ?')
      .get(consentRequestId)) as { status: string };
    assert.equal(consentAfterOk.status, 'consumed');
  });
});
