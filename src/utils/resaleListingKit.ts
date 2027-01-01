import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import {
  GARMENT_COLOR_SWATCHES,
  normalizeGarmentMaterialKey,
} from '../shared/garmentMetadata.js';
import { buildResaleListingProof } from '../shared/resaleListingProof.js';
import { englishGarmentName, localizeColorName, localizeMaterialLabel, tx } from './i18n.ts';

export type ResalePlatformKey = 'danggeun' | 'bunjang' | 'kream';

export interface ResaleGarmentInput
  extends Omit<
    Partial<GarmentRecord>,
    | 'name'
    | 'brand'
    | 'category'
    | 'subcategory'
    | 'size'
    | 'price'
    | 'wear_count'
    | 'fabric'
    | 'material_composition'
    | 'color_name'
    | 'care_tip'
    | 'image_url'
  > {
  name?: string;
  brand?: string | null;
  category?: string;
  subcategory?: string;
  size?: string | null;
  price?: number | null;
  wear_count?: number | null;
  fabric?: string | null;
  material_composition?: string | null;
  color_name?: string | null;
  care_tip?: string | null;
  last_washed_date?: string | null;
  wash_count?: number | null;
  dry_clean_count?: number | null;
  purchase_date?: string | null;
  purchase_store?: string | null;
  purchase_price?: number | null;
  acquisition_type?: string | null;
  authenticity_status?: string | null;
  ownership_proof_method?: string | null;
  receipt_image_url?: string | null;
  receipt_verified_at?: string | null;
  receipt_meta?: object | string | null;
  receipt_meta_json?: string | null;
  receipt?: object | string | null;
  care_profile?: object | null;
  garment_details?: object | string | null;
  garment_details_json?: string | null;
  care_events?: ReadonlyArray<object> | null;
  careEvents?: ReadonlyArray<object> | null;
  care_history?: ReadonlyArray<object> | null;
  repairs?: ReadonlyArray<object> | null;
  repair_count?: number | null;
  has_repairs?: boolean | null;
  wear_logs?: ReadonlyArray<object> | null;
  barcode?: string | null;
  product_code?: string | null;
  image_url?: string | null;
  official_measurements?: {
    selected_size?: string;
    metrics?: Record<string, number>;
  } | null;
}

export interface ResaleListingCopyOptions {
  includePurchaseProof?: boolean;
  includeCareHistory?: boolean;
  receipt?: object | string | null;
  lastWashedDate?: string | null;
  careEvents?: ReadonlyArray<object> | null;
  repairs?: ReadonlyArray<object> | null;
  wearLogs?: ReadonlyArray<object> | null;
}

const MEASUREMENT_LABELS: Record<string, { ko: string; en: string }> = {
  total_length: { ko: '총장', en: 'Length' },
  shoulder: { ko: '어깨', en: 'Shoulder' },
  chest: { ko: '가슴', en: 'Chest' },
  sleeve: { ko: '소매', en: 'Sleeve' },
  waist: { ko: '허리', en: 'Waist' },
  rise: { ko: '밑위', en: 'Rise' },
  thigh: { ko: '허벅지', en: 'Thigh' },
  hem: { ko: '밑단', en: 'Hem' },
};

// 정품 감정을 실제로 통과한 의류인지 확인합니다.
export function isResaleGarmentAuthenticated(
  garment: ResaleGarmentInput | null | undefined
): boolean {
  return String(garment?.authenticity_status ?? '').trim().toLowerCase() === 'authentic';
}

// 정품 감정 통과 여부에 따라 카드 상단 라벨을 반환합니다.
export function getResaleSpecCardHeaderLabel(
  garment: ResaleGarmentInput | null | undefined
): string {
  return isResaleGarmentAuthenticated(garment) ? 'iNVTRY SPEC CERTIFIED' : 'iNVTRY listing';
}

// 소재 이름을 현재 언어에 맞게 변환합니다.
export function formatResaleFabricLabel(
  fabric: string | null | undefined,
  lang: 'ko' | 'en' | string = 'ko'
): string {
  const raw = String(fabric ?? '').trim();
  if (!raw) return '';
  const localized = localizeMaterialLabel(raw, lang);
  const isGenericFallback =
    (localized === 'Atelier' || localized === '아틀리에') && !/atelier|아틀리에/i.test(raw);
  return isGenericFallback ? raw : localized;
}

// 색상 이름을 현재 언어에 맞게 변환합니다.
export function formatResaleColorLabel(
  colorName: string | null | undefined,
  lang: 'ko' | 'en' | string = 'ko'
): string {
  const raw = String(colorName ?? '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  const swatch = GARMENT_COLOR_SWATCHES.find(
    (entry) => entry.nameKo.toLowerCase() === lower || entry.nameEn.toLowerCase() === lower
  );
  if (swatch) {
    return lang === 'en' ? swatch.nameEn : swatch.nameKo;
  }
  return localizeColorName(raw, lang);
}

export function estimateResalePriceKrw(garment: ResaleGarmentInput): number {
  const retail = Math.max(0, Number(garment?.price) || 0);
  if (retail <= 0) return 0;
  // 착용 횟수가 확인되지 않으면 높은 가격을 추정하지 않습니다.
  const wears = parseRecordedWearCount(garment?.wear_count);
  if (wears === null) return 0;
  let ratio = 0.68;
  if (wears === 0) ratio = 0.74;
  else if (wears <= 2) ratio = 0.64;
  else if (wears <= 5) ratio = 0.56;
  else if (wears <= 10) ratio = 0.46;
  else ratio = 0.36;
  return Math.max(5000, Math.round((retail * ratio) / 1000) * 1000);
}

export function extractResaleMeasurementRows(
  garment: ResaleGarmentInput,
  lang: 'ko' | 'en' | string = 'ko'
): Array<{ key: string; label: string; valueCm: number }> {
  const metrics = garment?.official_measurements?.metrics;
  if (!metrics || typeof metrics !== 'object') return [];
  const rows: Array<{ key: string; label: string; valueCm: number }> = [];
  for (const [k, rawVal] of Object.entries(metrics)) {
    const num = Number(rawVal);
    if (!Number.isFinite(num) || num <= 0) continue;
    const def = MEASUREMENT_LABELS[k];
    rows.push({
      key: k,
      label: def ? (lang === 'en' ? def.en : def.ko) : k,
      valueCm: Number(num.toFixed(1)),
    });
    if (rows.length >= 4) break;
  }
  return rows;
}

function parseRecordedWearCount(wearCount: number | string | null | undefined): number | null {
  if (wearCount === null || wearCount === undefined) return null;
  if (typeof wearCount === 'string') {
    const trimmed = wearCount.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isInteger(num) && num >= 0 ? num : null;
  }
  if (typeof wearCount === 'number') {
    return Number.isInteger(wearCount) && wearCount >= 0 ? wearCount : null;
  }
  return null;
}

// 옷장 착용 기록만 반환하며 실제 제품 상태는 단정하지 않습니다.
export function computeConditionGrade(
  wearCount: number | string | null | undefined
): { code: string; ko: string; en: string } {
  const wears = parseRecordedWearCount(wearCount);
  if (wears === null) {
    return { code: 'WEAR LOG', ko: '착용 횟수 미확인', en: 'Wear count not known' };
  }
  if (wears === 0) {
    return { code: 'WEAR LOG', ko: '옷장에 착용 기록 없음', en: 'No wears recorded in the closet' };
  }
  return {
    code: 'WEAR LOG',
    ko: `옷장 기록 기준 착용 ${wears}회`,
    en: `${wears} recorded ${wears === 1 ? 'wear' : 'wears'}`,
  };
}

// 직접 수정한 초안에서 끄기 처리된 자동 생성 줄을 모두 제거합니다.
export function stripGeneratedLinesFromDraft(
  draft: string,
  generatedLines: ReadonlyArray<string>
): { text: string; leftover: boolean } {
  const targets = new Set(generatedLines.map((line) => line.trim()).filter(Boolean));
  if (targets.size === 0) {
    return { text: draft, leftover: false };
  }
  const matched = new Set<string>();
  const lines = draft.split(/\r?\n/);
  const kept: string[] = [];
  for (const line of lines) {
    const key = line.trim();
    if (targets.has(key)) {
      matched.add(key);
      continue;
    }
    kept.push(line);
  }
  const leftover = matched.size < targets.size;
  const newline = draft.includes('\r\n') ? '\r\n' : '\n';
  return { text: kept.join(newline), leftover };
}

// 직접 고친 초안에서 이전 자동 구매 줄이 글자 그대로 있으면 새 줄로 바꾸거나 지웁니다.
export function syncEditedPurchaseLineInDraft(
  draft: string,
  previousLine: string | null | undefined,
  nextLine: string | null | undefined
): string {
  const prevTrimmed = String(previousLine ?? '').trim();
  const nextTrimmed = String(nextLine ?? '').trim();
  if (!prevTrimmed || prevTrimmed === nextTrimmed) {
    return draft;
  }
  const newline = draft.includes('\r\n') ? '\r\n' : '\n';
  const lines = draft.split(/\r?\n/);
  const updated: string[] = [];
  let replaced = false;
  let changed = false;

  for (const line of lines) {
    if (line.trim() === prevTrimmed) {
      changed = true;
      if (nextTrimmed && !replaced) {
        updated.push(nextTrimmed);
        replaced = true;
      }
      continue;
    }
    updated.push(line);
  }

  return changed ? updated.join(newline) : draft;
}

// 현재 증빙에 영수증이 없는데 직접 고친 글에 영수증 표현이 남아 있는지 확인합니다.
export function hasStaleReceiptMentionInDraft(
  draft: string,
  hasReceipt: boolean
): boolean {
  if (hasReceipt) return false;
  return /영수증|receipt/i.test(draft);
}

export function generateResaleListingCopy(
  garment: ResaleGarmentInput,
  platform: ResalePlatformKey = 'danggeun',
  lang: 'ko' | 'en' | string = 'ko',
  options: ResaleListingCopyOptions = {}
): { title: string; body: string; recommendedPrice: number } {
  const isEn = lang === 'en';
  const brand = String(garment?.brand || '').trim();
  const name =
    (isEn ? englishGarmentName(garment) : String(garment?.name || '').trim()) ||
    (isEn ? 'Garment' : '의류 아이템');
  const size = String(garment?.size || garment?.official_measurements?.selected_size || '').trim();
  const recommendedPrice = estimateResalePriceKrw(garment);
  const condition = computeConditionGrade(garment?.wear_count);
  const metrics = extractResaleMeasurementRows(garment, lang);
  const rawComposition = String(garment?.material_composition || '').trim();
  // 단일 소재 키는 현재 언어로 변환하고, 혼용률 문구는 그대로 유지합니다.
  const material = rawComposition
    ? normalizeGarmentMaterialKey(rawComposition)
      ? formatResaleFabricLabel(rawComposition, lang)
      : rawComposition
    : formatResaleFabricLabel(garment?.fabric, lang);
  const color = formatResaleColorLabel(garment?.color_name, lang);
  const includePurchaseProof = options.includePurchaseProof !== false;
  const includeCareHistory = options.includeCareHistory !== false;
  const proof = buildResaleListingProof(garment, {
    lang: isEn ? 'en' : 'ko',
    receipt: options.receipt ?? null,
    lastWashedDate: options.lastWashedDate ?? null,
    careEvents: options.careEvents ?? null,
    repairs: options.repairs ?? null,
    wearLogs: options.wearLogs ?? null,
  });
  const purchaseLines =
    includePurchaseProof && proof.purchase.bulletLine ? [proof.purchase.bulletLine] : [];
  const careLines = includeCareHistory ? [...proof.care.bulletLines] : [];

  const title = [brand, name, size ? `(${size})` : ''].filter(Boolean).join(' ');

  const deliveryLine = tx(
    lang,
    '• 거래 방법: (직거래, 택배 가운데 가능한 것을 적어 주세요)',
    '- Delivery: (add the options you offer)'
  );
  const authenticityLine = tx(
    lang,
    '• 정품 여부: (확인한 근거를 직접 적어 주세요)',
    '- Authenticity: (add your own proof)'
  );

  const priceLine =
    recommendedPrice > 0
      ? tx(
          lang,
          `• 참고 가격 (구매가와 착용 횟수로 계산): ${recommendedPrice.toLocaleString('ko-KR')}원`,
          `- Reference price (from purchase price and wears): ₩${recommendedPrice.toLocaleString('en-US')}`
        )
      : '';

  if (isEn) {
    const lines = [
      `[${platform.toUpperCase()}] ${title}`,
      '',
      `- Wear record: ${condition.en}`,
      '- Condition: (check for stains, pilling and repairs, then describe it yourself)',
      deliveryLine,
      authenticityLine,
      ...(size ? [`- Size: ${size}`] : []),
      ...(color ? [`- Color: ${color}`] : []),
      ...(material ? [`- Material: ${material}`] : []),
      ...(metrics.length > 0
        ? [`- Official size chart: ${metrics.map((m) => `${m.label} ${m.valueCm}cm`).join(' / ')}`]
        : []),
      ...purchaseLines,
      ...careLines,
      ...(priceLine ? [priceLine] : []),
      '',
      'Feel free to message for details.',
    ];
    return { title, body: lines.join('\n'), recommendedPrice };
  }

  const lines = [
    title,
    '',
    `• 착용 기록: ${condition.ko}`,
    '• 상태: (얼룩, 보풀, 수선 흔적을 직접 확인하고 적어 주세요)',
    deliveryLine,
    authenticityLine,
    ...(size ? [`• 사이즈: ${size}`] : []),
    ...(color ? [`• 색상: ${color}`] : []),
    ...(material ? [`• 소재: ${material}`] : []),
    ...(metrics.length > 0
      ? [`• 공식 치수: ${metrics.map((m) => `${m.label} ${m.valueCm}cm`).join(' / ')}`]
      : []),
    ...purchaseLines,
    ...careLines,
    ...(priceLine ? [priceLine] : []),
    '',
    '궁금한 부분 있으시면 편하게 채팅 주세요.',
  ];

  return { title, body: lines.join('\n'), recommendedPrice };
}

async function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function renderResaleSpecCardPng(
  garment: ResaleGarmentInput,
  { lang = 'ko', imageSrc = '' }: { lang?: string; imageSrc?: string } = {}
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const size = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const isEn = lang === 'en';
  const wears = parseRecordedWearCount(garment?.wear_count);
  const grade = computeConditionGrade(garment?.wear_count);
  const price = estimateResalePriceKrw(garment);
  const metrics = extractResaleMeasurementRows(garment, lang);

  // Canvas background
  ctx.fillStyle = '#F7F7F8';
  ctx.fillRect(0, 0, size, size);

  // Outer card frame
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = 'rgba(29,29,31,0.1)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(44, 44, size - 88, size - 88, 36);
  ctx.fill();
  ctx.stroke();

  // 상단 헤더 행은 정품 감정 통과 시에만 인증 라벨을 표시합니다.
  ctx.fillStyle = '#1D1D1F';
  ctx.font = '700 22px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
  ctx.fillText(getResaleSpecCardHeaderLabel(garment), 84, 108);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#515154';
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
  const wearLabel = wears === null ? '--' : String(wears).padStart(2, '0');
  ctx.fillText(`WEAR ${wearLabel} · ${grade.code}`, size - 84, 108);
  ctx.textAlign = 'left';

  // Garment image stage
  ctx.fillStyle = '#F5F5F7';
  ctx.beginPath();
  ctx.roundRect(84, 140, size - 168, 520, 28);
  ctx.fill();

  const img = await loadImageSafe(imageSrc || String(garment?.image_url || ''));
  if (img) {
    const pad = 42;
    const boxW = size - 168 - pad * 2;
    const boxH = 520 - pad * 2;
    const scale = Math.min(boxW / Math.max(1, img.width), boxH / Math.max(1, img.height));
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    ctx.drawImage(img, 84 + (size - 168 - drawW) / 2, 140 + (520 - drawH) / 2, drawW, drawH);
  }

  // Title & size
  ctx.fillStyle = '#1D1D1F';
  ctx.font = '700 38px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
  const titleText = (
    isEn
      ? englishGarmentName(garment) || 'Wardrobe Piece'
      : String(garment?.name || '의류 아이템')
  ).slice(0, 28);
  ctx.fillText(titleText, 84, 728);

  ctx.fillStyle = '#515154';
  ctx.font = '500 24px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
  const subParts = [
    garment?.brand,
    garment?.size ? `${isEn ? 'Size' : '사이즈'} ${garment.size}` : '',
    formatResaleColorLabel(garment?.color_name, lang),
    formatResaleFabricLabel(garment?.fabric, lang),
  ].filter(Boolean);
  ctx.fillText(subParts.join(' · ') || (isEn ? grade.en : grade.ko), 84, 770);

  // 4-box cm official size chart row or summary strip
  const boxTop = metrics.length > 0 ? 812 : 808;
  if (metrics.length > 0) {
    ctx.fillStyle = '#636366';
    ctx.font = '600 18px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
    ctx.fillText(tx(lang, '공식 치수', 'Official size chart'), 84, 798);
    const gap = 16;
    const boxW = (size - 168 - gap * (metrics.length - 1)) / metrics.length;
    metrics.forEach((m, idx) => {
      const bx = 84 + idx * (boxW + gap);
      ctx.fillStyle = '#F5F5F7';
      ctx.beginPath();
      ctx.roundRect(bx, boxTop, boxW, 108, 20);
      ctx.fill();
      ctx.fillStyle = '#636366';
      ctx.font = '600 20px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
      ctx.fillText(m.label, bx + 20, boxTop + 40);
      ctx.fillStyle = '#1D1D1F';
      ctx.font = '800 32px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
      ctx.fillText(`${m.valueCm}cm`, bx + 20, boxTop + 82);
    });
  } else {
    ctx.fillStyle = '#F5F5F7';
    ctx.beginPath();
    ctx.roundRect(84, boxTop, size - 168, 112, 20);
    ctx.fill();
    ctx.fillStyle = '#1D1D1F';
    ctx.font = '700 26px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
    ctx.fillText(isEn ? grade.en : grade.ko, 112, boxTop + 66);
  }

  // Footer reference price pill
  if (price > 0) {
    ctx.fillStyle = '#1D1D1F';
    ctx.beginPath();
    ctx.roundRect(84, 948, size - 168, 60, 30);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 24px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
    ctx.fillText(
      tx(
        lang,
        `참고 가격 (구매가와 착용 횟수로 계산)  ${price.toLocaleString('ko-KR')}원`,
        `Reference price (from purchase price and wears)  ₩${price.toLocaleString('en-US')}`
      ),
      116,
      986,
      size - 232
    );
  }

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}
