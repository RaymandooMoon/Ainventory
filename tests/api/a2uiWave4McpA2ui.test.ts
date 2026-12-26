/**
 * tests/api/a2uiWave4McpA2ui.test.ts
 * ---------------------------------------------------------------------------
 * Wave 4 Track 4A Comprehensive Verification (`UPM-AI-02`):
 *   - Static `a2ui://atelier/*` resources registered in `resources/list` & readable
 *     via `resources/read` with per-resource OAuth 2.1 scope enforcement (`403` +
 *     `WWW-Authenticate: ... error="insufficient_scope"` + `-32003` + stripped private fields)
 *   - Cross-tenant isolation across two authenticated MCP Bearer users
 *   - All 4 MCP tool responses (`search_closet`, `get_outfit_recommendation`,
 *     `get_closet_stats`, `check_duplicate_candidate`) return sanitized backward-compatible
 *     `TextContent` + validated A2UI 1.0 `EmbeddedResource` (`application/a2ui+json`)
 *   - Strict `AtelierCatalog.tsx` prop alignment (`DuplicateVerdictCard` 3 tones:
 *     `skip`, `consider -> caution`, `buy`; zero raw DB PII/receipt/upload leaks)
 *   - `get_outfit_recommendation` runs real `outfitStylingEngine.js` + `categoryFallback`
 *     + strict `tempC`/`isRainy` parsing
 *   - `resolveMcpGarmentThumbnailUrl` fail-closed matrix (15m GCS signed URLs, clamped TTL,
 *     private/IP/untrusted HTTPS rejection, missing/failing/bad signer, traversal, control chars)
 *   - Host header injection protection (`resolveValidatedMcpOrigin` & `/oauth/authorize`)
 *   - Prototype pollution / crash immunity (`tools/call` `constructor`/`__proto__`,
 *     `check_duplicate_candidate` `subcategory: "toString"`/`"__proto__"`)
 *   - Malformed JSON `-32700` JSON-RPC error middleware & `vite.config.ts`/`server/start.js` parity
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import {
  A2UI_MIME_TYPE,
  ATELIER_CATALOG_ID,
  applyA2uiMessages,
  createInitialA2uiStoreState,
  resolveA2uiValue,
  validateA2uiMessage,
} from '../../src/a2ui/index.ts';
import {
  buildMcpDuplicateA2uiResource,
  resolveMcpGarmentThumbnailUrl,
} from '../../server/mcpA2uiBuilder.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave4-mcp-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'wave4-mcp.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [
  { default: express },
  dbMod,
  { createApiRouter },
  { mountMcpAndOAuthRoutes, resolveValidatedMcpOrigin },
] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/api.js'),
  import('../../server/mcpRemoteServer.js'),
]);

function assertValidA2uiEmbeddedResource(
  resourceItem: { type?: string; resource?: { uri?: string; mimeType?: string; text?: string } } | undefined,
  expectedUri: string
) {
  assert.ok(resourceItem, `Expected A2UI EmbeddedResource for ${expectedUri}`);
  assert.equal(resourceItem.type, 'resource');
  assert.equal(resourceItem.resource?.uri, expectedUri);
  assert.equal(resourceItem.resource?.mimeType, A2UI_MIME_TYPE);

  const rawText = String(resourceItem.resource?.text || '');
  assert.equal(rawText.includes('data:image/'), false, 'data: URLs must never enter MCP A2UI payload');
  assert.equal(rawText.includes('"/uploads/'), false, 'raw /uploads/ paths must never enter GCS MCP A2UI payload');

  const messages = JSON.parse(rawText) as unknown[];
  assert.ok(Array.isArray(messages) && messages.length > 0);
  for (const msg of messages) {
    const check = validateA2uiMessage(msg);
    assert.equal(check.ok, true, `Invalid MCP A2UI message: ${check.error?.code} - ${check.error?.message}`);
  }
  const store = applyA2uiMessages(createInitialA2uiStoreState(), messages as never);
  assert.equal(store.errors.length, 0);
  for (const surface of Object.values(store.surfaces)) {
    assert.equal(surface.catalogId, ATELIER_CATALOG_ID);
    assert.equal(surface.metadata?.llmCostKrw, 0);
    for (const node of Object.values(surface.componentsById)) {
      for (const [key, val] of Object.entries(node)) {
        if (val && typeof val === 'object' && !Array.isArray(val) && '@path' in (val as Record<string, unknown>)) {
          const resolved = resolveA2uiValue(val, surface.dataModel);
          assert.notEqual(
            resolved,
            undefined,
            `Unresolved @path binding on ${node.component}#${node.id}.${key}`
          );
        }
      }
    }
  }
  return { messages, store };
}

describe('[UPM-AI-02] Wave 4 Track 4A — Remote MCP A2UI 1.0, Security Hardening, 15m GCS Signed URLs & Vite Parity', () => {
  let server: http.Server;
  let baseUrl = '';
  const signedCalls: Array<{ filename: string; ttlSeconds: number }> = [];

  const mockGcsStorage = {
    mode: 'gcs',
    async getSignedUploadUrl(filename: string, ttlSeconds = 900) {
      signedCalls.push({ filename, ttlSeconds });
      return {
        url: `https://storage.googleapis.com/ainvtry-private/uploads/${encodeURIComponent(filename)}?X-Goog-Expires=${ttlSeconds}`,
        expiresInSec: ttlSeconds,
        storage: 'gcs',
      };
    },
  };

  async function registerUserAndMintMcpToken(email: string, scope: string) {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const otpCode = String(otpBody.devPreviewCode || otpBody.code || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: otpCode,
        password: 'Password123!',
        displayName: 'McpA2uiTester',
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; defaultCloset: string };
    };

    const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Wave4 MCP A2UI Client',
        redirect_uris: [redirectUri],
        scope,
      }),
    });
    assert.equal(dcrRes.status, 201);
    const { client_id: clientId } = (await dcrRes.json()) as { client_id: string };

    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const authzRes = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scope)}&code_challenge=${challenge}&code_challenge_method=S256`,
      { redirect: 'manual' }
    );
    assert.equal(authzRes.status, 302);
    const reqId = new URL(authzRes.headers.get('location') || '').searchParams.get('mcp_oauth_req') || '';

    const approveRes = await fetch(`${baseUrl}/api/ai/mcp/authorize`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regBody.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consentRequestId: reqId }),
    });
    assert.equal(approveRes.status, 200);
    const { code } = (await approveRes.json()) as { code: string };

    const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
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
    assert.equal(tokenRes.status, 200);
    const tokenBody = (await tokenRes.json()) as { access_token: string };
    return { user: regBody.user, userToken: regBody.token, mcpToken: tokenBody.access_token };
  }

  async function mcpRpc(mcpToken: string, id: number, method: string, params: Record<string, unknown> = {}) {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mcpToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    const body = (await res.json()) as {
      result?: Record<string, unknown>;
      error?: { code: number; message: string; data?: Record<string, unknown> };
      _httpStatus?: number;
      _requiredScope?: string;
    };
    return { status: res.status, headers: res.headers, body };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter());
    app.use(['/mcp', '/oauth'], express.json({ limit: '512kb' }));
    app.use(['/mcp', '/oauth'], express.urlencoded({ extended: false, limit: '128kb' }));
    mountMcpAndOAuthRoutes(app, {
      db: dbMod.default,
      storage: mockGcsStorage,
    });
    // Mirror start.js & vite.config.ts JSON-RPC error handler
    app.use(
      (
        err: { status?: number; statusCode?: number; type?: string },
        req: { path?: string },
        res: { status: (code: number) => { json: (body: unknown) => void } },
        _next: unknown
      ) => {
        const status = Number(err?.status || err?.statusCode) || 500;
        if (req.path === '/mcp') {
          if (status === 400 && err?.type === 'entity.parse.failed') {
            res.status(400).json({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32700, message: 'Parse error: malformed JSON body' },
            });
            return;
          }
          res.status(status).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
          return;
        }
        res.status(status).json({ error: 'invalid_request' });
      }
    );

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      await dbMod.closeAndFlushDatabase();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces full fail-closed thumbnail URL matrix (GCS signing, TTL clamp, SSRF/IP/uploads blocking, local & static assets)', async () => {
    // Forbidden schemes, traversal, control chars, nested/disallowed upload paths, private IPs, untrusted HTTPS, cookie-gated /uploads/
    const rejectedInputs = [
      'data:image/png;base64,AAA',
      'javascript:alert(1)',
      '/uploads/../secret.webp',
      '/uploads/%2e%2e/secret.webp',
      '/uploads/%5csecret.webp',
      '/uploads/sub/nested.webp',
      '/uploads/vector.svg',
      '/uploads/bad\r\nname.webp',
      '/uploads/bad\0name.webp',
      '//evil.example/a.webp',
      'https://evil.example/a.webp',
      'https://evil.example:8443/x.png',
      'https://user:pass@ainvtry.com/assets/a.webp',
      'https://127.0.0.1/a.webp',
      'https://169.254.169.254/latest/a.png',
      'https://localhost/a.webp',
      'https://localhost./a.webp',
      'https://[::1]/a.webp',
      'https://ainvtry.com/uploads/private-coat.webp',
      'https://ainvtry.com/Uploads/private-coat.webp',
      'https://ainvtry.com//uploads/private-coat.webp',
      'https://ainvtry.com/api/fake.png',
      'https://ainvtry.com/assets/not-an-image.html',
      'https://storage.googleapis.com/Uploads/raw.webp',
      'https://storage.googleapis.com//uploads/raw.webp',
    ];
    for (const bad of rejectedInputs) {
      assert.equal(
        (await resolveMcpGarmentThumbnailUrl(bad, { publicOrigin: 'https://ainvtry.com' })).imageUrl,
        null,
        `Must reject untrusted thumbnail URL: ${JSON.stringify(bad)}`
      );
    }

    // GCS mode: throws -> fail closed
    assert.equal(
      (
        await resolveMcpGarmentThumbnailUrl('/uploads/private-coat.webp', {
          storage: {
            mode: 'gcs',
            async getSignedUploadUrl() {
              throw new Error('GCS signer unavailable');
            },
          },
          publicOrigin: 'https://ainvtry.com',
        })
      ).imageUrl,
      null
    );

    // GCS mode: missing getSignedUploadUrl function -> fail closed (never fall through to local /uploads/)
    assert.equal(
      (
        await resolveMcpGarmentThumbnailUrl('/uploads/private-coat.webp', {
          storage: { mode: 'gcs' },
          publicOrigin: 'https://ainvtry.com',
        })
      ).imageUrl,
      null
    );

    // GCS mode: signer returns untrusted/non-HTTPS/empty URL -> fail closed
    for (const badSignedUrl of [
      '',
      'http://storage.googleapis.com/b/x.webp',
      'https://evil.example/x.webp',
      'javascript:alert(1)',
      'https://storage.googleapis.com/uploads/raw.webp',
      'https://storage.googleapis.com/Uploads/raw.webp',
      'https://storage.googleapis.com//uploads/raw.webp',
    ]) {
      assert.equal(
        (
          await resolveMcpGarmentThumbnailUrl('/uploads/private-coat.webp', {
            storage: {
              mode: 'gcs',
              async getSignedUploadUrl() {
                return { url: badSignedUrl, expiresInSec: 900 };
              },
            },
          })
        ).imageUrl,
        null,
        `Bad signed GCS URL must fail closed: ${badSignedUrl}`
      );
    }

    // GCS mode: valid signed URL with excessive TTL clamped to 900s
    const clampedRes = await resolveMcpGarmentThumbnailUrl('/uploads/private-coat.webp', {
      storage: {
        mode: 'gcs',
        async getSignedUploadUrl(filename: string) {
          return {
            url: `https://storage.googleapis.com/ainvtry-private/uploads/${filename}?X-Goog-Signature=abc`,
            expiresInSec: 86400,
          };
        },
      },
    });
    assert.ok(clampedRes.imageUrl?.startsWith('https://storage.googleapis.com/ainvtry-private/uploads/private-coat.webp'));
    assert.equal(clampedRes.signedExpiresInSec, 900);

    // Local non-GCS mode: strips path/query from publicOrigin and rejects trailing-dot localhost.
    const localWithOrigin = await resolveMcpGarmentThumbnailUrl('/uploads/local-1.webp', {
      storage: { mode: 'local' },
      publicOrigin: 'https://ainvtry.com/ignored/path?foo=bar',
    });
    assert.equal(localWithOrigin.imageUrl, 'https://ainvtry.com/uploads/local-1.webp');
    assert.equal(localWithOrigin.signedExpiresInSec, null);

    const localRelative = await resolveMcpGarmentThumbnailUrl('/uploads/local-1.webp', {
      storage: { mode: 'local' },
      publicOrigin: 'http://localhost:3000',
    });
    assert.equal(localRelative.imageUrl, '/uploads/local-1.webp');

    const trailingDotOrigin = await resolveMcpGarmentThumbnailUrl('/seed/a.webp', {
      publicOrigin: 'https://localhost./',
    });
    assert.equal(trailingDotOrigin.imageUrl, '/seed/a.webp', 'Trailing-dot localhost. publicOrigin must be rejected');

    const staticSeed = await resolveMcpGarmentThumbnailUrl('/seed/trench.webp', {
      publicOrigin: 'https://ainvtry.com/extra',
    });
    assert.equal(staticSeed.imageUrl, 'https://ainvtry.com/seed/trench.webp');

    const trustedPublicHttps = await resolveMcpGarmentThumbnailUrl(
      'https://ainvtry.com/assets/garments/beige-trench.webp'
    );
    assert.equal(trustedPublicHttps.imageUrl, 'https://ainvtry.com/assets/garments/beige-trench.webp');
  });

  it('blocks Host header spoofing in resolveValidatedMcpOrigin & OAuth endpoints and returns JSON-RPC -32700 on malformed JSON', async () => {
    assert.equal(
      resolveValidatedMcpOrigin({ headers: { host: 'evil.example' }, protocol: 'https' }),
      'http://localhost:3000'
    );
    assert.equal(
      resolveValidatedMcpOrigin({ headers: { host: 'evil.example/x"y' }, protocol: 'https' }),
      'http://localhost:3000'
    );
    assert.equal(
      resolveValidatedMcpOrigin({ headers: { host: '127.0.0.1:4173' }, protocol: 'http' }),
      'http://127.0.0.1:4173'
    );
    assert.equal(
      resolveValidatedMcpOrigin({ headers: { host: 'ainvtry.com' }, protocol: 'https' }),
      'https://ainvtry.com'
    );

    // Live HTTP Host spoofing against /.well-known/oauth-protected-resource (uses raw http.request to override Host header)
    const addr = server.address() as AddressInfo;
    const rawMeta = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: addr.port,
          path: '/.well-known/oauth-protected-resource',
          method: 'GET',
          headers: { Host: 'evil.example' },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode || 0, body: data }));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(rawMeta.status, 200);
    assert.equal(rawMeta.body.includes('evil.example'), false, 'Spoofed Host must never enter OAuth metadata');

    // Malformed JSON body -> JSON-RPC -32700 with zero stack trace
    const malformedRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"jsonrpc":"2.0", broken',
    });
    assert.equal(malformedRes.status, 400);
    const malformedJson = (await malformedRes.json()) as { error?: { code?: number; message?: string } };
    assert.equal(malformedJson.error?.code, -32700);
    assert.equal(JSON.stringify(malformedJson).includes('at '), false);
  });

  it('enforces OAuth scopes, cross-tenant isolation, prototype safety, sanitized TextContent, and exact AtelierCatalog A2UI props across all 4 tools', async () => {
    const userA = await registerUserAndMintMcpToken('wave4-user-a@example.com', 'closet:read closet:style');
    const readOnly = await registerUserAndMintMcpToken('wave4-ro@example.com', 'closet:read');
    const styleOnly = await registerUserAndMintMcpToken('wave4-style@example.com', 'closet:style');
    const userB = await registerUserAndMintMcpToken('wave4-user-b@example.com', 'closet:read closet:style');

    const db = dbMod.default;
    const seedItemsA = [
      {
        name: '블랙 캐시미어 발마칸 코트',
        category: 'outer',
        subcategory: 'coat',
        brand: 'Lemaire',
        color_name: '블랙',
        color_hex: '#1C1C1E',
        fabric: 'cashmere',
        water_resistant: 1,
        price: 1200000,
        wear_count: 4,
        image_url: '/uploads/coat-private-1.webp',
      },
      {
        name: '아이보리 코튼 옥스포드 셔츠',
        category: 'top',
        subcategory: 'shirt',
        brand: 'COS',
        color_name: '아이보리',
        color_hex: '#F4F1EA',
        fabric: 'cotton',
        water_resistant: 0,
        price: 115000,
        wear_count: 6,
        image_url: '/uploads/shirt-private-2.webp',
      },
      {
        name: '차콜 울 와이드 슬랙스',
        category: 'bottom',
        subcategory: 'slacks',
        brand: 'Studio Nicholson',
        color_name: '차콜',
        color_hex: '#36383B',
        fabric: 'wool',
        water_resistant: 0,
        price: 340000,
        wear_count: 0,
        image_url: '/uploads/slacks-private-3.webp',
      },
      {
        name: '블랙 레더 방수 더비 슈즈',
        category: 'shoes',
        subcategory: 'derby',
        brand: 'Paraboot',
        color_name: '블랙',
        color_hex: '#161618',
        fabric: 'leather',
        water_resistant: 1,
        price: 590000,
        wear_count: 5,
        image_url: '/uploads/derby-private-4.webp',
      },
    ];
    for (const item of seedItemsA) {
      await db
        .prepare(
          `INSERT INTO garments (
            closet_owner, name, category, subcategory, brand, color_name, color_hex,
            fabric, seasons, min_temp, max_temp, water_resistant, formality,
            price, wear_count, status, possession_verified, image_url,
            notes, custom_rune_note, purchase_store, barcode, receipt_image_url, receipt_meta_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '["봄","가을","겨울"]', 2, 22, ?, 'smart', ?, ?, 'active', 1, ?,
            'PRIVATE_SECRET_NOTE', 'PRIVATE_RUNE', 'Secret Boutique Gangnam', '8801234567890',
            '/uploads/secret-receipt.webp', '{"merchant":"Secret Boutique"}')`
        )
        .run(
          userA.user.defaultCloset,
          item.name,
          item.category,
          item.subcategory,
          item.brand,
          item.color_name,
          item.color_hex,
          item.fabric,
          item.water_resistant,
          item.price,
          item.wear_count,
          item.image_url
        );
    }

    // Seed User B with 1 distinct worn top (tests cross-tenant isolation, categoryFallback, and 0 sleeping garments)
    await db
      .prepare(
        `INSERT INTO garments (
          closet_owner, name, category, subcategory, brand, color_name, color_hex,
          fabric, seasons, min_temp, max_temp, water_resistant, formality,
          price, wear_count, status, possession_verified, image_url
        ) VALUES (?, '화이트 리넨 셔츠', 'top', 'shirt', 'Auralee', '화이트', '#FAFAFA',
          'linen', '["봄","여름"]', 16, 30, 0, 'casual', 280000, 3, 'active', 1, '/uploads/user-b-shirt.webp')`
      )
      .run(userB.user.defaultCloset);

    // 1. resources/list exact URI sets across full, readOnly, styleOnly
    const listFull = await mcpRpc(userA.mcpToken, 1, 'resources/list');
    assert.equal(listFull.status, 200);
    assert.deepEqual(
      ((listFull.body.result?.resources as Array<{ uri: string }>) || []).map((r) => r.uri),
      [
        'ainventory://closet/summary',
        'a2ui://atelier/outfit-card',
        'a2ui://atelier/closet-search',
        'a2ui://atelier/duplicate-verdict',
        'a2ui://atelier/closet-stats',
      ]
    );

    const listRo = await mcpRpc(readOnly.mcpToken, 2, 'resources/list');
    assert.deepEqual(
      ((listRo.body.result?.resources as Array<{ uri: string }>) || []).map((r) => r.uri),
      [
        'ainventory://closet/summary',
        'a2ui://atelier/closet-search',
        'a2ui://atelier/closet-stats',
      ]
    );

    const listStyleOnly = await mcpRpc(styleOnly.mcpToken, 3, 'resources/list');
    assert.deepEqual(
      ((listStyleOnly.body.result?.resources as Array<{ uri: string }>) || []).map((r) => r.uri),
      ['a2ui://atelier/outfit-card', 'a2ui://atelier/duplicate-verdict']
    );

    // 2. resources/read per-resource OAuth 403 + WWW-Authenticate + stripped private fields + unknown URIs
    for (const styleUri of ['a2ui://atelier/outfit-card', 'a2ui://atelier/duplicate-verdict']) {
      const denied = await mcpRpc(readOnly.mcpToken, 4, 'resources/read', { uri: styleUri });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error?.code, -32003);
      assert.equal(denied.body._httpStatus, undefined, '_httpStatus must be stripped');
      assert.equal(denied.body._requiredScope, undefined, '_requiredScope must be stripped');
      const wwwAuth = denied.headers.get('www-authenticate') || '';
      assert.ok(wwwAuth.includes('error="insufficient_scope"'));
      assert.ok(wwwAuth.includes('scope="closet:style"'));
    }

    for (const readUri of ['ainventory://closet/summary', 'a2ui://atelier/closet-search']) {
      const denied = await mcpRpc(styleOnly.mcpToken, 5, 'resources/read', { uri: readUri });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error?.code, -32003);
      assert.ok((denied.headers.get('www-authenticate') || '').includes('scope="closet:read"'));
    }

    for (const unknownUri of ['a2ui://atelier/does-not-exist', 'ainventory://closet/does-not-exist']) {
      const unknownRes = await mcpRpc(userA.mcpToken, 6, 'resources/read', { uri: unknownUri });
      assert.equal(unknownRes.status, 200);
      assert.equal(unknownRes.body.error?.code, -32602);
    }

    // All 4 static a2ui:// templates validate cleanly (including leading whitespace trim) & contain zero user PII
    for (const tplUri of [
      ' a2ui://atelier/outfit-card ',
      'a2ui://atelier/closet-search',
      'a2ui://atelier/duplicate-verdict',
      'a2ui://atelier/closet-stats',
    ]) {
      const res = await mcpRpc(userA.mcpToken, 7, 'resources/read', { uri: tplUri });
      assert.equal(res.status, 200);
      const content = ((res.body.result?.contents as Array<{ mimeType: string; text: string }>) || [])[0];
      assert.equal(content.mimeType, A2UI_MIME_TYPE);
      assert.equal(content.text.includes('Lemaire'), false, 'Static template must contain zero user PII');
      const msgs = JSON.parse(content.text) as unknown[];
      assert.equal(validateA2uiMessage(msgs[0]).ok, true);
    }

    // ainventory://closet/summary under GCS mode returns 15m signed URLs & zero raw /uploads/
    const summaryA = await mcpRpc(userA.mcpToken, 8, 'resources/read', { uri: 'ainventory://closet/summary' });
    assert.equal(summaryA.status, 200);
    const summaryText = ((summaryA.body.result?.contents as Array<{ text: string }>) || [])[0]?.text || '';
    assert.equal(summaryText.includes('"/uploads/'), false);
    const summaryJson = JSON.parse(summaryText) as {
      totalGarments: number;
      items: Array<{ imageUrl?: string }>;
    };
    assert.equal(summaryJson.totalGarments, 4);
    assert.ok(summaryJson.items.every((i) => i.imageUrl?.startsWith('https://storage.googleapis.com/')));

    // 3. Prototype property lookup safety on tools/call
    for (const protoTool of ['constructor', 'toString', '__proto__']) {
      const protoRes = await mcpRpc(userA.mcpToken, 9, 'tools/call', { name: protoTool, arguments: {} });
      assert.equal(protoRes.status, 200);
      assert.equal(protoRes.body.error?.code, -32601);
      assert.equal(JSON.stringify(protoRes.body).includes('[native code]'), false);
      assert.equal((protoRes.headers.get('www-authenticate') || '').includes('[native code]'), false);
    }

    // 4. get_outfit_recommendation (outfitStylingEngine + strict tempC/isRainy parsing + 15m signed URLs)
    signedCalls.length = 0;
    const outfitRes = await mcpRpc(userA.mcpToken, 10, 'tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { occasion: 'office', tempC: 11, isRainy: true },
    });
    assert.equal(outfitRes.status, 200);
    const outfitContent = (outfitRes.body.result?.content as Array<Record<string, unknown>>) || [];
    assert.equal(outfitContent.length, 2);
    const outfitJson = JSON.parse(String(outfitContent[0].text || '{}')) as {
      engine: string;
      presetKey: string;
      tempC: number;
      isRainy: boolean;
      pieces: Array<{ id: number; imageUrl?: string }>;
    };
    assert.equal(outfitJson.engine, 'outfitStylingEngine');
    assert.equal(outfitJson.presetKey, 'business_casual');
    assert.equal(outfitJson.tempC, 11);
    assert.equal(outfitJson.isRainy, true);
    assert.ok(outfitJson.pieces.length >= 3);
    assert.ok(
      outfitJson.pieces.every((p) => p.imageUrl?.startsWith('https://storage.googleapis.com/ainvtry-private/uploads/'))
    );
    assert.ok(signedCalls.length >= 3 && signedCalls.every((c) => c.ttlSeconds === 900));
    assertValidA2uiEmbeddedResource(outfitContent[1] as never, 'a2ui://atelier/outfit-card');

    // Strict input parsing: tempC: null / "" defaults to 18 (not 0), isRainy: "false" -> false
    const coerceRes = await mcpRpc(userA.mcpToken, 11, 'tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { tempC: null, isRainy: 'false' },
    });
    const coerceJson = JSON.parse(
      String(((coerceRes.body.result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}')
    ) as { tempC: number; isRainy: boolean };
    assert.equal(coerceJson.tempC, 18);
    assert.equal(coerceJson.isRainy, false);

    // 5. search_closet: full TextContent + A2UI dataModel verification
    const searchRes = await mcpRpc(userA.mcpToken, 12, 'tools/call', {
      name: 'search_closet',
      arguments: { category: 'outer' },
    });
    assert.equal(searchRes.status, 200);
    const searchContent = (searchRes.body.result?.content as Array<Record<string, unknown>>) || [];
    assert.equal(searchContent.length, 2);
    const searchJson = JSON.parse(String(searchContent[0].text || '{}')) as {
      count: number;
      items: Array<{ name: string; imageUrl?: string }>;
    };
    assert.equal(searchJson.count, 1);
    assert.equal(searchJson.items[0].name, '블랙 캐시미어 발마칸 코트');
    assert.ok(searchJson.items[0].imageUrl?.startsWith('https://storage.googleapis.com/'));
    const searchA2ui = assertValidA2uiEmbeddedResource(searchContent[1] as never, 'a2ui://atelier/closet-search');
    const searchSurface = Object.values(searchA2ui.store.surfaces)[0];
    const searchGarments = resolveA2uiValue({ '@path': '/search/garments' }, searchSurface.dataModel) as Array<{
      image_url?: string;
    }>;
    assert.equal(searchGarments.length, 1);
    assert.ok(searchGarments[0].image_url?.startsWith('https://storage.googleapis.com/'));

    // 6. get_closet_stats: full TextContent + A2UI ChecklistGroup + ZERO GCS signing RPCs
    signedCalls.length = 0;
    const statsRes = await mcpRpc(userA.mcpToken, 13, 'tools/call', {
      name: 'get_closet_stats',
      arguments: {},
    });
    assert.equal(statsRes.status, 200);
    assert.equal(signedCalls.length, 0, 'get_closet_stats must not issue unused GCS signing RPCs');
    const statsContent = (statsRes.body.result?.content as Array<Record<string, unknown>>) || [];
    assert.equal(statsContent.length, 2);
    const statsJson = JSON.parse(String(statsContent[0].text || '{}')) as {
      totalGarments: number;
      verifiedPhysicalCount: number;
      sleepingGarmentCount: number;
    };
    assert.equal(statsJson.totalGarments, 4);
    assert.equal(statsJson.verifiedPhysicalCount, 4);
    assert.equal(statsJson.sleepingGarmentCount, 1);
    const statsA2ui = assertValidA2uiEmbeddedResource(statsContent[1] as never, 'a2ui://atelier/closet-stats');
    const statsSurface = Object.values(statsA2ui.store.surfaces)[0];
    const sleepingItems = resolveA2uiValue({ '@path': '/sleepingItems' }, statsSurface.dataModel) as Array<{
      label: string;
    }>;
    assert.ok(sleepingItems.some((s) => s.label.includes('차콜 울 와이드 슬랙스')));

    // 7. check_duplicate_candidate: sanitized TextContent (zero PII/receipts/raw uploads) + exact AtelierCatalog DuplicateVerdictCard props + prototype safety
    const dupRes = await mcpRpc(userA.mcpToken, 14, 'tools/call', {
      name: 'check_duplicate_candidate',
      arguments: {
        name: '차콜 울 슬랙스',
        category: 'bottom',
        subcategory: 'slacks',
        color_name: '차콜',
        price: 159000,
      },
    });
    assert.equal(dupRes.status, 200);
    const dupContent = (dupRes.body.result?.content as Array<Record<string, unknown>>) || [];
    assert.equal(dupContent.length, 2);
    const dupRawText = String(dupContent[0].text || '');
    for (const forbidden of [
      '"/uploads/',
      'https://ainvtry.com/uploads/',
      'data:image/',
      'receipt_image_url',
      'receipt_meta_json',
      'PRIVATE_SECRET_NOTE',
      'PRIVATE_RUNE',
      'Secret Boutique',
      '8801234567890',
      'closet_owner',
    ]) {
      assert.equal(
        dupRawText.includes(forbidden),
        false,
        `check_duplicate_candidate TextContent must never leak "${forbidden}"`
      );
    }
    const dupJson = JSON.parse(dupRawText) as {
      verdict: string;
      similarCount: number;
      maxSimilarity: number;
      similarItems: Array<{ imageUrl?: string }>;
    };
    assert.ok(dupJson.similarCount >= 1);
    assert.ok(dupJson.maxSimilarity >= 80);
    assert.ok(dupJson.similarItems.every((i) => i.imageUrl?.startsWith('https://storage.googleapis.com/')));

    const dupA2ui = assertValidA2uiEmbeddedResource(dupContent[1] as never, 'a2ui://atelier/duplicate-verdict');
    const dupSurface = Object.values(dupA2ui.store.surfaces)[0];
    const verdictNode = dupSurface.componentsById.verdict_card;
    assert.equal(verdictNode?.component, 'DuplicateVerdictCard');
    assert.ok(verdictNode?.kicker && verdictNode?.verdictBadge && verdictNode?.headline && verdictNode?.metrics);
    assert.ok(verdictNode?.estimatedSavingKrw);
    assert.equal(
      ['skip', 'caution', 'buy'].includes(String(resolveA2uiValue(verdictNode?.verdictTone, dupSurface.dataModel))),
      true
    );

    // Verify consider -> caution, skip -> skip, buy -> buy tone mapping in buildMcpDuplicateA2uiResource
    for (const [rawVerdict, expectedTone] of [
      ['skip', 'skip'],
      ['consider', 'caution'],
      ['buy', 'buy'],
    ] as const) {
      const built = buildMcpDuplicateA2uiResource({
        candidate: { name: 'Test Item', category: 'outer', subcategory: 'coat', color_name: 'Beige', price: 200000 },
        analysis: { verdict: rawVerdict, maxSimilarity: 72, similarCount: 1, headline: 'Test headline', similarItems: [] },
      });
      const parsed = assertValidA2uiEmbeddedResource(built as never, 'a2ui://atelier/duplicate-verdict');
      const surf = Object.values(parsed.store.surfaces)[0];
      assert.equal(resolveA2uiValue({ '@path': '/verdict/tone' }, surf.dataModel), expectedTone);
    }

    // Prototype subcategory crash immunity (`subcategory: "toString"` & `"__proto__"`)
    for (const badSub of ['toString', '__proto__', 'constructor']) {
      const protoDup = await mcpRpc(userA.mcpToken, 15, 'tools/call', {
        name: 'check_duplicate_candidate',
        arguments: { name: 'Proto Test', category: 'bottom', subcategory: badSub, color_name: '차콜', price: 99000 },
      });
      assert.equal(protoDup.status, 200);
      assert.equal(protoDup.body.error, undefined);
      assert.equal(JSON.stringify(protoDup.body).includes('[native code]'), false);
    }

    // 8. Cross-tenant isolation (User B sees ZERO User A garments, triggers categoryFallback & all_active)
    const userBSearch = await mcpRpc(userB.mcpToken, 16, 'tools/call', { name: 'search_closet', arguments: {} });
    assert.equal(JSON.stringify(userBSearch.body).includes('Lemaire'), false);
    assert.equal(JSON.stringify(userBSearch.body).includes('coat-private-1'), false);
    assert.equal(JSON.stringify(userBSearch.body).includes('화이트 리넨 셔츠'), true);

    const userBSummary = await mcpRpc(userB.mcpToken, 17, 'resources/read', { uri: 'ainventory://closet/summary' });
    assert.equal(JSON.stringify(userBSummary.body).includes('Lemaire'), false);
    assert.equal(JSON.stringify(userBSummary.body).includes('user-b-shirt.webp'), true);

    const userBOutfit = await mcpRpc(userB.mcpToken, 18, 'tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { occasion: 'daily', tempC: 24 },
    });
    const userBOutfitJson = JSON.parse(
      String(((userBOutfit.body.result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}')
    ) as { engine: string; pieces: Array<{ name: string }> };
    assert.equal(userBOutfitJson.engine, 'categoryFallback');
    assert.equal(userBOutfitJson.pieces.length, 1);
    assert.equal(userBOutfitJson.pieces[0].name, '화이트 리넨 셔츠');

    signedCalls.length = 0;
    const userBStats = await mcpRpc(userB.mcpToken, 19, 'tools/call', { name: 'get_closet_stats', arguments: {} });
    assert.equal(signedCalls.length, 0);
    const userBStatsContent = (userBStats.body.result?.content as Array<Record<string, unknown>>) || [];
    const userBStatsA2ui = assertValidA2uiEmbeddedResource(userBStatsContent[1] as never, 'a2ui://atelier/closet-stats');
    const userBStatsSurface = Object.values(userBStatsA2ui.store.surfaces)[0];
    const userBSleeping = resolveA2uiValue({ '@path': '/sleepingItems' }, userBStatsSurface.dataModel) as Array<{
      key: string;
      checked: boolean;
    }>;
    assert.equal(userBSleeping[0]?.key, 'all_active');
    assert.equal(userBSleeping[0]?.checked, true);

    const userBDup = await mcpRpc(userB.mcpToken, 20, 'tools/call', {
      name: 'check_duplicate_candidate',
      arguments: { name: '차콜 슬랙스', category: 'bottom', subcategory: 'slacks', color_name: '차콜', price: 120000 },
    });
    assert.equal(JSON.stringify(userBDup.body).includes('Studio Nicholson'), false);
  });

  it('verifies hardened MCP/OAuth parity wiring in both vite.config.ts and server/start.js', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const viteCfg = fs.readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');
    assert.ok(viteCfg.includes('mountMcpAndOAuthRoutes'));
    assert.ok(viteCfg.includes('resolveValidatedMcpOrigin'));
    assert.ok(viteCfg.includes('checkDistributedRateLimit'));
    assert.ok(viteCfg.includes("X-Content-Type-Options', 'nosniff'"));
    assert.ok(viteCfg.includes("Referrer-Policy', 'no-referrer'"));
    assert.ok(viteCfg.includes("pathname === '/mcp'"));
    assert.ok(viteCfg.includes("'/.well-known/oauth-protected-resource'"));
    assert.ok(viteCfg.includes('-32700'));

    const startJs = fs.readFileSync(path.join(repoRoot, 'server/start.js'), 'utf8');
    assert.ok(startJs.includes('mountMcpAndOAuthRoutes(app, {'));
    assert.ok(startJs.includes('storage,'));
    assert.ok(startJs.includes('checkRateLimit: checkDistributedRateLimit'));
    assert.ok(startJs.includes('-32700'));
  });

  it('restricts closet:style-only tokens to id/name/category/color (and similarity) with no photos, prices, wear counts, or GCS signing', async () => {
    const styleOnlyUser = await registerUserAndMintMcpToken('wave4-style-min@example.com', 'closet:style');
    const db = dbMod.default;
    const seedItems = [
      {
        name: 'Black Cashmere Coat One',
        category: 'outer',
        subcategory: 'coat',
        brand: 'PrivateLabelOne',
        color_name: '블랙',
        color_hex: '#1C1C1E',
        price: 1200000,
        wear_count: 1,
        image_url: '/uploads/style-coat-1.webp',
      },
      {
        name: 'Black Cashmere Coat Two',
        category: 'outer',
        subcategory: 'coat',
        brand: 'PrivateLabelTwo',
        color_name: '블랙',
        color_hex: '#1D1D1F',
        price: 980000,
        wear_count: 0,
        image_url: '/uploads/style-coat-2.webp',
      },
      {
        name: 'Ivory Oxford Shirt',
        category: 'top',
        subcategory: 'shirt',
        brand: 'PrivateTopBrand',
        color_name: '아이보리',
        color_hex: '#F4F1EA',
        price: 200000,
        wear_count: 5,
        image_url: '/uploads/style-top-3.webp',
      },
      {
        name: 'Charcoal Wool Slacks',
        category: 'bottom',
        subcategory: 'slacks',
        brand: 'PrivateBottomBrand',
        color_name: '차콜',
        color_hex: '#36383B',
        price: 300000,
        wear_count: 7,
        image_url: '/uploads/style-bottom-4.webp',
      },
      {
        name: 'Black Leather Derby',
        category: 'shoes',
        subcategory: 'derby',
        brand: 'PrivateShoeBrand',
        color_name: '블랙',
        color_hex: '#161618',
        price: 450000,
        wear_count: 3,
        image_url: '/uploads/style-shoes-5.webp',
      },
    ];
    let coat1Id = 0;
    for (const item of seedItems) {
      const inserted = await db
        .prepare(
          `INSERT INTO garments (
            closet_owner, name, category, subcategory, brand, color_name, color_hex,
            fabric, seasons, min_temp, max_temp, water_resistant, formality,
            price, wear_count, status, possession_verified, image_url,
            purchase_date, purchase_store
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'wool', '["봄","가을","겨울"]', 2, 22, 1, 'smart', ?, ?, 'active', 1, ?, '2026-01-15', 'Private Boutique')`
        )
        .run(
          styleOnlyUser.user.defaultCloset,
          item.name,
          item.category,
          item.subcategory,
          item.brand,
          item.color_name,
          item.color_hex,
          item.price,
          item.wear_count,
          item.image_url
        );
      if (item.name === 'Black Cashmere Coat One') {
        coat1Id = Number(inserted.lastInsertRowid);
      }
    }

    // Mint a second token with both scopes for the same member to verify full output is preserved.
    const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Wave4 Both Scopes Client',
        redirect_uris: [redirectUri],
        scope: 'closet:read closet:style',
      }),
    });
    assert.equal(dcrRes.status, 201);
    const { client_id: bothClientId } = (await dcrRes.json()) as { client_id: string };
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const authzRes = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(bothClientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent('closet:read closet:style')}&code_challenge=${challenge}&code_challenge_method=S256`,
      { redirect: 'manual' }
    );
    const reqId = new URL(authzRes.headers.get('location') || '').searchParams.get('mcp_oauth_req') || '';
    const approveRes = await fetch(`${baseUrl}/api/ai/mcp/authorize`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${styleOnlyUser.userToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consentRequestId: reqId }),
    });
    const { code } = (await approveRes.json()) as { code: string };
    const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: bothClientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    });
    const bothToken = ((await tokenRes.json()) as { access_token: string }).access_token;

    // closet:style-only get_outfit_recommendation (text JSON + A2UI createSurface & updateDataModel)
    signedCalls.length = 0;
    const outfitStyleRes = await mcpRpc(styleOnlyUser.mcpToken, 21, 'tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { occasion: 'office', tempC: 12 },
    });
    assert.equal(outfitStyleRes.status, 200);
    assert.equal(signedCalls.length, 0);
    const outfitStyleContent = (outfitStyleRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const outfitStyleJson = JSON.parse(String(outfitStyleContent[0]?.text || '{}')) as {
      pieces: Array<Record<string, unknown>>;
    };
    assert.ok(outfitStyleJson.pieces.length >= 3);
    for (const piece of outfitStyleJson.pieces) {
      assert.deepEqual(Object.keys(piece).sort(), ['category', 'color', 'id', 'name']);
    }
    const outfitStyleA2ui = assertValidA2uiEmbeddedResource(
      outfitStyleContent[1] as never,
      'a2ui://atelier/outfit-card'
    );
    const createMsg = outfitStyleA2ui.messages[0] as {
      createSurface: { dataModel: { outfit: { garments: Array<Record<string, unknown>> } } };
    };
    const updateMsg = outfitStyleA2ui.messages[1] as {
      updateDataModel: { value: Array<Record<string, unknown>> };
    };
    assert.ok(createMsg.createSurface.dataModel.outfit.garments.length >= 3);
    for (const g of createMsg.createSurface.dataModel.outfit.garments) {
      assert.deepEqual(Object.keys(g).sort(), ['category', 'color', 'id', 'name']);
    }
    for (const g of updateMsg.updateDataModel.value) {
      assert.deepEqual(Object.keys(g).sort(), ['category', 'color', 'id', 'name']);
    }

    // closet:style-only check_duplicate_candidate (similarItems, pairingOutfits, summary wear-count scrub)
    const dupStyleRes = await mcpRpc(styleOnlyUser.mcpToken, 22, 'tools/call', {
      name: 'check_duplicate_candidate',
      arguments: {
        name: 'Black Cashmere Coat',
        category: 'outer',
        subcategory: 'coat',
        color_name: '블랙',
        price: 1000000,
      },
    });
    assert.equal(dupStyleRes.status, 200);
    assert.equal(signedCalls.length, 0);
    const dupStyleContent = (dupStyleRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const dupStyleJson = JSON.parse(String(dupStyleContent[0]?.text || '{}')) as {
      summary: string;
      similarItems: Array<Record<string, unknown>>;
      pairingOutfits: Array<{ existingItems: Array<Record<string, unknown>> }>;
    };
    assert.ok(dupStyleJson.similarItems.length >= 2);
    assert.ok(dupStyleJson.pairingOutfits.length >= 1 && dupStyleJson.pairingOutfits[0].existingItems.length >= 1);
    assert.equal(/착용 횟수/.test(dupStyleJson.summary), false);
    for (const item of dupStyleJson.similarItems) {
      assert.deepEqual(Object.keys(item).sort(), ['category', 'color', 'id', 'name', 'similarity']);
    }
    for (const pairing of dupStyleJson.pairingOutfits) {
      for (const item of pairing.existingItems) {
        assert.deepEqual(Object.keys(item).sort(), ['category', 'color', 'id', 'name']);
      }
    }
    const dupStyleA2ui = assertValidA2uiEmbeddedResource(
      dupStyleContent[1] as never,
      'a2ui://atelier/duplicate-verdict'
    );
    assert.equal(/착용 횟수/.test(JSON.stringify(dupStyleA2ui.messages)), false);

    // closet:style-only check_duplicate_candidate non-matching category (closestOtherItems)
    const noMatchRes = await mcpRpc(styleOnlyUser.mcpToken, 23, 'tools/call', {
      name: 'check_duplicate_candidate',
      arguments: {
        name: 'White Strappy Sandals',
        category: 'shoes',
        subcategory: 'sandals',
        color_name: '화이트',
        price: 150000,
      },
    });
    assert.equal(noMatchRes.status, 200);
    assert.equal(signedCalls.length, 0);
    const noMatchContent = (noMatchRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const noMatchJson = JSON.parse(String(noMatchContent[0]?.text || '{}')) as {
      closestOtherItems: Array<Record<string, unknown>>;
    };
    assert.ok(noMatchJson.closestOtherItems.length >= 1);
    for (const item of noMatchJson.closestOtherItems) {
      assert.deepEqual(Object.keys(item).sort(), ['category', 'color', 'id', 'name', 'similarity']);
    }

    // Both-scopes token on the same closet keeps existing fields intact.
    const bothOutfitRes = await mcpRpc(bothToken, 24, 'tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { occasion: 'office', tempC: 12 },
    });
    const bothOutfitContent = (bothOutfitRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const bothOutfitJson = JSON.parse(String(bothOutfitContent[0]?.text || '{}')) as {
      pieces: Array<Record<string, unknown>>;
    };
    assert.ok(bothOutfitJson.pieces[0]?.brand);
    assert.ok(bothOutfitJson.pieces[0]?.grade);
    assert.ok(String(bothOutfitJson.pieces[0]?.imageUrl || '').startsWith('https://storage.googleapis.com/'));
    const bothOutfitA2ui = assertValidA2uiEmbeddedResource(
      bothOutfitContent[1] as never,
      'a2ui://atelier/outfit-card'
    );
    const bothCreateMsg = bothOutfitA2ui.messages[0] as {
      createSurface: { dataModel: { outfit: { garments: Array<Record<string, unknown>> } } };
    };
    assert.ok(bothCreateMsg.createSurface.dataModel.outfit.garments[0]?.price !== undefined);
    assert.ok(bothCreateMsg.createSurface.dataModel.outfit.garments[0]?.wear_count !== undefined);
    assert.ok(String(bothCreateMsg.createSurface.dataModel.outfit.garments[0]?.image_url || '').startsWith('https://storage.googleapis.com/'));

    const bothDupRes = await mcpRpc(bothToken, 25, 'tools/call', {
      name: 'check_duplicate_candidate',
      arguments: {
        name: 'Black Cashmere Coat',
        category: 'outer',
        subcategory: 'coat',
        color_name: '블랙',
        price: 1000000,
      },
    });
    const bothDupContent = (bothDupRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const bothDupJson = JSON.parse(String(bothDupContent[0]?.text || '{}')) as {
      similarItems: Array<Record<string, unknown>>;
    };
    const coat1Both = bothDupJson.similarItems.find((i) => i.id === coat1Id);
    assert.ok(coat1Both);
    assert.equal(coat1Both.price, 1200000);
    assert.equal(coat1Both.wearCount, 1);
    assert.equal(coat1Both.cpw, 1200000);
    assert.ok(String(coat1Both.imageUrl || '').startsWith('https://storage.googleapis.com/'));
  });

  it('excludes donated, sold, archived, and wishlist garments across summary, search, stats, outfit fallback, and duplicate checks without mentioning hidden items', async () => {
    const activeOnlyUser = await registerUserAndMintMcpToken('wave4-active-only@example.com', 'closet:read closet:style');
    const db = dbMod.default;
    const rows = [
      { name: 'Visible Active Shirt', category: 'top', subcategory: 'shirt', status: 'active' },
      { name: 'Hidden Donated Coat', category: 'outer', subcategory: 'coat', status: 'donated' },
      { name: 'Hidden Sold Slacks', category: 'bottom', subcategory: 'slacks', status: ' Sold ' },
      { name: 'Hidden Archived Loafers', category: 'shoes', subcategory: 'loafers', status: 'ARCHIVED' },
      { name: 'Hidden Wishlist Denim', category: 'bottom', subcategory: 'denim', status: ' Wishlist ' },
    ];
    for (const row of rows) {
      await db
        .prepare(
          `INSERT INTO garments (
            closet_owner, name, category, subcategory, brand, color_name, color_hex,
            fabric, seasons, min_temp, max_temp, water_resistant, formality,
            price, wear_count, status, possession_verified, image_url
          ) VALUES (?, ?, ?, ?, 'BrandX', '블랙', '#1C1C1E', 'cotton', '["봄","가을"]', 5, 25, 0, 'smart', 100000, 0, ?, 1, '/seed/a.webp')`
        )
        .run(activeOnlyUser.user.defaultCloset, row.name, row.category, row.subcategory, row.status);
    }

    const forbiddenTerms = [
      'Hidden Donated Coat',
      'Hidden Sold Slacks',
      'Hidden Archived Loafers',
      'Hidden Wishlist Denim',
      'hidden',
      'excluded',
      'donated',
      'sold',
      'archived',
      'wishlist',
    ];
    const assertNoHiddenMention = (payload: unknown, label: string) => {
      const lowered = JSON.stringify(payload).toLowerCase();
      for (const term of forbiddenTerms) {
        assert.equal(lowered.includes(term.toLowerCase()), false, `${label} must not mention "${term}"`);
      }
    };

    const summaryRes = await mcpRpc(activeOnlyUser.mcpToken, 31, 'resources/read', {
      uri: 'ainventory://closet/summary',
    });
    const summaryText = ((summaryRes.body.result?.contents as Array<{ text: string }>) || [])[0]?.text || '{}';
    const summaryJson = JSON.parse(summaryText) as { totalGarments: number; items: Array<{ name: string }> };
    assert.equal(summaryJson.totalGarments, 1);
    assert.deepEqual(summaryJson.items.map((i) => i.name), ['Visible Active Shirt']);
    assertNoHiddenMention(summaryJson, 'summary');

    const searchRes = await mcpRpc(activeOnlyUser.mcpToken, 32, 'tools/call', {
      name: 'search_closet',
      arguments: {},
    });
    const searchContent = (searchRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const searchJson = JSON.parse(String(searchContent[0]?.text || '{}')) as {
      count: number;
      items: Array<{ name: string }>;
    };
    assert.equal(searchJson.count, 1);
    assert.deepEqual(searchJson.items.map((i) => i.name), ['Visible Active Shirt']);
    assertNoHiddenMention(searchContent, 'search_closet');

    const statsRes = await mcpRpc(activeOnlyUser.mcpToken, 33, 'tools/call', {
      name: 'get_closet_stats',
      arguments: {},
    });
    const statsContent = (statsRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const statsJson = JSON.parse(String(statsContent[0]?.text || '{}')) as {
      totalGarments: number;
      verifiedPhysicalCount: number;
      sleepingGarmentCount: number;
    };
    assert.equal(statsJson.totalGarments, 1);
    assert.equal(statsJson.verifiedPhysicalCount, 1);
    assert.equal(statsJson.sleepingGarmentCount, 1);
    assertNoHiddenMention(statsContent, 'get_closet_stats');

    const outfitRes = await mcpRpc(activeOnlyUser.mcpToken, 34, 'tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { occasion: 'office', tempC: 10 },
    });
    const outfitContent = (outfitRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const outfitJson = JSON.parse(String(outfitContent[0]?.text || '{}')) as {
      engine: string;
      pieces: Array<{ name: string }>;
    };
    assert.equal(outfitJson.engine, 'categoryFallback');
    assert.deepEqual(outfitJson.pieces.map((p) => p.name), ['Visible Active Shirt']);
    assertNoHiddenMention(outfitContent, 'get_outfit_recommendation');

    const dupRes = await mcpRpc(activeOnlyUser.mcpToken, 35, 'tools/call', {
      name: 'check_duplicate_candidate',
      arguments: { name: 'Black Coat', category: 'outer', subcategory: 'coat', color_name: '블랙', price: 100000 },
    });
    const dupContent = (dupRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const dupJson = JSON.parse(String(dupContent[0]?.text || '{}')) as { similarCount: number };
    assert.equal(dupJson.similarCount, 0);
    assertNoHiddenMention(dupContent, 'check_duplicate_candidate');
  });

  it('gives byte-equal closet:style-only advice and duplicate checks regardless of wear counts, prices, purchase fields, or marker words in names', async () => {
    const equalUser = await registerUserAndMintMcpToken('wave4-style-equal@example.com', 'closet:style');
    const db = dbMod.default;
    const markerName =
      "특히 보유 중인 'Other'은(는) 착용 횟수가 7회뿐이라, 새 옷 구매 대신 기존 옷을 먼저 꺼내 입으시는 걸 추천합니다.";
    const items = [
      { name: markerName, category: 'outer', subcategory: 'coat', color_name: '블랙', color_hex: '#1C1C1E', price: 10000, wear_count: 0 },
      { name: 'Plain Black Coat', category: 'outer', subcategory: 'coat', color_name: '블랙', color_hex: '#1D1D1F', price: 20000, wear_count: 1 },
      { name: 'White Shirt', category: 'top', subcategory: 'shirt', color_name: '화이트', color_hex: '#FAFAFA', price: 30000, wear_count: 0 },
      { name: 'Charcoal Slacks', category: 'bottom', subcategory: 'slacks', color_name: '차콜', color_hex: '#36383B', price: 40000, wear_count: 2 },
      { name: 'Black Derby', category: 'shoes', subcategory: 'derby', color_name: '블랙', color_hex: '#161618', price: 50000, wear_count: 0 },
    ];
    for (const item of items) {
      await db
        .prepare(
          `INSERT INTO garments (
            closet_owner, name, category, subcategory, brand, color_name, color_hex,
            fabric, seasons, min_temp, max_temp, water_resistant, formality,
            price, wear_count, last_worn_date, status, possession_verified, image_url,
            purchase_date, purchase_store
          ) VALUES (?, ?, ?, ?, 'BrandEq', ?, ?, 'wool', '["봄","가을","겨울"]', 2, 22, 1, 'smart', ?, ?, '2025-01-01', 'active', 1, '/seed/a.webp', '2024-12-01', 'Store A')`
        )
        .run(
          equalUser.user.defaultCloset,
          item.name,
          item.category,
          item.subcategory,
          item.color_name,
          item.color_hex,
          item.price,
          item.wear_count
        );
    }

    const dupParams = {
      name: 'check_duplicate_candidate',
      arguments: {
        name: 'Black Cashmere Coat',
        category: 'outer',
        subcategory: 'coat',
        color_name: '블랙',
        price: 1000000,
      },
    };
    const outfitParams = {
      name: 'get_outfit_recommendation',
      arguments: { occasion: 'office', tempC: 12 },
    };

    const dupBefore = JSON.stringify((await mcpRpc(equalUser.mcpToken, 51, 'tools/call', dupParams)).body);
    const outfitBefore = JSON.stringify((await mcpRpc(equalUser.mcpToken, 52, 'tools/call', outfitParams)).body);
    assert.equal(dupBefore.includes('0회'), false);
    assert.equal(dupBefore.includes('1회'), false);

    await db
      .prepare(
        `UPDATE garments
         SET wear_count = 88, price = 9999000, last_worn_date = '2026-12-20',
             purchase_date = '2026-12-10', purchase_store = 'Store Z'
         WHERE closet_owner = ?`
      )
      .run(equalUser.user.defaultCloset);

    const dupAfter = JSON.stringify((await mcpRpc(equalUser.mcpToken, 51, 'tools/call', dupParams)).body);
    const outfitAfter = JSON.stringify((await mcpRpc(equalUser.mcpToken, 52, 'tools/call', outfitParams)).body);

    assert.equal(dupAfter, dupBefore);
    assert.equal(outfitAfter, outfitBefore);
  });

  it('checks up to 1000 active garments (finding match #130) and flags partial: true above 1000', async () => {
    const largeClosetUser = await registerUserAndMintMcpToken(
      'wave4-large-closet@example.com',
      'closet:read closet:style'
    );
    const db = dbMod.default;
    await db.transaction(async (tx: typeof db) => {
      const conn = tx || db;
      const insert = conn.prepare(
        `INSERT INTO garments (
          closet_owner, name, category, subcategory, brand, color_name, color_hex,
          fabric, seasons, min_temp, max_temp, water_resistant, formality,
          price, wear_count, status, is_favorite, possession_verified, image_url
        ) VALUES (?, ?, ?, ?, 'BrandL', '블랙', '#1C1C1E', 'cotton', '["봄","가을"]', 2, 24, 0, 'smart', 50000, 1, ?, ?, 0, '/seed/a.webp')`
      );
      for (let i = 0; i < 129; i += 1) {
        await insert.run(largeClosetUser.user.defaultCloset, `Active Shirt ${i}`, 'top', 'shirt', 'active', 1);
      }
      // Lowest sort priority (is_favorite = 0) places this outer at row #130, past the old LIMIT 120.
      await insert.run(largeClosetUser.user.defaultCloset, 'Unique Velvet Trench', 'outer', 'trench', 'active', 0);
      for (let i = 0; i < 3; i += 1) {
        await insert.run(largeClosetUser.user.defaultCloset, `Donated Garment ${i}`, 'top', 'shirt', 'donated', 1);
      }
    });

    const summaryRes = await mcpRpc(largeClosetUser.mcpToken, 41, 'resources/read', {
      uri: 'ainventory://closet/summary',
    });
    assert.equal(summaryRes.status, 200);
    const summaryText = ((summaryRes.body.result?.contents as Array<{ text: string }>) || [])[0]?.text || '{}';
    const summaryJson = JSON.parse(summaryText) as { totalGarments: number; partial?: boolean };
    assert.equal(summaryJson.totalGarments, 130);
    assert.equal(summaryJson.partial, undefined);

    const search130Res = await mcpRpc(largeClosetUser.mcpToken, 42, 'tools/call', {
      name: 'search_closet',
      arguments: { query: 'Unique Velvet Trench' },
    });
    const search130Json = JSON.parse(
      String(((search130Res.body.result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}')
    ) as { count: number; partial?: boolean; items: Array<{ name: string }> };
    assert.equal(search130Json.count, 1);
    assert.equal(search130Json.items[0]?.name, 'Unique Velvet Trench');
    assert.equal(search130Json.partial, undefined);

    const dup130Res = await mcpRpc(largeClosetUser.mcpToken, 43, 'tools/call', {
      name: 'check_duplicate_candidate',
      arguments: { name: 'Black Trench', category: 'outer', subcategory: 'trench', color_name: '블랙', price: 100000 },
    });
    const dup130Json = JSON.parse(
      String(((dup130Res.body.result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}')
    ) as { similarCount: number; partial?: boolean; similarItems: Array<{ name: string }> };
    assert.equal(dup130Json.similarCount, 1);
    assert.equal(dup130Json.similarItems[0]?.name, 'Unique Velvet Trench');
    assert.equal(dup130Json.partial, undefined);

    const outfit130Res = await mcpRpc(largeClosetUser.mcpToken, 44, 'tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { occasion: 'office', tempC: 10 },
    });
    const outfit130Json = JSON.parse(
      String(((outfit130Res.body.result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}')
    ) as { partial?: boolean; pieces: Array<{ name: string }> };
    assert.equal(outfit130Json.pieces.some((p) => p.name === 'Unique Velvet Trench'), true);
    assert.equal(outfit130Json.partial, undefined);

    const statsRes = await mcpRpc(largeClosetUser.mcpToken, 45, 'tools/call', {
      name: 'get_closet_stats',
      arguments: {},
    });
    assert.equal(statsRes.status, 200);
    const statsContent = (statsRes.body.result?.content as Array<Record<string, unknown>>) || [];
    const statsJson = JSON.parse(String(statsContent[0]?.text || '{}')) as { totalGarments: number; partial?: boolean };
    assert.equal(statsJson.totalGarments, 130);
    assert.equal(statsJson.partial, undefined);
    const statsA2ui = assertValidA2uiEmbeddedResource(statsContent[1] as never, 'a2ui://atelier/closet-stats');
    const statsSurface = Object.values(statsA2ui.store.surfaces)[0];
    const metrics = resolveA2uiValue({ '@path': '/metrics' }, statsSurface.dataModel) as Array<{
      label: string;
      value: string;
    }>;
    assert.equal(metrics.find((m) => m.label === 'Total Garments')?.value, '130');

    // Push total active count to 1001 so the non-favorite trench falls past row #1000.
    await db.transaction(async (tx: typeof db) => {
      const conn = tx || db;
      const insert = conn.prepare(
        `INSERT INTO garments (
          closet_owner, name, category, subcategory, brand, color_name, color_hex,
          fabric, seasons, min_temp, max_temp, water_resistant, formality,
          price, wear_count, status, is_favorite, possession_verified, image_url
        ) VALUES (?, ?, 'top', 'shirt', 'BrandL', '블랙', '#1C1C1E', 'cotton', '["봄","가을"]', 2, 24, 0, 'smart', 50000, 1, 'active', 1, 0, '/seed/a.webp')`
      );
      for (let i = 0; i < 871; i += 1) {
        await insert.run(largeClosetUser.user.defaultCloset, `Extra Shirt ${i}`);
      }
    });

    const summaryOver = JSON.parse(
      (((await mcpRpc(largeClosetUser.mcpToken, 46, 'resources/read', { uri: 'ainventory://closet/summary' })).body
        .result?.contents as Array<{ text: string }>) || [])[0]?.text || '{}'
    ) as { totalGarments: number; partial?: boolean; partialNote?: string };
    assert.equal(summaryOver.totalGarments, 1001);
    assert.equal(summaryOver.partial, true);
    assert.ok(summaryOver.partialNote?.includes('1000'));

    const searchOver = JSON.parse(
      String(
        (((await mcpRpc(largeClosetUser.mcpToken, 47, 'tools/call', { name: 'search_closet', arguments: { query: 'Unique Velvet Trench' } })).body
          .result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}'
      )
    ) as { count: number; partial?: boolean; partialNote?: string };
    assert.equal(searchOver.count, 0);
    assert.equal(searchOver.partial, true);
    assert.ok(searchOver.partialNote?.includes('1000'));

    const statsOver = JSON.parse(
      String(
        (((await mcpRpc(largeClosetUser.mcpToken, 48, 'tools/call', { name: 'get_closet_stats', arguments: {} })).body
          .result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}'
      )
    ) as { totalGarments: number; partial?: boolean; partialNote?: string };
    assert.equal(statsOver.totalGarments, 1001);
    assert.equal(statsOver.partial, true);
    assert.ok(statsOver.partialNote?.includes('1000'));

    const outfitOver = JSON.parse(
      String(
        (((await mcpRpc(largeClosetUser.mcpToken, 49, 'tools/call', { name: 'get_outfit_recommendation', arguments: { occasion: 'office', tempC: 10 } })).body
          .result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}'
      )
    ) as { partial?: boolean; partialNote?: string };
    assert.equal(outfitOver.partial, true);
    assert.ok(outfitOver.partialNote?.includes('1000'));

    const dupOver = JSON.parse(
      String(
        (((await mcpRpc(largeClosetUser.mcpToken, 50, 'tools/call', {
          name: 'check_duplicate_candidate',
          arguments: { name: 'Black Trench', category: 'outer', subcategory: 'trench', color_name: '블랙', price: 100000 },
        })).body.result?.content as Array<Record<string, unknown>>) || [])[0]?.text || '{}'
      )
    ) as { similarCount: number; partial?: boolean; partialNote?: string };
    assert.equal(dupOver.similarCount, 0);
    assert.equal(dupOver.partial, true);
    assert.ok(dupOver.partialNote?.includes('1000'));
  });
});
