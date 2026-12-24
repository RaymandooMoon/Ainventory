import { subscribeStatusCapsule } from './nativeBridge.ts';

const DEFAULT_CAPSULE_MS = 2400;
const GAP_MS = 200;

/**
 * Runs `show` once the status capsule is free. The capsule keeps only the last
 * message, so a notice sent right before another message would never be seen.
 */
export function createAfterStatusCapsule(show: () => void) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = (delayMs = DEFAULT_CAPSULE_MS + GAP_MS) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      show();
    }, delayMs);
  };

  const unsubscribe = subscribeStatusCapsule((next) => {
    if (timer && next.message) schedule((next.durationMs || DEFAULT_CAPSULE_MS) + GAP_MS);
  });

  return {
    schedule,
    cancel: () => {
      if (timer) clearTimeout(timer);
      timer = null;
      unsubscribe();
    },
  };
}
