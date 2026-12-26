/**
 * server/possessionProofService.js
 * ---------------------------------------------------------------------------
 * Server-authoritative Proof of Physical Possession (Live Camera Anti-Spoofing)
 * and dynamic category price benchmark store for inflation-proof rarity grading.
 *
 * Security model:
 *  - Issues 120-second single-use capture challenges bound to `userId` & `purpose`.
 *  - Rejects known virtual camera drivers (OBS, ManyCam, Snap Camera, etc.).
 *  - Requires dual-frame parallax burst (frameA + frameB) and rejects identical
 *    static frames (replayed image injection).
 *  - Optional server-side Gemini Vision screen-replay/catalog-screenshot detector.
 *  - Mints domain-separated HMAC-SHA256 `pop1.<payload>.<sig>` token (10m TTL)
 *    bound to `userId`, `imageSha256`, `purpose`, and `challengeId`, consumed once.
 */

import crypto from 'node:crypto';
import { DEFAULT_CATEGORY_PRICE_BENCHMARKS } from '../src/shared/inventoryRarityEngine.js';

export const CAPTURE_CHALLENGE_TTL_MS = 120 * 1000;
export const POSSESSION_TOKEN_TTL_MS = 10 * 60 * 1000;
export const CAPTURE_CHECK_UNAVAILABLE_CODE = 'CAPTURE_CHECK_UNAVAILABLE';
export const CAPTURE_CHECK_UNAVAILABLE_ERROR_KO =
  '지금은 확인할 수 없어요. 잠시 후 다시 시도해 주세요.';
export const CAPTURE_CHECK_UNAVAILABLE_ERROR_EN =
  "We can't check this right now. Please try again in a moment.";

export const ALLOWED_CAPTURE_PURPOSES = Object.freeze([
  'closet_register',
  'possession_verify',
  'authenticity_check',
  'store_check',
]);

const MOTION_PROMPT_CODES = Object.freeze(['tilt_left', 'tilt_right', 'move_closer']);

const MOTION_PROMPT_SPECS = Object.freeze({
  tilt_left: 'tilt the garment slightly to the left',
  tilt_right: 'tilt the garment slightly to the right',
  move_closer: 'move the camera slightly closer to the garment',
});

export function getMotionPromptSpec(code) {
  const clean = String(code || '').trim();
  return clean && Object.hasOwn(MOTION_PROMPT_SPECS, clean) ? MOTION_PROMPT_SPECS[clean] : null;
}

export function normalizeMotionMatch(value) {
  return value === 'yes' || value === 'no' || value === 'unclear' ? value : 'unclear';
}

const VIRTUAL_CAMERA_PATTERNS = [
  /\bobs\b/i,
  /obs\s*virtual/i,
  /manycam/i,
  /snap\s*camera/i,
  /virtual\s*(cam|camera|video|device)/i,
  /splitcam/i,
  /camtwist/i,
  /youcam/i,
  /xsplit/i,
  /mmhmm/i,
  /epoccam/i,
  /iriun/i,
  /droidcam\s*virtual/i,
];

const initializedDbs = new WeakSet();
let ephemeralDevSecret = '';

function timingSafeEquals(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (left.length === 0 || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function isProductionRuntime(env = process.env) {
  return env.NODE_ENV === 'production' || Boolean(env.K_SERVICE) || env.RENDER === 'true';
}

export function resolvePossessionProofSecret(env = process.env) {
  const explicit = String(env.POSSESSION_PROOF_SECRET || '').trim();
  if (explicit.length >= 16) return explicit;
  const fallbackSeed = String(
    env.OAUTH_STATE_SECRET || env.CBT_BATCH_API_TOKEN || env.GOOGLE_CLIENT_SECRET || ''
  ).trim();
  if (fallbackSeed.length >= 12) {
    return crypto
      .createHash('sha256')
      .update(`ainvtry-possession-proof-v1:${fallbackSeed}`)
      .digest('hex');
  }
  if (isProductionRuntime(env)) {
    // Fail closed: an ephemeral per-instance secret would silently break multi-instance verification
    throw new Error('POSSESSION_PROOF_SECRET is required in production');
  }
  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralDevSecret;
}

export function isVirtualCameraLabel(label) {
  const clean = String(label || '').trim();
  if (!clean) return false;
  return VIRTUAL_CAMERA_PATTERNS.some((re) => re.test(clean));
}

const MAX_FRAME_DATA_URL_LENGTH = 7_500_000; // ~5.5MB decoded bound, checked before regex

function hasValidImageMagicBytes(mime, buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function decodeImageDataUrl(rawDataUrl) {
  if (typeof rawDataUrl !== 'string') return null;
  if (rawDataUrl.length === 0 || rawDataUrl.length > MAX_FRAME_DATA_URL_LENGTH) return null;
  const trimmed = rawDataUrl.trim();
  const match = trimmed.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const b64 = match[2].replace(/\s+/g, '');
  if (!b64 || b64.length > 7_400_000) return null;
  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length < 32 || !hasValidImageMagicBytes(mime, buffer)) return null;
  return { mime, buffer };
}

export function computeBufferSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Fast, dependency-free byte divergence check between frameA and frameB.
 * Identical buffers or static-image injections yield 0; real handheld camera
 * frames yield natural sensor noise + parallax delta (> 0.002).
 */
export function computeFrameDivergenceScore(bufA, bufB) {
  if (!Buffer.isBuffer(bufA) || !Buffer.isBuffer(bufB) || bufA.length === 0 || bufB.length === 0) {
    return 0;
  }
  if (bufA.length === bufB.length && bufA.equals(bufB)) {
    return 0;
  }
  const lenRatioDiff = Math.abs(bufA.length - bufB.length) / Math.max(bufA.length, bufB.length);
  const sampleCount = 512;
  const minLen = Math.min(bufA.length, bufB.length);
  const startOffset = Math.min(64, Math.floor(minLen * 0.1));
  const span = Math.max(1, minLen - startOffset);
  let diffSum = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const pos = startOffset + Math.floor((i * span) / sampleCount);
    diffSum += Math.abs(bufA[pos] - bufB[pos]) / 255;
  }
  const sampledDelta = diffSum / sampleCount;
  return Math.min(1, Number((sampledDelta + lenRatioDiff * 0.5).toFixed(4)));
}

export function signPossessionProofToken(payload, env = process.env) {
  const secret = resolvePossessionProofSecret(env);
  const body = {
    challengeId: String(payload.challengeId || ''),
    userId: Number(payload.userId),
    purpose: String(payload.purpose || ''),
    garmentId: payload.garmentId ? Number(payload.garmentId) : null,
    imageSha256: String(payload.imageSha256 || ''),
    exp: Number(payload.exp || Date.now() + POSSESSION_TOKEN_TTL_MS),
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`pop1.${encoded}`).digest('hex');
  return `pop1.${encoded}.${sig}`;
}

export function verifyPossessionProofToken(rawToken, env = process.env, nowMs = Date.now()) {
  if (typeof rawToken !== 'string' || !rawToken.trim()) return null;
  const parts = rawToken.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'pop1') return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig || encoded.length > 2048 || sig.length !== 64) return null;
  const secret = resolvePossessionProofSecret(env);
  const expected = crypto.createHmac('sha256', secret).update(`pop1.${encoded}`).digest('hex');
  if (!timingSafeEquals(expected, sig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    if (!Number.isFinite(parsed.exp) || nowMs > Number(parsed.exp)) return null;
    if (!parsed.challengeId || !Number.isInteger(Number(parsed.userId))) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function ensurePossessionProofTable(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS capture_proof_challenges (
      challenge_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      purpose TEXT NOT NULL,
      garment_id INTEGER DEFAULT NULL,
      nonce TEXT NOT NULL,
      motion_prompt_code TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'issued',
      image_sha256 TEXT DEFAULT NULL,
      liveness_score REAL DEFAULT NULL,
      spoof_flags_json TEXT DEFAULT '[]',
      expires_at TEXT NOT NULL,
      consumed_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_capture_proof_user_status
      ON capture_proof_challenges (user_id, status, expires_at)
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS category_price_benchmarks (
      category TEXT PRIMARY KEY,
      p50_krw INTEGER NOT NULL,
      p75_krw INTEGER NOT NULL,
      p95_krw INTEGER NOT NULL,
      sample_size INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const insertSeed = db.prepare(`
    INSERT OR IGNORE INTO category_price_benchmarks (category, p50_krw, p75_krw, p95_krw, sample_size)
    VALUES (?, ?, ?, ?, 0)
  `);
  for (const [cat, vals] of Object.entries(DEFAULT_CATEGORY_PRICE_BENCHMARKS)) {
    await insertSeed.run(cat, vals.p50, vals.p75, vals.p95);
  }

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensurePossessionProofTable(db);
}

export async function getCategoryPriceBenchmarks(db) {
  await ensureLazy(db);
  const rows = await db
    .prepare('SELECT category, p50_krw, p75_krw, p95_krw, sample_size, updated_at FROM category_price_benchmarks')
    .all();
  const out = {};
  for (const [cat, defaults] of Object.entries(DEFAULT_CATEGORY_PRICE_BENCHMARKS)) {
    out[cat] = { ...defaults, sampleSize: 0, updatedAt: null };
  }
  for (const row of rows || []) {
    if (!row?.category) continue;
    out[String(row.category)] = {
      p50: Math.max(1000, Number(row.p50_krw) || 100000),
      p75: Math.max(1000, Number(row.p75_krw) || 250000),
      p95: Math.max(1000, Number(row.p95_krw) || 750000),
      sampleSize: Number(row.sample_size || 0),
      updatedAt: row.updated_at || null,
    };
  }
  return out;
}

/**
 * @param {any} db
 * @param {{ userId: number | string, purpose?: string, garmentId?: number | string | null, nowMs?: number }} input
 */
export async function issueCaptureChallenge(
  db,
  { userId, purpose = 'closet_register', garmentId = null, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { ok: false, status: 401, code: 'AUTH_REQUIRED', error: '로그인이 필요합니다.' };
  }
  const cleanPurpose = ALLOWED_CAPTURE_PURPOSES.includes(String(purpose || '').trim())
    ? String(purpose).trim()
    : 'closet_register';
  const challengeId = crypto.randomUUID();
  const nonce = crypto.randomBytes(16).toString('hex');
  const motionPromptCode =
    MOTION_PROMPT_CODES[crypto.randomInt(0, MOTION_PROMPT_CODES.length)];
  const expiresAt = new Date(nowMs + CAPTURE_CHALLENGE_TTL_MS).toISOString();
  const normalizedGarmentId =
    garmentId !== null && garmentId !== undefined && Number.isInteger(Number(garmentId)) && Number(garmentId) > 0
      ? Number(garmentId)
      : null;

  if (['possession_verify', 'authenticity_check'].includes(cleanPurpose) && !normalizedGarmentId) {
    return {
      ok: false,
      status: 400,
      code: 'GARMENT_ID_REQUIRED',
      error: '실물 인증 대상 의류 ID가 필요합니다.',
    };
  }

  await db
    .prepare(
      `INSERT INTO capture_proof_challenges
        (challenge_id, user_id, purpose, garment_id, nonce, motion_prompt_code, status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'issued', ?)`
    )
    .run(challengeId, uid, cleanPurpose, normalizedGarmentId, nonce, motionPromptCode, expiresAt);

  return {
    ok: true,
    challengeId,
    nonce,
    purpose: cleanPurpose,
    garmentId: normalizedGarmentId,
    motionPromptCode,
    expiresAt,
    ttlSec: Math.round(CAPTURE_CHALLENGE_TTL_MS / 1000),
  };
}

/**
 * Verify dual-frame live camera capture and mint a single-use `pop1` token.
 *
 * @param {any} db
 * @param {{
 *   userId: number | string,
 *   challengeId: string,
 *   frameADataUrl: string,
 *   frameBDataUrl: string,
 *   cameraMeta?: Record<string, any>,
 *   motionDelta?: number | null,
 *   motionTelemetry?: Record<string, any> | null,
 *   antiSpoofChecker?: ((input: any) => any) | null,
 *   env?: Record<string, string | undefined>,
 *   nowMs?: number,
 * }} input
 */
export async function verifyCaptureProof(
  db,
  {
    userId,
    challengeId,
    frameADataUrl,
    frameBDataUrl,
    cameraMeta = {},
    motionDelta = null,
    motionTelemetry = null,
    antiSpoofChecker = null,
    env = process.env,
    nowMs = Date.now(),
  }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  const cleanId = String(challengeId || '').trim();
  if (!Number.isInteger(uid) || uid <= 0 || !cleanId) {
    return { ok: false, status: 400, code: 'INVALID_CHALLENGE', error: '유효하지 않은 촬영 인증 세션입니다.' };
  }

  const row = await db
    .prepare('SELECT * FROM capture_proof_challenges WHERE challenge_id = ?')
    .get(cleanId);
  if (!row || Number(row.user_id) !== uid) {
    return { ok: false, status: 404, code: 'CHALLENGE_NOT_FOUND', error: '촬영 인증 세션을 찾을 수 없습니다.' };
  }
  if (row.status !== 'issued') {
    return {
      ok: false,
      status: 409,
      code: 'CHALLENGE_ALREADY_USED',
      error: '이미 사용되었거나 종료된 촬영 세션입니다. 다시 촬영해 주세요.',
    };
  }
  if (Date.parse(row.expires_at) < nowMs) {
    await db
      .prepare(
        "UPDATE capture_proof_challenges SET status = 'rejected', spoof_flags_json = ? WHERE challenge_id = ? AND status = 'issued'"
      )
      .run(JSON.stringify(['challenge_expired']), cleanId);
    return {
      ok: false,
      status: 410,
      code: 'CHALLENGE_EXPIRED',
      error: '촬영 인증 시간이 만료되었습니다. 카메라를 다시 열어 촬영해 주세요.',
    };
  }

  const spoofFlags = [];
  let motionSignal = null;
  if (isVirtualCameraLabel(cameraMeta?.deviceLabel || cameraMeta?.label)) {
    spoofFlags.push('virtual_camera_detected');
  }
  if (cameraMeta?.liveStream !== true) {
    spoofFlags.push('non_live_stream');
  }

  const frameA = decodeImageDataUrl(frameADataUrl);
  const frameB = decodeImageDataUrl(frameBDataUrl);
  if (!frameA || !frameB) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_LIVE_FRAMES',
      error: '라이브 카메라 연속 프레임 2장이 필요합니다.',
    };
  }

  const divergence = computeFrameDivergenceScore(frameA.buffer, frameB.buffer);
  if (divergence < 0.0015) {
    spoofFlags.push('static_frame_detected');
  }

  if (spoofFlags.length === 0) {
    if (typeof antiSpoofChecker !== 'function') {
      console.warn('[captureProof] Capture check did not run: checker_missing');
      return {
        ok: false,
        status: 503,
        code: CAPTURE_CHECK_UNAVAILABLE_CODE,
        error: CAPTURE_CHECK_UNAVAILABLE_ERROR_KO,
        errorEn: CAPTURE_CHECK_UNAVAILABLE_ERROR_EN,
      };
    }

    let visionVerdict;
    try {
      visionVerdict = await antiSpoofChecker({
        frameA,
        frameB,
        purpose: row.purpose,
        motionDelta,
        motionTelemetry: motionTelemetry && typeof motionTelemetry === 'object' ? motionTelemetry : null,
        divergence,
        expectedMotionCode: row.motion_prompt_code || '',
      });
    } catch {
      console.warn('[captureProof] Capture check did not run: checker_error');
      return {
        ok: false,
        status: 503,
        code: CAPTURE_CHECK_UNAVAILABLE_CODE,
        error: CAPTURE_CHECK_UNAVAILABLE_ERROR_KO,
        errorEn: CAPTURE_CHECK_UNAVAILABLE_ERROR_EN,
      };
    }

    if (visionVerdict?.aiSkippedReason === 'AI_CONSENT_REQUIRED') {
      return {
        ok: false,
        status: 428,
        code: 'AI_CONSENT_REQUIRED',
        error: 'AI 처리 동의가 필요합니다. 동의 후 다시 시도해 주세요.',
      };
    }

    if (
      !visionVerdict ||
      typeof visionVerdict !== 'object' ||
      visionVerdict.unavailable === true ||
      typeof visionVerdict.isSpoof !== 'boolean'
    ) {
      if (!visionVerdict?.unavailable) {
        console.warn('[captureProof] Capture check did not run: invalid_verdict');
      }
      return {
        ok: false,
        status: 503,
        code: CAPTURE_CHECK_UNAVAILABLE_CODE,
        error: CAPTURE_CHECK_UNAVAILABLE_ERROR_KO,
        errorEn: CAPTURE_CHECK_UNAVAILABLE_ERROR_EN,
      };
    }

    if (visionVerdict.isSpoof) {
      const flag = String(visionVerdict.reason || 'screen_replay_detected');
      if (!spoofFlags.includes(flag)) {
        spoofFlags.push(flag);
      }
    } else if (row.motion_prompt_code) {
      const motionMatch = normalizeMotionMatch(visionVerdict.motion_match);
      if (motionMatch === 'no') {
        motionSignal = 'motion_not_seen';
      } else if (motionMatch === 'unclear') {
        motionSignal = 'motion_unclear';
      }
    }
  }

  const imageSha256 = computeBufferSha256(frameA.buffer);
  if (spoofFlags.length > 0) {
    await db
      .prepare(
        "UPDATE capture_proof_challenges SET status = 'rejected', image_sha256 = ?, liveness_score = ?, spoof_flags_json = ? WHERE challenge_id = ? AND status = 'issued'"
      )
      .run(imageSha256, divergence, JSON.stringify(spoofFlags), cleanId);
    return {
      ok: false,
      status: 422,
      code: 'SPOOF_DETECTED',
      spoofFlags,
      error: spoofFlags.includes('virtual_camera_detected')
        ? '가상 카메라는 사용할 수 없습니다. 기기의 실제 카메라로 촬영해 주세요.'
        : spoofFlags.includes('static_frame_detected')
          ? '정지 이미지 주입이 감지되었습니다. 실제 의류를 카메라로 직접 촬영해 주세요.'
          : '실물 촬영 증빙에 실패했습니다. 화면 재촬영이 아닌 실물 의류를 직접 촬영해 주세요.',
    };
  }

  const tokenExp = nowMs + POSSESSION_TOKEN_TTL_MS;
  const captureProofToken = signPossessionProofToken(
    {
      challengeId: cleanId,
      userId: uid,
      purpose: row.purpose,
      garmentId: row.garment_id ? Number(row.garment_id) : null,
      imageSha256,
      exp: tokenExp,
    },
    env
  );

  const verifiedSignals = motionSignal ? [motionSignal] : [];
  const verifyUpdate = await db
    .prepare(
      "UPDATE capture_proof_challenges SET status = 'verified', image_sha256 = ?, liveness_score = ?, spoof_flags_json = ? WHERE challenge_id = ? AND status = 'issued'"
    )
    .run(imageSha256, divergence, JSON.stringify(verifiedSignals), cleanId);

  if (Number(verifyUpdate?.changes ?? 0) === 0) {
    return {
      ok: false,
      status: 409,
      code: 'CHALLENGE_ALREADY_USED',
      error: '이미 사용되었거나 종료된 촬영 세션입니다. 다시 촬영해 주세요.',
    };
  }

  return {
    ok: true,
    challengeId: cleanId,
    purpose: row.purpose,
    garmentId: row.garment_id ? Number(row.garment_id) : null,
    imageSha256,
    livenessScore: divergence,
    captureProofToken,
    expiresAt: new Date(tokenExp).toISOString(),
  };
}

/**
 * Atomically verify & consume a `pop1` token so it can never be replayed.
 */
export async function verifyAndConsumePossessionProof(
  db,
  {
    token,
    userId,
    expectedPurpose = null,
    expectedGarmentId = null,
    expectedImageSha256 = null,
    consume = true,
    env = process.env,
    nowMs = Date.now(),
  }
) {
  await ensureLazy(db);
  const claims = verifyPossessionProofToken(token, env, nowMs);
  if (!claims) {
    return { ok: false, status: 422, code: 'POSSESSION_PROOF_INVALID', error: '실물 촬영 인증 토큰이 유효하지 않거나 만료되었습니다.' };
  }
  if (Number(claims.userId) !== Number(userId)) {
    return { ok: false, status: 403, code: 'POSSESSION_PROOF_USER_MISMATCH', error: '본인이 촬영한 실물 인증 토큰이 아닙니다.' };
  }
  if (expectedPurpose && claims.purpose !== expectedPurpose) {
    return { ok: false, status: 422, code: 'POSSESSION_PROOF_PURPOSE_MISMATCH', error: '요청 용도와 일치하지 않는 실물 인증 토큰입니다.' };
  }
  if (
    expectedGarmentId !== null &&
    expectedGarmentId !== undefined &&
    (claims.garmentId === null ||
      claims.garmentId === undefined ||
      Number(claims.garmentId) !== Number(expectedGarmentId))
  ) {
    return { ok: false, status: 422, code: 'POSSESSION_PROOF_GARMENT_MISMATCH', error: '다른 의류에 발급된 실물 인증 토큰입니다.' };
  }
  if (expectedImageSha256 && !timingSafeEquals(claims.imageSha256, expectedImageSha256)) {
    return { ok: false, status: 422, code: 'POSSESSION_PROOF_HASH_MISMATCH', error: '인증된 라이브 촬영 이미지와 업로드 이미지가 일치하지 않습니다.' };
  }

  const row = await db
    .prepare('SELECT challenge_id, user_id, status, image_sha256 FROM capture_proof_challenges WHERE challenge_id = ?')
    .get(claims.challengeId);
  // The token must belong to the picture this session was verified with, not to another try of it.
  if (
    !row ||
    Number(row.user_id) !== Number(userId) ||
    row.status !== 'verified' ||
    !timingSafeEquals(String(row.image_sha256 || ''), String(claims.imageSha256 || ''))
  ) {
    return { ok: false, status: 409, code: 'POSSESSION_PROOF_REPLAYED', error: '이미 사용된 실물 인증 토큰입니다. 새로 촬영해 주세요.' };
  }

  if (!consume) {
    return {
      ok: true,
      challengeId: claims.challengeId,
      imageSha256: claims.imageSha256,
      purpose: claims.purpose,
      consumedAt: null,
    };
  }

  const consumedAt = new Date(nowMs).toISOString();
  const updateRes = await db
    .prepare(
      "UPDATE capture_proof_challenges SET status = 'consumed', consumed_at = ? WHERE challenge_id = ? AND status = 'verified' AND image_sha256 = ?"
    )
    .run(consumedAt, claims.challengeId, String(claims.imageSha256 || ''));

  if (Number(updateRes?.changes ?? 0) === 0) {
    return { ok: false, status: 409, code: 'POSSESSION_PROOF_REPLAYED', error: '이미 사용된 실물 인증 토큰입니다.' };
  }

  return {
    ok: true,
    challengeId: claims.challengeId,
    imageSha256: claims.imageSha256,
    purpose: claims.purpose,
    consumedAt,
  };
}
