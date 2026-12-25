import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  Flame,
  Lightbulb,
  Music,
  Palette,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  registerOfflineMinigameServiceWorker,
  subscribeConnectionHealth,
  type ConnectionHealth,
} from '../utils/offlineGameBridge.ts';
import { createArcadeAudioEngine, type ArcadeAudioController } from './arcadeAudioEngine.ts';
import {
  CLASSIC_DURATION_SEC,
  HINT_PENALTY_POINTS,
  LEADERBOARD_MIN_SCORE,
  applyClearSelection,
  applyHintPenalty,
  computeArcadeRank,
  createFruitBoxGame,
  evaluateSelectionRect,
  findHintMove,
  formatTimerDisplay,
  isLeaderboardEligible,
  type BoardOrientation,
  type FruitBoxGameState,
  type FruitBoxMode,
  type GridSelectionRect,
  type SelectionEvaluation,
} from './fruitBoxEngine.ts';
import {
  EMPTY_LEADERBOARD,
  fetchLeaderboard,
  readFruitBoxPreferences,
  readFruitBoxRecords,
  readLastPlayerName,
  readLocalLeaderboard,
  saveGameResultToRecords,
  submitLeaderboardScore,
  writeFruitBoxPreferences,
  type FruitBoxPreferences,
  type FruitBoxRecords,
  type FruitBoxVisualStyle,
  type LeaderboardSnapshot,
} from './fruitBoxStorage.ts';
import { MINIGAME_ASSETS, preloadMinigameAssets } from './assets/minigameAssetManifest.ts';
import { createAppleArcadeCanvas2D } from './three/AppleArcadeCanvas2D.ts';
import {
  createAppleArcadeStage,
  type AppleStageController,
  type SelectionVisualState,
} from './three/AppleArcadeStage.ts';
import { createPaperBoard2D } from './three/PaperBoard2D.ts';
import './minigame.css';

type GamePhase = 'title' | 'playing' | 'gameover';

interface FloatingCallout {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly pointsText: string;
  readonly subText: string;
  readonly isGolden: boolean;
}

export type MinigameLang = 'ko' | 'en';

export interface FruitBoxGamePageProps {
  /** When provided, renders as an instant full-screen overlay inside the parent app instead of navigating away. */
  readonly onExit?: () => void;
  /** Optional initial start flag (e.g., auto-starting when launched from offline popup). */
  readonly autoStart?: boolean;
  /** Optional UI language override (falls back to ?lang=, localStorage, then browser language). */
  readonly lang?: MinigameLang;
}

const SITE_LANG_STORAGE_KEY = 'ainvtry_site_lang';

function resolveInitialMinigameLang(propLang?: MinigameLang): MinigameLang {
  if (propLang === 'ko' || propLang === 'en') return propLang;
  if (typeof window !== 'undefined') {
    try {
      const qLang = new URLSearchParams(window.location.search).get('lang');
      if (qLang === 'ko' || qLang === 'en') return qLang;
    } catch {
      // Ignore invalid search strings
    }
    try {
      const stored = window.localStorage.getItem(SITE_LANG_STORAGE_KEY);
      if (stored === 'ko' || stored === 'en') return stored;
    } catch {
      // Ignore blocked storage
    }
  }
  if (typeof navigator !== 'undefined') {
    const primary =
      (Array.isArray(navigator.languages) &&
        navigator.languages.find((entry) => typeof entry === 'string' && entry.trim().length > 0)) ||
      (typeof navigator.language === 'string' ? navigator.language : '');
    return /^ko(?:[-_]|$)/i.test(primary.trim()) ? 'ko' : 'en';
  }
  return 'en';
}

function triggerMiniHaptic(kind: 'selection' | 'light' | 'success'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'success' ? [12, 24, 16] : kind === 'light' ? 8 : 5);
    }
  } catch {
    // Ignore unsupported vibration environments
  }
}

function detectOrientation(width?: number, height?: number): BoardOrientation {
  if (typeof window === 'undefined') return 'landscape';
  const w = width && width > 0 ? width : window.innerWidth;
  const h = height && height > 0 ? height : window.innerHeight;
  return h > w * 1.12 ? 'portrait' : 'landscape';
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

export default function FruitBoxGamePage({
  onExit,
  autoStart = false,
  lang: propLang,
}: FruitBoxGamePageProps = {}) {
  const activeLang = useMemo(() => resolveInitialMinigameLang(propLang), [propLang]);
  const isEn = activeLang === 'en';
  const [prefs, setPrefs] = useState<FruitBoxPreferences>(() => readFruitBoxPreferences());
  const [records, setRecords] = useState<FruitBoxRecords>(() => readFruitBoxRecords());
  const [phase, setPhase] = useState<GamePhase>(autoStart ? 'playing' : 'title');
  const [connectionHealth, setConnectionHealth] = useState<ConnectionHealth>('online');
  const [swReady, setSwReady] = useState(false);
  const [rendererKind, setRendererKind] = useState<'three' | '2d'>('three');
  const [canvasKey, setCanvasKey] = useState(0);
  const [isNewBest, setIsNewBest] = useState(false);
  const [isAllClearResult, setIsAllClearResult] = useState(false);
  const [noMoreMoves, setNoMoreMoves] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardSnapshot>(() => readLocalLeaderboard());
  const [leaderboardTab, setLeaderboardTab] = useState<FruitBoxMode>(prefs.mode);
  const [playerName, setPlayerName] = useState<string>(() => readLastPlayerName());
  const [submittingScore, setSubmittingScore] = useState(false);
  const [scoreSubmittedInfo, setScoreSubmittedInfo] = useState<{
    rank: number | null;
    online: boolean;
  } | null>(null);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);

  const [gameState, setGameState] = useState<FruitBoxGameState>(() => {
    const initial = createFruitBoxGame({
      mode: prefs.mode,
      orientation: detectOrientation(),
      durationSec: CLASSIC_DURATION_SEC,
    });
    return autoStart ? { ...initial, startedAtMs: Date.now() } : initial;
  });
  const [isUrgent, setIsUrgent] = useState(false);
  const [callouts, setCallouts] = useState<readonly FloatingCallout[]>([]);

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const stageWrapRectRef = useRef<DOMRect | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageCtrlRef = useRef<AppleStageController | null>(null);
  const audioRef = useRef<ArcadeAudioController | null>(null);
  const timerTextRef = useRef<HTMLSpanElement | null>(null);
  const energyFillRef = useRef<HTMLDivElement | null>(null);
  const sumPillRef = useRef<HTMLDivElement | null>(null);
  const dragTagRef = useRef<HTMLDivElement | null>(null);
  const hitFlashRef = useRef<HTMLDivElement | null>(null);
  const hitFlashRafRef = useRef<number>(0);
  const megaCalloutRef = useRef<HTMLDivElement | null>(null);
  const megaTitleRef = useRef<HTMLSpanElement | null>(null);
  const megaSubRef = useRef<HTMLSpanElement | null>(null);
  const megaCalloutRafRef = useRef<number>(0);
  const prefsRef = useRef<FruitBoxPreferences>(prefs);
  const gameStateRef = useRef<FruitBoxGameState>(gameState);
  const phaseRef = useRef<GamePhase>(phase);
  const isFirstPrefsMountRef = useRef(true);
  const dragRef = useRef<{
    pointerId: number;
    startCol: number;
    startRow: number;
    startClientX: number;
    startClientY: number;
    currentRect: GridSelectionRect;
    lastCount: number;
    lastSum: number;
  } | null>(null);
  const timerStartRef = useRef<number | null>(autoStart ? performance.now() : null);
  const remainingSecRef = useRef<number>(CLASSIC_DURATION_SEC);
  const lastTimerSecRef = useRef<number>(CLASSIC_DURATION_SEC);
  const lastCountdownSecRef = useRef<number>(CLASSIC_DURATION_SEC);
  const isUrgentRef = useRef<boolean>(false);
  const calloutSeqRef = useRef<number>(1);
  const calloutTimersRef = useRef<Set<number>>(new Set());
  const hintTimerRef = useRef<number | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const playBtnRef = useRef<HTMLButtonElement | null>(null);
  const replayBtnRef = useRef<HTMLButtonElement | null>(null);

  const refreshLeaderboard = useCallback(async () => {
    const result = await fetchLeaderboard();
    setLeaderboard(result.snapshot ?? EMPTY_LEADERBOARD);
  }, []);

  useEffect(() => {
    void refreshLeaderboard();
  }, [refreshLeaderboard]);

  const handleSubmitLeaderboard = useCallback(async () => {
    if (submittingScore || scoreSubmittedInfo) return;
    setLeaderboardError(null);
    setSubmittingScore(true);
    try {
      const res = await submitLeaderboardScore({
        mode: gameStateRef.current.mode,
        playerName,
        score: gameStateRef.current.score,
        maxCombo: gameStateRef.current.maxCombo,
        allClear: gameStateRef.current.hasAllClear || isAllClearResult,
        clearTimeMs: gameStateRef.current.clearTimeMs,
        lang: activeLang,
      });
      setLeaderboard(res.snapshot);
      if (res.ok) {
        setScoreSubmittedInfo({ rank: res.rank, online: res.online });
        setLeaderboardTab(gameStateRef.current.mode);
      } else {
        setLeaderboardError(
          res.error || (isEn ? 'Could not submit score.' : '등록하지 못했습니다.')
        );
      }
    } finally {
      setSubmittingScore(false);
    }
  }, [activeLang, isAllClearResult, isEn, playerName, scoreSubmittedInfo, submittingScore]);

  const triggerHitFlash = useCallback((kind: 'burst' | 'golden') => {
    const el = hitFlashRef.current;
    if (!el) return;
    if (hitFlashRafRef.current) {
      window.cancelAnimationFrame(hitFlashRafRef.current);
      hitFlashRafRef.current = 0;
    }
    el.className = 'mg-hit-flash';
    hitFlashRafRef.current = window.requestAnimationFrame(() => {
      hitFlashRafRef.current = 0;
      if (hitFlashRef.current) {
        hitFlashRef.current.className = `mg-hit-flash ${kind === 'golden' ? 'is-golden' : 'is-burst'}`;
      }
    });
  }, []);

  const triggerMegaCallout = useCallback(
    (title: string, sub: string, tier: 'nice' | 'combo' | 'golden' | 'fever') => {
      const box = megaCalloutRef.current;
      if (!box) return;
      if (megaTitleRef.current) megaTitleRef.current.textContent = title;
      if (megaSubRef.current) megaSubRef.current.textContent = sub;
      if (megaCalloutRafRef.current) {
        window.cancelAnimationFrame(megaCalloutRafRef.current);
        megaCalloutRafRef.current = 0;
      }
      box.className = 'mg-mega-callout';
      megaCalloutRafRef.current = window.requestAnimationFrame(() => {
        megaCalloutRafRef.current = 0;
        if (megaCalloutRef.current) {
          megaCalloutRef.current.className = `mg-mega-callout is-active is-${tier}`;
        }
      });
    },
    []
  );

  const resetDragHud = useCallback(() => {
    const sumEl = sumPillRef.current;
    if (sumEl) {
      sumEl.className = 'mg-sum-pill';
      sumEl.textContent = 'DRAG = 10';
    }
    const tagEl = dragTagRef.current;
    if (tagEl) {
      tagEl.style.display = 'none';
    }
  }, []);

  // Synchronously seed imperative HUD DOM nodes before first paint (zero React renders during drag/timer!)
  useLayoutEffect(() => {
    if (timerTextRef.current) {
      timerTextRef.current.textContent = formatTimerDisplay(CLASSIC_DURATION_SEC);
    }
    if (energyFillRef.current) {
      energyFillRef.current.style.transform = 'scaleX(1)';
    }
    if (dragTagRef.current) {
      dragTagRef.current.className = 'mg-drag-tag';
      dragTagRef.current.style.display = 'none';
    }
    resetDragHud();
  }, [resetDragHud]);

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = activeLang;
    }
  }, [activeLang]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Restore caller focus when closing embedded overlay
  useEffect(() => {
    if (!onExit) return undefined;
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      prevFocusRef.current?.focus?.();
    };
  }, [onExit]);

  // Move focus cleanly to primary CTA when Title / Game Over overlay appears
  useEffect(() => {
    if (phase === 'title') {
      const id = window.setTimeout(() => playBtnRef.current?.focus(), 30);
      return () => window.clearTimeout(id);
    }
    if (phase === 'gameover') {
      const id = window.setTimeout(() => replayBtnRef.current?.focus(), 30);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [phase]);

  // Register offline Service Worker, warm Nano Banana 3 WebP assets & subscribe to connection health
  useEffect(() => {
    preloadMinigameAssets();
    const unsubConn = subscribeConnectionHealth(setConnectionHealth);
    void registerOfflineMinigameServiceWorker().then((reg) => {
      if (reg) setSwReady(true);
    });
    return () => {
      unsubConn();
      if (hitFlashRafRef.current) {
        window.cancelAnimationFrame(hitFlashRafRef.current);
      }
      if (megaCalloutRafRef.current) {
        window.cancelAnimationFrame(megaCalloutRafRef.current);
      }
    };
  }, []);

  // Initialize procedural Web Audio synthesizer (and start BGM immediately on autoStart)
  useEffect(() => {
    const audio = createArcadeAudioEngine({
      sfxEnabled: prefsRef.current.sfxEnabled,
      bgmEnabled: prefsRef.current.bgmEnabled,
    });
    audioRef.current = audio;
    if (autoStart) {
      audio.unlock();
      audio.startBgm();
    }
    return () => {
      audio.dispose();
      audioRef.current = null;
    };
  }, [autoStart]);

  useEffect(() => {
    audioRef.current?.setSfxEnabled(prefs.sfxEnabled);
    audioRef.current?.setBgmEnabled(prefs.bgmEnabled);
    if (prefs.bgmEnabled && phaseRef.current === 'playing') {
      audioRef.current?.startBgm();
    }
    if (isFirstPrefsMountRef.current) {
      isFirstPrefsMountRef.current = false;
      return;
    }
    writeFruitBoxPreferences(prefs);
  }, [prefs]);

  // Cleanup all floating callout & hint timers on unmount
  useEffect(() => {
    const calloutTimers = calloutTimersRef.current;
    return () => {
      for (const id of calloutTimers) {
        window.clearTimeout(id);
      }
      calloutTimers.clear();
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
      }
    };
  }, []);

  const spawnFloatingCallout = useCallback(
    (col: number, row: number, pointsText: string, subText: string, isGolden: boolean) => {
      const stage = stageCtrlRef.current;
      const wrap = stageWrapRef.current;
      const pos = stage?.gridToClient(col, row) ?? {
        x: (wrap?.clientWidth ?? 640) * 0.5,
        y: (wrap?.clientHeight ?? 400) * 0.45,
      };
      const id = calloutSeqRef.current;
      calloutSeqRef.current += 1;
      setCallouts((prev) => [
        ...prev.slice(-10),
        { id, x: pos.x, y: pos.y, pointsText, subText, isGolden },
      ]);
      const timerId = window.setTimeout(() => {
        calloutTimersRef.current.delete(timerId);
        setCallouts((prev) => prev.filter((item) => item.id !== id));
      }, 980);
      calloutTimersRef.current.add(timerId);
    },
    []
  );

  const finishGame = useCallback(
    (finalState: FruitBoxGameState, isAllClear: boolean) => {
      phaseRef.current = 'gameover';
      setPhase('gameover');
      setIsAllClearResult(isAllClear);
      setNoMoreMoves(false);
      isUrgentRef.current = false;
      setIsUrgent(false);
      resetDragHud();
      if (megaCalloutRef.current) {
        megaCalloutRef.current.className = 'mg-mega-callout';
      }
      dragRef.current = null;
      stageCtrlRef.current?.setSelection(null, [], 'idle');
      stageCtrlRef.current?.setHintIds([]);
      audioRef.current?.stopBgm();
      audioRef.current?.playGameOver(isAllClear);
      triggerMiniHaptic(isAllClear ? 'success' : 'light');

      const { records: nextRecords, isNewBest: newRecord } = saveGameResultToRecords({
        mode: finalState.mode,
        score: finalState.score,
        clearedCount: finalState.clearedCount,
        maxCombo: finalState.maxCombo,
        clearTimeMs: finalState.clearTimeMs,
      });
      setRecords(nextRecords);
      setIsNewBest(newRecord);
    },
    [resetDragHud]
  );

  const startNewGame = useCallback(
    (targetMode?: FruitBoxMode) => {
      const mode = targetMode ?? prefsRef.current.mode;
      const wrap = stageWrapRef.current;
      const orientation = detectOrientation(wrap?.clientWidth, wrap?.clientHeight);
      const fresh = createFruitBoxGame({
        mode,
        orientation,
        durationSec: CLASSIC_DURATION_SEC,
      });
      const startedState: FruitBoxGameState = {
        ...fresh,
        startedAtMs: Date.now(),
      };
      gameStateRef.current = startedState;
      setGameState(startedState);
      lastTimerSecRef.current = CLASSIC_DURATION_SEC;
      isUrgentRef.current = false;
      setIsUrgent(false);
      if (timerTextRef.current) {
        timerTextRef.current.textContent = formatTimerDisplay(CLASSIC_DURATION_SEC);
      }
      if (energyFillRef.current) {
        energyFillRef.current.style.transform = 'scaleX(1)';
      }
      resetDragHud();
      if (megaCalloutRef.current) {
        megaCalloutRef.current.className = 'mg-mega-callout';
      }
      setIsNewBest(false);
      setIsAllClearResult(false);
      setNoMoreMoves(false);
      dragRef.current = null;
      timerStartRef.current = performance.now();
      lastCountdownSecRef.current = CLASSIC_DURATION_SEC;

      stageCtrlRef.current?.syncBoard(startedState.cells, startedState.cols, startedState.rows, true);
      stageCtrlRef.current?.setSelection(null, [], 'idle');
      stageCtrlRef.current?.setHintIds([]);
      stageCtrlRef.current?.setFeverLevel(0);

      audioRef.current?.unlock();
      audioRef.current?.setIntensity(0);
      audioRef.current?.startBgm();
      triggerMiniHaptic('selection');

      remainingSecRef.current = CLASSIC_DURATION_SEC;
      setScoreSubmittedInfo(null);
      setLeaderboardError(null);
      setLeaderboardTab(mode);
      phaseRef.current = 'playing';
      setPhase('playing');
    },
    [resetDragHud]
  );

  const switchVisualStyle = useCallback((nextStyle: FruitBoxVisualStyle) => {
    setPrefs((prev) => {
      if (prev.visualStyle === nextStyle) return prev;
      return { ...prev, visualStyle: nextStyle };
    });
    // Always swap to a fresh <canvas> when crossing WebGL2 <-> 2D rendering contexts
    setCanvasKey((k) => k + 1);
    triggerMiniHaptic('selection');
  }, []);

  // Mount Three.js Neon 3D, Paper 2D, or 2D fallback on a freshly-keyed <canvas>
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = stageWrapRef.current;
    if (!canvas || !wrap) return undefined;

    let ctrl: AppleStageController | null = null;
    if (prefs.visualStyle === 'paper2d') {
      ctrl = createPaperBoard2D({
        canvas,
        cols: gameStateRef.current.cols,
        rows: gameStateRef.current.rows,
        softColors: prefsRef.current.softColors,
      });
    } else if (rendererKind === 'three') {
      ctrl = createAppleArcadeStage({
        canvas,
        cols: gameStateRef.current.cols,
        rows: gameStateRef.current.rows,
        softColors: prefsRef.current.softColors,
        highFx: prefsRef.current.highFx,
        reducedMotion: readReducedMotion(),
        onWebglUnavailable: () => {
          setRendererKind('2d');
          setCanvasKey((k) => k + 1);
        },
      });
      if (!ctrl) {
        setRendererKind('2d');
        setCanvasKey((k) => k + 1);
        return undefined;
      }
    } else {
      ctrl = createAppleArcadeCanvas2D({
        canvas,
        cols: gameStateRef.current.cols,
        rows: gameStateRef.current.rows,
        softColors: prefsRef.current.softColors,
      });
    }

    if (!ctrl) return undefined;

    stageCtrlRef.current = ctrl;
    stageWrapRectRef.current = wrap.getBoundingClientRect();
    ctrl.resize(wrap.clientWidth, wrap.clientHeight);
    ctrl.syncBoard(
      gameStateRef.current.cells,
      gameStateRef.current.cols,
      gameStateRef.current.rows,
      phaseRef.current !== 'playing'
    );
    ctrl.setReducedMotion(readReducedMotion());

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width <= 4 || height <= 4) continue;
        stageWrapRectRef.current = wrap.getBoundingClientRect();
        stageCtrlRef.current?.resize(width, height);
        // Adapt board orientation cleanly while on title screen when device rotates
        if (phaseRef.current === 'title') {
          const nextOrientation = detectOrientation(width, height);
          if (nextOrientation !== gameStateRef.current.orientation) {
            const reflowed = createFruitBoxGame({
              mode: prefsRef.current.mode,
              orientation: nextOrientation,
              durationSec: CLASSIC_DURATION_SEC,
            });
            gameStateRef.current = reflowed;
            setGameState(reflowed);
            stageCtrlRef.current?.syncBoard(reflowed.cells, reflowed.cols, reflowed.rows, false);
          }
        }
      }
    });
    ro.observe(wrap);

    return () => {
      ro.disconnect();
      ctrl.dispose();
      if (stageCtrlRef.current === ctrl) {
        stageCtrlRef.current = null;
      }
    };
  }, [prefs.visualStyle, rendererKind, canvasKey]);

  // Sync visual preferences & live prefers-reduced-motion changes
  useEffect(() => {
    stageCtrlRef.current?.setSoftColors(prefs.softColors);
    stageCtrlRef.current?.setHighFx(prefs.highFx);
  }, [prefs.softColors, prefs.highFx]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => {
      stageCtrlRef.current?.setReducedMotion(event.matches);
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // High-precision 120s + combo/all-clear bonus countdown loop (zero React re-renders)
  useEffect(() => {
    if (phase !== 'playing') return undefined;
    if (timerStartRef.current === null) {
      timerStartRef.current = performance.now();
    }

    let rafId = 0;
    const tick = () => {
      if (phaseRef.current !== 'playing') return;
      const start = timerStartRef.current ?? performance.now();
      const elapsedSec = (performance.now() - start) / 1000;
      const baseDuration = Math.max(1, gameStateRef.current.durationSec);
      const totalDuration = Math.max(1, baseDuration + gameStateRef.current.bonusTimeSec);
      const left = Math.max(0, totalDuration - elapsedSec);
      remainingSecRef.current = left;
      const ratio = Math.max(0, Math.min(1, left / baseDuration));

      if (energyFillRef.current) {
        energyFillRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }

      const ceilSec = Math.ceil(left);
      if (ceilSec !== lastTimerSecRef.current) {
        lastTimerSecRef.current = ceilSec;
        if (timerTextRef.current) {
          timerTextRef.current.textContent = formatTimerDisplay(ceilSec);
        }
      }

      const nextUrgent = left <= 15 && left > 0;
      if (nextUrgent !== isUrgentRef.current) {
        isUrgentRef.current = nextUrgent;
        setIsUrgent(nextUrgent);
      }

      if (ceilSec > lastCountdownSecRef.current) lastCountdownSecRef.current = ceilSec;
      if (ceilSec <= 10 && ceilSec > 0 && ceilSec < lastCountdownSecRef.current) {
        lastCountdownSecRef.current = ceilSec;
        audioRef.current?.playCountdownTick(ceilSec);
      }

      const urgency = left <= 20 ? (20 - left) / 20 : 0;
      const intensity = Math.max(urgency * 0.85, gameStateRef.current.feverMeter);
      audioRef.current?.setIntensity(intensity);

      if (left <= 0) {
        if (timerTextRef.current) {
          timerTextRef.current.textContent = '00:00';
        }
        if (energyFillRef.current) {
          energyFillRef.current.style.transform = 'scaleX(0)';
        }
        void refreshLeaderboard();
        finishGame(gameStateRef.current, false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [phase, finishGame, refreshLeaderboard]);

  // Hint action: pulses a valid 10-sum group, deducts -10 points, and resets active combo
  const handleHint = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    const hint = findHintMove(
      gameStateRef.current.cells,
      gameStateRef.current.cols,
      gameStateRef.current.rows
    );
    if (!hint) {
      setNoMoreMoves(true);
      spawnFloatingCallout(
        gameStateRef.current.cols * 0.5,
        gameStateRef.current.rows * 0.5,
        'NO MOVES',
        'FINISH OR RESET',
        false
      );
      return;
    }

    const penalty = applyHintPenalty(gameStateRef.current);
    gameStateRef.current = penalty.state;
    setGameState(penalty.state);
    stageCtrlRef.current?.setFeverLevel(0);
    stageCtrlRef.current?.setHintIds(hint.cellIds);
    audioRef.current?.playInvalidRelease();
    triggerMiniHaptic('selection');

    const hintCenterCol = (hint.minCol + hint.maxCol + 1) * 0.5;
    const hintCenterRow = (hint.minRow + hint.maxRow + 1) * 0.5;
    spawnFloatingCallout(
      hintCenterCol,
      hintCenterRow,
      `-${HINT_PENALTY_POINTS}`,
      penalty.comboLost > 0
        ? isEn
          ? 'Hint · Combo reset'
          : '힌트 · 콤보 초기화'
        : isEn
          ? 'Hint penalty'
          : '힌트 패널티',
      false
    );

    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
    }
    hintTimerRef.current = window.setTimeout(() => {
      stageCtrlRef.current?.setHintIds([]);
      hintTimerRef.current = null;
    }, 2400);
  }, [isEn, spawnFloatingCallout]);

  // Keyboard shortcuts without hijacking interactive controls (`button`, `a`, `[role="radio"]`)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'Escape' && onExit) {
        e.preventDefault();
        onExit();
        return;
      }
      const isInteractiveTarget = Boolean(target?.closest('button, a, [role="radio"]'));
      if ((e.key === ' ' || e.key === 'Enter') && phaseRef.current !== 'playing' && !isInteractiveTarget) {
        e.preventDefault();
        startNewGame();
        return;
      }
      if (e.key.toLowerCase() === 'r' && phaseRef.current === 'playing' && !isInteractiveTarget) {
        e.preventDefault();
        startNewGame();
      } else if (e.key.toLowerCase() === 'h' && phaseRef.current === 'playing' && !isInteractiveTarget) {
        e.preventDefault();
        handleHint();
      } else if (e.key.toLowerCase() === 'm' && !isInteractiveTarget) {
        e.preventDefault();
        setPrefs((prev) => {
          const nextSound = !(prev.sfxEnabled || prev.bgmEnabled);
          return { ...prev, sfxEnabled: nextSound, bgmEnabled: nextSound };
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleHint, onExit, startNewGame]);

  const commitDragRelease = useCallback(
    (dragSnapshot: NonNullable<typeof dragRef.current>, endClientX?: number, endClientY?: number) => {
      const stage = stageCtrlRef.current;
      resetDragHud();

      if (phaseRef.current !== 'playing') {
        stage?.setSelection(null, [], 'idle');
        return;
      }

      const result = applyClearSelection(
        gameStateRef.current,
        dragSnapshot.currentRect,
        Date.now(),
        remainingSecRef.current
      );
      if (!result.cleared) {
        stage?.setSelection(null, [], 'idle');
        const dragDist =
          endClientX !== undefined && endClientY !== undefined
            ? Math.hypot(endClientX - dragSnapshot.startClientX, endClientY - dragSnapshot.startClientY)
            : 20;
        // Skip invalid chirp on accidental tiny single-cell taps
        if (dragSnapshot.lastCount >= 2 || dragDist >= 18) {
          audioRef.current?.playInvalidRelease();
        }
        return;
      }

      gameStateRef.current = result.state;
      setGameState(result.state);
      setNoMoreMoves(result.noMoreMoves);

      stage?.triggerBurst({
        clearedCells: result.clearedCells,
        centroidCol: result.centroidCol,
        centroidRow: result.centroidRow,
        combo: result.state.combo,
        goldenCount: result.goldenCount,
        isFever: result.state.isFeverActive,
      });
      stage?.syncBoard(
        result.state.cells,
        result.state.cols,
        result.state.rows,
        result.boardRefilled
      );
      // Clear selection after syncBoard so Paper 2D paints cleared cells + pop burst in one synchronous frame
      stage?.setSelection(null, [], 'idle');
      stage?.setFeverLevel(result.state.feverMeter);

      audioRef.current?.playClearPop(
        result.clearedCells.length,
        result.state.combo,
        result.goldenCount > 0 || result.isBoardAllClear
      );
      const timeBonusLabel =
        result.timeBonusSec > 0
          ? `+${result.timeBonusSec >= 1 ? result.timeBonusSec.toFixed(1).replace(/\.0$/, '') : result.timeBonusSec.toFixed(1)}s`
          : '';

      if (result.isBoardAllClear) {
        triggerHitFlash('golden');
        triggerMegaCallout(
          'ALL CLEAR JACKPOT!',
          result.state.mode === 'fever'
            ? `+${result.allClearBonusPoints} PTS · +10s · CROWN!`
            : `+${result.allClearBonusPoints} BONUS · CROWN!`,
          'golden'
        );
      } else if (result.goldenCount > 0) {
        triggerHitFlash('golden');
        triggerMegaCallout(
          result.state.combo >= 2 ? `GOLDEN ${result.state.combo}× COMBO!` : 'GOLDEN SLICE!',
          `+${result.pointsAwarded} PTS${timeBonusLabel ? ` · ${timeBonusLabel}` : ''}`,
          'golden'
        );
      } else if (result.state.isFeverActive) {
        triggerHitFlash('golden');
        triggerMegaCallout(
          `${result.state.combo}× FEVER SLICE!`,
          `+${result.pointsAwarded} PTS${timeBonusLabel ? ` · ${timeBonusLabel}` : ' · OVERDRIVE'}`,
          'fever'
        );
      } else if (result.state.combo >= 2) {
        triggerHitFlash('burst');
        const label =
          result.state.combo >= 5
            ? `${result.state.combo}× UNBELIEVABLE!`
            : result.state.combo >= 3
              ? `${result.state.combo}× SUPER COMBO!`
              : `${result.state.combo}× COMBO!`;
        triggerMegaCallout(
          label,
          `+${result.pointsAwarded} PTS${timeBonusLabel ? ` · ${timeBonusLabel}` : ''}`,
          'combo'
        );
      } else if (result.clearedCells.length >= 3) {
        triggerHitFlash('burst');
        triggerMegaCallout(
          result.clearedCells.length >= 4 ? 'MEGA SLICE!' : 'NICE SLICE!',
          `+${result.pointsAwarded} PTS · ${result.clearedCells.length} APPLES`,
          'nice'
        );
      }
      triggerMiniHaptic(
        result.isBoardAllClear || result.goldenCount > 0 || result.state.combo >= 4 ? 'success' : 'light'
      );

      const subParts: string[] = [];
      if (result.isBoardAllClear) subParts.push(`ALL CLEAR +${result.allClearBonusPoints}`);
      if (result.goldenCount > 0) subParts.push(`GOLDEN +${result.goldenCount * 4}`);
      if (result.state.combo >= 2) subParts.push(`${result.state.combo} COMBO`);
      if (timeBonusLabel) subParts.push(timeBonusLabel);
      if (result.state.isFeverActive) subParts.push('FEVER!');

      spawnFloatingCallout(
        result.centroidCol,
        result.centroidRow,
        `+${result.pointsAwarded}`,
        subParts.join(' · ') || `${result.clearedCells.length} APPLES`,
        result.goldenCount > 0 || result.isBoardAllClear
      );

      if (result.boardRefilled) {
        audioRef.current?.playBoardRefill();
        spawnFloatingCallout(
          result.state.cols * 0.5,
          result.state.rows * 0.45,
          result.isBoardAllClear ? 'ALL CLEAR +50 · +10s' : `STAGE ${result.state.boardRound}`,
          result.isBoardAllClear ? 'CROWN UNLOCKED · NEXT BOARD!' : 'FRESH BOARD BONUS!',
          true
        );
      }

      if (result.isAllClear) {
        void refreshLeaderboard();
        finishGame(result.state, true);
      }
    },
    [finishGame, refreshLeaderboard, resetDragHud, spawnFloatingCallout, triggerHitFlash, triggerMegaCallout]
  );

  const cancelDrag = useCallback((event?: { pointerId: number }) => {
    const drag = dragRef.current;
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    dragRef.current = null;
    stageCtrlRef.current?.setSelection(null, [], 'idle');
    resetDragHud();
  }, [resetDragHud]);

  // Guard against stuck selection boxes if pointer releases outside browser or window blurs
  useEffect(() => {
    const onGlobalRelease = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;
      dragRef.current = null;
      commitDragRelease(drag, ev.clientX, ev.clientY);
    };
    const onWindowBlur = () => cancelDrag();
    window.addEventListener('pointerup', onGlobalRelease);
    window.addEventListener('pointercancel', cancelDrag);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointerup', onGlobalRelease);
      window.removeEventListener('pointercancel', cancelDrag);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [commitDragRelease, cancelDrag]);

  const updateDragAtPointer = useCallback((clientX: number, clientY: number) => {
    const drag = dragRef.current;
    const stage = stageCtrlRef.current;
    const wrap = stageWrapRef.current;
    if (!drag || !stage || !wrap) return;

    const gridPt = stage.clientToGrid(clientX, clientY);
    if (!gridPt) return;

    const nextRect: GridSelectionRect = {
      x1: drag.startCol,
      y1: drag.startRow,
      x2: gridPt.col,
      y2: gridPt.row,
    };
    drag.currentRect = nextRect;

    const evaluation: SelectionEvaluation = evaluateSelectionRect(gameStateRef.current.cells, nextRect);
    const count = evaluation.selectedIds.length;
    const visState: SelectionVisualState =
      count === 0
        ? 'idle'
        : evaluation.isExactTen
          ? 'exact'
          : evaluation.isOverTen
            ? 'over'
            : 'under';

    stage.setSelection(nextRect, evaluation.selectedIds, visState);

    const countOrSumChanged = count !== drag.lastCount || evaluation.sum !== drag.lastSum;

    // Direct GPU translate3d update on floating cursor tag (0 React renders during pointermove!)
    const tagEl = dragTagRef.current;
    if (tagEl) {
      if (count > 0) {
        const wrapRect = stageWrapRectRef.current ?? wrap.getBoundingClientRect();
        const x = Math.max(54, Math.min(wrapRect.width - 54, clientX - wrapRect.left));
        const y = Math.max(54, Math.min(wrapRect.height - 24, clientY - wrapRect.top));
        tagEl.style.display = 'block';
        tagEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -135%)`;
        if (countOrSumChanged) {
          tagEl.textContent = evaluation.isExactTen ? '10! POP!' : `${evaluation.sum}`;
          tagEl.className = `mg-drag-tag${
            evaluation.isExactTen ? ' is-exact' : evaluation.isOverTen ? ' is-over' : ''
          }`;
        }
      } else if (countOrSumChanged) {
        tagEl.style.display = 'none';
      }
    }

    if (countOrSumChanged) {
      drag.lastCount = count;
      drag.lastSum = evaluation.sum;

      const sumEl = sumPillRef.current;
      if (sumEl) {
        if (count > 0) {
          sumEl.className = `mg-sum-pill ${
            evaluation.isExactTen ? 'is-exact' : evaluation.isOverTen ? 'is-over' : 'is-under'
          }`;
          sumEl.textContent = evaluation.isExactTen
            ? `SUM ${evaluation.sum} ✓`
            : `SUM ${evaluation.sum}`;
        } else {
          sumEl.className = 'mg-sum-pill';
          sumEl.textContent = 'DRAG = 10';
        }
      }

      if (count > 0) {
        audioRef.current?.playSelectTick(count, evaluation.sum);
        if (evaluation.isExactTen) {
          triggerMiniHaptic('selection');
        }
      }
    }
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (phaseRef.current !== 'playing') return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      // Ignore secondary touches while an active drag is already in progress
      if (dragRef.current !== null) return;
      const stage = stageCtrlRef.current;
      const wrap = stageWrapRef.current;
      if (!stage || !wrap) return;

      audioRef.current?.unlock();
      if (prefsRef.current.bgmEnabled) {
        audioRef.current?.startBgm();
      }
      // Refresh cached DOMRects once per gesture (0 layout flushes on pointermove)
      stage.refreshRect?.();
      stageWrapRectRef.current = wrap.getBoundingClientRect();

      const gridPt = stage.clientToGrid(e.clientX, e.clientY);
      if (!gridPt) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Fallback window pointerup listener guarantees release even without pointer capture
      }

      const initialRect: GridSelectionRect = {
        x1: gridPt.col,
        y1: gridPt.row,
        x2: gridPt.col,
        y2: gridPt.row,
      };
      dragRef.current = {
        pointerId: e.pointerId,
        startCol: gridPt.col,
        startRow: gridPt.row,
        startClientX: e.clientX,
        startClientY: e.clientY,
        currentRect: initialRect,
        lastCount: -1,
        lastSum: -1,
      };
      stage.setHintIds([]);
      updateDragAtPointer(e.clientX, e.clientY);
    },
    [updateDragAtPointer]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
      updateDragAtPointer(e.clientX, e.clientY);
    },
    [updateDragAtPointer]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      dragRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if already released
      }
      commitDragRelease(drag, e.clientX, e.clientY);
    },
    [commitDragRelease]
  );

  const activeBest = prefs.mode === 'classic' ? records.classicBest : records.feverBest;
  const rank = useMemo(
    () => computeArcadeRank(gameState.score, gameState.mode, isAllClearResult),
    [gameState.score, gameState.mode, isAllClearResult]
  );

  const connLabel =
    connectionHealth === 'offline'
      ? 'OFFLINE'
      : connectionHealth === 'poor'
        ? 'LOW SIGNAL'
        : swReady
          ? 'OFFLINE READY'
          : '3D';

  const isPaper2D = prefs.visualStyle === 'paper2d';

  // Avoid nested aria-modal="true" dialogs when Title/GameOver modal is shown inside embedded mode
  const shellActsAsDialog = Boolean(onExit) && phase === 'playing';

  return (
    <div
      className={`mg-shell ${onExit ? 'is-embedded' : ''} ${
        isPaper2D ? 'is-paper-2d' : ''
      } ${gameState.isFeverActive && phase === 'playing' ? 'is-fever' : ''}`}
      role={shellActsAsDialog ? 'dialog' : undefined}
      aria-modal={shellActsAsDialog ? 'true' : undefined}
      aria-label={
        shellActsAsDialog ? (isEn ? 'APPLE 10 minigame' : 'APPLE 10 미니게임') : undefined
      }
      data-testid="fruitbox-minigame-root"
    >
      {/* Top HUD */}
      <header className="mg-topbar">
        <div className="mg-brand-cluster">
          {onExit ? (
            <button
              type="button"
              className="mg-home-link"
              onClick={onExit}
              aria-label={isEn ? 'Return to site' : '사이트로 돌아가기'}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>{isEn ? 'Close' : '닫기'}</span>
            </button>
          ) : (
            <a
              href={`/?lang=${activeLang}`}
              className="mg-home-link"
              aria-label={isEn ? 'Back to Ainvtry home' : 'Ainvtry 메인으로 돌아가기'}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Ainvtry</span>
            </a>
          )}
          <div className="mg-title-pill">
            <span className="mg-title-main">
              {isPaper2D ? 'APPLE 10 // 2D' : 'APPLE 10 // 3D'}
            </span>
            <span
              className={`mg-conn-badge ${
                connectionHealth === 'offline'
                  ? 'is-offline'
                  : connectionHealth === 'poor'
                    ? 'is-poor'
                    : ''
              }`}
            >
              <span className="mg-conn-dot" aria-hidden="true" />
              {connectionHealth === 'offline' ? (
                <WifiOff size={11} aria-hidden="true" />
              ) : (
                <Wifi size={11} aria-hidden="true" />
              )}
              <span>{connLabel}</span>
            </span>
          </div>
        </div>

        {/* Center Score, Selection Sum & Countdown */}
        <span
          role="status"
          aria-live="polite"
          style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}
        >
          {phase === 'gameover'
            ? isEn
              ? `Game over · ${gameState.score} pts`
              : `게임 종료 · ${gameState.score}점`
            : phase === 'playing' && gameState.isFeverActive
              ? isEn
                ? 'Fever started'
                : '피버 시작'
              : ''}
        </span>
        <div className="mg-hud-metrics">
          <div className="mg-stat-chip is-score">
            <span className="mg-stat-label">SCORE</span>
            <span className="mg-stat-value" data-testid="mg-score">
              {gameState.score}
            </span>
          </div>

          <div ref={sumPillRef} data-testid="mg-sum-pill" />

          <div className={`mg-stat-chip is-timer ${isUrgent ? 'is-urgent' : ''}`}>
            <span className="mg-stat-label">TIME</span>
            <span ref={timerTextRef} className="mg-stat-value" data-testid="mg-timer" />
          </div>
        </div>

        {/* Right Controls */}
        <div className="mg-actions">
          <button
            type="button"
            className={`mg-icon-btn ${isPaper2D ? 'is-active' : ''}`}
            onClick={() => switchVisualStyle(isPaper2D ? 'neon3d' : 'paper2d')}
            title={
              isPaper2D
                ? isEn
                  ? 'Switch to 3D Neon'
                  : '3D 네온 전환'
                : isEn
                  ? 'Switch to 2D Paper'
                  : '2D 페이퍼 전환'
            }
            aria-label={
              isPaper2D
                ? isEn
                  ? 'Switch to 3D Neon'
                  : '3D 네온 전환'
                : isEn
                  ? 'Switch to 2D Paper'
                  : '2D 페이퍼 전환'
            }
            aria-pressed={isPaper2D}
          >
            <span>{isPaper2D ? '3D' : '2D'}</span>
          </button>

          <button
            type="button"
            className="mg-icon-btn"
            onClick={handleHint}
            disabled={phase !== 'playing'}
            title={
              isEn
                ? `Show hint (-${HINT_PENALTY_POINTS} pts · resets combo · H)`
                : `힌트 보기 (-${HINT_PENALTY_POINTS}점 · 콤보 초기화 · H)`
            }
            aria-label={
              isEn
                ? `Show hint (-${HINT_PENALTY_POINTS} pts, resets combo)`
                : `힌트 보기 (-${HINT_PENALTY_POINTS}점, 콤보 초기화)`
            }
          >
            <Lightbulb size={16} aria-hidden="true" />
            <span className="mg-icon-btn-text">{isEn ? 'Hint -10' : '힌트 -10'}</span>
          </button>

          <button
            type="button"
            className={`mg-icon-btn ${prefs.softColors ? 'is-soft' : ''}`}
            onClick={() => setPrefs((p) => ({ ...p, softColors: !p.softColors }))}
            title={isEn ? 'Soft color mode (gentler palette)' : '연한 색 모드 (눈이 편안한 톤)'}
            aria-label={isEn ? 'Toggle soft colors' : '연한 색 모드 전환'}
            aria-pressed={prefs.softColors}
          >
            <Palette size={16} aria-hidden="true" />
            <span className="mg-icon-btn-text">{isEn ? 'Soft' : '연한색'}</span>
          </button>

          <button
            type="button"
            className={`mg-icon-btn ${prefs.bgmEnabled ? 'is-active' : ''}`}
            onClick={() => setPrefs((p) => ({ ...p, bgmEnabled: !p.bgmEnabled }))}
            title={isEn ? 'Toggle music' : '배경음악 켜기/끄기'}
            aria-label={isEn ? 'Toggle music' : '배경음악 켜기/끄기'}
            aria-pressed={prefs.bgmEnabled}
          >
            <Music size={16} aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`mg-icon-btn ${prefs.sfxEnabled ? 'is-active' : ''}`}
            onClick={() => setPrefs((p) => ({ ...p, sfxEnabled: !p.sfxEnabled }))}
            title={isEn ? 'Toggle sound effects (M)' : '효과음 켜기/끄기 (M)'}
            aria-label={isEn ? 'Toggle sound effects' : '효과음 켜기/끄기'}
            aria-pressed={prefs.sfxEnabled}
          >
            {prefs.sfxEnabled ? (
              <Volume2 size={16} aria-hidden="true" />
            ) : (
              <VolumeX size={16} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="mg-icon-btn"
            onClick={() => startNewGame()}
            title={isEn ? 'Start new game (R)' : '새 판 시작 (R)'}
            aria-label={isEn ? 'Start new game' : '새 판 시작'}
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span className="mg-icon-btn-text">{isEn ? 'Reset' : '리셋'}</span>
          </button>
        </div>
      </header>

      {/* Energy Progress Bar */}
      <div className="mg-energy-rail" aria-hidden="true">
        <div ref={energyFillRef} className={`mg-energy-fill ${isUrgent ? 'is-urgent' : ''}`} />
      </div>

      {/* Interactive Apple Arena */}
      <main
        ref={stageWrapRef}
        className="mg-stage-wrap"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={cancelDrag}
      >
        <canvas
          key={canvasKey}
          ref={canvasRef}
          className="mg-stage-canvas"
          aria-label={
            isEn
              ? 'APPLE 10 board — drag to select apples summing to 10'
              : 'APPLE 10 보드 — 마우스나 터치로 드래그해 합이 10인 사과를 묶으세요'
          }
        />

        {/* Floating live drag sum badge near cursor (imperatively positioned via GPU translate3d) */}
        <div ref={dragTagRef} aria-hidden="true" />

        {/* Floating Combo HUD Pill (decoupled from topbar so combo activation never wraps/shifts board!) */}
        {gameState.combo >= 2 && phase === 'playing' && (
          <div className="mg-combo-pill mg-combo-pill--floating" data-testid="mg-combo-pill">
            <Flame size={13} aria-hidden="true" />
            <span>
              {gameState.combo} COMBO{gameState.isFeverActive ? ' · FEVER!' : ''}
            </span>
          </div>
        )}

        {/* Dynamic screen-edge Fever flame / plasma aura */}
        <div
          className={`mg-fever-aura ${
            phase === 'playing' && (gameState.isFeverActive || gameState.combo >= 4)
              ? 'is-blazing'
              : phase === 'playing' && (gameState.combo >= 2 || gameState.feverMeter >= 0.25)
                ? 'is-warm'
                : ''
          }`}
          aria-hidden="true"
        />

        {/* Imperative GPU perimeter burst flash on combos & golden clears */}
        <div ref={hitFlashRef} className="mg-hit-flash" aria-hidden="true" />

        {/* Giant upper-center arcade combo / slice callout (zero React renders) */}
        <div ref={megaCalloutRef} className="mg-mega-callout" aria-hidden="true">
          <span ref={megaTitleRef} className="mg-mega-title" />
          <span ref={megaSubRef} className="mg-mega-sub" />
        </div>

        {/* Animated burst score popups */}
        <div className="mg-popup-layer" aria-hidden="true">
          {callouts.map((item) => (
            <div
              key={item.id}
              className={`mg-float-callout ${item.isGolden ? 'is-golden' : ''}`}
              style={{ left: `${item.x}px`, top: `${item.y}px` }}
            >
              <span className="mg-float-points">{item.pointsText}</span>
              <span className="mg-float-sub">{item.subText}</span>
            </div>
          ))}
        </div>

        {/* Classic Mode Zero-Moves Notification Banner */}
        {noMoreMoves && phase === 'playing' && (
          <div className="mg-deadlock-banner" role="alert">
            <span>{isEn ? 'No moves left' : '남은 조합 없음'}</span>
            <button
              type="button"
              className="mg-deadlock-btn is-primary"
              onClick={() => finishGame(gameStateRef.current, false)}
            >
              {isEn ? 'Finish' : '종료'}
            </button>
            <button
              type="button"
              className="mg-deadlock-btn"
              onClick={() => startNewGame()}
            >
              {isEn ? 'New' : '새 판'}
            </button>
          </div>
        )}

        <div className="mg-renderer-pill" aria-hidden="true">
          {isPaper2D
            ? isEn
              ? 'Paper 2D'
              : '페이퍼 2D'
            : rendererKind === 'three'
              ? '3D'
              : '2D'}{' '}
          · {gameState.cols}×{gameState.rows} · BEST {activeBest}
        </div>
      </main>

      {/* Start / Title Overlay */}
      {phase === 'title' && (
        <div className="mg-overlay-backdrop" role="dialog" aria-modal="true" aria-labelledby="mg-title-h1">
          <div className="mg-modal-card mg-modal-card--compact">
            <div className="mg-title-head">
              <div className="mg-hero-emblem-wrap" aria-hidden="true">
                {isPaper2D ? (
                  <img
                    src={MINIGAME_ASSETS.heroEmblemPaper}
                    alt=""
                    width={92}
                    height={92}
                    className="mg-hero-emblem-paper"
                    decoding="async"
                  />
                ) : (
                  <img
                    src={MINIGAME_ASSETS.heroEmblem3d}
                    alt=""
                    width={92}
                    height={92}
                    className="mg-hero-emblem-3d"
                    decoding="async"
                  />
                )}
              </div>
              <h1 id="mg-title-h1" className="mg-hero-title">
                {isPaper2D ? 'APPLE 10 · 2D' : 'APPLE 10 · 3D'}
              </h1>
              <p className="mg-hero-desc">
                {isEn ? (
                  <>
                    Drag to make <strong>10</strong> · <strong>120s</strong>
                  </>
                ) : (
                  <>
                    드래그로 합 <strong>10</strong> 만들기 · <strong>120초</strong>
                  </>
                )}
              </p>
            </div>

            <div className="mg-style-switch" role="radiogroup" aria-label={isEn ? 'Visual style' : '버전 선택'}>
              <button
                type="button"
                role="radio"
                aria-checked={!isPaper2D}
                className={`mg-style-tab ${!isPaper2D ? 'is-selected' : ''}`}
                onClick={() => switchVisualStyle('neon3d')}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{isEn ? 'Neon 3D' : '네온 3D'}</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={isPaper2D}
                className={`mg-style-tab ${isPaper2D ? 'is-selected' : ''}`}
                onClick={() => switchVisualStyle('paper2d')}
              >
                <span>{isEn ? 'Paper 2D' : '페이퍼 2D'}</span>
              </button>
            </div>

            <div className="mg-mode-grid" role="radiogroup" aria-label={isEn ? 'Game mode' : '게임 모드 선택'}>
              <button
                type="button"
                role="radio"
                aria-checked={prefs.mode === 'classic'}
                className={`mg-mode-card ${prefs.mode === 'classic' ? 'is-selected' : ''}`}
                onClick={() => setPrefs((p) => ({ ...p, mode: 'classic' }))}
              >
                <span className="mg-mode-name">
                  <Trophy size={15} aria-hidden="true" />
                  <span>{isEn ? 'Classic' : '클래식'}</span>
                </span>
                <span className="mg-mode-sub">{isEn ? '17×10 · Classic rules' : '17×10 · 기본 규칙'}</span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={prefs.mode === 'fever'}
                className={`mg-mode-card ${prefs.mode === 'fever' ? 'is-selected' : ''}`}
                onClick={() => setPrefs((p) => ({ ...p, mode: 'fever' }))}
              >
                <span className="mg-mode-name">
                  <Zap size={15} aria-hidden="true" />
                  <span>{isPaper2D ? (isEn ? 'Fever' : '피버') : isEn ? 'Fever 3D' : '피버 3D'}</span>
                </span>
                <span className="mg-mode-sub">{isEn ? 'Golden +4 · Combo ×3' : '골든 +4 · 콤보 ×3'}</span>
              </button>
            </div>

            <div className="mg-best-strip">
              <div className="mg-best-box">
                <span className="mg-best-label">CLASSIC</span>
                <span className="mg-best-val">{records.classicBest}</span>
              </div>
              <div className="mg-best-box">
                <span className="mg-best-label">FEVER</span>
                <span className="mg-best-val">{records.feverBest}</span>
              </div>
              <div className="mg-best-box">
                <span className="mg-best-label">COMBO</span>
                <span className="mg-best-val">{records.bestCombo}×</span>
              </div>
            </div>

            {/* Hall of Fame Top 5 (Classic & Fever separately) */}
            <section
              className="mg-hof-card"
              aria-label={isEn ? 'Hall of Fame TOP 5' : '명예의 전당 TOP 5'}
              data-testid="mg-hof-title"
            >
              <div className="mg-hof-head">
                <span className="mg-hof-title">
                  <Crown size={14} aria-hidden="true" />
                  <span>{isEn ? 'Hall of Fame TOP 5' : '명예의 전당 TOP 5'}</span>
                </span>
                <div
                  className="mg-hof-tabs"
                  role="tablist"
                  aria-label={isEn ? 'Hall of Fame mode' : '명예의 전당 모드 선택'}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leaderboardTab === 'classic'}
                    className={`mg-hof-tab ${leaderboardTab === 'classic' ? 'is-active' : ''}`}
                    onClick={() => setLeaderboardTab('classic')}
                  >
                    {isEn ? 'Classic' : '클래식'}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leaderboardTab === 'fever'}
                    className={`mg-hof-tab ${leaderboardTab === 'fever' ? 'is-active' : ''}`}
                    onClick={() => setLeaderboardTab('fever')}
                  >
                    {isEn ? 'Fever' : '피버'}
                  </button>
                </div>
              </div>
              {(leaderboardTab === 'fever' ? leaderboard.fever : leaderboard.classic).length === 0 ? (
                <p className="mg-hof-empty">
                  {isEn
                    ? `Score ${LEADERBOARD_MIN_SCORE}+ to claim the first spot`
                    : `${LEADERBOARD_MIN_SCORE}점 이상 달성 시 첫 기록을 남길 수 있어요`}
                </p>
              ) : (
                <ol className="mg-hof-list">
                  {(leaderboardTab === 'fever' ? leaderboard.fever : leaderboard.classic).map(
                    (entry, idx) => (
                      <li key={entry.id} className="mg-hof-row">
                        <span className="mg-hof-rank">#{idx + 1}</span>
                        <span className="mg-hof-name">
                          {entry.allClear && (
                            <Crown
                              size={13}
                              className="mg-hof-crown"
                              aria-label={isEn ? 'All-clear crown' : '올클리어 왕관'}
                            />
                          )}
                          <span>{entry.playerName}</span>
                        </span>
                        <span className="mg-hof-score">{entry.score}</span>
                      </li>
                    )
                  )}
                </ol>
              )}
            </section>

            <button
              ref={playBtnRef}
              type="button"
              className="mg-cta-primary"
              data-testid="mg-play-btn"
              onClick={() => startNewGame()}
            >
              <Play size={18} fill="currentColor" aria-hidden="true" />
              <span>PLAY</span>
            </button>
          </div>
        </div>
      )}

      {/* Game Over / All Clear Result Overlay */}
      {phase === 'gameover' && (
        <div className="mg-overlay-backdrop" role="dialog" aria-modal="true" aria-labelledby="mg-result-h2">
          <div className="mg-modal-card mg-modal-card--compact">
            <div className="mg-result-header">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {isNewBest && (
                    <span className="mg-new-best-chip">
                      <Sparkles size={12} aria-hidden="true" />
                      <span>NEW BEST</span>
                    </span>
                  )}
                  {(isAllClearResult || gameState.hasAllClear) && (
                    <span className="mg-crown-chip" data-testid="mg-allclear-crown">
                      <Crown size={12} aria-hidden="true" />
                      <span>ALL CLEAR CROWN</span>
                    </span>
                  )}
                </div>
                <h2
                  id="mg-result-h2"
                  className="mg-hero-title"
                  style={{ marginTop: isNewBest || isAllClearResult || gameState.hasAllClear ? 6 : 0 }}
                >
                  {isAllClearResult
                    ? isEn
                      ? `ALL CLEAR · ${gameState.score} pts`
                      : `ALL CLEAR · ${gameState.score}점`
                    : isEn
                      ? `${gameState.score} pts`
                      : `${gameState.score}점`}
                </h2>
                <p className="mg-hero-desc">
                  {gameState.mode === 'classic'
                    ? isEn
                      ? 'Classic'
                      : '클래식'
                    : isEn
                      ? 'Fever 3D'
                      : '피버 3D'}
                  {gameState.bonusTimeSec > 0
                    ? isEn
                      ? ` · Bonus +${gameState.bonusTimeSec.toFixed(1)}s`
                      : ` · 보너스 +${gameState.bonusTimeSec.toFixed(1)}s`
                    : ''}
                </p>
              </div>
              <div className="mg-rank-badge" aria-label={isEn ? `Rank ${rank}` : `등급 ${rank}`}>
                {rank}
              </div>
            </div>

            <div className="mg-best-strip">
              <div className="mg-best-box">
                <span className="mg-best-label">APPLES</span>
                <span className="mg-best-val">{gameState.clearedCount}</span>
              </div>
              <div className="mg-best-box">
                <span className="mg-best-label">COMBO</span>
                <span className="mg-best-val">{gameState.maxCombo}×</span>
              </div>
              <div className="mg-best-box">
                <span className="mg-best-label">
                  {gameState.clearTimeMs !== null ? 'TIME' : 'BEST'}
                </span>
                <span className="mg-best-val">
                  {gameState.clearTimeMs !== null
                    ? `${(gameState.clearTimeMs / 1000).toFixed(1)}s`
                    : gameState.mode === 'classic'
                      ? records.classicBest
                      : records.feverBest}
                </span>
              </div>
            </div>

            {/* Hall of Fame Inscription (>100 pts) + Top 5 */}
            <section
              className="mg-hof-card"
              aria-label={isEn ? 'Hall of Fame submission and rankings' : '명예의 전당 등록 및 순위'}
              data-testid="mg-hof-result"
            >
              {isLeaderboardEligible(gameState.score) ? (
                scoreSubmittedInfo ? (
                  <p className="mg-hof-confirm" data-testid="mg-hof-confirmed">
                    <Crown size={14} aria-hidden="true" />
                    <span>
                      {scoreSubmittedInfo.rank
                        ? isEn
                          ? `Added to Hall of Fame #${scoreSubmittedInfo.rank}!`
                          : `명예의 전당 #${scoreSubmittedInfo.rank} 등재 완료!`
                        : isEn
                          ? 'Score saved!'
                          : '기록 저장 완료!'}
                      {!scoreSubmittedInfo.online
                        ? isEn
                          ? ' (saved on this device)'
                          : ' (오프라인 기기 저장)'
                        : ''}
                    </span>
                  </p>
                ) : (
                  <form
                    className="mg-hof-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSubmitLeaderboard();
                    }}
                  >
                    <input
                      type="text"
                      className="mg-hof-input"
                      data-testid="mg-hof-name-input"
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      maxLength={16}
                      placeholder={isEn ? 'Nickname (max 16 chars)' : '닉네임 입력 (최대 16자)'}
                      aria-label={isEn ? 'Hall of Fame nickname' : '명예의 전당 닉네임'}
                    />
                    <button
                      type="submit"
                      className="mg-hof-submit"
                      data-testid="mg-hof-submit-btn"
                      disabled={submittingScore || playerName.trim().length === 0}
                    >
                      {submittingScore
                        ? isEn
                          ? 'Saving…'
                          : '등록 중…'
                        : isEn
                          ? 'Join TOP 5'
                          : 'TOP 5 등록'}
                    </button>
                  </form>
                )
              ) : (
                <p className="mg-hof-empty">
                  {isEn
                    ? `Score ${LEADERBOARD_MIN_SCORE}+ to join the Hall of Fame TOP 5`
                    : `${LEADERBOARD_MIN_SCORE}점 이상 달성 시 명예의 전당 TOP 5에 이름을 올릴 수 있어요`}
                </p>
              )}

              {leaderboardError && <p className="mg-hof-error">{leaderboardError}</p>}

              <div className="mg-hof-head" style={{ marginTop: 8 }}>
                <span className="mg-hof-title">
                  <Crown size={14} aria-hidden="true" />
                  <span>
                    {gameState.mode === 'fever'
                      ? isEn
                        ? 'Fever TOP 5'
                        : '피버 TOP 5'
                      : isEn
                        ? 'Classic TOP 5'
                        : '클래식 TOP 5'}
                  </span>
                </span>
              </div>
              {(gameState.mode === 'fever' ? leaderboard.fever : leaderboard.classic).length === 0 ? (
                <p className="mg-hof-empty">
                  {isEn ? 'No scores recorded yet' : '아직 등록된 기록이 없습니다'}
                </p>
              ) : (
                <ol className="mg-hof-list">
                  {(gameState.mode === 'fever' ? leaderboard.fever : leaderboard.classic).map(
                    (entry, idx) => (
                      <li key={entry.id} className="mg-hof-row">
                        <span className="mg-hof-rank">#{idx + 1}</span>
                        <span className="mg-hof-name">
                          {entry.allClear && (
                            <Crown
                              size={13}
                              className="mg-hof-crown"
                              aria-label={isEn ? 'All-clear crown' : '올클리어 왕관'}
                            />
                          )}
                          <span>{entry.playerName}</span>
                        </span>
                        <span className="mg-hof-score">{entry.score}</span>
                      </li>
                    )
                  )}
                </ol>
              )}
            </section>

            <button
              ref={replayBtnRef}
              type="button"
              className="mg-cta-primary"
              data-testid="mg-replay-btn"
              onClick={() => startNewGame()}
            >
              <RotateCcw size={18} aria-hidden="true" />
              <span>{isEn ? 'Play Again' : '다시하기'}</span>
            </button>

            <div className="mg-cta-row">
              <button
                type="button"
                className="mg-cta-secondary"
                onClick={() => {
                  const alt: FruitBoxMode = gameState.mode === 'classic' ? 'fever' : 'classic';
                  setPrefs((p) => ({ ...p, mode: alt }));
                  startNewGame(alt);
                }}
              >
                <Zap size={15} aria-hidden="true" />
                <span>
                  {gameState.mode === 'classic'
                    ? isEn
                      ? 'Fever 3D'
                      : '피버 3D'
                    : isEn
                      ? 'Classic'
                      : '클래식'}
                </span>
              </button>
              {onExit ? (
                <button type="button" className="mg-cta-secondary" onClick={onExit}>
                  <ArrowLeft size={15} aria-hidden="true" />
                  <span>{isEn ? 'Close' : '닫기'}</span>
                </button>
              ) : (
                <a href={`/?lang=${activeLang}`} className="mg-cta-secondary">
                  <ArrowLeft size={15} aria-hidden="true" />
                  <span>{isEn ? 'Home' : '메인'}</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
