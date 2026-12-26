import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Logo3DHandle } from '../../shared/logo3d/logo3d.d.ts';
import { withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import { scheduleAfterFirstPaint, scheduleIdleTask } from '../../utils/resourcePriority.ts';
import type { LogoWaveLink } from './logoWaveLink.ts';
import { isLowEndDevice, peekCachedSoftwareWebGl } from '../../utils/webglCapabilities.ts';

export const START_LOGO_BASE_PATH = '/assets/logo3d/v1/';

export const START_LOGO_FILES = [
  'free-dark-s.webp',
  'free-light-s.webp',
  'lines-s.webp',
  'paint-dark-s.webp',
  'paint-light-s.webp',
  'wash.webp',
  'first-dark-680.webp',
  'first-light-680.webp',
] as const;

export const START_LOGO_BACK = {
  dark: '#000000',
  light: '#ffffff',
} as const;

/** `?logo3d=1` lets the logo move also where a graphics chip is missing (test browsers, a check on a weak phone). */
export function isStartLogoForced(search: string): boolean {
  return new URLSearchParams(search).get('logo3d') === '1';
}
// Read once: the address changes while the app starts.
const LOGO_FORCED = typeof window !== 'undefined' && isStartLogoForced(window.location.search);

/** The first screen came this late after the page was opened: the line or the phone is slow. */
export const SLOW_START_MS = 3000;
export function isSlowStart(sinceOpenedMs: number): boolean {
  return sinceOpenedMs > SLOW_START_MS;
}

export type StartLogoGround = 'dark' | 'light';

export interface StartLogo3dGateOptions {
  readonly embed?: boolean;
  readonly reducedMotion?: boolean;
  readonly saveData?: boolean;
  readonly hidden?: boolean;
  readonly weakDevice?: boolean;
  readonly waitedMs?: number;
  readonly minWaitMs?: number;
}

export function shouldStartLogo3d({
  embed = false,
  reducedMotion = false,
  saveData = false,
  hidden = false,
  weakDevice = false,
  waitedMs = 0,
  minWaitMs = 0,
}: StartLogo3dGateOptions = {}): boolean {
  if (embed || reducedMotion || saveData || hidden || weakDevice) {
    return false;
  }
  return waitedMs >= minWaitMs;
}

export function resolveStartLogoGround(effectiveTheme?: string): StartLogoGround {
  return effectiveTheme === 'dark' ? 'dark' : 'light';
}

export function resolveStartLogoStillUrl(ground: StartLogoGround): string {
  return withPublicBaseUrl(`${START_LOGO_BASE_PATH}first-${ground}-680.webp`);
}

function readLogo3dRuntimeFlags(): {
  reducedMotion: boolean;
  saveData: boolean;
  hidden: boolean;
  weakDevice: boolean;
} {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof navigator === 'undefined'
  ) {
    return { reducedMotion: true, saveData: false, hidden: true, weakDevice: true };
  }
  const reducedMotion = Boolean(
    typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  const saveData = Boolean(connection?.saveData);
  const hidden = document.visibilityState !== 'visible';
  const weakDevice =
    !LOGO_FORCED && (isLowEndDevice(navigator) || peekCachedSoftwareWebGl() === true);
  return { reducedMotion, saveData, hidden, weakDevice };
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export interface UseStartLogo3dOptions {
  readonly hostRef: RefObject<HTMLSpanElement | null>;
  readonly stillRef: RefObject<HTMLImageElement | null>;
  readonly ground: StartLogoGround;
  readonly live?: boolean;
  readonly embed?: boolean;
  readonly minWaitMs?: number;
  readonly idleTimeoutMs?: number;
  /** The scene behind the logo: its waves move the clothes, a touch on the logo starts a wave there. */
  readonly waveLink?: LogoWaveLink;
}

export function useStartLogo3d({
  hostRef,
  stillRef,
  ground,
  live = true,
  embed = false,
  minWaitMs = 0,
  idleTimeoutMs = 900,
  waveLink,
}: UseStartLogo3dOptions): { handleStillLoad: () => void } {
  const [stillReady, setStillReady] = useState(false);
  const [visibleTick, setVisibleTick] = useState(0);
  const handleRef = useRef<Logo3DHandle | null>(null);
  const groundRef = useRef<StartLogoGround>(ground);
  const mountedAtRef = useRef<number>(nowMs());

  const handleStillLoad = useCallback(() => {
    setStillReady(true);
  }, []);

  useEffect(() => {
    const img = stillRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setStillReady(true);
    }
  }, [ground, stillRef]);

  useEffect(() => {
    groundRef.current = ground;
    try {
      handleRef.current?.setGround(ground === 'dark');
    } catch {
      // Leave the still picture up if switching ground fails.
    }
  }, [ground]);

  useEffect(() => {
    if (!live || embed || typeof document === 'undefined') return undefined;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !handleRef.current) {
        setVisibleTick((tick) => tick + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [embed, live]);

  useEffect(() => {
    if (!live || embed || !stillReady) return undefined;

    const initialFlags = readLogo3dRuntimeFlags();
    if (
      !shouldStartLogo3d({
        embed,
        ...initialFlags,
        waitedMs: Math.max(minWaitMs, nowMs() - mountedAtRef.current),
        minWaitMs,
      })
    ) {
      return undefined;
    }

    let cancelled = false;
    let greeted = false;
    let onWave: LogoWaveLink['onWave'] = null;
    let cancelPaint: (() => void) | null = null;
    let cancelIdle: (() => void) | null = null;
    let waitTimer: ReturnType<typeof setTimeout> | null = null;

    const clearWaitTimer = () => {
      if (waitTimer !== null) {
        clearTimeout(waitTimer);
        waitTimer = null;
      }
    };

    const loadAndMount = async () => {
      if (cancelled) return;
      const host = hostRef.current;
      const waitedMs = nowMs() - mountedAtRef.current;
      if (
        !host ||
        !host.isConnected ||
        !shouldStartLogo3d({ embed, ...readLogo3dRuntimeFlags(), waitedMs, minWaitMs })
      ) {
        return;
      }

      try {
        const mod = await import('../../shared/logo3d/logo3d.js');
        const nextHost = hostRef.current;
        if (
          cancelled ||
          !nextHost ||
          !nextHost.isConnected ||
          !shouldStartLogo3d({
            embed,
            ...readLogo3dRuntimeFlags(),
            waitedMs: nowMs() - mountedAtRef.current,
            minWaitMs,
          })
        ) {
          return;
        }
        const mounted = mod.mount(nextHost, {
          base: withPublicBaseUrl(START_LOGO_BASE_PATH),
          quality: 'small',
          dark: groundRef.current === 'dark',
          back: START_LOGO_BACK,
          fall: false,
          water: false,
          interactive: true,
          turn: true,
          fallback: !LOGO_FORCED,
          touchRipple: Boolean(waveLink),
          onRipple: waveLink ? (u, v, strength) => waveLink.pulseAt?.(u, v, strength) : undefined,
          // The first wave ran before the clothes could move, so the marble sends one more once they can.
          onStatus: waveLink
            ? (status) => {
                if (status !== 'live') return;
                const speed = waveLink.speed?.();
                if (speed) handleRef.current?.setWaveSpeed(speed.across, speed.up);
                // A scene that comes later sends its own first wave to the logo.
                if (greeted || !waveLink.pulseFromMarble) return;
                greeted = true;
                waveLink.pulseFromMarble();
              }
            : undefined,
        });
        if (cancelled) {
          mounted.destroy();
          return;
        }
        handleRef.current = mounted;
        if (waveLink) {
          onWave = (u, v, strength) => {
            const speed = waveLink.speed?.();
            if (speed) mounted.setWaveSpeed(speed.across, speed.up);
            mounted.emit(u, v, strength);
          };
          waveLink.onWave = onWave;
        }
      } catch {
        // Leave the still picture up on any dynamic import or WebGL failure.
      }
    };

    cancelPaint = scheduleAfterFirstPaint(() => {
      if (cancelled) return;
      const remainingMs = Math.max(0, minWaitMs - (nowMs() - mountedAtRef.current));
      const queueIdle = () => {
        if (cancelled) return;
        cancelIdle = scheduleIdleTask(() => {
          void loadAndMount();
        }, idleTimeoutMs);
      };
      if (remainingMs > 0) {
        waitTimer = setTimeout(() => {
          waitTimer = null;
          queueIdle();
        }, remainingMs);
      } else {
        queueIdle();
      }
    });

    return () => {
      cancelled = true;
      if (waveLink && onWave && waveLink.onWave === onWave) waveLink.onWave = null;
      cancelPaint?.();
      cancelPaint = null;
      clearWaitTimer();
      cancelIdle?.();
      cancelIdle = null;
      const active = handleRef.current;
      handleRef.current = null;
      if (active) {
        try {
          active.destroy();
        } catch {
          // Ignore teardown errors during unmount.
        }
      }
    };
  }, [embed, hostRef, idleTimeoutMs, live, minWaitMs, stillReady, visibleTick, waveLink]);

  return { handleStillLoad };
}
