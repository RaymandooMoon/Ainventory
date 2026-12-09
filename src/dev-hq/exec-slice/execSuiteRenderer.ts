/**
 * Executive Triumvirate 1-Room Vertical Slice (Phase 2) — Pre-Rendered 2D Canvas Engine
 *
 * Features:
 * 1. Continuous 24h Solar Clock cross-fading Daylight White <-> Golden Hour Sunset <-> OLED Noir
 * 2. Window-clipped Live `/app` Weather (Clear, Rain, Snow, Yellow Dust, Thunderstorm, Fog) + Raindrops
 * 3. Progressive Sliding Architectural Curtains (manual OR autonomous executive control) blocking sun shafts
 * 4. Sunset Auto-Lighting: Glowing `iNVTRY` wall logo halo backlight + individual executive desk lamps
 * 5. Dynamic Daily Desks (`clean` / `busy` / `nolaptop`) + 1:1 Glowing Laptop & Dual-Monitor Quads + Coffee Steam
 * 6. 24 Hollywood Chroma-Key Despilled Sprites: true 4-frame walk cycle, 3-frame live typing/busy action,
 *    and personal color-matched laptop carry (Silver / Starlight White / Space Black 16")
 * 7. Responsive auto-fit `contain` framing across 1440px, 950px narrow desktop, and 390px mobile
 */

import {
  createInitialExecutiveAgents,
  dispatchExecutiveAction,
  stepExecutiveAutonomousLife,
  triggerHuddleAll,
  type AutonomousDecisionLog,
  type SimExecutiveAgent,
  type SliceWeatherKind,
} from './execAutonomousLife.ts';
import {
  buildSuiteWalkmaskGrid,
  EXEC_CURTAIN_PATCH_UV,
  EXEC_DESK_COFFEE_STEAM_UV,
  EXEC_DESK_PATCH_UVS,
  EXEC_DOOR_PATCH_UV,
  EXEC_DOOR_THRESHOLD_UV,
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_LOGO_LIGHT_UV,
  EXEC_OCCLUSION_LAYERS,
  EXEC_OUTSIDE_LANDING_UV,
  EXEC_SCREEN_QUADS,
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  SUITE_DOORWAY_CORRIDOR_POLY,
  SUITE_INTERIOR_FLOOR_POLY,
  SUITE_OBSTACLE_POLYS,
  SUITE_WINDOW_GLASS_POLY,
  type DeskId,
  type DeskVisualState,
  type ExecActorBlueprint,
  type UVPoint,
  type UVRect,
} from './execSuiteSceneData.ts';

export type SliceCameraPreset = 'ALL' | 'CEO' | 'ARO' | 'CTO' | 'DOOR' | 'ESPRESSO' | 'WINDOW';
export type SliceAppEventKind = 'meeting-laptop' | 'busy-sprint' | 'espresso-break' | 'exec-huddle';
export type LightsMode = 'auto' | 'on' | 'off';

export interface ExecLiveActorState {
  readonly id: ExecActorBlueprint['id'];
  readonly name: string;
  readonly nickname: string;
  readonly roleKo: string;
  readonly laptopModelKo: string;
  readonly hasDualMonitor: boolean;
  readonly portraitSrc: string;
  readonly statusKo: string;
  readonly activity: 'SEATED' | 'WALKING' | 'ACTIVITY';
  readonly deskState: DeskVisualState;
  readonly carryingLaptop: boolean;
  readonly carryingCoffee: boolean;
  readonly hasCoffeeOnDesk: boolean;
  readonly workIntensity: number;
}

export interface ExecSuiteSnapshot {
  readonly actors: ExecLiveActorState[];
  readonly doorOpen: boolean;
  readonly curtainsClosed: boolean;
  readonly lightsActive: boolean;
  readonly logs: readonly AutonomousDecisionLog[];
}

export interface ExecSuiteController {
  setSolarHour: (hour: number) => void;
  setWeather: (weather: SliceWeatherKind) => void;
  setCurtainsClosed: (closed: boolean) => void;
  setLightsMode: (mode: LightsMode) => void;
  setShowWalkmask: (show: boolean) => void;
  focusPreset: (preset: SliceCameraPreset) => void;
  triggerAppEvent: (kind: SliceAppEventKind) => void;
  handlePlatformBridgeEvent: (ev: {
    agentId: string;
    action: string;
    sourceApp?: string;
    title: string;
    workIntensity?: number;
    curtainsClosed?: boolean;
    lightsMode?: LightsMode;
  }) => void;
  syncExternalTelemetry: (events: readonly { actorId: string; textKo: string }[]) => void;
  getSnapshot: () => ExecSuiteSnapshot;
  destroy: () => void;
}

interface WeatherParticle {
  u: number;
  v: number;
  speed: number;
  size: number;
  drift: number;
}

function loadImg(src: string): HTMLImageElement {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  return img;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / Math.max(1e-6, b - a));
  return t * t * (3 - 2 * t);
}

function computeSolarWeights(hour: number): { day: number; golden: number; noir: number } {
  const h = ((hour % 24) + 24) % 24;
  // Day peak: 8.5..15.5 | Golden sunrise: 5.5..8.5 | Golden sunset: 16.0..19.5 | Noir night: 19.5..5.5
  let golden = 0;
  let noir = 0;
  if (h >= 19.5 || h < 5.2) {
    noir = 1;
  } else if (h >= 16.0 && h < 19.5) {
    const t = (h - 16.0) / 3.5;
    golden = Math.sin(t * Math.PI);
    noir = smoothstep(17.2, 19.5, h);
  } else if (h >= 5.2 && h < 8.5) {
    const t = (h - 5.2) / 3.3;
    golden = Math.sin(t * Math.PI) * 0.85;
    noir = 1 - smoothstep(5.2, 7.3, h);
  }
  const day = clamp01(1 - Math.max(noir, golden * 0.85));
  return { day, golden, noir };
}

function blendHex(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function mountExecSuiteSlice(
  canvas: HTMLCanvasElement,
  options: {
    initialHour?: number;
    initialWeather?: SliceWeatherKind;
    onSelectActor?: (actor: ExecLiveActorState | null) => void;
    onSnapshot?: (snap: ExecSuiteSnapshot) => void;
  } = {}
): ExecSuiteController {
  const ctx = canvas.getContext('2d')!;
  const navGrid = buildSuiteWalkmaskGrid();

  let solarHour = options.initialHour ?? 20.5; // Default atmospheric OLED Noir evening with lit iNVTRY logo!
  let weather: SliceWeatherKind = options.initialWeather ?? 'clear';
  let curtainsClosed = false;
  let curtainAlpha = 0;
  let lightsMode: LightsMode = 'auto';
  let lightsAlpha = 1;
  let showWalkmask = false;
  let selectedId: ExecActorBlueprint['id'] | null = null;
  let lightningFlash = 0;

  const logs: AutonomousDecisionLog[] = [
    {
      id: 'init-1',
      timeLabel: '방금',
      actorNickname: 'Forge',
      reasonKo: '스페이스 블랙 16" 프로 + 27" 듀얼모니터 활성화',
    },
  ];
  let logSeq = 2;

  function pushLog(actorNickname: string, reasonKo: string) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    logs.unshift({
      id: `log-${logSeq++}`,
      timeLabel: `${hh}:${mm}`,
      actorNickname,
      reasonKo,
    });
    if (logs.length > 14) logs.length = 14;
  }

  const cam = {
    focusU: 0.5,
    focusV: 0.52,
    zoom: 1.0,
    targetU: 0.5,
    targetV: 0.52,
    targetZoom: 1.0,
  };

  // Load all pixel-locked architectural bases, curtains, logo light, per-desk states & 24 chroma sprites
  const bpRoot = '/assets/dev-hq/exec-slice';
  const assets = {
    bg: {
      day: loadImg(`${bpRoot}/suite-day-closed.webp`),
      golden: loadImg(`${bpRoot}/suite-golden-closed.webp`),
      noir: loadImg(`${bpRoot}/suite-noir-closed.webp`),
      noirLit: loadImg(`${bpRoot}/suite-noir-lit.webp`),
    },
    doorOpen: {
      noir: loadImg(`${bpRoot}/door-open-noir.webp`),
      day: loadImg(`${bpRoot}/door-open-day.webp`),
    },
    curtain: {
      noir: loadImg(`${bpRoot}/curtain-noir.webp`),
      day: loadImg(`${bpRoot}/curtain-day.webp`),
    },
    logoLight: loadImg(`${bpRoot}/light-logo-noir.webp`),
    deskPatches: {
      ceo: {
        busyNoir: loadImg(`${bpRoot}/desk-ceo-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/desk-ceo-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/desk-ceo-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/desk-ceo-nolaptop-day.webp`),
        litNoir: loadImg(`${bpRoot}/desk-ceo-lit-noir.webp`),
      },
      aro: {
        busyNoir: loadImg(`${bpRoot}/desk-aro-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/desk-aro-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/desk-aro-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/desk-aro-nolaptop-day.webp`),
        litNoir: loadImg(`${bpRoot}/desk-aro-lit-noir.webp`),
      },
      cto: {
        busyNoir: loadImg(`${bpRoot}/desk-cto-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/desk-cto-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/desk-cto-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/desk-cto-nolaptop-day.webp`),
        litNoir: loadImg(`${bpRoot}/desk-cto-lit-noir.webp`),
      },
    },
    occ: {
      ceo: {
        cleanNoir: loadImg(`${bpRoot}/occ-ceo-desk-noir.webp`),
        cleanDay: loadImg(`${bpRoot}/occ-ceo-desk-day.webp`),
        busyNoir: loadImg(`${bpRoot}/occ-ceo-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/occ-ceo-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/occ-ceo-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/occ-ceo-nolaptop-day.webp`),
      },
      aro: {
        cleanNoir: loadImg(`${bpRoot}/occ-aro-desk-noir.webp`),
        cleanDay: loadImg(`${bpRoot}/occ-aro-desk-day.webp`),
        busyNoir: loadImg(`${bpRoot}/occ-aro-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/occ-aro-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/occ-aro-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/occ-aro-nolaptop-day.webp`),
      },
      cto: {
        cleanNoir: loadImg(`${bpRoot}/occ-cto-desk-noir.webp`),
        cleanDay: loadImg(`${bpRoot}/occ-cto-desk-day.webp`),
        busyNoir: loadImg(`${bpRoot}/occ-cto-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/occ-cto-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/occ-cto-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/occ-cto-nolaptop-day.webp`),
      },
      doorClosed: {
        noir: loadImg(`${bpRoot}/occ-door-wall-closed-noir.webp`),
        day: loadImg(`${bpRoot}/occ-door-wall-closed-day.webp`),
      },
      doorOpen: {
        noir: loadImg(`${bpRoot}/occ-door-wall-open-noir.webp`),
        day: loadImg(`${bpRoot}/occ-door-wall-open-day.webp`),
      },
    },
    sprites: new Map<string, HTMLImageElement>(),
  };

  for (const bp of EXEC_TRIUMVIRATE_BLUEPRINTS) {
    for (const k of ['walk-0', 'walk-1', 'walk-2', 'walk-3', 'carry', 'type-0', 'type-1', 'type-2']) {
      const key = `${bp.spriteKey}-${k}`;
      assets.sprites.set(key, loadImg(`${bpRoot}/sprites-v2/${key}.webp`));
    }
  }

  // Initialize autonomous executives
  const agents: SimExecutiveAgent[] = createInitialExecutiveAgents(20261209);
  let doorOpenAlpha = 0;
  let lastSnapshotTs = 0;

  // Deterministic weather particles inside window UV bounds
  const particles: WeatherParticle[] = Array.from({ length: 72 }, (_, i) => ({
    u: 0.23 + ((i * 37) % 100) * 0.0025,
    v: 0.12 + ((i * 53) % 100) * 0.0046,
    speed: 0.18 + (i % 7) * 0.045,
    size: 1.2 + (i % 4) * 0.7,
    drift: -0.04 + (i % 5) * 0.015,
  }));

  function toActorState(a: SimExecutiveAgent): ExecLiveActorState {
    return {
      id: a.bp.id,
      name: a.bp.name,
      nickname: a.bp.nickname,
      roleKo: a.bp.roleKo,
      laptopModelKo: a.bp.laptopModelKo,
      hasDualMonitor: a.bp.hasDualMonitor,
      portraitSrc: a.bp.portraitSrc,
      statusKo: a.statusKo,
      activity: a.activity,
      deskState: a.deskState,
      carryingLaptop: a.carryingLaptop,
      carryingCoffee: a.carryingCoffee,
      hasCoffeeOnDesk: a.hasCoffeeOnDesk,
      workIntensity: Math.round(a.drives.workIntensity),
    };
  }

  function buildSnapshot(): ExecSuiteSnapshot {
    return {
      actors: agents.map(toActorState),
      doorOpen: doorOpenAlpha > 0.3,
      curtainsClosed,
      lightsActive: lightsAlpha > 0.35,
      logs: [...logs],
    };
  }

  function computeStageRect(vpW: number, vpH: number) {
    const padX = vpW < 640 ? 0.98 : 0.96;
    const padY = vpH < 640 ? 0.92 : 0.94;
    const baseScale = Math.min((vpW * padX) / EXEC_SUITE_W, (vpH * padY) / EXEC_SUITE_H);
    const scale = baseScale * cam.zoom;
    const drawW = EXEC_SUITE_W * scale;
    const drawH = EXEC_SUITE_H * scale;
    const ox = vpW * 0.5 - cam.focusU * drawW;
    const oy = vpH * 0.5 - cam.focusV * drawH;
    return { ox, oy, drawW, drawH, scale };
  }

  function drawPatch(img: HTMLImageElement, uv: UVRect, rect: ReturnType<typeof computeStageRect>, alpha = 1) {
    if (alpha <= 0.005 || !img.complete || img.naturalWidth === 0) return;
    ctx.save();
    ctx.globalAlpha = clamp01(alpha);
    ctx.drawImage(
      img,
      rect.ox + uv.u1 * rect.drawW,
      rect.oy + uv.v1 * rect.drawH,
      (uv.u2 - uv.u1) * rect.drawW,
      (uv.v2 - uv.v1) * rect.drawH
    );
    ctx.restore();
  }

  // Interactive pan / zoom / click-to-select
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;

  const onDown = (e: PointerEvent) => {
    dragging = true;
    moved = false;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (Math.hypot(dx, dy) > 4) moved = true;
    lastX = e.clientX;
    lastY = e.clientY;
    const rect = computeStageRect(canvas.clientWidth || 1280, canvas.clientHeight || 720);
    cam.targetU = Math.max(0.2, Math.min(0.8, cam.targetU - dx / rect.drawW));
    cam.targetV = Math.max(0.2, Math.min(0.85, cam.targetV - dy / rect.drawH));
    cam.focusU = cam.targetU;
    cam.focusV = cam.targetV;
  };
  const onUp = (e: PointerEvent) => {
    dragging = false;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (!moved) {
      const box = canvas.getBoundingClientRect();
      const cx = e.clientX - box.left;
      const cy = e.clientY - box.top;
      const rect = computeStageRect(box.width, box.height);
      let hit: SimExecutiveAgent | null = null;
      let bestDist = 48;
      for (const ag of agents) {
        const sx = rect.ox + ag.u * rect.drawW;
        const sy = rect.oy + ag.v * rect.drawH - ag.bp.heightRatio * rect.drawH * 0.5;
        const d = Math.hypot(cx - sx, cy - sy);
        if (d < bestDist) {
          bestDist = d;
          hit = ag;
        }
      }
      selectedId = hit ? hit.bp.id : null;
      options.onSelectActor?.(hit ? toActorState(hit) : null);
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    cam.targetZoom = Math.max(0.95, Math.min(3.0, cam.targetZoom * factor));
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  function stepFrame(dt: number) {
    // Camera lerp
    const cl = Math.min(1, dt * 7);
    cam.focusU += (cam.targetU - cam.focusU) * cl;
    cam.focusV += (cam.targetV - cam.focusV) * cl;
    cam.zoom += (cam.targetZoom - cam.zoom) * cl;

    // Step fully autonomous utility AI life!
    stepExecutiveAutonomousLife(agents, navGrid, dt, {
      weather,
      solarHour,
      curtainsClosed,
      setCurtainsClosed: (closed) => {
        curtainsClosed = closed;
      },
      pushLog,
    });

    // Smooth curtain slide animation (0 = open, 1 = fully drawn closed)
    const targetCurtain = curtainsClosed ? 1 : 0;
    curtainAlpha += (targetCurtain - curtainAlpha) * Math.min(1, dt * 3.8);
    if (curtainAlpha < 0.004) curtainAlpha = 0;
    if (curtainAlpha > 0.996) curtainAlpha = 1;

    // Smooth sunset architectural lighting + iNVTRY logo backlight ramp
    const solar = computeSolarWeights(solarHour);
    const autoLights = clamp01(solar.noir * 1.15 + solar.golden * 0.52 + (weather === 'thunderstorm' ? 0.45 : 0));
    const targetLights = lightsMode === 'on' ? 1 : lightsMode === 'off' ? 0 : autoLights;
    lightsAlpha += (targetLights - lightsAlpha) * Math.min(1, dt * 3.2);

    // Automatic sliding glass door proximity sensor
    let nearestDoor = Infinity;
    for (const ag of agents) {
      if (ag.activity === 'SEATED') continue;
      const d = Math.hypot(ag.u - EXEC_DOOR_THRESHOLD_UV.u, ag.v - EXEC_DOOR_THRESHOLD_UV.v);
      if (d < nearestDoor) nearestDoor = d;
    }
    const targetDoor = nearestDoor < 0.095 ? 1 : 0;
    doorOpenAlpha += (targetDoor - doorOpenAlpha) * Math.min(1, dt * 7.5);
    if (doorOpenAlpha < 0.005) doorOpenAlpha = 0;
    if (doorOpenAlpha > 0.995) doorOpenAlpha = 1;

    // Step window weather particles
    for (const p of particles) {
      const speedMult = weather === 'snow' ? 0.25 : weather === 'yellow_dust' || weather === 'fog' ? 0.14 : 1.0;
      p.v += p.speed * speedMult * dt;
      p.u += (weather === 'yellow_dust' ? 0.055 : p.drift) * dt;
      if (p.v > 0.58) {
        p.v = 0.12;
        p.u = 0.23 + Math.random() * 0.25;
      }
      if (p.u > 0.48) p.u = 0.23;
      if (p.u < 0.22) p.u = 0.47;
    }
    if (weather === 'thunderstorm') {
      if (lightningFlash > 0) lightningFlash = Math.max(0, lightningFlash - dt * 4.5);
      else if (Math.random() < dt * 0.35) lightningFlash = 0.92;
    } else {
      lightningFlash = 0;
    }

    const now = performance.now();
    if (now - lastSnapshotTs > 450) {
      lastSnapshotTs = now;
      options.onSnapshot?.(buildSnapshot());
    }
  }

  function renderWindowWeather(rect: ReturnType<typeof computeStageRect>, now: number) {
    if (curtainAlpha > 0.97) return; // Curtains fully closed hide outside window!
    ctx.save();
    ctx.beginPath();
    SUITE_WINDOW_GLASS_POLY.forEach((p, idx) => {
      const sx = rect.ox + p.u * rect.drawW;
      const sy = rect.oy + p.v * rect.drawH;
      if (idx === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
    ctx.clip();

    if (weather === 'rain' || weather === 'thunderstorm') {
      // Moody overcast glass tint
      ctx.fillStyle = weather === 'thunderstorm' ? 'rgba(15, 23, 42, 0.38)' : 'rgba(30, 41, 59, 0.22)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      // Diagonal rain streaks strictly outside window panes
      ctx.strokeStyle = 'rgba(203, 224, 245, 0.52)';
      ctx.lineWidth = Math.max(1, 1.15 * rect.scale);
      for (const p of particles) {
        const sx = rect.ox + p.u * rect.drawW;
        const sy = rect.oy + p.v * rect.drawH;
        const len = (11 + p.size * 5) * rect.scale;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - len * 0.24, sy + len);
        ctx.stroke();
      }
      if (lightningFlash > 0.05) {
        ctx.fillStyle = `rgba(224, 242, 254, ${lightningFlash * 0.65})`;
        ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      }
    } else if (weather === 'snow') {
      ctx.fillStyle = 'rgba(219, 234, 254, 0.14)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      for (const p of particles) {
        const sx = rect.ox + (p.u + Math.sin(now * 0.002 + p.size * 5) * 0.005) * rect.drawW;
        const sy = rect.oy + p.v * rect.drawH;
        ctx.beginPath();
        ctx.arc(sx, sy, p.size * 1.45 * rect.scale, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather === 'yellow_dust') {
      // Authentic Korean 황사 amber particulate haze strictly outside the panoramic glass!
      ctx.fillStyle = 'rgba(202, 138, 4, 0.34)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.fillStyle = 'rgba(234, 179, 8, 0.42)';
      for (const p of particles) {
        const sx = rect.ox + p.u * rect.drawW;
        const sy = rect.oy + p.v * rect.drawH;
        ctx.beginPath();
        ctx.arc(sx, sy, p.size * 2.2 * rect.scale, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather === 'fog') {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.44)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
    }

    ctx.restore();
  }

  function renderSolarShafts(rect: ReturnType<typeof computeStageRect>, solar: { day: number; golden: number; noir: number }) {
    const sunStrength = (solar.day * 0.75 + solar.golden * 1.0) * (1 - curtainAlpha) * (weather === 'rain' || weather === 'thunderstorm' ? 0.15 : 1);
    if (sunStrength <= 0.04) return;

    // Shift sun shaft direction smoothly across floor as solarHour moves 7 -> 18!
    const hourNorm = clamp01((solarHour - 7) / 11);
    const shiftU = 0.09 + hourNorm * 0.12;
    const shiftV = 0.12 + (1 - Math.abs(hourNorm - 0.5) * 2) * 0.07;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const isWarm = solar.golden > 0.25 || weather === 'yellow_dust';
    const colRgb = weather === 'yellow_dust' ? '234, 179, 8' : isWarm ? '253, 186, 116' : '255, 250, 235';
    const grad = ctx.createLinearGradient(
      rect.ox + 0.30 * rect.drawW,
      rect.oy + 0.34 * rect.drawH,
      rect.ox + (0.36 + shiftU) * rect.drawW,
      rect.oy + (0.48 + shiftV) * rect.drawH
    );
    grad.addColorStop(0, `rgba(${colRgb}, ${0.24 * sunStrength})`);
    grad.addColorStop(1, `rgba(${colRgb}, 0)`);
    ctx.fillStyle = grad;

    // 3 architectural sunlit panes pouring across the herringbone floor
    for (let i = 0; i < 3; i += 1) {
      const uA = 0.28 + i * 0.062;
      const vA = 0.49 - i * 0.048;
      const uB = uA + 0.048;
      const vB = vA - 0.036;
      ctx.beginPath();
      ctx.moveTo(rect.ox + uA * rect.drawW, rect.oy + vA * rect.drawH);
      ctx.lineTo(rect.ox + uB * rect.drawW, rect.oy + vB * rect.drawH);
      ctx.lineTo(rect.ox + (uB + shiftU) * rect.drawW, rect.oy + (vB + shiftV) * rect.drawH);
      ctx.lineTo(rect.ox + (uA + shiftU) * rect.drawW, rect.oy + (vA + shiftV) * rect.drawH);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function renderDeskScreenAndSteamForAgent(
    ag: SimExecutiveAgent,
    rect: ReturnType<typeof computeStageRect>,
    now: number
  ) {
    const isWorkingAtDesk = ag.activity === 'SEATED' && ag.deskState !== 'nolaptop';
    for (const sq of EXEC_SCREEN_QUADS) {
      if (sq.deskId !== ag.bp.deskId) continue;
      if (sq.kind === 'laptop' && ag.deskState === 'nolaptop') continue;

      ctx.save();
      ctx.beginPath();
      sq.quad.forEach((p, idx) => {
        const sx = rect.ox + p.u * rect.drawW;
        const sy = rect.oy + p.v * rect.drawH;
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();

      if (!isWorkingAtDesk) {
        ctx.fillStyle = 'rgba(12, 15, 22, 0.72)';
        ctx.fill();
      } else {
        const pulse = 0.24 + Math.sin(now * (ag.drives.workIntensity > 68 ? 0.008 : 0.003) + sq.quad[0].u * 20) * 0.08;
        ctx.fillStyle = `rgba(${sq.accentRgb}, ${pulse + (lightsAlpha > 0.4 ? 0.16 : 0.05)})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(${sq.accentRgb}, 0.62)`;
        ctx.lineWidth = Math.max(0.8, 1.0 * rect.scale);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (ag.hasCoffeeOnDesk && ag.deskState === 'busy') {
      const sp = EXEC_DESK_COFFEE_STEAM_UV[ag.bp.deskId];
      const bx = rect.ox + sp.u * rect.drawW;
      const by = rect.oy + sp.v * rect.drawH;
      ctx.save();
      for (let k = 0; k < 2; k += 1) {
        const phase = (now * 0.0007 + k * 0.5) % 1;
        const sy = by - phase * 18 * rect.scale;
        const sx = bx + Math.sin(phase * Math.PI * 2 + k) * 2.8 * rect.scale;
        ctx.fillStyle = `rgba(255, 255, 255, ${(1 - phase) * 0.36})`;
        ctx.beginPath();
        ctx.arc(sx, sy, (2.2 + phase * 2.5) * rect.scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function render(now: number) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vpW = canvas.clientWidth || 1280;
    const vpH = canvas.clientHeight || 720;
    if (canvas.width !== Math.round(vpW * dpr) || canvas.height !== Math.round(vpH * dpr)) {
      canvas.width = Math.round(vpW * dpr);
      canvas.height = Math.round(vpH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const solar = computeSolarWeights(solarHour);
    const isNoirDom = solar.noir >= 0.5;
    // Exact outer studio backdrop smoothly interpolating Day (#F1F2ED) <-> Noir (#0E0F12)
    ctx.fillStyle = blendHex([241, 242, 237], [14, 15, 18], solar.noir);
    ctx.fillRect(0, 0, vpW, vpH);

    const rect = computeStageRect(vpW, vpH);
    const baseImg = assets.bg.day;
    if (!baseImg.complete || baseImg.naturalWidth === 0) return;

    // Layer 0: Smooth 3-stage pixel-locked solar background (Day -> Golden Hour -> OLED Noir)
    ctx.drawImage(assets.bg.day, rect.ox, rect.oy, rect.drawW, rect.drawH);
    if (solar.golden > 0.01 && assets.bg.golden.complete) {
      ctx.save();
      ctx.globalAlpha = solar.golden;
      ctx.drawImage(assets.bg.golden, rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.restore();
    }
    if (solar.noir > 0.01 && assets.bg.noir.complete) {
      ctx.save();
      ctx.globalAlpha = solar.noir;
      ctx.drawImage(assets.bg.noir, rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.restore();
    }

    // Layer 0.2: Glowing `iNVTRY` wall logo backlight & evening architectural cove lighting!
    if (lightsAlpha > 0.02) {
      const logoPulse = 0.88 + Math.sin(now * 0.0022) * 0.12;
      drawPatch(assets.logoLight, EXEC_LOGO_LIGHT_UV, rect, lightsAlpha * logoPulse * (0.45 + solar.noir * 0.55));
    }

    // Layer 0.3: Window-clipped Live `/app` Weather FX (strictly outside panoramic glass!)
    renderWindowWeather(rect, now);

    // Layer 0.4: Progressive Sliding Architectural Curtains (left + right panels closing smoothly!)
    if (curtainAlpha > 0.01) {
      const curImg = isNoirDom ? assets.curtain.noir : assets.curtain.day;
      if (curImg.complete && curImg.naturalWidth > 0) {
        const cx = rect.ox + EXEC_CURTAIN_PATCH_UV.u1 * rect.drawW;
        const cy = rect.oy + EXEC_CURTAIN_PATCH_UV.v1 * rect.drawH;
        const cw = (EXEC_CURTAIN_PATCH_UV.u2 - EXEC_CURTAIN_PATCH_UV.u1) * rect.drawW;
        const ch = (EXEC_CURTAIN_PATCH_UV.v2 - EXEC_CURTAIN_PATCH_UV.v1) * rect.drawH;
        const halfDraw = cw * 0.5 * curtainAlpha;
        ctx.save();
        // Left curtain panel sliding right + right curtain panel sliding left
        ctx.beginPath();
        ctx.rect(cx, cy, halfDraw + 2, ch);
        ctx.rect(cx + cw - halfDraw - 2, cy, halfDraw + 2, ch);
        ctx.clip();
        ctx.drawImage(curImg, cx, cy, cw, ch);
        ctx.restore();
      }
    }

    // Layer 0.5: Dynamic Per-Desk Daily State Patches (`clean` / `busy` / `nolaptop` + individual desk lamp!)
    for (const ag of agents) {
      const did: DeskId = ag.bp.deskId;
      const dRect = EXEC_DESK_PATCH_UVS[did];
      const set = assets.deskPatches[did];
      if (ag.deskState === 'busy') {
        drawPatch(isNoirDom ? set.busyNoir : set.busyDay, dRect, rect, 1);
      } else if (ag.deskState === 'nolaptop') {
        drawPatch(isNoirDom ? set.nolaptopNoir : set.nolaptopDay, dRect, rect, 1);
      }
      // Individual executive brass desk lamp lights up warmly when working after sunset!
      if (lightsAlpha > 0.15 && (ag.deskLampActive || lightsMode === 'on') && isNoirDom) {
        drawPatch(set.litNoir, dRect, rect, lightsAlpha * (ag.deskState === 'nolaptop' ? 0.25 : 0.72));
      }
    }

    // Layer 0.7: Pixel-Locked Feathered Open Automatic Sliding Door Patch
    if (doorOpenAlpha > 0.01) {
      drawPatch(isNoirDom ? assets.doorOpen.noir : assets.doorOpen.day, EXEC_DOOR_PATCH_UV, rect, doorOpenAlpha);
    }

    // Optional Walkmask & A* Route Visual Debug Layer
    if (showWalkmask) {
      ctx.save();
      const drawPoly = (pts: readonly UVPoint[], fill: string, stroke: string) => {
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const sx = rect.ox + p.u * rect.drawW;
          const sy = rect.oy + p.v * rect.drawH;
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      };
      drawPoly(SUITE_INTERIOR_FLOOR_POLY, 'rgba(74, 222, 128, 0.14)', 'rgba(74, 222, 128, 0.65)');
      drawPoly(SUITE_DOORWAY_CORRIDOR_POLY, 'rgba(56, 189, 248, 0.18)', 'rgba(56, 189, 248, 0.8)');
      for (const obs of SUITE_OBSTACLE_POLYS) {
        drawPoly(obs, 'rgba(248, 113, 113, 0.22)', 'rgba(248, 113, 113, 0.85)');
      }
      for (const ag of agents) {
        if (ag.activity === 'WALKING' && ag.path.length > 1) {
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 2.2;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ag.path.forEach((p, idx) => {
            const sx = rect.ox + p.u * rect.drawW;
            const sy = rect.oy + p.v * rect.drawH;
            if (idx === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          });
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    // Unified Y-Depth Queue combining 3 Chroma-Key Animated Executives + 4 Dynamic Foreground Occlusion Layers
    type DrawItem = { depthV: number; draw: () => void };
    const queue: DrawItem[] = [];
    const ceoAgent = agents.find((a) => a.bp.id === 'exec-ceo')!;
    const aroAgent = agents.find((a) => a.bp.id === 'exec-aro')!;
    const ctoAgent = agents.find((a) => a.bp.id === 'exec-cto')!;

    const pickDeskOcc = (
      set: {
        cleanNoir: HTMLImageElement;
        cleanDay: HTMLImageElement;
        busyNoir: HTMLImageElement;
        busyDay: HTMLImageElement;
        nolaptopNoir: HTMLImageElement;
        nolaptopDay: HTMLImageElement;
      },
      st: DeskVisualState
    ) =>
      st === 'busy'
        ? isNoirDom
          ? set.busyNoir
          : set.busyDay
        : st === 'nolaptop'
          ? isNoirDom
            ? set.nolaptopNoir
            : set.nolaptopDay
          : isNoirDom
            ? set.cleanNoir
            : set.cleanDay;

    for (const occ of EXEC_OCCLUSION_LAYERS) {
      queue.push({
        depthV: occ.depthV,
        draw: () => {
          let img: HTMLImageElement;
          let deskOwner: SimExecutiveAgent | null = null;
          if (occ.id === 'ceo-desk') {
            img = pickDeskOcc(assets.occ.ceo, ceoAgent.deskState);
            deskOwner = ceoAgent;
          } else if (occ.id === 'aro-desk') {
            img = pickDeskOcc(assets.occ.aro, aroAgent.deskState);
            deskOwner = aroAgent;
          } else if (occ.id === 'cto-desk') {
            img = pickDeskOcc(assets.occ.cto, ctoAgent.deskState);
            deskOwner = ctoAgent;
          } else {
            img =
              doorOpenAlpha > 0.35
                ? isNoirDom
                  ? assets.occ.doorOpen.noir
                  : assets.occ.doorOpen.day
                : isNoirDom
                  ? assets.occ.doorClosed.noir
                  : assets.occ.doorClosed.day;
          }
          if (img.complete && img.naturalWidth > 0) {
            ctx.drawImage(img, rect.ox, rect.oy, rect.drawW, rect.drawH);
          }
          if (deskOwner) {
            renderDeskScreenAndSteamForAgent(deskOwner, rect, now);
          }
        },
      });
    }

    // Solar directional shadow vector for walking characters
    const sunShiftX = ((solarHour - 12.5) / 6) * 8 * rect.scale;
    const sunShadowOp = isNoirDom ? 0.36 : 0.24 * (1 - curtainAlpha * 0.45);

    for (const ag of agents) {
      queue.push({
        depthV: ag.v,
        draw: () => {
          const sx = rect.ox + ag.u * rect.drawW;
          const sy = rect.oy + ag.v * rect.drawH;
          const targetH = ag.bp.heightRatio * rect.drawH;

          // Select smooth 4-frame walk, bespoke laptop carry, or live 3-frame seated typing sprite!
          let spriteKey = `${ag.bp.spriteKey}-walk-0`;
          let flipX = false;
          let bob = 0;

          if (ag.activity === 'SEATED') {
            const isBusy = ag.drives.workIntensity > 68;
            const phase = Math.floor(ag.typingClock) % (isBusy ? 4 : 3);
            const tIdx = isBusy ? (phase === 0 || phase === 2 ? 2 : 1) : phase === 1 ? 1 : 0;
            spriteKey = `${ag.bp.spriteKey}-type-${tIdx}`;
            flipX = false; // All 3 chroma seated sheets already face their exact desk angle!
          } else if (ag.activity === 'WALKING') {
            const strideFrame = Math.floor(ag.strideDist * 38) % 4;
            spriteKey = ag.carryingLaptop
              ? `${ag.bp.spriteKey}-carry`
              : `${ag.bp.spriteKey}-walk-${strideFrame}`;
            flipX = ag.facingLeft; // All walk/carry sprites natively face RIGHT (+X)
            bob = Math.abs(Math.sin(ag.strideDist * 38 * (Math.PI * 0.5))) * (targetH * 0.028);
          } else {
            // Standing at Espresso Bar / Window / Peer Desk
            spriteKey = ag.carryingLaptop ? `${ag.bp.spriteKey}-carry` : `${ag.bp.spriteKey}-walk-1`;
            flipX = ag.facingLeft;
          }

          const sp = assets.sprites.get(spriteKey);

          // Dynamic directional ground shadow (shifts with solar hour & softens when curtains close!)
          if (ag.activity !== 'SEATED') {
            ctx.save();
            ctx.fillStyle = `rgba(0, 0, 0, ${sunShadowOp})`;
            ctx.beginPath();
            ctx.ellipse(sx + sunShiftX * 0.45, sy - 1, targetH * 0.23, targetH * 0.085, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          if (selectedId === ag.bp.id) {
            ctx.save();
            ctx.strokeStyle = '#D6B889';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.ellipse(sx, sy - 2, targetH * 0.28, targetH * 0.105, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          if (sp && sp.complete && sp.naturalWidth > 0) {
            const drawW = targetH * (sp.naturalWidth / sp.naturalHeight);
            ctx.save();
            ctx.translate(sx, sy - bob);
            if (flipX) ctx.scale(-1, 1);
            ctx.drawImage(sp, -drawW * 0.5, -targetH, drawW, targetH);
            ctx.restore();

            // Ceramic coffee mug carried cleanly when returning from Espresso Bar
            if (ag.carryingCoffee && ag.activity !== 'SEATED') {
              const mugX = sx + (ag.facingLeft ? -drawW * 0.30 : drawW * 0.30);
              const mugY = sy - targetH * 0.44 - bob;
              ctx.save();
              ctx.fillStyle = '#F5F5F4';
              ctx.strokeStyle = '#52525B';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.roundRect(mugX - 3.5, mugY - 4.5, 7, 8, 1.5);
              ctx.fill();
              ctx.stroke();
              ctx.restore();
            }
          }
        },
      });
    }

    queue.sort((a, b) => a.depthV - b.depthV);
    for (const item of queue) item.draw();

    // Volumetric solar sun shafts sweeping over floor & desks (dimmed automatically when curtains close!)
    renderSolarShafts(rect, solar);

    // Crisp Apple HIG name tags & live speech bubbles
    const uiScale = vpW < 520 ? 0.78 : 1.0;
    for (const ag of agents) {
      const sx = rect.ox + ag.u * rect.drawW;
      const sy = rect.oy + ag.v * rect.drawH;
      const targetH = ag.bp.heightRatio * rect.drawH;
      const badgeY = sy - targetH - 12 * uiScale;

      ctx.save();
      const roleShort = ag.bp.id === 'exec-ceo' ? 'CEO' : ag.bp.id === 'exec-aro' ? 'ARO' : 'CTO';
      const label = `${ag.bp.nickname} · ${roleShort}`;
      ctx.font = `600 ${Math.round(10.5 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
      const tw = ctx.measureText(label).width + 16 * uiScale;
      const bh = 18 * uiScale;
      ctx.fillStyle = isNoirDom ? 'rgba(15, 17, 21, 0.86)' : 'rgba(255, 255, 255, 0.92)';
      ctx.strokeStyle = selectedId === ag.bp.id ? '#D6B889' : isNoirDom ? 'rgba(255,255,255,0.16)' : 'rgba(24,24,27,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx - tw * 0.5, badgeY - bh * 0.5, tw, bh, bh * 0.5);
      ctx.fill();
      ctx.stroke();

      // Status dot: green = walking/busy, amber = high-speed sprint typing, grey = calm seated
      ctx.fillStyle =
        ag.activity !== 'SEATED' ? '#4ADE80' : ag.drives.workIntensity > 68 ? '#F59E0B' : '#A1A1AA';
      ctx.beginPath();
      ctx.arc(sx - tw * 0.5 + 7.5 * uiScale, badgeY, 2.4 * uiScale, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isNoirDom ? '#F4F4F5' : '#18181B';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, sx - tw * 0.5 + 13 * uiScale, badgeY + 0.5);

      if (ag.speech) {
        ctx.font = `600 ${Math.round(11 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
        const sw = ctx.measureText(ag.speech).width + 18 * uiScale;
        const sh = 22 * uiScale;
        const sbY = badgeY - 24 * uiScale;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.strokeStyle = 'rgba(24, 24, 27, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(sx - sw * 0.5, sbY - sh * 0.5, sw, sh, sh * 0.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#18181B';
        ctx.textAlign = 'center';
        ctx.fillText(ag.speech, sx, sbY + 0.5);
      }
      ctx.restore();
    }
  }

  let rafId = 0;
  let lastTs = performance.now();
  function loop(now: number) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    stepFrame(dt);
    render(now);
    rafId = requestAnimationFrame(loop);
  }
  rafId = requestAnimationFrame(loop);

  return {
    setSolarHour(h) {
      solarHour = ((h % 24) + 24) % 24;
    },
    setWeather(w) {
      weather = w;
    },
    setCurtainsClosed(closed) {
      curtainsClosed = closed;
      pushLog('의장님', closed ? '임원실 커튼 닫기 실행' : '임원실 커튼 열기 실행');
    },
    setLightsMode(mode) {
      lightsMode = mode;
    },
    setShowWalkmask(show) {
      showWalkmask = show;
    },
    focusPreset(preset) {
      if (preset === 'ALL') {
        cam.targetU = 0.5;
        cam.targetV = 0.52;
        cam.targetZoom = 1.0;
      } else if (preset === 'CEO') {
        cam.targetU = 0.545;
        cam.targetV = 0.455;
        cam.targetZoom = 2.35;
      } else if (preset === 'ARO') {
        cam.targetU = 0.415;
        cam.targetV = 0.565;
        cam.targetZoom = 2.35;
      } else if (preset === 'CTO') {
        cam.targetU = 0.585;
        cam.targetV = 0.665;
        cam.targetZoom = 2.35;
      } else if (preset === 'DOOR') {
        cam.targetU = 0.355;
        cam.targetV = 0.705;
        cam.targetZoom = 2.4;
      } else if (preset === 'ESPRESSO') {
        cam.targetU = 0.705;
        cam.targetV = 0.565;
        cam.targetZoom = 2.35;
      } else if (preset === 'WINDOW') {
        cam.targetU = 0.38;
        cam.targetV = 0.36;
        cam.targetZoom = 2.15;
      }
    },
    triggerAppEvent(kind) {
      const ceo = agents.find((a) => a.bp.id === 'exec-ceo')!;
      const aro = agents.find((a) => a.bp.id === 'exec-aro')!;
      const cto = agents.find((a) => a.bp.id === 'exec-cto')!;

      if (kind === 'meeting-laptop') {
        dispatchExecutiveAction(
          aro,
          navGrid,
          EXEC_OUTSIDE_LANDING_UV,
          'MEETING_LAPTOP_OUT',
          '스타라이트 노트북 챙겨 회의실 다녀오겠습니다!',
          '개인 노트북 지참 · 자동문 통과 회의 이동',
          { carryingLaptop: true }
        );
        pushLog('Mirror', '스타라이트 화이트 노트북 지참(책상에서 제거) → 자동문 통과');
      } else if (kind === 'busy-sprint') {
        for (const ag of agents) {
          ag.drives.workIntensity = 94;
          if (ag.activity === 'SEATED') {
            ag.deskState = 'busy';
            ag.hasCoffeeOnDesk = true;
            ag.coffeeRemainingSec = 60;
            ag.statusKo = `${ag.bp.laptopModelKo} 초집중 스프린트 중`;
          }
        }
        cto.speech = '듀얼모니터 전체 켜고 배포 파이프라인 검증 중!';
        ceo.speech = '의장님 보고안 최종 점검 들어갑니다.';
        pushLog('Forge', '전 임원 집중 스프린트(고속 타이핑 + 듀얼모니터/노트북 점등)');
      } else if (kind === 'espresso-break') {
        const pick = agents.find((a) => a.activity === 'SEATED') ?? cto;
        dispatchExecutiveAction(
          pick,
          navGrid,
          EXEC_ESPRESSO_SPOT_UV,
          'ESPRESSO',
          '에스프레소 한 잔 내려서 책상으로 가져갈게요.',
          '에스프레소 바 이동 중'
        );
        pushLog(pick.bp.nickname, '에스프레소 바 이동 → 커피 추출 후 책상 배치');
      } else if (kind === 'exec-huddle') {
        triggerHuddleAll(agents, navGrid, pushLog);
      }
    },
    handlePlatformBridgeEvent(ev) {
      const ag =
        agents.find((a) => a.bp.id === ev.agentId || a.bp.nickname.toLowerCase() === ev.agentId.toLowerCase()) ??
        agents[2];
      const action = ev.action.toUpperCase();
      const tag = ev.sourceApp ? `[${ev.sourceApp}] ` : '';

      if (action === 'CURTAIN' && typeof ev.curtainsClosed === 'boolean') {
        curtainsClosed = ev.curtainsClosed;
        pushLog(ag.bp.nickname, `${tag}외부 연동 → 커튼 ${ev.curtainsClosed ? '닫기' : '열기'}`);
        return;
      }
      if (action === 'LIGHTS' && ev.lightsMode) {
        lightsMode = ev.lightsMode;
        pushLog(ag.bp.nickname, `${tag}외부 연동 → 조명 모드(${ev.lightsMode})`);
        return;
      }
      if (action === 'MEETING') {
        dispatchExecutiveAction(
          ag,
          navGrid,
          EXEC_OUTSIDE_LANDING_UV,
          'MEETING_LAPTOP_OUT',
          ev.title,
          `${tag}${ev.title}`,
          { carryingLaptop: true }
        );
        pushLog(ag.bp.nickname, `${tag}외부 회의 이벤트 → 노트북 지참 자동문 통과`);
        return;
      }
      if (action === 'BREAK') {
        dispatchExecutiveAction(
          ag,
          navGrid,
          EXEC_ESPRESSO_SPOT_UV,
          'ESPRESSO',
          ev.title,
          `${tag}${ev.title}`
        );
        pushLog(ag.bp.nickname, `${tag}휴식 이벤트 → 에스프레소 바 이동`);
        return;
      }

      // Priority 1 Real Work / Approval Request override
      ag.drives.workIntensity = ev.workIntensity ?? 92;
      ag.statusKo = `${tag}${ev.title}`;
      ag.speech = ev.title.slice(0, 38);
      if (ag.activity === 'SEATED') {
        ag.deskState = 'busy';
      }
      pushLog(ag.bp.nickname, `${tag}${ev.title}`);
    },
    syncExternalTelemetry(events) {
      for (const ev of events) {
        const ag = agents.find((a) => a.bp.id === ev.actorId);
        if (!ag) continue;
        ag.statusKo = ev.textKo;
        ag.drives.workIntensity = 88;
        if (ag.activity === 'SEATED') {
          ag.deskState = 'busy';
          ag.speech = ev.textKo.slice(0, 34);
        }
      }
    },
    getSnapshot: buildSnapshot,
    destroy() {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
