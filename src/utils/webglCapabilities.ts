export function isLowEndDevice(nav: { hardwareConcurrency?: number; deviceMemory?: number }): boolean {
  return (nav.hardwareConcurrency || 8) <= 2 || (Number(nav.deviceMemory) || 8) <= 2;
}

let cachedIsSoftwareGl: boolean | null = null;

export function peekCachedSoftwareWebGl(): boolean | null {
  return cachedIsSoftwareGl;
}

export function resetSoftwareWebGlCacheForTests(): void {
  cachedIsSoftwareGl = null;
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
