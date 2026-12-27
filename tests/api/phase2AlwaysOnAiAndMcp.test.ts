import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-phase2-api-test-'));
const isolatedDbPath = path.join(tmpDir, 'phase2.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.POSSESSION_PROOF_SECRET = ['phase2', 'api', 'test', 'hmac', 'key'].join('-');
process.env.AI_CREDENTIAL_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
// Ensure Gemini keys are unset so Managed AI uses deterministic offline stylist cleanly in tests
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.GOOGLE_GENAI_API_KEY;

const [{ default: express }, { createApiRouter }, { mountMcpAndOAuthRoutes }, { consumeManagedAiCredit }, dbMod] =
  await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/mcpRemoteServer.js'),
    import('../../server/aiCredentialService.js'),
    import('../../server/db.js'),
  ]);

const SYNTHETIC_OPENROUTER_KEY = ['sk', 'or', 'v1', 'phase2test', '998877665544332211'].join('-');

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('[UPM-AI-01] [UPM-AI-02] Phase 2 API Integration: OpenRouter PKCE, Managed AI Credits & Remote MCP OAuth 2.1', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;
  const originalFetch = globalThis.fetch;
  let openRouterChatCalls = 0;
  let geminiChatCalls = 0;
  let geminiFailNext = false;
  let geminiDelayMs = 0;
  let lastGeminiSystemPrompt = '';
  let lastGeminiReplyText = '오늘은 Loro Piana Knit [#1] 조합을 추천합니다.';

  async function registerUser(email: string, displayName: string): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; devCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');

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
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    // Managed closet chat reaches the AI only with the member's consent.
    const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${body.token}` },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(consentRes.status, 200);
    return {
      id: body.user.id,
      token: body.token,
      email: body.user.email,
      defaultCloset: body.user.defaultCloset,
    };
  }

  async function seedGarment(user: TestUser, overrides: Partial<Record<string, unknown>> = {}): Promise<number> {
    const res = await db
      .prepare(
        `INSERT INTO garments (
          closet_owner, name, category, subcategory, brand, color_name, color_hex,
          fabric, seasons, price, wear_count, status, possession_verified, image_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.defaultCloset,
        overrides.name || 'Hermès Cashmere Coat',
        overrides.category || 'outer',
        overrides.subcategory || '코트',
        overrides.brand || 'Hermès',
        overrides.color_name || '블랙',
        overrides.color_hex || '#111111',
        overrides.fabric || '캐시미어',
        overrides.seasons || '["겨울"]',
        overrides.price ?? 4200000,
        overrides.wear_count ?? 4,
        overrides.status ?? 'active',
        overrides.possession_verified ?? 1,
        overrides.image_url || '/assets/garments/demo-coat.webp'
      );
    return Number(res.lastInsertRowid);
  }

  before(async () => {
    // Intercept OpenRouter upstream HTTP calls while forwarding local Express calls normally
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const targetUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (targetUrl === 'https://openrouter.ai/api/v1/auth/keys') {
        const payload = JSON.parse(String(init?.body || '{}'));
        if (!payload.code || !payload.code_verifier) {
          return new Response(JSON.stringify({ error: 'invalid_code' }), { status: 400 });
        }
        return new Response(JSON.stringify({ key: SYNTHETIC_OPENROUTER_KEY }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (targetUrl === 'https://openrouter.ai/api/v1/chat/completions') {
        openRouterChatCalls += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '오늘은 Hermès Cashmere Coat [#1]에 네이비 슬랙스 조합을 추천합니다.',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (targetUrl.startsWith('https://generativelanguage.googleapis.com/')) {
        geminiChatCalls += 1;
        const body = JSON.parse(String(init?.body || '{}')) as {
          systemInstruction?: { parts?: Array<{ text?: string }> };
        };
        lastGeminiSystemPrompt = String(body?.systemInstruction?.parts?.[0]?.text || '');
        if (geminiDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, geminiDelayMs));
        }
        if (geminiFailNext) {
          return new Response(JSON.stringify({ error: { message: 'upstream error' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: lastGeminiReplyText }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const app = express();
    app.use('/api', createApiRouter());
    app.use(['/mcp', '/oauth'], express.json({ limit: '512kb' }));
    app.use(['/mcp', '/oauth'], express.urlencoded({ extended: false, limit: '128kb' }));
    mountMcpAndOAuthRoutes(app, {
      db,
      resolveOrigin: (req) => `${req.protocol}://${req.get('host')}`,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    try {
      await dbMod.closeAndFlushDatabase();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects unauthenticated requests to Phase 2 /api/ai/* endpoints with 401', async () => {
    const res = await fetch(`${baseUrl}/api/ai/status`);
    assert.equal(res.status, 401);

    const chatRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '오늘 뭐 입지?' }),
    });
    assert.equal(chatRes.status, 401);
  });

  it('executes full Track A OpenRouter PKCE lifecycle with AES-256-GCM encryption and 0 managed credits charged', async () => {
    const user = await registerUser('phase2-openrouter@example.com', 'OpenRouter User');
    await seedGarment(user);

    // 1. Initial status: disconnected, 10 Free managed credits
    const initRes = await fetch(`${baseUrl}/api/ai/status`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(initRes.status, 200);
    const initData = (await initRes.json()) as {
      ok: boolean;
      openRouter: { connected: boolean; keyPrefix: string | null };
      managedCredits: { remaining: number; totalAllowance: number };
      mcp: { endpointUrl: string };
    };
    assert.equal(initData.ok, true);
    assert.equal(initData.openRouter.connected, false);
    assert.equal(initData.managedCredits.remaining, 10);
    assert.equal(initData.mcp.endpointUrl, `${baseUrl}/mcp`);

    // 2. Start OpenRouter PKCE session
    const startRes = await fetch(`${baseUrl}/api/ai/openrouter/start`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 200);
    const startData = (await startRes.json()) as { ok: boolean; authorizeUrl: string; stateId: string };
    assert.equal(startData.ok, true);
    const authUrlObj = new URL(startData.authorizeUrl);
    assert.equal(authUrlObj.origin, 'https://openrouter.ai');
    assert.equal(authUrlObj.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(authUrlObj.searchParams.get('code_challenge'));

    // 3. Exchange PKCE code -> encrypts key at rest
    const exRes = await fetch(`${baseUrl}/api/ai/openrouter/exchange`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: 'or_pkce_code_12345', stateId: startData.stateId }),
    });
    assert.equal(exRes.status, 200);
    const exData = (await exRes.json()) as { ok: boolean; keyPrefix: string; preferredModel: string };
    assert.equal(exData.ok, true);
    assert.equal(exData.keyPrefix.includes('phase2test'), false);

    // 4. Verify raw key is NEVER stored in plaintext in DB or returned by /api/ai/status
    const dbRow = await db
      .prepare('SELECT encrypted_key_json, key_prefix FROM user_ai_credentials WHERE user_id = ?')
      .get(user.id);
    assert.ok(dbRow);
    assert.equal(String(dbRow.encrypted_key_json).includes(SYNTHETIC_OPENROUTER_KEY), false);

    const statusAfter = await fetch(`${baseUrl}/api/ai/status`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const statusText = await statusAfter.text();
    assert.equal(statusText.includes(SYNTHETIC_OPENROUTER_KEY), false);

    // 5. PKCE state replay must fail (409 Conflict)
    const replayRes = await fetch(`${baseUrl}/api/ai/openrouter/exchange`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: 'or_pkce_code_12345', stateId: startData.stateId }),
    });
    assert.equal(replayRes.status, 409);

    // 6. Update preferred model (valid curated model succeeds, unapproved model fails)
    const badModelRes = await fetch(`${baseUrl}/api/ai/openrouter/model`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ modelId: 'evil/unapproved-model' }),
    });
    assert.equal(badModelRes.status, 400);

    const okModelRes = await fetch(`${baseUrl}/api/ai/openrouter/model`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ modelId: 'anthropic/claude-sonnet-4' }),
    });
    assert.equal(okModelRes.status, 200);

    // 7. Always-On Closet Chat routes through OpenRouter PKCE (0 managed credits deducted!)
    const chatRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: '오늘 저녁 미팅 코디 추천해줘', weather: { tempC: 11 } }),
    });
    assert.equal(chatRes.status, 200);
    const chatData = (await chatRes.json()) as {
      ok: boolean;
      providerUsed: string;
      modelUsed: string;
      creditsCharged: number;
      reply: string;
    };
    assert.equal(chatData.ok, true);
    assert.equal(chatData.providerUsed, 'openrouter_pkce');
    assert.equal(chatData.modelUsed, 'anthropic/claude-sonnet-4');
    assert.equal(chatData.creditsCharged, 0);
    assert.equal(openRouterChatCalls, 1);

    // Confirm managed credits untouched (still 10)
    const statusPostChat = await fetch(`${baseUrl}/api/ai/status`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const postChatJson = (await statusPostChat.json()) as { managedCredits: { remaining: number } };
    assert.equal(postChatJson.managedCredits.remaining, 10);

    // 8. Disconnect OpenRouter -> wipes encrypted key
    const delRes = await fetch(`${baseUrl}/api/ai/openrouter`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(delRes.status, 200);
    const rowAfterDelete = await db
      .prepare('SELECT * FROM user_ai_credentials WHERE user_id = ?')
      .get(user.id);
    assert.equal(rowAfterDelete, undefined);
  });

  it('refunds Managed AI Credits when no AI call runs, honors geminiClient key fallbacks, debits on AI calls, and returns 402 when exhausted', async () => {
    const user = await registerUser('phase2-credits@example.com', 'Credit User');
    const knitId = await seedGarment(user, { name: 'Loro Piana Knit', category: 'top', brand: 'Loro Piana', price: 1800000 });
    await seedGarment(user, { name: 'Charcoal Wool Slacks', category: 'bottom', brand: 'COS', price: 190000 });

    const prevNodeEnv = process.env.NODE_ENV;
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    const prevGoogleKey = process.env.GOOGLE_API_KEY;
    const prevGenAiKey = process.env.GOOGLE_GENAI_API_KEY;

    try {
      delete process.env.GEMINI_API_KEY;
      delete process.env.GOOGLE_API_KEY;
      delete process.env.GOOGLE_GENAI_API_KEY;
      geminiChatCalls = 0;
      geminiFailNext = false;
      geminiDelayMs = 0;
      lastGeminiReplyText = `오늘은 Loro Piana Knit [#${knitId}] 조합을 추천합니다.`;

      // 1. No key configured: returns rule-based answer flagged with answeredBy='rules' and 0 net credits charged
      const chatRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${user.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: '오늘 출근 코디 알려줘', weather: { tempC: 15 } }),
      });
      assert.equal(chatRes.status, 200);
      const chatData = (await chatRes.json()) as {
        ok: boolean;
        answeredBy?: string;
        providerUsed: string;
        creditsCharged: number;
        creditsRemaining: number;
        suggestedGarmentIds: number[];
        sessionId: string;
      };
      assert.equal(chatData.ok, true);
      assert.equal(chatData.answeredBy, 'rules');
      assert.equal(chatData.providerUsed, 'managed_atelier_stylist');
      assert.equal(chatData.creditsCharged, 0);
      assert.equal(chatData.creditsRemaining, 10);
      assert.equal(geminiChatCalls, 0);
      assert.ok(chatData.suggestedGarmentIds.length >= 1);

      // Stored history retains providerUsed so the screen can keep showing the rules label on reload
      const histRes = await fetch(
        `${baseUrl}/api/ai/closet-chat/sessions/${encodeURIComponent(chatData.sessionId)}`,
        { headers: { Authorization: `Bearer ${user.token}` } }
      );
      assert.equal(histRes.status, 200);
      const histBody = (await histRes.json()) as { messages: Array<{ role: string; providerUsed?: string }> };
      const assistantHist = histBody.messages.find((m) => m.role === 'assistant');
      assert.equal(assistantHist?.providerUsed, 'managed_atelier_stylist');

      // 2. GOOGLE_API_KEY fallback (same lookup order as server/geminiClient.js) calls AI and debits 1 credit
      process.env.NODE_ENV = 'development';
      process.env.GOOGLE_API_KEY = '<fixture-provider-1>';
      const aiRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${user.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: '오늘 출근 코디 알려줘', weather: { tempC: 15 } }),
      });
      assert.equal(aiRes.status, 200);
      const aiData = (await aiRes.json()) as {
        ok: boolean;
        answeredBy?: string;
        providerUsed: string;
        creditsCharged: number;
        creditsRemaining: number;
      };
      assert.equal(aiData.ok, true);
      assert.equal(aiData.answeredBy, 'ai');
      assert.equal(aiData.providerUsed, 'managed_gemini');
      assert.equal(aiData.creditsCharged, 1);
      assert.equal(aiData.creditsRemaining, 9);
      assert.equal(geminiChatCalls, 1);

      // 3. Upstream failure with GOOGLE_GENAI_API_KEY falls back to rules and refunds the credit
      delete process.env.GOOGLE_API_KEY;
      process.env.GOOGLE_GENAI_API_KEY = '<fixture-provider-2>';
      geminiFailNext = true;
      const failRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${user.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: '비 오는 날 코디 알려줘', weather: { tempC: 12 } }),
      });
      assert.equal(failRes.status, 200);
      const failData = (await failRes.json()) as {
        ok: boolean;
        answeredBy?: string;
        providerUsed: string;
        creditsCharged: number;
        creditsRemaining: number;
      };
      assert.equal(failData.ok, true);
      assert.equal(failData.answeredBy, 'rules');
      assert.equal(failData.providerUsed, 'managed_atelier_stylist');
      assert.equal(failData.creditsCharged, 0);
      assert.equal(failData.creditsRemaining, 9);
    } finally {
      geminiFailNext = false;
      geminiDelayMs = 0;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGeminiKey;
      if (prevGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
      else process.env.GOOGLE_API_KEY = prevGoogleKey;
      if (prevGenAiKey === undefined) delete process.env.GOOGLE_GENAI_API_KEY;
      else process.env.GOOGLE_GENAI_API_KEY = prevGenAiKey;
    }

    // Exhaust remaining 9 credits via service and confirm 402 AI_CREDITS_EXHAUSTED
    const exhaustOutcome = await consumeManagedAiCredit(db, {
      userId: user.id,
      units: 9,
      reason: 'test_exhaust',
      subscriptionTier: 'free',
      role: 'member',
    });
    assert.equal(exhaustOutcome.ok, true);
    assert.equal(exhaustOutcome.remaining, 0);

    const exhaustedRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: '또 추천해줘' }),
    });
    assert.equal(exhaustedRes.status, 402);
    const exhaustedBody = (await exhaustedRes.json()) as { code: string };
    assert.equal(exhaustedBody.code, 'AI_CREDITS_EXHAUSTED');
  });

  it('excludes donated, sold, and archived garments from the closet list sent to Closet AI', async () => {
    const user = await registerUser('phase2-active-only@example.com', 'Active Only User');
    const activeId = await seedGarment(user, { name: 'Active Navy Coat', category: 'outer', status: 'active' });
    const donatedId = await seedGarment(user, { name: 'Donated Green Coat', category: 'outer', status: 'donated' });
    const soldId = await seedGarment(user, { name: 'Sold Red Knit', category: 'top', status: ' Sold ' });
    const archivedId = await seedGarment(user, { name: 'Archived Yellow Slacks', category: 'bottom', status: 'ARCHIVED' });

    const ruleRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: '코디 추천해줘', lang: 'ko' }),
    });
    assert.equal(ruleRes.status, 200);
    const ruleData = (await ruleRes.json()) as {
      closetItemCount: number;
      suggestedGarmentIds: number[];
      reply: string;
    };
    assert.equal(ruleData.closetItemCount, 1);
    assert.deepEqual(ruleData.suggestedGarmentIds, [activeId]);
    for (const excludedId of [donatedId, soldId, archivedId]) {
      assert.equal(ruleData.suggestedGarmentIds.includes(excludedId), false);
    }
    assert.equal(ruleData.reply.includes('Donated Green Coat'), false);
    assert.equal(ruleData.reply.includes('Sold Red Knit'), false);
    assert.equal(ruleData.reply.includes('Archived Yellow Slacks'), false);

    const prevNodeEnv = process.env.NODE_ENV;
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    try {
      process.env.NODE_ENV = 'development';
      process.env.GEMINI_API_KEY = '<fixture-provider-3>';
      lastGeminiSystemPrompt = '';
      lastGeminiReplyText = `Active Navy Coat [#${activeId}] 추천해요.`;
      geminiFailNext = false;
      geminiDelayMs = 0;

      const aiRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${user.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: '코디 추천해줘', lang: 'ko' }),
      });
      assert.equal(aiRes.status, 200);
      assert.equal(lastGeminiSystemPrompt.includes('Active Navy Coat'), true);
      assert.equal(lastGeminiSystemPrompt.includes('Donated Green Coat'), false);
      assert.equal(lastGeminiSystemPrompt.includes('Sold Red Knit'), false);
      assert.equal(lastGeminiSystemPrompt.includes('Archived Yellow Slacks'), false);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGeminiKey;
    }
  });

  it('completes full Track D Remote MCP Server OAuth 2.1 + PKCE S256 + DCR + Streamable HTTP RPC + Revocation flow', async () => {
    const user = await registerUser('phase2-mcp@example.com', 'MCP Connector User');
    await seedGarment(user, { name: 'Maison Margiela Tabi Boots', category: 'shoes', brand: 'Maison Margiela', price: 1650000 });
    await seedGarment(user, { name: 'Black Cashmere Overcoat', category: 'outer', brand: 'Toteme', price: 1450000 });
    await seedGarment(user, { name: 'White Poplin Shirt', category: 'top', brand: 'COS', price: 135000 });

    // 1. RFC 9728 Protected Resource Metadata & RFC 8414 Authorization Server Metadata
    const prmRes = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`);
    assert.equal(prmRes.status, 200);
    const prm = (await prmRes.json()) as { resource: string; authorization_servers: string[] };
    assert.equal(prm.resource, `${baseUrl}/mcp`);
    assert.deepEqual(prm.authorization_servers, [baseUrl]);

    const asmRes = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
    assert.equal(asmRes.status, 200);
    const asm = (await asmRes.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    assert.equal(asm.authorization_endpoint, `${baseUrl}/oauth/authorize`);
    assert.equal(asm.token_endpoint, `${baseUrl}/oauth/token`);
    assert.equal(asm.registration_endpoint, `${baseUrl}/oauth/register`);
    assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);

    // 2. Unauthenticated POST /mcp returns 401 with WWW-Authenticate Bearer resource_metadata
    const unauthMcpRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    assert.equal(unauthMcpRes.status, 401);
    assert.match(
      unauthMcpRes.headers.get('www-authenticate') || '',
      new RegExp(`resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`)
    );

    // 3. RFC 7591 Dynamic Client Registration (rejects unsafe URI, accepts valid HTTPS URI)
    const badDcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Bad Client',
        redirect_uris: ['javascript:alert(1)'],
      }),
    });
    assert.equal(badDcrRes.status, 400);

    const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'ChatGPT Desktop Connector',
        redirect_uris: [redirectUri],
        scope: 'closet:read closet:style',
      }),
    });
    assert.equal(dcrRes.status, 201);
    const dcr = (await dcrRes.json()) as { client_id: string };
    assert.ok(dcr.client_id.startsWith('mcp_cli_'));

    // 4. GET /oauth/authorize validates client + PKCE S256 and redirects to /app?mcp_oauth_req=... (blocks unregistered redirect)
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    const badAuthzRes = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent('https://evil.example/steal')}&code_challenge=${codeChallenge}&code_challenge_method=S256`,
      { redirect: 'manual' }
    );
    assert.equal(badAuthzRes.status, 400);

    const authzRes = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${codeChallenge}&code_challenge_method=S256&state=xyz999`,
      { redirect: 'manual' }
    );
    assert.equal(authzRes.status, 302);
    const redirectLocation = authzRes.headers.get('location') || '';
    const redirectLocUrl = new URL(redirectLocation);
    assert.equal(redirectLocUrl.pathname, '/app');
    const consentRequestId = redirectLocUrl.searchParams.get('mcp_oauth_req') || '';
    assert.ok(consentRequestId.startsWith('mcp_req_'));

    // 4b. Fetch server-verified consent metadata (anti-spoofing: DB authoritative client_name)
    const consentGetRes = await fetch(`${baseUrl}/api/ai/mcp/consent/${encodeURIComponent(consentRequestId)}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(consentGetRes.status, 200);
    const consentGetData = (await consentGetRes.json()) as {
      ok: boolean;
      consent: { clientName: string; redirectUri: string; state: string };
    };
    assert.equal(consentGetData.consent.clientName, 'ChatGPT Desktop Connector');
    assert.equal(consentGetData.consent.redirectUri, redirectUri);
    assert.equal(consentGetData.consent.state, 'xyz999');

    // 5. Authenticated user approves server-backed consentRequestId via POST /api/ai/mcp/authorize
    const approveRes = await fetch(`${baseUrl}/api/ai/mcp/authorize`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ consentRequestId }),
    });
    assert.equal(approveRes.status, 200);
    const approveData = (await approveRes.json()) as { ok: boolean; code: string; redirectUri: string };
    assert.equal(approveData.ok, true);
    assert.ok(approveData.code.startsWith('mcp_code_'));
    assert.equal(approveData.redirectUri, redirectUri);

    // Replaying the same consentRequestId must fail (400)
    const replayConsentRes = await fetch(`${baseUrl}/api/ai/mcp/authorize`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ consentRequestId }),
    });
    assert.equal(replayConsentRes.status, 400);

    // 6. Token exchange: missing grant_type fails 400, valid verifier succeeds 200
    const badGrantRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: dcr.client_id,
        code: approveData.code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }),
    });
    assert.equal(badGrantRes.status, 400);

    const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: dcr.client_id,
        code: approveData.code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }),
    });
    assert.equal(tokenRes.status, 200);
    const tokenData = (await tokenRes.json()) as { access_token: string; token_type: string; token_id: string };
    assert.equal(tokenData.token_type, 'Bearer');
    assert.ok(tokenData.access_token.startsWith('ainv_mcp_'));

    // 7. Invoke Streamable HTTP MCP JSON-RPC 2.0 methods with Bearer token (all 4 tools + resource)
    const callMcp = async (method: string, params: Record<string, unknown> = {}, bearer = tokenData.access_token) => {
      const r = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      return {
        status: r.status,
        wwwAuthenticate: r.headers.get('www-authenticate') || '',
        body: (await r.json()) as { result?: Record<string, unknown>; error?: Record<string, unknown> },
      };
    };

    const initRpc = await callMcp('initialize');
    assert.equal(initRpc.status, 200);
    assert.equal((initRpc.body.result as { serverInfo?: { name: string } })?.serverInfo?.name, 'Ainventory Closet MCP');

    const toolsRpc = await callMcp('tools/list');
    assert.equal(toolsRpc.status, 200);
    const toolNames = ((toolsRpc.body.result as { tools: Array<{ name: string }> }).tools || []).map((t) => t.name);
    assert.deepEqual(toolNames, [
      'search_closet',
      'get_outfit_recommendation',
      'get_closet_stats',
      'check_duplicate_candidate',
    ]);

    const searchRpc = await callMcp('tools/call', { name: 'search_closet', arguments: { query: 'Tabi' } });
    assert.equal(searchRpc.status, 200);
    const searchPayload = JSON.parse(
      ((searchRpc.body.result as { content: Array<{ text: string }> }).content[0] || {}).text || '{}'
    );
    assert.equal(searchPayload.count, 1);
    assert.equal(searchPayload.items[0].brand, 'Maison Margiela');

    const outfitRpc = await callMcp('tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { occasion: 'office', tempC: 12 },
    });
    assert.equal(outfitRpc.status, 200);
    const outfitPayload = JSON.parse(
      ((outfitRpc.body.result as { content: Array<{ text: string }> }).content[0] || {}).text || '{}'
    );
    assert.ok(Array.isArray(outfitPayload.pieces) && outfitPayload.pieces.length >= 1);

    const statsRpc = await callMcp('tools/call', { name: 'get_closet_stats', arguments: {} });
    assert.equal(statsRpc.status, 200);
    const statsPayload = JSON.parse(
      ((statsRpc.body.result as { content: Array<{ text: string }> }).content[0] || {}).text || '{}'
    );
    assert.equal(statsPayload.totalGarments, 3);

    const dupRpc = await callMcp('tools/call', {
      name: 'check_duplicate_candidate',
      arguments: { name: 'Black Cashmere Coat', category: 'outer', color_name: '블랙', price: 1200000 },
    });
    assert.equal(dupRpc.status, 200);
    const dupPayload = JSON.parse(
      ((dupRpc.body.result as { content: Array<{ text: string }> }).content[0] || {}).text || '{}'
    );
    assert.ok(['buy', 'consider', 'skip'].includes(dupPayload.verdict));
    assert.equal(typeof dupPayload.maxSimilarity, 'number');

    const resRpc = await callMcp('resources/read', { uri: 'ainventory://closet/summary' });
    assert.equal(resRpc.status, 200);
    const resContents = (resRpc.body.result as { contents: Array<{ uri: string; text: string }> }).contents;
    assert.equal(resContents[0].uri, 'ainventory://closet/summary');

    // 8. OAuth 2.1 §4.1.3: Replaying a consumed auth code fails 400 AND revokes previously minted Bearer token!
    const replayTokenRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: dcr.client_id,
        code: approveData.code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }),
    });
    assert.equal(replayTokenRes.status, 400);

    const revokedByReplayRes = await callMcp('tools/list');
    assert.equal(revokedByReplayRes.status, 401);

    // 9. PKCE mismatch immediately invalidates code + OAuth 2.1 scope enforcement (`closet:read`-only token) + direct `/oauth/revoke`
    const verifier2 = crypto.randomBytes(32).toString('base64url');
    const challenge2 = crypto.createHash('sha256').update(verifier2).digest('base64url');
    const wrongCodeRes = await fetch(`${baseUrl}/api/ai/mcp/authorize`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: dcr.client_id,
        redirect_uri: redirectUri,
        code_challenge: challenge2,
        code_challenge_method: 'S256',
        scope: 'closet:read',
      }),
    });
    const wrongCodeData = (await wrongCodeRes.json()) as { code: string };
    const mismatchRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: dcr.client_id,
        code: wrongCodeData.code,
        redirect_uri: redirectUri,
        code_verifier: 'wrong-verifier-value-that-does-not-match-challenge-43chars',
      }),
    });
    assert.equal(mismatchRes.status, 400);
    // Retrying with the real verifier after mismatch MUST fail because the code was invalidated
    const retryAfterMismatchRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: dcr.client_id,
        code: wrongCodeData.code,
        redirect_uri: redirectUri,
        code_verifier: verifier2,
      }),
    });
    assert.equal(retryAfterMismatchRes.status, 400);

    // Mint a read-only token and verify scope enforcement (403 insufficient_scope on styling tools)
    const readOnlyAuthRes = await fetch(`${baseUrl}/api/ai/mcp/authorize`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: dcr.client_id,
        redirect_uri: redirectUri,
        code_challenge: challenge2,
        code_challenge_method: 'S256',
        scope: 'closet:read',
      }),
    });
    const readOnlyCode = ((await readOnlyAuthRes.json()) as { code: string }).code;
    const readOnlyTokRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: dcr.client_id,
        code: readOnlyCode,
        redirect_uri: redirectUri,
        code_verifier: verifier2,
      }),
    });
    assert.equal(readOnlyTokRes.status, 200);
    const readOnlyToken = ((await readOnlyTokRes.json()) as { access_token: string }).access_token;

    const readTools = await callMcp('tools/list', {}, readOnlyToken);
    assert.equal(readTools.status, 200);
    const readToolNames = ((readTools.body.result as { tools: Array<{ name: string }> }).tools || []).map(
      (t) => t.name
    );
    assert.deepEqual(readToolNames, ['search_closet', 'get_closet_stats']);

    const forbiddenStyleCall = await callMcp(
      'tools/call',
      { name: 'get_outfit_recommendation', arguments: { tempC: 15 } },
      readOnlyToken
    );
    assert.equal(forbiddenStyleCall.status, 403);
    assert.match(forbiddenStyleCall.wwwAuthenticate, /error="insufficient_scope"/);

    // List active clients, verify cross-user revoke isolation, and revoke via direct POST /oauth/revoke
    const listClientsRes = await fetch(`${baseUrl}/api/ai/mcp/clients`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(listClientsRes.status, 200);
    const listClients = (await listClientsRes.json()) as { clients: Array<{ tokenId: string; clientName: string }> };
    assert.equal(listClients.clients.length, 1);

    const directRevokeRes = await fetch(`${baseUrl}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: readOnlyToken }),
    });
    assert.equal(directRevokeRes.status, 200);

    const revokedDirectMcpRes = await callMcp('tools/list', {}, readOnlyToken);
    assert.equal(revokedDirectMcpRes.status, 401);
  });

  it('enforces Phase 2 security controls: OpenRouter callback origin lock, cross-tenant closetKey 403, cross-user isolation, and concurrent credit double-spend prevention', async () => {
    const userA = await registerUser('phase2-sec-a@example.com', 'Security User A');
    const userB = await registerUser('phase2-sec-b@example.com', 'Security User B');
    await seedGarment(userA, { name: 'Private A Coat', category: 'outer', brand: 'Lemaire', price: 1500000 });

    // 1. OpenRouter open-redirect attempt via arbitrary https:// callbackUrl MUST fail 400
    const evilCallbackRes = await fetch(`${baseUrl}/api/ai/openrouter/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ callbackUrl: 'https://attacker.example/steal-code' }),
    });
    assert.equal(evilCallbackRes.status, 400);

    // 2. Cross-tenant closetKey on /api/ai/closet-chat MUST fail 403 CLOSET_FORBIDDEN
    const crossClosetRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '내 옷장 보여줘', closetKey: userA.defaultCloset }),
    });
    assert.equal(crossClosetRes.status, 403);
    const crossClosetBody = (await crossClosetRes.json()) as { code: string };
    assert.equal(crossClosetBody.code, 'CLOSET_FORBIDDEN');

    // 3. Cross-user PKCE state exchange isolation: User B cannot exchange User A's PKCE stateId
    const startA = await fetch(`${baseUrl}/api/ai/openrouter/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const stateA = ((await startA.json()) as { stateId: string }).stateId;
    const crossExchange = await fetch(`${baseUrl}/api/ai/openrouter/exchange`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'stolen_code', stateId: stateA }),
    });
    assert.equal(crossExchange.status, 404);

    // 4. Concurrent credit debit race prevention: leave User A with exactly 1 credit, fire 4 parallel chats
    await consumeManagedAiCredit(db, {
      userId: userA.id,
      units: 9,
      reason: 'leave_one_credit',
      subscriptionTier: 'free',
      role: 'member',
    });
    const prevNodeEnv = process.env.NODE_ENV;
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    let parallelResponses: Response[];
    try {
      process.env.NODE_ENV = 'development';
      process.env.GEMINI_API_KEY = '<fixture-provider-4>';
      geminiFailNext = false;
      geminiDelayMs = 25;
      lastGeminiReplyText = 'Private A Coat 조합을 추천합니다.';
      parallelResponses = await Promise.all(
        [1, 2, 3, 4].map((n) =>
          fetch(`${baseUrl}/api/ai/closet-chat`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${userA.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: `동시 요청 ${n}` }),
          })
        )
      );
    } finally {
      geminiDelayMs = 0;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGeminiKey;
    }
    const statuses = parallelResponses.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 402, 402, 402], 'Exactly 1 concurrent chat should succeed with 1 remaining credit');
  });

  it('[UPM-AI-02] supports OAuth 2.1 rotating refresh tokens, revokes token family on refresh replay, and returns 202 on JSON-RPC notifications', async () => {
    const user = await registerUser('phase2-refresh@example.com', 'MCP Refresh User');
    const redirectUri = 'https://claude.ai/api/mcp/auth_callback';

    // Advertise refresh_token in RFC 8414 metadata
    const asmRes = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
    const asm = (await asmRes.json()) as { grant_types_supported: string[] };
    assert.ok(asm.grant_types_supported.includes('refresh_token'));

    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude Remote Connector',
        redirect_uris: [redirectUri],
      }),
    });
    assert.equal(dcrRes.status, 201);
    const { client_id: clientId } = (await dcrRes.json()) as { client_id: string };

    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const authzRes = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${challenge}&code_challenge_method=S256`,
      { redirect: 'manual' }
    );
    const reqId = new URL(authzRes.headers.get('location') || '').searchParams.get('mcp_oauth_req') || '';

    const approveRes = await fetch(`${baseUrl}/api/ai/mcp/authorize`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consentRequestId: reqId }),
    });
    const { code } = (await approveRes.json()) as { code: string };

    const token1Res = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    });
    assert.equal(token1Res.status, 200);
    const token1 = (await token1Res.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
    };
    assert.ok(token1.access_token.startsWith('ainv_mcp_'));
    assert.ok(token1.refresh_token.startsWith('ainv_mcpr_'));
    assert.equal(token1.expires_in, 3600);

    // JSON-RPC notification (no id) must return 202 Accepted with empty body per Streamable HTTP spec
    const notifRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token1.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(notifRes.status, 202);

    // Rotate refresh token -> new access + new refresh issued, old access revoked
    const token2Res = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: token1.refresh_token,
      }),
    });
    assert.equal(token2Res.status, 200);
    const token2 = (await token2Res.json()) as { access_token: string; refresh_token: string };
    assert.notEqual(token2.access_token, token1.access_token);
    assert.notEqual(token2.refresh_token, token1.refresh_token);

    // Token 2 works on POST /mcp
    const ping2 = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token2.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' }),
    });
    assert.equal(ping2.status, 200);

    // Replaying already-rotated token1.refresh_token MUST fail 400 AND revoke the entire token family (including token2!)
    const replayRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: token1.refresh_token,
      }),
    });
    assert.equal(replayRes.status, 400);

    const pingAfterReuse = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token2.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping' }),
    });
    assert.equal(pingAfterReuse.status, 401);
  });

  it('[UPM-AI-01] persists Closet AI chat sessions and messages, continues threads, enforces cross-user 404 isolation, and deletes sessions', async () => {
    const owner = await registerUser('history-owner@ainventory.test', 'History Owner');
    const other = await registerUser('history-other@ainventory.test', 'History Other');
    const coatId = await seedGarment(owner, {
      name: 'Charcoal Cashmere Trench',
      brand: 'Lemaire',
      category: 'outer',
      subcategory: 'coat',
      color_name: '차콜',
    });

    // 1. First message creates a new server-persisted chat session
    const turn1Res = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '오늘 출근 코디 추천해줘',
        closetKey: owner.defaultCloset,
        lang: 'ko',
      }),
    });
    assert.equal(turn1Res.status, 200);
    const turn1 = (await turn1Res.json()) as {
      ok: boolean;
      sessionId: string;
      sessionTitle: string;
      userMessageId: string;
      assistantMessageId: string;
      suggestedGarmentIds: number[];
    };
    assert.equal(turn1.ok, true);
    assert.ok(turn1.sessionId.startsWith('cai_'));
    assert.equal(turn1.sessionTitle, '오늘 출근 코디 추천해줘');
    assert.ok(turn1.userMessageId.startsWith('cmsg_'));
    assert.ok(turn1.assistantMessageId.startsWith('cmsg_'));
    assert.ok(turn1.suggestedGarmentIds.includes(coatId));

    // 2. Second message with same sessionId appends cleanly to the same thread
    const turn2Res = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: turn1.sessionId,
        message: '좀 더 캐주얼하게 바꿔줘',
        closetKey: owner.defaultCloset,
        lang: 'ko',
      }),
    });
    assert.equal(turn2Res.status, 200);
    const turn2 = (await turn2Res.json()) as { ok: boolean; sessionId: string };
    assert.equal(turn2.sessionId, turn1.sessionId);

    // 3. New conversation without sessionId starts a distinct session
    const secondSessionRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '잠자는 옷 활용법 알려줘',
        closetKey: owner.defaultCloset,
        lang: 'ko',
      }),
    });
    assert.equal(secondSessionRes.status, 200);
    const secondSession = (await secondSessionRes.json()) as { sessionId: string };
    assert.notEqual(secondSession.sessionId, turn1.sessionId);

    // 4. GET /api/ai/closet-chat/sessions lists both sessions
    const listRes = await fetch(`${baseUrl}/api/ai/closet-chat/sessions`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      ok: boolean;
      sessions: Array<{ id: string; title: string; messageCount: number }>;
    };
    assert.equal(listBody.ok, true);
    assert.equal(listBody.sessions.length, 2);
    const firstSummary = listBody.sessions.find((s) => s.id === turn1.sessionId);
    assert.ok(firstSummary);
    assert.equal(firstSummary.messageCount, 4);

    // 5. GET /api/ai/closet-chat/sessions/:sessionId returns ordered turns + cited garments
    const detailRes = await fetch(`${baseUrl}/api/ai/closet-chat/sessions/${encodeURIComponent(turn1.sessionId)}`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as {
      ok: boolean;
      session: { id: string; messageCount: number };
      messages: Array<{ role: string; content: string; suggestedGarmentIds: number[] }>;
    };
    assert.equal(detailBody.ok, true);
    assert.equal(detailBody.messages.length, 4);
    assert.deepEqual(
      detailBody.messages.map((m) => m.role),
      ['user', 'assistant', 'user', 'assistant']
    );
    assert.equal(detailBody.messages[0].content, '오늘 출근 코디 추천해줘');
    assert.equal(detailBody.messages[2].content, '좀 더 캐주얼하게 바꿔줘');
    assert.ok(detailBody.messages[1].suggestedGarmentIds.includes(coatId));

    // 6. Cross-user tenant isolation: another user cannot read, delete, or hijack owner's session
    const otherGetRes = await fetch(
      `${baseUrl}/api/ai/closet-chat/sessions/${encodeURIComponent(turn1.sessionId)}`,
      { headers: { Authorization: `Bearer ${other.token}` } }
    );
    assert.equal(otherGetRes.status, 404);

    const otherDelRes = await fetch(
      `${baseUrl}/api/ai/closet-chat/sessions/${encodeURIComponent(turn1.sessionId)}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${other.token}` } }
    );
    assert.equal(otherDelRes.status, 404);

    const otherSpoofRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${other.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: turn1.sessionId,
        message: '내 옷장 요약해줘',
        closetKey: other.defaultCloset,
      }),
    });
    assert.equal(otherSpoofRes.status, 200);
    const otherSpoof = (await otherSpoofRes.json()) as { sessionId: string };
    assert.notEqual(otherSpoof.sessionId, turn1.sessionId, 'Other user must never append to owner session');

    // 0. Unauthenticated requests to session history endpoints must return 401
    const anonList = await fetch(`${baseUrl}/api/ai/closet-chat/sessions`);
    assert.equal(anonList.status, 401);
    const anonGet = await fetch(`${baseUrl}/api/ai/closet-chat/sessions/cai_1234567890`);
    assert.equal(anonGet.status, 401);
    const anonDel = await fetch(`${baseUrl}/api/ai/closet-chat/sessions/cai_1234567890`, {
      method: 'DELETE',
    });
    assert.equal(anonDel.status, 401);

    // 6b. Cross-tenant closetKey filter on GET /sessions must fail 403 CLOSET_FORBIDDEN
    const crossClosetList = await fetch(
      `${baseUrl}/api/ai/closet-chat/sessions?closetKey=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${other.token}` } }
    );
    assert.equal(crossClosetList.status, 403);

    // 7. Owner deletes first session cleanly
    const delRes = await fetch(`${baseUrl}/api/ai/closet-chat/sessions/${encodeURIComponent(turn1.sessionId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(delRes.status, 200);

    const afterDelGet = await fetch(
      `${baseUrl}/api/ai/closet-chat/sessions/${encodeURIComponent(turn1.sessionId)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(afterDelGet.status, 404);

    // 8. PIPA Atomic Account Erasure purges remaining closet_ai_sessions & closet_ai_messages
    const eraseRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(await deletionBody(baseUrl, owner.token)),
    });
    assert.equal(eraseRes.status, 200);

    const remainingSessions = await db
      .prepare('SELECT COUNT(*) AS cnt FROM closet_ai_sessions WHERE user_id = ?')
      .get(owner.id) as { cnt: number };
    const remainingMessages = await db
      .prepare('SELECT COUNT(*) AS cnt FROM closet_ai_messages WHERE user_id = ?')
      .get(owner.id) as { cnt: number };
    assert.equal(Number(remainingSessions.cnt), 0);
    assert.equal(Number(remainingMessages.cnt), 0);
  });
});
