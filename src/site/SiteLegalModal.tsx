import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import {
  MODAL_LAYER_PRIORITY,
  createModalKeydownController,
  restoreFocusSafely,
} from './modalFocusTrap.ts';
import type { LegalDocKind, SiteCopy, SiteLang } from './siteContent.ts';

export interface SiteLegalModalProps {
  readonly doc: LegalDocKind | null;
  readonly copy: SiteCopy['legal'];
  readonly lang: SiteLang;
  readonly onClose: () => void;
}

export default function SiteLegalModal({ doc, copy, lang, onClose }: SiteLegalModalProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const isOpen = doc !== null;

  useEffect(() => {
    if (!isOpen) return undefined;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();

    const keyController = createModalKeydownController({
      priority: MODAL_LAYER_PRIORITY.standard,
      getContainer: () => cardRef.current,
      onEscape: () => onCloseRef.current(),
    });

    window.addEventListener('keydown', keyController.onKeyDown, true);
    return () => {
      keyController.dispose();
      window.removeEventListener('keydown', keyController.onKeyDown, true);
      const savedTrigger = previousFocusRef.current;
      previousFocusRef.current = null;
      restoreFocusSafely(savedTrigger);
    };
  }, [isOpen]);

  if (!doc) return null;

  const title = doc === 'privacy' ? copy.privacyTitle : copy.termsTitle;
  const sections = doc === 'privacy' ? copy.privacySections : copy.termsSections;

  return (
    <div
      className="site-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="site-legal-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={cardRef} className="site-modal-card" tabIndex={-1}>
        <div className="site-modal-head">
          <div>
            <p className="site-modal-meta">{copy.updatedAt}</p>
            <h2 id="site-legal-modal-title" className="site-modal-title">
              {title}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="site-modal-close"
            onClick={onClose}
            aria-label={copy.closeLabel}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <nav
          className="site-modal-links"
          aria-label={lang === 'ko' ? '관련 안내 페이지' : 'Related pages'}
        >
          <a href="/privacy/">{lang === 'ko' ? '앱 개인정보처리방침' : 'App privacy policy'}</a>
          <a href="/support/">{lang === 'ko' ? '지원' : 'Support'}</a>
          <a href="/account-deletion/">{lang === 'ko' ? '계정 삭제' : 'Delete account'}</a>
        </nav>

        <div className="site-modal-body">
          {sections.map((section) => (
            <section key={section.heading} className="site-modal-section">
              <h3>{section.heading}</h3>
              <p>{section.body}</p>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
