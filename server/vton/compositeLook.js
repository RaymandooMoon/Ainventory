// Composite look prompt assembly (multi-garment try-on request parts).
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import { FOOTWEAR_PAIR_SYMMETRY_LOCK, selectOptimalStudioKeyHex } from '../../src/services/weatherPromptBuilder.ts';
import { resolveBagCarryAnatomy } from '../../src/services/vtonQualityControl.ts';
import { buildSaggingVtonDirective, classifyUnderwearProfile, evaluateUnderwearOuterInteraction } from '../../src/shared/underwearStylingEngine.js';
import { buildTopTuckPromptDirectives } from '../../src/shared/topTuckMode.js';
import { buildGarmentFitDirective } from '../vtonBodyFitDirective.js';
import {
  ANATOMICAL_SLOT_PLACEMENT_DIRECTIVES,
  DEFAULT_ISO_VIEW_ANGLE,
  PROMPT_SLOT_ORDER,
  STANDALONE_TOP_PLACEMENT_DIRECTIVE,
  TURNAROUND_ANGLES,
} from './constants.js';
import {
  NECKLINE_PROMPT_DESCRIPTIONS,
  appendPortraitParts,
  buildBaseModelParts,
  buildEditorialStyleAndBodyPrompt,
  isResolvedSwimwearItem,
  resolveGarmentNeckline,
} from './promptParts.js';
import { buildServerPoseBlueprintPart } from './guideImages.js';
import { normalizeVtonProfile } from './profile.js';

export function buildCompositeLookParts(profile, resolvedSlots, options = {}) {
  const nativeAlpha = Boolean(options?.nativeAlpha);
  const lowResBlueprint = Boolean(options?.lowResBlueprint);
  const equippedKeys = PROMPT_SLOT_ORDER.filter((slot) => Boolean(resolvedSlots[slot]));
  if (equippedKeys.length === 0) {
    return buildBaseModelParts(profile, { nativeAlpha, lowResBlueprint });
  }

  const equippedColorInputs = equippedKeys.map((slot) => {
    const item = resolvedSlots[slot];
    return {
      slot,
      category: item?.category ?? null,
      colorHex: item?.colorHex ?? null,
      colorName: item?.colorName ?? null,
      name: item?.name ?? null,
    };
  });
  const backdropHex = selectOptimalStudioKeyHex(equippedColorInputs);

  const hasEquippedUmbrella = Boolean(resolvedSlots.acc_umbrella);
  const equippedBagItem =
    equippedKeys
      .map((slot) => resolvedSlots[slot])
      .find((item) => Boolean(item?.isBag)) ||
    resolvedSlots.accessory ||
    null;
  const hasEquippedBag = Boolean(equippedBagItem);
  const activeBagSpec = hasEquippedBag
    ? {
        hasStrap: equippedBagItem?.hasStrap ?? true,
        bagCarryStyle: equippedBagItem?.bagCarryStyle ?? 'shoulder',
      }
    : null;
  const bagAnatomy = resolveBagCarryAnatomy(profile.dominantHand, activeBagSpec);
  const effectiveWeather = profile.weatherMood?.effectiveWeather || 'clear';
  const parts = [
    {
      text: buildEditorialStyleAndBodyPrompt(
        profile,
        hasEquippedUmbrella,
        backdropHex,
        hasEquippedBag,
        activeBagSpec,
        { nativeAlpha }
      ),
    },
    { text: buildGarmentFitDirective(profile, resolvedSlots, equippedKeys) },
  ];
  const canonicalBagAngle =
    profile.viewAngleDeg === -135
      ? 225
      : profile.viewAngleDeg === -90
        ? 270
        : profile.viewAngleDeg === -45
          ? 315
          : TURNAROUND_ANGLES.includes(profile.viewAngleDeg)
            ? profile.viewAngleDeg
            : 0;
  const isSingleRearAngle =
    !profile.turnaroundSheet &&
    (canonicalBagAngle === 135 ||
      canonicalBagAngle === 180 ||
      canonicalBagAngle === 225);

  const precheckSaggingDirective = buildSaggingVtonDirective({
    saggingFit: Boolean(profile.saggingFit),
    bottom: resolvedSlots.bottom || null,
    underwear: resolvedSlots.underwear || null,
  });
  const isSaggingActive = Boolean(precheckSaggingDirective);
  const topTuckDirectives = buildTopTuckPromptDirectives(profile.topTuckMode, {
    slots: resolvedSlots,
    topItem: resolvedSlots.top || resolvedSlots.top_mid || null,
    bottomItem: resolvedSlots.bottom || null,
    saggingFit: isSaggingActive,
  });

  if (!profile.turnaroundSheet && profile.masterAnchorPart && profile.viewAngleDeg !== 0) {
    const bagLockForAngle = hasEquippedBag
      ? ` BAG SCREEN-SIDE & HAND-ROLE LOCK FOR ${canonicalBagAngle}°: ${bagAnatomy.perAngleScreenPrompt[canonicalBagAngle]} ${bagAnatomy.dualHandRolePrompt}`
      : '';
    const saggingAngleLock = isSaggingActive
      ? isSingleRearAngle
        ? ` DEEP SAGGING REAR-VIEW CONTINUITY LOCK FOR ${canonicalBagAngle}°: Preserve the EXACT v3 hip-hop sagging silhouette from the front anchor — keep the normal-length top's rear bottom hem 100% FLAT, STRAIGHT, AND UNGATHERED at hip-bone/wrist level (never cropped up at ribs, never bunched/rolled), clearly expose the bright contrast elastic underwear waistband + tall 10–14cm upper boxer seat across the upper buttocks, drop the pants waistband LOW down at knuckle height across the LOWER BUTTOCKS, place the rear pockets conspicuously LOW near the upper hamstrings with a wide baggy drop-crotch hanging below the fingertips, and keep heavy stacked fabric folds pooling over the footwear heels.`
        : ` DEEP SAGGING ANGLE CONTINUITY LOCK FOR ${canonicalBagAngle}°: Keep the normal-length top's bottom hem 100% FLAT, STRAIGHT, AND UNGATHERED at hip-bone/wrist level (never cropped at stomach, never rolled/cinched), preserve the low-hip contrast elastic underwear waistband + tall 10–14cm exposed boxer body from wrist to knuckle level, deeply low-slung baggy pants waistband dropped down to knuckle/upper-thigh level, extreme deep drop-crotch hanging below fingertips near mid-thigh, wide slouchy baggy legs, and heavy ankle stacking over the footwear.`
      : '';
    const topTuckAngleLock = topTuckDirectives ? ` ${topTuckDirectives.angleLock}` : '';
    const rearLockWarning = isSingleRearAngle
      ? ' ABSOLUTE REAR-VIEW ORIENTATION LOCK: The model MUST be turned STRICTLY AWAY from the camera showing ONLY the BACK of their head/hair, BACK of their coat/shoulders, and BACK of their trousers/heels. STRICTLY ZERO front face, ZERO eyes, ZERO nose/mouth facing camera, ZERO front shirt/chest buttons!'
      : canonicalBagAngle === 45 || canonicalBagAngle === 315
        ? ` ABSOLUTE FULL-BODY ${canonicalBagAngle}° QUARTER-TURN & IMAGE-BORDER DIRECTION LOCK: Rotate the ENTIRE SKELETON (head, nose, shoulders, chest/coat front, pelvis, legs, and BOTH shoe toes) a full 45° diagonally so the nose, chest, and BOTH shoe toes point unmistakably toward the ${canonicalBagAngle === 45 ? 'RIGHT BORDER OF THE PHOTO (-> 3 o’clock, NEVER toward the left border!)' : 'LEFT BORDER OF THE PHOTO (<- 9 o’clock, NEVER toward the right border!)'} — DO NOT copy flat 0° shoulders and DO NOT flip left/right!`
        : '';
    parts.push({
      text: `[MASTER CHARACTER & OUTFIT ANCHOR — 0° FRONT VIEW ATTACHED IMMEDIATELY BELOW]:
THIS ATTACHED IMAGE IS THE EXACT MASTER 0° FRONT CHARACTER & OUTFIT. Rotate THIS EXACT SAME person to the requested ${canonicalBagAngle}° camera angle while preserving 100% identical hairstyle/hair color, skin tone, body proportions, exact coat/top/bottom/shoes colors, exact top neckline/collar cut, and fabric textures, and exact anatomical side/carry-style of every bag, watch, and accessory.${bagLockForAngle}${saggingAngleLock}${topTuckAngleLock}${rearLockWarning}`,
    });
    parts.push({
      inlineData: {
        mimeType: profile.masterAnchorPart.mimeType,
        data: profile.masterAnchorPart.base64Data,
      },
    });
  }

  if (!profile.turnaroundSheet && profile.secondaryAnchorPart && profile.viewAngleDeg !== 0) {
    const secAngle = profile.secondaryAnchorAngleDeg;
    const isBackAnchor = secAngle === 180 || secAngle === 135;
    const secLabel = Number.isFinite(secAngle) ? `${secAngle}°` : 'ADJACENT';
    parts.push({
      text: `[SECONDARY SEQUENTIAL ANGLE ANCHOR — ${secLabel} VIEW ATTACHED IMMEDIATELY BELOW]:
THIS ATTACHED IMAGE IS THE ALREADY-VERIFIED ${secLabel} VIEW OF THIS EXACT SAME PERSON AND OUTFIT. ${
        isBackAnchor && isSingleRearAngle
          ? `Use THIS ${secLabel} rear view directly as your primary reference for the back of the head/hair, rear coat seam, trousers, heels, and exact bag hand/side while rotating smoothly to ${canonicalBagAngle}° — NEVER revert to a front face!`
          : `Maintain seamless 3D continuity from this ${secLabel} view as the camera rotates smoothly to ${canonicalBagAngle}° without switching bag hands, changing coat length, or altering silhouette.`
      }`,
    });
    parts.push({
      inlineData: {
        mimeType: profile.secondaryAnchorPart.mimeType,
        data: profile.secondaryAnchorPart.base64Data,
      },
    });
  }

  const is4x2TurnaroundSheet =
    Boolean(profile.turnaroundSheet) && profile.turnaroundLayout !== 'turnaround_3x2';
  const poseBlueprintPart = is4x2TurnaroundSheet ? buildServerPoseBlueprintPart(profile) : null;
  if (poseBlueprintPart) {
    parts.push({
      text: '[IMAGE 1 — 8-ANGLE 4x2 POSE, FACING & SCALE BLUEPRINT ONLY]: Copy the exact 4-column × 2-row grid spacing, equal full-body head-to-shoe scale, natural straight-arms-down fashion lookbook standing posture (both arms hanging vertically straight down flush against the sides of the torso and outer thighs, palms turned inward, relaxed closed fingers — ZERO A-pose outward arm flare, ZERO splayed open hands), and exact head/nose/foot facing direction of every cell from Image 1. Discard the neutral grey mannequin appearance completely and render the target character wearing the attached garment references. Never copy the mannequin\'s body width, height, waist or limb thickness — the body build comes only from the BODY-TYPE PRIORITY block.',
    });
    parts.push({
      inlineData: poseBlueprintPart,
      ...(lowResBlueprint ? { mediaResolution: { level: 'MEDIA_RESOLUTION_LOW' } } : {}),
    });
  }

  const isFarOccludedSingleAngleBag =
    hasEquippedBag &&
    !profile.turnaroundSheet &&
    bagAnatomy.perAngleScreenSide[canonicalBagAngle] === 'far-occluded';

  if (hasEquippedBag && !poseBlueprintPart) {
    if (isFarOccludedSingleAngleBag) {
      parts.push({
        text: `[FAR-OCCLUDED SIDE PROFILE BAG RULE FOR ${canonicalBagAngle}° — has_strap=${bagAnatomy.hasStrap}, carry_style=${bagAnatomy.bagCarryStyle}, dominant_hand=${bagAnatomy.dominantHand}]: ${bagAnatomy.perAngleScreenPrompt[canonicalBagAngle]} Because the camera is looking at the wearer's FREE ${bagAnatomy.freeSide.toUpperCase()} side, keep the foreground ${bagAnatomy.freeSide.toUpperCase()} shoulder and arm 100% empty and unobstructed (ZERO strap or handle on the foreground shoulder/arm; the bag remains mostly occluded behind the torso on the far ${bagAnatomy.carrySide.toUpperCase()} side).`,
      });
    } else {
      const singleAngleBagNote = !profile.turnaroundSheet
        ? ` EXACT BAG POSITION FOR THIS ${canonicalBagAngle}° VIEW: ${bagAnatomy.perAngleScreenPrompt[canonicalBagAngle]}`
        : '';
      parts.push({
        text: `[BAG & HAND-ROLE SPATIAL LOCK — has_strap=${bagAnatomy.hasStrap}, carry_style=${bagAnatomy.bagCarryStyle}, dominant_hand=${bagAnatomy.dominantHand}]: ${bagAnatomy.dualHandRolePrompt}${singleAngleBagNote} Hold/wear ONLY the natural realistic bag cleanly beside the body — NEVER tuck the bag under the armpit, NEVER invent a strap when has_strap=false, and render STRICTLY ZERO studio props, ZERO colored backdrop boxes/boards/plinths, and ZERO rectangular panels behind or beside the bag or legs (${
          nativeAlpha
            ? 'keep the entire background around the bag 100% transparent alpha'
            : `keep the entire background around the bag 100% flat uniform ${backdropHex}`
        }).`,
      });
    }
  }
  appendPortraitParts(parts, profile);

  const onepieceItem = resolvedSlots.onepiece || resolvedSlots.dress || null;
  const hasOnepiece = Boolean(onepieceItem);
  const isSwimwearOnepiece = isResolvedSwimwearItem(onepieceItem);
  const hasTop = Boolean(resolvedSlots.top);
  const hasTopMid = Boolean(resolvedSlots.top_mid);
  const hasBottom = Boolean(resolvedSlots.bottom);
  const hasOuterMid = Boolean(resolvedSlots.outer_mid);
  const hasOuter = Boolean(resolvedSlots.outer);
  const hasAnyOuter = hasOuter || hasOuterMid;
  const hasAnyTop = hasTop || hasTopMid;
  const hasUnderwearTop = Boolean(resolvedSlots.underwear_top);
  const hasUnderwearBottom = Boolean(resolvedSlots.underwear);
  const hasAnyUnderwear = hasUnderwearTop || hasUnderwearBottom;
  const isFullUnderwearSet =
    hasUnderwearBottom &&
    /세트|브라렛.*브리프|set|bralette.*brief/i.test(String(resolvedSlots.underwear?.name || ''));
  const isUnderwearLookbookMode =
    hasAnyUnderwear && !hasAnyOuter && !hasAnyTop && !hasBottom && !hasOnepiece;
  const hasShoes = Boolean(resolvedSlots.shoes);
  const hasLeftRightAsymmetry =
    Boolean(resolvedSlots.acc_hand_left && resolvedSlots.acc_hand_right) ||
    Boolean(resolvedSlots.acc_wrist_left && resolvedSlots.acc_wrist_right) ||
    Boolean(resolvedSlots.jwl_ear_left && resolvedSlots.jwl_ear_right) ||
    Boolean(resolvedSlots.jwl_wrist_left && resolvedSlots.jwl_wrist_right) ||
    Boolean(resolvedSlots.jwl_ring_left && resolvedSlots.jwl_ring_right);
  const viewScopeText = profile.turnaroundSheet
    ? profile.turnaroundLayout === 'turnaround_3x2'
      ? 'ALL 6 TURNAROUND VIEWS (3x2 grid: 0° Front, 45° Quarter, 90° Side on Top Row; 135° Back-Right, 180° Back, 225° Back-Left on Bottom Row — ONE solitary person per panel)'
      : 'ALL 8 TURNAROUND VIEWS (4x2 grid: 0° Front, 45° Front-Right, 90° Right Side, 135° Back-Right on Top Row; 180° Back, 225° Back-Left, 270° Left Side, 315° Front-Left on Bottom Row — ONE solitary person per panel)'
    : `${profile.viewAngleDeg ?? DEFAULT_ISO_VIEW_ANGLE}° VIEW`;

  const layeringRules = [
    `[OUTFIT LAYERING, MULTI-PART ACCESSORIES/JEWELRY & REAL PHOTO FIDELITY — ${viewScopeText}]:`,
    '- Dress the model in ALL of the equipped garments, body-part accessories, and fine jewelry items attached below simultaneously, reproducing each attached photograph\'s exact cut, material sheen (leather, fabric, wool, cashmere, 18K yellow gold, 925 sterling silver, bronze/copper, pearl/platinum), construction details, and exact hex color.',
    '- GARMENT LOGO, EMBLEM & PRINT FIDELITY LOCK: Faithfully preserve every printed, woven, embossed, or embroidered brand logo, wordmark, monogram, emblem, crest, and graphic detail that actually appears ON each attached garment, shoe, hat, or bag reference photo — render them sharply in their exact position, scale, and color without erasing or smoothing them out.',
    `- ${FOOTWEAR_PAIR_SYMMETRY_LOCK}`,
    effectiveWeather === 'rain' && !hasEquippedUmbrella
      ? '- Render ONLY the equipped garments listed below plus a clean neutral minimal WIDE-OPEN overhead rain umbrella held high above the head tilted ~15° backward so face and outfit remain 100% visible (NEVER closed/folded).'
      : '- Render ONLY the equipped items listed below — NEVER hallucinate unequipped coats, hats, or residual items.',
  ];

  if (hasLeftRightAsymmetry) {
    layeringRules.push(
      '- ASYMMETRIC LEFT/RIGHT BODY-PART STYLING ACTIVE: Respect anatomical LEFT vs. RIGHT placement strictly (wearer\'s LEFT side vs. wearer\'s RIGHT side) when different gloves, watches, bracelets, rings, or earrings are equipped on opposite sides!'
    );
  }

  if (hasTop && (hasTopMid || hasOuterMid || hasOuter)) {
    const innerTopNeckline = resolveGarmentNeckline(resolvedSlots.top, 'top');
    layeringRules.push(
      `- INNER TOP NECKLINE PRESERVATION: Keep the inner top's EXACT neckline shape from its reference photo${
        innerTopNeckline === 'crew'
          ? ' (strictly preserve the horizontal rounded crew-neck curve across the upper chest/collarbone underneath any open cardigan, blazer, or coat — NEVER morph a round crew-neck into a V-neck to match outer lapels)'
          : ' (preserve round crew-neck vs V-neck vs collar geometry faithfully — NEVER convert a round crew-neck into a V-neck underneath an open cardigan, blazer, or coat)'
      }.`
    );
  }
  if (hasTop && hasTopMid) {
    layeringRules.push(
      '- Layer the mid-layer cardigan/vest/knit cleanly OVER the inner base top so the inner collar, cuffs, and hem remain naturally visible underneath.'
    );
  }
  if (hasOuterMid && (hasAnyTop || hasOnepiece || hasOuter)) {
    const outerMidItem = resolvedSlots.outer_mid;
    layeringRules.push(
      `- Layer the ${outerMidItem.colorName} mid-layer ${outerMidItem.subcategory || 'jacket'} cleanly OVER the inner top/knit with relaxed open front draping so inner collar and cardigan depth remain legible.${
        hasOuter
          ? ` INNER MID-LAYER ONLY RULE: Because the outermost ${resolvedSlots.outer.colorName} ${resolvedSlots.outer.subcategory || 'coat'} is worn OUTSIDE this mid-layer, this ${outerMidItem.colorName} mid-layer jacket MUST ONLY peek slightly along the open front chest lapels in front/quarter views (0°, 45°, 315°) — NEVER let this shorter mid-layer jacket replace or morph the outer coat on 90°/135°/180°/225°/270°/315° views, and NEVER change the outer coat's hem length or hood color!`
          : ''
      }`
    );
  }
  if (hasOuter) {
    const outerItem = resolvedSlots.outer;
    layeringRules.push(
      `- CRITICAL OUTERMOST COAT HEM-LENGTH & 8-CELL SILHOUETTE INVARIANCE LOCK: Render the outermost ${outerItem.colorName} ${outerItem.fabric} ${outerItem.subcategory || 'coat'} (${outerItem.name}) with 100% IDENTICAL silhouette, EXACT SAME HEM LENGTH (e.g., if it is a long coat/parka reaching mid-thigh or knee in 0° Front, it MUST remain that exact long mid-thigh/knee hem length across ALL views — NEVER shrink or swap it into a short waist-length ribbed bomber jacket in 90°/135°/180°/225°/270°/315°!), EXACT SAME hood/collar color, and uniform ${outerItem.colorName} outer fabric on BOTH sleeves, BOTH shoulders, front panels, and full back across EVERY view (${viewScopeText}).`
    );
  } else if (!hasAnyOuter && !hasTopMid && (hasTop || hasOnepiece) && !isUnderwearLookbookMode) {
    const soleUpperItem = resolvedSlots.top || onepieceItem;
    const rawUpperDesc = soleUpperItem
      ? `${soleUpperItem.colorName} ${soleUpperItem.subcategory || soleUpperItem.category}`.trim()
      : 'equipped top';
    const soleUpperDesc = rawUpperDesc.replace(/[\r\n\t]+/g, ' ').slice(0, 60) || 'equipped top';
    const upperIdentity = `${soleUpperItem?.subcategory || ''} ${soleUpperItem?.name || ''}`.toLowerCase();
    const forbiddenOuterTokens = ['NO jacket', 'NO blazer', 'NO suit coat', 'NO coat'];
    if (!/(?:cardigan|가디건)/.test(upperIdentity)) forbiddenOuterTokens.push('NO cardigan');
    if (!/(?:vest|베스트|조끼)/.test(upperIdentity)) forbiddenOuterTokens.push('NO vest');
    if (!/(?:hoodie|sweatshirt|후드)/.test(upperIdentity)) forbiddenOuterTokens.push('NO hoodie');
    const forbiddenListText = forbiddenOuterTokens.join(', ');
    layeringRules.push(
      `- STRICT NO-OUTERWEAR & EXACT EQUIPPED ITEM-COUNT LOCK (ZERO OUTERWEAR EQUIPPED — equipped count: ${equippedKeys.length}): ${forbiddenListText}, and NO unequipped extra layer is equipped! Even if the weather mood or ambient temperature feels cool, NEVER hallucinate, drape, or invent ANY jacket, blazer, suit coat, or outer layer over the ${soleUpperDesc}. Keep BOTH shoulders, full sleeves, chest, and back of the ${soleUpperDesc} 100% uncovered and directly visible across EVERY view (${viewScopeText}).`
    );
  } else if (!hasAnyOuter && hasTopMid && !isUnderwearLookbookMode) {
    const midDesc = `${resolvedSlots.top_mid.colorName} ${resolvedSlots.top_mid.subcategory || 'knit'}`
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 60);
    layeringRules.push(
      `- STRICT NO-OUTERWEAR LOCK (ZERO COAT/BLAZER EQUIPPED — equipped count: ${equippedKeys.length}): The mid-layer ${midDesc} is the OUTERMOST upper garment — NEVER hallucinate or add an unequipped jacket, blazer, or overcoat on top of it across EVERY view (${viewScopeText}).`
    );
  }
  if (is4x2TurnaroundSheet) {
    layeringRules.push(
      '- CROSS-CELL MASTER CONSISTENCY LOCK: Treat [Row 1, Col 1 — 0° Direct Front] as the strict ground-truth outfit blueprint for ALL 8 cells. Every single cell (45°, 90°, 135°, 180°, 225°, 270°, 315°) MUST preserve 100% identical coat/top hem length, identical top neckline cut, identical hood color, identical scarf/collar drape, identical trouser cut/pockets, and identical bag strap direction without morphing any garment between Top Row and Bottom Row!'
    );
  }
  if (hasEquippedUmbrella || effectiveWeather === 'rain') {
    layeringRules.push(
      nativeAlpha
        ? '- UMBRELLA UNDER-CANOPY NEGATIVE SPACE CUTOUT RULE: Keep the ENTIRE enclosed cavity underneath the open umbrella dome (between the canopy underside ribs, thin handle/shaft, crown/sides of the head, neck, and shoulders) 100% TRUE TRANSPARENT ALPHA (RGBA alpha=0) — ZERO grey sky haze, ZERO dark overhang fill, ZERO shadow gradient inside the canopy loop.'
        : `- UMBRELLA UNDER-CANOPY NEGATIVE SPACE CUTOUT RULE: Keep the ENTIRE enclosed cavity underneath the open umbrella dome (between the canopy underside ribs, thin handle/shaft, crown/sides of the head, neck, and shoulders) filled 100% with flat uniform solid (${backdropHex}) backdrop color so background removal keys cleanly through — ZERO grey sky haze, ZERO dark overhang fill, ZERO shadow gradient inside the canopy loop.`
    );
  }
  if (hasOnepiece && isSwimwearOnepiece) {
    if (hasBottom) {
      layeringRules.push(
        '- Layer the equipped BOTTOM naturally over the lower half of the RESORT/SWIMWEAR ONEPIECE while keeping the upper rashguard/swimwear visible.'
      );
    } else {
      layeringRules.push(
        '- Style the RESORT/SWIMWEAR ONEPIECE cleanly as a standalone summer resort lookbook outfit without adding extra trousers or an extra T-shirt over it.'
      );
    }
  } else if (hasOnepiece && !hasBottom) {
    layeringRules.push(
      '- Render the ONEPIECE / DRESS / JUMPSUIT as the complete primary silhouette without adding studio trousers underneath.'
    );
  }

  if (isUnderwearLookbookMode) {
    const isFemaleModel = profile.gender === 'female';
    const hasUpperCoverage = hasUnderwearTop || isFullUnderwearSet;
    const hasLowerCoverage = hasUnderwearBottom;
    const safeCatalogTone = profile.safeCatalogRetry
      ? 'STRICT MODEST LUXURY SWIMWEAR / ATHLEISURE-INTIMATES E-COMMERCE MANNEQUIN-GRADE STUDIO CATALOG FIT-CHECK (SKIMS / Calvin Klein / Zara Home editorial standard — 100% tasteful, clinical studio fit lighting, zero provocative posing, completely non-explicit).'
      : 'HIGH-FASHION INTIMATES / LINGERIE EDITORIAL STUDIO LOOKBOOK (SKIMS / Calvin Klein / luxury department-store e-commerce fit catalog — strictly tasteful, non-explicit, neutral standing catalog pose, clean soft studio lighting).';

    layeringRules.push(
      `- ${safeCatalogTone} Showcase the equipped intimates/underwear piece(s) directly as the complete standalone studio lookbook outfit — DO NOT cover them with an outer T-shirt, blouse, dress, or trousers.`
    );

    if (isFemaleModel) {
      if (!hasUpperCoverage) {
        const uwHex = String(resolvedSlots.underwear?.colorHex || '#1B1B1E');
        layeringRules.push(
          `- Because only lower intimates are equipped without an upper piece, pair with a clean minimal matte seamless studio bandeau bralette (${uwHex}) for tasteful, modest upper-torso coverage while showcasing the equipped lower piece cleanly as the hero item.`
        );
      }
      if (!hasLowerCoverage) {
        const uwTopHex = String(resolvedSlots.underwear_top?.colorHex || '#D8BDA8');
        layeringRules.push(
          `- Because only an upper innerwear/nubra piece is equipped without a lower piece, pair with clean minimal matte seamless studio high-cut briefs (${uwTopHex}) for tasteful, modest lower-body coverage while showcasing the equipped upper piece cleanly as the hero item.`
        );
      }
    } else {
      if (!hasLowerCoverage) {
        layeringRules.push(
          '- Because only an upper inner top is equipped without a lower piece, pair with clean minimal charcoal (#2B2B2E) fitted cotton boxer briefs.'
        );
      } else if (!hasUpperCoverage) {
        layeringRules.push(
          profile.safeCatalogRetry
            ? '- Pair the equipped menswear boxer/trunk with a clean minimal fitted off-white (#F2F1EC) sleeveless ribbed studio tank top for a tasteful menswear underwear catalog lookbook.'
            : '- Style the equipped menswear underwear as a clean Calvin Klein / luxury department-store menswear intimates studio catalog lookbook (paired cleanly with a minimal fitted neutral sleeveless ribbed inner tank or classic tasteful editorial studio presentation, strictly non-explicit).'
        );
      }
    }

    if (!hasShoes) {
      layeringRules.push(
        '- Since no shoes are equipped for this intimates lookbook, complete the full-body stance cleanly barefoot or in minimal neutral off-white (#EAE7E1) studio slides (do NOT add heavy outdoor sneakers).'
      );
    }
  } else {
    if (!hasAnyTop && !hasOnepiece) {
      layeringRules.push(
        isSaggingActive
          ? '- Since no top or onepiece is equipped while sagging fit is active, include a minimal neutral ecru (#EFECE6) boxy waist-length studio tee with a completely FLAT STRAIGHT ungathered bottom hem ending cleanly at the natural waist right ABOVE the exposed underwear waistband.'
          : '- Since no top or onepiece is equipped, include a minimal neutral ecru (#EFECE6) crew-neck studio inner tee.'
      );
    }
    if (!hasBottom && !hasOnepiece) {
      layeringRules.push(
        '- Since no bottom or onepiece is equipped, pair with clean neutral stone-taupe (#D8D3C8) straight tailored studio trousers.'
      );
    }
    if (!hasShoes) {
      layeringRules.push(
        isSwimwearOnepiece && !hasBottom && !hasOuter
          ? '- Since standalone resort swimwear is equipped without shoes, complete the stance with minimal neutral resort slides (#EAE7E1).'
          : '- Since no shoes are equipped, complete the full-body stance with minimal off-white (#EAE7E1) low-profile studio court sneakers.'
      );
    }
  }
  if (precheckSaggingDirective) {
    layeringRules.push(`- ${precheckSaggingDirective}`);
  }
  if (topTuckDirectives) {
    layeringRules.push(`- ${topTuckDirectives.globalRule}`);
  }

  const outerForUnderwearCheck =
    resolvedSlots.onepiece || resolvedSlots.dress || resolvedSlots.bottom || resolvedSlots.top || null;
  const underwearForOuterCheck = resolvedSlots.underwear || resolvedSlots.underwear_top || null;
  if (underwearForOuterCheck && outerForUnderwearCheck && !isUnderwearLookbookMode) {
    const underwearInteraction = evaluateUnderwearOuterInteraction({
      underwear: underwearForOuterCheck,
      outerGarment: outerForUnderwearCheck,
      gender: profile.gender,
    });
    if (underwearInteraction?.vtonDirective) {
      layeringRules.push(`- ${underwearInteraction.vtonDirective}`);
    }
  }
  if (hasAnyUnderwear && !isUnderwearLookbookMode && !isSaggingActive) {
    layeringRules.push(
      '- STRICT UNDERWEAR CONCEALMENT RULE (SAGGING OFF): The model is fully dressed in normal outerwear/top and trousers. Keep ALL underwear/undergarments 100% hidden underneath the outer clothes — NEVER expose an underwear waistband, elastic logo band, or boxer/briefs fabric between the sweatshirt/top hem and the pants waistband. Let the top hem meet or naturally overlap the pants waistband cleanly.'
    );
  }

  parts.push({ text: layeringRules.join('\n') });

  if (hasEquippedBag) {
    parts.push({
      text: is4x2TurnaroundSheet
        ? `[BAG CARRY & HANDEDNESS LOCK — has_strap=${bagAnatomy.hasStrap}, carry_style=${bagAnatomy.bagCarryStyle}, dominant_hand=${bagAnatomy.dominantHand}]: Keep the bag consistently on the wearer's ANATOMICAL ${bagAnatomy.carrySide.toUpperCase()} side across all 8 angles while keeping the wearer's ANATOMICAL ${bagAnatomy.freeSide.toUpperCase()} side free, matching each cell's [Bag: ...] note above.${
            profile.dominantHand === 'left' && bagAnatomy.bagCarryStyle !== 'backpack'
              ? ' [BAG ASSET MIRRORING ACTIVE]: Because the user profile handedness is set to LEFT-HANDED, mirror the attached bag reference asset horizontally onto the wearer\'s ANATOMICAL RIGHT side!'
              : ''
          }`
        : `[CRITICAL CROSS-ANGLE BAG SHOULDER, STRAP & HAND-ROLE LOCK]: ${bagAnatomy.crossAngleLockPrompt}${
            profile.dominantHand === 'left' && bagAnatomy.bagCarryStyle !== 'backpack'
              ? ' [BAG ASSET MIRRORING ACTIVE]: Because the user profile handedness is set to LEFT-HANDED, mirror the attached bag reference asset horizontally onto the wearer\'s RIGHT side!'
              : ''
          }`,
    });
  }
  for (const slot of equippedKeys) {
    // Prevent Gemini from exposing underwear waistbands between tops (e.g. sweatshirts) and pants
    // by omitting raw underwear garment references & packshot photos on normal dressed outfits.
    if ((slot === 'underwear' || slot === 'underwear_top') && !isUnderwearLookbookMode && !isSaggingActive) {
      continue;
    }
    const item = resolvedSlots[slot];
    let placementCue =
      item.isBag || slot === 'accessory'
        ? bagAnatomy.slotPrompt
        : slot === 'top' && !hasAnyOuter && !hasTopMid
          ? STANDALONE_TOP_PLACEMENT_DIRECTIVE
          : ANATOMICAL_SLOT_PLACEMENT_DIRECTIVES[slot] || '';
    if (isSaggingActive) {
      if (slot === 'underwear') {
        placementCue = `HERO EXPOSED SAGGING LAYER (DO NOT HIDE — LOW-HIP PLACEMENT): Worn LOW ON THE HIP BONES at WRIST-BONE height (5–7cm below the navel — NEVER hiked high onto the stomach!) so BOTH the full contrast elastic waistband (keeping any BRIGHT CRISP WHITE waistband & dark graphic chevron/stripe lines from the photo 100% pure white — NEVER greyed or darkened!) AND a tall 10cm–14cm vertical section of the main underwear knit/plaid body extend cleanly from WRIST height down to KNUCKLE height all the way around (0° front, 45°/315° quarter, 90°/270° side, AND 180° back) directly ABOVE the deeply low-slung sagging pants waistband.`;
      } else if (slot === 'bottom') {
        placementCue = `DEEP HIP-HOP SAGGING PANTS FIT OVERRIDE (TRANSFORM INTO EXTREME LOW-SLUNG BAGGY DROP-CROTCH): Pull these exact pants DRASTICALLY LOW down off the hips to KNUCKLE / UPPER-THIGH HEIGHT — pant waistband, drawstring, and top pockets sit across the LOWER PELVIS / TOP OF THIGHS in front and across the LOWER BUTTOCKS in back (leaving 10cm–14cm of exposed underwear cleanly above the pant waist!). Force an unmistakable EXTREME DROP-CROTCH hanging visibly BELOW THE FINGERTIPS near MID-THIGH, conspicuously low-sitting rear pockets near the upper hamstrings in rear views, WIDE OVERSIZED SLOUCHY BAGGY LEGS (do NOT render slim/tight legs even if the flat-lay photo looks straight!), and HEAVY STACKED / POOLED FABRIC FOLDS resting over the boots/sneakers.`;
      } else if (slot === 'top') {
        placementCue = `FLAT STRAIGHT-HEM STREETWEAR DRAPE (NORMAL RELAXED LENGTH — ZERO CROP-TOP, ZERO TUCK-INTO-UNDERWEAR, ZERO ROLL-UP): Keep this top at FULL NORMAL RELAXED STREETWEAR LENGTH covering the entire stomach/navel, ending cleanly at HIP-BONE / WRIST-BONE height with a 100% FLAT, STRAIGHT, LOOSE, CRISP, UNGATHERED horizontal bottom hem hanging 100% OUTSIDE in front of the underwear waistband with natural fabric thickness and a soft cast shadow falling downward — NEVER tuck the shirt/sweatshirt hem inside the underwear elastic waistband, NEVER let the underwear band wrap over the outside of the top hem, NEVER crop it short up at the ribs/elbows, and NEVER roll or curve the bottom edge inward! Keep the tall low-hip exposed underwear and deeply dropped baggy pants below 100% unobstructed across all views.`;
      } else if (slot === 'top_mid' || slot === 'outer_mid' || slot === 'outer') {
        placementCue = `${placementCue} Keep front cleanly unbuttoned/open with flat straight ungathered vertical hems (NEVER bunched/cinched) so the low-hip exposed sagging underwear and deeply low-slung baggy pants remain clearly legible.`;
      } else if (slot === 'acc_belt') {
        placementCue = `threaded through the DEEPLY LOW-SLUNG sagged pants waistband down at knuckle / upper-thigh height (well below the exposed underwear — NEVER at the natural waist)`;
      }
    } else if (topTuckDirectives) {
      if (slot === 'top' || slot === 'top_mid') {
        placementCue = `${placementCue ? `${placementCue} ` : ''}${topTuckDirectives.topPlacementCue}`;
      } else if (slot === 'bottom') {
        placementCue = `${placementCue ? `${placementCue} ` : ''}${topTuckDirectives.bottomPlacementCue}`;
      } else if (slot === 'outer' || slot === 'outer_mid') {
        placementCue = `${placementCue ? `${placementCue} ` : ''}${topTuckDirectives.outerPlacementCue}`;
      }
    }
    const mirrorNote = item.bagAssetMirrored
      ? ' Horizontally mirror this bag onto the wearer\'s anatomical RIGHT shoulder/hand.'
      : '';
    const farOccludedNote =
      (item.isBag || slot === 'accessory') && isFarOccludedSingleAngleBag
        ? ` NOTE FOR ${canonicalBagAngle}° SIDE PROFILE: This bag hangs on the wearer's FAR ${bagAnatomy.carrySide.toUpperCase()} side behind the body — keep the foreground ${bagAnatomy.freeSide.toUpperCase()} shoulder/arm completely empty and unobstructed.`
        : '';
    const detailCues = [];
    if (item.fit && !(isSaggingActive && slot === 'bottom')) detailCues.push(`${item.fit} fit`);
    if (item.textureFeel) detailCues.push(`${item.textureFeel} drape/handfeel`);
    const det = item.garmentDetails || {};
    if (det.waist_type === 'elastic') detailCues.push('full elastic waistband');
    else if (det.waist_type === 'semi_elastic') detailCues.push('clean front with back-elastic waistband');
    else if (det.waist_type === 'drawstring') detailCues.push('drawstring waist');
    if (det.belt_compatible === false) detailCues.push('NO belt loops, do NOT render a belt');
    if (det.rise && !(isSaggingActive && slot === 'bottom')) detailCues.push(`${det.rise} rise`);
    if (det.length_profile && !(isSaggingActive && (slot === 'bottom' || slot === 'top'))) {
      detailCues.push(`${det.length_profile} hem length`);
    }
    const itemNeckline = resolveGarmentNeckline(item, slot);
    const isUpperNecklineSlot =
      slot === 'top' || slot === 'top_mid' || slot === 'onepiece' || slot === 'dress';
    if (itemNeckline && NECKLINE_PROMPT_DESCRIPTIONS[itemNeckline]) {
      detailCues.push(`neckline: ${NECKLINE_PROMPT_DESCRIPTIONS[itemNeckline]}`);
    }
    if (det.sleeve_length) detailCues.push(`${det.sleeve_length} sleeves`);
    if (det.back_detail) detailCues.push(`back detail: ${det.back_detail}`);
    if (item.fitNote) detailCues.push(`personal wearing fit note: ${item.fitNote}`);
    const extraFitDirective = detailCues.length > 0 ? ` Construction & Fit: ${detailCues.join(', ')}.` : '';

    const garmentDesc = `${item.colorName} ${item.fabric} ${item.subcategory || item.category}`.trim();
    const specLine = `Garment reference (${item.category || slot}): ${garmentDesc}.${extraFitDirective}${placementCue ? ` Placement: ${placementCue}${mirrorNote}${farOccludedNote}` : ''}`;
    if (item.packshot) {
      let packshotDirective;
      if (isSaggingActive && slot === 'bottom') {
        packshotDirective = `${specLine} Reproduce the exact ${item.fabric} texture, ${item.colorName} color, cargo pockets, zippers, and hanging drawstrings from the reference photo immediately below, while DRAMATICALLY TRANSFORMING its wearing cut into the EXTREME LOW-SLUNG OVERSIZED BAGGY DROP-CROTCH SAGGING SILHOUETTE specified above (${viewScopeText}). Do NOT render any text or labels in the output image:`;
      } else if (slot === 'underwear_top') {
        const uwTopProfile = classifyUnderwearProfile(item);
        packshotDirective = uwTopProfile?.isNubra
          ? `${specLine} Reproduce the exact strapless backless adhesive silicone nubra design, matte ${item.colorName} (${item.colorHex || ''}) smooth contoured cups, and translucent center clasp from the reference photo immediately below (${viewScopeText}) — ZERO shoulder straps and ZERO back band, styled cleanly as a tasteful luxury intimates editorial catalog fit. Do NOT render any text or labels in the output image:`
          : `${specLine} Reproduce the exact ${item.fabric} texture, neckline, straps, and ${item.colorName} (${item.colorHex || ''}) color of this innerwear top from the reference photo immediately below (${viewScopeText}) in a clean tasteful editorial catalog fit. Do NOT render any text or labels in the output image:`;
      } else if (slot === 'underwear') {
        const uwProfile = classifyUnderwearProfile(item);
        if (isSaggingActive) {
          packshotDirective = `${specLine} Faithfully copy the EXACT TWO-TONE visual design from the reference photo immediately below (${viewScopeText}): preserve any BRIGHT CRISP WHITE contrast elastic waistband and its dark graphic stripes/chevrons at full bright contrast (NEVER dye a white waistband grey or black!), AND render the main boxer fabric body in its exact ${item.colorName} (${item.colorHex || ''}) color/plaid pattern. Do NOT render extraneous UI captions or watermarks:`;
        } else if (uwProfile?.isThong) {
          packshotDirective = `${specLine} Faithfully reproduce the exact sleek laser-cut seamless T-string / thong silhouette, smooth matte ${item.fabric} texture, and ${item.colorName} (${item.colorHex || ''}) color from the reference photo immediately below (${viewScopeText}) in a tasteful, non-explicit luxury e-commerce intimates studio catalog fit. Do NOT render any text or labels in the output image:`;
        } else if (isFullUnderwearSet) {
          packshotDirective = `${specLine} Faithfully reproduce BOTH pieces of this coordinated intimates set (matching bralette/top + matching brief) with its exact ${item.fabric} texture, trim details, and ${item.colorName} (${item.colorHex || ''}) color from the reference photo immediately below (${viewScopeText}) in a tasteful luxury department-store lookbook fit. Do NOT render any text or labels in the output image:`;
        } else if (uwProfile?.isDesignerWaistband) {
          packshotDirective = `${specLine} Faithfully copy the exact waistband detail, cut, and ${item.colorName} (${item.colorHex || ''}) ${item.fabric} body/pattern from the reference photo immediately below (${viewScopeText}) in a clean menswear studio catalog fit. Do NOT render any text or labels in the output image:`;
        } else {
          packshotDirective = `${specLine} Reproduce the exact silhouette, ${item.fabric} texture, and ${item.colorName} (${item.colorHex || ''}) color from the reference image immediately below (${viewScopeText}) in a clean tasteful editorial intimates studio fit. Do NOT render any text or labels in the output image:`;
        }
      } else if (isSaggingActive && slot === 'top') {
        packshotDirective = `${specLine} Reproduce the exact ${item.fabric} texture, ${item.colorName} color, crewneck collar, and relaxed streetwear sleeves from the reference photo immediately below (${viewScopeText}), draping it as a FULL-LENGTH loose boxy streetwear top ending cleanly with a dead-flat straight horizontal hem at hip-bone/wrist height (NEVER cropped at ribs, NEVER bunched/tucked). Preserve all garment logos, brand wordmarks, emblems, embroidery, and graphic prints shown ON the item itself with high fidelity, while rendering NO floating UI captions or external labels:`;
      } else if (topTuckDirectives && (slot === 'top' || slot === 'top_mid')) {
        const necklineHint =
          itemNeckline && NECKLINE_PROMPT_DESCRIPTIONS[itemNeckline]
            ? `Keep the neckline ${NECKLINE_PROMPT_DESCRIPTIONS[itemNeckline]}. `
            : 'Strictly preserve the exact neckline/collar cut from the reference image (NEVER convert a round crew-neck into a V-neck or alter collar geometry). ';
        packshotDirective = `${specLine} Reproduce the exact silhouette, exact neckline/collar shape, ${item.fabric} texture, and ${item.colorName} color from the reference image immediately below (${viewScopeText}). ${necklineHint}${topTuckDirectives.packshotTopHint} Preserve all garment logos, brand wordmarks, emblems, embroidery, and graphic prints shown ON the item itself with high fidelity, while rendering NO floating UI captions or external labels:`;
      } else {
        const necklineHint = isUpperNecklineSlot
          ? itemNeckline && NECKLINE_PROMPT_DESCRIPTIONS[itemNeckline]
            ? ` Keep the neckline ${NECKLINE_PROMPT_DESCRIPTIONS[itemNeckline]}.`
            : ' Strictly preserve the exact neckline/collar cut from the reference image (NEVER convert a round crew-neck into a V-neck or alter collar geometry).'
          : '';
        packshotDirective = `${specLine} Reproduce the exact silhouette, ${item.fabric} texture, and ${item.colorName} color from the reference image immediately below (${viewScopeText}).${necklineHint} Preserve all garment logos, brand wordmarks, emblems, embroidery, and graphic prints shown ON the item itself with high fidelity, while rendering NO floating UI captions or external labels:`;
      }
      parts.push({
        text: packshotDirective,
      });
      parts.push({
        inlineData: {
          mimeType: item.packshot.mimeType,
          data: item.packshot.base64Data,
        },
      });
    } else {
      const fallbackNeckHint =
        isUpperNecklineSlot && itemNeckline && NECKLINE_PROMPT_DESCRIPTIONS[itemNeckline]
          ? ` Keep the neckline ${NECKLINE_PROMPT_DESCRIPTIONS[itemNeckline]}.`
          : '';
      parts.push({
        text: `${specLine} Render with authentic ${item.fabric} texture and ${item.colorName} (${item.colorHex || ''}) color (${viewScopeText}).${fallbackNeckHint}`,
      });
    }
  }

  if (profile.qcCorrectionHint) {
    parts.push({
      text: `[MANDATORY CORRECTION DIRECTIVE — FIX DEFECT FROM PREVIOUS GENERATION]: ${profile.qcCorrectionHint}`,
    });
  }

  parts.push({
    text: nativeAlpha
      ? 'Final output rule: Generate ONLY the solitary full-body person wearing the garments on a completely transparent alpha background (RGBA alpha=0; ZERO solid backdrop color fill, ZERO checkerboard pattern, ZERO floor shadows). Faithfully preserve authentic brand logos, wordmarks, emblems, embroidery, and graphics printed or stitched ON the garments themselves as shown in the reference photos, while keeping STRICTLY ZERO floating UI captions, ZERO garment name tags, ZERO background text/letters outside the garments, ZERO hex color codes, ZERO arrows, ZERO infographic callouts, and ZERO watermarks anywhere in the image.'
      : 'Final output rule: Generate ONLY the solitary full-body person wearing the garments on a completely blank solid uniform backdrop. Faithfully preserve authentic brand logos, wordmarks, emblems, embroidery, and graphics printed or stitched ON the garments themselves as shown in the reference photos, while keeping STRICTLY ZERO floating UI captions, ZERO garment name tags, ZERO background text/letters outside the garments, ZERO hex color codes, ZERO arrows, ZERO infographic callouts, and ZERO watermarks anywhere in the image.',
  });

  return parts;
}

/**
 * Deterministic helper returning the full structured anti-bias multi-angle Gemini text prompt
 * for inspection, diagnostics, and verification.
 */
export function buildGeminiTryOnPrompt(profile, resolvedSlots = {}, options = {}) {
  const normalized =
    profile && typeof profile.mstLevel === 'number' && typeof profile.bmi === 'number'
      ? profile
      : normalizeVtonProfile(profile);
  const promptOpts = { nativeAlpha: Boolean(options?.nativeAlpha) };
  const parts =
    resolvedSlots && Object.keys(resolvedSlots).length > 0
      ? buildCompositeLookParts(normalized, resolvedSlots, promptOpts)
      : buildBaseModelParts(normalized, promptOpts);
  return parts
    .filter((part) => typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n\n');
}
