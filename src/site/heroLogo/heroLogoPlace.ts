/**
 * Where the big moving logo stands on the first screen.
 * Its size is `--site-hero-logo-width` in landing.css.
 */

/** English ends in the brand, so the logo closes the title. The Korean title is whole and has it above. */
export type HeroLogoPlace = 'above' | 'below';
export function heroLogoPlace(lang: 'ko' | 'en'): HeroLogoPlace {
  return lang === 'ko' ? 'above' : 'below';
}

/** The snow on the logo is always the thinnest: it must not hide the rod or the dot of the i. */
export function heroLogoSnow(pageSnowLevel: 0 | 1 | 2 | 3): 0 | 1 {
  return pageSnowLevel > 0 ? 1 : 0;
}
