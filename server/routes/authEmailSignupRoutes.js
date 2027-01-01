/**
 * server/routes/authEmailSignupRoutes.js
 * ---------------------------------------------------------------------------
 * Pre-registration email OTP dispatch, verification, and email sign-up routes.
 *
 * Extracted from `server/api.js#createApiRouter` (Wave 1) with strict requester
 * OTP binding (C-01), atomic conditional OTP consumption (H-09), and
 * transactional duplicate-email recheck (H-10).
 * Mounted in-place before `router.use(requireAuth)` with zero reverse imports.
 * Autonomous runner policy: BLOCKED (`^server/routes/auth*.js`).
 */

import { initializeVisionStartForSignup } from '../aiQuotaService.js';
import crypto from 'node:crypto';
import db, { computeVerificationHash, hashPassword } from '../db.js';
import { isClosetKeyTaken } from '../closetService.js';
import {
  consumeEmailOtp,
  createEmailOtp,
  getEmailOtpRecord,
  hashGateCode,
  normalizeGateEmail,
  redeemCbtInviteCode,
  validateCbtAccess,
  verifyEmailOtp,
} from '../cbtGateService.js';
import { sendVerificationOtpEmail } from '../mailer.js';
import { assignUserRole } from '../rbac.js';
import { normalizeBodyShapeKey } from '../wardrobeStatsAndGenerator.js';
import { validateBodyMeasurementInput } from '../../src/shared/bodyLimits.js';

const INSERT_EMAIL_MEMBER_SQL = `
  INSERT INTO users (
    username, email, password_hash, display_name, role, default_closet,
    closet_name, verification_token, verification_code, verified_at, verification_hash,
    gender, height_cm, weight_kg, body_shape, profile_completed, auth_provider,
    verify_last_sent_at, verify_send_count, verify_fail_count
  ) VALUES (?, ?, ?, ?, 'member', ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, 1, 'email', ?, 1, 0)
`;

function createHttpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function allocateUniqueUsername(cleanEmail, sanitizeSafeSlug) {
  let baseUsername = sanitizeSafeSlug(cleanEmail.split('@')[0], 'member').slice(0, 20);
  if (baseUsername.length < 2) baseUsername = `user_${baseUsername}`;
  let cleanUsername = baseUsername;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const [takenUser, takenCloset] = await Promise.all([
      db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUsername),
      isClosetKeyTaken(db, `closet_${cleanUsername}`),
    ]);
    if (!takenUser && !takenCloset) return cleanUsername;
    cleanUsername = `${baseUsername}_${crypto.randomInt(100, 9999)}`;
  }
  return `${baseUsername}_${crypto.randomBytes(4).toString('hex')}`;
}

function parseEmailSignupProfile(body, cleanUsername) {
  const heightCheck = validateBodyMeasurementInput('heightCm', body?.heightCm ?? body?.height_cm);
  if (!heightCheck.ok) {
    return {
      ok: false,
      status: 400,
      body: { error: heightCheck.message, errorEn: heightCheck.messageEn, code: heightCheck.code },
    };
  }
  const weightCheck = validateBodyMeasurementInput('weightKg', body?.weightKg ?? body?.weight_kg);
  if (!weightCheck.ok) {
    return {
      ok: false,
      status: 400,
      body: { error: weightCheck.message, errorEn: weightCheck.messageEn, code: weightCheck.code },
    };
  }
  const cleanGender =
    body?.gender === 'female' ? 'female' : body?.gender === 'male' ? 'male' : null;
  const cleanBodyShape = normalizeBodyShapeKey(body?.bodyShape ?? body?.body_shape);
  const cleanDisplayName = String(body?.displayName || cleanUsername).trim().slice(0, 60);
  const cleanClosetName = String(body?.closetName || `${cleanDisplayName}의 옷장`)
    .trim()
    .slice(0, 80);
  return {
    ok: true,
    cleanGender,
    cleanHeightCm: heightCheck.value,
    cleanWeightKg: weightCheck.value,
    cleanBodyShape,
    cleanDisplayName,
    cleanClosetName,
  };
}

async function checkEmailOtpCooldown(cleanEmail, cooldownMs) {
  const prevOtp = await getEmailOtpRecord(db, cleanEmail);
  if (!prevOtp?.created_at) return null;
  const elapsedMs = Date.now() - Date.parse(prevOtp.created_at);
  if (!Number.isFinite(elapsedMs) || elapsedMs >= cooldownMs) return null;
  const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
  return {
    status: 429,
    body: {
      error: `재발송 쿨타임 중입니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
      code: 'RESEND_COOLDOWN',
      retryAfterSec,
    },
  };
}

async function checkSendVerificationGuards(req, cleanEmail, deps) {
  const { checkDistributedRateLimit, limits } = deps;
  const ipRate = await checkDistributedRateLimit(
    `preotpip:${req.ip || 'local'}`,
    limits.MAX_DISPATCH_PER_WINDOW * 3
  );
  if (!ipRate.allowed) {
    return {
      status: 429,
      body: {
        error: `인증 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      },
    };
  }

  const existingVerified = await db
    .prepare('SELECT id FROM users WHERE lower(email) = ? AND verified_at IS NOT NULL')
    .get(cleanEmail);
  if (existingVerified) {
    return { status: 409, body: { error: '이미 가입된 이메일 주소입니다.' } };
  }

  const cooldownHit = await checkEmailOtpCooldown(cleanEmail, limits.RESEND_COOLDOWN_MS);
  if (cooldownHit) return cooldownHit;

  const rate = await checkDistributedRateLimit(
    `preotp:${cleanEmail}`,
    limits.MAX_DISPATCH_PER_WINDOW
  );
  if (!rate.allowed) {
    return {
      status: 429,
      body: {
        error: `인증 메일 발송 한도(10분당 ${limits.MAX_DISPATCH_PER_WINDOW}회)를 초과했습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      },
    };
  }
  return { ok: true, rate };
}

function buildSendVerificationResponse(created, rate, mailResult, deps) {
  const payload = {
    ok: true,
    resendCooldownSec: 60,
    cooldownSec: 60,
    expiresInSec: Math.floor(deps.limits.OTP_TTL_MS / 1000),
    remainingResends: rate.remaining,
    delivered: mailResult.delivered,
    mailProvider: mailResult.provider,
  };
  if (deps.isDevOtpPreviewAllowed()) {
    payload.devPreviewCode = created.code;
    payload.devOtpCode = created.code;
  }
  return payload;
}

async function handleSendVerification(req, res, deps) {
  const { rateBuckets, mailerOptions, limits } = deps;
  const cleanEmail = normalizeGateEmail(req.body?.email || '');
  if (!cleanEmail) {
    return res.status(400).json({ error: '유효한 이메일 주소를 입력해 주세요.' });
  }

  const guard = await checkSendVerificationGuards(req, cleanEmail, deps);
  if (!guard.ok) return res.status(guard.status).json(guard.body);

  const verifyToken = crypto.randomBytes(24).toString('hex');
  const created = await createEmailOtp(db, {
    email: cleanEmail,
    purpose: 'register',
    payload: { token: verifyToken },
    ttlMs: limits.OTP_TTL_MS,
  });

  const lang = String(req.body?.lang || 'ko').trim().toLowerCase() === 'en' ? 'en' : 'ko';
  const mailResult = await sendVerificationOtpEmail(
    { to: cleanEmail, code: created.code, lang, expiresMinutes: Math.round(limits.OTP_TTL_MS / 60_000) },
    mailerOptions
  );
  if (mailResult.provider === 'missing_key') {
    await consumeEmailOtp(db, cleanEmail, hashGateCode('register', cleanEmail, created.code), 'register');
    console.error('[Auth Mailer] RESEND_API_KEY is missing in production (send-verification)');
    return res.status(503).json({
      ok: false,
      error: '이메일 발송 서비스가 아직 구성되지 않았습니다.',
      code: 'RESEND_API_KEY_NOT_CONFIGURED',
    });
  }
  if (!mailResult.delivered && mailResult.provider !== 'outbox') {
    await consumeEmailOtp(db, cleanEmail, hashGateCode('register', cleanEmail, created.code), 'register');
    console.error('[Auth Mailer] Verification email send failed:', mailResult.error || mailResult.provider);
    return res.status(502).json({
      ok: false,
      error: '인증 메일 발송에 실패했습니다. 잠시 후 다시 시도해 주세요.',
      code: 'EMAIL_SEND_FAILED',
    });
  }
  rateBuckets.delete(`preotpfail:${cleanEmail}`);
  return res.json(buildSendVerificationResponse(created, guard.rate, mailResult, deps));
}

async function handleVerifyEmailCode(req, res, deps) {
  const { checkDistributedRateLimit, checkRateLimit, peekRateLimitBlocked, limits } = deps;
  const ipRate = await checkDistributedRateLimit(`preotpverifyip:${req.ip || 'local'}`, 30);
  if (!ipRate.allowed) {
    return res.status(429).json({
      error: `인증 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: ipRate.retryAfterSec,
    });
  }
  const cleanEmail = normalizeGateEmail(req.body?.email || '');
  const code = String(req.body?.code || '').trim();
  if (!cleanEmail || !code) {
    return res.status(400).json({ error: '이메일과 6자리 인증코드를 입력해 주세요.' });
  }

  const blockCheck = peekRateLimitBlocked(
    `preotpfail:${cleanEmail}`,
    limits.MAX_VERIFY_FAILS_PER_WINDOW
  );
  if (blockCheck.blocked) {
    return res.status(429).json({
      error: `인증번호 입력 실패 횟수(${limits.MAX_VERIFY_FAILS_PER_WINDOW}회)를 초과했습니다. ${blockCheck.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'OTP_ATTEMPTS_EXCEEDED',
      retryAfterSec: blockCheck.retryAfterSec,
    });
  }

  const verified = await verifyEmailOtp(db, {
    email: cleanEmail,
    code,
    purpose: 'register',
    markVerified: true,
    maxAttempts: limits.MAX_VERIFY_FAILS_PER_WINDOW,
  });
  if (!verified.ok) {
    if (verified.code === 'OTP_MISMATCH') {
      checkRateLimit(`preotpfail:${cleanEmail}`, limits.MAX_VERIFY_FAILS_PER_WINDOW);
    }
    return res.status(verified.status || 400).json({
      error: verified.error,
      code: verified.code,
      ...(verified.remainingAttempts !== undefined
        ? { remainingAttempts: verified.remainingAttempts }
        : {}),
    });
  }
  return res.json({ ok: true, verified: true });
}

async function verifyPreRegisterOtp(cleanEmail, codeStr, deps) {
  const { checkRateLimit, peekRateLimitBlocked, limits } = deps;
  const blockCheck = peekRateLimitBlocked(
    `preotpfail:${cleanEmail}`,
    limits.MAX_VERIFY_FAILS_PER_WINDOW
  );
  if (blockCheck.blocked) {
    return {
      ok: false,
      status: 429,
      body: {
        error: `인증번호 입력 실패 횟수(${limits.MAX_VERIFY_FAILS_PER_WINDOW}회)를 초과했습니다. ${blockCheck.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'OTP_ATTEMPTS_EXCEEDED',
        retryAfterSec: blockCheck.retryAfterSec,
      },
    };
  }

  const otpCheck = await verifyEmailOtp(db, {
    email: cleanEmail,
    code: codeStr,
    purpose: 'register',
    consume: false,
    acceptAlreadyVerified: false,
    maxAttempts: limits.MAX_VERIFY_FAILS_PER_WINDOW,
  });
  if (!otpCheck.ok) {
    if (otpCheck.code === 'OTP_MISMATCH') {
      checkRateLimit(`preotpfail:${cleanEmail}`, limits.MAX_VERIFY_FAILS_PER_WINDOW);
    }
    return {
      ok: false,
      status: otpCheck.status || 400,
      body: {
        error:
          otpCheck.code === 'OTP_NOT_FOUND' || otpCheck.code === 'OTP_EXPIRED'
            ? '이메일 인증코드가 만료되었거나 확인되지 않았습니다.'
            : otpCheck.error,
        code: otpCheck.code,
      },
    };
  }
  return { ok: true, codeHash: otpCheck.codeHash };
}

async function validateRegisterEmailPreconditions(req, deps) {
  const body = req.body || {};
  const cleanEmail = normalizeGateEmail(body.email || '');
  const codeStr = String(body.code || '').trim();
  const otpResult = await verifyPreRegisterOtp(cleanEmail, codeStr, deps);
  if (!otpResult.ok) return otpResult;

  const pwStr = typeof body.password === 'string' ? body.password : null;
  if (
    pwStr === null ||
    pwStr.length < deps.limits.MIN_PASSWORD_LEN ||
    pwStr.length > deps.limits.MAX_PASSWORD_LEN
  ) {
    return {
      ok: false,
      status: 400,
      body: {
        error: `비밀번호는 ${deps.limits.MIN_PASSWORD_LEN}자 이상 ${deps.limits.MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
      },
    };
  }

  const gateCheck = await validateCbtAccess(db, {
    email: cleanEmail,
    inviteCode: deps.extractInviteCode(req),
  });
  if (!gateCheck.allowed) {
    return {
      ok: false,
      status: gateCheck.status || 403,
      body: { error: gateCheck.error, code: gateCheck.code },
    };
  }

  const existingEmail = await db
    .prepare('SELECT id FROM users WHERE lower(email) = ?')
    .get(cleanEmail);
  if (existingEmail) {
    return { ok: false, status: 409, body: { error: '이미 가입된 이메일 주소입니다.' } };
  }
  return { ok: true, body, cleanEmail, codeHash: otpResult.codeHash, pwStr, gateCheck };
}

async function createEmailMemberTx(params) {
  const { cleanEmail, codeHash, cleanUsername, passwordHash, profile, gateCheck } = params;
  const closetKey = `closet_${cleanUsername}`;
  const nowIso = new Date().toISOString();
  const vHash = computeVerificationHash(cleanUsername, cleanEmail, nowIso);

  return db.transaction(async () => {
    const [duplicate, closetTaken] = await Promise.all([
      db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(cleanEmail),
      isClosetKeyTaken(db, closetKey),
    ]);
    if (duplicate) {
      throw createHttpError(409, '이미 가입된 이메일 주소입니다.', 'EMAIL_ALREADY_REGISTERED');
    }
    if (closetTaken) {
      throw createHttpError(409, '옷장 식별자 할당에 충돌이 발생했습니다. 다시 시도해 주세요.', 'CLOSET_KEY_CONFLICT');
    }

    const consumed = await consumeEmailOtp(db, cleanEmail, codeHash, 'register');
    if (!consumed) {
      throw createHttpError(400, '이메일 인증코드가 이미 사용되었거나 만료되었습니다.', 'OTP_ALREADY_USED');
    }

    if (gateCheck.matchedBy === 'invite_code') {
      const redeemed = await redeemCbtInviteCode(db, gateCheck.inviteCode);
      if (!redeemed.ok) {
        throw createHttpError(redeemed.status || 403, redeemed.error, redeemed.code);
      }
    }

    const inserted = await db
      .prepare(INSERT_EMAIL_MEMBER_SQL)
      .run(
        cleanUsername, cleanEmail, passwordHash, profile.cleanDisplayName, closetKey,
        profile.cleanClosetName, nowIso, vHash, profile.cleanGender, profile.cleanHeightCm,
        profile.cleanWeightKg, profile.cleanBodyShape, nowIso
      );
    const createdId = Number(inserted?.lastInsertRowid || 0);
    if (createdId > 0) {
      await initializeVisionStartForSignup(db, createdId);
      await assignUserRole(db, createdId, 'member');
    }
    return db.prepare('SELECT * FROM users WHERE username = ?').get(cleanUsername);
  });
}

async function handleRegisterEmail(req, res, deps) {
  const ipRate = await deps.checkDistributedRateLimit(`regemail:${req.ip || 'local'}`, 12);
  if (!ipRate.allowed) {
    return res.status(429).json({
      error: `가입 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후에 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: ipRate.retryAfterSec,
    });
  }

  const checked = await validateRegisterEmailPreconditions(req, deps);
  if (!checked.ok) return res.status(checked.status).json(checked.body);

  const cleanUsername = await allocateUniqueUsername(checked.cleanEmail, deps.sanitizeSafeSlug);
  const profile = parseEmailSignupProfile(checked.body, cleanUsername);
  if (!profile.ok) return res.status(profile.status).json(profile.body);
  const passwordHash = hashPassword(checked.pwStr);

  let createdUser;
  try {
    createdUser = await createEmailMemberTx({
      cleanEmail: checked.cleanEmail,
      codeHash: checked.codeHash,
      cleanUsername,
      passwordHash,
      profile,
      gateCheck: checked.gateCheck,
    });
  } catch (err) {
    if (err?.status === 400 || err?.status === 403 || err?.status === 409) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    throw err;
  }

  const sessionToken = await deps.issueUserSession(req, res, createdUser);
  const ref = typeof deps.sessionRef === 'function' ? deps.sessionRef(sessionToken) : null;
  return res.status(201).json({
    ok: true,
    token: sessionToken,
    ...(ref ? { sessionRef: ref } : {}),
    user: await deps.formatUserPayload(createdUser),
  });
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerAuthEmailSignupRoutes(router, deps) {
  router.post('/auth/send-verification', (req, res) => handleSendVerification(req, res, deps));
  router.post('/auth/verify-email-code', (req, res) => handleVerifyEmailCode(req, res, deps));
  router.post('/auth/register-email', (req, res) => handleRegisterEmail(req, res, deps));
}
