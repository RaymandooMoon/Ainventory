import { type RefObject, useLayoutEffect } from 'react';

const STAGE_ROOM_VAR = '--stage-room';
const PHONE_MAX_WIDTH = 599;
/** Feedback button above the tab bar, with its gaps. */
const FEEDBACK_STRIP_PX = 54;

/**
 * Height left for the stage between what stands above it (header, notices, notch) and the feedback
 * button over the tab bar. Null when a measurement is missing: the stylesheet's fallback applies.
 */
export function resolveStageRoom(input: {
  readonly stageTop: number;
  readonly tabBarTop: number;
  readonly tabBarHeight: number;
}): number | null {
  const { stageTop, tabBarTop, tabBarHeight } = input;
  if (!(tabBarHeight > 0) || !(tabBarTop > 0) || !Number.isFinite(stageTop)) return null;
  return Math.max(0, Math.floor(tabBarTop - Math.max(0, stageTop) - FEEDBACK_STRIP_PX));
}

/**
 * Publishes the stage height for phones (OutfitWardrobeDrawer.css), measured again whenever a notice
 * comes or goes, so the status bar at the stage's foot never ends up behind the tab bar.
 */
export function useStageRoom(stageRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const shell = stage?.closest<HTMLElement>('.hig-native-shell');
    if (!stage || !shell) return undefined;

    const publish = () => {
      const tabBar = document.querySelector<HTMLElement>('#floating-glass-tabbar');
      const tabRect = tabBar?.getBoundingClientRect();
      const room =
        window.innerWidth > PHONE_MAX_WIDTH || !tabRect
          ? null
          : resolveStageRoom({
              stageTop: stage.getBoundingClientRect().top - shell.getBoundingClientRect().top,
              tabBarTop: tabRect.top,
              tabBarHeight: tabRect.height,
            });
      const next = room === null ? '' : `${room}px`;
      if (shell.style.getPropertyValue(STAGE_ROOM_VAR) === next) return;
      if (next) shell.style.setProperty(STAGE_ROOM_VAR, next);
      else shell.style.removeProperty(STAGE_ROOM_VAR);
    };

    publish();
    const viewport = shell.querySelector('.hig-native-viewport');
    // The viewport's own height changes with every notice above the stage, text wrapping included.
    const sizes = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(publish) : null;
    const notices = typeof MutationObserver !== 'undefined' ? new MutationObserver(publish) : null;
    if (viewport) {
      sizes?.observe(viewport);
      notices?.observe(viewport, { childList: true });
    }
    const tabBarEl = document.querySelector('#floating-glass-tabbar');
    if (tabBarEl) sizes?.observe(tabBarEl);
    window.addEventListener('resize', publish, { passive: true });
    window.visualViewport?.addEventListener('resize', publish, { passive: true });
    document.fonts?.ready?.then(publish).catch(() => {});
    return () => {
      sizes?.disconnect();
      notices?.disconnect();
      window.removeEventListener('resize', publish);
      window.visualViewport?.removeEventListener('resize', publish);
      shell.style.removeProperty(STAGE_ROOM_VAR);
    };
  }, [stageRef]);
}
