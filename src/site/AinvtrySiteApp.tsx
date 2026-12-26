import { Component, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowRight,
  BarChart3,
  Camera,
  Compass,
  Gamepad2,
  Globe,
  Home,
  Mail,
  Moon,
  MousePointerClick,
  Palette,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  cycleLoginThreeVariant,
  DEFAULT_LOGIN_THREE_VARIANT,
  getLoginThreeVariantMeta,
  normalizeLoginThreeVariant,
  type LoginThreeVariantId,
} from '../components/auth/loginThreeVariants.ts';
import type {
  MarbleControlMode,
  MarbleGyroStatus,
  MarbleStrikeController,
} from '../components/auth/useMarbleBackdropStage.ts';
import {
  DEFAULT_STAGE_INTERACTION_STATE,
  type ActiveStageId,
  type StageId,
  type StageInteractionState,
} from '../three/stageTypes.ts';
import { isIosSafariRuntime } from '../utils/iosSafariCompat.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import {
  registerOfflineMinigameServiceWorker,
  resolveMinigamePath,
  subscribeConnectionHealth,
  type ConnectionHealth,
} from '../utils/offlineGameBridge.ts';
import { scheduleAfterFirstPaint, scheduleIdleTask } from '../utils/resourcePriority.ts';
import { isFocusOutsideElements } from './modalFocusTrap.ts';
import SiteLegalModal from './SiteLegalModal.tsx';
import SiteNewsletterModal from './SiteNewsletterModal.tsx';
import SiteOfflineGameModal from './SiteOfflineGameModal.tsx';
import {
  normalizeClientEmail,
  unsubscribeFromNewsletter,
  verifyNewsletterEmail,
} from './newsletterClient.ts';
import SiteStageAnalytics from './SiteStageAnalytics.tsx';
import HeroIrMenu from './hud/HeroIrMenu.tsx';
import { getTopControlsDockKind } from './hud/topControlsDockState.ts';
import { isLowEndDevice } from '../utils/webglCapabilities.ts';
import { useSnowLevel } from '../hooks/useSnowLevel.ts';
import { importSceneChunk } from '../utils/lazyWithChunkRetry.ts';
import { startLog } from './startLog.ts';
import SiteStartHud from './SiteStartHud.tsx';
import type { SiteSnowHandle } from './snow/SiteSnowLayer.tsx';
import { createLogoWaveLink } from '../components/auth/logoWaveLink.ts';
import SiteHeroLogo from './heroLogo/SiteHeroLogo.tsx';
import { HERO_LOGO_SHOWN, heroLogoPlace, heroLogoSnow } from './heroLogo/heroLogoPlace.ts';
import {
  HERO_LOGO_SNOW_WAIT_MS,
  glassOverlayMayRun,
  heroLogoMayStart,
  resolveSiteWebglHolders,
  type SnowRenderer,
} from './heroLogo/webglBudget.ts';

let minigamePrefetched = false;

function prefetchMinigame() {
  if (minigamePrefetched) return;
  minigamePrefetched = true;
  void import('../minigame/FruitBoxGamePage.tsx').catch(() => {});
  void import('../minigame/assets/minigameAssetManifest.ts')
    .then((mod) => mod.preloadMinigameAssets())
    .catch(() => {});
}

class MarbleErrorBoundary extends Component<{
  children: React.ReactNode;
  fallback: React.ReactNode;
  onFailure: () => void;
}> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFailure();
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const loadStudio = () => import('./LiveAppStageOverlay.tsx');
const loadStageHud = () => import('./SiteStageHud.tsx');
const createStudio = () => lazy(loadStudio);
const createStageHud = () => lazy(loadStageHud);

class StageErrorBoundary<T> extends Component<{
  lang: SiteLang;
  createScreen: () => T;
  placeholder: (error?: React.ReactNode) => React.ReactNode;
  children: (Screen: T) => React.ReactNode;
}> {
  state = { failed: false, retried: false, Screen: this.props.createScreen() };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  retry = () => {
    this.setState({ failed: false, retried: true, Screen: this.props.createScreen() });
  };

  render() {
    const { lang, placeholder, children } = this.props;
    if (this.state.failed) {
      return placeholder(
        <div className="site-stage-error">
          <span role="alert">{lang === 'en' ? "Couldn't load this screen" : '화면을 불러오지 못했어요'}</span>
          <button type="button" className="site-utility-pill" onClick={this.retry}>
            {lang === 'en' ? 'Try again' : '다시 시도'}
          </button>
          {this.state.retried && (
            <button type="button" className="site-utility-pill" onClick={() => window.location.reload()}>
              {lang === 'ko' ? '새로고침' : 'Reload'}
            </button>
          )}
        </div>
      );
    }

    return <Suspense fallback={placeholder()}>{children(this.state.Screen)}</Suspense>;
  }
}

const SiteMarbleHero = lazy(() => {
  startLog.mark('base start');
  startLog.reason('base', 'loading');
  return importSceneChunk(() => import('./SiteMarbleHero.tsx'));
});
const SiteSnowLayer = lazy(() => importSceneChunk(() => import('./snow/SiteSnowLayer.tsx')));

class SnowErrorBoundary extends Component<{ children: React.ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    startLog.fallback('snow', 'chunk failed or render error');
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
import {
  BOTTOM_STAGE_PILLS,
  BRAND_LOGO_ASSETS,
  resolveDeviceSiteLang,
  SITE_COPY,
  SITE_IR_DECK_HREF,
  SITE_META,
  stageIdToViewId,
  type LegalDocKind,
  type SiteLang,
  type SitePrivacyShield,
  type SiteTheme,
  type SiteVisualStyle,
} from './siteContent.ts';
import {
  createStageSwitchTracker,
  type StageAnalyticsSnapshot,
  type StageSwitchTracker,
  type StageSwitchTrigger,
} from './stageAnalytics.ts';
import WeatherGlassDecorator from '../components/ui/WeatherGlassDecorator.tsx';
import WeatherGlassThreeHost from '../components/ui/WeatherGlassThreeHost.tsx';
import '../styles/weatherGlassSurface.css';
import { warmStageModule } from './stageModuleLoader.ts';
import { bootstrapSiteLiveWeatherSurface } from './useLiveLocalContext.ts';

const MIN_UI_ALPHA = 0.02;
const MAX_UI_ALPHA = 0.96;
const DEFAULT_UI_ALPHA = 0.5;
const SITE_MOTION_OVERRIDE_KEY = 'ainvtry_site_3d_motion_override';
const SITE_VISUAL_STYLE_KEY = 'ainvtry_site_visual';
const SITE_LANG_KEY = 'ainvtry_site_lang';
/** Same key as the resume page (/ceo), so both pages open in the mode that was picked last. */
const SITE_THEME_KEY = 'invtry-site-theme';

function readStoredVisualStyle(): SiteVisualStyle {
  if (typeof window === 'undefined') return 'real';
  try {
    const saved = window.localStorage.getItem(SITE_VISUAL_STYLE_KEY);
    return saved === 'clay' ? 'clay' : 'real';
  } catch {
    return 'real';
  }
}

function writeStoredVisualStyle(visual: SiteVisualStyle): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SITE_VISUAL_STYLE_KEY, visual);
  } catch {
    // Ignore storage quota/private-mode errors
  }
}

function readStoredSiteLang(): SiteLang | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.localStorage.getItem(SITE_LANG_KEY);
    return saved === 'ko' || saved === 'en' ? saved : null;
  } catch {
    return null;
  }
}

function writeStoredSiteLang(lang: SiteLang): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SITE_LANG_KEY, lang);
  } catch {
    // Ignore storage quota/private-mode errors
  }
}

function readStoredSiteTheme(): SiteTheme | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.localStorage.getItem(SITE_THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    return null;
  }
}

function writeStoredSiteTheme(theme: SiteTheme): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SITE_THEME_KEY, theme);
  } catch {
    // Ignore storage quota/private-mode errors
  }
}

function readStoredMotionOverride(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SITE_MOTION_OVERRIDE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredMotionOverride(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.localStorage.setItem(SITE_MOTION_OVERRIDE_KEY, '1');
    } else {
      window.localStorage.removeItem(SITE_MOTION_OVERRIDE_KEY);
    }
  } catch {
    // Ignore storage quota/private-mode errors on iOS Safari/Chrome
  }
}

function readSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

declare global {
  interface Window {
    __AINVTRY_STAGE_ANALYTICS__?: {
      readonly getSnapshot: () => StageAnalyticsSnapshot;
      readonly reset: () => void;
    };
  }
}

function clampUiAlpha(value: number): number {
  return Math.max(MIN_UI_ALPHA, Math.min(MAX_UI_ALPHA, value));
}

/** The bar shows the small drawing (firmer lines at 28 to 50 px), the IR cover the full one. */
function brandMarkSource(ground: 'dark' | 'light', size: 'nav' | 'hero') {
  const full = BRAND_LOGO_ASSETS[ground];
  if (size === 'hero') {
    return { src: full, srcSet: `${full.replace('-1120.', '-560.')} 560w, ${full} 1120w`, sizes: '310px' };
  }
  const small = ground === 'dark' ? BRAND_LOGO_ASSETS.smallDark : BRAND_LOGO_ASSETS.smallLight;
  return {
    src: small,
    srcSet: `${small.replace('-96.', '-48.')} 136w, ${small} 273w, ${small.replace('-96.', '-144.')} 409w`,
    sizes: '108px',
  };
}

function SiteBrandMark({
  theme,
  size = 'hero',
}: {
  readonly theme: SiteTheme;
  readonly size?: 'nav' | 'hero';
}) {
  const isDark = theme === 'dark';
  return (
    <span className={`site-logo-frame site-logo-frame--${size}`} data-logo-theme={theme}>
      <img
        {...brandMarkSource('light', size)}
        alt={isDark ? '' : 'iNVTRY — Ainvtry'}
        aria-hidden={isDark}
        width={1120}
        height={394}
        loading={isDark ? 'lazy' : 'eager'}
        decoding="async"
        fetchPriority={isDark ? 'low' : 'high'}
        className={`site-logo-img ${!isDark ? 'is-visible' : ''}`}
      />
      <img
        {...brandMarkSource('dark', size)}
        alt={isDark ? 'iNVTRY — Ainvtry' : ''}
        aria-hidden={!isDark}
        width={1120}
        height={394}
        loading={isDark ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={isDark ? 'high' : 'low'}
        className={`site-logo-img site-logo-img--overlay ${isDark ? 'is-visible' : ''}`}
      />
    </span>
  );
}

function readInitialCoverEmbedConfig(): {
  readonly isIrCoverEmbed: boolean;
  readonly theme: SiteTheme;
  readonly lang: SiteLang;
  readonly mood: LoginThreeVariantId;
  readonly visual: SiteVisualStyle;
} {
  if (typeof window === 'undefined') {
    return {
      isIrCoverEmbed: false,
      theme: 'dark',
      lang: 'en',
      mood: DEFAULT_LOGIN_THREE_VARIANT,
      visual: 'real',
    };
  }
  const params = new URLSearchParams(window.location.search);
  const isIrCoverEmbed = params.get('embed') === 'ir-cover';
  const rawTheme = params.get('theme');
  const rawLang = params.get('lang');
  const rawMood = params.get('mood');
  const rawVisual = params.get('visual');
  const detectedLang =
    typeof navigator !== 'undefined'
      ? resolveDeviceSiteLang(navigator.languages, navigator.language)
      : 'en';
  return {
    isIrCoverEmbed,
    theme:
      rawTheme === 'light' || rawTheme === 'dark'
        ? rawTheme
        : isIrCoverEmbed
          ? 'dark'
          : (readStoredSiteTheme() ?? 'dark'),
    lang:
      rawLang === 'ko' || rawLang === 'en'
        ? rawLang
        : isIrCoverEmbed
          ? 'ko'
          : (readStoredSiteLang() ?? detectedLang),
    mood: rawMood ? normalizeLoginThreeVariant(rawMood) : DEFAULT_LOGIN_THREE_VARIANT,
    visual:
      rawVisual === 'real' || rawVisual === 'clay'
        ? rawVisual
        : isIrCoverEmbed
          ? 'real'
          : readStoredVisualStyle(),
  };
}

export default function AinvtrySiteApp() {
  const [initialCoverConfig] = useState(() => readInitialCoverEmbedConfig());
  const isIrCoverEmbed = initialCoverConfig.isIrCoverEmbed;
  const [theme, setTheme] = useState<SiteTheme>(initialCoverConfig.theme);
  const [lang, setLang] = useState<SiteLang>(initialCoverConfig.lang);
  const [visualStyle, setVisualStyle] = useState<SiteVisualStyle>(initialCoverConfig.visual);
  const [marbleMode, setMarbleMode] = useState<MarbleControlMode>('click');
  const [marbleUnavailable, setMarbleUnavailable] = useState(false);
  const [motionOverrideEnabled, setMotionOverrideEnabled] = useState<boolean>(() =>
    readStoredMotionOverride()
  );
  const [lowEnd] = useState(() => typeof navigator !== 'undefined' && isLowEndDevice(navigator));
  const [baseFrame, setBaseFrame] = useState<number | null | 'base fallback' | 'software GPU'>(null);
  const onBaseFrame = useCallback((software: boolean) => {
    const at = performance.now();
    startLog.mark('base frame', at);
    startLog.reason('base', '');
    setBaseFrame(prev => typeof prev === 'string' ? prev : software ? 'software GPU' : at);
  }, []);
  const baseFellBackRef = useRef(false);
  const onBaseFallback = useCallback((unavailable: boolean, reason?: string) => {
    setMarbleUnavailable(unavailable);
    if (unavailable) {
      baseFellBackRef.current = true;
      startLog.fallback('base', reason ?? 'chunk failed');
      setBaseFrame('base fallback');
    } else if (baseFellBackRef.current) {
      baseFellBackRef.current = false;
      startLog.reason('base', '');
    }
  }, []);
  const [snowReady, setSnowReady] = useState(false);
  const [heroThreeReady, setHeroThreeReady] = useState(false);
  // The moving logo of the first screen shares the page's WebGL budget with the marble, the snow and the glass.
  const [heroWaveLink] = useState(createLogoWaveLink);
  const [snowRenderer, setSnowRenderer] = useState<SnowRenderer>('pending');
  const [heroLogoHolds, setHeroLogoHolds] = useState(false);
  const [snowWaitOver, setSnowWaitOver] = useState(false);
  useEffect(() => {
    if (typeof baseFrame !== 'number') return undefined;
    const timer = window.setTimeout(
      () => setSnowWaitOver(true),
      Math.max(0, baseFrame + HERO_LOGO_SNOW_WAIT_MS - performance.now())
    );
    return () => window.clearTimeout(timer);
  }, [baseFrame]);
  const lastSyncedCoverStateRef = useRef<{
    lang: SiteLang;
    theme: SiteTheme;
    mood: LoginThreeVariantId;
    visual: SiteVisualStyle;
  }>({
    lang: initialCoverConfig.lang,
    theme: initialCoverConfig.theme,
    mood: initialCoverConfig.mood,
    visual: initialCoverConfig.visual,
  });

  useEffect(() => {
    if (heroThreeReady) return;
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'click'];
    let painted = false;
    let interacted = false;
    let cancelIdle = () => {};

    const load = () => setHeroThreeReady(true);
    // 첫 화면이 그려진 뒤 한가할 때 3D를 저절로 켜요. 움직임 줄이기 설정이나 저사양 기기는 첫 조작까지 정지 화면을 유지해요.
    const reduceMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const autoStart = !reduceMotion && !lowEnd;
    const scheduleAuto = () => {
      if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(load, { timeout: 1500 });
        cancelIdle = () => window.cancelIdleCallback(id);
      } else if (typeof window.setTimeout === 'function') {
        const id = window.setTimeout(load, 600);
        cancelIdle = () => window.clearTimeout(id);
      }
    };
    const onInteraction = () => {
      interacted = true;
      if (painted) load();
    };
    const options = { capture: true, passive: true };
    for (const event of events) window.addEventListener(event, onInteraction, options);
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        painted = true;
        if (isIrCoverEmbed || interacted) load();
        else if (autoStart) scheduleAuto();
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelIdle();
      for (const event of events) window.removeEventListener(event, onInteraction, options);
    };
  }, [heroThreeReady, isIrCoverEmbed, lowEnd]);

  useEffect(() => {
    if (isIrCoverEmbed || snowReady) return;
    let painted = false;
    let loaded = document.readyState === 'complete';
    let cancelIdle = () => {};
    const schedule = () => {
      if (painted && loaded) {
        window.clearTimeout(timeout);
        window.removeEventListener('load', onLoad);
        cancelIdle = scheduleIdleTask(() => {
          startLog.mark('snow ready');
          setSnowReady(true);
        }, 400);
      }
    };
    const onLoad = () => {
      loaded = true;
      schedule();
    };
    const timeout = window.setTimeout(onLoad, 1200);
    if (!loaded) window.addEventListener('load', onLoad, { once: true });
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        painted = true;
        schedule();
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('load', onLoad);
      window.clearTimeout(timeout);
      cancelIdle();
    };
  }, [isIrCoverEmbed, snowReady]);
  const [motionVariant, setMotionVariant] = useState<LoginThreeVariantId>(initialCoverConfig.mood);
  const [variantOrigin, setVariantOrigin] = useState<{
    readonly x: number;
    readonly y: number;
    readonly seq: number;
  } | null>(null);

  const [activeStage, setActiveStage] = useState<StageId>('hero');
  const [isFirstHomeView, setIsFirstHomeView] = useState(true);
  if (isFirstHomeView && activeStage !== 'hero') setIsFirstHomeView(false);
  const [hasVisitedStudio, setHasVisitedStudio] = useState<boolean>(false);
  const [isIosWebKit] = useState<boolean>(() => isIosSafariRuntime());
  const [systemReducedMotion, setSystemReducedMotion] = useState<boolean>(() =>
    readSystemReducedMotion()
  );
  const [gyroStatus, setGyroStatus] = useState<MarbleGyroStatus>('unsupported');
  const [gyroRequiresPermission, setGyroRequiresPermission] = useState<boolean>(false);
  const gyroRequesterRef = useRef<(() => Promise<MarbleGyroStatus>) | null>(null);
  const marbleStrikeRef = useRef<MarbleStrikeController | null>(null);
  const [stageInteraction, setStageInteraction] = useState<StageInteractionState>(() => ({
    ...DEFAULT_STAGE_INTERACTION_STATE,
  }));
  const selectedPrivacyShield = stageInteraction.privacyShieldId;
  const [rippleBurst, setRippleBurst] = useState<{
    readonly stageId: ActiveStageId;
    readonly seq: number;
  } | null>(null);

  const [uiAlpha, setUiAlpha] = useState<number>(DEFAULT_UI_ALPHA);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsPanelRef = useRef<HTMLDivElement | null>(null);
  const settingsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [legalDoc, setLegalDoc] = useState<LegalDocKind | null>(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [newsletterOpen, setNewsletterOpen] = useState(false);
  const [newsletterLinkNotice, setNewsletterLinkNotice] = useState('');
  const [newsletterLinkError, setNewsletterLinkError] = useState('');
  const [newsletterUnsubEmail, setNewsletterUnsubEmail] = useState('');
  const [connectionHealth, setConnectionHealth] = useState<ConnectionHealth>('online');
  const [offlineModalOpen, setOfflineModalOpen] = useState(false);
  const [offlineGameInlineOpen, setOfflineGameInlineOpen] = useState(false);
  const offlineDismissedRef = useRef(false);
  const offlineInlineOpenRef = useRef(false);

  useEffect(() => {
    offlineInlineOpenRef.current = offlineGameInlineOpen;
  }, [offlineGameInlineOpen]);

  useEffect(() => {
    if (isIrCoverEmbed) return undefined;
    const cancelSw = scheduleAfterFirstPaint(() => {
      void registerOfflineMinigameServiceWorker();
    });
    const unsubHealth = subscribeConnectionHealth((nextHealth) => {
      setConnectionHealth(nextHealth);
      if (nextHealth === 'online') {
        offlineDismissedRef.current = false;
        setOfflineModalOpen(false);
      } else if (!offlineDismissedRef.current && !offlineInlineOpenRef.current) {
        // subscribeConnectionHealth also forwards window's offline event.
        prefetchMinigame();
        setOfflineModalOpen(true);
      }
    });
    return () => {
      cancelSw();
      unsubHealth();
    };
  }, [isIrCoverEmbed]);

  useEffect(() => {
    if (!heroThreeReady || isIrCoverEmbed || connectionHealth !== 'online' || minigamePrefetched) return;
    let cancel = scheduleAfterFirstPaint(() => {
      const timer = window.setTimeout(() => {
        cancel = scheduleIdleTask(() => {
          if (navigator.onLine) prefetchMinigame();
        });
      }, 15_000);
      cancel = () => window.clearTimeout(timer);
    });
    return () => cancel();
  }, [connectionHealth, heroThreeReady, isIrCoverEmbed]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const snowLevel = useSnowLevel(bootstrapSiteLiveWeatherSurface);
  const snowLayerRef = useRef<SiteSnowHandle | null>(null);
  const activeStageRef = useRef<StageId>(activeStage);
  const stageInteractionRef = useRef<StageInteractionState>(stageInteraction);
  const [stageTracker] = useState<StageSwitchTracker>(() => createStageSwitchTracker());
  const [analyticsSnapshot, setAnalyticsSnapshot] = useState<StageAnalyticsSnapshot>(() =>
    stageTracker.getSnapshot()
  );
  const uiAlphaRef = useRef<number>(DEFAULT_UI_ALPHA);
  const rippleTimerRef = useRef<number>(0);
  const [homeCalloutOpen, setHomeCalloutOpen] = useState(false);
  const homeCalloutTimerRef = useRef<number>(0);
  const prevStageForCalloutRef = useRef<StageId>('hero');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => {
      setSystemReducedMotion(event.matches);
    };
    setSystemReducedMotion(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  const handleGyroStatusChange = useCallback(
    (status: MarbleGyroStatus, requiresPermission: boolean) => {
      setGyroStatus(status);
      setGyroRequiresPermission(requiresPermission);
    },
    []
  );

  const handleGyroRequesterReady = useCallback(
    (requester: (() => Promise<MarbleGyroStatus>) | null) => {
      gyroRequesterRef.current = requester;
    },
    []
  );

  const handleMarbleStrikeReady = useCallback(
    (controller: MarbleStrikeController | null) => {
      marbleStrikeRef.current = controller;
    },
    []
  );

  const handleEnableSite3dMotion = useCallback(() => {
    triggerHaptic('selection');
    setMotionOverrideEnabled(true);
    writeStoredMotionOverride(true);
    // Synchronously request iOS Motion & Orientation access when Gyro physics mode is active
    if (
      marbleMode === 'free' &&
      gyroRequiresPermission &&
      gyroStatus !== 'granted' &&
      gyroStatus !== 'attached'
    ) {
      void gyroRequesterRef.current?.();
    }
  }, [marbleMode, gyroRequiresPermission, gyroStatus]);

  const handleDisableSite3dMotion = useCallback(() => {
    triggerHaptic('selection');
    setMotionOverrideEnabled(false);
    writeStoredMotionOverride(false);
  }, []);

  const handleRequestIosGyro = useCallback(() => {
    triggerHaptic('selection');
    void gyroRequesterRef.current?.();
  }, []);

  const effectiveReducedMotion = systemReducedMotion && !motionOverrideEnabled;

  useEffect(() => {
    activeStageRef.current = activeStage;
    const prev = prevStageForCalloutRef.current;
    prevStageForCalloutRef.current = activeStage;

    if (homeCalloutTimerRef.current) {
      window.clearTimeout(homeCalloutTimerRef.current);
      homeCalloutTimerRef.current = 0;
    }

    if (activeStage === 'hero') {
      setHomeCalloutOpen(false);
      return;
    }

    if (prev === 'hero') {
      setHomeCalloutOpen(true);
      homeCalloutTimerRef.current = window.setTimeout(() => {
        setHomeCalloutOpen(false);
        homeCalloutTimerRef.current = 0;
      }, 4800);
    }
  }, [activeStage]);

  useEffect(() => {
    stageInteractionRef.current = stageInteraction;
  }, [stageInteraction]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    window.__AINVTRY_STAGE_ANALYTICS__ = {
      getSnapshot: () => stageTracker.getSnapshot(),
      reset: () => {
        stageTracker.reset();
        setAnalyticsSnapshot(stageTracker.getSnapshot());
      },
    };
    return () => {
      delete window.__AINVTRY_STAGE_ANALYTICS__;
    };
  }, [stageTracker]);

  const copy = SITE_COPY[lang];
  const heroLogoAt = HERO_LOGO_SHOWN && !isIrCoverEmbed ? heroLogoPlace(lang) : null;
  const snowExpected = !isIrCoverEmbed && snowLevel > 0;
  const heroLogoCanStart =
    !isIrCoverEmbed && heroLogoMayStart({ baseFrame, snowExpected, snowRenderer, snowWaitOver });
  const glassMayRun = glassOverlayMayRun(
    resolveSiteWebglHolders({
      baseFrame,
      marbleMounted: heroThreeReady,
      snowExpected,
      snowRenderer,
      logoHolds: heroLogoHolds,
    })
  );
  const heroLogo = heroLogoAt ? (
    <span className="site-hero-logo-line">
      {heroLogoAt === 'below' && ' '}
      <SiteHeroLogo
        label={copy.hero.titleAccent}
        ground={theme === 'dark' ? 'dark' : 'light'}
        snowLevel={heroLogoSnow(snowLevel)}
        canStart={heroLogoCanStart}
        granted={heroLogoHolds}
        onHold={setHeroLogoHolds}
        reducedMotion={systemReducedMotion}
        lowEnd={lowEnd}
        waveLink={heroWaveLink}
      />
      {heroLogoAt === 'above' && ' '}
    </span>
  ) : null;
  // The first screen shows one logo at a time: the small one of the header waits for the other stages.
  const brandPillHidden = heroLogoAt !== null && activeStage === 'hero';
  // A snow layer that comes back later (the season, the weather) decides anew what it draws with.
  useEffect(() => {
    if (!snowExpected) setSnowRenderer('pending');
  }, [snowExpected]);
  const langRef = useRef(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);
  const activeVariantMeta = getLoginThreeVariantMeta(motionVariant);
  const transparencyPct = Math.round((1 - uiAlpha) * 100);
  const activeView = stageIdToViewId(activeStage);

  const applyUiAlpha = useCallback((next: number) => {
    const clamped = clampUiAlpha(next);
    uiAlphaRef.current = clamped;
    if (rootRef.current) {
      rootRef.current.style.setProperty('--site-ui-alpha', clamped.toFixed(3));
    }
    setUiAlpha(clamped);
  }, []);

  // Before the first paint, so a remembered light page does not open dark for a moment.
  useLayoutEffect(() => {
    document.documentElement.dataset.siteTheme = theme;
    document.documentElement.dataset.siteVisual = visualStyle;
    document.documentElement.lang = lang;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#000000' : '#FFFFFF');
    }
  }, [theme, lang, visualStyle]);

  // Bidirectional same-origin bridge for IR Deck Slide 01 live first-screen sync
  useEffect(() => {
    if (!isIrCoverEmbed || typeof window === 'undefined' || window.parent === window) {
      return undefined;
    }
    const targetOrigin = window.location.origin;

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== targetOrigin) return;
      const data = event.data as
        | {
            type?: string;
            lang?: string;
            theme?: string;
            mood?: string;
            visual?: string;
            resetHero?: boolean;
          }
        | null
        | undefined;
      if (!data || data.type !== 'invtry:ir-cover-sync') return;
      const nextTheme: SiteTheme =
        data.theme === 'dark' || data.theme === 'light'
          ? data.theme
          : lastSyncedCoverStateRef.current.theme;
      const nextLang: SiteLang =
        data.lang === 'ko' || data.lang === 'en'
          ? data.lang
          : lastSyncedCoverStateRef.current.lang;
      const nextMood: LoginThreeVariantId =
        data.mood === 'luxury' || data.mood === 'aurora'
          ? data.mood
          : lastSyncedCoverStateRef.current.mood;
      const nextVisual: SiteVisualStyle =
        data.visual === 'real' || data.visual === 'clay'
          ? data.visual
          : lastSyncedCoverStateRef.current.visual;
      lastSyncedCoverStateRef.current = {
        lang: nextLang,
        theme: nextTheme,
        mood: nextMood,
        visual: nextVisual,
      };
      setTheme(nextTheme);
      setLang(nextLang);
      setMotionVariant(nextMood);
      setVisualStyle(nextVisual);
      if (data.resetHero && activeStageRef.current !== 'hero') {
        setActiveStage('hero');
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (
        event.key === 'ArrowRight' ||
        event.key === 'ArrowLeft' ||
        event.key === 'PageDown' ||
        event.key === 'PageUp' ||
        event.key === 'Home' ||
        event.key === 'End'
      ) {
        event.preventDefault();
        window.parent.postMessage({ type: 'invtry:ir-cover-key', key: event.key }, targetOrigin);
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    window.parent.postMessage(
      {
        type: 'invtry:ir-cover-ready',
        lang: initialCoverConfig.lang,
        theme: initialCoverConfig.theme,
        mood: initialCoverConfig.mood,
        visual: initialCoverConfig.visual,
      },
      targetOrigin
    );

    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isIrCoverEmbed, initialCoverConfig]);

  useEffect(() => {
    if (!isIrCoverEmbed || typeof window === 'undefined' || window.parent === window) {
      return;
    }
    const synced = lastSyncedCoverStateRef.current;
    if (
      synced.lang === lang &&
      synced.theme === theme &&
      synced.mood === motionVariant &&
      synced.visual === visualStyle
    ) {
      return;
    }
    lastSyncedCoverStateRef.current = { lang, theme, mood: motionVariant, visual: visualStyle };
    window.parent.postMessage(
      { type: 'invtry:ir-cover-state', lang, theme, mood: motionVariant, visual: visualStyle },
      window.location.origin
    );
  }, [isIrCoverEmbed, lang, theme, motionVariant, visualStyle]);

  // Escape key smoothly returns from any 3D stage back to HERO (when modals are closed)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        legalDoc === null &&
        !analyticsOpen &&
        !newsletterOpen &&
        !offlineModalOpen &&
        !offlineGameInlineOpen &&
        !settingsOpen &&
        activeStageRef.current !== 'hero'
      ) {
        e.preventDefault();
        triggerHaptic('selection');
        const detail = stageTracker.recordSwitch(
          activeStageRef.current,
          'hero',
          stageInteractionRef.current,
          'keyboard'
        );
        if (detail) {
          setAnalyticsSnapshot(stageTracker.getSnapshot());
        }
        setActiveStage('hero');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    analyticsOpen,
    legalDoc,
    newsletterOpen,
    offlineGameInlineOpen,
    offlineModalOpen,
    settingsOpen,
    stageTracker,
  ]);

  // Clean up one-shot gold ripple burst & home callout timers on unmount
  useEffect(() => {
    void bootstrapSiteLiveWeatherSurface();
    return () => {
      if (rippleTimerRef.current) {
        window.clearTimeout(rippleTimerRef.current);
      }
      if (homeCalloutTimerRef.current) {
        window.clearTimeout(homeCalloutTimerRef.current);
      }
    };
  }, []);

  // Mouse wheel gesture:
  // - Over the bottom-right Glass % pill -> adjust Glass % smoothly.
  // - Over the active 3D stage canvas (outside HUD scroll/modals) -> cycle the active 3D item
  //   (Specs pillars, Architecture tiers/APIs, Studio angle/screens, About journey/loop).
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (rootRef.current) {
      rootRef.current.style.setProperty('--site-ui-alpha', uiAlphaRef.current.toFixed(3));
    }

    let lastWheelStepAt = 0;

    const onWheel = (e: WheelEvent) => {
      if (!Number.isFinite(e.deltaY) || e.deltaY === 0) return;
      const el = e.target as HTMLElement | null;

      if (el && typeof el.closest === 'function') {
        if (
          el.closest(
            '.site-hud-scroll, [data-hud-surface="true"], input, textarea, select, [data-no-marble="true"], [role="dialog"], [aria-modal="true"]'
          )
        ) {
          return;
        }
      }

      const stage = activeStageRef.current;
      if (stage === 'hero' || stage === 'studio') return;

      const now = performance.now();
      if (now - lastWheelStepAt < 165) return;
      lastWheelStepAt = now;

      const dir = e.deltaY > 0 ? 1 : -1;
      const prev = stageInteractionRef.current;
      let patch: Partial<StageInteractionState> | null = null;

      if (stage === 'specs') {
        patch = { studioAngleRad: prev.studioAngleRad + dir * (Math.PI * 0.25) };
      } else if (stage === 'architecture') {
        if (prev.architectureSubtab === 'maps') {
          patch = { googleApiIndex: (prev.googleApiIndex + dir + 6) % 6 };
        } else if (prev.architectureSubtab === 'metrics') {
          patch = { specsFocusedIndex: (prev.specsFocusedIndex + dir + 6) % 6 };
        } else if (prev.architectureSubtab === 'privacy') {
          const shields: readonly SitePrivacyShield['id'][] = ['biometric', 'oidc', 'vault', 'exif'];
          const curIdx = Math.max(0, shields.indexOf(prev.privacyShieldId));
          patch = { privacyShieldId: shields[(curIdx + dir + shields.length) % shields.length] };
        } else if (prev.architectureSubtab === 'blueprint') {
          patch = {
            architectureTier: (prev.architectureTier + dir + 7) % 7,
            architectureTechIndex: null,
          };
        }
      } else if (stage === 'about') {
        if (prev.aboutSubtab === 'journey') {
          patch = { aboutJourneyIndex: (prev.aboutJourneyIndex + dir + 6) % 6 };
        }
      }

      if (patch) {
        triggerHaptic('selection');
        const next = { ...prev, ...patch };
        stageInteractionRef.current = next;
        setStageInteraction(next);
      }
    };

    window.addEventListener('wheel', onWheel, { passive: true });

    return () => {
      window.removeEventListener('wheel', onWheel);
    };
  }, [applyUiAlpha]);

  const handleSelectStage = useCallback(
    (nextStage: StageId, trigger: StageSwitchTrigger = 'dock') => {
      if (isIrCoverEmbed) return;
      triggerHaptic('selection');
      if (nextStage === 'specs' && !isIosWebKit) {
        warmStageModule('studio');
      }
      // 소개(04)를 누르면 팀 탭(창업자 소개)이 바로 보이게 해요 (심사자가 다른 탭을 거치지 않도록).
      if (nextStage === 'about' && activeStageRef.current !== 'about') {
        const nextInteraction = { ...stageInteractionRef.current, aboutSubtab: 'connect' as const };
        stageInteractionRef.current = nextInteraction;
        setStageInteraction(nextInteraction);
      }
      const detail = stageTracker.recordSwitch(
        activeStageRef.current,
        nextStage,
        stageInteractionRef.current,
        trigger
      );
      if (detail) {
        setAnalyticsSnapshot(stageTracker.getSnapshot());
      }
      if (nextStage === 'studio') {
        setHasVisitedStudio(true);
      }
      setActiveStage(nextStage);

      if (nextStage !== 'hero') {
        const seq = Date.now();
        setRippleBurst({ stageId: nextStage, seq });
        if (rippleTimerRef.current) {
          window.clearTimeout(rippleTimerRef.current);
        }
        rippleTimerRef.current = window.setTimeout(() => {
          setRippleBurst((prev) => (prev && prev.seq === seq ? null : prev));
          rippleTimerRef.current = 0;
        }, 920);
      }
    },
    [isIosWebKit, isIrCoverEmbed, stageTracker]
  );

  const handleOpenLiveStudio = useCallback(() => {
    handleSelectStage('studio', 'dock');
  }, [handleSelectStage]);

  const handleUpdateInteraction = useCallback(
    (patch: Partial<StageInteractionState>) => {
      const prev = stageInteractionRef.current;
      const next = { ...prev, ...patch };
      stageInteractionRef.current = next;
      setStageInteraction(next);

      if (
        patch.specsSubtab === 'fitting' ||
        patch.specsSubtab === 'care' ||
        patch.architectureSubtab !== undefined
      ) {
        setHomeCalloutOpen(false);
      }

      if (
        (patch.studioSubtab !== undefined && patch.studioSubtab !== prev.studioSubtab) ||
        (patch.aboutSubtab !== undefined && patch.aboutSubtab !== prev.aboutSubtab)
      ) {
        const currStage = activeStageRef.current;
        const detail = stageTracker.recordSwitch(currStage, currStage, next, 'subtab', prev);
        if (detail) {
          setAnalyticsSnapshot(stageTracker.getSnapshot());
        }
      }
    },
    [stageTracker]
  );

  const handleSelectPrivacyShield = useCallback(
    (id: SitePrivacyShield['id']) => {
      handleUpdateInteraction({ privacyShieldId: id });
    },
    [handleUpdateInteraction]
  );

  const handleResetAnalytics = useCallback(() => {
    stageTracker.reset();
    setAnalyticsSnapshot(stageTracker.getSnapshot());
  }, [stageTracker]);

  const handleNavigateFromAnalytics = useCallback(
    (targetStage: StageId, studioSubtab?: StageInteractionState['studioSubtab']) => {
      const prevInteraction = stageInteractionRef.current;
      const resolvedStage: StageId =
        targetStage === 'studio' && (studioSubtab === 'atelier' || studioSubtab === 'intelligence')
          ? 'specs'
          : targetStage;
      const nextInteraction =
        targetStage === 'studio' && studioSubtab === 'atelier'
          ? { ...prevInteraction, specsSubtab: 'fitting' as const }
          : targetStage === 'studio' && studioSubtab === 'intelligence'
            ? { ...prevInteraction, specsSubtab: 'care' as const }
            : prevInteraction;
      if (nextInteraction !== prevInteraction) {
        stageInteractionRef.current = nextInteraction;
        setStageInteraction(nextInteraction);
      }
      const detail = stageTracker.recordSwitch(
        activeStageRef.current,
        resolvedStage,
        nextInteraction,
        'dock',
        prevInteraction
      );
      if (detail) {
        setAnalyticsSnapshot(stageTracker.getSnapshot());
      }
      if (resolvedStage === 'studio') {
        setHasVisitedStudio(true);
      }
      setActiveStage(resolvedStage);
    },
    [stageTracker]
  );

  const toggleSilkFromElement = useCallback((el: HTMLElement | null) => {
    triggerHaptic('selection');
    const rootRect = rootRef.current?.getBoundingClientRect();
    if (el && rootRect && rootRect.width > 0 && rootRect.height > 0) {
      const btnRect = el.getBoundingClientRect();
      const cx = btnRect.left + btnRect.width * 0.5;
      const cy = btnRect.top + btnRect.height * 0.5;
      setVariantOrigin({
        x: ((cx - rootRect.left) / rootRect.width) * 2 - 1,
        y: -(((cy - rootRect.top) / rootRect.height) * 2 - 1),
        seq: Date.now(),
      });
    }
    setMotionVariant((prev) => cycleLoginThreeVariant(prev));
  }, []);

  const handleToggleTheme = useCallback(() => {
    triggerHaptic('selection');
    setTheme((prev) => {
      const next: SiteTheme = prev === 'dark' ? 'light' : 'dark';
      if (!isIrCoverEmbed) writeStoredSiteTheme(next);
      return next;
    });
  }, [isIrCoverEmbed]);

  const handleToggleLang = useCallback(() => {
    triggerHaptic('selection');
    setLang((prev) => {
      const next: SiteLang = prev === 'en' ? 'ko' : 'en';
      writeStoredSiteLang(next);
      return next;
    });
  }, []);

  const handleToggleVisualStyle = useCallback(() => {
    triggerHaptic('selection');
    setVisualStyle((prev) => {
      const next: SiteVisualStyle = prev === 'real' ? 'clay' : 'real';
      writeStoredVisualStyle(next);
      return next;
    });
  }, []);

  const handleToggleMarbleMode = useCallback(() => {
    triggerHaptic('selection');
    marbleStrikeRef.current?.cancelStrike();
    const next: MarbleControlMode = marbleMode === 'click' ? 'free' : 'click';
    setMarbleMode(next);
    if (
      next === 'free' &&
      gyroRequiresPermission &&
      gyroStatus !== 'granted' &&
      gyroStatus !== 'attached'
    ) {
      void gyroRequesterRef.current?.();
    }
  }, [marbleMode, gyroRequiresPermission, gyroStatus]);

  const runWithMarbleStrike = useCallback(
    (
      event: React.MouseEvent<HTMLElement>,
      action: () => void,
      options?: { readonly preWarm?: () => void }
    ): boolean => {
      options?.preWarm?.();
      const targetEl = event.currentTarget;
      if (
        isIrCoverEmbed ||
        activeStageRef.current !== 'hero' ||
        effectiveReducedMotion ||
        !event.nativeEvent.isTrusted ||
        event.detail === 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        snowLayerRef.current?.impact(targetEl);
        action();
        return false;
      }
      const striker = marbleStrikeRef.current;
      if (
        striker &&
        targetEl &&
        striker.launchStrike(targetEl, action, {
          onPending: () => {
            snowLayerRef.current?.launch(targetEl);
          },
          onCollide: () => {
            snowLayerRef.current?.impact(targetEl);
          },
        })
      ) {
        return true;
      }
      snowLayerRef.current?.impact(targetEl);
      action();
      return false;
    },
    [effectiveReducedMotion, isIrCoverEmbed]
  );

  const runLinkWithMarbleStrike = useCallback(
    (
      event: React.MouseEvent<HTMLAnchorElement>,
      openTarget: (href: string) => void
    ) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        event.button !== 0 ||
        isIrCoverEmbed ||
        activeStageRef.current !== 'hero' ||
        effectiveReducedMotion ||
        !event.nativeEvent.isTrusted ||
        event.detail === 0
      ) {
        return;
      }
      const striker = marbleStrikeRef.current;
      const targetEl = event.currentTarget;
      const href = targetEl.href;
      if (
        striker &&
        striker.launchStrike(
          targetEl,
          () => {
            openTarget(href);
          },
          {
            onPending: () => {
              snowLayerRef.current?.launch(targetEl);
            },
            onCollide: () => {
              snowLayerRef.current?.impact(targetEl);
            },
          }
        )
      ) {
        event.preventDefault();
      }
    },
    [effectiveReducedMotion, isIrCoverEmbed]
  );

  const handleSnowmanGreet = useCallback(
    (pillEl: HTMLElement | null) => {
      const pill04 =
        pillEl ?? rootRef.current?.querySelector<HTMLElement>('[data-stage-pill="about"]') ?? null;
      if (!pill04 || activeStageRef.current !== 'hero' || effectiveReducedMotion) return;
      // The button already waves. Only an actual marble collision interrupts it.
      marbleStrikeRef.current?.launchStrike(pill04, () => {}, {
        kind: 'greet',
        onPending: () => snowLayerRef.current?.launch(pill04),
        onCollide: () => snowLayerRef.current?.impact(pill04),
      });
    },
    [effectiveReducedMotion]
  );

  const handleCloseLegal = useCallback(() => {
    setLegalDoc(null);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const params = new URLSearchParams(window.location.search);
    const verifyToken = params.get('nl_verify')?.trim() || '';
    const verifyEmail = params.get('email')?.trim() || '';

    if (verifyToken && verifyEmail) {
      // Immediately scrub sensitive verification token from browser URL bar & history
      params.delete('nl_verify');
      params.delete('email');
      const nextSearch = params.toString();
      const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);

      void verifyNewsletterEmail({ email: verifyEmail, token: verifyToken, lang: langRef.current }).then((res) => {
        const lang = langRef.current;
        if (res.ok) {
          setNewsletterLinkError('');
          setNewsletterLinkNotice(
            lang === 'ko'
              ? '이메일 소유권 인증이 완료되어 뉴스레터 구독이 활성화되었습니다.'
              : 'Your email ownership is verified and your newsletter subscription is active.'
          );
        } else {
          setNewsletterLinkNotice('');
          setNewsletterLinkError(
            res.error ||
              (lang === 'ko'
                ? '인증 링크가 만료되었거나 유효하지 않습니다. 다시 인증코드를 요청해 주세요.'
                : 'This verification link is invalid or expired. Please request a new code.')
          );
        }
        setNewsletterOpen(true);
      });
      return undefined;
    }

    const wantsUnsub = params.get('nl_unsubscribe')?.trim() || '';
    const unsubSig = params.get('sig')?.trim() || '';
    const unsubTs = params.get('ts')?.trim() || '';
    if (wantsUnsub) {
      params.delete('nl_unsubscribe');
      params.delete('sig');
      params.delete('ts');
      if (verifyEmail) params.delete('email');
      const nextSearch = params.toString();
      const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);

      const normalizedEmail = normalizeClientEmail(verifyEmail);
      if (normalizedEmail && unsubSig) {
        void unsubscribeFromNewsletter(normalizedEmail, {
          sig: unsubSig,
          ...(unsubTs ? { ts: unsubTs } : {}),
        }).then((res) => {
          const currentLang = langRef.current;
          if (res.ok && res.status === 'unsubscribed') {
            setNewsletterUnsubEmail('');
            setNewsletterLinkError('');
            setNewsletterLinkNotice(SITE_COPY[currentLang].newsletter.unsubscribedNotice);
          } else if (res.ok) {
            setNewsletterUnsubEmail(normalizedEmail);
            setNewsletterLinkError('');
            const fallbackNotice =
              res.status === 'link_required'
                ? SITE_COPY[currentLang].newsletter.unsubscribeLinkRequiredNotice
                : SITE_COPY[currentLang].newsletter.unsubscribeConfirmationSentNotice;
            setNewsletterLinkNotice(
              currentLang === 'en'
                ? res.messageEn || fallbackNotice
                : res.message || fallbackNotice
            );
          } else if (res.code === 'INVALID_UNSUBSCRIBE_SIGNATURE') {
            setNewsletterUnsubEmail(normalizedEmail);
            setNewsletterLinkNotice('');
            setNewsletterLinkError(SITE_COPY[currentLang].newsletter.unsubscribeInvalidLinkNotice);
          } else {
            setNewsletterUnsubEmail(normalizedEmail);
            setNewsletterLinkNotice('');
            setNewsletterLinkError(SITE_COPY[currentLang].newsletter.genericError);
          }
          setNewsletterOpen(true);
        });
        return undefined;
      }

      setNewsletterUnsubEmail(normalizedEmail || '');
      setNewsletterLinkError('');
      setNewsletterLinkNotice(SITE_COPY[langRef.current].newsletter.unsubscribeOldLinkNotice);
      setNewsletterOpen(true);
      return undefined;
    }

    return undefined;
  }, []);

  // Display settings popover: focus moves in on open; outside press, Tab-out, or Escape closes it
  useEffect(() => {
    if (!settingsOpen) return undefined;
    settingsPanelRef.current?.querySelector<HTMLElement>('button, input')?.focus();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Node ? e.target : null;
      if (!target) return;
      if (settingsPanelRef.current?.contains(target)) return;
      if (settingsTriggerRef.current?.contains(target)) return;
      setSettingsOpen(false);
    };
    const onFocusIn = (e: FocusEvent) => {
      if (!settingsPanelRef.current) return;
      if (isFocusOutsideElements(e.target, [settingsPanelRef.current, settingsTriggerRef.current])) {
        setSettingsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setSettingsOpen(false);
      settingsTriggerRef.current?.focus();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settingsOpen]);

  const topDockKind = activeStage === 'hero'
    ? 'none'
    : getTopControlsDockKind(activeStage, stageInteraction, copy, marbleUnavailable);

  const betaMailto = `mailto:${SITE_META.contactEmail}?subject=${encodeURIComponent(
    'Ainvtry Private Beta & Partnership Inquiry'
  )}`;

  const marbleFallback = (
    <div
      className="site-marble-stage is-webgl-fallback"
      data-motion-theme={theme}
      data-motion-variant={motionVariant}
      data-active-stage={activeStage}
      aria-hidden="true"
    >
      <div className="site-marble-veil" />
    </div>
  );

  return (
    <div
      ref={rootRef}
      className="site-root"
      style={{ '--site-ui-alpha': uiAlpha.toFixed(3) } as CSSProperties}
      data-site-theme={theme}
      data-site-visual={visualStyle}
      data-site-marble-mode={marbleMode}
      data-marble-unavailable={marbleUnavailable || undefined}
      data-active-view={activeView}
      data-active-stage={activeStage}
      data-embed-mode={isIrCoverEmbed ? 'ir-cover' : undefined}
    >
      {/* ================================================================
          PERSISTENT SINGLE-CANVAS 3D SILK + MARBLE + 4-STAGE DIRECTOR
          Deferred until after first paint so Hero & Studio paint immediately
         ================================================================ */}
      {heroThreeReady ? (
        <Suspense fallback={marbleFallback}>
          <MarbleErrorBoundary fallback={marbleFallback} onFailure={() => onBaseFallback(true)}>
            <SiteMarbleHero
              onFallbackChange={onBaseFallback}
              onFirstFrame={onBaseFrame}
              theme={theme}
              motionVariant={motionVariant}
              variantChangeOrigin={variantOrigin}
              activeStage={activeStage}
              glassPercent={transparencyPct}
              interaction={stageInteraction}
              onStageUiSync={handleUpdateInteraction}
              viewportRootRef={rootRef}
              reducedMotionOverride={motionOverrideEnabled}
              hideMarble={isIrCoverEmbed || activeStage === 'specs'}
              marbleControlMode={marbleMode}
              onStrikeControllerReady={handleMarbleStrikeReady}
              onGyroStatusChange={handleGyroStatusChange}
              onGyroRequesterReady={handleGyroRequesterReady}
              waveLink={heroWaveLink}
            />
          </MarbleErrorBoundary>
        </Suspense>
      ) : (
        marbleFallback
      )}

      <div className="site-shell">
        {/* ================================================================
            ZERO-CHROME EDITORIAL TOPBAR (MARBLE-HITTABLE IN HERO)
           ================================================================ */}
        {!isIrCoverEmbed && (
        <header className="site-header-stack">
          <div className="site-topbar">
            <div className="site-topbar-left site-utility-rail">
              <WeatherGlassDecorator compact hideParticles />
              <button
                type="button"
                className="site-utility-pill"
                data-marble-target="true"
                data-marble-action="click"
                onClick={(e) => runWithMarbleStrike(e, handleToggleTheme)}
                aria-label={lang === 'en' ? 'Toggle theme' : '라이트/다크 모드 전환'}
              >
                {theme === 'dark' ? (
                  <Sun size={13} aria-hidden="true" />
                ) : (
                  <Moon size={13} aria-hidden="true" />
                )}
                <span>{theme === 'dark' ? copy.nav.switchToLight : copy.nav.switchToDark}</span>
              </button>
            </div>

            <div className="site-topbar-center">
              <button
                type="button"
                className={`site-brand-pill ${activeStage === 'hero' ? 'is-home-active' : ''} ${
                  brandPillHidden ? 'is-away' : ''
                }`}
                data-marble-target={brandPillHidden ? undefined : 'true'}
                data-marble-action="click"
                onClick={(e) => runWithMarbleStrike(e, () => handleSelectStage('hero', 'brand'))}
                title={
                  activeStage === 'hero'
                    ? copy.nav.homeAria
                    : lang === 'ko'
                      ? '로고를 누르면 홈으로 돌아갑니다'
                      : 'Tap logo to return Home'
                }
                aria-label={
                  activeStage === 'hero'
                    ? copy.nav.homeAria
                    : lang === 'ko'
                      ? '홈으로 돌아가기 (iNVTRY 로고)'
                      : 'Return to Home (iNVTRY logo)'
                }
                aria-current={activeStage === 'hero' ? 'page' : undefined}
              >
                <SiteBrandMark theme={theme} size="nav" />
              </button>

              {activeStage !== 'hero' && (
                <div
                  className={`site-home-callout ${homeCalloutOpen ? 'is-visible' : ''} ${
                    topDockKind !== 'none' ? 'site-home-callout--over-dock' : ''
                  }`}
                  role="status"
                  aria-live="polite"
                  data-home-callout="true"
                >
                  <button
                    type="button"
                    className="site-home-callout-action"
                    onClick={() => handleSelectStage('hero', 'brand')}
                  >
                    <Home size={12} strokeWidth={2.2} aria-hidden="true" />
                    <span>
                      {lang === 'ko'
                        ? '로고를 누르면 홈으로 이동합니다'
                        : 'Tap logo to return Home'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="site-home-callout-close"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setHomeCalloutOpen(false);
                    }}
                    aria-label={lang === 'ko' ? '안내 닫기' : 'Dismiss hint'}
                  >
                    <X size={11} strokeWidth={2.4} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            <div className="site-topbar-right site-utility-rail">
              <WeatherGlassDecorator compact hideParticles />
              <button
                ref={settingsTriggerRef}
                type="button"
                className={`site-utility-pill site-utility-pill--icon ${
                  settingsOpen ? 'is-mode-active' : ''
                }`}
                data-no-marble="true"
                data-testid="site-settings-toggle"
                aria-expanded={settingsOpen}
                aria-controls="site-settings-panel"
                aria-label={lang === 'ko' ? '화면 설정' : 'Display settings'}
                title={lang === 'ko' ? '화면 설정' : 'Display settings'}
                onClick={() => {
                  triggerHaptic('selection');
                  setSettingsOpen((prev) => !prev);
                }}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
              </button>
              <span className="site-utility-sep" aria-hidden="true" />
              <button
                type="button"
                className="site-utility-pill"
                data-marble-target="true"
                data-marble-action="click"
                onClick={(e) => runWithMarbleStrike(e, handleToggleLang)}
                aria-label={lang === 'en' ? 'Switch language to Korean' : '영어로 전환'}
              >
                <Globe size={13} aria-hidden="true" />
                <span>{copy.nav.switchLang}</span>
              </button>
            </div>
          </div>
          {settingsOpen && (
            <div
              ref={settingsPanelRef}
              id="site-settings-panel"
              className="site-settings-panel"
              role="group"
              aria-label={lang === 'ko' ? '화면 설정' : 'Display settings'}
              data-no-marble="true"
              data-hud-surface="true"
            >
              <div className="site-settings-row">
                <span className="site-settings-label">
                  {lang === 'ko' ? '배경 분위기' : 'Backdrop'}
                </span>
                <button
                  type="button"
                  className="site-settings-btn site-settings-btn--text"
                  onClick={(e) => toggleSilkFromElement(e.currentTarget)}
                  aria-label={
                    lang === 'en'
                      ? `Change backdrop, now ${activeVariantMeta.labelEn}`
                      : `배경 분위기 바꾸기, 지금은 ${activeVariantMeta.labelKo}`
                  }
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>
                    {lang === 'en' ? activeVariantMeta.shortEn : activeVariantMeta.shortKo}
                  </span>
                </button>
              </div>
              <div className="site-settings-row">
                <span className="site-settings-label">
                  {lang === 'ko' ? '구슬 움직임' : 'Marble'}{' '}
                  <strong>
                    {marbleMode === 'click'
                      ? lang === 'ko'
                        ? '클릭'
                        : 'Click'
                      : lang === 'ko'
                        ? '기울기'
                        : 'Tilt'}
                  </strong>
                </span>
                <button
                  type="button"
                  className={`site-settings-btn ${
                    marbleMode === 'free' ? 'is-mode-active' : ''
                  }`}
                  data-testid="site-marble-mode-toggle"
                  aria-pressed={marbleMode === 'free'}
                  onClick={handleToggleMarbleMode}
                  title={
                    lang === 'en'
                      ? marbleMode === 'click'
                        ? 'Marble: Click-to-move (Switch to Gyro & physics)'
                        : 'Marble: Gyro & physics (Switch to Click-to-move)'
                      : marbleMode === 'click'
                        ? '구슬: 클릭 이동 (자이로·물리 모드로 전환)'
                        : '구슬: 자이로·물리 (클릭 이동 모드로 전환)'
                  }
                  aria-label={
                    lang === 'en'
                      ? marbleMode === 'click'
                        ? 'Marble mode: Click-to-move. Switch to Gyro physics.'
                        : 'Marble mode: Gyro physics. Switch to Click-to-move.'
                      : marbleMode === 'click'
                        ? '구슬 모드: 클릭 이동. 자이로·물리 모드로 전환'
                        : '구슬 모드: 자이로·물리. 클릭 이동 모드로 전환'
                  }
                >
                  {marbleMode === 'click' ? (
                    <MousePointerClick size={14} aria-hidden="true" />
                  ) : (
                    <Compass size={14} aria-hidden="true" />
                  )}
                </button>
              </div>
              <div className="site-settings-row">
                <span className="site-settings-label">
                  {lang === 'ko' ? '이미지 스타일' : 'Image style'}{' '}
                  <strong>
                    {visualStyle === 'real'
                      ? lang === 'ko'
                        ? '실사'
                        : 'Photo'
                      : lang === 'ko'
                        ? '클레이'
                        : 'Clay'}
                  </strong>
                </span>
                <button
                  type="button"
                  className={`site-settings-btn ${visualStyle === 'clay' ? 'is-mode-active' : ''}`}
                  data-testid="site-visual-style-toggle"
                  aria-pressed={visualStyle === 'clay'}
                  onClick={handleToggleVisualStyle}
                  title={
                    lang === 'en'
                      ? visualStyle === 'real'
                        ? 'Switch visuals to Clay illustration'
                        : 'Switch visuals to Photorealistic'
                      : visualStyle === 'real'
                        ? '클레이 일러스트 스타일로 전환'
                        : '실사 스타일로 전환'
                  }
                  aria-label={
                    lang === 'en'
                      ? visualStyle === 'real'
                        ? 'Visual style: Photo. Switch to Clay.'
                        : 'Visual style: Clay. Switch to Photo.'
                      : visualStyle === 'real'
                        ? '이미지 스타일: 실사. 클레이로 전환'
                        : '이미지 스타일: 클레이. 실사로 전환'
                  }
                >
                  {visualStyle === 'real' ? (
                    <Camera size={14} aria-hidden="true" />
                  ) : (
                    <Palette size={14} aria-hidden="true" />
                  )}
                </button>
              </div>
              <label className="site-settings-row">
                <span className="site-settings-label">
                  {copy.nav.opacityLabel} <strong>{transparencyPct}%</strong>
                </span>
                <input
                  type="range"
                  className="site-settings-range"
                  min={4}
                  max={90}
                  step={1}
                  value={transparencyPct}
                  aria-label={copy.nav.opacityLabel}
                  aria-valuetext={`${transparencyPct}%`}
                  onChange={(e) => applyUiAlpha(1 - Number(e.target.value) / 100)}
                />
              </label>
              <button
                type="button"
                className="site-settings-link"
                aria-haspopup="dialog"
                aria-expanded={analyticsOpen}
                onClick={() => {
                  triggerHaptic('selection');
                  // The sheet returns focus to whatever had it, so hand it to the trigger that stays
                  settingsTriggerRef.current?.focus();
                  setSettingsOpen(false);
                  setAnalyticsOpen(true);
                }}
              >
                <BarChart3 size={14} aria-hidden="true" />
                <span>{lang === 'ko' ? '화면 이동 기록 보기' : 'View stage activity'}</span>
              </button>
            </div>
          )}
        </header>
        )}

        {/* ================================================================
            CENTRAL SPATIAL STAGE: EDITORIAL HERO OR LIVE STUDIO / 3D + HUD
           ================================================================ */}
        <main className="site-stage">
          {!isIrCoverEmbed && (isIosWebKit ? activeStage === 'studio' : hasVisitedStudio) && (
            <StageErrorBoundary
              lang={lang}
              createScreen={createStudio}
              placeholder={(error) => (
                <div
                  className="site-live-app-stage"
                  data-full-studio="true"
                  data-hidden={activeStage !== 'studio'}
                  aria-hidden={!error}
                >
                  {error}
                </div>
              )}
            >
              {(LiveAppStageOverlay) => (
                <LiveAppStageOverlay
                  screen={stageInteraction.studioPreviewScreen}
                  lang={lang}
                  theme={theme}
                  mood={motionVariant}
                  isSheetExpanded={false}
                  isVisible={activeStage === 'studio'}
                  fullStudio
                  onSelectScreen={(nextScreen) =>
                    handleUpdateInteraction({ studioPreviewScreen: nextScreen })
                  }
                />
              )}
            </StageErrorBoundary>
          )}

          {isIrCoverEmbed || activeStage === 'hero' ? (
            <section
              key="hero"
              tabIndex={isIrCoverEmbed ? undefined : 0}
              className={isIrCoverEmbed ? 'site-view site-view--home' : `site-view site-view--home site-landing${isFirstHomeView ? ' is-first-view' : ''}`}
            >
              <div className="site-hero-grid">
                <div className="site-hero-editorial">
                  <p className="site-hero-eyebrow">
                    <span className="site-hero-diamond" aria-hidden="true">
                      ◆
                    </span>
                    <span>{copy.hero.kicker}</span>
                  </p>

                  {isIrCoverEmbed ? (
                    <h1 className="site-hero-title site-hero-title--brand">
                      <span className="site-hero-title-line">
                        {copy.hero.titleLead.split(/(인벤토리|inventory)/i).map((part, idx) =>
                          /^(인벤토리|inventory)$/i.test(part) ? (
                            <span key={idx} className="site-hero-title-highlight">
                              {part}
                            </span>
                          ) : part ? (
                            <span key={idx} className="site-hero-title-sheen">
                              {part}
                            </span>
                          ) : null,
                        )}
                      </span>
                      <span className="site-hero-brand-line" aria-label={copy.hero.titleAccent}>
                        <SiteBrandMark theme={theme} size="hero" />
                      </span>
                      {isIrCoverEmbed && (
                        <span className="site-hero-ir-wordmark">
                          {lang === 'ko'
                            ? '손 안에 들고 다니는 나의 옷장'
                            : 'Your real closet, always in your hand'}
                        </span>
                      )}
                    </h1>
                  ) : (
                    <h1 className="site-landing-title" data-logo={heroLogoAt ?? undefined}>
                      {heroLogoAt === 'above' && heroLogo}
                      {(() => {
                        const lead = copy.hero.titleLead;
                        const cut = lead.lastIndexOf(', ');
                        const head = cut >= 0 ? lead.slice(0, cut + 2) : '';
                        const tail = cut >= 0 ? lead.slice(cut + 2) : lead;
                        return (
                          <>
                            {head}
                            <span className="site-landing-title-keep">
                              {tail.split(/(인벤토리)/).map((part, idx) =>
                                part === '인벤토리' ? (
                                  <span key={idx} className="site-hero-title-highlight">
                                    {part}
                                  </span>
                                ) : (
                                  part
                                ),
                              )}
                            </span>
                          </>
                        );
                      })()}
                      {heroLogoAt === 'below' && heroLogo}
                      {lang === 'en' && !heroLogoAt && (
                        <>
                          {' '}
                          <span className="site-hero-title-highlight">{copy.hero.titleAccent}</span>
                        </>
                      )}
                    </h1>
                  )}

                  {!isIrCoverEmbed && (
                    <>
                      <p className="site-hero-subtitle">{copy.hero.subtitle.replace('. ', '.\n')}</p>
                      <p className="site-hero-tech">{copy.hero.heroTech}</p>
                    </>
                  )}

                  {!isIrCoverEmbed && (
                    <HeroIrMenu
                      lang={lang}
                      theme={theme}
                      deckHref={`${SITE_IR_DECK_HREF}?lang=${lang}&theme=${theme}&mood=${motionVariant}&visual=${visualStyle}`}
                      reducedMotion={effectiveReducedMotion}
                      onOpen={(el) => snowLayerRef.current?.impact(el)}
                      runLinkWithMarbleStrike={runLinkWithMarbleStrike}
                    />
                  )}

                  <div
                    className={`site-hero-inception ${isIrCoverEmbed ? 'site-hero-inception--ir-cover' : ''}`}
                    data-testid="site-hero-nvidia-inception"
                    data-no-marble="true"
                  >
                    <img
                      src={BRAND_LOGO_ASSETS.nvidiaInceptionBadge}
                      alt={copy.inception.badgeAlt}
                      className="site-hero-inception-badge"
                      width={106}
                      height={46}
                      decoding="async"
                    />
                    <span className="site-hero-inception-label">{copy.inception.heroLabel}</span>
                  </div>


                  {!isIrCoverEmbed &&
                    (systemReducedMotion ||
                      (!effectiveReducedMotion &&
                        marbleMode === 'free' &&
                        gyroRequiresPermission &&
                        gyroStatus !== 'granted' &&
                        gyroStatus !== 'attached' &&
                        gyroStatus !== 'unsupported')) && (
                    <div className="site-hero-motion-strip" data-no-marble="true">
                      <div className="site-hero-motion-row">
                        {systemReducedMotion && !motionOverrideEnabled ? (
                          <button
                            type="button"
                            className="site-motion-pill"
                            data-testid="site-enable-3d-motion-btn"
                            onClick={handleEnableSite3dMotion}
                          >
                            <Sparkles size={13} aria-hidden="true" />
                            <span>
                              {lang === 'ko'
                                ? '동작 줄이기 감지 · 3D 모션 켜기'
                                : 'Reduced Motion · Enable 3D Motion'}
                            </span>
                          </button>
                        ) : systemReducedMotion && motionOverrideEnabled ? (
                          <button
                            type="button"
                            className="site-motion-pill site-motion-pill--subtle site-motion-pill--active"
                            data-testid="site-disable-3d-motion-btn"
                            aria-pressed="true"
                            onClick={handleDisableSite3dMotion}
                          >
                            <Sparkles size={12} aria-hidden="true" />
                            <span>
                              {lang === 'ko' ? '3D 모션 켜짐 · 끄기' : '3D Motion On · Pause'}
                            </span>
                          </button>
                        ) : null}

                        {!effectiveReducedMotion &&
                          marbleMode === 'free' &&
                          gyroRequiresPermission &&
                          gyroStatus !== 'granted' &&
                          gyroStatus !== 'attached' &&
                          gyroStatus !== 'unsupported' && (
                            <button
                              type="button"
                              className={`site-motion-pill ${
                                gyroStatus === 'denied' ? 'site-motion-pill--blocked' : ''
                              }`}
                              data-testid="site-enable-gyro-btn"
                              onClick={handleRequestIosGyro}
                            >
                              <Compass size={13} aria-hidden="true" />
                              <span>
                                {gyroStatus === 'denied'
                                  ? lang === 'ko'
                                    ? '기울기 권한 거부됨 · 탭 재시작'
                                    : 'Tilt Blocked · Reopen Tab'
                                  : gyroStatus === 'pending'
                                    ? lang === 'ko'
                                      ? '기울기 권한 확인 중…'
                                      : 'Requesting Tilt…'
                                    : lang === 'ko'
                                      ? '기울기 센서 켜기'
                                      : 'Enable Tilt Gyro'}
                              </span>
                            </button>
                          )}
                      </div>

                      {systemReducedMotion && !motionOverrideEnabled && (
                        <p className="site-motion-hint">
                          {lang === 'ko'
                            ? '기기 동작 줄이기 설정을 유지한 채 ainvtry.com에서만 3D·기울기를 켭니다'
                            : 'Enables 3D motion & tilt on ainvtry.com while keeping iOS Reduce Motion on'}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
          ) : (
            <>
              {activeStage !== 'studio' && (
                <StageErrorBoundary
                  lang={lang}
                  createScreen={createStageHud}
                  placeholder={(error) => (
                    <div
                      className={error ? 'site-hud-panel' : 'site-hud-panel site-view-loading'}
                      data-stage={activeStage}
                      data-top-dock={topDockKind}
                      data-layout-mode={activeStage === 'about' ? 'sheet' : 'split'}
                      data-sheet-expanded="false"
                      aria-hidden={!error}
                    >
                      {error}
                    </div>
                  )}
                >
                  {(SiteStageHud) => (
                    <SiteStageHud
                      marbleUnavailable={marbleUnavailable}
                      activeStage={activeStage}
                      copy={copy}
                      lang={lang}
                      theme={theme}
                      mood={motionVariant}
                      visualStyle={visualStyle}
                      betaMailto={betaMailto}
                      interaction={stageInteraction}
                      selectedPrivacyShield={selectedPrivacyShield}
                      onSelectPrivacyShield={handleSelectPrivacyShield}
                      onUpdateInteraction={handleUpdateInteraction}
                      onOpenLiveStudio={handleOpenLiveStudio}
                      motionBanner={
                        systemReducedMotion && !motionOverrideEnabled ? (
                          <div className="site-stage-motion-banner" data-no-marble="true">
                            <button
                              type="button"
                              className="site-motion-pill"
                              data-testid="site-stage-enable-3d-motion-btn"
                              onClick={handleEnableSite3dMotion}
                            >
                              <Sparkles size={13} aria-hidden="true" />
                              <span>
                                {lang === 'ko'
                                  ? '동작 줄이기 · 3D 모션 켜기'
                                  : 'Reduced Motion · Enable 3D'}
                              </span>
                            </button>
                          </div>
                        ) : null
                      }
                    />
                  )}
                </StageErrorBoundary>
              )}
            </>
          )}
        </main>

        {/* ================================================================
            UNIFIED ARCHITECTURAL 4-STAGE HAIRLINE RAIL + FOOTER
           ================================================================ */}
        {!isIrCoverEmbed && (
        <div className="site-bottom-stack">
          <nav
            className="site-pinball-dock site-dock"
            aria-label={lang === 'ko' ? '주요 스테이지 탐색' : 'Primary stage navigation'}
          >
            <WeatherGlassDecorator />
            <div className="site-dock-pills">
              {BOTTOM_STAGE_PILLS.map((pill, idx) => {
                const isSelected = activeStage === pill.stageId;
                const isBursting = rippleBurst?.stageId === pill.stageId;
                const isStudioLaunch = pill.stageId === 'studio';
                const stageIndex = String(idx + 1).padStart(2, '0');
                const handleWarmPill = () => {
                  const loadScreen = isStudioLaunch ? loadStudio : loadStageHud;
                  void loadScreen().catch(() => {});
                  if (!isStudioLaunch && pill.stageId !== 'specs') warmStageModule(pill.stageId);
                };
                return (
                  <button
                    key={pill.stageId}
                    type="button"
                    className={`site-pinball-bumper site-dock-pill ${
                      isStudioLaunch ? 'site-dock-pill--launch' : ''
                    } ${isSelected ? 'is-active' : ''} ${isBursting ? 'is-ripple-burst' : ''}`}
                    data-marble-target="true"
                    data-marble-action="click"
                    data-stage-pill={pill.stageId}
                    aria-label={isStudioLaunch ? copy.hero.primaryCta : undefined}
                    aria-pressed={isSelected}
                    aria-current={isSelected ? 'page' : undefined}
                    onPointerEnter={handleWarmPill}
                    onFocus={handleWarmPill}
                    onClick={(e) =>
                      runWithMarbleStrike(e, () => handleSelectStage(pill.stageId, 'dock'), {
                        preWarm: () => {
                          handleWarmPill();
                          if (isStudioLaunch) warmStageModule('studio');
                        },
                      })
                    }
                  >
                    {isStudioLaunch && activeStage === 'hero' && !isIrCoverEmbed && (
                      // 첫 화면 체험 안내: 말풍선은 01 버튼의 일부라 누르면 01과 똑같이 샘플 계정으로 들어가요.
                      <span className="site-dock-pill-bubble" data-testid="site-studio-try-bubble">
                        {copy.hero.tryCta}
                      </span>
                    )}
                    <span className="site-dock-pill-num" aria-hidden="true">
                      {stageIndex}
                    </span>
                    {isStudioLaunch ? (
                      <span className="site-dock-pill-label">
                        <span className="site-dock-pill-label--full">
                          {lang === 'ko' ? '라이브 스튜디오' : 'Live Studio'}
                        </span>
                        <span className="site-dock-pill-label--compact" aria-hidden="true">
                          {lang === 'ko' ? '스튜디오' : 'Studio'}
                        </span>
                      </span>
                    ) : (
                      <span className="site-dock-pill-label">{copy.nav[pill.navKey]}</span>
                    )}
                    {isStudioLaunch && (
                      <ArrowRight size={13} className="site-dock-pill-arrow" aria-hidden="true" />
                    )}
                    {isBursting && (
                      <span
                        key={rippleBurst.seq}
                        className="site-dock-burst-ring"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="site-bottombar-tray" data-marble-floor="true">
            <footer className="site-bottombar">
              <div className="site-bottombar-left">
                <span className="site-bottombar-rights">{copy.footer.rights}</span>
                <a
                  href={`mailto:${SITE_META.contactEmail}`}
                  className="site-bottombar-link site-bottombar-email"
                >
                  {SITE_META.contactEmail}
                </a>
                <button
                  type="button"
                  data-no-marble="true"
                  className={`site-bottombar-link site-bottombar-newsletter ${
                    newsletterOpen ? 'is-active' : ''
                  }`}
                  aria-label={copy.footer.newsletter}
                  aria-haspopup="dialog"
                  aria-expanded={newsletterOpen}
                  onClick={(e) =>
                    runWithMarbleStrike(e, () => {
                      triggerHaptic('selection');
                      setNewsletterOpen(true);
                    })
                  }
                >
                  <Mail size={13} aria-hidden="true" />
                  <span className="site-bottombar-link-full">{copy.footer.newsletter}</span>
                  <span className="site-bottombar-link-short" aria-hidden="true">
                    {copy.footer.newsletterShort}
                  </span>
                </button>
                <button
                  type="button"
                  className="site-bottombar-link"
                  aria-label={copy.footer.privacy}
                  onClick={(e) =>
                    runWithMarbleStrike(e, () => {
                      triggerHaptic('selection');
                      setLegalDoc('privacy');
                    })
                  }
                >
                  <span className="site-bottombar-link-full">{copy.footer.privacy}</span>
                  <span className="site-bottombar-link-short" aria-hidden="true">
                    {lang === 'ko' ? '개인정보' : 'Privacy'}
                  </span>
                </button>
                <button
                  type="button"
                  className="site-bottombar-link"
                  aria-label={copy.footer.terms}
                  onClick={(e) =>
                    runWithMarbleStrike(e, () => {
                      triggerHaptic('selection');
                      setLegalDoc('terms');
                    })
                  }
                >
                  <span className="site-bottombar-link-full">{copy.footer.terms}</span>
                  <span className="site-bottombar-link-short" aria-hidden="true">
                    {lang === 'ko' ? '약관' : 'Terms'}
                  </span>
                </button>
                <a
                  href="/support/"
                  data-no-marble="true"
                  className="site-bottombar-link"
                  data-testid="site-support-link"
                >
                  {lang === 'ko' ? '지원' : 'Support'}
                </a>
                <a
                  href={`${resolveMinigamePath()}?lang=${lang}`}
                  data-no-marble="true"
                  className="site-bottombar-link site-bottombar-minigame"
                  onPointerEnter={prefetchMinigame}
                  onFocus={prefetchMinigame}
                  onTouchStart={prefetchMinigame}
                  onClick={(e) =>
                    runLinkWithMarbleStrike(e, (href) => {
                      window.location.assign(href);
                    })
                  }
                  aria-label={
                    lang === 'ko'
                      ? '오프라인 APPLE 10 미니게임 열기'
                      : 'Open offline APPLE 10 minigame'
                  }
                >
                  <Gamepad2 size={13} aria-hidden="true" />
                  <span className="site-bottombar-link-full">
                    {lang === 'ko' ? '미니게임' : 'Minigame'}
                  </span>
                  <span className="site-bottombar-link-short" aria-hidden="true">
                    {lang === 'ko' ? '게임' : 'Game'}
                  </span>
                </a>
              </div>
            </footer>
          </div>
        </div>
        )}
      </div>

      {startLog.enabled && (
        <SiteStartHud reduced={effectiveReducedMotion} lowEnd={lowEnd} snowLevel={snowLevel} />
      )}
      {snowReady && !isIrCoverEmbed && snowLevel > 0 && (
        <SnowErrorBoundary>
          <Suspense fallback={null}>
            <SiteSnowLayer
              ref={snowLayerRef}
              prefer2d={lowEnd}
              baseFrame={baseFrame}
              strikeRef={marbleStrikeRef}
              rootRef={rootRef}
              theme={theme}
              lang={lang}
              activeStage={activeStage}
              reducedMotion={effectiveReducedMotion}
              onSnowmanGreet={handleSnowmanGreet}
              onRendererChange={setSnowRenderer}
            />
          </Suspense>
        </SnowErrorBoundary>
      )}

      {!isIrCoverEmbed && (
        <>
          <SiteStageAnalytics
            isOpen={analyticsOpen}
            lang={lang}
            snapshot={analyticsSnapshot}
            onClose={() => setAnalyticsOpen(false)}
            onReset={handleResetAnalytics}
            onNavigateStage={handleNavigateFromAnalytics}
          />

          <SiteNewsletterModal
            isOpen={newsletterOpen}
            copy={copy.newsletter}
            lang={lang}
            externalNotice={newsletterLinkNotice}
            externalError={newsletterLinkError}
            externalUnsubscribeEmail={newsletterUnsubEmail}
            onClose={() => {
              setNewsletterOpen(false);
              setNewsletterLinkNotice('');
              setNewsletterLinkError('');
              setNewsletterUnsubEmail('');
            }}
          />

          <SiteLegalModal
            doc={legalDoc}
            copy={copy.legal}
            lang={lang}
            onClose={handleCloseLegal}
          />

          <SiteOfflineGameModal
            isOpen={offlineModalOpen}
            isPlayingInline={offlineGameInlineOpen}
            health={connectionHealth}
            lang={lang}
            onPlayInline={() => {
              triggerHaptic('selection');
              offlineDismissedRef.current = true;
              setOfflineModalOpen(false);
              setOfflineGameInlineOpen(true);
            }}
            onExitInline={() => {
              triggerHaptic('selection');
              setOfflineGameInlineOpen(false);
            }}
            onDismiss={() => {
              offlineDismissedRef.current = true;
              setOfflineModalOpen(false);
            }}
          />
          <WeatherGlassThreeHost ready={heroThreeReady && glassMayRun} />
        </>
      )}
    </div>
  );
}
