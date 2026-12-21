export type GarmentStatus = 'active' | 'donated' | 'sold' | 'archived' | 'wishlist';
export type InactiveClosetStatus = 'donated' | 'sold' | 'archived';

export const GARMENT_STATUSES: readonly GarmentStatus[];
export const INACTIVE_CLOSET_STATUSES: readonly InactiveClosetStatus[];

export function normalizeGarmentStatus(raw?: unknown): GarmentStatus | null;
export function isActiveClosetGarment(
  garment?: { readonly status?: unknown } | null
): boolean;
export function isDonatedGarment(garment?: { readonly status?: unknown } | null): boolean;
export function filterActiveClosetGarments<T extends { readonly status?: unknown }>(
  garments?: readonly T[] | null
): T[];
