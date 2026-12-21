/**
 * Where ops alerts (HQ maintenance failures, Gemini cost) are mailed.
 * HQ_OPS_ALERT_EMAIL comes from a GitHub Actions secret at Cloud Run deploy time,
 * so the address never lives in this public repository. Falls back to the
 * existing founder/notify addresses when unset.
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function resolveOpsAlertRecipient(env) {
  for (const key of ['HQ_OPS_ALERT_EMAIL', 'CBT_FOUNDER_EMAIL', 'NEWSLETTER_NOTIFY_EMAIL', 'NOTIFY_TO_EMAIL']) {
    const value = String(env?.[key] || '').trim();
    if (value) return value;
  }
  return '';
}
