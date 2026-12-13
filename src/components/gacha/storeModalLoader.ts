import type { ComponentType } from 'react';
import { lazyWithChunkRetry } from '../../utils/lazyWithChunkRetry.ts';

export interface StoreModalProps {
  open: boolean;
  onClose?: () => void;
  lang?: string;
  economyState?: unknown;
  onPerformDraw?: () => unknown;
  onPerformMultiDraw?: () => unknown;
  onConsumePrism?: (prismTier: string) => unknown;
  onSelectBackground?: (backgroundId: string) => void;
  onGoCalendar?: () => void;
}

export function loadStoreModalModule(): Promise<{ default: ComponentType<StoreModalProps> }> {
  return import('../StoreModal.jsx') as Promise<{ default: ComponentType<StoreModalProps> }>;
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
