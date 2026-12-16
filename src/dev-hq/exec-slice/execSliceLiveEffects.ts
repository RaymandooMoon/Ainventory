import { useMooncrewOfficeSource } from './useMooncrewOfficeSource.ts';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import '../devHq.css';
import './execSuiteSlice.css';
import { fetchDirectOpenMeteoWeather } from '../../utils/liveWeatherClient.ts';
import { type DeskPropId, type ExecId } from './execSuiteSceneData.ts';
import { mountExecSuiteSlice, type PlatformBridgeVisualEvent } from './execSuiteRenderer.ts';
import {
  buildExecutiveStatusChips,
  mapLiveTelemetrySessionsToExecUpdates,
  type LiveTelemetrySessionDto,
} from './execLiveTelemetryBridge.ts';
import type { SpatialInteractiveZone } from './execSpatialHotspots.ts';
import type { LiveIntegrationStatus } from './officeCanvasOverlays.ts';
import { type PendingApprovalItem } from './ApprovalCommandInboxDrawer.tsx';
import { type QueuedCommandItem } from './OfficeIntegrationsDrawer.tsx';
import { type ExecutiveActivityRecord, type RealProjectSnapshotDto } from './LiveProjectMonitorDrawer.tsx';
import {
  AgentBrainModelOption,
  AgentBrainProfileState,
  WorkerStatusState,
  createTenantDefaultIntegrations,
  mapOpenMeteoToSliceWeather,
} from './execSliceShared.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';

/** How often the office state is re-pulled while visible (covers missed SSE frames). */
const TENANT_STATE_RESYNC_MS = 45_000;

/** Renderer mount, live bridge, probes and project-snapshot effects. */
export function useSliceLiveEffects(s: ReturnType<typeof useSliceCoreState>) {
  const {
    canvasRef,
    ctrlRef,
    pack,
    activeRoomId,
    setActiveRoomId,
    solarHour,
    weather,
    setWeather,
    setLiveWeatherBadge,
    setCurtainsClosed,
    lightsMode,
    showWalkmask,
    setRightDrawer,
    setInboxInitialTab,
    hudHidden,
    setChairmanAuthenticated,
    liveTelemetryChips,
    setLiveTelemetryChips,
    setSpatialToast,
    setProjectSnapshot,
    setProjectRefreshing,
    setActivityLog,
    publicViewMode,
    selected,
    setSelected,
    snapshot,
    setSnapshot,
    setBridgeConnected,
    setAllApprovals,
    setApprovalHighlight,
    commands,
    setCommands,
    integrations,
    setIntegrations,
    setInitialProbeDone,
    latestHeadline,
    setLatestHeadline,
    setProbing,
    setBrainModels,
    setAgentBrainProfiles,
    setWorkerStatus,
    brainThinkingAgentId,
    latestThinkContextRef,
    approvals,
    notifyIfEnabled,
    nextThinkAtByAgentRef,
    thinkingLockRef,
    brainAutoDisabledRef,
    triggerAgentBrainThink,
    mooncrewMode,
    mooncrewBasePack,
    setPack,
  } = s;

  const mooncrew = useMooncrewOfficeSource({ enabled: mooncrewMode, basePack: mooncrewBasePack, ctrlRef, setPack, setLatestHeadline });
  // Latest values for the canvas mount effect: read through a ref so a room/weather/flag change
  // never remounts the WebGL canvas, while click handlers still see current mooncrew/public flags.
  const mountInputsRef = useRef({ activeRoomId, solarHour, weather, pack, mooncrewMode, publicViewMode });
  useLayoutEffect(() => {
    mountInputsRef.current = { activeRoomId, solarHour, weather, pack, mooncrewMode, publicViewMode };
  });
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const initial = mountInputsRef.current;
    const ctrl = mountExecSuiteSlice(canvas, {
      initialRoomId: initial.activeRoomId,
      initialHour: initial.solarHour,
      initialWeather: initial.weather,
      officePack: initial.pack,
      onSelectActor: (a) => setSelected(a),
      onClickDeskProp: (_actorId: ExecId, prop: DeskPropId) => {
        if (prop === 'documents') {
          setApprovalHighlight(true);
          setRightDrawer('inbox');
          setInboxInitialTab('approvals');
          window.setTimeout(() => setApprovalHighlight(false), 2000);
        }
      },
      onClickSpatialZone: (zone: SpatialInteractiveZone) => {
        if (zone === 'window') {
          const nextClosed = !ctrlRef.current?.getSnapshot().curtainsClosed;
          ctrlRef.current?.setCurtainsClosed(nextClosed);
          setCurtainsClosed(nextClosed);
          setSpatialToast(nextClosed ? '창문 커튼을 닫았어요.' : '창문 커튼을 열었어요.');
        } else if (zone === 'coffee-bar') {
          ctrlRef.current?.triggerAppEvent('espresso-break');
          ctrlRef.current?.focusPreset('ESPRESSO');
          setSpatialToast('커피바 휴식을 시작했어요.');
        } else if (
          zone === 'oled-wall' &&
          !mountInputsRef.current.mooncrewMode &&
          !mountInputsRef.current.publicViewMode
        ) {
          setRightDrawer('monitor');
          setSpatialToast('실시간 프로젝트 모니터를 열었어요.');
        }
        window.setTimeout(() => setSpatialToast(null), 2400);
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
  }, [
    triggerAgentBrainThink,
    canvasRef,
    ctrlRef,
    setSelected,
    setCurtainsClosed,
    setSnapshot,
    setSpatialToast,
    setApprovalHighlight,
    setActiveRoomId,
    setRightDrawer,
    setInboxInitialTab,
  ]);

  // Fetch per-agent LLM Brain profiles + subscription OAuth worker status when tenant changes
  useEffect(() => {
    if (mooncrewMode) {
      setWorkerStatus(null);
      return undefined;
    }
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    let cancelled = false;
    setWorkerStatus(null);
    const loadBrainsAndWorker = () =>
      void fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/agent-brains`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then(
          (
            data: {
              ok?: boolean;
              models?: AgentBrainModelOption[];
              profiles?: Record<string, AgentBrainProfileState>;
              workerStatus?: WorkerStatusState;
            } | null
          ) => {
            if (cancelled || !data?.ok) return;
            if (Array.isArray(data.models) && data.models.length > 0) {
              setBrainModels(data.models);
            }
            if (data.profiles && typeof data.profiles === 'object') {
              setAgentBrainProfiles((prev) => ({ ...prev, ...data.profiles }));
            }
            if (data.workerStatus && typeof data.workerStatus === 'object') {
              setWorkerStatus(data.workerStatus);
            }
          }
        )
        .catch(() => {});
    loadBrainsAndWorker();
    const timer = window.setInterval(() => {
      if (cancelled) return;
      void fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/worker/status`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { ok?: boolean; workerStatus?: WorkerStatusState } | null) => {
          if (!cancelled && data?.ok && data.workerStatus) {
            setWorkerStatus(data.workerStatus);
          }
        })
        .catch(() => {});
    }, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pack.tenant.tenantId, mooncrewMode, setWorkerStatus, setBrainModels, setAgentBrainProfiles]);

  // Track A: Sync real Chairman session + live agent-pulse telemetry sessions onto `/dev` executives
  useEffect(() => {
    if (mooncrewMode) {
      setChairmanAuthenticated(false);
      return undefined;
    }
    let cancelled = false;
    const syncDevHqLiveState = async () => {
      try {
        const res = await fetch('/api/dev-hq/state', { credentials: 'include', cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          chairmanAuthenticated?: boolean;
          liveOperations?: { activeSessions?: LiveTelemetrySessionDto[] };
        };
        if (cancelled) return;
        const authed = Boolean(data?.chairmanAuthenticated);
        setChairmanAuthenticated(authed);
        if (authed) {
          brainAutoDisabledRef.current = false;
        }
        const mapped = mapLiveTelemetrySessionsToExecUpdates(data?.liveOperations?.activeSessions);
        setLiveTelemetryChips(mapped.chipsByExec);
        for (const ev of mapped.events) {
          ctrlRef.current?.handlePlatformBridgeEvent(ev);
        }
      } catch {
        if (!cancelled) setChairmanAuthenticated(false);
      }
    };
    void syncDevHqLiveState();
    const timer = window.setInterval(() => void syncDevHqLiveState(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [mooncrewMode, setChairmanAuthenticated, setLiveTelemetryChips, brainAutoDisabledRef, ctrlRef]);

  // Track C: Display overhead status chips on `/dev` executives (thinking > live pulse > approvals > activity)
  useEffect(() => {
    if (mooncrewMode || !snapshot) return;
    const pendingByActor: Record<string, number> = {};
    for (const ap of approvals) {
      pendingByActor[ap.agentId] = (pendingByActor[ap.agentId] || 0) + 1;
    }
    const chips = buildExecutiveStatusChips({
      actors: snapshot.actors,
      telemetryChips: liveTelemetryChips,
      pendingApprovalsByActor: pendingByActor,
      thinkingAgentId: brainThinkingAgentId,
    });
    ctrlRef.current?.setActorStatusChips(chips);
  }, [mooncrewMode, snapshot, approvals, liveTelemetryChips, brainThinkingAgentId, ctrlRef]);

  // Independent per-agent free-will scheduler: each executive follows their own nextThinkSec rhythm
  useEffect(() => {
    if (publicViewMode || snapshot?.autonomousRoamEnabled === false) return undefined;
    const nowInit = Date.now();
    const snapInit = ctrlRef.current?.getSnapshot();
    if (snapInit) {
      snapInit.actors.forEach((a, idx) => {
        if (!nextThinkAtByAgentRef.current[a.id]) {
          // Stagger initial independent decisions naturally (1.8s, 5.8s, 10.4s...)
          nextThinkAtByAgentRef.current[a.id] = nowInit + 1800 + idx * 4200;
        }
      });
    }

    const pollIndependentWills = () => {
      if (document.visibilityState !== 'visible' || thinkingLockRef.current || brainAutoDisabledRef.current) return;
      const snap = ctrlRef.current?.getSnapshot();
      if (!snap || snap.actors.length === 0) return;
      const now = Date.now();
      const dueActors = snap.actors.filter((a, idx) => {
        const prof = latestThinkContextRef.current.profiles[a.id];
        if (prof && !prof.autonomyEnabled) return false;
        if (a.activity === 'WALKING') return false;
        if (!nextThinkAtByAgentRef.current[a.id]) {
          nextThinkAtByAgentRef.current[a.id] = now + 2000 + idx * 4200;
          return false;
        }
        return now >= nextThinkAtByAgentRef.current[a.id];
      });
      if (dueActors.length === 0) return;
      dueActors.sort((a, b) => (nextThinkAtByAgentRef.current[a.id] ?? 0) - (nextThinkAtByAgentRef.current[b.id] ?? 0));
      const chosen = dueActors[0];
      if (chosen) {
        // Reserve next slot immediately to prevent double-firing before response resolves
        nextThinkAtByAgentRef.current[chosen.id] = now + 22_000;
        void triggerAgentBrainThink(chosen.id);
      }
    };

    const interval = window.setInterval(pollIndependentWills, 1500);
    return () => {
      window.clearInterval(interval);
    };
  }, [publicViewMode, snapshot?.autonomousRoamEnabled, triggerAgentBrainThink, ctrlRef, nextThinkAtByAgentRef, thinkingLockRef, latestThinkContextRef, brainAutoDisabledRef]);

  // Shift desktop camera slightly rightward when left Actor Inspector is open so name tags stay unobstructed
  useEffect(() => {
    ctrlRef.current?.setInspectorOpen(Boolean(!hudHidden && !publicViewMode && selected));
  }, [hudHidden, publicViewMode, selected, ctrlRef]);

  // Bind any dynamically loaded or switched `OfficePackManifest` 100% into the live canvas engine!
  useEffect(() => {
    ctrlRef.current?.applyOfficePack(pack);
  }, [pack, ctrlRef]);

  useEffect(() => {
    ctrlRef.current?.setSolarHour(solarHour);
  }, [solarHour, ctrlRef]);

  useEffect(() => {
    ctrlRef.current?.setWeather(weather);
  }, [weather, ctrlRef]);

  useEffect(() => {
    ctrlRef.current?.setLightsMode(lightsMode);
  }, [lightsMode, ctrlRef]);

  useEffect(() => {
    ctrlRef.current?.setShowWalkmask(showWalkmask);
  }, [showWalkmask, ctrlRef]);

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
  }, [pack.tenant.brandName, pack.tenant.accentHex, approvals.length, commands, latestHeadline, integrations, ctrlRef]);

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
  }, [pack.tenant.cityKey, pack.tenant.cityNameKo, pack.tenant.lat, pack.tenant.lon, setLiveWeatherBadge, setWeather]);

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
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.githubRepo, pack.tenant.probeUrl, setProbing, setLatestHeadline, setInitialProbeDone, setIntegrations]);

  const loadRealProjectSnapshot = useCallback(
    async (forceRefresh = false) => {
      if (publicViewMode) return;
      const tenantId = pack.tenant.tenantId || 'invtry-hq';
      const readTok =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('token')?.trim() || '' : '';
      setProjectRefreshing(true);
      try {
        const res = await fetch(
          `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/project/snapshot${forceRefresh ? '?refresh=1' : ''}`,
          {
            cache: 'no-store',
            headers: readTok ? { 'x-office-read-token': readTok } : undefined,
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          snapshot?: RealProjectSnapshotDto;
          activityLog?: ExecutiveActivityRecord[];
        };
        if (data.ok) {
          if (data.snapshot) setProjectSnapshot(data.snapshot);
          if (Array.isArray(data.activityLog)) setActivityLog(data.activityLog);
        }
      } catch {
        // Keep last project snapshot if offline
      } finally {
        setProjectRefreshing(false);
      }
    },
    [pack.tenant.tenantId, publicViewMode, setProjectSnapshot, setActivityLog, setProjectRefreshing]
  );

  useEffect(() => {
    if (publicViewMode) return;
    void loadRealProjectSnapshot(false);
    const timer = window.setInterval(() => void loadRealProjectSnapshot(false), 30_000);
    return () => window.clearInterval(timer);
  }, [publicViewMode, loadRealProjectSnapshot]);

  // Universal External Agent & App Bridge — Real-Time SSE Subscription + Tenant-Isolated State Hydration
  useEffect(() => {
    if (mooncrewMode) return undefined;
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const readTok =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('token')?.trim() || '' : '';
    let closed = false;

    // Reset tenant-scoped telemetry immediately on tenant switch so external tenants never inherit iNVTRY metrics
    setInitialProbeDone(false);
    setAllApprovals([]);
    setCommands([]);
    setActivityLog([]);
    setIntegrations(
      createTenantDefaultIntegrations(
        pack.tenant.githubRepo || (tenantId === 'invtry-hq' ? 'RaymandooMoon/Ainventory' : `${tenantId}/workspace`),
        pack.tenant.probeUrl || (tenantId === 'invtry-hq' ? 'https://ainvtry.com/' : `https://${tenantId}.example/`)
      )
    );

    const syncTenantState = () =>
      fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/state`, {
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
            activityLog?: ExecutiveActivityRecord[];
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
          if (Array.isArray(data.activityLog)) {
            setActivityLog(data.activityLog);
          }
          if (Array.isArray(data.events) && data.events.length > 0) {
            setLatestHeadline(`[${data.events[0].sourceApp || 'live'}] ${data.events[0].title}`);
            ctrlRef.current?.hydrateExternalEvents(data.events);
          }
        }
      )
      .catch(() => {
        // Next resync (SSE reconnect or interval) retries; the bridge badge already shows disconnection
      });

    void syncTenantState();
    // Safety net for events missed during an SSE reconnect or instance switch
    const resyncTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void syncTenantState();
    }, TENANT_STATE_RESYNC_MS);

    // Run 1 non-blocking initial live 6/6 infrastructure probe on mount / tenant switch
    void handleRunLiveProbe();

    let es: EventSource | null = null;
    try {
      const streamQs = readTok ? `?token=${encodeURIComponent(readTok)}` : '';
      es = new EventSource(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/stream${streamQs}`);
      let connectedOnce = false;
      es.addEventListener('connected', (msg) => {
        if (closed) return;
        setBridgeConnected(true);
        // A reconnect may land on another server instance: pull state so nothing sent in between is lost
        if (connectedOnce) void syncTenantState();
        connectedOnce = true;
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
      es.addEventListener('activity_log', (msg) => {
        try {
          const entry = JSON.parse((msg as MessageEvent).data) as ExecutiveActivityRecord;
          if (entry?.id) {
            setActivityLog((prev) => [entry, ...prev.filter((a) => a.id !== entry.id)].slice(0, 80));
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('worker_status', (msg) => {
        try {
          const ws = JSON.parse((msg as MessageEvent).data) as WorkerStatusState;
          if (ws && typeof ws === 'object') {
            setWorkerStatus(ws);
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
      window.clearInterval(resyncTimer);
      es?.close();
    };
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.githubRepo, pack.tenant.probeUrl, handleRunLiveProbe, notifyIfEnabled, mooncrewMode, setLatestHeadline, setCommands, setInitialProbeDone, setIntegrations, setActivityLog, setAllApprovals, ctrlRef, setWorkerStatus, setBridgeConnected]);

  return { handleRunLiveProbe, loadRealProjectSnapshot, mooncrew };
}
