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
          const [pathname, search = ''] = req.url.split('?');
          const params = new URLSearchParams(search);
          if (pathname === '/' && params.get('embed') !== '1') {
            res.statusCode = 302;
            res.setHeader('Location', search ? `/app?${search}` : '/app');
            res.end();
            return;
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
