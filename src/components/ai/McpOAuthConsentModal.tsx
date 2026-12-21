import { useRef, useState } from 'react';
import { Check, Plug, ShieldCheck, X } from 'lucide-react';
import { approveMcpOAuthConsent } from '../../services/alwaysOnAiService.ts';
import { tx } from '../../utils/i18n.ts';
import '../../styles/alwaysOnAi.css';
import { useModalA11y } from '../../hooks/useModalA11y.ts';

export interface McpOAuthRequestParams {
  consentRequestId?: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  scope: string;
  state: string;
}

export interface McpOAuthConsentModalProps {
  request: McpOAuthRequestParams | null;
  lang?: 'ko' | 'en';
  onDismiss: () => void;
}

function getSafeRedirectHost(redirectUri: string): string {
  try {
    return new URL(redirectUri).hostname;
  } catch {
    return redirectUri;
  }
}

function isSafeRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password || parsed.hash) return false;
    if (parsed.protocol === 'https:') return true;
    return parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

export default function McpOAuthConsentModal({
  request,
  lang = 'ko',
  onDismiss,
}: McpOAuthConsentModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open: Boolean(request), containerRef: cardRef, onClose: onDismiss, closeDisabled: submitting });

  if (!request) return null;

  const scopes = request.scope.split(/\s+/).filter(Boolean);
  const redirectHost = getSafeRedirectHost(request.redirectUri);

  const handleApprove = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const outcome = await approveMcpOAuthConsent(
        request.consentRequestId
          ? { consentRequestId: request.consentRequestId }
          : {
              clientId: request.clientId,
              redirectUri: request.redirectUri,
              codeChallenge: request.codeChallenge,
              codeChallengeMethod: request.codeChallengeMethod,
              scope: request.scope,
            }
      );
      if (!outcome.ok || !isSafeRedirectUrl(outcome.redirectUri)) {
        setErrorMsg(tx(lang, '승인 주소를 검증하지 못했습니다.', 'Could not verify redirect URL.'));
        return;
      }
      const nextUrl = new URL(outcome.redirectUri);
      nextUrl.searchParams.set('code', outcome.code);
      if (request.state) nextUrl.searchParams.set('state', request.state);
      window.location.assign(nextUrl.toString());
    } catch (err: unknown) {
      setErrorMsg(
        (err as { message?: string })?.message ||
          tx(lang, '연결 승인 중 오류가 발생했습니다.', 'Failed to authorize connector.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="ai-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tx(lang, '외부 AI 앱 옷장 연결 승인', 'Authorize External AI Connector')}
      data-mcp-oauth-consent="true"
    >
      <div className="mcp-consent-card" ref={cardRef}>
        <div className="ai-hub-row-between">
          <span className="ai-hub-title">
            <Plug size={15} aria-hidden="true" />
            {tx(lang, '외부 AI 앱 연결 승인', 'Authorize AI Connector')}
          </span>
          <button
            type="button"
            className="ai-icon-btn"
            aria-label={tx(lang, '닫기', 'Close')}
            onClick={onDismiss}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <p className="ai-hub-desc">
          {tx(
            lang,
            `${request.clientName} (${redirectHost})에서 내 Ainventory 옷장 데이터에 읽기·코디 추천 권한으로 연결하려 합니다.`,
            `${request.clientName} (${redirectHost}) is requesting read and styling access to your Ainventory wardrobe.`
          )}
        </p>

        <div className="mcp-consent-scope-list">
          {scopes.map((sc) => (
            <div key={sc} className="mcp-consent-scope-item">
              <Check size={14} aria-hidden="true" />
              <span>
                {sc === 'closet:read'
                  ? tx(lang, '보유 의류 목록·등급·착용 통계 조회 (읽기 전용)', 'Read owned wardrobe items, grades, and wear stats')
                  : sc === 'closet:style'
                    ? tx(lang, '코디 추천 및 중복 구매 판독 실행', 'Run outfit recommendations and duplicate checks')
                    : sc}
              </span>
            </div>
          ))}
        </div>

        <div className="ai-hub-desc" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={14} aria-hidden="true" />
          <span>
            {tx(
              lang,
              '계정 비밀번호는 공유되지 않으며 설정에서 언제든 연결을 해제할 수 있습니다.',
              'Your password is never shared and you can revoke access anytime in Settings.'
            )}
          </span>
        </div>

        {errorMsg && (
          <p className="ai-exhausted-text" role="alert">
            {errorMsg}
          </p>
        )}

        <div className="mcp-consent-actions">
          <button
            type="button"
            className="ai-hub-btn-ghost"
            style={{ height: 38 }}
            disabled={submitting}
            onClick={onDismiss}
          >
            {tx(lang, '거절', 'Deny')}
          </button>
          <button
            type="button"
            className="ai-hub-btn-primary"
            style={{ height: 38 }}
            disabled={submitting}
            data-mcp-oauth-approve="true"
            onClick={() => void handleApprove()}
          >
            {submitting ? tx(lang, '승인 중…', 'Authorizing…') : tx(lang, '연결 승인', 'Approve')}
          </button>
        </div>
      </div>
    </div>
  );
}
