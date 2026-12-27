/**
 * Authenticity payment orders on account deletion (owner decision 2026-12-21: keep for
 * the legal retention period, 5 years).
 *
 * Korean e-commerce law (전자상거래법) requires payment and supply records to be kept for
 * 5 years. So when an account is deleted:
 *   - orders that were never paid hold nothing to keep, and are deleted;
 *   - paid / refunded orders are kept, but cut off from the person: user_id and garment_id
 *     are cleared, the linked submission is dropped, and account_erased_at is stamped;
 *   - payment_events for those orders lose their raw provider payload and user_id.
 * A periodic sweep deletes the kept rows once 5 years have passed since payment.
 */

export const PAYMENT_ORDER_RETENTION_YEARS = 5;
/** user_id written to orders kept after their account was deleted (real ids start at 1). */
export const ERASED_ACCOUNT_USER_ID = 0;

function isMissingTableError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === '42P01' || /no such table/i.test(msg);
}

/** Adds the account_erased_at column on existing databases (idempotent). */
export async function ensurePaymentOrderRetentionColumns(db) {
  try {
    await db.exec('ALTER TABLE authenticity_payment_orders ADD COLUMN account_erased_at TEXT DEFAULT NULL');
  } catch {
    // Column already exists
  }
}

/**
 * Runs inside the account-deletion transaction before authenticity_submissions are deleted.
 * `runOptional(sql, ...params)` must tolerate a missing table (see deleteOptionalUserTableRow),
 * because these tables are optional.
 */
export async function retainPaymentOrdersOnAccountErasure(runOptional, userId, nowIso) {
  await runOptional(
    `UPDATE payment_events SET payload_json = NULL, user_id = NULL
     WHERE order_id IN (SELECT order_id FROM authenticity_payment_orders WHERE user_id = ?)`,
    userId
  );
  await runOptional(
    // 'confirming' = the provider's answer never arrived, so it may have been paid: keep it.
    "DELETE FROM authenticity_payment_orders WHERE user_id = ? AND paid_at IS NULL AND status NOT IN ('confirming', 'paid', 'refund_pending', 'refunded')",
    userId
  );
  const unfinishedSubSql = `EXISTS (
    SELECT 1 FROM authenticity_submissions s
    WHERE s.id = %SUB_ID%
      AND s.status IN ('submitted', 'in_review', 'additional_photos_needed')
  )`;

  // Flag paid orders without a submission or with an unfinished check before clearing links.
  await runOptional(
    `INSERT INTO payment_events
       (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
     SELECT
       'auth_refund_pending:' || o.order_id,
       COALESCE(NULLIF(o.provider, ''), 'toss_portone'),
       'authenticity.refund_pending',
       NULL,
       o.order_id,
       o.amount_krw,
       'refund_pending',
       NULL,
       ?
     FROM authenticity_payment_orders o
     WHERE o.user_id = ? AND o.status = 'paid' AND o.submission_id IS NULL
     ON CONFLICT(event_id) DO NOTHING`,
    nowIso,
    userId
  );
  await runOptional(
    `UPDATE authenticity_payment_orders
     SET status = 'refund_pending'
     WHERE user_id = ? AND status = 'paid' AND submission_id IS NULL`,
    userId
  );
  await runOptional(
    `INSERT INTO payment_events
       (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
     SELECT
       'auth_refund_pending:' || o.order_id,
       COALESCE(NULLIF(o.provider, ''), 'toss_portone'),
       'authenticity.refund_pending',
       NULL,
       o.order_id,
       o.amount_krw,
       'refund_pending',
       NULL,
       ?
     FROM authenticity_payment_orders o
     WHERE o.user_id = ? AND o.status = 'paid' AND o.submission_id IS NOT NULL
       AND ${unfinishedSubSql.replace('%SUB_ID%', 'o.submission_id')}
     ON CONFLICT(event_id) DO NOTHING`,
    nowIso,
    userId
  );
  await runOptional(
    `UPDATE authenticity_payment_orders
     SET status = 'refund_pending'
     WHERE user_id = ? AND status = 'paid' AND submission_id IS NOT NULL
       AND ${unfinishedSubSql.replace('%SUB_ID%', 'authenticity_payment_orders.submission_id')}`,
    userId
  );
  await runOptional(
    `UPDATE authenticity_payment_orders
     SET user_id = ?, garment_id = 0, submission_id = NULL, perk_applied = NULL,
         account_erased_at = COALESCE(account_erased_at, ?)
     WHERE user_id = ?`,
    ERASED_ACCOUNT_USER_ID,
    nowIso,
    userId
  );
}

export function paymentOrderRetentionCutoffIso(nowMs = Date.now()) {
  const cutoff = new Date(nowMs);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - PAYMENT_ORDER_RETENTION_YEARS);
  return cutoff.toISOString();
}

/** Deletes kept orders (and their payment events) once the retention period is over. */
export async function sweepExpiredRetainedPaymentOrders(db, nowMs = Date.now()) {
  const cutoffIso = paymentOrderRetentionCutoffIso(nowMs);
  const expiredWhere = `account_erased_at IS NOT NULL AND COALESCE(paid_at, created_at) < ?`;
  try {
    await db
      .prepare(
        `DELETE FROM payment_events
         WHERE order_id IN (SELECT order_id FROM authenticity_payment_orders WHERE ${expiredWhere})`
      )
      .run(cutoffIso);
    const result = await db
      .prepare(`DELETE FROM authenticity_payment_orders WHERE ${expiredWhere}`)
      .run(cutoffIso);
    return Number(result?.changes || 0);
  } catch (err) {
    if (isMissingTableError(err)) return 0;
    throw err;
  }
}
