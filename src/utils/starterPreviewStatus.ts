/**
 * Load status of the six starter-style preview tiles in onboarding.
 *
 * Each tile is 'loading', 'loaded', 'error' (the image failed) or 'slow' (still loading after
 * the grace period). The confirm button opens once no tile is plain 'loading': a failed or slow
 * tile shows its own notice and must not hold the visitor forever.
 */
export type StarterTileStatus = 'loading' | 'loaded' | 'error' | 'slow';

export interface StarterPreviewSummary {
  /** Confirm can be pressed (every tile loaded, failed or timed out). */
  ready: boolean;
  loaded: number;
  failed: number;
  slow: number;
  total: number;
}

/** How long a tile may stay blank before it stops holding the confirm button. */
export const STARTER_TILE_SLOW_MS = 8000;

export function summarizeStarterPreview(
  tileKeys: readonly string[],
  statuses: ReadonlyMap<string, StarterTileStatus>
): StarterPreviewSummary {
  let loaded = 0;
  let failed = 0;
  let slow = 0;
  let pending = 0;
  for (const key of tileKeys) {
    const status = statuses.get(key) ?? 'loading';
    if (status === 'loaded') loaded += 1;
    else if (status === 'error') failed += 1;
    else if (status === 'slow') slow += 1;
    else pending += 1;
  }
  return { ready: tileKeys.length > 0 && pending === 0, loaded, failed, slow, total: tileKeys.length };
}

/** One sentence for the screen-reader status line under the preview. */
export function describeStarterPreview(summary: StarterPreviewSummary, isEn: boolean): string {
  if (!summary.ready) {
    return isEn ? 'Loading the six-piece preview.' : '6벌 미리보기를 불러오는 중이에요.';
  }
  const notShown = summary.failed + summary.slow;
  if (notShown > 0) {
    return isEn
      ? `${notShown} of ${summary.total} preview images could not be shown. You can retry them or continue.`
      : `미리보기 ${summary.total}장 중 ${notShown}장을 보여드리지 못했어요. 다시 시도하거나 그대로 진행할 수 있어요.`;
  }
  return isEn ? 'The six-piece preview is ready.' : '6벌 미리보기가 준비됐어요.';
}
