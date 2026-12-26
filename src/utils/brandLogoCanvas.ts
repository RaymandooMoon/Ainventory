import { resolveBrandLogoSources } from './brandLogoSources.ts';

/** Shape of every logo picture file: 1120 x 394. */
export const BRAND_LOGO_ASPECT = 1120 / 394;

/** The logo as a picture for a canvas. null when it can't be loaded: the caller then writes the name. */
export function loadBrandLogoPicture(ground: 'light' | 'dark'): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 || img.width > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = resolveBrandLogoSources(ground).src;
  });
}
