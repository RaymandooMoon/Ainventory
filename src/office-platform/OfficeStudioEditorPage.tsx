import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildSuiteWalkmaskGrid,
  findWalkmaskPath,
  NAV_GRID_COLS,
  NAV_GRID_ROWS,
  pointInPolygon,
} from '../dev-hq/exec-slice/execSuiteSceneData.ts';
import { createDefaultInvtryOfficePack } from './defaultInvtryPack.ts';
import {
  loadOfficePackFromUrl,
  validateOfficePackManifest,
  type OfficePackManifest,
  type UVPoint,
} from './officePackSchema.ts';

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

const STUDIO_PREVIEW_STORAGE_KEY = 'spatial_ai_hq_studio_pack_v1';

export const OfficeStudioEditorPage: React.FC = () => {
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
  const [copiedSnippet, setCopiedSnippet] = useState<'webhook' | 'mcp' | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragHandle | null>(null);
  const imgsRef = useRef<Record<string, HTMLImageElement>>({});

  const room = pack.rooms[activeRoomIdx] ?? pack.rooms[0];
  const validation = useMemo(() => validateOfficePackManifest(pack), [pack]);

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
      const scale = Math.min((vpW * 0.96) / room.width, (vpH * 0.94) / room.height);
      const drawW = room.width * scale;
      const drawH = room.height * scale;
      return {
        ox: (vpW - drawW) * 0.5,
        oy: (vpH - drawH) * 0.5,
        drawW,
        drawH,
        scale,
      };
    },
    [room.width, room.height]
  );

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

        // Draw draggable vertices & pin handles
        for (const h of activeHandles) {
          const sx = rect.ox + h.uv.u * rect.drawW;
          const sy = rect.oy + h.uv.v * rect.drawH;
          ctx.save();
          ctx.fillStyle = h.color;
          ctx.strokeStyle = '#0E0F12';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sx, sy, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.font = '600 10px Inter, sans-serif';
          const tw = ctx.measureText(h.label).width + 10;
          ctx.fillStyle = 'rgba(14, 15, 18, 0.88)';
          ctx.beginPath();
          ctx.roundRect(sx - tw * 0.5, sy - 22, tw, 15, 6);
          ctx.fill();
          ctx.fillStyle = '#F4F4F5';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(h.label, sx, sy - 14.5);
          ctx.restore();
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [activeHandles, astarPoints, astarRoute, computeStageRect, layer, previewCurtain, previewDoorOpen, previewOled, previewTheme, room]);

  const clientToUV = (e: React.PointerEvent<HTMLCanvasElement>): UVPoint => {
    const canvas = canvasRef.current!;
    const box = canvas.getBoundingClientRect();
    const rect = computeStageRect(box.width, box.height);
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

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const uv = clientToUV(e);
    if (layer === 'astar-test') {
      const nextPts = astarPoints.length >= 2 ? [uv] : [...astarPoints, uv];
      setAstarPoints(nextPts);
      if (nextPts.length === 2) {
        const grid = customNavGrid.cells.some((c) => c === 1) ? customNavGrid : buildSuiteWalkmaskGrid();
        setAstarRoute(findWalkmaskPath(grid, nextPts[0], nextPts[1]));
      } else {
        setAstarRoute([]);
      }
      return;
    }

    const canvas = canvasRef.current!;
    const box = canvas.getBoundingClientRect();
    const rect = computeStageRect(box.width, box.height);
    const cx = e.clientX - box.left;
    const cy = e.clientY - box.top;

    for (const h of activeHandles) {
      const sx = rect.ox + h.uv.u * rect.drawW;
      const sy = rect.oy + h.uv.v * rect.drawH;
      if (Math.hypot(cx - sx, cy - sy) <= 14) {
        dragRef.current = h;
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const uv = clientToUV(e);
    setHoverUV(uv);
    if (dragRef.current) {
      applyHandleMove(dragRef.current, uv);
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current) {
      dragRef.current = null;
      try {
        canvasRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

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

  const webhookCurl = `curl -X POST https://ainvtry.com/api/office-platform/v1/tenants/${pack.tenant.tenantId}/events \\
  -H "Content-Type: application/json" \\
  -d '{"agentId":"exec-cto","action":"WORKING","sourceApp":"github","title":"PR #102 배포 검증 통과","requiresApproval":true}'`;

  const mcpJson = JSON.stringify(
    {
      mcpServers: {
        'spatial-ai-hq': {
          url: `https://ainvtry.com/api/office-platform/v1/tenants/${pack.tenant.tenantId}/mcp`,
          transport: 'http-jsonrpc-2.0',
        },
      },
    },
    null,
    2
  );

  const copyText = async (kind: 'webhook' | 'mcp', text: string) => {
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
    <div
      style={{
        width: '100vw',
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        background: '#0E0F12',
        color: '#F4F4F5',
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        overflow: 'hidden',
      }}
    >
      {/* Top Studio Bar */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '9px 16px',
          borderBottom: '1px solid rgba(255,255,255,0.09)',
          background: 'rgba(14,15,18,0.95)',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
            }}
          >
            HQ
          </span>
          <strong style={{ fontSize: 13.5, letterSpacing: '-0.02em' }}>
            Office Pack Studio — 납품용 5분 비주얼 핀 · 동선 에디터
          </strong>
          <span
            style={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: validation.valid ? 'rgba(74, 222, 128, 0.14)' : 'rgba(248, 113, 113, 0.18)',
              color: validation.valid ? '#4ADE80' : '#F87171',
              fontWeight: 600,
            }}
          >
            {validation.valid ? `OfficePack v1.0 · ${pack.rooms.length} Rooms ✓` : `오류 ${validation.errors.length}건`}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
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
            onClick={handleExportJson}
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              border: 'none',
              background: '#FFFFFF',
              color: '#0E0F12',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            office-pack.json 내보내기
          </button>
          <button
            type="button"
            data-testid="studio-preview-runner"
            onClick={handlePreviewInRunner}
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              border: '1px solid rgba(214, 184, 137, 0.7)',
              background: 'rgba(214, 184, 137, 0.16)',
              color: '#F5DFB8',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            실구동 프리뷰 ↗
          </button>
        </div>
      </header>

      {/* Main 3-Pane Studio Workspace */}
      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '220px 1fr 300px', minHeight: 0 }}>
        {/* Left Tool Rail */}
        <aside
          style={{
            padding: 12,
            borderRight: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            overflowY: 'auto',
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.6, marginBottom: 2 }}>
            멀티룸 선택 ({pack.rooms.length}개 공간)
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 8 }}>
            {pack.rooms.map((rm, idx) => {
              const selected = idx === activeRoomIdx;
              return (
                <button
                  key={rm.id}
                  type="button"
                  data-testid={`studio-room-${rm.id}`}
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
          {LAYERS.map((item) => (
            <button
              key={item.key}
              type="button"
              data-testid={`studio-layer-${item.key}`}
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

          <div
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
              ? '바닥의 두 지점을 클릭하면 실시간 보행 마스크 기반 A* 우회 경로가 노란 점선으로 계산됩니다.'
              : '선택한 레이어의 원형 핀을 드래그해 픽셀 정밀도로 좌표를 조정할 수 있습니다.'}
          </div>

          {hoverUV && (
            <div
              style={{
                marginTop: 'auto',
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(255,255,255,0.05)',
                fontSize: 11.5,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              커서 UV: <strong>{hoverUV.u.toFixed(3)}</strong>, <strong>{hoverUV.v.toFixed(3)}</strong>
            </div>
          )}
        </aside>

        {/* Center Visual Canvas */}
        <main style={{ position: 'relative', minWidth: 0, minHeight: 0 }}>
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            style={{ width: '100%', height: '100%', display: 'block', cursor: layer === 'astar-test' ? 'crosshair' : 'default' }}
          />
          {saveToast && (
            <div
              style={{
                position: 'absolute',
                bottom: 16,
                left: '50%',
                transform: 'translateX(-50%)',
                padding: '7px 14px',
                borderRadius: 999,
                background: '#FFFFFF',
                color: '#0E0F12',
                fontSize: 12,
                fontWeight: 700,
                boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
              }}
            >
              {saveToast}
            </div>
          )}
        </main>

        {/* Right Client Delivery & External Integration Inspector */}
        <aside
          style={{
            padding: 14,
            borderLeft: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            overflowY: 'auto',
          }}
        >
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.6 }}>고객사 테넌트 설정 (화이트라벨)</span>
              <button
                type="button"
                data-testid="studio-load-acme-pack"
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
                  padding: '2px 7px',
                  borderRadius: 6,
                  border: '1px solid rgba(56, 189, 248, 0.45)',
                  background: 'rgba(56, 189, 248, 0.14)',
                  color: '#7DD3FC',
                  fontSize: 10,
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
              }}
            />
          </div>

          <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.7 }}>외부 프로젝트 Webhook 연동</span>
              <button
                type="button"
                onClick={() => void copyText('webhook', webhookCurl)}
                style={{
                  padding: '2px 7px',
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
            <pre
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 8,
                background: 'rgba(0,0,0,0.45)',
                fontSize: 10,
                lineHeight: 1.45,
                overflowX: 'auto',
                color: '#A1A1AA',
              }}
            >
              {webhookCurl}
            </pre>
          </div>

          <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.7 }}>네이티브 MCP 서버 연결 (Claude/Cursor)</span>
              <button
                type="button"
                onClick={() => void copyText('mcp', mcpJson)}
                style={{
                  padding: '2px 7px',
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
            <pre
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 8,
                background: 'rgba(0,0,0,0.45)',
                fontSize: 10,
                lineHeight: 1.45,
                overflowX: 'auto',
                color: '#A1A1AA',
              }}
            >
              {mcpJson}
            </pre>
          </div>
        </aside>
      </div>
    </div>
  );
};
