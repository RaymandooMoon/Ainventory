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
  /** The picture once it can be drawn; asks for it and answers null until then. */
  get(theme: SnowTheme, kind: StillKind): HTMLImageElement | null;
  /** Called whenever a picture becomes ready. */
  onReady: (() => void) | null;
}

export function createSnowmanStills(): SnowmanStills {
  const images = new Map<string, { img: HTMLImageElement; ready: boolean }>();
  const stills: SnowmanStills = {
    onReady: null,
    get(theme, kind) {
      const url = URLS[theme][kind];
      let entry = images.get(url);
      if (!entry) {
        const img = new Image();
        const added = { img, ready: false };
        entry = added;
        images.set(url, added);
        img.decoding = 'async';
        img.src = url;
        img.decode().then(() => {
          added.ready = true;
          stills.onReady?.();
        }, () => { /* A missing picture leaves the place empty until the 3D snowman comes. */ });
      }
      return entry.ready ? entry.img : null;
    },
  };
  return stills;
}
