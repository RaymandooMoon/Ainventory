export const STALE_READ_LABEL = '마지막으로 읽은 값';
export const STALE_READ_LABEL_EN = 'Last read value';

export function staleReadLabel(locale: 'ko' | 'en' = 'ko'): string {
  return locale === 'en' ? STALE_READ_LABEL_EN : STALE_READ_LABEL;
}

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
  locale: 'ko' | 'en' = 'ko',
): string | undefined {
  if (state === 'stale') return staleReadLabel(locale);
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

export interface IntegrationCheckSummary {
  readonly checked: number;
  readonly ok: number;
  readonly failed: number;
  readonly unchecked: number;
  readonly total: number;
}

function hasValidTimestamp(raw: string | null | undefined): boolean {
  return Boolean(raw && Number.isFinite(Date.parse(raw)));
}

export function resolveIntegrationConnection(
  item: IntegrationCheckLike | null | undefined,
): IntegrationConnectionState {
  if (!item) return 'unknown';
  const checkedAt =
    'connectionCheckedAtIso' in item ? item.connectionCheckedAtIso : item.updatedAtIso;
  if (item.connection === 'ok' || item.connection === 'failed') {
    return hasValidTimestamp(checkedAt) ? item.connection : 'unknown';
  }
  if (item.connection === 'unknown') return 'unknown';
  if (item.status === 'error') {
    return hasValidTimestamp(checkedAt) ? 'failed' : 'unknown';
  }
  if (item.status === 'ok') {
    return hasValidTimestamp(checkedAt) ? 'ok' : 'unknown';
  }
  return 'unknown';
}

export function isCheckedIntegration(item: IntegrationCheckLike | null | undefined): boolean {
  const state = resolveIntegrationConnection(item);
  return state === 'ok' || state === 'failed';
}

export function isCheckedOkIntegration(item: IntegrationCheckLike | null | undefined): boolean {
  return resolveIntegrationConnection(item) === 'ok';
}

export function summarizeIntegrationChecks(
  integrations:
    | Readonly<Record<string, IntegrationCheckLike | null | undefined>>
    | readonly (IntegrationCheckLike | null | undefined)[],
): IntegrationCheckSummary {
  const values = Array.isArray(integrations) ? integrations : Object.values(integrations);
  let ok = 0;
  let failed = 0;
  let unchecked = 0;
  for (const item of values) {
    const state = resolveIntegrationConnection(item);
    if (state === 'ok') ok += 1;
    else if (state === 'failed') failed += 1;
    else unchecked += 1;
  }
  return {
    checked: ok + failed,
    ok,
    failed,
    unchecked,
    total: ok + failed + unchecked,
  };
}

export function countCheckedOkIntegrations(
  integrations:
    | Readonly<Record<string, IntegrationCheckLike | null | undefined>>
    | readonly (IntegrationCheckLike | null | undefined)[],
): number {
  return summarizeIntegrationChecks(integrations).ok;
}

export function formatIntegrationCheckSummary(
  summary: IntegrationCheckSummary,
  locale: 'ko' | 'en' = 'ko',
): string {
  if (locale === 'en') {
    if (summary.checked === 0) {
      return `0 checked · ${summary.unchecked} not checked`;
    }
    const failedPart = summary.failed > 0 ? ` · ${summary.failed} failed` : '';
    const uncheckedPart = summary.unchecked > 0 ? ` · ${summary.unchecked} not checked` : '';
    return `${summary.ok} of ${summary.checked} checked OK${failedPart}${uncheckedPart}`;
  }
  if (summary.checked === 0) {
    return `연결 확인 0곳 · 미확인 ${summary.unchecked}곳`;
  }
  const failedPart = summary.failed > 0 ? ` · 실패 ${summary.failed}곳` : '';
  const uncheckedPart = summary.unchecked > 0 ? ` · 미확인 ${summary.unchecked}곳` : '';
  return `연결 확인 ${summary.checked}곳 중 ${summary.ok}곳 정상${failedPart}${uncheckedPart}`;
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
