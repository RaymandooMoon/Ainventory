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
});
