export type LegalVersion = 'current' | 'next' | 'updated';

/** Before the date: the text in force, or with ?version=next the coming one. From the date on: the updated text at every address. */
export function resolveLegalVersion(search: string, inForce: boolean): LegalVersion {
  if (inForce) return 'updated';
  return new URLSearchParams(search).get('version') === 'next' ? 'next' : 'current';
}
