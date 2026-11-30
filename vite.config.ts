import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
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
      { createApiRouter },
      { createVtonRouter },
      { UPLOADS_DIR },
      { createJsonGzipMiddleware },
    ] = await Promise.all([
      import('express'),
      import('./server/api.js'),
      import('./server/vtonRouter.js'),
      import('./server/db.js'),
      import('./server/httpCompression.js'),
    ]);
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createJsonGzipMiddleware());
    app.get('/api/build-info', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ architecture: 'hig-2.5d', version: '2.5.0' });
    });
    app.use('/api/vton', createVtonRouter());
    app.use('/api', createApiRouter());
    app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '1h' }));
    return app;
  };

  const mountApiNonBlocking = (server: ViteDevServer | PreviewServer): void => {
    const appPromise = createBackendApp();
    appPromise.catch((err) => {
      console.error('[ainventory-backend] Failed to initialize API router:', err);
    });
    server.middlewares.use((req, res, next) => {
      const url = req.url || '';
      if (!url.startsWith('/api') && !url.startsWith('/uploads')) {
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
    plugins: [tailwindcss(), react(), ainventoryBackendPlugin()],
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
            if (
              normId.includes('node_modules/@imgly/') ||
              normId.includes('node_modules/onnxruntime-web/')
            ) {
              return 'vendor-imgly';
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
