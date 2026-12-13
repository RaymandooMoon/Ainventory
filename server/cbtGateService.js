/**
 * server/cbtGateService.js
 * ---------------------------------------------------------------------------
 * Persistent (SQLite + PostgreSQL compatible) service for:
 *   1. Email verification OTP codes (`email_otp_codes`)
 *   2. Password reset tokens (`password_reset_tokens`)
 *   3. Closed Beta Test (CBT) invite codes (`cbt_invite_codes`)
 *   4. CBT allowlisted emails (`cbt_allowlist_emails`)
 *
 * Security invariants:
 *   - All OTP / reset codes are stored exclusively as domain-separated SHA-256 digests.
 *   - Constant-time comparisons (`crypto.timingSafeEqual`) on hex digests.
 *   - Invite code redemptions use conditional atomic SQL updates (`used_count < max_uses`).
 *   - Gate defaults to OFF unless `process.env.CBT_INVITE_GATE_ENABLED === 'true'`.
 */

import crypto from 'node:crypto';

export const EMAIL_OTP_TTL_MS = 10 * 60 * 1000;
export const EMAIL_OTP_MAX_ATTEMPTS = 5;
export const EMAIL_OTP_COOLDOWN_MS = 60 * 1000;

export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
export const PASSWORD_RESET_MAX_ATTEMPTS = 5;
export const PASSWORD_RESET_COOLDOWN_MS = 60 * 1000;

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@]{2,}$/;
const INVITE_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,47}$/;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function withPgReturning(db, sql, pkCol) {
  return db?.dialect === 'postgres' ? `${sql} RETURNING ${pkCol}` : sql;
}

export function isCbtGateEnabled(env = process.env) {
  return String(env?.CBT_INVITE_GATE_ENABLED || '').trim().toLowerCase() === 'true';
}

export function normalizeGateEmail(raw) {
  if (typeof raw !== 'string') return '';
  for (let i = 0; i < raw.length; i += 1) {
    if (raw.charCodeAt(i) <= 0x1f) return '';
  }
  const clean = raw.trim().toLowerCase();
  if (!clean || clean.length > 160 || !EMAIL_RE.test(clean)) return '';
  return clean;
}

export function normalizeInviteCode(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!INVITE_CODE_RE.test(clean)) return '';
  return clean;
}

export function generateInviteCode(prefix = 'CBT') {
  const cleanPrefix =
    String(prefix || 'CBT')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8) || 'CBT';
  const pickChunk = (len) => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += INVITE_ALPHABET[crypto.randomInt(0, INVITE_ALPHABET.length)];
    }
    return out;
  };
  return `${cleanPrefix}-${pickChunk(4)}-${pickChunk(4)}`;
}

export function hashGateCode(purpose, email, rawCode) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCode = String(rawCode || '').trim();
  return crypto
    .createHash('sha256')
    .update(`ainvtry-gate-v1:${purpose}:${cleanEmail}:${cleanCode}`)
    .digest('hex');
}

function timingSafeHexEquals(expectedHex, actualHex) {
  if (
    typeof expectedHex !== 'string' ||
    typeof actualHex !== 'string' ||
    expectedHex.length === 0 ||
    expectedHex.length !== actualHex.length ||
    expectedHex.length % 2 !== 0
  ) {
    return false;
  }
  try {
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(actualHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function safeParseJson(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function ensureCbtGateTables(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS email_otp_codes (
      email TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'register',
      payload_json TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      email TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cbt_invite_codes (
      code TEXT PRIMARY KEY,
      label TEXT,
      max_uses INTEGER NOT NULL DEFAULT 1,
      used_count INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cbt_allowlist_emails (
      email TEXT PRIMARY KEY,
      note TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cbt_invite_codes_active ON cbt_invite_codes(active);
    CREATE INDEX IF NOT EXISTS idx_cbt_allowlist_active ON cbt_allowlist_emails(active);
  `);
}

// ===========================================================================
// 1. DB-Backed Email Verification OTPs (`email_otp_codes`)
// ===========================================================================

export async function getEmailOtpRecord(db, email) {
  const cleanEmail = normalizeGateEmail(email);
  if (!cleanEmail) return null;
  const row = await db
    .prepare('SELECT * FROM email_otp_codes WHERE email = ?')
    .get(cleanEmail);
  if (!row) return null;
  return {
    ...row,
    attempts: Number(row.attempts || 0),
    payload: safeParseJson(row.payload_json),
  };
}

export async function createEmailOtp(
  db,
  { email, code = null, purpose = 'register', payload = null, ttlMs = EMAIL_OTP_TTL_MS }
) {
  const cleanEmail = normalizeGateEmail(email);
  if (!cleanEmail) {
    throw new Error('유효한 이메일 주소를 입력해 주세요.');
  }
  const cleanPurpose = String(purpose || 'register').trim().slice(0, 40) || 'register';
  const otpCode =
    code && /^\d{6}$/.test(String(code).trim())
      ? String(code).trim()
      : String(crypto.randomInt(100000, 1000000));
  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + Math.max(60_000, Number(ttlMs) || EMAIL_OTP_TTL_MS)).toISOString();
  const codeHash = hashGateCode(cleanPurpose, cleanEmail, otpCode);
  const payloadObj = {
    verified: false,
    ...(payload && typeof payload === 'object' ? payload : {}),
  };
  const payloadJson = JSON.stringify(payloadObj);

  const upsertSql = withPgReturning(
    db,
    `INSERT INTO email_otp_codes (email, code_hash, purpose, payload_json, attempts, expires_at, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       code_hash = excluded.code_hash,
       purpose = excluded.purpose,
       payload_json = excluded.payload_json,
       attempts = 0,
       expires_at = excluded.expires_at,
       created_at = excluded.created_at`,
    'email'
  );
  await db
    .prepare(upsertSql)
    .run(cleanEmail, codeHash, cleanPurpose, payloadJson, expiresAt, createdAt);

  return {
    email: cleanEmail,
    code: otpCode,
    purpose: cleanPurpose,
    expiresAt,
    createdAt,
  };
}

export async function consumeEmailOtp(db, email, expectedCodeHash = null, purpose = null) {
  const cleanEmail = normalizeGateEmail(email);
  if (!cleanEmail) return false;
  if (expectedCodeHash) {
    const cleanPurpose = purpose ? String(purpose).trim() : '';
    const info = cleanPurpose
      ? await db
          .prepare('DELETE FROM email_otp_codes WHERE email = ? AND purpose = ? AND code_hash = ?')
          .run(cleanEmail, cleanPurpose, String(expectedCodeHash))
      : await db
          .prepare('DELETE FROM email_otp_codes WHERE email = ? AND code_hash = ?')
          .run(cleanEmail, String(expectedCodeHash));
    return Number(info?.changes || 0) === 1;
  }
  const info = await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run(cleanEmail);
  return Number(info?.changes || 0) > 0;
}

const OTP_ALREADY_USED_ERROR = Object.freeze({
  ok: false,
  status: 400,
  code: 'OTP_ALREADY_USED',
  error: '이메일 인증코드가 이미 사용되었거나 만료되었습니다.',
});

export async function verifyEmailOtp(
  db,
  {
    email,
    code = '',
    purpose = 'register',
    consume = false,
    markVerified = false,
    acceptAlreadyVerified = false,
    maxAttempts = EMAIL_OTP_MAX_ATTEMPTS,
  }
) {
  const cleanEmail = normalizeGateEmail(email);
  const cleanCode = String(code || '').trim();
  const cleanPurpose = String(purpose || 'register').trim() || 'register';

  if (!cleanEmail) {
    return { ok: false, status: 400, code: 'INVALID_EMAIL', error: '유효한 이메일 주소를 입력해 주세요.' };
  }

  const record = await getEmailOtpRecord(db, cleanEmail);
  if (!record || record.purpose !== cleanPurpose) {
    return {
      ok: false,
      status: 400,
      code: 'OTP_NOT_FOUND',
      error: '유효한 인증코드 요청 내역이 없습니다. 먼저 인증번호를 요청해 주세요.',
    };
  }

  const expiresMs = Date.parse(record.expires_at);
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run(cleanEmail);
    return {
      ok: false,
      status: 400,
      code: 'OTP_EXPIRED',
      error: '인증코드 유효시간(10분)이 만료되었습니다. 인증번호를 다시 요청해 주세요.',
    };
  }

  if (record.attempts >= maxAttempts) {
    await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run(cleanEmail);
    return {
      ok: false,
      status: 429,
      code: 'OTP_ATTEMPTS_EXCEEDED',
      error: `인증번호 입력 실패 횟수(${maxAttempts}회)를 초과했습니다. 인증번호를 다시 발송해 주세요.`,
    };
  }

  if (acceptAlreadyVerified && record.payload?.verified === true) {
    if (consume && !(await consumeEmailOtp(db, cleanEmail, record.code_hash, cleanPurpose))) {
      return { ...OTP_ALREADY_USED_ERROR };
    }
    return { ok: true, email: cleanEmail, payload: record.payload, codeHash: record.code_hash };
  }

  if (!cleanCode) {
    return { ok: false, status: 400, code: 'OTP_REQUIRED', error: '이메일 인증코드 확인이 필요합니다.' };
  }

  const reserved = await db
    .prepare('UPDATE email_otp_codes SET attempts = attempts + 1 WHERE email = ? AND attempts < ?')
    .run(cleanEmail, maxAttempts);
  if (Number(reserved?.changes || 0) === 0) {
    await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run(cleanEmail);
    return {
      ok: false,
      status: 429,
      code: 'OTP_ATTEMPTS_EXCEEDED',
      error: `인증번호 입력 실패 횟수(${maxAttempts}회)를 초과했습니다. 인증번호를 다시 발송해 주세요.`,
    };
  }

  const candidateHash = hashGateCode(cleanPurpose, cleanEmail, cleanCode);
  if (!timingSafeHexEquals(record.code_hash, candidateHash)) {
    const afterRow = await db
      .prepare('SELECT attempts FROM email_otp_codes WHERE email = ?')
      .get(cleanEmail);
    const usedAttempts = Number(afterRow?.attempts || maxAttempts);
    const remainingAttempts = Math.max(0, maxAttempts - usedAttempts);
    if (usedAttempts >= maxAttempts) {
      await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run(cleanEmail);
    }
    return {
      ok: false,
      status: 400,
      code: 'OTP_MISMATCH',
      remainingAttempts,
      error: `인증코드 6자리가 일치하지 않습니다. (남은 시도 ${remainingAttempts}회)`,
    };
  }

  if (consume) {
    if (!(await consumeEmailOtp(db, cleanEmail, candidateHash, cleanPurpose))) {
      return { ...OTP_ALREADY_USED_ERROR };
    }
  } else if (markVerified) {
    const nextPayload = { ...record.payload, verified: true, verifiedAt: new Date().toISOString() };
    const extendedExpiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS).toISOString();
    await db
      .prepare('UPDATE email_otp_codes SET payload_json = ?, attempts = 0, expires_at = ? WHERE email = ?')
      .run(JSON.stringify(nextPayload), extendedExpiresAt, cleanEmail);
    return { ok: true, email: cleanEmail, payload: nextPayload, codeHash: candidateHash };
  } else {
    // Refund reserved attempt on valid non-consumed check so legitimate retries do not exhaust quota
    await db
      .prepare(
        'UPDATE email_otp_codes SET attempts = CASE WHEN attempts > 0 THEN attempts - 1 ELSE 0 END WHERE email = ?'
      )
      .run(cleanEmail);
  }

  return { ok: true, email: cleanEmail, payload: record.payload, codeHash: candidateHash };
}

// ===========================================================================
// 2. DB-Backed Password Reset Tokens (`password_reset_tokens`)
// ===========================================================================

export async function getPasswordResetRecord(db, email) {
  const cleanEmail = normalizeGateEmail(email);
  if (!cleanEmail) return null;
  const row = await db
    .prepare('SELECT * FROM password_reset_tokens WHERE email = ?')
    .get(cleanEmail);
  if (!row) return null;
  return { ...row, attempts: Number(row.attempts || 0) };
}

export async function createPasswordResetToken(
  db,
  { email, ttlMs = PASSWORD_RESET_TTL_MS }
) {
  const cleanEmail = normalizeGateEmail(email);
  if (!cleanEmail) throw new Error('유효한 이메일 주소를 입력해 주세요.');
  const resetCode = String(crypto.randomInt(100000, 1000000));
  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(
    nowMs + Math.max(60_000, Number(ttlMs) || PASSWORD_RESET_TTL_MS)
  ).toISOString();
  const codeHash = hashGateCode('password_reset', cleanEmail, resetCode);

  const upsertSql = withPgReturning(
    db,
    `INSERT INTO password_reset_tokens (email, code_hash, attempts, expires_at, created_at)
     VALUES (?, ?, 0, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       code_hash = excluded.code_hash,
       attempts = 0,
       expires_at = excluded.expires_at,
       created_at = excluded.created_at`,
    'email'
  );
  await db.prepare(upsertSql).run(cleanEmail, codeHash, expiresAt, createdAt);
  return { email: cleanEmail, code: resetCode, expiresAt, createdAt };
}

export async function verifyAndConsumePasswordResetToken(
  db,
  { email, code, maxAttempts = PASSWORD_RESET_MAX_ATTEMPTS }
) {
  const cleanEmail = normalizeGateEmail(email);
  const cleanCode = String(code || '').trim();
  if (!cleanEmail || !cleanCode) {
    return {
      ok: false,
      status: 400,
      code: 'RESET_CODE_REQUIRED',
      error: '이메일과 6자리 재설정 코드를 입력해 주세요.',
    };
  }

  const record = await getPasswordResetRecord(db, cleanEmail);
  if (!record) {
    return {
      ok: false,
      status: 400,
      code: 'RESET_CODE_INVALID',
      error: '유효하지 않거나 만료된 비밀번호 재설정 코드입니다.',
    };
  }

  const expiresMs = Date.parse(record.expires_at);
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    await db.prepare('DELETE FROM password_reset_tokens WHERE email = ?').run(cleanEmail);
    return {
      ok: false,
      status: 400,
      code: 'RESET_CODE_EXPIRED',
      error: '비밀번호 재설정 코드(15분)가 만료되었습니다. 코드를 다시 요청해 주세요.',
    };
  }

  const reserved = await db
    .prepare(
      'UPDATE password_reset_tokens SET attempts = attempts + 1 WHERE email = ? AND attempts < ?'
    )
    .run(cleanEmail, maxAttempts);
  if (Number(reserved?.changes || 0) === 0) {
    await db.prepare('DELETE FROM password_reset_tokens WHERE email = ?').run(cleanEmail);
    return {
      ok: false,
      status: 429,
      code: 'RESET_ATTEMPTS_EXCEEDED',
      error: `재설정 코드 입력 실패 횟수(${maxAttempts}회)를 초과했습니다. 코드를 다시 요청해 주세요.`,
    };
  }

  const candidateHash = hashGateCode('password_reset', cleanEmail, cleanCode);
  if (!timingSafeHexEquals(record.code_hash, candidateHash)) {
    const afterRow = await db
      .prepare('SELECT attempts FROM password_reset_tokens WHERE email = ?')
      .get(cleanEmail);
    const usedAttempts = Number(afterRow?.attempts || maxAttempts);
    const remainingAttempts = Math.max(0, maxAttempts - usedAttempts);
    if (usedAttempts >= maxAttempts) {
      await db.prepare('DELETE FROM password_reset_tokens WHERE email = ?').run(cleanEmail);
    }
    return {
      ok: false,
      status: 400,
      code: 'RESET_CODE_MISMATCH',
      remainingAttempts,
      error: `재설정 코드가 일치하지 않습니다. (남은 시도 ${remainingAttempts}회)`,
    };
  }

  const consumed = await db
    .prepare('DELETE FROM password_reset_tokens WHERE email = ? AND code_hash = ?')
    .run(cleanEmail, candidateHash);
  if (Number(consumed?.changes || 0) !== 1) {
    return {
      ok: false,
      status: 400,
      code: 'RESET_CODE_INVALID',
      error: '유효하지 않거나 만료된 비밀번호 재설정 코드입니다.',
    };
  }
  return { ok: true, email: cleanEmail };
}

// ===========================================================================
// 3. CBT Invite Code Gate & Allowlist Validation + CRUD
// ===========================================================================

export async function validateCbtAccess(db, { email = '', inviteCode = '' } = {}, env = process.env) {
  if (!isCbtGateEnabled(env)) {
    return { allowed: true, gateEnabled: false, matchedBy: null };
  }

  const cleanEmail = normalizeGateEmail(email);
  if (cleanEmail) {
    const allowRow = await db
      .prepare('SELECT email, active FROM cbt_allowlist_emails WHERE email = ? AND active = 1')
      .get(cleanEmail);
    if (allowRow) {
      return {
        allowed: true,
        gateEnabled: true,
        matchedBy: 'allowlist',
        email: cleanEmail,
      };
    }
  }

  const rawCode = String(inviteCode || '').trim();
  if (!rawCode) {
    return {
      allowed: false,
      gateEnabled: true,
      status: 403,
      code: 'CBT_INVITE_REQUIRED',
      error: '비공개 베타(CBT) 기간입니다. 유효한 초대 코드를 입력하거나 사전 승인된 이메일로 가입해 주세요.',
    };
  }

  const normalizedCode = normalizeInviteCode(rawCode);
  if (!normalizedCode) {
    return {
      allowed: false,
      gateEnabled: true,
      status: 403,
      code: 'CBT_INVITE_INVALID',
      error: '유효하지 않은 CBT 초대 코드입니다.',
    };
  }

  const invite = await db
    .prepare('SELECT * FROM cbt_invite_codes WHERE code = ? AND active = 1')
    .get(normalizedCode);

  if (!invite) {
    return {
      allowed: false,
      gateEnabled: true,
      status: 403,
      code: 'CBT_INVITE_INVALID',
      error: '유효하지 않거나 비활성화된 CBT 초대 코드입니다.',
    };
  }

  if (invite.expires_at) {
    const expiresMs = Date.parse(invite.expires_at);
    if (Number.isFinite(expiresMs) && Date.now() > expiresMs) {
      return {
        allowed: false,
        gateEnabled: true,
        status: 403,
        code: 'CBT_INVITE_EXPIRED',
        error: '만료된 CBT 초대 코드입니다.',
      };
    }
  }

  if (Number(invite.used_count || 0) >= Number(invite.max_uses || 1)) {
    return {
      allowed: false,
      gateEnabled: true,
      status: 403,
      code: 'CBT_INVITE_EXHAUSTED',
      error: '사용 가능 횟수가 모두 소진된 CBT 초대 코드입니다.',
    };
  }

  return {
    allowed: true,
    gateEnabled: true,
    matchedBy: 'invite_code',
    inviteCode: normalizedCode,
  };
}

/**
 * Atomically increments `used_count` for a valid, active, non-expired, under-limit CBT invite code.
 * Call inside the user creation transaction so failures roll back automatically.
 */
export async function redeemCbtInviteCode(db, inviteCode) {
  const normalizedCode = normalizeInviteCode(inviteCode);
  if (!normalizedCode) {
    return {
      ok: false,
      status: 403,
      code: 'CBT_INVITE_INVALID',
      error: '유효하지 않은 CBT 초대 코드입니다.',
    };
  }

  const nowIso = new Date().toISOString();
  const info = await db
    .prepare(
      `UPDATE cbt_invite_codes
       SET used_count = used_count + 1
       WHERE code = ?
         AND active = 1
         AND used_count < max_uses
         AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)`
    )
    .run(normalizedCode, nowIso);

  if (Number(info?.changes || 0) !== 1) {
    return {
      ok: false,
      status: 403,
      code: 'CBT_INVITE_EXHAUSTED',
      error: '초대 코드가 만료되었거나 사용 한도를 초과했습니다.',
    };
  }

  return { ok: true, code: normalizedCode };
}

export async function listCbtInviteCodes(db) {
  const rows = await db
    .prepare(
      `SELECT code, label, max_uses, used_count, active, expires_at, created_by, created_at
       FROM cbt_invite_codes
       ORDER BY created_at DESC`
    )
    .all();
  return rows.map((r) => ({
    code: r.code,
    label: r.label || '',
    maxUses: Number(r.max_uses || 1),
    usedCount: Number(r.used_count || 0),
    active: Number(r.active || 0) === 1,
    expiresAt: r.expires_at || null,
    createdBy: r.created_by || null,
    createdAt: r.created_at,
  }));
}

export async function createCbtInviteCode(
  db,
  { code = '', label = '', maxUses = 1, expiresAt = null, createdBy = null } = {}
) {
  const normalizedCode = code ? normalizeInviteCode(code) : generateInviteCode('CBT');
  if (!normalizedCode) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_INVITE_CODE',
      error: '초대 코드는 영문/숫자/하이픈 3~48자로 입력해 주세요.',
    };
  }

  const parsedMaxUses = Number(maxUses);
  if (!Number.isInteger(parsedMaxUses) || parsedMaxUses < 1 || parsedMaxUses > 10000) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_MAX_USES',
      error: '최대 사용 횟수는 1 이상 10,000 이하의 정수여야 합니다.',
    };
  }

  let normalizedExpiresAt = null;
  if (expiresAt !== null && expiresAt !== undefined && String(expiresAt).trim() !== '') {
    const parsedMs = Date.parse(String(expiresAt).trim());
    if (!Number.isFinite(parsedMs)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_EXPIRES_AT',
        error: '유효한 만료 일시(ISO 8601)를 입력해 주세요.',
      };
    }
    normalizedExpiresAt = new Date(parsedMs).toISOString();
  }

  const existing = await db
    .prepare('SELECT code FROM cbt_invite_codes WHERE code = ?')
    .get(normalizedCode);
  if (existing) {
    return {
      ok: false,
      status: 409,
      code: 'INVITE_CODE_EXISTS',
      error: '이미 등록된 초대 코드입니다.',
    };
  }

  const cleanLabel = String(label || '').trim().slice(0, 120) || null;
  const cleanCreatedBy = String(createdBy || '').trim().slice(0, 80) || null;
  const nowIso = new Date().toISOString();

  const insertSql = withPgReturning(
    db,
    `INSERT INTO cbt_invite_codes (code, label, max_uses, used_count, active, expires_at, created_by, created_at)
     VALUES (?, ?, ?, 0, 1, ?, ?, ?)`,
    'code'
  );
  await db
    .prepare(insertSql)
    .run(normalizedCode, cleanLabel, parsedMaxUses, normalizedExpiresAt, cleanCreatedBy, nowIso);

  return {
    ok: true,
    invite: {
      code: normalizedCode,
      label: cleanLabel || '',
      maxUses: parsedMaxUses,
      usedCount: 0,
      active: true,
      expiresAt: normalizedExpiresAt,
      createdBy: cleanCreatedBy,
      createdAt: nowIso,
    },
  };
}

export async function deleteCbtInviteCode(db, code) {
  const normalizedCode = normalizeInviteCode(code);
  if (!normalizedCode) {
    return { ok: false, status: 400, code: 'INVALID_INVITE_CODE', error: '유효하지 않은 초대 코드입니다.' };
  }
  const info = await db.prepare('DELETE FROM cbt_invite_codes WHERE code = ?').run(normalizedCode);
  if (Number(info?.changes || 0) === 0) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: '초대 코드를 찾을 수 없습니다.' };
  }
  return { ok: true, deletedCode: normalizedCode };
}

export async function listCbtAllowlistEmails(db) {
  const rows = await db
    .prepare(
      `SELECT email, note, active, created_by, created_at
       FROM cbt_allowlist_emails
       ORDER BY created_at DESC`
    )
    .all();
  return rows.map((r) => ({
    email: r.email,
    note: r.note || '',
    active: Number(r.active || 0) === 1,
    createdBy: r.created_by || null,
    createdAt: r.created_at,
  }));
}

export async function addCbtAllowlistEmail(
  db,
  { email = '', note = '', createdBy = null } = {}
) {
  const cleanEmail = normalizeGateEmail(email);
  if (!cleanEmail) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_EMAIL',
      error: '유효한 이메일 주소를 입력해 주세요.',
    };
  }
  const cleanNote = String(note || '').trim().slice(0, 200) || null;
  const cleanCreatedBy = String(createdBy || '').trim().slice(0, 80) || null;
  const nowIso = new Date().toISOString();

  const upsertSql = withPgReturning(
    db,
    `INSERT INTO cbt_allowlist_emails (email, note, active, created_by, created_at)
     VALUES (?, ?, 1, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       note = COALESCE(excluded.note, cbt_allowlist_emails.note),
       active = 1`,
    'email'
  );
  await db.prepare(upsertSql).run(cleanEmail, cleanNote, cleanCreatedBy, nowIso);

  const row = await db
    .prepare('SELECT email, note, active, created_by, created_at FROM cbt_allowlist_emails WHERE email = ?')
    .get(cleanEmail);

  return {
    ok: true,
    entry: {
      email: row.email,
      note: row.note || '',
      active: Number(row.active || 0) === 1,
      createdBy: row.created_by || null,
      createdAt: row.created_at,
    },
  };
}

export async function removeCbtAllowlistEmail(db, email) {
  const cleanEmail = normalizeGateEmail(email);
  if (!cleanEmail) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_EMAIL',
      error: '유효한 이메일 주소를 입력해 주세요.',
    };
  }
  const info = await db.prepare('DELETE FROM cbt_allowlist_emails WHERE email = ?').run(cleanEmail);
  if (Number(info?.changes || 0) === 0) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: '허용 목록에서 이메일을 찾을 수 없습니다.' };
  }
  return { ok: true, deletedEmail: cleanEmail };
}
