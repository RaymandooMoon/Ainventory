import { useEffect, useState } from 'react';
import { scheduleAfterFirstPaint } from './resourcePriority.ts';

const SOFTWARE_WEBGL_RENDERER_RE = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i;

export function isLowEndDevice(nav: { hardwareConcurrency?: number; deviceMemory?: number }): boolean {
  return (nav.hardwareConcurrency || 8) <= 2 || (Number(nav.deviceMemory) || 8) <= 2;
}

let cachedIsSoftwareGl: boolean | null = null;
// Separate cache so the still-stage probe never alters peekCachedSoftwareWebGl() timing for Three.js boot.
let cachedStageStillSoftwareGl: boolean | null = null;

export function peekCachedSoftwareWebGl(): boolean | null {
  return cachedIsSoftwareGl;
}

export function peekCachedStageStill(): boolean | null {
  return cachedStageStillSoftwareGl;
}

export function resetSoftwareWebGlCacheForTests(): void {
  cachedIsSoftwareGl = null;
}

export function resetStageStillStateForTests(): void {
  cachedStageStillSoftwareGl = null;
  resetSoftwareWebGlCacheForTests();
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

function isSoftwareGlContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined
): boolean {
  if (!gl) {
    return true;
  }
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    return SOFTWARE_WEBGL_RENDERER_RE.test(gpu);
  } catch {
    return true;
  }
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
  cachedIsSoftwareGl = isSoftwareGlContext(gl);
  return cachedIsSoftwareGl;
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

export function markSoftwareDraw(): void {
  if (typeof document === 'undefined') return;
  const dataset = document.documentElement?.dataset;
  if (!dataset || dataset.softwareDraw === 'true') return;
  dataset.softwareDraw = 'true';
}

/**
 * Probes software WebGL once per page load into the separate still-stage cache
 * without mutating cachedIsSoftwareGl, and releases the probe context immediately.
 */
export function probeStageStillSoftwareWebGl(): boolean {
  if (cachedStageStillSoftwareGl !== null) return cachedStageStillSoftwareGl;
  if (typeof document === 'undefined') return false;
  let probeCanvas: HTMLCanvasElement | null = null;
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    probeCanvas = document.createElement('canvas');
    gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl') || null;
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(gl?.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    // Only a name counts. A context that could not be made says nothing about the chip.
    if (gpu) cachedStageStillSoftwareGl = SOFTWARE_WEBGL_RENDERER_RE.test(gpu);
  } catch {
    // Unknown: the stage moves as usual.
  }
  try {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // Ignore context-loss errors during probe teardown.
  }
  if (probeCanvas) {
    probeCanvas.width = 0;
    probeCanvas.height = 0;
  }
  if (cachedStageStillSoftwareGl === true) markSoftwareDraw();
  return cachedStageStillSoftwareGl === true;
}

export function isStageStillImmediate(): boolean {
  return cachedStageStillSoftwareGl === true;
}

export function useStageStill(active = true): boolean {
  const [isStill, setIsStill] = useState<boolean>(
    () => cachedStageStillSoftwareGl === true
  );

  useEffect(() => {
    if (!active || typeof window === 'undefined') return undefined;
    if (cachedStageStillSoftwareGl !== null) {
      if (cachedStageStillSoftwareGl) markSoftwareDraw();
      setIsStill(cachedStageStillSoftwareGl);
      return undefined;
    }
    return scheduleAfterFirstPaint(() => {
      const still = probeStageStillSoftwareWebGl();
      if (still) markSoftwareDraw();
      setIsStill(still);
    });
  }, [active]);

  return isStill;
}
