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

// 숫자 또는 숫자 문자열에서 양의 안전한 회원 ID만 꺼낸다.
/**
 * @param {unknown} raw
 * @returns {number}
 */
export function parseConsentUserId(raw) {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return 0;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

// 여러 회원의 실시간 AI 처리 동의 여부를 쿼리 한 번으로 조회한다. 실패 시 빈 집합을 돌려준다.
/**
 * @param {{ prepare?: (sql: string) => { all: (...args: any[]) => any } } | null | undefined} db
 * @param {Iterable<unknown>} userIds
 * @returns {Promise<Set<number>>}
 */
export async function getConsentedUserIdSet(db, userIds) {
  const consented = new Set();
  if (!db || typeof db.prepare !== 'function' || !userIds) return consented;
  const uniqueIds = [];
  const seen = new Set();
  for (const raw of userIds) {
    const id = parseConsentUserId(raw);
    if (id > 0 && !seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }
  if (uniqueIds.length === 0) return consented;
  try {
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = await db
      .prepare(`SELECT id, ai_processing_consent_at FROM users WHERE id IN (${placeholders})`)
      .all(...uniqueIds);
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = parseConsentUserId(row?.id);
      if (id > 0 && hasAiProcessingConsent(row)) {
        consented.add(id);
      }
    }
    return consented;
  } catch {
    return new Set();
  }
}

// 빈 owner_user_id를 개인 단독 옷장으로만 인정할 수 있게 옷장 소유·유형 정보를 읽는다.
/**
 * @param {{ prepare?: (sql: string) => { get: (...args: any[]) => any } } | null | undefined} db
 * @param {string | null | undefined} closetKey
 * @returns {Promise<{ closetId: number; creatorUserId: number; closetType: string } | null>}
 */
export async function getClosetConsentMeta(db, closetKey) {
  const key = String(closetKey || '').trim();
  if (!key || !db || typeof db.prepare !== 'function') return null;
  try {
    const row = await db
      .prepare('SELECT id, created_by_user_id, closet_type FROM closets WHERE closet_key = ?')
      .get(key);
    if (!row) return null;
    return {
      closetId: parseConsentUserId(row.id),
      creatorUserId: parseConsentUserId(row.created_by_user_id),
      closetType: String(row.closet_type || '').trim().toLowerCase(),
    };
  } catch {
    return null;
  }
}

// 개인 옷장에 요청자 외 다른 구성원이 없는지 확인한다. 조회 실패 시 false다.
/**
 * @param {{ prepare?: (sql: string) => { get: (...args: any[]) => any } } | null | undefined} db
 * @param {{ closetId: number; creatorUserId: number; closetType: string } | null} closetMeta
 * @param {number} requesterId
 * @returns {Promise<boolean>}
 */
export async function isProvenPersonalSoloCloset(db, closetMeta, requesterId) {
  if (!closetMeta || requesterId <= 0) return false;
  if (closetMeta.closetType !== 'personal') return false;
  if (closetMeta.creatorUserId !== requesterId) return false;
  if (closetMeta.closetId <= 0 || !db || typeof db.prepare !== 'function') return false;
  try {
    const row = await db
      .prepare('SELECT COUNT(*) AS cnt FROM closet_members WHERE closet_id = ? AND user_id != ?')
      .get(closetMeta.closetId, requesterId);
    if (!row || row.cnt === undefined || row.cnt === null) return false;
    const otherCount = Number(row.cnt);
    return Number.isFinite(otherCount) && otherCount === 0;
  } catch {
    return false;
  }
}

// 다른 회원이 소유하고 동의하지 않은 옷을 쿼리 한 번으로 가려낸다.
// 소유자가 빈 옷은 요청자 단독 개인 옷장임이 확인된 경우에만 남긴다.
/**
 * @param {any} db
 * @param {{ garments: any[]; requesterUserId: unknown; closetKey: string }} opts
 * @returns {Promise<{ allowed: any[]; excludedCount: number }>}
 */
export async function filterGarmentsByOwnerConsent(db, { garments, requesterUserId, closetKey }) {
  const list = Array.isArray(garments) ? garments : [];
  if (list.length === 0) return { allowed: [], excludedCount: 0 };

  const requesterId = parseConsentUserId(requesterUserId);
  const hasOwnerless = list.some((g) => parseConsentUserId(g?.owner_user_id) === 0);
  const closetMeta = hasOwnerless ? await getClosetConsentMeta(db, closetKey) : null;
  const allowOwnerless = hasOwnerless
    ? await isProvenPersonalSoloCloset(db, closetMeta, requesterId)
    : false;

  const explicitOwners = list.map((g) => parseConsentUserId(g?.owner_user_id));
  const otherOwnerIds = explicitOwners.filter((id) => id > 0 && id !== requesterId);
  const consentedOtherIds = await getConsentedUserIdSet(db, otherOwnerIds);

  const allowed = [];
  let excludedCount = 0;
  for (let i = 0; i < list.length; i += 1) {
    const ownerId = explicitOwners[i];
    const keep =
      ownerId === 0
        ? allowOwnerless
        : ownerId === requesterId || consentedOtherIds.has(ownerId);
    if (keep) {
      allowed.push(list[i]);
    } else {
      excludedCount += 1;
    }
  }
  return { allowed, excludedCount };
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
