import React, { useEffect, useState } from 'react';
import type { ChairmanCommandResult } from './chairmanCommandResult';
import {
  CHAIRMAN_DIRECTIVE_MAX_LENGTH,
  getCommandStatusPresentation,
} from './devHqHelpers';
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
  }) => Promise<ChairmanCommandResult>;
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
  const [statusMsg, setStatusMsg] = useState<ChairmanCommandResult | null>(null);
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
  const registered = chairmanLedger?.secretsReadiness.registeredTotal ?? '–';
  const pending = chairmanLedger?.secretsReadiness.pendingTotal ?? '–';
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
    setStatusMsg(res);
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
                  ? '의장 권한 활성'
                  : 'CHAIRMAN ACCESS ACTIVE'
                : isKo
                  ? '의장 전용 접근'
                  : 'CHAIRMAN ACCESS'}
            </div>
            <h2 id="devhq-modal-heading" className="devhq-modal-title">
              {chairmanAuthenticated
                ? isKo
                  ? 'Raymond Moon 의장 관제실'
                  : 'Chairman Raymond Moon Console'
                : isKo
                  ? '의장 로그인'
                  : 'Chairman Sign-In'}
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
                ? '공개 화면에서는 사옥 현황과 공개 지표만 볼 수 있습니다. 내부 회의록과 재무 원장, 지시 기능은 의장 인증 후 열립니다.'
                : 'Public view shows floor activity and public metrics only. Internal minutes, financial ledgers, and executive directives unlock after sign-in.'}
            </p>

            <a
              href="/api/auth/google/start?returnTo=/dev-office"
              className="devhq-primary-cta"
              data-devhq-oauth-login="google"
            >
              {isKo
                ? 'Google 의장 계정으로 로그인 (raymond@ainvtry.com)'
                : 'Sign in with Google (raymond@ainvtry.com)'}
            </a>

            <form onSubmit={handleTokenSubmit} className="devhq-token-form">
              <label className="devhq-label" htmlFor="devhq-token-input">
                {isKo ? '비상 보안 토큰으로 로그인' : 'Sign in with emergency token'}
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
                      ? `등록 ${registered} / 대기 ${pending}`
                      : `Registered ${registered} / Pending ${pending}`}
                  </strong>
                </div>
                {chairmanLedger.geminiSpend && (
                  <div className="devhq-kpi-box devhq-kpi-box--wide" data-devhq-gemini-spend={chairmanLedger.geminiSpend.status}>
                    <span className="devhq-kpi-label">
                      {isKo
                        ? `Gemini 이번 달 비용 (추정, ${chairmanLedger.geminiSpend.month})`
                        : `Gemini spend this month (est., ${chairmanLedger.geminiSpend.month})`}
                    </span>
                    <strong className="devhq-kpi-val">
                      ${chairmanLedger.geminiSpend.costUsd.toFixed(2)} / ${chairmanLedger.geminiSpend.capUsd.toFixed(0)} ·{' '}
                      {chairmanLedger.geminiSpend.pctOfCap}%
                      {chairmanLedger.geminiSpend.status === 'over'
                        ? isKo
                          ? ' · 상한 도달'
                          : ' · cap reached'
                        : chairmanLedger.geminiSpend.status === 'warn'
                          ? isKo
                            ? ' · 80% 경고'
                            : ' · 80% warning'
                          : ''}
                    </strong>
                  </div>
                )}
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
                  <option value="ALL_WINGS">{isKo ? '전사 임직원' : 'All Teams'}</option>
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
                maxLength={CHAIRMAN_DIRECTIVE_MAX_LENGTH}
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
              {statusMsg && (() => {
                const presentation = getCommandStatusPresentation(statusMsg);
                return (
                  <>
                    <div className={presentation.className} role={presentation.role}>
                      {statusMsg.message}
                    </div>
                    {statusMsg.ok && statusMsg.mailProblem ? (
                      <div className="devhq-error-text" role="alert" data-devhq-mail-problem="true">
                        {statusMsg.mailProblem}
                      </div>
                    ) : null}
                  </>
                );
              })()}
            </form>

            <div className="devhq-minutes-list">
              <div className="devhq-label">
                {isKo ? '회의록 원장 (감사 확인 전 초안 포함)' : 'Minutes Ledger (includes unaudited drafts)'}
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
