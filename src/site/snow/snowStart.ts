import { startLog } from '../startLog.ts';

export function snowWaitReason(gate: {
  first2d: boolean;
  baseFrame: number | null;
  reduced: boolean;
  lowEnd: boolean;
  hero: boolean;
  obscured: boolean;
  hidden: boolean;
  busy: boolean;
}, now: number): string {
  if (gate.reduced) return 'reduced motion';
  if (gate.lowEnd) return 'low-end';
  if (gate.hidden) return 'page hidden';
  if (!gate.hero) return 'stage';
  if (gate.obscured) return 'overlay';
  if (!gate.first2d) return '2D';
  if (gate.baseFrame === null || now - gate.baseFrame < 1500) return 'base';
  return gate.busy ? 'intro/strike' : '';
}

// A deadline must also interrupt a driver promise which never settles.
export async function runSnowGroups(
  groups: ((signal: AbortSignal) => Promise<void>)[],
  signal: AbortSignal,
  start = performance.now()
) {
  const overBudget = new Error('compile over budget');
  for (const [index, compile] of groups.entries()) {
    signal.throwIfAborted();
    const deadline = start + (index ? 45000 : 8000);
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw overBudget;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(overBudget), remaining);
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      await Promise.race([compile(signal), timeout]);
      if (performance.now() > deadline) throw overBudget;
      startLog.mark('g' + (index + 1));
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel!);
    }
    if (index + 1 < groups.length) await new Promise(resolve => setTimeout(resolve, 0));
  }
}
