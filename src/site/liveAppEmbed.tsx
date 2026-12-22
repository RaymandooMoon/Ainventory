import { StrictMode } from 'react';
import '../index.css';
import '../styles/weatherGlassSurface.css';
import App from '../App.jsx';
import { setStoredLang } from '../utils/i18n.ts';
import { applyIosSafariDocumentFlag } from '../utils/iosSafariCompat.ts';
import { mountReactRoot } from '../utils/mountReactRoot.ts';
import { applyThemePreference } from '../utils/nativeBridge.ts';
import type { SiteLang, SiteTheme } from './siteContent.ts';

export type LiveAppScreenId = 'outfits' | 'closet' | 'calendar' | 'stats' | 'profile';

export interface LiveAppSyncFromParentPayload {
  readonly type: 'ainvtry-live-app-sync';
  readonly screen?: LiveAppScreenId;
  readonly lang?: SiteLang;
  readonly theme?: SiteTheme;
  readonly mood?: 'luxury' | 'aurora';
  readonly visible?: boolean;
}

export interface LiveAppScreenNotifyPayload {
  readonly type: 'ainvtry-live-app-screen';
  readonly screen: LiveAppScreenId;
}

export interface LiveAppReadyNotifyPayload {
  readonly type: 'ainvtry-live-app-ready';
}

// Mark embedded runtime BEFORE App mounts so api.ts keeps site_demo session tokens in memory only
if (typeof window !== 'undefined') {
  applyIosSafariDocumentFlag();
  const winRecord = window as unknown as Record<string, unknown>;
  winRecord.__AINVTRY_LIVE_EMBED__ = true;
  winRecord.__AINVTRY_EMBED_VISIBLE__ = true;

  const params = new URLSearchParams(window.location.search);
  const initialLang = params.get('lang');
  if (initialLang === 'ko' || initialLang === 'en') {
    setStoredLang(initialLang);
  }
  const initialTheme = params.get('theme');
  if (initialTheme === 'dark' || initialTheme === 'light') {
    applyThemePreference(initialTheme);
  }

  const TRUSTED_SITE_ORIGINS = new Set(['https://ainvtry.com', 'https://www.ainvtry.com']);
  const isTrustedParentOrigin = (origin: string): boolean => {
    if (origin === window.location.origin) return true;
    return TRUSTED_SITE_ORIGINS.has(window.location.origin) && TRUSTED_SITE_ORIGINS.has(origin);
  };

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window.parent || !isTrustedParentOrigin(event.origin)) return;
    const data = event.data as Partial<LiveAppSyncFromParentPayload> | null;
    if (!data || data.type !== 'ainvtry-live-app-sync') return;
    if (data.screen !== undefined && !['outfits', 'closet', 'calendar', 'stats', 'profile'].includes(data.screen)) return;
    if (data.lang !== undefined && !['ko', 'en'].includes(data.lang)) return;
    if (data.theme !== undefined && !['dark', 'light'].includes(data.theme)) return;
    if (data.mood !== undefined && !['luxury', 'aurora'].includes(data.mood)) return;
    if (data.visible !== undefined && typeof data.visible !== 'boolean') return;
    if (typeof data.visible === 'boolean') {
      winRecord.__AINVTRY_EMBED_VISIBLE__ = data.visible;
      window.dispatchEvent(
        new CustomEvent('ainvtry:embed-visibility', {
          detail: { visible: data.visible },
        })
      );
    }
    window.dispatchEvent(
      new CustomEvent('ainvtry:embed-sync', {
        detail: {
          screen: data.screen,
          lang: data.lang,
          theme: data.theme,
          mood: data.mood,
          visible: data.visible,
        },
      })
    );
  });
}

const rootEl = document.getElementById('root');
if (rootEl) {
  mountReactRoot(
    rootEl,
    <StrictMode>
      <App />
    </StrictMode>
  );
  if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
    const readyPayload: LiveAppReadyNotifyPayload = { type: 'ainvtry-live-app-ready' };
    try {
      window.parent.postMessage(readyPayload, window.location.origin);
    } catch {
      // Ignore cross-subdomain mismatch; onLoad still fires cleanly
    }
  }
}
