import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useModalA11y } from '../../hooks/useModalA11y.ts';
import { Camera, Check, CreditCard, Lock, ShieldCheck, X } from 'lucide-react';
import {
  createAuthenticityCheckout,
  fetchAuthenticityPartners,
  fetchAuthenticitySubmissions,
  requestCheckRefund,
  type MemberCheckOrder,
  resolveAngleGroupKey,
  submitAuthenticityOrder,
  type AuthenticityAngleSpec,
  type AuthenticityPartnersResponse,
  type AuthenticitySubmissionRecord,
} from '../../services/authenticityGuardService.ts';
import { checkWaitMessage, formatCheckPrice, paymentMessage, resolveCheckPayment } from './authenticityAction.ts';
import { localizeApiMessage, tx } from '../../utils/i18n.ts';
import { isNativeCapacitorApp, triggerHaptic } from '../../utils/nativeBridge.ts';
import LivePossessionCamera, { type LivePossessionCaptureResult } from '../camera/LivePossessionCamera.tsx';
import '../../styles/authenticityGuard.css';

interface GarmentTarget {
  id: number | string;
  name?: string;
  brand?: string;
  category?: string;
  subcategory?: string;
}

export interface AuthenticityGuardModalProps {
  open: boolean;
  garment: GarmentTarget;
  lang?: 'ko' | 'en';
  onClose: () => void;
  onSubmitted?: (submission: AuthenticitySubmissionRecord) => void;
}

interface CapturedSlotState {
  angleKey: string;
  imageDataUrl: string;
  possessionProofToken: string;
}

function loadPaymentScriptOnce(src: string, attr: string): Promise<void> {
  return new Promise((resolve, reject) => {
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
}

export default function AuthenticityGuardModal({
  open,
  garment,
  lang = 'ko',
  onClose,
  onSubmitted,
}: AuthenticityGuardModalProps) {
  const [catalog, setCatalog] = useState<AuthenticityPartnersResponse | null>(null);
  const [order, setOrder] = useState<MemberCheckOrder | null>(null);
  const [activeCheck, setActiveCheck] = useState<AuthenticitySubmissionRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedPartnerId, setSelectedPartnerId] = useState('legitgrails');
  const [turnaroundTier, setTurnaroundTier] = useState<'standard' | 'express'>('standard');
  const [useProCredit, setUseProCredit] = useState(true);
  const [capturedByAngle, setCapturedByAngle] = useState<Record<string, CapturedSlotState>>({});
  const [activeCameraAngle, setActiveCameraAngle] = useState<AuthenticityAngleSpec | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isNativeShell, setIsNativeShell] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const readOrder = useCallback(async () => {
    const state = await fetchAuthenticitySubmissions(garment.id);
    if (!state.ok || !Array.isArray(state.submissions) || state.order === undefined) {
      throw new Error(tx(lang, '결제 상태를 확인할 수 없어요.', 'Could not check payment status.'));
    }
    setOrder(state.order);
    setActiveCheck(state.submissions.find(s =>
      ['submitted', 'in_review', 'additional_photos_needed'].includes(s.status)) || null);
    if (state.order?.status === 'paid' && !state.order.unusable) {
      setSelectedPartnerId(state.order.partnerId);
      setTurnaroundTier(state.order.turnaroundTier);
    }
    return state;
  }, [garment.id, lang]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [data] = await Promise.all([fetchAuthenticityPartners(), readOrder()]);
      setCatalog(data);
      setUseProCredit(Boolean(data?.credits?.remaining > 0));
    } catch {
      setCatalog(null);
      setErrorMsg(tx(lang, '감정과 결제 상태를 확인할 수 없어요.', 'Could not check the request and payment status.'));
    } finally {
      setLoading(false);
    }
  }, [lang, readOrder]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void loadCatalog();
    void isNativeCapacitorApp()
      .then((native) => {
        if (active) setIsNativeShell(native);
      })
      .catch(() => {
        if (active) setIsNativeShell(false);
      });
    return () => {
      active = false;
    };
  }, [open, loadCatalog]);

  const dialogRef = useRef<HTMLDivElement>(null);
  // While the camera is open it owns the screen, so the guard sheet neither closes nor traps focus.
  useModalA11y({ open, containerRef: dialogRef, onClose, paused: Boolean(activeCameraAngle) });

  const angleGroup = useMemo(
    () => resolveAngleGroupKey(garment?.category, garment?.subcategory),
    [garment?.category, garment?.subcategory]
  );

  const requiredAngles = useMemo<AuthenticityAngleSpec[]>(() => {
    if (!catalog) return [];
    return catalog.requiredAnglesByGroup[angleGroup] || catalog.requiredAnglesByGroup.apparel || [];
  }, [catalog, angleGroup]);

  const selectedPartner = useMemo(
    () => catalog?.partners.find((p) => p.id === selectedPartnerId) || null,
    [catalog, selectedPartnerId]
  );

  if (!open) return null;

  const capturedCount = requiredAngles.filter((a) => Boolean(capturedByAngle[a.key])).length;
  const allAnglesCaptured = requiredAngles.length > 0 && capturedCount === requiredAngles.length;
  const paid = order?.status === 'paid';
  const unusablePaid = paid && Boolean(order?.unusable);
  const confirming = order?.status === 'confirming' || order?.status === 'pending';
  const canApplyProCredit =
    !paid &&
    turnaroundTier === 'standard' &&
    Boolean(selectedPartner?.supportsProMonthlyCredit) &&
    Number(catalog?.credits?.remaining || 0) > 0;

  const basePriceKrw = selectedPartner
    ? turnaroundTier === 'express'
      ? selectedPartner.expressPriceKrw
      : selectedPartner.standardPriceKrw
    : NaN;
  const expressDiscountRate = catalog?.perks?.masterAppraiser ? catalog.perks.expressDiscountRate : 0;
  const computedPriceKrw =
    canApplyProCredit && useProCredit
      ? 0
      : turnaroundTier === 'express' && expressDiscountRate > 0
        ? Math.round(basePriceKrw * (1 - expressDiscountRate))
        : basePriceKrw;
  const requiresPaidLiveCheckout =
    !paid && Boolean(selectedPartner && selectedPartner.mode === 'live') && computedPriceKrw > 0;

  const handleCaptureComplete = (capture: LivePossessionCaptureResult) => {
    if (!activeCameraAngle) return;
    triggerHaptic('medium');
    setCapturedByAngle((prev) => ({
      ...prev,
      [activeCameraAngle.key]: {
        angleKey: activeCameraAngle.key,
        imageDataUrl: capture.frameADataUrl,
        possessionProofToken: capture.captureProofToken,
      },
    }));
    setActiveCameraAngle(null);
  };

  const handleRefund = async () => {
    if (submitting || order?.status !== 'paid') return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await requestCheckRefund(order.orderId);
      if (result.ok && result.paymentStatus === 'refund_pending') {
        setOrder({ ...order, status: result.paymentStatus });
        setCapturedByAngle({});
      } else {
        await loadCatalog();
      }
    } catch {
      await loadCatalog();
      setErrorMsg(tx(lang, '환불 요청 상태를 확인해 주세요.', 'Please check the status of your refund request.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (!allAnglesCaptured || !selectedPartner || submitting || confirming || activeCheck || unusablePaid) return;
    setSubmitting(true);
    setErrorMsg(null);
    const capturedAngles = requiredAngles.map((a) => capturedByAngle[a.key]);
    const selection = { garmentId: Number(garment.id), partnerId: selectedPartner.id, turnaroundTier, capturedAngles };
    try {
      const payment = await resolveCheckPayment(readOrder, async () => {
        // A stale retry must never become a fresh checkout if another tab used the order.
        if (paid) return { blocked: true };
        if (!requiresPaidLiveCheckout) return {};
        if (isNativeShell) {
          throw new Error(tx(lang, '웹에서 결제하거나 Pro 크레딧을 사용해 주세요.',
            'Pay on the web or use your Pro credit.'));
        }
        const { checkout } = await createAuthenticityCheckout({ ...selection, amountKrw: computedPriceKrw });
        if (!checkout?.orderId) throw new Error(tx(lang, '주문을 확인할 수 없어요.', 'Could not verify the order.'));
        setOrder({
          orderId: checkout.orderId, partnerId: checkout.partnerId, turnaroundTier: checkout.turnaroundTier,
          amountKrw: checkout.amountKrw, status: 'confirming',
        });
        if (checkout.mode === 'sandbox') {
          return { orderId: checkout.orderId, paymentKey: `auth_sbx_${checkout.orderId}` };
        }
        if (checkout.provider !== 'portone' || !checkout.portoneStoreId || checkout.amountKrw !== computedPriceKrw) {
          return { blocked: true };
        }
        await loadPaymentScriptOnce('https://cdn.portone.io/v2/browser-sdk.js', 'data-portone-sdk');
        // oxlint-disable-next-line typescript/no-explicit-any
        const PortOne = (window as any).PortOne;
        if (typeof PortOne?.requestPayment !== 'function') return { blocked: true };
        const response = await PortOne.requestPayment({
          storeId: checkout.portoneStoreId, paymentId: checkout.orderId, orderName: checkout.orderName,
          totalAmount: checkout.amountKrw, currency: 'CURRENCY_KRW', payMethod: 'CARD',
        });
        if (!response || response.code || response.paymentId !== checkout.orderId) return { blocked: true };
        return { orderId: checkout.orderId };
      });
      if (payment.blocked) return;
      const res = await submitAuthenticityOrder({
        ...selection,
        partnerId: payment.partnerId || selection.partnerId,
        turnaroundTier: payment.turnaroundTier || selection.turnaroundTier,
        useProCredit: !payment.orderId && canApplyProCredit && useProCredit,
        paymentOrderId: payment.orderId, paymentKey: payment.paymentKey,
      });
      if (res?.ok === true && res.submission && !(res as { offlineQueued?: boolean }).offlineQueued) {
        triggerHaptic('medium');
        onSubmitted?.(res.submission);
        onClose();
      } else {
        setErrorMsg(tx(lang, '감정 접수를 확인할 수 없어요.', 'Could not confirm submission.'));
        await readOrder();
      }
    } catch (err: unknown) {
      // A lost response can mean payment succeeded, or dispatch already started.
      try {
        const state = await readOrder();
        if (state.order?.status === 'refund_pending' &&
            (order?.orderId !== state.order.orderId || order.status !== 'refund_pending')) {
          setCapturedByAngle({});
          return;
        }
        if (state.order?.status === 'confirming' || state.submissions.some(s => ['submitted', 'in_review', 'additional_photos_needed'].includes(s.status))) return;
        setErrorMsg(localizeApiMessage((err as { message?: string })?.message, lang) ||
          tx(lang, '감정 신청을 확인할 수 없어요.', 'Could not verify the check request.'));
      } catch {
        setCatalog(null);
        setErrorMsg(tx(lang, '결제 상태를 확인할 수 없어요. 다시 결제하지 마세요.',
          'Could not check payment status. Do not pay again.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        ref={dialogRef}
        className="ag-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={tx(lang, '정가품 검사 신청', 'Request Authenticity Guard')}
        data-authenticity-guard-modal="true"
        onClick={(e) => {
          if (e.target === e.currentTarget && !activeCameraAngle) onClose();
        }}
      >
        <div className="ag-sheet">
          <header className="ag-header">
            <h2 className="ag-title">
              <ShieldCheck size={17} aria-hidden="true" />
              <span>{tx(lang, '정가품 검사 신청', 'Authenticity Guard')}</span>
            </h2>
            <button
              type="button"
              className="ag-ghost-btn"
              style={{ width: 32, height: 32, padding: 0, borderRadius: 999 }}
              aria-label={tx(lang, '닫기', 'Close')}
              onClick={onClose}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </header>

          <div className="ag-body">
            <div className="ag-security-strip" data-auth-live-policy-notice="true">
              <Lock size={14} aria-hidden="true" />
              <span>
                {tx(
                  lang,
                  '라이브 카메라 전용 · 갤러리 사진 및 기존 등록 이미지는 사용할 수 없습니다.',
                  'Live camera only · Gallery uploads and previously stored photos are blocked.'
                )}
              </span>
            </div>

            {!loading && order && (
              <div className="ag-cert-card" role="status">
                <p className="ag-desc">{paymentMessage(order.status, lang, false, order.unusable)}</p>
                <span className="ag-cert-mono">{order.orderId} · {formatCheckPrice(order.amountKrw)}</span>
                {paid && (
                  <>
                    {!unusablePaid && (
                      <span>
                        {(lang === 'en' ? selectedPartner?.nameEn : selectedPartner?.nameKo) || '–'} · {' '}
                        {order.turnaroundTier === 'express' ? tx(lang, '긴급', 'Express') : tx(lang, '일반', 'Standard')}
                      </span>
                    )}
                    <button type="button" className="ag-ghost-btn" disabled={submitting} onClick={handleRefund}>
                      {tx(lang, '환불 요청', 'Request a refund')}
                    </button>
                  </>
                )}
              </div>
            )}
            {!loading && activeCheck && (
              <button type="button" className="ag-ghost-btn" onClick={() => { onSubmitted?.(activeCheck); onClose(); }}>
                {activeCheck.status === 'additional_photos_needed'
                  ? tx(lang, '사진 추가', 'Add photos')
                  : checkWaitMessage(activeCheck.status, Boolean(activeCheck.needsPerson), lang)}
              </button>
            )}
            {loading ? (
              <p className="ag-desc">{tx(lang, '감정기관 목록을 불러오는 중…', 'Loading partner appraisers…')}</p>
            ) : !catalog || confirming ? (
              <button type="button" className="ag-ghost-btn" disabled={submitting} onClick={loadCatalog}>
                {tx(lang, '상태 새로고침', 'Refresh status')}
              </button>
            ) : !activeCheck && !unusablePaid && (
              <>
                {!paid && <div>
                  <div className="ag-section-label">{tx(lang, '감정기관 선택', 'Select Authentication Partner')}</div>
                  <div className="ag-partner-list">
                    {(catalog?.partners || []).map((partner) => {
                      const isSelected = partner.id === selectedPartnerId;
                      return (
                        <button
                          key={partner.id}
                          type="button"
                          className={`ag-partner-card ${isSelected ? 'is-selected' : ''}`}
                          disabled={submitting || !partner.available}
                          data-auth-partner-option={partner.id}
                          onClick={() => {
                            triggerHaptic('selection');
                            setSelectedPartnerId(partner.id);
                          }}
                        >
                          <div className="ag-row-between">
                            <span className="ag-partner-name">
                              {lang === 'en' ? partner.nameEn : partner.nameKo}
                            </span>
                            <span className={`ag-pill ${isSelected ? 'is-gold' : ''}`}>
                              {partner.available
                                ? lang === 'en'
                                  ? partner.badgeEn
                                  : partner.badgeKo
                                : tx(lang, 'API 연동 대기', 'Coming Soon')}
                            </span>
                          </div>
                          <p className="ag-desc">
                            {partner.available
                              ? lang === 'en'
                                ? partner.summaryEn
                                : partner.summaryKo
                              : lang === 'en'
                                ? partner.comingSoonReasonEn
                                : partner.comingSoonReasonKo}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>}

                {!paid && selectedPartner && (
                  <div>
                    <div className="ag-section-label">{tx(lang, '감정 속도 및 요금', 'Turnaround & Pricing')}</div>
                    <div className="ag-tier-grid">
                      <button
                        type="button"
                        className={`ag-tier-btn ${turnaroundTier === 'standard' ? 'is-selected' : ''}`}
                        disabled={submitting}
                        data-auth-tier-option="standard"
                        onClick={() => {
                          triggerHaptic('selection');
                          setTurnaroundTier('standard');
                        }}
                      >
                        <span className="ag-cert-key">
                          Standard · {selectedPartner.standardTurnaroundHours}h
                        </span>
                        <span className="ag-tier-price tabular-nums">
                          {Number(catalog?.credits?.remaining || 0) > 0
                            ? tx(lang, '₩0 · Pro 월 1회 크레딧', '₩0 · Pro Credit')
                            : formatCheckPrice(selectedPartner.standardPriceKrw)}
                        </span>
                      </button>

                      <button
                        type="button"
                        className={`ag-tier-btn ${turnaroundTier === 'express' ? 'is-selected' : ''}`}
                        disabled={submitting}
                        data-auth-tier-option="express"
                        onClick={() => {
                          triggerHaptic('selection');
                          setTurnaroundTier('express');
                        }}
                      >
                        <span className="ag-cert-key">
                          Express · {selectedPartner.expressTurnaroundHours}h
                          {expressDiscountRate > 0 ? ' (-20%)' : ''}
                        </span>
                        <span className="ag-tier-price tabular-nums">
                          {formatCheckPrice(Math.round(selectedPartner.expressPriceKrw * (1 - expressDiscountRate)))}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <div className="ag-row-between" style={{ marginBottom: 6 }}>
                    <span className="ag-section-label" style={{ marginBottom: 0 }}>
                      {tx(lang, '필수 라이브 촬영 4컷', 'Required Live Camera Angles')}
                    </span>
                    <span className="ag-pill is-gold tabular-nums">
                      {capturedCount} / {requiredAngles.length}
                    </span>
                  </div>
                  <div className="ag-angle-grid" data-auth-angle-grid="true">
                    {requiredAngles.map((angle) => {
                      const captured = capturedByAngle[angle.key];
                      return (
                        <button
                          key={angle.key}
                          type="button"
                          className={`ag-angle-card ${captured ? 'is-captured' : ''}`}
                          data-auth-angle-slot={angle.key}
                          onClick={() => {
                            triggerHaptic('selection');
                            setActiveCameraAngle(angle);
                          }}
                        >
                          {captured ? (
                            <img
                              src={captured.imageDataUrl}
                              alt={lang === 'en' ? angle.labelEn : angle.labelKo}
                              className="ag-angle-thumb"
                            />
                          ) : (
                            <Camera size={18} aria-hidden="true" />
                          )}
                          <span className="ag-angle-label">
                            {captured && <Check size={12} style={{ marginRight: 3, verticalAlign: '-1px' }} />}
                            {lang === 'en' ? angle.labelEn : angle.labelKo}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {requiresPaidLiveCheckout && (
                  <div className="ag-security-strip" data-auth-checkout-note="true">
                    <CreditCard size={14} aria-hidden="true" />
                    <span>
                      {isNativeShell
                        ? tx(
                            lang,
                            '유료 단건 감정 결제는 웹에서 진행하거나 Pro 월간 크레딧을 적용해 주세요.',
                            'Use the web app for single-order checkout or apply your Pro monthly credit.'
                          )
                        : tx(
                            lang,
                            '사진과 금액을 확인한 뒤 결제창이 열려요.',
                            'Checkout opens after we check your photos and the price.'
                          )}
                    </span>
                  </div>
                )}
              </>
            )}

            {errorMsg && (
              <p className="ag-desc" role="alert" style={{ color: '#f87171' }}>
                {errorMsg}
              </p>
            )}
          </div>

          {catalog && !loading && !confirming && !activeCheck && !unusablePaid && <footer className="ag-footer">
            <button
              type="button"
              className="ag-submit-btn tabular-nums"
              disabled={!allAnglesCaptured || submitting || !selectedPartner?.available || !Number.isFinite(computedPriceKrw) ||
                (paid && selectedPartner.mode !== 'live')}
              data-auth-submit-btn="true"
              onClick={() => void handleSubmit()}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span>
                {submitting
                  ? tx(lang, '처리 중…', 'Processing…')
                  : paid ? tx(lang, '결제한 주문으로 감정 신청', 'Submit the paid check')
                  : computedPriceKrw === 0
                    ? tx(lang, '정가품 감정 접수 (₩0 · Pro 크레딧)', 'Submit Check (₩0 · Pro Credit)')
                    : requiresPaidLiveCheckout
                      ? tx(
                          lang,
                          `${formatCheckPrice(computedPriceKrw)} 결제 후 감정 접수`,
                          `Pay ${formatCheckPrice(computedPriceKrw)} & Submit`
                        )
                      : tx(
                          lang,
                          `정가품 감정 접수 (${formatCheckPrice(computedPriceKrw)})`,
                          `Submit Check (${formatCheckPrice(computedPriceKrw)})`
                        )}
              </span>
            </button>
          </footer>}
        </div>
      </div>

      {activeCameraAngle && (
        <LivePossessionCamera
          open={Boolean(activeCameraAngle)}
          purpose="authenticity_check"
          garmentId={Number(garment.id)}
          lang={lang}
          title={lang === 'en' ? activeCameraAngle.labelEn : activeCameraAngle.labelKo}
          onCaptured={handleCaptureComplete}
          onClose={() => setActiveCameraAngle(null)}
        />
      )}
    </>
  );
}
