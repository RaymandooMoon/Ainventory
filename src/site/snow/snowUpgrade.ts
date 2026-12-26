import { importSceneChunk } from '../../utils/lazyWithChunkRetry.ts';
import { detectSoftwareWebGlFromContext } from '../../utils/webglCapabilities.ts';
import { startLog } from '../startLog.ts';
import { SWAP_FADE_MS } from './snowTiming.ts';
import type { SnowSceneController } from './snowScene.js';

let failedThisPage = false;

export function startSnowUpgrade(
  ctrl: SnowSceneController,
  flat: HTMLCanvasElement,
  canvas: HTMLCanvasElement,
  waitReason: () => string,
  onFatal: (reason: string) => void,
  /** Told once the 3D canvas has taken over, and again if the flat pictures come back for good. */
  onRenderer?: (renderer: '3d' | 'flat') => void
) {
  if (failedThisPage) {
    onRenderer?.('flat');
    return;
  }
  const abort = new AbortController();
  const { signal } = abort;
  let gl: WebGL2RenderingContext | null = null;
  let timer = 0;
  let swapped = false;

  function stop(reason?: string) {
    if (signal.aborted) return;
    abort.abort();
    window.clearTimeout(timer);
    if (reason) {
      failedThisPage = true;
      startLog.fallback('snow', reason);
      onRenderer?.('flat');
    }
    flat.style.transition = canvas.style.transition = 'none';
    flat.style.opacity = '1';
    canvas.style.opacity = '0';
    try {
      ctrl.fallback();
    } catch {
      onFatal('fallback error');
    } finally {
      if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }

  canvas.addEventListener('webglcontextlost', () => stop('context lost'), { signal });

  // A fresh check after download and again after compilation keeps a late
  // strike, navigation or overlay on the still-active 2D renderer.
  async function waitUntilClear() {
    while (!signal.aborted) {
      const reason = waitReason();
      startLog.reason('snow', reason);
      if (!reason) return;
      await new Promise<void>(resolve => { timer = window.setTimeout(resolve, 120); });
    }
  }

  async function upgrade() {
    await waitUntilClear();
    if (signal.aborted) return;
    const three = await importSceneChunk(() => import('./snowThree.ts')).catch(() => null);
    if (signal.aborted) return;
    if (!three) return stop('chunk failed');
    await waitUntilClear();
    if (signal.aborted) return;
    gl = canvas.getContext('webgl2', { alpha: true, antialias: true, failIfMajorPerformanceCaveat: true });
    if (!gl) return stop('WebGL off');
    if (detectSoftwareWebGlFromContext(gl)) return stop('software GPU');
    // Without KHR even desktop compileAsync resolves on a timer and the
    // first draw may synchronously wait for LINK_STATUS.
    if (!gl.getExtension('KHR_parallel_shader_compile')) return stop('no parallel compile');
    startLog.mark('snow3D compile');
    startLog.reason('snow', 'compiling');
    await ctrl.prepare3d(three, gl, signal);
    await waitUntilClear();
    if (signal.aborted) return;
    if (gl.isContextLost()) return stop('context lost');
    ctrl.swap();
    if (gl.isContextLost()) return stop('context lost');
    swapped = true;
    // The flat canvas stays solid below until the live one covers it, so the
    // snowman never turns see-through on the way.
    canvas.style.transition = `opacity ${SWAP_FADE_MS}ms`;
    flat.style.transition = `opacity 150ms ${SWAP_FADE_MS}ms`;
    flat.style.opacity = '0';
    canvas.style.opacity = '1';
    startLog.mark('swapped');
    onRenderer?.('3d');
  }

  void upgrade().catch(error => {
    stop(error instanceof Error && ['compile over budget', 'context lost'].includes(error.message)
      ? error.message : 'compile failed');
  });
  return {
    dispose: () => stop(),
    fail: (reason: string) => {
      if (!swapped || signal.aborted) onFatal(reason);
      else stop(reason);
    },
  };
}
