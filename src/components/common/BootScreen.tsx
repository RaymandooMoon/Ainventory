import { useRef, useState } from 'react';
import '../../shared/logo3d/logo3d.css';
import {
  resolveStartLogoGround,
  isSlowStart,
  resolveStartLogoStillUrl,
  useStartLogo3d,
} from '../auth/useStartLogo3d.ts';

export interface BootScreenProps {
  effectiveTheme?: 'light' | 'dark' | string;
  embed?: boolean;
  /** The app's own files are still on their way: the picture stays still, so that nothing else is fetched. */
  loadingFiles?: boolean;
  alt?: string;
}

function BootScreenLogo({
  effectiveTheme = 'light',
  alt = 'A inventory',
  loadingFiles = false,
}: Omit<BootScreenProps, 'embed'>) {
  const ground = resolveStartLogoGround(effectiveTheme);
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const stillRef = useRef<HTMLImageElement | null>(null);

  // On a slow line or phone the clothes would hold up the files that the next screen needs.
  const [live] = useState(() => !loadingFiles && !isSlowStart(performance.now()));

  const { handleStillLoad } = useStartLogo3d({
    hostRef,
    stillRef,
    ground,
    live,
    embed: false,
    minWaitMs: 1500,
  });

  return (
    <div className="hig-boot-screen hig-boot-screen--logo" aria-busy="true">
      <div className="hig-boot-logo-wrap">
        <span className="hig-boot-logo" data-brand-logo="true" data-logo-theme={ground}>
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
                fetchPriority="low"
                onLoad={handleStillLoad}
                className={`l3d-still l3d-${ground}`}
              />
            </span>
          </span>
        </span>
      </div>
    </div>
  );
}

export default function BootScreen({
  effectiveTheme = 'light',
  embed = false,
  alt = 'A inventory',
  loadingFiles = false,
}: BootScreenProps) {
  if (embed) {
    return <div className="hig-boot-screen" aria-busy="true" />;
  }
  return <BootScreenLogo effectiveTheme={effectiveTheme} alt={alt} loadingFiles={loadingFiles} />;
}
