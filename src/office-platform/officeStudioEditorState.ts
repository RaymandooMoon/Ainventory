import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../dev-hq/exec-slice/execSuiteSlice.css';
import { NAV_GRID_COLS, NAV_GRID_ROWS, pointInPolygon } from '../dev-hq/exec-slice/execSuiteSceneData.ts';
import {
  applyZoomAtScreenPoint,
  clampStageCamera,
  clampStageZoom,
  computeResponsiveStageRect,
  createDefaultStageCamera,
  createOverviewStageCamera,
  type StageCameraState,
} from '../dev-hq/exec-slice/stageCameraMath.ts';
import { createDefaultInvtryOfficePack } from './defaultInvtryPack.ts';
import { validateOfficePackManifest, type OfficePackManifest, type UVPoint } from './officePackSchema.ts';
import { type EditorLayerKey, type DragHandle, type PublishedTenantResult } from './officeStudioEditorShared.ts';

/** Editor state, derived data and the canvas draw/zoom effects. */
export function useStudioEditorState() {
  const [pack, setPack] = useState<OfficePackManifest>(() => createDefaultInvtryOfficePack());
  const [activeRoomIdx, setActiveRoomIdx] = useState<number>(0);
  const [layer, setLayer] = useState<EditorLayerKey>('walkable');
  const [previewTheme, setPreviewTheme] = useState<'noir' | 'day'>('noir');
  const [previewCurtain, setPreviewCurtain] = useState<boolean>(false);
  const [previewDoorOpen, setPreviewDoorOpen] = useState<boolean>(false);
  const [previewOled, setPreviewOled] = useState<boolean>(true);
  const [hoverUV, setHoverUV] = useState<UVPoint | null>(null);
  const [astarPoints, setAstarPoints] = useState<UVPoint[]>([]);
  const [astarRoute, setAstarRoute] = useState<UVPoint[]>([]);
  const [copiedSnippet, setCopiedSnippet] = useState<'webhook' | 'mcp' | 'share' | 'apiKey' | 'readToken' | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [issueTenantCredentials, setIssueTenantCredentials] = useState<boolean>(false);
  const [publishing, setPublishing] = useState<boolean>(false);
  const [publishResult, setPublishResult] = useState<PublishedTenantResult | null>(null);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [mobilePane, setMobilePane] = useState<'canvas' | 'layers' | 'inspector'>('canvas');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragHandle | null>(null);
  const imgsRef = useRef<Record<string, HTMLImageElement>>({});
  const cameraRef = useRef<StageCameraState>(createDefaultStageCamera());
  // Re-frame to the device-aware overview once the canvas has a measured size (initial load, room switch).
  const needsOverviewFramingRef = useRef<boolean>(true);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panActiveRef = useRef<boolean>(false);

  const room = pack.rooms[activeRoomIdx] ?? pack.rooms[0];
  const validation = useMemo(() => validateOfficePackManifest(pack), [pack]);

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
    (vpW: number, vpH: number) =>
      computeResponsiveStageRect(vpW, vpH, room.width, room.height, cameraRef.current),
    [room.width, room.height]
  );

  const syncZoomReadout = useCallback(() => {
    setZoomPercent(Math.round(cameraRef.current.zoom * 100));
  }, []);

  const handleStudioZoomBy = useCallback(
    (factor: number) => {
      const canvas = canvasRef.current;
      const vpW = canvas?.clientWidth || 960;
      const vpH = canvas?.clientHeight || 640;
      cameraRef.current = clampStageCamera(
        {
          ...cameraRef.current,
          zoom: clampStageZoom(cameraRef.current.zoom * factor),
        },
        vpW,
        vpH,
        room.width,
        room.height
      );
      syncZoomReadout();
    },
    [room.height, room.width, syncZoomReadout]
  );

  const handleStudioZoomReset = useCallback(() => {
    const canvas = canvasRef.current;
    cameraRef.current = createOverviewStageCamera(
      canvas?.clientWidth || 0,
      canvas?.clientHeight || 0,
      room.width,
      room.height
    );
    syncZoomReadout();
  }, [room.height, room.width, syncZoomReadout]);

  useEffect(() => {
    needsOverviewFramingRef.current = true;
  }, [room.id]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = canvas.getBoundingClientRect();
      const vpW = box.width || canvas.clientWidth || 960;
      const vpH = box.height || canvas.clientHeight || 640;
      const sx = e.clientX - box.left;
      const sy = e.clientY - box.top;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      cameraRef.current = applyZoomAtScreenPoint(
        cameraRef.current,
        vpW,
        vpH,
        room.width,
        room.height,
        sx,
        sy,
        clampStageZoom(cameraRef.current.zoom * factor)
      );
      syncZoomReadout();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [room.height, room.width, syncZoomReadout]);

  // Canvas render loop
  useEffect(() => {
    let rafId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d')!;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const vpW = canvas.clientWidth || 960;
        const vpH = canvas.clientHeight || 640;
        if (canvas.width !== Math.round(vpW * dpr) || canvas.height !== Math.round(vpH * dpr)) {
          canvas.width = Math.round(vpW * dpr);
          canvas.height = Math.round(vpH * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (needsOverviewFramingRef.current && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
          needsOverviewFramingRef.current = false;
          cameraRef.current = createOverviewStageCamera(canvas.clientWidth, canvas.clientHeight, room.width, room.height);
          syncZoomReadout();
        }
        ctx.fillStyle = previewTheme === 'noir' ? room.backdropHex.noir : room.backdropHex.day;
        ctx.fillRect(0, 0, vpW, vpH);

        const rect = computeStageRect(vpW, vpH);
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

        // Pass 2: Draw anti-overlap label pills above all dots, avoiding every dot and previously placed pill
        for (const { h, sx, sy } of handleCoords) {
          ctx.save();
          ctx.font = '600 10px Inter, sans-serif';
          const tw = ctx.measureText(h.label).width + 10;
          const th = 15;
          const candidates: Array<{ lx: number; ly: number }> = [
            { lx: sx, ly: sy - 18 },
            { lx: sx, ly: sy + 19 },
            { lx: sx + tw * 0.5 + 13, ly: sy },
            { lx: sx - tw * 0.5 - 13, ly: sy },
            { lx: sx + tw * 0.5 + 12, ly: sy - 16 },
            { lx: sx - tw * 0.5 - 12, ly: sy - 16 },
            { lx: sx + tw * 0.5 + 12, ly: sy + 16 },
            { lx: sx - tw * 0.5 - 12, ly: sy + 16 },
            { lx: sx, ly: sy - 36 },
            { lx: sx, ly: sy + 37 },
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
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [activeHandles, astarPoints, astarRoute, computeStageRect, layer, previewCurtain, previewDoorOpen, previewOled, previewTheme, room, syncZoomReadout]);
  return { pack, setPack, activeRoomIdx, setActiveRoomIdx, layer, setLayer, previewTheme, setPreviewTheme, previewCurtain, setPreviewCurtain, previewDoorOpen, setPreviewDoorOpen, previewOled, setPreviewOled, hoverUV, setHoverUV, astarPoints, setAstarPoints, setAstarRoute, copiedSnippet, setCopiedSnippet, saveToast, setSaveToast, issueTenantCredentials, setIssueTenantCredentials, publishing, setPublishing, publishResult, setPublishResult, zoomPercent, mobilePane, setMobilePane, canvasRef, dragRef, cameraRef, activePointersRef, panActiveRef, room, validation, customNavGrid, activeHandles, computeStageRect, syncZoomReadout, handleStudioZoomBy, handleStudioZoomReset };
}
