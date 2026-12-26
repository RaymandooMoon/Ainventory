import { useEffect, useRef, useState } from 'react';
import { Check, Copy, LogIn, Mail, ShieldAlert, Sparkles, X } from 'lucide-react';
import {
  buildAdminInquiryMailto,
  getPermissionDisplayMeta,
  resolveSafeAdminEmail,
} from '../utils/accessControl.ts';
import { isLiveAppEmbedSession, isSiteDemoUser } from '../utils/api.ts';
import { tx } from '../utils/i18n.ts';
import { useModalA11y } from '../hooks/useModalA11y.ts';

/**
 * Global Permission Denied Popup:
 * - Triggered whenever a user clicks a restricted menu tab or restricted menu button,
 *   or receives an HTTP 403 PERMISSION_DENIED response from the server.
 * - For sample/demo accounts, shows a sign-up notice with a sign-in button instead of
 *   "Access Denied" and admin contact details.
 */
export default function PermissionDeniedModal({
  open,
  detail,
  user,
  lang = 'ko',
  onSignIn = undefined,
  onClose,
}) {
  const [copied, setCopied] = useState(false);
  const cardRef = useRef(null);
  useModalA11y({ open: Boolean(open), containerRef: cardRef, onClose });

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

  if (!open) return null;

  const isEn = lang === 'en';
  const isSampleAccount = Boolean(user?.isSampleDemo || isSiteDemoUser(user));
  const canOfferSignIn = Boolean(onSignIn) && !isLiveAppEmbedSession();
  const adminEmail = resolveSafeAdminEmail(detail?.adminContactEmail || user?.adminContactEmail);
  const fallbackMeta = getPermissionDisplayMeta(detail?.permissionCode);
  const featureLabel = isEn
    ? detail?.featureLabelEn || fallbackMeta.labelEn
    : detail?.featureLabelKo || fallbackMeta.labelKo;

  const mailtoHref = buildAdminInquiryMailto({
    adminEmail,
    username: detail?.username || user?.username || null,
    featureLabel,
    permissionCode: detail?.permissionCode,
    lang,
  });

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard?.writeText(adminEmail);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be restricted inside sandboxed iframe
    }
  };

  // 샘플 계정에서는 권한 오류 대신 회원가입 후 이용 안내 문구를 표시합니다.
  const modalTitle = isSampleAccount
    ? tx(lang, '회원가입 후 이용할 수 있습니다.', 'Available after sign-up')
    : tx(lang, '권한이 없습니다.', 'Access Denied');

  const modalMessage = isSampleAccount
    ? detail?.sampleMessage ||
      tx(
        lang,
        `‘${featureLabel}’ 기능은 회원가입 후 이용할 수 있습니다. 지금 로그인하거나 가입해 내 옷장을 시작해 보세요.`,
        `"${featureLabel}" works after sign-up. Sign in or create an account to use it with your own closet.`
      )
    : detail?.message ||
      tx(
        lang,
        `‘${featureLabel}’ 항목에 대한 접근 권한이 없습니다. 권한 부여가 필요하시면 관리자(Admin)에게 이메일로 문의해 주세요.`,
        `You do not have permission to access "${featureLabel}". Please contact the administrator by email to request access.`
      );

  return (
    <div
      className="perm-denied-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="permission-denied-title"
      data-permission-denied-modal="true"
      data-sample-signup-notice={isSampleAccount ? 'true' : 'false'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="perm-denied-card" ref={cardRef}>
        <div className="perm-denied-header">
          <div className="perm-denied-title-group">
            <span className="perm-denied-icon-box">
              {isSampleAccount ? (
                <Sparkles size={20} strokeWidth={2.1} aria-hidden="true" />
              ) : (
                <ShieldAlert size={20} strokeWidth={2.1} aria-hidden="true" />
              )}
            </span>
            <div>
              <h2 id="permission-denied-title" className="perm-denied-title">
                {modalTitle}
              </h2>
              <p className="perm-denied-feature">{featureLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tx(lang, '닫기', 'Close')}
            className="perm-denied-close-x"
          >
            <X size={16} />
          </button>
        </div>

        <div className="perm-denied-body">
          <p className="perm-denied-message">{modalMessage}</p>

          {!isSampleAccount && (
            <div className="perm-denied-contact-box">
              <div className="perm-denied-contact-label">
                {tx(lang, '관리자(Admin) 권한 문의', 'Contact Admin for Access')}
              </div>
              <a
                href={mailtoHref}
                data-admin-contact-email-link="true"
                className="perm-denied-mailto-link"
              >
                <span className="perm-denied-mailto-left">
                  <Mail size={15} strokeWidth={2.2} aria-hidden="true" />
                  <span className="perm-denied-mailto-addr">{adminEmail}</span>
                </span>
                <span className="perm-denied-mailto-cta">
                  {tx(lang, '메일 보내기 →', 'Email Admin →')}
                </span>
              </a>

              <button type="button" onClick={handleCopyEmail} className="perm-denied-copy-btn">
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>
                  {copied
                    ? tx(lang, '관리자 이메일이 복사되었습니다', 'Admin email copied')
                    : tx(lang, '관리자 이메일 주소 복사', 'Copy admin email address')}
                </span>
              </button>
            </div>
          )}
        </div>

        <div
          className="perm-denied-footer"
          style={isSampleAccount && canOfferSignIn ? { display: 'flex', gap: 8, justifyContent: 'flex-end' } : undefined}
        >
          {isSampleAccount && canOfferSignIn ? (
            <>
              <button
                type="button"
                data-permission-denied-close="true"
                onClick={onClose}
                className="btn btn-secondary btn-sm"
                style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
              >
                {tx(lang, '닫기', 'Close')}
              </button>
              <button
                type="button"
                data-permission-denied-signin="true"
                onClick={() => {
                  onClose?.();
                  onSignIn?.();
                }}
                className="perm-denied-ok-btn"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <LogIn size={14} aria-hidden="true" />
                <span>{tx(lang, '로그인 · 회원가입', 'Sign In')}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              data-permission-denied-close="true"
              onClick={onClose}
              className="perm-denied-ok-btn"
            >
              {tx(lang, '확인', 'OK')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
