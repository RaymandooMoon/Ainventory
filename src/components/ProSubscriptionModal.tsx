import { useEffect, useId, useRef, useState } from 'react';
import { useModalA11y } from '../hooks/useModalA11y.ts';
import { createPortal } from 'react-dom';
import {
  Check,
  Info,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../utils/api.ts';
import { AI_QUOTA_UPDATED_EVENT } from '../utils/visionQuotaNotice.ts';
import { formatKstClock, formatKstDateTime } from '../shared/kstDateTime.js';
import {
  type QuotaRefreshCoordinator,
  createQuotaRefreshCoordinator,
} from '../utils/quotaRefreshSchedule.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import {
  isNativeCapacitorApp,
  pushBackHandler,
  triggerHaptic,
} from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import {
  hasBillingStatusSnapshot,
  hasCompleteQuotaSnapshot,
  resolveProQuotaViewState,
} from './proQuotaViewState.ts';
import './ProSubscriptionModal.css';

interface QuotaMetric {
  used: number;
  limit: number;
  remaining: number;
  period: 'daily' | 'monthly';
  resetAtIso?: string;
}

interface QuotaSnapshotResponse {
  ok?: boolean;
  tier?: 'free' | 'pro';
  vton?: QuotaMetric;
  vision?: QuotaMetric;
  totalRefunded?: number;
}

interface BillingStatusResponse {
  ok?: boolean;
  plans?: Array<{
    key: string;
    visionLimitLabelKo: string;
    visionLimitLabelEn: string;
  }>;
  providerConfig?: {
    mode: 'live' | 'sandbox';
    cbtFreeUpgradeAvailable: boolean;
    tossClientKey?: string | null;
    portoneStoreId?: string | null;
  };
  subscription?: {
    tier: 'free' | 'premium';
    isPremium: boolean;
    activePlanKey: string;
    subscriptionSource?: string | null;
    expiresAt?: string | null;
    cancelAtPeriodEnd?: boolean;
  };
}

export interface ProSubscriptionModalProps {
  open: boolean;
  onClose: () => void;
  // oxlint-disable-next-line typescript/no-explicit-any
  user?: Record<string, any> | null;
  lang?: 'ko' | 'en' | string;
  theme?: 'light' | 'dark' | string;
  // oxlint-disable-next-line typescript/no-explicit-any
  onUserUpdated?: (updatedUser: Record<string, any>) => void;
  showToast?: (message: string) => void;
}

export default function ProSubscriptionModal({
  open,
  onClose,
  user = null,
  lang = 'ko',
  theme = 'light',
  onUserUpdated,
  showToast,
}: ProSubscriptionModalProps) {
  const titleId = useId();
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<'checkout' | 'cbt' | 'cancel' | null>(null);
  const [quota, setQuota] = useState<QuotaSnapshotResponse | null>(null);
  const [billingStatus, setBillingStatus] = useState<BillingStatusResponse | null>(null);
  const [quotaFailed, setQuotaFailed] = useState(false);
  const [billingStatusFailed, setBillingStatusFailed] = useState(false);
  const [cancelSucceededPendingRefresh, setCancelSucceededPendingRefresh] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [isNativeShell, setIsNativeShell] = useState<boolean>(false);

  const memberKey = String(user?.id ?? '');
  const isMember = Boolean(memberKey);
  const [trackedMemberKey, setTrackedMemberKey] = useState(memberKey);
  const [trackedOpen, setTrackedOpen] = useState(open);
  if (trackedMemberKey !== memberKey || trackedOpen !== open) {
    if (trackedMemberKey !== memberKey) setTrackedMemberKey(memberKey);
    if (trackedOpen !== open) setTrackedOpen(open);
    setQuota(null);
    setBillingStatus(null);
    setQuotaFailed(false);
    setBillingStatusFailed(false);
    setCancelSucceededPendingRefresh(false);
    setStatusMessage('');
    if (open && isMember) {
      setLoading(true);
    } else if (!open) {
      setLoading(false);
    }
  }

  const isPro = billingStatus?.subscription
    ? Boolean(billingStatus.subscription.isPremium)
    : Boolean(user?.isPremium);
  const freePlan = billingStatus?.plans?.find((plan) => plan.key === 'free');
  const cancelAtPeriodEnd = Boolean(
    billingStatus?.subscription?.cancelAtPeriodEnd ?? user?.cancelAtPeriodEnd
  );
  const cbtFreeAvailable =
    billingStatus?.providerConfig?.cbtFreeUpgradeAvailable ??
    user?.cbtFreeUpgradeAvailable !== false;

  const viewState = resolveProQuotaViewState({
    isMember,
    hasQuota: hasCompleteQuotaSnapshot(quota),
    quotaFailed,
    hasBilling: hasBillingStatusSnapshot(billingStatus),
    billingFailed: billingStatusFailed,
    loading,
    cancelSucceededPendingRefresh,
  });
  const prevOpenRef = useRef(false);
  const coordinatorRef = useRef<QuotaRefreshCoordinator | null>(null);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open) {
      coordinatorRef.current?.close();
      coordinatorRef.current = null;
      setLoading(false);
      return undefined;
    }
    let active = true;
    if (!wasOpen) {
      setStatusMessage('');
      setQuota(null);
      setBillingStatus(null);
      setQuotaFailed(false);
      setBillingStatusFailed(false);
      setCancelSucceededPendingRefresh(false);
      trackProductEvent('pro_modal_viewed', { isPro });
    }
    const coordinator = createQuotaRefreshCoordinator({
      fetchSnapshot: async ({ isCurrent }) => {
        const [quotaRes, statusRes] = await Promise.all([
          apiFetch<QuotaSnapshotResponse>('/auth/quota').catch(() => null),
          apiFetch<BillingStatusResponse>('/billing/status').catch(() => null),
        ]);
        if (!isCurrent()) return 'cancelled';
        const quotaOk = hasCompleteQuotaSnapshot(quotaRes);
        const statusOk = hasBillingStatusSnapshot(statusRes);
        if (quotaOk && quotaRes) {
          setQuota(quotaRes);
          setQuotaFailed(false);
        } else {
          setQuotaFailed(true);
        }
        if (statusOk && statusRes) {
          setBillingStatus(statusRes);
          setBillingStatusFailed(false);
          setCancelSucceededPendingRefresh(false);
        } else {
          setBillingStatusFailed(true);
        }
        return quotaOk && statusOk ? 'ok' : 'failed';
      },
      onLoadingChange: (nextLoading) => {
        if (active) setLoading(nextLoading);
      },
    });
    coordinatorRef.current = coordinator;
    void coordinator.open();

    const handleReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void coordinator.requestReturnRefresh();
    };
    const handleQuotaUpdated = () => {
      void coordinator.requestRefresh({ force: true });
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleReturn);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleReturn);
      window.addEventListener(AI_QUOTA_UPDATED_EVENT, handleQuotaUpdated);
    }
    void isNativeCapacitorApp()
      .then((native) => {
        if (active) setIsNativeShell(native);
      })
      .catch(() => {
        if (active) setIsNativeShell(false);
      });
    return () => {
      active = false;
      coordinator.close();
      if (coordinatorRef.current === coordinator) {
        coordinatorRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleReturn);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleReturn);
        window.removeEventListener(AI_QUOTA_UPDATED_EVENT, handleQuotaUpdated);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, memberKey]);

  const expiresAtIso = billingStatus?.subscription?.expiresAt ?? null;
  const vtonResetAtIso = quota?.vton?.resetAtIso ?? null;
  const vtonUsedCount = quota?.vton?.used ?? 0;
  const visionResetAtIso = quota?.vision?.resetAtIso ?? null;
  const visionUsedCount = quota?.vision?.used ?? 0;

  useEffect(() => {
    coordinatorRef.current?.setSources({
      expiresAt: expiresAtIso,
      vtonResetAtIso,
      vtonUsed: vtonUsedCount,
      visionResetAtIso,
      visionUsed: visionUsedCount,
    });
  }, [open, memberKey, expiresAtIso, vtonResetAtIso, vtonUsedCount, visionResetAtIso, visionUsedCount]);

  useEffect(() => {
    coordinatorRef.current?.setBusy(Boolean(busyAction));
  }, [open, memberKey, busyAction]);

  const sheetRef = useRef<HTMLElement>(null);
  useModalA11y({ open, containerRef: sheetRef, onClose, closeDisabled: Boolean(busyAction) });

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      if (!busyAction) onClose();
      return true;
    });
  }, [open, busyAction, onClose]);

  const loadExternalScriptOnce = (src: string, attr: string) =>
    new Promise<void>((resolve, reject) => {
      if (typeof document === 'undefined') {
        reject(new Error('Browser document unavailable'));
        return;
      }
      const existing = document.querySelector(`script[${attr}="true"]`);
      if (existing) {
        if (existing.getAttribute('data-loaded') === '1') {
          resolve();
          return;
        }
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('결제 SDK를 불러오지 못했어요.')), {
          once: true,
        });
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.setAttribute(attr, 'true');
      script.onload = () => {
        script.setAttribute('data-loaded', '1');
        resolve();
      };
      script.onerror = () => {
        script.remove();
        reject(new Error('결제 SDK를 불러오지 못했어요.'));
      };
      document.head.appendChild(script);
    });

  const handleRetryLoad = () => {
    if (viewState.retryDisabled || busyAction) return;
    void coordinatorRef.current?.requestRefresh({ force: true });
  };

  const handleTossProCheckout = async () => {
    if (busyAction || viewState.purchaseActionsDisabled) return;
    setBusyAction('checkout');
    coordinatorRef.current?.setBusy(true);
    setStatusMessage('');
    const planKey = billingCycle === 'yearly' ? 'pro_yearly' : 'pro_monthly';
    trackProductEvent('pro_checkout_started', { planKey, provider: 'toss_portone' });

    try {
      const checkoutRes = await apiFetch<{
        ok?: boolean;
        checkout?: {
          orderId: string;
          mode: string;
          amountKrw: number;
          orderName?: string;
          tossClientKey?: string | null;
          portoneStoreId?: string | null;
        };
      }>('/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ planKey, provider: 'toss_portone' }),
      });

      const checkout = checkoutRes?.checkout;
      const orderId = checkout?.orderId;
      if (!orderId) {
        throw new Error(tx(lang, '결제 주문을 만들지 못했어요.', 'Could not start checkout.'));
      }

      const resolvedTossKey = checkout?.tossClientKey || billingStatus?.providerConfig?.tossClientKey;
      const resolvedPortoneStoreId =
        checkout?.portoneStoreId || billingStatus?.providerConfig?.portoneStoreId;
      const orderName =
        checkout?.orderName ||
        (billingCycle === 'yearly' ? 'iNVTRY Pro 연간 멤버십' : 'iNVTRY Pro 월간 멤버십');
      const amountKrw = Number(checkout?.amountKrw || (billingCycle === 'yearly' ? 59000 : 6900));

      // Live Toss Payments v2 browser payment window when live PG keys are configured
      if (checkout?.mode === 'live' && resolvedTossKey && typeof window !== 'undefined') {
        await loadExternalScriptOnce('https://js.tosspayments.com/v2/standard', 'data-toss-sdk');
        // oxlint-disable-next-line typescript/no-explicit-any
        const TossPaymentsCtor = (window as any).TossPayments;
        if (typeof TossPaymentsCtor === 'function') {
          const tossPayments = TossPaymentsCtor(resolvedTossKey);
          const payment = tossPayments.payment({
            customerKey: `invtry_user_${user?.id || 'member'}`,
          });
          await payment.requestPayment({
            method: 'CARD',
            amount: { currency: 'KRW', value: amountKrw },
            orderId,
            orderName,
            successUrl: `${window.location.origin}/app?billing=success`,
            failUrl: `${window.location.origin}/app?billing=fail`,
            customerEmail: user?.email || undefined,
            customerName: user?.displayName || undefined,
          });
          return;
        }
      }

      // Live PortOne v2 browser SDK flow when PortOne store ID is configured
      let livePaymentKey = `toss_${orderId}`;
      if (checkout?.mode === 'live' && resolvedPortoneStoreId && typeof window !== 'undefined') {
        await loadExternalScriptOnce('https://cdn.portone.io/v2/browser-sdk.js', 'data-portone-sdk');
        // oxlint-disable-next-line typescript/no-explicit-any
        const PortOne = (window as any).PortOne;
        if (PortOne && typeof PortOne.requestPayment === 'function') {
          const payRes = await PortOne.requestPayment({
            storeId: resolvedPortoneStoreId,
            paymentId: orderId,
            orderName,
            totalAmount: amountKrw,
            currency: 'CURRENCY_KRW',
            payMethod: 'CARD',
            customer: {
              fullName: user?.displayName || undefined,
              email: user?.email || undefined,
            },
          });
          if (payRes?.code) {
            throw new Error(
              payRes?.message || tx(lang, '결제가 취소되었어요.', 'Checkout was cancelled.')
            );
          }
          livePaymentKey = String(payRes?.paymentId || orderId);
        }
      }

      const confirmRes = await apiFetch<{
        ok?: boolean;
        sandbox?: boolean;
        // oxlint-disable-next-line typescript/no-explicit-any
        user?: Record<string, any>;
      }>('/billing/confirm', {
        method: 'POST',
        body: JSON.stringify({
          orderId,
          paymentKey: livePaymentKey,
          provider: 'toss_portone',
        }),
      });

      if (confirmRes?.user) {
        onUserUpdated?.(confirmRes.user);
      }
      setBillingStatus(null);
      setBillingStatusFailed(false);
      await coordinatorRef.current?.requestRefresh({ force: true, allowWhileBusy: true });
      triggerHaptic('medium');
      const msg = confirmRes?.sandbox
        ? tx(
            lang,
            'iNVTRY Pro 테스트 결제가 완료되어 최근 30일 60회 피팅 한도가 열렸어요.',
            'iNVTRY Pro sandbox checkout complete. 60 try-on credits per 30 days unlocked.'
          )
        : tx(
            lang,
            'iNVTRY Pro 구독이 시작되었어요.',
            'Welcome to iNVTRY Pro. All Pro limits are active.'
          );
      setStatusMessage(msg);
      showToast?.(msg);
    } catch (err) {
      const msg =
        localizeApiMessage((err as Error)?.message, lang) ||
        tx(lang, '결제 진행 중 문제가 생겼어요.', 'Could not complete checkout.');
      setStatusMessage(msg);
      showToast?.(msg);
    } finally {
      setBusyAction(null);
      coordinatorRef.current?.setBusy(false);
    }
  };

  const handleCbtFreeUpgrade = async () => {
    if (busyAction || viewState.purchaseActionsDisabled) return;
    setBusyAction('cbt');
    coordinatorRef.current?.setBusy(true);
    setStatusMessage('');
    try {
      // oxlint-disable-next-line typescript/no-explicit-any
      const res = await apiFetch<{ ok?: boolean; user?: Record<string, any> }>(
        '/auth/cbt-upgrade-premium',
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
      if (res?.user) {
        onUserUpdated?.(res.user);
      }
      setBillingStatus(null);
      setBillingStatusFailed(false);
      await coordinatorRef.current?.requestRefresh({ force: true, allowWhileBusy: true });
      triggerHaptic('medium');
      const msg = tx(
        lang,
        'CBT 기간 무료 Pro 혜택이 적용되었어요.',
        'Free CBT Pro access is now active on your account.'
      );
      setStatusMessage(msg);
      showToast?.(msg);
    } catch (err) {
      const msg =
        localizeApiMessage((err as Error)?.message, lang) ||
        tx(lang, '업그레이드에 실패했어요.', 'Upgrade failed.');
      setStatusMessage(msg);
    } finally {
      setBusyAction(null);
      coordinatorRef.current?.setBusy(false);
    }
  };

  const handleCancelPlan = async () => {
    if (busyAction || cancelAtPeriodEnd || viewState.cancelActionDisabled) return;
    setBusyAction('cancel');
    coordinatorRef.current?.setBusy(true);
    setStatusMessage('');
    try {
      // oxlint-disable-next-line typescript/no-explicit-any
      const res = await apiFetch<{
        ok?: boolean;
        user?: Record<string, any>;
        subscription?: { cancelAtPeriodEnd?: boolean; expiresAt?: string | null };
      }>('/billing/cancel', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res?.user) onUserUpdated?.(res.user);
      setBillingStatus(null);
      setBillingStatusFailed(false);
      setCancelSucceededPendingRefresh(true);
      await coordinatorRef.current?.requestRefresh({ force: true, allowWhileBusy: true });
      triggerHaptic('selection');
      const graceEnd = formatKstDateTime(res?.subscription?.expiresAt);
      const msg = res?.subscription?.cancelAtPeriodEnd
        ? tx(
            lang,
            graceEnd
              ? `구독 해지가 예약되었어요. ${graceEnd}까지 Pro 혜택을 계속 이용할 수 있어요.`
              : '구독 해지가 예약되었어요. 이번 이용 기간 종료일까지 Pro 혜택을 계속 이용할 수 있어요.',
            graceEnd
              ? `Cancellation scheduled. Your Pro access continues through ${graceEnd}.`
              : 'Cancellation scheduled. Your Pro access continues through the end of this billing period.'
          )
        : tx(lang, 'Pro 구독 해지가 완료되었어요.', 'Your Pro plan has been canceled.');
      setStatusMessage(msg);
      showToast?.(msg);
    } catch (err) {
      setStatusMessage(localizeApiMessage((err as Error)?.message, lang) || '');
    } finally {
      setBusyAction(null);
      coordinatorRef.current?.setBusy(false);
    }
  };

  if (!open) return null;

  const vtonQuota = quota?.vton || {
    used: 0,
    limit: isPro ? 60 : 3,
    remaining: isPro ? 60 : 3,
    period: isPro ? 'monthly' : 'daily',
  };
  const visionQuota = quota?.vision || {
    used: 0,
    limit: isPro ? 300 : 15,
    remaining: isPro ? 300 : 15,
    period: isPro ? 'monthly' : 'daily',
  };

  const vtonPct = viewState.showEmptyQuotaBars
    ? 0
    : vtonQuota.limit > 0
      ? Math.min(100, Math.round((vtonQuota.remaining / vtonQuota.limit) * 100))
      : 0;
  const visionPct = viewState.showEmptyQuotaBars
    ? 0
    : visionQuota.limit > 0
      ? Math.min(100, Math.round((visionQuota.remaining / visionQuota.limit) * 100))
      : 0;
  const vtonResetLabel =
    !loading && viewState.showQuotaNumbers && vtonQuota.used > 0
      ? formatKstClock(vtonQuota.resetAtIso, lang)
      : '';
  const visionResetLabel =
    !loading && viewState.showQuotaNumbers && visionQuota.used > 0
      ? formatKstClock(visionQuota.resetAtIso, lang)
      : '';
  const cancelGraceEnd = formatKstDateTime(billingStatus?.subscription?.expiresAt);

  const modalNode = (
    <div
      className="pro-sub-backdrop"
      data-theme={theme}
      data-pro-subscription-modal="true"
      onClick={() => {
        if (!busyAction) onClose();
      }}
    >
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="pro-sub-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pro-sub-handle" aria-hidden="true" />

        <header className="pro-sub-header">
          <div>
            <span className="pro-sub-eyebrow">iNVTRY ATELIER</span>
            <div className="pro-sub-title-row">
              <h2 id={titleId} className="pro-sub-title">
                {tx(lang, '멤버십 및 AI 사용량', 'Membership & AI Usage')}
              </h2>
              <span className="pro-sub-beta-pill">CBT BETA</span>
            </div>
          </div>
          <button
            type="button"
            className="pro-sub-close-btn"
            aria-label={tx(lang, '닫기', 'Close')}
            disabled={Boolean(busyAction)}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        {/* AI Usage Meter Card (Stitch UI-5 A) */}
        <div className="pro-usage-card" data-pro-usage-meter="true">
          <div className="pro-usage-top">
            <span className="pro-usage-heading">
              {viewState.hideQuotaMeters
                ? tx(lang, '남은 AI 횟수', 'AI credits left')
                : vtonQuota.period === 'monthly'
                  ? tx(lang, '최근 30일 남은 AI 횟수', 'AI credits left (last 30 days)')
                  : tx(lang, '최근 24시간 남은 AI 횟수', 'AI credits left (last 24 hours)')}
            </span>
            <span className="pro-usage-status-pill">
              {viewState.showBillingError
                ? tx(lang, '불러오지 못했습니다', 'Could not load')
                : isPro
                  ? user?.subscriptionSource === 'cbt_free'
                    ? tx(lang, 'CBT 무료 체험 중', 'CBT Pro Active')
                    : tx(lang, 'iNVTRY Pro 이용 중', 'iNVTRY Pro Active')
                  : tx(lang, 'Free 플랜', 'Free Plan')}
            </span>
          </div>

          {viewState.hideQuotaMeters ? (
            <div className="pro-load-error-row" role="alert" data-pro-quota-error="true">
              <span>{tx(lang, '불러오지 못했습니다', 'Could not load')}</span>
              <button
                type="button"
                className="pro-cta-secondary pro-retry-btn"
                data-pro-quota-retry-btn="true"
                disabled={viewState.retryDisabled || Boolean(busyAction)}
                onClick={handleRetryLoad}
              >
                {tx(lang, '다시 시도', 'Retry')}
              </button>
            </div>
          ) : (
            <>
              <div className="pro-meter-block">
                <div className="pro-meter-row">
                  <span>{tx(lang, '가상 피팅', 'AI Try-On')}</span>
                  <span className="pro-meter-num" data-pro-vton-remaining="true">
                    {viewState.showQuotaPlaceholder
                      ? '…'
                      : tx(
                          lang,
                          `${vtonQuota.remaining} / ${vtonQuota.limit}회 남음`,
                          `${vtonQuota.remaining} / ${vtonQuota.limit} left`
                        )}
                  </span>
                </div>
                <div className="pro-meter-track">
                  <div className="pro-meter-fill" style={{ width: `${vtonPct}%` }} />
                </div>
                {vtonResetLabel ? (
                  <div
                    data-pro-vton-reset="true"
                    style={{ fontSize: 11, opacity: 0.68, marginTop: 4 }}
                  >
                    {tx(lang, `다음 회복 예정: ${vtonResetLabel}`, `Next reset: ${vtonResetLabel}`)}
                  </div>
                ) : null}
              </div>

              <div className="pro-meter-block">
                <div className="pro-meter-row">
                  <span>
                    {isPro
                      ? tx(lang, '옷 사진 자동 분석', 'Auto Garment Scan')
                      : tx(lang, '옷 사진 분석 · 최근 24시간', 'Garment scans · Last 24 hours')}
                  </span>
                  <span className="pro-meter-num" data-pro-vision-remaining="true">
                    {viewState.showQuotaPlaceholder
                      ? '…'
                      : tx(
                          lang,
                          `${visionQuota.remaining} / ${visionQuota.limit}회 남음`,
                          `${visionQuota.remaining} / ${visionQuota.limit} left`
                        )}
                  </span>
                </div>
                <div className="pro-meter-track">
                  <div className="pro-meter-fill" style={{ width: `${visionPct}%` }} />
                </div>
                {visionResetLabel ? (
                  <div
                    data-pro-vision-reset="true"
                    style={{ fontSize: 11, opacity: 0.68, marginTop: 4 }}
                  >
                    {tx(lang, `다음 회복 예정: ${visionResetLabel}`, `Next reset: ${visionResetLabel}`)}
                  </div>
                ) : null}
              </div>

              {viewState.showQuotaRefreshWarning ? (
                <div className="pro-load-error-row" role="status" data-pro-quota-stale="true">
                  <span>{tx(lang, '새로 읽지 못했습니다.', 'Could not refresh.')}</span>
                  <button
                    type="button"
                    className="pro-cta-secondary pro-retry-btn"
                    data-pro-quota-retry-btn="true"
                    disabled={viewState.retryDisabled || Boolean(busyAction)}
                    onClick={handleRetryLoad}
                  >
                    {tx(lang, '다시 시도', 'Retry')}
                  </button>
                </div>
              ) : null}
            </>
          )}

          <div className="pro-usage-refund-note">
            <Info size={14} aria-hidden="true" />
            <span>
              {tx(
                lang,
                'AI 피팅 생성에 실패하거나 이미지가 나오지 않으면 24시간 동안 최대 3회까지 횟수를 자동 환불해요. 호출 전에 거절된 요청은 이 한도에 포함되지 않고 환불돼요.',
                'Failed or empty AI try-ons are automatically refunded up to 3 times per 24 hours. Requests refused before processing are refunded without counting toward this limit.'
              )}
            </span>
          </div>
        </div>

        {/* Plan Comparison (Stitch UI-5 A 2-Column) */}
        <div className="pro-compare-head">
          <h3 className="pro-compare-title">{tx(lang, '플랜 비교', 'Compare Plans')}</h3>
          <div className="pro-cycle-toggle" role="tablist" aria-label="Billing Cycle">
            <button
              type="button"
              role="tab"
              aria-selected={billingCycle === 'monthly'}
              data-pro-cycle="monthly"
              className={`pro-cycle-btn ${billingCycle === 'monthly' ? 'is-active' : ''}`}
              onClick={() => setBillingCycle('monthly')}
            >
              {tx(lang, '월간', 'Monthly')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={billingCycle === 'yearly'}
              data-pro-cycle="yearly"
              className={`pro-cycle-btn ${billingCycle === 'yearly' ? 'is-active' : ''}`}
              onClick={() => setBillingCycle('yearly')}
            >
              {tx(lang, '연간 -29%', 'Yearly -29%')}
            </button>
          </div>
        </div>

        <div className="pro-plan-grid">
          <article className="pro-plan-card" data-pro-plan-card="free">
            <div className="pro-plan-top">
              <span className="pro-plan-name">Free</span>
            </div>
            <div className="pro-plan-price">{tx(lang, '무료', 'Free')}</div>
            <ul className="pro-plan-list">
              <li>
                <Check size={14} aria-hidden="true" />
                <span>{tx(lang, '360° 8각도 피팅 최근 24시간 3회', '3 360° try-ons / 24h')}</span>
              </li>
              <li>
                <Check size={14} aria-hidden="true" />
                <span>
                  {tx(
                    lang,
                    freePlan?.visionLimitLabelKo ?? '옷 사진 자동 분석',
                    freePlan?.visionLimitLabelEn ?? 'Automatic garment scans'
                  )}
                </span>
              </li>
              <li>
                <Check size={14} aria-hidden="true" />
                <span>{tx(lang, '옷장 · 캘린더 무제한', 'Unlimited closet & calendar')}</span>
              </li>
            </ul>
            <div className="pro-plan-badge-foot">
              {!isPro ? tx(lang, '현재 이용 중', 'Current Plan') : tx(lang, '기본 플랜', 'Basic Tier')}
            </div>
          </article>

          <article className="pro-plan-card is-pro" data-pro-plan-card="pro">
            <div className="pro-plan-top">
              <span className="pro-plan-name">iNVTRY Pro</span>
              <span className="pro-plan-rec-pill">{tx(lang, '추천', 'Best')}</span>
            </div>
            <div className="pro-plan-price">
              {billingCycle === 'yearly'
                ? tx(lang, '연 59,000원 (월 4,917원)', '₩59,000 / yr')
                : tx(lang, '월 6,900원', '₩6,900 / mo')}
            </div>
            <ul className="pro-plan-list">
              <li>
                <Check size={14} aria-hidden="true" />
                <span>{tx(lang, '360° 8각도 피팅 최근 30일 60회', '60 360° try-ons / 30 days')}</span>
              </li>
              <li>
                <Check size={14} aria-hidden="true" />
                <span>{tx(lang, '의류 자동 분석 최근 30일 300회', '300 auto scans / 30 days')}</span>
              </li>
              <li>
                <Check size={14} aria-hidden="true" />
                <span>{tx(lang, '결품 추천 · 상세 통계', 'Gap picks & full stats')}</span>
              </li>
            </ul>
            <div className="pro-plan-badge-foot">
              {isPro
                ? tx(lang, '활성화됨', 'Active')
                : tx(lang, '부가세(VAT) 포함', 'VAT included')}
            </div>
          </article>
        </div>

        {/* Pro Atelier Exclusive Benefits (Humanized Copy — Zero Forbidden Jargon) */}
        <div className="pro-benefits-card">
          <div className="pro-benefits-heading">
            <Sparkles size={15} aria-hidden="true" />
            <span>{tx(lang, 'Pro 전용 혜택', 'Pro Benefits')}</span>
          </div>
          <div className="pro-benefit-row">
            <span className="pro-benefit-icon" aria-hidden="true">
              <ShieldCheck size={15} />
            </span>
            <div>
              <div className="pro-benefit-title">
                {tx(lang, '기기 안 얼굴 사진 보호', 'On-Device Face Privacy')}
              </div>
              <div className="pro-benefit-sub">
                {tx(
                  lang,
                  '피부톤은 기기 안에서 분석하고, 체형 추정과 실사 피팅 사진은 동의한 경우에만 일시 전송되며 서버에 저장하지 않아요.',
                  'Skin tone runs on your device; body-estimate and try-on photos are sent only with your consent and are not stored on our servers.'
                )}
              </div>
            </div>
          </div>
          <div className="pro-benefit-row">
            <span className="pro-benefit-icon" aria-hidden="true">
              <Wand2 size={15} />
            </span>
            <div>
              <div className="pro-benefit-title">
                {tx(lang, '옷 사진 원탭 자동 배경 정리', 'One-Tap Clean Photo Prep')}
              </div>
              <div className="pro-benefit-sub">
                {tx(
                  lang,
                  '바닥 컷과 옷걸이 사진도 깔끔한 옷장 이미지로 바로 정리해요.',
                  'Turns floor or hanger shots into crisp studio wardrobe cards.'
                )}
              </div>
            </div>
          </div>
          <div className="pro-benefit-row">
            <span className="pro-benefit-icon" aria-hidden="true">
              <Zap size={15} />
            </span>
            <div>
              <div className="pro-benefit-title">
                {tx(lang, '백그라운드 AI 피팅 대기열', 'Background AI Try-On Queue')}
              </div>
              <div className="pro-benefit-sub">
                {tx(
                  lang,
                  '다른 화면을 보다가 돌아와도 완성된 피팅 결과를 바로 확인할 수 있어요.',
                  'Keep browsing while your try-on finishes in the background.'
                )}
              </div>
            </div>
          </div>
          <div className="pro-benefit-row" data-pro-benefit-weather-glass="true">
            <span className="pro-benefit-icon" aria-hidden="true">
              <Sparkles size={15} />
            </span>
            <div>
              <div className="pro-benefit-title">
                {tx(lang, '클린 글래스 모드', 'Clean Glass Mode')}
              </div>
              <div className="pro-benefit-sub">
                {tx(
                  lang,
                  '비, 황사 같은 실시간 날씨 글래스 효과를 원할 때 끄고 깔끔한 유리 화면으로 바꿀 수 있어요.',
                  'Turn off live rain and dust glass effects anytime for a clean glass look.'
                )}
              </div>
            </div>
          </div>
        </div>

        {viewState.showBillingError || viewState.showBillingRefreshWarning ? (
          <div
            className="pro-status-msg pro-load-error-row"
            role={viewState.showBillingError ? 'alert' : 'status'}
            data-pro-billing-error={viewState.showBillingError ? 'true' : undefined}
            data-pro-billing-stale={viewState.showBillingRefreshWarning ? 'true' : undefined}
          >
            <span>
              {viewState.showBillingError
                ? tx(lang, '결제 상태를 불러오지 못했습니다.', 'Could not load billing status.')
                : tx(lang, '결제 상태를 새로 읽지 못했습니다.', 'Could not refresh billing status.')}
            </span>
            <button
              type="button"
              className="pro-cta-secondary pro-retry-btn"
              data-pro-billing-retry-btn="true"
              disabled={viewState.retryDisabled || Boolean(busyAction)}
              onClick={handleRetryLoad}
            >
              {tx(lang, '다시 시도', 'Retry')}
            </button>
          </div>
        ) : null}

        {statusMessage ? (
          <div className="pro-status-msg" role="status" data-pro-status-message="true">
            {statusMessage}
          </div>
        ) : null}

        {/* Checkout & CBT Upgrade CTAs (Native Store IAP Guideline 3.1.1 Guard) */}
        <div className="pro-cta-stack">
          {!isPro ? (
            <>
              {isNativeShell ? (
                <div
                  className="pro-status-msg"
                  data-pro-native-iap-guard="true"
                  role="note"
                  style={{ textAlign: 'left', lineHeight: 1.55, wordBreak: 'keep-all' }}
                >
                  <strong style={{ display: 'block', marginBottom: 4 }}>
                    {tx(lang, '앱 스토어 구독 결제 준비 중', 'In-App Subscription Coming Soon')}
                  </strong>
                  <span>
                    {tx(
                      lang,
                      '현재 CBT 기간에는 아래 무료 체험으로 모든 Pro 기능을 바로 열 수 있어요. 정식 스토어 인앱 결제 연동 전까지 외부 결제 링크는 앱 안에서 표시하지 않아요.',
                      'Unlock every Pro feature free during CBT below. External web checkout links remain hidden inside the native app to comply with App Store and Play Store policies.'
                    )}
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  className="pro-cta-primary"
                  data-pro-checkout-btn="true"
                  disabled={Boolean(busyAction) || viewState.purchaseActionsDisabled}
                  onClick={() => void handleTossProCheckout()}
                >
                  {busyAction === 'checkout' ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : null}
                  <span>
                    {billingCycle === 'yearly'
                      ? tx(lang, 'iNVTRY Pro 연간 시작하기 (59,000원)', 'Start Pro Yearly (₩59,000)')
                      : tx(lang, 'iNVTRY Pro 시작하기 (월 6,900원)', 'Start iNVTRY Pro (₩6,900/mo)')}
                  </span>
                </button>
              )}
              {cbtFreeAvailable ? (
                <button
                  type="button"
                  className={isNativeShell ? 'pro-cta-primary' : 'pro-cta-secondary'}
                  data-pro-cbt-free-btn="true"
                  disabled={Boolean(busyAction) || viewState.purchaseActionsDisabled}
                  onClick={() => void handleCbtFreeUpgrade()}
                >
                  {busyAction === 'cbt' ? <Loader2 size={14} className="animate-spin" /> : null}
                  <span>
                    {tx(lang, 'CBT 테스터 무료 체험으로 먼저 열기', 'Unlock Free CBT Trial First')}
                  </span>
                </button>
              ) : null}
            </>
          ) : (
            <button
              type="button"
              className="pro-cta-secondary"
              data-pro-cancel-btn="true"
              disabled={Boolean(busyAction) || cancelAtPeriodEnd || viewState.cancelActionDisabled}
              onClick={() => void handleCancelPlan()}
            >
              {busyAction === 'cancel' ? <Loader2 size={14} className="animate-spin" /> : null}
              <span>
                {cancelAtPeriodEnd
                  ? tx(
                      lang,
                      cancelGraceEnd
                        ? `해지 예약됨 (${cancelGraceEnd}까지 이용 가능)`
                        : '구독 해지 예약됨',
                      cancelGraceEnd
                        ? `Cancellation Scheduled (Active through ${cancelGraceEnd})`
                        : 'Cancellation Scheduled'
                    )
                  : tx(lang, '구독 해지하기', 'Cancel Subscription')}
              </span>
            </button>
          )}

          {!isNativeShell ? (
            <>
              <div className="pro-cta-footnote">
                <Lock size={12} aria-hidden="true" />
                <span>
                  {tx(
                    lang,
                    '토스페이먼츠 안전 결제 · 포트원 지원 · 자동 갱신 없음',
                    'Secured by Toss Payments / PortOne · No automatic renewal'
                  )}
                </span>
              </div>
              <p
                className="pro-cta-footnote"
                data-pro-legal-disclosure="true"
                style={{
                  margin: '6px 0 0 0',
                  fontSize: 11,
                  lineHeight: 1.5,
                  opacity: 0.72,
                  textAlign: 'center',
                  wordBreak: 'keep-all',
                }}
              >
                {tx(
                  lang,
                  '선택한 기간(월간 30일, 연간 365일)만큼 한 번 결제돼요. 자동 갱신되지 않고, 기간이 끝나면 플랜이 종료돼요. 환불은 관련 법령에 따라 raymond@ainvtry.com으로 메일을 보내 요청하실 수 있어요.',
                  'You pay once for one period (30 days monthly or 365 days yearly). It does not renew automatically, and the plan ends when the period ends. To request a refund under applicable law, email raymond@ainvtry.com.'
                )}
              </p>
            </>
          ) : null}
        </div>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
