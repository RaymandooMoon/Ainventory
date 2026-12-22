/**
 * server/pickupPartners/index.js
 * ---------------------------------------------------------------------------
 * Partner adapter registry for in-app doorstep pickup requests.
 * Only the `test` adapter exists (env PICKUP_PARTNER, default 'test').
 * Any other configured value refuses with 503 (no fallback).
 */
import {
  CANCELLABLE_PARTNER_STATUSES,
  TEST_PARTNER_STATUSES,
  TEST_PICKUP_PARTNER_ID,
  advanceTestPartnerStatusForTest,
  createTestPickupPartnerAdapter,
  ensureTestPartnerTable,
} from './testPartnerAdapter.js';

export const DEFAULT_PICKUP_PARTNER_ID = TEST_PICKUP_PARTNER_ID;
export {
  CANCELLABLE_PARTNER_STATUSES,
  TEST_PARTNER_STATUSES,
  advanceTestPartnerStatusForTest,
  createTestPickupPartnerAdapter,
  ensureTestPartnerTable,
};

export class PickupPartnerUnavailableError extends Error {
  code = 'PICKUP_PARTNER_UNAVAILABLE';
  status = 503;

  /** @param {string} [message] */
  constructor(message = '방문수거 파트너 연동이 아직 준비되지 않았습니다.') {
    super(message);
    this.name = 'PickupPartnerUnavailableError';
  }
}

/** @param {Record<string, string | undefined>} [env] */
export function resolveConfiguredPickupPartnerId(env = process.env) {
  const raw = String(env.PICKUP_PARTNER ?? '').trim().toLowerCase();
  return raw || DEFAULT_PICKUP_PARTNER_ID;
}

/** @param {Record<string, string | undefined>} [env] */
export function isPickupPartnerSupported(env = process.env) {
  return resolveConfiguredPickupPartnerId(env) === TEST_PICKUP_PARTNER_ID;
}

/**
 * @param {any} db
 * @param {{ env?: Record<string, string | undefined>, nowFn?: () => number }} [options]
 */
export function getPickupPartnerAdapter(db, options = {}) {
  const env = options.env || process.env;
  if (resolveConfiguredPickupPartnerId(env) !== TEST_PICKUP_PARTNER_ID) {
    throw new PickupPartnerUnavailableError();
  }
  return createTestPickupPartnerAdapter(db, { nowFn: options.nowFn });
}
