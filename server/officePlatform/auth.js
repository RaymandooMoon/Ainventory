/**
 * Office platform request authorization: operator session, write keys/HMAC, tenant read tokens,
 * worker tokens and tenant id validation.
 */
import { TENANT_ID_RE, constantTimeEquals, constantTimeMatchesHash, verifyHmacSignature } from './guards.js';
import { constantTimeTokenMatch } from '../officeWorkerCoordinator.js';

export function createOfficePlatformAuth(ctx) {
  const {
    apiKey,
    failClosedInProduction,
    getStoredPackRecord,
    hmacSecret,
    readToken,
    resolveOperatorSession,
    tenantTokens,
    workerCoordinator,
    workerToken,
  } = ctx;

  async function isVerifiedOperator(req) {
    if (!resolveOperatorSession) return false;
    try {
      const verdict = await resolveOperatorSession(req);
      return Boolean(verdict?.ok);
    } catch {
      return false;
    }
  }

  async function authorizeWrite(req, res, tenantId) {
    if (await isVerifiedOperator(req)) {
      return true;
    }

    const packRec = await getStoredPackRecord(tenantId);
    const tenantKey = tenantTokens[tenantId] || '';
    const storedApiKeyHash = packRec?.apiKeyHash || '';
    const hasWriteGuard = Boolean(apiKey || hmacSecret || tenantKey || storedApiKeyHash);

    // CISA Fail-Closed invariant: never leave production write endpoints unauthenticated!
    if (failClosedInProduction && !hasWriteGuard) {
      res.status(503).json({
        ok: false,
        code: 'OFFICE_PLATFORM_KEYS_NOT_CONFIGURED',
        error: 'Production write bridge is fail-closed until OFFICE_PLATFORM_API_KEY/HMAC_SECRET is configured.',
      });
      return false;
    }

    const providedKey = String(req.headers['x-office-api-key'] || '').trim();
    let matchedStoredTenant = false;
    if (tenantKey || storedApiKeyHash) {
      const matchEnvTenant = tenantKey ? constantTimeEquals(providedKey, tenantKey) : false;
      matchedStoredTenant = storedApiKeyHash ? constantTimeMatchesHash(providedKey, storedApiKeyHash) : false;
      const matchGlobal = apiKey ? constantTimeEquals(providedKey, apiKey) : false;
      if (!matchEnvTenant && !matchedStoredTenant && !matchGlobal) {
        res.status(401).json({ ok: false, error: 'Unauthorized: invalid tenant x-office-api-key' });
        return false;
      }
    } else if (apiKey && !constantTimeEquals(providedKey, apiKey)) {
      res.status(401).json({ ok: false, error: 'Unauthorized: invalid x-office-api-key' });
      return false;
    }

    if (hmacSecret) {
      const sig = req.headers['x-office-signature'];
      if (!matchedStoredTenant || (typeof sig === 'string' && sig.trim().length > 0)) {
        if (!verifyHmacSignature(req.rawBody || '', sig, hmacSecret)) {
          res.status(401).json({ ok: false, error: 'Unauthorized: invalid HMAC-SHA256 x-office-signature' });
          return false;
        }
      }
    }

    return true;
  }

  async function authorizeRead(req, res, tenantId) {
    const packRec = await getStoredPackRecord(tenantId);
    const tenantKey = tenantTokens[tenantId] || '';
    const storedReadHash = packRec?.readTokenHash || '';
    const storedApiKeyHash = packRec?.apiKeyHash || '';
    if (!readToken && !tenantKey && !storedReadHash) {
      return true;
    }
    if (await isVerifiedOperator(req)) {
      return true;
    }
    const provided = String(
      req.headers['x-office-read-token'] ||
        req.headers['x-office-api-key'] ||
        req.query?.token ||
        ''
    ).trim();

    if (tenantKey || storedReadHash) {
      // Strictly tenant-isolated: another tenant's token MUST fail!
      if (tenantKey && constantTimeEquals(provided, tenantKey)) return true;
      if (storedReadHash && constantTimeMatchesHash(provided, storedReadHash)) return true;
      if (storedApiKeyHash && constantTimeMatchesHash(provided, storedApiKeyHash)) return true;
      if (apiKey && constantTimeEquals(provided, apiKey)) return true;
      res.status(401).json({ ok: false, error: 'Unauthorized: tenant read token required' });
      return false;
    }

    if (
      constantTimeEquals(provided, readToken) ||
      (apiKey && constantTimeEquals(provided, apiKey))
    ) {
      return true;
    }
    res.status(401).json({ ok: false, error: 'Unauthorized: valid x-office-read-token required' });
    return false;
  }

  async function isVerifiedPrivateReader(req, tenantId) {
    if (await isVerifiedOperator(req)) return true;
    const provided = String(
      req.headers['x-office-read-token'] ||
        req.headers['x-office-api-key'] ||
        req.query?.token ||
        ''
    ).trim();
    if (!provided) return false;
    const packRec = await getStoredPackRecord(tenantId);
    const tenantKey = tenantTokens[tenantId] || '';
    const storedReadHash = packRec?.readTokenHash || '';
    const storedApiKeyHash = packRec?.apiKeyHash || '';
    if (tenantKey && constantTimeEquals(provided, tenantKey)) return true;
    if (storedReadHash && constantTimeMatchesHash(provided, storedReadHash)) return true;
    if (storedApiKeyHash && constantTimeMatchesHash(provided, storedApiKeyHash)) return true;
    if (readToken && constantTimeEquals(provided, readToken)) return true;
    if (apiKey && constantTimeEquals(provided, apiKey)) return true;
    return false;
  }

  function authorizeWorker(req, res, tenantId) {
    if (!workerCoordinator.isTenantAllowedForWorker(tenantId)) {
      res.status(403).json({
        ok: false,
        code: 'WORKER_TENANT_NOT_ALLOWED',
        error: '이 테넌트는 구독 OAuth 워커 브리지 대상이 아닙니다.',
      });
      return false;
    }
    if (!workerToken || (failClosedInProduction && workerToken.length < 16)) {
      res.status(503).json({
        ok: false,
        code: 'DEV_HQ_WORKER_TOKEN_NOT_CONFIGURED',
        error: 'DEV_HQ_WORKER_TOKEN이 설정되지 않아 구독 OAuth 워커 연결이 차단되었습니다.',
      });
      return false;
    }
    const authHeader = String(req.headers.authorization || '').trim();
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const provided = String(req.headers['x-dev-hq-worker-token'] || bearer || '').trim();
    if (!constantTimeTokenMatch(provided, workerToken)) {
      res.status(401).json({
        ok: false,
        code: 'WORKER_UNAUTHORIZED',
        error: 'Unauthorized: valid x-dev-hq-worker-token required',
      });
      return false;
    }
    return true;
  }

  function validateTenantParam(req, res) {
    const tenantId = String(req.params.tenantId || '').trim().toLowerCase();
    if (!TENANT_ID_RE.test(tenantId)) {
      res.status(400).json({ ok: false, error: 'Invalid tenantId format' });
      return null;
    }
    return tenantId;
  }

  return { isVerifiedOperator, authorizeWrite, authorizeRead, isVerifiedPrivateReader, authorizeWorker, validateTenantParam };
}
