import { useCallback, useEffect, useMemo, useState } from 'react';
import { Camera, Check, Lock, ShieldCheck, X } from 'lucide-react';
import {
  fetchAuthenticityPartners,
  resolveAngleGroupKey,
  submitAuthenticityOrder,
  type AuthenticityAngleSpec,
  type AuthenticityPartnersResponse,
  type AuthenticitySubmissionRecord,
} from '../../services/authenticityGuardService.ts';
import { tx } from '../../utils/i18n.ts';
import { emitStatusCapsule, triggerHaptic } from '../../utils/nativeBridge.ts';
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
    void loadCatalog();
  }, [open, loadCatalog]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !activeCameraAngle) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, activeCameraAngle, onClose]);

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
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await submitAuthenticityOrder({
        garmentId: Number(garment.id),
        partnerId: selectedPartner.id,
        turnaroundTier,
        useProCredit: Boolean(canApplyProCredit && useProCredit),
        capturedAngles: requiredAngles.map((a) => capturedByAngle[a.key]),
      });
      if (res?.ok && res.submission) {
        triggerHaptic('medium');
        emitStatusCapsule(
          tx(lang, '정가품 검사가 접수되었습니다', 'Authenticity check submitted')
        );
        onSubmitted?.(res.submission);
        onClose();
      }
    } catch (err: unknown) {
      setErrorMsg(
        (err as { message?: string })?.message ||
          tx(lang, '정가품 검사 접수에 실패했습니다.', 'Failed to submit authenticity check.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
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
                        <span className="ag-tier-price">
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
                        <span className="ag-tier-price">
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
                    <span className="ag-pill is-gold">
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
              className="ag-submit-btn"
              disabled={!allAnglesCaptured || submitting || !selectedPartner?.available}
              data-auth-submit-btn="true"
              onClick={() => void handleSubmit()}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span>
                {submitting
                  ? tx(lang, '감정기관에 접수 중…', 'Submitting…')
                  : computedPriceKrw === 0
                    ? tx(lang, '정가품 감정 접수 (₩0 · Pro 크레딧)', 'Submit Check (₩0 · Pro Credit)')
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
