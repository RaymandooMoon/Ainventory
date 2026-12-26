import { applyApprovalUpdate } from './execSliceCommandActions.ts';
import { projectReadForTenant } from './liveProjectMonitor.ts';
import { useDevLiveBoard } from './useDevLiveBoard.ts';
import { useMooncrewOfficeSource } from './useMooncrewOfficeSource.ts';
import { officeReadHeaders, readOfficeReadToken } from './officeReadToken.ts';
import { openOfficeEventStream, type OfficeEventStream } from './officeEventStream.ts';
import { openOfficeLiveStream } from './officeLiveStream.ts';
import { useCallback, useEffect, useRef } from 'react';
import '../devHq.css';
import './execSuiteSlice.css';
import { fetchDirectOpenMeteoWeather } from '../../utils/liveWeatherClient.ts';
import { type DeskPropId, type ExecId } from './execSuiteSceneData.ts';
import { mountExecSuiteSlice, type PlatformBridgeVisualEvent } from './execSuiteRenderer.ts';
import type { HqAgentSourceKind } from '../../shared/hqAgentEvent.ts';
import type { DevHqLiveOperationsDto, DevHqLocale } from '../devHqTypes.ts';
import {
  buildExecutiveStatusChips,
  createLatestPollGuard,
  mapActiveLiveTasksToTelemetryChips,
  mapLiveTelemetrySessionsToExecUpdates,
  markTelemetryChipsStale,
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
  formatLiveWeatherBadge,
  resolveSliceWeather,
} from './execSliceShared.ts';
import {
  countRealPending,
  formatIntegrationCheckSummary,
  formatWaitingWorkItems,
  summarizeIntegrationChecks,
  type ReadState,
} from './sourcedCount.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';

/** Renderer mount, live bridge, probes and project-snapshot effects. */
export function useSliceLiveEffects(s: ReturnType<typeof useSliceCoreState>) {
  const {
    canvasRef, ctrlRef, tenantGenerationRef, rehydrateStateRef, pack, activeRoomId, setActiveRoomId,
    solarHour, weather, setWeather, weatherLevel, setWeatherLevel, setLiveWeatherBadge, setCurtainsClosed,
    lightsMode, showWalkmask, setRightDrawer, setInboxInitialTab, hudHidden, chairmanAuthenticated,
    setChairmanAuthenticated, liveTelemetryChips, setLiveTelemetryChips, liveOpsTasks, setLiveOpsTasks,
    setSpatialToast, setProjectRead, setActivityLog, publicViewMode, selected,
    setSelected, snapshot, setSnapshot, setBridgeConnected, setAllApprovals, officeStateRead,
    setOfficeStateRead, setApprovalHighlight, commands, setCommands, setCommandSending, setCommandFeedback,
    setGlobalCommandNotice, integrations, setIntegrations, integrationsRead, setIntegrationsRead,
    setInitialProbeDone, latestHeadline, setLatestHeadline, setProbing, setSyncingApprovals, setBrainModels,
    setAgentBrainProfiles, setWorkerStatus, brainThinkingAgentId, latestThinkContextRef, approvals,
    notifyIfEnabled, nextThinkAtByAgentRef, thinkingLockRef, brainAutoDisabledRef, triggerAgentBrainThink,
    mooncrewMode, mooncrewBasePack, setPack,
  } = s;

  const probeSeqRef = useRef<number>(0);
  const snapshotSeqRef = useRef<number>(0);
  const prevChairmanAuthedRef = useRef(chairmanAuthenticated);
  const previousTenant = useRef(pack.tenant.tenantId || 'invtry-hq');

  const mooncrew = useMooncrewOfficeSource({ enabled: mooncrewMode, basePack: mooncrewBasePack, ctrlRef, setPack, setLatestHeadline });
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctrl = mountExecSuiteSlice(canvas, {
      initialRoomId: activeRoomId,
      initialHour: solarHour,
      initialWeather: weather,
      initialWeatherLevel: weatherLevel,
      officePack: pack,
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
        } else if (zone === 'oled-wall' && !mooncrewMode && !publicViewMode) {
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
  }, [triggerAgentBrainThink]);

  const locale: DevHqLocale = new URLSearchParams(window.location.search).get('lang') === 'en' ? 'en' : 'ko';
  // Client packs and public viewers keep their existing movement and telemetry.
  const showsDevBoard = !mooncrewMode && !publicViewMode && (pack.tenant.tenantId || 'invtry-hq') === 'invtry-hq';
  const devBoard = useDevLiveBoard({
    enabled: showsDevBoard,
    signedIn: s.chairmanAuthenticated,
    recentEndedTasks: liveOpsTasks.recentCompletedTasks,
    recentEndedStale: liveOpsTasks.loadError,
    recentEndedLastCheckedIso: liveOpsTasks.lastCheckedIso,
  });
  const boardOffice = devBoard.activity.office;
  useEffect(() => {
    ctrlRef.current?.setBoardOffice(boardOffice, devBoard.speech, devBoard.copy.more);
  }, [ctrlRef, boardOffice, devBoard.speech, devBoard.copy.more, triggerAgentBrainThink]);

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
  }, [pack.tenant.tenantId, mooncrewMode]);

  // Track A: Sync real Chairman session + live agent-pulse telemetry sessions onto `/dev` executives
  useEffect(() => {
    if (mooncrewMode) {
      setChairmanAuthenticated(false);
      return undefined;
    }
    let cancelled = false;
    const pollGuard = createLatestPollGuard();
    let lastCheckedIso: string | null = null;
    const applyStaleState = (checkedIso: string | null) => {
      setLiveOpsTasks((prev) => ({
        ...prev,
        loadError: true,
        lastCheckedIso: prev.lastCheckedIso ?? checkedIso,
      }));
      setLiveTelemetryChips((prev) => markTelemetryChipsStale(prev, checkedIso, locale));
    };
    const syncDevHqLiveState = async () => {
      const token = pollGuard.next();
      try {
        const res = await fetch('/api/dev-hq/state', {
          credentials: 'include',
          cache: 'no-store',
          signal: token.controller.signal,
        });
        if (cancelled || !pollGuard.isCurrent(token)) return;
        if (!res.ok) {
          applyStaleState(lastCheckedIso);
          return;
        }
        const data = (await res.json()) as {
          chairmanAuthenticated?: boolean;
          liveOperations?: Partial<DevHqLiveOperationsDto> & { activeSessions?: LiveTelemetrySessionDto[] };
        };
        if (cancelled || !pollGuard.isCurrent(token)) return;
        const authed = Boolean(data?.chairmanAuthenticated);
        setChairmanAuthenticated(authed);
        if (authed) {
          brainAutoDisabledRef.current = false;
        }
        const activeTasks = Array.isArray(data?.liveOperations?.activeTasks)
          ? data.liveOperations.activeTasks
          : [];
        const recentCompletedTasks = Array.isArray(data?.liveOperations?.recentCompletedTasks)
          ? data.liveOperations.recentCompletedTasks
          : [];
        const polledAt = data?.liveOperations?.polledAt;
        const checkedIso =
          typeof polledAt === 'string' && Number.isFinite(Date.parse(polledAt))
            ? polledAt
            : new Date().toISOString();
        lastCheckedIso = checkedIso;
        setLiveOpsTasks({ activeTasks, recentCompletedTasks, loadError: false, lastCheckedIso: checkedIso });
        const taskChips = mapActiveLiveTasksToTelemetryChips(activeTasks, locale);
        const mapped = mapLiveTelemetrySessionsToExecUpdates(data?.liveOperations?.activeSessions);
        setLiveTelemetryChips({ ...taskChips, ...mapped.chipsByExec });
        for (const ev of mapped.events) {
          ctrlRef.current?.handlePlatformBridgeEvent(ev);
        }
      } catch (err) {
        if (
          cancelled ||
          !pollGuard.isCurrent(token) ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        // No answer is not a sign-out: keep the last known state.
        applyStaleState(lastCheckedIso);
      }
    };
    void syncDevHqLiveState();
    const timer = window.setInterval(() => void syncDevHqLiveState(), 15_000);
    return () => {
      cancelled = true;
      pollGuard.cancel();
      window.clearInterval(timer);
    };
  }, [mooncrewMode, locale, setChairmanAuthenticated, setLiveTelemetryChips, setLiveOpsTasks, brainAutoDisabledRef]);

  // Track C: Display overhead status chips on `/dev` executives (thinking > live pulse > approvals > activity)
  useEffect(() => {
    if (mooncrewMode || !snapshot) return;
    const pendingByActor: Record<string, number> = {};
    const approvalSourceByActor: Record<string, HqAgentSourceKind> = {};
    for (const ap of approvals) {
      if (ap.isSimulated) continue;
      pendingByActor[ap.agentId] = (pendingByActor[ap.agentId] || 0) + 1;
      const isLocalMock = ap.id.startsWith('apr_local_');
      if (!isLocalMock || !approvalSourceByActor[ap.agentId]) {
        approvalSourceByActor[ap.agentId] = isLocalMock ? 'staged' : 'measured';
      }
    }
    const chips = buildExecutiveStatusChips({
      actors: snapshot.actors,
      telemetryChips: liveTelemetryChips,
      pendingApprovalsByActor: pendingByActor,
      approvalSourceByActor,
      thinkingAgentId: brainThinkingAgentId,
      locale,
    });
    ctrlRef.current?.setActorStatusChips(chips);
  }, [mooncrewMode, snapshot, approvals, liveTelemetryChips, brainThinkingAgentId, locale]);

  // Independent per-agent free-will scheduler: each executive follows their own nextThinkSec rhythm
  useEffect(() => {
    if (boardOffice || publicViewMode || snapshot?.autonomousRoamEnabled === false) return undefined;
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
  }, [boardOffice, publicViewMode, snapshot?.autonomousRoamEnabled, triggerAgentBrainThink]);

  // Shift desktop camera slightly rightward when left Actor Inspector is open so name tags stay unobstructed
  useEffect(() => {
    ctrlRef.current?.setInspectorOpen(Boolean(!hudHidden && !publicViewMode && selected));
  }, [hudHidden, publicViewMode, selected]);

  // Bind any dynamically loaded or switched `OfficePackManifest` 100% into the live canvas engine!
  useEffect(() => {
    ctrlRef.current?.applyOfficePack(pack);
  }, [pack]);

  useEffect(() => {
    ctrlRef.current?.setSolarHour(solarHour);
  }, [solarHour]);

  useEffect(() => {
    ctrlRef.current?.setWeather(weather, weatherLevel);
  }, [weather, weatherLevel]);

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
      pendingApprovals: officeStateRead === 'read' || officeStateRead === 'stale' ? countRealPending(approvals) : null,
      pendingCommands:
        officeStateRead === 'read' || officeStateRead === 'stale'
          ? commands.filter((c) => c.status === 'pending').length
          : null,
      integrationsRead: integrationsRead === 'read' || integrationsRead === 'stale',
      stateStale: officeStateRead === 'stale',
      integrationsStale: integrationsRead === 'stale',
      latestHeadline,
      integrations,
    });
  }, [pack.tenant.brandName, pack.tenant.accentHex, approvals, commands, latestHeadline, integrations, officeStateRead, integrationsRead]);

  // 1:1 Live Weather Sync driven by tenant's `OfficePackManifest` lat/lon
  useEffect(() => {
    let active = true;
    setLiveWeatherBadge(`${pack.tenant.cityNameKo} 날씨 확인 중`);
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
        const resolved = resolveSliceWeather(w.currentWeatherCode ?? w.weatherCode, {
          precipitationMm: w.currentPrecipitation,
          snowfallCm: w.currentSnowfall,
          intervalSec: w.currentIntervalSec,
          visibilityM: w.visibilityM,
          air: w.airQuality ?? null,
        });
        const temp = Math.round(w.currentTemp ?? w.tempC);
        setLiveWeatherBadge(
          formatLiveWeatherBadge({
            cityName: pack.tenant.cityNameKo,
            tempC: temp,
            condition: w.condition,
            weather: resolved.weather,
            level: resolved.level,
            air: w.airQuality ?? null,
          })
        );
        setWeather(resolved.weather);
        if (resolved.level !== null) setWeatherLevel(resolved.level);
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
    const readTok = readOfficeReadToken();
    const gen = tenantGenerationRef.current;
    const seq = ++probeSeqRef.current;
    setProbing(true);
    let readOk = false;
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
      if (gen !== tenantGenerationRef.current || seq !== probeSeqRef.current) {
        void res.body?.cancel();
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          integrations?: Record<string, LiveIntegrationStatus>;
        } | null;
        if (gen !== tenantGenerationRef.current || seq !== probeSeqRef.current) return;
        if (data?.ok && data.integrations) {
          readOk = true;
          setIntegrations(data.integrations);
          setIntegrationsRead('read');
          const checkSummary = summarizeIntegrationChecks(data.integrations);
          const checkText = formatIntegrationCheckSummary(checkSummary, locale);
          const waitingText = formatWaitingWorkItems(data.integrations, locale).join(' · ');
          setLatestHeadline(
            waitingText
              ? `${pack.tenant.brandName} · ${checkText} · 대기 작업: ${waitingText}`
              : `${pack.tenant.brandName} · ${checkText}`
          );
        }
      }
    } catch {
      // ignore offline probe error
    } finally {
      if (gen === tenantGenerationRef.current && seq === probeSeqRef.current) {
        if (!readOk) {
          setIntegrationsRead((prev) => (prev === 'read' || prev === 'stale' ? 'stale' : 'unread'));
          setLatestHeadline((prev) =>
            prev === '연동 상태를 읽는 중' ? '연동 상태를 읽지 못했어요. 의장 로그인 뒤에 보여요.' : prev
          );
        }
        setProbing(false);
        setInitialProbeDone(true);
      }
    }
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.githubRepo, pack.tenant.probeUrl, tenantGenerationRef, locale]);

  const loadRealProjectSnapshot = useCallback(
    async (forceRefresh = false) => {
      if (publicViewMode) return;
      const tenantId = pack.tenant.tenantId || 'invtry-hq';
      const readTok =
        readOfficeReadToken();
      const gen = tenantGenerationRef.current;
      const seq = ++snapshotSeqRef.current;
      setProjectRead((prev) => ({ ...projectReadForTenant(prev, tenantId), refreshing: true }));
      let snapshot: RealProjectSnapshotDto | undefined;
      try {
        const res = await fetch(
          `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/project/snapshot${forceRefresh ? '?refresh=1' : ''}`,
          {
            cache: 'no-store',
            headers: readTok ? { 'x-office-read-token': readTok } : undefined,
          }
        );
        if (gen !== tenantGenerationRef.current || seq !== snapshotSeqRef.current) {
          void res.body?.cancel();
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          snapshot?: RealProjectSnapshotDto;
          activityLog?: ExecutiveActivityRecord[];
        };
        if (gen !== tenantGenerationRef.current || seq !== snapshotSeqRef.current) return;
        if (data.ok) {
          snapshot = data.snapshot;
          if (Array.isArray(data.activityLog)) setActivityLog(data.activityLog);
        }
      } catch {
        // Keep last project snapshot if offline
      } finally {
        if (gen === tenantGenerationRef.current && seq === snapshotSeqRef.current) {
          setProjectRead((prev) => ({
            tenantId, snapshot: snapshot ?? projectReadForTenant(prev, tenantId).snapshot, refreshing: false,
          }));
        }
      }
    },
    [pack.tenant.tenantId, publicViewMode, tenantGenerationRef]
  );

  // Universal External Agent & App Bridge — Real-Time SSE Subscription + Tenant-Isolated State Hydration
  useEffect(() => {
    if (mooncrewMode) return undefined;
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const readTok = readOfficeReadToken();
    let closed = false;
    tenantGenerationRef.current += 1;
    let stateReadStatus: ReadState = 'pending';
    let lastReadRefused = false;
    let hydrateSeq = 0;
    let liveChanges = 0;
    let stateApplied = false;
    const shouldRetryStateRead = () =>
      !lastReadRefused &&
      (stateReadStatus === 'read' || stateReadStatus === 'stale' || stateReadStatus === 'unread');

    // Reset tenant-scoped telemetry immediately on tenant switch so external tenants never inherit iNVTRY metrics
    const switched = previousTenant.current !== tenantId;
    if (switched) {
      previousTenant.current = tenantId;
      s.setCommandInput('');
      s.setGlobalCommandInput('');
    }
    if (switched || (prevChairmanAuthedRef.current && !chairmanAuthenticated)) {
      setLatestHeadline('연동 상태를 읽는 중');
      s.setSyncNotice(null);
    }
    prevChairmanAuthedRef.current = chairmanAuthenticated;
    setBridgeConnected(false);
    setInitialProbeDone(false);
    setOfficeStateRead('pending');
    setIntegrationsRead('pending');
    setAllApprovals([]);
    setCommands([]);
    setCommandSending(false);
    setCommandFeedback(null);
    setGlobalCommandNotice(null);
    setActivityLog([]);
    setProbing(false);
    setSyncingApprovals(false);
    setIntegrations(
      createTenantDefaultIntegrations(
        pack.tenant.githubRepo || (tenantId === 'invtry-hq' ? 'RaymandooMoon/Ainventory' : `${tenantId}/workspace`),
        pack.tenant.probeUrl || (tenantId === 'invtry-hq' ? 'https://ainvtry.com/' : `https://${tenantId}.example/`)
      )
    );

    // Re-read on reconnect or a content-free nudge from the realtime room; only the first read replays events.
    type StateReadPayload = {
      ok?: boolean;
      approvals?: PendingApprovalItem[];
      commands?: QueuedCommandItem[];
      integrations?: Record<string, LiveIntegrationStatus>;
      activityLog?: ExecutiveActivityRecord[];
      events?: PlatformBridgeVisualEvent[];
      realtime?: boolean;
    };
    let lastHydrateAt = 0;
    const hydrateState = (retryCount = 0) => {
      const seq = ++hydrateSeq;
      const liveChangesAtStart = liveChanges;
      lastHydrateAt = Date.now();
      void fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/state`, {
        cache: 'no-store',
        headers: readTok ? { 'x-office-read-token': readTok } : undefined,
      })
        .then(async (r): Promise<{ refused: boolean; data: StateReadPayload | null } | null> => {
          if (!r.ok) return { refused: r.status === 401 || r.status === 403, data: null };
          const data = (await r.json().catch(() => null)) as StateReadPayload | null;
          return { refused: false, data };
        })
        .then((result) => {
          if (!result || closed || seq !== hydrateSeq) return;
          const { refused, data } = result;
          if (!data?.ok) {
            lastReadRefused = refused;
            stateReadStatus = stateReadStatus === 'read' || stateReadStatus === 'stale' ? 'stale' : 'unread';
            setOfficeStateRead((prev) => (prev === 'read' || prev === 'stale' ? 'stale' : 'unread'));
            setIntegrationsRead((prev) => (prev === 'read' ? 'stale' : prev));
            return;
          }
          lastReadRefused = false;
          if (liveChanges !== liveChangesAtStart) {
            // 읽는 사이 결재가 바뀌었으면 이 목록은 이미 옛것입니다. 적용하지 않고 다시 읽습니다.
            if (retryCount < 3) {
              hydrateState(retryCount + 1);
            } else {
              window.setTimeout(() => {
                if (!closed && seq === hydrateSeq) hydrateState();
              }, 2000);
            }
            return;
          }
          stateReadStatus = 'read';
          setOfficeStateRead('read');
          // 첫 읽기가 다른 읽기에 밀려도, 처음 적용되는 답에서 한 번은 실행합니다.
          const firstApplied = !stateApplied;
          stateApplied = true;
          if (firstApplied && data.realtime === true) switchToRoom();
          if (Array.isArray(data.approvals)) {
            // 이 화면에서만 만든 연습용 결재는 서버 목록에 없으므로 남겨 둡니다.
            const fromServer = data.approvals;
            setAllApprovals((prev) => [...prev.filter((a) => a.isSimulated && a.status === 'pending'), ...fromServer]);
          }
          if (Array.isArray(data.commands)) {
            setCommands(data.commands);
          }
          if (data.integrations) {
            setIntegrations((prev) => ({ ...prev, ...data.integrations }));
            setIntegrationsRead((prev) => (prev === 'stale' ? 'read' : prev));
          }
          if (Array.isArray(data.activityLog)) {
            setActivityLog(data.activityLog);
          }
          if (Array.isArray(data.events) && data.events.length > 0) {
            setLatestHeadline(`[${data.events[0].sourceApp || 'live'}] ${data.events[0].title}`);
            if (firstApplied) ctrlRef.current?.hydrateExternalEvents(data.events);
          }
        })
        .catch(() => {
          if (closed || seq !== hydrateSeq) return;
          lastReadRefused = false;
          stateReadStatus = stateReadStatus === 'read' || stateReadStatus === 'stale' ? 'stale' : 'unread';
          setOfficeStateRead((prev) => (prev === 'read' || prev === 'stale' ? 'stale' : 'unread'));
          setIntegrationsRead((prev) => (prev === 'read' ? 'stale' : prev));
        });
    };
    rehydrateStateRef.current = () => hydrateState();
    hydrateState();

    // Run 1 non-blocking initial live 6/6 infrastructure probe on mount / tenant switch
    void handleRunLiveProbe();

    const attach = (stream: OfficeEventStream) => {
      stream.addEventListener('office_nudge', () => {
        if (!closed) hydrateState();
      });
      stream.addEventListener('connected', (msg) => {
        if (closed) return;
        setBridgeConnected(true);
        if (shouldRetryStateRead()) {
          hydrateState();
        }
        try {
          const payload = JSON.parse(msg.data) as {
            integrations?: Record<string, LiveIntegrationStatus>;
          };
          if (payload.integrations) {
            setIntegrations((prev) => ({ ...prev, ...payload.integrations }));
          }
        } catch {
          // ignore
        }
      });
      stream.addEventListener('office_event', (msg) => {
        if (closed) return;
        try {
          const ev = JSON.parse(msg.data) as PlatformBridgeVisualEvent;
          setLatestHeadline(`[${ev.sourceApp || 'live'}] ${ev.title}`);
          ctrlRef.current?.handlePlatformBridgeEvent(ev);
          if (ev.action === 'ALERT' || ev.action === 'APPROVAL_REQUEST') {
            notifyIfEnabled(`${pack.tenant.brandName} · ${ev.sourceApp || 'LIVE'}`, ev.title);
            if (ev.sourceApp === 'github' || ev.sourceApp === 'gcp' || ev.sourceApp === 'cloudflare') {
              ctrlRef.current?.triggerRelayBriefing(ev.title, ev.sourceApp, 'self_reported');
            }
          }
        } catch {
          // ignore malformed SSE payload
        }
      });
      stream.addEventListener('approval_update', (msg) => {
        if (closed) return;
        try {
          const item = JSON.parse(msg.data) as PendingApprovalItem;
          liveChanges += 1;
          setAllApprovals((prev) => applyApprovalUpdate(prev, item));
          if (item.status === 'pending') {
            notifyIfEnabled(`${pack.tenant.brandName} · 결재 요청`, item.title);
          }
        } catch {
          // ignore
        }
      });
      stream.addEventListener('command_update', (msg) => {
        if (closed) return;
        try {
          const cmd = JSON.parse(msg.data) as QueuedCommandItem;
          liveChanges += 1;
          setCommands((prev) => [cmd, ...prev.filter((c) => c.id !== cmd.id)].slice(0, 20));
        } catch {
          // ignore
        }
      });
      stream.addEventListener('integration_update', (msg) => {
        if (closed) return;
        try {
          const item = JSON.parse(msg.data) as LiveIntegrationStatus;
          if (item?.id) {
            setIntegrations((prev) => ({ ...prev, [item.id]: item }));
          }
        } catch {
          // ignore
        }
      });
      stream.addEventListener('activity_log', (msg) => {
        if (closed) return;
        try {
          const entry = JSON.parse(msg.data) as ExecutiveActivityRecord;
          if (entry?.id) {
            setActivityLog((prev) => [entry, ...prev.filter((a) => a.id !== entry.id)].slice(0, 80));
          }
        } catch {
          // ignore
        }
      });
      stream.addEventListener('worker_status', (msg) => {
        if (closed) return;
        try {
          const ws = JSON.parse(msg.data) as WorkerStatusState;
          if (ws && typeof ws === 'object') {
            setWorkerStatus(ws);
          }
        } catch {
          // ignore
        }
      });
      stream.onerror = () => {
        if (closed) return;
        setBridgeConnected(false);
        // 스트림만 끊긴 것일 수 있습니다. /state를 다시 읽어 보고, 그것도 실패할 때만 옛 값으로 표시합니다.
        if (shouldRetryStateRead() && Date.now() - lastHydrateAt > 15_000) hydrateState();
      };
    };

    // SSE first, exactly as before; the read token is traded (in a header) for a single-use stream ticket,
    // so it never appears in a URL. When /state says the Durable Object room is set up, switch to it.
    let es: OfficeEventStream | null = null;
    const streamUrl = `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/stream`;
    function switchToRoom() {
      if (closed) return;
      es?.close();
      es = openOfficeLiveStream(tenantId, officeReadHeaders(readTok));
      attach(es);
    }
    try {
      es = openOfficeEventStream(streamUrl, officeReadHeaders(readTok));
      attach(es);
    } catch {
      // EventSource unavailable
    }

    // 스트림이 끊겨 있어도 결재가 막히지 않게, 1분 넘게 읽지 않았으면 다시 읽습니다. 로그인하지 않은 화면은 묻지 않습니다.
    const refreshTimer = window.setInterval(() => {
      if (!shouldRetryStateRead()) return;
      if (Date.now() - lastHydrateAt > 60_000) hydrateState();
    }, 20_000);

    return () => {
      closed = true;
      rehydrateStateRef.current = null;
      window.clearInterval(refreshTimer);
      es?.close();
    };
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.githubRepo, pack.tenant.probeUrl, handleRunLiveProbe, notifyIfEnabled, mooncrewMode, chairmanAuthenticated, tenantGenerationRef, rehydrateStateRef]);

  useEffect(() => {
    if (publicViewMode) return;
    void loadRealProjectSnapshot(false);
    const timer = window.setInterval(() => void loadRealProjectSnapshot(false), 30_000);
    return () => window.clearInterval(timer);
  }, [publicViewMode, loadRealProjectSnapshot]);

  return { handleRunLiveProbe, loadRealProjectSnapshot, mooncrew, showsDevBoard, devBoard };
}
