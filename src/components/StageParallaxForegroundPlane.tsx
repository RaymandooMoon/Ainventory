/**
 * src/components/StageParallaxForegroundPlane.tsx
 * ---------------------------------------------------------------------------
 * Patch M1 — S / S+ Foreground Framing Plane (`z-index: 24`, `pointer-events: none`).
 * Renders strictly ABOVE the RGBA avatar (`z-index: 20..21`) and BELOW HUD
 * controls (`z-index: 42+`), only after FittingAtelierBackdrop confirms L0+L1
 * are active (preventing any double-pillar ghosting). Mirrors FittingAtelierBackdrop's
 * exact TOD/dark/neon/outdoor filter classes, CSS vars, and masked atmospheric tint.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  getStageParallaxPlane,
  getStageParallaxSpec,
} from '../utils/stageParallaxCatalog.ts';
import {
  computeCoverPhotoFrame,
  computeHeightAwareStageFraming,
} from '../utils/stageFramingEngine.ts';
import { buildOutdoorPhotoFilterCss } from '../utils/outdoorCelestialSky.ts';
import type { TimeOfDayPhase } from '../utils/tomorrowPromptPolicy.ts';
import { withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { isSaveDataEnabled } from '../hooks/useStageParallaxRig.ts';

export interface StageParallaxForegroundPlaneProps {
  readonly backgroundId: string;
  readonly heightCm?: number;
  readonly isOutdoor?: boolean;
  readonly isNeonScene?: boolean;
  readonly theme?: 'light' | 'dark';
  readonly timeOfDay?: TimeOfDayPhase;
  readonly active?: boolean;
  readonly backdropBrightness?: number;
  readonly backdropSaturate?: number;
  readonly backdropTintRgba?: string;
}

const StageParallaxForegroundPlane = memo(function StageParallaxForegroundPlane({
  backgroundId,
  heightCm = 172,
  isOutdoor = false,
  isNeonScene = false,
  theme = 'light',
  timeOfDay = 'day',
  active = true,
  backdropBrightness = 1,
  backdropSaturate = 1,
  backdropTintRgba = 'rgba(255, 244, 224, 0)',
}: StageParallaxForegroundPlaneProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const spec = useMemo(() => getStageParallaxSpec(backgroundId), [backgroundId]);
  const fgPlane = useMemo(() => getStageParallaxPlane(spec, 'foreground'), [spec]);
  const fgUrl = fgPlane ? withPublicBaseUrl(fgPlane.src) : null;
  const shouldRender = Boolean(active && fgUrl && !isSaveDataEnabled() && failedSrc !== fgUrl);
  const isDark = theme === 'dark';
  const resolvedTod: TimeOfDayPhase =
    timeOfDay === 'sunrise' || timeOfDay === 'sunset' || timeOfDay === 'night'
      ? timeOfDay
      : 'day';

  useEffect(() => {
    setLoadedSrc(null);
    setFailedSrc(null);
  }, [backgroundId]);

  const syncSize = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const w = el.clientWidth || rect.width;
    const h = el.clientHeight || rect.height;
    if (w <= 0 || h <= 0) return;
    setStageSize((prev) =>
      Math.abs(prev.width - w) < 0.5 && Math.abs(prev.height - h) < 0.5
        ? prev
        : { width: w, height: h }
    );
  }, []);

  useLayoutEffect(() => {
    if (!shouldRender) return undefined;
    const el = rootRef.current;
    if (!el) return undefined;
    syncSize();
    const rafId = window.requestAnimationFrame(syncSize);
    window.addEventListener('resize', syncSize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncSize);
      ro.observe(el);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncSize);
      ro?.disconnect();
    };
  }, [shouldRender, syncSize]);

  const coverFrame = useMemo(
    () => computeCoverPhotoFrame(stageSize.width, stageSize.height, 896 / 1200),
    [stageSize.width, stageSize.height]
  );

  const stageFraming = useMemo(
    () =>
      computeHeightAwareStageFraming({
        heightCm,
        stageWidth: stageSize.width,
        stageHeight: stageSize.height,
        isOutdoor,
      }),
    [heightCm, stageSize.width, stageSize.height, isOutdoor]
  );

  const safeBright = Number.isFinite(backdropBrightness) ? backdropBrightness : 1;
  const safeSat = Number.isFinite(backdropSaturate) ? backdropSaturate : 1;
  const outdoorPhotoFilterCss = useMemo(() => {
    if (!isOutdoor) return '';
    return buildOutdoorPhotoFilterCss({
      phase: resolvedTod,
      baseBrightness: safeBright,
      isDark,
      isCyberNeon: isNeonScene,
      baseSaturate: safeSat,
    });
  }, [isOutdoor, resolvedTod, safeBright, isDark, isNeonScene, safeSat]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    el.style.setProperty('--stage-backdrop-brightness', safeBright.toFixed(3));
    el.style.setProperty('--stage-backdrop-saturate', safeSat.toFixed(3));
    el.style.setProperty('--stage-light-tint', backdropTintRgba);
    if (outdoorPhotoFilterCss) {
      el.style.setProperty('--stage-outdoor-photo-filter', outdoorPhotoFilterCss);
    } else {
      el.style.removeProperty('--stage-outdoor-photo-filter');
    }
  }, [safeBright, safeSat, backdropTintRgba, outdoorPhotoFilterCss]);

  if (!shouldRender || !fgUrl || !spec) return null;

  const hasCoverBox = coverFrame.width > 0 && coverFrame.height > 0;
  const isReady = loadedSrc === fgUrl;
  const stageClass = [
    'atelier-parallax-foreground-stage',
    'has-arch-backdrop',
    'has-dynamic-lighting',
    isDark ? 'is-dark' : 'is-light',
    isOutdoor ? 'is-outdoor-sky' : 'is-indoor-ivory',
    isNeonScene ? 'is-neon-scene' : '',
    `is-tod-${resolvedTod}`,
    isReady ? 'is-ready' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={rootRef}
      className={stageClass}
      data-stage-parallax-fg="true"
      data-stage-parallax-bg-id={spec.backgroundId}
      data-stage-parallax-tier={spec.tier}
      aria-hidden="true"
    >
      <div
        className="atelier-stage-camera-rig"
        style={{
          transformOrigin: stageFraming.backdropTransformOrigin,
          transform: `translate3d(0, ${stageFraming.backdropTranslateYPct.toFixed(2)}%, 0) scale(${stageFraming.backdropScale.toFixed(3)})`,
          transition: 'transform 0.36s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <div
          className="atelier-photo-cover-frame"
          style={
            hasCoverBox
              ? {
                  left: `${coverFrame.left}px`,
                  top: `${coverFrame.top}px`,
                  width: `${coverFrame.width}px`,
                  height: `${coverFrame.height}px`,
                }
              : undefined
          }
        >
          <div
            className={`atelier-parallax-plane atelier-parallax-plane--l2 ${isReady ? 'is-active' : ''}`}
          >
            <img
              key={fgUrl}
              src={fgUrl}
              alt=""
              draggable={false}
              loading="lazy"
              decoding="async"
              onLoad={() => setLoadedSrc(fgUrl)}
              onError={() => setFailedSrc(fgUrl)}
              className="atelier-parallax-plane-photo atelier-parallax-fg-photo"
            />
            {isReady && (
              <div
                className="atelier-parallax-fg-tint-mask"
                style={{
                  maskImage: `url(${fgUrl})`,
                  WebkitMaskImage: `url(${fgUrl})`,
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

export default StageParallaxForegroundPlane;
