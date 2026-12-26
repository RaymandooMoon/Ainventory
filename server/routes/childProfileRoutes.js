/**
 * server/routes/childProfileRoutes.js
 * ---------------------------------------------------------------------------
 * Child profile ("아이 프로필") CRUD for the signed-in adult account holder.
 * Design: docs/CHILD_PROFILE_DESIGN.md · UPM-ACCT-05
 *
 * Security Invariants:
 *   - Every path answers 404 unless CHILD_PROFILES_ENABLED is on (checked per request).
 *   - Strict auth only (no guest/sample sessions); the read-only site_demo role is refused.
 *   - Owner-only: rows are always filtered by parent_user_id = req.user.id, and another
 *     parent's id answers 404 (no existence leak).
 *   - `:id` must be a UUID; bodies are allowlisted (photos/real names rejected).
 *   - At most CHILD_PROFILE_LIMIT profiles per parent; writes are rate limited.
 *   - Guardian AI consent is a separate, explicit route and needs both confirmations.
 */
import { SITE_DEMO_ROLE_CODE } from '../rbac.js';
import {
  CHILD_PROFILE_LIMIT,
  createChildProfile,
  deleteChildProfile,
  getOwnedChildProfileRow,
  isChildProfilesEnabled,
  listChildProfiles,
  normalizeChildProfileInput,
  setChildAiConsent,
  toChildProfilePayload,
  updateChildProfile,
} from '../childProfileService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_CHILD_PROFILE_WRITES_PER_WINDOW = 30;
const WRITE_WINDOW_MS = 60_000;

/**
 * @param {any} router Express router (req.user / req.userRow are set by requireAuth)
 * @param {{
 *   db: any,
 *   requireStrictUserAuth: import('express').RequestHandler,
 *   checkRateLimit: (key: string, max: number, windowMs?: number) => any,
 *   env?: Record<string, string | undefined>,
 * }} deps
 */
export function registerChildProfileRoutes(router, deps) {
  const { db, requireStrictUserAuth, checkRateLimit } = deps;
  const env = deps.env || process.env;

  const gate = (req, res, next) => {
    if (!isChildProfilesEnabled(env)) return res.status(404).json({ error: 'Not found' });
    res.setHeader('Cache-Control', 'private, no-store');
    return next();
  };

  const refuseSiteDemo = (req, res, next) => {
    if (req.user?.role === SITE_DEMO_ROLE_CODE) {
      return res.status(403).json({
        error: '사이트 데모 계정에서는 아이 프로필을 사용할 수 없습니다.',
        code: 'PERMISSION_DENIED',
      });
    }
    return next();
  };

  const limitWrites = async (req, res, next) => {
    const outcome = await checkRateLimit(
      `child-profile-write:${req.user.id}`,
      MAX_CHILD_PROFILE_WRITES_PER_WINDOW,
      WRITE_WINDOW_MS
    );
    if (outcome && outcome.allowed === false) {
      res.setHeader('Retry-After', String(outcome.retryAfterSec || 60));
      return res.status(429).json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
    }
    return next();
  };

  const validateId = (req, res, next) => {
    if (!UUID_RE.test(String(req.params.id || ''))) {
      return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    }
    return next();
  };

  const base = [gate, requireStrictUserAuth, refuseSiteDemo];
  const write = [...base, limitWrites];

  router.get('/child-profiles', ...base, async (req, res) => {
    const profiles = await listChildProfiles(db, req.user.id);
    return res.json({ ok: true, profiles, limit: CHILD_PROFILE_LIMIT });
  });

  router.post('/child-profiles', ...write, async (req, res) => {
    const parsed = normalizeChildProfileInput(req.body, { partial: false });
    if (!parsed.ok) return res.status(400).json({ error: parsed.error, code: parsed.code });
    const created = await createChildProfile(db, req.user.id, parsed.fields);
    if (created.limitReached) {
      return res.status(409).json({
        error: `아이 프로필은 최대 ${CHILD_PROFILE_LIMIT}개까지 만들 수 있습니다.`,
        code: 'CHILD_PROFILE_LIMIT',
      });
    }
    const row = await getOwnedChildProfileRow(db, req.user.id, created.id);
    if (!row) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    return res.status(201).json({ ok: true, profile: toChildProfilePayload(row) });
  });

  router.get('/child-profiles/:id', ...base, validateId, async (req, res) => {
    const row = await getOwnedChildProfileRow(db, req.user.id, req.params.id);
    if (!row) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    return res.json({ ok: true, profile: toChildProfilePayload(row) });
  });

  router.patch('/child-profiles/:id', ...write, validateId, async (req, res) => {
    const parsed = normalizeChildProfileInput(req.body, { partial: true });
    if (!parsed.ok) return res.status(400).json({ error: parsed.error, code: parsed.code });
    const updated = await updateChildProfile(db, req.user.id, req.params.id, parsed.fields);
    if (!updated.ok) {
      if (updated.missingAge) {
        return res.status(400).json({ error: '생년월 또는 연령대 중 하나는 남겨 두어야 합니다.' });
      }
      return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    }
    return res.json({ ok: true, profile: toChildProfilePayload(updated.row) });
  });

  router.delete('/child-profiles/:id', ...write, validateId, async (req, res) => {
    const deleted = await deleteChildProfile(db, req.user.id, req.params.id);
    if (!deleted) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    return res.json({ ok: true, deleted: true });
  });

  // Guardian's separate, per-child consent to send this child's data to Google Gemini.
  router.put('/child-profiles/:id/ai-consent', ...write, validateId, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.guardianConfirmed !== true || body.overseasTransferAcknowledged !== true) {
      return res.status(400).json({
        error: '법정대리인 확인과 국외 이전 안내 확인이 모두 필요합니다.',
        code: 'CHILD_AI_CONSENT_INCOMPLETE',
      });
    }
    const current = await getOwnedChildProfileRow(db, req.user.id, req.params.id);
    if (!current) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    // The adult's own AI consent (users.ai_processing_consent_at) comes first.
    const userRow = req.userRow || {};
    if (!userRow.ai_processing_consent_at) {
      return res.status(409).json({
        error: '먼저 본인의 AI 처리 동의가 필요합니다.',
        code: 'ADULT_AI_CONSENT_REQUIRED',
      });
    }
    const updated = await setChildAiConsent(db, req.user.id, req.params.id, true);
    if (!updated) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    const row = await getOwnedChildProfileRow(db, req.user.id, req.params.id);
    if (!row) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    return res.json({ ok: true, profile: toChildProfilePayload(row) });
  });

  router.delete('/child-profiles/:id/ai-consent', ...write, validateId, async (req, res) => {
    const current = await getOwnedChildProfileRow(db, req.user.id, req.params.id);
    if (!current) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    const updated = await setChildAiConsent(db, req.user.id, req.params.id, false);
    if (!updated) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    const row = await getOwnedChildProfileRow(db, req.user.id, req.params.id);
    if (!row) return res.status(404).json({ error: '아이 프로필을 찾을 수 없습니다.' });
    return res.json({ ok: true, profile: toChildProfilePayload(row) });
  });
}
