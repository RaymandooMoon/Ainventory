export { SAMPLE_BRAND_RENAMES, INVENTED_SAMPLE_BRANDS } from '../src/shared/sampleBrands.js';

/**
 * Closets that only ever hold built-in samples: the read-only sample closet, the two demo
 * household closets, the shared onboarding demo closet and per-visitor demo closets. A visitor
 * closet counts only when it is that demo account's own `closet_<username>` key, so a demo row
 * pointing at any other closet never pulls a member's closet in.
 */
export const SAMPLE_CLOSET_WHERE = `(
  closet_owner IN ('sample', 'husband', 'wife', 'closet_onboarding_demo')
  OR closet_owner IN (
    SELECT default_closet FROM users
    WHERE auth_provider = 'onboarding_demo'
      AND username LIKE 'onboarding\\_demo\\_v\\_%' ESCAPE '\\'
      AND default_closet = 'closet_' || username
  )
)`;
