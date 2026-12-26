import { useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  type FirstGuideState,
  getFirstGuidePresentation,
} from '../../services/firstGuide.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import './FirstGuideBar.css';

interface FirstGuideBarProps {
  state: FirstGuideState;
  isSample: boolean;
  lang?: string;
  activeTab: string;
  hasCurrentLook: boolean;
  garmentCount?: number;
  onPrimaryAction: () => void;
  onDismiss: () => void;
}

export default function FirstGuideBar({
  state,
  isSample,
  lang = 'ko',
  activeTab,
  hasCurrentLook,
  garmentCount,
  onPrimaryAction,
  onDismiss,
}: FirstGuideBarProps) {
  const presentation = getFirstGuidePresentation({
    state,
    isSample,
    activeTab,
    hasCurrentLook,
    garmentCount,
  });

  const step = presentation?.step ?? null;
  const messageText = presentation
    ? tx(lang, presentation.message.ko, presentation.message.en)
    : '';
  const progressLabel = presentation?.progressLabel ?? '';
  const sampleText = presentation?.sampleLabel
    ? tx(lang, presentation.sampleLabel.ko, presentation.sampleLabel.en)
    : '';

  // Announce step transitions politely without moving focus.
  const prevStepRef = useRef<string | null>(step);
  const barWrapRef = useRef<HTMLDivElement | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  useEffect(() => {
    if (!step) {
      prevStepRef.current = null;
      return;
    }
    if (prevStepRef.current !== null && prevStepRef.current !== step) {
      const prefix = sampleText ? `${sampleText}, ` : '';
      setLiveAnnouncement(`${prefix}${progressLabel}. ${messageText}`);
    }
    prevStepRef.current = step;
  }, [step, progressLabel, messageText, sampleText]);

  // Publish exact rendered strip height so the mobile stage and feedback button yield cleanly
  // even when text wraps at 320px or 130% font scale.
  useEffect(() => {
    const el = barWrapRef.current;
    if (!step || !el || typeof window === 'undefined') return undefined;
    const shell = el.closest('.hig-native-shell') as HTMLElement | null;
    if (!shell) return undefined;

    let active = true;
    const syncStripHeight = () => {
      if (!active) return;
      if (window.innerWidth > 520) {
        shell.style.removeProperty('--first-guide-strip-h');
        return;
      }
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (height > 0) {
        shell.style.setProperty('--first-guide-strip-h', `${height + 16}px`);
      }
    };

    syncStripHeight();
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncStripHeight) : null;
    resizeObserver?.observe(el);
    window.addEventListener('resize', syncStripHeight, { passive: true });
    document.fonts?.ready?.then(syncStripHeight).catch(() => {});

    return () => {
      active = false;
      resizeObserver?.disconnect();
      window.removeEventListener('resize', syncStripHeight);
      shell.style.removeProperty('--first-guide-strip-h');
    };
  }, [step, messageText, sampleText]);

  if (!presentation) {
    return null;
  }

  return (
    <div
      ref={barWrapRef}
      className="fg-bar-wrap"
      data-testid="first-guide-bar"
      data-first-guide-step={presentation.step}
      role="region"
      aria-label={tx(lang, presentation.regionLabel.ko, presentation.regionLabel.en)}
    >
      <span
        className="fg-sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {liveAnnouncement}
      </span>

      <div className="fg-bar">
        <div className="fg-left">
          <div className="fg-meta">
            <span className="fg-progress" data-testid="first-guide-progress">
              {presentation.progressLabel}
            </span>
            {presentation.sampleLabel && (
              <span className="fg-sample-pill" data-testid="first-guide-sample-label">
                {tx(lang, presentation.sampleLabel.ko, presentation.sampleLabel.en)}
              </span>
            )}
          </div>
          <p className="fg-message" data-testid="first-guide-message">
            {messageText}
          </p>
        </div>

        <div className="fg-actions">
          <button
            type="button"
            className="fg-skip-btn"
            data-testid="first-guide-skip-btn"
            onClick={() => {
              triggerHaptic('selection');
              onDismiss();
            }}
          >
            {tx(lang, presentation.skipLabel.ko, presentation.skipLabel.en)}
          </button>
          <button
            type="button"
            className="fg-cta-btn"
            data-testid="first-guide-cta-btn"
            disabled={presentation.ctaDisabled}
            onClick={() => {
              triggerHaptic('selection');
              onPrimaryAction();
            }}
          >
            <span>{tx(lang, presentation.cta.ko, presentation.cta.en)}</span>
            {!presentation.ctaDisabled && <ArrowRight size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </div>
  );
}
