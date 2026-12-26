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

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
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

  async function registerUser(email: string, displayName: string, makePro = false): Promise<TestUser> {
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
    app.use('/api', createApiRouter());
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

    // 1. Create single-order checkout via HTTP API
    const checkoutRes = await fetch(`${baseUrl}/api/authenticity/checkout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        garmentId,
        partnerId: 'legitgrails',
        turnaroundTier: 'express',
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
      const liveAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, garmentId, k, 'authenticity_check', 'paidlive')
        )
      );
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
      const extraOutcome = await authServiceMod.submitAdditionalAuthenticityPhotos(db, {
        user: { id: user.id },
        submissionId: createdSubmissionId,
        capturedAngles: [freshExtra],
        fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      });
      assert.equal(extraOutcome.ok, true);
      assert.equal(extraOutcome.submission.status, 'in_review');
      assert.equal(extraOutcome.submission.capturedAngles.length, 5);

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
      const failCheckout = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: garmentFail,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(failCheckout.ok, true);
      assert.ok(failCheckout.checkout?.orderId);
      const failOrderId = failCheckout.checkout.orderId;
      const failAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, garmentFail, k, 'authenticity_check', 'faildisp')
        )
      );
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
        fetchImpl: async () => new Response('upstream error', { status: 503 }),
      });
      assert.equal(failOutcome.ok, false);
      assert.equal(failOutcome.refundPending, true);
      const refundRow = await db
        .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
        .get(failOrderId);
      assert.equal(refundRow?.status, 'refund_pending');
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
});
