export const WEATHER_LONG_PRESS_MS = 400;
export const WEATHER_LONG_PRESS_MOVE_CANCEL_PX = 14;
export const WEATHER_ISLAND_HINT_STORAGE_KEY = 'ainventory_weather_island_hint_seen_v1';

export type WeatherIslandOpenTrigger = 'tap' | 'long-press';

export interface WeatherAnchorRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export interface WeatherIslandGeometry {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly maxHeight: number;
  readonly originXPct: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function resolveDefaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Computes the in-place expanded Dynamic Island bounds anchored directly to
 * the collapsed weather capsule's viewport rectangle so the pill morphs
 * seamlessly in-place rather than opening a detached bottom/center modal.
 */
export function computeWeatherIslandGeometry(
  anchor: WeatherAnchorRect | null,
  viewportWidth: number,
  viewportHeight: number
): WeatherIslandGeometry {
  const safeVw = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390;
  const safeVh = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 844;
  const vw = Math.max(280, Math.round(safeVw));
  const vh = Math.max(240, Math.round(safeVh));
  const sideMargin = vw < 420 ? 10 : 14;
  const width = Math.min(456, Math.max(260, vw - sideMargin * 2));

  const fallbackTop = Math.min(64, Math.max(8, Math.round(vh * 0.08)));
  const fallbackAnchorW = Math.min(248, width * 0.62);
  const fallbackAnchorH = 36;

  const anchorTop = anchor && Number.isFinite(anchor.top) ? anchor.top : fallbackTop;
  const anchorLeft =
    anchor && Number.isFinite(anchor.left) ? anchor.left : (vw - fallbackAnchorW) * 0.5;
  const anchorW =
    anchor && Number.isFinite(anchor.width) && anchor.width > 0 ? anchor.width : fallbackAnchorW;
  const anchorH =
    anchor && Number.isFinite(anchor.height) && anchor.height > 0 ? anchor.height : fallbackAnchorH;

  const maxTop = Math.max(8, vh - 180);
  const top = Math.round(clamp(anchorTop, 8, maxTop));
  const maxHeight = Math.max(160, vh - top - 12);

  const anchorCenterX = anchorLeft + anchorW * 0.5;
  const unclampedLeft = anchorCenterX - width * 0.5;
  const left = Math.round(
    clamp(unclampedLeft, sideMargin, Math.max(sideMargin, vw - width - sideMargin))
  );

  const originXPct = Math.round(clamp(((anchorCenterX - left) / width) * 100, 14, 86));
  const scaleX = Number(clamp(anchorW / width, 0.34, 0.92).toFixed(3));
  const scaleY = Number(clamp(anchorH / Math.min(420, maxHeight), 0.08, 0.3).toFixed(3));

  return { top, left, width, maxHeight, originXPct, scaleX, scaleY };
}

export function hasSeenWeatherIslandHint(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const target = storage === undefined ? resolveDefaultStorage() : storage;
    if (!target) return true;
    return target.getItem(WEATHER_ISLAND_HINT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markWeatherIslandHintSeen(storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const target = storage === undefined ? resolveDefaultStorage() : storage;
    if (!target) return;
    target.setItem(WEATHER_ISLAND_HINT_STORAGE_KEY, '1');
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}
