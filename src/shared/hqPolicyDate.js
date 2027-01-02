/**
 * The Mooncrew terms and privacy policy of 4 January 2027. The notice went up on 27 December 2026;
 * section 11 of both texts promises seven days. The age question at sign-up stores something the
 * earlier policy does not name, so it starts at the same moment.
 */
export const HQ_POLICY_FROM = '2027-01-04T00:00:00+09:00';

/** Age checks for new, replacement and existing admin keys start after the general policy update, together with the texts of 27 January 2027. */
export const HQ_ADMIN_KEY_AGE_FROM = '2027-01-27T00:00:00+09:00';

/** The terms of 2 February 2027 give both retention periods. The notice went up on 2 January, 30 full days earlier. The privacy policy already says so and does not change. */
export const HQ_RETENTION_TERMS_FROM = '2027-02-02T00:00:00+09:00';

/**
 * @param {number} [nowMs]
 * @param {string} [from]
 */
export function isNewHqPolicyInForce(nowMs = Date.now(), from = HQ_POLICY_FROM) {
  return nowMs >= Date.parse(from);
}
