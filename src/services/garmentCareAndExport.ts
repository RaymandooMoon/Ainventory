import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import { costPerWear } from '../shared/costPerWear.js';
import { englishGarmentName } from '../utils/i18n.ts';
import { formatResaleColorLabel, formatResaleFabricLabel } from '../utils/resaleListingKit.ts';

export type FabricCareKey =
  | 'wool'
  | 'cashmere'
  | 'leather'
  | 'waterproof'
  | 'cotton_linen'
  | 'silk'
  | 'denim';

export interface FabricCareGuide {
  key: FabricCareKey;
  labelKo: string;
  labelEn: string;
  shortTagKo: string;
  shortTagEn: string;
  washSummaryKo: string;
  washSummaryEn: string;
  storageTipKo: string;
  storageTipEn: string;
}

export const FABRIC_CARE_GUIDES: readonly FabricCareGuide[] = [
  {
    key: 'wool',
    labelKo: '울',
    labelEn: 'Wool',
    shortTagKo: '드라이클리닝 · 빗질 통풍',
    shortTagEn: 'Dry clean · Air out',
    washSummaryKo: '착용 후 결 방향으로 가볍게 빗질하고 24시간 그늘에서 통풍해 주세요.',
    washSummaryEn: 'Brush gently along the grain after wear and air out in shade for 24h.',
    storageTipKo: '두꺼운 원목 옷걸이나 접어서 통기성 커버에 보관하면 형태가 오래 유지돼요.',
    storageTipEn: 'Use wide wooden hangers or fold neatly inside a breathable garment bag.',
  },
  {
    key: 'cashmere',
    labelKo: '캐시미어',
    labelEn: 'Cashmere',
    shortTagKo: '드라이클리닝 · 평면 건조',
    shortTagEn: 'Dry clean · Flat dry',
    washSummaryKo: '연속 착용을 피하고 하루 쉬게 두면 보풀이 줄어들어요. 세탁은 드라이클리닝이나 30°C 이하 중성세제 손세탁을 권장해요.',
    washSummaryEn: 'Rest a day between wears to reduce pilling. Dry clean or hand-wash cool with mild detergent.',
    storageTipKo: '옷걸이 대신 접어서 삼나무 블록·제습제와 함께 서랍에 보관하세요.',
    storageTipEn: 'Always fold flat with cedar blocks instead of hanging to protect shoulder shape.',
  },
  {
    key: 'leather',
    labelKo: '가죽',
    labelEn: 'Leather',
    shortTagKo: '마른 천 닦기 · 전용 케어',
    shortTagEn: 'Wipe dry · Leather balm',
    washSummaryKo: '물세탁은 피하고, 비를 맞았다면 마른 수건으로 톡톡 닦은 뒤 직사광선을 피해 말려주세요.',
    washSummaryEn: 'Never machine-wash. Blot moisture gently with a dry cloth and air-dry away from heat.',
    storageTipKo: '비닐 대신 부직포 커버를 씌우고 계절에 한 번 가죽 컨디셔너로 보습해 주세요.',
    storageTipEn: 'Store in breathable dust bags and condition lightly once per season.',
  },
  {
    key: 'waterproof',
    labelKo: '방수 · 기능성',
    labelEn: 'Waterproof / Tech',
    shortTagKo: '중성세제 단독 · 유연제 금지',
    shortTagEn: 'Mild wash · No softener',
    washSummaryKo: '지퍼와 벨크로를 잠그고 중성세제로 찬물 단독 세탁하세요. 섬유유연제는 발수 코팅을 떨어뜨려요.',
    washSummaryEn: 'Zip up and wash cold separately with mild liquid detergent. Skip fabric softeners.',
    storageTipKo: '완전히 건조한 뒤 걸어 보관하고, 발수력이 약해지면 발수 스프레이로 보강하세요.',
    storageTipEn: 'Hang fully dry and refresh DWR water-repellent spray when water stops beading.',
  },
  {
    key: 'cotton_linen',
    labelKo: '면 · 린넨',
    labelEn: 'Cotton & Linen',
    shortTagKo: '찬물 약세탁 · 그늘 건조',
    shortTagEn: 'Cold gentle · Shade dry',
    washSummaryKo: '색상별로 나눠 찬물 약코스로 세탁하고, 탈수 직후 털어서 널면 구김이 줄어요.',
    washSummaryEn: 'Wash cold by color group on gentle cycle and shake out damp before drying.',
    storageTipKo: '완전 건조 후 통풍이 잘되는 곳에 걸거나 접어 보관하세요.',
    storageTipEn: 'Ensure pieces are completely dry before folding or hanging.',
  },
  {
    key: 'silk',
    labelKo: '실크',
    labelEn: 'Silk',
    shortTagKo: '드라이클리닝 권장',
    shortTagEn: 'Dry clean recommended',
    washSummaryKo: '열과 마찰에 약하므로 드라이클리닝이나 찬물 단독 조물조물 손세탁이 안전해요.',
    washSummaryEn: 'Protect sheen by dry cleaning or hand-washing briefly in cold water without wringing.',
    storageTipKo: '햇빛 변색을 막기 위해 어두운 옷장 안 패딩 옷걸이에 걸어 두세요.',
    storageTipEn: 'Store away from direct sunlight on padded hangers.',
  },
  {
    key: 'denim',
    labelKo: '데님',
    labelEn: 'Denim',
    shortTagKo: '뒤집어 찬물 단독 세탁',
    shortTagEn: 'Inside-out cold wash',
    washSummaryKo: '이염과 물 빠짐을 줄이려면 지퍼를 잠그고 뒤집어서 찬물 단독 세탁하세요.',
    washSummaryEn: 'Turn inside out, zip closed, and wash cold separately to keep indigo depth.',
    storageTipKo: '건조기 대신 자연 건조 후 접거나 클립 행거에 걸어 보관하세요.',
    storageTipEn: 'Air dry naturally instead of tumble drying to avoid shrinkage.',
  },
];

export function resolveFabricCareGuide(
  fabricOrText?: string | null,
  category?: string | null
): FabricCareGuide {
  const hay = `${fabricOrText || ''} ${category || ''}`.toLowerCase();
  if (/캐시미어|cashmere/.test(hay)) return FABRIC_CARE_GUIDES[1];
  if (/가죽|레더|leather|스웨이드|suede|로퍼|loafer|더비|부츠|boots/.test(hay)) {
    return FABRIC_CARE_GUIDES[2];
  }
  if (/방수|고어텍스|gore|shell|쉘|나일론|nylon|테크|tech|패딩|down|파카|parka/.test(hay)) {
    return FABRIC_CARE_GUIDES[3];
  }
  if (/실크|silk|새틴|satin/.test(hay)) return FABRIC_CARE_GUIDES[5];
  if (/데님|denim|청바지|jean/.test(hay)) return FABRIC_CARE_GUIDES[6];
  if (/울|wool|모직|트위드|tweed|니트|knit|블레이저|코트|coat/.test(hay)) {
    return FABRIC_CARE_GUIDES[0];
  }
  return FABRIC_CARE_GUIDES[4];
}

export interface SeasonalChecklistItem {
  id: string;
  titleKo: string;
  titleEn: string;
  descKo: string;
  descEn: string;
}

export const SEASONAL_STORAGE_CHECKLIST: readonly SeasonalChecklistItem[] = [
  {
    id: 'dry_clean_outer',
    titleKo: '울 · 캐시미어 아우터 드라이클리닝 완료',
    titleEn: 'Dry-clean wool & cashmere outerwear',
    descKo: '보관 전 보이지 않는 땀과 유분을 없애야 변색과 원단 손상을 막을 수 있어요.',
    descEn: 'Removes hidden oils before off-season storage to prevent yellowing.',
  },
  {
    id: 'dehumidifier_cedar',
    titleKo: '제습제 · 삼나무 방충 블록 배치',
    titleEn: 'Place dehumidifier & cedar blocks',
    descKo: '옷장 습도를 낮추고 천연 방충 케어로 곰팡이와 좀벌레를 예방해요.',
    descEn: 'Controls closet humidity and naturally keeps moths away.',
  },
  {
    id: 'breathable_cover',
    titleKo: '세탁소 비닐 제거 후 부직포 커버 보관',
    titleEn: 'Swap plastic bags for breathable covers',
    descKo: '세탁소 비닐을 그대로 두면 습기가 차므로 통풍되는 부직포 커버로 갈아 입히세요.',
    descEn: 'Remove dry-cleaner plastic to prevent trapped moisture and odor.',
  },
];

const SEASONAL_CHECKLIST_STORAGE_KEY = 'ainventory_seasonal_care_checklist_v1';

export function loadSeasonalChecklistState(): Record<string, boolean> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(SEASONAL_CHECKLIST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function saveSeasonalChecklistState(state: Record<string, boolean>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SEASONAL_CHECKLIST_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export interface CarePickupPartner {
  id: string;
  nameKo: string;
  nameEn: string;
  descKo: string;
  descEn: string;
  url: string;
}

export const CARE_PICKUP_PARTNERS: readonly CarePickupPartner[] = [
  {
    id: 'laundrygo',
    nameKo: '런드리고',
    nameEn: 'Laundrygo',
    descKo: '문 앞 비대면 수거 · 익일 밤 배송',
    descEn: 'Doorstep pickup & next-night delivery',
    url: 'https://www.laundrygo.com/',
  },
  {
    id: 'washswat',
    nameKo: '세탁특공대',
    nameEn: 'WashSwat',
    descKo: '명품 의류·수선 비대면 수거',
    descEn: 'Apparel care & tailoring pickup',
    url: 'https://www.washswat.com/',
  },
  {
    id: 'cleantopia',
    nameKo: '크린토피아',
    nameEn: 'Cleantopia',
    descKo: '전국 매장 · 코인워시·수거 안내',
    descEn: 'Nationwide dry cleaning & pickup',
    url: 'https://www.cleantopia.com/',
  },
];

function csvEscapeCell(raw: unknown): string {
  const s = String(raw ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** What the member typed in English stays word for word. */
function englishIfKorean(
  raw: string | null | undefined,
  translate: (value: string, lang: 'en') => string
): string {
  const value = String(raw ?? '').trim();
  return /[가-힣]/.test(value) ? translate(value, 'en') : value;
}

/**
 * Generates an Excel-compatible UTF-8 BOM RFC-4180 CSV export of the user's wardrobe.
 */
export function buildWardrobeCsvExport(
  garments: Array<Partial<GarmentRecord>> = [],
  lang: 'ko' | 'en' | string = 'ko'
): string {
  const isEn = lang === 'en';
  const headers = isEn
    ? ['Name', 'Category', 'Subcategory', 'Brand', 'Color', 'Fabric', 'Price (KRW)', 'Wear Count', 'CPW (KRW)', 'Last Worn', 'Care Guide']
    : ['이름', '카테고리', '세부 분류', '브랜드', '색상', '소재', '구매가(원)', '착용 횟수', '1회 착용비(원)', '마지막 착용일', '관리 방법'];

  const rows = [headers.map(csvEscapeCell).join(',')];
  for (const g of garments) {
    const price = Math.max(0, Number(g.price) || 0);
    const wears = Math.max(0, Number(g.wear_count) || 0);
    const cpw = costPerWear(price, wears);
    const care = resolveFabricCareGuide(g.fabric || g.name, g.category);
    rows.push(
      [
        (isEn ? englishGarmentName(g) : g.name) || '',
        g.category || '',
        g.subcategory || '',
        g.brand || '',
        isEn ? englishIfKorean(g.color_name, formatResaleColorLabel) : g.color_name || '',
        isEn ? englishIfKorean(g.fabric, formatResaleFabricLabel) : g.fabric || '',
        price,
        wears,
        cpw ?? '',
        g.last_worn_date || '',
        isEn ? care.shortTagEn : care.shortTagKo,
      ]
        .map(csvEscapeCell)
        .join(',')
    );
  }
  return `\uFEFF${rows.join('\r\n')}`;
}

/**
 * Builds a clean, secret-stripped portable JSON backup payload.
 */
export function buildWardrobeJsonBackup(input: {
  // oxlint-disable-next-line typescript/no-explicit-any
  user?: Record<string, any> | null;
  garments?: Array<Partial<GarmentRecord>>;
  // oxlint-disable-next-line typescript/no-explicit-any
  outfits?: Array<Record<string, any>>;
  // oxlint-disable-next-line typescript/no-explicit-any
  wearLogs?: Array<Record<string, any>>;
  notIncluded?: string[];
}) {
  const safeUser = input.user
    ? {
        id: input.user.id ?? null,
        displayName: input.user.displayName ?? input.user.display_name ?? null,
        email: input.user.email ?? null,
        defaultCloset: input.user.defaultCloset ?? input.user.default_closet ?? null,
        heightCm: input.user.heightCm ?? input.user.height_cm ?? null,
        weightKg: input.user.weightKg ?? input.user.weight_kg ?? null,
        personalColor: input.user.personalColor ?? input.user.personal_color ?? null,
      }
    : null;

  const hasGarments = Array.isArray(input.garments);
  const hasOutfits = Array.isArray(input.outfits);
  const hasWearLogs = Array.isArray(input.wearLogs);
  const inferredMissing = [
    ...(!hasGarments ? ['garments'] : []),
    ...(!hasOutfits ? ['outfits'] : []),
    ...(!hasWearLogs ? ['wearLogs'] : []),
  ];
  const notIncluded = Array.isArray(input.notIncluded)
    ? input.notIncluded.map((item) => String(item ?? '').trim()).filter(Boolean)
    : inferredMissing;

  return {
    schema: 'invtry.wardrobe.backup.v1',
    exportedAt: new Date().toISOString(),
    user: safeUser,
    summary: {
      ...(hasGarments ? { garmentCount: input.garments!.length } : {}),
      ...(hasOutfits ? { outfitCount: input.outfits!.length } : {}),
      ...(hasWearLogs ? { wearLogCount: input.wearLogs!.length } : {}),
      ...(notIncluded.length > 0 ? { notIncluded } : {}),
    },
    ...(hasGarments ? { garments: input.garments! } : {}),
    ...(hasOutfits ? { outfits: input.outfits! } : {}),
    ...(hasWearLogs ? { wearLogs: input.wearLogs! } : {}),
  };
}

export interface JsonBackupMessageResult {
  message: string;
  isPartial: boolean;
}

const NOT_INCLUDED_LABELS: Record<string, { ko: string; en: string }> = {
  sharedClosetOutfits: { ko: '공유 옷장의 코디', en: 'outfits of shared closets' },
  sharedClosetWearLogs: { ko: '공유 옷장의 착용 기록', en: 'wear logs of shared closets' },
  sharedClosetPackingLists: {
    ko: '공유 옷장의 짐 목록',
    en: 'packing lists of shared closets',
  },
};

/**
 * Picks the backup completion notice based on whether the file is a sample snapshot
 * or whether the server omitted any records.
 */
export function formatJsonBackupSuccessMessage(
  // oxlint-disable-next-line typescript/no-explicit-any
  payload: Record<string, any> | null | undefined,
  options: { isSampleAccount: boolean; lang?: 'ko' | 'en' | string }
): JsonBackupMessageResult {
  const isEn = options.lang === 'en';
  if (options.isSampleAccount) {
    return {
      isPartial: true,
      message: isEn
        ? 'Saved sample closet items (JSON), excluding outfits, wear logs, packing lists, and archived items.'
        : '샘플 옷장 목록(JSON)을 저장했어요(코디, 착용 기록, 패킹 리스트, 보관한 옷 제외).',
    };
  }

  const summary =
    payload?.summary && typeof payload.summary === 'object'
      ? (payload.summary as Record<string, unknown>)
      : null;
  const rawNotIncluded = summary?.notIncluded;
  const notIncludedItems = Array.isArray(rawNotIncluded)
    ? rawNotIncluded
        .map((item) => String(item ?? '').trim())
        .filter(Boolean)
        .map((item) => {
          const label = NOT_INCLUDED_LABELS[item];
          return label ? (isEn ? label.en : label.ko) : item;
        })
    : typeof rawNotIncluded === 'string' && rawNotIncluded.trim()
      ? [rawNotIncluded.trim()]
      : [];

  const rawUnknownOwner =
    summary?.unknownOwnerGarmentsNotIncluded ??
    payload?.unknownOwnerGarmentsNotIncluded;
  const unknownOwnerLabel = (() => {
    if (Array.isArray(rawUnknownOwner) && rawUnknownOwner.length > 0) {
      return isEn
        ? `${rawUnknownOwner.length} garment${rawUnknownOwner.length === 1 ? '' : 's'} with unknown owner`
        : `주인 미확인 의류 ${rawUnknownOwner.length}벌`;
    }
    if (rawUnknownOwner === true) {
      return isEn ? 'garments with unknown owner' : '주인 미확인 의류';
    }
    if (
      rawUnknownOwner !== null &&
      rawUnknownOwner !== undefined &&
      rawUnknownOwner !== '' &&
      typeof rawUnknownOwner !== 'boolean' &&
      !Array.isArray(rawUnknownOwner)
    ) {
      const count = Math.floor(Number(rawUnknownOwner));
      if (Number.isFinite(count) && count > 0) {
        return isEn
          ? `${count} garment${count === 1 ? '' : 's'} with unknown owner`
          : `주인 미확인 의류 ${count}벌`;
      }
    }
    return null;
  })();

  const missingParts = [...notIncludedItems, ...(unknownOwnerLabel ? [unknownOwnerLabel] : [])];
  if (missingParts.length > 0) {
    const listText = missingParts.join(', ');
    return {
      isPartial: true,
      message: isEn
        ? `Saved wardrobe backup (JSON), excluding ${listText}.`
        : `옷장 백업(JSON)을 저장했어요(${listText} 제외).`,
    };
  }

  return {
    isPartial: false,
    message: isEn
      ? 'Saved full wardrobe backup (JSON)'
      : '전체 옷장 백업(JSON)을 저장했어요',
  };
}

/**
 * Renders a crisp monochrome editorial seasonal lookbook summary card as PNG data URL.
 */
export function renderSeasonalLookbookPngDataUrl(options: {
  garments: Array<Partial<GarmentRecord>>;
  userDisplayName?: string;
  lang?: 'ko' | 'en' | string;
}): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const isEn = options.lang === 'en';
  const garments = Array.isArray(options.garments) ? options.garments : [];
  const totalWears = garments.reduce((acc, g) => acc + (Number(g.wear_count) || 0), 0);
  const topWorn = [...garments]
    .sort((a, b) => (Number(b.wear_count) || 0) - (Number(a.wear_count) || 0))
    .slice(0, 5);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = 'rgba(29, 29, 31, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, 984, 1254);

  ctx.fillStyle = '#636366';
  ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('iNVTRY · WARDROBE ARCHIVE LOOKBOOK', 96, 126);

  ctx.fillStyle = '#1D1D1F';
  ctx.font = '700 54px -apple-system, BlinkMacSystemFont, sans-serif';
  const ownerLabel = options.userDisplayName
    ? isEn
      ? `${options.userDisplayName}'s Closet`
      : `${options.userDisplayName}의 시즌 옷장`
    : isEn
      ? 'My Seasonal Closet'
      : '내 시즌 옷장 아카이브';
  ctx.fillText(ownerLabel, 96, 206);

  ctx.fillStyle = '#515154';
  ctx.font = '500 28px -apple-system, BlinkMacSystemFont, sans-serif';
  const dateStr = new Date().toISOString().slice(0, 10);
  ctx.fillText(
    isEn
      ? `${garments.length} items · ${totalWears} recorded wears · ${dateStr}`
      : `보유 의류 ${garments.length}벌 · 누적 착용 ${totalWears}회 · ${dateStr}`,
    96,
    258
  );

  // Summary divider
  ctx.fillStyle = 'rgba(29, 29, 31, 0.12)';
  ctx.fillRect(96, 304, 888, 2);

  ctx.fillStyle = '#1D1D1F';
  ctx.font = '700 32px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(isEn ? 'Most Worn Staples' : '가장 자주 입은 핵심 아이템', 96, 372);

  topWorn.forEach((item, idx) => {
    const y = 432 + idx * 142;
    ctx.fillStyle = '#F5F5F7';
    ctx.fillRect(96, y, 888, 114);
    ctx.fillStyle = item.color_hex || '#1D1D1F';
    ctx.beginPath();
    ctx.arc(152, y + 57, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1D1D1F';
    ctx.font = '700 30px -apple-system, BlinkMacSystemFont, sans-serif';
    const itemName = (isEn ? englishGarmentName(item) : item.name) || 'Item';
    ctx.fillText(String(itemName).slice(0, 26), 204, y + 52);
    ctx.fillStyle = '#636366';
    ctx.font = '500 23px -apple-system, BlinkMacSystemFont, sans-serif';
    const care = resolveFabricCareGuide(item.fabric || item.name, item.category);
    ctx.fillText(
      `${item.brand || 'Atelier'} · ${isEn ? care.shortTagEn : care.shortTagKo}`,
      204,
      y + 88
    );
    ctx.fillStyle = '#1D1D1F';
    ctx.font = '700 28px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(
      isEn ? `${Number(item.wear_count) || 0} wears` : `${Number(item.wear_count) || 0}회 착용`,
      952,
      y + 66
    );
    ctx.textAlign = 'left';
  });

  ctx.fillStyle = '#8E8E93';
  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Generated privately on-device · ainvtry.com', 96, 1244);

  return canvas.toDataURL('image/png');
}
