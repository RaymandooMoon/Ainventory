import { memo, useEffect, useId, useState, type CSSProperties } from 'react';
import { selectWeatherParticleLayout } from '../../utils/weatherParticleLayout.ts';
import {
  getCurrentWeatherSurfaceState,
  subscribeWeatherSurface,
  type WeatherRimPrimitive,
  type WeatherSurfaceState,
} from '../../utils/weatherSurfaceTheme.ts';

export interface WeatherGlassDecoratorProps {
  /** Compact variant for smaller pills/FABs (shorter particle zone, slimmer rim) */
  compact?: boolean;
  /** Disable top particle strip while preserving sculpted top rim & corner veil */
  hideParticles?: boolean;
}

function renderTopRimSvg(
  rim: WeatherRimPrimitive,
  isSunshower: boolean,
  hasDustCompound: boolean,
  snowGradId: string
) {
  if (rim === 'snow-drift' || rim === 'sleet-mix') {
    const isSleet = rim === 'sleet-mix';
    return (
      <svg
        className="wg-rim-svg wg-rim-svg--snow"
        viewBox="0 0 360 22"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={snowGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="46%" stopColor="#f1f8ff" stopOpacity="0.98" />
            <stop offset="82%" stopColor="#cde4fa" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#9ec5ea" stopOpacity="0.78" />
          </linearGradient>
        </defs>
        {/* Soft icy contact underside shadow along the top glass bezel */}
        <path
          d="M4,15 C32,12 68,14 108,13 C152,12 196,15 244,13 C288,12 326,14 356,15 C342,18 308,17 262,18 C210,19 156,17 104,18 C58,19 24,17 4,15 Z"
          fill="#93c5fd"
          fillOpacity={isSleet ? '0.28' : '0.34'}
        />
        {/* Sculpted plush Antigravity snow pillows overhanging top rim */}
        <path
          d={
            isSleet
              ? 'M4,14 C18,7 44,6 70,9 C96,12 122,6 154,8 C186,10 212,12 242,7 C272,5 300,9 328,8 C344,8 352,11 356,14 C344,16 322,13 296,15 C268,17 242,13 212,16 C180,17 148,13 116,15 C84,17 52,13 22,15 Z'
              : 'M2,15 C14,4 38,1.5 66,4 C92,6.5 114,1.5 148,3 C184,4.5 206,7.5 238,2.5 C270,0.5 298,4.5 326,3 C344,2.5 354,7 358,15 C346,18 332,14 316,17 C298,19 282,14 260,16.5 C236,19 214,13.5 186,16.5 C156,19 132,14 104,17 C76,19 48,14 24,16.5 C12,17.5 6,16 2,15 Z'
          }
          fill={`url(#${snowGradId})`}
        />
        {/* Crisp snowy sunlit ridge highlight */}
        <path
          d="M12,7 C46,3 92,4.5 144,3.5 C196,3.5 248,4.5 298,3.5 C322,3.5 338,5 348,8.5"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.96"
        />
        {/* Delicate frozen icicle scallops hanging beneath heavy snow cap */}
        {!isSleet && (
          <path
            d="M42,15.5 L44.5,20 L47,15.5 M118,16 L120.5,21 L123,16 M224,16 L226,20.5 L228.5,16 M304,16 L306.5,20.5 L309,16"
            fill="#e0f2fe"
            fillOpacity="0.88"
          />
        )}
      </svg>
    );
  }

  if (rim === 'ice-glaze' || rim === 'frost-rime') {
    return (
      <svg
        className="wg-rim-svg wg-rim-svg--snow"
        viewBox="0 0 360 22"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={snowGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
            <stop offset="55%" stopColor="#dbeeff" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.72" />
          </linearGradient>
        </defs>
        <path
          d="M4,12 L24,5 L48,10 L76,3.5 L110,9 L146,4 L182,10 L218,3.5 L254,9 L292,4.5 L326,9 L356,12 L344,14 L322,19 L316,13.5 L268,14 L252,20.5 L245,13.5 L192,14 L176,19.5 L169,13.5 L116,14 L100,20.5 L93,13.5 L42,14 L30,18.5 L24,13.5 Z"
          fill={`url(#${snowGradId})`}
        />
        <path
          d="M8,10 L48,8.5 L110,7.5 L182,8.5 L254,7.5 L326,8.5 L352,10.5"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.25"
          opacity="0.96"
        />
      </svg>
    );
  }

  if (rim === 'fracture-rim') {
    return (
      <svg
        className="wg-rim-svg wg-rim-svg--fracture"
        viewBox="0 0 360 18"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M6,9 L28,11 L42,7 L58,13 M302,12 L318,7 L334,11 L354,8 M142,8 L156,12 L170,9"
          fill="none"
          stroke="#e2e8f0"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.82"
        />
        <path
          d="M28,11 L34,16 M318,7 L314,15"
          fill="none"
          stroke="#ffffff"
          strokeWidth="0.9"
          opacity="0.72"
        />
      </svg>
    );
  }

  if (rim === 'rain-meniscus' || rim === 'dew-beads') {
    const meniscusColor = isSunshower
      ? '#fde68a'
      : hasDustCompound
        ? '#b5a67c'
        : '#e0f2fe';
    return (
      <svg
        className="wg-rim-svg wg-rim-svg--rain"
        viewBox="0 0 360 16"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M10,8 C72,6 138,6.5 180,6.5 C222,6.5 288,6 350,8"
          fill="none"
          stroke={meniscusColor}
          strokeWidth={rim === 'dew-beads' ? '1.3' : '2.1'}
          strokeLinecap="round"
          opacity="0.86"
        />
        {/* 3D refractive water beads resting along the top glass ridge */}
        {[26, 74, 134, 198, 266, 324].map((cx, idx) => {
          const rx = rim === 'dew-beads' ? 3.2 : idx % 2 === 0 ? 5.6 : 4.2;
          const ry = rim === 'dew-beads' ? 2.1 : idx % 2 === 0 ? 3.2 : 2.5;
          return (
            <g key={cx}>
              <ellipse
                cx={cx}
                cy={7.2}
                rx={rx}
                ry={ry}
                fill={meniscusColor}
                fillOpacity="0.46"
                stroke="#ffffff"
                strokeOpacity="0.72"
                strokeWidth="0.7"
              />
              <ellipse
                cx={cx - rx * 0.28}
                cy={6.1}
                rx={rx * 0.34}
                ry={ry * 0.28}
                fill="#ffffff"
                fillOpacity="0.95"
              />
            </g>
          );
        })}
      </svg>
    );
  }

  if (rim === 'sand-dust') {
    return (
      <svg
        className="wg-rim-svg wg-rim-svg--dust"
        viewBox="0 0 360 16"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M8,10 C42,6 86,7.5 132,6.5 C178,5.5 224,7.5 272,6 C308,5.5 336,7.5 352,10 C318,11 268,10.5 218,11 C164,11.5 108,10.5 56,11 Z"
          fill="#9e916d"
          fillOpacity="0.78"
        />
        <path
          d="M16,8.5 C94,6.5 184,7 274,6.5 C312,6.5 334,7.5 346,9"
          fill="none"
          stroke="#c8bd9a"
          strokeWidth="0.9"
          opacity="0.82"
        />
      </svg>
    );
  }

  if (rim === 'golden-horizon') {
    return (
      <svg
        className="wg-rim-svg"
        viewBox="0 0 360 16"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={snowGradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#ff6b4a" stopOpacity="0.92" />
            <stop offset="48%" stopColor="#ffb347" stopOpacity="0.98" />
            <stop offset="100%" stopColor="#ffe89e" stopOpacity="0.94" />
          </linearGradient>
        </defs>
        <path
          d="M10,8 C100,6 260,6 350,8"
          fill="none"
          stroke={`url(#${snowGradId})`}
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (rim === 'specular-prism' || rim === 'moonlight-silver') {
    return (
      <svg
        className="wg-rim-svg"
        viewBox="0 0 360 16"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M18,8 C110,7 250,7 342,8"
          fill="none"
          stroke={rim === 'moonlight-silver' ? '#e2e8f0' : '#ffffff'}
          strokeWidth="1.35"
          strokeLinecap="round"
          opacity="0.68"
        />
      </svg>
    );
  }

  return null;
}

/**
 * Lightweight atmospheric weather overlay mounted inside Tier 1 floating glass docks.
 * - Rain / Sunshower / Drizzle / Thunderstorm animate INSIDE the clipped glass pane (windowpane streaks + rolling droplets).
 * - Snow / Sleet flakes / Coldwave / Dust / Wind / Night stars animate in the above-bar strip.
 */
const WeatherGlassDecorator = memo(function WeatherGlassDecorator({
  compact = false,
  hideParticles = false,
}: WeatherGlassDecoratorProps) {
  const snowGradId = useId();
  const [state, setState] = useState<WeatherSurfaceState>(() =>
    getCurrentWeatherSurfaceState()
  );
  const [tabHidden, setTabHidden] = useState<boolean>(
    () => typeof document !== 'undefined' && document.hidden
  );

  useEffect(() => subscribeWeatherSurface(setState), []);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVis = () => setTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  if (state.disabled) return null;

  const isSunshower = state.surface === 'sunshower';
  const hasDustCompound =
    state.dustOverlay !== 'none' && state.surface !== 'yellow_dust';
  const { aboveSeeds, inGlassRainSeeds, windowDrops } = selectWeatherParticleLayout(
    state,
    compact,
    hideParticles
  );
  const aboveCount = aboveSeeds.length;
  const inGlassRainCount = inGlassRainSeeds.length;

  const rainToneClass = isSunshower
    ? ' wg-ig-tone--sun'
    : hasDustCompound
      ? ' wg-ig-tone--dust'
      : '';

  return (
    <div
      className={`wg-decorator${compact ? ' wg-decorator--compact' : ''}${tabHidden ? ' is-paused' : ''}`}
      data-wg-surface={state.surface}
      aria-hidden="true"
    >
      {/* 1) Inside-Glass Clipped Zone: Corner Veil + In-Glass Rain Streaks & Rolling Droplets + Accents */}
      <div className="wg-veil-clip">
        <div className="wg-veil-texture" data-veil={state.veil} />
        {hasDustCompound && <div className="wg-dust-compound" />}

        {inGlassRainCount > 0 && (
          <div className="wg-in-glass-rain" data-wg-in-glass-rain="true">
            {inGlassRainSeeds.map((seed, idx) => {
              const rainDur =
                state.particles === 'drizzle-mist'
                  ? 1.55 + (idx % 4) * 0.18
                  : state.severity === 'heavy'
                    ? 0.72 + (idx % 4) * 0.1
                    : 1.05 + (idx % 4) * 0.14;
              return (
                <span
                  key={`igr-${idx}`}
                  className={`wg-ig-streak${rainToneClass}`}
                  style={
                    {
                      '--p-x': `${seed.x}%`,
                      '--p-w': `${state.particles === 'drizzle-mist' ? 0.95 : seed.w}px`,
                      '--p-h': `${state.particles === 'drizzle-mist' ? 14 : 20 + (idx % 3) * 6}px`,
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
                    '--p-dur': `${(state.severity === 'heavy' ? drop.dur * 0.78 : drop.dur).toFixed(2)}s`,
                    '--p-delay': `${drop.delay}s`,
                    '--drop-scale': drop.scale,
                  } as CSSProperties
                }
              />
            ))}
          </div>
        )}

        {state.accent !== 'none' && (
          <div className="wg-accent-layer" data-accent={state.accent} />
        )}
      </div>

      {/* 2) Sculpted Top Physical Rim Cap */}
      <div className="wg-rim-cap">
        {renderTopRimSvg(state.rim, isSunshower, hasDustCompound, snowGradId)}
      </div>

      {/* 3) Above-Bar Atmospheric Strip (Snow, Sleet Flakes, Coldwave Diamonds, Dust, Wind, Night Stars) */}
      {aboveCount > 0 && (
        <div className="wg-particle-strip">
          {aboveSeeds.map((seed, idx) => {
            if (state.particles === 'snowflakes' || state.particles === 'sleet-mix') {
              return (
                <span
                  key={idx}
                  className="wg-p-snow"
                  style={
                    {
                      '--p-x': `${seed.x}%`,
                      '--p-size': `${state.particles === 'sleet-mix' ? seed.size * 0.85 : seed.size}px`,
                      '--p-dur': `${state.particles === 'sleet-mix' ? 2.5 + (idx % 3) * 0.4 : seed.dur}s`,
                      '--p-delay': `${seed.delay}s`,
                      '--p-alpha': seed.alpha,
                      '--p-sway': `${seed.sway}px`,
                    } as CSSProperties
                  }
                />
              );
            }
            if (state.particles === 'ice-diamonds') {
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
            if (state.particles === 'sand-motes') {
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
            if (state.particles === 'wind-ribbons') {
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
            if (state.particles === 'night-stars') {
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
