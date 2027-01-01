import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-auth-recheck-api-test-'));
const isolatedDbPath = path.join(tmpDir, 'recheck.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.POSSESSION_PROOF_SECRET = ['recheck', 'api', 'test', 'hmac', 'secret'].join('-');
process.env.KR_AUTH_PARTNER_ENABLED = '1';
process.env.KR_AUTH_PARTNER_WEBHOOK_SECRET = ['recheck', 'kr', 'partner', 'webhook', 'hmac', '2026'].join('-');

const [{ default: express }, { createApiRouter }, dbMod, antiSpoofMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/possessionAntiSpoofService.js'),
]);

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('Authenticity Recheck API', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;
  let userSeq = 0;

  async function seedUser(slug: string, makePro = true): Promise<TestUser> {
    userSeq += 1;
    const [{ assignUserRole }, { ensureUserPersonalAndWishlistClosets }, { hashSessionToken }] =
      await Promise.all([
        import('../../server/rbac.js'),
        import('../../server/closetService.js'),
        import('../../server/sessionTokenStore.js'),
      ]);
    const nowIso = new Date().toISOString();
    const username = `recheck_${slug}_${userSeq}`;
    const email = `${username}@example.com`;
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
        `Member ${userSeq}`,
        defaultCloset,
        `Closet ${userSeq}`,
        nowIso,
        dbMod.computeVerificationHash(username, email, nowIso),
        nowIso
      );
    const userId = Number(ins.lastInsertRowid);
    if (makePro) {
      await db.prepare("UPDATE users SET subscription_tier = 'premium' WHERE id = ?").run(userId);
    }
    await assignUserRole(db, userId, 'member');
    const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    await ensureUserPersonalAndWishlistClosets(db, row);
    const token = crypto.randomBytes(32).toString('hex');
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashSessionToken(token), userId, new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
    const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(consentRes.status, 200);
    return { id: userId, token, email, defaultCloset };
  }

  async function seedGarment(user: TestUser, overrides: Partial<Record<string, unknown>> = {}): Promise<number> {
    const res = await db
      .prepare(
        `INSERT INTO garments (
          closet_owner, owner_user_id, name, category, subcategory, brand, color_name, color_hex,
          fabric, seasons, price, wear_count, possession_verified, image_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        overrides.closet_owner ?? user.defaultCloset,
        overrides.owner_user_id ?? user.id,
        overrides.name || 'Structured Wool Coat',
        overrides.category || 'outer',
        overrides.subcategory || 'coat',
        overrides.brand || 'BrandOne',
        overrides.color_name || '블랙',
        overrides.color_hex || '#111111',
        overrides.fabric || '울',
        overrides.seasons || '["겨울"]',
        overrides.price ?? 1200000,
        overrides.wear_count ?? 3,
        overrides.possession_verified ?? 1,
        overrides.image_url || '/assets/garments/demo-coat.webp'
      );
    return Number(res.lastInsertRowid);
  }

  async function mintLiveProof(
    user: TestUser,
    garmentId: number,
    angleKey: string,
    tag: string,
    nowMs = Date.now()
  ) {
    const proofMod = await import('../../server/possessionProofService.js');
    const ch = await proofMod.issueCaptureChallenge(db, {
      userId: user.id,
      purpose: 'authenticity_check',
      garmentId,
      nowMs,
    });
    assert.equal(ch.ok, true);
    const frameA =
      'data:image/jpeg;base64,' +
      Buffer.concat([JPEG_MAGIC, Buffer.from(`RECHECK-A-${tag}-${angleKey}-` + 'A'.repeat(240))]).toString('base64');
    const frameB =
      'data:image/jpeg;base64,' +
      Buffer.concat([JPEG_MAGIC, Buffer.from(`RECHECK-B-${tag}-${angleKey}-` + 'B'.repeat(240))]).toString('base64');
    const ver = await proofMod.verifyCaptureProof(db, {
      userId: user.id,
      challengeId: String(ch.challengeId),
      frameADataUrl: frameA,
      frameBDataUrl: frameB,
      cameraMeta: { deviceLabel: 'Back Triple Camera', liveStream: true },
      antiSpoofChecker: async () => ({ isSpoof: false, reason: null, signals: [] }),
      nowMs,
    });
    assert.equal(ver.ok, true);
    return { angleKey, imageDataUrl: frameA, possessionProofToken: ver.captureProofToken };
  }

  async function mintOuterAngles(user: TestUser, garmentId: number, tag: string, nowMs = Date.now()) {
    const registryMod = await import('../../server/authenticity/partnerRegistry.js');
    const reqAngles = registryMod.getRequiredAnglesForCategory('outer', 'coat');
    return Promise.all(reqAngles.map((spec) => mintLiveProof(user, garmentId, spec.key, tag, nowMs)));
  }

  async function authenticateInitial(user: TestUser, garmentId: number, tag: string, nowMs = Date.now()) {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const angles = await mintOuterAngles(user, garmentId, `${tag}-init`, nowMs);
    const subRes = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: angles,
      fetchImpl: async () => Response.json({ order_id: `lg_init_${tag}` }),
      nowMs,
    });
    assert.equal(subRes.ok, true);
    assert.equal(subRes.submission.isRecheck, false);
    const verdict = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: subRes.submission.id,
      memberUserId: user.id,
      verdict: 'authentic',
      confidence: 97,
      nowMs: nowMs + 1000,
    });
    assert.equal(verdict.ok, true);
    return {
      initialSubId: Number(subRes.submission.id),
      initialVerifiedAt: String(verdict.submission.completedAt),
    };
  }

  async function grantExtraCredits(userId: number, periodYm: string, count: number) {
    for (let i = 0; i < count; i += 1) {
      await db
        .prepare(
          "INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at) VALUES (?, ?, 1, 'test_grant', NULL, datetime('now'))"
        )
        .run(userId, periodYm);
    }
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
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks unedited and legacy authentic garments with 409 ALREADY_AUTHENTIC on checkout, submission, and sweep', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const aiCredMod = await import('../../server/aiCredentialService.js');
    const user = await seedUser('block');
    await grantExtraCredits(user.id, aiCredMod.getCurrentPeriodYm(), 5);

    const gClean = await seedGarment(user, { name: 'Clean Authentic Coat' });
    await authenticateInitial(user, gClean, 'clean');

    const cleanAngles = await mintOuterAngles(user, gClean, 'clean-retry');
    const checkoutBlocked = await authServiceMod.createAuthenticityCheckoutOrder(db, {
      user: { id: user.id },
      authorizedClosets: [user.defaultCloset],
      garmentId: gClean,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      amountKrw: 19000,
      capturedAngles: cleanAngles,
    });
    assert.equal(checkoutBlocked.ok, false);
    assert.equal(checkoutBlocked.status, 409);
    assert.equal(checkoutBlocked.code, 'ALREADY_AUTHENTIC');

    const submitBlocked = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: gClean,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: cleanAngles,
    });
    assert.equal(submitBlocked.ok, false);
    assert.equal(submitBlocked.status, 409);
    assert.equal(submitBlocked.code, 'ALREADY_AUTHENTIC');

    const gLegacy = await seedGarment(user, { name: 'Legacy Authentic Coat' });
    await db
      .prepare("UPDATE garments SET authenticity_status = 'authentic', authenticity_certified_json = NULL WHERE id = ?")
      .run(gLegacy);
    const legacyAngles = await mintOuterAngles(user, gLegacy, 'legacy');
    const legacyCheckout = await authServiceMod.createAuthenticityCheckoutOrder(db, {
      user: { id: user.id },
      authorizedClosets: [user.defaultCloset],
      garmentId: gLegacy,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      amountKrw: 19000,
      capturedAngles: legacyAngles,
    });
    assert.equal(legacyCheckout.ok, false);
    assert.equal(legacyCheckout.status, 409);
    assert.equal(legacyCheckout.code, 'ALREADY_AUTHENTIC');
    const legacySubmit = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: gLegacy,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: legacyAngles,
    });
    assert.equal(legacySubmit.ok, false);
    assert.equal(legacySubmit.status, 409);
    assert.equal(legacySubmit.code, 'ALREADY_AUTHENTIC');

    // Sweep flags unedited authentic garment for refund and settles edited authentic garment as paid.
    const gEditedForSweep = await seedGarment(user, { name: 'Edited Sweep Coat' });
    await authenticateInitial(user, gEditedForSweep, 'sweep-edited');
    const patchRes = await fetch(`${baseUrl}/api/garments/${gEditedForSweep}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 1550000 }),
    });
    assert.equal(patchRes.status, 200);

    const oldIso = new Date(Date.now() - 20 * 60_000).toISOString();
    const ordClean = `authpay_rc_clean_${crypto.randomBytes(5).toString('hex')}`;
    const ordEdited = `authpay_rc_edit_${crypto.randomBytes(5).toString('hex')}`;
    for (const [ordId, gid] of [
      [ordClean, gClean],
      [ordEdited, gEditedForSweep],
    ] as const) {
      await db
        .prepare(
          `INSERT INTO authenticity_payment_orders (
            order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
            provider, status, payment_key, confirm_claim_token, expires_at, created_at
          ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'toss_portone', 'confirming', ?, ?, ?, ?)`
        )
        .run(ordId, user.id, gid, `pk_${ordId}`, `tok_${ordId}`, new Date(Date.now() + 3600_000).toISOString(), oldIso);
    }
    const sweep = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, {
      lookupPaymentImpl: async ({ orderId, amountKrw }) => ({
        ok: true,
        state: 'paid',
        providerPaymentId: `pg_${orderId}`,
        amountKrw,
      }),
    });
    assert.equal(sweep.refundPending, 1);
    assert.equal(sweep.settledPaid, 1);
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(ordClean))?.status,
      'refund_pending'
    );
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(ordEdited))?.status,
      'paid'
    );
  });

  it('keeps authentic fields unchanged during recheck, enforces single open check, approves cleanly without duplicate XP, and preserves post-submit edits', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const aiCredMod = await import('../../server/aiCredentialService.js');
    const user = await seedUser('approve');
    await grantExtraCredits(user.id, aiCredMod.getCurrentPeriodYm(), 10);

    const gCheckout = await seedGarment(user, { name: 'Checkout Recheck Coat', brand: 'Start', price: 900000 });
    await authenticateInitial(user, gCheckout, 'g-co', Date.now() - 25_000);
    const gCoPatch = await fetch(`${baseUrl}/api/garments/${gCheckout}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 980000 }),
    });
    assert.equal(gCoPatch.status, 200);
    const gCoAngles = await mintOuterAngles(user, gCheckout, 'g-co-rc');
    const recheckCheckout = await authServiceMod.createAuthenticityCheckoutOrder(db, {
      user: { id: user.id },
      authorizedClosets: [user.defaultCloset],
      garmentId: gCheckout,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      amountKrw: 19000,
      capturedAngles: gCoAngles,
    });
    assert.equal(recheckCheckout.ok, true);
    const blockedByOpenPayment = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: gCheckout,
      partnerId: 'kr_atelier_partner',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: gCoAngles,
    });
    assert.equal(blockedByOpenPayment.ok, false);
    assert.equal(blockedByOpenPayment.status, 409);
    assert.equal(blockedByOpenPayment.code, 'PAYMENT_IN_PROGRESS');

    const g1 = await seedGarment(user, { name: 'Recheck Approve Coat', brand: 'Alpha', price: 1000000 });
    const g1Init = await authenticateInitial(user, g1, 'g1', Date.now() - 20_000);
    const beforePatch = await db.prepare('SELECT * FROM garments WHERE id = ?').get(g1);
    const xpBefore = await db
      .prepare('SELECT COUNT(*) AS cnt FROM user_progression_events WHERE user_id = ? AND event_key = ?')
      .get(user.id, `auth_verdict_garment:${g1}`);
    assert.equal(Number(xpBefore?.cnt), 1);

    const editRes = await fetch(`${baseUrl}/api/garments/${g1}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ brand: 'Beta', price: 1300000 }),
    });
    assert.equal(editRes.status, 200);
    const editedRow = await db.prepare('SELECT * FROM garments WHERE id = ?').get(g1);
    assert.ok(editedRow.authenticity_edited_at);

    const recheckAngles = await mintOuterAngles(user, g1, 'g1-rc1');
    const submitMs = Date.now() - 5_000;
    const rc1 = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: g1,
      partnerId: 'kr_atelier_partner',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: recheckAngles,
      nowMs: submitMs,
    });
    assert.equal(rc1.ok, true);
    assert.equal(rc1.submission.isRecheck, true);

    // While open: garment authentic fields & old submission row remain unchanged.
    const duringRow = await db.prepare('SELECT * FROM garments WHERE id = ?').get(g1);
    assert.equal(duringRow.authenticity_status, 'authentic');
    assert.equal(Number(duringRow.authenticity_submission_id), g1Init.initialSubId);
    assert.equal(duringRow.authenticity_partner, beforePatch.authenticity_partner);
    assert.equal(duringRow.authenticity_verified_at, g1Init.initialVerifiedAt);
    assert.equal(duringRow.authenticity_certified_json, beforePatch.authenticity_certified_json);
    assert.equal(duringRow.authenticity_edited_at, editedRow.authenticity_edited_at);
    const oldSubRow = await db.prepare('SELECT status, is_recheck FROM authenticity_submissions WHERE id = ?').get(g1Init.initialSubId);
    assert.equal(oldSubRow.status, 'authentic');
    assert.equal(Number(oldSubRow.is_recheck), 0);
    const rc1Db = await db.prepare('SELECT * FROM authenticity_submissions WHERE id = ?').get(rc1.submission.id);
    assert.equal(Number(rc1Db.is_recheck), 1);
    assert.equal(Number(rc1Db.recheck_of_submission_id), g1Init.initialSubId);
    assert.deepEqual(JSON.parse(rc1Db.recheck_snapshot_json).brand, 'beta');
    assert.equal(JSON.parse(rc1Db.recheck_snapshot_json).price, 1300000);

    // Second open submission is blocked.
    const dupAngles = await mintOuterAngles(user, g1, 'g1-dup');
    const dupRes = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: g1,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: dupAngles,
    });
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.code, 'SUBMISSION_IN_PROGRESS');

    // Batched GET /api/garments query executes only one authenticity_submissions query across multiple authentic items.
    const gExtraA = await seedGarment(user, { name: 'Extra Auth A' });
    const gExtraB = await seedGarment(user, { name: 'Extra Auth B' });
    await authenticateInitial(user, gExtraA, 'ga');
    await authenticateInitial(user, gExtraB, 'gb');
    const origPrepare = db.prepare.bind(db);
    let subListQueries = 0;
    db.prepare = ((sql: string) => {
      if (sql.includes('FROM authenticity_submissions')) subListQueries += 1;
      return origPrepare(sql);
    }) as typeof db.prepare;
    let listJson;
    try {
      const listRes = await fetch(`${baseUrl}/api/garments?closet=${encodeURIComponent(user.defaultCloset)}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      assert.equal(listRes.status, 200);
      listJson = await listRes.json();
    } finally {
      db.prepare = origPrepare;
    }
    assert.equal(subListQueries, 1);
    const listedG1 = listJson.garments.find((item: { id: number }) => Number(item.id) === g1);
    assert.equal(listedG1.authenticity_recheck_status, 'in_review');
    assert.equal(listedG1.authenticity_recheck_notes, null);

    // Submissions API exposes isRecheck.
    const subsRes = await fetch(`${baseUrl}/api/authenticity/submissions?garmentId=${g1}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(subsRes.status, 200);
    const subsJson = await subsRes.json();
    assert.equal(subsJson.submissions[0].isRecheck, true);
    assert.equal(subsJson.submissions[1].isRecheck, false);

    // Approve rc1: edited mark disappears, baseline/id/partner/verified_at update, XP is not awarded again, old row stays.
    const approveMs = Date.now();
    const approved = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: rc1.submission.id,
      memberUserId: user.id,
      verdict: 'authentic',
      confidence: 99,
      nowMs: approveMs,
    });
    assert.equal(approved.ok, true);
    assert.equal(approved.authenticityEdited, false);
    assert.equal(approved.authenticityEditedAt, null);
    const afterApprove = await db.prepare('SELECT * FROM garments WHERE id = ?').get(g1);
    assert.equal(afterApprove.authenticity_status, 'authentic');
    assert.equal(afterApprove.authenticity_partner, 'kr_atelier_partner');
    assert.equal(Number(afterApprove.authenticity_submission_id), Number(rc1.submission.id));
    assert.equal(afterApprove.authenticity_verified_at, new Date(approveMs).toISOString());
    assert.equal(afterApprove.authenticity_certified_json, rc1Db.recheck_snapshot_json);
    assert.equal(afterApprove.authenticity_edited_at, null);
    const xpAfter = await db
      .prepare('SELECT COUNT(*) AS cnt FROM user_progression_events WHERE user_id = ? AND event_key = ?')
      .get(user.id, `auth_verdict_garment:${g1}`);
    assert.equal(Number(xpAfter?.cnt), 1);
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_submissions WHERE id = ?').get(g1Init.initialSubId))?.status,
      'authentic'
    );

    // Edit again AFTER recheck submission, then approve -> edited mark remains with date after created_at.
    const g2 = await seedGarment(user, { name: 'Edited Twice Coat', brand: 'Start', price: 900000 });
    await authenticateInitial(user, g2, 'g2', Date.now() - 30_000);
    await fetch(`${baseUrl}/api/garments/${g2}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 950000 }),
    });
    const rc2SubmitMs = Date.now() - 5_000;
    const rc2 = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: g2,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await mintOuterAngles(user, g2, 'g2-rc2'),
      nowMs: rc2SubmitMs,
    });
    assert.equal(rc2.ok, true);
    const postEditRes = await fetch(`${baseUrl}/api/garments/${g2}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 990000 }),
    });
    assert.equal(postEditRes.status, 200);
    const postEditJson = await postEditRes.json();
    assert.equal(postEditJson.garment.authenticity_recheck_status, 'in_review');
    const postEditRow = await db.prepare('SELECT authenticity_edited_at FROM garments WHERE id = ?').get(g2);
    const rc2Approve = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: rc2.submission.id,
      memberUserId: user.id,
      verdict: 'authentic',
      nowMs: Date.now() + 2000,
    });
    assert.equal(rc2Approve.authenticityEdited, true);
    assert.equal(rc2Approve.authenticityEditedAt, postEditRow.authenticity_edited_at);

    // If edited_at predates submission created_at while values differ from new baseline, edited stays true and date clears to NULL.
    const g3 = await seedGarment(user, { name: 'Edited Date Guard Coat', brand: 'One', price: 700000 });
    await authenticateInitial(user, g3, 'g3', Date.now() - 40_000);
    await fetch(`${baseUrl}/api/garments/${g3}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 750000 }),
    });
    const rc3 = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: g3,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await mintOuterAngles(user, g3, 'g3-rc3'),
      nowMs: Date.now() - 10_000,
    });
    await db
      .prepare('UPDATE garments SET price = 810000, authenticity_edited_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 20_000).toISOString(), g3);
    const rc3Approve = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: rc3.submission.id,
      memberUserId: user.id,
      verdict: 'authentic',
      nowMs: Date.now() + 3000,
    });
    assert.equal(rc3Approve.authenticityEdited, true);
    assert.equal(rc3Approve.authenticityEditedAt, null);
  });

  it('handles inconclusive, cancelled, refund, dispatch failure, additional photos, and counterfeit on rechecks', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const aiCredMod = await import('../../server/aiCredentialService.js');
    const user = await seedUser('outcomes');
    const periodYm = aiCredMod.getCurrentPeriodYm();
    await grantExtraCredits(user.id, periodYm, 10);

    // 1. Inconclusive keeps authentic + edited mark, returns reason, refunds credit, allows reapplying.
    const gInc = await seedGarment(user, { name: 'Inconclusive Recheck Coat', brand: 'Base', price: 800000 });
    const incInit = await authenticateInitial(user, gInc, 'inc-init');
    await fetch(`${baseUrl}/api/garments/${gInc}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 880000 }),
    });
    const incSaved = await db.prepare('SELECT authenticity_edited_at, authenticity_certified_json FROM garments WHERE id = ?').get(gInc);
    const creditsBeforeInc = await authServiceMod.getMonthlyAuthCreditSummary(db, {
      userId: user.id,
      subscriptionTier: 'premium',
    });
    const rcInc = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: gInc,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await mintOuterAngles(user, gInc, 'inc-rc'),
    });
    assert.equal(rcInc.ok, true);
    const incVerdict = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: rcInc.submission.id,
      memberUserId: user.id,
      verdict: 'inconclusive',
      notes: '라벨이 흐려 판독하지 못했어요',
    });
    assert.equal(incVerdict.ok, true);
    const gAfterInc = await db.prepare('SELECT * FROM garments WHERE id = ?').get(gInc);
    assert.equal(gAfterInc.authenticity_status, 'authentic');
    assert.equal(Number(gAfterInc.authenticity_submission_id), incInit.initialSubId);
    assert.equal(gAfterInc.authenticity_edited_at, incSaved.authenticity_edited_at);
    assert.equal(gAfterInc.authenticity_certified_json, incSaved.authenticity_certified_json);
    const creditsAfterInc = await authServiceMod.getMonthlyAuthCreditSummary(db, {
      userId: user.id,
      subscriptionTier: 'premium',
    });
    assert.equal(creditsAfterInc.remaining, creditsBeforeInc.remaining);

    const incListRes = await fetch(`${baseUrl}/api/garments?closet=${encodeURIComponent(user.defaultCloset)}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const incListJson = await incListRes.json();
    const incItem = incListJson.garments.find((item: { id: number }) => Number(item.id) === gInc);
    assert.equal(incItem.authenticity_recheck_status, 'inconclusive');
    assert.equal(incItem.authenticity_recheck_notes, '라벨이 흐려 판독하지 못했어요');

    // 2. Cancelled paid order keeps authentic + edited mark and records refund_pending.
    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'recheck'].join('-');
    try {
      const cancelAngles = await mintOuterAngles(user, gInc, 'cancel-rc');
      const co = await authServiceMod.createAuthenticityCheckoutOrder(db, {
        user: { id: user.id },
        authorizedClosets: [user.defaultCloset],
        garmentId: gInc,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        amountKrw: 19000,
        capturedAngles: cancelAngles,
      });
      assert.equal(co.ok, true);
      const rcCancel = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gInc,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: false,
        capturedAngles: cancelAngles,
        paymentOrderId: co.checkout!.orderId,
        paymentKey: `auth_sbx_${co.checkout!.orderId}`,
        verifyPaymentImpl: async ({ orderId, amountKrw }) => ({
          ok: true,
          state: 'paid',
          providerPaymentId: `pg_${orderId}`,
          amountKrw,
        }),
        fetchImpl: async () => Response.json({ order_id: 'lg_rc_cancel' }),
      });
      assert.equal(rcCancel.ok, true);
      const cancelRes = await authServiceMod.applyAuthenticityVerdict(db, {
        submissionId: rcCancel.submission.id,
        memberUserId: user.id,
        verdict: 'cancelled',
        notes: '접수 취소 테스트',
      });
      assert.equal(cancelRes.ok, true);
      assert.equal(
        (await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(gInc))?.authenticity_status,
        'authentic'
      );
      assert.equal(
        (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(co.checkout!.orderId))?.status,
        'refund_pending'
      );

      // 3. Dispatch failure (422) preserves authentic status and edited mark.
      const gFail = await seedGarment(user, { name: 'Dispatch Fail Coat' });
      const failInit = await authenticateInitial(user, gFail, 'fail-init');
      await fetch(`${baseUrl}/api/garments/${gFail}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand: 'ChangedFail' }),
      });
      const failRes = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gFail,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: await mintOuterAngles(user, gFail, 'fail-rc'),
        fetchImpl: async () => new Response('rejected', { status: 422 }),
      });
      assert.equal(failRes.ok, false);
      const gAfterFail = await db.prepare('SELECT authenticity_status, authenticity_submission_id, authenticity_edited_at FROM garments WHERE id = ?').get(gFail);
      assert.equal(gAfterFail.authenticity_status, 'authentic');
      assert.equal(Number(gAfterFail.authenticity_submission_id), failInit.initialSubId);
      assert.ok(gAfterFail.authenticity_edited_at);

      // 4. Additional photos requested -> submitted -> dispatch fail all preserve authentic mark without GARMENT_MOVED_CONFLICT.
      const gMore = await seedGarment(user, { name: 'More Photos Coat' });
      const moreInit = await authenticateInitial(user, gMore, 'more-init');
      await fetch(`${baseUrl}/api/garments/${gMore}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand: 'ChangedMore' }),
      });
      const rcMore = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gMore,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: await mintOuterAngles(user, gMore, 'more-rc'),
        fetchImpl: async () => Response.json({ order_id: 'lg_rc_more' }),
      });
      assert.equal(rcMore.ok, true);
      const reqMore = await authServiceMod.applyAuthenticityVerdict(db, {
        submissionId: rcMore.submission.id,
        verdict: 'additional_photos_needed',
        requestedAngles: ['label_tag'],
        notes: '라벨을 더 가까이 찍어 주세요',
      });
      assert.equal(reqMore.ok, true);
      assert.equal(
        (await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(gMore))?.authenticity_status,
        'authentic'
      );
      const extraShotFail = await mintLiveProof(user, gMore, 'label_tag', 'more-fail');
      const addFail = await authServiceMod.submitAdditionalAuthenticityPhotos(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        submissionId: rcMore.submission.id,
        capturedAngles: [extraShotFail],
        fetchImpl: async () => new Response('down', { status: 503 }),
      });
      assert.equal(addFail.ok, false);
      assert.equal(
        (await db.prepare('SELECT authenticity_status, authenticity_submission_id FROM garments WHERE id = ?').get(gMore))?.authenticity_status,
        'authentic'
      );
      assert.equal(
        Number((await db.prepare('SELECT authenticity_submission_id FROM garments WHERE id = ?').get(gMore))?.authenticity_submission_id),
        moreInit.initialSubId
      );
      const extraShotOk = await mintLiveProof(user, gMore, 'label_tag', 'more-ok');
      const addOk = await authServiceMod.submitAdditionalAuthenticityPhotos(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        submissionId: rcMore.submission.id,
        capturedAngles: [extraShotOk],
        fetchImpl: async () => Response.json({ ok: true }),
      });
      assert.equal(addOk.ok, true);
      assert.equal(addOk.submission.status, 'in_review');
      assert.equal(
        (await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(gMore))?.authenticity_status,
        'authentic'
      );

      // 5. Counterfeit removes authentic status and points to the new submission id.
      const gFake = await seedGarment(user, { name: 'Counterfeit Recheck Coat' });
      await authenticateInitial(user, gFake, 'fake-init');
      await fetch(`${baseUrl}/api/garments/${gFake}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ price: 2100000 }),
      });
      const rcFake = await authServiceMod.createAuthenticitySubmission(db, {
        user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
        authorizedClosets: [user.defaultCloset],
        garmentId: gFake,
        partnerId: 'legitgrails',
        turnaroundTier: 'standard',
        useProCredit: true,
        capturedAngles: await mintOuterAngles(user, gFake, 'fake-rc'),
        fetchImpl: async () => Response.json({ order_id: 'lg_rc_fake' }),
      });
      const fakeVerdict = await authServiceMod.applyAuthenticityVerdict(db, {
        submissionId: rcFake.submission.id,
        memberUserId: user.id,
        verdict: 'counterfeit',
      });
      assert.equal(fakeVerdict.ok, true);
      const gAfterFake = await db.prepare('SELECT authenticity_status, authenticity_submission_id FROM garments WHERE id = ?').get(gFake);
      assert.equal(gAfterFake.authenticity_status, 'counterfeit');
      assert.equal(Number(gAfterFake.authenticity_submission_id), Number(rcFake.submission.id));
    } finally {
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    }
  });

  it('omits recheck fields from shared closets and account exports, and supports move/delete/account-erasure cleanly', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const aiCredMod = await import('../../server/aiCredentialService.js');
    const owner = await seedUser('share-owner');
    const partner = await seedUser('share-partner', false);
    await grantExtraCredits(owner.id, aiCredMod.getCurrentPeriodYm(), 4);

    const gShared = await seedGarment(owner, { name: 'Shared Recheck Coat', brand: 'Start' });
    await authenticateInitial(owner, gShared, 'sh-init');
    await fetch(`${baseUrl}/api/garments/${gShared}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ brand: 'Updated' }),
    });
    const rcOpen = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: owner.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [owner.defaultCloset],
      garmentId: gShared,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await mintOuterAngles(owner, gShared, 'sh-rc'),
    });
    assert.equal(rcOpen.ok, true);

    // Export omits recheck fields.
    const exportRes = await fetch(`${baseUrl}/api/account/export`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(exportRes.status, 200);
    const exportJson = await exportRes.json();
    const exportedItem = exportJson.backup.garments.find((item: { id: number }) => Number(item.id) === gShared);
    assert.equal(Object.hasOwn(exportedItem, 'authenticity_recheck_status'), false);
    assert.equal(Object.hasOwn(exportedItem, 'authenticity_recheck_notes'), false);

    // Merge into shared closet -> neither member sees recheck fields on the shared list.
    const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        closetKey: owner.defaultCloset,
        mode: 'merge',
        channel: 'message',
        sharedClosetName: 'Shared Check Closet',
      }),
    });
    assert.equal(invRes.status, 201);
    const token = ((await invRes.json()) as { inviteUrl: string }).inviteUrl.split('/invite/')[1];
    const acceptRes = await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${partner.token}`, 'Content-Type': 'application/json' },
    });
    assert.equal(acceptRes.status, 200);
    const sharedKey = ((await acceptRes.json()) as { closet: { closetKey: string } }).closet.closetKey;

    for (const viewerToken of [owner.token, partner.token]) {
      const listRes = await fetch(`${baseUrl}/api/garments?closet=${encodeURIComponent(sharedKey)}`, {
        headers: { Authorization: `Bearer ${viewerToken}` },
      });
      assert.equal(listRes.status, 200);
      const listJson = await listRes.json();
      const item = listJson.garments.find((g: { id: number }) => Number(g.id) === gShared);
      assert.ok(item);
      assert.equal(Object.hasOwn(item, 'authenticity_recheck_status'), false);
      assert.equal(Object.hasOwn(item, 'authenticity_recheck_notes'), false);
    }

    // Leaving shared closet and reclaiming items succeeds, and deleting garment/account succeeds cleanly.
    const leavePartner = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${partner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reclaimOwnedItems: true }),
    });
    assert.equal(leavePartner.status, 200);
    const leaveOwner = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reclaimOwnedItems: true }),
    });
    assert.equal(leaveOwner.status, 200);

    const gDel = await seedGarment(owner, { name: 'Delete Me Coat', image_url: TINY_PNG_DATA_URL });
    assert.equal(
      (
        await fetch(`${baseUrl}/api/garments/${gShared}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${owner.token}` },
        })
      ).status,
      200
    );
    assert.ok(gDel > 0);
    const eraseRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmPermanentDelete: true, expectedMemberId: owner.id }),
    });
    assert.equal(eraseRes.status, 200);
    const remainingSubs = await db
      .prepare('SELECT COUNT(*) AS cnt FROM authenticity_submissions WHERE user_id = ?')
      .get(owner.id);
    assert.equal(Number(remainingSubs?.cnt), 0);
  });

  it('keeps the unauthenticated garment flow unchanged', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const user = await seedUser('fresh-flow');
    const gFresh = await seedGarment(user, { name: 'Unauthenticated Coat' });
    const sub = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: gFresh,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await mintOuterAngles(user, gFresh, 'fresh'),
    });
    assert.equal(sub.ok, true);
    assert.equal(sub.submission.isRecheck, false);
    assert.equal(
      (await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(gFresh))?.authenticity_status,
      'pending'
    );
    const cancelled = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: sub.submission.id,
      memberUserId: user.id,
      verdict: 'cancelled',
    });
    assert.equal(cancelled.ok, true);
    assert.equal(
      (await db.prepare('SELECT authenticity_status FROM garments WHERE id = ?').get(gFresh))?.authenticity_status,
      'unverified'
    );
  });

  it('handles unattached paid orders after reverting an authentic garment (30-min wait, re-edit, idempotent sweep, review list)', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const aiCredMod = await import('../../server/aiCredentialService.js');
    const user = await seedUser('paid-revert');
    await grantExtraCredits(user.id, aiCredMod.getCurrentPeriodYm(), 5);

    const gRevert = await seedGarment(user, { name: 'Paid Revert Coat', brand: 'Base', price: 1000000 });
    await authenticateInitial(user, gRevert, 'paid-rev-init');
    await fetch(`${baseUrl}/api/garments/${gRevert}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 1200000 }),
    });

    const baseMs = Date.now();
    const orderId = `authpay_revert_${crypto.randomBytes(6).toString('hex')}`;
    const under30Iso = new Date(baseMs - 25 * 60_000).toISOString();
    await db
      .prepare(
        `INSERT INTO authenticity_payment_orders (
          order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
          provider, status, payment_key, submission_id, expires_at, paid_at, created_at
        ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'sandbox', 'paid', ?, NULL, ?, ?, ?)`
      )
      .run(
        orderId,
        user.id,
        gRevert,
        `auth_sbx_${orderId}`,
        new Date(baseMs + 3600_000).toISOString(),
        under30Iso,
        new Date(baseMs - 26 * 60_000).toISOString()
      );

    // Revert garment back to certified values right after paying.
    const revertRes = await fetch(`${baseUrl}/api/garments/${gRevert}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 1000000 }),
    });
    assert.equal(revertRes.status, 200);

    // Member order readout marks the paid order unusable while garment is unedited.
    const readUnusable = await (
      await fetch(`${baseUrl}/api/authenticity/submissions?garmentId=${gRevert}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      })
    ).json();
    assert.equal(readUnusable.order.orderId, orderId);
    assert.equal(readUnusable.order.status, 'paid');
    assert.equal(readUnusable.order.unusable, true);

    // Under 30 minutes: neither sweep nor review list flags the order yet.
    const sweepEarly = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, { nowMs: baseMs });
    assert.equal(sweepEarly.refundPending, 0);
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(orderId))?.status,
      'paid'
    );
    const reviewEarly = await authServiceMod.listAuthenticityReview(db, baseMs);
    assert.equal(reviewEarly.some((r) => r.number === orderId), false);

    // Re-editing restores usability, and even past 30 minutes an eligible order stays paid.
    const reEditRes = await fetch(`${baseUrl}/api/garments/${gRevert}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 1300000 }),
    });
    assert.equal(reEditRes.status, 200);
    const readReusable = await (
      await fetch(`${baseUrl}/api/authenticity/submissions?garmentId=${gRevert}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      })
    ).json();
    assert.equal(readReusable.order.status, 'paid');
    assert.equal(readReusable.order.unusable, undefined);

    const over30Iso = new Date(baseMs - 31 * 60_000).toISOString();
    await db
      .prepare('UPDATE authenticity_payment_orders SET paid_at = ?, created_at = ? WHERE order_id = ?')
      .run(over30Iso, new Date(baseMs - 32 * 60_000).toISOString(), orderId);
    const sweepEligible = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, { nowMs: baseMs });
    assert.equal(sweepEligible.refundPending, 0);
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(orderId))?.status,
      'paid'
    );

    // Revert again after 30 minutes: review list flags it as payment_review, sweep marks refund_pending once.
    await fetch(`${baseUrl}/api/garments/${gRevert}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 1000000 }),
    });
    const reviewBefore = await authServiceMod.listAuthenticityReview(db, baseMs);
    assert.equal(
      reviewBefore.some((r) => r.number === orderId && r.status === 'payment_review'),
      true
    );

    const sweepFirst = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, { nowMs: baseMs });
    assert.equal(sweepFirst.refundPending, 1);
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(orderId))?.status,
      'refund_pending'
    );

    const sweepSecond = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, { nowMs: baseMs });
    assert.equal(sweepSecond.refundPending, 0);
    const refundEvtCnt = await db
      .prepare('SELECT COUNT(*) AS cnt FROM payment_events WHERE event_id = ?')
      .get(`auth_refund_pending:${orderId}`);
    assert.equal(Number(refundEvtCnt?.cnt), 1);

    const reviewAfter = await authServiceMod.listAuthenticityReview(db, baseMs);
    const matchingAfter = reviewAfter.filter((r) => r.number === orderId);
    assert.equal(matchingAfter.length, 1);
    assert.equal(matchingAfter[0].status, 'refund_pending');

    const readAfter = await (
      await fetch(`${baseUrl}/api/authenticity/submissions?garmentId=${gRevert}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      })
    ).json();
    assert.equal(readAfter.order.status, 'refund_pending');
  });

  it('dispatches the locked garment row to the partner and rejects category changes between pre-lock read and lock', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const aiCredMod = await import('../../server/aiCredentialService.js');
    const user = await seedUser('lock-dispatch');
    await grantExtraCredits(user.id, aiCredMod.getCurrentPeriodYm(), 8);

    const prevLgKey = process.env.LEGITGRAILS_API_KEY;
    process.env.LEGITGRAILS_API_KEY = ['test', 'live', 'lg', 'key', 'lock'].join('-');
    const origPrepare = db.prepare.bind(db);

    const mutateAfterFirstSelect = (targetId: number, applySql: () => Promise<unknown>) => {
      let mutated = false;
      db.prepare = ((sql: string) => {
        const stmt = origPrepare(sql);
        if (!mutated && sql.includes('SELECT * FROM garments WHERE id = ?')) {
          return {
            ...stmt,
            async get(...params: unknown[]) {
              const row = await stmt.get(...params);
              if (row && !mutated && Number(params[0]) === targetId) {
                mutated = true;
                await applySql();
              }
              return row;
            },
          };
        }
        return stmt;
      }) as typeof db.prepare;
      return () => {
        db.prepare = origPrepare;
        return mutated;
      };
    };

    try {
      // 1. Recheck: brand/name/price mutate after pre-lock read -> partner and recheck_snapshot_json match locked row.
      const gRaceRecheck = await seedGarment(user, {
        name: 'PreLock Recheck Coat',
        brand: 'PreBrand',
        price: 1000000,
      });
      await authenticateInitial(user, gRaceRecheck, 'lock-rc-init');
      await fetch(`${baseUrl}/api/garments/${gRaceRecheck}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand: 'MidBrand', price: 1100000 }),
      });
      const rcAngles = await mintOuterAngles(user, gRaceRecheck, 'lock-rc');
      const sentRecheck: { body: Record<string, unknown> | null } = { body: null };
      const restoreRc = mutateAfterFirstSelect(gRaceRecheck, () =>
        origPrepare('UPDATE garments SET brand = ?, name = ?, price = ? WHERE id = ?').run(
          'LockedBrand',
          'Locked Recheck Coat',
          1750000,
          gRaceRecheck
        )
      );
      let rcOut;
      try {
        rcOut = await authServiceMod.createAuthenticitySubmission(db, {
          user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
          authorizedClosets: [user.defaultCloset],
          garmentId: gRaceRecheck,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: true,
          capturedAngles: rcAngles,
          fetchImpl: async (_url, init) => {
            sentRecheck.body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
            return Response.json({ order_id: 'lg_lock_rc' });
          },
        });
      } finally {
        assert.equal(restoreRc(), true);
      }
      assert.equal(rcOut.ok, true);
      assert.equal(sentRecheck.body?.brand, 'LockedBrand');
      assert.equal(sentRecheck.body?.item_name, 'Locked Recheck Coat');
      const rcSnapRow = await db
        .prepare('SELECT recheck_snapshot_json FROM authenticity_submissions WHERE id = ?')
        .get(rcOut.submission.id);
      const rcSnap = JSON.parse(String(rcSnapRow.recheck_snapshot_json));
      assert.equal(rcSnap.brand, 'lockedbrand');
      assert.equal(rcSnap.price, 1750000);

      // 2. First-time check: partner payload and certified baseline both come from locked row.
      const gRaceFirst = await seedGarment(user, {
        name: 'PreLock First Coat',
        brand: 'FirstPre',
        price: 900000,
      });
      const firstAngles = await mintOuterAngles(user, gRaceFirst, 'lock-first');
      const sentFirst: { body: Record<string, unknown> | null } = { body: null };
      const restoreFirst = mutateAfterFirstSelect(gRaceFirst, () =>
        origPrepare('UPDATE garments SET brand = ?, name = ?, price = ? WHERE id = ?').run(
          'FirstLocked',
          'Locked First Coat',
          1450000,
          gRaceFirst
        )
      );
      let firstOut;
      try {
        firstOut = await authServiceMod.createAuthenticitySubmission(db, {
          user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
          authorizedClosets: [user.defaultCloset],
          garmentId: gRaceFirst,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: true,
          capturedAngles: firstAngles,
          fetchImpl: async (_url, init) => {
            sentFirst.body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
            return Response.json({ order_id: 'lg_lock_first' });
          },
        });
      } finally {
        assert.equal(restoreFirst(), true);
      }
      assert.equal(firstOut.ok, true);
      assert.equal(sentFirst.body?.brand, 'FirstLocked');
      assert.equal(sentFirst.body?.item_name, 'Locked First Coat');
      const firstGarmentRow = await db
        .prepare('SELECT authenticity_certified_json FROM garments WHERE id = ?')
        .get(gRaceFirst);
      const firstSnap = JSON.parse(String(firstGarmentRow.authenticity_certified_json));
      assert.equal(firstSnap.brand, 'firstlocked');
      assert.equal(firstSnap.price, 1450000);

      // 3. Category changes angle group between pre-lock read and lock -> 409 GARMENT_MOVED_CONFLICT, no submission or credit debit.
      const gAngleChange = await seedGarment(user, {
        name: 'Angle Shift Item',
        category: 'outer',
        subcategory: 'coat',
        brand: 'ShiftBrand',
      });
      const shiftAngles = await mintOuterAngles(user, gAngleChange, 'lock-shift');
      const creditsBeforeShift = await authServiceMod.getMonthlyAuthCreditSummary(db, {
        userId: user.id,
        subscriptionTier: 'premium',
      });
      const restoreShift = mutateAfterFirstSelect(gAngleChange, () =>
        origPrepare('UPDATE garments SET category = ?, subcategory = ? WHERE id = ?').run(
          'shoes',
          'sneakers',
          gAngleChange
        )
      );
      let shiftOut;
      try {
        shiftOut = await authServiceMod.createAuthenticitySubmission(db, {
          user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
          authorizedClosets: [user.defaultCloset],
          garmentId: gAngleChange,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: true,
          capturedAngles: shiftAngles,
          fetchImpl: async () => Response.json({ order_id: 'should_not_send' }),
        });
      } finally {
        assert.equal(restoreShift(), true);
      }
      assert.equal(shiftOut.ok, false);
      assert.equal(shiftOut.status, 409);
      assert.equal(shiftOut.code, 'GARMENT_MOVED_CONFLICT');
      const shiftSubs = await db
        .prepare('SELECT COUNT(*) AS cnt FROM authenticity_submissions WHERE garment_id = ?')
        .get(gAngleChange);
      assert.equal(Number(shiftSubs?.cnt), 0);
      const creditsAfterShift = await authServiceMod.getMonthlyAuthCreditSummary(db, {
        userId: user.id,
        subscriptionTier: 'premium',
      });
      assert.equal(creditsAfterShift.remaining, creditsBeforeShift.remaining);
    } finally {
      db.prepare = origPrepare;
      if (prevLgKey === undefined) delete process.env.LEGITGRAILS_API_KEY;
      else process.env.LEGITGRAILS_API_KEY = prevLgKey;
    }
  });

  it('keeps edited date when equal to submission timestamp and advances it on subsequent edits during open recheck', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const aiCredMod = await import('../../server/aiCredentialService.js');
    const user = await seedUser('edit-ts');
    await grantExtraCredits(user.id, aiCredMod.getCurrentPeriodYm(), 6);

    // Same millisecond as submission created_at -> keep date.
    const gSameMs = await seedGarment(user, { name: 'Same Ms Coat', brand: 'One', price: 800000 });
    await authenticateInitial(user, gSameMs, 'same-ms-init', Date.now() - 40_000);
    await fetch(`${baseUrl}/api/garments/${gSameMs}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 850000 }),
    });
    const sameSubmitMs = Date.now() - 10_000;
    const sameSubmitIso = new Date(sameSubmitMs).toISOString();
    const rcSame = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: gSameMs,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await mintOuterAngles(user, gSameMs, 'same-ms-rc'),
      nowMs: sameSubmitMs,
    });
    await db
      .prepare('UPDATE garments SET price = 890000, authenticity_edited_at = ? WHERE id = ?')
      .run(sameSubmitIso, gSameMs);
    const sameApproved = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: rcSame.submission.id,
      memberUserId: user.id,
      verdict: 'authentic',
      nowMs: Date.now(),
    });
    assert.equal(sameApproved.authenticityEdited, true);
    assert.equal(sameApproved.authenticityEditedAt, sameSubmitIso);

    // Second edit while recheck is open advances authenticity_edited_at to the newer PATCH time.
    const gDoubleEdit = await seedGarment(user, { name: 'Double Edit Coat', brand: 'Start', price: 700000 });
    await authenticateInitial(user, gDoubleEdit, 'dbl-edit-init', Date.now() - 40_000);
    const firstPatch = await (
      await fetch(`${baseUrl}/api/garments/${gDoubleEdit}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ price: 750000 }),
      })
    ).json();
    const firstEditedAt = String(firstPatch.garment.authenticity_edited_at);
    const rcDoubleSubmitMs = Date.parse(firstEditedAt) + 50;
    const rcDouble = await authServiceMod.createAuthenticitySubmission(db, {
      user: { id: user.id, role: 'member', subscriptionTier: 'premium' },
      authorizedClosets: [user.defaultCloset],
      garmentId: gDoubleEdit,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      capturedAngles: await mintOuterAngles(user, gDoubleEdit, 'dbl-edit-rc'),
      nowMs: rcDoubleSubmitMs,
    });
    await new Promise((resolve) => setTimeout(resolve, 65));
    const secondPatch = await (
      await fetch(`${baseUrl}/api/garments/${gDoubleEdit}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ price: 820000 }),
      })
    ).json();
    const secondEditedAt = String(secondPatch.garment.authenticity_edited_at);
    assert.ok(Date.parse(secondEditedAt) > Date.parse(firstEditedAt));
    assert.ok(Date.parse(secondEditedAt) >= rcDoubleSubmitMs);
    const doubleApproved = await authServiceMod.applyAuthenticityVerdict(db, {
      submissionId: rcDouble.submission.id,
      memberUserId: user.id,
      verdict: 'authentic',
      nowMs: Date.now() + 1000,
    });
    assert.equal(doubleApproved.authenticityEdited, true);
    assert.equal(doubleApproved.authenticityEditedAt, secondEditedAt);
  });

  it('paginates past 25 eligible paid orders, locks confirming refunds, handles whitespace paid_at, and rechecks review list without needless hashes', async () => {
    const authServiceMod = await import('../../server/authenticity/authenticityService.js');
    const aiCredMod = await import('../../server/aiCredentialService.js');
    const user = await seedUser('sweep-review-v2');
    await grantExtraCredits(user.id, aiCredMod.getCurrentPeriodYm(), 10);

    const baseMs = Date.now();
    const expiresIso = new Date(baseMs + 3600_000).toISOString();

    // 1. 25 older eligible paid orders must not starve a newer ineligible paid order.
    const gEligible = await seedGarment(user, { name: 'Eligible Sweep Coat', brand: 'Base', price: 1000000 });
    await authenticateInitial(user, gEligible, 'sw2-elig');
    await fetch(`${baseUrl}/api/garments/${gEligible}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: 1250000 }),
    });
    const eligibleOrderIds: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const oid = `authpay_sw2_elig_${String(i).padStart(2, '0')}`;
      eligibleOrderIds.push(oid);
      const paidIso = new Date(baseMs - (90 - i) * 60_000).toISOString();
      await db
        .prepare(
          `INSERT INTO authenticity_payment_orders (
            order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
            provider, status, payment_key, submission_id, expires_at, paid_at, created_at
          ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'sandbox', 'paid', ?, NULL, ?, ?, ?)`
        )
        .run(oid, user.id, gEligible, `auth_sbx_${oid}`, expiresIso, paidIso, paidIso);
    }

    const gIneligible = await seedGarment(user, { name: 'Ineligible Sweep Coat', brand: 'Base', price: 1000000 });
    await authenticateInitial(user, gIneligible, 'sw2-inelig');
    const ineligOrderId = `authpay_sw2_inelig_${crypto.randomBytes(4).toString('hex')}`;
    const ineligPaidIso = new Date(baseMs - 40 * 60_000).toISOString();
    await db
      .prepare(
        `INSERT INTO authenticity_payment_orders (
          order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
          provider, status, payment_key, submission_id, expires_at, paid_at, created_at
        ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'sandbox', 'paid', ?, NULL, ?, ?, ?)`
      )
      .run(ineligOrderId, user.id, gIneligible, `auth_sbx_${ineligOrderId}`, expiresIso, ineligPaidIso, ineligPaidIso);

    const sweepPage = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, { nowMs: baseMs });
    assert.equal(sweepPage.refundPending, 1);
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(ineligOrderId))?.status,
      'refund_pending'
    );
    for (const oid of eligibleOrderIds) {
      assert.equal(
        (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(oid))?.status,
        'paid'
      );
    }
    const sweepPageRepeat = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, { nowMs: baseMs });
    assert.equal(sweepPageRepeat.refundPending, 0);

    // 2. Confirming sweep re-checks eligibility under lock: editing just before refund leaves order paid.
    const gConfirmRace = await seedGarment(user, { name: 'Confirm Race Coat', brand: 'Base', price: 1000000 });
    await authenticateInitial(user, gConfirmRace, 'sw2-conf-race');
    const confirmRaceOrderId = `authpay_sw2_conf_${crypto.randomBytes(4).toString('hex')}`;
    await db
      .prepare(
        `INSERT INTO authenticity_payment_orders (
          order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
          provider, status, payment_key, confirm_claim_token, expires_at, created_at
        ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'toss_portone', 'confirming', ?, ?, ?, ?)`
      )
      .run(
        confirmRaceOrderId,
        user.id,
        gConfirmRace,
        `pk_${confirmRaceOrderId}`,
        `tok_${confirmRaceOrderId}`,
        expiresIso,
        new Date(baseMs - 20 * 60_000).toISOString()
      );

    const origPrepare = db.prepare.bind(db);
    let confirmEditInjected = false;
    db.prepare = ((sql: string) => {
      const stmt = origPrepare(sql);
      if (!confirmEditInjected && sql.includes('SELECT id, authenticity_status FROM garments WHERE id = ?')) {
        return {
          ...stmt,
          async get(...params: unknown[]) {
            const row = await stmt.get(...params);
            if (!confirmEditInjected && Number(params[0]) === gConfirmRace) {
              confirmEditInjected = true;
              await origPrepare('UPDATE garments SET price = ?, authenticity_edited_at = ? WHERE id = ?').run(
                1550000,
                new Date(baseMs).toISOString(),
                gConfirmRace
              );
            }
            return row;
          },
        };
      }
      return stmt;
    }) as typeof db.prepare;
    let sweepConfirmRace;
    try {
      sweepConfirmRace = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, {
        nowMs: baseMs,
        lookupPaymentImpl: async ({ orderId, amountKrw }) => ({
          ok: true,
          state: 'paid',
          providerPaymentId: `pg_${orderId}`,
          amountKrw,
        }),
      });
    } finally {
      db.prepare = origPrepare;
    }
    assert.equal(confirmEditInjected, true);
    assert.equal(sweepConfirmRace.settledPaid, 1);
    assert.equal(sweepConfirmRace.refundPending, 0);
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(confirmRaceOrderId))?.status,
      'paid'
    );

    // 3. Whitespace-only paid_at falls back to created_at in both SQL and JS.
    const gBlankOld = await seedGarment(user, { name: 'Blank Paid Old', brand: 'Base', price: 1000000 });
    const gBlankFresh = await seedGarment(user, { name: 'Blank Paid Fresh', brand: 'Base', price: 1000000 });
    await authenticateInitial(user, gBlankOld, 'sw2-blank-old');
    await authenticateInitial(user, gBlankFresh, 'sw2-blank-fresh');
    const blankOldOrderId = `authpay_sw2_blank_old_${crypto.randomBytes(4).toString('hex')}`;
    const blankFreshOrderId = `authpay_sw2_blank_fresh_${crypto.randomBytes(4).toString('hex')}`;
    const blankOldCreatedIso = new Date(baseMs - 35 * 60_000).toISOString();
    const blankFreshCreatedIso = new Date(baseMs - 10 * 60_000).toISOString();
    await db
      .prepare(
        `INSERT INTO authenticity_payment_orders (
          order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
          provider, status, payment_key, submission_id, expires_at, paid_at, created_at
        ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'sandbox', 'paid', ?, NULL, ?, '   ', ?)`
      )
      .run(blankOldOrderId, user.id, gBlankOld, `auth_sbx_${blankOldOrderId}`, expiresIso, blankOldCreatedIso);
    await db
      .prepare(
        `INSERT INTO authenticity_payment_orders (
          order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
          provider, status, payment_key, submission_id, expires_at, paid_at, created_at
        ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'sandbox', 'paid', ?, NULL, ?, '   ', ?)`
      )
      .run(blankFreshOrderId, user.id, gBlankFresh, `auth_sbx_${blankFreshOrderId}`, expiresIso, blankFreshCreatedIso);

    const reviewBlank = await authServiceMod.listAuthenticityReview(db, baseMs);
    const matchedBlankOld = reviewBlank.find((r) => r.number === blankOldOrderId);
    assert.ok(matchedBlankOld);
    assert.equal(matchedBlankOld.status, 'payment_review');
    assert.equal(matchedBlankOld.since, blankOldCreatedIso);
    assert.equal(reviewBlank.some((r) => r.number === blankFreshOrderId), false);

    const sweepBlank = await authServiceMod.sweepStaleConfirmingPaymentOrders(db, { nowMs: baseMs });
    assert.equal(sweepBlank.refundPending, 1);
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(blankOldOrderId))?.status,
      'refund_pending'
    );
    assert.equal(
      (await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?').get(blankFreshOrderId))?.status,
      'paid'
    );

    // 4. listAuthenticityReview drops orders attached mid-scan and skips image hashing when non-image fields suffice.
    const gReviewRace = await seedGarment(user, { name: 'Review Race Coat', brand: 'Base', price: 1000000 });
    await authenticateInitial(user, gReviewRace, 'sw2-rev-race');
    const reviewRaceOrderId = `authpay_sw2_revrace_${crypto.randomBytes(4).toString('hex')}`;
    const oldPaidIso = new Date(baseMs - 40 * 60_000).toISOString();
    await db
      .prepare(
        `INSERT INTO authenticity_payment_orders (
          order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
          provider, status, payment_key, submission_id, expires_at, paid_at, created_at
        ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'sandbox', 'paid', ?, NULL, ?, ?, ?)`
      )
      .run(reviewRaceOrderId, user.id, gReviewRace, `auth_sbx_${reviewRaceOrderId}`, expiresIso, oldPaidIso, oldPaidIso);

    let attachInjected = false;
    db.prepare = ((sql: string) => {
      const stmt = origPrepare(sql);
      if (!attachInjected && sql.includes('SELECT * FROM garments WHERE id = ?')) {
        return {
          ...stmt,
          async get(...params: unknown[]) {
            const row = await stmt.get(...params);
            if (!attachInjected && Number(params[0]) === gReviewRace) {
              attachInjected = true;
              await origPrepare('UPDATE authenticity_payment_orders SET submission_id = 777 WHERE order_id = ?').run(
                reviewRaceOrderId
              );
            }
            return row;
          },
        };
      }
      return stmt;
    }) as typeof db.prepare;
    let reviewRace;
    try {
      reviewRace = await authServiceMod.listAuthenticityReview(db, baseMs);
    } finally {
      db.prepare = origPrepare;
    }
    assert.equal(attachInjected, true);
    assert.equal(reviewRace.some((r) => r.number === reviewRaceOrderId), false);

    const gHashBrandDiff = await seedGarment(user, {
      name: 'Hash Skip Brand',
      brand: 'NewBrand',
      price: 1000000,
      image_url: '/uploads/new-photo.webp',
    });
    const gHashSameUrl = await seedGarment(user, {
      name: 'Hash Skip Same URL',
      brand: 'SameBrand',
      price: 1000000,
      image_url: '/uploads/same-photo.webp',
    });
    await db
      .prepare("UPDATE garments SET authenticity_status = 'authentic', authenticity_certified_json = ? WHERE id = ?")
      .run(
        JSON.stringify({
          image_url: '/uploads/old-photo.webp',
          brand: 'oldbrand',
          price: 1000000,
          image_sha256: 'a'.repeat(64),
        }),
        gHashBrandDiff
      );
    await db
      .prepare("UPDATE garments SET authenticity_status = 'authentic', authenticity_certified_json = ? WHERE id = ?")
      .run(
        JSON.stringify({
          image_url: '/uploads/same-photo.webp',
          brand: 'samebrand',
          price: 1000000,
          image_sha256: 'c'.repeat(64),
        }),
        gHashSameUrl
      );
    const hashDiffOrderId = `authpay_sw2_hdiff_${crypto.randomBytes(4).toString('hex')}`;
    const hashSameOrderId = `authpay_sw2_hsame_${crypto.randomBytes(4).toString('hex')}`;
    await db
      .prepare(
        `INSERT INTO authenticity_payment_orders (
          order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
          provider, status, payment_key, submission_id, expires_at, paid_at, created_at
        ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'sandbox', 'paid', ?, NULL, ?, ?, ?)`
      )
      .run(hashDiffOrderId, user.id, gHashBrandDiff, `auth_sbx_${hashDiffOrderId}`, expiresIso, oldPaidIso, oldPaidIso);
    await db
      .prepare(
        `INSERT INTO authenticity_payment_orders (
          order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
          provider, status, payment_key, submission_id, expires_at, paid_at, created_at
        ) VALUES (?, ?, ?, 'legitgrails', 'standard', 19000, 0, 'sandbox', 'paid', ?, NULL, ?, ?, ?)`
      )
      .run(hashSameOrderId, user.id, gHashSameUrl, `auth_sbx_${hashSameOrderId}`, expiresIso, oldPaidIso, oldPaidIso);

    const origReadUploadBuffer = dbMod.storage.readUploadBuffer.bind(dbMod.storage);
    let hashReads = 0;
    dbMod.storage.readUploadBuffer = async (filename: string) => {
      hashReads += 1;
      return origReadUploadBuffer(filename);
    };
    let reviewHashCheck;
    try {
      reviewHashCheck = await authServiceMod.listAuthenticityReview(db, baseMs);
    } finally {
      dbMod.storage.readUploadBuffer = origReadUploadBuffer;
    }
    assert.equal(hashReads, 0);
    assert.equal(reviewHashCheck.some((r) => r.number === hashDiffOrderId), false);
    assert.equal(
      reviewHashCheck.some((r) => r.number === hashSameOrderId && r.status === 'payment_review'),
      true
    );
  });
});
