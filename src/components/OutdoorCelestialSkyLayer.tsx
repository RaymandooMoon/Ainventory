import { memo, useId, useMemo, type CSSProperties } from 'react';
import {
  OUTDOOR_ZENITH_STARS,
  type OutdoorCelestialFrame,
} from '../utils/outdoorCelestialSky.ts';

export interface OutdoorCelestialSkyLayerProps {
  readonly frame: OutdoorCelestialFrame;
  readonly isDark: boolean;
  readonly variant?: 'photo-locked' | 'place-overlay';
}

/**
 * Pure GPU-composited HTML/CSS/SVG Celestial Sky Layer for outdoor architectural stages.
 * Renders real-time Sunset / Sunrise atmospheric sky-dome grading, horizon scatter bloom,
 * angled golden sunbeams, rising/setting Sun corona, astronomically phased SVG Moon,
 * and twinkling upper-sky starfield. Strictly ZERO `<canvas>` elements & `pointer-events: none`.
 */
const OutdoorCelestialSkyLayer = memo(function OutdoorCelestialSkyLayer({
  frame,
  isDark,
  variant = 'photo-locked',
}: OutdoorCelestialSkyLayerProps) {
  const uid = useId().replace(/:/g, '');
  const moonGradId = `atelier-moon-grad-${uid}`;
  const moonBlurId = `atelier-moon-blur-${uid}`;
  const moonMaskId = `atelier-moon-mask-${uid}`;

  const cssVars = useMemo<CSSProperties>(
    () =>
      ({
        ['--celestial-x' as string]: `${frame.xPct.toFixed(2)}%`,
        ['--celestial-y' as string]: `${frame.yPct.toFixed(2)}%`,
        ['--celestial-horizon-y' as string]: `${frame.horizonYPct.toFixed(1)}%`,
        ['--celestial-sky-bottom' as string]: `${frame.skyBandBottomPct.toFixed(1)}%`,
        ['--celestial-body-vis' as string]: frame.bodyVisibility.toFixed(3),
        ['--celestial-star-opacity' as string]: frame.starOpacity.toFixed(3),
        ['--celestial-sunset-k' as string]: frame.sunsetIntensity.toFixed(3),
        ['--celestial-sunrise-k' as string]: frame.sunriseIntensity.toFixed(3),
        ['--celestial-night-k' as string]: frame.nightIntensity.toFixed(3),
        ['--celestial-day-k' as string]: frame.daySunIntensity.toFixed(3),
        ['--celestial-beam-angle' as string]: `${frame.sunbeamAngleDeg.toFixed(1)}deg`,
      }) as CSSProperties,
    [frame]
  );

  const visibleStars = useMemo(() => {
    if (frame.phase !== 'night' || frame.starOpacity <= 0.04) return [];
    const maxStarY = Math.max(16, frame.horizonYPct - 5);
    return OUTDOOR_ZENITH_STARS.filter((star) => {
      if (star.y > maxStarY) return false;
      // Keep stars outside the immediate lunar glare core for realistic dark-sky contrast
      const dx = star.x - frame.xPct;
      const dy = star.y - frame.yPct;
      return Math.hypot(dx, dy) > 8.5;
    });
  }, [frame.phase, frame.starOpacity, frame.horizonYPct, frame.xPct, frame.yPct]);

  const showSunbeams =
    !frame.isCyberNeon &&
    (frame.phase === 'sunset' || frame.phase === 'sunrise') &&
    frame.bodyVisibility > 0.25;

  return (
    <div
      className={[
        'atelier-outdoor-celestial-sky',
        `is-phase-${frame.phase}`,
        `is-body-${frame.body}`,
        `is-variant-${variant}`,
        frame.isCyberNeon ? 'is-cyber-neon' : '',
        isDark ? 'is-dark' : 'is-light',
      ]
        .filter(Boolean)
        .join(' ')}
      data-outdoor-celestial-sky="true"
      data-celestial-phase={frame.phase}
      data-celestial-body={frame.body}
      data-celestial-x={frame.xPct.toFixed(1)}
      data-celestial-y={frame.yPct.toFixed(1)}
      data-celestial-visibility={frame.bodyVisibility.toFixed(2)}
      data-celestial-stars={frame.starOpacity.toFixed(2)}
      style={cssVars}
      aria-hidden="true"
    >
      {/* 1. Sky-Dome Atmospheric Color Transformation (Zenith -> Mid-Sky -> Horizon) */}
      <div className="atelier-celestial-sky-grade" />

      {/* 2. Horizon Mie Forward-Scattering Glow Band (Screen Blend) */}
      <div className="atelier-celestial-horizon-bloom" />

      {/* 3. Upper-Sky Pinpoint Starfield (Clear/Partly-Clear Nights Only) */}
      {visibleStars.length > 0 && (
        <svg
          className="atelier-celestial-stars-svg"
          viewBox="0 0 100 50"
          preserveAspectRatio="xMidYMid slice"
          data-celestial-starfield="true"
          aria-hidden="true"
        >
          {visibleStars.map((star) => (
            <circle
              key={star.id}
              cx={star.x}
              cy={star.y}
              r={star.r * 0.16}
              fill="#f8fbff"
              className={`atelier-celestial-star is-twinkle-${star.group}`}
              style={{ opacity: star.opacity }}
            />
          ))}
        </svg>
      )}

      {/* 4. Subtle Angled Volumetric Sunbeams during Sunrise / Sunset */}
      {showSunbeams && <div className="atelier-celestial-sunbeams" />}

      {/* 5. Celestial Orb: Setting/Rising Sun OR Astronomically Phased Moon */}
      {frame.body !== 'none' && frame.bodyVisibility > 0.04 && (
        <div
          className={`atelier-celestial-orb is-${frame.body} is-orb-${frame.phase}`}
          data-celestial-orb={frame.body}
        >
          {frame.body === 'sun' ? (
            <>
              <span className="atelier-sun-corona-outer" />
              <span className="atelier-sun-corona-inner" />
              <span className="atelier-sun-disc" />
              {(frame.phase === 'sunset' || frame.phase === 'sunrise') && (
                <span className="atelier-sun-horizon-streak" />
              )}
            </>
          ) : (
            <>
              <span className="atelier-moon-halo-outer" />
              <span className="atelier-moon-halo-inner" />
              <svg
                className="atelier-moon-svg"
                viewBox="0 0 64 64"
                data-moon-illumination={frame.moonPhase.illumination.toFixed(2)}
                aria-hidden="true"
              >
                <defs>
                  <radialGradient id={moonGradId} cx="38%" cy="34%" r="64%">
                    <stop offset="0%" stopColor="#fffef8" />
                    <stop offset="56%" stopColor="#edf2fa" />
                    <stop offset="100%" stopColor="#cad6e8" />
                  </radialGradient>
                  <filter id={moonBlurId} x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="0.85" />
                  </filter>
                  <mask id={moonMaskId}>
                    <rect x="0" y="0" width="64" height="64" fill="#000000" />
                    <path
                      d={frame.moonPhase.litMaskPath}
                      fill="#ffffff"
                      filter={`url(#${moonBlurId})`}
                    />
                  </mask>
                </defs>
                {/* Faint earthshine on shadowed lunar hemisphere */}
                <circle cx="32" cy="32" r="24" fill="rgba(148, 168, 204, 0.14)" />
                {/* Phased illuminated lunar sphere with subtle maria texture */}
                <g mask={`url(#${moonMaskId})`}>
                  <circle cx="32" cy="32" r="24" fill={`url(#${moonGradId})`} />
                  <circle cx="24" cy="24" r="6.2" fill="rgba(124, 138, 166, 0.22)" />
                  <circle cx="37" cy="28" r="7.4" fill="rgba(118, 132, 160, 0.18)" />
                  <circle cx="29" cy="39" r="5.3" fill="rgba(126, 140, 168, 0.16)" />
                  <circle cx="42" cy="38" r="3.9" fill="rgba(116, 130, 158, 0.14)" />
                </g>
              </svg>
            </>
          )}
        </div>
      )}

      {/* 6. Soft Reflected Sky Light on Outdoor Plaza Pavement */}
      <div className="atelier-celestial-ground-bounce" />
    </div>
  );
});

export default OutdoorCelestialSkyLayer;
