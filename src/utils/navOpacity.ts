/**
 * Bottom navigation glass opacity preference (localStorage + CSS variable).
 * Dependency-free so the app shell can apply it on first paint without loading the
 * full stage background catalog; `stageBackgroundCatalog.ts` re-exports these names.
 */

export const DEFAULT_NAV_OPACITY = 0.5;
export const MIN_NAV_OPACITY = 0.15;
export const MAX_NAV_OPACITY = 1.0;
export const NAV_OPACITY_STORAGE_KEY = 'ainventory_nav_opacity_v1';
export const NAV_OPACITY_EVENT = 'ainventory:nav-opacity-updated';

export function clampNavOpacity(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_NAV_OPACITY;
  return Math.round(Math.min(MAX_NAV_OPACITY, Math.max(MIN_NAV_OPACITY, parsed)) * 100) / 100;
}

export function getStoredNavOpacity(): number {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_NAV_OPACITY;
  }
  try {
    const raw = window.localStorage.getItem(NAV_OPACITY_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return DEFAULT_NAV_OPACITY;
    return clampNavOpacity(raw);
  } catch {
    return DEFAULT_NAV_OPACITY;
  }
}

export function applyNavOpacityCss(opacity: number): number {
  const safeOpacity = clampNavOpacity(opacity);
  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--hig-nav-bg-opacity', safeOpacity.toFixed(2));
  }
  return safeOpacity;
}

export function saveStoredNavOpacity(opacity: number): number {
  const safeOpacity = applyNavOpacityCss(opacity);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(NAV_OPACITY_STORAGE_KEY, String(safeOpacity));
    } catch {
      // ignore storage quota errors
    }
    try {
      window.dispatchEvent(new CustomEvent(NAV_OPACITY_EVENT, { detail: safeOpacity }));
    } catch {
      // ignore event dispatch errors
    }
  }
  return safeOpacity;
}
