import { withPublicBaseUrl } from './nativeBridge.ts';

/** Under this width (CSS px) the firmer small drawing is used: header, sheets, onboarding. */
const SMALL_LOGO_CLASSES = /\b(hig-shell-brand-logo|is-compact|is-mini|ootd-preview-logo|cbt-sheet-logo|ob-brand-logo|ob-stage-logo)\b/;

/** Picture set of the cloth logo for one ground; every file has the same 1120 x 394 frame. */
export function resolveBrandLogoSources(
  ground: 'light' | 'dark',
  className = ''
): { src: string; srcSet: string; sizes: string } {
  const small = SMALL_LOGO_CLASSES.test(className);
  const file = (name: string) => withPublicBaseUrl(`/assets/brand/cloth-v2/${name}.webp`);
  return small
    ? {
        src: file(`small-${ground}-96`),
        srcSet: `${file(`small-${ground}-48`)} 136w, ${file(`small-${ground}-96`)} 273w, ${file(`small-${ground}-144`)} 409w`,
        sizes: '(min-width: 561px) 142px, 122px',
      }
    : {
        src: file(`logo-${ground}-560`),
        srcSet: `${file(`logo-${ground}-560`)} 560w, ${file(`logo-${ground}-1120`)} 1120w`,
        sizes: '272px',
      };
}
