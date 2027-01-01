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
import {
  areCertifiedValuesEqual,
  buildCertifiedSnapshot,
  evaluateAuthenticityEditState,
  normalizeCertifiedBrand,
  normalizeCertifiedImageUrl,
  normalizeCertifiedPrice,
  parseCertifiedSnapshot,
} from '../../src/shared/authenticityEditStatus.js';
import { computeGarmentInventoryGrade } from '../../src/shared/inventoryRarityEngine.js';
import { readUploadSha256 } from '../garmentMediaHelpers.js';
import { getCurrentPeriodYm } from '../aiCredentialService.js';
import {
  buildPaymentEventSummary,
  ensureBillingTables,
  getBillingProviderAdapter,
  getBillingProviderConfig,
  isBillingSandboxAllowed,
} from '../billingService.js';
import {
  buildWishlistClosetKey,
  createGarmentMovedRetryError,
  isClosetAccessRevokedError,
  isGarmentWriteConflictError,
  isWishlistClosetKey,
  withGarmentWrite,
} from '../closetService.js';
import {
  ERASED_ACCOUNT_USER_ID,
  ensurePaymentOrderRetentionColumns,
} from './paymentOrderRetention.js';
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

const ALLOWED_FINAL_VERDICTS = new Set([
  'authentic',
  'counterfeit',
  'inconclusive',
  'cancelled',
  'additional_photos_needed',
]);
const MAX_CAPTURED_ANGLES = 10;
const REVIEW_WAIT_MS = 48 * 60 * 60 * 1000;
const PAYMENT_ORDER_TTL_MS = 30 * 60 * 1000;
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

/**
 * Determines whether a garment is eligible to enter an authenticity check.
 * Unauthenticated garments are eligible; authenticated garments are eligible only
 * when they have a valid baseline snapshot and differ in photo, brand, or price.
 *
 * @param {any} garment
 * @param {string | null} [currentImageSha256]
 * @returns {{ eligible: boolean; isRecheck: boolean }}
 */
export function isGarmentEligibleForAuthenticityCheck(garment, currentImageSha256 = null) {
  if (!garment) return { eligible: false, isRecheck: false };
  const status = String(garment.authenticity_status || '').trim().toLowerCase();
  if (status !== 'authentic') return { eligible: true, isRecheck: false };
  const editState = evaluateAuthenticityEditState(garment, currentImageSha256);
  const edited = Boolean(editState.edited);
  return { eligible: edited, isRecheck: edited };
}

function needsImageHashForEligibility(garment) {
  if (!garment) return false;
  if (String(garment.authenticity_status || '').trim().toLowerCase() !== 'authentic') {
    return false;
  }
  const baseline = parseCertifiedSnapshot(garment.authenticity_certified_json);
  if (!baseline) return false;
  if (
    normalizeCertifiedBrand(baseline.brand) !== normalizeCertifiedBrand(garment.brand) ||
    normalizeCertifiedPrice(baseline.price) !== normalizeCertifiedPrice(garment.price)
  ) {
    return false;
  }
  if (
    normalizeCertifiedImageUrl(baseline.image_url) ===
    normalizeCertifiedImageUrl(garment.image_url)
  ) {
    return false;
  }
  return Boolean(baseline.image_sha256 && garment.image_url);
}

async function checkGarmentEligibleLazy(garment) {
  const currentSha = needsImageHashForEligibility(garment)
    ? await readUploadSha256(garment.image_url)
    : null;
  return isGarmentEligibleForAuthenticityCheck(garment, currentSha);
}

async function markPaidOrderRefundPending(
  conn,
  { orderId, provider, amountKrw, reason, submissionId = null, nowIso }
) {
  const upd =
    submissionId == null
      ? await conn
          .prepare(
            "UPDATE authenticity_payment_orders SET status = 'refund_pending' WHERE order_id = ? AND status = 'paid' AND submission_id IS NULL"
          )
          .run(orderId)
      : await conn
          .prepare(
            "UPDATE authenticity_payment_orders SET status = 'refund_pending' WHERE order_id = ? AND status = 'paid' AND submission_id = ?"
          )
          .run(orderId, submissionId);
  if (Number(upd?.changes ?? 0) === 0) return false;
  // Re-read owner under the transaction's row lock so an intervening account erasure keeps user_id NULL.
  const forUpdateSql = conn.dialect === 'postgres' ? ' FOR UPDATE' : '';
  const cur = await conn
    .prepare(
      `SELECT user_id, account_erased_at FROM authenticity_payment_orders WHERE order_id = ?${forUpdateSql}`
    )
    .get(orderId);
  const currentUserId = parsePositiveInt(cur?.user_id);
  const eventUserId =
    cur?.account_erased_at != null || currentUserId == null ? null : currentUserId;
  const eventId = `auth_refund_pending:${orderId}`;
  await conn
    .prepare(
      `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
       VALUES (?, ?, 'authenticity.refund_pending', ?, ?, ?, 'refund_pending', ?, ?)
       ON CONFLICT(event_id) DO NOTHING`
    )
    .run(
      eventId,
      provider || 'toss_portone',
      eventUserId,
      orderId,
      amountKrw,
      JSON.stringify({
        eventId,
        type: 'authenticity.refund_pending',
        orderId: String(orderId || ''),
        status: 'refund_pending',
        amount: Math.max(0, Number(amountKrw || 0)),
        currency: 'KRW',
        time: String(nowIso || ''),
        reason: String(reason || ''),
      }),
      nowIso
    );
  return true;
}

const PAYMENT_CONFIRM_DELAYED_KO = '결제 확인이 늦어지고 있어요. 다시 결제하지 마세요.';
const PAYMENT_CONFIRM_DELAYED_EN = 'Payment confirmation is delayed. Please do not pay again.';
const CONFIRMING_SWEEP_MIN_AGE_MS = 10 * 60 * 1000;
const UNUSABLE_PAID_SWEEP_MIN_AGE_MS = 30 * 60 * 1000;
const UNUSABLE_PAID_SWEEP_PAGE_SIZE = 50;
const UNUSABLE_PAID_SWEEP_MAX_SCANNED = 500;
const CONFIRMING_SWEEP_MAX_LIMIT = 20;
const EFFECTIVE_PAID_AT_SQL =
  "(CASE WHEN o.paid_at IS NOT NULL AND TRIM(o.paid_at) <> '' THEN TRIM(o.paid_at) ELSE o.created_at END)";

function resolveEffectivePaidAt(orderRow) {
  const paidAt = typeof orderRow?.paid_at === 'string' ? orderRow.paid_at.trim() : '';
  if (paidAt) return paidAt;
  return typeof orderRow?.created_at === 'string' ? orderRow.created_at.trim() : '';
}

async function recordConfirmedPaymentByClaimToken(
  runTx,
  db,
  {
    orderId,
    claimToken,
    paymentKey,
    provider,
    providerPaymentId,
    paidAmount,
    paidAtIso,
  }
) {
  let recorded = false;
  let wasErased = false;
  let refundPending = false;
  await runTx(async (tx) => {
    const conn = tx || db;
    const payClaim =
      claimToken != null
        ? await conn
            .prepare(
              `UPDATE authenticity_payment_orders
               SET status = 'paid',
                   payment_key = ?,
                   provider_payment_id = ?,
                   paid_at = ?,
                   confirm_claim_token = NULL
               WHERE order_id = ? AND status = 'confirming' AND confirm_claim_token = ?`
            )
            .run(paymentKey, providerPaymentId, paidAtIso, orderId, claimToken)
        : await conn
            .prepare(
              `UPDATE authenticity_payment_orders
               SET status = 'paid',
                   payment_key = ?,
                   provider_payment_id = ?,
                   paid_at = ?
               WHERE order_id = ? AND status = 'confirming' AND confirm_claim_token IS NULL`
            )
            .run(paymentKey, providerPaymentId, paidAtIso, orderId);
    if (Number(payClaim?.changes ?? 0) === 0) return;

    const cur = await conn
      .prepare('SELECT user_id, account_erased_at FROM authenticity_payment_orders WHERE order_id = ?')
      .get(orderId);
    const currentUserId = Number(cur?.user_id ?? ERASED_ACCOUNT_USER_ID);
    wasErased = cur?.account_erased_at != null || currentUserId === ERASED_ACCOUNT_USER_ID;

    const eventId = `auth_order:${orderId}`;
    await conn
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
         VALUES (?, ?, 'authenticity.paid', ?, ?, ?, 'processed', ?, ?)
         ON CONFLICT(event_id) DO NOTHING`
      )
      .run(
        eventId,
        provider,
        wasErased ? null : currentUserId,
        orderId,
        paidAmount,
        buildPaymentEventSummary({
          eventId,
          eventType: 'authenticity.paid',
          orderId,
          status: 'processed',
          amountKrw: paidAmount,
          currency: 'KRW',
          processedAt: paidAtIso,
        }),
        paidAtIso
      );
    if (wasErased) {
      refundPending = await markPaidOrderRefundPending(conn, {
        orderId,
        provider,
        amountKrw: paidAmount,
        reason: 'ACCOUNT_ERASED',
        nowIso: paidAtIso,
      });
    }
    recorded = true;
  });
  return { recorded, wasErased, refundPending };
}

async function settleConfirmingPaymentOrder(
  db,
  { orderRow, lookupKey, resolvedProvider, lookupPaymentImpl = null, nowMs = Date.now() }
) {
  const orderId = String(orderRow.order_id);
  const claimToken =
    orderRow.confirm_claim_token != null ? String(orderRow.confirm_claim_token) : null;
  const pgLookup =
    typeof lookupPaymentImpl === 'function'
      ? lookupPaymentImpl
      : (args) => getBillingProviderAdapter(resolvedProvider).lookupPayment(args);
  let lookup = null;
  try {
    lookup = await pgLookup({
      paymentKey: lookupKey,
      orderId,
      amountKrw: Number(orderRow.amount_krw),
      storeId: orderRow.store_id,
    });
  } catch {
    lookup = { ok: false, uncertain: true, state: 'uncertain' };
  }
  if (lookup?.uncertain || (lookup?.amountKrw != null && lookup.amountKrw !== Number(orderRow.amount_krw)) ||
      (lookup?.currency != null && lookup.currency !== 'KRW') ||
      (lookup?.storeId != null && lookup.storeId !== orderRow.store_id)) {
    return { state: 'pending' };
  }
  if (lookup?.ok && (lookup.state === 'paid' || !lookup.state)) {
    const paidAmount = lookup.amountKrw;
    if (!(paidAmount > 0) || (resolvedProvider === 'portone' &&
        (!orderRow.store_id || !lookup.storeId || !lookup.currency ||
          lookup.providerPaymentId !== orderId || lookupKey !== orderId))) {
      return { state: 'pending' };
    }
    const providerPaymentId = String(lookup.providerPaymentId || lookupKey);
    const paidAtIso = new Date(nowMs).toISOString();
    const runTx =
      typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);
    const { recorded, wasErased, refundPending } = await recordConfirmedPaymentByClaimToken(
      runTx,
      db,
      {
        orderId,
        claimToken,
        paymentKey: lookupKey,
        provider: resolvedProvider,
        providerPaymentId,
        paidAmount,
        paidAtIso,
      }
    );
    return {
      state: 'paid',
      recorded,
      wasErased,
      refundPending,
      verifiedPayment: {
        orderId,
        paymentKey: lookupKey,
        provider: resolvedProvider,
        providerPaymentId,
        amountKrw: paidAmount,
        discountKrw: Number(orderRow.discount_krw || 0),
        paidAt: paidAtIso,
        sandbox: resolvedProvider === 'sandbox' || Boolean(lookup.sandbox),
        reused: true,
      },
    };
  }
  if (lookup?.state === 'cancelled' || lookup?.state === 'failed') {
    await finalizeUnclearPaymentState(db, {
      orderId,
      claimToken,
      nextState: lookup.state,
    });
    return { state: lookup.state, error: lookup?.error || null };
  }
  return { state: 'pending' };
}

function parseOrderCreatedMs(raw) {
  const s = String(raw || '').trim();
  if (!s) return NaN;
  return Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
}

/**
 * Periodically settles stale `'confirming'` orders older than 10 minutes via read-only lookup only.
 * Caps each run at 20 orders and never calls confirm/refund/cancel APIs.
 * @param {any} db
 * @param {{
 *   nowMs?: number;
 *   minAgeMs?: number;
 *   limit?: number;
 *   lookupPaymentImpl?: ((args: { paymentKey: string; orderId: string; amountKrw: number; storeId?: string }) => Promise<{ ok: boolean; uncertain?: boolean; state?: string; sandbox?: boolean; providerPaymentId?: string; amountKrw?: number; currency?: string; storeId?: string; error?: string }>) | null;
 * }} [options]
 */
export async function sweepStaleConfirmingPaymentOrders(
  db,
  {
    nowMs = Date.now(),
    minAgeMs = CONFIRMING_SWEEP_MIN_AGE_MS,
    limit = CONFIRMING_SWEEP_MAX_LIMIT,
    lookupPaymentImpl = null,
  } = {}
) {
  await ensureLazy(db);
  const cutoffMs = nowMs - Math.max(0, Number(minAgeMs || 0));
  const cutoffIso = new Date(cutoffMs).toISOString();
  const maxRows = Math.min(CONFIRMING_SWEEP_MAX_LIMIT, Math.max(1, Math.floor(Number(limit) || CONFIRMING_SWEEP_MAX_LIMIT)));
  const candidates = await db
    .prepare(
      `SELECT * FROM authenticity_payment_orders
       WHERE status = 'confirming' AND created_at <= ?
       ORDER BY CASE WHEN last_checked_at IS NULL THEN 0 ELSE 1 END ASC, last_checked_at ASC, created_at ASC
       LIMIT ?`
    )
    .all(cutoffIso, maxRows);

  let checked = 0;
  let settledPaid = 0;
  let refundPending = 0;
  let finalizedClosed = 0;
  let stillUncertain = 0;
  const runTx =
    typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  for (const orderRow of candidates || []) {
    const createdMs = parseOrderCreatedMs(orderRow.created_at);
    if (Number.isFinite(createdMs) && createdMs > cutoffMs) continue;
    checked += 1;
    try {
      const checkedAtIso = new Date(nowMs).toISOString();
      await db
        .prepare('UPDATE authenticity_payment_orders SET last_checked_at = ? WHERE order_id = ?')
        .run(checkedAtIso, String(orderRow.order_id));
      const resolvedProvider = String(orderRow.provider || 'toss_portone');
      const settled = await settleConfirmingPaymentOrder(db, {
        orderRow,
        lookupKey: String(orderRow.payment_key || ''),
        resolvedProvider,
        lookupPaymentImpl,
        nowMs,
      });
      if (settled.state === 'paid' && settled.recorded) {
        if (settled.wasErased) {
          if (settled.refundPending) refundPending += 1;
        } else {
          const gid = parsePositiveInt(orderRow.garment_id);
          // Preserve pre-lock garment lookup for concurrent-erasure hooks; eligibility is re-evaluated under lock below.
          if (gid) {
            await db.prepare('SELECT id, authenticity_status FROM garments WHERE id = ?').get(gid);
          }
          const txOutcome = await runTx(async (tx) => {
            const conn = tx || db;
            const forUpdateSql = conn.dialect === 'postgres' ? ' FOR UPDATE' : '';
            let unusableReason = null;
            if (!gid) {
              unusableReason = 'GARMENT_NOT_FOUND';
            } else {
              // Lock order: garments -> authenticity_payment_orders (matches createAuthenticitySubmission).
              const freshGarment = await conn
                .prepare(`SELECT * FROM garments WHERE id = ?${forUpdateSql}`)
                .get(gid);
              if (!freshGarment) {
                unusableReason = 'GARMENT_NOT_FOUND';
              } else if (
                String(freshGarment.authenticity_status || '').trim().toLowerCase() === 'authentic'
              ) {
                if (!(await checkGarmentEligibleLazy(freshGarment)).eligible) {
                  unusableReason = 'ALREADY_AUTHENTIC';
                }
              }
            }
            if (!unusableReason) {
              return { marked: false, wasErasedConcurrent: false, attached: false };
            }
            const lockedOrder = await conn
              .prepare(
                `SELECT status, submission_id, account_erased_at
                 FROM authenticity_payment_orders WHERE order_id = ?${forUpdateSql}`
              )
              .get(String(orderRow.order_id));
            if (!lockedOrder) {
              return { marked: false, wasErasedConcurrent: false, attached: false };
            }
            // Concurrent account erasure may have already flagged this newly paid order refund_pending.
            if (lockedOrder.status === 'refund_pending' && lockedOrder.account_erased_at != null) {
              return { marked: false, wasErasedConcurrent: true, attached: false };
            }
            if (lockedOrder.status !== 'paid' || lockedOrder.submission_id != null) {
              return {
                marked: false,
                wasErasedConcurrent: false,
                attached: lockedOrder.submission_id != null,
              };
            }
            const marked = await markPaidOrderRefundPending(conn, {
              orderId: String(orderRow.order_id),
              provider: resolvedProvider,
              amountKrw: Number(orderRow.amount_krw || 0),
              reason: unusableReason,
              nowIso: checkedAtIso,
            });
            return { marked, wasErasedConcurrent: false, attached: false };
          });
          if (txOutcome.marked || txOutcome.wasErasedConcurrent) {
            refundPending += 1;
          } else if (!txOutcome.attached) {
            settledPaid += 1;
          }
        }
      } else if (settled.state === 'cancelled' || settled.state === 'failed') {
        finalizedClosed += 1;
      } else {
        stillUncertain += 1;
      }
    } catch {
      stillUncertain += 1;
    }
  }
  // Second pass: keyset-paginate unattached paid orders older than 30 minutes (unchecked first, rotating eligible rows via last_checked_at).
  const paidCutoffMs = nowMs - UNUSABLE_PAID_SWEEP_MIN_AGE_MS;
  const paidCutoffIso = new Date(paidCutoffMs).toISOString();
  const sweepNowIso = new Date(nowMs).toISOString();
  let paidMarkedCount = 0;
  let paidScannedCount = 0;
  const paidMaxScanned = UNUSABLE_PAID_SWEEP_MAX_SCANNED;
  /** @type {Set<string>} */
  const checkedInPhase0 = new Set();

  for (const phase of [0, 1]) {
    /** @type {{ lastCheckedAt: string | null; effectivePaidAt: string; orderId: string } | null} */
    let cursor = null;
    while (paidMarkedCount < maxRows && paidScannedCount < paidMaxScanned) {
      const pageLimit = Math.min(UNUSABLE_PAID_SWEEP_PAGE_SIZE, paidMaxScanned - paidScannedCount);
      const phaseClause = phase === 0 ? 'o.last_checked_at IS NULL' : 'o.last_checked_at IS NOT NULL';
      let cursorClause = '';
      /** @type {Array<string | number>} */
      const queryParams = [paidCutoffIso];
      if (cursor) {
        if (phase === 0) {
          cursorClause = `AND (${EFFECTIVE_PAID_AT_SQL} > ? OR (${EFFECTIVE_PAID_AT_SQL} = ? AND o.order_id > ?))`;
          queryParams.push(cursor.effectivePaidAt, cursor.effectivePaidAt, cursor.orderId);
        } else {
          const prevCheckedAt = String(cursor.lastCheckedAt || '');
          cursorClause = `AND (
            o.last_checked_at > ?
            OR (o.last_checked_at = ? AND ${EFFECTIVE_PAID_AT_SQL} > ?)
            OR (o.last_checked_at = ? AND ${EFFECTIVE_PAID_AT_SQL} = ? AND o.order_id > ?)
          )`;
          queryParams.push(
            prevCheckedAt,
            prevCheckedAt,
            cursor.effectivePaidAt,
            prevCheckedAt,
            cursor.effectivePaidAt,
            cursor.orderId
          );
        }
      }
      queryParams.push(pageLimit);
      const orderByClause =
        phase === 0
          ? `${EFFECTIVE_PAID_AT_SQL} ASC, o.order_id ASC`
          : `o.last_checked_at ASC, ${EFFECTIVE_PAID_AT_SQL} ASC, o.order_id ASC`;
      const page = await db
        .prepare(
          `SELECT o.order_id, o.garment_id, o.paid_at, o.created_at, o.last_checked_at
           FROM authenticity_payment_orders o
           JOIN garments g ON g.id = o.garment_id
           WHERE o.status = 'paid'
             AND o.submission_id IS NULL
             AND o.account_erased_at IS NULL
             AND ${EFFECTIVE_PAID_AT_SQL} <= ?
             AND LOWER(TRIM(COALESCE(g.authenticity_status, ''))) = 'authentic'
             AND NOT EXISTS (
               SELECT 1 FROM authenticity_submissions s
               WHERE s.garment_id = o.garment_id
                 AND s.status IN ('submitted', 'in_review', 'additional_photos_needed')
             )
             AND ${phaseClause}
             ${cursorClause}
           ORDER BY ${orderByClause}
           LIMIT ?`
        )
        .all(...queryParams);
      if (!Array.isArray(page) || page.length === 0) break;

      for (const paidOrder of page) {
        if (paidMarkedCount >= maxRows || paidScannedCount >= paidMaxScanned) break;
        const paidOrderId = String(paidOrder.order_id);
        const effectivePaidAt = resolveEffectivePaidAt(paidOrder);
        cursor = {
          lastCheckedAt: paidOrder.last_checked_at != null ? String(paidOrder.last_checked_at) : null,
          effectivePaidAt,
          orderId: paidOrderId,
        };
        if (phase === 1 && checkedInPhase0.has(paidOrderId)) {
          continue;
        }
        if (phase === 0) {
          checkedInPhase0.add(paidOrderId);
        }
        paidScannedCount += 1;
        const paidMs = parseOrderCreatedMs(effectivePaidAt);
        if (!Number.isFinite(paidMs) || paidMs > paidCutoffMs) {
          await db
            .prepare(
              "UPDATE authenticity_payment_orders SET last_checked_at = ? WHERE order_id = ? AND status = 'paid' AND submission_id IS NULL"
            )
            .run(sweepNowIso, String(paidOrder.order_id));
          continue;
        }
        const gid = parsePositiveInt(paidOrder.garment_id);
        if (!gid) continue;
        try {
          const marked = await runTx(async (tx) => {
            const conn = tx || db;
            const forUpdateSql = conn.dialect === 'postgres' ? ' FOR UPDATE' : '';
            // Match lock order with createAuthenticitySubmission (garments -> authenticity_payment_orders).
            const freshGarment = await conn
              .prepare(`SELECT * FROM garments WHERE id = ?${forUpdateSql}`)
              .get(gid);
            if (!freshGarment) return false;
            const isEligible = (await checkGarmentEligibleLazy(freshGarment)).eligible;
            const active = isEligible
              ? null
              : await conn
                  .prepare(
                    "SELECT id FROM authenticity_submissions WHERE garment_id = ? AND status IN ('submitted', 'in_review', 'additional_photos_needed') LIMIT 1"
                  )
                  .get(gid);
            if (isEligible || active) {
              await conn
                .prepare(
                  "UPDATE authenticity_payment_orders SET last_checked_at = ? WHERE order_id = ? AND status = 'paid' AND submission_id IS NULL"
                )
                .run(sweepNowIso, String(paidOrder.order_id));
              return false;
            }
            const freshOrder = await conn
              .prepare(
                `SELECT order_id, status, submission_id, account_erased_at, provider, amount_krw, paid_at, created_at
                 FROM authenticity_payment_orders WHERE order_id = ?${forUpdateSql}`
              )
              .get(String(paidOrder.order_id));
            if (
              !freshOrder ||
              freshOrder.status !== 'paid' ||
              freshOrder.submission_id != null ||
              freshOrder.account_erased_at != null
            ) {
              return false;
            }
            const freshPaidMs = parseOrderCreatedMs(resolveEffectivePaidAt(freshOrder));
            if (!Number.isFinite(freshPaidMs) || freshPaidMs > paidCutoffMs) {
              await conn
                .prepare(
                  "UPDATE authenticity_payment_orders SET last_checked_at = ? WHERE order_id = ? AND status = 'paid' AND submission_id IS NULL"
                )
                .run(sweepNowIso, String(freshOrder.order_id));
              return false;
            }
            return markPaidOrderRefundPending(conn, {
              orderId: String(freshOrder.order_id),
              provider: freshOrder.provider || 'toss_portone',
              amountKrw: Number(freshOrder.amount_krw || 0),
              reason: 'ALREADY_AUTHENTIC',
              nowIso: sweepNowIso,
            });
          });
          if (marked) {
            paidMarkedCount += 1;
            refundPending += 1;
          }
        } catch {
          // Leave order untouched for the next sweep pass on transient lock/read failures.
        }
      }
      if (page.length < pageLimit) break;
    }
  }
  return { checked, settledPaid, refundPending, finalizedClosed, stillUncertain };
}

async function finalizeUnclearPaymentState(db, { orderId, claimToken, nextState }) {
  if (claimToken != null) {
    return db
      .prepare(
        "UPDATE authenticity_payment_orders SET status = ?, confirm_claim_token = NULL WHERE order_id = ? AND status = 'confirming' AND confirm_claim_token = ?"
      )
      .run(nextState, orderId, claimToken);
  }
  return db
    .prepare(
      "UPDATE authenticity_payment_orders SET status = ?, confirm_claim_token = NULL WHERE order_id = ? AND status = 'confirming' AND confirm_claim_token IS NULL"
    )
    .run(nextState, orderId);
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
      payment_order_id TEXT DEFAULT NULL,
      payment_key TEXT DEFAULT NULL,
      payment_provider TEXT DEFAULT NULL,
      payment_verified_at TEXT DEFAULT NULL,
      charged_krw INTEGER NOT NULL DEFAULT 0,
      discount_krw INTEGER NOT NULL DEFAULT 0,
      period_ym TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'submitted',
      verdict_confidence INTEGER DEFAULT NULL,
      verdict_notes TEXT DEFAULT NULL,
      certificate_code TEXT DEFAULT NULL,
      certificate_sha256 TEXT DEFAULT NULL,
      captured_angles_json TEXT NOT NULL DEFAULT '[]',
      additional_angles_requested_json TEXT NOT NULL DEFAULT '[]',
      possession_proof_ids_json TEXT NOT NULL DEFAULT '[]',
      is_recheck INTEGER NOT NULL DEFAULT 0,
      recheck_of_submission_id INTEGER DEFAULT NULL,
      recheck_snapshot_json TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const submissionAlterStmts = [
    'ALTER TABLE authenticity_submissions ADD COLUMN wait_started_at TEXT DEFAULT NULL',
    'ALTER TABLE authenticity_submissions ADD COLUMN payment_order_id TEXT DEFAULT NULL',
    'ALTER TABLE authenticity_submissions ADD COLUMN payment_key TEXT DEFAULT NULL',
    'ALTER TABLE authenticity_submissions ADD COLUMN payment_provider TEXT DEFAULT NULL',
    'ALTER TABLE authenticity_submissions ADD COLUMN payment_verified_at TEXT DEFAULT NULL',
    "ALTER TABLE authenticity_submissions ADD COLUMN additional_angles_requested_json TEXT NOT NULL DEFAULT '[]'",
    'ALTER TABLE authenticity_submissions ADD COLUMN is_recheck INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE authenticity_submissions ADD COLUMN recheck_of_submission_id INTEGER DEFAULT NULL',
    'ALTER TABLE authenticity_submissions ADD COLUMN recheck_snapshot_json TEXT DEFAULT NULL',
  ];
  for (const stmt of submissionAlterStmts) {
    try {
      await db.exec(stmt);
    } catch {
      // Column already exists
    }
  }

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_auth_submissions_user_garment
      ON authenticity_submissions (user_id, garment_id, created_at)
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_auth_submissions_partner_order
      ON authenticity_submissions (partner_id, partner_order_id)
  `);

  // Legacy databases may already hold duplicate open checks for one garment; keep them and enforce uniqueness in writes.
  const dupActiveSubmission = await db
    .prepare(
      `SELECT 1 AS dup FROM authenticity_submissions
       WHERE status IN ('submitted', 'in_review', 'additional_photos_needed')
       GROUP BY garment_id
       HAVING COUNT(*) > 1
       LIMIT 1`
    )
    .get();
  if (!dupActiveSubmission) {
    await db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_submissions_active_garment
        ON authenticity_submissions (garment_id)
        WHERE status IN ('submitted', 'in_review', 'additional_photos_needed')
    `);
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS authenticity_payment_orders (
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
      confirm_claim_token TEXT DEFAULT NULL,
      submission_id INTEGER DEFAULT NULL,
      expires_at TEXT NOT NULL,
      paid_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_checked_at TEXT DEFAULT NULL
    )
  `);

  try {
    await db.exec('ALTER TABLE authenticity_payment_orders ADD COLUMN confirm_claim_token TEXT DEFAULT NULL');
  } catch {
    // Column already exists
  }

  try {
    await db.exec('ALTER TABLE authenticity_payment_orders ADD COLUMN last_checked_at TEXT DEFAULT NULL');
  } catch {
    // Column already exists
  }

  await ensurePaymentOrderRetentionColumns(db);
  try {
    await db.exec('ALTER TABLE authenticity_payment_orders ADD COLUMN store_id TEXT DEFAULT NULL');
  } catch (err) {
    if (!/duplicate column|already exists/i.test(String(err?.message))) throw err;
  }
  // Serialize creation on the garment. A non-unique index also accepts legacy duplicates.
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_auth_payment_garment
    ON authenticity_payment_orders (garment_id, status, submission_id)`);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_auth_payment_orders_user
      ON authenticity_payment_orders (user_id, status, created_at)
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

  // Prevent refunding a submission credit more than once across different refund reasons
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_credit_ledger_single_refund
      ON authenticity_credit_ledger (submission_id)
      WHERE submission_id IS NOT NULL AND delta > 0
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

  try {
    await db.exec('ALTER TABLE authenticity_webhook_events ADD COLUMN late_submission_uid TEXT DEFAULT NULL');
  } catch (err) {
    if (!/duplicate column|already exists/i.test(String(err?.message))) throw err;
  }
  await ensureBillingTables(db);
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
  const remaining = Math.max(0, allowance.totalAllowance + netDelta);
  return {
    periodYm,
    isPro: allowance.isPro,
    totalAllowance: allowance.totalAllowance,
    used,
    remaining,
  };
}

function needsPerson(row, nowMs) {
  return ['submitted', 'in_review'].includes(row.status) &&
    nowMs - parseOrderCreatedMs(row.wait_started_at || row.updated_at || row.created_at) >= REVIEW_WAIT_MS;
}

const MEMBER_SUBMISSION = `SELECT s.*,
  (
    SELECT o.status FROM authenticity_payment_orders o
    WHERE o.order_id = s.payment_order_id AND o.user_id = s.user_id AND o.submission_id = s.id
  ) AS payment_status,
  g.image_url AS garment_image_url,
  g.brand AS garment_brand,
  g.price AS garment_price,
  g.authenticity_status AS garment_authenticity_status,
  g.authenticity_certified_json AS garment_authenticity_certified_json,
  g.authenticity_edited_at AS garment_authenticity_edited_at
FROM authenticity_submissions s
LEFT JOIN garments g
  ON g.id = s.garment_id
 AND g.closet_owner = s.closet_owner
 AND (
   EXISTS (
     SELECT 1 FROM users u
     WHERE u.id = s.user_id AND u.default_closet = g.closet_owner
   )
   OR EXISTS (
     SELECT 1 FROM closets c
     JOIN closet_members cm ON cm.closet_id = c.id
     WHERE c.closet_key = g.closet_owner AND cm.user_id = s.user_id
   )
 )`;

/**
 * Formats a submission row with allowlisted base fields (omitting garment edit state
 * for external partner webhook responses).
 *
 * @param {any} row
 */
function formatBaseSubmissionRow(row) {
  if (!row) return null;
  let capturedAngles = [];
  let requestedAdditionalAngles = [];
  try {
    capturedAngles = JSON.parse(row.captured_angles_json || '[]');
  } catch {
    capturedAngles = [];
  }
  try {
    requestedAdditionalAngles = JSON.parse(row.additional_angles_requested_json || '[]');
  } catch {
    requestedAdditionalAngles = [];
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
    paymentStatus: row.payment_status || null,
    needsPerson: needsPerson(row, Date.now()),
    paymentOrderId: row.payment_order_id || null,
    paymentProvider: row.payment_provider || null,
    chargedKrw: row.payment_method === 'paid_order' ? parsePositiveInt(row.charged_krw) : Number(row.charged_krw),
    discountKrw: Number(row.discount_krw || 0),
    status: row.status,
    verdictConfidence: row.verdict_confidence != null ? Number(row.verdict_confidence) : null,
    verdictNotes: row.verdict_notes || null,
    certificateCode: row.certificate_code || null,
    certificateSha256: row.certificate_sha256 || null,
    capturedAngles,
    requestedAdditionalAngles,
    isRecheck: Number(row.is_recheck || 0) === 1,
    createdAt: row.created_at,
    completedAt: row.completed_at || null,
    updatedAt: row.updated_at,
  };
}

/**
 * Formats a submission row with allowlisted fields plus the garment's current
 * post-certification edit disclosure strictly from MEMBER_SUBMISSION joined columns
 * (never exposing authenticity_certified_json).
 *
 * @param {any} row
 */
function formatSubmissionRow(row) {
  const base = formatBaseSubmissionRow(row);
  if (!base) return null;
  const hasJoinedGarment =
    row.garment_authenticity_status !== undefined && row.garment_authenticity_status !== null;
  const editState = hasJoinedGarment
    ? evaluateAuthenticityEditState({
        image_url: row.garment_image_url,
        brand: row.garment_brand,
        price: row.garment_price,
        authenticity_status: row.garment_authenticity_status,
        authenticity_certified_json: row.garment_authenticity_certified_json,
        authenticity_edited_at: row.garment_authenticity_edited_at,
      })
    : null;
  return {
    ...base,
    garmentEdited: editState ? Boolean(editState.edited) : false,
    garmentEditedAt: editState ? editState.editedAt : null,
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
        `${MEMBER_SUBMISSION}
         WHERE s.user_id = ? AND s.garment_id = ?
         ORDER BY s.id DESC LIMIT 20`
      )
      .all(uid, gid);
    return (rows || []).map((row) => formatSubmissionRow(row));
  }
  const rows = await db
    .prepare(
      `${MEMBER_SUBMISSION}
       WHERE s.user_id = ?
       ORDER BY s.id DESC LIMIT 50`
    )
    .all(uid);
  return (rows || []).map((row) => formatSubmissionRow(row));
}

export async function getUserAuthenticitySubmissionById(db, { userId, submissionId }) {
  await ensureLazy(db);
  const uid = parsePositiveInt(userId);
  const sid = parsePositiveInt(submissionId);
  if (!uid || !sid) return null;
  const row = await db
    .prepare(`${MEMBER_SUBMISSION} WHERE s.id = ? AND s.user_id = ?`)
    .get(sid, uid);
  return formatSubmissionRow(row);
}

/**
 * Batch-loads owner-only recheck status and rejection notes for a list of garments
 * in a single query. Never call for shared closets, public links, MCP, A2UI, or exports.
 *
 * @param {any} db
 * @param {{ userId: number | string | null | undefined; garmentIds: Array<number | string> }} params
 * @returns {Promise<Map<number, { status: string | null; notes: string | null }>>}
 */
export async function loadAuthenticityRecheckMap(db, { userId, garmentIds }) {
  /** @type {Map<number, { status: string | null; notes: string | null }>} */
  const result = new Map();
  const uid = parsePositiveInt(userId);
  /** @type {number[]} */
  const uniqueIds = [];
  const seen = new Set();
  for (const rawId of Array.isArray(garmentIds) ? garmentIds : []) {
    const id = parsePositiveInt(rawId);
    if (id !== null && !seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }
  if (!uid || uniqueIds.length === 0) return result;
  await ensureLazy(db);

  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = await db
    .prepare(
      `SELECT id, garment_id, status, verdict_notes, is_recheck
       FROM authenticity_submissions
       WHERE user_id = ?
         AND garment_id IN (${placeholders})
         AND (COALESCE(is_recheck, 0) = 1 OR status = 'authentic')
       ORDER BY id DESC`
    )
    .all(uid, ...uniqueIds);

  /** @type {Map<number, { openStatus: string | null; lastAuthId: number; rejected: { id: number; status: string; notes: string | null } | null }>} */
  const byGarment = new Map();
  for (const row of rows || []) {
    const gid = parsePositiveInt(row.garment_id);
    if (gid === null) continue;
    let entry = byGarment.get(gid);
    if (!entry) {
      entry = { openStatus: null, lastAuthId: 0, rejected: null };
      byGarment.set(gid, entry);
    }
    const status = String(row.status || '').trim().toLowerCase();
    const sid = Number(row.id || 0);
    const isRecheck = Number(row.is_recheck || 0) === 1;
    if (status === 'authentic' && sid > entry.lastAuthId) {
      entry.lastAuthId = sid;
    }
    if (!isRecheck) continue;
    if (
      !entry.openStatus &&
      (status === 'submitted' || status === 'in_review' || status === 'additional_photos_needed')
    ) {
      entry.openStatus = status;
    } else if (!entry.rejected && (status === 'inconclusive' || status === 'cancelled')) {
      const notes =
        typeof row.verdict_notes === 'string' && row.verdict_notes.trim()
          ? row.verdict_notes.trim()
          : null;
      entry.rejected = { id: sid, status, notes };
    }
  }

  for (const [gid, entry] of byGarment.entries()) {
    if (entry.openStatus) {
      result.set(gid, { status: entry.openStatus, notes: null });
    } else if (entry.rejected && entry.rejected.id > entry.lastAuthId) {
      result.set(gid, { status: entry.rejected.status, notes: entry.rejected.notes });
    } else {
      result.set(gid, { status: null, notes: null });
    }
  }
  return result;
}

function validateCheckPhotos({ garment, capturedAngles, uid, gid, env, nowMs }) {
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
    const claims = verifyPossessionProofToken(proofToken, env, nowMs);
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

  return { ok: true, validatedFrames };
}

const OPEN_PAYMENT = "submission_id IS NULL AND status IN ('pending', 'confirming', 'paid')";

function isRealPaymentProvider(provider) {
  const clean = String(provider || '').trim().toLowerCase();
  return clean === 'portone' || clean === 'toss_portone';
}

/**
 * Whether test/sandbox checkouts and orders are allowed under the current runtime settings.
 * @param {{ mode?: unknown }} [billingConfig]
 * @param {boolean} [sandboxAllowed]
 */
export function isSandboxOrderAllowed(
  billingConfig = getBillingProviderConfig(),
  sandboxAllowed = isBillingSandboxAllowed()
) {
  return billingConfig?.mode !== 'live' && Boolean(sandboxAllowed);
}

/**
 * Checks whether a payment order matches the currently configured billing mode.
 * Sandbox orders are valid only when sandbox payments are allowed outside live mode;
 * live orders must match the configured live provider (`'portone'`) and `store_id`.
 * @param {{ provider?: unknown; store_id?: unknown } | null | undefined} orderRow
 * @param {{ mode?: unknown; portoneConfigured?: unknown; portoneStoreId?: unknown }} [billingConfig]
 * @param {boolean} [sandboxAllowed]
 */
export function isOrderAllowedInBillingMode(
  orderRow,
  billingConfig = getBillingProviderConfig(),
  sandboxAllowed = isBillingSandboxAllowed()
) {
  const provider = String(orderRow?.provider || '').trim().toLowerCase();
  if (billingConfig?.mode === 'live') {
    const configuredStoreId = String(billingConfig?.portoneStoreId || '').trim();
    const orderStoreId = String(orderRow?.store_id || '').trim();
    return (
      Boolean(billingConfig?.portoneConfigured) &&
      provider === 'portone' &&
      Boolean(configuredStoreId) &&
      orderStoreId === configuredStoreId
    );
  }
  return provider === 'sandbox' && isSandboxOrderAllowed(billingConfig, sandboxAllowed);
}

function paymentModeMismatch() {
  return {
    ok: false,
    status: 409,
    code: 'PAYMENT_ORDER_MODE_MISMATCH',
    error: '결제 방식이 현재 설정과 달라 이 주문을 사용할 수 없어요.',
    errorEn: 'This payment order does not match the current payment mode and cannot be used.',
  };
}

function paymentConflict() {
  return { ok: false, status: 409, code: 'PAYMENT_IN_PROGRESS',
    error: '이 옷에 진행 중인 결제가 있어요. 다시 결제하지 마세요.',
    errorEn: 'This item already has a payment in progress. Do not pay again.' };
}

export async function getMemberCheckOrder(db, { userId, garmentId }) {
  if (!parsePositiveInt(userId) || !parsePositiveInt(garmentId)) return null;
  await ensureLazy(db);
  const rows = await db.prepare(`SELECT order_id, partner_id, turnaround_tier, amount_krw, status, provider, store_id
    FROM authenticity_payment_orders WHERE user_id = ? AND garment_id = ?
      AND ((${OPEN_PAYMENT}) OR status IN ('refund_pending', 'refunded'))
    ORDER BY CASE WHEN status IN ('pending', 'confirming') THEN 0 WHEN status = 'paid' THEN 1 ELSE 2 END,
      created_at DESC, order_id`).all(userId, garmentId);
  const billingConfig = getBillingProviderConfig();
  const sandboxAllowed = isSandboxOrderAllowed(billingConfig);
  const row = (rows || []).find((r) => {
    if (r.status === 'paid') {
      return isOrderAllowedInBillingMode(r, billingConfig) || isRealPaymentProvider(r.provider);
    }
    if (
      (r.status === 'pending' || r.status === 'confirming') &&
      !isRealPaymentProvider(r.provider) &&
      !sandboxAllowed
    ) {
      return false;
    }
    return true;
  });
  if (!row) return null;
  let unusable = row.status === 'paid' && !isOrderAllowedInBillingMode(row, billingConfig);
  if (row.status === 'paid' && !unusable) {
    const gid = parsePositiveInt(garmentId);
    const garment = gid
      ? await db.prepare('SELECT * FROM garments WHERE id = ?').get(gid)
      : null;
    if (garment && String(garment.authenticity_status || '').trim().toLowerCase() === 'authentic') {
      if (!(await checkGarmentEligibleLazy(garment)).eligible) {
        unusable = true;
      }
    }
  }
  return {
    orderId: row.order_id, partnerId: row.partner_id, turnaroundTier: row.turnaround_tier,
    amountKrw: parsePositiveInt(row.amount_krw), status: row.status,
    ...(unusable ? { unusable: true } : {}),
  };
}

export async function requestAuthenticityRefund(db, { userId, orderId }) {
  await ensureLazy(db);
  return db.transaction(async (conn) => {
    const lock = conn.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const row = await conn.prepare(`SELECT status, submission_id, provider, amount_krw FROM authenticity_payment_orders
      WHERE order_id = ? AND user_id = ?${lock}`).get(orderId, userId);
    if (!row || !parsePositiveInt(userId)) return { ok: false, status: 404, code: 'PAYMENT_ORDER_NOT_FOUND' };
    const unavailable = { ok: false, status: 409, code: 'PAYMENT_ORDER_UNAVAILABLE' };
    if (row.submission_id != null) return unavailable;
    if (row.status !== 'refund_pending') {
      const marked = await markPaidOrderRefundPending(conn, {
        orderId, provider: row.provider, amountKrw: row.amount_krw,
        reason: 'MEMBER_REQUEST', nowIso: new Date().toISOString(),
      });
      if (!marked) return unavailable;
    }
    return { ok: true, status: 200, paymentStatus: 'refund_pending' };
  });
}

/**
 * Create a single-order checkout session for a paid Authenticity Guard check
 * (e.g. Express turnaround or non-credit Standard order on a live partner).
 * @param {any} db
 * @param {{
 *   user: any; authorizedClosets: string[]; userClosetAuth?: any; garmentId: number;
 *   partnerId?: string; turnaroundTier?: string; amountKrw: number;
 *   capturedAngles: Array<{ angleKey: string; imageDataUrl: string; possessionProofToken?: string; captureProofToken?: string }>;
 *   env?: Record<string, string | undefined>; nowMs?: number;
 * }} params
 */
export async function createAuthenticityCheckoutOrder(
  db,
  {
    user,
    authorizedClosets,
    userClosetAuth = null,
    garmentId,
    partnerId = 'legitgrails',
    turnaroundTier = 'standard',
    capturedAngles = [],
    amountKrw,
    env = process.env,
    nowMs = Date.now(),
  }
) {
  await ensureLazy(db);
  const uid = parsePositiveInt(user?.id);
  const gid = parsePositiveInt(garmentId);
  if (!uid || !gid) {
    return { ok: false, status: 400, code: 'INVALID_CHECKOUT_PARAMS', error: '유효하지 않은 감정 결제 요청입니다.' };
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
  const ownedClosets = Array.isArray(authorizedClosets) ? authorizedClosets : [];
  const myWishlistKey = buildWishlistClosetKey(uid);
  const isOwnWishlist = Boolean(myWishlistKey) && garmentCloset === myWishlistKey;
  if (!ownedClosets.includes(garmentCloset) && !isOwnWishlist) {
    return {
      ok: false,
      status: 403,
      code: 'GARMENT_FORBIDDEN',
      error: '본인 소유 옷장의 의류만 정가품 검사를 신청할 수 있습니다.',
    };
  }
  if (isWishlistClosetKey(garmentCloset)) {
    return {
      ok: false,
      status: 400,
      code: 'WISHLIST_NOT_VERIFIABLE',
      error: '실제로 보유한 옷장의 의류만 정가품 검사를 신청할 수 있습니다.',
    };
  }
  const preloadedCheckoutImageUrl = garment.image_url;
  const preloadedCheckoutImageSha256 =
    String(garment.authenticity_status || '').toLowerCase() === 'authentic'
      ? await readUploadSha256(preloadedCheckoutImageUrl)
      : null;
  if (!isGarmentEligibleForAuthenticityCheck(garment, preloadedCheckoutImageSha256).eligible) {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_AUTHENTIC',
      error: '이미 정품 인증이 완료된 아이템입니다.',
    };
  }
  let hasMasterAppraiserPerk = false;
  try {
    const prog = await getProgressionSnapshot(db, uid);
    hasMasterAppraiserPerk = Boolean(prog?.activePerks?.masterAppraiser);
  } catch {
    return { ok: false, status: 503, code: 'CHECKOUT_PRICE_UNAVAILABLE',
      error: '금액을 확인하지 못했어요.', errorEn: 'Could not verify the price.' };
  }

  const cleanTier = turnaroundTier === 'express' ? 'express' : 'standard';
  const pricing = computeAuthenticityPricing({
    partnerId: adapter.meta.id,
    turnaroundTier: cleanTier,
    useProCredit: false,
    proCreditsRemaining: 0,
    hasMasterAppraiserPerk,
    env,
  });

  if (pricing.finalPriceKrw <= 0) {
    return {
      ok: false,
      status: 400,
      code: 'PAYMENT_NOT_NEEDED',
      error: '결제가 필요하지 않은 감정 주문입니다.',
    };
  }

  if (amountKrw !== pricing.finalPriceKrw) {
    return { ok: false, status: 409, code: 'PAYMENT_AMOUNT_MISMATCH',
      error: '요금이 바뀌었어요. 금액을 다시 확인해 주세요.', errorEn: 'The price changed. Check the amount again.' };
  }
  const billingConfig = getBillingProviderConfig();
  const checkoutAvailable = billingConfig.mode === 'live'
    ? billingConfig.portoneConfigured && adapter.meta.mode === 'live'
    : isSandboxOrderAllowed(billingConfig);
  if (!checkoutAvailable) {
    return { ok: false, status: 503, code: 'CHECKOUT_UNAVAILABLE',
      error: '지금은 결제할 수 없어요.', errorEn: 'Checkout is unavailable.' };
  }
  const cleanProvider = billingConfig.mode === 'live' ? 'portone' : 'sandbox';
  const orderId = `authpay_${crypto.randomBytes(16).toString('hex')}`;
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + PAYMENT_ORDER_TTL_MS).toISOString();
  try {
    const outcome = await withGarmentWrite(db, { user, userClosetAuth }, gid, async (conn, fresh, closet) => {
      if (isWishlistClosetKey(closet)) {
        return { ok: false, status: 409, code: 'GARMENT_NOT_VERIFIABLE' };
      }
      const freshCheckoutSha =
        fresh?.image_url === preloadedCheckoutImageUrl
          ? preloadedCheckoutImageSha256
          : String(fresh?.authenticity_status || '').toLowerCase() === 'authentic'
            ? await readUploadSha256(fresh?.image_url)
            : null;
      if (!isGarmentEligibleForAuthenticityCheck(fresh, freshCheckoutSha).eligible) {
        return {
          ok: false,
          status: 409,
          code: 'ALREADY_AUTHENTIC',
          error: '이미 정품 인증이 완료된 아이템입니다.',
        };
      }
      const active = await conn.prepare(`SELECT id FROM authenticity_submissions WHERE garment_id = ?
        AND status IN ('submitted', 'in_review', 'additional_photos_needed') LIMIT 1`).get(gid);
      if (active) return { ok: false, status: 409, code: 'SUBMISSION_IN_PROGRESS' };
      const openPaymentSql = isSandboxOrderAllowed(billingConfig)
        ? OPEN_PAYMENT
        : `${OPEN_PAYMENT} AND provider <> 'sandbox'`;
      const open = await conn.prepare(`SELECT order_id FROM authenticity_payment_orders
        WHERE garment_id = ? AND ${openPaymentSql} LIMIT 1`).get(gid);
      if (open) return paymentConflict();
      const photos = validateCheckPhotos({ garment: fresh, capturedAngles, uid, gid, env, nowMs });
      if (!photos.ok) return photos;
      for (const frame of photos.validatedFrames) {
        const proof = await verifyAndConsumePossessionProof(conn, {
          token: frame.possessionProofToken, userId: uid, expectedPurpose: 'authenticity_check',
          expectedGarmentId: gid, expectedImageSha256: frame.imageSha256, consume: false, env, nowMs,
        });
        if (!proof.ok) return proof;
      }
      await conn.prepare(`INSERT INTO authenticity_payment_orders (
        order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, discount_krw,
        perk_applied, provider, store_id, payment_key, status, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirming', ?, ?)`)
        .run(orderId, uid, gid, adapter.meta.id, cleanTier, pricing.finalPriceKrw, pricing.discountKrw,
          pricing.perkApplied || null, cleanProvider, billingConfig.portoneStoreId,
          cleanProvider === 'portone' ? orderId : `auth_sbx_${orderId}`, expiresAt, nowIso);
      return { ok: true };
    });
    if (!('value' in outcome)) return { ok: false, status: 404, code: 'GARMENT_NOT_FOUND' };
    if (!outcome.value.ok) return outcome.value;
  } catch (err) {
    if (isClosetAccessRevokedError(err)) return { ok: false, status: 403, code: err.code };
    if (isGarmentWriteConflictError(err)) return { ok: false, status: 409, code: err.code };
    throw err;
  }

  return {
    ok: true,
    status: 201,
    checkout: {
      orderId,
      garmentId: gid,
      partnerId: adapter.meta.id,
      partnerNameKo: adapter.meta.nameKo,
      partnerNameEn: adapter.meta.nameEn,
      turnaroundTier: cleanTier,
      orderName: `${adapter.meta.nameKo} (${cleanTier === 'express' ? '긴급' : '일반'})`,
      amountKrw: pricing.finalPriceKrw,
      basePriceKrw: pricing.basePriceKrw,
      discountKrw: pricing.discountKrw,
      perkApplied: pricing.perkApplied || null,
      currency: 'KRW',
      provider: cleanProvider,
      mode: billingConfig.mode,
      portoneStoreId: billingConfig.portoneStoreId,
      expiresAt,
    },
  };
}

async function buildSettledSubmissionAnswer(
  db,
  { user, userId, storedSubmission, txResult, env, nowMs }
) {
  let savedRefundPending = false;
  if (txResult.paymentOrderId) {
    const savedOrder = await db
      .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
      .get(txResult.paymentOrderId);
    savedRefundPending = String(savedOrder?.status || '') === 'refund_pending';
  }
  const proCreditsRemaining =
    txResult.pricing.paymentMethod === 'pro_monthly_credit'
      ? (
          await getMonthlyAuthCreditSummary(db, {
            userId,
            subscriptionTier: user?.subscriptionTier || user?.subscription_tier || 'free',
            role: user?.role || 'member',
            env,
            nowMs,
          })
        ).remaining
      : txResult.proCreditsRemaining;
  return {
    ok: true,
    status: 201,
    submission: storedSubmission,
    pricing: txResult.pricing,
    proCreditsRemaining,
    refundPending: savedRefundPending,
    paymentOrderId: txResult.paymentOrderId || null,
  };
}

/**
 * Create a new Authenticity Guard order bound strictly to fresh live-camera
 * `authenticity_check` possession proofs (zero gallery uploads / zero photo reuse).
 * All proof consumption, active-order uniqueness, verified PG payment capture,
 * and credit debits execute inside a single rollback-safe DB transaction.
 *
 * @param {any} db
 * @param {{
 *   user: any;
 *   authorizedClosets: string[];
 *   userClosetAuth?: any;
 *   garmentId: number;
 *   partnerId?: string;
 *   turnaroundTier?: string;
 *   useProCredit?: boolean;
 *   capturedAngles?: Array<{ angleKey: string; imageDataUrl: string; possessionProofToken?: string; captureProofToken?: string }>;
 *   paymentOrderId?: string;
 *   paymentKey?: string;
 *   paymentProvider?: string;
 *   callbackOrigin?: string;
 *   fetchImpl?: typeof globalThis.fetch;
 *   verifyPaymentImpl?: ((args: { paymentKey: string; orderId: string; amountKrw: number }) => Promise<{ ok: boolean; uncertain?: boolean; state?: string; sandbox?: boolean; providerPaymentId?: string; amountKrw?: number; currency?: string; storeId?: string; error?: string }>) | null;
 *   lookupPaymentImpl?: ((args: { paymentKey: string; orderId: string; amountKrw: number; storeId?: string }) => Promise<{ ok: boolean; uncertain?: boolean; state?: string; sandbox?: boolean; providerPaymentId?: string; amountKrw?: number; currency?: string; storeId?: string; error?: string }>) | null;
 *   env?: Record<string, string | undefined>;
 *   nowMs?: number;
 * }} params
 */
export async function createAuthenticitySubmission(
  db,
  {
    user,
    authorizedClosets,
    userClosetAuth = null,
    garmentId,
    partnerId = 'legitgrails',
    turnaroundTier = 'standard',
    useProCredit = false,
    capturedAngles = [],
    paymentOrderId = '',
    paymentKey = '',
    paymentProvider = 'toss_portone',
    callbackOrigin = '',
    fetchImpl = globalThis.fetch,
    verifyPaymentImpl = null,
    lookupPaymentImpl = null,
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

  const runTx =
    typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);
  const cleanTier = turnaroundTier === 'express' ? 'express' : 'standard';
  const cleanPaymentOrderId = String(paymentOrderId || '').trim();
  const cleanPaymentKey = String(paymentKey || '').trim();
  const cleanPaymentProvider = String(paymentProvider || 'toss_portone').trim().toLowerCase() || 'toss_portone';
  let verifiedPayment = null;
  let earlyOrderRow = null;

  // Settle any 'confirming' order via read-only lookup FIRST, independent of garment/access/proof state.
  if (cleanPaymentOrderId && adapter.meta.mode === 'live' && !useProCredit) {
    earlyOrderRow = await db
      .prepare('SELECT * FROM authenticity_payment_orders WHERE order_id = ?')
      .get(cleanPaymentOrderId);
    if (earlyOrderRow && Number(earlyOrderRow.user_id) !== uid) {
      return {
        ok: false,
        status: 403,
        code: 'PAYMENT_ORDER_FORBIDDEN',
        error: '본인의 결제 주문만 감정 접수에 사용할 수 있습니다.',
      };
    }
    if (earlyOrderRow && String(earlyOrderRow.status) === 'confirming') {
      if (
        String(earlyOrderRow.provider || '').trim().toLowerCase() === 'sandbox' &&
        !isSandboxOrderAllowed(getBillingProviderConfig())
      ) {
        return paymentModeMismatch();
      }
      let lookup = lookupPaymentImpl;
      // Only the sandbox simulates a first approval. Real checkouts always use read-only lookup.
      if (earlyOrderRow.provider === 'sandbox' && !earlyOrderRow.confirm_claim_token &&
          cleanPaymentKey && !lookup && (verifyPaymentImpl || cleanPaymentKey === earlyOrderRow.payment_key)) {
        const claim = crypto.randomBytes(16).toString('hex');
        const claimed = await db.prepare(`UPDATE authenticity_payment_orders
          SET confirm_claim_token = ?, payment_key = ?
          WHERE order_id = ? AND user_id = ? AND provider = 'sandbox'
            AND status = 'confirming' AND confirm_claim_token IS NULL`)
          .run(claim, cleanPaymentKey, cleanPaymentOrderId, uid);
        if (!claimed.changes) return paymentConflict();
        earlyOrderRow = { ...earlyOrderRow, confirm_claim_token: claim, payment_key: cleanPaymentKey };
        lookup = verifyPaymentImpl || getBillingProviderAdapter('sandbox').verifyPayment;
      }
      if (
        earlyOrderRow.payment_key &&
        cleanPaymentKey &&
        cleanPaymentKey !== String(earlyOrderRow.payment_key)
      ) {
        return {
          ok: false,
          status: 400,
          code: 'PAYMENT_ORDER_MISMATCH',
          error: '결제 주문의 의류·기관·금액 정보가 현재 요청과 일치하지 않습니다.',
        };
      }
      const settled = await settleConfirmingPaymentOrder(db, {
        orderRow: earlyOrderRow,
        lookupKey: String(earlyOrderRow.payment_key || cleanPaymentKey),
        resolvedProvider: String(earlyOrderRow.provider || cleanPaymentProvider),
        lookupPaymentImpl: lookup,
        nowMs,
      });
      if (settled.state === 'pending') {
        return {
          ok: false,
          status: 503,
          code: 'PAYMENT_CONFIRMATION_PENDING',
          paymentOrderId: cleanPaymentOrderId,
          error: PAYMENT_CONFIRM_DELAYED_KO,
          errorEn: PAYMENT_CONFIRM_DELAYED_EN,
        };
      }
      if (settled.state === 'cancelled' || settled.state === 'failed') {
        return {
          ok: false,
          status: 402,
          code: 'PAYMENT_VERIFICATION_FAILED',
          paymentOrderId: cleanPaymentOrderId,
          error: settled.error || '결제가 취소되었거나 승인에 실패했습니다.',
        };
      }
      if (!settled.recorded || settled.wasErased) {
        return {
          ok: false,
          status: 409,
          code: 'PAYMENT_ORDER_ALREADY_USED',
          error: '이미 사용되었거나 처리가 종료된 결제 주문입니다.',
          refundPending: Boolean(settled.refundPending),
          paymentOrderId: cleanPaymentOrderId,
        };
      }
      if (
        Number(earlyOrderRow.garment_id) !== gid ||
        String(earlyOrderRow.partner_id) !== adapter.meta.id ||
        String(earlyOrderRow.turnaround_tier) !== cleanTier
      ) {
        return {
          ok: false,
          status: 400,
          code: 'PAYMENT_ORDER_MISMATCH',
          error: '결제 주문의 의류·기관·금액 정보가 현재 요청과 일치하지 않습니다.',
          paymentOrderId: cleanPaymentOrderId,
        };
      }
      verifiedPayment = settled.verifiedPayment;
    }
  }

  const unusablePaidOrder = () => {
    if (verifiedPayment) return verifiedPayment;
    if (
      earlyOrderRow &&
      String(earlyOrderRow.status) === 'paid' &&
      earlyOrderRow.submission_id == null &&
      Number(earlyOrderRow.user_id) === uid &&
      Number(earlyOrderRow.garment_id) === gid &&
      String(earlyOrderRow.partner_id) === adapter.meta.id &&
      String(earlyOrderRow.turnaround_tier) === cleanTier &&
      (!cleanPaymentKey || !earlyOrderRow.payment_key || cleanPaymentKey === String(earlyOrderRow.payment_key))
    ) {
      return {
        orderId: String(earlyOrderRow.order_id),
        provider: String(earlyOrderRow.provider || cleanPaymentProvider),
        amountKrw: Number(earlyOrderRow.amount_krw || 0),
      };
    }
    return null;
  };
  const refundUnusablePaidOrder = async (reason) => {
    const target = unusablePaidOrder();
    if (!target) return null;
    const marked = await runTx((tx) =>
      markPaidOrderRefundPending(tx || db, {
        orderId: target.orderId,
        provider: target.provider,
        amountKrw: target.amountKrw,
        reason,
        nowIso: new Date(nowMs).toISOString(),
      })
    );
    return { refundPending: marked, paymentOrderId: target.orderId };
  };
  const withSettledPaymentInfo = (payload) =>
    verifiedPayment
      ? { ...payload, refundPending: false, paymentOrderId: verifiedPayment.orderId }
      : payload;

  const garment = await db.prepare('SELECT * FROM garments WHERE id = ?').get(gid);
  if (!garment) {
    const unpaidUnattached = await db
      .prepare(
        "SELECT order_id, provider, amount_krw FROM authenticity_payment_orders WHERE user_id = ? AND garment_id = ? AND status = 'paid' AND submission_id IS NULL"
      )
      .all(uid, gid);
    let refundPending = false;
    let matchedOrderId = null;
    if (Array.isArray(unpaidUnattached) && unpaidUnattached.length > 0) {
      const nowRefundIso = new Date(nowMs).toISOString();
      await runTx(async (tx) => {
        const conn = tx || db;
        for (const ord of unpaidUnattached) {
          const marked = await markPaidOrderRefundPending(conn, {
            orderId: String(ord.order_id),
            provider: String(ord.provider || 'toss_portone'),
            amountKrw: Number(ord.amount_krw || 0),
            reason: 'GARMENT_NOT_FOUND',
            nowIso: nowRefundIso,
          });
          if (marked) refundPending = true;
          if (cleanPaymentOrderId && String(ord.order_id) === cleanPaymentOrderId) {
            matchedOrderId = cleanPaymentOrderId;
          }
        }
      });
      if (!matchedOrderId) matchedOrderId = String(unpaidUnattached[0].order_id);
      return {
        ok: false,
        status: 404,
        code: 'GARMENT_NOT_FOUND',
        error: '의류를 찾을 수 없습니다.',
        refundPending,
        paymentOrderId: matchedOrderId,
      };
    }
    return { ok: false, status: 404, code: 'GARMENT_NOT_FOUND', error: '의류를 찾을 수 없습니다.' };
  }
  const garmentCloset = String(garment.closet_owner || '');
  const ownedClosets = Array.isArray(authorizedClosets) ? authorizedClosets : [];
  const myWishlistKey = buildWishlistClosetKey(uid);
  const isOwnWishlist = Boolean(myWishlistKey) && garmentCloset === myWishlistKey;
  if (!ownedClosets.includes(garmentCloset) && !isOwnWishlist) {
    const refunded = await refundUnusablePaidOrder('GARMENT_FORBIDDEN');
    return {
      ok: false,
      status: 403,
      code: 'GARMENT_FORBIDDEN',
      error: '본인 소유 옷장의 의류만 정가품 검사를 신청할 수 있습니다.',
      ...(refunded || {}),
    };
  }
  if (isWishlistClosetKey(garmentCloset)) {
    const refunded = await refundUnusablePaidOrder('WISHLIST_NOT_VERIFIABLE');
    return {
      ok: false,
      status: 400,
      code: 'WISHLIST_NOT_VERIFIABLE',
      error: '실제로 보유한 옷장의 의류만 정가품 검사를 신청할 수 있습니다.',
      ...(refunded || {}),
    };
  }

  const photos = validateCheckPhotos({ garment, capturedAngles, uid, gid, env, nowMs });
  if (!photos.ok) return withSettledPaymentInfo(photos);
  const { validatedFrames } = photos;

  let hasMasterAppraiserPerk = false;
  try {
    const prog = await getProgressionSnapshot(db, uid);
    hasMasterAppraiserPerk = Boolean(prog?.activePerks?.masterAppraiser);
  } catch {
    hasMasterAppraiserPerk = false;
  }

  const periodYm = getCurrentPeriodYm(nowMs);
  const submissionUid = `auth_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const nowIso = new Date(nowMs).toISOString();

  const preloadedImageUrl = garment.image_url;
  const preloadedImageSha256 = await readUploadSha256(preloadedImageUrl);

  // Pre-verify PG payment OUTSIDE DB transaction for live paid orders (never charge on invalid inputs)
  if (verifiedPayment) {
    if (!isGarmentEligibleForAuthenticityCheck(garment, preloadedImageSha256).eligible) {
      const refundPending = await runTx((tx) =>
        markPaidOrderRefundPending(tx || db, {
          orderId: verifiedPayment.orderId,
          provider: verifiedPayment.provider,
          amountKrw: verifiedPayment.amountKrw,
          reason: 'ALREADY_AUTHENTIC',
          nowIso: new Date(nowMs).toISOString(),
        })
      );
      return {
        ok: false,
        status: 409,
        code: 'ALREADY_AUTHENTIC',
        error: '이미 정품 인증이 완료된 아이템입니다.',
        refundPending,
        paymentOrderId: verifiedPayment.orderId,
      };
    }
    const existingActive = await db
      .prepare(
        "SELECT id FROM authenticity_submissions WHERE garment_id = ? AND status IN ('submitted', 'in_review', 'additional_photos_needed') LIMIT 1"
      )
      .get(gid);
    if (existingActive) {
      return {
        ok: false,
        status: 409,
        code: 'SUBMISSION_IN_PROGRESS',
        error: '이미 정가품 감정이 진행 중인 아이템입니다.',
        refundPending: false,
        paymentOrderId: verifiedPayment.orderId,
      };
    }
  } else if (adapter.meta.mode === 'live' && !useProCredit) {
    const prePricing = computeAuthenticityPricing({
      partnerId: adapter.meta.id,
      turnaroundTier: cleanTier,
      useProCredit: false,
      proCreditsRemaining: 0,
      hasMasterAppraiserPerk,
      env,
    });
    if (prePricing.paymentMethod === 'paid_order' && prePricing.finalPriceKrw > 0) {
      if (!cleanPaymentOrderId) {
        return {
          ok: false,
          status: 402,
          code: 'PAYMENT_REQUIRED',
          finalPriceKrw: prePricing.finalPriceKrw,
          error:
            '유료 라이브 감정 주문은 결제 승인 완료 후 접수할 수 있습니다. Pro 월간 무료 크레딧을 사용하거나 결제를 완료해 주세요.',
        };
      }

      const orderRow = await db
        .prepare('SELECT * FROM authenticity_payment_orders WHERE order_id = ?')
        .get(cleanPaymentOrderId);
      if (!orderRow) {
        return {
          ok: false,
          status: 404,
          code: 'PAYMENT_ORDER_NOT_FOUND',
          error: '결제 주문 정보를 찾을 수 없습니다.',
        };
      }
      if (Number(orderRow.user_id) !== uid) {
        return {
          ok: false,
          status: 403,
          code: 'PAYMENT_ORDER_FORBIDDEN',
          error: '본인의 결제 주문만 감정 접수에 사용할 수 있습니다.',
        };
      }
      const isReusingPaidOrder =
        String(orderRow.status) === 'paid' && orderRow.submission_id == null;
      if (!isReusingPaidOrder) {
        // Never authorize or reopen an old pending checkout from a browser-supplied reference.
        return paymentConflict();
      }
      const reuseBillingConfig = getBillingProviderConfig();
      if (!isOrderAllowedInBillingMode(orderRow, reuseBillingConfig)) {
        return paymentModeMismatch();
      }
      if (Number(orderRow.garment_id) !== gid || orderRow.partner_id !== adapter.meta.id ||
          orderRow.turnaround_tier !== cleanTier || !parsePositiveInt(orderRow.amount_krw)) {
        return { ok: false, status: 400, code: 'PAYMENT_ORDER_MISMATCH',
          error: '결제 주문과 감정 요청이 일치하지 않아요.', errorEn: 'The payment does not match this check.' };
      }

      const resolvedProvider = String(orderRow.provider || cleanPaymentProvider);
      if (cleanPaymentKey && orderRow.payment_key && cleanPaymentKey !== String(orderRow.payment_key)) {
        return {
          ok: false,
          status: 400,
          code: 'PAYMENT_ORDER_MISMATCH',
          error: '결제 주문의 의류·기관·금액 정보가 현재 요청과 일치하지 않습니다.',
        };
      }
      if (!isGarmentEligibleForAuthenticityCheck(garment, preloadedImageSha256).eligible) {
        const refundPending = await runTx((tx) =>
          markPaidOrderRefundPending(tx || db, {
            orderId: cleanPaymentOrderId,
            provider: resolvedProvider,
            amountKrw: Number(orderRow.amount_krw),
            reason: 'ALREADY_AUTHENTIC',
            nowIso: new Date(nowMs).toISOString(),
          })
        );
        return {
          ok: false,
          status: 409,
          code: 'ALREADY_AUTHENTIC',
          error: '이미 정품 인증이 완료된 아이템입니다.',
          refundPending,
          paymentOrderId: cleanPaymentOrderId,
        };
      }
      const existingActive = await db
        .prepare(
          "SELECT id FROM authenticity_submissions WHERE garment_id = ? AND status IN ('submitted', 'in_review', 'additional_photos_needed') LIMIT 1"
        )
        .get(gid);
      if (existingActive) {
        return {
          ok: false,
          status: 409,
          code: 'SUBMISSION_IN_PROGRESS',
          error: '이미 정가품 감정이 진행 중인 아이템입니다.',
          paymentOrderId: cleanPaymentOrderId,
        };
      }
      verifiedPayment = {
        orderId: cleanPaymentOrderId,
        paymentKey: String(orderRow.payment_key || cleanPaymentKey),
        provider: resolvedProvider,
        providerPaymentId: String(
          orderRow.provider_payment_id || orderRow.payment_key || cleanPaymentKey
        ),
        amountKrw: Number(orderRow.amount_krw),
        discountKrw: Number(orderRow.discount_krw || 0),
        paidAt: orderRow.paid_at || nowIso,
        sandbox: resolvedProvider === 'sandbox',
        reused: true,
      };
    }
  }

  let txResult;
  try {
    const gOutcome = await withGarmentWrite(
      db,
      { user, userClosetAuth },
      gid,
      async (conn, freshGarment, freshCloset) => {
      if (isWishlistClosetKey(freshCloset)) {
        throw new RollbackOutcomeError({
          ok: false,
          status: 400,
          code: 'WISHLIST_NOT_VERIFIABLE',
          error: '실제로 보유한 옷장의 의류만 정가품 검사를 신청할 수 있습니다.',
        });
      }
      const preLockAngleKeys = getRequiredAnglesForCategory(garment.category, garment.subcategory)
        .map((a) => a.key)
        .join('|');
      const freshAngleKeys = getRequiredAnglesForCategory(
        freshGarment?.category,
        freshGarment?.subcategory
      )
        .map((a) => a.key)
        .join('|');
      if (freshAngleKeys !== preLockAngleKeys) {
        throw createGarmentMovedRetryError();
      }
      const lockedGarmentSnapshot = { ...freshGarment };
      const freshImageSha256 =
        lockedGarmentSnapshot.image_url === preloadedImageUrl
          ? preloadedImageSha256
          : await readUploadSha256(lockedGarmentSnapshot.image_url);
      const eligibility = isGarmentEligibleForAuthenticityCheck(
        lockedGarmentSnapshot,
        freshImageSha256
      );
      if (!eligibility.eligible) {
        throw new RollbackOutcomeError({
          ok: false,
          status: 409,
          code: 'ALREADY_AUTHENTIC',
          error: '이미 정품 인증이 완료된 아이템입니다.',
        });
      }
      const isRecheck = eligibility.isRecheck;

      const activeOrder = await conn
        .prepare(
          "SELECT id FROM authenticity_submissions WHERE garment_id = ? AND status IN ('submitted', 'in_review', 'additional_photos_needed') LIMIT 1"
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

      const openPaymentSql = isSandboxOrderAllowed(getBillingProviderConfig())
        ? OPEN_PAYMENT
        : `${OPEN_PAYMENT} AND provider <> 'sandbox'`;
      const otherPayment = await conn.prepare(`SELECT order_id FROM authenticity_payment_orders
        WHERE garment_id = ? AND ${openPaymentSql} AND order_id <> ? LIMIT 1`)
        .get(gid, verifiedPayment?.orderId || '');
      if (otherPayment) throw new RollbackOutcomeError(paymentConflict());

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
      const proCreditsRemaining = Math.max(
        0,
        allowance.totalAllowance + Number(sumRow?.net_delta || 0)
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

      const isReusedPaidOrder = Boolean(verifiedPayment?.reused);
      const effectivePricing = isReusedPaidOrder
        ? {
            ...pricing,
            basePriceKrw: verifiedPayment.amountKrw + verifiedPayment.discountKrw,
            perkApplied: verifiedPayment.discountKrw > 0 ? 'archivist_master_appraiser' : null,
            finalPriceKrw: verifiedPayment.amountKrw,
            discountKrw: verifiedPayment.discountKrw,
            paymentMethod: 'paid_order',
          }
        : pricing;

      // CRITICAL-2: Fail closed on unpaid billable live-partner orders unless PG payment was verified above
      if (adapter.meta.mode === 'live' && effectivePricing.paymentMethod === 'paid_order' && effectivePricing.finalPriceKrw > 0) {
        if (!verifiedPayment || (!isReusedPaidOrder && verifiedPayment.amountKrw !== effectivePricing.finalPriceKrw)) {
          throw new RollbackOutcomeError({
            ok: false,
            status: 402,
            code: 'PAYMENT_REQUIRED',
            finalPriceKrw: effectivePricing.finalPriceKrw,
            error:
              '유료 라이브 감정 주문은 결제 승인 완료 후 접수할 수 있습니다. Pro 월간 무료 크레딧을 사용하거나 결제를 완료해 주세요.',
          });
        }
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

      const recheckOfSubmissionId = isRecheck
        ? parsePositiveInt(lockedGarmentSnapshot.authenticity_submission_id)
        : null;
      const recheckSnapshotJson = isRecheck
        ? JSON.stringify(buildCertifiedSnapshot(lockedGarmentSnapshot, freshImageSha256))
        : null;

      const ins = await conn
        .prepare(
          `INSERT INTO authenticity_submissions (
            submission_uid, user_id, garment_id, closet_owner, partner_id, partner_mode,
            turnaround_tier, payment_method, payment_order_id, payment_key, payment_provider, payment_verified_at,
            charged_krw, discount_krw, period_ym, status, wait_started_at,
            captured_angles_json, possession_proof_ids_json,
            is_recheck, recheck_of_submission_id, recheck_snapshot_json,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          submissionUid,
          uid,
          gid,
          freshCloset,
          adapter.meta.id,
          adapter.meta.mode,
          cleanTier,
          effectivePricing.paymentMethod,
          verifiedPayment?.orderId || null,
          verifiedPayment?.paymentKey || null,
          verifiedPayment?.provider || null,
          verifiedPayment ? (verifiedPayment.paidAt || nowIso) : null,
          effectivePricing.finalPriceKrw,
          effectivePricing.discountKrw,
          periodYm,
          nowIso,
          JSON.stringify(angleSummary),
          JSON.stringify(consumedProofIds),
          isRecheck ? 1 : 0,
          recheckOfSubmissionId,
          recheckSnapshotJson,
          nowIso,
          nowIso
        );
      const submissionId = Number(ins?.lastInsertRowid || 0);

      if (verifiedPayment) {
        const attachBillingConfig = getBillingProviderConfig();
        const attachSandboxAllowed = isSandboxOrderAllowed(attachBillingConfig);
        const attachExpectedStoreId =
          attachBillingConfig.mode === 'live' && attachBillingConfig.portoneConfigured
            ? String(attachBillingConfig.portoneStoreId || '').trim()
            : null;
        if (attachBillingConfig.mode === 'live' ? !attachExpectedStoreId : !attachSandboxAllowed) {
          throw new RollbackOutcomeError(paymentModeMismatch());
        }
        const attachRes =
          attachBillingConfig.mode === 'live'
            ? await conn
                .prepare(
                  `UPDATE authenticity_payment_orders SET submission_id = ?
                   WHERE order_id = ? AND user_id = ? AND status = 'paid' AND submission_id IS NULL
                     AND garment_id = ? AND partner_id = ? AND turnaround_tier = ? AND amount_krw = ?
                     AND provider = 'portone' AND store_id = ?`
                )
                .run(
                  submissionId,
                  verifiedPayment.orderId,
                  uid,
                  gid,
                  adapter.meta.id,
                  cleanTier,
                  verifiedPayment.amountKrw,
                  attachExpectedStoreId
                )
            : await conn
                .prepare(
                  `UPDATE authenticity_payment_orders SET submission_id = ?
                   WHERE order_id = ? AND user_id = ? AND status = 'paid' AND submission_id IS NULL
                     AND garment_id = ? AND partner_id = ? AND turnaround_tier = ? AND amount_krw = ?
                     AND provider = 'sandbox'`
                )
                .run(
                  submissionId,
                  verifiedPayment.orderId,
                  uid,
                  gid,
                  adapter.meta.id,
                  cleanTier,
                  verifiedPayment.amountKrw
                );
        if (Number(attachRes?.changes ?? 0) === 0) {
          const curOrder = await conn
            .prepare('SELECT status, submission_id, provider, store_id FROM authenticity_payment_orders WHERE order_id = ?')
            .get(verifiedPayment.orderId);
          if (
            curOrder &&
            curOrder.status === 'paid' &&
            curOrder.submission_id == null &&
            !isOrderAllowedInBillingMode(curOrder, attachBillingConfig)
          ) {
            throw new RollbackOutcomeError(paymentModeMismatch());
          }
          throw new RollbackOutcomeError({
            ok: false,
            status: 409,
            code: 'PAYMENT_ORDER_ALREADY_USED',
            error: '이미 사용된 결제 주문입니다.',
          });
        }
      }

      if (effectivePricing.paymentMethod === 'pro_monthly_credit') {
        await conn
          .prepare(
            `INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at)
             VALUES (?, ?, -1, 'authenticity_submission', ?, ?)`
          )
          .run(uid, periodYm, submissionId, nowIso);
      }

      if (!isRecheck) {
        const baselineSha =
          lockedGarmentSnapshot.image_url === preloadedImageUrl
            ? preloadedImageSha256
            : freshImageSha256;
        const certifiedSnapshotJson = JSON.stringify(
          buildCertifiedSnapshot(lockedGarmentSnapshot, baselineSha)
        );

        const gUpd = await conn
          .prepare(
            `UPDATE garments
             SET authenticity_status = 'pending',
                 authenticity_partner = ?,
                 authenticity_submission_id = ?,
                 possession_verified = 1,
                 possession_verified_at = COALESCE(possession_verified_at, ?),
                 authenticity_certified_json = ?,
                 authenticity_edited_at = NULL
             WHERE id = ? AND closet_owner = ?`
          )
          .run(
            adapter.meta.id,
            submissionId,
            nowIso,
            certifiedSnapshotJson,
            gid,
            freshCloset
          );
        if (Number(gUpd?.changes ?? 0) === 0) {
          throw createGarmentMovedRetryError();
        }
      }

      return {
        ok: true,
        submissionId,
        isRecheck,
        lockedGarment: lockedGarmentSnapshot,
        pricing: effectivePricing,
        paymentOrderId: verifiedPayment?.orderId || null,
        paymentProvider: verifiedPayment?.provider || null,
        paymentAmountKrw: verifiedPayment?.amountKrw || 0,
        proCreditsRemaining:
          effectivePricing.paymentMethod === 'pro_monthly_credit'
            ? Math.max(0, proCreditsRemaining - 1)
            : proCreditsRemaining,
      };
    },
    {
      need: 'editor',
      beforeGarmentLock: async (conn) => {
        // Deterministic lock ordering (closet_members -> users -> garments) prevents deadlocks on PostgreSQL
        if (conn.dialect === 'postgres') {
          await conn.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(uid);
        }
      },
    }
    );
    if (!('value' in gOutcome)) {
      if (verifiedPayment) {
        const refundPending = await runTx((tx) =>
          markPaidOrderRefundPending(tx || db, {
            orderId: verifiedPayment.orderId,
            provider: verifiedPayment.provider,
            amountKrw: verifiedPayment.amountKrw,
            reason: 'GARMENT_NOT_FOUND',
            nowIso: new Date().toISOString(),
          })
        );
        return {
          ok: false,
          status: 404,
          code: 'GARMENT_NOT_FOUND',
          error: '의류를 찾을 수 없습니다.',
          refundPending,
          paymentOrderId: verifiedPayment.orderId,
        };
      }
      return { ok: false, status: 404, code: 'GARMENT_NOT_FOUND', error: '의류를 찾을 수 없습니다.' };
    }
    txResult = gOutcome.value;
  } catch (err) {
    if (isClosetAccessRevokedError(err)) {
      const payload = { ok: false, status: 403, code: err.code, error: err.message };
      return verifiedPayment ? { ...payload, paymentOrderId: verifiedPayment.orderId } : payload;
    }
    if (isGarmentWriteConflictError(err)) {
      const payload = { ok: false, status: 409, code: err.code, error: err.message };
      return verifiedPayment ? { ...payload, paymentOrderId: verifiedPayment.orderId } : payload;
    }
    if (err instanceof RollbackOutcomeError) {
      if (verifiedPayment && err.payload?.code === 'ALREADY_AUTHENTIC') {
        const refundPending = await runTx((tx) =>
          markPaidOrderRefundPending(tx || db, {
            orderId: verifiedPayment.orderId,
            provider: verifiedPayment.provider,
            amountKrw: verifiedPayment.amountKrw,
            reason: 'ALREADY_AUTHENTIC',
            nowIso: new Date().toISOString(),
          })
        );
        return {
          ...err.payload,
          refundPending,
          paymentOrderId: verifiedPayment.orderId,
        };
      }
      return verifiedPayment
        ? { ...err.payload, paymentOrderId: verifiedPayment.orderId }
        : err.payload;
    }
    if (/UNIQUE constraint failed|duplicate key value/i.test(String(err?.message || ''))) {
      const payload = {
        ok: false,
        status: 409,
        code: 'SUBMISSION_IN_PROGRESS',
        error: '이미 정가품 감정이 진행 중인 아이템입니다.',
      };
      return verifiedPayment ? { ...payload, paymentOrderId: verifiedPayment.orderId } : payload;
    }
    throw err;
  }

  // Dispatch to external partner adapter outside DB transaction
  const webhookCallbackUrl = callbackOrigin
    ? `${callbackOrigin}/api/authenticity/webhooks/${adapter.meta.id}`
    : '';
  /** @type {number | null} */
  let dispatchHttpStatus = null;
  let dispatchFetchCalled = false;
  const dispatchFetch = async (input, init) => {
    dispatchFetchCalled = true;
    const resp = await fetchImpl(input, init);
    dispatchHttpStatus = Number(resp?.status);
    return resp;
  };
  const dispatch = await adapter.submitOrder({
    submissionUid,
    garment: txResult.lockedGarment,
    turnaroundTier: cleanTier,
    angles: validatedFrames,
    callbackUrl: webhookCallbackUrl,
    fetchImpl: dispatchFetch,
  });

  if (!dispatch.ok) {
    const isHttp4xxRefusal =
      Number.isInteger(dispatchHttpStatus) &&
      dispatchHttpStatus >= 400 &&
      dispatchHttpStatus < 500;
    const isPreSendConfigFailure =
      !dispatchFetchCalled &&
      (dispatch.code === 'PARTNER_UNAVAILABLE' || dispatch.code === 'PARTNER_CONFIG_INVALID');
    const isDefiniteDispatchFailure = isHttp4xxRefusal || isPreSendConfigFailure;

    if (!isDefiniteDispatchFailure) {
      // Outcome unknown (timeout, network error, 5xx, or unusable 2xx): keep waiting state, credit, and paid order.
      const unconfirmedNote =
        '감정기관 접수 여부를 아직 확인하지 못했어요. 확인되기 전까지 대기 상태로 유지해요.';
      await db
        .prepare(
          "UPDATE authenticity_submissions SET verdict_notes = ?, updated_at = ? WHERE id = ? AND status = 'submitted'"
        )
        .run(unconfirmedNote, new Date().toISOString(), txResult.submissionId);
      const storedSubmission = await getUserAuthenticitySubmissionById(db, {
        userId: uid,
        submissionId: txResult.submissionId,
      });
      if (storedSubmission && storedSubmission.status !== 'submitted') {
        return buildSettledSubmissionAnswer(db, {
          user,
          userId: uid,
          storedSubmission,
          txResult,
          env,
          nowMs,
        });
      }
      return {
        ...dispatch,
        ok: false,
        error: unconfirmedNote,
        submission: storedSubmission,
        refundPending: false,
        paymentOrderId: txResult.paymentOrderId || null,
      };
    }

    // Transactional rollback of submission state + Pro credit refund + PG refund-pending ledger
    const rollbackMs = Date.now();
    const rollbackIso = new Date(rollbackMs).toISOString();
    const refundPeriodYm = getCurrentPeriodYm(rollbackMs);
    let cancelledByRollback = false;
    let savedRefundPending = false;
    await runTx(async (tx) => {
      cancelledByRollback = false;
      savedRefundPending = false;
      const conn = tx || db;
      const cancelRes = await conn
        .prepare(
          "UPDATE authenticity_submissions SET status = 'cancelled', verdict_notes = ?, updated_at = ? WHERE id = ? AND status = 'submitted'"
        )
        .run(dispatch.error || 'Partner dispatch failed', rollbackIso, txResult.submissionId);
      cancelledByRollback = Number(cancelRes?.changes ?? 0) > 0;
      if (cancelledByRollback) {
        if (!txResult.isRecheck) {
          await conn
            .prepare(
              "UPDATE garments SET authenticity_status = 'unverified', authenticity_submission_id = NULL WHERE id = ? AND authenticity_submission_id = ?"
            )
            .run(gid, txResult.submissionId);
        }
        if (txResult.pricing.paymentMethod === 'pro_monthly_credit') {
          await conn
            .prepare(
              `INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at)
               VALUES (?, ?, 1, 'partner_dispatch_refund', ?, ?)
               ON CONFLICT DO NOTHING`
            )
            .run(uid, refundPeriodYm, txResult.submissionId, rollbackIso);
        }
        if (txResult.paymentOrderId) {
          await markPaidOrderRefundPending(conn, {
            orderId: txResult.paymentOrderId,
            provider: txResult.paymentProvider || 'toss_portone',
            amountKrw: txResult.paymentAmountKrw,
            reason: dispatch.code || 'PARTNER_DISPATCH_FAILED',
            submissionId: txResult.submissionId,
            nowIso: rollbackIso,
          });
        }
      }
      if (txResult.paymentOrderId) {
        const savedOrder = await conn
          .prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ?')
          .get(txResult.paymentOrderId);
        savedRefundPending = String(savedOrder?.status || '') === 'refund_pending';
      }
    });
    if (!cancelledByRollback) {
      const storedSubmission = await getUserAuthenticitySubmissionById(db, {
        userId: uid,
        submissionId: txResult.submissionId,
      });
      if (storedSubmission && storedSubmission.status !== 'submitted') {
        return buildSettledSubmissionAnswer(db, {
          user,
          userId: uid,
          storedSubmission,
          txResult,
          env,
          nowMs,
        });
      }
    }
    return {
      ...dispatch,
      refundPending: savedRefundPending,
      paymentOrderId: txResult.paymentOrderId || null,
    };
  }

  const inReviewUpd = await db
    .prepare(
      "UPDATE authenticity_submissions SET partner_order_id = ?, status = 'in_review', updated_at = ? WHERE id = ? AND status = 'submitted'"
    )
    .run(dispatch.externalOrderId, new Date().toISOString(), txResult.submissionId);
  if (Number(inReviewUpd?.changes ?? 0) === 0) {
    // A webhook already moved this submission past 'submitted'; keep its status and backfill partner_order_id only.
    await db
      .prepare(
        'UPDATE authenticity_submissions SET partner_order_id = COALESCE(partner_order_id, ?) WHERE id = ?'
      )
      .run(dispatch.externalOrderId, txResult.submissionId);
  }

  const created = await getUserAuthenticitySubmissionById(db, {
    userId: uid,
    submissionId: txResult.submissionId,
  });

  if (created && !['submitted', 'in_review'].includes(created.status)) {
    // A webhook settled the check before the partner's own answer came back: report the saved outcome.
    return buildSettledSubmissionAnswer(db, {
      user,
      userId: uid,
      storedSubmission: created,
      txResult,
      env,
      nowMs,
    });
  }

  return {
    ok: true,
    status: 201,
    submission: created,
    pricing: txResult.pricing,
    proCreditsRemaining: txResult.proCreditsRemaining,
  };
}

/** @returns {Promise<Array<{ number: string, status: string, since: string | null, over48Hours: boolean, verdict?: string }>>} */
export async function listAuthenticityReview(db, nowMs = Date.now()) {
  await ensureLazy(db);
  const billingConfig = getBillingProviderConfig();
  const configuredLiveStoreId =
    billingConfig.mode === 'live' && billingConfig.portoneConfigured
      ? String(billingConfig.portoneStoreId || '').trim()
      : '';
  const orphanedPaidSql = `(
    o.status = 'paid' AND o.submission_id IS NULL
    AND NOT (o.account_erased_at IS NOT NULL AND o.user_id = ${ERASED_ACCOUNT_USER_ID} AND o.check_finished_at IS NOT NULL)
    AND (
      g.id IS NULL
      OR u.id IS NULL
      OR COALESCE(u.role, '') = 'site_demo'
      OR COALESCE(g.closet_owner, '') = ''
      OR COALESCE(g.closet_owner, '') = 'sample'
      OR (
        COALESCE(g.closet_owner, '') != COALESCE(u.default_closet, '')
        AND NOT (
          g.closet_owner IN ('husband', 'wife')
          AND (COALESCE(u.role, '') = 'admin' OR COALESCE(u.default_closet, '') IN ('husband', 'wife'))
        )
        AND NOT EXISTS (
          SELECT 1 FROM closets c
          JOIN closet_members cm ON cm.closet_id = c.id
          WHERE c.closet_key = g.closet_owner
            AND cm.user_id = o.user_id
            AND c.closet_type != 'wishlist'
        )
      )
    )
  )`;
  const mismatchedRealPaidSql =
    billingConfig.mode === 'live' && configuredLiveStoreId
      ? `(
          o.status = 'paid' AND o.submission_id IS NULL
          AND NOT (o.account_erased_at IS NOT NULL AND o.user_id = ${ERASED_ACCOUNT_USER_ID})
          AND LOWER(COALESCE(o.provider, '')) IN ('portone', 'toss_portone')
          AND NOT (LOWER(COALESCE(o.provider, '')) = 'portone' AND COALESCE(o.store_id, '') = ?)
        )`
      : `(
          o.status = 'paid' AND o.submission_id IS NULL
          AND NOT (o.account_erased_at IS NOT NULL AND o.user_id = ${ERASED_ACCOUNT_USER_ID})
          AND LOWER(COALESCE(o.provider, '')) IN ('portone', 'toss_portone')
        )`;
  const reviewCutoffIso = new Date(nowMs - REVIEW_WAIT_MS).toISOString();
  const reviewParams =
    billingConfig.mode === 'live' && configuredLiveStoreId
      ? [configuredLiveStoreId, reviewCutoffIso, configuredLiveStoreId]
      : [reviewCutoffIso];
  const rows = await db.prepare(`
    SELECT o.order_id AS number, o.status, e.processed_at AS since, NULL AS verdict
    FROM authenticity_payment_orders o
    LEFT JOIN payment_events e ON e.event_id = 'auth_refund_pending:' || o.order_id
    WHERE o.status = 'refund_pending'
    UNION ALL
    SELECT submission_uid, 'needs_person', COALESCE(wait_started_at, updated_at, created_at), NULL
    FROM authenticity_submissions WHERE status IN ('submitted', 'in_review')
    UNION ALL
    SELECT late_submission_uid, 'late_verdict', processed_at, verdict
    FROM authenticity_webhook_events WHERE late_submission_uid IS NOT NULL
    UNION ALL
    SELECT o.order_id, 'payment_review',
      CASE WHEN ${orphanedPaidSql} OR ${mismatchedRealPaidSql} THEN o.paid_at ELSE o.created_at END,
      NULL
    FROM authenticity_payment_orders o
    LEFT JOIN garments g ON g.id = o.garment_id
    LEFT JOIN users u ON u.id = o.user_id
    WHERE o.status = 'pending'
      OR (o.status = 'confirming' AND (o.provider = 'toss_portone' OR o.created_at <= ?))
      OR ((o.submission_id IS NULL AND o.status IN ('pending', 'confirming', 'paid')) AND o.garment_id > 0 AND o.garment_id IN (
        SELECT garment_id FROM authenticity_payment_orders WHERE ${OPEN_PAYMENT}
        GROUP BY garment_id HAVING COUNT(*) > 1
      ))
      OR ${orphanedPaidSql}
      OR ${mismatchedRealPaidSql}`).all(...reviewParams);
  const baseResults = rows.flatMap((row) => {
    const ms = parseOrderCreatedMs(row.since);
    if (row.status === 'needs_person' && !(nowMs - ms >= REVIEW_WAIT_MS)) return [];
    return [{
      number: row.number, status: row.status, since: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
      over48Hours: nowMs - ms > REVIEW_WAIT_MS, ...(row.verdict ? { verdict: row.verdict } : {}),
    }];
  });
  const seenNumbers = new Set(baseResults.map((item) => item.number));
  const paidCutoffMs = nowMs - UNUSABLE_PAID_SWEEP_MIN_AGE_MS;
  const paidCutoffIso = new Date(paidCutoffMs).toISOString();
  const candidatePaidRows = await db
    .prepare(
      `SELECT o.order_id, o.garment_id, o.paid_at, o.created_at
       FROM authenticity_payment_orders o
       JOIN garments g ON g.id = o.garment_id
       WHERE o.status = 'paid'
         AND o.submission_id IS NULL
         AND o.account_erased_at IS NULL
         AND ${EFFECTIVE_PAID_AT_SQL} <= ?
         AND LOWER(TRIM(COALESCE(g.authenticity_status, ''))) = 'authentic'
         AND NOT EXISTS (
           SELECT 1 FROM authenticity_submissions s
           WHERE s.garment_id = o.garment_id
             AND s.status IN ('submitted', 'in_review', 'additional_photos_needed')
         )
       ORDER BY ${EFFECTIVE_PAID_AT_SQL} ASC, o.order_id ASC`
    )
    .all(paidCutoffIso);
  for (const row of candidatePaidRows || []) {
    if (seenNumbers.has(row.order_id)) continue;
    const paidMs = parseOrderCreatedMs(resolveEffectivePaidAt(row));
    if (!Number.isFinite(paidMs) || paidMs > paidCutoffMs) continue;
    const gid = parsePositiveInt(row.garment_id);
    if (!gid) continue;
    const garment = await db.prepare('SELECT * FROM garments WHERE id = ?').get(gid);
    if (!garment) continue;
    if ((await checkGarmentEligibleLazy(garment)).eligible) continue;
    // Re-check that the order is still unattached paid with no open submission before emitting payment_review.
    const stillUnattached = await db
      .prepare(
        `SELECT o.order_id, o.paid_at, o.created_at
         FROM authenticity_payment_orders o
         WHERE o.order_id = ?
           AND o.status = 'paid'
           AND o.submission_id IS NULL
           AND o.account_erased_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM authenticity_submissions s
             WHERE s.garment_id = o.garment_id
               AND s.status IN ('submitted', 'in_review', 'additional_photos_needed')
           )`
      )
      .get(row.order_id);
    if (!stillUnattached) continue;
    const confirmedPaidMs = parseOrderCreatedMs(resolveEffectivePaidAt(stillUnattached));
    if (!Number.isFinite(confirmedPaidMs) || confirmedPaidMs > paidCutoffMs) continue;
    seenNumbers.add(row.order_id);
    baseResults.push({
      number: row.order_id,
      status: 'payment_review',
      since: new Date(confirmedPaidMs).toISOString(),
      over48Hours: nowMs - confirmedPaidMs > REVIEW_WAIT_MS,
    });
  }
  return baseResults.sort((a, b) => (a.since || '').localeCompare(b.since || ''));
}

export async function stopWaitingForAuthenticity(db, { userId, submissionId, nowMs = Date.now() }) {
  const uid = parsePositiveInt(userId);
  if (!uid) return { ok: false, status: 403, code: 'SUBMISSION_FORBIDDEN' };
  const outcome = await applyAuthenticityVerdict(db, {
    submissionId, verdict: 'cancelled', stopUserId: uid, nowMs,
  });
  if (!outcome.ok) return outcome;
  return { ok: true, status: 200, submission: outcome.submission };
}

/**
 * Apply partner status/verdict (`authentic` | `counterfeit` | `inconclusive` |
 * `cancelled` | `additional_photos_needed`) transactionally:
 *  - `additional_photos_needed`: keeps submission open with requested angles so user can submit live follow-up shots.
 *  - Terminal verdicts: updates submission, refunds Pro credit on inconclusive/cancelled,
 *    updates garment status, promotes Diablo II rarity frame, and awards garment-idempotent Atelier XP.
 *
 * @param {any} db
 * @param {{
 *   submissionId?: number | null;
 *   stopUserId?: number | null;
 *   memberUserId?: number | null;
 *   partnerId?: string | null;
 *   externalOrderId?: string | null;
 *   externalReferenceId?: string | null;
 *   verdict: string;
 *   confidence?: number | string | null;
 *   notes?: string;
 *   certificateCode?: string | null;
 *   requestedAngles?: string[];
 *   webhookEvent?: {
 *     eventKey: string;
 *     partnerId: string;
 *     externalOrderId: string;
 *     verdict?: string;
 *   } | null;
 *   recordLateVerdict?: boolean;
 *   nowMs?: number;
 * }} params
 */
export async function applyAuthenticityVerdict(
  db,
  {
    submissionId = null,
    partnerId = null,
    externalOrderId = null,
    externalReferenceId = null,
    verdict,
    confidence = null,
    notes = '',
    certificateCode = null,
    requestedAngles = [],
    webhookEvent = null,
    stopUserId = null,
    memberUserId = null,
    recordLateVerdict = false,
    nowMs = Date.now(),
  }
) {
  await ensureLazy(db);
  const cleanVerdict = String(verdict || '').trim().toLowerCase();
  if (!ALLOWED_FINAL_VERDICTS.has(cleanVerdict)) {
    return { ok: false, status: 400, code: 'INVALID_VERDICT', error: '지원하지 않는 감정 결과입니다.' };
  }

  const nowIso = new Date(nowMs).toISOString();
  const score = typeof confidence === 'string' && confidence.trim() ? Number(confidence) : confidence;
  const safeConfidence = typeof score === 'number' && score >= 0 && score <= 100 ? Math.round(score) : null;
  const safeNotes = String(notes || '').trim().slice(0, 500) || null;
  const cleanRequestedAngles = Array.isArray(requestedAngles)
    ? requestedAngles
        .map((a) => String(a || '').trim().slice(0, 64))
        .filter(Boolean)
        .slice(0, 6)
    : [];

  const runTx =
    typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  const cleanExternalOrderId = externalOrderId ? String(externalOrderId).trim() : '';
  const txOutcome = await runTx(async (tx) => {
    const conn = tx || db;
    const forUpdateSql = conn.dialect === 'postgres' ? ' FOR UPDATE' : '';
    let row = null;
    if (submissionId != null) {
      const sid = parsePositiveInt(submissionId);
      if (!sid) {
        return { ok: false, status: 400, code: 'INVALID_SUBMISSION_ID', error: '유효하지 않은 감정 신청 ID입니다.' };
      }
      row = await conn
        .prepare(`SELECT * FROM authenticity_submissions WHERE id = ?${forUpdateSql}`)
        .get(sid);
    } else if (partnerId && (cleanExternalOrderId || externalReferenceId)) {
      const byOrder = cleanExternalOrderId
        ? await conn
            .prepare(
              `SELECT * FROM authenticity_submissions WHERE partner_id = ? AND partner_order_id = ?${forUpdateSql}`
            )
            .get(String(partnerId), cleanExternalOrderId)
        : null;
      const byRef = externalReferenceId
        ? await conn
            .prepare(
              `SELECT * FROM authenticity_submissions WHERE partner_id = ? AND submission_uid = ?${forUpdateSql}`
            )
            .get(String(partnerId), String(externalReferenceId))
        : null;
      if (cleanExternalOrderId && externalReferenceId) {
        const orderDiffersFromRef = Boolean(byOrder && byRef && Number(byOrder.id) !== Number(byRef.id));
        const orderRefMismatch = Boolean(byOrder && String(byOrder.submission_uid) !== String(externalReferenceId));
        const refOrderMismatch = Boolean(
          byRef && byRef.partner_order_id && String(byRef.partner_order_id) !== cleanExternalOrderId
        );
        if (orderDiffersFromRef || orderRefMismatch || refOrderMismatch) {
          console.warn('[authenticityWebhook] Rejected webhook due to mismatched identifiers', {
            partnerId: String(partnerId),
          });
          return {
            ok: false,
            status: 409,
            code: 'WEBHOOK_IDENTIFIER_MISMATCH',
            error: '웹훅의 주문 번호와 참조 번호가 서로 다른 감정 건을 가리킵니다.',
          };
        }
      }
      row = byOrder || byRef || null;
    }

    if (!row || (stopUserId != null && Number(row.user_id) !== stopUserId)) {
      return { ok: false, status: 404, code: 'SUBMISSION_NOT_FOUND', error: '감정 신청 내역을 찾을 수 없습니다.' };
    }
    if (stopUserId != null && row.status !== 'cancelled' && !needsPerson(row, nowMs)) {
      return { ok: false, status: 409, code: 'CHECK_NOT_WAITING',
        error: '지금은 대기를 끝낼 수 없어요.', errorEn: 'You cannot stop waiting for this check now.' };
    }
    const alreadyFinal = async (saved) => {
      const lateKey =
        webhookEvent?.eventKey ||
        (recordLateVerdict ? `${saved.partner_id}:poll:${saved.submission_uid}:${cleanVerdict}` : '');
      if (saved?.status === 'cancelled' && lateKey) {
        const existingLate = await conn
          .prepare(
            `SELECT event_key FROM authenticity_webhook_events
             WHERE late_submission_uid = ? AND verdict = ?
             LIMIT 1`
          )
          .get(saved.submission_uid, cleanVerdict);
        if (!existingLate) {
          await conn
            .prepare(
              `INSERT INTO authenticity_webhook_events
                 (event_key, partner_id, external_order_id, verdict, processed_at, late_submission_uid)
               VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(event_key) DO NOTHING`
            )
            .run(
              lateKey,
              webhookEvent?.partnerId || saved.partner_id,
              webhookEvent?.externalOrderId || cleanExternalOrderId || saved.partner_order_id || saved.submission_uid,
              cleanVerdict,
              nowIso,
              saved.submission_uid
            );
        }
      }
      return { ok: true, alreadyFinalized: true, row: saved };
    };
    if (!['submitted', 'in_review', 'additional_photos_needed'].includes(String(row.status))) {
      return alreadyFinal(row);
    }

    const orderIdGuardSql = stopUserId != null
      ? " AND status IN ('submitted', 'in_review') AND user_id = ? AND COALESCE(wait_started_at, updated_at, created_at) = ?"
      : cleanExternalOrderId ? ' AND (partner_order_id IS NULL OR partner_order_id = ?)' : '';
    const orderIdGuardParams = stopUserId != null
      ? [stopUserId, row.wait_started_at || row.updated_at || row.created_at]
      : cleanExternalOrderId ? [cleanExternalOrderId] : [];
    const handleZeroChanges = async () => {
      const fresh = await conn.prepare('SELECT * FROM authenticity_submissions WHERE id = ?').get(row.id);
      if (
        cleanExternalOrderId &&
        fresh?.partner_order_id &&
        String(fresh.partner_order_id) !== cleanExternalOrderId
      ) {
        console.warn('[authenticityWebhook] Rejected webhook due to mismatched identifiers', {
          partnerId: String(partnerId || row.partner_id),
        });
        return {
          ok: false,
          status: 409,
          code: 'WEBHOOK_IDENTIFIER_MISMATCH',
          error: '웹훅의 주문 번호와 참조 번호가 서로 다른 감정 건을 가리킵니다.',
        };
      }
      if (stopUserId != null && fresh?.status !== 'cancelled') {
        return { ok: false, status: 409, code: 'CHECK_NOT_WAITING' };
      }
      return alreadyFinal(fresh);
    };

    const isRecheck = Number(row.is_recheck || 0) === 1;

    if (cleanVerdict === 'additional_photos_needed') {
      const addUpd = await conn
        .prepare(
          `UPDATE authenticity_submissions
           SET status = 'additional_photos_needed',
               partner_order_id = COALESCE(partner_order_id, ?),
               verdict_notes = ?,
               additional_angles_requested_json = ?,
               updated_at = ?
           WHERE id = ? AND status IN ('submitted', 'in_review', 'additional_photos_needed')${orderIdGuardSql}`
        )
        .run(
          cleanExternalOrderId || null,
          safeNotes || '추가 클로즈업 라이브 촬영 사진이 요청되었습니다.',
          JSON.stringify(cleanRequestedAngles),
          nowIso,
          row.id,
          ...orderIdGuardParams
        );
      if (Number(addUpd?.changes ?? 0) === 0) {
        return handleZeroChanges();
      }

      if (!isRecheck) {
        await conn
          .prepare(
            `UPDATE garments
             SET authenticity_status = 'action_required',
                 authenticity_partner = ?,
                 authenticity_submission_id = ?
             WHERE id = ?`
          )
          .run(row.partner_id, Number(row.id), Number(row.garment_id));
      }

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

      const updated = await conn.prepare('SELECT * FROM authenticity_submissions WHERE id = ?').get(row.id);
      return { ok: true, alreadyFinalized: false, row: updated };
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
             partner_order_id = COALESCE(partner_order_id, ?),
             verdict_confidence = ?,
             verdict_notes = ?,
             certificate_code = ?,
             certificate_sha256 = ?,
             additional_angles_requested_json = '[]',
             completed_at = ?,
             updated_at = ?
         WHERE id = ? AND status IN ('submitted', 'in_review', 'additional_photos_needed')${orderIdGuardSql}`
      )
      .run(
        cleanVerdict,
        cleanExternalOrderId || null,
        safeConfidence,
        safeNotes,
        finalCertCode,
        finalCertHash,
        nowIso,
        nowIso,
        row.id,
        ...orderIdGuardParams
      );

    if (Number(upd?.changes ?? 0) === 0) {
      return handleZeroChanges();
    }

    // Refund Pro credit into the month it is given back so a cross-month refund is not lost
    if (
      (cleanVerdict === 'inconclusive' || cleanVerdict === 'cancelled') &&
      row.payment_method === 'pro_monthly_credit'
    ) {
      const refundPeriodYm = getCurrentPeriodYm(nowMs);
      await conn
        .prepare(
          `INSERT INTO authenticity_credit_ledger (user_id, period_ym, delta, reason, submission_id, created_at)
           VALUES (?, ?, 1, 'verdict_inconclusive_refund', ?, ?)
           ON CONFLICT DO NOTHING`
        )
        .run(Number(row.user_id), refundPeriodYm, Number(row.id), nowIso);
    }

    if (
      (cleanVerdict === 'inconclusive' || cleanVerdict === 'cancelled') &&
      row.payment_method === 'paid_order' &&
      row.payment_order_id
    ) {
      await markPaidOrderRefundPending(conn, {
        orderId: String(row.payment_order_id),
        provider: row.payment_provider || 'toss_portone',
        amountKrw: Number(row.charged_krw || 0),
        reason: `verdict_${cleanVerdict}`,
        submissionId: Number(row.id),
        nowIso,
      });
    }

    if (cleanVerdict === 'cancelled') {
      if (!isRecheck) {
        await conn.prepare(`UPDATE garments SET authenticity_status = 'unverified',
          authenticity_partner = NULL, authenticity_submission_id = NULL
          WHERE id = ? AND authenticity_submission_id = ?`).run(Number(row.garment_id), Number(row.id));
      }
    } else if (isRecheck && cleanVerdict === 'inconclusive') {
      // Preserve the existing authentic status, certificate baseline, and edited state on inconclusive rechecks.
    } else if (isRecheck && cleanVerdict === 'authentic') {
      const curGarment = await conn
        .prepare(
          'SELECT image_url, brand, price, authenticity_certified_json, authenticity_edited_at FROM garments WHERE id = ?'
        )
        .get(Number(row.garment_id));
      const currSha = curGarment ? await readUploadSha256(curGarment.image_url) : null;
      const recheckBaseline = parseCertifiedSnapshot(row.recheck_snapshot_json);
      let nextCertifiedJson = null;
      if (recheckBaseline) {
        nextCertifiedJson = String(row.recheck_snapshot_json);
      } else if (
        curGarment?.authenticity_certified_json &&
        String(curGarment.authenticity_certified_json).trim()
      ) {
        nextCertifiedJson = String(curGarment.authenticity_certified_json);
      } else if (curGarment) {
        nextCertifiedJson = JSON.stringify(buildCertifiedSnapshot(curGarment, currSha));
      }
      const nextBaseline = parseCertifiedSnapshot(nextCertifiedJson);
      const editedAgain = Boolean(
        curGarment && nextBaseline && !areCertifiedValuesEqual(nextBaseline, curGarment, currSha)
      );
      let nextEditedAt = null;
      if (editedAgain && curGarment?.authenticity_edited_at) {
        const editedMs = parseOrderCreatedMs(curGarment.authenticity_edited_at);
        const submittedMs = parseOrderCreatedMs(row.created_at);
        if (Number.isFinite(editedMs) && Number.isFinite(submittedMs) && editedMs >= submittedMs) {
          nextEditedAt = String(curGarment.authenticity_edited_at).trim();
        }
      }
      await conn
        .prepare(
          `UPDATE garments
           SET authenticity_status = 'authentic',
               authenticity_partner = ?,
               authenticity_submission_id = ?,
               authenticity_verified_at = ?,
               authenticity_certified_json = ?,
               authenticity_edited_at = ?
           WHERE id = ?`
        )
        .run(
          row.partner_id,
          Number(row.id),
          nowIso,
          nextCertifiedJson,
          nextEditedAt,
          Number(row.garment_id)
        );
    } else {
      let fallbackCertifiedJson = null;
      if (cleanVerdict === 'authentic') {
        const curGarment = await conn
          .prepare(
            'SELECT image_url, brand, price, authenticity_certified_json FROM garments WHERE id = ?'
          )
          .get(Number(row.garment_id));
        if (
          curGarment &&
          (!curGarment.authenticity_certified_json ||
            !String(curGarment.authenticity_certified_json).trim())
        ) {
          const fallbackSha = await readUploadSha256(curGarment.image_url);
          fallbackCertifiedJson = JSON.stringify(buildCertifiedSnapshot(curGarment, fallbackSha));
        }
      }
      await conn
        .prepare(
          `UPDATE garments
           SET authenticity_status = ?,
               authenticity_partner = ?,
               authenticity_submission_id = ?,
               authenticity_verified_at = CASE WHEN ? = 'authentic' THEN ? ELSE authenticity_verified_at END,
               authenticity_certified_json = CASE
                 WHEN ? = 'authentic'
                   AND (authenticity_certified_json IS NULL OR TRIM(authenticity_certified_json) = '')
                 THEN ?
                 ELSE authenticity_certified_json
               END
           WHERE id = ?`
        )
        .run(
          cleanVerdict,
          row.partner_id,
          Number(row.id),
          cleanVerdict,
          nowIso,
          cleanVerdict,
          fallbackCertifiedJson,
          Number(row.garment_id)
        );
    }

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
  if (txOutcome.row?.payment_order_id) {
    const order = await db.prepare('SELECT status FROM authenticity_payment_orders WHERE order_id = ? AND submission_id = ? AND user_id = ?')
      .get(txOutcome.row.payment_order_id, txOutcome.row.id, txOutcome.row.user_id);
    txOutcome.row.payment_status = order?.status || null;
  }
  const isWebhookResponse = Boolean(webhookEvent);
  const buildVerdictResponseFields = async (baseRow) => {
    if (isWebhookResponse) {
      return {
        submission: formatBaseSubmissionRow(baseRow),
        memberEditFields: {},
      };
    }
    // Always re-read through MEMBER_SUBMISSION so closet membership/ownership is enforced.
    const viewerId = parsePositiveInt(memberUserId ?? stopUserId ?? baseRow?.user_id);
    const memberSub = viewerId
      ? await getUserAuthenticitySubmissionById(db, {
          userId: viewerId,
          submissionId: Number(baseRow.id),
        })
      : null;
    const submission = memberSub || formatSubmissionRow(baseRow);
    const edited = Boolean(submission?.garmentEdited);
    const editedAt = edited ? (submission?.garmentEditedAt ?? null) : null;
    return {
      submission,
      memberEditFields: {
        authenticityEdited: edited,
        authenticityEditedAt: editedAt,
      },
    };
  };

  if (txOutcome.alreadyFinalized) {
    const { submission: finalSub, memberEditFields } = await buildVerdictResponseFields(txOutcome.row);
    return {
      ok: true,
      alreadyFinalized: true,
      submission: finalSub,
      ...memberEditFields,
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

  const { submission: finalSub, memberEditFields } = await buildVerdictResponseFields(row);
  return {
    ok: true,
    submission: finalSub,
    promotedRarity,
    xpAward,
    ...memberEditFields,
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
 * Delegates partner-specific verdict & requested-angle normalization to the partner adapter.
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

  const adapter = getAuthenticityPartnerAdapter(cleanPartnerId, env);
  const normalized =
    adapter && typeof adapter.normalizeWebhookPayload === 'function'
      ? adapter.normalizeWebhookPayload(body)
      : {
          externalOrderId: String(body.order_id || body.external_order_id || '').trim(),
          verdict: String(body.verdict || body.status || '').trim().toLowerCase(),
          confidence: body.confidence ?? null,
          notes: body.notes || body.summary || '',
          certificateCode: body.certificate_code || null,
          requestedAngles: Array.isArray(body.requested_angles) ? body.requested_angles : [],
          eventId: String(
            body.event_id ||
              `${cleanPartnerId}:${String(body.order_id || body.external_order_id || '').trim()}:${String(body.verdict || body.status || '').trim().toLowerCase()}`
          ).slice(0, 128),
        };

  const externalReferenceId = String(body.external_reference_id || '').trim();
  const { externalOrderId, verdict } = normalized;
  if ((!externalOrderId && !externalReferenceId) || !ALLOWED_FINAL_VERDICTS.has(verdict)) {
    return { ok: false, status: 400, code: 'INVALID_WEBHOOK_PAYLOAD', error: 'Missing order_id or valid verdict.' };
  }

  const resolvedEventId = externalOrderId
    ? normalized.eventId
    : String(body.event_id || `${cleanPartnerId}:${externalReferenceId}:${verdict}`).slice(0, 128);
  const eventKey = `${cleanPartnerId}:${resolvedEventId}`;
  const existingEvent = await db
    .prepare('SELECT event_key FROM authenticity_webhook_events WHERE event_key = ?')
    .get(eventKey);
  if (existingEvent) {
    return { ok: true, idempotentReplay: true };
  }

  return applyAuthenticityVerdict(db, {
    partnerId: cleanPartnerId,
    externalOrderId: externalOrderId || null,
    externalReferenceId: externalReferenceId || null,
    verdict,
    confidence: normalized.confidence ?? null,
    notes: normalized.notes || '',
    certificateCode: normalized.certificateCode || null,
    requestedAngles: normalized.requestedAngles || [],
    webhookEvent: {
      eventKey,
      partnerId: cleanPartnerId,
      externalOrderId: externalOrderId || externalReferenceId,
      verdict,
    },
    nowMs,
  });
}

/**
 * Live partner order status polling fallback (useful if a webhook is delayed or missed).
 */
export async function syncAuthenticitySubmissionStatus(
  db,
  { userId, submissionId, fetchImpl = globalThis.fetch, env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const submission = await getUserAuthenticitySubmissionById(db, { userId, submissionId });
  if (!submission) {
    return { ok: false, status: 404, code: 'SUBMISSION_NOT_FOUND', error: '감정 신청 내역을 찾을 수 없습니다.' };
  }
  const unchangedResult = (current) => ({
    ok: true,
    unchanged: true,
    submission: current,
    authenticityEdited: Boolean(current?.garmentEdited),
    authenticityEditedAt: current?.garmentEdited ? (current.garmentEditedAt ?? null) : null,
  });
  if (!['submitted', 'in_review', 'additional_photos_needed', 'cancelled'].includes(String(submission.status))) {
    return unchangedResult(submission);
  }
  if (!submission.partnerOrderId) {
    return unchangedResult(submission);
  }

  const adapter = getAuthenticityPartnerAdapter(submission.partnerId, env);
  if (!adapter || typeof adapter.fetchOrderStatus !== 'function') {
    return unchangedResult(submission);
  }

  /**
   * @type {{
   *   ok: boolean;
   *   mode?: string;
   *   unchanged?: boolean;
   *   status?: number;
   *   code?: string;
   *   error?: string;
   *   verdict?: string;
   *   confidence?: number | string | null;
   *   notes?: string;
   *   certificateCode?: string | null;
   *   requestedAngles?: string[];
   * }}
   */
  const poll = await adapter.fetchOrderStatus({
    externalOrderId: submission.partnerOrderId,
    fetchImpl,
  });
  if (!poll.ok) return poll;

  if (
    poll.unchanged ||
    !poll.verdict ||
    poll.verdict === 'in_review' ||
    poll.verdict === 'submitted' ||
    poll.verdict === submission.status
  ) {
    return unchangedResult(submission);
  }

  if (!ALLOWED_FINAL_VERDICTS.has(poll.verdict)) {
    return unchangedResult(submission);
  }

  const applied = await applyAuthenticityVerdict(db, {
    submissionId: submission.id,
    memberUserId: userId,
    verdict: poll.verdict,
    confidence: poll.confidence ?? null,
    notes: poll.notes || '',
    certificateCode: poll.certificateCode || null,
    requestedAngles: poll.requestedAngles || [],
    recordLateVerdict: true,
    nowMs,
  });
  if (!applied.ok) return applied;
  if (applied.alreadyFinalized) {
    return unchangedResult(applied.submission || submission);
  }
  return { ...applied, unchanged: false };
}

/**
 * Submit fresh live-camera supplemental photos when a partner requests
 * `additional_photos_needed`. Enforces strict `authenticity_check` live proof tokens
 * (zero gallery uploads).
 *
 * @param {any} db
 * @param {{
 *   user: any;
 *   userClosetAuth?: any;
 *   submissionId: number;
 *   capturedAngles?: Array<{ angleKey?: string; labelKo?: string; imageDataUrl: string; possessionProofToken?: string; captureProofToken?: string }>;
 *   fetchImpl?: typeof globalThis.fetch;
 *   env?: Record<string, string | undefined>;
 *   nowMs?: number;
 * }} params
 */
export async function submitAdditionalAuthenticityPhotos(
  db,
  { user, userClosetAuth = null, submissionId, capturedAngles = [], fetchImpl = globalThis.fetch, env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const uid = parsePositiveInt(user?.id);
  const sid = parsePositiveInt(submissionId);
  if (!uid || !sid) {
    return { ok: false, status: 400, code: 'INVALID_SUBMISSION_ID', error: '유효하지 않은 감정 신청 ID입니다.' };
  }

  const existingRow = await db
    .prepare('SELECT * FROM authenticity_submissions WHERE id = ? AND user_id = ?')
    .get(sid, uid);
  if (!existingRow) {
    return { ok: false, status: 404, code: 'SUBMISSION_NOT_FOUND', error: '감정 신청 내역을 찾을 수 없습니다.' };
  }
  if (String(existingRow.status) !== 'additional_photos_needed') {
    return {
      ok: false,
      status: 409,
      code: 'ADDITIONAL_PHOTOS_NOT_REQUESTED',
      error: '현재 추가 사진 요청 상태가 아닙니다.',
    };
  }
  if (!Array.isArray(capturedAngles) || capturedAngles.length === 0 || capturedAngles.length > 6) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_ADDITIONAL_ANGLES',
      error: '추가 라이브 촬영 사진을 1장 이상 6장 이하로 제출해 주세요.',
    };
  }

  const isRecheck = Number(existingRow.is_recheck || 0) === 1;
  const gid = Number(existingRow.garment_id);
  const validatedFrames = [];
  const seenChallengeIds = new Set();

  for (let i = 0; i < capturedAngles.length; i += 1) {
    const submitted = capturedAngles[i];
    const angleKey = String(submitted?.angleKey || `followup_${i + 1}`)
      .trim()
      .slice(0, 64);
    const labelKo = String(submitted?.labelKo || angleKey).trim().slice(0, 80);
    const decoded = decodeImageDataUrl(submitted?.imageDataUrl);
    if (!decoded) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_LIVE_IMAGE',
        error: `'${labelKo}' 이미지 형식이 올바르지 않습니다.`,
      };
    }
    const proofToken = String(submitted?.possessionProofToken || submitted?.captureProofToken || '').trim();
    if (!proofToken) {
      return {
        ok: false,
        status: 403,
        code: 'LIVE_POSSESSION_PROOF_REQUIRED',
        error: '추가 사진 역시 갤러리 업로드가 불가하며 라이브 카메라 인증 토큰이 필요합니다.',
      };
    }
    const claims = verifyPossessionProofToken(proofToken, env, nowMs);
    if (!claims) {
      return {
        ok: false,
        status: 422,
        code: 'POSSESSION_PROOF_INVALID',
        error: '추가 촬영 인증 토큰이 유효하지 않거나 만료되었습니다.',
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
    if (claims.purpose !== 'authenticity_check' || Number(claims.garmentId) !== gid) {
      return {
        ok: false,
        status: 422,
        code: 'POSSESSION_PROOF_MISMATCH',
        error: '해당 의류의 정가품 검사 전용 라이브 촬영 토큰이 아닙니다.',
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
        error: '각 추가 사진마다 서로 다른 라이브 카메라 촬영본이 필요합니다.',
      };
    }
    seenChallengeIds.add(claims.challengeId);
    validatedFrames.push({
      angleKey,
      labelKo,
      imageDataUrl: submitted.imageDataUrl,
      imageSha256,
      mimeType: decoded.mime,
      possessionProofToken: proofToken,
    });
  }

  const adapter = getAuthenticityPartnerAdapter(existingRow.partner_id, env);
  if (!adapter || typeof adapter.submitAdditionalPhotos !== 'function') {
    return {
      ok: false,
      status: 503,
      code: 'PARTNER_UNAVAILABLE',
      error: '선택한 감정기관에 추가 사진을 전송할 수 없습니다.',
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const prevAnglesJson = existingRow.captured_angles_json || '[]';
  const prevRequestedJson = existingRow.additional_angles_requested_json || '[]';
  const prevProofIdsJson = existingRow.possession_proof_ids_json || '[]';

  let existingAngles = [];
  let existingProofIds = [];
  try {
    existingAngles = JSON.parse(prevAnglesJson);
  } catch {
    existingAngles = [];
  }
  try {
    existingProofIds = JSON.parse(prevProofIdsJson);
  } catch {
    existingProofIds = [];
  }

  let gOutcome;
  try {
    gOutcome = await withGarmentWrite(
      db,
      { user, userClosetAuth },
      gid,
      async (conn, freshGarment, freshCloset) => {
      if (isWishlistClosetKey(freshCloset)) {
        throw new RollbackOutcomeError({
          ok: false,
          status: 400,
          code: 'WISHLIST_NOT_VERIFIABLE',
          error: '실제로 보유한 옷장의 의류만 정가품 검사를 신청할 수 있습니다.',
        });
      }
      const consumedIds = [];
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
            error: proofCheck.error || '추가 사진 실물 증명 검증에 실패했습니다.',
          });
        }
        consumedIds.push(proofCheck.challengeId);
      }

      const mergedAngles = [
        ...existingAngles,
        ...validatedFrames.map((f) => ({
          angleKey: f.angleKey,
          labelKo: f.labelKo,
          imageSha256: f.imageSha256,
          supplemental: true,
        })),
      ];
      const mergedProofIds = [...existingProofIds, ...consumedIds];

      const upd = await conn
        .prepare(
          `UPDATE authenticity_submissions
           SET status = 'in_review',
               captured_angles_json = ?,
               additional_angles_requested_json = '[]',
               possession_proof_ids_json = ?,
               wait_started_at = ?, updated_at = ?
           WHERE id = ? AND status = 'additional_photos_needed'`
        )
        .run(JSON.stringify(mergedAngles), JSON.stringify(mergedProofIds), nowIso, nowIso, sid);
      if (Number(upd?.changes ?? 0) === 0) {
        throw new RollbackOutcomeError({
          ok: false,
          status: 409,
          code: 'ADDITIONAL_PHOTOS_NOT_REQUESTED',
          error: '현재 추가 사진 요청 상태가 아닙니다.',
        });
      }

      if (!isRecheck) {
        const hasExistingBaseline = Boolean(
          freshGarment?.authenticity_certified_json &&
            String(freshGarment.authenticity_certified_json).trim()
        );
        const fallbackBaselineJson = hasExistingBaseline
          ? null
          : JSON.stringify(
              buildCertifiedSnapshot(
                freshGarment,
                await readUploadSha256(freshGarment?.image_url)
              )
            );
        const gUpd = await conn
          .prepare(
            `UPDATE garments
             SET authenticity_status = 'pending',
                 authenticity_certified_json = COALESCE(NULLIF(TRIM(authenticity_certified_json), ''), ?)
             WHERE id = ? AND authenticity_submission_id = ? AND closet_owner = ?`
          )
          .run(fallbackBaselineJson, gid, sid, freshCloset);
        if (Number(gUpd?.changes ?? 0) === 0) {
          throw createGarmentMovedRetryError();
        }
      }
      return { ok: true };
    },
    { need: 'editor' }
    );
  } catch (err) {
    if (isClosetAccessRevokedError(err)) {
      return { ok: false, status: 403, code: err.code, error: err.message };
    }
    if (isGarmentWriteConflictError(err)) {
      return { ok: false, status: 409, code: err.code, error: err.message };
    }
    if (err instanceof RollbackOutcomeError) return err.payload;
    throw err;
  }
  if (!('value' in gOutcome)) {
    return { ok: false, status: 404, code: 'GARMENT_NOT_FOUND', error: '의류를 찾을 수 없습니다.' };
  }

  const dispatch = await adapter.submitAdditionalPhotos({
    externalOrderId: existingRow.partner_order_id,
    angles: validatedFrames,
    fetchImpl,
  });

  const runTx =
    typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  if (!dispatch.ok) {
    // Revert submission back to additional_photos_needed so user can retry with fresh photos
    const revertIso = new Date().toISOString();
    await db
      .prepare(
        `UPDATE authenticity_submissions
         SET status = 'additional_photos_needed',
             captured_angles_json = ?,
             additional_angles_requested_json = ?,
             updated_at = ?
         WHERE id = ? AND status = 'in_review'`
      )
      .run(prevAnglesJson, prevRequestedJson, revertIso, sid);
    if (!isRecheck) {
      await db
        .prepare("UPDATE garments SET authenticity_status = 'action_required' WHERE id = ? AND authenticity_submission_id = ?")
        .run(gid, sid);
    }
    return dispatch;
  }

  const updated = await getUserAuthenticitySubmissionById(db, { userId: uid, submissionId: sid });
  return {
    ok: true,
    status: 200,
    submission: updated,
    acceptedCount: validatedFrames.length,
  };
}

/**
 * Archivist T4 (`archivist_runeword_forging`) — engrave heirloom runeword inscription on an authentic garment.
 */
export async function updateGarmentRunewordInscription(
  db,
  { userId, authorizedClosets, user = null, userClosetAuth = null, garmentId, inscription }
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
  const myWishlistKey = buildWishlistClosetKey(uid);
  const isOwnWishlist = Boolean(myWishlistKey) && garmentCloset === myWishlistKey;
  if ((!Array.isArray(authorizedClosets) || !authorizedClosets.includes(garmentCloset)) && !isOwnWishlist) {
    return { ok: false, status: 403, code: 'GARMENT_FORBIDDEN', error: '본인 소유 의류만 각인할 수 있습니다.' };
  }
  if (isWishlistClosetKey(garmentCloset)) {
    return { ok: false, status: 400, code: 'WISHLIST_NOT_VERIFIABLE', error: '보유 의류에만 각인할 수 있습니다.' };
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

  try {
    const outcome = await withGarmentWrite(
      db,
      { user: user || { id: uid }, userClosetAuth },
      gid,
      async (conn, freshGarment, freshCloset) => {
        if (isWishlistClosetKey(freshCloset)) {
          return {
            ok: false,
            status: 400,
            code: 'WISHLIST_NOT_VERIFIABLE',
            error: '보유 의류에만 각인할 수 있습니다.',
          };
        }
        if (String(freshGarment.authenticity_status || '').toLowerCase() !== 'authentic') {
          return {
            ok: false,
            status: 400,
            code: 'AUTHENTICITY_REQUIRED',
            error: '정품 인증이 완료된 의류에만 아카이브 각인을 새길 수 있습니다.',
          };
        }
        const updRes = await conn
          .prepare('UPDATE garments SET custom_rune_note = ? WHERE id = ? AND closet_owner = ?')
          .run(cleanNote || null, gid, freshCloset);
        if (Number(updRes?.changes || 0) === 0) {
          throw createGarmentMovedRetryError();
        }
        return { ok: true, garmentId: gid, customRuneNote: cleanNote || null };
      },
      { need: 'editor' }
    );
    if (!('value' in outcome)) {
      return { ok: false, status: 404, code: 'GARMENT_NOT_FOUND', error: '의류를 찾을 수 없습니다.' };
    }
    return outcome.value;
  } catch (err) {
    if (isClosetAccessRevokedError(err)) {
      return { ok: false, status: 403, code: err.code, error: err.message };
    }
    if (isGarmentWriteConflictError(err)) {
      return { ok: false, status: 409, code: err.code, error: err.message };
    }
    throw err;
  }
}
