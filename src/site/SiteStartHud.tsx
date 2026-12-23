import { useEffect, useState } from 'react';
import type { Site3dDiagnosticsSnapshot } from './SiteMarbleHero.tsx';
import { startLog } from './startLog.ts';

function liveStats(snap: Site3dDiagnosticsSnapshot) {
  const r = snap.renderer;
  const inp = snap.input;
  const line1 = r
    ? `3D f:${r.committedFrames} (${r.fpsTier}/${r.detectedRefreshHz}Hz) dpr:${r.dpr} aa:${r.antialias ? 1 : 0} hf:${r.useHalfFloat ? 1 : 0} sm:${r.safeMode ? 1 : 0} ${r.canvasW}x${r.canvasH}`
    : `3D boot fallback (fb:${snap.webglFallback ? 1 : 0})`;
  const line2 = r
    ? `stg:${snap.activeStage}/${snap.effectiveThreeStage} rm:${r.reducedMotion ? 1 : 0}${inp?.reducedMotionOverride ? '(ovr)' : ''} p:${r.paused ? 1 : 0} hid:${r.isDocHidden ? 1 : 0} lost:${r.isContextLost ? 1 : 0} gl:${r.glError}`
    : `stg:${snap.activeStage} vp:${snap.viewport} dpr:${snap.devicePixelRatio}`;
  const line3 = inp
    ? `t:${inp.touchStarts}/${inp.touchMoves} sT:${snap.stageTouchStarts}/${snap.stageDrags} gyro:${inp.gyroStatus}:${inp.gyroSource}(${inp.gyroEvents}) mP:${inp.modalPaused ? 1 : 0}`
    : `sT:${snap.stageTouchStarts}/${snap.stageDrags}`;
  const line4 = r
    ? `m:(${r.marbleU},${r.marbleV}) v:${r.marbleSpeed} t:${r.elapsed}s${r.lastError ? ` ERR:${r.lastError}` : ''}`
    : '';
  return [line1, line2, line3, line4].filter(Boolean).join('\n');
}

// Keep the HUD outside both lazy boundaries, even when neither chunk loads.
export default function SiteStartHud({ reduced, lowEnd, snowLevel }: {
  reduced: boolean;
  lowEnd: boolean;
  snowLevel: number;
}) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refresh(n => n + 1), 450);
    return () => clearInterval(timer);
  }, []);
  const snap = window.__AINVTRY_3D_DIAG__?.();
  const r = snap?.renderer;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const build = import.meta.env.VITE_BUILD_ID;
  const text = [
    startLog.format(),
    document.hidden && 'page hidden',
    !snowLevel && 'snow off',
    lowEnd && 'low-end',
    reduced && 'reduced motion',
    `cores ${navigator.hardwareConcurrency || '?'} mem ${memory || '?'}GB rm ${+reduced} KHR ${r ? +r.parallelCompile : '?'}`,
    r?.glRenderer || 'GPU ?',
    build && `build ${build}`,
    snap && liveStats(snap),
  ];
  return (
    <div className="site-3d-debug-hud" data-testid="site-3d-debug-hud" aria-hidden="true">
      {text.filter(Boolean).join('\n')}
    </div>
  );
}
