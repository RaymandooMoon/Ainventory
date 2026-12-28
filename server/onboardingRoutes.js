import { BODY_LIMITS, validateBodyMeasurementInput } from '../src/shared/bodyLimits.js';
import { starterMeasurement } from '../src/shared/starterStyleCatalog.js';
import {
  classifyInBodyType,
  getDefaultBodyFatPctForDemographic,
  normalizeInBodyTypeKey,
} from '../src/shared/inbodyBodyType.js';
import {
  STARTER_CAPSULE_NOTE_TAG,
  getDefaultBodyStatsForDemographic,
  getStarterStyleMeta,
  normalizeOnboardingAgeGroup,
  normalizeOnboardingStepKey,
  normalizeStarterStyleKey,
  parseOnboardingStepsJson,
  selectStarterCapsule6,
} from '../src/shared/onboardingStarterCapsule.js';
import { checkAndConsumeAiQuota, refundAiQuotaUnit } from './aiQuotaService.js';
import { resolveQuotaUserIdForUser } from './onboardingDemoAccount.js';
import { normalizeHandednessConfig } from './db.js';
import { getServerGeminiClient } from './geminiClient.js';
import { AI_CONSENT_REQUIRED_CODE, hasAiProcessingConsent } from './aiProcessingConsent.js';
import { normalizeBodyShapeKey } from './wardrobeStatsAndGenerator.js';
import {
  buildClosetWriteOptions,
  createClosetAccessRevokedError,
  OWN_STARTER_ROW_SQL,
  withClosetWrite,
} from './closetService.js';
import { recordGeminiUsage } from './geminiUsageTelemetry.js';

/** Every step save writes all fields, so saves of one member run one after another. */
function lockedUserSql(db) {
  return `SELECT * FROM users WHERE id = ?${db?.dialect === 'postgres' ? ' FOR UPDATE' : ''}`;
}

const MAX_ONBOARDING_PHOTO_DATA_URL_LEN = 3_800_000;
const PHOTO_DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const ONBOARDING_PHOTO_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const ONBOARDING_PHOTO_RATE_MAX = 10;
const MAX_ONBOARDING_RATE_BUCKETS = 2048;
export const BODY_ESTIMATE_HEIGHT_MIN_CM = BODY_LIMITS.heightCm.min;
export const BODY_ESTIMATE_HEIGHT_MAX_CM = BODY_LIMITS.heightCm.max;
export const BODY_ESTIMATE_WEIGHT_MIN_KG = BODY_LIMITS.weightKg.min;
export const BODY_ESTIMATE_WEIGHT_MAX_KG = BODY_LIMITS.weightKg.max;
export const BODY_ESTIMATE_MIN_CONFIDENCE = 0.6;

function parseBoundedNumber(raw, min, max) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Number(Math.max(min, Math.min(max, n)).toFixed(1));
}

/**
 * @param {unknown} raw
 * @param {number} min
 * @param {number} max
 * @returns {number | null}
 */
function parseStrictBoundedInt(raw, min, max) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n);
}

/**
 * Parses a raw confidence value into an unrounded [0, 1] score so threshold checks
 * never promote sub-threshold values (e.g. 0.599 -> 0.60) via rounding.
 *
 * @param {unknown} raw
 * @returns {number | null}
 */
function parseBodyEstimateConfidence(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 1) return null;
    return raw;
  }
  if (typeof raw === 'string') {
    const token = raw.trim().toLowerCase();
    if (!token) return null;
    if (token === 'high') return 0.85;
    if (token === 'medium') return 0.65;
    if (token === 'low') return 0.25;
    const parsed = Number(token);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
      return parsed;
    }
  }
  return null;
}

/**
 * @param {number | null} score
 * @returns {'high' | 'medium' | 'low'}
 */
function confidenceScoreToLabel(score) {
  if (typeof score === 'number' && Number.isFinite(score)) {
    if (score >= 0.78) return 'high';
    if (score >= BODY_ESTIMATE_MIN_CONFIDENCE) return 'medium';
  }
  return 'low';
}

/**
 * Validates a Gemini height/weight estimate from an onboarding photo.
 * Returns `{ heightCm, weightKg, confidence }` only when the photo shows the full body,
 * confidence meets the threshold, and values fall within BODY_LIMITS (100-230 cm, 30-200 kg).
 *
 * @param {any} raw
 * @returns {{ heightCm: number; weightKg: number; confidence: number } | null}
 */
export function sanitizeBodyMeasurementEstimate(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.bodyVisible === false) return null;

  const scope = String(raw.photoScope ?? '').trim().toLowerCase();
  if (scope !== 'full_body') return null;

  const rawConfidence = parseBodyEstimateConfidence(
    raw.bodyConfidence ?? raw.heightWeightConfidence ?? raw.confidence
  );
  if (rawConfidence === null || rawConfidence < BODY_ESTIMATE_MIN_CONFIDENCE) return null;

  const heightCm = parseStrictBoundedInt(
    raw.heightCm ?? raw.estimatedHeightCm,
    BODY_ESTIMATE_HEIGHT_MIN_CM,
    BODY_ESTIMATE_HEIGHT_MAX_CM
  );
  const weightKg = parseStrictBoundedInt(
    raw.weightKg ?? raw.estimatedWeightKg,
    BODY_ESTIMATE_WEIGHT_MIN_KG,
    BODY_ESTIMATE_WEIGHT_MAX_KG
  );
  if (heightCm === null || weightKg === null) return null;

  return { heightCm, weightKg, confidence: Number(rawConfidence.toFixed(2)) };
}

function starterBodyProfile(input, userRow) {
  return {
    heightCm:
      starterMeasurement(
        input.heightCm ?? input.height_cm,
        BODY_LIMITS.heightCm.min,
        BODY_LIMITS.heightCm.max
      ) ??
      starterMeasurement(userRow.height_cm, BODY_LIMITS.heightCm.min, BODY_LIMITS.heightCm.max),
    weightKg:
      starterMeasurement(
        input.weightKg ?? input.weight_kg,
        BODY_LIMITS.weightKg.min,
        BODY_LIMITS.weightKg.max
      ) ??
      starterMeasurement(userRow.weight_kg, BODY_LIMITS.weightKg.min, BODY_LIMITS.weightKg.max),
    bodyShape:
      normalizeBodyShapeKey(input.bodyShape ?? input.body_shape) ?? normalizeBodyShapeKey(userRow.body_shape),
  };
}

function normalizeBinaryGender(raw) {
  const token = String(raw || '').trim().toLowerCase();
  if (token === 'male' || token === 'female') return token;
  return null;
}

function isGenderLockEnforcedUser(userRow) {
  if (!userRow) return false;
  const role = String(userRow.role || '').trim();
  const username = String(userRow.username || '').trim().toLowerCase();
  if (role === 'site_demo' || role === 'admin') return false;
  if (username === 'husband' || username === 'wife' || username === 'admin' || username === 'site_demo') {
    return false;
  }
  return true;
}

function extractJsonObject(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

const DATA_URL_IMAGE_RE = /data:image\/[^\s"'`<>)}\]]+/gi;
const STANDALONE_BASE64_RE = /[A-Za-z0-9+/=]{32,}/g;

/**
 * Redacts image data URLs and standalone Base64 payloads before logging analyzer errors.
 *
 * @param {unknown} err
 * @returns {string}
 */
export function sanitizeOnboardingErrorMessage(err) {
  if (!(err instanceof Error)) return 'unknown error';
  return String(err.message || '')
    .replace(DATA_URL_IMAGE_RE, '[redacted-image]')
    .replace(STANDALONE_BASE64_RE, '[redacted-base64]')
    .slice(0, 200);
}

/**
 * Runs the photo pre-analysis; any failure falls back to the hint/default estimate
 * (returns null) but leaves a trace of why the AI pass failed.
 */
async function runOnboardingPhotoAnalyzer(analyzerFn, input) {
  try {
    const raw = await analyzerFn(input);
    if (!raw || typeof raw !== 'object') {
      console.warn('[onboarding] photo pre-analysis returned no estimate (no Gemini client or unparseable reply)');
      return null;
    }
    return raw;
  } catch (err) {
    console.warn(
      '[onboarding] photo pre-analysis failed:',
      sanitizeOnboardingErrorMessage(err)
    );
    return null;
  }
}

// Same vision model the VTON quality check uses.
const ONBOARDING_PHOTO_GEMINI_MODEL = 'gemini-3.1-flash-lite';

async function analyzeOnboardingPhotoWithGemini({ mimeType, base64Data, hintGender, hintAgeGroup }) {
  const client = getServerGeminiClient();
  if (!client) {
    return null;
  }

  const prompt = [
    'You are an objective fashion tailoring assistant estimating initial apparel-fitting parameters from a single user photo.',
    'Analyze the primary person in the photo and return STRICT JSON ONLY (no markdown, no commentary) with these exact keys:',
    '{',
    '  "gender": "male" | "female" | null,',
    '  "ageGroup": "10s" | "20s" | "30s" | "40s" | "50s" | "60s" | null,',
    '  "heightCm": number | null,',
    '  "weightKg": number | null,',
    '  "estimatedBodyFatPct": number | null,',
    '  "inbodyType": "athlete" | "muscular" | "muscular_slim" | "slim" | "lean" | "slightly_lean" | "balanced" | "chubby" | "skinny_fat" | "obese" | null,',
    '  "photoScope": "face_only" | "upper_body" | "full_body" | "no_person",',
    '  "confidence": number,',
    '  "summaryKo": "1 short neutral Korean tailoring sentence (under 36 chars, respectful)",',
    '  "summaryEn": "1 short neutral English tailoring sentence (under 70 chars, respectful)"',
    '}',
    'Guidelines:',
    `- Estimate heightCm (${BODY_LIMITS.heightCm.min}-${BODY_LIMITS.heightCm.max}) and weightKg (${BODY_LIMITS.weightKg.min}-${BODY_LIMITS.weightKg.max}) ONLY when the full body is visible (photoScope="full_body").`,
    '- If the photo is upper-body only, a passport/ID-style head shot, face-only close-up, heavily occluded, blurry, or no body is visible, set photoScope="upper_body" / "face_only" / "no_person" accordingly, heightCm=null, weightKg=null, and confidence<=0.3. Never invent demographic averages.',
    '- Set confidence as a decimal from 0.0 to 1.0 reflecting how reliably heightCm and weightKg can be estimated from visible full-body proportions (>=0.75 clear full-body, 0.6-0.75 mostly clear full-body, <0.5 upper-body/cropped/face-only/ambiguous).',
    '- Male InBody bodyFatPct bands: <10% very low, 10-15% low/athletic, 15-20% balanced, >=20% higher.',
    '- Female InBody bodyFatPct bands: <18% very low, 18-23% low/athletic, 23-28% balanced, >=28% higher.',
    hintGender ? `- Account hint gender (only fallback if visually ambiguous): ${hintGender}` : '',
    hintAgeGroup ? `- Account hint ageGroup (only fallback if visually ambiguous): ${hintAgeGroup}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('Gemini photo pre-analysis timed out')), 12000);
  });

  const apiPromise = client.models.generateContent({
    model: ONBOARDING_PHOTO_GEMINI_MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
              data: base64Data,
            },
          },
        ],
      },
    ],
    config: {
      temperature: 0.15,
      responseMimeType: 'application/json',
    },
  });

  const response = await Promise.race([apiPromise, timeoutPromise]);
  recordGeminiUsage({ feature: 'onboarding_photo_analyze', model: ONBOARDING_PHOTO_GEMINI_MODEL, response });
  const text =
    typeof response?.text === 'string'
      ? response.text
      : response?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return extractJsonObject(text);
}

/**
 * @param {any} router
 * @param {{
 *   db: any;
 *   saveServerProfileConfig: (...args: any[]) => any;
 *   formatUserPayload: (...args: any[]) => any;
 *   requireStrictUserAuth: any;
 *   requirePermission: any;
 *   resolveAuthorizedClosets: (...args: any[]) => any;
 *   resolveManifestSlotAndGlb: (...args: any[]) => any;
 *   parseGarmentRow: (...args: any[]) => any;
 *   onboardingPhotoAnalyzer?: ((args: any) => Promise<any>) | null;
 *   photoRateWindowMs?: number;
 *   photoRateMax?: number;
 * }} deps
 */
export function mountOnboardingRoutes(
  router,
  {
    db,
    saveServerProfileConfig,
    formatUserPayload,
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    resolveManifestSlotAndGlb,
    parseGarmentRow,
    onboardingPhotoAnalyzer = null,
    photoRateWindowMs = ONBOARDING_PHOTO_RATE_WINDOW_MS,
    photoRateMax = ONBOARDING_PHOTO_RATE_MAX,
  }
) {
  /** @type {Map<string, { windowStart: number; count: number; lastAt: number }>} */
  const photoRateBuckets = new Map();

  /** Lock order as in account deletion: users -> members -> garments. */
  function writeStarterItems(req, closetKey, run) {
    return db.transaction(async (tx) => {
      const conn = tx || db;
      const lockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const member = await conn
        .prepare(`SELECT id FROM users WHERE id = ?${lockClause}`)
        .get(req.user.id);
      // The account may have been deleted since the request was let in.
      if (!member) throw createClosetAccessRevokedError();
      return withClosetWrite(
        db,
        buildClosetWriteOptions(req, closetKey, 'editor', { tx: conn, skipMembershipCheck: false }),
        run
      );
    });
  }

  function sweepPhotoRateBuckets(nowMs) {
    if (photoRateBuckets.size > 256) {
      for (const [key, entry] of photoRateBuckets.entries()) {
        if (nowMs - entry.windowStart > photoRateWindowMs) {
          photoRateBuckets.delete(key);
        }
      }
    }
    while (photoRateBuckets.size >= MAX_ONBOARDING_RATE_BUCKETS) {
      const oldestKey = photoRateBuckets.keys().next().value;
      if (oldestKey === undefined) break;
      photoRateBuckets.delete(oldestKey);
    }
  }

  function checkPhotoRateLimit(keys) {
    const nowMs = Date.now();
    sweepPhotoRateBuckets(nowMs);
    const activeEntries = [];
    for (const key of keys) {
      const entry = photoRateBuckets.get(key);
      if (entry && nowMs - entry.windowStart <= photoRateWindowMs) {
        if (entry.count >= photoRateMax) {
          const retryAfterSec = Math.max(
            1,
            Math.ceil((entry.windowStart + photoRateWindowMs - nowMs) / 1000)
          );
          return { allowed: false, retryAfterSec };
        }
        activeEntries.push({ key, entry });
      } else {
        activeEntries.push({ key, entry: null });
      }
    }
    for (const { key, entry } of activeEntries) {
      photoRateBuckets.set(
        key,
        entry
          ? { windowStart: entry.windowStart, count: entry.count + 1, lastAt: nowMs }
          : { windowStart: nowMs, count: 1, lastAt: nowMs }
      );
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  // 0. Ephemeral Photo-First AI Demographic & InBody Pre-Analysis (ZERO server/GCS/DB image storage!)
  router.post(
    '/auth/onboarding/analyze-photo',
    requireStrictUserAuth,
    requirePermission('profile:write'),
    async (req, res) => {
      const clientIp = String(req.ip || req.socket?.remoteAddress || 'local')
        .trim()
        .slice(0, 96);
      const rateCheck = checkPhotoRateLimit([
        `onboarding:photo:user:${req.user.id}`,
        `onboarding:photo:ip:${clientIp}`,
      ]);
      if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
        return res.status(429).json({
          ok: false,
          error: 'RATE_LIMITED',
          code: 'RATE_LIMITED',
          retryAfterSec: rateCheck.retryAfterSec,
          message: `사진 분석 요청이 너무 많습니다. ${rateCheck.retryAfterSec}초 후 다시 시도해 주세요.`,
        });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const rawDataUrl = String(body.imageDataUrl || '').trim();
      if (!rawDataUrl || rawDataUrl.length > MAX_ONBOARDING_PHOTO_DATA_URL_LEN) {
        return res.status(400).json({
          ok: false,
          error: '사진 형식이 올바르지 않거나 용량이 너무 큽니다.',
          code: 'INVALID_PHOTO_PAYLOAD',
        });
      }
      const match = rawDataUrl.match(PHOTO_DATA_URL_RE);
      if (!match) {
        return res.status(400).json({
          ok: false,
          error: 'JPEG, PNG 또는 WebP 이미지만 분석할 수 있습니다.',
          code: 'UNSUPPORTED_PHOTO_FORMAT',
        });
      }
      const [, mimeType, base64Data] = match;

      const userRow = (await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) || {};
      // No AI-processing consent: never send the photo to Gemini. Answer with the same
      // non-AI estimate (hints + demographic defaults) and say why, so the client can
      // keep going with manual entry instead of failing.
      let consentGiven = hasAiProcessingConsent(userRow);
      const quotaUserId = resolveQuotaUserIdForUser(userRow, req.user.id);
      let quotaConsumed = false;
      if (consentGiven) {
        const quota = await checkAndConsumeAiQuota(db, {
          userId: quotaUserId,
          role: req.user.role || userRow.role || 'member',
          feature: 'onboarding_vision',
          units: 1,
        });
        if (!quota.allowed) {
          return res.status(429).json({
            ok: false,
            error: 'DAILY_ONBOARDING_QUOTA_EXCEEDED',
            code: 'DAILY_ONBOARDING_QUOTA_EXCEEDED',
            used: quota.used,
            limit: quota.limit,
            remaining: quota.remaining,
            resetAtIso: quota.resetAtIso,
            message: '오늘 사진 분석 이용 한도에 도달했습니다. 내일 다시 이용해 주세요.',
          });
        }
        quotaConsumed = true;
      }

      const enforceLock = isGenderLockEnforcedUser(userRow);
      const lockedGender =
        enforceLock && Boolean(userRow.gender_locked) ? normalizeBinaryGender(userRow.gender) : null;
      const hintGender =
        lockedGender ||
        normalizeBinaryGender(body.hintGender) ||
        normalizeBinaryGender(userRow.gender);
      const hintAgeGroup =
        normalizeOnboardingAgeGroup(body.hintAgeGroup) ||
        normalizeOnboardingAgeGroup(userRow.age_group, userRow.age);
      const hintBodyFatPct =
        parseBoundedNumber(body.hintBodyFatPct ?? body.hint_body_fat_pct, 4, 55) ??
        parseBoundedNumber(userRow.body_fat_pct, 4, 55);

      // Re-check live AI consent in the database right before the Gemini call so a
      // withdrawal after the initial read or quota reservation still stops the call.
      if (consentGiven) {
        const latestConsentRow = await db
          .prepare('SELECT ai_processing_consent_at FROM users WHERE id = ?')
          .get(req.user.id);
        if (!hasAiProcessingConsent(latestConsentRow)) {
          consentGiven = false;
          if (quotaConsumed) {
            await refundAiQuotaUnit(db, {
              userId: quotaUserId,
              feature: 'onboarding_vision',
              units: 1,
              reason: 'ai_consent_withdrawn',
            }).catch(() => {});
          }
        }
      }

      const analyzerFn =
        typeof onboardingPhotoAnalyzer === 'function'
          ? onboardingPhotoAnalyzer
          : analyzeOnboardingPhotoWithGemini;
      const aiRaw = consentGiven
        ? await runOnboardingPhotoAnalyzer(analyzerFn, {
            mimeType,
            base64Data,
            hintGender,
            hintAgeGroup,
          })
        : null;
      const analyzedByAi = Boolean(aiRaw && typeof aiRaw === 'object');
      const bodyEstimate = analyzedByAi ? sanitizeBodyMeasurementEstimate(aiRaw) : null;

      const aiGender = bodyEstimate ? normalizeBinaryGender(aiRaw?.gender) : null;
      const aiAgeGroup = bodyEstimate ? normalizeOnboardingAgeGroup(aiRaw?.ageGroup) : null;
      const aiBodyFatPct = bodyEstimate ? parseBoundedNumber(aiRaw?.estimatedBodyFatPct, 6, 44) : null;

      const resolvedGender = lockedGender || aiGender || hintGender || 'male';
      const resolvedAgeGroup = aiAgeGroup || hintAgeGroup || '30s';
      const demoDefaults = getDefaultBodyStatsForDemographic(resolvedGender, resolvedAgeGroup);
      const defaultBf = getDefaultBodyFatPctForDemographic(resolvedGender, resolvedAgeGroup);

      const previewBodyFatPct = aiBodyFatPct ?? defaultBf;
      const explicitInbody = bodyEstimate ? normalizeInBodyTypeKey(aiRaw?.inbodyType) : null;

      const inbody = classifyInBodyType({
        gender: resolvedGender,
        heightCm: bodyEstimate?.heightCm ?? demoDefaults.heightCm,
        weightKg: bodyEstimate?.weightKg ?? demoDefaults.weightKg,
        bodyFatPct: previewBodyFatPct,
        ageGroup: resolvedAgeGroup,
        explicitInBodyKey: explicitInbody,
      });

      const normalizedPhotoScope = String(aiRaw?.photoScope ?? '').trim().toLowerCase();
      const photoScope = ['face_only', 'upper_body', 'full_body', 'no_person'].includes(
        normalizedPhotoScope
      )
        ? normalizedPhotoScope
        : 'face_only';
      const rawConfidenceScore = analyzedByAi
        ? parseBodyEstimateConfidence(
            aiRaw?.bodyConfidence ?? aiRaw?.heightWeightConfidence ?? aiRaw?.confidence
          )
        : 0;
      const confidence = bodyEstimate ? confidenceScoreToLabel(rawConfidenceScore) : 'low';

      const estimated = {
        gender: Boolean(aiGender),
        ageGroup: Boolean(aiAgeGroup),
        heightCm: Boolean(bodyEstimate),
        weightKg: Boolean(bodyEstimate),
        bodyFatPct: aiBodyFatPct !== null,
      };

      return res.json({
        ok: true,
        analyzedByAi,
        storedOnServer: false,
        ...(consentGiven ? {} : { aiSkippedReason: AI_CONSENT_REQUIRED_CODE }),
        bodyEstimate,
        estimate: {
          gender: lockedGender || aiGender || hintGender || null,
          genderLocked: Boolean(lockedGender),
          ageGroup: aiAgeGroup ?? hintAgeGroup ?? null,
          heightCm: bodyEstimate ? bodyEstimate.heightCm : null,
          weightKg: bodyEstimate ? bodyEstimate.weightKg : null,
          bodyFatPct: aiBodyFatPct ?? hintBodyFatPct ?? null,
          bmi: inbody.bmi,
          inbodyType: inbody.key,
          inbodyCellId: inbody.cellId,
          inbodyLabelKo: inbody.labelKo,
          inbodyLabelEn: inbody.labelEn,
          bodyShape: inbody.canonicalBodyShape,
          photoScope,
          confidence,
          confidenceScore: bodyEstimate ? bodyEstimate.confidence : (rawConfidenceScore ?? 0),
          estimated,
          summaryKo:
            bodyEstimate && typeof aiRaw?.summaryKo === 'string' && aiRaw.summaryKo.trim()
              ? aiRaw.summaryKo.trim().slice(0, 80)
              : bodyEstimate
                ? inbody.summaryKo
                : '이 사진만으로는 키와 몸무게를 추정하기 어려워요. 직접 입력해 주세요.',
          summaryEn:
            bodyEstimate && typeof aiRaw?.summaryEn === 'string' && aiRaw.summaryEn.trim()
              ? aiRaw.summaryEn.trim().slice(0, 120)
              : bodyEstimate
                ? inbody.summaryEn
                : "Couldn't estimate height and weight from this photo. Please type them in.",
        },
      });
    }
  );

  // 1. Progressive Onboarding Step Update (atomic photo/body/inbody/skin persistence + permanent gender lock)
  router.patch(
    '/auth/onboarding',
    requireStrictUserAuth,
    requirePermission('profile:write'),
    async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const incomingGender = normalizeBinaryGender(body.gender);
      const lockGender = Boolean(body.lockGender ?? body.lock_gender);
      const incomingAgeGroup = normalizeOnboardingAgeGroup(
        body.ageGroup ?? body.age_group,
        body.age
      );
      const incomingAge = parseBoundedNumber(body.age, 8, 105);
      const heightCheck = validateBodyMeasurementInput(
        'heightCm',
        body.heightCm ?? body.height_cm
      );
      if (!heightCheck.ok) {
        return res.status(400).json({
          ok: false,
          error: heightCheck.message,
          errorEn: heightCheck.messageEn,
          code: heightCheck.code,
        });
      }
      const weightCheck = validateBodyMeasurementInput(
        'weightKg',
        body.weightKg ?? body.weight_kg
      );
      if (!weightCheck.ok) {
        return res.status(400).json({
          ok: false,
          error: weightCheck.message,
          errorEn: weightCheck.messageEn,
          code: weightCheck.code,
        });
      }
      const incomingHeight = heightCheck.value;
      const incomingWeight = weightCheck.value;
      const incomingBodyFatPct = parseBoundedNumber(body.bodyFatPct ?? body.body_fat_pct, 4, 55);
      const incomingInbodyKey = normalizeInBodyTypeKey(body.inbodyType ?? body.inbody_type);
      const rawBodyShape = body.bodyShape ?? body.body_shape;
      const incomingBodyShape =
        rawBodyShape !== undefined ? normalizeBodyShapeKey(rawBodyShape) : undefined;
      const incomingPersonalColor = String(body.personalColor ?? body.personal_color ?? '')
        .trim()
        .slice(0, 40);
      const incomingSkinHex = String(body.skinToneHex ?? body.skin_tone_hex ?? '')
        .trim()
        .slice(0, 16);
      const rawHandedness = body.handedness ?? body.dominantHand ?? body.dominant_hand;

      const requestedStatus = String(body.status || '').trim();
      const nextStatusCandidate =
        requestedStatus === 'deferred' || requestedStatus === 'in_progress'
          ? requestedStatus
          : null;
      const requestedStep = body.currentStep ?? body.step;
      const nextStepCandidate = requestedStep ? normalizeOnboardingStepKey(requestedStep) : null;
      const stepsPatch =
        body.stepsPatch && typeof body.stepsPatch === 'object' && !Array.isArray(body.stepsPatch)
          ? body.stepsPatch
          : {};

      const txResult = await db.transaction(async () => {
        const prevRow = await db.prepare(lockedUserSql(db)).get(req.user.id);
        if (!prevRow) {
          return { errorStatus: 404, error: '계정 정보를 찾을 수 없습니다.', code: 'USER_NOT_FOUND' };
        }

        const enforceLock = isGenderLockEnforcedUser(prevRow);
        const alreadyLocked = Boolean(prevRow.gender_locked) && enforceLock;
        if (
          alreadyLocked &&
          incomingGender &&
          prevRow.gender &&
          incomingGender !== String(prevRow.gender).toLowerCase()
        ) {
          return {
            errorStatus: 403,
            error: '성별은 최초 확정 이후 변경할 수 없습니다.',
            code: 'GENDER_LOCKED',
          };
        }

        const nextGender = alreadyLocked
          ? prevRow.gender
          : incomingGender || prevRow.gender || null;
        const nextGenderLocked =
          enforceLock && (Boolean(prevRow.gender_locked) || (lockGender && Boolean(incomingGender)))
            ? 1
            : Number(prevRow.gender_locked || 0);

        const nextAgeGroup = incomingAgeGroup || prevRow.age_group || null;
        const nextAge = incomingAge !== null ? Math.round(incomingAge) : (prevRow.age ?? null);
        const nextHeight = incomingHeight !== null ? incomingHeight : (prevRow.height_cm ?? null);
        const nextWeight = incomingWeight !== null ? incomingWeight : (prevRow.weight_kg ?? null);
        const nextBodyFat =
          incomingBodyFatPct !== null ? incomingBodyFatPct : (prevRow.body_fat_pct ?? null);

        let nextBodyShape =
          incomingBodyShape !== undefined ? incomingBodyShape : (prevRow.body_shape ?? null);
        if (
          incomingBodyShape === undefined &&
          (incomingInbodyKey || (incomingBodyFatPct !== null && nextHeight && nextWeight))
        ) {
          const derived = classifyInBodyType({
            gender: nextGender || 'male',
            heightCm: nextHeight || 174,
            weightKg: nextWeight || 74,
            bodyFatPct: nextBodyFat,
            ageGroup: nextAgeGroup || '30s',
            explicitInBodyKey: incomingInbodyKey,
          });
          nextBodyShape = derived.canonicalBodyShape;
        }

        const nextPersonalColor = incomingPersonalColor || prevRow.personal_color || null;
        const nextSkinHex = incomingSkinHex || prevRow.skin_tone_hex || null;
        const nextHandedness =
          rawHandedness !== undefined && rawHandedness !== null && rawHandedness !== ''
            ? normalizeHandednessConfig(rawHandedness, 'right')
            : normalizeHandednessConfig(prevRow.handedness, 'right');

        const mergedSteps = {
          ...parseOnboardingStepsJson(prevRow.onboarding_steps_json),
          ...stepsPatch,
        };
        const currentDbStatus = String(prevRow.onboarding_status || 'not_started');
        const nextStatus =
          currentDbStatus === 'completed'
            ? 'completed'
            : nextStatusCandidate || (currentDbStatus === 'not_started' ? 'in_progress' : currentDbStatus);
        // A late save from another tab must not take a finished guide back.
        const nextStep =
          (currentDbStatus === 'completed' ? null : nextStepCandidate) ||
          normalizeOnboardingStepKey(prevRow.onboarding_step);

        // Canonical lock order: UPDATE users FIRST, then upsert profile_configs
        await db
          .prepare(`
            UPDATE users
            SET gender = ?,
                gender_locked = ?,
                age_group = ?,
                age = ?,
                height_cm = ?,
                weight_kg = ?,
                body_shape = ?,
                body_fat_pct = ?,
                personal_color = ?,
                skin_tone_hex = ?,
                handedness = ?,
                onboarding_status = ?,
                onboarding_step = ?,
                onboarding_steps_json = ?
            WHERE id = ?
          `)
          .run(
            nextGender,
            nextGenderLocked,
            nextAgeGroup,
            nextAge,
            nextHeight,
            nextWeight,
            nextBodyShape,
            nextBodyFat,
            nextPersonalColor,
            nextSkinHex,
            nextHandedness,
            nextStatus,
            nextStep,
            JSON.stringify(mergedSteps),
            req.user.id
          );

        if (rawHandedness !== undefined && rawHandedness !== null && rawHandedness !== '') {
          await saveServerProfileConfig({
            userId: req.user.id,
            profileKey: req.headers['x-profile-key'] || body.profileKey || null,
            handedness: nextHandedness,
            skipUsersUpdate: true,
          });
        }

        const updated = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
        return { updated };
      });

      if (txResult.errorStatus) {
        return res.status(txResult.errorStatus).json({
          ok: false,
          error: txResult.error,
          code: txResult.code,
        });
      }

      return res.json({
        ok: true,
        user: await formatUserPayload(txResult.updated),
      });
    }
  );

  // 2. Preview Personalized 6-Piece Starter Capsule (supports style presets)
  router.get('/auth/onboarding/starter-capsule', requireStrictUserAuth, async (req, res) => {
    const userRow = (await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) || {};
    const prevSteps = parseOnboardingStepsJson(userRow.onboarding_steps_json);
    const personalColor = String(
      req.query?.personalColor || userRow.personal_color || 'autumn_warm'
    ).trim();
    const gender = normalizeBinaryGender(req.query?.gender || userRow.gender) || 'male';
    const ageGroup =
      normalizeOnboardingAgeGroup(req.query?.ageGroup || userRow.age_group, userRow.age) || '30s';
    const style = normalizeStarterStyleKey(
      req.query?.style || req.query?.starterStyle || prevSteps.starter_style
    );
    const styleMeta = getStarterStyleMeta(style);

    const items = selectStarterCapsule6({
      style, personalColor, gender, ageGroup,
      ...starterBodyProfile(req.query, userRow),
    });
    return res.json({
      ok: true,
      style,
      styleMeta,
      personalColor,
      gender,
      ageGroup,
      items,
    });
  });

  // 3. Import Personalized 6-Piece Starter Capsule (style-aware, idempotent, tagged for 1-tap cleanup)
  router.post(
    '/auth/onboarding/starter-capsule',
    requireStrictUserAuth,
    // Uses closet:write only; btn:closet:sample_import is for the closet sample-import button.
    requirePermission('closet:write'),
    async (req, res) => {
      const authz = resolveAuthorizedClosets(req, req.user.defaultCloset, { mode: 'write' });
      if (!authz.ok) {
        return res.status(authz.status).json({ ok: false, error: authz.error });
      }
      const closetOwner = authz.primaryCloset;
      const body = req.body && typeof req.body === 'object' ? req.body : {};

      const result = await writeStarterItems(req, closetOwner, async () => {
        const userRow = (await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) || {};
        const prevSteps = parseOnboardingStepsJson(userRow.onboarding_steps_json);
        const personalColor = String(
          body.personalColor || body.personal_color || userRow.personal_color || 'autumn_warm'
        ).trim();
        const gender =
          normalizeBinaryGender(body.gender || userRow.gender) || 'male';
        const ageGroup =
          normalizeOnboardingAgeGroup(
            body.ageGroup || body.age_group || userRow.age_group,
            userRow.age
          ) || '30s';
        const style = normalizeStarterStyleKey(
          body.style || body.starterStyle || body.starter_style || prevSteps.starter_style
        );
        const styleMeta = getStarterStyleMeta(style);

        const curated = selectStarterCapsule6({
          style, personalColor, gender, ageGroup,
          ...starterBodyProfile(body, userRow),
        });
        const curatedUrlSet = new Set(curated.map((item) => item.image_url));
        const existingRows = await db
          .prepare('SELECT id, image_url, notes FROM garments WHERE closet_owner = ?')
          .all(closetOwner);
        const existingUrls = new Set(existingRows.map((r) => String(r.image_url || '')));

        const mergedSteps = {
          ...prevSteps,
          closet_seed: 'capsule',
          starter_style: style,
        };
        const nextStatus =
          userRow.onboarding_status === 'completed' ? 'completed' : 'in_progress';

        // Canonical lock order: update users first before mutating garments
        await db
          .prepare(
            `UPDATE users
             SET onboarding_status = ?,
                 onboarding_step = ?,
                 onboarding_steps_json = ?
             WHERE id = ?`
          )
          .run(nextStatus, 'first_tryon', JSON.stringify(mergedSteps), req.user.id);

        // If the user switched starter styles, replace ONLY prior [starter_capsule] items
        // that are not part of the newly chosen style (never touch user-uploaded garments)
        const staleStarterRows = existingRows.filter(
          (r) =>
            String(r.notes || '').startsWith(STARTER_CAPSULE_NOTE_TAG) &&
            !curatedUrlSet.has(String(r.image_url || ''))
        );
        let replacedCount = 0;
        if (staleStarterRows.length > 0) {
          const deleteByIdStmt = db.prepare(
            `DELETE FROM garments
             WHERE id = ? AND closet_owner = ? AND notes LIKE ? AND ${OWN_STARTER_ROW_SQL}`
          );
          for (const stale of staleStarterRows) {
            const info = await deleteByIdStmt.run(
              stale.id,
              closetOwner,
              `${STARTER_CAPSULE_NOTE_TAG}%`,
              Number(req.user.id),
              Number(req.user.id)
            );
            replacedCount += Number(info?.changes || 0);
            existingUrls.delete(String(stale.image_url || ''));
          }
        }

        const insertStmt = db.prepare(`
          INSERT INTO garments (
            closet_owner, owner_user_id, name, category, subcategory, color_name, color_hex,
            seasons, min_temp, max_temp, water_resistant, formality,
            brand, price, wear_count, status, image_url, notes,
            fabric, slot_key, base_glb, physics_preset, custom_texture
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?, ?, ?, ?, 0)
        `);

        const insertedGarments = [];
        for (const item of curated) {
          if (existingUrls.has(item.image_url)) continue;
          const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
          const inserted = await insertStmt.run(
            closetOwner,
            Number(req.user.id),
            item.name,
            item.category,
            item.subcategory,
            item.color_name,
            item.color_hex,
            JSON.stringify(item.seasons),
            item.min_temp,
            item.max_temp,
            item.water_resistant ? 1 : 0,
            item.formality,
            item.brand,
            item.price,
            item.image_url,
            `${STARTER_CAPSULE_NOTE_TAG} ${styleMeta.ko} 기본 옷`,
            item.fabric || 'cotton',
            spec.slotKey,
            spec.baseGlb,
            spec.physicsPreset
          );
          existingUrls.add(item.image_url);
          const createdRow = await db
            .prepare('SELECT * FROM garments WHERE id = ?')
            .get(inserted.lastInsertRowid);
          if (createdRow) insertedGarments.push(parseGarmentRow(createdRow));
        }

        const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
        return {
          style,
          styleMeta,
          curatedCount: curated.length,
          insertedGarments,
          replacedCount,
          updatedUser,
        };
      });

      return res.status(201).json({
        ok: true,
        style: result.style,
        styleMeta: result.styleMeta,
        count: result.curatedCount,
        insertedCount: result.insertedGarments.length,
        replacedCount: result.replacedCount,
        garments: result.insertedGarments,
        user: await formatUserPayload(result.updatedUser),
      });
    }
  );

  // 4. One-Tap Starter Capsule Cleanup
  router.delete(
    '/auth/onboarding/starter-capsule',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const authz = resolveAuthorizedClosets(req, req.user.defaultCloset, { mode: 'write' });
      if (!authz.ok) {
        return res.status(authz.status).json({ ok: false, error: authz.error });
      }
      const closetOwner = authz.primaryCloset;

      const { removedCount, updatedUser } = await writeStarterItems(req, closetOwner, async () => {
        const info = await db
          .prepare(
            `DELETE FROM garments
             WHERE closet_owner = ? AND notes LIKE ? AND ${OWN_STARTER_ROW_SQL}`
          )
          .run(
            closetOwner,
            `${STARTER_CAPSULE_NOTE_TAG}%`,
            Number(req.user.id),
            Number(req.user.id)
          );
        const userAfter = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
        return { removedCount: Number(info?.changes || 0), updatedUser: userAfter };
      });

      return res.json({
        ok: true,
        removedCount,
        user: await formatUserPayload(updatedUser),
      });
    }
  );

  // 5. Explicit Onboarding Completion (sets onboarding_status='completed' & locks confirmed gender)
  router.post(
    '/auth/onboarding/complete',
    requireStrictUserAuth,
    requirePermission('profile:write'),
    async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const nowIso = new Date().toISOString();

      const updatedUser = await db.transaction(async () => {
        const prevRow = await db.prepare(lockedUserSql(db)).get(req.user.id);
        if (!prevRow) return null;
        const mergedSteps = {
          ...parseOnboardingStepsJson(prevRow.onboarding_steps_json),
          ...(body.stepsPatch && typeof body.stepsPatch === 'object' ? body.stepsPatch : {}),
          first_tryon: true,
        };
        const shouldLockGender = Number(prevRow.gender_locked || 0) ? 1 : 0;

        await db
          .prepare(`
            UPDATE users
            SET onboarding_status = 'completed',
                onboarding_step = 'first_tryon',
                onboarding_steps_json = ?,
                onboarding_completed_at = ?,
                profile_completed = 1,
                gender_locked = ?
            WHERE id = ?
          `)
          .run(JSON.stringify(mergedSteps), nowIso, shouldLockGender, req.user.id);

        return db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      });

      if (!updatedUser) {
        return res.status(401).json({ error: '로그인이 필요합니다.', code: 'AUTH_REQUIRED' });
      }
      return res.json({
        ok: true,
        user: await formatUserPayload(updatedUser),
      });
    }
  );

  // 6. Re-open Onboarding Guide (starts at photo_capture while preserving gender_locked permanently)
  router.post(
    '/auth/onboarding/reset',
    requireStrictUserAuth,
    requirePermission('profile:write'),
    async (req, res) => {
      const updatedUser = await db.transaction(async () => {
        await db
          .prepare(`
            UPDATE users
            SET onboarding_status = 'in_progress',
                onboarding_step = 'photo_capture'
            WHERE id = ?
          `)
          .run(req.user.id);
        return db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      });

      return res.json({
        ok: true,
        user: await formatUserPayload(updatedUser),
      });
    }
  );
}
