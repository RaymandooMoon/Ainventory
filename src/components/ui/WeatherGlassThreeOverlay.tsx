import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  createWeatherGlassShaderMaterial,
  resolveWeatherGlassShaderProfile,
} from '../../three/weatherGlassShaders.ts';
import { isIosSafariRuntime } from '../../utils/iosSafariCompat.ts';
import {
  MAX_GLASS_MASK_RECTS,
  type PaneMaskRect,
  collectPaneMaskRects,
} from '../../utils/weatherParticleLayout.ts';
import {
  getCurrentWeatherSurfaceState,
  subscribeWeatherSurface,
  type WeatherSurfaceState,
} from '../../utils/weatherSurfaceTheme.ts';

/**
 * Option B — Global Single-Context Three.js Scissor Multi-Window Weather Glass Overlay
 *
 * Uses strictly ONE transparent WebGLRenderer across the entire viewport and renders
 * procedural 3D glass water droplets, rain streaks, sunshower caustics, dust, frost,
 * and fog ONLY inside each visible glass windowpane via `setScissor` + `setViewport`
 * + exact 4-corner CSS border-radius SDF clipping.
 */

export const WEATHER_GLASS_PANE_SELECTOR = [
  // Compact Floating Glass Docks, Pills & Opacity-Synced Stage HUD (never covers garment picker or outer viewport)
  '#floating-glass-tabbar',
  '#floating-ai-chat-btn',
  '.atelier-weather-capsule',
  '.cbt-cloud-fab',
  '.studio-hud-left-slot button',
  '.studio-top-left-vton-utility-stack a',
  '.studio-top-left-vton-utility-stack button',
  '.studio-stage-blur-switcher',
  '.studio-vton-staged-bar',
  '[data-bottom-left-hud="true"] button',
  '.studio-bottom-right-add-btn',
  '[data-stage-look-switcher="true"]',
  '.studio-angle-scroll-dock',
  '[data-mobile-wardrobe-trigger="true"]',
  '.atelier-mobile-drawer-open-btn',
  '.store-check-entry-btn',
  '.ob-resume-banner',
  '.dfp-banner',
  '.site-utility-rail',
  '.site-top-3d-dock-inner',
  '.site-dock',
  '.site-hud-panel',
  '.site-hero-proof-card',
  '.site-bottombar-tray',
  '.site-stage-motion-banner',
].join(',');

/** Foreground modal/popup card selectors cut out from the fullscreen popup-backdrop weather pass */
const POPUP_CARD_SELECTOR = [
  '.weather-island-surface',
  '.ui-sheet-box',
  '.cbt-feedback-sheet',
  '.pro-sub-sheet',
  '.premium-cbt-sheet',
  '.store-check-sheet',
  '.packing-sheet-panel',
  '.resale-kit-sheet',
  '.gap-sheet-panel',
  '.fitting-style-sheet',
  '.batch-upload-sheet',
  '.care-archive-panel',
  '.ob-sheet',
  '.ob-style-modal-sheet',
  '.site-modal-card',
  '.site-analytics-sheet',
  '[role="dialog"]',
  '[aria-modal="true"]',
].join(',');

/** Primary /app workspace card selectors cut out from the outer app-background weather pass */
const APP_CONTENT_CUTOUT_SELECTOR = [
  '.studio-25d-layout',
  '.wardrobe-screen-root',
  '.calendar-screen-root',
  '.stats-screen-root',
].join(',');

const ACTIVE_MODAL_BACKDROP_SELECTOR = [
  '.modal-backdrop',
  '.ui-sheet-backdrop',
  '.pro-sub-backdrop',
  '.cbt-feedback-backdrop',
  '.store-check-backdrop',
  '.packing-sheet-backdrop',
  '.resale-kit-backdrop',
  '.gap-sheet-backdrop',
  '.premium-cbt-backdrop',
  '.fitting-style-backdrop',
  '.batch-upload-backdrop',
  '.care-archive-backdrop',
  '.ob-overlay',
  '.ob-gate-root',
  '.ob-style-modal-backdrop',
  '.weather-island-portal-root',
  '.gacha-portal-root',
  '.studio-original-lightbox-backdrop',
  '.profile-error-modal-backdrop',
  '.perm-denied-backdrop',
  '.live-cam-backdrop',
  '.ai-sheet-backdrop',
  '.ag-backdrop',
  '.atelier-mastery-backdrop',
  '.cal-ed-drawer-backdrop',
  '.outfit-explain-backdrop',
  '.sc-invite-backdrop',
  '.site-modal-backdrop',
  '.site-analytics-backdrop',
].join(',');

interface TrackedPaneMeta {
  el: HTMLElement;
  seedOffset: number;
  radii: [number, number, number, number]; // topRight, bottomRight, topLeft, bottomLeft
  isSitePane: boolean;
  maskRects: PaneMaskRect[];
}

/**
 * Lightweight inline software-WebGL detector (avoids pulling RoomEnvironment / stageMaterials
 * into the decorative overlay chunk).
 */
function isSoftwareWebGlContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined
): boolean {
  if (!gl) return true;
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function parseCornerPx(raw: string): number {
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function readBorderRadii(style: CSSStyleDeclaration): [number, number, number, number] {
  return [
    parseCornerPx(style.borderTopRightRadius),
    parseCornerPx(style.borderBottomRightRadius),
    parseCornerPx(style.borderTopLeftRadius),
    parseCornerPx(style.borderBottomLeftRadius),
  ];
}

function readEffectiveZIndex(el: HTMLElement): number {
  let curr: HTMLElement | null = el;
  let best = 0;
  while (curr && curr !== document.body && curr !== document.documentElement) {
    const z = Number.parseInt(window.getComputedStyle(curr).zIndex || '0', 10);
    if (Number.isFinite(z) && z > best) best = z;
    curr = curr.parentElement;
  }
  return best;
}

/**
 * Finds the topmost visible fullscreen modal/portal container so background docks behind
 * an open modal backdrop never bleed WebGL raindrops over the foreground dialog.
 */
function resolveTopmostVisibleBackdrop(): HTMLElement | null {
  const candidates = new Set<HTMLElement>();
  const known = document.querySelectorAll<HTMLElement>(ACTIVE_MODAL_BACKDROP_SELECTOR);
  for (let i = 0; i < known.length; i += 1) {
    candidates.add(known[i]);
  }
  // Also catch any generic aria-modal dialog / fixed portal container without ever promoting to #root/body
  const dialogs = document.querySelectorAll<HTMLElement>('[aria-modal="true"]');
  for (let i = 0; i < dialogs.length; i += 1) {
    const dialog = dialogs[i];
    const matchedBackdrop = dialog.closest<HTMLElement>(ACTIVE_MODAL_BACKDROP_SELECTOR);
    if (matchedBackdrop) {
      candidates.add(matchedBackdrop);
      continue;
    }
    const parent = dialog.parentElement;
    const canPromoteParent =
      Boolean(parent) &&
      parent !== document.body &&
      parent !== document.documentElement &&
      parent?.id !== 'root' &&
      window.getComputedStyle(parent as HTMLElement).position === 'fixed';
    candidates.add(canPromoteParent ? (parent as HTMLElement) : dialog);
  }

  let topEl: HTMLElement | null = null;
  let topZ = -1;
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (Number.parseFloat(style.opacity || '1') < 0.05) continue;
    const z = readEffectiveZIndex(el);
    if (z >= topZ) {
      topZ = z;
      topEl = el;
    }
  }
  return topEl;
}

function readGlassAlpha(isSitePane: boolean): number {
  const rootStyle = window.getComputedStyle(document.documentElement);
  if (isSitePane) {
    const siteEl = document.querySelector<HTMLElement>('.site-root');
    if (siteEl) {
      const val = Number.parseFloat(
        window.getComputedStyle(siteEl).getPropertyValue('--site-ui-alpha')
      );
      if (Number.isFinite(val)) return THREE.MathUtils.clamp(val, 0.1, 1);
    }
  }
  const appVal = Number.parseFloat(rootStyle.getPropertyValue('--hig-nav-bg-opacity'));
  return Number.isFinite(appVal) ? THREE.MathUtils.clamp(appVal, 0.1, 1) : 0.5;
}

function isLightThemeActive(isSitePane: boolean): boolean {
  if (isSitePane) {
    const siteEl = document.querySelector<HTMLElement>('.site-root');
    if (siteEl?.dataset.siteTheme === 'light') return true;
    if (siteEl?.dataset.siteTheme === 'dark') return false;
  }
  return document.documentElement.dataset.theme === 'light';
}

function setWebglModeAttr(mode: 'active' | 'fallback'): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.weatherWebgl = mode;
  }
}

/** A canvas whose context is lost is painted opaque white by the browser, which would cover the page. */
export function hideDeadCanvas(canvas: { style: { visibility: string } }, dead: boolean) {
  canvas.style.visibility = dead ? 'hidden' : '';
}

export default function WeatherGlassThreeOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const reducedMotionMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (reducedMotionMq?.matches) {
      setWebglModeAttr('fallback');
      return undefined;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      hideDeadCanvas(canvas, true);
      setWebglModeAttr('fallback');
      return undefined;
    }

    // Abort WebGL overlay on SwiftShader / llvmpipe so Playwright & CPU renderers use CSS fallback
    const bootGl = renderer.getContext();
    if (bootGl.isContextLost() || isSoftwareWebGlContext(bootGl)) {
      hideDeadCanvas(canvas, true);
      renderer.forceContextLoss?.();
      renderer.dispose();
      setWebglModeAttr('fallback');
      return undefined;
    }

    hideDeadCanvas(canvas, false);
    const isIosSafari = isIosSafariRuntime();
    const maxDpr = isIosSafari ? 2.0 : 1.75;
    renderer.setClearColor(0x000000, 0);
    renderer.setScissorTest(true);
    renderer.autoClear = false;

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const { material, uniforms } = createWeatherGlassShaderMaterial();
    const quadMesh = new THREE.Mesh(quadGeo, material);
    quadMesh.frustumCulled = false;
    scene.add(quadMesh);

    let disposed = false;
    let contextLost = false;
    let rafId = 0;
    let scanTimer = 0;
    let fadeRetryTimer = 0;
    let weatherState: WeatherSurfaceState = getCurrentWeatherSurfaceState();
    let trackedPanes: TrackedPaneMeta[] = [];
    let activeBackdropEl: HTMLElement | null = null;
    let activeCutoutEl: HTMLElement | null = null;
    let activeCutoutRadii: [number, number, number, number] = [24, 24, 24, 24];
    let hasAppBackgroundPass = false;
    let cachedAppAlpha = 0.5;
    let cachedSiteAlpha = 0.5;
    let cachedAppLight = false;
    let cachedSiteLight = false;
    let viewportW = Math.max(1, canvas.clientWidth || window.innerWidth);
    let viewportH = Math.max(1, canvas.clientHeight || window.innerHeight);
    let activeDpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    const elementSeeds = new WeakMap<HTMLElement, number>();
    const paneOcclusion = new WeakMap<HTMLElement, boolean>();
    let occlusionDirty = true;
    let lastOcclusionCheckMs = -Infinity;
    let nextSeedId = 1;

    const syncThemeAndAlphaCache = () => {
      cachedAppAlpha = readGlassAlpha(false);
      cachedSiteAlpha = readGlassAlpha(true);
      cachedAppLight = isLightThemeActive(false);
      cachedSiteLight = isLightThemeActive(true);
    };

    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      viewportW = Math.max(1, Math.round(rect.width || canvas.clientWidth || window.innerWidth));
      viewportH = Math.max(1, Math.round(rect.height || canvas.clientHeight || window.innerHeight));
      activeDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      renderer.setPixelRatio(activeDpr);
      renderer.setSize(viewportW, viewportH, false);
    };
    syncCanvasSize();
    syncThemeAndAlphaCache();

    const clearCanvas = () => {
      if (contextLost || disposed) return;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, viewportW, viewportH);
      renderer.clear(true, false, false);
      renderer.setScissorTest(true);
    };

    const isProfileEligible = (): boolean => {
      if (disposed || contextLost) return false;
      if (document.hidden) return false;
      if (reducedMotionMq?.matches) return false;
      if (weatherState.disabled) return false;
      const profile = resolveWeatherGlassShaderProfile(weatherState);
      return profile.animate && profile.mode > 0;
    };

    const resolveVisibleCutoutInScope = (
      scope: ParentNode,
      selector: string,
      excludeSelf?: HTMLElement | null
    ): { el: HTMLElement; radii: [number, number, number, number] } | null => {
      const nodes = scope.querySelectorAll<HTMLElement>(selector);
      let bestEl: HTMLElement | null = null;
      let bestArea = 0;
      let bestRadii: [number, number, number, number] = [24, 24, 24, 24];
      for (let i = 0; i < nodes.length; i += 1) {
        const el = nodes[i];
        if (excludeSelf && el === excludeSelf) continue;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (Number.parseFloat(style.opacity || '1') < 0.05) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 120 || rect.height < 80) continue;
        // Skip fullscreen backdrop wrappers themselves; only cut out the foreground card
        if (rect.width >= viewportW * 0.98 && rect.height >= viewportH * 0.98) continue;
        const area = rect.width * rect.height;
        if (area > bestArea) {
          bestArea = area;
          bestEl = el;
          bestRadii = readBorderRadii(style);
        }
      }
      return bestEl ? { el: bestEl, radii: bestRadii } : null;
    };

    const refreshPaneCandidates = () => {
      if (disposed) return;
      if (!isProfileEligible()) {
        trackedPanes = [];
        activeBackdropEl = null;
        activeCutoutEl = null;
        hasAppBackgroundPass = false;
        return;
      }

      syncThemeAndAlphaCache();
      const topBackdrop = resolveTopmostVisibleBackdrop();
      activeBackdropEl = topBackdrop;
      activeCutoutEl = null;
      hasAppBackgroundPass = false;

      if (topBackdrop) {
        // Popup / modal open: weather renders strictly on the popup's background backdrop, cutting out the popup card!
        const popupCard = resolveVisibleCutoutInScope(topBackdrop, POPUP_CARD_SELECTOR, topBackdrop);
        if (popupCard) {
          activeCutoutEl = popupCard.el;
          activeCutoutRadii = popupCard.radii;
        }
        trackedPanes = [];
        return;
      }

      // Keep main /app outer background & wardrobe picker clean — render WebGL weather strictly
      // inside compact floating glass HUD/nav panes (Pass 2) and active modal backdrops (above).
      void APP_CONTENT_CUTOUT_SELECTOR;

      const rawNodes = document.querySelectorAll<HTMLElement>(WEATHER_GLASS_PANE_SELECTOR);
      const next: TrackedPaneMeta[] = [];
      let sawFadingInPane = false;

      for (let i = 0; i < rawNodes.length; i += 1) {
        const el = rawNodes[i];
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (Number.parseFloat(style.opacity || '1') < 0.05) {
          sawFadingInPane = true;
          continue;
        }

        let seed = elementSeeds.get(el);
        if (seed === undefined) {
          seed = nextSeedId * 13.7;
          nextSeedId += 1;
          elementSeeds.set(el, seed);
        }

        next.push({
          el,
          seedOffset: seed,
          radii: readBorderRadii(style),
          isSitePane: Boolean(el.closest('.site-root')),
          maskRects: collectPaneMaskRects(el),
        });
      }

      trackedPanes = next;
      occlusionDirty = true;

      // If a newly mounted modal/sheet is currently fading in from opacity:0, run one post-transition rescan
      if (sawFadingInPane && !fadeRetryTimer) {
        fadeRetryTimer = window.setTimeout(() => {
          fadeRetryTimer = 0;
          refreshPaneCandidates();
          ensureLoopRunning();
        }, 260);
      }
    };

    const schedulePaneScan = () => {
      if (!isProfileEligible() || scanTimer) return;
      scanTimer = window.setTimeout(() => {
        scanTimer = 0;
        refreshPaneCandidates();
        ensureLoopRunning();
      }, 90);
    };

    const shouldRenderActive = (): boolean =>
      isProfileEligible() &&
      (trackedPanes.length > 0 || Boolean(activeBackdropEl) || hasAppBackgroundPass);

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const renderFrame = (nowMs: number) => {
      rafId = 0;
      if (!shouldRenderActive()) {
        clearCanvas();
        setWebglModeAttr('fallback');
        return;
      }

      const canvasRect = canvas.getBoundingClientRect();
      const cssW = Math.max(1, canvasRect.width || window.innerWidth);
      const cssH = Math.max(1, canvasRect.height || window.innerHeight);
      const liveW = Math.max(1, Math.round(cssW));
      const liveH = Math.max(1, Math.round(cssH));
      const liveDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      if (
        Math.abs(liveW - viewportW) > 0.5 ||
        Math.abs(liveH - viewportH) > 0.5 ||
        Math.abs(liveDpr - activeDpr) > 0.01
      ) {
        viewportW = liveW;
        viewportH = liveH;
        activeDpr = liveDpr;
        renderer.setPixelRatio(activeDpr);
        renderer.setSize(viewportW, viewportH, false);
      }
      const glCtx = renderer.getContext();
      const bufW =
        glCtx.drawingBufferWidth > 0 ? glCtx.drawingBufferWidth / activeDpr : viewportW;
      const bufH =
        glCtx.drawingBufferHeight > 0 ? glCtx.drawingBufferHeight / activeDpr : viewportH;
      const scaleX = bufW / cssW;
      const scaleY = bufH / cssH;
      const canvasOriginX = canvasRect.left;
      const canvasOriginY = canvasRect.top;

      const profile = resolveWeatherGlassShaderProfile(weatherState);
      const nowSec = nowMs * 0.001;

      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, bufW, bufH);
      renderer.clear(true, false, false);
      renderer.setScissorTest(true);

      uniforms.uTime.value = nowSec;
      uniforms.uMode.value = profile.mode;
      uniforms.uIntensity.value = profile.intensity;
      uniforms.uRainSpeed.value = profile.rainSpeed;
      uniforms.uSunshower.value = profile.sunshower;
      uniforms.uDustOverlay.value = profile.dustOverlay;
      uniforms.uLightning.value = profile.lightning;
      uniforms.uSleetFrost.value = profile.sleetFrost;
      uniforms.uTyphoon.value = profile.typhoon;
      uniforms.uSnowfall.value = profile.snowfall;
      uniforms.uFreezeDepth.value = profile.freezeDepth;

      let drawnCount = 0;

      // Pass 1: Fullscreen Background Weather (Popup Backdrop OR Outer /app Background) with clean rounded cutout!
      uniforms.uMaskCount.value = 0;
      if ((activeBackdropEl && activeBackdropEl.isConnected) || hasAppBackgroundPass) {
        let hasCutout = false;
        if (activeCutoutEl && activeCutoutEl.isConnected) {
          const cutRect = activeCutoutEl.getBoundingClientRect();
          if (cutRect.width >= 80 && cutRect.height >= 60) {
            uniforms.uCutoutRect.value.set(
              cutRect.left - canvasOriginX,
              cutRect.top - canvasOriginY,
              cutRect.right - canvasOriginX,
              cutRect.bottom - canvasOriginY
            );
            uniforms.uCutoutRadii.value.set(
              activeCutoutRadii[0],
              activeCutoutRadii[1],
              activeCutoutRadii[2],
              activeCutoutRadii[3]
            );
            hasCutout = true;
          }
        }
        if (!hasCutout) {
          uniforms.uCutoutRect.value.set(0, 0, 0, 0);
          uniforms.uCutoutRadii.value.set(0, 0, 0, 0);
        }

        // Only render full-viewport backdrop pass when cutout is active (or modal backdrop covers screen)
        if (hasCutout || activeBackdropEl) {
          uniforms.uSize.value.set(cssW, cssH);
          uniforms.uRadii.value.set(0, 0, 0, 0);
          uniforms.uSeedOffset.value = activeBackdropEl ? 97.3 : 31.1;
          uniforms.uIsLight.value = cachedAppLight ? 1 : 0;
          uniforms.uGlassAlpha.value = THREE.MathUtils.clamp(cachedAppAlpha * 0.65, 0.15, 0.65);

          renderer.setScissor(0, 0, bufW, bufH);
          renderer.setViewport(0, 0, bufW, bufH);
          renderer.render(scene, camera);
          drawnCount += 1;
        }
      }

      // Pass 2: Compact floating glass pills & brand site docks (zero cutout)
      uniforms.uCutoutRect.value.set(0, 0, 0, 0);
      uniforms.uCutoutRadii.value.set(0, 0, 0, 0);

      const checkOcclusion = occlusionDirty || nowMs - lastOcclusionCheckMs >= 500;
      if (checkOcclusion) {
        occlusionDirty = false;
        lastOcclusionCheckMs = nowMs;
      }

      for (let i = 0; i < trackedPanes.length; i += 1) {
        const pane = trackedPanes[i];
        if (!pane.el.isConnected) continue;

        const rect = pane.el.getBoundingClientRect();
        if (rect.width < 28 || rect.height < 24) continue;
        const localLeft = (rect.left - canvasOriginX) * scaleX;
        const localTop = (rect.top - canvasOriginY) * scaleY;
        const localRight = (rect.right - canvasOriginX) * scaleX;
        const localBottom = (rect.bottom - canvasOriginY) * scaleY;
        if (
          localRight <= 0 ||
          localLeft >= bufW ||
          localBottom <= 0 ||
          localTop >= bufH
        ) {
          continue;
        }

        let occluded = paneOcclusion.get(pane.el) ?? false;
        if (checkOcclusion && typeof document.elementFromPoint === 'function') {
          const cx = rect.left + rect.width * 0.5;
          const cy = rect.top + rect.height * 0.5;
          if (cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight) {
            const hit = document.elementFromPoint(cx, cy);
            occluded = Boolean(hit && hit !== pane.el && !pane.el.contains(hit));
          } else {
            occluded = false;
          }
          paneOcclusion.set(pane.el, occluded);
        }
        if (occluded) continue;

        const clipLeft = Math.max(0, Math.floor(localLeft));
        const clipTop = Math.max(0, Math.floor(localTop));
        const clipRight = Math.min(bufW, Math.ceil(localRight));
        const clipBottom = Math.min(bufH, Math.ceil(localBottom));
        const scW = clipRight - clipLeft;
        const scH = clipBottom - clipTop;
        if (scW <= 0 || scH <= 0) continue;

        const glScissorY = bufH - clipBottom;
        const glViewportX = localLeft;
        const glViewportY = bufH - localBottom;
        const localW = localRight - localLeft;
        const localH = localBottom - localTop;

        uniforms.uSize.value.set(rect.width, rect.height);
        uniforms.uRadii.value.set(
          pane.radii[0],
          pane.radii[1],
          pane.radii[2],
          pane.radii[3]
        );
        uniforms.uSeedOffset.value = pane.seedOffset;
        uniforms.uIsLight.value = (pane.isSitePane ? cachedSiteLight : cachedAppLight) ? 1 : 0;
        uniforms.uGlassAlpha.value = pane.isSitePane ? cachedSiteAlpha : cachedAppAlpha;
        const maskCount = Math.min(MAX_GLASS_MASK_RECTS, pane.maskRects.length);
        uniforms.uMaskCount.value = maskCount;
        for (let m = 0; m < maskCount; m += 1) {
          const mr = pane.maskRects[m];
          uniforms.uMaskRects.value[m].set(mr.left, mr.top, mr.right, mr.bottom);
        }

        renderer.setScissor(clipLeft, glScissorY, scW, scH);
        renderer.setViewport(glViewportX, glViewportY, localW, localH);
        renderer.render(scene, camera);
        drawnCount += 1;
      }

      setWebglModeAttr(drawnCount > 0 ? 'active' : 'fallback');

      if (shouldRenderActive()) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const ensureLoopRunning = () => {
      if (!shouldRenderActive()) {
        stopLoop();
        clearCanvas();
        setWebglModeAttr('fallback');
        return;
      }
      if (!rafId) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
      hideDeadCanvas(canvas, true);
      stopLoop();
      setWebglModeAttr('fallback');
    };

    const onContextRestored = () => {
      contextLost = false;
      hideDeadCanvas(canvas, false);
      syncCanvasSize();
      refreshPaneCandidates();
      ensureLoopRunning();
    };

    const onResize = () => {
      syncCanvasSize();
      schedulePaneScan();
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        refreshPaneCandidates();
        ensureLoopRunning();
      }
    };

    const onReducedMotionChange = () => {
      if (reducedMotionMq?.matches) {
        stopLoop();
        clearCanvas();
        setWebglModeAttr('fallback');
      } else {
        refreshPaneCandidates();
        ensureLoopRunning();
      }
    };

    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onResize, { passive: true });
    window.visualViewport?.addEventListener('resize', onResize, { passive: true });
    window.visualViewport?.addEventListener('scroll', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    reducedMotionMq?.addEventListener?.('change', onReducedMotionChange);

    let canvasResizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      canvasResizeObserver = new ResizeObserver(() => {
        syncCanvasSize();
        schedulePaneScan();
      });
      canvasResizeObserver.observe(canvas);
    }

    const unsubscribeWeather = subscribeWeatherSurface((nextState) => {
      weatherState = nextState;
      refreshPaneCandidates();
      ensureLoopRunning();
    });

    const rootObserver = new MutationObserver(() => {
      if (isProfileEligible()) syncThemeAndAlphaCache();
    });
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-theme'],
    });
    const siteRootEl = document.querySelector<HTMLElement>('.site-root');
    if (siteRootEl) {
      rootObserver.observe(siteRootEl, {
        attributes: true,
        attributeFilter: ['style', 'data-site-theme'],
      });
    }

    const bodyObserver = new MutationObserver(() => {
      schedulePaneScan();
    });
    bodyObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        'class',
        'data-sheet-panel',
        'data-site-theme',
        'data-lookbook-overlay',
        'data-stage-view',
        'aria-modal',
      ],
    });
    document.fonts?.ready?.then(schedulePaneScan).catch(() => {});

    refreshPaneCandidates();
    ensureLoopRunning();

    return () => {
      disposed = true;
      stopLoop();
      if (scanTimer) {
        window.clearTimeout(scanTimer);
        scanTimer = 0;
      }
      if (fadeRetryTimer) {
        window.clearTimeout(fadeRetryTimer);
        fadeRetryTimer = 0;
      }
      canvasResizeObserver?.disconnect();
      rootObserver.disconnect();
      bodyObserver.disconnect();
      unsubscribeWeather();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('scroll', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionMq?.removeEventListener?.('change', onReducedMotionChange);
      quadGeo.dispose();
      material.dispose();
      renderer.dispose();
      // Once the canvas has left the page, hand its context back now, not when the browser gets to it.
      // (A canvas that stays, as in a strict-mode remount, keeps it: a lost context cannot be used again.)
      if (!canvas.isConnected) renderer.forceContextLoss?.();
      setWebglModeAttr('fallback');
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="wg-three-scissor-overlay"
      data-wg-three-scissor="true"
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 12550,
      }}
    />
  );
}
