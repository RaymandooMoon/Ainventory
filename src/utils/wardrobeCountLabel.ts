/**
 * Closet item count. With any filter on, it shows how many match out of the total
 * ("12 / 270 ITEMS") so a filtered grid never reads as the whole wardrobe, and gives
 * screen readers a sentence ("전체 270벌 중 12벌").
 */
export interface WardrobeFilterState {
  category: string;
  rarity: string;
  owner: string;
  search: string;
}

export function isWardrobeFilterActive(filters: WardrobeFilterState): boolean {
  return (
    filters.category !== 'all' ||
    filters.rarity !== 'all' ||
    filters.owner !== 'all' ||
    filters.search.trim() !== ''
  );
}

export function wardrobeCountLabel(
  matching: number,
  total: number,
  filters: WardrobeFilterState,
  isEn: boolean
): { text: string; spoken: string } {
  if (!isWardrobeFilterActive(filters)) {
    return { text: `${total} ITEMS`, spoken: isEn ? `${total} items` : `전체 ${total}벌` };
  }
  return {
    text: `${matching} / ${total} ITEMS`,
    spoken: isEn ? `${matching} of ${total} items` : `전체 ${total}벌 중 ${matching}벌`,
  };
}
