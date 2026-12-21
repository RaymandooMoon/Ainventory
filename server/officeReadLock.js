/**
 * Read lock for the /dev office (office-platform state, stream, snapshot).
 *
 * `OFFICE_PLATFORM_READ_TOKEN`, when set, is the read token. Otherwise, on a
 * production runtime, a read token is derived from `OAUTH_STATE_SECRET` (a base
 * Cloud Run secret every instance already has), so the office is locked without
 * provisioning anything new and every instance agrees on the token. The HMAC
 * hides the base secret: a leaked read token reveals nothing about it.
 *
 * Signed-in chairman/admin sessions read without a token. They can fetch the
 * share link (`/dev?token=…`) from GET /tenants/:id/read-link.
 * `OFFICE_PLATFORM_READ_LOCK=off` turns the derived lock off (open reads).
 */
import crypto from 'node:crypto';
import { isProductionRuntime } from './authenticity/partnerRegistry.js';

const MIN_BASE_SECRET_LENGTH = 16;

/** @param {Record<string, string | undefined>} env */
export function resolveOfficeReadToken(env) {
  const explicit = String(env.OFFICE_PLATFORM_READ_TOKEN || '').trim();
  if (explicit) return explicit;
  if (String(env.OFFICE_PLATFORM_READ_LOCK || '').trim().toLowerCase() === 'off') return '';
  if (!isProductionRuntime(env)) return '';
  const base = String(env.OAUTH_STATE_SECRET || '').trim();
  if (base.length < MIN_BASE_SECRET_LENGTH) return '';
  return crypto.createHmac('sha256', base).update('office-read-token.v1').digest('hex');
}
