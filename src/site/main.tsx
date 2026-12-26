import { StrictMode, Suspense, lazy } from 'react';
import { isMinigamePathname } from '../minigame/minigameRoutes.ts';
import { applyIosSafariDocumentFlag } from '../utils/iosSafariCompat.ts';
import { mountReactRoot } from '../utils/mountReactRoot.ts';
import { setWeatherGlassScope } from '../utils/weatherSurfaceTheme.ts';
import AinvtrySiteApp from './AinvtrySiteApp.tsx';
import './ainvtrySite.css';

const FruitBoxGamePage = lazy(() => import('../minigame/FruitBoxGamePage.tsx'));

applyIosSafariDocumentFlag();
setWeatherGlassScope('site');

const rootEl = document.getElementById('root');
if (rootEl) {
  const isMiniGameRoute =
    typeof window !== 'undefined' && isMinigamePathname(window.location.pathname);

  mountReactRoot(
    rootEl,
    <StrictMode>
      {isMiniGameRoute ? (
        <Suspense fallback={<div style={{ minHeight: '100dvh', background: '#060410' }} />}>
          <FruitBoxGamePage />
        </Suspense>
      ) : (
        <AinvtrySiteApp />
      )}
    </StrictMode>
  );
}
