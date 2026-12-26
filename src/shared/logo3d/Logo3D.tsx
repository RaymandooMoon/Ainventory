import { useEffect, useRef } from 'react';
import './logo3d.css';
import type { Logo3DHandle, Logo3DWeather } from './logo3d.js';

interface Props { base?: string; stills?: string; back?: { dark?: string; light?: string }; weather?: Logo3DWeather; interactive?: boolean; sizes?: string; label?: string; className?: string }

/** The still picture first; the moving logo takes its place once it is ready. `three` and the module load only then. */
export default function Logo3D({ base = '/assets/logo3d/', stills = '/assets/logo3d/stills/', back, weather, interactive = true, sizes = '100vw', label = 'iNVTRY', className = '' }: Props) {
  const host = useRef<HTMLDivElement>(null), logo = useRef<Logo3DHandle | null>(null), first = useRef({ back, weather, interactive });
  useEffect(() => {
    let off = false;
    const go = () => { void import('./logo3d.js').then(({ mount }) => { if (!off && host.current) logo.current = mount(host.current, { base, ...first.current }); }).catch(() => { /* the still picture stays */ }); };
    const idle = 'requestIdleCallback' in window ? window.requestIdleCallback(go, { timeout: 2500 }) : (setTimeout(go, 300) as unknown as number);
    return () => { off = true; if ('cancelIdleCallback' in window) window.cancelIdleCallback(idle); else clearTimeout(idle); logo.current?.destroy(); logo.current = null; };
  }, [base]);
  useEffect(() => { first.current.weather = weather; logo.current?.setWeather({ rain: 0, snow: 0, wind: 0, ...weather }); }, [weather]);
  const set = (g: string) => [680, 1220, 2000].map(w => `${stills}first-${g}-${w}.webp ${w}w`).join(', ');
  return (
    <div ref={host} className={`l3d ${className}`.trim()} role="img" aria-label={label}>
      <span className="l3d-view">
        {(['dark', 'light'] as const).map(g => <img key={g} className={`l3d-still l3d-${g}`} alt="" width={1220} height={526} src={`${stills}first-${g}-1220.webp`} srcSet={set(g)} sizes={sizes} loading="lazy" decoding="async" />)}
      </span>
    </div>
  );
}
