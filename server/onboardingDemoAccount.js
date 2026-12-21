/**
 * Onboarding demo account (`onboarding_demo`).
 *
 * The opposite of `site_demo`: a regular member account whose onboarding is reset to
 * step 1 on every demo login, so anyone can walk through the setup flow from the start.
 * Each reset also clears the starter garments the previous visitor imported and the
 * AI-processing consent, so every visitor (and app reviewer) sees the consent screen.
 * Password login stays locked (non-matchable hash); the only way in is
 * POST /api/auth/onboarding-demo, which issues a short-lived session.
 */
import db, { computeVerificationHash } from './db.js';
import { assignUserRole } from './rbac.js';

export const ONBOARDING_DEMO_USERNAME = 'onboarding_demo';
export const ONBOARDING_DEMO_EMAIL = 'onboarding-demo@ainvtry.com';
export const ONBOARDING_DEMO_CLOSET = 'closet_onboarding_demo';
const ONBOARDING_DEMO_LOCKED_HASH = '!locked_onboarding_demo_password_login_disabled!';

async function insertOnboardingDemoUser(nowIso) {
  const vHash = computeVerificationHash(ONBOARDING_DEMO_USERNAME, ONBOARDING_DEMO_EMAIL, nowIso);
  const inserted = await db
    .prepare(`
      INSERT INTO users (
        username, email, password_hash, display_name, role, auth_provider,
        default_closet, closet_name, verified_at, verification_hash,
        profile_completed, onboarding_status, onboarding_step, onboarding_steps_json
      ) VALUES (?, ?, ?, ?, 'member', 'onboarding_demo', ?, ?, ?, ?, 0, 'in_progress', 'photo_capture', '{}')
    `)
    .run(
      ONBOARDING_DEMO_USERNAME,
      ONBOARDING_DEMO_EMAIL,
      ONBOARDING_DEMO_LOCKED_HASH,
      '온보딩 데모',
      ONBOARDING_DEMO_CLOSET,
      '온보딩 데모 옷장',
      nowIso,
      vHash
    );
  return Number(inserted?.lastInsertRowid || 0);
}

async function resetOnboardingDemoUser(userId) {
  await db.prepare('DELETE FROM garments WHERE closet_owner = ?').run(ONBOARDING_DEMO_CLOSET);
  await db
    .prepare(`
      UPDATE users
      SET password_hash = ?,
          role = 'member',
          default_closet = ?,
          profile_completed = 0,
          gender_locked = 0,
          gender = NULL,
          age_group = NULL,
          age = NULL,
          height_cm = NULL,
          weight_kg = NULL,
          personal_color = NULL,
          skin_tone_hex = NULL,
          onboarding_status = 'in_progress',
          onboarding_step = 'photo_capture',
          onboarding_steps_json = '{}',
          ai_processing_consent_at = NULL
      WHERE id = ?
    `)
    .run(ONBOARDING_DEMO_LOCKED_HASH, ONBOARDING_DEMO_CLOSET, userId);
}

/**
 * Creates the onboarding demo account if needed, then resets it to a fresh, unfinished
 * onboarding (step 1, empty closet). Returns the user row.
 */
export async function ensureFreshOnboardingDemoAccount() {
  const nowIso = new Date().toISOString();
  const updated = await db.transaction(async () => {
    const existing = await db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(ONBOARDING_DEMO_USERNAME);
    const userId = existing ? Number(existing.id) : await insertOnboardingDemoUser(nowIso);
    if (userId <= 0) return null;
    await resetOnboardingDemoUser(userId);
    await assignUserRole(db, userId, 'member');
    return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  });
  return updated || null;
}

/**
 * Quota tier to charge AI usage against: the shared onboarding demo account gets the
 * fixed demo allowance instead of its (free) subscription tier.
 * @param {{ username?: string | null } | null | undefined} userRow
 * @param {string | null | undefined} subscriptionTier
 * @returns {string | null | undefined}
 */
export function resolveQuotaTierForUser(userRow, subscriptionTier) {
  if (String(userRow?.username || '').trim() === ONBOARDING_DEMO_USERNAME) return 'demo';
  return subscriptionTier;
}
