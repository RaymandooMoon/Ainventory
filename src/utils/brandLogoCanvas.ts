import { resolveBrandLogoSources } from './brandLogoSources.ts';

/** Shape of every logo picture file: 1120 x 394. */
export const BRAND_LOGO_ASPECT = 1120 / 394;

/** Nobody waits longer than this for the logo: a finished picture of an outfit may not hang on it. */
export const BRAND_LOGO_WAIT_MS = 2500;

/** The logo as a picture for a canvas. null when it can't be loaded in time: the caller then writes the name. */
export function loadBrandLogoPicture(ground: 'light' | 'dark'): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    // What comes after the first answer changes nothing, a late picture included.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = (picture: HTMLImageElement | null) => {
      clearTimeout(timer);
      resolve(picture);
    };
    timer = setTimeout(() => answer(null), BRAND_LOGO_WAIT_MS);
    img.onload = () => answer(img.naturalWidth > 0 || img.width > 0 ? img : null);
    img.onerror = () => answer(null);
    img.src = resolveBrandLogoSources(ground).src;
  });
}
