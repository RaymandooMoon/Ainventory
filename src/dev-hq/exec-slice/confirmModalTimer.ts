/** Timeout and identity guard helpers for the 2-step approval confirmation modal. */

export interface TimerRef {
  current: number | null;
}

export interface TimerApi {
  readonly setTimeout: (fn: () => void, ms: number) => number;
  readonly clearTimeout: (id: number) => void;
}

export function shouldCloseConfirmItem(currentId: string | null | undefined, executedId: string): boolean {
  return currentId === executedId;
}

export function clearConfirmCloseTimer(ref: TimerRef, api: TimerApi): void {
  if (ref.current !== null) {
    api.clearTimeout(ref.current);
    ref.current = null;
  }
}

export function scheduleConfirmCloseTimer(
  ref: TimerRef,
  api: TimerApi,
  delayMs: number,
  onExpire: () => void,
): void {
  clearConfirmCloseTimer(ref, api);
  ref.current = api.setTimeout(() => {
    ref.current = null;
    onExpire();
  }, delayMs);
}
