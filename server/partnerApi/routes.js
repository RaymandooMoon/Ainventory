/**
 * server/partnerApi/routes.js
 * ---------------------------------------------------------------------------
 * Brand Virtual Try-On (VTON) Partner API — Sandbox Only (`/api/partner/v1`).
 *
 * Security & privacy invariants:
 *   - Active only when `PARTNER_API_ENABLED=true` (checked per request; 404 otherwise).
 *   - Auth via `Authorization: Bearer invtry_sbx_...` with constant-time SHA-256
 *     comparison; returns `401 { error: 'UNAUTHORIZED' }` with zero detail.
 *   - No HTTP route can create, list, or revoke partner keys (CLI-only).
 *   - Never reads, joins, or returns member tables, photos, measurements, or wardrobe data.
 *   - Logs ONLY `{ type, requestId, keyPrefix, statusCode, durationMs }`.
 */

import crypto from 'node:crypto';
import express from 'express';
import { authenticatePartnerKey } from './keys.js';
import {
  createPerMinuteLimiter,
  currentUtcMonth,
  getPartnerMonthlyUsage,
  releasePartnerUsageReservation,
  reservePartnerUsage,
  resolveSandboxCostKrw,
} from './metering.js';
import {
  SANDBOX_MANNEQUINS,
  decodePartnerGarmentBase64,
  fetchAllowlistedGarmentImage,
  hostMatchesAllowlist,
  isPartnerApiEnabled,
  isPartnerSandboxLiveAiEnabled,
  isPrivateOrLocalHostname,
  parsePartnerGarmentHostPatterns,
  runSandboxLiveVtonPipeline,
  validatePartnerGarmentImageUrl,
  validateTryOnRequestBody,
} from './sandboxTryOn.js';

export {
  SANDBOX_MANNEQUINS,
  decodePartnerGarmentBase64,
  hostMatchesAllowlist,
  isPartnerApiEnabled,
  isPartnerSandboxLiveAiEnabled,
  isPrivateOrLocalHostname,
  parsePartnerGarmentHostPatterns,
  validatePartnerGarmentImageUrl,
  validateTryOnRequestBody,
};

function extractBearerToken(req) {
  const header = req.headers?.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1].trim() : null;
}

function emitPartnerAuditLog(logger, entry) {
  const safeLine = JSON.stringify({
    type: 'partner_api_request',
    requestId: String(entry.requestId || ''),
    keyPrefix: entry.keyPrefix ? String(entry.keyPrefix).slice(0, 8) : null,
    statusCode: Number(entry.statusCode) || 500,
    durationMs: Math.max(0, Math.round(Number(entry.durationMs) || 0)),
  });
  if (typeof logger === 'function') logger(safeLine);
  else process.stdout.write(`${safeLine}\n`);
}

/**
 * Creates the Express router for `/api/partner/v1` (sandbox only).
 *
 * @param {{
 *   db: any;
 *   env?: Record<string, string | undefined>;
 *   logger?: ((line: string) => void) | null;
 *   fetchImpl?: typeof fetch;
 *   liveTryOnImpl?: (input: { mannequin: any; garment: any; packshot: any }) => Promise<{ ok: boolean; imageBase64?: string | null; mimeType?: string | null; reason?: string | null; refundable?: boolean }>;
 *   now?: () => number;
 *   rateLimiter?: ReturnType<typeof createPerMinuteLimiter>;
 * }} options
 */
export function createPartnerApiRouter(options) {
  const db = options?.db;
  const env = options?.env || process.env;
  const logger = options?.logger ?? null;
  const fetchImpl = options?.fetchImpl || globalThis.fetch;
  const hasCustomFetch = typeof options?.fetchImpl === 'function';
  const liveTryOnImpl = options?.liveTryOnImpl || runSandboxLiveVtonPipeline;
  const nowFn = typeof options?.now === 'function' ? options.now : () => Date.now();
  const tryonLimiter = options?.rateLimiter || createPerMinuteLimiter();
  const readLimiter = createPerMinuteLimiter();

  const router = express.Router();

  // 1. Feature gate: 404 everywhere unless PARTNER_API_ENABLED=true
  router.use((_req, res, next) => {
    if (!isPartnerApiEnabled(env)) return res.status(404).json({ error: 'NOT_FOUND' });
    return next();
  });

  // 2. Request ID, cache headers, and strictly redacted completion log
  router.use((_req, res, next) => {
    const startedAt = nowFn();
    const requestId = `req_${crypto.randomBytes(12).toString('hex')}`;
    res.locals.partnerRequestId = requestId;
    res.locals.partnerKey = null;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Request-Id', requestId);
    res.on('finish', () => {
      emitPartnerAuditLog(logger, {
        requestId,
        keyPrefix: res.locals.partnerKey?.keyPrefix || null,
        statusCode: res.statusCode,
        durationMs: Math.max(0, nowFn() - startedAt),
      });
    });
    next();
  });

  // 3. Body parser for standalone mounts (no-op when parent router already parsed JSON)
  router.use(express.json({ limit: '7mb' }));

  // 4. Bearer token authentication (constant-time SHA-256 compare; 401 without detail)
  router.use(async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      if (!token) return res.status(401).json({ error: 'UNAUTHORIZED' });
      const keyRecord = await authenticatePartnerKey(db, token);
      if (!keyRecord) return res.status(401).json({ error: 'UNAUTHORIZED' });
      res.locals.partnerKey = keyRecord;
      return next();
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/partner/v1/sandbox/mannequins
  router.get('/sandbox/mannequins', (_req, res) => {
    const key = res.locals.partnerKey;
    const requestId = res.locals.partnerRequestId;
    const readRate = readLimiter.consume(`read:${key.id}`, Math.max(60, key.perMinuteLimit * 6), nowFn());
    if (!readRate.allowed) {
      res.setHeader('Retry-After', String(readRate.retryAfterSec));
      return res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: readRate.retryAfterSec, requestId });
    }
    return res.status(200).json({ requestId, sandbox: true, mannequins: SANDBOX_MANNEQUINS });
  });

  // POST /api/partner/v1/sandbox/tryon
  router.post('/sandbox/tryon', async (req, res, next) => {
    try {
      const key = res.locals.partnerKey;
      const requestId = res.locals.partnerRequestId;
      const currentMs = nowFn();

      const rate = tryonLimiter.consume(`tryon:${key.id}`, key.perMinuteLimit, currentMs);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec, requestId });
      }

      const parsed = validateTryOnRequestBody(req.body, env);
      if (!parsed.ok || !parsed.mannequin || !parsed.garment) {
        return res.status(400).json({ error: parsed.error || 'INVALID_REQUEST_BODY', requestId });
      }

      const month = currentUtcMonth(currentMs);
      const costPerCallKrw = resolveSandboxCostKrw(env);
      const reservation = await reservePartnerUsage(db, {
        keyId: key.id,
        month,
        callsDelta: 1,
        costKrwDelta: costPerCallKrw,
        monthlyCallLimit: key.monthlyCallLimit,
        monthlyCostCapKrw: key.monthlyCostCapKrw,
      });
      if (!reservation.allowed) {
        return res.status(402).json({ error: 'MONTHLY_CAP_REACHED', requestId });
      }

      const usage = {
        month: reservation.month,
        calls: reservation.calls,
        costKrw: reservation.costKrw,
        remainingCalls: reservation.remainingCalls,
        remainingCostKrw: reservation.remainingCostKrw,
      };

      if (!isPartnerSandboxLiveAiEnabled(env)) {
        return res.status(200).json({
          requestId,
          sandbox: true,
          simulated: true,
          imageUrl: parsed.mannequin.simulatedResultUrl,
          usage,
        });
      }

      let packshot = parsed.garment.decodedBase64;
      if (!packshot && parsed.garment.imageUrl && parsed.garment.imageHostname) {
        const fetched = await fetchAllowlistedGarmentImage(
          parsed.garment.imageUrl,
          parsed.garment.imageHostname,
          { fetchImpl, skipDnsCheck: hasCustomFetch }
        );
        if (!fetched.ok) {
          await releasePartnerUsageReservation(db, {
            keyId: key.id,
            month,
            callsDelta: 1,
            costKrwDelta: costPerCallKrw,
          }).catch(() => {});
          return res.status(400).json({ error: fetched.error || 'GARMENT_IMAGE_FETCH_FAILED', requestId });
        }
        packshot = fetched;
      }

      const liveResult = await liveTryOnImpl({
        mannequin: parsed.mannequin,
        garment: parsed.garment,
        packshot,
      });
      if (!liveResult?.ok || !liveResult.imageBase64) {
        if (liveResult?.refundable) {
          await releasePartnerUsageReservation(db, {
            keyId: key.id,
            month,
            callsDelta: 1,
            costKrwDelta: costPerCallKrw,
          }).catch(() => {});
        }
        return res.status(503).json({ error: 'TRYON_SYNTHESIS_UNAVAILABLE', requestId });
      }

      return res.status(200).json({
        requestId,
        sandbox: true,
        simulated: false,
        imageBase64: liveResult.imageBase64,
        mimeType: liveResult.mimeType || 'image/webp',
        usage,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/partner/v1/usage
  router.get('/usage', async (_req, res, next) => {
    try {
      const key = res.locals.partnerKey;
      const requestId = res.locals.partnerRequestId;
      const currentMs = nowFn();
      const readRate = readLimiter.consume(`read:${key.id}`, Math.max(60, key.perMinuteLimit * 6), currentMs);
      if (!readRate.allowed) {
        res.setHeader('Retry-After', String(readRate.retryAfterSec));
        return res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: readRate.retryAfterSec, requestId });
      }

      const usage = await getPartnerMonthlyUsage(db, {
        keyId: key.id,
        month: currentUtcMonth(currentMs),
        monthlyCallLimit: key.monthlyCallLimit,
        monthlyCostCapKrw: key.monthlyCostCapKrw,
      });

      return res.status(200).json({
        requestId,
        sandbox: true,
        month: usage.month,
        usage: {
          calls: usage.calls,
          costKrw: usage.costKrw,
          remainingCalls: usage.remainingCalls,
          remainingCostKrw: usage.remainingCostKrw,
        },
        limits: {
          perMinuteLimit: key.perMinuteLimit,
          monthlyCallLimit: key.monthlyCallLimit,
          monthlyCostCapKrw: key.monthlyCostCapKrw,
          costPerCallKrw: resolveSandboxCostKrw(env),
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // Unknown partner path -> 404 (no HTTP route can create or revoke keys)
  router.use((_req, res) => {
    return res.status(404).json({ error: 'NOT_FOUND', requestId: res.locals.partnerRequestId || null });
  });

  // Isolated error handler (never logs raw keys, image payloads, or URLs)
  router.use((err, _req, res, _next) => {
    const requestId = res.locals.partnerRequestId || null;
    const status = Number(err?.status || err?.statusCode) || 500;
    if (status === 400 && (err?.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
      return res.status(400).json({ error: 'INVALID_JSON', requestId });
    }
    if (status === 413 || err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', requestId });
    }
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      error: status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
      requestId,
    });
  });

  return router;
}
