import React, { useEffect, useState } from 'react';
import type {
  DevHqChairmanLedgerDto,
  DevHqLocale,
  DevHqMinutesItemDto,
} from './devHqTypes';

interface ChairmanCommandModalProps {
  open: boolean;
  onClose: () => void;
  locale: DevHqLocale;
  chairmanAuthenticated: boolean;
  chairmanLedger?: DevHqChairmanLedgerDto;
  minutes: DevHqMinutesItemDto[];
  chairmanToken: string;
  onApplyChairmanToken: (token: string) => Promise<boolean>;
  onDispatchCommand: (payload: {
    targetWing: string;
    directive: string;
    reportChannel: 'CEO_DIRECT_REPORT' | 'ALL_HANDS_MINUTES_REPORT';
    sendEmailNow: boolean;
  }) => Promise<{ ok: boolean; message: string }>;
}

export const ChairmanCommandModal: React.FC<ChairmanCommandModalProps> = ({
  open,
  onClose,
  locale,
  chairmanAuthenticated,
  chairmanLedger,
  minutes,
  chairmanToken,
  onApplyChairmanToken,
  onDispatchCommand,
}) => {
  const [tokenInput, setTokenInput] = useState(chairmanToken);
  const [authError, setAuthError] = useState<string | null>(null);
  const [targetWing, setTargetWing] = useState('ALL_WINGS');
  const [directive, setDirective] = useState('');
  const [reportChannel, setReportChannel] = useState<
    'CEO_DIRECT_REPORT' | 'ALL_HANDS_MINUTES_REPORT'
  >('CEO_DIRECT_REPORT');
  const [sendEmailNow, setSendEmailNow] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  const isKo = locale === 'ko';

  const handleTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setSubmitting(true);
    const unlocked = await onApplyChairmanToken(tokenInput.trim());
    setSubmitting(false);
    if (!unlocked) {
      setAuthError(
        isKo
          ? '유효하지 않은 의장 토큰입니다. Google 의장 계정 로그인을 권장합니다.'
          : 'Invalid Chairman token. Google OAuth sign-in is recommended.'
      );
    }
  };

  const handleDirectiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directive.trim()) return;
    setSubmitting(true);
    setStatusMsg(null);
    const res = await onDispatchCommand({
      targetWing,
      directive: directive.trim(),
      reportChannel,
      sendEmailNow,
    });
    setSubmitting(false);
    setStatusMsg(res.message);
    if (res.ok) {
      setDirective('');
    }
  };

  return (
    <div
      className="devhq-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="devhq-modal-heading"
      data-devhq-modal="chairman"
      onClick={onClose}
    >
      <div className="devhq-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="devhq-modal-header">
          <div>
            <div className="devhq-kicker">
              {chairmanAuthenticated
                ? isKo
                  ? '2계층 잠금 해제 · USCPA / CISA 관제'
                  : 'TIER 2 UNLOCKED · USCPA / CISA COMMAND'
                : isKo
                  ? 'CISA 2계층 접근 통제'
                  : 'CISA DUAL-TIER ACCESS GATE'}
            </div>
            <h2 id="devhq-modal-heading" className="devhq-modal-title">
              {chairmanAuthenticated
                ? isKo
                  ? 'Byungoh Moon 의장 전용 관제실'
                  : 'Chairman Byungoh Moon Command Console'
                : isKo
                  ? '의장 전용 관제 로그인'
                  : 'Chairman Exclusive Authentication'}
            </h2>
          </div>
          <button
            type="button"
            className="devhq-ghost-btn"
            onClick={onClose}
            aria-label={isKo ? '닫기' : 'Close'}
          >
            ✕
          </button>
        </div>

        {!chairmanAuthenticated ? (
          <div className="devhq-modal-body">
            <p className="devhq-muted-p">
              {isKo
                ? '외부 투자자 보호 모드에서는 실시간 사옥 시뮬레이션과 공개 품질 지표만 열람되며, 비공개 회의록 전문 · USCPA 재무 원장 · 2채널 이메일 지시 창은 의장 인증을 마친 뒤에만 서버에서 불러옵니다.'
                : 'In Public Investor View, raw financial figures, full internal minutes, and directive controls remain withheld server-side until Chairman authentication.'}
            </p>

            <a
              href="/api/auth/google/start?returnTo=/dev"
              className="devhq-primary-cta"
              data-devhq-oauth-login="google"
            >
              {isKo
                ? 'Google 의장 계정으로 인증 (raymond@ainvtry.com)'
                : 'Verify with Chairman Google OAuth (raymond@ainvtry.com)'}
            </a>

            <form onSubmit={handleTokenSubmit} className="devhq-token-form">
              <label className="devhq-label" htmlFor="devhq-token-input">
                {isKo ? '또는 의장 비상 보안 토큰 입력' : 'Or enter emergency Chairman token'}
              </label>
              <div className="devhq-row-gap">
                <input
                  id="devhq-token-input"
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder={isKo ? '32자 이상 비상 보안 토큰' : '32+ char emergency token'}
                  className="devhq-input"
                  autoComplete="off"
                />
                <button type="submit" className="devhq-secondary-btn" disabled={submitting}>
                  {isKo ? '잠금 해제' : 'Unlock'}
                </button>
              </div>
              {authError && (
                <div className="devhq-error-text" role="alert">
                  {authError}
                </div>
              )}
            </form>
          </div>
        ) : (
          <div className="devhq-modal-body" data-devhq-tier2-unlocked="true">
            {chairmanLedger && (
              <div className="devhq-kpi-grid">
                <div className="devhq-kpi-box">
                  <span className="devhq-kpi-label">
                    {isKo ? 'USCPA 공헌이익 방어선' : 'USCPA Margin Guard'}
                  </span>
                  <strong className="devhq-kpi-val">
                    {chairmanLedger.uscpaMarginGuardTargetPct}%+
                  </strong>
                </div>
                <div className="devhq-kpi-box">
                  <span className="devhq-kpi-label">
                    {isKo ? '월간/연간 월환산 실수취' : 'Net Plan Receipt (KRW)'}
                  </span>
                  <strong className="devhq-kpi-val">
                    ₩{chairmanLedger.proMonthlyPlanNetEstimateKrw.toLocaleString()} / ₩
                    {chairmanLedger.proYearlyMonthlyEqNetEstimateKrw.toLocaleString()}
                  </strong>
                </div>
                <div className="devhq-kpi-box">
                  <span className="devhq-kpi-label">
                    {isKo ? '운영 시크릿 등록 현황' : 'Prod Secrets Readiness'}
                  </span>
                  <strong className="devhq-kpi-val">
                    {isKo
                      ? `${chairmanLedger.secretsReadiness.registeredTotal}건 등록 / ${chairmanLedger.secretsReadiness.pendingTotal}건 대기`
                      : `${chairmanLedger.secretsReadiness.registeredTotal} Reg / ${chairmanLedger.secretsReadiness.pendingTotal} Pend`}
                  </strong>
                </div>
              </div>
            )}

            <form onSubmit={handleDirectiveSubmit} className="devhq-command-form">
              <div className="devhq-label">
                {isKo
                  ? '사옥 실시간 지시 및 2채널 이메일 보고'
                  : 'Issue Live HQ Directive & 2-Channel Email Report'}
              </div>
              <div className="devhq-row-gap">
                <select
                  value={targetWing}
                  onChange={(e) => setTargetWing(e.target.value)}
                  className="devhq-select"
                  aria-label={isKo ? '지시 대상 부문 선택' : 'Select target wing'}
                >
                  <option value="ALL_WINGS">{isKo ? '전사 (18.0x 소집)' : 'All Wings (18.0x)'}</option>
                  <option value="CTO_WING">{isKo ? 'CTO 프로덕트 6부서' : 'CTO Product 6'}</option>
                  <option value="CEO_DIRECT">{isKo ? 'CEO 경영 · 재무 4부서' : 'CEO Corporate 4'}</option>
                  <option value="ARO_WING">{isKo ? 'ARO 인사 · 감찰 3부서' : 'ARO Audit 3'}</option>
                </select>
                <select
                  value={reportChannel}
                  onChange={(e) =>
                    setReportChannel(
                      e.target.value as 'CEO_DIRECT_REPORT' | 'ALL_HANDS_MINUTES_REPORT'
                    )
                  }
                  className="devhq-select"
                  aria-label={isKo ? '보고 채널 선택' : 'Select report channel'}
                >
                  <option value="CEO_DIRECT_REPORT">
                    {isKo ? '[iNVTRY CEO 직보]' : '[iNVTRY CEO Direct Report]'}
                  </option>
                  <option value="ALL_HANDS_MINUTES_REPORT">
                    {isKo ? '[iNVTRY 전사 회의록]' : '[iNVTRY All-Hands Minutes]'}
                  </option>
                </select>
              </div>

              <textarea
                rows={2}
                value={directive}
                onChange={(e) => setDirective(e.target.value)}
                aria-label={isKo ? '의장 지시사항 입력' : 'Chairman directive input'}
                placeholder={
                  isKo
                    ? '예: 세탁 · 리셀 B2B 파일럿 공헌이익률을 재무부와 ARO가 함께 검산해 보고하세요.'
                    : 'Enter executive directive for immediate boardroom simulation & report...'
                }
                className="devhq-textarea"
              />

              <div className="devhq-row-between">
                <label className="devhq-checkbox-label">
                  <input
                    type="checkbox"
                    checked={sendEmailNow}
                    onChange={(e) => setSendEmailNow(e.target.checked)}
                  />
                  <span>
                    {isKo
                      ? 'raymond@ainvtry.com으로 즉시 보고 메일 발송'
                      : 'Dispatch email report immediately'}
                  </span>
                </label>
                <button
                  type="submit"
                  className="devhq-primary-btn"
                  disabled={submitting || !directive.trim()}
                >
                  {isKo ? '지시 전달 및 실행' : 'Dispatch Directive'}
                </button>
              </div>
              {statusMsg && (
                <div className="devhq-ok-text" role="status">
                  {statusMsg}
                </div>
              )}
            </form>

            <div className="devhq-minutes-list">
              <div className="devhq-label">
                {isKo ? '공식 회의록 원장 (ARO 감찰 완료)' : 'Audited All-Hands Minutes Ledger'}
              </div>
              {minutes.map((m) => (
                <div key={m.minutesId} className="devhq-minutes-item">
                  <div className="devhq-minutes-meta">
                    <strong>{m.minutesId}</strong> · {m.auditingOfficer}
                  </div>
                  <div className="devhq-minutes-summary">
                    {isKo ? m.publicSummaryKo : m.publicSummaryEn}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
