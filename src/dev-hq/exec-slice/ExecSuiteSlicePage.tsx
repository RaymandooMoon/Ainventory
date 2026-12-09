import React, { useEffect, useRef, useState } from 'react';
import {
  mountExecSuiteSlice,
  type ExecLiveActorState,
  type ExecSuiteController,
  type SliceAppEventKind,
  type SliceCameraPreset,
} from './execSuiteRenderer.ts';

const PRESETS: readonly { key: SliceCameraPreset; label: string }[] = [
  { key: 'ALL', label: '전체' },
  { key: 'CEO', label: 'Anchor (CEO)' },
  { key: 'ARO', label: 'Mirror (ARO)' },
  { key: 'CTO', label: 'Forge (CTO)' },
  { key: 'DOOR', label: '자동문' },
  { key: 'ESPRESSO', label: '에스프레소 바' },
];

const APP_EVENTS: readonly { kind: SliceAppEventKind; label: string; desc: string }[] = [
  { kind: 'audit-errand', label: '자동문 외근', desc: 'Mirror가 자동문을 열고 복도로 이동' },
  { kind: 'github-pr', label: 'GitHub PR 브리핑', desc: 'Forge가 Anchor 책상으로 이동 보고' },
  { kind: 'espresso-break', label: '에스프레소 브레이크', desc: '임원이 탕비실 머신에서 커피 추출' },
  { kind: 'exec-huddle', label: '임원 3인 허들', desc: '3인 중앙 집결 스탠드업 회의' },
];

export const ExecSuiteSlicePage: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctrlRef = useRef<ExecSuiteController | null>(null);

  const [theme, setTheme] = useState<'noir' | 'day'>('noir');
  const [preset, setPreset] = useState<SliceCameraPreset>('ALL');
  const [showWalkmask, setShowWalkmask] = useState<boolean>(false);
  const [doorOpen, setDoorOpen] = useState<boolean>(false);
  const [selected, setSelected] = useState<ExecLiveActorState | null>(null);
  const [actors, setActors] = useState<ExecLiveActorState[]>([]);
  const [liveConnected, setLiveConnected] = useState<boolean>(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctrl = mountExecSuiteSlice(canvas, {
      initialTheme: theme,
      onSelectActor: (a) => setSelected(a),
      onStateChange: (list, open) => {
        setActors(list);
        setDoorOpen(open);
      },
    });
    ctrlRef.current = ctrl;
    setActors(ctrl.getActorsSnapshot());
    return () => {
      ctrl.destroy();
      ctrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    ctrlRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    ctrlRef.current?.setShowWalkmask(showWalkmask);
  }, [showWalkmask]);

  // Real-App Live Telemetry Poll (connects to actual /api/dev-hq/state when online)
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch('/api/dev-hq/state', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          liveActivity?: { actorId?: string; titleKo?: string; summaryKo?: string }[];
        };
        if (!active) return;
        setLiveConnected(true);
        const mapped = (data.liveActivity ?? [])
          .filter((item) => item.actorId && (item.titleKo || item.summaryKo))
          .map((item) => ({
            actorId: String(item.actorId),
            textKo: String(item.titleKo || item.summaryKo),
          }));
        if (mapped.length > 0) {
          ctrlRef.current?.syncExternalTelemetry(mapped);
        }
      } catch {
        // Offline / preview safe fallback
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const isNoir = theme === 'noir';

  const handlePreset = (next: SliceCameraPreset) => {
    setPreset(next);
    ctrlRef.current?.focusPreset(next);
  };

  return (
    <div
      style={{
        width: '100vw',
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        background: isNoir ? '#0E0F12' : '#F1F2ED',
        color: isNoir ? '#F4F4F5' : '#18181B',
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* Minimal Apple HIG Monochrome Top Bar */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '10px 14px',
          borderBottom: isNoir ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(24,24,27,0.08)',
          background: isNoir ? 'rgba(10, 11, 13, 0.88)' : 'rgba(250, 249, 246, 0.92)',
          backdropFilter: 'blur(12px)',
          flexWrap: 'wrap',
          zIndex: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <span
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              background: isNoir ? '#FFFFFF' : '#18181B',
              color: isNoir ? '#18181B' : '#FFFFFF',
              fontWeight: 800,
              fontSize: 11,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            iN
          </span>
          <strong style={{ fontSize: 13.5, letterSpacing: '-0.02em' }}>임원실 2D 프리렌더 검증</strong>
          <span
            style={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: isNoir ? 'rgba(255,255,255,0.07)' : 'rgba(24,24,27,0.06)',
              color: doorOpen ? '#4ADE80' : isNoir ? '#A1A1AA' : '#52525B',
              fontWeight: 600,
            }}
          >
            {doorOpen ? '● 자동문 열림' : liveConnected ? '● LIVE 연동' : '● 3인 상주'}
          </span>
        </div>

        {/* Camera Focus Pills */}
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              data-testid={`slice-preset-${p.key}`}
              onClick={() => handlePreset(p.key)}
              style={{
                padding: '5px 10px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: preset === p.key ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                color: preset === p.key ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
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
            data-testid="slice-toggle-theme"
            onClick={() => setTheme((prev) => (prev === 'noir' ? 'day' : 'noir'))}
            style={{
              padding: '5px 10px',
              borderRadius: 999,
              border: '1px solid rgba(214, 184, 137, 0.55)',
              background: isNoir ? 'rgba(214, 184, 137, 0.14)' : 'rgba(24, 24, 27, 0.08)',
              color: 'inherit',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {isNoir ? '주간 화이트' : 'OLED 느와르'}
          </button>

          <button
            type="button"
            data-testid="slice-toggle-walkmask"
            onClick={() => setShowWalkmask((v) => !v)}
            style={{
              padding: '5px 10px',
              borderRadius: 999,
              border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
              background: showWalkmask ? '#4ADE80' : 'transparent',
              color: showWalkmask ? '#0A0B0D' : 'inherit',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            동선 마스크
          </button>
        </div>
      </header>

      {/* Main Responsive Stage Canvas */}
      <main style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%' }}>
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%', display: 'block', cursor: 'grab', touchAction: 'none' }}
        />

        {/* Selected Executive Compact Popover */}
        {selected && (
          <aside
            style={{
              position: 'absolute',
              top: 14,
              left: 14,
              width: 248,
              padding: 12,
              borderRadius: 14,
              background: isNoir ? 'rgba(18, 20, 25, 0.92)' : 'rgba(255, 255, 255, 0.94)',
              border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.12)',
              backdropFilter: 'blur(12px)',
              boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
              zIndex: 15,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <img
                src={selected.portraitSrc}
                alt={selected.name}
                style={{ width: 42, height: 42, borderRadius: 10, objectFit: 'cover' }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  {selected.name} ({selected.nickname})
                </div>
                <div style={{ fontSize: 11, opacity: 0.72 }}>{selected.roleKo}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  opacity: 0.6,
                  cursor: 'pointer',
                  fontSize: 14,
                }}
              >
                ✕
              </button>
            </div>
            <div
              style={{
                marginTop: 10,
                padding: '7px 9px',
                borderRadius: 8,
                fontSize: 11.5,
                lineHeight: 1.4,
                background: isNoir ? 'rgba(255,255,255,0.06)' : 'rgba(24,24,27,0.05)',
              }}
            >
              {actors.find((a) => a.id === selected.id)?.statusKo ?? selected.statusKo}
            </div>
          </aside>
        )}
      </main>

      {/* Bottom Real-App Event Integration Dock */}
      <footer
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          padding: '10px 14px',
          borderTop: isNoir ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(24,24,27,0.08)',
          background: isNoir ? 'rgba(10, 11, 13, 0.92)' : 'rgba(250, 249, 246, 0.95)',
          flexWrap: 'wrap',
          zIndex: 20,
        }}
      >
        <span style={{ fontSize: 11.5, fontWeight: 700, opacity: 0.7, marginRight: 4 }}>앱 이벤트 연동 테스트:</span>
        {APP_EVENTS.map((ev) => (
          <button
            key={ev.kind}
            type="button"
            data-testid={`slice-event-${ev.kind}`}
            title={ev.desc}
            onClick={() => ctrlRef.current?.triggerAppEvent(ev.kind)}
            style={{
              padding: '6px 12px',
              borderRadius: 999,
              border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.16)',
              background: isNoir ? 'rgba(255,255,255,0.07)' : '#FFFFFF',
              color: 'inherit',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {ev.label}
          </button>
        ))}
      </footer>
    </div>
  );
};
