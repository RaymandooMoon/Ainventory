/**
 * Spatial AI HQ product boundary configuration.
 *
 * Every HQ surface is behind `HQ_ENABLED=1` and is OFF by default, so the
 * existing iNVTRY wardrobe app and `/api/office-platform/v1` keep working
 * unchanged. Brand strings live here so the final product name (decision #14)
 * is a one-file change.
 */
import { isProductionRuntime } from '../authenticity/partnerRegistry.js';

export const HQ_BRAND = Object.freeze({
  productName: 'Mooncrew',
  webHost: 'hq.ainvtry.com',
  appId: 'com.ainvtry.hq',
  apiBase: '/api/hq/v1',
  mcpServerName: 'mooncrew',
});

export const HQ_SESSION_COOKIE = 'hq_session';
export const HQ_MAX_OWNED_WORKSPACES = 3;
export const HQ_MOCK_SUBJECT_PREFIX = 'mock:';
export const HQ_OAUTH_STATE_COOKIE = 'hq_oauth';
export const HQ_AGE_COOKIE = 'hq_age';
/** Deleting an account needs a sign-in no older than this. */
export const HQ_FRESH_SIGNIN_MS = 10 * 60 * 1000;
export const HQ_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** The account a page shows. A tab left open while another account signed in cannot act for the other one. */
export const HQ_ACCOUNT_HEADER = 'x-hq-account';
export const HQ_CSRF_HEADER = 'x-hq-request';

export function isHqEnabled(env = process.env) {
  return String(env.HQ_ENABLED || '').trim() === '1';
}

/** Mock login exists only for local E2E and unit tests; never in a production runtime. */
export function isHqMockAuthAllowed(env = process.env) {
  if (isProductionRuntime(env)) return false;
  return String(env.HQ_AUTH_MOCK || '').trim() === '1';
}

/** `__Host-` binds the cookie to this exact origin over HTTPS; only possible in production. */
export function hqSessionCookieName(env = process.env) {
  return isProductionRuntime(env) ? `__Host-${HQ_SESSION_COOKIE}` : HQ_SESSION_COOKIE;
}

export { isProductionRuntime };
