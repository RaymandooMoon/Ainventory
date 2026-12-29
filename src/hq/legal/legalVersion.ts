/** The editions of the Mooncrew texts, oldest first. The first one carries no date. */
export const LEGAL_EDITIONS = ['first', '2027-01-04', '2027-01-27'] as const;
export type LegalEdition = (typeof LEGAL_EDITIONS)[number];

/**
 * Which edition an address shows, and which one follows it.
 * ?version=next is the first edition after the one in force; ?version=<date> names a coming one.
 * An edition that has ended is never shown: every old address opens the text in force.
 */
export function resolveLegalVersion(search: string, inForce: LegalEdition): {
  shown: LegalEdition;
  /** Not in force yet. */
  coming: boolean;
  following: LegalEdition | null;
} {
  const now = LEGAL_EDITIONS.indexOf(inForce);
  const asked = new URLSearchParams(search).get('version');
  const wanted = asked === 'next' ? now + 1 : LEGAL_EDITIONS.findIndex((edition) => edition === asked);
  const at = Math.min(Math.max(wanted, now), LEGAL_EDITIONS.length - 1);
  return { shown: LEGAL_EDITIONS[at], coming: at > now, following: LEGAL_EDITIONS[at + 1] ?? null };
}
