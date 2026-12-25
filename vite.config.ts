import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { faceLibraryLogOff } from './scripts/viteFaceLibraryLogOff.mjs';
import {
  defineConfig,
  loadEnv,
  type Connect,
  type Plugin,
  type PreviewServer,
  type ViteDevServer,
} from 'vite';

const SITE_INDEX_HTML = path.resolve(import.meta.dirname, 'site/index.html');
const SITE_PUBLIC_DIR = path.resolve(import.meta.dirname, 'site/public');
const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
};

function ainventoryBackendPlugin(): Plugin {
  const createBackendApp = async () => {
    const [
      { default: express },
      { createApiRouter, checkDistributedRateLimit },
      { createVtonRouter },
      dbMod,
      { createJsonGzipMiddleware },
      { mountMcpAndOAuthRoutes, resolveValidatedMcpOrigin },
    ] = await Promise.all([
      import('express'),
      import('./server/api.js'),
      import('./server/vtonRouter.js'),
      import('./server/db.js'),
      import('./server/httpCompression.js'),
      import('./server/mcpRemoteServer.js'),
    ]);
    const db = dbMod.default;
    const { UPLOADS_DIR, storage } = dbMod;
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createJsonGzipMiddleware());
    app.get('/api/build-info', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ architecture: 'hig-2.5d', version: '2.5.0' });
    });
    app.use('/api/vton', createVtonRouter());
    app.use('/api', createApiRouter());

    // Wave 4 Track 4A: Local dev/preview parity for Remote MCP (/mcp, /oauth, /.well-known/oauth-*)
    app.use(
      [
        '/mcp',
        '/oauth',
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-authorization-server',
      ],
      (req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id'
        );
        res.setHeader(
          'Access-Control-Expose-Headers',
          'WWW-Authenticate, MCP-Protocol-Version, Mcp-Session-Id'
        );
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
        next();
      }
    );
    app.use(['/mcp', '/oauth'], express.json({ limit: '512kb' }));
    app.use(['/mcp', '/oauth'], express.urlencoded({ extended: false, limit: '128kb' }));
    mountMcpAndOAuthRoutes(app, {
      db,
      storage,
      resolveOrigin: (req) => resolveValidatedMcpOrigin(req, { fallbackOrigin: 'http://localhost:3000' }),
      checkRateLimit: checkDistributedRateLimit,
    });

    app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '1h' }));

    // Sanitized JSON error handler (prevents Express dev HTML stack-trace leakage on /mcp, /oauth, /api)
    app.use(
      (
        err: { status?: number; statusCode?: number; type?: string; message?: string },
        req: { path?: string },
        res: { status: (code: number) => { json: (body: unknown) => void } },
        _next: unknown
      ) => {
        const status = Number(err?.status || err?.statusCode) || 500;
        const reqPath = String(req?.path || '');
        if (reqPath === '/mcp' || reqPath.startsWith('/mcp/')) {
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
          res.status(status >= 400 && status < 600 ? status : 500).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32603, message: status >= 400 && status < 500 ? 'Invalid request' : 'Internal error' },
          });
          return;
        }
        if (reqPath.startsWith('/oauth')) {
          res.status(status >= 400 && status < 600 ? status : 500).json({
            error: status >= 500 ? 'server_error' : 'invalid_request',
          });
          return;
        }
        res.status(status >= 400 && status < 600 ? status : 500).json({
          error: status >= 500 ? 'Internal server error' : 'Invalid request',
        });
      }
    );

    return app;
  };

  const mountApiNonBlocking = (server: ViteDevServer | PreviewServer): void => {
    const appPromise = createBackendApp();
    appPromise.catch((err) => {
      console.error('[ainventory-backend] Failed to initialize API router:', err);
    });
    server.middlewares.use((req, res, next) => {
      const rawUrl = req.url || '';
      const pathname = rawUrl.split('?')[0];
      const isBackendPath =
        pathname.startsWith('/api') ||
        pathname.startsWith('/uploads') ||
        pathname === '/mcp' ||
        pathname.startsWith('/oauth/') ||
        pathname === '/.well-known/oauth-protected-resource' ||
        pathname === '/.well-known/oauth-authorization-server';
      if (!isBackendPath) {
        next();
        return;
      }
      appPromise
        .then((app) => {
          (app as unknown as Connect.NextHandleFunction)(req, res, next);
        })
        .catch((err) => {
          next(err);
        });
    });
  };

  return {
    name: 'ainventory-backend',
    configureServer: (server) => {
      process.env.ALLOW_MOCK_APPLE_AUTH ??= 'true';
      process.env.ALLOW_DEV_OTP_PREVIEW ??= 'true';
      server.middlewares.use((req, res, next) => {
        if (req.method === 'GET' && req.url) {
          const [rawPath, search = ''] = req.url.split('?');
          const pathname = decodeURIComponent(rawPath);
          const params = new URLSearchParams(search);

          // Serve live official site Hero (site/index.html) for Slide 01 iframe (?embed=ir-cover)
          if (pathname === '/' && params.get('embed') === 'ir-cover') {
            try {
              const rawHtml = fs.readFileSync(SITE_INDEX_HTML, 'utf8');
              void server
                .transformIndexHtml(req.url, rawHtml)
                .then((transformed) => {
                  res.statusCode = 200;
                  res.setHeader('Content-Type', 'text/html; charset=utf-8');
                  res.setHeader('Cache-Control', 'no-cache');
                  res.end(transformed);
                })
                .catch(next);
              return;
            } catch (err) {
              next(err);
              return;
            }
          }

          // Redirect preview root (/) to hosted /ir/
          if (pathname === '/' && !params.has('embed')) {
            res.statusCode = 302;
            res.setHeader('Location', search ? `/ir/?${search}` : '/ir/');
            res.end();
            return;
          }

          // Serve site/public static files for /ir/* and /assets/* (matching ainvtry.com/ir/)
          if (
            pathname === '/ir' ||
            pathname === '/ir/' ||
            pathname.startsWith('/ir/') ||
            pathname.startsWith('/assets/')
          ) {
            const relPath =
              pathname === '/ir' || pathname === '/ir/'
                ? 'ir/index.html'
                : pathname.replace(/^\/+/, '');
            const resolved = path.resolve(SITE_PUBLIC_DIR, relPath);
            if (
              resolved.startsWith(`${SITE_PUBLIC_DIR}${path.sep}`) &&
              fs.existsSync(resolved) &&
              fs.statSync(resolved).isFile()
            ) {
              const ext = path.extname(resolved).toLowerCase();
              res.statusCode = 200;
              res.setHeader('Content-Type', STATIC_MIME_TYPES[ext] || 'application/octet-stream');
              res.setHeader('Cache-Control', ext === '.html' ? 'no-cache' : 'public, max-age=300');
              fs.createReadStream(resolved).pipe(res);
              return;
            }
          }
        }
        next();
      });
      mountApiNonBlocking(server);
    },
    configurePreviewServer: (server) => {
      mountApiNonBlocking(server);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  for (const [key, val] of Object.entries(env)) {
    if (process.env[key] === undefined && typeof val === 'string' && val.trim()) {
      process.env[key] = val.trim();
    }
  }

  return {
    plugins: [faceLibraryLogOff(), tailwindcss(), react(), ainventoryBackendPlugin()],
    optimizeDeps: {
      exclude: ['@imgly/background-removal', 'onnxruntime-web'],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      strictPort: true,
      allowedHosts: true,
    },
    preview: {
      host: '0.0.0.0',
      port: 4173,
      allowedHosts: true,
    },
    build: {
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id: string): string | undefined {
            const normId = id.replace(/\\/g, '/');
            if (
              normId.includes('node_modules/react/') ||
              normId.includes('node_modules/react-dom/') ||
              normId.includes('node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (normId.includes('node_modules/lucide-react/')) {
              return 'vendor-icons';
            }
            if (normId.includes('node_modules/@mediapipe/')) {
              return 'vendor-mediapipe';
            }
            if (normId.includes('node_modules/three/')) {
              return 'vendor-three';
            }
            return undefined;
          },
        },
      },
    },
  };
});
