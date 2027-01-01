import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { buildCertifiedSnapshot } from '../../src/shared/authenticityEditStatus.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-auth-edit-api-test-'));
const isolatedDbPath = path.join(tmpDir, 'auth-edit.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.POSSESSION_PROOF_SECRET = ['auth', 'edit', 'api', 'test', 'secret'].join('-');
process.env.KR_AUTH_PARTNER_ENABLED = '1';
const KR_WEBHOOK_SECRET = ['auth', 'edit', 'kr', 'webhook', 'secret'].join('-');
process.env.KR_AUTH_PARTNER_WEBHOOK_SECRET = KR_WEBHOOK_SECRET;
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [
  { default: express },
  { createApiRouter },
  { mountMcpAndOAuthRoutes },
  dbMod,
  antiSpoofMod,
  authenticityServiceMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/mcpRemoteServer.js'),
  import('../../server/db.js'),
  import('../../server/possessionAntiSpoofService.js'),
  import('../../server/authenticity/authenticityService.js'),
]);

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

interface GarmentApiDto {
  id: number;
  brand: string;
  price: number;
  image_url: string;
  original_front_url?: string | null;
  notes?: string;
  size?: string;
  authenticity_status?: string;
  authenticity_edited?: boolean;
  authenticity_edited_at?: string | null;
  authenticity_certified_json?: unknown;
}

describe('API & MCP post-certification edit disclosure', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let pngDataUrlA = '';
  let pngDataUrlB = '';
  let registeredUsers = 0;
  const db = dbMod.default;

  async function registerUser(email: string, displayName: string): Promise<TestUser> {
    registeredUsers += 1;
    const headers = {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `198.51.100.${registeredUsers}`,
    };
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.code || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers,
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
    const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${body.token}` },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(consentRes.status, 200);
    await db.prepare("UPDATE users SET subscription_tier = 'premium' WHERE id = ?").run(body.user.id);
    return {
      id: body.user.id,
      token: body.token,
      email: body.user.email,
      defaultCloset: body.user.defaultCloset,
    };
  }

  async function mintMcpToken(userToken: string, scope: string): Promise<string> {
    const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Auth Edit Test Client',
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
      headers: { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' },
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
    return tokenBody.access_token;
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
    assert.equal(res.status, 200);
    return (await res.json()) as { result?: Record<string, unknown> };
  }

  async function createGarmentViaApi(
    user: TestUser,
    overrides: Record<string, unknown> = {}
  ): Promise<GarmentApiDto> {
    const res = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Wool Trench Coat',
        category: 'outer',
        subcategory: 'coat',
        brand: 'Burberry',
        color_name: '베이지',
        color_hex: '#C8B090',
        fabric: '울',
        seasons: ['가을', '겨울'],
        price: 1800000,
        image_data: pngDataUrlA,
        ...overrides,
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { garment: GarmentApiDto };
    return body.garment;
  }

  async function patchGarment(
    user: TestUser,
    garmentId: number,
    payload: Record<string, unknown>
  ): Promise<GarmentApiDto> {
    const res = await fetch(`${baseUrl}/api/garments/${garmentId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { garment: GarmentApiDto };
    assert.equal(Object.hasOwn(body.garment, 'authenticity_certified_json'), false);
    return body.garment;
  }

  async function listGarments(user: TestUser): Promise<GarmentApiDto[]> {
    const res = await fetch(`${baseUrl}/api/garments`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { garments?: GarmentApiDto[]; items?: GarmentApiDto[] };
    const list = body.garments || body.items || [];
    for (const item of list) {
      assert.equal(Object.hasOwn(item, 'authenticity_certified_json'), false);
    }
    return list;
  }

  async function mintFreshLiveProof(user: TestUser, garmentId: number, angleKey: string, suffix = '') {
    const chRes = await fetch(`${baseUrl}/api/capture-proof/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ purpose: 'authenticity_check', garmentId }),
    });
    assert.equal(chRes.status, 201);
    const ch = (await chRes.json()) as { challengeId: string };
    const tag = suffix ? `${angleKey}-${suffix}` : angleKey;
    const frameA =
      'data:image/jpeg;base64,' +
      Buffer.concat([JPEG_MAGIC, Buffer.from(`AUTH-EDIT-A-${tag}-` + 'A'.repeat(240))]).toString('base64');
    const frameB =
      'data:image/jpeg;base64,' +
      Buffer.concat([JPEG_MAGIC, Buffer.from(`AUTH-EDIT-B-${tag}-` + 'B'.repeat(240))]).toString('base64');
    const verRes = await fetch(`${baseUrl}/api/capture-proof/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: ch.challengeId,
        frameADataUrl: frameA,
        frameBDataUrl: frameB,
        cameraMeta: { deviceLabel: 'Rear Camera', liveStream: true },
      }),
    });
    assert.equal(verRes.status, 200);
    const ver = (await verRes.json()) as { captureProofToken: string };
    return {
      angleKey,
      imageDataUrl: frameA,
      possessionProofToken: ver.captureProofToken,
    };
  }

  async function submitAndCertify(user: TestUser, garmentId: number, suffix = '') {
    const capturedAngles = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, suffix)
      )
    );
    const subRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles,
      }),
    });
    assert.equal(subRes.status, 201);
    const subBody = (await subRes.json()) as { submission: { id: number } };

    // Immediately after submission ('pending'), baseline snapshot must exist and edited_at must be NULL
    const pendingRow = await db
      .prepare('SELECT authenticity_status, authenticity_certified_json, authenticity_edited_at FROM garments WHERE id = ?')
      .get(garmentId);
    assert.equal(pendingRow.authenticity_status, 'pending');
    assert.ok(pendingRow.authenticity_certified_json);
    assert.equal(pendingRow.authenticity_edited_at, null);

    const simRes = await fetch(
      `${baseUrl}/api/authenticity/submissions/${subBody.submission.id}/simulate-verdict`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: 'authentic', confidence: 99 }),
      }
    );
    assert.equal(simRes.status, 200);
    return (await simRes.json()) as {
      authenticityEdited?: boolean;
      authenticityEditedAt?: string | null;
      submission: { id: number; status: string };
    };
  }

  before(async () => {
    const pngA = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 210, g: 30, b: 60, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const pngB = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 25, g: 75, b: 190, alpha: 1 } },
    })
      .png()
      .toBuffer();
    pngDataUrlA = `data:image/png;base64,${pngA.toString('base64')}`;
    pngDataUrlB = `data:image/png;base64,${pngB.toString('base64')}`;

    await dbMod.initDb();
    const app = express();
    app.set('trust proxy', true);
    app.use(
      '/api',
      createApiRouter({
        antiSpoofChecker: async (input: {
          divergence?: number;
          motionDelta?: number | null;
          motionTelemetry?: Record<string, unknown> | null;
          expectedMotionCode?: string;
        }) =>
          antiSpoofMod.evaluateLiveMotionHeuristics({
            divergence: input.divergence,
            motionDelta: input.motionDelta,
            motionTelemetry: input.motionTelemetry,
            expectedMotionCode: input.expectedMotionCode,
          }),
      })
    );
    app.use(['/mcp', '/oauth'], express.json({ limit: '512kb' }));
    app.use(['/mcp', '/oauth'], express.urlencoded({ extended: false, limit: '128kb' }));
    mountMcpAndOAuthRoutes(app, { db });

    const startedServer = app.listen(0, '127.0.0.1');
    server = startedServer;
    await new Promise<void>((resolve) => {
      startedServer.once('listening', () => resolve());
    });
    const addr = startedServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    const activeServer = server;
    if (activeServer) {
      await new Promise<void>((resolve) => activeServer.close(() => resolve()));
    }
    try {
      await dbMod.closeAndFlushDatabase();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('tracks baseline, individual edits (brand, price, image), reverts, unrelated edits, and direct write attempts', async () => {
    const user = await registerUser('auth-edit-flow@example.com', 'Flow Member');
    const created = await createGarmentViaApi(user);
    const certRes = await submitAndCertify(user, created.id, 'flow');
    assert.equal(certRes.submission.status, 'authentic');
    assert.equal(certRes.authenticityEdited, false);
    assert.equal(certRes.authenticityEditedAt, null);

    // 1. Unrelated edit keeps edited false and timestamp null
    const afterNote = await patchGarment(user, created.id, { notes: 'Winter favorite', size: 'M' });
    assert.equal(afterNote.authenticity_edited, false);
    assert.equal(afterNote.authenticity_edited_at, null);

    // 2. Brand edit sets edited=true & timestamp; case/whitespace-only change reverts it
    const brandEdited = await patchGarment(user, created.id, { brand: 'Other Brand' });
    assert.equal(brandEdited.authenticity_edited, true);
    assert.ok(brandEdited.authenticity_edited_at);

    // Unrelated edit while already edited preserves existing edited_at
    const afterSecondNote = await patchGarment(user, created.id, { care_tip: 'Dry clean only' });
    assert.equal(afterSecondNote.authenticity_edited, true);
    assert.equal(afterSecondNote.authenticity_edited_at, brandEdited.authenticity_edited_at);

    const brandReverted = await patchGarment(user, created.id, { brand: '  burberry  ' });
    assert.equal(brandReverted.authenticity_edited, false);
    assert.equal(brandReverted.authenticity_edited_at, null);

    // 3. Price edit sets edited=true; reverting clears it
    const priceEdited = await patchGarment(user, created.id, { price: 2100000 });
    assert.equal(priceEdited.authenticity_edited, true);
    assert.ok(priceEdited.authenticity_edited_at);

    const priceReverted = await patchGarment(user, created.id, { price: 1800000 });
    assert.equal(priceReverted.authenticity_edited, false);
    assert.equal(priceReverted.authenticity_edited_at, null);

    // 4. Re-uploading identical image bytes keeps edited=false
    const samePhoto = await patchGarment(user, created.id, { image_data: pngDataUrlA });
    assert.equal(samePhoto.authenticity_edited, false);
    assert.equal(samePhoto.authenticity_edited_at, null);

    // 5. Uploading different image bytes sets edited=true; re-uploading original bytes restores original_front_url and clears edited
    const photoEdited = await patchGarment(user, created.id, { image_data: pngDataUrlB });
    assert.equal(photoEdited.authenticity_edited, true);
    assert.ok(photoEdited.authenticity_edited_at);

    const photoReverted = await patchGarment(user, created.id, { image_data: pngDataUrlA });
    assert.equal(photoReverted.authenticity_edited, false);
    assert.equal(photoReverted.authenticity_edited_at, null);

    // 6. Direct client PATCH attempts cannot write authenticity metadata or clear edited state
    const editedAgain = await patchGarment(user, created.id, { price: 990000 });
    assert.equal(editedAgain.authenticity_edited, true);
    const savedEditedAt = editedAgain.authenticity_edited_at;

    const spoofed = await patchGarment(user, created.id, {
      notes: 'Attempt direct override',
      authenticity_status: 'unverified',
      authenticity_certified_json: JSON.stringify(
        buildCertifiedSnapshot({ image_url: photoEdited.image_url, brand: 'Fake', price: 1 })
      ),
      authenticity_edited_at: null,
      authenticity_edited: false,
    });
    assert.equal(spoofed.authenticity_status, 'authentic');
    assert.equal(spoofed.authenticity_edited, true);
    assert.equal(spoofed.authenticity_edited_at, savedEditedAt);

    // 7. Export endpoint also omits authenticity_certified_json
    const exportRes = await fetch(`${baseUrl}/api/account/export`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(exportRes.status, 200);
    const exportBody = (await exportRes.json()) as {
      ok?: boolean;
      backup?: { garments?: GarmentApiDto[] };
    };
    const exportedItem = (exportBody.backup?.garments || []).find(
      (g) => Number(g.id) === Number(created.id)
    );
    assert.ok(exportedItem);
    assert.equal(Object.hasOwn(exportedItem, 'authenticity_certified_json'), false);
    assert.equal(exportedItem.authenticity_edited, true);
    assert.equal(exportedItem.authenticity_edited_at, savedEditedAt);
  });

  it('clears the note when the certified photo is uploaded again after its file is gone', async () => {
    const user = await registerUser('auth-edit-photo@example.com', 'Photo Member');
    const item = await createGarmentViaApi(user, { image_data: pngDataUrlA });
    await patchGarment(user, item.id, { image_data: pngDataUrlB });
    await db
      .prepare(
        "UPDATE garments SET authenticity_status = 'authentic', authenticity_certified_json = NULL, authenticity_edited_at = NULL WHERE id = ?"
      )
      .run(item.id);
    const changed = await patchGarment(user, item.id, { image_data: pngDataUrlA });
    assert.equal(changed.authenticity_edited, true);
    const restored = await patchGarment(user, item.id, { image_data: pngDataUrlB });
    assert.equal(restored.authenticity_edited, false);
    assert.equal(restored.authenticity_edited_at, null);
  });

  it('handles legacy garments without baseline, fallback verdict baseline, missing date, and re-certification reset', async () => {
    const user = await registerUser('auth-edit-legacy@example.com', 'Legacy Member');
    const legacyItem = await createGarmentViaApi(user, { brand: 'Prada', price: 1500000 });

    // Simulate legacy already-authentic garment with NULL baseline
    await db
      .prepare(
        "UPDATE garments SET authenticity_status = 'authentic', authenticity_certified_json = NULL, authenticity_edited_at = NULL WHERE id = ?"
      )
      .run(legacyItem.id);

    const beforeList = await listGarments(user);
    const beforeLegacy = beforeList.find((g) => Number(g.id) === Number(legacyItem.id));
    assert.ok(beforeLegacy);
    assert.equal(beforeLegacy.authenticity_edited, false);
    assert.equal(beforeLegacy.authenticity_edited_at, null);

    // Unrelated edit does not create a baseline or guess an edit
    const afterUnrelated = await patchGarment(user, legacyItem.id, { notes: 'Still unedited' });
    assert.equal(afterUnrelated.authenticity_edited, false);
    const stillNullRow = await db
      .prepare('SELECT authenticity_certified_json, authenticity_edited_at FROM garments WHERE id = ?')
      .get(legacyItem.id);
    assert.equal(stillNullRow.authenticity_certified_json, null);
    assert.equal(stillNullRow.authenticity_edited_at, null);

    // First certified-field change records immediately-prior values as baseline and sets edited_at
    const afterChange = await patchGarment(user, legacyItem.id, { brand: 'Miu Miu' });
    assert.equal(afterChange.authenticity_edited, true);
    assert.ok(afterChange.authenticity_edited_at);

    // Reverting back to prior brand clears edited state
    const afterRevert = await patchGarment(user, legacyItem.id, { brand: 'Prada' });
    assert.equal(afterRevert.authenticity_edited, false);
    assert.equal(afterRevert.authenticity_edited_at, null);

    // Mismatched baseline without edited_at returns edited=true and edited_at=null (date-less label)
    await db
      .prepare('UPDATE garments SET price = ?, authenticity_edited_at = NULL WHERE id = ?')
      .run(1700000, legacyItem.id);
    const datelessList = await listGarments(user);
    const datelessItem = datelessList.find((g) => Number(g.id) === Number(legacyItem.id));
    assert.ok(datelessItem);
    assert.equal(datelessItem.authenticity_edited, true);
    assert.equal(datelessItem.authenticity_edited_at, null);

    // Verdict fallback records baseline when authenticity_certified_json is missing
    const fallbackItem = await createGarmentViaApi(user, { brand: 'Celine', price: 2200000 });
    const nowIso = new Date().toISOString();
    const subInsert = await db
      .prepare(
        `INSERT INTO authenticity_submissions (
          submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode,
          turnaround_tier, payment_method, period_ym, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'legitgrails', 'sandbox', 'standard', 'sandbox_preview', ?, 'in_review', ?, ?)`
      )
      .run(
        `auth_fallback_${Date.now()}`,
        user.id,
        fallbackItem.id,
        user.defaultCloset,
        nowIso.slice(0, 7),
        nowIso,
        nowIso
      );
    const verdictRes = await authenticityServiceMod.applyAuthenticityVerdict(db, {
      submissionId: Number(subInsert.lastInsertRowid),
      verdict: 'authentic',
      confidence: 98,
    });
    assert.equal(verdictRes.ok, true);
    assert.equal(verdictRes.authenticityEdited, false);
    const fallbackRow = await db
      .prepare('SELECT authenticity_certified_json, authenticity_edited_at FROM garments WHERE id = ?')
      .get(fallbackItem.id);
    assert.ok(fallbackRow.authenticity_certified_json);
    assert.equal(fallbackRow.authenticity_edited_at, null);

    // Re-passing certification on a previously edited garment resets the baseline and clears edited state
    const recertItem = await createGarmentViaApi(user, { brand: 'Gucci', price: 900000 });
    const staleBaseline = JSON.stringify(
      buildCertifiedSnapshot({ image_url: recertItem.image_url, brand: 'Old Brand', price: 500000 })
    );
    await db
      .prepare(
        "UPDATE garments SET authenticity_status = 'unverified', authenticity_certified_json = ?, authenticity_edited_at = ? WHERE id = ?"
      )
      .run(staleBaseline, nowIso, recertItem.id);
    const recertOutcome = await submitAndCertify(user, recertItem.id, 'recert');
    assert.equal(recertOutcome.authenticityEdited, false);
    assert.equal(recertOutcome.authenticityEditedAt, null);
    const recertRow = await db
      .prepare('SELECT authenticity_certified_json, authenticity_edited_at FROM garments WHERE id = ?')
      .get(recertItem.id);
    assert.equal(recertRow.authenticity_edited_at, null);
    assert.ok(String(recertRow.authenticity_certified_json).includes('gucci'));
  });

  it('exposes edit disclosure on MCP closet:read responses and omits it for closet:style-only tokens', async () => {
    const user = await registerUser('auth-edit-mcp@example.com', 'MCP Member');
    const garment = await createGarmentViaApi(user, {
      name: 'Saint Laurent Jacket',
      brand: 'Saint Laurent',
      price: 3000000,
    });
    await submitAndCertify(user, garment.id, 'mcp');
    const edited = await patchGarment(user, garment.id, { price: 3200000 });
    assert.equal(edited.authenticity_edited, true);
    assert.ok(edited.authenticity_edited_at);

    const readToken = await mintMcpToken(user.token, 'closet:read closet:style');
    const styleOnlyToken = await mintMcpToken(user.token, 'closet:style');

    const summaryRes = await mcpRpc(readToken, 1, 'resources/read', {
      uri: 'ainventory://closet/summary',
    });
    const summaryContents = summaryRes.result?.contents as Array<{ text: string }>;
    const summaryJson = JSON.parse(summaryContents[0].text) as {
      items: Array<Record<string, unknown>>;
    };
    const summaryItem = summaryJson.items.find((i) => Number(i.id) === Number(garment.id));
    assert.ok(summaryItem);
    assert.equal(summaryItem.authenticityStatus, 'authentic');
    assert.equal(summaryItem.authenticityEdited, true);
    assert.equal(typeof summaryItem.authenticityEditedAt, 'string');
    assert.match(String(summaryItem.authenticityEditedLabel), /^Edited after certification \d{4}\.\d{2}\.\d{2}$/);
    assert.equal(Object.hasOwn(summaryItem, 'authenticity_certified_json'), false);

    const searchRes = await mcpRpc(readToken, 2, 'tools/call', {
      name: 'search_closet',
      arguments: { query: 'Saint Laurent' },
    });
    const searchContent = searchRes.result?.content as Array<{ text?: string; resource?: { text?: string } }>;
    const searchJson = JSON.parse(String(searchContent[0].text)) as {
      items: Array<Record<string, unknown>>;
    };
    const searchItem = searchJson.items.find((i) => Number(i.id) === Number(garment.id));
    assert.ok(searchItem);
    assert.equal(searchItem.authenticityEdited, true);
    assert.match(String(searchItem.authenticityEditedLabel), /^Edited after certification \d{4}\.\d{2}\.\d{2}$/);
    assert.equal(String(searchContent[1].resource?.text || '').includes('authenticity_certified_json'), false);

    const statsRes = await mcpRpc(readToken, 3, 'tools/call', {
      name: 'get_closet_stats',
      arguments: {},
    });
    const statsContent = statsRes.result?.content as Array<{ resource?: { text?: string } }>;
    const statsA2uiText = String(statsContent[1].resource?.text || '');
    assert.ok(statsA2uiText.includes('Edited after certification'));
    assert.equal(statsA2uiText.includes('authenticity_certified_json'), false);

    const outfitStyleOnly = await mcpRpc(styleOnlyToken, 4, 'tools/call', {
      name: 'get_outfit_recommendation',
      arguments: { tempC: 15, occasion: 'daily' },
    });
    const outfitText = JSON.stringify(outfitStyleOnly.result);
    assert.equal(outfitText.includes('authenticityEdited'), false);
    assert.equal(outfitText.includes('authenticityStatus'), false);
    assert.equal(outfitText.includes('authenticity_certified_json'), false);
  });

  it('returns current garment edit state on submission list, single lookup, and unchanged sync without cross-user leaks', async () => {
    const owner = await registerUser('auth-edit-sub-owner@example.com', 'Submission Owner');
    const other = await registerUser('auth-edit-sub-other@example.com', 'Other Member');
    const garment = await createGarmentViaApi(owner, {
      name: 'Bottega Leather Coat',
      brand: 'Bottega Veneta',
      price: 4200000,
    });

    // Edit while pending, then complete verdict server-side
    const capturedAngles = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(owner, garment.id, k, 'sub-sync')
      )
    );
    const subRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId: garment.id,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles,
      }),
    });
    assert.equal(subRes.status, 201);
    const subBody = (await subRes.json()) as { submission: { id: number } };
    const submissionId = subBody.submission.id;

    const editedWhilePending = await patchGarment(owner, garment.id, { price: 4500000 });
    assert.equal(editedWhilePending.authenticity_edited, false);

    const verdictRes = (await authenticityServiceMod.applyAuthenticityVerdict(db, {
      submissionId,
      verdict: 'authentic',
      confidence: 99,
    })) as {
      ok: boolean;
      authenticityEdited?: boolean;
      authenticityEditedAt?: string | null;
      submission?: { garmentEdited?: boolean; garmentEditedAt?: string | null };
    };
    assert.equal(verdictRes.ok, true);
    assert.ok(verdictRes.submission);
    assert.equal(verdictRes.authenticityEdited, true);
    assert.ok(verdictRes.authenticityEditedAt);
    assert.equal(verdictRes.submission.garmentEdited, true);
    assert.equal(verdictRes.submission.garmentEditedAt, verdictRes.authenticityEditedAt);

    // Filtered list and full list both include fresh edit disclosure in one query without leaking baseline JSON
    const filteredListRes = await fetch(
      `${baseUrl}/api/authenticity/submissions?garmentId=${garment.id}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(filteredListRes.status, 200);
    const filteredBody = (await filteredListRes.json()) as {
      submissions: Array<Record<string, unknown>>;
    };
    const filteredSub = filteredBody.submissions.find((s) => Number(s.id) === submissionId);
    assert.ok(filteredSub);
    assert.equal(filteredSub.garmentEdited, true);
    assert.equal(filteredSub.garmentEditedAt, verdictRes.authenticityEditedAt);
    assert.equal(Object.hasOwn(filteredSub, 'authenticity_certified_json'), false);
    assert.equal(Object.hasOwn(filteredSub, 'garment_authenticity_certified_json'), false);

    const allListRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(allListRes.status, 200);
    const allBody = (await allListRes.json()) as {
      submissions: Array<Record<string, unknown>>;
    };
    const listedSub = allBody.submissions.find((s) => Number(s.id) === submissionId);
    assert.ok(listedSub);
    assert.equal(listedSub.garmentEdited, true);
    assert.equal(listedSub.garmentEditedAt, verdictRes.authenticityEditedAt);

    // Single submission lookup returns fresh edit disclosure
    const singleSub = await authenticityServiceMod.getUserAuthenticitySubmissionById(db, {
      userId: owner.id,
      submissionId,
    });
    assert.ok(singleSub);
    assert.equal(singleSub.garmentEdited, true);
    assert.equal(singleSub.garmentEditedAt, verdictRes.authenticityEditedAt);

    // Syncing an already-finalized submission returns unchanged=true along with current garment edit flags
    const syncRes = await fetch(`${baseUrl}/api/authenticity/submissions/${submissionId}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(syncRes.status, 200);
    const syncBody = (await syncRes.json()) as {
      unchanged: boolean;
      authenticityEdited?: boolean;
      authenticityEditedAt?: string | null;
      submission: { garmentEdited?: boolean; garmentEditedAt?: string | null };
    };
    assert.equal(syncBody.unchanged, true);
    assert.equal(syncBody.authenticityEdited, true);
    assert.equal(syncBody.authenticityEditedAt, verdictRes.authenticityEditedAt);
    assert.equal(syncBody.submission.garmentEdited, true);
    assert.equal(syncBody.submission.garmentEditedAt, verdictRes.authenticityEditedAt);

    // Cross-user isolation: once garment moves to another user's closet, submission must not leak edit state
    await db
      .prepare('UPDATE garments SET closet_owner = ? WHERE id = ?')
      .run(other.defaultCloset, garment.id);
    const afterMoveSub = await authenticityServiceMod.getUserAuthenticitySubmissionById(db, {
      userId: owner.id,
      submissionId,
    });
    assert.ok(afterMoveSub);
    assert.equal(afterMoveSub.garmentEdited, false);
    assert.equal(afterMoveSub.garmentEditedAt, null);
    assert.equal(
      await authenticityServiceMod.getUserAuthenticitySubmissionById(db, {
        userId: other.id,
        submissionId,
      }),
      null
    );
  });

  it('captures baseline on first certified-field change for legacy pre-verdict garments without baseline', async () => {
    const user = await registerUser('auth-edit-preverdict@example.com', 'Preverdict Member');

    for (const status of [
      'pending',
      'submitted',
      'in_review',
      'action_required',
      'additional_photos_needed',
    ]) {
      const item = await createGarmentViaApi(user, {
        name: `Preverdict ${status}`,
        brand: 'Lemaire',
        price: 1200000,
      });
      await db
        .prepare(
          'UPDATE garments SET authenticity_status = ?, authenticity_certified_json = NULL, authenticity_edited_at = NULL WHERE id = ?'
        )
        .run(status, item.id);

      // Unrelated edit does not create a baseline
      const afterNote = await patchGarment(user, item.id, { notes: `note-${status}` });
      assert.equal(afterNote.authenticity_edited, false);
      const stillNull = await db
        .prepare('SELECT authenticity_certified_json, authenticity_edited_at FROM garments WHERE id = ?')
        .get(item.id);
      assert.equal(stillNull.authenticity_certified_json, null);
      assert.equal(stillNull.authenticity_edited_at, null);

      // First brand change records immediately-prior values as baseline and sets edited_at
      const afterBrand = await patchGarment(user, item.id, { brand: 'The Row' });
      assert.equal(afterBrand.authenticity_edited, false);
      const captured = await db
        .prepare('SELECT authenticity_certified_json, authenticity_edited_at FROM garments WHERE id = ?')
        .get(item.id);
      assert.ok(captured.authenticity_certified_json);
      assert.ok(captured.authenticity_edited_at);
      const parsed = JSON.parse(String(captured.authenticity_certified_json)) as {
        brand: string;
        price: number;
      };
      assert.equal(parsed.brand, 'lemaire');
      assert.equal(parsed.price, 1200000);

      // When verdict later becomes authentic, preserved baseline immediately discloses the edit
      await db
        .prepare("UPDATE garments SET authenticity_status = 'authentic' WHERE id = ?")
        .run(item.id);
      const items = await listGarments(user);
      const finalized = items.find((g) => Number(g.id) === Number(item.id));
      assert.ok(finalized);
      assert.equal(finalized.authenticity_edited, true);
      assert.equal(finalized.authenticity_edited_at, captured.authenticity_edited_at);
    }
  });

  it('verifies required authenticity edit columns exist and only ignores duplicate-column ALTER errors', async () => {
    // Live initialized DB has both columns readable via LIMIT 0
    await dbMod.verifyGarmentAuthenticityEditColumns(db);

    // Duplicate-column errors are allowed; other ALTER failures throw with context
    await dbMod.applyRequiredAlterAllowingDuplicate(
      {
        async exec() {
          throw new Error('duplicate column name: authenticity_certified_json');
        },
      },
      'ALTER TABLE garments ADD COLUMN authenticity_certified_json TEXT DEFAULT NULL'
    );
    await dbMod.applyRequiredAlterAllowingDuplicate(
      {
        async exec() {
          throw new Error('column "authenticity_edited_at" of relation "garments" already exists');
        },
      },
      'ALTER TABLE garments ADD COLUMN authenticity_edited_at TEXT DEFAULT NULL'
    );
    await assert.rejects(
      () =>
        dbMod.applyRequiredAlterAllowingDuplicate(
          {
            async exec() {
              throw new Error('disk I/O error');
            },
          },
          'ALTER TABLE garments ADD COLUMN authenticity_certified_json TEXT DEFAULT NULL'
        ),
      /Failed to apply required garments column migration/
    );

    // Missing column check halts initialization with a clear reason
    await assert.rejects(
      () =>
        dbMod.verifyGarmentAuthenticityEditColumns({
          prepare() {
            return {
              async all() {
                throw new Error('no such column: authenticity_certified_json');
              },
            };
          },
        }),
      /missing required authenticity edit columns/
    );
  });

  it('omits edit disclosure from partner webhook responses and returns false/null when a member loses closet access', async () => {
    const owner = await registerUser('auth-edit-webhook-owner@example.com', 'Webhook Owner');
    const other = await registerUser('auth-edit-webhook-other@example.com', 'Webhook Other');
    const garment = await createGarmentViaApi(owner, {
      name: 'Maison Margiela Coat',
      brand: 'Maison Margiela',
      price: 2500000,
    });

    const capturedAngles = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(owner, garment.id, k, 'kr-webhook')
      )
    );
    const subRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId: garment.id,
        partnerId: 'kr_atelier_partner',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles,
      }),
    });
    assert.equal(subRes.status, 201);
    const subBody = (await subRes.json()) as {
      submission: { id: number; partnerOrderId: string };
    };

    // Edit while pending before partner webhook arrives
    await patchGarment(owner, garment.id, { price: 2700000 });

    const webhookPayload = JSON.stringify({
      event_id: `evt_auth_edit_${subBody.submission.id}`,
      order_id: subBody.submission.partnerOrderId,
      verdict: 'authentic',
      confidence: 99,
    });
    const validSig = crypto
      .createHmac('sha256', KR_WEBHOOK_SECRET)
      .update(webhookPayload)
      .digest('hex');
    const webhookRes = await fetch(`${baseUrl}/api/authenticity/webhooks/kr_atelier_partner`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Authenticity-Signature': `sha256=${validSig}`,
      },
      body: webhookPayload,
    });
    assert.equal(webhookRes.status, 200);
    const webhookJson = (await webhookRes.json()) as {
      ok: boolean;
      submission: Record<string, unknown>;
      [key: string]: unknown;
    };
    assert.equal(webhookJson.ok, true);
    assert.equal(Object.hasOwn(webhookJson, 'authenticityEdited'), false);
    assert.equal(Object.hasOwn(webhookJson, 'authenticityEditedAt'), false);
    assert.equal(Object.hasOwn(webhookJson.submission, 'garmentEdited'), false);
    assert.equal(Object.hasOwn(webhookJson.submission, 'garmentEditedAt'), false);

    // Move garment out of owner's closet; member-facing verdict re-read returns false/null
    await db
      .prepare('UPDATE garments SET closet_owner = ? WHERE id = ?')
      .run(other.defaultCloset, garment.id);
    const memberRevokedRes = (await authenticityServiceMod.applyAuthenticityVerdict(db, {
      submissionId: subBody.submission.id,
      memberUserId: owner.id,
      verdict: 'authentic',
      confidence: 99,
    })) as {
      ok: boolean;
      authenticityEdited?: boolean;
      authenticityEditedAt?: string | null;
      submission?: { garmentEdited?: boolean; garmentEditedAt?: string | null };
    };
    assert.equal(memberRevokedRes.ok, true);
    assert.equal(memberRevokedRes.authenticityEdited, false);
    assert.equal(memberRevokedRes.authenticityEditedAt, null);
    assert.equal(memberRevokedRes.submission?.garmentEdited, false);
    assert.equal(memberRevokedRes.submission?.garmentEditedAt, null);
  });
});
