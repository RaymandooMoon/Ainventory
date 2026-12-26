import { useEffect, useRef, useState } from 'react';
import type { LogoWaveLink } from '../../components/auth/logoWaveLink.ts';
import {
  START_LOGO_BASE_PATH,
  isStartLogoForced,
  shouldStartLogo3d,
} from '../../components/auth/useStartLogo3d.ts';
import '../../shared/logo3d/logo3d.css';
import { withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import { scheduleIdleTask } from '../../utils/resourcePriority.ts';
import { peekCachedSoftwareWebGl } from '../../utils/webglCapabilities.ts';
import { createHeroLogoSession, type HeroLogoSession } from './heroLogoSession.ts';

/** The page's own colour behind the logo (--bg-canvas of each theme). */
export const HERO_LOGO_BACK = { dark: '#000000', light: '#f6f3ec' } as const;

/**
 * How wide the picture is drawn, for the browser's choice among the stills. The view stands out 4.7% on both
 * sides of the host; the host's own width is `--site-hero-logo-width` in landing.css. Keep the two in step.
 */
export const HERO_LOGO_SIZES = 'min(77vw, 523px)';

/** The small still is the one of the app's start screen; the page adds one for sharp screens. */
export const HERO_LOGO_STILL_PATH = '/assets/logo3d-hero/v1/';
const smallStill = (ground: 'dark' | 'light') =>
  withPublicBaseUrl(`${START_LOGO_BASE_PATH}first-${ground}-680.webp`);
const largeStill = (ground: 'dark' | 'light') =>
  withPublicBaseUrl(`${HERO_LOGO_STILL_PATH}first-${ground}-1220.webp`);

// `?logo3d=1` lets the logo move where a graphics chip is missing (test browsers). Read once.
const LOGO_FORCED = typeof window !== 'undefined' && isStartLogoForced(window.location.search);

/** The logo found this device too slow earlier in the visit and keeps to its picture (set by logo3d.js). */
function rememberedSlow(): boolean {
  try {
    return window.sessionStorage.getItem('invtry-logo3d-slow') === '1';
  } catch {
    return false;
  }
}

/** Loses the contexts of the canvases that stand in the logo now, also when they have left the page since. */
function holdContexts(host: HTMLElement): () => void {
  const canvases = Array.from(host.querySelectorAll('canvas'));
  return () => {
    for (const canvas of canvases) {
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    }
  };
}

type Ground = 'dark' | 'light';

export interface SiteHeroLogoProps {
  /** What the logo stands for in the sentence, for screen readers. */
  readonly label: string;
  readonly ground: 'dark' | 'light';
  /** The page's snow, 0 to 3: it lies on the clothes while the page itself lets it fall. */
  readonly snowLevel: 0 | 1 | 2 | 3;
  /** The marble has drawn and the snow has settled: the logo may ask for its place. */
  readonly canStart: boolean;
  /** The page has made room for one more WebGL context. */
  readonly granted: boolean;
  /** True while the logo has, or is going to ask for, a WebGL context. */
  readonly onHold: (holding: boolean) => void;
  readonly reducedMotion: boolean;
  readonly lowEnd: boolean;
  readonly waveLink?: LogoWaveLink;
}

/**
 * The big cloth logo of the first screen. The still picture is the first paint and stays the
 * fallback; the moving logo is fetched and built only after the page has asked for it and made room.
 */
export default function SiteHeroLogo({
  label,
  ground,
  snowLevel,
  canStart,
  granted,
  onHold,
  reducedMotion,
  lowEnd,
  waveLink,
}: SiteHeroLogoProps) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const stillRef = useRef<HTMLImageElement | null>(null);
  const sessionRef = useRef<HeroLogoSession | null>(null);
  const groundRef = useRef(ground);
  const snowRef = useRef(snowLevel);
  // The picture that has arrived last. It stays up until the one of the other ground has arrived too.
  const [arrived, setArrived] = useState<Ground | null>(null);
  const stillReady = arrived !== null;
  const [gaveUp, setGaveUp] = useState(false);
  groundRef.current = ground;
  snowRef.current = snowLevel;

  useEffect(() => {
    const img = stillRef.current;
    if (img && img.complete && img.naturalWidth > 0) setArrived(ground);
  }, [ground]);

  // A new motion setting is a new chance.
  useEffect(() => setGaveUp(false), [reducedMotion]);

  // Can the logo move on this device at all? If so it keeps a place from the start, so that the glass weather
  // does not come up first and go away again a few seconds later.
  const eligible =
    !gaveUp &&
    shouldStartLogo3d({
      reducedMotion,
      saveData: Boolean(
        typeof navigator !== 'undefined' &&
          (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
      ),
      weakDevice:
        !LOGO_FORCED && (lowEnd || peekCachedSoftwareWebGl() === true || rememberedSlow()),
    });
  const want = eligible && canStart && stillReady;

  // The place is asked for first; it is given back only after the canvas and its context are gone.
  useEffect(() => {
    if (!eligible) return undefined;
    onHold(true);
    return () => {
      sessionRef.current?.stop();
      sessionRef.current = null;
      onHold(false);
    };
  }, [eligible, onHold]);

  useEffect(() => {
    if (!want || !granted) return undefined;
    const session = createHeroLogoSession<HTMLElement>({
      load: () => import('../../shared/logo3d/logo3d.js'),
      host: () => (hostRef.current?.isConnected ? hostRef.current : null),
      options: () => ({
        base: withPublicBaseUrl(START_LOGO_BASE_PATH),
        dark: groundRef.current === 'dark',
        back: HERO_LOGO_BACK,
        weather: { rain: 0, snow: snowRef.current, wind: 0 },
        fall: false,
        water: false,
        fallback: !LOGO_FORCED,
      }),
      whenIdle: (task) => scheduleIdleTask(task, 900),
      waveLink,
      holdContexts,
      onGiveUp: () => setGaveUp(true),
    });
    sessionRef.current = session;
    session.start();
    return () => {
      session.stop();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [granted, want, waveLink]);

  useEffect(() => {
    sessionRef.current?.setGround(ground === 'dark');
  }, [ground]);

  useEffect(() => {
    sessionRef.current?.setWeather({ snow: snowLevel });
  }, [snowLevel]);

  return (
    <span ref={hostRef} className="l3d site-hero-logo" data-ground={ground} role="img" aria-label={label}>
      <span className="l3d-view">
        {(arrived && arrived !== ground ? [arrived, ground] : [ground]).map((of) => (
          <img
            key={of}
            ref={of === ground ? stillRef : undefined}
            className="l3d-still"
            alt=""
            width={1220}
            height={526}
            src={largeStill(of)}
            srcSet={`${smallStill(of)} 680w, ${largeStill(of)} 1220w`}
            sizes={HERO_LOGO_SIZES}
            loading="eager"
            decoding="async"
            fetchPriority="high"
            data-waiting={arrived && arrived !== of ? '' : undefined}
            onLoad={() => {
              if (of === groundRef.current) setArrived(of);
            }}
          />
        ))}
      </span>
    </span>
  );
}
