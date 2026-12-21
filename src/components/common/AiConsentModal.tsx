import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import type { UserProfile } from '../../contracts/carbonDesignContract.ts';
import { useModalA11y } from '../../hooks/useModalA11y.ts';
import { registerAiConsentPrompt } from '../../services/aiConsentGate.ts';
import { setAiProcessingConsent } from '../../services/aiConsentService.ts';
import { localizeApiMessage } from '../../utils/i18n.ts';
import { AI_CONSENT_COPY, type AiConsentCopyPair } from './aiConsentCopy.ts';
import '../../styles/premiumCbtModal.css';
import './aiConsentModal.css';

function pick(lang: string, pair: AiConsentCopyPair): string {
  return lang === 'en' ? pair.en : pair.ko;
}

export interface AiConsentModalProps {
  open: boolean;
  lang?: string;
  theme?: string;
  saving?: boolean;
  errorMessage?: string | null;
  onAgree: () => void;
  onDecline: () => void;
}

function AiConsentModal({
  open,
  lang = 'ko',
  theme = 'light',
  saving = false,
  errorMessage = null,
  onAgree,
  onDecline,
}: AiConsentModalProps) {
  const sheetRef = useRef<HTMLElement>(null);
  useModalA11y({ open, containerRef: sheetRef, onClose: onDecline, closeDisabled: saving });

  if (!open) return null;

  const node = (
    <div
      className="premium-cbt-backdrop ai-consent-backdrop"
      data-theme={theme === 'dark' ? 'dark' : 'light'}
      data-ai-consent-modal="true"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onDecline();
      }}
    >
      <section
        ref={sheetRef}
        className="premium-cbt-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-consent-modal-title"
        aria-describedby="ai-consent-modal-desc"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="premium-cbt-top">
          <span className="premium-cbt-pill">
            <ShieldCheck size={13} strokeWidth={1.9} aria-hidden="true" />
            {pick(lang, AI_CONSENT_COPY.pill)}
          </span>
          <button
            type="button"
            className="premium-cbt-close"
            onClick={onDecline}
            disabled={saving}
            aria-label={pick(lang, AI_CONSENT_COPY.close)}
          >
            <X size={15} strokeWidth={1.9} />
          </button>
        </div>

        <h2 id="ai-consent-modal-title" className="premium-cbt-title">
          {pick(lang, AI_CONSENT_COPY.title)}
        </h2>
        <p id="ai-consent-modal-desc" className="premium-cbt-desc">
          {pick(lang, AI_CONSENT_COPY.desc)}
        </p>

        <div className="premium-cbt-offer-card ai-consent-card">
          <ul className="ai-consent-list">
            {AI_CONSENT_COPY.sentItems.map((item) => (
              <li key={item.en}>{pick(lang, item)}</li>
            ))}
          </ul>
          <dl className="ai-consent-facts">
            <div>
              <dt>{pick(lang, AI_CONSENT_COPY.recipientLabel)}</dt>
              <dd>{pick(lang, AI_CONSENT_COPY.recipient)}</dd>
            </div>
            <div>
              <dt>{pick(lang, AI_CONSENT_COPY.purposeLabel)}</dt>
              <dd>{pick(lang, AI_CONSENT_COPY.purpose)}</dd>
            </div>
          </dl>
        </div>

        <p className="premium-cbt-desc ai-consent-note">{pick(lang, AI_CONSENT_COPY.declineNote)}</p>

        {errorMessage && (
          <p className="premium-cbt-error" role="alert">
            {errorMessage}
          </p>
        )}

        <div className="premium-cbt-actions">
          <button
            type="button"
            className="premium-cbt-btn-primary"
            data-ai-consent-agree="true"
            disabled={saving}
            onClick={onAgree}
          >
            {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            <span>{pick(lang, saving ? AI_CONSENT_COPY.saving : AI_CONSENT_COPY.agree)}</span>
          </button>
          <button
            type="button"
            className="premium-cbt-btn-secondary"
            data-ai-consent-decline="true"
            disabled={saving}
            onClick={onDecline}
          >
            {pick(lang, AI_CONSENT_COPY.decline)}
          </button>
        </div>
      </section>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(node, document.body);
  }
  return node;
}

export interface AiConsentPromptHostProps {
  lang?: string;
  theme?: string;
  onUserUpdated?: (user: UserProfile) => void;
}

/**
 * Mounted once in App: answers consent requests from the gate (onboarding photo analysis,
 * realistic try-on, and 428 AI_CONSENT_REQUIRED responses) with the modal above.
 */
export default function AiConsentPromptHost({
  lang = 'ko',
  theme = 'light',
  onUserUpdated,
}: AiConsentPromptHostProps) {
  const [resolver, setResolver] = useState<((granted: boolean) => void) | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Mirrors `resolver` so an unmount can still answer "no" (never leave a caller waiting).
  const pendingResolveRef = useRef<((granted: boolean) => void) | null>(null);

  useEffect(() => {
    const unregister = registerAiConsentPrompt((resolve) => {
      pendingResolveRef.current = resolve;
      setErrorMessage(null);
      setSaving(false);
      setResolver(() => resolve);
    });
    return () => {
      unregister();
      pendingResolveRef.current?.(false);
      pendingResolveRef.current = null;
    };
  }, []);

  const finish = (granted: boolean) => {
    resolver?.(granted);
    pendingResolveRef.current = null;
    setResolver(null);
    setSaving(false);
    setErrorMessage(null);
  };

  const handleAgree = async () => {
    if (saving) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const res = await setAiProcessingConsent(true);
      if (res?.user) onUserUpdated?.(res.user);
      finish(true);
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      setSaving(false);
      setErrorMessage(localizeApiMessage(raw, lang) || pick(lang, AI_CONSENT_COPY.saveError));
    }
  };

  return (
    <AiConsentModal
      open={Boolean(resolver)}
      lang={lang}
      theme={theme}
      saving={saving}
      errorMessage={errorMessage}
      onAgree={() => void handleAgree()}
      onDecline={() => finish(false)}
    />
  );
}
