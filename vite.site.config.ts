import fs from 'node:fs';
import { isWebDeletionPath } from './src/shared/accountDeletionPath.js';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { writePolicyPages } from './scripts/privacyNotices.ts';
import { faceLibraryLogOff } from './scripts/viteFaceLibraryLogOff.mjs';
import { appStyleCheck } from './scripts/viteAppStyleCheck.mjs';
import {
  defineConfig,
  loadEnv,
  type Plugin,
  type PreviewServer,
  type ViteDevServer,
} from 'vite';

const repoRoot = path.resolve(import.meta.dirname);
const rootDir = path.resolve(repoRoot, 'site');
const srcDir = path.resolve(repoRoot, 'src');
const rootPublicDir = path.resolve(repoRoot, 'public');
const siteOutDir = path.resolve(repoRoot, 'dist-site');

function ainventoryBackendPlugin(): Plugin {
  const mountApi = async (server: ViteDevServer | PreviewServer): Promise<void> => {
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
    server.middlewares.use(app);
  };

  return {
    name: 'ainventory-site-backend',
    configureServer: async (server) => {
      process.env.ALLOW_MOCK_APPLE_AUTH ??= 'true';
      process.env.ALLOW_DEV_OTP_PREVIEW ??= 'true';
      await mountApi(server);
    },
    configurePreviewServer: mountApi,
  };
}

/**
 * Serves root `/public/*` assets (`/seed`, `/models`, `/textures`, `/mediapipe`, `/assets`)
 * for the embedded real live app (`/app.html`) in dev/preview and copies them on site build.
 */
function rootPublicAssetFallbackPlugin(): Plugin {
  const mountStaticFallback = async (
    server: ViteDevServer | PreviewServer,
    redirectRootToApp: boolean
  ): Promise<void> => {
    server.middlewares.use((req, res, next) => {
      if (req.url) {
        const [pathname, search = ''] = req.url.split('?');
        const params = new URLSearchParams(search);
        if (
          redirectRootToApp &&
          req.method === 'GET' &&
          pathname === '/' &&
          !params.has('site') &&
          !params.has('embed')
        ) {
          res.statusCode = 302;
          res.setHeader('Location', search ? `/dev-slice/?${search}` : '/dev-slice/');
          res.end();
          return;
        }
        if (pathname === '/ir' || pathname === '/ir/') {
          req.url = `/ir/index.html${search ? `?${search}` : ''}`;
        } else if (pathname === '/minigame' || pathname === '/minigame/') {
          req.url = `/minigame/index.html${search ? `?${search}` : ''}`;
        } else if (pathname === '/dev' || pathname === '/dev/') {
          req.url = `/dev/index.html${search ? `?${search}` : ''}`;
        } else if (pathname === '/dev-office' || pathname === '/dev-office/') {
          req.url = `/dev-office/index.html${search ? `?${search}` : ''}`;
        } else if (pathname === '/dev-compare' || pathname === '/dev-compare/') {
          req.url = `/dev-compare/index.html${search ? `?${search}` : ''}`;
        } else if (pathname === '/cutout-speed' || pathname === '/cutout-speed/') {
          req.url = `/cutout-speed/index.html${search ? `?${search}` : ''}`;
        } else if (pathname === '/dev-slice' || pathname === '/dev-slice/') {
          req.url = `/dev-slice/index.html${search ? `?${search}` : ''}`;
        } else if (pathname === '/office-studio' || pathname === '/office-studio/') {
          req.url = `/office-studio/index.html${search ? `?${search}` : ''}`;
        } else if (pathname === '/hq' || pathname === '/hq/') {
          req.url = `/hq/index.html${search ? `?${search}` : ''}`;
        } else if (
          isWebDeletionPath(pathname) ||
          pathname === '/app' ||
          pathname === '/app/' ||
          (pathname.startsWith('/app/') && !/\.[a-zA-Z0-9]{2,8}$/.test(pathname))
        ) {
          req.url = `/app/index.html${search ? `?${search}` : ''}`;
        }
      }
      next();
    });
    const { default: express } = await import('express');
    const staticApp = express();
    staticApp.disable('x-powered-by');
    staticApp.use(
      express.static(rootPublicDir, {
        index: false,
        fallthrough: true,
        etag: true,
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.includes('/seed/') ||
            normalized.includes('/models/') ||
            normalized.includes('/textures/') ||
            normalized.includes('/assets/')
          ) {
            res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
          }
        },
      })
    );
    server.middlewares.use(staticApp);
  };

  const copyDirNonDestructive = (src: string, dest: string): void => {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const from = path.join(src, entry.name);
      const to = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        copyDirNonDestructive(from, to);
      } else if (!fs.existsSync(to)) {
        fs.copyFileSync(from, to);
      }
    }
  };

  return {
    name: 'ainventory-root-public-fallback',
    configureServer: (server) => mountStaticFallback(server, false),
    configurePreviewServer: (server) => mountStaticFallback(server, false),
    closeBundle() {
      for (const subdir of ['seed', 'models', 'textures', 'mediapipe', 'assets']) {
        copyDirNonDestructive(path.join(rootPublicDir, subdir), path.join(siteOutDir, subdir));
      }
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
    root: rootDir,
    publicDir: path.resolve(rootDir, 'public'),
    plugins: [
      faceLibraryLogOff(),
      tailwindcss(),
      react(),
      appStyleCheck({ repoRoot, entries: ['appFull', 'liveAppEmbed'] }),
      ainventoryBackendPlugin(),
      rootPublicAssetFallbackPlugin(),
      {
        name: 'ainventory-policy-notices',
        apply: 'build',
        writeBundle(options) {
          if (options.dir) writePolicyPages(options.dir);
        },
      },
    ],
    optimizeDeps: {
      entries: [
        'site/index.html',
        'site/app.html',
        'site/app/index.html',
        'site/minigame/index.html',
        'site/dev/index.html',
        'site/dev-office/index.html',
      ],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'lucide-react',
        'three',
        '@capacitor/core',
        '@capacitor/haptics',
        '@capacitor/app',
      ],
      exclude: ['@imgly/background-removal', 'onnxruntime-web'],
    },
    resolve: {
      alias: [
        {
          find: /^\/src\//,
          replacement: `${srcDir.replace(/\\/g, '/')}/`,
        },
      ],
    },
    server: {
      host: '0.0.0.0',
      port: Number(process.env.SITE_PORT || 3000),
      strictPort: true,
      allowedHosts: true,
      fs: {
        allow: [repoRoot],
      },
    },
    preview: {
      host: '0.0.0.0',
      port: 4174,
      allowedHosts: true,
    },
    build: {
      outDir: siteOutDir,
      emptyOutDir: true,
      sourcemap: false,
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        input: {
          main: path.resolve(rootDir, 'index.html'),
          app: path.resolve(rootDir, 'app.html'),
          appFull: path.resolve(rootDir, 'app/index.html'),
          studioEmbed: path.resolve(rootDir, 'studio-embed/index.html'),
          minigame: path.resolve(rootDir, 'minigame/index.html'),
          devHq: path.resolve(rootDir, 'dev/index.html'),
          devOffice: path.resolve(rootDir, 'dev-office/index.html'),
          devCompare: path.resolve(rootDir, 'dev-compare/index.html'),
          cutoutSpeed: path.resolve(rootDir, 'cutout-speed/index.html'),
          cutoutSpeedRunner: path.resolve(rootDir, 'cutout-speed/runner.html'),
          devSlice: path.resolve(rootDir, 'dev-slice/index.html'),
          officeStudio: path.resolve(rootDir, 'office-studio/index.html'),
          hq: path.resolve(rootDir, 'hq/index.html'),
        },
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
            // No chunk of its own for the background remover: the small loader that every page needs would land in
            // it, and the homepage would fetch all of it before its first text. It loads on demand by itself.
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
