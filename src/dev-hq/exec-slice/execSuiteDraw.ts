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

import { BOARDROOM_CEO_LAPTOP_LID_POLY, BOARDROOM_TABLE_LAPTOP_UVS, type RoomId } from './boardroomSceneData.ts';
import {
  drawRelitExecutiveSprite,
  renderDynamicCharacterShadow,
  type SceneLightingState,
} from './dynamicLightingShadows.ts';
import { getAgentBoardroomSeat, type SimExecutiveAgent } from './execAutonomousLife.ts';
import {
  DESK_PROP_IDS,
  EXEC_DESK_COFFEE_STEAM_UV,
  EXEC_DESK_PROP_RECTS,
  EXEC_LIT_SCREEN_PATCHES,
  EXEC_SCREEN_QUADS,
  isFixedDeskId,
  type FixedDeskId,
  type UVPoint,
} from './execSuiteSceneData.ts';
import { type StageRect } from './stageCameraMath.ts';
import { CEO_LAPTOP_LID_POLY, clamp01 } from './execSuiteHelpers.ts';
import { staffFrame } from './staffGait.ts';
import { anchorGaitFrame, walkCycle } from './execWalk.ts';
import { crewFrameFlip, isCrewSpriteKey, resolveCrewFrame, seatedHeightScale } from './execCrewSprites.ts';
import type { ExecScene } from './execSuiteScene.ts';

/** Crew figures borrow the seated shadow offsets of the executive whose desk orientation they share. */
function shadowGroupFor(key: string, deskId: string): 'anchor' | 'mirror' | 'forge' {
  if (key === 'anchor' || key === 'mirror' || key === 'forge') return key;
  return deskId === 'ceo' ? 'anchor' : deskId === 'aro' ? 'mirror' : 'forge';
}

/** Weather, solar and actor drawing helpers. */
export function createExecDraw(s: ExecScene) {
  const {
    ctx,
    st,
    prefersReducedMotion,
    parallax,
    execAssets,
    sprites,
    agents,
    getScreenPower,
    getPropAlphas,
    particles,
    drawPatch,
  } = s;
  function renderWindowWeather(rect: StageRect, now: number, windowPoly: readonly UVPoint[]) {
    if (st.curtainAlpha > 0.97) return;
    // Counter-parallax on distant outdoor weather creates natural 2.5D window depth!
    const skyOffsetX = prefersReducedMotion ? 0 : -parallax.x * 11 * rect.scale;
    const skyOffsetY = prefersReducedMotion ? 0 : -parallax.y * 6 * rect.scale;
    ctx.save();
    ctx.beginPath();
    windowPoly.forEach((p, idx) => {
      const sx = rect.ox + p.u * rect.drawW;
      const sy = rect.oy + p.v * rect.drawH;
      if (idx === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
    ctx.clip();
    ctx.translate(skyOffsetX, skyOffsetY);

    if (st.weather === 'rain' || st.weather === 'thunderstorm') {
      ctx.fillStyle = st.weather === 'thunderstorm' ? 'rgba(15, 23, 42, 0.38)' : 'rgba(30, 41, 59, 0.22)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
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
      if (st.lightningFlash > 0.05) {
        ctx.fillStyle = `rgba(224, 242, 254, ${st.lightningFlash * 0.65})`;
        ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      }
    } else if (st.weather === 'snow') {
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
    } else if (st.weather === 'yellow_dust') {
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
    } else if (st.weather === 'fog') {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.44)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
    }

    ctx.restore();
  }

  function renderSolarShafts(rect: StageRect, solar: { day: number; golden: number; noir: number }) {
    const sunStrength =
      (solar.day * 0.75 + solar.golden * 1.0) *
      (1 - st.curtainAlpha) *
      (st.weather === 'rain' || st.weather === 'thunderstorm' ? 0.15 : 1);
    if (sunStrength <= 0.04) return;

    const hourNorm = clamp01((st.solarHour - 7) / 11);
    const shiftU = 0.09 + hourNorm * 0.12;
    const shiftV = 0.12 + (1 - Math.abs(hourNorm - 0.5) * 2) * 0.07;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const isWarm = solar.golden > 0.25 || st.weather === 'yellow_dust';
    const colRgb = st.weather === 'yellow_dust' ? '234, 179, 8' : isWarm ? '253, 186, 116' : '255, 250, 235';
    const grad = ctx.createLinearGradient(
      rect.ox + 0.3 * rect.drawW,
      rect.oy + 0.34 * rect.drawH,
      rect.ox + (0.36 + shiftU) * rect.drawW,
      rect.oy + (0.48 + shiftV) * rect.drawH
    );
    grad.addColorStop(0, `rgba(${colRgb}, ${0.24 * sunStrength})`);
    grad.addColorStop(1, `rgba(${colRgb}, 0)`);
    ctx.fillStyle = grad;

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

  function renderDeskScreenAndSteamForAgent(ag: SimExecutiveAgent, rect: StageRect, now: number) {
    if (!isFixedDeskId(ag.bp.deskId)) return;
    const did: FixedDeskId = ag.bp.deskId;
    const power = getScreenPower(ag.bp.id);

    // 1. Pixel-locked 0px-drift illuminated screens strictly synchronized to seated work state!
    //    When executive stands up or leaves desk -> power drops to 0 -> clean matte-black OFF glass!
    if (power > 0.01 && ag.deskState !== 'nolaptop') {
      if (did === 'ceo') {
        drawPatch(execAssets.litScreens.ceoLaptop, EXEC_LIT_SCREEN_PATCHES.ceoLaptop.uv, rect, power);
      } else if (did === 'aro') {
        drawPatch(execAssets.litScreens.aroLaptop, EXEC_LIT_SCREEN_PATCHES.aroLaptop.uv, rect, power);
      } else if (did === 'cto') {
        drawPatch(execAssets.litScreens.ctoLaptop, EXEC_LIT_SCREEN_PATCHES.ctoLaptop.uv, rect, power);
        drawPatch(execAssets.litScreens.ctoMonitor, EXEC_LIT_SCREEN_PATCHES.ctoMonitor.uv, rect, power);
      }

      // Whisper-subtle live typing activity shimmer strictly inside verified 0px-drift inner bezel quads
      for (const sq of EXEC_SCREEN_QUADS) {
        if (sq.deskId !== did) continue;
        ctx.save();
        ctx.beginPath();
        sq.quad.forEach((p, idx) => {
          const sx = rect.ox + p.u * rect.drawW;
          const sy = rect.oy + p.v * rect.drawH;
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        const cadence = ag.drives.workIntensity > 68 ? 0.0085 : 0.0035;
        const shimmer = (0.04 + Math.abs(Math.sin(now * cadence + sq.quad[0].u * 25)) * 0.07) * power;
        ctx.fillStyle = `rgba(${sq.accentRgb}, ${shimmer})`;
        ctx.fill();
        ctx.restore();
      }
    }

    // 2. Render all 5 independent live modular desk props (coffee, notebook, tablet, documents, headphones)
    //    Works seamlessly in BOTH Noir & Daylight White AND even while laptop is carried away (`nolaptop`)!
    const pAlphas = getPropAlphas(ag.bp.id);
    const deskPropImgs = execAssets.modularProps[did];
    const deskPropRects = EXEC_DESK_PROP_RECTS[did];
    for (const pid of DESK_PROP_IDS) {
      const a = pAlphas[pid];
      if (a > 0.01) {
        drawPatch(deskPropImgs[pid], deskPropRects[pid], rect, a);
      }
    }

    // 3. Rising warm steam directly from the rim of the porcelain espresso cup when `coffee` prop is placed!
    if (pAlphas.coffee > 0.3) {
      const sp = EXEC_DESK_COFFEE_STEAM_UV[did];
      const bx = rect.ox + sp.u * rect.drawW;
      const by = rect.oy + sp.v * rect.drawH;
      ctx.save();
      for (let k = 0; k < 2; k += 1) {
        const phase = (now * 0.0007 + k * 0.5) % 1;
        const sy = by - phase * 17 * rect.scale;
        const sx = bx + Math.sin(phase * Math.PI * 2 + k) * 2.5 * rect.scale;
        ctx.fillStyle = `rgba(255, 255, 255, ${(1 - phase) * 0.38 * pAlphas.coffee})`;
        ctx.beginPath();
        ctx.arc(sx, sy, (2.0 + phase * 2.3) * rect.scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function getEffectiveAgentHeight(ag: SimExecutiveAgent, rect: StageRect): number {
    const isSeatedPose = ag.activity === 'SEATED' || ag.seatedInBoardroom;
    const scale = isSeatedPose ? seatedHeightScale(ag.bp.spriteKey) : 1;
    return ag.bp.heightRatio * rect.drawH * scale;
  }

  function spriteReady(frame: string): boolean {
    const image = sprites.get(frame);
    return !!image && image.complete && image.naturalWidth > 0;
  }

  function resolveExecutivePose(ag: SimExecutiveAgent, targetH: number): {
    spriteKey: string;
    flipX: boolean;
    bob: number;
    isSeatedPose: boolean;
  } {
    const isSeatedPose = ag.activity === 'SEATED' || ag.seatedInBoardroom;
    let spriteKey = `${ag.bp.spriteKey}-walk-0`;
    let flipX = false;
    let bob = 0;

    const key = ag.bp.spriteKey;
    if (!isSeatedPose && ag.activity === 'WALKING' && key !== 'anchor') {
      const frame = staffFrame(key, ag.strideDist, ag.carryingLaptop);
      if (spriteReady(frame)) {
        const lift = walkCycle(key, ag.strideDist).lift;
        return { spriteKey: frame, flipX: ag.facingLeft, bob: lift * targetH * 0.014, isSeatedPose };
      }
    }
    if (isCrewSpriteKey(key)) {
      const walking = ag.activity === 'WALKING';
      const cycle = walkCycle(key, ag.strideDist);
      const seat = ag.seatedInBoardroom ? getAgentBoardroomSeat(ag) : null;
      const faceFront = seat ? !seat.backrest : ag.bp.deskId === 'ceo';
      spriteKey = resolveCrewFrame(key, {
        seated: isSeatedPose,
        walking,
        deskId: ag.bp.deskId,
        stride: cycle.frame,
        carrying: ag.carryingLaptop,
        faceFront,
      });
      flipX = isSeatedPose ? !!seat?.mirrorPose : crewFrameFlip(spriteKey, ag.facingLeft);
      bob = isSeatedPose
        ? Math.sin(ag.typingClock * 1.6) * (targetH * 0.004)
        : walking
          ? cycle.lift * targetH * 0.014
          : 0;
      return { spriteKey, flipX, bob, isSeatedPose };
    }
    if (isSeatedPose) {
      if (ag.bp.spriteKey === 'anchor') {
        // Anchor faces the camera directly; type-1/type-2 droop head & eyelids like nodding off.
        // Keep upright alert type-0 posture with subtle breathing/typing rhythm and rare brief keyboard glance.
        const cycle = Math.floor(ag.typingClock * 0.75) % 16;
        spriteKey = cycle === 15 ? 'anchor-type-1' : 'anchor-type-0';
        bob = Math.sin(ag.typingClock * 1.6) * (targetH * 0.004);
      } else {
        const isBusy = ag.drives.workIntensity > 68 || ag.seatedInBoardroom;
        const phase = Math.floor(ag.typingClock) % (isBusy ? 4 : 3);
        const tIdx = isBusy ? (phase === 0 || phase === 2 ? 2 : 1) : phase === 1 ? 1 : 0;
        spriteKey = `${ag.bp.spriteKey}-type-${tIdx}`;
      }
      flipX = false; // Exact seated angle matches both exec-suite AND boardroom chairs!
    } else if (ag.activity === 'WALKING') {
      const cycle = walkCycle(key, ag.strideDist);
      const gait = key === 'anchor' ? anchorGaitFrame(ag.strideDist, ag.carryingLaptop, spriteReady) : null;
      spriteKey = gait ?? (ag.carryingLaptop ? `${key}-carry` : `${key}-walk-${cycle.frame}`);
      flipX = ag.facingLeft;
      bob = cycle.lift * targetH * 0.014;
    } else {
      spriteKey = ag.carryingLaptop ? `${ag.bp.spriteKey}-carry` : `${ag.bp.spriteKey}-walk-1`;
      flipX = ag.facingLeft;
    }
    return { spriteKey, flipX, bob, isSeatedPose };
  }

  /**
   * Renders CEO Anchor's full connected upper body, sleeves, wrists & typing hands strictly
   * IN FRONT OF his walnut desk occlusion (depthV 0.499 > ceo-desk 0.495) along his natural
   * forearm underside while keeping his lap/legs hidden behind the desk and clipping ONLY
   * the upright back face of his silver laptop screen lid when the laptop is present.
   */
  function renderCeoHandsOverDesk(
    ag: SimExecutiveAgent,
    rect: StageRect,
    lighting: SceneLightingState,
    inBoardroom = false
  ) {
    const targetH = getEffectiveAgentHeight(ag, rect);
    const { spriteKey, bob } = resolveExecutivePose(ag, targetH);
    const sp = sprites.get(spriteKey);
    if (!sp || !sp.complete || sp.naturalWidth <= 0) return;

    const sx = rect.ox + ag.u * rect.drawW;
    const sy = rect.oy + ag.v * rect.drawH;
    const drawW = targetH * (sp.naturalWidth / sp.naturalHeight);
    const leftX = sx - drawW * 0.5;
    const topY = sy - bob - targetH;

    ctx.save();
    // Clip out ONLY the upright back face of the silver laptop lid when Anchor's laptop is present
    const laptop = inBoardroom ? getAgentBoardroomSeat(ag).laptopUV : null;
    const lidPoly = laptop ? BOARDROOM_CEO_LAPTOP_LID_POLY.map(p => ({
      u: p.u + laptop.u1 - BOARDROOM_TABLE_LAPTOP_UVS.ceo.u1,
      v: p.v + laptop.v1 - BOARDROOM_TABLE_LAPTOP_UVS.ceo.v1,
    })) : CEO_LAPTOP_LID_POLY;
    if (inBoardroom || ag.deskState !== 'nolaptop') {
      ctx.beginPath();
      ctx.rect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      lidPoly.forEach((p, idx) => {
        const px = rect.ox + p.u * rect.drawW;
        const py = rect.oy + p.v * rect.drawH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.clip('evenodd');
    }

    // Soft grounded tabletop shadow beneath Anchor's hands & forearms
    const [sr, sg, sb] = lighting.shadowRgb;
    ctx.save();
    ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${Math.min(0.24, lighting.laptopShadowOpacity * 0.6)})`;
    ctx.beginPath();
    ctx.ellipse(
      leftX + drawW * 0.56,
      topY + targetH * (inBoardroom ? 0.508 : 0.520),
      drawW * 0.14,
      targetH * 0.014,
      inBoardroom ? 0.36 : -0.08,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();

    // Clip Anchor's upper body + sleeves + typing hands over the desk/table while keeping
    // his lower jacket skirt & lap cleanly occluded behind the desk/table bevel!
    ctx.beginPath();
    if (inBoardroom && isCrewSpriteKey(ag.bp.spriteKey)) {
      // The crew typing pose reaches farther down on the keyboard side.
      ctx.moveTo(leftX, topY);
      ctx.lineTo(leftX + drawW, topY);
      ctx.lineTo(leftX + drawW, topY + targetH * 0.48);
      ctx.lineTo(leftX + drawW * 0.69, topY + targetH * 0.556);
      ctx.lineTo(leftX + drawW * 0.39, topY + targetH * 0.54);
      ctx.lineTo(leftX, topY + targetH * 0.53);
    } else if (inBoardroom) {
      // Follow the isometric diagonal back-edge of the travertine conference table cleanly,
      // dipping smoothly around his typing forearms & left hand onto the keyboard deck!
      ctx.moveTo(leftX - 2, topY - 2);
      ctx.lineTo(leftX + drawW + 2, topY - 2);
      ctx.lineTo(leftX + drawW + 2, topY + targetH * 0.505);
      ctx.lineTo(leftX + drawW * 0.80, topY + targetH * 0.510);
      ctx.lineTo(leftX + drawW * 0.64, topY + targetH * 0.528);
      ctx.lineTo(leftX + drawW * 0.45, topY + targetH * 0.516);
      ctx.lineTo(leftX + drawW * 0.30, topY + targetH * 0.488);
      ctx.lineTo(leftX - 2, topY + targetH * 0.460);
    } else {
      ctx.moveTo(leftX - 2, topY - 2);
      ctx.lineTo(leftX + drawW + 2, topY - 2);
      ctx.lineTo(leftX + drawW + 2, topY + targetH * 0.524);
      ctx.lineTo(leftX + drawW * 0.72, topY + targetH * 0.524);
      ctx.lineTo(leftX + drawW * 0.56, topY + targetH * 0.518);
      ctx.lineTo(leftX + drawW * 0.43, topY + targetH * 0.506);
      ctx.lineTo(leftX + drawW * 0.34, topY + targetH * 0.508);
      ctx.lineTo(leftX - 2, topY + targetH * 0.508);
    }
    ctx.closePath();
    ctx.clip();

    drawRelitExecutiveSprite({
      ctx,
      spriteImg: sp,
      leftX,
      topY,
      drawW,
      targetH,
      flipX: false,
      lighting,
      deskLampLit: !inBoardroom && (ag.deskLampActive || st.lightsMode === 'on'),
      boardroomOledLit: inBoardroom && st.boardroomOledAlpha > 0.3,
    });
    ctx.restore();
  }

  function renderExecutiveSprite(
    ag: SimExecutiveAgent,
    rect: StageRect,
    lighting: SceneLightingState,
    floorClipPolys: readonly (readonly UVPoint[])[]
  ) {
    const sx = rect.ox + ag.u * rect.drawW;
    const sy = rect.oy + ag.v * rect.drawH;
    const targetH = getEffectiveAgentHeight(ag, rect);
    const { spriteKey, flipX, bob, isSeatedPose } = resolveExecutivePose(ag, targetH);

    const sp = sprites.get(spriteKey);
    const drawW = sp && sp.complete && sp.naturalWidth > 0 ? targetH * (sp.naturalWidth / sp.naturalHeight) : targetH * 0.52;

    renderDynamicCharacterShadow({
      ctx,
      spriteKey,
      spriteImg: sp,
      sx,
      sy,
      drawW,
      targetH,
      flipX,
      isSeatedPose,
      roomId: st.activeRoomId,
      actorSpriteGroup: shadowGroupFor(ag.bp.spriteKey, ag.bp.deskId),
      lighting,
      rect,
      floorClipPolys,
    });

    if (st.selectedId === ag.bp.id || st.followActorId === ag.bp.id) {
      ctx.save();
      ctx.strokeStyle = st.followActorId === ag.bp.id ? '#4ADE80' : '#D6B889';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(sx, sy - 2, targetH * 0.28, targetH * 0.105, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (sp && sp.complete && sp.naturalWidth > 0) {
      drawRelitExecutiveSprite({
        ctx,
        spriteImg: sp,
        spriteKey,
        leftX: sx - drawW * 0.5,
        // Keep the foot baseline fixed throughout the passing pose.
        topY: sy - bob - targetH,
        drawW,
        targetH: ag.activity === 'WALKING' ? targetH + bob : targetH,
        flipX,
        lighting,
        deskLampLit: st.activeRoomId === 'exec-suite' && isSeatedPose && (ag.deskLampActive || st.lightsMode === 'on'),
        boardroomOledLit: st.activeRoomId === 'boardroom-suite' && st.boardroomOledAlpha > 0.3,
      });

      if (ag.carryingCoffee && !isSeatedPose) {
        const mugX = sx + (ag.facingLeft ? -drawW * 0.3 : drawW * 0.3);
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
  }

  function renderInteractivePortalPill(rect: StageRect, isNoirDom: boolean, vpW: number) {
    const targetRoom: RoomId = st.activeRoomId === 'exec-suite' ? 'boardroom-suite' : 'exec-suite';
    const targetCount = agents.filter((a) => a.roomId === targetRoom).length;
    const label =
      st.activeRoomId === 'exec-suite'
        ? `대회의실 이동 →${targetCount > 0 ? ` (${targetCount})` : ''}`
        : `← 임원실 복귀${targetCount > 0 ? ` (${targetCount})` : ''}`;
    const uiScale = vpW < 520 ? 0.8 : 1.0;
    const px = rect.ox + 0.326 * rect.drawW;
    const py = rect.oy + 0.848 * rect.drawH;

    ctx.save();
    ctx.font = `600 ${Math.round(11 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
    const tw = ctx.measureText(label).width + 20 * uiScale;
    const bh = 23 * uiScale;
    const rx = px - tw * 0.5;
    const ry = py - bh * 0.5;

    st.portalHitBox = { x: rx, y: ry, w: tw, h: bh, targetRoomId: targetRoom };

    ctx.fillStyle = isNoirDom ? 'rgba(18, 20, 25, 0.90)' : 'rgba(255, 255, 255, 0.94)';
    ctx.strokeStyle = targetCount > 0 ? 'rgba(74, 222, 128, 0.78)' : 'rgba(214, 184, 137, 0.65)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(rx, ry, tw, bh, bh * 0.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isNoirDom ? '#F4F4F5' : '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px, py + 0.5);
    ctx.restore();
  }

  return { renderWindowWeather, renderSolarShafts, renderDeskScreenAndSteamForAgent, getEffectiveAgentHeight, renderCeoHandsOverDesk, renderExecutiveSprite, renderInteractivePortalPill };
}
