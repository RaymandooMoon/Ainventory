import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useSnowLevel } from '../../hooks/useSnowLevel.ts';
import type { StageId } from '../../three/stageTypes.ts';
import { scheduleIdleTask } from '../../utils/resourcePriority.ts';
import { markSnowIntroPlayed, shouldPlaySnowIntro } from '../../utils/snowSeason.ts';
import {
  detectSoftwareWebGlFromContext,
  peekCachedSoftwareWebGl,
} from '../../utils/webglCapabilities.ts';
import type { SiteLang, SiteTheme } from '../siteContent.ts';
import type { SnowCapElement, SnowSceneController, SnowSceneOptions } from './snowScene.js';
import './siteSnow.css';

type LiveSnowSceneController = SnowSceneController & {
  setReducedMotion?: (on: boolean) => void;
};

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
  readonly reducedMotion: boolean;
  readonly onSnowmanGreet: (pillEl: HTMLElement | null) => void;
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

let cachedCanUseWebGl2: boolean | null = null;

function canUseHardwareWebGl2(): boolean {
  if (cachedCanUseWebGl2 !== null) return cachedCanUseWebGl2;
  if (typeof document === 'undefined' || typeof WebGL2RenderingContext === 'undefined') {
    cachedCanUseWebGl2 = false;
    return false;
  }
  if (peekCachedSoftwareWebGl() === true) {
    cachedCanUseWebGl2 = false;
    return false;
  }
  try {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const gl2 = probe.getContext('webgl2');
    if (!gl2) {
      cachedCanUseWebGl2 = false;
      return false;
    }
    const isSoftware = detectSoftwareWebGlFromContext(gl2);
    gl2.getExtension('WEBGL_lose_context')?.loseContext();
    probe.width = 0;
    probe.height = 0;
    cachedCanUseWebGl2 = !isSoftware;
    return cachedCanUseWebGl2;
  } catch {
    cachedCanUseWebGl2 = false;
    return false;
  }
}

function isDebug3dEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('debug3d') === '1';
  } catch {
    return false;
  }
}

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
  { rootRef, theme, lang, activeStage, reducedMotion, onSnowmanGreet },
  ref
) {
  const snowLevel = useSnowLevel();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const manBtnRef = useRef<HTMLButtonElement | null>(null);
  const controllerRef = useRef<LiveSnowSceneController | null>(null);
  const usedCanvasesRef = useRef<WeakSet<HTMLCanvasElement>>(new WeakSet());
  const firstFrameDoneRef = useRef(false);
  const runningRef = useRef(false);
  const measureRaf1Ref = useRef(0);
  const measureRaf2Ref = useRef(0);
  const pendingCaptureShakeRef = useRef<Set<HTMLElement>>(new Set());

  const [canvasKey, setCanvasKey] = useState(0);
  const [force2d, setForce2d] = useState(false);
  const [failed, setFailed] = useState(false);
  const [obscured, setObscured] = useState(() => hasVisibleOverlay());

  const themeRef = useRef<SiteTheme>(theme);
  const levelRef = useRef(snowLevel);
  const activeStageRef = useRef<StageId>(activeStage);
  const reducedMotionRef = useRef(reducedMotion);
  const obscuredRef = useRef(obscured);
  const onSnowmanGreetRef = useRef(onSnowmanGreet);

  themeRef.current = theme;
  levelRef.current = snowLevel;
  activeStageRef.current = activeStage;
  reducedMotionRef.current = reducedMotion;
  obscuredRef.current = obscured;
  onSnowmanGreetRef.current = onSnowmanGreet;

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
      if (isElementVisible(el)) caps.push({ el, kind: 'pill' });
    }

    const bubble = root.querySelector<HTMLElement>('.site-dock-pill-bubble');
    if (bubble && isElementVisible(bubble)) {
      caps.push({ el: bubble, kind: 'bubble' });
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
    const running = !obscuredRef.current && activeStageRef.current !== 'studio';
    if (running !== runningRef.current) {
      if (running) ctrl.start();
      else ctrl.stop();
      runningRef.current = running;
    }
    if (running) scheduleMeasure();
  }, [scheduleMeasure]);

  const tryPlayDailyIntro = useCallback((ctrl: LiveSnowSceneController): boolean => {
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
    if (activeStage === 'studio' || typeof document === 'undefined' || !document.body) {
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
        attributeFilter: ['class', 'hidden', 'aria-hidden', 'aria-modal', 'role'],
      });
    }
    return () => {
      disposed = true;
      if (throttleTimer !== null) clearTimeout(throttleTimer);
      mo?.disconnect();
    };
  }, [activeStage]);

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

  // Wait for window load + idle callback before loading Three.js and snowScene.js.
  useEffect(() => {
    if (failed) return undefined;
    const canvas = canvasRef.current;
    const root = rootRef.current;
    if (!canvas || !root) return undefined;

    // A disposed canvas can't be reused for a new scene; ask React for a fresh <canvas>.
    if (usedCanvasesRef.current.has(canvas)) {
      setCanvasKey((prev) => prev + 1);
      return undefined;
    }

    let disposed = false;
    let cancelIdle: (() => void) | null = null;
    let onLoadHandler: (() => void) | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let resizeBound = false;
    let exposedDebug = false;
    const pendingShakes = pendingCaptureShakeRef.current;
    const manBtn = manBtnRef.current;
    const useWebGl2 = !force2d && canUseHardwareWebGl2();

    const cleanupController = (ctrl: LiveSnowSceneController | null) => {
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
      firstFrameDoneRef.current = false;
      controllerRef.current = null;
      runningRef.current = false;
    };

    const failOrRetry2d = () => {
      if (disposed) return;
      if (useWebGl2) {
        setForce2d(true);
        setCanvasKey((prev) => prev + 1);
      } else {
        setFailed(true);
      }
    };

    const onWindowResize = () => {
      scheduleMeasure();
    };

    const boot = async () => {
      if (disposed) return;
      let ctrl: LiveSnowSceneController | null = null;
      try {
        const [threeMod, sceneMod] = await Promise.all([
          useWebGl2 ? import('./snowThree.ts') : Promise.resolve(null),
          import('./snowScene.js'),
        ]);
        if (disposed) return;

        let firstFrameHandled = false;
        let deferredFirstFrame = false;

        const handleFirstFrame = () => {
          if (firstFrameHandled || disposed || !ctrl) return;
          firstFrameHandled = true;
          firstFrameDoneRef.current = true;
          if (!tryPlayDailyIntro(ctrl)) {
            ctrl.showAdult();
          }
        };

        const stageEl = root;
        const dockEl = root.querySelector<HTMLElement>('.site-dock');

        usedCanvasesRef.current.add(canvas);
        const created: LiveSnowSceneController | null = sceneMod.createSnowScene({
          THREE: threeMod as unknown as SnowSceneOptions['THREE'],
          canvas,
          stage: stageEl,
          dock: dockEl,
          getCapElements,
          getDockButtons,
          manButton: manBtnRef.current,
          reducedMotion: reducedMotionRef.current,
          theme: themeRef.current,
          level: levelRef.current,
          showFlakes: activeStageRef.current === 'hero',
          onFirstFrame: () => {
            if (ctrl) {
              handleFirstFrame();
            } else {
              deferredFirstFrame = true;
            }
          },
        });

        if (!created) {
          failOrRetry2d();
          return;
        }
        ctrl = created;

        if (disposed) {
          cleanupController(ctrl);
          return;
        }

        controllerRef.current = ctrl;
        if (isDebug3dEnabled() && typeof window !== 'undefined') {
          window.__siteSnow = ctrl;
          exposedDebug = true;
        }

        if (deferredFirstFrame) {
          handleFirstFrame();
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
        }

        if (typeof document !== 'undefined' && document.fonts?.ready) {
          void document.fonts.ready
            .then(() => {
              if (!disposed) scheduleMeasure();
            })
            .catch(() => {});
        }

        syncRunning();
      } catch {
        cleanupController(ctrl);
        failOrRetry2d();
      }
    };

    const scheduleAfterLoad = () => {
      if (disposed) return;
      cancelIdle = scheduleIdleTask(() => {
        void boot();
      }, 2500);
    };

    if (force2d) {
      void boot();
    } else if (typeof document === 'undefined' || document.readyState === 'complete') {
      scheduleAfterLoad();
    } else {
      onLoadHandler = () => {
        onLoadHandler = null;
        scheduleAfterLoad();
      };
      window.addEventListener('load', onLoadHandler, { once: true });
    }

    return () => {
      disposed = true;
      if (onLoadHandler) {
        window.removeEventListener('load', onLoadHandler);
      }
      cancelIdle?.();
      cancelScheduledMeasure();
      if (resizeBound) {
        window.removeEventListener('resize', onWindowResize);
      }
      resizeObserver?.disconnect();
      pendingShakes.clear();
      cleanupController(controllerRef.current);
    };
  }, [
    cancelScheduledMeasure,
    canvasKey,
    failed,
    force2d,
    getCapElements,
    getDockButtons,
    rootRef,
    scheduleMeasure,
    syncRunning,
    tryPlayDailyIntro,
  ]);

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
    controllerRef.current?.setReducedMotion?.(reducedMotion);
  }, [reducedMotion]);

  useEffect(() => {
    if (!controllerRef.current) return;
    scheduleMeasure();
  }, [lang, scheduleMeasure]);

  useEffect(() => {
    controllerRef.current?.setShowFlakes(activeStage === 'hero');
  }, [activeStage]);

  useEffect(syncRunning, [activeStage, obscured, syncRunning]);

  // Play the daily intro on the first unobstructed visit to the hero stage.
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || !firstFrameDoneRef.current) return;
    if (activeStage !== 'hero' || obscured || reducedMotion) return;
    tryPlayDailyIntro(ctrl);
  }, [activeStage, obscured, reducedMotion, tryPlayDailyIntro]);

  const handleSnowmanClick = useCallback(() => {
    if (obscuredRef.current || activeStageRef.current === 'studio') return;
    const buttons = getDockButtons();
    const pill04 =
      buttons[3] ?? rootRef.current?.querySelector<HTMLElement>('[data-stage-pill="about"]') ?? null;
    onSnowmanGreetRef.current(pill04);
  }, [getDockButtons, rootRef]);

  if (failed) return null;

  const hiddenForStage = activeStage === 'studio';
  const manBtnDisabled = reducedMotion || obscured || hiddenForStage;
  const stateClasses = `${obscured ? ' is-obscured' : ''}${hiddenForStage ? ' is-hidden' : ''}`;

  return (
    <>
      <canvas
        key={canvasKey}
        ref={canvasRef}
        className={`site-snow-canvas${stateClasses}`}
        aria-hidden="true"
      />
      <button
        ref={manBtnRef}
        type="button"
        className={`site-snow-man-btn${stateClasses}`}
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
