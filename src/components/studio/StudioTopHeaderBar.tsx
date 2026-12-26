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
  const bubbleVisible = showFreeDrawBubble && !dismissed && !blockedByStage;

  useEffect(() => {
    if (!bubbleVisible || typeof window === 'undefined') return undefined;
    const dismiss = () => setDismissed(true);
    const timerId = window.setTimeout(dismiss, 6000);
    window.addEventListener('pointerdown', dismiss, { once: true, capture: true });
    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('pointerdown', dismiss, { capture: true });
    };
  }, [bubbleVisible]);

  useLayoutEffect(() => {
    if (!bubbleVisible || typeof document === 'undefined' || typeof window === 'undefined') {
      return undefined;
    }
    const checkOverlap = () => {
      if (document.querySelector('[data-flatlay-save-bar="true"]')) {
        setBlockedByStage(true);
        return;
      }
      const bubbleEl = bubbleRef.current;
      if (!bubbleEl) return;
      const br = bubbleEl.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0) return;
      const controls = document.querySelectorAll(
        '#studio-25d-canvas button, #studio-25d-canvas input, #studio-25d-canvas a[href]'
      );
      for (const el of controls) {
        if (!(el instanceof HTMLElement)) continue;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number.parseFloat(st.opacity || '1') <= 0.02) {
          continue;
        }
        const cr = el.getBoundingClientRect();
        if (cr.width <= 0 || cr.height <= 0) continue;
        if (
          Math.min(br.right, cr.right) - Math.max(br.left, cr.left) > 1 &&
          Math.min(br.bottom, cr.bottom) - Math.max(br.top, cr.top) > 1
        ) {
          setBlockedByStage(true);
          return;
        }
      }
    };
    checkOverlap();
    const rafId = window.requestAnimationFrame(checkOverlap);
    window.addEventListener('resize', checkOverlap, { passive: true });
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', checkOverlap);
    };
  }, [bubbleVisible]);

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

      {bubbleVisible && (
        <button
          ref={bubbleRef}
          type="button"
          data-store-free-draw-bubble="true"
          className="store-free-draw-bubble"
          onClick={onOpenStore}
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
