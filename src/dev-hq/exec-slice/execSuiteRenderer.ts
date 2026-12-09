/**
 * Executive Triumvirate 1-Room Vertical Slice — Pre-Rendered 2D Canvas Engine
 *
 * Renders:
 *   Layer 0: Full NB3 baked room (OLED Noir or Daylight White, 100% unified lighting & shadows)
 *   Layer 0.5: Pixel-locked Open Automatic Sliding Door delta patch (smooth cross-fade on proximity)
 *   Layer 1..N (Depth-sorted by floor Y):
 *     - 3 Defringed NB3 Executive Sprites (seated/walking + coffee mug + speech bubble + HIG badge)
 *     - 4 Real Baked Foreground Occlusion Cutouts (CEO desk, ARO desk, CTO desk, Door partition wall)
 *
 * Guarantees responsive auto-fit framing on wide desktop (1440x900), narrow desktop (950x1080),
 * and mobile (390x844) without cutting off the room!
 */

import {
  buildSuiteWalkmaskGrid,
  EXEC_DOOR_PATCH_UV,
  EXEC_DOOR_THRESHOLD_UV,
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_HUDDLE_SPOTS,
  EXEC_INSIDE_FOYER_UV,
  EXEC_OCCLUSION_LAYERS,
  EXEC_OUTSIDE_LANDING_UV,
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  findWalkmaskPath,
  SUITE_DOORWAY_CORRIDOR_POLY,
  SUITE_INTERIOR_FLOOR_POLY,
  SUITE_OBSTACLE_POLYS,
  type ExecActorBlueprint,
  type UVPoint,
} from './execSuiteSceneData.ts';

export type SliceCameraPreset = 'ALL' | 'CEO' | 'ARO' | 'CTO' | 'DOOR' | 'ESPRESSO';
export type SliceAppEventKind = 'github-pr' | 'audit-errand' | 'espresso-break' | 'exec-huddle';

export interface ExecLiveActorState {
  readonly id: ExecActorBlueprint['id'];
  readonly name: string;
  readonly nickname: string;
  readonly roleKo: string;
  readonly portraitSrc: string;
  readonly statusKo: string;
  readonly activity: 'SEATED' | 'WALKING' | 'ACTIVITY';
  readonly carryingCoffee: boolean;
}

export interface ExecSuiteController {
  setTheme: (theme: 'noir' | 'day') => void;
  setShowWalkmask: (show: boolean) => void;
  focusPreset: (preset: SliceCameraPreset) => void;
  triggerAppEvent: (kind: SliceAppEventKind) => void;
  syncExternalTelemetry: (events: readonly { actorId: string; textKo: string }[]) => void;
  getActorsSnapshot: () => ExecLiveActorState[];
  destroy: () => void;
}

interface SimExec {
  readonly bp: ExecActorBlueprint;
  u: number;
  v: number;
  facingLeft: boolean;
  activity: 'SEATED' | 'WALKING' | 'ACTIVITY';
  path: UVPoint[];
  pathIdx: number;
  phase: 'IDLE' | 'GOING_TARGET' | 'AT_TARGET' | 'RETURNING';
  targetKind: 'NONE' | 'ESPRESSO' | 'DOOR_OUT' | 'HUDDLE' | 'BRIEF_CEO';
  timer: number;
  speech: string | null;
  statusKo: string;
  carryingCoffee: boolean;
}

function loadImg(src: string): HTMLImageElement {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  return img;
}

export function mountExecSuiteSlice(
  canvas: HTMLCanvasElement,
  options: {
    initialTheme?: 'noir' | 'day';
    onSelectActor?: (actor: ExecLiveActorState | null) => void;
    onStateChange?: (actors: ExecLiveActorState[], doorOpen: boolean) => void;
  } = {}
): ExecSuiteController {
  const ctx = canvas.getContext('2d')!;
  const navGrid = buildSuiteWalkmaskGrid();
  let theme: 'noir' | 'day' = options.initialTheme ?? 'noir';
  let showWalkmask = false;
  let selectedId: ExecActorBlueprint['id'] | null = null;

  // Smooth camera state in normalized stage coordinates (center = 0.5, 0.5)
  const cam = {
    focusU: 0.5,
    focusV: 0.52,
    zoom: 1.0,
    targetU: 0.5,
    targetV: 0.52,
    targetZoom: 1.0,
  };

  // Load pixel-locked backgrounds, door patches, occlusion layers, and defringed sprites
  const basePath = '/assets/dev-hq/exec-slice';
  const assets = {
    bg: {
      noir: loadImg(`${basePath}/suite-noir-closed.webp`),
      day: loadImg(`${basePath}/suite-day-closed.webp`),
    },
    doorOpen: {
      noir: loadImg(`${basePath}/door-open-noir.webp`),
      day: loadImg(`${basePath}/door-open-day.webp`),
    },
    occ: {
      noir: {
        'ceo-desk': loadImg(`${basePath}/occ-ceo-desk-noir.webp`),
        'aro-desk': loadImg(`${basePath}/occ-aro-desk-noir.webp`),
        'cto-desk': loadImg(`${basePath}/occ-cto-desk-noir.webp`),
        'door-wall-closed': loadImg(`${basePath}/occ-door-wall-closed-noir.webp`),
        'door-wall-open': loadImg(`${basePath}/occ-door-wall-open-noir.webp`),
      },
      day: {
        'ceo-desk': loadImg(`${basePath}/occ-ceo-desk-day.webp`),
        'aro-desk': loadImg(`${basePath}/occ-aro-desk-day.webp`),
        'cto-desk': loadImg(`${basePath}/occ-cto-desk-day.webp`),
        'door-wall-closed': loadImg(`${basePath}/occ-door-wall-closed-day.webp`),
        'door-wall-open': loadImg(`${basePath}/occ-door-wall-open-day.webp`),
      },
    },
    sprites: new Map<string, HTMLImageElement>(),
  };

  for (const bp of EXEC_TRIUMVIRATE_BLUEPRINTS) {
    for (const suf of ['', '-seated', '-seated-back', '-walk', '-walk-handsfree']) {
      const k = `${bp.spriteKey}${suf}`;
      assets.sprites.set(k, loadImg(`${basePath}/sprites/${k}.webp`));
    }
  }

  // Initialize the 3 Executives cleanly seated in their baked chairs
  const execs: SimExec[] = EXEC_TRIUMVIRATE_BLUEPRINTS.map((bp, i) => ({
    bp,
    u: bp.seatUV.u,
    v: bp.seatUV.v,
    facingLeft: bp.seatedFlipX,
    activity: 'SEATED',
    path: [],
    pathIdx: 0,
    phase: 'IDLE',
    targetKind: 'NONE',
    timer: 5 + i * 4.5,
    speech: null,
    statusKo: bp.defaultStatusKo,
    carryingCoffee: false,
  }));

  let doorOpenAlpha = 0;
  let lastNotifiedDoor = false;
  let lastNotifyTs = 0;

  function dispatchWalk(
    ex: SimExec,
    destUV: UVPoint,
    targetKind: SimExec['targetKind'],
    speech: string,
    statusKo: string
  ) {
    const startUV = ex.activity === 'SEATED' ? ex.bp.standUV : { u: ex.u, v: ex.v };
    const route = findWalkmaskPath(navGrid, startUV, destUV);
    ex.u = startUV.u;
    ex.v = startUV.v;
    ex.path = route;
    ex.pathIdx = 0;
    ex.activity = 'WALKING';
    ex.phase = 'GOING_TARGET';
    ex.targetKind = targetKind;
    ex.speech = speech;
    ex.statusKo = statusKo;
    ex.carryingCoffee = false;
  }

  function returnToDesk(ex: SimExec, speech: string | null, carryingCoffee: boolean) {
    const route = findWalkmaskPath(navGrid, { u: ex.u, v: ex.v }, ex.bp.standUV);
    ex.path = route;
    ex.pathIdx = 0;
    ex.activity = 'WALKING';
    ex.phase = 'RETURNING';
    ex.speech = speech;
    ex.carryingCoffee = carryingCoffee;
    ex.statusKo = carryingCoffee ? '에스프레소 한 잔 챙겨 자리로 복귀 중' : '업무 자리로 복귀 중';
  }

  function triggerAppEvent(kind: SliceAppEventKind) {
    const ceo = execs.find((e) => e.bp.id === 'exec-ceo')!;
    const aro = execs.find((e) => e.bp.id === 'exec-aro')!;
    const cto = execs.find((e) => e.bp.id === 'exec-cto')!;

    if (kind === 'github-pr') {
      dispatchWalk(
        cto,
        { u: 0.562, v: 0.576 },
        'BRIEF_CEO',
        'GitHub PR #84 통과! 의장님 보고 전 검토 요청드립니다.',
        'GitHub PR 머지 브리핑 진행 중'
      );
      ceo.speech = '좋습니다 Forge, 핵심 변경점 바로 확인하죠.';
      ceo.statusKo = 'CTO GitHub PR 브리핑 수신 중';
    } else if (kind === 'audit-errand') {
      dispatchWalk(
        aro,
        EXEC_OUTSIDE_LANDING_UV,
        'DOOR_OUT',
        '감사 리포트 전달하고 잠시 다녀오겠습니다.',
        '자동문 통과 · 외부 부서 감사 점검 중'
      );
    } else if (kind === 'espresso-break') {
      const candidate = execs.find((e) => e.activity === 'SEATED') ?? cto;
      dispatchWalk(
        candidate,
        EXEC_ESPRESSO_SPOT_UV,
        'ESPRESSO',
        '에스프레소 한 잔만 내리고 올게요.',
        '임원실 에스프레소 바 이용 중'
      );
    } else if (kind === 'exec-huddle') {
      dispatchWalk(ceo, EXEC_HUDDLE_SPOTS[0], 'HUDDLE', '임원 3인 긴급 동기화 시작합시다.', '임원 3인 스탠드업 허들 진행 중');
      dispatchWalk(aro, EXEC_HUDDLE_SPOTS[1], 'HUDDLE', '품질 게이트 지표 공유드립니다.', '임원 3인 스탠드업 허들 진행 중');
      dispatchWalk(cto, EXEC_HUDDLE_SPOTS[2], 'HUDDLE', '빌드·배포 현황 바로 보고하겠습니다.', '임원 3인 스탠드업 허들 진행 중');
    }
  }

  function snapshotActors(): ExecLiveActorState[] {
    return execs.map((e) => ({
      id: e.bp.id,
      name: e.bp.name,
      nickname: e.bp.nickname,
      roleKo: e.bp.roleKo,
      portraitSrc: e.bp.portraitSrc,
      statusKo: e.statusKo,
      activity: e.activity,
      carryingCoffee: e.carryingCoffee,
    }));
  }

  // Compute responsive contain rect so the 1344x756 room NEVER clips on narrow windows or mobile!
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

  // Interactive drag / zoom / click-to-select executive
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
    const vpW = canvas.clientWidth || 1280;
    const vpH = canvas.clientHeight || 720;
    const rect = computeStageRect(vpW, vpH);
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
      let hit: SimExec | null = null;
      let bestDist = 48;
      for (const ex of execs) {
        const sx = rect.ox + ex.u * rect.drawW;
        const sy = rect.oy + ex.v * rect.drawH - ex.bp.heightRatio * rect.drawH * 0.5;
        const d = Math.hypot(cx - sx, cy - sy);
        if (d < bestDist) {
          bestDist = d;
          hit = ex;
        }
      }
      selectedId = hit ? hit.bp.id : null;
      options.onSelectActor?.(
        hit
          ? {
              id: hit.bp.id,
              name: hit.bp.name,
              nickname: hit.bp.nickname,
              roleKo: hit.bp.roleKo,
              portraitSrc: hit.bp.portraitSrc,
              statusKo: hit.statusKo,
              activity: hit.activity,
              carryingCoffee: hit.carryingCoffee,
            }
          : null
      );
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

  function stepSim(dt: number) {
    // Smooth camera lerp
    const lerp = Math.min(1, dt * 7);
    cam.focusU += (cam.targetU - cam.focusU) * lerp;
    cam.focusV += (cam.targetV - cam.focusV) * lerp;
    cam.zoom += (cam.targetZoom - cam.zoom) * lerp;

    for (const ex of execs) {
      if (ex.activity === 'WALKING') {
        const pt = ex.path[ex.pathIdx];
        if (!pt) {
          ex.activity = 'SEATED';
          continue;
        }
        const du = pt.u - ex.u;
        const dv = pt.v - ex.v;
        const dist = Math.hypot(du, dv);
        const speed = 0.085; // Calm, realistic human walking pace
        if (Math.abs(du) > 0.001) {
          ex.facingLeft = du < 0;
        }
        if (dist <= speed * dt) {
          ex.u = pt.u;
          ex.v = pt.v;
          ex.pathIdx += 1;
          if (ex.pathIdx >= ex.path.length) {
            if (ex.phase === 'RETURNING') {
              ex.u = ex.bp.seatUV.u;
              ex.v = ex.bp.seatUV.v;
              ex.activity = 'SEATED';
              ex.phase = 'IDLE';
              ex.targetKind = 'NONE';
              ex.speech = null;
              ex.carryingCoffee = false;
              ex.statusKo = ex.bp.defaultStatusKo;
              ex.timer = 9 + Math.random() * 10;
            } else {
              ex.activity = 'ACTIVITY';
              ex.phase = 'AT_TARGET';
              ex.timer = ex.targetKind === 'DOOR_OUT' ? 2.6 : 4.2;
              if (ex.targetKind === 'ESPRESSO') {
                ex.speech = '에스프레소 향 좋네요.';
                ex.carryingCoffee = true;
              } else if (ex.targetKind === 'DOOR_OUT') {
                ex.speech = '외부 부서 확인 완료, 복귀합니다.';
              }
            }
          }
        } else {
          ex.u += (du / dist) * speed * dt;
          ex.v += (dv / dist) * speed * dt;
        }
      } else if (ex.activity === 'ACTIVITY') {
        ex.timer -= dt;
        if (ex.timer <= 0) {
          const carry = ex.targetKind === 'ESPRESSO';
          returnToDesk(ex, carry ? '커피 챙겨서 자리로 갑니다.' : null, carry);
        }
      } else {
        ex.timer -= dt;
        if (ex.timer <= 0) {
          const busy = execs.filter((x) => x.activity !== 'SEATED').length;
          if (busy < 1) {
            const roll = Math.random();
            if (roll < 0.45) {
              dispatchWalk(
                ex,
                EXEC_ESPRESSO_SPOT_UV,
                'ESPRESSO',
                '커피 한 잔만 뽑고 올게요.',
                '임원실 에스프레소 바 이용 중'
              );
            } else if (roll < 0.8) {
              dispatchWalk(
                ex,
                EXEC_OUTSIDE_LANDING_UV,
                'DOOR_OUT',
                '복도 잠깐 다녀올게요.',
                '자동문 통과 · 외부 확인 중'
              );
            } else {
              dispatchWalk(
                ex,
                EXEC_INSIDE_FOYER_UV,
                'HUDDLE',
                '임원실 현황 한 번 둘러보죠.',
                '임원실 라운지 점검 중'
              );
            }
          } else {
            ex.timer = 6 + Math.random() * 6;
          }
        }
      }
    }

    // Automatic Sliding Glass Door proximity sensor
    let nearestDoor = Infinity;
    for (const ex of execs) {
      if (ex.activity === 'SEATED') continue;
      const d = Math.hypot(ex.u - EXEC_DOOR_THRESHOLD_UV.u, ex.v - EXEC_DOOR_THRESHOLD_UV.v);
      if (d < nearestDoor) nearestDoor = d;
    }
    const targetOpen = nearestDoor < 0.095 ? 1 : 0;
    doorOpenAlpha += (targetOpen - doorOpenAlpha) * Math.min(1, dt * 7.5);
    if (doorOpenAlpha < 0.005) doorOpenAlpha = 0;
    if (doorOpenAlpha > 0.995) doorOpenAlpha = 1;

    const now = performance.now();
    const isDoorOpen = doorOpenAlpha > 0.3;
    if (isDoorOpen !== lastNotifiedDoor || now - lastNotifyTs > 600) {
      lastNotifiedDoor = isDoorOpen;
      lastNotifyTs = now;
      options.onStateChange?.(snapshotActors(), isDoorOpen);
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

    // Exact studio backdrop matching the baked room outer edges!
    ctx.fillStyle = theme === 'noir' ? '#0E0F12' : '#F1F2ED';
    ctx.fillRect(0, 0, vpW, vpH);

    const rect = computeStageRect(vpW, vpH);
    const bgImg = assets.bg[theme];
    if (!bgImg.complete || bgImg.naturalWidth === 0) return;

    // Layer 0: Full NB3 Baked Furnished Room
    ctx.drawImage(bgImg, rect.ox, rect.oy, rect.drawW, rect.drawH);

    // Layer 0.5: Pixel-Locked Automatic Sliding Door OPEN Patch
    const doorImg = assets.doorOpen[theme];
    if (doorOpenAlpha > 0.01 && doorImg.complete && doorImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = doorOpenAlpha;
      const dx = rect.ox + EXEC_DOOR_PATCH_UV.u1 * rect.drawW;
      const dy = rect.oy + EXEC_DOOR_PATCH_UV.v1 * rect.drawH;
      const dw = (EXEC_DOOR_PATCH_UV.u2 - EXEC_DOOR_PATCH_UV.u1) * rect.drawW;
      const dh = (EXEC_DOOR_PATCH_UV.v2 - EXEC_DOOR_PATCH_UV.v1) * rect.drawH;
      ctx.drawImage(doorImg, dx, dy, dw, dh);
      ctx.restore();
    }

    // Optional Walkmask & A* Route Visual Debug Layer (1-click inspectable!)
    if (showWalkmask) {
      ctx.save();
      const drawPoly = (pts: readonly UVPoint[], fill: string, stroke: string) => {
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.5;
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
      // Active A* paths
      for (const ex of execs) {
        if (ex.activity === 'WALKING' && ex.path.length > 1) {
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 2.2;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ex.path.forEach((p, idx) => {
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

    // Unified Y-Depth Queue combining 3 Executives + 4 Baked Foreground Occlusion Layers
    type DrawItem = { depthV: number; draw: () => void };
    const queue: DrawItem[] = [];

    for (const occ of EXEC_OCCLUSION_LAYERS) {
      queue.push({
        depthV: occ.depthV,
        draw: () => {
          const key =
            occ.id === 'door-wall'
              ? doorOpenAlpha > 0.35
                ? 'door-wall-open'
                : 'door-wall-closed'
              : occ.id;
          const img = assets.occ[theme][key];
          if (img.complete && img.naturalWidth > 0) {
            ctx.drawImage(img, rect.ox, rect.oy, rect.drawW, rect.drawH);
          }
        },
      });
    }

    for (const ex of execs) {
      queue.push({
        depthV: ex.v,
        draw: () => {
          const sx = rect.ox + ex.u * rect.drawW;
          const sy = rect.oy + ex.v * rect.drawH;
          const targetH = ex.bp.heightRatio * rect.drawH;

          const suf =
            ex.activity === 'SEATED'
              ? ex.bp.seatedSpriteSuffix
              : ex.activity === 'WALKING'
                ? ex.carryingCoffee
                  ? '-walk-handsfree'
                  : '-walk'
                : '';
          const sp = assets.sprites.get(`${ex.bp.spriteKey}${suf}`) ?? assets.sprites.get(ex.bp.spriteKey);

          // Ground contact shadow (only when walking/standing on floor)
          if (ex.activity !== 'SEATED') {
            ctx.save();
            ctx.fillStyle = theme === 'noir' ? 'rgba(0,0,0,0.42)' : 'rgba(24,24,27,0.22)';
            ctx.beginPath();
            ctx.ellipse(sx, sy - 2, targetH * 0.22, targetH * 0.085, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          // Selected subtle champagne-gold halo
          if (selectedId === ex.bp.id) {
            ctx.save();
            ctx.strokeStyle = '#D6B889';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.ellipse(sx, sy - 2, targetH * 0.28, targetH * 0.11, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          if (sp && sp.complete && sp.naturalWidth > 0) {
            const drawW = targetH * (sp.naturalWidth / sp.naturalHeight);
            const bob = ex.activity === 'WALKING' ? Math.abs(Math.sin(now * 0.011)) * (targetH * 0.035) : 0;
            const flipX = ex.activity === 'SEATED' ? ex.bp.seatedFlipX : !ex.facingLeft;
            ctx.save();
            ctx.translate(sx, sy - bob);
            if (flipX) ctx.scale(-1, 1);
            ctx.drawImage(sp, -drawW * 0.5, -targetH, drawW, targetH);
            ctx.restore();

            // Ceramic coffee cup carried cleanly in hand when returning from Espresso Bar
            if (ex.carryingCoffee && ex.activity !== 'SEATED') {
              const mugX = sx + (ex.facingLeft ? -drawW * 0.28 : drawW * 0.28);
              const mugY = sy - targetH * 0.44 - bob;
              ctx.save();
              ctx.fillStyle = '#F5F5F4';
              ctx.strokeStyle = '#71717A';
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

    // Draw crisp Apple HIG name tags & speech bubbles in a clean top UI pass (never cut by walls!)
    const uiScale = vpW < 520 ? 0.78 : 1.0;
    for (const ex of execs) {
      const sx = rect.ox + ex.u * rect.drawW;
      const sy = rect.oy + ex.v * rect.drawH;
      const targetH = ex.bp.heightRatio * rect.drawH;
      const badgeY = sy - targetH - 12 * uiScale;

      ctx.save();
      const label = `${ex.bp.nickname} · ${ex.bp.id === 'exec-ceo' ? 'CEO' : ex.bp.id === 'exec-aro' ? 'ARO' : 'CTO'}`;
      ctx.font = `600 ${Math.round(10.5 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
      const tw = ctx.measureText(label).width + 16 * uiScale;
      const bh = 18 * uiScale;
      ctx.fillStyle = theme === 'noir' ? 'rgba(15, 17, 21, 0.86)' : 'rgba(255, 255, 255, 0.92)';
      ctx.strokeStyle = selectedId === ex.bp.id ? '#D6B889' : theme === 'noir' ? 'rgba(255,255,255,0.16)' : 'rgba(24,24,27,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx - tw * 0.5, badgeY - bh * 0.5, tw, bh, bh * 0.5);
      ctx.fill();
      ctx.stroke();

      // Active green dot when walking/doing app task
      ctx.fillStyle = ex.activity === 'SEATED' ? '#A1A1AA' : '#4ADE80';
      ctx.beginPath();
      ctx.arc(sx - tw * 0.5 + 7.5 * uiScale, badgeY, 2.4 * uiScale, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = theme === 'noir' ? '#F4F4F5' : '#18181B';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, sx - tw * 0.5 + 13 * uiScale, badgeY + 0.5);

      if (ex.speech) {
        ctx.font = `600 ${Math.round(11 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
        const sw = ctx.measureText(ex.speech).width + 18 * uiScale;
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
        ctx.fillText(ex.speech, sx, sbY + 0.5);
      }
      ctx.restore();
    }
  }

  let rafId = 0;
  let lastTs = performance.now();
  function loop(now: number) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    stepSim(dt);
    render(now);
    rafId = requestAnimationFrame(loop);
  }
  rafId = requestAnimationFrame(loop);

  return {
    setTheme(next) {
      theme = next;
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
      }
    },
    triggerAppEvent,
    syncExternalTelemetry(events) {
      for (const ev of events) {
        const ex = execs.find((e) => e.bp.id === ev.actorId);
        if (!ex) continue;
        ex.statusKo = ev.textKo;
        if (ex.activity === 'SEATED') {
          ex.speech = ev.textKo.slice(0, 34);
        }
      }
    },
    getActorsSnapshot: snapshotActors,
    destroy() {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
