import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Award, Camera, Check, Copy, Info, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  fetchAuthenticityPartners,
  fetchAuthenticitySubmissions,
  requestCheckRefund,
  saveGarmentRunewordInscription,
  simulateSandboxAuthenticityVerdict,
  submitAdditionalAuthenticityPhotos,
  stopWaitingForCheck,
  syncAuthenticitySubmissionStatus,
  type AuthenticitySubmissionRecord,
  type CapturedLiveAnglePayload,
  type MemberCheckOrder,
} from '../../services/authenticityGuardService.ts';
import {
  normalizeCertifiedBrand,
  normalizeCertifiedImageUrl,
  normalizeCertifiedPrice,
  resolveCertificateEditedLabel,
} from '../../shared/authenticityEditStatus.js';
import {
  checkWaitMessage,
  formatCheckPrice,
  getRecheckFallbackNote,
  paymentMessage,
} from './authenticityAction.ts';
import { localizeApiMessage, tx } from '../../utils/i18n.ts';
import { emitStatusCapsule, triggerHaptic } from '../../utils/nativeBridge.ts';
import LivePossessionCamera, { type LivePossessionCaptureResult } from '../camera/LivePossessionCamera.tsx';
import '../../styles/authenticityGuard.css';

interface GarmentSummary {
  id: number | string;
  name?: string;
  brand?: string;
  price?: number | string | null;
  image_url?: string | null;
  custom_rune_note?: string | null;
  authenticity_status?: string | null;
  authenticity_submission_id?: number | string | null;
  authenticity_verified_at?: string | null;
  authenticity_edited?: boolean | null;
  authenticity_edited_at?: string | null;
  authenticity_recheck_status?: string | null;
  authenticity_recheck_notes?: string | null;
  rarity?: { tier?: string; tokens?: { labelKo?: string; labelEn?: string } };
}

export interface AuthenticityCertificateSheetProps {
  open: boolean;
  garment: GarmentSummary;
  lang?: 'ko' | 'en';
  onClose: () => void;
  onResubmit: () => void;
  onVerdictApplied?: (payload: {
    submission: AuthenticitySubmissionRecord;
    promotedRarity?: { tier: string } | null;
    xpAward?: { awarded: boolean; xpDelta: number } | null;
    authenticityEdited?: boolean;
    authenticityEditedAt?: string | null;
  }) => void;
  onInscriptionSaved?: (note: string | null) => void;
}

export default function AuthenticityCertificateSheet({
  open,
  garment,
  lang = 'ko',
  onClose,
  onResubmit,
  onVerdictApplied,
  onInscriptionSaved,
}: AuthenticityCertificateSheetProps) {
  const [submissions, setSubmissions] = useState<AuthenticitySubmissionRecord[]>([]);
  const [order, setOrder] = useState<MemberCheckOrder | null>(null);
  const submission = submissions[0] || null;
  const authenticSubmission = submissions.find((s) => s.status === 'authentic') || null;
  const [runewordUnlocked, setRunewordUnlocked] = useState(false);
  const [sandboxSimulationAllowed, setSandboxSimulationAllowed] = useState(false);
  const [inscriptionDraft, setInscriptionDraft] = useState(String(garment?.custom_rune_note || ''));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [extraCaptures, setExtraCaptures] = useState<Record<string, CapturedLiveAnglePayload>>({});
  const [activeExtraAngle, setActiveExtraAngle] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loadedRefreshKey, setLoadedRefreshKey] = useState('');
  const requestSeqRef = useRef(0);

  const replaceSubmission = (next: AuthenticitySubmissionRecord) => {
    setSubmissions((prev) => {
      const idx = prev.findIndex((item) => item.id === next.id);
      if (idx === -1) return [next, ...prev];
      const copy = prev.slice();
      copy[idx] = next;
      return copy;
    });
  };

  const garmentRefreshKey = JSON.stringify([
    garment.id,
    lang,
    String(garment?.authenticity_status ?? '').trim().toLowerCase(),
    Boolean(garment?.authenticity_edited),
    garment?.authenticity_edited_at ?? '',
    String(garment?.authenticity_recheck_status ?? '').trim().toLowerCase(),
    garment?.authenticity_recheck_notes ?? '',
    normalizeCertifiedImageUrl(garment?.image_url),
    normalizeCertifiedBrand(garment?.brand),
    normalizeCertifiedPrice(garment?.price),
  ]);
  const isSubmissionStale = open && loadedRefreshKey !== garmentRefreshKey;

  const loadData = useCallback(
    async (targetKey: string) => {
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      setLoading(true);
      try {
        const [subsRes, partnerRes] = await Promise.all([
          fetchAuthenticitySubmissions(garment.id),
          fetchAuthenticityPartners().catch(() => null),
        ]);
        if (requestSeqRef.current !== seq) return;
        setSubmissions(Array.isArray(subsRes?.submissions) ? subsRes.submissions : []);
        setOrder(subsRes?.order ?? null);
        setLoadedRefreshKey(targetKey);
        setRunewordUnlocked(Boolean(partnerRes?.perks?.runewordForging));
        setSandboxSimulationAllowed(Boolean(partnerRes?.sandboxSimulationAllowed));
      } catch {
        if (requestSeqRef.current !== seq) return;
        setSubmissions([]);
        setOrder(null);
        setActionError(tx(lang, '감정 상태를 확인하지 못했어요.', 'Could not check the request status.'));
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [garment.id, lang]
  );

  useEffect(() => {
    if (!open) return;
    setInscriptionDraft(String(garment?.custom_rune_note || ''));
    setExtraCaptures({});
    setActiveExtraAngle(null);
    setActionError(null);
  }, [open, garment?.custom_rune_note]);

  useEffect(() => {
    if (!open) return;
    void loadData(garmentRefreshKey);
  }, [open, garmentRefreshKey, loadData]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !activeExtraAngle) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, activeExtraAngle, onClose]);

  if (!open) return null;

  const garmentIsAuthentic =
    String(garment?.authenticity_status ?? '').trim().toLowerCase() === 'authentic';
  const hasActiveOrRejectedRecheck = Boolean(
    garmentIsAuthentic &&
      submission &&
      submission.isRecheck &&
      submission.status !== 'authentic' &&
      submission.status !== 'counterfeit' &&
      authenticSubmission
  );
  const certSubmission = garmentIsAuthentic
    ? hasActiveOrRejectedRecheck
      ? authenticSubmission
      : submission?.status === 'authentic'
        ? submission
        : null
    : null;

  const handleCopyCode = async () => {
    if (!certSubmission?.certificateCode || isSubmissionStale || !garmentIsAuthentic) return;
    try {
      await navigator.clipboard.writeText(certSubmission.certificateCode);
      setCopiedCode(true);
      emitStatusCapsule(tx(lang, '인증서 코드를 복사했습니다', 'Certificate code copied'));
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleRequestOrderRefund = async () => {
    if (!order || order.status !== 'paid' || busy || syncing) return;
    setBusy(true);
    setActionError(null);
    try {
      const result = await requestCheckRefund(order.orderId);
      if (result.ok && result.paymentStatus === 'refund_pending') {
        setOrder({ ...order, status: result.paymentStatus });
      } else {
        await loadData(garmentRefreshKey);
      }
    } catch {
      await loadData(garmentRefreshKey);
      setActionError(
        tx(lang, '환불 요청 상태를 확인해 주세요.', 'Please check the status of your refund request.')
      );
    } finally {
      setBusy(false);
    }
  };

  const handleStopWaiting = async () => {
    if (!submission?.needsPerson || busy || syncing) return;
    setBusy(true);
    setActionError(null);
    try {
      const result = await stopWaitingForCheck(submission.id);
      if (result.ok && result.submission?.status === 'cancelled') {
        replaceSubmission(result.submission);
        onVerdictApplied?.(result);
      } else {
        await loadData(garmentRefreshKey);
      }
    } catch {
      await loadData(garmentRefreshKey);
      setActionError(tx(lang, '감정 취소 여부를 확인해 주세요.', 'Please check whether the request was cancelled.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncStatus = async () => {
    if (!submission || syncing) return;
    setSyncing(true);
    setActionError(null);
    try {
      const res = await syncAuthenticitySubmissionStatus(submission.id);
      if (res?.ok === true && res.submission && !(res as { offlineQueued?: boolean }).offlineQueued) {
        replaceSubmission(res.submission);
        const resolvedEdited =
          typeof res.authenticityEdited === 'boolean'
            ? res.authenticityEdited
            : typeof res.submission.garmentEdited === 'boolean'
              ? res.submission.garmentEdited
              : undefined;
        const resolvedEditedAt =
          resolvedEdited === undefined
            ? undefined
            : resolvedEdited
              ? res.authenticityEditedAt !== undefined
                ? res.authenticityEditedAt
                : (res.submission.garmentEditedAt ?? null)
              : null;
        if (res.unchanged) {
          const isOpenOrRejectedRecheck =
            Boolean(res.submission.isRecheck) &&
            res.submission.status !== 'authentic' &&
            res.submission.status !== 'counterfeit';
          const statusDiffers = isOpenOrRejectedRecheck
            ? String(garment.authenticity_recheck_status || '').trim().toLowerCase() !==
              res.submission.status
            : String(garment.authenticity_status || 'unverified').trim().toLowerCase() !==
              (res.submission.status === 'cancelled' ? 'unverified' : res.submission.status);
          const notesDiffers =
            isOpenOrRejectedRecheck &&
            (res.submission.status === 'inconclusive' || res.submission.status === 'cancelled') &&
            (garment.authenticity_recheck_notes ?? null) !== (res.submission.verdictNotes ?? null);
          const editedDiffers =
            !isOpenOrRejectedRecheck &&
            resolvedEdited !== undefined &&
            Boolean(garment.authenticity_edited) !== resolvedEdited;
          const editedAtDiffers =
            !isOpenOrRejectedRecheck &&
            resolvedEdited !== undefined &&
            (garment.authenticity_edited_at ?? null) !== (resolvedEditedAt ?? null);
          const expectedSubmissionId =
            res.submission.status === 'cancelled' ? null : Number(res.submission.id);
          const currentSubmissionId =
            garment.authenticity_submission_id !== undefined &&
            garment.authenticity_submission_id !== null &&
            garment.authenticity_submission_id !== ''
              ? Number(garment.authenticity_submission_id)
              : null;
          const submissionIdDiffers =
            !isOpenOrRejectedRecheck &&
            garment.authenticity_submission_id !== undefined &&
            currentSubmissionId !== expectedSubmissionId;
          const verifiedAtDiffers =
            !isOpenOrRejectedRecheck &&
            res.submission.status === 'authentic' &&
            garment.authenticity_verified_at !== undefined &&
            (garment.authenticity_verified_at ?? null) !== (res.submission.completedAt ?? null);
          if (
            statusDiffers ||
            notesDiffers ||
            editedDiffers ||
            editedAtDiffers ||
            submissionIdDiffers ||
            verifiedAtDiffers
          ) {
            onVerdictApplied?.({
              submission: res.submission,
              promotedRarity: res.promotedRarity,
              xpAward: res.xpAward,
              authenticityEdited: resolvedEdited,
              authenticityEditedAt: resolvedEditedAt,
            });
          }
          emitStatusCapsule(tx(lang, '상태가 바뀌지 않았어요.', 'No change in status.'));
        } else {
          triggerHaptic('medium');
          emitStatusCapsule(tx(lang, '최신 감정 상태를 반영했습니다', 'Updated with latest partner status'));
          onVerdictApplied?.({
            submission: res.submission,
            promotedRarity: res.promotedRarity,
            xpAward: res.xpAward,
            authenticityEdited: resolvedEdited,
            authenticityEditedAt: resolvedEditedAt,
          });
        }
      } else {
        const msg = tx(
          lang,
          '감정 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
          'Could not confirm the status update. Please try again shortly.'
        );
        triggerHaptic('warning');
        setActionError(msg);
        emitStatusCapsule(msg);
      }
    } catch (err: unknown) {
      const msg =
        localizeApiMessage((err as { message?: string })?.message, lang) ||
        tx(lang, '감정 상태를 조회하지 못했습니다', 'Could not refresh status');
      triggerHaptic('warning');
      setActionError(msg);
      emitStatusCapsule(msg);
    } finally {
      setSyncing(false);
    }
  };

  const requestedAnglesList =
    submission?.requestedAdditionalAngles && submission.requestedAdditionalAngles.length > 0
      ? submission.requestedAdditionalAngles
      : [tx(lang, '추가 클로즈업 1컷', 'Close-up Detail Shot')];

  const handleExtraCaptured = (capture: LivePossessionCaptureResult) => {
    if (!activeExtraAngle) return;
    triggerHaptic('medium');
    setExtraCaptures((prev) => ({
      ...prev,
      [activeExtraAngle]: {
        angleKey: activeExtraAngle,
        labelKo: activeExtraAngle,
        imageDataUrl: capture.frameADataUrl,
        possessionProofToken: capture.captureProofToken,
      },
    }));
    setActiveExtraAngle(null);
  };

  const handleSubmitExtraPhotos = async () => {
    if (!submission || busy) return;
    const readyShots = requestedAnglesList.map((key) => extraCaptures[key]).filter(Boolean);
    if (readyShots.length < requestedAnglesList.length) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await submitAdditionalAuthenticityPhotos(submission.id, readyShots);
      if (res?.ok === true && res.submission && !(res as { offlineQueued?: boolean }).offlineQueued) {
        triggerHaptic('medium');
        replaceSubmission(res.submission);
        setExtraCaptures({});
        emitStatusCapsule(
          tx(lang, '추가 라이브 사진을 감정기관에 전송했습니다', 'Additional live photos submitted')
        );
        onVerdictApplied?.({ submission: res.submission });
      } else {
        const msg = tx(
          lang,
          '추가 사진 전송을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
          'Could not confirm that the additional photos were sent. Please try again shortly.'
        );
        triggerHaptic('warning');
        setActionError(msg);
        emitStatusCapsule(msg);
      }
    } catch (err: unknown) {
      const msg =
        localizeApiMessage((err as { message?: string })?.message, lang) ||
        tx(lang, '추가 사진을 전송하지 못했습니다', 'Failed to send additional photos');
      triggerHaptic('warning');
      setActionError(msg);
      emitStatusCapsule(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxComplete = async () => {
    if (!submission || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await simulateSandboxAuthenticityVerdict(submission.id, 'authentic');
      if (res?.ok === true && res.submission && !(res as { offlineQueued?: boolean }).offlineQueued) {
        triggerHaptic('medium');
        replaceSubmission(res.submission);
        emitStatusCapsule(
          tx(lang, '정품 인증 완료 · 희귀도 테두리가 승격되었습니다', 'Authenticated · Rarity frame upgraded')
        );
        onVerdictApplied?.({
          submission: res.submission,
          promotedRarity: res.promotedRarity,
          xpAward: res.xpAward,
          authenticityEdited:
            typeof res.authenticityEdited === 'boolean'
              ? res.authenticityEdited
              : res.submission.garmentEdited,
          authenticityEditedAt:
            res.authenticityEditedAt !== undefined
              ? res.authenticityEditedAt
              : (res.submission.garmentEditedAt ?? null),
        });
      } else {
        const msg = tx(
          lang,
          '판정 처리를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
          'Could not confirm the verdict update. Please try again shortly.'
        );
        triggerHaptic('warning');
        setActionError(msg);
        emitStatusCapsule(msg);
      }
    } catch (err: unknown) {
      const msg =
        localizeApiMessage((err as { message?: string })?.message, lang) ||
        tx(lang, '판정 완료 처리에 실패했습니다', 'Failed to complete sandbox verdict');
      triggerHaptic('warning');
      setActionError(msg);
      emitStatusCapsule(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInscription = async () => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await saveGarmentRunewordInscription(Number(garment.id), inscriptionDraft);
      if (
        res?.ok === true &&
        !(res as { offlineQueued?: boolean }).offlineQueued &&
        Object.hasOwn(res, 'customRuneNote')
      ) {
        triggerHaptic('selection');
        emitStatusCapsule(tx(lang, '아카이브 각인을 저장했습니다', 'Archival inscription saved'));
        onInscriptionSaved?.(res.customRuneNote);
      } else {
        const msg = tx(
          lang,
          '각인 저장을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
          'Could not confirm that the inscription was saved. Please try again shortly.'
        );
        triggerHaptic('warning');
        setActionError(msg);
        emitStatusCapsule(msg);
      }
    } catch (err: unknown) {
      const msg =
        localizeApiMessage((err as { message?: string })?.message, lang) ||
        tx(lang, '각인을 저장하지 못했습니다', 'Could not save inscription');
      triggerHaptic('warning');
      setActionError(msg);
      emitStatusCapsule(msg);
    } finally {
      setBusy(false);
    }
  };

  const resolvePartnerLabel = (partnerId?: string | null) =>
    partnerId === 'kr_atelier_partner'
      ? tx(lang, '국내 제휴 명품감정원', 'Korea Domestic Partner Lab')
      : tx(lang, 'LegitGrails 글로벌 감정', 'LegitGrails Global');
  const partnerLabel = resolvePartnerLabel(submission?.partnerId);
  const certPartnerLabel = resolvePartnerLabel(certSubmission?.partnerId);
  const allExtrasCaptured = requestedAnglesList.every((angle) => Boolean(extraCaptures[angle]));

  const renderAdditionalPhotosCard = (isRecheckCard: boolean) => {
    if (!submission) return null;
    return (
      <div
        className="ag-cert-card"
        data-auth-cert-additional-photos="true"
        data-auth-cert-recheck={isRecheckCard ? 'true' : undefined}
      >
        <div className="ag-row-between">
          <span className="ag-partner-name">
            {isRecheckCard ? tx(lang, '다시 확인', 'Recheck') : garment.name}
          </span>
          <span className="ag-pill is-gold">{tx(lang, '추가 촬영 요청', 'More Photos Needed')}</span>
        </div>
        <p className="ag-desc">
          {submission.verdictNotes ||
            tx(
              lang,
              `${partnerLabel}에서 더 선명한 판독을 위해 추가 라이브 촬영을 요청했습니다. 갤러리 업로드 없이 아래 항목을 새로 촬영해 제출해 주세요.`,
              `${partnerLabel} requested extra close-up photos for final verification. Capture each item live below.`
            )}
        </p>
        <div className="ag-angle-grid">
          {requestedAnglesList.map((angleLabel) => {
            const shot = extraCaptures[angleLabel];
            return (
              <button
                key={angleLabel}
                type="button"
                className={`ag-angle-card ${shot ? 'is-captured' : ''}`}
                data-auth-extra-angle-slot={angleLabel}
                onClick={() => {
                  triggerHaptic('selection');
                  setActiveExtraAngle(angleLabel);
                }}
              >
                {shot ? (
                  <img src={shot.imageDataUrl} alt={angleLabel} className="ag-angle-thumb" />
                ) : (
                  <Camera size={18} aria-hidden="true" />
                )}
                <span className="ag-angle-label">
                  {shot && <Check size={12} style={{ marginRight: 3, verticalAlign: '-1px' }} />}
                  {angleLabel}
                </span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="ag-submit-btn"
          disabled={busy || !allExtrasCaptured}
          data-auth-submit-additional-btn="true"
          onClick={() => void handleSubmitExtraPhotos()}
        >
          <ShieldCheck size={15} aria-hidden="true" />
          <span>
            {busy
              ? tx(lang, '추가 사진 전송 중…', 'Submitting photos…')
              : tx(lang, '추가 라이브 사진 제출', 'Submit Additional Live Photos')}
          </span>
        </button>
      </div>
    );
  };

  const renderPendingCard = (isRecheckCard: boolean) => {
    if (!submission) return null;
    return (
      <div
        className="ag-cert-card"
        data-auth-cert-pending="true"
        data-auth-cert-recheck={isRecheckCard ? 'true' : undefined}
      >
        <div className="ag-row-between">
          <span className="ag-partner-name">
            {isRecheckCard ? tx(lang, '다시 확인 중', 'Being rechecked') : garment.name}
          </span>
          <span className="ag-pill is-gold">
            {submission.needsPerson
              ? tx(lang, '담당자 확인 필요', 'Needs a person')
              : submission.status === 'submitted'
                ? tx(lang, '접수 확인 중', 'Checking receipt')
                : tx(lang, '감정 중', 'Under review')}
          </span>
        </div>
        <p className="ag-desc">{checkWaitMessage(submission.status, Boolean(submission.needsPerson), lang)}</p>
        {submission.needsPerson && (
          <button type="button" className="ag-ghost-btn" disabled={busy || syncing} onClick={handleStopWaiting}>
            {tx(lang, '대기 종료 및 감정 취소', 'Stop waiting and cancel the check')}
          </button>
        )}
        <div className="ag-row-between">
          <div className="ag-cert-field">
            <span className="ag-cert-key">{tx(lang, '접수 번호', 'Order Reference')}</span>
            <span className="ag-cert-mono">{submission.partnerOrderId || submission.submissionUid}</span>
          </div>
          <button
            type="button"
            className="ag-ghost-btn"
            disabled={syncing || busy}
            data-auth-sync-status-btn="true"
            onClick={() => void handleSyncStatus()}
          >
            <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{tx(lang, '상태 새로고침', 'Refresh')}</span>
          </button>
        </div>
        {sandboxSimulationAllowed && submission.partnerMode === 'sandbox' && (
          <button
            type="button"
            className="ag-submit-btn"
            disabled={busy}
            data-auth-sandbox-complete-btn="true"
            onClick={() => void handleSandboxComplete()}
          >
            <Sparkles size={15} aria-hidden="true" />
            <span>
              {busy
                ? tx(lang, '판정 반영 중…', 'Applying verdict…')
                : tx(lang, '샌드박스 정품 판정 즉시 체험', 'Simulate Authentic Verdict (Sandbox)')}
            </span>
          </button>
        )}
      </div>
    );
  };

  const renderRejectedRecheckCard = () => {
    if (!submission) return null;
    const rawReason = typeof submission.verdictNotes === 'string' ? submission.verdictNotes.trim() : '';
    const reasonText = rawReason || getRecheckFallbackNote(submission.status, lang);
    const canReapplyRecheck = isSubmissionStale
      ? Boolean(garment?.authenticity_edited)
      : typeof submission.garmentEdited === 'boolean'
        ? submission.garmentEdited
        : Boolean(garment?.authenticity_edited);
    return (
      <div className="ag-cert-card" data-auth-cert-recheck="true" data-auth-cert-recheck-status={submission.status}>
        <div className="ag-row-between">
          <span className="ag-partner-name">{tx(lang, '다시 확인 결과', 'Recheck Result')}</span>
          <span className="ag-pill">
            <Info size={12} aria-hidden="true" />
            {submission.status === 'inconclusive'
              ? tx(lang, '판정 보류', 'Inconclusive')
              : tx(lang, '접수 취소', 'Cancelled')}
          </span>
        </div>
        <p
          className="ag-desc"
          data-auth-recheck-reason="true"
          style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}
        >
          {reasonText}
        </p>
        <div className="ag-cert-divider" />
        <div className="ag-tier-grid">
          <div className="ag-cert-field">
            <span className="ag-cert-key">{tx(lang, '접수 번호', 'Order Reference')}</span>
            <span className="ag-cert-mono">{submission.partnerOrderId || submission.submissionUid}</span>
          </div>
          <div className="ag-cert-field">
            <span className="ag-cert-key">{tx(lang, '감정기관', 'Partner')}</span>
            <span className="ag-cert-val">{partnerLabel}</span>
          </div>
        </div>
        {canReapplyRecheck && (
          <button
            type="button"
            className="ag-ghost-btn"
            data-auth-recheck-reapply-btn="true"
            onClick={onResubmit}
          >
            {tx(lang, '다시 인증 신청', 'Apply again')}
          </button>
        )}
      </div>
    );
  };

  return (
    <>
      <div
        className="ag-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={tx(lang, '정품 인증서', 'Authenticity Certificate')}
        data-authenticity-certificate-sheet="true"
        onClick={(e) => {
          if (e.target === e.currentTarget && !activeExtraAngle) onClose();
        }}
      >
        <div className="ag-sheet">
          <header className="ag-header">
            <h2 className="ag-title">
              <Award size={17} aria-hidden="true" />
              <span>{tx(lang, '정품 인증서', 'Authenticity Certificate')}</span>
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
            {loading && !submission ? (
              <p className="ag-desc">{tx(lang, '인증서 정보를 확인하는 중…', 'Loading certificate…')}</p>
            ) : actionError && !submission ? (
              <button type="button" className="ag-ghost-btn" onClick={() => void loadData(garmentRefreshKey)}>
                {tx(lang, '다시 확인', 'Retry')}
              </button>
            ) : !submission ? (
              <p className="ag-desc">
                {tx(lang, '아직 등록된 정가품 검사 내역이 없습니다.', 'No authenticity check recorded for this item yet.')}
              </p>
            ) : !hasActiveOrRejectedRecheck && submission.status === 'additional_photos_needed' ? (
              renderAdditionalPhotosCard(false)
            ) : !hasActiveOrRejectedRecheck && (submission.status === 'submitted' || submission.status === 'in_review') ? (
              renderPendingCard(false)
            ) : !hasActiveOrRejectedRecheck && submission.status !== 'authentic' ? (
              <div
                className="ag-cert-card"
                data-auth-cert-verdict={submission.status}
              >
                <div className="ag-row-between">
                  <div>
                    <div className="ag-cert-key">{garment.brand || 'ATELIER ARCHIVE'}</div>
                    <div className="ag-partner-name">{garment.name}</div>
                  </div>
                  <span className="ag-pill">
                    {submission.status === 'counterfeit' ? (
                      <AlertTriangle size={12} aria-hidden="true" />
                    ) : (
                      <Info size={12} aria-hidden="true" />
                    )}
                    {submission.status === 'counterfeit'
                      ? tx(lang, '정품 기준 미충족', 'Not Authentic')
                      : submission.status === 'inconclusive'
                        ? tx(lang, '판정 보류', 'Inconclusive')
                        : tx(lang, '접수 취소', 'Cancelled')}
                  </span>
                </div>

                <p className="ag-desc">
                  {submission.status === 'counterfeit'
                    ? tx(
                        lang,
                        `${partnerLabel} 감정 결과 정품 기준을 충족하지 못해 디지털 인증서가 발급되지 않았습니다. 구매처 영수증이나 이의 제기가 필요하면 고객 지원으로 접수 번호를 전달해 주세요.`,
                        `${partnerLabel} could not verify this item as authentic, so no certificate was issued. Share your order reference with support if you need a review.`
                      )
                    : submission.status === 'inconclusive'
                      ? tx(
                          lang,
                          `${partnerLabel}에서 촬영 정보만으로는 판정을 확정하지 못했습니다. 조명과 초점을 맞춰 다시 접수하거나 고객 지원에 문의해 주세요.`,
                          `${partnerLabel} could not reach a definitive verdict from the submitted photos. Please retake in clear lighting or contact support.`
                        )
                      : tx(
                          lang,
                          '감정 접수가 취소되었습니다. 필요할 때 다시 신청할 수 있습니다.',
                          'This authentication request was cancelled. You can submit a new request anytime.'
                        )}
                </p>

                <div className="ag-cert-divider" />

                <div className="ag-tier-grid">
                  <div className="ag-cert-field">
                    <span className="ag-cert-key">{tx(lang, '접수 번호', 'Order Reference')}</span>
                    <span className="ag-cert-mono">
                      {submission.partnerOrderId || submission.submissionUid}
                    </span>
                  </div>
                  <div className="ag-cert-field">
                    <span className="ag-cert-key">{tx(lang, '감정기관', 'Partner')}</span>
                    <span className="ag-cert-val">{partnerLabel}</span>
                  </div>
                </div>
                <button type="button" className="ag-ghost-btn" onClick={onResubmit}>
                  {tx(lang, '다시 신청', 'Submit again')}
                </button>
              </div>
            ) : certSubmission ? (
              <>
                <div className="ag-cert-card" data-auth-cert-verified="true">
                  <div className="ag-row-between">
                    <div>
                      <div className="ag-cert-key">{garment.brand || 'ATELIER ARCHIVE'}</div>
                      <div className="ag-partner-name">{garment.name}</div>
                    </div>
                    <div className="ag-cert-badge-group">
                      <span className="ag-pill is-gold">
                        <ShieldCheck size={12} aria-hidden="true" />
                        {lang === 'en'
                          ? garment.rarity?.tokens?.labelEn || 'Authentic'
                          : garment.rarity?.tokens?.labelKo || '정품 인증'}
                      </span>
                      {(() => {
                        const certEditedLabel = resolveCertificateEditedLabel(
                          garment,
                          certSubmission,
                          lang,
                          { isReloading: isSubmissionStale }
                        );
                        return certEditedLabel ? (
                          <span className="ag-edited-note" data-auth-edited-note="true">
                            {certEditedLabel}
                          </span>
                        ) : null;
                      })()}
                    </div>
                  </div>

                  <div className="ag-cert-divider" />

                  <div className="ag-row-between">
                    <div className="ag-cert-field">
                      <span className="ag-cert-key">{tx(lang, '인증서 코드', 'Certificate Code')}</span>
                      <span className="ag-cert-mono" data-auth-cert-code="true">
                        {certSubmission.certificateCode || certSubmission.submissionUid}
                      </span>
                    </div>
                    {certSubmission.certificateCode && (
                      <button
                        type="button"
                        className="ag-ghost-btn"
                        disabled={isSubmissionStale}
                        onClick={() => void handleCopyCode()}
                      >
                        {copiedCode ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                        <span>{copiedCode ? tx(lang, '복사됨', 'Copied') : tx(lang, '복사', 'Copy')}</span>
                      </button>
                    )}
                  </div>

                  <div className="ag-tier-grid">
                    <div className="ag-cert-field">
                      <span className="ag-cert-key">{tx(lang, '감정기관', 'Partner')}</span>
                      <span className="ag-cert-val">{certPartnerLabel}</span>
                    </div>
                    <div className="ag-cert-field">
                      <span className="ag-cert-key">{tx(lang, '신뢰도', 'Confidence')}</span>
                      <span className="ag-cert-val tabular-nums">
                        {certSubmission.verdictConfidence != null ? `${certSubmission.verdictConfidence}%` : '–'}
                      </span>
                    </div>
                  </div>

                  {certSubmission.certificateSha256 && (
                    <div className="ag-cert-field">
                      <span className="ag-cert-key">SHA-256 Verification Hash</span>
                      <span className="ag-cert-mono">{certSubmission.certificateSha256.slice(0, 32)}…</span>
                    </div>
                  )}

                  {certSubmission.status === 'authentic' && runewordUnlocked && (
                    <>
                      <div className="ag-cert-divider" />
                      <div className="ag-cert-field">
                        <span className="ag-cert-key">
                          {tx(lang, '아키비스트 T4 · 룬워드 각인', 'Archivist T4 · Heirloom Inscription')}
                        </span>
                        <div className="ag-inscription-row">
                          <input
                            type="text"
                            className="ag-inscription-input"
                            maxLength={80}
                            value={inscriptionDraft}
                            onChange={(e) => setInscriptionDraft(e.target.value)}
                            placeholder={tx(lang, '예: 2026 Paris Atelier First Coat', 'e.g. 2026 Paris Atelier First Coat')}
                            data-auth-inscription-input="true"
                          />
                          <button
                            type="button"
                            className="ag-ghost-btn"
                            disabled={busy}
                            data-auth-inscription-save="true"
                            onClick={() => void handleSaveInscription()}
                          >
                            {tx(lang, '저장', 'Save')}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
                {hasActiveOrRejectedRecheck && submission.status === 'additional_photos_needed'
                  ? renderAdditionalPhotosCard(true)
                  : hasActiveOrRejectedRecheck && (submission.status === 'submitted' || submission.status === 'in_review')
                    ? renderPendingCard(true)
                    : hasActiveOrRejectedRecheck && (submission.status === 'inconclusive' || submission.status === 'cancelled')
                      ? renderRejectedRecheckCard()
                      : null}
              </>
            ) : isSubmissionStale && !garmentIsAuthentic && submission?.status === 'authentic' ? (
              <p className="ag-desc">{tx(lang, '인증서 정보를 확인하는 중…', 'Loading certificate…')}</p>
            ) : null}
            {!loading && submission?.paymentStatus && (
              <div className="ag-cert-card" role="status">
                <span className="ag-cert-mono">{submission.paymentOrderId} · {formatCheckPrice(submission.chargedKrw)}</span>
                <p className="ag-desc">{paymentMessage(submission.paymentStatus, lang, true)}</p>
              </div>
            )}
            {!loading && order && order.orderId !== submission?.paymentOrderId && (
              <div className="ag-cert-card" role="status" data-auth-cert-order="true">
                <span className="ag-cert-mono">{order.orderId} · {formatCheckPrice(order.amountKrw)}</span>
                <p className="ag-desc">{paymentMessage(order.status, lang, false, order.unusable)}</p>
                {order.status === 'paid' && (
                  <button
                    type="button"
                    className="ag-ghost-btn"
                    disabled={busy || syncing}
                    data-auth-cert-order-refund-btn="true"
                    onClick={() => void handleRequestOrderRefund()}
                  >
                    {tx(lang, '환불 요청', 'Request a refund')}
                  </button>
                )}
              </div>
            )}
            {actionError && (
              <p className="ag-desc" role="alert" style={{ color: '#f87171' }}>
                {actionError}
              </p>
            )}
          </div>
        </div>
      </div>

      {activeExtraAngle && (
        <LivePossessionCamera
          open={Boolean(activeExtraAngle)}
          purpose="authenticity_check"
          garmentId={Number(garment.id)}
          lang={lang}
          title={activeExtraAngle}
          onCaptured={handleExtraCaptured}
          onClose={() => setActiveExtraAngle(null)}
        />
      )}
    </>
  );
}
