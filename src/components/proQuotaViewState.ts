/** Pure view-state rules for ProSubscriptionModal quota and billing load states. */

export type ProLoadSectionState = 'loading' | 'ready' | 'stale' | 'error';

export interface ProQuotaViewInput {
  readonly isMember: boolean;
  readonly hasQuota: boolean;
  readonly quotaFailed: boolean;
  readonly hasBilling: boolean;
  readonly billingFailed: boolean;
  readonly loading: boolean;
}

export interface ProQuotaViewState {
  readonly quotaState: ProLoadSectionState;
  readonly billingState: ProLoadSectionState;
  readonly hideQuotaMeters: boolean;
  readonly showQuotaPlaceholder: boolean;
  readonly showQuotaNumbers: boolean;
  readonly showQuotaError: boolean;
  readonly showQuotaRefreshWarning: boolean;
  readonly showQuotaRetry: boolean;
  readonly showBillingError: boolean;
  readonly showBillingRefreshWarning: boolean;
  readonly showBillingRetry: boolean;
  readonly retryDisabled: boolean;
  readonly billingActionsDisabled: boolean;
}

export function resolveProQuotaViewState(input: ProQuotaViewInput): ProQuotaViewState {
  if (!input.isMember) {
    return {
      quotaState: input.loading ? 'loading' : 'ready',
      billingState: input.loading ? 'loading' : 'ready',
      hideQuotaMeters: false,
      showQuotaPlaceholder: input.loading,
      showQuotaNumbers: !input.loading,
      showQuotaError: false,
      showQuotaRefreshWarning: false,
      showQuotaRetry: false,
      showBillingError: false,
      showBillingRefreshWarning: false,
      showBillingRetry: false,
      retryDisabled: input.loading,
      billingActionsDisabled: false,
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
    showQuotaPlaceholder: quotaState === 'loading',
    showQuotaNumbers: quotaState === 'ready' || quotaState === 'stale',
    showQuotaError: quotaState === 'error',
    showQuotaRefreshWarning: quotaState === 'stale',
    showQuotaRetry: quotaState === 'error' || quotaState === 'stale',
    showBillingError: billingState === 'error',
    showBillingRefreshWarning: billingState === 'stale',
    showBillingRetry: billingState === 'error' || billingState === 'stale',
    retryDisabled: input.loading,
    billingActionsDisabled: billingState === 'loading' || billingState === 'error',
  };
}
