import React, { useEffect, useRef, useState } from 'react';
import { createDefaultInvtryOfficePack } from '../../office-platform/defaultInvtryPack.ts';
import {
  loadOfficePackFromUrl,
  validateOfficePackManifest,
  type OfficePackManifest,
} from '../../office-platform/officePackSchema.ts';
import { fetchDirectOpenMeteoWeather } from '../../utils/liveWeatherClient.ts';
import type { RoomId } from './boardroomSceneData.ts';
import type { SliceWeatherKind } from './execAutonomousLife.ts';
import {
  DESK_PROP_IDS,
  DESK_PROP_LABELS_KO,
  type DeskPropState,
} from './execSuiteSceneData.ts';
import {
  mountExecSuiteSlice,
  type ExecLiveActorState,
  type ExecSuiteController,
  type ExecSuiteSnapshot,
  type LightsMode,
  type SliceAppEventKind,
  type SliceCameraPreset,
} from './execSuiteRenderer.ts';

interface PendingApprovalItem {
  readonly id: string;
  readonly agentId: string;
  readonly sourceApp: string;
  readonly title: string;
  readonly summary?: string;
  readonly externalUrl?: string | null;
  readonly status: 'pending' | 'approved' | 'rejected';
}

const STUDIO_PREVIEW_STORAGE_KEY = 'spatial_ai_hq_studio_pack_v1';

const EXEC_PRESETS: readonly { key: SliceCameraPreset; label: string }[] = [
  { key: 'ALL', label: '전체' },
  { key: 'CEO', label: 'Anchor' },
  { key: 'ARO', label: 'Mirror' },
  { key: 'CTO', label: 'Forge' },
  { key: 'WINDOW', label: '창문·커튼' },
  { key: 'DOOR', label: '자동문' },
  { key: 'ESPRESSO', label: '커피바' },
];

const BOARDROOM_PRESETS: readonly { key: SliceCameraPreset; label: string }[] = [
  { key: 'ALL', label: '전체' },
  { key: 'TABLE', label: '회의 테이블' },
  { key: 'OLED', label: 'OLED 월' },
  { key: 'WINDOW', label: '창문·커튼' },
  { key: 'DOOR', label: '자동문' },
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

const APP_EVENTS: readonly { kind: SliceAppEventKind; label: string; highlight?: boolean }[] = [
  { kind: 'boardroom-council', label: '전 임원 대회의실 소집', highlight: true },
  { kind: 'meeting-laptop', label: 'Mirror 노트북 회의 이동' },
  { kind: 'busy-sprint', label: '집중 업무(듀얼모니터)' },
  { kind: 'espresso-break', label: '커피 브레이크' },
  { kind: 'exec-huddle', label: '임원실 허들' },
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

  const [pack, setPack] = useState<OfficePackManifest>(() => createDefaultInvtryOfficePack());
  const [activeRoomId, setActiveRoomId] = useState<RoomId>(() => {
    const rm = new URLSearchParams(window.location.search).get('room');
    return rm === 'boardroom' || rm === 'boardroom-suite' ? 'boardroom-suite' : 'exec-suite';
  });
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
  const [bridgeConnected, setBridgeConnected] = useState<boolean>(false);
  const [approvals, setApprovals] = useState<PendingApprovalItem[]>([]);

  // Load White-Label `OfficePackManifest` dynamically (`?pack=studio` or `/office-packs/invtry-exec-pack.json`)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const packParam = params.get('pack');
    if (packParam === 'studio') {
      try {
        const raw = window.localStorage.getItem(STUDIO_PREVIEW_STORAGE_KEY);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (validateOfficePackManifest(parsed).valid) {
            setPack(parsed as OfficePackManifest);
            return;
          }
        }
      } catch {
        // fallback to default JSON pack
      }
    }
    const targetUrl =
      packParam && packParam.startsWith('/') ? packParam : '/office-packs/invtry-exec-pack.json';
    void loadOfficePackFromUrl(targetUrl)
      .then((loaded) => setPack(loaded))
      .catch(() => {
        // Keep built-in reference pack on offline preview
      });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctrl = mountExecSuiteSlice(canvas, {
      initialRoomId: activeRoomId,
      initialHour: solarHour,
      initialWeather: weather,
      onSelectActor: (a) => setSelected(a),
      onSnapshot: (snap) => {
        setSnapshot(snap);
        setActiveRoomId(snap.activeRoomId);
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

  // 1:1 Live Weather Sync driven by tenant's `OfficePackManifest` lat/lon
  useEffect(() => {
    let active = true;
    const loadLiveWeather = async () => {
      try {
        const w = await fetchDirectOpenMeteoWeather({
          cityKey: pack.tenant.cityKey,
          cityName: pack.tenant.cityNameKo,
          lat: pack.tenant.lat,
          lon: pack.tenant.lon,
          dayTarget: 'today',
        });
        if (!active || !w) return;
        const mapped = mapOpenMeteoToSliceWeather(w.currentWeatherCode ?? w.weatherCode, w.airQuality?.grade);
        const temp = Math.round(w.currentTemp ?? w.tempC);
        setLiveWeatherBadge(`${pack.tenant.cityNameKo} ${temp}° · ${w.condition}`);
        setWeather(mapped);
      } catch {
        // Offline safe fallback
      }
    };
    void loadLiveWeather();
    return () => {
      active = false;
    };
  }, [pack.tenant.cityKey, pack.tenant.cityNameKo, pack.tenant.lat, pack.tenant.lon]);

  // Universal External Agent & App Bridge — Real-Time SSE Subscription + State Hydration
  useEffect(() => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    let closed = false;

    void fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/state`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; approvals?: PendingApprovalItem[] } | null) => {
        if (!closed && data?.ok && Array.isArray(data.approvals)) {
          setApprovals(data.approvals.filter((a) => a.status === 'pending'));
        }
      })
      .catch(() => {});

    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/stream`);
      es.addEventListener('connected', () => {
        if (!closed) setBridgeConnected(true);
      });
      es.addEventListener('office_event', (msg) => {
        try {
          const ev = JSON.parse((msg as MessageEvent).data) as {
            agentId: string;
            action: string;
            sourceApp?: string;
            title: string;
            workIntensity?: number;
            curtainsClosed?: boolean;
            lightsMode?: LightsMode;
            deskProps?: Partial<DeskPropState>;
          };
          ctrlRef.current?.handlePlatformBridgeEvent(ev);
        } catch {
          // ignore malformed SSE payload
        }
      });
      es.addEventListener('approval_update', (msg) => {
        try {
          const item = JSON.parse((msg as MessageEvent).data) as PendingApprovalItem;
          setApprovals((prev) => {
            const without = prev.filter((p) => p.id !== item.id);
            return item.status === 'pending' ? [item, ...without].slice(0, 5) : without;
          });
        } catch {
          // ignore
        }
      });
      es.onerror = () => {
        if (!closed) setBridgeConnected(false);
      };
    } catch {
      // EventSource unavailable
    }

    return () => {
      closed = true;
      es?.close();
    };
  }, [pack.tenant.tenantId]);

  const handleTriggerLiveMcpApproval = async () => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const payload = {
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: 'office_request_approval',
        arguments: {
          agentId: 'exec-cto',
          sourceApp: 'github-mcp',
          title: 'PR #128 프로덕션 배포 승인 요청',
          summary: 'E2E 136건 통과 · 번들 크기 -4% 확인됨. 승인 시 자동 머지 실행.',
        },
      },
    };
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('offline');
    } catch {
      // Static preview offline fallback so Chairman can test Approval UI even without backend
      const localItem: PendingApprovalItem = {
        id: `apr_local_${Date.now()}`,
        agentId: 'exec-cto',
        sourceApp: 'github-mcp',
        title: 'PR #128 프로덕션 배포 승인 요청',
        summary: 'E2E 136건 통과 · 번들 크기 -4% 확인됨. 승인 시 자동 머지 실행.',
        status: 'pending',
      };
      setApprovals((prev) => [localItem, ...prev].slice(0, 5));
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: 'exec-cto',
        action: 'APPROVAL_REQUEST',
        sourceApp: 'github-mcp',
        title: localItem.title,
        deskProps: { documents: true },
      });
    }
  };

  const handleApprovalDecision = async (item: PendingApprovalItem, kind: 'approve' | 'reject') => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    setApprovals((prev) => prev.filter((a) => a.id !== item.id));
    try {
      await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, approvalId: item.id, agentId: item.agentId }),
      });
    } catch {
      // local fallback visual feedback
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: item.agentId,
        action: kind === 'approve' ? 'WORKING' : 'COMPLETE',
        sourceApp: 'human-command',
        title: kind === 'approve' ? `승인 확인! "${item.title}" 즉시 실행합니다.` : `"${item.title}" 반려 확인했습니다.`,
        deskProps: { documents: false },
      });
    }
  };

  const isNoir = solarHour >= 18.2 || solarHour < 6.2;
  const activePresets = activeRoomId === 'boardroom-suite' ? BOARDROOM_PRESETS : EXEC_PRESETS;
  const execCount = snapshot?.roomCounts['exec-suite'] ?? 3;
  const boardroomCount = snapshot?.roomCounts['boardroom-suite'] ?? 0;

  const handleSwitchRoom = (roomId: RoomId) => {
    setActiveRoomId(roomId);
    setPreset('ALL');
    ctrlRef.current?.setActiveRoom(roomId);
  };

  const handlePreset = (next: SliceCameraPreset) => {
    setPreset(next);
    ctrlRef.current?.focusPreset(next);
    if (next === 'CEO' || next === 'ARO' || next === 'CTO') {
      const targetId = next === 'CEO' ? 'exec-ceo' : next === 'ARO' ? 'exec-aro' : 'exec-cto';
      const found = snapshot?.actors.find((a) => a.id === targetId);
      if (found) setSelected(found);
    }
  };

  const handleToggleFollow = (actorId: ExecLiveActorState['id']) => {
    const next = snapshot?.followActorId === actorId ? null : actorId;
    ctrlRef.current?.setFollowActor(next);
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              background: isNoir ? '#FFFFFF' : '#18181B',
              color: isNoir ? '#18181B' : '#FFFFFF',
              fontWeight: 800,
              fontSize: 10.5,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {pack.tenant.brandName.slice(0, 2)}
          </span>
          <strong style={{ fontSize: 13.5, letterSpacing: '-0.02em' }}>
            {pack.tenant.brandName} · {pack.tenant.taglineKo}
          </strong>

          {/* Seamless Multi-Room Switcher Segmented Control */}
          <div
            role="tablist"
            aria-label="사옥 공간 전환"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: 2.5,
              borderRadius: 999,
              background: isNoir ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.08)',
              border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.12)',
              gap: 2,
            }}
          >
            {(
              [
                { id: 'exec-suite' as RoomId, label: '임원실', count: execCount },
                { id: 'boardroom-suite' as RoomId, label: '대회의실', count: boardroomCount },
              ] as const
            ).map((rm) => {
              const active = activeRoomId === rm.id;
              return (
                <button
                  key={rm.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`slice-room-${rm.id}`}
                  onClick={() => handleSwitchRoom(rm.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '4px 10px',
                    borderRadius: 999,
                    border: 'none',
                    background: active ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                    color: active ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <span>{rm.label}</span>
                  <span
                    style={{
                      minWidth: 16,
                      height: 16,
                      padding: '0 4px',
                      borderRadius: 999,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 10,
                      fontWeight: 700,
                      background:
                        rm.count > 0
                          ? active
                            ? '#4ADE80'
                            : 'rgba(74, 222, 128, 0.22)'
                          : isNoir
                            ? 'rgba(255,255,255,0.12)'
                            : 'rgba(24,24,27,0.1)',
                      color:
                        rm.count > 0
                          ? active
                            ? '#0E0F12'
                            : isNoir
                              ? '#86EFAC'
                              : '#166534'
                          : active
                            ? isNoir
                              ? '#52525B'
                              : '#D4D4D8'
                            : 'inherit',
                    }}
                  >
                    {rm.count}
                  </span>
                </button>
              );
            })}
          </div>

          <span
            style={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: isNoir ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.07)',
              color:
                snapshot?.doorOpen || snapshot?.boardroomOledActive || bridgeConnected
                  ? '#4ADE80'
                  : isNoir
                    ? '#D4D4D8'
                    : '#3F3F46',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {snapshot?.doorOpen
              ? '● 자동문 열림'
              : activeRoomId === 'boardroom-suite' && snapshot?.boardroomOledActive
                ? '● OLED 회의 활성'
                : `${bridgeConnected ? '● MCP/SSE ' : ''}${hourDisplay} · ${liveWeatherBadge}`}
          </span>
        </div>

        {/* Camera Focus & Room Controls */}
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          {activePresets.map((p) => (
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

          <a
            href="/office-studio/"
            style={{
              padding: '4.5px 9.5px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.2)',
              color: 'inherit',
              textDecoration: 'none',
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            납품 에디터 ↗
          </a>
        </div>
      </header>

      {/* Main Responsive Stage Canvas */}
      <main style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%' }}>
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%', display: 'block', cursor: 'grab', touchAction: 'none' }}
        />

        {/* Real-Time Bi-Directional MCP/Webhook Human Approval Card */}
        {approvals.length > 0 && (
          <aside
            data-testid="slice-approval-card"
            style={{
              position: 'absolute',
              bottom: 16,
              right: 16,
              width: 292,
              padding: 13,
              borderRadius: 14,
              background: isNoir ? 'rgba(18, 20, 25, 0.95)' : 'rgba(255, 255, 255, 0.96)',
              border: '1px solid rgba(214, 184, 137, 0.65)',
              backdropFilter: 'blur(12px)',
              boxShadow: '0 14px 36px rgba(0,0,0,0.34)',
              zIndex: 18,
            }}
          >
            <div style={{ fontSize: 10.5, fontWeight: 700, color: '#D6B889', marginBottom: 4 }}>
              ● 외부 AI 승인 요청 ({approvals[0].sourceApp})
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.35 }}>{approvals[0].title}</div>
            {approvals[0].summary && (
              <div style={{ fontSize: 11.5, opacity: 0.78, marginTop: 5, lineHeight: 1.4 }}>{approvals[0].summary}</div>
            )}
            <div style={{ display: 'flex', gap: 7, marginTop: 11 }}>
              <button
                type="button"
                data-testid="slice-approve-btn"
                onClick={() => void handleApprovalDecision(approvals[0], 'approve')}
                style={{
                  flex: 1,
                  padding: '6.5px 10px',
                  borderRadius: 9,
                  border: 'none',
                  background: '#4ADE80',
                  color: '#0E0F12',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                승인 · 즉시 실행
              </button>
              <button
                type="button"
                data-testid="slice-reject-btn"
                onClick={() => void handleApprovalDecision(approvals[0], 'reject')}
                style={{
                  padding: '6.5px 12px',
                  borderRadius: 9,
                  border: isNoir ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(24,24,27,0.2)',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                반려
              </button>
            </div>
          </aside>
        )}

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
              <div>
                현재 공간:{' '}
                <strong>{selectedLive.roomId === 'boardroom-suite' ? '대회의실 (Grand Boardroom)' : '임원실 (Executive Suite)'}</strong>
              </div>
              <div>장비: {selectedLive.laptopModelKo}</div>
              <div>
                화면 싱크:{' '}
                <strong style={{ color: selectedLive.screenPoweredOn ? '#4ADE80' : '#A1A1AA' }}>
                  {selectedLive.deskState === 'nolaptop'
                    ? '노트북 지참 이동 (모니터 절전 OFF)'
                    : selectedLive.screenPoweredOn
                      ? selectedLive.hasDualMonitor
                        ? '● ON (노트북 + 27" 듀얼모니터 동기화)'
                        : '● ON (1:1 화면 점등)'
                      : '○ 절전 OFF (자리 비움)'}
                </strong>
              </div>
            </div>

            {/* Live Modular Desk Props Control (5 Independent Physical Objects) */}
            <div style={{ marginTop: 9 }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.65, marginBottom: 5 }}>
                책상 위 라이브 소품 (실시간 배치 · 해제)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4.5 }}>
                {DESK_PROP_IDS.map((pid) => {
                  const active = selectedLive.deskProps[pid];
                  return (
                    <button
                      key={pid}
                      type="button"
                      data-testid={`slice-prop-${pid}`}
                      onClick={() => ctrlRef.current?.toggleDeskProp(selectedLive.id, pid)}
                      style={{
                        padding: '4px 8.5px',
                        borderRadius: 999,
                        border: active
                          ? '1px solid #D6B889'
                          : isNoir
                            ? '1px solid rgba(255,255,255,0.14)'
                            : '1px solid rgba(24,24,27,0.16)',
                        background: active ? '#D6B889' : 'transparent',
                        color: active ? '#0E0F12' : 'inherit',
                        fontSize: 10.5,
                        fontWeight: active ? 700 : 600,
                        cursor: 'pointer',
                      }}
                    >
                      {active ? '✓ ' : '+ '}
                      {DESK_PROP_LABELS_KO[pid]}
                    </button>
                  );
                })}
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
            <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
              <button
                type="button"
                data-testid="slice-follow-actor"
                onClick={() => handleToggleFollow(selectedLive.id)}
                style={{
                  flex: 1,
                  padding: '6px 9px',
                  borderRadius: 8,
                  border:
                    snapshot?.followActorId === selectedLive.id
                      ? '1px solid #4ADE80'
                      : '1px solid rgba(214, 184, 137, 0.5)',
                  background:
                    snapshot?.followActorId === selectedLive.id
                      ? '#4ADE80'
                      : 'rgba(214, 184, 137, 0.14)',
                  color: snapshot?.followActorId === selectedLive.id ? '#0E0F12' : 'inherit',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {snapshot?.followActorId === selectedLive.id ? '● 따라가기 활성 (해제)' : '자동문 따라가기'}
              </button>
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
              실시간 자율 판단 & 외부 연동 로그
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

      {/* Bottom Environment (Solar / Weather) + App Event & MCP Bridge Trigger Dock */}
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
                border: ev.highlight
                  ? '1px solid rgba(214, 184, 137, 0.78)'
                  : isNoir
                    ? '1px solid rgba(255,255,255,0.16)'
                    : '1px solid rgba(24,24,27,0.16)',
                background: ev.highlight
                  ? '#D6B889'
                  : isNoir
                    ? 'rgba(255,255,255,0.07)'
                    : '#FFFFFF',
                color: ev.highlight ? '#0E0F12' : 'inherit',
                fontSize: 11.5,
                fontWeight: ev.highlight ? 700 : 600,
                cursor: 'pointer',
              }}
            >
              {ev.label}
            </button>
          ))}
          {boardroomCount > 0 && (
            <button
              type="button"
              data-testid="slice-event-recall-exec-suite"
              onClick={() => ctrlRef.current?.triggerAppEvent('recall-exec-suite')}
              style={{
                padding: '5px 11px',
                borderRadius: 999,
                border: '1px solid rgba(56, 189, 248, 0.55)',
                background: 'rgba(56, 189, 248, 0.14)',
                color: isNoir ? '#7DD3FC' : '#0369A1',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              임원실 전원 복귀
            </button>
          )}
          <button
            type="button"
            data-testid="slice-event-mcp-approval"
            onClick={() => void handleTriggerLiveMcpApproval()}
            style={{
              padding: '5px 11px',
              borderRadius: 999,
              border: '1px solid rgba(74, 222, 128, 0.55)',
              background: 'rgba(74, 222, 128, 0.14)',
              color: isNoir ? '#86EFAC' : '#166534',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            외부 MCP 승인 요청 테스트
          </button>
        </div>
      </footer>
    </div>
  );
};
