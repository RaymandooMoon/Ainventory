/**
 * Standalone Local Runtime Fallback (Capacitor Native APK / Static Web / Offline Cold-Start)
 * - Activates ONLY when `/api/*` is unreachable or in offline / local stateless compute mode
 * - Preserves genuine HTTP 400/401/403/429 JSON responses when the Express backend IS active
 */

import type { GarmentRecord, UserProfile } from '../contracts/carbonDesignContract.ts';
import { ACCOUNT_CHANGED, matchesMember } from '../shared/memberConfirmation.js';
import { decideShoppingVerdict, scoreOwnedItem } from '../shared/shoppingSimilarity.js';
import { mergeGarmentDetails } from '../shared/garmentEditPatch.js';
import { averageCostPerWear, costPerWear } from '../shared/costPerWear.js';
import { filterActiveClosetGarments, normalizeGarmentStatus } from '../shared/garmentStatus.js';
import {
  ACCESSORY_JEWELRY_BY_SUBCATEGORY,
  ACCESSORY_JEWELRY_CATALOG,
  CITY_COORDS,
  getPersonalColorLabels,
  getStudioSeedImageForGarment,
  resolveManifestSlotAndGlb,
} from '../shared/garmentTaxonomy.js';
import { LAYERED_10_CATALOG } from '../shared/layered10Catalog.js';
import { LUXURY_STREET_CATALOG } from '../shared/luxuryStreetCatalog.js';
import {
  LOOK_STYLE_PRESETS,
  buildLookRecommendationPayload,
  extractCooldownContext,
  generateStyledLookCandidates,
  resolveLookStylePresetKey,
  selectDistinctVariantsFromCandidates,
} from '../shared/outfitStylingEngine.js';
import { hasPremiumFeatureAccess } from '../shared/premiumFeatures.js';
import { isSampleGarmentUnworn } from '../shared/sampleWearRule.js';
import { SEASONAL_120_CATALOG } from '../shared/seasonal120Catalog.js';
import { computeDaysUnworn, selectSleepingGarments } from '../shared/wardrobeSleeperMetrics.js';
import {
  isValidHandednessToken,
  normalizeHandedness,
  resolveBagCarryAnatomy,
} from '../services/vtonQualityControl.ts';
import { fetchDirectOpenMeteoWeather } from './liveWeatherClient.ts';
import { readCachedResponse } from './offlineSync.ts';
import { computeWardrobeUtilization, isGarmentWorn } from './wardrobeUtilization.ts';

const LOCAL_USERS_KEY = 'ainventory_standalone_users_v2';
const LOCAL_OTP_KEY = 'ainventory_standalone_otp_v1';
const LOCAL_SESSION_KEY = 'ainventory_standalone_session_v1';
const LOCAL_CUSTOM_GARMENTS_KEY = 'ainventory_standalone_custom_garments_v1';
const LOCAL_PROFILE_HANDEDNESS_KEY = 'ainventory_server_handedness_v1';
const LOCAL_PROFILE_SAVED_KEY = 'ainventory_standalone_profile_saved_v1';
const LOCAL_PROFILE_OWNER_KEY = 'ainventory_standalone_profile_owner_v1';
const AUTH_TOKEN_STORAGE_KEY = 'ainventory_auth_token';

interface StoredStandaloneUser extends UserProfile {
  passwordHash?: string;
}

export interface SampleCatalogGarment extends GarmentRecord {
  key: string;
  name_en?: string;
  material_key?: string | null;
  primary_season?: string;
  sleeveLength?: string;
  hemLength?: string;
  shoeExposure?: string;
  layerOrder?: number;
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic FNV-1a 256-bit fallback when SubtleCrypto is unavailable on non-HTTPS WebView
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.repeat(4);
}

async function hashStandalonePassword(password: string, salt?: string): Promise<string> {
  const resolvedSalt =
    salt ||
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14));
  const digest = await sha256Hex(`ainventory-standalone:${resolvedSalt}:${password}`);
  return `sha256$${resolvedSalt}$${digest}`;
}

async function verifyStandalonePassword(
  password: string,
  user: StoredStandaloneUser & { demoId?: string }
): Promise<boolean> {
  if (user.passwordHash && user.passwordHash.startsWith('sha256$')) {
    const parts = user.passwordHash.split('$');
    if (parts.length === 3) {
      const candidate = await hashStandalonePassword(password, parts[1]);
      return candidate === user.passwordHash;
    }
  }
  // Built-in demo credentials parity with server/db.js (never persisted in plaintext)
  if (user.username === 'admin') {
    return password === 'admin' || password === 'admin1234';
  }
  if (user.username === 'husband') {
    return password === 'husband1234';
  }
  if (user.username === 'wife') {
    return password === 'wife1234';
  }
  return false;
}

const DEFAULT_STANDALONE_USERS: StoredStandaloneUser[] = [
  {
    id: 1,
    username: 'husband',
    email: 'husband@ainventory.kr',
    displayName: '남편 (준호)',
    role: 'member',
    defaultCloset: 'husband',
    closetName: '남편의 사이버 아틀리에',
    profileCompleted: true,
    emailVerified: true,
    personalColor: 'autumn_warm',
    personalColorLabelKo: '가을 웜톤',
    personalColorLabelEn: 'Autumn Warm',
    gender: 'male',
    heightCm: 178,
    weightKg: 73,
    bodyShape: 'upper_developed',
  },
  {
    id: 2,
    username: 'wife',
    email: 'wife@ainventory.kr',
    displayName: '아내 (서연)',
    role: 'member',
    defaultCloset: 'wife',
    closetName: '아내의 시그니처 옷장',
    profileCompleted: true,
    emailVerified: true,
    personalColor: 'spring_warm',
    personalColorLabelKo: '봄 웜톤',
    personalColorLabelEn: 'Spring Warm',
    gender: 'female',
    heightCm: 165,
    weightKg: 53,
    bodyShape: 'standard_balanced',
  },
  {
    id: 3,
    username: 'admin',
    email: 'admin@ainventory.kr',
    displayName: '관리자 (남편)',
    role: 'admin',
    defaultCloset: 'husband',
    closetName: '남편의 사이버 아틀리에',
    profileCompleted: true,
    emailVerified: true,
    personalColor: 'autumn_warm',
    personalColorLabelKo: '가을 웜톤',
    personalColorLabelEn: 'Autumn Warm',
    gender: 'male',
    heightCm: 178,
    weightKg: 73,
    bodyShape: 'upper_developed',
  },
];

const CYBER_DEMO_SHOWCASE_CATALOG = [
  {
    key: 'cyber_demo_moto_jacket',
    idOffset: 921,
    name: '블랙 크롭 레더 모토 라이더 자켓',
    name_en: 'Cropped Black Leather Moto Jacket',
    category: 'outer',
    subcategory: 'jacket',
    fabric: 'leather',
    material_key: 'leather',
    color_name: '블랙',
    color_hex: '#141418',
    primary_season: 'fall',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -2,
    max_temp: 20,
    water_resistant: true,
    formality: 'smart_casual',
    brand: 'CORVASSE',
    price: 1680000,
    image_url: '/seed/cyber-black-moto-jacket.webp',
    slot_key: 'outer',
    sleeveLength: 'long',
    hemLength: 'cropped',
    layerOrder: 3,
  },
  {
    key: 'cyber_demo_belted_pleated_skirt',
    idOffset: 926,
    name: '블랙 버클 벨티드 플리츠 미니 스커트',
    name_en: 'Black Belted Pleated Mini Skirt',
    category: 'bottom',
    subcategory: 'skirt',
    fabric: 'wool',
    material_key: 'wool',
    color_name: '블랙',
    color_hex: '#101015',
    primary_season: 'fall',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -4,
    max_temp: 28,
    water_resistant: false,
    formality: 'smart_casual',
    brand: 'AUMERRE',
    price: 1180000,
    image_url: '/seed/cyber-black-belted-pleated-skirt.webp',
    slot_key: 'bottom',
    hemLength: 'mini',
    layerOrder: 1,
  },
  {
    key: 'cyber_demo_pleated_skirt',
    idOffset: 922,
    name: '블랙 플리츠 미니 스커트',
    name_en: 'Black Pleated Mini Skirt',
    category: 'bottom',
    subcategory: 'skirt',
    fabric: 'wool',
    material_key: 'wool',
    color_name: '블랙',
    color_hex: '#121216',
    primary_season: 'fall',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -4,
    max_temp: 28,
    water_resistant: false,
    formality: 'smart_casual',
    brand: 'AUMERRE',
    price: 920000,
    image_url: '/seed/cyber-black-pleated-skirt.webp',
    slot_key: 'bottom',
    hemLength: 'mini',
    layerOrder: 1,
  },
  {
    key: 'cyber_demo_sheer_stockings',
    idOffset: 923,
    name: '블랙 시어 싸이하이 스타킹',
    name_en: 'Black Sheer Thigh-High Stockings',
    category: 'socks',
    subcategory: 'sheer_socks',
    fabric: 'nylon',
    material_key: 'nylon',
    color_name: '블랙',
    color_hex: '#18181D',
    primary_season: 'fall',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -5,
    max_temp: 26,
    water_resistant: false,
    formality: 'smart_casual',
    brand: 'QUELLANE',
    price: 68000,
    image_url: '/seed/cyber-black-sheer-stockings.webp',
    slot_key: 'socks',
    layerOrder: 0,
  },
  {
    key: 'cyber_demo_overknee_stockings',
    idOffset: 927,
    name: '블랙 시어 더블밴드 오버니 스타킹',
    name_en: 'Black Sheer Double-Band Over-the-Knee Stockings',
    category: 'socks',
    subcategory: 'sheer_socks',
    fabric: 'nylon',
    material_key: 'nylon',
    color_name: '블랙',
    color_hex: '#16161C',
    primary_season: 'fall',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -5,
    max_temp: 26,
    water_resistant: false,
    formality: 'smart_casual',
    brand: 'QUELLANE',
    price: 54000,
    image_url: '/seed/cyber-black-overknee-stockings.webp',
    slot_key: 'socks',
    layerOrder: 0,
  },
  {
    key: 'cyber_demo_combat_boots',
    idOffset: 924,
    name: '블랙 청키 러그솔 레이스업 컴뱃 부츠',
    name_en: 'Black Chunky Lug-Sole Combat Boots',
    category: 'shoes',
    subcategory: 'boots',
    fabric: 'leather',
    material_key: 'leather',
    color_name: '블랙',
    color_hex: '#141418',
    primary_season: 'winter',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 22,
    water_resistant: true,
    formality: 'smart_casual',
    brand: 'AUMERRE',
    price: 1550000,
    image_url: '/seed/cyber-black-combat-boots.webp',
    slot_key: 'shoes',
    shoeExposure: 'boots',
    layerOrder: 1,
  },
  {
    key: 'cyber_demo_platform_walker_boots',
    idOffset: 928,
    name: '블랙 플랫폼 레이스업 미드카프 워커 부츠',
    name_en: 'Black Platform Lace-Up Mid-Calf Walker Boots',
    category: 'shoes',
    subcategory: 'boots',
    fabric: 'leather',
    material_key: 'leather',
    color_name: '블랙',
    color_hex: '#121216',
    primary_season: 'winter',
    seasons: ['spring', 'fall', 'winter'],
    min_temp: -10,
    max_temp: 22,
    water_resistant: true,
    formality: 'smart_casual',
    brand: 'VANTEMOOR',
    price: 1720000,
    image_url: '/seed/cyber-black-platform-walker-boots.webp',
    slot_key: 'shoes',
    shoeExposure: 'boots',
    layerOrder: 1,
  },
  {
    key: 'cyber_demo_silver_choker',
    idOffset: 925,
    name: '925 실버 레이어드 체인 초커 목걸이',
    name_en: '925 Silver Layered Chain Choker Necklace',
    category: 'jewelry',
    subcategory: 'necklace',
    fabric: 'metal',
    material_key: 'metal',
    color_name: '실버',
    color_hex: '#D6DBE2',
    primary_season: 'all',
    seasons: ['spring', 'summer', 'fall', 'winter'],
    min_temp: -15,
    max_temp: 38,
    water_resistant: true,
    formality: 'smart_casual',
    brand: 'CORVASSE',
    price: 640000,
    image_url: '/seed/cyber-silver-chain-choker.webp',
    slot_key: 'jwl_neck',
    layerOrder: 4,
  },
];

export const STANDALONE_SAMPLE_GARMENTS: SampleCatalogGarment[] = [
  ...CYBER_DEMO_SHOWCASE_CATALOG,
  ...SEASONAL_120_CATALOG,
  ...ACCESSORY_JEWELRY_CATALOG,
  ...LAYERED_10_CATALOG,
  ...LUXURY_STREET_CATALOG,
].map((item) => {
  const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
  const imageUrl =
    item.image_url || getStudioSeedImageForGarment(item.category, item.subcategory);
  // Shared deterministic path rule (matches server/db.js) so ~1/3 start unworn,
  // including 4 pieces from the default sample look (ids 9926, 9925, 9111, 9231).
  const wearCount = isSampleGarmentUnworn(imageUrl) ? 0 : ((item.idOffset * 3) % 24) + 2;
  const cpw = costPerWear(item.price, wearCount);
  const materialKey = 'material_key' in item ? (item.material_key ?? null) : null;
  const explicitSlotKey = 'slot_key' in item && item.slot_key ? item.slot_key : spec.slotKey;
  return {
    key: item.key,
    id: 9000 + item.idOffset,
    closet_owner: 'sample',
    name: item.name,
    name_en: item.name_en,
    category: item.category,
    subcategory: item.subcategory,
    fabric: item.fabric,
    material_key: materialKey,
    color_name: item.color_name,
    color_hex: item.color_hex,
    primary_season: item.primary_season,
    seasons: [...item.seasons],
    min_temp: item.min_temp,
    max_temp: item.max_temp,
    water_resistant: item.water_resistant,
    formality: item.formality,
    brand: item.brand,
    size: 'M',
    memo: '샘플 체험용 캡슐 아틀리에 아이템',
    notes: '샘플 체험용 캡슐 아틀리에 아이템',
    price: item.price,
    wear_count: wearCount,
    cpw,
    is_favorite: item.key.startsWith('cyber_demo_') ? true : item.idOffset % 4 === 1,
    status: 'active',
    image_url: imageUrl,
    slot_key: explicitSlotKey,
    base_glb: spec.baseGlb,
    physics_preset: spec.physicsPreset,
    custom_texture: false,
    sleeveLength: item.sleeveLength,
    hemLength: item.hemLength,
    shoeExposure: item.shoeExposure,
    layerOrder: item.layerOrder,
  };
});

export const CYBER_DEMO_SHOWCASE_GARMENTS: SampleCatalogGarment[] =
  STANDALONE_SAMPLE_GARMENTS.filter((item) => item.key.startsWith('cyber_demo_'));

const STANDALONE_SAMPLE_ID_SET = new Set<number>(
  STANDALONE_SAMPLE_GARMENTS.map((g) => Number(g.id))
);

const STANDALONE_DEFAULT_SUBCATEGORY_BY_CATEGORY: Readonly<Record<string, string>> = {
  top: 'knit',
  bottom: 'slacks',
  outer: 'coat',
  shoes: 'sneakers',
  accessory: 'bag',
  jewelry: 'necklace',
};

type StandaloneGarmentExtraKey =
  | 'fit'
  | 'texture_feel'
  | 'material_composition'
  | 'thickness'
  | 'style_mood'
  | 'purchase_date'
  | 'purchase_store'
  | 'product_code'
  | 'care_tip'
  | 'fit_note'
  | 'garment_details'
  | 'official_source_url'
  | 'cutout_source'
  | 'ownership_scope'
  | 'wishlist_url'
  | 'wishlist_priority'
  | 'has_strap'
  | 'bag_carry_style';

function isBuiltInStandaloneCloset(closetKey: string): boolean {
  return closetKey === 'sample' || closetKey === 'husband' || closetKey === 'wife';
}

function buildStandaloneClosetGarments(
  targetCloset: string,
  allCustom: readonly GarmentRecord[]
): GarmentRecord[] {
  const customForCloset = allCustom.filter((g) => g.closet_owner === targetCloset);
  if (!isBuiltInStandaloneCloset(targetCloset)) {
    return customForCloset;
  }
  const customById = new Map<number, GarmentRecord>(
    customForCloset.map((g) => [Number(g.id), g])
  );
  const extraCustom = customForCloset.filter((g) => !STANDALONE_SAMPLE_ID_SET.has(Number(g.id)));
  const mergedSamples = STANDALONE_SAMPLE_GARMENTS.map((g) => {
    const override = customById.get(Number(g.id));
    return override
      ? { ...override, closet_owner: targetCloset }
      : { ...g, closet_owner: targetCloset };
  });
  return [...extraCustom, ...mergedSamples];
}

function extractStandaloneExtraPatch(
  body: Record<string, unknown>,
  currentDetails: unknown
): Partial<Record<StandaloneGarmentExtraKey, unknown>> {
  const extra: Partial<Record<StandaloneGarmentExtraKey, unknown>> = {};
  const stringFields: ReadonlyArray<readonly [StandaloneGarmentExtraKey, number]> = [
    ['fit', 32],
    ['texture_feel', 32],
    ['material_composition', 140],
    ['thickness', 24],
    ['style_mood', 32],
    ['purchase_date', 20],
    ['purchase_store', 80],
    ['product_code', 64],
    ['care_tip', 240],
    ['fit_note', 300],
    ['official_source_url', 500],
    ['ownership_scope', 32],
    ['wishlist_url', 500],
    ['wishlist_priority', 24],
  ];
  for (const [key, maxLen] of stringFields) {
    if (body[key] !== undefined) {
      extra[key] = String(body[key]).trim().slice(0, maxLen);
    }
  }
  if (
    body.garment_details !== undefined &&
    body.garment_details &&
    typeof body.garment_details === 'object'
  ) {
    extra.garment_details = mergeGarmentDetails(currentDetails, body.garment_details);
  }
  if (typeof body.cutout_source === 'string' && body.cutout_source.trim()) {
    extra.cutout_source = body.cutout_source.trim().slice(0, 32);
  }
  if (body.has_strap !== undefined) {
    extra.has_strap = Boolean(body.has_strap);
  }
  if (body.bag_carry_style !== undefined) {
    extra.bag_carry_style =
      body.bag_carry_style === null ? null : String(body.bag_carry_style).trim();
  }
  return extra;
}

function applyStandaloneGarmentPatch(
  existing: GarmentRecord,
  body: Record<string, unknown>,
  nextStatus?: string
): GarmentRecord {
  const nextCategory =
    body.category !== undefined && String(body.category).trim()
      ? String(body.category).trim()
      : existing.category;
  const nextSubcategory =
    body.subcategory !== undefined && String(body.subcategory).trim()
      ? String(body.subcategory).trim()
      : nextCategory !== existing.category
        ? STANDALONE_DEFAULT_SUBCATEGORY_BY_CATEGORY[nextCategory] || existing.subcategory
        : existing.subcategory;
  const categoryOrSubChanged =
    nextCategory !== existing.category || body.subcategory !== undefined;
  const nextSpec = categoryOrSubChanged
    ? resolveManifestSlotAndGlb(nextCategory, nextSubcategory)
    : null;
  const nextPrice =
    body.price !== undefined ? Math.max(0, Number(body.price) || 0) : existing.price;
  const nextWearCount =
    body.wear_count !== undefined
      ? Math.max(0, Number(body.wear_count) || 0)
      : existing.wear_count;
  const rawNotes = body.memo !== undefined ? body.memo : body.notes;
  const nextNotes =
    rawNotes !== undefined
      ? String(rawNotes).trim().slice(0, 500)
      : String(existing.memo ?? existing.notes ?? '');
  const hasNewImageData = typeof body.image_data === 'string' && body.image_data.trim().length > 0;
  const nextImageUrl = hasNewImageData
    ? String(body.image_data).trim()
    : typeof body.image_url === 'string' && body.image_url.trim()
      ? body.image_url.trim()
      : existing.image_url;

  return {
    ...existing,
    ...extractStandaloneExtraPatch(body, 'garment_details' in existing ? existing.garment_details : undefined),
    name:
      body.name !== undefined && String(body.name).trim()
        ? String(body.name).trim().slice(0, 120)
        : existing.name,
    ...(body.name_en !== undefined ? { name_en: String(body.name_en).trim().slice(0, 120) } : {}),
    category: nextCategory,
    subcategory: nextSubcategory,
    slot_key:
      body.slot_key !== undefined
        ? String(body.slot_key).trim()
        : nextSpec
          ? nextSpec.slotKey
          : existing.slot_key,
    base_glb:
      body.base_glb !== undefined
        ? String(body.base_glb).trim()
        : nextSpec
          ? nextSpec.baseGlb
          : existing.base_glb,
    physics_preset:
      body.physics_preset !== undefined
        ? String(body.physics_preset).trim()
        : nextSpec
          ? nextSpec.physicsPreset
          : existing.physics_preset,
    status: nextStatus ?? (normalizeGarmentStatus(existing.status) || existing.status || 'active'),
    is_favorite:
      body.is_favorite !== undefined ? Boolean(body.is_favorite) : existing.is_favorite,
    price: nextPrice,
    wear_count: nextWearCount,
    cpw: costPerWear(nextPrice, nextWearCount),
    brand: body.brand !== undefined ? String(body.brand).trim().slice(0, 80) : existing.brand,
    size:
      body.size !== undefined ? String(body.size).trim().slice(0, 32) : String(existing.size || ''),
    memo: nextNotes,
    notes: nextNotes,
    color_name:
      body.color_name !== undefined
        ? String(body.color_name).trim().slice(0, 32)
        : existing.color_name,
    color_hex:
      body.color_hex !== undefined
        ? String(body.color_hex).trim().slice(0, 16)
        : existing.color_hex,
    fabric: body.fabric !== undefined ? String(body.fabric).trim().slice(0, 48) : existing.fabric,
    seasons:
      Array.isArray(body.seasons) && body.seasons.length > 0
        ? body.seasons.map(String)
        : existing.seasons,
    min_temp:
      body.min_temp !== undefined && Number.isFinite(Number(body.min_temp))
        ? Number(body.min_temp)
        : existing.min_temp,
    max_temp:
      body.max_temp !== undefined && Number.isFinite(Number(body.max_temp))
        ? Number(body.max_temp)
        : existing.max_temp,
    water_resistant:
      body.water_resistant !== undefined
        ? Boolean(body.water_resistant)
        : existing.water_resistant,
    formality:
      body.formality !== undefined
        ? String(body.formality).trim().slice(0, 24)
        : existing.formality,
    image_url: nextImageUrl,
    custom_texture: hasNewImageData
      ? true
      : body.custom_texture !== undefined
        ? Boolean(body.custom_texture)
        : existing.custom_texture,
  };
}

function loadCustomStandaloneGarments(): GarmentRecord[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LOCAL_CUSTOM_GARMENTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as GarmentRecord[];
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function saveCustomStandaloneGarments(list: GarmentRecord[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCAL_CUSTOM_GARMENTS_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore
  }
}

const STANDALONE_SUB_ALIASES: Readonly<Record<string, readonly string[]>> = {
  umbrella: ['umbrella'],
  watch: ['watch'],
  gloves: ['gloves', 'leather_gloves', 'mittens'],
  eyewear: ['eyewear', 'sunglasses', 'glasses'],
  headwear: ['headwear', 'cap', 'hat', 'beanie', 'beret', 'bucket_hat'],
  neckwear: ['neckwear', 'scarf', 'muffler', 'tie', 'necktie'],
  belt: ['belt'],
  bag: ['bag', 'tote', 'crossbody', 'briefcase', 'backpack', 'messenger', 'clutch', 'duffel', 'hobo'],
  tote: ['tote'],
  briefcase: ['briefcase'],
  backpack: ['backpack'],
  messenger: ['messenger'],
  clutch: ['clutch'],
  duffel: ['duffel'],
  hobo: ['hobo'],
  earring: ['earring'],
  necklace: ['necklace'],
  bracelet: ['bracelet'],
  ring: ['ring'],
  brooch: ['brooch'],
};

function ensureStandaloneMaterialSeedsForCloset(closetOwner: string): GarmentRecord[] {
  const custom = loadCustomStandaloneGarments();
  const forCloset = custom.filter((g) => g.closet_owner === closetOwner);
  let mutated = false;
  for (const [subKey, items] of Object.entries(ACCESSORY_JEWELRY_BY_SUBCATEGORY)) {
    if (!Array.isArray(items) || items.length === 0) continue;
    const targetCategory = items[0].category;
    const aliases = STANDALONE_SUB_ALIASES[subKey] || [subKey];
    const existing = forCloset.filter(
      (g) => g.category === targetCategory && aliases.includes(String(g.subcategory || ''))
    );
    if (existing.length > 0) continue;
    for (const item of items) {
      const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
      const created: GarmentRecord = {
        id: 19000 + item.idOffset + Math.floor(Math.random() * 900),
        closet_owner: closetOwner,
        name: item.name,
        name_en: item.name_en,
        category: item.category,
        subcategory: item.subcategory,
        fabric: item.fabric,
        color_name: item.color_name,
        color_hex: item.color_hex,
        seasons: [...item.seasons],
        min_temp: item.min_temp,
        max_temp: item.max_temp,
        water_resistant: item.water_resistant,
        formality: item.formality,
        brand: item.brand,
        size: 'FREE',
        memo: '샘플 체험용 캡슐 아틀리에 아이템',
        notes: '샘플 체험용 캡슐 아틀리에 아이템',
        price: item.price,
        wear_count: 2,
        cpw: Math.round(item.price / 2),
        is_favorite: item.idOffset % 5 === 1,
        status: 'active',
        image_url: item.image_url,
        slot_key: spec.slotKey,
        base_glb: spec.baseGlb,
        physics_preset: spec.physicsPreset,
        custom_texture: false,
      };
      custom.push(created);
      forCloset.push(created);
      mutated = true;
    }
  }
  if (mutated) {
    saveCustomStandaloneGarments(custom);
  }
  return custom.filter((g) => g.closet_owner === closetOwner);
}

function loadUsers(): StoredStandaloneUser[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LOCAL_USERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as StoredStandaloneUser[];
        }
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_STANDALONE_USERS.map((u) => ({ ...u }));
}

function saveUsers(users: StoredStandaloneUser[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const sanitizedForDisk = users.map((u) => {
        const copy = { ...u } as StoredStandaloneUser & { password?: string };
        delete copy.password;
        return copy;
      });
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(sanitizedForDisk));
    }
  } catch {
    // ignore
  }
}

function sanitizeUser(u: StoredStandaloneUser | null | undefined): UserProfile | null {
  if (!u) return null;
  const copy = { ...u } as StoredStandaloneUser & { password?: string };
  delete copy.password;
  delete copy.passwordHash;
  return copy;
}

function clearStandaloneProfileKeys(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(LOCAL_PROFILE_HANDEDNESS_KEY);
    localStorage.removeItem(LOCAL_PROFILE_SAVED_KEY);
    localStorage.removeItem(LOCAL_PROFILE_OWNER_KEY);
  } catch {
    // ignore storage remove error
  }
}

function readStoredStandaloneSessionRaw(): UserProfile | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LOCAL_SESSION_KEY);
      return raw ? (JSON.parse(raw) as UserProfile) : null;
    }
  } catch {
    // ignore
  }
  return null;
}

function getHeaderValueCaseInsensitive(
  headers: Record<string, string> | undefined,
  targetName: string
): string {
  if (!headers) return '';
  const targetLower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === targetLower && typeof v === 'string') {
      return v.trim();
    }
  }
  return '';
}

function resolveCallerBearerToken(headers?: Record<string, string>): string {
  const authHeader = getHeaderValueCaseInsensitive(headers, 'authorization');
  if (authHeader) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  try {
    if (typeof localStorage !== 'undefined') {
      return String(localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || '').trim();
    }
  } catch {
    // ignore storage read error
  }
  return '';
}

function doesTokenMatchSessionUser(token: string, user: UserProfile): boolean {
  if (!token) return true;
  if (!token.startsWith('standalone')) return false;
  const tokIdMatch = token.match(/^standalone_tok_(\d+)_/);
  if (tokIdMatch) return Number(tokIdMatch[1]) === Number(user.id);
  const regIdMatch = token.match(/^standalone_reg_(\d+)$/);
  if (regIdMatch) return Number(regIdMatch[1]) === Number(user.id);
  if (token.startsWith('standalone_site_demo_')) {
    return user.role === 'site_demo' || user.username === 'site_demo';
  }
  if (token.startsWith('standalone_apple_')) {
    return String(user.username || '').startsWith('apple_');
  }
  if (token.startsWith('standalone_google_')) {
    return String(user.username || '').startsWith('google_');
  }
  if (token.startsWith('standalone-')) {
    const prefixLen = 'standalone-'.length;
    const lastDash = token.lastIndexOf('-');
    if (lastDash > prefixLen && /^\d+$/.test(token.slice(lastDash + 1))) {
      return String(user.username || '') === token.slice(prefixLen, lastDash);
    }
  }
  return false;
}

function getActiveSessionUser(headers?: Record<string, string>): UserProfile | null {
  if (getHeaderValueCaseInsensitive(headers, 'x-demo-mode') === 'sample') {
    return null;
  }
  const stored = readStoredStandaloneSessionRaw();
  if (!stored) return null;
  const token = resolveCallerBearerToken(headers);
  if (token && !doesTokenMatchSessionUser(token, stored)) {
    return null;
  }
  return stored;
}

function setActiveSessionUser(user: StoredStandaloneUser | UserProfile | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (user) {
      const prev = readStoredStandaloneSessionRaw();
      const next = sanitizeUser(user as StoredStandaloneUser)!;
      if (
        prev &&
        (String(prev.id) !== String(next.id) || String(prev.username || '') !== String(next.username || ''))
      ) {
        clearStandaloneProfileKeys();
      }
      localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(next));
    } else {
      localStorage.removeItem(LOCAL_SESSION_KEY);
      clearStandaloneProfileKeys();
    }
  } catch {
    // ignore
  }
}

function resolveStandaloneProfileOwner(
  sessionUser: UserProfile | null,
  headerKey: string
): string {
  return sessionUser ? `user:${sessionUser.id}` : `guest:${headerKey || 'default'}`;
}

function isStoredProfileOwnerMatch(expectedOwner: string): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const storedOwner = String(localStorage.getItem(LOCAL_PROFILE_OWNER_KEY) || '').trim();
    return Boolean(storedOwner) && storedOwner === expectedOwner;
  } catch {
    return false;
  }
}

function parseBody(rawBody: unknown): Record<string, unknown> {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object') return rawBody as Record<string, unknown>;
  return {};
}

function createHttpError(
  message: string,
  status: number,
  code?: string
): Error & { status: number; code?: string; data?: Record<string, unknown> } {
  const err = new Error(message) as Error & {
    status: number;
    code?: string;
    data?: Record<string, unknown>;
  };
  err.status = status;
  if (code) {
    err.code = code;
    err.data = { error: message, code };
  }
  return err;
}

interface StandaloneScenarioSpec {
  key: string;
  label: string;
  cityName: string;
  condition: string;
  weatherCode: number;
  tempMin: number;
  tempMax: number;
  windSpeed: number | null;
  precipProb: number | null;
  humidity: number | null;
  recommendedMotion: string;
  weatherTip: string;
  weatherTipEn: string;
  isSnowy?: boolean;
}

const LIVE_WEATHER_SCENARIO: StandaloneScenarioSpec = {
  key: 'live',
  label: '실시간 오늘 예보',
  cityName: '서울',
  condition: '오늘 예보 · 구름 조금',
  weatherCode: 2,
  tempMin: 9,
  tempMax: 18,
  windSpeed: 12,
  precipProb: 15,
  humidity: 50,
  recommendedMotion: 'idle',
  weatherTip:
    '오늘 아침 9°C · 낮 18°C로 활동하기 쾌적한 구름 조금 예보입니다. 탈착하기 좋은 가벼운 아우터 레이어드를 추천합니다.',
  weatherTipEn:
    "Partly cloudy today with 9°C in the morning and 18°C in the afternoon, comfortable for being out. A light outer layer that's easy to take off is recommended.",
};

const WEATHER_SCENARIOS: Record<string, StandaloneScenarioSpec> = {
  crisp_autumn: {
    key: 'crisp_autumn',
    label: '선선한 가을 맑음',
    cityName: '서울',
    condition: '맑음',
    weatherCode: 1,
    tempMin: 7,
    tempMax: 16,
    windSpeed: 11,
    precipProb: 10,
    humidity: 48,
    recommendedMotion: 'idle',
    weatherTip: '일교차가 있는 선선한 날씨입니다. 니트 위에 가벼운 코트 레이어드를 추천합니다.',
    weatherTipEn:
      'Cool weather with a temperature swing between morning and afternoon. Layer a light coat over a knit.',
  },
  cloudy_overcast: {
    key: 'cloudy_overcast',
    label: '구름 낀 흐린 날',
    cityName: '서울',
    condition: '흐림',
    weatherCode: 3,
    tempMin: 10,
    tempMax: 16,
    windSpeed: 10,
    precipProb: 25,
    humidity: 66,
    recommendedMotion: 'idle',
    weatherTip: '부드러운 흐림 날씨입니다. 차분한 뉴트럴 니트와 트렌치 레이어드가 잘 어울립니다.',
    weatherTipEn:
      'Soft overcast weather. Calm neutral knits layered with a trench coat pair well.',
  },
  rainy_cool: {
    key: 'rainy_cool',
    label: '비 오는 쌀쌀한 날',
    cityName: '서울',
    condition: '비 예보',
    weatherCode: 61,
    tempMin: 9,
    tempMax: 13,
    windSpeed: 19,
    precipProb: 80,
    humidity: 84,
    recommendedMotion: 'umbrella',
    weatherTip: '비와 바람이 동반됩니다. 발수 아우터와 어두운 톤 하의·우산 매치를 추천합니다.',
    weatherTipEn:
      'Rain and wind are expected. Go with water-resistant outerwear, dark-toned bottoms, and an umbrella.',
  },
  snowy_winter: {
    key: 'snowy_winter',
    label: '함박눈 내리는 겨울날',
    cityName: '서울',
    condition: '눈 예보',
    weatherCode: 73,
    tempMin: -4,
    tempMax: 1,
    windSpeed: 12,
    precipProb: 85,
    humidity: 76,
    isSnowy: true,
    recommendedMotion: 'umbrella',
    weatherTip: '함박눈이 예보된 겨울 날씨입니다. 울 코트·패딩과 방한 비니 레이어드를 추천합니다.',
    weatherTipEn:
      'Heavy snow is forecast for this winter weather. Layer a wool coat or padded jacket with a warm beanie.',
  },
  windy_gale: {
    key: 'windy_gale',
    label: '강풍 부는 날',
    cityName: '서울',
    condition: '강풍 주의보',
    weatherCode: 2,
    tempMin: 8,
    tempMax: 15,
    windSpeed: 32,
    precipProb: 15,
    humidity: 44,
    recommendedMotion: 'wind',
    weatherTip: '강한 바람(풍속 32km/h)이 예보되어 있습니다. 트렌치·오버코트와 캐시미어 머플러를 매치하세요.',
    weatherTipEn:
      'Strong winds (32 km/h) are forecast. Pair a trench or overcoat with a cashmere scarf.',
  },
  warm_spring: {
    key: 'warm_spring',
    label: '포근한 봄 · 초여름',
    cityName: '서울',
    condition: '구름 조금',
    weatherCode: 2,
    tempMin: 14,
    tempMax: 24,
    windSpeed: 9,
    precipProb: 15,
    humidity: 52,
    recommendedMotion: 'idle',
    weatherTip: '가볍게 걷기 좋은 산뜻한 기온입니다. 단품 니트나 셔츠와 크로스백 조합이 잘 어울립니다.',
    weatherTipEn:
      'Fresh, mild temperatures great for light walking. A standalone knit or shirt with a crossbody bag pairs well.',
  },
  summer_heatwave: {
    key: 'summer_heatwave',
    label: '한여름 폭염 주의보',
    cityName: '서울',
    condition: '폭염 주의보',
    weatherCode: 0,
    tempMin: 26,
    tempMax: 34,
    windSpeed: 8,
    precipProb: 10,
    humidity: 68,
    recommendedMotion: 'idle',
    weatherTip: '33°C 이상의 무더운 폭염 날씨입니다. 통기성 좋은 린넨·코튼 상의와 선글라스를 매치하세요.',
    weatherTipEn:
      'Hot heatwave conditions of 33°C or higher. Pair breathable linen or cotton tops with sunglasses.',
  },
  winter_cold: {
    key: 'winter_cold',
    label: '영하권 겨울 한파',
    cityName: '서울',
    condition: '한파 주의보',
    weatherCode: 0,
    tempMin: -10,
    tempMax: -4,
    windSpeed: 28,
    precipProb: 10,
    humidity: 34,
    recommendedMotion: 'wind',
    weatherTip: '영하 10도 안팎의 매서운 한파 날씨입니다. 헤비 울·패딩 아우터와 방한 비니·머플러가 필수입니다.',
    weatherTipEn:
      'Bitter cold around -10°C. Heavy wool or padded outerwear with a warm beanie and scarf is essential.',
  },
  sunshower: {
    key: 'sunshower',
    label: '해 뜨는 여우비',
    cityName: '서울',
    condition: '여우비',
    weatherCode: 80,
    tempMin: 16,
    tempMax: 23,
    windSpeed: 12,
    precipProb: 62,
    humidity: 72,
    recommendedMotion: 'umbrella',
    weatherTip: '햇살과 가벼운 소나기가 함께 오는 여우비입니다. 밝은 톤 발수 아우터와 휴대용 우산을 추천합니다.',
    weatherTipEn:
      'A sunshower with sunshine and light passing rain. A light-toned water-resistant outer layer and a compact umbrella are recommended.',
  },
  thunderstorm: {
    key: 'thunderstorm',
    label: '천둥번개 동반 폭우',
    cityName: '서울',
    condition: '뇌우 · 천둥번개',
    weatherCode: 95,
    tempMin: 14,
    tempMax: 19,
    windSpeed: 29,
    precipProb: 95,
    humidity: 90,
    recommendedMotion: 'umbrella',
    weatherTip: '불규칙한 낙뢰와 강한 비가 예보되어 있습니다. 방수 재킷과 미끄럼 방지 신발을 챙기고 실내 대피를 우선하세요.',
    weatherTipEn:
      'Irregular lightning and heavy rain are forecast. Wear a waterproof jacket and non-slip shoes, and prioritize taking shelter indoors.',
  },
  dry_lightning: {
    key: 'dry_lightning',
    label: '마른 하늘 번개 (건뇌)',
    cityName: '서울',
    condition: '마른 번개',
    weatherCode: 1,
    tempMin: 18,
    tempMax: 26,
    windSpeed: 16,
    precipProb: 8,
    humidity: 36,
    recommendedMotion: 'idle',
    weatherTip: '비는 없지만 마른 하늘에 낙뢰 위험이 있습니다. 트인 곳을 피하고 실내로 들어가 주세요.',
    weatherTipEn:
      'There is no rain, but lightning is possible. Avoid open areas and go indoors.',
  },
  mud_rain: {
    key: 'mud_rain',
    label: '황사 동반 흙비',
    cityName: '서울',
    condition: '황사비',
    weatherCode: 61,
    tempMin: 12,
    tempMax: 18,
    windSpeed: 21,
    precipProb: 75,
    humidity: 74,
    recommendedMotion: 'umbrella',
    weatherTip: '황사 미세먼지와 비가 함께 내리는 황사비입니다. 밝은 옷·스웨이드를 피하고 세탁이 쉬운 어두운 방수 쉘을 추천합니다.',
    weatherTipEn:
      'Dust-mixed rain combining yellow dust fine particles and rain. Avoid light clothes and suede, and wear an easy-wash dark waterproof shell.',
  },
  sleet_freezing: {
    key: 'sleet_freezing',
    label: '눈과 비가 섞인 진눈깨비',
    cityName: '서울',
    condition: '진눈깨비',
    weatherCode: 68,
    tempMin: -1,
    tempMax: 3,
    windSpeed: 17,
    precipProb: 85,
    humidity: 86,
    isSnowy: true,
    recommendedMotion: 'umbrella',
    weatherTip: '눈과 비가 섞여 체온이 빠르게 떨어집니다. 방수 패딩·코트와 방수 부츠 조합이 필수입니다.',
    weatherTipEn:
      'Mixed snow and rain can lower body temperature quickly. A waterproof padded jacket or coat with waterproof boots is essential.',
  },
  typhoon: {
    key: 'typhoon',
    label: '태풍 특보 (재해 시뮬레이션)',
    cityName: '서울',
    condition: '태풍 경보',
    weatherCode: 99,
    tempMin: 18,
    tempMax: 23,
    windSpeed: 76,
    precipProb: 100,
    humidity: 96,
    recommendedMotion: 'wind',
    weatherTip: '강풍과 폭우가 동반된 태풍 경보입니다. 외출을 자제하고, 꼭 나가야 하면 우산 대신 방수 레인코트와 젖지 않는 신발을 챙기세요.',
    weatherTipEn:
      'Typhoon warning with strong winds and heavy rain. Avoid going out. If you must, take a waterproof raincoat and water-resistant shoes instead of an umbrella.',
  },
  earthquake: {
    key: 'earthquake',
    label: '지진 발생 (재해 시뮬레이션)',
    cityName: '서울',
    condition: '지진 재난 경보',
    weatherCode: 2,
    tempMin: 14,
    tempMax: 20,
    windSpeed: 12,
    precipProb: 5,
    humidity: 48,
    recommendedMotion: 'idle',
    weatherTip: '지진 재난 경보입니다. 옷보다 대피가 먼저입니다. 낙하물을 피해 안전한 곳으로 이동하고, 신발은 굽 낮은 운동화가 좋습니다.',
    weatherTipEn:
      'Earthquake warning. Getting to safety comes before clothes. Keep away from falling objects, and choose low-heeled sneakers.',
  },
  yellow_dust: {
    key: 'yellow_dust',
    label: '황사 · 미세먼지',
    cityName: '서울',
    condition: '황사 · 미세먼지',
    weatherCode: 2,
    tempMin: 10,
    tempMax: 19,
    windSpeed: 14,
    precipProb: 5,
    humidity: 38,
    recommendedMotion: 'idle',
    weatherTip: '황사와 미세먼지가 짙은 날입니다. 먼지가 잘 붙지 않는 매끈한 아우터와 세탁하기 쉬운 옷을 추천합니다.',
    weatherTipEn:
      'Yellow dust and fine dust are heavy today. A smooth outer layer that holds less dust and easy-to-wash clothes are recommended.',
  },
  fog_mist: {
    key: 'fog_mist',
    label: '안개 · 습기',
    cityName: '서울',
    condition: '안개',
    weatherCode: 45,
    tempMin: 9,
    tempMax: 15,
    windSpeed: 5,
    precipProb: 20,
    humidity: 95,
    recommendedMotion: 'idle',
    weatherTip: '안개가 끼고 습한 날입니다. 가벼운 겉옷과 물기에 강한 신발을 추천합니다.',
    weatherTipEn: 'It is foggy and damp. A light outer layer and shoes that handle moisture are recommended.',
  },
  golden_hour: {
    key: 'golden_hour',
    label: '노을 · 골든아워',
    cityName: '서울',
    condition: '맑음',
    weatherCode: 0,
    tempMin: 13,
    tempMax: 22,
    windSpeed: 7,
    precipProb: 0,
    humidity: 48,
    recommendedMotion: 'idle',
    weatherTip: '해 질 무렵의 맑은 날씨입니다. 저녁에 쌀쌀해질 수 있어 가벼운 겉옷을 추천합니다.',
    weatherTipEn:
      'Clear weather around sunset. It can get chilly in the evening, so a light outer layer is recommended.',
  },
};

function computeStandaloneShoppingAnalysis(
  body: Record<string, unknown>,
  closetItems: GarmentRecord[]
) {
  const candidateName = String(body.candidate_name || '매장 촬영 새 옷');
  const category = String(body.category || 'top');
  const subcategory = String(body.subcategory || '');
  const colorName = String(body.color_name ?? '').trim();
  const colorHex = String(body.color_hex ?? '').trim();
  const price = Math.max(0, Number(body.price) || 0);
  const imageUrl = String(
    body.image_data || body.image_url || '/seed/store-navy-sweater.jpg'
  );

  const sameCat = closetItems.filter((g) => g.category === category);
  const scored = sameCat
    .map((item) => {
      const { similarity, colorCompared, subcategoryKnown } = scoreOwnedItem(
        { subcategory, color_name: colorName, color_hex: colorHex },
        item
      );
      const cpw = costPerWear(item.price, item.wear_count);
      return { ...item, similarity, cpw, colorCompared, subcategoryKnown };
    })
    .sort((a, b) => b.similarity - a.similarity);

  const similarItems = scored.filter((i) => i.similarity >= 68);
  const topMatch = similarItems[0];
  const { verdict, similarCount, maxSimilarity, uncomparedCount } = decideShoppingVerdict(scored);
  const allUncompared = scored.length > 0 && uncomparedCount === scored.length;

  let confidenceLabel = '옷장 빈틈 채우기 · 구매 적극 지지';
  let headline = '내 옷장에 비슷한 옷이 없습니다. 사셔도 좋습니다!';
  let summary = colorName
    ? `현재 옷장에 ${colorName} 톤의 동일 카테고리 중복 아이템이 없습니다. 옷장 활용도를 높여줄 선택입니다.`
    : '현재 옷장에 동일 카테고리 중복 아이템이 없습니다. 옷장 활용도를 높여줄 선택입니다.';

  if (verdict === 'unknown') {
    confidenceLabel = '비교하지 못함';
    if (allUncompared) {
      headline = '옷 정보가 부족해 비교하지 못했습니다';
      summary = '옷의 세부 종류나 색을 적은 뒤 다시 확인해 주세요.';
    } else {
      headline = `옷장의 ${uncomparedCount}벌은 비교하지 못했습니다`;
      summary = '비교한 옷 가운데 비슷한 옷은 없었습니다. 비교하지 못한 옷은 세부 종류와 색을 적으면 비교할 수 있습니다.';
    }
  } else if (verdict === 'skip') {
    confidenceLabel = '중복 구매 주의 · 보유 아이템 활용 권장';
    headline = `내 옷장에 비슷한 옷이 ${similarCount}벌 있습니다 (최대 유사도 ${maxSimilarity}%)`;
    summary = topMatch?.colorCompared
      ? `'${topMatch.name || '보유 의류'}'와(과) 색과 종류가 거의 겹칩니다. 기존 옷을 먼저 활용하시는 것을 권장합니다.`
      : `'${topMatch?.name || '보유 의류'}'와(과) 종류가 겹칩니다. 기존 옷을 먼저 활용하시는 것을 권장합니다.`;
  } else if (verdict === 'consider') {
    confidenceLabel = '비슷한 무드 보유 · 디테일 비교 권장';
    headline = `비슷한 옷이 ${similarCount}벌 있습니다 (유사도 ${maxSimilarity}%)`;
    const matchName = topMatch?.name || '보유 의류';
    summary = !topMatch?.subcategoryKnown
      ? `보유 중인 '${matchName}'과(와) 색이 비슷합니다. 세부 종류가 적혀 있지 않아 같은 옷인지는 직접 확인해 주세요.`
      : topMatch?.colorCompared
        ? `보유 중인 '${matchName}'과 같은 계열이지만 소재나 두께감이 다르다면 교차 착용용으로 고려해볼 만합니다.`
        : `보유 중인 '${matchName}'과 같은 종류입니다. 소재나 두께감이 다르다면 교차 착용용으로 고려해볼 만합니다.`;
  }

  const pairingPool = closetItems.filter((g) => g.category !== category).slice(0, 3);
  const pairingOutfits =
    pairingPool.length >= 2
      ? [
          {
            key: pairingPool.map((x) => x.id).join('-'),
            label: '즉시 활용 데일리 조합',
            existingItems: pairingPool,
          },
        ]
      : [];

  return {
    checkId: null,
    isSampleDemo: true,
    candidate: {
      closet_owner: String(body.closet_owner || 'sample'),
      candidate_name: candidateName,
      category,
      subcategory,
      color_name: colorName,
      color_hex: colorHex,
      price,
      image_url: imageUrl,
    },
    analysis: {
      verdict,
      confidenceLabel,
      headline,
      summary,
      similarCount,
      maxSimilarity,
      uncomparedCount,
      comparedCount: scored.length - uncomparedCount,
      similarItems: similarItems.slice(0, 4),
      closestOtherItems: !allUncompared && similarItems.length === 0 ? scored.slice(0, 2) : [],
      compatibleCount: closetItems.filter((g) => g.category !== category).length,
      pairingOutfits,
      partnerInsight: null,
      estimatedCpw10Wears: price > 0 ? Math.round(price / 10) : null,
    },
  };
}

const MAX_STANDALONE_EXCLUDE_IDS = 200;

function parseStandaloneExcludeIds(raw: string | null): Set<number> {
  const ids = new Set<number>();
  if (!raw) return ids;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const id = Number(trimmed);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    ids.add(id);
    if (ids.size >= MAX_STANDALONE_EXCLUDE_IDS) break;
  }
  return ids;
}

export async function handleStandaloneApiFallback(
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<Record<string, unknown>> {
  const method = String(options.method || 'GET').toUpperCase();
  const body = parseBody(options.body);
  const [pathname, queryStr = ''] = path.split('?');
  const params = new URLSearchParams(queryStr);

  // ---------------- AUTH ENDPOINTS ----------------
  if (pathname === '/auth/login' && method === 'POST') {
    const uname = String(body.username || '').trim().toLowerCase();
    const pw = String(body.password || '');
    const users = loadUsers();
    const found = users.find(
      (u) =>
        String(u.username).toLowerCase() === uname ||
        (u.email && String(u.email).toLowerCase() === uname)
    );
    if (!found || !(await verifyStandalonePassword(pw, found))) {
      throw createHttpError('아이디(이메일) 또는 비밀번호가 올바르지 않습니다.', 401);
    }
    const clean = sanitizeUser(found)!;
    setActiveSessionUser(clean);
    return { token: `standalone_tok_${found.id}_${Date.now()}`, user: clean };
  }

  if (pathname === '/auth/site-demo' && method === 'POST') {
    const siteDemoUser: UserProfile = {
      id: 9001,
      username: 'site_demo',
      email: 'site-demo@ainvtry.com',
      displayName: '사이트 데모',
      role: 'site_demo',
      roleMeta: {
        code: 'site_demo',
        nameKo: '사이트 데모 권한',
        nameEn: 'Site Demo Role',
        descriptionKo: '라이브 앱 UI를 안전하게 체험하는 읽기·피팅 미리보기 전용 권한',
        descriptionEn: 'Read-only live preview access to the curated sample wardrobe and fitting UI',
        isSystem: true,
      },
      permissions: [
        'closet:read_sample',
        'outfit:read',
        'calendar:read',
        'packing:read',
        'stats:read',
        'profile:read',
        'vton:preview',
        'menu:outfits',
        'menu:closet',
        'menu:calendar',
        'menu:stats',
        'menu:profile',
        'btn:outfits:stage_bg',
        'btn:outfits:weather_scenario',
        'btn:stats:detail',
      ],
      isSiteDemo: true,
      defaultCloset: 'sample',
      closetName: '사이트 데모 옷장',
      profileCompleted: true,
      emailVerified: true,
      personalColor: 'winter_cool',
      personalColorLabelKo: '겨울 쿨톤',
      personalColorLabelEn: 'Winter Cool',
      gender: 'female',
      heightCm: 170,
      weightKg: 52,
      bodyShape: 'standard_balanced',
      skinToneHex: '#F2DFD3',
      handedness: 'right',
      dominantHand: 'right',
    };
    setActiveSessionUser(siteDemoUser);
    return { token: `standalone_site_demo_${Date.now()}`, user: siteDemoUser };
  }

  if (pathname === '/auth/permissions' && method === 'GET') {
    const active = getActiveSessionUser();
    return {
      role: active?.role || 'guest',
      roleMeta: active?.roleMeta || null,
      permissions: active?.permissions || [
        'closet:read_sample',
        'outfit:read',
        'calendar:read',
        'packing:read',
        'stats:read',
        'profile:read',
        'vton:preview',
        'menu:outfits',
        'menu:closet',
        'menu:calendar',
        'menu:stats',
        'menu:profile',
        'btn:outfits:stage_bg',
        'btn:outfits:weather_scenario',
        'btn:stats:detail',
      ],
      isSiteDemo: Boolean(active?.isSiteDemo || active?.role === 'site_demo'),
    };
  }

  if (pathname === '/auth/apple' && method === 'POST') {
    const sub = String(body.appleSub || body.apple_sub || 'apple_hig_member_01').trim();
    const subSuffix = (await sha256Hex(sub)).slice(0, 8);
    const appleUsername = `apple_${subSuffix}`;
    const appleUser: UserProfile = {
      id: 77,
      username: appleUsername,
      email: String(body.email || `${appleUsername}@privaterelay.appleid.com`),
      displayName: String(body.fullName || body.full_name || 'Apple 사용자'),
      role: 'member',
      defaultCloset: `closet_${appleUsername}`,
      closetName: '내 옷장',
      profileCompleted: true,
      emailVerified: true,
      personalColor: 'summer_cool',
      personalColorLabelKo: '여름 쿨톤',
      personalColorLabelEn: 'Summer Cool',
      gender: 'unspecified',
      heightCm: 168,
      weightKg: 58,
      bodyShape: 'standard_balanced',
    };
    setActiveSessionUser(appleUser);
    return { ok: true, token: `standalone_apple_${Date.now()}`, user: appleUser };
  }

  if (pathname === '/auth/google' && method === 'POST') {
    const credential = String(body.credential || '').trim();
    let sub = '';
    let email = '';
    let displayName = 'Google 사용자';

    if (credential) {
      try {
        const parts = credential.split('.');
        if (parts.length === 3) {
          const payloadJson = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
          const payload = JSON.parse(payloadJson);
          if (payload && payload.sub) {
            sub = String(payload.sub).trim();
            if (payload.email) email = String(payload.email).trim();
            if (payload.name) displayName = String(payload.name).trim();
          }
        }
      } catch {
        // Fallback to synthetic sub
      }
    }

    if (!sub) {
      sub = String(body.googleSub || body.sub || 'google_atelier_member_01').trim();
    }
    const subSuffix = (await sha256Hex(sub)).slice(0, 8);
    const googleUsername = `google_${subSuffix}`;
    const googleEmail = email || `${googleUsername}@gmail.com`;

    const googleUser: UserProfile = {
      id: 88,
      username: googleUsername,
      email: googleEmail,
      displayName,
      role: 'member',
      defaultCloset: `closet_${googleUsername}`,
      closetName: '내 옷장',
      profileCompleted: true,
      emailVerified: true,
      personalColor: 'autumn_warm',
      personalColorLabelKo: '가을 웜톤',
      personalColorLabelEn: 'Autumn Warm',
      gender: 'unspecified',
      heightCm: 172,
      weightKg: 64,
      bodyShape: 'standard_balanced',
    };
    setActiveSessionUser(googleUser);
    return { ok: true, token: `standalone_google_${Date.now()}`, user: googleUser };
  }

  if (pathname === '/auth/send-verification' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw createHttpError('유효한 이메일 주소를 입력해 주세요.', 400);
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(
          LOCAL_OTP_KEY,
          JSON.stringify({ email, code, expiresAt: Date.now() + 10 * 60 * 1000, verified: false })
        );
      }
    } catch {
      // ignore
    }
    return { ok: true, resendCooldownSec: 60, cooldownSec: 60, devPreviewCode: code };
  }

  if (pathname === '/auth/verify-email-code' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    let stored: { email?: string; code?: string; expiresAt?: number; verified?: boolean } | null =
      null;
    try {
      if (typeof localStorage !== 'undefined') {
        stored = JSON.parse(localStorage.getItem(LOCAL_OTP_KEY) || 'null');
      }
    } catch {
      stored = null;
    }
    if (
      !stored ||
      stored.email !== email ||
      stored.code !== code ||
      (stored.expiresAt && Date.now() > stored.expiresAt)
    ) {
      throw createHttpError('인증코드 6자리가 일치하지 않거나 만료되었습니다.', 400);
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LOCAL_OTP_KEY, JSON.stringify({ ...stored, verified: true }));
      }
    } catch {
      // ignore
    }
    return { ok: true, verified: true };
  }

  if ((pathname === '/auth/register-email' || pathname === '/auth/register') && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const rawPw = String(body.password || '');
    if (rawPw.length < 6) {
      throw createHttpError('비밀번호는 6자 이상 입력해 주세요.', 400);
    }
    const users = loadUsers();
    const newId = Date.now();
    const baseUser = String(body.username || email.split('@')[0] || `member_${newId}`)
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '');
    const displayName = String(body.displayName || body.display_name || baseUser || '신규회원');
    const passwordHash = await hashStandalonePassword(rawPw);

    const newUser: StoredStandaloneUser = {
      id: newId,
      username: baseUser,
      email,
      passwordHash,
      displayName,
      role: 'member',
      defaultCloset: `closet_${baseUser}`,
      closetName: String(body.closetName || body.closet_name || `${displayName}의 옷장`),
      profileCompleted: false,
      emailVerified: true,
      personalColor: 'autumn_warm',
      personalColorLabelKo: '가을 웜톤',
      personalColorLabelEn: 'Autumn Warm',
      gender: String(body.gender || 'unspecified'),
      heightCm: body.gender === 'female' ? 164 : 175,
      weightKg: body.gender === 'female' ? 53 : 70,
      bodyShape: 'standard_balanced',
    };
    users.push(newUser);
    saveUsers(users);
    const clean = sanitizeUser(newUser)!;
    setActiveSessionUser(clean);
    return { ok: true, token: `standalone_reg_${newId}`, user: clean };
  }

  if (pathname === '/auth/config' && method === 'GET') {
    return {
      ok: true,
      googleEnabled: false,
      googleClientId: null,
      googleOAuthCodeFlowEnabled: false,
      appleEnabled: false,
      dbDialect: 'standalone',
      storageMode: 'local',
    };
  }

  if (pathname === '/auth/providers' && method === 'GET') {
    const u = getActiveSessionUser(options?.headers);
    if (!u) {
      throw createHttpError('로그인이 필요합니다.', 401);
    }
    const authProvider = String(u.authProvider || 'email');
    return {
      ok: true,
      authProvider,
      hasPassword: authProvider === 'email',
      canUnlinkGoogle: false,
      providers: [],
    };
  }

  if (pathname === '/auth/me' && method === 'GET') {
    const u = getActiveSessionUser(options?.headers);
    if (!u) {
      throw createHttpError('로그인이 필요합니다.', 401);
    }
    return { user: u };
  }

  if (pathname === '/auth/logout' && method === 'POST') {
    setActiveSessionUser(null);
    return { ok: true };
  }

  if (pathname === '/auth/cbt-upgrade-premium' && method === 'POST') {
    const activeUser = getActiveSessionUser(options?.headers);
    if (!activeUser || activeUser.isSampleDemo) {
      throw createHttpError('로그인이 필요합니다.', 401);
    }
    if (activeUser.isSiteDemo || activeUser.role === 'site_demo') {
      throw createHttpError('체험 계정에서는 프리미엄 업그레이드를 진행할 수 없어요.', 403);
    }
    const alreadyPremium = Boolean(
      activeUser.role === 'admin' ||
        activeUser.isPremium ||
        activeUser.subscriptionTier === 'premium'
    );
    const updatedUser = {
      ...activeUser,
      subscriptionTier: 'premium',
      isPremium: true,
      subscriptionSource: 'cbt_free',
      premiumUpgradedAt: activeUser.premiumUpgradedAt || new Date().toISOString(),
      cbtFreeUpgradeAvailable: true,
    };
    setActiveSessionUser(updatedUser);
    return {
      ok: true,
      upgraded: !alreadyPremium,
      alreadyPremium,
      user: updatedUser,
    };
  }

  if (pathname === '/auth/password' && (method === 'POST' || method === 'PUT')) {
    const activeUser = getActiveSessionUser(options?.headers);
    if (!activeUser || activeUser.isSampleDemo) {
      throw createHttpError('로그인이 필요합니다.', 401);
    }
    if (
      activeUser.isSiteDemo ||
      activeUser.role === 'site_demo' ||
      String(activeUser.username || '').toLowerCase() === 'site_demo'
    ) {
      throw createHttpError('사이트 데모 계정은 비밀번호를 변경할 수 없습니다.', 403);
    }
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!currentPassword) {
      throw createHttpError('현재 비밀번호를 입력해 주세요.', 400);
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      throw createHttpError('새 비밀번호는 6자 이상 128자 이하로 입력해 주세요.', 400);
    }
    if (newPassword === currentPassword) {
      throw createHttpError('새 비밀번호는 현재 비밀번호와 다르게 설정해 주세요.', 400);
    }
    const users = loadUsers();
    const target = users.find(
      (u) => u.id === activeUser.id || u.username === activeUser.username
    );
    if (!target) {
      throw createHttpError('계정 정보를 찾을 수 없습니다.', 404);
    }
    const valid = await verifyStandalonePassword(currentPassword, target);
    if (!valid) {
      throw createHttpError('현재 비밀번호가 일치하지 않습니다.', 401);
    }
    const nextHash = await hashStandalonePassword(newPassword);
    const nextUsers = users.map((u) =>
      u.id === target.id || u.username === target.username ? { ...u, passwordHash: nextHash } : u
    );
    saveUsers(nextUsers);
    return {
      ok: true,
      token: `standalone-${target.username}-${Date.now()}`,
    };
  }

  if (pathname === '/auth/closet-setup' && method === 'POST') {
    const u = getActiveSessionUser(options?.headers);
    if (!u) {
      throw createHttpError('로그인이 필요합니다.', 401);
    }
    const updated: UserProfile = {
      ...u,
      closetName: String(body.closet_name || body.closetName || '내 옷장'),
    };
    setActiveSessionUser(updated);
    return { ok: true, user: updated };
  }

  if (
    (pathname === '/auth/profile-setup' || pathname === '/auth/profile') &&
    (method === 'POST' || method === 'PATCH')
  ) {
    const u = getActiveSessionUser(options?.headers);
    if (!u) {
      throw createHttpError('로그인이 필요합니다.', 401);
    }
    if (body.expectedMemberId !== undefined && !matchesMember(body.expectedMemberId, u.id)) {
      throw createHttpError(ACCOUNT_CHANGED.error, 409, ACCOUNT_CHANGED.code);
    }
    const pcKey = String(body.personal_color || body.personalColor || u.personalColor || 'autumn_warm');
    const pcLabels = getPersonalColorLabels(pcKey);
    const rawHandedness = body.handedness ?? body.dominant_hand ?? body.dominantHand;
    if (rawHandedness !== undefined && rawHandedness !== null && !isValidHandednessToken(rawHandedness)) {
      throw createHttpError(
        "handedness must be 'right' or 'left' (or 'right-handed' / 'left-handed').",
        400
      );
    }
    const resolvedHandedness =
      rawHandedness !== undefined && rawHandedness !== null
        ? normalizeHandedness(rawHandedness, 'right')
        : normalizeHandedness(u.handedness ?? u.dominantHand, 'right');
    const updated: UserProfile = {
      ...u,
      ageGroup: String(body.age_group || body.ageGroup || u.ageGroup || '30s'),
      age: body.age !== undefined && body.age !== null ? Number(body.age) : u.age ?? null,
      heightCm:
        body.height_cm !== undefined || body.heightCm !== undefined
          ? Number(body.height_cm ?? body.heightCm)
          : u.heightCm ?? null,
      weightKg:
        body.weight_kg !== undefined || body.weightKg !== undefined
          ? Number(body.weight_kg ?? body.weightKg)
          : u.weightKg ?? null,
      gender: String(body.gender || u.gender || 'unspecified'),
      personalColor: pcKey,
      personalColorLabelKo: pcLabels.ko,
      personalColorLabelEn: pcLabels.en,
      skinToneHex: String(body.skin_tone_hex || body.skinToneHex || u.skinToneHex || '#E2C6AE'),
      bodyShape: String(body.body_shape || body.bodyShape || u.bodyShape || 'standard_balanced'),
      handedness: resolvedHandedness,
      dominantHand: resolvedHandedness,
      profileCompleted: true,
    };
    setActiveSessionUser(updated);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LOCAL_PROFILE_HANDEDNESS_KEY, resolvedHandedness);
        localStorage.setItem(LOCAL_PROFILE_SAVED_KEY, '1');
        localStorage.setItem(LOCAL_PROFILE_OWNER_KEY, `user:${updated.id}`);
      }
    } catch {
      // ignore storage write error
    }
    return { ok: true, user: updated, generatedWardrobe: null };
  }

  if (pathname === '/profile/config') {
    const sessionUser = getActiveSessionUser(options?.headers);
    const headerKey = String(
      options?.headers?.['X-Profile-Key'] ||
        options?.headers?.['x-profile-key'] ||
        params.get('profileKey') ||
        body.profileKey ||
        (sessionUser ? `user:${sessionUser.id}` : 'default')
    );
    if (headerKey.startsWith('user:')) {
      if (!sessionUser) {
        throw createHttpError('로그인이 필요합니다.', 401);
      }
      if (headerKey !== `user:${sessionUser.id}`) {
        throw createHttpError('다른 사용자의 프로필 설정에는 접근할 수 없습니다.', 403);
      }
    }
    const profileOwnerKey = resolveStandaloneProfileOwner(sessionUser, headerKey);
    if (method === 'GET') {
      let storedHand = sessionUser?.handedness || sessionUser?.dominantHand || null;
      let hasStoredRecord = false;
      try {
        if (typeof localStorage !== 'undefined' && isStoredProfileOwnerMatch(profileOwnerKey)) {
          const fromStorage = localStorage.getItem(LOCAL_PROFILE_HANDEDNESS_KEY);
          if (fromStorage) storedHand = fromStorage;
          hasStoredRecord = localStorage.getItem(LOCAL_PROFILE_SAVED_KEY) === '1';
        }
      } catch {
        // ignore storage read error
      }
      const handedness = normalizeHandedness(storedHand, 'right');
      const anatomy = resolveBagCarryAnatomy(handedness);
      return {
        ok: true,
        config: {
          profileKey: headerKey,
          userId: sessionUser?.id ?? null,
          handedness,
          handednessLabel: handedness === 'left' ? 'left-handed' : 'right-handed',
          bagCarrySide: anatomy.carrySide,
          mirrorBagAsset: handedness === 'left',
          hasStoredRecord,
          updatedAt: hasStoredRecord ? new Date().toISOString() : null,
        },
      };
    }
    if (method === 'PUT' || method === 'POST' || method === 'PATCH') {
      if (body.expectedMemberId !== undefined && !matchesMember(body.expectedMemberId, sessionUser?.id)) {
        throw createHttpError(ACCOUNT_CHANGED.error, 409, ACCOUNT_CHANGED.code);
      }
      const rawHandedness = body.handedness ?? body.dominantHand ?? body.dominant_hand;
      if (!isValidHandednessToken(rawHandedness)) {
        throw createHttpError(
          "handedness must be 'right' or 'left' (or 'right-handed' / 'left-handed').",
          400
        );
      }
      const handedness = normalizeHandedness(rawHandedness, 'right');
      const anatomy = resolveBagCarryAnatomy(handedness);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LOCAL_PROFILE_HANDEDNESS_KEY, handedness);
          localStorage.setItem(LOCAL_PROFILE_SAVED_KEY, '1');
          localStorage.setItem(LOCAL_PROFILE_OWNER_KEY, profileOwnerKey);
        }
      } catch {
        // ignore storage write error
      }
      if (sessionUser) {
        setActiveSessionUser({
          ...sessionUser,
          handedness,
          dominantHand: handedness,
        });
      }
      return {
        ok: true,
        config: {
          profileKey: headerKey,
          userId: sessionUser?.id ?? null,
          handedness,
          handednessLabel: handedness === 'left' ? 'left-handed' : 'right-handed',
          bagCarrySide: anatomy.carrySide,
          mirrorBagAsset: handedness === 'left',
          hasStoredRecord: true,
          updatedAt: new Date().toISOString(),
        },
      };
    }
  }

  if (pathname === '/auth/account' && method === 'DELETE') {
    const u = getActiveSessionUser(options?.headers);
    if (!u || body.confirmPermanentDelete !== true || !matchesMember(body.expectedMemberId, u.id)) {
      throw createHttpError(ACCOUNT_CHANGED.error, 409, ACCOUNT_CHANGED.code);
    }
    const next = loadUsers().filter((item) => item.username !== u.username);
    saveUsers(next);
    setActiveSessionUser(null);
    return { ok: true, purged: true, deletedImmediately: true };
  }

  // ---------------- STATELESS / SAMPLE CATALOG ENDPOINTS ----------------
  if ((pathname === '/sample-catalog' || pathname === '/garments/samples') && method === 'GET') {
    return { samples: STANDALONE_SAMPLE_GARMENTS };
  }

  if (pathname === '/garments/analyze' && method === 'POST') {
    const category = String(body.category || 'top');
    const subcategory = String(body.subcategory || 'knit');
    const spec = resolveManifestSlotAndGlb(category, subcategory);
    return {
      ok: true,
      category,
      subcategory,
      color_name: String(body.color_name ?? '블랙'),
      color_hex: String(body.color_hex ?? '#1D1D1F'),
      fabric: String(body.fabric ?? 'cotton'),
      slot_key: spec.slotKey,
      base_glb: spec.baseGlb,
      physics_preset: spec.physicsPreset,
    };
  }

  // ---------------- DATA ENDPOINTS ----------------
  const activeUser = getActiveSessionUser(options?.headers);
  const closet = String(
    params.get('closet') || body.closet_owner || activeUser?.defaultCloset || 'sample'
  );
  const allCustomGarments = loadCustomStandaloneGarments();
  const rawCustomForCloset = allCustomGarments.filter((g) => g.closet_owner === closet);
  const seededGarments: GarmentRecord[] = buildStandaloneClosetGarments(closet, allCustomGarments);
  const activeSeededGarments: GarmentRecord[] = filterActiveClosetGarments(seededGarments);

  if (pathname === '/garments' && method === 'GET') {
    const reqCat = params.get('category') || 'all';
    const reqQuery = (params.get('q') || '').trim().toLowerCase();
    const statusParams = params.getAll('status');
    if (statusParams.length > 1) {
      throw createHttpError('유효하지 않은 의류 상태입니다.', 400, 'INVALID_GARMENT_STATUS');
    }
    const rawStatus = (statusParams[0] || '').trim().toLowerCase();
    const includeInactive =
      rawStatus === 'all' || (params.get('include_inactive') || '').trim() === '1';
    let filtered = seededGarments;
    if (rawStatus && rawStatus !== 'all') {
      const normalized = normalizeGarmentStatus(rawStatus);
      if (!normalized) {
        throw createHttpError('유효하지 않은 의류 상태입니다.', 400, 'INVALID_GARMENT_STATUS');
      }
      filtered = filtered.filter((g) => {
        const currentStatus =
          typeof g.status === 'string' && g.status.trim()
            ? g.status.trim().toLowerCase()
            : 'active';
        return currentStatus === normalized;
      });
    } else if (!includeInactive) {
      filtered = filterActiveClosetGarments(filtered);
    }
    if (reqCat && reqCat !== 'all') {
      filtered = filtered.filter((g) => g.category === reqCat);
    }
    if (reqQuery) {
      filtered = filtered.filter((g) =>
        `${g.name || ''} ${g.name_en || ''} ${g.brand || ''} ${g.color_name || ''}`
          .toLowerCase()
          .includes(reqQuery)
      );
    }
    return { garments: filtered, isSampleDemo: closet === 'sample' };
  }

  if (pathname === '/garments/ensure-material-seeds' && method === 'POST') {
    const targetCloset = String(body.closet_owner || activeUser?.defaultCloset || closet);
    const isBuiltIn = isBuiltInStandaloneCloset(targetCloset);
    if (!isBuiltIn && !body.explicitSeed) {
      return {
        ok: true,
        inserted: 0,
        insertedCount: 0,
        skippedPersonalCloset: true,
        garments: filterActiveClosetGarments(rawCustomForCloset),
      };
    }
    const beforeLen = loadCustomStandaloneGarments().filter(
      (g) => g.closet_owner === targetCloset
    ).length;
    const rawUpdatedForCloset = isBuiltIn
      ? buildStandaloneClosetGarments(targetCloset, allCustomGarments)
      : ensureStandaloneMaterialSeedsForCloset(targetCloset);
    const inserted = isBuiltIn ? 0 : Math.max(0, rawUpdatedForCloset.length - beforeLen);
    return {
      ok: true,
      inserted,
      insertedCount: inserted,
      garments: filterActiveClosetGarments(rawUpdatedForCloset),
    };
  }

  if (pathname === '/garments' && method === 'POST') {
    let resolvedStatus = 'active';
    if (body.status !== undefined) {
      const normalized = normalizeGarmentStatus(body.status);
      if (!normalized) {
        throw createHttpError('유효하지 않은 의류 상태입니다.', 400, 'INVALID_GARMENT_STATUS');
      }
      resolvedStatus = normalized;
    }
    const targetCloset = String(body.closet_owner || activeUser?.defaultCloset || closet);
    const category = String(body.category ?? '').trim();
    if (!category) {
      const err = createHttpError('카테고리를 선택해 주세요.', 400, 'CATEGORY_REQUIRED');
      err.data = {
        error: '카테고리를 선택해 주세요.',
        errorEn: 'Please select a category.',
        code: 'CATEGORY_REQUIRED',
      };
      throw err;
    }
    const subcategory = String(body.subcategory ?? '').trim();
    const spec = resolveManifestSlotAndGlb(category, subcategory);
    const price = Math.max(0, Number(body.price) || 0);
    const wearCount = Math.max(0, Number(body.wear_count) || 0);
    const allCustom = loadCustomStandaloneGarments();
    const maxExistingId = allCustom.reduce((max, g) => Math.max(max, Number(g.id) || 0), 0);
    const created: GarmentRecord = {
      id: Math.max(Date.now(), maxExistingId + 1),
      closet_owner: targetCloset,
      name: String(body.name || '새 아이템').trim(),
      category,
      subcategory,
      fabric: String(body.fabric ?? '').trim(),
      color_name: String(body.color_name ?? '').trim(),
      color_hex: String(body.color_hex ?? '').trim(),
      seasons: Array.isArray(body.seasons) ? body.seasons.map(String) : [],
      min_temp: Number(body.min_temp ?? 8),
      max_temp: Number(body.max_temp ?? 22),
      water_resistant: Boolean(body.water_resistant),
      formality: String(body.formality || 'smart'),
      brand: String(body.brand || ''),
      size: String(body.size || ''),
      memo: String(body.notes || body.memo || ''),
      notes: String(body.notes || body.memo || ''),
      price,
      wear_count: wearCount,
      cpw: costPerWear(price, wearCount),
      is_favorite: false,
      status: resolvedStatus,
      image_url: String(
        body.image_data || body.image_url || getStudioSeedImageForGarment(category, subcategory)
      ),
      slot_key: String(body.slot_key || spec.slotKey),
      base_glb: String(body.base_glb || spec.baseGlb),
      physics_preset: String(body.physics_preset || spec.physicsPreset),
      custom_texture: Boolean(body.image_data),
    };
    saveCustomStandaloneGarments([created, ...allCustom]);
    return { ok: true, garment: created };
  }

  if (/^\/garments\/-?\d+$/.test(pathname) && method === 'PATCH') {
    const targetId = Number(pathname.split('/')[2]);
    const nextStatus =
      body.status !== undefined ? normalizeGarmentStatus(body.status) : undefined;
    if (body.status !== undefined && !nextStatus) {
      throw createHttpError('유효하지 않은 의류 상태입니다.', 400, 'INVALID_GARMENT_STATUS');
    }
    const allCustom = loadCustomStandaloneGarments();
    const isSampleId = STANDALONE_SAMPLE_ID_SET.has(targetId);
    let customIdx = allCustom.findIndex(
      (g) => Number(g.id) === targetId && g.closet_owner === closet
    );
    if (customIdx < 0 && !isSampleId) {
      customIdx = allCustom.findIndex((g) => Number(g.id) === targetId);
    }
    if (customIdx >= 0) {
      const updated = applyStandaloneGarmentPatch(allCustom[customIdx], body, nextStatus ?? undefined);
      const nextCustom = allCustom.map((g, idx) => (idx === customIdx ? updated : g));
      saveCustomStandaloneGarments(nextCustom);
      return { ok: true, garment: updated };
    }
    const matchedSample = seededGarments.find((g) => Number(g.id) === targetId);
    if (matchedSample) {
      const patchedSample = applyStandaloneGarmentPatch(
        matchedSample,
        body,
        nextStatus ?? undefined
      );
      saveCustomStandaloneGarments([patchedSample, ...allCustom]);
      return { ok: true, garment: patchedSample };
    }
    throw createHttpError('아이템을 찾을 수 없습니다.', 404);
  }

  if (pathname.startsWith('/garments/') && method === 'DELETE') {
    const targetId = Number(pathname.split('/')[2]);
    const allCustom = loadCustomStandaloneGarments().filter((g) => Number(g.id) !== targetId);
    saveCustomStandaloneGarments(allCustom);
    return { ok: true };
  }

  if (pathname === '/garments/import-samples' && method === 'POST') {
    const targetCloset = String(body.closet_owner || activeUser?.defaultCloset || closet);
    const requestedKeys = Array.isArray(body.sample_keys) ? body.sample_keys.map(String) : [];
    const selected =
      requestedKeys.length > 0
        ? STANDALONE_SAMPLE_GARMENTS.filter((g) => requestedKeys.includes(g.key))
        : STANDALONE_SAMPLE_GARMENTS;
    const imported: GarmentRecord[] = selected.map((g, i) => ({
      ...g,
      id: Date.now() + i,
      closet_owner: targetCloset,
    }));
    const existingCustom = loadCustomStandaloneGarments();
    saveCustomStandaloneGarments([...existingCustom, ...imported]);
    return {
      ok: true,
      count: imported.length,
      importedCount: imported.length,
      garments: imported,
    };
  }

  if ((pathname === '/shopping/analyze' || pathname === '/shopping-check') && method === 'POST') {
    const targetCloset = String(body.closet_owner || closet || 'sample');
    const cachedAuth = await readCachedResponse<{ garments?: GarmentRecord[] }>(
      `/garments?closet=${encodeURIComponent(targetCloset)}`
    );
    const cachedDemo = await readCachedResponse<{ garments?: GarmentRecord[] }>(
      `demo:/garments?closet=${encodeURIComponent(targetCloset)}`
    );
    const hasSavedCloset =
      Array.isArray(cachedAuth?.garments) ||
      Array.isArray(cachedDemo?.garments) ||
      isBuiltInStandaloneCloset(targetCloset);
    if (!hasSavedCloset) {
      // Uncached personal closets (including partial device-only items) cannot be compared offline.
      const price = Math.max(0, Number(body.price) || 0);
      return {
        checkId: null,
        isSampleDemo: true,
        candidate: {
          closet_owner: targetCloset,
          candidate_name: String(body.candidate_name || '매장 촬영 새 옷'),
          category: String(body.category || 'top'),
          subcategory: String(body.subcategory || ''),
          color_name: String(body.color_name ?? '').trim(),
          color_hex: String(body.color_hex ?? '').trim(),
          price,
          image_url: String(body.image_data || body.image_url || '/seed/store-navy-sweater.jpg'),
        },
        analysis: {
          verdict: 'unknown',
          confidenceLabel: '비교하지 못함',
          headline: '옷장을 읽지 못해 비교하지 못했습니다',
          summary: '인터넷에 연결된 뒤 다시 확인해 주세요.',
          similarCount: 0,
          maxSimilarity: 0,
          uncomparedCount: 0,
          comparedCount: 0,
          similarItems: [],
          closestOtherItems: [],
          compatibleCount: 0,
          pairingOutfits: [],
          partnerInsight: null,
          estimatedCpw10Wears: price > 0 ? Math.round(price / 10) : null,
        },
      };
    }
    const rawPool =
      cachedAuth?.garments ||
      cachedDemo?.garments ||
      buildStandaloneClosetGarments(targetCloset, allCustomGarments);
    return computeStandaloneShoppingAnalysis(body, filterActiveClosetGarments(rawPool));
  }

  if (pathname === '/shopping/history' && method === 'GET') {
    return { history: [] };
  }

  if (
    (pathname === '/weather-styling' || pathname === '/weather/recommendations') &&
    method === 'GET'
  ) {
    const rawScKey = params.get('scenario') || 'live';
    const dayTarget = params.get('day_target') === 'tomorrow' ? 'tomorrow' : 'today';
    const normalizedScKey =
      rawScKey === 'mild_spring' ? 'warm_spring' : rawScKey === 'sleet' ? 'sleet_freezing' : rawScKey;
    const cityKey = params.get('city') || 'seoul';
    const matchedCity = CITY_COORDS.find((c) => c.key === cityKey) || CITY_COORDS[0];
    const resolvedCityName =
      params.get('location_label') || matchedCity?.name || LIVE_WEATHER_SCENARIO.cityName;

    const rawLat = params.get('lat');
    const rawLon = params.get('lon');
    const parsedLat = rawLat !== null ? Number(rawLat) : NaN;
    const parsedLon = rawLon !== null ? Number(rawLon) : NaN;
    const resolvedLat =
      Number.isFinite(parsedLat) && Math.abs(parsedLat) <= 90
        ? parsedLat
        : matchedCity?.lat ?? 37.5665;
    const resolvedLon =
      Number.isFinite(parsedLon) && Math.abs(parsedLon) <= 180
        ? parsedLon
        : matchedCity?.lon ?? 126.978;

    const directLiveWeather =
      normalizedScKey === 'live'
        ? await fetchDirectOpenMeteoWeather({
            cityKey,
            cityName: resolvedCityName,
            lat: resolvedLat,
            lon: resolvedLon,
            dayTarget,
          })
        : null;

    const baseSpec =
      normalizedScKey === 'live'
        ? LIVE_WEATHER_SCENARIO
        : (Object.hasOwn(WEATHER_SCENARIOS, normalizedScKey)
            ? WEATHER_SCENARIOS[normalizedScKey]
            : null) || LIVE_WEATHER_SCENARIO;
    const spec: StandaloneScenarioSpec = directLiveWeather
      ? {
          key: 'live',
          label: dayTarget === 'tomorrow' ? '실시간 내일 예보' : '실시간 오늘 예보',
          cityName: directLiveWeather.cityName,
          condition: directLiveWeather.condition,
          weatherCode: directLiveWeather.weatherCode,
          tempMin: directLiveWeather.tempMin,
          tempMax: directLiveWeather.tempMax,
          windSpeed: directLiveWeather.windSpeed,
          precipProb: directLiveWeather.precipProb,
          humidity: directLiveWeather.humidity,
          recommendedMotion: directLiveWeather.recommendedMotion,
          weatherTip: directLiveWeather.weatherTip,
          weatherTipEn: directLiveWeather.weatherTipEn,
          isSnowy: directLiveWeather.isSnowy,
        }
      : normalizedScKey === 'live' && dayTarget === 'tomorrow'
        ? {
            ...baseSpec,
            label: '실시간 내일 예보',
            condition: '내일 예보 · 구름 조금',
            weatherTip:
              '내일 아침 9°C · 낮 18°C로 활동하기 쾌적한 구름 조금 예보입니다. 탈착하기 좋은 가벼운 아우터 레이어드를 추천합니다.',
            weatherTipEn:
              "Partly cloudy tomorrow with 9°C in the morning and 18°C in the afternoon, comfortable for being out. A light outer layer that's easy to take off is recommended.",
          }
        : baseSpec;

    const look1Style = resolveLookStylePresetKey(params.get('look1_style'), 'business_casual');
    const look2Style = resolveLookStylePresetKey(params.get('look2_style'), 'comfortable_casual');
    const tpoCategory = String(params.get('tpo_category') || 'daily').trim();
    const isPremiumAccess = Boolean(hasPremiumFeatureAccess(activeUser));

    const pcKey =
      params.get('personal_color') || activeUser?.personalColor || 'autumn_warm';
    const pcLabels = getPersonalColorLabels(pcKey);
    const resolvedSkinHex =
      params.get('skin_tone_hex') || activeUser?.skinToneHex || '#DFBA9B';

    const avgTemp =
      directLiveWeather?.avgTemp ?? Math.round(spec.tempMin * 0.45 + spec.tempMax * 0.55);
    const diurnalSwing = spec.tempMax - spec.tempMin;
    const isRainy = directLiveWeather ? directLiveWeather.isRainy : (spec.precipProb ?? 0) >= 45;
    const isSnowy = Boolean(spec.isSnowy);
    const isWindy = directLiveWeather ? directLiveWeather.isWindy : (spec.windSpeed ?? 0) >= 22;
    const needOuter =
      (spec.tempMax < 23 && (avgTemp <= 19 || diurnalSwing >= 8)) ||
      isRainy ||
      isWindy ||
      isSnowy;
    const needWarmAcc = avgTemp <= 9 || (isWindy && avgTemp <= 15);
    const targetDateStr =
      directLiveWeather?.date ||
      new Date(Date.now() + (dayTarget === 'tomorrow' ? 86400000 : 0))
        .toISOString()
        .slice(0, 10);

    const weatherCtx = {
      avgTemp,
      tempMin: spec.tempMin,
      tempMax: spec.tempMax,
      diurnalSwing,
      precipProb: spec.precipProb,
      windSpeed: spec.windSpeed,
      cityKey,
      cityName: resolvedCityName,
      condition: spec.condition,
      isRainy,
      isSnowy,
      isWindy,
      needOuter,
      needWarmAcc,
      hasColdWindAlert:
        normalizedScKey === 'windy_gale' ||
        normalizedScKey === 'winter_cold' ||
        normalizedScKey === 'typhoon',
      hasRainStormAlert:
        normalizedScKey === 'rainy_cool' ||
        normalizedScKey === 'sunshower' ||
        normalizedScKey === 'thunderstorm' ||
        normalizedScKey === 'mud_rain' ||
        normalizedScKey === 'sleet_freezing' ||
        normalizedScKey === 'typhoon',
      hasSnowIceAlert: normalizedScKey === 'snowy_winter' || normalizedScKey === 'sleet_freezing',
      hasExtremeHeatAlert: normalizedScKey === 'summer_heatwave',
    };

    const excludeIds = parseStandaloneExcludeIds(params.get('exclude_ids'));
    const laundryExcludedCount =
      excludeIds.size > 0
        ? activeSeededGarments.filter((g) => excludeIds.has(Number(g.id))).length
        : 0;
    const recommendableGarments =
      excludeIds.size > 0
        ? activeSeededGarments.filter((g) => !excludeIds.has(Number(g.id)))
        : activeSeededGarments;

    const recommendations = (() => {
      if (!recommendableGarments.length) return [];
      const cooldownCtx = extractCooldownContext([], targetDateStr);

      const look1Pool = generateStyledLookCandidates({
        weatherCtx,
        garments: recommendableGarments,
        presetKey: look1Style,
        lookId: 'commute',
        lookIdx: 0,
        cooldownCtx,
        personalColorKey: pcKey,
        targetDateStr,
        closetOwner: closet,
        tpoCategory,
        maxCandidates: 8,
      });
      const look1Variants = selectDistinctVariantsFromCandidates(look1Pool.candidates, {
        targetDateStr,
        closetOwner: closet,
        presetKey: look1Style,
        cityKey,
        count: 3,
      });
      const look1Ids = new Set<number>(
        (look1Variants[0]?.items || []).map((g: { id: number }) => Number(g.id))
      );

      const look2Pool = generateStyledLookCandidates({
        weatherCtx,
        garments: recommendableGarments,
        presetKey: look2Style,
        lookId: 'daily',
        lookIdx: 1,
        cooldownCtx,
        crossLookExcludeIds: look1Ids,
        personalColorKey: pcKey,
        targetDateStr,
        closetOwner: closet,
        tpoCategory,
        maxCandidates: 8,
      });
      const look2Variants = selectDistinctVariantsFromCandidates(look2Pool.candidates, {
        targetDateStr,
        closetOwner: closet,
        presetKey: look2Style,
        cityKey,
        count: 3,
      });

      const bodyMetrics = {
        shapeShortKo: '표준 밸런스형',
        chestCm: 96,
        waistCm: 79,
        hipCm: 95,
        stylingAdvice: '피부 톤과 계절감에 맞춰 밸런스 있게 조합했어요.',
      };
      const pcDisplay = `${pcLabels.ko || '가을 웜톤'} (${pcLabels.en || 'Autumn Warm'})`;

      const out = [];
      const r1 = buildLookRecommendationPayload({
        lookId: 'commute',
        lookIdx: 0,
        presetKey: look1Style,
        selectedVariants: look1Variants,
        weatherCtx,
        personalColorKey: pcKey,
        pcDisplayLabel: pcDisplay,
        bodyMetrics,
        isPremium: isPremiumAccess,
      });
      if (r1) out.push(r1);
      const r2 = buildLookRecommendationPayload({
        lookId: 'daily',
        lookIdx: 1,
        presetKey: look2Style,
        selectedVariants: look2Variants,
        weatherCtx,
        personalColorKey: pcKey,
        pcDisplayLabel: pcDisplay,
        bodyMetrics,
        isPremium: isPremiumAccess,
      });
      if (r2) out.push(r2);
      return out;
    })();

    return {
      weather: directLiveWeather
        ? {
            ...directLiveWeather,
            hasSnowIceAlert: Boolean(weatherCtx.hasSnowIceAlert),
            hasExtremeHeatAlert: Boolean(weatherCtx.hasExtremeHeatAlert),
          }
        : {
            cityKey,
            cityName: resolvedCityName,
            latitude: resolvedLat,
            longitude: resolvedLon,
            date: targetDateStr,
            dayTarget,
            scenarioKey: normalizedScKey,
            condition: spec.condition,
            weatherCode: spec.weatherCode,
            tempMin: spec.tempMin,
            tempMax: spec.tempMax,
            avgTemp,
            tempC: avgTemp,
            diurnalSwing,
            precipProb: spec.precipProb,
            windSpeed: spec.windSpeed,
            humidity: spec.humidity,
            isRainy,
            isRaining: isRainy,
            isSnowy,
            isWindy,
            hasSnowIceAlert: Boolean(weatherCtx.hasSnowIceAlert),
            hasExtremeHeatAlert: Boolean(weatherCtx.hasExtremeHeatAlert),
            summary: spec.weatherTip,
            weatherTip: spec.weatherTip,
            weatherTipEn: spec.weatherTipEn,
            recommendedMotion: spec.recommendedMotion,
            isSimulated: normalizedScKey !== 'live',
            fallbackUsed: normalizedScKey === 'live',
            weatherUnavailable: normalizedScKey === 'live',
          },
      stylingProfile: {
        personalColor: pcKey,
        personalColorLabel: `${pcLabels.ko || '가을 웜톤'} (${pcLabels.en || 'Autumn Warm'})`,
        personalColorAdvice:
          '피부 언더톤과 명도에 맞춘 톤온톤 컬러 매치로 얼굴 혈색을 또렷하게 살려줍니다.',
        skinToneHex: resolvedSkinHex,
        heightCm: activeUser?.heightCm || 175,
        weightKg: activeUser?.weightKg || 68,
        bodyShape: activeUser?.bodyShape || 'standard_balanced',
        shapeShortKo: '표준 밸런스형',
      },
      cities: CITY_COORDS.map((c) => ({ key: c.key, name: c.name })),
      scenarios: [
        { key: LIVE_WEATHER_SCENARIO.key, label: dayTarget === 'tomorrow' ? '실시간 내일 예보' : '실시간 오늘 예보' },
        ...Object.values(WEATHER_SCENARIOS).map((s) => ({
          key: s.key,
          label: s.label,
        })),
      ],
      lookStylePresets: Object.values(LOOK_STYLE_PRESETS).map((p) => ({
        key: p.key,
        badge: p.badge,
        badgeEn: p.badgeEn,
        title: p.title,
        titleEn: p.titleEn,
      })),
      recommendations,
      laundryExcludedCount,
      isClosetEmpty: activeSeededGarments.length === 0,
      isSampleDemo: closet === 'sample',
      isPremiumAccess,
    };
  }

  if (pathname === '/outfits' && method === 'GET') {
    const cyberShowcaseLookUrls = new Set([
      '/seed/cyber-black-moto-jacket.webp',
      '/seed/cyber-black-belted-pleated-skirt.webp',
      '/seed/cyber-black-sheer-stockings.webp',
      '/seed/cyber-black-combat-boots.webp',
      '/seed/cyber-silver-chain-choker.webp',
    ]);
    const showcaseItems =
      closet === 'sample'
        ? activeSeededGarments.filter((g) => cyberShowcaseLookUrls.has(String(g.image_url || '')))
        : [];
    const outfitItems =
      showcaseItems.length >= 3 ? showcaseItems : activeSeededGarments.slice(0, 5);
    return {
      outfits: outfitItems.length
        ? [
            {
              id: 501,
              closet_owner: closet,
              title:
                closet === 'sample'
                  ? '네오 서울 사이버 느와르 시그니처 룩'
                  : '간절기 캐시미어 코트 출근룩',
              occasion: '출근 · 데일리',
              season: '봄/가을',
              item_ids: outfitItems.map((g) => g.id),
              items: outfitItems,
              wear_count: 6,
            },
          ]
        : [],
    };
  }

  if (pathname === '/analytics' && method === 'GET') {
    const totalItems = activeSeededGarments.length;
    const totalValue = activeSeededGarments.reduce((acc, g) => acc + (Number(g.price) || 0), 0);
    const totalWears = activeSeededGarments.reduce((acc, g) => acc + (Number(g.wear_count) || 0), 0);
    const { average: avgCpw } = averageCostPerWear(activeSeededGarments);

    const nowMs = Date.now();
    const withDaysSinceWorn = activeSeededGarments.map((g) => {
      const wearCount = Number(g.wear_count) || 0;
      const price = Number(g.price) || 0;
      const createdAt = (g as { created_at?: string | null }).created_at ?? null;
      return {
        ...g,
        cpw: costPerWear(price, wearCount),
        daysUnworn: computeDaysUnworn(
          { last_worn_date: g.last_worn_date, created_at: createdAt },
          nowMs
        ),
      };
    });
    const cpwRanking = withDaysSinceWorn
      .filter((g) => g.cpw !== null && Number.isFinite(g.cpw) && g.cpw > 0)
      .sort((a, b) => (a.cpw ?? 0) - (b.cpw ?? 0));
    const bestValueItems = cpwRanking.filter((g) => isGarmentWorn(g)).slice(0, 6);
    const sleepingFromDates = selectSleepingGarments(
      withDaysSinceWorn.map((g) => g as unknown as Record<string, unknown>),
      { nowMs, limit: 12 }
    );
    const sleepingItems =
      sleepingFromDates.length > 0
        ? sleepingFromDates
        : withDaysSinceWorn
            .filter((g) => !isGarmentWorn(g))
            .sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0))
            .slice(0, 12);

    const categoryDist: Record<string, number> = {};
    const colorMap: Record<string, { count: number; hex: string }> = {};
    for (const g of activeSeededGarments) {
      categoryDist[g.category] = (categoryDist[g.category] || 0) + 1;
      if (!colorMap[g.color_name]) {
        colorMap[g.color_name] = { count: 0, hex: g.color_hex };
      }
      colorMap[g.color_name].count += 1;
    }

    const sortedCategories = Object.entries(categoryDist)
      .map(([category, count]) => ({
        category,
        count,
        sharePct: totalItems > 0 ? Math.round((count / totalItems) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const sortedColors = Object.entries(colorMap)
      .map(([name, info]) => ({
        name,
        count: info.count,
        hex: info.hex,
        sharePct: totalItems > 0 ? Math.round((info.count / totalItems) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const {
      wornCount: wornItemsCount,
      unwornCount,
      utilizationPct: utilizationRate,
    } = computeWardrobeUtilization(activeSeededGarments);

    return {
      totalItems,
      totalValue,
      totalWears,
      avgCpw,
      wornItemsCount,
      utilizationRate,
      cpwRanking,
      bestValueItems,
      sleepingItems,
      sleepingGarments: sleepingItems,
      categoryDist,
      sortedCategories,
      categoryDistribution: sortedCategories,
      colorDist: sortedColors,
      colorDistribution: sortedColors,
      topColorSharePct: sortedColors[0]?.sharePct || 0,
      topColorName: sortedColors[0]?.name || '-',
      savedMoney: 0,
      passedCount: 0,
      summary: {
        totalItems,
        totalGarments: totalItems,
        totalValue,
        avgCpw,
        utilizationRate,
        unwornCount,
      },
    };
  }

  if (pathname === '/calendar' && method === 'GET') {
    return { logs: [], entries: [] };
  }

  if (pathname === '/packing-lists' && method === 'GET') {
    return { lists: [] };
  }

  if (pathname === '/vton/status') {
    return {
      ok: true,
      mode: '2d-vton',
      geminiConfigured: false,
      vertexConfigured: false,
      fallbackReason: 'backend_unavailable',
    };
  }

  if (pathname === '/vton/synthesize') {
    return {
      ok: true,
      mode: '2d-vton',
      provider: 'flatlay-fallback',
      geminiUsed: false,
      compositeImageUrl: null,
      baseModelImageUrl: null,
      fallbackReason: 'backend_unavailable',
    };
  }

  return { ok: true };
}
