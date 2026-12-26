import type { LogoWaveLink } from '../../components/auth/logoWaveLink.ts';
import type { Logo3DHandle, Logo3DOptions, Logo3DWeather } from '../../shared/logo3d/logo3d.d.ts';

export interface HeroLogoModule<Host> {
  mount(host: Host, options?: Logo3DOptions): Logo3DHandle;
}

export interface HeroLogoSessionDeps<Host> {
  /** Fetches the logo's code. Called only once the session has started. */
  readonly load: () => Promise<HeroLogoModule<Host>>;
  /** The element that holds the still picture, or null when it has left the page. */
  readonly host: () => Host | null;
  /** Read at the moment the logo is mounted, so it starts on the ground and weather of that moment. */
  readonly options: () => Logo3DOptions;
  /** Runs the task once the page is idle and returns how to call it off. */
  readonly whenIdle: (task: () => void) => () => void;
  /** The scene behind the logo: its waves move the clothes, a touch on the logo starts a wave there. */
  readonly waveLink?: LogoWaveLink;
  /**
   * Notes the canvases that stand in the host and returns how to lose their WebGL contexts. A logo that is still
   * being built keeps its own until its files have arrived, which is too late for the page's budget.
   */
  readonly holdContexts?: (host: Host) => () => void;
  /** The logo cannot move here (less motion, a slow device, a lost context); its context is given back. */
  readonly onGiveUp: () => void;
}

export interface HeroLogoSession {
  start(): void;
  /** Takes the canvas away and gives the context back. The still picture stays. Safe to call twice. */
  stop(): void;
  setGround(dark: boolean): void;
  setWeather(weather: Logo3DWeather): void;
  readonly mounted: boolean;
}

/**
 * One life of the moving logo in the first screen: fetch, mount, link to the waves, take down.
 * A session runs once; a new start after `stop` needs a new session.
 */
export function createHeroLogoSession<Host>(deps: HeroLogoSessionDeps<Host>): HeroLogoSession {
  let started = false;
  let stopped = false;
  let gaveUp = false;
  let handle: Logo3DHandle | null = null;
  let mountedOn: Host | null = null;
  let cancelIdle: (() => void) | null = null;
  let onWave: LogoWaveLink['onWave'] = null;
  const { waveLink } = deps;

  const syncWaveSpeed = () => {
    const speed = waveLink?.speed?.();
    if (speed && handle) handle.setWaveSpeed(speed.across, speed.up);
  };

  const takeDown = () => {
    if (waveLink && onWave && waveLink.onWave === onWave) waveLink.onWave = null;
    onWave = null;
    const active = handle;
    const host = mountedOn;
    handle = null;
    mountedOn = null;
    const loseContexts = host ? deps.holdContexts?.(host) : undefined;
    try {
      active?.destroy();
    } catch {
      // A logo that fails while leaving has nothing left to give back.
    }
    loseContexts?.();
  };

  const giveUp = () => {
    if (gaveUp || stopped) return;
    gaveUp = true;
    takeDown();
    deps.onGiveUp();
  };

  const mount = async () => {
    cancelIdle = null;
    let mod: HeroLogoModule<Host>;
    try {
      mod = await deps.load();
    } catch {
      giveUp();
      return;
    }
    const host = deps.host();
    if (stopped || !host) return;
    let stillAtMount = false;
    let mounted: Logo3DHandle;
    mountedOn = host;
    try {
      mounted = mod.mount(host, {
        ...deps.options(),
        touchRipple: Boolean(waveLink),
        onRipple: waveLink ? (u, v, strength) => waveLink.pulseAt?.(u, v, strength) : undefined,
        onStatus: (status) => {
          if (status === 'live') syncWaveSpeed();
          // A logo that settles for its picture still owns a context until it is destroyed.
          if (status !== 'still') return;
          if (handle) giveUp();
          else stillAtMount = true;
        },
      });
    } catch {
      giveUp();
      return;
    }
    handle = mounted;
    if (stillAtMount) {
      giveUp();
      return;
    }
    if (waveLink) {
      onWave = (u, v, strength) => {
        syncWaveSpeed();
        handle?.emit(u, v, strength);
      };
      waveLink.onWave = onWave;
    }
  };

  return {
    start() {
      if (started || stopped) return;
      started = true;
      let ran = false;
      cancelIdle = deps.whenIdle(() => {
        if (ran || stopped) return;
        ran = true;
        void mount();
      });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      cancelIdle?.();
      cancelIdle = null;
      takeDown();
    },
    setGround(dark) {
      try {
        handle?.setGround(dark);
      } catch {
        // The picture of the other ground is already up.
      }
    },
    setWeather(weather) {
      handle?.setWeather(weather);
    },
    get mounted() {
      return handle !== null;
    },
  };
}
