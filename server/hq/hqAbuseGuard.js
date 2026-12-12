/**
 * Signup abuse guard for the free beta (masterplan H). Pure functions.
 *
 * Every new signup gets a 0–100 score from what the OAuth provider tells us.
 * By default the score is only recorded in the audit log; HQ_SIGNUP_RISK_BLOCK=1
 * turns low scores away. HQ_SIGNUPS_PAUSED=1 stops all new signups (the
 * 80%-of-budget switch, risk R5) while existing users keep signing in.
 */

const DAY_MS = 86_400_000;
export const HQ_SIGNUP_RISK_THRESHOLD = 50;

/** Well-known throwaway inbox domains. Small on purpose: false positives cost real users. */
export const HQ_DISPOSABLE_EMAIL_DOMAINS = Object.freeze([
  'mailinator.com',
  'guerrillamail.com',
  'sharklasers.com',
  '10minutemail.com',
  'tempmail.com',
  'temp-mail.org',
  'yopmail.com',
  'trashmail.com',
  'getnada.com',
  'dispostable.com',
  'maildrop.cc',
  'throwawaymail.com',
]);

export function isDisposableEmail(email) {
  const at = String(email || '').lastIndexOf('@');
  if (at < 0) return false;
  const domain = String(email).slice(at + 1).trim().toLowerCase();
  return HQ_DISPOSABLE_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

function accountAgeDays(accountCreatedAt, now) {
  const created = Date.parse(String(accountCreatedAt || ''));
  return Number.isFinite(created) ? (now.getTime() - created) / DAY_MS : null;
}

/**
 * @param {{provider: string, email?: string|null, accountCreatedAt?: string|null}} profile
 * @returns {{score: number, reasons: string[]}}
 */
export function scoreHqSignup(profile, now = new Date()) {
  const penalties = [];
  if (!profile?.email) penalties.push(['NO_VERIFIED_EMAIL', 40]);
  else if (isDisposableEmail(profile.email)) penalties.push(['DISPOSABLE_EMAIL', 60]);
  const age = accountAgeDays(profile?.accountCreatedAt, now);
  if (age !== null && age < 7) penalties.push(['NEW_ACCOUNT', 40]);
  else if (age !== null && age < 30) penalties.push(['YOUNG_ACCOUNT', 20]);
  const score = Math.max(0, 100 - penalties.reduce((sum, [, points]) => sum + points, 0));
  return { score, reasons: penalties.map(([reason]) => reason) };
}

export function resolveHqSignupPolicy(env = process.env) {
  return Object.freeze({
    paused: String(env.HQ_SIGNUPS_PAUSED || '').trim() === '1',
    blockRisky: String(env.HQ_SIGNUP_RISK_BLOCK || '').trim() === '1',
  });
}

/** @returns {'allow' | 'paused' | 'review'} */
export function decideHqSignup({ isNewUser, score }, policy) {
  if (!isNewUser) return 'allow';
  if (policy.paused) return 'paused';
  if (policy.blockRisky && score < HQ_SIGNUP_RISK_THRESHOLD) return 'review';
  return 'allow';
}
