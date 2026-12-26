import { forwardRef, memo, useRef } from 'react';
import '../../shared/logo3d/logo3d.css';
import type { LogoWaveLink } from './logoWaveLink.ts';
import {
  resolveStartLogoGround,
  resolveStartLogoStillUrl,
  useStartLogo3d,
} from './useStartLogo3d.ts';

export interface StartLogoProps {
  effectiveTheme?: 'light' | 'dark' | string;
  className?: string;
  alt?: string;
  live?: boolean;
  embed?: boolean;
  waveLink?: LogoWaveLink;
}

const StartLogo = memo(
  forwardRef<HTMLSpanElement, StartLogoProps>(function StartLogo(
    {
      effectiveTheme = 'light',
      className = '',
      alt = 'A inventory',
      live = true,
      embed = false,
      waveLink,
    },
    ref
  ) {
    const ground = resolveStartLogoGround(effectiveTheme);
    const hostRef = useRef<HTMLSpanElement | null>(null);
    const stillRef = useRef<HTMLImageElement | null>(null);

    const { handleStillLoad } = useStartLogo3d({
      hostRef,
      stillRef,
      ground,
      live,
      embed,
      minWaitMs: 0,
      waveLink,
    });

    return (
      <span
        ref={ref}
        className={`atelier-logo-frame ${className}`.trim()}
        data-brand-logo="true"
        data-logo-theme={ground}
        data-logo-visible-theme={ground}
      >
        <span ref={hostRef} className="l3d" data-ground={ground}>
          <span className="l3d-view">
            <img
              key={ground}
              ref={stillRef}
              src={resolveStartLogoStillUrl(ground)}
              alt={alt}
              width={1220}
              height={526}
              loading="eager"
              decoding="async"
              fetchPriority="high"
              onLoad={handleStillLoad}
              className={`l3d-still l3d-${ground}`}
            />
          </span>
        </span>
      </span>
    );
  })
);

export default StartLogo;
