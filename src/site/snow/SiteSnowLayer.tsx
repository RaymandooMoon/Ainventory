import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useSnowLevel } from '../../hooks/useSnowLevel.ts';
import type { StageId } from '../../three/stageTypes.ts';
import { markSnowIntroPlayed, shouldPlaySnowIntro } from '../../utils/snowSeason.ts';
import type { MarbleStrikeController } from '../../components/auth/useMarbleBackdropStage.ts';
import { importSceneChunk } from '../../utils/lazyWithChunkRetry.ts';
import { startLog } from '../startLog.ts';
import type { SiteLang, SiteTheme } from '../siteContent.ts';
import type { SnowCapElement, SnowSceneController } from './snowScene.js';
import { snowWaitReason } from './snowStart.ts';
import { startSnowUpgrade } from './snowUpgrade.ts';
import { createSnowmanStills } from './snowmanStills.ts';
import './siteSnow.css';

declare global {
  interface Window {
    __siteSnow?: SnowSceneController;
  }
}

export interface SiteSnowHandle {
  readonly launch: (el: HTMLElement | null) => void;
  readonly impact: (el: HTMLElement | null) => void;
}

export interface SiteSnowLayerProps {
  readonly rootRef: RefObject<HTMLElement | null>;
  readonly theme: SiteTheme;
  readonly lang: SiteLang;
  readonly activeStage: StageId;
  readonly prefer2d: boolean;
  readonly baseFrame: number | null | 'base fallback' | 'software GPU';
  readonly strikeRef: RefObject<MarbleStrikeController | null>;
  readonly reducedMotion: boolean;
  readonly onSnowmanGreet: (pillEl: HTMLElement | null) => void;
  /** What the snow draws with: about to try its own WebGL canvas, drawing in it, or flat pictures for good. */
  readonly onRendererChange?: (renderer: 'pending' | '3d' | 'flat') => void;
}

const OVERLAY_SELECTOR = [
  '.site-settings-panel',
  '[role="dialog"]',
  '[aria-modal="true"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-toast]',
  '.site-toast',
  '.toast',
].join(', ');

const OVERLAY_CHECK_THROTTLE_MS = 150;

const PRESSABLE_CAP_SELECTOR =
  '.site-topbar .site-utility-pill, .site-topbar .site-brand-pill, .site-hero-cta';

function isElementVisible(el: HTMLElement, ignoreOpacity = false): boolean {
  if (!el.isConnected || el.hidden || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse'
  ) {
    return false;
  }
  return ignoreOpacity || style.opacity !== '0';
}

function hasVisibleOverlay(): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const overlays = document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR);
  for (let i = 0; i < overlays.length; i += 1) {
    if (isElementVisible(overlays[i], true)) return true;
  }
  return false;
}

const SiteSnowLayer = forwardRef<SiteSnowHandle, SiteSnowLayerProps>(function SiteSnowLayer(
  { rootRef, theme, lang, activeStage, prefer2d, baseFrame, strikeRef, reducedMotion, onSnowmanGreet, onRendererChange },
  ref
) {
  const snowLevel = useSnowLevel();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const manBtnRef = useRef<HTMLButtonElement | null>(null);
  const controllerRef = useRef<SnowSceneController | null>(null);
  const gpuRef = useRef<HTMLCanvasElement | null>(null);
  const upgradeRef = useRef<ReturnType<typeof startSnowUpgrade>>(undefined);
  const runningRef = useRef(false);
  const measureRaf1Ref = useRef(0);
  const measureRaf2Ref = useRef(0);
  const pendingCaptureShakeRef = useRef<Set<HTMLElement>>(new Set());

  const [first2d, setFirst2d] = useState(false);
  const [failed, setFailed] = useState(false);
  const [obscured, setObscured] = useState(() => hasVisibleOverlay());

  const themeRef = useRef<SiteTheme>(theme);
  const levelRef = useRef(snowLevel);
  const activeStageRef = useRef<StageId>(activeStage);
  const reducedMotionRef = useRef(reducedMotion);
  const obscuredRef = useRef(obscured);
  const onSnowmanGreetRef = useRef(onSnowmanGreet);
  const onRendererChangeRef = useRef(onRendererChange);

  themeRef.current = theme;
  levelRef.current = snowLevel;
  activeStageRef.current = activeStage;
  reducedMotionRef.current = reducedMotion;
  obscuredRef.current = obscured;
  onSnowmanGreetRef.current = onSnowmanGreet;
  onRendererChangeRef.current = onRendererChange;

  const getDockButtons = useCallback((): HTMLElement[] => {
    const root = rootRef.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>('.site-dock .site-dock-pill'));
  }, [rootRef]);

  const getCapElements = useCallback((): SnowCapElement[] => {
    const root = rootRef.current;
    if (!root) return [];
    const caps: SnowCapElement[] = [];

    const utilities = root.querySelectorAll<HTMLElement>('.site-topbar .site-utility-pill');
    for (let i = 0; i < utilities.length; i += 1) {
      const el = utilities[i];
      if (!isElementVisible(el)) continue;
      caps.push({
        el,
        kind: el.classList.contains('site-utility-pill--icon') ? 'circle' : 'pill',
      });
    }

    const brand = root.querySelector<HTMLElement>('.site-topbar .site-brand-pill');
    if (brand && isElementVisible(brand)) {
      caps.push({ el: brand, kind: 'logo' });
    }

    const ctas = root.querySelectorAll<HTMLElement>('.site-hero-cta');
    for (let i = 0; i < ctas.length; i += 1) {
      const el = ctas[i];
      if (el.dataset.irOpen === 'true') continue;
      if (isElementVisible(el)) caps.push({ el, kind: 'pill' });
    }

    const dockPills = getDockButtons();
    for (let i = 0; i < dockPills.length; i += 1) {
      const el = dockPills[i];
      if (isElementVisible(el)) caps.push({ el, kind: 'dock' });
    }

    return caps;
  }, [getDockButtons, rootRef]);

  const cancelScheduledMeasure = useCallback(() => {
    if (measureRaf1Ref.current) {
      cancelAnimationFrame(measureRaf1Ref.current);
      measureRaf1Ref.current = 0;
    }
    if (measureRaf2Ref.current) {
      cancelAnimationFrame(measureRaf2Ref.current);
      measureRaf2Ref.current = 0;
    }
  }, []);

  const scheduleMeasure = useCallback(() => {
    cancelScheduledMeasure();
    if (typeof requestAnimationFrame !== 'function') {
      controllerRef.current?.measure();
      return;
    }
    measureRaf1Ref.current = requestAnimationFrame(() => {
      measureRaf1Ref.current = 0;
      measureRaf2Ref.current = requestAnimationFrame(() => {
        measureRaf2Ref.current = 0;
        controllerRef.current?.measure();
      });
    });
  }, [cancelScheduledMeasure]);

  const syncRunning = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const running = !obscuredRef.current && !document.hidden;
    if (running !== runningRef.current) {
      if (running) ctrl.start();
      else ctrl.stop();
      runningRef.current = running;
    }
    if (running) scheduleMeasure();
  }, [scheduleMeasure]);

  const tryPlayDailyIntro = useCallback((ctrl: SnowSceneController): boolean => {
    if (
      activeStageRef.current !== 'hero' ||
      reducedMotionRef.current ||
      obscuredRef.current ||
      hasVisibleOverlay()
    ) {
      return false;
    }
    try {
      const storage = typeof window !== 'undefined' ? window.localStorage : null;
      const now = Date.now();
      if (!storage || !shouldPlaySnowIntro(storage, now)) {
        return false;
      }
      markSnowIntroPlayed(storage, now);
      ctrl.playIntro();
      return true;
    } catch {
      return false;
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      launch(el) {
        if (!el) return;
        pendingCaptureShakeRef.current.delete(el);
        const capEl = el.closest<HTMLElement>(PRESSABLE_CAP_SELECTOR);
        if (capEl) pendingCaptureShakeRef.current.delete(capEl);
        const ctrl = controllerRef.current;
        if (!ctrl) return;
        const dockBtn = el.closest<HTMLElement>('.site-dock-pill');
        if (dockBtn) {
          const idx = getDockButtons().indexOf(dockBtn);
          if (idx >= 0) ctrl.expectHit(idx);
        }
      },
      impact(el) {
        if (!el) return;
        pendingCaptureShakeRef.current.delete(el);
        const capEl = el.closest<HTMLElement>(PRESSABLE_CAP_SELECTOR);
        if (capEl) pendingCaptureShakeRef.current.delete(capEl);
        const ctrl = controllerRef.current;
        if (!ctrl) return;
        const dockBtn = el.closest<HTMLElement>('.site-dock-pill');
        if (dockBtn) {
          const idx = getDockButtons().indexOf(dockBtn);
          if (idx >= 0) {
            const rect = dockBtn.getBoundingClientRect();
            ctrl.hitDock(idx, rect.left + rect.width * 0.5, 900);
          }
          return;
        }
        ctrl.shake(el);
      },
    }),
    [getDockButtons]
  );

  // Lower the snow layer whenever a modal, settings panel, menu, or toast is open.
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) {
      return undefined;
    }
    let disposed = false;
    let lastCheckAt = 0;
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;

    const runCheck = () => {
      lastCheckAt = Date.now();
      if (disposed) return;
      setObscured(hasVisibleOverlay());
    };

    const schedule = () => {
      if (disposed || throttleTimer !== null) return;
      const elapsed = Date.now() - lastCheckAt;
      if (elapsed >= OVERLAY_CHECK_THROTTLE_MS) {
        runCheck();
        return;
      }
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        runCheck();
      }, OVERLAY_CHECK_THROTTLE_MS - elapsed);
    };

    const isSnowNode = (node: Node | null): boolean => {
      if (!node) return false;
      const canvas = canvasRef.current;
      const manBtn = manBtnRef.current;
      if (canvas && (node === canvas || canvas.contains(node))) return true;
      if (manBtn && (node === manBtn || manBtn.contains(node))) return true;
      return (
        node instanceof Element &&
        (node.classList.contains('site-snow-canvas') || node.classList.contains('site-snow-man-btn'))
      );
    };

    const onMutations = (records: MutationRecord[]) => {
      if (records.some((record) => record.attributeName === 'data-ir-open')) {
        scheduleMeasure();
      }
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i];
        if (isSnowNode(rec.target)) continue;
        if (rec.type === 'childList') {
          let hasNonSnowChild = false;
          for (let j = 0; j < rec.addedNodes.length; j += 1) {
            if (!isSnowNode(rec.addedNodes[j])) {
              hasNonSnowChild = true;
              break;
            }
          }
          if (!hasNonSnowChild) {
            for (let j = 0; j < rec.removedNodes.length; j += 1) {
              if (!isSnowNode(rec.removedNodes[j])) {
                hasNonSnowChild = true;
                break;
              }
            }
          }
          if (!hasNonSnowChild) continue;
        }
        schedule();
        return;
      }
    };

    runCheck();
    let mo: MutationObserver | null = null;
    if (typeof MutationObserver === 'function') {
      mo = new MutationObserver(onMutations);
      mo.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'hidden', 'aria-hidden', 'aria-modal', 'role', 'data-ir-open'],
      });
    }
    // The attribute covers reduced motion. Recheck the final width after an animated close.
    const onTransitionEnd = (event: TransitionEvent) => {
      if (
        event.propertyName === 'width' &&
        event.target instanceof HTMLElement &&
        event.target.dataset.irOpen === 'false'
      ) {
        scheduleMeasure();
      }
    };
    document.addEventListener('transitionend', onTransitionEnd);
    return () => {
      disposed = true;
      if (throttleTimer !== null) clearTimeout(throttleTimer);
      mo?.disconnect();
      document.removeEventListener('transitionend', onTransitionEnd);
    };
  }, [activeStage, scheduleMeasure]);

  // Capture-phase press listener for non-dock cap elements without an in-flight marble strike.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    let disposed = false;
    const pendingShakes = pendingCaptureShakeRef.current;
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const onClickCapture = (event: MouseEvent) => {
      if (!controllerRef.current || !(event.target instanceof Element)) return;
      if (event.target.closest('.site-dock-pill')) return;
      const capEl = event.target.closest<HTMLElement>(PRESSABLE_CAP_SELECTOR);
      if (!capEl) return;

      // Defer past React's bubble-phase click listener so launch/impact can cancel this fallback.
      pendingShakes.add(capEl);
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!pendingShakes.delete(capEl) || disposed) return;
        controllerRef.current?.shake(capEl);
      }, 0);
      timers.add(timer);
    };

    root.addEventListener('click', onClickCapture, true);
    return () => {
      disposed = true;
      root.removeEventListener('click', onClickCapture, true);
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      pendingShakes.clear();
    };
  }, [rootRef]);

  useEffect(() => {
    if (failed) return undefined;
    const canvas = canvasRef.current;
    const root = rootRef.current;
    if (!canvas || !root) return undefined;

    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeBound = false;
    let exposedDebug = false;
    const pendingShakes = pendingCaptureShakeRef.current;
    const manBtn = manBtnRef.current;

    const cleanupController = (ctrl: SnowSceneController | null) => {
      if (ctrl) {
        try {
          ctrl.stop();
        } catch {
          // Ignore teardown errors
        }
        try {
          ctrl.dispose();
        } catch {
          // Ignore teardown errors
        }
      }
      if (exposedDebug && typeof window !== 'undefined' && (!ctrl || window.__siteSnow === ctrl)) {
        delete window.__siteSnow;
        exposedDebug = false;
      }
      if (manBtn) {
        manBtn.hidden = true;
      }
      controllerRef.current = null;
      runningRef.current = false;
    };

    const fail = (reason: string) => {
      if (disposed) return;
      startLog.fallback('snow', reason);
      setFailed(true);
    };

    const onWindowResize = () => {
      scheduleMeasure();
    };

    const boot = async () => {
      if (disposed) return;
      let ctrl: SnowSceneController | null = null;
      try {
        // Ask for the pictures together with the code that draws them.
        const stills = createSnowmanStills();
        stills.get(themeRef.current, 'adult');
        if (!reducedMotionRef.current) stills.get(themeRef.current, 'grow');
        const sceneMod = await importSceneChunk(() => import('./snowScene.js')).catch(() => null);
        if (disposed) return;
        if (!sceneMod) return fail('chunk failed');

        const stageEl = root;
        const dockEl = root.querySelector<HTMLElement>('.site-dock');

        const created: SnowSceneController | null = sceneMod.createSnowScene({
          onFailure: reason => {
            if (upgradeRef.current) upgradeRef.current.fail(reason);
            else fail(reason);
          },
          canvas,
          stage: stageEl,
          dock: dockEl,
          getCapElements,
          getDockButtons,
          getGazePoint: () => strikeRef.current?.getMarblePoint() ?? null,
          manButton: manBtnRef.current,
          reducedMotion: reducedMotionRef.current,
          theme: themeRef.current,
          level: levelRef.current,
          showFlakes: activeStageRef.current === 'hero',
          stills,
          onFirstFrame: () => {
            if (!ctrl || disposed) return;
            startLog.mark('snow2D');
            if (!tryPlayDailyIntro(ctrl)) ctrl.showAdult();
            setFirst2d(true);
          },
        });

        if (!created) return fail('2D unavailable');
        ctrl = created;
        controllerRef.current = ctrl;
        ctrl.setManVisible(activeStageRef.current === 'hero');
        if (startLog.enabled) {
          window.__siteSnow = ctrl;
          exposedDebug = true;
        }

        window.addEventListener('resize', onWindowResize, { passive: true });
        resizeBound = true;
        if (typeof ResizeObserver === 'function') {
          resizeObserver = new ResizeObserver(() => {
            scheduleMeasure();
          });
          resizeObserver.observe(root);
          const topbar = root.querySelector<HTMLElement>('.site-topbar');
          if (topbar) resizeObserver.observe(topbar);
          if (dockEl) resizeObserver.observe(dockEl);
          const tray = root.querySelector('.site-bottombar-tray');
          if (tray) resizeObserver.observe(tray);
        }

        if (typeof document !== 'undefined' && document.fonts?.ready) {
          document.fonts.addEventListener('loadingdone', scheduleMeasure);
          void document.fonts.ready
            .then(() => {
              if (!disposed) scheduleMeasure();
            })
            .catch(() => {});
        }

        syncRunning();
      } catch {
        cleanupController(ctrl);
        fail('2D error');
      }
    };

    void boot();

    return () => {
      disposed = true;
      cancelScheduledMeasure();
      if (resizeBound) {
        window.removeEventListener('resize', onWindowResize);
      }
      resizeObserver?.disconnect();
      document.fonts?.removeEventListener('loadingdone', scheduleMeasure);
      pendingShakes.clear();
      upgradeRef.current?.dispose();
      cleanupController(controllerRef.current);
    };
  }, [
    cancelScheduledMeasure,
    failed,
    getCapElements,
    getDockButtons,
    rootRef,
    scheduleMeasure,
    strikeRef,
    syncRunning,
    tryPlayDailyIntro,
  ]);

  useEffect(() => {
    const ctrl = controllerRef.current;
    const canvas = canvasRef.current;
    const gpu = gpuRef.current;
    const report = (renderer: 'pending' | '3d' | 'flat') => onRendererChangeRef.current?.(renderer);
    if (failed) report('flat');
    if (!ctrl || !canvas || !gpu || failed || !first2d) return;
    if (typeof baseFrame === 'string') {
      startLog.fallback('snow', baseFrame);
      report('flat');
      return;
    }
    const reason = () => snowWaitReason({
      first2d,
      baseFrame,
      reduced: reducedMotion,
      lowEnd: prefer2d,
      hero: activeStageRef.current === 'hero',
      obscured: obscuredRef.current || hasVisibleOverlay(),
      hidden: document.hidden,
      busy: ctrl.busy() || Boolean(strikeRef.current?.getPendingTarget())
        || pendingCaptureShakeRef.current.size > 0,
    }, performance.now());
    if (reducedMotion || prefer2d) {
      startLog.fallback('snow', reason());
      report('flat');
      return;
    }
    if (baseFrame === null) {
      startLog.reason('snow', 'waiting for base');
      return;
    }
    report('pending');
    const upgrade = startSnowUpgrade(ctrl, canvas, gpu, reason, detail => {
      startLog.fallback('snow', detail);
      setFailed(true);
    }, report);
    upgradeRef.current = upgrade;
    return () => {
      upgrade?.dispose();
      upgradeRef.current = undefined;
    };
  }, [baseFrame, failed, first2d, prefer2d, reducedMotion, strikeRef]);

  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setTheme(theme);
    scheduleMeasure();
  }, [scheduleMeasure, theme]);

  useEffect(() => {
    controllerRef.current?.setLevel(snowLevel);
  }, [snowLevel]);

  useEffect(() => {
    controllerRef.current?.setReducedMotion(reducedMotion);
  }, [reducedMotion]);

  useLayoutEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const hero = activeStage === 'hero';
    ctrl.setManVisible(hero);
    ctrl.setShowFlakes(hero);
    ctrl.measure();
  }, [activeStage, lang]);

  useEffect(() => {
    document.addEventListener('visibilitychange', syncRunning);
    return () => document.removeEventListener('visibilitychange', syncRunning);
  }, [syncRunning]);

  useEffect(syncRunning, [activeStage, obscured, syncRunning]);

  const handleSnowmanClick = useCallback(() => {
    if (obscuredRef.current || activeStageRef.current !== 'hero') return;
    const buttons = getDockButtons();
    const pill04 =
      buttons[3] ?? rootRef.current?.querySelector<HTMLElement>('[data-stage-pill="about"]') ?? null;
    onSnowmanGreetRef.current(pill04);
  }, [getDockButtons, rootRef]);

  if (failed) return null;

  const hiddenForStage = activeStage !== 'hero';
  const manBtnDisabled = reducedMotion || obscured || hiddenForStage;
  const stateClasses = obscured ? ' is-obscured' : '';

  return (
    <>
      <canvas
        ref={canvasRef}
        className={`site-snow-canvas${stateClasses}`}
        aria-hidden="true"
      />
      <canvas
        // A stopped upgrade loses its context for good, so every new try gets a new canvas.
        key={`${baseFrame}-${reducedMotion}-${prefer2d}`}
        ref={gpuRef}
        className={`site-snow-canvas${stateClasses}`}
        style={{ opacity: 0 }}
        aria-hidden="true"
      />
      <button
        ref={manBtnRef}
        type="button"
        className={`site-snow-man-btn${stateClasses}${hiddenForStage ? ' is-hidden' : ''}`}
        hidden
        disabled={manBtnDisabled}
        aria-hidden={manBtnDisabled || undefined}
        aria-label={lang === 'ko' ? '눈사람에게 인사하기' : 'Say hi to the snowman'}
        onClick={handleSnowmanClick}
      />
    </>
  );
});

export default SiteSnowLayer;
