import { StrictMode } from 'react';
import { applyIosSafariDocumentFlag } from '../utils/iosSafariCompat.ts';
import { mountReactRoot } from '../utils/mountReactRoot.ts';
import AppErrorBoundary from '../components/AppErrorBoundary.tsx';
import '../index.css';
import '../styles/weatherGlassSurface.css';
import App from '../App.jsx';

applyIosSafariDocumentFlag();

if (typeof window !== 'undefined') {
  const winRecord = window as unknown as Record<string, unknown>;
  winRecord.gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    origConsoleError.apply(console, args);
    const msg = args.map((a) => String(a)).join(' ');
    if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  };

  const isEmbed =
    winRecord.__AINVTRY_LIVE_EMBED__ === true ||
    new URLSearchParams(window.location.search).get('embed') === '1';
  const capacitor = winRecord.Capacitor as { isNativePlatform?: () => boolean } | undefined;
  const isNativeCapacitor = Boolean(capacitor?.isNativePlatform?.());

  if (
    import.meta.env.PROD &&
    !isEmbed &&
    !isNativeCapacitor &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    window.isSecureContext
  ) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          const target = reg.active || reg.waiting || reg.installing;
          if (target) {
            try {
              target.postMessage({ type: 'WARM_APP_SHELL', appUrl: '/app' });
            } catch {
              // Ignore postMessage errors during SW activation transitions
            }
          }
        })
        .catch(() => {
          // Ignore service worker registration failures in restricted browser contexts
        });
    });
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  mountReactRoot(
    rootEl,
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>
  );
}
