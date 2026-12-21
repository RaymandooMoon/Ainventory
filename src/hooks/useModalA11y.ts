import { type RefObject, useEffect, useId, useRef } from 'react';
import {
  getFocusableElements,
  isTopOpenModal,
  pushOpenModal,
  removeOpenModal,
  resolveTrapFocusTarget,
} from '../utils/modalA11y.ts';

export interface UseModalA11yOptions {
  open: boolean;
  /** The element with role="dialog". */
  containerRef: RefObject<HTMLElement | null>;
  /** Called on Escape. Leave undefined for dialogs that must not close on Escape. */
  onClose?: (() => void) | null;
  /** Escape is ignored while this is true (e.g. while a payment is submitting). */
  closeDisabled?: boolean;
  /** Element to focus when the dialog opens. Defaults to the dialog itself. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Return focus to the element that opened the dialog. Default true. */
  restoreFocus?: boolean;
  /** Ignore keys while another layer the dialog opened (e.g. a camera) owns the screen. */
  paused?: boolean;
}

/**
 * Modal dialog keyboard behaviour: moves focus in on open, keeps Tab inside,
 * closes on Escape (topmost dialog only) and returns focus on close.
 */
export function useModalA11y({
  open,
  containerRef,
  onClose,
  closeDisabled = false,
  initialFocusRef,
  restoreFocus = true,
  paused = false,
}: UseModalA11yOptions): void {
  const onCloseRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);
  const pausedRef = useRef(paused);
  const stackKey = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
    closeDisabledRef.current = closeDisabled;
    pausedRef.current = paused;
  }, [onClose, closeDisabled, paused]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const id = `modal-${stackKey}`;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    pushOpenModal(id);

    const focusFrame = requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container || container.contains(document.activeElement)) return;
      const target = initialFocusRef?.current || container;
      if (target === container && !container.hasAttribute('tabindex')) {
        container.setAttribute('tabindex', '-1');
      }
      target.focus({ preventScroll: true });
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current || !isTopOpenModal(id)) return;
      const container = containerRef.current;
      if (!container) return;
      if (e.key === 'Escape') {
        if (!onCloseRef.current || closeDisabledRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const active = document.activeElement;
      const target = resolveTrapFocusTarget({
        focusables: getFocusableElements(container),
        activeElement: active,
        shiftKey: e.shiftKey,
        activeInside: Boolean(active && container.contains(active)),
        fallback: container,
      });
      if (target) {
        e.preventDefault();
        target.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleKeyDown);
      removeOpenModal(id);
      if (
        restoreFocus &&
        previouslyFocused &&
        typeof previouslyFocused.focus === 'function' &&
        document.contains(previouslyFocused)
      ) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, containerRef, initialFocusRef, restoreFocus, stackKey]);
}
