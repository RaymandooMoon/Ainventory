import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BOARDROOM_EXTRA_SEATS } from '../dev-hq/exec-slice/boardroomSceneData.ts';
import {
  buildSuiteWalkmaskGrid,
  EXEC_HUDDLE_SPOTS,
  findWalkmaskPath,
  NAV_GRID_COLS,
  NAV_GRID_ROWS,
  pointInPolygon,
} from '../dev-hq/exec-slice/execSuiteSceneData.ts';
import { createDefaultInvtryOfficePack } from './defaultInvtryPack.ts';
import {
  loadOfficePackFromUrl,
  validateOfficePackManifest,
  type OfficePackAgentSlotType,
  type OfficePackAgentSpec,
  type OfficePackManifest,
  type UVPoint,
} from './officePackSchema.ts';
import {
  clampCameraFocus,
  computeAnchoredZoom,
  computePinchUpdate,
  computeStageRect as computeStageRectMath,
  type StageContentBounds,
} from './stageCameraMath.ts';
import './officeStudio.css';

const STUDIO_MIN_ZOOM = 0.85;
const STUDIO_MAX_ZOOM = 4.0;
const STUDIO_DEFAULT_ZOOM = 1.0;

type EditorLayerKey =
  | 'walkable'
  | 'obstacles'
  | 'window'
  | 'agents'
  | 'spots'
  | 'screens'
  | 'astar-test';

interface DragHandle {
  readonly kind: 'poly' | 'agent' | 'spot' | 'screen';
  readonly groupIdx: number;
  readonly ptIdx: number;
  readonly field?: 'seatUV' | 'standUV' | 'visitUV' | 'espressoUV' | 'windowCurtainUV' | 'thresholdUV' | 'outsideUV';
  readonly label: string;
  readonly uv: UVPoint;
  readonly color: string;
}

interface PublishedTenantResult {
  readonly tenantId: string;
  readonly brandName: string;
  readonly agentCount: number;
  readonly sharePath: string;
  readonly updatedAtIso: string;
  readonly issuedCredentials: {
    readonly apiKey: string;
    readonly readToken: string;
  } | null;
}

const STUDIO_PREVIEW_STORAGE_KEY = 'spatial_ai_hq_studio_pack_v1';
const EXTRA_AGENT_PRESETS: readonly {
  readonly name: string;
  readonly nickname: string;
  readonly roleBadge: string;
  readonly roleKo: string;
  readonly roleEn: string;
  readonly spriteKey: 'anchor' | 'mirror' | 'forge';
}[] = [
  { name: 'Kai Chen', nickname: 'Flux', roleBadge: 'OPS', roleKo: '자율 운영 에이전트', roleEn: 'Autonomous Ops Agent', spriteKey: 'anchor' },
  { name: 'Sora Kim', nickname: 'Lumen', roleBadge: 'DATA', roleKo: '데이터·매출 분석 에이전트', roleEn: 'Data & FinOps Agent', spriteKey: 'mirror' },
  { name: 'Liam Park', nickname: 'Shield', roleBadge: 'QA', roleKo: '릴리스·품질 검증 에이전트', roleEn: 'Release QA Agent', spriteKey: 'forge' },
  { name: 'Maya Lin', nickname: 'Echo', roleBadge: 'PM', roleKo: '제품 로드맵 에이전트', roleEn: 'Product Ops Agent', spriteKey: 'mirror' },
  { name: 'Noah Cho', nickname: 'Vega', roleBadge: 'SEC', roleKo: '보안·컴플라이언스 에이전트', roleEn: 'Security Audit Agent', spriteKey: 'forge' },
  { name: 'Aria Jung', nickname: 'Atlas', roleBadge: 'IR', roleKo: '전략·IR 리포팅 에이전트', roleEn: 'Strategy & IR Agent', spriteKey: 'anchor' },
];

export const OfficeStudioEditorPage: React.FC = () => {
  const [pack, setPack] = useState<OfficePackManifest>(() => createDefaultInvtryOfficePack());
  const [activeRoomIdx, setActiveRoomIdx] = useState<number>(0);
  const [layer, setLayer] = useState<EditorLayerKey>('walkable');
  const [previewTheme, setPreviewTheme] = useState<'noir' | 'day'>('noir');
  const [previewCurtain, setPreviewCurtain] = useState<boolean>(false);
  const [previewDoorOpen, setPreviewDoorOpen] = useState<boolean>(false);
  const [previewOled, setPreviewOled] = useState<boolean>(true);
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [astarPoints, setAstarPoints] = useState<UVPoint[]>([]);
  const [astarRoute, setAstarRoute] = useState<UVPoint[]>([]);
  const [copiedSnippet, setCopiedSnippet] = useState<'webhook' | 'mcp' | 'share' | 'apiKey' | 'readToken' | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [issueTenantCredentials, setIssueTenantCredentials] = useState<boolean>(false);
  const [publishing, setPublishing] = useState<boolean>(false);
  const [publishResult, setPublishResult] = useState<PublishedTenantResult | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uvBadgeRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragHandle | null>(null);
  const imgsRef = useRef<Record<string, HTMLImageElement>>({});
  const camRef = useRef({
    zoom: STUDIO_DEFAULT_ZOOM,
    targetZoom: STUDIO_DEFAULT_ZOOM,
    focusU: 0.5,
    focusV: 0.5,
    targetU: 0.5,
    targetV: 0.5,
  });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ active: boolean; midX: number; midY: number; dist: number }>({
    active: false,
    midX: 0,
    midY: 0,
    dist: 0,
  });
  const panRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const movedRef = useRef<boolean>(false);
  const wasPinchingRef = useRef<boolean>(false);

  const room = pack.rooms[activeRoomIdx] ?? pack.rooms[0];
  const validation = useMemo(() => validateOfficePackManifest(pack), [pack]);

  const stageBounds = useMemo<StageContentBounds>(
    () => ({
      stageW: room.width,
      stageH: room.height,
      contentWFrac: 0.78,
      contentHFrac: 0.94,
      defaultFocusU: 0.5,
      defaultFocusV: 0.5,
      padX: 0.94,
      padY: 0.92,
    }),
    [room.width, room.height]
  );

  useEffect(() => {
    document.title = `${pack.tenant.brandName} · Office Pack Studio`;
  }, [pack.tenant.brandName]);

  // Preload active room layers (including optional Boardroom OLED wall)
  useEffect(() => {
    const urls = [
      room.layers.bgNoir,
      room.layers.bgDay,
      room.layers.curtainNoir,
      room.layers.curtainDay,
      room.layers.doorOpenNoir,
      room.layers.doorOpenDay,
      room.layers.oledActiveNoir,
      room.layers.oledActiveDay,
    ].filter((u): u is string => Boolean(u));
    for (const u of urls) {
      if (!imgsRef.current[u]) {
        const im = new Image();
        im.crossOrigin = 'anonymous';
        im.src = u;
        imgsRef.current[u] = im;
      }
    }
  }, [room.layers]);

  // Build custom walkmask grid directly from the live edited polygons for instant A* test!
  const customNavGrid = useMemo(() => {
    const cells = new Uint8Array(NAV_GRID_COLS * NAV_GRID_ROWS);
    for (let r = 0; r < NAV_GRID_ROWS; r += 1) {
      const v = (r + 0.5) / NAV_GRID_ROWS;
      for (let c = 0; c < NAV_GRID_COLS; c += 1) {
        const u = (c + 0.5) / NAV_GRID_COLS;
        const inFloor = room.walkablePolys.some((poly) => pointInPolygon(u, v, poly));
        const inObs = room.obstaclePolys.some((obs) => pointInPolygon(u, v, obs));
        cells[r * NAV_GRID_COLS + c] = inFloor && !inObs ? 1 : 0;
      }
    }
    return { cols: NAV_GRID_COLS, rows: NAV_GRID_ROWS, cells };
  }, [room.walkablePolys, room.obstaclePolys]);

  // Collect draggable handles for active layer
  const activeHandles = useMemo<DragHandle[]>(() => {
    const out: DragHandle[] = [];
    if (layer === 'walkable') {
      room.walkablePolys.forEach((poly, gIdx) => {
        poly.forEach((pt, pIdx) => {
          out.push({
            kind: 'poly',
            groupIdx: gIdx,
            ptIdx: pIdx,
            label: gIdx === 0 ? `바닥 ${pIdx + 1}` : `문통로 ${pIdx + 1}`,
            uv: pt,
            color: gIdx === 0 ? '#4ADE80' : '#38BDF8',
          });
        });
      });
    } else if (layer === 'obstacles') {
      room.obstaclePolys.forEach((poly, gIdx) => {
        poly.forEach((pt, pIdx) => {
          out.push({
            kind: 'poly',
            groupIdx: gIdx,
            ptIdx: pIdx,
            label: `장애물${gIdx + 1}-${pIdx + 1}`,
            uv: pt,
            color: '#F87171',
          });
        });
      });
    } else if (layer === 'window') {
      room.windowGlassPoly.forEach((pt, pIdx) => {
        out.push({
          kind: 'poly',
          groupIdx: 0,
          ptIdx: pIdx,
          label: `창문 ${pIdx + 1}`,
          uv: pt,
          color: '#FBBF24',
        });
      });
    } else if (layer === 'agents') {
      pack.agents.forEach((ag, aIdx) => {
        const agentRoom = ag.roomId || 'exec-suite';
        if (agentRoom !== room.id) return;
        out.push({
          kind: 'agent',
          groupIdx: aIdx,
          ptIdx: 0,
          field: 'seatUV',
          label: `${ag.nickname} 좌석`,
          uv: ag.seatUV,
          color: '#D6B889',
        });
        out.push({
          kind: 'agent',
          groupIdx: aIdx,
          ptIdx: 1,
          field: 'standUV',
          label: `${ag.nickname} 기립`,
          uv: ag.standUV,
          color: '#4ADE80',
        });
      });
    } else if (layer === 'spots') {
      out.push(
        {
          kind: 'spot',
          groupIdx: 0,
          ptIdx: 0,
          field: 'espressoUV',
          label: '에스프레소 바',
          uv: room.activitySpots.espressoUV,
          color: '#F59E0B',
        },
        {
          kind: 'spot',
          groupIdx: 0,
          ptIdx: 1,
          field: 'windowCurtainUV',
          label: '커튼 조작 위치',
          uv: room.activitySpots.windowCurtainUV,
          color: '#38BDF8',
        },
        {
          kind: 'spot',
          groupIdx: 0,
          ptIdx: 2,
          field: 'thresholdUV',
          label: '자동문 문지방',
          uv: room.portal.thresholdUV,
          color: '#4ADE80',
        },
        {
          kind: 'spot',
          groupIdx: 0,
          ptIdx: 3,
          field: 'outsideUV',
          label: '외부 복도 랜딩',
          uv: room.portal.outsideUV,
          color: '#A78BFA',
        }
      );
    } else if (layer === 'screens') {
      room.screenQuads.forEach((sq, sIdx) => {
        sq.quad.forEach((pt, pIdx) => {
          out.push({
            kind: 'screen',
            groupIdx: sIdx,
            ptIdx: pIdx,
            label: `${sq.deskId.toUpperCase()} ${sq.kind === 'external-monitor' ? '듀얼' : '노트북'} #${pIdx + 1}`,
            uv: pt,
            color: '#60A5FA',
          });
        });
      });
    }
    return out;
  }, [layer, room, pack.agents]);

  const computeStageRect = useCallback(
    (vpW: number, vpH: number) => {
      const cam = camRef.current;
      return computeStageRectMath(
        vpW,
        vpH,
        { zoom: cam.zoom, focusU: cam.focusU, focusV: cam.focusV },
        stageBounds
      );
    },
    [stageBounds]
  );

  const syncZoomPct = useCallback((nextZoom: number) => {
    const pct = Math.round(nextZoom * 100);
    setZoomPct((prev) => (prev === pct ? prev : pct));
  }, []);

  const zoomStudioBy = useCallback(
    (factor: number) => {
      const canvas = canvasRef.current;
      const vpW = canvas?.clientWidth || 960;
      const vpH = canvas?.clientHeight || 540;
      const cam = camRef.current;
      const next = computeAnchoredZoom(
        vpW,
        vpH,
        { zoom: cam.targetZoom, focusU: cam.targetU, focusV: cam.targetV },
        cam.targetZoom * factor,
        vpW * 0.5,
        vpH * 0.5,
        stageBounds,
        STUDIO_MIN_ZOOM,
        STUDIO_MAX_ZOOM
      );
      cam.targetZoom = next.zoom;
      cam.targetU = next.focusU;
      cam.targetV = next.focusV;
      syncZoomPct(next.zoom);
    },
    [stageBounds, syncZoomPct]
  );

  const resetStudioCamera = useCallback(() => {
    const cam = camRef.current;
    cam.targetZoom = STUDIO_DEFAULT_ZOOM;
    cam.targetU = stageBounds.defaultFocusU;
    cam.targetV = stageBounds.defaultFocusV;
    syncZoomPct(STUDIO_DEFAULT_ZOOM);
  }, [stageBounds.defaultFocusU, stageBounds.defaultFocusV, syncZoomPct]);

  // Reset camera cleanly when switching rooms
  useEffect(() => {
    resetStudioCamera();
  }, [activeRoomIdx, resetStudioCamera]);

  // Native non-passive wheel zoom, Safari gesture pinch guard & ResizeObserver pan re-clamp
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = canvas.getBoundingClientRect();
      const vpW = box.width || canvas.clientWidth || 960;
      const vpH = box.height || canvas.clientHeight || 540;
      const cx = e.clientX - box.left;
      const cy = e.clientY - box.top;
      const factor = e.ctrlKey
        ? Math.max(0.75, Math.min(1.35, Math.exp(-e.deltaY * 0.01)))
        : e.deltaY < 0
          ? 1.14
          : 1 / 1.14;
      const cam = camRef.current;
      const next = computeAnchoredZoom(
        vpW,
        vpH,
        { zoom: cam.targetZoom, focusU: cam.targetU, focusV: cam.targetV },
        cam.targetZoom * factor,
        cx,
        cy,
        stageBounds,
        STUDIO_MIN_ZOOM,
        STUDIO_MAX_ZOOM
      );
      cam.targetZoom = next.zoom;
      cam.targetU = next.focusU;
      cam.targetV = next.focusV;
      syncZoomPct(next.zoom);
    };

    const onGestureGuard = (e: Event) => {
      e.preventDefault();
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('gesturestart', onGestureGuard, { passive: false });
    canvas.addEventListener('gesturechange', onGestureGuard, { passive: false });

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            const vpW = canvas.clientWidth;
            const vpH = canvas.clientHeight;
            if (vpW <= 0 || vpH <= 0) return;
            const cam = camRef.current;
            const cTarget = clampCameraFocus(cam.targetU, cam.targetV, vpW, vpH, cam.targetZoom, stageBounds);
            const cCur = clampCameraFocus(cam.focusU, cam.focusV, vpW, vpH, cam.zoom, stageBounds);
            cam.targetU = cTarget.focusU;
            cam.targetV = cTarget.focusV;
            cam.focusU = cCur.focusU;
            cam.focusV = cCur.focusV;
          })
        : null;
    ro?.observe(canvas);

    return () => {
      ro?.disconnect();
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('gesturestart', onGestureGuard);
      canvas.removeEventListener('gesturechange', onGestureGuard);
    };
  }, [stageBounds, syncZoomPct]);

  // Canvas render loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let lastAttrZoom = '';
    let lastAttrOx = '';
    let lastAttrOy = '';
    let lastAttrW = '';
    let lastAttrH = '';

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const canvas = canvasRef.current;
      if (canvas) {
        const cam = camRef.current;
        const cl = Math.min(1, dt * 11);
        cam.zoom += (cam.targetZoom - cam.zoom) * cl;
        cam.focusU += (cam.targetU - cam.focusU) * cl;
        cam.focusV += (cam.targetV - cam.focusV) * cl;

        const ctx = canvas.getContext('2d')!;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const vpW = canvas.clientWidth;
        const vpH = canvas.clientHeight;
        if (vpW > 0 && vpH > 0) {
          if (canvas.width !== Math.round(vpW * dpr) || canvas.height !== Math.round(vpH * dpr)) {
            canvas.width = Math.round(vpW * dpr);
            canvas.height = Math.round(vpH * dpr);
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = previewTheme === 'noir' ? room.backdropHex.noir : room.backdropHex.day;
          ctx.fillRect(0, 0, vpW, vpH);

          const rect = computeStageRect(vpW, vpH);
          const zStr = cam.zoom.toFixed(3);
          const oxStr = String(Math.round(rect.ox));
          const oyStr = String(Math.round(rect.oy));
          const wStr = String(Math.round(rect.drawW));
          const hStr = String(Math.round(rect.drawH));
          if (zStr !== lastAttrZoom) {
            lastAttrZoom = zStr;
            canvas.dataset.zoom = zStr;
          }
          if (oxStr !== lastAttrOx) {
            lastAttrOx = oxStr;
            canvas.dataset.stageOx = oxStr;
          }
          if (oyStr !== lastAttrOy) {
            lastAttrOy = oyStr;
            canvas.dataset.stageOy = oyStr;
          }
          if (wStr !== lastAttrW) {
            lastAttrW = wStr;
            canvas.dataset.stageW = wStr;
          }
          if (hStr !== lastAttrH) {
            lastAttrH = hStr;
            canvas.dataset.stageH = hStr;
          }

          const bgUrl = previewTheme === 'noir' ? room.layers.bgNoir : room.layers.bgDay;
          const bg = imgsRef.current[bgUrl];
          if (bg && bg.complete && bg.naturalWidth > 0) {
            ctx.drawImage(bg, rect.ox, rect.oy, rect.drawW, rect.drawH);
          }

          if (previewOled && room.oledPatchUV) {
            const oledUrl = previewTheme === 'noir' ? room.layers.oledActiveNoir : room.layers.oledActiveDay;
            const oledImg = oledUrl ? imgsRef.current[oledUrl] : undefined;
            if (oledImg && oledImg.complete && oledImg.naturalWidth > 0) {
              const o = room.oledPatchUV;
              ctx.drawImage(
                oledImg,
                rect.ox + o.u1 * rect.drawW,
                rect.oy + o.v1 * rect.drawH,
                (o.u2 - o.u1) * rect.drawW,
                (o.v2 - o.v1) * rect.drawH
              );
            }
          }

          if (previewCurtain) {
            const cur = imgsRef.current[previewTheme === 'noir' ? room.layers.curtainNoir : room.layers.curtainDay];
            if (cur && cur.complete && cur.naturalWidth > 0) {
              const c = room.curtainPatchUV;
              ctx.drawImage(
                cur,
                rect.ox + c.u1 * rect.drawW,
                rect.oy + c.v1 * rect.drawH,
                (c.u2 - c.u1) * rect.drawW,
                (c.v2 - c.v1) * rect.drawH
              );
            }
          }

          if (previewDoorOpen) {
            const dr = imgsRef.current[previewTheme === 'noir' ? room.layers.doorOpenNoir : room.layers.doorOpenDay];
            if (dr && dr.complete && dr.naturalWidth > 0) {
              const d = room.portal.doorPatchUV;
              ctx.drawImage(
                dr,
                rect.ox + d.u1 * rect.drawW,
                rect.oy + d.v1 * rect.drawH,
                (d.u2 - d.u1) * rect.drawW,
                (d.v2 - d.v1) * rect.drawH
              );
            }
          }

          const drawPoly = (pts: readonly UVPoint[], fill: string, stroke: string, lineWidth = 1.6) => {
            if (pts.length < 3) return;
            ctx.save();
            ctx.fillStyle = fill;
            ctx.strokeStyle = stroke;
            ctx.lineWidth = lineWidth;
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
            ctx.restore();
          };

          // Always render faint context geometry; emphasize active layer!
          room.walkablePolys.forEach((poly, i) => {
            const active = layer === 'walkable' || layer === 'astar-test';
            drawPoly(
              poly,
              i === 0
                ? active
                  ? 'rgba(74, 222, 128, 0.16)'
                  : 'rgba(74, 222, 128, 0.05)'
                : active
                  ? 'rgba(56, 189, 248, 0.22)'
                  : 'rgba(56, 189, 248, 0.07)',
              i === 0 ? (active ? '#4ADE80' : 'rgba(74,222,128,0.3)') : active ? '#38BDF8' : 'rgba(56,189,248,0.35)',
              active ? 2 : 1
            );
          });

          room.obstaclePolys.forEach((obs) => {
            const active = layer === 'obstacles' || layer === 'astar-test';
            drawPoly(
              obs,
              active ? 'rgba(248, 113, 113, 0.28)' : 'rgba(248, 113, 113, 0.09)',
              active ? '#F87171' : 'rgba(248, 113, 113, 0.35)',
              active ? 2 : 1
            );
          });

          drawPoly(
            room.windowGlassPoly,
            layer === 'window' ? 'rgba(251, 191, 36, 0.22)' : 'rgba(251, 191, 36, 0.05)',
            layer === 'window' ? '#FBBF24' : 'rgba(251, 191, 36, 0.3)',
            layer === 'window' ? 2 : 1
          );

          room.screenQuads.forEach((sq) => {
            drawPoly(
              sq.quad,
              layer === 'screens' ? 'rgba(96, 165, 250, 0.34)' : 'rgba(96, 165, 250, 0.12)',
              layer === 'screens' ? '#60A5FA' : 'rgba(96, 165, 250, 0.45)',
              layer === 'screens' ? 2 : 1
            );
          });

          // A* Live Test Route
          if (astarRoute.length >= 2) {
            ctx.save();
            ctx.strokeStyle = '#FACC15';
            ctx.lineWidth = 3;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            astarRoute.forEach((p, idx) => {
              const sx = rect.ox + p.u * rect.drawW;
              const sy = rect.oy + p.v * rect.drawH;
              if (idx === 0) ctx.moveTo(sx, sy);
              else ctx.lineTo(sx, sy);
            });
            ctx.stroke();
            ctx.setLineDash([]);
            for (const pt of astarPoints) {
              ctx.fillStyle = '#FACC15';
              ctx.beginPath();
              ctx.arc(rect.ox + pt.u * rect.drawW, rect.oy + pt.v * rect.drawH, 5.5, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }

          // Pass 1: Draw all draggable vertex & pin circles first, and reserve their hitboxes so labels never collide with dots
          const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
          const handleCoords = activeHandles.map((h) => ({
            h,
            sx: rect.ox + h.uv.u * rect.drawW,
            sy: rect.oy + h.uv.v * rect.drawH,
          }));
          for (const { h, sx, sy } of handleCoords) {
            ctx.save();
            ctx.fillStyle = h.color;
            ctx.strokeStyle = '#0E0F12';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(sx, sy, 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
            placedBoxes.push({ x: sx, y: sy, w: 18, h: 18 });
          }

          // Pass 2: Draw anti-overlap label pills clamped cleanly inside canvas bounds
          for (const { h, sx, sy } of handleCoords) {
            if (sx < -24 || sx > vpW + 24 || sy < -24 || sy > vpH + 24) continue;
            ctx.save();
            ctx.font = '600 10px Inter, sans-serif';
            const tw = ctx.measureText(h.label).width + 10;
            const th = 15;
            const clampX = (x: number) => Math.max(tw * 0.5 + 4, Math.min(Math.max(tw * 0.5 + 4, vpW - tw * 0.5 - 4), x));
            const clampY = (y: number) => Math.max(th * 0.5 + 4, Math.min(Math.max(th * 0.5 + 4, vpH - th * 0.5 - 4), y));
            const candidates: Array<{ lx: number; ly: number }> = [
              { lx: clampX(sx), ly: clampY(sy - 18) },
              { lx: clampX(sx), ly: clampY(sy + 19) },
              { lx: clampX(sx + tw * 0.5 + 13), ly: clampY(sy) },
              { lx: clampX(sx - tw * 0.5 - 13), ly: clampY(sy) },
              { lx: clampX(sx + tw * 0.5 + 12), ly: clampY(sy - 16) },
              { lx: clampX(sx - tw * 0.5 - 12), ly: clampY(sy - 16) },
              { lx: clampX(sx + tw * 0.5 + 12), ly: clampY(sy + 16) },
              { lx: clampX(sx - tw * 0.5 - 12), ly: clampY(sy + 16) },
              { lx: clampX(sx), ly: clampY(sy - 36) },
              { lx: clampX(sx), ly: clampY(sy + 37) },
            ];
            let chosen = candidates[0];
            for (const cand of candidates) {
              const collides = placedBoxes.some(
                (prev) =>
                  Math.abs(cand.lx - prev.x) < (tw + prev.w) * 0.5 + 3 &&
                  Math.abs(cand.ly - prev.y) < (th + prev.h) * 0.5 + 3
              );
              if (!collides) {
                chosen = cand;
                break;
              }
            }
            placedBoxes.push({ x: chosen.lx, y: chosen.ly, w: tw, h: th });

            if (Math.hypot(chosen.lx - sx, chosen.ly - sy) > 21) {
              ctx.strokeStyle = 'rgba(244, 244, 245, 0.5)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(sx, sy);
              ctx.lineTo(chosen.lx, chosen.ly);
              ctx.stroke();
            }

            ctx.fillStyle = 'rgba(14, 15, 18, 0.92)';
            ctx.beginPath();
            ctx.roundRect(chosen.lx - tw * 0.5, chosen.ly - th * 0.5, tw, th, 6);
            ctx.fill();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = '#F4F4F5';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(h.label, chosen.lx, chosen.ly);
            ctx.restore();
          }
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [activeHandles, astarPoints, astarRoute, computeStageRect, layer, previewCurtain, previewDoorOpen, previewOled, previewTheme, room]);

  const clientToUV = (e: React.PointerEvent<HTMLCanvasElement>): UVPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const box = canvas.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    const rect = computeStageRect(box.width, box.height);
    if (rect.drawW <= 1e-3 || rect.drawH <= 1e-3) return null;
    const u = Math.max(0.01, Math.min(0.99, (e.clientX - box.left - rect.ox) / rect.drawW));
    const v = Math.max(0.01, Math.min(0.99, (e.clientY - box.top - rect.oy) / rect.drawH));
    return { u: Math.round(u * 1000) / 1000, v: Math.round(v * 1000) / 1000 };
  };

  const applyHandleMove = (handle: DragHandle, uv: UVPoint) => {
    setPack((prev) => {
      const idx = Math.min(activeRoomIdx, prev.rooms.length - 1);
      const nextRoom = { ...prev.rooms[idx] };
      const replaceActiveRoom = (updated: typeof nextRoom) =>
        prev.rooms.map((rm, rIdx) => (rIdx === idx ? updated : rm));

      if (handle.kind === 'poly') {
        if (layer === 'walkable') {
          nextRoom.walkablePolys = nextRoom.walkablePolys.map((poly, gi) =>
            gi === handle.groupIdx ? poly.map((p, pi) => (pi === handle.ptIdx ? uv : p)) : poly
          );
        } else if (layer === 'obstacles') {
          nextRoom.obstaclePolys = nextRoom.obstaclePolys.map((poly, gi) =>
            gi === handle.groupIdx ? poly.map((p, pi) => (pi === handle.ptIdx ? uv : p)) : poly
          );
        } else if (layer === 'window') {
          nextRoom.windowGlassPoly = nextRoom.windowGlassPoly.map((p, pi) => (pi === handle.ptIdx ? uv : p));
        }
        return { ...prev, updatedAtIso: new Date().toISOString(), rooms: replaceActiveRoom(nextRoom) };
      }
      if (handle.kind === 'agent' && (handle.field === 'seatUV' || handle.field === 'standUV')) {
        const field = handle.field;
        return {
          ...prev,
          updatedAtIso: new Date().toISOString(),
          agents: prev.agents.map((ag, aIdx) => (aIdx === handle.groupIdx ? { ...ag, [field]: uv } : ag)),
        };
      }
      if (handle.kind === 'spot') {
        if (handle.field === 'espressoUV' || handle.field === 'windowCurtainUV') {
          nextRoom.activitySpots = { ...nextRoom.activitySpots, [handle.field]: uv };
        } else if (handle.field === 'thresholdUV' || handle.field === 'outsideUV') {
          nextRoom.portal = { ...nextRoom.portal, [handle.field]: uv };
        }
        return { ...prev, updatedAtIso: new Date().toISOString(), rooms: replaceActiveRoom(nextRoom) };
      }
      if (handle.kind === 'screen') {
        nextRoom.screenQuads = nextRoom.screenQuads.map((sq, si) => {
          if (si !== handle.groupIdx) return sq;
          const nextQuad = sq.quad.map((p, pi) => (pi === handle.ptIdx ? uv : p)) as [UVPoint, UVPoint, UVPoint, UVPoint];
          return { ...sq, quad: nextQuad };
        });
        return { ...prev, updatedAtIso: new Date().toISOString(), rooms: replaceActiveRoom(nextRoom) };
      }
      return prev;
    });
  };

  const seedStudioPinch = (box: DOMRect) => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return;
    const p1 = pts[0];
    const p2 = pts[1];
    pinchRef.current = {
      active: true,
      midX: (p1.x + p2.x) * 0.5 - box.left,
      midY: (p1.y + p2.y) * 0.5 - box.top,
      dist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic PointerEvents in automated tests may not hold native browser capture
    }

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const box = canvas.getBoundingClientRect();

    if (pointersRef.current.size >= 2) {
      // 2-finger pinch cancels active handle drag or single-pointer pan
      dragRef.current = null;
      panRef.current = null;
      movedRef.current = true;
      wasPinchingRef.current = true;
      seedStudioPinch(box);
      return;
    }

    movedRef.current = false;
    wasPinchingRef.current = false;

    if (layer !== 'astar-test' && box.width > 0 && box.height > 0) {
      const rect = computeStageRect(box.width, box.height);
      const cx = e.clientX - box.left;
      const cy = e.clientY - box.top;
      const hitRadius = e.pointerType === 'touch' ? 24 : 14;
      let bestHandle: DragHandle | null = null;
      let bestDist = hitRadius;
      for (const h of activeHandles) {
        const sx = rect.ox + h.uv.u * rect.drawW;
        const sy = rect.oy + h.uv.v * rect.drawH;
        const d = Math.hypot(cx - sx, cy - sy);
        if (d <= bestDist) {
          bestDist = d;
          bestHandle = h;
        }
      }
      if (bestHandle) {
        dragRef.current = bestHandle;
        panRef.current = null;
        return;
      }
    }

    // Empty canvas area -> 1-finger / mouse drag pan (and in astar-test, clean tap commits waypoint on pointerup)
    panRef.current = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const uv = clientToUV(e);
    if (uv && uvBadgeRef.current) {
      uvBadgeRef.current.textContent = `UV ${uv.u.toFixed(3)}, ${uv.v.toFixed(3)}`;
    }

    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const box = canvas.getBoundingClientRect();
    const vpW = box.width || canvas.clientWidth;
    const vpH = box.height || canvas.clientHeight;
    if (vpW <= 0 || vpH <= 0) return;

    if (pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const p1 = pts[0];
      const p2 = pts[1];
      const currMidX = (p1.x + p2.x) * 0.5 - box.left;
      const currMidY = (p1.y + p2.y) * 0.5 - box.top;
      const currDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (!pinchRef.current.active || pinchRef.current.dist < 1e-3) {
        pinchRef.current = { active: true, midX: currMidX, midY: currMidY, dist: currDist };
        return;
      }
      const cam = camRef.current;
      const next = computePinchUpdate(
        vpW,
        vpH,
        { zoom: cam.zoom, focusU: cam.focusU, focusV: cam.focusV },
        pinchRef.current.midX,
        pinchRef.current.midY,
        pinchRef.current.dist,
        currMidX,
        currMidY,
        currDist,
        stageBounds,
        STUDIO_MIN_ZOOM,
        STUDIO_MAX_ZOOM
      );
      cam.zoom = next.zoom;
      cam.targetZoom = next.zoom;
      cam.focusU = next.focusU;
      cam.targetU = next.focusU;
      cam.focusV = next.focusV;
      cam.targetV = next.focusV;
      pinchRef.current = { active: true, midX: currMidX, midY: currMidY, dist: currDist };
      syncZoomPct(next.zoom);
      return;
    }

    if (dragRef.current && uv) {
      movedRef.current = true;
      applyHandleMove(dragRef.current, uv);
      return;
    }

    if (panRef.current && panRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - panRef.current.lastX;
      const dy = e.clientY - panRef.current.lastY;
      if (Math.hypot(dx, dy) > 5) {
        movedRef.current = true;
      }
      panRef.current.lastX = e.clientX;
      panRef.current.lastY = e.clientY;
      const rect = computeStageRect(vpW, vpH);
      if (rect.drawW <= 1e-3 || rect.drawH <= 1e-3) return;
      const cam = camRef.current;
      const clamped = clampCameraFocus(
        cam.targetU - dx / rect.drawW,
        cam.targetV - dy / rect.drawH,
        vpW,
        vpH,
        cam.targetZoom,
        stageBounds
      );
      cam.targetU = clamped.focusU;
      cam.targetV = clamped.focusV;
      cam.focusU = clamped.focusU;
      cam.focusV = clamped.focusV;
    }
  };

  const handleStudioPointerEnd = (e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const hadPointer = pointersRef.current.has(e.pointerId);
    const wasCleanTap =
      !cancelled &&
      hadPointer &&
      pointersRef.current.size === 1 &&
      !movedRef.current &&
      !wasPinchingRef.current &&
      !dragRef.current;
    pointersRef.current.delete(e.pointerId);
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (pointersRef.current.size === 1) {
      const [[remId, remPt]] = Array.from(pointersRef.current.entries());
      pinchRef.current.active = false;
      dragRef.current = null;
      panRef.current = { pointerId: remId, lastX: remPt.x, lastY: remPt.y };
      wasPinchingRef.current = true;
      return;
    }

    if (pointersRef.current.size >= 2) {
      const box = canvasRef.current?.getBoundingClientRect();
      if (box) seedStudioPinch(box);
      return;
    }

    dragRef.current = null;
    panRef.current = null;
    pinchRef.current.active = false;

    if (wasCleanTap && layer === 'astar-test') {
      const uv = clientToUV(e);
      if (uv) {
        const nextPts = astarPoints.length >= 2 ? [uv] : [...astarPoints, uv];
        setAstarPoints(nextPts);
        if (nextPts.length === 2) {
          const grid = customNavGrid.cells.some((c) => c === 1) ? customNavGrid : buildSuiteWalkmaskGrid();
          setAstarRoute(findWalkmaskPath(grid, nextPts[0], nextPts[1]));
        } else {
          setAstarRoute([]);
        }
      }
    }
    wasPinchingRef.current = false;
    movedRef.current = false;
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => handleStudioPointerEnd(e, false);
  const onPointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => handleStudioPointerEnd(e, true);

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pack.tenant.tenantId}-office-pack.json`;
    a.click();
    URL.revokeObjectURL(url);
    setSaveToast(`${pack.tenant.tenantId}-office-pack.json 내보내기 완료`);
    window.setTimeout(() => setSaveToast(null), 2600);
  };

  const handlePreviewInRunner = () => {
    try {
      window.localStorage.setItem(STUDIO_PREVIEW_STORAGE_KEY, JSON.stringify(pack));
      setSaveToast('임원실 런타임 프리뷰에 저장됨 → /dev-slice?pack=studio');
      window.open('/dev-slice/?pack=studio', '_blank', 'noopener');
    } catch {
      setSaveToast('로컬 프리뷰 저장 실패');
    }
  };

  const showToast = (msg: string, ms = 2600) => {
    setSaveToast(msg);
    window.setTimeout(() => setSaveToast(null), ms);
  };

  const handleAddAgent = () => {
    if (pack.agents.length >= 6) {
      showToast('AI 사원은 최대 6명까지 배치할 수 있습니다.');
      return;
    }
    setPack((prev) => {
      if (prev.agents.length >= 6) return prev;
      const existingIds = new Set(prev.agents.map((a) => a.id));
      let suffix = prev.agents.length + 1;
      while (existingIds.has(`exec-agent-${suffix}`)) suffix += 1;

      const extraCount = prev.agents.filter((a) => a.deskId === 'none').length;
      const preset = EXTRA_AGENT_PRESETS[extraCount % EXTRA_AGENT_PRESETS.length];
      const extraSeat = BOARDROOM_EXTRA_SEATS[extraCount % BOARDROOM_EXTRA_SEATS.length];
      const nextAgent: OfficePackAgentSpec = {
        id: `exec-agent-${suffix}`,
        deskId: 'none',
        roomId: 'boardroom-suite',
        spriteKey: preset.spriteKey,
        spriteBasePath: '/assets/dev-hq/exec-slice/sprites-v2',
        name: preset.name,
        nickname: preset.nickname,
        roleBadge: preset.roleBadge,
        slotType: 'boardroom-seat',
        roleKo: preset.roleKo,
        roleEn: preset.roleEn,
        laptopModelKo: '스페이스 블랙 14" 프로',
        hasDualMonitor: false,
        portraitSrc: `/assets/dev-hq/portraits/clay/${preset.spriteKey}.webp?v=7`,
        seatUV: extraSeat.seatUV,
        standUV: extraSeat.standUV,
        visitUV: extraSeat.standUV,
        heightRatio: 0.134,
        defaultStatusKo: `${preset.roleKo} · 대회의실 워룸 상시 대기 중`,
      };
      return {
        ...prev,
        updatedAtIso: new Date().toISOString(),
        agents: [...prev.agents, nextAgent],
      };
    });
    showToast('신규 AI 사원 1명 추가됨 (대회의실 좌석 배정)');
  };

  const handleUpdateAgent = (
    idx: number,
    patch: Partial<Pick<OfficePackAgentSpec, 'name' | 'nickname' | 'roleBadge' | 'slotType'>>
  ) => {
    setPack((prev) => ({
      ...prev,
      updatedAtIso: new Date().toISOString(),
      agents: prev.agents.map((ag, i) => {
        if (i !== idx) return ag;
        const nextSlot: OfficePackAgentSlotType = patch.slotType ?? ag.slotType ?? 'exec-desk';
        let nextRoomId = ag.roomId;
        let nextSeatUV = ag.seatUV;
        let nextStandUV = ag.standUV;
        if (patch.slotType && ag.deskId === 'none') {
          if (nextSlot === 'boardroom-seat') {
            nextRoomId = 'boardroom-suite';
            const seat = BOARDROOM_EXTRA_SEATS[Math.max(0, i - 3) % BOARDROOM_EXTRA_SEATS.length];
            nextSeatUV = seat.seatUV;
            nextStandUV = seat.standUV;
          } else if (nextSlot === 'lounge-roam') {
            nextRoomId = 'exec-suite';
            const spot = EXEC_HUDDLE_SPOTS[i % EXEC_HUDDLE_SPOTS.length];
            nextSeatUV = spot;
            nextStandUV = spot;
          }
        }
        return {
          ...ag,
          ...patch,
          slotType: nextSlot,
          roomId: nextRoomId,
          seatUV: nextSeatUV,
          standUV: nextStandUV,
        };
      }),
    }));
  };

  const handleDeleteAgent = (idx: number) => {
    if (pack.agents.length <= 1) {
      showToast('최소 1명의 AI 사원이 필요합니다.');
      return;
    }
    setPack((prev) => {
      if (prev.agents.length <= 1) return prev;
      return {
        ...prev,
        updatedAtIso: new Date().toISOString(),
        agents: prev.agents.filter((_, i) => i !== idx),
      };
    });
    showToast('AI 사원 1명 제거됨');
  };

  const handlePublishLiveTenant = async () => {
    const tenantId = pack.tenant.tenantId.trim();
    if (!tenantId) {
      showToast('테넌트 ID를 입력해 주세요.');
      return;
    }
    if (!validation.valid) {
      showToast(`팩 유효성 오류: ${validation.errors[0]}`);
      return;
    }
    setPublishing(true);
    try {
      const payloadPack: OfficePackManifest = {
        ...pack,
        packId: `${tenantId}-hq-v1`,
        updatedAtIso: new Date().toISOString(),
      };
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          pack: payloadPack,
          issueTenantCredentials,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        const msg =
          res.status === 401 || res.status === 403
            ? '운영자 인증 또는 API 키가 필요합니다.'
            : typeof data?.error === 'string'
              ? data.error
              : `라이브 발행 실패 (HTTP ${res.status})`;
        showToast(msg, 3400);
        return;
      }
      setPack(payloadPack);
      setPublishResult({
        tenantId: data.tenantId || tenantId,
        brandName: payloadPack.tenant.brandName,
        agentCount: payloadPack.agents.length,
        sharePath: data.sharePath || `/dev-slice/?tenant=${encodeURIComponent(tenantId)}`,
        updatedAtIso: data.updatedAtIso || payloadPack.updatedAtIso,
        issuedCredentials: data.issuedCredentials || null,
      });
      showToast(`${payloadPack.tenant.brandName} 라이브 DB 발행 완료 ✓`);
    } catch {
      showToast('서버 연결에 실패했습니다. 로컬 API 서버 상태를 확인해 주세요.', 3200);
    } finally {
      setPublishing(false);
    }
  };

  const originBase = typeof window !== 'undefined' ? window.location.origin : 'https://ainvtry.com';
  const activeKeyHeader = publishResult?.issuedCredentials?.apiKey
    ? ` \\\n  -H "x-office-api-key: ${publishResult.issuedCredentials.apiKey}"`
    : '';

  const webhookCurl = `curl -X POST ${originBase}/api/office-platform/v1/tenants/${pack.tenant.tenantId}/events${activeKeyHeader} \\
  -H "Content-Type: application/json" \\
  -d '{"agentId":"${pack.agents[0]?.id ?? 'exec-cto'}","action":"WORKING","sourceApp":"github","title":"PR #102 배포 검증 통과","requiresApproval":true}'`;

  const mcpJson = JSON.stringify(
    {
      mcpServers: {
        'spatial-ai-hq': {
          url: `${originBase}/api/office-platform/v1/tenants/${pack.tenant.tenantId}/mcp`,
          transport: 'http-jsonrpc-2.0',
          ...(publishResult?.issuedCredentials?.apiKey
            ? { headers: { 'x-office-api-key': publishResult.issuedCredentials.apiKey } }
            : {}),
        },
      },
    },
    null,
    2
  );

  const copyText = async (kind: 'webhook' | 'mcp' | 'share' | 'apiKey' | 'readToken', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSnippet(kind);
      window.setTimeout(() => setCopiedSnippet(null), 1800);
    } catch {
      // clipboard fallback
    }
  };

  const LAYERS: readonly { key: EditorLayerKey; label: string; color: string }[] = [
    { key: 'walkable', label: '보행 구역 (Walkmask)', color: '#4ADE80' },
    { key: 'obstacles', label: '책상 장애물 (Obstacles)', color: '#F87171' },
    { key: 'agents', label: '임원 좌석 · 기립 핀', color: '#D6B889' },
    { key: 'spots', label: '활동 · 자동문 포털 핀', color: '#38BDF8' },
    { key: 'screens', label: '노트북·듀얼모니터 Quad', color: '#60A5FA' },
    { key: 'window', label: '창문 날씨 클리핑', color: '#FBBF24' },
    { key: 'astar-test', label: 'A* 경로 실시간 테스트', color: '#FACC15' },
  ];

  return (
    <div className="office-studio-root">
      {/* Top Studio Bar */}
      <header data-testid="studio-top-header" className="office-studio-header">
        <div className="office-studio-brand-row">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span
              style={{
                width: 24,
                height: 24,
                borderRadius: 6,
                background: '#FFFFFF',
                color: '#0E0F12',
                fontWeight: 800,
                fontSize: 11,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              HQ
            </span>
            <strong className="office-studio-title">
              <span>Office Pack Studio</span>
              <span className="office-studio-subtitle"> — 납품용 5분 비주얼 핀 · 동선 에디터</span>
            </strong>
          </div>
          <span
            style={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: validation.valid ? 'rgba(74, 222, 128, 0.14)' : 'rgba(248, 113, 113, 0.18)',
              color: validation.valid ? '#4ADE80' : '#F87171',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {validation.valid
              ? `v1.0 · ${pack.rooms.length}R · ${pack.agents.length}A ✓`
              : `오류 ${validation.errors.length}건`}
          </span>
        </div>

        <div className="office-studio-actions-rail">
          <button
            type="button"
            className="office-studio-btn"
            onClick={() => setPreviewTheme((t) => (t === 'noir' ? 'day' : 'noir'))}
            style={{
              padding: '5px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'transparent',
              color: '#F4F4F5',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {previewTheme === 'noir' ? '주간 화이트 보기' : 'OLED 느와르 보기'}
          </button>
          <button
            type="button"
            className="office-studio-btn"
            onClick={() => setPreviewCurtain((v) => !v)}
            style={{
              padding: '5px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.16)',
              background: previewCurtain ? '#D6B889' : 'transparent',
              color: previewCurtain ? '#18181B' : '#F4F4F5',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            커튼 미리보기
          </button>
          <button
            type="button"
            className="office-studio-btn"
            onClick={() => setPreviewDoorOpen((v) => !v)}
            style={{
              padding: '5px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.16)',
              background: previewDoorOpen ? '#4ADE80' : 'transparent',
              color: previewDoorOpen ? '#0E0F12' : '#F4F4F5',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            자동문 열림 미리보기
          </button>
          {room.oledPatchUV && (
            <button
              type="button"
              className="office-studio-btn"
              onClick={() => setPreviewOled((v) => !v)}
              style={{
                padding: '5px 10px',
                borderRadius: 999,
                border: '1px solid rgba(96, 165, 250, 0.5)',
                background: previewOled ? '#60A5FA' : 'transparent',
                color: previewOled ? '#0E0F12' : '#F4F4F5',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              OLED 화면 미리보기
            </button>
          )}
          <button
            type="button"
            data-testid="studio-export-json"
            className="office-studio-btn"
            onClick={handleExportJson}
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#F4F4F5',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            JSON 내보내기
          </button>
          <button
            type="button"
            data-testid="studio-preview-runner"
            className="office-studio-btn"
            onClick={handlePreviewInRunner}
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              border: '1px solid rgba(214, 184, 137, 0.7)',
              background: 'rgba(214, 184, 137, 0.14)',
              color: '#F5DFB8',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            실구동 프리뷰 ↗
          </button>
          <button
            type="button"
            data-testid="studio-publish-live-btn"
            className="office-studio-btn"
            disabled={publishing}
            onClick={() => void handlePublishLiveTenant()}
            style={{
              padding: '5.5px 13px',
              borderRadius: 999,
              border: 'none',
              background: '#D6B889',
              color: '#0E0F12',
              fontSize: 11.5,
              fontWeight: 800,
              cursor: publishing ? 'wait' : 'pointer',
              opacity: publishing ? 0.65 : 1,
            }}
          >
            {publishing ? '발행 중…' : '라이브 테넌트 발행 ↗'}
          </button>
        </div>
      </header>

      {/* Responsive Workspace: Desktop 3-Pane (>= 1080px) -> Mobile/Foldable Stacked Canvas-First (< 1080px) */}
      <div className="office-studio-workspace">
        {/* Left Tool Rail (2nd below Canvas on Mobile/Foldable) */}
        <aside className="office-studio-rail">
          <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.6, marginBottom: 2 }}>
            멀티룸 선택 ({pack.rooms.length}개 공간)
          </div>
          <div className="office-studio-room-list">
            {pack.rooms.map((rm, idx) => {
              const selected = idx === activeRoomIdx;
              return (
                <button
                  key={rm.id}
                  type="button"
                  data-testid={`studio-room-${rm.id}`}
                  className="office-studio-btn"
                  onClick={() => {
                    setActiveRoomIdx(idx);
                    setAstarPoints([]);
                    setAstarRoute([]);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '7.5px 10px',
                    borderRadius: 10,
                    border: selected ? '1px solid #D6B889' : '1px solid rgba(255,255,255,0.1)',
                    background: selected ? 'rgba(214, 184, 137, 0.18)' : 'transparent',
                    color: selected ? '#F5DFB8' : '#E4E4E7',
                    fontSize: 11.5,
                    fontWeight: 700,
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <span>{rm.labelKo}</span>
                  <span style={{ fontSize: 10, opacity: 0.72, whiteSpace: 'nowrap', flexShrink: 0 }}>
                    {selected ? '편집 중' : ''}
                  </span>
                </button>
              );
            })}
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.6, marginBottom: 2 }}>캘리브레이션 레이어</div>
          <div className="office-studio-layer-list">
            {LAYERS.map((item) => (
              <button
                key={item.key}
                type="button"
                data-testid={`studio-layer-${item.key}`}
                className="office-studio-btn"
                onClick={() => {
                  setLayer(item.key);
                  if (item.key !== 'astar-test') {
                    setAstarPoints([]);
                    setAstarRoute([]);
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 10,
                  border: layer === item.key ? `1px solid ${item.color}` : '1px solid rgba(255,255,255,0.08)',
                  background: layer === item.key ? 'rgba(255,255,255,0.08)' : 'transparent',
                  color: '#F4F4F5',
                  fontSize: 12,
                  fontWeight: 600,
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <span style={{ width: 8, height: 8, borderRadius: 999, background: item.color, flexShrink: 0 }} />
                {item.label}
              </button>
            ))}
          </div>

          <div
            className="office-studio-rail-hint"
            style={{
              marginTop: 10,
              padding: 10,
              borderRadius: 10,
              background: 'rgba(255,255,255,0.04)',
              fontSize: 11,
              lineHeight: 1.5,
              opacity: 0.8,
            }}
          >
            {layer === 'astar-test'
              ? '바닥의 두 지점을 탭하면 보행 마스크 기반 A* 경로가 노란 점선으로 계산됩니다.'
              : '선택한 레이어의 원형 핀을 드래그해 좌표를 조정하고, 두 손가락으로 확대·축소할 수 있습니다.'}
          </div>
        </aside>

        {/* Center Visual Canvas (1st Full-Width Zoomable Stage on Mobile/Foldable) */}
        <main className="office-studio-stage">
          <canvas
            ref={canvasRef}
            data-testid="studio-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onLostPointerCapture={onPointerCancel}
            style={{
              width: '100%',
              height: '100%',
              display: 'block',
              touchAction: 'none',
              cursor: layer === 'astar-test' ? 'crosshair' : 'grab',
            }}
          />

          {/* Zero-Re-Render Floating UV Readout Badge */}
          <div ref={uvBadgeRef} data-testid="studio-uv-readout" className="office-studio-uv-badge">
            UV 0.500, 0.500
          </div>

          {/* Floating Bottom-Right Zoom Capsule */}
          <div
            data-testid="studio-zoom-controls"
            className="office-studio-zoom-controls"
            role="group"
            aria-label="화면 배율 조절"
          >
            <button
              type="button"
              data-testid="studio-zoom-out"
              aria-label="화면 축소"
              className="office-studio-zoom-btn"
              onClick={() => zoomStudioBy(1 / 1.25)}
            >
              −
            </button>
            <button
              type="button"
              data-testid="studio-zoom-reset"
              aria-label="기본 배율로 맞춤"
              className="office-studio-zoom-pct"
              onClick={resetStudioCamera}
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              data-testid="studio-zoom-in"
              aria-label="화면 확대"
              className="office-studio-zoom-btn"
              onClick={() => zoomStudioBy(1.25)}
            >
              +
            </button>
          </div>

          {saveToast && (
            <div
              style={{
                position: 'absolute',
                bottom: 62,
                left: '50%',
                transform: 'translateX(-50%)',
                padding: '7px 14px',
                borderRadius: 999,
                background: '#FFFFFF',
                color: '#0E0F12',
                fontSize: 12,
                fontWeight: 700,
                boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
                maxWidth: 'calc(100% - 24px)',
                textAlign: 'center',
                zIndex: 16,
              }}
            >
              {saveToast}
            </div>
          )}
        </main>

        {/* Right Client Delivery & External Integration Inspector (3rd Full-Width on Mobile/Foldable) */}
        <aside className="office-studio-inspector">
          <div className="office-studio-inspector-block">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.6 }}>고객사 테넌트 설정 (화이트라벨)</span>
              <button
                type="button"
                data-testid="studio-load-acme-pack"
                className="office-studio-btn"
                onClick={() => {
                  void loadOfficePackFromUrl('/office-packs/acme-ai-studio-pack.json')
                    .then((loaded) => {
                      setPack(loaded);
                      setSaveToast('고객사 샘플 팩(ACME AI) 불러오기 완료');
                      window.setTimeout(() => setSaveToast(null), 2200);
                    })
                    .catch(() => {});
                }}
                style={{
                  padding: '2px 8px',
                  borderRadius: 6,
                  border: '1px solid rgba(56, 189, 248, 0.45)',
                  background: 'rgba(56, 189, 248, 0.14)',
                  color: '#7DD3FC',
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                ACME AI 샘플 로드
              </button>
            </div>
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>고객사 브랜드명</label>
            <input
              type="text"
              data-testid="studio-brand-input"
              className="office-studio-input"
              value={pack.tenant.brandName}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: {
                    ...p.tenant,
                    brandName: e.target.value,
                    customWallLogoText: e.target.value !== 'iNVTRY' ? e.target.value : undefined,
                  },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>벽면 아이소메트릭 로고 텍스트 (무코드 투영)</label>
            <input
              type="text"
              data-testid="studio-wall-logo-input"
              className="office-studio-input"
              placeholder="비워두면 기본 iNVTRY 벽면 유지"
              value={pack.tenant.customWallLogoText ?? ''}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: {
                    ...p.tenant,
                    customWallLogoText: e.target.value.trim() ? e.target.value : undefined,
                  },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>테넌트 ID (API / MCP 네임스페이스)</label>
            <input
              type="text"
              data-testid="studio-tenant-input"
              className="office-studio-input"
              value={pack.tenant.tenantId}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: { ...p.tenant, tenantId: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '') },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>GitHub 저장소 (owner/repo)</label>
            <input
              type="text"
              data-testid="studio-repo-input"
              className="office-studio-input"
              placeholder="RaymandooMoon/Ainventory"
              value={pack.tenant.githubRepo ?? ''}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: {
                    ...p.tenant,
                    githubRepo: e.target.value.trim() ? e.target.value.trim() : undefined,
                  },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label style={{ display: 'block', fontSize: 11, opacity: 0.75, marginBottom: 3 }}>라이브 헬스체크 URL (HTTPS)</label>
            <input
              type="text"
              data-testid="studio-probe-url-input"
              className="office-studio-input"
              placeholder="https://ainvtry.com/"
              value={pack.tenant.probeUrl ?? ''}
              onChange={(e) =>
                setPack((p) => ({
                  ...p,
                  tenant: {
                    ...p.tenant,
                    probeUrl: e.target.value.trim() ? e.target.value.trim() : undefined,
                  },
                }))
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 12,
                marginBottom: 8,
              }}
            />
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(214, 184, 137, 0.08)',
                border: '1px solid rgba(214, 184, 137, 0.22)',
                fontSize: 11,
                color: '#F5DFB8',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                data-testid="studio-issue-keys-checkbox"
                checked={issueTenantCredentials}
                onChange={(e) => setIssueTenantCredentials(e.target.checked)}
                style={{ accentColor: '#D6B889', cursor: 'pointer', width: 18, height: 18, flexShrink: 0 }}
              />
              <span>발행 시 테넌트 전용 API 키 · 읽기 토큰 신규 발급</span>
            </label>
          </div>

          {/* 1-6 Dynamic AI Agent Roster Editor */}
          <div className="office-studio-inspector-block" style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 7 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.72, fontVariantNumeric: 'tabular-nums' }}>
                AI 사원 로스터 ({pack.agents.length}/6명)
              </span>
              <button
                type="button"
                data-testid="studio-add-agent-btn"
                className="office-studio-btn"
                disabled={pack.agents.length >= 6}
                onClick={handleAddAgent}
                style={{
                  padding: '3px 9px',
                  borderRadius: 999,
                  border: '1px solid rgba(74, 222, 128, 0.5)',
                  background: pack.agents.length >= 6 ? 'transparent' : 'rgba(74, 222, 128, 0.14)',
                  color: pack.agents.length >= 6 ? '#71717A' : '#86EFAC',
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: pack.agents.length >= 6 ? 'not-allowed' : 'pointer',
                }}
              >
                + AI 사원 추가
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {pack.agents.map((ag, idx) => {
                const isFixedDesk = ag.deskId === 'ceo' || ag.deskId === 'aro' || ag.deskId === 'cto';
                const currentSlot: OfficePackAgentSlotType = ag.slotType ?? (isFixedDesk ? 'exec-desk' : 'boardroom-seat');
                return (
                  <div
                    key={ag.id}
                    data-testid={`studio-agent-row-${ag.id}`}
                    style={{
                      padding: 8,
                      borderRadius: 9,
                      border: '1px solid rgba(255,255,255,0.09)',
                      background: 'rgba(255,255,255,0.03)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                      minWidth: 0,
                    }}
                  >
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 74px auto', gap: 5, alignItems: 'center' }}>
                      <input
                        type="text"
                        aria-label={`${ag.id} 닉네임`}
                        data-testid={`studio-agent-nickname-${idx}`}
                        className="office-studio-input"
                        value={ag.nickname}
                        onChange={(e) => handleUpdateAgent(idx, { nickname: e.target.value })}
                        placeholder="닉네임"
                        style={{
                          padding: '4px 7px',
                          borderRadius: 6,
                          border: '1px solid rgba(255,255,255,0.12)',
                          background: 'rgba(0,0,0,0.28)',
                          color: '#F4F4F5',
                          fontSize: 11.5,
                          fontWeight: 700,
                          minWidth: 0,
                          boxSizing: 'border-box',
                        }}
                      />
                      <input
                        type="text"
                        aria-label={`${ag.id} 역할 배지`}
                        data-testid={`studio-agent-badge-${idx}`}
                        className="office-studio-input"
                        maxLength={8}
                        value={ag.roleBadge ?? ag.deskId.toUpperCase()}
                        onChange={(e) => handleUpdateAgent(idx, { roleBadge: e.target.value.toUpperCase() })}
                        placeholder="배지"
                        style={{
                          padding: '4px 6px',
                          borderRadius: 6,
                          border: '1px solid rgba(214, 184, 137, 0.35)',
                          background: 'rgba(214, 184, 137, 0.1)',
                          color: '#F5DFB8',
                          fontSize: 10.5,
                          fontWeight: 800,
                          textAlign: 'center',
                          minWidth: 0,
                          boxSizing: 'border-box',
                        }}
                      />
                      <button
                        type="button"
                        data-testid={`studio-agent-delete-${idx}`}
                        className="office-studio-btn"
                        disabled={pack.agents.length <= 1}
                        onClick={() => handleDeleteAgent(idx)}
                        style={{
                          padding: '3.5px 8px',
                          borderRadius: 6,
                          border: '1px solid rgba(248, 113, 113, 0.35)',
                          background: 'transparent',
                          color: pack.agents.length <= 1 ? '#52525B' : '#FCA5A5',
                          fontSize: 10,
                          fontWeight: 700,
                          cursor: pack.agents.length <= 1 ? 'not-allowed' : 'pointer',
                        }}
                      >
                        삭제
                      </button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(112px, auto)', gap: 5 }}>
                      <input
                        type="text"
                        aria-label={`${ag.id} 이름`}
                        data-testid={`studio-agent-name-${idx}`}
                        className="office-studio-input"
                        value={ag.name}
                        onChange={(e) => handleUpdateAgent(idx, { name: e.target.value })}
                        placeholder="성명"
                        style={{
                          padding: '4px 7px',
                          borderRadius: 6,
                          border: '1px solid rgba(255,255,255,0.1)',
                          background: 'rgba(0,0,0,0.22)',
                          color: '#D4D4D8',
                          fontSize: 11,
                          minWidth: 0,
                          boxSizing: 'border-box',
                        }}
                      />
                      <select
                        aria-label={`${ag.id} 배치 슬롯`}
                        data-testid={`studio-agent-slot-${idx}`}
                        className="office-studio-select"
                        value={currentSlot}
                        onChange={(e) => handleUpdateAgent(idx, { slotType: e.target.value as OfficePackAgentSlotType })}
                        style={{
                          padding: '4px 5px',
                          borderRadius: 6,
                          border: '1px solid rgba(255,255,255,0.12)',
                          background: '#18181B',
                          color: '#E4E4E7',
                          fontSize: 10.5,
                          cursor: 'pointer',
                          minWidth: 0,
                        }}
                      >
                        {isFixedDesk && <option value="exec-desk">임원 책상</option>}
                        <option value="boardroom-seat">대회의실 좌석</option>
                        <option value="lounge-roam">라운지 순찰</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="office-studio-inspector-block" style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.7 }}>외부 프로젝트 Webhook 연동</span>
              <button
                type="button"
                className="office-studio-btn"
                onClick={() => void copyText('webhook', webhookCurl)}
                style={{
                  padding: '2px 9px',
                  borderRadius: 6,
                  border: '1px solid rgba(255,255,255,0.18)',
                  background: 'transparent',
                  color: '#D6B889',
                  fontSize: 10.5,
                  cursor: 'pointer',
                }}
              >
                {copiedSnippet === 'webhook' ? '복사됨 ✓' : '복사'}
              </button>
            </div>
            <pre className="office-studio-pre">{webhookCurl}</pre>
          </div>

          <div className="office-studio-inspector-block" style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.7 }}>네이티브 MCP 서버 연결 (Claude/Cursor)</span>
              <button
                type="button"
                className="office-studio-btn"
                onClick={() => void copyText('mcp', mcpJson)}
                style={{
                  padding: '2px 9px',
                  borderRadius: 6,
                  border: '1px solid rgba(255,255,255,0.18)',
                  background: 'transparent',
                  color: '#4ADE80',
                  fontSize: 10.5,
                  cursor: 'pointer',
                }}
              >
                {copiedSnippet === 'mcp' ? '복사됨 ✓' : '복사'}
              </button>
            </div>
            <pre className="office-studio-pre">{mcpJson}</pre>
          </div>
        </aside>
      </div>

      {/* 1-Click Live DB Publish Result Modal */}
      {publishResult && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="studio-publish-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(9, 10, 14, 0.74)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 14,
            zIndex: 50,
            boxSizing: 'border-box',
          }}
        >
          <div className="office-studio-modal-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14.5, fontWeight: 800, color: '#F4F4F5' }}>
                  라이브 테넌트 발행 완료 — {publishResult.brandName}
                </div>
                <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                  DB 영구 저장됨 · 테넌트 <code>{publishResult.tenantId}</code> · AI 사원 {publishResult.agentCount}명
                </div>
              </div>
              <button
                type="button"
                data-testid="studio-publish-modal-close"
                aria-label="닫기"
                className="office-studio-modal-close"
                onClick={() => setPublishResult(null)}
              >
                ✕
              </button>
            </div>

            <div
              style={{
                padding: 11,
                borderRadius: 10,
                background: 'rgba(74, 222, 128, 0.08)',
                border: '1px solid rgba(74, 222, 128, 0.3)',
                minWidth: 0,
              }}
            >
              <div style={{ fontSize: 10.5, fontWeight: 700, color: '#86EFAC', marginBottom: 4 }}>
                고객사 전용 공유 URL (클릭 즉시 사옥 부팅)
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
                <code
                  data-testid="studio-published-share-url"
                  style={{
                    flex: '1 1 200px',
                    minWidth: 0,
                    fontSize: 11.5,
                    color: '#F4F4F5',
                    background: 'rgba(0,0,0,0.35)',
                    padding: '5px 8px',
                    borderRadius: 6,
                    wordBreak: 'break-all',
                  }}
                >
                  {`${originBase}${publishResult.sharePath}`}
                </code>
                <button
                  type="button"
                  className="office-studio-btn"
                  onClick={() => void copyText('share', `${originBase}${publishResult.sharePath}`)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 7,
                    border: '1px solid rgba(255,255,255,0.2)',
                    background: 'transparent',
                    color: '#F4F4F5',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {copiedSnippet === 'share' ? '복사됨 ✓' : 'URL 복사'}
                </button>
                <a
                  href={publishResult.sharePath}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="studio-open-published-link"
                  className="office-studio-btn"
                  style={{
                    padding: '5.5px 11px',
                    borderRadius: 7,
                    background: '#4ADE80',
                    color: '#0E0F12',
                    fontSize: 11,
                    fontWeight: 800,
                    textDecoration: 'none',
                  }}
                >
                  새 탭에서 바로 열기 ↗
                </a>
              </div>
            </div>

            {publishResult.issuedCredentials && (
              <div
                style={{
                  padding: 11,
                  borderRadius: 10,
                  background: 'rgba(251, 191, 36, 0.09)',
                  border: '1px solid rgba(251, 191, 36, 0.35)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  minWidth: 0,
                }}
              >
                <div style={{ fontSize: 11, fontWeight: 800, color: '#FDE68A' }}>
                  ⚠ 1회성 테넌트 보안 키 발급 완료 (SHA-256 해시만 저장 · 지금 복사 필수)
                </div>
                <div className="office-studio-cred-row">
                  <span style={{ fontSize: 10.5, minWidth: 104, color: '#D4D4D8' }}>x-office-api-key</span>
                  <code
                    data-testid="studio-issued-api-key"
                    className="office-studio-cred-code"
                    style={{ color: '#FDE68A' }}
                  >
                    {publishResult.issuedCredentials.apiKey}
                  </code>
                  <button
                    type="button"
                    className="office-studio-btn"
                    onClick={() => void copyText('apiKey', publishResult.issuedCredentials!.apiKey)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 6,
                      border: '1px solid rgba(251,191,36,0.4)',
                      background: 'transparent',
                      color: '#FDE68A',
                      fontSize: 10.5,
                      cursor: 'pointer',
                    }}
                  >
                    {copiedSnippet === 'apiKey' ? '복사됨 ✓' : '복사'}
                  </button>
                </div>
                <div className="office-studio-cred-row">
                  <span style={{ fontSize: 10.5, minWidth: 104, color: '#D4D4D8' }}>x-office-read-token</span>
                  <code
                    data-testid="studio-issued-read-token"
                    className="office-studio-cred-code"
                    style={{ color: '#93C5FD' }}
                  >
                    {publishResult.issuedCredentials.readToken}
                  </code>
                  <button
                    type="button"
                    className="office-studio-btn"
                    onClick={() => void copyText('readToken', publishResult.issuedCredentials!.readToken)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 6,
                      border: '1px solid rgba(147,197,253,0.4)',
                      background: 'transparent',
                      color: '#93C5FD',
                      fontSize: 10.5,
                      cursor: 'pointer',
                    }}
                  >
                    {copiedSnippet === 'readToken' ? '복사됨 ✓' : '복사'}
                  </button>
                </div>
              </div>
            )}

            <div className="office-studio-inspector-block">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.78 }}>MCP 연결 JSON (즉시 붙여넣기)</span>
                <button
                  type="button"
                  className="office-studio-btn"
                  onClick={() => void copyText('mcp', mcpJson)}
                  style={{
                    padding: '2px 9px',
                    borderRadius: 6,
                    border: '1px solid rgba(255,255,255,0.18)',
                    background: 'transparent',
                    color: '#4ADE80',
                    fontSize: 10.5,
                    cursor: 'pointer',
                  }}
                >
                  {copiedSnippet === 'mcp' ? '복사됨 ✓' : '복사'}
                </button>
              </div>
              <pre className="office-studio-pre" style={{ background: 'rgba(0,0,0,0.5)', color: '#D4D4D8' }}>
                {mcpJson}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
