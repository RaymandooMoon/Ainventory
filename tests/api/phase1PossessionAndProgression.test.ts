import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-phase1-api-test-'));
const isolatedDbPath = path.join(tmpDir, 'phase1.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.POSSESSION_PROOF_SECRET = ['phase1', 'api', 'test', 'hmac', 'key'].join('-');

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const LIVE_FRAME_A =
  'data:image/jpeg;base64,' +
  Buffer.concat([
    JPEG_MAGIC,
    Buffer.from('LIVE-CAMERA-FRAME-A-PHYSICAL-GARMENT-ANGLE-01-' + 'A'.repeat(240)),
  ]).toString('base64');
const LIVE_FRAME_B =
  'data:image/jpeg;base64,' +
  Buffer.concat([
    JPEG_MAGIC,
    Buffer.from('LIVE-CAMERA-FRAME-B-PHYSICAL-GARMENT-ANGLE-02-' + 'B'.repeat(240)),
  ]).toString('base64');

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('[UPM-CLOSET-07] [UPM-CLOSET-08] Phase 1 API Integration: Proof of Physical Possession, Inflation-Proof Rarity & Atelier Progression', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;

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
    return {
      id: body.user.id,
      token: body.token,
      email: body.user.email,
      defaultCloset: body.user.defaultCloset,
    };
  }

  async function grantAiConsent(token: string): Promise<void> {
    const res = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(res.status, 200);
  }

  before(async () => {
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server?.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('[UPM-CLOSET-07] blocks gallery uploads on POST /api/garments and rejects virtual cameras / static frames in capture-proof', async () => {
    const user = await registerUser('guard1@example.com', 'Guard One');
    await grantAiConsent(user.token);

    // 1. Direct gallery upload attempt is blocked with 403
    const galleryRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        name: '갤러리 업로드 시도 코트',
        category: 'outer',
        subcategory: 'coat',
        uploadSource: 'gallery',
      }),
    });
    assert.equal(galleryRes.status, 403);
    const galleryBody = (await galleryRes.json()) as { code?: string };
    assert.equal(galleryBody.code, 'GALLERY_UPLOAD_FORBIDDEN');

    // 2. Virtual camera label is rejected in /capture-proof/verify
    const s1 = await fetch(`${baseUrl}/api/capture-proof/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ purpose: 'closet_register' }),
    });
    assert.equal(s1.status, 201);
    const s1Body = (await s1.json()) as { challengeId: string };

    const spoofRes = await fetch(`${baseUrl}/api/capture-proof/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        challengeId: s1Body.challengeId,
        frameADataUrl: LIVE_FRAME_A,
        frameBDataUrl: LIVE_FRAME_A, // static identical frame too
        cameraMeta: { deviceLabel: 'OBS Virtual Camera', liveStream: true },
      }),
    });
    assert.equal(spoofRes.status, 422);
    const spoofBody = (await spoofRes.json()) as { code?: string; spoofFlags?: string[] };
    assert.equal(spoofBody.code, 'SPOOF_DETECTED');
    assert.ok(spoofBody.spoofFlags?.includes('virtual_camera_detected'));
    assert.ok(spoofBody.spoofFlags?.includes('static_frame_detected'));
  });

  it('[UPM-CLOSET-07] completes live-camera possession proof -> upgrades garment to Magic -> blocks single-use token replay', async () => {
    const user = await registerUser('collector@example.com', 'Collector');
    await grantAiConsent(user.token);

    // Create a legacy / official-image garment first (unverified -> Normal + Unidentified for luxury brand)
    const createRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        name: '에르메스 캐시미어 코트',
        brand: 'Hermes',
        category: 'outer',
        subcategory: 'coat',
        price: 8_500_000,
      }),
    });
    assert.equal(createRes.status, 201);
    const createBody = (await createRes.json()) as {
      garment: { id: number; possession_verified: boolean; inventory_grade: string };
      rarity: { tier: string; isUnidentified: boolean; potentialTier: string };
    };
    assert.equal(createBody.garment.possession_verified, false);
    assert.equal(createBody.rarity.tier, 'normal');
    assert.equal(createBody.rarity.potentialTier, 'unique');
    assert.equal(createBody.rarity.isUnidentified, true);

    // Issue possession_verify challenge for this garment
    const sessRes = await fetch(`${baseUrl}/api/capture-proof/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        purpose: 'possession_verify',
        garmentId: createBody.garment.id,
      }),
    });
    assert.equal(sessRes.status, 201);
    const sessBody = (await sessRes.json()) as { challengeId: string };

    // Verify dual-frame live burst -> receives `pop1` token
    const verifyRes = await fetch(`${baseUrl}/api/capture-proof/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        challengeId: sessBody.challengeId,
        frameADataUrl: LIVE_FRAME_A,
        frameBDataUrl: LIVE_FRAME_B,
        cameraMeta: { deviceLabel: 'Back Triple Camera', liveStream: true },
        motionDelta: 0.42,
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = (await verifyRes.json()) as { captureProofToken: string };
    assert.ok(verifyBody.captureProofToken.startsWith('pop1.'));

    // Apply possession verification to garment -> upgrades to Magic (blue) + awards XP
    const applyRes = await fetch(
      `${baseUrl}/api/garments/${createBody.garment.id}/verify-possession`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ captureProofToken: verifyBody.captureProofToken }),
      }
    );
    assert.equal(applyRes.status, 200);
    const applyBody = (await applyRes.json()) as {
      ok: boolean;
      garment: { possession_verified: boolean; inventory_grade: string };
      rarity: { tier: string; isPossessionVerified: boolean };
      xpAward: { xpDelta: number };
    };
    assert.equal(applyBody.ok, true);
    assert.equal(applyBody.garment.possession_verified, true);
    assert.equal(applyBody.rarity.tier, 'magic');
    assert.equal(applyBody.xpAward.xpDelta, 40);

    // Replaying the same single-use token MUST fail with 409
    const replayRes = await fetch(
      `${baseUrl}/api/garments/${createBody.garment.id}/verify-possession`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ captureProofToken: verifyBody.captureProofToken }),
      }
    );
    assert.equal(replayRes.status, 409);

    // GET /api/garments returns dynamic rarity + benchmarks
    const listRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(user.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${user.token}` } }
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      garments: Array<{ id: number; rarity?: { tier: string } }>;
      benchmarks?: Record<string, { p50: number; p75: number; p95: number }>;
    };
    const found = listBody.garments.find((g) => g.id === createBody.garment.id);
    assert.equal(found?.rarity?.tier, 'magic');
    assert.ok(listBody.benchmarks?.outer?.p95);
  });

  it('[UPM-CLOSET-08] levels up user, allocates skills with prerequisite checks, updates title, and respecs for 50 i', async () => {
    const user = await registerUser('rpgmaster@example.com', 'Atelier Master');

    // Grant user enough XP for Lv.5 (900+ XP) and 80 i balance for respec test
    await db
      .prepare(
        `INSERT INTO user_progression (user_id, total_xp, level, active_title, backfilled_at)
         VALUES (?, 900, 5, 'apprentice', datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET total_xp = 900, level = 5, backfilled_at = datetime('now')`
      )
      .run(user.id);
    await db
      .prepare(
        `INSERT INTO user_economy_state (user_id, i_balance)
         VALUES (?, 80)
         ON CONFLICT(user_id) DO UPDATE SET i_balance = 80`
      )
      .run(user.id);

    const snapRes = await fetch(`${baseUrl}/api/progression`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(snapRes.status, 200);
    const snapBody = (await snapRes.json()) as {
      progression: { level: number; availableSkillPoints: number };
    };
    assert.ok(snapBody.progression.level >= 5);
    assert.ok(snapBody.progression.availableSkillPoints >= 4);

    // Tier 2 without Tier 1 must fail
    const badAlloc = await fetch(`${baseUrl}/api/progression/skills/allocate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ skillId: 'archivist_set_resonance' }),
    });
    assert.equal(badAlloc.status, 400);

    // Tier 1 succeeds
    const goodAlloc = await fetch(`${baseUrl}/api/progression/skills/allocate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ skillId: 'archivist_tactile_proof' }),
    });
    assert.equal(goodAlloc.status, 200);
    const goodBody = (await goodAlloc.json()) as {
      progression: { activePerks: { tactileProof: boolean }; spentSkillPoints: number };
    };
    assert.equal(goodBody.progression.activePerks.tactileProof, true);
    assert.equal(goodBody.progression.spentSkillPoints, 1);

    // Update active title to unlocked Lv.5 title ('stylist')
    const titleRes = await fetch(`${baseUrl}/api/progression/title`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ titleId: 'stylist' }),
    });
    assert.equal(titleRes.status, 200);

    // Respec skills -> deducts 50 i (80 -> 30) and resets spentSkillPoints to 0
    const respecRes = await fetch(`${baseUrl}/api/progression/skills/respec`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
    });
    assert.equal(respecRes.status, 200);
    const respecBody = (await respecRes.json()) as {
      ok: boolean;
      spentI: number;
      progression: { iBalance: number; spentSkillPoints: number; activePerks: { tactileProof: boolean } };
    };
    assert.equal(respecBody.ok, true);
    assert.equal(respecBody.spentI, 50);
    assert.equal(respecBody.progression.iBalance, 30);
    assert.equal(respecBody.progression.spentSkillPoints, 0);
    assert.equal(respecBody.progression.activePerks.tactileProof, false);

    // Respec with 0 allocated skills must return 400
    const emptyRespec = await fetch(`${baseUrl}/api/progression/skills/respec`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
    });
    assert.equal(emptyRespec.status, 400);

    // Locked Lv.80 title must return 400
    const lockedTitle = await fetch(`${baseUrl}/api/progression/title`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ titleId: 'grand_couturier' }),
    });
    assert.equal(lockedTitle.status, 400);

    // Re-allocate skill with only 30 i balance -> respec must return 402 INSUFFICIENT_I_BALANCE
    const realloc = await fetch(`${baseUrl}/api/progression/skills/allocate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ skillId: 'archivist_tactile_proof' }),
    });
    assert.equal(realloc.status, 200);
    const lowBalanceRespec = await fetch(`${baseUrl}/api/progression/skills/respec`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
    });
    assert.equal(lowBalanceRespec.status, 402);
  });

  it('[UPM-CLOSET-07] rejects unauthenticated (401), cross-user (403), missing-garmentId (400), and unknown garment (404) verify-possession requests', async () => {
    const owner = await registerUser('owner-sec@example.com', 'Owner Sec');
    const intruder = await registerUser('intruder-sec@example.com', 'Intruder Sec');

    const createRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closet_owner: owner.defaultCloset,
        name: '소유자 코트',
        category: 'outer',
        subcategory: 'coat',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { garment: { id: number } };

    // 401 unauthenticated
    const unauthRes = await fetch(`${baseUrl}/api/garments/${created.garment.id}/verify-possession`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ captureProofToken: 'pop1.invalid.sig' }),
    });
    assert.equal(unauthRes.status, 401);

    // 403 cross-user unauthorized write
    const crossRes = await fetch(`${baseUrl}/api/garments/${created.garment.id}/verify-possession`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${intruder.token}`,
      },
      body: JSON.stringify({ captureProofToken: 'pop1.invalid.sig' }),
    });
    assert.equal(crossRes.status, 403);

    // 404 unknown garment
    const notFoundRes = await fetch(`${baseUrl}/api/garments/999999/verify-possession`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ captureProofToken: 'pop1.invalid.sig' }),
    });
    assert.equal(notFoundRes.status, 404);

    // 400 missing garmentId on possession_verify session
    const missingIdSess = await fetch(`${baseUrl}/api/capture-proof/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ purpose: 'possession_verify' }),
    });
    assert.equal(missingIdSess.status, 400);
  });

  it('[UPM-CLOSET-07] rejects static motionTelemetry anti-spoofing attempts and erases Phase 1-3 tables on DELETE /api/auth/account', async () => {
    const user = await registerUser('pipa-antispoof@example.com', 'PIPA Erasure User');
    await grantAiConsent(user.token);

    // 1. Static motionTelemetry (pixelDelta=0, gyroDelta=0) is rejected by antiSpoofChecker with 422
    const sessRes = await fetch(`${baseUrl}/api/capture-proof/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ purpose: 'closet_register' }),
    });
    assert.equal(sessRes.status, 201);
    const sess = (await sessRes.json()) as { challengeId: string };

    const staticVerifyRes = await fetch(`${baseUrl}/api/capture-proof/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        challengeId: sess.challengeId,
        frameADataUrl: LIVE_FRAME_A,
        frameBDataUrl: LIVE_FRAME_B,
        cameraMeta: { deviceLabel: 'Rear Camera', liveStream: true },
        motionDelta: 0.0005,
        motionTelemetry: {
          pixelDelta: 0.001,
          dx: 0,
          dy: 0,
          scaleRatio: 1,
          gyroDelta: 0,
          durationMs: 450,
        },
      }),
    });
    assert.equal(staticVerifyRes.status, 422);
    const staticBody = (await staticVerifyRes.json()) as { code?: string };
    assert.equal(staticBody.code, 'SPOOF_DETECTED');

    // 2. Seed progression data then delete account -> Phase 1 tables must be purged
    const progRes = await fetch(`${baseUrl}/api/progression`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(progRes.status, 200);

    const beforeChallenges = await db
      .prepare('SELECT COUNT(*) AS cnt FROM capture_proof_challenges WHERE user_id = ?')
      .get(user.id);
    assert.ok(Number(beforeChallenges?.cnt || 0) >= 1);

    const deleteRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ confirmPermanentDelete: true }),
    });
    assert.equal(deleteRes.status, 200);

    const afterChallenges = await db
      .prepare('SELECT COUNT(*) AS cnt FROM capture_proof_challenges WHERE user_id = ?')
      .get(user.id);
    const afterProgression = await db
      .prepare('SELECT COUNT(*) AS cnt FROM user_progression WHERE user_id = ?')
      .get(user.id);
    assert.equal(Number(afterChallenges?.cnt || 0), 0);
    assert.equal(Number(afterProgression?.cnt || 0), 0);
  });
});
