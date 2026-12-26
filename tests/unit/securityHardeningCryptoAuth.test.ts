import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { decryptCredentialSecret, encryptCredentialSecret } from '../../server/aiCredentialService.js';
import {
  checkWebhookTimestampFreshness,
  processAuthenticityPartnerWebhook,
} from '../../server/authenticity/authenticityService.js';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import {
  exchangeMcpAuthorizationCode,
  handleMcpJsonRpcRequest,
  isValidPkceS256Challenge,
  issueMcpAuthorizationCode,
  createMcpConsentRequest,
  registerMcpOAuthClient,
  resolveGrantedMcpScopes,
} from '../../server/mcpRemoteServer.js';
import {
  resolvePossessionProofSecret,
  signPossessionProofToken,
  verifyPossessionProofToken,
} from '../../server/possessionProofService.js';
import { ensureRbacSchemaAndSeeds } from '../../server/rbac.js';
import {
  isInvestorSessionPayloadValid,
  resetInvestorShieldForTests,
  resolveEdgeClientIp,
  shouldUseSecureCookie,
} from '../../worker/investorShield.js';
import { createWorkerHandler } from '../../worker/index.js';

const REDIRECT = 'https://chat.example.com/oauth/callback';

interface OAuthOutcome {
  ok: boolean;
  error?: string;
}

function makeVerifierPair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

describe('Security hardening — MCP OAuth 2.1 (PKCE, scopes, redirect_uri)', () => {
  let db: Awaited<ReturnType<typeof createDatabaseAdapter>>['db'];
  let tmpDir = '';

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainv-sec-mcp-'));
    const adapter = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(tmpDir, 'mcp.db') });
    db = adapter.db;
    await db.exec(
      "CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT NOT NULL DEFAULT 'member', default_closet TEXT)"
    );
    await db.exec(
      'CREATE TABLE closets (id INTEGER PRIMARY KEY, closet_key TEXT, closet_type TEXT, created_by_user_id INTEGER)'
    );
    await db.exec('CREATE TABLE closet_members (closet_id INTEGER, user_id INTEGER, role TEXT)');
    await db
      .prepare('INSERT INTO users (id, role, default_closet) VALUES (?, ?, ?)')
      .run(1, 'member', 'closet_mcp_test');
    await db
      .prepare('INSERT INTO closets (id, closet_key, closet_type, created_by_user_id) VALUES (1, ?, ?, 1)')
      .run('closet_mcp_test', 'personal');
    await db.prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (1, 1, ?)').run('owner');
    await ensureRbacSchemaAndSeeds(db);
  });

  after(async () => {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('accepts only 43-char base64url S256 challenges', () => {
    assert.equal(isValidPkceS256Challenge(makeVerifierPair().challenge), true);
    assert.equal(isValidPkceS256Challenge('a'.repeat(32)), false);
    assert.equal(isValidPkceS256Challenge('a'.repeat(128)), false);
    assert.equal(isValidPkceS256Challenge(`${'a'.repeat(42)}=`), false);
    assert.equal(isValidPkceS256Challenge(''), false);
  });

  it('never grants scopes beyond the client registration', () => {
    assert.deepEqual(resolveGrantedMcpScopes('', 'closet:read'), { ok: true, scopes: ['closet:read'] });
    assert.deepEqual(resolveGrantedMcpScopes('closet:read', 'closet:read closet:style'), {
      ok: true,
      scopes: ['closet:read'],
    });
    const escalation = resolveGrantedMcpScopes('closet:read closet:style', 'closet:read');
    assert.equal(escalation.ok, false);
    assert.deepEqual(escalation.escalated, ['closet:style']);
    // Unknown scopes are dropped and cannot be used to smuggle privileges
    assert.deepEqual(resolveGrantedMcpScopes('admin closet:read', 'closet:read'), { ok: true, scopes: ['closet:read'] });
  });

  it('rejects DCR payloads containing any invalid redirect_uri instead of silently dropping it', async () => {
    const mixed = await registerMcpOAuthClient(db, {
      clientName: 'Mixed',
      redirectUris: [REDIRECT, 'javascript:alert(1)'],
      scope: 'closet:read',
    });
    assert.equal(mixed.ok, false);
    assert.equal(mixed.error, 'invalid_redirect_uri');
    const nonString = await registerMcpOAuthClient(db, {
      clientName: 'NonString',
      redirectUris: [REDIRECT, { toString: () => REDIRECT }],
      scope: 'closet:read',
    });
    assert.equal(nonString.ok, false);
  });

  it('blocks scope escalation, plain PKCE, and redirect_uri prefix tricks at authorize time', async () => {
    const reg = await registerMcpOAuthClient(db, { clientName: 'ReadOnly', redirectUris: [REDIRECT], scope: 'closet:read' });
    assert.equal(reg.ok, true);
    const { verifier, challenge } = makeVerifierPair();
    const base = { clientId: reg.client_id, userId: 1, redirectUri: REDIRECT, codeChallenge: challenge };

    const escalated = (await issueMcpAuthorizationCode(db, { ...base, scope: 'closet:read closet:style' })) as OAuthOutcome;
    assert.equal(escalated.ok, false);
    assert.equal(escalated.error, 'invalid_scope');

    const consentEscalated = (await createMcpConsentRequest(db, { ...base, scope: 'closet:style' })) as OAuthOutcome;
    assert.equal(consentEscalated.ok, false);
    assert.equal(consentEscalated.error, 'invalid_scope');

    const plain = await issueMcpAuthorizationCode(db, {
      ...base,
      codeChallenge: verifier,
      codeChallengeMethod: 'plain',
      scope: 'closet:read',
    });
    assert.equal(plain.ok, false);

    for (const tricky of [`${REDIRECT}/../evil`, `${REDIRECT}?x=1`, 'https://chat.example.com.evil.io/oauth/callback']) {
      const res = (await issueMcpAuthorizationCode(db, { ...base, redirectUri: tricky, scope: 'closet:read' })) as OAuthOutcome;
      assert.equal(res.ok, false, tricky);
      assert.equal(res.error, 'invalid_redirect_uri');
    }
  });

  it('requires a valid verifier and enforces single-use codes', async () => {
    const reg = await registerMcpOAuthClient(db, { clientName: 'Full', redirectUris: [REDIRECT], scope: '' });
    const { verifier, challenge } = makeVerifierPair();
    const issuedOutcome = await issueMcpAuthorizationCode(db, {
      clientId: reg.client_id,
      userId: 1,
      redirectUri: REDIRECT,
      codeChallenge: challenge,
      scope: '',
    });
    assert.equal(issuedOutcome.ok, true);
    const issued = issuedOutcome as { code: string };

    const missing = await exchangeMcpAuthorizationCode(db, {
      clientId: reg.client_id,
      code: issued.code,
      redirectUri: REDIRECT,
      codeVerifier: '',
    });
    assert.equal(missing.ok, false);
    const shortVerifier = await exchangeMcpAuthorizationCode(db, {
      clientId: reg.client_id,
      code: issued.code,
      redirectUri: REDIRECT,
      codeVerifier: 'short',
    });
    assert.equal(shortVerifier.ok, false);

    const ok = await exchangeMcpAuthorizationCode(db, {
      clientId: reg.client_id,
      code: issued.code,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    });
    assert.equal(ok.ok, true);
    const replay = await exchangeMcpAuthorizationCode(db, {
      clientId: reg.client_id,
      code: issued.code,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    });
    assert.equal(replay.ok, false);
    assert.equal(replay.error, 'invalid_grant');
  });

  it('fails closed on unknown tools/methods before touching wardrobe data', async () => {
    let dbTouched = false;
    const trapDb = {
      prepare() {
        dbTouched = true;
        throw new Error('should not query');
      },
    };
    const authCtx = { scopes: ['closet:style'], user: { id: 1, default_closet: 'x' } };
    const unknownTool = await handleMcpJsonRpcRequest(trapDb, authCtx, {
      id: 1,
      method: 'tools/call',
      params: { name: 'dump_everything' },
    });
    assert.equal(unknownTool.error?.code, -32601);
    const unknownMethod = await handleMcpJsonRpcRequest(trapDb, authCtx, { id: 2, method: 'prompts/list' });
    assert.equal(unknownMethod.error?.code, -32601);
    const forbidden = await handleMcpJsonRpcRequest(trapDb, authCtx, {
      id: 3,
      method: 'tools/call',
      params: { name: 'search_closet' },
    });
    assert.equal(forbidden._httpStatus, 403);
    assert.equal(dbTouched, false);
  });
});

describe('Security hardening — AES-256-GCM credential envelope', () => {
  const env = { AI_CREDENTIAL_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
  const secret = ['sk', 'or', 'v1', 'unit', 'aad', '1234567890'].join('-');

  it('uses a fresh 12-byte IV per encryption', () => {
    const a = JSON.parse(encryptCredentialSecret(secret, env, 'user:1:openrouter'));
    const b = JSON.parse(encryptCredentialSecret(secret, env, 'user:1:openrouter'));
    assert.notEqual(a.iv, b.iv);
    assert.equal(Buffer.from(a.iv, 'base64url').length, 12);
  });

  it('rejects AAD-downgraded envelopes (unbound ciphertext swapped into an AAD-bound row)', () => {
    const unbound = encryptCredentialSecret(secret, env);
    assert.equal(decryptCredentialSecret(unbound, env, 'user:1:openrouter'), null);
    const bound = JSON.parse(encryptCredentialSecret(secret, env, 'user:1:openrouter'));
    const stripped = JSON.stringify({ ...bound, aad: false });
    assert.equal(decryptCredentialSecret(stripped, env), null);
    assert.equal(decryptCredentialSecret(stripped, env, 'user:1:openrouter'), null);
  });

  it('fails closed in production without a key and never echoes key material in errors', () => {
    assert.throws(() => encryptCredentialSecret(secret, { NODE_ENV: 'production' }), /required in production/);
    const weak = 'weak-key-value';
    assert.throws(
      () => encryptCredentialSecret(secret, { NODE_ENV: 'production', AI_CREDENTIAL_ENCRYPTION_KEY: weak }),
      (err: Error) => !err.message.includes(weak)
    );
  });
});

describe('Security hardening — possession proof HMAC & partner webhook replay window', () => {
  it('requires an explicit/derived secret in production (no ephemeral fallback)', () => {
    assert.throws(() => resolvePossessionProofSecret({ NODE_ENV: 'production' }), /required in production/);
    assert.ok(resolvePossessionProofSecret({ NODE_ENV: 'production', POSSESSION_PROOF_SECRET: 'x'.repeat(32) }));
  });

  it('verifies possession tokens against an injectable clock', () => {
    const env = { POSSESSION_PROOF_SECRET: 'unit-test-possession-secret-0001' };
    const now = 1_800_000_000_000;
    const token = signPossessionProofToken(
      { challengeId: 'c1', userId: 7, purpose: 'closet_register', imageSha256: 'a'.repeat(64), exp: now + 1000 },
      env
    );
    assert.ok(verifyPossessionProofToken(token, env, now));
    assert.equal(verifyPossessionProofToken(token, env, now + 2000), null);
  });

  it('enforces a ±5 minute signed timestamp window when present', () => {
    const now = 1_800_000_000_000;
    assert.deepEqual(checkWebhookTimestampFreshness({}, now), { ok: true, present: false });
    assert.equal(checkWebhookTimestampFreshness({ timestamp: Math.floor(now / 1000) }, now).ok, true);
    assert.equal(checkWebhookTimestampFreshness({ timestamp: new Date(now - 6 * 60_000).toISOString() }, now).ok, false);
    assert.equal(checkWebhookTimestampFreshness({ sent_at: now + 10 * 60_000 }, now).ok, false);
    assert.equal(checkWebhookTimestampFreshness({ timestamp: 'not-a-date' }, now).ok, false);
  });

  it('rejects stale signed webhooks and unsigned/missing signatures before any state change', async () => {
    const secret = 'unit-webhook-secret-abcdef123456';
    const env = { LEGITGRAILS_WEBHOOK_SECRET: secret };
    const now = 1_800_000_000_000;
    const raw = Buffer.from(
      JSON.stringify({ event_id: 'evt_1', order_id: 'ord_1', verdict: 'authentic', timestamp: Math.floor(now / 1000) - 3600 })
    );
    const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    const noopDb = { exec: async () => undefined, prepare: () => ({ run: async () => ({}), get: async () => null, all: async () => [] }) };

    const stale = await processAuthenticityPartnerWebhook(noopDb, {
      partnerId: 'legitgrails',
      rawBody: raw,
      parsedBody: {},
      signatureHeader: sig,
      env,
      nowMs: now,
    });
    assert.equal(stale.status, 401);
    assert.equal(stale.code, 'WEBHOOK_TIMESTAMP_REJECTED');

    const missingSig = await processAuthenticityPartnerWebhook(noopDb, {
      partnerId: 'legitgrails',
      rawBody: raw,
      parsedBody: {},
      signatureHeader: '',
      env,
      nowMs: now,
    });
    assert.equal(missingSig.code, 'INVALID_WEBHOOK_SIGNATURE');

    // parsedBody is ignored: a forged parsed body cannot override the signed raw bytes
    const nonJsonRaw = Buffer.from('not-json');
    const nonJsonSig = crypto.createHmac('sha256', secret).update(nonJsonRaw).digest('hex');
    const forged = await processAuthenticityPartnerWebhook(noopDb, {
      partnerId: 'legitgrails',
      rawBody: nonJsonRaw,
      parsedBody: { order_id: 'ord_1', verdict: 'authentic' },
      signatureHeader: nonJsonSig,
      env,
      nowMs: now,
    });
    assert.equal(forged.code, 'INVALID_WEBHOOK_PAYLOAD');
  });
});

describe('Security hardening — investor shield edge session & rate limit', () => {
  it('keys rate limits on CF-Connecting-IP only (ignores spoofable X-Forwarded-For)', () => {
    const req = new Request('https://www.ainvtry.com/api/investor/unlock', {
      headers: { 'X-Forwarded-For': '1.2.3.4', 'X-Real-IP': '5.6.7.8' },
    });
    assert.equal(resolveEdgeClientIp(req), 'edge');
    const cfReq = new Request('https://www.ainvtry.com/', {
      headers: { 'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '1.2.3.4' },
    });
    assert.equal(resolveEdgeClientIp(cfReq), '203.0.113.9');
  });

  it('forces Secure cookies except on plain-HTTP loopback', () => {
    assert.equal(shouldUseSecureCookie(new URL('https://www.ainvtry.com/')), true);
    assert.equal(shouldUseSecureCookie(new URL('http://www.ainvtry.com/')), true);
    assert.equal(shouldUseSecureCookie(new URL('http://localhost:8787/')), false);
  });

  it('rejects expired, malformed, or over-long session payloads', () => {
    const now = 1_800_000_000_000;
    assert.equal(isInvestorSessionPayloadValid({ v: 1, exp: now + 60_000 }, now), true);
    assert.equal(isInvestorSessionPayloadValid({ v: 1, exp: now - 1 }, now), false);
    assert.equal(isInvestorSessionPayloadValid({ v: 1, exp: 'soon' }, now), false);
    assert.equal(isInvestorSessionPayloadValid({ v: 2, exp: now + 60_000 }, now), false);
    assert.equal(isInvestorSessionPayloadValid({ v: 1, exp: now + 365 * 24 * 3600_000 }, now), false);
  });

  it('rate-limits brute force against /api/investor/logs admin secret', async () => {
    resetInvestorShieldForTests();
    const worker = createWorkerHandler(async () => new Response('ok', { status: 200 }));
    const env = { IR_ACCESS_PASSCODE: 'unit-pass-code', IR_ADMIN_SECRET: 'unit-admin-secret-value' };
    const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
    const call = (secret: string) =>
      worker.fetch(
        new Request('https://www.ainvtry.com/api/investor/logs', {
          headers: { 'User-Agent': ua, 'CF-Connecting-IP': '198.51.100.200', Authorization: `Bearer ${secret}` },
        }),
        env,
        { waitUntil: () => undefined }
      );
    for (let i = 0; i < 5; i += 1) {
      assert.equal((await call(`wrong-${i}`)).status, 401);
    }
    assert.equal((await call('unit-admin-secret-value')).status, 429);
    resetInvestorShieldForTests();
  });
});
