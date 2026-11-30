/**
 * Screen capture, WebGL pre-render notification, scrubbed runtime diagnostics ring buffer,
 * and floating feedback cloud positioning helpers.
 */

export const BEFORE_SCREENSHOT_EVENT = 'ainvtry:before-screenshot';
export const OPEN_FEEDBACK_EVENT = 'ainvtry:open-feedback';
export const CLOUD_POSITION_STORAGE_KEY = 'ainventory_cbt_cloud_pos_v1';
export const DRAG_THRESHOLD_PX = 8;
export const MAX_DIAGNOSTICS_ENTRIES = 20;
export const MAX_CAPTURE_WIDTH_PX = 1280;
export const TARGET_SCREENSHOT_MAX_BYTES = 400 * 1024;

export const DEFAULT_CLOUD_POS_RATIO = {
  xRatio: 0.04,
  yRatio: 0.42,
} as const;

export const DEFAULT_CLOUD_MARGINS = {
  left: 8,
  right: 8,
  top: 56,
  bottom: 86,
} as const;

export interface CloudPosition {
  readonly x: number;
  readonly y: number;
}

export interface CloudPositionRatio {
  readonly xRatio: number;
  readonly yRatio: number;
}

export interface ClampCloudBounds {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly buttonWidth: number;
  readonly buttonHeight: number;
  readonly marginLeft?: number;
  readonly marginRight?: number;
  readonly marginTop?: number;
  readonly marginBottom?: number;
}

export interface DiagnosticEntry {
  readonly timestamp: string;
  readonly kind: 'error' | 'unhandledrejection';
  readonly message: string;
  readonly source?: string;
  readonly line?: number;
  readonly col?: number;
}

export interface ScreenCaptureResult {
  readonly dataUrl: string | null;
  readonly width: number;
  readonly height: number;
  readonly bytes?: number;
  readonly warning?: string;
}

const TRANSPARENT_PIXEL_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const CROSS_ORIGIN_MAP_TILE_HOST_RE =
  /(?:^|\.)(?:googleapis\.com|gstatic\.com|google\.com|ggpht\.com|openstreetmap\.org|mapbox\.com)$/i;

function clampUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function resolveAxisLimits(bounds: ClampCloudBounds) {
  const vw = Number.isFinite(bounds.viewportWidth) && bounds.viewportWidth > 0 ? bounds.viewportWidth : 390;
  const vh = Number.isFinite(bounds.viewportHeight) && bounds.viewportHeight > 0 ? bounds.viewportHeight : 844;
  const bw = Number.isFinite(bounds.buttonWidth) && bounds.buttonWidth > 0 ? bounds.buttonWidth : 84;
  const bh = Number.isFinite(bounds.buttonHeight) && bounds.buttonHeight > 0 ? bounds.buttonHeight : 44;

  const marginLeft =
    Number.isFinite(bounds.marginLeft) && (bounds.marginLeft as number) >= 0
      ? (bounds.marginLeft as number)
      : DEFAULT_CLOUD_MARGINS.left;
  const marginRight =
    Number.isFinite(bounds.marginRight) && (bounds.marginRight as number) >= 0
      ? (bounds.marginRight as number)
      : DEFAULT_CLOUD_MARGINS.right;
  const marginTop =
    Number.isFinite(bounds.marginTop) && (bounds.marginTop as number) >= 0
      ? (bounds.marginTop as number)
      : DEFAULT_CLOUD_MARGINS.top;
  const marginBottom =
    Number.isFinite(bounds.marginBottom) && (bounds.marginBottom as number) >= 0
      ? (bounds.marginBottom as number)
      : DEFAULT_CLOUD_MARGINS.bottom;

  const minX = marginLeft;
  const maxX = Math.max(minX, vw - bw - marginRight);
  const minY = marginTop;
  const maxY = Math.max(minY, vh - bh - marginBottom);

  return { minX, maxX, minY, maxY };
}

/**
 * Clamps floating cloud coordinates inside safe viewport bounds so the button
 * never collides with the top HUD, bottom navigation dock, or viewport edges.
 */
export function clampCloudPosition(
  x: number,
  y: number,
  bounds: ClampCloudBounds
): CloudPosition {
  const { minX, maxX, minY, maxY } = resolveAxisLimits(bounds);
  const safeX = Number.isFinite(x) ? x : maxX;
  const safeY = Number.isFinite(y) ? y : minY + (maxY - minY) * DEFAULT_CLOUD_POS_RATIO.yRatio;

  return {
    x: Math.round(Math.min(maxX, Math.max(minX, safeX))),
    y: Math.round(Math.min(maxY, Math.max(minY, safeY))),
  };
}

/**
 * Projects normalized `{ xRatio, yRatio }` coordinates into clamped pixel positions.
 */
export function resolveCloudPositionFromRatio(
  ratio: Partial<CloudPositionRatio> | null | undefined,
  bounds: ClampCloudBounds
): CloudPosition {
  const { minX, maxX, minY, maxY } = resolveAxisLimits(bounds);
  const xRatio = clampUnit(Number(ratio?.xRatio), DEFAULT_CLOUD_POS_RATIO.xRatio);
  const yRatio = clampUnit(Number(ratio?.yRatio), DEFAULT_CLOUD_POS_RATIO.yRatio);
  return clampCloudPosition(
    minX + (maxX - minX) * xRatio,
    minY + (maxY - minY) * yRatio,
    bounds
  );
}

/**
 * Converts a pixel position back into a viewport-independent `{ xRatio, yRatio }` pair
 * for persistence across window resize and device rotation.
 */
export function toCloudPositionRatio(
  pos: CloudPosition,
  bounds: ClampCloudBounds
): CloudPositionRatio {
  const { minX, maxX, minY, maxY } = resolveAxisLimits(bounds);
  const clamped = clampCloudPosition(pos.x, pos.y, bounds);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  return {
    xRatio: spanX > 0 ? Number(((clamped.x - minX) / spanX).toFixed(4)) : DEFAULT_CLOUD_POS_RATIO.xRatio,
    yRatio: spanY > 0 ? Number(((clamped.y - minY) / spanY).toFixed(4)) : DEFAULT_CLOUD_POS_RATIO.yRatio,
  };
}

/**
 * Returns true when pointer movement strictly exceeds the drag threshold (default 8px),
 * suppressing click activation so dragging never opens the feedback sheet accidentally.
 */
export function isDragExceeded(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  thresholdPx: number = DRAG_THRESHOLD_PX
): boolean {
  if (
    !Number.isFinite(startX) ||
    !Number.isFinite(startY) ||
    !Number.isFinite(currentX) ||
    !Number.isFinite(currentY)
  ) {
    return false;
  }
  const safeThreshold = Number.isFinite(thresholdPx) && thresholdPx >= 0 ? thresholdPx : DRAG_THRESHOLD_PX;
  const distance = Math.hypot(currentX - startX, currentY - startY);
  return distance > safeThreshold + 1e-9;
}

/**
 * Scrubs Bearer tokens, JWTs, API keys, passwords, and sensitive query/header secrets
 * from diagnostic strings before storing or transmitting telemetry.
 */
export function scrubSecretText(raw: string, maxLength = 500): string {
  const text = String(raw || '');
  if (!text) return '';

  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{4,}/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{6,}/gi, 'Basic [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_JWT]')
    .replace(/\b(re_|sk[-_]|ghp_|gho_|AIza)[A-Za-z0-9_-]{10,}\b/g, '$1[REDACTED]')
    .replace(
      /(["']?(?:access_?token|refresh_?token|auth_?token|ainventory_auth_token|token|password|passwd|secret|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*["']?)([^"'\s;,&}]+)/gi,
      '$1[REDACTED]'
    )
    .slice(0, maxLength);
}

function scrubSourceUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  const stripped = String(rawUrl).split('?')[0]?.split('#')[0] || '';
  const cleaned = scrubSecretText(stripped, 200);
  return cleaned || undefined;
}

let diagnosticsRing: DiagnosticEntry[] = [];
let diagnosticsInstallCount = 0;
let attachedErrorHandler: ((event: ErrorEvent) => void) | null = null;
let attachedRejectionHandler: ((event: PromiseRejectionEvent) => void) | null = null;

export function recordDiagnosticEntry(
  entry: Omit<DiagnosticEntry, 'timestamp'> & { timestamp?: string }
): void {
  const cleanMessage = scrubSecretText(entry.message || 'Unknown error', 500) || 'Unknown error';
  const normalized: DiagnosticEntry = {
    timestamp: entry.timestamp || new Date().toISOString(),
    kind: entry.kind,
    message: cleanMessage,
    ...(entry.source ? { source: scrubSourceUrl(entry.source) } : {}),
    ...(typeof entry.line === 'number' && Number.isFinite(entry.line) ? { line: entry.line } : {}),
    ...(typeof entry.col === 'number' && Number.isFinite(entry.col) ? { col: entry.col } : {}),
  };

  diagnosticsRing = [...diagnosticsRing, normalized].slice(-MAX_DIAGNOSTICS_ENTRIES);
}

export function getRecentDiagnostics(): DiagnosticEntry[] {
  return diagnosticsRing.map((item) => ({ ...item }));
}

export function clearDiagnosticsForTests(): void {
  diagnosticsRing = [];
}

/**
 * Installs lightweight global `error` and `unhandledrejection` listeners feeding a
 * secret-scrubbed 20-entry ring buffer. Reference-counted so multiple mounts share
 * a single listener pair and clean up cleanly on unmount.
 */
export function installDiagnosticsCollector(): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }

  diagnosticsInstallCount += 1;

  if (!attachedErrorHandler) {
    attachedErrorHandler = (event: ErrorEvent) => {
      const errorObj = event.error instanceof Error ? event.error : null;
      const rawMsg =
        event.message ||
        errorObj?.message ||
        (typeof event.error === 'string' ? event.error : 'Unhandled window error');
      recordDiagnosticEntry({
        kind: 'error',
        message: rawMsg,
        source: event.filename || undefined,
        line: typeof event.lineno === 'number' && event.lineno > 0 ? event.lineno : undefined,
        col: typeof event.colno === 'number' && event.colno > 0 ? event.colno : undefined,
      });
    };
    window.addEventListener('error', attachedErrorHandler);
  }

  if (!attachedRejectionHandler) {
    attachedRejectionHandler = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const rawMsg =
        reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : typeof reason === 'string'
            ? reason
            : (() => {
                try {
                  return JSON.stringify(reason);
                } catch {
                  return String(reason || 'Unhandled promise rejection');
                }
              })();
      recordDiagnosticEntry({
        kind: 'unhandledrejection',
        message: rawMsg || 'Unhandled promise rejection',
      });
    };
    window.addEventListener('unhandledrejection', attachedRejectionHandler);
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    diagnosticsInstallCount = Math.max(0, diagnosticsInstallCount - 1);
    if (diagnosticsInstallCount === 0 && typeof window !== 'undefined') {
      if (attachedErrorHandler) {
        window.removeEventListener('error', attachedErrorHandler);
        attachedErrorHandler = null;
      }
      if (attachedRejectionHandler) {
        window.removeEventListener('unhandledrejection', attachedRejectionHandler);
        attachedRejectionHandler = null;
      }
    }
  };
}

function isCrossOriginMapImage(el: Element): boolean {
  if (el.tagName !== 'IMG') return false;
  const src = el.getAttribute('src') || '';
  if (!src || src.startsWith('data:') || src.startsWith('blob:') || src.startsWith('/')) {
    return false;
  }
  try {
    const baseHref = typeof window !== 'undefined' && window.location ? window.location.href : 'https://ainvtry.com/';
    const parsed = new URL(src, baseHref);
    if (typeof window !== 'undefined' && window.location && parsed.origin === window.location.origin) {
      return false;
    }
    return CROSS_ORIGIN_MAP_TILE_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Node filter passed to `modern-screenshot`'s `domToCanvas` to exclude the feedback
 * floating button, feedback modal/sheet, iframes, and cross-origin map tiles.
 */
export function shouldIncludeNodeInCapture(node: Node): boolean {
  if (!node || node.nodeType !== 1) return true;
  const el = node as Element;

  if (
    el.getAttribute('data-feedback-capture-ignore') === 'true' ||
    el.getAttribute('data-cbt-feedback-sheet') === 'true'
  ) {
    return false;
  }

  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'IFRAME' || tag === 'SCRIPT' || tag === 'NOSCRIPT') {
    return false;
  }

  if (
    el.classList?.contains('gm-style') ||
    el.classList?.contains('gm-iv-container') ||
    el.classList?.contains('gm-svpc')
  ) {
    return false;
  }

  if (isCrossOriginMapImage(el)) {
    return false;
  }

  return true;
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const base64Len = dataUrl.length - commaIdx - 1;
  return Math.ceil((base64Len * 3) / 4);
}

function tryExportCanvasDataUrl(
  canvas: HTMLCanvasElement,
  quality: number
): string | null {
  try {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp && webp.startsWith('data:image/webp;base64,')) {
      return webp;
    }
  } catch {
    // Fall through to JPEG attempt
  }

  try {
    const jpeg = canvas.toDataURL('image/jpeg', quality);
    if (jpeg && jpeg.startsWith('data:image/jpeg;base64,')) {
      return jpeg;
    }
  } catch {
    return null;
  }

  return null;
}

function resolveBodyBackgroundColor(): string {
  try {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const theme = document.documentElement?.getAttribute('data-theme');
      const fallback = theme === 'dark' ? '#000000' : '#ffffff';
      const computed = window.getComputedStyle(document.body)?.backgroundColor;
      if (computed && computed !== 'rgba(0, 0, 0, 0)' && computed !== 'transparent') {
        return computed;
      }
      return fallback;
    }
  } catch {
    // Ignore computed style error
  }
  return '#ffffff';
}

function scaleCanvasToMaxWidth(
  source: HTMLCanvasElement,
  maxWidth: number,
  bgColor: string
): HTMLCanvasElement {
  const srcW = Math.max(1, source.width);
  const srcH = Math.max(1, source.height);
  const scale = srcW > maxWidth ? maxWidth / srcW : 1;
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    return source;
  }

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, outW, outH);
  return outCanvas;
}

function encodeCanvasUnderBudget(
  initialCanvas: HTMLCanvasElement,
  bgColor: string
): { dataUrl: string | null; width: number; height: number; bytes: number } {
  const qualitySteps = [0.82, 0.72, 0.62, 0.5];
  let workingCanvas = scaleCanvasToMaxWidth(initialCanvas, MAX_CAPTURE_WIDTH_PX, bgColor);

  for (let pass = 0; pass < 2; pass += 1) {
    for (const q of qualitySteps) {
      const encoded = tryExportCanvasDataUrl(workingCanvas, q);
      if (!encoded) continue;
      const bytes = estimateBase64Bytes(encoded);
      if (bytes <= TARGET_SCREENSHOT_MAX_BYTES) {
        return {
          dataUrl: encoded,
          width: workingCanvas.width,
          height: workingCanvas.height,
          bytes,
        };
      }
    }

    // Still above 400KB: downscale once more for ultra-dense viewports
    const reducedMaxWidth = Math.max(480, Math.round(workingCanvas.width * 0.72));
    workingCanvas = scaleCanvasToMaxWidth(workingCanvas, reducedMaxWidth, bgColor);
  }

  const finalEncoded = tryExportCanvasDataUrl(workingCanvas, 0.45);
  if (!finalEncoded) {
    return { dataUrl: null, width: 0, height: 0, bytes: 0 };
  }
  return {
    dataUrl: finalEncoded,
    width: workingCanvas.width,
    height: workingCanvas.height,
    bytes: estimateBase64Bytes(finalEncoded),
  };
}

function captureViaCanvasComposite(
  viewportW: number,
  viewportH: number,
  scale: number,
  bgColor: string
): HTMLCanvasElement | null {
  try {
    const outW = Math.max(1, Math.round(viewportW * scale));
    const outH = Math.max(1, Math.round(viewportH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, outW, outH);
    ctx.scale(scale, scale);

    const nodes = document.querySelectorAll('canvas, img');
    for (const node of Array.from(nodes)) {
      if (!shouldIncludeNodeInCapture(node)) continue;
      const el = node as HTMLElement;
      if (el.closest('[data-feedback-capture-ignore="true"], [data-cbt-feedback-sheet="true"]')) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.bottom < 0 || rect.right < 0 || rect.top > viewportH || rect.left > viewportW) {
        continue;
      }
      try {
        if (node instanceof HTMLCanvasElement) {
          ctx.drawImage(node, rect.left, rect.top, rect.width, rect.height);
        } else if (node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0) {
          ctx.drawImage(node, rect.left, rect.top, rect.width, rect.height);
        }
      } catch {
        // Skip tainted cross-origin media cleanly
      }
    }
    return canvas;
  } catch {
    return null;
  }
}

/**
 * Captures the currently visible application viewport cleanly:
 * 1. Dispatches `ainvtry:before-screenshot` synchronously so WebGL stages flush a fresh frame.
 * 2. Renders `document.body` (cropped to viewport) via `modern-screenshot`'s `domToCanvas`
 *    with `font: false` (no remote font stalls) and cross-origin skip filter.
 * 3. Falls back to fast direct Canvas+Image compositing if DOM serialization ever fails/times out.
 * 4. Scales cleanly to <= 1280px wide and encodes WebP (quality 0.82, JPEG fallback) <= 400KB.
 * Never throws unhandled errors.
 */
export async function captureAppViewportScreenshot(): Promise<ScreenCaptureResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return {
      dataUrl: null,
      width: 0,
      height: 0,
      warning: 'capture_unavailable_in_non_browser_env',
    };
  }

  try {
    // Synchronously notify Three.js WebGL stages to paint a fresh frame into their preserved drawing buffer
    window.dispatchEvent(new CustomEvent(BEFORE_SCREENSHOT_EVENT));
  } catch {
    // Non-fatal; proceed with DOM capture
  }

  const viewportW = Math.max(
    1,
    Math.round(window.innerWidth || document.documentElement?.clientWidth || 390)
  );
  const viewportH = Math.max(
    1,
    Math.round(window.innerHeight || document.documentElement?.clientHeight || 844)
  );
  const scrollX = Math.max(0, Math.round(window.scrollX || document.documentElement?.scrollLeft || 0));
  const scrollY = Math.max(0, Math.round(window.scrollY || document.documentElement?.scrollTop || 0));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const captureScale = Math.min(dpr, MAX_CAPTURE_WIDTH_PX / viewportW) || 1;
  const bgColor = resolveBodyBackgroundColor();
  const origin = window.location?.origin || '';

  let rawCanvas: HTMLCanvasElement | null = null;
  let captureErrReason = '';

  try {
    const { domToCanvas } = await import('modern-screenshot');

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const capturePromise = domToCanvas(document.body, {
      width: viewportW,
      height: viewportH,
      scale: captureScale,
      backgroundColor: bgColor,
      font: false,
      style:
        scrollX > 0 || scrollY > 0
          ? {
              marginLeft: `${-scrollX}px`,
              marginTop: `${-scrollY}px`,
            }
          : undefined,
      filter: shouldIncludeNodeInCapture,
      timeout: 2500,
      drawImageInterval: 20,
      features: {
        copyScrollbar: false,
        restoreScrollPosition: false,
      },
      fetchFn: async (url: string) => {
        if (!url) return TRANSPARENT_PIXEL_DATA_URL;
        if (url.startsWith('data:') || url.startsWith('blob:')) return false;
        try {
          const parsed = new URL(url, window.location.href);
          if (origin && parsed.origin !== origin) {
            return TRANSPARENT_PIXEL_DATA_URL;
          }
        } catch {
          return TRANSPARENT_PIXEL_DATA_URL;
        }
        return false;
      },
      fetch: {
        placeholderImage: TRANSPARENT_PIXEL_DATA_URL,
      },
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error('capture_timeout'));
      }, 4500);
    });

    try {
      rawCanvas = await Promise.race([capturePromise, timeoutPromise]);
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }
  } catch (err) {
    captureErrReason = err instanceof Error ? err.message : String(err || 'capture_failed');
  }

  if (!rawCanvas || rawCanvas.width === 0 || rawCanvas.height === 0) {
    rawCanvas = captureViaCanvasComposite(viewportW, viewportH, captureScale, bgColor);
  }

  if (!rawCanvas || rawCanvas.width === 0 || rawCanvas.height === 0) {
    return {
      dataUrl: null,
      width: 0,
      height: 0,
      warning: scrubSecretText(captureErrReason || 'empty_capture_canvas', 160),
    };
  }

  const encoded = encodeCanvasUnderBudget(rawCanvas, bgColor);
  if (!encoded.dataUrl) {
    return {
      dataUrl: null,
      width: 0,
      height: 0,
      warning: scrubSecretText(captureErrReason || 'canvas_encode_failed', 160),
    };
  }

  return {
    dataUrl: encoded.dataUrl,
    width: encoded.width,
    height: encoded.height,
    bytes: encoded.bytes,
  };
}
