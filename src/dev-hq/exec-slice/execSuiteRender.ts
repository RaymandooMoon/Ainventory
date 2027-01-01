/**
 * Multi-Room Pre-Rendered 2D Canvas Engine (`exec-suite` <-> `boardroom-suite`)
 *
 * Features:
 * 1. Seamless Multi-Room Switching with 350ms Apple HIG cross-fade, interactive doorway portal pill,
 *    and Follow-Agent camera mode that rides across rooms when an executive walks through the auto-door.
 * 2. Continuous 24h Solar Clock cross-fading Daylight White <-> Golden Hour Sunset <-> OLED Noir across BOTH rooms.
 * 3. Window-clipped Live `/app` Weather (Clear, Rain, Snow, Yellow Dust, Thunderstorm, Fog) + progressive curtains.
 * 4. Sunset Auto-Lighting: Glowing `iNVTRY` wall logo halo backlight (both rooms) + individual desk lamps (`exec-suite`)
 *    + Auto-Activated Ultra-Wide OLED Presentation Wall (`boardroom-suite`) when executives hold meetings!
 * 5. Per-Executive Bespoke Table Laptops: carried through automatic doors (`nolaptop` desk patch -> carry sprite ->
 *    placed on the Boardroom travertine conference table while seated!).
 * 6. 24 Hollywood Chroma-Key Despilled Sprites + 2.5D depth-sorted foreground occlusion layers.
 */

import { drawLogoReflection, drawLogoSpill, logoEmitter, logoRimAt } from './logoLighting.ts';
import { drawActorStatusChip, drawSourceSymbol, drawSpeechChip, resolveChipSource, resolveSpeechSource } from './execStatusChips.ts';
import {
  boardroomActorDepth,
  BOARDROOM_DOOR_OCCLUSION_DEPTH_V,
  BOARDROOM_DOORWAY_CORRIDOR_POLY,
  BOARDROOM_INTERIOR_FLOOR_POLY,
  BOARDROOM_OLED_PATCH_UV,
  BOARDROOM_OLED_SCREEN_QUAD,
  BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
} from './boardroomSceneData.ts';
import {
  renderBoardroomFrontSeatBackrest,
  renderChairBackrestLayer,
  renderChairBaseLayer,
} from './chairEntities.ts';
import { computeSceneLighting, renderTabletopLaptopShadow } from './dynamicLightingShadows.ts';
import { getAgentBoardroomSeat, type SimExecutiveAgent } from './execAutonomousLife.ts';
import {
  EXEC_DESK_PATCH_UVS,
  EXEC_OCCLUSION_LAYERS,
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  isFixedDeskId,
  SUITE_DOORWAY_CORRIDOR_POLY,
  SUITE_INTERIOR_FLOOR_POLY,
  type DeskVisualState,
  type FixedDeskId,
  type UVPoint,
} from './execSuiteSceneData.ts';
import { renderBoardroomLiveOledWall, renderCustomWallBrandLogo } from './officeCanvasOverlays.ts';
import { computeIdealOverviewZoom } from './stageCameraMath.ts';
import { computeSolarWeights, blendHex, solarBlendWeights, solarSourceOverAlpha } from './execSuiteHelpers.ts';
import type { ExecScene } from './execSuiteScene.ts';
import type { createExecInput } from './execSuiteInput.ts';
import type { createExecDraw } from './execSuiteDraw.ts';

export { solarBlendWeights };

type SolarPair = Record<'day' | 'noir', HTMLImageElement>;

/** Frame render for the exec-suite renderer. */
export function createExecRender(
  s: ExecScene,
  inputApi: ReturnType<typeof createExecInput>,
  drawApi: ReturnType<typeof createExecDraw>,
) {
  const {
    ctx,
    st,
    roomMeta,
    cam,
    execAssets,
    boardroomAssets,
    chairSprites,
    chairEntities,
    agents,
    resolveRoleBadge,
    doorOpenAlpha,
    computeStageRect,
    drawPatch,
    canvas,
  } = s;
  const { emitZoomSnapshotIfChanged } = inputApi;
  const {
    renderWindowWeather,
    renderSolarShafts,
    renderDeskScreenAndSteamForAgent,
    getEffectiveAgentHeight,
    renderCeoHandsOverDesk,
    renderExecutiveSprite,
    renderInteractivePortalPill,
  } = drawApi;
  function render(now: number) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vpW = canvas.clientWidth || 1280;
    const vpH = canvas.clientHeight || 720;
    if (canvas.width !== Math.round(vpW * dpr) || canvas.height !== Math.round(vpH * dpr)) {
      canvas.width = Math.round(vpW * dpr);
      canvas.height = Math.round(vpH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const solar = computeSolarWeights(st.solarHour);
    const weights = solarBlendWeights(solar.noir);
    const isNoirDom = weights.noir >= weights.day; // Contrast for labels and controls.
    const blend = (draw: (variant: keyof SolarPair, alpha: number) => void, opacity = 1) => {
      const initial = ctx.globalAlpha;
      const passes = solarSourceOverAlpha(weights, initial * opacity);
      if (passes.day > 0) {
        ctx.globalAlpha = passes.day;
        draw('day', ctx.globalAlpha);
      }
      if (passes.noir > 0) {
        ctx.globalAlpha = passes.noir;
        draw('noir', ctx.globalAlpha);
      }
      ctx.globalAlpha = initial;
    };
    const backdropColor = blendHex([241, 242, 237], [14, 15, 18], solar.noir);
    ctx.fillStyle = backdropColor;
    ctx.fillRect(0, 0, vpW, vpH);

    if (!st.hasSyncedInitialLayoutZoom && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      st.hasSyncedInitialLayoutZoom = true;
      if (st.manualCameraUntilTs === 0 && !st.followActorId && !st.directorActive) {
        const idealZoom = computeIdealOverviewZoom(vpW, vpH, EXEC_SUITE_W, EXEC_SUITE_H);
        const idealFocusV = idealZoom > 1.05 ? 0.5 : 0.52;
        cam.zoom = idealZoom;
        cam.targetZoom = idealZoom;
        cam.focusV = idealFocusV;
        cam.targetV = idealFocusV;
        emitZoomSnapshotIfChanged(true);
      }
    }

    const rect = computeStageRect(vpW, vpH);
    const isBoardroom = st.activeRoomId === 'boardroom-suite';
    const assets = isBoardroom ? boardroomAssets : execAssets;
    const roomBg = assets.bg;
    const drawOccluder = (pair: SolarPair) => blend((variant) => {
      const img = pair[variant];
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, rect.ox, rect.oy, rect.drawW, rect.drawH);
      }
    });
    st.speechHits = [];
    if (!roomBg.day.complete || roomBg.day.naturalWidth === 0) return;

    // Layer 0: Smooth 3-stage pixel-locked solar background (Day -> Golden Hour -> OLED Noir)
    ctx.drawImage(roomBg.day, rect.ox, rect.oy, rect.drawW, rect.drawH);
    if (solar.golden > 0.01 && roomBg.golden.complete && roomBg.golden.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = solar.golden;
      ctx.drawImage(roomBg.golden, rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.restore();
    }
    if (solar.noir > 0.01 && roomBg.noir.complete && roomBg.noir.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = solar.noir;
      ctx.drawImage(roomBg.noir, rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.restore();
    }

    // Layer 0.05: Seamless backdrop edge feathering (eliminates faint 16:9 image borders on portrait OLED screens)
    {
      const bgR = Math.round(241 + (14 - 241) * solar.noir);
      const bgG = Math.round(242 + (15 - 242) * solar.noir);
      const bgB = Math.round(237 + (18 - 237) * solar.noir);
      const solidBg = `rgba(${bgR},${bgG},${bgB},1)`;
      const clearBg = `rgba(${bgR},${bgG},${bgB},0)`;
      const featherX = Math.max(14, Math.round(rect.drawW * 0.04));
      const featherY = Math.max(16, Math.round(rect.drawH * 0.058));

      const topGrad = ctx.createLinearGradient(0, rect.oy - 2, 0, rect.oy + featherY);
      topGrad.addColorStop(0, solidBg);
      topGrad.addColorStop(1, clearBg);
      ctx.fillStyle = topGrad;
      ctx.fillRect(rect.ox - 2, rect.oy - 2, rect.drawW + 4, featherY + 2);

      const botGrad = ctx.createLinearGradient(0, rect.oy + rect.drawH + 2, 0, rect.oy + rect.drawH - featherY);
      botGrad.addColorStop(0, solidBg);
      botGrad.addColorStop(1, clearBg);
      ctx.fillStyle = botGrad;
      ctx.fillRect(rect.ox - 2, rect.oy + rect.drawH - featherY, rect.drawW + 4, featherY + 4);

      const leftGrad = ctx.createLinearGradient(rect.ox - 2, 0, rect.ox + featherX, 0);
      leftGrad.addColorStop(0, solidBg);
      leftGrad.addColorStop(1, clearBg);
      ctx.fillStyle = leftGrad;
      ctx.fillRect(rect.ox - 2, rect.oy - 2, featherX + 2, rect.drawH + 4);

      const rightGrad = ctx.createLinearGradient(rect.ox + rect.drawW + 2, 0, rect.ox + rect.drawW - featherX, 0);
      rightGrad.addColorStop(0, solidBg);
      rightGrad.addColorStop(1, clearBg);
      ctx.fillStyle = rightGrad;
      ctx.fillRect(rect.ox + rect.drawW - featherX, rect.oy - 2, featherX + 4, rect.drawH + 4);
    }

    const activeMeta = roomMeta[st.activeRoomId];
    const customLogoText =
      st.activePack?.tenant.customWallLogoText ||
      (st.activePack && st.activePack.tenant.brandName !== 'iNVTRY' ? st.activePack.tenant.brandName : '');

    const logoImage = isBoardroom ? boardroomAssets.logoLight : execAssets.logoLight;
    const logoReady = Boolean(customLogoText) || (logoImage.complete && logoImage.naturalWidth > 0);
    // Lift the executive plaque to cover the upper serif of the baked lettering.
    const logoUv = activeMeta.logoLightUV;
    const customUv = customLogoText && !isBoardroom
      ? { ...logoUv, v1: logoUv.v1 - 0.014, v2: logoUv.v2 - 0.014 }
      : logoUv;
    const accent = customLogoText ? st.activePack?.tenant.accentHex || '#38BDF8' : undefined;
    const logo = logoEmitter({
      uv: customUv, boardroom: isBoardroom, noir: solar.noir,
      lights: logoReady ? st.lightsAlpha : 0, accent,
    });
    if (customLogoText) {
      drawLogoSpill(ctx, rect, logo);
      renderCustomWallBrandLogo(ctx, customUv, rect, {
        brandText: customLogoText,
        subtext: st.activePack?.tenant.customWallLogoSubtext,
        accentHex: accent || '#38BDF8',
        isNoirDom,
        lightsAlpha: logo.power,
        isBoardroom,
        now: s.prefersReducedMotion ? 0 : now,
      });
    } else if (logo.power > 0.002) {
      // The source includes some dark marble. Keep the daylight wall intact beneath it.
      ctx.save();
      ctx.globalCompositeOperation = 'lighten';
      drawPatch(logoImage, activeMeta.logoLightUV, rect, logo.power);
      ctx.restore();
      drawLogoSpill(ctx, rect, logo);
    }

    // Layer 0.25: Ultra-wide Boardroom OLED Live War-Room Telemetry Wall (6 Real Production Systems!)
    if (isBoardroom && st.boardroomOledAlpha > 0.01) {
      blend((variant, alpha) =>
        drawPatch(boardroomAssets.oledActive[variant], BOARDROOM_OLED_PATCH_UV, rect, alpha),
        st.boardroomOledAlpha
      );
      renderBoardroomLiveOledWall(
        ctx,
        BOARDROOM_OLED_SCREEN_QUAD,
        rect,
        st.boardroomOledAlpha,
        {
          ...st.oledTelemetry,
          tenantId: st.oledTelemetry.tenantId ?? st.activePack?.tenant.tenantId,
        },
        now
      );
    }

    // Layer 0.3: Window-clipped Live `/app` Weather FX (uses dynamic pack windowGlassPoly)
    renderWindowWeather(rect, now, activeMeta.windowGlassPoly, solar);

    // Layer 0.4: Progressive Sliding Architectural Curtains
    if (st.curtainAlpha > 0.01) {
      const curUv = activeMeta.curtainPatchUV;
      blend((variant) => {
        const curImg = assets.curtain[variant];
        if (!curImg.complete || !curImg.naturalWidth) return;
        const cx = rect.ox + curUv.u1 * rect.drawW;
        const cy = rect.oy + curUv.v1 * rect.drawH;
        const cw = (curUv.u2 - curUv.u1) * rect.drawW;
        const ch = (curUv.v2 - curUv.v1) * rect.drawH;
        const halfDraw = cw * 0.5 * st.curtainAlpha;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx, cy, halfDraw + 2, ch);
        ctx.rect(cx + cw - halfDraw - 2, cy, halfDraw + 2, ch);
        ctx.clip();
        ctx.drawImage(curImg, cx, cy, cw, ch);
        ctx.restore();
      });
    }

    // Layer 0.5 (`exec-suite` only): `nolaptop` empty-mat swap when carried out + individual warm desk lamps!
    if (!isBoardroom) {
      for (const ag of agents) {
        if (!isFixedDeskId(ag.bp.deskId)) continue;
        const did: FixedDeskId = ag.bp.deskId;
        const dRect = EXEC_DESK_PATCH_UVS[did];
        const set = execAssets.deskPatches[did];
        if (ag.deskState === 'nolaptop') {
          blend((variant, alpha) =>
            drawPatch(variant === 'noir' ? set.nolaptopNoir : set.nolaptopDay, dRect, rect, alpha)
          );
        }
        if (st.lightsAlpha > 0.15 && (ag.deskLampActive || st.lightsMode === 'on') && weights.noir > 0) {
          drawPatch(set.litNoir, dRect, rect, weights.noir * st.lightsAlpha * (ag.deskState === 'nolaptop' ? 0.25 : 0.65));
        }
      }
    }

    // Layer 0.7: Pixel-Locked Feathered Open Automatic Sliding Door Patch (per active room!)
    const activeDoorAlpha = doorOpenAlpha[st.activeRoomId];
    if (activeDoorAlpha > 0.01) {
      blend((variant, alpha) => drawPatch(assets.doorOpen[variant], activeMeta.doorPatchUV, rect, alpha), activeDoorAlpha);
    }

    // Optional Walkmask & A* Route Debug Layer driven directly by active `OfficePackManifest`
    if (st.showWalkmask) {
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
      activeMeta.walkablePolys.forEach((poly, idx) => {
        drawPoly(
          poly,
          idx === 0 ? 'rgba(74, 222, 128, 0.14)' : 'rgba(56, 189, 248, 0.18)',
          idx === 0 ? 'rgba(74, 222, 128, 0.65)' : 'rgba(56, 189, 248, 0.8)'
        );
      });
      for (const obs of activeMeta.obstaclePolys) {
        drawPoly(obs, 'rgba(248, 113, 113, 0.22)', 'rgba(248, 113, 113, 0.85)');
      }
      for (const ag of agents) {
        if (ag.roomId === st.activeRoomId && ag.activity === 'WALKING' && ag.path.length > 1) {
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

    // Unified 2.5D Y-Depth Queue for visible executives + foreground occlusion layers
    type DrawItem = { depthV: number; draw: () => void };
    const queue: DrawItem[] = [];

    const sceneLighting = computeSceneLighting({
      solarHour: st.solarHour,
      solar,
      weather: st.weather,
      weatherLevel: st.weatherLevel,
      curtainAlpha: st.curtainAlpha,
      lightsAlpha: st.lightsAlpha,
      isBoardroom,
      boardroomOledActive: st.boardroomOledAlpha > 0.3,
    });
    const floorClipPolys = isBoardroom
      ? [BOARDROOM_INTERIOR_FLOOR_POLY, BOARDROOM_DOORWAY_CORRIDOR_POLY]
      : [SUITE_INTERIOR_FLOOR_POLY, SUITE_DOORWAY_CORRIDOR_POLY];

    if (!isBoardroom) {
      const ceoAgent = agents.find((a) => a.bp.deskId === 'ceo') ?? null;
      const aroAgent = agents.find((a) => a.bp.deskId === 'aro') ?? null;
      const ctoAgent = agents.find((a) => a.bp.deskId === 'cto') ?? null;
      const pickDeskOcc = (
        set: {
          cleanNoir: HTMLImageElement;
          cleanDay: HTMLImageElement;
          nolaptopNoir: HTMLImageElement;
          nolaptopDay: HTMLImageElement;
        },
        st: DeskVisualState
      ) =>
        st === 'nolaptop'
          ? { day: set.nolaptopDay, noir: set.nolaptopNoir }
          : { day: set.cleanDay, noir: set.cleanNoir };

      for (const occ of EXEC_OCCLUSION_LAYERS) {
        queue.push({
          depthV: occ.depthV,
          draw: () => {
            let pair: SolarPair;
            let deskOwner: SimExecutiveAgent | null = null;
            if (occ.id === 'ceo-desk') {
              pair = pickDeskOcc(execAssets.occ.ceo, ceoAgent?.deskState ?? 'clean');
              deskOwner = ceoAgent;
            } else if (occ.id === 'aro-desk') {
              pair = pickDeskOcc(execAssets.occ.aro, aroAgent?.deskState ?? 'clean');
              deskOwner = aroAgent;
            } else if (occ.id === 'cto-desk') {
              pair = pickDeskOcc(execAssets.occ.cto, ctoAgent?.deskState ?? 'clean');
              deskOwner = ctoAgent;
            } else {
              pair = activeDoorAlpha > 0.35 ? execAssets.occ.doorOpen : execAssets.occ.doorClosed;
            }
            drawOccluder(pair);
            if (occ.id === 'ceo-desk') drawLogoReflection(ctx, rect, logo);
            if (deskOwner) {
              renderDeskScreenAndSteamForAgent(deskOwner, rect, now);
            }
          },
        });
      }

      // Independent 2-Layer Photorealistic Chair Entities (Base behind executive, Backrest IN FRONT of seated ARO & CTO!)
      for (const deskId of ['ceo', 'aro', 'cto'] as const) {
        const ch = chairEntities[deskId];
        const dvOffset = ch.spec.pushVectorUV.dv * ch.pushOut;
        queue.push({
          depthV: ch.spec.baseDepthV + dvOffset,
          draw: () => blend((variant) => renderChairBaseLayer(ctx, ch, chairSprites, rect, variant === 'noir')),
        });
        if (ch.spec.backrestDepthV !== null) {
          queue.push({
            depthV: ch.spec.backrestDepthV + dvOffset,
            draw: () => blend((variant) => renderChairBackrestLayer(ctx, ch, chairSprites, rect, variant === 'noir')),
          });
        }
      }
    } else {
      // Boardroom Foreground Occlusion #1: Monolithic Travertine Table + Grounded Laptop Contact Shadows + Bespoke Laptops!
      queue.push({
        depthV: BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
        draw: () => {
          drawOccluder(boardroomAssets.occ.table);
          drawLogoReflection(ctx, rect, logo);
          // Render light-grounded shadow + bespoke laptop onto the cream travertine table for each seated executive!
          for (const ag of agents) {
            if (ag.roomId === 'boardroom-suite' && ag.seatedInBoardroom) {
              const { laptop, laptopUV: laptopUv } = getAgentBoardroomSeat(ag);
              renderTabletopLaptopShadow(ctx, laptopUv, sceneLighting, rect);
              const laptopImg = boardroomAssets.tableLaptops[laptop];
              drawPatch(laptopImg, laptopUv, rect, 1);
            }
          }
        },
      });
      // Boardroom Foreground Occlusion #2: Automatic Door Wall Header & Jambs
      queue.push({
        depthV: BOARDROOM_DOOR_OCCLUSION_DEPTH_V,
        draw: () => {
          drawOccluder(activeDoorAlpha > 0.35 ? boardroomAssets.occ.doorOpen : boardroomAssets.occ.doorClosed);
        },
      });
    }

    const visibleAgents = agents.filter((a) => a.roomId === st.activeRoomId);
    for (const ag of visibleAgents) {
      const seat = isBoardroom && ag.seatedInBoardroom ? getAgentBoardroomSeat(ag) : null;
      const actorLighting = { ...sceneLighting, logoRim: logoRimAt(logo, ag.u, ag.v) };
      queue.push({
        depthV: seat ? boardroomActorDepth(seat) : ag.v,
        draw: () => renderExecutiveSprite(ag, rect, actorLighting, floorClipPolys),
      });
      if (!isBoardroom && ag.bp.spriteKey === 'anchor' && ag.activity === 'SEATED') {
        queue.push({
          depthV: 0.499,
          draw: () => renderCeoHandsOverDesk(ag, rect, actorLighting, false),
        });
      }
      if (seat && !seat.backrest) {
        queue.push({
          depthV: BOARDROOM_TABLE_OCCLUSION_DEPTH_V + 0.002,
          draw: () => renderCeoHandsOverDesk(ag, rect, actorLighting, true),
        });
      }
      if (seat?.backrest) {
        const { asset, uv } = seat.backrest;
        queue.push({
          depthV: ag.v + 0.014,
          draw: () => {
            const pair = boardroomAssets.chairBackrests[asset];
            blend((variant, alpha) => {
              const img = pair[variant];
              if (img.complete && img.naturalWidth > 0) {
                drawPatch(img, uv, rect, alpha);
              } else {
                renderBoardroomFrontSeatBackrest(ctx, ag, rect, variant === 'noir');
              }
            });
          },
        });
      }
    }

    queue.sort((a, b) => a.depthV - b.depthV);
    for (const item of queue) item.draw();

    // Volumetric solar sun shafts sweeping over floor & table
    renderSolarShafts(rect, solar);

    // Interactive Portal Doorway Switcher Pill right at the automatic glass door
    renderInteractivePortalPill(rect, isNoirDom, vpW);

    // Name tags and the current room's status chips.
    const isNarrow = vpW < 520;
    const uiScale = isNarrow ? 0.72 : 1.0;
    const faces = visibleAgents.map(ag => {
      const h = getEffectiveAgentHeight(ag, rect);
      return { x: rect.ox + ag.u * rect.drawW - h / 4, y: rect.oy + ag.v * rect.drawH - h, w: h / 2, h: h / 2 };
    });
    const rightSeatOccupied = visibleAgents.some(a => a.seatedInBoardroom && a.u > 0.59 && !getAgentBoardroomSeat(a).backrest);
    for (const ag of visibleAgents) {
      const offset = rightSeatOccupied && ag.seatedInBoardroom && getAgentBoardroomSeat(ag).backrest?.asset === 'cto'
        ? Math.min(65 * rect.scale, 80 * uiScale) : 0;
      const sx = rect.ox + ag.u * rect.drawW + offset;
      const sy = rect.oy + ag.v * rect.drawH;
      const targetH = getEffectiveAgentHeight(ag, rect);
      const badgeY = sy - targetH - 12 * uiScale;
      const assignment = st.boardOffice?.[ag.bp.id];
      const speech = st.boardSpeech?.[ag.bp.id];
      const chip = assignment || speech ? null : st.statusChips[ag.bp.id];
      const isThinking = !speech && !assignment && st.thinkingAgentId === ag.bp.id;
      const badgeSource = assignment
        ? assignment.source
        : speech?.bubble
          ? resolveSpeechSource(speech)
          : chip
            ? resolveChipSource(chip)
            : ag.statusSource;

      ctx.save();
      const roleShort = resolveRoleBadge(ag.bp);
      const label = assignment?.label ?? `${ag.bp.nickname} · ${roleShort}`;
      ctx.font = `600 ${Math.round(10.5 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
      const symSize = 9.5 * uiScale;
      const symGap = 4 * uiScale;
      const tw = ctx.measureText(label).width + symSize + symGap + 14 * uiScale;
      const bh = 18 * uiScale;
      const badgeFg = isNoirDom ? '#F4F4F5' : '#18181B';
      const badgeCutout = isNoirDom ? '#0E0F12' : '#FFFFFF';
      ctx.fillStyle = isNoirDom ? 'rgba(15, 17, 21, 0.86)' : 'rgba(255, 255, 255, 0.92)';
      ctx.strokeStyle =
        st.followActorId === ag.bp.id
          ? '#4ADE80'
          : isThinking
            ? `rgba(253, 230, 138, ${(0.55 + Math.sin(now * 0.008) * 0.35).toFixed(2)})`
            : st.selectedId === ag.bp.id
              ? '#D6B889'
              : isNoirDom
                ? 'rgba(255,255,255,0.16)'
                : 'rgba(24,24,27,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx - tw * 0.5, badgeY - bh * 0.5, tw, bh, bh * 0.5);
      ctx.fill();
      ctx.stroke();

      drawSourceSymbol(ctx, badgeSource, sx - tw * 0.5 + 7 * uiScale + symSize * 0.5, badgeY, symSize, badgeFg, badgeCutout);

      const textX = sx - tw * 0.5 + 7 * uiScale + symSize + symGap;
      if (assignment && assignment.count > 1) {
        const start = textX + ctx.measureText(label.slice(0, label.indexOf('×'))).width;
        const width = ctx.measureText(`×${assignment.count}`).width;
        ctx.fillStyle = isNoirDom ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.12)';
        ctx.beginPath();
        ctx.roundRect(start - 2 * uiScale, badgeY - 7 * uiScale, width + 4 * uiScale, 14 * uiScale, 4 * uiScale);
        ctx.fill();
      }
      ctx.fillStyle = badgeFg;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, textX, badgeY + 0.5);
      ctx.restore();

      if (speech?.bubble && sx >= 0 && sx <= vpW && sy >= 0 && sy - targetH < vpH) {
        const box = drawSpeechChip(ctx, speech, st.moreLabel || (st.locale === 'en' ? 'More' : '더 보기'), sx, badgeY - bh, vpW, isNoirDom, faces);
        if (box) {
          faces.push(box);
          st.speechHits.push({ id: ag.bp.id, ...box });
        }
      }
      if (chip) {
        const box = drawActorStatusChip(ctx, {
          chip,
          x: sx,
          y: badgeY - bh - 4 * uiScale,
          uiScale,
          isNoir: isNoirDom,
          now,
          viewport: vpW,
          viewportH: vpH,
          obstacles: faces,
        });
        if (box) faces.push(box);
      }
    }

    // Smooth 350ms Apple-style cross-fade veil on room switch
    if (st.roomFadeAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = st.roomFadeAlpha;
      ctx.fillStyle = backdropColor;
      ctx.fillRect(0, 0, vpW, vpH);
      ctx.restore();
    }
  }

  return { render };
}
