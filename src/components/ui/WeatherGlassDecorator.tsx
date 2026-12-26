import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import {
  buildGlassMaskSvgUrl,
  collectPaneMaskRects,
  selectWeatherParticleLayout,
} from '../../utils/weatherParticleLayout.ts';
import {
  getCurrentWeatherSurfaceState,
  resolveWeatherGlassSurface,
  subscribeWeatherSurface,
  type WeatherSurfaceState,
} from '../../utils/weatherSurfaceTheme.ts';

export interface WeatherGlassDecoratorProps {
  /** Compact variant for smaller pills/FABs (shorter particle zone) */
  compact?: boolean;
  /** Disable top particle strip while preserving inside-glass weather effects */
  hideParticles?: boolean;
}

/**
 * Lightweight atmospheric weather overlay mounted inside Tier 1 floating glass docks.
 * - Rain / Sunshower / Drizzle / Thunderstorm animate strictly INSIDE the clipped glass pane (windowpane streaks + rolling droplets).
 * - Snow / Sleet flakes / Coldwave / Dust / Wind / Night stars animate in the above-bar strip.
 * - Top edges stay clean with zero overhanging rim caps across all weather states.
 */
const WeatherGlassDecorator = memo(function WeatherGlassDecorator({
  compact = false,
  hideParticles = false,
}: WeatherGlassDecoratorProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<WeatherSurfaceState>(() =>
    getCurrentWeatherSurfaceState()
  );
  const [tabHidden, setTabHidden] = useState<boolean>(
    () => typeof document !== 'undefined' && document.hidden
  );
  const [maskUrl, setMaskUrl] = useState<string | undefined>(undefined);

  useEffect(() => subscribeWeatherSurface(setState), []);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVis = () => setTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const glassState = resolveWeatherGlassSurface(state);
  const { aboveSeeds, inGlassRainSeeds, windowDrops } = selectWeatherParticleLayout(
    glassState,
    compact,
    hideParticles
  );
  const shouldMeasureMask = !glassState.disabled && inGlassRainSeeds.length > 0;

  useLayoutEffect(() => {
    const host = rootRef.current?.parentElement;
    if (!shouldMeasureMask || !host || typeof window === 'undefined') {
      setMaskUrl((prev) => (prev === undefined ? prev : undefined));
      return undefined;
    }

    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const hostRect = host.getBoundingClientRect();
      const rects = collectPaneMaskRects(host);
      const next = buildGlassMaskSvgUrl(hostRect.width, hostRect.height, rects);
      setMaskUrl((prev) => (prev === next ? prev : next));
    };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(host);
    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver((records) => {
            const own = rootRef.current;
            const relevant = records.some(
              (rec) => !own || (rec.target !== own && !own.contains(rec.target))
            );
            if (relevant) measure();
          })
        : null;
    mo?.observe(host, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'data-active', 'aria-current'],
    });
    window.addEventListener('resize', measure, { passive: true });
    document.fonts?.ready?.then(measure).catch(() => {});

    return () => {
      cancelled = true;
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [shouldMeasureMask]);

  if (glassState.disabled) return null;

  const isSunshower = glassState.surface === 'sunshower';
  const hasDustCompound =
    glassState.dustOverlay !== 'none' && glassState.surface !== 'yellow_dust';
  const aboveCount = aboveSeeds.length;
  const inGlassRainCount = inGlassRainSeeds.length;

  const rainToneClass = isSunshower
    ? ' wg-ig-tone--sun'
    : hasDustCompound
      ? ' wg-ig-tone--dust'
      : '';
  const clipMaskStyle: CSSProperties | undefined = maskUrl
    ? {
        WebkitMaskImage: maskUrl,
        maskImage: maskUrl,
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskSize: '100% 100%',
        maskSize: '100% 100%',
      }
    : undefined;

  return (
    <div
      ref={rootRef}
      className={`wg-decorator${compact ? ' wg-decorator--compact' : ''}${tabHidden ? ' is-paused' : ''}`}
      data-wg-surface={glassState.surface}
      aria-hidden="true"
    >
      {/* 1) Inside-Glass Clipped Zone: Corner Veil + In-Glass Rain Streaks & Rolling Droplets + Accents */}
      <div className="wg-veil-clip" style={clipMaskStyle}>
        <div className="wg-veil-texture" data-veil={glassState.veil} />
        {hasDustCompound && <div className="wg-dust-compound" />}

        {inGlassRainCount > 0 && (
          <div className="wg-in-glass-rain" data-wg-in-glass-rain="true">
            {inGlassRainSeeds.map((seed, idx) => {
              const rainDur =
                glassState.particles === 'drizzle-mist'
                  ? 1.55 + (idx % 4) * 0.18
                  : glassState.severity === 'heavy'
                    ? 0.72 + (idx % 4) * 0.1
                    : 1.05 + (idx % 4) * 0.14;
              return (
                <span
                  key={`igr-${idx}`}
                  className={`wg-ig-streak${rainToneClass}`}
                  style={
                    {
                      '--p-x': `${seed.x}%`,
                      '--p-w': `${glassState.particles === 'drizzle-mist' ? 0.95 : seed.w}px`,
                      '--p-h': `${glassState.particles === 'drizzle-mist' ? 14 : 20 + (idx % 3) * 6}px`,
                      '--p-dur': `${rainDur.toFixed(2)}s`,
                      '--p-delay': `${(seed.delay * 0.34).toFixed(2)}s`,
                      '--p-alpha': (seed.alpha * 0.82).toFixed(2),
                    } as CSSProperties
                  }
                />
              );
            })}
            {windowDrops.map((drop, idx) => (
              <span
                key={`igd-${idx}`}
                className={`wg-ig-drop${rainToneClass}`}
                style={
                  {
                    '--p-x': `${drop.x}%`,
                    '--p-dur': `${(glassState.severity === 'heavy' ? drop.dur * 0.78 : drop.dur).toFixed(2)}s`,
                    '--p-delay': `${drop.delay}s`,
                    '--drop-scale': drop.scale,
                  } as CSSProperties
                }
              />
            ))}
          </div>
        )}

        {glassState.accent !== 'none' && (
          <div className="wg-accent-layer" data-accent={glassState.accent} />
        )}
      </div>

      {/* 2) Above-Bar Atmospheric Strip (Snow, Sleet Flakes, Coldwave Diamonds, Dust, Wind, Night Stars) */}
      {aboveCount > 0 && (
        <div className="wg-particle-strip">
          {aboveSeeds.map((seed, idx) => {
            if (glassState.particles === 'snowflakes' || glassState.particles === 'sleet-mix') {
              return (
                <span
                  key={idx}
                  className="wg-p-snow"
                  style={
                    {
                      '--p-x': `${seed.x}%`,
                      '--p-size': `${glassState.particles === 'sleet-mix' ? seed.size * 0.85 : seed.size}px`,
                      '--p-dur': `${glassState.particles === 'sleet-mix' ? 2.5 + (idx % 3) * 0.4 : seed.dur}s`,
                      '--p-delay': `${seed.delay}s`,
                      '--p-alpha': seed.alpha,
                      '--p-sway': `${seed.sway}px`,
                    } as CSSProperties
                  }
                />
              );
            }
            if (glassState.particles === 'ice-diamonds') {
              return (
                <span
                  key={idx}
                  className="wg-p-diamond"
                  style={
                    {
                      '--p-x': `${seed.x}%`,
                      '--p-dur': `${1.8 + (idx % 4) * 0.35}s`,
                      '--p-delay': `${(seed.delay * 0.5).toFixed(2)}s`,
                      '--p-alpha': seed.alpha,
                    } as CSSProperties
                  }
                />
              );
            }
            if (glassState.particles === 'sand-motes') {
              return (
                <span
                  key={idx}
                  className="wg-p-sand"
                  style={
                    {
                      '--p-y': `${seed.y}%`,
                      '--p-size': `${seed.size * 0.82}px`,
                      '--p-dur': `${4.2 + (idx % 5) * 0.75}s`,
                      '--p-delay': `${(seed.delay * 1.1).toFixed(2)}s`,
                      '--p-alpha': seed.alpha * 0.85,
                    } as CSSProperties
                  }
                />
              );
            }
            if (glassState.particles === 'wind-ribbons') {
              return (
                <span
                  key={idx}
                  className="wg-p-wind"
                  style={
                    {
                      '--p-y': `${18 + idx * 10}%`,
                      '--p-w': `${36 + (idx % 3) * 16}px`,
                      '--p-dur': `${1.9 + (idx % 3) * 0.45}s`,
                      '--p-delay': `${(seed.delay * 0.6).toFixed(2)}s`,
                      '--p-alpha': seed.alpha * 0.78,
                    } as CSSProperties
                  }
                />
              );
            }
            if (glassState.particles === 'night-stars') {
              return (
                <span
                  key={idx}
                  className="wg-p-star"
                  style={
                    {
                      '--p-x': `${10 + idx * 11}%`,
                      '--p-y': `${seed.y * 0.85}%`,
                      '--p-size': `${1.8 + (idx % 3) * 0.7}px`,
                      '--p-dur': `${3.2 + (idx % 4) * 0.8}s`,
                      '--p-delay': `${seed.delay}s`,
                    } as CSSProperties
                  }
                />
              );
            }
            return null;
          })}
        </div>
      )}
    </div>
  );
});

export default WeatherGlassDecorator;
