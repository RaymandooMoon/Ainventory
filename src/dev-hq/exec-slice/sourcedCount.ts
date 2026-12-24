export type ReadState = 'pending' | 'read' | 'unread';

export interface ResolvedReadCount {
  readonly text: string;
  readonly kind: 'measured' | 'not_connected' | null;
}

export function resolveReadCount(state: ReadState, count: number): ResolvedReadCount {
  if (state === 'read') return { text: String(count), kind: 'measured' };
  if (state === 'unread') return { text: '–', kind: 'not_connected' };
  return { text: '…', kind: null };
}
