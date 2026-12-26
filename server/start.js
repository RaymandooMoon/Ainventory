import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDistributedRateLimit, createApiRouter, sweepExpiredOnboardingDemoVisitors } from './api.js';
import { getAuthorizedClosetsForUser } from './closetService.js';
import { createCorsMiddleware } from './cors.js';
import db, { DB_DIALECT, ROOT_DIR, UPLOADS_DIR, closeAndFlushDatabase, storage } from './db.js';
import { resolvePublicOrigin } from './googleOAuthService.js';
import { createJsonGzipMiddleware } from './httpCompression.js';
import { mountMcpAndOAuthRoutes, sweepExpiredMcpOAuthRows } from './mcpRemoteServer.js';
import { createVtonRouter } from './vtonRouter.js';
import { sweepExpiredVtonJobResults } from './vtonJobService.js';
import { sweepPendingStorageDeletions } from './pendingStorageDeletionService.js';
import { sessionTokenLookupKeys } from './sessionTokenStore.js';
import { missingAppleRevocationSettings } from './appleTokenRevocation.js';
import { sweepExpiredRetainedPaymentOrders } from './authenticity/paymentOrderRetention.js';
import { sweepPickupRequestRetention } from './pickupService.js';
import { resolveHqRealtimeConfig } from './hq/hqRealtime.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
process.env.ALLOW_PREVIEW_IFRAME ??= '1';
const distDir = path.join(ROOT_DIR, 'dist');
const SESSION_SWEEP_INTERVAL_MS = 12 * 60 * 60 * 1000;

app.disable('x-powered-by');
if (
  process.env.TRUST_PROXY === '1' ||
  process.env.RENDER === 'true' ||
  Boolean(process.env.K_SERVICE)
) {
  app.set('trust proxy', 1);
}

/** The Mooncrew office opens a WebSocket to the hq-realtime worker; allow only that origin, and only when configured. */
const HQ_REALTIME_CONNECT_SRC = (() => {
  const config = resolveHqRealtimeConfig(process.env);
  if (!config) return '';
  const socket = new URL(config.socketUrl);
  return ` ${socket.protocol}//${socket.host}`;
})();

const BASE_CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob: https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "frame-src 'self' https://accounts.google.com/gsi/",
  `connect-src 'self' blob: data: https://accounts.google.com/gsi/ https://api.open-meteo.com https://air-quality-api.open-meteo.com https://appleid.apple.com https://staticimgly.com https://cdn.jsdelivr.net${HQ_REALTIME_CONNECT_SRC}`,
  "object-src 'none'",
  "base-uri 'self'",
];

const APP_CSP = [
  ...BASE_CSP_DIRECTIVES,
  process.env.ALLOW_PREVIEW_IFRAME === '1'
    ? ''
    : "frame-ancestors 'self' https://ainvtry.com https://www.ainvtry.com",
]
  .filter(Boolean)
  .join('; ');

const EMBED_APP_CSP = [
  ...BASE_CSP_DIRECTIVES,
  process.env.ALLOW_PREVIEW_IFRAME === '1'
    ? ''
    : "frame-ancestors 'self' https://ainvtry.com https://www.ainvtry.com",
]
  .filter(Boolean)
  .join('; ');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const isEmbedAppPath = req.path === '/app.html';
  if (process.env.ALLOW_PREVIEW_IFRAME !== '1' && !isEmbedAppPath) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  }
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'geolocation=(self), camera=(self), microphone=(), accelerometer=(self), gyroscope=(self)'
  );
  if (!req.path.startsWith('/uploads/')) {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Content-Security-Policy', isEmbedAppPath ? EMBED_APP_CSP : APP_CSP);
  }
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

const apiCorsMiddleware = createCorsMiddleware();
const uploadsCorsMiddleware = createCorsMiddleware({ methods: 'GET, HEAD, OPTIONS' });
app.use('/api', apiCorsMiddleware);
app.use('/api', createJsonGzipMiddleware());

app.get('/api/build-info', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    architecture: 'hig-2.5d',
    version: '2.5.0',
    dbDialect: DB_DIALECT,
    storageMode: storage.mode,
  });
});

app.use('/api/vton', createVtonRouter());
app.use('/api', createApiRouter());
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Phase 2 Track D: Ainventory Remote MCP Server (OAuth 2.1 + PKCE S256 + Streamable HTTP /mcp)
app.use(['/mcp', '/oauth', '/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server'], (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id');
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, MCP-Protocol-Version, Mcp-Session-Id');
  if (req.method === 'OPTIONS') return res.status(204).end();
  return next();
});
app.use(['/mcp', '/oauth'], express.json({ limit: '512kb' }));
app.use(['/mcp', '/oauth'], express.urlencoded({ extended: false, limit: '128kb' }));
mountMcpAndOAuthRoutes(app, {
  db,
  storage,
  resolveOrigin: resolvePublicOrigin,
  checkRateLimit: checkDistributedRateLimit,
});

function extractUploadAuthToken(req) {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieHeader = String(req.headers.cookie || '');
  const match = cookieHeader.match(/(?:^|;\s*)ainventory_token=([^;]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function inferImageContentType(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.webp') return 'image/webp';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

function createLocalUploadReader(uploadsDir = UPLOADS_DIR) {
  const root = path.resolve(uploadsDir);
  return async function readLocalUploadBuffer(filename) {
    const clean = String(filename || '');
    if (
      !/^[a-zA-Z0-9._-]{4,160}$/.test(clean) ||
      clean.includes('..') ||
      path.basename(clean) !== clean
    ) {
      return null;
    }
    const full = path.resolve(root, clean);
    if (!full.startsWith(`${root}${path.sep}`)) {
      return null;
    }
    try {
      const stat = await fs.promises.lstat(full);
      if (!stat.isFile()) return null;
      const [realRoot, realFull] = await Promise.all([
        fs.promises.realpath(root),
        fs.promises.realpath(full),
      ]);
      if (!realFull.startsWith(`${realRoot}${path.sep}`)) {
        return null;
      }
      return {
        buffer: await fs.promises.readFile(realFull),
        contentType: inferImageContentType(clean),
      };
    } catch (err) {
      if (err?.code === 'ENOENT') return null;
      throw err;
    }
  };
}

export function createGcsUploadHandler({
  db: targetDb = db,
  storage: targetStorage = storage,
  getAuthorizedClosets = getAuthorizedClosetsForUser,
} = {}) {
  // Reuse the storage reader when present; fall back to UPLOADS_DIR only outside GCS mode.
  const readUploadBuffer =
    targetStorage?.mode === 'gcs' || typeof targetStorage?.readUploadBuffer === 'function'
      ? (filename) => targetStorage.readUploadBuffer(filename)
      : createLocalUploadReader(UPLOADS_DIR);
  return async function gcsUploadHandler(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }
    const filename = String(req.path || '').replace(/^\/+/, '');
    if (!/^[a-zA-Z0-9._-]{4,160}$/.test(filename) || filename.includes('..')) {
      res.status(400).type('text/plain').send('Invalid upload filename');
      return;
    }
    const token = extractUploadAuthToken(req);
    if (!token) {
      res.status(401).type('text/plain').send('Authentication required');
      return;
    }
    try {
      const session = await targetDb
        .prepare(`
          SELECT s.expires_at, u.id, u.role, u.default_closet
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token IN (?, ?)
        `)
        .get(...sessionTokenLookupKeys(token));
      if (!session || new Date(session.expires_at) < new Date()) {
        res.status(401).type('text/plain').send('Session expired');
        return;
      }
      const closetAuth = await getAuthorizedClosets(targetDb, session, session.role);
      const allowedClosets = closetAuth.allReadable;
      if (allowedClosets.length === 0) {
        res.status(403).type('text/plain').send('Forbidden');
        return;
      }
      const uploadUrl = `/uploads/${filename}`;
      const placeholders = allowedClosets.map(() => '?').join(', ');
      let ownedGarment = null;
      try {
        ownedGarment = await targetDb
          .prepare(
            `SELECT id FROM garments
             WHERE closet_owner IN (${placeholders})
               AND (image_url = ? OR back_image_url = ? OR original_front_url = ? OR receipt_image_url = ?)
             LIMIT 1`
          )
          .get(...allowedClosets, uploadUrl, uploadUrl, uploadUrl, uploadUrl);
      } catch (err) {
        if (!/receipt_image_url/i.test(String(err?.message || ''))) throw err;
        ownedGarment = await targetDb
          .prepare(
            `SELECT id FROM garments
             WHERE closet_owner IN (${placeholders})
               AND (image_url = ? OR back_image_url = ? OR original_front_url = ?)
             LIMIT 1`
          )
          .get(...allowedClosets, uploadUrl, uploadUrl, uploadUrl);
      }
      const ownedCheck = ownedGarment
        ? ownedGarment
        : await targetDb
            .prepare(
              // No garment in the member's closets uses the picture. When one elsewhere does, it moved out
              // with that garment, and an old shopping check no longer opens it.
              `SELECT id FROM shopping_checks
               WHERE closet_owner IN (${placeholders}) AND image_url = ?
                 AND NOT EXISTS (
                   SELECT 1 FROM garments
                   WHERE image_url = ? OR back_image_url = ? OR original_front_url = ?
                 )
               LIMIT 1`
            )
            .get(...allowedClosets, uploadUrl, uploadUrl, uploadUrl, uploadUrl);

      if (!ownedCheck) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }

      const fileObj = await readUploadBuffer(filename);
      if (!fileObj || !fileObj.buffer) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      const rawBuffer = Buffer.isBuffer(fileObj.buffer)
        ? fileObj.buffer
        : Buffer.from(fileObj.buffer);
      const contentType =
        (typeof fileObj.contentType === 'string' && fileObj.contentType.trim()) ||
        inferImageContentType(filename);

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(rawBuffer.length));
      res.setHeader('Cache-Control', 'private, max-age=300');
      if (req.method === 'HEAD') {
        res.status(200).end();
        return;
      }
      res.status(200).send(rawBuffer);
    } catch (err) {
      next(err);
    }
  };
}

app.use(
  '/uploads',
  uploadsCorsMiddleware,
  (_req, res, next) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  },
  createGcsUploadHandler({ db, storage, getAuthorizedClosets: getAuthorizedClosetsForUser })
);

const siteDistDir = path.join(ROOT_DIR, 'dist-site');
if (fs.existsSync(siteDistDir)) {
  for (const subRoute of ['/dev', '/dev-office', '/dev-slice', '/office-studio', '/hq']) {
    const subDir = path.join(siteDistDir, subRoute.slice(1));
    if (fs.existsSync(subDir)) {
      app.use(subRoute, express.static(subDir, { etag: true }));
    }
  }
  const siteAssetsDir = path.join(siteDistDir, 'assets');
  if (fs.existsSync(siteAssetsDir)) {
    app.use('/assets', express.static(siteAssetsDir, { etag: true }));
  }
  const sitePacksDir = path.join(siteDistDir, 'office-packs');
  if (fs.existsSync(sitePacksDir)) {
    app.use('/office-packs', express.static(sitePacksDir, { etag: true }));
  }
}

app.use(
  express.static(distDir, {
    etag: true,
    setHeaders: (res, filePath) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized.endsWith('.html') || normalized.endsWith('.webmanifest')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      } else if (
        normalized.includes('/assets/') &&
        /-[a-zA-Z0-9_-]{8,}\.(js|css|woff2?)$/.test(normalized)
      ) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (
        normalized.includes('/seed/') ||
        normalized.includes('/models/') ||
        normalized.includes('/textures/') ||
        normalized.includes('/assets/')
      ) {
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      }
    },
  })
);

app.get('/{*splat}', (req, res) => {
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    if (req.path === '/') {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        service: 'ainventory-api',
        mode: 'api-only',
        healthCheck: '/api/build-info',
      });
      return;
    }
    res.status(404).type('text/plain').send('Build output not found. Run npm run build first.');
    return;
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(indexPath);
});

app.use((err, req, res, _next) => {
  const status = Number(err?.status || err?.statusCode) || 500;
  if (req.path === '/mcp' || req.path.startsWith('/mcp/')) {
    if (status === 400 && err?.type === 'entity.parse.failed') {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: malformed JSON body' },
      });
      return;
    }
    if (status === 413) {
      res.status(413).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Payload too large' },
      });
      return;
    }
    if (status >= 500) {
      console.error('[Server] Unhandled MCP error:', err?.message || err);
    }
    res.status(status >= 400 && status < 600 ? status : 500).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32603, message: status >= 500 ? 'Internal error' : 'Invalid request' },
    });
    return;
  }
  if (req.path.startsWith('/oauth')) {
    if (status === 400 && err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'invalid_request', error_description: 'Malformed request body.' });
      return;
    }
    if (status === 413) {
      res.status(413).json({ error: 'invalid_request', error_description: 'Payload too large.' });
      return;
    }
    if (status >= 500) {
      console.error('[Server] Unhandled OAuth error:', err?.message || err);
    }
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: status >= 500 ? 'server_error' : 'invalid_request',
    });
    return;
  }
  if (req.path.startsWith('/api')) {
    if (status === 400 && err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: '잘못된 JSON 요청 본문입니다.', code: 'INVALID_JSON' });
      return;
    }
    if (status === 413) {
      res.status(413).json({ error: '요청 본문 크기가 허용 한도를 초과했습니다.', code: 'PAYLOAD_TOO_LARGE' });
      return;
    }
    if (status >= 500) {
      const errCode = err?.code ? ` code=${err.code}` : '';
      // 쿼리 문자열에 담긴 민감 정보를 빼고 경로만 로그에 남긴다.
      const safePath = String(req.path || req.originalUrl || '').split('?')[0];
      console.error(
        `[Server] Unhandled API error (${req.method} ${safePath}${errCode}):`,
        err?.message || err
      );
    }
    res.status(status).json({
      error: status >= 500 ? '서버 내부 오류가 발생했습니다.' : String(err?.message || '요청을 처리할 수 없습니다.'),
    });
    return;
  }
  if (status >= 500) {
    console.error('[Server] Unhandled request error:', err?.message || err);
  }
  res.status(status).type('text/plain').send(status >= 500 ? 'Internal Server Error' : 'Bad Request');
});

function isDirectEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

export { app };

if (isDirectEntrypoint()) {
  const sessionSweepTimer = setInterval(async () => {
    try {
      const nowIso = new Date().toISOString();
      const directorCutoffDate = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
      await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
      await db.prepare('DELETE FROM openrouter_pkce_states WHERE expires_at <= ?').run(nowIso);
      await db
        .prepare("DELETE FROM capture_proof_challenges WHERE expires_at <= ? AND status != 'consumed'")
        .run(nowIso);
      await db
        .prepare('DELETE FROM daily_outfit_director_cache WHERE target_date < ?')
        .run(directorCutoffDate);
      await sweepExpiredMcpOAuthRows(db);
      await sweepExpiredRetainedPaymentOrders(db);
      await sweepPickupRequestRetention(db);
    } catch (err) {
      console.warn('[Server] Expired session sweep warning:', err?.message || err);
    }
  }, SESSION_SWEEP_INTERVAL_MS);
  sessionSweepTimer.unref();

  // Temporary onboarding demo accounts go 24 hours after they were made, even with no new
  // visitor (each demo login also sweeps). Hourly, so none outlives 25 hours while running.
  // 24시간 지난 완료 피팅 결과 이미지와 남은 삭제 대기 저장소 파일도 매시간 함께 정리한다.
  const demoVisitorSweepTimer = setInterval(() => {
    sweepExpiredOnboardingDemoVisitors().catch((err) => {
      console.warn('[Server] Onboarding demo sweep warning:', err?.message || err);
    });
    sweepExpiredVtonJobResults(db).catch((err) => {
      console.warn('[Server] VTON job result sweep warning:', err?.message || err);
    });
    sweepPendingStorageDeletions(db).catch((err) => {
      console.warn('[Server] Pending storage deletion sweep warning:', err?.message || err);
    });
  }, 60 * 60 * 1000);
  demoVisitorSweepTimer.unref();

  const server = app.listen(PORT, HOST, () => {
    process.stdout.write(
      `[A inventory 2.5D] Server listening on http://${HOST}:${PORT} (db=${DB_DIALECT}, storage=${storage.mode})\n`
    );
    const missingApple = missingAppleRevocationSettings(process.env);
    if (missingApple.length > 0) {
      console.warn(
        `[Server] Apple sign-in is on but token revocation is off; missing: ${missingApple.join(', ')}`
      );
    }
  });
  server.keepAliveTimeout = 65000;

  let shuttingDown = false;
  function handleGracefulShutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(sessionSweepTimer);
    clearInterval(demoVisitorSweepTimer);
    process.stdout.write(`[A inventory 2.5D] Received ${signal}, flushing database and closing server...\n`);
    const finalize = async () => {
      try {
        await closeAndFlushDatabase();
      } catch {
        // best-effort flush
      }
      process.exit(0);
    };
    server.close(() => {
      void finalize();
    });
    setTimeout(() => {
      void finalize();
    }, 5000).unref();
  }

  process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));
}
