import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AinTalkWidget } from './AinTalkWidget';
import { ChairmanCommandModal } from './ChairmanCommandModal';
import { ChairmanDevDashboard } from './ChairmanDevDashboard';
import { CharacterAvatarSvg } from './CharacterAvatarSvg';
import {
  DEV_HQ_COPY,
  FALLBACK_PUBLIC_HQ_STATE,
  normalizeUnifiedLeaders,
} from './devHqCopy';
import {
  focusActorFromDialogue,
  getHudModeToggleState,
  isLatestRequestSeq,
  nextRequestSeq,
} from './devHqHelpers';
import type {
  DevHqCameraZone,
  DevHqLocale,
  DevHqMinutesItemDto,
  DevHqSkinMode,
  DevHqStateResponseDto,
  OfficeSimCamera,
  OfficeSimState,
} from './devHqTypes';
import { getAssignedDeskProfile } from './deskDecorCatalog';
import { renderOfficeSimulationCanvas } from './officeCanvasRenderer';
import {
  HALF_TILE_H,
  HALF_TILE_W,
  conveneBoardVote,
  createInitialOfficeSimState,
  decorateActorDesk,
  injectChairmanDirective,
  stepOfficeSimulation,
  syncRealOperationsToSim,
} from './officeSimEngine';
import {
  getCachedStageImage,
  usesLegacyStage,
  resolveActorStageUV,
} from './officeStageAssets';
import {
  getIsoModularCameraPreset,
  pickIsoModularActorAtScreen,
} from './isometricModularHqRenderer';
import {
  bootstrapLiveWeatherSurface,
  subscribeWeatherSurface,
  type WeatherSurfaceState,
} from '../utils/weatherSurfaceTheme';
import { createDefaultWeatherState, officeWeatherPresets, resolveOfficeWeather } from './officeWeatherShadowOverlay';
import './devHq.css';

const CbtFloatingCloudWidget = lazy(() => import('../components/CbtFloatingCloudWidget.tsx'));

const OPACITY_PRESETS = [100, 80, 50, 25] as const;

function detectInitialLocale(): DevHqLocale {
  // Deterministic Korean default for Chairman & SSR/E2E parity (explicit EN/KO HUD switch available)
  return 'ko';
}

function readInitialTheme(): 'light' | 'dark' {
  try {
    return window.localStorage.getItem('devhq_theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function readInitialOpacity(): number {
  try {
    const raw = Number(window.localStorage.getItem('devhq_glass_opacity'));
    if (Number.isFinite(raw) && raw >= 0.15 && raw <= 1) {
      return Math.round(raw * 100) / 100;
    }
    return 1;
  } catch {
    return 1;
  }
}

export const DevHqApp: React.FC = () => {
  const [locale, setLocale] = useState<DevHqLocale>(detectInitialLocale);
  const [theme, setTheme] = useState<'light' | 'dark'>(readInitialTheme);
  const [glassOpacity, setGlassOpacity] = useState<number>(readInitialOpacity);
  const [opacityPopoverOpen, setOpacityPopoverOpen] = useState<boolean>(false);
  const [hudMode, setHudMode] = useState<'classic' | 'spatial'>(() => {
    try {
      return window.localStorage.getItem('devhq_hud_mode') === 'spatial' ? 'spatial' : 'classic';
    } catch {
      return 'classic';
    }
  });
  // Default: Variant C (`pixel-tycoon`), top-bar toggle switches to Variant D (`clay-diorama`)
  const [skin, setSkin] = useState<DevHqSkinMode>('pixel-tycoon');
  const [hqData, setHqData] = useState<DevHqStateResponseDto>(FALLBACK_PUBLIC_HQ_STATE);
  const [minutes, setMinutes] = useState<DevHqMinutesItemDto[]>([]);
  const [chairmanToken, setChairmanToken] = useState<string>('');
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [dialogueOpen, setDialogueOpen] = useState<boolean>(false);
  const [devMonOpen, setDevMonOpen] = useState<boolean>(false);
  const [activeZone, setActiveZone] = useState<DevHqCameraZone>('ALL');
  const [selectedActorId, setSelectedActorId] = useState<string>('exec-ceo');
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [uiSnapshot, setUiSnapshot] = useState<OfficeSimState>(() =>
    createInitialOfficeSimState(
      normalizeUnifiedLeaders(
        FALLBACK_PUBLIC_HQ_STATE.executives,
        FALLBACK_PUBLIC_HQ_STATE.departments
      )
    )
  );

  const [liveWeather, setLiveWeather] = useState<WeatherSurfaceState>(createDefaultWeatherState);
  const [weatherPreviewIdx, setWeatherPreviewIdx] = useState(0);
  const weatherState = useMemo(
    () => resolveOfficeWeather(officeWeatherPresets[weatherPreviewIdx], liveWeather),
    [weatherPreviewIdx, liveWeather]
  );
  const weatherRef = useRef(weatherState);
  React.useLayoutEffect(() => {
    weatherRef.current = weatherState;
  }, [weatherState]);

  useEffect(() => {
    const unsubscribe = subscribeWeatherSurface(setLiveWeather);
    void bootstrapLiveWeatherSurface();
    return unsubscribe;
  }, []);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<OfficeSimState>(uiSnapshot);
  const skinRef = useRef<DevHqSkinMode>(skin);
  const localeRef = useRef<DevHqLocale>(locale);
  const selectedIdRef = useRef<string>(selectedActorId);
  const chairmanTokenRef = useRef<string>('');
  const requestSeqRef = useRef<number>(0);
  const isInitialMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const cameraRef = useRef<OfficeSimCamera>({
    x: 0,
    y: 0,
    zoom: isInitialMobile ? 1.04 : 1.0,
    targetX: 0,
    targetY: 0,
    targetZoom: isInitialMobile ? 1.04 : 1.0,
  });
  const dragRef = useRef<{
    active: boolean;
    pointerId: number | null;
    moved: boolean;
    startX: number;
    startY: number;
    camStartX: number;
    camStartY: number;
  }>({
    active: false,
    pointerId: null,
    moved: false,
    startX: 0,
    startY: 0,
    camStartX: 0,
    camStartY: 0,
  });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
    startMidX: number;
    startMidY: number;
    camStartX: number;
    camStartY: number;
  }>({
    active: false,
    startDist: 1,
    startZoom: 1,
    startMidX: 0,
    startMidY: 0,
    camStartX: 0,
    camStartY: 0,
  });

  useEffect(() => {
    skinRef.current = skin;
    localeRef.current = locale;
    selectedIdRef.current = selectedActorId;
  }, [skin, locale, selectedActorId]);

  const fetchHqState = useCallback(
    async (tokenOverride?: string, signal?: AbortSignal): Promise<boolean> => {
      const seq = nextRequestSeq(requestSeqRef);
      const activeToken =
        tokenOverride !== undefined ? tokenOverride : chairmanTokenRef.current;
      const stateHeaders: Record<string, string> = { Accept: 'application/json' };
      if (activeToken) {
        stateHeaders['X-Chairman-Token'] = activeToken;
      }
      try {
        const stateRes = await fetch('/api/dev-hq/state', {
          credentials: 'include',
          headers: stateHeaders,
          signal,
        });
        if (!stateRes.ok || signal?.aborted || !isLatestRequestSeq(requestSeqRef, seq)) {
          return false;
        }
        const stateJson = (await stateRes.json()) as DevHqStateResponseDto;
        if (signal?.aborted || !isLatestRequestSeq(requestSeqRef, seq)) return false;
        setHqData(stateJson);

        const unified = normalizeUnifiedLeaders(stateJson.executives, stateJson.departments);
        if (unified.length > 0 && simRef.current.actors.length !== unified.length) {
          const freshSim = createInitialOfficeSimState(unified);
          simRef.current = syncRealOperationsToSim(freshSim, stateJson.liveOperations);
          setUiSnapshot(simRef.current);
        } else if (stateJson.liveOperations) {
          const synced = syncRealOperationsToSim(simRef.current, stateJson.liveOperations);
          if (synced !== simRef.current) {
            simRef.current = synced;
            setUiSnapshot(synced);
          }
        }

        // Only attach X-Chairman-Token to /minutes if /state confirmed Chairman authentication
        const minHeaders: Record<string, string> = { Accept: 'application/json' };
        if (activeToken && stateJson.chairmanAuthenticated) {
          minHeaders['X-Chairman-Token'] = activeToken;
        }
        const minRes = await fetch('/api/dev-hq/minutes', {
          credentials: 'include',
          headers: minHeaders,
          signal,
        });
        if (minRes.ok && !signal?.aborted && isLatestRequestSeq(requestSeqRef, seq)) {
          const minJson = (await minRes.json()) as { minutes?: DevHqMinutesItemDto[] };
          if (
            !signal?.aborted &&
            isLatestRequestSeq(requestSeqRef, seq) &&
            Array.isArray(minJson.minutes)
          ) {
            setMinutes(minJson.minutes);
          }
        }
        return Boolean(stateJson.chairmanAuthenticated);
      } catch {
        return false;
      }
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchHqState(undefined, controller.signal);
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchHqState(undefined, controller.signal);
      }
    }, 5_000);
    return () => {
      window.clearInterval(pollTimer);
      controller.abort();
    };
  }, [fetchHqState]);

  // 60FPS Canvas Animation & Simulation Loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let uiSyncAccum = 0;

    const frame = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      simRef.current = stepOfficeSimulation(simRef.current, dtSec);

      const cam = cameraRef.current;
      cam.x += (cam.targetX - cam.x) * 0.16;
      cam.y += (cam.targetY - cam.y) * 0.16;
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.16;

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const rect = canvas.getBoundingClientRect();
        const targetW = Math.max(1, Math.floor(rect.width * dpr));
        const targetH = Math.max(1, Math.floor(rect.height * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          renderOfficeSimulationCanvas(
            ctx,
            simRef.current,
            cam,
            rect.width,
            rect.height,
            skinRef.current,
            localeRef.current,
            selectedIdRef.current,
            weatherRef.current
          );
          ctx.restore();
        }
      }

      uiSyncAccum += dtSec;
      if (uiSyncAccum >= 0.25) {
        uiSyncAccum = 0;
        setUiSnapshot(simRef.current);
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const copy = DEV_HQ_COPY[locale];
  const isKo = locale === 'ko';
  const hudToggleState = getHudModeToggleState(skin, hudMode, isKo);

  const handleZoneSelect = (zone: DevHqCameraZone) => {
    setActiveZone(zone);
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const preset = getIsoModularCameraPreset(zone, isMobile, skinRef.current);
    cameraRef.current.targetX = preset.targetX;
    cameraRef.current.targetY = preset.targetY;
    cameraRef.current.targetZoom = preset.targetZoom;
  };

  const handleSkinSwitch = (nextSkin: DevHqSkinMode) => {
    setSkin(nextSkin);
    setActiveZone('ALL');
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const preset = getIsoModularCameraPreset('ALL', isMobile, nextSkin);
    cameraRef.current.targetX = preset.targetX;
    cameraRef.current.targetY = preset.targetY;
    cameraRef.current.targetZoom = preset.targetZoom;
  };

  const focusOnActor = (actorId: string) => {
    setSelectedActorId(actorId);
    const found = simRef.current.actors.find((a) => a.id === actorId);
    if (!found) return;
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    if (usesLegacyStage(skinRef.current) && getCachedStageImage(skinRef.current)) {
      const uv = resolveActorStageUV(found, simRef.current.actors, skinRef.current);
      const spanW = isMobile ? 540 : 1120;
      const spanH = isMobile ? 320 : 620;
      cameraRef.current.targetX = (uv.u - 0.5) * spanW;
      cameraRef.current.targetY = (uv.v - 0.5) * spanH;
      cameraRef.current.targetZoom = isMobile ? 1.42 : 1.32;
    } else {
      cameraRef.current.targetX = (found.tx - found.ty) * HALF_TILE_W;
      cameraRef.current.targetY = (found.tx + found.ty) * HALF_TILE_H - 95;
    }
  };

  const handleSpeedChange = (mult: 0 | 1 | 2) => {
    simRef.current = { ...simRef.current, speedMultiplier: mult };
    setUiSnapshot(simRef.current);
  };

  const handleConveneBoard = () => {
    simRef.current = conveneBoardVote(simRef.current);
    setUiSnapshot(simRef.current);
    handleZoneSelect('BOARDROOM');
  };

  const MIN_ZOOM = 0.65;
  const MAX_ZOOM = 2.6;

  const applyTargetZoom = (nextZoom: number) => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    cameraRef.current.targetZoom = clamped;
    setZoomPct(Math.round(clamped * 100));
  };

  const handleZoomStep = (delta: number) => {
    applyTargetZoom(cameraRef.current.targetZoom + delta);
  };

  const handleZoomReset = () => {
    handleZoneSelect('ALL');
    setZoomPct(Math.round(cameraRef.current.targetZoom * 100));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events where pointerId is not active in browser hardware queue
    }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchRef.current = {
        active: true,
        startDist: dist,
        startZoom: cameraRef.current.targetZoom,
        startMidX: (pts[0].x + pts[1].x) * 0.5,
        startMidY: (pts[0].y + pts[1].y) * 0.5,
        camStartX: cameraRef.current.targetX,
        camStartY: cameraRef.current.targetY,
      };
      dragRef.current.active = false;
      dragRef.current.moved = true;
      return;
    }

    if (dragRef.current.active) return;
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      camStartX: cameraRef.current.targetX,
      camStartY: cameraRef.current.targetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (pinchRef.current.active && activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const nextZoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, pinchRef.current.startZoom * (dist / pinchRef.current.startDist))
      );
      cameraRef.current.targetZoom = nextZoom;
      setZoomPct(Math.round(nextZoom * 100));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      const dx = midX - pinchRef.current.startMidX;
      const dy = midY - pinchRef.current.startMidY;
      cameraRef.current.targetX = Math.max(-520, Math.min(520, pinchRef.current.camStartX - dx / nextZoom));
      cameraRef.current.targetY = Math.max(-320, Math.min(320, pinchRef.current.camStartY - dy / nextZoom));
      return;
    }

    if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 6) {
      dragRef.current.moved = true;
      const z = cameraRef.current.zoom;
      cameraRef.current.targetX = Math.max(-520, Math.min(520, dragRef.current.camStartX - dx / z));
      cameraRef.current.targetY = Math.max(-320, Math.min(320, dragRef.current.camStartY - dy / z));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (pinchRef.current.active) {
      if (activePointersRef.current.size < 2) {
        pinchRef.current.active = false;
      }
      return;
    }
    if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    dragRef.current.pointerId = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Safe fallback if capture was already released
    }
    if (!wasMoved && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const picked = pickIsoModularActorAtScreen(
        px,
        py,
        simRef.current.actors,
        cameraRef.current,
        rect.width,
        rect.height,
        skinRef.current
      );
      if (picked) {
        setSelectedActorId(picked);
      }
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchRef.current.active = false;
    }
    if (dragRef.current.pointerId !== null && dragRef.current.pointerId !== e.pointerId) return;
    dragRef.current.active = false;
    dragRef.current.pointerId = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    applyTargetZoom(cameraRef.current.targetZoom - e.deltaY * 0.001);
  };

  const handleApplyChairmanToken = async (tok: string): Promise<boolean> => {
    const unlocked = await fetchHqState(tok);
    const verifiedToken = unlocked ? tok : '';
    chairmanTokenRef.current = verifiedToken;
    setChairmanToken(verifiedToken);
    return unlocked;
  };

  const handleDispatchCommand = async (payload: {
    targetWing: string;
    directive: string;
    reportChannel: 'CEO_DIRECT_REPORT' | 'ALL_HANDS_MINUTES_REPORT';
    sendEmailNow: boolean;
  }): Promise<{ ok: boolean; message: string }> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    const activeToken = chairmanTokenRef.current || chairmanToken;
    if (activeToken) {
      headers['X-Chairman-Token'] = activeToken;
    }
    try {
      const res = await fetch('/api/dev-hq/chairman-command', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        emailStatus?: 'sent' | 'failed' | 'not_configured' | 'not_requested';
        emailStatusRecorded?: boolean;
        emailResult?: { delivered?: boolean };
      };
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          message: data.error || (isKo ? '지시 전송에 실패했습니다.' : 'Command failed.'),
        };
      }
      simRef.current = injectChairmanDirective(simRef.current, payload.directive);
      setUiSnapshot(simRef.current);
      await fetchHqState();
      const emailStatus =
        data.emailStatus ?? (data.emailResult?.delivered ? 'sent' : 'not_requested');
      const baseLabelKo =
        emailStatus === 'sent'
          ? '메일 서비스가 접수함'
          : emailStatus === 'failed'
            ? '저장됨 · 이메일 발송 실패'
            : emailStatus === 'not_configured'
              ? '저장됨 · 이메일 설정 전'
              : '사옥 원장 저장됨';
      const baseLabelEn =
        emailStatus === 'sent'
          ? 'accepted by the mail service'
          : emailStatus === 'failed'
            ? 'saved · email failed'
            : emailStatus === 'not_configured'
              ? 'saved · email not configured'
              : 'saved to ledger';
      const statusLabelKo =
        data.emailStatusRecorded === false
          ? `${baseLabelKo} · 메일 결과를 기록하지 못했어요`
          : baseLabelKo;
      const statusLabelEn =
        data.emailStatusRecorded === false
          ? `${baseLabelEn} · couldn't record email result`
          : baseLabelEn;
      return {
        ok: true,
        message: isKo
          ? `지시 저장 완료 (${statusLabelKo})`
          : `Directive saved (${statusLabelEn}).`,
      };
    } catch {
      return {
        ok: false,
        message: isKo ? '네트워크 오류가 발생했습니다.' : 'Network error.',
      };
    }
  };

  const selectedActor = useMemo(
    () =>
      uiSnapshot.actors.find((a) => a.id === selectedActorId) ||
      uiSnapshot.actors[0],
    [uiSnapshot.actors, selectedActorId]
  );

  const staminaPct = selectedActor
    ? Math.round(
        (selectedActor.stamina / selectedActor.leader.character.stats.staminaMax) * 100
      )
    : 92;

  const handleToggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem('devhq_theme', next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleSetOpacityPct = (pct: number) => {
    const clampedPct = Math.max(15, Math.min(100, Math.round(pct)));
    const next = Math.round(clampedPct) / 100;
    setGlassOpacity(next);
    try {
      window.localStorage.setItem('devhq_glass_opacity', String(next));
    } catch {
      // Ignore storage errors
    }
  };

  const handleFocusActorFromDialogue = (actorId: string) => {
    focusActorFromDialogue(simRef.current.actors, actorId, focusOnActor);
  };

  return (
    <div
      className={`devhq-shell ${skin === 'clay-diorama' ? 'devhq-shell--clay' : ''}`}
      data-devhq-root="ready"
      data-devhq-skin={skin}
      data-devhq-tier={hqData.tier}
      data-devhq-theme={theme}
      data-devhq-aintalk-open={dialogueOpen ? 'true' : 'false'}
      style={{ '--devhq-panel-opacity': String(glassOpacity) } as React.CSSProperties}
    >
      {/* Top Tycoon / Diorama Simulation HUD Bar */}
      <header className="devhq-topbar">
        <div className="devhq-brand-cluster">
          <span className="devhq-logo-badge">iN</span>
          <span className="devhq-brand-title">{copy.brandTitle}</span>
          <span className="devhq-pill-chip" data-devhq-ops-mode={hqData.liveOperations?.mode || 'STANDBY'}>
            <span
              className="devhq-dot-green"
              style={
                hqData.liveOperations?.mode === 'ACTIVE' || uiSnapshot.boardVote.active
                  ? undefined
                  : { background: '#9CA3AF' }
              }
            />
            <span>
              {uiSnapshot.boardVote.active
                ? isKo
                  ? '회의 중'
                  : 'In Meeting'
                : hqData.liveOperations?.mode === 'ACTIVE'
                  ? isKo
                    ? `업무 중 · ${hqData.liveOperations.activeTaskCount}건`
                    : `Active · ${hqData.liveOperations.activeTaskCount}`
                  : isKo
                    ? '대기 중'
                    : 'Standby'}
            </span>
          </span>
          <div className="devhq-metrics-pill">
            <span>
              {copy.hudTech} <strong>{uiSnapshot.pointsTech ?? '–'}</strong>
            </span>
            <span>
              {copy.hudAudit} <strong>{uiSnapshot.pointsAudit ?? '–'}</strong>
            </span>
            <span>
              {copy.hudQuorum} <strong>{isKo ? '16명' : '16'}</strong>
            </span>
            <span>
              {copy.hudMorale}{' '}
              <strong>{uiSnapshot.moralePct !== null ? `${uiSnapshot.moralePct}%` : '–'}</strong>
            </span>
          </div>
        </div>

        <div className="devhq-controls-cluster">
          {/* Variant C <-> Variant D Skin Switcher */}
          <div
            className="devhq-seg-group"
            role="group"
            aria-label={isKo ? '사옥 비주얼 스킨 전환' : 'Visual Skin Switcher'}
          >
            <button
              type="button"
              className={`devhq-seg-btn ${skin === 'pixel-tycoon' ? 'devhq-seg-btn--active' : ''}`}
              data-devhq-skin-btn="pixel-tycoon"
              aria-pressed={skin === 'pixel-tycoon'}
              onClick={() => handleSkinSwitch('pixel-tycoon')}
            >
              {copy.skinPixelLabel}
            </button>
            <button
              type="button"
              className={`devhq-seg-btn ${skin === 'clay-diorama' ? 'devhq-seg-btn--active' : ''}`}
              data-devhq-skin-btn="clay-diorama"
              aria-pressed={skin === 'clay-diorama'}
              onClick={() => handleSkinSwitch('clay-diorama')}
            >
              {copy.skinClayLabel}
            </button>
          </div>

          {/* Switchable HUD Layout: Classic Dock vs Spatial Floating Game HUD */}
          <div
            className="devhq-seg-group"
            role="group"
            aria-label={isKo ? 'HUD 레이아웃 전환' : 'HUD Layout Switch'}
          >
            <button
              type="button"
              className={`devhq-seg-btn ${hudToggleState.effectiveMode === 'classic' ? 'devhq-seg-btn--active' : ''}`}
              data-devhq-hud-btn="classic"
              aria-pressed={hudToggleState.effectiveMode === 'classic'}
              disabled={hudToggleState.disabled}
              title={hudToggleState.title}
              aria-label={hudToggleState.classicAriaLabel}
              onClick={() => {
                setHudMode('classic');
                try {
                  window.localStorage.setItem('devhq_hud_mode', 'classic');
                } catch {
                  // Ignore
                }
              }}
            >
              {isKo ? '클래식' : 'Classic'}
            </button>
            <button
              type="button"
              className={`devhq-seg-btn ${hudToggleState.effectiveMode === 'spatial' ? 'devhq-seg-btn--active' : ''}`}
              data-devhq-hud-btn="spatial"
              aria-pressed={hudToggleState.effectiveMode === 'spatial'}
              disabled={hudToggleState.disabled}
              title={hudToggleState.title}
              aria-label={hudToggleState.spatialAriaLabel}
              onClick={() => {
                setHudMode('spatial');
                try {
                  window.localStorage.setItem('devhq_hud_mode', 'spatial');
                } catch {
                  // Ignore
                }
              }}
            >
              {isKo ? '게임 HUD' : 'Game HUD'}
            </button>
          </div>

          {/* Simulation Speed Controls */}
          <div
            className="devhq-seg-group"
            role="group"
            aria-label={isKo ? '시뮬레이션 배속 조절' : 'Simulation Speed'}
          >
            <button
              type="button"
              className={`devhq-seg-btn ${uiSnapshot.speedMultiplier === 0 ? 'devhq-seg-btn--active' : ''}`}
              aria-label={isKo ? '시뮬레이션 일시정지' : 'Pause simulation'}
              aria-pressed={uiSnapshot.speedMultiplier === 0}
              onClick={() => handleSpeedChange(0)}
            >
              ❚❚
            </button>
            <button
              type="button"
              className={`devhq-seg-btn ${uiSnapshot.speedMultiplier === 1 ? 'devhq-seg-btn--active' : ''}`}
              aria-label={isKo ? '1배속 실행' : '1x normal speed'}
              aria-pressed={uiSnapshot.speedMultiplier === 1}
              onClick={() => handleSpeedChange(1)}
            >
              1x
            </button>
            <button
              type="button"
              className={`devhq-seg-btn ${uiSnapshot.speedMultiplier === 2 ? 'devhq-seg-btn--active' : ''}`}
              aria-label={isKo ? '2배속 실행' : '2x fast speed'}
              aria-pressed={uiSnapshot.speedMultiplier === 2}
              onClick={() => handleSpeedChange(2)}
            >
              2x
            </button>
          </div>

          <button
            type="button"
            className="devhq-action-pill"
            data-devhq-convene-board="true"
            aria-pressed={uiSnapshot.boardVote.active}
            onClick={handleConveneBoard}
          >
            {uiSnapshot.boardVote.active ? copy.boardVotingLabel : copy.conveneBoardBtn}
          </button>

          <button
            type="button"
            className="devhq-seg-btn"
            data-devhq-weather-btn="true"
            title={
              isKo
                ? '/app 실시간 날씨·황사·그림자 1:1 연동 (클릭 시 실시간 · 맑음 · 노을 · 황사 · 비 · 여우비 · 눈 · 안개 · 뇌우 · 야간 전환)'
                : '1:1 synced with /app live weather & yellow dust (click to preview scenarios or return to Live)'
            }
            onClick={() => {
              setWeatherPreviewIdx(index => (index + 1) % officeWeatherPresets.length);
            }}
          >
            {isKo ? weatherState.labelKo : weatherState.labelEn}
            {typeof weatherState.tempC === 'number' ? ` ${Math.round(weatherState.tempC)}°` : ''}
            {(weatherState.dustOverlay !== 'none' || weatherState.surface === 'yellow_dust') &&
            !weatherState.labelKo.includes('미세먼지') &&
            !weatherState.labelKo.includes('황사')
              ? isKo
                ? weatherState.airKind === 'fine_dust'
                  ? ' · 미세먼지'
                  : ' · 황사'
                : weatherState.airKind === 'fine_dust'
                  ? ' · Fine dust'
                  : ' · Dust'
              : ''}
          </button>

          <button
            type="button"
            className="devhq-seg-btn"
            data-devhq-theme-btn="true"
            aria-pressed={theme === 'dark'}
            aria-label={
              theme === 'dark'
                ? isKo
                  ? '라이트 모드로 전환'
                  : 'Switch to light mode'
                : isKo
                  ? '다크 모드로 전환'
                  : 'Switch to dark mode'
            }
            onClick={handleToggleTheme}
          >
            {theme === 'dark' ? '☀︎' : '☾'}
          </button>

          <button
            type="button"
            className="devhq-seg-btn"
            data-devhq-lang-toggle="true"
            aria-label={isKo ? '영어로 전환 (Switch to English)' : '한국어로 전환 (Switch to Korean)'}
            onClick={() => setLocale((prev) => (prev === 'ko' ? 'en' : 'ko'))}
          >
            {isKo ? 'EN' : 'KO'}
          </button>

          <button
            type="button"
            className="devhq-chairman-pill"
            data-devhq-chairman-trigger="true"
            onClick={() => setModalOpen(true)}
          >
            {hqData.chairmanAuthenticated ? copy.chairmanConsoleBtn : copy.chairmanSignInBtn}
          </button>
        </div>
      </header>

      {/* Main Isometric Cutaway Office Simulation Stage */}
      <main className="devhq-stage-wrap">
        <div
          className="devhq-zone-bar"
          role="group"
          aria-label={isKo ? '사옥 구역 카메라 이동' : 'Office camera zones'}
        >
          {(
            [
              ['ALL', copy.zoneAll],
              ['BOARDROOM', copy.zoneBoardroom],
              ['CTO', copy.zoneCto],
              ['CEO', copy.zoneCeo],
              ['ARO', copy.zoneAro],
            ] as const
          ).map(([zKey, zLabel]) => (
            <button
              key={zKey}
              type="button"
              className={`devhq-seg-btn ${activeZone === zKey ? 'devhq-seg-btn--active' : ''}`}
              aria-pressed={activeZone === zKey}
              onClick={() => handleZoneSelect(zKey)}
            >
              {zLabel}
            </button>
          ))}
        </div>

        <canvas
          ref={canvasRef}
          className="devhq-canvas"
          role="img"
          aria-label={
            isKo
              ? 'iNVTRY 가상 사옥 실시간 시뮬레이션 캔버스 (16명의 임원 및 부서장 캐릭터)'
              : 'iNVTRY live isometric headquarters simulation canvas with 16 leaders'
          }
          data-devhq-canvas="office-sim"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
          onWheel={handleWheel}
        />

        {/* Floating Zoom In / Reset / Zoom Out Capsule (Pinch + Wheel + Tap) */}
        <div
          className="devhq-zoom-controls"
          role="group"
          data-devhq-zoom-controls="true"
          aria-label={isKo ? '사옥 화면 확대 · 축소' : 'Zoom controls'}
        >
          <button
            type="button"
            className="devhq-zoom-btn"
            data-devhq-zoom="in"
            aria-label={isKo ? '확대' : 'Zoom in'}
            onClick={() => handleZoomStep(0.25)}
          >
            +
          </button>
          <button
            type="button"
            className="devhq-zoom-pct"
            data-devhq-zoom="reset"
            aria-label={isKo ? '기본 배율로 복원' : 'Reset zoom'}
            onClick={handleZoomReset}
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            className="devhq-zoom-btn"
            data-devhq-zoom="out"
            aria-label={isKo ? '축소' : 'Zoom out'}
            onClick={() => handleZoomStep(-0.25)}
          >
            −
          </button>
        </div>

        {/* Floating Character Popover Card (active in Spatial Game HUD or 3D Diorama skin) */}
        {(skin === 'clay-diorama' || hudMode === 'spatial') && selectedActor && (() => {
          const deskProfile = getAssignedDeskProfile(selectedActor.id);
          const placedIds = uiSnapshot.deskDecorByActor?.[selectedActor.id] || [];
          const hasMoreDecor = deskProfile.items.some((item) => !placedIds.includes(item.id));
          return (
          <aside className="devhq-floating-popover" data-devhq-inspector="floating">
            <div className="devhq-profile-card">
              <CharacterAvatarSvg
                styleSpec={selectedActor.leader.character.avatarStyle}
                skin={skin}
                size={52}
                label={selectedActor.leader.nickname}
              />
              <div className="devhq-profile-meta">
                <div className="devhq-profile-name">
                  {selectedActor.leader.legalName
                    ? `${selectedActor.leader.legalName} ("${selectedActor.leader.nickname}")`
                    : `"${selectedActor.leader.nickname}"`}
                </div>
                <div className="devhq-profile-role">
                  {isKo ? selectedActor.leader.roleKo : selectedActor.leader.roleEn}
                </div>
                <div className="devhq-badge-row">
                  <span className="devhq-mini-tag devhq-mini-tag--dark">
                    {copy.draftRankPrefix}
                    {selectedActor.leader.draftOrder} · {selectedActor.leader.votingWeight.toFixed(1)}x
                  </span>
                  <span className="devhq-kudos-pill">
                    {copy.aroKudosPrefix} {selectedActor.liveKudos}
                  </span>
                </div>
              </div>
            </div>

            <div className="devhq-popover-bars">
              {(
                [
                  [copy.statTech, selectedActor.leader.character.stats.tech, false],
                  [copy.statDesign, selectedActor.leader.character.stats.design, false],
                  [copy.statBusiness, selectedActor.leader.character.stats.business, false],
                  [copy.statAudit, selectedActor.leader.character.stats.audit, false],
                  [copy.statStamina, staminaPct, true],
                ] as const
              ).map(([label, val, isGreen]) => (
                <div key={label} className="devhq-stat-col">
                  <div className="devhq-stat-head">
                    <span>{label}</span>
                    <strong>{isGreen ? `${val}%` : val}</strong>
                  </div>
                  <div className="devhq-stat-track">
                    <div
                      className={`devhq-stat-fill ${isGreen ? 'devhq-stat-fill--green' : ''}`}
                      style={{ width: `${Math.min(100, val)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="devhq-desk-decor-box">
              <div className="devhq-desk-decor-head">
                <span>{isKo ? deskProfile.deskNameKo : deskProfile.deskNameEn}</span>
                <button
                  type="button"
                  className="devhq-desk-decor-btn"
                  data-devhq-desk-decorate-btn="true"
                  disabled={!hasMoreDecor}
                  onClick={() => {
                    simRef.current = decorateActorDesk(simRef.current, selectedActor.id);
                    setUiSnapshot(simRef.current);
                  }}
                >
                  {hasMoreDecor
                    ? isKo
                      ? '+ 책상 꾸미기'
                      : '+ Decorate'
                    : isKo
                      ? '꾸미기 완료'
                      : 'Complete'}
                </button>
              </div>
              <div className="devhq-desk-decor-tags">
                {deskProfile.items
                  .filter((item) => placedIds.includes(item.id))
                  .map((item) => (
                    <span key={item.id} className="devhq-mini-tag">
                      {isKo ? item.nameKo : item.nameEn}
                    </span>
                  ))}
              </div>
            </div>

            <div className="devhq-action-footer">
              <span>{copy.stateLabels[selectedActor.state]}</span>
            </div>
          </aside>
          );
        })()}
      </main>

      {/* #1 Anchor ~ #16 Gavel Quick-Focus Character Bar */}
      <nav
        className="devhq-roster-strip"
        aria-label={isKo ? '16인 임원 및 부서장 캐릭터 바로가기' : '16 Employee Roster Focus Strip'}
      >
        {uiSnapshot.actors.map((actor) => (
          <button
            key={actor.id}
            type="button"
            data-devhq-actor-chip={actor.leader.nickname}
            aria-pressed={actor.id === selectedActorId}
            className={`devhq-roster-chip ${actor.id === selectedActorId ? 'devhq-roster-chip--active' : ''}`}
            onClick={() => focusOnActor(actor.id)}
          >
            #{actor.leader.draftOrder} {actor.leader.nickname}
          </button>
        ))}
      </nav>

      {/* Classic HUD Mode: Bottom 3-Column Game Dev Story Inspector & Event Log Dock */}
      {skin === 'pixel-tycoon' && hudMode === 'classic' && selectedActor && (() => {
        const deskProfile = getAssignedDeskProfile(selectedActor.id);
        const placedIds = uiSnapshot.deskDecorByActor?.[selectedActor.id] || [];
        const hasMoreDecor = deskProfile.items.some((item) => !placedIds.includes(item.id));
        return (
        <footer className="devhq-bottom-dock" data-devhq-inspector="dock">
          <div className="devhq-dock-card devhq-profile-card">
            <CharacterAvatarSvg
              styleSpec={selectedActor.leader.character.avatarStyle}
              skin={skin}
              size={60}
              label={selectedActor.leader.nickname}
            />
            <div className="devhq-profile-meta">
              <div className="devhq-profile-name">
                {selectedActor.leader.legalName
                  ? `${selectedActor.leader.legalName} '${selectedActor.leader.nickname}'`
                  : `'${selectedActor.leader.nickname}'`}
              </div>
              <div className="devhq-profile-role">
                {isKo ? selectedActor.leader.roleKo : selectedActor.leader.roleEn}
              </div>
              <div className="devhq-badge-row">
                <span className="devhq-mini-tag">
                  {selectedActor.leader.immutableLegalName
                    ? copy.immutableBadge
                    : copy.assignedNameBadge}
                </span>
                <span className="devhq-mini-tag devhq-mini-tag--dark">
                  {copy.draftRankPrefix}
                  {selectedActor.leader.draftOrder} · {selectedActor.leader.votingWeight.toFixed(1)}x
                </span>
                <button
                  type="button"
                  className="devhq-desk-decor-btn"
                  data-devhq-desk-decorate-btn="true"
                  disabled={!hasMoreDecor}
                  title={isKo ? `${deskProfile.deskNameKo} 꾸미기 (이유는 AIN Talk에 공유)` : 'Decorate assigned desk'}
                  onClick={() => {
                    simRef.current = decorateActorDesk(simRef.current, selectedActor.id);
                    setUiSnapshot(simRef.current);
                  }}
                >
                  {hasMoreDecor
                    ? isKo
                      ? `+ 내 책상 (${placedIds.length}/${deskProfile.items.length})`
                      : `+ Desk (${placedIds.length}/${deskProfile.items.length})`
                    : isKo
                      ? `내 책상 완료`
                      : `Desk Full`}
                </button>
              </div>
            </div>
          </div>

          <div className="devhq-dock-card">
            <div className="devhq-stats-row">
              {(
                [
                  [copy.statBusiness, selectedActor.leader.character.stats.business, false],
                  [copy.statTech, selectedActor.leader.character.stats.tech, false],
                  [copy.statDesign, selectedActor.leader.character.stats.design, false],
                  [copy.statAudit, selectedActor.leader.character.stats.audit, false],
                  [copy.statStamina, staminaPct, true],
                ] as const
              ).map(([label, val, isGreen]) => (
                <div key={label} className="devhq-stat-col">
                  <div className="devhq-stat-head">
                    <span>{label}</span>
                    <strong>{isGreen ? `${val}%` : val}</strong>
                  </div>
                  <div className="devhq-stat-track">
                    <div
                      className={`devhq-stat-fill ${isGreen ? 'devhq-stat-fill--green' : ''}`}
                      style={{ width: `${Math.min(100, val)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <div className="devhq-action-footer">
              <span>
                <strong>{copy.currentActionLabel}:</strong>{' '}
                {copy.stateLabels[selectedActor.state]}
              </span>
              <span className="devhq-kudos-pill">
                {copy.aroKudosPrefix} {selectedActor.liveKudos} · {selectedActor.leader.aroScore}/100
              </span>
            </div>
          </div>

          <div className="devhq-dock-card">
            <div className="devhq-log-head">
              <span>
                {hqData.chairmanAuthenticated
                  ? copy.chairmanUnlockedNotice
                  : copy.redactionNotice}
              </span>
              <span className="devhq-dot-green" />
            </div>
            <div className="devhq-log-lines">
              {uiSnapshot.logs.slice(-3).map((entry) => (
                <div key={entry.id} className="devhq-log-line">
                  <strong>
                    [{entry.timeLabel === 'LIVE' ? '연출 / staged' : entry.timeLabel}]
                  </strong>{' '}
                  {isKo ? entry.textKo : entry.textEn}
                </div>
              ))}
            </div>
          </div>
        </footer>
        );
      })()}

      {/* Dedicated Top-Right Floating Opacity Control (1% precision) */}
      <button
        type="button"
        className="devhq-opacity-fab"
        data-devhq-opacity-btn="true"
        aria-expanded={opacityPopoverOpen}
        aria-label={isKo ? '투명도 조절 열기' : 'Open opacity control'}
        title={isKo ? '패널 · AIN Talk 투명도 1% 단위 조절' : 'Adjust HUD & AIN Talk opacity (1% step)'}
        onClick={() => setOpacityPopoverOpen((prev) => !prev)}
      >
        <span aria-hidden="true">◐</span>
        <span>{isKo ? `투명도 ${Math.round(glassOpacity * 100)}%` : `${Math.round(glassOpacity * 100)}%`}</span>
      </button>

      {opacityPopoverOpen && (
        <div
          className="devhq-opacity-popover"
          data-devhq-opacity-popover="true"
          role="dialog"
          aria-label={isKo ? '투명도 조절' : 'Opacity control'}
        >
          <div className="devhq-opacity-head">
            <span>{isKo ? '패널 · AIN Talk 투명도' : 'HUD & AIN Talk Opacity'}</span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="devhq-opacity-val">{Math.round(glassOpacity * 100)}%</span>
              <button
                type="button"
                className="devhq-aintalk-close-btn"
                style={{ width: 22, height: 22, fontSize: 12 }}
                aria-label={isKo ? '투명도 조절 닫기' : 'Close opacity control'}
                onClick={() => setOpacityPopoverOpen(false)}
              >
                ✕
              </button>
            </div>
          </div>
          <input
            type="range"
            className="devhq-opacity-slider"
            data-devhq-opacity-slider="true"
            min={15}
            max={100}
            step={1}
            value={Math.round(glassOpacity * 100)}
            aria-label={isKo ? '투명도 1% 단위 슬라이더' : 'Opacity slider (1% step)'}
            onChange={(e) => handleSetOpacityPct(Number(e.target.value))}
          />
          <div className="devhq-opacity-presets">
            {OPACITY_PRESETS.map((pct) => (
              <button
                key={pct}
                type="button"
                className={`devhq-opacity-preset-btn ${
                  Math.round(glassOpacity * 100) === pct ? 'is-active' : ''
                }`}
                onClick={() => handleSetOpacityPct(pct)}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
      )}

      <ChairmanDevDashboard
        open={devMonOpen}
        onOpen={() => setDevMonOpen(true)}
        onClose={() => setDevMonOpen(false)}
        locale={locale}
        chairmanAuthenticated={hqData.chairmanAuthenticated}
        chairmanToken={chairmanTokenRef.current || chairmanToken}
      />

      <AinTalkWidget
        open={dialogueOpen}
        onOpen={() => setDialogueOpen(true)}
        onClose={() => setDialogueOpen(false)}
        locale={locale}
        skin={skin}
        chairmanAuthenticated={hqData.chairmanAuthenticated}
        chairmanToken={chairmanTokenRef.current || chairmanToken}
        simDialogues={uiSnapshot.dialogues}
        onFocusActor={handleFocusActorFromDialogue}
        onRequestChairmanLogin={() => setModalOpen(true)}
        onChairmanMessageSent={(_roomId, text) => {
          simRef.current = injectChairmanDirective(simRef.current, text);
          setUiSnapshot(simRef.current);
          void fetchHqState(chairmanTokenRef.current || chairmanToken);
        }}
      />

      <ChairmanCommandModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        locale={locale}
        chairmanAuthenticated={hqData.chairmanAuthenticated}
        chairmanLedger={hqData.chairmanLedger}
        minutes={minutes}
        chairmanToken={chairmanToken}
        onApplyChairmanToken={handleApplyChairmanToken}
        onDispatchCommand={handleDispatchCommand}
      />

      <Suspense fallback={null}>
        <CbtFloatingCloudWidget
          lang={locale}
          theme={theme}
          activeTab={`dev-hq:${skin}`}
          marginTop={8}
          user={
            hqData.chairmanAuthenticated
              ? {
                  email: hqData.chairmanSession?.actorEmail || 'raymond@ainvtry.com',
                  displayName: 'Raymond Moon',
                  role: 'admin',
                }
              : null
          }
        />
      </Suspense>
    </div>
  );
};

export default DevHqApp;
