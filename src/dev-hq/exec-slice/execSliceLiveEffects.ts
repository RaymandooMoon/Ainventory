import { applyApprovalUpdate } from './execSliceCommandActions.ts';
import { parseProjectSnapshotResponse, projectReadForTenant, settleProjectRead, type ProjectSnapshotPayload } from './liveProjectMonitor.ts';
import { useDevLiveBoard } from './useDevLiveBoard.ts';
import type { BoardOffice } from './devLiveBoardModel.ts';
import { buildOledWarRoomTelemetry, isCoffeeBarLockedByBoardActors } from './execSandboxGuard.ts';
import { useMooncrewOfficeSource } from './useMooncrewOfficeSource.ts';
import { agentBrainsReadRequest, officeReadHeaders, readOfficeReadToken, workerStatusReadRequest } from './officeReadToken.ts';
import { openOfficeEventStream, type OfficeEventStream } from './officeEventStream.ts';
import { openOfficeLiveStream } from './officeLiveStream.ts';
import { useCallback, useEffect, useRef } from 'react';
import '../devHq.css';
import './execSuiteSlice.css';
import { formatCityName, startLiveWeatherSync } from './liveWeatherSync.ts';
import { type DeskPropId, type ExecId } from './execSuiteSceneData.ts';
import { mountExecSuiteSlice, type PlatformBridgeVisualEvent } from './execSuiteRenderer.ts';
import type { HqAgentSourceKind } from '../../shared/hqAgentEvent.ts';
import type { DevHqLiveOperationsDto, DevHqLiveTaskDto, DevHqLocale } from '../devHqTypes.ts';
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
} from './execSliceShared.ts';
import {
  countRealPending,
  formatIntegrationCheckSummary,
  formatWaitingWorkItems,
  summarizeIntegrationChecks,
  type ReadState,
} from './sourcedCount.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';

/** For the public view: the read link's token alone opens the door, never the operator's sign-in cookie. */
const fetchSignedOut: typeof fetch = (input, init) => fetch(input, { ...init, credentials: 'omit' });

const EMPTY_LIVE_OPS_TASKS: {
  readonly activeTasks: readonly DevHqLiveTaskDto[];
  readonly recentCompletedTasks: readonly DevHqLiveTaskDto[];
  readonly loadError: boolean;
  readonly lastCheckedIso: string | null;
} = {
  activeTasks: [],
  recentCompletedTasks: [],
  loadError: false,
  lastCheckedIso: null,
};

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
    mooncrewMode, mooncrewBasePack, setPack, resetThinkingState,
  } = s;

  const probeSeqRef = useRef<number>(0);
  const snapshotSeqRef = useRef<number>(0);
  const brainReadGenRef = useRef<number>(0);
  const localHeadlineLoadingRef = useRef<boolean>(true);
  const headlineLoadingRef = s.headlineLoadingRef ?? localHeadlineLoadingRef;
  const publicNoTokenRef = useRef<boolean>(false);
  const appliedDevStateRef = useRef<boolean>(false);
  const prevChairmanAuthedRef = useRef(chairmanAuthenticated);
  const previousTenant = useRef(pack.tenant.tenantId || 'invtry-hq');
  const mooncrewModeRef = useRef(mooncrewMode);
  const publicViewModeRef = useRef(publicViewMode);
  const boardOfficeRef = useRef<BoardOffice | null>(null);
  mooncrewModeRef.current = mooncrewMode;
  publicViewModeRef.current = publicViewMode;
  const notifyIfEnabledRef = useRef(notifyIfEnabled);
  useEffect(() => { notifyIfEnabledRef.current = notifyIfEnabled; }, [notifyIfEnabled]);

  const locale: DevHqLocale = new URLSearchParams(window.location.search).get('lang') === 'en' ? 'en' : 'ko';
  const mooncrew = useMooncrewOfficeSource({ enabled: mooncrewMode, basePack: mooncrewBasePack, ctrlRef, setPack, setLatestHeadline, locale });
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctrl = mountExecSuiteSlice(canvas, {
      locale,
      initialRoomId: activeRoomId,
      initialHour: solarHour,
      initialWeather: weather,
      initialWeatherLevel: weatherLevel,
      officePack: pack,
      interactivePropsEnabled: !publicViewModeRef.current && !mooncrewModeRef.current,
      interactiveZonesEnabled: !publicViewModeRef.current && !mooncrewModeRef.current,
      onSelectActor: (a) => setSelected(a),
      onClickDeskProp: (_actorId: ExecId, prop: DeskPropId) => {
        if (mooncrewModeRef.current || publicViewModeRef.current) return;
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
          setSpatialToast(
            nextClosed
              ? (locale === 'en' ? 'Curtains closed.' : '창문 커튼을 닫았어요.')
              : (locale === 'en' ? 'Curtains opened.' : '창문 커튼을 열었어요.')
          );
        } else if (zone === 'coffee-bar') {
          if (isCoffeeBarLockedByBoardActors(ctrlRef.current?.getSnapshot().actors, boardOfficeRef.current)) {
            setSpatialToast(
              locale === 'en'
                ? 'Coffee break paused while the board is moving executives.'
                : '현황판이 임원을 움직이는 중이라 커피바 이동을 멈췄어요.'
            );
          } else {
            ctrlRef.current?.triggerAppEvent('espresso-break');
            ctrlRef.current?.focusPreset('ESPRESSO');
            setSpatialToast(locale === 'en' ? 'Started a coffee break.' : '커피바 휴식을 시작했어요.');
          }
        } else if (zone === 'oled-wall') {
          if (mooncrewModeRef.current || publicViewModeRef.current) return;
          setRightDrawer('monitor');
          setSpatialToast(locale === 'en' ? 'Monitor opened.' : '모니터를 열었어요.');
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
  boardOfficeRef.current = boardOffice;
  useEffect(() => {
    ctrlRef.current?.setBoardOffice(boardOffice, devBoard.speech, devBoard.copy.more);
  }, [ctrlRef, boardOffice, devBoard.speech, devBoard.copy.more, triggerAgentBrainThink]);

  // Fetch per-agent LLM Brain profiles + subscription OAuth worker status per company and access scope
  useEffect(() => {
    const gen = ++brainReadGenRef.current;
    const controller = new AbortController();
    let cancelled = false;
    const isCurrent = () =>
      !cancelled && !controller.signal.aborted && gen === brainReadGenRef.current;
    setBrainModels([]);
    setAgentBrainProfiles({});
    setWorkerStatus(null);
    if (mooncrewMode) {
      return () => {
        cancelled = true;
        brainReadGenRef.current += 1;
        controller.abort();
      };
    }
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const loadBrainsAndWorker = () => {
      const [brainsUrl, brainsInit] = agentBrainsReadRequest(tenantId);
      void fetch(brainsUrl, { ...brainsInit, signal: controller.signal })
        .then((r) => {
          if (!isCurrent()) {
            void r.body?.cancel();
            return null;
          }
          return r.ok ? r.json() : null;
        })
        .then(
          (
            data: {
              ok?: boolean;
              models?: AgentBrainModelOption[];
              profiles?: Record<string, AgentBrainProfileState>;
              workerStatus?: WorkerStatusState;
            } | null
          ) => {
            if (!isCurrent() || !data?.ok) return;
            setBrainModels(Array.isArray(data.models) ? data.models : []);
            setAgentBrainProfiles(
              data.profiles && typeof data.profiles === 'object' && !Array.isArray(data.profiles)
                ? { ...data.profiles }
                : {}
            );
            setWorkerStatus(
              data.workerStatus && typeof data.workerStatus === 'object'
                ? data.workerStatus
                : null
            );
          }
        )
        .catch(() => {});
    };
    loadBrainsAndWorker();
    const timer = window.setInterval(() => {
      if (!isCurrent()) return;
      const [workerUrl, workerInit] = workerStatusReadRequest(tenantId);
      void fetch(workerUrl, { ...workerInit, signal: controller.signal })
        .then((r) => {
          if (!isCurrent()) {
            void r.body?.cancel();
            return null;
          }
          return r.ok ? r.json() : null;
        })
        .then((data: { ok?: boolean; workerStatus?: WorkerStatusState } | null) => {
          if (!isCurrent() || !data?.ok || !data.workerStatus) return;
          setWorkerStatus(data.workerStatus);
        })
        .catch(() => {});
    }, 30_000);
    return () => {
      cancelled = true;
      brainReadGenRef.current += 1;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [pack.tenant.tenantId, mooncrewMode, chairmanAuthenticated]);

  // Track A: every company but Mooncrew learns from here whether an operator is signed in;
  // the board's tasks and telemetry are applied only on our own company's board
  useEffect(() => {
    if (mooncrewMode) {
      setChairmanAuthenticated(false);
    }
    const clearAppliedDevState = () => {
      setLiveOpsTasks(EMPTY_LIVE_OPS_TASKS);
      setLiveTelemetryChips({});
      if (appliedDevStateRef.current) {
        appliedDevStateRef.current = false;
        ctrlRef.current?.setActorStatusChips({});
      }
    };
    if (!showsDevBoard) clearAppliedDevState();
    if (mooncrewMode) return undefined;
    let cancelled = false;
    const pollGuard = createLatestPollGuard();
    let lastCheckedIso: string | null = null;
    const applyStaleState = (checkedIso: string | null) => {
      if (!showsDevBoard) return;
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
        if (cancelled || !pollGuard.isCurrent(token)) {
          void res.body?.cancel();
          return;
        }
        if (res.status === 401 || res.status === 403) {
          // A refusal is a sign-out, unlike no answer
          lastCheckedIso = null;
          setChairmanAuthenticated(false);
          clearAppliedDevState();
          return;
        }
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
        if (authed) brainAutoDisabledRef.current = false;
        // The server already leaves out what a visitor who is not signed in may not see
        if (!showsDevBoard) return;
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
        appliedDevStateRef.current = true;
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
      clearAppliedDevState();
    };
  }, [mooncrewMode, showsDevBoard, locale, setChairmanAuthenticated, setLiveTelemetryChips, setLiveOpsTasks, brainAutoDisabledRef]);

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
    const interactive = !publicViewMode && !mooncrewMode;
    ctrlRef.current?.setInteractiveMode({ props: interactive, zones: interactive });
  }, [hudHidden, publicViewMode, mooncrewMode, selected]);

  // Bind any dynamically loaded or switched `OfficePackManifest` 100% into the live canvas engine!
  const sceneAccessScope = mooncrewMode
    ? 'mooncrew'
    : `${pack.tenant.tenantId || 'invtry-hq'}:${publicViewMode ? 'public' : chairmanAuthenticated ? 'operator' : 'viewer'}`;
  useEffect(() => {
    ctrlRef.current?.applyOfficePack(pack, sceneAccessScope);
  }, [pack, sceneAccessScope]);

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

  // Sync live telemetry (iNVTRY 6 systems or Mooncrew AI roster) into the Boardroom OLED wall
  useEffect(() => {
    ctrlRef.current?.setOledTelemetry(
      buildOledWarRoomTelemetry({
        tenantId: pack.tenant.tenantId || 'invtry-hq',
        locale,
        brandName: pack.tenant.brandName,
        accentHex: pack.tenant.accentHex,
        pendingApprovals: officeStateRead === 'read' || officeStateRead === 'stale' ? countRealPending(approvals) : null,
        pendingCommands:
          officeStateRead === 'read' || officeStateRead === 'stale'
            ? commands.filter((c) => c.status === 'pending').length
            : null,
        officeStateRead,
        integrationsRead,
        latestHeadline,
        integrations,
        mooncrewOffice: mooncrew.office,
      })
    );
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.accentHex, locale, approvals, commands, latestHeadline, integrations, officeStateRead, integrationsRead, mooncrew.office]);

  // 1:1 Live Weather Sync driven by tenant's `OfficePackManifest` lat/lon
  useEffect(
    () =>
      startLiveWeatherSync({
        cityKey: pack.tenant.cityKey,
        cityName: formatCityName(pack.tenant.cityKey, pack.tenant.cityNameKo, locale),
        lat: pack.tenant.lat,
        lon: pack.tenant.lon,
        locale,
        onBadge: setLiveWeatherBadge,
        onWeather: (nextWeather, nextLevel) => {
          setWeather(nextWeather);
          if (nextLevel !== null) setWeatherLevel(nextLevel);
        },
      }),
    [pack.tenant.cityKey, pack.tenant.cityNameKo, pack.tenant.lat, pack.tenant.lon, locale]
  );

  // Live 6/6 Infrastructure Probe (Strictly Tenant-Isolated Repo & Probe URL)
  const handleRunLiveProbe = useCallback(async () => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const readTok = readOfficeReadToken();
    const gen = tenantGenerationRef.current;
    const seq = ++probeSeqRef.current;
    setProbing(true);
    let readOk = false;
    try {
      const read = publicViewMode ? fetchSignedOut : fetch;
      const res = await read(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/telemetry/live-probe`, {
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
          headlineLoadingRef.current = false;
          setLatestHeadline(
            waitingText
              ? `${pack.tenant.brandName} · ${checkText} · ${locale === 'en' ? 'Waiting: ' : '대기 작업: '}${waitingText}`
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
          if (headlineLoadingRef.current) {
            headlineLoadingRef.current = false;
            setLatestHeadline(
              locale === 'en'
                ? 'Could not read connector status. Available after Chairman sign-in.'
                : '연동 상태를 읽지 못했어요. 의장 로그인 뒤에 보여요.'
            );
          }
        }
        setProbing(false);
        setInitialProbeDone(true);
      }
    }
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.githubRepo, pack.tenant.probeUrl, publicViewMode, tenantGenerationRef, locale]);

  const loadRealProjectSnapshot = useCallback(
    async (forceRefresh = false) => {
      if (publicViewMode) return;
      const tenantId = pack.tenant.tenantId || 'invtry-hq';
      const readTok = readOfficeReadToken();
      const gen = tenantGenerationRef.current;
      const seq = ++snapshotSeqRef.current;
      setProjectRead((prev) => ({ ...projectReadForTenant(prev, tenantId), refreshing: true }));
      let snapshot: RealProjectSnapshotDto | null = null;
      try {
        const res = await fetch(
          `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/project/snapshot${forceRefresh ? '?refresh=1' : ''}`,
          { cache: 'no-store', headers: readTok ? { 'x-office-read-token': readTok } : undefined }
        );
        if (gen !== tenantGenerationRef.current || seq !== snapshotSeqRef.current) {
          void res.body?.cancel();
          return;
        }
        if (!res.ok) return;
        const parsed = parseProjectSnapshotResponse(tenantId, (await res.json()) as ProjectSnapshotPayload);
        if (gen !== tenantGenerationRef.current || seq !== snapshotSeqRef.current || !parsed.matched) return;
        snapshot = parsed.snapshot;
        if (parsed.activityLog) setActivityLog(parsed.activityLog);
      } catch {
        snapshot = null;
      } finally {
        if (gen === tenantGenerationRef.current && seq === snapshotSeqRef.current) {
          setProjectRead(settleProjectRead(tenantId, snapshot));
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
    const fetchImpl = publicViewMode ? fetchSignedOut : fetch;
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
    const signedOut = prevChairmanAuthedRef.current && !chairmanAuthenticated;
    if (switched) {
      previousTenant.current = tenantId;
      s.setCommandInput('');
      s.setGlobalCommandInput('');
    }
    resetThinkingState(switched || signedOut);
    const leavingPublicNoToken = publicNoTokenRef.current && !(publicViewMode && !readTok);
    if (switched || signedOut || leavingPublicNoToken) {
      publicNoTokenRef.current = false;
      headlineLoadingRef.current = true;
      setLatestHeadline(locale === 'en' ? 'Loading connector status' : '연동 상태를 읽는 중');
    }
    if (switched || signedOut) {
      s.setSyncNotice(null);
      setProjectRead(null);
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
        pack.tenant.probeUrl || (tenantId === 'invtry-hq' ? 'https://ainvtry.com/' : `https://${tenantId}.example/`),
        locale,
      )
    );

    // The public view shows what a visitor sees, so a signed-in operator's records and stream stay out of it.
    if (publicViewMode && !readTok) {
      publicNoTokenRef.current = true;
      headlineLoadingRef.current = false;
      setLatestHeadline(
        locale === 'en'
          ? 'Could not read connector status. Available after Chairman sign-in.'
          : '연동 상태를 읽지 못했어요. 의장 로그인 뒤에 보여요.'
      );
      setInitialProbeDone(true);
      setOfficeStateRead('unread');
      setIntegrationsRead('unread');
      return () => {
        closed = true;
      };
    }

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
      void fetchImpl(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/state`, {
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
            headlineLoadingRef.current = false;
            setLatestHeadline(`[${data.events[0].sourceApp || (locale === 'en' ? 'Event' : '이벤트')}] ${data.events[0].title}`);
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
          headlineLoadingRef.current = false;
          setLatestHeadline(`[${ev.sourceApp || 'live'}] ${ev.title}`);
          ctrlRef.current?.handlePlatformBridgeEvent(ev);
          if (ev.action === 'ALERT' || ev.action === 'APPROVAL_REQUEST') {
            notifyIfEnabledRef.current(`${pack.tenant.brandName} · ${ev.sourceApp || 'LIVE'}`, ev.title);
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
            notifyIfEnabledRef.current(
              `${pack.tenant.brandName} · ${locale === 'en' ? 'Approval request' : '결재 요청'}`,
              item.title
            );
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
      es = openOfficeLiveStream(tenantId, officeReadHeaders(readTok), { fetchImpl });
      attach(es);
    }
    try {
      es = openOfficeEventStream(streamUrl, officeReadHeaders(readTok), { fetchImpl });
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
  }, [pack.tenant.tenantId, pack.tenant.brandName, pack.tenant.githubRepo, pack.tenant.probeUrl, locale, handleRunLiveProbe, mooncrewMode, publicViewMode, chairmanAuthenticated, tenantGenerationRef, rehydrateStateRef, resetThinkingState]);

  useEffect(() => {
    if (publicViewMode) return;
    void loadRealProjectSnapshot(false);
    const timer = window.setInterval(() => void loadRealProjectSnapshot(false), 30_000);
    return () => window.clearInterval(timer);
  }, [publicViewMode, loadRealProjectSnapshot, chairmanAuthenticated]);

  return { handleRunLiveProbe, loadRealProjectSnapshot, mooncrew, showsDevBoard, devBoard };
}
