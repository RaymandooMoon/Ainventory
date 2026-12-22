/**
 * Who may read the /dev development board, and why someone may not.
 *
 * Google sign-in always creates a `member`, so the operator check (role `admin`) alone refused the
 * chairman's own Google account. The board accepts that account by the identity Google verified,
 * never by a typed address: the session e-mail and the linked Google identity must both be the
 * chairman address the rest of /dev already uses.
 *
 * Existing administrators and the chairman token keep the access they already had: the router asks
 * its operator check first and comes here only when that says no.
 */
import { resolveChairmanRecipient } from './devHqReportMailer.js';

/** `raymond@example.com` → `ra***@example.com`: enough for its owner to recognise, no more. */
export function maskEmail(value) {
  const [local, domain] = String(value || '').trim().split('@');
  if (!local || !domain) return null;
  return `${local.slice(0, local.length > 3 ? 2 : 1)}***@${domain}`;
}

/**
 * @param {any} req
 * @param {{ db: any, env?: Record<string, any>, resolveOptionalSessionUser: (req: any) => Promise<any> }} deps
 * @returns {Promise<{ ok: true } | { ok: false, reason: 'NOT_SIGNED_IN' | 'NOT_CHAIRMAN_ACCOUNT', account: string | null }>}
 */
export async function resolveDevBoardReader(req, { db, env = process.env, resolveOptionalSessionUser }) {
  const user = await resolveOptionalSessionUser(req);
  if (!user) return { ok: false, reason: 'NOT_SIGNED_IN', account: null };

  const chairmanEmail = resolveChairmanRecipient(env);
  if (String(user.email || '').trim().toLowerCase() === chairmanEmail) {
    const identity = await db
      .prepare(
        `SELECT 1 AS ok FROM user_identities
         WHERE user_id = ? AND provider = 'google' AND email_verified = 1 AND lower(provider_email) = ?`
      )
      .get(user.id, chairmanEmail);
    if (identity) return { ok: true };
  }
  return { ok: false, reason: 'NOT_CHAIRMAN_ACCOUNT', account: maskEmail(user.email) };
}
