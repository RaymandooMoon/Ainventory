/**
 * Onboarding demo accounts.
 *
 * Since 2026-12-22 (owner decision) every press of "Try onboarding from the start" gets its own
 * temporary account (`onboarding_demo_v_<random>`, auth_provider `onboarding_demo`) with its own
 * closet, so two visitors can no longer reset each other. Temporary accounts are deleted 24 hours
 * after they were made (expired ones are swept on the next demo login). All onboarding demo
 * accounts draw AI usage from one shared pool, so the AI cost is the same as the single shared
 * account had. The older shared account (`onboarding_demo`) is no longer handed out but is kept,
 * untouched by the sweep, for sessions still open on it.
 *
 * Shared account (`onboarding_demo`):
 *
 * The opposite of `site_demo`: a regular member account whose onboarding is reset to
 * step 1 on every demo login, so anyone can walk through the setup flow from the start.
 * Each reset also clears the starter garments the previous visitor imported and the
 * AI-processing consent, so every visitor (and app reviewer) sees the consent screen.
 * Password login stays locked (non-matchable hash); the only way in is
 * POST /api/auth/onboarding-demo, which issues a short-lived session.
 */
import crypto from 'node:crypto';
import db, { computeVerificationHash } from './db.js';
import { assignUserRole } from './rbac.js';

export const ONBOARDING_DEMO_USERNAME = 'onboarding_demo';
export const ONBOARDING_DEMO_EMAIL = 'onboarding-demo@ainvtry.com';
export const ONBOARDING_DEMO_CLOSET = 'closet_onboarding_demo';
const ONBOARDING_DEMO_LOCKED_HASH = '!locked_onboarding_demo_password_login_disabled!';
export const ONBOARDING_DEMO_AUTH_PROVIDER = 'onboarding_demo';
export const ONBOARDING_DEMO_VISITOR_PREFIX = 'onboarding_demo_v_';
export const ONBOARDING_DEMO_VISITOR_TTL_MS = 24 * 60 * 60 * 1000;
/** Every onboarding demo account (shared and per visitor) counts AI usage against this one key. */
export const ONBOARDING_DEMO_QUOTA_POOL = 'onboarding_demo_pool';
const VISITOR_SUFFIX_RE = /^[a-f0-9]{16}$/;

/** True only for a per-visitor temporary account this module created. */
export function isOnboardingDemoVisitor(userRow) {
  const username = String(userRow?.username || '');
  // Accepts a users row (auth_provider) or a formatted session user (authProvider).
  const provider = String(userRow?.auth_provider ?? userRow?.authProvider ?? '');
  return (
    provider === ONBOARDING_DEMO_AUTH_PROVIDER &&
    username.startsWith(ONBOARDING_DEMO_VISITOR_PREFIX) &&
    VISITOR_SUFFIX_RE.test(username.slice(ONBOARDING_DEMO_VISITOR_PREFIX.length))
  );
}

/** The shared account or a per-visitor temporary account. */
export function isOnboardingDemoAccount(userRow) {
  return String(userRow?.username || '').trim() === ONBOARDING_DEMO_USERNAME || isOnboardingDemoVisitor(userRow);
}

/**
 * Makes a new temporary onboarding demo account for one visitor: unfinished onboarding at step 1,
 * an empty closet of its own, no AI-processing consent. Returns the user row.
 */
export async function createOnboardingDemoVisitorAccount(nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const suffix = crypto.randomBytes(8).toString('hex');
  const username = `${ONBOARDING_DEMO_VISITOR_PREFIX}${suffix}`;
  const email = `onboarding-demo-${suffix}@demo.ainvtry.invalid`;
  const closetKey = `closet_${username}`;
  const vHash = computeVerificationHash(username, email, nowIso);
  const created = await db.transaction(async () => {
    const inserted = await db
      .prepare(`
        INSERT INTO users (
          username, email, password_hash, display_name, role, auth_provider,
          default_closet, closet_name, verified_at, verification_hash,
          profile_completed, onboarding_status, onboarding_step, onboarding_steps_json, created_at
        ) VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?, ?, 0, 'in_progress', 'photo_capture', '{}', ?)
      `)
      .run(
        username,
        email,
        ONBOARDING_DEMO_LOCKED_HASH,
        '온보딩 데모',
        ONBOARDING_DEMO_AUTH_PROVIDER,
        closetKey,
        '온보딩 데모 옷장',
        nowIso,
        vHash,
        nowIso
      );
    const userId = Number(inserted?.lastInsertRowid || 0);
    if (userId <= 0) return null;
    await assignUserRole(db, userId, 'member');
    return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  });
  return created || null;
}

/**
 * Temporary onboarding demo accounts made before `nowMs - ttlMs`. Never returns the shared
 * account or any real member: it matches the visitor prefix, the demo auth provider and the
 * exact random-suffix shape, and the caller re-checks each row with isOnboardingDemoVisitor.
 */
export async function listExpiredOnboardingDemoVisitors(nowMs = Date.now(), ttlMs = ONBOARDING_DEMO_VISITOR_TTL_MS, limit = 50) {
  const cutoffIso = new Date(nowMs - ttlMs).toISOString();
  // Exact visitor shape (prefix + 16 characters) in SQL, so look-alike rows never fill the
  // LIMIT and hold back real expired visitors; anything with a linked sign-in is never swept.
  const rows = await db
    .prepare(
      `SELECT * FROM users
       WHERE auth_provider = ?
         AND substr(username, 1, ?) = ?
         AND length(username) = ?
         AND created_at < ?
         AND NOT EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = users.id)
       ORDER BY id ASC LIMIT ?`
    )
    .all(
      ONBOARDING_DEMO_AUTH_PROVIDER,
      ONBOARDING_DEMO_VISITOR_PREFIX.length,
      ONBOARDING_DEMO_VISITOR_PREFIX,
      ONBOARDING_DEMO_VISITOR_PREFIX.length + 16,
      cutoffIso,
      limit
    );
  return (rows || []).filter(isOnboardingDemoVisitor);
}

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

async function deleteOptionalDemoRows(sql, param) {
  try {
    const run = () => db.prepare(sql).run(param);
    if (typeof db.transaction === 'function') await db.transaction(run);
    else await run();
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code === '42P01' || /no such table/i.test(msg)) return;
    throw err;
  }
}

async function resetOnboardingDemoUser(userId) {
  await deleteOptionalDemoRows('DELETE FROM garment_life_events WHERE closet_owner = ?', ONBOARDING_DEMO_CLOSET);
  await db.prepare('DELETE FROM garments WHERE closet_owner = ?').run(ONBOARDING_DEMO_CLOSET);
  await deleteOptionalDemoRows('DELETE FROM pickup_requests WHERE user_id = ?', userId);
  await deleteOptionalDemoRows('DELETE FROM pickup_consent WHERE user_id = ?', userId);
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
  if (isOnboardingDemoAccount(userRow)) return 'demo';
  return subscriptionTier;
}

/**
 * Key that AI usage is counted under: every onboarding demo account shares one pool (so
 * per-visitor accounts don't multiply the demo allowance); everyone else counts as themselves.
 * @param {{ id?: number | string; username?: string | null; auth_provider?: string | null } | null | undefined} userRow
 * @param {number | string | null | undefined} [fallbackUserId]
 * @returns {number | string}
 */
export function resolveQuotaUserIdForUser(userRow, fallbackUserId) {
  if (isOnboardingDemoAccount(userRow)) return ONBOARDING_DEMO_QUOTA_POOL;
  return userRow?.id ?? fallbackUserId;
}

/**
 * User id that monthly closet-chat credits are charged to: per-visitor demo accounts all use
 * the shared `onboarding_demo` row (made if missing, never reset here), so new visitors don't
 * each get a fresh monthly allowance. Everyone else is charged as themselves.
 * @returns {Promise<number>}
 */
export async function resolveCreditUserIdForUser(userRow) {
  const ownId = Number(userRow?.id);
  if (!isOnboardingDemoVisitor(userRow)) return ownId;
  const shared = await db.prepare('SELECT id FROM users WHERE username = ?').get(ONBOARDING_DEMO_USERNAME);
  if (shared) return Number(shared.id);
  const createdId = await insertOnboardingDemoUser(new Date().toISOString());
  if (createdId > 0) {
    await assignUserRole(db, createdId, 'member');
    return createdId;
  }
  const raced = await db.prepare('SELECT id FROM users WHERE username = ?').get(ONBOARDING_DEMO_USERNAME);
  return raced ? Number(raced.id) : ownId;
}

/** Same as resolveQuotaUserIdForUser when only the user id is known (e.g. a background job). */
export async function resolveQuotaUserIdForUserId(userId) {
  const row = await db.prepare('SELECT id, username, auth_provider FROM users WHERE id = ?').get(userId);
  return resolveQuotaUserIdForUser(row, userId);
}
