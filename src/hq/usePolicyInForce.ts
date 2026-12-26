import { useEffect, useState } from 'react';
import { HQ_POLICY_FROM, isNewHqPolicyInForce } from '../shared/hqPolicyDate.js';

/** Whether the new terms and policy apply; a page left open switches at the announced moment. */
export function usePolicyInForce(): boolean {
  const [inForce, setInForce] = useState(() => isNewHqPolicyInForce());
  useEffect(() => {
    if (inForce) return;
    const wait = Date.parse(HQ_POLICY_FROM) - Date.now();
    // Timers hold at most 2^31 - 1 ms; a page open for longer than that is reloaded in between.
    const timer = setTimeout(() => setInForce(isNewHqPolicyInForce()), Math.min(Math.max(wait, 0) + 50, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [inForce]);
  return inForce;
}
