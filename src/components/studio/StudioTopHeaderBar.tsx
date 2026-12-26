import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { Moon, Store, Sun } from 'lucide-react';
import { tx } from '../../utils/i18n.ts';
import AppHeaderBrand from '../common/AppHeaderBrand.tsx';
import { TopRightUtilityActions } from '../common/AppUI.jsx';
import { prefetchStoreModal } from '../gacha/storeModalLoader.ts';

interface TopRightUtilityAdapterProps {
  readonly skinProfile?: Record<string, unknown> | null;
  readonly lang?: string;
  readonly onOpenProfile?: (tabHint?: string) => void;
  readonly onOpenAccount?: () => void;
}

const TopRightUtilityActionsAdapter =
  TopRightUtilityActions as unknown as ComponentType<TopRightUtilityAdapterProps>;

export interface StudioTopHeaderBarProps {
  readonly theme?: 'light' | 'dark' | string;
  readonly lang?: 'ko' | 'en' | string;
  readonly skinProfile?: Record<string, unknown> | null;
  readonly freeDailyDrawAvailable: boolean;
  readonly showFreeDrawBubble: boolean;
  readonly onToggleTheme?: () => void;
  readonly onOpenStore: () => void;
  readonly onOpenProfile?: (tabHint?: string) => void;
  readonly onOpenAccount?: () => void;
}

function ThemeToggleButton(props: {
  readonly theme: string;
  readonly lang: string;
  readonly onToggleTheme: () => void;
}) {
  const { theme, lang, onToggleTheme } = props;
  return (
    <button
      type="button"
      data-outfit-theme-toggle="true"
      className="hig-circle-icon-btn is-subtle"
      onClick={onToggleTheme}
      aria-label={
        theme === 'dark'
          ? tx(lang, '라이트 모드로 전환', 'Switch to Light Mode')
          : tx(lang, '다크 모드로 전환', 'Switch to Dark Mode')
      }
    >
      {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

function StoreHeaderControl(props: {
  readonly lang: string;
  readonly freeDailyDrawAvailable: boolean;
  readonly showFreeDrawBubble: boolean;
  readonly onOpenStore: () => void;
}) {
  const { lang, freeDailyDrawAvailable, showFreeDrawBubble, onOpenStore } = props;
  const bubbleRef = useRef<HTMLButtonElement | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [blockedByStage, setBlockedByStage] = useState(false);
  const blockedByStageRef = useRef(false);
  const shouldShowBubble = showFreeDrawBubble && !dismissed;
  const bubbleVisible = shouldShowBubble && !blockedByStage;

  useEffect(() => {
    blockedByStageRef.current = blockedByStage;
  }, [blockedByStage]);

  useLayoutEffect(() => {
    if (!shouldShowBubble || typeof document === 'undefined' || typeof window === 'undefined') {
      blockedByStageRef.current = false;
      setBlockedByStage(false);
      return undefined;
    }

    const setBlocked = (next: boolean) => {
      if (blockedByStageRef.current === next) return;
      blockedByStageRef.current = next;
      setBlockedByStage(next);
    };

    const checkOverlap = () => {
      const bubbleEl = bubbleRef.current;
      if (!bubbleEl) return;
      const br = bubbleEl.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0) return;

      const controls = document.querySelectorAll(
        '#studio-25d-canvas button, #studio-25d-canvas input, #studio-25d-canvas select, #studio-25d-canvas textarea, #studio-25d-canvas a[href], #studio-25d-canvas [role="button"]'
      );
      for (const el of controls) {
        if (!(el instanceof HTMLElement)) continue;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number.parseFloat(st.opacity || '1') <= 0.02) {
          continue;
        }
        const cr = el.getBoundingClientRect();
        if (cr.width <= 0 || cr.height <= 0) continue;
        // When hidden, the :has([data-store-free-draw-bubble='true']) gap is inactive; account for it so we can unblock cleanly.
        const shiftY = blockedByStageRef.current
          ? el.closest('.studio-stage-top-hud, .studio-top-left-vton-utility-stack, .studio-worn-slots-dock-shell')
            ? 12
            : 4
          : 0;
        if (
          Math.min(br.right, cr.right) - Math.max(br.left, cr.left) > 1 &&
          Math.min(br.bottom, cr.bottom + shiftY) - Math.max(br.top, cr.top + shiftY) > 1
        ) {
          setBlocked(true);
          return;
        }
      }
      setBlocked(false);
    };

    let rafId = 0;
    const scheduleCheck = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        checkOverlap();
      });
    };

    checkOverlap();
    scheduleCheck();

    const stageEl = document.getElementById('studio-25d-canvas');
    const topBarEl = document.getElementById('hig-top-bar');
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleCheck) : null;
    if (ro) {
      if (stageEl) ro.observe(stageEl);
      if (topBarEl) ro.observe(topBarEl);
      if (bubbleRef.current) ro.observe(bubbleRef.current);
    }
    const mo = typeof MutationObserver === 'function' && stageEl ? new MutationObserver(scheduleCheck) : null;
    if (mo && stageEl) {
      mo.observe(stageEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          'class',
          'style',
          'data-stage-view',
          'data-angle-dock-visible',
          'data-has-status-capsule',
          'data-has-top-banner',
          'data-lookbook-overlay',
        ],
      });
    }
    stageEl?.addEventListener('transitionend', scheduleCheck);
    window.addEventListener('resize', scheduleCheck, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      mo?.disconnect();
      stageEl?.removeEventListener('transitionend', scheduleCheck);
      window.removeEventListener('resize', scheduleCheck);
    };
  }, [shouldShowBubble]);

  return (
    <div className="store-header-btn-wrap">
      <button
        type="button"
        data-open-store-btn="true"
        className={`hig-circle-icon-btn is-subtle store-header-btn ${
          freeDailyDrawAvailable ? 'has-free-draw' : ''
        }`.trim()}
        onPointerEnter={prefetchStoreModal}
        onFocus={prefetchStoreModal}
        onClick={onOpenStore}
        title={tx(lang, '배경 스토어', 'Backdrop Store')}
        aria-label={tx(lang, '배경 스토어 열기', 'Open Backdrop Store')}
      >
        <Store size={17} />
        {freeDailyDrawAvailable && <span className="store-header-dot" aria-hidden="true" />}
      </button>

      {shouldShowBubble && (
        <button
          ref={bubbleRef}
          type="button"
          data-store-free-draw-bubble={bubbleVisible ? 'true' : 'false'}
          className="store-free-draw-bubble"
          aria-hidden={bubbleVisible ? undefined : true}
          tabIndex={bubbleVisible ? undefined : -1}
          style={bubbleVisible ? undefined : { visibility: 'hidden', pointerEvents: 'none' }}
          onClick={() => {
            setDismissed(true);
            onOpenStore();
          }}
        >
          <span>{tx(lang, '오늘의 무료 뽑기 상품이 남았어요!', 'Free daily draw left!')}</span>
        </button>
      )}
    </div>
  );
}

export default function StudioTopHeaderBar(props: StudioTopHeaderBarProps) {
  const {
    theme = 'light',
    lang = 'ko',
    skinProfile,
    freeDailyDrawAvailable,
    showFreeDrawBubble,
    onToggleTheme,
    onOpenStore,
    onOpenProfile,
    onOpenAccount,
  } = props;
  return (
    <header id="hig-top-bar" className="hig-top-bar atelier-top-bar">
      <div className="hig-top-bar-left">
        {onToggleTheme && (
          <ThemeToggleButton theme={theme} lang={lang} onToggleTheme={onToggleTheme} />
        )}
        <StoreHeaderControl
          lang={lang}
          freeDailyDrawAvailable={freeDailyDrawAvailable}
          showFreeDrawBubble={showFreeDrawBubble}
          onOpenStore={onOpenStore}
        />
      </div>

      <div className="hig-top-bar-titles">
        <h1 className="sr-only">{tx(lang, '코디', 'Outfits')}</h1>
        <AppHeaderBrand effectiveTheme={theme} lang={lang} />
      </div>

      <div className="hig-top-bar-actions">
        <TopRightUtilityActionsAdapter
          skinProfile={skinProfile}
          lang={lang}
          onOpenProfile={onOpenProfile}
          onOpenAccount={onOpenAccount}
        />
      </div>
    </header>
  );
}
