import { useCallback, useEffect, useState } from 'react';
import { Award, Check, Copy, ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  fetchAuthenticityPartners,
  fetchAuthenticitySubmissions,
  saveGarmentRunewordInscription,
  simulateSandboxAuthenticityVerdict,
  type AuthenticitySubmissionRecord,
} from '../../services/authenticityGuardService.ts';
import { tx } from '../../utils/i18n.ts';
import { emitStatusCapsule, triggerHaptic } from '../../utils/nativeBridge.ts';
import '../../styles/authenticityGuard.css';

interface GarmentSummary {
  id: number | string;
  name?: string;
  brand?: string;
  custom_rune_note?: string | null;
  rarity?: { tier?: string; tokens?: { labelKo?: string; labelEn?: string } };
}

export interface AuthenticityCertificateSheetProps {
  open: boolean;
  garment: GarmentSummary;
  lang?: 'ko' | 'en';
  onClose: () => void;
  onVerdictApplied?: (payload: {
    submission: AuthenticitySubmissionRecord;
    promotedRarity?: { tier: string } | null;
    xpAward?: { awarded: boolean; xpDelta: number } | null;
  }) => void;
  onInscriptionSaved?: (note: string | null) => void;
}

export default function AuthenticityCertificateSheet({
  open,
  garment,
  lang = 'ko',
  onClose,
  onVerdictApplied,
  onInscriptionSaved,
}: AuthenticityCertificateSheetProps) {
  const [submission, setSubmission] = useState<AuthenticitySubmissionRecord | null>(null);
  const [runewordUnlocked, setRunewordUnlocked] = useState(false);
  const [sandboxSimulationAllowed, setSandboxSimulationAllowed] = useState(false);
  const [inscriptionDraft, setInscriptionDraft] = useState(String(garment?.custom_rune_note || ''));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [subsRes, partnerRes] = await Promise.all([
        fetchAuthenticitySubmissions(garment.id),
        fetchAuthenticityPartners().catch(() => null),
      ]);
      setSubmission(subsRes?.submissions?.[0] || null);
      setRunewordUnlocked(Boolean(partnerRes?.perks?.runewordForging));
      setSandboxSimulationAllowed(Boolean(partnerRes?.sandboxSimulationAllowed));
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
    }
  }, [garment.id]);

  useEffect(() => {
    if (!open) return;
    setInscriptionDraft(String(garment?.custom_rune_note || ''));
    void loadData();
  }, [open, garment?.custom_rune_note, loadData]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopyCode = async () => {
    if (!submission?.certificateCode) return;
    try {
      await navigator.clipboard.writeText(submission.certificateCode);
      setCopiedCode(true);
      emitStatusCapsule(tx(lang, '인증서 코드를 복사했습니다', 'Certificate code copied'));
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleSandboxComplete = async () => {
    if (!submission || busy) return;
    setBusy(true);
    try {
      const res = await simulateSandboxAuthenticityVerdict(submission.id, 'authentic');
      if (res?.ok && res.submission) {
        triggerHaptic('medium');
        setSubmission(res.submission);
        emitStatusCapsule(
          tx(lang, '정품 인증 완료 · 희귀도 테두리가 승격되었습니다', 'Authenticated · Rarity frame upgraded')
        );
        onVerdictApplied?.({
          submission: res.submission,
          promotedRarity: res.promotedRarity,
          xpAward: res.xpAward,
        });
      }
    } catch (err: unknown) {
      emitStatusCapsule(
        (err as { message?: string })?.message ||
          tx(lang, '판정 완료 처리에 실패했습니다', 'Failed to complete sandbox verdict')
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInscription = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await saveGarmentRunewordInscription(Number(garment.id), inscriptionDraft);
      if (res?.ok) {
        triggerHaptic('selection');
        emitStatusCapsule(tx(lang, '아카이브 각인을 저장했습니다', 'Archival inscription saved'));
        onInscriptionSaved?.(res.customRuneNote);
      }
    } catch (err: unknown) {
      emitStatusCapsule(
        (err as { message?: string })?.message ||
          tx(lang, '각인을 저장하지 못했습니다', 'Could not save inscription')
      );
    } finally {
      setBusy(false);
    }
  };

  const partnerLabel =
    submission?.partnerId === 'kr_atelier_partner'
      ? tx(lang, '국내 제휴 명품감정원', 'Korea Domestic Partner Lab')
      : tx(lang, 'LegitGrails 글로벌 감정', 'LegitGrails Global');

  return (
    <div
      className="ag-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tx(lang, '정품 인증서', 'Authenticity Certificate')}
      data-authenticity-certificate-sheet="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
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
          {loading ? (
            <p className="ag-desc">{tx(lang, '인증서 정보를 확인하는 중…', 'Loading certificate…')}</p>
          ) : !submission ? (
            <p className="ag-desc">
              {tx(lang, '아직 등록된 정가품 검사 내역이 없습니다.', 'No authenticity check recorded for this item yet.')}
            </p>
          ) : submission.status === 'submitted' || submission.status === 'in_review' ? (
            <div className="ag-cert-card" data-auth-cert-pending="true">
              <div className="ag-row-between">
                <span className="ag-partner-name">{garment.name}</span>
                <span className="ag-pill is-gold">{tx(lang, '감정 진행 중', 'In Review')}</span>
              </div>
              <p className="ag-desc">
                {tx(
                  lang,
                  `${partnerLabel}에 라이브 카메라 4컷이 정상 접수되었습니다. 판정이 완료되면 희귀도 테두리와 경험치가 자동 반영됩니다.`,
                  `4 live camera angles were submitted to ${partnerLabel}. Rarity frames and Atelier XP will update automatically once verified.`
                )}
              </p>
              <div className="ag-cert-field">
                <span className="ag-cert-key">{tx(lang, '접수 번호', 'Order Reference')}</span>
                <span className="ag-cert-mono">{submission.partnerOrderId || submission.submissionUid}</span>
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
          ) : (
            <div className="ag-cert-card" data-auth-cert-verified="true">
              <div className="ag-row-between">
                <div>
                  <div className="ag-cert-key">{garment.brand || 'ATELIER ARCHIVE'}</div>
                  <div className="ag-partner-name">{garment.name}</div>
                </div>
                <span className="ag-pill is-gold">
                  <ShieldCheck size={12} aria-hidden="true" />
                  {submission.status === 'authentic'
                    ? lang === 'en'
                      ? garment.rarity?.tokens?.labelEn || 'Authentic'
                      : garment.rarity?.tokens?.labelKo || '정품 인증'
                    : submission.status}
                </span>
              </div>

              <div className="ag-cert-divider" />

              <div className="ag-row-between">
                <div className="ag-cert-field">
                  <span className="ag-cert-key">{tx(lang, '인증서 코드', 'Certificate Code')}</span>
                  <span className="ag-cert-mono" data-auth-cert-code="true">
                    {submission.certificateCode || submission.submissionUid}
                  </span>
                </div>
                {submission.certificateCode && (
                  <button type="button" className="ag-ghost-btn" onClick={() => void handleCopyCode()}>
                    {copiedCode ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                    <span>{copiedCode ? tx(lang, '복사됨', 'Copied') : tx(lang, '복사', 'Copy')}</span>
                  </button>
                )}
              </div>

              <div className="ag-tier-grid">
                <div className="ag-cert-field">
                  <span className="ag-cert-key">{tx(lang, '감정기관', 'Partner')}</span>
                  <span className="ag-cert-val">{partnerLabel}</span>
                </div>
                <div className="ag-cert-field">
                  <span className="ag-cert-key">{tx(lang, '신뢰도', 'Confidence')}</span>
                  <span className="ag-cert-val">
                    {submission.verdictConfidence != null ? `${submission.verdictConfidence}%` : '—'}
                  </span>
                </div>
              </div>

              {submission.certificateSha256 && (
                <div className="ag-cert-field">
                  <span className="ag-cert-key">SHA-256 Verification Hash</span>
                  <span className="ag-cert-mono">{submission.certificateSha256.slice(0, 32)}…</span>
                </div>
              )}

              {submission.status === 'authentic' && runewordUnlocked && (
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
          )}
        </div>
      </div>
    </div>
  );
}
