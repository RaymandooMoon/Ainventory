/**
 * server/aiCredentialService.js
 * ---------------------------------------------------------------------------
 * Phase 2 — Always-On Closet AI Credentials & Managed Credits Service:
 *  - Track A: OpenRouter OAuth PKCE (1-Click SSO) with AES-256-GCM at-rest
 *    encryption of user API keys (ciphertext + masked prefix only; raw key
 *    never returned to clients or logged).
 *  - Managed AI Credits (`ai_credit_ledger`): Pro monthly included credits
 *    (default 200) + Free starter trial credits (10) + `curator_ai_synergy`
 *    skill bonus (+20), with atomic transactional debit & automatic refund.
 */

import crypto from 'node:crypto';
import { createServerLogger, isBenignDdlError } from './serverLogger.js';

const serverLog = createServerLogger('aiCredentialService');

export const OPENROUTER_AUTH_BASE_URL = 'https://openrouter.ai/auth';
export const OPENROUTER_KEY_EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';
export const PKCE_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_FREE_MONTHLY_AI_CREDITS = 10;
export const DEFAULT_PRO_MONTHLY_AI_CREDITS = 200;

export const OPENROUTER_CURATED_MODELS = Object.freeze([
  Object.freeze({
    id: 'openrouter/auto',
    labelKo: 'OpenRouter 자동 최적 (추천)',
    labelEn: 'OpenRouter Auto (Recommended)',
    tier: 'balanced',
  }),
  Object.freeze({
    id: 'google/gemini-2.5-flash',
    labelKo: 'Gemini 2.5 Flash (빠른 코디 제안)',
    labelEn: 'Gemini 2.5 Flash (Fast Styling)',
    tier: 'fast',
  }),
  Object.freeze({
    id: 'anthropic/claude-sonnet-4',
    labelKo: 'Claude Sonnet 4 (심층 스타일 분석)',
    labelEn: 'Claude Sonnet 4 (Deep Styling)',
    tier: 'premium',
  }),
  Object.freeze({
    id: 'openai/gpt-4.1-mini',
    labelKo: 'GPT-4.1 Mini (균형형 스타일리스트)',
    labelEn: 'GPT-4.1 Mini (Balanced Stylist)',
    tier: 'balanced',
  }),
]);

const CURATED_MODEL_ID_SET = new Set(OPENROUTER_CURATED_MODELS.map((m) => m.id));
const initializedDbs = new WeakSet();

function isProductionRuntime(env = process.env) {
  return (
    env.NODE_ENV === 'production' ||
    Boolean(env.K_SERVICE) ||
    env.RENDER === 'true'
  );
}

const AES_256_KEY_BYTES = 32;

function assertAes256Key(key) {
  if (!Buffer.isBuffer(key) || key.length !== AES_256_KEY_BYTES) {
    // Never include key material in the error message
    throw new Error('AI credential encryption key must resolve to exactly 32 bytes');
  }
  return key;
}

function resolveEncryptionKeyBytes(env = process.env) {
  return assertAes256Key(deriveEncryptionKeyBytes(env));
}

function deriveEncryptionKeyBytes(env) {
  const raw = String(env.AI_CREDENTIAL_ENCRYPTION_KEY || '').trim();
  const isProd = isProductionRuntime(env);
  if (raw) {
    if (isProd && raw.length < 32) {
      throw new Error('AI_CREDENTIAL_ENCRYPTION_KEY must be at least 32 characters in production');
    }
    // Support 64-hex (32-byte raw) or strong passphrase hashed via SHA-256
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    return crypto.createHash('sha256').update(`ainventory:ai-cred:v1:${raw}`).digest();
  }
  if (isProd) {
    throw new Error('AI_CREDENTIAL_ENCRYPTION_KEY is required in production');
  }
  const fallbackSeed = String(env.SESSION_SECRET || 'ainventory-local-dev-ai-cred-key');
  return crypto.createHash('sha256').update(`ainventory:ai-cred:dev:${fallbackSeed}`).digest();
}

export function encryptCredentialSecret(plaintext, env = process.env, aad = '') {
  const text = String(plaintext || '').trim();
  if (!text) throw new Error('Cannot encrypt empty credential');
  const key = resolveEncryptionKeyBytes(env);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const cleanAad = String(aad || '').trim();
  if (cleanAad) {
    cipher.setAAD(Buffer.from(cleanAad, 'utf8'));
  }
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    aad: Boolean(cleanAad),
    iv: iv.toString('base64url'),
    tag: authTag.toString('base64url'),
    ct: encrypted.toString('base64url'),
  });
}

export function decryptCredentialSecret(serializedJson, env = process.env, aad = '') {
  if (!serializedJson || typeof serializedJson !== 'string') return null;
  try {
    const parsed = JSON.parse(serializedJson);
    if (!parsed || parsed.v !== 1 || parsed.alg !== 'aes-256-gcm') return null;
    const key = resolveEncryptionKeyBytes(env);
    const iv = Buffer.from(String(parsed.iv || ''), 'base64url');
    const tag = Buffer.from(String(parsed.tag || ''), 'base64url');
    const ct = Buffer.from(String(parsed.ct || ''), 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ct.length === 0) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    const cleanAad = String(aad || '').trim();
    // AAD binding must match in BOTH directions: an AAD-bound envelope needs the AAD, and a
    // caller that expects AAD binding must not accept an unbound (swappable) envelope.
    if (Boolean(parsed.aad) !== Boolean(cleanAad)) return null;
    if (cleanAad) {
      decipher.setAAD(Buffer.from(cleanAad, 'utf8'));
    }
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function maskApiKeyPrefix(rawKey) {
  const clean = String(rawKey || '').trim();
  if (clean.length <= 10) return '****';
  return `${clean.slice(0, 10)}••••${clean.slice(-4)}`;
}

export function computePkceS256Challenge(codeVerifier) {
  return crypto
    .createHash('sha256')
    .update(String(codeVerifier || ''), 'utf8')
    .digest('base64url');
}

export function getCurrentPeriodYm(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 7); // YYYY-MM
}

export function resolveMonthlyCreditAllowance({
  subscriptionTier = 'free',
  role = 'member',
  bonusMonthlyAiCredits = 0,
  env = process.env,
}) {
  const isPro =
    role === 'admin' ||
    String(subscriptionTier || '').trim().toLowerCase() === 'pro' ||
    String(subscriptionTier || '').trim().toLowerCase() === 'premium';
  const envPro = Number(env.PRO_MONTHLY_AI_CREDITS);
  const base = isPro
    ? Number.isFinite(envPro) && envPro >= 0
      ? Math.floor(envPro)
      : DEFAULT_PRO_MONTHLY_AI_CREDITS
    : DEFAULT_FREE_MONTHLY_AI_CREDITS;
  const skillBonus = Math.max(0, Math.floor(Number(bonusMonthlyAiCredits) || 0));
  return {
    isPro,
    baseCredits: base,
    skillBonusCredits: skillBonus,
    totalAllowance: base + skillBonus,
  };
}

export async function ensureAiCredentialTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_ai_credentials (
      user_id INTEGER NOT NULL,
      provider TEXT NOT NULL,
      encrypted_key_json TEXT NOT NULL,
      key_prefix TEXT NOT NULL DEFAULT '',
      key_label TEXT NOT NULL DEFAULT '',
      preferred_model TEXT NOT NULL DEFAULT 'openrouter/auto',
      status TEXT NOT NULL DEFAULT 'connected',
      connected_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, provider)
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS openrouter_pkce_states (
      state_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      code_verifier_enc TEXT NOT NULL,
      callback_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'issued',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS ai_credit_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      period_ym TEXT NOT NULL,
      delta INTEGER NOT NULL,
      reason TEXT NOT NULL,
      meta_json TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ai_credit_ledger_user_period
      ON ai_credit_ledger (user_id, period_ym, id)
  `);

  try {
    await db.exec('ALTER TABLE ai_credit_ledger ADD COLUMN refund_of_ledger_id INTEGER DEFAULT NULL');
  } catch (err) {
    if (!isBenignDdlError(err)) serverLog.warn('ddl_failed', err);
    // Column already exists
  }

  // DB-level at-most-once guarantee: a debit ledger row can be refunded at most once
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_credit_ledger_refund_once
      ON ai_credit_ledger (refund_of_ledger_id)
      WHERE refund_of_ledger_id IS NOT NULL
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureAiCredentialTables(db);
}

/**
 * Step 1 of Track A: issue PKCE S256 verifier & OpenRouter 1-click SSO URL.
 */
export async function issueOpenRouterPkceSession(
  db,
  { userId, callbackUrl, allowedOrigin = null, env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { ok: false, status: 401, code: 'AUTH_REQUIRED', error: '로그인이 필요합니다.' };
  }

  let parsedCallback;
  try {
    parsedCallback = new URL(String(callbackUrl || ''));
    const isLocalhost =
      parsedCallback.hostname === 'localhost' || parsedCallback.hostname === '127.0.0.1';
    if (parsedCallback.protocol !== 'https:' && !(isLocalhost && parsedCallback.protocol === 'http:')) {
      return { ok: false, status: 400, code: 'INVALID_CALLBACK_URL', error: '유효하지 않은 콜백 URL입니다.' };
    }
    if (parsedCallback.username || parsedCallback.password || parsedCallback.hash) {
      return { ok: false, status: 400, code: 'INVALID_CALLBACK_URL', error: '유효하지 않은 콜백 URL입니다.' };
    }
    if (parsedCallback.pathname.startsWith('//')) {
      return { ok: false, status: 400, code: 'INVALID_CALLBACK_URL', error: '유효하지 않은 콜백 URL입니다.' };
    }
    if (allowedOrigin) {
      const canonicalOrigin = new URL(String(allowedOrigin)).origin;
      if (parsedCallback.origin !== canonicalOrigin) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_CALLBACK_URL',
          error: '허용되지 않은 콜백 도메인입니다.',
        };
      }
    }
  } catch {
    return { ok: false, status: 400, code: 'INVALID_CALLBACK_URL', error: '유효하지 않은 콜백 URL입니다.' };
  }

  const stateId = crypto.randomBytes(20).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = computePkceS256Challenge(codeVerifier);
  const codeVerifierEnc = encryptCredentialSecret(codeVerifier, env, `pkce:${stateId}:${uid}`);
  const expiresAt = new Date(nowMs + PKCE_STATE_TTL_MS).toISOString();

  parsedCallback.searchParams.set('openrouter_state', stateId);
  const finalCallbackUrl = parsedCallback.toString();

  await db
    .prepare(
      `INSERT INTO openrouter_pkce_states (state_id, user_id, code_verifier_enc, callback_url, status, expires_at)
       VALUES (?, ?, ?, ?, 'issued', ?)`
    )
    .run(stateId, uid, codeVerifierEnc, finalCallbackUrl, expiresAt);

  const authUrl = new URL(OPENROUTER_AUTH_BASE_URL);
  authUrl.searchParams.set('callback_url', finalCallbackUrl);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return {
    ok: true,
    stateId,
    authorizeUrl: authUrl.toString(),
    expiresAt,
  };
}

/**
 * Step 2 of Track A: atomically consume PKCE state, exchange `code` for an
 * OpenRouter user API key, and store it encrypted via AES-256-GCM.
 */
export async function exchangeOpenRouterPkceCode(
  db,
  { userId, stateId, code, fetchImpl = globalThis.fetch, env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  const cleanState = String(stateId || '').trim();
  const cleanCode = String(code || '').trim();
  if (!Number.isInteger(uid) || uid <= 0 || !cleanState || !cleanCode) {
    return { ok: false, status: 400, code: 'INVALID_PKCE_EXCHANGE', error: '인증 코드가 올바르지 않습니다.' };
  }

  const stateRow = await db
    .prepare('SELECT * FROM openrouter_pkce_states WHERE state_id = ?')
    .get(cleanState);
  if (!stateRow || Number(stateRow.user_id) !== uid) {
    return { ok: false, status: 404, code: 'PKCE_STATE_NOT_FOUND', error: '연동 세션을 찾을 수 없습니다.' };
  }
  if (stateRow.status !== 'issued') {
    return { ok: false, status: 409, code: 'PKCE_STATE_ALREADY_USED', error: '이미 사용된 연동 세션입니다.' };
  }
  const nowIso = new Date(nowMs).toISOString();
  if (Date.parse(stateRow.expires_at) < nowMs) {
    await db
      .prepare(
        "UPDATE openrouter_pkce_states SET status = 'expired' WHERE state_id = ? AND user_id = ? AND status = 'issued'"
      )
      .run(cleanState, uid);
    return { ok: false, status: 410, code: 'PKCE_STATE_EXPIRED', error: '연동 세션이 만료되었습니다. 다시 연결해 주세요.' };
  }

  // Atomically mark state consumed BEFORE outbound network call to prevent replay races
  const consumeRes = await db
    .prepare(
      "UPDATE openrouter_pkce_states SET status = 'consumed' WHERE state_id = ? AND user_id = ? AND status = 'issued' AND expires_at >= ?"
    )
    .run(cleanState, uid, nowIso);
  if (Number(consumeRes?.changes ?? 0) === 0) {
    return { ok: false, status: 409, code: 'PKCE_STATE_ALREADY_USED', error: '이미 사용된 연동 세션입니다.' };
  }

  const codeVerifier = decryptCredentialSecret(stateRow.code_verifier_enc, env, `pkce:${cleanState}:${uid}`);
  if (!codeVerifier) {
    return { ok: false, status: 500, code: 'PKCE_VERIFIER_CORRUPT', error: '연동 세션을 복호화할 수 없습니다.' };
  }

  let exchangedKey = '';
  try {
    const resp = await fetchImpl(OPENROUTER_KEY_EXCHANGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15_000) : undefined,
      body: JSON.stringify({
        code: cleanCode,
        code_verifier: codeVerifier,
        code_challenge_method: 'S256',
      }),
    });
    if (!resp.ok) {
      return {
        ok: false,
        status: 502,
        code: 'OPENROUTER_EXCHANGE_FAILED',
        error: 'OpenRouter 키 교환에 실패했습니다. 다시 시도해 주세요.',
      };
    }
    const payload = await resp.json();
    exchangedKey = String(payload?.key || '').trim();
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'OPENROUTER_EXCHANGE_NETWORK_ERROR',
      error: 'OpenRouter 서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    };
  }

  if (!exchangedKey || exchangedKey.length < 16) {
    return {
      ok: false,
      status: 502,
      code: 'OPENROUTER_EMPTY_KEY',
      error: '유효한 OpenRouter API 키를 받지 못했습니다.',
    };
  }

  const encryptedKeyJson = encryptCredentialSecret(exchangedKey, env, `user:${uid}:openrouter`);
  const keyPrefix = maskApiKeyPrefix(exchangedKey);

  await db
    .prepare(
      `INSERT INTO user_ai_credentials (
        user_id, provider, encrypted_key_json, key_prefix, key_label, preferred_model, status, connected_at, updated_at
      ) VALUES (?, 'openrouter', ?, ?, 'OpenRouter PKCE', 'openrouter/auto', 'connected', ?, ?)
      ON CONFLICT(user_id, provider) DO UPDATE SET
        encrypted_key_json = excluded.encrypted_key_json,
        key_prefix = excluded.key_prefix,
        status = 'connected',
        updated_at = excluded.updated_at`
    )
    .run(uid, encryptedKeyJson, keyPrefix, nowIso, nowIso);

  return {
    ok: true,
    provider: 'openrouter',
    keyPrefix,
    preferredModel: 'openrouter/auto',
    connectedAt: nowIso,
  };
}

export async function decryptUserOpenRouterKey(db, userId, env = process.env) {
  await ensureLazy(db);
  const uid = Number(userId);
  const row = await db
    .prepare(
      "SELECT encrypted_key_json, preferred_model, key_prefix FROM user_ai_credentials WHERE user_id = ? AND provider = 'openrouter' AND status = 'connected'"
    )
    .get(uid);
  if (!row?.encrypted_key_json) return null;
  const apiKey = decryptCredentialSecret(row.encrypted_key_json, env, `user:${uid}:openrouter`);
  if (!apiKey) return null;
  return {
    apiKey,
    preferredModel: CURATED_MODEL_ID_SET.has(row.preferred_model)
      ? row.preferred_model
      : 'openrouter/auto',
    keyPrefix: row.key_prefix || '',
  };
}

export async function updateOpenRouterPreferredModel(db, userId, modelId) {
  await ensureLazy(db);
  const cleanModel = String(modelId || '').trim();
  if (!CURATED_MODEL_ID_SET.has(cleanModel)) {
    return { ok: false, status: 400, code: 'INVALID_MODEL', error: '지원하지 않는 AI 모델입니다.' };
  }
  const res = await db
    .prepare(
      "UPDATE user_ai_credentials SET preferred_model = ?, updated_at = ? WHERE user_id = ? AND provider = 'openrouter' AND status = 'connected'"
    )
    .run(cleanModel, new Date().toISOString(), Number(userId));
  if (Number(res?.changes ?? 0) === 0) {
    return { ok: false, status: 404, code: 'OPENROUTER_NOT_CONNECTED', error: 'OpenRouter 계정이 연결되어 있지 않습니다.' };
  }
  return { ok: true, preferredModel: cleanModel };
}

export async function disconnectOpenRouter(db, userId) {
  await ensureLazy(db);
  await db
    .prepare("DELETE FROM user_ai_credentials WHERE user_id = ? AND provider = 'openrouter'")
    .run(Number(userId));
  return { ok: true };
}

/**
 * Compute current monthly Managed AI credit balance cleanly from `ai_credit_ledger`.
 */
export async function getManagedAiCreditSummary(
  db,
  { userId, subscriptionTier = 'free', role = 'member', bonusMonthlyAiCredits = 0, env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  const periodYm = getCurrentPeriodYm(nowMs);
  const allowance = resolveMonthlyCreditAllowance({
    subscriptionTier,
    role,
    bonusMonthlyAiCredits,
    env,
  });

  const sumRow = await db
    .prepare(
      'SELECT COALESCE(SUM(delta), 0) AS net_delta FROM ai_credit_ledger WHERE user_id = ? AND period_ym = ?'
    )
    .get(uid, periodYm);
  const netDelta = Number(sumRow?.net_delta || 0); // consumption is negative, refund is positive
  const usedThisMonth = Math.max(0, -netDelta);
  const remaining = Math.min(allowance.totalAllowance, Math.max(0, allowance.totalAllowance + netDelta));

  return {
    periodYm,
    isPro: allowance.isPro,
    baseCredits: allowance.baseCredits,
    skillBonusCredits: allowance.skillBonusCredits,
    totalAllowance: allowance.totalAllowance,
    used: usedThisMonth,
    usedThisMonth,
    remaining,
  };
}

/**
 * Atomically consume `units` Managed AI credits inside a serialized DB transaction.
 * Acquires a per-user `FOR UPDATE` row lock on PostgreSQL to prevent READ COMMITTED double-spends.
 */
export async function consumeManagedAiCredit(
  db,
  {
    userId,
    units = 1,
    reason = 'closet_chat',
    subscriptionTier = 'free',
    role = 'member',
    bonusMonthlyAiCredits = 0,
    meta = null,
    env = process.env,
    nowMs = Date.now(),
  }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  const cost = Math.max(1, Math.floor(Number(units) || 1));
  const periodYm = getCurrentPeriodYm(nowMs);
  const allowance = resolveMonthlyCreditAllowance({
    subscriptionTier,
    role,
    bonusMonthlyAiCredits,
    env,
  });
  const runTx =
    typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  return runTx(async (tx) => {
    const conn = tx || db;
    if (conn.dialect === 'postgres') {
      await conn.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(uid);
    }
    const sumRow = await conn
      .prepare(
        'SELECT COALESCE(SUM(delta), 0) AS net_delta FROM ai_credit_ledger WHERE user_id = ? AND period_ym = ?'
      )
      .get(uid, periodYm);
    const currentRemaining = Math.min(
      allowance.totalAllowance,
      Math.max(0, allowance.totalAllowance + Number(sumRow?.net_delta || 0))
    );
    if (currentRemaining < cost) {
      return {
        ok: false,
        status: 402,
        code: 'AI_CREDITS_EXHAUSTED',
        remaining: currentRemaining,
        totalAllowance: allowance.totalAllowance,
        error:
          '이번 달 기본 AI 크레딧을 모두 사용했습니다. OpenRouter를 연결하면 내 크레딧으로 무제한 대화할 수 있어요.',
      };
    }

    const nowIso = new Date(nowMs).toISOString();
    const ins = await conn
      .prepare(
        `INSERT INTO ai_credit_ledger (user_id, period_ym, delta, reason, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        uid,
        periodYm,
        -cost,
        String(reason).slice(0, 64),
        meta ? JSON.stringify(meta).slice(0, 500) : null,
        nowIso
      );

    return {
      ok: true,
      ledgerId: Number(ins?.lastInsertRowid || 0),
      spent: cost,
      remaining: currentRemaining - cost,
      totalAllowance: allowance.totalAllowance,
      periodYm,
    };
  });
}

/**
 * Refund a single managed-credit debit at most once.
 * - `ledgerId` (or `meta.ledgerId`) MUST reference an existing negative debit row owned by `userId`.
 * - The refund amount is capped at the original debit and booked into the debit's own period.
 * - Serialized per user (PostgreSQL `FOR UPDATE`) and backed by a unique partial index.
 * Throws on invalid input so callers never mistake a rejected refund for success.
 */
export async function refundManagedAiCredit(
  db,
  { userId, ledgerId = null, units = 1, reason = 'upstream_error_refund', meta = null, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  const debitId = Number(ledgerId ?? meta?.ledgerId);
  if (!Number.isInteger(uid) || uid <= 0) {
    throw new Error('refundManagedAiCredit: valid userId is required');
  }
  if (!Number.isInteger(debitId) || debitId <= 0) {
    throw new Error('refundManagedAiCredit: debit ledgerId is required for idempotent refunds');
  }
  const requested = Math.max(1, Math.floor(Number(units) || 1));
  const runTx =
    typeof db.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);

  return runTx(async (tx) => {
    const conn = tx || db;
    if (conn.dialect === 'postgres') {
      await conn.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(uid);
    }
    const debit = await conn
      .prepare('SELECT id, delta, period_ym FROM ai_credit_ledger WHERE id = ? AND user_id = ? AND delta < 0')
      .get(debitId, uid);
    if (!debit) {
      throw new Error('refundManagedAiCredit: debit ledger row not found for user');
    }
    const existing = await conn
      .prepare('SELECT id, delta FROM ai_credit_ledger WHERE refund_of_ledger_id = ?')
      .get(debitId);
    if (existing) {
      return {
        ok: true,
        refunded: 0,
        alreadyRefunded: true,
        periodYm: debit.period_ym,
        refundLedgerId: Number(existing.id),
      };
    }
    const amount = Math.min(requested, Math.abs(Number(debit.delta)));
    const ins = await conn
      .prepare(
        `INSERT INTO ai_credit_ledger (user_id, period_ym, delta, reason, meta_json, refund_of_ledger_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        uid,
        debit.period_ym,
        amount,
        String(reason).slice(0, 64),
        meta ? JSON.stringify(meta).slice(0, 500) : null,
        debitId,
        new Date(nowMs).toISOString()
      );
    return {
      ok: true,
      refunded: amount,
      alreadyRefunded: false,
      periodYm: debit.period_ym,
      refundLedgerId: Number(ins?.lastInsertRowid || 0),
    };
  });
}

export async function getUserAiConnectionSummary(
  db,
  { userId, subscriptionTier = 'free', role = 'member', bonusMonthlyAiCredits = 0, env = process.env }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  const openRouterRow = await db
    .prepare(
      "SELECT key_prefix, preferred_model, status, connected_at, updated_at FROM user_ai_credentials WHERE user_id = ? AND provider = 'openrouter'"
    )
    .get(uid);
  const credits = await getManagedAiCreditSummary(db, {
    userId: uid,
    subscriptionTier,
    role,
    bonusMonthlyAiCredits,
    env,
  });

  const openRouterConnected = Boolean(openRouterRow && openRouterRow.status === 'connected');
  const routingMode = openRouterConnected ? 'openrouter_pkce' : 'managed_credits';
  return {
    activeMode: routingMode,
    activeRoutingMode: routingMode,
    openRouter: {
      connected: openRouterConnected,
      keyPrefix: openRouterConnected ? openRouterRow.key_prefix : null,
      preferredModel: openRouterConnected
        ? openRouterRow.preferred_model
        : 'openrouter/auto',
      connectedAt: openRouterConnected ? openRouterRow.connected_at : null,
      lastUsedAt: openRouterConnected
        ? openRouterRow.updated_at || openRouterRow.connected_at || null
        : null,
      curatedModels: OPENROUTER_CURATED_MODELS,
    },
    managedCredits: credits,
  };
}
