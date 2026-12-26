import { forwardRef, memo } from 'react';
import { withPublicBaseUrl } from '../../utils/nativeBridge.ts';

export interface BrandLogoProps {
  effectiveTheme?: 'light' | 'dark' | string;
  className?: string;
  alt?: string;
}

/** Under this width (CSS px) the firmer small drawing is used: header, sheets, onboarding. */
const SMALL_LOGO_CLASSES = /\b(hig-shell-brand-logo|is-compact|is-mini|ob-brand-logo|ob-stage-logo)\b/;

/** Picture set of the cloth logo for one ground; every file has the same 1120 x 394 frame. */
export function resolveBrandLogoSources(
  ground: 'light' | 'dark',
  className = ''
): { src: string; srcSet: string; sizes: string } {
  const small = SMALL_LOGO_CLASSES.test(className);
  const file = (name: string) => withPublicBaseUrl(`/assets/brand/cloth/${name}.webp`);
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

/**
 * The iNVTRY cloth logo for light and dark grounds, zero layout shift.
 * The picture of the other ground is not displayed, so it is not downloaded until it is needed.
 */
const BrandLogo = memo(
  forwardRef<HTMLSpanElement, BrandLogoProps>(function BrandLogo(
    { effectiveTheme = 'light', className = '', alt = 'A inventory' },
    ref
  ) {
    const isDark = effectiveTheme === 'dark';

    return (
      <span
        ref={ref}
        className={`atelier-logo-frame ${className}`.trim()}
        data-brand-logo="true"
        data-logo-theme={isDark ? 'dark' : 'light'}
        data-logo-visible-theme={isDark ? 'dark' : 'light'}
      >
        <img
          loading={isDark ? 'lazy' : 'eager'}
          {...resolveBrandLogoSources('light', className)}
          alt={isDark ? '' : alt}
          aria-hidden={isDark}
          width={1120}
          height={394}
          decoding="async"
          fetchPriority={isDark ? 'low' : 'high'}
          className={`atelier-logo-img atelier-logo-img--light ${!isDark ? 'is-visible' : ''}`}
        />
        <img
          loading={isDark ? 'eager' : 'lazy'}
          {...resolveBrandLogoSources('dark', className)}
          alt={isDark ? alt : ''}
          aria-hidden={!isDark}
          width={1120}
          height={394}
          decoding="async"
          fetchPriority={isDark ? 'high' : 'low'}
          className={`atelier-logo-img atelier-logo-img--dark atelier-logo-img--overlay ${isDark ? 'is-visible' : ''}`}
        />
      </span>
    );
  })
);

export default BrandLogo;
