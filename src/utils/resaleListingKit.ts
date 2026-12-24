import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import { buildResaleListingProof } from '../shared/resaleListingProof.js';
import { englishGarmentName, localizeColorName } from './i18n.ts';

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

export function estimateResalePriceKrw(garment: ResaleGarmentInput): number {
  const retail = Math.max(0, Number(garment?.price) || 0);
  if (retail <= 0) return 0;
  const wears = Math.max(0, Number(garment?.wear_count) || 0);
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

export function computeConditionGrade(wearCount: number): { code: string; ko: string; en: string } {
  const wears = Math.max(0, Number(wearCount) || 0);
  if (wears === 0) return { code: 'S GRADE', ko: '미착용 새 상품급', en: 'Unworn Mint' };
  if (wears <= 2) return { code: 'A++ CONDITION', ko: '실착 1~2회 최상 컨디션', en: 'Like New (1-2 wears)' };
  if (wears <= 6) return { code: 'A+ CONDITION', ko: '깨끗하게 관리된 양호 상태', en: 'Excellent Condition' };
  return { code: 'A CONDITION', ko: '자연스러운 착용감 · 상태 양호', en: 'Good Pre-Owned' };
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
  const wears = Math.max(0, Number(garment?.wear_count) || 0);
  const recommendedPrice = estimateResalePriceKrw(garment);
  const condition = computeConditionGrade(wears);
  const metrics = extractResaleMeasurementRows(garment, lang);
  const material = String(garment?.material_composition || garment?.fabric || '').trim();
  const color = localizeColorName(String(garment?.color_name || '').trim(), lang);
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

  if (isEn) {
    const lines = [
      `[${platform.toUpperCase()}] ${title}`,
      '',
      `- Condition: ${condition.en} (${wears} recorded wears)`,
      ...(size ? [`- Size: ${size}`] : []),
      ...(color ? [`- Color: ${color}`] : []),
      ...(material ? [`- Material: ${material}`] : []),
      ...(metrics.length > 0
        ? [`- Measurements: ${metrics.map((m) => `${m.label} ${m.valueCm}cm`).join(' / ')}`]
        : []),
      ...purchaseLines,
      ...careLines,
      ...(recommendedPrice > 0
        ? [`- Suggested Price: ₩${recommendedPrice.toLocaleString('en-US')}`]
        : []),
      '',
      'Carefully stored in a smoke-free closet. Feel free to message for details.',
    ];
    return { title, body: lines.join('\n'), recommendedPrice };
  }

  const platformOpening =
    platform === 'kream'
      ? '정품 보관 상태 그대로 검수 기준에 맞춰 정리해 둔 제품입니다.'
      : platform === 'bunjang'
        ? '택배/번개페이 모두 편하게 거래 가능합니다.'
        : '직거래·택배 모두 가능하며 깔끔하게 보관해 둔 옷입니다.';

  const lines = [
    title,
    '',
    platformOpening,
    '',
    `• 상태: ${condition.ko} (옷장 기록 기준 실착 ${wears}회)`,
    ...(size ? [`• 사이즈: ${size}`] : []),
    ...(color ? [`• 색상: ${color}`] : []),
    ...(material ? [`• 소재: ${material}`] : []),
    ...(metrics.length > 0
      ? [`• 실측: ${metrics.map((m) => `${m.label} ${m.valueCm}cm`).join(' / ')}`]
      : []),
    ...purchaseLines,
    ...careLines,
    ...(recommendedPrice > 0
      ? [`• 희망 판매가: ${recommendedPrice.toLocaleString('ko-KR')}원`]
      : []),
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
  const wears = Math.max(0, Number(garment?.wear_count) || 0);
  const grade = computeConditionGrade(wears);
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

  // Top header row
  ctx.fillStyle = '#1D1D1F';
  ctx.font = '700 22px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
  ctx.fillText('iNVTRY · SPEC CERTIFIED', 84, 108);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#515154';
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
  ctx.fillText(`WEAR ${String(wears).padStart(2, '0')} · ${grade.code}`, size - 84, 108);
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
    isEn ? localizeColorName(garment?.color_name, 'en') : garment?.color_name,
    garment?.fabric,
  ].filter(Boolean);
  ctx.fillText(subParts.join(' · ') || (isEn ? grade.en : grade.ko), 84, 770);

  // 4-box cm measurement row or summary strip
  const boxTop = 808;
  if (metrics.length > 0) {
    const gap = 16;
    const boxW = (size - 168 - gap * (metrics.length - 1)) / metrics.length;
    metrics.forEach((m, idx) => {
      const bx = 84 + idx * (boxW + gap);
      ctx.fillStyle = '#F5F5F7';
      ctx.beginPath();
      ctx.roundRect(bx, boxTop, boxW, 112, 20);
      ctx.fill();
      ctx.fillStyle = '#636366';
      ctx.font = '600 20px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
      ctx.fillText(m.label, bx + 20, boxTop + 42);
      ctx.fillStyle = '#1D1D1F';
      ctx.font = '800 32px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
      ctx.fillText(`${m.valueCm}cm`, bx + 20, boxTop + 86);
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

  // Footer recommended price pill
  if (price > 0) {
    ctx.fillStyle = '#1D1D1F';
    ctx.beginPath();
    ctx.roundRect(84, 948, size - 168, 60, 30);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 24px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
    ctx.fillText(
      isEn
        ? `Suggested Resale Price  ₩${price.toLocaleString('en-US')}`
        : `추천 판매가  ${price.toLocaleString('ko-KR')}원`,
      116,
      986
    );
  }

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}
