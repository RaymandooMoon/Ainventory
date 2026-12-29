/**
 * server/a2uiDecisionBuilder.js
 * ---------------------------------------------------------------------------
 * Wave 3 — Deterministic, Zero-LLM-Cost (`₩0`) Server-Side A2UI 1.0 Builders
 * for Mobile Decision Sheets (Variant B: Editorial Maison Story Report):
 *   1. `buildShoppingDecisionA2uiSurface` (`POST /api/shopping/analyze`, `UPM-CLOSET-04`)
 *   2. `buildTravelPackingA2uiSurface` (`GET/POST/PATCH /api/packing-lists`, `UPM-CAL-03`)
 *
 * Security Invariants:
 *   - Protocol version pinned to `'1.0'` and catalog pinned to Atelier v1.0.
 *   - Zero raw `data:` or untrusted URLs inside `dataModel`; garment references
 *     contain ONLY integer `garmentId` keys hydrated client-side against the
 *     authenticated user's authorized closet map.
 *   - Null-prototype lookup tables & forbidden prototype-key stripping (`M-02`, `M-03`).
 *   - Control-character stripping and strict hex color validation (`L-08`).
 *   - Strictly zero extra LLM API calls (preserves USCPA 65% gross margin guard).
 */

const A2UI_VERSION = '1.0';
const ATELIER_CATALOG_ID = 'https://ainvtry.com/a2ui/v1_0/catalogs/atelier/catalog.json';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_SWAP_CATEGORIES = new Set([
  'outer',
  'top',
  'bottom',
  'shoes',
  'accessory',
  'underwear',
  'socks',
  'neckwear',
  'gloves',
]);

function stripControlChars(input) {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) out += input[i];
  }
  return out;
}

function safeInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function safeStr(value, fallback = '', maxLen = 180) {
  if (typeof value !== 'string') return fallback;
  const cleaned = stripControlChars(value).trim().slice(0, maxLen);
  return cleaned || fallback;
}

function safeToken(value, fallback, maxLen = 64) {
  const cleaned = safeStr(value, '', maxLen);
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned)) return fallback;
  return cleaned;
}

function safeHexColor(value, fallback = '#3A3B3E') {
  const raw = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : fallback;
}

function formatKrwLabel(amount, lang = 'ko') {
  const n = Math.max(0, safeInt(amount, 0));
  if (n <= 0) return lang === 'en' ? 'N/A' : '가격 미입력';
  return `₩${n.toLocaleString('en-US')}`;
}

function toSafeSurfaceId(prefix, seed) {
  const clean = String(seed ?? 'live')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 32);
  return `${prefix}_${clean || 'live'}`;
}

/**
 * Builds an A2UI 1.0 surface envelope for `POST /api/shopping/analyze` (`UPM-CLOSET-04`).
 *
 * @param {{
 *   checkId?: number | null,
 *   candidate?: Record<string, any>,
 *   analysis?: Record<string, any>,
 *   lang?: 'ko' | 'en',
 * }} params
 */
export function buildShoppingDecisionA2uiSurface({
  checkId = null,
  candidate = {},
  analysis = {},
  lang = 'ko',
} = {}) {
  const isEn = lang === 'en';
  const verdict = String(analysis.verdict || 'consider').toLowerCase();
  const isUnknown = verdict === 'unknown';
  const verdictTone = verdict === 'skip' ? 'skip' : verdict === 'buy' ? 'buy' : 'caution';
  const maxSim = Math.max(0, Math.min(100, safeInt(analysis.maxSimilarity, 0)));
  const similarCount = Math.max(0, safeInt(analysis.similarCount, 0));
  const price = Math.max(0, safeInt(candidate.price, 0));
  const cpw10 =
    analysis.estimatedCpw10Wears !== null && analysis.estimatedCpw10Wears !== undefined
      ? Math.max(0, safeInt(analysis.estimatedCpw10Wears, 0))
      : price > 0
        ? Math.round(price / 10)
        : 0;

  const similarItems = Array.isArray(analysis.similarItems) ? analysis.similarItems : [];
  const topSimilar = similarItems[0] || null;
  const topSimilarId =
    topSimilar && Number.isSafeInteger(Number(topSimilar.id)) && Number(topSimilar.id) > 0
      ? Number(topSimilar.id)
      : 0;
  const sleeperSimilar = similarItems.find((item) => safeInt(item?.wear_count, 0) === 0) || null;

  const candidateName = safeStr(
    candidate.candidate_name || candidate.name,
    isEn ? 'Store Candidate' : '매장 후보 아이템',
    120
  );
  const partnerInsight = safeStr(analysis.partnerInsight || '', '', 220);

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
          ? 'No close overlap in your current closet'
          : '옷장과 겹치지 않는 새로운 스타일이에요'
        : isEn
          ? 'Check the fit against your existing closet pieces'
          : '비슷한 분위기의 옷과 핏·소재를 먼저 비교해 보세요';

  const metrics = [
    {
      label: isEn ? 'Est. 10-Wear CPW' : '10회 예상 CPW',
      value: cpw10 > 0 ? formatKrwLabel(cpw10, lang) : isEn ? 'Add price' : '가격 입력',
      tone: 'neutral',
    },
    isUnknown
      ? {
          label: isEn ? 'Comparison' : '비교 상태',
          value: isEn ? 'Not compared' : '비교하지 못함',
          tone: 'neutral',
        }
      : verdictTone === 'buy'
        ? {
            label: isEn ? 'Compatible Pieces' : '어울리는 보유 옷',
            value: isEn
              ? `${Math.max(0, safeInt(analysis.compatibleCount, 0))} items`
              : `${Math.max(0, safeInt(analysis.compatibleCount, 0))}벌`,
            tone: 'low',
          }
        : {
            label: isEn ? 'Save by Skipping' : '패스 시 절약',
            value: price > 0 ? formatKrwLabel(price, lang) : isEn ? 'Avoid dup' : '중복 방지',
            tone: 'low',
          },
    ...(isUnknown
      ? []
      : [
          {
            label: isEn ? 'Skip Bonus' : '절약 보너스',
            value: '+35 XP',
            tone: verdictTone === 'skip' ? 'low' : 'neutral',
          },
        ]),
  ];

  const checklistItems = [];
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
    if (sleeperSimilar && safeStr(sleeperSimilar.name)) {
      checklistItems.push({
        key: `wear_sleeper_${safeInt(sleeperSimilar.id, 1)}`,
        label: isEn
          ? `Wear unworn "${safeStr(sleeperSimilar.name, '', 60)}" once before buying`
          : `잠자는 "${safeStr(sleeperSimilar.name, '', 60)}" 먼저 1회 입기`,
        caption: isEn ? '0 wears recorded in your closet' : '보유 중 · 0회 착용 기록',
        checked: false,
      });
    } else if (topSimilar && safeStr(topSimilar.name)) {
      checklistItems.push({
        key: `compare_similar_${topSimilarId || 1}`,
        label: isEn
          ? `Compare silhouette with "${safeStr(topSimilar.name, '', 60)}"`
          : `보유한 "${safeStr(topSimilar.name, '', 60)}"과 핏·소재 비교`,
        caption: isEn ? `${maxSim}% similarity` : `유사도 ${maxSim}%`,
        checked: false,
      });
    }
    checklistItems.push({
      key: 'check_pairing_fit',
      label: isEn
        ? 'Check at least 2 outfits with owned closet items'
        : '보유한 하의·아우터와 2가지 이상 코디 확인',
      caption: isEn
        ? `${Array.isArray(analysis.pairingOutfits) ? analysis.pairingOutfits.length : 0} pairing combinations ready`
        : `${Array.isArray(analysis.pairingOutfits) ? analysis.pairingOutfits.length : 0}개 매칭 조합 준비됨`,
      checked: false,
    });
  }

  const pairingOutfits = Array.isArray(analysis.pairingOutfits) ? analysis.pairingOutfits : [];
  const firstPairing = pairingOutfits[0] || null;
  const firstPairingIds = Array.isArray(firstPairing?.existingItems)
    ? firstPairing.existingItems
        .map((g) => Number(g?.id))
        .filter((id) => Number.isSafeInteger(id) && id > 0)
        .slice(0, 4)
    : [];

  const surfaceId = toSafeSurfaceId('shopping_decision', checkId ?? 'preview');
  const rootChildren = ['verdict_card', 'decision_checklist'];
  const components = [
    {
      id: 'root',
      component: 'Column',
      gap: 'md',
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
      primaryAction: {
        label: isUnknown
          ? isEn
            ? 'Skip'
            : '패스하기'
          : price > 0
            ? isEn
              ? `Skip & Save ${formatKrwLabel(price, 'en')}`
              : `패스하고 ${formatKrwLabel(price, 'ko')} 절약 기록`
            : isEn
              ? 'Skip & Log Decision'
              : '패스하고 절약 기록',
      },
      secondaryAction:
        topSimilarId > 0
          ? { label: isEn ? 'Inspect Similar Owned' : '비슷한 보유 옷 보기' }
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

  if (partnerInsight) {
    rootChildren.splice(1, 0, 'partner_insight_text');
    components.push({
      id: 'partner_insight_text',
      component: 'Text',
      variant: 'caption',
      text: { '@path': '/partnerInsight' },
    });
  }

  if (firstPairingIds.length > 0) {
    rootChildren.push('pairing_outfit_card');
    components.push({
      id: 'pairing_outfit_card',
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

  return [
    {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId,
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
          },
          candidate: {
            name: candidateName,
            category: safeToken(candidate.category, 'top', 40),
            subcategory: safeToken(candidate.subcategory, 'knit', 40),
            colorName: safeStr(candidate.color_name || candidate.colorName, isEn ? 'Neutral' : '차콜', 40),
            colorHex: safeHexColor(candidate.color_hex || candidate.colorHex, '#3A3B3E'),
            price,
          },
          metrics,
          partnerInsight,
          checklistTitle: isEn ? 'Before You Decide' : '결제 전 체크 제안',
          checklistItems,
          pairing: {
            title: safeStr(
              firstPairing?.label,
              isEn ? 'Owned Closet Pairing Preview' : '보유 옷과 바로 입는 조합',
              80
            ),
            metaChips: [
              isEn ? `${firstPairingIds.length} owned items` : `보유 ${firstPairingIds.length}벌`,
              isEn ? 'Ready for Studio' : '스튜디오 시착 가능',
            ],
            garmentIds: firstPairingIds,
            garments: firstPairingIds.map((id) => ({ id })),
          },
        },
        '@metadata': {
          journeyId: 'UPM-CLOSET-04',
          llmCostKrw: 0,
        },
      },
    },
  ];
}

const CLIMATE_BRIEF_MAP = Object.freeze(
  Object.assign(Object.create(null), {
    mild: { temp: 16, ko: '온화함 · 16°C', en: 'Mild · 16°C' },
    cool: { temp: 10, ko: '서늘함 · 10°C', en: 'Cool · 10°C' },
    cold: { temp: 3, ko: '추움 · 3°C', en: 'Cold · 3°C' },
    warm: { temp: 25, ko: '더움 · 25°C', en: 'Warm · 25°C' },
    rainy: { temp: 13, ko: '비 · 장마 · 13°C', en: 'Rainy · 13°C' },
  })
);

function resolveClimateMeta(rawClimate) {
  const key = String(rawClimate || 'mild').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(CLIMATE_BRIEF_MAP, key)) {
    return { key, meta: CLIMATE_BRIEF_MAP[key] };
  }
  return { key: 'mild', meta: CLIMATE_BRIEF_MAP.mild };
}

/**
 * Builds a deterministic A2UI 1.0 surface for a travel packing list (`UPM-CAL-03`).
 *
 * @param {{
 *   list: Record<string, any>,
 *   garments?: Array<Record<string, any>>,
 *   unwashedGarmentIds?: number[],
 *   lang?: 'ko' | 'en',
 * }} params
 */
export function buildTravelPackingA2uiSurface({
  list,
  garments = [],
  unwashedGarmentIds = [],
  lang = 'ko',
} = {}) {
  const isEn = lang === 'en';
  if (!list || typeof list !== 'object') return [];

  const items = Array.isArray(list.items) ? list.items : [];
  const packedCount = items.filter((it) => Boolean(it?.packed ?? it?.checked)).length;
  const totalCount = items.length;
  const pct = totalCount > 0 ? Math.round((packedCount / totalCount) * 100) : 0;

  const sMs = Date.parse(String(list.start_date || ''));
  const eMs = Date.parse(String(list.end_date || ''));
  const days =
    Number.isFinite(sMs) && Number.isFinite(eMs) && eMs >= sMs
      ? Math.max(1, Math.min(21, Math.round((eMs - sMs) / 86400000) + 1))
      : 3;

  const { key: climateKey, meta: climateMeta } = resolveClimateMeta(list.climate);

  const unwashedSet = new Set(
    (Array.isArray(unwashedGarmentIds) ? unwashedGarmentIds : [])
      .map((id) => Number(id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  );
  const packedIds = new Set(
    items
      .map((it) => Number(it?.garment_id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  );

  const ownedGarments = Array.isArray(garments) ? garments : [];

  const findCleanAlternative = (garmentId, category) => {
    const cat = String(category || '').trim().toLowerCase();
    if (!cat || cat === 'essential' || FORBIDDEN_KEYS.has(cat)) return 0;
    const alt = ownedGarments.find((g) => {
      const gid = Number(g?.id);
      return (
        Number.isSafeInteger(gid) &&
        gid > 0 &&
        gid !== garmentId &&
        !packedIds.has(gid) &&
        !unwashedSet.has(gid) &&
        String(g?.category || '').trim().toLowerCase() === cat &&
        String(g?.status || 'active') === 'active'
      );
    });
    return alt ? Number(alt.id) : 0;
  };

  let unwashedHitCount = 0;
  const checklistItems = items.slice(0, 18).map((item, idx) => {
    const gid = Number(item?.garment_id || 0);
    const isUnwashed = gid > 0 && unwashedSet.has(gid);
    if (isUnwashed) unwashedHitCount += 1;
    const swapGarmentId = gid > 0 ? findCleanAlternative(gid, item?.category) : 0;
    const isPacked = Boolean(item?.packed !== undefined ? item.packed : item?.checked);
    const key = safeToken(item?.key, `pack_${idx}`, 64);
    const rawCat = String(item?.category || '').trim().toLowerCase();
    const safeSlotKey = ALLOWED_SWAP_CATEGORIES.has(rawCat) ? rawCat : 'top';

    return {
      key,
      itemIndex: idx,
      label: safeStr(item?.name, isEn ? `Item ${idx + 1}` : `아이템 ${idx + 1}`, 90),
      caption: isUnwashed
        ? isEn
          ? 'Currently in laundry basket · tap swap for a clean piece'
          : '세탁 바구니에 있어요 · 오른쪽 버튼으로 깨끗한 옷 교체'
        : safeToken(item?.category, '', 32),
      checked: isPacked,
      packed: isPacked,
      ...(swapGarmentId > 0
        ? {
            swapGarmentId,
            slotKey: safeSlotKey,
            swapLabel: isEn ? 'Swap with clean closet item' : '다른 보유 옷으로 1탭 교체',
          }
        : {}),
    };
  });

  const surfaceId = toSafeSurfaceId('travel_packing', list.id ?? 'active');
  const rootChildren = ['packing_metrics', 'packing_checklist'];
  const components = [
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

  if (unwashedHitCount > 0) {
    rootChildren.splice(1, 0, 'laundry_alert');
    components.push({
      id: 'laundry_alert',
      component: 'Text',
      variant: 'caption',
      text: { '@path': '/laundryAlert' },
    });
  }

  return [
    {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId,
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components,
        dataModel: {
          metrics: [
            {
              label: isEn ? 'Climate Brief' : '현지 날씨',
              value: isEn ? climateMeta.en : climateMeta.ko,
              tone: climateKey === 'rainy' || climateKey === 'cold' ? 'medium' : 'neutral',
            },
            {
              label: isEn ? 'Capsule Plan' : '캡슐 구성',
              value: isEn ? `${totalCount} pcs / ${days}d` : `${totalCount}벌 · ${days}일`,
              tone: 'neutral',
            },
            {
              label: isEn ? 'Packed' : '패킹 진행률',
              value: `${packedCount}/${totalCount} (${pct}%)`,
              tone: pct === 100 ? 'low' : 'neutral',
            },
          ],
          laundryAlert: isEn
            ? `${unwashedHitCount} item(s) in this list are currently in your laundry basket. Swap or wash before departure.`
            : `세탁 바구니에 담긴 옷 ${unwashedHitCount}벌이 포함되어 있어요. 출발 전 세탁하거나 바로 교체해 보세요.`,
          checklistTitle: isEn
            ? `Quick Pack & 1-Tap Swap (${packedCount}/${totalCount})`
            : `패킹 체크 & 1탭 교체 (${packedCount}/${totalCount})`,
          checklistItems,
        },
        '@metadata': {
          journeyId: 'UPM-CAL-03',
          listId: safeInt(list.id, 0),
          llmCostKrw: 0,
        },
      },
    },
  ];
}
