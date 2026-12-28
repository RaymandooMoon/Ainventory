/**
 * Screen capture, WebGL pre-render notification, scrubbed runtime diagnostics ring buffer,
 * and floating feedback cloud positioning helpers.
 */

export const BEFORE_SCREENSHOT_EVENT = 'ainvtry:before-screenshot';
export const OPEN_FEEDBACK_EVENT = 'ainvtry:open-feedback';
export const CLOUD_POSITION_STORAGE_KEY = 'ainventory_cbt_cloud_pos_v2';
export const LEGACY_CLOUD_POSITION_STORAGE_KEY = 'ainventory_cbt_cloud_pos_v1';
export const TOUCH_HOLD_DELAY_MS = 350;
export const DRAG_THRESHOLD_PX = 8;
export const MAX_DIAGNOSTICS_ENTRIES = 20;
export const MAX_CAPTURE_WIDTH_PX = 1280;
export const TARGET_SCREENSHOT_MAX_BYTES = 400 * 1024;
export const MAX_EXTRA_FEEDBACK_ATTACHMENTS = 3;
export const DOM_CAPTURE_TIMEOUT_MS = 1400;

const MAX_INLINED_CAPTURE_IMAGES = 24;
const OFFSCREEN_CARD_MARGIN_PX = 60;
const SKIPPABLE_OFFSCREEN_CARD_CLASSES = [
  'hig-wardrobe-card',
  'studio-garment-tile',
  'studio-mini-garment-card',
  'atelier-packshot-card',
  'atelier-unfolded-spec-card',
] as const;

// Bottom-left corner, just above the dock: on desktop that is the page gutter, and on
// narrow screens it is the strip between the studio card and the dock, so the button
// covers neither the studio tool rail nor the flat-lay garment cards.
export const DEFAULT_CLOUD_POS_RATIO = {
  xRatio: 0,
  yRatio: 1,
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

export interface CaptureViewportOptions {
  readonly onInstantPreview?: (res: ScreenCaptureResult) => void;
  readonly shouldAbort?: () => boolean;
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

/** Snaps a floating cloud position to the nearer horizontal edge while preserving clamped height. */
export function snapCloudPositionToNearestEdge(
  pos: CloudPosition,
  bounds: ClampCloudBounds
): CloudPosition {
  const { minX, maxX, minY, maxY } = resolveAxisLimits(bounds);
  const clampedX = Math.min(maxX, Math.max(minX, Number.isFinite(pos.x) ? pos.x : minX));
  const clampedY = Math.min(maxY, Math.max(minY, Number.isFinite(pos.y) ? pos.y : maxY));
  const snappedX = clampedX - minX <= maxX - clampedX ? minX : maxX;
  return {
    x: Math.round(snappedX),
    y: Math.round(clampedY),
  };
}

/** Snaps a persisted normalized ratio to the nearer left (0) or right (1) edge. */
export function snapCloudRatioToEdge(
  ratio: Partial<CloudPositionRatio> | null | undefined
): CloudPositionRatio {
  const rawX = clampUnit(Number(ratio?.xRatio), DEFAULT_CLOUD_POS_RATIO.xRatio);
  const rawY = clampUnit(Number(ratio?.yRatio), DEFAULT_CLOUD_POS_RATIO.yRatio);
  return {
    xRatio: rawX <= 0.5 ? 0 : 1,
    yRatio: rawY,
  };
}

/** Returns true once a touch press has been held long enough to start dragging. */
export function isTouchHoldReady(
  downAtMs: number,
  nowMs: number,
  holdMs: number = TOUCH_HOLD_DELAY_MS
): boolean {
  if (!Number.isFinite(downAtMs) || !Number.isFinite(nowMs)) return false;
  const safeHold = Number.isFinite(holdMs) && holdMs >= 0 ? holdMs : TOUCH_HOLD_DELAY_MS;
  return nowMs - downAtMs >= safeHold;
}

/** A touch that ended near where it began, before the hold time. Moves can go missing on a slow phone, so the release itself is measured. */
export function isTouchTapRelease(
  down: { atMs: number; x: number; y: number },
  up: { atMs: number; x: number; y: number }
): boolean {
  return (
    Number.isFinite(up.atMs - down.atMs) &&
    !isTouchHoldReady(down.atMs, up.atMs) &&
    !isDragExceeded(down.x, down.y, up.x, up.y)
  );
}

/** Removes the legacy v1 cloud position key so existing devices reset to default bottom-left. */
export function migrateLegacyCloudPositionStorage(
  storage?: Pick<Storage, 'removeItem'> | null
): void {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try {
    storage.removeItem(LEGACY_CLOUD_POSITION_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors in restricted environments
  }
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

const DEFAULT_DIAGNOSTICS_ACCOUNT_KEY = 'signed-out';

interface StoredDiagnosticEntry {
  readonly accountKey: string;
  readonly entry: DiagnosticEntry;
}

let diagnosticsRing: StoredDiagnosticEntry[] = [];
let currentDiagnosticsAccountKey = DEFAULT_DIAGNOSTICS_ACCOUNT_KEY;
let diagnosticsInstallCount = 0;
let attachedErrorHandler: ((event: ErrorEvent) => void) | null = null;
let attachedRejectionHandler: ((event: PromiseRejectionEvent) => void) | null = null;

function normalizeDiagnosticsAccountKey(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed || DEFAULT_DIAGNOSTICS_ACCOUNT_KEY;
}

export function setDiagnosticsAccountKey(accountKey: string | null | undefined): void {
  const nextKey = normalizeDiagnosticsAccountKey(accountKey);
  if (nextKey === currentDiagnosticsAccountKey) return;
  currentDiagnosticsAccountKey = nextKey;
  diagnosticsRing = [];
}

export function recordDiagnosticEntry(
  entry: Omit<DiagnosticEntry, 'timestamp'> & { timestamp?: string; accountKey?: string }
): void {
  const ownerKey = typeof entry.accountKey === 'string' ? entry.accountKey.trim() : '';
  // Skip lines without an explicit member key so late errors cannot be filed under another account.
  if (!ownerKey) return;
  const cleanMessage = scrubSecretText(entry.message || 'Unknown error', 500) || 'Unknown error';
  const normalized: DiagnosticEntry = {
    timestamp: entry.timestamp || new Date().toISOString(),
    kind: entry.kind,
    message: cleanMessage,
    ...(entry.source ? { source: scrubSourceUrl(entry.source) } : {}),
    ...(typeof entry.line === 'number' && Number.isFinite(entry.line) ? { line: entry.line } : {}),
    ...(typeof entry.col === 'number' && Number.isFinite(entry.col) ? { col: entry.col } : {}),
  };

  diagnosticsRing = [...diagnosticsRing, { accountKey: ownerKey, entry: normalized }].slice(
    -MAX_DIAGNOSTICS_ENTRIES
  );
}

export function getRecentDiagnostics(accountKey?: string): DiagnosticEntry[] {
  const targetKey =
    accountKey !== undefined
      ? typeof accountKey === 'string'
        ? accountKey.trim()
        : ''
      : currentDiagnosticsAccountKey;
  if (!targetKey) return [];
  return diagnosticsRing
    .filter((item) => item.accountKey !== '' && item.accountKey === targetKey)
    .map((item) => ({ ...item.entry }));
}

export function clearDiagnosticsForTests(): void {
  diagnosticsRing = [];
  currentDiagnosticsAccountKey = DEFAULT_DIAGNOSTICS_ACCOUNT_KEY;
}

/**
 * Installs lightweight global `error` and `unhandledrejection` listeners.
 * Global window errors and rejections do not carry the originating member, so they
 * are left out of the feedback buffer instead of being filed under the active account.
 */
export function installDiagnosticsCollector(): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }

  diagnosticsInstallCount += 1;

  if (!attachedErrorHandler) {
    attachedErrorHandler = () => {
      // Intentionally unrecorded: window errors lack the request's member key.
    };
    window.addEventListener('error', attachedErrorHandler);
  }

  if (!attachedRejectionHandler) {
    attachedRejectionHandler = () => {
      // Intentionally unrecorded: unhandled rejections lack the request's member key.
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
 * floating button, feedback sheet, iframes, cross-origin map tiles, and off-screen list cards.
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

  if (
    el.classList &&
    SKIPPABLE_OFFSCREEN_CARD_CLASSES.some((cls) => el.classList.contains(cls)) &&
    typeof (el as HTMLElement).getBoundingClientRect === 'function'
  ) {
    const vh =
      typeof window !== 'undefined'
        ? window.innerHeight || document?.documentElement?.clientHeight || 844
        : 844;
    const vw =
      typeof window !== 'undefined'
        ? window.innerWidth || document?.documentElement?.clientWidth || 390
        : 390;
    const rect = (el as HTMLElement).getBoundingClientRect();
    const offVertical = rect.bottom < -OFFSCREEN_CARD_MARGIN_PX || rect.top > vh + OFFSCREEN_CARD_MARGIN_PX;
    const offHorizontal =
      typeof rect.right === 'number' &&
      typeof rect.left === 'number' &&
      (rect.right < -OFFSCREEN_CARD_MARGIN_PX || rect.left > vw + OFFSCREEN_CARD_MARGIN_PX);
    if (offVertical || offHorizontal) {
      return false;
    }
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
  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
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

function encodeInstantCanvasFast(
  canvas: HTMLCanvasElement,
  bgColor: string
): { dataUrl: string | null; width: number; height: number; bytes: number } {
  // Composite canvas is already sized <= MAX_CAPTURE_WIDTH_PX and filled with bgColor;
  // encode directly in a single pass to keep tap-to-preview under ~40ms.
  const primary = tryExportCanvasDataUrl(canvas, 0.78);
  if (primary) {
    const bytes = estimateBase64Bytes(primary);
    if (bytes <= TARGET_SCREENSHOT_MAX_BYTES) {
      return { dataUrl: primary, width: canvas.width, height: canvas.height, bytes };
    }
    const medium = tryExportCanvasDataUrl(canvas, 0.56);
    if (medium) {
      const mediumBytes = estimateBase64Bytes(medium);
      if (mediumBytes <= TARGET_SCREENSHOT_MAX_BYTES) {
        return { dataUrl: medium, width: canvas.width, height: canvas.height, bytes: mediumBytes };
      }
    }
    const downscaled = scaleCanvasToMaxWidth(
      canvas,
      Math.max(480, Math.round(canvas.width * 0.72)),
      bgColor
    );
    const compact = tryExportCanvasDataUrl(downscaled, 0.56) || medium || primary;
    return {
      dataUrl: compact,
      width: downscaled.width,
      height: downscaled.height,
      bytes: estimateBase64Bytes(compact),
    };
  }
  return encodeCanvasUnderBudget(canvas, bgColor);
}

function parseObjectPositionRatio(token: string | undefined): number {
  if (!token) return 0.5;
  const lower = token.toLowerCase();
  if (lower === 'left' || lower === 'top') return 0;
  if (lower === 'right' || lower === 'bottom') return 1;
  if (lower === 'center') return 0.5;
  if (lower.endsWith('%')) {
    const pct = Number.parseFloat(lower);
    if (Number.isFinite(pct)) return clampUnit(pct / 100, 0.5);
  }
  return 0.5;
}

function drawMediaRespectingObjectFit(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  rect: DOMRect,
  objectFit: string,
  objectPosition: string
): void {
  const { left: dx, top: dy, width: dw, height: dh } = rect;
  if (srcW <= 0 || srcH <= 0 || dw <= 0 || dh <= 0) return;

  const posParts = (objectPosition || '50% 50%').trim().split(/\s+/);
  const posX = parseObjectPositionRatio(posParts[0]);
  const posY = parseObjectPositionRatio(posParts[1] ?? posParts[0]);

  if (objectFit === 'cover') {
    const srcRatio = srcW / srcH;
    const destRatio = dw / dh;
    if (srcRatio > destRatio) {
      const cropW = srcH * destRatio;
      const sx = (srcW - cropW) * posX;
      ctx.drawImage(source, sx, 0, cropW, srcH, dx, dy, dw, dh);
    } else {
      const cropH = srcW / destRatio;
      const sy = (srcH - cropH) * posY;
      ctx.drawImage(source, 0, sy, srcW, cropH, dx, dy, dw, dh);
    }
    return;
  }

  if (objectFit === 'contain' || objectFit === 'scale-down') {
    const rawScale = Math.min(dw / srcW, dh / srcH);
    const fitScale = objectFit === 'scale-down' ? Math.min(1, rawScale) : rawScale;
    const rw = srcW * fitScale;
    const rh = srcH * fitScale;
    const rx = dx + (dw - rw) * posX;
    const ry = dy + (dh - rh) * posY;
    ctx.drawImage(source, 0, 0, srcW, srcH, rx, ry, rw, rh);
    return;
  }

  if (objectFit === 'none') {
    ctx.save();
    ctx.beginPath();
    ctx.rect(dx, dy, dw, dh);
    ctx.clip();
    ctx.drawImage(source, dx + (dw - srcW) * posX, dy + (dh - srcH) * posY, srcW, srcH);
    ctx.restore();
    return;
  }

  ctx.drawImage(source, 0, 0, srcW, srcH, dx, dy, dw, dh);
}

function resolveViewportMetrics() {
  const viewportW = Math.max(
    1,
    Math.round(window.innerWidth || document.documentElement?.clientWidth || 390)
  );
  const viewportH = Math.max(
    1,
    Math.round(window.innerHeight || document.documentElement?.clientHeight || 844)
  );
  const captureScale = Math.min(1, MAX_CAPTURE_WIDTH_PX / viewportW) || 1;
  return { viewportW, viewportH, captureScale, bgColor: resolveBodyBackgroundColor() };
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
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, outW, outH);
    ctx.scale(scale, scale);

    const nodes = document.querySelectorAll('canvas, img');
    for (const node of Array.from(nodes)) {
      if (!shouldIncludeNodeInCapture(node)) continue;
      const el = node as HTMLElement;
      if (el.closest?.('[data-feedback-capture-ignore="true"], [data-cbt-feedback-sheet="true"]')) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= viewportH || rect.left >= viewportW) {
        continue;
      }

      let objectFit = 'fill';
      let objectPosition = '50% 50%';
      let opacity = 1;
      try {
        const style = window.getComputedStyle?.(el);
        if (style) {
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          opacity = clampUnit(Number.parseFloat(style.opacity || '1'), 1);
          if (opacity <= 0.01) continue;
          objectFit = style.objectFit || 'fill';
          objectPosition = style.objectPosition || '50% 50%';
        }
      } catch {
        // Proceed with defaults
      }

      const isCanvas =
        (typeof HTMLCanvasElement !== 'undefined' && node instanceof HTMLCanvasElement) ||
        el.tagName?.toUpperCase() === 'CANVAS';
      const isImage =
        (typeof HTMLImageElement !== 'undefined' && node instanceof HTMLImageElement) ||
        el.tagName?.toUpperCase() === 'IMG';

      try {
        ctx.save();
        if (opacity < 1) ctx.globalAlpha = opacity;
        if (isCanvas) {
          const srcCanvas = node as HTMLCanvasElement;
          if (srcCanvas.width > 0 && srcCanvas.height > 0) {
            drawMediaRespectingObjectFit(
              ctx, srcCanvas, srcCanvas.width, srcCanvas.height, rect, objectFit, objectPosition
            );
          }
        } else if (isImage) {
          const srcImg = node as HTMLImageElement;
          if (srcImg.complete && srcImg.naturalWidth > 0 && srcImg.naturalHeight > 0) {
            drawMediaRespectingObjectFit(
              ctx, srcImg, srcImg.naturalWidth, srcImg.naturalHeight, rect, objectFit, objectPosition
            );
          }
        }
        ctx.restore();
      } catch {
        ctx.restore();
      }
    }
    return canvas;
  } catch {
    return null;
  }
}

const INSTANT_PREVIEW_MAX_WIDTH_PX = 840;

function captureInstantViewportSnapshotAtMaxWidth(maxWidthPx: number): ScreenCaptureResult {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return {
      dataUrl: null,
      width: 0,
      height: 0,
      warning: 'capture_unavailable_in_non_browser_env',
    };
  }

  try {
    window.dispatchEvent(new CustomEvent(BEFORE_SCREENSHOT_EVENT));
  } catch {
    // Non-fatal; proceed with canvas composite
  }

  const { viewportW, viewportH, bgColor } = resolveViewportMetrics();
  const safeMaxW = Math.max(320, Math.min(MAX_CAPTURE_WIDTH_PX, maxWidthPx));
  const instantScale = Math.min(1, safeMaxW / viewportW) || 1;
  const compositeCanvas = captureViaCanvasComposite(viewportW, viewportH, instantScale, bgColor);
  if (!compositeCanvas || compositeCanvas.width === 0 || compositeCanvas.height === 0) {
    return { dataUrl: null, width: 0, height: 0, warning: 'instant_capture_unavailable' };
  }

  const encoded = encodeInstantCanvasFast(compositeCanvas, bgColor);
  if (!encoded.dataUrl) {
    return { dataUrl: null, width: 0, height: 0, warning: 'instant_capture_encode_failed' };
  }

  return {
    dataUrl: encoded.dataUrl,
    width: encoded.width,
    height: encoded.height,
    bytes: encoded.bytes,
  };
}

/**
 * Synchronously captures a fast (~30-80ms) viewport snapshot by flushing WebGL stages
 * and compositing visible canvases + decoded images with accurate `object-fit` geometry.
 */
export function captureInstantViewportSnapshot(): ScreenCaptureResult {
  return captureInstantViewportSnapshotAtMaxWidth(MAX_CAPTURE_WIDTH_PX);
}

function yieldForNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setTimeout === 'function') {
      setTimeout(resolve, 60);
    } else {
      resolve();
    }
  });
}

function buildVisibleSameOriginImageCache(
  viewportW: number,
  viewportH: number,
  origin: string
): Map<string, string> {
  const cache = new Map<string, string>();
  const scratch = document.createElement('canvas');
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!ctx) return cache;

  const imgs = document.querySelectorAll('img');
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let cachedCount = 0;

  for (const img of Array.from(imgs)) {
    if (cachedCount >= MAX_INLINED_CAPTURE_IMAGES) break;
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
    if (elapsed > 140) break;
    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) continue;
    if (img.closest?.('[data-feedback-capture-ignore="true"], [data-cbt-feedback-sheet="true"]')) {
      continue;
    }

    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (
      rect.bottom < -OFFSCREEN_CARD_MARGIN_PX ||
      rect.top > viewportH + OFFSCREEN_CARD_MARGIN_PX ||
      rect.right < -OFFSCREEN_CARD_MARGIN_PX ||
      rect.left > viewportW + OFFSCREEN_CARD_MARGIN_PX
    ) {
      continue;
    }

    const rawAttrSrc = img.getAttribute('src') || '';
    const effectiveSrc = img.currentSrc || rawAttrSrc;
    if (!effectiveSrc || effectiveSrc.startsWith('data:') || effectiveSrc.startsWith('blob:')) {
      continue;
    }

    let resolvedHref = '';
    try {
      const parsed = new URL(effectiveSrc, window.location.href);
      if (origin && parsed.origin !== origin) continue;
      resolvedHref = parsed.href;
    } catch {
      continue;
    }

    if (cache.has(resolvedHref)) {
      if (rawAttrSrc && !cache.has(rawAttrSrc)) cache.set(rawAttrSrc, cache.get(resolvedHref)!);
      continue;
    }

    try {
      const maxDim = Math.min(
        384,
        Math.max(Math.round(rect.width * 1.25), Math.round(rect.height * 1.25), 128)
      );
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      scratch.width = Math.max(1, Math.round(img.naturalWidth * scale));
      scratch.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.clearRect(0, 0, scratch.width, scratch.height);
      ctx.drawImage(img, 0, 0, scratch.width, scratch.height);

      let dataUrl = '';
      try {
        const webp = scratch.toDataURL('image/webp', 0.78);
        if (webp.startsWith('data:image/webp;base64,')) dataUrl = webp;
      } catch {
        // Fallback below
      }
      if (!dataUrl) {
        dataUrl = scratch.toDataURL('image/png');
      }
      if (dataUrl) {
        cache.set(resolvedHref, dataUrl);
        if (rawAttrSrc && rawAttrSrc !== resolvedHref) cache.set(rawAttrSrc, dataUrl);
        cachedCount += 1;
      }
    } catch {
      // Skip tainted or undecodable images without blocking capture
    }
  }

  return cache;
}

/**
 * Captures the currently visible application viewport with instant preview (< 80ms)
 * followed by a fast, zero-HTTP-refetch 1x `domToCanvas` upgrade capped at 1,400ms.
 * Never throws unhandled errors.
 */
export async function captureAppViewportScreenshot(
  options?: CaptureViewportOptions
): Promise<ScreenCaptureResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return {
      dataUrl: null,
      width: 0,
      height: 0,
      warning: 'capture_unavailable_in_non_browser_env',
    };
  }

  const instant = captureInstantViewportSnapshotAtMaxWidth(INSTANT_PREVIEW_MAX_WIDTH_PX);
  if (instant.dataUrl) {
    try {
      options?.onInstantPreview?.(instant);
    } catch {
      // Keep capture resilient even if callback throws
    }
  }

  // Yield one paint macrotask so React commits & displays the open feedback sheet
  // with the instant preview before starting background image caching & DOM cloning.
  await yieldForNextPaint();
  if (options?.shouldAbort?.()) {
    return instant;
  }

  const { viewportW, viewportH, captureScale, bgColor } = resolveViewportMetrics();
  const scrollX = Math.max(0, Math.round(window.scrollX || document.documentElement?.scrollLeft || 0));
  const scrollY = Math.max(0, Math.round(window.scrollY || document.documentElement?.scrollTop || 0));
  const origin = window.location?.origin || '';
  const visibleImageCache = buildVisibleSameOriginImageCache(viewportW, viewportH, origin);

  if (options?.shouldAbort?.()) {
    return instant;
  }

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
          ? { marginLeft: `${-scrollX}px`, marginTop: `${-scrollY}px` }
          : undefined,
      filter: shouldIncludeNodeInCapture,
      timeout: 1100,
      drawImageInterval: 10,
      features: {
        copyScrollbar: false,
        restoreScrollPosition: false,
      },
      fetchFn: async (url: string) => {
        if (!url) return TRANSPARENT_PIXEL_DATA_URL;
        if (url.startsWith('data:') || url.startsWith('blob:')) return false;
        const directHit = visibleImageCache.get(url);
        if (directHit) return directHit;
        try {
          const parsed = new URL(url, window.location.href);
          const resolvedHit = visibleImageCache.get(parsed.href);
          if (resolvedHit) return resolvedHit;
        } catch {
          return TRANSPARENT_PIXEL_DATA_URL;
        }
        // Return transparent pixel for off-screen / cross-origin URLs => zero HTTP network refetches
        return TRANSPARENT_PIXEL_DATA_URL;
      },
      fetch: {
        placeholderImage: TRANSPARENT_PIXEL_DATA_URL,
      },
    });
    // Suppress late rejections if the hard timeout wins the race
    capturePromise.catch(() => {});

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error('capture_timeout'));
      }, DOM_CAPTURE_TIMEOUT_MS);
    });

    try {
      rawCanvas = await Promise.race([capturePromise, timeoutPromise]);
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  } catch (err) {
    captureErrReason = err instanceof Error ? err.message : String(err || 'capture_failed');
  }

  if (rawCanvas && rawCanvas.width > 0 && rawCanvas.height > 0) {
    const encoded = encodeCanvasUnderBudget(rawCanvas, bgColor);
    if (encoded.dataUrl) {
      return {
        dataUrl: encoded.dataUrl,
        width: encoded.width,
        height: encoded.height,
        bytes: encoded.bytes,
      };
    }
  }

  if (instant.dataUrl) {
    return instant;
  }

  return {
    dataUrl: null,
    width: 0,
    height: 0,
    warning: scrubSecretText(captureErrReason || instant.warning || 'empty_capture_canvas', 160),
  };
}

function drawDecodedSourceToCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  bgColor: string
): HTMLCanvasElement | null {
  if (srcW <= 0 || srcH <= 0) return null;
  const scale = Math.min(1, MAX_CAPTURE_WIDTH_PX / Math.max(srcW, srcH));
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, outW, outH);
  return canvas;
}

/**
 * Decodes a user-selected or clipboard-pasted image Blob/File, scales to <= 1280px,
 * and compresses under 400KB (WebP with JPEG fallback). Always revokes object URLs cleanly.
 */
export async function compressImageFileToDataUrl(file: Blob | File): Promise<string | null> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !file ||
    !(file instanceof Blob) ||
    file.size <= 0 ||
    file.size > 25 * 1024 * 1024
  ) {
    return null;
  }

  if (file.type && !file.type.toLowerCase().startsWith('image/')) {
    return null;
  }

  const bgColor = resolveBodyBackgroundColor();

  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      const canvas = drawDecodedSourceToCanvas(bitmap, bitmap.width, bitmap.height, bgColor);
      if (canvas) {
        const encoded = encodeCanvasUnderBudget(canvas, bgColor);
        if (encoded.dataUrl) return encoded.dataUrl;
      }
    } catch {
      // Fall through to HTMLImageElement + object URL path
    } finally {
      bitmap?.close?.();
    }
  }

  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = window.setTimeout(() => reject(new Error('image_decode_timeout')), 5000);
      el.decoding = 'async';
      el.onload = () => {
        window.clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('image_decode_error'));
      };
      el.src = objectUrl;
    });

    const canvas = drawDecodedSourceToCanvas(img, img.naturalWidth, img.naturalHeight, bgColor);
    if (!canvas) return null;
    const encoded = encodeCanvasUnderBudget(canvas, bgColor);
    return encoded.dataUrl;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
