/**
 * HQ entitlements (decision #5: free beta now, pricing later — but the
 * entitlement model is built today). Pure functions; never mutate inputs.
 */

export const HQ_BETA_DEFAULTS = Object.freeze({
  plan: 'beta_free',
  maxAgents: 6,
  appearanceChange: false,
  // Decision #15: free users may re-choose an AI's appearance once during the beta.
  appearanceRechooseRemaining: 1,
  geminiBriefDaily: 5,
  retentionDays: 7,
});

const PAID_DEFAULTS = Object.freeze({
  ...HQ_BETA_DEFAULTS,
  plan: 'paid',
  appearanceChange: true,
  geminiBriefDaily: 50,
  retentionDays: 90,
});

const PLAN_DEFAULTS = Object.freeze({ beta_free: HQ_BETA_DEFAULTS, paid: PAID_DEFAULTS });

export const HQ_PLANS = Object.freeze(Object.keys(PLAN_DEFAULTS));

export function defaultEntitlementsForPlan(plan) {
  const base = PLAN_DEFAULTS[String(plan || '')] || HQ_BETA_DEFAULTS;
  return { ...base };
}

export function canAddAgent(entitlements, currentCount) {
  const count = Number(currentCount);
  if (!Number.isInteger(count) || count < 0) return false;
  return count < Number(entitlements?.maxAgents || 0);
}

/**
 * Decides whether an agent's appearance may be set.
 * @param {{appearanceChange?: boolean, appearanceRechooseRemaining?: number}} entitlements
 * @param {{hasAppearance: boolean}} agent
 */
export function evaluateAppearanceChange(entitlements, agent) {
  if (!agent?.hasAppearance) {
    return { allowed: true, consumesRechoose: false, reason: 'FIRST_CHOICE' };
  }
  if (entitlements?.appearanceChange === true) {
    return { allowed: true, consumesRechoose: false, reason: 'PLAN_ALLOWS_CHANGE' };
  }
  if (Number(entitlements?.appearanceRechooseRemaining || 0) > 0) {
    return { allowed: true, consumesRechoose: true, reason: 'BETA_RECHOOSE' };
  }
  return { allowed: false, consumesRechoose: false, reason: 'APPEARANCE_LOCKED' };
}

export function consumeAppearanceRechoose(entitlements) {
  const remaining = Math.max(0, Number(entitlements?.appearanceRechooseRemaining || 0) - 1);
  return { ...entitlements, appearanceRechooseRemaining: remaining };
}
