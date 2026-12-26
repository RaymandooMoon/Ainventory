export const MODAL_LAYER_PRIORITY = {
  standard: 40,
  offline: 200,
} as const;

export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface FocusableElementLike {
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
  focus?: () => void;
}

export interface FocusContainerLike {
  focus(): void;
  contains(node: Node | null): boolean;
  querySelectorAll(selector: string): ArrayLike<FocusableElementLike>;
}

export interface FocusKeyEventLike {
  readonly key: string;
  readonly shiftKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation?: () => void;
}

export interface ComputedStyleLike {
  readonly display: string;
  readonly visibility: string;
}

export interface RestorableFocusLike {
  readonly isConnected: boolean;
  focus(): void;
}

export interface ContainsLike {
  contains(node: Node | null): boolean;
}

function readComputedStyle(el: FocusableElementLike): ComputedStyleLike | null {
  if (
    typeof window === 'undefined' ||
    typeof window.getComputedStyle !== 'function' ||
    typeof Element === 'undefined' ||
    !(el instanceof Element)
  ) {
    return null;
  }
  return window.getComputedStyle(el);
}

export function getFocusableElements(
  container: FocusContainerLike,
  getStyle: (el: FocusableElementLike) => ComputedStyleLike | null = readComputedStyle
): FocusableElementLike[] {
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (typeof el.focus !== 'function') return false;
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
    // Hidden or switched off together with something around it.
    if (typeof Element !== 'undefined' && el instanceof Element) {
      if (el.closest('[inert]') || el.getClientRects().length === 0) return false;
    }
    const style = getStyle(el);
    if (!style) return true;
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

export function trapFocusInContainer(
  e: FocusKeyEventLike,
  container: FocusContainerLike,
  activeElement: Element | null = typeof document !== 'undefined' ? document.activeElement : null,
  getStyle: (el: FocusableElementLike) => ComputedStyleLike | null = readComputedStyle
): boolean {
  if (e.key !== 'Tab') return false;
  const focusables = getFocusableElements(container, getStyle);
  if (focusables.length === 0) {
    e.preventDefault();
    container.focus();
    return true;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const isInside = container.contains(activeElement);
  if (e.shiftKey) {
    if (!isInside || (activeElement as unknown) === container || activeElement === first) {
      e.preventDefault();
      last.focus?.();
      return true;
    }
  } else if (!isInside || activeElement === last) {
    e.preventDefault();
    first.focus?.();
    return true;
  }
  return false;
}

export function restoreFocusSafely(el: RestorableFocusLike | null | undefined): boolean {
  if (el && el.isConnected) {
    el.focus();
    return true;
  }
  return false;
}

export function isFocusOutsideElements(
  target: EventTarget | Node | null,
  containers: ReadonlyArray<ContainsLike | null | undefined>
): boolean {
  if (!target) return false;
  if (typeof Node !== 'undefined' && !(target instanceof Node)) return false;
  for (const container of containers) {
    if (container && container.contains(target as Node)) {
      return false;
    }
  }
  return true;
}

interface ModalLayerEntry {
  readonly id: number;
  readonly priority: number;
  readonly getContainer?: () => ContainsLike | null;
}

const activeModalLayers: ModalLayerEntry[] = [];
let nextModalLayerId = 1;

export interface ModalLayerHandle {
  readonly isTop: () => boolean;
  readonly dispose: () => void;
}

function topModalLayer(): ModalLayerEntry | null {
  return activeModalLayers.reduce<ModalLayerEntry | null>(
    (top, layer) =>
      !top || layer.priority > top.priority || (layer.priority === top.priority && layer.id > top.id)
        ? layer
        : top,
    null
  );
}

/** Focuses an element only while no other dialog covers it: a late answer must not pull focus below. */
export function focusInTopLayer(el: RestorableFocusLike | null | undefined): boolean {
  if (!el || !el.isConnected) return false;
  const cover = topModalLayer()?.getContainer?.();
  if (cover && !cover.contains(el as unknown as Node)) return false;
  el.focus();
  return true;
}

export function registerModalLayer(
  priority: number,
  getContainer?: () => ContainsLike | null
): ModalLayerHandle {
  const entry: ModalLayerEntry = { id: nextModalLayerId++, priority, getContainer };
  activeModalLayers.push(entry);

  return {
    isTop: () => topModalLayer()?.id === entry.id,
    dispose: () => {
      const idx = activeModalLayers.findIndex((item) => item.id === entry.id);
      if (idx >= 0) {
        activeModalLayers.splice(idx, 1);
      }
    },
  };
}

export interface ModalKeydownOptions {
  readonly priority: number;
  readonly getContainer: () => FocusContainerLike | null;
  readonly onEscape: () => void;
  readonly getActiveElement?: () => Element | null;
  readonly getStyle?: (el: FocusableElementLike) => ComputedStyleLike | null;
}

export function createModalKeydownController(options: ModalKeydownOptions): {
  readonly onKeyDown: (e: FocusKeyEventLike) => void;
  readonly dispose: () => void;
} {
  const layer = registerModalLayer(options.priority, options.getContainer);

  const onKeyDown = (e: FocusKeyEventLike) => {
    if (!layer.isTop()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation?.();
      e.stopPropagation();
      options.onEscape();
      return;
    }
    if (e.key === 'Tab') {
      const container = options.getContainer();
      if (!container) return;
      const active = options.getActiveElement
        ? options.getActiveElement()
        : typeof document !== 'undefined'
          ? document.activeElement
          : null;
      trapFocusInContainer(e, container, active, options.getStyle);
    }
  };

  return { onKeyDown, dispose: layer.dispose };
}

export interface NewsletterFocusState {
  readonly savedStatus: 'subscribed' | 'already_subscribed' | 'offline_saved' | null;
  readonly unsubRequestSent: boolean;
  readonly hasUnsubTarget: boolean;
}

export type NewsletterFocusTarget = 'done_heading' | 'unsub_heading' | 'notice' | null;

export function resolveNewsletterFocusTarget(
  prev: NewsletterFocusState,
  next: NewsletterFocusState
): NewsletterFocusTarget {
  if (next.hasUnsubTarget && next.unsubRequestSent && !prev.unsubRequestSent) {
    return 'unsub_heading';
  }
  if (
    !next.hasUnsubTarget &&
    next.savedStatus !== null &&
    (prev.savedStatus === null || prev.savedStatus !== next.savedStatus)
  ) {
    return 'done_heading';
  }
  if (next.unsubRequestSent && !prev.unsubRequestSent) {
    return 'notice';
  }
  return null;
}
