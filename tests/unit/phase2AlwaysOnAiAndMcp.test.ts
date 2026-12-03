import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';

import {
  computePkceS256Challenge,
  decryptCredentialSecret,
  encryptCredentialSecret,
  maskApiKeyPrefix,
  resolveMonthlyCreditAllowance,
} from '../../server/aiCredentialService.js';
import { createWorkerHandler } from '../../worker/index.js';

describe('Phase 2 Unit — AI Credential Crypto, Managed Credits & Worker MCP Proxy', () => {
  const testEnv = {
    NODE_ENV: 'production',
    AI_CREDENTIAL_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
  };

  it('encrypts and decrypts OpenRouter keys with AES-256-GCM and rejects tampered ciphertext or wrong key', () => {
    const syntheticKey = ['sk', 'or', 'v1', 'unit', 'test', '99887766554433221100'].join('-');
    const sealed = encryptCredentialSecret(syntheticKey, testEnv);

    assert.equal(sealed.includes(syntheticKey), false, 'Ciphertext must never contain plaintext key');
    const decrypted = decryptCredentialSecret(sealed, testEnv);
    assert.equal(decrypted, syntheticKey);

    // Wrong key must fail closed
    const otherEnv = {
      NODE_ENV: 'production',
      AI_CREDENTIAL_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    };
    assert.equal(decryptCredentialSecret(sealed, otherEnv), null);

    // Tampered authTag must fail closed
    const parsed = JSON.parse(sealed);
    parsed.tag = Buffer.alloc(16, 0xaa).toString('base64url');
    assert.equal(decryptCredentialSecret(JSON.stringify(parsed), testEnv), null);

    // Production without encryption key or with weak (<32 char) key must throw fail-closed
    assert.throws(
      () => encryptCredentialSecret(syntheticKey, { NODE_ENV: 'production' }),
      /AI_CREDENTIAL_ENCRYPTION_KEY/
    );
    assert.throws(
      () => encryptCredentialSecret(syntheticKey, { K_SERVICE: 'ainventory-api', AI_CREDENTIAL_ENCRYPTION_KEY: 'too-short' }),
      /at least 32/
    );

    // AAD binding rejects cross-user ciphertext swaps
    const aadSealed = encryptCredentialSecret(syntheticKey, testEnv, 'user:42:openrouter');
    assert.equal(decryptCredentialSecret(aadSealed, testEnv, 'user:42:openrouter'), syntheticKey);
    assert.equal(decryptCredentialSecret(aadSealed, testEnv, 'user:99:openrouter'), null);
    assert.equal(decryptCredentialSecret(aadSealed, testEnv), null);
  });

  it('masks API key prefixes cleanly without exposing the middle secret', () => {
    const syntheticKey = ['sk', 'or', 'v1', 'secretmiddlevalue', '7890'].join('-');
    const masked = maskApiKeyPrefix(syntheticKey);
    assert.equal(masked.includes('secretmiddlevalue'), false);
    assert.equal(masked.endsWith('7890'), true);
    assert.equal(maskApiKeyPrefix('short'), '****');
  });

  it('computes RFC 7636 PKCE S256 code_challenge accurately', () => {
    // RFC 7636 Appendix B test vector
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expected = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    assert.equal(computePkceS256Challenge(verifier), expected);
  });

  it('computes monthly Managed AI credit allowances across Free, Pro, and skill-tree bonuses', () => {
    const freeRes = resolveMonthlyCreditAllowance({
      subscriptionTier: 'free',
      role: 'member',
      bonusMonthlyAiCredits: 0,
      env: {},
    });
    assert.equal(freeRes.baseCredits, 10);
    assert.equal(freeRes.totalAllowance, 10);

    const proWithSkill = resolveMonthlyCreditAllowance({
      subscriptionTier: 'premium',
      role: 'member',
      bonusMonthlyAiCredits: 20,
      env: {},
    });
    assert.equal(proWithSkill.baseCredits, 200);
    assert.equal(proWithSkill.skillBonusCredits, 20);
    assert.equal(proWithSkill.totalAllowance, 220);

    const customEnvPro = resolveMonthlyCreditAllowance({
      subscriptionTier: 'pro',
      role: 'member',
      bonusMonthlyAiCredits: 20,
      env: { PRO_MONTHLY_AI_CREDITS: '300' },
    });
    assert.equal(customEnvPro.totalAllowance, 320);
  });

  it('Worker proxies exact /mcp, /oauth/*, and /.well-known/oauth-* without cookies, and blocks wildcard scraper subpaths', async () => {
    const upstreamCalls: Array<{ url: string; method: string; mcpProto: string | null; cookie: string | null }> = [];
    const mockUpstreamFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const targetUrl = String(input);
      const headers = new Headers(init?.headers || {});
      upstreamCalls.push({
        url: targetUrl,
        method: init?.method || 'GET',
        mcpProto: headers.get('mcp-protocol-version'),
        cookie: headers.get('cookie'),
      });
      return new Response(JSON.stringify({ ok: true, proxied: targetUrl }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2025-03-26',
        },
      });
    };

    const worker = createWorkerHandler(mockUpstreamFetch as typeof fetch);
    const workerEnv = { API_UPSTREAM_ORIGIN: 'https://api.ainvtry-test.com' };

    // 1. Protected Resource Metadata with ChatGPT-User UA (normally blocked on HTML pages!)
    const wellKnownRes = await worker.fetch(
      new Request('https://ainvtry.com/.well-known/oauth-protected-resource', {
        method: 'GET',
        headers: { 'User-Agent': 'ChatGPT-User/1.0' },
      }),
      workerEnv
    );
    assert.equal(wellKnownRes.status, 200);
    assert.equal(
      wellKnownRes.headers.get('Access-Control-Expose-Headers'),
      'WWW-Authenticate, MCP-Protocol-Version, Mcp-Session-Id'
    );

    // 2. Streamable HTTP POST /mcp with ClaudeBot UA & MCP-Protocol-Version header (strips Cookie!)
    const mcpRes = await worker.fetch(
      new Request('https://ainvtry.com/mcp', {
        method: 'POST',
        headers: {
          'User-Agent': 'ClaudeBot/1.0',
          'Content-Type': 'application/json',
          Authorization: 'Bearer demo_token',
          Cookie: 'ainventory_token=should_not_forward',
          'MCP-Protocol-Version': '2025-03-26',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      }),
      workerEnv
    );
    assert.equal(mcpRes.status, 200);
    assert.equal(upstreamCalls.length, 2);
    assert.equal(upstreamCalls[1].url, 'https://api.ainvtry-test.com/mcp');
    assert.equal(upstreamCalls[1].mcpProto, '2025-03-26');
    assert.equal(upstreamCalls[1].cookie, null, 'Cookie must never be forwarded to /mcp');

    // 3. Wildcard subpath /mcp/scrape MUST still be blocked by AI scraper shield (403)
    const wildcardBlockedRes = await worker.fetch(
      new Request('https://ainvtry.com/mcp/scrape', {
        method: 'GET',
        headers: { 'User-Agent': 'ClaudeBot/1.0' },
      }),
      workerEnv
    );
    assert.equal(wildcardBlockedRes.status, 403);

    // 4. OPTIONS preflight on /mcp returns 204 with MCP headers allowed
    const preflightRes = await worker.fetch(
      new Request('https://ainvtry.com/mcp', {
        method: 'OPTIONS',
        headers: { Origin: 'https://chatgpt.com' },
      }),
      workerEnv
    );
    assert.equal(preflightRes.status, 204);
    assert.match(preflightRes.headers.get('Access-Control-Allow-Headers') || '', /MCP-Protocol-Version/i);

    // 5. OAuth token exchange /oauth/token with OpenAI connector UA
    const tokenRes = await worker.fetch(
      new Request('https://ainvtry.com/oauth/token', {
        method: 'POST',
        headers: {
          'User-Agent': 'GPTBot/1.0',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=authorization_code&code=abc',
      }),
      workerEnv
    );
    assert.equal(tokenRes.status, 200);
    assert.equal(upstreamCalls[2].url, 'https://api.ainvtry-test.com/oauth/token');
  });
});
