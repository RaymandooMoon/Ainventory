import { getCurrentDeviceMemberId } from './deviceOwner.ts';

export interface CurrentLookInput {
  closet: string | null | undefined;
  itemIds: readonly (number | string)[] | null | undefined;
}

interface CurrentLookSnapshot {
  memberId: string;
  closet: string;
  itemIds: number[];
}

let currentLook: CurrentLookSnapshot | null = null;

function normalizeClosetKey(closet: string | null | undefined): string {
  return typeof closet === 'string' ? closet.trim() : '';
}

function sanitizeLookItemIds(
  itemIds: readonly (number | string)[] | null | undefined
): number[] {
  if (!Array.isArray(itemIds)) return [];
  const seen = new Set<number>();
  const cleaned: number[] = [];
  for (const raw of itemIds) {
    if (typeof raw !== 'number' && typeof raw !== 'string') continue;
    if (typeof raw === 'string' && raw.trim() === '') continue;
    const id = Number(raw);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
  }
  return cleaned;
}

export function setCurrentLook({ closet, itemIds }: CurrentLookInput): void {
  const normalizedCloset = normalizeClosetKey(closet);
  if (!normalizedCloset) {
    currentLook = null;
    return;
  }
  currentLook = {
    memberId: getCurrentDeviceMemberId(),
    closet: normalizedCloset,
    itemIds: sanitizeLookItemIds(itemIds),
  };
}

export function getCurrentLookItemIds(closet: string | null | undefined): number[] {
  if (!currentLook) return [];
  const normalizedCloset = normalizeClosetKey(closet);
  if (!normalizedCloset) return [];
  if (currentLook.memberId !== getCurrentDeviceMemberId()) return [];
  if (currentLook.closet !== normalizedCloset) return [];
  return [...currentLook.itemIds];
}
