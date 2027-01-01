/** Pure view-state rules for ProSubscriptionModal quota and billing load states. */

export type ProLoadSectionState = 'loading' | 'ready' | 'stale' | 'error';

export interface QuotaMetricShape {
  readonly used?: unknown;
  readonly limit?: unknown;
  readonly remaining?: unknown;
  readonly period?: unknown;
}

export interface QuotaSnapshotShape {
  readonly ok?: boolean;
  readonly vton?: QuotaMetricShape | null;
  readonly vision?: QuotaMetricShape | null;
}

export interface BillingStatusSnapshotShape {
  readonly ok?: boolean;
  readonly subscription?: {
    readonly isPremium?: unknown;
  } | null;
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isValidQuotaPeriod(period: unknown): period is 'daily' | 'monthly' {
  return period === 'daily' || period === 'monthly';
}

function isCompleteMetric(metric: QuotaMetricShape | null | undefined): boolean {
  if (!metric || typeof metric !== 'object') return false;
  const { used, limit, remaining, period } = metric;
  if (!isNonNegativeFinite(used) || !isNonNegativeFinite(limit) || !isNonNegativeFinite(remaining)) {
    return false;
  }
  if (remaining > limit) return false;
  return isValidQuotaPeriod(period);
}

/** A quota snapshot counts as loaded only when `vton` and `vision` match server bounds and period values. */
export function hasCompleteQuotaSnapshot(res: QuotaSnapshotShape | null | undefined): boolean {
  return Boolean(
    res &&
      res.ok !== false &&
      isCompleteMetric(res.vton) &&
      isCompleteMetric(res.vision),
  );
}

/** A billing status snapshot counts as loaded only when `subscription.isPremium` is a boolean. */
export function hasBillingStatusSnapshot(
  res: BillingStatusSnapshotShape | null | undefined,
): boolean {
  return Boolean(
    res &&
      res.ok !== false &&
      res.subscription &&
      typeof res.subscription === 'object' &&
      typeof res.subscription.isPremium === 'boolean',
  );
}

export interface ProQuotaViewInput {
  readonly isMember: boolean;
  readonly hasQuota: boolean;
  readonly quotaFailed: boolean;
  readonly hasBilling: boolean;
  readonly billingFailed: boolean;
  readonly loading: boolean;
  readonly cancelSucceededPendingRefresh?: boolean;
}

export interface ProQuotaViewState {
  readonly quotaState: ProLoadSectionState;
  readonly billingState: ProLoadSectionState;
  readonly hideQuotaMeters: boolean;
  readonly showEmptyQuotaBars: boolean;
  readonly showQuotaPlaceholder: boolean;
  readonly showQuotaNumbers: boolean;
  readonly showQuotaError: boolean;
  readonly showQuotaRefreshWarning: boolean;
  readonly showQuotaRetry: boolean;
  readonly showBillingError: boolean;
  readonly showBillingRefreshWarning: boolean;
  readonly showBillingRetry: boolean;
  readonly retryDisabled: boolean;
  /** Checkout and free CBT upgrade buttons stay enabled only when billing status is freshly loaded (`ready`). */
  readonly purchaseActionsDisabled: boolean;
  /** Cancel stays enabled even on stale/error when the user is Pro, except while loading or after a cancel pending refresh. */
  readonly cancelActionDisabled: boolean;
}

export function resolveProQuotaViewState(input: ProQuotaViewInput): ProQuotaViewState {
  if (!input.isMember) {
    return {
      quotaState: input.loading ? 'loading' : 'ready',
      billingState: input.loading ? 'loading' : 'ready',
      hideQuotaMeters: false,
      showEmptyQuotaBars: false,
      showQuotaPlaceholder: input.loading,
      showQuotaNumbers: !input.loading,
      showQuotaError: false,
      showQuotaRefreshWarning: false,
      showQuotaRetry: false,
      showBillingError: false,
      showBillingRefreshWarning: false,
      showBillingRetry: false,
      retryDisabled: input.loading,
      purchaseActionsDisabled: false,
      cancelActionDisabled: false,
    };
  }

  const quotaState: ProLoadSectionState = input.hasQuota
    ? input.quotaFailed
      ? 'stale'
      : 'ready'
    : input.quotaFailed
      ? 'error'
      : 'loading';

  const billingState: ProLoadSectionState = input.hasBilling
    ? input.billingFailed
      ? 'stale'
      : 'ready'
    : input.billingFailed
      ? 'error'
      : 'loading';

  return {
    quotaState,
    billingState,
    hideQuotaMeters: quotaState === 'error',
    showEmptyQuotaBars: quotaState === 'loading',
    showQuotaPlaceholder: quotaState === 'loading',
    showQuotaNumbers: quotaState === 'ready' || quotaState === 'stale',
    showQuotaError: quotaState === 'error',
    showQuotaRefreshWarning: quotaState === 'stale',
    showQuotaRetry: quotaState === 'error' || quotaState === 'stale',
    showBillingError: billingState === 'error',
    showBillingRefreshWarning: billingState === 'stale',
    showBillingRetry: billingState === 'error' || billingState === 'stale',
    retryDisabled: input.loading,
    purchaseActionsDisabled: input.loading || billingState !== 'ready',
    cancelActionDisabled: Boolean(input.cancelSucceededPendingRefresh) || billingState === 'loading',
  };
}
