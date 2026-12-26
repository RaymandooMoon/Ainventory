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
      const coReuse = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gReuse,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coReuse.ok, true);
      const reuseOrderId = coReuse.checkout!.orderId;
      const reuseAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gReuse, k, 'authenticity_check', 'reuse-valid')
        )
      );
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
      const coRace = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gRace,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coRace.ok, true);
      const raceOrderId = coRace.checkout!.orderId;
      const raceAnglesA = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gRace, k, 'authenticity_check', 'payraceA')
        )
      );
      const raceAnglesB = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gRace, k, 'authenticity_check', 'payraceB')
        )
      );
      let raceVerifyCalls = 0;
      const [payRace1, payRace2] = await Promise.all([
        authServiceMod.createAuthenticitySubmission(db, {
          user: { id: user.id, role: 'member', subscriptionTier: 'free' },
          authorizedClosets: [user.defaultCloset],
          garmentId: gRace,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: false,
          capturedAngles: raceAnglesA,
          paymentOrderId: raceOrderId,
          paymentKey: 'pg_race_key_1',
          verifyPaymentImpl: async ({ orderId, amountKrw }) => {
            raceVerifyCalls += 1;
            await new Promise((r) => setTimeout(r, 25));
            return { ok: true, sandbox: false, providerPaymentId: `pg_tx_${orderId}`, amountKrw };
          },
          fetchImpl: async () =>
            new Response(JSON.stringify({ order_id: 'lg_race_001' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
        }),
        authServiceMod.createAuthenticitySubmission(db, {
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
            await new Promise((r) => setTimeout(r, 25));
            return { ok: true, sandbox: false, providerPaymentId: `pg_tx_${orderId}`, amountKrw };
          },
          fetchImpl: async () =>
            new Response(JSON.stringify({ order_id: 'lg_race_002' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
        }),
      ]);
      assert.equal(raceVerifyCalls, 1);
      const raceOkCount = [payRace1, payRace2].filter((r) => r.ok).length;
      assert.equal(raceOkCount, 1);
      const raceFail = [payRace1, payRace2].find((r) => !r.ok);
      assert.equal(raceFail?.code, 'PAYMENT_ORDER_ALREADY_USED');

      // 3. Active check appearing between confirmation and withGarmentWrite leaves order 'paid' (unattached).
      const gActive = await seedGarment(user, { name: 'Loewe Puzzle Bag', brand: 'Loewe', category: 'bag' });
      const coActive = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gActive,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coActive.ok, true);
      const activeOrderId = coActive.checkout!.orderId;
      const activeAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gActive, k, 'authenticity_check', 'active-race')
        )
      );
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
      const coAuth = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gAuth,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coAuth.ok, true);
      const authOrderId = coAuth.checkout!.orderId;
      const authAngles = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gAuth, k, 'authenticity_check', 'already-auth-race')
        )
      );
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
        const co = await authServiceMod.createAuthenticityCheckoutOrder(db, {
          user: { id: user.id },
          authorizedClosets: [user.defaultCloset],
          garmentId: gId,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
        });
        assert.equal(co.ok, true);
        const orderId = co.checkout!.orderId;
        const angles = await Promise.all(
          ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
            mintFreshLiveProof(user, gId, k, 'authenticity_check', verdictCase.tag)
          )
        );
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
      const co503 = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: g503,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(co503.ok, true);
      const order503 = co503.checkout!.orderId;
      const angles503 = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, g503, k, 'authenticity_check', 'disp503')
        )
      );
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
      const coTo = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gTo,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
      });
      assert.equal(coTo.ok, true);
      const orderTo = coTo.checkout!.orderId;
      const anglesTo = await Promise.all(
        ['front_overall', 'brand_stamp', 'serial_date_code', 'hardware_clasp'].map((k) =>
          mintFreshLiveProof(user, gTo, k, 'authenticity_check', 'dispto')
        )
      );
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
});
