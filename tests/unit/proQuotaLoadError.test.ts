// Tests for ProSubscriptionModal quota and billing load-error handling.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resolveProQuotaViewState } from '../../src/components/proQuotaViewState.ts';
import { createQuotaRefreshCoordinator } from '../../src/utils/quotaRefreshSchedule.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('resolveProQuotaViewState', () => {
  it('keeps non-member sample view unchanged even if fetches fail', () => {
    const settled = resolveProQuotaViewState({
      isMember: false,
      hasQuota: false,
      quotaFailed: true,
      hasBilling: false,
      billingFailed: true,
      loading: false,
    });
    assert.equal(settled.quotaState, 'ready');
    assert.equal(settled.billingState, 'ready');
    assert.equal(settled.hideQuotaMeters, false);
    assert.equal(settled.showQuotaNumbers, true);
    assert.equal(settled.showQuotaError, false);
    assert.equal(settled.showQuotaRetry, false);
    assert.equal(settled.showBillingError, false);
    assert.equal(settled.showBillingRetry, false);
    assert.equal(settled.billingActionsDisabled, false);

    const loading = resolveProQuotaViewState({
      isMember: false,
      hasQuota: false,
      quotaFailed: false,
      hasBilling: false,
      billingFailed: false,
      loading: true,
    });
    assert.equal(loading.quotaState, 'loading');
    assert.equal(loading.showQuotaPlaceholder, true);
    assert.equal(loading.hideQuotaMeters, false);
    assert.equal(loading.billingActionsDisabled, false);
  });

  it('keeps initial loading state before any failure and locks billing actions', () => {
    const state = resolveProQuotaViewState({
      isMember: true,
      hasQuota: false,
      quotaFailed: false,
      hasBilling: false,
      billingFailed: false,
      loading: true,
    });
    assert.equal(state.quotaState, 'loading');
    assert.equal(state.billingState, 'loading');
    assert.equal(state.hideQuotaMeters, false);
    assert.equal(state.showQuotaPlaceholder, true);
    assert.equal(state.showQuotaError, false);
    assert.equal(state.showQuotaRetry, false);
    assert.equal(state.showBillingError, false);
    assert.equal(state.showBillingRetry, false);
    assert.equal(state.retryDisabled, true);
    assert.equal(state.billingActionsDisabled, true);
  });

  it('hides quota meters and locks billing actions when both initial reads fail', () => {
    const state = resolveProQuotaViewState({
      isMember: true,
      hasQuota: false,
      quotaFailed: true,
      hasBilling: false,
      billingFailed: true,
      loading: false,
    });
    assert.equal(state.quotaState, 'error');
    assert.equal(state.billingState, 'error');
    assert.equal(state.hideQuotaMeters, true);
    assert.equal(state.showQuotaNumbers, false);
    assert.equal(state.showQuotaError, true);
    assert.equal(state.showQuotaRefreshWarning, false);
    assert.equal(state.showQuotaRetry, true);
    assert.equal(state.showBillingError, true);
    assert.equal(state.showBillingRefreshWarning, false);
    assert.equal(state.showBillingRetry, true);
    assert.equal(state.retryDisabled, false);
    assert.equal(state.billingActionsDisabled, true);
  });

  it('isolates failure to whichever endpoint failed on initial read', () => {
    const quotaOnlyFail = resolveProQuotaViewState({
      isMember: true,
      hasQuota: false,
      quotaFailed: true,
      hasBilling: true,
      billingFailed: false,
      loading: false,
    });
    assert.equal(quotaOnlyFail.quotaState, 'error');
    assert.equal(quotaOnlyFail.hideQuotaMeters, true);
    assert.equal(quotaOnlyFail.showQuotaError, true);
    assert.equal(quotaOnlyFail.showQuotaRetry, true);
    assert.equal(quotaOnlyFail.billingState, 'ready');
    assert.equal(quotaOnlyFail.showBillingError, false);
    assert.equal(quotaOnlyFail.showBillingRetry, false);
    assert.equal(quotaOnlyFail.billingActionsDisabled, false);

    const billingOnlyFail = resolveProQuotaViewState({
      isMember: true,
      hasQuota: true,
      quotaFailed: false,
      hasBilling: false,
      billingFailed: true,
      loading: false,
    });
    assert.equal(billingOnlyFail.quotaState, 'ready');
    assert.equal(billingOnlyFail.hideQuotaMeters, false);
    assert.equal(billingOnlyFail.showQuotaNumbers, true);
    assert.equal(billingOnlyFail.showQuotaError, false);
    assert.equal(billingOnlyFail.showQuotaRetry, false);
    assert.equal(billingOnlyFail.billingState, 'error');
    assert.equal(billingOnlyFail.showBillingError, true);
    assert.equal(billingOnlyFail.showBillingRetry, true);
    assert.equal(billingOnlyFail.billingActionsDisabled, true);
  });

  it('keeps last successful values and shows refresh warnings when a refresh fails', () => {
    const bothStale = resolveProQuotaViewState({
      isMember: true,
      hasQuota: true,
      quotaFailed: true,
      hasBilling: true,
      billingFailed: true,
      loading: false,
    });
    assert.equal(bothStale.quotaState, 'stale');
    assert.equal(bothStale.billingState, 'stale');
    assert.equal(bothStale.hideQuotaMeters, false);
    assert.equal(bothStale.showQuotaNumbers, true);
    assert.equal(bothStale.showQuotaError, false);
    assert.equal(bothStale.showQuotaRefreshWarning, true);
    assert.equal(bothStale.showQuotaRetry, true);
    assert.equal(bothStale.showBillingError, false);
    assert.equal(bothStale.showBillingRefreshWarning, true);
    assert.equal(bothStale.showBillingRetry, true);
    assert.equal(bothStale.billingActionsDisabled, false);

    const quotaStaleOnly = resolveProQuotaViewState({
      isMember: true,
      hasQuota: true,
      quotaFailed: true,
      hasBilling: true,
      billingFailed: false,
      loading: false,
    });
    assert.equal(quotaStaleOnly.quotaState, 'stale');
    assert.equal(quotaStaleOnly.billingState, 'ready');
    assert.equal(quotaStaleOnly.showQuotaRefreshWarning, true);
    assert.equal(quotaStaleOnly.showBillingRefreshWarning, false);
  });

  it('disables retry while a forced retry is in flight and clears errors once retry succeeds', async () => {
    let clock = 1_000;
    let hasQuota = false;
    let quotaFailed = false;
    let hasBilling = false;
    let billingFailed = false;
    let loading = false;
    let step = 0;

    const snapshots: Array<ReturnType<typeof resolveProQuotaViewState>> = [];
    const record = () =>
      snapshots.push(
        resolveProQuotaViewState({
          isMember: true,
          hasQuota,
          quotaFailed,
          hasBilling,
          billingFailed,
          loading,
        }),
      );

    const retryGate = { resolve: () => {} };
    const coordinator = createQuotaRefreshCoordinator({
      now: () => clock,
      fetchSnapshot: async () => {
        step += 1;
        if (step === 1) {
          quotaFailed = true;
          billingFailed = true;
          return 'failed';
        }
        if (step === 2) {
          await new Promise<void>((resolve) => {
            retryGate.resolve = resolve;
          });
          hasQuota = true;
          quotaFailed = false;
          billingFailed = true;
          return 'failed';
        }
        hasQuota = true;
        quotaFailed = false;
        hasBilling = true;
        billingFailed = false;
        return 'ok';
      },
      onLoadingChange: (nextLoading) => {
        loading = nextLoading;
        record();
      },
    });

    const first = await coordinator.open();
    assert.equal(first, 'failed');
    const afterFirstFail = resolveProQuotaViewState({
      isMember: true,
      hasQuota,
      quotaFailed,
      hasBilling,
      billingFailed,
      loading,
    });
    assert.equal(afterFirstFail.quotaState, 'error');
    assert.equal(afterFirstFail.billingState, 'error');
    assert.equal(afterFirstFail.retryDisabled, false);
    assert.equal(afterFirstFail.billingActionsDisabled, true);

    clock += 100; // within SNAPSHOT_REFRESH_MIN_INTERVAL_MS: force must bypass throttle
    const retryPromise = coordinator.requestRefresh({ force: true });
    const duringRetry = resolveProQuotaViewState({
      isMember: true,
      hasQuota,
      quotaFailed,
      hasBilling,
      billingFailed,
      loading,
    });
    assert.equal(duringRetry.retryDisabled, true);
    assert.equal(duringRetry.showQuotaRetry, true);
    assert.equal(duringRetry.showBillingRetry, true);

    retryGate.resolve();
    const second = await retryPromise;
    assert.equal(second, 'failed');
    const afterPartial = resolveProQuotaViewState({
      isMember: true,
      hasQuota,
      quotaFailed,
      hasBilling,
      billingFailed,
      loading,
    });
    assert.equal(afterPartial.quotaState, 'ready');
    assert.equal(afterPartial.showQuotaNumbers, true);
    assert.equal(afterPartial.billingState, 'error');
    assert.equal(afterPartial.billingActionsDisabled, true);

    clock += 100;
    const third = await coordinator.requestRefresh({ force: true });
    assert.equal(third, 'ok');
    const afterSuccess = resolveProQuotaViewState({
      isMember: true,
      hasQuota,
      quotaFailed,
      hasBilling,
      billingFailed,
      loading,
    });
    assert.equal(afterSuccess.quotaState, 'ready');
    assert.equal(afterSuccess.billingState, 'ready');
    assert.equal(afterSuccess.showQuotaError, false);
    assert.equal(afterSuccess.showQuotaRefreshWarning, false);
    assert.equal(afterSuccess.showQuotaRetry, false);
    assert.equal(afterSuccess.showBillingError, false);
    assert.equal(afterSuccess.showBillingRefreshWarning, false);
    assert.equal(afterSuccess.showBillingRetry, false);
    assert.equal(afterSuccess.billingActionsDisabled, false);
    assert.ok(snapshots.some((s) => s.retryDisabled));
    coordinator.close();
  });
});

describe('ProSubscriptionModal load-error wiring and unchanged billing contracts', () => {
  it('wires retry through coordinator force refresh, guards billing CTAs, and preserves billing requests/prices', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ProSubscriptionModal.tsx'),
      'utf8',
    );
    const css = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ProSubscriptionModal.css'),
      'utf8',
    );

    assert.match(src, /resolveProQuotaViewState\(/);
    assert.match(src, /coordinatorRef\.current\?\.requestRefresh\(\{ force: true \}\)/);
    assert.match(src, /data-pro-quota-error="true"/);
    assert.match(src, /data-pro-quota-stale="true"/);
    assert.match(src, /data-pro-quota-retry-btn="true"/);
    assert.match(src, /data-pro-billing-error=/);
    assert.match(src, /data-pro-billing-stale=/);
    assert.match(src, /data-pro-billing-retry-btn="true"/);
    assert.match(src, /disabled=\{viewState\.retryDisabled \|\| Boolean\(busyAction\)\}/);
    assert.match(src, /disabled=\{Boolean\(busyAction\) \|\| viewState\.billingActionsDisabled\}/);
    assert.match(src, /disabled=\{Boolean\(busyAction\) \|\| cancelAtPeriodEnd \|\| viewState\.billingActionsDisabled\}/);
    assert.match(src, /if \(busyAction \|\| viewState\.billingActionsDisabled\) return;/);

    assert.ok(src.includes("tx(lang, '불러오지 못했습니다', 'Could not load')"));
    assert.ok(src.includes("tx(lang, '새로 읽지 못했습니다.', 'Could not refresh.')"));
    assert.ok(src.includes("tx(lang, '결제 상태를 불러오지 못했습니다.', 'Could not load billing status.')"));
    assert.ok(src.includes("tx(lang, '결제 상태를 새로 읽지 못했습니다.', 'Could not refresh billing status.')"));
    assert.ok(src.includes("tx(lang, '다시 시도', 'Retry')"));

    // Existing billing requests, amounts, and CTA copy remain unchanged.
    assert.ok(src.includes("'/billing/checkout'"));
    assert.ok(src.includes("'/billing/confirm'"));
    assert.ok(src.includes("'/billing/cancel'"));
    assert.ok(src.includes("'/auth/cbt-upgrade-premium'"));
    assert.ok(src.includes('59,000원'));
    assert.ok(src.includes('6,900원'));
    assert.ok(src.includes('iNVTRY Pro 시작하기 (월 6,900원)'));
    assert.ok(src.includes('iNVTRY Pro 연간 시작하기 (59,000원)'));
    assert.ok(src.includes('구독 해지하기'));

    assert.match(css, /\.pro-cta-secondary:disabled\s*\{/);
    assert.match(css, /\.pro-retry-btn\s*\{/);
  });
});
