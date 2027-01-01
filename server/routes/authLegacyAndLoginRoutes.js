/**
 * server/routes/authLegacyAndLoginRoutes.js
 * ---------------------------------------------------------------------------
 * Legacy email-verified registration, verification resend/info/verify-email,
 * password login, and one-tap site_demo session routes (Pre-requireAuth).
 *
 * Autonomous runner policy: BLOCKED (^server/routes/(?:auth|admin|maps|newsletter)[A-Za-z0-9_-]*\.js$).
 */
import { initializeVisionStartForSignup } from '../aiQuotaService.js';
import crypto from 'node:crypto';
import db, {
  computeVerificationHash,
  ensureSiteDemoAccount,
  hashPassword,
  verifyPasswordAsync,
} from '../db.js';
import { createOnboardingDemoVisitorAccount } from '../onboardingDemoAccount.js';
import { resolvePublicOrigin } from '../googleOAuthService.js';
import { isClosetKeyTaken } from '../closetService.js';
import { assignUserRole } from '../rbac.js';
import { sendVerificationOtpEmail } from '../mailer.js';
import {
  consumeEmailOtp,
  createEmailOtp,
  getEmailOtpRecord,
  normalizeGateEmail,
  redeemCbtInviteCode,
  validateCbtAccess,
  verifyEmailOtp,
} from '../cbtGateService.js';
import {
  comparableVerificationCode,
  comparableVerificationToken,
  hashVerificationCode,
  hashVerificationToken,
  isHashedVerificationSecret,
  verificationTokenLookupKeys,
} from '../verificationSecrets.js';

const DUMMY_PASSWORD_HASH = hashPassword('ainventory-constant-time-login-guard');

function maskEmailAddress(email) {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function validateRegisterInput(body, deps) {
  const {
    username = '',
    email = '',
    password = '',
    display_name = '',
    displayName = '',
    closet_name = '',
    closetName = '',
    lang = 'ko',
  } = body || {};
  const cleanUsername = deps.sanitizeSafeSlug(username, '');
  const cleanEmail = normalizeGateEmail(email);
  const pwStr = typeof password === 'string' ? password : String(password ?? '');

  if (!cleanUsername || cleanUsername.length < 2) {
    return { ok: false, status: 400, error: '아이디는 영문/숫자 2자 이상으로 입력해 주세요.' };
  }
  if (!cleanEmail) {
    return { ok: false, status: 400, error: '유효한 이메일 주소를 입력해 주세요.' };
  }
  if (pwStr.length < deps.limits.MIN_PASSWORD_LEN || pwStr.length > deps.limits.MAX_PASSWORD_LEN) {
    return {
      ok: false,
      status: 400,
      error: `비밀번호는 ${deps.limits.MIN_PASSWORD_LEN}자 이상 ${deps.limits.MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
    };
  }
  return {
    ok: true,
    cleanUsername,
    cleanEmail,
    pwStr,
    cleanDisplayName: String(display_name || displayName || cleanUsername).trim().slice(0, 60),
    cleanClosetName: String(closet_name || closetName || '').trim().slice(0, 80) || null,
    lang: String(lang || 'ko').trim().toLowerCase() === 'en' ? 'en' : 'ko',
  };
}

async function allocateUniqueClosetKey(cleanUsername) {
  let closetKey = `closet_${cleanUsername}`;
  for (let attempt = 0; attempt < 25 && (await isClosetKeyTaken(db, closetKey)); attempt += 1) {
    closetKey = `closet_${cleanUsername}_${crypto.randomBytes(4).toString('hex')}`;
  }
  return closetKey;
}

async function insertRegisteredUserWithCbtTx({
  input,
  closetKey,
  verifyToken,
  verificationCode,
  gateCheck,
}) {
  const nowIso = new Date().toISOString();
  await db.transaction(async () => {
    if (gateCheck.matchedBy === 'invite_code') {
      const redeemed = await redeemCbtInviteCode(db, gateCheck.inviteCode);
      if (!redeemed.ok) {
        const gateErr = new Error(redeemed.error);
        gateErr.status = redeemed.status || 403;
        gateErr.code = redeemed.code;
        throw gateErr;
      }
    }
    const inserted = await db
      .prepare(`
        INSERT INTO users (
          username, email, password_hash, display_name, role, default_closet,
          closet_name, verification_token, verification_code, verified_at, verification_hash,
          profile_completed, auth_provider, verify_last_sent_at, verify_send_count, verify_fail_count
        ) VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?, NULL, NULL, 0, 'email', ?, 1, 0)
      `)
      .run(
        input.cleanUsername,
        input.cleanEmail,
        hashPassword(input.pwStr),
        input.cleanDisplayName,
        closetKey,
        input.cleanClosetName,
        hashVerificationToken(verifyToken),
        hashVerificationCode(input.cleanUsername, verificationCode),
        nowIso
      );
    const createdId = Number(inserted?.lastInsertRowid || 0);
    if (createdId > 0) {
      await initializeVisionStartForSignup(db, createdId);
      await assignUserRole(db, createdId, 'member');
    }
  });
}

function buildRegisterResponsePayload({
  input,
  closetKey,
  verifyToken,
  verificationCode,
  verifyUrl,
  mailResult,
  deps,
}) {
  const allowPreview = deps.isDevOtpPreviewAllowed();
  const payload = {
    ok: true,
    username: input.cleanUsername,
    email: input.cleanEmail,
    displayName: input.cleanDisplayName,
    defaultCloset: closetKey,
    cooldownSec: 60,
    delivered: mailResult.delivered,
    mailProvider: mailResult.provider,
    user: {
      username: input.cleanUsername,
      email: input.cleanEmail,
      displayName: input.cleanDisplayName,
      defaultCloset: closetKey,
    },
    verification: {
      cooldownSec: 60,
      expiresInSec: Math.floor(deps.limits.OTP_TTL_MS / 1000),
      remainingResends: deps.limits.MAX_DISPATCH_PER_WINDOW - 1,
      ...(allowPreview ? { token: verifyToken, code: verificationCode, verifyUrl } : {}),
    },
    message: '인증 메일이 발송되었습니다.',
  };
  if (allowPreview) {
    payload.verificationToken = verifyToken;
    payload.verificationCode = verificationCode;
    payload.verifyUrl = verifyUrl;
    payload.devPreviewCode = verificationCode;
    payload.devOtpCode = verificationCode;
  }
  return payload;
}

async function dispatchRegisterVerificationMail(req, { input, closetKey, verifyToken, verificationCode, deps }) {
  await createEmailOtp(db, {
    email: input.cleanEmail,
    code: verificationCode,
    purpose: 'verify_account',
    payload: { username: input.cleanUsername },
    ttlMs: deps.limits.OTP_TTL_MS,
  });
  const verifyUrl = `/?verify_token=${verifyToken}`;
  const mailResult = await sendVerificationOtpEmail(
    {
      to: input.cleanEmail,
      code: verificationCode,
      lang: input.lang,
      expiresMinutes: Math.round(deps.limits.OTP_TTL_MS / 60_000),
      verifyUrl: `${resolvePublicOrigin(req)}${verifyUrl}`,
    },
    deps.mailerOptions
  );
  if (mailResult.provider === 'missing_key') {
    console.error('[Auth Mailer] RESEND_API_KEY is missing in production (register)');
  }
  return buildRegisterResponsePayload({
    input,
    closetKey,
    verifyToken,
    verificationCode,
    verifyUrl,
    mailResult,
    deps,
  });
}

async function handleRegister(req, res, deps) {
  const rate = await deps.checkDistributedRateLimit(`reg:${req.ip || 'local'}`, 12);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후에 다시 시도해 주세요.`,
      retryAfterSec: rate.retryAfterSec,
    });
  }
  const input = validateRegisterInput(req.body, deps);
  if (!input.ok) return res.status(input.status).json({ error: input.error });

  // Enforce CBT gate BEFORE username/email existence checks to prevent account enumeration
  const gateCheck = await validateCbtAccess(db, {
    email: input.cleanEmail,
    inviteCode: deps.extractInviteCode(req),
  });
  if (!gateCheck.allowed) {
    return res.status(gateCheck.status || 403).json({ error: gateCheck.error, code: gateCheck.code });
  }

  const [exists, emailExists] = await Promise.all([
    db.prepare('SELECT id FROM users WHERE username = ?').get(input.cleanUsername),
    db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(input.cleanEmail),
  ]);
  if (exists) return res.status(409).json({ error: '이미 사용 중인 아이디입니다.' });
  if (emailExists) return res.status(409).json({ error: '이미 가입된 이메일 주소입니다.' });

  const closetKey = await allocateUniqueClosetKey(input.cleanUsername);
  const verifyToken = crypto.randomBytes(24).toString('hex');
  const verificationCode = String(crypto.randomInt(100000, 1000000));
  try {
    await insertRegisteredUserWithCbtTx({ input, closetKey, verifyToken, verificationCode, gateCheck });
  } catch (err) {
    if (err?.status === 403 && err?.code) return res.status(403).json({ error: err.message, code: err.code });
    throw err;
  }
  const payload = await dispatchRegisterVerificationMail(req, { input, closetKey, verifyToken, verificationCode, deps });
  return res.status(201).json(payload);
}

function buildResendResponsePayload({
  user,
  identifier,
  rate,
  mailResult,
  verifyToken,
  verificationCode,
  verifyUrl,
  deps,
}) {
  const allowPreview = deps.isDevOtpPreviewAllowed();
  const normalizedUserEmail = String(user.email || '').trim().toLowerCase();
  const exposedEmail = identifier === normalizedUserEmail ? user.email : maskEmailAddress(user.email);
  const payload = {
    ok: true,
    cooldownSec: 60,
    remainingResends: rate.remaining,
    delivered: mailResult.delivered,
    mailProvider: mailResult.provider,
    user: {
      username: user.username,
      email: exposedEmail,
      displayName: user.display_name,
    },
    verification: {
      cooldownSec: 60,
      expiresInSec: Math.floor(deps.limits.OTP_TTL_MS / 1000),
      remainingResends: rate.remaining,
      ...(allowPreview ? { token: verifyToken, code: verificationCode, verifyUrl } : {}),
    },
  };
  if (allowPreview) {
    payload.devPreviewCode = verificationCode;
    payload.devOtpCode = verificationCode;
  }
  return payload;
}

async function handleResendVerification(req, res, deps) {
  const ipRate = await deps.checkDistributedRateLimit(
    `resendip:${req.ip || 'local'}`,
    deps.limits.MAX_DISPATCH_PER_WINDOW * 3
  );
  if (!ipRate.allowed) {
    return res.status(429).json({
      error: `재발송 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: ipRate.retryAfterSec,
    });
  }
  const identifier = String(req.body?.identifier || req.body?.email || req.body?.username || '')
    .trim()
    .toLowerCase();
  if (!identifier) return res.status(400).json({ error: '아이디 또는 이메일을 입력해 주세요.' });

  const user = await db
    .prepare('SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ?')
    .get(identifier, identifier);
  if (!user) return res.status(404).json({ error: '해당 계정을 찾을 수 없습니다.' });
  if (user.verified_at && user.verification_hash) {
    return res.status(400).json({ error: '이미 이메일 인증이 완료된 계정입니다.' });
  }
  if (user.verify_last_sent_at) {
    const elapsedMs = Date.now() - new Date(user.verify_last_sent_at).getTime();
    if (elapsedMs < deps.limits.RESEND_COOLDOWN_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((deps.limits.RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      return res.status(429).json({
        error: `재발송 쿨타임 중입니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
        code: 'RESEND_COOLDOWN',
        retryAfterSec,
      });
    }
  }
  const rate = await deps.checkDistributedRateLimit(
    `resend:${user.id}`,
    deps.limits.MAX_DISPATCH_PER_WINDOW
  );
  if (!rate.allowed) {
    return res.status(429).json({
      error: `인증 메일 발송 한도(10분당 ${deps.limits.MAX_DISPATCH_PER_WINDOW}회)를 초과했습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  return dispatchResendVerificationMail(req, res, { user, identifier, rate, deps });
}

async function dispatchResendVerificationMail(req, res, { user, identifier, rate, deps }) {
  const verifyToken = crypto.randomBytes(24).toString('hex');
  const verificationCode = String(crypto.randomInt(100000, 1000000));
  const nowIso = new Date().toISOString();
  await db
    .prepare(`
      UPDATE users
      SET verification_token = ?, verification_code = ?, verify_last_sent_at = ?,
          verify_send_count = COALESCE(verify_send_count, 0) + 1, verify_fail_count = 0
      WHERE id = ?
    `)
    .run(hashVerificationToken(verifyToken), hashVerificationCode(user.username, verificationCode), nowIso, user.id);
  deps.rateBuckets.delete(`otpfail:${user.id}`);

  if (user.email) {
    await createEmailOtp(db, {
      email: user.email,
      code: verificationCode,
      purpose: 'verify_account',
      payload: { username: user.username },
      ttlMs: deps.limits.OTP_TTL_MS,
    });
  }
  const verifyUrl = `/?verify_token=${verifyToken}`;
  const lang = String(req.body?.lang || 'ko').trim().toLowerCase() === 'en' ? 'en' : 'ko';
  const mailResult = await sendVerificationOtpEmail(
    {
      to: user.email,
      code: verificationCode,
      lang,
      expiresMinutes: Math.round(deps.limits.OTP_TTL_MS / 60_000),
      verifyUrl: `${resolvePublicOrigin(req)}${verifyUrl}`,
    },
    deps.mailerOptions
  );
  if (mailResult.provider === 'missing_key') {
    console.error('[Auth Mailer] RESEND_API_KEY is missing in production (resend-verification)');
    return res.status(503).json({
      ok: false,
      error: '이메일 발송 서비스가 아직 구성되지 않았습니다.',
      code: 'RESEND_API_KEY_NOT_CONFIGURED',
    });
  }
  return res.json(
    buildResendResponsePayload({ user, identifier, rate, mailResult, verifyToken, verificationCode, verifyUrl, deps })
  );
}

async function handleVerifyInfo(req, res, deps) {
  const token = String(req.query.token || '').trim();
  if (!token) return res.status(400).json({ error: '인증 토큰이 누락되었습니다.' });

  const user = await db
    .prepare('SELECT * FROM users WHERE verification_token IN (?, ?)')
    .get(...verificationTokenLookupKeys(token));
  if (
    !user ||
    !deps.timingSafeStringEquals(user.verification_token || '', comparableVerificationToken(user.verification_token, token))
  ) {
    return res.status(404).json({ error: '유효하지 않거나 만료된 이메일 인증 링크입니다.' });
  }
  const alreadyVerified = Boolean(user.verified_at && user.verification_hash);
  if (
    !alreadyVerified &&
    user.verify_last_sent_at &&
    Date.now() - new Date(user.verify_last_sent_at).getTime() > deps.limits.OTP_TTL_MS
  ) {
    return res.status(400).json({
      error: '이메일 인증 링크 유효시간(10분)이 만료되었습니다. 재발송 후 다시 시도해 주세요.',
      code: 'OTP_EXPIRED',
    });
  }
  return res.json({
    ok: true,
    username: user.username,
    email: user.email,
    displayName: user.display_name,
    alreadyVerified,
    verifiedAt: user.verified_at,
    verificationHash: user.verification_hash,
    account: {
      username: user.username,
      email: user.email,
      display_name: user.display_name,
      alreadyVerified,
    },
  });
}

async function verifyLegacyUserCode(candidate, code, deps) {
  if (
    !candidate.verified_at &&
    candidate.verify_last_sent_at &&
    Date.now() - new Date(candidate.verify_last_sent_at).getTime() > deps.limits.OTP_TTL_MS
  ) {
    return {
      ok: false,
      status: 400,
      body: { error: '인증코드 유효시간(10분)이 만료되었습니다. 재발송 후 다시 시도해 주세요.', code: 'OTP_EXPIRED' },
    };
  }
  const maxFails = deps.limits.MAX_VERIFY_FAILS_PER_WINDOW;
  const reserved = await db
    .prepare(
      'UPDATE users SET verify_fail_count = COALESCE(verify_fail_count, 0) + 1 WHERE id = ? AND COALESCE(verify_fail_count, 0) < ?'
    )
    .run(candidate.id, maxFails);
  if (Number(reserved?.changes || 0) === 0) {
    return {
      ok: false,
      status: 429,
      body: {
        error: `인증번호 입력 실패 횟수(${maxFails}회)를 초과했습니다. 인증 메일을 재발송해 주세요.`,
        code: 'OTP_ATTEMPTS_EXCEEDED',
        retryAfterSec: 60,
      },
    };
  }
  const comparableCode = comparableVerificationCode(candidate.verification_code, candidate.username, code);
  if (!candidate.verification_code || !deps.timingSafeStringEquals(candidate.verification_code, comparableCode)) {
    deps.checkRateLimit(`otpfail:${candidate.id}`, maxFails);
    const afterRow = await db.prepare('SELECT verify_fail_count FROM users WHERE id = ?').get(candidate.id);
    const remaining = Math.max(0, maxFails - Number(afterRow?.verify_fail_count || maxFails));
    return {
      ok: false,
      status: 400,
      body: {
        error: `인증코드 6자리가 일치하지 않습니다. (남은 시도 ${remaining}회)`,
        code: 'OTP_MISMATCH',
        remainingAttempts: remaining,
      },
    };
  }
  return { ok: true, user: candidate };
}

async function verifyEmailByCode(identifier, code, deps) {
  const candidate = await db
    .prepare('SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ?')
    .get(identifier, identifier);
  if (!candidate) return { ok: false, status: 404, body: { error: '해당 계정을 찾을 수 없습니다.' } };

  const maxFails = deps.limits.MAX_VERIFY_FAILS_PER_WINDOW;
  const blockCheck = deps.peekRateLimitBlocked(`otpfail:${candidate.id}`, maxFails);
  if (blockCheck.blocked || Number(candidate.verify_fail_count || 0) >= maxFails) {
    return {
      ok: false,
      status: 429,
      body: {
        error: `인증번호 입력 실패 횟수(${maxFails}회)를 초과했습니다. 인증 메일을 재발송해 주세요.`,
        code: 'OTP_ATTEMPTS_EXCEEDED',
        retryAfterSec: blockCheck.retryAfterSec || 60,
      },
    };
  }
  const dbOtpRow = candidate.email ? await getEmailOtpRecord(db, candidate.email) : null;
  if (dbOtpRow && dbOtpRow.purpose === 'verify_account') {
    const otpRes = await verifyEmailOtp(db, {
      email: candidate.email,
      code,
      purpose: 'verify_account',
      consume: false,
      maxAttempts: maxFails,
    });
    if (!otpRes.ok) {
      if (otpRes.code === 'OTP_MISMATCH') {
        deps.checkRateLimit(`otpfail:${candidate.id}`, maxFails);
        await db
          .prepare('UPDATE users SET verify_fail_count = COALESCE(verify_fail_count, 0) + 1 WHERE id = ?')
          .run(candidate.id);
      }
      return {
        ok: false,
        status: otpRes.status || 400,
        body: {
          error: otpRes.error,
          code: otpRes.code,
          ...(otpRes.remainingAttempts !== undefined ? { remainingAttempts: otpRes.remainingAttempts } : {}),
        },
      };
    }
    return { ok: true, user: candidate };
  }
  return verifyLegacyUserCode(candidate, code, deps);
}

async function verifyEmailByToken(token, deps) {
  const candidate = await db
    .prepare('SELECT * FROM users WHERE verification_token IN (?, ?)')
    .get(...verificationTokenLookupKeys(token));
  if (
    !candidate ||
    !deps.timingSafeStringEquals(
      candidate.verification_token || '',
      comparableVerificationToken(candidate.verification_token, token)
    )
  ) {
    return { ok: false, status: 404, body: { error: '유효하지 않은 이메일 인증 토큰입니다.' } };
  }
  if (
    !candidate.verified_at &&
    candidate.verify_last_sent_at &&
    Date.now() - new Date(candidate.verify_last_sent_at).getTime() > deps.limits.OTP_TTL_MS
  ) {
    return {
      ok: false,
      status: 400,
      body: {
        error: '이메일 인증 토큰 유효시간(10분)이 만료되었습니다. 재발송 후 다시 시도해 주세요.',
        code: 'OTP_EXPIRED',
      },
    };
  }
  return { ok: true, user: candidate };
}

async function finalizeVerifiedUser(req, res, user, issueSession, deps) {
  const verifiedAt = user.verified_at || new Date().toISOString();
  const verificationHash =
    user.verification_hash || computeVerificationHash(user.username, user.email, verifiedAt);
  await db
    .prepare(`
      UPDATE users
      SET verified_at = ?, verification_hash = ?, verification_code = NULL,
          verification_token = NULL, verify_fail_count = 0
      WHERE id = ?
    `)
    .run(verifiedAt, verificationHash, user.id);
  if (user.email) await consumeEmailOtp(db, user.email);

  const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  const sessionToken =
    issueSession && updatedUser ? await deps.issueUserSession(req, res, updatedUser) : null;
  const issuedRef =
    sessionToken && typeof deps.sessionRef === 'function' ? deps.sessionRef(sessionToken) : null;
  return {
    ok: true,
    username: updatedUser.username,
    email: updatedUser.email,
    displayName: updatedUser.display_name,
    verifiedAt,
    verificationHash,
    sessionToken,
    ...(issuedRef ? { sessionRef: issuedRef } : {}),
    user: sessionToken ? await deps.formatUserPayload(updatedUser) : undefined,
  };
}

async function handleVerifyEmail(req, res, deps) {
  const ipRate = deps.checkRateLimit(
    `verifyip:${req.ip || 'local'}`,
    deps.limits.MAX_AUTH_ATTEMPTS_PER_WINDOW * 2
  );
  if (!ipRate.allowed) {
    return res.status(429).json({
      error: `인증 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: ipRate.retryAfterSec,
    });
  }
  const token = String(req.body?.token || '').trim();
  const code = String(req.body?.code || '').trim();
  const identifier = String(req.body?.identifier || req.body?.email || req.body?.username || '')
    .trim()
    .toLowerCase();
  const issueSession = Boolean(req.body?.issueSession);

  let verified;
  if (code && identifier) verified = await verifyEmailByCode(identifier, code, deps);
  else if (token) verified = await verifyEmailByToken(token, deps);
  else return res.status(400).json({ error: '6자리 인증코드 또는 인증 토큰이 필요합니다.' });

  if (!verified.ok) return res.status(verified.status).json(verified.body);
  return res.json(await finalizeVerifiedUser(req, res, verified.user, issueSession, deps));
}

async function handleLogin(req, res, deps) {
  const { username = '', password = '' } = req.body || {};
  const idClean = String(username).trim();
  const pwStr = typeof password === 'string' ? password : '';
  const loginBucketKey = `login:${req.ip || 'local'}:${idClean.toLowerCase()}`;

  const rate = deps.checkRateLimit(loginBucketKey, deps.limits.MAX_AUTH_ATTEMPTS_PER_WINDOW);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `로그인 시도가 너무 많습니다. ${rate.retryAfterSec}초 후에 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const snapshot = idClean
    ? await db
        .prepare('SELECT * FROM users WHERE username = ? OR lower(email) = lower(?)')
        .get(idClean, idClean)
    : null;
  const passwordValid = await verifyPasswordAsync(pwStr, snapshot ? snapshot.password_hash : DUMMY_PASSWORD_HASH);
  const user = snapshot && passwordValid
    ? await db.prepare('SELECT * FROM users WHERE id = ?').get(snapshot.id)
    : null;

  const authFields = [
    'password_hash', 'password_version', 'verified_at', 'verification_hash',
    'status', 'account_status', 'deleted_at', 'is_deleted', 'deleted',
  ];
  if (!user || authFields.some((field) => user[field] !== snapshot[field])) {
    return res.status(401).json({ error: '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.' });
  }
  if (!user.verified_at || !user.verification_hash) {
    const allowPreview = deps.isDevOtpPreviewAllowed();
    return res.status(403).json({
      error: '이메일 인증이 완료되지 않은 계정입니다. 먼저 이메일 인증을 완료해 주세요.',
      code: 'EMAIL_NOT_VERIFIED',
      username: user.username,
      email: user.email,
      // Dev preview only: stored tokens are hashed now, so only a legacy raw token can be shown.
      ...(allowPreview && user.verification_token && !isHashedVerificationSecret(user.verification_token)
        ? {
            verificationToken: user.verification_token,
            verifyUrl: `/?verify_token=${user.verification_token}`,
          }
        : {}),
    });
  }

  deps.rateBuckets.delete(loginBucketKey);
  const token = await deps.issueUserSession(req, res, user, { checkedPasswordHash: snapshot.password_hash });
  const ref = typeof deps.sessionRef === 'function' ? deps.sessionRef(token) : null;
  return res.json({ token, ...(ref ? { sessionRef: ref } : {}), user: await deps.formatUserPayload(user) });
}

async function handleSiteDemo(req, res, deps) {
  const rate = deps.checkRateLimit(`site-demo:${req.ip || 'local'}`, 60);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `데모 체험 요청이 너무 많습니다. ${rate.retryAfterSec}초 후에 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
  }
  const demoUser = await ensureSiteDemoAccount();
  if (!demoUser) {
    return res.status(503).json({ error: '사이트 데모 계정을 초기화할 수 없습니다.' });
  }
  const isEmbedRequest = Boolean(req.body?.embed);
  const token = await deps.issueUserSession(req, res, demoUser, {
    ttlMs: 2 * 60 * 60 * 1000,
    setCookie: !isEmbedRequest,
  });
  const ref = typeof deps.sessionRef === 'function' ? deps.sessionRef(token) : null;
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json({ token, ...(ref ? { sessionRef: ref } : {}), user: await deps.formatUserPayload(demoUser) });
}

/**
 * "Try onboarding from the start": every press gets its own temporary demo account, so two
 * visitors at the same time no longer reset each other. Accounts older than 24 hours are
 * swept here first (best effort); AI usage of all demo accounts shares one pool.
 */
async function handleOnboardingDemo(req, res, deps) {
  // Each press now creates a row: allow fewer presses per address than the shared reset did,
  // counted across server instances (shared table on Postgres).
  const rate = await deps.checkDistributedRateLimit(`onboarding-demo:${req.ip || 'local'}`, 20);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `온보딩 데모 요청이 너무 많습니다. ${rate.retryAfterSec}초 후에 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
  }
  if (typeof deps.purgeExpiredOnboardingDemoVisitors === 'function') {
    try {
      await deps.purgeExpiredOnboardingDemoVisitors();
    } catch (err) {
      console.warn('[OnboardingDemo] Expired visitor sweep failed:', err?.message || err);
    }
  }
  const demoUser = await createOnboardingDemoVisitorAccount();
  if (!demoUser) {
    return res.status(503).json({ error: '온보딩 데모 계정을 준비할 수 없습니다.' });
  }
  const token = await deps.issueUserSession(req, res, demoUser, {
    ttlMs: 2 * 60 * 60 * 1000,
    setCookie: true,
  });
  const ref = typeof deps.sessionRef === 'function' ? deps.sessionRef(token) : null;
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json({ token, ...(ref ? { sessionRef: ref } : {}), user: await deps.formatUserPayload(demoUser) });
}

export function registerAuthLegacyAndLoginRoutes(router, deps) {
  router.post('/auth/register', (req, res) => handleRegister(req, res, deps));
  router.post('/auth/resend-verification', (req, res) => handleResendVerification(req, res, deps));
  router.get('/auth/verify-info', (req, res) => handleVerifyInfo(req, res, deps));
  router.post('/auth/verify-email', (req, res) => handleVerifyEmail(req, res, deps));
  router.post('/auth/login', (req, res) => handleLogin(req, res, deps));
  router.post('/auth/site-demo', (req, res) => handleSiteDemo(req, res, deps));
  router.post('/auth/onboarding-demo', (req, res) => handleOnboardingDemo(req, res, deps));
}
