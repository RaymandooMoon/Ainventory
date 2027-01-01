// Tests for ProSubscriptionModal quota and billing load-error handling.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  hasBillingStatusSnapshot,
  hasCompleteQuotaSnapshot,
  resolveProQuotaViewState,
} from '../../src/components/proQuotaViewState.ts';
import { createQuotaRefreshCoordinator } from '../../src/utils/quotaRefreshSchedule.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const FULL_METRIC = { used: 1, limit: 3, remaining: 2, period: 'daily' as const };

describe('hasCompleteQuotaSnapshot and hasBillingStatusSnapshot', () => {
  it('treats missing, partial, negative, out-of-bound, or invalid-period quota metrics as failed', () => {
    assert.equal(hasCompleteQuotaSnapshot(null), false);
    assert.equal(hasCompleteQuotaSnapshot({ ok: false, vton: FULL_METRIC, vision: FULL_METRIC }), false);
    assert.equal(hasCompleteQuotaSnapshot({ ok: true }), false);
    assert.equal(hasCompleteQuotaSnapshot({ ok: true, vton: FULL_METRIC }), false);
    assert.equal(hasCompleteQuotaSnapshot({ ok: true, vision: FULL_METRIC }), false);
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: 1, limit: 3, period: 'daily' },
        vision: FULL_METRIC,
      }),
      false,
    );
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: Number.NaN, limit: 3, remaining: 2, period: 'daily' },
        vision: FULL_METRIC,
      }),
      false,
    );
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: -1, limit: 3, remaining: 3, period: 'daily' },
        vision: FULL_METRIC,
      }),
      false,
    );
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: 0, limit: -1, remaining: 0, period: 'daily' },
        vision: FULL_METRIC,
      }),
      false,
    );
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: 1, limit: 3, remaining: -1, period: 'daily' },
        vision: FULL_METRIC,
      }),
      false,
    );
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: 0, limit: 3, remaining: 4, period: 'daily' },
        vision: FULL_METRIC,
      }),
      false,
    );
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: 1, limit: 3, remaining: 2 },
        vision: FULL_METRIC,
      }),
      false,
    );
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: 1, limit: 3, remaining: 2, period: 'weekly' },
        vision: FULL_METRIC,
      }),
      false,
    );
    // Real server-shaped Free (daily) and Pro (monthly) responses, plus settled overage (used > limit, remaining = 0)
    assert.equal(hasCompleteQuotaSnapshot({ ok: true, vton: FULL_METRIC, vision: FULL_METRIC }), true);
    assert.equal(hasCompleteQuotaSnapshot({ vton: FULL_METRIC, vision: FULL_METRIC }), true);
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: 4, limit: 3, remaining: 0, period: 'daily' },
        vision: { used: 0, limit: 0, remaining: 0, period: 'monthly' },
      }),
      true,
    );
    assert.equal(
      hasCompleteQuotaSnapshot({
        ok: true,
        vton: { used: 12, limit: 60, remaining: 48, period: 'monthly' },
        vision: { used: 50, limit: 300, remaining: 250, period: 'monthly' },
      }),
      true,
    );
  });

  it('accepts billing status responses only when subscription.isPremium is a boolean', () => {
    assert.equal(hasBillingStatusSnapshot(null), false);
    assert.equal(hasBillingStatusSnapshot({}), false);
    assert.equal(hasBillingStatusSnapshot({ ok: true }), false);
    assert.equal(hasBillingStatusSnapshot({ ok: false, subscription: { isPremium: true } }), false);
    assert.equal(hasBillingStatusSnapshot({ ok: true, subscription: null }), false);
    assert.equal(hasBillingStatusSnapshot({ ok: true, subscription: {} }), false);
    assert.equal(hasBillingStatusSnapshot({ ok: true, subscription: { isPremium: 'true' } }), false);
    assert.equal(hasBillingStatusSnapshot({ ok: true, subscription: { isPremium: 1 } }), false);
    assert.equal(hasBillingStatusSnapshot({ ok: true, subscription: { isPremium: false } }), true);
    assert.equal(hasBillingStatusSnapshot({ ok: true, subscription: { isPremium: true } }), true);
    assert.equal(hasBillingStatusSnapshot({ subscription: { isPremium: true } }), true);
  });
});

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
    assert.equal(settled.showEmptyQuotaBars, false);
    assert.equal(settled.showQuotaNumbers, true);
    assert.equal(settled.showQuotaError, false);
    assert.equal(settled.showQuotaRetry, false);
    assert.equal(settled.showBillingError, false);
    assert.equal(settled.showBillingRetry, false);
    assert.equal(settled.purchaseActionsDisabled, false);
    assert.equal(settled.cancelActionDisabled, false);
  });

  it('empties bars and disables purchase/cancel during initial member loading', () => {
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
    assert.equal(state.showEmptyQuotaBars, true);
    assert.equal(state.showQuotaPlaceholder, true);
    assert.equal(state.showQuotaNumbers, false);
    assert.equal(state.showQuotaError, false);
    assert.equal(state.showQuotaRetry, false);
    assert.equal(state.showBillingError, false);
    assert.equal(state.showBillingRetry, false);
    assert.equal(state.retryDisabled, true);
    assert.equal(state.purchaseActionsDisabled, true);
    assert.equal(state.cancelActionDisabled, true);
  });

  it('hides meters, disables purchase, and leaves cancel enabled for Pro when both initial reads fail', () => {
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
    assert.equal(state.showQuotaRetry, true);
    assert.equal(state.showBillingError, true);
    assert.equal(state.showBillingRetry, true);
    assert.equal(state.retryDisabled, false);
    assert.equal(state.purchaseActionsDisabled, true);
    assert.equal(state.cancelActionDisabled, false);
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
    assert.equal(quotaOnlyFail.billingState, 'ready');
    assert.equal(quotaOnlyFail.purchaseActionsDisabled, false);
    assert.equal(quotaOnlyFail.cancelActionDisabled, false);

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
    assert.equal(billingOnlyFail.billingState, 'error');
    assert.equal(billingOnlyFail.showBillingError, true);
    assert.equal(billingOnlyFail.purchaseActionsDisabled, true);
    assert.equal(billingOnlyFail.cancelActionDisabled, false);
  });

  it('disables purchase while re-fetching over a ready billing snapshot and leaves cancel unchanged', () => {
    const refreshing = resolveProQuotaViewState({
      isMember: true,
      hasQuota: true,
      quotaFailed: false,
      hasBilling: true,
      billingFailed: false,
      loading: true,
    });
    assert.equal(refreshing.billingState, 'ready');
    assert.equal(refreshing.retryDisabled, true);
    assert.equal(refreshing.purchaseActionsDisabled, true);
    assert.equal(refreshing.cancelActionDisabled, false);

    const refreshingAfterCancel = resolveProQuotaViewState({
      isMember: true,
      hasQuota: true,
      quotaFailed: false,
      hasBilling: true,
      billingFailed: false,
      loading: true,
      cancelSucceededPendingRefresh: true,
    });
    assert.equal(refreshingAfterCancel.purchaseActionsDisabled, true);
    assert.equal(refreshingAfterCancel.cancelActionDisabled, true);
  });

  it('disables purchase and keeps cancel enabled when billing refresh fails (stale)', () => {
    const stale = resolveProQuotaViewState({
      isMember: true,
      hasQuota: true,
      quotaFailed: true,
      hasBilling: true,
      billingFailed: true,
      loading: false,
    });
    assert.equal(stale.quotaState, 'stale');
    assert.equal(stale.billingState, 'stale');
    assert.equal(stale.hideQuotaMeters, false);
    assert.equal(stale.showEmptyQuotaBars, false);
    assert.equal(stale.showQuotaNumbers, true);
    assert.equal(stale.showQuotaRefreshWarning, true);
    assert.equal(stale.showBillingRefreshWarning, true);
    assert.equal(stale.purchaseActionsDisabled, true);
    assert.equal(stale.cancelActionDisabled, false);
  });

  it('handles checkout success then failed refresh using updated user without re-enabling purchase', () => {
    // Old Free billingStatus is discarded right before refresh; refresh fails.
    const billingStatus = null;
    const user = { isPremium: true };
    const effectiveIsPro = billingStatus ? false : Boolean(user.isPremium);
    assert.equal(effectiveIsPro, true);

    const state = resolveProQuotaViewState({
      isMember: true,
      hasQuota: true,
      quotaFailed: false,
      hasBilling: hasBillingStatusSnapshot(billingStatus),
      billingFailed: true,
      loading: false,
    });
    assert.equal(state.billingState, 'error');
    assert.equal(state.purchaseActionsDisabled, true);
    assert.equal(state.cancelActionDisabled, false);
  });

  it('keeps cancel disabled after cancel success when refresh fails until a later status read succeeds', async () => {
    let clock = 1_000;
    let hasBilling = false;
    let billingFailed = false;
    let cancelSucceededPendingRefresh = true; // discarded billingStatus and set pending flag on cancel success
    let loading = false;
    let step = 0;

    const coordinator = createQuotaRefreshCoordinator({
      now: () => clock,
      fetchSnapshot: async () => {
        step += 1;
        if (step === 1) {
          billingFailed = true;
          return 'failed';
        }
        hasBilling = true;
        billingFailed = false;
        cancelSucceededPendingRefresh = false;
        return 'ok';
      },
      onLoadingChange: (nextLoading) => {
        loading = nextLoading;
      },
    });

    await coordinator.open();
    const afterFailedRefresh = resolveProQuotaViewState({
      isMember: true,
      hasQuota: false,
      quotaFailed: true,
      hasBilling,
      billingFailed,
      loading,
      cancelSucceededPendingRefresh,
    });
    assert.equal(afterFailedRefresh.billingState, 'error');
    assert.equal(afterFailedRefresh.cancelActionDisabled, true);
    assert.equal(afterFailedRefresh.purchaseActionsDisabled, true);

    clock += 100;
    await coordinator.requestRefresh({ force: true });
    const afterRecovered = resolveProQuotaViewState({
      isMember: true,
      hasQuota: true,
      quotaFailed: false,
      hasBilling,
      billingFailed,
      loading,
      cancelSucceededPendingRefresh,
    });
    assert.equal(afterRecovered.billingState, 'ready');
    assert.equal(afterRecovered.cancelActionDisabled, false);
    assert.equal(afterRecovered.purchaseActionsDisabled, false);
    coordinator.close();
  });

  it('treats reopening as a fresh empty loading state without old values or errors', () => {
    const reopenState = resolveProQuotaViewState({
      isMember: true,
      hasQuota: false,
      quotaFailed: false,
      hasBilling: false,
      billingFailed: false,
      loading: true,
      cancelSucceededPendingRefresh: false,
    });
    assert.equal(reopenState.quotaState, 'loading');
    assert.equal(reopenState.billingState, 'loading');
    assert.equal(reopenState.showEmptyQuotaBars, true);
    assert.equal(reopenState.showQuotaNumbers, false);
    assert.equal(reopenState.showQuotaError, false);
    assert.equal(reopenState.showQuotaRefreshWarning, false);
    assert.equal(reopenState.showBillingError, false);
    assert.equal(reopenState.purchaseActionsDisabled, true);
    assert.equal(reopenState.cancelActionDisabled, true);
  });

  it('disables retry while a forced retry is in flight and clears errors once retry succeeds', async () => {
    let clock = 1_000;
    let hasQuota = false;
    let quotaFailed = false;
    let hasBilling = false;
    let billingFailed = false;
    let loading = false;
    let step = 0;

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
      },
    });

    await coordinator.open();
    clock += 100;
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
    assert.equal(duringRetry.purchaseActionsDisabled, true);

    retryGate.resolve();
    await retryPromise;
    const partial = resolveProQuotaViewState({
      isMember: true,
      hasQuota,
      quotaFailed,
      hasBilling,
      billingFailed,
      loading,
    });
    assert.equal(partial.quotaState, 'ready');
    assert.equal(partial.billingState, 'error');
    assert.equal(partial.purchaseActionsDisabled, true);
    assert.equal(partial.cancelActionDisabled, false);

    clock += 100;
    await coordinator.requestRefresh({ force: true });
    const recovered = resolveProQuotaViewState({
      isMember: true,
      hasQuota,
      quotaFailed,
      hasBilling,
      billingFailed,
      loading,
    });
    assert.equal(recovered.quotaState, 'ready');
    assert.equal(recovered.billingState, 'ready');
    assert.equal(recovered.showQuotaError, false);
    assert.equal(recovered.showBillingError, false);
    assert.equal(recovered.purchaseActionsDisabled, false);
    assert.equal(recovered.cancelActionDisabled, false);
    coordinator.close();
  });
});

describe('ProSubscriptionModal load-error wiring and unchanged billing contracts', () => {
  it('clears old snapshots on reopen and action success, checks partial quota, and guards CTAs', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ProSubscriptionModal.tsx'),
      'utf8',
    );
    const css = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ProSubscriptionModal.css'),
      'utf8',
    );

    assert.match(src, /hasCompleteQuotaSnapshot\(quotaRes\)/);
    assert.match(src, /hasBillingStatusSnapshot\(statusRes\)/);
    assert.match(src, /if \(trackedMemberKey !== memberKey \|\| trackedOpen !== open\)/);
    assert.match(src, /setCancelSucceededPendingRefresh\(true\)/);
    assert.match(src, /setCancelSucceededPendingRefresh\(false\)/);
    assert.match(src, /viewState\.showEmptyQuotaBars\s*\?\s*0/);
    assert.match(src, /!loading && viewState\.showQuotaNumbers && vtonQuota\.used > 0/);
    assert.match(src, /!loading && viewState\.showQuotaNumbers && visionQuota\.used > 0/);
    assert.match(src, /disabled=\{Boolean\(busyAction\) \|\| viewState\.purchaseActionsDisabled\}/);
    assert.match(src, /disabled=\{Boolean\(busyAction\) \|\| cancelAtPeriodEnd \|\| viewState\.cancelActionDisabled\}/);
    assert.match(src, /if \(busyAction \|\| viewState\.purchaseActionsDisabled\) return;/);
    assert.match(src, /if \(busyAction \|\| cancelAtPeriodEnd \|\| viewState\.cancelActionDisabled\) return;/);
    assert.match(src, /coordinatorRef\.current\?\.requestRefresh\(\{ force: true \}\)/);

    // Every successful billing/free/cancel action drops stale billingStatus before re-reading.
    const actionDropMatches = src.match(/setBillingStatus\(null\);\s*\n\s*setBillingStatusFailed\(false\);/g) ?? [];
    assert.equal(actionDropMatches.length, 3, `expected 3 action resets, got ${actionDropMatches.length}`);
    assert.match(src, /if \(trackedMemberKey !== memberKey \|\| trackedOpen !== open\) \{[\s\S]*?setQuota\(null\);[\s\S]*?setBillingStatus\(null\);[\s\S]*?setQuotaFailed\(false\);[\s\S]*?setBillingStatusFailed\(false\);[\s\S]*?setCancelSucceededPendingRefresh\(false\);/);
    assert.match(src, /if \(!wasOpen\) \{[\s\S]*?setQuota\(null\);[\s\S]*?setBillingStatus\(null\);[\s\S]*?setQuotaFailed\(false\);[\s\S]*?setBillingStatusFailed\(false\);[\s\S]*?setCancelSucceededPendingRefresh\(false\);/);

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
