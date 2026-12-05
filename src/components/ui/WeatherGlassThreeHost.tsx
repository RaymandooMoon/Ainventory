import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { scheduleIdleTask } from '../../utils/resourcePriority.ts';
import {
  getCurrentWeatherSurfaceState,
  subscribeWeatherSurface,
  weatherSurfaceUsesWebGlOverlay,
  type WeatherSurfaceState,
} from '../../utils/weatherSurfaceTheme.ts';

/**
 * Zero-Three.js deferred host for `WeatherGlassThreeOverlay`.
 *
 * Keeps `vendor-three` strictly off the First Contentful Paint / LCP critical path:
 * - Waits for `ready` (e.g., `heroThreeReady` on brand site) AND an idle post-paint tick
 * - Never downloads Three.js when weather is Clear/Overcast, Pro Clean Glass is OFF,
 *   or `prefers-reduced-motion: reduce` is enabled
 * - Retries transient chunk failures once and isolates any error inside a silent
 *   ErrorBoundary so the decorative overlay can never crash the app (falls back to CSS)
 */

const LazyWeatherGlassThreeOverlay = lazy(async () => {
  try {
    return await import('./WeatherGlassThreeOverlay.tsx');
  } catch {
    // One clean retry on transient network/deploy chunk hiccup before falling back to CSS
    return await import('./WeatherGlassThreeOverlay.tsx');
  }
});

interface BoundaryState {
  failed: boolean;
}

class SilentWeatherGlassBoundary extends Component<
  { children: ReactNode },
  BoundaryState
> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(): void {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.weatherWebgl = 'fallback';
    }
  }

  render(): ReactNode {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

export interface WeatherGlassThreeHostProps {
  /** External readiness gate (e.g., `heroThreeReady` on brand site, `!showAuth` in app) */
  ready?: boolean;
}

export default function WeatherGlassThreeHost({ ready = true }: WeatherGlassThreeHostProps) {
  const [afterPaint, setAfterPaint] = useState(false);
  const [weatherState, setWeatherState] = useState<WeatherSurfaceState>(() =>
    getCurrentWeatherSurfaceState()
  );

  useEffect(() => subscribeWeatherSurface(setWeatherState), []);

  useEffect(() => {
    if (!ready) return undefined;
    return scheduleIdleTask(() => {
      setAfterPaint(true);
    }, 1200);
  }, [ready]);

  const reducedMotion =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const shouldLoadThree =
    ready &&
    afterPaint &&
    !reducedMotion &&
    weatherSurfaceUsesWebGlOverlay(weatherState);

  if (!shouldLoadThree) return null;

  return (
    <SilentWeatherGlassBoundary>
      <Suspense fallback={null}>
        <LazyWeatherGlassThreeOverlay />
      </Suspense>
    </SilentWeatherGlassBoundary>
  );
}
