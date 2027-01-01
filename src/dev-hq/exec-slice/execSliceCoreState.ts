import { buildMooncrewOfficePack, isMooncrewOfficeSource } from './mooncrewOfficeBridge.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../devHq.css';
import './execSuiteSlice.css';
import { createDefaultInvtryOfficePack } from '../../office-platform/defaultInvtryPack.ts';
import {
  loadOfficePackFromUrl,
  validateOfficePackManifest,
  type OfficePackManifest,
} from '../../office-platform/officePackSchema.ts';
import type { RoomId } from './boardroomSceneData.ts';
import type { ExternalBrainDecision, SliceWeatherKind, SliceWeatherLevel } from './execAutonomousLife.ts';
import type { DevHqLiveTaskDto } from '../devHqTypes.ts';
import type { ActorStatusChip } from './execSuiteTypes.ts';
import {
  type ExecLiveActorState,
  type ExecSuiteController,
  type ExecSuiteSnapshot,
  type LightsMode,
  type SliceCameraPreset,
} from './execSuiteRenderer.ts';
import type { LiveIntegrationStatus } from './officeCanvasOverlays.ts';
import { type PendingApprovalItem } from './ApprovalCommandInboxDrawer.tsx';
import { type QueuedCommandItem } from './OfficeIntegrationsDrawer.tsx';
import { getOfficeSkin, OFFICE_SKIN_STORAGE_KEY, type OfficeSkinId } from './officeSkins.ts';
import { projectReadForTenant, type ProjectRead } from './liveProjectMonitor.ts';
import { type ExecutiveActivityRecord } from './LiveProjectMonitorDrawer.tsx';
import {
  isCurrentKeyedRequest,
  isCurrentSingleFlightRequest,
  shouldDisableAutoBrainPolling,
  startKeyedRequest,
  startSingleFlightRequest,
} from './execBrainGuard.ts';
import { readOfficeReadToken } from './officeReadToken.ts';
import { countRealPending, type ReadState } from './sourcedCount.ts';
import {
  EXEC_CASTING_STORAGE_KEY,
  applyExecutiveCastingToPack,
  buildInitialExecutiveSlots,
  readSavedExecutiveCasting,
  saveExecutiveCasting,
  type CastingSlot,
} from '../../hq/studio/avatarCastingModel.ts';
import {
  type AgentBrainModelOption,
  type AgentBrainProfileState,
  DEFAULT_BRAIN_MODELS,
  DEFAULT_BRAIN_PROFILES,
  STUDIO_PREVIEW_STORAGE_KEY,
  type WorkerStatusState,
  createTenantDefaultIntegrations,
} from './execSliceShared.ts';

/** The line beside a command box after sending. `failed`: the order was not accepted. */
export interface CommandNotice {
  readonly text: string;
  readonly failed?: boolean;
}

/** Page state, pack/skin loading and agent-brain callbacks. */
export function useSliceCoreState() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctrlRef = useRef<ExecSuiteController | null>(null);
  const tenantGenerationRef = useRef<number>(0);
  const rehydrateStateRef = useRef<(() => void) | null>(null);
  /** 답을 기다리는 결재. 두 번 눌러도 한 번만 보냅니다. */
  const decidingApprovalRef = useRef<string | null>(null);

  // `?source=mooncrew`: a Mooncrew customer's workspace replaces the iNVTRY executives (see useMooncrewOfficeSource).
  const [mooncrewMode] = useState<boolean>(() => isMooncrewOfficeSource(window.location.search));
  const [mooncrewBasePack] = useState<OfficePackManifest>(createDefaultInvtryOfficePack);
  const [pack, setPack] = useState<OfficePackManifest>(() =>
    mooncrewMode
      ? buildMooncrewOfficePack(mooncrewBasePack, { workspaceId: 'loading', agents: [] }, new Date(0))
      : createDefaultInvtryOfficePack()
  );
  const [activePackKey, setActivePackKey] = useState<string>('invtry');
  const [activeRoomId, setActiveRoomId] = useState<RoomId>(() => {
    const rm = new URLSearchParams(window.location.search).get('room');
    return rm === 'boardroom' || rm === 'boardroom-suite' ? 'boardroom-suite' : 'exec-suite';
  });
  const [solarHour, setSolarHour] = useState<number>(21.0);
  const [weather, setWeather] = useState<SliceWeatherKind>('clear');
  const [weatherLevel, setWeatherLevel] = useState<SliceWeatherLevel>(2);
  const isEn = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('lang') === 'en';
  const [liveWeatherBadge, setLiveWeatherBadge] = useState<string>(isEn ? 'Checking weather' : '날씨 확인 중');
  const [curtainsClosed, setCurtainsClosed] = useState<boolean>(false);
  const [lightsMode, setLightsMode] = useState<LightsMode>('auto');
  const [preset, setPreset] = useState<SliceCameraPreset>('ALL');
  const [showWalkmask, setShowWalkmask] = useState<boolean>(false);
  const [rightDrawer, setRightDrawer] = useState<'none' | 'integrations' | 'inbox' | 'logs' | 'saas' | 'monitor'>('none');
  const [inboxInitialTab, setInboxInitialTab] = useState<'approvals' | 'commands'>('approvals');
  const [hudHidden, setHudHidden] = useState<boolean>(false);
  const [ainTalkOpen, setAinTalkOpen] = useState<boolean>(false);
  const [castingStudioOpen, setCastingStudioOpen] = useState<boolean>(false);
  const [chairmanAuthenticated, setChairmanAuthenticated] = useState<boolean>(false);
  const [liveTelemetryChips, setLiveTelemetryChips] = useState<Readonly<Record<string, ActorStatusChip>>>({});
  const [liveOpsTasks, setLiveOpsTasks] = useState<{
    readonly activeTasks: readonly DevHqLiveTaskDto[];
    readonly recentCompletedTasks: readonly DevHqLiveTaskDto[];
    readonly loadError: boolean;
    readonly lastCheckedIso: string | null;
  }>({ activeTasks: [], recentCompletedTasks: [], loadError: false, lastCheckedIso: null });
  const [sourceKeyOpen, setSourceKeyOpen] = useState<boolean>(false);
  const [spatialToast, setSpatialToast] = useState<string | null>(null);
  const [projectRead, setProjectRead] = useState<ProjectRead | null>(null);
  const { snapshot: projectSnapshot, refreshing: projectRefreshing } =
    projectReadForTenant(projectRead, pack.tenant.tenantId || 'invtry-hq');
  const [activityLog, setActivityLog] = useState<ExecutiveActivityRecord[]>([]);
  const [missionStripCollapsed, setMissionStripCollapsed] = useState<boolean>(() => {
    return typeof window !== 'undefined' && window.innerWidth < 960;
  });
  const [publicViewMode, setPublicViewModeRaw] = useState<boolean>(() => {
    return new URLSearchParams(window.location.search).get('view') === 'public' || isMooncrewOfficeSource(window.location.search);
  });
  // Mooncrew customers never get the operator HUD: it drives iNVTRY's own office-platform tenant.
  const setPublicViewMode = useCallback(
    (next: boolean) => {
      if (!mooncrewMode) setPublicViewModeRaw(next);
    },
    [mooncrewMode]
  );
  const [officeSkinId, setOfficeSkinId] = useState<OfficeSkinId>(() => {
    try {
      const saved = window.localStorage.getItem(OFFICE_SKIN_STORAGE_KEY);
      return getOfficeSkin(saved).id;
    } catch {
      return 'apple-mono';
    }
  });
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(false);
  const [sandboxMode, setSandboxMode] = useState<boolean>(() => {
    return new URLSearchParams(window.location.search).get('mode') === 'sandbox';
  });
  const [selected, setSelected] = useState<ExecLiveActorState | null>(null);
  const [snapshot, setSnapshot] = useState<ExecSuiteSnapshot | null>(null);
  const [bridgeConnected, setBridgeConnected] = useState<boolean>(false);
  const [allApprovals, setAllApprovals] = useState<PendingApprovalItem[]>([]);
  const [officeStateRead, setOfficeStateRead] = useState<ReadState>('pending');
  const [approvalHighlight, setApprovalHighlight] = useState<boolean>(false);
  const [commands, setCommands] = useState<QueuedCommandItem[]>([]);
  const [integrations, setIntegrations] = useState<Record<string, LiveIntegrationStatus>>(() =>
    createTenantDefaultIntegrations(undefined, undefined, isEn ? 'en' : 'ko')
  );
  const [integrationsRead, setIntegrationsRead] = useState<ReadState>('pending');
  const [initialProbeDone, setInitialProbeDone] = useState<boolean>(false);
  const [latestHeadline, setLatestHeadline] = useState<string>(() =>
    isMooncrewOfficeSource(window.location.search)
      ? (isEn ? 'Loading AI crew status' : 'AI 동료 상태를 읽는 중')
      : (isEn ? 'Loading connector status' : '연동 상태를 읽는 중')
  );
  const headlineLoadingRef = useRef<boolean>(true);
  const [probing, setProbing] = useState<boolean>(false);
  const [syncingApprovals, setSyncingApprovals] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [commandInput, setCommandInput] = useState<string>('');
  const [commandSending, setCommandSending] = useState<boolean>(false);
  const [commandFeedback, setCommandFeedback] = useState<CommandNotice | null>(null);
  const [globalCommandInput, setGlobalCommandInput] = useState<string>('');
  const [globalCommandNotice, setGlobalCommandNotice] = useState<CommandNotice | null>(null);
  const [brainModels, setBrainModels] = useState<readonly AgentBrainModelOption[]>(DEFAULT_BRAIN_MODELS);
  const [agentBrainProfiles, setAgentBrainProfiles] =
    useState<Record<string, AgentBrainProfileState>>(DEFAULT_BRAIN_PROFILES);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatusState | null>(null);
  const [brainThinkingAgentId, setBrainThinkingAgentId] = useState<string | null>(null);
  const [brainErrorByAgent, setBrainErrorByAgent] = useState<Record<string, string | null>>({});
  const [lastBrainBanner, setLastBrainBanner] = useState<string>('');

  const latestThinkContextRef = useRef<{
    tenantId: string;
    brandName: string;
    solarHour: number;
    weather: SliceWeatherKind;
    curtainsClosed: boolean;
    integrations: Record<string, LiveIntegrationStatus>;
    profiles: Record<string, AgentBrainProfileState>;
    publicViewMode: boolean;
  }>({
    tenantId: 'invtry-hq',
    brandName: 'iNVTRY',
    solarHour: 21.0,
    weather: 'clear',
    curtainsClosed: false,
    integrations: {},
    profiles: DEFAULT_BRAIN_PROFILES,
    publicViewMode: false,
  });

  latestThinkContextRef.current = {
    tenantId: pack.tenant.tenantId || 'invtry-hq',
    brandName: pack.tenant.brandName,
    solarHour,
    weather,
    curtainsClosed,
    integrations,
    profiles: agentBrainProfiles,
    publicViewMode,
  };

  const approvals = useMemo(() => allApprovals.filter((a) => a.status === 'pending'), [allApprovals]);
  const activeSkin = useMemo(() => getOfficeSkin(officeSkinId), [officeSkinId]);

  const handleSelectOfficeSkin = useCallback((nextSkin: OfficeSkinId) => {
    setOfficeSkinId(nextSkin);
    try {
      window.localStorage.setItem(OFFICE_SKIN_STORAGE_KEY, nextSkin);
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const toggleRightDrawer = useCallback(
    (next: 'integrations' | 'inbox' | 'logs' | 'saas' | 'monitor', tab?: 'approvals' | 'commands') => {
      if (tab) setInboxInitialTab(tab);
      setRightDrawer((prev) => {
        const opening = prev !== next || Boolean(tab && prev === 'inbox');
        const target = prev === next && !tab ? 'none' : next;
        if (opening && typeof window !== 'undefined' && window.innerWidth < 1280) {
          setSelected(null);
        }
        return target;
      });
    },
    []
  );

  const loadPackByKeyOrUrl = useCallback(async (key: string, url: string) => {
    try {
      const loaded = await loadOfficePackFromUrl(url);
      if (key === 'invtry') {
        const saved = readSavedExecutiveCasting();
        const savedKeys = Object.keys(saved);
        if (savedKeys.length > 0) {
          const slots = buildInitialExecutiveSlots(loaded).map((slot) =>
            slot.agentId && saved[slot.agentId] ? { ...slot, character: saved[slot.agentId] } : slot
          );
          setPack(applyExecutiveCastingToPack(loaded, slots));
          setActivePackKey(key);
          return;
        }
      }
      setPack(loaded);
      setActivePackKey(key);
    } catch {
      // Keep current pack on offline preview
    }
  }, []);

  const handleApplyExecutiveCasting = useCallback((slots: readonly CastingSlot[]) => {
    setPack((prev) => applyExecutiveCastingToPack(prev, slots));
    saveExecutiveCasting(slots);
  }, []);

  const handleResetExecutiveCasting = useCallback(() => {
    try {
      window.localStorage.removeItem(EXEC_CASTING_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setPack(createDefaultInvtryOfficePack());
    setCastingStudioOpen(false);
  }, []);

  // Load White-Label `OfficePackManifest` dynamically (`?tenant=<id>`, `?pack=studio`, `?pack=acme`, or JSON path)
  useEffect(() => {
    if (mooncrewMode) return;
    const params = new URLSearchParams(window.location.search);
    const tenantParam = params.get('tenant')?.trim().toLowerCase();
    const readTokenParam = readOfficeReadToken();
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
  }, [loadPackByKeyOrUrl, mooncrewMode]);

  // Dynamic <title> synchronization with active brandName + pending approval badge `(N)`!
  useEffect(() => {
    const tagline = isEn && pack.tenant.taglineEn ? pack.tenant.taglineEn : pack.tenant.taglineKo;
    const baseTitle = `${pack.tenant.brandName} · ${tagline}`;
    const realPending = countRealPending(approvals);
    document.title =
      (officeStateRead === 'read' || officeStateRead === 'stale') && realPending > 0
        ? `(${realPending}) ${baseTitle}`
        : baseTitle;
  }, [isEn, pack.tenant.brandName, pack.tenant.taglineKo, pack.tenant.taglineEn, approvals, officeStateRead]);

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
            setAinTalkOpen(false);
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

  const nextThinkAtByAgentRef = useRef<Record<string, number>>({});
  const thinkingLockRef = useRef<boolean>(false);
  const thinkSeqRef = useRef<number>(0);
  const brainUpdateSeqByAgentRef = useRef<Record<string, number>>({});
  const brainAutoDisabledRef = useRef<boolean>(false);

  const resetThinkingState = useCallback((clearBannerAndErrors = false) => {
    thinkSeqRef.current += 1;
    thinkingLockRef.current = false;
    setBrainThinkingAgentId(null);
    ctrlRef.current?.setThinkingAgent(null);
    if (clearBannerAndErrors) {
      setBrainErrorByAgent({});
      setLastBrainBanner('');
    }
  }, []);

  const prevChairmanAuthedRef = useRef<boolean>(chairmanAuthenticated);
  useEffect(() => {
    const signedOut = prevChairmanAuthedRef.current && !chairmanAuthenticated;
    prevChairmanAuthedRef.current = chairmanAuthenticated;
    if (signedOut) {
      tenantGenerationRef.current += 1;
      resetThinkingState(true);
    }
  }, [chairmanAuthenticated, resetThinkingState]);

  const triggerAgentBrainThink = useCallback(async (agentId: string) => {
    if (thinkingLockRef.current) return;
    const ctxNow = latestThinkContextRef.current;
    const snap = ctrlRef.current?.getSnapshot();
    const selfActor = snap?.actors.find((a) => a.id === agentId);
    if (!snap || !selfActor) return;

    const owner = startSingleFlightRequest(tenantGenerationRef.current, thinkSeqRef);
    const isCurrent = () =>
      isCurrentSingleFlightRequest(owner, tenantGenerationRef.current, thinkSeqRef.current);
    const profile = ctxNow.profiles[agentId];
    thinkingLockRef.current = true;
    setBrainThinkingAgentId(agentId);
    ctrlRef.current?.setThinkingAgent(agentId);
    setBrainErrorByAgent((prev) => ({ ...prev, [agentId]: null }));
    try {
      const peers = snap.actors
        .filter((a) => a.id !== agentId)
        .map((a) => ({
          id: a.id,
          nickname: a.nickname,
          role: a.roleBadge,
          roomId: a.roomId,
          activity: a.activity,
          u: a.u,
          v: a.v,
        }));
      const res = await fetch(
        `/api/office-platform/v1/tenants/${encodeURIComponent(ctxNow.tenantId)}/agents/${encodeURIComponent(agentId)}/think`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brandName: ctxNow.brandName,
            roomId: selfActor.roomId,
            solarHour: ctxNow.solarHour,
            weather: ctxNow.weather,
            curtainsClosed: ctxNow.curtainsClosed,
            selfState: {
              activity: selfActor.activity,
              u: selfActor.u,
              v: selfActor.v,
              workIntensity: selfActor.workIntensity,
              caffeineNeed: selfActor.caffeineNeed,
              fatigue: selfActor.fatigue,
              deskState: selfActor.deskState,
              hasCoffeeOnDesk: selfActor.hasCoffeeOnDesk,
            },
            peers,
            integrations: ctxNow.integrations,
            modelId: profile?.modelId,
          }),
        }
      );
      if (!isCurrent()) {
        void res.body?.cancel();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        modelId?: string;
        decision?: ExternalBrainDecision;
        error?: string;
      };
      if (!isCurrent()) return;
      if (res.ok && data.ok && data.decision) {
        brainAutoDisabledRef.current = false;
        const usedModel = data.modelId || profile?.modelId || 'gemini-4-hydrogen';
        ctrlRef.current?.applyAgentBrainDecision(agentId, data.decision, {
          modelId: usedModel,
        });
        const nextDelayMs = Math.max(12, Math.min(40, Number(data.decision.nextThinkSec) || 20)) * 1000;
        nextThinkAtByAgentRef.current[agentId] = Date.now() + nextDelayMs;
        const summaryLine = data.decision.thought || data.decision.action;
        setLastBrainBanner(`${selfActor.nickname} (${usedModel}): ${summaryLine}`);
      } else {
        if (shouldDisableAutoBrainPolling(res.status, data.code)) {
          brainAutoDisabledRef.current = true;
        }
        nextThinkAtByAgentRef.current[agentId] = Date.now() + 26_000;
        setBrainErrorByAgent((prev) => ({
          ...prev,
          [agentId]: data.error || (isEn ? `AI request failed (HTTP ${res.status})` : `AI 브레인 호출 실패 (HTTP ${res.status})`),
        }));
      }
    } catch {
      if (!isCurrent()) return;
      nextThinkAtByAgentRef.current[agentId] = Date.now() + 26_000;
      setBrainErrorByAgent((prev) => ({
        ...prev,
        [agentId]: isEn ? 'Could not reach the server AI API.' : '서버 AI 브레인 API에 연결할 수 없습니다.',
      }));
    } finally {
      if (isCurrent()) {
        thinkingLockRef.current = false;
        setBrainThinkingAgentId((cur) => (cur === agentId ? null : cur));
        ctrlRef.current?.setThinkingAgent(null);
      }
    }
  }, [isEn]);

  const handleUpdateAgentBrain = useCallback(
    async (agentId: string, patch: { modelId?: string; autonomyEnabled?: boolean }) => {
      const tenantId = pack.tenant.tenantId || 'invtry-hq';
      const owner = startKeyedRequest(tenantGenerationRef.current, agentId, brainUpdateSeqByAgentRef.current);
      const isCurrent = () =>
        isCurrentKeyedRequest(owner, tenantGenerationRef.current, brainUpdateSeqByAgentRef.current);
      const prevProfile = agentBrainProfiles[agentId] ?? {
        agentId,
        modelId: 'gemini-4-hydrogen',
        autonomyEnabled: true,
      };
      setBrainErrorByAgent((prev) => ({ ...prev, [agentId]: null }));
      setAgentBrainProfiles((prev) => {
        const cur = prev[agentId] ?? prevProfile;
        return {
          ...prev,
          [agentId]: {
            ...cur,
            ...(patch.modelId !== undefined ? { modelId: patch.modelId } : {}),
            ...(patch.autonomyEnabled !== undefined ? { autonomyEnabled: patch.autonomyEnabled } : {}),
          },
        };
      });
      try {
        const res = await fetch(
          `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/agent-brains/${encodeURIComponent(agentId)}`,
          {
            method: 'PUT',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          }
        );
        if (!isCurrent()) {
          void res.body?.cancel();
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { ok?: boolean; profile?: AgentBrainProfileState };
          if (!isCurrent()) return;
          if (data.ok && data.profile) {
            setAgentBrainProfiles((prev) => ({ ...prev, [agentId]: data.profile! }));
          }
          return;
        }
        setAgentBrainProfiles((prev) => ({ ...prev, [agentId]: prevProfile }));
        setBrainErrorByAgent((prev) => ({
          ...prev,
          [agentId]:
            res.status === 401 || res.status === 503
              ? (isEn ? 'Changes save after Chairman sign-in.' : '의장님 인증 후 변경이 저장됩니다.')
              : (isEn ? `Could not save model (HTTP ${res.status})` : `모델 저장 실패 (HTTP ${res.status})`),
        }));
      } catch {
        if (!isCurrent()) return;
        setAgentBrainProfiles((prev) => ({ ...prev, [agentId]: prevProfile }));
        setBrainErrorByAgent((prev) => ({
          ...prev,
          [agentId]: isEn
            ? 'Could not reach the server, so the previous setting was restored.'
            : '서버와 통신할 수 없어 이전 설정으로 되돌렸습니다.',
        }));
      }
    },
    [pack.tenant.tenantId, agentBrainProfiles, isEn]
  );

  // Mount 2D Pre-Rendered Engine once and bind live pack & spatial prop click handler
  return { canvasRef, ctrlRef, tenantGenerationRef, rehydrateStateRef, decidingApprovalRef, mooncrewMode, mooncrewBasePack, pack, setPack, activePackKey, setActivePackKey, activeRoomId, setActiveRoomId, solarHour, setSolarHour, weather, setWeather, weatherLevel, setWeatherLevel, liveWeatherBadge, setLiveWeatherBadge, curtainsClosed, setCurtainsClosed, lightsMode, setLightsMode, preset, setPreset, showWalkmask, setShowWalkmask, rightDrawer, setRightDrawer, inboxInitialTab, setInboxInitialTab, hudHidden, setHudHidden, ainTalkOpen, setAinTalkOpen, castingStudioOpen, setCastingStudioOpen, handleApplyExecutiveCasting, handleResetExecutiveCasting, chairmanAuthenticated, setChairmanAuthenticated, liveTelemetryChips, setLiveTelemetryChips, liveOpsTasks, setLiveOpsTasks, sourceKeyOpen, setSourceKeyOpen, spatialToast, setSpatialToast, projectSnapshot, projectRefreshing, setProjectRead, activityLog, setActivityLog, missionStripCollapsed, setMissionStripCollapsed, publicViewMode, setPublicViewMode, officeSkinId, notificationsEnabled, sandboxMode, setSandboxMode, selected, setSelected, snapshot, setSnapshot, bridgeConnected, setBridgeConnected, allApprovals, setAllApprovals, officeStateRead, setOfficeStateRead, approvalHighlight, setApprovalHighlight, commands, setCommands, integrations, setIntegrations, integrationsRead, setIntegrationsRead, initialProbeDone, setInitialProbeDone, latestHeadline, setLatestHeadline, headlineLoadingRef, probing, setProbing, syncingApprovals, setSyncingApprovals, syncNotice, setSyncNotice, commandInput, setCommandInput, commandSending, setCommandSending, commandFeedback, setCommandFeedback, globalCommandInput, setGlobalCommandInput, globalCommandNotice, setGlobalCommandNotice, brainModels, setBrainModels, agentBrainProfiles, setAgentBrainProfiles, workerStatus, setWorkerStatus, brainThinkingAgentId, brainErrorByAgent, lastBrainBanner, latestThinkContextRef, approvals, activeSkin, handleSelectOfficeSkin, toggleRightDrawer, loadPackByKeyOrUrl, notifyIfEnabled, handleToggleNotifications, nextThinkAtByAgentRef, thinkingLockRef, brainAutoDisabledRef, resetThinkingState, triggerAgentBrainThink, handleUpdateAgentBrain };
}
