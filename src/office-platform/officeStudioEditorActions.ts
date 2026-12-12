import React from 'react';
import '../dev-hq/exec-slice/execSuiteSlice.css';
import { BOARDROOM_EXTRA_SEATS } from '../dev-hq/exec-slice/boardroomSceneData.ts';
import {
  buildSuiteWalkmaskGrid,
  EXEC_HUDDLE_SPOTS,
  findWalkmaskPath,
} from '../dev-hq/exec-slice/execSuiteSceneData.ts';
import { applyPanDelta, applyPinchGesture } from '../dev-hq/exec-slice/stageCameraMath.ts';
import {
  type OfficePackAgentSlotType,
  type OfficePackAgentSpec,
  type OfficePackManifest,
  type UVPoint,
} from './officePackSchema.ts';
import {
  type EditorLayerKey,
  type DragHandle,
  STUDIO_PREVIEW_STORAGE_KEY,
  EXTRA_AGENT_PRESETS,
} from './officeStudioEditorShared.ts';
import type { useStudioEditorState } from './officeStudioEditorState.ts';

/** Pointer editing, agent roster, export/publish handlers and integration snippets. */
export function createStudioEditorActions(s: ReturnType<typeof useStudioEditorState>) {
  const {
    pack,
    setPack,
    activeRoomIdx,
    layer,
    setHoverUV,
    astarPoints,
    setAstarPoints,
    setAstarRoute,
    setCopiedSnippet,
    setSaveToast,
    issueTenantCredentials,
    setPublishing,
    publishResult,
    setPublishResult,
    canvasRef,
    dragRef,
    cameraRef,
    activePointersRef,
    panActiveRef,
    room,
    validation,
    customNavGrid,
    activeHandles,
    computeStageRect,
    syncZoomReadout,
  } = s;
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
    const canvas = canvasRef.current!;
    const box = canvas.getBoundingClientRect();
    const cx = e.clientX - box.left;
    const cy = e.clientY - box.top;
    activePointersRef.current.set(e.pointerId, { x: cx, y: cy });

    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    // Two-finger pinch cancels pin dragging and enters pinch zoom/pan mode
    if (activePointersRef.current.size >= 2) {
      dragRef.current = null;
      panActiveRef.current = false;
      return;
    }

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

    const rect = computeStageRect(box.width, box.height);
    for (const h of activeHandles) {
      const sx = rect.ox + h.uv.u * rect.drawW;
      const sy = rect.oy + h.uv.v * rect.drawH;
      if (Math.hypot(cx - sx, cy - sy) <= 18) {
        dragRef.current = h;
        panActiveRef.current = false;
        return;
      }
    }

    // Empty stage drag pans camera smoothly when zoomed in
    panActiveRef.current = true;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const box = canvas.getBoundingClientRect();
    const cx = e.clientX - box.left;
    const cy = e.clientY - box.top;
    const prev = activePointersRef.current.get(e.pointerId);

    if (activePointersRef.current.size >= 2 && prev) {
      const entries = Array.from(activePointersRef.current.entries());
      const [idA, ptA] = entries[0];
      const [idB, ptB] = entries[1];
      if (e.pointerId === idA || e.pointerId === idB) {
        const nextA = e.pointerId === idA ? { x: cx, y: cy } : ptA;
        const nextB = e.pointerId === idB ? { x: cx, y: cy } : ptB;
        cameraRef.current = applyPinchGesture(
          cameraRef.current,
          box.width || 960,
          box.height || 640,
          room.width,
          room.height,
          ptA,
          ptB,
          nextA,
          nextB
        );
        activePointersRef.current.set(e.pointerId, { x: cx, y: cy });
        syncZoomReadout();
      } else {
        activePointersRef.current.set(e.pointerId, { x: cx, y: cy });
      }
      return;
    }

    const uv = clientToUV(e);
    setHoverUV(uv);
    if (dragRef.current) {
      activePointersRef.current.set(e.pointerId, { x: cx, y: cy });
      applyHandleMove(dragRef.current, uv);
      return;
    }

    if (panActiveRef.current && prev) {
      const dx = cx - prev.x;
      const dy = cy - prev.y;
      activePointersRef.current.set(e.pointerId, { x: cx, y: cy });
      cameraRef.current = applyPanDelta(
        cameraRef.current,
        box.width || 960,
        box.height || 640,
        room.width,
        room.height,
        dx,
        dy
      );
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size === 0) {
      dragRef.current = null;
      panActiveRef.current = false;
    }
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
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
  return { onPointerDown, onPointerMove, onPointerUp, handleExportJson, handlePreviewInRunner, handleAddAgent, handleUpdateAgent, handleDeleteAgent, handlePublishLiveTenant, originBase, webhookCurl, mcpJson, copyText, LAYERS };
}
