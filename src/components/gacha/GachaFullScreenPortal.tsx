import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, FastForward, Gem, Volume2, VolumeX } from 'lucide-react';
import * as THREE from 'three';
import {
  type GachaRollOutcome,
  type GuaranteedPrismTier,
  STORE_DRAW_COST_I,
  STORE_MULTI_DRAW_COST_I,
  tierToCssSlug,
} from '../../utils/stageBackgroundCatalog.ts';
import { tx } from '../../utils/i18n.ts';
import { pushBackHandler, triggerHaptic } from '../../utils/nativeBridge.ts';
import {
  detectSoftwareWebGlFromContext,
  peekCachedSoftwareWebGl,
  scheduleAfterSoftwareDraw,
} from '../three/threeRuntimeCapabilities.ts';
import { resolveGachaTierPalette } from '../../three/gacha/gachaTierPalette.ts';
import {
  type GachaCinematicAct,
  GachaCinematicDirector,
} from '../../three/gacha/gachaCinematicDirector.ts';
import {
  isGachaSfxMuted,
  playCardFlipSfx,
  playFakeoutShatterSfx,
  playPackRipOpen,
  playPackTearTick,
  playTierImpactSfx,
  setGachaSfxMuted,
  unlockGachaAudio,
} from '../../three/gacha/gachaSoundEngine.ts';
import GachaPortalRevealHud from './GachaPortalRevealHud.tsx';
import './GachaFullScreenPortal.css';

export interface GachaFullScreenPortalProps {
  open: boolean;
  lang?: string;
  outcome: GachaRollOutcome | null;
  batchResults?: readonly GachaRollOutcome[] | null;
  craftedPrismsSummary?: Record<GuaranteedPrismTier, number> | null;
  newUnlockCount?: number;
  equippedBackgroundId: string;
  iBalance: number;
  totalPrisms?: number;
  freeDrawAvailable: boolean;
  drawCostI?: number;
  multiDrawCostI?: number;
  onEquipBackground: (backgroundId: string) => void;
  onKeepInVault: () => void;
  onRedraw: () => void;
  onRedrawMulti?: () => void;
}

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function resolveActStatusText(
  act: GachaCinematicAct,
  lang: string,
  bgName: string,
  awakened: boolean,
  batchCount: number
): string {
  const prefix = batchCount > 1 ? tx(lang, `${batchCount}연속 · `, `${batchCount}× · `) : '';
  if (act === 'act1' || act === 'hitstop') {
    return `${prefix}${tx(lang, '아틀리에 팩 개봉 중', 'Opening Atelier Pack')}`;
  }
  if (act === 'act2') {
    return awakened
      ? `${prefix}${tx(lang, '등급 각성!', 'Tier Awakening!')}`
      : `${prefix}${tx(lang, '공간 포털 개방 중', 'Opening Spatial Portal')}`;
  }
  return `${prefix}${bgName}`;
}

export default function GachaFullScreenPortal({
  open,
  lang = 'ko',
  outcome,
  batchResults = null,
  craftedPrismsSummary = null,
  newUnlockCount = 0,
  equippedBackgroundId,
  iBalance,
  totalPrisms = 0,
  freeDrawAvailable,
  drawCostI = STORE_DRAW_COST_I,
  multiDrawCostI = STORE_MULTI_DRAW_COST_I,
  onEquipBackground,
  onKeepInVault,
  onRedraw,
  onRedrawMulti,
}: GachaFullScreenPortalProps) {
  const hasOutcome = Boolean(outcome);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const directorRef = useRef<GachaCinematicDirector | null>(null);
  const outcomeRef = useRef<GachaRollOutcome | null>(outcome);
  const isMultiRef = useRef<boolean>(Boolean(batchResults && batchResults.length > 1));
  const [act, setAct] = useState<GachaCinematicAct>('act1');
  const [awakened, setAwakened] = useState(false);
  const [tearPct, setTearPct] = useState(0);
  const [sfxMuted, setSfxMuted] = useState<boolean>(() => isGachaSfxMuted());
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [isSoftwareGlAttr, setIsSoftwareGlAttr] = useState<boolean>(
    () => peekCachedSoftwareWebGl() ?? true
  );

  const actRef = useRef<GachaCinematicAct>(act);
  const keepRef = useRef(onKeepInVault);
  const skippedBeforeBootRef = useRef(false);
  const contextLostRef = useRef(false);
  const dragOriginRef = useRef<{ x: number; startTear: number; moved: boolean } | null>(null);

  useEffect(() => {
    outcomeRef.current = outcome;
    isMultiRef.current = Boolean(batchResults && batchResults.length > 1);
    actRef.current = act;
    keepRef.current = onKeepInVault;
  }, [outcome, batchResults, act, onKeepInVault]);

  const handleToggleMute = useCallback(() => {
    void triggerHaptic('selection');
    const next = setGachaSfxMuted(!sfxMuted);
    setSfxMuted(next);
    if (!next) unlockGachaAudio();
  }, [sfxMuted]);

  const handleSkip = useCallback(() => {
    void triggerHaptic('selection');
    skippedBeforeBootRef.current = true;
    directorRef.current?.skipToAct4();
    setAct('act4');
  }, []);

  const handlePackPointerDown = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
    unlockGachaAudio();
    const curTear = directorRef.current?.getTearProgress() ?? 0;
    dragOriginRef.current = { x: ev.clientX, startTear: curTear, moved: false };
    ev.currentTarget.setPointerCapture?.(ev.pointerId);
  }, []);

  const handlePackPointerMove = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
      directorRef.current?.setPointerTilt(nx, ny);
    }
    const drag = dragOriginRef.current;
    if (!drag) return;
    const dx = ev.clientX - drag.x;
    if (Math.abs(dx) > 8) drag.moved = true;
    if (dx > 0) {
      const span = Math.max(120, Math.min(260, rect.width * 0.55));
      const nextP = Math.min(1, drag.startTear + dx / span);
      directorRef.current?.setTearProgress(nextP);
      setTearPct(Math.round(nextP * 100));
    }
  }, []);

  const handlePackPointerUp = useCallback(() => {
    const drag = dragOriginRef.current;
    dragOriginRef.current = null;
    if (!drag) return;
    const cur = directorRef.current?.getTearProgress() ?? 0;
    if (!drag.moved || cur >= 0.32) {
      void triggerHaptic('medium');
      directorRef.current?.triggerPackOpen();
    }
  }, []);

  // Lock body scroll & wire capture-phase Escape / Android hardware back stack while portal is open
  useEffect(() => {
    if (!open || !hasOutcome) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      if (actRef.current === 'act4') keepRef.current();
      else handleSkip();
    };
    window.addEventListener('keydown', onKeyDown, true);
    const removeBack = pushBackHandler(() => {
      if (actRef.current === 'act4') keepRef.current();
      else handleSkip();
      return true;
    });

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
      removeBack();
    };
  }, [open, hasOutcome, handleSkip]);

  // Boot & own WebGLRenderer + GachaCinematicDirector once per portal session
  useEffect(() => {
    if (!open || !hasOutcome || !outcomeRef.current) return undefined;
    const container = canvasMountRef.current;
    if (!container) return undefined;

    let disposed = false;
    let bootRafId = 0;
    let cleanupRenderer: (() => void) | null = null;

    const bootPortalWebGl = () => {
      if (disposed || !outcomeRef.current) return;

      let contextLost = false;
      let rafId = 0;
      const swTimerRef = { current: 0 };
      let fallbackTimerId = 0;
      let settledOnAct4 = false;

      const cancelFrames = () => {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (swTimerRef.current) {
          window.clearTimeout(swTimerRef.current);
          swTimerRef.current = 0;
        }
        if (fallbackTimerId) {
          window.clearTimeout(fallbackTimerId);
          fallbackTimerId = 0;
        }
      };

      const cachedSw = peekCachedSoftwareWebGl();
      let renderer: THREE.WebGLRenderer | null = null;
      try {
        renderer = new THREE.WebGLRenderer({
          alpha: false,
          antialias: cachedSw === false,
          powerPreference: 'high-performance',
          preserveDrawingBuffer: true,
        });
      } catch {
        renderer = null;
      }

      if (!renderer) {
        const reduced = prefersReducedMotionNow();
        setWebglUnavailable(true);
        setAct(reduced ? 'act4' : 'act2');
        fallbackTimerId = window.setTimeout(() => {
          if (!disposed) setAct('act4');
        }, reduced ? 16 : 900);
        cleanupRenderer = () => {
          cancelFrames();
        };
        return;
      }

      const isSoftwareGl = detectSoftwareWebGlFromContext(renderer.getContext());
      setWebglUnavailable(false);
      setIsSoftwareGlAttr(isSoftwareGl);
      setAwakened(false);

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = isSoftwareGl ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.setPixelRatio(isSoftwareGl ? 0.5 : Math.min(window.devicePixelRatio || 1, 2));

      const canvas = renderer.domElement;
      canvas.className = 'gacha-portal-canvas';
      container.replaceChildren(canvas);

      const computeTargetSize = () => {
        const rawW = Math.max(1, container.clientWidth || window.innerWidth || 390);
        const rawH = Math.max(1, container.clientHeight || window.innerHeight || 844);
        return {
          w: isSoftwareGl ? Math.min(240, rawW) : rawW,
          h: isSoftwareGl ? Math.min(420, rawH) : rawH,
        };
      };

      const initialSize = computeTargetSize();
      let lastSizedW = initialSize.w;
      let lastSizedH = initialSize.h;
      renderer.setSize(initialSize.w, initialSize.h, false);

      let lastSec = performance.now() * 0.001;
      const tick = () => {
        if (disposed || contextLost) return;
        const nowSec = performance.now() * 0.001;
        const dt = Math.max(0.001, nowSec - lastSec);
        lastSec = nowSec;
        director.update(dt);
        director.render();

        if (isSoftwareGl && settledOnAct4) {
          return;
        }
        if (isSoftwareGl) {
          scheduleAfterSoftwareDraw(renderer, tick, swTimerRef);
        } else {
          rafId = requestAnimationFrame(tick);
        }
      };

      const wakeLoop = () => {
        if (disposed || contextLost) return;
        cancelFrames();
        lastSec = performance.now() * 0.001;
        tick();
      };

      let bootFinished = false;
      const director = new GachaCinematicDirector({
        renderer,
        isSoftwareGl,
        callbacks: {
          onActChange: (nextAct) => {
            if (disposed) return;
            settledOnAct4 = nextAct === 'act4';
            setAct(nextAct);
            if (nextAct === 'act1') {
              setTearPct(0);
            } else if (nextAct === 'act4') {
              const curTier = outcomeRef.current?.background.tier ?? 'C';
              playCardFlipSfx(curTier, isMultiRef.current);
            }
            if (isSoftwareGl && nextAct === 'act4') {
              cancelFrames();
              director.render();
            } else if (bootFinished && isSoftwareGl && nextAct === 'act1') {
              wakeLoop();
            }
          },
          onHaptic: (style) => {
            void triggerHaptic(style);
          },
          onTearProgress: (progress01) => {
            if (disposed) return;
            playPackTearTick(progress01);
            setTearPct(Math.round(progress01 * 100));
          },
          onPackRipOpen: () => {
            if (!disposed) playPackRipOpen();
          },
          onTierImpact: (tier) => {
            if (!disposed) playTierImpactSfx(tier);
          },
          onFakeoutShatter: (realTier) => {
            if (!disposed) {
              setAwakened(true);
              playFakeoutShatterSfx(realTier);
            }
          },
          onThirdStageAwaken: () => {
            if (!disposed) setAwakened(true);
          },
        },
      });
      directorRef.current = director;

      const initialOutcome = outcomeRef.current;
      director.startSequence({
        background: initialOutcome.background,
        usedPrismTier: initialOutcome.usedPrismTier,
        reducedMotion: prefersReducedMotionNow(),
      });
      if (skippedBeforeBootRef.current) {
        director.skipToAct4();
      }
      bootFinished = true;

      const handleResize = () => {
        if (disposed || !container) return;
        const nextSize = computeTargetSize();
        if (nextSize.w === lastSizedW && nextSize.h === lastSizedH) return;
        lastSizedW = nextSize.w;
        lastSizedH = nextSize.h;
        director.resize(nextSize.w, nextSize.h);
        if (!contextLost) director.render();
      };

      const resizeObserver =
        typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
      resizeObserver?.observe(container);
      window.addEventListener('resize', handleResize);

      const onContextLost = (ev: Event) => {
        ev.preventDefault();
        contextLost = true;
        contextLostRef.current = true;
        cancelFrames();
        setWebglUnavailable(true);
        const reduced = prefersReducedMotionNow();
        fallbackTimerId = window.setTimeout(() => {
          if (!disposed && contextLost) setAct('act4');
        }, reduced ? 16 : 900);
      };
      const onContextRestored = () => {
        contextLost = false;
        contextLostRef.current = false;
        cancelFrames();
        setWebglUnavailable(false);
        director.handleContextRestored();
        wakeLoop();
      };
      const onBeforeScreenshot = () => {
        if (disposed || contextLost) return;
        try {
          director.render();
        } catch {
          // Non-fatal if context unavailable during screenshot capture
        }
      };

      canvas.addEventListener('webglcontextlost', onContextLost, false);
      canvas.addEventListener('webglcontextrestored', onContextRestored, false);
      window.addEventListener('ainvtry:before-screenshot', onBeforeScreenshot);
      if (!settledOnAct4) {
        tick();
      } else {
        director.render();
      }

      cleanupRenderer = () => {
        directorRef.current = null;
        contextLostRef.current = false;
        cancelFrames();
        resizeObserver?.disconnect();
        window.removeEventListener('resize', handleResize);
        canvas.removeEventListener('webglcontextlost', onContextLost, false);
        canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
        window.removeEventListener('ainvtry:before-screenshot', onBeforeScreenshot);
        director.dispose();
        renderer.dispose();
        container.replaceChildren();
      };
    };

    let bootTimerId = 0;
    bootRafId = requestAnimationFrame(() => {
      bootRafId = 0;
      if (disposed) return;
      bootTimerId = window.setTimeout(() => {
        bootTimerId = 0;
        bootPortalWebGl();
      }, 16);
    });

    return () => {
      disposed = true;
      skippedBeforeBootRef.current = false;
      contextLostRef.current = false;
      if (bootRafId) cancelAnimationFrame(bootRafId);
      if (bootTimerId) window.clearTimeout(bootTimerId);
      cleanupRenderer?.();
    };
  }, [open, hasOutcome]);

  // Reuse active WebGLRenderer & director cleanly on subsequent redraws
  const lastStartedOutcomeRef = useRef<GachaRollOutcome | null>(null);
  useEffect(() => {
    if (!open || !outcome) {
      lastStartedOutcomeRef.current = null;
      return;
    }
    if (lastStartedOutcomeRef.current === outcome) return;
    const isSubsequent = lastStartedOutcomeRef.current !== null;
    lastStartedOutcomeRef.current = outcome;
    if (!isSubsequent) return;

    skippedBeforeBootRef.current = false;
    const resetId = window.setTimeout(() => {
      setAwakened(false);
      if (!directorRef.current || contextLostRef.current) setAct('act4');
    }, 0);
    if (directorRef.current && !contextLostRef.current) {
      directorRef.current.startSequence({
        background: outcome.background,
        usedPrismTier: outcome.usedPrismTier,
        reducedMotion: prefersReducedMotionNow(),
      });
    }
    return () => {
      window.clearTimeout(resetId);
    };
  }, [open, outcome]);

  if (!open || !outcome || typeof document === 'undefined') {
    return null;
  }

  const bg = outcome.background;
  const palette = resolveGachaTierPalette(bg.tier);
  const tierSlug = tierToCssSlug(bg.tier);
  const bgTitle = lang === 'en' ? bg.nameEn : bg.nameKo;
  const isMulti = Boolean(batchResults && batchResults.length > 1);
  const batchCount = isMulti && batchResults ? batchResults.length : 1;

  const portalNode = (
    <div
      className={[
        'gacha-portal-root',
        `is-act-${act}`,
        `is-tier-${tierSlug}`,
        isMulti ? 'is-multi-draw' : '',
        palette.isRainbowPrism ? 'is-rainbow-prism' : '',
        webglUnavailable ? 'is-webgl-fallback' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={
        {
          '--gacha-tier-primary': palette.cssPrimary,
          '--gacha-tier-secondary': palette.cssSecondary,
          '--gacha-tier-glow': palette.cssGlowRgba,
        } as CSSProperties
      }
      role="dialog"
      aria-modal="true"
      aria-label={tx(lang, '공간 배경 시네마틱 포털', 'Spatial Stage Portal')}
      data-gacha-cinematic-portal="true"
      data-gacha-act={act}
      data-gacha-tier={bg.tier}
      data-gacha-multi-count={isMulti ? String(batchCount) : undefined}
      data-gacha-used-prism={outcome.usedPrismTier || undefined}
      data-gacha-crafted-prism={outcome.craftedPrismTier || undefined}
      data-store-reveal-tier={act === 'act4' ? bg.tier : undefined}
      data-software-gl={isSoftwareGlAttr ? 'true' : 'false'}
    >
      <div ref={canvasMountRef} className="gacha-portal-canvas-mount" aria-hidden="true" />
      <div className="gacha-portal-vignette" aria-hidden="true" />

      <div className={`gacha-portal-top-bar${act === 'act4' ? ' is-reveal-bar' : ''}`}>
        <div className="gacha-portal-top-left">
          <div
            className="gacha-portal-balance-pill tabular-nums"
            data-gacha-portal-balance="true"
            aria-label={tx(lang, `보유 재화 ${iBalance} i`, `Balance ${iBalance} i`)}
          >
            <span className="gacha-portal-coin-mark" aria-hidden="true">
              i
            </span>
            <span className="gacha-portal-balance-label">
              {tx(lang, '보유', 'Balance')}
            </span>
            <strong className="gacha-portal-balance-num">{iBalance} i</strong>
            {totalPrisms > 0 ? (
              <span
                className="gacha-portal-prism-chip"
                data-gacha-portal-prisms="true"
                title={tx(lang, `확정 프리즘 ${totalPrisms}개`, `${totalPrisms} Guaranteed Prisms`)}
              >
                <Gem size={11} aria-hidden="true" />
                <span>×{totalPrisms}</span>
              </span>
            ) : null}
          </div>

          {act !== 'act4' ? (
            <div className="gacha-portal-act-pill" role="status" aria-live="polite">
              <span className="gacha-portal-act-dot" aria-hidden="true" />
              <span>{resolveActStatusText(act, lang, bgTitle, awakened, batchCount)}</span>
            </div>
          ) : null}
        </div>

        <div className="gacha-portal-top-right">
          <button
            type="button"
            className={`gacha-portal-mute-btn${sfxMuted ? ' is-muted' : ''}`}
            data-gacha-mute-btn="true"
            aria-pressed={sfxMuted}
            aria-label={
              sfxMuted
                ? tx(lang, '뽑기 효과음 켜기', 'Unmute gacha sound effects')
                : tx(lang, '뽑기 효과음 끄기', 'Mute gacha sound effects')
            }
            onClick={handleToggleMute}
          >
            {sfxMuted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
          </button>

          {act !== 'act4' ? (
            <button
              type="button"
              className="gacha-portal-skip-btn"
              data-store-skip-spin="true"
              onClick={handleSkip}
            >
              <span>{tx(lang, '건너뛰기', 'Skip')}</span>
              <FastForward size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {act === 'act1' ? (
        <div
          className="gacha-pack-tear-overlay"
          data-gacha-pack-tear-zone="true"
          onPointerDown={handlePackPointerDown}
          onPointerMove={handlePackPointerMove}
          onPointerUp={handlePackPointerUp}
          onPointerCancel={handlePackPointerUp}
        >
          <div className="gacha-pack-tear-guide">
            <div className="gacha-pack-tear-track" aria-hidden="true">
              <div className="gacha-pack-tear-fill" style={{ width: `${tearPct}%` }} />
              {tearPct < 5 ? <div className="gacha-pack-tear-shimmer" /> : null}
            </div>
            <span className="gacha-pack-tear-pill">
              <span>
                {tx(lang, '오른쪽으로 밀거나 탭해 개봉', 'Swipe right or tap to tear open')}
              </span>
              <ChevronRight size={14} aria-hidden="true" />
            </span>
          </div>
        </div>
      ) : null}

      {act === 'act4' ? (
        <GachaPortalRevealHud
          lang={lang}
          outcome={outcome}
          batchResults={batchResults}
          craftedPrismsSummary={craftedPrismsSummary}
          newUnlockCount={newUnlockCount}
          palette={palette}
          tierSlug={tierSlug}
          equippedBackgroundId={equippedBackgroundId}
          iBalance={iBalance}
          freeDrawAvailable={freeDrawAvailable}
          drawCostI={drawCostI}
          multiDrawCostI={multiDrawCostI}
          onEquipBackground={onEquipBackground}
          onKeepInVault={onKeepInVault}
          onRedraw={onRedraw}
          onRedrawMulti={onRedrawMulti}
        />
      ) : null}
    </div>
  );

  return createPortal(portalNode, document.body);
}
