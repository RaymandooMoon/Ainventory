import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import { CARBON_DOM_CONTRACT } from '../../contracts/carbonDesignContract.ts';
import { useSnowLevel } from '../../hooks/useSnowLevel.ts';
import { tx } from '../../utils/i18n.ts';
import { scheduleIdleTask } from '../../utils/resourcePriority.ts';
import type { BottomTabIconProps, BottomTabItem } from './navigationTabs.ts';
import type { TabBarSnowPressEvent } from './TabBarSnow.tsx';
import { cn } from './utils.ts';
import WeatherGlassDecorator from './WeatherGlassDecorator.tsx';
import './navigation.css';

const LazyTabBarSnow = lazy(() => import('./TabBarSnow.tsx'));

class TabBarSnowErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export type { BottomTabIconProps, BottomTabItem };

export interface BottomTabBarProps {
  tabs: ReadonlyArray<BottomTabItem>;
  activeTab: string;
  onSelectTab: (tabKey: string) => void;
  onOpenAiChat?: () => void;
  aiChatActive?: boolean;
  aiChatLabel?: string;
  aiChatAriaLabel?: string;
  id?: string;
  ariaLabel?: string;
  lang?: string;
  className?: string;
}

/**
 * Mobile-first bottom navigation dock:
 * - Safe-area bottom inset clearance
 * - Minimum 48x48dp physical hit box & >= 8px gaps across all screen widths
 * - WCAG AA (>= 4.5:1) Light/Dark contrast
 * - Morphological active state: border/ring rim + bottom accent pill + icon stroke weight
 * - Optional trailing AI Chat floating glass pill positioned directly to the right of Stats
 */
export function BottomTabBar({
  tabs,
  activeTab,
  onSelectTab,
  onOpenAiChat,
  aiChatActive = false,
  aiChatLabel,
  aiChatAriaLabel,
  id = CARBON_DOM_CONTRACT.floatingTabBarId,
  ariaLabel,
  lang = 'ko',
  className,
}: BottomTabBarProps) {
  const resolvedAriaLabel = ariaLabel || tx(lang, '주요 섹션 내비게이션', 'Primary Navigation');
  const resolvedAiLabel = aiChatLabel || 'AI';
  const resolvedAiAriaLabel =
    aiChatAriaLabel || tx(lang, '옷장 AI 채팅 열기', 'Open Closet AI Chat');
  const snowLevel = useSnowLevel();
  const [snowReady, setSnowReady] = useState(false);
  const [pressedTab, setPressedTab] = useState<TabBarSnowPressEvent | null>(null);
  if (snowLevel === 0 && pressedTab) setPressedTab(null);

  useEffect(() => {
    if (snowLevel === 0 || snowReady) return undefined;
    return scheduleIdleTask(() => {
      setSnowReady(true);
    }, 600);
  }, [snowLevel, snowReady]);

  const handleSelectTab = (key: string) => {
    if (snowLevel > 0 && snowReady) {
      setPressedTab((prev) => ({ key, seq: (prev?.seq ?? 0) + 1 }));
    }
    onSelectTab(key);
  };

  const navNode = (
    <nav
      id={id}
      data-weather-glass="true"
      data-weather-glass-radius="28"
      className={cn('hig-floating-tabbar ui-bottom-tabbar pb-[env(safe-area-inset-bottom)]', className)}
      aria-label={resolvedAriaLabel}
    >
      <WeatherGlassDecorator />
      {snowLevel > 0 && snowReady && (
        <TabBarSnowErrorBoundary>
          <Suspense fallback={null}>
            <LazyTabBarSnow level={snowLevel} tabs={tabs} pressedTab={pressedTab} />
          </Suspense>
        </TabBarSnowErrorBoundary>
      )}
      {tabs.map(({ key, label, Icon, icon, badge, ariaLabel: itemAriaLabel }) => {
        const isActive = activeTab === key;

        return (
          <button
            key={key}
            type="button"
            data-nav-tab={key}
            data-active={isActive ? 'true' : 'false'}
            aria-current={isActive ? 'page' : undefined}
            aria-label={itemAriaLabel}
            className={cn(
              'hig-floating-tab-btn ui-bottom-tab-btn min-h-12 min-w-12',
              isActive && 'active is-active ring-2'
            )}
            onClick={() => handleSelectTab(key)}
          >
            {Icon ? (
              <Icon size={20} strokeWidth={isActive ? 2.5 : 1.8} aria-hidden="true" />
            ) : (
              icon && <span aria-hidden="true">{icon}</span>
            )}
            <span className="ui-bottom-tab-label">{label}</span>
            {badge !== undefined && badge !== null && badge !== '' && (
              <span className="ui-bottom-tab-badge" aria-hidden="true">
                {badge}
              </span>
            )}
            {isActive && <span className="ui-bottom-tab-indicator" aria-hidden="true" />}
          </button>
        );
      })}
    </nav>
  );

  if (!onOpenAiChat) {
    return navNode;
  }

  return (
    <div className="ui-bottom-dock-cluster" data-tab-count={tabs.length}>
      {navNode}
      <button
        id="floating-ai-chat-btn"
        type="button"
        data-bottom-ai-chat-btn="true"
        data-active={aiChatActive ? 'true' : 'false'}
        aria-label={resolvedAiAriaLabel}
        aria-haspopup="dialog"
        aria-expanded={aiChatActive ? 'true' : 'false'}
        className={cn(
          'hig-floating-ai-btn ui-bottom-ai-chat-btn min-h-12 min-w-12',
          aiChatActive && 'active is-active ring-2'
        )}
        onClick={onOpenAiChat}
      >
        <WeatherGlassDecorator compact hideParticles />
        <Sparkles size={19} strokeWidth={aiChatActive ? 2.4 : 1.9} aria-hidden="true" />
        <span className="ui-bottom-tab-label">{resolvedAiLabel}</span>
      </button>
    </div>
  );
}
