import { useEffect, useState } from 'react';
import { HQ_POLICY_FROM, isNewHqPolicyInForce } from '../shared/hqPolicyDate.js';

/** Switch an open page when the applicable provision takes effect. */
export function usePolicyInForce(from = HQ_POLICY_FROM): boolean {
  const [inForce, setInForce] = useState(() => isNewHqPolicyInForce(Date.now(), from));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function check() {
      clearTimeout(timer);
      const wait = Date.parse(from) - Date.now();
      setInForce(wait <= 0);
      // A tab opened more than 24.8 days early needs another timer after the browser's limit.
      if (wait > 0) timer = setTimeout(check, Math.min(wait, 2_147_483_647));
    }
    function onVisibility() {
      if (document.visibilityState === 'visible') check();
    }
    check();
    // Timers pause while the computer sleeps, so re-check when the page returns.
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', check);
    };
  }, [from]);
  return inForce;
}
