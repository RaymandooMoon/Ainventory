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
  const lastFixedBottomRef = useRef<number>(86);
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

  // Publish exact rendered strip height and stage reserve so the mobile stage and feedback button
  // leave at least 12px above the guide bar even when text wraps at 320px or 130% font scale;
  // switch to inline flow on short windows where clamping the stage to 260px would overlap it.
  useEffect(() => {
    const el = barWrapRef.current;
    if (!step || !el || typeof window === 'undefined') return undefined;
    const shell = el.closest('.hig-native-shell') as HTMLElement | null;
    if (!shell) return undefined;

    let active = true;
    let observedBanner: Element | null = null;
    const syncStripHeight = () => {
      if (!active) return;
      if (window.innerWidth > 520) {
        shell.style.removeProperty('--first-guide-strip-h');
        shell.style.removeProperty('--first-guide-stage-reserve');
        shell.style.removeProperty('--first-guide-inline-bottom-pad');
        shell.removeAttribute('data-first-guide-flow');
        return;
      }
      const tabBar = document.querySelector<HTMLElement>('#floating-glass-tabbar');
      if (tabBar) {
        const tabRect = tabBar.getBoundingClientRect();
        if (tabRect.height > 0 && tabRect.top > 0) {
          shell.style.setProperty(
            '--first-guide-inline-bottom-pad',
            `${Math.ceil(window.innerHeight - tabRect.top) + 12}px`
          );
        }
      }
      const barRect = el.getBoundingClientRect();
      const height = Math.ceil(barRect.height);
      if (height > 0) {
        const stripTotal = height + 16;
        const isInline = shell.getAttribute('data-first-guide-flow') === 'inline';
        if (!isInline) {
          const measuredBottom = Math.ceil(window.innerHeight - barRect.bottom);
          if (measuredBottom >= 74) {
            lastFixedBottomRef.current = measuredBottom;
          }
        }
        const fixedBottom = lastFixedBottomRef.current;
        const bannerEl = shell.querySelector('.ob-resume-banner-wrap');
        if (bannerEl !== observedBanner && resizeObserver) {
          if (observedBanner) resizeObserver.unobserve(observedBanner);
          if (bannerEl) resizeObserver.observe(bannerEl);
          observedBanner = bannerEl;
        }
        const stageEl = shell.querySelector<HTMLElement>('#studio-25d-canvas');
        const shellTop = shell.getBoundingClientRect().top;
        const topChrome = stageEl
          ? Math.max(0, Math.ceil(stageEl.getBoundingClientRect().top - shellTop))
          : bannerEl
            ? 176
            : 72;
        const neededReserve = topChrome + fixedBottom + height + 12;
        const viewH = Math.min(
          window.innerHeight,
          window.visualViewport?.height || window.innerHeight
        );
        shell.style.setProperty('--first-guide-strip-h', `${stripTotal}px`);
        if (viewH - neededReserve < 260) {
          shell.setAttribute('data-first-guide-flow', 'inline');
          shell.style.removeProperty('--first-guide-stage-reserve');
        } else {
          shell.removeAttribute('data-first-guide-flow');
          shell.style.setProperty('--first-guide-stage-reserve', `${neededReserve}px`);
        }
      }
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncStripHeight) : null;
    resizeObserver?.observe(el);
    syncStripHeight();
    const mainViewport = shell.querySelector('.hig-native-viewport');
    const bannerObserver =
      mainViewport && typeof MutationObserver !== 'undefined'
        ? new MutationObserver(syncStripHeight)
        : null;
    if (mainViewport && bannerObserver) {
      bannerObserver.observe(mainViewport, { childList: true });
    }
    window.addEventListener('resize', syncStripHeight, { passive: true });
    window.visualViewport?.addEventListener('resize', syncStripHeight, { passive: true });
    document.fonts?.ready?.then(syncStripHeight).catch(() => {});

    return () => {
      active = false;
      resizeObserver?.disconnect();
      bannerObserver?.disconnect();
      window.removeEventListener('resize', syncStripHeight);
      window.visualViewport?.removeEventListener('resize', syncStripHeight);
      shell.style.removeProperty('--first-guide-strip-h');
      shell.style.removeProperty('--first-guide-stage-reserve');
      shell.style.removeProperty('--first-guide-inline-bottom-pad');
      shell.removeAttribute('data-first-guide-flow');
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
