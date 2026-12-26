import type { ComponentType } from 'react';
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

      {showFreeDrawBubble && (
        <button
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
