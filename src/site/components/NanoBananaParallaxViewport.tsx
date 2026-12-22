import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Layers } from 'lucide-react';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import type { SiteLang, SiteVisualStyle } from '../siteContent.ts';
import {
  getLayerLabel,
  getLayerMeta,
  type ParallaxLayerSpec,
  type ParallaxScenePreset,
} from '../data/parallaxScenes.ts';

export type ParallaxViewMode = 'parallax' | 'exploded';

export interface NanoBananaParallaxViewportProps {
  readonly scene: ParallaxScenePreset;
  readonly lang: SiteLang;
  readonly visualStyle?: SiteVisualStyle;
  readonly variant?: 'hero' | 'feature' | 'compare' | 'privacy' | 'journey';
  readonly viewMode?: ParallaxViewMode;
  readonly defaultViewMode?: ParallaxViewMode;
  readonly onViewModeChange?: (mode: ParallaxViewMode) => void;
  readonly hideModeToggle?: boolean;
  readonly customZSub?: string;
  readonly customZDisplay?: string;
  readonly className?: string;
  readonly onStageClick?: () => void;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

export default function NanoBananaParallaxViewport({
  scene,
  lang,
  visualStyle = 'real',
  variant = 'feature',
  viewMode: controlledViewMode,
  defaultViewMode = 'parallax',
  onViewModeChange,
  hideModeToggle = false,
  customZSub,
  customZDisplay,
  className = '',
  onStageClick,
}: NanoBananaParallaxViewportProps) {
  const [internalMode, setInternalMode] = useState<ParallaxViewMode>(defaultViewMode);
  const viewMode = controlledViewMode ?? internalMode;
  const [focusedLayerId, setFocusedLayerId] = useState<string | null>(null);
  const [failedSrcs, setFailedSrcs] = useState<Readonly<Record<string, boolean>>>({});
  const reducedMotion = usePrefersReducedMotion();
  const focusedLayerRef = useRef(focusedLayerId);
  const repaintRestingRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    focusedLayerRef.current = focusedLayerId;
    repaintRestingRef.current?.();
  }, [focusedLayerId]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const planeRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const targetPtrRef = useRef({ x: 0, y: 0 });
  const currentPtrRef = useRef({ x: 0, y: 0 });
  const hoverActiveRef = useRef(false);

  const setMode = useCallback(
    (next: ParallaxViewMode) => {
      if (next === viewMode) return;
      triggerHaptic('selection');
      if (controlledViewMode === undefined) {
        setInternalMode(next);
      }
      if (next === 'parallax') {
        setFocusedLayerId(null);
      }
      onViewModeChange?.(next);
    },
    [controlledViewMode, onViewModeChange, viewMode]
  );

  // Smooth RAF pointer-tilt & ambient multi-plane parallax loop (GPU transform-only)
  useEffect(() => {
    const compact = window.matchMedia('(max-width: 859px)');
    let rafId = 0;
    const startTs = performance.now();

    const tick = (now: number) => {
      const elapsed = (now - startTs) * 0.001;
      const isExploded = viewMode === 'exploded';

      if (reducedMotion) {
        targetPtrRef.current.x = 0;
        targetPtrRef.current.y = 0;
      } else if (!hoverActiveRef.current) {
        // Gentle editorial breathing parallax when pointer is idle
        targetPtrRef.current.x = Math.sin(elapsed * 0.55) * 0.28;
        targetPtrRef.current.y = Math.cos(elapsed * 0.42) * 0.18;
      }

      const cur = currentPtrRef.current;
      const tgt = targetPtrRef.current;
      cur.x += (tgt.x - cur.x) * 0.085;
      cur.y += (tgt.y - cur.y) * 0.085;

      const isCompact = compact.matches;
      const stageEl = stageRef.current;
      if (stageEl) {
        if (isExploded) {
          const baseRx = isCompact ? 18 : 21;
          const baseRy = isCompact ? -18 : -25;
          const baseScale = isCompact ? 0.68 : 0.66;
          const liftY = isCompact ? -14 : -18;
          const rx = baseRx - cur.y * (reducedMotion ? 0 : 6);
          const ry = baseRy + cur.x * (reducedMotion ? 0 : 9);
          stageEl.style.transform = `translateY(${liftY}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${baseScale})`;
        } else {
          const tiltStrength = isCompact || reducedMotion ? 0 : 4.2;
          const rx = -cur.y * tiltStrength;
          const ry = cur.x * tiltStrength;
          stageEl.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(1)`;
        }
      }

      const zScale = isCompact ? 0.54 : 0.78;
      const travelX = isCompact ? 7 : 15;
      const travelY = isCompact ? 4.5 : 10;

      for (const layer of scene.layers) {
        const el = planeRefs.current[layer.id];
        if (!el) continue;

        const isFocused = focusedLayerRef.current === layer.id;
        const speed = layer.speedMultiplier;
        const dx = reducedMotion || isExploded ? 0 : cur.x * travelX * speed;
        const dy = reducedMotion || isExploded ? 0 : cur.y * travelY * speed;
        const baseZ = isExploded
          ? layer.zExploded * zScale
          : Math.max(2, (layer.z25D + 40) * 0.42);
        const focusBoost = isExploded && isFocused ? 18 : 0;
        // Slight scale compensation in 2.5D mode so edges never reveal gaps during parallax shift
        const planeScale = isExploded ? 1 : layer.role === 'backdrop' ? 1.07 : 1.045;

        el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, ${(baseZ + focusBoost).toFixed(1)}px) scale(${planeScale})`;
      }

      if (!reducedMotion) rafId = window.requestAnimationFrame(tick);
    };

    if (reducedMotion) {
      const repaint = () => tick(startTs);
      repaintRestingRef.current = repaint;
      repaint();
      compact.addEventListener('change', repaint);
      return () => {
        compact.removeEventListener('change', repaint);
        repaintRestingRef.current = null;
      };
    }
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [reducedMotion, scene.layers, viewMode]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reducedMotion || e.pointerType === 'touch') return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    hoverActiveRef.current = true;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    targetPtrRef.current.x = Math.max(-1, Math.min(1, nx));
    targetPtrRef.current.y = Math.max(-1, Math.min(1, ny));
  };

  const handlePointerLeave = () => {
    hoverActiveRef.current = false;
  };

  const markSrcFailed = (src?: string) => {
    if (!src) return;
    setFailedSrcs((prev) => (prev[src] ? prev : { ...prev, [src]: true }));
  };

  const isExploded = viewMode === 'exploded';
  const activeLayer: ParallaxLayerSpec | null =
    scene.layers.find((l) => l.id === focusedLayerId) ?? null;

  const zKicker = lang === 'ko' ? scene.zTypography.kickerKo : scene.zTypography.kickerEn;
  const zDisplay = customZDisplay ?? scene.zTypography.display;
  const zSub =
    customZSub ?? (lang === 'ko' ? scene.zTypography.subKo : scene.zTypography.subEn);

  const modeLabel25D = lang === 'ko' ? '2.5D' : '2.5D';
  const modeLabel3D = lang === 'ko' ? '3D 펼침' : '3D Layers';

  return (
    <div
      ref={containerRef}
      className={`nbp-viewport nbp-viewport--${variant} ${isExploded ? 'is-exploded' : ''} ${
        visualStyle === 'clay' ? 'is-clay-style' : ''
      } ${className}`}
      data-no-marble="true"
      data-nbp-scene={scene.id}
      data-nbp-mode={viewMode}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      aria-label={lang === 'ko' ? scene.titleKo : scene.titleEn}
    >
      {/* Top Minimal Architectural Mode Bar */}
      {!hideModeToggle && (
        <div className="nbp-top-chrome">
          <span className="nbp-scene-tag">
            <span className="nbp-scene-dot" aria-hidden="true" />
            <span>
              {isExploded
                ? lang === 'ko'
                  ? `${scene.layers.length}겹 펼침`
                  : `${scene.layers.length} Layers Open`
                : lang === 'ko'
                  ? `${scene.layers.length}겹 깊이`
                  : `${scene.layers.length}-Layer Depth`}
            </span>
          </span>

          <div
            className="nbp-mode-switch"
            role="group"
            aria-label={lang === 'ko' ? '시차 및 3D 분해 모드 전환' : 'Switch 2.5D and 3D Layer View'}
          >
            <button
              type="button"
              className={`nbp-mode-btn ${!isExploded ? 'is-active' : ''}`}
              aria-pressed={!isExploded}
              onClick={(e) => {
                e.stopPropagation();
                setMode('parallax');
              }}
            >
              <Layers size={11} aria-hidden="true" />
              <span>{modeLabel25D}</span>
            </button>
            <button
              type="button"
              className={`nbp-mode-btn ${isExploded ? 'is-active' : ''}`}
              aria-pressed={isExploded}
              onClick={(e) => {
                e.stopPropagation();
                setMode('exploded');
              }}
            >
              <Box size={11} aria-hidden="true" />
              <span>{modeLabel3D}</span>
            </button>
          </div>
        </div>
      )}

      {/* 3D Perspective Stage */}
      <div
        className="nbp-perspective-box"
        onClick={() => {
          if (!isExploded && onStageClick) onStageClick();
        }}
      >
        <div ref={stageRef} className="nbp-stage-3d">
          {/* Architectural Frustum Wireframe (Visible in 3D Exploded View) */}
          <div className="nbp-frustum-frame" aria-hidden="true" />

          {scene.layers.map((layer) => {
            const isDimmed =
              isExploded && focusedLayerId !== null && focusedLayerId !== layer.id;
            const isFocused = isExploded && focusedLayerId === layer.id;

            const primaryReady = Boolean(layer.src && !failedSrcs[layer.src]);
            const layerFallbackRaw =
              visualStyle === 'clay' && layer.clayFallbackSrc
                ? layer.clayFallbackSrc
                : layer.fallbackSrc;
            const sceneFallbackRaw =
              visualStyle === 'clay' && scene.clayFallbackSrc
                ? scene.clayFallbackSrc
                : scene.fallbackSrc;

            let resolvedSrc: string | undefined;
            let useContainFit = false;

            if (layer.role !== 'z-typography') {
              if (primaryReady) {
                resolvedSrc = layer.src;
              } else if (
                layerFallbackRaw &&
                !failedSrcs[layerFallbackRaw] &&
                (!layer.fallbackExplodedOnly || isExploded)
              ) {
                resolvedSrc = layerFallbackRaw;
                useContainFit = layer.fallbackFit === 'contain';
              } else if (
                layer.role === 'backdrop' &&
                sceneFallbackRaw &&
                !failedSrcs[sceneFallbackRaw]
              ) {
                resolvedSrc = sceneFallbackRaw;
              }
            }

            return (
              <div
                key={`${scene.id}-${layer.id}`}
                ref={(node) => {
                  planeRefs.current[layer.id] = node;
                }}
                className={`nbp-plane nbp-plane--${layer.role} ${
                  layer.discardedEffect ? 'is-discarded-layer' : ''
                } ${isFocused ? 'is-focused' : ''} ${isDimmed ? 'is-dimmed' : ''}`}
                data-layer-id={layer.id}
                onMouseEnter={() => {
                  if (isExploded) setFocusedLayerId(layer.id);
                }}
                onMouseLeave={() => {
                  if (isExploded) setFocusedLayerId(null);
                }}
                onClick={(e) => {
                  if (!isExploded) return;
                  e.stopPropagation();
                  triggerHaptic('selection');
                  setFocusedLayerId((prev) => (prev === layer.id ? null : layer.id));
                }}
              >
                {/* Raster Image Plane (Nano Banana 3 Decomposed WebP/RGBA with Verified Live Fallback) */}
                {resolvedSrc && (
                  <img
                    key={resolvedSrc}
                    src={resolvedSrc}
                    alt={getLayerLabel(layer, lang)}
                    className={`nbp-plane-img ${useContainFit ? 'nbp-plane-img--contain' : ''}`}
                    decoding="async"
                    draggable={false}
                    onError={() => markSrcFailed(resolvedSrc)}
                  />
                )}

                {/* Discarded Privacy Background Overlay (Architecture Privacy L0) */}
                {layer.discardedEffect && (
                  <div className="nbp-discard-veil" aria-hidden="true">
                    <span className="nbp-discard-stamp">
                      {lang === 'ko'
                        ? '배경 기기에서 바로 삭제 · 서버 전송 0%'
                        : 'Room deleted on-device · 0% uploaded'}
                    </span>
                  </div>
                )}

                {/* Z-Sandwiched Editorial Typography Layer (Between Background & Subject) */}
                {layer.role === 'z-typography' && (
                  <div
                    className={`nbp-z-type-wrap nbp-z-type-wrap--${scene.zTypography.align ?? 'top'}`}
                  >
                    <span className="nbp-z-kicker">{zKicker}</span>
                    <strong className="nbp-z-display">{zDisplay}</strong>
                    <span className="nbp-z-sub">{zSub}</span>
                  </div>
                )}

                {/* Architectural Hairline Callout Tag (3D Exploded View Only) */}
                <div className="nbp-plane-callout" aria-hidden={!isExploded}>
                  <span className="nbp-callout-line" />
                  <span className="nbp-callout-idx">{layer.indexLabel}</span>
                  <span className="nbp-callout-name">{getLayerLabel(layer, lang)}</span>
                  <span className="nbp-callout-speed">{layer.speedMultiplier.toFixed(2)}x</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Interactive Layer Inspector Rail (Visible in 3D Exploded View) */}
      {isExploded && (
        <div
          className="nbp-inspector-bar"
          role="toolbar"
          aria-label={lang === 'ko' ? '3D 레이어 선택 탐색' : 'Inspect 3D Layers'}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="nbp-inspector-rail">
            {scene.layers.map((layer) => {
              const isSelected = focusedLayerId === layer.id;
              return (
                <button
                  key={layer.id}
                  type="button"
                  className={`nbp-inspector-btn ${isSelected ? 'is-active' : ''} ${
                    layer.discardedEffect ? 'is-discard' : ''
                  }`}
                  aria-pressed={isSelected}
                  onMouseEnter={() => setFocusedLayerId(layer.id)}
                  onMouseLeave={() => setFocusedLayerId(null)}
                  onClick={() => {
                    triggerHaptic('selection');
                    setFocusedLayerId((prev) => (prev === layer.id ? null : layer.id));
                  }}
                >
                  <span className="nbp-inspector-idx">{layer.indexLabel}</span>
                  <span className="nbp-inspector-spd">{layer.speedMultiplier.toFixed(1)}x</span>
                </button>
              );
            })}
          </div>
          <div className="nbp-inspector-readout" aria-live="polite">
            {activeLayer ? (
              <>
                <strong className="nbp-readout-title">{getLayerLabel(activeLayer, lang)}</strong>
                <span className="nbp-readout-sep" aria-hidden="true">
                  ·
                </span>
                <span className="nbp-readout-meta">{getLayerMeta(activeLayer, lang)}</span>
              </>
            ) : (
              <span className="nbp-readout-hint">
                {lang === 'ko'
                  ? '층을 누르면 각 레이어를 따로 볼 수 있어요'
                  : 'Tap any layer to inspect it up close'}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
