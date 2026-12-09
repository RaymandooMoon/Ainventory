/**
 * server/a2uiClosetBuilder.js
 * ---------------------------------------------------------------------------
 * Wave 1 — Server-side A2UI 1.0 declarative surface builder for Always-On
 * Closet AI (`UPM-AI-01`).
 *
 * Produces strictly wire-compatible A2UI v1.0 messages targeting
 * `https://ainvtry.com/a2ui/catalogs/atelier/v1` (Polished Variant A:
 * 2x2 Editorial Outfit Card + Duplicate Purchase Verdict Card + Refinement Chips).
 *
 * Security invariants:
 *   - Every garment hydrated into `dataModel` is looked up strictly from the
 *     caller's authorized `rawGarments` rows (never trusting raw model URLs).
 *   - All URLs are checked against safe relative `/uploads/`, `/seed/`, `/assets/`
 *     or credential-free `https:` origins.
 *   - No HTML, scripts, v0.9 `theme`, or unapproved component types are ever emitted.
 */

import crypto from 'node:crypto';
import { analyzeShoppingCandidate } from './engine.js';

export const A2UI_PROTOCOL_VERSION = '1.0';
export const A2UI_MEDIA_TYPE = 'application/a2ui+json';
export const ATELIER_CATALOG_ID = 'https://ainvtry.com/a2ui/v1_0/catalogs/atelier/catalog.json';

const SAFE_RELATIVE_PREFIXES = ['/uploads/', '/seed/', '/assets/'];

const DUPLICATE_INTENT_RE =
  /중복|살까|사도\s*될|구매\s*(전|고민|체크|판독)|비슷한\s*(옷|코트|자켓|니트|팬츠|바지|신발|가방)|패스|duplicate|should\s+i\s+buy|similar\s+(coat|jacket|knit|pants|shoes|bag)/i;

const COLOR_HINTS = [
  { re: /블랙|검정|검은|black/i, name: '블랙', nameEn: 'black', hex: '#1C1C1E' },
  { re: /차콜|진회색|charcoal/i, name: '차콜', nameEn: 'charcoal', hex: '#3A3A3C' },
  { re: /그레이|회색|gray|grey/i, name: '그레이', nameEn: 'gray', hex: '#8E8E93' },
  { re: /네이비|남색|navy/i, name: '네이비', nameEn: 'navy', hex: '#1E273B' },
  { re: /아이보리|크림|화이트|흰|ivory|cream|white/i, name: '아이보리', nameEn: 'ivory', hex: '#F5F2EB' },
  { re: /베이지|카멜|탄|beige|camel|tan/i, name: '베이지', nameEn: 'beige', hex: '#C8B89E' },
  { re: /브라운|갈색|초코|brown/i, name: '브라운', nameEn: 'brown', hex: '#5C4332' },
  { re: /올리브|카키|그린|olive|khaki|green/i, name: '카키', nameEn: 'olive', hex: '#55604A' },
  { re: /블루|데님|청|blue|denim/i, name: '블루', nameEn: 'blue', hex: '#3B5B8A' },
];

const CATEGORY_HINTS = [
  { re: /코트|coat/i, category: 'outer', subcategory: 'coat', labelKo: '코트', labelEn: 'coat', fallbackPrice: 420_000 },
  { re: /블레이저|자켓|재킷|점퍼|패딩|트렌치|blazer|jacket|trench/i, category: 'outer', subcategory: 'jacket', labelKo: '아우터', labelEn: 'jacket', fallbackPrice: 320_000 },
  { re: /니트|스웨터|가디건|knit|sweater|cardigan/i, category: 'top', subcategory: 'knit', labelKo: '니트', labelEn: 'knit', fallbackPrice: 180_000 },
  { re: /셔츠|블라우스|티셔츠|맨투맨|후드|shirt|blouse|tee|hoodie/i, category: 'top', subcategory: 'shirt', labelKo: '상의', labelEn: 'top', fallbackPrice: 140_000 },
  { re: /슬랙스|팬츠|바지|데님|청바지|스커트|slacks|pants|jeans|denim|skirt/i, category: 'bottom', subcategory: 'slacks', labelKo: '하의', labelEn: 'bottom', fallbackPrice: 190_000 },
  { re: /로퍼|부츠|스니커즈|구두|운동화|신발|loafer|boots|sneakers|shoes/i, category: 'shoes', subcategory: 'loafer', labelKo: '신발', labelEn: 'shoes', fallbackPrice: 280_000 },
  { re: /가방|토트|백팩|크로스백|bag|tote/i, category: 'bag', subcategory: 'tote', labelKo: '가방', labelEn: 'bag', fallbackPrice: 350_000 },
];

function hasControlChar(str) {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function stripControlChars(str) {
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    out += code <= 0x1f || code === 0x7f ? ' ' : str[i];
  }
  return out;
}

function isSafeImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (hasControlChar(trimmed)) return false;
  if (trimmed.startsWith('/')) {
    if (
      trimmed.startsWith('//') ||
      trimmed.includes('..') ||
      trimmed.includes('\\') ||
      /%2e/i.test(trimmed) ||
      /%5c/i.test(trimmed)
    ) {
      return false;
    }
    return SAFE_RELATIVE_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function cleanText(raw, maxLen = 140) {
  return stripControlChars(String(raw ?? ''))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatKrw(amount, lang) {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  if (safe <= 0) return lang === 'en' ? '₩0' : '₩0';
  return `₩${safe.toLocaleString('en-US')}`;
}

function parsePriceHint(message) {
  const text = String(message || '');
  const manMatch = text.match(/(\d+(?:\.\d+)?)\s*만\s*원?/);
  if (manMatch) {
    const val = Math.round(Number(manMatch[1]) * 10_000);
    if (Number.isFinite(val) && val > 0) return val;
  }
  const wonMatch = text.match(/(?:₩|￦)?\s*(\d{2,3}(?:,\d{3})+)\s*원?/);
  if (wonMatch) {
    const val = Number(wonMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0) return val;
  }
  return 0;
}

/**
 * Detects duplicate-purchase / shopping-check intent from user chat text and
 * runs `analyzeShoppingCandidate` directly against the user's real owned garments.
 */
export function evaluateChatDuplicateIntent(message, rawGarments = [], lang = 'ko') {
  const text = String(message || '').trim();
  if (!text || !DUPLICATE_INTENT_RE.test(text)) return null;
  const activeGarments = Array.isArray(rawGarments) ? rawGarments.filter(Boolean) : [];
  if (activeGarments.length === 0) return null;

  const catHint =
    CATEGORY_HINTS.find((h) => h.re.test(text)) ||
    CATEGORY_HINTS[0];
  const colorHint =
    COLOR_HINTS.find((h) => h.re.test(text)) || { name: '블랙', nameEn: 'black', hex: '#1C1C1E' };
  const parsedPrice = parsePriceHint(text);
  const candidateName =
    lang === 'en'
      ? `${colorHint.nameEn} ${catHint.labelEn}`
      : `${colorHint.name} ${catHint.labelKo}`;

  const analysis = analyzeShoppingCandidate(
    {
      name: candidateName,
      category: catHint.category,
      subcategory: catHint.subcategory,
      color_name: colorHint.name,
      color_hex: colorHint.hex,
      price: parsedPrice || catHint.fallbackPrice,
    },
    activeGarments
  );

  const avgSimilarPrice =
    analysis.similarItems.length > 0
      ? Math.round(
          analysis.similarItems.reduce((sum, item) => sum + Math.max(0, Number(item.price || 0)), 0) /
            analysis.similarItems.length
        )
      : 0;
  const estimatedSavingKrw = parsedPrice || avgSimilarPrice || catHint.fallbackPrice;

  return {
    candidateName,
    category: catHint.category,
    subcategory: catHint.subcategory,
    colorName: colorHint.name,
    colorHex: colorHint.hex,
    labelKo: catHint.labelKo,
    labelEn: catHint.labelEn,
    estimatedSavingKrw,
    analysis,
  };
}

function deriveOutfitTitle({ message, weather, garments, lang }) {
  const q = String(message || '').toLowerCase();
  const cond = String(weather?.condition || weather?.summary || '').toLowerCase();
  const isRain = /비|장마|rain|shower|drizzle/i.test(q) || /비|장마|rain|shower|drizzle/i.test(cond);
  const isMeeting = /출근|미팅|회의|오피스|격식|하객|office|meeting|work|formal/i.test(q);
  const isDormant = /안\s*입|잠자|미착용|묵혀|dormant|unworn/i.test(q);
  const isCasual = /캐주얼|주말|데이트|카페|casual|weekend|date/i.test(q);
  const hasDormantPick = garments.some((g) => Number(g.wearCount || 0) === 0);

  if (lang === 'en') {
    if (isRain && isMeeting) return 'Calm Rainy-Day Meeting Look';
    if (isRain) return 'Rain-Ready Wardrobe Look';
    if (isMeeting) return 'Clean Office & Meeting Look';
    if (isDormant || hasDormantPick) return 'Unworn Piece Revival Look';
    if (isCasual) return 'Relaxed Weekend Look';
    return 'Curated Wardrobe Look';
  }

  if (isRain && isMeeting) return '비 오는 날 차분한 미팅 코디';
  if (isRain) return '비 예보 대비 깔끔한 데일리 코디';
  if (isMeeting) return '단정한 출근 · 미팅 코디';
  if (isDormant || hasDormantPick) return '잠자는 옷을 살린 맞춤 코디';
  if (isCasual) return '편안한 주말 캐주얼 코디';
  return '내 옷장 맞춤 추천 코디';
}

function buildOutfitMetaChips({ garments, weather, lang }) {
  const chips = [];
  const hasUnworn = garments.some((g) => Number(g.wearCount || 0) === 0);
  if (hasUnworn) {
    chips.push(lang === 'en' ? 'Unworn piece' : '미착용 활용');
  }
  const rawTemp = Number(weather?.tempC);
  if (Number.isFinite(rawTemp)) {
    const rounded = Math.round(rawTemp);
    const cond = cleanText(weather?.condition || weather?.summary || '', 18);
    chips.push(cond ? `${rounded}°C ${cond}` : `${rounded}°C`);
  }
  chips.push(lang === 'en' ? `${garments.length} pieces` : `${garments.length}벌`);
  return chips;
}

function buildRefinementChips({ hasDuplicateCard, weather, lang }) {
  if (lang === 'en') {
    if (hasDuplicateCard) {
      return [
        { id: 'style-owned', label: 'Style owned coats', prompt: 'Style outfits using the similar coat I already own' },
        { id: 'more-casual', label: 'More casual', prompt: 'Adjust this outfit to feel more casual' },
        { id: 'swap-shoes', label: 'Waterproof shoes', prompt: 'Swap only the shoes for rain-friendly footwear' },
      ];
    }
    return [
      { id: 'swap-outer', label: 'Swap outerwear', prompt: 'Swap only the outerwear in this outfit' },
      { id: 'more-casual', label: 'More casual', prompt: 'Adjust this outfit to feel more casual' },
      {
        id: 'swap-shoes',
        label: weather?.tempC != null && Number(weather.tempC) <= 15 ? 'Rain-ready shoes' : 'Swap shoes',
        prompt: 'Swap only the shoes for a cleaner balance',
      },
    ];
  }

  if (hasDuplicateCard) {
    return [
      { id: 'style-owned', label: '보유 코트로 코디', prompt: '이미 가지고 있는 비슷한 코트로 코디해 줘' },
      { id: 'more-casual', label: '더 캐주얼하게', prompt: '이 조합에서 조금 더 캐주얼하게 바꿔 줘' },
      { id: 'swap-outer', label: '아우터만 교체', prompt: '이 조합에서 아우터만 다른 옷으로 교체해 줘' },
    ];
  }

  return [
    { id: 'swap-outer', label: '아우터만 교체', prompt: '이 코디에서 아우터만 다른 보유 옷으로 교체해 줘' },
    { id: 'more-casual', label: '더 캐주얼하게', prompt: '이 코디를 조금 더 캐주얼한 분위기로 바꿔 줘' },
    { id: 'swap-shoes', label: '신발 방수용으로', prompt: '이 코디에서 신발만 비 오는 날 신기 좋은 걸로 바꿔 줘' },
  ];
}

function hydrateGarmentList(suggestedGarmentIds, rawGarments, digestItems) {
  const rawById = new Map();
  for (const row of Array.isArray(rawGarments) ? rawGarments : []) {
    const id = Number(row?.id);
    if (Number.isSafeInteger(id) && id > 0) {
      rawById.set(id, row);
    }
  }
  const digestById = new Map();
  for (const item of Array.isArray(digestItems) ? digestItems : []) {
    const id = Number(item?.id);
    if (Number.isSafeInteger(id) && id > 0) {
      digestById.set(id, item);
    }
  }

  const out = [];
  const seen = new Set();
  for (const rawId of Array.isArray(suggestedGarmentIds) ? suggestedGarmentIds : []) {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    const row = rawById.get(id);
    const dig = digestById.get(id);
    if (!row && !dig) continue;
    seen.add(id);
    const safeUrl = row?.image_url && isSafeImageUrl(row.image_url) ? String(row.image_url).trim() : '';
    out.push({
      id,
      name: cleanText(row?.name || dig?.name || `#${id}`, 80),
      brand: cleanText(row?.brand || dig?.brand || '', 48),
      category: cleanText(row?.category || dig?.category || 'top', 24),
      wearCount: Math.max(0, Number(row?.wear_count ?? dig?.wearCount ?? 0)),
      imageUrl: safeUrl,
      rarityTier: cleanText(dig?.grade || 'normal', 24).toLowerCase(),
    });
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Builds a complete, validated A2UI v1.0 message array for a single Always-On
 * Closet AI assistant turn (Polished Variant A).
 *
 * @param {{
 *   surfaceId?: string;
 *   replyText?: string;
 *   digest?: { items?: Array<Record<string, any>> };
 *   rawGarments?: Array<Record<string, any>>;
 *   suggestedGarmentIds?: Array<number | string>;
 *   message?: string;
 *   weather?: { tempC?: number | null; condition?: string; summary?: string } | null;
 *   lang?: string;
 * }} params
 */
export function buildClosetA2uiMessages({
  surfaceId,
  replyText = '',
  digest = { items: [] },
  rawGarments = [],
  suggestedGarmentIds = [],
  message = '',
  weather = null,
  lang = 'ko',
}) {
  const safeLang = lang === 'en' ? 'en' : 'ko';
  const resolvedSurfaceId =
    cleanText(surfaceId, 64) || `a2ui_closet_${crypto.randomBytes(6).toString('hex')}`;

  const hydratedGarments = hydrateGarmentList(suggestedGarmentIds, rawGarments, digest?.items);
  const duplicateResult = evaluateChatDuplicateIntent(message, rawGarments, safeLang);

  // If no structured garments AND no duplicate check, return an empty list so
  // pure conversational turns (e.g. empty closet onboarding) stay crisp text-only.
  if (hydratedGarments.length === 0 && !duplicateResult) {
    return { surfaceId: null, messages: [] };
  }

  const rootChildren = [];
  const components = [];
  const dataModel = {
    lang: safeLang,
    replySummary: cleanText(replyText, 400),
  };

  if (hydratedGarments.length > 0) {
    const outfitTitle = deriveOutfitTitle({
      message,
      weather,
      garments: hydratedGarments,
      lang: safeLang,
    });
    const metaChips = buildOutfitMetaChips({
      garments: hydratedGarments,
      weather,
      lang: safeLang,
    });

    rootChildren.push('outfit_card');
    components.push({
      id: 'outfit_card',
      component: 'AtelierOutfitCard',
      title: { '@path': '/outfit/title' },
      metaChips: { '@path': '/outfit/metaChips' },
      garments: { '@path': '/outfit/garments' },
      garmentIds: { '@path': '/outfit/garmentIds' },
      saved: { '@path': '/outfit/saved' },
      loggedToday: { '@path': '/outfit/loggedToday' },
      swapEnabled: true,
      primaryAction: {
        name: 'equipOutfitInStudio',
        label: safeLang === 'en' ? 'Try On in Studio' : '스튜디오 입혀보기',
      },
      saveAction: {
        name: 'saveRecommendedOutfit',
        label: safeLang === 'en' ? 'Save Outfit' : '코디 저장',
      },
      logWearAction: {
        name: 'logWearToday',
        label: safeLang === 'en' ? 'Log Wear Today' : '오늘 착용 기록',
      },
      '@accessibility': {
        label: outfitTitle,
        role: 'region',
      },
    });

    dataModel.outfit = {
      title: outfitTitle,
      metaChips,
      garments: hydratedGarments,
      garmentIds: hydratedGarments.map((g) => g.id),
      saved: false,
      loggedToday: false,
    };
  }

  if (duplicateResult) {
    const { analysis, candidateName, labelKo, labelEn, estimatedSavingKrw } = duplicateResult;
    const isSkip = analysis.verdict === 'avoid_duplicate' || analysis.similarCount >= 2;
    const isCaution = !isSkip && analysis.similarCount === 1;
    const verdictTone = isSkip ? 'skip' : isCaution ? 'caution' : 'buy';
    const topSimilar = analysis.similarItems[0] || analysis.closestOtherItems[0] || null;
    const minSimilarWear =
      analysis.similarItems.length > 0
        ? Math.min(...analysis.similarItems.map((it) => Math.max(0, Number(it.wear_count || 0))))
        : 0;

    const verdictBadge =
      safeLang === 'en'
        ? isSkip
          ? `Skip Recommended · ${analysis.maxSimilarity}% match`
          : isCaution
            ? `Similar Owned · ${analysis.maxSimilarity}% match`
            : `Low Overlap · ${analysis.maxSimilarity}% match`
        : isSkip
          ? `패스 추천 · ${analysis.maxSimilarity}% 유사`
          : isCaution
            ? `유사 아이템 보유 · ${analysis.maxSimilarity}% 유사`
            : `중복 낮음 · ${analysis.maxSimilarity}% 유사`;

    const hasBatchim = (word) => {
      const ch = String(word || '').trim().slice(-1).charCodeAt(0);
      return ch >= 0xac00 && ch <= 0xd7a3 && (ch - 0xac00) % 28 !== 0;
    };
    const subjectParticle = hasBatchim(candidateName) ? '이' : '가';
    const pairParticle = hasBatchim(candidateName) ? '과' : '와';

    const headline =
      safeLang === 'en'
        ? analysis.similarCount > 0
          ? `You already own ${analysis.similarCount} similar ${labelEn}${analysis.similarCount > 1 ? 's' : ''}`
          : `No close duplicate found for ${candidateName}`
        : analysis.similarCount > 0
          ? `비슷한 ${candidateName}${subjectParticle} 이미 ${analysis.similarCount}벌 있어요`
          : `${candidateName}${pairParticle} 겹치는 옷이 아직 없어요`;

    const metrics = [
      {
        label: safeLang === 'en' ? 'Estimated Savings' : '예상 절약',
        value: formatKrw(isSkip || isCaution ? estimatedSavingKrw : 0, safeLang),
      },
      {
        label: safeLang === 'en' ? 'Lowest Owned Wear' : `보유 유사 ${labelKo}`,
        value:
          safeLang === 'en'
            ? `${minSimilarWear} wears`
            : `${minSimilarWear}회 착용`,
      },
    ];

    rootChildren.push('duplicate_card');
    components.push({
      id: 'duplicate_card',
      component: 'DuplicateVerdictCard',
      kicker: safeLang === 'en' ? 'Duplicate Check' : '중복 구매 확인',
      verdictBadge: { '@path': '/duplicate/verdictBadge' },
      verdictTone: { '@path': '/duplicate/verdictTone' },
      headline: { '@path': '/duplicate/headline' },
      metrics: { '@path': '/duplicate/metrics' },
      passed: { '@path': '/duplicate/passed' },
      topSimilarGarmentId: { '@path': '/duplicate/topSimilarGarmentId' },
      candidateName: { '@path': '/duplicate/candidateName' },
      category: { '@path': '/duplicate/category' },
      subcategory: { '@path': '/duplicate/subcategory' },
      colorName: { '@path': '/duplicate/colorName' },
      colorHex: { '@path': '/duplicate/colorHex' },
      estimatedSavingKrw: { '@path': '/duplicate/estimatedSavingKrw' },
      primaryAction: {
        name: 'recordShoppingDecision',
        label: safeLang === 'en' ? 'Pass & Log Savings' : '패스하고 절약 기록',
      },
      secondaryAction: topSimilar
        ? {
            name: 'openGarmentDetail',
            label: safeLang === 'en' ? 'Compare Owned' : '보유 옷 보기',
          }
        : null,
      '@accessibility': {
        label: headline,
        role: 'region',
      },
    });

    dataModel.duplicate = {
      candidateName,
      category: duplicateResult.category,
      subcategory: duplicateResult.subcategory,
      colorName: duplicateResult.colorName,
      colorHex: duplicateResult.colorHex,
      verdictBadge,
      verdictTone,
      headline,
      metrics,
      passed: false,
      estimatedSavingKrw,
      similarCount: analysis.similarCount,
      maxSimilarity: analysis.maxSimilarity,
      topSimilarGarmentId: topSimilar ? Number(topSimilar.id) : null,
    };
  }

  const refinementChips = buildRefinementChips({
    hasDuplicateCard: Boolean(duplicateResult),
    weather,
    lang: safeLang,
  });

  rootChildren.push('refinement_chips');
  components.push({
    id: 'refinement_chips',
    component: 'ChoicePicker',
    options: { '@path': '/refinements' },
    actionName: 'refineOutfit',
    '@accessibility': {
      label: safeLang === 'en' ? 'Quick refinement options' : '빠른 코디 조정 옵션',
    },
  });
  dataModel.refinements = refinementChips;

  const rootComponent = {
    id: 'root',
    component: 'Column',
    children: rootChildren,
    gap: 'md',
  };

  const createSurfaceMessage = {
    version: A2UI_PROTOCOL_VERSION,
    createSurface: {
      surfaceId: resolvedSurfaceId,
      catalogId: ATELIER_CATALOG_ID,
      components: [rootComponent, ...components],
      dataModel,
    },
  };

  return {
    surfaceId: resolvedSurfaceId,
    messages: [createSurfaceMessage],
  };
}

/**
 * Masks unexpected internal 500 exceptions before emitting SSE error events so
 * database messages, VPC addresses, file paths, or stack traces are never exposed.
 */
export function sanitizeA2uiStreamError(_err, lang = 'ko') {
  return lang === 'en'
    ? 'Could not complete Closet AI response. Please try again.'
    : '옷장 AI 응답을 마무리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
}
