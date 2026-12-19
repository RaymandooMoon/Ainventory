/**
 * Loosely typed records that cross module boundaries: database rows, API payloads and garment
 * objects whose columns vary by category and data source. Prefer a precise interface wherever
 * the shape is known; these aliases mark the places where it is not (yet).
 */
// oxlint-disable-next-line typescript/no-explicit-any
export type LooseRecord = Record<string, any>;

/** A garment row as the client and server pass it around (DB columns plus derived fields). */
export type GarmentRecord = LooseRecord;

/** Type guard for `.filter(isPresent)`: drops null, undefined and other falsy entries. */
export function isPresent<T>(value: T | null | undefined | false | 0 | ''): value is T {
  return Boolean(value);
}
