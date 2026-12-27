import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-phase3-api-test-'));
const isolatedDbPath = path.join(tmpDir, 'phase3.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.POSSESSION_PROOF_SECRET = ['phase3', 'api', 'test', 'hmac', 'secret'].join('-');
process.env.KR_AUTH_PARTNER_ENABLED = '1';
const KR_WEBHOOK_SECRET = ['phase3', 'kr', 'partner', 'webhook', 'hmac', '2026'].join('-');
process.env.KR_AUTH_PARTNER_WEBHOOK_SECRET = KR_WEBHOOK_SECRET;

const [{ default: express }, { createApiRouter }, dbMod, antiSpoofMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/possessionAntiSpoofService.js'),
]);

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
function makeSyntheticLiveFrame(tag: string): string {
  return (
    'data:image/jpeg;base64,' +
    Buffer.concat([JPEG_MAGIC, Buffer.from(`LIVE-AUTH-FRAME-${tag}-` + tag.repeat(60))]).toString('base64')
  );
}

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('[UPM-AUTHGUARD-01] Phase 3 API Integration: Authenticity Guard (LegitGrails + Domestic Partner + Live Multi-Angle Proof + Rarity Promotion)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;

  // Live capture pictures go to the AI check only with the member's consent.
  async function grantAiConsent(token: string): Promise<void> {
    const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(consentRes.status, 200);
  }

  let registeredUsers = 0;
  async function registerUser(email: string, displayName: string, makePro = false): Promise<TestUser> {
    // Each member registers from an address of their own, so the sign-up limit per address stays out.
    registeredUsers += 1;
    const headers = {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `203.0.113.${registeredUsers}`,
    };
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; devCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');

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
    await grantAiConsent(body.token);
    if (makePro) {
      await db
        .prepare("UPDATE users SET subscription_tier = 'premium' WHERE id = ?")
        .run(body.user.id);
    }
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
          fabric, seasons, price, wear_count, possession_verified, image_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.defaultCloset,
        overrides.name || 'Hermès Double-Face Cashmere Coat',
        overrides.category || 'outer',
        overrides.subcategory || '코트',
        overrides.brand || 'Hermès',
        overrides.color_name || '카멜',
        overrides.color_hex || '#B68A57',
        overrides.fabric || '캐시미어',
        overrides.seasons || '["겨울"]',
        overrides.price ?? 5800000,
        overrides.wear_count ?? 12,
        overrides.possession_verified ?? 0,
        overrides.image_url || '/assets/garments/demo-coat.webp'
      );
    return Number(res.lastInsertRowid);
  }

  async function mintFreshLiveProof(
    user: TestUser,
    garmentId: number,
    angleKey: string,
    purpose = 'authenticity_check',
    tagSuffix = ''
  ): Promise<{ angleKey: string; imageDataUrl: string; possessionProofToken: string }> {
    const chRes = await fetch(`${baseUrl}/api/capture-proof/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ purpose, garmentId }),
    });
    assert.equal(chRes.status, 201);
    const ch = (await chRes.json()) as { challengeId: string };

    const frameTag = tagSuffix ? `${angleKey}-${tagSuffix}` : angleKey;
    const frameA =
      'data:image/jpeg;base64,' +
      Buffer.concat([JPEG_MAGIC, Buffer.from(`LIVE-AUTH-FRAME-A-${frameTag}-` + 'A'.repeat(240))]).toString('base64');
    const frameB =
      'data:image/jpeg;base64,' +
      Buffer.concat([JPEG_MAGIC, Buffer.from(`LIVE-AUTH-FRAME-B-${frameTag}-` + 'B'.repeat(240))]).toString('base64');
    const verRes = await fetch(`${baseUrl}/api/capture-proof/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: ch.challengeId,
        frameADataUrl: frameA,
        frameBDataUrl: frameB,
        cameraMeta: { deviceLabel: 'Back Triple Camera', liveStream: true },
      }),
    });
    assert.equal(verRes.status, 200);
    const ver = (await verRes.json()) as { captureProofToken: string };
    assert.ok(ver.captureProofToken.startsWith('pop1.'));
    return {
      angleKey,
      imageDataUrl: frameA,
      possessionProofToken: ver.captureProofToken,
    };
  }

  before(async () => {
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
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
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

  it('rejects unauthenticated requests and enforces strict fresh live-camera proof (zero gallery uploads)', async () => {
    const unauth = await fetch(`${baseUrl}/api/authenticity/partners`);
    assert.equal(unauth.status, 401);

    const user = await registerUser('phase3-guard@example.com', 'Guard User', true);
    const garmentId = await seedGarment(user);

    // 1. Missing possessionProofToken (gallery upload attempt) MUST fail 403
    const galleryAngles = ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) => ({
      angleKey: k,
      imageDataUrl: makeSyntheticLiveFrame(`gallery-${k}`),
      possessionProofToken: '',
    }));
    const galleryRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ garmentId, partnerId: 'legitgrails', capturedAngles: galleryAngles }),
    });
    assert.equal(galleryRes.status, 403);
    const galleryBody = (await galleryRes.json()) as { code: string };
    assert.equal(galleryBody.code, 'LIVE_POSSESSION_PROOF_REQUIRED');

    // 2. Wrong purpose token (`closet_register`) MUST fail 422
    const wrongPurposeAngles = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, 'closet_register')
      )
    );
    const wrongPurposeRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ garmentId, partnerId: 'legitgrails', capturedAngles: wrongPurposeAngles }),
    });
    assert.equal(wrongPurposeRes.status, 422);
  });

  it('executes full Global LegitGrails submission with Pro monthly credit, Unique rarity promotion, certificate & XP', async () => {
    const user = await registerUser('phase3-pro@example.com', 'Pro Collector', true);
    const garmentId = await seedGarment(user);

    // 1. Fetch partners catalog (LegitGrails + enabled Korea domestic partner + 1 Pro credit)
    const partnersRes = await fetch(`${baseUrl}/api/authenticity/partners`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(partnersRes.status, 200);
    const partnersData = (await partnersRes.json()) as {
      ok: boolean;
      partners: Array<{ id: string; available: boolean }>;
      credits: { remaining: number; isPro: boolean };
    };
    assert.equal(partnersData.ok, true);
    assert.equal(partnersData.partners.length, 2);
    assert.equal(partnersData.credits.isPro, true);
    assert.equal(partnersData.credits.remaining, 1);

    // 2. Capture 4 fresh live-camera angles bound to this garment
    const capturedAngles = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, 'authenticity_check')
      )
    );

    const submitRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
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
    assert.equal(submitRes.status, 201);
    const submitData = (await submitRes.json()) as {
      ok: boolean;
      submission: { id: number; status: string; paymentMethod: string; chargedKrw: number };
      proCreditsRemaining: number;
    };
    assert.equal(submitData.ok, true);
    assert.equal(submitData.submission.status, 'in_review');
    assert.equal(submitData.submission.paymentMethod, 'pro_monthly_credit');
    assert.equal(submitData.submission.chargedKrw, 0);
    assert.equal(submitData.proCreditsRemaining, 0);

    // 3. Duplicate active submission on same garment returns 409
    const dupAngles = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, 'authenticity_check', 'dup')
      )
    );
    const dupRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ garmentId, partnerId: 'legitgrails', capturedAngles: dupAngles }),
    });
    assert.equal(dupRes.status, 409);

    // 4. Simulate sandbox verdict -> Authentic -> promotes Hermès coat to `unique` + certificate + +350 XP
    const simRes = await fetch(
      `${baseUrl}/api/authenticity/submissions/${submitData.submission.id}/simulate-verdict`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: 'authentic', confidence: 99 }),
      }
    );
    assert.equal(simRes.status, 200);
    const simData = (await simRes.json()) as {
      ok: boolean;
      submission: { status: string; certificateCode: string; certificateSha256: string };
      promotedRarity: { tier: string };
      xpAward: { awarded: boolean; xpDelta: number };
    };
    assert.equal(simData.ok, true);
    assert.equal(simData.submission.status, 'authentic');
    assert.match(simData.submission.certificateCode, /^AINV-AUTH-\d{4}-[0-9A-F]{6}$/);
    assert.equal(simData.promotedRarity.tier, 'unique');
    assert.equal(simData.xpAward.awarded, true);
    assert.equal(simData.xpAward.xpDelta, 350);

    // Verify DB garment updated cleanly
    const gRow = await db
      .prepare('SELECT authenticity_status, inventory_grade, possession_verified FROM garments WHERE id = ?')
      .get(garmentId);
    assert.equal(gRow.authenticity_status, 'authentic');
    assert.equal(gRow.inventory_grade, 'unique');
    assert.equal(Number(gRow.possession_verified), 1);
  });

  it('processes selectable Korean domestic partner order, HMAC-SHA256 webhook, idempotent replay, and inconclusive Pro credit refund', async () => {
    const user = await registerUser('phase3-kr@example.com', 'Domestic Partner User', true);
    const garmentId = await seedGarment(user, {
      name: 'Maison Margiela Replica Sneakers',
      category: 'shoes',
      brand: 'Maison Margiela',
      price: 780000,
    });

    const angles = await Promise.all(
      ['side_profile', 'insole_logo', 'size_tag_tongue', 'outsole_heel'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, 'authenticity_check')
      )
    );
    const subRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'kr_atelier_partner',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: angles,
      }),
    });
    assert.equal(subRes.status, 201);
    const subData = (await subRes.json()) as {
      submission: { id: number; partnerId: string; partnerOrderId: string };
      proCreditsRemaining: number;
    };
    assert.equal(subData.submission.partnerId, 'kr_atelier_partner');
    assert.equal(subData.proCreditsRemaining, 0);

    // 1. Invalid webhook signature MUST fail 401
    const webhookPayload = JSON.stringify({
      event_id: 'evt_kr_001',
      order_id: subData.submission.partnerOrderId,
      verdict: 'inconclusive',
      notes: '라벨 초점이 흐려 재촬영이 필요합니다.',
    });
    const badSigRes = await fetch(`${baseUrl}/api/authenticity/webhooks/kr_atelier_partner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Authenticity-Signature': '0'.repeat(64) },
      body: webhookPayload,
    });
    assert.equal(badSigRes.status, 401);

    // 2. Valid HMAC-SHA256 webhook finalizes as inconclusive AND refunds Pro monthly credit (0 -> 1)
    const validSig = crypto.createHmac('sha256', KR_WEBHOOK_SECRET).update(webhookPayload).digest('hex');
    const okWebhookRes = await fetch(`${baseUrl}/api/authenticity/webhooks/kr_atelier_partner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Authenticity-Signature': `sha256=${validSig}` },
      body: webhookPayload,
    });
    assert.equal(okWebhookRes.status, 200);

    // 3. Replaying identical webhook event returns idempotentReplay: true without double-refund
    const replayWebhookRes = await fetch(`${baseUrl}/api/authenticity/webhooks/kr_atelier_partner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Authenticity-Signature': `sha256=${validSig}` },
      body: webhookPayload,
    });
    assert.equal(replayWebhookRes.status, 200);
    const replayBody = (await replayWebhookRes.json()) as { idempotentReplay?: boolean };
    assert.equal(replayBody.idempotentReplay, true);

    const statusAfterRefund = await fetch(`${baseUrl}/api/authenticity/partners`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const statusJson = (await statusAfterRefund.json()) as { credits: { remaining: number } };
    assert.equal(statusJson.credits.remaining, 1);
  });

  it('enforces cross-tenant garment/certificate isolation and Archivist T4 Runeword Forging inscription gating', async () => {
    const userA = await registerUser('phase3-iso-a@example.com', 'Owner A', true);
    const userB = await registerUser('phase3-iso-b@example.com', 'Other B', true);
    const garmentA = await seedGarment(userA, { name: 'Loro Piana Storm System Parka', brand: 'Loro Piana' });

    // User B cannot submit authenticity check on User A's garment (403)
    const fakeAngles = ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) => ({
      angleKey: k,
      imageDataUrl: makeSyntheticLiveFrame(`iso-${k}`),
      possessionProofToken: 'tok',
    }));
    const crossSubmit = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ garmentId: garmentA, partnerId: 'legitgrails', capturedAngles: fakeAngles }),
    });
    assert.equal(crossSubmit.status, 403);

    // Mark garmentA authentic and test Archivist T4 inscription gating
    await db
      .prepare("UPDATE garments SET authenticity_status = 'authentic' WHERE id = ?")
      .run(garmentA);

    const lockedInscribe = await fetch(`${baseUrl}/api/authenticity/garments/${garmentA}/inscription`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${userA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inscription: '2026 Milan First Archive' }),
    });
    assert.equal(lockedInscribe.status, 403);

    // Grant Archivist T4 skill allocation and verify inscription succeeds
    await db
      .prepare("INSERT INTO user_skill_allocations (user_id, skill_id, rank) VALUES (?, 'archivist_runeword_forging', 1)")
      .run(userA.id);

    const okInscribe = await fetch(`${baseUrl}/api/authenticity/garments/${garmentA}/inscription`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${userA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inscription: '2026 Milan First Archive' }),
    });
    assert.equal(okInscribe.status, 200);
    const inscribeJson = (await okInscribe.json()) as { customRuneNote: string };
    assert.equal(inscribeJson.customRuneNote, '2026 Milan First Archive');

    // User B cannot read User A's submission by ID (404)
    const subGarmentA = await seedGarment(userA, { name: 'Brioni Cashmere Blazer', brand: 'Brioni' });
    const subAnglesA = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(userA, subGarmentA, k, 'authenticity_check', 'iso-read')
      )
    );
    const createdA = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId: subGarmentA,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: subAnglesA,
      }),
    });
    assert.equal(createdA.status, 201);
    const createdAData = (await createdA.json()) as { submission: { id: number } };

    const crossRead = await fetch(`${baseUrl}/api/authenticity/submissions/${createdAData.submission.id}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(crossRead.status, 404);

    // Non-numeric submission ID returns 400
    const badIdRead = await fetch(`${baseUrl}/api/authenticity/submissions/1abc`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(badIdRead.status, 400);
  });

  it('rolls back all 4 live-camera proofs atomically on partial failure and prevents concurrent double-submissions', async () => {
    const user = await registerUser('phase3-atomic@example.com', 'Atomic Tester', true);
    const garmentId = await seedGarment(user, { name: 'Bottega Veneta Intrecciato Coat', brand: 'Bottega Veneta' });

    // Mint 4 valid fresh proofs + 1 extra proof for angle #4 that we mark already-used in DB
    const fourAngles = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, 'authenticity_check', 'rollback')
      )
    );
    const alreadyUsedAngle4 = await mintFreshLiveProof(user, garmentId, 'stitching_hardware', 'authenticity_check', 'burned');
    const usedPayload = JSON.parse(
      Buffer.from(alreadyUsedAngle4.possessionProofToken.split('.')[1], 'base64url').toString('utf8')
    ) as { challengeId: string };
    assert.ok(usedPayload.challengeId);
    await db
      .prepare("UPDATE capture_proof_challenges SET status = 'consumed', consumed_at = datetime('now') WHERE challenge_id = ?")
      .run(usedPayload.challengeId);

    // 1. Trigger failure via useProCredit on express tier -> 402 PRO_AUTH_CREDIT_UNAVAILABLE
    const failExpressRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'express',
        useProCredit: true,
        capturedAngles: fourAngles,
      }),
    });
    assert.equal(failExpressRes.status, 402);
    const failExpressJson = (await failExpressRes.json()) as { code: string };
    assert.equal(failExpressJson.code, 'PRO_AUTH_CREDIT_UNAVAILABLE');

    // 2. Trigger IN-TRANSACTION failure on angle #4 (already-used challenge) after proofs #1-#3 were consumed ->
    //    RollbackOutcomeError MUST roll back proofs #1-#3 so they are still usable on retry!
    const partialBurnAngles = [...fourAngles.slice(0, 3), alreadyUsedAngle4];
    const failBurnRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: partialBurnAngles,
      }),
    });
    assert.equal(failBurnRes.status, 409);

    // 3. Re-submit the SAME 4 valid proofs concurrently (two parallel requests) ->
    //    proves proofs #1-#3 survived DB rollback AND concurrent race allows exactly 1 winner (201) + 1 conflict (409/422)
    const [race1, race2] = await Promise.all([
      fetch(`${baseUrl}/api/authenticity/submissions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          garmentId,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: true,
          capturedAngles: fourAngles,
        }),
      }),
      fetch(`${baseUrl}/api/authenticity/submissions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          garmentId,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: true,
          capturedAngles: fourAngles,
        }),
      }),
    ]);
    const statuses = [race1.status, race2.status].sort((a, b) => a - b);
    assert.equal(statuses[0], 201);
    assert.ok(statuses[1] === 409 || statuses[1] === 422, `Expected loser status 409 or 422, got ${statuses[1]}`);

    // 4. Separate race with two distinct proof sets on a fresh garment -> strictly 1x 201 and 1x 409
    const garmentRace = await seedGarment(user, { name: 'Saint Laurent Teddy Jacket', brand: 'Saint Laurent' });
    const [setA, setB] = await Promise.all([
      Promise.all(
        ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
          mintFreshLiveProof(user, garmentRace, k, 'authenticity_check', 'raceA')
        )
      ),
      Promise.all(
        ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
          mintFreshLiveProof(user, garmentRace, k, 'authenticity_check', 'raceB')
        )
      ),
    ]);
    const [rA, rB] = await Promise.all([
      fetch(`${baseUrl}/api/authenticity/submissions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          garmentId: garmentRace,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: false,
          capturedAngles: setA,
        }),
      }),
      fetch(`${baseUrl}/api/authenticity/submissions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          garmentId: garmentRace,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: false,
          capturedAngles: setB,
        }),
      }),
    ]);
    assert.deepEqual([rA.status, rB.status].sort((a, b) => a - b), [201, 409]);
  });

  it('blocks unpaid live-partner paid orders (402), live-order simulation (403), unknown webhooks (404), and custom_rune_note forgery', async () => {
    const user = await registerUser('phase3-sec@example.com', 'Security Verifier', false);
    const garmentId = await seedGarment(user, { name: 'Chanel Tweed Jacket', brand: 'Chanel' });

    // 1. Unknown webhook partner returns 404
    const unknownHook = await fetch(`${baseUrl}/api/authenticity/webhooks/evil_partner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: 'x', verdict: 'authentic' }),
    });
    assert.equal(unknownHook.status, 404);

    // 2. Free user requesting useProCredit returns 402 PRO_AUTH_CREDIT_UNAVAILABLE
    const freeAngles = await Promise.all(
      ['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, 'authenticity_check', 'free')
      )
    );
    const freeCreditRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: freeAngles,
      }),
    });
    assert.equal(freeCreditRes.status, 402);

    // 3. When live LegitGrails key is configured, unpaid paid_order MUST fail closed with 402 PAYMENT_REQUIRED
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'placeholder'].join('-');
    try {
      const unpaidLiveRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          garmentId,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: false,
          capturedAngles: freeAngles,
        }),
      });
      assert.equal(unpaidLiveRes.status, 402);
      const unpaidLiveJson = (await unpaidLiveRes.json()) as { code: string };
      assert.equal(unpaidLiveJson.code, 'PAYMENT_REQUIRED');
    } finally {
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    }

    // 4. Simulate-verdict rejects live-mode submissions (403 LIVE_ORDER_SIMULATION_FORBIDDEN)
    const sandboxSubmit = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: freeAngles,
      }),
    });
    assert.equal(sandboxSubmit.status, 201);
    const subJson = (await sandboxSubmit.json()) as { submission: { id: number } };

    // Flip submission to partner_mode = 'live' in DB and verify simulate-verdict is blocked
    await db
      .prepare("UPDATE authenticity_submissions SET partner_mode = 'live' WHERE id = ?")
      .run(subJson.submission.id);
    const liveSimRes = await fetch(
      `${baseUrl}/api/authenticity/submissions/${subJson.submission.id}/simulate-verdict`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: 'authentic' }),
      }
    );
    assert.equal(liveSimRes.status, 403);
    const liveSimJson = (await liveSimRes.json()) as { code: string };
    assert.equal(liveSimJson.code, 'LIVE_ORDER_SIMULATION_FORBIDDEN');

    // 5. PATCH /api/garments/:id MUST NOT allow forging custom_rune_note
    const patchForgery = await fetch(`${baseUrl}/api/garments/${garmentId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Chanel Tweed Jacket', custom_rune_note: 'FORGED RUNEWORD' }),
    });
    assert.equal(patchForgery.status, 200);
    const garmentAfterPatch = await db
      .prepare('SELECT custom_rune_note FROM garments WHERE id = ?')
      .get(garmentId);
    assert.equal(String(garmentAfterPatch?.custom_rune_note || ''), '');
  });

  it('[UPM-AUTHGUARD-01] supports single-order PG checkout, paid live dispatch & refund_pending rollback, status sync, and live additional-photos flow', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const user = await registerUser('phase3-checkout@example.com', 'Paid Checkout User', false);
    const garmentId = await seedGarment(user, { name: 'Hermes Birkin 30', brand: 'Hermes', category: 'bag', price: 18000000 });

    const liveAngles = await Promise.all(
      ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, 'authenticity_check', 'paidlive')
      )
    );
    // 1. Create single-order checkout via HTTP API
    const checkoutRes = await fetch(`${baseUrl}/api/authenticity/checkout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'express',
        capturedAngles: liveAngles,
        amountKrw: 29000,
      }),
    });
    assert.equal(checkoutRes.status, 201);
    const checkoutBody = (await checkoutRes.json()) as {
      ok: boolean;
      checkout: { orderId: string; amountKrw: number; provider: string };
    };
    assert.equal(checkoutBody.ok, true);
    assert.ok(checkoutBody.checkout.orderId.startsWith('authpay_'));
    assert.equal(checkoutBody.checkout.amountKrw, 29000);

    // 2. Submit paid live order with verified PG payment -> succeeds and marks order paid
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'checkout'].join('-');
    let createdSubmissionId = 0;
    try {
      const liveOutcome = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [user.defaultCloset],
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'express',
        useProCredit: false,
        capturedAngles: liveAngles,
        paymentOrderId: checkoutBody.checkout.orderId,
        paymentKey: 'pg_verified_key_123',
        paymentProvider: 'toss_portone',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({
          ok: true,
          sandbox: false,
          providerPaymentId: `pg_tx_${orderId}`,
          amountKrw,
        }),
        fetchImpl: async () =>
          new Response(JSON.stringify({ order_id: 'lg_live_order_999' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      });
      assert.equal(liveOutcome.ok, true);
      assert.equal(liveOutcome.submission.partnerOrderId, 'lg_live_order_999');
      assert.equal(liveOutcome.submission.paymentOrderId, checkoutBody.checkout.orderId);
      createdSubmissionId = liveOutcome.submission.id;

      const payOrderRow = await db
        .prepare('SELECT status, submission_id FROM authenticity_payment_orders WHERE order_id = ?')
        .get(checkoutBody.checkout.orderId);
      assert.equal(payOrderRow?.status, 'paid');
      assert.equal(Number(payOrderRow?.submission_id), createdSubmissionId);

      // 3. Status sync polling detects `more_photos_required` -> moves to `additional_photos_needed`
      const syncNeedMore = await authServiceMod.syncAuthenticitySubmissionStatus(db, {
        userId: user.id,
        submissionId: createdSubmissionId,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              status: 'more_photos_required',
              requested_angles: ['blind_stamp_macro'],
              notes: 'Please capture a sharper close-up of the blind stamp.',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      });
      assert.equal(syncNeedMore.ok, true);
      assert.equal(syncNeedMore.unchanged, false);
      assert.equal(syncNeedMore.submission.status, 'additional_photos_needed');
      assert.deepEqual(syncNeedMore.submission.requestedAdditionalAngles, ['blind_stamp_macro']);

      // 4. Additional photos MUST reject gallery upload (no live proof token -> 403)
      const galleryFollowupRes = await fetch(
        `${baseUrl}/api/authenticity/submissions/${createdSubmissionId}/additional-photos`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            capturedAngles: [
              { angleKey: 'blind_stamp_macro', imageDataUrl: makeSyntheticLiveFrame('gallery-sneak') },
            ],
          }),
        }
      );
      assert.equal(galleryFollowupRes.status, 403);

      // 5. Fresh live-camera supplemental shot succeeds and restores status to `in_review`
      const freshExtra = await mintFreshLiveProof(
        user,
        garmentId,
        'blind_stamp_macro',
        'authenticity_check',
        'extra'
      );
      const resumedAt = Date.now();
      const deadline = resumedAt + 48 * 3600000;
      await db.prepare('UPDATE authenticity_submissions SET wait_started_at = ? WHERE id = ?')
        .run(new Date(resumedAt - 72 * 3600000).toISOString(), createdSubmissionId);
      const onReviewList = async (at: number) => (await authServiceMod.listAuthenticityReview(db, at))
        .some(item => item.number === liveOutcome.submission.submissionUid);
      assert.equal(await onReviewList(resumedAt), false);
      const extraOutcome = await authServiceMod.submitAdditionalAuthenticityPhotos(db, {
        nowMs: resumedAt,
        user: { id: user.id },
        submissionId: createdSubmissionId,
        capturedAngles: [freshExtra],
        fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      });
      assert.equal(extraOutcome.ok, true);
      assert.equal(extraOutcome.submission.status, 'in_review');
      assert.equal(extraOutcome.submission.capturedAngles.length, 5);
      assert.equal(await onReviewList(deadline - 1), false);
      assert.equal(await onReviewList(deadline), true);

      // 6. Status sync polling completes `legit` -> normalized `authentic` with certificate
      const syncFinal = await authServiceMod.syncAuthenticitySubmissionStatus(db, {
        userId: user.id,
        submissionId: createdSubmissionId,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ status: 'legit', confidence: 99, certificate_code: 'LG-CERT-2026-001' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      });
      assert.equal(syncFinal.ok, true);
      assert.equal(syncFinal.submission.status, 'authentic');
      assert.equal(syncFinal.submission.certificateCode, 'LG-CERT-2026-001');

      // 7. Partner dispatch failure after paid verification marks payment order `refund_pending`
      const garmentFail = await seedGarment(user, { name: 'Bottega Cassette Bag', brand: 'Bottega Veneta', category: 'bag' });
      const failAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, garmentFail, k, 'authenticity_check', 'faildisp')
        )
      );
      const failCheckout = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: failAngles,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: garmentFail,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(failCheckout.ok, true);
      assert.ok(failCheckout.checkout?.orderId);
      const failOrderId = failCheckout.checkout.orderId;
      const failOutcome = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [user.defaultCloset],
        garmentId: garmentFail,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: failAngles,
        paymentOrderId: failOrderId,
        paymentKey: 'pg_fail_key_456',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({
          ok: true,
          sandbox: false,
          providerPaymentId: `pg_tx_${orderId}`,
          amountKrw,
        }),
        fetchImpl: async () => new Response('invalid request', { status: 422 }),
      });
      assert.equal(failOutcome.ok, false);
      assert.equal(failOutcome.refundPending, true);
      const refundRow = await db
        .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
        .get(failOrderId);
      assert.equal(refundRow?.status, 'refund_pending');
      const refundEventRow = await db
        .prepare('SELECT event_type, status FROM payment_events WHERE event_id = ?')
        .get(`auth_refund_pending:${failOrderId}`);
      assert.equal(refundEventRow?.event_type, 'authenticity.refund_pending');
      assert.equal(refundEventRow?.status, 'refund_pending');
    } finally {
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    }
  });

  it('persists confirmed payment before withGarmentWrite, reuses paid order without re-confirming, and marks refund_pending when unusable', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const user = await registerUser('phase3-paid-recovery@example.com', 'Paid Recovery User', false);
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'recovery'].join('-');

    try {
      // 1. Proof failure during withGarmentWrite leaves order 'paid' (unattached); retry reuses it without a second confirm.
      const gReuse = await seedGarment(user, { name: 'Prada Galleria Bag', brand: 'Prada', category: 'bag' });
      const reuseAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gReuse, k, 'authenticity_check', 'reuse-valid')
        )
      );
      const coReuse = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: reuseAngles,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gReuse,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coReuse.ok, true);
      const reuseOrderId = coReuse.checkout!.orderId;
      const burnedAngle = await mintFreshLiveProof(user, gReuse, 'hardware_clasp', 'authenticity_check', 'reuse-burned');
      const burnedClaims = JSON.parse(
        Buffer.from(burnedAngle.possessionProofToken.split('.')[1], 'base64url').toString('utf8')
      ) as { challengeId: string };
      await db
        .prepare("UPDATE capture_proof_challenges SET status = 'consumed', consumed_at = datetime('now') WHERE challenge_id = ?")
        .run(burnedClaims.challengeId);

      let verifyCalls = 0;
      const failWriteRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gReuse,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: [...reuseAngles.slice(0, 3), burnedAngle],
        paymentOrderId: reuseOrderId,
        paymentKey: 'pg_reuse_key_1',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => {
          verifyCalls += 1;
          return { ok: true, sandbox: false, providerPaymentId: `pg_tx_${orderId}`, amountKrw };
        },
      });
      assert.equal(failWriteRes.ok, false);
      assert.equal(verifyCalls, 1);
      const paidAfterFail = await db
        .prepare('SELECT status, provider_payment_id, submission_id FROM authenticity_payment_orders WHERE order_id = ?')
        .get(reuseOrderId);
      assert.equal(paidAfterFail?.status, 'paid');
      assert.equal(paidAfterFail?.provider_payment_id, `pg_tx_${reuseOrderId}`);
      assert.equal(paidAfterFail?.submission_id, null);

      // Even after checkout TTL passes, the already-paid unattached order can be reused without re-confirming.
      await db
        .prepare("UPDATE authenticity_payment_orders SET expires_at = '2020-01-01T00:00:00.000Z' WHERE order_id = ?")
        .run(reuseOrderId);

      const retryRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gReuse,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: reuseAngles,
        paymentOrderId: reuseOrderId,
        paymentKey: 'pg_reuse_key_1',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => {
          verifyCalls += 1;
          return { ok: true, sandbox: false, providerPaymentId: `pg_tx_${orderId}`, amountKrw };
        },
        fetchImpl: async () =>
          new Response(JSON.stringify({ order_id: 'lg_reused_001' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      });
      assert.equal(retryRes.ok, true);
      assert.equal(verifyCalls, 1);
      const paidAfterRetry = await db
        .prepare('SELECT status, submission_id FROM authenticity_payment_orders WHERE order_id = ?')
        .get(reuseOrderId);
      assert.equal(paidAfterRetry?.status, 'paid');
      assert.equal(Number(paidAfterRetry?.submission_id), retryRes.submission.id);
      const paidEvents = await db
        .prepare("SELECT COUNT(*) AS cnt FROM payment_events WHERE event_id = ?")
        .get(`auth_order:${reuseOrderId}`);
      assert.equal(Number(paidEvents?.cnt), 1);

      // 2. Concurrent submissions sharing one pending order only confirm once.
      const gRace = await seedGarment(user, { name: 'Celine Triomphe Bag', brand: 'Celine', category: 'bag' });
      const raceAnglesA = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gRace, k, 'authenticity_check', 'payraceA')
        )
      );
      const coRace = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: raceAnglesA,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gRace,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coRace.ok, true);
      const raceOrderId = coRace.checkout!.orderId;
      const raceAnglesB = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gRace, k, 'authenticity_check', 'payraceB')
        )
      );
      let raceVerifyCalls = 0;
      let releaseRace!: (val: { ok: boolean; sandbox: boolean; providerPaymentId: string; amountKrw: number }) => void;
      const raceGate = new Promise<{ ok: boolean; sandbox: boolean; providerPaymentId: string; amountKrw: number }>((resolve) => {
        releaseRace = resolve;
      });
      let notifyRaceStarted!: () => void;
      const raceStarted = new Promise<void>((resolve) => {
        notifyRaceStarted = resolve;
      });
      const raceP1 = authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gRace,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: raceAnglesA,
        paymentOrderId: raceOrderId,
        paymentKey: 'pg_race_key_1',
        verifyPaymentImpl: async () => {
          raceVerifyCalls += 1;
          notifyRaceStarted();
          return raceGate;
        },
        fetchImpl: async () =>
          new Response(JSON.stringify({ order_id: 'lg_race_001' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      });
      await raceStarted;
      const payRace2 = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gRace,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: raceAnglesB,
        paymentOrderId: raceOrderId,
        paymentKey: 'pg_race_key_1',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => {
          raceVerifyCalls += 1;
          return { ok: true, sandbox: false, providerPaymentId: `pg_tx_${orderId}`, amountKrw };
        },
        fetchImpl: async () =>
          new Response(JSON.stringify({ order_id: 'lg_race_002' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      });
      releaseRace({ ok: true, sandbox: false, providerPaymentId: `pg_tx_${raceOrderId}`, amountKrw: 19000 });
      const payRace1 = await raceP1;
      assert.equal(raceVerifyCalls, 1);
      const raceOkCount = [payRace1, payRace2].filter((r) => r.ok).length;
      assert.equal(raceOkCount, 1);
      const raceFail = [payRace1, payRace2].find((r) => !r.ok);
      // While the first confirmation call is still in flight, the order is 'confirming' (not yet paid and used).
      assert.equal(raceFail?.status, 503);
      assert.equal(raceFail?.code, 'PAYMENT_CONFIRMATION_PENDING');

      // 3. Active check appearing between confirmation and withGarmentWrite leaves order 'paid' (unattached).
      const gActive = await seedGarment(user, { name: 'Loewe Puzzle Bag', brand: 'Loewe', category: 'bag' });
      const activeAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gActive, k, 'authenticity_check', 'active-race')
        )
      );
      const coActive = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: activeAngles,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gActive,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coActive.ok, true);
      const activeOrderId = coActive.checkout!.orderId;
      const activeRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gActive,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: activeAngles,
        paymentOrderId: activeOrderId,
        paymentKey: 'pg_active_key_1',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => {
          await db
            .prepare(
              `INSERT INTO authenticity_submissions (
                submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode,
                turnaround_tier, payment_method, period_ym, status
              ) VALUES (?, ?, ?, ?, 'legitgrails', 'sandbox', 'standard', 'sandbox_preview', '2026-12', 'in_review')`
            )
            .run(`auth_existing_${Date.now()}`, user.id, gActive, user.defaultCloset);
          return { ok: true, sandbox: false, providerPaymentId: `pg_tx_${orderId}`, amountKrw };
        },
      });
      assert.equal(activeRes.ok, false);
      assert.equal(activeRes.code, 'SUBMISSION_IN_PROGRESS');
      const activeOrderRow = await db
        .prepare('SELECT status, submission_id FROM authenticity_payment_orders WHERE order_id = ?')
        .get(activeOrderId);
      assert.equal(activeOrderRow?.status, 'paid');
      assert.equal(activeOrderRow?.submission_id, null);

      // 4. Garment becoming authentic between confirmation and withGarmentWrite moves order to 'refund_pending' with event row.
      const gAuth = await seedGarment(user, { name: 'Dior Lady Bag', brand: 'Dior', category: 'bag' });
      const authAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gAuth, k, 'authenticity_check', 'already-auth-race')
        )
      );
      const coAuth = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: authAngles,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gAuth,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coAuth.ok, true);
      const authOrderId = coAuth.checkout!.orderId;
      const authRaceRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gAuth,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: authAngles,
        paymentOrderId: authOrderId,
        paymentKey: 'pg_auth_key_1',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => {
          await db.prepare("UPDATE garments SET authenticity_status = 'authentic' WHERE id = ?").run(gAuth);
          return { ok: true, sandbox: false, providerPaymentId: `pg_tx_${orderId}`, amountKrw };
        },
      });
      assert.equal(authRaceRes.ok, false);
      assert.equal(authRaceRes.code, 'ALREADY_AUTHENTIC');
      assert.equal(authRaceRes.refundPending, true);
      const authOrderRow = await db
        .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
        .get(authOrderId);
      assert.equal(authOrderRow?.status, 'refund_pending');
      const authRefundEvent = await db
        .prepare('SELECT event_type, status, payload_json FROM payment_events WHERE event_id = ?')
        .get(`auth_refund_pending:${authOrderId}`);
      assert.equal(authRefundEvent?.event_type, 'authenticity.refund_pending');
      assert.equal(authRefundEvent?.status, 'refund_pending');
      assert.equal(JSON.parse(String(authRefundEvent?.payload_json || '{}')).reason, 'ALREADY_AUTHENTIC');
    } finally {
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    }
  });

  it('moves paid_order to refund_pending once on cancelled, refunded, or inconclusive webhooks and keeps waiting state on 5xx, network error, or timeout', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const user = await registerUser('phase3-webhook-states@example.com', 'Webhook States User', true);
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    const prevLgWebhookSecret = process.env.LEGITGRAILS_WEBHOOK_SECRET;
    const lgWebhookSecret = ['phase3', 'lg', 'webhook', 'hmac', '2026', 'test'].join('-');
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'webhooks'].join('-');
    process.env.LEGITGRAILS_WEBHOOK_SECRET = lgWebhookSecret;

    async function sendSignedLgWebhook(payload: Record<string, unknown>) {
      const raw = JSON.stringify(payload);
      const sig = crypto.createHmac('sha256', lgWebhookSecret).update(raw).digest('hex');
      return fetch(`${baseUrl}/api/authenticity/webhooks/legitgrails`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LegitGrails-Signature': `sha256=${sig}` },
        body: raw,
      });
    }

    try {
      // 1. Paid live orders receiving inconclusive / refunded / cancelled webhooks transition to refund_pending once.
      for (const verdictCase of [
        { verdict: 'inconclusive', expectedSubStatus: 'inconclusive', tag: 'whinc' },
        { verdict: 'refunded', expectedSubStatus: 'cancelled', tag: 'whref' },
        { verdict: 'cancelled', expectedSubStatus: 'cancelled', tag: 'whcan' },
      ]) {
        const gId = await seedGarment(user, { name: `Paid Verdict ${verdictCase.tag}`, brand: 'Gucci', category: 'bag' });
        const angles = await Promise.all(
          ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
            mintFreshLiveProof(user, gId, k, 'authenticity_check', verdictCase.tag)
          )
        );
        const co = await authServiceMod.createAuthenticityCheckoutOrder(db, {
          amountKrw: 19000,
          capturedAngles: angles,
          user: { id: user.id },
          authorizedClosets: [user.defaultCloset],
          garmentId: gId,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
        });
        assert.equal(co.ok, true);
        const orderId = co.checkout!.orderId;
        const partnerOrderId = `lg_${verdictCase.tag}_order`;
        const created = await authServiceMod.createAuthenticitySubmission(db, {
          user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
          authorizedClosets: [user.defaultCloset],
          garmentId: gId,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: false,
          capturedAngles: angles,
          paymentOrderId: orderId,
          paymentKey: `pg_${verdictCase.tag}_key`,
          verifyPaymentImpl: async ({ orderId: oid, amountKrw }) => ({
            ok: true,
            sandbox: false,
            providerPaymentId: `pg_tx_${oid}`,
            amountKrw,
          }),
          fetchImpl: async () =>
            new Response(JSON.stringify({ order_id: partnerOrderId }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
        });
        assert.equal(created.ok, true);

        const firstHook = await sendSignedLgWebhook({
          event_id: `evt_${verdictCase.tag}_1`,
          order_id: partnerOrderId,
          verdict: verdictCase.verdict,
        });
        assert.equal(firstHook.status, 200);

        // Repeat with same event_id and a new event_id: neither should add another refund_pending row.
        const dupHook1 = await sendSignedLgWebhook({
          event_id: `evt_${verdictCase.tag}_1`,
          order_id: partnerOrderId,
          verdict: verdictCase.verdict,
        });
        assert.equal(dupHook1.status, 200);
        const dupHook2 = await sendSignedLgWebhook({
          event_id: `evt_${verdictCase.tag}_2`,
          order_id: partnerOrderId,
          verdict: verdictCase.verdict,
        });
        assert.equal(dupHook2.status, 200);

        const subRow = await db
          .prepare('SELECT status FROM authenticity_submissions WHERE id = ?')
          .get(created.submission.id);
        assert.equal(subRow?.status, verdictCase.expectedSubStatus);
        const ordRow = await db
          .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
          .get(orderId);
        assert.equal(ordRow?.status, 'refund_pending');
        const evtCnt = await db
          .prepare("SELECT COUNT(*) AS cnt FROM payment_events WHERE event_id = ?")
          .get(`auth_refund_pending:${orderId}`);
        assert.equal(Number(evtCnt?.cnt), 1);
      }

      // 2. HTTP 503 keeps waiting state, paid order, and garment pending; late webhook matches external_reference_id.
      const g503 = await seedGarment(user, { name: 'Balenciaga City Bag', brand: 'Balenciaga', category: 'bag' });
      const angles503 = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, g503, k, 'authenticity_check', 'disp503')
        )
      );
      const co503 = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: angles503,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: g503,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(co503.ok, true);
      const order503 = co503.checkout!.orderId;
      let sentRef503 = '';
      const res503 = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: g503,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: angles503,
        paymentOrderId: order503,
        paymentKey: 'pg_503_key',
        verifyPaymentImpl: async ({ orderId: oid, amountKrw }) => ({
          ok: true,
          sandbox: false,
          providerPaymentId: `pg_tx_${oid}`,
          amountKrw,
        }),
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          sentRef503 = String(parsed.external_reference_id || '');
          return new Response('upstream unavailable', { status: 503 });
        },
      });
      assert.equal(res503.ok, false);
      assert.equal(res503.refundPending, false);
      assert.equal(res503.submission.status, 'submitted');
      assert.equal(res503.submission.partnerOrderId, null);
      assert.ok(String(res503.submission.verdictNotes || '').includes('확인하지 못'));
      assert.equal(sentRef503, res503.submission.submissionUid);
      const ord503 = await db
        .prepare('SELECT status, submission_id FROM authenticity_payment_orders WHERE order_id = ?')
        .get(order503);
      assert.equal(ord503?.status, 'paid');
      assert.equal(Number(ord503?.submission_id), res503.submission.id);
      const evt503 = await db
        .prepare('SELECT COUNT(*) AS cnt FROM payment_events WHERE event_id = ?')
        .get(`auth_refund_pending:${order503}`);
      assert.equal(Number(evt503?.cnt), 0);

      const late503Hook = await sendSignedLgWebhook({
        event_id: 'evt_late_503',
        order_id: 'lg_late_503',
        external_reference_id: sentRef503,
        verdict: 'authentic',
        certificate_code: 'LG-LATE-503',
      });
      assert.equal(late503Hook.status, 200);
      const sub503After = await db
        .prepare('SELECT status, partner_order_id, certificate_code FROM authenticity_submissions WHERE id = ?')
        .get(res503.submission.id);
      assert.equal(sub503After?.status, 'authentic');
      assert.equal(sub503After?.partner_order_id, 'lg_late_503');
      assert.equal(sub503After?.certificate_code, 'LG-LATE-503');

      // 3. Network error on Pro-credit submission keeps waiting state and credit; late webhook matches external_reference_id without order_id.
      const gNet = await seedGarment(user, { name: 'Fendi Peekaboo Bag', brand: 'Fendi', category: 'bag' });
      const anglesNet = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gNet, k, 'authenticity_check', 'dispnet')
        )
      );
      let sentRefNet = '';
      const resNet = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gNet,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: anglesNet,
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          sentRefNet = String(parsed.external_reference_id || '');
          throw new TypeError('fetch failed');
        },
      });
      assert.equal(resNet.ok, false);
      assert.equal(resNet.refundPending, false);
      assert.equal(resNet.submission.status, 'submitted');
      assert.equal(sentRefNet, resNet.submission.submissionUid);
      const creditsWhileWaiting = await authServiceMod.getMonthlyAuthCreditSummary(db, {
        userId: user.id,
        subscriptionTier: 'premium',
      });
      assert.equal(creditsWhileWaiting.remaining, 0);

      const lateNetHook = await sendSignedLgWebhook({
        event_id: 'evt_late_net',
        external_reference_id: sentRefNet,
        verdict: 'inconclusive',
      });
      assert.equal(lateNetHook.status, 200);
      const subNetAfter = await db
        .prepare('SELECT status FROM authenticity_submissions WHERE id = ?')
        .get(resNet.submission.id);
      assert.equal(subNetAfter?.status, 'inconclusive');
      const creditsAfterVerdict = await authServiceMod.getMonthlyAuthCreditSummary(db, {
        userId: user.id,
        subscriptionTier: 'premium',
      });
      assert.equal(creditsAfterVerdict.remaining, 1);

      // 4. Timeout on paid live order keeps waiting state and paid order; late 'refunded' webhook moves order to refund_pending.
      const gTo = await seedGarment(user, { name: 'YSL Loulou Bag', brand: 'Saint Laurent', category: 'bag' });
      const anglesTo = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gTo, k, 'authenticity_check', 'dispto')
        )
      );
      const coTo = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: anglesTo,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gTo,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coTo.ok, true);
      const orderTo = coTo.checkout!.orderId;
      let sentRefTo = '';
      const resTo = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gTo,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: anglesTo,
        paymentOrderId: orderTo,
        paymentKey: 'pg_timeout_key',
        verifyPaymentImpl: async ({ orderId: oid, amountKrw }) => ({
          ok: true,
          sandbox: false,
          providerPaymentId: `pg_tx_${oid}`,
          amountKrw,
        }),
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          sentRefTo = String(parsed.external_reference_id || '');
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        },
      });
      assert.equal(resTo.ok, false);
      assert.equal(resTo.refundPending, false);
      assert.equal(resTo.submission.status, 'submitted');
      const ordToBefore = await db
        .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
        .get(orderTo);
      assert.equal(ordToBefore?.status, 'paid');

      const lateToHook = await sendSignedLgWebhook({
        event_id: 'evt_late_to',
        order_id: 'lg_late_to',
        external_reference_id: sentRefTo,
        verdict: 'refunded',
      });
      assert.equal(lateToHook.status, 200);
      const subToAfter = await db
        .prepare('SELECT status, partner_order_id FROM authenticity_submissions WHERE id = ?')
        .get(resTo.submission.id);
      assert.equal(subToAfter?.status, 'cancelled');
      assert.equal(subToAfter?.partner_order_id, 'lg_late_to');
      const ordToAfter = await db
        .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
        .get(orderTo);
      assert.equal(ordToAfter?.status, 'refund_pending');
      const evtTo = await db
        .prepare('SELECT COUNT(*) AS cnt FROM payment_events WHERE event_id = ?')
        .get(`auth_refund_pending:${orderTo}`);
      assert.equal(Number(evtTo?.cnt), 1);
    } finally {
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
      if (prevLgWebhookSecret === undefined) delete process.env.LEGITGRAILS_WEBHOOK_SECRET;
      else process.env.LEGITGRAILS_WEBHOOK_SECRET = prevLgWebhookSecret;
    }
  });

  it('resolves unclear confirmations via read-only lookup, guards webhook/dispatch & erasure races with deferred promises, honors paid order terms, and rejects mismatched webhook ids', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const billingMod = await import('../../server/billingService.js');
    const origFetch = globalThis.fetch;
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    const prevLgWebhookSecret = process.env.LEGITGRAILS_WEBHOOK_SECRET;
    const prevTossSecret = process.env.TOSS_SECRET_KEY;
    const prevPortoneSecret = process.env.PORTONE_API_SECRET;
    const lgWebhookSecret = ['phase3', 'review', 'webhook', 'hmac', '2026', 'key'].join('-');
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'review'].join('-');
    process.env.LEGITGRAILS_WEBHOOK_SECRET = lgWebhookSecret;

    function createDeferred<T>() {
      let resolve!: (v: T) => void;
      let reject!: (e?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }

    async function sendSignedLgWebhook(payload: Record<string, unknown>) {
      const raw = JSON.stringify(payload);
      const sig = crypto.createHmac('sha256', lgWebhookSecret).update(raw).digest('hex');
      return fetch(`${baseUrl}/api/authenticity/webhooks/legitgrails`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LegitGrails-Signature': `sha256=${sig}` },
        body: raw,
      });
    }

    try {
      // (1a) Billing Toss adapter classifies 5xx/timeout as uncertain and provides read-only GET lookupPayment.
      process.env.TOSS_SECRET_KEY = 'toss_secret_review_test';
      delete process.env.PORTONE_API_SECRET;
      const adapter = billingMod.getBillingProviderAdapter('toss_portone');
      globalThis.fetch = (async () => new Response('down', { status: 503 })) as typeof fetch;
      const toss503 = await adapter.verifyPayment({ paymentKey: 'pk_1', orderId: 'ord_1', amountKrw: 19000 });
      assert.equal(toss503.ok, false);
      assert.equal(toss503.uncertain, true);

      globalThis.fetch = (async () => {
        throw new DOMException('timeout', 'TimeoutError');
      }) as typeof fetch;
      const tossTimeout = await adapter.verifyPayment({ paymentKey: 'pk_1', orderId: 'ord_1', amountKrw: 19000 });
      assert.equal(tossTimeout.ok, false);
      assert.equal(tossTimeout.uncertain, true);

      globalThis.fetch = (async () => new Response('bad request', { status: 400 })) as typeof fetch;
      const toss400 = await adapter.verifyPayment({ paymentKey: 'pk_1', orderId: 'ord_1', amountKrw: 19000 });
      assert.equal(toss400.ok, false);
      assert.equal(toss400.uncertain, false);

      let capturedMethod = '';
      let capturedUrl = '';
      let capturedAuth = '';
      let lookupBody: Record<string, unknown> = { paymentKey: 'pk_1', orderId: 'ord_1', status: 'DONE', currency: 'KRW', totalAmount: 19000 };
      globalThis.fetch = (async (url, init) => {
        capturedMethod = String(init?.method || 'GET');
        capturedUrl = String(url);
        capturedAuth = String((init?.headers as Record<string, string>)?.Authorization || '');
        return new Response(JSON.stringify(lookupBody), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;
      const lkPaid = await adapter.lookupPayment({ paymentKey: 'pk_1', orderId: 'ord_1', amountKrw: 19000 });
      assert.equal(capturedMethod, 'GET');
      assert.equal(capturedUrl, 'https://api.tosspayments.com/v1/payments/pk_1');
      assert.ok(capturedAuth.startsWith('Basic '));
      assert.equal(lkPaid.ok, true);
      assert.equal(lkPaid.state, 'paid');

      lookupBody = { paymentKey: 'pk_1', orderId: 'ord_1', status: 'CANCELED', currency: 'KRW', totalAmount: 19000 };
      const lkCancel = await adapter.lookupPayment({ paymentKey: 'pk_1', orderId: 'ord_1', amountKrw: 19000 });
      assert.equal(lkCancel.ok, false);
      assert.equal(lkCancel.state, 'cancelled');

      lookupBody = { paymentKey: 'pk_1', orderId: 'ord_1', status: 'ABORTED', currency: 'KRW', totalAmount: 19000 };
      const lkFail = await adapter.lookupPayment({ paymentKey: 'pk_1', orderId: 'ord_1', amountKrw: 19000 });
      assert.equal(lkFail.ok, false);
      assert.equal(lkFail.state, 'failed');

      globalThis.fetch = (async () => new Response('err', { status: 503 })) as typeof fetch;
      const lk503 = await adapter.lookupPayment({ paymentKey: 'pk_1', orderId: 'ord_1', amountKrw: 19000 });
      assert.equal(lk503.ok, false);
      assert.equal(lk503.uncertain, true);
      globalThis.fetch = origFetch;
      if (prevTossSecret === undefined) delete process.env.TOSS_SECRET_KEY;
      else process.env.TOSS_SECRET_KEY = prevTossSecret;

      // (1b) Confirm unclear -> keeps 'confirming' with payment_key & claim token -> retries use read-only lookup only.
      const user = await registerUser('phase3-review@example.com', 'Review Tester', true);
      const gLookup = await seedGarment(user, { name: 'Kelly 28', brand: 'Hermes', category: 'bag' });
      const lookupAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gLookup, k, 'authenticity_check', 'f1-lookup')
        )
      );
      const coLookup = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: lookupAngles,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gLookup,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coLookup.ok, true);
      const lookupOrderId = coLookup.checkout!.orderId;
      assert.match(lookupOrderId, /^authpay_[0-9a-f]{32}$/);
      assert.equal(lookupOrderId.includes(`_${user.id}_`), false);

      let confirmCalls = 0;
      let lookupCalls = 0;
      const firstUnclear = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gLookup,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: lookupAngles,
        paymentOrderId: lookupOrderId,
        paymentKey: 'pk_lookup_1',
        verifyPaymentImpl: async () => {
          confirmCalls += 1;
          throw new DOMException('timeout', 'TimeoutError');
        },
      });
      assert.equal(firstUnclear.ok, false);
      assert.equal(firstUnclear.code, 'PAYMENT_CONFIRMATION_PENDING');
      assert.equal(firstUnclear.error, '결제 확인이 늦어지고 있어요. 다시 결제하지 마세요.');
      assert.equal(firstUnclear.errorEn, 'Payment confirmation is delayed. Please do not pay again.');
      const ordConfirming = await db
        .prepare('SELECT status, payment_key, confirm_claim_token FROM authenticity_payment_orders WHERE order_id = ?')
        .get(lookupOrderId);
      assert.equal(ordConfirming?.status, 'confirming');
      assert.equal(ordConfirming?.payment_key, 'pk_lookup_1');
      assert.ok(ordConfirming?.confirm_claim_token);

      const retryStillUnclear = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gLookup,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: lookupAngles,
        paymentOrderId: lookupOrderId,
        paymentKey: 'pk_lookup_1',
        verifyPaymentImpl: async () => {
          confirmCalls += 1;
          return { ok: true, amountKrw: 19000 };
        },
        lookupPaymentImpl: async () => {
          lookupCalls += 1;
          return { ok: false, uncertain: true, state: 'uncertain' };
        },
      });
      assert.equal(retryStillUnclear.ok, false);
      assert.equal(retryStillUnclear.code, 'PAYMENT_CONFIRMATION_PENDING');
      assert.equal(confirmCalls, 1);
      assert.equal(lookupCalls, 1);

      const retryDone = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gLookup,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: lookupAngles,
        paymentOrderId: lookupOrderId,
        paymentKey: 'pk_lookup_1',
        verifyPaymentImpl: async () => {
          confirmCalls += 1;
          return { ok: true, amountKrw: 19000 };
        },
        lookupPaymentImpl: async ({ orderId, amountKrw }) => {
          lookupCalls += 1;
          return { ok: true, state: 'paid', providerPaymentId: `pg_lk_${orderId}`, amountKrw };
        },
        fetchImpl: async () =>
          new Response(JSON.stringify({ order_id: 'lg_lk_ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      });
      assert.equal(retryDone.ok, true);
      assert.equal(confirmCalls, 1);
      assert.equal(lookupCalls, 2);
      const ordPaid = await db
        .prepare('SELECT status, confirm_claim_token, provider_payment_id FROM authenticity_payment_orders WHERE order_id = ?')
        .get(lookupOrderId);
      assert.equal(ordPaid?.status, 'paid');
      assert.equal(ordPaid?.confirm_claim_token, null);
      assert.equal(ordPaid?.provider_payment_id, `pg_lk_${lookupOrderId}`);

      // (1c) Lookup reporting cancelled transitions 'confirming' -> 'cancelled' without re-confirming.
      const gCancelLk = await seedGarment(user, { name: 'Constance 24', brand: 'Hermes', category: 'bag' });
      const cancelLkAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gCancelLk, k, 'authenticity_check', 'f1-cancel')
        )
      );
      const coCancelLk = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: cancelLkAngles,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gCancelLk,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const cancelLkOrderId = coCancelLk.checkout!.orderId;
      let cancelConfirmCalls = 0;
      const uncRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gCancelLk,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: cancelLkAngles,
        paymentOrderId: cancelLkOrderId,
        paymentKey: 'pk_clk_1',
        verifyPaymentImpl: async () => {
          cancelConfirmCalls += 1;
          return { ok: false, uncertain: true, state: 'uncertain' };
        },
      });
      assert.equal(uncRes.code, 'PAYMENT_CONFIRMATION_PENDING');
      const cancelledRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gCancelLk,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: cancelLkAngles,
        paymentOrderId: cancelLkOrderId,
        paymentKey: 'pk_clk_1',
        lookupPaymentImpl: async () => ({ ok: false, state: 'cancelled' }),
      });
      assert.equal(cancelledRes.ok, false);
      assert.equal(cancelledRes.code, 'PAYMENT_VERIFICATION_FAILED');
      assert.equal(cancelConfirmCalls, 1);
      const cancelOrdRow = await db
        .prepare('SELECT status, confirm_claim_token FROM authenticity_payment_orders WHERE order_id = ?')
        .get(cancelLkOrderId);
      assert.equal(cancelOrdRow?.status, 'cancelled');
      assert.equal(cancelOrdRow?.confirm_claim_token, null);

      // (2) Webhook arrives before submitOrder HTTP response: 'in_review' must NOT overwrite webhook status, and credit refunds only once.
      const gWhRace = await seedGarment(user, { name: 'Picotin 18', brand: 'Hermes', category: 'bag' });
      const whRaceAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gWhRace, k, 'authenticity_check', 'f2-race')
        )
      );
      const dispatchStarted = createDeferred<void>();
      const dispatchRelease = createDeferred<Response>();
      let sentRefRace = '';
      const subRacePromise = authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gWhRace,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: whRaceAngles,
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          sentRefRace = String(parsed.external_reference_id || '');
          dispatchStarted.resolve();
          return dispatchRelease.promise;
        },
      });
      await dispatchStarted.promise;
      const earlyWh = await sendSignedLgWebhook({
        event_id: 'evt_f2_early_inc',
        external_reference_id: sentRefRace,
        verdict: 'inconclusive',
      });
      assert.equal(earlyWh.status, 200);
      dispatchRelease.resolve(
        new Response(JSON.stringify({ order_id: 'lg_after_early_wh' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );
      const subRaceResult = await subRacePromise;
      assert.equal(subRaceResult.ok, true);
      assert.equal(subRaceResult.submission.status, 'inconclusive');
      assert.equal(subRaceResult.submission.partnerOrderId, 'lg_after_early_wh');
      const creditsAfterF2 = await authServiceMod.getMonthlyAuthCreditSummary(db, {
        userId: user.id,
        subscriptionTier: 'premium',
      });
      assert.equal(creditsAfterF2.remaining, 1);
      await assert.rejects(() =>
        db
          .prepare(
            "INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at) VALUES (?, ?, 1, 'partner_dispatch_refund', ?, datetime('now'))"
          )
          .run(user.id, creditsAfterF2.periodYm, subRaceResult.submission.id)
      );

      // (2b) additional_photos_needed webhook before submitOrder returns is also preserved.
      const gMoreRace = await seedGarment(user, { name: 'Evelyne 29', brand: 'Hermes', category: 'bag' });
      const moreAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gMoreRace, k, 'authenticity_check', 'f2-more')
        )
      );
      const coMore = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: moreAngles,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gMoreRace,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const moreStarted = createDeferred<void>();
      const moreRelease = createDeferred<Response>();
      let sentRefMore = '';
      const morePromise = authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gMoreRace,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: moreAngles,
        paymentOrderId: coMore.checkout!.orderId,
        paymentKey: 'pk_more_race',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({ ok: true, providerPaymentId: `pg_${orderId}`, amountKrw }),
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          sentRefMore = String(parsed.external_reference_id || '');
          moreStarted.resolve();
          return moreRelease.promise;
        },
      });
      await moreStarted.promise;
      const earlyMoreWh = await sendSignedLgWebhook({
        event_id: 'evt_f2_more',
        external_reference_id: sentRefMore,
        verdict: 'additional_photos_needed',
        requested_angles: ['serial_date_code'],
      });
      assert.equal(earlyMoreWh.status, 200);
      moreRelease.resolve(
        new Response(JSON.stringify({ order_id: 'lg_more_after_wh' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );
      const moreResult = await morePromise;
      assert.equal(moreResult.submission.status, 'additional_photos_needed');
      assert.equal(moreResult.submission.partnerOrderId, 'lg_more_after_wh');

      // (3) Account erasure during 'confirming': confirmation writes 'paid' by order_id + claim token without restoring identity.
      const eraseUser = await registerUser('phase3-erase-confirm@example.com', 'Erase Confirm', false);
      const gErase = await seedGarment(eraseUser, { name: 'Lindy 26', brand: 'Hermes', category: 'bag' });
      const eraseAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(eraseUser, gErase, k, 'authenticity_check', 'f3-erase')
        )
      );
      const coErase = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: eraseAngles,
        user: { id: eraseUser.id },
        authorizedClosets: [eraseUser.defaultCloset],
        garmentId: gErase,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const eraseOrderId = coErase.checkout!.orderId;
      const confirmStarted = createDeferred<void>();
      const confirmGate = createDeferred<{ ok: boolean; sandbox: boolean; providerPaymentId: string; amountKrw: number }>();
      const eraseSubPromise = authServiceMod.createAuthenticitySubmission(db, {
        user: { id: eraseUser.id, role: 'member', subscriptionTier: 'free' },
        authorizedClosets: [eraseUser.defaultCloset],
        garmentId: gErase,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: eraseAngles,
        paymentOrderId: eraseOrderId,
        paymentKey: 'pk_erase_1',
        verifyPaymentImpl: async () => {
          confirmStarted.resolve();
          return confirmGate.promise;
        },
      });
      await confirmStarted.promise;
      const delRes = await fetch(`${baseUrl}/api/auth/account`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${eraseUser.token}` },
        body: JSON.stringify(await deletionBody(baseUrl, eraseUser.token)),
      });
      assert.equal(delRes.status, 200);
      const ordMidErase = await db
        .prepare('SELECT status, user_id, garment_id, account_erased_at, confirm_claim_token FROM authenticity_payment_orders WHERE order_id = ?')
        .get(eraseOrderId);
      assert.equal(ordMidErase?.status, 'confirming');
      assert.equal(Number(ordMidErase?.user_id), 0);
      assert.equal(Number(ordMidErase?.garment_id), 0);
      assert.ok(ordMidErase?.account_erased_at);
      assert.ok(ordMidErase?.confirm_claim_token);

      confirmGate.resolve({ ok: true, sandbox: false, providerPaymentId: 'pg_after_erase', amountKrw: 19000 });
      const eraseSubResult = await eraseSubPromise;
      assert.equal(eraseSubResult.ok, false);
      assert.equal(eraseSubResult.code, 'PAYMENT_ORDER_ALREADY_USED');
      assert.equal(eraseSubResult.refundPending, true);
      const ordAfterConfirm = await db
        .prepare('SELECT status, user_id, garment_id, provider_payment_id, paid_at, account_erased_at, confirm_claim_token FROM authenticity_payment_orders WHERE order_id = ?')
        .get(eraseOrderId);
      assert.equal(ordAfterConfirm?.status, 'refund_pending');
      assert.equal(Number(ordAfterConfirm?.user_id), 0);
      assert.equal(Number(ordAfterConfirm?.garment_id), 0);
      assert.equal(ordAfterConfirm?.provider_payment_id, 'pg_after_erase');
      assert.ok(ordAfterConfirm?.paid_at);
      assert.ok(ordAfterConfirm?.account_erased_at);
      assert.equal(ordAfterConfirm?.confirm_claim_token, null);
      const eraseEvt = await db
        .prepare('SELECT user_id, payload_json, amount_krw, status, processed_at FROM payment_events WHERE event_id = ?')
        .get(`auth_order:${eraseOrderId}`);
      assert.equal(eraseEvt?.user_id, null);
      assert.deepEqual(JSON.parse(String(eraseEvt?.payload_json || '{}')), {
        eventId: `auth_order:${eraseOrderId}`,
        type: 'authenticity.paid',
        orderId: eraseOrderId,
        status: 'processed',
        amount: 19000,
        currency: 'KRW',
        time: eraseEvt?.processed_at,
      });
      assert.equal(Number(eraseEvt?.amount_krw), 19000);
      assert.equal(eraseEvt?.status, 'processed');
      const eraseRefundEvt = await db
        .prepare('SELECT user_id, payload_json, amount_krw, status FROM payment_events WHERE event_id = ?')
        .get(`auth_refund_pending:${eraseOrderId}`);
      assert.equal(eraseRefundEvt?.user_id, null);
      assert.equal(Number(eraseRefundEvt?.amount_krw), 19000);
      assert.equal(eraseRefundEvt?.status, 'refund_pending');
      assert.equal(JSON.parse(String(eraseRefundEvt?.payload_json || '{}')).reason, 'ACCOUNT_ERASED');

      // (4a) Paid unattached order goes by its own terms even after price/discount changes.
      // Seed directly in DB to keep register-email under its 12/10min IP limit and capture_session under 25/10min/user.
      const [{ assignUserRole }, { ensureUserPersonalAndWishlistClosets }, { hashSessionToken }] =
        await Promise.all([
          import('../../server/rbac.js'),
          import('../../server/closetService.js'),
          import('../../server/sessionTokenStore.js'),
        ]);
      const nowSeedIso = new Date().toISOString();
      const user2Ins = await db
        .prepare(
          `INSERT INTO users (
            username, email, password_hash, display_name, role, default_closet,
            closet_name, verification_token, verification_code, verified_at, verification_hash,
            gender, height_cm, weight_kg, body_shape, profile_completed, auth_provider,
            verify_last_sent_at, verify_send_count, verify_fail_count
          ) VALUES (?, ?, ?, ?, 'member', ?, ?, NULL, NULL, ?, ?, 'male', 175, 68, 'standard_balanced', 1, 'email', ?, 1, 0)`
        )
        .run(
          'phase3_review_2',
          'phase3-review-2@example.com',
          dbMod.hashPassword('Password123!'),
          'Review Tester 2',
          'closet_phase3_review_2',
          'Review Tester 2의 옷장',
          nowSeedIso,
          dbMod.computeVerificationHash('phase3_review_2', 'phase3-review-2@example.com', nowSeedIso),
          nowSeedIso
        );
      const user2Id = Number(user2Ins.lastInsertRowid);
      await db.prepare("UPDATE users SET subscription_tier = 'premium' WHERE id = ?").run(user2Id);
      await assignUserRole(db, user2Id, 'member');
      const user2Row = await db.prepare('SELECT * FROM users WHERE id = ?').get(user2Id);
      await ensureUserPersonalAndWishlistClosets(db, user2Row);
      const user2Token = crypto.randomBytes(32).toString('hex');
      await db
        .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
        .run(hashSessionToken(user2Token), user2Id, new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
      const user2: TestUser = {
        id: user2Id,
        token: user2Token,
        email: 'phase3-review-2@example.com',
        defaultCloset: 'closet_phase3_review_2',
      };
      await grantAiConsent(user2Token);

      const gTerms = await seedGarment(user2, { name: 'Bolide 31', brand: 'Hermes', category: 'bag' });
      const termsAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user2, gTerms, k, 'authenticity_check', 'f4-terms')
        )
      );
      const coTerms = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 29000,
        capturedAngles: termsAngles,
        user: { id: user2.id },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gTerms,
        partnerId: 'legitgrails',
        turnaroundTier: 'express',
      });
      const termsOrderId = coTerms.checkout!.orderId;
      const termsBurned = await mintFreshLiveProof(user2, gTerms, 'hardware_clasp', 'authenticity_check', 'f4-burned');
      const termsBurnedClaims = JSON.parse(
        Buffer.from(termsBurned.possessionProofToken.split('.')[1], 'base64url').toString('utf8')
      ) as { challengeId: string };
      await db
        .prepare("UPDATE capture_proof_challenges SET status = 'consumed', consumed_at = datetime('now') WHERE challenge_id = ?")
        .run(termsBurnedClaims.challengeId);
      let termsVerifyCalls = 0;
      const failTerms = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user2.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gTerms,
        partnerId: 'legitgrails',
        turnaroundTier: 'express',
        useProCredit: false,
        capturedAngles: [...termsAngles.slice(0, 3), termsBurned],
        paymentOrderId: termsOrderId,
        paymentKey: 'pk_terms_1',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => {
          termsVerifyCalls += 1;
          return { ok: true, providerPaymentId: `pg_${orderId}`, amountKrw };
        },
      });
      assert.equal(failTerms.ok, false);
      // Grant Archivist T3 perk (20% Express discount changes current price from 29000 to 23200).
      await db
        .prepare("INSERT INTO user_skill_allocations (user_id, skill_id, rank) VALUES (?, 'archivist_master_appraiser', 1)")
        .run(user2.id);
      const retryTerms = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user2.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gTerms,
        partnerId: 'legitgrails',
        turnaroundTier: 'express',
        useProCredit: false,
        capturedAngles: termsAngles,
        paymentOrderId: termsOrderId,
        paymentKey: 'pk_terms_1',
        verifyPaymentImpl: async () => {
          termsVerifyCalls += 1;
          return { ok: true, amountKrw: 23200 };
        },
        fetchImpl: async () =>
          new Response(JSON.stringify({ order_id: 'lg_terms_ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      });
      assert.equal(retryTerms.ok, true);
      assert.equal(termsVerifyCalls, 1);
      assert.equal(retryTerms.submission.chargedKrw, 29000);

      // (4b) Paid unattached order whose garment was deleted moves to 'refund_pending' once.
      const gDel = await seedGarment(user2, { name: 'Deleted Bag', brand: 'Hermes', category: 'bag' });
      const delAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user2, gDel, k, 'authenticity_check', 'f4-del')
        )
      );
      const coDel = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: delAngles,
        user: { id: user2.id },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gDel,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const delOrderId = coDel.checkout!.orderId;
      const delBurned = await mintFreshLiveProof(user2, gDel, 'hardware_clasp', 'authenticity_check', 'f4-del-burn');
      const delBurnedClaims = JSON.parse(
        Buffer.from(delBurned.possessionProofToken.split('.')[1], 'base64url').toString('utf8')
      ) as { challengeId: string };
      await db
        .prepare("UPDATE capture_proof_challenges SET status = 'consumed', consumed_at = datetime('now') WHERE challenge_id = ?")
        .run(delBurnedClaims.challengeId);
      await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user2.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gDel,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: [...delAngles.slice(0, 3), delBurned],
        paymentOrderId: delOrderId,
        paymentKey: 'pk_del_1',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({ ok: true, providerPaymentId: `pg_${orderId}`, amountKrw }),
      });
      await db.prepare('DELETE FROM garments WHERE id = ?').run(gDel);
      const delCheck = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user2.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gDel,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: delAngles,
        paymentOrderId: delOrderId,
        paymentKey: 'pk_del_1',
      });
      assert.equal(delCheck.ok, false);
      assert.equal(delCheck.status, 404);
      assert.equal(delCheck.refundPending, true);
      assert.equal(delCheck.paymentOrderId, delOrderId);
      const delOrdRow = await db
        .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
        .get(delOrderId);
      assert.equal(delOrdRow?.status, 'refund_pending');
      const delEvtCnt = await db
        .prepare('SELECT COUNT(*) AS cnt FROM payment_events WHERE event_id = ?')
        .get(`auth_refund_pending:${delOrderId}`);
      assert.equal(Number(delEvtCnt?.cnt), 1);

      // (5) Signed webhook with two identifiers pointing to different submissions is rejected without personal data logs.
      const gSubA = await seedGarment(user2, { name: 'Mismatch A', brand: 'Gucci', category: 'bag' });
      const gSubB = await seedGarment(user2, { name: 'Mismatch B', brand: 'Gucci', category: 'bag' });
      const anglesA = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user2, gSubA, k, 'authenticity_check', 'f5-a')
        )
      );
      const anglesB = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user2, gSubB, k, 'authenticity_check', 'f5-b')
        )
      );
      const coA = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: anglesA,
        user: { id: user2.id },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gSubA,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const coB = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: anglesB,
        user: { id: user2.id },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gSubB,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const subA = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user2.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gSubA,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: anglesA,
        paymentOrderId: coA.checkout!.orderId,
        paymentKey: 'pk_f5_a',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({ ok: true, providerPaymentId: `pg_${orderId}`, amountKrw }),
        fetchImpl: async () => new Response(JSON.stringify({ order_id: 'lg_f5_a' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      });
      const subB = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user2.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user2.defaultCloset],
        garmentId: gSubB,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: anglesB,
        paymentOrderId: coB.checkout!.orderId,
        paymentKey: 'pk_f5_b',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({ ok: true, providerPaymentId: `pg_${orderId}`, amountKrw }),
        fetchImpl: async () => new Response(JSON.stringify({ order_id: 'lg_f5_b' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      });
      const warnCalls: string[] = [];
      const origWarn = console.warn;
      console.warn = (...args: unknown[]) => {
        warnCalls.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      };
      try {
        const mismatchHook = await sendSignedLgWebhook({
          event_id: 'evt_f5_mismatch',
          order_id: 'lg_f5_a',
          external_reference_id: subB.submission.submissionUid,
          verdict: 'authentic',
        });
        assert.equal(mismatchHook.status, 409);
        const mismatchBody = (await mismatchHook.json()) as { code?: string };
        assert.equal(mismatchBody.code, 'WEBHOOK_IDENTIFIER_MISMATCH');

        const mismatchUnknownRef = await sendSignedLgWebhook({
          event_id: 'evt_f5_mismatch_2',
          order_id: 'lg_f5_a',
          external_reference_id: 'auth_unknown_ref',
          verdict: 'authentic',
        });
        assert.equal(mismatchUnknownRef.status, 409);
      } finally {
        console.warn = origWarn;
      }
      assert.ok(warnCalls.length >= 2);
      for (const line of warnCalls) {
        assert.equal(line.includes(user2.email), false);
        assert.equal(line.includes(subB.submission.submissionUid), false);
        assert.equal(line.includes('lg_f5_a'), false);
      }
      const rowA = await db.prepare('SELECT status FROM authenticity_submissions WHERE id = ?').get(subA.submission.id);
      const rowB = await db.prepare('SELECT status FROM authenticity_submissions WHERE id = ?').get(subB.submission.id);
      assert.equal(rowA?.status, 'in_review');
      assert.equal(rowB?.status, 'in_review');
      const mismatchEvt = await db
        .prepare('SELECT event_key FROM authenticity_webhook_events WHERE event_key = ?')
        .get('legitgrails:evt_f5_mismatch');
      assert.equal(mismatchEvt, undefined);
    } finally {
      globalThis.fetch = origFetch;
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
      if (prevLgWebhookSecret === undefined) delete process.env.LEGITGRAILS_WEBHOOK_SECRET;
      else process.env.LEGITGRAILS_WEBHOOK_SECRET = prevLgWebhookSecret;
      if (prevTossSecret === undefined) delete process.env.TOSS_SECRET_KEY;
      else process.env.TOSS_SECRET_KEY = prevTossSecret;
      if (prevPortoneSecret === undefined) delete process.env.PORTONE_API_SECRET;
      else process.env.PORTONE_API_SECRET = prevPortoneSecret;
    }
  });

  it('SB6: settles confirming orders before garment/access/proof checks, sweeps stale ones capped at 20, guards verdict races atomically, and reports actual refundPending', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const [{ assignUserRole }, { ensureUserPersonalAndWishlistClosets }, { hashSessionToken }] =
      await Promise.all([
        import('../../server/rbac.js'),
        import('../../server/closetService.js'),
        import('../../server/sessionTokenStore.js'),
      ]);
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'sb6'].join('-');

    const nowSeedIso = new Date().toISOString();
    const userIns = await db
      .prepare(
        `INSERT INTO users (
          username, email, password_hash, display_name, role, default_closet,
          closet_name, verification_token, verification_code, verified_at, verification_hash,
          gender, height_cm, weight_kg, body_shape, profile_completed, auth_provider,
          verify_last_sent_at, verify_send_count, verify_fail_count
        ) VALUES (?, ?, ?, ?, 'member', ?, ?, NULL, NULL, ?, ?, 'male', 175, 68, 'standard_balanced', 1, 'email', ?, 1, 0)`
      )
      .run(
        'phase3_sb6',
        'phase3-sb6@example.com',
        dbMod.hashPassword('Password123!'),
        'SB6 Tester',
        'closet_phase3_sb6',
        'SB6 Tester의 옷장',
        nowSeedIso,
        dbMod.computeVerificationHash('phase3_sb6', 'phase3-sb6@example.com', nowSeedIso),
        nowSeedIso
      );
    const sb6UserId = Number(userIns.lastInsertRowid);
    await db.prepare("UPDATE users SET subscription_tier = 'premium' WHERE id = ?").run(sb6UserId);
    await assignUserRole(db, sb6UserId, 'member');
    const sb6Row = await db.prepare('SELECT * FROM users WHERE id = ?').get(sb6UserId);
    await ensureUserPersonalAndWishlistClosets(db, sb6Row);
    const sb6Token = crypto.randomBytes(32).toString('hex');
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashSessionToken(sb6Token), sb6UserId, new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
    const user: TestUser = {
      id: sb6UserId,
      token: sb6Token,
      email: 'phase3-sb6@example.com',
      defaultCloset: 'closet_phase3_sb6',
    };
    await grantAiConsent(sb6Token);

    try {
      const insertConfirmingOrder = async (
        orderId: string,
        garmentId: number,
        { userId = user.id, createdAt = nowSeedIso, erased = false }: { userId?: number; createdAt?: string; erased?: boolean } = {}
      ) => {
        await db
          .prepare(
            `INSERT INTO authenticity_payment_orders (
              order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
              provider, status, payment_key, confirm_claim_token, expires_at, created_at, account_erased_at
            ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'toss_portone', 'confirming', ?, ?, ?, ?, ?)`
          )
          .run(
            orderId,
            erased ? 0 : userId,
            erased ? 0 : garmentId,
            `pk_${orderId}`,
            `tok_${orderId}`,
            new Date(Date.now() + 30 * 60_000).toISOString(),
            createdAt,
            erased ? nowSeedIso : null
          );
      };

      // (1a) Confirming order with deleted garment + empty proof settles via read-only lookup FIRST -> refund_pending once.
      const gGone = await seedGarment(user, { name: 'SB6 Gone', brand: 'Prada', category: 'bag' });
      const ordGone = `authpay_sb6_gone_${crypto.randomBytes(6).toString('hex')}`;
      await insertConfirmingOrder(ordGone, gGone);
      await db.prepare('DELETE FROM garments WHERE id = ?').run(gGone);
      let goneLookups = 0;
      const goneRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gGone,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: [],
        paymentOrderId: ordGone,
        paymentKey: `pk_${ordGone}`,
        lookupPaymentImpl: async ({ orderId, amountKrw }) => {
          goneLookups += 1;
          return { ok: true, state: 'paid', providerPaymentId: `pg_${orderId}`, amountKrw };
        },
      });
      assert.equal(goneLookups, 1);
      assert.equal(goneRes.ok, false);
      assert.equal(goneRes.status, 404);
      assert.equal(goneRes.refundPending, true);
      assert.equal(goneRes.paymentOrderId, ordGone);
      const goneRow = await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(ordGone);
      assert.equal(goneRow?.status, 'refund_pending');

      // (1b) Confirming order with lost closet access settles FIRST -> refund_pending once.
      const gLost = await seedGarment(user, { name: 'SB6 Lost Access', brand: 'Prada', category: 'bag' });
      const ordLost = `authpay_sb6_lost_${crypto.randomBytes(6).toString('hex')}`;
      await insertConfirmingOrder(ordLost, gLost);
      let lostLookups = 0;
      const lostRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [],
        garmentId: gLost,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: [],
        paymentOrderId: ordLost,
        paymentKey: `pk_${ordLost}`,
        lookupPaymentImpl: async ({ orderId, amountKrw }) => {
          lostLookups += 1;
          return { ok: true, state: 'paid', providerPaymentId: `pg_${orderId}`, amountKrw };
        },
      });
      assert.equal(lostLookups, 1);
      assert.equal(lostRes.ok, false);
      assert.equal(lostRes.status, 403);
      assert.equal(lostRes.code, 'GARMENT_FORBIDDEN');
      assert.equal(lostRes.refundPending, true);
      assert.equal(lostRes.paymentOrderId, ordLost);
      const lostRow = await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(ordLost);
      assert.equal(lostRow?.status, 'refund_pending');

      // (1c) Confirming order with expired/invalid proof settles to 'paid' (kept reusable, not lost).
      const gProof = await seedGarment(user, { name: 'SB6 Proof Expired', brand: 'Prada', category: 'bag' });
      const ordProof = `authpay_sb6_proof_${crypto.randomBytes(6).toString('hex')}`;
      await insertConfirmingOrder(ordProof, gProof);
      let proofLookups = 0;
      const proofRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gProof,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((angleKey) => ({
          angleKey,
          imageDataUrl: makeSyntheticLiveFrame(`sb6-exp-${angleKey}`),
          possessionProofToken: 'pop1.expired.invalid',
        })),
        paymentOrderId: ordProof,
        paymentKey: `pk_${ordProof}`,
        lookupPaymentImpl: async ({ orderId, amountKrw }) => {
          proofLookups += 1;
          return { ok: true, state: 'paid', providerPaymentId: `pg_${orderId}`, amountKrw };
        },
      });
      assert.equal(proofLookups, 1);
      assert.equal(proofRes.ok, false);
      assert.equal(proofRes.status, 422);
      assert.equal(proofRes.code, 'POSSESSION_PROOF_INVALID');
      assert.equal(proofRes.refundPending, false);
      assert.equal(proofRes.paymentOrderId, ordProof);
      const proofRow = await db.prepare('SELECT status, submission_id FROM authenticity_payment_orders WHERE order_id = ?').get(ordProof);
      assert.equal(proofRow?.status, 'paid');
      assert.equal(proofRow?.submission_id, null);

      // (1d) sweepStaleConfirmingPaymentOrders settles >10min orders, skips fresh, and caps at 20 per run.
      const baseMs = Date.now();
      const staleIds: string[] = [];
      for (let i = 0; i < 22; i += 1) {
        const ordId = `authpay_sb6_sw_${String(i).padStart(2, '0')}`;
        staleIds.push(ordId);
        const createdAt = new Date(baseMs - (60 - i) * 60_000).toISOString();
        const isErased = i === 18;
        const isDeleted = i === 19;
        const gSw = isErased ? 0 : await seedGarment(user, { name: `SB6 Sweep ${i}`, brand: 'Celine', category: 'bag' });
        await insertConfirmingOrder(ordId, gSw, { createdAt, erased: isErased });
        if (isDeleted) await db.prepare('DELETE FROM garments WHERE id = ?').run(gSw);
      }
      const freshId = 'authpay_sb6_sw_fresh';
      await insertConfirmingOrder(freshId, gProof, { createdAt: new Date(baseMs - 2 * 60_000).toISOString() });

      const seenSweepIds: string[] = [];
      const sweepLookup = async ({ orderId, amountKrw }: { paymentKey: string; orderId: string; amountKrw: number }) => {
        seenSweepIds.push(orderId);
        if (orderId === staleIds[20]) return { ok: false, state: 'cancelled' };
        if (orderId === staleIds[21]) return { ok: false, uncertain: true, state: 'uncertain' };
        return { ok: true, state: 'paid', providerPaymentId: `pg_${orderId}`, amountKrw };
      };
      const sweep1 = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, {
        nowMs: baseMs,
        limit: 50,
        lookupPaymentImpl: sweepLookup,
      });
      assert.equal(sweep1.checked, 20);
      assert.equal(seenSweepIds.length, 20);
      assert.equal(seenSweepIds.includes(freshId), false);
      assert.equal((await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(staleIds[0]))?.status, 'paid');
      assert.equal((await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(staleIds[18]))?.status, 'refund_pending');
      assert.equal((await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(staleIds[19]))?.status, 'refund_pending');
      assert.equal((await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(freshId))?.status, 'confirming');

      const sweep2 = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, {
        nowMs: baseMs,
        lookupPaymentImpl: sweepLookup,
      });
      assert.equal(sweep2.checked, 2);
      assert.equal((await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(staleIds[20]))?.status, 'cancelled');
      assert.equal((await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(staleIds[21]))?.status, 'confirming');
      assert.equal((await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(freshId))?.status, 'confirming');

      // (3a) Forced stale pre-lock read: competing partner_order_id commits first -> 409, no garment/credit/event write.
      const g3a = await seedGarment(user, { name: 'SB6 Race 3a', brand: 'Gucci', category: 'bag' });
      const angles3a = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, g3a, k, 'authenticity_check', 'sb6-3a')
        )
      );
      const sub3a = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: g3a,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: angles3a,
        fetchImpl: async () => {
          throw new TypeError('network down');
        },
      });
      assert.equal(sub3a.submission.status, 'submitted');
      assert.equal(sub3a.submission.partnerOrderId, null);

      const origPrepare = db.prepare.bind(db);
      let injected3a = false;
      db.prepare = ((sql: string) => {
        const stmt = origPrepare(sql);
        if (!injected3a && sql.includes('FROM authenticity_submissions') && sql.includes('submission_uid = ?')) {
          return {
            ...stmt,
            async get(...params: unknown[]) {
              const staleRow = await stmt.get(...params);
              if (staleRow && !injected3a) {
                injected3a = true;
                await origPrepare("UPDATE authenticity_submissions SET partner_order_id = 'lg_sb6_winner' WHERE id = ?").run(sub3a.submission.id);
              }
              return staleRow;
            },
          };
        }
        return stmt;
      }) as typeof db.prepare;
      let race3aRes;
      try {
        race3aRes = await authServiceMod.applyAuthenticityVerdict(db, {
          partnerId: 'legitgrails',
          externalOrderId: 'lg_sb6_loser',
          externalReferenceId: sub3a.submission.submissionUid,
          verdict: 'inconclusive',
          webhookEvent: {
            eventKey: 'legitgrails:evt_sb6_3a_loser',
            partnerId: 'legitgrails',
            externalOrderId: 'lg_sb6_loser',
            verdict: 'inconclusive',
          },
        });
      } finally {
        db.prepare = origPrepare;
      }
      assert.equal(injected3a, true);
      assert.equal(race3aRes.ok, false);
      assert.equal(race3aRes.status, 409);
      assert.equal(race3aRes.code, 'WEBHOOK_IDENTIFIER_MISMATCH');
      assert.equal((await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(g3a))?.authenticity_status, 'pending');
      assert.equal(
        (await authServiceMod.getMonthlyAuthCreditSummary(db, { userId: user.id, subscriptionTier: 'premium' })).remaining,
        0
      );
      assert.equal(
        await db.prepare('SELECT event_key FROM authenticity_webhook_events WHERE event_key = ?').get('legitgrails:evt_sb6_3a_loser'),
        undefined
      );

      // (3b) Forced stale pre-lock read: final verdict commits before additional_photos_needed -> ignored with zero side effects.
      const g3b = await seedGarment(user, { name: 'SB6 Race 3b', brand: 'Gucci', category: 'bag' });
      const angles3b = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, g3b, k, 'authenticity_check', 'sb6-3b')
        )
      );
      const co3b = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: angles3b,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: g3b,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const sub3b = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: g3b,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: angles3b,
        paymentOrderId: co3b.checkout!.orderId,
        paymentKey: 'pk_sb6_3b',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({ ok: true, providerPaymentId: `pg_${orderId}`, amountKrw }),
        fetchImpl: async () => new Response(JSON.stringify({ order_id: 'lg_sb6_3b' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      });
      let injected3b = false;
      db.prepare = ((sql: string) => {
        const stmt = origPrepare(sql);
        if (!injected3b && sql.includes('FROM authenticity_submissions') && sql.includes('id = ?')) {
          return {
            ...stmt,
            async get(...params: unknown[]) {
              const staleRow = await stmt.get(...params);
              if (staleRow && !injected3b && Number(params[0]) === sub3b.submission.id) {
                injected3b = true;
                await origPrepare("UPDATE authenticity_submissions SET status = 'authentic' WHERE id = ?").run(sub3b.submission.id);
                await origPrepare("UPDATE garments SET authenticity_status = 'authentic' WHERE id = ?").run(g3b);
              }
              return staleRow;
            },
          };
        }
        return stmt;
      }) as typeof db.prepare;
      let race3bRes;
      try {
        race3bRes = await authServiceMod.applyAuthenticityVerdict(db, {
          submissionId: sub3b.submission.id,
          verdict: 'additional_photos_needed',
          requestedAngles: ['serial_date_code'],
          webhookEvent: {
            eventKey: 'legitgrails:evt_sb6_3b_late_more',
            partnerId: 'legitgrails',
            externalOrderId: 'lg_sb6_3b',
            verdict: 'additional_photos_needed',
          },
        });
      } finally {
        db.prepare = origPrepare;
      }
      assert.equal(injected3b, true);
      assert.equal(race3bRes.ok, true);
      assert.equal(race3bRes.alreadyFinalized, true);
      assert.equal((await db.prepare('SELECT status FROM authenticity_submissions WHERE id = ?').get(sub3b.submission.id))?.status, 'authentic');
      assert.equal((await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(g3b))?.authenticity_status, 'authentic');
      assert.equal(
        await db.prepare('SELECT event_key FROM authenticity_webhook_events WHERE event_key = ?').get('legitgrails:evt_sb6_3b_late_more'),
        undefined
      );

      // (4) Final 422 failure after webhook already finalized submission as 'authentic' returns the stored final result and refundPending: false.
      const g4 = await seedGarment(user, { name: 'SB6 Dispatch 422', brand: 'Dior', category: 'bag' });
      const angles4 = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, g4, k, 'authenticity_check', 'sb6-4')
        )
      );
      const co4 = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: angles4,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: g4,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const res4 = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: g4,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: angles4,
        paymentOrderId: co4.checkout!.orderId,
        paymentKey: 'pk_sb6_4',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({ ok: true, providerPaymentId: `pg_${orderId}`, amountKrw }),
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          await authServiceMod.applyAuthenticityVerdict(db, {
            partnerId: 'legitgrails',
            externalReferenceId: String(parsed.external_reference_id || ''),
            verdict: 'authentic',
          });
          return new Response('rejected late', { status: 422 });
        },
      });
      assert.equal(res4.ok, true);
      assert.equal(res4.status, 201);
      assert.equal(res4.submission?.status, 'authentic');
      assert.equal(res4.refundPending, false);
      assert.equal(res4.paymentOrderId, co4.checkout!.orderId);
      assert.equal(
        (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(co4.checkout!.orderId))?.status,
        'paid'
      );
    } finally {
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    }
  });

  it('SB8: keeps refund_pending user_id NULL on concurrent erasure, rotates sweep via last_checked_at, and returns stored final result when webhook wins dispatch race', async () => {
    const [authServiceMod, retentionMod, { assignUserRole }, { ensureUserPersonalAndWishlistClosets }, { hashSessionToken }] =
      await Promise.all([
        import('../../server/authenticity/authenticityService.js'),
        import('../../server/authenticity/paymentOrderRetention.js'),
        import('../../server/rbac.js'),
        import('../../server/closetService.js'),
        import('../../server/sessionTokenStore.js'),
      ]);
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'sb8'].join('-');

    const seedDirectUser = async (username: string, email: string, displayName: string): Promise<TestUser> => {
      const nowIso = new Date().toISOString();
      const defaultCloset = `closet_${username}`;
      const ins = await db
        .prepare(
          `INSERT INTO users (
            username, email, password_hash, display_name, role, default_closet,
            closet_name, verification_token, verification_code, verified_at, verification_hash,
            gender, height_cm, weight_kg, body_shape, profile_completed, auth_provider,
            verify_last_sent_at, verify_send_count, verify_fail_count
          ) VALUES (?, ?, ?, ?, 'member', ?, ?, NULL, NULL, ?, ?, 'male', 175, 68, 'standard_balanced', 1, 'email', ?, 1, 0)`
        )
        .run(
          username,
          email,
          dbMod.hashPassword('Password123!'),
          displayName,
          defaultCloset,
          `${displayName}의 옷장`,
          nowIso,
          dbMod.computeVerificationHash(username, email, nowIso),
          nowIso
        );
      const userId = Number(ins.lastInsertRowid);
      await db.prepare("UPDATE users SET subscription_tier = 'premium' WHERE id = ?").run(userId);
      await assignUserRole(db, userId, 'member');
      const userRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      await ensureUserPersonalAndWishlistClosets(db, userRow);
      const token = crypto.randomBytes(32).toString('hex');
      await db
        .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
        .run(hashSessionToken(token), userId, new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
      await grantAiConsent(token);
      return { id: userId, token, email, defaultCloset };
    };

    const insertConfirmingOrder = async (
      orderId: string,
      userId: number,
      garmentId: number,
      createdAt: string
    ) => {
      await db
        .prepare(
          `INSERT INTO authenticity_payment_orders (
            order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
            provider, status, payment_key, confirm_claim_token, expires_at, created_at
          ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'toss_portone', 'confirming', ?, ?, ?, ?)`
        )
        .run(
          orderId,
          userId,
          garmentId,
          `pk_${orderId}`,
          `tok_${orderId}`,
          new Date(Date.now() + 30 * 60_000).toISOString(),
          createdAt
        );
    };

    try {
      // (1) Account erased between sweep read and refund_pending write -> event keeps user_id NULL.
      const eraseUser = await seedDirectUser('phase3_sb8_erase', 'phase3-sb8-erase@example.com', 'SB8 Erase');
      const gErase = await seedGarment(eraseUser, { name: 'SB8 Erase Bag', brand: 'Prada', category: 'bag' });
      const ordErase = `authpay_sb8_erase_${crypto.randomBytes(6).toString('hex')}`;
      await insertConfirmingOrder(ordErase, eraseUser.id, gErase, new Date(Date.now() - 20 * 60_000).toISOString());

      const origPrepare = db.prepare.bind(db);
      let erasedInjected = false;
      db.prepare = ((sql: string) => {
        const stmt = origPrepare(sql);
        if (!erasedInjected && sql.includes('SELECT id, authenticity_status FROM garments WHERE id = ?')) {
          return {
            ...stmt,
            async get(...params: unknown[]) {
              if (!erasedInjected && Number(params[0]) === gErase) {
                erasedInjected = true;
                await retentionMod.retainPaymentOrdersOnAccountErasure(
                  (q: string, ...p: unknown[]) => origPrepare(q).run(...p),
                  eraseUser.id,
                  new Date().toISOString()
                );
                await origPrepare('DELETE FROM garments WHERE id = ?').run(gErase);
                return undefined;
              }
              return stmt.get(...params);
            },
          };
        }
        return stmt;
      }) as typeof db.prepare;

      let sweepErase;
      try {
        sweepErase = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, {
          nowMs: Date.now(),
          lookupPaymentImpl: async ({ orderId, amountKrw }) =>
            orderId === ordErase
              ? { ok: true, state: 'paid', providerPaymentId: `pg_${orderId}`, amountKrw }
              : { ok: false, uncertain: true, state: 'uncertain' },
        });
      } finally {
        db.prepare = origPrepare;
      }
      assert.equal(erasedInjected, true);
      assert.equal(sweepErase.refundPending, 1);
      const erasedOrd = await db
        .prepare('SELECT status, user_id, account_erased_at FROM authenticity_payment_orders WHERE order_id = ?')
        .get(ordErase);
      assert.equal(erasedOrd?.status, 'refund_pending');
      assert.equal(Number(erasedOrd?.user_id), 0);
      assert.ok(erasedOrd?.account_erased_at);
      const erasedPaidEvt = await db
        .prepare('SELECT user_id FROM payment_events WHERE event_id = ?')
        .get(`auth_order:${ordErase}`);
      assert.equal(erasedPaidEvt?.user_id, null);
      const erasedRefundEvt = await db
        .prepare('SELECT user_id, status FROM payment_events WHERE event_id = ?')
        .get(`auth_refund_pending:${ordErase}`);
      assert.equal(erasedRefundEvt?.status, 'refund_pending');
      assert.equal(erasedRefundEvt?.user_id, null);

      // (2) 25 permanently unclear rows rotate via last_checked_at (NULL first, then oldest check) and stamp on every outcome.
      const user = await seedDirectUser('phase3_sb8', 'phase3-sb8@example.com', 'SB8 Tester');
      const gRot = await seedGarment(user, { name: 'SB8 Rotate Bag', brand: 'Celine', category: 'bag' });
      const t1 = Date.now() + 5_000;
      const t2 = t1 + 60_000;
      const t3 = t1 + 120_000;
      const rotIds: string[] = [];
      for (let i = 0; i < 25; i += 1) {
        const ordId = `authpay_sb8_rot_${String(i).padStart(2, '0')}`;
        rotIds.push(ordId);
        await insertConfirmingOrder(
          ordId,
          user.id,
          gRot,
          new Date(t1 - (120 - i) * 60_000).toISOString()
        );
      }

      const run1Ids: string[] = [];
      const sweepRun1 = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, {
        nowMs: t1,
        lookupPaymentImpl: async ({ orderId }) => {
          run1Ids.push(orderId);
          return { ok: false, uncertain: true, state: 'uncertain' };
        },
      });
      assert.equal(sweepRun1.checked, 20);
      assert.deepEqual(run1Ids, rotIds.slice(0, 20));
      assert.equal(
        (await db.prepare('SELECT last_checked_at FROM authenticity_payment_orders WHERE order_id = ?').get(rotIds[0]))?.last_checked_at,
        new Date(t1).toISOString()
      );
      assert.equal(
        (await db.prepare('SELECT last_checked_at FROM authenticity_payment_orders WHERE order_id = ?').get(rotIds[20]))?.last_checked_at,
        null
      );

      const run2Ids: string[] = [];
      const sweepRun2 = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, {
        nowMs: t2,
        lookupPaymentImpl: async ({ orderId, amountKrw }) => {
          run2Ids.push(orderId);
          if (orderId === rotIds[22]) throw new Error('lookup exploded');
          if (orderId === rotIds[23]) return { ok: false, state: 'cancelled' };
          if (orderId === rotIds[24]) return { ok: true, state: 'paid', providerPaymentId: `pg_${orderId}`, amountKrw };
          return { ok: false, uncertain: true, state: 'uncertain' };
        },
      });
      assert.equal(sweepRun2.checked, 20);
      assert.deepEqual(run2Ids.slice(0, 5), rotIds.slice(20, 25));
      for (const idx of [20, 21, 22, 23, 24]) {
        assert.equal(
          (await db.prepare('SELECT last_checked_at FROM authenticity_payment_orders WHERE order_id = ?').get(rotIds[idx]))?.last_checked_at,
          new Date(t2).toISOString()
        );
      }
      assert.equal(
        (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(rotIds[22]))?.status,
        'confirming'
      );
      assert.equal(
        (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(rotIds[23]))?.status,
        'cancelled'
      );
      assert.equal(
        (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(rotIds[24]))?.status,
        'paid'
      );

      const run3Ids: string[] = [];
      const sweepRun3 = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, {
        nowMs: t3,
        lookupPaymentImpl: async ({ orderId }) => {
          run3Ids.push(orderId);
          return { ok: false, uncertain: true, state: 'uncertain' };
        },
      });
      assert.equal(sweepRun3.checked, 20);
      assert.deepEqual(run3Ids.slice(0, 6), rotIds.slice(14, 20));

      // (3a) Unknown 503 dispatch after webhook finalized submission as 'inconclusive' (Pro credit) returns stored final result & refunded credit.
      const g3a = await seedGarment(user, { name: 'SB8 Race 503', brand: 'Dior', category: 'bag' });
      const angles3a = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, g3a, k, 'authenticity_check', 'sb8-3a')
        )
      );
      const res3a = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: g3a,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: angles3a,
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          await authServiceMod.applyAuthenticityVerdict(db, {
            partnerId: 'legitgrails',
            externalReferenceId: String(parsed.external_reference_id || ''),
            verdict: 'inconclusive',
          });
          return new Response('upstream unavailable', { status: 503 });
        },
      });
      assert.equal(res3a.ok, true);
      assert.equal(res3a.status, 201);
      assert.equal(res3a.submission?.status, 'inconclusive');
      assert.equal(res3a.proCreditsRemaining, 1);
      assert.equal(res3a.refundPending, false);
      assert.equal(res3a.paymentOrderId, null);
      assert.equal(String(res3a.submission?.verdictNotes || '').includes('확인하지 못'), false);

      // (3c) A normal partner answer after the webhook already refunded the Pro credit: the saved outcome counts, not the first one.
      const g3c = await seedGarment(user, { name: 'SB8 Race 200', brand: 'Dior', category: 'bag' });
      const angles3c = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, g3c, k, 'authenticity_check', 'sb8-3c')
        )
      );
      const res3c = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: g3c,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: angles3c,
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          await authServiceMod.applyAuthenticityVerdict(db, {
            partnerId: 'legitgrails',
            externalReferenceId: String(parsed.external_reference_id || ''),
            verdict: 'inconclusive',
          });
          return new Response(JSON.stringify({ id: 'lg_sb8_3c', order_id: 'lg_sb8_3c' }), { status: 200 });
        },
      });
      assert.equal(res3c.ok, true);
      assert.equal(res3c.status, 201);
      assert.equal(res3c.submission?.status, 'inconclusive');
      assert.equal(res3c.proCreditsRemaining, 1);
      assert.equal(res3c.refundPending, false);
      assert.equal(res3c.paymentOrderId, null);
      assert.equal(String(res3c.submission?.verdictNotes || '').includes('확인하지 못'), false);

      // (3b) Definite 422 dispatch after webhook finalized paid submission as 'inconclusive' returns stored final result & refundPending: true.
      const g3b = await seedGarment(user, { name: 'SB8 Race 422', brand: 'Gucci', category: 'bag' });
      const angles3b = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, g3b, k, 'authenticity_check', 'sb8-3b')
        )
      );
      const co3b = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        amountKrw: 19000,
        capturedAngles: angles3b,
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: g3b,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      const res3b = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: g3b,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: angles3b,
        paymentOrderId: co3b.checkout!.orderId,
        paymentKey: 'pk_sb8_3b',
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({ ok: true, providerPaymentId: `pg_${orderId}`, amountKrw }),
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { external_reference_id?: string };
          await authServiceMod.applyAuthenticityVerdict(db, {
            partnerId: 'legitgrails',
            externalReferenceId: String(parsed.external_reference_id || ''),
            verdict: 'inconclusive',
          });
          return new Response('rejected late', { status: 422 });
        },
      });
      assert.equal(res3b.ok, true);
      assert.equal(res3b.status, 201);
      assert.equal(res3b.submission?.status, 'inconclusive');
      assert.equal(res3b.refundPending, true);
      assert.equal(res3b.paymentOrderId, co3b.checkout!.orderId);
      assert.equal(
        (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(co3b.checkout!.orderId))?.status,
        'refund_pending'
      );
    } finally {
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    }
  });

  it('refuses keyless partner in production before taking a Pro credit and accepts a second distinct additional-photos webhook without event_id', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const user = await registerUser('phase3-step2@example.com', 'Step2 Verifier', true);
    const garmentId = await seedGarment(user, {
      name: 'Celine Box Bag',
      brand: 'Celine',
      category: 'bag',
      price: 4900000,
    });

    const prodAngles = await Promise.all(
      ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
        mintFreshLiveProof(user, garmentId, k, 'authenticity_check', 'prodblock')
      )
    );
    const blockedInProd = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: prodAngles,
      env: { NODE_ENV: 'production', POSSESSION_PROOF_SECRET: process.env.POSSESSION_PROOF_SECRET },
    });
    assert.equal(blockedInProd.ok, false);
    assert.equal(blockedInProd.status, 503);
    assert.equal(blockedInProd.code, 'PARTNER_UNAVAILABLE');

    const creditsAfterBlock = await authServiceMod.getMonthlyAuthCreditSummary(db, {
      userId: user.id,
      subscriptionTier: 'premium',
      role: 'member',
    });
    assert.equal(creditsAfterBlock.remaining, 1);

    // Same proofs still work outside production because the refusal happened before consumption.
    const submitRes = await fetch(`${baseUrl}/api/authenticity/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'kr_atelier_partner',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: prodAngles,
      }),
    });
    assert.equal(submitRes.status, 201);
    const submitJson = (await submitRes.json()) as { submission: { partnerOrderId: string } };
    const orderId = submitJson.submission.partnerOrderId;

    const sendSignedWebhook = async (rawBody: string) => {
      const sig = crypto.createHmac('sha256', KR_WEBHOOK_SECRET).update(rawBody).digest('hex');
      const res = await fetch(`${baseUrl}/api/authenticity/webhooks/kr_atelier_partner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Authenticity-Signature': `sha256=${sig}` },
        body: rawBody,
      });
      assert.equal(res.status, 200);
      return (await res.json()) as {
        ok: boolean;
        idempotentReplay?: boolean;
        submission?: { status: string; verdictNotes: string; requestedAdditionalAngles: string[] };
      };
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const firstMorePhotos = JSON.stringify({
      order_id: orderId,
      verdict: 'additional_photos_needed',
      requested_angles: ['brand_stamp'],
      notes: '로고 각인 사진이 흐려 다시 촬영해 주세요.',
      timestamp: nowSec,
      delivery_id: 'dlv_1',
    });
    const firstRes = await sendSignedWebhook(firstMorePhotos);
    assert.equal(firstRes.idempotentReplay, undefined);
    assert.equal(firstRes.submission?.status, 'additional_photos_needed');
    assert.deepEqual(firstRes.submission?.requestedAdditionalAngles, ['brand_stamp']);

    const retryDifferentDeliveryTime = JSON.stringify({
      order_id: orderId,
      verdict: 'additional_photos_needed',
      requested_angles: ['brand_stamp'],
      notes: '  로고 각인 사진이 흐려 다시 촬영해 주세요.  ',
      timestamp: nowSec + 1,
      delivery_id: 'dlv_2',
      attempt: 2,
    });
    const replayRes = await sendSignedWebhook(retryDifferentDeliveryTime);
    assert.equal(replayRes.idempotentReplay, true);

    const secondMorePhotos = JSON.stringify({
      order_id: orderId,
      verdict: 'additional_photos_needed',
      requested_angles: ['serial_date_code'],
      notes: '시리얼 코드 사진도 추가로 보내 주세요.',
      timestamp: nowSec + 2,
    });
    const secondRes = await sendSignedWebhook(secondMorePhotos);
    assert.equal(secondRes.idempotentReplay, undefined);
    assert.equal(secondRes.submission?.status, 'additional_photos_needed');
    assert.deepEqual(secondRes.submission?.requestedAdditionalAngles, ['serial_date_code']);
    assert.equal(secondRes.submission?.verdictNotes, '시리얼 코드 사진도 추가로 보내 주세요.');
  });

  it('Decision 10: books cross-month Pro credit refunds in the refund month (same helper as summary), refunds once, and allows remaining above plan allowance', async () => {
    const [authServiceMod, aiCredMod, proofMod, { assignUserRole }, { ensureUserPersonalAndWishlistClosets }] =
      await Promise.all([
        import('../../server/authenticity/authenticityService.js'),
        import('../../server/aiCredentialService.js'),
        import('../../server/possessionProofService.js'),
        import('../../server/rbac.js'),
        import('../../server/closetService.js'),
      ]);

    const seedProUser = async (slug: string, email: string): Promise<TestUser> => {
      const nowSeedIso = new Date().toISOString();
      const ins = await db
        .prepare(
          `INSERT INTO users (
            username, email, password_hash, display_name, role, default_closet,
            closet_name, verification_token, verification_code, verified_at, verification_hash,
            gender, height_cm, weight_kg, body_shape, profile_completed, auth_provider,
            verify_last_sent_at, verify_send_count, verify_fail_count
          ) VALUES (?, ?, ?, ?, 'member', ?, ?, NULL, NULL, ?, ?, 'male', 175, 68, 'standard_balanced', 1, 'email', ?, 1, 0)`
        )
        .run(
          slug,
          email,
          dbMod.hashPassword('Password123!'),
          slug,
          `closet_${slug}`,
          `${slug}의 옷장`,
          nowSeedIso,
          dbMod.computeVerificationHash(slug, email, nowSeedIso),
          nowSeedIso
        );
      const id = Number(ins.lastInsertRowid);
      await db.prepare("UPDATE users SET subscription_tier = 'premium' WHERE id = ?").run(id);
      await assignUserRole(db, id, 'member');
      const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      await ensureUserPersonalAndWishlistClosets(db, row);
      return { id, token: '', email, defaultCloset: `closet_${slug}` };
    };

    const mintProofAt = async (
      userObj: TestUser,
      garmentId: number,
      angleKey: string,
      nowMs: number,
      tag: string
    ) => {
      const ch = await proofMod.issueCaptureChallenge(db, {
        userId: userObj.id,
        purpose: 'authenticity_check',
        garmentId,
        nowMs,
      });
      assert.equal(ch.ok, true);
      const frameA =
        'data:image/jpeg;base64,' +
        Buffer.concat([JPEG_MAGIC, Buffer.from(`D10-A-${tag}-${angleKey}-` + 'A'.repeat(240))]).toString('base64');
      const frameB =
        'data:image/jpeg;base64,' +
        Buffer.concat([JPEG_MAGIC, Buffer.from(`D10-B-${tag}-${angleKey}-` + 'B'.repeat(240))]).toString('base64');
      const ver = await proofMod.verifyCaptureProof(db, {
        userId: userObj.id,
        challengeId: String(ch.challengeId),
        frameADataUrl: frameA,
        frameBDataUrl: frameB,
        cameraMeta: { deviceLabel: 'Back Triple Camera', liveStream: true },
        antiSpoofChecker: async () => ({ isSpoof: false, reason: null, signals: [] }),
        nowMs,
      });
      assert.equal(ver.ok, true);
      return {
        angleKey,
        imageDataUrl: frameA,
        possessionProofToken: ver.captureProofToken,
      };
    };

    const decKstEndMs = Date.parse('2026-12-31T23:59:59+09:00'); // 2026-12-31T14:59:59Z
    const janKstStartMs = Date.parse('2027-01-01T00:00:00+09:00'); // 2026-12-31T15:00:00Z
    const janUtcStartMs = Date.parse('2027-01-01T00:00:00Z'); // 2027-01-01T09:00:00+09:00
    const angleKeys = ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'];

    // 1. Verdict refund across month change books +1 into refund month (2027-01), giving remaining=2 on a 1/month plan.
    const uVerdict = await seedProUser('d10_verdict', 'd10-verdict@example.com');
    const g1 = await seedGarment(uVerdict, { name: 'D10 Bag 1', brand: 'Prada', category: 'bag' });
    const angles1 = await Promise.all(angleKeys.map((k) => mintProofAt(uVerdict, g1, k, decKstEndMs, 'v1')));
    const sub1 = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: uVerdict.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [uVerdict.defaultCloset],
      garmentId: g1,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: angles1,
      nowMs: decKstEndMs,
    });
    assert.equal(sub1.ok, true);
    assert.equal(sub1.proCreditsRemaining, 0);

    const verdictRes = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: sub1.submission.id,
      verdict: 'inconclusive',
      nowMs: janUtcStartMs,
    });
    assert.equal(verdictRes.ok, true);

    // Repeat verdict never creates a second refund.
    const replayVerdict = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: sub1.submission.id,
      verdict: 'cancelled',
      nowMs: janUtcStartMs,
    });
    assert.equal(replayVerdict.alreadyFinalized, true);

    const refundRow1 = (await db
      .prepare('SELECT period_ym, delta, reason FROM authenticity_credit_ledger WHERE submission_id = ? AND delta > 0')
      .get(sub1.submission.id)) as { period_ym: string; delta: number; reason: string };
    assert.equal(refundRow1.period_ym, aiCredMod.getCurrentPeriodYm(janUtcStartMs));
    assert.equal(refundRow1.period_ym, '2027-01');
    assert.equal(Number(refundRow1.delta), 1);

    const sumDec = await authServiceMod.getMonthlyAuthCreditSummary(db, {
      userId: uVerdict.id,
      subscriptionTier: 'premium',
      nowMs: decKstEndMs,
    });
    assert.equal(sumDec.periodYm, '2026-12');
    assert.equal(sumDec.used, 1);
    assert.equal(sumDec.remaining, 0);

    const sumJan = await authServiceMod.getMonthlyAuthCreditSummary(db, {
      userId: uVerdict.id,
      subscriptionTier: 'premium',
      nowMs: janUtcStartMs,
    });
    assert.equal(sumJan.periodYm, '2027-01');
    assert.equal(sumJan.totalAllowance, 1);
    assert.equal(sumJan.used, 0);
    assert.equal(sumJan.remaining, 2);

    // Both credits in 2027-01 are usable (2 -> 1 -> 0) and a 3rd fails with 402.
    const g2 = await seedGarment(uVerdict, { name: 'D10 Bag 2', brand: 'Prada', category: 'bag' });
    const g3 = await seedGarment(uVerdict, { name: 'D10 Bag 3', brand: 'Prada', category: 'bag' });
    const g4 = await seedGarment(uVerdict, { name: 'D10 Bag 4', brand: 'Prada', category: 'bag' });
    const sub2 = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: uVerdict.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [uVerdict.defaultCloset],
      garmentId: g2,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await Promise.all(angleKeys.map((k) => mintProofAt(uVerdict, g2, k, janUtcStartMs, 'v2'))),
      nowMs: janUtcStartMs,
    });
    assert.equal(sub2.ok, true);
    assert.equal(sub2.proCreditsRemaining, 1);
    const sub3 = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: uVerdict.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [uVerdict.defaultCloset],
      garmentId: g3,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await Promise.all(angleKeys.map((k) => mintProofAt(uVerdict, g3, k, janUtcStartMs, 'v3'))),
      nowMs: janUtcStartMs,
    });
    assert.equal(sub3.ok, true);
    assert.equal(sub3.proCreditsRemaining, 0);
    const sub4 = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: uVerdict.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [uVerdict.defaultCloset],
      garmentId: g4,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await Promise.all(angleKeys.map((k) => mintProofAt(uVerdict, g4, k, janUtcStartMs, 'v4'))),
      nowMs: janUtcStartMs,
    });
    assert.equal(sub4.ok, false);
    assert.equal(sub4.status, 402);
    assert.equal(sub4.code, 'PRO_AUTH_CREDIT_UNAVAILABLE');

    // 2. KST midnight boundary (2027-01-01T00:00:00+09:00 = 2026-12-31T15:00:00Z) follows the summary's month helper.
    const uKst = await seedProUser('d10_kst', 'd10-kst@example.com');
    const gKst = await seedGarment(uKst, { name: 'D10 KST Bag', brand: 'Celine', category: 'bag' });
    const subKst = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: uKst.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [uKst.defaultCloset],
      garmentId: gKst,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await Promise.all(angleKeys.map((k) => mintProofAt(uKst, gKst, k, decKstEndMs, 'kst'))),
      nowMs: decKstEndMs,
    });
    assert.equal(subKst.ok, true);
    const cancelKst = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: subKst.submission.id,
      verdict: 'cancelled',
      nowMs: janKstStartMs,
    });
    assert.equal(cancelKst.ok, true);
    const refundKst = (await db
      .prepare('SELECT period_ym, delta FROM authenticity_credit_ledger WHERE submission_id = ? AND delta > 0')
      .get(subKst.submission.id)) as { period_ym: string; delta: number };
    const summaryAtKstMidnight = await authServiceMod.getMonthlyAuthCreditSummary(db, {
      userId: uKst.id,
      subscriptionTier: 'premium',
      nowMs: janKstStartMs,
    });
    assert.equal(refundKst.period_ym, summaryAtKstMidnight.periodYm);
    assert.equal(refundKst.period_ym, aiCredMod.getCurrentPeriodYm(janKstStartMs));
    assert.equal(Number(refundKst.delta), 1);

    // 3. Dispatch refund across month rollover books +1 into the month it is rolled back.
    const uDisp = await seedProUser('d10_dispatch', 'd10-dispatch@example.com');
    const gDisp = await seedGarment(uDisp, { name: 'D10 Dispatch Bag', brand: 'Gucci', category: 'bag' });
    const decLastSecMs = Date.parse('2026-12-31T23:59:59Z');
    const origDateNow = Date.now;
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    let fakeNow = decLastSecMs;
    Date.now = () => fakeNow;
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'd10'].join('-');
    try {
      const dispAngles = await Promise.all(
        angleKeys.map((k) => mintProofAt(uDisp, gDisp, k, decLastSecMs, 'disp'))
      );
      const dispOutcome = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: uDisp.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [uDisp.defaultCloset],
        garmentId: gDisp,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: dispAngles,
        nowMs: decLastSecMs,
        fetchImpl: async () => {
          fakeNow = janUtcStartMs;
          return new Response('rejected', { status: 422 });
        },
      });
      assert.equal(dispOutcome.ok, false);
      const dispRefund = (await db
        .prepare(
          "SELECT period_ym, delta, reason FROM authenticity_credit_ledger WHERE user_id = ? AND reason = 'partner_dispatch_refund'"
        )
        .get(uDisp.id)) as { period_ym: string; delta: number; reason: string };
      assert.equal(dispRefund.period_ym, '2027-01');
      assert.equal(Number(dispRefund.delta), 1);

      const dispSumDec = await authServiceMod.getMonthlyAuthCreditSummary(db, {
        userId: uDisp.id,
        subscriptionTier: 'premium',
        nowMs: decLastSecMs,
      });
      assert.equal(dispSumDec.remaining, 0);
      const dispSumJan = await authServiceMod.getMonthlyAuthCreditSummary(db, {
        userId: uDisp.id,
        subscriptionTier: 'premium',
        nowMs: janUtcStartMs,
      });
      assert.equal(dispSumJan.remaining, 2);
      assert.equal(dispSumJan.totalAllowance, 1);

      await assert.rejects(() =>
        db
          .prepare(
            "INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at) VALUES (?, '2027-01', 1, 'verdict_inconclusive_refund', ?, datetime('now'))"
          )
          .run(uVerdict.id, sub1.submission.id)
      );
    } finally {
      Date.now = origDateNow;
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    }
  });

  const paymentApi = (member: TestUser, path: string, body?: object) => fetch(baseUrl + '/api' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + member.token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const bagAngles = (member: TestUser, gid: number, tag: string) => Promise.all(
    ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((key) =>
      mintFreshLiveProof(member, gid, key, 'authenticity_check', tag))
  );

  it('[UPM-AUTHGUARD-01] checks photos and quote, serializes shared checkout, recovers browser exit and reuses payment without a key', async (t) => {
    const service = await import('../../server/authenticity/authenticityService.js');
    const a = await registerUser('order-a@example.com', 'Order A', true);
    const b = await registerUser('order-b@example.com', 'Order B', true);
    const garmentId = await seedGarment(a, { category: 'bag' });
    await db.prepare("INSERT INTO closet_members (closet_id, user_id, role) SELECT id, ?, 'editor' FROM closets WHERE closet_key = ?")
      .run(b.id, a.defaultCloset);
    const frames = await Promise.all([bagAngles(a, garmentId, 'a'), bagAngles(b, garmentId, 'b')]);
    for (const field of ['LEGITGRAILS_API_KEY', 'PORTONE_STORE_ID', 'PORTONE_API_SECRET', 'TOSS_SECRET_KEY']) {
      const saved = process.env[field];
      t.after(() => {
        if (saved == null) delete process.env[field];
        else process.env[field] = saved;
      });
      process.env[field] = crypto.randomUUID();
    }
    const checkout = (u: TestUser, capturedAngles: unknown[], amountKrw = 19000) =>
      paymentApi(u, '/authenticity/checkout', { garmentId, capturedAngles, amountKrw });
    assert.equal((await checkout(a, [])).status, 400);
    assert.equal((await checkout(a, frames[0], 1)).status, 409);
    assert.equal((await paymentApi(a, '/authenticity/checkout', { garmentId, capturedAngles: frames[0] })).status, 409);
    assert.equal((await checkout(a, frames[1])).status, 403);
    const burned = await mintFreshLiveProof(a, garmentId, 'hardware_clasp', 'authenticity_check', 'preflight');
    const claim = JSON.parse(Buffer.from(burned.possessionProofToken.split('.')[1], 'base64url').toString());
    await db.prepare("UPDATE capture_proof_challenges SET status = 'consumed' WHERE challenge_id = ?").run(claim.challengeId);
    assert.equal((await checkout(a, [...frames[0].slice(0, 3), burned])).status, 409);
    const outcomes = await Promise.all([checkout(a, frames[0]), checkout(b, frames[1])]);
    assert.deepEqual(outcomes.map(r => r.status).sort(), [201, 409]);
    const index = outcomes.findIndex(r => r.status === 201);
    const [winner, other] = index ? [b, a] : [a, b];
    const { checkout: order } = await outcomes[index].json();
    const rows = await db.prepare('SELECT * FROM authenticity_payment_orders WHERE garment_id = ?').all(garmentId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].provider, 'portone');
    assert.equal(rows[0].payment_key, order.orderId);
    assert.equal(rows[0].status, 'confirming');
    const read = async (u: TestUser) => (await paymentApi(u, '/authenticity/submissions?garmentId=' + garmentId)).json();
    assert.equal((await read(other)).order, null);
    const checking = (await read(winner)).order;
    assert.equal((await paymentApi(other, '/authenticity/orders/' + order.orderId + '/refund', {})).status, 404);
    assert.equal((await paymentApi(winner, '/authenticity/orders/' + order.orderId + '/refund', {})).status, 409);
    assert.deepEqual(checking, { orderId: order.orderId, status: 'confirming', partnerId: 'legitgrails', turnaroundTier: 'standard', amountKrw: 19000 });
    const submit = (u: TestUser, capturedAngles: typeof frames[number], useProCredit: boolean) =>
      service.createAuthenticitySubmission(db, {
        user: { ...u, subscriptionTier: 'premium' }, authorizedClosets: [a.defaultCloset], garmentId,
        capturedAngles, useProCredit, paymentOrderId: useProCredit ? '' : order.orderId,
        fetchImpl: async () => Response.json({ order_id: crypto.randomUUID() }),
      });
    assert.equal((await submit(other, frames[1 - index], true)).status, 409);
    const recover = async (storeId: string) => {
      // Previous sweep cases deliberately leave more than one batch of unresolved orders.
      let lookedUp = false;
      for (let pass = 0; pass < 4 && !lookedUp; pass++) {
        await service.sweepStaleConfirmingPaymentOrders(db, {
          nowMs: Date.now() + 3600000 + pass,
          lookupPaymentImpl: async ({ orderId, amountKrw }) => {
            if (orderId !== order.orderId) return { ok: false, uncertain: true };
            lookedUp = true;
            return { ok: true, state: 'paid', providerPaymentId: orderId, currency: 'KRW', storeId, amountKrw };
          },
        });
      }
      assert.ok(lookedUp);
    };
    await recover('wrong-store');
    assert.equal((await read(winner)).order.status, 'confirming');
    await recover(process.env.PORTONE_STORE_ID!);
    assert.deepEqual((await read(winner)).order, { ...checking, status: 'paid' });
    assert.equal((await checkout(winner, frames[index])).status, 409);
    const mismatched = await service.createAuthenticitySubmission(db, {
      user: winner, authorizedClosets: [a.defaultCloset], garmentId, paymentOrderId: order.orderId,
      capturedAngles: frames[index], turnaroundTier: 'express',
    });
    assert.equal(mismatched.code, 'PAYMENT_ORDER_MISMATCH');
    assert.equal((await submit(other, frames[1 - index], true)).status, 409);
    const broken = frames[index].map(f => ({ ...f, possessionProofToken: '' }));
    assert.equal((await submit(winner, broken, false)).ok, false);
    assert.equal((await read(winner)).order.orderId, order.orderId);
    const retry = await submit(winner, frames[index], false);
    assert.equal(retry.ok, true);
    assert.equal(retry.submission.paymentOrderId, order.orderId);
    assert.equal((await checkout(other, frames[1 - index])).status, 409);
    assert.equal((await paymentApi(winner, '/authenticity/orders/' + order.orderId + '/refund', {})).status, 409);
    assert.equal((await db.prepare('SELECT * FROM authenticity_payment_orders WHERE garment_id = ?').all(garmentId)).length, 1);
  });

  it('[UPM-AUTHGUARD-01] races refund against hand-in, records one request and keeps unresolved orders through erasure', async () => {
    const service = await import('../../server/authenticity/authenticityService.js');
    const { retainPaymentOrdersOnAccountErasure } = await import('../../server/authenticity/paymentOrderRetention.js');
    const user = await registerUser('order-refund@example.com', 'Refund');
    const garmentId = await seedGarment(user, { category: 'bag' });
    const capturedAngles = await bagAngles(user, garmentId, 'refund');
    const insert = async (status: string) => {
      const id = crypto.randomUUID();
      await db.prepare(`INSERT INTO authenticity_payment_orders
        (order_id, user_id, garment_id, partner_id, amount_krw, provider, status, payment_key, expires_at)
        VALUES (?, ?, ?, 'legitgrails', 19000, 'sandbox', ?, ?, ?)`).run(id, user.id, garmentId, status, crypto.randomUUID(), new Date().toISOString());
      return id;
    };
    const orderId = await insert('paid');
    const [refund, handIn] = await Promise.all([
      service.requestAuthenticityRefund(db, { userId: user.id, orderId }),
      service.createAuthenticitySubmission(db, {
        user, authorizedClosets: [user.defaultCloset], garmentId, paymentOrderId: orderId, capturedAngles,
        env: { ...process.env, LEGITGRAILS_API_KEY: crypto.randomUUID() },
        fetchImpl: async () => Response.json({ order_id: crypto.randomUUID() }),
      }),
    ]);
    assert.equal(Number(refund.ok) + Number(handIn.ok), 1);
    const target = refund.ok ? orderId : await insert('paid');
    const request = () => paymentApi(user, '/authenticity/orders/' + target + '/refund', {});
    assert.equal((await request()).status, 200);
    assert.equal((await request()).status, 200);
    assert.equal((await db.prepare('SELECT event_id FROM payment_events WHERE order_id = ?').all(target)).length, 1);
    const refundList = await service.listAuthenticityReview(db, Date.now() + 49 * 3600000);
    assert.ok(refundList.some(r => r.number === target && r.status === 'refund_pending' && r.over48Hours));
    const confirming = await insert('confirming');
    const duplicate = await insert('confirming');
    await service.ensureAuthenticityTables(db);
    const duplicates = await service.listAuthenticityReview(db);
    assert.ok([confirming, duplicate].every(id => duplicates.some(r => r.number === id && r.status === 'payment_review')));
    await retainPaymentOrdersOnAccountErasure((q: string, ...args: unknown[]) => db.prepare(q).run(...args), user.id, new Date().toISOString());
    for (const id of [target, confirming, duplicate]) {
      const row = await db.prepare('SELECT * FROM authenticity_payment_orders WHERE order_id = ?').get(id);
      assert.equal(row.user_id, 0);
      assert.equal(row.garment_id, 0);
      assert.ok(row.account_erased_at);
      assert.equal(row.status, id === target ? 'refund_pending' : 'confirming');
    }
  });

  it('[UPM-AUTHGUARD-01] lists uncertain checks at 48h, excludes photo waits, stops once and keeps late signed verdicts private', async () => {
    const service = await import('../../server/authenticity/authenticityService.js');
    const { assignUserRole } = await import('../../server/rbac.js');
    const user = await registerUser('waiting@example.com', 'Waiting', true);
    const operator = await registerUser('review@example.com', 'Review');
    await assignUserRole(db, operator.id, 'admin');
    const hour = 3600000;
    const start = Date.now() - 49 * hour;
    const since = new Date(start).toISOString();
    const create = async (method: string, status: string) => {
      const gid = await seedGarment(user);
      const uid = crypto.randomUUID();
      const order = method === 'paid_order' ? crypto.randomUUID() : null;
      const result = await db.prepare(`INSERT INTO authenticity_submissions
        (submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode, payment_method, payment_order_id,
         charged_krw, period_ym, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'kr_atelier_partner', 'live', ?, ?, ?, '2026-12', ?, ?, ?)`)
        .run(uid, user.id, gid, user.defaultCloset, method, order, order ? 19000 : 0, status, since, since);
      const id = Number(result.lastInsertRowid);
      await db.prepare("UPDATE garments SET authenticity_status = 'pending', authenticity_submission_id = ? WHERE id = ?").run(id, gid);
      if (order) await db.prepare(`INSERT INTO authenticity_payment_orders
        (order_id, user_id, garment_id, partner_id, amount_krw, status, payment_key, submission_id, expires_at, paid_at)
        VALUES (?, ?, ?, 'kr_atelier_partner', 19000, 'paid', ?, ?, ?, ?)`)
        .run(order, user.id, gid, crypto.randomUUID(), id, since, since);
      else await db.prepare("INSERT INTO authenticity_credit_ledger(user_id,period_ym,delta,reason,submission_id) VALUES (?, '2026-12', -1, 'authenticity_submission', ?)").run(user.id, id);
      return { gid, uid, id, order };
    };
    const paid = await create('paid_order', 'submitted');
    const credit = await create('pro_monthly_credit', 'in_review');
    // The member has 1 monthly credit; use a paid order for the photo-wait case so stopping `credit` restores it.
    const photos = await create('paid_order', 'additional_photos_needed');
    const review = '/admin/authenticity/review';
    assert.equal((await paymentApi(user, review)).status, 403);
    const list = async () => {
      const res = await paymentApi(operator, review);
      assert.equal(res.status, 200);
      const { items } = await res.json();
      for (const row of items) {
        assert.ok(Object.keys(row).every(k => ['number', 'status', 'since', 'over48Hours', 'verdict'].includes(k)));
      }
      return items as Array<{ number: string; status: string; since: string; over48Hours: boolean; verdict?: string }>;
    };
    const before = await service.listAuthenticityReview(db, start + 48 * hour - 1);
    assert.ok(!before.some((r) => r.number === paid.uid));
    const exact = await service.listAuthenticityReview(db, start + 48 * hour);
    assert.ok(exact.some((r) => r.number === paid.uid && !r.over48Hours));
    const waiting = await list();
    assert.ok(waiting.some(r => r.number === paid.uid && r.status === 'needs_person' && r.over48Hours));
    assert.ok(!waiting.some(r => r.number === photos.uid));
    const stop = (id: number, owner = user) => paymentApi(owner, '/authenticity/submissions/' + id + '/stop-waiting', {});
    assert.equal((await stop(photos.id)).status, 409);
    assert.equal((await stop(paid.id, operator)).status, 404);
    const early = await service.stopWaitingForAuthenticity(db, { userId: user.id, submissionId: paid.id, nowMs: start + 48 * hour - 1 });
    assert.equal(early.status, 409);
    for (const sub of [paid, credit]) {
      const detail = await paymentApi(user, '/authenticity/submissions/' + sub.id);
      assert.equal((await detail.json()).submission.needsPerson, true);
      for (let i = 0; i < 2; i++) {
        const result = await stop(sub.id);
        assert.equal(result.status, 200);
        const { submission } = await result.json();
        assert.equal(submission.status, 'cancelled');
        if (sub.order) assert.equal(submission.paymentStatus, 'refund_pending');
      }
      assert.equal((await db.prepare('SELECT authenticity_submission_id FROM garments WHERE id = ?').get(sub.gid)).authenticity_submission_id, null);
    }
    assert.equal((await db.prepare('SELECT id FROM authenticity_credit_ledger WHERE submission_id = ? AND delta = 1').all(credit.id)).length, 1);
    const raw = JSON.stringify({ external_reference_id: paid.uid, event_id: crypto.randomUUID(), verdict: '정품' });
    const signed = crypto.createHmac('sha256', KR_WEBHOOK_SECRET).update(raw).digest('hex');
    for (let i = 0; i < 2; i++) {
      const res = await fetch(baseUrl + '/api/authenticity/webhooks/kr_atelier_partner', {
        method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'X-Authenticity-Signature': signed },
      });
      assert.equal(res.status, 200);
    }
    const after = await list();
    assert.deepEqual(after.map(r => r.since), after.map(r => r.since).sort());
    assert.equal(after.filter(r => r.number === paid.uid && r.status === 'late_verdict' && r.verdict === 'authentic').length, 1);
    assert.ok(after.some(r => r.number === paid.order && r.status === 'refund_pending' && !r.over48Hours));
    const check = await db.prepare('SELECT * FROM authenticity_submissions WHERE id = ?').get(paid.id);
    assert.equal(check.status, 'cancelled');
    assert.equal(check.certificate_code, null);
    assert.equal((await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(paid.gid)).authenticity_status, 'unverified');
    assert.equal((await db.prepare('SELECT * FROM payment_events WHERE order_id = ?').all(paid.order)).length, 1);
    const cancelled = await paymentApi(user, '/authenticity/submissions/' + paid.id);
    const record = (await cancelled.json()).submission;
    assert.equal(record.paymentStatus, 'refund_pending');
    assert.equal(record.verdictConfidence, null);
    assert.ok(!Object.hasOwn(record, 'verdict') && !Object.hasOwn(record, 'paymentKey'));
    await db.prepare("UPDATE authenticity_payment_orders SET status = 'refunded' WHERE order_id = ?").run(paid.order);
    const confirmed = await paymentApi(user, '/authenticity/submissions/' + paid.id);
    assert.equal((await confirmed.json()).submission.paymentStatus, 'refunded');
    assert.ok(!(await list()).some(r => r.number === paid.order));
    const captures = await Promise.all(['front_overall', 'brand_neck_label', 'care_wash_tag', 'stitching_hardware']
      .map(key => mintFreshLiveProof(user, paid.gid, key, 'authenticity_check', 'after-stop')));
    const next = await paymentApi(user, '/authenticity/submissions', {
      garmentId: paid.gid, capturedAngles: captures, useProCredit: true,
    });
    assert.equal(next.status, 201);
    const nextId = (await next.json()).submission.id;
    assert.equal((await stop(paid.id)).status, 200);
    assert.equal((await db.prepare('SELECT authenticity_submission_id FROM garments WHERE id = ?').get(paid.gid)).authenticity_submission_id, nextId);
    const noScore = await service.applyAuthenticityVerdict(db, { submissionId: nextId, verdict: 'authentic' });
    assert.equal(noScore.submission.verdictConfidence, null);
  });

  it('[UPM-AUTHGUARD-01] starts safely on legacy SQLite and Postgres DBs with duplicate open checks and orders without deleting rows', async () => {
    const [{ createDatabaseAdapter, createPostgresAdapterFromPool }, service] = await Promise.all([
      import('../../server/dbAdapter.js'),
      import('../../server/authenticity/authenticityService.js'),
    ]);
    const legacyDbPath = path.join(tmpDir, 'legacy-duplicates.db');
    const { db: legacyDb, closeAndFlush } = await createDatabaseAdapter({
      dbPath: legacyDbPath,
      forceSqlJs: true,
    });
    try {
      await legacyDb.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          default_closet TEXT DEFAULT 'closet_legacy',
          subscription_tier TEXT NOT NULL DEFAULT 'free',
          role TEXT NOT NULL DEFAULT 'member'
        );
        CREATE TABLE closets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          closet_key TEXT UNIQUE NOT NULL,
          closet_type TEXT NOT NULL DEFAULT 'personal',
          name TEXT NOT NULL,
          created_by_user_id INTEGER DEFAULT NULL
        );
        CREATE TABLE closet_members (
          closet_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          role TEXT NOT NULL DEFAULT 'editor',
          PRIMARY KEY (closet_id, user_id)
        );
        CREATE TABLE garments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          closet_owner TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT 'Legacy Bag',
          category TEXT NOT NULL DEFAULT 'bag',
          subcategory TEXT NOT NULL DEFAULT 'bag',
          authenticity_status TEXT DEFAULT 'unverified',
          authenticity_partner TEXT DEFAULT NULL,
          authenticity_submission_id INTEGER DEFAULT NULL
        );
        CREATE TABLE authenticity_submissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          submission_uid TEXT NOT NULL UNIQUE,
          user_id INTEGER NOT NULL,
          garment_id INTEGER NOT NULL,
          closet_owner TEXT NOT NULL,
          partner_id TEXT NOT NULL,
          partner_mode TEXT NOT NULL DEFAULT 'sandbox',
          partner_order_id TEXT DEFAULT NULL,
          turnaround_tier TEXT NOT NULL DEFAULT 'standard',
          payment_method TEXT NOT NULL DEFAULT 'sandbox_preview',
          charged_krw INTEGER NOT NULL DEFAULT 0,
          discount_krw INTEGER NOT NULL DEFAULT 0,
          period_ym TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'submitted',
          verdict_confidence INTEGER DEFAULT NULL,
          verdict_notes TEXT DEFAULT NULL,
          certificate_code TEXT DEFAULT NULL,
          certificate_sha256 TEXT DEFAULT NULL,
          captured_angles_json TEXT NOT NULL DEFAULT '[]',
          possession_proof_ids_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          completed_at TEXT DEFAULT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE authenticity_payment_orders (
          order_id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          garment_id INTEGER NOT NULL,
          partner_id TEXT NOT NULL,
          turnaround_tier TEXT NOT NULL DEFAULT 'standard',
          amount_krw INTEGER NOT NULL DEFAULT 0,
          discount_krw INTEGER NOT NULL DEFAULT 0,
          perk_applied TEXT DEFAULT NULL,
          provider TEXT NOT NULL DEFAULT 'toss_portone',
          status TEXT NOT NULL DEFAULT 'pending',
          payment_key TEXT DEFAULT NULL,
          provider_payment_id TEXT DEFAULT NULL,
          submission_id INTEGER DEFAULT NULL,
          expires_at TEXT NOT NULL,
          paid_at TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      const userRes = await legacyDb
        .prepare("INSERT INTO users (username, default_closet, subscription_tier, role) VALUES ('legacy_u', 'closet_legacy', 'premium', 'member')")
        .run();
      const userId = Number(userRes.lastInsertRowid);
      const closetRes = await legacyDb
        .prepare("INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES ('closet_legacy', 'personal', 'Legacy', ?)")
        .run(userId);
      await legacyDb
        .prepare("INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, 'owner')")
        .run(Number(closetRes.lastInsertRowid), userId);
      const garmentRes = await legacyDb
        .prepare("INSERT INTO garments (closet_owner) VALUES ('closet_legacy')")
        .run();
      const garmentId = Number(garmentRes.lastInsertRowid);
      const nowIso = new Date().toISOString();
      await legacyDb
        .prepare(
          `INSERT INTO authenticity_submissions (submission_uid, user_id, garment_id, closet_owner, partner_id, period_ym, status, created_at, updated_at)
           VALUES ('legacy_sub_1', ?, ?, 'closet_legacy', 'legitgrails', '2026-12', 'submitted', ?, ?),
                  ('legacy_sub_2', ?, ?, 'closet_legacy', 'legitgrails', '2026-12', 'in_review', ?, ?)`
        )
        .run(userId, garmentId, nowIso, nowIso, userId, garmentId, nowIso, nowIso);
      await legacyDb
        .prepare(
          `INSERT INTO authenticity_payment_orders (order_id, user_id, garment_id, partner_id, amount_krw, status, expires_at, created_at)
           VALUES ('legacy_ord_1', ?, ?, 'legitgrails', 19000, 'confirming', ?, ?),
                  ('legacy_ord_2', ?, ?, 'legitgrails', 19000, 'confirming', ?, ?)`
        )
        .run(userId, garmentId, nowIso, nowIso, userId, garmentId, nowIso, nowIso);

      await service.ensureAuthenticityTables(legacyDb);
      await service.ensureAuthenticityTables(legacyDb);

      const subCount = await legacyDb
        .prepare('SELECT COUNT(*) AS cnt FROM authenticity_submissions WHERE garment_id = ?')
        .get(garmentId);
      const ordCount = await legacyDb
        .prepare('SELECT COUNT(*) AS cnt FROM authenticity_payment_orders WHERE garment_id = ?')
        .get(garmentId);
      assert.equal(Number(subCount?.cnt), 2);
      assert.equal(Number(ordCount?.cnt), 2);

      const uniqueIdx = await legacyDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_auth_submissions_active_garment'")
        .get();
      assert.equal(uniqueIdx, undefined);

      // Writes still enforce one open check / one open payment order per garment without the unique index.
      const blockedBySub = await service.createAuthenticityCheckoutOrder(legacyDb, {
        user: { id: userId, role: 'member', defaultCloset: 'closet_legacy' },
        authorizedClosets: ['closet_legacy'],
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        amountKrw: 19000,
        capturedAngles: [],
      });
      assert.equal(blockedBySub.ok, false);
      assert.equal(blockedBySub.status, 409);
      assert.equal(blockedBySub.code, 'SUBMISSION_IN_PROGRESS');

      await legacyDb
        .prepare("UPDATE authenticity_submissions SET status = 'cancelled' WHERE garment_id = ?")
        .run(garmentId);
      const blockedByOrder = await service.createAuthenticityCheckoutOrder(legacyDb, {
        user: { id: userId, role: 'member', defaultCloset: 'closet_legacy' },
        authorizedClosets: ['closet_legacy'],
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        amountKrw: 19000,
        capturedAngles: [],
      });
      assert.equal(blockedByOrder.ok, false);
      assert.equal(blockedByOrder.status, 409);
      assert.equal(blockedByOrder.code, 'PAYMENT_IN_PROGRESS');

      const review = await service.listAuthenticityReview(legacyDb);
      assert.ok(
        ['legacy_ord_1', 'legacy_ord_2'].every((id) =>
          review.some((r) => r.number === id && r.status === 'payment_review')
        )
      );
    } finally {
      closeAndFlush();
    }

    const pgQueries: string[] = [];
    const { db: fakePgDb } = createPostgresAdapterFromPool({
      async query(sql: string) {
        pgQueries.push(sql);
        if (/HAVING\s+COUNT\(\*\)\s*>\s*1/i.test(sql)) {
          return { rows: [{ dup: 1 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    });
    await service.ensureAuthenticityTables(fakePgDb);
    assert.ok(pgQueries.some((q) => /HAVING\s+COUNT\(\*\)\s*>\s*1/i.test(q)));
    assert.ok(
      !pgQueries.some((q) =>
        /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_auth_submissions_active_garment/i.test(q)
      )
    );
    assert.ok(!pgQueries.some((q) => /^\s*DELETE\b/i.test(q)));
  });

  it('[UPM-AUTHGUARD-01] marks paid orders for unattached or unfinished checks refund_pending on account erasure and leaves final checks paid', async () => {
    const service = await import('../../server/authenticity/authenticityService.js');
    const user = await registerUser('erase-paid@example.com', 'Erase Paid', true);
    const nowIso = new Date().toISOString();
    const insertOrder = async (garmentId: number, submissionId: number | null) => {
      const id = `authpay_erase_${crypto.randomBytes(6).toString('hex')}`;
      await db.prepare(`INSERT INTO authenticity_payment_orders
        (order_id, user_id, garment_id, partner_id, amount_krw, provider, status, payment_key, submission_id, expires_at, paid_at, created_at)
        VALUES (?, ?, ?, 'legitgrails', 19000, 'sandbox', 'paid', ?, ?, ?, ?, ?)`)
        .run(id, user.id, garmentId, `pk_${id}`, submissionId, nowIso, nowIso, nowIso);
      return id;
    };
    const insertSub = async (garmentId: number, status: string) => {
      const uid = `auth_erase_${crypto.randomBytes(6).toString('hex')}`;
      const res = await db.prepare(`INSERT INTO authenticity_submissions
        (submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode, payment_method, charged_krw, period_ym, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'legitgrails', 'sandbox', 'paid_order', 19000, '2026-12', ?, ?, ?)`)
        .run(uid, user.id, garmentId, user.defaultCloset, status, nowIso, nowIso);
      return Number(res.lastInsertRowid);
    };
    const gUnattached = await seedGarment(user, { category: 'bag' });
    const gInReview = await seedGarment(user, { category: 'bag' });
    const gMorePhotos = await seedGarment(user, { category: 'bag' });
    const gDangling = await seedGarment(user, { category: 'bag' });
    const gFinal = await seedGarment(user, { category: 'bag' });
    const unattachedId = await insertOrder(gUnattached, null);
    const inReviewId = await insertOrder(gInReview, await insertSub(gInReview, 'in_review'));
    const morePhotosId = await insertOrder(gMorePhotos, await insertSub(gMorePhotos, 'additional_photos_needed'));
    const danglingId = await insertOrder(gDangling, 999999);
    const finalId = await insertOrder(gFinal, await insertSub(gFinal, 'authentic'));

    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(await deletionBody(baseUrl, user.token)),
    });
    assert.equal(delRes.status, 200);

    for (const orderId of [unattachedId, inReviewId, morePhotosId, danglingId]) {
      const row = await db.prepare('SELECT * FROM authenticity_payment_orders WHERE order_id = ?').get(orderId);
      assert.equal(row.status, 'refund_pending');
      assert.equal(Number(row.user_id), 0);
      assert.equal(Number(row.garment_id), 0);
      assert.equal(row.submission_id, null);
      assert.equal(row.check_finished_at, null);
      assert.ok(row.account_erased_at);
      const ev = await db.prepare('SELECT * FROM payment_events WHERE event_id = ?').get(`auth_refund_pending:${orderId}`);
      assert.ok(ev);
      assert.equal(ev.user_id, null);
      assert.equal(ev.status, 'refund_pending');
      assert.ok(ev.processed_at);
      assert.equal(ev.payload_json, null);
    }

    const finalRow = await db.prepare('SELECT * FROM authenticity_payment_orders WHERE order_id = ?').get(finalId);
    assert.equal(finalRow.status, 'paid');
    assert.equal(Number(finalRow.user_id), 0);
    assert.equal(Number(finalRow.garment_id), 0);
    assert.equal(finalRow.submission_id, null);
    assert.ok(finalRow.check_finished_at);
    assert.equal(
      await db.prepare('SELECT event_id FROM payment_events WHERE event_id = ?').get(`auth_refund_pending:${finalId}`),
      undefined
    );

    const review = await service.listAuthenticityReview(db);
    for (const orderId of [unattachedId, inReviewId, morePhotosId, danglingId]) {
      assert.ok(review.some((r) => r.number === orderId && r.status === 'refund_pending' && r.since));
    }
    assert.ok(!review.some((r) => r.number === finalId));
  });

  it('[UPM-AUTHGUARD-01] locks orders on Postgres erasure, handles both confirming/erasure orderings, and surfaces erased paid orders missing check_finished_at', async () => {
    const [{ createPostgresAdapterFromPool }, retentionMod, service] = await Promise.all([
      import('../../server/dbAdapter.js'),
      import('../../server/authenticity/paymentOrderRetention.js'),
      import('../../server/authenticity/authenticityService.js'),
    ]);

    const pgQueries: string[] = [];
    const { db: fakePgDb } = createPostgresAdapterFromPool({
      async query(sql: string) {
        pgQueries.push(sql);
        return { rows: [], rowCount: 0 };
      },
    });
    const nowIso = new Date().toISOString();
    await retentionMod.retainPaymentOrdersOnAccountErasure(
      (sql: string, ...params: unknown[]) => fakePgDb.prepare(sql).run(...params),
      42,
      nowIso,
      { isPostgres: true }
    );
    assert.match(
      pgQueries[0],
      /SELECT\s+order_id\s+FROM\s+authenticity_payment_orders\s+WHERE\s+user_id\s*=\s*\$1\s+ORDER\s+BY\s+order_id\s+FOR\s+UPDATE/i
    );
    assert.ok(pgQueries.some((q) => /check_finished_at/i.test(q) && /THEN\s+'refund_pending'/i.test(q)));

    const user = await registerUser('race-erasure@example.com', 'Race Erasure', true);
    const oldCreated = new Date(Date.now() - 20 * 60_000).toISOString();
    const insertConfirming = async (garmentId: number) => {
      const id = `authpay_race_${crypto.randomBytes(6).toString('hex')}`;
      await db.prepare(`INSERT INTO authenticity_payment_orders
        (order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw, provider, status, payment_key, confirm_claim_token, expires_at, created_at)
        VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'toss_portone', 'confirming', ?, ?, ?, ?)`)
        .run(id, user.id, garmentId, `pk_${id}`, `tok_${id}`, nowIso, oldCreated);
      return id;
    };

    // Order A: erasure commits before confirming settles -> confirmation sees erased row and ends refund_pending.
    const gA = await seedGarment(user, { category: 'bag' });
    const ordA = await insertConfirming(gA);
    await retentionMod.retainPaymentOrdersOnAccountErasure(
      (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params),
      user.id,
      nowIso
    );
    let settledA = false;
    for (let pass = 0; pass < 5 && !settledA; pass += 1) {
      await service.sweepStaleConfirmingPaymentOrders(db, {
        nowMs: Date.now() + pass,
        lookupPaymentImpl: async ({ orderId, amountKrw }) => {
          if (orderId !== ordA) return { ok: false, uncertain: true };
          settledA = true;
          return { ok: true, state: 'paid', providerPaymentId: `pg_${orderId}`, amountKrw };
        },
      });
    }
    assert.equal(settledA, true);
    const rowA = await db.prepare('SELECT status, user_id, account_erased_at, check_finished_at FROM authenticity_payment_orders WHERE order_id = ?').get(ordA);
    assert.equal(rowA.status, 'refund_pending');
    assert.equal(Number(rowA.user_id), 0);
    assert.ok(rowA.account_erased_at);
    assert.equal(rowA.check_finished_at, null);
    assert.equal((await db.prepare('SELECT user_id FROM payment_events WHERE event_id = ?').get(`auth_order:${ordA}`)).user_id, null);
    assert.equal((await db.prepare('SELECT user_id FROM payment_events WHERE event_id = ?').get(`auth_refund_pending:${ordA}`)).user_id, null);

    // Order B: confirming commits paid before erasure runs -> erasure flags refund_pending and clears owner.
    const userB = await registerUser('race-erasure-b@example.com', 'Race Erasure B', true);
    const gB = await seedGarment(userB, { category: 'bag' });
    const ordB = `authpay_raceb_${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`INSERT INTO authenticity_payment_orders
      (order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw, provider, status, payment_key, confirm_claim_token, expires_at, created_at)
      VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'toss_portone', 'confirming', ?, ?, ?, ?)`)
      .run(ordB, userB.id, gB, `pk_${ordB}`, `tok_${ordB}`, nowIso, new Date(Date.now() - 40 * 60_000).toISOString());
    const origPrepare = db.prepare.bind(db);
    let injectedB = false;
    db.prepare = ((sql: string) => {
      const stmt = origPrepare(sql);
      if (!injectedB && sql.includes('SELECT id, authenticity_status FROM garments WHERE id = ?')) {
        return {
          ...stmt,
          async get(...params: unknown[]) {
            if (!injectedB && Number(params[0]) === gB) {
              injectedB = true;
              await retentionMod.retainPaymentOrdersOnAccountErasure(
                (q: string, ...p: unknown[]) => origPrepare(q).run(...p),
                userB.id,
                nowIso
              );
              return undefined;
            }
            return stmt.get(...params);
          },
        };
      }
      return stmt;
    }) as typeof db.prepare;
    try {
      let seenB = false;
      for (let pass = 0; pass < 5 && !seenB; pass += 1) {
        await service.sweepStaleConfirmingPaymentOrders(db, {
          nowMs: Date.now() + 1000 + pass,
          lookupPaymentImpl: async ({ orderId, amountKrw }) => {
            if (orderId !== ordB) return { ok: false, uncertain: true };
            seenB = true;
            return { ok: true, state: 'paid', providerPaymentId: `pg_${orderId}`, amountKrw };
          },
        });
      }
      assert.equal(seenB, true);
    } finally {
      db.prepare = origPrepare;
    }
    assert.equal(injectedB, true);
    const rowB = await db.prepare('SELECT status, user_id, garment_id, account_erased_at, check_finished_at FROM authenticity_payment_orders WHERE order_id = ?').get(ordB);
    assert.equal(rowB.status, 'refund_pending');
    assert.equal(Number(rowB.user_id), 0);
    assert.equal(Number(rowB.garment_id), 0);
    assert.ok(rowB.account_erased_at);
    assert.equal(rowB.check_finished_at, null);

    // Second net: an erased paid order with check_finished_at NULL still surfaces as payment_review; one with check_finished_at does not.
    const erasedUnfinishedId = `authpay_erased_open_${crypto.randomBytes(6).toString('hex')}`;
    const erasedFinishedId = `authpay_erased_done_${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`INSERT INTO authenticity_payment_orders
      (order_id, user_id, garment_id, partner_id, amount_krw, provider, status, expires_at, paid_at, created_at, account_erased_at, check_finished_at)
      VALUES (?, 0, 0, 'legitgrails', 19000, 'sandbox', 'paid', ?, ?, ?, ?, NULL),
             (?, 0, 0, 'legitgrails', 19000, 'sandbox', 'paid', ?, ?, ?, ?, ?)`)
      .run(erasedUnfinishedId, nowIso, nowIso, nowIso, nowIso, erasedFinishedId, nowIso, nowIso, nowIso, nowIso, nowIso);
    const review = await service.listAuthenticityReview(db);
    assert.ok(review.some((r) => r.number === erasedUnfinishedId && r.status === 'payment_review' && r.since === nowIso));
    assert.ok(!review.some((r) => r.number === erasedFinishedId));
  });

  it('[UPM-AUTHGUARD-01] lists unattached paid orders as payment_review with paid_at when the garment is gone or payer left the closet', async () => {
    const service = await import('../../server/authenticity/authenticityService.js');
    const owner = await registerUser('orphan-owner@example.com', 'Orphan Owner');
    const payer = await registerUser('orphan-payer@example.com', 'Orphan Payer');
    await db.prepare("INSERT INTO closet_members (closet_id, user_id, role) SELECT id, ?, 'editor' FROM closets WHERE closet_key = ?")
      .run(payer.id, owner.defaultCloset);
    const gDeleted = await seedGarment(payer, { category: 'bag' });
    const gLeft = await seedGarment(owner, { category: 'bag' });
    const gStill = await seedGarment(payer, { category: 'bag' });
    const nowMs = Date.now();
    const deletedPaidAt = new Date(nowMs - 50 * 3600000).toISOString();
    const leftPaidAt = new Date(nowMs - 10 * 3600000).toISOString();
    const oldCreatedAt = new Date(nowMs - 50 * 3600000).toISOString();
    const recentCreatedAt = new Date(nowMs - 1 * 3600000).toISOString();
    const insertPaid = async (garmentId: number, paidAt: string, createdAt: string) => {
      const id = `authpay_orphan_${crypto.randomBytes(6).toString('hex')}`;
      await db.prepare(`INSERT INTO authenticity_payment_orders
        (order_id, user_id, garment_id, partner_id, amount_krw, provider, status, payment_key, expires_at, paid_at, created_at)
        VALUES (?, ?, ?, 'legitgrails', 19000, 'sandbox', 'paid', ?, ?, ?, ?)`)
        .run(id, payer.id, garmentId, `pk_${id}`, recentCreatedAt, paidAt, createdAt);
      return id;
    };
    const deletedOrderId = await insertPaid(gDeleted, deletedPaidAt, recentCreatedAt);
    const leftOrderId = await insertPaid(gLeft, leftPaidAt, oldCreatedAt);
    const stillOrderId = await insertPaid(gStill, recentCreatedAt, recentCreatedAt);

    await db.prepare('DELETE FROM garments WHERE id = ?').run(gDeleted);
    await db.prepare('DELETE FROM closet_members WHERE user_id = ? AND closet_id IN (SELECT id FROM closets WHERE closet_key = ?)')
      .run(payer.id, owner.defaultCloset);

    const review = await service.listAuthenticityReview(db, nowMs);
    for (const row of review) {
      assert.ok(Object.keys(row).every((k) => ['number', 'status', 'since', 'over48Hours', 'verdict'].includes(k)));
    }
    assert.ok(review.some((r) => r.number === deletedOrderId && r.status === 'payment_review' && r.since === deletedPaidAt && r.over48Hours));
    assert.ok(review.some((r) => r.number === leftOrderId && r.status === 'payment_review' && r.since === leftPaidAt && !r.over48Hours));
    assert.ok(!review.some((r) => r.number === stillOrderId));
    for (const id of [deletedOrderId, leftOrderId, stillOrderId]) {
      assert.equal((await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(id)).status, 'paid');
    }
  });

  it('[UPM-AUTHGUARD-01] blocks mismatched test/store orders, shows unusable real orders until refunded, rejects sandbox in production, and unblocks live checkout past old test orders', async (t) => {
    const service = await import('../../server/authenticity/authenticityService.js');
    const user = await registerUser('mode-guard@example.com', 'Mode Guard', true);
    const g1 = await seedGarment(user, { category: 'bag' });
    const g2 = await seedGarment(user, { category: 'bag' });
    const gToss = await seedGarment(user, { category: 'bag' });
    const g1Angles = await bagAngles(user, g1, 'mode-g1');
    const g2Angles = await bagAngles(user, g2, 'mode-g2');
    const gTossAngles = await bagAngles(user, gToss, 'mode-gtoss');
    const nowIso = new Date().toISOString();

    const sbxOrderId = `authpay_sbx_${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`INSERT INTO authenticity_payment_orders
      (order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, provider, store_id, status, payment_key, expires_at, paid_at, created_at)
      VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 'sandbox', NULL, 'paid', ?, ?, ?, ?)`)
      .run(sbxOrderId, user.id, g1, `pk_${sbxOrderId}`, nowIso, nowIso, nowIso);
    const wrongStoreOrderId = `authpay_store_${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`INSERT INTO authenticity_payment_orders
      (order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, provider, store_id, status, payment_key, expires_at, paid_at, created_at)
      VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 'portone', 'store-other', 'paid', ?, ?, ?, ?)`)
      .run(wrongStoreOrderId, user.id, g2, wrongStoreOrderId, nowIso, nowIso, nowIso);
    const tossOrderId = `authpay_toss_${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`INSERT INTO authenticity_payment_orders
      (order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, provider, store_id, status, payment_key, expires_at, paid_at, created_at)
      VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 'toss_portone', 'store-live-1', 'paid', ?, ?, ?, ?)`)
      .run(tossOrderId, user.id, gToss, `pk_${tossOrderId}`, nowIso, nowIso, nowIso);

    // Outside live mode, the sandbox order is reusable and real mismatched orders stay visible as unusable.
    assert.deepEqual(await service.getMemberCheckOrder(db, { userId: user.id, garmentId: g1 }), {
      orderId: sbxOrderId, partnerId: 'legitgrails', turnaroundTier: 'standard', amountKrw: 19000, status: 'paid',
    });
    assert.deepEqual(await service.getMemberCheckOrder(db, { userId: user.id, garmentId: g2 }), {
      orderId: wrongStoreOrderId, partnerId: 'legitgrails', turnaroundTier: 'standard', amountKrw: 19000, status: 'paid', unusable: true,
    });
    const sandboxReview = await service.listAuthenticityReview(db);
    assert.ok(!sandboxReview.some((r) => r.number === sbxOrderId));
    assert.ok(sandboxReview.some((r) => r.number === wrongStoreOrderId && r.status === 'payment_review' && r.since === nowIso));

    const savedEnv: Record<string, string | undefined> = {};
    for (const key of ['NODE_ENV', 'ALLOW_BILLING_SANDBOX', 'LEGITGRAILS_API_KEY', 'PORTONE_STORE_ID', 'PORTONE_API_SECRET', 'TOSS_SECRET_KEY']) {
      savedEnv[key] = process.env[key];
    }
    t.after(() => {
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    });
    delete process.env.TOSS_SECRET_KEY;
    process.env.LEGITGRAILS_API_KEY = crypto.randomUUID();
    process.env.PORTONE_STORE_ID = 'store-live-1';
    process.env.PORTONE_API_SECRET = crypto.randomUUID();

    // In live mode, old test orders stay hidden while mismatched real orders remain visible as unusable and listed for operators.
    assert.equal(await service.getMemberCheckOrder(db, { userId: user.id, garmentId: g1 }), null);
    assert.equal((await service.getMemberCheckOrder(db, { userId: user.id, garmentId: g2 }))?.unusable, true);
    assert.equal((await service.getMemberCheckOrder(db, { userId: user.id, garmentId: gToss }))?.unusable, true);
    const liveReview = await service.listAuthenticityReview(db);
    assert.ok(!liveReview.some((r) => r.number === sbxOrderId));
    assert.ok(liveReview.some((r) => r.number === wrongStoreOrderId && r.status === 'payment_review' && r.since === nowIso));
    assert.ok(liveReview.some((r) => r.number === tossOrderId && r.status === 'payment_review' && r.since === nowIso));

    for (const [gid, orderId, angles] of [
      [g1, sbxOrderId, g1Angles],
      [g2, wrongStoreOrderId, g2Angles],
      [gToss, tossOrderId, gTossAngles],
    ] as const) {
      const denied = await service.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gid,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: angles,
        paymentOrderId: orderId,
      });
      assert.equal(denied.ok, false);
      assert.equal(denied.status, 409);
      assert.equal(denied.code, 'PAYMENT_ORDER_MODE_MISMATCH');
      assert.ok('error' in denied && denied.error && 'errorEn' in denied && denied.errorEn);
      assert.doesNotMatch(String(denied.error) + ' ' + String(denied.errorEn), /자동 환불|auto.refund|refunded/i);
      const row = await db.prepare('SELECT status, submission_id FROM authenticity_payment_orders WHERE order_id = ?').get(orderId);
      assert.equal(row.status, 'paid');
      assert.equal(row.submission_id, null);
    }

    // Mismatched real orders keep the garment blocked until a refund request is made.
    const blockedG2 = await service.createAuthenticityCheckoutOrder(db, {
      user: { id: user.id, role: 'member', defaultCloset: user.defaultCloset },
      authorizedClosets: [user.defaultCloset],
      garmentId: g2,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      amountKrw: 19000,
      capturedAngles: g2Angles,
    });
    assert.equal(blockedG2.status, 409);
    assert.equal(blockedG2.code, 'PAYMENT_IN_PROGRESS');
    assert.equal((await service.requestAuthenticityRefund(db, { userId: user.id, orderId: wrongStoreOrderId })).status, 200);
    const unblockedG2 = await service.createAuthenticityCheckoutOrder(db, {
      user: { id: user.id, role: 'member', defaultCloset: user.defaultCloset },
      authorizedClosets: [user.defaultCloset],
      garmentId: g2,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      amountKrw: 19000,
      capturedAngles: g2Angles,
    });
    assert.equal(unblockedG2.ok, true);
    assert.equal(unblockedG2.status, 201);

    // Confirming sandbox orders are also left untouched in live mode.
    const g3 = await seedGarment(user, { category: 'bag' });
    const sbxConfirmingId = `authpay_sbxc_${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`INSERT INTO authenticity_payment_orders
      (order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, provider, store_id, status, payment_key, expires_at, created_at)
      VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 'sandbox', NULL, 'confirming', ?, ?, ?)`)
      .run(sbxConfirmingId, user.id, g3, `pk_${sbxConfirmingId}`, nowIso, nowIso);
    const confirmingDenied = await service.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: g3,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: false,
      capturedAngles: [],
      paymentOrderId: sbxConfirmingId,
    });
    assert.equal(confirmingDenied.status, 409);
    assert.equal(confirmingDenied.code, 'PAYMENT_ORDER_MODE_MISMATCH');
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(sbxConfirmingId)).status,
      'confirming'
    );

    // In production without live payment settings and sandbox switched off, old test orders are unusable too.
    delete process.env.PORTONE_STORE_ID;
    delete process.env.PORTONE_API_SECRET;
    delete process.env.ALLOW_BILLING_SANDBOX;
    process.env.NODE_ENV = 'production';
    assert.equal(await service.getMemberCheckOrder(db, { userId: user.id, garmentId: g1 }), null);
    const prodSbxDenied = await service.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: g1,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: false,
      capturedAngles: g1Angles,
      paymentOrderId: sbxOrderId,
    });
    assert.equal(prodSbxDenied.status, 409);
    assert.equal(prodSbxDenied.code, 'PAYMENT_ORDER_MODE_MISMATCH');
    assert.equal(
      (await db.prepare('SELECT status, submission_id FROM authenticity_payment_orders WHERE order_id = ?').get(sbxOrderId)).status,
      'paid'
    );
    const prodCheckout = await service.createAuthenticityCheckoutOrder(db, {
      user: { id: user.id, role: 'member', defaultCloset: user.defaultCloset },
      authorizedClosets: [user.defaultCloset],
      garmentId: g1,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      amountKrw: 19000,
      capturedAngles: g1Angles,
    });
    assert.equal(prodCheckout.status, 503);
    assert.equal(prodCheckout.code, 'CHECKOUT_UNAVAILABLE');

    // Back in live mode, an old sandbox order on g1 does not block opening a live PortOne checkout.
    if (savedEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedEnv.NODE_ENV;
    process.env.PORTONE_STORE_ID = 'store-live-1';
    process.env.PORTONE_API_SECRET = crypto.randomUUID();
    const liveCheckout = await service.createAuthenticityCheckoutOrder(db, {
      user: { id: user.id, role: 'member', defaultCloset: user.defaultCloset },
      authorizedClosets: [user.defaultCloset],
      garmentId: g1,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      amountKrw: 19000,
      capturedAngles: g1Angles,
    });
    assert.equal(liveCheckout.ok, true);
    assert.equal(liveCheckout.status, 201);
    assert.equal(liveCheckout.checkout?.provider, 'portone');
    assert.equal(liveCheckout.checkout?.portoneStoreId, 'store-live-1');
  });

  it('[UPM-AUTHGUARD-01] keeps late status-poll verdicts and late additional_photos_needed webhooks once per submission and verdict', async (t) => {
    const service = await import('../../server/authenticity/authenticityService.js');
    const user = await registerUser('late-poll@example.com', 'Late Poll', true);
    const gPoll = await seedGarment(user, { category: 'bag' });
    const gWebhook = await seedGarment(user, { category: 'bag' });
    const nowIso = new Date().toISOString();
    const pollUid = `auth_latepoll_${crypto.randomBytes(6).toString('hex')}`;
    const pollOrderId = `lg_latepoll_${crypto.randomBytes(6).toString('hex')}`;
    const pollSubId = Number(
      (
        await db.prepare(`INSERT INTO authenticity_submissions
          (submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode, partner_order_id, payment_method, charged_krw, period_ym, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'legitgrails', 'live', ?, 'pro_monthly_credit', 0, '2026-12', 'cancelled', ?, ?)`)
          .run(pollUid, user.id, gPoll, user.defaultCloset, pollOrderId, nowIso, nowIso)
      ).lastInsertRowid
    );
    const whUid = `auth_latewh_${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`INSERT INTO authenticity_submissions
      (submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode, payment_method, charged_krw, period_ym, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'kr_atelier_partner', 'live', 'pro_monthly_credit', 0, '2026-12', 'cancelled', ?, ?)`)
      .run(whUid, user.id, gWebhook, user.defaultCloset, nowIso, nowIso);

    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    process.env.LEGITGRAILS_API_KEY = crypto.randomUUID();
    t.after(() => {
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    });

    for (let i = 0; i < 2; i += 1) {
      const polled = await service.syncAuthenticitySubmissionStatus(db, {
        userId: user.id,
        submissionId: pollSubId,
        fetchImpl: async () =>
          Response.json({
            order_id: pollOrderId,
            verdict: 'authentic',
            confidence: 99,
            certificate_code: 'LATE-POLL-CERT',
          }),
      });
      assert.equal(polled.ok, true);
      assert.equal('unchanged' in polled && polled.unchanged, true);
      assert.ok('submission' in polled && polled.submission);
      assert.equal(polled.submission.status, 'cancelled');
      assert.equal(polled.submission.certificateCode, null);
      assert.equal('promotedRarity' in polled, false);
      assert.equal('xpAward' in polled, false);
    }
    assert.equal(
      (await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(gPoll)).authenticity_status,
      'unverified'
    );

    for (let i = 0; i < 2; i += 1) {
      const raw = JSON.stringify({
        external_reference_id: whUid,
        event_id: crypto.randomUUID(),
        verdict: 'additional_photos_needed',
        requested_angles: ['serial_date_code'],
      });
      const signed = crypto.createHmac('sha256', KR_WEBHOOK_SECRET).update(raw).digest('hex');
      const res = await fetch(baseUrl + '/api/authenticity/webhooks/kr_atelier_partner', {
        method: 'POST',
        body: raw,
        headers: { 'Content-Type': 'application/json', 'X-Authenticity-Signature': signed },
      });
      assert.equal(res.status, 200);
    }
    assert.equal(
      (await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(gWebhook)).authenticity_status,
      'unverified'
    );

    const review = await service.listAuthenticityReview(db);
    assert.equal(
      review.filter((r) => r.number === pollUid && r.status === 'late_verdict' && r.verdict === 'authentic').length,
      1
    );
    assert.equal(
      review.filter((r) => r.number === whUid && r.status === 'late_verdict' && r.verdict === 'additional_photos_needed').length,
      1
    );
  });
});
