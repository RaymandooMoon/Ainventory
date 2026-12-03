/**
 * server/authenticity/authenticityService.js
 * ---------------------------------------------------------------------------
 * Phase 3 — Authenticity Guard Core Domain Service:
 *  - Enforces strict fresh live-camera capture (`purpose: 'authenticity_check'`)
 *    for ALL required angles — zero gallery uploads, zero reuse of old photos.
 *  - Consumes all 4 live proofs, checks active orders, and debits Pro monthly
 *    credits atomically inside a single DB transaction (full rollback on any
 *    failure + PostgreSQL `FOR UPDATE` locks on `users` & `garments`).
 *  - Fail-closed `402 PAYMENT_REQUIRED` guard preventing unpaid live-partner B2B
 *    orders when `paymentMethod === 'paid_order'`.
 *  - Processes idempotent HMAC-SHA256 partner webhooks transactionally, promotes
 *    authenticated garments into Diablo II `Rare`/`Set`/`Unique`/`Crafted` frames,
 *    awards garment-idempotent Atelier XP, and supports Archivist T4 inscriptions.
 */

import crypto from 'node:crypto';
import { computeGarmentInventoryGrade } from '../../src/shared/inventoryRarityEngine.js';
import { getCurrentPeriodYm } from '../aiCredentialService.js';
import { isWishlistClosetKey } from '../closetService.js';
import {
  computeBufferSha256,
  decodeImageDataUrl,
  getCategoryPriceBenchmarks,
  verifyAndConsumePossessionProof,
  verifyPossessionProofToken,
} from '../possessionProofService.js';
import { awardProgressionXp, getProgressionSnapshot } from '../progressionService.js';
import {
  DEFAULT_PRO_MONTHLY_AUTH_CREDITS,
  computeAuthenticityPricing,
  getAuthenticityPartnerAdapter,
  getRequiredAnglesForCategory,
  verifyPartnerWebhookSignature,
} from './partnerRegistry.js';

const ALLOWED_FINAL_VERDICTS = new Set(['authentic', 'counterfeit', 'inconclusive', 'cancelled']);
const MAX_CAPTURED_ANGLES = 10;
export const WEBHOOK_TIMESTAMP_TOLERANCE_MS = 5 * 60 * 1000;
const WEBHOOK_TIMESTAMP_FIELDS = Object.freeze(['timestamp', 'event_timestamp', 'sent_at']);
const initializedDbs = new WeakSet();

class RollbackOutcomeError extends Error {
  constructor(payload) {
    super(payload?.code || 'ROLLBACK_OUTCOME');
    this.name = 'RollbackOutcomeError';
    this.payload = payload;
  }
}

function parsePositiveInt(val) {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function ensureAuthenticityTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS authenticity_submissions (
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
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_auth_submissions_user_garment
      ON authenticity_submissions (user_id, garment_id, created_at)
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_auth_submissions_partner_order
      ON authenticity_submissions (partner_id, partner_order_id)
  `);

  // Enforce at most 1 active submission per garment at the DB level
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_submissions_active_garment
      ON authenticity_submissions (garment_id)
      WHERE status IN ('submitted', 'in_review')
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS authenticity_credit_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      period_ym TEXT NOT NULL,
      delta INTEGER NOT NULL,
      reason TEXT NOT NULL,
      submission_id INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_auth_credit_ledger_user_period
      ON authenticity_credit_ledger (user_id, period_ym)
  `);

  // Prevent double debit or double refund for the same submission + reason
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_credit_ledger_sub_reason
      ON authenticity_credit_ledger (submission_id, reason)
      WHERE submission_id IS NOT NULL
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS authenticity_webhook_events (
      event_key TEXT PRIMARY KEY,
      partner_id TEXT NOT NULL,
      external_order_id TEXT NOT NULL,
      verdict TEXT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureAuthenticityTables(db);
}

export function resolveMonthlyAuthCreditAllowance({
  subscriptionTier = 'free',
  role = 'member',
  env = process.env,
}) {
  const isPro =
    role === 'admin' ||
    String(subscriptionTier || '').trim().toLowerCase() === 'pro' ||
    String(subscriptionTier || '').trim().toLowerCase() === 'premium';
  if (!isPro) return { isPro: false, totalAllowance: 0 };
  const envCredits = Number(env.PRO_MONTHLY_AUTH_INCLUDED_CREDITS);
  const totalAllowance =
    Number.isFinite(envCredits) && envCredits >= 0
      ? Math.floor(envCredits)
      : DEFAULT_PRO_MONTHLY_AUTH_CREDITS;
  return { isPro: true, totalAllowance };
}

export async function getMonthlyAuthCreditSummary(
  db,
  { userId, subscriptionTier = 'free', role = 'member', env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const uid = parsePositiveInt(userId);
  const periodYm = getCurrentPeriodYm(nowMs);
  const allowance = resolveMonthlyAuthCreditAllowance({ subscriptionTier, role, env });
  if (!uid) {
    return { periodYm, isPro: allowance.isPro, totalAllowance: allowance.totalAllowance, used: 0, remaining: 0 };
  }
  const row = await db
    .prepare(
      'SELECT COALESCE(SUM(delta), 0) AS net_delta FROM authenticity_credit_ledger WHERE user_id = ? AND period_ym = ?'
    )
    .get(uid, periodYm);
  const netDelta = Number(row?.net_delta || 0);
  const used = Math.max(0, -netDelta);
  const remaining = Math.min(allowance.totalAllowance, Math.max(0, allowance.totalAllowance + netDelta));
  return {
    periodYm,
    isPro: allowance.isPro,
    totalAllowance: allowance.totalAllowance,
    used,
    remaining,
  };
}

function formatSubmissionRow(row) {
  if (!row) return null;
  let capturedAngles = [];
  try {
    capturedAngles = JSON.parse(row.captured_angles_json || '[]');
  } catch {
    capturedAngles = [];
  }
  return {
    id: Number(row.id),
    submissionUid: row.submission_uid,
    garmentId: Number(row.garment_id),
    partnerId: row.partner_id,
    partnerMode: row.partner_mode,
    partnerOrderId: row.partner_order_id || null,
    turnaroundTier: row.turnaround_tier,
    paymentMethod: row.payment_method,
    chargedKrw: Number(row.charged_krw || 0),
    discountKrw: Number(row.discount_krw || 0),
    status: row.status,
    verdictConfidence: row.verdict_confidence != null ? Number(row.verdict_confidence) : null,
    verdictNotes: row.verdict_notes || null,
    certificateCode: row.certificate_code || null,
    certificateSha256: row.certificate_sha256 || null,
    capturedAngles,
    createdAt: row.created_at,
    completedAt: row.completed_at || null,
    updatedAt: row.updated_at,
  };
}

export async function listUserAuthenticitySubmissions(db, { userId, garmentId = null }) {
  await ensureLazy(db);
  const uid = parsePositiveInt(userId);
  if (!uid) return [];
  const gid = garmentId != null ? parsePositiveInt(garmentId) : null;
  if (gid) {
    const rows = await db
      .prepare(
        `SELECT * FROM authenticity_submissions
         WHERE user_id = ? AND garment_id = ?
         ORDER BY id DESC LIMIT 20`
      )
      .all(uid, gid);
    return (rows || []).map(formatSubmissionRow);
  }
  const rows = await db
    .prepare(
      `SELECT * FROM authenticity_submissions
       WHERE user_id = ?
       ORDER BY id DESC LIMIT 50`
    )
    .all(uid);
  return (rows || []).map(formatSubmissionRow);
}

export async function getUserAuthenticitySubmissionById(db, { userId, submissionId }) {
  await ensureLazy(db);
  const uid = parsePositiveInt(userId);
  const sid = parsePositiveInt(submissionId);
  if (!uid || !sid) return null;
  const row = await db
    .prepare('SELECT * FROM authenticity_submissions WHERE id = ? AND user_id = ?')
    .get(sid, uid);
  return formatSubmissionRow(row);
}

/**
 * Create a new Authenticity Guard order bound strictly to fresh live-camera
 * `authenticity_check` possession proofs (zero gallery uploads / zero photo reuse).
 * All proof consumption, active-order uniqueness, and credit debits execute inside
 * a single rollback-safe DB transaction.
 */
export async function createAuthenticitySubmission(
  db,
  {
    user,
    authorizedClosets,
    garmentId,
    partnerId = 'legitgrails',
    turnaroundTier = 'standard',
    useProCredit = false,
    capturedAngles = [],
    callbackOrigin = '',
    fetchImpl = globalThis.fetch,
    env = process.env,
    nowMs = Date.now(),
  }
) {
  await ensureLazy(db);
  const uid = parsePositiveInt(user?.id);
  const gid = parsePositiveInt(garmentId);
  if (!uid || !gid) {
    return { ok: false, status: 400, code: 'INVALID_SUBMISSION_PARAMS', error: '유효하지 않은 감정 요청입니다.' };
  }

  const adapter = getAuthenticityPartnerAdapter(partnerId, env);
  if (!adapter) {
    return { ok: false, status: 400, code: 'UNKNOWN_PARTNER', error: '지원하지 않는 감정기관입니다.' };
  }
  if (!adapter.meta.available) {
    return {
      ok: false,
      status: 503,
      code: 'PARTNER_UNAVAILABLE',
      error: adapter.meta.comingSoonReasonKo || '선택한 감정기관을 아직 사용할 수 없습니다.',
    };
  }

  const garment = await db.prepare('SELECT * FROM garments WHERE id = ?').get(gid);
  if (!garment) {
    return { ok: false, status: 404, code: 'GARMENT_NOT_FOUND', error: '의류를 찾을 수 없습니다.' };
  }
  const garmentCloset = String(garment.closet_owner || '');
  if (isWishlistClosetKey(garmentCloset)) {
    return {
      ok: false,
      status: 400,
      code: 'WISHLIST_NOT_VERIFIABLE',
      error: '실제로 보유한 옷장의 의류만 정가품 검사를 신청할 수 있습니다.',
    };
  }
  const ownedClosets = Array.isArray(authorizedClosets) ? authorizedClosets : [];
  if (!ownedClosets.includes(garmentCloset)) {
    return {
      ok: false,
      status: 403,
      code: 'GARMENT_FORBIDDEN',
      error: '본인 소유 옷장의 의류만 정가품 검사를 신청할 수 있습니다.',
    };
  }

  // Validate required multi-angle fresh live-camera shots & pre-verify tokens read-only
  const requiredAngles = getRequiredAnglesForCategory(garment.category, garment.subcategory);
  if (
    !Array.isArray(capturedAngles) ||
    capturedAngles.length < requiredAngles.length ||
    capturedAngles.length > MAX_CAPTURED_ANGLES
  ) {
    return {
      ok: false,
      status: 400,
      code: 'INCOMPLETE_LIVE_ANGLES',
      error: `필수 라이브 촬영 각도 ${requiredAngles.length}장을 모두 새로 촬영해 주세요.`,
    };
  }

  const angleMap = new Map();
  for (const item of capturedAngles) {
    const key = String(item?.angleKey || '').trim();
    if (key) angleMap.set(key, item);
  }

  const validatedFrames = [];
  const seenChallengeIds = new Set();
  for (const reqAngle of requiredAngles) {
    const submitted = angleMap.get(reqAngle.key);
    if (!submitted) {
      return {
        ok: false,
        status: 400,
        code: 'MISSING_REQUIRED_ANGLE',
        error: `'${reqAngle.labelKo}' 라이브 촬영 사진이 누락되었습니다.`,
      };
    }
    const decoded = decodeImageDataUrl(submitted.imageDataUrl);
    if (!decoded) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_LIVE_IMAGE',
        error: `'${reqAngle.labelKo}' 이미지 형식이 올바르지 않습니다.`,
      };
    }
    const proofToken = String(submitted.possessionProofToken || submitted.captureProofToken || '').trim();
    if (!proofToken) {
      return {
        ok: false,
        status: 403,
        code: 'LIVE_POSSESSION_PROOF_REQUIRED',
        error: '정가품 검사는 갤러리 업로드가 불가하며, 각 앵글마다 신규 라이브 카메라 인증 토큰이 필요합니다.',
      };
    }

    // Read-only signature & claim pre-check before touching DB (avoids burning tokens on invalid inputs)
    const claims = verifyPossessionProofToken(proofToken, env);
    if (!claims) {
      return {
        ok: false,
        status: 422,
        code: 'POSSESSION_PROOF_INVALID',
        error: '실물 촬영 인증 토큰이 유효하지 않거나 만료되었습니다.',
      };
    }
    if (Number(claims.userId) !== uid) {
      return {
        ok: false,
        status: 403,
        code: 'POSSESSION_PROOF_USER_MISMATCH',
        error: '본인이 촬영한 실물 인증 토큰이 아닙니다.',
      };
    }
    if (claims.purpose !== 'authenticity_check') {
      return {
        ok: false,
        status: 422,
        code: 'POSSESSION_PROOF_PURPOSE_MISMATCH',
        error: '정가품 검사 전용 라이브 촬영 토큰이 아닙니다.',
      };
    }
    if (Number(claims.garmentId) !== gid) {
      return {
        ok: false,
        status: 422,
        code: 'POSSESSION_PROOF_GARMENT_MISMATCH',
        error: '다른 의류에 발급된 실물 인증 토큰입니다.',
      };
    }
    const imageSha256 = computeBufferSha256(decoded.buffer);
    if (claims.imageSha256 !== imageSha256) {
      return {
        ok: false,
        status: 422,
        code: 'POSSESSION_PROOF_HASH_MISMATCH',
        error: '인증된 라이브 촬영 이미지와 업로드 이미지가 일치하지 않습니다.',
      };
    }
    if (seenChallengeIds.has(claims.challengeId)) {
      return {
        ok: false,
        status: 409,
        code: 'DUPLICATE_PROOF_TOKEN',
        error: '각 촬영 각도마다 서로 다른 라이브 카메라 촬영본이 필요합니다.',
      };
    }
    seenChallengeIds.add(claims.challengeId);

    validatedFrames.push({
      angleKey: reqAngle.key,
      labelKo: reqAngle.labelKo,
      imageDataUrl: submitted.imageDataUrl,
      imageSha256,
      mimeType: decoded.mime,
      possessionProofToken: proofToken,
    });
  }

  let hasMasterAppraiserPerk = false;
  try {
    const prog = await getProgressionSnapshot(db, uid);
    hasMasterAppraiserPerk = Boolean(prog?.activePerks?.masterAppraiser);
  } catch {
    hasMasterAppraiserPerk = false;
  }

  const periodYm = getCurrentPeriodYm(nowMs);
  const submissionUid = `auth_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const cleanTier = turnaroundTier === 'express' ? 'express' : 'standard';
  const nowIso = new Date(nowMs).toISOString();

  const runTx =
    typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  let txResult;
  try {
    txResult = await runTx(async (tx) => {
      const conn = tx || db;
      // Deterministic lock ordering (users -> garments) prevents deadlocks & races on PostgreSQL
      if (conn.dialect === 'postgres') {
        await conn.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(uid);
        await conn.prepare('SELECT id, authenticity_status FROM garments WHERE id = ? FOR UPDATE').get(gid);
      }

      const freshGarment = await conn
        .prepare('SELECT authenticity_status FROM garments WHERE id = ?')
        .get(gid);
      if (String(freshGarment?.authenticity_status || '').toLowerCase() === 'authentic') {
        throw new RollbackOutcomeError({
          ok: false,
          status: 409,
          code: 'ALREADY_AUTHENTIC',
          error: '이미 정품 인증이 완료된 아이템입니다.',
        });
      }

      const activeOrder = await conn
        .prepare(
          "SELECT id FROM authenticity_submissions WHERE garment_id = ? AND status IN ('submitted', 'in_review') LIMIT 1"
        )
        .get(gid);
      if (activeOrder) {
        throw new RollbackOutcomeError({
          ok: false,
          status: 409,
          code: 'SUBMISSION_IN_PROGRESS',
          error: '이미 정가품 감정이 진행 중인 아이템입니다.',
        });
      }

      const allowance = resolveMonthlyAuthCreditAllowance({
        subscriptionTier: user?.subscriptionTier || user?.subscription_tier || 'free',
        role: user?.role || 'member',
        env,
      });
      const sumRow = await conn
        .prepare(
          'SELECT COALESCE(SUM(delta), 0) AS net_delta FROM authenticity_credit_ledger WHERE user_id = ? AND period_ym = ?'
        )
        .get(uid, periodYm);
      const proCreditsRemaining = Math.min(
        allowance.totalAllowance,
        Math.max(0, allowance.totalAllowance + Number(sumRow?.net_delta || 0))
      );

      if (useProCredit && (cleanTier !== 'standard' || proCreditsRemaining <= 0)) {
        throw new RollbackOutcomeError({
          ok: false,
          status: 402,
          code: 'PRO_AUTH_CREDIT_UNAVAILABLE',
          error:
            cleanTier !== 'standard'
              ? 'Pro 월간 무료 감정 크레딧은 Standard(일반) 감정에만 적용됩니다.'
              : '이번 달 Pro 무료 감정 크레딧을 이미 사용했습니다.',
        });
      }

      const pricing = computeAuthenticityPricing({
        partnerId: adapter.meta.id,
        turnaroundTier: cleanTier,
        useProCredit,
        proCreditsRemaining,
        hasMasterAppraiserPerk,
        env,
      });

      // CRITICAL-2: Fail closed on unpaid billable live-partner orders
      if (adapter.meta.mode === 'live' && pricing.paymentMethod === 'paid_order' && pricing.finalPriceKrw > 0) {
        throw new RollbackOutcomeError({
          ok: false,
          status: 402,
          code: 'PAYMENT_REQUIRED',
          finalPriceKrw: pricing.finalPriceKrw,
          error: '유료 라이브 감정 주문은 결제 승인 완료 후 접수할 수 있습니다. Pro 월간 무료 크레딧을 사용하거나 결제 연동을 완료해 주세요.',
        });
      }

      // HIGH-2: Atomically consume all 4 live-camera possession proof tokens INSIDE the transaction
      const consumedProofIds = [];
      for (const frame of validatedFrames) {
        const proofCheck = await verifyAndConsumePossessionProof(conn, {
          token: frame.possessionProofToken,
          userId: uid,
          expectedPurpose: 'authenticity_check',
          expectedGarmentId: gid,
          expectedImageSha256: frame.imageSha256,
          env,
          nowMs,
        });
        if (!proofCheck.ok) {
          throw new RollbackOutcomeError({
            ok: false,
            status: proofCheck.status || 403,
            code: proofCheck.code || 'LIVE_POSSESSION_PROOF_INVALID',
            error: proofCheck.error || '라이브 카메라 실물 증명 검증에 실패했습니다. 새로 촬영해 주세요.',
          });
        }
        consumedProofIds.push(proofCheck.challengeId);
      }

      const angleSummary = validatedFrames.map((f) => ({
        angleKey: f.angleKey,
        labelKo: f.labelKo,
        imageSha256: f.imageSha256,
      }));

      const ins = await conn
        .prepare(
          `INSERT INTO authenticity_submissions (
            submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode,
            turnaround_tier, payment_method, charged_krw, discount_krw, period_ym, status,
            captured_angles_json, possession_proof_ids_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?)`
        )
        .run(
          submissionUid,
          uid,
          gid,
          garmentCloset,
          adapter.meta.id,
          adapter.meta.mode,
          cleanTier,
          pricing.paymentMethod,
          pricing.finalPriceKrw,
          pricing.discountKrw,
          periodYm,
          JSON.stringify(angleSummary),
          JSON.stringify(consumedProofIds),
          nowIso,
          nowIso
        );
      const submissionId = Number(ins?.lastInsertRowid || 0);

      if (pricing.paymentMethod === 'pro_monthly_credit') {
        await conn
          .prepare(
            `INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at)
             VALUES (?, ?, -1, 'authenticity_submission', ?, ?)`
          )
          .run(uid, periodYm, submissionId, nowIso);
      }

      await conn
        .prepare(
          `UPDATE garments
           SET authenticity_status = 'pending',
               authenticity_partner = ?,
               authenticity_submission_id = ?,
               possession_verified = 1,
               possession_verified_at = COALESCE(possession_verified_at, ?)
           WHERE id = ?`
        )
        .run(adapter.meta.id, submissionId, nowIso, gid);

      return {
        ok: true,
        submissionId,
        pricing,
        proCreditsRemaining:
          pricing.paymentMethod === 'pro_monthly_credit'
            ? Math.max(0, proCreditsRemaining - 1)
            : proCreditsRemaining,
      };
    });
  } catch (err) {
    if (err instanceof RollbackOutcomeError) {
      return err.payload;
    }
    if (/UNIQUE constraint failed|duplicate key value/i.test(String(err?.message || ''))) {
      return {
        ok: false,
        status: 409,
        code: 'SUBMISSION_IN_PROGRESS',
        error: '이미 정가품 감정이 진행 중인 아이템입니다.',
      };
    }
    throw err;
  }

  // Dispatch to external partner adapter outside DB transaction
  const webhookCallbackUrl = callbackOrigin
    ? `${callbackOrigin}/api/authenticity/webhooks/${adapter.meta.id}`
    : '';
  const dispatch = await adapter.submitOrder({
    submissionUid,
    garment,
    turnaroundTier: cleanTier,
    angles: validatedFrames,
    callbackUrl: webhookCallbackUrl,
    fetchImpl,
  });

  if (!dispatch.ok) {
    // Transactional rollback of submission state + Pro credit refund
    const rollbackIso = new Date().toISOString();
    await runTx(async (tx) => {
      const conn = tx || db;
      const cancelRes = await conn
        .prepare(
          "UPDATE authenticity_submissions SET status = 'cancelled', verdict_notes = ?, updated_at = ? WHERE id = ? AND status = 'submitted'"
        )
        .run(dispatch.error || 'Partner dispatch failed', rollbackIso, txResult.submissionId);
      if (Number(cancelRes?.changes ?? 0) > 0) {
        await conn
          .prepare(
            "UPDATE garments SET authenticity_status = 'unverified', authenticity_submission_id = NULL WHERE id = ? AND authenticity_submission_id = ?"
          )
          .run(gid, txResult.submissionId);
        if (txResult.pricing.paymentMethod === 'pro_monthly_credit') {
          await conn
            .prepare(
              `INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at)
               VALUES (?, ?, 1, 'partner_dispatch_refund', ?, ?)`
            )
            .run(uid, periodYm, txResult.submissionId, rollbackIso);
        }
      }
    });
    return dispatch;
  }

  await db
    .prepare(
      "UPDATE authenticity_submissions SET partner_order_id = ?, status = 'in_review', updated_at = ? WHERE id = ?"
    )
    .run(dispatch.externalOrderId, new Date().toISOString(), txResult.submissionId);

  const created = await getUserAuthenticitySubmissionById(db, {
    userId: uid,
    submissionId: txResult.submissionId,
  });

  return {
    ok: true,
    status: 201,
    submission: created,
    pricing: txResult.pricing,
    proCreditsRemaining: txResult.proCreditsRemaining,
  };
}

/**
 * Apply final partner verdict (`authentic` | `counterfeit` | `inconclusive` | `cancelled`)
 * transactionally: updates submission, refunds Pro credit on inconclusive/cancelled,
 * updates garment status, records optional webhook idempotency event, promotes Diablo II
 * inventory rarity frame, and awards garment-idempotent Atelier XP.
 */
export async function applyAuthenticityVerdict(
  db,
  {
    submissionId = null,
    partnerId = null,
    externalOrderId = null,
    verdict,
    confidence = null,
    notes = '',
    certificateCode = null,
    webhookEvent = null,
    nowMs = Date.now(),
  }
) {
  await ensureLazy(db);
  const cleanVerdict = String(verdict || '').trim().toLowerCase();
  if (!ALLOWED_FINAL_VERDICTS.has(cleanVerdict)) {
    return { ok: false, status: 400, code: 'INVALID_VERDICT', error: '지원하지 않는 감정 결과입니다.' };
  }

  const nowIso = new Date(nowMs).toISOString();
  const safeConfidence =
    confidence != null && Number.isFinite(Number(confidence))
      ? Math.max(0, Math.min(100, Math.round(Number(confidence))))
      : cleanVerdict === 'authentic'
        ? 99
        : null;
  const safeNotes = String(notes || '').trim().slice(0, 500) || null;

  const runTx =
    typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  const txOutcome = await runTx(async (tx) => {
    const conn = tx || db;
    let row = null;
    if (submissionId != null) {
      const sid = parsePositiveInt(submissionId);
      if (!sid) {
        return { ok: false, status: 400, code: 'INVALID_SUBMISSION_ID', error: '유효하지 않은 감정 신청 ID입니다.' };
      }
      row = await conn.prepare('SELECT * FROM authenticity_submissions WHERE id = ?').get(sid);
    } else if (partnerId && externalOrderId) {
      row = await conn
        .prepare('SELECT * FROM authenticity_submissions WHERE partner_id = ? AND partner_order_id = ?')
        .get(String(partnerId), String(externalOrderId));
    }

    if (!row) {
      return { ok: false, status: 404, code: 'SUBMISSION_NOT_FOUND', error: '감정 신청 내역을 찾을 수 없습니다.' };
    }
    if (!['submitted', 'in_review'].includes(String(row.status))) {
      return { ok: true, alreadyFinalized: true, row };
    }

    let finalCertCode = null;
    let finalCertHash = null;
    if (cleanVerdict === 'authentic') {
      const year = new Date(nowMs).getUTCFullYear();
      finalCertCode =
        String(certificateCode || '').trim().slice(0, 64) ||
        `AINV-AUTH-${year}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      finalCertHash = crypto
        .createHash('sha256')
        .update(`${row.submission_uid}:${row.garment_id}:${row.partner_id}:${finalCertCode}:${nowIso}`)
        .digest('hex');
    }

    const upd = await conn
      .prepare(
        `UPDATE authenticity_submissions
         SET status = ?,
             verdict_confidence = ?,
             verdict_notes = ?,
             certificate_code = ?,
             certificate_sha256 = ?,
             completed_at = ?,
             updated_at = ?
         WHERE id = ? AND status IN ('submitted', 'in_review')`
      )
      .run(cleanVerdict, safeConfidence, safeNotes, finalCertCode, finalCertHash, nowIso, nowIso, row.id);

    if (Number(upd?.changes ?? 0) === 0) {
      const fresh = await conn.prepare('SELECT * FROM authenticity_submissions WHERE id = ?').get(row.id);
      return { ok: true, alreadyFinalized: true, row: fresh };
    }

    // Refund Pro credit into exact debit period on inconclusive or cancelled verdict
    if (
      (cleanVerdict === 'inconclusive' || cleanVerdict === 'cancelled') &&
      row.payment_method === 'pro_monthly_credit'
    ) {
      await conn
        .prepare(
          `INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at)
           VALUES (?, ?, 1, 'verdict_inconclusive_refund', ?, ?)`
        )
        .run(Number(row.user_id), row.period_ym, Number(row.id), nowIso);
    }

    const nextGarmentAuthStatus = cleanVerdict === 'cancelled' ? 'unverified' : cleanVerdict;
    await conn
      .prepare(
        `UPDATE garments
         SET authenticity_status = ?,
             authenticity_partner = ?,
             authenticity_submission_id = ?,
             authenticity_verified_at = CASE WHEN ? = 'authentic' THEN ? ELSE authenticity_verified_at END
         WHERE id = ?`
      )
      .run(nextGarmentAuthStatus, row.partner_id, Number(row.id), cleanVerdict, nowIso, Number(row.garment_id));

    if (webhookEvent?.eventKey) {
      await conn
        .prepare(
          `INSERT INTO authenticity_webhook_events (event_key, partner_id, external_order_id, verdict, processed_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          webhookEvent.eventKey,
          webhookEvent.partnerId,
          webhookEvent.externalOrderId,
          cleanVerdict,
          nowIso
        );
    }

    const finalized = await conn.prepare('SELECT * FROM authenticity_submissions WHERE id = ?').get(row.id);
    return { ok: true, alreadyFinalized: false, row: finalized };
  });

  if (!txOutcome.ok) return txOutcome;
  if (txOutcome.alreadyFinalized) {
    return {
      ok: true,
      alreadyFinalized: true,
      submission: formatSubmissionRow(txOutcome.row),
    };
  }

  const row = txOutcome.row;
  let promotedRarity = null;
  let xpAward = null;

  if (cleanVerdict === 'authentic') {
    const closetGarments = await db
      .prepare('SELECT * FROM garments WHERE closet_owner = ?')
      .all(row.closet_owner);
    const updatedGarment = (closetGarments || []).find((g) => Number(g.id) === Number(row.garment_id));
    if (updatedGarment) {
      const benchmarks = await getCategoryPriceBenchmarks(db);
      let activePerks = {};
      try {
        const prog = await getProgressionSnapshot(db, Number(row.user_id));
        activePerks = prog?.activePerks || {};
      } catch {
        activePerks = {};
      }
      promotedRarity = computeGarmentInventoryGrade(updatedGarment, closetGarments, {
        benchmarks,
        activePerks,
        nowMs,
      });
      await db
        .prepare('UPDATE garments SET inventory_grade = ? WHERE id = ?')
        .run(promotedRarity.tier, Number(row.garment_id));

      const xpAction =
        promotedRarity.tier === 'unique' || promotedRarity.tier === 'crafted'
          ? 'auth_unique'
          : promotedRarity.tier === 'set'
            ? 'auth_set'
            : 'auth_rare';
      try {
        // Keyed strictly on garment_id so a garment can never farm authenticity XP twice
        xpAward = await awardProgressionXp(db, {
          userId: Number(row.user_id),
          actionType: xpAction,
          eventKey: `auth_verdict_garment:${Number(row.garment_id)}`,
          meta: { garmentId: Number(row.garment_id), tier: promotedRarity.tier, partnerId: row.partner_id },
        });
      } catch {
        xpAward = null;
      }
    }
  }

  return {
    ok: true,
    submission: formatSubmissionRow(row),
    promotedRarity,
    xpAward,
  };
}

/**
 * Parse the webhook payload strictly from the HMAC-signed raw bytes so unsigned/re-serialized
 * fields can never influence the verdict.
 */
function parseSignedWebhookBody(rawBody) {
  try {
    const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseWebhookTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Accept unix seconds or milliseconds
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) return parseWebhookTimestampMs(Number(trimmed));
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Replay window: when a signed timestamp field is present it MUST be within ±5 minutes.
 * The persistent `authenticity_webhook_events` table acts as the nonce store (event_id).
 */
export function checkWebhookTimestampFreshness(body, nowMs = Date.now(), toleranceMs = WEBHOOK_TIMESTAMP_TOLERANCE_MS) {
  const field = WEBHOOK_TIMESTAMP_FIELDS.find((key) => body?.[key] !== undefined && body?.[key] !== null);
  if (!field) return { ok: true, present: false };
  const tsMs = parseWebhookTimestampMs(body[field]);
  if (tsMs === null) return { ok: false, present: true, reason: 'unparseable' };
  if (Math.abs(nowMs - tsMs) > toleranceMs) return { ok: false, present: true, reason: 'stale' };
  return { ok: true, present: true };
}

/**
 * Idempotent, HMAC-SHA256-verified partner webhook handler (strict raw Buffer verification).
 */
export async function processAuthenticityPartnerWebhook(
  db,
  { partnerId, rawBody, parsedBody, signatureHeader, env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const cleanPartnerId = String(partnerId || '').trim().toLowerCase();
  if (!verifyPartnerWebhookSignature(cleanPartnerId, rawBody, signatureHeader, env)) {
    return { ok: false, status: 401, code: 'INVALID_WEBHOOK_SIGNATURE', error: 'Invalid webhook signature.' };
  }

  // `parsedBody` is intentionally ignored: only the signed raw bytes are trusted.
  void parsedBody;
  const body = parseSignedWebhookBody(rawBody);
  if (!body) {
    return { ok: false, status: 400, code: 'INVALID_WEBHOOK_PAYLOAD', error: 'Webhook body must be a JSON object.' };
  }
  const freshness = checkWebhookTimestampFreshness(body, nowMs);
  if (!freshness.ok) {
    return { ok: false, status: 401, code: 'WEBHOOK_TIMESTAMP_REJECTED', error: 'Webhook timestamp outside replay window.' };
  }
  const externalOrderId = String(body.order_id || body.external_order_id || '').trim();
  const verdict = String(body.verdict || body.status || '').trim().toLowerCase();
  if (!externalOrderId || !ALLOWED_FINAL_VERDICTS.has(verdict)) {
    return { ok: false, status: 400, code: 'INVALID_WEBHOOK_PAYLOAD', error: 'Missing order_id or valid verdict.' };
  }

  const eventId = String(body.event_id || `${cleanPartnerId}:${externalOrderId}:${verdict}`).slice(0, 128);
  const eventKey = `${cleanPartnerId}:${eventId}`;
  const existingEvent = await db
    .prepare('SELECT event_key FROM authenticity_webhook_events WHERE event_key = ?')
    .get(eventKey);
  if (existingEvent) {
    return { ok: true, idempotentReplay: true };
  }

  return applyAuthenticityVerdict(db, {
    partnerId: cleanPartnerId,
    externalOrderId,
    verdict,
    confidence: body.confidence ?? null,
    notes: body.notes || body.summary || '',
    certificateCode: body.certificate_code || null,
    webhookEvent: { eventKey, partnerId: cleanPartnerId, externalOrderId, verdict },
    nowMs,
  });
}

/**
 * Archivist T4 (`archivist_runeword_forging`) — engrave heirloom runeword inscription on an authentic garment.
 */
export async function updateGarmentRunewordInscription(
  db,
  { userId, authorizedClosets, garmentId, inscription }
) {
  await ensureLazy(db);
  const uid = parsePositiveInt(userId);
  const gid = parsePositiveInt(garmentId);
  if (!uid || !gid) {
    return { ok: false, status: 400, code: 'INVALID_GARMENT_ID', error: '유효하지 않은 의류 ID입니다.' };
  }
  const garment = await db.prepare('SELECT * FROM garments WHERE id = ?').get(gid);
  if (!garment) {
    return { ok: false, status: 404, code: 'GARMENT_NOT_FOUND', error: '의류를 찾을 수 없습니다.' };
  }
  const garmentCloset = String(garment.closet_owner || '');
  if (isWishlistClosetKey(garmentCloset)) {
    return { ok: false, status: 400, code: 'WISHLIST_NOT_VERIFIABLE', error: '보유 의류에만 각인할 수 있습니다.' };
  }
  if (!Array.isArray(authorizedClosets) || !authorizedClosets.includes(garmentCloset)) {
    return { ok: false, status: 403, code: 'GARMENT_FORBIDDEN', error: '본인 소유 의류만 각인할 수 있습니다.' };
  }
  if (String(garment.authenticity_status || '').toLowerCase() !== 'authentic') {
    return {
      ok: false,
      status: 400,
      code: 'AUTHENTICITY_REQUIRED',
      error: '정품 인증이 완료된 의류에만 아카이브 각인을 새길 수 있습니다.',
    };
  }

  const prog = await getProgressionSnapshot(db, uid);
  if (!prog?.activePerks?.runewordForging) {
    return {
      ok: false,
      status: 403,
      code: 'SKILL_PERK_REQUIRED',
      error: '아키비스트 4단계 스킬(룬워드 각인)을 먼저 해금해 주세요.',
    };
  }

  const cleanNote = String(inscription || '')
    .replace(/[\r\n\t<>]+/g, ' ')
    .trim()
    .slice(0, 80);

  await db
    .prepare('UPDATE garments SET custom_rune_note = ? WHERE id = ?')
    .run(cleanNote || null, gid);

  return { ok: true, garmentId: gid, customRuneNote: cleanNote || null };
}
