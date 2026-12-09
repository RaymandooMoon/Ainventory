import React, { useEffect, useRef, useState } from 'react';
import { fetchDirectOpenMeteoWeather } from '../../utils/liveWeatherClient.ts';
import type { SliceWeatherKind } from './execAutonomousLife.ts';
import {
  mountExecSuiteSlice,
  type ExecLiveActorState,
  type ExecSuiteController,
  type ExecSuiteSnapshot,
  type LightsMode,
  type SliceAppEventKind,
  type SliceCameraPreset,
} from './execSuiteRenderer.ts';

const PRESETS: readonly { key: SliceCameraPreset; label: string }[] = [
  { key: 'ALL', label: '전체' },
  { key: 'CEO', label: 'Anchor' },
  { key: 'ARO', label: 'Mirror' },
  { key: 'CTO', label: 'Forge' },
  { key: 'WINDOW', label: '창문·커튼' },
  { key: 'DOOR', label: '자동문' },
  { key: 'ESPRESSO', label: '커피바' },
];

const WEATHER_OPTIONS: readonly { key: SliceWeatherKind; label: string }[] = [
  { key: 'clear', label: '맑음' },
  { key: 'rain', label: '비' },
  { key: 'snow', label: '눈' },
  { key: 'yellow_dust', label: '황사' },
  { key: 'thunderstorm', label: '뇌우' },
];

const TIME_PRESETS: readonly { hour: number; label: string }[] = [
  { hour: 9.5, label: '아침 09시' },
  { hour: 13.5, label: '낮 13시' },
  { hour: 17.8, label: '노을 18시' },
  { hour: 21.5, label: '야간 22시' },
];

const APP_EVENTS: readonly { kind: SliceAppEventKind; label: string }[] = [
  { kind: 'meeting-laptop', label: '노트북 들고 회의(자동문)' },
  { kind: 'busy-sprint', label: '집중 업무(듀얼모니터)' },
  { kind: 'espresso-break', label: '커피 브레이크' },
  { kind: 'exec-huddle', label: '임원 3인 허들' },
];

function mapOpenMeteoToSliceWeather(code: number, dustGrade?: string): SliceWeatherKind {
  if (dustGrade === 'bad' || dustGrade === 'very_bad') return 'yellow_dust';
  if (code >= 95) return 'thunderstorm';
  if (code >= 71 && code <= 86) return 'snow';
  if (code >= 51 && code <= 67) return 'rain';
  if (code >= 45 && code <= 48) return 'fog';
  return 'clear';
}

export const ExecSuiteSlicePage: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctrlRef = useRef<ExecSuiteController | null>(null);

  const [solarHour, setSolarHour] = useState<number>(21.0);
  const [weather, setWeather] = useState<SliceWeatherKind>('clear');
  const [liveWeatherBadge, setLiveWeatherBadge] = useState<string>('서울 LIVE');
  const [curtainsClosed, setCurtainsClosed] = useState<boolean>(false);
  const [lightsMode, setLightsMode] = useState<LightsMode>('auto');
  const [preset, setPreset] = useState<SliceCameraPreset>('ALL');
  const [showWalkmask, setShowWalkmask] = useState<boolean>(false);
  const [showLogs, setShowLogs] = useState<boolean>(false);
  const [selected, setSelected] = useState<ExecLiveActorState | null>(null);
  const [snapshot, setSnapshot] = useState<ExecSuiteSnapshot | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctrl = mountExecSuiteSlice(canvas, {
      initialHour: solarHour,
      initialWeather: weather,
      onSelectActor: (a) => setSelected(a),
      onSnapshot: (snap) => {
        setSnapshot(snap);
        setCurtainsClosed(snap.curtainsClosed);
      },
    });
    ctrlRef.current = ctrl;
    setSnapshot(ctrl.getSnapshot());
    return () => {
      ctrl.destroy();
      ctrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    ctrlRef.current?.setSolarHour(solarHour);
  }, [solarHour]);

  useEffect(() => {
    ctrlRef.current?.setWeather(weather);
  }, [weather]);

  useEffect(() => {
    ctrlRef.current?.setLightsMode(lightsMode);
  }, [lightsMode]);

  useEffect(() => {
    ctrlRef.current?.setShowWalkmask(showWalkmask);
  }, [showWalkmask]);

  // 1:1 Sync with `/app` Live Weather Client (Open-Meteo Seoul + Air Quality Dust!)
  useEffect(() => {
    let active = true;
    const loadLiveWeather = async () => {
      try {
        const w = await fetchDirectOpenMeteoWeather({
          cityKey: 'seoul',
          cityName: '서울',
          lat: 37.5665,
          lon: 126.978,
          dayTarget: 'today',
        });
        if (!active || !w) return;
        const mapped = mapOpenMeteoToSliceWeather(w.currentWeatherCode ?? w.weatherCode, w.airQuality?.grade);
        const temp = Math.round(w.currentTemp ?? w.tempC);
        setLiveWeatherBadge(`서울 ${temp}° · ${w.condition}`);
        setWeather(mapped);
      } catch {
        // Offline safe fallback
      }
    };
    void loadLiveWeather();
    return () => {
      active = false;
    };
  }, []);

  // Real-App Live Telemetry Poll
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
        // Offline safe fallback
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

  const isNoir = solarHour >= 18.2 || solarHour < 6.2;

  const handlePreset = (next: SliceCameraPreset) => {
    setPreset(next);
    ctrlRef.current?.focusPreset(next);
  };

  const handleToggleCurtains = () => {
    const next = !curtainsClosed;
    setCurtainsClosed(next);
    ctrlRef.current?.setCurtainsClosed(next);
  };

  const handleCycleLights = () => {
    setLightsMode((prev) => (prev === 'auto' ? 'on' : prev === 'on' ? 'off' : 'auto'));
  };

  const hourDisplay = `${String(Math.floor(solarHour)).padStart(2, '0')}:${String(Math.round((solarHour % 1) * 60)).padStart(2, '0')}`;
  const selectedLive = selected ? snapshot?.actors.find((a) => a.id === selected.id) ?? selected : null;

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
      {/* Top Apple HIG Monochrome Control Bar */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '9px 14px',
          borderBottom: isNoir ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(24,24,27,0.08)',
          background: isNoir ? 'rgba(14, 15, 18, 0.90)' : 'rgba(241, 242, 237, 0.92)',
          backdropFilter: 'blur(12px)',
          flexWrap: 'wrap',
          zIndex: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
          <strong style={{ fontSize: 13.5, letterSpacing: '-0.02em' }}>임원실 자율 AI 스튜디오</strong>
          <span
            style={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: isNoir ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.07)',
              color: snapshot?.doorOpen ? '#4ADE80' : isNoir ? '#D4D4D8' : '#3F3F46',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {snapshot?.doorOpen ? '● 자동문 열림' : `${hourDisplay} · ${liveWeatherBadge}`}
          </span>
        </div>

        {/* Camera Focus & Room Controls */}
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              data-testid={`slice-preset-${p.key}`}
              onClick={() => handlePreset(p.key)}
              style={{
                padding: '4.5px 9px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: preset === p.key ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                color: preset === p.key ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {p.label}
            </button>
          ))}

          <button
            type="button"
            data-testid="slice-toggle-curtain"
            onClick={handleToggleCurtains}
            style={{
              padding: '4.5px 9.5px',
              borderRadius: 999,
              border: '1px solid rgba(214, 184, 137, 0.55)',
              background: curtainsClosed ? '#D6B889' : 'transparent',
              color: curtainsClosed ? '#18181B' : 'inherit',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {curtainsClosed ? '커튼 닫힘' : '커튼 열림'}
          </button>

          <button
            type="button"
            data-testid="slice-toggle-lights"
            onClick={handleCycleLights}
            style={{
              padding: '4.5px 9.5px',
              borderRadius: 999,
              border: '1px solid rgba(214, 184, 137, 0.55)',
              background: snapshot?.lightsActive ? 'rgba(214, 184, 137, 0.22)' : 'transparent',
              color: 'inherit',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            조명: {lightsMode === 'auto' ? '자동' : lightsMode === 'on' ? '켜짐' : '꺼짐'}
          </button>

          <button
            type="button"
            data-testid="slice-toggle-logs"
            onClick={() => setShowLogs((v) => !v)}
            style={{
              padding: '4.5px 9.5px',
              borderRadius: 999,
              border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
              background: showLogs ? '#4ADE80' : 'transparent',
              color: showLogs ? '#0E0F12' : 'inherit',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            자율 로그
          </button>

          <button
            type="button"
            data-testid="slice-toggle-walkmask"
            onClick={() => setShowWalkmask((v) => !v)}
            style={{
              padding: '4.5px 9px',
              borderRadius: 999,
              border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
              background: showWalkmask ? '#38BDF8' : 'transparent',
              color: showWalkmask ? '#0E0F12' : 'inherit',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            동선
          </button>
        </div>
      </header>

      {/* Main Responsive Stage Canvas */}
      <main style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%' }}>
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%', display: 'block', cursor: 'grab', touchAction: 'none' }}
        />

        {/* Selected Executive Compact Inspector */}
        {selectedLive && (
          <aside
            style={{
              position: 'absolute',
              top: 14,
              left: 14,
              width: 266,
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
                src={selectedLive.portraitSrc}
                alt={selectedLive.name}
                style={{ width: 42, height: 42, borderRadius: 10, objectFit: 'cover' }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  {selectedLive.name} ({selectedLive.nickname})
                </div>
                <div style={{ fontSize: 11, opacity: 0.72 }}>{selectedLive.roleKo}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                style={{ border: 'none', background: 'transparent', color: 'inherit', opacity: 0.6, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>
            <div style={{ marginTop: 9, fontSize: 11, opacity: 0.85, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>장비: {selectedLive.laptopModelKo}</div>
              <div>
                책상 상태:{' '}
                <strong>
                  {selectedLive.deskState === 'nolaptop'
                    ? '노트북 지참 외출 (빈 매트)'
                    : selectedLive.deskState === 'busy'
                      ? selectedLive.hasCoffeeOnDesk
                        ? '집중 작업 · 커피 머그 배치'
                        : '집중 작업 · 자료 펼침'
                      : '깔끔하게 정돈됨'}
                </strong>
              </div>
            </div>
            <div
              style={{
                marginTop: 8,
                padding: '7px 9px',
                borderRadius: 8,
                fontSize: 11.5,
                lineHeight: 1.4,
                background: isNoir ? 'rgba(255,255,255,0.06)' : 'rgba(24,24,27,0.05)',
              }}
            >
              {selectedLive.statusKo}
            </div>
          </aside>
        )}

        {/* Autonomous Thought & Decision Log Drawer */}
        {showLogs && snapshot && (
          <aside
            style={{
              position: 'absolute',
              top: 14,
              right: 14,
              width: 285,
              maxHeight: '55%',
              overflowY: 'auto',
              padding: 12,
              borderRadius: 14,
              background: isNoir ? 'rgba(18, 20, 25, 0.92)' : 'rgba(255, 255, 255, 0.94)',
              border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.12)',
              backdropFilter: 'blur(12px)',
              boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
              zIndex: 15,
            }}
          >
            <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 8, opacity: 0.85 }}>
              실시간 자율 판단 로그 (Utility AI)
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {snapshot.logs.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    fontSize: 11,
                    lineHeight: 1.4,
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: isNoir ? 'rgba(255,255,255,0.05)' : 'rgba(24,24,27,0.04)',
                  }}
                >
                  <span style={{ opacity: 0.55, marginRight: 6, fontVariantNumeric: 'tabular-nums' }}>{entry.timeLabel}</span>
                  <strong>{entry.actorNickname}</strong> · {entry.reasonKo}
                </div>
              ))}
            </div>
          </aside>
        )}
      </main>

      {/* Bottom Environment (Solar / Weather) + App Event Trigger Dock */}
      <footer
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
          padding: '8px 14px 10px',
          borderTop: isNoir ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(24,24,27,0.08)',
          background: isNoir ? 'rgba(14, 15, 18, 0.94)' : 'rgba(241, 242, 237, 0.95)',
          zIndex: 20,
        }}
      >
        {/* Row 1: Solar Time Slider + Weather Selector */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', justifyContent: 'center' }}>
            {TIME_PRESETS.map((tp) => (
              <button
                key={tp.label}
                type="button"
                data-testid={`slice-time-${Math.round(tp.hour)}`}
                onClick={() => setSolarHour(tp.hour)}
                style={{
                  padding: '3.5px 8.5px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                  background: Math.abs(solarHour - tp.hour) < 1.0 ? '#D6B889' : 'transparent',
                  color: Math.abs(solarHour - tp.hour) < 1.0 ? '#18181B' : 'inherit',
                  fontSize: 11,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                {tp.label}
              </button>
            ))}
            <input
              type="range"
              aria-label="태양 시간 조절"
              min={0}
              max={23.9}
              step={0.25}
              value={solarHour}
              onChange={(e) => setSolarHour(Number(e.target.value))}
              style={{ width: 92, accentColor: '#D6B889', cursor: 'pointer' }}
            />
          </div>

          <span style={{ opacity: 0.25 }}>|</span>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            {WEATHER_OPTIONS.map((wo) => (
              <button
                key={wo.key}
                type="button"
                data-testid={`slice-weather-${wo.key}`}
                onClick={() => setWeather(wo.key)}
                style={{
                  padding: '3.5px 8.5px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                  background: weather === wo.key ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                  color: weather === wo.key ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {wo.label}
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Live App Event Triggers */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
          {APP_EVENTS.map((ev) => (
            <button
              key={ev.kind}
              type="button"
              data-testid={`slice-event-${ev.kind}`}
              onClick={() => ctrlRef.current?.triggerAppEvent(ev.kind)}
              style={{
                padding: '5px 11px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.16)',
                background: isNoir ? 'rgba(255,255,255,0.07)' : '#FFFFFF',
                color: 'inherit',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {ev.label}
            </button>
          ))}
        </div>
      </footer>
    </div>
  );
};
