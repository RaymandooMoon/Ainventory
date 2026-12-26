import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Gamepad2, Play, WifiOff, X } from 'lucide-react';
import heroEmblem3dUrl from '../minigame/assets/hero-emblem-3d.webp';
import { resolveMinigamePath, type ConnectionHealth } from '../utils/offlineGameBridge.ts';
import {
  MODAL_LAYER_PRIORITY,
  createModalKeydownController,
  registerModalLayer,
  restoreFocusSafely,
  trapFocusInContainer,
} from './modalFocusTrap.ts';
import type { SiteLang } from './siteContent.ts';

const createGame = () => lazy(() => import('../minigame/FruitBoxGamePage.tsx'));

type GameFailure = 'files' | 'game';

/** What the browsers say when a file of the game does not arrive; anything else is the game's own fault. */
const isMissingFile = (error: unknown) =>
  /dynamically imported module|importing a module script|module script failed|preload css/i.test(
    error instanceof Error ? error.message : String(error)
  );

/** This card comes up when the connection is down, so the game's own files may well not arrive. */
class GameLoadBoundary extends Component<{
  fallback: (why: GameFailure) => ReactNode;
  children: ReactNode;
}> {
  state: { why: GameFailure | null } = { why: null };

  static getDerivedStateFromError(error: unknown): { why: GameFailure } {
    return { why: isMissingFile(error) ? 'files' : 'game' };
  }

  componentDidCatch(error: unknown) {
    console.error('[offline game]', error);
  }

  render() {
    return this.state.why ? this.props.fallback(this.state.why) : this.props.children;
  }
}

export interface SiteOfflineGameModalProps {
  readonly isOpen: boolean;
  readonly isPlayingInline: boolean;
  readonly health: ConnectionHealth;
  readonly lang: SiteLang;
  readonly onPlayInline: () => void;
  readonly onExitInline: () => void;
  readonly onDismiss: () => void;
}

export default function SiteOfflineGameModal({
  isOpen,
  isPlayingInline,
  health,
  lang,
  onPlayInline,
  onExitInline,
  onDismiss,
}: SiteOfflineGameModalProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<HTMLDivElement | null>(null);
  const playBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  // A lazy screen that failed once keeps its failure, so every try gets a new one.
  const [game, setGame] = useState(() => ({ Screen: createGame(), attempt: 0 }));
  const newTry = () => setGame((prev) => ({ Screen: createGame(), attempt: prev.attempt + 1 }));

  // Leaving the game leaves its failure behind too.
  useEffect(() => (isPlayingInline ? newTry : undefined), [isPlayingInline]);

  const isOverlayActive = isOpen || isPlayingInline;
  const onDismissRef = useRef(onDismiss);
  const onExitRef = useRef(onExitInline);
  useEffect(() => {
    onDismissRef.current = onDismiss;
    onExitRef.current = onExitInline;
  }, [onDismiss, onExitInline]);

  useEffect(() => {
    if (!isOverlayActive) return undefined;
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const saved = prevFocusRef.current;
      prevFocusRef.current = null;
      restoreFocusSafely(saved);
    };
  }, [isOverlayActive]);

  useEffect(() => {
    if (!isOpen || isPlayingInline) return undefined;
    playBtnRef.current?.focus();

    const keyController = createModalKeydownController({
      priority: MODAL_LAYER_PRIORITY.offline,
      getContainer: () => cardRef.current,
      onEscape: () => onDismissRef.current(),
    });

    window.addEventListener('keydown', keyController.onKeyDown, true);
    return () => {
      keyController.dispose();
      window.removeEventListener('keydown', keyController.onKeyDown, true);
    };
  }, [isOpen, isPlayingInline]);

  // The game covers every other dialog: they must leave its keys alone, and Tab stays inside. It has its own Escape.
  useEffect(() => {
    if (!isPlayingInline) return undefined;
    const layer = registerModalLayer(MODAL_LAYER_PRIORITY.offline, () => gameRef.current);
    const onKeyDown = (e: KeyboardEvent) => {
      if (!layer.isTop() || !gameRef.current) return;
      // Until the game is here, nothing else answers Escape.
      if (e.key === 'Escape' && gameRef.current.querySelector('.site-offline-loading')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onExitRef.current();
        return;
      }
      trapFocusInContainer(e, gameRef.current);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      layer.dispose();
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isPlayingInline]);

  const minigameHref = `${resolveMinigamePath()}?lang=${lang}`;

  if (isPlayingInline) {
    const { Screen, attempt } = game;
    const waitingCard = (message: ReactNode, failed: boolean) => (
      <div
        className="site-modal-backdrop site-offline-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="APPLE 10 // 3D"
      >
        <div className="site-modal-card site-offline-card">
          <div className="site-modal-body">
            <p className="site-offline-loading" role={failed ? 'alert' : 'status'}>
              {message}
            </p>
            {failed && (
              <button type="button" className="site-offline-play-btn" onClick={newTry} autoFocus>
                {lang === 'ko' ? '다시 시도' : 'Try again'}
              </button>
            )}
            {/* Some browsers keep a failed file for as long as this page is open; a page of its own starts clean. */}
            {failed && (
              <a href={minigameHref} className="site-offline-route-btn">
                {lang === 'ko' ? '게임 페이지로 가기' : 'Open the game page'}
              </a>
            )}
            <button
              type="button"
              className="site-offline-route-btn"
              onClick={onExitInline}
            >
              {lang === 'ko' ? '그만두기' : 'Cancel'}
            </button>
          </div>
        </div>
      </div>
    );
    return (
      <div ref={gameRef} style={{ display: 'contents' }}>
        <GameLoadBoundary
          key={attempt}
          fallback={(why) =>
            waitingCard(
              why === 'files'
                ? lang === 'ko'
                  ? '게임을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'
                  : "Couldn't load the game. Check your connection."
                : lang === 'ko'
                  ? '게임을 여는 중에 문제가 생겼어요.'
                  : 'Something went wrong while opening the game.',
              true
            )
          }
        >
          <Suspense
            fallback={waitingCard(lang === 'ko' ? 'APPLE 10 // 3D 준비 중…' : 'Loading APPLE 10 // 3D…', false)}
          >
            <Screen autoStart lang={lang} onExit={onExitInline} />
          </Suspense>
        </GameLoadBoundary>
      </div>
    );
  }

  if (!isOpen) return null;

  const isOffline = health === 'offline';

  const title =
    lang === 'ko'
      ? isOffline
        ? '오프라인 상태'
        : '연결 불안정'
      : isOffline
        ? 'Offline'
        : 'Weak Signal';

  return (
    <div
      className="site-modal-backdrop site-offline-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="site-offline-game-title"
      data-testid="site-offline-game-modal"
      onClick={onDismiss}
    >
      <div
        ref={cardRef}
        className="site-modal-card site-offline-card"
        tabIndex={-1}
        data-no-marble="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="site-modal-head">
          <div>
            <p className="site-offline-kicker">
              <WifiOff size={13} aria-hidden="true" />
              <span>{isOffline ? 'OFFLINE' : 'LOW SIGNAL'}</span>
            </p>
            <h2 id="site-offline-game-title" className="site-modal-title">
              {title}
            </h2>
          </div>

          <button
            type="button"
            className="site-modal-close"
            onClick={onDismiss}
            aria-label={lang === 'ko' ? '닫기' : 'Close'}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="site-modal-body">
          <div className="site-offline-hero-banner" aria-hidden="true">
            <div className="site-offline-hero-glow" />
            <div className="site-offline-hero-content">
              <span className="site-offline-badge">
                <Gamepad2 size={14} />
                <span>APPLE 10 // 3D</span>
              </span>
              <strong>{lang === 'ko' ? '드래그로 합 10 만들기' : 'Drag to Make 10'}</strong>
            </div>
            <img
              src={heroEmblem3dUrl}
              alt=""
              width={64}
              height={64}
              className="site-offline-hero-emblem"
              decoding="async"
            />
          </div>

          <div className="site-offline-actions">
            <button
              ref={playBtnRef}
              type="button"
              className="site-offline-play-btn"
              data-testid="site-offline-play-inline"
              onClick={onPlayInline}
            >
              <Play size={16} fill="currentColor" aria-hidden="true" />
              <span>{lang === 'ko' ? '바로 플레이' : 'Play Now'}</span>
            </button>

            <a href={minigameHref} className="site-offline-route-btn">
              <span>/minigame</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
