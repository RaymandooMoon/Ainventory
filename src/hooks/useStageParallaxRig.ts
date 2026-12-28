/**
 * src/hooks/useStageParallaxRig.ts
 * ---------------------------------------------------------------------------
 * Patch M1 — Shared 60fps zero-rerender GPU parallax rig hook promoted from
 * `NanoBananaParallaxViewport.tsx`.
 *
 * Writes CSS custom properties (`--stage-px`, `--stage-py`) onto a single
 * ancestor stage element ONLY when values change (dirty-checked), keeping
 * L0 backdrop, OutdoorCelestialSkyLayer, L1 midground, pixel-locked fixtures,
 * and S/S+ L2 foreground planes in lockstep with zero React re-renders.
 */

import { type RefObject, useEffect, useRef } from 'react';
import { isStageStillImmediate } from '../utils/webglCapabilities.ts';

export interface StageParallaxOffsetInput {
  readonly angleScrollDeg: number;
  readonly pointerNormX: number;
  readonly pointerNormY: number;
  readonly gyroNormX: number;
  readonly gyroNormY: number;
  readonly elapsedSec: number;
  readonly pointerActive: boolean;
  readonly gyroActive: boolean;
  readonly reducedMotion: boolean;
  readonly isCompact: boolean;
}

export interface StageParallaxOffset {
  readonly px: number;
  readonly py: number;
}

export interface UseStageParallaxRigOptions {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly enabled: boolean;
  readonly angleScrollDeg?: number;
  readonly paused?: boolean;
  readonly still?: boolean;
}

interface ParallaxRuntimeState {
  pointerX: number;
  pointerY: number;
  pointerActive: boolean;
  gyroX: number;
  gyroY: number;
  gyroActive: boolean;
  curPx: number;
  curPy: number;
  lastWrittenPx: number;
  lastWrittenPy: number;
  reducedMotion: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeStageParallaxOffset(input: StageParallaxOffsetInput): StageParallaxOffset {
  if (input.reducedMotion) return { px: 0, py: 0 };

  const safeAngle = Number.isFinite(input.angleScrollDeg) ? input.angleScrollDeg : 0;
  const rad = (safeAngle * Math.PI) / 180;
  const turnNormX = clamp(-Math.sin(rad) * 0.65 - clamp(safeAngle / 135, -1, 1) * 0.35, -1, 1);

  const idleX = Math.sin(input.elapsedSec * 0.48) * 0.14;
  const idleY = Math.cos(input.elapsedSec * 0.36) * 0.1;

  const interactiveX = input.pointerActive
    ? clamp(input.pointerNormX, -1, 1) * 0.55
    : input.gyroActive
      ? clamp(input.gyroNormX, -1, 1) * 0.5
      : idleX;
  const interactiveY = input.pointerActive
    ? clamp(input.pointerNormY, -1, 1) * 0.5
    : input.gyroActive
      ? clamp(input.gyroNormY, -1, 1) * 0.45
      : idleY;

  const combinedX = clamp(turnNormX * 0.72 + interactiveX, -1, 1);
  const combinedY = clamp(interactiveY, -1, 1);
  const maxTravelX = input.isCompact ? 11 : 18;
  const maxTravelY = input.isCompact ? 6.5 : 10.5;

  return {
    px: Number((combinedX * maxTravelX).toFixed(2)),
    py: Number((combinedY * maxTravelY).toFixed(2)),
  };
}

export function isSaveDataEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData);
}

function resetStageVars(el: HTMLElement | null): void {
  if (!el) return;
  el.style.setProperty('--stage-px', '0px');
  el.style.setProperty('--stage-py', '0px');
}

function attachParallaxListeners(
  state: ParallaxRuntimeState,
  hostEl: HTMLElement
): () => void {
  const mq =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  state.reducedMotion = Boolean(mq?.matches);
  if (state.reducedMotion) resetStageVars(hostEl);

  const onReducedChange = (e: MediaQueryListEvent) => {
    state.reducedMotion = e.matches;
    if (state.reducedMotion) {
      state.curPx = 0;
      state.curPy = 0;
      state.lastWrittenPx = 0;
      state.lastWrittenPy = 0;
      resetStageVars(hostEl);
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    if (state.reducedMotion || e.pointerType === 'touch') return;
    state.pointerX = clamp((e.clientX / (window.innerWidth || 1)) * 2 - 1, -1, 1);
    state.pointerY = clamp((e.clientY / (window.innerHeight || 1)) * 2 - 1, -1, 1);
    state.pointerActive = true;
  };
  const onPointerLeave = () => {
    state.pointerActive = false;
  };
  const onOrientation = (e: DeviceOrientationEvent) => {
    if (state.reducedMotion) return;
    if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
    state.gyroX = clamp(e.gamma / 30, -1, 1);
    state.gyroY = clamp((e.beta - 45) / 30, -1, 1);
    state.gyroActive = true;
  };

  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  mq?.addEventListener('change', onReducedChange);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  docEl?.addEventListener('mouseleave', onPointerLeave, { passive: true });
  window.addEventListener('blur', onPointerLeave, { passive: true });
  window.addEventListener('deviceorientation', onOrientation, { passive: true });

  return () => {
    mq?.removeEventListener('change', onReducedChange);
    window.removeEventListener('pointermove', onPointerMove);
    docEl?.removeEventListener('mouseleave', onPointerLeave);
    window.removeEventListener('blur', onPointerLeave);
    window.removeEventListener('deviceorientation', onOrientation);
  };
}

function startParallaxRafLoop(
  hostEl: HTMLElement,
  state: ParallaxRuntimeState,
  angleRef: RefObject<number>
): () => void {
  let rafId = 0;
  const startTs = performance.now();
  const tick = (now: number) => {
    if (!state.reducedMotion && document.visibilityState !== 'hidden') {
      const target = computeStageParallaxOffset({
        angleScrollDeg: angleRef.current,
        pointerNormX: state.pointerX,
        pointerNormY: state.pointerY,
        gyroNormX: state.gyroX,
        gyroNormY: state.gyroY,
        elapsedSec: (now - startTs) * 0.001,
        pointerActive: state.pointerActive,
        gyroActive: state.gyroActive,
        reducedMotion: state.reducedMotion,
        isCompact: window.innerWidth <= 859,
      });
      state.curPx += (target.px - state.curPx) * 0.1;
      state.curPy += (target.py - state.curPy) * 0.1;
      const nextPx = Math.round(state.curPx * 100) / 100;
      const nextPy = Math.round(state.curPy * 100) / 100;
      if (nextPx !== state.lastWrittenPx || nextPy !== state.lastWrittenPy) {
        state.lastWrittenPx = nextPx;
        state.lastWrittenPy = nextPy;
        hostEl.style.setProperty('--stage-px', `${nextPx.toFixed(2)}px`);
        hostEl.style.setProperty('--stage-py', `${nextPy.toFixed(2)}px`);
      }
    }
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);
  return () => window.cancelAnimationFrame(rafId);
}

export function shouldRunStageParallaxRig(input: {
  readonly enabled: boolean;
  readonly paused?: boolean;
  readonly still?: boolean;
  readonly saveData?: boolean;
}): boolean {
  return Boolean(input.enabled && !input.paused && !input.still && !input.saveData);
}

export function mountStageParallaxRig(options: {
  readonly hostEl: HTMLElement | null;
  readonly enabled: boolean;
  readonly paused?: boolean;
  readonly still?: boolean;
  readonly angleRef: RefObject<number>;
  readonly saveData?: boolean;
}): (() => void) | undefined {
  const effectiveStill = options.still ?? isStageStillImmediate();
  const canRun = shouldRunStageParallaxRig({
    enabled: options.enabled,
    paused: options.paused,
    still: effectiveStill,
    saveData: options.saveData ?? isSaveDataEnabled(),
  });
  if (!options.hostEl || !canRun || typeof window === 'undefined') {
    resetStageVars(options.hostEl);
    return undefined;
  }

  const state: ParallaxRuntimeState = {
    pointerX: 0,
    pointerY: 0,
    pointerActive: false,
    gyroX: 0,
    gyroY: 0,
    gyroActive: false,
    curPx: 0,
    curPy: 0,
    lastWrittenPx: 0,
    lastWrittenPy: 0,
    reducedMotion: false,
  };
  const detachListeners = attachParallaxListeners(state, options.hostEl);
  const stopRaf = startParallaxRafLoop(options.hostEl, state, options.angleRef);

  return () => {
    stopRaf();
    detachListeners();
    resetStageVars(options.hostEl);
  };
}

export function useStageParallaxRig({
  containerRef,
  enabled,
  angleScrollDeg = 0,
  paused = false,
  still,
}: UseStageParallaxRigOptions): void {
  const angleRef = useRef(angleScrollDeg);

  useEffect(() => {
    angleRef.current = angleScrollDeg;
  }, [angleScrollDeg]);

  useEffect(() => {
    return mountStageParallaxRig({
      hostEl: containerRef.current,
      enabled,
      paused,
      still,
      angleRef,
    });
  }, [containerRef, enabled, paused, still]);
}
