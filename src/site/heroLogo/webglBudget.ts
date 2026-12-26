/**
 * The first screen draws with WebGL in up to four places: the marble scene, the 3D snow, the weather on the
 * glass panes and the moving logo. Phones lose the oldest context when there are too many, so the page keeps
 * at most three alive. The glass weather has a CSS version of its own, so it is the one that waits.
 */
export const SITE_WEBGL_CONTEXT_LIMIT = 3;

/** What the snow layer draws with: not decided yet, its own WebGL canvas, or flat pictures for good. */
export type SnowRenderer = 'pending' | '3d' | 'flat';

export interface SiteWebglHolders {
  /** The marble scene has, or is about to get, its context. */
  readonly marble: boolean;
  /** The snow has, or may still take, a context. */
  readonly snow: boolean;
  /** The moving logo has its context, or is going to ask for one. */
  readonly logo: boolean;
}

export function countSiteWebglHolders(holders: SiteWebglHolders): number {
  return Number(holders.marble) + Number(holders.snow) + Number(holders.logo);
}

/** The glass weather may draw with WebGL only while that keeps the page within the limit. */
export function glassOverlayMayRun(holders: SiteWebglHolders): boolean {
  return countSiteWebglHolders(holders) + 1 <= SITE_WEBGL_CONTEXT_LIMIT;
}

export interface SiteWebglHolderInput {
  /** When the marble drew its first frame; null before that; a word when it fell back to its picture. */
  readonly baseFrame: number | null | string;
  readonly marbleMounted: boolean;
  /** Snow is in season on this page, whether or not its layer has been fetched yet. */
  readonly snowExpected: boolean;
  readonly snowRenderer: SnowRenderer;
  readonly logoHolds: boolean;
}

export function resolveSiteWebglHolders(input: SiteWebglHolderInput): SiteWebglHolders {
  return {
    marble: input.marbleMounted && typeof input.baseFrame !== 'string',
    snow: input.snowExpected && input.snowRenderer !== 'flat',
    logo: input.logoHolds,
  };
}

/** The snow gets this long after the marble's first frame to settle before the logo stops waiting for it. */
export const HERO_LOGO_SNOW_WAIT_MS = 20_000;

export interface HeroLogoStartInput {
  readonly baseFrame: number | null | string;
  /** Snow is in season on this page, whether or not its layer has been fetched yet. */
  readonly snowExpected: boolean;
  readonly snowRenderer: SnowRenderer;
  /** HERO_LOGO_SNOW_WAIT_MS have passed since the marble's first frame. */
  readonly snowWaitOver: boolean;
}

/**
 * The logo comes last: after the marble has drawn, and after the snow has its 3D canvas or has settled for
 * flat pictures. A snow layer that never answers does not hold the logo back for ever.
 */
export function heroLogoMayStart(input: HeroLogoStartInput): boolean {
  if (typeof input.baseFrame !== 'number') return false;
  return !input.snowExpected || input.snowRenderer !== 'pending' || input.snowWaitOver;
}
