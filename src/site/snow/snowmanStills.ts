/**
 * Pictures of the live 3D snowman, standing still. They stand in until the 3D
 * one draws its first frame, and stay where it never does (no WebGL, reduced
 * motion, small devices). Bake them again with scripts/snowman-stills/ after
 * a change to the snowman's shape, light or colors.
 */
export type SnowTheme = 'light' | 'dark';
/** `adult`: body, left arm, right arm. `grow`: the body at each step of GROW_STEPS. */
export type StillKind = 'adult' | 'grow';

const URLS: Record<SnowTheme, Record<StillKind, string>> = {
  dark: {
    adult: new URL('./stills/snowman-dark.webp', import.meta.url).href,
    grow: new URL('./stills/snowman-dark-grow.webp', import.meta.url).href,
  },
  light: {
    adult: new URL('./stills/snowman-light.webp', import.meta.url).href,
    grow: new URL('./stills/snowman-light-grow.webp', import.meta.url).href,
  },
};

export interface SnowmanStills {
  /**
   * The picture once it can be drawn. Asks for it when it is missing; until it
   * arrives the one of the other theme stands in, or null.
   */
  get(theme: SnowTheme, kind: StillKind): HTMLImageElement | null;
  /** Called whenever a picture becomes ready. */
  onReady: (() => void) | null;
}

/** Waits before asking again for a picture that failed. */
const RETRY_MS = [1000, 3000, 8000, 20000, 60000];

export function createSnowmanStills(): SnowmanStills {
  const images = new Map<string, HTMLImageElement | null>();
  function load(url: string, attempt = 0) {
    images.set(url, null);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    img.decode().then(() => {
      images.set(url, img);
      stills.onReady?.();
    }, () => {
      if (attempt < RETRY_MS.length) window.setTimeout(() => load(url, attempt + 1), RETRY_MS[attempt]);
      else window.addEventListener('online', () => load(url), { once: true });
    });
  }
  const stills: SnowmanStills = {
    onReady: null,
    get(theme, kind) {
      const url = URLS[theme][kind];
      if (!images.has(url)) load(url);
      return images.get(url) ?? images.get(URLS[theme === 'dark' ? 'light' : 'dark'][kind]) ?? null;
    },
  };
  return stills;
}
