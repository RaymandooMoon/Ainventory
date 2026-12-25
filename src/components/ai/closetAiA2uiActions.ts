/**
 * src/components/ai/closetAiA2uiActions.ts
 * ---------------------------------------------------------------------------
 * Cohesive action bridge connecting A2UI 1.0 AtelierCatalog user actions to
 * real Ainventory host handlers and authenticated backend mutations.
 *
 * Security Invariant:
 *   - Enforces `canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated))`
 *     fail-closed before any haptic feedback, UI navigation, or backend mutation.
 */

import { canInvokeAtelierFunction } from '../../a2ui/a2uiCatalogSpec.ts';
import type { A2uiActionEvent } from '../../a2ui/AtelierCatalog.tsx';
import {
  logAiWearToday,
  recordAiShoppingPass,
  saveAiRecommendedOutfit,
} from '../../services/alwaysOnAiService.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import type { ClosetAiGarmentSummary } from './ClosetAiMessageStream.tsx';

export interface ClosetAiActionBridgeDeps {
  readonly lang: 'ko' | 'en';
  readonly closetKey?: string;
  readonly weather?: { tempC?: number; condition?: string } | null;
  readonly garmentMap: ReadonlyMap<number, ClosetAiGarmentSummary>;
  readonly onSelectGarment?: (garment: ClosetAiGarmentSummary) => void;
  readonly onEquipOutfitInStudio?: (garmentIds: number[], title?: string) => void;
  readonly onClosetUpdated?: () => void;
  readonly showToast?: (message: string) => void;
  readonly onCloseAfterSelect: () => void;
  readonly onMinimizeAfterEquip: () => void;
  readonly onSendRefinement: (prompt: string) => void;
  readonly saveOutfitImpl?: typeof saveAiRecommendedOutfit;
  readonly logWearImpl?: typeof logAiWearToday;
  readonly recordPassImpl?: typeof recordAiShoppingPass;
}

function resolveAuthorizedIds(
  rawIds: unknown,
  garmentMap: ReadonlyMap<number, ClosetAiGarmentSummary>
): number[] {
  if (!Array.isArray(rawIds)) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const val of rawIds) {
    const id = Number(val);
    if (Number.isSafeInteger(id) && id > 0 && garmentMap.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function buildSwapPrompt(
  payload: Readonly<Record<string, unknown>>,
  lang: 'ko' | 'en'
): string {
  const customPrompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
  if (customPrompt) return customPrompt;

  const garmentName = typeof payload.garmentName === 'string' ? payload.garmentName.trim() : '';
  const category = typeof payload.category === 'string' ? payload.category.trim() : '';

  if (lang === 'en') {
    if (garmentName) {
      return `Keep the rest of this outfit, and swap only "${garmentName}" for another item I own.`;
    }
    return category
      ? `Swap only the ${category} in this outfit for another owned piece.`
      : 'Suggest an alternative styling variation for this outfit.';
  }

  if (garmentName) {
    return `나머지 코디는 유지하고 "${garmentName}"만 내 옷장의 다른 아이템으로 교체해 줘.`;
  }
  return category
    ? `이 코디에서 ${category} 아이템만 내 옷장의 다른 옷으로 바꿔 줘.`
    : '이 코디의 다른 조합을 제안해 줘.';
}

export async function executeClosetAiA2uiAction(
  event: A2uiActionEvent,
  deps: ClosetAiActionBridgeDeps
): Promise<boolean> {
  // Fail-closed user-activation & caller gate before any side effect
  const gate = canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated));
  if (!gate.ok) {
    return false;
  }

  const {
    lang,
    closetKey,
    weather,
    garmentMap,
    onSelectGarment,
    onEquipOutfitInStudio,
    onClosetUpdated,
    showToast,
    onCloseAfterSelect,
    onMinimizeAfterEquip,
    onSendRefinement,
    saveOutfitImpl = saveAiRecommendedOutfit,
    logWearImpl = logAiWearToday,
    recordPassImpl = recordAiShoppingPass,
  } = deps;

  triggerHaptic('selection');

  switch (event.name) {
    case 'openGarmentDetail': {
      const gid = Number(event.payload.garmentId);
      const item = Number.isSafeInteger(gid) ? garmentMap.get(gid) : undefined;
      if (item && onSelectGarment) {
        onSelectGarment(item);
        onCloseAfterSelect();
        return true;
      }
      return false;
    }

    case 'equipOutfitInStudio': {
      const ids = resolveAuthorizedIds(event.payload.garmentIds, garmentMap);
      if (ids.length === 0) return false;
      const title = typeof event.payload.title === 'string' ? event.payload.title : undefined;
      if (onEquipOutfitInStudio) {
        onEquipOutfitInStudio(ids, title);
        onMinimizeAfterEquip();
      } else {
        const first = garmentMap.get(ids[0]);
        if (first && onSelectGarment) {
          onSelectGarment(first);
          onCloseAfterSelect();
        }
      }
      return true;
    }

    case 'refineOutfit': {
      const prompt = buildSwapPrompt(event.payload, lang);
      onSendRefinement(prompt);
      return true;
    }

    case 'saveRecommendedOutfit': {
      const ids = resolveAuthorizedIds(event.payload.garmentIds, garmentMap);
      if (ids.length === 0) return false;
      const title =
        (typeof event.payload.title === 'string' && event.payload.title.trim()) ||
        tx(lang, '옷장 AI 추천 코디', 'Closet AI Recommended Look');
      await saveOutfitImpl({
        closetOwner: closetKey,
        title,
        itemIds: ids,
      });
      showToast?.(tx(lang, '추천 코디를 저장했어요.', 'Saved this outfit to your lookbook.'));
      return true;
    }

    case 'logWearToday': {
      const ids = resolveAuthorizedIds(event.payload.garmentIds, garmentMap);
      if (ids.length === 0) return false;
      const ownedIds = ids.filter((id) => !garmentMap.get(id)?.is_wishlist);
      if (ownedIds.length === 0) {
        showToast?.(
          tx(
            lang,
            '위시리스트 옷은 입은 옷으로 기록할 수 없어요.',
            "A wishlist item can't be logged as worn."
          )
        );
        return false;
      }
      await logWearImpl({
        closetOwner: closetKey,
        itemIds: ownedIds,
        weatherSummary: weather?.condition || '',
        tempC: typeof weather?.tempC === 'number' ? weather.tempC : null,
      });
      onClosetUpdated?.();
      showToast?.(
        ownedIds.length < ids.length
          ? tx(
              lang,
              '위시리스트 옷은 빼고 보유한 옷만 오늘 착용으로 기록했어요.',
              'Logged only owned items as worn today (wishlist items excluded).'
            )
          : tx(lang, '오늘 착용 캘린더에 기록했어요.', 'Logged today’s outfit on your calendar.')
      );
      return true;
    }

    case 'recordShoppingDecision': {
      const saving = Math.max(0, Math.round(Number(event.payload.estimatedSavingKrw || 0)));
      const candidateName =
        typeof event.payload.candidateName === 'string' && event.payload.candidateName.trim()
          ? event.payload.candidateName.trim()
          : tx(lang, '중복 체크 후보', 'Duplicate Check Candidate');
      const category = typeof event.payload.category === 'string' ? event.payload.category : 'outer';
      const subcategory = typeof event.payload.subcategory === 'string' ? event.payload.subcategory : 'coat';
      const colorName = typeof event.payload.colorName === 'string' ? event.payload.colorName : '블랙';
      const colorHex = typeof event.payload.colorHex === 'string' ? event.payload.colorHex : '#1C1C1E';

      await recordPassImpl({
        closetOwner: closetKey,
        candidateName,
        category,
        subcategory,
        colorName,
        colorHex,
        price: saving,
        decision: 'skipped',
      });
      onClosetUpdated?.();
      const formatted = saving > 0 ? `₩${saving.toLocaleString('en-US')}` : '';
      showToast?.(
        formatted
          ? tx(
              lang,
              `중복 구매 패스를 기록했어요 (예상 절약 ${formatted}).`,
              `Saved pass decision (estimated savings ${formatted}).`
            )
          : tx(lang, '중복 구매 패스를 기록했어요.', 'Saved this duplicate check as a pass.')
      );
      return true;
    }

    default:
      return false;
  }
}
