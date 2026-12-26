import { tx } from '../../utils/i18n.ts';
import { AI_CONSENT_REFUSED_COPY } from '../common/aiConsentCopy.ts';

export function getClosetAiConsentNotice(lang: 'ko' | 'en'): string {
  return tx(lang, AI_CONSENT_REFUSED_COPY.closetChat.ko, AI_CONSENT_REFUSED_COPY.closetChat.en);
}

export interface ClosetAiConsentNoticeProps {
  readonly message: string | null;
  readonly compact?: boolean;
}

export default function ClosetAiConsentNotice({
  message,
  compact = false,
}: ClosetAiConsentNoticeProps) {
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-closet-ai-consent-notice="true"
      style={
        compact
          ? {
              padding: '8px 12px',
              fontSize: '0.78rem',
              lineHeight: 1.45,
              color: 'var(--atelier-text-secondary, inherit)',
              borderBottom: '1px solid var(--atelier-border-subtle, rgba(128,128,128,0.2))',
            }
          : {
              margin: '0 12px 8px',
              padding: '10px 12px',
              borderRadius: 12,
              fontSize: '0.8125rem',
              lineHeight: 1.45,
              color: 'var(--atelier-text-secondary, inherit)',
              background: 'var(--atelier-surface-2, rgba(128,128,128,0.08))',
              border: '1px solid var(--atelier-border-subtle, rgba(128,128,128,0.22))',
            }
      }
    >
      {message}
    </div>
  );
}
