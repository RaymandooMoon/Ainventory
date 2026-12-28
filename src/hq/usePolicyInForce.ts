import { useEffect, useState } from 'react';
import { HQ_POLICY_FROM, isNewHqPolicyInForce } from '../shared/hqPolicyDate.js';

/** Switch an open page when the applicable provision takes effect. */
export function usePolicyInForce(from = HQ_POLICY_FROM): boolean {
  const [inForce, setInForce] = useState(() => isNewHqPolicyInForce(Date.now(), from));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      const wait = Date.parse(from) - Date.now();
      setInForce(wait <= 0);
      // A tab opened more than 24.8 days early needs another timer after the browser's limit.
      if (wait > 0) timer = setTimeout(check, Math.min(wait, 2_147_483_647));
    }
    check();
    return () => clearTimeout(timer);
  }, [from]);
  return inForce;
}
