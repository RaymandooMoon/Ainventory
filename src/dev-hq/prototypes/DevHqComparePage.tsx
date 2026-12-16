import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mountNb3TilemapPrototype, type TilemapController } from './nb3TilemapEngine.ts';
import { mountThreeJsHqPrototype, type ThreeHqController } from './threeJsHqEngine.ts';

type CompareViewMode = 'split' | 'tilemap' | 'threejs';
type PresetKey = 'ALL' | 'BOARDROOM' | 'DOORS' | 'DESKS' | 'PANTRY';

const PRESETS: readonly { key: PresetKey; label: string }[] = [
  { key: 'ALL', label: '전체 사옥' },
  { key: 'BOARDROOM', label: '대회의실 260%' },
  { key: 'DOORS', label: '출입문·복도 260%' },
  { key: 'DESKS', label: '책상 배열 260%' },
  { key: 'PANTRY', label: '탕비실 260%' },
];

export const DevHqComparePage: React.FC = () => {
  const [mode, setMode] = useState<CompareViewMode>('split');
  const [isNoir, setIsNoir] = useState<boolean>(true);
  const [activePreset, setActivePreset] = useState<PresetKey>('ALL');

  const tileCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const threeHostRef = useRef<HTMLDivElement | null>(null);
  const tileCtrlRef = useRef<TilemapController | null>(null);
  const threeCtrlRef = useRef<ThreeHqController | null>(null);
  // Remounts happen only on mode change; noir/preset are pushed live by their own effects
  const viewInputsRef = useRef({ isNoir, activePreset });
  useLayoutEffect(() => {
    viewInputsRef.current = { isNoir, activePreset };
  });

  useEffect(() => {
    if (mode !== 'threejs' && tileCanvasRef.current) {
      const view = viewInputsRef.current;
      const ctrl = mountNb3TilemapPrototype(tileCanvasRef.current, { initialNoir: view.isNoir });
      ctrl.focusPreset(view.activePreset);
      tileCtrlRef.current = ctrl;
      return () => {
        ctrl.destroy();
        tileCtrlRef.current = null;
      };
    }
    return undefined;
  }, [mode]);

  useEffect(() => {
    if (mode !== 'tilemap' && threeHostRef.current) {
      const view = viewInputsRef.current;
      const ctrl = mountThreeJsHqPrototype(threeHostRef.current, { initialNoir: view.isNoir });
      ctrl.focusPreset(view.activePreset);
      threeCtrlRef.current = ctrl;
      return () => {
        ctrl.destroy();
        threeCtrlRef.current = null;
      };
    }
    return undefined;
  }, [mode]);

  useEffect(() => {
    tileCtrlRef.current?.setNoir(isNoir);
    threeCtrlRef.current?.setNoir(isNoir);
  }, [isNoir]);

  const handlePreset = (preset: PresetKey) => {
    setActivePreset(preset);
    tileCtrlRef.current?.focusPreset(preset);
    threeCtrlRef.current?.focusPreset(preset);
  };

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: isNoir ? '#0A0B0D' : '#F4F4F2',
        color: isNoir ? '#F4F4F5' : '#18181B',
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        overflow: 'hidden',
      }}
    >
      {/* Top Apple HIG Monochrome Control Bar */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px',
          borderBottom: isNoir ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(24,24,27,0.1)',
          background: isNoir ? 'rgba(15,17,21,0.92)' : 'rgba(255,255,255,0.92)',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 26,
              height: 26,
              borderRadius: 7,
              background: isNoir ? '#FFFFFF' : '#18181B',
              color: isNoir ? '#18181B' : '#FFFFFF',
              fontWeight: 800,
              fontSize: 12,
            }}
          >
            iN
          </span>
          <strong style={{ fontSize: 14, letterSpacing: '-0.02em' }}>
            iNVTRY 사옥 아키텍처 비교 — ① 코드 타일맵 vs ② Three.js 3D
          </strong>
        </div>

        {/* Mode Switcher */}
        <div style={{ display: 'flex', gap: 6 }}>
          {(
            [
              ['split', '나란히 비교'],
              ['tilemap', '① 코드 타일맵'],
              ['threejs', '② Three.js 3D'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              data-testid={`mode-${k}`}
              onClick={() => setMode(k)}
              style={{
                padding: '6px 12px',
                borderRadius: 999,
                border: '1px solid rgba(113,113,122,0.35)',
                background: mode === k ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                color: mode === k ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Camera Presets + Day/Night */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              data-testid={`preset-${p.key}`}
              onClick={() => handlePreset(p.key)}
              style={{
                padding: '5px 10px',
                borderRadius: 999,
                border: '1px solid rgba(113,113,122,0.3)',
                background: activePreset === p.key ? '#D6B889' : 'transparent',
                color: activePreset === p.key ? '#18181B' : 'inherit',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            data-testid="toggle-noir"
            onClick={() => setIsNoir((prev) => !prev)}
            style={{
              padding: '5px 11px',
              borderRadius: 999,
              border: '1px solid rgba(113,113,122,0.4)',
              background: isNoir ? '#27272A' : '#E4E4E7',
              color: 'inherit',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {isNoir ? 'OLED 느와르 (야간)' : '데이라이트 화이트 (주간)'}
          </button>
        </div>
      </header>

      {/* Main Comparison Stage */}
      <main
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: mode === 'split' ? '1fr 1fr' : '1fr',
          gap: 2,
          minHeight: 0,
        }}
      >
        {mode !== 'threejs' && (
          <section style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
            <div
              style={{
                position: 'absolute',
                top: 12,
                left: 12,
                zIndex: 10,
                padding: '6px 12px',
                borderRadius: 999,
                background: 'rgba(15, 17, 21, 0.85)',
                color: '#F4F4F5',
                fontSize: 12,
                fontWeight: 700,
                border: '1px solid rgba(214, 184, 137, 0.45)',
              }}
            >
              ① NB3 코드 기반 타일맵 (24×18 격자 좌표계 · 벽/문/가구 단일 좌표)
            </div>
            <canvas ref={tileCanvasRef} style={{ width: '100%', height: '100%', display: 'block', cursor: 'grab' }} />
          </section>
        )}

        {mode !== 'tilemap' && (
          <section style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
            <div
              style={{
                position: 'absolute',
                top: 12,
                left: 12,
                zIndex: 10,
                padding: '6px 12px',
                borderRadius: 999,
                background: 'rgba(15, 17, 21, 0.85)',
                color: '#F4F4F5',
                fontSize: 12,
                fontWeight: 700,
                border: '1px solid rgba(74, 222, 128, 0.45)',
              }}
            >
              ② Three.js 3D 씬 (실제 3D 미터 좌표계 · 물리적 문 컷아웃 · Shift+드래그 회전)
            </div>
            <div ref={threeHostRef} style={{ width: '100%', height: '100%', cursor: 'grab' }} />
          </section>
        )}
      </main>
    </div>
  );
};
