/**
 * server/cbtFeedbackService.js
 * ---------------------------------------------------------------------------
 * CBT feedback persistence, sanitized diagnostics, screenshot storage (<=2MB),
 * immediate P0 crash founder alerting, signed 7-day screenshot URLs, and daily
 * triage batch / health statistics helpers.
 *
 * Compatible with both SQLite (`node:sqlite` / `sql.js`) and PostgreSQL via `dbAdapter.js`.
 */

import crypto from 'node:crypto';
import sharp from 'sharp';
import { sendCbtImmediateAlertEmail } from './mailer.js';

export const FEEDBACK_CATEGORIES = new Set(['bug', 'improvement', 'other', 'crash']);
export const FEEDBACK_SEVERITIES = new Set(['p0_crash', 'high', 'normal']);
export const FEEDBACK_STATUSES = new Set([
  'new',
  'triaged',
  'approved_for_dev',
  'in_progress',
  'pr_opened',
  'deployed',
  'resolved',
  'needs_founder',
  'dismissed',
]);
export const FEEDBACK_TRIAGE_BUCKETS = new Set(['founder_required', 'agent_auto', 'needs_info']);
export const FEEDBACK_APPROVAL_STATUSES = new Set([
  'pending',
  'approved',
  'rejected',
  'running',
  'pr_opened',
  'deployed',
  'failed',
]);
export const FEEDBACK_APPROVAL_MODES = new Set(['auto_deploy', 'pr_only']);

export const MAX_FEEDBACK_SCREENSHOT_BYTES = 2 * 1024 * 1024;
export const MAX_EXTRA_FEEDBACK_ATTACHMENTS = 3;
export const DEFAULT_SIGNED_SCREENSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_SIGNED_APPROVAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DIAGNOSTICS_JSON_CHARS = 16 * 1024;
const MAX_TRIAGE_PLAN_JSON_CHARS = 8 * 1024;
const SAFE_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

function normalizeIdempotencyKey(rawKey) {
  if (rawKey === null || rawKey === undefined) return { ok: true, key: null };
  if (typeof rawKey !== 'string') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_IDEMPOTENCY_KEY',
      error: '유효하지 않은 요청 키입니다.',
    };
  }
  const trimmed = rawKey.trim();
  if (!trimmed) return { ok: true, key: null };
  if (!SAFE_IDEMPOTENCY_KEY_RE.test(trimmed)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_IDEMPOTENCY_KEY',
      error: '유효하지 않은 요청 키입니다.',
    };
  }
  return { ok: true, key: trimmed };
}

async function getFeedbackByIdempotencyKey(db, userId, idempotencyKey) {
  if (!idempotencyKey) return null;
  const userScope = userId || '';
  const row = await db
    .prepare(
      `SELECT * FROM cbt_feedback_reports
       WHERE COALESCE(user_id, '') = ? AND idempotency_key = ?
       LIMIT 1`
    )
    .get(userScope, idempotencyKey);
  return formatFeedbackRow(row);
}

async function cleanupOrphanUploads(storage, keys) {
  if (!storage || typeof storage.deleteUpload !== 'function') return;
  for (const key of keys) {
    if (!key) continue;
    try {
      await storage.deleteUpload(key);
    } catch {
      // Best-effort cleanup for losing concurrent submissions
    }
  }
}

function normalizeAttachmentIndex(rawIndex) {
  if (rawIndex === null || rawIndex === undefined || rawIndex === '') {
    return { valid: true, index: null };
  }
  const str = String(rawIndex).trim();
  if (!/^\d+$/.test(str)) {
    return { valid: false, index: null };
  }
  const num = Number(str);
  if (!Number.isInteger(num) || num < 0 || num >= MAX_EXTRA_FEEDBACK_ATTACHMENTS) {
    return { valid: false, index: null };
  }
  return { valid: true, index: num };
}

function resolveScreenshotSigningSecret(env = process.env) {
  const configured = String(
    env?.CBT_SCREENSHOT_SIGNING_SECRET ||
      env?.CBT_BATCH_API_TOKEN ||
      env?.OAUTH_STATE_SECRET ||
      ''
  ).trim();
  if (configured) return configured;
  if (String(env?.NODE_ENV || '').trim().toLowerCase() !== 'production') {
    return 'dev-cbt-screenshot-signing-secret-do-not-use-in-prod';
  }
  return '';
}

function resolveApprovalSigningSecret(env = process.env) {
  const configured = String(
    env?.CBT_APPROVAL_SIGNING_SECRET ||
      env?.CBT_SCREENSHOT_SIGNING_SECRET ||
      env?.CBT_BATCH_API_TOKEN ||
      env?.OAUTH_STATE_SECRET ||
      ''
  ).trim();
  if (configured) return configured;
  if (String(env?.NODE_ENV || '').trim().toLowerCase() !== 'production') {
    return 'dev-cbt-approval-signing-secret-do-not-use-in-prod';
  }
  return '';
}

export function signFeedbackScreenshotToken(
  reportId,
  ttlMs = DEFAULT_SIGNED_SCREENSHOT_TTL_MS,
  env = process.env,
  attachmentIndex = null
) {
  const idNum = Number(reportId);
  if (!Number.isInteger(idNum) || idNum <= 0) return null;
  const normalizedAtt = normalizeAttachmentIndex(attachmentIndex);
  if (!normalizedAtt.valid) return null;
  const attIdx = normalizedAtt.index;
  const secret = resolveScreenshotSigningSecret(env);
  if (!secret) return null;

  const clampedTtl = Math.max(60_000, Math.min(14 * 24 * 60 * 60 * 1000, Number(ttlMs) || DEFAULT_SIGNED_SCREENSHOT_TTL_MS));
  const exp = Date.now() + clampedTtl;
  const signingInput =
    attIdx === null
      ? `cbt-fb-ss-v1:${idNum}:${exp}`
      : `cbt-fb-ss-v1:${idNum}:att:${attIdx}:${exp}`;
  const sig = crypto
    .createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64url');
  const query =
    attIdx === null
      ? `sig=${encodeURIComponent(sig)}&exp=${exp}`
      : `att=${attIdx}&sig=${encodeURIComponent(sig)}&exp=${exp}`;
  return {
    sig,
    exp,
    attachmentIndex: attIdx,
    expiresAt: new Date(exp).toISOString(),
    query,
  };
}

export function verifyFeedbackScreenshotToken(
  reportId,
  sig,
  exp,
  env = process.env,
  attachmentIndex = null
) {
  const idNum = Number(reportId);
  const expNum = Number(exp);
  if (!Number.isInteger(idNum) || idNum <= 0) return false;
  if (!Number.isFinite(expNum) || expNum <= Date.now()) return false;
  if (typeof sig !== 'string' || !sig.trim()) return false;

  const normalizedAtt = normalizeAttachmentIndex(attachmentIndex);
  if (!normalizedAtt.valid) return false;
  const attIdx = normalizedAtt.index;

  const secret = resolveScreenshotSigningSecret(env);
  if (!secret) return false;

  const signingInput =
    attIdx === null
      ? `cbt-fb-ss-v1:${idNum}:${expNum}`
      : `cbt-fb-ss-v1:${idNum}:att:${attIdx}:${expNum}`;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64url');

  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(sig.trim(), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function buildSignedFeedbackScreenshotUrl(
  publicOrigin,
  reportId,
  ttlMs = DEFAULT_SIGNED_SCREENSHOT_TTL_MS,
  env = process.env,
  attachmentIndex = null
) {
  const token = signFeedbackScreenshotToken(reportId, ttlMs, env, attachmentIndex);
  if (!token) return null;
  const cleanOrigin = String(publicOrigin || '').trim().replace(/\/+$/, '');
  const basePath = `/api/admin/cbt-feedback/${reportId}/screenshot?${token.query}`;
  return cleanOrigin ? `${cleanOrigin}${basePath}` : basePath;
}

export function buildSignedFeedbackAttachmentUrls(
  publicOrigin,
  reportId,
  attachmentCount,
  ttlMs = DEFAULT_SIGNED_SCREENSHOT_TTL_MS,
  env = process.env
) {
  const count = Math.max(
    0,
    Math.min(MAX_EXTRA_FEEDBACK_ATTACHMENTS, Math.floor(Number(attachmentCount) || 0))
  );
  if (count <= 0) return [];
  const urls = [];
  for (let idx = 0; idx < count; idx += 1) {
    const url = buildSignedFeedbackScreenshotUrl(publicOrigin, reportId, ttlMs, env, idx);
    if (url) urls.push(url);
  }
  return urls;
}

export function signFeedbackApprovalToken(
  reportId,
  ttlMs = DEFAULT_SIGNED_APPROVAL_TTL_MS,
  env = process.env
) {
  const idNum = Number(reportId);
  if (!Number.isInteger(idNum) || idNum <= 0) return null;
  const secret = resolveApprovalSigningSecret(env);
  if (!secret) return null;

  const clampedTtl = Math.max(
    60_000,
    Math.min(14 * 24 * 60 * 60 * 1000, Number(ttlMs) || DEFAULT_SIGNED_APPROVAL_TTL_MS)
  );
  const exp = Date.now() + clampedTtl;
  const signingInput = `cbt-fb-approve-v1:${idNum}:${exp}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  return {
    sig,
    exp,
    expiresAt: new Date(exp).toISOString(),
    query: `sig=${encodeURIComponent(sig)}&exp=${exp}`,
  };
}

export function verifyFeedbackApprovalToken(reportId, sig, exp, env = process.env) {
  const idNum = Number(reportId);
  const expNum = Number(exp);
  if (!Number.isInteger(idNum) || idNum <= 0) return false;
  if (!Number.isFinite(expNum) || expNum <= Date.now()) return false;
  if (typeof sig !== 'string' || !sig.trim()) return false;

  const secret = resolveApprovalSigningSecret(env);
  if (!secret) return false;

  const signingInput = `cbt-fb-approve-v1:${idNum}:${expNum}`;
  const expected = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(sig.trim(), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function buildSignedFeedbackApprovalUrl(
  publicOrigin,
  reportId,
  ttlMs = DEFAULT_SIGNED_APPROVAL_TTL_MS,
  env = process.env
) {
  const token = signFeedbackApprovalToken(reportId, ttlMs, env);
  if (!token) return null;
  const cleanOrigin = String(publicOrigin || '').trim().replace(/\/+$/, '');
  const basePath = `/api/admin/cbt-feedback/${reportId}/approve?${token.query}`;
  return cleanOrigin ? `${cleanOrigin}${basePath}` : basePath;
}

export function normalizeImprovementPlan(rawPlan) {
  if (rawPlan === null || rawPlan === undefined || rawPlan === '') return null;
  let parsed = rawPlan;
  if (typeof rawPlan === 'string') {
    const trimmed = rawPlan.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        rootCauseKo: '',
        proposedFixKo: trimmed.slice(0, 600),
        implementationSteps: [],
        targetFiles: [],
        deployImpactKo: '',
        riskLevel: 'medium',
      };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const rootCauseKo = String(parsed.rootCauseKo ?? parsed.root_cause_ko ?? '').trim().slice(0, 500);
  const proposedFixKo = String(parsed.proposedFixKo ?? parsed.proposed_fix_ko ?? '').trim().slice(0, 600);
  const deployImpactKo = String(parsed.deployImpactKo ?? parsed.deploy_impact_ko ?? '').trim().slice(0, 300);
  const rawSteps = Array.isArray(parsed.implementationSteps ?? parsed.implementation_steps)
    ? (parsed.implementationSteps ?? parsed.implementation_steps)
    : [];
  const implementationSteps = rawSteps
    .map((step) => String(step || '').trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 5);
  const rawFiles = Array.isArray(parsed.targetFiles ?? parsed.target_files)
    ? (parsed.targetFiles ?? parsed.target_files)
    : [];
  const targetFiles = [];
  for (const rawFile of rawFiles) {
    const cleaned = String(rawFile || '')
      .trim()
      .replace(/^\.\//, '')
      .replace(/\\/g, '/');
    if (
      cleaned &&
      !cleaned.startsWith('/') &&
      !cleaned.includes('..') &&
      cleaned.length <= 160 &&
      /^[A-Za-z0-9_./-]+$/.test(cleaned) &&
      !targetFiles.includes(cleaned)
    ) {
      targetFiles.push(cleaned);
    }
    if (targetFiles.length >= 6) break;
  }
  const rawRisk = String(parsed.riskLevel ?? parsed.risk_level ?? 'medium').trim().toLowerCase();
  const riskLevel = rawRisk === 'low' || rawRisk === 'high' ? rawRisk : 'medium';

  if (!rootCauseKo && !proposedFixKo && implementationSteps.length === 0) {
    return null;
  }

  return {
    rootCauseKo,
    proposedFixKo,
    implementationSteps,
    targetFiles,
    deployImpactKo,
    riskLevel,
  };
}

const DIAGNOSTIC_ROUTE_KEYS = new Set([
  'route',
  'url',
  'href',
  'source',
  'location',
  'page_url',
  'page_route',
  'pathname',
  'referer',
  'referrer',
]);

const SENSITIVE_KEY_EXACT = new Set([
  'token',
  'secret',
  'password',
  'passwd',
  'cookie',
  'cookies',
  'authorization',
  'apikey',
  'code',
]);

const SENSITIVE_COMPOUND_KEYS = [
  'api_key',
  'access_token',
  'refresh_token',
  'id_token',
  'auth_token',
  'auth_code',
  'otp_code',
  'verify_code',
  'verification_code',
  'reset_code',
  'set_cookie',
  'client_secret',
  'ainventory_token',
];

const SENSITIVE_TEXT_KEY_RE =
  /(^|[^A-Za-z0-9_-])(["']?(?:ainventory_token|x[-_]api[-_]key|x[-_]auth[-_]token|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|token|authorization|password|passwd|client[_-]?secret|secret|api[_-]?key|apikey|cookie|auth[_-]?code|otp[_-]?code|verify[_-]?code|verification[_-]?code|reset[_-]?code|code)["']?\s*[:=]\s*["']?)(?!Bearer\s+\[REDACTED\]|Basic\s+\[REDACTED\]|\[REDACTED(?:_JWT)?\])([^"'\s;,&})]+)/gi;

function normalizeKeyTokens(key) {
  return String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isSensitiveDiagnosticKey(key) {
  const tokens = normalizeKeyTokens(key);
  if (tokens.length === 0) return false;
  const joined = tokens.join('_');
  if (SENSITIVE_COMPOUND_KEYS.some((part) => joined.includes(part))) {
    return true;
  }
  if (tokens.length === 1) {
    return SENSITIVE_KEY_EXACT.has(tokens[0]);
  }
  const last = tokens[tokens.length - 1];
  return last !== 'code' && SENSITIVE_KEY_EXACT.has(last);
}

function sanitizeRouteUrl(raw, maxLength = 240) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  let pathAndQuery = trimmed;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) {
    try {
      const parsed = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
      // Drop origin and hash fragments because OAuth/SPA flows can place tokens or emails there.
      pathAndQuery = `${parsed.pathname}${parsed.search}`;
    } catch {
      pathAndQuery = trimmed.replace(/^(?:https?:)?\/\/[^/?#]*/i, '') || '/';
    }
  }

  const withoutHash = pathAndQuery.split('#')[0] || '';
  const qIndex = withoutHash.indexOf('?');
  const rawPath = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash;
  const rawQuery = qIndex >= 0 ? withoutHash.slice(qIndex + 1) : '';
  const cleanPath = rawPath || (trimmed.startsWith('?') ? '/' : '');

  const paramNames = [];
  const seen = new Set();
  if (rawQuery) {
    for (const segment of rawQuery.split('&')) {
      if (!segment) continue;
      const eqIndex = segment.indexOf('=');
      const rawName = (eqIndex >= 0 ? segment.slice(0, eqIndex) : segment).trim();
      if (!rawName || seen.has(rawName)) continue;
      seen.add(rawName);
      paramNames.push(rawName);
    }
  }

  const result = paramNames.length > 0 ? `${cleanPath}?${paramNames.join('&')}` : cleanPath;
  const finalStr = result.slice(0, maxLength);
  return finalStr || null;
}

function scrubUrlsInText(text) {
  const afterFull = text.replace(/https?:\/\/[^\s"'<>()]+/gi, (match) => {
    const trailingMatch = match.match(/[.,;:]+$/);
    const trailing = trailingMatch ? trailingMatch[0] : '';
    const rawUrl = trailing ? match.slice(0, -trailing.length) : match;
    const cleaned = sanitizeRouteUrl(rawUrl, 1200);
    return `${cleaned ?? ''}${trailing}`;
  });

  return afterFull.replace(
    /(^|[\s"'(=:,])(\/[A-Za-z0-9._~:/@-]*(?:\?[^\s"'<>()]+|#[^\s"'<>()]+))/g,
    (_full, prefix, candidate) => {
      const trailingMatch = candidate.match(/[.,;:]+$/);
      const trailing = trailingMatch ? trailingMatch[0] : '';
      const rawRoute = trailing ? candidate.slice(0, -trailing.length) : candidate;
      const cleaned = sanitizeRouteUrl(rawRoute, 1200);
      return `${prefix}${cleaned ?? ''}${trailing}`;
    }
  );
}

function scrubSecretText(raw) {
  return scrubUrlsInText(String(raw || ''))
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{4,}/gi, 'Bearer [REDACTED]')
    .replace(/(authorization["']?\s*[:=]\s*["']?Basic\s+)[A-Za-z0-9+/=_-]{4,}/gi, '$1[REDACTED]')
    // Require uppercase, digit, or base64 punctuation so ordinary phrases like "basic settings" stay intact.
    .replace(/\b[Bb][Aa][Ss][Ii][Cc]\s+(?=[A-Za-z0-9+/=_-]*[A-Z0-9+/=])[A-Za-z0-9+/=_-]{6,}/g, 'Basic [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}(?![A-Za-z0-9_-])/g, '[REDACTED_JWT]')
    .replace(/\b(re_|sk[-_]|ghp_|gho_|AIza)[A-Za-z0-9_-]{10,}\b/g, '$1[REDACTED]')
    .replace(SENSITIVE_TEXT_KEY_RE, '$1$2[REDACTED]')
    .slice(0, 1200);
}

function scrubSecretStrings(value, depth = 0) {
  if (depth > 5) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return scrubSecretText(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((entry) => scrubSecretStrings(entry, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    const entries = Object.entries(value).slice(0, 40);
    for (const [k, v] of entries) {
      if (isSensitiveDiagnosticKey(k)) {
        out[k] = '[REDACTED]';
      } else if (typeof v === 'string' && DIAGNOSTIC_ROUTE_KEYS.has(normalizeKeyTokens(k).join('_'))) {
        out[k] = scrubSecretText(sanitizeRouteUrl(v, 1200) ?? '');
      } else {
        out[k] = scrubSecretStrings(v, depth + 1);
      }
    }
    return out;
  }
  return String(value).slice(0, 200);
}

function sanitizeDiagnosticsJson(rawDiagnostics) {
  if (rawDiagnostics === null || rawDiagnostics === undefined || rawDiagnostics === '') {
    return null;
  }
  let parsed = rawDiagnostics;
  if (typeof rawDiagnostics === 'string') {
    try {
      parsed = JSON.parse(rawDiagnostics);
    } catch {
      parsed = { raw: rawDiagnostics.slice(0, 2000) };
    }
  }
  const scrubbed = scrubSecretStrings(parsed);
  let serialized = '';
  try {
    serialized = JSON.stringify(scrubbed);
  } catch {
    return null;
  }
  if (serialized.length > MAX_DIAGNOSTICS_JSON_CHARS) {
    return JSON.stringify({
      truncated: true,
      preview: serialized.slice(0, MAX_DIAGNOSTICS_JSON_CHARS - 80),
    });
  }
  return serialized;
}

function detectImageFromMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', contentType: 'image/png' };
  }
  return null;
}

function decodeAndValidateScreenshot(rawScreenshot) {
  if (!rawScreenshot || typeof rawScreenshot !== 'string') {
    return { ok: true, buffer: null, ext: null, contentType: null };
  }
  const trimmed = rawScreenshot.trim();
  if (!trimmed) {
    return { ok: true, buffer: null, ext: null, contentType: null };
  }

  let base64Body = trimmed;
  const dataUrlMatch = trimmed.match(/^data:(image\/(?:webp|jpeg|jpg|png));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataUrlMatch) {
    base64Body = dataUrlMatch[2].replace(/\s+/g, '');
  } else if (trimmed.startsWith('data:')) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_SCREENSHOT_TYPE',
      error: '스크린샷은 WebP, JPEG, PNG 형식만 첨부할 수 있습니다.',
    };
  } else {
    base64Body = trimmed.replace(/\s+/g, '');
  }

  // Quick pre-check before allocating full decoded buffer
  const approxBytes = Math.ceil((base64Body.length * 3) / 4);
  if (approxBytes > MAX_FEEDBACK_SCREENSHOT_BYTES + 4096) {
    return {
      ok: false,
      status: 413,
      code: 'SCREENSHOT_TOO_LARGE',
      error: '스크린샷 용량은 최대 2MB까지 첨부할 수 있습니다.',
    };
  }

  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_FEEDBACK_SCREENSHOT_BYTES) {
    return {
      ok: false,
      status: buffer.length > MAX_FEEDBACK_SCREENSHOT_BYTES ? 413 : 400,
      code: buffer.length > MAX_FEEDBACK_SCREENSHOT_BYTES ? 'SCREENSHOT_TOO_LARGE' : 'INVALID_SCREENSHOT',
      error:
        buffer.length > MAX_FEEDBACK_SCREENSHOT_BYTES
          ? '스크린샷 용량은 최대 2MB까지 첨부할 수 있습니다.'
          : '유효한 이미지 스크린샷 데이터가 아닙니다.',
    };
  }

  const detected = detectImageFromMagicBytes(buffer);
  if (!detected) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_SCREENSHOT_BYTES',
      error: '지원되는 이미지 파일(WebP, JPEG, PNG)이 아닙니다.',
    };
  }

  return { ok: true, buffer, ext: detected.ext, contentType: detected.contentType };
}

/**
 * A new picture from the sent one, so location and other hidden data never reach storage.
 * The app already sends a redrawn picture; this covers every other sender.
 * @param {any} picture an accepted result of decodeAndValidateScreenshot
 */
async function withoutHiddenData({ buffer, ext, contentType }) {
  try {
    const image = sharp(buffer, { limitInputPixels: 25_000_000, failOn: 'warning' });
    if (((await image.metadata()).pages ?? 1) > 1) throw new Error('animated');
    // A new picture can be larger than the sent one. It gets smaller rather than costing the member their feedback.
    for (const [quality, side] of [[90, 0], [75, 1600], [70, 960], [60, 480]]) {
      const output = image.clone().autoOrient();
      if (side) output.resize(side, side, { fit: 'inside', withoutEnlargement: true });
      const encoded = await (ext === 'png' ? output.png() : ext === 'webp' ? output.webp({ quality }) : output.jpeg({ quality })).toBuffer();
      if (encoded.length <= MAX_FEEDBACK_SCREENSHOT_BYTES) return { ok: true, buffer: encoded, ext, contentType };
    }
    return { ok: false, status: 413, code: 'SCREENSHOT_TOO_LARGE', error: '스크린샷 용량은 최대 2MB까지 첨부할 수 있습니다.' };
  } catch {
    return { ok: false, status: 400, code: 'INVALID_SCREENSHOT_BYTES', error: '열 수 없는 이미지입니다. 다른 이미지를 첨부해 주세요.' };
  }
}

function parseAttachmentKeysJson(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
  }
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
  } catch {
    return [];
  }
}

function formatFeedbackRow(row) {
  if (!row) return null;
  const sanitizedDiagnosticsJson = row.diagnostics_json
    ? sanitizeDiagnosticsJson(row.diagnostics_json)
    : null;
  let diagnostics = null;
  if (sanitizedDiagnosticsJson) {
    try {
      diagnostics = JSON.parse(sanitizedDiagnosticsJson);
    } catch {
      diagnostics = null;
    }
  }
  const triagePlan = normalizeImprovementPlan(row.triage_plan_json);
  const attachmentKeys = parseAttachmentKeysJson(row.attachment_keys_json);
  return {
    id: Number(row.id),
    user_id: row.user_id ?? null,
    user_email: row.user_email ?? null,
    user_display_name: row.user_display_name ?? null,
    category: row.category,
    severity: row.severity,
    message: row.message,
    screenshot_key: row.screenshot_key ?? null,
    hasScreenshot: Boolean(row.screenshot_key),
    attachment_keys_json: row.attachment_keys_json ?? null,
    attachment_keys: attachmentKeys,
    attachmentKeys,
    attachmentCount: attachmentKeys.length,
    hasAttachments: attachmentKeys.length > 0,
    route: row.route ? sanitizeRouteUrl(row.route, 240) : null,
    viewport: row.viewport ?? null,
    device_info: row.device_info ?? null,
    app_version: row.app_version ?? null,
    diagnostics_json: sanitizedDiagnosticsJson,
    diagnostics,
    status: row.status,
    triage_bucket: row.triage_bucket ?? null,
    triage_summary: row.triage_summary ?? null,
    triage_recommendation: row.triage_recommendation ?? null,
    triage_plan_json: row.triage_plan_json ?? null,
    triage_plan: triagePlan,
    triagePlan,
    approval_status: row.approval_status ?? null,
    approvalStatus: row.approval_status ?? null,
    approval_mode: row.approval_mode ?? null,
    approvalMode: row.approval_mode ?? null,
    approved_at: row.approved_at ?? null,
    approvedAt: row.approved_at ?? null,
    approved_by: row.approved_by ?? null,
    approvedBy: row.approved_by ?? null,
    founder_note: row.founder_note ?? null,
    founderNote: row.founder_note ?? null,
    workflow_run_url: row.workflow_run_url ?? null,
    workflowRunUrl: row.workflow_run_url ?? null,
    deploy_commit_sha: row.deploy_commit_sha ?? null,
    deployCommitSha: row.deploy_commit_sha ?? null,
    deployed_at: row.deployed_at ?? null,
    deployedAt: row.deployed_at ?? null,
    github_issue_url: row.github_issue_url ?? null,
    github_pr_url: row.github_pr_url ?? null,
    notified_immediately: Number(row.notified_immediately || 0) === 1,
    digest_sent_at: row.digest_sent_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function isSafeGithubUrl(raw) {
  if (raw === null || raw === undefined || raw === '') return true;
  if (typeof raw !== 'string') return false;
  const clean = raw.trim();
  if (!clean) return true;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'github.com';
  } catch {
    return false;
  }
}

export async function ensureCbtFeedbackTable(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS cbt_feedback_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      user_email TEXT,
      user_display_name TEXT,
      category TEXT NOT NULL DEFAULT 'bug',
      severity TEXT NOT NULL DEFAULT 'normal',
      message TEXT NOT NULL,
      screenshot_key TEXT,
      attachment_keys_json TEXT,
      route TEXT,
      viewport TEXT,
      device_info TEXT,
      app_version TEXT,
      diagnostics_json TEXT,
      idempotency_key TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      triage_bucket TEXT,
      triage_summary TEXT,
      triage_recommendation TEXT,
      triage_plan_json TEXT,
      approval_status TEXT,
      approval_mode TEXT,
      approved_at TEXT,
      approved_by TEXT,
      founder_note TEXT,
      workflow_run_url TEXT,
      deploy_commit_sha TEXT,
      deployed_at TEXT,
      github_issue_url TEXT,
      github_pr_url TEXT,
      notified_immediately INTEGER NOT NULL DEFAULT 0,
      digest_sent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cbt_feedback_status ON cbt_feedback_reports(status);
    CREATE INDEX IF NOT EXISTS idx_cbt_feedback_created ON cbt_feedback_reports(created_at);
    CREATE INDEX IF NOT EXISTS idx_cbt_feedback_digest ON cbt_feedback_reports(digest_sent_at);
  `);

  // Safe idempotent migration for pre-existing SQLite & PostgreSQL databases
  // (dbAdapter.js translates SQLite ALTER TABLE ADD COLUMN to PG ADD COLUMN IF NOT EXISTS)
  const migrationColumns = [
    'user_id TEXT',
    'idempotency_key TEXT',
    'attachment_keys_json TEXT',
    'triage_plan_json TEXT',
    'approval_status TEXT',
    'approval_mode TEXT',
    'approved_at TEXT',
    'approved_by TEXT',
    'founder_note TEXT',
    'workflow_run_url TEXT',
    'deploy_commit_sha TEXT',
    'deployed_at TEXT',
  ];
  for (const colDef of migrationColumns) {
    try {
      await db.exec(`ALTER TABLE cbt_feedback_reports ADD COLUMN ${colDef}`);
    } catch (err) {
      const msg = String(err?.message || '');
      if (!/duplicate column|already exists/i.test(msg)) {
        throw err;
      }
    }
  }

  // Created after column migrations so legacy databases without user_id or idempotency_key upgrade cleanly.
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cbt_feedback_user_idempotency
      ON cbt_feedback_reports (COALESCE(user_id, ''), idempotency_key)
      WHERE idempotency_key IS NOT NULL
  `);
}

export async function createFeedbackReport(db, storage, payload = {}, options = {}) {
  const idempotencyCheck = normalizeIdempotencyKey(
    payload.idempotency_key ?? payload.idempotencyKey ?? payload.clientKey ?? null
  );
  if (!idempotencyCheck.ok) {
    return idempotencyCheck;
  }
  const idempotencyKey = idempotencyCheck.key;

  const rawCategory = String(payload.category || 'bug').trim().toLowerCase();
  const category = FEEDBACK_CATEGORIES.has(rawCategory) ? rawCategory : 'bug';

  const rawSeverity = String(payload.severity || '').trim().toLowerCase();
  const severity = FEEDBACK_SEVERITIES.has(rawSeverity)
    ? rawSeverity
    : category === 'crash'
      ? 'p0_crash'
      : 'normal';

  const message = String(payload.message || '').trim().slice(0, 4000);
  if (!message) {
    return {
      ok: false,
      status: 400,
      code: 'MESSAGE_REQUIRED',
      error: '피드백 내용을 입력해 주세요.',
    };
  }

  const rawScreenshot =
    payload.screenshotDataUrl ?? payload.screenshot ?? payload.screenshotBase64 ?? null;
  const decodedShot = decodeAndValidateScreenshot(rawScreenshot);
  if (!decodedShot.ok) {
    return decodedShot;
  }

  const decodedAttachments = [];
  if (payload.attachments !== undefined && payload.attachments !== null) {
    if (!Array.isArray(payload.attachments)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_ATTACHMENTS',
        error: '추가 이미지는 배열 형식이어야 합니다.',
      };
    }
    if (payload.attachments.length > MAX_EXTRA_FEEDBACK_ATTACHMENTS) {
      return {
        ok: false,
        status: 400,
        code: 'TOO_MANY_ATTACHMENTS',
        error: `추가 이미지는 최대 ${MAX_EXTRA_FEEDBACK_ATTACHMENTS}장까지 첨부할 수 있습니다.`,
      };
    }
    for (const rawEntry of payload.attachments) {
      if (rawEntry === null || rawEntry === undefined || rawEntry === '') {
        continue;
      }
      const candidate =
        typeof rawEntry === 'string'
          ? rawEntry
          : rawEntry && typeof rawEntry === 'object' && typeof rawEntry.dataUrl === 'string'
            ? rawEntry.dataUrl
            : null;
      if (candidate === null) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_SCREENSHOT',
          error: '유효한 이미지 첨부 데이터가 아닙니다.',
        };
      }
      const decodedAtt = decodeAndValidateScreenshot(candidate);
      if (!decodedAtt.ok) {
        return decodedAtt;
      }
      if (decodedAtt.buffer) {
        decodedAttachments.push(decodedAtt);
      }
    }
  }

  const rawUserId =
    payload.user_id !== undefined && payload.user_id !== null
      ? String(payload.user_id).trim().slice(0, 64)
      : payload.userId !== undefined && payload.userId !== null
        ? String(payload.userId).trim().slice(0, 64)
        : '';
  const userId = rawUserId || null;

  if (idempotencyKey) {
    const existing = await getFeedbackByIdempotencyKey(db, userId, idempotencyKey);
    if (existing) {
      return {
        ok: true,
        id: existing.id,
        notifiedImmediately: existing.notified_immediately,
        screenshotKey: existing.screenshot_key,
        attachmentCount: existing.attachmentCount,
        attachmentKeys: existing.attachment_keys,
        duplicate: true,
        report: existing,
      };
    }
  }

  // Every picture is ready before the first one is stored, so a refused one leaves nothing behind.
  const cleanShot = decodedShot.buffer ? await withoutHiddenData(decodedShot) : null;
  if (cleanShot && !cleanShot.ok) return cleanShot;
  const cleanAttachments = [];
  for (const attachment of decodedAttachments) {
    const clean = await withoutHiddenData(attachment);
    if (!clean.ok) return clean;
    cleanAttachments.push(clean);
  }

  let screenshotKey = null;
  if (cleanShot && storage && typeof storage.putUpload === 'function') {
    const filename = `cbt-fb-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${cleanShot.ext}`;
    await storage.putUpload(filename, cleanShot.buffer, cleanShot.contentType);
    screenshotKey = filename;
  }

  const attachmentKeys = [];
  if (cleanAttachments.length > 0 && storage && typeof storage.putUpload === 'function') {
    const nowStamp = Date.now();
    for (let idx = 0; idx < cleanAttachments.length; idx += 1) {
      const decodedAtt = cleanAttachments[idx];
      const filename = `cbt-fb-${nowStamp}-att-${idx}-${crypto.randomBytes(5).toString('hex')}.${decodedAtt.ext}`;
      await storage.putUpload(filename, decodedAtt.buffer, decodedAtt.contentType);
      attachmentKeys.push(filename);
    }
  }
  const attachmentKeysJson = attachmentKeys.length > 0 ? JSON.stringify(attachmentKeys) : null;
  const userEmail =
    String(payload.user_email || payload.userEmail || '').trim().toLowerCase().slice(0, 160) || null;
  const userDisplayName =
    String(payload.user_display_name || payload.userDisplayName || '').trim().slice(0, 80) || null;
  const route = sanitizeRouteUrl(payload.route, 240);
  const viewport = String(payload.viewport || '').trim().slice(0, 80) || null;
  const deviceInfo =
    String(payload.device_info || payload.deviceInfo || '').trim().slice(0, 240) || null;
  const appVersion =
    String(payload.app_version || payload.appVersion || '').trim().slice(0, 64) || null;
  const diagnosticsJson = sanitizeDiagnosticsJson(
    payload.diagnostics_json ?? payload.diagnostics ?? null
  );

  const shouldNotifyImmediately = category === 'crash' || severity === 'p0_crash';
  const nowIso = new Date().toISOString();
  const conflictClause = idempotencyKey ? 'ON CONFLICT DO NOTHING' : '';

  const inserted = await db
    .prepare(`
      INSERT INTO cbt_feedback_reports (
        user_id, user_email, user_display_name,
        category, severity, message, screenshot_key, attachment_keys_json,
        route, viewport, device_info, app_version, diagnostics_json,
        idempotency_key, status, notified_immediately, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)
      ${conflictClause}
    `)
    .run(
      userId,
      userEmail,
      userDisplayName,
      category,
      severity,
      message,
      screenshotKey,
      attachmentKeysJson,
      route,
      viewport,
      deviceInfo,
      appVersion,
      diagnosticsJson,
      idempotencyKey,
      shouldNotifyImmediately ? 1 : 0,
      nowIso,
      nowIso
    );

  // Concurrent duplicate lost the unique index race; clean up its uploads and return the winning row.
  if (idempotencyKey && Number(inserted?.changes || 0) === 0) {
    await cleanupOrphanUploads(storage, [screenshotKey, ...attachmentKeys]);
    const existing = await getFeedbackByIdempotencyKey(db, userId, idempotencyKey);
    if (!existing) {
      return {
        ok: false,
        status: 409,
        code: 'IDEMPOTENCY_CONFLICT',
        error: '피드백을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.',
      };
    }
    return {
      ok: true,
      id: existing.id,
      notifiedImmediately: existing.notified_immediately,
      screenshotKey: existing.screenshot_key,
      attachmentCount: existing.attachmentCount,
      attachmentKeys: existing.attachment_keys,
      duplicate: true,
      report: existing,
    };
  }

  const reportId = Number(inserted?.lastInsertRowid || 0);
  const savedRow = reportId > 0 ? await getFeedbackById(db, reportId) : null;

  if (shouldNotifyImmediately && savedRow) {
    const screenshotUrl = savedRow.screenshot_key
      ? buildSignedFeedbackScreenshotUrl(options.publicOrigin || '', savedRow.id)
      : null;
    // Non-blocking immediate P0 alert to founder
    Promise.resolve()
      .then(() =>
        sendCbtImmediateAlertEmail(
          { report: savedRow, screenshotUrl },
          options.mailOptions || {}
        )
      )
      .then((res) => {
        if (!res?.delivered && res?.provider === 'resend') {
          console.error('[CBT Feedback] Immediate P0 alert delivery failed:', res.status ?? 'unknown');
        }
      })
      .catch((err) => {
        console.error('[CBT Feedback] Immediate P0 alert error:', err?.message || err);
      });
  }

  return {
    ok: true,
    id: reportId,
    notifiedImmediately: shouldNotifyImmediately,
    screenshotKey,
    attachmentCount: attachmentKeys.length,
    attachmentKeys,
    report: savedRow,
  };
}

export async function getFeedbackById(db, id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  const row = await db
    .prepare('SELECT * FROM cbt_feedback_reports WHERE id = ?')
    .get(numId);
  return formatFeedbackRow(row);
}

export async function listFeedbackReports(db, filters = {}) {
  const conditions = [];
  const params = [];

  if (filters.status && FEEDBACK_STATUSES.has(String(filters.status))) {
    conditions.push('status = ?');
    params.push(String(filters.status));
  }
  if (filters.category && FEEDBACK_CATEGORIES.has(String(filters.category))) {
    conditions.push('category = ?');
    params.push(String(filters.category));
  }
  if (filters.severity && FEEDBACK_SEVERITIES.has(String(filters.severity))) {
    conditions.push('severity = ?');
    params.push(String(filters.severity));
  }
  const bucket = filters.triageBucket || filters.triage_bucket;
  if (bucket && FEEDBACK_TRIAGE_BUCKETS.has(String(bucket))) {
    conditions.push('triage_bucket = ?');
    params.push(String(bucket));
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(500, Number(filters.limit) || 100));
  const offset = Math.max(0, Number(filters.offset) || 0);

  const [rows, totalRow] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM cbt_feedback_reports
         ${whereClause}
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM cbt_feedback_reports ${whereClause}`)
      .get(...params),
  ]);

  return {
    reports: rows.map(formatFeedbackRow),
    total: Number(totalRow?.cnt || 0),
    limit,
    offset,
  };
}

export async function getPendingBatchForTriage(db, { sinceIso = null, includeSent = false } = {}) {
  const cleanSince = typeof sinceIso === 'string' && sinceIso.trim() ? sinceIso.trim() : null;
  const conditions = [];
  const params = [];

  if (includeSent) {
    conditions.push("status NOT IN ('deployed', 'resolved', 'dismissed')");
  } else {
    conditions.push('digest_sent_at IS NULL');
  }
  if (cleanSince) {
    conditions.push('created_at >= ?');
    params.push(cleanSince);
  }

  const sql = `SELECT * FROM cbt_feedback_reports
       WHERE ${conditions.join(' AND ')}
       ORDER BY
         CASE severity WHEN 'p0_crash' THEN 0 WHEN 'high' THEN 1 ELSE 2 END ASC,
         created_at ASC,
         id ASC
       LIMIT 200`;

  const rows = await db.prepare(sql).all(...params);
  return rows.map(formatFeedbackRow);
}

export async function updateFeedbackTriage(db, id, patch = {}) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) {
    return { ok: false, status: 400, code: 'INVALID_ID', error: '유효하지 않은 리포트 ID입니다.' };
  }

  const existing = await getFeedbackById(db, numId);
  if (!existing) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: '피드백 리포트를 찾을 수 없습니다.' };
  }

  const sets = [];
  const params = [];

  if (patch.status !== undefined) {
    const nextStatus = String(patch.status).trim();
    if (!FEEDBACK_STATUSES.has(nextStatus)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_STATUS',
        error: '유효하지 않은 피드백 상태 값입니다.',
      };
    }
    sets.push('status = ?');
    params.push(nextStatus);
  }

  const rawBucket = patch.triage_bucket !== undefined ? patch.triage_bucket : patch.triageBucket;
  if (rawBucket !== undefined) {
    if (rawBucket === null || rawBucket === '') {
      sets.push('triage_bucket = NULL');
    } else {
      const nextBucket = String(rawBucket).trim();
      if (!FEEDBACK_TRIAGE_BUCKETS.has(nextBucket)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_TRIAGE_BUCKET',
          error: '유효하지 않은 분류 버킷 값입니다.',
        };
      }
      sets.push('triage_bucket = ?');
      params.push(nextBucket);
    }
  }

  const rawSummary = patch.triage_summary !== undefined ? patch.triage_summary : patch.triageSummary;
  if (rawSummary !== undefined) {
    sets.push('triage_summary = ?');
    params.push(rawSummary === null ? null : String(rawSummary).trim().slice(0, 2000));
  }

  const rawRec =
    patch.triage_recommendation !== undefined
      ? patch.triage_recommendation
      : patch.triageRecommendation;
  if (rawRec !== undefined) {
    sets.push('triage_recommendation = ?');
    params.push(rawRec === null ? null : String(rawRec).trim().slice(0, 2000));
  }

  const rawPlan =
    patch.triage_plan_json !== undefined
      ? patch.triage_plan_json
      : patch.triage_plan !== undefined
        ? patch.triage_plan
        : patch.triagePlan;
  if (rawPlan !== undefined) {
    if (rawPlan === null || rawPlan === '') {
      sets.push('triage_plan_json = NULL');
    } else {
      const normalizedPlan = normalizeImprovementPlan(rawPlan);
      if (!normalizedPlan) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_TRIAGE_PLAN',
          error: '개선 방안 데이터 형식이 올바르지 않습니다.',
        };
      }
      const serializedPlan = JSON.stringify(normalizedPlan);
      if (serializedPlan.length > MAX_TRIAGE_PLAN_JSON_CHARS) {
        return {
          ok: false,
          status: 400,
          code: 'TRIAGE_PLAN_TOO_LARGE',
          error: '개선 방안 데이터가 허용 크기를 초과했습니다.',
        };
      }
      sets.push('triage_plan_json = ?');
      params.push(serializedPlan);
    }
  }

  const rawApprovalStatus =
    patch.approval_status !== undefined ? patch.approval_status : patch.approvalStatus;
  if (rawApprovalStatus !== undefined) {
    if (rawApprovalStatus === null || rawApprovalStatus === '') {
      sets.push('approval_status = NULL');
    } else {
      const nextApprovalStatus = String(rawApprovalStatus).trim();
      if (!FEEDBACK_APPROVAL_STATUSES.has(nextApprovalStatus)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_APPROVAL_STATUS',
          error: '유효하지 않은 승인 상태 값입니다.',
        };
      }
      sets.push('approval_status = ?');
      params.push(nextApprovalStatus);
    }
  }

  const rawApprovalMode =
    patch.approval_mode !== undefined ? patch.approval_mode : patch.approvalMode;
  if (rawApprovalMode !== undefined) {
    if (rawApprovalMode === null || rawApprovalMode === '') {
      sets.push('approval_mode = NULL');
    } else {
      const nextApprovalMode = String(rawApprovalMode).trim();
      if (!FEEDBACK_APPROVAL_MODES.has(nextApprovalMode)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_APPROVAL_MODE',
          error: '유효하지 않은 승인 배포 모드입니다.',
        };
      }
      sets.push('approval_mode = ?');
      params.push(nextApprovalMode);
    }
  }

  const rawApprovedAt = patch.approved_at !== undefined ? patch.approved_at : patch.approvedAt;
  if (rawApprovedAt !== undefined) {
    sets.push('approved_at = ?');
    params.push(rawApprovedAt ? String(rawApprovedAt).trim().slice(0, 64) : null);
  }

  const rawApprovedBy = patch.approved_by !== undefined ? patch.approved_by : patch.approvedBy;
  if (rawApprovedBy !== undefined) {
    sets.push('approved_by = ?');
    params.push(rawApprovedBy ? String(rawApprovedBy).trim().slice(0, 120) : null);
  }

  const rawFounderNote = patch.founder_note !== undefined ? patch.founder_note : patch.founderNote;
  if (rawFounderNote !== undefined) {
    sets.push('founder_note = ?');
    params.push(rawFounderNote === null ? null : String(rawFounderNote).trim().slice(0, 1000) || null);
  }

  const rawWorkflowRunUrl =
    patch.workflow_run_url !== undefined ? patch.workflow_run_url : patch.workflowRunUrl;
  if (rawWorkflowRunUrl !== undefined) {
    if (!isSafeGithubUrl(rawWorkflowRunUrl)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_GITHUB_URL',
        error: 'GitHub Actions 실행 링크는 https://github.com/... 형식이어야 합니다.',
      };
    }
    sets.push('workflow_run_url = ?');
    params.push(rawWorkflowRunUrl ? String(rawWorkflowRunUrl).trim().slice(0, 400) : null);
  }

  const rawDeployCommitSha =
    patch.deploy_commit_sha !== undefined ? patch.deploy_commit_sha : patch.deployCommitSha;
  if (rawDeployCommitSha !== undefined) {
    sets.push('deploy_commit_sha = ?');
    params.push(
      rawDeployCommitSha ? String(rawDeployCommitSha).trim().replace(/[^a-fA-F0-9]/g, '').slice(0, 40) || null : null
    );
  }

  const rawDeployedAt = patch.deployed_at !== undefined ? patch.deployed_at : patch.deployedAt;
  if (rawDeployedAt !== undefined) {
    sets.push('deployed_at = ?');
    params.push(rawDeployedAt ? String(rawDeployedAt).trim().slice(0, 64) : null);
  }

  const rawIssueUrl =
    patch.github_issue_url !== undefined ? patch.github_issue_url : patch.githubIssueUrl;
  if (rawIssueUrl !== undefined) {
    if (!isSafeGithubUrl(rawIssueUrl)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_GITHUB_URL',
        error: 'GitHub 이슈 링크는 https://github.com/... 형식이어야 합니다.',
      };
    }
    sets.push('github_issue_url = ?');
    params.push(rawIssueUrl ? String(rawIssueUrl).trim().slice(0, 400) : null);
  }

  const rawPrUrl = patch.github_pr_url !== undefined ? patch.github_pr_url : patch.githubPrUrl;
  if (rawPrUrl !== undefined) {
    if (!isSafeGithubUrl(rawPrUrl)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_GITHUB_URL',
        error: 'GitHub PR 링크는 https://github.com/... 형식이어야 합니다.',
      };
    }
    sets.push('github_pr_url = ?');
    params.push(rawPrUrl ? String(rawPrUrl).trim().slice(0, 400) : null);
  }

  const rawDigestSentAt =
    patch.digest_sent_at !== undefined ? patch.digest_sent_at : patch.digestSentAt;
  if (patch.markDigestSent === true) {
    sets.push('digest_sent_at = ?');
    params.push(new Date().toISOString());
  } else if (rawDigestSentAt !== undefined) {
    sets.push('digest_sent_at = ?');
    params.push(rawDigestSentAt ? String(rawDigestSentAt).trim().slice(0, 64) : null);
  }

  if (sets.length === 0) {
    return { ok: true, report: existing };
  }

  const nowIso = new Date().toISOString();
  sets.push('updated_at = ?');
  params.push(nowIso, numId);

  await db
    .prepare(`UPDATE cbt_feedback_reports SET ${sets.join(', ')} WHERE id = ?`)
    .run(...params);

  const updated = await getFeedbackById(db, numId);
  return { ok: true, report: updated };
}

export async function markFeedbackDigestSent(db, ids = []) {
  const cleanIds = (Array.isArray(ids) ? ids : [])
    .map((v) => Number(v))
    .filter((v) => Number.isInteger(v) && v > 0);
  if (cleanIds.length === 0) return 0;

  const nowIso = new Date().toISOString();
  const placeholders = cleanIds.map(() => '?').join(', ');
  const info = await db
    .prepare(
      `UPDATE cbt_feedback_reports
       SET digest_sent_at = ?, updated_at = ?
       WHERE id IN (${placeholders})`
    )
    .run(nowIso, nowIso, ...cleanIds);

  return Number(info?.changes || 0);
}

async function tableExists(db, tableName) {
  try {
    if (db?.dialect === 'postgres') {
      const row = await db
        .prepare('SELECT to_regclass(?) AS reg')
        .get(`public.${tableName}`);
      return Boolean(row?.reg);
    }
    const row = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName);
    return Boolean(row?.name);
  } catch {
    return false;
  }
}

export async function getCbtDailyHealthStats(db, { sinceIso = null } = {}) {
  const resolvedSinceIso =
    typeof sinceIso === 'string' && sinceIso.trim()
      ? sinceIso.trim()
      : new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const [recentReports, pendingRow, openRow] = await Promise.all([
    db
      .prepare(
        `SELECT category, severity, status, notified_immediately
         FROM cbt_feedback_reports
         WHERE created_at >= ?`
      )
      .all(resolvedSinceIso),
    db
      .prepare('SELECT COUNT(*) AS cnt FROM cbt_feedback_reports WHERE digest_sent_at IS NULL')
      .get(),
    db
      .prepare(
        `SELECT COUNT(*) AS total_open,
                COUNT(CASE WHEN severity = 'p0_crash' THEN 1 END) AS p0_open,
                COUNT(CASE WHEN severity IN ('p0_crash', 'high') THEN 1 END) AS critical_open
         FROM cbt_feedback_reports
         WHERE status NOT IN ('deployed', 'resolved', 'dismissed', 'closed', 'wontfix')`
      )
      .get(),
  ]);

  if (openRow?.total_open == null || openRow.p0_open == null || openRow.critical_open == null) {
    throw new Error('CBT open counts unavailable');
  }

  const byCategory = { bug: 0, improvement: 0, other: 0, crash: 0 };
  const bySeverity = { p0_crash: 0, high: 0, normal: 0 };
  const byStatus = {};
  let immediateAlertsSent = 0;

  for (const r of recentReports) {
    if (Object.hasOwn(byCategory, r.category)) {
      byCategory[r.category] += 1;
    }
    if (Object.hasOwn(bySeverity, r.severity)) {
      bySeverity[r.severity] += 1;
    }
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    if (Number(r.notified_immediately || 0) === 1) {
      immediateAlertsSent += 1;
    }
  }

  let newUsersCount = null;
  let totalUsersCount = null;
  try {
    const [newUsersRow, totalUsersRow] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?').get(resolvedSinceIso),
      db.prepare('SELECT COUNT(*) AS cnt FROM users').get(),
    ]);
    newUsersCount = newUsersRow?.cnt == null ? null : Number(newUsersRow.cnt);
    totalUsersCount = totalUsersRow?.cnt == null ? null : Number(totalUsersRow.cnt);
  } catch {
    // Non-fatal if users table is unavailable in isolated unit tests
  }

  let aiUsage = null;
  if (await tableExists(db, 'ai_usage_logs')) {
    try {
      const usageRow = await db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE status <> 'telemetry' AND created_at >= ?"
        )
        .get(resolvedSinceIso);
      aiUsage = { totalCallsSince: usageRow?.cnt == null ? null : Number(usageRow.cnt) };
    } catch {
      try {
        const usageRow = await db
          .prepare("SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE status <> 'telemetry'")
          .get();
        aiUsage = { totalCallsTotal: usageRow?.cnt == null ? null : Number(usageRow.cnt) };
      } catch {
        aiUsage = null;
      }
    }
  }

  return {
    sinceIso: resolvedSinceIso,
    totalReportsSince: recentReports.length,
    pendingDigestCount: pendingRow?.cnt == null ? null : Number(pendingRow.cnt),
    totalOpen: Number(openRow.total_open),
    p0OpenCount: Number(openRow.p0_open),
    openCritical: Number(openRow.critical_open),
    immediateAlertsSent,
    byCategory,
    bySeverity,
    byStatus,
    users: {
      newUsersSince: newUsersCount,
      totalUsers: totalUsersCount,
    },
    aiUsage,
  };
}
