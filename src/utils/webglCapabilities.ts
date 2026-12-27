import { useEffect, useState } from 'react';

export const STAGE_STILL_SESSION_KEY = 'ainventory_stage_still_v1';
export const STAGE_STILL_SLOW_FPS_THRESHOLD = 12;
export const STAGE_STILL_SLOW_DURATION_MS = 3000;

export function isLowEndDevice(nav: { hardwareConcurrency?: number; deviceMemory?: number }): boolean {
  return (nav.hardwareConcurrency || 8) <= 2 || (Number(nav.deviceMemory) || 8) <= 2;
}

let cachedIsSoftwareGl: boolean | null = null;
let cachedStageStillMeasured: boolean | null = null;
let hasMeasuredStageFps = false;
let activeStageSlowProbeCancel: (() => void) | null = null;
const stageStillListeners = new Set<(still: boolean) => void>();

export function peekCachedSoftwareWebGl(): boolean | null {
  return cachedIsSoftwareGl;
}

export function resetSoftwareWebGlCacheForTests(): void {
  cachedIsSoftwareGl = null;
}

export function resetStageStillStateForTests(): void {
  activeStageSlowProbeCancel?.();
  activeStageSlowProbeCancel = null;
  cachedStageStillMeasured = null;
  hasMeasuredStageFps = false;
  stageStillListeners.clear();
  resetSoftwareWebGlCacheForTests();
}

export function readStoredStageStillState(
  storage?: Pick<Storage, 'getItem'> | null
): boolean | null {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.sessionStorage
          : null;
    if (!target) return null;
    const raw = target.getItem(STAGE_STILL_SESSION_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return null;
  } catch {
    return null;
  }
}

export function readStoredStageStill(
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  return readStoredStageStillState(storage) === true;
}

export function writeStoredStageStill(
  isStill: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.sessionStorage
          : null;
    if (!target) return;
    target.setItem(STAGE_STILL_SESSION_KEY, isStill ? '1' : '0');
  } catch {
    // Ignore storage quota or restricted sessionStorage access.
  }
}

export interface RelightCanvasMountInput {
  readonly stageStill: boolean;
  readonly relightMountReady: boolean;
  readonly embedVisible: boolean;
  readonly isIosSafari: boolean;
}

export function shouldMountCharacterRelightCanvas(
  input: RelightCanvasMountInput
): boolean {
  if (input.stageStill) return false;
  return input.relightMountReady && (input.embedVisible || !input.isIosSafari);
}

/**
 * Classifies an existing WebGL context directly from its GPU renderer string
 * without allocating or tearing down a separate probe context.
 */
export function detectSoftwareWebGlFromContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined
): boolean {
  if (cachedIsSoftwareGl !== null) {
    return cachedIsSoftwareGl;
  }
  if (!gl) {
    cachedIsSoftwareGl = true;
    return true;
  }
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    cachedIsSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return cachedIsSoftwareGl;
  } catch {
    cachedIsSoftwareGl = true;
    return true;
  }
}

/**
 * Detects CPU/software WebGL (SwiftShader, llvmpipe, softpipe, Basic Render)
 * directly from the GPU renderer string (never user-agent) and frees the probe context.
 */
export function detectSoftwareWebGl(): boolean {
  if (cachedIsSoftwareGl !== null) {
    return cachedIsSoftwareGl;
  }
  if (typeof document === 'undefined') {
    cachedIsSoftwareGl = true;
    return true;
  }
  try {
    const probeCanvas = document.createElement('canvas');
    const gl =
      probeCanvas.getContext('webgl2') ||
      probeCanvas.getContext('webgl') ||
      null;
    if (!gl) {
      cachedIsSoftwareGl = true;
      return true;
    }
    const detected = detectSoftwareWebGlFromContext(gl);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    probeCanvas.width = 0;
    probeCanvas.height = 0;
    return detected;
  } catch {
    cachedIsSoftwareGl = true;
    return true;
  }
}

export function isStageStillImmediate(): boolean {
  if (cachedStageStillMeasured === true) {
    return true;
  }
  if (readStoredStageStillState() === true) {
    return true;
  }
  return detectSoftwareWebGl();
}

export interface StageSlowProbeOptions {
  readonly requestFrame?: (cb: (nowMs: number) => void) => number;
  readonly cancelFrame?: (id: number) => void;
  readonly isPageVisible?: () => boolean;
  readonly subscribeVisibility?: (cb: () => void) => () => void;
  readonly storage?: Pick<Storage, 'setItem'> | null;
  readonly slowFpsThreshold?: number;
  readonly slowDurationMs?: number;
  readonly windowMs?: number;
  readonly onMeasured?: (isSlow: boolean) => void;
}

export function startStageSlowProbe(options: StageSlowProbeOptions = {}): () => void {
  const requestFrame =
    options.requestFrame ??
    (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
      ? (cb: (nowMs: number) => void) => window.requestAnimationFrame(cb)
      : null);
  const cancelFrame =
    options.cancelFrame ??
    (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function'
      ? (id: number) => window.cancelAnimationFrame(id)
      : () => undefined);
  const isPageVisible =
    options.isPageVisible ??
    (() => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'));
  const subscribeVisibility =
    options.subscribeVisibility ??
    ((cb: () => void) => {
      if (typeof document === 'undefined') return () => undefined;
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    });
  const slowFpsThreshold = options.slowFpsThreshold ?? STAGE_STILL_SLOW_FPS_THRESHOLD;
  const slowDurationMs = options.slowDurationMs ?? STAGE_STILL_SLOW_DURATION_MS;
  const windowMs = options.windowMs ?? 1000;

  if (!requestFrame) {
    return () => undefined;
  }

  let stopped = false;
  let rafId = 0;
  let windowStartMs: number | null = null;
  let windowFrames = 0;
  let slowDurationMsAccum = 0;

  const resetWindow = () => {
    windowStartMs = null;
    windowFrames = 0;
    slowDurationMsAccum = 0;
  };

  let unsubscribeVisibility: () => void = () => undefined;

  const finish = (isSlow: boolean) => {
    if (stopped) return;
    stopped = true;
    if (rafId) {
      cancelFrame(rafId);
      rafId = 0;
    }
    unsubscribeVisibility();
    writeStoredStageStill(isSlow, options.storage);
    options.onMeasured?.(isSlow);
  };

  const onFrame = (nowMs: number) => {
    if (stopped) return;
    rafId = 0;
    if (!isPageVisible()) {
      resetWindow();
      rafId = requestFrame(onFrame);
      return;
    }
    if (windowStartMs === null) {
      windowStartMs = nowMs;
      windowFrames = 0;
      rafId = requestFrame(onFrame);
      return;
    }
    windowFrames += 1;
    const elapsed = nowMs - windowStartMs;
    if (elapsed >= windowMs) {
      const fps = (windowFrames * 1000) / elapsed;
      if (fps < slowFpsThreshold) {
        slowDurationMsAccum += elapsed;
        windowStartMs = nowMs;
        windowFrames = 0;
        if (slowDurationMsAccum >= slowDurationMs) {
          finish(true);
          return;
        }
      } else {
        finish(false);
        return;
      }
    }
    rafId = requestFrame(onFrame);
  };

  unsubscribeVisibility = subscribeVisibility(() => {
    if (!isPageVisible()) {
      resetWindow();
    }
  });
  rafId = requestFrame(onFrame);

  return () => {
    if (stopped) return;
    stopped = true;
    if (rafId) {
      cancelFrame(rafId);
      rafId = 0;
    }
    unsubscribeVisibility();
  };
}

function notifyStageStillListeners(isStill: boolean): void {
  for (const listener of stageStillListeners) {
    listener(isStill);
  }
}

export function useStageStill(active = true): boolean {
  const [isStill, setIsStill] = useState<boolean>(() => isStageStillImmediate());

  useEffect(() => {
    const listener = (nextStill: boolean) => {
      if (nextStill) setIsStill(true);
    };
    stageStillListeners.add(listener);
    if (isStageStillImmediate()) {
      setIsStill(true);
    }
    return () => {
      stageStillListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!active || typeof window === 'undefined') return undefined;
    if (isStageStillImmediate()) {
      setIsStill(true);
      return undefined;
    }
    if (readStoredStageStillState() !== null || hasMeasuredStageFps || activeStageSlowProbeCancel) {
      return undefined;
    }
    const cancel = startStageSlowProbe({
      onMeasured: (isSlow) => {
        activeStageSlowProbeCancel = null;
        hasMeasuredStageFps = true;
        cachedStageStillMeasured = isSlow;
        if (isSlow) {
          notifyStageStillListeners(true);
        }
      },
    });
    activeStageSlowProbeCancel = cancel;
    return () => {
      if (activeStageSlowProbeCancel === cancel) {
        activeStageSlowProbeCancel = null;
        cancel();
      }
    };
  }, [active]);

  return isStill;
}
