import React from 'react';
import type { EffectiveWeatherMode } from '../services/weatherPromptBuilder.ts';
import { isRainLikeWeather } from '../utils/weatherSimulationEngine.ts';

export interface StageGroundDeckProps {
  effectiveWeather: EffectiveWeatherMode;
  scenarioKey?: string;
  theme?: 'light' | 'dark';
  modelImageUrl?: string | null;
  stageMode?: 'ai-vton' | 'flatlay';
  equippedCount?: number;
  mirrorX?: boolean;
  zoom?: number;
  idealBaseScale?: number;
  soleTransformOrigin?: string;
  soleStageTopPct?: number;
  renderedContentW?: number | null;
  renderedContentH?: number | null;
  pan?: { x: number; y: number } | null;
  compareActive?: boolean;
  compareSplitPct?: number;
  hasArchitecturalBackdrop?: boolean;
  isOutdoor?: boolean;
  /** When true, Three.js renders the unified GLSL silhouette + Contact AO shadow so static CSS AO is omitted */
  suppressContactShadow?: boolean;
}

/**
 * Perspective Studio Floor Deck & Real-Time Wet Mirror Reflection (`StageGroundDeck`)
 * - Positioned across the perspective floor zone (`top: 76% -> 100%`, `z-index: 10`, `pointer-events: none`),
 *   directly behind the RGBA cutout model (`z-20`).
 * - Contact AO & directional cast shadows are owned exclusively by Three.js (`StudioThreeStageLayer.tsx`);
 *   the CSS AO ellipse only activates as a fallback if WebGL is unavailable.
 */
export function StageGroundDeck({
  effectiveWeather,
  scenarioKey = 'live',
  theme = 'light',
  modelImageUrl = null,
  stageMode = 'ai-vton',
  equippedCount = 0,
  mirrorX = false,
  zoom = 1,
  idealBaseScale = 1,
  soleTransformOrigin = '50% 95.5%',
  soleStageTopPct = 85.5,
  renderedContentW = null,
  renderedContentH = null,
  pan = null,
  compareActive = false,
  compareSplitPct = 50,
  hasArchitecturalBackdrop = true,
  isOutdoor = true,
  suppressContactShadow = true,
}: StageGroundDeckProps) {
  if (stageMode !== 'ai-vton') {
    return null;
  }

  const hasModelImage = Boolean(modelImageUrl);
  const stageWeather: EffectiveWeatherMode = isOutdoor ? effectiveWeather : 'clear';
  const isWetWeather = isRainLikeWeather(stageWeather);
  const isSunshower = stageWeather === 'sunshower';
  const isMudRain = stageWeather === 'mud_rain';
  const isSleet = stageWeather === 'sleet';

  const deckVariant: 'wet-pavement' | 'frost-snow' | 'runway-studio' = isWetWeather
    ? 'wet-pavement'
    : stageWeather === 'coldwave' || stageWeather === 'snow'
      ? 'frost-snow'
      : 'runway-studio';

  const safeZoom = Number.isFinite(zoom) ? Math.max(1, Math.min(3, zoom)) : 1;
  const safeBaseScale = Number.isFinite(idealBaseScale)
    ? Math.max(0.6, Math.min(1.65, idealBaseScale))
    : 1;
  const safeSoleOrigin =
    typeof soleTransformOrigin === 'string' && soleTransformOrigin.trim()
      ? soleTransformOrigin
      : '50% 95.5%';
  const safeSoleStageTopPct = Number.isFinite(soleStageTopPct)
    ? Math.max(68, Math.min(96, soleStageTopPct))
    : 85.5;
  const panX = pan && Number.isFinite(pan.x) ? pan.x : 0;
  const panY = pan && Number.isFinite(pan.y) ? pan.y : 0;
  const safeSplit = Number.isFinite(compareSplitPct)
    ? Math.max(8, Math.min(92, compareSplitPct))
    : 50;

  const isDark = theme === 'dark';
  const isWetPavement = deckVariant === 'wet-pavement';

  const rootStyle: React.CSSProperties = {
    pointerEvents: 'none',
    ...(compareActive && hasModelImage
      ? { clipPath: `inset(0 0 0 ${safeSplit.toFixed(2)}%)` }
      : {}),
  };

  const effectiveCameraScale = safeZoom * safeBaseScale;
  const cameraTransform =
    Math.abs(effectiveCameraScale - 1) > 0.002 || panX !== 0 || panY !== 0
      ? `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0) scale(${effectiveCameraScale.toFixed(3)})`
      : undefined;

  const aoScaleX = 1 + (effectiveCameraScale - 1) * 0.62;
  const aoScaleY = 1 + (effectiveCameraScale - 1) * 0.25;
  const aoTransform =
    Math.abs(effectiveCameraScale - 1) > 0.002 || panX !== 0 || panY !== 0
      ? `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0) scale(${aoScaleX.toFixed(3)}, ${aoScaleY.toFixed(3)})`
      : undefined;

  const featheredFloorMask =
    'linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.42) 32%, rgba(0, 0, 0, 0.86) 66%, #000 100%)';

  const wetPlaneSurfaceStyle: React.CSSProperties = isWetPavement
    ? {
        top: '76%',
        pointerEvents: 'none',
        WebkitMaskImage: featheredFloorMask,
        maskImage: featheredFloorMask,
        background: isMudRain
          ? isDark
            ? 'linear-gradient(180deg, rgba(46, 36, 20, 0.14) 0%, rgba(56, 44, 24, 0.32) 54%, rgba(36, 28, 16, 0.48) 100%)'
            : 'linear-gradient(180deg, rgba(188, 164, 122, 0.14) 0%, rgba(154, 128, 86, 0.24) 52%, rgba(124, 100, 64, 0.34) 100%)'
          : isSunshower
            ? isDark
              ? 'linear-gradient(180deg, rgba(36, 32, 24, 0.06) 0%, rgba(44, 38, 28, 0.20) 54%, rgba(28, 24, 18, 0.32) 100%)'
              : 'linear-gradient(180deg, rgba(246, 224, 178, 0.10) 0%, rgba(212, 194, 158, 0.16) 52%, rgba(176, 162, 134, 0.24) 100%)'
            : hasArchitecturalBackdrop
              ? isDark
                ? 'linear-gradient(180deg, rgba(16, 22, 32, 0.08) 0%, rgba(12, 18, 28, 0.28) 54%, rgba(8, 12, 20, 0.44) 100%)'
                : 'linear-gradient(180deg, rgba(164, 176, 192, 0.08) 0%, rgba(126, 140, 158, 0.18) 52%, rgba(96, 110, 128, 0.28) 100%)'
              : isDark
                ? 'linear-gradient(180deg, rgba(24, 30, 40, 0.28) 0%, rgba(18, 23, 31, 0.62) 48%, rgba(11, 14, 20, 0.86) 100%)'
                : 'linear-gradient(180deg, rgba(176, 184, 194, 0.16) 0%, rgba(142, 152, 164, 0.30) 50%, rgba(112, 122, 136, 0.44) 100%)',
      }
    : {
        top: '76%',
        pointerEvents: 'none',
        WebkitMaskImage: featheredFloorMask,
        maskImage: featheredFloorMask,
      };

  const wetSheenStyle: React.CSSProperties = isWetPavement
    ? {
        pointerEvents: 'none',
        background: isSunshower
          ? 'radial-gradient(ellipse 78% 64% at 50% 38%, rgba(255, 244, 204, 0.34) 0%, rgba(253, 214, 128, 0.16) 52%, transparent 84%)'
          : isMudRain
            ? 'radial-gradient(ellipse 76% 64% at 50% 38%, rgba(218, 184, 122, 0.22) 0%, rgba(178, 142, 84, 0.12) 52%, transparent 84%)'
            : isDark
              ? 'radial-gradient(ellipse 76% 64% at 50% 38%, rgba(226, 232, 240, 0.10) 0%, rgba(148, 197, 255, 0.08) 48%, transparent 84%)'
              : 'radial-gradient(ellipse 76% 64% at 50% 38%, rgba(255, 255, 255, 0.28) 0%, rgba(186, 214, 242, 0.10) 52%, transparent 84%)',
      }
    : { pointerEvents: 'none' };

  const reflClipTopPct = Math.max(74, Math.min(94.5, safeSoleStageTopPct - 0.8));
  const reflMaskZeroPct = Math.max(73, reflClipTopPct - 0.5).toFixed(1);
  const reflMaskPeakPct = Math.min(96.5, reflClipTopPct + 2.8).toFixed(1);
  const reflMaskMidPct = Math.min(98.8, reflClipTopPct + 8.5).toFixed(1);
  const reflMaskExpr = `linear-gradient(180deg, transparent ${reflMaskZeroPct}%, rgba(0, 0, 0, 0.78) ${reflMaskPeakPct}%, rgba(0, 0, 0, 0.34) ${reflMaskMidPct}%, transparent 99.5%)`;

  const wetReflectionViewportStyle: React.CSSProperties = {
    pointerEvents: 'none',
    clipPath: `inset(${reflClipTopPct.toFixed(1)}% 0 0 0)`,
    WebkitMaskImage: reflMaskExpr,
    maskImage: reflMaskExpr,
  };

  const reflectionContentSizeStyle: React.CSSProperties =
    renderedContentW &&
    renderedContentH &&
    Number.isFinite(renderedContentW) &&
    Number.isFinite(renderedContentH)
      ? {
          width: `${renderedContentW}px`,
          height: `${renderedContentH}px`,
          maxWidth: '100%',
          maxHeight: '100%',
          flex: '0 0 auto',
        }
      : {};

  return (
    <div
      aria-hidden="true"
      data-stage-ground-deck="true"
      data-ground-variant={deckVariant}
      data-ground-weather={stageWeather}
      data-ground-outdoor={isOutdoor ? 'true' : 'false'}
      data-ground-scenario={isOutdoor ? scenarioKey : 'indoor'}
      data-ground-theme={theme}
      className={`studio-stage-ground-deck is-${deckVariant} is-weather-${stageWeather} is-theme-${theme} ${hasArchitecturalBackdrop ? 'has-arch-backdrop' : ''} ${hasModelImage ? 'has-model' : 'is-ambient-only'} ${equippedCount > 0 ? 'has-left-rail' : ''}`}
      style={rootStyle}
    >
      {/* Seamless Curved Cyclorama Floor Deck Surface (zero hard horizon line) */}
      <div className="studio-ground-plane-surface" style={wetPlaneSurfaceStyle}>
        <div className="studio-ground-perspective-sheen" style={wetSheenStyle} />
        {isWetPavement && (
          <div
            className="studio-ground-wet-streaks"
            data-wet-ripple-zone-sheen="true"
            style={{ pointerEvents: 'none' }}
          />
        )}
        {(deckVariant === 'frost-snow' || isSleet) && (
          <div className="studio-ground-frost-glaze" style={{ pointerEvents: 'none' }} />
        )}
      </div>

      {/* Real-time Wet Pavement Mirror Reflection (rain-like modes outdoors + transparent cutout model) */}
      {isWetWeather && hasModelImage && modelImageUrl && (
        <div
          data-wet-mirror-reflection="true"
          className="studio-ground-wet-reflection-viewport"
          style={wetReflectionViewportStyle}
        >
          <div className="studio-ground-wet-reflection-box" style={{ pointerEvents: 'none' }}>
            <div
              className="studio-ground-wet-reflection-camera"
              style={{
                pointerEvents: 'none',
                ...reflectionContentSizeStyle,
                transformOrigin: safeSoleOrigin,
                ...(cameraTransform ? { transform: cameraTransform } : {}),
              }}
            >
              <img
                src={modelImageUrl}
                alt=""
                draggable={false}
                className="studio-wet-mirror-reflection-img"
                style={{
                  pointerEvents: 'none',
                  transformOrigin: safeSoleOrigin,
                  ...(mirrorX ? { transform: 'scaleX(-1) scaleY(-0.30)' } : {}),
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Fallback-only Contact AO Shadow (omitted whenever Three.js WebGL shadow engine is active) */}
      {hasModelImage && !suppressContactShadow && (
        <div
          data-ground-ao-shadow="true"
          className="studio-ground-contact-ao-shadow"
          style={{
            pointerEvents: 'none',
            top: `calc(${safeSoleStageTopPct.toFixed(2)}% - 10px)`,
            bottom: 'auto',
            ...(aoTransform ? { transform: aoTransform } : {}),
          }}
        />
      )}
    </div>
  );
}

export default StageGroundDeck;
