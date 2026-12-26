import { isNewHqPolicyInForce } from '../../shared/hqPolicyDate.js';

export type LegalVersion = 'current' | 'next' | 'updated';

/** Before the date: the text in force, or with ?version=next the coming one. From the date on: the updated text at every address. */
export function resolveLegalVersion(search: string, nowMs: number = Date.now()): LegalVersion {
  if (isNewHqPolicyInForce(nowMs)) return 'updated';
  return new URLSearchParams(search).get('version') === 'next' ? 'next' : 'current';
}
