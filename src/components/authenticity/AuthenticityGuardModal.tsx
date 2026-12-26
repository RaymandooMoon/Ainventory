import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useModalA11y } from '../../hooks/useModalA11y.ts';
import { Camera, Check, CreditCard, Lock, ShieldCheck, X } from 'lucide-react';
import {
  createAuthenticityCheckout,
  fetchAuthenticityPartners,
  resolveAngleGroupKey,
  submitAuthenticityOrder,
  type AuthenticityAngleSpec,
  type AuthenticityPartnersResponse,
  type AuthenticitySubmissionRecord,
} from '../../services/authenticityGuardService.ts';
import { localizeApiMessage, tx } from '../../utils/i18n.ts';
import { emitStatusCapsule, isNativeCapacitorApp, triggerHaptic } from '../../utils/nativeBridge.ts';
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
  const [loading, setLoading] = useState(true);
  const [selectedPartnerId, setSelectedPartnerId] = useState('legitgrails');
  const [turnaroundTier, setTurnaroundTier] = useState<'standard' | 'express'>('standard');
  const [useProCredit, setUseProCredit] = useState(true);
  const [capturedByAngle, setCapturedByAngle] = useState<Record<string, CapturedSlotState>>({});
  const [activeCameraAngle, setActiveCameraAngle] = useState<AuthenticityAngleSpec | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isNativeShell, setIsNativeShell] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAuthenticityPartners();
      setCatalog(data);
      const hasCredit = Boolean(data?.credits?.remaining > 0);
      setUseProCredit(hasCredit);
    } catch {
      setErrorMsg(tx(lang, '감정기관 정보를 불러오지 못했습니다.', 'Could not load authentication partners.'));
    } finally {
      setLoading(false);
    }
  }, [lang]);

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
    () => catalog?.partners.find((p) => p.id === selectedPartnerId) || catalog?.partners[0] || null,
    [catalog, selectedPartnerId]
  );

  if (!open) return null;

  const capturedCount = requiredAngles.filter((a) => Boolean(capturedByAngle[a.key])).length;
  const allAnglesCaptured = requiredAngles.length > 0 && capturedCount === requiredAngles.length;
  const canApplyProCredit =
    turnaroundTier === 'standard' &&
    Boolean(selectedPartner?.supportsProMonthlyCredit) &&
    Number(catalog?.credits?.remaining || 0) > 0;

  const basePriceKrw = selectedPartner
    ? turnaroundTier === 'express'
      ? selectedPartner.expressPriceKrw
      : selectedPartner.standardPriceKrw
    : 19000;
  const expressDiscountRate = catalog?.perks?.masterAppraiser ? catalog.perks.expressDiscountRate : 0;
  const computedPriceKrw =
    canApplyProCredit && useProCredit
      ? 0
      : turnaroundTier === 'express' && expressDiscountRate > 0
        ? Math.round(basePriceKrw * (1 - expressDiscountRate))
        : basePriceKrw;
  const requiresPaidLiveCheckout =
    Boolean(selectedPartner && selectedPartner.mode === 'live') && computedPriceKrw > 0;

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

  const handleSubmit = async () => {
    if (!allAnglesCaptured || !selectedPartner || submitting) return;
    if (requiresPaidLiveCheckout && isNativeShell) {
      setErrorMsg(
        tx(
          lang,
          '유료 단건 감정 결제는 모바일 웹(ainvtry.com)에서 진행하거나 Pro 월간 무료 크레딧을 사용해 주세요.',
          'Paid single-order checkout is handled on the web app (ainvtry.com), or apply your monthly Pro credit.'
        )
      );
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      let paymentOrderId: string | undefined;
      let paymentKey: string | undefined;
      let paymentProvider: string | undefined;

      if (requiresPaidLiveCheckout) {
        const checkoutRes = await createAuthenticityCheckout({
          garmentId: Number(garment.id),
          partnerId: selectedPartner.id,
          turnaroundTier,
          provider: 'toss_portone',
        });
        const checkout = checkoutRes?.checkout;
        if (!checkout?.orderId) {
          throw new Error(tx(lang, '감정 결제 주문을 생성하지 못했습니다.', 'Could not create payment order.'));
        }
        paymentOrderId = checkout.orderId;
        paymentProvider = checkout.provider || 'toss_portone';

        const resolvedPortoneStoreId = checkout.portoneStoreId || catalog?.billingConfig?.portoneStoreId;
        if (checkout.mode === 'live' && resolvedPortoneStoreId && typeof window !== 'undefined') {
          await loadPaymentScriptOnce('https://cdn.portone.io/v2/browser-sdk.js', 'data-portone-sdk');
          // oxlint-disable-next-line typescript/no-explicit-any
          const PortOne = (window as any).PortOne;
          if (!PortOne || typeof PortOne.requestPayment !== 'function') {
            throw new Error(tx(lang, '결제 창을 열지 못했습니다.', 'Could not open payment window.'));
          }
          const payRes = await PortOne.requestPayment({
            storeId: resolvedPortoneStoreId,
            paymentId: checkout.orderId,
            orderName: checkout.orderName,
            totalAmount: checkout.amountKrw,
            currency: 'CURRENCY_KRW',
            payMethod: 'CARD',
          });
          if (payRes?.code) {
            throw new Error(payRes?.message || tx(lang, '결제가 취소되었습니다.', 'Payment was cancelled.'));
          }
          paymentKey = String(payRes?.paymentId || checkout.orderId);
        } else if (checkout.mode === 'sandbox') {
          paymentKey = `auth_sbx_${checkout.orderId}`;
        } else {
          throw new Error(
            tx(
              lang,
              '라이브 결제 모듈(PortOne) 설정이 아직 완료되지 않았습니다. Pro 월간 무료 크레딧을 이용해 주세요.',
              'Live PG browser checkout is not provisioned yet. Please use your Pro monthly credit.'
            )
          );
        }
      }

      const res = await submitAuthenticityOrder({
        garmentId: Number(garment.id),
        partnerId: selectedPartner.id,
        turnaroundTier,
        useProCredit: Boolean(canApplyProCredit && useProCredit),
        capturedAngles: requiredAngles.map((a) => capturedByAngle[a.key]),
        ...(paymentOrderId ? { paymentOrderId, paymentKey, paymentProvider } : {}),
      });
      if (res?.ok === true && res.submission && !(res as { offlineQueued?: boolean }).offlineQueued) {
        triggerHaptic('medium');
        emitStatusCapsule(
          tx(lang, '정가품 검사가 접수되었습니다', 'Authenticity check submitted')
        );
        onSubmitted?.(res.submission);
        onClose();
      } else {
        setErrorMsg(
          tx(
            lang,
            '정가품 검사 접수를 확인하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.',
            'Could not confirm the authenticity check submission. Check your connection and try again.'
          )
        );
      }
    } catch (err: unknown) {
      setErrorMsg(
        localizeApiMessage((err as { message?: string })?.message, lang) ||
          tx(lang, '정가품 검사 접수에 실패했습니다.', 'Failed to submit authenticity check.')
      );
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

            {loading && !catalog ? (
              <p className="ag-desc">{tx(lang, '감정기관 목록을 불러오는 중…', 'Loading partner appraisers…')}</p>
            ) : (
              <>
                <div>
                  <div className="ag-section-label">{tx(lang, '감정기관 선택', 'Select Authentication Partner')}</div>
                  <div className="ag-partner-list">
                    {(catalog?.partners || []).map((partner) => {
                      const isSelected = partner.id === selectedPartnerId;
                      return (
                        <button
                          key={partner.id}
                          type="button"
                          className={`ag-partner-card ${isSelected ? 'is-selected' : ''}`}
                          disabled={!partner.available}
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
                </div>

                {selectedPartner && (
                  <div>
                    <div className="ag-section-label">{tx(lang, '감정 속도 및 요금', 'Turnaround & Pricing')}</div>
                    <div className="ag-tier-grid">
                      <button
                        type="button"
                        className={`ag-tier-btn ${turnaroundTier === 'standard' ? 'is-selected' : ''}`}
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
                            : `₩${selectedPartner.standardPriceKrw.toLocaleString()}`}
                        </span>
                      </button>

                      <button
                        type="button"
                        className={`ag-tier-btn ${turnaroundTier === 'express' ? 'is-selected' : ''}`}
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
                          ₩
                          {Math.round(
                            selectedPartner.expressPriceKrw * (1 - expressDiscountRate)
                          ).toLocaleString()}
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
                            `접수 시 토스/PortOne 단건 결제(₩${computedPriceKrw.toLocaleString()})가 함께 진행됩니다. 감정기관 접수 실패 시 자동 환불 처리됩니다.`,
                            `Single-order checkout (₩${computedPriceKrw.toLocaleString()}) runs on submit and auto-refunds if partner dispatch fails.`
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

          <footer className="ag-footer">
            <button
              type="button"
              className="ag-submit-btn tabular-nums"
              disabled={!allAnglesCaptured || submitting || !selectedPartner?.available}
              data-auth-submit-btn="true"
              onClick={() => void handleSubmit()}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span>
                {submitting
                  ? tx(lang, '결제 및 감정기관 접수 중…', 'Processing & submitting…')
                  : computedPriceKrw === 0
                    ? tx(lang, '정가품 감정 접수 (₩0 · Pro 크레딧)', 'Submit Check (₩0 · Pro Credit)')
                    : requiresPaidLiveCheckout
                      ? tx(
                          lang,
                          `₩${computedPriceKrw.toLocaleString()} 결제 후 감정 접수`,
                          `Pay ₩${computedPriceKrw.toLocaleString()} & Submit`
                        )
                      : tx(
                          lang,
                          `정가품 감정 접수 (₩${computedPriceKrw.toLocaleString()})`,
                          `Submit Check (₩${computedPriceKrw.toLocaleString()})`
                        )}
              </span>
            </button>
          </footer>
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
