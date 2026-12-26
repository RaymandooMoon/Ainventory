/**
 * server/routes/authPasswordResetRoutes.js
 * ---------------------------------------------------------------------------
 * Password reset request & confirmation routes (DB-backed 6-digit OTP).
 *
 * Extracted from `server/api.js#createApiRouter` (Wave 1) with atomic
 * conditional token consumption, password update, and session revocation in a
 * single transaction (H-09).
 * Mounted in-place before `router.use(requireAuth)` with zero reverse imports.
 * Autonomous runner policy: BLOCKED (`^server/routes/auth*.js`).
 */

import db, { hashPassword } from '../db.js';
import {
  PASSWORD_RESET_COOLDOWN_MS,
  PASSWORD_RESET_TTL_MS,
  createPasswordResetToken,
  getPasswordResetRecord,
  normalizeGateEmail,
  verifyAndConsumePasswordResetToken,
} from '../cbtGateService.js';
import { sendPasswordResetEmail } from '../mailer.js';
import { SITE_DEMO_ROLE_CODE } from '../rbac.js';
import { revokeAllMcpOAuthForUser } from '../mcpRemoteServer.js';

async function checkResetCooldownAndMailer(cleanEmail) {
  if (
    String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production' &&
    !String(process.env.RESEND_API_KEY || '').trim()
  ) {
    return {
      status: 503,
      body: {
        ok: false,
        error: '이메일 발송 서비스가 아직 구성되지 않았습니다.',
        code: 'RESEND_API_KEY_NOT_CONFIGURED',
      },
    };
  }

  const prevToken = await getPasswordResetRecord(db, cleanEmail);
  if (!prevToken?.created_at) return null;
  const elapsedMs = Date.now() - Date.parse(prevToken.created_at);
  if (!Number.isFinite(elapsedMs) || elapsedMs >= PASSWORD_RESET_COOLDOWN_MS) return null;
  const retryAfterSec = Math.max(
    1,
    Math.ceil((PASSWORD_RESET_COOLDOWN_MS - elapsedMs) / 1000)
  );
  return {
    status: 429,
    body: {
      error: `재발송 쿨타임 중입니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
      code: 'RESEND_COOLDOWN',
      retryAfterSec,
    },
  };
}

async function checkResetRequestGuards(req, cleanEmail, deps) {
  const { checkRateLimit, limits } = deps;
  const ipRate = checkRateLimit(
    `pwresetip:${req.ip || 'local'}`,
    limits.MAX_DISPATCH_PER_WINDOW * 3
  );
  if (!ipRate.allowed) {
    return {
      status: 429,
      body: {
        error: `비밀번호 재설정 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      },
    };
  }

  const emailRate = checkRateLimit(`pwreset:${cleanEmail}`, limits.MAX_DISPATCH_PER_WINDOW);
  if (!emailRate.allowed) {
    return {
      status: 429,
      body: {
        error: `요청 한도를 초과했습니다. ${emailRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: emailRate.retryAfterSec,
      },
    };
  }

  const blocked = await checkResetCooldownAndMailer(cleanEmail);
  return blocked || { ok: true };
}

async function dispatchResetMailIfEligible(cleanEmail, rawLang, deps) {
  const user = await db
    .prepare('SELECT id, username, email, role FROM users WHERE lower(email) = ?')
    .get(cleanEmail);
  if (!user || user.role === SITE_DEMO_ROLE_CODE || user.username === 'site_demo') {
    return null;
  }

  const created = await createPasswordResetToken(db, {
    email: cleanEmail,
    ttlMs: PASSWORD_RESET_TTL_MS,
  });
  const lang = String(rawLang || 'ko').trim().toLowerCase() === 'en' ? 'en' : 'ko';
  const mailResult = await sendPasswordResetEmail(
    {
      to: cleanEmail,
      code: created.code,
      lang,
      expiresMinutes: Math.round(PASSWORD_RESET_TTL_MS / 60_000),
    },
    deps.mailerOptions
  );
  if (!mailResult.delivered && mailResult.provider !== 'outbox') {
    console.error(
      '[Auth Mailer] Password reset email send failed:',
      mailResult.error || mailResult.provider
    );
  }
  return deps.isDevOtpPreviewAllowed() ? created.code : null;
}

async function handlePasswordResetRequest(req, res, deps) {
  res.setHeader('Cache-Control', 'no-store');
  const cleanEmail = normalizeGateEmail(req.body?.email || '');
  if (!cleanEmail) {
    return res
      .status(400)
      .json({ error: '유효한 이메일 주소를 입력해 주세요.', code: 'INVALID_EMAIL' });
  }

  const guard = await checkResetRequestGuards(req, cleanEmail, deps);
  if (!guard.ok) return res.status(guard.status).json(guard.body);

  const devCode = await dispatchResetMailIfEligible(cleanEmail, req.body?.lang, deps);
  const payload = {
    ok: true,
    cooldownSec: 60,
    expiresInSec: Math.floor(PASSWORD_RESET_TTL_MS / 1000),
    message: '비밀번호 재설정 안내를 발송했습니다. 이메일 받은편지함을 확인해 주세요.',
  };
  if (devCode && deps.isDevOtpPreviewAllowed()) {
    payload.devOtpCode = devCode;
    payload.devPreviewCode = devCode;
  }
  return res.json(payload);
}

async function confirmPasswordResetTx(cleanEmail, code, nextPassword) {
  return db.transaction(async (tx) => {
    const conn = tx || db;
    const tokenResult = await verifyAndConsumePasswordResetToken(conn, {
      email: cleanEmail,
      code,
    });
    if (!tokenResult.ok) {
      return {
        ok: false,
        status: tokenResult.status || 400,
        body: {
          error: tokenResult.error,
          code: tokenResult.code,
          ...(tokenResult.remainingAttempts !== undefined
            ? { remainingAttempts: tokenResult.remainingAttempts }
            : {}),
        },
      };
    }

    const user = await conn
      .prepare('SELECT id, username, email, role FROM users WHERE lower(email) = ?')
      .get(cleanEmail);
    if (!user || user.role === SITE_DEMO_ROLE_CODE || user.username === 'site_demo') {
      return {
        ok: false,
        status: 400,
        body: { error: '비밀번호를 재설정할 수 없는 계정입니다.', code: 'RESET_NOT_ALLOWED' },
      };
    }

    const nextHash = hashPassword(nextPassword);
    await conn.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, user.id);
    await conn.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    const mcpRevoked = await revokeAllMcpOAuthForUser(conn, user.id);
    return { ok: true, user, mcpAppsRevoked: Boolean(mcpRevoked?.hadConnectedApps) };
  });
}

function parsePasswordResetConfirmInput(body, limits) {
  const cleanEmail = normalizeGateEmail(body?.email || '');
  const code = String(body?.code || '').trim();
  const rawNewPassword = body?.newPassword ?? body?.password ?? '';
  const nextPassword =
    typeof rawNewPassword === 'string' ? rawNewPassword : String(rawNewPassword);

  if (!cleanEmail || !code) {
    return {
      ok: false,
      status: 400,
      body: { error: '이메일과 6자리 재설정 코드를 입력해 주세요.', code: 'RESET_CODE_REQUIRED' },
    };
  }
  if (nextPassword.length < limits.MIN_PASSWORD_LEN || nextPassword.length > limits.MAX_PASSWORD_LEN) {
    return {
      ok: false,
      status: 400,
      body: {
        error: `새 비밀번호는 ${limits.MIN_PASSWORD_LEN}자 이상 ${limits.MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
        code: 'INVALID_NEW_PASSWORD',
      },
    };
  }
  return { ok: true, cleanEmail, code, nextPassword };
}

async function handlePasswordResetConfirm(req, res, deps) {
  const { checkRateLimit, rateBuckets, limits } = deps;
  res.setHeader('Cache-Control', 'no-store');
  const ipRate = checkRateLimit(
    `pwresetconfirm:${req.ip || 'local'}`,
    limits.MAX_AUTH_ATTEMPTS_PER_WINDOW
  );
  if (!ipRate.allowed) {
    return res.status(429).json({
      error: `요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: ipRate.retryAfterSec,
    });
  }

  const parsed = parsePasswordResetConfirmInput(req.body, limits);
  if (!parsed.ok) return res.status(parsed.status).json(parsed.body);

  const outcome = await confirmPasswordResetTx(
    parsed.cleanEmail,
    parsed.code,
    parsed.nextPassword
  );
  if (!outcome.ok) return res.status(outcome.status).json(outcome.body);

  rateBuckets.delete(`login:${req.ip || 'local'}:${parsed.cleanEmail}`);
  rateBuckets.delete(
    `login:${req.ip || 'local'}:${String(outcome.user.username || '').toLowerCase()}`
  );
  const mcpAppsRevoked = Boolean(outcome.mcpAppsRevoked);
  return res.json({
    ok: true,
    sessionsRevoked: true,
    mcpAppsRevoked,
    message: mcpAppsRevoked
      ? '비밀번호를 재설정했어요. 다른 기기는 로그아웃되었고, 연결한 외부 AI 앱도 다시 연결해야 해요. 새 비밀번호로 다시 로그인해 주세요.'
      : '비밀번호를 재설정했어요. 다른 기기는 로그아웃되었어요. 새 비밀번호로 다시 로그인해 주세요.',
  });
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerAuthPasswordResetRoutes(router, deps) {
  router.post('/auth/password-reset/request', (req, res) =>
    handlePasswordResetRequest(req, res, deps)
  );
  router.post('/auth/password-reset/confirm', (req, res) =>
    handlePasswordResetConfirm(req, res, deps)
  );
}
