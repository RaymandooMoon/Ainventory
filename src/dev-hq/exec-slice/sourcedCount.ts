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

export type IntegrationConnectionState = 'ok' | 'unknown' | 'failed';

export interface IntegrationCheckLike {
  readonly id?: string;
  readonly labelKo?: string;
  readonly status?: string;
  readonly updatedAtIso?: string | null;
  readonly connection?: IntegrationConnectionState;
  readonly connectionCheckedAtIso?: string | null;
  readonly waitingCount?: number | null;
  readonly waitingTruncated?: boolean;
  readonly waitingLabel?: string | null;
}

export function resolveIntegrationConnection(
  item: IntegrationCheckLike | null | undefined,
): IntegrationConnectionState {
  if (!item) return 'unknown';
  if (item.connection === 'ok' || item.connection === 'unknown' || item.connection === 'failed') {
    if (item.connection === 'ok') {
      const checkedAt =
        'connectionCheckedAtIso' in item ? item.connectionCheckedAtIso : item.updatedAtIso;
      if (!checkedAt || !Number.isFinite(Date.parse(checkedAt))) {
        return 'unknown';
      }
    }
    return item.connection;
  }
  if (item.status === 'error') return 'failed';
  if (item.status === 'ok') {
    const checkedAt =
      'connectionCheckedAtIso' in item ? item.connectionCheckedAtIso : item.updatedAtIso;
    return checkedAt && Number.isFinite(Date.parse(checkedAt)) ? 'ok' : 'unknown';
  }
  return 'unknown';
}

export function isCheckedOkIntegration(item: IntegrationCheckLike | null | undefined): boolean {
  return resolveIntegrationConnection(item) === 'ok';
}

export function countCheckedOkIntegrations(
  integrations:
    | Readonly<Record<string, IntegrationCheckLike | null | undefined>>
    | readonly (IntegrationCheckLike | null | undefined)[],
): number {
  const values = Array.isArray(integrations) ? integrations : Object.values(integrations);
  return values.filter((item) => isCheckedOkIntegration(item)).length;
}

export function formatWaitingWorkItems(
  integrations: Readonly<Record<string, IntegrationCheckLike | null | undefined>>,
  locale: 'ko' | 'en' = 'ko',
): string[] {
  const items: string[] = [];
  for (const item of Object.values(integrations)) {
    if (!item || typeof item.waitingCount !== 'number' || item.waitingCount <= 0) continue;
    const countText = item.waitingTruncated
      ? locale === 'en'
        ? `${item.waitingCount} or more`
        : `${item.waitingCount}개 이상`
      : locale === 'en'
        ? `${item.waitingCount}`
        : `${item.waitingCount}건`;
    if (item.id === 'github') {
      items.push(locale === 'en' ? `Open PRs ${countText}` : `열린 PR ${countText}`);
    } else if (item.id === 'antigravity') {
      items.push(locale === 'en' ? `Commands waiting ${countText}` : `명령 대기 ${countText}`);
    } else if (item.waitingLabel) {
      items.push(item.waitingLabel);
    } else {
      items.push(
        locale === 'en'
          ? `${item.labelKo || item.id || 'Work'} waiting ${countText}`
          : `${item.labelKo || item.id || '작업'} 대기 ${countText}`
      );
    }
  }
  return items;
}
