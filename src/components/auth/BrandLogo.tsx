import { forwardRef, memo } from 'react';
import { resolveBrandLogoSources } from '../../utils/brandLogoSources.ts';

export interface BrandLogoProps {
  effectiveTheme?: 'light' | 'dark' | string;
  className?: string;
  alt?: string;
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
