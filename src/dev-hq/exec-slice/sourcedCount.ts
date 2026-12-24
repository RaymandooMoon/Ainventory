export const STALE_READ_LABEL = '마지막으로 읽은 값';

export type ReadState = 'pending' | 'read' | 'stale' | 'unread';

export interface ResolvedReadCount {
  readonly text: string;
  readonly kind: 'measured' | 'not_connected' | 'unknown' | null;
}

export function resolveReadCount(state: ReadState, count: number): ResolvedReadCount {
  if (state === 'read') return { text: String(count), kind: 'measured' };
  if (state === 'stale') return { text: String(count), kind: 'unknown' };
  if (state === 'unread') return { text: '–', kind: 'not_connected' };
  return { text: '…', kind: null };
}

export function readMarkLabel(
  state: ReadState,
  labels: Readonly<Record<'measured' | 'not_connected' | 'unknown', string>>,
): string | undefined {
  if (state === 'stale') return STALE_READ_LABEL;
  if (state === 'read') return labels.measured;
  if (state === 'unread') return labels.not_connected;
  return undefined;
}

export function countRealPending(
  approvals: readonly { readonly status: string; readonly isSimulated?: true }[],
): number {
  return approvals.filter((a) => a.status === 'pending' && !a.isSimulated).length;
}
