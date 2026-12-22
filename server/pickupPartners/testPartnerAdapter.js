/**
 * server/pickupPartners/testPartnerAdapter.js
 * ---------------------------------------------------------------------------
 * Test-only doorstep pickup partner adapter ("test").
 *
 * Invariants:
 *   - Persists its own job state in `pickup_partner_test_jobs` (SQLite & PostgreSQL).
 *   - New submissions always start at `received` and NEVER advance by themselves.
 *   - Status only changes via `cancel()` or `advanceTestPartnerStatusForTest()`
 *     (test-only helper, never exposed on any HTTP route).
 *   - Address, phone, and accessNote are passed in memory only — never logged or stored here.
 */
import crypto from 'node:crypto';

export const TEST_PICKUP_PARTNER_ID = 'test';

export const TEST_PARTNER_STATUSES = Object.freeze([
  'received',
  'scheduled',
  'picked_up',
  'in_progress',
  'completed',
  'cancelled',
]);

export const CANCELLABLE_PARTNER_STATUSES = Object.freeze(['received', 'scheduled']);

const readyByDb = new WeakMap();

/** @param {any} db */
export function ensureTestPartnerTable(db) {
  if (!db || typeof db.exec !== 'function') return Promise.resolve();
  if (!readyByDb.has(db)) {
    const ready = (async () => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS pickup_partner_test_jobs (
          partner_ref TEXT PRIMARY KEY,
          request_id TEXT NOT NULL,
          service TEXT NOT NULL,
          preferred_date TEXT DEFAULT NULL,
          preferred_time_slot TEXT DEFAULT NULL,
          garment_count INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'received'
            CHECK(status IN ('received', 'scheduled', 'picked_up', 'in_progress', 'completed', 'cancelled')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
      await db.exec(
        'CREATE INDEX IF NOT EXISTS idx_pickup_partner_test_request ON pickup_partner_test_jobs (request_id)'
      );
    })();
    ready.catch(() => readyByDb.delete(db));
    readyByDb.set(db, ready);
  }
  return readyByDb.get(db);
}

/**
 * @param {string} message
 * @param {string} code
 * @param {number} status
 */
function partnerError(message, code, status) {
  /** @type {Error & { code?: string, status?: number }} */
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

/**
 * @param {any} db
 * @param {{ nowFn?: () => number }} [options]
 */
export function createTestPickupPartnerAdapter(db, options = {}) {
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();

  return {
    id: TEST_PICKUP_PARTNER_ID,

    /** @param {{ requestId: string, service: string, garmentIds: number[], preferredDate: string | null, preferredTimeSlot: string | null, addressLine: string, phone: string, accessNote?: string | null }} request */
    async submit(request) {
      if (!request || typeof request !== 'object') {
        throw partnerError('Invalid pickup submission payload', 'PICKUP_PARTNER_INVALID_REQUEST', 400);
      }
      const requestId = String(request.requestId || '').trim();
      const service = String(request.service || '').trim();
      const garmentIds = Array.isArray(request.garmentIds) ? request.garmentIds : [];
      const hasAddress = typeof request.addressLine === 'string' && request.addressLine.trim().length > 0;
      const hasPhone = typeof request.phone === 'string' && request.phone.trim().length > 0;
      if (!requestId || !service || garmentIds.length === 0 || !hasAddress || !hasPhone) {
        throw partnerError('Pickup submission is missing required handoff fields', 'PICKUP_PARTNER_INVALID_REQUEST', 400);
      }
      await ensureTestPartnerTable(db);
      const partnerRef = `test_${crypto.randomUUID()}`;
      const nowIso = new Date(nowFn()).toISOString();
      await db
        .prepare(
          `INSERT INTO pickup_partner_test_jobs (
             partner_ref, request_id, service, preferred_date, preferred_time_slot,
             garment_count, status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'received', ?, ?)`
        )
        .run(
          partnerRef,
          requestId,
          service,
          request.preferredDate ?? null,
          request.preferredTimeSlot ?? null,
          garmentIds.length,
          nowIso,
          nowIso
        );
      return { partnerRef, status: 'received' };
    },

    /** @param {string} partnerRef */
    async getStatus(partnerRef) {
      const cleanRef = String(partnerRef || '').trim();
      if (!cleanRef) {
        throw partnerError('Partner reference is required', 'PICKUP_PARTNER_REF_NOT_FOUND', 404);
      }
      await ensureTestPartnerTable(db);
      const row = await db
        .prepare('SELECT status, updated_at FROM pickup_partner_test_jobs WHERE partner_ref = ?')
        .get(cleanRef);
      if (!row) {
        throw partnerError('Partner pickup job not found', 'PICKUP_PARTNER_REF_NOT_FOUND', 404);
      }
      return { status: String(row.status), updatedAtIso: String(row.updated_at) };
    },

    /** @param {string} partnerRef */
    async cancel(partnerRef) {
      const cleanRef = String(partnerRef || '').trim();
      if (!cleanRef) {
        throw partnerError('Partner reference is required', 'PICKUP_PARTNER_REF_NOT_FOUND', 404);
      }
      await ensureTestPartnerTable(db);
      const row = await db
        .prepare('SELECT status FROM pickup_partner_test_jobs WHERE partner_ref = ?')
        .get(cleanRef);
      if (!row) {
        throw partnerError('Partner pickup job not found', 'PICKUP_PARTNER_REF_NOT_FOUND', 404);
      }
      const currentStatus = String(row.status);
      if (currentStatus === 'cancelled') return { status: 'cancelled' };
      if (!CANCELLABLE_PARTNER_STATUSES.includes(currentStatus)) {
        throw partnerError(
          '이미 수거가 진행 중이거나 완료된 신청은 취소할 수 없습니다.',
          'PICKUP_REQUEST_NOT_CANCELLABLE',
          409
        );
      }
      const nowIso = new Date(nowFn()).toISOString();
      const updated = await db
        .prepare(
          `UPDATE pickup_partner_test_jobs
           SET status = 'cancelled', updated_at = ?
           WHERE partner_ref = ? AND status IN ('received', 'scheduled')`
        )
        .run(nowIso, cleanRef);
      if (Number(updated?.changes || 0) === 0) {
        const latest = await db
          .prepare('SELECT status FROM pickup_partner_test_jobs WHERE partner_ref = ?')
          .get(cleanRef);
        if (latest && String(latest.status) === 'cancelled') return { status: 'cancelled' };
        throw partnerError(
          '이미 수거가 진행 중이거나 완료된 신청은 취소할 수 없습니다.',
          'PICKUP_REQUEST_NOT_CANCELLABLE',
          409
        );
      }
      return { status: 'cancelled' };
    },
  };
}

/**
 * Test-only helper to advance a test partner job's status in automated tests.
 * @param {any} db
 * @param {string} partnerRef
 * @param {string} nextStatus
 * @param {{ nowMs?: number, env?: Record<string, string | undefined> }} [options]
 */
export async function advanceTestPartnerStatusForTest(db, partnerRef, nextStatus, options = {}) {
  const env = options.env || process.env;
  if (env.NODE_ENV === 'production' || Boolean(env.K_SERVICE) || env.RENDER === 'true') {
    throw partnerError(
      'Test-only partner status helper cannot run in production',
      'PICKUP_TEST_HELPER_FORBIDDEN',
      403
    );
  }
  const cleanRef = String(partnerRef || '').trim();
  const cleanStatus = String(nextStatus || '').trim();
  if (!cleanRef || !TEST_PARTNER_STATUSES.includes(cleanStatus)) {
    throw partnerError('Invalid partnerRef or nextStatus', 'PICKUP_PARTNER_INVALID_STATUS', 400);
  }
  await ensureTestPartnerTable(db);
  const updatedAtIso = new Date(options.nowMs ?? Date.now()).toISOString();
  const res = await db
    .prepare('UPDATE pickup_partner_test_jobs SET status = ?, updated_at = ? WHERE partner_ref = ?')
    .run(cleanStatus, updatedAtIso, cleanRef);
  if (Number(res?.changes || 0) === 0) {
    throw partnerError('Partner pickup job not found', 'PICKUP_PARTNER_REF_NOT_FOUND', 404);
  }
  return { partnerRef: cleanRef, status: cleanStatus, updatedAtIso };
}
