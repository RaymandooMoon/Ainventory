/**
 * Shared modal accessibility helpers (W2): focus trap, Escape to close, focus return.
 * Pure parts live here so they can be unit tested without a DOM.
 */

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface FocusableLike {
  focus: (options?: FocusOptions) => void;
}

/**
 * Where Tab / Shift+Tab should land so focus stays inside the dialog.
 * Returns null when the browser's default move already stays inside.
 */
export function resolveTrapFocusTarget<T extends FocusableLike>({
  focusables,
  activeElement,
  shiftKey,
  activeInside,
  fallback,
}: {
  focusables: readonly T[];
  activeElement: unknown;
  shiftKey: boolean;
  activeInside: boolean;
  fallback?: T | null;
}): T | null {
  if (focusables.length === 0) return fallback ?? null;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!activeInside || !focusables.some((element) => element === activeElement)) return shiftKey ? last : first;
  if (shiftKey && activeElement === first) return last;
  if (!shiftKey && activeElement === last) return first;
  return null;
}

// Only the topmost open dialog reacts to Escape and Tab, so a sheet opened on top
// of another closes alone instead of closing both.
const openModalStack: string[] = [];

export function pushOpenModal(id: string): void {
  const idx = openModalStack.indexOf(id);
  if (idx >= 0) openModalStack.splice(idx, 1);
  openModalStack.push(id);
}

export function removeOpenModal(id: string): void {
  const idx = openModalStack.indexOf(id);
  if (idx >= 0) openModalStack.splice(idx, 1);
}

export function isTopOpenModal(id: string): boolean {
  return openModalStack.length > 0 && openModalStack[openModalStack.length - 1] === id;
}

export function getOpenModalCount(): number {
  return openModalStack.length;
}

/** Elements inside `container` that Tab can reach, skipping hidden ones. */
export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.closest('[inert]') || el.getAttribute('aria-hidden') === 'true') return false;
    // offsetParent is null for display:none ancestors (fixed elements excepted).
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    return true;
  });
}
