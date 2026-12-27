/**
 * RGBA Model Cutout Post-Processing Pipeline V3 (`cutoutService.ts`)
 * - Guard (`ensureTransparentCutout`):
 *   Inspects the 4 corner pixels `(2,2)`, `(w-3,2)`, `(2,h-3)`, `(w-3,h-3)` on an offscreen Canvas.
 *   If ANY corner pixel has `alpha > 15` (or input is non-PNG), immediately executes the client
 *   cutout pipeline and returns a clean RGBA transparent PNG (`data:image/png;base64,...`).
 * - 1st Pass: Subpath-safe `@imgly/background-removal` semantic AI segmentation (`isnet_fp16`)
 *   with GitHub Pages (`/Ainventory/`) safe URL handling, timeout race, and circuit-breaker.
 * - 2nd Pass (V3 Horizon-Aware Pure-JS Matting Engine — 100% Deterministic Fallback & Halo Cleanup):
 *   1) Row-wise Scanline Background Interpolation (`expectedBg(x, y)` from outer left 6px & right 6px
 *      per row `y`, smoothed vertically with median outlier rejection so studio wall-to-floor
 *      brightness jumps and horizon seams are tracked seamlessly).
 *   2) 3x3 Background-Residual Sobel Edge Barrier (halts 4-border BFS immediately at crisp white
 *      shirts, sneakers, snow crystals, hats, and umbrella canopies while crossing studio floor seams).
 *   3) 1–2px Boundary Linear Alpha Matting + Color Decontamination / Color Unmixing
 *      (`C_clean = clamp((C_orig - (1 - alpha) * C_bg) / alpha)`) eliminating gray/white halos on
 *      Dark Mode (`#020617`–`#0F172A`) stages.
 */

export interface CutoutOptions {
  tolerance?: number;
  featherSpan?: number;
  maxDimension?: number;
  skipAiModel?: boolean;
  aiTimeoutMs?: number;
  inferredBackdropRgb?: readonly [number, number, number] | null;
  studioKeyHex?: string | null;
  nativeAlpha?: boolean;
  signal?: AbortSignal;
}

const DEFAULT_MAX_DIMENSION = 2048;
const DEFAULT_TOLERANCE = 38;
const DEFAULT_FEATHER_SPAN = 22;
const DEFAULT_AI_TIMEOUT_MS = 4000;
const CORNER_ALPHA_OPAQUE_THRESHOLD = 15;
const SCANLINE_BORDER_STRIP_PX = 6;
const SOBEL_EDGE_BARRIER_THRESHOLD = 19;

const IMGLY_MAX_CONSECUTIVE_FAILURES = 3;
const IMGLY_CIRCUIT_COOLDOWN_MS = 60_000;
let imglyFailureCount = 0;
let imglyCircuitOpenUntil = 0;
let imglyWebGpuProbeResult: boolean | null = null;
let imglyWebGpuCircuitBroken = false;
let imglyQueueTail: Promise<void> | null = null;

export interface ExclusiveImglyTaskResult<T> {
  aborted: boolean;
  value?: T;
}

export function createCutoutAbortError(signal?: AbortSignal, stage = 'aborted'): Error {
  const rawReason = signal?.reason;
  const detail =
    typeof rawReason === 'string' && rawReason.trim()
      ? rawReason.trim()
      : rawReason instanceof Error && rawReason.message
        ? rawReason.message
        : stage;
  const err = new Error(`Cutout aborted: ${detail}`);
  err.name = 'AbortError';
  return err;
}

export function isCutoutAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError');
}

function createLinkedAbortController(parent?: AbortSignal, timeoutMs?: number) {
  const controller = new AbortController();
  let isTimedOut = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const onParentAbort = () => {
    controller.abort(parent?.reason);
  };
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason);
    } else {
      parent.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  if (typeof timeoutMs === 'number' && timeoutMs > 0 && !controller.signal.aborted) {
    timerId = setTimeout(() => {
      isTimedOut = true;
      controller.abort('timeout');
    }, timeoutMs);
  }
  return {
    controller,
    timedOut: () => isTimedOut,
    cleanup: () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      parent?.removeEventListener('abort', onParentAbort);
    },
  };
}

/**
 * Serializes on-device background removal so a second call never starts while
 * an earlier uninterruptible main-thread inference is still running.
 * An aborted caller stops waiting immediately, while the queue slot remains
 * held until the underlying task promise settles.
 */
export function runExclusiveImglyTask<T>(
  task: () => Promise<T>,
  signal?: AbortSignal
): Promise<ExclusiveImglyTaskResult<T>> {
  if (signal?.aborted) {
    return Promise.resolve({ aborted: true });
  }

  const prev = imglyQueueTail ?? Promise.resolve();
  let release!: () => void;
  const currentSlot = new Promise<void>((resolve) => {
    release = resolve;
  });
  const nextTail = prev.then(() => currentSlot);
  imglyQueueTail = nextTail;

  let slotReleased = false;
  const releaseOnce = () => {
    if (slotReleased) return;
    slotReleased = true;
    release();
    if (imglyQueueTail === nextTail) {
      imglyQueueTail = null;
    }
  };

  const started = prev.then(() => {
    if (signal?.aborted) {
      releaseOnce();
      return { aborted: true } as ExclusiveImglyTaskResult<T>;
    }
    let underlying: Promise<T>;
    try {
      underlying = task();
    } catch (err) {
      releaseOnce();
      return Promise.reject(err);
    }
    underlying.then(releaseOnce, releaseOnce);
    return underlying.then((value) => ({ aborted: false, value }));
  });

  if (!signal) {
    return started;
  }

  return new Promise<ExclusiveImglyTaskResult<T>>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      resolve({ aborted: true });
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    started.then(
      (res) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export function parseStudioKeyHexToRgb(
  rawHex?: string | null
): readonly [number, number, number] | null {
  if (typeof rawHex !== 'string') return null;
  const clean = rawHex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      Number.parseInt(clean.slice(1, 3), 16),
      Number.parseInt(clean.slice(3, 5), 16),
      Number.parseInt(clean.slice(5, 7), 16),
    ] as const;
  }
  if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      Number.parseInt(`${clean[1]}${clean[1]}`, 16),
      Number.parseInt(`${clean[2]}${clean[2]}`, 16),
      Number.parseInt(`${clean[3]}${clean[3]}`, 16),
    ] as const;
  }
  return null;
}

function isGreenStudioKeyRgb(r: number, g: number, b: number): boolean {
  return g > r + 12 && g > b + 6;
}

/**
 * Matches vivid studio cobalt key `#4D79B8` (B-R=107, B-G=63) and bright/shaded cobalt bounce
 * without matching cool slate `#94A3B8` (B-R=36, B-G=21) or muted indigo/mid-blue denim.
 */
function isCobaltStudioKeyRgb(r: number, g: number, b: number): boolean {
  return b >= r + 52 && b >= g + 26;
}

function isMauveStudioKeyRgb(r: number, g: number, b: number): boolean {
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  return r >= g + 16 && b >= g + 16 && sat >= 26;
}

/**
 * Returns true when left & right border strips belong to the same vivid chromatic studio key
 * family (e.g. sunlit right wall vs shaded left wall on cobalt #4D79B8, green #5E9C7E, or
 * mauve #8E6F9E) so directional studio lighting is preserved instead of treated as an outlier.
 */
function areBothSameChromaticStudioKey(
  lR: number,
  lG: number,
  lB: number,
  rR: number,
  rG: number,
  rB: number,
  lrDist: number
): boolean {
  if (isCobaltStudioKeyRgb(lR, lG, lB) && isCobaltStudioKeyRgb(rR, rG, rB)) {
    return lrDist <= 175;
  }
  if (isGreenStudioKeyRgb(lR, lG, lB) && isGreenStudioKeyRgb(rR, rG, rB)) {
    return lrDist <= 96;
  }
  if (isMauveStudioKeyRgb(lR, lG, lB) && isMauveStudioKeyRgb(rR, rG, rB)) {
    return lrDist <= 92;
  }
  return false;
}

export interface WebGpuNavigatorLike {
  userAgent?: unknown;
  maxTouchPoints?: unknown;
  userAgentData?: { mobile?: unknown } | null;
  gpu?: { requestAdapter?: () => Promise<unknown | null> } | null;
}

export interface WebGpuWindowLike {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  } | null;
}

export function isDesktopForWebGpu(
  nav?: WebGpuNavigatorLike | null,
  win?: WebGpuWindowLike | null
): boolean {
  if (!nav || typeof nav !== 'object' || !win || typeof win !== 'object') {
    return false;
  }
  const uaData = nav.userAgentData;
  if (
    uaData &&
    typeof uaData === 'object' &&
    'mobile' in uaData &&
    uaData.mobile !== undefined &&
    uaData.mobile !== false
  ) {
    return false;
  }
  if (typeof nav.userAgent !== 'string' || !nav.userAgent.trim()) {
    return false;
  }
  const ua = nav.userAgent;
  if (/iphone|ipad|ipod|android|mobile/i.test(ua)) {
    return false;
  }
  const isChromeOs = /\bcros\b/i.test(ua);
  const isWindows = /windows/i.test(ua);
  const isMacintosh = /macintosh/i.test(ua);
  if (isMacintosh) {
    if (
      typeof nav.maxTouchPoints !== 'number' ||
      !Number.isFinite(nav.maxTouchPoints) ||
      nav.maxTouchPoints > 1
    ) {
      return false;
    }
  } else if (!isWindows && !isChromeOs) {
    // Linux or unknown platform: touch points indicate a tablet/phone in desktop mode.
    if (
      typeof nav.maxTouchPoints !== 'number' ||
      !Number.isFinite(nav.maxTouchPoints) ||
      nav.maxTouchPoints > 0
    ) {
      return false;
    }
  }
  const cap = win.Capacitor;
  if (cap && typeof cap === 'object') {
    try {
      const isNativeFn = typeof cap.isNativePlatform === 'function' ? cap.isNativePlatform : null;
      const getPlatformFn = typeof cap.getPlatform === 'function' ? cap.getPlatform : null;
      if (isNativeFn && isNativeFn.call(cap)) return false;
      if (getPlatformFn && getPlatformFn.call(cap) !== 'web') return false;
      if (!isNativeFn && !getPlatformFn) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function resolvePreferredImglyDevice(options?: {
  hasWebGpu?: boolean;
  webGpuBroken?: boolean;
  isDesktop?: boolean;
}): 'gpu' | 'cpu' {
  if (options?.isDesktop === false) return 'cpu';
  const webGpuBroken = options?.webGpuBroken ?? imglyWebGpuCircuitBroken;
  if (webGpuBroken) return 'cpu';
  if (typeof options?.hasWebGpu === 'boolean') {
    return options.hasWebGpu ? 'gpu' : 'cpu';
  }
  return imglyWebGpuProbeResult === true ? 'gpu' : 'cpu';
}

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function medianOfSortedOrSmall(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const copy = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(copy.length / 2);
  return copy.length % 2 === 1 ? copy[mid] : (copy[mid - 1] + copy[mid]) * 0.5;
}

function resolveImglyPublicPath(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const envBag = ((import.meta as unknown as { env?: Record<string, string | undefined> })?.env ||
    {}) as Record<string, string | undefined>;
  const explicitPath = String(envBag.VITE_IMGLY_PUBLIC_PATH || '').trim();
  if (!explicitPath) {
    return undefined;
  }
  if (/^https?:\/\//i.test(explicitPath)) {
    return explicitPath.endsWith('/') ? explicitPath : `${explicitPath}/`;
  }
  const baseUrl = String(envBag.BASE_URL || '/');
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanRel = explicitPath.replace(/^\/+/, '');
  try {
    const resolved = new URL(`${normalizedBase}${cleanRel}`, window.location.origin).href;
    return resolved.endsWith('/') ? resolved : `${resolved}/`;
  } catch {
    return undefined;
  }
}

async function decodeImageSourceToCanvas(
  imageSource: string | Blob,
  maxDimension = DEFAULT_MAX_DIMENSION,
  signal?: AbortSignal
): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
  if (signal?.aborted) {
    throw createCutoutAbortError(signal, 'before-decode');
  }
  let objectUrl: string | null = null;
  const srcUrl =
    typeof imageSource === 'string'
      ? imageSource
      : (() => {
          objectUrl = URL.createObjectURL(imageSource);
          return objectUrl;
        })();

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      let done = false;
      const finish = () => {
        if (done) return true;
        done = true;
        signal?.removeEventListener('abort', onAbort);
        el.onload = null;
        el.onerror = null;
        return false;
      };
      const onAbort = () => {
        if (finish()) return;
        el.src = '';
        reject(createCutoutAbortError(signal, 'decode'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      if (!srcUrl.startsWith('data:') && !srcUrl.startsWith('blob:')) {
        el.crossOrigin = 'anonymous';
      }
      el.onload = () => {
        if (finish()) return;
        resolve(el);
      };
      el.onerror = () => {
        if (finish()) return;
        reject(new Error('Failed to decode model image for RGBA cutout'));
      };
      el.src = srcUrl;
    });

    if (signal?.aborted) {
      throw createCutoutAbortError(signal, 'before-mask');
    }

    const rawW = img.naturalWidth || img.width || 512;
    const rawH = img.naturalHeight || img.height || 512;
    const safeMax = Math.max(64, Math.min(DEFAULT_MAX_DIMENSION, maxDimension));
    const scale = Math.min(1, safeMax / Math.max(rawW, rawH));
    const targetW = Math.max(1, Math.round(rawW * scale));
    const targetH = Math.max(1, Math.round(rawH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('2D canvas context unavailable for RGBA cutout');
    }
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);
    return { canvas, ctx };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

/**
 * Inspects the 4 canonical corner pixels `(2,2)`, `(w-3,2)`, `(2,h-3)`, `(w-3,h-3)`
 * and returns `true` ONLY when every corner has `alpha <= 15`.
 */
export function areFourCornersTransparent(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  maxOpaqueAlpha = CORNER_ALPHA_OPAQUE_THRESHOLD
): boolean {
  if (w < 1 || h < 1) return true;
  const xL = Math.min(2, w - 1);
  const xR = Math.max(0, w - 3);
  const yT = Math.min(2, h - 1);
  const yB = Math.max(0, h - 3);

  const coords: Array<[number, number]> = [
    [xL, yT],
    [xR, yT],
    [xL, yB],
    [xR, yB],
  ];

  for (const [cx, cy] of coords) {
    const alpha = data[(cy * w + cx) * 4 + 3];
    if (alpha > maxOpaqueAlpha) {
      return false;
    }
  }
  return true;
}

/**
 * Computes the median opaque outer 4% perimeter RGB color prior to `@imgly` background removal
 * so interior enclosed-hole sweeps on non-green studio backdrops retain exact backdrop chroma context.
 */
export function inferOuterPerimeterBackdropRgb(
  data: Uint8ClampedArray,
  w: number,
  h: number
): readonly [number, number, number] | null {
  if (w < 16 || h < 16 || data.length < w * h * 4) return null;

  const borderX = Math.max(1, Math.round(w * 0.04));
  const borderY = Math.max(1, Math.round(h * 0.04));
  const step = Math.max(1, Math.floor(Math.max(w, h) / 64));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (let y = 0; y < h; y += step) {
    const inTopOrBottom = y < borderY || y >= h - borderY;
    const rowOff = y * w;
    for (let x = 0; x < w; x += step) {
      if (!inTopOrBottom && x >= borderX && x < w - borderX) continue;
      const i = (rowOff + x) * 4;
      if (data[i + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) continue;
      rs.push(data[i]);
      gs.push(data[i + 1]);
      bs.push(data[i + 2]);
    }
  }

  if (rs.length < 8) return null;
  return [
    Math.round(medianOfSortedOrSmall(rs, 240)),
    Math.round(medianOfSortedOrSmall(gs, 240)),
    Math.round(medianOfSortedOrSmall(bs, 240)),
  ] as const;
}

interface ScanlineBackdropModel {
  leftR: Float32Array;
  leftG: Float32Array;
  leftB: Float32Array;
  rightR: Float32Array;
  rightG: Float32Array;
  rightB: Float32Array;
  alreadyTransparent: boolean;
  hasCoherentRowBackdrop: boolean;
}

/**
 * Builds a row-by-row (`y = 0..h-1`) scanline background model from the outer 6px left & right
 * border strips. Tracks vertical wall-to-floor studio brightness gradients and sharp horizon lines
 * while rejecting synthetic non-studio 2x2 multi-color test swatches.
 */
function buildScanlineBackdropModel(
  data: Uint8ClampedArray,
  w: number,
  h: number
): ScanlineBackdropModel {
  const leftR = new Float32Array(h);
  const leftG = new Float32Array(h);
  const leftB = new Float32Array(h);
  const rightR = new Float32Array(h);
  const rightG = new Float32Array(h);
  const rightB = new Float32Array(h);

  if (areFourCornersTransparent(data, w, h, CORNER_ALPHA_OPAQUE_THRESHOLD)) {
    let perimeterSamples = 0;
    let perimeterTransparent = 0;
    const stepX = Math.max(1, Math.floor(w / 24));
    const stepY = Math.max(1, Math.floor(h / 24));
    for (let x = 0; x < w; x += stepX) {
      perimeterSamples += 2;
      if (data[x * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) perimeterTransparent += 1;
      if (data[((h - 1) * w + x) * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) {
        perimeterTransparent += 1;
      }
    }
    for (let y = 0; y < h; y += stepY) {
      perimeterSamples += 2;
      if (data[y * w * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) perimeterTransparent += 1;
      if (data[(y * w + (w - 1)) * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) {
        perimeterTransparent += 1;
      }
    }
    if (perimeterSamples > 0 && perimeterTransparent / perimeterSamples >= 0.5) {
      return {
        leftR,
        leftG,
        leftB,
        rightR,
        rightG,
        rightB,
        alreadyTransparent: true,
        hasCoherentRowBackdrop: true,
      };
    }
  }

  const stripW = Math.max(1, Math.min(SCANLINE_BORDER_STRIP_PX, Math.floor(w * 0.12)));
  const rawLR = new Float32Array(h);
  const rawLG = new Float32Array(h);
  const rawLB = new Float32Array(h);
  const rawRR = new Float32Array(h);
  const rawRG = new Float32Array(h);
  const rawRB = new Float32Array(h);
  const validL = new Uint8Array(h);
  const validR = new Uint8Array(h);

  const bufR: number[] = [];
  const bufG: number[] = [];
  const bufB: number[] = [];

  let fallbackR = 148;
  let fallbackG = 163;
  let fallbackB = 184;
  let haveFallback = false;

  for (let y = 0; y < h; y += 1) {
    bufR.length = 0;
    bufG.length = 0;
    bufB.length = 0;
    for (let x = 0; x < stripW; x += 1) {
      const idx = (y * w + x) * 4;
      if (data[idx + 3] > CORNER_ALPHA_OPAQUE_THRESHOLD) {
        bufR.push(data[idx]);
        bufG.push(data[idx + 1]);
        bufB.push(data[idx + 2]);
      }
    }
    if (bufR.length > 0) {
      rawLR[y] = medianOfSortedOrSmall(bufR, fallbackR);
      rawLG[y] = medianOfSortedOrSmall(bufG, fallbackG);
      rawLB[y] = medianOfSortedOrSmall(bufB, fallbackB);
      validL[y] = 1;
      if (!haveFallback) {
        fallbackR = rawLR[y];
        fallbackG = rawLG[y];
        fallbackB = rawLB[y];
        haveFallback = true;
      }
    }

    bufR.length = 0;
    bufG.length = 0;
    bufB.length = 0;
    for (let x = Math.max(0, w - stripW); x < w; x += 1) {
      const idx = (y * w + x) * 4;
      if (data[idx + 3] > CORNER_ALPHA_OPAQUE_THRESHOLD) {
        bufR.push(data[idx]);
        bufG.push(data[idx + 1]);
        bufB.push(data[idx + 2]);
      }
    }
    if (bufR.length > 0) {
      rawRR[y] = medianOfSortedOrSmall(bufR, fallbackR);
      rawRG[y] = medianOfSortedOrSmall(bufG, fallbackG);
      rawRB[y] = medianOfSortedOrSmall(bufB, fallbackB);
      validR[y] = 1;
      if (!haveFallback) {
        fallbackR = rawRR[y];
        fallbackG = rawRG[y];
        fallbackB = rawRB[y];
        haveFallback = true;
      }
    }
  }

  // Fill any transparent border rows from nearest valid scanline
  let lastLR = fallbackR;
  let lastLG = fallbackG;
  let lastLB = fallbackB;
  let lastRR = fallbackR;
  let lastRG = fallbackG;
  let lastRB = fallbackB;
  for (let y = 0; y < h; y += 1) {
    if (validL[y]) {
      lastLR = rawLR[y];
      lastLG = rawLG[y];
      lastLB = rawLB[y];
    } else if (validR[y]) {
      rawLR[y] = rawRR[y];
      rawLG[y] = rawRG[y];
      rawLB[y] = rawRB[y];
    } else {
      rawLR[y] = lastLR;
      rawLG[y] = lastLG;
      rawLB[y] = lastLB;
    }

    if (validR[y]) {
      lastRR = rawRR[y];
      lastRG = rawRG[y];
      lastRB = rawRB[y];
    } else if (validL[y]) {
      rawRR[y] = rawLR[y];
      rawRG[y] = rawLG[y];
      rawRB[y] = rawLB[y];
    } else {
      rawRR[y] = lastRR;
      rawRG[y] = lastRG;
      rawRB[y] = lastRB;
    }
  }

  // Verify horizontal scanline coherence: in a studio backdrop (even with a sharp horizontal
  // wall-to-floor horizon step or strong directional key light!), left & right borders at the
  // same row share either close luminance (lrDist <= 52) or the exact same chromatic studio key hue,
  // whereas an un-sliced 2x2 multi-color synthetic quadrant swatch has discontinuous L/R hue jumps everywhere.
  let coherentRows = 0;
  for (let y = 0; y < h; y += 1) {
    const lrDist = Math.hypot(rawLR[y] - rawRR[y], rawLG[y] - rawRG[y], rawLB[y] - rawRB[y]);
    if (
      lrDist <= 52 ||
      areBothSameChromaticStudioKey(
        rawLR[y],
        rawLG[y],
        rawLB[y],
        rawRR[y],
        rawRG[y],
        rawRB[y],
        lrDist
      )
    ) {
      coherentRows += 1;
    }
  }
  const coherentFraction = h > 0 ? coherentRows / h : 0;

  // Also check if top-half border has a sharp vertical seam in the middle of X (e.g. un-sliced 2x2 grid)
  const midX = Math.floor(w / 2);
  let verticalCenterSeamHits = 0;
  const seamSampleRows = Math.min(16, h);
  for (let s = 0; s < seamSampleRows; s += 1) {
    const sy = Math.min(h - 1, Math.floor(((s + 0.5) * h) / seamSampleRows));
    if (midX >= 2 && midX < w - 2) {
      const iL = (sy * w + (midX - 1)) * 4;
      const iR = (sy * w + midX) * 4;
      const jump = Math.hypot(
        data[iL] - data[iR],
        data[iL + 1] - data[iR + 1],
        data[iL + 2] - data[iR + 2]
      );
      const stepOuter = Math.hypot(
        data[iL] - data[(sy * w + Math.max(0, midX - 2)) * 4],
        data[iL + 1] - data[(sy * w + Math.max(0, midX - 2)) * 4 + 1],
        data[iL + 2] - data[(sy * w + Math.max(0, midX - 2)) * 4 + 2]
      );
      if (jump >= 26 && stepOuter <= 4) {
        verticalCenterSeamHits += 1;
      }
    }
  }
  const isUnslicedColorGrid = seamSampleRows >= 8 && verticalCenterSeamHits / seamSampleRows >= 0.75;

  // Reject isolated border outliers (e.g., an umbrella tip or sleeve touching 1 side border on a few rows)
  // while preserving legitimate directional lighting across left/right studio walls, then apply a
  // 5-tap vertical median filter (preserves sharp horizontal floor seams 100% intact!).
  const anchorTopR = (rawLR[Math.min(2, h - 1)] + rawRR[Math.min(2, h - 1)]) * 0.5;
  const anchorTopG = (rawLG[Math.min(2, h - 1)] + rawRG[Math.min(2, h - 1)]) * 0.5;
  const anchorTopB = (rawLB[Math.min(2, h - 1)] + rawRB[Math.min(2, h - 1)]) * 0.5;
  const anchorBotR = (rawLR[Math.max(0, h - 3)] + rawRR[Math.max(0, h - 3)]) * 0.5;
  const anchorBotG = (rawLG[Math.max(0, h - 3)] + rawRG[Math.max(0, h - 3)]) * 0.5;
  const anchorBotB = (rawLB[Math.max(0, h - 3)] + rawRB[Math.max(0, h - 3)]) * 0.5;

  for (let y = 0; y < h; y += 1) {
    const lrDist = Math.hypot(rawLR[y] - rawRR[y], rawLG[y] - rawRG[y], rawLB[y] - rawRB[y]);
    if (lrDist > 46) {
      if (
        areBothSameChromaticStudioKey(
          rawLR[y],
          rawLG[y],
          rawLB[y],
          rawRR[y],
          rawRG[y],
          rawRB[y],
          lrDist
        )
      ) {
        continue;
      }
      const refR = y < h * 0.65 ? anchorTopR : anchorBotR;
      const refG = y < h * 0.65 ? anchorTopG : anchorBotG;
      const refB = y < h * 0.65 ? anchorTopB : anchorBotB;

      const leftMatchesKey = matchesChromaticStudioKeyPixel(
        rawLR[y],
        rawLG[y],
        rawLB[y],
        refR,
        refG,
        refB,
        175,
        96
      );
      const rightMatchesKey = matchesChromaticStudioKeyPixel(
        rawRR[y],
        rawRG[y],
        rawRB[y],
        refR,
        refG,
        refB,
        175,
        96
      );
      const distL = Math.hypot(rawLR[y] - refR, rawLG[y] - refG, rawLB[y] - refB);
      const distR = Math.hypot(rawRR[y] - refR, rawRG[y] - refG, rawRB[y] - refB);
      const keepLeft = leftMatchesKey !== rightMatchesKey ? leftMatchesKey : distL <= distR;
      if (keepLeft) {
        rawRR[y] = rawLR[y];
        rawRG[y] = rawLG[y];
        rawRB[y] = rawLB[y];
      } else {
        rawLR[y] = rawRR[y];
        rawLG[y] = rawRG[y];
        rawLB[y] = rawRB[y];
      }
    }
  }

  const win = 2;
  const medBuf: number[] = [];
  const smoothChannel = (src: Float32Array, dst: Float32Array) => {
    for (let y = 0; y < h; y += 1) {
      medBuf.length = 0;
      const y0 = Math.max(0, y - win);
      const y1 = Math.min(h - 1, y + win);
      for (let yy = y0; yy <= y1; yy += 1) {
        medBuf.push(src[yy]);
      }
      dst[y] = medianOfSortedOrSmall(medBuf, src[y]);
    }
  };

  smoothChannel(rawLR, leftR);
  smoothChannel(rawLG, leftG);
  smoothChannel(rawLB, leftB);
  smoothChannel(rawRR, rightR);
  smoothChannel(rawRG, rightG);
  smoothChannel(rawRB, rightB);

  return {
    leftR,
    leftG,
    leftB,
    rightR,
    rightG,
    rightB,
    alreadyTransparent: false,
    hasCoherentRowBackdrop: coherentFraction >= 0.45 && !isUnslicedColorGrid,
  };
}

export interface ForegroundProjection {
  /** Fraction of the foreground color present in the pixel along the `bg → fg` line. */
  rawProj: number;
  /** Squared distance of the pixel from the `bg → fg` line (lower = better explained). */
  perpSq: number;
  /** Squared length of the `bg → fg` vector. */
  fgBgSq: number;
}

/**
 * Sampling-based matting helper: projects pixel `P` onto every `bg → fg_k` line formed by the
 * interior foreground candidates (`candidates`, packed RGB triplets) and returns the projection
 * of the candidate that best explains `P` (smallest perpendicular residual, then highest proj).
 * A single averaged foreground color is not used, because skin bordering a garment mixes both
 * colors and makes opaque skin look like a semi-transparent blend with the backdrop (Issue #30).
 * Candidates closer than 25 RGB units to the backdrop are ignored (`fgBgSq < 625`).
 */
export function resolveBestForegroundProjection(
  r: number,
  g: number,
  b: number,
  bgR: number,
  bgG: number,
  bgB: number,
  candidates: ArrayLike<number>,
  count: number
): ForegroundProjection | null {
  const vPxR = r - bgR;
  const vPxG = g - bgG;
  const vPxB = b - bgB;
  const distSq = vPxR * vPxR + vPxG * vPxG + vPxB * vPxB;
  let best: ForegroundProjection | null = null;
  const safeCount = Math.max(0, Math.min(count, Math.floor(candidates.length / 3)));
  for (let k = 0; k < safeCount; k += 1) {
    const vFgR = candidates[k * 3] - bgR;
    const vFgG = candidates[k * 3 + 1] - bgG;
    const vFgB = candidates[k * 3 + 2] - bgB;
    const fgBgSq = vFgR * vFgR + vFgG * vFgG + vFgB * vFgB;
    if (fgBgSq < 625) continue;
    const rawProj = (vPxR * vFgR + vPxG * vFgG + vPxB * vFgB) / fgBgSq;
    if (rawProj < 0) continue;
    const perpSq = Math.max(0, distSq - rawProj * rawProj * fgBgSq);
    if (
      !best ||
      perpSq < best.perpSq - 1e-6 ||
      (Math.abs(perpSq - best.perpSq) <= 1e-6 && rawProj > best.rawProj)
    ) {
      best = { rawProj, perpSq, fgBgSq };
    }
  }
  return best;
}

/**
 * Broad human skin chromaticity locus (MST 1–10, warm/olive/deep). Neutral greys (`R ≈ B`) and
 * blue/green/purple hues are excluded.
 */
export function isHumanSkinToneRgb(r: number, g: number, b: number): boolean {
  return r >= 36 && r >= g - 2 && g >= b - 6 && r - b >= 8 && r - b <= 150;
}

const SKIN_PLATEAU_COLOR_TOL_SQ = 10 * 10;
const PLATEAU_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Detects a solid skin plateau on the 1–2px matting ring: the pixel is skin-toned and the color
 * continues unchanged along the edge normal (inward neighbor for ring 1, or the ring-1 neighbor
 * that touches the backdrop for ring 2). Real anti-aliased blends change color along the normal,
 * so they are never treated as plateaus and keep their soft alpha.
 */
function isSolidSkinPlateauPixel(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  bgMask: Uint8Array,
  edgeRing: Uint8Array,
  cBgR: number,
  cBgG: number,
  cBgB: number,
  minBgDist: number
): boolean {
  const p = y * w + x;
  const i = p * 4;
  const r = d[i];
  const g = d[i + 1];
  const b = d[i + 2];
  if (!isHumanSkinToneRgb(r, g, b)) return false;
  if (Math.hypot(r - cBgR, g - cBgG, b - cBgB) < minBgDist) return false;

  const minBgDistSq = minBgDist * minBgDist;
  const inBounds = (xx: number, yy: number) => xx >= 0 && yy >= 0 && xx < w && yy < h;
  const sameSolidColor = (q: number) => {
    if (bgMask[q] || d[q * 4 + 3] <= 200) return false;
    const qi = q * 4;
    const dBgR = d[qi] - cBgR;
    const dBgG = d[qi + 1] - cBgG;
    const dBgB = d[qi + 2] - cBgB;
    if (dBgR * dBgR + dBgG * dBgG + dBgB * dBgB < minBgDistSq) return false;
    const dr = d[qi] - r;
    const dg = d[qi + 1] - g;
    const db = d[qi + 2] - b;
    return dr * dr + dg * dg + db * db <= SKIN_PLATEAU_COLOR_TOL_SQ;
  };

  for (const [dx, dy] of PLATEAU_DIRS) {
    const ox = x + dx;
    const oy = y + dy;
    if (!inBounds(ox, oy)) continue;
    const o = oy * w + ox;
    const ix = x - dx;
    const iy = y - dy;
    if (bgMask[o]) {
      // Ring 1: backdrop on one side, identical skin directly inward.
      if (inBounds(ix, iy) && sameSolidColor(iy * w + ix)) return true;
      continue;
    }
    if (edgeRing[p] === 2 && edgeRing[o] === 1 && sameSolidColor(o)) {
      // Ring 2: identical ring-1 skin neighbor that itself touches the backdrop further out.
      const fx = ox + dx;
      const fy = oy + dy;
      if (inBounds(fx, fy) && bgMask[fy * w + fx]) return true;
      if (inBounds(ix, iy) && sameSolidColor(iy * w + ix)) return true;
    }
  }
  return false;
}

/**
 * Computes 3x3 Sobel gradient magnitude on background-residual RGB (`pixel(x,y) - expectedBg(x,y)`).
 * Because horizontal studio wall-to-floor horizon lines exist in `expectedBg(x,y)` as well, their
 * residual gradient is ~0 (allowing BFS to erase the studio floor cleanly), whereas true foreground
 * contours (white shirts, white sneakers, umbrella canopies, hats) create strong Sobel barriers!
 */
function computeResidualSobelBarrier(
  resR: Float32Array,
  resG: Float32Array,
  resB: Float32Array,
  w: number,
  h: number
): Float32Array {
  const sobel = new Float32Array(w * h);
  if (w < 3 || h < 3) return sobel;

  for (let y = 1; y < h - 1; y += 1) {
    const rowPrev = (y - 1) * w;
    const rowCur = y * w;
    const rowNext = (y + 1) * w;
    for (let x = 1; x < w - 1; x += 1) {
      const tl = rowPrev + x - 1;
      const tc = rowPrev + x;
      const tr = rowPrev + x + 1;
      const ml = rowCur + x - 1;
      const mr = rowCur + x + 1;
      const bl = rowNext + x - 1;
      const bc = rowNext + x;
      const br = rowNext + x + 1;

      const gxR = (-resR[tl] + resR[tr] - 2 * resR[ml] + 2 * resR[mr] - resR[bl] + resR[br]) * 0.25;
      const gyR = (-resR[tl] - 2 * resR[tc] - resR[tr] + resR[bl] + 2 * resR[bc] + resR[br]) * 0.25;

      const gxG = (-resG[tl] + resG[tr] - 2 * resG[ml] + 2 * resG[mr] - resG[bl] + resG[br]) * 0.25;
      const gyG = (-resG[tl] - 2 * resG[tc] - resG[tr] + resG[bl] + 2 * resG[bc] + resG[br]) * 0.25;

      const gxB = (-resB[tl] + resB[tr] - 2 * resB[ml] + 2 * resB[mr] - resB[bl] + resB[br]) * 0.25;
      const gyB = (-resB[tl] - 2 * resB[tc] - resB[tr] + resB[bl] + 2 * resB[bc] + resB[br]) * 0.25;

      const magR = Math.hypot(gxR, gyR);
      const magG = Math.hypot(gxG, gyG);
      const magB = Math.hypot(gxB, gyB);
      sobel[rowCur + x] = Math.max(magR, magG, magB);
    }
  }
  return sobel;
}

export interface ChromaticProjectionMetrics {
  bgSat: number;
  bgChromaMag: number;
  isChromaticKey: boolean;
  projRatio: number;
  perpChroma: number;
  maxPerpAllowed: number;
}

function isChromaticStudioBackdropRgb(eR: number, eG: number, eB: number): boolean {
  const bgSat = Math.max(eR, eG, eB) - Math.min(eR, eG, eB);
  return (
    (eG > eR + 12 && eG > eB + 6) ||
    (eB > eR + 14 && bgSat >= 24) ||
    (eR > eG + 12 && eB > eG + 12 && bgSat >= 24) ||
    (eR > eG + 12 && eG > eB + 8 && bgSat >= 28)
  );
}

/**
 * Projects a pixel's zero-mean chroma vector `C_p = P - mean(P)` onto the backdrop's
 * zero-mean chroma vector `C_bg = B - mean(B)`:
 * - `projRatio = (C_p · C_bg) / ||C_bg||^2` (~1.0 for pure/shaded studio backdrop, ~0.0 for neutral grey, < 0 for opposite hue)
 * - `perpChroma = ||C_p - projRatio * C_bg||_2` (large for orthogonal hues such as blue denim on green key)
 *
 * Muted chromatic studio keys (`#5E9C7E`, `#62937E`, `#94A3B8`, `#8E6F9E`, `#B38368`) sit only
 * 25–44 Euclidean RGB units from the neutral grey axis (`R = G = B`), so pure RGB spheres (`tol=38`)
 * invade grey sweatpants, hoodies, and shaded neutral folds. Requiring chromatic projection alignment
 * keeps neutral/shaded garments 100% intact while preserving clean studio-key cutout & hole removal.
 */
export function computeChromaticProjection(
  r: number,
  g: number,
  b: number,
  eR: number,
  eG: number,
  eB: number
): ChromaticProjectionMetrics {
  const bgSat = Math.max(eR, eG, eB) - Math.min(eR, eG, eB);
  const bgMean = (eR + eG + eB) / 3;
  const cBgR = eR - bgMean;
  const cBgG = eG - bgMean;
  const cBgB = eB - bgMean;
  const bgChromaSq = cBgR * cBgR + cBgG * cBgG + cBgB * cBgB;
  const bgChromaMag = Math.sqrt(bgChromaSq);
  const isChromaticKey = isChromaticStudioBackdropRgb(eR, eG, eB) && bgChromaSq >= 324;
  if (!isChromaticKey) {
    return {
      bgSat,
      bgChromaMag,
      isChromaticKey: false,
      projRatio: 1,
      perpChroma: 0,
      maxPerpAllowed: 999,
    };
  }
  const pxMean = (r + g + b) / 3;
  const cPxR = r - pxMean;
  const cPxG = g - pxMean;
  const cPxB = b - pxMean;
  const projRatio = (cPxR * cBgR + cPxG * cBgG + cPxB * cBgB) / bgChromaSq;
  const perpR = cPxR - projRatio * cBgR;
  const perpG = cPxG - projRatio * cBgG;
  const perpB = cPxB - projRatio * cBgB;
  const perpChroma = Math.hypot(perpR, perpG, perpB);
  const maxPerpAllowed = Math.max(11, bgChromaMag * 0.34);
  return {
    bgSat,
    bgChromaMag,
    isChromaticKey: true,
    projRatio,
    perpChroma,
    maxPerpAllowed,
  };
}

/**
 * Checks whether `(r, g, b)` is a bright or shaded studio-lighting variant of a vivid chromatic
 * backdrop key (`#4D79B8` cobalt, `#5E9C7E` green, `#8E6F9E` mauve) while strictly protecting
 * pure whites, deep blacks, human skin tones, and blue denim on green backdrops.
 */
function matchesChromaticStudioKeyPixel(
  r: number,
  g: number,
  b: number,
  refR: number,
  refG: number,
  refB: number,
  maxCobaltDist = 165,
  maxOtherDist = 84
): boolean {
  const isCobalt = isCobaltStudioKeyRgb(refR, refG, refB);
  const isGreen = isGreenStudioKeyRgb(refR, refG, refB);
  const isMauve = isMauveStudioKeyRgb(refR, refG, refB);
  if (!isCobalt && !isGreen && !isMauve) return false;

  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  if ((lum >= 224 && sat <= 24) || lum <= 36) return false;
  if (r > g && g >= b - 3 && r - b >= 14 && r >= 68) return false;

  const bgDist = Math.hypot(r - refR, g - refG, b - refB);
  const chroma = computeChromaticProjection(r, g, b, refR, refG, refB);
  if (!chroma.isChromaticKey) return false;

  if (isCobalt) {
    return (
      b >= r + 52 &&
      b >= g + 26 &&
      chroma.projRatio >= 0.44 &&
      chroma.perpChroma <= Math.min(18, chroma.maxPerpAllowed * 1.15) &&
      bgDist <= maxCobaltDist
    );
  }
  if (isGreen) {
    if (b >= g - 4 && b >= r + 14) return false;
    return (
      g >= r + 14 &&
      g >= b + 8 &&
      chroma.projRatio >= 0.5 &&
      chroma.perpChroma <= Math.min(12, chroma.maxPerpAllowed) &&
      bgDist <= maxOtherDist
    );
  }
  return (
    r >= g + 14 &&
    b >= g + 14 &&
    chroma.projRatio >= 0.5 &&
    chroma.perpChroma <= Math.min(12, chroma.maxPerpAllowed) &&
    bgDist <= maxOtherDist
  );
}

/**
 * Purges topologically enclosed studio-backdrop islands (e.g., under an open umbrella canopy
 * between the shaft and head/shoulder, between bent arms and torso, between legs/ankles, or inside
 * bag handles/straps) while strictly protecting skin tones (MST 1–10), eye sclera, dark hair/coats,
 * white snow/shirts, and textured grey garments.
 *
 * Returns the number of newly purged interior background pixels (`bgMask[p]` set from `0` to `2`).
 */
const KNOWN_STUDIO_KEY_RGBS: ReadonlyArray<readonly [number, number, number]> = [
  [148, 163, 184], // #94A3B8 cool slate
  [94, 156, 126],  // #5E9C7E sage matte green
  [179, 131, 104], // #B38368 legacy warm terracotta (retired for new renders, supported for legacy cache)
  [142, 111, 158], // #8E6F9E muted plum
  [77, 121, 184],  // #4D79B8 studio cobalt blue (skin-orthogonal)
];

function detectDominantInteriorStudioKeyRgb(
  d: Uint8ClampedArray,
  w: number,
  h: number
): { rgb: readonly [number, number, number]; detected: boolean } {
  const nPx = w * h;
  const step = Math.max(1, Math.floor(Math.sqrt(nPx / 16384)));
  let opaqueSamples = 0;
  let greenKeySamples = 0;
  let slateKeySamples = 0;
  let plumKeySamples = 0;
  let cobaltKeySamples = 0;
  let terraKeySamples = 0;

  for (let y = 0; y < h; y += step) {
    const rowOff = y * w;
    for (let x = 0; x < w; x += step) {
      const i = (rowOff + x) * 4;
      if (d[i + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) continue;
      opaqueSamples += 1;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];

      const inCentralNeckOrChestBand =
        Math.abs(x - w * 0.5) <= w * 0.16 && y >= h * 0.04 && y <= h * 0.46;

      if (g > r + 8 && g > b + 4 && b >= r && Math.hypot(r - 94, g - 156, b - 126) <= 68) {
        greenKeySamples += 1;
      } else if (
        !inCentralNeckOrChestBand &&
        isCobaltStudioKeyRgb(r, g, b) &&
        (Math.hypot(r - 77, g - 121, b - 184) <= 98 || (b >= 145 && b >= r + 58 && b >= g + 30))
      ) {
        cobaltKeySamples += 1;
      } else if (
        !inCentralNeckOrChestBand &&
        b > r + 10 &&
        Math.hypot(r - 148, g - 163, b - 184) <= 14
      ) {
        slateKeySamples += 1;
      } else if (
        !inCentralNeckOrChestBand &&
        r > g + 8 &&
        b > g + 8 &&
        Math.hypot(r - 142, g - 111, b - 158) <= 24
      ) {
        plumKeySamples += 1;
      } else if (
        !inCentralNeckOrChestBand &&
        r > g + 10 &&
        g > b + 8 &&
        Math.hypot(r - 179, g - 131, b - 104) <= 18
      ) {
        terraKeySamples += 1;
      }
    }
  }

  const maxPocketSamples = Math.max(8, Math.round(opaqueSamples * 0.24));
  const maxCobaltPocketSamples = Math.max(6, Math.round(opaqueSamples * 0.14));
  if (greenKeySamples >= 4 && greenKeySamples <= maxPocketSamples) {
    return { rgb: KNOWN_STUDIO_KEY_RGBS[1], detected: true }; // #5E9C7E
  }
  if (cobaltKeySamples >= 2 && cobaltKeySamples <= maxCobaltPocketSamples) {
    return { rgb: KNOWN_STUDIO_KEY_RGBS[4], detected: true }; // #4D79B8
  }
  if (slateKeySamples >= 4 && slateKeySamples <= maxPocketSamples) {
    return { rgb: KNOWN_STUDIO_KEY_RGBS[0], detected: true }; // #94A3B8
  }
  if (plumKeySamples >= 4 && plumKeySamples <= maxPocketSamples) {
    return { rgb: KNOWN_STUDIO_KEY_RGBS[3], detected: true }; // #8E6F9E
  }
  if (
    terraKeySamples >= 4 &&
    terraKeySamples <= maxPocketSamples &&
    greenKeySamples < 4 &&
    cobaltKeySamples < 4 &&
    slateKeySamples < 4
  ) {
    return { rgb: KNOWN_STUDIO_KEY_RGBS[2], detected: true }; // #B38368
  }
  return { rgb: KNOWN_STUDIO_KEY_RGBS[0], detected: false };
}

function purgeEnclosedBackdropHoles(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  bgMask: Uint8Array,
  expRArr: Float32Array,
  expGArr: Float32Array,
  expBArr: Float32Array,
  tolerance: number
): number {
  const nPx = w * h;
  if (nPx < 256) return 0;

  let subjectTopY = h;
  let subjectBottomY = -1;
  let subjectMinX = w;
  let subjectMaxX = -1;
  for (let p = 0; p < nPx; p += 1) {
    if (bgMask[p]) continue;
    if (d[p * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) continue;
    const x = p % w;
    const y = (p - x) / w;
    if (y < subjectTopY) subjectTopY = y;
    if (y > subjectBottomY) subjectBottomY = y;
    if (x < subjectMinX) subjectMinX = x;
    if (x > subjectMaxX) subjectMaxX = x;
  }
  if (subjectBottomY < subjectTopY) return 0;
  const subjectHeight = Math.max(1, subjectBottomY - subjectTopY);
  const subjectWidth = Math.max(1, subjectMaxX - subjectMinX);
  const subjectMidX = (subjectMinX + subjectMaxX) * 0.5;
  const subjectFootwearBandY = subjectTopY + 0.78 * subjectHeight;
  const canvasFootwearBandY = h * 0.78;

  // Measure torso-only span width & horizontal center separately from a wide overhead umbrella dome so torso
  // guards do not shield empty air under an off-center canopy beside the head/shoulders.
  const torsoSpans: number[] = [];
  const torsoCenters: number[] = [];
  let maxTop24Span = 0;
  const top24LimitY = subjectTopY + 0.24 * subjectHeight;
  const torsoScanY0 = Math.round(subjectTopY + 0.4 * subjectHeight);
  const torsoScanY1 = Math.round(subjectTopY + 0.74 * subjectHeight);
  for (let y = subjectTopY; y <= subjectBottomY; y += 2) {
    const rOff = y * w;
    let rMin = w;
    let rMax = -1;
    for (let x = subjectMinX; x <= subjectMaxX; x += 1) {
      const p = rOff + x;
      if (!bgMask[p] && d[p * 4 + 3] > CORNER_ALPHA_OPAQUE_THRESHOLD) {
        if (x < rMin) rMin = x;
        if (x > rMax) rMax = x;
      }
    }
    if (rMax >= rMin) {
      const span = rMax - rMin + 1;
      if (y <= top24LimitY && span > maxTop24Span) {
        maxTop24Span = span;
      }
      if (y >= torsoScanY0 && y <= torsoScanY1) {
        torsoSpans.push(span);
        torsoCenters.push((rMin + rMax) * 0.5);
      }
    }
  }
  const torsoMidWidth = medianOfSortedOrSmall(torsoSpans, subjectWidth);
  const torsoCenterX = medianOfSortedOrSmall(torsoCenters, subjectMidX);
  const hasOverheadUmbrella =
    torsoMidWidth >= 12 && maxTop24Span >= Math.max(torsoMidWidth * 1.32, w * 0.34);

  const holePixelTol = Math.min(28, Math.max(18, tolerance * 0.72));
  const candidate = new Uint8Array(nPx);
  let candidateTotal = 0;

  for (let p = 0; p < nPx; p += 1) {
    if (bgMask[p]) continue;
    const i = p * 4;
    if (d[i + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) continue;

    const pxX = p % w;
    const pxY = (p - pxX) / w;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const eR = expRArr[p];
    const eG = expGArr[p];
    const eB = expBArr[p];

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const expLum = Math.max(1, 0.299 * eR + 0.587 * eG + 0.114 * eB);
    const expSat = Math.max(eR, eG, eB) - Math.min(eR, eG, eB);
    const chroma = computeChromaticProjection(r, g, b, eR, eG, eB);
    const isChromaticGreenKey = eG > eR + 12 && eG > eB + 6;
    const isChromaticStudioKey = chroma.isChromaticKey;

    // Guard 1A: Protect pure neutral highlights (white shirts, sneakers, snow crystals, eye sclera)
    // and deep darks (obsidian coats, dark hair, pupils) against mid-tone studio backdrops.
    const pxSat = Math.max(r, g, b) - Math.min(r, g, b);
    if (expLum >= 58 && expLum <= 212) {
      if ((lum >= 220 && pxSat <= 26) || lum <= 44) continue;
    }

    // Zone flag for negative-space pockets trapped under an open umbrella canopy beside head/shoulders
    const inUmbrellaUnderCanopyZone =
      hasOverheadUmbrella &&
      pxY >= subjectTopY + 0.04 * subjectHeight &&
      pxY <= subjectTopY + 0.42 * subjectHeight &&
      Math.abs(pxX - torsoCenterX) > torsoMidWidth * 0.15;
    const bgDist = Math.hypot(r - eR, g - eG, b - eB);

    // Guard 1B: Protect human skin chromaticity locus (MST 1–10 warm/peach/tan/olive/melanin)
    // AND warm cream/ivory/beige garments unless the pocket is inside an under-canopy sky cavity
    // closely matching the studio backdrop (e.g. warm-stone #D8CFC4 or shaded cavity beneath dome).
    const backdropIsWarm = eR > eG + 8 && eG > eB + 8 && eR - eB >= 24;
    const safeLum = Math.max(1, lum);
    const umbChromaDist = inUmbrellaUnderCanopyZone
      ? Math.hypot(
          r / safeLum - eR / expLum,
          g / safeLum - eG / expLum,
          b / safeLum - eB / expLum
        )
      : 1;
    const bypassWarmGuardForUmbrella =
      inUmbrellaUnderCanopyZone &&
      (bgDist <= 14 ||
        (bgDist <= 22 && r - b <= 22) ||
        (bgDist <= 48 &&
          umbChromaDist <= 0.048 &&
          Math.abs(r - b - (eR - eB)) <= 12 &&
          r - b <= 28));
    const inAnatomicalFaceCoreBand =
      !inUmbrellaUnderCanopyZone &&
      pxY >= subjectTopY + 0.01 * subjectHeight &&
      pxY <= subjectTopY + 0.28 * subjectHeight &&
      Math.abs(pxX - torsoCenterX) <= Math.max(subjectWidth * 0.28, torsoMidWidth * 0.55);
    const isHumanSkinTone = r > g && g >= b - 3 && r - b >= 14 && r >= 68;
    if (inAnatomicalFaceCoreBand && isHumanSkinTone && !bypassWarmGuardForUmbrella && bgDist > 11) {
      continue;
    }
    if (!backdropIsWarm && !bypassWarmGuardForUmbrella) {
      if (isHumanSkinTone) continue;
      if (r > b + 16 && g > b + 8 && lum < 155) continue;
      if (eB >= eR && r > b + 8 && g >= b + 4 && lum >= 165) continue;
      if (eB >= eR + 6 && r >= b && g >= b - 2 && lum >= 120) continue;
    }

    // Guard 1C: On non-chromatic neutral studio walls, the center chest/neck/torso core never
    // contains hollow air holes—use torsoMidWidth + torsoCenterX so overhead umbrellas never shield side air cavities.
    const inNeutralTorsoCore =
      !isChromaticStudioKey &&
      pxY >= subjectTopY + (hasOverheadUmbrella ? 0.26 : 0.12) * subjectHeight &&
      pxY <= subjectTopY + 0.54 * subjectHeight &&
      Math.abs(pxX - torsoCenterX) <= torsoMidWidth * 0.36;
    if (inNeutralTorsoCore) continue;

    // Guard 1D: On non-green studio keys (e.g. cool slate #94A3B8), protect shaded upper-body
    // sleeves (0 deg right sleeve) and upper-chest shirts/knitwear (45 deg chest) whose muted
    // cool shadows have lum <= 124 unless they are an exact match to the studio key or under-canopy sky.
    const inUpperGarmentBand =
      pxY >= subjectTopY + 0.12 * subjectHeight &&
      pxY <= subjectTopY + 0.56 * subjectHeight;
    if (
      inUpperGarmentBand &&
      !isChromaticGreenKey &&
      !inUmbrellaUnderCanopyZone &&
      lum <= 124 &&
      bgDist > 12
    ) {
      continue;
    }

    // Guard 1E: Protect central anatomical neck/turtleneck/collar/sternum column against non-green keys
    const inNeckCollarColumn =
      !isChromaticGreenKey &&
      pxY >= subjectTopY + 0.08 * subjectHeight &&
      pxY <= subjectTopY + 0.36 * subjectHeight &&
      Math.abs(pxX - torsoCenterX) <= Math.min(subjectWidth, torsoMidWidth) * 0.13;
    if (inNeckCollarColumn && bgDist > 4) {
      continue;
    }

    const inCentralLegCleftZone =
      pxY >= subjectTopY + 0.48 * subjectHeight &&
      pxY <= subjectTopY + 0.96 * subjectHeight &&
      Math.abs(pxX - torsoCenterX) <= torsoMidWidth * 0.22;
    const inOffCenterLowerGarmentLeg =
      pxY >= subjectTopY + 0.46 * subjectHeight &&
      Math.abs(pxX - torsoCenterX) > torsoMidWidth * 0.22;

    // Guard 1F: Protect blue/indigo/sky denim and neutral/grey fabrics on chromatic studio keys,
    // and never punch non-vivid backdrop holes inside off-center left/right pant legs.
    const isChromaticCobaltKey = isCobaltStudioKeyRgb(eR, eG, eB);
    const isChromaticMauveKey = isMauveStudioKeyRgb(eR, eG, eB);
    const passesChromaticCandidateGuard =
      !isChromaticStudioKey ||
      bgDist <= 10 ||
      (chroma.projRatio >= 0.48 && chroma.perpChroma <= chroma.maxPerpAllowed);
    const isStrongGreenBackdropPixel =
      isChromaticGreenKey &&
      g >= r + 14 &&
      g >= b + 8 &&
      chroma.projRatio >= 0.54 &&
      chroma.perpChroma <= Math.min(9.5, chroma.maxPerpAllowed) &&
      bgDist <= 28;
    const isStrongCobaltBackdropPixel =
      isChromaticCobaltKey &&
      b >= r + 42 &&
      b >= g + 20 &&
      chroma.projRatio >= 0.44 &&
      chroma.perpChroma <= Math.min(18, chroma.maxPerpAllowed * 1.15) &&
      bgDist <= 185;
    const isStrongMauveBackdropPixel =
      isChromaticMauveKey &&
      r >= g + 14 &&
      b >= g + 14 &&
      chroma.projRatio >= 0.52 &&
      chroma.perpChroma <= Math.min(11, chroma.maxPerpAllowed) &&
      bgDist <= 68;
    const isStrongChromaticBackdropPixel =
      isStrongGreenBackdropPixel || isStrongCobaltBackdropPixel || isStrongMauveBackdropPixel;

    if (isChromaticGreenKey && b >= g - 4 && b >= r + 14) {
      continue;
    }
    if (inOffCenterLowerGarmentLeg && !isStrongChromaticBackdropPixel && bgDist > 18) {
      continue;
    }

    const inNeutralLegCleftBand =
      !isChromaticStudioKey &&
      inCentralLegCleftZone &&
      !(eB >= eR + 6 && r >= b);

    const effectiveHoleTol = inUmbrellaUnderCanopyZone
      ? Math.min(28, holePixelTol)
      : isStrongCobaltBackdropPixel
        ? 185
        : isStrongMauveBackdropPixel
          ? 68
          : inOffCenterLowerGarmentLeg
            ? isStrongGreenBackdropPixel
              ? 28
              : 16
            : isChromaticStudioKey
              ? inUpperGarmentBand && !isChromaticGreenKey
                ? Math.min(18, holePixelTol)
                : holePixelTol
              : inNeutralLegCleftBand
                ? 16
                : Math.min(11, holePixelTol);
    if (bgDist <= effectiveHoleTol && passesChromaticCandidateGuard) {
      candidate[p] = 1;
      candidateTotal += 1;
      continue;
    }

    // Also catch enclosed gaps slightly shaded by surrounding limbs/coat/umbrella canopy,
    // strictly requiring true green dominance (G >> R and G >> B, never blue denim or neutral grey).
    const isShadedGreenStudioPocket =
      (!inOffCenterLowerGarmentLeg || isStrongGreenBackdropPixel) &&
      g >= r + 14 &&
      g >= b + 10 &&
      b >= r &&
      (!isChromaticStudioKey ||
        (chroma.projRatio >= 0.5 && chroma.perpChroma <= Math.max(12, chroma.bgChromaMag * 0.36))) &&
      Math.hypot(r - 94, g - 156, b - 126) <= 72 &&
      (isChromaticGreenKey || inCentralLegCleftZone || inUmbrellaUnderCanopyZone);

    if (isShadedGreenStudioPocket) {
      candidate[p] = 1;
      candidateTotal += 1;
      continue;
    }

    const allowShadedChromaBand =
      !inOffCenterLowerGarmentLeg &&
      (isChromaticGreenKey ||
        isChromaticCobaltKey ||
        isChromaticMauveKey ||
        inUmbrellaUnderCanopyZone ||
        inCentralLegCleftZone);
    if (
      (isChromaticStudioKey || inUmbrellaUnderCanopyZone) &&
      allowShadedChromaBand &&
      (!isChromaticStudioKey ||
        (chroma.projRatio >= 0.5 && chroma.perpChroma <= chroma.maxPerpAllowed)) &&
      lum >= expLum - 52 &&
      lum <= expLum + (isChromaticCobaltKey ? 95 : 18) &&
      lum > 42 &&
      lum < 236
    ) {
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const satTol = Math.max(22, Math.round(expSat * 0.45));
      if (Math.abs(sat - expSat) <= satTol && sat <= Math.max(54, expSat + 28)) {
        const chromaDist = Math.hypot(
          r / lum - eR / expLum,
          g / lum - eG / expLum,
          b / lum - eB / expLum
        );
        const maxChromaDist =
          isChromaticGreenKey && g >= r + 14 && g >= b + 12
            ? 0.095
            : isChromaticCobaltKey && b >= r + 42 && b >= g + 20
              ? 0.095
              : inUmbrellaUnderCanopyZone
                ? 0.088
                : 0.062;
        if (chromaDist <= maxChromaDist) {
          candidate[p] = 1;
          candidateTotal += 1;
        }
      }
    }
  }

  if (candidateTotal < 4) return 0;

  const visited = new Uint8Array(nPx);
  const compQueue = new Int32Array(Math.min(nPx, candidateTotal + 16));
  const minArea = Math.max(4, Math.round(nPx * 0.000035));
  const maxArea = Math.round(nPx * 0.16);
  let purgedPixels = 0;
  const neighbors = new Int32Array(4);

  for (let seed = 0; seed < nPx; seed += 1) {
    if (!candidate[seed] || visited[seed]) continue;

    let qHead = 0;
    let qTail = 0;
    visited[seed] = 1;
    compQueue[qTail++] = seed;

    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let sumDistToBg = 0;
    let sumStepDiff = 0;
    let stepPairs = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let perimeterFgCount = 0;
    let sharpBoundaryCount = 0;
    let skinNeighborCount = 0;
    let touchesOuterBg = false;

    while (qHead < qTail) {
      const p = compQueue[qHead++];
      const x = p % w;
      const y = (p - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const pi = p * 4;
      const pr = d[pi];
      const pg = d[pi + 1];
      const pb = d[pi + 2];
      sumR += pr;
      sumG += pg;
      sumB += pb;
      sumDistToBg += Math.hypot(pr - expRArr[p], pg - expGArr[p], pb - expBArr[p]);

      // Inspect 4-connected neighbors without allocating a new JS array per pixel
      let nCount = 0;
      if (x > 0) neighbors[nCount++] = p - 1;
      if (x < w - 1) neighbors[nCount++] = p + 1;
      if (y > 0) neighbors[nCount++] = p - w;
      if (y < h - 1) neighbors[nCount++] = p + w;

      for (let ni = 0; ni < nCount; ni += 1) {
        const q = neighbors[ni];
        if (bgMask[q]) {
          touchesOuterBg = true;
          continue;
        }
        if (candidate[q]) {
          if (q > p) {
            const qi = q * 4;
            sumStepDiff += Math.hypot(pr - d[qi], pg - d[qi + 1], pb - d[qi + 2]);
            stepPairs += 1;
          }
          if (!visited[q]) {
            visited[q] = 1;
            compQueue[qTail++] = q;
          }
        } else {
          const qi = q * 4;
          if (d[qi + 3] > 80) {
            perimeterFgCount += 1;
            const qr = d[qi];
            const qg = d[qi + 1];
            const qb = d[qi + 2];
            if (qr > qg && qg >= qb - 3 && qr - qb >= 14 && qr >= 68) {
              skinNeighborCount += 1;
            }
            const edgeJump = Math.hypot(pr - qr, pg - qg, pb - qb);
            if (edgeJump >= 12) {
              sharpBoundaryCount += 1;
            }
          }
        }
      }
    }

    const area = qTail;
    const seedIdxP = compQueue[0];
    const sER = expRArr[seedIdxP];
    const sEG = expGArr[seedIdxP];
    const sEB = expBArr[seedIdxP];
    const seedIsCobaltKey = isCobaltStudioKeyRgb(sER, sEG, sEB);
    const touchesCanvasBorder =
      minX <= 1 || maxX >= w - 2 || minY <= 1 || maxY >= h - 2;
    const effectiveMaxArea =
      touchesCanvasBorder && seedIsCobaltKey ? Math.round(nPx * 0.25) : maxArea;
    if (area < 4 || area > effectiveMaxArea) continue;

    const meanR = sumR / area;
    const meanG = sumG / area;
    const meanB = sumB / area;
    const meanDistToBg = sumDistToBg / area;
    const meanStepDiff = stepPairs > 0 ? sumStepDiff / stepPairs : 0;
    const meanSat = Math.max(meanR, meanG, meanB) - Math.min(meanR, meanG, meanB);
    const sExpLum = Math.max(1, 0.299 * sER + 0.587 * sEG + 0.114 * sEB);
    const meanLum = Math.max(1, 0.299 * meanR + 0.587 * meanG + 0.114 * meanB);
    const meanChromaDist = Math.hypot(
      meanR / meanLum - sER / sExpLum,
      meanG / meanLum - sEG / sExpLum,
      meanB / meanLum - sEB / sExpLum
    );
    const seedExpSat = Math.max(sER, sEG, sEB) - Math.min(sER, sEG, sEB);
    const meanChroma = computeChromaticProjection(meanR, meanG, meanB, sER, sEG, sEB);
    const seedIsChromaticStudioKey = meanChroma.isChromaticKey;
    const seedIsMauveKey = isMauveStudioKeyRgb(sER, sEG, sEB);

    // Fundamental chromatic-projection gate: on a chromatic studio key, an interior island MUST
    // match the backdrop's chroma direction (rejecting neutral grey/beige/denim creases).
    if (
      seedIsChromaticStudioKey &&
      meanDistToBg > 10 &&
      (meanChroma.projRatio < 0.44 || meanChroma.perpChroma > meanChroma.maxPerpAllowed)
    ) {
      continue;
    }

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const isOffCenterLowerLegComponent =
      cy >= subjectTopY + 0.46 * subjectHeight &&
      Math.abs(cx - torsoCenterX) > torsoMidWidth * 0.22;
    const isStrongGreenSmallGap =
      seedIsChromaticStudioKey &&
      sEG > sER + 12 &&
      sEG > sEB + 6 &&
      meanG >= meanR + 14 &&
      meanG >= meanB + 8 &&
      meanChroma.projRatio >= 0.54 &&
      meanChroma.perpChroma <= Math.min(9.5, meanChroma.maxPerpAllowed) &&
      meanDistToBg <= 32 &&
      area <= Math.round(nPx * 0.03);
    const isStrongCobaltSmallGap =
      seedIsCobaltKey &&
      meanB >= meanR + 42 &&
      meanB >= meanG + 20 &&
      meanChroma.projRatio >= 0.44 &&
      meanChroma.perpChroma <= Math.min(18, meanChroma.maxPerpAllowed * 1.15) &&
      meanDistToBg <= 185 &&
      area <= Math.round(nPx * 0.045);
    // Self-heal large residual vivid cobalt studio slabs touching an actual outer canvas border
    // (canvas-border contact + strict B-R >= 52 && B-G >= 26 + smooth wall flatness <= 6.5
    // protect centered/textured royal-blue garments and mid-blue denim).
    const isOuterTouchingCobaltBackdropSlab =
      touchesCanvasBorder &&
      touchesOuterBg &&
      seedIsCobaltKey &&
      meanB >= meanR + 52 &&
      meanB >= meanG + 26 &&
      meanChroma.projRatio >= 0.44 &&
      meanChroma.perpChroma <= Math.min(18, meanChroma.maxPerpAllowed * 1.15) &&
      meanDistToBg <= 185 &&
      meanStepDiff <= 6.5 &&
      area <= Math.round(nPx * 0.25);
    const isStrongMauveSmallGap =
      seedIsMauveKey &&
      meanR >= meanG + 14 &&
      meanB >= meanG + 14 &&
      meanChroma.projRatio >= 0.52 &&
      meanChroma.perpChroma <= Math.min(11, meanChroma.maxPerpAllowed) &&
      meanDistToBg <= 68 &&
      area <= Math.round(nPx * 0.03);
    const isSkinAdjacentChromaticSlit =
      seedIsChromaticStudioKey &&
      skinNeighborCount >= 3 &&
      cy >= subjectTopY + 0.42 * subjectHeight &&
      cy <= subjectTopY + 0.72 * subjectHeight &&
      area <= Math.round(nPx * 0.015) &&
      meanChroma.projRatio >= 0.44 &&
      meanChroma.perpChroma <= Math.min(16.5, meanChroma.maxPerpAllowed) &&
      (isStrongGreenSmallGap || isStrongCobaltSmallGap || isStrongMauveSmallGap || meanDistToBg <= 42);
    const isStrongChromaticSmallGap =
      isStrongGreenSmallGap ||
      isStrongCobaltSmallGap ||
      isOuterTouchingCobaltBackdropSlab ||
      isStrongMauveSmallGap ||
      isSkinAdjacentChromaticSlit;

    if (!isSkinAdjacentChromaticSlit && !isStrongCobaltSmallGap && !isOuterTouchingCobaltBackdropSlab && area < minArea) {
      continue;
    }

    const isLowerLegCleftPocket =
      cy >= subjectTopY + 0.46 * subjectHeight &&
      !isOffCenterLowerLegComponent &&
      area <= Math.round(nPx * 0.085) &&
      meanG >= meanR + 14 &&
      meanG >= meanB + 10 &&
      meanB >= meanR &&
      Math.hypot(meanR - 94, meanG - 156, meanB - 126) <= 72;
    const isChromaticShoeCleftPocket =
      seedIsChromaticStudioKey &&
      cy >= subjectTopY + 0.52 * subjectHeight &&
      ((!isOffCenterLowerLegComponent &&
        Math.abs(cx - torsoCenterX) <= Math.max(subjectWidth * 0.24, torsoMidWidth * 0.42) &&
        area <= Math.round(nPx * 0.085) &&
        meanChroma.projRatio >= 0.58 &&
        meanChroma.perpChroma <= Math.min(9.5, meanChroma.maxPerpAllowed) &&
        meanDistToBg <= 28 &&
        meanStepDiff <= 8.0) ||
        (cy >= subjectTopY + 0.72 * subjectHeight &&
          Math.abs(cx - torsoCenterX) <= Math.max(subjectWidth * 0.38, torsoMidWidth * 0.58) &&
          area <= Math.round(nPx * 0.085) &&
          (isStrongCobaltSmallGap || isStrongGreenSmallGap || isStrongMauveSmallGap) &&
          meanStepDiff <= 28.0));
    const isChromaticBackdropHole =
      isLowerLegCleftPocket ||
      isStrongChromaticSmallGap ||
      isChromaticShoeCleftPocket ||
      (!isOffCenterLowerLegComponent &&
        seedExpSat >= 42 &&
        meanSat >= 28 &&
        meanG >= meanR + 14 &&
        meanG >= meanB + 10 &&
        meanChromaDist <= 0.095 &&
        meanLum >= sExpLum - 52 &&
        meanLum <= sExpLum + 24);

    // Guard 5 (Footwear & Trouser Leg Zone Guard): Protect shoe tongues, grey suede panels, laces,
    // white sneaker interiors, and off-center trouser legs from being punched out as backdrop holes.
    const startsInShoeBand = minY >= subjectTopY + 0.82 * subjectHeight;
    if ((cy >= subjectFootwearBandY || cy >= canvasFootwearBandY) && !isChromaticBackdropHole && startsInShoeBand) {
      continue;
    }
    if (isOffCenterLowerLegComponent && !isStrongChromaticSmallGap && meanDistToBg > 18) {
      continue;
    }

    const isNeutralLegCleftPocket =
      !seedIsChromaticStudioKey &&
      cy >= subjectTopY + 0.52 * subjectHeight &&
      Math.abs(cx - torsoCenterX) <= subjectWidth * 0.18 &&
      area <= Math.round(nPx * 0.085);

    const isOverheadUmbrellaHole =
      hasOverheadUmbrella &&
      cy >= subjectTopY + 0.04 * subjectHeight &&
      cy <= subjectTopY + 0.4 * subjectHeight &&
      area >= Math.max(10, Math.round(nPx * 0.00012)) &&
      Math.abs(cx - torsoCenterX) > torsoMidWidth * 0.15;

    // Guard 3: Flatness check — studio backdrop inside enclosed holes is smooth, whereas
    // woven/pleated garments (denim twill, wool, suede) have higher pixel-to-pixel micro-texture variation.
    const isUpperNonGreenPocket =
      !isChromaticBackdropHole &&
      !isOverheadUmbrellaHole &&
      cy < subjectTopY + 0.56 * subjectHeight;
    const maxAllowedStepDiff =
      isSkinAdjacentChromaticSlit || isStrongCobaltSmallGap
        ? 30.0
        : isOuterTouchingCobaltBackdropSlab
          ? 6.5
          : isChromaticShoeCleftPocket
            ? 24.0
            : isChromaticBackdropHole
              ? 12.5
              : isOverheadUmbrellaHole
                ? 10.5
                : isUpperNonGreenPocket
                  ? 5.5
                  : seedIsChromaticStudioKey
                    ? 8.5
                    : isNeutralLegCleftPocket
                      ? 7.5
                      : 4.5;
    if (meanStepDiff > maxAllowedStepDiff) continue;

    // Guard 4: Protect micro eye-sclera / eyewear specular regions inside the upper-center face core
    // unless the island unmistakably matches studio key (#94A3B8 slate or #5E9C7E green).
    const inFaceCore =
      cx >= w * 0.36 && cx <= w * 0.64 && cy >= h * 0.08 && cy <= h * 0.27;
    if (inFaceCore && area < Math.max(18, Math.round(nPx * 0.0018))) {
      if (!((meanB - meanR >= 20 && meanDistToBg <= 15) || isChromaticBackdropHole)) {
        continue;
      }
    }

    // Guard 2: Verify strong foreground edge enclosure & close match to expected row backdrop
    const maxAllowedMeanDist =
      isSkinAdjacentChromaticSlit || isStrongCobaltSmallGap || isOuterTouchingCobaltBackdropSlab
        ? 185
        : isChromaticBackdropHole
          ? 72
          : isOverheadUmbrellaHole
            ? 52
            : isUpperNonGreenPocket
              ? 16
              : isNeutralLegCleftPocket
                ? 28
                : !seedIsChromaticStudioKey
                  ? 11
                  : touchesOuterBg
                    ? Math.min(28, holePixelTol * 0.95)
                    : Math.min(26, holePixelTol * 0.9);
    if (meanDistToBg > maxAllowedMeanDist) continue;

    const minSharpRatio = isSkinAdjacentChromaticSlit
      ? 0.28
      : isChromaticBackdropHole
        ? 0.34
        : isOverheadUmbrellaHole
          ? 0.28
          : isUpperNonGreenPocket
            ? 0.58
            : seedIsChromaticStudioKey || isNeutralLegCleftPocket
              ? 0.45
              : 0.62;
    const sharpRatio = perimeterFgCount > 0 ? sharpBoundaryCount / perimeterFgCount : 0;
    if (!touchesOuterBg && (perimeterFgCount < 4 || sharpRatio < minSharpRatio)) continue;

    for (let idx = 0; idx < area; idx += 1) {
      bgMask[compQueue[idx]] = 2;
    }
    purgedPixels += area;
  }

  return purgedPixels;
}

/**
 * Neutralizes 1–2px chromatic studio key color spill (cobalt `#4D79B8`, green `#5E9C7E`,
 * mauve `#8E6F9E`) along transparent foreground contours while preserving garments whose
 * own interior color genuinely shares that hue (e.g., blue denim or green jackets).
 */
function despillChromaticOutlinePixels(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  bgMask: Uint8Array,
  keyR: number,
  keyG: number,
  keyB: number
): number {
  const isGreenKey = isGreenStudioKeyRgb(keyR, keyG, keyB);
  const isCobaltKey = isCobaltStudioKeyRgb(keyR, keyG, keyB);
  const isMauveKey = isMauveStudioKeyRgb(keyR, keyG, keyB);
  if (!isGreenKey && !isCobaltKey && !isMauveKey) return 0;

  const nPx = w * h;
  const ring = new Uint8Array(nPx);
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = rowOff + x;
      if (bgMask[p] || d[p * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) continue;
      if (
        (x > 0 && bgMask[p - 1]) ||
        (x < w - 1 && bgMask[p + 1]) ||
        (y > 0 && bgMask[p - w]) ||
        (y < h - 1 && bgMask[p + w])
      ) {
        ring[p] = 1;
      }
    }
  }

  let despilled = 0;
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = rowOff + x;
      if (ring[p] !== 1) continue;
      const i = p * 4;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const a = d[i + 3];

      const spill =
        (isCobaltKey && b >= Math.max(r, g) + 12 && b >= r + 18) ||
        (isGreenKey && g >= Math.max(r, b) + 6 && !(b >= r + 14)) ||
        (isMauveKey && r >= g + 10 && b >= g + 10);
      if (!spill) continue;

      // Sample solid interior foreground (1–3px inward) to ensure we never despill genuinely colored fabric
      let fgR = 0;
      let fgG = 0;
      let fgB = 0;
      let fgCnt = 0;
      const y0 = Math.max(0, y - 3);
      const y1 = Math.min(h - 1, y + 3);
      const x0 = Math.max(0, x - 3);
      const x1 = Math.min(w - 1, x + 3);
      for (let yy = y0; yy <= y1; yy += 1) {
        const ro = yy * w;
        for (let xx = x0; xx <= x1; xx += 1) {
          const q = ro + xx;
          if (!bgMask[q] && ring[q] === 0 && d[q * 4 + 3] > 210) {
            const qi = q * 4;
            fgR += d[qi];
            fgG += d[qi + 1];
            fgB += d[qi + 2];
            fgCnt += 1;
          }
        }
      }
      if (fgCnt === 0) {
        // Isolated 1px pure chromatic residue speckle on outer edge -> knock out cleanly
        const pxChroma = computeChromaticProjection(r, g, b, keyR, keyG, keyB);
        if (pxChroma.projRatio >= 0.42 && pxChroma.perpChroma <= pxChroma.maxPerpAllowed * 1.15) {
          d[i] = 0;
          d[i + 1] = 0;
          d[i + 2] = 0;
          d[i + 3] = 0;
          despilled += 1;
        }
        continue;
      }

      const inv = 1 / fgCnt;
      const avgFgR = fgR * inv;
      const avgFgG = fgG * inv;
      const avgFgB = fgB * inv;

      if (isCobaltKey) {
        // Skip genuinely blue garments (e.g. blue denim jeans or royal blue coats)
        if (avgFgB - avgFgR >= 30 && avgFgB - avgFgG >= 14) continue;
        const pxChroma = computeChromaticProjection(r, g, b, keyR, keyG, keyB);
        if (
          pxChroma.projRatio >= 0.56 &&
          pxChroma.perpChroma <= Math.min(13, pxChroma.maxPerpAllowed) &&
          b >= r + 36 &&
          b >= g + 18 &&
          a < 235
        ) {
          // Pure translucent cobalt fringe pixel -> zero out cleanly
          d[i] = 0;
          d[i + 1] = 0;
          d[i + 2] = 0;
          d[i + 3] = 0;
          despilled += 1;
          continue;
        }
        const fgBlueExcess = Math.max(0, avgFgB - Math.max(avgFgR, avgFgG));
        const allowedB = Math.round(Math.max(r, g) + Math.min(5, fgBlueExcess + 2));
        if (b > allowedB) {
          d[i + 2] = clampByte(allowedB);
          if (avgFgR > avgFgG + 6 && avgFgG >= avgFgB - 2) {
            // Warm skin boundary (hands/fingers): gently nudge toward interior skin warmth
            d[i] = clampByte(r * 0.65 + avgFgR * 0.35);
            d[i + 1] = clampByte(g * 0.65 + avgFgG * 0.35);
          }
          despilled += 1;
        }
      } else if (isGreenKey) {
        if (avgFgG - Math.max(avgFgR, avgFgB) >= 14) continue;
        const allowedG = Math.round(Math.max(r, b) + 2);
        if (g > allowedG) {
          d[i + 1] = clampByte(allowedG);
          despilled += 1;
        }
      } else if (isMauveKey) {
        if (avgFgR - avgFgG >= 14 && avgFgB - avgFgG >= 14) continue;
        const neutralBase = Math.round((r + b) * 0.5);
        if (g < neutralBase - 4) {
          d[i + 1] = clampByte(Math.round(g * 0.35 + neutralBase * 0.65));
          despilled += 1;
        }
      }
    }
  }
  return despilled;
}

/**
 * Pure RGBA buffer implementation of the V5 Global Hole-Aware Studio Matting Engine
 * (usable directly in Node unit tests and delegated to by `applyV4HoleAwareMattingOnCanvas`).
 */
export function cutoutStudioBackdropToRgba(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  options: CutoutOptions = {}
): { modified: boolean; purgedHolePixels: number } {
  if (w < 16 || h < 16 || d.length < w * h * 4) {
    return { modified: false, purgedHolePixels: 0 };
  }

  const bgModel = buildScanlineBackdropModel(d, w, h);
  if (!bgModel.alreadyTransparent && !bgModel.hasCoherentRowBackdrop) {
    return { modified: false, purgedHolePixels: 0 };
  }

  const nPx = w * h;
  const expRArr = new Float32Array(nPx);
  const expGArr = new Float32Array(nPx);
  const expBArr = new Float32Array(nPx);
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
  const featherSpan = options.featherSpan ?? DEFAULT_FEATHER_SPAN;
  const bgMask = new Uint8Array(nPx);

  if (bgModel.alreadyTransparent) {
    // Nano Banana 3 native RGBA transparent outputs carry genuine alpha channels with zero
    // chroma-key studio backdrop — preserve edges & garments verbatim without chroma hole-purging.
    if (options.nativeAlpha) {
      return { modified: false, purgedHolePixels: 0 };
    }
    // Outer perimeter is already transparent (e.g., cached V3/V4 slice or @imgly output),
    // but enclosed interior studio backdrop islands (#4D79B8, #94A3B8, #5E9C7E, #8E6F9E, #D8CFC4)
    // and chromatic 1px fringes (under shoes, between fingers) may still remain!
    const explicitHexRgb = parseStudioKeyHexToRgb(options.studioKeyHex);
    const explicitInferredRgb =
      Array.isArray(options.inferredBackdropRgb) && options.inferredBackdropRgb.length === 3
        ? (options.inferredBackdropRgb as readonly [number, number, number])
        : null;
    const detectedKey =
      explicitInferredRgb || explicitHexRgb ? null : detectDominantInteriorStudioKeyRgb(d, w, h);
    const resolvedKeyRgb =
      explicitInferredRgb ?? explicitHexRgb ?? (detectedKey?.detected ? detectedKey.rgb : null);
    if (!resolvedKeyRgb) {
      return { modified: false, purgedHolePixels: 0 };
    }
    const [keyR, keyG, keyB] = resolvedKeyRgb;
    const isGreenKey = isGreenStudioKeyRgb(keyR, keyG, keyB);
    const isCobaltKey = isCobaltStudioKeyRgb(keyR, keyG, keyB);
    const isMauveKey = isMauveStudioKeyRgb(keyR, keyG, keyB);
    let transparentCount = 0;
    for (let p = 0; p < nPx; p += 1) {
      expRArr[p] = keyR;
      expGArr[p] = keyG;
      expBArr[p] = keyB;
      if (d[p * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) {
        bgMask[p] = 1;
        transparentCount += 1;
      }
    }
    if (transparentCount === 0 || transparentCount / nPx > 0.98) {
      return { modified: false, purgedHolePixels: 0 };
    }
    const purgedHolePixels = purgeEnclosedBackdropHoles(
      d,
      w,
      h,
      bgMask,
      expRArr,
      expGArr,
      expBArr,
      tolerance
    );

    // Feather & decontaminate ONLY the 1–2px ring around newly purged interior holes (`bgMask === 2`)
    if (purgedHolePixels > 0) {
      const holeRing = new Uint8Array(nPx);
      const rebuildHoleRing = () => {
        holeRing.fill(0);
        for (let y = 0; y < h; y += 1) {
          const rowOff = y * w;
          for (let x = 0; x < w; x += 1) {
            const p = rowOff + x;
            if (bgMask[p]) continue;
            if (
              (x > 0 && bgMask[p - 1] === 2) ||
              (x < w - 1 && bgMask[p + 1] === 2) ||
              (y > 0 && bgMask[p - w] === 2) ||
              (y < h - 1 && bgMask[p + w] === 2)
            ) {
              holeRing[p] = 1;
            }
          }
        }
      };

      // Prune orphaned 1–2px anti-aliased puddle-rim filaments (e.g. outer edge of a purged floor puddle)
      // that lack solid interior foreground support in their 3x3 neighborhood.
      for (let pass = 0; pass < 3; pass += 1) {
        rebuildHoleRing();
        let prunedInPass = 0;
        for (let y = 1; y < h - 1; y += 1) {
          const rowOff = y * w;
          for (let x = 1; x < w - 1; x += 1) {
            const p = rowOff + x;
            if (holeRing[p] !== 1) continue;
            let solidSupport = 0;
            let touchesOuter = false;
            for (let dy = -1; dy <= 1; dy += 1) {
              const rOff = (y + dy) * w;
              for (let dx = -1; dx <= 1; dx += 1) {
                if (dx === 0 && dy === 0) continue;
                const q = rOff + x + dx;
                if (bgMask[q] === 1) {
                  touchesOuter = true;
                } else if (!bgMask[q] && holeRing[q] === 0 && d[q * 4 + 3] > 160) {
                  solidSupport += 1;
                }
              }
            }
            if (solidSupport === 0 || (solidSupport === 1 && touchesOuter)) {
              bgMask[p] = 2;
              prunedInPass += 1;
            }
          }
        }
        if (prunedInPass === 0) break;
      }
      rebuildHoleRing();
      const innerTol = Math.max(9, tolerance * 0.55);
      const outerTol = isCobaltKey ? tolerance + featherSpan + 24 : tolerance + featherSpan;
      for (let p = 0; p < nPx; p += 1) {
        const i = p * 4;
        if (bgMask[p] === 2) {
          d[i] = 0;
          d[i + 1] = 0;
          d[i + 2] = 0;
          d[i + 3] = 0;
          continue;
        }
        if (holeRing[p] === 1) {
          const r = d[i];
          const g = d[i + 1];
          const b = d[i + 2];
          const origAlpha = d[i + 3] / 255;
          const dist = Math.hypot(r - keyR, g - keyG, b - keyB);
          const holeChroma = computeChromaticProjection(r, g, b, keyR, keyG, keyB);
          const hasChromaticSpill =
            !holeChroma.isChromaticKey ||
            (holeChroma.projRatio >= 0.24 && holeChroma.perpChroma <= holeChroma.maxPerpAllowed * 1.15);
          if (dist < outerTol && hasChromaticSpill) {
            const ramp = clamp01((dist - innerTol) / Math.max(1, outerTol - innerTol));
            const alpha = clamp01(origAlpha * Math.max(0.2, ramp * 0.9));
            const outAlpha = clampByte(alpha * 255);
            if (outAlpha <= 5) {
              d[i] = 0;
              d[i + 1] = 0;
              d[i + 2] = 0;
              d[i + 3] = 0;
            } else {
              const isBlueDenimEdge = b >= g - 2 && b >= r + 12;
              const origWasNotMagenta = g >= Math.min(r, b) - 2;
              const safeAlpha = isGreenKey && isBlueDenimEdge ? Math.max(0.58, alpha) : Math.max(0.18, alpha);
              let uR = clampByte((r - (1 - safeAlpha) * keyR) / safeAlpha);
              let uG = clampByte((g - (1 - safeAlpha) * keyG) / safeAlpha);
              let uB = clampByte((b - (1 - safeAlpha) * keyB) / safeAlpha);
              if (isGreenKey && !isBlueDenimEdge) {
                if (uG > Math.max(uR, uB) + 4) {
                  uG = Math.max(uR, uB) + 4;
                }
                if (origWasNotMagenta) {
                  const minOther = Math.min(uR, uB);
                  if (uG < minOther - 2) {
                    uG = minOther - 1;
                  }
                  if (uR - uG > Math.max(0, r - g) + 8) {
                    uR = clampByte(uG + Math.max(0, r - g) + 6);
                  }
                }
              } else if (isCobaltKey && uB > Math.max(uR, uG) + 4) {
                uB = clampByte(Math.round((uR + uG) * 0.5 + 3));
              } else if (isMauveKey && uR > uG + 8 && uB > uG + 8) {
                uG = Math.max(uG, Math.round((uR + uB) * 0.5) - 3);
              }
              d[i] = uR;
              d[i + 1] = uG;
              d[i + 2] = uB;
              d[i + 3] = outAlpha;
            }
          } else if (isGreenKey && !(b >= r + 12) && g > Math.max(r, b) + 6) {
            d[i + 1] = Math.round((Math.max(r, b) + g) * 0.5);
          } else if (isCobaltKey && b > Math.max(r, g) + 12) {
            d[i + 2] = Math.round((Math.max(r, g) + b) * 0.5);
          }
        }
      }
    }

    // Universal outer-edge despill along chromatic key boundaries (e.g. cobalt sole/trouser fringe)
    const despilledOuterPixels =
      isCobaltKey || isGreenKey || isMauveKey
        ? despillChromaticOutlinePixels(d, w, h, bgMask, keyR, keyG, keyB)
        : 0;

    if (purgedHolePixels === 0 && despilledOuterPixels === 0) {
      return { modified: false, purgedHolePixels: 0 };
    }
    return { modified: true, purgedHolePixels };
  }

  const resR = new Float32Array(nPx);
  const resG = new Float32Array(nPx);
  const resB = new Float32Array(nPx);

  const invW = w > 1 ? 1 / (w - 1) : 0;
  for (let y = 0; y < h; y += 1) {
    const lR = bgModel.leftR[y];
    const lG = bgModel.leftG[y];
    const lB = bgModel.leftB[y];
    const dR = bgModel.rightR[y] - lR;
    const dG = bgModel.rightG[y] - lG;
    const dB = bgModel.rightB[y] - lB;
    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const t = x * invW;
      const p = rowOff + x;
      const i = p * 4;
      const eR = lR + dR * t;
      const eG = lG + dG * t;
      const eB = lB + dB * t;
      expRArr[p] = eR;
      expGArr[p] = eG;
      expBArr[p] = eB;
      resR[p] = d[i] - eR;
      resG[p] = d[i + 1] - eG;
      resB[p] = d[i + 2] - eB;
    }
  }

  const sobel = computeResidualSobelBarrier(resR, resG, resB, w, h);

  const stepLimit = Math.max(16, Math.round(tolerance * 0.58));

  const queue = new Int32Array(nPx);
  let head = 0;
  let tail = 0;

  const tryAccept = (p: number, fromP: number) => {
    if (bgMask[p]) return;
    const i = p * 4;
    const a = d[i + 3];
    if (a <= CORNER_ALPHA_OPAQUE_THRESHOLD) {
      bgMask[p] = 1;
      queue[tail++] = p;
      return;
    }

    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const eR = expRArr[p];
    const eG = expGArr[p];
    const eB = expBArr[p];
    const chroma = computeChromaticProjection(r, g, b, eR, eG, eB);
    const bgSat = chroma.bgSat;
    const isChromaticBg = chroma.isChromaticKey;

    const rr = resR[p];
    const rg = resG[p];
    const rb = resB[p];
    const bgDist = Math.hypot(rr, rg, rb);

    // Opponent-chroma gate for chromatic studio keys (#5E9C7E, #62937E, #94A3B8, #8E6F9E, #B38368):
    // Prevents BFS from ever breaching neutral grey/charcoal/beige sweatpants or denim whose
    // Euclidean RGB distance happens to fall inside `tolerance` (38).
    const matchesChromaticKey =
      !isChromaticBg ||
      bgDist <= 10 ||
      (chroma.projRatio >= 0.54 && chroma.perpChroma <= chroma.maxPerpAllowed);
    const isUnambiguousChromaticGap =
      isChromaticBg &&
      chroma.projRatio >= 0.68 &&
      chroma.perpChroma <= Math.min(7.5, chroma.maxPerpAllowed) &&
      bgDist <= 22;

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const expLum = Math.max(1, 0.299 * eR + 0.587 * eG + 0.114 * eB);
    const py = Math.floor(p / w);
    const inFloorShadowZone = py >= Math.round(h * 0.72);
    const isCoolFloorVignettePixel =
      inFloorShadowZone &&
      eB >= eR + 6 &&
      b >= r + 2 &&
      lum <= expLum + 28;
    const isShadowShadeFloorPixel =
      inFloorShadowZone &&
      ((lum <= expLum + 4 && !(eB >= eR && r >= b && g >= b - 2)) || isCoolFloorVignettePixel);
    const localTol = isChromaticBg
      ? tolerance
      : isCoolFloorVignettePixel
        ? Math.min(tolerance, 26)
        : isShadowShadeFloorPixel
          ? Math.min(tolerance, 22)
          : Math.min(tolerance, 11);
    const localStepLimit = isChromaticBg
      ? stepLimit
      : isShadowShadeFloorPixel
        ? stepLimit
        : Math.min(stepLimit, 8);
    const localStrictPass = isChromaticBg
      ? Math.max(8, tolerance * 0.28)
      : isShadowShadeFloorPixel
        ? 10
        : 5;
    const localSobelBarrier = isChromaticBg
      ? SOBEL_EDGE_BARRIER_THRESHOLD
      : isCoolFloorVignettePixel
        ? 16
        : isShadowShadeFloorPixel
          ? 14
          : 8;

    // Sobel Edge Barrier: halt immediately at crisp garment/shoe/umbrella/hat contours
    // so white shirts (#FFFFFF), cream trousers, grey blazers, and dark coats are never eroded.
    if (sobel[p] >= localSobelBarrier && bgDist > localStrictPass && !isUnambiguousChromaticGap) {
      return;
    }

    if (fromP >= 0) {
      const stepDelta = Math.hypot(rr - resR[fromP], rg - resG[fromP], rb - resB[fromP]);
      if (stepDelta > localStepLimit) {
        return;
      }
    }

    // Hue-polarity guard: on cool/neutral studio walls (eB >= eR), warm cream/ivory/camel garments
    // (r > b + 8 or r >= b when cool-tinted backdrop) must never be swallowed.
    if (eB >= eR && r > b + 8 && g >= b + 4 && bgDist > 11) {
      return;
    }
    if (eB >= eR + 6 && r >= b && g >= b - 2 && bgDist > 7) {
      return;
    }

    // Anatomical Face-Core & Skin Shield: on warm skin-adjacent backdrops (e.g. legacy terracotta #B38368),
    // prevent outer BFS from ever walking across jawline/cheek/neck/hand skin tones (`bgDist > 12`).
    const px = p - py * w;
    const isWarmSkinAdjacentBg = eR > eG + 6 && eG > eB + 6 && eR - eB >= 20;
    const isSkinLocus = r > g && g >= b - 4 && r - b >= 12 && r >= 68;
    if (isWarmSkinAdjacentBg && isSkinLocus) {
      const inAnatomicalFaceCore =
        py >= Math.round(h * 0.02) &&
        py <= Math.round(h * 0.28) &&
        Math.abs(px - w * 0.5) <= w * 0.24;
      if (inAnatomicalFaceCore && bgDist > 11) {
        return;
      }
      if (bgDist > 15 && (lum > expLum + 8 || sobel[p] >= 9)) {
        return;
      }
    }

    if (bgDist <= localTol && matchesChromaticKey) {
      bgMask[p] = 1;
      queue[tail++] = p;
      return;
    }

    // Smooth chromatic studio-wall lighting continuation (bright sunlit keylight hotspots or soft
    // cast shadows on #4D79B8 / #5E9C7E / #8E6F9E). Sobel edge barrier + stepDelta already halted
    // sharp garment/bag contours above, and matchesChromaticStudioKeyPixel protects whites/blacks/skin/denim.
    if (
      isChromaticBg &&
      sobel[p] < SOBEL_EDGE_BARRIER_THRESHOLD &&
      matchesChromaticStudioKeyPixel(r, g, b, eR, eG, eB, 165, 84)
    ) {
      bgMask[p] = 1;
      queue[tail++] = p;
      return;
    }

    // Absorb subtle studio cast shadows ONLY on chromatic studio backdrops or near the shoe contact floor.
    // Above the shoe contact plane (`py < 0.88 * h`), cap dark-shift tightly and protect blue denim & grey fabrics.
    const inShoeContactFloorZone = py >= Math.round(h * 0.88);
    const isGreenExp = eG > eR + 12 && eG > eB + 6;
    const isBlueGarmentOnGreenBg = isGreenExp && b >= g - 4 && b >= r + 14;
    const shadowSobelCap = inShoeContactFloorZone
      ? SOBEL_EDGE_BARRIER_THRESHOLD * 0.68
      : SOBEL_EDGE_BARRIER_THRESHOLD * 0.48;
    if (
      !isBlueGarmentOnGreenBg &&
      matchesChromaticKey &&
      (isChromaticBg || inFloorShadowZone) &&
      sobel[p] < shadowSobelCap
    ) {
      const maxDarkShift =
        isGreenExp && g >= r + 12 && g >= b + 10
          ? 56
          : inShoeContactFloorZone && isChromaticBg
            ? 54
            : inShoeContactFloorZone
              ? 38
              : 22;
      const maxChromaLimit =
        isGreenExp && g >= r + 12 && g >= b + 10
          ? 0.088
          : inShoeContactFloorZone && isChromaticBg
            ? 0.088
            : isChromaticBg
              ? 0.058
              : 0.048;
      if (lum >= expLum - maxDarkShift && lum <= expLum + 2 && lum > 36 && lum < 244) {
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        const minChromaticShadowSat = isChromaticBg ? Math.max(14, Math.round(bgSat * 0.35)) : 0;
        const maxChromaticShadowSat = isChromaticBg
          ? Math.max(52, Math.round(bgSat * 1.15))
          : 26;
        if (sat >= minChromaticShadowSat && sat <= maxChromaticShadowSat) {
          const chromaDist = Math.hypot(
            r / lum - eR / expLum,
            g / lum - eG / expLum,
            b / lum - eB / expLum
          );
          if (chromaDist <= maxChromaLimit) {
            bgMask[p] = 1;
            queue[tail++] = p;
          }
        }
      }
    }
  };

  // Seed BFS from all 4 outer borders (top, bottom, left, right)
  for (let x = 0; x < w; x += 1) {
    tryAccept(x, -1);
    tryAccept((h - 1) * w + x, -1);
  }
  for (let y = 1; y < h - 1; y += 1) {
    tryAccept(y * w, -1);
    tryAccept(y * w + (w - 1), -1);
  }

  // 8-connected BFS traversal
  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) tryAccept(p - 1, p);
    if (x < w - 1) tryAccept(p + 1, p);
    if (y > 0) tryAccept(p - w, p);
    if (y < h - 1) tryAccept(p + w, p);
    if (x > 0 && y > 0) tryAccept(p - w - 1, p);
    if (x < w - 1 && y > 0) tryAccept(p - w + 1, p);
    if (x > 0 && y < h - 1) tryAccept(p + w - 1, p);
    if (x < w - 1 && y < h - 1) tryAccept(p + w + 1, p);
  }

  const fgCount = nPx - tail;
  // Guard: preserve synthetic solid-color test swatches that contain no human subject
  if (tail === 0 || tail / nPx > 0.96 || fgCount < 32) {
    return { modified: false, purgedHolePixels: 0 };
  }

  // Pass 2: Purge topologically enclosed studio-backdrop islands (umbrella/arm/leg/strap holes)
  const purgedHolePixels = purgeEnclosedBackdropHoles(
    d,
    w,
    h,
    bgMask,
    expRArr,
    expGArr,
    expBArr,
    tolerance
  );

  // Pass 3: Construct 1–2px foreground boundary rings adjacent to outer AND inner flooded background
  const edgeRing = new Uint8Array(nPx);
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = rowOff + x;
      if (bgMask[p]) continue;
      if (
        (x > 0 && bgMask[p - 1]) ||
        (x < w - 1 && bgMask[p + 1]) ||
        (y > 0 && bgMask[p - w]) ||
        (y < h - 1 && bgMask[p + w])
      ) {
        edgeRing[p] = 1;
      }
    }
  }
  for (let y = 1; y < h - 1; y += 1) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = rowOff + x;
      if (bgMask[p] || edgeRing[p]) continue;
      if (
        edgeRing[p - 1] === 1 ||
        edgeRing[p + 1] === 1 ||
        edgeRing[p - w] === 1 ||
        edgeRing[p + w] === 1
      ) {
        edgeRing[p] = 2;
      }
    }
  }

  const innerTol = Math.max(9, tolerance * 0.55);
  const outerTol = tolerance + featherSpan;

  // Interior foreground candidates (1–3px inward) for linear alpha projection.
  // Individual colors are kept (not just the mean) because a skin strip touching a sleeve has
  // BOTH skin and garment pixels inside the 5x5 window; their average explains neither.
  const fgCandidateBuf = new Float32Array(25 * 3);
  let fgCandidateCount = 0;
  const sampleInteriorForeground = (x: number, y: number): [number, number, number] | null => {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let count = 0;
    const y0 = Math.max(0, y - 2);
    const y1 = Math.min(h - 1, y + 2);
    const x0 = Math.max(0, x - 2);
    const x1 = Math.min(w - 1, x + 2);
    for (let yy = y0; yy <= y1; yy += 1) {
      const rOff = yy * w;
      for (let xx = x0; xx <= x1; xx += 1) {
        const q = rOff + xx;
        if (!bgMask[q] && edgeRing[q] === 0 && d[q * 4 + 3] > 200) {
          const qi = q * 4;
          sumR += d[qi];
          sumG += d[qi + 1];
          sumB += d[qi + 2];
          fgCandidateBuf[count * 3] = d[qi];
          fgCandidateBuf[count * 3 + 1] = d[qi + 1];
          fgCandidateBuf[count * 3 + 2] = d[qi + 2];
          count += 1;
        }
      }
    }
    fgCandidateCount = count;
    if (count === 0) return null;
    const inv = 1 / count;
    return [sumR * inv, sumG * inv, sumB * inv];
  };

  for (let y = 0; y < h; y += 1) {
    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = rowOff + x;
      const i = p * 4;
      if (bgMask[p]) {
        d[i] = 0;
        d[i + 1] = 0;
        d[i + 2] = 0;
        d[i + 3] = 0;
        continue;
      }

      const ring = edgeRing[p];
      if (ring === 0) continue;

      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const origAlpha = d[i + 3] / 255;
      const cBgR = expRArr[p];
      const cBgG = expGArr[p];
      const cBgB = expBArr[p];
      const dist = Math.hypot(r - cBgR, g - cBgG, b - cBgB);

      const ringChroma = computeChromaticProjection(r, g, b, cBgR, cBgG, cBgB);
      let alphaFactor = 1;
      const fgSample = sampleInteriorForeground(x, y);
      let usedLinearMatting = false;

      const minSkinBgDist = Math.max(16, innerTol * 0.75);
      if (isSolidSkinPlateauPixel(d, w, h, x, y, bgMask, edgeRing, cBgR, cBgG, cBgB, minSkinBgDist)) {
        // Thin skin (forearm/finger/neck) bordering a garment: keep it fully opaque and color-true.
        alphaFactor = 1;
        usedLinearMatting = true;
      } else if (fgSample) {
        const fgChroma = ringChroma.isChromaticKey
          ? computeChromaticProjection(fgSample[0], fgSample[1], fgSample[2], cBgR, cBgG, cBgB)
          : null;
        // On a chromatic studio key, a boundary pixel of a neutral/achromatic garment (fgProj in [-0.20..0.35])
        // with zero backdrop chroma spill (ringChroma.projRatio < 0.18) is 100% solid shaded fabric,
        // NOT alpha-blended with the backdrop — keep it opaque so Pass 4 never adds pink/brown fringes!
        const isSolidNeutralContourPixel =
          fgChroma !== null &&
          ringChroma.projRatio < 0.18 &&
          fgChroma.projRatio >= -0.2 &&
          fgChroma.projRatio <= 0.35;
        if (isSolidNeutralContourPixel) {
          alphaFactor = 1;
          usedLinearMatting = true;
        } else {
          const best = resolveBestForegroundProjection(
            r,
            g,
            b,
            cBgR,
            cBgG,
            cBgB,
            fgCandidateBuf,
            fgCandidateCount
          );
          if (best) {
            const rawProj = best.rawProj;
            const perpSq = best.perpSq;
            if (rawProj >= 0.95 && perpSq <= 1024) {
              // Linear projection confirms >= 95% solid interior foreground — keep opaque and
              // NEVER fall through into the Euclidean distance ramp below.
              alphaFactor = 1;
              usedLinearMatting = true;
            } else if (rawProj >= 0 && rawProj < 0.95 && perpSq <= 784) {
              if (ring === 1 && (!ringChroma.isChromaticKey && dist <= Math.min(innerTol, 8) || rawProj < 0.04)) {
                alphaFactor = 0;
              } else {
                alphaFactor = ring === 1 ? clamp01(rawProj) : Math.max(0.55, clamp01(rawProj));
              }
              usedLinearMatting = true;
            }
          }
        }
      }

      const bgRingSat = ringChroma.bgSat;
      const isGreenStudioBg = cBgG > cBgR + 10 && cBgG > cBgB + 5;
      const isSlateBlueBg = cBgB > cBgR + 8 && cBgB >= cBgG;
      const isTerracottaBg = cBgR > cBgB + 16 && cBgR >= cBgG + 10;
      const isMauveBg = cBgR > cBgG + 10 && cBgB > cBgG + 10 && bgRingSat >= 18;
      const isRingChromaticBg = ringChroma.isChromaticKey;
      const effectiveOuterTol = isRingChromaticBg ? outerTol : Math.min(outerTol, 18);
      const isWarmOnCoolWall = cBgB >= cBgR + 6 && r >= b + 2 && g >= b && dist > 9;
      const hasChromaticSpillForRamp =
        !isRingChromaticBg ||
        (ringChroma.projRatio >= 0.24 && ringChroma.perpChroma <= ringChroma.maxPerpAllowed * 1.15);

      if (
        !usedLinearMatting &&
        ring === 1 &&
        !isWarmOnCoolWall &&
        hasChromaticSpillForRamp &&
        dist < effectiveOuterTol
      ) {
        const effectiveInnerTol = isRingChromaticBg ? innerTol : Math.min(innerTol, 8);
        const ramp = clamp01(
          (dist - effectiveInnerTol) / Math.max(1, effectiveOuterTol - effectiveInnerTol)
        );
        alphaFactor = ramp * 0.92;
      }

      // Snap soft matte edges subtly sharper (reducing muddy semi-transparent halos around garments/shoes)
      let rawAlpha = clamp01(origAlpha * alphaFactor);
      if (ring === 1 && rawAlpha < 0.24) {
        rawAlpha *= 0.65;
      } else if (ring === 2 && rawAlpha > 0.88) {
        rawAlpha = Math.min(1, rawAlpha * 1.04);
      }
      const alpha = clamp01(rawAlpha);
      const outAlpha = clampByte(alpha * 255);
      if (outAlpha <= 6) {
        d[i] = 0;
        d[i + 1] = 0;
        d[i + 2] = 0;
        d[i + 3] = 0;
        continue;
      }

      // Pass 4: Crisp Color Unmixing (`C_clean = clamp((C_orig - (1 - alpha) * C_bg) / alpha)`)
      // Removes mixed studio backdrop color (#5E9C7E / #94A3B8 / #B38368 / #8E6F9E) from boundary pixels
      // while safeguarding blue/cyan denim and neutral grey garments from magenta/brown unmix overshoot.
      const isBlueDenimBoundary = b >= g - 2 && b >= r + 12;
      const origWasNotMagenta = g >= Math.min(r, b) - 2;
      if (alpha < 0.985) {
        const safeAlpha =
          isGreenStudioBg && isBlueDenimBoundary
            ? Math.max(0.58, alpha)
            : Math.max(0.18, alpha);
        let uR = clampByte((r - (1 - safeAlpha) * cBgR) / safeAlpha);
        let uG = clampByte((g - (1 - safeAlpha) * cBgG) / safeAlpha);
        let uB = clampByte((b - (1 - safeAlpha) * cBgB) / safeAlpha);
        if (isGreenStudioBg && !isBlueDenimBoundary) {
          if (uG > Math.max(uR, uB) + 2) {
            uG = Math.max(uR, uB) + 1;
          }
          if (origWasNotMagenta) {
            const minOther = Math.min(uR, uB);
            if (uG < minOther - 2) {
              uG = minOther - 1;
            }
            if (fgSample) {
              const fgRedBias = Math.max(0, fgSample[0] - fgSample[1]);
              const maxAllowedRedBias = fgRedBias + 6;
              if (uR - uG > maxAllowedRedBias) {
                const neutralTarget = Math.round((uG + uB) * 0.5);
                uR = clampByte(Math.min(uR, Math.max(fgSample[0] + 6, neutralTarget + maxAllowedRedBias)));
              }
            }
          }
        } else if (isSlateBlueBg && uB > Math.max(uR, uG) + 4 && dist < outerTol * 1.15) {
          uB = Math.round((uR + uG) * 0.5 + 2);
        } else if (isTerracottaBg && uR > uB + 18 && dist < outerTol * 1.15) {
          uR = clampByte(uR - (1 - safeAlpha) * 14);
        } else if (isMauveBg && uR > uG + 8 && uB > uG + 8 && dist < outerTol * 1.15) {
          const neutralBase = Math.round((uR + uB) * 0.5);
          uG = Math.max(uG, neutralBase - 4);
        }
        d[i] = uR;
        d[i + 1] = uG;
        d[i + 2] = uB;
      } else if (isGreenStudioBg && !isBlueDenimBoundary && g > Math.max(r, b) + 4) {
        d[i + 1] = Math.max(r, b) + 1;
      }
      d[i + 3] = outAlpha;
    }
  }

  return { modified: true, purgedHolePixels };
}

/**
 * V5 Bidirectional AI × Studio-Backdrop Reconciler (`reconcileAiCutoutWithStudioBackdrop`):
 * 1) False-Negative Restoration: If semantic AI segmentation (`@imgly`) falsely eroded neutral/grey
 *    garments, shoes, or limbs connected to the main subject (`aiAlpha < 200`) where `origData`
 *    contradicts the studio key and V4/V5 matting confirms solid foreground, restores those pixels.
 * 2) False-Positive Boundary Erosion: Using `origData`'s exact row-wise scanline backdrop model
 *    `expectedBg(x, y)`, floods inward from transparent AI borders (`aiAlpha <= 15`) across any
 *    residual chromatic studio key puddles (e.g. cobalt/green/mauve floor puddles between shoes)
 *    left opaque by `@imgly`, while strictly protecting skin, white sneakers, and neutral garments.
 * 3) Universal 1–2px Chromatic Boundary Despill: Neutralizes cobalt/green/mauve edge halos on
 *    sneaker soles, trouser cuffs, and finger edges without shifting true garment colors.
 */
export function reconcileAiCutoutWithStudioBackdrop(
  origData: Uint8ClampedArray,
  aiData: Uint8ClampedArray,
  w: number,
  h: number,
  options: CutoutOptions = {}
): { restoredPixels: number; purgedAiFpPixels: number } {
  const nPx = w * h;
  if (w < 16 || h < 16 || origData.length < nPx * 4 || aiData.length < nPx * 4) {
    return { restoredPixels: 0, purgedAiFpPixels: 0 };
  }

  const bgModel = buildScanlineBackdropModel(origData, w, h);
  if (bgModel.alreadyTransparent || !bgModel.hasCoherentRowBackdrop) {
    return { restoredPixels: 0, purgedAiFpPixels: 0 };
  }

  const midRow = Math.floor(h * 0.5);
  const sampleER = (bgModel.leftR[midRow] + bgModel.rightR[midRow]) * 0.5;
  const sampleEG = (bgModel.leftG[midRow] + bgModel.rightG[midRow]) * 0.5;
  const sampleEB = (bgModel.leftB[midRow] + bgModel.rightB[midRow]) * 0.5;
  const explicitKeyRgb = parseStudioKeyHexToRgb(options.studioKeyHex);
  const refKeyR = isChromaticStudioBackdropRgb(sampleER, sampleEG, sampleEB)
    ? sampleER
    : (explicitKeyRgb?.[0] ?? sampleER);
  const refKeyG = isChromaticStudioBackdropRgb(sampleER, sampleEG, sampleEB)
    ? sampleEG
    : (explicitKeyRgb?.[1] ?? sampleEG);
  const refKeyB = isChromaticStudioBackdropRgb(sampleER, sampleEG, sampleEB)
    ? sampleEB
    : (explicitKeyRgb?.[2] ?? sampleEB);
  if (!isChromaticStudioBackdropRgb(refKeyR, refKeyG, refKeyB)) {
    return { restoredPixels: 0, purgedAiFpPixels: 0 };
  }

  const v4Copy = new Uint8ClampedArray(origData);
  const v4Res = cutoutStudioBackdropToRgba(v4Copy, w, h, options);
  const invW = w > 1 ? 1 / (w - 1) : 0;

  let restoredPixels = 0;
  if (v4Res.modified) {
    const canRestore = new Uint8Array(nPx);
    let candidateCount = 0;

    for (let y = 0; y < h; y += 1) {
      const lR = bgModel.leftR[y];
      const lG = bgModel.leftG[y];
      const lB = bgModel.leftB[y];
      const dR = bgModel.rightR[y] - lR;
      const dG = bgModel.rightG[y] - lG;
      const dB = bgModel.rightB[y] - lB;
      const rowOff = y * w;
      for (let x = 0; x < w; x += 1) {
        const p = rowOff + x;
        const i = p * 4;
        if (aiData[i + 3] >= 200) continue;
        if (v4Copy[i + 3] < 220) continue;

        const t = x * invW;
        const eR = lR + dR * t;
        const eG = lG + dG * t;
        const eB = lB + dB * t;
        const r = origData[i];
        const g = origData[i + 1];
        const b = origData[i + 2];
        const bgDist = Math.hypot(r - eR, g - eG, b - eB);
        const chroma = computeChromaticProjection(r, g, b, eR, eG, eB);
        // Never restore pixels matching the active chromatic studio backdrop key (even under
        // strong directional lighting where bgDist > 48 would otherwise fool Pass 1!).
        const isStudioKeyBackdropPixel =
          matchesChromaticStudioKeyPixel(r, g, b, eR, eG, eB, 185, 88) ||
          matchesChromaticStudioKeyPixel(r, g, b, refKeyR, refKeyG, refKeyB, 185, 88);

        const clearlyNonBackdrop =
          !isStudioKeyBackdropPixel &&
          (!chroma.isChromaticKey ||
            bgDist > 48 ||
            chroma.projRatio < 0.32 ||
            chroma.perpChroma > chroma.maxPerpAllowed * 1.15);
        if (clearlyNonBackdrop) {
          canRestore[p] = 1;
          candidateCount += 1;
        }
      }
    }

    if (candidateCount > 0) {
      // BFS from solid AI subject pixels (`aiAlpha >= 200`) into connected `canRestore` regions
      // so only garment/limb holes attached to the real subject are restored (never stray margin specks).
      const restored = new Uint8Array(nPx);
      const queue = new Int32Array(nPx);
      let head = 0;
      let tail = 0;

      for (let y = 0; y < h; y += 1) {
        const rowOff = y * w;
        for (let x = 0; x < w; x += 1) {
          const p = rowOff + x;
          if (!canRestore[p]) continue;
          const touchesAiFg =
            (x > 0 && aiData[(p - 1) * 4 + 3] >= 200) ||
            (x < w - 1 && aiData[(p + 1) * 4 + 3] >= 200) ||
            (y > 0 && aiData[(p - w) * 4 + 3] >= 200) ||
            (y < h - 1 && aiData[(p + w) * 4 + 3] >= 200);
          if (touchesAiFg) {
            restored[p] = 1;
            queue[tail++] = p;
          }
        }
      }

      while (head < tail) {
        const p = queue[head++];
        const x = p % w;
        const y = (p - x) / w;
        if (x > 0 && canRestore[p - 1] && !restored[p - 1]) {
          restored[p - 1] = 1;
          queue[tail++] = p - 1;
        }
        if (x < w - 1 && canRestore[p + 1] && !restored[p + 1]) {
          restored[p + 1] = 1;
          queue[tail++] = p + 1;
        }
        if (y > 0 && canRestore[p - w] && !restored[p - w]) {
          restored[p - w] = 1;
          queue[tail++] = p - w;
        }
        if (y < h - 1 && canRestore[p + w] && !restored[p + w]) {
          restored[p + w] = 1;
          queue[tail++] = p + w;
        }
      }

      for (let p = 0; p < nPx; p += 1) {
        if (!restored[p]) continue;
        const i = p * 4;
        aiData[i] = v4Copy[i];
        aiData[i + 1] = v4Copy[i + 1];
        aiData[i + 2] = v4Copy[i + 2];
        aiData[i + 3] = v4Copy[i + 3];
        restoredPixels += 1;
      }
    }
  }

  // Pass 2 (V5 FP Boundary Erosion): Erode boundary-connected chromatic studio backdrop puddles
  // left opaque by @imgly (e.g. cobalt floor puddles between shoes or green/mauve shadow pockets).
  const isGreenBg = isGreenStudioKeyRgb(refKeyR, refKeyG, refKeyB);
  const isCobaltBg = isCobaltStudioKeyRgb(refKeyR, refKeyG, refKeyB);
  const isMauveBg = isMauveStudioKeyRgb(refKeyR, refKeyG, refKeyB);
  const backdropIsWarm = refKeyR > refKeyG + 8 && refKeyG > refKeyB + 8 && refKeyR - refKeyB >= 24;

  const canPurgeFp = new Uint8Array(nPx);
  let fpCandidates = 0;
  let initialOpaqueCount = 0;
  if (isGreenBg || isCobaltBg || isMauveBg) {
    const floorBandY = Math.round(h * 0.72);
    for (let y = 0; y < h; y += 1) {
      const lR = bgModel.leftR[y];
      const lG = bgModel.leftG[y];
      const lB = bgModel.leftB[y];
      const dR = bgModel.rightR[y] - lR;
      const dG = bgModel.rightG[y] - lG;
      const dB = bgModel.rightB[y] - lB;
      const rowOff = y * w;
      const inFloorZone = y >= floorBandY;
      for (let x = 0; x < w; x += 1) {
        const p = rowOff + x;
        const i = p * 4;
        if (aiData[i + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) continue;
        initialOpaqueCount += 1;

        const t = x * invW;
        const eR = lR + dR * t;
        const eG = lG + dG * t;
        const eB = lB + dB * t;
        const r = origData[i];
        const g = origData[i + 1];
        const b = origData[i + 2];

        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        // Protect pure white sneakers/shirts, deep blacks, and human skin tones
        if ((lum >= 224 && sat <= 24) || lum <= 36) continue;
        if (!backdropIsWarm && r > g && g >= b - 3 && r - b >= 14 && r >= 68) continue;
        // Protect blue denim against green studio key
        if (isGreenBg && b >= g - 4 && b >= r + 14) continue;

        const cobaltDistLimit = inFloorZone ? 185 : 165;
        const otherDistLimit = inFloorZone ? 72 : 42;
        const matchesFpKey =
          matchesChromaticStudioKeyPixel(r, g, b, eR, eG, eB, cobaltDistLimit, otherDistLimit) ||
          matchesChromaticStudioKeyPixel(
            r,
            g,
            b,
            refKeyR,
            refKeyG,
            refKeyB,
            cobaltDistLimit,
            otherDistLimit
          );

        if (matchesFpKey) {
          canPurgeFp[p] = 1;
          fpCandidates += 1;
        }
      }
    }
  }

  let purgedAiFpPixels = 0;
  if (fpCandidates > 0) {
    const fpVisited = new Uint8Array(nPx);
    const fpQueue = new Int32Array(Math.min(nPx, fpCandidates + 16));
    const maxInteriorFp = Math.round(nPx * 0.18);
    const maxBorderFp = Math.round(nPx * 0.55);
    const minRemainingOpaque = Math.round(nPx * 0.06);
    let remainingOpaque = initialOpaqueCount;

    // Evaluate each boundary-connected FP component independently so smooth residual outer studio
    // slabs touching a canvas border can erode up to 55% (while >= 6% foreground remains),
    // whereas interior silhouette components stay strictly capped at <= 18% to protect garments.
    for (let seed = 0; seed < nPx; seed += 1) {
      if (!canPurgeFp[seed] || fpVisited[seed]) continue;
      const sx = seed % w;
      const sy = (seed - sx) / w;
      const seedTouchesTransparent =
        sx === 0 ||
        sx === w - 1 ||
        sy === 0 ||
        sy === h - 1 ||
        aiData[(seed - 1) * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD ||
        aiData[(seed + 1) * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD ||
        aiData[(seed - w) * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD ||
        aiData[(seed + w) * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD;
      if (!seedTouchesTransparent) continue;

      let fpHead = 0;
      let fpTail = 0;
      let touchesCanvasBorder = false;
      let stepSum = 0;
      let stepPairs = 0;
      fpVisited[seed] = 1;
      fpQueue[fpTail++] = seed;

      while (fpHead < fpTail) {
        const p = fpQueue[fpHead++];
        const x = p % w;
        const y = (p - x) / w;
        if (x === 0 || x === w - 1 || y === 0 || y === h - 1) {
          touchesCanvasBorder = true;
        }
        const pi = p * 4;
        if (x > 0 && canPurgeFp[p - 1] && !fpVisited[p - 1]) {
          fpVisited[p - 1] = 1;
          fpQueue[fpTail++] = p - 1;
        }
        if (x < w - 1 && canPurgeFp[p + 1]) {
          const qi = (p + 1) * 4;
          stepSum += Math.hypot(
            origData[pi] - origData[qi],
            origData[pi + 1] - origData[qi + 1],
            origData[pi + 2] - origData[qi + 2]
          );
          stepPairs += 1;
          if (!fpVisited[p + 1]) {
            fpVisited[p + 1] = 1;
            fpQueue[fpTail++] = p + 1;
          }
        }
        if (y > 0 && canPurgeFp[p - w] && !fpVisited[p - w]) {
          fpVisited[p - w] = 1;
          fpQueue[fpTail++] = p - w;
        }
        if (y < h - 1 && canPurgeFp[p + w]) {
          const qi = (p + w) * 4;
          stepSum += Math.hypot(
            origData[pi] - origData[qi],
            origData[pi + 1] - origData[qi + 1],
            origData[pi + 2] - origData[qi + 2]
          );
          stepPairs += 1;
          if (!fpVisited[p + w]) {
            fpVisited[p + w] = 1;
            fpQueue[fpTail++] = p + w;
          }
        }
      }

      const compMeanStep = stepPairs > 0 ? stepSum / stepPairs : 0;
      const withinSafeFpCap =
        fpTail <= maxInteriorFp ||
        (touchesCanvasBorder &&
          compMeanStep <= 10 &&
          fpTail <= maxBorderFp &&
          remainingOpaque - fpTail >= minRemainingOpaque);
      if (fpTail > 0 && withinSafeFpCap) {
        for (let k = 0; k < fpTail; k += 1) {
          const p = fpQueue[k];
          const i = p * 4;
          aiData[i] = 0;
          aiData[i + 1] = 0;
          aiData[i + 2] = 0;
          aiData[i + 3] = 0;
          purgedAiFpPixels += 1;
        }
        remainingOpaque -= fpTail;
      }
    }
  }

  // Pass 3 (V5 Universal Chromatic Boundary Despill): Clean 1px chromatic spill on sneaker soles,
  // trouser cuffs, and finger edges left by @imgly or newly exposed by FP erosion.
  const finalBgMask = new Uint8Array(nPx);
  for (let p = 0; p < nPx; p += 1) {
    if (aiData[p * 4 + 3] <= CORNER_ALPHA_OPAQUE_THRESHOLD) {
      finalBgMask[p] = 1;
    }
  }
  const despilledPixels = despillChromaticOutlinePixels(
    aiData,
    w,
    h,
    finalBgMask,
    refKeyR,
    refKeyG,
    refKeyB
  );

  return { restoredPixels, purgedAiFpPixels: purgedAiFpPixels + despilledPixels };
}

/**
 * V5 Global Hole-Aware Pure-JS Matting Engine:
 * - Pass 1: Row-wise Scanline Background Interpolation `expectedBg(x, y)` + 4-Border 8-Connected BFS with Sobel Edge Barrier
 * - Pass 2: Enclosed Interior Hole Connected-Component Detection & Purge (`alpha = 0` inside umbrella/arm/finger/leg/shoe loops)
 * - Pass 3 & 4: 1–2px Boundary Soft Alpha Ramp + Universal Color Unmixing & Despill (`C_clean = clamp((C_orig - (1 - alpha) * C_bg) / alpha)`)
 */
export function applyV4HoleAwareMattingOnCanvas(
  canvas: HTMLCanvasElement,
  options: CutoutOptions = {}
): { canvas: HTMLCanvasElement; modified: boolean; purgedHolePixels: number } {
  if (options.signal?.aborted) return { canvas, modified: false, purgedHolePixels: 0 };
  const w = canvas.width;
  const h = canvas.height;
  if (w < 16 || h < 16) return { canvas, modified: false, purgedHolePixels: 0 };

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { canvas, modified: false, purgedHolePixels: 0 };

  const imgData = ctx.getImageData(0, 0, w, h);
  const result = cutoutStudioBackdropToRgba(imgData.data, w, h, options);
  if (result.modified) {
    ctx.putImageData(imgData, 0, 0);
  }
  return { canvas, modified: result.modified, purgedHolePixels: result.purgedHolePixels };
}

export function applyV3ScanlineMattingOnCanvas(
  canvas: HTMLCanvasElement,
  options: CutoutOptions = {}
): HTMLCanvasElement {
  return applyV4HoleAwareMattingOnCanvas(canvas, options).canvas;
}

/**
 * Backward-compatible entry point used across VTON turnaround slicing and cache cleanup,
 * backed by the V5 Scanline-Interpolated + Enclosed-Hole Purge + Universal Despill matting engine.
 */
export function applyCornerBfsCutoutOnCanvas(
  canvas: HTMLCanvasElement,
  options: CutoutOptions = {}
): HTMLCanvasElement {
  return applyV4HoleAwareMattingOnCanvas(canvas, options).canvas;
}

/**
 * Zero-dependency V5 Scanline Flood-Fill + Enclosed-Hole Purge + Color Unmixing cutout returning RGBA PNG DataURL.
 */
export async function cornerBfsFloodFillCutout(
  imageSource: string | Blob,
  options: CutoutOptions = {}
): Promise<string> {
  if (options.signal?.aborted) return '';
  try {
    const { canvas } = await decodeImageSourceToCanvas(
      imageSource,
      options.maxDimension ?? DEFAULT_MAX_DIMENSION,
      options.signal
    );
    try {
      if (options.signal?.aborted) return '';
      applyV4HoleAwareMattingOnCanvas(canvas, options);
      if (options.signal?.aborted) return '';
      return canvas.toDataURL('image/png');
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch (err) {
    if (options.signal?.aborted || isCutoutAbortError(err)) return '';
    throw err;
  }
}

const IMGLY_GPU_TIMEOUT_MS = 3200;
const PRELOAD_NETWORK_ERROR_RE =
  /failed to fetch|fetch failed|load failed|networkerror|network error|network request failed|offline|econnrefused|econnreset|enotfound|etimedout|err_internet|err_network|err_connection|status(?:\s+code)?\s*[45]\d\d|\bhttp\s*[45]\d\d\b/i;

function isPreloadNetworkError(err: unknown, depth = 0): boolean {
  if (!err || depth > 2) return false;
  if (typeof err === 'string') {
    return PRELOAD_NETWORK_ERROR_RE.test(err);
  }
  if (typeof err !== 'object') return false;
  const record = err as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown };
  if (record.name === 'NetworkError') return true;
  if (typeof record.code === 'string' && PRELOAD_NETWORK_ERROR_RE.test(record.code)) return true;
  if (typeof record.message === 'string' && PRELOAD_NETWORK_ERROR_RE.test(record.message)) return true;
  if (record.cause && record.cause !== err) {
    return isPreloadNetworkError(record.cause, depth + 1);
  }
  return false;
}

function isPreloadAbortOrNetworkError(err: unknown): boolean {
  if (isCutoutAbortError(err)) return true;
  if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'TimeoutError') {
    return true;
  }
  return isPreloadNetworkError(err);
}

export async function probeImglyWebGpuAdapter(
  nav?: WebGpuNavigatorLike | null,
  win?: WebGpuWindowLike | null
): Promise<boolean> {
  if (!isDesktopForWebGpu(nav, win)) {
    return false;
  }
  const gpuNav = nav?.gpu;
  if (!gpuNav || typeof gpuNav.requestAdapter !== 'function') {
    return false;
  }
  let probeTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    const adapter = await Promise.race([
      gpuNav.requestAdapter(),
      new Promise<null>((resolve) => {
        probeTimer = setTimeout(() => resolve(null), 500);
      }),
    ]);
    return Boolean(adapter);
  } catch {
    return false;
  } finally {
    if (probeTimer !== null) {
      clearTimeout(probeTimer);
    }
  }
}

async function probeImglyWebGpuAvailable(): Promise<boolean> {
  if (imglyWebGpuProbeResult !== null) return imglyWebGpuProbeResult;
  const nav =
    typeof navigator !== 'undefined' ? (navigator as unknown as WebGpuNavigatorLike) : null;
  const win = typeof window !== 'undefined' ? (window as unknown as WebGpuWindowLike) : null;
  imglyWebGpuProbeResult = await probeImglyWebGpuAdapter(nav, win);
  return imglyWebGpuProbeResult;
}

export interface ImglyInferenceRunnerParams {
  inputBlob: Blob;
  removeFn: (blob: Blob, cfg: Record<string, unknown>) => Promise<Blob>;
  preloadFn?: (cfg: Record<string, unknown>) => Promise<void>;
  publicPath?: string;
  preferredDevice: 'gpu' | 'cpu';
  totalSignal: AbortSignal;
  callerSignal?: AbortSignal;
  gpuTimeoutMs?: number;
  onGpuTimeout?: () => void;
}

export interface ImglyInferenceRunnerResult {
  status: 'ok' | 'aborted' | 'unavailable';
  blob?: Blob;
  gpuTimedOut: boolean;
  sawCpuError: boolean;
  gpuBroken: boolean;
}

export async function runImglyInferenceWithPreload(
  params: ImglyInferenceRunnerParams
): Promise<ImglyInferenceRunnerResult> {
  const {
    inputBlob,
    removeFn,
    preloadFn,
    publicPath,
    preferredDevice,
    totalSignal,
    callerSignal,
    gpuTimeoutMs = IMGLY_GPU_TIMEOUT_MS,
    onGpuTimeout,
  } = params;

  if (totalSignal.aborted || callerSignal?.aborted) {
    return { status: 'aborted', gpuTimedOut: false, sawCpuError: false, gpuBroken: false };
  }

  let gpuBroken = false;
  if (preferredDevice === 'gpu') {
    // Share one config object with identical keys/order so the library reuses the preloaded session.
    const gpuConfig: Record<string, unknown> = {
      model: 'isnet_fp16',
      device: 'gpu',
      fetchArgs: { signal: totalSignal },
      ...(publicPath ? { publicPath } : {}),
      output: {
        format: 'image/png',
        quality: 0.92,
      },
    };
    let preloadOk = true;
    if (typeof preloadFn === 'function') {
      try {
        await preloadFn(gpuConfig);
      } catch (err) {
        if (callerSignal?.aborted || totalSignal.aborted) {
          return { status: 'aborted', gpuTimedOut: false, sawCpuError: false, gpuBroken: false };
        }
        // preload also initializes the ONNX session, so non-abort/non-network errors may be GPU failures.
        if (!isPreloadAbortOrNetworkError(err)) {
          gpuBroken = true;
        }
        preloadOk = false;
      }
      if (callerSignal?.aborted || totalSignal.aborted) {
        return { status: 'aborted', gpuTimedOut: false, sawCpuError: false, gpuBroken: false };
      }
    }

    if (preloadOk) {
      type GpuOutcome =
        | { kind: 'resolved'; blob: Blob }
        | { kind: 'rejected'; err: unknown }
        | { kind: 'gpu-timeout' }
        | { kind: 'total-abort' };

      let gpuPromise: Promise<GpuOutcome>;
      try {
        gpuPromise = Promise.resolve(removeFn(inputBlob, gpuConfig)).then(
          (blob): GpuOutcome => ({ kind: 'resolved', blob }),
          (err: unknown): GpuOutcome => ({ kind: 'rejected', err })
        );
      } catch (err) {
        gpuPromise = Promise.resolve<GpuOutcome>({ kind: 'rejected', err });
      }

      const timerRef: { id: ReturnType<typeof setTimeout> | null } = { id: null };
      const abortRef: { fn: (() => void) | null } = { fn: null };
      let raceOutcome: GpuOutcome;
      try {
        raceOutcome = await Promise.race([
          gpuPromise,
          new Promise<GpuOutcome>((resolve) => {
            timerRef.id = setTimeout(() => {
              resolve({ kind: 'gpu-timeout' });
            }, gpuTimeoutMs);
          }),
          new Promise<GpuOutcome>((resolve) => {
            if (totalSignal.aborted) {
              resolve({ kind: 'total-abort' });
              return;
            }
            abortRef.fn = () => resolve({ kind: 'total-abort' });
            totalSignal.addEventListener('abort', abortRef.fn, { once: true });
          }),
        ]);
      } finally {
        if (timerRef.id !== null) {
          clearTimeout(timerRef.id);
        }
        if (abortRef.fn !== null) {
          totalSignal.removeEventListener('abort', abortRef.fn);
        }
      }

      if (callerSignal?.aborted) {
        if (onGpuTimeout) {
          await gpuPromise;
        }
        return { status: 'aborted', gpuTimedOut: false, sawCpuError: false, gpuBroken };
      }
      if (raceOutcome.kind === 'gpu-timeout') {
        gpuBroken = true;
        if (onGpuTimeout) {
          onGpuTimeout();
          await gpuPromise;
        }
        return { status: 'unavailable', gpuTimedOut: true, sawCpuError: false, gpuBroken };
      }
      if (raceOutcome.kind === 'total-abort') {
        if (onGpuTimeout) {
          await gpuPromise;
        }
        // Total budget expired before the GPU timer: skip CPU without blaming WebGPU.
        return { status: 'unavailable', gpuTimedOut: true, sawCpuError: false, gpuBroken };
      }
      if (raceOutcome.kind === 'rejected') {
        if (totalSignal.aborted) {
          return { status: 'unavailable', gpuTimedOut: true, sawCpuError: false, gpuBroken };
        }
        gpuBroken = true;
      } else {
        if (totalSignal.aborted) {
          return { status: 'unavailable', gpuTimedOut: true, sawCpuError: false, gpuBroken };
        }
        if (raceOutcome.blob && raceOutcome.blob.size > 0) {
          return {
            status: 'ok',
            blob: raceOutcome.blob,
            gpuTimedOut: false,
            sawCpuError: false,
            gpuBroken,
          };
        }
      }
    }
  }

  try {
    const cpuBlob = await removeFn(inputBlob, {
      model: 'isnet_fp16',
      device: 'cpu',
      fetchArgs: { signal: totalSignal },
      ...(publicPath ? { publicPath } : {}),
      output: {
        format: 'image/png',
        quality: 0.92,
      },
    });
    if (callerSignal?.aborted || totalSignal.aborted) {
      return { status: 'aborted', gpuTimedOut: false, sawCpuError: false, gpuBroken };
    }
    if (cpuBlob && cpuBlob.size > 0) {
      return { status: 'ok', blob: cpuBlob, gpuTimedOut: false, sawCpuError: false, gpuBroken };
    }
    return { status: 'unavailable', gpuTimedOut: false, sawCpuError: false, gpuBroken };
  } catch {
    if (callerSignal?.aborted) {
      return { status: 'aborted', gpuTimedOut: false, sawCpuError: false, gpuBroken };
    }
    return { status: 'unavailable', gpuTimedOut: false, sawCpuError: true, gpuBroken };
  }
}

type ImglySemanticResult =
  | { status: 'ok'; blob: Blob }
  | { status: 'aborted' }
  | { status: 'unavailable' };

async function tryImglySemanticCutout(
  canvas: HTMLCanvasElement,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<ImglySemanticResult> {
  if (signal?.aborted) return { status: 'aborted' };
  if (Date.now() < imglyCircuitOpenUntil) return { status: 'unavailable' };
  if (typeof navigator !== 'undefined' && navigator.webdriver) return { status: 'unavailable' };
  // Skip ONNX model download on tiny synthetic test fixtures (<160px)
  if (canvas.width < 160 || canvas.height < 160) return { status: 'unavailable' };

  const inputBlob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), 'image/png');
    } catch {
      resolve(null);
    }
  });
  if (signal?.aborted) return { status: 'aborted' };
  if (!inputBlob) return { status: 'unavailable' };

  const linked = createLinkedAbortController(signal, timeoutMs);
  let gpuTimedOut = false;
  let sawCpuError = false;
  try {
    const taskRes = await runExclusiveImglyTask<ImglySemanticResult>(async () => {
      if (linked.controller.signal.aborted) return { status: 'aborted' };
      const publicPath = resolveImglyPublicPath();
      const mod = await import('@imgly/background-removal');
      if (linked.controller.signal.aborted) return { status: 'aborted' };
      const removeFn = (mod.removeBackground ?? mod.default) as unknown as
        | ((blob: Blob, cfg: Record<string, unknown>) => Promise<Blob>)
        | undefined;
      if (typeof removeFn !== 'function') {
        throw new Error('removeBackground export missing');
      }
      const preloadFn = mod.preload as unknown as
        | ((cfg: Record<string, unknown>) => Promise<void>)
        | undefined;

      // Option C: Prefer WebGPU (`device: 'gpu'`) on desktop when adapter is available, with safe CPU fallback.
      const hasWebGpu = imglyWebGpuCircuitBroken ? false : await probeImglyWebGpuAvailable();
      if (linked.controller.signal.aborted) return { status: 'aborted' };
      const preferredDevice = resolvePreferredImglyDevice({ hasWebGpu });
      const runRes = await runImglyInferenceWithPreload({
        inputBlob,
        removeFn,
        preloadFn,
        publicPath,
        preferredDevice,
        totalSignal: linked.controller.signal,
        callerSignal: signal,
        onGpuTimeout: () => {
          imglyWebGpuCircuitBroken = true;
          gpuTimedOut = true;
          linked.controller.abort('gpu-timeout');
        },
      });
      if (runRes.gpuBroken) {
        imglyWebGpuCircuitBroken = true;
      }
      if (runRes.gpuTimedOut) {
        gpuTimedOut = true;
      }
      if (runRes.sawCpuError) {
        sawCpuError = true;
      }
      if (runRes.status === 'ok' && runRes.blob) {
        imglyFailureCount = 0;
        imglyCircuitOpenUntil = 0;
        return { status: 'ok', blob: runRes.blob };
      }
      return { status: runRes.status === 'aborted' ? 'aborted' : 'unavailable' };
    }, linked.controller.signal);

    if (signal?.aborted) return { status: 'aborted' };
    if (taskRes.aborted || sawCpuError || gpuTimedOut) {
      // Caller aborts return early above so they never trip the cooldown circuit.
      imglyFailureCount += 1;
      if (imglyFailureCount >= IMGLY_MAX_CONSECUTIVE_FAILURES) {
        imglyCircuitOpenUntil = Date.now() + IMGLY_CIRCUIT_COOLDOWN_MS;
      }
      return { status: 'unavailable' };
    }
    return taskRes.value ?? { status: 'unavailable' };
  } catch {
    // Open cooldown circuit after repeated failures so subpath/offline/WASM-constrained
    // environments fall back instantaneously to the V5 Pure-JS Hole-Aware Matting Engine,
    // while still recovering automatically after IMGLY_CIRCUIT_COOLDOWN_MS.
    if (signal?.aborted) return { status: 'aborted' };
    imglyFailureCount += 1;
    if (imglyFailureCount >= IMGLY_MAX_CONSECUTIVE_FAILURES) {
      imglyCircuitOpenUntil = Date.now() + IMGLY_CIRCUIT_COOLDOWN_MS;
    }
    return { status: 'unavailable' };
  } finally {
    linked.cleanup();
  }
}

/**
 * Primary Model Background Removal Service:
 * 1) Downscales `> 2048px` inputs to prevent mobile/WebView OOM.
 * 2) Attempts subpath-safe `@imgly/background-removal` (`isnet_fp16`) semantic segmentation
 *    using WebGPU acceleration when available, with instant safe CPU WASM fallback.
 * 3) Runs V5 Bidirectional AI × Chroma reconciliation (FN garment restoration + FP chromatic puddle
 *    erosion + universal despill), followed by V5 Enclosed-Hole Purge for finger slits & shoe gaps.
 */
export async function removeModelBackgroundToPng(
  imageSource: string | Blob,
  options: CutoutOptions = {}
): Promise<string> {
  if (options.signal?.aborted) {
    return '';
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return typeof imageSource === 'string' ? imageSource : '';
  }

  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D;
  try {
    ({ canvas, ctx } = await decodeImageSourceToCanvas(
      imageSource,
      options.maxDimension ?? DEFAULT_MAX_DIMENSION,
      options.signal
    ));
  } catch (err) {
    if (options.signal?.aborted || isCutoutAbortError(err)) return '';
    throw err;
  }

  try {
    if (options.signal?.aborted) return '';
    let origPixels: Uint8ClampedArray | null = null;
    let mattingOptions = options;
    let alreadyNativeTransparent = false;
    if (canvas.width >= 16 && canvas.height >= 16) {
      try {
        origPixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const cornersTransparent = areFourCornersTransparent(
          origPixels,
          canvas.width,
          canvas.height,
          CORNER_ALPHA_OPAQUE_THRESHOLD
        );
        const inferredBackdropRgb = options.inferredBackdropRgb
          ? options.inferredBackdropRgb
          : inferOuterPerimeterBackdropRgb(origPixels, canvas.width, canvas.height);

        if (cornersTransparent) {
          let opaqueSamples = 0;
          const totalSamples = Math.max(1, Math.floor(origPixels.length / 16));
          for (let i = 3; i < origPixels.length; i += 16) {
            if (origPixels[i] > 32) opaqueSamples += 1;
          }
          const opaqueRatio = opaqueSamples / totalSamples;
          if (opaqueRatio >= 0.015 && opaqueRatio <= 0.96) {
            if (options.nativeAlpha) {
              // Nano Banana 3 native RGBA PNG: skip @imgly WASM & chroma-key matting completely!
              return typeof imageSource === 'string' &&
                (imageSource.startsWith('data:image/png') ||
                  imageSource.startsWith('data:image/webp'))
                ? imageSource
                : canvas.toDataURL('image/png');
            }
            if (!inferredBackdropRgb) {
              // Entire outer 4% border is already transparent — no need to run @imgly segmentation
              alreadyNativeTransparent = true;
            }
          }
        }

        if (!options.inferredBackdropRgb && inferredBackdropRgb) {
          mattingOptions = { ...options, inferredBackdropRgb };
        }
      } catch {
        // Ignore perimeter inference failures on tainted or unreadable canvases
      }
    }

    if (options.signal?.aborted) return '';

    if (!options.skipAiModel && !alreadyNativeTransparent) {
      const aiRes = await tryImglySemanticCutout(
        canvas,
        options.aiTimeoutMs ?? DEFAULT_AI_TIMEOUT_MS,
        options.signal
      );
      if (aiRes.status === 'aborted' || options.signal?.aborted) return '';
      if (aiRes.status === 'ok') {
        const { canvas: aiCanvas, ctx: aiCtx } = await decodeImageSourceToCanvas(
          aiRes.blob,
          options.maxDimension ?? DEFAULT_MAX_DIMENSION,
          options.signal
        );
        try {
          if (options.signal?.aborted) return '';
          const aiImageData = aiCtx.getImageData(0, 0, aiCanvas.width, aiCanvas.height);
          const aiData = aiImageData.data;
          let opaquePixels = 0;
          for (let i = 3; i < aiData.length; i += 16) {
            if (aiData[i] > 32) opaquePixels += 1;
          }
          const totalSampled = Math.max(1, Math.floor(aiData.length / 16));
          const opaqueRatio = opaquePixels / totalSampled;

          // Ensure AI segmentation did not wipe the subject, run V5 bidirectional reconciliation
          // (FN restore + FP chroma puddle erosion + universal despill), then enclosed-hole purge!
          if (opaqueRatio >= 0.025 && opaqueRatio <= 0.97) {
            if (options.signal?.aborted) return '';
            if (origPixels && aiCanvas.width === canvas.width && aiCanvas.height === canvas.height) {
              const reconciled = reconcileAiCutoutWithStudioBackdrop(
                origPixels,
                aiData,
                aiCanvas.width,
                aiCanvas.height,
                mattingOptions
              );
              if (reconciled.restoredPixels > 0 || reconciled.purgedAiFpPixels > 0) {
                aiCtx.putImageData(aiImageData, 0, 0);
              }
            }
            if (options.signal?.aborted) return '';
            applyV4HoleAwareMattingOnCanvas(aiCanvas, mattingOptions);
            if (options.signal?.aborted) return '';
            return aiCanvas.toDataURL('image/png');
          }
        } finally {
          aiCanvas.width = 0;
          aiCanvas.height = 0;
        }
      }
    }

    if (options.signal?.aborted) return '';
    applyV4HoleAwareMattingOnCanvas(canvas, mattingOptions);
    if (options.signal?.aborted) return '';
    return canvas.toDataURL('image/png');
  } catch (err) {
    if (options.signal?.aborted || isCutoutAbortError(err)) return '';
    return typeof imageSource === 'string' ? imageSource : '';
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Alpha & Enclosed-Hole Verification Guard (`ensureTransparentCutout`):
 * Inspects the 4 corner pixels `(2,2)`, `(w-3,2)`, `(2,h-3)`, `(w-3,h-3)` AND checks for
 * trapped interior studio-backdrop holes (finger slits, under-shoe puddles) and chromatic edge
 * spill across newly generated and cached images.
 */
export async function ensureTransparentCutout(
  imageSource: string | Blob,
  options: CutoutOptions = {}
): Promise<string> {
  if (options.signal?.aborted) return '';
  if (!imageSource) return '';
  if (typeof imageSource === 'string') {
    if (
      !imageSource.startsWith('data:image/') &&
      !imageSource.startsWith('blob:') &&
      !imageSource.startsWith('/') &&
      !/^https?:\/\//i.test(imageSource)
    ) {
      return imageSource;
    }
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return imageSource;
    }
    // Non-alpha data URLs (e.g. JPEG) cannot hold alpha -> always run full cutout (PNG & WebP support alpha)
    if (
      imageSource.startsWith('data:image/') &&
      !imageSource.startsWith('data:image/png') &&
      !imageSource.startsWith('data:image/webp')
    ) {
      return removeModelBackgroundToPng(imageSource, options);
    }
  } else if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return '';
  }

  try {
    const { canvas, ctx } = await decodeImageSourceToCanvas(
      imageSource,
      options.maxDimension ?? DEFAULT_MAX_DIMENSION,
      options.signal
    );
    try {
      if (options.signal?.aborted) return '';
      const w = canvas.width;
      const h = canvas.height;
      if (w < 16 || h < 16) {
        return typeof imageSource === 'string' ? imageSource : canvas.toDataURL('image/png');
      }
      const d = ctx.getImageData(0, 0, w, h).data;
      if (
        typeof imageSource === 'string' &&
        (imageSource.startsWith('data:image/png') || imageSource.startsWith('data:image/webp')) &&
        areFourCornersTransparent(d, w, h, CORNER_ALPHA_OPAQUE_THRESHOLD)
      ) {
        // Nano Banana 3 native RGBA PNG already has crisp true transparency — preserve verbatim!
        if (options.nativeAlpha) {
          return imageSource;
        }
        if (options.signal?.aborted) return '';
        // Even when outer corners are already transparent, purge any trapped enclosed holes & edge spill!
        const holeSweep = applyV4HoleAwareMattingOnCanvas(canvas, options);
        if (options.signal?.aborted) return '';
        if (holeSweep.modified) {
          if (imageSource.startsWith('data:image/webp')) {
            const webpOut = canvas.toDataURL('image/webp', 0.9);
            if (webpOut.startsWith('data:image/webp;base64,')) {
              return webpOut;
            }
          }
          return canvas.toDataURL('image/png');
        }
        return imageSource;
      }

      // At least one corner had `alpha > 15` -> run full cutout pipeline!
      canvas.width = 0;
      canvas.height = 0;
      return removeModelBackgroundToPng(imageSource, options);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch (err) {
    if (options.signal?.aborted || isCutoutAbortError(err)) return '';
    return typeof imageSource === 'string' ? imageSource : '';
  }
}

/**
 * Backward-compatible alias for `ensureTransparentCutout` accepting `data:image/...` strings.
 */
export async function ensureTransparentCutoutDataUrl(
  dataUrl: string,
  options: CutoutOptions = {}
): Promise<string> {
  if (!dataUrl || typeof dataUrl !== 'string') return dataUrl;
  return ensureTransparentCutout(dataUrl, options);
}
