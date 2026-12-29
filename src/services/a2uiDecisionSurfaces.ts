/**
 * src/services/a2uiDecisionSurfaces.ts
 * ---------------------------------------------------------------------------
 * Wave 3 — Deterministic, Zero-LLM-Cost (`₩0`) Client-Side A2UI 1.0 Surface
 * Builders for all 4 Mobile Decision Sheets (Variant B: Editorial Maison Story Report):
 *   1. Store Duplicate Check (`UPM-CLOSET-04`)
 *   2. Travel Capsule Packing (`UPM-CAL-03`)
 *   3. Wardrobe Gap & Affiliate Advisor (`UPM-STATS-01/02`)
 *   4. Studio Outfit Notes (`UPM-STUDIO-03`)
 *
 * Security Invariants:
 *   - Protocol pinned to `'1.0'` and Atelier catalog.
 *   - Zero untrusted URLs or `data:` URLs placed in `dataModel`.
 *   - Null-prototype lookup tables, forbidden prototype-key stripping (`M-02`, `M-03`).
 *   - Bounded string lengths & array sizes (`L-02`).
 *   - Granular category matching (never swaps `underwear`/`socks` with bags, or `onepiece`
 *     into `top` slot — `C4`).
 *   - Zero extra LLM calls (preserves USCPA 65% gross margin & 1/day Director DB cache).
 */

import {
  ALLOWED_STUDIO_SWAP_SLOTS,
  isSafeSwapSlotKey,
} from '../a2ui/a2uiCatalogSpec.ts';
import {
  A2UI_PROTOCOL_VERSION,
  ATELIER_CATALOG_ID,
  type A2uiAgentToRendererMessage,
  type A2uiComponentNode,
} from '../a2ui/a2uiTypes.ts';
import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import { normalizeWardrobeCategoryKey } from '../contracts/carbonDesignContract.ts';
import { withRo } from '../shared/koreanParticle.js';
import { classifyItemThermalTier } from '../shared/outfitStylingScoring.js';
import { englishGarmentName } from '../utils/i18n.ts';
import type { WardrobeGapRecommendation } from './wardrobeGapEngine.ts';
import type { OutfitExplanationData } from '../components/studio/OutfitExplanationPopup.tsx';

export interface PackingListItemInput {
  readonly key?: string;
  readonly id?: string | number;
  readonly garment_id?: number | null;
  readonly name: string;
  readonly category?: string;
  readonly image_url?: string | null;
  readonly packed?: boolean;
  readonly checked?: boolean;
  readonly day?: number;
  readonly qty?: number;
}

export interface TravelCapsuleDayPlan {
  readonly day: number;
  readonly tpoLabelKo: string;
  readonly tpoLabelEn: string;
  readonly items: ReadonlyArray<{
    readonly item: PackingListItemInput;
    readonly index: number;
    readonly isRecycled: boolean;
    readonly isUnwashed: boolean;
    readonly swapCandidate: GarmentRecord | null;
  }>;
  readonly recycledCount: number;
}

export interface GapFilterSelection {
  readonly budget: 'all' | 'under100k' | 'under200k' | 'signature';
  readonly focus: 'all' | 'tone' | 'silhouette';
}

export interface StudioSwapSuggestion {
  readonly key: string;
  readonly slotKey: string;
  readonly reasonType: 'rain' | 'cold' | 'heat' | 'vpl' | 'rotation';
  readonly labelKo: string;
  readonly labelEn: string;
  readonly captionKo: string;
  readonly captionEn: string;
  readonly currentGarmentId: number;
  readonly replacementGarment: GarmentRecord;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const GRANULAR_PACKING_CATEGORIES = new Set([
  'underwear',
  'socks',
  'neckwear',
  'gloves',
  'onepiece',
  'dress',
]);
const ONEPIECE_RE = /onepiece|one-piece|dress|jumpsuit|원피스|점프수트/i;

function stripControlChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) out += raw[i];
  }
  return out;
}

function safeStr(val: unknown, fallback = '', maxLen = 160): string {
  if (typeof val !== 'string') return fallback;
  const cleaned = stripControlChars(val).trim().slice(0, maxLen);
  return cleaned || fallback;
}

function safeToken(val: unknown, fallback: string, maxLen = 64): string {
  const cleaned = safeStr(val, '', maxLen);
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned)) return fallback;
  return cleaned;
}

function safeHex(val: unknown, fallback = '#3A3B3E'): string {
  const raw = typeof val === 'string' ? val.trim() : '';
  return /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : fallback;
}

function safeInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function formatKrw(amount: number, lang: 'ko' | 'en'): string {
  const n = Math.max(0, safeInt(amount, 0));
  if (n <= 0) return lang === 'en' ? 'N/A' : '가격 미입력';
  return `₩${n.toLocaleString('en-US')}`;
}

function cleanSurfaceId(prefix: string, seed: string | number | null | undefined): string {
  const suffix = String(seed ?? 'live')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 32);
  return `${prefix}_${suffix || 'live'}`;
}

function resolveGranularCategory(rawCategory: unknown, subcategory?: unknown): string {
  const cat = String(rawCategory || '').trim().toLowerCase();
  const sub = String(subcategory || '').trim().toLowerCase();
  if (GRANULAR_PACKING_CATEGORIES.has(cat)) {
    return cat === 'dress' ? 'onepiece' : cat;
  }
  if (ONEPIECE_RE.test(cat) || ONEPIECE_RE.test(sub)) {
    return 'onepiece';
  }
  return normalizeWardrobeCategoryKey(cat);
}

// ============================================================================
// 1. Track 3A — Store Duplicate Check (`UPM-CLOSET-04`)
// ============================================================================

export interface StoreDecisionSurfaceParams {
  readonly checkId?: number | null;
  readonly candidateName: string;
  readonly category: string;
  readonly subcategory: string;
  readonly colorName: string;
  readonly colorHex: string;
  readonly price: number;
  readonly verdict: string;
  readonly similarCount: number;
  readonly maxSimilarity: number;
  readonly compatibleCount?: number;
  readonly estimatedCpw10Wears?: number | null;
  readonly partnerInsight?: string | null;
  readonly similarItems: ReadonlyArray<{
    readonly id: number;
    readonly name: string;
    readonly wear_count?: number;
    readonly similarity?: number;
  }>;
  readonly selectedPairingLabel?: string;
  readonly selectedPairingGarmentIds?: ReadonlyArray<number>;
  readonly passed?: boolean;
  readonly awardedXp?: number | null;
  readonly lang: 'ko' | 'en';
}

export function buildStoreQuickCheckA2uiMessages(
  params: StoreDecisionSurfaceParams
): A2uiAgentToRendererMessage[] {
  const isEn = params.lang === 'en';
  const verdictLower = String(params.verdict || 'consider').toLowerCase();
  const isUnknown = verdictLower === 'unknown';
  const verdictTone =
    verdictLower === 'skip' ? 'skip' : verdictLower === 'buy' ? 'buy' : 'caution';
  const maxSim = Math.max(0, Math.min(100, safeInt(params.maxSimilarity, 0)));
  const similarCount = Math.max(0, safeInt(params.similarCount, 0));
  const price = Math.max(0, safeInt(params.price, 0));
  const rawAwardedXp = Number(params.awardedXp);
  const awardedXp =
    !isUnknown &&
    params.awardedXp !== null &&
    params.awardedXp !== undefined &&
    Number.isFinite(rawAwardedXp) &&
    rawAwardedXp > 0
      ? Math.round(rawAwardedXp)
      : null;
  const cpw10 =
    params.estimatedCpw10Wears !== null && params.estimatedCpw10Wears !== undefined
      ? Math.max(0, safeInt(params.estimatedCpw10Wears, 0))
      : price > 0
        ? Math.round(price / 10)
        : 0;

  const boundedSimilar = (params.similarItems || []).slice(0, 20);
  const topSimilar = boundedSimilar[0];
  const topSimilarId =
    topSimilar && Number.isSafeInteger(topSimilar.id) && topSimilar.id > 0 ? topSimilar.id : 0;
  const sleeper = boundedSimilar.find((it) => safeInt(it.wear_count, 0) === 0);

  const checklistItems: Array<Record<string, unknown>> = [];
  if (isUnknown) {
    checklistItems.push({
      key: 'retry_compare',
      label: isEn
        ? 'Check your connection or item type, then compare again'
        : '인터넷 연결이나 옷 종류를 확인한 뒤 다시 비교해 보세요',
      caption: isEn ? 'Not compared yet' : '아직 비교하지 못함',
      checked: false,
    });
  } else {
    if (sleeper) {
      const sleeperName = safeStr(isEn ? englishGarmentName(sleeper) : sleeper.name, isEn ? 'Owned item' : '보유 옷', 60);
      checklistItems.push({
        key: `sleeper_${safeInt(sleeper.id, 1)}`,
        label: isEn
          ? `Wear unworn "${sleeperName}" once before buying`
          : `잠자는 "${sleeperName}" 먼저 1회 입기`,
        caption: isEn ? '0 wears logged in your closet' : '보유 중 · 0회 착용 기록',
        checked: false,
      });
    } else if (topSimilar) {
      const topName = safeStr(isEn ? englishGarmentName(topSimilar) : topSimilar.name, isEn ? 'Owned item' : '보유 옷', 60);
      checklistItems.push({
        key: `compare_${topSimilarId || 1}`,
        label: isEn
          ? `Compare fit with "${topName}"`
          : `보유한 "${topName}"과 핏·소재 비교`,
        caption: isEn ? `${maxSim}% similarity` : `유사도 ${maxSim}%`,
        checked: false,
      });
    }
    checklistItems.push({
      key: 'check_pairing_versatility',
      label: isEn
        ? 'Confirm 2+ pairings with your current wardrobe'
        : '보유 옷으로 2가지 이상 코디 조합 확인',
      caption:
        params.selectedPairingGarmentIds && params.selectedPairingGarmentIds.length > 0
          ? isEn
            ? `${params.selectedPairingGarmentIds.length} owned items ready to preview`
            : `보유 ${params.selectedPairingGarmentIds.length}벌 스튜디오 시착 준비됨`
          : isEn
            ? 'Check outerwear and bottom balance'
            : '보유 아우터·하의와 톤 균형 확인',
      checked: false,
    });
  }

  const pairingIds = (params.selectedPairingGarmentIds || [])
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .slice(0, 4);

  const rootChildren = ['verdict_card', 'decision_checklist'];
  const components: A2uiComponentNode[] = [
    {
      id: 'root',
      component: 'Column',
      gap: 'sm',
      children: rootChildren,
    },
    {
      id: 'verdict_card',
      component: 'DuplicateVerdictCard',
      kicker: { '@path': '/verdict/kicker' },
      verdictBadge: { '@path': '/verdict/badge' },
      verdictTone: { '@path': '/verdict/tone' },
      headline: { '@path': '/verdict/headline' },
      metrics: { '@path': '/metrics' },
      topSimilarGarmentId: { '@path': '/verdict/topSimilarGarmentId' },
      candidateName: { '@path': '/candidate/name' },
      category: { '@path': '/candidate/category' },
      subcategory: { '@path': '/candidate/subcategory' },
      colorName: { '@path': '/candidate/colorName' },
      colorHex: { '@path': '/candidate/colorHex' },
      estimatedSavingKrw: { '@path': '/candidate/price' },
      passed: { '@path': '/verdict/passed' },
      primaryAction: {
        label: isUnknown
          ? isEn
            ? 'Skip'
            : '패스하기'
          : price > 0
            ? isEn
              ? `Skip & Save ${formatKrw(price, 'en')}`
              : `패스하고 ${formatKrw(price, 'ko')} 절약 기록`
            : isEn
              ? 'Skip & Log Decision'
              : '패스하고 절약 기록',
      },
      secondaryAction:
        topSimilarId > 0
          ? { label: isEn ? 'Inspect Owned Item' : '유사 보유 옷 보기' }
          : null,
    },
    {
      id: 'decision_checklist',
      component: 'ChecklistGroup',
      compact: true,
      title: { '@path': '/checklistTitle' },
      items: { '@path': '/checklistItems' },
    },
  ];

  const partnerInsight = safeStr(params.partnerInsight || '', '', 220);
  if (partnerInsight) {
    rootChildren.splice(1, 0, 'partner_note');
    components.push({
      id: 'partner_note',
      component: 'Text',
      variant: 'caption',
      text: { '@path': '/partnerInsight' },
    });
  }

  if (pairingIds.length > 0) {
    rootChildren.push('pairing_preview');
    components.push({
      id: 'pairing_preview',
      component: 'AtelierOutfitCard',
      title: { '@path': '/pairing/title' },
      metaChips: { '@path': '/pairing/metaChips' },
      garmentIds: { '@path': '/pairing/garmentIds' },
      garments: { '@path': '/pairing/garments' },
      swapEnabled: false,
      saveAction: null,
      logWearAction: null,
      primaryAction: {
        label: isEn ? 'Try Pairing in Studio' : '이 조합 스튜디오 입혀보기',
      },
    });
  }

  const verdictBadge = isUnknown
    ? isEn
      ? 'Not compared'
      : '비교하지 못함'
    : verdictTone === 'skip'
      ? isEn
        ? `Pass Advised · ${maxSim}% match`
        : `패스 권장 · 유사도 ${maxSim}%`
      : verdictTone === 'buy'
        ? isEn
          ? `Fresh Addition · ${maxSim}% overlap`
          : `새 스타일 · 유사도 ${maxSim}%`
        : isEn
          ? `Compare Fit · ${maxSim}% match`
          : `핏 비교 권장 · 유사도 ${maxSim}%`;

  const headline = isUnknown
    ? isEn
      ? 'Could not compare with your closet yet'
      : '옷장과 비교하지 못했어요'
    : verdictTone === 'skip'
      ? isEn
        ? `You already own ${Math.max(1, similarCount)} similar item${similarCount > 1 ? 's' : ''}`
        : `이미 비슷한 옷 ${Math.max(1, similarCount)}벌이 옷장에 있어요`
      : verdictTone === 'buy'
        ? isEn
          ? 'No close overlap in your closet yet'
          : '옷장에 겹치지 않는 새로운 스타일이에요'
        : isEn
          ? 'Compare color and fit before deciding'
          : '비슷한 분위기의 옷과 핏·소재를 비교해 보세요';

  return [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: cleanSurfaceId('store_check_brief', params.checkId ?? 'local'),
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components,
        dataModel: {
          verdict: {
            kicker: isEn ? 'ATELIER DECISION BRIEF' : '구매 전 옷장 비교 리포트',
            badge: verdictBadge,
            tone: verdictTone,
            headline,
            topSimilarGarmentId: topSimilarId,
            passed: Boolean(params.passed),
          },
          candidate: {
            name: safeStr(params.candidateName, isEn ? 'Store Candidate' : '매장 후보 아이템', 120),
            category: safeToken(params.category, 'top', 40),
            subcategory: safeToken(params.subcategory, 'knit', 40),
            colorName: safeStr(params.colorName, isEn ? 'Neutral' : '차콜', 40),
            colorHex: safeHex(params.colorHex, '#3A3B3E'),
            price,
          },
          metrics: [
            {
              label: isEn ? 'Est. 10-Wear CPW' : '10회 예상 CPW',
              value: cpw10 > 0 ? formatKrw(cpw10, params.lang) : isEn ? 'Add price' : '가격 입력',
            },
            isUnknown
              ? {
                  label: isEn ? 'Comparison' : '비교 상태',
                  value: isEn ? 'Not compared' : '비교하지 못함',
                }
              : verdictTone === 'buy'
                ? {
                    label: isEn ? 'Compatible Closet' : '호환 보유 옷',
                    value: isEn
                      ? `${Math.max(0, safeInt(params.compatibleCount, 0))} pcs`
                      : `${Math.max(0, safeInt(params.compatibleCount, 0))}벌`,
                  }
                : {
                    label: isEn ? 'Save by Skipping' : '패스 시 절약',
                    value: price > 0 ? formatKrw(price, params.lang) : isEn ? 'Avoid dup' : '중복 방지',
                  },
            ...(awardedXp !== null
              ? [
                  {
                    label: isEn ? 'Skip Bonus' : '절약 보너스',
                    value: `+${awardedXp} XP`,
                  },
                ]
              : []),
          ],
          partnerInsight,
          checklistTitle: isEn ? 'Decision Checklist' : '결제 전 체크 제안',
          checklistItems,
          pairing: {
            title: safeStr(
              params.selectedPairingLabel,
              isEn ? 'Matched Closet Pairing' : '보유 옷 매칭 조합',
              80
            ),
            metaChips: [
              isEn ? `${pairingIds.length} owned items` : `보유 ${pairingIds.length}벌`,
            ],
            garmentIds: pairingIds,
            garments: pairingIds.map((id) => ({ id })),
          },
        },
        '@metadata': { journeyId: 'UPM-CLOSET-04', llmCostKrw: 0 },
      },
    },
  ];
}

// ============================================================================
// 2. Track 3B — Travel Capsule Packing (`UPM-CAL-03`)
// ============================================================================

const DAY_TPO_PRESETS: ReadonlyArray<{ ko: string; en: string }> = [
  { ko: '이동 · 체크인', en: 'Transit & Check-in' },
  { ko: '도심 탐색 · 미팅', en: 'City Walk & Meetings' },
  { ko: '디너 · 포인트 룩', en: 'Evening & Smart Casual' },
  { ko: '여유로운 휴식 · 귀국', en: 'Relaxed Return' },
];

export const TRAVEL_CLIMATE_SUMMARY: Readonly<
  Record<string, { tempC: number; ko: string; en: string }>
> = Object.freeze(
  Object.assign(Object.create(null), {
    mild: { tempC: 16, ko: '온화함 · 약 16°C', en: 'Mild · ~16°C' },
    cool: { tempC: 10, ko: '서늘함 · 약 10°C', en: 'Cool · ~10°C' },
    cold: { tempC: 3, ko: '추움 · 약 3°C', en: 'Cold · ~3°C' },
    warm: { tempC: 25, ko: '더움 · 약 25°C', en: 'Warm · ~25°C' },
    rainy: { tempC: 13, ko: '비 · 장마 · 약 13°C', en: 'Rainy · ~13°C' },
  })
);

export function resolveTravelClimateSummary(rawClimate: unknown): {
  readonly key: string;
  readonly tempC: number;
  readonly ko: string;
  readonly en: string;
} {
  const key = String(rawClimate || 'mild').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(TRAVEL_CLIMATE_SUMMARY, key)) {
    return { key, ...TRAVEL_CLIMATE_SUMMARY[key] };
  }
  return { key: 'mild', ...TRAVEL_CLIMATE_SUMMARY.mild };
}

export function findCleanPackingReplacement(
  currentGarmentId: number,
  category: string | undefined,
  ownedGarments: ReadonlyArray<GarmentRecord>,
  packedGarmentIds: ReadonlySet<number>,
  unwashedIds: ReadonlySet<number>
): GarmentRecord | null {
  const rawCat = String(category || '').trim().toLowerCase();
  if (!rawCat || rawCat === 'essential' || FORBIDDEN_KEYS.has(rawCat)) return null;
  const targetCat = resolveGranularCategory(rawCat);
  const candidates = ownedGarments.filter((g) => {
    const gid = Number(g.id);
    if (!Number.isSafeInteger(gid) || gid <= 0) return false;
    if (gid === currentGarmentId || packedGarmentIds.has(gid) || unwashedIds.has(gid)) {
      return false;
    }
    if (g.status && g.status !== 'active') return false;
    return resolveGranularCategory(g.category, g.subcategory) === targetCat;
  });
  return candidates[0] || null;
}

export function buildTravelCapsuleDayPlans(params: {
  readonly items: ReadonlyArray<PackingListItemInput>;
  readonly totalDays: number;
  readonly ownedGarments: ReadonlyArray<GarmentRecord>;
  readonly unwashedIds: ReadonlySet<number>;
}): TravelCapsuleDayPlan[] {
  const items = Array.isArray(params.items) ? params.items.slice(0, 60) : [];
  const rawDays = Number.isFinite(params.totalDays) ? Math.round(params.totalDays) : 3;
  const clampedDays = Math.max(1, Math.min(14, rawDays));
  const { ownedGarments, unwashedIds } = params;
  const packedIds = new Set(
    items
      .map((it) => Number(it.garment_id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  );

  const buckets = new Map<number, Array<{ item: PackingListItemInput; index: number }>>();
  for (let d = 1; d <= clampedDays; d += 1) buckets.set(d, []);

  // Anchor outer & shoes to reuse across days in the story rail (capsule recycling)
  const reusableAnchors: Array<{ item: PackingListItemInput; index: number }> = [];

  items.forEach((item, index) => {
    const cat = String(item.category || '').toLowerCase();
    if (cat === 'outer' || cat === 'shoes') {
      reusableAnchors.push({ item, index });
    }
    const targetDay =
      Number.isFinite(Number(item.day)) && Number(item.day) >= 1
        ? Math.min(clampedDays, Math.round(Number(item.day)))
        : (index % clampedDays) + 1;
    const arr = buckets.get(targetDay) || [];
    arr.push({ item, index });
    buckets.set(targetDay, arr);
  });

  const plans: TravelCapsuleDayPlan[] = [];
  for (let d = 1; d <= clampedDays; d += 1) {
    const primary = buckets.get(d) || [];
    const seenIdx = new Set(primary.map((e) => e.index));
    const entries: TravelCapsuleDayPlan['items'][number][] = primary.map(({ item, index }) => {
      const gid = Number(item.garment_id || 0);
      const isUnwashed = gid > 0 && unwashedIds.has(gid);
      const swapCandidate =
        gid > 0
          ? findCleanPackingReplacement(gid, item.category, ownedGarments, packedIds, unwashedIds)
          : null;
      return { item, index, isRecycled: false, isUnwashed, swapCandidate };
    });

    // Attach 1 recycled anchor (outer/shoes) on days 2+ when missing from that day
    let recycledCount = 0;
    if (d > 1) {
      for (const anchor of reusableAnchors) {
        if (!seenIdx.has(anchor.index) && entries.length < 4) {
          seenIdx.add(anchor.index);
          recycledCount += 1;
          const gid = Number(anchor.item.garment_id || 0);
          entries.push({
            item: anchor.item,
            index: anchor.index,
            isRecycled: true,
            isUnwashed: gid > 0 && unwashedIds.has(gid),
            swapCandidate: null,
          });
        }
      }
    }

    if (entries.length > 0) {
      const preset = DAY_TPO_PRESETS[(d - 1) % DAY_TPO_PRESETS.length];
      plans.push({
        day: d,
        tpoLabelKo: preset.ko,
        tpoLabelEn: preset.en,
        items: entries,
        recycledCount,
      });
    }
  }
  return plans;
}

export function buildTravelPackingA2uiMessages(params: {
  readonly listId: number;
  readonly destination: string;
  readonly climate: string;
  readonly totalDays: number;
  readonly items: ReadonlyArray<PackingListItemInput>;
  readonly ownedGarments: ReadonlyArray<GarmentRecord>;
  readonly unwashedIds: ReadonlySet<number>;
  readonly lang: 'ko' | 'en';
}): A2uiAgentToRendererMessage[] {
  const isEn = params.lang === 'en';
  const boundedItems = Array.isArray(params.items) ? params.items.slice(0, 60) : [];
  const total = boundedItems.length;
  const packed = boundedItems.filter((it) => Boolean(it.packed ?? it.checked)).length;
  const pct = total > 0 ? Math.round((packed / total) * 100) : 0;
  const safeDays = Math.max(1, Math.min(21, safeInt(params.totalDays, 3)));
  const climateMeta = resolveTravelClimateSummary(params.climate);
  const packedIds = new Set(
    boundedItems
      .map((it) => Number(it.garment_id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  );

  let unwashedCount = 0;
  const checklistItems = boundedItems.slice(0, 18).map((item, idx) => {
    const gid = Number(item.garment_id || 0);
    const isUnwashed = gid > 0 && params.unwashedIds.has(gid);
    if (isUnwashed) unwashedCount += 1;
    const swap =
      gid > 0
        ? findCleanPackingReplacement(
            gid,
            item.category,
            params.ownedGarments,
            packedIds,
            params.unwashedIds
          )
        : null;
    const isChecked = Boolean(item.packed !== undefined ? item.packed : item.checked);
    const safeItemKey = safeToken(item.key, `pack_${idx}`, 64);
    const rawSlot = resolveGranularCategory(item.category);
    const safeSlotKey = isSafeSwapSlotKey(rawSlot) ? rawSlot : 'top';
    const swapName = swap ? safeStr(isEn ? englishGarmentName(swap) : swap.name, 'item', 60) : '';
    return {
      key: safeItemKey,
      itemIndex: idx,
      label: safeStr(isEn ? englishGarmentName(item) : item.name, isEn ? `Item ${idx + 1}` : `아이템 ${idx + 1}`, 90),
      caption: isUnwashed
        ? isEn
          ? 'In laundry basket · tap swap for clean piece'
          : '세탁 바구니에 있어요 · 오른쪽 버튼으로 교체'
        : safeToken(item.category, '', 32),
      checked: isChecked,
      packed: isChecked,
      ...(swap
        ? {
            swapGarmentId: Number(swap.id),
            slotKey: safeSlotKey,
            swapLabel: isEn ? `Swap with ${swapName}` : `${withRo(swapName)} 1탭 교체`,
          }
        : {}),
    };
  });

  const rootChildren = ['packing_metrics', 'packing_checklist'];
  const components: A2uiComponentNode[] = [
    {
      id: 'root',
      component: 'Column',
      gap: 'sm',
      children: rootChildren,
    },
    {
      id: 'packing_metrics',
      component: 'AtelierMetricStrip',
      metrics: { '@path': '/metrics' },
    },
    {
      id: 'packing_checklist',
      component: 'ChecklistGroup',
      compact: true,
      title: { '@path': '/checklistTitle' },
      items: { '@path': '/checklistItems' },
    },
  ];

  if (unwashedCount > 0) {
    rootChildren.splice(1, 0, 'laundry_notice');
    components.push({
      id: 'laundry_notice',
      component: 'Text',
      variant: 'caption',
      text: { '@path': '/laundryNotice' },
    });
  }

  return [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: cleanSurfaceId('travel_packing_brief', params.listId),
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components,
        dataModel: {
          metrics: [
            {
              label: isEn ? 'Weather Brief' : '현지 날씨',
              value: isEn ? climateMeta.en : climateMeta.ko,
              tone: climateMeta.key === 'rainy' || climateMeta.key === 'cold' ? 'medium' : 'neutral',
            },
            {
              label: isEn ? 'Capsule Plan' : '캡슐 구성',
              value: isEn ? `${total} pcs · ${safeDays}d` : `${total}벌 · ${safeDays}일`,
              tone: 'neutral',
            },
            {
              label: isEn ? 'Packed' : '패킹 진행',
              value: `${packed}/${total} (${pct}%)`,
              tone: pct === 100 ? 'low' : 'neutral',
            },
          ],
          laundryNotice: isEn
            ? `${unwashedCount} packed garment(s) are currently in your laundry basket. Wash or swap before your trip.`
            : `세탁 바구니의 미세탁 옷 ${unwashedCount}벌이 짐 목록에 들어 있어요. 출발 전 세탁하거나 바로 교체하세요.`,
          checklistTitle: isEn
            ? `Capsule Check & 1-Tap Swap (${packed}/${total})`
            : `캡슐 체크 & 1탭 교체 (${packed}/${total})`,
          checklistItems,
        },
        '@metadata': { journeyId: 'UPM-CAL-03', llmCostKrw: 0 },
      },
    },
  ];
}

// ============================================================================
// 3. Track 3C — Wardrobe Gap & Affiliate Advisor (`UPM-STATS-01/02`)
// ============================================================================

export function buildGapAffiliateA2uiMessages(params: {
  readonly activeRec: WardrobeGapRecommendation;
  readonly filter: GapFilterSelection;
  readonly skinToneLabel?: string | null;
  readonly bodySummaryLabel?: string | null;
  readonly lang: 'ko' | 'en';
}): A2uiAgentToRendererMessage[] {
  const isEn = params.lang === 'en';
  const rec = params.activeRec;
  const ownedIds = rec.matchedOwnedItems
    .map((m) => Number(m.id))
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .slice(0, 4);

  const safeToneLabel = safeStr(params.skinToneLabel || '', '', 40);
  const safeBodyLabel = safeStr(params.bodySummaryLabel || '', '', 40);

  const budgetChoices = [
    { id: 'budget:all', label: isEn ? 'All Budgets' : '전체 예산' },
    { id: 'budget:under100k', label: isEn ? 'Under ₩100k' : '10만원 이하' },
    { id: 'budget:under200k', label: isEn ? 'Under ₩200k' : '20만원 이하' },
    { id: 'budget:signature', label: isEn ? 'Signature' : '프리미엄' },
  ];

  const profileChoices = [
    { id: 'focus:all', label: isEn ? 'Best Unlock' : '최다 조합순' },
    {
      id: 'focus:tone',
      label: safeToneLabel
        ? isEn
          ? `Tone · ${safeToneLabel}`
          : `퍼스널 컬러 · ${safeToneLabel}`
        : isEn
          ? 'Personal Tone'
          : '퍼스널 컬러 맞춤',
    },
    {
      id: 'focus:silhouette',
      label: safeBodyLabel
        ? isEn
          ? `Fit · ${safeBodyLabel}`
          : `체형 · ${safeBodyLabel}`
        : isEn
          ? 'Body Balance'
          : '체형 비율 맞춤',
    },
  ];

  const rootChildren = ['budget_picker', 'profile_picker', 'gap_metrics'];
  const components: A2uiComponentNode[] = [
    {
      id: 'root',
      component: 'Column',
      gap: 'sm',
      children: rootChildren,
    },
    {
      id: 'budget_picker',
      component: 'ChoicePicker',
      selectionMode: 'decision',
      selectedId: { '@path': '/selectedBudget' },
      options: { '@path': '/budgetChoices' },
    },
    {
      id: 'profile_picker',
      component: 'ChoicePicker',
      selectionMode: 'decision',
      selectedId: { '@path': '/selectedFocus' },
      options: { '@path': '/profileChoices' },
    },
    {
      id: 'gap_metrics',
      component: 'AtelierMetricStrip',
      metrics: { '@path': '/metrics' },
    },
  ];

  if (ownedIds.length > 0) {
    rootChildren.push('unlock_matrix_card');
    components.push({
      id: 'unlock_matrix_card',
      component: 'AtelierOutfitCard',
      title: { '@path': '/unlockMatrix/title' },
      metaChips: { '@path': '/unlockMatrix/metaChips' },
      garmentIds: { '@path': '/unlockMatrix/garmentIds' },
      garments: { '@path': '/unlockMatrix/garments' },
      swapEnabled: false,
      saveAction: null,
      logWearAction: null,
      primaryAction: {
        label: isEn ? 'Open Studio Preview' : '스튜디오에서 조합 미리보기',
      },
    });
  }

  return [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: cleanSurfaceId('wardrobe_gap_brief', rec.key),
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components,
        dataModel: {
          selectedBudget: `budget:${params.filter.budget}`,
          selectedFocus: `focus:${params.filter.focus}`,
          budgetChoices,
          profileChoices,
          metrics: [
            {
              label: isEn ? 'New Looks' : '해금 코디',
              value: `+${rec.unlockOutfitsCount}`,
              tone: 'low',
            },
            {
              label: isEn ? 'Est. Price' : '예상 가격대',
              value: formatKrw(rec.estimatedPriceKrw, params.lang),
              tone: 'neutral',
            },
            {
              label: isEn ? '40-Wear CPW' : '40회 예상 CPW',
              value: formatKrw(rec.estimatedCpwKrw, params.lang),
              tone: 'neutral',
            },
          ],
          unlockMatrix: {
            title: isEn
              ? `Owned Pieces Unlocked by ${safeStr(rec.titleEn, 'Staple', 60)}`
              : `${safeStr(rec.titleKo, '추천 아이템', 60)}와 바로 이어지는 보유 옷`,
            metaChips: [
              isEn ? `${ownedIds.length} owned paired` : `보유 ${ownedIds.length}벌 연동`,
              isEn ? `+${rec.unlockOutfitsCount} outfits` : `+${rec.unlockOutfitsCount} 코디`,
            ],
            garmentIds: ownedIds,
            garments: ownedIds.map((id) => ({ id })),
          },
        },
        '@metadata': { journeyId: 'UPM-STATS-02', llmCostKrw: 0 },
      },
    },
  ];
}

// ============================================================================
// 4. Track 3D — Studio Outfit Notes 1-Tap Swap (`UPM-STUDIO-03`)
// ============================================================================

const LIGHT_COLOR_RE = /화이트|아이보리|크림|베이지|white|ivory|cream|beige/i;
const DARK_COLOR_RE = /블랙|차콜|네이비|다크|black|charcoal|navy|dark/i;
const SUEDE_OR_CANVAS_RE = /스웨이드|suede|캔버스|canvas|메쉬|mesh/i;
const WATERPROOF_RE =
  /방수|발수|고어텍스|레더|가죽|워터프루프|레인|water|gore|leather|rain|loafer|로퍼|더비|부츠/i;
const WARM_FABRIC_RE = /울|캐시미어|패딩|다운|플리스|코트|니트|wool|cashmere|down|puffer|fleece|coat|knit/i;
const COOL_FABRIC_RE = /린넨|코튼|면|반팔|시어서커|linen|cotton|tee|short/i;
const SWIMWEAR_RE = /수영복|스윔|비키니|래[시쉬]가드|swim|bikini|rashguard/i;

export function isGarmentCompatibleWithStudioSlot(
  slotKey: string,
  garment: Pick<GarmentRecord, 'category' | 'subcategory' | 'name'>
): boolean {
  if (!ALLOWED_STUDIO_SWAP_SLOTS.has(slotKey)) return false;
  const granular = resolveGranularCategory(garment.category, garment.subcategory);
  // Never equip a one-piece / dress into top or bottom slots (prevents dual-layer collision)
  if (granular === 'onepiece') return false;
  if (slotKey === 'outer' || slotKey === 'outer_mid') return granular === 'outer';
  if (slotKey === 'top' || slotKey === 'top_mid') return granular === 'top';
  if (slotKey === 'bottom') return granular === 'bottom';
  if (slotKey === 'shoes') return granular === 'shoes';
  if (slotKey === 'socks') return granular === 'socks';
  if (slotKey === 'acc_neck') return granular === 'neckwear' || granular === 'accessory';
  if (slotKey === 'acc_gloves') return granular === 'gloves' || granular === 'accessory';
  if (slotKey.startsWith('acc_')) return granular === 'accessory';
  return false;
}

/**
 * Pure, immutable Studio slot-swap applier used by `OutfitStudioView.jsx` and unit tests.
 * Fail-closed: verifies `slotKey` allowlist, owned garment existence, active status,
 * slot-category compatibility (blocks `onepiece` in `top`), and non-swimwear `onepiece` clearing.
 */
export function applyStudioSlotSwap<TSlots extends Record<string, GarmentRecord | null | undefined>>(
  currentSlots: TSlots,
  slotKey: string,
  replacementId: number,
  ownedGarments: ReadonlyArray<GarmentRecord>
): { readonly ok: boolean; readonly nextSlots: TSlots; readonly swappedGarment: GarmentRecord | null } {
  if (!ALLOWED_STUDIO_SWAP_SLOTS.has(slotKey) || FORBIDDEN_KEYS.has(slotKey)) {
    return { ok: false, nextSlots: currentSlots, swappedGarment: null };
  }
  const ownedMatch = ownedGarments.find(
    (g) => Number(g.id) === Number(replacementId) && (!g.status || g.status === 'active')
  );
  if (!ownedMatch || !isGarmentCompatibleWithStudioSlot(slotKey, ownedMatch)) {
    return { ok: false, nextSlots: currentSlots, swappedGarment: null };
  }
  const nextSlots: Record<string, GarmentRecord | null | undefined> = {
    ...currentSlots,
    [slotKey]: ownedMatch,
  };
  if (
    (slotKey === 'top' || slotKey === 'top_mid' || slotKey === 'bottom') &&
    nextSlots.onepiece &&
    !SWIMWEAR_RE.test(
      `${nextSlots.onepiece.category || ''} ${nextSlots.onepiece.subcategory || ''} ${nextSlots.onepiece.name || ''}`
    )
  ) {
    nextSlots.onepiece = null;
  }
  return { ok: true, nextSlots: nextSlots as TSlots, swappedGarment: ownedMatch };
}

export function buildStudioSwapSuggestions(params: {
  readonly data: OutfitExplanationData;
  readonly garments: ReadonlyArray<GarmentRecord>;
  readonly weather?: {
    readonly reading?: string;
    readonly avgTemp?: number;
    readonly isRainy?: boolean;
    readonly isRaining?: boolean;
    readonly isSnowy?: boolean;
    readonly isWindy?: boolean;
    readonly hasSnowIceAlert?: boolean;
    readonly hasExtremeHeatAlert?: boolean;
    readonly precipProb?: number | null;
  } | null;
}): StudioSwapSuggestion[] {
  const { data, garments, weather } = params;
  const garmentById = new Map<number, GarmentRecord>();
  for (const g of garments || []) {
    const gid = Number(g.id);
    if (Number.isSafeInteger(gid) && gid > 0) garmentById.set(gid, g);
  }
  const activeOwned = (garments || []).filter(
    (g) =>
      Number.isSafeInteger(Number(g.id)) &&
      Number(g.id) > 0 &&
      (!g.status || g.status === 'active')
  );
  const equippedIds = new Set((data.itemReasons || []).map((r) => r.garmentId));
  const isWeatherKnown =
    weather?.reading !== 'pending' && weather?.reading !== 'unavailable';
  const avgTemp =
    isWeatherKnown && typeof weather?.avgTemp === 'number' && Number.isFinite(weather.avgTemp)
      ? weather.avgTemp
      : null;
  const isRainy =
    isWeatherKnown &&
    Boolean(
      weather?.isRainy || weather?.isRaining || (Number(weather?.precipProb) || 0) >= 40
    );
  const isSnowy = isWeatherKnown && Boolean(weather?.isSnowy);
  const isWindy = isWeatherKnown && Boolean(weather?.isWindy);
  const hasSnowIceAlert = isWeatherKnown && Boolean(weather?.hasSnowIceAlert);
  const hasExtremeHeatAlert = isWeatherKnown && Boolean(weather?.hasExtremeHeatAlert);
  const thermalCtx =
    avgTemp !== null
      ? {
          avgTemp,
          isRainy,
          isSnowy,
          isWindy,
          hasSnowIceAlert,
          hasExtremeHeatAlert,
        }
      : null;
  const suggestions: StudioSwapSuggestion[] = [];
  const usedSlots = new Set<string>();

  const findReplacement = (
    slotKey: string,
    predicate: (g: GarmentRecord) => boolean,
    thermalOptions?: { readonly checkThermal?: boolean; readonly maxTier?: number }
  ): GarmentRecord | null => {
    const matches = activeOwned.filter(
      (g) =>
        !equippedIds.has(Number(g.id)) &&
        isGarmentCompatibleWithStudioSlot(slotKey, g) &&
        predicate(g)
    );
    if (!thermalCtx || !thermalOptions?.checkThermal) {
      return matches[0] || null;
    }
    const maxTier = Math.min(2, thermalOptions.maxTier ?? 2);
    let best: GarmentRecord | null = null;
    let bestTier = Infinity;
    for (const candidate of matches) {
      const tier = classifyItemThermalTier(candidate, thermalCtx);
      if (tier >= 3 || tier > maxTier) continue;
      if (tier < bestTier) {
        best = candidate;
        bestTier = tier;
      }
    }
    return best;
  };

  for (const item of (data.itemReasons || []).slice(0, 20)) {
    if (usedSlots.has(item.slotKey) || !ALLOWED_STUDIO_SWAP_SLOTS.has(item.slotKey)) continue;
    const itemText = `${item.name} ${item.nameEn} ${item.colorName} ${item.reasonKo} ${item.reasonEn}`;

    // 1. Rain / Suede protection swap
    if (isRainy && (item.slotKey === 'shoes' || item.slotKey === 'outer')) {
      const needsProtection =
        SUEDE_OR_CANVAS_RE.test(itemText) || !WATERPROOF_RE.test(itemText);
      if (needsProtection) {
        const rep = findReplacement(
          item.slotKey,
          (g) =>
            Boolean(g.water_resistant) ||
            WATERPROOF_RE.test(`${g.name || ''} ${g.fabric || ''} ${g.subcategory || ''}`),
          { checkThermal: true }
        );
        if (rep) {
          usedSlots.add(item.slotKey);
          const repNameKo = safeStr(rep.name, '대체 옷', 60);
          const repNameEn = safeStr(englishGarmentName(rep), 'replacement', 60);
          suggestions.push({
            key: `rain_swap_${item.slotKey}_${rep.id}`,
            slotKey: item.slotKey,
            reasonType: 'rain',
            labelKo: `비 오는 날 대비 ${withRo(repNameKo)} 교체`,
            labelEn: `Swap to ${repNameEn} for rain`,
            captionKo: `${safeStr(item.name, '', 50)} 대신 방수·가죽 소재로 비 오염을 줄여요.`,
            captionEn: `Replaces ${safeStr(englishGarmentName({ name: item.nameEn || item.name }), '', 50)} with weather-ready protection.`,
            currentGarmentId: item.garmentId,
            replacementGarment: rep,
          });
          continue;
        }
      }
    }

    // 2. Cold weather warmth swap
    if (avgTemp !== null && avgTemp <= 6 && (item.slotKey === 'outer' || item.slotKey === 'top')) {
      const rep = findReplacement(
        item.slotKey,
        (g) =>
          (typeof g.min_temp === 'number' && g.min_temp <= avgTemp) ||
          WARM_FABRIC_RE.test(`${g.name || ''} ${g.fabric || ''} ${g.subcategory || ''}`),
        { checkThermal: true }
      );
      if (rep && !WARM_FABRIC_RE.test(itemText)) {
        usedSlots.add(item.slotKey);
        const repNameKo = safeStr(rep.name, '대체 옷', 60);
        const repNameEn = safeStr(englishGarmentName(rep), 'replacement', 60);
        suggestions.push({
          key: `cold_swap_${item.slotKey}_${rep.id}`,
          slotKey: item.slotKey,
          reasonType: 'cold',
          labelKo: `추위 대비 ${withRo(repNameKo)} 보온 강화`,
          labelEn: `Swap to warmer ${repNameEn}`,
          captionKo: `기온 ${Math.round(avgTemp)}°C에 맞춰 보온성이 높은 보유 옷으로 바꿔요.`,
          captionEn: `Better thermal coverage for ${Math.round(avgTemp)}°C weather.`,
          currentGarmentId: item.garmentId,
          replacementGarment: rep,
        });
        continue;
      }
    }

    // 3. Heat breathability swap
    if (avgTemp !== null && avgTemp >= 25 && (item.slotKey === 'top' || item.slotKey === 'bottom')) {
      if (WARM_FABRIC_RE.test(itemText)) {
        const rep = findReplacement(
          item.slotKey,
          (g) =>
            COOL_FABRIC_RE.test(`${g.name || ''} ${g.fabric || ''} ${g.subcategory || ''}`) ||
            (typeof g.max_temp === 'number' && g.max_temp >= avgTemp)
        );
        if (rep) {
          usedSlots.add(item.slotKey);
          const repNameKo = safeStr(rep.name, '대체 옷', 60);
          const repNameEn = safeStr(englishGarmentName(rep), 'replacement', 60);
          suggestions.push({
            key: `heat_swap_${item.slotKey}_${rep.id}`,
            slotKey: item.slotKey,
            reasonType: 'heat',
            labelKo: `더운 날 대비 ${withRo(repNameKo)} 가볍게 교체`,
            labelEn: `Swap to lighter ${repNameEn}`,
            captionKo: `${Math.round(avgTemp)}°C 날씨에 통기성이 좋은 소재로 바꿔요.`,
            captionEn: `More breathable choice for ${Math.round(avgTemp)}°C heat.`,
            currentGarmentId: item.garmentId,
            replacementGarment: rep,
          });
          continue;
        }
      }
    }

    // 4. VPL / Sheer bright-bottom contrast check
    if (item.slotKey === 'bottom' && LIGHT_COLOR_RE.test(item.colorName || item.name)) {
      const rep = findReplacement(
        item.slotKey,
        (g) => DARK_COLOR_RE.test(`${g.color_name || ''} ${g.name || ''}`),
        { checkThermal: true }
      );
      if (rep) {
        usedSlots.add(item.slotKey);
        const repNameKo = safeStr(rep.name, '대체 하의', 60);
        const repNameEn = safeStr(englishGarmentName(rep), 'replacement', 60);
        suggestions.push({
          key: `vpl_swap_${item.slotKey}_${rep.id}`,
          slotKey: item.slotKey,
          reasonType: 'vpl',
          labelKo: `비침·오염 걱정 줄이는 ${withRo(repNameKo)} 교체`,
          labelEn: `Swap light bottom to ${repNameEn}`,
          captionKo: '밝은 하의 비침이 신경 쓰일 때 톤다운 하의로 바로 바꿀 수 있어요.',
          captionEn: 'Reduces sheer/VPL worry with a grounded dark neutral bottom.',
          currentGarmentId: item.garmentId,
          replacementGarment: rep,
        });
        continue;
      }
    }

    // 5. Wardrobe rotation swap (surface unworn/low-wear owned alternative)
    if (
      suggestions.length < 2 &&
      (item.slotKey === 'top' || item.slotKey === 'outer' || item.slotKey === 'shoes')
    ) {
      const currentGarment = garmentById.get(Number(item.garmentId));
      const maxTier =
        thermalCtx && currentGarment
          ? classifyItemThermalTier(currentGarment, thermalCtx)
          : 2;
      const rep = findReplacement(
        item.slotKey,
        (g) => safeInt(g.wear_count, 0) <= 3,
        { checkThermal: true, maxTier }
      );
      if (rep) {
        usedSlots.add(item.slotKey);
        const repNameKo = safeStr(rep.name, '대체 옷', 60);
        const repNameEn = safeStr(englishGarmentName(rep), 'replacement', 60);
        suggestions.push({
          key: `rotation_swap_${item.slotKey}_${rep.id}`,
          slotKey: item.slotKey,
          reasonType: 'rotation',
          labelKo: `덜 입은 ${withRo(repNameKo)} 분위기 전환`,
          labelEn: `Rotate in ${repNameEn}`,
          captionKo: `${safeStr(item.name, '', 50)} 대신 활용도가 낮은 보유 옷으로 바로 입어보세요.`,
          captionEn: `Try a fresher piece from your closet in place of ${safeStr(englishGarmentName({ name: item.nameEn || item.name }), '', 50)}.`,
          currentGarmentId: item.garmentId,
          replacementGarment: rep,
        });
      }
    }
  }

  return suggestions.slice(0, 3);
}

export function buildOutfitNotesA2uiMessages(params: {
  readonly data: OutfitExplanationData;
  readonly suggestions: ReadonlyArray<StudioSwapSuggestion>;
  readonly lang: 'ko' | 'en';
}): A2uiAgentToRendererMessage[] {
  const isEn = params.lang === 'en';
  const checklistItems =
    params.suggestions.length > 0
      ? params.suggestions.map((s) => ({
          key: safeToken(s.key, 'swap_suggestion', 64),
          label: isEn ? s.labelEn : s.labelKo,
          caption: isEn ? s.captionEn : s.captionKo,
          checked: false,
          slotKey: s.slotKey,
          swapGarmentId: Number(s.replacementGarment.id),
          swapLabel: isEn
            ? `Swap slot to ${safeStr(englishGarmentName(s.replacementGarment), 'item', 60)}`
            : `${withRo(safeStr(s.replacementGarment.name, '아이템', 60))} 바로 교체`,
        }))
      : [
          {
            key: 'notes_all_clear',
            label: isEn
              ? 'Weather, tone, and fabric balance look solid today'
              : '오늘 날씨와 톤·소재 균형이 안정적으로 맞춰졌어요',
            caption: isEn
              ? 'No urgent swaps needed for this look'
              : '지금 조합 그대로 입어도 무리가 없어요',
            checked: true,
          },
        ];

  return [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: cleanSurfaceId(
          'studio_notes_brief',
          `L${params.data.lookNumber}_S${params.data.slotNumber}`
        ),
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components: [
          {
            id: 'root',
            component: 'Column',
            gap: 'sm',
            children: ['notes_metrics', 'notes_swaps'],
          },
          {
            id: 'notes_metrics',
            component: 'AtelierMetricStrip',
            metrics: { '@path': '/metrics' },
          },
          {
            id: 'notes_swaps',
            component: 'ChecklistGroup',
            compact: true,
            title: { '@path': '/swapTitle' },
            items: { '@path': '/swapItems' },
          },
        ],
        dataModel: {
          metrics: [
            {
              label: isEn ? 'Look Option' : '코디 구성',
              value: `Look ${params.data.lookNumber} · #${params.data.slotNumber}`,
              tone: 'neutral',
            },
            {
              label: isEn ? 'Equipped' : '착용 아이템',
              value: isEn
                ? `${params.data.itemReasons.length} pcs`
                : `${params.data.itemReasons.length}벌`,
              tone: 'neutral',
            },
            {
              label: isEn ? '1-Tap Swaps' : '1탭 교체 제안',
              value: isEn ? `${params.suggestions.length} ready` : `${params.suggestions.length}건`,
              tone: params.suggestions.length > 0 ? 'low' : 'neutral',
            },
          ],
          swapTitle: isEn ? '1-Tap Styling Swaps & Checks' : '코디 1탭 교체 & 체크 제안',
          swapItems: checklistItems,
        },
        '@metadata': { journeyId: 'UPM-STUDIO-03', llmCostKrw: 0 },
      },
    },
  ];
}
