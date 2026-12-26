export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener?: (type: 'change', listener: (ev: { matches: boolean }) => void) => void;
  removeEventListener?: (type: 'change', listener: (ev: { matches: boolean }) => void) => void;
  addListener?: (listener: (ev: { matches: boolean }) => void) => void;
  removeListener?: (listener: (ev: { matches: boolean }) => void) => void;
}

export interface MatchMediaHostLike {
  matchMedia?: (query: string) => MediaQueryListLike | null | undefined;
}

function getDefaultHost(win?: MatchMediaHostLike | null): MatchMediaHostLike | null {
  if (win !== undefined) return win;
  return typeof window !== 'undefined' ? (window as MatchMediaHostLike) : null;
}

export function prefersReducedMotion(win?: MatchMediaHostLike | null): boolean {
  const host = getDefaultHost(win);
  if (!host || typeof host.matchMedia !== 'function') return false;
  return Boolean(host.matchMedia(REDUCED_MOTION_QUERY)?.matches);
}

/**
 * Subscribes to prefers-reduced-motion changes with a clean unsubscribe.
 * Safe when matchMedia is unavailable.
 */
export function subscribeReducedMotion(
  cb: (matches: boolean) => void,
  win?: MatchMediaHostLike | null
): () => void {
  const host = getDefaultHost(win);
  if (!host || typeof host.matchMedia !== 'function') {
    return () => {};
  }
  const mq = host.matchMedia(REDUCED_MOTION_QUERY);
  if (!mq) {
    return () => {};
  }

  let active = true;
  const onChange = (ev?: { matches?: boolean }) => {
    if (!active) return;
    cb(typeof ev?.matches === 'boolean' ? ev.matches : Boolean(mq.matches));
  };

  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange);
    return () => {
      active = false;
      mq.removeEventListener?.('change', onChange);
    };
  }
  if (typeof mq.addListener === 'function') {
    mq.addListener(onChange);
    return () => {
      active = false;
      mq.removeListener?.(onChange);
    };
  }
  return () => {
    active = false;
  };
}

export interface MotionLoopGateOptions {
  readonly isReduced: boolean;
  readonly canAnimate: () => boolean;
  readonly drawStill: () => void;
  readonly startLoop: () => void;
  readonly stopLoop: () => void;
}

/**
 * Guarantees reduced-motion transitions draw one still frame when enabled
 * and start at most one animation loop when disabled (including after hide/offscreen).
 */
export function createMotionLoopGate(options: MotionLoopGateOptions) {
  let reduced = Boolean(options.isReduced);
  let running = false;
  let disposed = false;

  const stop = () => {
    options.stopLoop();
    running = false;
  };

  const sync = (opts?: { drawIfReduced?: boolean }) => {
    if (disposed) return;
    if (reduced) {
      stop();
      if (opts?.drawIfReduced) {
        options.drawStill();
      }
      return;
    }
    if (!options.canAnimate()) {
      stop();
      return;
    }
    if (!running) {
      running = true;
      options.startLoop();
    }
  };

  return {
    isReduced: () => reduced,
    isRunning: () => running,
    setReduced(nextReduced: boolean) {
      if (disposed) return;
      const next = Boolean(nextReduced);
      const changed = next !== reduced;
      reduced = next;
      sync({ drawIfReduced: next && changed });
    },
    sync,
    notifyLoopStopped() {
      running = false;
    },
    dispose() {
      disposed = true;
      stop();
    },
  };
}
