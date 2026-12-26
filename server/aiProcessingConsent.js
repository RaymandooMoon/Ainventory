/**
 * server/aiProcessingConsent.js
 *
 * One-time consent before a user's own photo (face included), body measurements or
 * profile reach Google's Gemini models (Gemini API, or Vertex AI when configured).
 * App Store Guideline 5.1.2(i) / docs/STORE_SUBMISSION_CHECKLIST.md §8-3.
 *
 * Stored as `users.ai_processing_consent_at` (ISO timestamp, NULL = not given / withdrawn).
 *
 * Who is gated:
 * - Signed-in accounts (members, admins, the shared `onboarding_demo` account): need consent.
 * - Unauthenticated sample-closet guests (`X-Demo-Mode: sample`, no account): there is no
 *   account to record consent on, and they never upload their own photo or measurements —
 *   the sample closet runs on a fixed sample model. In production the VTON auth gate already
 *   refuses guests before any Gemini call (AUTH_REQUIRED_FOR_VTON), so they are not gated here;
 *   gating them would only break the local/mock sample demo.
 */

export const AI_CONSENT_REQUIRED_CODE = 'AI_CONSENT_REQUIRED';
export const AI_CONSENT_REQUIRED_STATUS = 428;

/**
 * @param {{ ai_processing_consent_at?: string | null } | null | undefined} userRow
 * @returns {boolean}
 */
export function hasAiProcessingConsent(userRow) {
  return Boolean(String(userRow?.ai_processing_consent_at || '').trim());
}

// 지금 DB에서 회원의 AI 처리 동의 시각을 다시 읽는다. 회원이 없으면 false다.
/**
 * @param {{ prepare?: (sql: string) => { get: (...args: any[]) => any } } | null | undefined} db
 * @param {number | string | null | undefined} userId
 * @returns {Promise<boolean>}
 */
export async function hasLiveAiProcessingConsent(db, userId) {
  if (!db || typeof db.prepare !== 'function') return false;
  if (userId === null || userId === undefined) return false;
  if (typeof userId === 'number' && !Number.isFinite(userId)) return false;
  if (typeof userId === 'string' && !userId.trim()) return false;
  try {
    const row = await db
      .prepare('SELECT ai_processing_consent_at FROM users WHERE id = ?')
      .get(userId);
    return hasAiProcessingConsent(row);
  } catch {
    return false;
  }
}

// AI 처리 동의가 없거나 철회되었을 때 쓰는 오류다.
export class AiConsentRequiredError extends Error {
  /**
   * @param {string} [message]
   */
  constructor(message) {
    super(message || 'AI 처리 동의가 필요합니다. 동의 후 다시 시도해 주세요.');
    this.name = 'AiConsentRequiredError';
    this.code = AI_CONSENT_REQUIRED_CODE;
    this.reason = AI_CONSENT_REQUIRED_CODE;
    this.status = AI_CONSENT_REQUIRED_STATUS;
    this.statusCode = AI_CONSENT_REQUIRED_STATUS;
  }
}

// AI 처리 동의 필요 오류 인스턴스를 만든다.
/**
 * @param {string} [message]
 * @returns {AiConsentRequiredError}
 */
export function createAiConsentRequiredError(message) {
  return new AiConsentRequiredError(message);
}

// AI 처리 동의 거부 오류인지 확인한다.
/**
 * @param {unknown} err
 * @returns {boolean}
 */
export function isAiConsentRequiredError(err) {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof AiConsentRequiredError) return true;
  /** @type {{ code?: unknown; reason?: unknown }} */
  const candidate = err;
  return (
    candidate.code === AI_CONSENT_REQUIRED_CODE ||
    candidate.reason === AI_CONSENT_REQUIRED_CODE
  );
}

/**
 * Standard refusal body for a Gemini path the user has not consented to.
 */
export function buildAiConsentRequiredBody() {
  return {
    ok: false,
    error: AI_CONSENT_REQUIRED_CODE,
    code: AI_CONSENT_REQUIRED_CODE,
    message: 'AI 처리 동의가 필요합니다. 동의 후 다시 시도해 주세요.',
  };
}

/**
 * Mounts POST /auth/ai-consent  { granted: boolean }.
 * Same guards as other profile writes: a real signed-in account with `profile:write`
 * (sample guests and the read-only site demo are refused).
 */
export function mountAiConsentRoutes(router, { db, requireStrictUserAuth, requirePermission, formatUserPayload }) {
  router.post(
    '/auth/ai-consent',
    requireStrictUserAuth,
    requirePermission('profile:write'),
    async (req, res, next) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        if (typeof body.granted !== 'boolean') {
          return res.status(400).json({
            ok: false,
            error: 'granted(boolean) 값이 필요합니다.',
            code: 'INVALID_CONSENT_PAYLOAD',
          });
        }
        const consentAt = body.granted ? new Date().toISOString() : null;
        await db
          .prepare('UPDATE users SET ai_processing_consent_at = ? WHERE id = ?')
          .run(consentAt, req.user.id);
        const updated = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
        res.setHeader('Cache-Control', 'no-store');
        return res.json({
          ok: true,
          aiProcessingConsentAt: consentAt,
          user: await formatUserPayload(updated),
        });
      } catch (err) {
        return next(err);
      }
    }
  );
}
