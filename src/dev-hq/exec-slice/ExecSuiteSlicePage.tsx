import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  type DeskPropId,
  type ExecId,
} from './execSuiteSceneData.ts';
import {
  mountExecSuiteSlice,
  type ExecLiveActorState,
  type ExecSuiteController,
  type ExecSuiteSnapshot,
  type LightsMode,
  type PlatformBridgeVisualEvent,
  type SliceAppEventKind,
  type SliceCameraPreset,
} from './execSuiteRenderer.ts';
import type { LiveIntegrationStatus } from './officeCanvasOverlays.ts';
import {
  ApprovalCommandInboxDrawer,
  type PendingApprovalItem,
} from './ApprovalCommandInboxDrawer.tsx';
import { OfficeIntegrationsDrawer, type QueuedCommandItem } from './OfficeIntegrationsDrawer.tsx';
import './execSuiteSlice.css';

const QUICK_COMMAND_CHIPS: readonly { id: string; label: string; prompt: string }[] = [
  { id: 'pr', label: '열린 PR 분석', prompt: '현재 열린 GitHub PR과 최근 CI 상태를 요약하고 머지 리스크를 보고해줘.' },
  { id: 'qa', label: '가상 브라우저 QA', prompt: '라이브 페이지 DOM · 보안 헤더 · 모바일 레이아웃 QA 점검 후 보고해줘.' },
  { id: 'infra', label: 'GCP·CF 진단', prompt: 'Cloud Run 메모리·지연 시간과 Cloudflare Edge 응답 속도를 점검해줘.' },
  { id: 'stitch', label: 'Stitch 시안 점검', prompt: '현재 Google Stitch DESIGN.md와 최신 UI 시안 정합성을 확인해줘.' },
];

const STUDIO_PREVIEW_STORAGE_KEY = 'spatial_ai_hq_studio_pack_v1';

const PACK_PRESETS = [
  { key: 'invtry', label: 'iNVTRY HQ', url: '/office-packs/invtry-exec-pack.json' },
  { key: 'acme', label: 'ACME AI (고객사)', url: '/office-packs/acme-ai-studio-pack.json' },
] as const;

const BOARDROOM_PRESETS: readonly { key: SliceCameraPreset; label: string }[] = [
  { key: 'ALL', label: '전체' },
  { key: 'TABLE', label: '회의 테이블' },
  { key: 'OLED', label: 'OLED 관제월' },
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
  { kind: 'meeting-laptop', label: '노트북 지참 회의 이동' },
  { kind: 'busy-sprint', label: '집중 업무(듀얼모니터)' },
  { kind: 'espresso-break', label: '커피 브레이크' },
  { kind: 'exec-huddle', label: '임원실 허들' },
];

function createTenantDefaultIntegrations(
  repo = 'RaymandooMoon/Ainventory',
  siteUrl = 'https://ainvtry.com/'
): Record<string, LiveIntegrationStatus> {
  const host = siteUrl.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'ainvtry.com';
  return {
    github: {
      id: 'github',
      labelKo: 'GitHub PR/CI',
      status: 'idle',
      summary: `${repo} 대기 중`,
      metric: 'PR — · CI —',
      updatedAtIso: null,
      externalUrl: `https://github.com/${repo}`,
    },
    antigravity: {
      id: 'antigravity',
      labelKo: 'Antigravity 세션',
      status: 'idle',
      summary: 'MCP 양방향 브리지 연결 대기',
      metric: '명령 큐 0건',
      updatedAtIso: null,
      externalUrl: null,
    },
    stitch: {
      id: 'stitch',
      labelKo: 'Google Stitch',
      status: 'idle',
      summary: 'UI 시안 · DESIGN.md 연동 대기',
      metric: '스크린 —',
      updatedAtIso: null,
      externalUrl: null,
    },
    'gemini-browser': {
      id: 'gemini-browser',
      labelKo: 'Gemini 가상 브라우저',
      status: 'idle',
      summary: 'Playwright · 라이브 QA 대기',
      metric: 'QC —',
      updatedAtIso: null,
      externalUrl: null,
    },
    cloudflare: {
      id: 'cloudflare',
      labelKo: 'Cloudflare Edge',
      status: 'idle',
      summary: `${host} Edge · Pages 대기`,
      metric: 'TTFB —',
      updatedAtIso: null,
      externalUrl: siteUrl,
    },
    gcp: {
      id: 'gcp',
      labelKo: 'GCP 서버',
      status: 'idle',
      summary: 'Cloud Run 런타임 측정 대기',
      metric: '메모리 측정 대기',
      updatedAtIso: null,
      externalUrl: null,
    },
  };
}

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
  const [activePackKey, setActivePackKey] = useState<string>('invtry');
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
  const [rightDrawer, setRightDrawer] = useState<'none' | 'integrations' | 'inbox' | 'logs'>('none');
  const [inboxInitialTab, setInboxInitialTab] = useState<'approvals' | 'commands'>('approvals');
  const [hudHidden, setHudHidden] = useState<boolean>(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(false);
  const [sandboxMode, setSandboxMode] = useState<boolean>(() => {
    return new URLSearchParams(window.location.search).get('mode') === 'sandbox';
  });
  const [selected, setSelected] = useState<ExecLiveActorState | null>(null);
  const [snapshot, setSnapshot] = useState<ExecSuiteSnapshot | null>(null);
  const [bridgeConnected, setBridgeConnected] = useState<boolean>(false);
  const [allApprovals, setAllApprovals] = useState<PendingApprovalItem[]>([]);
  const [approvalHighlight, setApprovalHighlight] = useState<boolean>(false);
  const [commands, setCommands] = useState<QueuedCommandItem[]>([]);
  const [integrations, setIntegrations] = useState<Record<string, LiveIntegrationStatus>>(() =>
    createTenantDefaultIntegrations()
  );
  const [initialProbeDone, setInitialProbeDone] = useState<boolean>(false);
  const [latestHeadline, setLatestHeadline] = useState<string>('6대 실전 시스템 실시간 관제 대기 중');
  const [probing, setProbing] = useState<boolean>(false);
  const [syncingApprovals, setSyncingApprovals] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [commandInput, setCommandInput] = useState<string>('');
  const [commandSending, setCommandSending] = useState<boolean>(false);
  const [commandFeedback, setCommandFeedback] = useState<string | null>(null);

  const approvals = useMemo(() => allApprovals.filter((a) => a.status === 'pending'), [allApprovals]);

  const toggleRightDrawer = useCallback((next: 'integrations' | 'inbox' | 'logs', tab?: 'approvals' | 'commands') => {
    if (tab) setInboxInitialTab(tab);
    setRightDrawer((prev) => {
      const opening = prev !== next || Boolean(tab && prev === 'inbox');
      const target = prev === next && !tab ? 'none' : next;
      if (opening && typeof window !== 'undefined' && window.innerWidth < 1280) {
        setSelected(null);
      }
      return target;
    });
  }, []);

  const loadPackByKeyOrUrl = useCallback(async (key: string, url: string) => {
    try {
      const loaded = await loadOfficePackFromUrl(url);
      setPack(loaded);
      setActivePackKey(key);
    } catch {
      // Keep current pack on offline preview
    }
  }, []);

  // Load White-Label `OfficePackManifest` dynamically (`?tenant=<id>`, `?pack=studio`, `?pack=acme`, or JSON path)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tenantParam = params.get('tenant')?.trim().toLowerCase();
    const readTokenParam = params.get('token')?.trim() || '';
    if (tenantParam && /^[a-z0-9][a-z0-9_-]{1,47}$/.test(tenantParam)) {
      const headers: Record<string, string> = {};
      if (readTokenParam) headers['x-office-read-token'] = readTokenParam;
      void fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantParam)}/pack`, {
        cache: 'no-store',
        headers,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { ok?: boolean; pack?: unknown } | null) => {
          if (data?.ok && data.pack && validateOfficePackManifest(data.pack).valid) {
            setPack(data.pack as OfficePackManifest);
            setActivePackKey('tenant');
          } else if (tenantParam.includes('acme')) {
            void loadPackByKeyOrUrl('acme', '/office-packs/acme-ai-studio-pack.json');
          }
        })
        .catch(() => {
          if (tenantParam.includes('acme')) {
            void loadPackByKeyOrUrl('acme', '/office-packs/acme-ai-studio-pack.json');
          }
        });
      return;
    }

    const packParam = params.get('pack');
    if (packParam === 'studio') {
      try {
        const raw = window.localStorage.getItem(STUDIO_PREVIEW_STORAGE_KEY);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (validateOfficePackManifest(parsed).valid) {
            setPack(parsed as OfficePackManifest);
            setActivePackKey('studio');
            return;
          }
        }
      } catch {
        // fallback to default JSON pack
      }
    }
    if (packParam === 'acme') {
      void loadPackByKeyOrUrl('acme', '/office-packs/acme-ai-studio-pack.json');
      return;
    }
    const targetUrl =
      packParam && packParam.startsWith('/') ? packParam : '/office-packs/invtry-exec-pack.json';
    const key = targetUrl.includes('acme') ? 'acme' : 'invtry';
    void loadPackByKeyOrUrl(key, targetUrl);
  }, [loadPackByKeyOrUrl]);

  // Dynamic <title> synchronization with active brandName + pending approval badge `(N)`!
  useEffect(() => {
    const baseTitle = `${pack.tenant.brandName} · ${pack.tenant.taglineKo}`;
    document.title = approvals.length > 0 ? `(${approvals.length}) ${baseTitle}` : baseTitle;
  }, [pack.tenant.brandName, pack.tenant.taglineKo, approvals.length]);

  // Keyboard shortcut `H` toggles clean HUD Hide / Wallpaper Mode (ignored while typing in form inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'h' || e.key === 'H')) {
        setHudHidden((prev) => {
          const next = !prev;
          if (next) {
            setRightDrawer('none');
            setSelected(null);
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const notifyIfEnabled = useCallback(
    (title: string, body: string) => {
      if (!notificationsEnabled || typeof window === 'undefined' || !('Notification' in window)) return;
      if (Notification.permission === 'granted') {
        try {
          new Notification(title, { body });
        } catch {
          // ignore notification failure
        }
      }
    },
    [notificationsEnabled]
  );

  const handleToggleNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      return;
    }
    if (Notification.permission === 'granted') {
      setNotificationsEnabled(true);
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') setNotificationsEnabled(true);
    } catch {
      // ignore permission denial
    }
  };

  // Mount 2D Pre-Rendered Engine once and bind live pack & spatial prop click handler
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctrl = mountExecSuiteSlice(canvas, {
      initialRoomId: activeRoomId,
      initialHour: solarHour,
      initialWeather: weather,
      officePack: pack,
      onSelectActor: (a) => {
        setSelected(a);
        if (a && typeof window !== 'undefined' && window.innerWidth < 960) {
          setRightDrawer('none');
        }
      },
      onClickDeskProp: (_actorId: ExecId, prop: DeskPropId) => {
        if (prop === 'documents') {
          setApprovalHighlight(true);
          setRightDrawer('inbox');
          setInboxInitialTab('approvals');
          window.setTimeout(() => setApprovalHighlight(false), 2000);
        }
      },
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

  // Bind any dynamically loaded or switched `OfficePackManifest` 100% into the live canvas engine!
  useEffect(() => {
    ctrlRef.current?.applyOfficePack(pack);
  }, [pack]);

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

  // Sync live 6-system telemetry directly into the Boardroom's ultra-wide OLED War-Room Wall!
  useEffect(() => {
    ctrlRef.current?.setOledTelemetry({
      brandName: pack.tenant.brandName,
      accentHex: pack.tenant.accentHex || '#D6B889',
      pendingApprovals: approvals.length,
      pendingCommands: commands.filter((c) => c.status === 'pending').length,
      latestHeadline,
      integrations,
    });
  }, [pack.tenant.brandName, pack.tenant.accentHex, approvals.length, commands, latestHeadline, integrations]);

  // 1:1 Live Weather Sync driven by tenant's `OfficePackManifest` lat/lon
  useEffect(() => {
    let active = true;
    setLiveWeatherBadge(`${pack.tenant.cityNameKo} LIVE`);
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

  // Live 6/6 Infrastructure Probe (Strictly Tenant-Isolated Repo & Probe URL)
  const handleRunLiveProbe = useCallback(async () => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const readTok =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('token')?.trim() || '' : '';
    setProbing(true);
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/telemetry/live-probe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(readTok ? { 'x-office-read-token': readTok } : {}),
        },
        body: JSON.stringify({
          githubRepo: pack.tenant.githubRepo || undefined,
          probeUrl: pack.tenant.probeUrl || undefined,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          integrations?: Record<string, LiveIntegrationStatus>;
        };
        if (data.ok && data.integrations) {
          setIntegrations(data.integrations);
          setLatestHeadline(`${pack.tenant.brandName} · 6대 커넥터 라이브 프로브 동기화 완료`);
        }
      }
    } catch {
      // ignore offline probe error
    } finally {
      setProbing(false);
      setInitialProbeDone(true);
    }
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.githubRepo, pack.tenant.probeUrl]);

  // Universal External Agent & App Bridge — Real-Time SSE Subscription + Tenant-Isolated State Hydration
  useEffect(() => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const readTok =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('token')?.trim() || '' : '';
    let closed = false;

    // Reset tenant-scoped telemetry immediately on tenant switch so external tenants never inherit iNVTRY metrics
    setInitialProbeDone(false);
    setAllApprovals([]);
    setCommands([]);
    setIntegrations(
      createTenantDefaultIntegrations(
        pack.tenant.githubRepo || (tenantId === 'invtry-hq' ? 'RaymandooMoon/Ainventory' : `${tenantId}/workspace`),
        pack.tenant.probeUrl || (tenantId === 'invtry-hq' ? 'https://ainvtry.com/' : `https://${tenantId}.example/`)
      )
    );

    void fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/state`, {
      cache: 'no-store',
      headers: readTok ? { 'x-office-read-token': readTok } : undefined,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            ok?: boolean;
            approvals?: PendingApprovalItem[];
            commands?: QueuedCommandItem[];
            integrations?: Record<string, LiveIntegrationStatus>;
            events?: PlatformBridgeVisualEvent[];
          } | null
        ) => {
          if (closed || !data?.ok) return;
          if (Array.isArray(data.approvals)) {
            setAllApprovals(data.approvals);
          }
          if (Array.isArray(data.commands)) {
            setCommands(data.commands);
          }
          if (data.integrations) {
            setIntegrations((prev) => ({ ...prev, ...data.integrations }));
          }
          if (Array.isArray(data.events) && data.events.length > 0) {
            setLatestHeadline(`[${data.events[0].sourceApp || 'live'}] ${data.events[0].title}`);
            ctrlRef.current?.hydrateExternalEvents(data.events);
          }
        }
      )
      .catch(() => {});

    // Run 1 non-blocking initial live 6/6 infrastructure probe on mount / tenant switch
    void handleRunLiveProbe();

    let es: EventSource | null = null;
    try {
      const streamQs = readTok ? `?token=${encodeURIComponent(readTok)}` : '';
      es = new EventSource(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/stream${streamQs}`);
      es.addEventListener('connected', (msg) => {
        if (closed) return;
        setBridgeConnected(true);
        try {
          const payload = JSON.parse((msg as MessageEvent).data) as {
            integrations?: Record<string, LiveIntegrationStatus>;
          };
          if (payload.integrations) {
            setIntegrations((prev) => ({ ...prev, ...payload.integrations }));
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('office_event', (msg) => {
        try {
          const ev = JSON.parse((msg as MessageEvent).data) as PlatformBridgeVisualEvent;
          setLatestHeadline(`[${ev.sourceApp || 'live'}] ${ev.title}`);
          ctrlRef.current?.handlePlatformBridgeEvent(ev);
          if (ev.action === 'ALERT' || ev.action === 'APPROVAL_REQUEST') {
            notifyIfEnabled(`${pack.tenant.brandName} · ${ev.sourceApp || 'LIVE'}`, ev.title);
            if (ev.sourceApp === 'github' || ev.sourceApp === 'gcp' || ev.sourceApp === 'cloudflare') {
              ctrlRef.current?.triggerRelayBriefing(ev.title, ev.sourceApp);
            }
          }
        } catch {
          // ignore malformed SSE payload
        }
      });
      es.addEventListener('approval_update', (msg) => {
        try {
          const item = JSON.parse((msg as MessageEvent).data) as PendingApprovalItem;
          setAllApprovals((prev) => [item, ...prev.filter((p) => p.id !== item.id)].slice(0, 25));
          if (item.status === 'pending') {
            notifyIfEnabled(`${pack.tenant.brandName} · 결재 요청`, item.title);
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('command_update', (msg) => {
        try {
          const cmd = JSON.parse((msg as MessageEvent).data) as QueuedCommandItem;
          setCommands((prev) => [cmd, ...prev.filter((c) => c.id !== cmd.id)].slice(0, 20));
        } catch {
          // ignore
        }
      });
      es.addEventListener('integration_update', (msg) => {
        try {
          const item = JSON.parse((msg as MessageEvent).data) as LiveIntegrationStatus;
          if (item?.id) {
            setIntegrations((prev) => ({ ...prev, [item.id]: item }));
          }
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
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.githubRepo, pack.tenant.probeUrl, handleRunLiveProbe, notifyIfEnabled]);

  const sendDirectiveText = async (rawNote: string) => {
    const note = rawNote.trim();
    if (!note || !selectedLive || commandSending) return;
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    setCommandSending(true);
    setCommandFeedback(null);
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'message',
          agentId: selectedLive.id,
          note,
        }),
      });
      if (!res.ok) throw new Error('offline');
      const data = (await res.json()) as { command?: QueuedCommandItem };
      if (data.command) {
        setCommands((prev) => [data.command!, ...prev.filter((c) => c.id !== data.command!.id)].slice(0, 20));
      }
      setCommandInput('');
      setCommandFeedback('Pull 큐 적재 + Gemini 1차 브리핑 생성 중...');
    } catch {
      // Offline preview visual fallback
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: selectedLive.id,
        action: 'WORKING',
        sourceApp: 'human-command',
        title: note,
        deskProps: { notebook: true },
      });
      setCommandInput('');
      setCommandFeedback('로컬 프리뷰 지시 반영됨');
    } finally {
      setCommandSending(false);
      window.setTimeout(() => setCommandFeedback(null), 3200);
    }
  };

  const handleSendDirectCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendDirectiveText(commandInput);
  };

  const handleSyncLiveApprovals = async () => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    setSyncingApprovals(true);
    setSyncNotice(null);
    try {
      const res = await fetch(
        `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/sync-live-approvals`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ githubRepo: pack.tenant.githubRepo || undefined }),
        }
      );
      if (!res.ok) {
        setSyncNotice(res.status === 401 || res.status === 503 ? '운영자 세션 또는 API 키 인증이 필요합니다.' : '실데이터 동기화 요청에 실패했습니다.');
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        addedCount?: number;
        totalScanned?: number;
        approvals?: PendingApprovalItem[];
      };
      if (Array.isArray(data.approvals)) {
        setAllApprovals(data.approvals);
      }
      setSyncNotice(
        data.addedCount && data.addedCount > 0
          ? `신규 결재 ${data.addedCount}건 동기화 완료 (총 스캔 ${data.totalScanned ?? data.addedCount}건)`
          : `최신 상태입니다 (열린 PR · CBT ${data.totalScanned ?? 0}건 스캔됨)`
      );
    } catch {
      setSyncNotice('네트워크 연결을 확인해 주세요.');
    } finally {
      setSyncingApprovals(false);
      window.setTimeout(() => setSyncNotice(null), 4000);
    }
  };

  const handleExecuteApproval = async (item: PendingApprovalItem, note?: string) => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    try {
      const res = await fetch(
        `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/approvals/${encodeURIComponent(item.id)}/execute`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            confirm: true,
            actionType: item.actionType || 'standard',
            note,
            payload: item.meta || {},
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        manualUrl?: string | null;
        approval?: PendingApprovalItem;
        execution?: { summary?: string; error?: string; manualUrl?: string | null };
      };
      if (data.approval) {
        setAllApprovals((prev) => [data.approval!, ...prev.filter((a) => a.id !== data.approval!.id)].slice(0, 25));
      }
      if (res.ok && data.ok) {
        ctrlRef.current?.playSoundCue('approved');
        return { ok: true, summary: data.execution?.summary || '2단계 실행 완료' };
      }
      ctrlRef.current?.playSoundCue('alert');
      return {
        ok: false,
        error: data.error || data.execution?.error || `실행 실패 (HTTP ${res.status})`,
        manualUrl: data.manualUrl || data.execution?.manualUrl || item.externalUrl || null,
      };
    } catch {
      return { ok: false, error: '실행 API 연결에 실패했습니다.', manualUrl: item.externalUrl || null };
    }
  };

  const handleTriggerAdapterSample = async (source: 'github' | 'stitch' | 'gemini-browser' | 'cloudflare' | 'gcp') => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const endpoint =
      source === 'github'
        ? `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/adapters/github`
        : source === 'cloudflare'
          ? `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/adapters/cloudflare`
          : source === 'gcp'
            ? `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/adapters/gcp`
            : `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/adapters/agent-tool`;

    const payload =
      source === 'github'
        ? {
            event: 'pull_request',
            action: 'opened',
            repository: { full_name: pack.tenant.githubRepo || 'RaymandooMoon/Ainventory' },
            pull_request: {
              number: 142,
              title: 'Spatial AI HQ 실전 브리지 · OLED 워룸 연동',
              html_url: `https://github.com/${pack.tenant.githubRepo || 'RaymandooMoon/Ainventory'}/pulls`,
              user: { login: 'RaymandooMoon' },
            },
          }
        : source === 'cloudflare'
          ? {
              alert_type: 'pages_deployment',
              severity: 'info',
              text: 'ainvtry.com Pages 프로덕션 배포 완료 (Edge 38ms)',
              url: pack.tenant.probeUrl || 'https://ainvtry.com/dev-slice/',
            }
          : source === 'gcp'
            ? {
                incident: {
                  state: 'closed',
                  policy_name: 'Cloud Run Latency SLO',
                  summary: 'ainventory-api 응답 지연 정상화 (p95 84ms)',
                  url: 'https://console.cloud.google.com/run',
                },
              }
            : source === 'stitch'
              ? {
                  source: 'stitch',
                  phase: 'START',
                  agentId: 'exec-ceo',
                  screenName: 'WarRoom-HUD-v2',
                  title: 'Google Stitch 시안 B 디자인 토큰 동기화 중',
                  externalUrl: 'https://stitch.withgoogle.com/',
                }
              : {
                  source: 'gemini-browser',
                  phase: 'COMPLETE',
                  agentId: 'exec-aro',
                  title: 'Gemini 가상 브라우저 모바일 390px Visual QC PASS',
                  externalUrl: pack.tenant.probeUrl || 'https://ainvtry.com/dev-slice/',
                };

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('offline');
    } catch {
      // Static preview fallback
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: source === 'gemini-browser' ? 'exec-aro' : source === 'stitch' ? 'exec-ceo' : 'exec-cto',
        action: source === 'github' ? 'APPROVAL_REQUEST' : 'WORKING',
        sourceApp: source,
        title: `${source} 실전 신호 수신 (로컬 프리뷰)`,
        deskProps: source === 'github' ? { documents: true, tablet: true } : { tablet: true },
      });
    }
  };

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
          sourceApp: 'github',
          title: 'PR #128 프로덕션 배포 승인 요청',
          summary: 'E2E 136건 통과 · 번들 크기 -4% 확인됨. 승인 시 자동 머지 실행.',
          externalUrl: `https://github.com/${pack.tenant.githubRepo || 'RaymandooMoon/Ainventory'}/pulls`,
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
      const localItem: PendingApprovalItem = {
        id: `apr_local_${Date.now()}`,
        agentId: 'exec-cto',
        sourceApp: 'github',
        actionType: 'standard',
        title: 'PR #128 프로덕션 배포 승인 요청',
        summary: 'E2E 136건 통과 · 번들 크기 -4% 확인됨. 승인 시 자동 머지 실행.',
        externalUrl: 'https://github.com/RaymandooMoon/Ainventory/pulls',
        status: 'pending',
      };
      setAllApprovals((prev) => [localItem, ...prev].slice(0, 25));
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: 'exec-cto',
        action: 'APPROVAL_REQUEST',
        sourceApp: 'github',
        title: localItem.title,
        externalUrl: localItem.externalUrl,
        deskProps: { documents: true },
      });
    }
  };

  const handleApprovalDecision = async (item: PendingApprovalItem, kind: 'approve' | 'reject') => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    setAllApprovals((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, status: kind === 'approve' ? 'approved' : 'rejected' } : a))
    );
    ctrlRef.current?.playSoundCue(kind === 'approve' ? 'approved' : 'rejected');
    try {
      await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, approvalId: item.id, agentId: item.agentId }),
      });
    } catch {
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
  const execPresets = useMemo<readonly { key: SliceCameraPreset; label: string }[]>(() => {
    const ceoNick = pack.agents.find((a) => a.id === 'exec-ceo')?.nickname || 'Anchor';
    const aroNick = pack.agents.find((a) => a.id === 'exec-aro')?.nickname || 'Mirror';
    const ctoNick = pack.agents.find((a) => a.id === 'exec-cto')?.nickname || 'Forge';
    return [
      { key: 'ALL', label: '전체' },
      { key: 'CEO', label: ceoNick },
      { key: 'ARO', label: aroNick },
      { key: 'CTO', label: ctoNick },
      { key: 'WINDOW', label: '창문·커튼' },
      { key: 'DOOR', label: '자동문' },
      { key: 'ESPRESSO', label: '커피바' },
    ];
  }, [pack.agents]);

  const activePresets = activeRoomId === 'boardroom-suite' ? BOARDROOM_PRESETS : execPresets;
  const execCount = snapshot?.roomCounts['exec-suite'] ?? 3;
  const boardroomCount = snapshot?.roomCounts['boardroom-suite'] ?? 0;

  const handleSwitchRoom = (roomId: RoomId) => {
    setActiveRoomId(roomId);
    setPreset('ALL');
    ctrlRef.current?.setActiveRoom(roomId);
    // Clear stale inspector if selected executive is in the other room!
    if (selected && snapshot) {
      const live = snapshot.actors.find((a) => a.id === selected.id);
      if (live && live.roomId !== roomId) {
        setSelected(null);
      }
    }
  };

  const handlePreset = (next: SliceCameraPreset) => {
    setPreset(next);
    ctrlRef.current?.focusPreset(next);
    if (next === 'CEO' || next === 'ARO' || next === 'CTO') {
      const targetId = next === 'CEO' ? 'exec-ceo' : next === 'ARO' ? 'exec-aro' : 'exec-cto';
      const found = snapshot?.actors.find((a) => a.id === targetId);
      if (found) {
        setSelected(found);
        if (typeof window !== 'undefined' && window.innerWidth < 960) {
          setRightDrawer('none');
        }
      }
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

  const handleSwitchWhiteLabelPack = () => {
    const nextTarget = activePackKey === 'acme' ? PACK_PRESETS[0] : PACK_PRESETS[1];
    void loadPackByKeyOrUrl(nextTarget.key, nextTarget.url);
  };

  const hourDisplay = `${String(Math.floor(solarHour)).padStart(2, '0')}:${String(Math.round((solarHour % 1) * 60)).padStart(2, '0')}`;
  const selectedLive = selected ? snapshot?.actors.find((a) => a.id === selected.id) ?? selected : null;
  const healthyIntegrations = Object.values(integrations).filter(
    (i) => i.status === 'ok' || i.status === 'active'
  ).length;
  const pendingCommandCount = commands.filter((c) => c.status === 'pending').length;

  const zoomPct = Math.round((snapshot?.zoom ?? 1) * 100);

  return (
    <div
      className="exec-slice-root"
      style={{
        background: isNoir ? '#0E0F12' : '#F1F2ED',
        color: isNoir ? '#F4F4F5' : '#18181B',
      }}
    >
      {/* Top Apple HIG Monochrome Control Bar (hidden cleanly in HUD Wallpaper mode!) */}
      {!hudHidden && (
        <header
          data-testid="slice-top-header"
          className="exec-slice-header"
          style={{
            borderBottom: isNoir ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(24,24,27,0.08)',
            background: isNoir ? 'rgba(14, 15, 18, 0.90)' : 'rgba(241, 242, 237, 0.92)',
          }}
        >
          <div className="exec-slice-header-row1">
            <div className="exec-slice-brand-wrap">
              <span
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  background: activePackKey !== 'invtry' ? pack.tenant.accentHex : isNoir ? '#FFFFFF' : '#18181B',
                  color: activePackKey !== 'invtry' ? '#0E0F12' : isNoir ? '#18181B' : '#FFFFFF',
                  fontWeight: 800,
                  fontSize: 10,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {pack.tenant.brandName.slice(0, 2)}
              </span>
              <strong data-testid="slice-brand-title" className="exec-slice-brand-title">
                <span>{pack.tenant.brandName}</span>
                <span className="exec-slice-tagline"> · {pack.tenant.taglineKo}</span>
              </strong>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              {/* Seamless Multi-Room Switcher Segmented Control */}
              <div
                role="tablist"
                aria-label="사옥 공간 전환"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: 2,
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
                        gap: 4,
                        padding: '3.5px 8.5px',
                        borderRadius: 999,
                        border: 'none',
                        background: active ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                        color: active ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap',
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

              {/* Zero-Code White-Label Customer Pack Switcher */}
              <button
                type="button"
                data-testid="slice-pack-switch"
                onClick={handleSwitchWhiteLabelPack}
                title="코드 수정 없이 다른 고객사 화이트라벨 사옥 팩으로 즉시 전환"
                className="exec-slice-pill"
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: `1px solid ${activePackKey === 'acme' ? '#38BDF8' : 'rgba(214, 184, 137, 0.45)'}`,
                  background: activePackKey === 'acme' ? 'rgba(56, 189, 248, 0.16)' : 'transparent',
                  color: activePackKey === 'acme' ? (isNoir ? '#7DD3FC' : '#0369A1') : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <span className="exec-slice-label-full">
                  {activePackKey === 'acme' ? '← iNVTRY 복귀' : '고객사 팩 전환 ⇄'}
                </span>
                <span className="exec-slice-label-short">
                  {activePackKey === 'acme' ? 'iNVTRY' : '팩 전환'}
                </span>
              </button>
            </div>
          </div>

          {/* Camera Focus & Key Operations Controls (Single Horizontally Scrollable Rail on Mobile) */}
          <div className="exec-slice-header-rail">
            <span
              className="exec-slice-pill"
              style={{
                fontSize: 10.5,
                padding: '3.5px 8px',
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
                  ? '● OLED 워룸 가동'
                  : `${bridgeConnected ? '● LIVE ' : ''}${hourDisplay} · ${liveWeatherBadge}`}
            </span>

            {activePresets.map((p) => (
              <button
                key={p.key}
                type="button"
                data-testid={`slice-preset-${p.key}`}
                onClick={() => handlePreset(p.key)}
                className="exec-slice-pill"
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

            <span className="exec-slice-rail-sep" aria-hidden="true" />

            <button
              type="button"
              data-testid="slice-toggle-integrations"
              onClick={() => toggleRightDrawer('integrations')}
              className="exec-slice-pill"
              style={{
                padding: '4.5px 9.5px',
                borderRadius: 999,
                border: '1px solid rgba(56, 189, 248, 0.55)',
                background: rightDrawer === 'integrations' ? '#38BDF8' : 'rgba(56, 189, 248, 0.12)',
                color: rightDrawer === 'integrations' ? '#0E0F12' : isNoir ? '#7DD3FC' : '#0369A1',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {initialProbeDone ? `연동 허브 (${healthyIntegrations}/6)` : '연동 허브 (측정 중)'}
            </button>

            <button
              type="button"
              data-testid="slice-toggle-inbox-top"
              onClick={() => toggleRightDrawer('inbox')}
              className="exec-slice-pill"
              style={{
                padding: '4.5px 9.5px',
                borderRadius: 999,
                border:
                  approvals.length > 0
                    ? '1px solid rgba(251, 191, 36, 0.7)'
                    : '1px solid rgba(214, 184, 137, 0.55)',
                background:
                  rightDrawer === 'inbox'
                    ? '#D6B889'
                    : approvals.length > 0
                      ? 'rgba(251, 191, 36, 0.16)'
                      : 'transparent',
                color: rightDrawer === 'inbox' ? '#0E0F12' : 'inherit',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              인박스 ({approvals.length})
            </button>

            <button
              type="button"
              data-testid="slice-toggle-curtain"
              onClick={handleToggleCurtains}
              className="exec-slice-pill"
              style={{
                padding: '4.5px 9px',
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
              className="exec-slice-pill"
              style={{
                padding: '4.5px 9px',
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
              data-testid="slice-toggle-sound"
              onClick={() => ctrlRef.current?.setSoundEnabled(!snapshot?.soundEnabled)}
              className="exec-slice-pill"
              style={{
                padding: '4.5px 9px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: snapshot?.soundEnabled ? '#4ADE80' : 'transparent',
                color: snapshot?.soundEnabled ? '#0E0F12' : 'inherit',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {snapshot?.soundEnabled ? '사운드 ON' : '음소거'}
            </button>

            <button
              type="button"
              data-testid="slice-toggle-notify"
              onClick={() => void handleToggleNotifications()}
              title="백그라운드 탭 결재·경보 OS 알림 토글"
              className="exec-slice-pill"
              style={{
                padding: '4.5px 9px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: notificationsEnabled ? '#38BDF8' : 'transparent',
                color: notificationsEnabled ? '#0E0F12' : 'inherit',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {notificationsEnabled ? '알림 ON' : '알림'}
            </button>

            <button
              type="button"
              data-testid="slice-toggle-logs"
              onClick={() => toggleRightDrawer('logs')}
              className="exec-slice-pill"
              style={{
                padding: '4.5px 9px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: rightDrawer === 'logs' ? '#4ADE80' : 'transparent',
                color: rightDrawer === 'logs' ? '#0E0F12' : 'inherit',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              로그
            </button>

            <button
              type="button"
              data-testid="slice-hud-hide"
              onClick={() => {
                setHudHidden(true);
                setRightDrawer('none');
                setSelected(null);
              }}
              title="순수 2D 사옥 월페이퍼 모드 전환 (단축키 H)"
              className="exec-slice-pill"
              style={{
                padding: '4.5px 8.5px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: 'transparent',
                color: 'inherit',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              HUD 숨김
            </button>

            <a
              href="/office-studio/"
              className="exec-slice-pill"
              style={{
                padding: '4.5px 9px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(24,24,27,0.2)',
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
      )}

      {/* Main Responsive Stage Canvas */}
      <main style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%', overflow: 'hidden' }}>
        <canvas
          ref={canvasRef}
          data-testid="slice-canvas"
          style={{ width: '100%', height: '100%', display: 'block', cursor: 'grab', touchAction: 'none' }}
        />

        {/* Floating Bottom-Left Zoom Controls Pill (`zIndex: 14`) */}
        {!hudHidden && (
          <div
            data-testid="slice-zoom-controls"
            className={`exec-slice-zoom-controls ${isNoir ? 'exec-slice-zoom-controls--noir' : 'exec-slice-zoom-controls--day'}`}
            role="group"
            aria-label="화면 배율 조절"
          >
            <button
              type="button"
              data-testid="slice-zoom-out"
              aria-label="화면 축소"
              className="exec-slice-zoom-btn"
              onClick={() => ctrlRef.current?.zoomBy(1 / 1.25)}
            >
              −
            </button>
            <button
              type="button"
              data-testid="slice-zoom-reset"
              aria-label="화면 배율 초기화"
              className="exec-slice-zoom-pct"
              onClick={() => {
                setPreset('ALL');
                ctrlRef.current?.resetCamera();
              }}
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              data-testid="slice-zoom-in"
              aria-label="화면 확대"
              className="exec-slice-zoom-btn"
              onClick={() => ctrlRef.current?.zoomBy(1.25)}
            >
              +
            </button>
          </div>
        )}

        {/* Minimal Floating Restore Pill in HUD Wallpaper Mode (`H` key) */}
        {hudHidden && (
          <button
            type="button"
            data-testid="slice-hud-restore"
            onClick={() => setHudHidden(false)}
            style={{
              position: 'absolute',
              bottom: 'max(16px, env(safe-area-inset-bottom))',
              right: 'max(16px, env(safe-area-inset-right))',
              padding: '7px 14px',
              minHeight: 40,
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.22)',
              background: 'rgba(14, 15, 18, 0.78)',
              color: '#F4F4F5',
              backdropFilter: 'blur(12px)',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
              zIndex: 25,
              boxShadow: '0 8px 24px rgba(0,0,0,0.38)',
            }}
          >
            HUD 복원 (H){approvals.length > 0 ? ` · 결재 ${approvals.length}` : ''}
          </button>
        )}

        {/* Real-Time Bi-Directional MCP/Webhook Human Approval Card (hidden when Inbox drawer open or HUD hidden) */}
        {!hudHidden && approvals.length > 0 && rightDrawer !== 'inbox' && (
          <aside
            data-testid="slice-approval-card"
            className="exec-slice-approval-card"
            style={{
              padding: 13,
              borderRadius: 14,
              background: isNoir ? 'rgba(18, 20, 25, 0.95)' : 'rgba(255, 255, 255, 0.96)',
              border: approvalHighlight ? '2px solid #4ADE80' : '1px solid rgba(214, 184, 137, 0.65)',
              backdropFilter: 'blur(12px)',
              boxShadow: approvalHighlight
                ? '0 0 0 4px rgba(74,222,128,0.25), 0 14px 36px rgba(0,0,0,0.36)'
                : '0 14px 36px rgba(0,0,0,0.34)',
              zIndex: 24,
              transition: 'box-shadow 0.25s ease, border-color 0.25s ease',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: '#D6B889' }}>
                ● 외부 AI 승인 요청 ({approvals[0].sourceApp})
              </span>
              {approvals[0].externalUrl && (
                <a
                  href={approvals[0].externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="slice-approval-external-link"
                  style={{ fontSize: 10.5, fontWeight: 700, color: '#38BDF8', textDecoration: 'none' }}
                >
                  원본 확인 ↗
                </a>
              )}
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.35 }}>{approvals[0].title}</div>
            {approvals[0].summary && (
              <div style={{ fontSize: 11.5, opacity: 0.78, marginTop: 5, lineHeight: 1.4 }}>{approvals[0].summary}</div>
            )}
            <div style={{ display: 'flex', gap: 7, marginTop: 11 }}>
              <button
                type="button"
                data-testid="slice-approve-btn"
                onClick={() => {
                  const act = approvals[0].actionType;
                  if (act === 'github_merge' || act === 'github_workflow' || act === 'cbt_approve') {
                    toggleRightDrawer('inbox', 'approvals');
                  } else {
                    void handleApprovalDecision(approvals[0], 'approve');
                  }
                }}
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
                {approvals[0].actionType && approvals[0].actionType !== 'standard'
                  ? '2단계 안전 확인 →'
                  : '승인 · 즉시 실행'}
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

        {/* Selected Executive Command & Artifact Inspector */}
        {!hudHidden && selectedLive && (
          <aside
            data-testid="slice-actor-inspector"
            className="exec-slice-sheet exec-slice-sheet--inspector"
            style={{
              padding: 12,
              background: isNoir ? 'rgba(18, 20, 25, 0.94)' : 'rgba(255, 255, 255, 0.95)',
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>
                    {selectedLive.name} ({selectedLive.nickname})
                  </span>
                  <span
                    data-testid="slice-actor-role-badge"
                    style={{
                      fontSize: 9.5,
                      fontWeight: 800,
                      padding: '1.5px 6px',
                      borderRadius: 999,
                      background: isNoir ? 'rgba(214, 184, 137, 0.2)' : 'rgba(24,24,27,0.08)',
                      color: isNoir ? '#F5DFB8' : '#18181B',
                    }}
                  >
                    {selectedLive.roleBadge}
                  </span>
                </div>
                <div style={{ fontSize: 11, opacity: 0.72 }}>{selectedLive.roleKo}</div>
              </div>
              <button
                type="button"
                aria-label="닫기"
                className="exec-slice-close-btn"
                onClick={() => setSelected(null)}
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
              {selectedLive.hasFixedDesk && (
                <div>
                  화면 싱크:{' '}
                  <strong style={{ color: selectedLive.screenPoweredOn ? '#4ADE80' : '#A1A1AA' }}>
                    {selectedLive.deskState === 'nolaptop'
                      ? '노트북 지참 이동 (모니터 절전 OFF)'
                      : selectedLive.screenPoweredOn
                        ? selectedLive.hasDualMonitor
                          ? '● ON (노트북 + 27" 듀얼모니터)'
                          : '● ON (1:1 화면 점등)'
                        : '○ 절전 OFF (자리 비움)'}
                  </strong>
                </div>
              )}
            </div>

            {/* Context Quick Command Chips + Direct Natural-Language Command Bar */}
            <form onSubmit={(e) => void handleSendDirectCommand(e)} style={{ marginTop: 9 }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.68, marginBottom: 4 }}>
                직접 업무 지시 (Gemini 1차 브리핑 + 로컬 AI 큐)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
                {QUICK_COMMAND_CHIPS.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    data-testid={`slice-quick-chip-${chip.id}`}
                    disabled={commandSending}
                    onClick={() => void sendDirectiveText(chip.prompt)}
                    style={{
                      padding: '2.5px 7px',
                      borderRadius: 999,
                      border: '1px solid rgba(56, 189, 248, 0.35)',
                      background: 'rgba(56, 189, 248, 0.10)',
                      color: isNoir ? '#BAE6FD' : '#0369A1',
                      fontSize: 10,
                      fontWeight: 600,
                      cursor: commandSending ? 'wait' : 'pointer',
                    }}
                  >
                    ⚡ {chip.label}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <input
                  type="text"
                  data-testid="slice-direct-command-input"
                  className="exec-slice-input"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  placeholder={`${selectedLive.nickname}에게 바로 지시 입력...`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '5.5px 8px',
                    borderRadius: 8,
                    border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.18)',
                    background: isNoir ? 'rgba(255,255,255,0.06)' : '#FFFFFF',
                    color: 'inherit',
                    fontSize: 11,
                  }}
                />
                <button
                  type="submit"
                  data-testid="slice-direct-command-send"
                  disabled={commandSending || !commandInput.trim()}
                  style={{
                    padding: '5.5px 10px',
                    borderRadius: 8,
                    border: 'none',
                    background: '#4ADE80',
                    color: '#0E0F12',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: commandInput.trim() ? 'pointer' : 'default',
                    opacity: commandInput.trim() ? 1 : 0.45,
                    whiteSpace: 'nowrap',
                  }}
                >
                  전송
                </button>
              </div>
              {commandFeedback && (
                <div data-testid="slice-direct-command-feedback" style={{ fontSize: 10, color: '#4ADE80', marginTop: 4, fontWeight: 600 }}>
                  ✓ {commandFeedback}
                </div>
              )}
            </form>

            {/* Live Modular Desk Props Control (Fixed Exec Desks Only) */}
            {selectedLive.hasFixedDesk && (
              <div style={{ marginTop: 9 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.65, marginBottom: 5 }}>
                  책상 위 라이브 소품 (서류 · 태블릿 클릭 연동)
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
                          padding: '3.5px 8px',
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
            )}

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
              {selectedLive.latestExternalUrl && (
                <div style={{ marginTop: 5 }}>
                  <a
                    href={selectedLive.latestExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="slice-actor-external-link"
                    style={{ fontSize: 11, fontWeight: 700, color: '#38BDF8', textDecoration: 'none' }}
                  >
                    원본 PR · 아티팩트 열기 ↗
                  </a>
                </div>
              )}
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
                {snapshot?.followActorId === selectedLive.id
                  ? '● 카메라 추적 활성 (해제)'
                  : selectedLive.activity === 'WALKING'
                    ? '이동 경로 따라가기'
                    : '카메라 추적 고정'}
              </button>
            </div>
          </aside>
        )}

        {/* 6-System Live Integrations Hub Drawer */}
        {!hudHidden && rightDrawer === 'integrations' && (
          <OfficeIntegrationsDrawer
            isNoir={isNoir}
            tenantId={pack.tenant.tenantId || 'invtry-hq'}
            brandName={pack.tenant.brandName}
            integrations={integrations}
            commands={commands}
            probing={probing}
            onRunLiveProbe={() => void handleRunLiveProbe()}
            onTriggerSampleSignal={(src) => void handleTriggerAdapterSample(src)}
            onClose={() => setRightDrawer('none')}
          />
        )}

        {/* Unified Approval & Command Inbox Drawer (with 2-Step Confirmation Modal!) */}
        {!hudHidden && rightDrawer === 'inbox' && (
          <ApprovalCommandInboxDrawer
            isNoir={isNoir}
            brandName={pack.tenant.brandName}
            initialTab={inboxInitialTab}
            approvals={allApprovals}
            commands={commands}
            syncingApprovals={syncingApprovals}
            syncNotice={syncNotice}
            onSyncLiveApprovals={handleSyncLiveApprovals}
            onDecideApproval={handleApprovalDecision}
            onExecuteApproval={handleExecuteApproval}
            onTriggerRelayBriefing={(headline, src) => ctrlRef.current?.triggerRelayBriefing(headline, src)}
            onClose={() => setRightDrawer('none')}
          />
        )}

        {/* Autonomous Thought & Decision Log Drawer */}
        {!hudHidden && rightDrawer === 'logs' && snapshot && (
          <aside
            data-testid="slice-logs-drawer"
            className="exec-slice-sheet exec-slice-sheet--logs"
            style={{
              padding: 12,
              background: isNoir ? 'rgba(18, 20, 25, 0.94)' : 'rgba(255, 255, 255, 0.95)',
              border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.12)',
              backdropFilter: 'blur(12px)',
              boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
              zIndex: 18,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, opacity: 0.85 }}>실시간 자율 판단 & 외부 연동 로그</span>
              <button
                type="button"
                aria-label="닫기"
                className="exec-slice-close-btn"
                onClick={() => setRightDrawer('none')}
              >
                ✕
              </button>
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

      {/* Bottom Dock: Clean Operations Mode Strip (default) + Expandable Sandbox Simulator */}
      {!hudHidden && (
        <footer
          className="exec-slice-footer"
          style={{
            borderTop: isNoir ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(24,24,27,0.08)',
            background: isNoir ? 'rgba(14, 15, 18, 0.94)' : 'rgba(241, 242, 237, 0.95)',
          }}
        >
          {/* Minimal Live Operations Strip */}
          <div data-testid="slice-ops-strip" className="exec-slice-ops-strip">
            <div className="exec-slice-ops-meta">
              <span style={{ fontWeight: 700, color: bridgeConnected ? '#4ADE80' : '#D6B889', whiteSpace: 'nowrap', flexShrink: 0 }}>
                {bridgeConnected ? '● 실전 관제 연결됨' : '○ 로컬 스탠드얼론'}
              </span>
              <button
                type="button"
                data-testid="slice-open-inbox-btn"
                onClick={() => toggleRightDrawer('inbox', approvals.length > 0 ? 'approvals' : 'commands')}
                className="exec-slice-pill"
                style={{
                  padding: '2.5px 8.5px',
                  borderRadius: 999,
                  border:
                    approvals.length > 0
                      ? '1px solid rgba(251, 191, 36, 0.65)'
                      : isNoir
                        ? '1px solid rgba(255,255,255,0.16)'
                        : '1px solid rgba(24,24,27,0.16)',
                  background: approvals.length > 0 ? 'rgba(251, 191, 36, 0.14)' : 'transparent',
                  color: 'inherit',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                결재 대기 {approvals.length} · 명령 큐 {pendingCommandCount}
              </button>
              <span style={{ opacity: 0.72, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0 }}>
                커넥터 {initialProbeDone ? `${healthyIntegrations}/6` : '측정 중'} · 에이전트 {pack.agents.length}명
              </span>
              <span
                className="exec-slice-headline"
                style={{
                  opacity: 0.65,
                  maxWidth: 320,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {latestHeadline}
              </span>
            </div>

            <div className="exec-slice-ops-actions">
              <button
                type="button"
                data-testid="slice-toggle-roam"
                onClick={() => ctrlRef.current?.setAutonomousRoam(!snapshot?.autonomousRoamEnabled)}
                className="exec-slice-pill"
                style={{
                  padding: '3.5px 8.5px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                  background: snapshot?.autonomousRoamEnabled === false ? '#38BDF8' : 'transparent',
                  color: snapshot?.autonomousRoamEnabled === false ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {snapshot?.autonomousRoamEnabled === false ? '실업무 전용 ON' : '자율 생활 활성'}
              </button>

              <button
                type="button"
                data-testid="slice-toggle-director"
                onClick={() => ctrlRef.current?.setAutoDirector(!snapshot?.autoDirectorEnabled)}
                className="exec-slice-pill"
                style={{
                  padding: '3.5px 8.5px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                  background: snapshot?.autoDirectorEnabled ? 'rgba(214, 184, 137, 0.22)' : 'transparent',
                  color: 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                오토 카메라 {snapshot?.autoDirectorEnabled ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                data-testid="slice-toggle-walkmask"
                onClick={() => setShowWalkmask((v) => !v)}
                className="exec-slice-pill"
                style={{
                  padding: '3.5px 8.5px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                  background: showWalkmask ? '#38BDF8' : 'transparent',
                  color: showWalkmask ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                동선
              </button>

              <button
                type="button"
                data-testid="slice-mode-toggle"
                onClick={() => setSandboxMode((v) => !v)}
                className="exec-slice-pill"
                style={{
                  padding: '3.5px 9.5px',
                  borderRadius: 999,
                  border: sandboxMode
                    ? '1px solid #D6B889'
                    : isNoir
                      ? '1px solid rgba(255,255,255,0.2)'
                      : '1px solid rgba(24,24,27,0.2)',
                  background: sandboxMode ? '#D6B889' : 'transparent',
                  color: sandboxMode ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {sandboxMode ? '샌드박스 닫기 ▾' : '샌드박스 · 시뮬레이터 ▴'}
              </button>
            </div>
          </div>

          {/* Expandable Sandbox Simulator Controls (hidden by default in clean Production Ops mode!) */}
          {sandboxMode && (
            <div
              data-testid="slice-sandbox-panel"
              className="exec-slice-sandbox-panel"
              style={{
                borderTop: isNoir ? '1px dashed rgba(255,255,255,0.1)' : '1px dashed rgba(24,24,27,0.1)',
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
                    padding: '4.5px 10.5px',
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
                    fontSize: 11,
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
                    padding: '4.5px 10.5px',
                    borderRadius: 999,
                    border: '1px solid rgba(56, 189, 248, 0.55)',
                    background: 'rgba(56, 189, 248, 0.14)',
                    color: isNoir ? '#7DD3FC' : '#0369A1',
                    fontSize: 11,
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
                  padding: '4.5px 10.5px',
                  borderRadius: 999,
                  border: '1px solid rgba(74, 222, 128, 0.55)',
                  background: 'rgba(74, 222, 128, 0.14)',
                  color: isNoir ? '#86EFAC' : '#166534',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                외부 MCP 승인 요청 테스트
              </button>
            </div>
          </div>
        )}
      </footer>
      )}
    </div>
  );
};
