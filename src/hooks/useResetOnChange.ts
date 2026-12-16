import { useState } from 'react';

/** Shallow `Object.is` comparison of two dependency lists. */
export function depsChanged(prev: readonly unknown[], next: readonly unknown[]): boolean {
  if (prev.length !== next.length) return true;
  return next.some((value, index) => !Object.is(value, prev[index]));
}

/**
 * Runs `reset` during render when `deps` differ from the previous render.
 * This is React's "adjusting state when a prop changes" pattern: the reset lands in the same
 * commit as the new props, with no extra effect pass and no flash of stale state. Unlike an
 * effect it does not run on mount, so initial `useState` values must already match `reset`.
 * `reset` may only update this component's own state.
 */
export function useResetOnChange(deps: readonly unknown[], reset: () => void): void {
  const [prevDeps, setPrevDeps] = useState<readonly unknown[]>(deps);
  if (depsChanged(prevDeps, deps)) {
    setPrevDeps(deps);
    reset();
  }
}
