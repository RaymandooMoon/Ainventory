/** The editions of the Mooncrew texts, oldest first. The first one carries no date. */
export const LEGAL_EDITIONS = ['first', '2027-01-04', '2027-01-27', '2027-02-02'] as const;
export type LegalEdition = (typeof LEGAL_EDITIONS)[number];
/** The edition of 2 February changes the terms only. */
export const PRIVACY_EDITIONS = ['first', '2027-01-04', '2027-01-27'] as const;

/**
 * Which edition an address shows, and which one follows it.
 * ?version=next is the first edition after the one in force; ?version=<date> names a coming one.
 * An edition that has ended is never shown: every old address opens the text in force.
 */
export function resolveLegalVersion<E extends LegalEdition>(search: string, inForce: E, editions: readonly E[]): {
  shown: E;
  /** Not in force yet. */
  coming: boolean;
  following: E | null;
} {
  const now = editions.indexOf(inForce);
  const asked = new URLSearchParams(search).get('version');
  const wanted = asked === 'next' ? now + 1 : editions.findIndex((edition) => edition === asked);
  const at = Math.min(Math.max(wanted, now), editions.length - 1);
  return { shown: editions[at], coming: at > now, following: editions[at + 1] ?? null };
}
