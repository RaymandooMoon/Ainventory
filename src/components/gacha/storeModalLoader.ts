import type { ComponentType } from 'react';
import { lazyWithChunkRetry } from '../../utils/lazyWithChunkRetry.ts';
import type {
  GachaRollOutcome,
  GuaranteedPrismTier,
  MultiGachaRollOutcome,
  StageEconomyState,
} from '../../utils/stageBackgroundCatalog.ts';

export interface StoreModalProps {
  open: boolean;
  onClose?: () => void;
  lang?: string;
  economyState?: StageEconomyState | null;
  onPerformDraw?: () => GachaRollOutcome | null | undefined;
  onPerformMultiDraw?: () => MultiGachaRollOutcome | null | undefined;
  onConsumePrism?: (prismTier: GuaranteedPrismTier) => GachaRollOutcome | null | undefined;
  onSelectBackground?: (backgroundId: string) => void;
  onGoCalendar?: () => void;
}

export function loadStoreModalModule(): Promise<{ default: ComponentType<StoreModalProps> }> {
  return import('../StoreModal.tsx') as Promise<{ default: ComponentType<StoreModalProps> }>;
}

export function createLazyStoreModal() {
  return lazyWithChunkRetry(loadStoreModalModule);
}

let prefetched = false;

export function prefetchStoreModal(): void {
  if (prefetched) return;
  prefetched = true;
  void loadStoreModalModule().catch(() => {
    prefetched = false;
  });
}
